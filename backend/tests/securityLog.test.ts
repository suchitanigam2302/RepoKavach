import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Activity, Membership, Session, Workspace } from '../src/models/index.js';
import { logActivity } from '../src/services/activity.js';
import { testOutbox } from '../src/services/mailer.js';
import { currentStep, totpCode } from '../src/utils/totp.js';
import { useTestDb } from './db.js';

const app = createApp({ requestsPerMinute: 10_000 });
const url = (p: string) => `/api/v1${p}`;
const password = 'correct horse 1';
let n = 0;
const cookieOf = (res: request.Response) => (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
const post = (p: string, body?: object, token = '') => request(app).post(url(p)).set({ Authorization: `Bearer ${token}` }).send(body);
const get = (token: string, p: string) => request(app).get(url(p)).set({ Authorization: `Bearer ${token}` });
const linkFor = (to: string) => testOutbox.filter((m) => m.to === to).at(-1)!.text.match(/#(\S+)/)![1]!;
async function register(name = 'Ada') {
  const email = `sec${++n}@example.com`;
  const res = await post('/auth/register', { name, email, password, workspace: 'W' }).expect(201);
  return { email, token: res.body.accessToken as string, cookie: cookieOf(res), workspace: new Types.ObjectId(res.body.user.workspace.id as string) };
}
async function join(admin: { token: string }, role: string) {
  const email = `sec${++n}@example.com`;
  await post('/team/invites', { name: 'M', email, role }, admin.token).expect(201);
  return { email, token: (await post('/auth/invite/accept', { token: linkFor(email), name: 'M', password }).expect(201)).body.accessToken as string };
}
const events = async (workspace: Types.ObjectId) => (await Activity.find({ workspace, type: 'security' }).sort({ seq: 1 }).lean()).map((a) => `${a.event} ${a.outcome}`);
const soon = (workspace: Types.ObjectId, event: string) => expect.poll(() => events(workspace)).toContain(event);

describe('security events in the activity log', () => {
  useTestDb();

  it('records sign-ins, failures and sign-outs with who, when, where and the outcome', async () => {
    const a = await register();
    await post('/auth/login', { email: a.email, password: 'nope-secret' }).expect(401);
    await soon(a.workspace, 'sign-in failure');
    await post('/auth/login', { email: a.email, password }).expect(200);
    await request(app).post(url('/auth/logout')).set('Cookie', a.cookie).expect(204);
    await request(app).post(url('/auth/logout')).set('Cookie', a.cookie).expect(204); // nothing left to end
    expect(await events(a.workspace)).toEqual(['sign-in success', 'sign-in failure', 'sign-in success', 'sign-out success']);
    const failure = await Activity.findOne({ workspace: a.workspace, outcome: 'failure' }).lean();
    expect(failure).toMatchObject({ actorName: 'Ada', action: 'failed to sign in:', target: 'wrong password', ip: '127.0.0.1', type: 'security' });
    expect(failure!.actor).toBeTruthy();
    expect(Date.now() - failure!.createdAt.getTime()).toBeLessThan(10_000);
    expect(JSON.stringify(await Activity.find({}).lean())).not.toMatch(/nope-secret|correct horse/);
  });

  it('keeps attempts on unknown accounts out of every workspace', async () => {
    const before = await Activity.countDocuments({});
    await post('/auth/login', { email: 'nobody@example.com', password }).expect(401);
    await post('/auth/forgot', { email: 'nobody@example.com' }).expect(202);
    await post('/auth/reset', { token: 'x'.repeat(30), password: 'a brand new one' }).expect(400);
    await new Promise((r) => setTimeout(r, 200));
    expect(await Activity.countDocuments({})).toBe(before);
  });

  it('records a blocked account once', async () => {
    const a = await register();
    for (let i = 0; i < 10; i++) await post('/auth/login', { email: a.email, password: 'nope' }).expect(401);
    for (let i = 0; i < 3; i++) await post('/auth/login', { email: a.email, password }).expect(429);
    await expect.poll(async () => (await events(a.workspace)).length, { timeout: 10_000 }).toBe(12);
    expect((await events(a.workspace)).filter((e) => e === 'sign-in-blocked failure')).toHaveLength(1);
  });

  it('records password, email, two-factor and recovery events', async () => {
    const a = await register();
    const mine = (p: string, body: object) => post(p, body, a.token);
    await mine('/me/password', { currentPassword: 'nope', newPassword: 'a brand new one' }).expect(400);
    await mine('/me/password', { currentPassword: password, newPassword: password }).expect(204);
    await request(app).patch(url('/me')).set({ Authorization: `Bearer ${a.token}` }).send({ email: `x${a.email}`, currentPassword: password }).expect(200);
    await request(app).patch(url('/me')).set({ Authorization: `Bearer ${a.token}` }).send({ name: 'Ada L' }).expect(200); // not a security event
    const { secret } = (await mine('/me/2fa/setup', { currentPassword: password }).expect(200)).body;
    await mine('/me/2fa/enable', { code: '000000' }).expect(400);
    const { recoveryCodes } = (await mine('/me/2fa/enable', { code: totpCode(secret, currentStep()) }).expect(200)).body;
    const email = `x${a.email}`;
    await post('/auth/login', { email, password }).expect(401); // the app asks for the code next: not a failure
    await post('/auth/login', { email, password, code: '000000' }).expect(401);
    await post('/auth/login', { email, password, code: recoveryCodes[0] }).expect(200);
    await mine('/me/2fa/disable', { currentPassword: password, code: 'wrong' }).expect(400);
    await mine('/me/2fa/disable', { currentPassword: password, code: recoveryCodes[1] }).expect(204);
    await post('/auth/forgot', { email }).expect(202);
    await soon(a.workspace, 'password-reset-request success');
    await expect.poll(() => testOutbox.some((m) => m.to === email)).toBe(true);
    await post('/auth/reset', { token: linkFor(email), password: 'a brand new one' }).expect(204);
    expect(await events(a.workspace)).toEqual([
      'sign-in success', 'password-change failure', 'password-change success', 'email-change success', 'two-factor-enable failure', 'two-factor-enable success',
      'sign-in failure', 'recovery-code success', 'sign-in success', 'two-factor-disable failure', 'recovery-code success', 'two-factor-disable success',
      'password-reset-request success', 'password-reset success',
    ]);
    const stored = JSON.stringify(await Activity.find({ workspace: a.workspace }).lean());
    for (const value of [secret, ...recoveryCodes, password]) expect(stored).not.toContain(value);
  });

  it('records a stolen session token that is used again', async () => {
    const a = await register();
    await request(app).post(url('/auth/refresh')).set('Cookie', a.cookie).expect(200);
    await Session.updateMany({ workspace: a.workspace }, { rotatedAt: new Date(Date.now() - 60_000) });
    await request(app).post(url('/auth/refresh')).set('Cookie', a.cookie).expect(401);
    expect(await events(a.workspace)).toContain('session-replay failure');
  });

  it('shows them only to admins of the workspace, with search, filters and export', async () => {
    const a = await register();
    const dev = await join(a, 'Developer');
    const other = await register('Eve');
    await post('/auth/login', { email: dev.email, password: 'nope' }).expect(401);
    await soon(a.workspace, 'sign-in failure');
    const total = async (token: string, q: string) => (await get(token, `/activity?${q}`).expect(200)).body.total as number;
    expect(await total(a.token, 'type=security')).toBe(3);
    expect(await total(a.token, 'event=sign-in&outcome=failure')).toBe(1);
    expect(await total(a.token, 'type=security&q=127.0.0')).toBe(3);
    expect(await total(a.token, 'event=sign-out')).toBe(0);
    await get(a.token, '/activity?event=nope').expect(400);
    await get(a.token, '/activity?outcome=maybe').expect(400);
    expect((await get(a.token, '/activity?outcome=failure')).body.items[0]).toMatchObject({ event: 'sign-in', outcome: 'failure', ip: '127.0.0.1' });
    expect((await get(a.token, '/activity/export?type=security')).text).toMatch(/"sign-in","failure","127\.0\.0\.1"/);

    for (const q of ['', 'type=security', 'event=sign-in', 'outcome=failure', 'q=127.0.0.1']) {
      const { body } = await get(dev.token, `/activity?${q}`).expect(200);
      expect(body.items.every((i: { type: string; ip: string | null }) => i.type !== 'security' && i.ip === null)).toBe(true);
      expect(body.counts.security).toBeUndefined();
      if (q) expect(body.total).toBe(0);
    }
    expect((await get(dev.token, '/activity/export')).text).not.toContain('127.0.0.1');
    await get(dev.token, '/activity/verify').expect(403);
    await request(app).get(url('/activity/verify')).expect(401);
    expect(await total(other.token, 'type=security')).toBe(1);
  });

  it('ignores a forged address unless a proxy is configured', async () => {
    const a = await register();
    await request(app).post(url('/auth/login')).set('X-Forwarded-For', '6.6.6.6').send({ email: a.email, password }).expect(200);
    expect(await Activity.distinct('ip', { workspace: a.workspace })).toEqual(['127.0.0.1']);
  });
});

describe('the activity log cannot be altered', () => {
  useTestDb();
  const verify = async (token: string) => (await get(token, '/activity/verify').expect(200)).body as { intact: boolean; problem: string | null; checked: number; unprotected: number };
  const add = (workspace: Types.ObjectId, target: string) => logActivity(workspace, null, { type: 'scan', action: 'did', target });

  it('has no way to change or delete entries, not even for admins', async () => {
    const a = await register();
    const entry = (await Activity.findOne({ workspace: a.workspace }))!;
    for (const method of ['put', 'patch', 'delete', 'post'] as const) {
      for (const p of ['/activity', `/activity/${entry.id}`]) await request(app)[method](url(p)).set({ Authorization: `Bearer ${a.token}` }).send({ action: 'x' }).expect(404);
    }
    const id = { _id: entry._id };
    const attempts: (() => Promise<unknown>)[] = [
      () => Activity.updateOne(id, { action: 'x' }).exec(), () => Activity.updateMany(id, { action: 'x' }).exec(), () => Activity.findOneAndUpdate(id, { action: 'x' }).exec(), () => Activity.replaceOne(id, {}).exec(),
      () => Activity.findByIdAndUpdate(entry._id, { action: 'x' }).exec(), () => Activity.findOneAndReplace(id, {}).exec(),
      () => Activity.deleteOne(id).exec(), () => Activity.deleteMany({}).exec(), () => Activity.findOneAndDelete(id).exec(), () => Activity.findByIdAndDelete(entry._id).exec(),
      () => entry.set('action', 'x').save(), () => entry.deleteOne() as unknown as Promise<unknown>, () => entry.updateOne({ action: 'x' }).exec(),
      () => Activity.insertMany([{}]), () => Activity.bulkWrite([{ deleteOne: { filter: id } }]),
    ];
    for (const [i, attempt] of attempts.entries()) await expect((async () => attempt())(), `attempt ${i}`).rejects.toThrow('cannot be changed or deleted');
    expect(await verify(a.token)).toEqual({ intact: true, problem: null, checked: 1, unprotected: 0 });
  });

  it('numbers entries without gaps when many arrive together', async () => {
    const a = await register();
    await Promise.all(Array.from({ length: 40 }, (_, i) => add(a.workspace, `${i} ${'é😀'.repeat(150)}`)));
    expect(await verify(a.token)).toMatchObject({ intact: true, checked: 41 });
  });

  it('notices entries that were changed, removed or added directly in the database', async () => {
    const a = await register();
    const raw = Activity.collection;
    for (const t of ['two', 'three', 'four']) await add(a.workspace, t);
    const at = (seq: number) => ({ workspace: a.workspace, seq });
    const third = (await raw.findOne(at(3)))!;

    for (const change of [{ target: 'x' }, { ip: '1.1.1.1' }, { createdAt: new Date(0) }, { actorName: 'Eve' }]) {
      await raw.updateOne(at(3), { $set: change });
      expect((await verify(a.token)).problem).toBe('Entry 3 was changed after it was recorded.');
      await raw.replaceOne({ _id: third._id }, third);
    }
    expect((await verify(a.token)).intact).toBe(true);

    await raw.deleteOne(at(3));
    expect((await verify(a.token)).problem).toBe('Entry 3 is missing.');
    await raw.insertOne(third);

    await raw.deleteMany({ workspace: a.workspace, seq: { $gt: 2 } }); // the newest ones
    expect((await verify(a.token)).problem).toBe('Entries 3 to 4 are missing.');
    await add(a.workspace, 'five');
    expect((await verify(a.token)).problem).toBe('Entries 3 to 4 are missing.'); // later entries do not hide it
  });

  it('accepts entries from before the protection, but not new ones without a signature', async () => {
    const a = await register();
    const old = { workspace: a.workspace, actorName: 'Ada', type: 'scan', action: 'a', target: 'b' };
    await Activity.collection.insertOne({ ...old, createdAt: new Date(Date.now() - 86_400_000) });
    expect(await verify(a.token)).toEqual({ intact: true, problem: null, checked: 1, unprotected: 1 });
    await Activity.collection.insertOne({ ...old, createdAt: new Date() });
    expect((await verify(a.token)).problem).toContain('added without RepoKavach');
  });

  it('checks each workspace on its own', async () => {
    const [a, b] = [await register(), await register()];
    await Activity.collection.deleteMany({ workspace: b.workspace });
    expect((await verify(a.token)).intact).toBe(true);
    expect((await verify(b.token)).problem).toBe('Entry 1 is missing.');
    expect(await Workspace.countDocuments({ activityCount: { $gt: 0 } })).toBeGreaterThan(1);
    expect(await Membership.countDocuments({ workspace: a.workspace })).toBe(1);
  });
});
