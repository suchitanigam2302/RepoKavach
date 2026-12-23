import bcrypt from 'bcrypt';
import { z } from 'zod';
import { env } from '../config/env.js';

const ROUNDS = env.NODE_ENV === 'test' ? 4 : 12;

export const newPassword = z
  .string()
  .min(10, 'Use at least 10 characters')
  .refine((v) => Buffer.byteLength(v) <= 72, 'Use at most 72 characters'); // bcrypt ignores anything longer

export const hashPassword = (password: string) => bcrypt.hash(password, ROUNDS);

const decoy = bcrypt.hashSync('no-such-account', ROUNDS);

/** Does the same work when the account is missing, so timing does not reveal who has one. */
export async function verifyPassword(password: string, hash: string | undefined): Promise<boolean> {
  const matches = await bcrypt.compare(password, hash ?? decoy);
  return matches && hash !== undefined;
}
