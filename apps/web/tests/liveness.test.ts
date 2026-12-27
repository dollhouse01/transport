import { expect, test } from 'vitest';
import { follows, headAngles, selfieBy, type Face } from '@/lib/liveness';

const still: Face = { yaw: 3, pitch: 5, size: 0.45, eyesShut: 0.05, smile: 0.05 };
const sees = (step: Parameters<typeof follows>[0], change: Partial<Face>, rest: Face | undefined = still) => follows(step, [{ ...still, ...change }], rest);

test('a photo is taken only when the movement is clear, measured from how the head was held at first', () => {
  expect(sees('look_straight', {}).ok).toBe(true);
  expect(sees('look_straight', { smile: 0.6 }).hint).toMatch(/no smile/);
  expect(sees('turn_left', { yaw: 26 }).ok).toBe(true);
  expect(sees('turn_left', { yaw: 20 })).toEqual({ ok: false, hint: 'A little more.' });
  expect(sees('turn_left', { yaw: -25 }).hint).toBe('Turn the other way.');
  expect(sees('turn_left', { yaw: 60 }).hint).toBe('A little less.');
  expect(sees('turn_right', { yaw: -25 }).ok).toBe(true);
  expect(sees('nod', { pitch: 20 }).ok).toBe(true);
  expect(sees('nod', { pitch: 12 }).ok).toBe(false);
  expect(sees('blink', { eyesShut: 0.6 }).ok).toBe(true);
  expect(sees('smile', { smile: 0.7 }).ok).toBe(true);
  expect(sees('smile', { smile: 0.6 }, { ...still, smile: 0.4 }).ok).toBe(false);
});

test('one face, near enough', () => {
  expect(follows('smile', []).hint).toMatch(/inside the oval/);
  expect(follows('smile', [still, still]).hint).toMatch(/Only your face/);
  expect(sees('smile', { size: 0.1 }).hint).toBe('Move closer.');
});

test('a head turned to its own left points to the right of the picture', () => {
  const turned = [0.94, 0, -0.34, 0, 0, 1, 0, 0, 0.34, 0, 0.94, 0, 0, 0, -40, 1];
  expect(headAngles(turned).yaw).toBeCloseTo(19.9, 0);
  expect(headAngles([1, 0, 0, 0, 0, 0.94, 0.34, 0, 0, -0.34, 0.94, 0, 0, 0, -40, 1]).pitch).toBeCloseTo(19.9, 0);
});

test('where a person gives their selfie', () => {
  const by = (webLiveness: 'nobody' | 'passengers' | 'everyone', livenessRequired: boolean) => (['passenger', 'driver'] as const).map((who) => selfieBy({ webLiveness, livenessRequired }, who));
  expect(by('passengers', true)).toEqual(['camera', 'app']);
  expect(by('passengers', false)).toEqual(['camera', 'photo']);
  expect(by('everyone', true)).toEqual(['camera', 'camera']);
  expect(by('nobody', true)).toEqual(['app', 'app']);
});
