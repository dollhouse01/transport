import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Booking, CancellationPreview, InitializePaymentResponse, Page, PublicConfig, Trip } from '../contract/interride-api.js';
import { admin, approvedDriver, at, booksBalance, checkout, departIn, HOUR, jobs, naira, ok, publish, refused, signUp, sql, useApp } from './harness.js';

useApp();

let hours = 48;
async function ride(originCityId: string, destinationCityId: string, changes = {}) {
  hours += 1;
  return publish(await approvedDriver(), {
    originCityId,
    destinationCityId,
    departureAt: at(hours * HOUR),
    estimatedArrivalAt: at((hours + 1) * HOUR),
    ...changes,
  });
}
const minutesLeft = (b: Booking) => (new Date(b.payBefore!).getTime() - Date.now()) / 60_000;

test('the launch places are there, and the areas belong to Abuja', async () => {
  const { cities } = await ok<PublicConfig>('GET', '/config');
  const place = (id: string) => cities.find((c) => c.id === id)!;
  for (const id of ['wuse', 'kubwa', 'gwarinpa', 'nyanya', 'karu', 'mararaba', 'lugbe', 'gwagwalada', 'suleja']) {
    assert.equal(place(id).metro, 'abuja', id);
  }
  for (const id of ['abuja', 'makurdi', 'gboko', 'otukpo']) assert.equal(place(id).metro, null, id);
  assert.deepEqual([place('mararaba').state, place('suleja').state], ['Nasarawa', 'Niger']);
  assert.equal(new Set(cities.map((c) => c.id)).size, cities.length);
});

test('rides go between areas of Abuja, across state lines or not, but not inside other states', async () => {
  assert.equal((await ride('kubwa', 'wuse')).scope, 'local');
  assert.equal((await ride('suleja', 'mararaba')).scope, 'local');
  assert.equal((await ride('abuja', 'gwagwalada')).scope, 'local');
  assert.equal((await ride('kubwa', 'gboko')).scope, 'intercity');
  const driver = await approvedDriver();
  const body = { ...{ vehicleId: driver.vehicleId, pickup: { name: 'A' }, dropoff: { name: 'B' }, seats: 3, farePerSeatKobo: naira(1_500) }, departureAt: at(30 * HOUR), estimatedArrivalAt: at(31 * HOUR) };
  await refused('VALIDATION_FAILED', 'POST', '/trips', driver, { ...body, originCityId: 'makurdi', destinationCityId: 'gboko' });
  await refused('VALIDATION_FAILED', 'POST', '/trips', driver, { ...body, originCityId: 'wuse', destinationCityId: 'wuse' });
});

test('a search finds what a passenger would expect', async () => {
  const date = at(400 * 24 * HOUR).slice(0, 10);
  const when = (hour: number) => ({ departureAt: `${date}T0${hour}:00:00.000Z`, estimatedArrivalAt: `${date}T0${hour + 1}:00:00.000Z` });
  const [fromAbuja, fromKubwa, fromNyanya] = [await ride('abuja', 'otukpo', when(1)), await ride('kubwa', 'otukpo', when(2)), await ride('nyanya', 'otukpo', when(3))];
  const [short, other] = [await ride('kubwa', 'wuse', when(4)), await ride('lugbe', 'wuse', when(5))];
  const find = async (from: string, to: string) =>
    (await ok<Page<Trip>>('GET', `/trips/search?from=${from}&to=${to}&date=${date}`)).items.map((t) => t.id);
  assert.deepEqual(await find('abuja', 'otukpo'), [fromAbuja.id, fromKubwa.id, fromNyanya.id]);
  assert.deepEqual(await find('kubwa', 'otukpo'), [fromAbuja.id, fromKubwa.id]);
  assert.deepEqual(await find('kubwa', 'wuse'), [short.id]);
  assert.deepEqual(await find('abuja', 'wuse'), [short.id, other.id]);
  assert.deepEqual(await find('kubwa', 'abuja'), [short.id]);
});

test('short rides have their own fee, times and cancellation rules', async () => {
  const [superAdmin, amaka] = [await admin('super_admin'), await signUp()];
  await ok('PATCH', '/admin/settings', superAdmin, { localFeeFixedKobo: naira(150), localPaymentWindowMinutes: 8, localMinOfferPercent: 80, localCancelLateRefundPercent: 25 });
  const config = await ok<PublicConfig>('GET', '/config');
  assert.deepEqual([config.fee, config.local.fee], [{ type: 'fixed', amountKobo: naira(500) }, { type: 'fixed', amountKobo: naira(150) }]);
  assert.deepEqual([config.cancellation.fullRefundHoursBefore, config.local.cancellation.fullRefundHoursBefore], [24, 1]);

  const long = await ok<Booking>('POST', '/bookings', amaka, { tripId: (await ride('abuja', 'makurdi')).id, seats: 1 });
  assert.equal(long.feeKobo, naira(500));
  assert.ok(minutesLeft(long) > 14);

  const trip = await ride('kubwa', 'wuse', { farePerSeatKobo: naira(2_000) });
  assert.equal(trip.minOfferKobo, naira(1_600));
  await refused('OFFER_OUT_OF_RANGE', 'POST', '/negotiations', amaka, { tripId: trip.id, seats: 1, amountPerSeatKobo: naira(1_500) });
  const booking = await ok<Booking>('POST', '/bookings', amaka, { tripId: trip.id, seats: 1 });
  assert.equal(booking.totalKobo, naira(2_150));
  assert.match(booking.reference, /^R2G-/);
  assert.ok(minutesLeft(booking) < 8.1);
  const { checkoutUrl } = await ok<InitializePaymentResponse>('POST', '/payments/initialize', amaka, { bookingId: booking.id });
  await checkout(checkoutUrl);

  const preview = () => ok<CancellationPreview>('GET', `/bookings/${booking.id}/cancellation`, amaka);
  await departIn(trip.id, 2);
  assert.equal((await preview()).refundKobo, naira(2_000), 'two hours before is early for a short ride');
  await sql(`update trips set departure_at = now() + interval '30 minutes' where id = $1`, [trip.id]);
  const late = await preview();
  assert.equal(late.refundKobo, naira(500));
  assert.match(late.explanation, /less than 1 hour before/);
  await ok('POST', `/bookings/${booking.id}/cancel`, amaka, { reason: 'Changed my mind' });
  await jobs.runAll();
  await booksBalance();
});
