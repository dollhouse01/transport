import assert from 'node:assert/strict';
import { after, before } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import type { AdminRole, Booking, InitializePaymentResponse, Session, Trip } from '../contract/interride-api.js';

// Set before anything reads the configuration, so the app itself is imported below.
process.env.NODE_ENV = 'test';
// Each test file gets a database of its own, so the files can run side by side.
const server = process.env.TEST_DATABASE_URL ?? 'postgres://interride:interride@localhost:5432/interride_test';
const database = `interride_test_${process.pid}`;
process.env.DATABASE_URL = Object.assign(new URL(server), { pathname: database }).href;
process.env.JOBS_ENABLED = 'false';
process.env.RATE_LIMITS_ENABLED ??= 'false';
process.env.UPLOAD_DIR = '/tmp/interride-test-uploads';

export const HOUR = 3_600_000;
export const naira = (n: number) => n * 100;
export const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const day = (days: number) => at(days * 24 * HOUR).slice(0, 10);
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export interface Reply<T = any> {
  status: number;
  body: T;
}
export interface Caller {
  id: string;
  token: string;
  phone: string;
}

let app: NestExpressApplication;
export let base = '';
/** Direct SQL, for moving clocks and looking behind the API. */
export let sql: (query: string, params?: unknown[]) => Promise<any[]>;
export let jobs: { runAll(): Promise<void> };

/** Starts the app on its own database; `setUp` runs once it is up. */
export function useApp(setUp?: () => Promise<void>) {
  before(async () => {
    const { Db } = await import('../src/db/db.js');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const { config } = await import('../src/config.js');
    assert.equal(config.DATABASE_URL, process.env.DATABASE_URL, 'a test file imported the app before the harness');
    await onServer(`create database ${database}`);
    const setup = new Db();
    await migrate(setup.orm, { migrationsFolder: './migrations' });
    await setup.pool.end();
    const { createApp } = await import('../src/app.js');
    const { Jobs } = await import('../src/jobs.js');
    app = await createApp();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    const { pool } = app.get(Db);
    sql = async (query, params) => (await pool.query(query, params)).rows;
    jobs = app.get(Jobs);
    await setUp?.();
  });
  after(async () => {
    await app?.close();
    await onServer(`drop database if exists ${database} with (force)`);
  });
}

async function onServer(statement: string) {
  const client = new pg.Client({ connectionString: server });
  await client.connect();
  await client.query(statement);
  await client.end();
}

export const expressApp = () => app;

export async function call<T = any>(method: string, path: string, who?: { token: string }, body?: unknown, headers = {}): Promise<Reply<T>> {
  const isForm = body instanceof FormData;
  const res = await fetch(`${base}/v1${path}`, {
    method,
    headers: {
      ...(who && { Authorization: `Bearer ${who.token}` }),
      ...(body !== undefined && !isForm && { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}

/** Calls and expects success. */
export async function ok<T = any>(method: string, path: string, who?: { token: string }, body?: unknown): Promise<T> {
  const reply = await call<T>(method, path, who, body);
  assert.ok(reply.status < 300, `${method} ${path}: ${reply.status} ${JSON.stringify(reply.body)}`);
  return reply.body;
}

/** Calls and expects this error code. */
export async function refused(code: string, method: string, path: string, who?: { token: string }, body?: unknown) {
  const reply = await call(method, path, who, body);
  assert.equal(reply.body.error?.code, code, `${method} ${path}: ${reply.status} ${JSON.stringify(reply.body)}`);
  return reply;
}

let phones = 8030000000;
export async function signUp(legalName = 'Amaka Okafor'): Promise<Caller> {
  const phone = `0${phones++}`;
  const { termsVersion } = await ok('GET', '/config');
  const { devCode } = await ok('POST', '/auth/register', undefined, { phone, password: 'a good password', legalName, acceptedTermsVersion: termsVersion });
  const session = await ok<Session>('POST', '/auth/verify-otp', undefined, { phone, code: devCode });
  await sql('delete from otps where phone like $1', [`%${phone.slice(1)}`]);
  return { id: session.user.id, token: session.accessToken, phone };
}

export async function upload(who: Caller, purpose: string): Promise<string> {
  const form = new FormData();
  form.set('purpose', purpose);
  form.set('file', new Blob([PIXEL], { type: 'image/png' }), 'x.png');
  return (await ok('POST', '/files', who, form)).id;
}

let plates = 100;
let nins = 12345670001;
export async function applyToDrive(who: Caller, capacity = 4, changes = {}) {
  await ok('POST', '/drivers/verification', who, {
    dateOfBirth: '1986-04-12',
    identityType: 'nin',
    identityNumber: String(nins++),
    identityFileId: await upload(who, 'identity'),
    licenceNumber: 'ABC12345',
    licenceExpiresOn: day(300),
    licenceFileId: await upload(who, 'licence'),
    selfieFileId: await upload(who, 'selfie'),
    ...changes,
  });
  const paper = async (type: string) => ({ type, fileId: await upload(who, 'vehicle'), expiresOn: day(300) });
  const vehicle = await ok('POST', '/vehicles', who, {
    make: 'Toyota',
    model: 'Camry',
    year: 2012,
    colour: 'Silver',
    plateNumber: `ABC${plates++}XY`,
    capacity,
    documents: [await paper('registration'), await paper('insurance'), await paper('roadworthiness')],
  });
  return vehicle.id as string;
}

export type Driver = Caller & { vehicleId: string };
export async function approvedDriver(capacity = 4): Promise<Driver> {
  const who = await signUp('Musa Abdullahi');
  const vehicleId = await applyToDrive(who, capacity);
  const verifier = await admin('verifier');
  await ok('POST', `/admin/users/${who.id}/driver-decision`, verifier, { decision: 'approve' });
  await ok('POST', `/admin/vehicles/${vehicleId}/decision`, verifier, { decision: 'approve' });
  return { ...who, vehicleId };
}

const adminTokens = new Map<AdminRole, { token: string }>();
export async function admin(role: AdminRole) {
  let found = adminTokens.get(role);
  if (!found) {
    const { hashPassword } = await import('../src/common/crypto.js');
    const email = `${role}@interride.test`;
    await sql('insert into admins (name, email, password_hash, role) values ($1, $2, $3, $4)', [role, email, await hashPassword('an admin password'), role]);
    const { accessToken } = await ok('POST', '/admin/auth/login', undefined, { email, password: 'an admin password' });
    found = { token: accessToken };
    adminTokens.set(role, found);
  }
  return found;
}

export const tripBody = (driver: Driver, changes = {}) => ({
  vehicleId: driver.vehicleId,
  originCityId: 'abuja',
  destinationCityId: 'makurdi',
  pickup: { name: 'Jabi Motor Park' },
  dropoff: { name: 'Wurukum Roundabout' },
  departureAt: at(48 * HOUR),
  estimatedArrivalAt: at(53 * HOUR),
  seats: 3,
  farePerSeatKobo: naira(12_000),
  ...changes,
});
export const publish = (driver: Driver, changes = {}) => ok<Trip>('POST', '/trips', driver, tripBody(driver, changes));

/** Presses Pay (or Fail) on the sandbox checkout page. */
export async function checkout(url: string, outcome: 'success' | 'failed' = 'success') {
  const path = url.slice(url.indexOf('/v1/') + 3);
  const res = await fetch(`${base}/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `outcome=${outcome}`,
  });
  assert.equal(res.status, 200, await res.text());
}

export async function pay(who: Caller, bookingId: string) {
  const { checkoutUrl, payment } = await ok<InitializePaymentResponse>('POST', '/payments/initialize', who, { bookingId });
  await checkout(checkoutUrl);
  return payment.reference;
}

export async function paidBooking(who: Caller, tripId: string, seats = 1): Promise<Booking> {
  const booking = await ok<Booking>('POST', '/bookings', who, { tripId, seats });
  await pay(who, booking.id);
  return ok<Booking>('GET', `/bookings/${booking.id}`, who);
}

/** Moves a trip so that it leaves this many hours from now. */
export const departIn = (tripId: string, hours: number) =>
  sql(`update trips set departure_at = now() + $2 * interval '1 hour', estimated_arrival_at = now() + ($2 + 5) * interval '1 hour' where id = $1`, [tripId, hours]);

/** The books must balance after every test. */
export async function booksBalance() {
  const today = at(HOUR).slice(0, 10);
  const report = await ok('GET', `/admin/reconciliation?from=${today}&to=${today}`, await admin('finance'));
  assert.deepEqual(report.differences, []);
  assert.deepEqual(report.walletDifferences, []);
  return report;
}
