import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../config.js';

const scryptAsync = promisify<string, Buffer, number, Buffer>(scrypt);
const key = Buffer.from(config.DATA_ENCRYPTION_KEY, 'base64');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}.${(await scryptAsync(password, salt, 64)).toString('base64')}`;
}

/** Takes as long for an unknown account as for a wrong password. */
export async function checkPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [salt, hash] = (stored ?? `${'A'.repeat(22)}==.`).split('.') as [string, string];
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), 64);
  const expected = Buffer.from(hash, 'base64');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** AES-256-GCM: 12-byte nonce, 16-byte tag, then the data. */
export function encrypt(data: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decrypt(data: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
}

export const encryptText = (value: string) => encrypt(Buffer.from(value)).toString('base64');
export const decryptText = (value: string) => decrypt(Buffer.from(value, 'base64')).toString();

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
/** For short codes, which a plain hash would not protect if the table leaked. */
export const keyedHash = (value: string) => createHmac('sha256', key).update(value).digest('hex');
export const hmacSha512 = (secret: string, data: Buffer | string) => createHmac('sha512', secret).update(data).digest('hex');

export function sameText(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

export const randomToken = () => randomBytes(32).toString('base64url');
export const randomDigits = (length: number) => randomInt(10 ** length).toString().padStart(length, '0');

/** Without 0, O, 1 and I, so it can be read out over a phone. */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const readableCode = (length: number) =>
  Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
