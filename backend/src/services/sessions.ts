import type { CookieOptions, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { Membership, Session } from '../models/index.js';
import { isActive } from '../models/shared.js';
import { acrossOrganizations } from '../models/tenant.js';
import { hashToken, randomToken } from '../utils/crypto.js';
import { notFound, unauthorized } from '../utils/errors.js';
import { logSecurity } from './activity.js';

const COOKIE = 'osec_refresh';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const ROTATION_GRACE_MS = 30_000;

const cookieOptions: CookieOptions = {
  httpOnly: true, // JavaScript in the page can never read it
  secure: env.NODE_ENV === 'production',
  sameSite: 'strict', // other sites cannot trigger it
  path: '/api/v1/auth',
};

const signAccess = (user: Types.ObjectId, session: Types.ObjectId) =>
  jwt.sign({ sid: String(session) }, env.JWT_ACCESS_SECRET, { subject: String(user), expiresIn: '15m', algorithm: 'HS256' });

export function verifyAccess(token: string): { user: string; session: string } {
  try {
    const claims = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    return { user: String(claims.sub), session: String(claims.sid) };
  } catch {
    throw unauthorized();
  }
}

export async function startSession(req: Request, res: Response, user: Types.ObjectId, workspace: Types.ObjectId) {
  const token = randomToken();
  const session = await Session.create({
    user, workspace, tokenHash: hashToken(token),
    userAgent: (req.get('user-agent') ?? '').slice(0, 300),
    expiresAt: new Date(Date.now() + SESSION_MS),
  });
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
  return signAccess(user, session._id);
}

/** Moves this sign-in to another workspace of the same person. */
export async function openWorkspace(session: Types.ObjectId, user: Types.ObjectId, workspace: string) {
  const membership = await acrossOrganizations(() => Membership.findOneAndUpdate({ user, workspace, ...isActive }, { lastActiveAt: new Date() }).lean()); // the next sign-in opens it too
  if (!membership) throw notFound('Workspace');
  await Session.updateOne({ _id: session, user }, { workspace: membership.workspace });
  return membership.workspace;
}

/** Swaps the refresh token for a new one. Replaying an old token ends the session. */
export async function refreshSession(req: Request, res: Response) {
  const token: unknown = req.cookies[COOKIE];
  if (typeof token !== 'string') throw unauthorized();
  const oldHash = hashToken(token);
  const next = randomToken();

  const rotated = await Session.findOneAndUpdate(
    { tokenHash: oldHash, expiresAt: { $gt: new Date() } },
    { tokenHash: hashToken(next), previousHash: oldHash, rotatedAt: new Date() },
  );
  if (rotated) {
    res.cookie(COOKIE, next, { ...cookieOptions, expires: rotated.expiresAt });
    return signAccess(rotated.user, rotated._id);
  }

  const replayed = await Session.findOne({ previousHash: oldHash, expiresAt: { $gt: new Date() } });
  // Two tabs refreshing together is normal. The first already set the new cookie.
  if (replayed?.rotatedAt && Date.now() - replayed.rotatedAt.getTime() < ROTATION_GRACE_MS) {
    return signAccess(replayed.user, replayed._id);
  }
  if (replayed) {
    await replayed.deleteOne();
    await logSecurity(req, replayed.user, 'session-replay', 'failure', 'was signed out because', 'an old session token was used again', replayed.workspace);
  }
  throw unauthorized();
}

export async function endSession(req: Request, res: Response) {
  const token: unknown = req.cookies[COOKIE];
  if (typeof token === 'string') {
    const hash = hashToken(token);
    const ended = await Session.findOneAndDelete({ $or: [{ tokenHash: hash }, { previousHash: hash }] }).lean();
    if (ended) await logSecurity(req, ended.user, 'sign-out', 'success', 'signed out of', 'this workspace', ended.workspace);
  }
  res.clearCookie(COOKIE, cookieOptions);
}
