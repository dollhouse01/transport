import type { IdentityCheck, IdentityCheckStatus, RunnableCheckType } from '../../contract/interride-api.js';

/** The other checks need no outside company. */
export type ProviderCheckType = Exclude<RunnableCheckType, 'bank_account' | 'id_photo'>;

export interface IdentitySubject {
  /** The person's name, or the company's. */
  name: string;
  dateOfBirth?: string;
  phone: string;
  nin?: string;
  licenceNumber?: string;
  rcNumber?: string;
  /** Loaded only if the check needs it. */
  selfie?: () => Promise<Buffer>;
}

export interface IdentityResult {
  /** `unavailable` whenever there is no clear answer: it must never look like a pass or a mismatch. */
  status: IdentityCheckStatus;
  reference: string | null;
  /** Which fields agree. Never put what the provider holds in here. */
  comparisons: IdentityCheck['comparisons'];
}

/**
 * Whoever checks identities for Ride2Geda. To connect a real one: extend this class, name it in
 * IDENTITY_PROVIDER (config.ts) and in `identityProvider` (app.module.ts). An error thrown from
 * `check` is recorded as `unavailable`.
 */
export abstract class IdentityProvider {
  abstract readonly name: string;
  /** For `face_match`, compare `selfie` with the photo held for `nin`. */
  abstract check(type: ProviderCheckType, subject: IdentitySubject): Promise<IdentityResult>;
}

/** Until a provider is connected in production. */
export class NoIdentityProvider extends IdentityProvider {
  readonly name = 'none';

  async check(): Promise<IdentityResult> {
    return { status: 'unavailable', reference: null, comparisons: [] };
  }
}

const NUMBER_OF = { nin: 'nin', driving_licence: 'licenceNumber', cac: 'rcNumber' } as const;

/** Made-up answers, chosen by the end of the number: 0000 not found, 1111 mismatch, 9999 unavailable, else passed. */
export class TestIdentityProvider extends IdentityProvider {
  readonly name = 'test';

  async check(type: ProviderCheckType, subject: IdentitySubject): Promise<IdentityResult> {
    const reference = `test-${Date.now()}`;
    const number = subject[NUMBER_OF[type as keyof typeof NUMBER_OF] ?? 'nin'] ?? '';
    if (number.endsWith('9999')) throw new Error('The test provider is pretending to be down');
    if (number.endsWith('0000')) return { status: 'not_found', reference, comparisons: [] };
    const matches = !number.endsWith('1111');
    const fields = type === 'face_match' ? ['face'] : type === 'cac' ? ['name'] : ['name', 'dateOfBirth', 'phone'];
    return {
      status: matches ? 'passed' : 'mismatch',
      reference,
      comparisons: fields.map((field, i) => ({ field, result: matches || i > 0 ? 'match' : 'mismatch' })),
    };
  }
}
