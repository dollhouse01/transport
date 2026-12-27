import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import sharp from 'sharp';
import type { KycCaseDetail, LivenessCheck, LivenessStep } from '../contract/interride-api.js';

process.env.LIVENESS_PROVIDER = 'own';
process.env.WEB_SERVER_KEY = 'k'.repeat(32);
const { admin, applyToDrive, call, expressApp, ok, signUp, upload, useApp } = await import('./harness.js');
type Caller = Awaited<ReturnType<typeof signUp>>;

let verifier: { token: string };
let superAdmin: { token: string };
let person: Buffer;
let own: import('../src/identity/own.provider.js').OwnLivenessProvider;
let judge: typeof import('../src/identity/own.provider.js').judge;
useApp(async () => {
  verifier = await admin('verifier');
  superAdmin = await admin('super_admin');
  const { LivenessProvider } = await import('../src/identity/liveness.provider.js');
  ({ judge } = await import('../src/identity/own.provider.js'));
  own = expressApp().get(LivenessProvider);
  // A public domain portrait from NASA, of the astronaut Eileen Collins, smiling at the camera.
  person = await readFile('test/photos/person.jpg');
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
const web = { Origin: 'http://localhost:3000' };
const webServer = { 'X-InterRide-Server-Key': 'k'.repeat(32) };
async function start(who: Caller, headers = {}): Promise<LivenessCheck> {
  return (await call('POST', '/liveness-checks', who, { faceCheckConsent: true }, headers)).body;
}
function send(who: Caller, check: LivenessCheck, photo: Buffer) {
  const form = new FormData();
  for (const _ of check.steps) form.append('photos', new Blob([new Uint8Array(photo)]), 'photo.jpg');
  return ok<LivenessCheck>('POST', `/liveness-checks/${check.id}/photos`, who, form);
}
const kyc = async (who: Caller, selfieFileId: string, identityFileId?: string) => ({
  dateOfBirth: '1995-02-01',
  identityType: 'passport',
  identityNumber: `A${who.phone.slice(-8)}`,
  identityFileId: identityFileId ?? (await upload(who, 'identity')),
  selfieFileId,
  address: '12 Aminu Kano Crescent, Abuja',
  identityCheckConsent: true,
});
const outcome = async (photos: Buffer[]) => {
  const steps: LivenessStep[] = ['look_straight', 'smile', 'blink', 'nod'];
  const { status, failure } = await own.check(photos.map((image, i) => ({ step: steps[i]!, image })));
  return failure ?? status;
};

/** A plain card with a small, slightly tilted photo on it. */
async function idCard(photo?: Buffer) {
  const card = sharp({ create: { width: 1000, height: 630, channels: 3, background: '#d8e6d2' } });
  if (photo) {
    const small = await sharp(photo).resize(210).modulate({ saturation: 0.6, brightness: 0.9 }).rotate(5, { background: '#d8e6d2' }).png().toBuffer();
    card.composite([{ input: small, left: 60, top: 190 }]);
  }
  return card.jpeg({ quality: 70 }).toBuffer();
}

test('it sees one face, says who it is, and knows a photo it cannot judge', async () => {
  const wall = await sharp({ create: { width: 900, height: 900, channels: 3, background: '#887766' } }).jpeg().toBuffer();
  const two = await sharp({ create: { width: 1800, height: 900, channels: 3, background: '#000000' } })
    .composite([{ input: person, left: 0, top: 0 }, { input: person, left: 900, top: 0 }])
    .jpeg()
    .toBuffer();
  const blurred = await sharp(person).blur(14).jpeg().toBuffer();
  const tiny = await sharp(person).resize(300).jpeg().toBuffer();
  assert.equal(await outcome([person, person]), 'unavailable', 'smiling all along proves nothing');
  assert.equal(await outcome([person, person, person]), 'steps_not_followed');
  assert.equal(await outcome([person, wall]), 'no_face');
  assert.equal(await outcome([two]), 'several_faces');
  for (const bad of [blurred, tiny, Buffer.from([0xff, 0xd8, 0xff, 0])]) assert.equal(await outcome([person, bad]), 'bad_photo');
});

test('it finds the small photo on an ID card and compares the two', async () => {
  const darker = await sharp(person).modulate({ brightness: 0.7 }).jpeg({ quality: 60 }).toBuffer();
  assert.equal((await own.compare(darker, await idCard(person))).status, 'passed');
  assert.equal((await own.compare(person, await idCard())).status, 'unavailable');
  assert.equal((await own.compare(person, Buffer.from('%PDF-1.4'))).status, 'unavailable');
});

test('the limits: clear movements pass, plain mistakes fail, and the rest goes to a person', () => {
  const steps: LivenessStep[] = ['look_straight', 'turn_left', 'turn_right', 'blink'];
  const still = { bad: false, faces: 1, yaw: 0, pitch: 5, eyesShut: 0.05, smile: 0, real: 0.95, same: 1 };
  const good = [still, { ...still, yaw: 28, same: 0.6 }, { ...still, yaw: -25, same: 0.6 }, { ...still, eyesShut: 0.6, same: 0.8 }];
  const change = (at: number, look: Partial<typeof still>) => judge(steps, good.map((l, i) => (i === at ? { ...l, ...look } : l)));
  assert.deepEqual(judge(steps, good), { status: 'passed', failure: null, doubts: [] });

  assert.equal(change(1, { yaw: -28 }).failure, 'steps_not_followed', 'the wrong way, or a mirrored photo');
  assert.equal(change(3, { eyesShut: 0.1 }).failure, 'steps_not_followed');
  assert.equal(change(2, { same: 0.05 }).failure, 'different_people');
  assert.equal(change(0, { yaw: 40 }).failure, 'steps_not_followed', 'the first photo must look straight');

  assert.deepEqual(change(1, { yaw: 14 }).doubts, ['movement_unclear']);
  assert.deepEqual(change(2, { same: 0.3 }).doubts, ['maybe_different_people']);
  const screen = judge(steps, good.map((l) => ({ ...l, real: 0.2 })));
  assert.deepEqual([screen.status, screen.doubts], ['unavailable', ['maybe_print_or_screen']]);

  assert.equal(judge(['look_straight', 'smile'], [still, { ...still, smile: 0.8 }]).status, 'passed');
  assert.equal(judge(['look_straight', 'nod'], [still, { ...still, pitch: 20 }]).status, 'passed');
  assert.equal(judge(['look_straight', 'nod'], [still, { ...still, pitch: 0 }]).failure, 'steps_not_followed');
});

test('through the API: the answer is real, and staff see the doubts and the photo on the ID', async () => {
  const who = await signUp();
  const check = await start(who);
  assert.equal(check.test, false);
  const failed = await send(who, check, person);
  assert.deepEqual([failed.status, failed.failure, failed.triesLeft], ['failed', 'steps_not_followed', 4]);

  own.check = async () => ({ status: 'unavailable', failure: null, reference: null, doubts: ['movement_unclear'] });
  const doubtful = await send(who, await start(who), person);
  assert.equal(doubtful.status, 'unavailable');
  assert.ok(!('doubts' in doubtful), 'the person is not told what gave them away');
  const form = new FormData();
  form.set('purpose', 'identity');
  form.set('file', new Blob([new Uint8Array(await idCard(person))]), 'id.jpg');
  const card = await ok('POST', '/files', who, form);
  await ok('POST', '/kyc', who, await kyc(who, doubtful.selfieFileId!, card.id));

  const path = `/admin/kyc/customer_${who.id}`;
  let found = await ok<KycCaseDetail>('GET', path, verifier);
  for (let i = 0; i < 100 && found.checks.length < 2; i++) {
    await settle();
    found = await ok('GET', path, verifier);
  }
  assert.deepEqual(found.checks.map((c) => `${c.type} ${c.status} ${c.provider}`).sort(), ['id_photo passed ride2geda', 'liveness unavailable ride2geda']);
  assert.deepEqual([found.liveness!.doubts, found.liveness!.source], [['movement_unclear'], 'app']);
  assert.deepEqual(found.availableChecks, ['id_photo'], 'no NIN, so nothing to compare with the NIN photo');
});

test('a check on the website counts for passengers, and for drivers only when the settings say so', async () => {
  own.check = async () => ({ status: 'passed', failure: null, reference: null });
  await ok('PATCH', '/admin/settings', superAdmin, { livenessRequired: true });
  assert.equal((await ok('GET', '/config')).webLiveness, 'passengers');
  const who = await signUp();
  const { selfieFileId } = await send(who, await start(who, web), person);
  await ok('POST', '/kyc', who, await kyc(who, selfieFileId!));
  assert.equal((await ok<KycCaseDetail>('GET', `/admin/kyc/customer_${who.id}`, verifier)).liveness!.source, 'web');

  await assert.rejects(applyToDrive(who, 4, { selfieFileId }), /LIVENESS_REQUIRED/);
  await ok('PATCH', '/admin/settings', superAdmin, { webLiveness: 'everyone' });
  await applyToDrive(who, 4, { selfieFileId });

  await ok('PATCH', '/admin/settings', superAdmin, { webLiveness: 'nobody' });
  for (const headers of [web, webServer, { 'Sec-Fetch-Site': 'same-site' }]) {
    assert.equal(((await start(await signUp(), headers)) as any).error.code, 'LIVENESS_REQUIRED');
  }
  assert.equal((await start(await signUp())).status, 'waiting');
});
