import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { Booking, CancellationPreview, Negotiation, Trip } from '../contract/interride-api.js';
import {
  admin,
  approvedDriver,
  at,
  booksBalance,
  call,
  type Caller,
  checkout,
  departIn,
  type Driver,
  HOUR,
  jobs,
  naira,
  ok,
  paidBooking,
  publish,
  refused,
  signUp,
  sql,
  upload,
  useApp,
} from './harness.js';

useApp();

let driver: Driver;
let amaka: Caller;
let trip: Trip;
beforeEach(async () => {
  driver = await approvedDriver();
  amaka = await signUp();
  trip = await publish(driver);
});

const booking = (id: string, who = amaka) => ok<Booking>('GET', `/bookings/${id}`, who);
const offer = (who: Caller, id: string, amount: number) => ok<Negotiation>('POST', `/negotiations/${id}/offers`, who, { amountPerSeatKobo: naira(amount) });
const open = (amount: number, seats = 1) => ok<Negotiation>('POST', '/negotiations', amaka, { tripId: trip.id, seats, amountPerSeatKobo: naira(amount) });
const seatsLeft = async () => (await ok<Trip>('GET', `/trips/${trip.id}`)).seatsAvailable;

// ── Negotiation ──

test('three counteroffers at most, each between the last two offers', async () => {
  await refused('OFFER_OUT_OF_RANGE', 'POST', '/negotiations', amaka, { tripId: trip.id, seats: 1, amountPerSeatKobo: naira(5_999) });
  let n = await open(8_000);
  await refused('INVALID_STATE', 'POST', '/negotiations', amaka, { tripId: trip.id, seats: 1, amountPerSeatKobo: naira(8_000) });
  await refused('NOT_YOUR_TURN', 'POST', `/negotiations/${n.id}/accept`, amaka);
  await refused('OFFER_OUT_OF_RANGE', 'POST', `/negotiations/${n.id}/offers`, driver, { amountPerSeatKobo: naira(12_001) });
  n = await offer(driver, n.id, 11_000);
  n = await ok('GET', `/negotiations/${n.id}`, amaka);
  assert.deepEqual(n.can.counter, { minKobo: naira(8_001), maxKobo: naira(10_999) });
  await offer(amaka, n.id, 9_000);
  await offer(driver, n.id, 10_000);
  n = await ok('GET', `/negotiations/${n.id}`, amaka);
  assert.deepEqual([n.countersLeft, n.can.counter, n.can.accept], [0, null, true]);
  await refused('COUNTER_LIMIT_REACHED', 'POST', `/negotiations/${n.id}/offers`, amaka, { amountPerSeatKobo: naira(9_500) });
  n = await ok('POST', `/negotiations/${n.id}/decline`, amaka);
  assert.equal(n.status, 'exhausted');
  assert.deepEqual(n.offers.map((o) => [o.round, o.by, o.status]), [
    [0, 'passenger', 'countered'],
    [1, 'driver', 'countered'],
    [2, 'passenger', 'countered'],
    [3, 'driver', 'declined'],
  ]);
  assert.equal(await seatsLeft(), 3);
});

test('an expired offer cannot be accepted, even before the job closes it', async () => {
  const n = await open(8_000);
  await sql(`update negotiations set expires_at = now() - interval '1 second' where id = $1`, [n.id]);
  await refused('NEGOTIATION_EXPIRED', 'POST', `/negotiations/${n.id}/accept`, driver);
  await jobs.runAll();
  assert.equal((await ok('GET', `/negotiations/${n.id}`, amaka)).status, 'expired');
});

test('two answers at the same moment: one wins, one booking exists', async () => {
  const n = await open(8_000);
  const replies = await Promise.all([1, 2, 3, 4].map(() => call('POST', `/negotiations/${n.id}/accept`, driver)));
  assert.equal(replies.filter((r) => r.status === 200).length, 1);
  assert.equal((await ok('GET', '/bookings', amaka)).total, 1);
});

test('changing the fare closes open offers', async () => {
  const n = await open(8_000);
  await ok('PATCH', `/trips/${trip.id}`, driver, { farePerSeatKobo: naira(15_000) });
  assert.equal((await ok('GET', `/negotiations/${n.id}`, amaka)).status, 'declined');
});

// ── Seats ──

test('twelve people want three seats at the same moment: exactly three get one', async () => {
  const crowd = await Promise.all(Array.from({ length: 12 }, () => signUp()));
  const replies = await Promise.all(crowd.map((who) => call('POST', '/bookings', who, { tripId: trip.id, seats: 1 })));
  assert.equal(replies.filter((r) => r.status === 201).length, 3);
  assert.ok(replies.filter((r) => r.status !== 201).every((r) => r.body.error.code === 'SEATS_UNAVAILABLE'));
  assert.equal((await ok<Trip>('GET', `/trips/${trip.id}`)).status, 'full');
});

test('a driver cannot offer fewer seats than are taken, or change the deal', async () => {
  await paidBooking(amaka, trip.id, 2);
  await refused('VALIDATION_FAILED', 'PATCH', `/trips/${trip.id}`, driver, { seats: 1 });
  await refused('INVALID_STATE', 'PATCH', `/trips/${trip.id}`, driver, { farePerSeatKobo: naira(15_000) });
  assert.equal((await ok<Trip>('PATCH', `/trips/${trip.id}`, driver, { seats: 2 })).status, 'full');
});

test('the same Idempotency-Key books once', async () => {
  const body = { tripId: trip.id, seats: 1 };
  const send = () => call('POST', '/bookings', amaka, body, { 'Idempotency-Key': 'k1' });
  const first = await send();
  const second = await send();
  assert.equal(second.body.id, first.body.id);
  assert.equal(await seatsLeft(), 2);
});

// ── Payment ──

test('an unpaid hold ends and gives the seats back', async () => {
  const { id } = await ok<Booking>('POST', '/bookings', amaka, { tripId: trip.id, seats: 3 });
  assert.equal(await seatsLeft(), 0);
  await sql(`update bookings set pay_before = now() - interval '1 second' where id = $1`, [id]);
  await refused('PAYMENT_WINDOW_CLOSED', 'POST', '/payments/initialize', amaka, { bookingId: id });
  await jobs.runAll();
  assert.equal((await booking(id)).status, 'expired');
  assert.equal(await seatsLeft(), 3);
});

test('a failed payment can be tried again, and paying twice at once counts once', async () => {
  const { id } = await ok<Booking>('POST', '/bookings', amaka, { tripId: trip.id, seats: 1 });
  const first = await ok('POST', '/payments/initialize', amaka, { bookingId: id });
  await checkout(first.checkoutUrl, 'failed');
  assert.equal((await booking(id)).status, 'awaiting_payment');
  const second = await ok('POST', '/payments/initialize', amaka, { bookingId: id });
  assert.notEqual(second.payment.reference, first.payment.reference);
  const again = await ok('POST', '/payments/initialize', amaka, { bookingId: id });
  assert.equal(again.checkoutUrl, second.checkoutUrl, 'an open checkout is reused');
  await sql(`update sandbox_charges set status = 'success' where reference = $1`, [second.payment.reference]);
  await Promise.all([1, 2, 3, 4, 5].map(() => ok('GET', `/payments/${second.payment.reference}`, amaka)));
  assert.equal((await booking(id)).status, 'confirmed');
  assert.equal((await sql('select 1 from ledger_entries where booking_id = $1', [id])).length, 1);

  // The first checkout page was still open in another tab.
  await sql(`update sandbox_charges set status = 'success' where reference = $1`, [first.payment.reference]);
  await sql(`update payments set status = 'pending' where reference = $1`, [first.payment.reference]);
  await ok('GET', `/payments/${first.payment.reference}`, amaka);
  await jobs.runAll();
  assert.equal((await ok('GET', `/payments/${first.payment.reference}`, amaka)).status, 'refunded');
  const after = await booking(id);
  assert.deepEqual([after.status, after.refundedKobo], ['confirmed', 0]);
  await booksBalance();
});

test('a late payment takes the seats again if they are free, and is refunded if not', async () => {
  const late = async (seats: number) => {
    const who = await signUp();
    const { id } = await ok<Booking>('POST', '/bookings', who, { tripId: trip.id, seats });
    const { payment } = await ok('POST', '/payments/initialize', who, { bookingId: id });
    await sql(`update bookings set pay_before = now() - interval '1 second' where id = $1`, [id]);
    await jobs.runAll();
    assert.equal((await booking(id, who)).status, 'expired');
    return { who, id, payNow: async () => {
      await sql(`update sandbox_charges set status = 'success' where reference = $1`, [payment.reference]);
      await ok('GET', `/payments/${payment.reference}`, who);
      await jobs.runAll();
      return { booking: await booking(id, who), payment: await ok('GET', `/payments/${payment.reference}`, who) };
    } };
  };
  const [first, second] = [await late(2), await late(2)];
  assert.equal((await first.payNow()).booking.status, 'confirmed');
  const refund = await second.payNow();
  assert.deepEqual([refund.booking.status, refund.payment.status], ['expired', 'refunded']);
  assert.equal(await seatsLeft(), 1);
  await booksBalance();
});

test('a wrong amount never confirms a booking', async () => {
  const { id } = await ok<Booking>('POST', '/bookings', amaka, { tripId: trip.id, seats: 1 });
  const { payment } = await ok('POST', '/payments/initialize', amaka, { bookingId: id });
  await sql(`update sandbox_charges set status = 'success', amount_kobo = 100 where reference = $1`, [payment.reference]);
  assert.equal((await ok('GET', `/payments/${payment.reference}`, amaka)).status, 'failed');
  assert.equal((await booking(id)).status, 'awaiting_payment');
  const tickets = await ok('GET', '/admin/tickets?category=payment', await admin('support'));
  assert.equal(tickets.items[0].bookingId, id);
});

// ── Cancelling ──

test('cancelling early returns the fare, late returns half, and the rest waits for a decision', async () => {
  const early = await paidBooking(amaka, trip.id);
  const preview = await ok<CancellationPreview>('GET', `/bookings/${early.id}/cancellation`, amaka);
  assert.deepEqual([preview.refundKobo, preview.keptKobo], [naira(12_000), naira(500)]);
  assert.equal((await ok<Booking>('POST', `/bookings/${early.id}/cancel`, amaka, { reason: 'Changed plans' })).status, 'refund_pending');
  await jobs.runAll();
  assert.deepEqual([(await booking(early.id)).status, (await booking(early.id)).refundedKobo], ['refunded', naira(12_000)]);
  assert.equal(await seatsLeft(), 3);

  const late = await paidBooking(amaka, trip.id);
  await departIn(trip.id, 3);
  await ok('POST', `/bookings/${late.id}/cancel`, amaka, { reason: 'Changed plans' });
  await jobs.runAll();
  const detail = await ok('GET', `/admin/bookings/${late.id}`, await admin('support'));
  assert.equal(detail.refundedKobo, naira(6_000));
  assert.deepEqual([detail.settlement.status, detail.settlement.amountKobo], ['on_hold', naira(6_000)]);
  await booksBalance();
});

test('when the driver cancels, everyone gets everything back', async () => {
  const mine = await paidBooking(amaka, trip.id);
  await ok('POST', `/trips/${trip.id}/cancel`, driver, { reason: 'The car broke down' });
  await jobs.runAll();
  assert.equal((await booking(mine.id)).refundedKobo, naira(12_500));
  await refused('TRIP_NOT_BOOKABLE', 'POST', '/bookings', amaka, { tripId: trip.id, seats: 1 });
  await booksBalance();
});

// ── The journey ──

async function boarded() {
  const mine = await paidBooking(amaka, trip.id);
  await departIn(trip.id, 1);
  await ok('POST', `/bookings/${mine.id}/check-in`, driver, { code: mine.boardingCode });
  await ok('POST', `/trips/${trip.id}/start`, driver);
  return mine;
}

test('five wrong boarding codes lock the check-in', async () => {
  const mine = await paidBooking(amaka, trip.id);
  await departIn(trip.id, 1);
  const wrong = mine.boardingCode === '0000' ? '1111' : '0000';
  for (let i = 0; i < 5; i++) await refused('BOARDING_CODE_INVALID', 'POST', `/bookings/${mine.id}/check-in`, driver, { code: wrong });
  await refused('RATE_LIMITED', 'POST', `/bookings/${mine.id}/check-in`, driver, { code: mine.boardingCode });
});

test('silence after arrival counts as confirmed once the time is up', async () => {
  const mine = await boarded();
  await ok('POST', `/trips/${trip.id}/complete`, driver);
  await jobs.runAll();
  assert.equal((await booking(mine.id)).status, 'in_progress');
  await sql(`update bookings set driver_completed_at = now() - interval '25 hours' where id = $1`, [mine.id]);
  await jobs.runAll();
  assert.equal((await booking(mine.id)).status, 'completed');
});

test('a dispute holds the driver\'s money until an admin splits it', async () => {
  const mine = await boarded();
  await ok('POST', `/trips/${trip.id}/complete`, driver);
  const evidence = await upload(amaka, 'evidence');
  await ok('POST', `/bookings/${mine.id}/dispute`, amaka, { description: 'Dropped far from the agreed place', evidenceFileIds: [evidence] });
  await refused('INVALID_STATE', 'POST', `/bookings/${mine.id}/confirm-arrival`, amaka);
  const support = await admin('support');
  await refused('VALIDATION_FAILED', 'POST', `/admin/bookings/${mine.id}/resolve-dispute`, support, { outcome: 'refund', refundKobo: naira(99_999), note: 'too much' });
  await ok('POST', `/admin/bookings/${mine.id}/resolve-dispute`, support, { outcome: 'refund', refundKobo: naira(5_000), note: 'Partly right' });
  await jobs.runAll();
  const detail = await ok('GET', `/admin/bookings/${mine.id}`, support);
  assert.deepEqual([detail.status, detail.settlement.status, detail.settlement.amountKobo], ['refunded', 'ready', naira(7_000)]);
  assert.equal(detail.tickets[0].status, 'resolved');
  await booksBalance();
});

test('a no-show needs the grace period, and pays nobody by itself', async () => {
  const mine = await paidBooking(amaka, trip.id);
  await departIn(trip.id, 0);
  await refused('INVALID_STATE', 'POST', `/bookings/${mine.id}/no-show`, driver);
  await departIn(trip.id, -1);
  await ok('POST', `/bookings/${mine.id}/no-show`, driver);
  const detail = await ok('GET', `/admin/bookings/${mine.id}`, await admin('support'));
  assert.equal(detail.settlement.status, 'on_hold');
  assert.equal((await booking(mine.id)).can.dispute, true);
});

test('a trip nobody started becomes a dispute, not a silent refund', async () => {
  const mine = await paidBooking(amaka, trip.id);
  await departIn(trip.id, -25);
  await jobs.runAll();
  assert.equal((await booking(mine.id)).status, 'disputed');
  assert.equal((await ok<Trip>('GET', `/trips/${trip.id}`, driver)).status, 'cancelled');
});

// ── Admin money ──

test('an admin refund lowers what the driver gets, and cannot exceed what was paid', async () => {
  const mine = await paidBooking(amaka, trip.id);
  const finance = await admin('finance');
  const { payments } = await ok('GET', `/admin/bookings/${mine.id}`, finance);
  const path = `/admin/payments/${payments[0].id}/refund`;
  await refused('VALIDATION_FAILED', 'POST', path, finance, { amountKobo: naira(12_501), reason: 'Goodwill' });
  await ok('POST', path, finance, { amountKobo: naira(2_000), reason: 'Goodwill' });
  assert.equal((await ok('GET', `/admin/bookings/${mine.id}`, finance)).settlement.amountKobo, naira(10_000));
  await ok('POST', path, finance, { reason: 'Everything else' });
  await jobs.runAll();
  const detail = await ok('GET', `/admin/bookings/${mine.id}`, finance);
  assert.deepEqual([detail.status, detail.refundedKobo, detail.settlement.status], ['refunded', naira(12_500), 'cancelled']);
  await refused('INVALID_STATE', 'POST', path, finance, { reason: 'Again' });
  assert.equal(await seatsLeft(), 3);
  await booksBalance();
});

test('a held payout stays held when the journey completes', async () => {
  const mine = await boarded();
  const finance = await admin('finance');
  const { settlement } = await ok('GET', `/admin/bookings/${mine.id}`, finance);
  await ok('POST', `/admin/settlements/${settlement.id}/hold`, finance, { reason: 'Checking the driver' });
  await ok('POST', `/trips/${trip.id}/complete`, driver);
  await ok('POST', `/bookings/${mine.id}/confirm-arrival`, amaka);
  await refused('INVALID_STATE', 'POST', `/admin/settlements/${settlement.id}/release`, finance);
  assert.equal((await ok('POST', `/admin/settlements/${settlement.id}/unhold`, finance)).status, 'ready');
});

// ── Access ──

test('admins only do what their role allows, and it is recorded', async () => {
  const [verifier, support, finance, superAdmin] = [await admin('verifier'), await admin('support'), await admin('finance'), await admin('super_admin')];
  await refused('FORBIDDEN', 'GET', '/admin/payments', verifier);
  await refused('FORBIDDEN', 'POST', `/admin/users/${amaka.id}/suspend`, finance, { reason: 'No reason' });
  await refused('FORBIDDEN', 'PATCH', '/admin/settings', finance, { feeFixedKobo: 0 });
  await refused('FORBIDDEN', 'GET', '/admin/audit', support);
  await refused('UNAUTHENTICATED', 'GET', '/admin/overview', amaka);
  await refused('UNAUTHENTICATED', 'GET', '/me', superAdmin);

  await ok('POST', `/admin/users/${amaka.id}/suspend`, support, { reason: 'Abusive messages' });
  await refused('ACCOUNT_SUSPENDED', 'GET', '/me', amaka);
  const log = await ok('GET', `/admin/audit?targetId=${amaka.id}`, superAdmin);
  assert.deepEqual([log.items[0].action, log.items[0].detail.reason], ['user.suspend', 'Abusive messages']);
});

test('a suspended driver\'s trips disappear and cannot be booked', async () => {
  await ok('POST', `/admin/users/${driver.id}/driver-decision`, await admin('verifier'), { decision: 'suspend', reason: 'Complaints' });
  await refused('TRIP_NOT_BOOKABLE', 'POST', '/bookings', amaka, { tripId: trip.id, seats: 1 });
  const date = new Date(new Date(trip.departureAt).getTime() + HOUR).toISOString().slice(0, 10);
  const found = await ok('GET', `/trips/search?from=abuja&to=makurdi&date=${date}&pageSize=100`);
  assert.ok(!found.items.some((t: Trip) => t.id === trip.id));
});

test('settings apply to new bookings only', async () => {
  const superAdmin = await admin('super_admin');
  const before = await ok<Booking>('POST', '/bookings', amaka, { tripId: trip.id, seats: 1 });
  await ok('PATCH', '/admin/settings', superAdmin, { feeType: 'percent', feePercent: 7 });
  const other = await signUp();
  const after = await ok<Booking>('POST', '/bookings', other, { tripId: trip.id, seats: 1 });
  await ok('PATCH', '/admin/settings', superAdmin, { feeType: 'fixed' });
  assert.deepEqual([(await booking(before.id)).feeKobo, after.feeKobo], [naira(500), naira(840)]);
});

test('private documents open only for their owner and the right admins', async () => {
  const file = await upload(driver, 'licence');
  await ok('GET', `/files/${file}`, driver);
  await refused('NOT_FOUND', 'GET', `/files/${file}`, amaka);
  await ok('GET', `/admin/files/${file}`, await admin('verifier'));
  await refused('FORBIDDEN', 'GET', `/admin/files/${file}`, await admin('finance'));
  const { readFile } = await import('node:fs/promises');
  assert.ok(!(await readFile(`/tmp/interride-test-uploads/${file}`)).includes('PNG'), 'encrypted on disk');
});

test('a refresh token works once, except when its reply was lost', async () => {
  const signIn = async () =>
    (await ok('POST', '/auth/login', undefined, { identifier: amaka.phone, password: 'a good password' })).refreshToken as string;
  const refresh = async (refreshToken: string) => (await ok('POST', '/auth/refresh', undefined, { refreshToken })).refreshToken as string;
  const closed = (refreshToken: string) => refused('UNAUTHENTICATED', 'POST', '/auth/refresh', undefined, { refreshToken });

  let first = await signIn();
  await refresh(first);
  await refresh(first);
  const arrived = await refresh(first);
  const next = await refresh(arrived);
  await closed(first); // its replacement is in use, so this is somebody else
  await closed(next);

  first = await signIn();
  const lost = await refresh(first);
  const kept = await refresh(first);
  await closed(lost); // it was not lost after all
  await closed(kept);

  first = await signIn();
  const late = await refresh(first);
  await sql(`update refresh_tokens set used_at = used_at - interval '2 minutes' where user_id = $1`, [amaka.id]);
  await closed(first);
  await closed(late);

  first = await signIn();
  const both = await Promise.all([refresh(first), refresh(first)]);
  assert.notEqual(both[0], both[1]);
});

test('sign-in codes: five tries, and the number stays taken', async () => {
  const { termsVersion } = await ok('GET', '/config');
  const person = { phone: '08099990001', password: 'a good password', legalName: 'Ngozi Eze', acceptedTermsVersion: termsVersion };
  const { devCode } = await ok('POST', '/auth/register', undefined, person);
  await refused('PHONE_NOT_VERIFIED', 'POST', '/auth/login', undefined, { identifier: person.phone, password: person.password });
  const wrong = devCode === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await refused('OTP_INVALID', 'POST', '/auth/verify-otp', undefined, { phone: person.phone, code: wrong });
  await refused('OTP_TOO_MANY_ATTEMPTS', 'POST', '/auth/verify-otp', undefined, { phone: person.phone, code: devCode });
  await refused('PHONE_TAKEN', 'POST', '/auth/register', undefined, { ...person, phone: amaka.phone });
});

test('reports add up', async () => {
  const mine = await boarded();
  await ok('POST', `/trips/${trip.id}/complete`, driver);
  await ok('POST', `/bookings/${mine.id}/confirm-arrival`, amaka);
  const today = at(HOUR).slice(0, 10);
  const finance = await admin('finance');
  const analytics = await ok('GET', `/admin/analytics?from=${today}&to=${today}`, finance);
  const overview = await ok('GET', '/admin/overview', finance);
  assert.equal(analytics.byDay.length, 1);
  assert.equal(analytics.byDay[0].paidBookings, analytics.byRoute[0].paidBookings);
  assert.equal(analytics.byDay[0].collectedKobo, overview.collectedKobo);
  assert.equal(analytics.kpis.platformRevenueKobo, overview.feeRevenueKobo);
  assert.ok(overview.bookings.completed >= 1);
});
