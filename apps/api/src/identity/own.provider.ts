import type { LivenessDoubt, LivenessFailure, LivenessStep } from '../../contract/interride-api.js';
import type { IdentityResult } from './provider.js';
import { type LivenessPhoto, LivenessProvider, type LivenessResult } from './liveness.provider.js';
import { FaceWorker } from './face.worker.js';

/** What the photo of one step shows. */
export interface Look {
  /** Unreadable, or too small or blurred to judge. */
  bad: boolean;
  faces: number;
  /** Degrees, positive to the person's own left. */
  yaw: number;
  /** Degrees, positive with the head lowered. */
  pitch: number;
  eyesShut: number;
  smile: number;
  /** 0 to 1; low looks like a print or a screen. */
  real: number;
  /** Likeness to the first photo. */
  same: number;
}

/**
 * The limits. Between "least" and "clear" a person decides. They were set on public photos, not on photos from our own
 * app, so look at `liveness_checks.measured` after the first few hundred checks and set them again.
 */
export const LIMITS = {
  turn: { least: 10, clear: 18 },
  nod: { least: 6, clear: 11 },
  eyesShut: { least: 0.25, clear: 0.4 },
  smile: { least: 0.25, clear: 0.45 },
  /** How far the eyes and the smile must be from the first photo. */
  change: 0.2,
  /** Looking straight: the head may be off by this much. */
  straight: { yaw: 20, pitch: 28 },
  /** Two different people are above 0.36 in fewer than 1 of 100 pairs. */
  samePerson: { least: 0.2, clear: 0.36 },
  sameAsId: { least: 0.2, clear: 0.4 },
  /** One in four ordinary photos is below this, so it never fails anybody by itself. */
  real: 0.7,
  /** The print and screen models know faces turned less than this. */
  realUpTo: 30,
};

type Verdict = 'clear' | 'unclear' | 'missing';
const measure = (value: number, { least, clear }: { least: number; clear: number }): Verdict =>
  value >= clear ? 'clear' : value >= least ? 'unclear' : 'missing';

function movement(step: LivenessStep, look: Look, first: Look): Verdict {
  const expression = (now: number, before: number, limits: { least: number; clear: number }): Verdict => {
    const verdict = measure(now, limits);
    // Somebody who squints or smiles all the time has done nothing yet.
    return verdict === 'clear' && now - before < LIMITS.change ? 'unclear' : verdict;
  };
  switch (step) {
    case 'look_straight':
      return Math.abs(look.yaw) <= LIMITS.straight.yaw && Math.abs(look.pitch) <= LIMITS.straight.pitch && look.eyesShut < 0.5 ? 'clear' : 'missing';
    case 'turn_left':
      return measure(look.yaw - first.yaw, LIMITS.turn);
    case 'turn_right':
      return measure(first.yaw - look.yaw, LIMITS.turn);
    case 'nod':
      return measure(look.pitch - first.pitch, LIMITS.nod);
    case 'blink':
      return expression(look.eyesShut, first.eyesShut, LIMITS.eyesShut);
    case 'smile':
      return expression(look.smile, first.smile, LIMITS.smile);
  }
}

/** Fails only what is plainly wrong, because an honest person has few tries. The rest is for a member of staff to see. */
export function judge(steps: LivenessStep[], looks: Look[]): Pick<LivenessResult, 'status' | 'failure' | 'doubts'> {
  const failed = (failure: LivenessFailure) => ({ status: 'failed' as const, failure, doubts: [] });
  if (looks.some((l) => l.bad)) return failed('bad_photo');
  if (looks.some((l) => l.faces === 0)) return failed('no_face');
  if (looks.some((l) => l.faces > 1)) return failed('several_faces');
  if (looks.some((l) => l.same < LIMITS.samePerson.least)) return failed('different_people');
  const movements = steps.map((step, i) => movement(step, looks[i]!, looks[0]!));
  if (movements.includes('missing')) return failed('steps_not_followed');

  const doubts: LivenessDoubt[] = [];
  if (movements.includes('unclear')) doubts.push('movement_unclear');
  if (looks.some((l) => l.same < LIMITS.samePerson.clear)) doubts.push('maybe_different_people');
  const facing = looks.filter((l) => Math.abs(l.yaw) < LIMITS.realUpTo);
  if (facing.reduce((sum, l) => sum + l.real, 0) / facing.length < LIMITS.real) doubts.push('maybe_print_or_screen');
  return { status: doubts.length ? 'unavailable' : 'passed', failure: null, doubts };
}

/** Our own check, on this server. Nothing is sent to another company, and no measurement of who a face is gets stored. */
export class OwnLivenessProvider extends LivenessProvider {
  readonly name = 'ride2geda';
  private readonly worker = new FaceWorker();

  async check(photos: LivenessPhoto[]): Promise<LivenessResult> {
    const looks = await this.worker.look(photos.map((p) => p.image));
    return { ...judge(photos.map((p) => p.step), looks), reference: null, measured: looks };
  }

  async compare(selfie: Buffer, document: Buffer): Promise<IdentityResult> {
    const same = await this.worker.compare(selfie, document);
    // No face found on the ID says nothing about the person.
    if (same === null) return { status: 'unavailable', reference: null, comparisons: [] };
    const verdict = measure(same, LIMITS.sameAsId);
    return {
      status: verdict === 'clear' ? 'passed' : verdict === 'missing' ? 'mismatch' : 'unavailable',
      reference: null,
      comparisons: [{ field: 'face', result: verdict === 'clear' ? 'match' : verdict === 'missing' ? 'mismatch' : 'partial' }],
    };
  }

  override async close() {
    this.worker.stop();
  }
}
