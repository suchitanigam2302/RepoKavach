import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Membership, Session, User } from '../models/index.js';
import type { roles } from '../models/shared.js';
import { logSecurity } from '../services/activity.js';
import { verifyAccess } from '../services/sessions.js';
import { hiddenFrom } from '../services/visibility.js';
import { ApiError, forbidden, unauthorized } from '../utils/errors.js';

type Role = (typeof roles)[number];
const rank: Record<Role, number> = { Viewer: 0, Developer: 1, Admin: 2 };

/** Reads session and role from the database each time, so removals and role changes apply at once. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();
  const claims = verifyAccess(token);
  const session = await Session.findOne({ _id: claims.session, user: claims.user, expiresAt: { $gt: new Date() } }).lean();
  if (!session) throw unauthorized();
  const membership = await Membership.findOne({ user: session.user, workspace: session.workspace }).lean();
  if (!membership) throw unauthorized('You no longer have access to this workspace.');

  if (!membership.lastActiveAt || Date.now() - membership.lastActiveAt.getTime() > 60_000) {
    await Membership.updateOne({ _id: membership._id }, { lastActiveAt: new Date() });
  }
  const hidden = await hiddenFrom(session.workspace, session.user);
  req.auth = { user: session.user, session: session._id, workspace: session.workspace, role: membership.role, hidden };
  next();
};

export const requireRole = (minimum: Role): RequestHandler => (req, _res, next) => {
  if (!req.auth) throw unauthorized();
  if (rank[req.auth.role] < rank[minimum]) throw forbidden();
  next();
};

const tooMany: RequestHandler = (_req, _res, next) =>
  next(new ApiError(429, 'rate_limited', 'Too many attempts. Please wait a few minutes and try again.'));

const attempts = (limit: number, keyGenerator?: (req: Parameters<RequestHandler>[0]) => string, handler = tooMany) =>
  rateLimit({
    windowMs: 15 * 60_000, limit, standardHeaders: true, legacyHeaders: false, handler,
    ...(keyGenerator && { keyGenerator }),
  });

/** Per address, for sign-in style endpoints. */
export const limitByAddress = () => attempts(env.NODE_ENV === 'test' ? 1000 : 50);

const ACCOUNT_LIMIT = 10;
const accountOf = (req: Parameters<RequestHandler>[0]) => String(req.body?.email ?? '').trim().toLowerCase().slice(0, 254);

/** Per account, so guessing one password from many addresses is also slowed down. */
export const limitByAccount = () => attempts(ACCOUNT_LIMIT, accountOf, (req, res, next) => {
  const { path } = req; // Express changes it once the error is passed on
  tooMany(req, res, next);
  const { used } = (req as typeof req & { rateLimit: { used: number } }).rateLimit;
  if (path !== '/login' || used !== ACCOUNT_LIMIT + 1) return; // once, not for every further attempt
  void User.findOne({ email: accountOf(req) }).select('_id').lean()
    .then((user) => logSecurity(req, user?._id, 'sign-in-blocked', 'failure', 'was blocked from signing in after', 'too many attempts'))
    .catch((err) => logger.error({ err }, 'Could not record a blocked sign-in'));
});

/** Per signed-in user, for re-entering a password or code. */
export const limitByUser = (limit = 10) => attempts(limit, (req) => String(req.auth?.user));
