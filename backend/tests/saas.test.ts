import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { Activity, Finding, Integration, Membership, Notification, Organization, Pipeline, Repository, Session, User } from '../src/models/index.js';
import { purgeOrganizations } from '../src/services/deletion.js';
import { advancePipelines, recordChange } from '../src/services/pipelines.js';
import { testOutbox } from '../src/services/mailer.js';
import * as tools from '../src/scanners/tools.js';
import { clients, password, type Client } from './client.js';
import { useTestDb } from './db.js';
import { runJobs } from './jobs.js';

vi.mock('../src/scanners/tools.js', { spy: true });
const app = createApp({ requestsPerMinute: 10_000 });
const { register, invite, accept, login, linkFor } = clients(app);
const post = (p: string, b: object) => request(app).post(`/api/v1${p}`).send(b);
vi.stubGlobal('fetch', async (input: string) => {
  const name = /\/repos\/acme\/(\w+)$/.exec(String(input))?.[1];
  return new Response(JSON.stringify({ id: name ? name.charCodeAt(name.length - 1) : 0, name, owner: { login: 'acme' }, language: null, default_branch: 'main', private: false, size: 1 }), { status: name ? 200 : 404 });
});
const link = (to: string) => /verify-email#(\S+)/.exec(testOutbox.filter((m) => m.to === to && m.text.includes('verify-email')).at(-1)!.text)![1]!;
const start = (c: Client, repo = 'shopa') => c.post('/scans', { url: `https://github.com/acme/${repo}`, branch: 'main', modules: ['sast'] });

describe('the parts that make it a service', () => {
  useTestDb();
  let toolDir: string;
  beforeEach(async () => {
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockResolvedValue('c'.repeat(40));
    vi.mocked(tools.bandit).mockResolvedValue({ findings: [], log: '' });
    vi.mocked(tools.semgrep).mockResolvedValue({ findings: [{ scanner: 'semgrep', ruleId: 'r', title: 'Problem', description: '', severity: 'medium', file: 'a.js', identity: 'x', effort: 'Moderate', suggestedFix: '', steps: [] }], log: '' });
  });
  afterEach(() => { env.VERIFY_EMAIL = false; env.DEFAULT_PLAN = 'unlimited'; });

  describe('confirming an email address', () => {
    beforeEach(() => { env.VERIFY_EMAIL = true; });

    it('lets new people look around, but start nothing until they open the link', async () => {
      const user = await register();
      expect((await user.get('/me').expect(200)).body).toMatchObject({ emailVerified: false, pendingEmail: user.email });
      await user.get('/repositories').expect(200);
      for (const res of [start(user), user.post('/organization', { name: 'x', workspace: 'y' }), user.post('/organization/invites', { name: 'x', email: 'victim@example.com', workspace: String(user.workspace), role: 'Viewer' }), user.post('/api-keys', { name: 'x', days: null })]) {
        expect((await res.expect(403)).body.error.code).toBe('email_unverified');
      }
      const old = link(user.email);
      await user.post('/me/verification').expect(204);
      await post('/auth/verify', { token: old }).expect(400); // replaced
      await post('/auth/verify', { token: link(user.email) }).expect(204);
      await post('/auth/verify', { token: link(user.email) }).expect(400); // used
      expect((await user.get('/me')).body).toMatchObject({ emailVerified: true, pendingEmail: null });
      await start(user).expect(201);
      await user.post('/me/verification').expect(409);
    });

    it('changes an address only when the new one is confirmed, and tells the old one', async () => {
      const user = await register();
      await post('/auth/verify', { token: link(user.email) }).expect(204);
      const other = await register();
      await user.patch('/me', { email: other.email, currentPassword: password }).expect(409);
      const next = 'moved@example.com';
      expect((await user.patch('/me', { email: next, currentPassword: password }).expect(200)).body).toMatchObject({ email: user.email, pendingEmail: next });
      await login(user.email).expect(200);
      await login(next).expect(401);
      await post('/auth/verify', { token: link(next) }).expect(204);
      await login(next).expect(200);
      expect(testOutbox.some((m) => m.to === user.email && m.subject.includes('was changed'))).toBe(true);
    });

    it('gives an account that somebody else made to the reader of the mailbox', async () => {
      const inviter = await register();
      await post('/auth/verify', { token: link(inviter.email) }).expect(204);
      const squatter = await register(); // with an address that is not theirs
      await User.updateOne({ _id: squatter.id }, { 'twoFactor.enabled': true });
      await inviter.post('/organization/invites', { name: 'Real', email: squatter.email, workspace: String(inviter.workspace), role: 'Developer' }).expect(201);
      expect((await post('/auth/invite/preview', { token: linkFor(squatter.email) })).body.hasAccount).toBe(false);
      const real = await post('/auth/invite/accept', { token: linkFor(squatter.email), name: 'Real', password: 'another password 9' }).expect(201);
      expect(real.body.user).toMatchObject({ emailVerified: true, twoFactorEnabled: false, name: 'Real' });
      await squatter.get('/me').expect(401);
      await login(squatter.email).expect(401);
    });

    it('accepts a password reset as proof', async () => {
      const user = await register();
      await post('/auth/forgot', { email: user.email }).expect(202);
      await vi.waitFor(() => expect(testOutbox.some((m) => m.to === user.email && m.text.includes('reset-password#'))).toBe(true));
      const token = /reset-password#(\S+)/.exec(testOutbox.filter((m) => m.to === user.email).at(-1)!.text)![1]!;
      await post('/auth/reset', { token, password: 'another password 9' }).expect(204);
      expect((await User.findById(user.id).lean())!.emailVerified).toBe(true);
    });
  });

  describe('plans', () => {
    it('limits members, repositories and scans, and only Owners and platform admins see or change them', async () => {
      env.DEFAULT_PLAN = 'free';
      const owner = await register();
      const second = await invite(owner);
      await owner.post('/organization/invites', { name: 'x', email: 'third@example.com', workspace: String(owner.workspace), role: 'Viewer' }).expect(201);
      const full = await owner.post('/organization/invites', { name: 'x', email: 'fourth@example.com', workspace: String(owner.workspace), role: 'Viewer' }).expect(403);
      expect(full.body.error).toMatchObject({ code: 'plan_limit', message: expect.stringContaining('3 members') });
      await owner.post('/organization/invites', { name: 'x', email: 'third@example.com', workspace: String(owner.workspace), role: 'Viewer' }).expect(201); // the same person again
      await accept('third@example.com');

      for (const r of ['a', 'b', 'c', 'd', 'e']) await owner.post('/repositories', { url: `https://github.com/acme/shop${r}` }).expect(201);
      expect((await owner.post('/repositories', { url: 'https://github.com/acme/shopf' }).expect(403)).body.error.code).toBe('plan_limit');

      await Organization.updateOne({ _id: owner.organization }, { usage: { month: new Date().toISOString().slice(0, 7), scans: 99 } });
      await start(owner).expect(201);
      expect(await Notification.countDocuments({ user: owner.id, title: /All scans/ })).toBe(1);
      await runJobs(toolDir);
      await start(owner).expect(403);
      expect((await owner.get('/organization/usage').expect(200)).body).toMatchObject({ plan: 'free', usage: { members: 3, invited: 0, repositories: 5, scans: 100 } });
      await second.get('/organization/usage').expect(403);

      const change = (c: Client, plan: string) => c.put(`/platform/organizations/${owner.organization}/plan`, { plan });
      await change(owner, 'unlimited').expect(404);
      const operator = await register();
      await User.updateOne({ _id: operator.id }, { platformAdmin: true });
      await change(operator, 'gold').expect(400);
      await change(operator, 'team').expect(204);
      await start(owner).expect(201);
      expect(await Activity.countDocuments({ organization: owner.organization, action: /changed the plan/ })).toBe(1);
    });

    it('starts to count again next month, and never exceeds the limit at the same time', async () => {
      const owner = await register();
      await Organization.updateOne({ _id: owner.organization }, { plan: 'free', usage: { month: '2020-01', scans: 100 } });
      const { countScan } = await import('../src/services/plans.js');
      const results = await Promise.allSettled(Array.from({ length: 105 }, () => countScan(owner.organization)));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(100);
    });

    it('blocks a pipeline with the reason instead of trying forever', async () => {
      const owner = await register();
      await owner.post('/repositories', { url: 'https://github.com/acme/shopa' }).expect(201);
      const repo = (await Repository.findOne({ workspace: owner.workspace }).lean())!;
      await recordChange(repo, { trigger: 'push', branch: 'main', commit: 'a'.repeat(40), message: 'x', author: 'a', at: new Date() });
      await Organization.updateOne({ _id: owner.organization }, { plan: 'free', usage: { month: new Date().toISOString().slice(0, 7), scans: 100 } });
      await advancePipelines();
      expect(await Pipeline.findOne({ workspace: owner.workspace }).lean()).toMatchObject({ status: 'blocked', stages: expect.arrayContaining([expect.objectContaining({ key: 'scanning', detail: expect.stringContaining('100 scans per month') })]) });
    });

    it('does not let one person make endless small organizations', async () => {
      env.DEFAULT_PLAN = 'free';
      const owner = await register();
      for (const n of [2, 3]) await owner.post('/organization', { name: `Org ${n}`, workspace: 'W' }).expect(201);
      await owner.post('/organization', { name: 'Org 4', workspace: 'W' }).expect(409);
    });
  });

  describe('leaving', () => {
    it('exports everything of one organization, without secrets, unshared repositories or others', async () => {
      const owner = await register('Exporting');
      const member = await invite(owner);
      await start(owner).expect(201);
      await start(owner, 'shopb').expect(201);
      await runJobs(toolDir);
      await Repository.updateOne({ workspace: owner.workspace, name: 'shopb' }, { shared: false, githubUser: member.id });
      await Integration.collection.insertOne({ organization: owner.organization, workspace: owner.workspace, kind: 'slack', secrets: 'TOPSECRET' });
      const outsider = await register('Outsider');
      await start(outsider, 'shopc').expect(201);
      await owner.post('/organization/export', { currentPassword: 'wrong' }).expect(400);
      await member.post('/organization/export', { currentPassword: password }).expect(403);
      const res = await owner.post('/organization/export', { currentPassword: password }).expect(200);
      expect(res.headers['content-disposition']).toContain('repokavach-export-');
      expect(res.body).toMatchObject({ organization: { name: 'Exporting' }, members: [{ email: owner.email }, { email: member.email }], repositories: [{ name: 'shopa' }] });
      expect([res.body.scans.length, res.body.findings.length]).toEqual([1, 1]);
      expect(res.body.activity.length).toBeGreaterThan(2);
      for (const word of ['TOPSECRET', 'passwordHash', 'tokenHash', 'shopb', 'shopc', 'Outsider']) expect(JSON.stringify({ ...res.body, activity: [] })).not.toContain(word);
      expect(await Activity.countDocuments({ workspace: owner.workspace, event: 'data-export', outcome: 'success' })).toBe(1);
    });

    it('deletes an organization only after a week, completely, and nothing of others', async () => {
      const owner = await register('Leaving');
      const member = await invite(owner);
      const other = await register('Staying');
      for (const c of [owner, other]) await start(c).expect(201);
      await runJobs(toolDir);
      const body = { currentPassword: password, name: 'Leaving' };
      await member.post('/organization/deletion', body).expect(403);
      await owner.post('/organization/deletion', { ...body, name: 'leaving' }).expect(400);
      await owner.post('/organization/deletion', { ...body, currentPassword: 'x' }).expect(400);
      await owner.post('/organization/deletion', body).expect(201);
      await owner.post('/organization/deletion', body).expect(409);
      expect((await member.get('/me')).body.organization.deleteAt).toBeTruthy();
      await purgeOrganizations();
      await owner.get('/repositories').expect(200); // still there

      await owner.del('/organization/deletion').expect(204);
      await purgeOrganizations(new Date(Date.now() + 8 * 86_400_000));
      expect(await Repository.countDocuments({ organization: owner.organization })).toBe(1); // stopped

      await start(owner).expect(201); // running when the week is over
      await owner.post('/organization/deletion', body).expect(201);
      const later = new Date(Date.now() + 8 * 86_400_000);
      const before = await everything(other.organization);
      await purgeOrganizations(later);
      await Finding.collection.insertOne({ organization: owner.organization, late: true }); // written by a scan that was just ending
      await purgeOrganizations(later);
      expect(await everything(owner.organization)).toEqual({});
      expect(await Organization.exists({ _id: owner.organization })).toBeNull();
      expect(await everything(other.organization)).toEqual(before);
      await member.get('/me').expect(401);
      await login(member.email, { organization: 'My own' }).expect(200); // the person stays
    });

    it('deletes an account, but leaves no organization without an Owner', async () => {
      const owner = await register('Two people');
      const member = await invite(owner);
      const own = await member.post('/organization', { name: 'Alone', workspace: 'W' }).expect(201);
      expect((await owner.get('/me/deletion')).body.problems).toHaveLength(2);
      expect((await owner.del('/me', { currentPassword: password }).expect(409)).body.error.message).toContain('only Owner');
      expect(await Membership.countDocuments({ user: owner.id })).toBe(1); // nothing was changed

      expect((await member.get('/me/deletion')).body).toEqual({ problems: [], organizations: ['Alone'] });
      await member.del('/me', { currentPassword: 'wrong' }).expect(400);
      await member.del('/me', { currentPassword: password }).expect(204);
      expect([await User.exists({ _id: member.id }), await Session.exists({ user: member.id }), await Membership.exists({ user: member.id })]).toEqual([null, null, null]);
      expect(await everything(new Types.ObjectId(String(own.body.organization.id)))).toEqual({});
      await login(member.email).expect(401);
      await owner.get('/organization/members').expect(200);
      await owner.get('/activity/verify').expect(200).expect((r) => expect(r.body.intact).toBe(true));
    });
  });
});

/** How many records of an organization each collection has. */
async function everything(organization: Types.ObjectId) {
  const counts: Record<string, number> = {};
  for (const m of Object.values(mongoose.models)) { const n = await m.collection.countDocuments({ organization }); if (n) counts[m.modelName] = n; }
  return counts;
}
