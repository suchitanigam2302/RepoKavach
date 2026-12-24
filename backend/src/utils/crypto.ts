import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

const key = Buffer.from(env.ENCRYPTION_KEY, 'hex');

/** Encrypts secrets we need to read back later, such as integration tokens (AES-256-GCM). */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/** Throws if the stored value was altered. */
export function decrypt(stored: string): string {
  const raw = Buffer.from(stored, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

const sealKey = Buffer.from(hkdfSync('sha256', key, '', 'repokavach-activity-log', 32));

/** Signs a text, so that somebody who can write to the database but does not have the key cannot forge it. */
export const seal = (text: string) => createHmac('sha256', sealKey).update(text).digest('hex');

/** Compares two secrets without revealing through the time taken how much of them matches. */
export const sameText = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export const randomToken = () => randomBytes(32).toString('base64url');

/** For random tokens only (sessions, invites). Passwords use bcrypt. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
