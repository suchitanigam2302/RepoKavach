import { Router, type Request } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { env } from '../config/env.js';
import { limitByUser, requireAuth } from '../middleware/auth.js';
import { Session, User } from '../models/index.js';
import { describeAccount, isDuplicate } from '../services/accounts.js';
import { logSecurity, type SecurityEvent } from '../services/activity.js';
import { checkPassword } from '../services/confirm.js';
import { accountDeletion, deleteAccount } from '../services/deletion.js';
import { openWorkspace } from '../services/sessions.js';
import { consumeTwoFactorCode, newRecoveryCodes } from '../services/twoFactor.js';
import { pendingEmail, sendVerification } from '../services/verification.js';
import { decrypt, encrypt, hashToken } from '../utils/crypto.js';
import { badRequest, conflict } from '../utils/errors.js';
import { hashPassword, newPassword } from '../utils/password.js';
import { objectId, parse } from '../utils/validate.js';
import { matchTotp, newTotpSecret } from '../utils/totp.js';

export const me = Router();
me.use(requireAuth);
const sensitive = limitByUser();

const currentPassword = z.string().min(1).max(200);
const code = z.string().trim().min(1).max(32);

/** Records an event of the signed-in user. */
const record = (req: Request, event: SecurityEvent, outcome: 'success' | 'failure', action: string, target: string) =>
  logSecurity(req, req.auth!.user, event, outcome, action, target, req.auth!.workspace);

me.get('/', async (req, res) => {
  res.json(await describeAccount(req.auth!.user, req.auth!.workspace));
});

/** Continues in another workspace, which may belong to another organization. */
me.put('/workspace', async (req, res) => {
  const { workspace } = parse(z.object({ workspace: objectId }), req.body);
  const { user, session } = req.auth!;
  res.json(await describeAccount(user, await openWorkspace(session, user, workspace)));
});

me.patch('/', sensitive, async (req, res) => {
  const body = parse(z.object({
    name: z.string().trim().min(1).max(100).optional(),
    title: z.string().trim().max(100).optional(),
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()).optional(),
    currentPassword: currentPassword.optional(),
  }), req.body);
  const { currentPassword: password, ...changes } = body;
  const user = await User.findById(req.auth!.user);
  // Email controls password resets, so changing it needs the password.
  const movesEmail = Boolean(changes.email && changes.email !== user?.email);
  if (movesEmail) {
    if (!password) throw badRequest('Enter your current password to change your email.');
    await checkPassword(req, password, 'email-change', 'change their email address');
  }
  // The new address counts once the link in it was opened. Until then the old one stays, so a typo locks nobody out.
  const later = movesEmail && env.VERIFY_EMAIL ? changes.email! : null;
  if (later) {
    if (await User.exists({ email: later })) throw conflict('That email is already in use.');
    delete changes.email;
    await sendVerification(req.auth!.user, later);
  }
  try {
    await User.updateOne({ _id: req.auth!.user }, { $set: changes });
  } catch (err) {
    if (isDuplicate(err)) throw conflict('That email is already in use.');
    throw err;
  }
  if (movesEmail) await record(req, 'email-change', 'success', later ? 'asked to change their email address to' : 'changed their email address to', later ?? changes.email!);
  res.json(await describeAccount(req.auth!.user, req.auth!.workspace));
});

/** Sends the link again. */
me.post('/verification', sensitive, async (req, res) => {
  const user = await User.findById(req.auth!.user).lean();
  const address = (await pendingEmail(req.auth!.user)) ?? (user!.emailVerified === false ? user!.email : null);
  if (!address) throw conflict('Your email address is already confirmed.');
  if (!(await sendVerification(req.auth!.user, address))) throw badRequest('The email could not be sent. Please try again later.');
  res.status(204).end();
});

/** What stands in the way of deleting the account, and which organizations would go with it. */
me.get('/deletion', async (req, res) => {
  const { problems, alone } = await accountDeletion(req.auth!.user);
  res.json({ problems, organizations: alone.map((o) => o.name) });
});

me.delete('/', sensitive, async (req, res) => {
  const body = parse(z.object({ currentPassword, code: code.optional() }), req.body);
  await checkPassword(req, body.currentPassword, 'account-delete', 'delete their account');
  const user = await User.findById(req.auth!.user).lean();
  if (user!.twoFactor?.enabled && !(body.code && (await consumeTwoFactorCode(user!._id, body.code)))) {
    await record(req, 'account-delete', 'failure', 'failed to delete their account:', 'wrong two-factor code');
    throw badRequest('That code is not valid or was already used.');
  }
  await deleteAccount(user!._id);
  res.status(204).end();
});

me.patch('/preferences', async (req, res) => {
  const body = parse(z.object({
    theme: z.enum(['dark', 'light', 'system']),
    density: z.enum(['comfortable', 'compact']),
    timezone: z.enum(['Local', 'UTC', 'CET', 'EST']),
    sessionAlerts: z.boolean(),
    notify: z.object({ critical: z.boolean(), digest: z.boolean(), pipeline: z.boolean(), weekly: z.boolean(), approvals: z.boolean() }).partial(),
  }).partial(), req.body);
  const { notify = {}, ...rest } = body;
  const changes = Object.fromEntries([
    ...Object.entries(rest).map(([key, value]) => [`preferences.${key}`, value]),
    ...Object.entries(notify).map(([key, value]) => [`preferences.notify.${key}`, value]),
  ]);
  await User.updateOne({ _id: req.auth!.user }, { $set: changes });
  res.json(await describeAccount(req.auth!.user, req.auth!.workspace));
});

me.post('/password', sensitive, async (req, res) => {
  const body = parse(z.object({ currentPassword, newPassword }), req.body);
  await checkPassword(req, body.currentPassword, 'password-change', 'change their password');
  await User.updateOne({ _id: req.auth!.user }, { passwordHash: await hashPassword(body.newPassword), passwordChangedAt: new Date() });
  await Session.deleteMany({ user: req.auth!.user, _id: { $ne: req.auth!.session } }); // sign out other devices
  await record(req, 'password-change', 'success', 'changed', 'their password');
  res.status(204).end();
});

/** Step 1: create a secret. Nothing is enforced until step 2 proves the app works. */
me.post('/2fa/setup', sensitive, async (req, res) => {
  const body = parse(z.object({ currentPassword }), req.body);
  await checkPassword(req, body.currentPassword, 'two-factor-enable', 'turn on two-factor sign-in');
  const secret = newTotpSecret();
  const user = await User.findOneAndUpdate(
    { _id: req.auth!.user, 'twoFactor.enabled': { $ne: true } },
    { $set: { 'twoFactor.secret': encrypt(secret) }, $unset: { 'twoFactor.lastStep': 1 } },
  );
  if (!user) throw conflict('Two-factor authentication is already on.');
  const uri = `otpauth://totp/RepoKavach:${encodeURIComponent(user.email)}?secret=${secret}&issuer=RepoKavach`;
  res.json({ secret, qr: await QRCode.toDataURL(uri) });
});

me.post('/2fa/enable', sensitive, async (req, res) => {
  const body = parse(z.object({ code }), req.body);
  const user = await User.findById(req.auth!.user).select('+twoFactor.secret');
  if (user?.twoFactor?.enabled) throw conflict('Two-factor authentication is already on.');
  const step = user?.twoFactor?.secret ? matchTotp(decrypt(user.twoFactor.secret), body.code) : null;
  if (step === null) {
    await record(req, 'two-factor-enable', 'failure', 'failed to turn on two-factor sign-in:', 'wrong code');
    throw badRequest('That code is not valid.');
  }
  const recoveryCodes = newRecoveryCodes();
  await User.updateOne({ _id: req.auth!.user }, { $set: {
    'twoFactor.enabled': true, 'twoFactor.lastStep': step, 'twoFactor.recoveryHashes': recoveryCodes.map(hashToken),
  } });
  await record(req, 'two-factor-enable', 'success', 'turned on', 'two-factor sign-in');
  res.json({ recoveryCodes }); // shown once; only hashes are stored
});

me.post('/2fa/disable', sensitive, async (req, res) => {
  const body = parse(z.object({ currentPassword, code }), req.body);
  await checkPassword(req, body.currentPassword, 'two-factor-disable', 'turn off two-factor sign-in');
  const used = await consumeTwoFactorCode(req.auth!.user, body.code);
  if (!used) {
    await record(req, 'two-factor-disable', 'failure', 'failed to turn off two-factor sign-in:', 'wrong code');
    throw badRequest('That code is not valid or was already used.');
  }
  await User.updateOne({ _id: req.auth!.user }, { $set: { twoFactor: { enabled: false } } });
  if (used === 'recovery') await record(req, 'recovery-code', 'success', 'used a recovery code to', 'turn off two-factor sign-in');
  await record(req, 'two-factor-disable', 'success', 'turned off', 'two-factor sign-in');
  res.status(204).end();
});
