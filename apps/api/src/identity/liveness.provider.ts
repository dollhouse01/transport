import type { LivenessDoubt, LivenessFailure, LivenessStep } from '../../contract/interride-api.js';
import type { IdentityResult } from './provider.js';

export interface LivenessPhoto {
  step: LivenessStep;
  image: Buffer;
}

export interface LivenessResult {
  /** `unavailable` whenever there is no clear answer. */
  status: 'passed' | 'failed' | 'unavailable';
  failure: LivenessFailure | null;
  reference: string | null;
  /** Why there is no clear answer, for the admin. */
  doubts?: LivenessDoubt[];
  /** The numbers behind the answer, kept to set the limits better. Never anything that could tell who a face is. */
  measured?: unknown;
}

/**
 * Whoever looks at faces: do the photos show a real person who did what was asked, and is it the person on the ID?
 * `own.provider.ts` is our own. To use a company instead: extend this class,
 * name it in LIVENESS_PROVIDER (config.ts) and in `livenessProvider` (app.module.ts). An error thrown from it is recorded as
 * `unavailable`. It is apart from IdentityProvider because the two may be different companies.
 */
export abstract class LivenessProvider {
  abstract readonly name: string;
  /** `phone` is for the test provider. Do not send it to a real one. */
  abstract check(photos: LivenessPhoto[], phone: string): Promise<LivenessResult>;
  /** Is the person on the selfie the person on the document they sent? */
  abstract compare(selfie: Buffer, document: Buffer): Promise<IdentityResult>;
  /** When the API stops. */
  async close(): Promise<void> {}
}

/** Checks nothing. An admin judges the photos. */
export class NoLivenessProvider extends LivenessProvider {
  readonly name = 'none';

  async check(): Promise<LivenessResult> {
    return { status: 'unavailable', failure: null, reference: null };
  }

  async compare(): Promise<IdentityResult> {
    return { status: 'unavailable', reference: null, comparisons: [] };
  }
}

/** It cannot tell a face from a wall. It passes everything, except one photo sent twice and phone numbers ending in 1111 or 9999. */
export class TestLivenessProvider extends LivenessProvider {
  readonly name = 'test';

  async check(photos: LivenessPhoto[], phone: string): Promise<LivenessResult> {
    const reference = `test-${Date.now()}`;
    if (phone.endsWith('9999')) throw new Error('The test provider is pretending to be down');
    if (phone.endsWith('1111')) return { status: 'failed', failure: 'not_live', reference };
    const different = new Set(photos.map((p) => p.image.toString('base64'))).size;
    if (different < photos.length) return { status: 'failed', failure: 'steps_not_followed', reference };
    return { status: 'passed', failure: null, reference };
  }

  async compare(): Promise<IdentityResult> {
    return { status: 'passed', reference: `test-${Date.now()}`, comparisons: [{ field: 'face', result: 'match' }] };
  }
}
