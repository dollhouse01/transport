import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

process.env.RATE_LIMITS_ENABLED = 'true';
process.env.WEB_SERVER_KEY = 'k'.repeat(32);
const { admin, call, ok, useApp } = await import('./harness.js');
useApp();

const from = (ip: string, key = 'k'.repeat(32)) => ({ 'X-InterRide-Server-Key': key, 'X-InterRide-Client-IP': ip });
const signIn = async (headers = {}) => (await call('POST', '/admin/auth/login', undefined, { email: 'nobody@interride.test', password: 'wrong password' }, headers)).status;

// Counting starts again each minute, so a test must not run across the turn.
beforeEach(async () => {
  const left = 60_000 - (Date.now() % 60_000);
  if (left < 10_000) await new Promise((resolve) => setTimeout(resolve, left));
});

test('signed-in admins at one address do not share a limit, and the logs have their real address', async () => {
  const [support, finance] = [await admin('support'), await admin('finance')];
  const statuses = new Set<number>();
  for (let i = 0; i < 6; i++) {
    for (const reply of await Promise.all(Array.from({ length: 51 }, () => call('GET', '/admin/me', support)))) statuses.add(reply.status);
  }
  assert.deepEqual([...statuses], [200, 429]);
  await ok('GET', '/admin/me', finance);

  await call('GET', '/admin/exports/customers', support, undefined, from('203.0.113.9'));
  const [entry] = (await ok('GET', '/admin/audit?action=export', await admin('super_admin'))).items;
  assert.equal(entry.ip, '203.0.113.9');
});

test('visitors of a web server are counted apart, and only a server with the key is believed', async () => {
  for (let i = 0; i < 10; i++) assert.equal(await signIn(from('203.0.113.1')), 401);
  assert.equal(await signIn(from('203.0.113.1')), 429);
  assert.equal(await signIn(from('203.0.113.2')), 401, 'someone else can still sign in');

  for (let i = 0; i < 10; i++) await signIn(from(`203.0.113.${10 + i}`, 'wrong'));
  assert.equal(await signIn(from('203.0.113.30', 'wrong')), 429, 'made-up addresses do not help');
  assert.equal(await signIn(from('not an address')), 429);
});
