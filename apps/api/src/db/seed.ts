// Demo data for development. Runs through the real services, so every record is one the app could make.
import { NestFactory } from '@nestjs/core';
import { eq, sql } from 'drizzle-orm';
import type { AdminRole } from '../../contract/interride-api.js';
import { FilesService } from '../accounts/files.service.js';
import { DriversService } from '../accounts/drivers.service.js';
import { KycService } from '../accounts/kyc.js';
import { CommunityService } from '../admin/community.js';
import { DirectoryService } from '../admin/directory.js';
import { FleetService } from '../admin/fleet.js';
import { KycDeskService } from '../admin/kyc.js';
import { MoneyService } from '../admin/money.js';
import { PeopleService } from '../admin/people.js';
import { ApprovalsService, WalletDeskService } from '../admin/wallets.js';
import { AppModule } from '../app.module.js';
import { BookingsService } from '../bookings/bookings.service.js';
import { NegotiationsService } from '../bookings/negotiations.service.js';
import type { Actor, UserRow } from '../common/auth.js';
import { hashPassword } from '../common/crypto.js';
import { DAY, HOUR, MINUTE, iso, lagosDate, lagosTime } from '../common/time.js';
import { config } from '../config.js';
import { LivenessService } from '../identity/liveness.js';
import { Jobs } from '../jobs.js';
import { Gateway } from '../payments/gateway.js';
import { PaymentsService } from '../payments/payments.service.js';
import { PayoutsService } from '../payments/payouts.service.js';
import { SandboxGateway } from '../payments/sandbox.gateway.js';
import { SupportService } from '../support/support.js';
import { TripsService } from '../trips/trips.service.js';
import { WalletsService } from '../wallets/wallets.service.js';
import { Db } from './db.js';
import { admins, bookings as bookingTable, payments as paymentTable, tripLocations, trips as tripTable, users } from './schema.js';

if (config.NODE_ENV === 'production') throw new Error('The demo data has public passwords. Never load it in production.');

const PASSWORD = 'ride2geda-demo';
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
const db = app.get(Db);
if (await db.orm.$count(users)) {
  console.log('There is data here already. Empty the database first.');
  await app.close();
  process.exit(1);
}
const [files, drivers, people, money, trips, negotiations, bookings, payments, payouts, support, jobs] = [
  app.get(FilesService),
  app.get(DriversService),
  app.get(PeopleService),
  app.get(MoneyService),
  app.get(TripsService),
  app.get(NegotiationsService),
  app.get(BookingsService),
  app.get(PaymentsService),
  app.get(PayoutsService),
  app.get(SupportService),
  app.get(Jobs),
];
const [kyc, kycDesk, fleet, walletDesk, approvals, wallets, community, directory] = [
  app.get(KycService),
  app.get(KycDeskService),
  app.get(FleetService),
  app.get(WalletDeskService),
  app.get(ApprovalsService),
  app.get(WalletsService),
  app.get(CommunityService),
  app.get(DirectoryService),
];
const liveness = app.get(LivenessService);
const gateway = app.get(Gateway) as SandboxGateway;
const passwordHash = await hashPassword(PASSWORD);

// ── People ──

const staff = {} as Record<AdminRole, Actor>;
for (const [role, name] of [
  ['super_admin', 'Super Admin'],
  ['verifier', 'Vera Verifier'],
  ['support', 'Sam Support'],
  ['finance', 'Fola Finance'],
] as const) {
  const [admin] = await db.orm
    .insert(admins)
    .values({ name, email: `${role.replace('_', '')}@ride2geda.test`, passwordHash, role })
    .returning();
  staff[role] = { admin: admin!, ip: null };
}

let nextPhone = 8030000001;
async function user(legalName: string): Promise<UserRow> {
  const [row] = await db.orm
    .insert(users)
    .values({
      legalName,
      phone: `+234${nextPhone++}`,
      phoneVerifiedAt: new Date(),
      email: `${legalName.split(' ')[0]!.toLowerCase()}@ride2geda.test`,
      passwordHash,
      termsVersion: config.TERMS_VERSION,
      emergencyContact: { name: 'Family Contact', phone: '+2348039999999', relationship: 'Sibling' },
    })
    .returning();
  return row!;
}

/** Goes through the liveness check. The test provider fails one photo sent four times, and is down for numbers ending in 9999. */
async function faceCheck(who: UserRow, honest = true): Promise<string | null> {
  const { id, steps } = await liveness.start(who);
  const photos = steps.map((_, i) => Buffer.concat([PIXEL, Buffer.from([honest ? i : 0])]));
  return (await liveness.submit(who, id, photos)).selfieFileId;
}

async function driver(legalName: string, car: [make: string, model: string, year: number, colour: string, plate: string, capacity: number], approve = true) {
  const row = await user(legalName);
  const upload = async (purpose: 'identity' | 'licence' | 'selfie' | 'vehicle') => (await files.save(row.id, purpose, PIXEL)).id;
  const nextYear = lagosDate(new Date(Date.now() + 365 * DAY));
  await drivers.submit(row.id, {
    dateOfBirth: '1986-04-12',
    identityType: 'nin',
    identityNumber: `1234567${row.phone.slice(-4)}`,
    identityFileId: await upload('identity'),
    licenceNumber: `ABC${row.phone.slice(-6)}`,
    licenceExpiresOn: nextYear,
    licenceFileId: await upload('licence'),
    selfieFileId: approve ? (await faceCheck(row))! : await upload('selfie'),
    identityCheckConsent: approve, // Peter has not agreed to it
  });
  const [make, model, year, colour, plateNumber, capacity] = car;
  const vehicle = await drivers.addVehicle(row.id, {
    make,
    model,
    year,
    colour,
    plateNumber,
    capacity,
    documents: [
      { type: 'registration', fileId: await upload('vehicle') },
      { type: 'insurance', fileId: await upload('vehicle'), expiresOn: nextYear },
      { type: 'roadworthiness', fileId: await upload('vehicle'), expiresOn: nextYear },
    ],
  });
  if (approve) {
    await people.decideDriver(staff.verifier, row.id, { decision: 'approve' });
    await people.decideVehicle(staff.verifier, vehicle.id, { decision: 'approve' });
    await payouts.setBankAccount(row.id, { bankCode: '058', accountNumber: `01234${row.phone.slice(-5)}` });
  }
  return { user: row, vehicleId: vehicle.id };
}

const amaka = await user('Amaka Okafor');
const tunde = await user('Tunde Bakare');
const ngozi = await user('Ngozi Eze');
const musa = await driver('Musa Abdullahi', ['Toyota', 'Camry', 2012, 'Silver', 'ABC123XY', 4]);
const grace = await driver('Grace Ochefu', ['Honda', 'Accord', 2014, 'Black', 'KJA456BC', 4]);
const ibrahim = await driver('Ibrahim Sani', ['Toyota', 'Sienna', 2011, 'Blue', 'GWA789DE', 6]);
await driver('Peter Danjuma', ['Kia', 'Rio', 2015, 'White', 'JOS321FG', 4], false);

// Passengers' identity checks. The test provider answers by the number's last four digits.
const chidi = await user('Chidi Nwosu');
const halima = await user('Halima Yusuf');
const emeka = await user('Emeka Obi');
const bola = await user('Bola Adeyemi');
async function verify(who: UserRow, identityNumber: string, live = true, phone = who.phone) {
  await kyc.submit(who, {
    dateOfBirth: '1994-08-21',
    identityType: 'nin',
    identityNumber,
    identityFileId: (await files.save(who.id, 'identity', PIXEL)).id,
    selfieFileId: live ? (await faceCheck({ ...who, phone }))! : (await files.save(who.id, 'selfie', PIXEL)).id,
    address: '14 Adetokunbo Ademola Crescent, Wuse 2, Abuja',
    identityCheckConsent: true,
  });
}
await verify(amaka, '22222220001');
await verify(chidi, '22222220002');
await verify(tunde, '22222220003', false); // an ordinary selfie
await verify(halima, '22222221111'); // does not match
await verify(emeka, '22222220000', true, '+2348030009999'); // no such number
for (let i = 0; i < 3; i++) await faceCheck(bola, false); // held up a photo three times first
await verify(bola, '22222220002'); // the same number as Chidi
await kycDesk.decide(staff.verifier, `customer_${amaka.id}`, { decision: 'approve' });
await kycDesk.decide(staff.verifier, `customer_${chidi.id}`, { decision: 'approve' });

// ── Companies, buses and terminals ──

const inDays = (days: number) => lagosDate(new Date(Date.now() + days * DAY));
const paper = async (type: 'cac_certificate' | 'operating_licence', expiresOn?: string) => ({
  type,
  fileId: (await files.save(null, 'company', PIXEL)).id,
  expiresOn,
});
async function company(name: string, rcNumber: string, cityId: string, contactName: string, licenceDays: number) {
  const { id, kycCaseId } = await fleet.saveCompany(staff.verifier, null, {
    name,
    rcNumber,
    cityId,
    contactName,
    phone: '+2348039000001',
    email: `office@${name.split(' ')[0]!.toLowerCase()}.test`,
    address: '5 Transport Road',
    directors: [{ name: contactName }],
    documents: [await paper('cac_certificate'), await paper('operating_licence', inDays(licenceDays))],
  });
  await kycDesk.runCheck(staff.verifier, kycCaseId, { type: 'cac' });
  return { id, kycCaseId };
}
const benue = await company('Middle Belt Express', 'RC1000001', 'makurdi', 'Terna Iorfa', 12);
const coastal = await company('Coastal Lines', 'RC1000002', 'lagos', 'Folake Adebayo', 300);
await company('Plateau Shuttle', 'RC1001111', 'jos', 'Dung Pam', 200);
for (const c of [benue, coastal]) await kycDesk.decide(staff.verifier, c.kycCaseId, { decision: 'approve' });

const terminal = (name: string, cityId: string, lat: number, lng: number, companyIds: string[]) =>
  fleet.saveTerminal(staff.verifier, null, { name, cityId, lat, lng, address: 'Main road', phone: '+2348039000002', opensAt: '05:00', closesAt: '21:00', companyIds });
const utako = await terminal('Utako Park', 'abuja', 9.0667, 7.4333, [benue.id, coastal.id]);
const northBank = await terminal('North Bank Terminal', 'makurdi', 7.7549, 8.5521, [benue.id]);
const ojota = await terminal('Ojota Terminal', 'lagos', 6.5869, 3.3789, [coastal.id]);

async function bus(companyId: string, plateNumber: string, model: string, seats: number, insuranceDays: number, approve = true) {
  const row = await fleet.saveBus(staff.verifier, null, {
    companyId,
    plateNumber,
    make: 'Toyota',
    model,
    year: 2019,
    seats,
    airConditioned: true,
    insuranceExpiresOn: inDays(insuranceDays),
    roadworthinessExpiresOn: inDays(180),
  });
  if (approve) await fleet.decideBus(staff.verifier, row.id, { decision: 'approve' });
  return row;
}
const hiace = await bus(benue.id, 'MKD204XA', 'Hiace', 14, 20);
const coaster = await bus(coastal.id, 'LND881XB', 'Coaster', 30, 240);
await bus(coastal.id, 'LND882XB', 'Coaster', 30, 240, false);
for (const [companyId, from, to, busId, departsAt, hours, fare] of [
  [benue.id, utako.id, northBank.id, hiace.id, '07:00', 5, 9_000],
  [benue.id, northBank.id, utako.id, hiace.id, '14:00', 5, 9_000],
  [coastal.id, ojota.id, utako.id, coaster.id, '06:30', 12, 28_000],
] as const) {
  await fleet.saveSchedule(staff.verifier, null, {
    companyId,
    fromTerminalId: from,
    toTerminalId: to,
    busId,
    days: [1, 2, 3, 4, 5, 6],
    departsAt,
    durationMinutes: hours * 60,
    farePerSeatKobo: fare * 100,
  });
}
await fleet.setDriver(staff.verifier, benue.id, ibrahim.user.id, true);

// ── Trips ──

const PLACES: Record<string, string> = {
  abuja: 'Jabi Motor Park',
  makurdi: 'Wurukum Roundabout',
  jos: 'Terminus',
  kaduna: 'Television Garage',
  lagos: 'Ojota',
  ibadan: 'Challenge',
  gboko: 'Gboko Main Park',
  otukpo: 'Otukpo Main Park',
  kubwa: 'NYSC Junction',
  nyanya: 'Under Bridge',
  lugbe: 'Federal Housing Gate',
  gwarinpa: 'Charly Boy Junction',
  suleja: 'IBB Market',
  mararaba: 'Orange Market',
  wuse: 'Berger Junction',
};
type Driver = typeof musa;

function publish(d: Driver, from: string, to: string, departure: Date, hours: number, seats: number, naira: number) {
  return trips.create(d.user, {
    vehicleId: d.vehicleId,
    originCityId: from,
    destinationCityId: to,
    pickup: { name: PLACES[from]! },
    dropoff: { name: PLACES[to]! },
    departureAt: iso(departure),
    estimatedArrivalAt: iso(new Date(departure.getTime() + hours * HOUR)),
    seats,
    farePerSeatKobo: naira * 100,
    luggageAllowance: 'One bag each',
  });
}
async function pay(passenger: UserRow, bookingId: string, useWallet = false) {
  const { payment } = await payments.initialize(passenger, { bookingId, useWallet });
  if (payment.gateway === 'wallet') return;
  await gateway.finish(payment.reference, 'success');
  await payments.check(payment.reference);
}
async function book(passenger: UserRow, tripId: string, seats = 1, useWallet = false) {
  const booking = await bookings.create(passenger, { tripId, seats });
  await pay(passenger, booking.id, useWallet);
  return booking.id;
}
async function board(d: Driver, bookingId: string) {
  const [row] = await db.orm.select().from(bookingTable).where(eq(bookingTable.id, bookingId));
  await bookings.checkIn(d.user, bookingId, row!.boardingCode);
}
/** Moves a finished trip and its records into the past, for the reports. */
async function age(tripId: string, days: number) {
  const back = sql.raw(`interval '${days} days'`);
  await db.orm.execute(sql`update trips set departure_at = departure_at - ${back}, estimated_arrival_at = estimated_arrival_at - ${back},
    started_at = started_at - ${back}, completed_at = completed_at - ${back}, created_at = created_at - ${back} where id = ${tripId}`);
  await db.orm.execute(sql`update ledger_entries set created_at = created_at - ${back} where booking_id in (select id from bookings where trip_id = ${tripId})`);
  await db.orm.execute(sql`update payments set created_at = created_at - ${back}, paid_at = paid_at - ${back} where booking_id in (select id from bookings where trip_id = ${tripId})`);
  await db.orm.execute(sql`update bookings set created_at = created_at - ${back}, confirmed_at = confirmed_at - ${back},
    completed_at = completed_at - ${back} where trip_id = ${tripId}`);
}

const soon = () => new Date(Date.now() + HOUR);

for (const [days, d, riders, rating] of [
  [44, musa, [amaka, chidi], 4],
  [37, grace, [tunde], 5],
  [31, ibrahim, [ngozi, chidi, amaka], 5],
  [24, musa, [chidi], 3],
  [18, ibrahim, [tunde, ngozi], 5],
  [12, musa, [amaka, tunde], 5],
  [9, grace, [amaka], 5],
  [6, ibrahim, [ngozi, tunde], 4],
  [3, musa, [amaka], 5],
] as const) {
  const trip = await publish(d, 'abuja', 'makurdi', soon(), 5, 4, 12_000);
  const ids: [UserRow, string][] = [];
  for (const rider of riders) ids.push([rider, await book(rider, trip.id)]);
  for (const [, id] of ids) await board(d, id);
  await trips.start(d.user, trip.id);
  await trips.complete(d.user, trip.id);
  for (const [rider, id] of ids) {
    await bookings.confirmArrival(rider, id);
    await bookings.review(rider, id, { rating, comment: rating === 3 ? 'Good. Call me on my other line next time.' : 'Smooth trip, left on time.' });
  }
  await age(trip.id, days);
}
const ready = await money.settlements({ page: 1, pageSize: 9, status: 'ready' });
for (const s of ready.items) await money.changeSettlement(staff.finance, s.id, 'release');

// A dispute waiting for a decision.
const disputed = await publish(grace, 'abuja', 'jos', soon(), 4, 3, 9_000);
const disputedId = await book(ngozi, disputed.id);
await board(grace, disputedId);
await trips.start(grace.user, disputed.id);
await trips.complete(grace.user, disputed.id);
await bookings.dispute(ngozi, disputedId, { description: 'The driver dropped me an hour away from the agreed place.' });
await age(disputed.id, 1);

// A trip under way now.
const moving = await publish(ibrahim, 'abuja', 'kaduna', soon(), 3, 6, 6_000);
const movingId = await book(tunde, moving.id, 2);
await board(ibrahim, movingId);
await trips.start(ibrahim.user, moving.id, { lat: 9.4, lng: 7.4, recordedAt: iso(new Date()) });
await db.orm.insert(tripLocations).values(
  [9.06, 9.14, 9.22, 9.31].map((lat, i) => ({ tripId: moving.id, lat, lng: 7.49 - i * 0.02, recordedAt: new Date(Date.now() - (4 - i) * 5 * MINUTE) })),
);

// Upcoming trips every day for two weeks.
for (let day = 1; day <= 14; day++) {
  const date = lagosDate(new Date(Date.now() + day * DAY));
  await publish(musa, 'abuja', 'makurdi', lagosTime(date, '07:00'), 5, 3, 12_000);
  await publish(grace, 'abuja', 'makurdi', lagosTime(date, '09:30'), 5, 2, 13_000);
  await publish(ibrahim, 'abuja', 'makurdi', lagosTime(date, '14:00'), 5, 5, 10_500);
  await publish(ibrahim, 'lagos', 'ibadan', lagosTime(date, '06:00'), 3, 5, 5_000);
}
const upcoming = await db.orm.select().from(tripTable).where(eq(tripTable.status, 'published')).orderBy(tripTable.departureAt);
const [ibadan, first, second, third] = upcoming;

// Daily rides around Abuja, and the other Benue towns.
const blessing = await driver('Blessing Danladi', ['Toyota', 'Corolla', 2013, 'Grey', 'ABC987KL', 4]);
const sunday = await driver('Sunday Ogbu', ['Honda', 'Pilot', 2012, 'Black', 'OTK654MN', 6]);
for (let day = 1; day <= 14; day++) {
  const date = lagosDate(new Date(Date.now() + day * DAY));
  await publish(blessing, 'kubwa', 'wuse', lagosTime(date, '06:45'), 1, 3, 1_500);
  await publish(blessing, 'wuse', 'gwarinpa', lagosTime(date, '12:30'), 1, 3, 1_000);
  await publish(blessing, 'wuse', 'kubwa', lagosTime(date, '17:30'), 1, 3, 1_500);
  const [from, to, naira] = ([['kubwa', 'gboko', 14_000], ['gboko', 'abuja', 14_000], ['abuja', 'otukpo', 11_000], ['otukpo', 'nyanya', 11_000]] as const)[day % 4]!;
  await publish(sunday, from, to, lagosTime(date, '08:00'), 6, 5, naira);
}
for (const [from, to, time] of [['suleja', 'wuse', '06:30'], ['nyanya', 'wuse', '08:30'], ['mararaba', 'lugbe', '16:00']] as const) {
  await publish(sunday, from, to, lagosTime(lagosDate(new Date(Date.now() + 15 * DAY)), time), 1, 4, 2_000);
}

// Negotiations in each state.
await negotiations.open(amaka, { tripId: first!.id, seats: 1, amountPerSeatKobo: 9_800_00 });
const countered = await negotiations.open(tunde, { tripId: second!.id, seats: 1, amountPerSeatKobo: 10_000_00 });
await negotiations.counter(grace.user, countered.id, 12_000_00);
const agreed = await negotiations.open(ngozi, { tripId: third!.id, seats: 2, amountPerSeatKobo: 8_000_00 });
await negotiations.counter(ibrahim.user, agreed.id, 10_000_00);
await negotiations.counter(ngozi, agreed.id, 9_000_00);
const { booking } = await negotiations.accept(ibrahim.user, agreed.id);
await pay(ngozi, booking.id);
const refused = await negotiations.open(amaka, { tripId: ibadan!.id, seats: 1, amountPerSeatKobo: 2_500_00 });
await negotiations.decline(ibrahim.user, refused.id);

const cancelled = await book(tunde, first!.id);
await bookings.cancel(tunde, cancelled, { reason: 'My plans changed' });
await support.create(amaka, {
  category: 'complaint',
  subject: 'I left my umbrella in the car',
  description: 'A black umbrella, on the back seat of the Camry. Please ask the driver.',
});

// ── Wallets, credit, approvals and a chargeback ──

async function change(who: UserRow, bucket: 'balance' | 'credit', amountKobo: number, note: string, expiresOn?: string) {
  const { id } = await walletDesk.ofUser(who.id);
  return walletDesk.requestChange(staff.support, id, { bucket, amountKobo, note, expiresOn });
}
const approve = async (request: { id: string }) => approvals.decide(staff.finance, request.id, true);
await approve(await change(amaka, 'credit', 2_000_00, 'Sorry about the late start on your last trip', inDays(60)));
await approve(await change(tunde, 'balance', 4_000_00, 'Fare difference from your last trip'));
await approve(await change(tunde, 'credit', 1_500_00, 'Thank you for your patience', inDays(5)));
await change(ngozi, 'credit', 3_000_00, 'Goodwill after the Jos trip', inDays(90));

await walletDesk.createPromotion(staff.finance, {
  code: 'WELCOME1000',
  description: 'NGN 1,000 towards a first ride',
  creditKobo: 1_000_00,
  creditValidDays: 30,
  startsAt: iso(new Date(Date.now() - DAY)),
  endsAt: iso(new Date(Date.now() + 90 * DAY)),
  usageLimit: 500,
  newCustomersOnly: true,
});
await wallets.redeem(halima, 'WELCOME1000', { page: 1, pageSize: 20 });
await wallets.redeem(emeka, 'WELCOME1000', { page: 1, pageSize: 20 });

const at14 = upcoming.filter((t) => t.driverId === ibrahim.user.id && t.originCityId === 'abuja');
await book(amaka, at14[1]!.id, 1, true); // part credit, part card
const wholeCar = await book(chidi, at14[2]!.id, 5);
const paymentOf = async (bookingId: string) => (await db.orm.select().from(paymentTable).where(eq(paymentTable.bookingId, bookingId)))[0]!;
await money.refund(staff.finance, (await paymentOf(wholeCar)).id, { reason: 'The wedding was moved to another state' }); // waits for approval
const contested = await book(bola, at14[3]!.id);
await payments.chargeback({
  kind: 'chargeback',
  paymentReference: (await paymentOf(contested)).reference,
  reason: 'fraud',
  respondBy: new Date(Date.now() + 5 * DAY),
});

// ── Notes, reviews and announcements ──

await directory.addNote(staff.support, ngozi.id, 'Prefers to be called after 5 pm.');
const { items: ratings } = await community.reviews({ page: 1, pageSize: 50 });
await community.setHidden(staff.support, ratings.find((review) => review.rating === 3)!.id, true, 'Shared a phone number');
await community.announce(staff.support, {
  title: 'Travelling for the holidays?',
  body: 'Seats go quickly in the last week of December. Book early.',
  audience: 'customers',
});
// Chidi's face photos are old enough to be deleted.
await db.orm.execute(sql`update liveness_checks set created_at = created_at - interval '31 days', finished_at = finished_at - interval '31 days', consent_at = consent_at - interval '31 days' where user_id = ${chidi.id}`);
await jobs.runAll();
await app.close();

console.log(`Demo data is ready. Every password is "${PASSWORD}".
Admins:     superadmin@ride2geda.test, verifier@…, support@…, finance@…
Passengers: amaka@ride2geda.test (08030000001), tunde@…, ngozi@…
            chidi@…, halima@…, emeka@…, bola@… (identity checks with each outcome)
Drivers:    musa@ride2geda.test, grace@…, ibrahim@…, blessing@… (daily rides around Abuja); peter@… waits for approval`);
