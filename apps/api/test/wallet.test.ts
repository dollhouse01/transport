import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import type { Booking, InitializePaymentResponse, MyWallet, Trip } from '../contract/interride-api.js';
import { admin, approvedDriver, at, booksBalance, call, type Caller, checkout, departIn, type Driver, HOUR, jobs, naira, ok, publish, refused, signUp, sql, useApp } from './harness.js';

let finance: { token: string };
let support: { token: string };
let superAdmin: { token: string };
let driver: Driver;
let trip: Trip;
let amaka: Caller;
useApp(async () => {
  [finance, support, superAdmin] = [await admin('finance'), await admin('support'), await admin('super_admin')];
  driver = await approvedDriver();
  await ok('PUT', '/drivers/bank-account', driver, { bankCode: '058', accountNumber: '0123456789' });
  await ok('PATCH', '/admin/settings', superAdmin, { walletTopUpsEnabled: true });
});
let days = 2;
beforeEach(async () => {
  amaka = await signUp();
  trip = await publish(driver, { departureAt: at(++days * 24 * HOUR), estimatedArrivalAt: at((days * 24 + 5) * HOUR) });
});
afterEach(booksBalance);

const wallet = (who = amaka) => ok<MyWallet>('GET', '/wallet', who);
const holds = async (balance: number, credit: number, who = amaka) => {
  const w = await wallet(who);
  assert.deepEqual([w.balanceKobo, w.creditKobo], [naira(balance), naira(credit)]);
};

async function give(bucket: 'balance' | 'credit', amount: number, changes = {}, who = amaka) {
  const { id } = await ok('GET', `/admin/users/${who.id}/wallet`, support);
  const request = await ok('POST', `/admin/wallets/${id}/changes`, support, { bucket, amountKobo: naira(amount), note: 'Sorry about the delay', ...changes });
  await ok('POST', `/admin/approvals/${request.id}/approve`, finance, {});
  return id as string;
}
const book = (who = amaka, seats = 1) => ok<Booking>('POST', '/bookings', who, { tripId: trip.id, seats });
const start = (bookingId: string, useWallet: boolean, who = amaka) =>
  ok<InitializePaymentResponse>('POST', '/payments/initialize', who, { bookingId, useWallet });
const read = (id: string, who = amaka) => ok<Booking>('GET', `/bookings/${id}`, who);

test('nobody approves their own request, and a request is used once', async () => {
  const { id } = await ok('GET', `/admin/users/${amaka.id}/wallet`, finance);
  await refused('FORBIDDEN', 'POST', `/admin/wallets/${id}/changes`, await admin('verifier'), { bucket: 'credit', amountKobo: 100, note: 'Nice person' });
  await refused('VALIDATION_FAILED', 'POST', `/admin/wallets/${id}/changes`, finance, { bucket: 'credit', amountKobo: naira(-1), note: 'Too much' });
  const request = await ok('POST', `/admin/wallets/${id}/changes`, finance, { bucket: 'credit', amountKobo: naira(500), note: 'Goodwill' });
  await refused('OWN_REQUEST', 'POST', `/admin/approvals/${request.id}/approve`, finance, {});
  await holds(0, 0);
  const both = await Promise.all([1, 2].map(() => call('POST', `/admin/approvals/${request.id}/approve`, superAdmin, {})));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  await holds(0, 500);
  assert.equal((await wallet()).entries.items[0]!.type, 'goodwill_credit');
});

test('the wallet pays for everything: credit first, no checkout, no cash in the ledger', async () => {
  await give('balance', 10_000);
  await give('credit', 5_000);
  const booking = await book();
  const { payment, checkoutUrl } = await start(booking.id, true);
  assert.deepEqual([checkoutUrl, payment.gateway, payment.status], ['', 'wallet', 'successful']);
  const paid = await read(booking.id);
  assert.deepEqual([paid.status, paid.fromWalletKobo], ['confirmed', naira(12_500)]);
  await holds(2_500, 0);
  assert.equal((await sql('select 1 from ledger_entries where booking_id = $1', [booking.id])).length, 0);
  assert.equal((await ok('GET', `/bookings/${booking.id}/receipt`, amaka)).paymentReference, payment.reference);

  // Everything goes back to where it came from, the fee included, when the driver cancels.
  await ok('POST', `/trips/${trip.id}/cancel`, driver, { reason: 'Car trouble' });
  await jobs.runAll();
  assert.equal((await read(booking.id)).status, 'refunded');
  await holds(10_000, 5_000);
});

test('the wallet and a card share the price, and a late cancellation refunds the card first', async () => {
  await give('balance', 3_000);
  const booking = await book();
  const { payment, checkoutUrl } = await start(booking.id, true);
  assert.equal(payment.amountKobo, naira(9_500));
  await holds(0, 0);
  await checkout(checkoutUrl);
  assert.equal((await read(booking.id)).status, 'confirmed');
  await departIn(trip.id, 5);
  await ok('POST', `/bookings/${booking.id}/cancel`, amaka, { reason: 'Changed my mind' });
  await jobs.runAll();
  assert.equal((await read(booking.id)).refundedKobo, naira(6_000));
  await holds(0, 0);

  const second = await ok('GET', `/admin/bookings/${booking.id}`, finance);
  assert.deepEqual(second.refunds.map((r: { to: string }) => r.to), ['original']);
  // The rest of the fare and the fee: 3,500 left on the card, then the wallet's 3,000.
  await ok('POST', `/admin/payments/${payment.id}/refund`, finance, { reason: 'Goodwill' });
  await jobs.runAll();
  await holds(3_000, 0);
  const after = await ok('GET', `/admin/payments/${payment.id}`, finance);
  assert.deepEqual([after.refundedKobo, after.status], [naira(9_500), 'refunded']);
});

test('a card refund goes to the wallet when the passenger asks', async () => {
  const booking = await book();
  await checkout((await start(booking.id, false)).checkoutUrl);
  await ok('POST', `/bookings/${booking.id}/cancel`, amaka, { reason: 'Changed my mind', refundTo: 'wallet' });
  await jobs.runAll();
  assert.equal((await read(booking.id)).status, 'refunded');
  await holds(12_000, 0);
});

test('changing the wallet choice, letting the hold lapse, and paying late', async () => {
  await give('credit', 4_000, { expiresOn: at(24 * HOUR).slice(0, 10) });
  const booking = await book();
  const shared = await start(booking.id, true);
  await holds(0, 0);
  const whole = await start(booking.id, false);
  assert.equal(whole.payment.amountKobo, naira(12_500));
  await holds(0, 4_000);
  assert.equal((await start(booking.id, true)).checkoutUrl, shared.checkoutUrl, 'the same choice opens the same checkout');

  await sql(`update bookings set pay_before = now() - interval '1 minute' where id = $1`, [booking.id]);
  await jobs.runAll();
  assert.equal((await read(booking.id)).status, 'expired');
  await holds(0, 4_000);
  const [returned] = (await wallet()).entries.items;
  assert.equal(returned!.expiresOn, at(30 * 24 * HOUR + HOUR).slice(0, 10), 'credit given back stays usable for a while');

  // The money for the shared checkout arrives after all: the seats and the wallet's part are taken again.
  await checkout(shared.checkoutUrl);
  assert.equal((await read(booking.id)).status, 'confirmed');
  await holds(0, 0);
  await checkout(whole.checkoutUrl);
  await jobs.runAll();
  assert.equal((await ok('GET', `/payments/${whole.payment.reference}`, amaka)).status, 'refunded', 'a second payment goes back');
});

test('a card payment that no longer fits the wallet is given back, and the booking stays payable', async () => {
  await give('credit', 4_000);
  const booking = await book();
  const shared = await start(booking.id, true);
  await start(booking.id, false);
  const other = await publish(driver, { departureAt: at((days + 100) * 24 * HOUR), estimatedArrivalAt: at((days + 100) * 24 * HOUR + 5 * HOUR) });
  const elsewhere = await ok<Booking>('POST', '/bookings', amaka, { tripId: other.id, seats: 1 });
  await start(elsewhere.id, true);
  await holds(0, 0);
  await checkout(shared.checkoutUrl);
  assert.ok(['awaiting_payment', 'payment_processing'].includes((await read(booking.id)).status));
  await jobs.runAll();
  assert.equal((await ok('GET', `/payments/${shared.payment.reference}`, amaka)).status, 'refunded');
});

test('two bookings cannot spend the same money', async () => {
  await give('balance', 12_500);
  const other = await publish(driver, { departureAt: at((days + 200) * 24 * HOUR), estimatedArrivalAt: at((days + 200) * 24 * HOUR + 5 * HOUR) });
  const [one, two] = [await book(), await ok<Booking>('POST', '/bookings', amaka, { tripId: other.id, seats: 1 })];
  const replies = await Promise.all([one, two].map((b) => start(b.id, true)));
  assert.deepEqual(replies.map((r) => r.payment.gateway).sort(), ['sandbox', 'wallet']);
  await holds(0, 0);
});

test('credit runs out on its date, and a frozen wallet cannot be spent', async () => {
  const id = await give('credit', 1_000, { expiresOn: at(24 * HOUR).slice(0, 10) });
  await give('credit', 2_000);
  await sql(`update wallet_entries set expires_on = current_date - 2 where wallet_id = $1 and expires_on is not null`, [id]);
  await jobs.runAll();
  await holds(0, 2_000);
  assert.equal((await wallet()).entries.items[0]!.type, 'credit_expired');
  await ok('POST', `/admin/wallets/${id}/freeze`, finance, { reason: 'Looking into it' });
  const booking = await book();
  assert.equal((await start(booking.id, true)).payment.amountKobo, naira(12_500));
  await refused('WALLET_FROZEN', 'POST', '/wallet/top-ups', amaka, { amountKobo: naira(1_000) });
});

test('a top-up counts once, only when it is paid, and up to the limit', async () => {
  await refused('WALLET_LIMIT', 'POST', '/wallet/top-ups', amaka, { amountKobo: naira(60_000) });
  const { topUp, checkoutUrl } = await ok('POST', '/wallet/top-ups', amaka, { amountKobo: naira(5_000), client: 'web' });
  await holds(0, 0);
  await checkout(checkoutUrl);
  await ok('GET', `/wallet/top-ups/${topUp.reference}`, amaka);
  await jobs.runAll();
  await holds(5_000, 0);
  await refused('NOT_FOUND', 'GET', `/wallet/top-ups/${topUp.reference}`, await signUp());
  const report = await booksBalance();
  assert.equal(report.topUpsKobo, naira(5_000));
  const [entry] = (await ok('GET', '/admin/ledger?status=top_up', finance)).items;
  assert.deepEqual([entry.bookingId, entry.amountKobo], [null, naira(5_000)]);
  await ok('PATCH', '/admin/settings', superAdmin, { walletTopUpsEnabled: false });
  await refused('WALLET_TOP_UPS_OFF', 'POST', '/wallet/top-ups', amaka, { amountKobo: naira(1_000) });
});

test('a promotion code works once per customer, up to its limit', async () => {
  const promo = { code: 'welcome1', description: 'First ride', creditKobo: naira(1_000), creditValidDays: 30, startsAt: at(-HOUR), endsAt: at(HOUR), usageLimit: 2, newCustomersOnly: true };
  const { id } = await ok('POST', '/admin/promotions', finance, promo);
  await refused('VALIDATION_FAILED', 'POST', '/admin/promotions', finance, promo);
  const people = [amaka, await signUp(), await signUp()];
  const replies = await Promise.all(people.map((p) => call('POST', '/wallet/redeem', p, { code: ' Welcome1 ' })));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 200, 409]);
  await ok('PATCH', `/admin/promotions/${id}`, finance, { usageLimit: null });
  const winner = people[replies.findIndex((r) => r.status === 200)]!;
  await refused('PROMO_INVALID', 'POST', '/wallet/redeem', winner, { code: 'WELCOME1' });
  await ok('PATCH', `/admin/promotions/${id}`, finance, { active: false });
  await refused('PROMO_INVALID', 'POST', '/wallet/redeem', await signUp(), { code: 'WELCOME1' });
});

test('a large refund waits for a second admin', async () => {
  await ok('PATCH', '/admin/settings', superAdmin, { refundApprovalAboveKobo: naira(5_000) });
  const booking = await book();
  const { payment, checkoutUrl } = await start(booking.id, false);
  await checkout(checkoutUrl);
  const asked = await ok('POST', `/admin/payments/${payment.id}/refund`, finance, { reason: 'Bereavement' });
  assert.equal(asked.waitingApproval.amountKobo, naira(12_500));
  assert.equal(asked.refunds.length, 0);
  await refused('INVALID_STATE', 'POST', `/admin/payments/${payment.id}/refund`, finance, { reason: 'Again please' });
  await refused('OWN_REQUEST', 'POST', `/admin/approvals/${asked.waitingApproval.id}/approve`, finance, {});
  assert.equal((await read(booking.id)).status, 'confirmed');
  await ok('POST', `/admin/approvals/${asked.waitingApproval.id}/approve`, superAdmin, { note: 'Agreed' });
  await jobs.runAll();
  assert.equal((await read(booking.id)).status, 'refunded');

  const small = await book();
  const paid = await start(small.id, false);
  await checkout(paid.checkoutUrl);
  const done = await ok('POST', `/admin/payments/${paid.payment.id}/refund`, finance, { amountKobo: naira(1_000), reason: 'Late pickup', to: 'wallet' });
  assert.equal(done.waitingApproval, null);
  await jobs.runAll();
  await holds(1_000, 0);
});

test('several payouts at once, and the payments summary', async () => {
  const booking = await book();
  await give('credit', 2_500);
  await checkout((await start(booking.id, true)).checkoutUrl);
  await departIn(trip.id, 1);
  await ok('POST', `/bookings/${booking.id}/check-in`, driver, { code: (await read(booking.id)).boardingCode });
  await ok('POST', `/trips/${trip.id}/start`, driver);
  await ok('POST', `/trips/${trip.id}/complete`, driver);
  await ok('POST', `/bookings/${booking.id}/confirm-arrival`, amaka);
  const [ready] = (await ok('GET', '/admin/settlements?status=ready', finance)).items;
  assert.equal(ready.amountKobo, naira(12_000), 'credit is InterRide\'s gift, not the driver\'s loss');
  const missing = '00000000-0000-4000-8000-000000000000';
  const { results } = await ok('POST', '/admin/settlements/release-many', finance, { ids: [missing, ready.id] });
  assert.equal(results[0].error, 'Settlement not found');
  assert.equal(results[1].settlement.status, 'paid');

  const today = at(HOUR).slice(0, 10);
  const summary = await ok('GET', `/admin/payments/summary?from=${today}&to=${today}`, finance);
  const report = await booksBalance();
  assert.deepEqual([summary.collectedKobo, summary.refundedKobo, summary.paidOutKobo], [report.paymentsKobo, report.refundsKobo, report.payoutsKobo]);
  assert.ok(summary.walletCreditSpentKobo >= naira(2_500));
  assert.equal(summary.successful + summary.failed <= summary.attempts, true);
});
