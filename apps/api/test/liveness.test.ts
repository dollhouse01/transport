import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import type { KycCaseDetail, LivenessCheck } from '../contract/interride-api.js';
import { admin, applyToDrive, call, type Caller, jobs, ok, refused, signUp, sql, upload, useApp } from './harness.js';

let verifier: { token: string };
useApp(async () => {
  verifier = await admin('verifier');
});

const onDisk = (id: string) => existsSync(`/tmp/interride-test-uploads/${id}`);
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
const start = (who: Caller) => ok<LivenessCheck>('POST', '/liveness-checks', who, { faceCheckConsent: true });

/** Different photos, unless they are all `same`. */
function photos(count: number, same = false) {
  const form = new FormData();
  for (let i = 0; i < count; i++) {
    form.append('photos', new Blob([Buffer.from([0xff, 0xd8, 0xff, same ? 0 : i])], { type: 'image/jpeg' }), 'photo.jpg');
  }
  return form;
}
const send = (who: Caller, check: LivenessCheck, same = false) =>
  ok<LivenessCheck>('POST', `/liveness-checks/${check.id}/photos`, who, photos(check.steps.length, same));

const submit = async (who: Caller, selfieFileId: string, identityNumber = '55555550001') => ({
  dateOfBirth: '1995-02-01',
  identityType: 'nin',
  identityNumber,
  identityFileId: await upload(who, 'identity'),
  selfieFileId,
  address: '12 Aminu Kano Crescent, Abuja',
  identityCheckConsent: true,
});
const endingIn = async (who: Caller, digits: string) => sql(`update users set phone = left(phone, 10) || $2 where id = $1`, [who.id, digits]);

test('a passenger passes, and the case shows the photos, the result and the face match', async () => {
  const who = await signUp();
  await refused('VALIDATION_FAILED', 'POST', '/liveness-checks', who, { faceCheckConsent: false });
  const check = await start(who);
  assert.equal(check.test, true);
  assert.equal(check.steps[0], 'look_straight');
  assert.equal(new Set(check.steps).size, 4);
  await refused('VALIDATION_FAILED', 'POST', `/liveness-checks/${check.id}/photos`, who, photos(3));
  const text = new FormData();
  for (let i = 0; i < 4; i++) text.append('photos', new Blob(['%PDF-1.4']), 'a.jpg');
  await refused('VALIDATION_FAILED', 'POST', `/liveness-checks/${check.id}/photos`, who, text);
  await refused('NOT_FOUND', 'POST', `/liveness-checks/${check.id}/photos`, await signUp(), photos(4));

  const passed = await send(who, check);
  assert.equal(passed.status, 'passed');
  assert.deepEqual(await send(who, check), passed, 'sending again gives the first result');
  await ok('POST', '/kyc', who, await submit(who, passed.selfieFileId!));
  await settle();

  const found = await ok<KycCaseDetail>('GET', `/admin/kyc/customer_${who.id}`, verifier);
  assert.deepEqual(found.checks.map((c) => `${c.type} ${c.status}`).sort(), ['face_match passed', 'id_photo passed', 'liveness passed', 'nin passed']);
  assert.deepEqual(found.liveness!.photos.map((p) => p.step), check.steps);
  await ok('GET', `/admin/files/${found.liveness!.photos[1]!.fileId}`, verifier);
  assert.ok(!found.availableChecks.includes('liveness' as never));
  await refused('VALIDATION_FAILED', 'POST', `/admin/kyc/${found.id}/checks`, verifier, { type: 'liveness' });
});

test('failed tries give a reason and no selfie, run out, and raise a flag', async () => {
  const who = await signUp();
  for (let left = 4; left >= 0; left--) {
    const failed = await send(who, await start(who), true);
    assert.deepEqual([failed.status, failed.failure, failed.selfieFileId, failed.triesLeft], ['failed', 'steps_not_followed', null, left]);
  }
  await refused('LIVENESS_LIMIT', 'POST', '/liveness-checks', who, { faceCheckConsent: true });
  await jobs.runAll();
  assert.equal((await ok('GET', `/admin/risk-flags?userId=${who.id}&kind=failed_liveness`, verifier)).total, 1);
});

test('an old challenge cannot be used, and only one is open at a time', async () => {
  const who = await signUp();
  const first = await start(who);
  const second = await start(who);
  await refused('INVALID_STATE', 'POST', `/liveness-checks/${first.id}/photos`, who, photos(4));
  await sql(`update liveness_checks set expires_at = now() - interval '1 second' where id = $1`, [second.id]);
  assert.equal((await ok('GET', `/liveness-checks/${second.id}`, who)).status, 'expired');
  await refused('INVALID_STATE', 'POST', `/liveness-checks/${second.id}/photos`, who, photos(4));

  const third = await start(who);
  const both = await Promise.all([1, 2].map(() => call('POST', `/liveness-checks/${third.id}/photos`, who, photos(4))));
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  assert.equal((await sql(`select 1 from files where owner_id = $1 and purpose = 'selfie'`, [who.id])).length, 1, 'checked once');
});

test('when the provider is down a person can go on, and an admin sees that', async () => {
  const who = await signUp();
  await endingIn(who, '9999');
  const check = await send(who, await start(who));
  assert.equal(check.status, 'unavailable');
  await applyToDrive(who, 4, { selfieFileId: check.selfieFileId });
  const found = await ok<KycCaseDetail>('GET', `/admin/kyc/driver_${who.id}`, verifier);
  assert.equal(found.liveness!.status, 'unavailable');
  assert.deepEqual(found.checks.map((c) => `${c.type} ${c.status}`), ['liveness unavailable']);
});

test('when it is required, no other selfie will do', async () => {
  const superAdmin = await admin('super_admin');
  await ok('PATCH', '/admin/settings', superAdmin, { livenessRequired: true });
  assert.equal((await ok('GET', '/config')).livenessRequired, true);
  const [who, other] = [await signUp(), await signUp()];
  await refused('LIVENESS_REQUIRED', 'POST', '/kyc', who, await submit(who, await upload(who, 'selfie')));
  const theirs = await send(other, await start(other));
  await refused('VALIDATION_FAILED', 'POST', '/kyc', who, await submit(who, theirs.selfieFileId!));
  const mine = await send(who, await start(who));
  await sql(`update liveness_checks set created_at = now() - interval '8 days' where id = $1`, [mine.id]);
  await refused('LIVENESS_REQUIRED', 'POST', '/kyc', who, await submit(who, mine.selfieFileId!));
  await sql('update liveness_checks set created_at = now() where id = $1', [mine.id]);
  await ok('POST', '/kyc', who, await submit(who, mine.selfieFileId!));
  await ok('PATCH', '/admin/settings', superAdmin, { livenessRequired: false });
  const plain = await signUp();
  await ok('POST', '/kyc', plain, await submit(plain, await upload(plain, 'selfie')));
  assert.equal((await ok('GET', `/admin/kyc/customer_${plain.id}`, verifier)).liveness, null);
});

test('photos go after 30 days, and so does a selfie nobody submitted', async () => {
  const [used, unused] = [await signUp(), await signUp()];
  const [one, two] = [await send(used, await start(used)), await send(unused, await start(unused))];
  await ok('POST', '/kyc', used, await submit(used, one.selfieFileId!, '66666660001'));
  const files = async (who: Caller) => (await sql(`select id from files where owner_id = $1 and purpose in ('liveness', 'selfie')`, [who.id])).map((f) => f.id as string);
  const before = [...(await files(used)), ...(await files(unused))];
  assert.equal(before.length, 10);
  await jobs.runAll();
  assert.ok(before.every(onDisk), 'not yet');

  await sql(`update liveness_checks set created_at = now() - interval '31 days'`);
  await jobs.runAll();
  assert.deepEqual(await files(used), [one.selfieFileId], 'the selfie stays with the verification');
  assert.deepEqual(await files(unused), []);
  assert.deepEqual(before.filter(onDisk), [one.selfieFileId]);
  const { liveness } = await ok<KycCaseDetail>('GET', `/admin/kyc/customer_${used.id}`, verifier);
  assert.ok(liveness!.photos.every((p) => p.fileId === null));
  assert.equal(liveness!.status, 'passed');
  assert.equal(two.status, 'passed');
});
