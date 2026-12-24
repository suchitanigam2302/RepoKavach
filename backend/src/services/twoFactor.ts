import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { User } from '../models/index.js';
import { decrypt, hashToken } from '../utils/crypto.js';
import { matchTotp } from '../utils/totp.js';

export const newRecoveryCodes = () => Array.from({ length: 8 }, () => randomBytes(8).toString('hex'));

/** Accepts an authenticator code or an unused recovery code. Each works once. Says which one it was. */
export async function consumeTwoFactorCode(userId: Types.ObjectId, code: string): Promise<'app' | 'recovery' | null> {
  const user = await User.findById(userId).select('+twoFactor.secret');
  if (!user?.twoFactor?.secret) return null;

  const step = matchTotp(decrypt(user.twoFactor.secret), code);
  // Both updates check and record use in one step, so parallel requests cannot reuse a code.
  const used = step === null
    ? await User.updateOne({ _id: userId, 'twoFactor.recoveryHashes': hashToken(code) }, { $pull: { 'twoFactor.recoveryHashes': hashToken(code) } })
    : await User.updateOne(
        { _id: userId, $or: [{ 'twoFactor.lastStep': { $lt: step } }, { 'twoFactor.lastStep': null }] },
        { $set: { 'twoFactor.lastStep': step } },
      );
  return used.modifiedCount !== 1 ? null : step === null ? 'recovery' : 'app';
}
