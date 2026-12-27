import { z } from 'zod';
import type { IdentityType } from '../../contract/interride-api.js';
import { encryptText, keyedHash } from '../common/crypto.js';
import { isoDate, uuid } from '../common/validation.js';

/** The fields a driver and a passenger both send. */
export const identityFields = {
  dateOfBirth: isoDate,
  identityType: z.enum(['nin', 'passport', 'voters_card']),
  identityNumber: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, '').toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{6,20}$/, 'Check this number')),
  identityFileId: uuid,
  selfieFileId: uuid,
};

type Identity = { identityType: string; identityNumber: string };
export const ninHasElevenDigits: [(v: Identity) => boolean, { path: string[]; message: string }] = [
  (v) => v.identityType !== 'nin' || /^\d{11}$/.test(v.identityNumber),
  { path: ['identityNumber'], message: 'A NIN has 11 digits' },
];

/** How an identity number is stored: unreadable, comparable, and its end for people to recognise. */
export const identityColumns = (type: IdentityType, number: string) => ({
  identityNumberEncrypted: encryptText(number),
  identityHash: keyedHash(`${type}:${number}`),
  identityLast4: number.slice(-4),
});
