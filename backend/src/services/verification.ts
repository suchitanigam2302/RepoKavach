import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { EmailVerification, Session, User } from '../models/index.js';
import { hashToken, randomToken } from '../utils/crypto.js';
import { badRequest, conflict } from '../utils/errors.js';
import { isDuplicate } from './accounts.js';
import { sendMail } from './mailer.js';

const VALID_MS = 24 * 3_600_000;

/** Sends a link to an address. Only when it is opened, the address counts as this person's. A newer link replaces the earlier one. */
export async function sendVerification(user: Types.ObjectId, email: string) {
  const token = randomToken();
  await EmailVerification.findOneAndUpdate({ user }, { $set: { email, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + VALID_MS) } }, { upsert: true });
  return sendMail({
    to: email, subject: 'Confirm your email address for RepoKavach',
    text: `Open this link within 24 hours to confirm that this is your address:\n${env.APP_URL}/verify-email#${token}\n\nIf you did not enter this address in RepoKavach, ignore this email. Nothing happens without the link.`,
  });
}

/** The address somebody still has to confirm. */
export const pendingEmail = async (user: Types.ObjectId) => (await EmailVerification.findOne({ user, expiresAt: { $gt: new Date() } }).lean())?.email ?? null;

/** Opens the link. Returns who it was, and whether the address of the account changed. */
export async function confirmEmail(token: string) {
  const found = await EmailVerification.findOneAndDelete({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }).lean();
  if (!found) throw badRequest('This link has expired or was already used. Sign in to ask for a new one.');
  let before;
  try {
    before = await User.findOneAndUpdate({ _id: found.user }, { $set: { email: found.email, emailVerified: true } }, { returnDocument: 'before' }).lean();
  } catch (err) {
    if (isDuplicate(err)) throw conflict('That email is already in use.');
    throw err;
  }
  if (!before) throw badRequest('This account no longer exists.');
  const moved = before.email !== found.email;
  if (moved && before.emailVerified !== false) {
    await sendMail({ to: before.email, subject: 'Your RepoKavach email address was changed', text: `The address of your RepoKavach account is now ${found.email}.\n\nIf this was not you, contact the people who run your RepoKavach server at once.` });
  }
  return { user: found.user, email: found.email, moved };
}

/**
 * Somebody proved in another way that they read this mailbox. If nobody had before, the account may have been made by someone else with their address:
 * whatever that person set up to get back in is removed.
 */
export async function takeOver(user: Types.ObjectId, passwordHash: string, more: { name?: string } = {}) {
  const before = await User.findById(user).select('emailVerified').lean();
  await User.updateOne({ _id: user }, { $set: { ...more, passwordHash, passwordChangedAt: new Date(), emailVerified: true, ...(before?.emailVerified === false && { twoFactor: { enabled: false } }) } });
  if (before?.emailVerified === false) await EmailVerification.deleteMany({ user });
  await Session.deleteMany({ user });
}
