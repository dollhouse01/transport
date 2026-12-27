import { createHmac, randomBytes } from 'node:crypto';
import { sameText } from './crypto.js';

// Codes from an authenticator app (RFC 6238: SHA-1, 6 digits, 30 seconds), as every such app expects.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30_000;

export function newTotpSecret(): string {
  return [...randomBytes(32)].map((byte) => ALPHABET[byte % 32]).join('');
}

function decodeBase32(value: string): Buffer {
  const bits = [...value].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
}

export function totpCode(secret: string, step = Math.floor(Date.now() / STEP)): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac('sha1', decodeBase32(secret)).update(counter).digest();
  const offset = hash.at(-1)! & 15;
  return ((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

/** The time step of a good code, allowing for clocks 30 seconds apart. Null for a wrong or used one. */
export function checkTotp(secret: string, code: string, lastStep: number | null): number | null {
  const now = Math.floor(Date.now() / STEP);
  for (const step of [now, now - 1, now + 1]) {
    if (step > (lastStep ?? 0) && sameText(code, totpCode(secret, step))) return step;
  }
  return null;
}

export const otpauthUrl = (secret: string, account: string) =>
  `otpauth://totp/${encodeURIComponent(`InterRide:${account}`)}?secret=${secret}&issuer=InterRide`;
