import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Activity, Session, User } from '../src/models/index.js';
import { testOutbox } from '../src/services/mailer.js';
import { currentStep, totpCode } from '../src/utils/totp.js';
import { useTestDb } from './db.js';

const app = createApp({ requestsPerMinute: 10_000 });
const url = (path: string) => `/api/v1${path}`;
const password = 'correct horse 1';
let n = 0;

async function register() {
  const email = `user${++n}@example.com`;
  const res = await request(app).post(url('/auth/register')).send({ name: `User ${n}`, email, password, workspace: `W${n}` }).expect(201);
  return { email, token: res.body.accessToken as string, user: res.body.user, cookie: cookieOf(res) };
}
const cookieOf = (res: request.Response) => (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const login = (body: object) => request(app).post(url('/auth/login')).send(body);
const linkToken = (to: string) => testOutbox.filter((m) => m.to === to).at(-1)!.text.match(/#(\S+)/)![1]!;

async function join(admin: { token: string }, role: string) {
  const email = `member${++n}@example.com`;
  await request(app).post(url('/team/invites')).set(bearer(admin.token)).send({ name: 'M', email, role }).expect(201);
  const res = await request(app).post(url('/auth/invite/accept')).send({ token: linkToken(email), name: 'M', password }).expect(201);
  return { email, token: res.body.accessToken as string, user: res.body.user };
}

describe('sign-in', () => {
  useTestDb();

  it('registers an admin, hides secrets, and stores only a password hash', async () => {
    const a = await register();
    expect(a.user).toMatchObject({ email: a.email, role: 'Admin', twoFactorEnabled: false });
    expect(JSON.stringify(a.user)).not.toMatch(/hash|secret/i);
    const stored = await User.findOne({ email: a.email }).select('+passwordHash');
    expect(stored!.passwordHash).toMatch(/^\$2b\$/);
    await request(app).get(url('/me')).set(bearer(a.token)).expect(200);
  });

  it('refuses duplicate emails, weak passwords and operator injection', async () => {
    const a = await register();
    await request(app).post(url('/auth/register')).send({ name: 'x', email: a.email, password, workspace: 'w' }).expect(409);
    await request(app).post(url('/auth/register')).send({ name: 'x', email: 'q@example.com', password: 'short', workspace: 'w' }).expect(400);
    await login({ email: { $ne: null }, password }).expect(400);
  });

  it('gives the same answer for a wrong password and an unknown account', async () => {
    const a = await register();
    const wrong = await login({ email: a.email, password: 'nope' }).expect(401);
    const unknown = await login({ email: 'nobody@example.com', password: 'nope' }).expect(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('locks out repeated guesses against one account', async () => {
    const guess = () => login({ email: 'target@example.com', password: 'nope' });
    for (let i = 0; i < 10; i++) await guess().expect(401);
    await guess().expect(429);
  });

  it('rejects missing, forged and signed-out tokens', async () => {
    await request(app).get(url('/me')).expect(401);
    await request(app).get(url('/me')).set(bearer('a.b.c')).expect(401);
    const a = await register();
    await request(app).post(url('/auth/logout')).set('Cookie', a.cookie).expect(204);
    await request(app).get(url('/me')).set(bearer(a.token)).expect(401);
    await request(app).post(url('/auth/refresh')).set('Cookie', a.cookie).expect(401);
  });

  it('rotates refresh tokens, and ends the session if an old one is replayed later', async () => {
    const a = await register();
    const first = await request(app).post(url('/auth/refresh')).set('Cookie', a.cookie).expect(200);
    expect(first.headers['set-cookie']![0]).toMatch(/HttpOnly.*SameSite=Strict/);
    await request(app).post(url('/auth/refresh')).set('Cookie', a.cookie).expect(200); // second tab, just now
    await Session.updateOne({ user: a.user.id }, { rotatedAt: new Date(Date.now() - 60_000) });
    await request(app).post(url('/auth/refresh')).set('Cookie', a.cookie).expect(401);
    await request(app).post(url('/auth/refresh')).set('Cookie', cookieOf(first)).expect(401);
  });

  it('resets a forgotten password once and signs out every device', async () => {
    const a = await register();
    await request(app).post(url('/auth/forgot')).send({ email: 'nobody@example.com' }).expect(202);
    await request(app).post(url('/auth/forgot')).send({ email: a.email }).expect(202);
    await expect.poll(() => testOutbox.some((m) => m.to === a.email)).toBe(true);
    const token = linkToken(a.email);
    await request(app).post(url('/auth/reset')).send({ token, password: 'a brand new one' }).expect(204);
    await request(app).post(url('/auth/reset')).send({ token, password: 'another new one' }).expect(400);
    await request(app).get(url('/me')).set(bearer(a.token)).expect(401);
    await login({ email: a.email, password }).expect(401);
    await login({ email: a.email, password: 'a brand new one' }).expect(200);
  });

  it('changes the password only with the current one, and keeps this device signed in', async () => {
    const a = await register();
    const other = await login({ email: a.email, password }).expect(200);
    const change = (currentPassword: string) =>
      request(app).post(url('/me/password')).set(bearer(a.token)).send({ currentPassword, newPassword: 'a brand new one' });
    await change('wrong').expect(400);
    await change(password).expect(204);
    await request(app).get(url('/me')).set(bearer(a.token)).expect(200);
    await request(app).get(url('/me')).set(bearer(other.body.accessToken)).expect(401);
  });

  it('needs the password to change email, and saves preferences without losing others', async () => {
    const a = await register();
    const patch = (path: string, body: object) => request(app).patch(url(path)).set(bearer(a.token)).send(body);
    await patch('/me', { email: 'new-address@example.com' }).expect(400);
    await patch('/me', { email: 'new-address@example.com', currentPassword: password }).expect(200);
    const res = await patch('/me/preferences', { timezone: 'CET', notify: { weekly: true } }).expect(200);
    expect(res.body.preferences).toMatchObject({ timezone: 'CET', theme: 'dark', notify: { weekly: true, critical: true } });
  });

  it('enforces two-factor codes, each usable once, with recovery codes', async () => {
    const a = await register();
    const post = (path: string, body: object) => request(app).post(url(path)).set(bearer(a.token)).send(body);
    const { secret } = (await post('/me/2fa/setup', { currentPassword: password }).expect(200)).body;
    await login({ email: a.email, password }).expect(200); // not enforced until confirmed
    await post('/me/2fa/enable', { code: '000000' }).expect(400);
    const step = currentStep();
    const { recoveryCodes } = (await post('/me/2fa/enable', { code: totpCode(secret, step) }).expect(200)).body;

    expect((await login({ email: a.email, password }).expect(401)).body.error.code).toBe('two_factor_required');
    await login({ email: a.email, password, code: totpCode(secret, step) }).expect(401); // already used
    await login({ email: a.email, password, code: totpCode(secret, step + 1) }).expect(200);
    await login({ email: a.email, password, code: recoveryCodes[0] }).expect(200);
    await login({ email: a.email, password, code: recoveryCodes[0] }).expect(401);
    await post('/me/2fa/disable', { currentPassword: password, code: recoveryCodes[1] }).expect(204);
    await login({ email: a.email, password }).expect(200);
  });
});

describe('team and roles', () => {
  useTestDb();

  it('invites once, joins the right workspace and records it', async () => {
    const admin = await register();
    const dev = await join(admin, 'Developer');
    expect(dev.user).toMatchObject({ role: 'Developer', workspace: admin.user.workspace });
    await request(app).post(url('/auth/invite/accept')).send({ token: linkToken(dev.email), name: 'x', password }).expect(400);
    expect(await Activity.countDocuments({ workspace: admin.user.workspace.id, type: 'team' })).toBe(2);
  });

  it('lets only admins manage the team', async () => {
    const admin = await register();
    for (const role of ['Developer', 'Viewer']) {
      const member = await join(admin, role);
      await request(app).get(url('/team')).set(bearer(member.token)).expect(200);
      await request(app).post(url('/team/invites')).set(bearer(member.token)).send({ name: 'x', email: 'x@example.com', role: 'Admin' }).expect(403);
    }
  });

  it('keeps workspaces separate', async () => {
    const a = await register();
    const b = await register();
    const mine = (await request(app).get(url('/team')).set(bearer(a.token))).body;
    expect(mine).toHaveLength(1);
    await request(app).patch(url(`/team/${mine[0].id}`)).set(bearer(b.token)).send({ role: 'Viewer' }).expect(404);
    await request(app).delete(url(`/team/${mine[0].id}`)).set(bearer(b.token)).expect(404);
  });

  it('applies role changes and removal immediately, and always keeps an admin', async () => {
    const admin = await register();
    const dev = await join(admin, 'Admin');
    const list = async () => (await request(app).get(url('/team')).set(bearer(admin.token))).body as { id: string; email: string }[];
    const devId = (await list()).find((m) => m.email === dev.email)!.id;
    const ownId = (await list()).find((m) => m.email === admin.email)!.id;
    await request(app).patch(url(`/team/${devId}`)).set(bearer(admin.token)).send({ role: 'Viewer' }).expect(204);
    await request(app).delete(url(`/team/${ownId}`)).set(bearer(dev.token)).expect(403);
    await request(app).patch(url(`/team/${ownId}`)).set(bearer(admin.token)).send({ role: 'Viewer' }).expect(409);
    await request(app).delete(url(`/team/${ownId}`)).set(bearer(admin.token)).expect(409);
    await request(app).delete(url(`/team/${devId}`)).set(bearer(admin.token)).expect(204);
    await request(app).get(url('/me')).set(bearer(dev.token)).expect(401);
    expect(await list()).toHaveLength(1);
  });
});
