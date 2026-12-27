import assert from 'node:assert/strict';
import { test } from 'node:test';
import { io } from 'socket.io-client';
import type { AcceptNegotiationResponse, Booking, DriverEarnings, Negotiation, Page, Trip } from '../contract/interride-api.js';
import { admin, applyToDrive, approvedDriver, at, base, booksBalance, departIn, HOUR, naira, ok, pay, publish, refused, signUp, tripBody, useApp } from './harness.js';

useApp();

test('the whole journey, from sign-up to the driver being paid', async () => {
  const musa = await signUp('Musa Abdullahi');
  const vehicleId = await applyToDrive(musa);
  await refused('DRIVER_NOT_APPROVED', 'POST', '/trips', musa, tripBody({ ...musa, vehicleId }));
  const verifier = await admin('verifier');
  await ok('POST', `/admin/users/${musa.id}/driver-decision`, verifier, { decision: 'approve' });
  await refused('VEHICLE_NOT_APPROVED', 'POST', '/trips', musa, tripBody({ ...musa, vehicleId }));
  await ok('POST', `/admin/vehicles/${vehicleId}/decision`, verifier, { decision: 'approve' });
  const trip = await publish({ ...musa, vehicleId });

  const amaka = await signUp('Amaka Okafor');
  const date = new Date(new Date(trip.departureAt).getTime() + HOUR).toISOString().slice(0, 10);
  const found = await ok<Page<Trip>>('GET', `/trips/search?from=abuja&to=makurdi&date=${date}&seats=2`);
  assert.equal(found.items[0]!.id, trip.id);
  assert.equal(found.items[0]!.driver.displayName, 'Musa A.');
  assert.ok(!JSON.stringify(found).includes('+234'), 'a public search must not show phone numbers');

  const heard: string[] = [];
  const socket = io(`${base}/realtime`, { auth: { token: musa.token }, transports: ['websocket'] });
  socket.on('negotiation.updated', (e) => heard.push(e.status));
  await new Promise<void>((resolve) => socket.on('connect', resolve));
  await new Promise((resolve) => setTimeout(resolve, 100));

  let n = await ok<Negotiation>('POST', '/negotiations', amaka, { tripId: trip.id, seats: 2, amountPerSeatKobo: naira(9_800) });
  assert.equal(n.turn, 'driver');
  n = await ok<Negotiation>('POST', `/negotiations/${n.id}/offers`, musa, { amountPerSeatKobo: naira(11_500) });
  const { booking } = await ok<AcceptNegotiationResponse>('POST', `/negotiations/${n.id}/accept`, amaka);
  await new Promise((resolve) => setTimeout(resolve, 100));
  socket.close();
  assert.deepEqual(heard, ['pending_response', 'counteroffered', 'accepted']);

  assert.equal(booking.fareTotalKobo, naira(23_000));
  assert.equal(booking.totalKobo, naira(23_500));
  assert.equal(booking.boardingCode, null, 'no boarding code before payment');
  assert.equal((await ok<Trip>('GET', `/trips/${trip.id}`)).seatsAvailable, 1);

  const reference = await pay(amaka, booking.id);
  assert.equal((await ok('GET', `/payments/${reference}`, amaka)).status, 'successful');
  const paid = await ok<Booking>('GET', `/bookings/${booking.id}`, amaka);
  assert.equal(paid.status, 'confirmed');
  assert.match(paid.boardingCode!, /^\d{4}$/);
  assert.ok(paid.plateNumber);
  const driverView = await ok<Booking>('GET', `/bookings/${booking.id}`, musa);
  assert.equal(driverView.boardingCode, null, 'the driver must ask for the code');
  assert.equal((await ok('GET', `/bookings/${booking.id}/receipt`, amaka)).totalKobo, naira(23_500));

  await ok('POST', `/bookings/${booking.id}/messages`, amaka, { body: 'I am at the gate' });
  assert.equal((await ok('GET', `/bookings/${booking.id}/messages`, musa)).items[0].body, 'I am at the gate');

  await refused('INVALID_STATE', 'POST', `/trips/${trip.id}/start`, musa);
  await departIn(trip.id, 1);
  const wrong = paid.boardingCode === '0000' ? '1111' : '0000';
  await refused('BOARDING_CODE_INVALID', 'POST', `/bookings/${booking.id}/check-in`, musa, { code: wrong });
  await ok('POST', `/bookings/${booking.id}/check-in`, musa, { code: paid.boardingCode });
  await ok('POST', `/trips/${trip.id}/start`, musa, { location: { lat: 9.07, lng: 7.4, recordedAt: at(0) } });
  assert.equal((await ok('GET', `/trips/${trip.id}/location`, amaka)).lat, 9.07);
  const stranger = await signUp('Tunde Bakare');
  await refused('NOT_FOUND', 'GET', `/trips/${trip.id}/location`, stranger);
  await refused('NOT_FOUND', 'GET', `/bookings/${booking.id}`, stranger);

  const sos = await ok('POST', `/trips/${trip.id}/sos`, amaka, { lat: 9, lng: 7.5 });
  assert.equal(sos.priority, 'urgent');

  await ok('POST', `/trips/${trip.id}/complete`, musa);
  assert.equal(await ok('GET', `/trips/${trip.id}/location`, musa), null, 'tracking stops at completion');
  assert.equal((await ok<Booking>('GET', `/bookings/${booking.id}`, amaka)).status, 'in_progress');
  assert.equal((await ok<Booking>('POST', `/bookings/${booking.id}/confirm-arrival`, amaka)).status, 'completed');
  await ok('POST', `/bookings/${booking.id}/review`, amaka, { rating: 5, comment: 'Smooth' });
  await refused('INVALID_STATE', 'POST', `/bookings/${booking.id}/review`, amaka, { rating: 1 });
  assert.equal((await ok('GET', `/users/${musa.id}/reviews`)).items[0].rating, 5);

  const finance = await admin('finance');
  const [settlement] = (await ok('GET', '/admin/settlements?status=ready', finance)).items;
  assert.equal(settlement.amountKobo, naira(23_000), 'the driver gets the fare, not the fee');
  await refused('INVALID_STATE', 'POST', `/admin/settlements/${settlement.id}/release`, finance);
  assert.equal(await ok('GET', '/drivers/bank-account', musa), null);
  await ok('PUT', '/drivers/bank-account', musa, { bankCode: '058', accountNumber: '0123456789' });
  assert.equal((await ok('POST', `/admin/settlements/${settlement.id}/release`, finance)).status, 'paid');
  await refused('INVALID_STATE', 'POST', `/admin/settlements/${settlement.id}/release`, finance);
  assert.equal((await ok<DriverEarnings>('GET', '/drivers/earnings', musa)).paidKobo, naira(23_000));

  const report = await booksBalance();
  assert.equal(report.balanceKobo, naira(500), 'what stays is the fee');
});

test('a second driver can be approved and see only their own trips', async () => {
  const driver = await approvedDriver();
  assert.equal((await ok('GET', '/trips/mine', driver)).total, 0);
});
