import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { limitByUser, requireAuth } from '../middleware/auth.js';
import { Session, User } from '../models/index.js';
import { describeAccount, isDuplicate } from '../services/accounts.js';
import { consumeTwoFactorCode, newRecoveryCodes } from '../services/twoFactor.js';
import { decrypt, encrypt, hashToken } from '../utils/crypto.js';
import { badRequest, conflict } from '../utils/errors.js';
import { hashPassword, newPassword, verifyPassword } from '../utils/password.js';
import { matchTotp, newTotpSecret } from '../utils/totp.js';
import { parse } from '../utils/validate.js';

export const me = Router();
me.use(requireAuth);
const sensitive = limitByUser();

const currentPassword = z.string().min(1).max(200);
const code = z.string().trim().min(1).max(32);

async function checkPassword(userId: unknown, password: string) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!(await verifyPassword(password, user?.passwordHash))) throw badRequest('Your current password is not correct.');
}

me.get('/', async (req, res) => {
  res.json(await describeAccount(req.auth!.user, req.auth!.workspace));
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
  if (changes.email && changes.email !== user?.email) {
    if (!password) throw badRequest('Enter your current password to change your email.');
    await checkPassword(req.auth!.user, password);
  }
  try {
    await User.updateOne({ _id: req.auth!.user }, { $set: changes });
  } catch (err) {
    if (isDuplicate(err)) throw conflict('That email is already in use.');
    throw err;
  }
  res.json(await describeAccount(req.auth!.user, req.auth!.workspace));
});

me.patch('/preferences', async (req, res) => {
  const body = parse(z.object({
    theme: z.enum(['dark', 'light', 'system']),
    density: z.enum(['comfortable', 'compact']),
    timezone: z.enum(['Local', 'UTC', 'CET', 'EST']),
    sessionAlerts: z.boolean(),
    notify: z.object({ critical: z.boolean(), digest: z.boolean(), pipeline: z.boolean(), weekly: z.boolean() }).partial(),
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
  await checkPassword(req.auth!.user, body.currentPassword);
  await User.updateOne({ _id: req.auth!.user }, { passwordHash: await hashPassword(body.newPassword), passwordChangedAt: new Date() });
  await Session.deleteMany({ user: req.auth!.user, _id: { $ne: req.auth!.session } }); // sign out other devices
  res.status(204).end();
});

/** Step 1: create a secret. Nothing is enforced until step 2 proves the app works. */
me.post('/2fa/setup', sensitive, async (req, res) => {
  const body = parse(z.object({ currentPassword }), req.body);
  await checkPassword(req.auth!.user, body.currentPassword);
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
  if (step === null) throw badRequest('That code is not valid.');
  const recoveryCodes = newRecoveryCodes();
  await User.updateOne({ _id: req.auth!.user }, { $set: {
    'twoFactor.enabled': true, 'twoFactor.lastStep': step, 'twoFactor.recoveryHashes': recoveryCodes.map(hashToken),
  } });
  res.json({ recoveryCodes }); // shown once; only hashes are stored
});

me.post('/2fa/disable', sensitive, async (req, res) => {
  const body = parse(z.object({ currentPassword, code }), req.body);
  await checkPassword(req.auth!.user, body.currentPassword);
  if (!(await consumeTwoFactorCode(req.auth!.user, body.code))) throw badRequest('That code is not valid or was already used.');
  await User.updateOne({ _id: req.auth!.user }, { $set: { twoFactor: { enabled: false } } });
  res.status(204).end();
});
