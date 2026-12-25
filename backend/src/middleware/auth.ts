import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Membership, OrganizationMembership, Session, User } from '../models/index.js';
import { permissionsOf, type organizationPermissions, type roles } from '../models/shared.js';
import { enterOrganization } from '../models/tenant.js';
import { logSecurity } from '../services/activity.js';
import { verifyAccess } from '../services/sessions.js';
import { hiddenFrom } from '../services/visibility.js';
import { ApiError, forbidden, notFound, unauthorized } from '../utils/errors.js';

type Role = (typeof roles)[number];
const rank: Record<Role, number> = { Viewer: 0, Developer: 1, Admin: 2 };
type Permission = (typeof organizationPermissions)[number];

/**
 * Reads session and roles from the database each time, so removals and role changes apply at once.
 * The workspace comes only from the session. Everything after this runs inside its organization, see models/tenant.ts.
 */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();
  const claims = verifyAccess(token);
  const session = await Session.findOne({ _id: claims.session, user: claims.user, expiresAt: { $gt: new Date() } }).lean();
  if (!session) throw unauthorized();
  const membership = await Membership.findOne({ user: session.user, workspace: session.workspace }).lean();
  const member = membership && (await OrganizationMembership.findOne({ user: session.user, organization: membership.organization }).lean());
  if (!membership || !member || member.active === false) throw unauthorized('You no longer have access to this workspace.');
  // All tabs share one session. A tab that still shows another workspace must not change anything in this one.
  const shown = req.get('x-workspace');
  if (shown && shown !== String(session.workspace)) throw new ApiError(409, 'workspace_changed', 'You have switched to another workspace.');

  if (!membership.lastActiveAt || Date.now() - membership.lastActiveAt.getTime() > 60_000) {
    await Membership.updateOne({ _id: membership._id }, { lastActiveAt: new Date() });
  }
  // Until they show that the address is theirs, people can look around and use their own account settings, but change and start nothing.
  if (env.VERIFY_EMAIL && req.method !== 'GET' && req.baseUrl !== '/api/v1/me' && (await User.exists({ _id: session.user, emailVerified: false }))) throw new ApiError(403, 'email_unverified', 'Confirm your email address first. The link is in the email we sent you.');
  const hidden = await hiddenFrom(session.workspace, session.user);
  req.auth = { user: session.user, session: session._id, organization: membership.organization, organizationRole: member.role, workspace: session.workspace, permissions: permissionsOf(member), role: member.role === 'Viewer' ? 'Viewer' : membership.role, hidden };
  enterOrganization(membership.organization, next);
};

/** `or`: a permission in the organization that is enough too. */
export const requireRole = (minimum: Role, or?: Permission): RequestHandler => (req, _res, next) => {
  if (!req.auth) throw unauthorized();
  if (rank[req.auth.role] < rank[minimum] && !(or && req.auth.permissions.includes(or))) throw forbidden();
  next();
};

/** For managing the organization itself. */
export const requirePermission = (permission: Permission): RequestHandler => (req, _res, next) => {
  if (!req.auth) throw unauthorized();
  if (!req.auth.permissions.includes(permission)) throw forbidden('You do not have this permission in the organization. An Owner can give it to you.');
  next();
};

export const requireOwner: RequestHandler = (req, _res, next) => {
  if (!req.auth) throw unauthorized();
  if (req.auth.organizationRole !== 'Owner') throw forbidden('Only an Owner of the organization can do that.');
  next();
};

/** For the people who run this server. Read from the database each time. Others do not learn that the page exists. */
export const requirePlatformAdmin: RequestHandler = async (req, _res, next) => {
  if (!req.auth) throw unauthorized();
  if (!(await User.exists({ _id: req.auth.user, platformAdmin: true }))) throw notFound('Page');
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
