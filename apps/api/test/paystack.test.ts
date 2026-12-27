// The app against a stand-in for Paystack's API, with real signatures.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';

type Handler = (body: any, path: string) => { status?: number; data?: unknown; message?: string } | 'hang up';
const routes: Record<string, Handler> = {};
const calls: { route: string; path: string; body: any; auth?: string }[] = [];
const read = async (req: IncomingMessage) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  return text ? JSON.parse(text) : undefined;
};
const paystack = createServer(async (req, res) => {
  const path = req.url!;
  const body = await read(req);
  const route = Object.keys(routes).find((r) => `${req.method} ${path}`.startsWith(r));
  calls.push({ route: route ?? '?', path, body, auth: req.headers.authorization });
  const reply = route ? routes[route]!(body, path) : { status: 404, message: 'Not found' };
  if (reply === 'hang up') return req.socket.destroy();
  const status = reply.status ?? 200;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: status < 400, message: reply.message ?? 'ok', data: reply.data }));
});
await new Promise<void>((resolve) => paystack.listen(0, resolve));
after(() => paystack.close());

process.env.PAYMENT_GATEWAY = 'paystack';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_x';
process.env.PAYSTACK_WEBHOOK_SECRETS = 'whsec_new,whsec_old';
process.env.PAYSTACK_BASE_URL = `http://localhost:${(paystack.address() as AddressInfo).port}`;

// `base`, `sql` and `jobs` are filled in when the app starts, so they are read from the module.
const harness = await import('./harness.js');
const { admin, approvedDriver, booksBalance, call, departIn, naira, ok, publish, refused, signUp, useApp } = harness;
useApp();

const count = (route: string) => calls.filter((c) => c.route === route).length;

async function webhook(event: string, data: unknown, { secret = 'whsec_new', age = 0 } = {}) {
  const body = JSON.stringify({ event, data });
  const t = Math.floor(Date.now() / 1000) - age;
  const signature = createHmac('sha512', secret).update(`${t}.${body}`).digest('hex');
  const res = await fetch(`${harness.base}/v1/payments/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Paystack-Signature': `t=${t},v1=whk_1:${signature}` },
    body,
  });
  return res.status;
}

routes['POST /transaction/initialize'] = (body) => ({ data: { authorization_url: `https://checkout.paystack.com/${body.reference}` } });

async function paid() {
  const driver = await approvedDriver();
  const passenger = await signUp();
  const trip = await publish(driver);
  const booking = await ok('POST', '/bookings', passenger, { tripId: trip.id, seats: 1 });
  const { payment, checkoutUrl } = await ok('POST', '/payments/initialize', passenger, { bookingId: booking.id });
  assert.ok(checkoutUrl.endsWith(payment.reference));
  routes['GET /transaction/verify'] = () => ({ data: { status: 'success', amount: naira(12_500), currency: 'NGN' } });
  assert.equal(await webhook('charge.success', { reference: payment.reference }), 200);
  const status = async () => (await ok('GET', `/bookings/${booking.id}`, passenger)).status;
  assert.equal(await status(), 'confirmed');
  return { driver, passenger, trip, booking, payment, status };
}

test('a webhook confirms only with a good signature and after asking Paystack', async () => {
  const { passenger, payment, status } = await paid();
  const start = calls.find((c) => c.route === 'POST /transaction/initialize')!;
  assert.equal(start.auth, 'Bearer sk_test_x');
  assert.deepEqual([start.body.amount, start.body.currency], ['1250000', 'NGN']);
  assert.match(start.body.email, new RegExp(`^${passenger.id}@`));

  assert.equal(await webhook('charge.success', { reference: payment.reference }), 200, 'a repeat is harmless');
  assert.equal((await harness.sql('select 1 from ledger_entries')).length, 1);
  assert.equal(await webhook('charge.success', {}, { secret: 'whsec_wrong' }), 401);
  assert.equal(await webhook('charge.success', {}, { age: 600 }), 401, 'an old event is a replay');
  assert.equal(await webhook('charge.success', { reference: 'someone-else' }, { secret: 'whsec_old' }), 200);
  assert.equal(await status(), 'confirmed');
});

test('a webhook that claims success while Paystack says otherwise changes nothing', async () => {
  const driver = await approvedDriver();
  const passenger = await signUp();
  const trip = await publish(driver);
  const booking = await ok('POST', '/bookings', passenger, { tripId: trip.id, seats: 1 });
  const { payment } = await ok('POST', '/payments/initialize', passenger, { bookingId: booking.id });
  routes['GET /transaction/verify'] = () => ({ data: { status: 'abandoned', amount: naira(12_500), currency: 'NGN' } });
  await webhook('charge.success', { reference: payment.reference });
  assert.equal((await ok('GET', `/bookings/${booking.id}`, passenger)).status, 'payment_processing');
});

test('a checkout that does not open leaves the booking payable', async () => {
  const driver = await approvedDriver();
  const passenger = await signUp();
  const trip = await publish(driver);
  const booking = await ok('POST', '/bookings', passenger, { tripId: trip.id, seats: 1 });
  const works = routes['POST /transaction/initialize']!;
  routes['POST /transaction/initialize'] = () => ({ status: 500, message: 'down' });
  const reply = await call('POST', '/payments/initialize', passenger, { bookingId: booking.id });
  routes['POST /transaction/initialize'] = works;
  assert.deepEqual([reply.status, reply.body.error.code], [502, 'PAYMENT_GATEWAY_ERROR']);
  assert.equal((await ok('GET', `/bookings/${booking.id}`, passenger)).status, 'awaiting_payment');
  await ok('POST', '/payments/initialize', passenger, { bookingId: booking.id });
});

test('a refund waits for Paystack to finish it', async () => {
  const { passenger, booking, payment, status } = await paid();
  routes['POST /refund'] = () => ({ data: { id: 77, status: 'pending' } });
  await ok('POST', `/bookings/${booking.id}/cancel`, passenger, { reason: 'Changed plans' });
  await harness.jobs.runAll();
  assert.equal(await status(), 'refund_pending');
  routes['GET /refund/77'] = () => ({ data: { id: 77, status: 'processed' } });
  await webhook('refund.processed', { transaction_reference: payment.reference });
  assert.equal(await status(), 'refunded');
  await booksBalance();
});

test('a refund whose answer is lost is never sent again by itself', async () => {
  const { passenger, booking, status } = await paid();
  routes['POST /refund'] = () => 'hang up';
  const before = count('POST /refund');
  await ok('POST', `/bookings/${booking.id}/cancel`, passenger, { reason: 'Changed plans' });
  await harness.jobs.runAll();
  await harness.jobs.runAll();
  assert.equal(count('POST /refund') - before, 1);
  const finance = await admin('finance');
  const { items } = await ok('GET', '/admin/refunds?status=needs_review', finance);
  assert.equal(items.length, 1);
  await ok('POST', `/admin/refunds/${items[0].id}/resolve`, finance, { outcome: 'refunded' });
  assert.equal(await status(), 'refunded');
  await booksBalance();
});

test('a payout whose answer is lost is sent again under the same reference', async () => {
  const { driver, passenger, trip, booking } = await paid();
  routes['GET /bank?'] = () => ({ data: [{ code: '058', name: 'GTBank' }] });
  routes['GET /bank/resolve'] = () => ({ data: { account_name: 'MUSA ABDULLAHI' } });
  routes['POST /transferrecipient'] = () => ({ data: { recipient_code: 'RCP_1' } });
  routes['POST /transfer'] = () => 'hang up';
  // The longer path must win over its prefix.
  routes['GET /transfer/verify'] = () => ({ status: 404, message: 'Transfer not found' });
  await ok('PUT', '/drivers/bank-account', driver, { bankCode: '058', accountNumber: '0123456789' });
  const { boardingCode } = await ok('GET', `/bookings/${booking.id}`, passenger);
  await departIn(trip.id, 1);
  await ok('POST', `/bookings/${booking.id}/check-in`, driver, { code: boardingCode });
  await ok('POST', `/trips/${trip.id}/start`, driver);
  await ok('POST', `/trips/${trip.id}/complete`, driver);
  await ok('POST', `/bookings/${booking.id}/confirm-arrival`, passenger);

  const finance = await admin('finance');
  const { settlement } = await ok('GET', `/admin/bookings/${booking.id}`, finance);
  assert.equal((await ok('POST', `/admin/settlements/${settlement.id}/release`, finance)).status, 'processing');
  await harness.sql(`update settlements set checked_at = now() - interval '1 hour'`);
  routes['POST /transfer'] = () => ({ data: { transfer_code: 'TRF_1', status: 'pending' } });
  await harness.jobs.runAll();
  const sent = calls.filter((c) => c.path === '/transfer').map((c) => c.body);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].reference, sent[1].reference);
  assert.match(sent[0].reference, /^[a-z0-9_-]{16,50}$/);
  assert.deepEqual([sent[1].amount, sent[1].recipient], [naira(12_000), 'RCP_1']);

  const row = async () => (await ok('GET', `/admin/bookings/${booking.id}`, finance)).settlement;
  assert.equal((await row()).status, 'processing');
  routes['GET /transfer/verify'] = () => ({ data: { transfer_code: 'TRF_1', status: 'success' } });
  await webhook('transfer.success', { reference: sent[0].reference });
  assert.equal((await row()).status, 'paid');
  await booksBalance();

  routes['GET /transfer/verify'] = () => ({ data: { transfer_code: 'TRF_1', status: 'reversed' } });
  await webhook('transfer.reversed', { reference: sent[0].reference });
  assert.equal((await row()).status, 'failed');
  await booksBalance();
});

const dispute = (reference: string) =>
  webhook('charge.dispute.create', { transaction: { reference }, category: 'fraud', dueAt: new Date(Date.now() + 86_400_000).toISOString() });
const openChargeback = async (bookingId: string) => {
  const { items } = await ok('GET', '/admin/chargebacks?status=needs_response', await admin('finance'));
  return items.find((c: { bookingId: string }) => c.bookingId === bookingId);
};

test('a refund waits while the bank has a chargeback open, and goes out when it is won', async () => {
  const { passenger, booking, payment, status } = await paid();
  const finance = await admin('finance');
  routes['POST /refund'] = () => ({ data: { id: 88, status: 'processed' } });
  const before = count('POST /refund');
  await ok('POST', `/bookings/${booking.id}/cancel`, passenger, { reason: 'Changed plans' });
  assert.equal(await dispute(payment.reference), 200);
  assert.equal(await dispute(payment.reference), 200, 'a repeat adds nothing');
  await harness.jobs.runAll();
  assert.equal(count('POST /refund'), before);
  assert.equal(await status(), 'refund_pending');

  const { items: held } = await ok('GET', '/admin/refunds?status=needs_review', finance);
  await refused('INVALID_STATE', 'POST', `/admin/refunds/${held[0].id}/resolve`, finance, { outcome: 'retry' });
  await refused('INVALID_STATE', 'POST', `/admin/payments/${payment.id}/refund`, finance, { reason: 'They asked again' });

  const chargeback = await openChargeback(booking.id);
  assert.equal(chargeback.amountKobo, naira(12_500));
  await ok('PATCH', `/admin/chargebacks/${chargeback.id}`, finance, { status: 'submitted' });
  await ok('PATCH', `/admin/chargebacks/${chargeback.id}`, finance, { status: 'won', note: 'They had cancelled in time' });
  await refused('INVALID_STATE', 'PATCH', `/admin/chargebacks/${chargeback.id}`, finance, { status: 'lost' });
  await harness.jobs.runAll();
  assert.equal(count('POST /refund'), before + 1);
  assert.equal(await status(), 'refunded');
  await booksBalance();
});

test('a lost chargeback is money out, and the refund is never sent as well', async () => {
  const { passenger, booking, payment, status } = await paid();
  const finance = await admin('finance');
  await dispute(payment.reference);
  const before = count('POST /refund');
  await ok('POST', `/bookings/${booking.id}/cancel`, passenger, { reason: 'Changed plans' });
  const chargeback = await openChargeback(booking.id);
  await ok('PATCH', `/admin/chargebacks/${chargeback.id}`, finance, { status: 'lost' });
  await harness.jobs.runAll();
  assert.equal(count('POST /refund'), before);
  assert.equal(await status(), 'refunded');
  assert.equal((await booksBalance()).chargebacksKobo, naira(12_500));
});

test('a chargeback on a top-up freezes the wallet', async () => {
  const passenger = await signUp();
  await ok('PATCH', '/admin/settings', await admin('super_admin'), { walletTopUpsEnabled: true });
  const { topUp } = await ok('POST', '/wallet/top-ups', passenger, { amountKobo: naira(2_000) });
  routes['GET /transaction/verify'] = () => ({ data: { status: 'success', amount: naira(2_000), currency: 'NGN' } });
  await webhook('charge.success', { reference: topUp.reference });
  await webhook('charge.success', { reference: topUp.reference });
  assert.equal((await ok('GET', '/wallet', passenger)).balanceKobo, naira(2_000));
  await dispute(topUp.reference);
  assert.equal((await ok('GET', '/wallet', passenger)).status, 'frozen');
  await booksBalance();
});
