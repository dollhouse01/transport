import assert from 'node:assert/strict';
import { test } from 'node:test';
import { io } from 'socket.io-client';
import type { KycCaseDetail, Page, TrackedTrip } from '../contract/interride-api.js';
import { admin, applyToDrive, approvedDriver, at, base, call, type Caller, departIn, type Driver, HOUR, jobs, naira, ok, paidBooking, publish, refused, signUp, sql, upload, useApp } from './harness.js';

let verifier: { token: string };
let support: { token: string };
let superAdmin: { token: string };
let totpCode: (secret: string, step: number) => string;
useApp(async () => {
  ({ totpCode } = await import('../src/common/totp.js'));
  [verifier, support, superAdmin] = [await admin('verifier'), await admin('support'), await admin('super_admin')];
});

const day = (days: number) => at(days * 24 * HOUR).slice(0, 10);
/** Work done after the reply, such as the automatic NIN check. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

async function submitKyc(who: Caller, identityNumber: string, changes = {}) {
  return ok('POST', '/kyc', who, {
    dateOfBirth: '1995-02-01',
    identityType: 'nin',
    identityNumber,
    identityFileId: await upload(who, 'identity'),
    selfieFileId: await upload(who, 'selfie'),
    address: '12 Aminu Kano Crescent, Abuja',
    identityCheckConsent: true,
    ...changes,
  });
}
const kycCase = (id: string) => ok<KycCaseDetail>('GET', `/admin/kyc/${id}`, verifier);

test('a passenger is verified, and only then may book when the rule is on', async () => {
  const [driver, amaka] = [await approvedDriver(), await signUp()];
  const trip = await publish(driver);
  assert.equal((await ok('GET', '/kyc', amaka)).status, 'not_submitted');
  await ok('PATCH', '/admin/settings', superAdmin, { customerKycRequired: true });
  await refused('KYC_REQUIRED', 'POST', '/bookings', amaka, { tripId: trip.id, seats: 1 });
  await refused('KYC_REQUIRED', 'POST', '/negotiations', amaka, { tripId: trip.id, seats: 1, amountPerSeatKobo: naira(10_000) });

  const reply = await submitKyc(amaka, '22345678905');
  assert.equal(reply.status, 'pending');
  assert.equal(reply.identityNumberMasked, '•••••••8905');
  await settle();
  const found = await kycCase(`customer_${amaka.id}`);
  assert.equal(found.checks[0]!.status, 'passed');
  assert.equal(found.checks[0]!.runBy, 'Automatic');
  assert.ok(!JSON.stringify(found).includes('22345678905'), 'nobody sees the full NIN');
  await refused('FORBIDDEN', 'POST', `/admin/kyc/${found.id}/decision`, support, { decision: 'approve' });
  await ok('POST', `/admin/kyc/${found.id}/decision`, verifier, { decision: 'approve' });
  assert.equal((await ok('GET', '/me', amaka)).kycStatus, 'approved');
  await ok('POST', '/bookings', amaka, { tripId: trip.id, seats: 1 });
  await ok('PATCH', '/admin/settings', superAdmin, { customerKycRequired: false });
});

test('a NIN check tells no match, no record and no answer apart', async () => {
  for (const [nin, status] of [['32345671111', 'mismatch'], ['32345670000', 'not_found'], ['32345679999', 'unavailable']] as const) {
    const who = await signUp();
    await submitKyc(who, nin);
    await settle();
    const found = await kycCase(`customer_${who.id}`);
    assert.equal(found.checks[0]!.status, status);
    assert.equal(found.status, 'pending', 'a check never decides');
  }
});

test('no check without consent, and a new submission needs a new check', async () => {
  const who = await signUp('Peter Danjuma');
  await applyToDrive(who);
  const id = `driver_${who.id}`;
  await refused('CONSENT_REQUIRED', 'POST', `/admin/kyc/${id}/checks`, verifier, { type: 'nin' });
  await refused('VALIDATION_FAILED', 'POST', `/admin/kyc/${id}/checks`, verifier, { type: 'cac' });
  await ok('POST', `/admin/users/${who.id}/driver-decision`, verifier, { decision: 'request_update', reason: 'Please agree to the check' });
  await applyToDrive(who, 4, { identityCheckConsent: true });
  await settle();
  const checked = await ok<KycCaseDetail>('POST', `/admin/kyc/${id}/checks`, verifier, { type: 'driving_licence' });
  assert.deepEqual(checked.checks.map((c) => c.type).sort(), ['driving_licence', 'face_match', 'id_photo', 'nin']);
  await applyToDrive(who, 4, { identityCheckConsent: false });
  const again = await kycCase(id);
  assert.equal(again.checks.length, 0);
  assert.equal(again.checkHistory.length, 4);
});

test('the desk assigns cases, and shows a NIN used on two accounts', async () => {
  const [one, two] = [await signUp('Ada Obi'), await signUp('Ada Obi')];
  await submitKyc(one, '42345678901');
  await submitKyc(two, '42345678901');
  const found = await kycCase(`customer_${two.id}`);
  assert.deepEqual(found.sameIdentity.map((p) => p.id), [one.id]);
  await jobs.runAll();
  const flags = await ok('GET', `/admin/risk-flags?userId=${one.id}`, verifier);
  assert.equal(flags.items[0].kind, 'shared_identity');
  await jobs.runAll();
  assert.equal((await ok('GET', `/admin/risk-flags?userId=${one.id}`, verifier)).total, 1, 'raised once');
  assert.equal((await ok('POST', `/admin/risk-flags/${flags.items[0].id}/decision`, verifier, { status: 'cleared', note: 'Twins' })).decidedBy.name, 'verifier');

  const me = await ok('GET', '/admin/me', verifier);
  const helper = await ok('GET', '/admin/me', support);
  await refused('VALIDATION_FAILED', 'POST', `/admin/kyc/${found.id}/assign`, verifier, { adminId: helper.id });
  await ok('POST', `/admin/kyc/${found.id}/assign`, verifier, { adminId: me.id });
  const mine = await ok<Page<{ id: string }>>('GET', `/admin/kyc?assignedTo=${me.id}&subjectType=customer`, verifier);
  assert.deepEqual(mine.items.map((c) => c.id), [found.id]);
  await refused('NOT_FOUND', 'GET', '/admin/kyc/constructor_x', verifier);
});

test('a company with its papers, buses, terminals and timetable', async () => {
  const form = new FormData();
  form.set('file', new Blob([Buffer.from('%PDF-1.4 test')]), 'cac.pdf');
  const { id: fileId } = await ok('POST', '/admin/files', verifier, form);
  const details = {
    name: 'Benue Links',
    rcNumber: '123456',
    phone: '08031112222',
    email: 'office@benuelinks.test',
    cityId: 'makurdi',
    address: '1 Railway Bypass',
    contactName: 'Terna Iorfa',
    directors: [{ name: 'Terna Iorfa' }],
    documents: [{ type: 'operating_licence', fileId, expiresOn: day(10) }],
  };
  const amaka = await signUp();
  const stolen = await upload(amaka, 'identity');
  await refused('VALIDATION_FAILED', 'POST', '/admin/companies', verifier, { ...details, documents: [{ type: 'other', fileId: stolen }] });
  const company = await ok('POST', '/admin/companies', verifier, details);
  assert.equal(company.rcNumber, 'RC123456');
  await refused('VALIDATION_FAILED', 'POST', '/admin/companies', verifier, { ...details, name: 'Another' });
  const checked = await ok<KycCaseDetail>('POST', `/admin/kyc/${company.kycCaseId}/checks`, verifier, { type: 'cac' });
  assert.equal(checked.checks[0]!.status, 'passed');
  await ok('POST', `/admin/kyc/${company.kycCaseId}/decision`, verifier, { decision: 'approve' });
  assert.equal((await ok('PATCH', `/admin/companies/${company.id}`, verifier, { address: '2 Railway Bypass' })).status, 'approved');
  assert.equal((await ok('PATCH', `/admin/companies/${company.id}`, verifier, { name: 'Benue Links Ltd' })).status, 'pending');

  const bus = await ok('POST', '/admin/buses', verifier, {
    companyId: company.id, plateNumber: 'mkd 204 xa', make: 'Toyota', model: 'Hiace', year: 2019, seats: 14, airConditioned: true,
    insuranceExpiresOn: day(20), roadworthinessExpiresOn: day(200),
  });
  assert.equal(bus.plateNumber, 'MKD204XA');
  assert.equal((await ok('POST', `/admin/buses/${bus.id}/decision`, verifier, { decision: 'approve' })).verification, 'approved');
  assert.equal((await ok('PATCH', `/admin/buses/${bus.id}`, verifier, { service: 'maintenance' })).verification, 'approved');
  assert.equal((await ok('PATCH', `/admin/buses/${bus.id}`, verifier, { seats: 18 })).verification, 'pending');

  const terminal = (name: string, cityId: string) =>
    ok('POST', '/admin/terminals', verifier, { name, cityId, address: 'Main road', opensAt: '05:00', closesAt: '21:00', companyIds: [company.id] });
  const [from, to] = [await terminal('Utako', 'abuja'), await terminal('North Bank', 'makurdi')];
  const timetable = { companyId: company.id, fromTerminalId: from.id, toTerminalId: to.id, busId: bus.id, days: [5, 1], departsAt: '07:30', durationMinutes: 300, farePerSeatKobo: naira(9_000) };
  await refused('VALIDATION_FAILED', 'POST', '/admin/schedules', verifier, { ...timetable, toTerminalId: from.id });
  const schedule = await ok('POST', '/admin/schedules', verifier, timetable);
  assert.deepEqual(schedule.days, [1, 5]);
  assert.equal((await ok('GET', `/admin/schedules?day=5&terminalId=${to.id}`, verifier)).total, 1);
  assert.equal((await ok('GET', '/admin/schedules?day=6', verifier)).total, 0);

  const driver = await approvedDriver();
  await ok('POST', `/admin/companies/${company.id}/drivers`, verifier, { userId: driver.id });
  const full = await ok('GET', `/admin/companies/${company.id}`, support);
  assert.deepEqual(full.counts, { buses: 1, drivers: 1, terminals: 2, schedules: 1 });
  assert.equal((await ok('GET', `/admin/drivers?companyId=${company.id}`, support)).items[0].company.name, 'Benue Links Ltd');
  assert.equal((await ok('DELETE', `/admin/companies/${company.id}/drivers/${driver.id}`, verifier)).counts.drivers, 0);

  const expiring = await ok('GET', '/admin/expiring?days=30', verifier);
  assert.deepEqual(expiring.items.map((d: { kind: string }) => d.kind), ['company_document', 'bus_insurance']);
  await ok('DELETE', `/admin/schedules/${schedule.id}`, verifier);
});

async function moving(): Promise<{ driver: Driver; amaka: Caller; tripId: string; bookingId: string }> {
  const [driver, amaka] = [await approvedDriver(), await signUp()];
  const trip = await publish(driver);
  const booking = await paidBooking(amaka, trip.id, 2);
  await departIn(trip.id, 1);
  await ok('POST', `/bookings/${booking.id}/check-in`, driver, { code: booking.boardingCode });
  return { driver, amaka, tripId: trip.id, bookingId: booking.id };
}

test('the tracker follows a trip live, and says what is wrong', async () => {
  const { driver, amaka, tripId, bookingId } = await moving();
  const find = async () => (await ok<TrackedTrip[]>('GET', '/admin/tracker', support)).find((t) => t.tripId === tripId)!;
  assert.deepEqual((await find()).alerts, []);
  await departIn(tripId, -1);
  assert.deepEqual((await find()).alerts, ['late_start']);

  const heard: string[] = [];
  const connect = (token: string) => {
    const socket = io(`${base}/admin-realtime`, { auth: { token }, transports: ['websocket'], reconnection: false });
    for (const event of ['trip.location', 'trip.updated', 'ticket.created']) socket.on(event, () => heard.push(event));
    return socket;
  };
  const refusedSocket = connect(amaka.token);
  await new Promise((resolve) => refusedSocket.on('disconnect', resolve));
  const socket = connect(verifier.token);
  await new Promise<void>((resolve) => socket.on('connect', resolve));
  await settle();
  // About half way from Abuja to Makurdi.
  await ok('POST', `/trips/${tripId}/start`, driver, { location: { lat: 8.4, lng: 8.02, recordedAt: at(0) } });
  await ok('POST', `/trips/${tripId}/sos`, amaka, { message: 'Help' });
  await settle();
  socket.close();
  assert.deepEqual(heard.sort(), ['trip.location', 'trip.updated'], 'a verifier does not get tickets');

  const now = await find();
  assert.ok(now.progressPercent! > 40 && now.progressPercent! < 60, String(now.progressPercent));
  assert.equal(now.passengersAboard, 2);
  assert.deepEqual(now.alerts, ['sos']);
  await sql(`update trip_locations set recorded_at = now() - interval '20 minutes' where trip_id = $1`, [tripId]);
  assert.deepEqual((await find()).alerts, ['sos', 'signal_lost']);
  assert.equal((await ok('GET', `/admin/tracker/${tripId}/trail`, support)).length, 1);
  assert.equal((await ok('GET', `/admin/audit?targetId=${tripId}&action=trip.view_trail`, superAdmin)).total, 1);

  await ok('POST', `/trips/${tripId}/complete`, driver);
  await ok('POST', `/bookings/${bookingId}/confirm-arrival`, amaka);
  await ok('POST', `/bookings/${bookingId}/review`, amaka, { rating: 1, comment: 'Rude words' });
  const story = await ok('GET', `/admin/bookings/${bookingId}/timeline`, support);
  assert.deepEqual([...new Set(story.map((e: { kind: string }) => e.kind))].sort(), ['booking', 'payment', 'review', 'ticket', 'trip']);
  assert.ok((await ok('GET', `/admin/trips/${tripId}/timeline`, support)).length >= 8);

  const [review] = (await ok('GET', `/admin/reviews?userId=${driver.id}`, support)).items;
  await refused('FORBIDDEN', 'POST', `/admin/reviews/${review.id}/hide`, verifier, { reason: 'Rude' });
  await ok('POST', `/admin/reviews/${review.id}/hide`, support, { reason: 'Rude' });
  assert.equal((await ok('GET', `/users/${driver.id}/reviews`)).total, 0);
  assert.equal((await ok('GET', `/admin/users/${driver.id}`, support)).rating, null);
  await ok('POST', `/admin/reviews/${review.id}/show`, support);
  assert.equal((await ok('GET', `/admin/users/${driver.id}`, support)).rating, 1);
});

test('the change log names who changed what, and hides secrets', async () => {
  const who = await signUp('Halima Yusuf');
  await ok('PATCH', '/me', who, { legalName: 'Halima Bello' });
  await ok('POST', `/admin/users/${who.id}/suspend`, support, { reason: 'Testing' });
  const log = await ok('GET', `/admin/changes?recordType=user&recordId=${who.id}`, superAdmin);
  const [suspended, renamed] = log.items;
  assert.equal(suspended.actor.name, 'support');
  assert.deepEqual(suspended.changes.find((c: { field: string }) => c.field === 'status'), { field: 'status', before: 'active', after: 'suspended' });
  assert.deepEqual([renamed.actor.type, renamed.actor.id], ['user', who.id]);
  assert.equal(log.items.at(-1).kind, 'created');

  const { id } = await ok('POST', '/admin/admins', superAdmin, { name: 'New Person', email: 'new@interride.test', password: 'first password', role: 'support' });
  await ok('PATCH', `/admin/admins/${id}`, superAdmin, { password: 'second password' });
  const [change] = (await ok('GET', `/admin/changes?recordType=admin&recordId=${id}`, superAdmin)).items;
  assert.deepEqual(change.changes.find((c: { field: string }) => c.field === 'passwordHash'), { field: 'passwordHash', before: '•••', after: '•••' });

  await ok('PATCH', '/admin/settings', superAdmin, { paymentWindowMinutes: 20 });
  const [setting] = (await ok('GET', '/admin/changes?recordType=settings', superAdmin)).items;
  assert.equal(setting.changes[0].after, 20);
  await refused('FORBIDDEN', 'GET', '/admin/changes', support);
});

test('two-step sign-in, and ending an admin\'s sign-ins', async () => {
  const account = { email: 'two@interride.test', password: 'a long password' };
  const { id } = await ok('POST', '/admin/admins', superAdmin, { ...account, name: 'Two Step', role: 'finance' });
  const login = (code?: string) => call('POST', '/admin/auth/login', undefined, { ...account, code });
  const first = { token: (await login()).body.accessToken };
  const { secret, otpauthUrl } = await ok('POST', '/admin/me/two-step', first);
  assert.ok(otpauthUrl.includes(secret));
  assert.equal((await login()).status, 200, 'not needed until it is confirmed');
  const now = Math.floor(Date.now() / 30_000);
  await refused('TWO_STEP_INVALID', 'POST', '/admin/me/two-step/confirm', first, { code: totpCode(secret, now - 100) });
  const code = totpCode(secret, now);
  assert.equal((await ok('POST', '/admin/me/two-step/confirm', first, { code })).twoStep, true);
  assert.equal((await login()).body.error.code, 'TWO_STEP_REQUIRED');
  assert.equal((await login(code)).body.error.code, 'TWO_STEP_INVALID', 'a code works once');
  const second = await login(totpCode(secret, now + 1));
  assert.equal(second.status, 200);

  assert.equal((await ok('GET', `/admin/admins/${id}/sessions`, superAdmin)).length, 3);
  await ok('POST', '/admin/auth/logout', { token: second.body.accessToken });
  await refused('UNAUTHENTICATED', 'GET', '/admin/me', { token: second.body.accessToken });
  await ok('GET', '/admin/me', first);
  await ok('POST', `/admin/admins/${id}/sign-out`, superAdmin);
  await refused('UNAUTHENTICATED', 'GET', '/admin/me', first);
  await ok('PATCH', `/admin/admins/${id}`, superAdmin, { resetTwoStep: true });
  assert.equal((await login()).status, 200);
});

test('codes match the published example (RFC 6238)', () => {
  assert.equal(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082');
});

test('lists, search and exports', async () => {
  const driver = await approvedDriver();
  const chioma = await signUp('=Chioma "Chi", Nwosu');
  const booking = await paidBooking(chioma, (await publish(driver)).id);
  const [row] = (await ok('GET', `/admin/customers?q=Nwosu&sort=spent`, support)).items;
  assert.deepEqual([row.bookings, row.spentKobo, row.isDriver], [1, naira(12_500), false]);
  assert.equal((await ok('GET', `/admin/customers?q=${driver.phone.slice(1)}`, support)).total, 0, 'a driver who never rode is not a customer');
  assert.equal((await ok('GET', `/admin/drivers?q=${driver.phone.slice(1)}`, support)).items[0].vehicles, 1);
  for (const sort of ['newest', 'trips', 'rating', 'earned']) await ok('GET', `/admin/drivers?sort=${sort}`, support);
  for (const sort of ['newest', 'bookings', 'last_booking']) await ok('GET', `/admin/customers?sort=${sort}&kycStatus=not_submitted`, support);

  const hits = async (q: string, who = support) => (await ok('GET', `/admin/search?q=${encodeURIComponent(q)}`, who)).map((h: { type: string; id: string }) => `${h.type} ${h.id}`);
  assert.ok((await hits(booking.reference)).includes(`booking ${booking.id}`));
  assert.ok((await hits(chioma.phone)).includes(`user ${chioma.id}`));
  const [{ reference }] = await sql('select reference from payments where booking_id = $1', [booking.id]);
  assert.equal((await hits(reference)).length, 1);
  assert.equal((await hits(reference, verifier)).length, 0, 'a verifier does not see money');

  const csv: string = await ok('GET', '/admin/exports/customers?q=Nwosu', support);
  assert.match(csv, /"'=Chioma ""Chi"", Nwosu"/, 'quoted, and not a formula');
  assert.match(csv, /spent \(NGN\)/);
  for (const list of ['drivers', 'bookings', 'trips', 'payments', 'settlements', 'ledger', 'wallet-entries']) await ok('GET', `/admin/exports/${list}`, support);
  await refused('FORBIDDEN', 'GET', '/admin/exports/payments', verifier);
  assert.ok((await ok('GET', '/admin/audit?action=export', superAdmin)).total >= 8);

  assert.equal((await ok('POST', `/admin/users/${chioma.id}/notes`, support, { body: 'Prefers calls' }))[0].adminName, 'support');
  const sent = await ok('POST', '/admin/announcements', support, { title: 'Easter travel', body: 'Book early.', audience: 'customers' });
  assert.ok(sent.recipients >= 1);
  assert.equal((await ok('GET', '/notifications', chioma)).items[0].type, 'announcement');
  assert.ok((await ok('GET', '/notifications', driver)).items.every((n: { type: string }) => n.type !== 'announcement'));
});

test('advanced analytics compare with the time before', async () => {
  const report = await ok('GET', `/admin/analytics/advanced?from=${day(-6)}&to=${at(HOUR).slice(0, 10)}`, support);
  const value = (name: string) => report.headline.find((h: { name: string }) => h.name === name);
  assert.ok(value('paid_bookings').value >= 2);
  assert.equal(value('paid_bookings').previous, 0);
  assert.equal(report.heatmap.reduce((sum: number, h: { bookings: number }) => sum + h.bookings, 0), value('paid_bookings').value);
  assert.equal(report.topDrivers[0].faresKobo, naira(24_000));
  assert.equal(report.retention.at(-1).returned.length, 0);
  assert.ok(report.seatFillPercent > 0);
  const roles = await ok('GET', '/admin/roles', verifier);
  assert.equal(roles.find((r: { role: string }) => r.role === 'finance').areas.find((a: { area: string }) => a.area === 'money').write, true);
});
