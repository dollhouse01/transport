import { beforeEach, expect, test } from 'vitest';
import { DEMO_CONFIG, DEMO_OTP, DemoBackend } from '@/api/demo';
import { watInstant } from '@/lib/format';
import { walletPart } from '@/lib/wallet';

let now: number;
let api: DemoBackend;
const pass = (ms: number) => { now += ms; };
const code = (c: string) => expect.objectContaining({ code: c });

beforeEach(async () => {
  now = Date.parse('2026-12-27T10:00:00Z');
  api = new DemoBackend({ now: () => now });
  await api.register({ legalName: 'Ngozi Bello', phone: '08031234567', password: 'long enough', acceptedTermsVersion: 'demo' });
  await api.verifyOtp({ phone: '+2348031234567', code: DEMO_OTP });
});

/** Musa's 07:00 trip at ₦12,000 comes first; the others follow by departure. */
const find = async (seats = 1) => (await api.searchTrips({ from: 'abuja', to: 'makurdi', date: '2026-12-28', seats })).items
  .sort((a, b) => Number(b.driver.displayName === 'Musa A.') - Number(a.driver.displayName === 'Musa A.'));

async function becomeDriver() {
  await api.submitDriverVerification({ dateOfBirth: '1990-01-01', identityType: 'nin', identityNumber: '12345678901', identityFileId: 'a', licenceNumber: 'ABC12345', licenceExpiresOn: '2028-01-01', licenceFileId: 'b', selfieFileId: 'c' });
  const v = await api.addVehicle({ make: 'Toyota', model: 'Corolla', year: 2015, colour: 'Grey', plateNumber: 'ABC 123 DE', capacity: 4, documents: [] });
  await api.demoApproveDriver();
  return (seats = 3) => api.createTrip({
    vehicleId: v.id, originCityId: 'abuja', destinationCityId: 'gboko', pickup: { name: 'Kubwa' }, dropoff: { name: 'Main Market' },
    departureAt: watInstant('2026-12-28', '08:00'), estimatedArrivalAt: watInstant('2026-12-28', '15:00'), seats, farePerSeatKobo: 1000000,
  });
}

test('the opening offer has a floor and a ceiling', async () => {
  const [t] = await find();
  expect(t.minOfferKobo).toBe(600000);
  await expect(api.startNegotiation({ tripId: t.id, seats: 1, amountPerSeatKobo: 599900 })).rejects.toEqual(code('OFFER_OUT_OF_RANGE'));
  await expect(api.startNegotiation({ tripId: t.id, seats: 1, amountPerSeatKobo: 1200100 })).rejects.toEqual(code('OFFER_OUT_OF_RANGE'));
});

test('three counteroffers at most, taking turns, then accept or decline only', async () => {
  const [t] = await find();
  let n = await api.startNegotiation({ tripId: t.id, seats: 1, amountPerSeatKobo: 600000 });
  await expect(api.accept(n.id)).rejects.toEqual(code('NOT_YOUR_TURN'));
  pass(4000);
  n = await api.negotiation(n.id);
  expect(n).toMatchObject({ status: 'counteroffered', turn: 'passenger', countersUsed: 1, countersLeft: 2 });
  expect(n.can.counter!.minKobo).toBe(600100);
  expect(n.can.counter!.maxKobo).toBe(n.currentAmountPerSeatKobo - 100);
  n = await api.counter(n.id, { amountPerSeatKobo: n.can.counter!.minKobo });
  pass(4000);
  n = await api.negotiation(n.id);
  expect(n).toMatchObject({ turn: 'passenger', countersLeft: 0, can: { accept: true, decline: true, counter: null } });
  await expect(api.counter(n.id, { amountPerSeatKobo: 700000 })).rejects.toEqual(code('COUNTER_LIMIT_REACHED'));
  expect((await api.decline(n.id)).status).toBe('exhausted');
  expect((await api.bookings()).items).toHaveLength(0);
});

test('agreeing holds seats, and an unpaid hold gives them back', async () => {
  const [t] = await find(2);
  const b = await api.book({ tripId: t.id, seats: 2 });
  expect(b).toMatchObject({ status: 'awaiting_payment', fareTotalKobo: 2400000, feeKobo: 50000, totalKobo: 2450000, boardingCode: null, plateNumber: null });
  expect((await api.trip(t.id)).seatsAvailable).toBe(t.seatsAvailable - 2);
  pass(DEMO_CONFIG.paymentWindowMinutes * 60000);
  expect((await api.booking(b.id)).status).toBe('expired');
  expect((await api.trip(t.id)).seatsAvailable).toBe(t.seatsAvailable);
  await expect(api.initializePayment({ bookingId: b.id })).rejects.toEqual(code('PAYMENT_WINDOW_CLOSED'));
});

test('seats cannot be oversold', async () => {
  const [t] = await find();
  await api.book({ tripId: t.id, seats: t.seatsAvailable });
  await expect(api.book({ tripId: t.id, seats: 1 })).rejects.toEqual(code('SEATS_UNAVAILABLE'));
  expect(await find()).toHaveLength(4);
});

test('a failed payment keeps the hold, a good one confirms, and the journey runs to a review', async () => {
  const [t] = await find();
  const b = await api.book({ tripId: t.id, seats: 1 });
  const first = await api.initializePayment({ bookingId: b.id });
  await api.demoSettlePayment(first.payment.reference, false);
  expect((await api.payment(first.payment.reference)).status).toBe('failed');
  expect((await api.booking(b.id)).can.pay).toBe(true);
  const second = await api.initializePayment({ bookingId: b.id });
  await api.demoSettlePayment(second.payment.reference, true);
  const paid = await api.booking(b.id);
  expect(paid).toMatchObject({ status: 'confirmed', payBefore: null });
  expect(paid.boardingCode).toMatch(/^\d{4}$/);
  expect(paid.plateNumber).toBeTruthy();
  await expect(api.confirmArrival(b.id)).rejects.toEqual(code('INVALID_STATE'));
  await api.demoAdvanceJourney(b.id);
  await api.demoAdvanceJourney(b.id);
  expect(await api.tripLocation(t.id)).not.toBeNull();
  await api.demoAdvanceJourney(b.id);
  expect(await api.tripLocation(t.id)).toBeNull();
  expect((await api.booking(b.id)).status).toBe('in_progress');
  expect((await api.confirmArrival(b.id)).status).toBe('completed');
  await api.review(b.id, { rating: 5 });
  await expect(api.review(b.id, { rating: 5 })).rejects.toEqual(code('INVALID_STATE'));
});

test('a driver needs approval, then runs a trip with a boarding code', async () => {
  await expect(api.createTrip({ vehicleId: 'x', originCityId: 'abuja', destinationCityId: 'gboko', pickup: { name: 'a' }, dropoff: { name: 'b' }, departureAt: '', estimatedArrivalAt: '', seats: 1, farePerSeatKobo: 1 })).rejects.toEqual(code('DRIVER_NOT_APPROVED'));
  const post = await becomeDriver();
  await expect(post(5)).rejects.toEqual(code('VALIDATION_FAILED'));
  const t = await post();
  await expect(post()).rejects.toEqual(code('TRIP_CONFLICT'));
  await expect(api.book({ tripId: t.id, seats: 1 })).rejects.toEqual(code('OWN_TRIP'));
  const [n] = (await api.negotiations('driver')).items;
  expect(n).toMatchObject({ turn: 'driver', myRole: 'driver', can: { counter: { maxKobo: 1000000 } } });
  await api.accept(n.id);
  await expect(api.updateTrip(t.id, { farePerSeatKobo: 500000 })).rejects.toEqual(code('INVALID_STATE'));
  pass(4000);
  const [b] = await api.tripBookings(t.id);
  expect(b).toMatchObject({ status: 'confirmed', myRole: 'driver', boardingCode: null });
  await expect(api.startTrip(t.id)).rejects.toEqual(code('INVALID_STATE'));
  await expect(api.checkIn(b.id, '0000')).rejects.toEqual(code('BOARDING_CODE_INVALID'));
  await api.checkIn(b.id, await api.demoBoardingCode(b.id));
  await api.startTrip(t.id);
  await api.completeTrip(t.id);
  await expect(api.sendLocation(t.id, { lat: 9, lng: 7, recordedAt: '' })).rejects.toEqual(code('INVALID_STATE'));
  expect((await api.earnings()).readyKobo).toBe(n.currentAmountPerSeatKobo);
});

test('a driver who cancels sends everyone their money back', async () => {
  const t = await (await becomeDriver())();
  const [n] = (await api.negotiations('driver')).items;
  await api.accept(n.id);
  pass(4000);
  await api.cancelTrip(t.id, 'I am unwell');
  expect((await api.tripBookings(t.id))[0].status).toBe('refund_pending');
});

test('the wallet pays first, gives its part back, and can pay for everything', async () => {
  expect(await api.redeem('welcome')).toMatchObject({ balanceKobo: 0, creditKobo: 200000 });
  await expect(api.redeem('WELCOME')).rejects.toEqual(code('PROMO_INVALID'));
  const [t] = await find();
  const b = await api.book({ tripId: t.id, seats: 1 });
  const { payment, checkoutUrl } = await api.initializePayment({ bookingId: b.id, useWallet: true });
  expect(checkoutUrl).not.toBe('');
  expect(payment.amountKobo).toBe(b.totalKobo - 200000);
  expect(await api.booking(b.id)).toMatchObject({ fromWalletKobo: 200000 });
  await api.initializePayment({ bookingId: b.id, useWallet: false });
  expect(await api.wallet()).toMatchObject({ creditKobo: 200000 });

  const { topUp } = await api.startTopUp(2000000);
  await api.demoSettlePayment(topUp.reference, true);
  expect(await api.topUp(topUp.reference)).toMatchObject({ status: 'successful' });
  const all = await api.initializePayment({ bookingId: b.id, useWallet: true });
  expect(all).toMatchObject({ checkoutUrl: '', payment: { status: 'successful', gateway: 'wallet' } });
  expect((await api.booking(b.id)).status).toBe('confirmed');
  expect(await api.wallet()).toMatchObject({ creditKobo: 0, balanceKobo: 2000000 + 200000 - b.totalKobo });
});

test('a card refund goes back to the card, or to the wallet when asked', async () => {
  for (const refundTo of ['original', 'wallet'] as const) {
    const [t] = await find();
    const b = await api.book({ tripId: t.id, seats: 1 });
    await api.demoSettlePayment((await api.initializePayment({ bookingId: b.id })).payment.reference, true);
    const { refundKobo } = await api.cancellation(b.id);
    expect((await api.cancelBooking(b.id, { reason: 'Plans changed', refundTo })).status).toBe(refundTo === 'wallet' ? 'refunded' : 'refund_pending');
    expect((await api.wallet()).balanceKobo).toBe(refundTo === 'wallet' ? refundKobo : 0);
  }
});

test('an identity check needs agreement, then a decision', async () => {
  const input = { dateOfBirth: '1995-05-05', identityType: 'nin' as const, identityNumber: '12345678901', identityFileId: 'a', selfieFileId: 'b', address: '1 Sample Street, Jos', identityCheckConsent: true as const };
  await expect(api.submitKyc({ ...input, identityCheckConsent: false as never })).rejects.toEqual(code('CONSENT_REQUIRED'));
  expect(await api.submitKyc(input)).toMatchObject({ status: 'pending', identityNumberMasked: '•••••••8901' });
  await api.demoApproveKyc();
  expect((await api.me()).kycStatus).toBe('approved');
});

test('a card payment is never smaller than the gateway takes', () => {
  expect(walletPart(1000000, 0)).toBe(0);
  expect(walletPart(1000000, 995000)).toBe(990000);
  expect(walletPart(1000000, 2000000)).toBe(1000000);
});

test('short rides around Abuja are on sale and can be offered', async () => {
  const { items } = await api.searchTrips({ from: 'kubwa', to: 'wuse', date: '2026-12-28' });
  expect(items).toHaveLength(5);
  expect(Date.parse(items[0].estimatedArrivalAt) - Date.parse(items[0].departureAt)).toBe(45 * 60000);
  for (const t of items) expect(t.farePerSeatKobo % 10000).toBe(0);
});

test('a short ride has its own fee and refund rule', async () => {
  const [short] = (await api.searchTrips({ from: 'kubwa', to: 'wuse', date: '2026-12-28' })).items;
  const [long] = await find();
  expect([short.scope, long.scope]).toEqual(['local', 'intercity']);
  const b = await api.book({ tripId: short.id, seats: 1 });
  expect(b.feeKobo).toBe(DEMO_CONFIG.local.fee.type === 'fixed' ? DEMO_CONFIG.local.fee.amountKobo : 0);
  await api.demoSettlePayment((await api.initializePayment({ bookingId: b.id })).payment.reference, true);
  now = Date.parse(short.departureAt) - 2 * 3600000;
  expect((await api.cancellation(b.id)).refundKobo).toBe(b.fareTotalKobo);
  now += 1.5 * 3600000;
  expect((await api.cancellation(b.id)).refundKobo).toBe(b.fareTotalKobo / 2);
});

test('a city also finds rides from its areas, and trips inside one state are only around a city', async () => {
  const on = (from: string, to: string) => api.searchTrips({ from, to, date: '2026-12-28' }).then((p) => p.items.length);
  expect(await on('kubwa', 'makurdi')).toBe(5);
  expect(await on('suleja', 'kubwa')).toBe(0);
  const post = await becomeDriver();
  await post();
  const trip = { pickup: { name: 'One' }, dropoff: { name: 'Two' }, departureAt: watInstant('2026-12-29', '08:00'), estimatedArrivalAt: watInstant('2026-12-29', '09:00'), seats: 2, farePerSeatKobo: 150000 };
  const vehicleId = (await api.vehicles())[0].id;
  await expect(api.createTrip({ ...trip, vehicleId, originCityId: 'makurdi', destinationCityId: 'gboko' })).rejects.toEqual(code('VALIDATION_FAILED'));
  expect(await api.createTrip({ ...trip, vehicleId, originCityId: 'suleja', destinationCityId: 'wuse' })).toMatchObject({ scope: 'local', minOfferKobo: 75000 });
  expect((await api.searchTrips({ from: 'abuja', to: 'wuse', date: '2026-12-29' })).items.length).toBeGreaterThan(20);
});

test('a face check has four steps, gives a selfie once, and runs out', async () => {
  const c = await api.startLiveness();
  expect(c.steps).toHaveLength(4);
  expect(c.steps[0]).toBe('look_straight');
  const photos = c.steps.map((s) => new Blob([s]));
  await expect(api.sendLiveness(c.id, photos.slice(1))).rejects.toEqual(code('VALIDATION_FAILED'));
  const done = await api.sendLiveness(c.id, photos);
  expect(done).toMatchObject({ status: 'passed', test: true, selfieFileId: expect.any(String) });
  expect(await api.sendLiveness(c.id, photos)).toEqual(done);
  const late = await api.startLiveness();
  pass(6 * 60000);
  expect(await api.sendLiveness(late.id, photos)).toMatchObject({ status: 'expired', selfieFileId: null });
});
