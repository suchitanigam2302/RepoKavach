import { Router } from 'express';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { limitByAccount, limitByAddress } from '../middleware/auth.js';
import { Invite, Membership, PasswordReset, Session, User, Workspace } from '../models/index.js';
import { describeAccount, isDuplicate } from '../services/accounts.js';
import { logActivity, logSecurity } from '../services/activity.js';
import { sendMail } from '../services/mailer.js';
import { endSession, refreshSession, startSession } from '../services/sessions.js';
import { consumeTwoFactorCode } from '../services/twoFactor.js';
import { hashToken, randomToken } from '../utils/crypto.js';
import { ApiError, badRequest, conflict, forbidden, unauthorized } from '../utils/errors.js';
import { hashPassword, newPassword, verifyPassword } from '../utils/password.js';
import { parse } from '../utils/validate.js';

export const auth = Router();
auth.use(['/register', '/login', '/forgot', '/reset', '/invite'], limitByAddress());

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const name = z.string().trim().min(1).max(100);
const password = z.string().min(1).max(200);
const token = z.string().min(20).max(100);

auth.post('/register', async (req, res) => {
  const body = parse(z.object({ name, email, password: newPassword, workspace: name }), req.body);
  const passwordHash = await hashPassword(body.password);
  const workspace = await Workspace.create({ name: body.workspace });
  let userId: Types.ObjectId | undefined;
  try {
    userId = (await User.create({ name: body.name, email: body.email, passwordHash }))._id;
    await Membership.create({ workspace: workspace._id, user: userId, role: 'Admin' });
  } catch (err) {
    // Undo a half-finished registration.
    await workspace.deleteOne();
    if (userId) await User.deleteOne({ _id: userId });
    if (isDuplicate(err)) throw conflict('An account with this email already exists.');
    throw err;
  }
  const accessToken = await startSession(req, res, userId, workspace._id);
  await logSecurity(req, userId, 'sign-in', 'success', 'created the workspace and signed in with', 'a password', workspace._id);
  res.status(201).json({ accessToken, user: await describeAccount(userId, workspace._id) });
});

auth.post('/login', limitByAccount(), async (req, res) => {
  const body = parse(z.object({ email, password, code: z.string().trim().max(32).optional() }), req.body);
  const user = await User.findOne({ email: body.email }).select('+passwordHash');
  if (!(await verifyPassword(body.password, user?.passwordHash)) || !user) {
    void logSecurity(req, user?._id, 'sign-in', 'failure', 'failed to sign in:', 'wrong password'); // not awaited: the answer takes equally long for unknown accounts
    throw unauthorized('Incorrect email or password.');
  }
  let second: Awaited<ReturnType<typeof consumeTwoFactorCode>> = null;

  if (user.twoFactor?.enabled) {
    if (!body.code) throw new ApiError(401, 'two_factor_required', 'Enter the code from your authenticator app.');
    second = await consumeTwoFactorCode(user._id, body.code);
    if (!second) {
      await logSecurity(req, user._id, 'sign-in', 'failure', 'failed to sign in:', 'wrong two-factor code');
      throw new ApiError(401, 'two_factor_invalid', 'That code is not valid or was already used.');
    }
  }
  const membership = await Membership.findOne({ user: user._id });
  if (!membership) throw forbidden('Your account is not part of a workspace. Ask an admin to invite you.');

  const device = (req.get('user-agent') ?? '').slice(0, 300);
  const alert = user.preferences?.sessionAlerts && !(await Session.exists({ user: user._id, userAgent: device }));
  const accessToken = await startSession(req, res, user._id, membership.workspace);
  if (second === 'recovery') await logSecurity(req, user._id, 'recovery-code', 'success', 'used a recovery code to', 'sign in', membership.workspace);
  await logSecurity(req, user._id, 'sign-in', 'success', 'signed in with', second === 'recovery' ? 'a password and a recovery code' : second ? 'a password and an authenticator code' : 'a password', membership.workspace);
  if (alert) {
    void sendMail({
      to: user.email, subject: 'New sign-in to RepoKavach',
      text: `Your RepoKavach account was signed in to from a new device:\n${device || 'Unknown device'}\n\nIf this was not you, change your password now.`,
    });
  }
  res.json({ accessToken, user: await describeAccount(user._id, membership.workspace) });
});

auth.post('/refresh', async (req, res) => {
  res.json({ accessToken: await refreshSession(req, res) });
});

auth.post('/logout', async (req, res) => {
  await endSession(req, res);
  res.status(204).end();
});

auth.post('/forgot', limitByAccount(), async (req, res) => {
  const body = parse(z.object({ email }), req.body);
  // Answer first: the reply is the same whether or not the account exists.
  res.status(202).json({ message: 'If that account exists, a reset link is on its way.' });
  const user = await User.findOne({ email: body.email });
  if (!user) return;
  const value = randomToken();
  await PasswordReset.deleteMany({ user: user._id });
  await PasswordReset.create({ user: user._id, tokenHash: hashToken(value), expiresAt: new Date(Date.now() + 60 * 60_000) });
  await logSecurity(req, user._id, 'password-reset-request', 'success', 'requested a link to reset', 'their password');
  await sendMail({
    to: user.email, subject: 'Reset your RepoKavach password',
    text: `Use this link within one hour to choose a new password:\n${env.APP_URL}/reset-password#${value}\n\nIf you did not ask for this, ignore this email.`,
  });
});

auth.post('/reset', async (req, res) => {
  const body = parse(z.object({ token, password: newPassword }), req.body);
  const reset = await PasswordReset.findOneAndDelete({ tokenHash: hashToken(body.token), expiresAt: { $gt: new Date() } });
  if (!reset) {
    await logSecurity(req, null, 'password-reset', 'failure', '', '');
    throw badRequest('This reset link has expired or was already used.');
  }
  await User.updateOne({ _id: reset.user }, { passwordHash: await hashPassword(body.password), passwordChangedAt: new Date() });
  await Session.deleteMany({ user: reset.user });
  await logSecurity(req, reset.user, 'password-reset', 'success', 'reset their password with', 'an emailed link');
  res.status(204).end();
});

const findInvite = async (value: string) => {
  const invite = await Invite.findOne({ tokenHash: hashToken(value), expiresAt: { $gt: new Date() } });
  if (!invite) throw badRequest('This invitation has expired or was withdrawn.');
  return invite;
};

auth.post('/invite/preview', async (req, res) => {
  const invite = await findInvite(parse(z.object({ token }), req.body).token);
  const workspace = await Workspace.findById(invite.workspace).lean();
  res.json({ name: invite.name, email: invite.email, role: invite.role, workspace: workspace?.name });
});

/** New people choose a password. Someone who already has an account must enter their existing one. */
auth.post('/invite/accept', async (req, res) => {
  const body = parse(z.object({ token, name, password, code: z.string().trim().max(32).optional() }), req.body);
  const invite = await findInvite(body.token);
  let user = await User.findOne({ email: invite.email }).select('+passwordHash');
  if (user) {
    if (!(await verifyPassword(body.password, user.passwordHash))) {
      await logSecurity(req, user._id, 'sign-in', 'failure', 'failed to accept an invitation:', 'wrong password', invite.workspace);
      throw badRequest('You already have a RepoKavach account. Enter its current password.');
    }
    if (user.twoFactor?.enabled && !(body.code && (await consumeTwoFactorCode(user._id, body.code)))) {
      throw new ApiError(400, 'two_factor_required', 'Enter the code from your authenticator app.');
    }
    if (await Membership.exists({ user: user._id })) throw conflict('Your account already belongs to a workspace.');
  }
  const passwordHash = user ? null : await hashPassword(parse(z.object({ password: newPassword }), body).password);

  // Claim the invite before creating anything, so it can only be used once.
  if (!(await Invite.findOneAndDelete({ _id: invite._id, tokenHash: invite.tokenHash }))) throw badRequest('This invitation was already used.');
  user ??= await User.create({ name: body.name, email: invite.email, passwordHash: passwordHash! });
  await Membership.create({ workspace: invite.workspace, user: user._id, role: invite.role });
  await logActivity(invite.workspace, user._id, { type: 'team', action: 'joined the workspace as', target: invite.role });
  const accessToken = await startSession(req, res, user._id, invite.workspace);
  await logSecurity(req, user._id, 'sign-in', 'success', 'signed in with', 'an invitation', invite.workspace);
  res.status(201).json({ accessToken, user: await describeAccount(user._id, invite.workspace) });
});
