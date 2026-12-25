import { createHash, createHmac } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import mongoose, { type Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const keys = await vi.hoisted(async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs1', format: 'pem' } });
  Object.assign(process.env, {
    GITHUB_APP_SLUG: 'repokavach-test', GITHUB_APP_CLIENT_ID: 'Iv1.client', GITHUB_APP_CLIENT_SECRET: 'client-secret',
    GITHUB_APP_PRIVATE_KEY: privateKey.replaceAll('\n', '\\n'), GITHUB_APP_WEBHOOK_SECRET: 'w'.repeat(32),
  });
  return { publicKey };
});

import { createApp } from '../src/app.js';
import { runScan } from '../src/jobs/scanJob.js';
import { sendSummaries } from '../src/jobs/schedule.js';
import { AgentAction, Finding, GithubAccount, GithubOrganization, Membership, OrganizationMembership, Notification, Pipeline, Repository, Scan, User } from '../src/models/index.js';
import type { RawFinding } from '../src/scanners/normalize.js';
import { containerArgs } from '../src/scanners/run.js';
import * as runner from '../src/scanners/run.js';
import * as tools from '../src/scanners/tools.js';
import { forgetGithub } from '../src/services/githubAccess.js';
import * as mailer from '../src/services/mailer.js';
import { advancePipelines } from '../src/services/pipelines.js';
import { decrypt } from '../src/utils/crypto.js';
import { useTestDb } from './db.js';
import { runJobs } from './jobs.js';

vi.mock('../src/scanners/tools.js', { spy: true });
vi.mock('../src/scanners/run.js', { spy: true });
vi.mock('../src/services/mailer.js', { spy: true });

// A small GitHub: it knows who a token belongs to, and enforces the same rules. -------------------------
interface FakeRepo { id: number; name: string; owner: { id: number; login: string; type: string }; private: boolean; push: number[] }
interface FakeInstall { id: number; account: { id: number; login: string; type: string }; repos: number[]; suspended_at: string | null; permissions: Record<string, string>; repository_selection: string }
const people: Record<number, string> = { 100: 'ann', 200: 'dev', 300: 'eve' };
const A = 'a'.repeat(40);
let gh: {
  repos: FakeRepo[]; installs: FakeInstall[]; owners: Record<string, number[]>; members: Record<string, number[]>;
  codes: Map<string, { user: number; challenge: string }>; access: Map<string, { user: number; until: number }>; refresh: Map<string, number>;
  install: Map<string, { installation: number; repo: number }>; calls: { method: string; path: string; auth: string }[]; down: boolean; slow: boolean; n: number; ttl: number;
};
const org = { id: 500, login: 'acme-inc', type: 'Organization' };
const ann = { id: 100, login: 'ann', type: 'User' };
const all = { contents: 'read', metadata: 'read', pull_requests: 'read', members: 'read' };
function resetGithub() {
  gh = {
    repos: [
      { id: 1, name: 'secret-notes', owner: ann, private: true, push: [100] }, { id: 2, name: 'not-chosen', owner: ann, private: true, push: [100] },
      { id: 10, name: 'shop', owner: org, private: true, push: [100, 200] }, { id: 11, name: 'read-only', owner: org, private: true, push: [100] },
      { id: 20, name: 'site', owner: ann, private: false, push: [100] },
    ],
    installs: [
      { id: 7001, account: ann, repos: [1, 20], suspended_at: null, permissions: all, repository_selection: 'selected' },
      { id: 7002, account: org, repos: [10, 11], suspended_at: null, permissions: all, repository_selection: 'selected' },
    ],
    owners: { 'acme-inc': [100] }, members: { 'acme-inc': [100, 200] },
    codes: new Map(), access: new Map(), refresh: new Map(), install: new Map(), calls: [], down: false, slow: false, n: 0, ttl: 28800,
  };
}
const issue = (user: number) => {
  const [access_token, refresh_token] = [`ghu_${++gh.n}`, `ghr_${gh.n}`];
  gh.access.set(access_token, { user, until: Date.now() + gh.ttl * 1000 });
  gh.refresh.set(refresh_token, user);
  return { access_token, refresh_token, expires_in: gh.ttl, refresh_token_expires_in: 15897600, token_type: 'bearer' };
};
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
const describeRepo = (r: FakeRepo, user?: number) => ({ id: r.id, name: r.name, owner: r.owner, private: r.private, language: 'Go', default_branch: 'main', size: 5, ...(user && { permissions: { admin: false, push: r.push.includes(user), pull: true } }) });

vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
  if (gh.down) throw new TypeError('offline');
  const url = new URL(input);
  const { pathname: p } = url;
  const method = init.method ?? 'GET';
  const auth = new Headers(init.headers).get('authorization') ?? '';
  const body = init.body ? JSON.parse(String(init.body)) : {};
  gh.calls.push({ method, path: p, auth });
  if (url.host === 'github.com') {
    if (body.client_id !== 'Iv1.client' || body.client_secret !== 'client-secret') return json({ error: 'incorrect_client_credentials' });
    if (body.grant_type === 'refresh_token') {
      const user = gh.refresh.get(body.refresh_token);
      if (!user) return json({ error: 'bad_refresh_token' });
      gh.refresh.delete(body.refresh_token);
      if (gh.slow) { setTimeout(forgetGithub, 50); await new Promise((r) => setTimeout(r, 400)); } // what one process knows, another does not
      for (const [t, v] of gh.access) if (v.user === user) gh.access.delete(t);
      return json(issue(user));
    }
    const c = gh.codes.get(body.code);
    gh.codes.delete(body.code);
    return !c || createHash('sha256').update(body.code_verifier).digest('base64url') !== c.challenge ? json({ error: 'bad_verification_code' }) : json(issue(c.user));
  }
  if (p === '/rate_limit') return json({ rate: { limit: 60, remaining: 50, reset: 0 } });
  let m = /^\/applications\/Iv1\.client\/(grant|token)$/.exec(p);
  if (m && method === 'DELETE') {
    if (auth !== `Basic ${Buffer.from('Iv1.client:client-secret').toString('base64')}`) return json({}, 401);
    const user = gh.access.get(body.access_token)?.user;
    if (!user) return json({}, 422);
    if (m[1] === 'token') gh.access.delete(body.access_token);
    else { for (const [t, v] of gh.access) if (v.user === user) gh.access.delete(t); for (const [t, u] of gh.refresh) if (u === user) gh.refresh.delete(t); }
    return json(null, 204);
  }
  const token = auth.replace('Bearer ', '');
  const asApp = /^ey/.test(token);
  if (asApp) try { jwt.verify(token, keys.publicKey, { algorithms: ['RS256'], issuer: 'Iv1.client' }); } catch { return json({}, 401); }
  if (p === '/app') return json({}, asApp ? 200 : 401);
  if ((m = /^\/app\/installations\/(\d+)$/.exec(p))) { const i = gh.installs.find((x) => x.id === Number(m![1])); return !asApp ? json({}, 401) : i ? json(i) : json({}, 404); }
  if ((m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(p))) {
    const i = gh.installs.find((x) => x.id === Number(m![1]));
    if (!asApp || !i) return json({}, 404);
    if (body.repository_ids.length !== 1 || !i.repos.includes(body.repository_ids[0])) return json({}, 422);
    const t = `ghs_${++gh.n}`;
    gh.install.set(t, { installation: i.id, repo: body.repository_ids[0] });
    return json({ token: t, permissions: body.permissions }, 201);
  }
  if (p === '/installation/token') { gh.install.delete(token); return json(null, 204); }
  const find = (owner: string, name: string) => gh.repos.find((r) => r.owner.login === owner && r.name === name);
  if ((m = /^\/repos\/([^/]+)\/([^/]+)\/installation$/.exec(p))) { const r = find(m[1]!, m[2]!); const i = r && gh.installs.find((x) => x.repos.includes(r.id)); return !asApp ? json({}, 401) : i ? json(i) : json({}, 404); }

  const person = gh.access.get(token);
  const user = person && person.until > Date.now() ? person.user : undefined;
  const scoped = gh.install.get(token);
  if (token && !user && !scoped) return json({ message: 'Bad credentials' }, 401);
  const sees = (r: FakeRepo) => !r.private || scoped?.repo === r.id || Boolean(user && gh.installs.some((i) => i.repos.includes(r.id)) && (r.owner.id === user || gh.members[r.owner.login]?.includes(user)));
  if ((m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(p))) {
    const r = find(m[1]!, m[2]!);
    if (!r || !sees(r)) return json({}, 404);
    const commit = { sha: A, commit: { message: 'first', author: { name: 'Ann', date: '2026-01-01T00:00:00Z' } } };
    if (!m[3]) return json(describeRepo(r, user));
    if (m[3] === '/branches') return json([{ name: 'main', protected: false, commit: { sha: A } }]);
    if (m[3] === '/branches/main') return json({ commit });
    return json(m[3] === '/commits' ? [commit] : commit);
  }
  if (!user) return json({}, 401);
  if (p === '/user') return json({ id: user, login: people[user] });
  const mine = gh.installs.filter((i) => i.account.id === user || gh.members[i.account.login]?.includes(user));
  if (p === '/user/installations') return json({ total_count: mine.length, installations: mine });
  if ((m = /^\/user\/installations\/(\d+)\/repositories$/.exec(p))) {
    const i = mine.find((x) => x.id === Number(m![1]));
    if (!i) return json({}, 404);
    const list = gh.repos.filter((r) => i.repos.includes(r.id));
    return json({ total_count: list.length, repositories: list.map((r) => describeRepo(r, user)) });
  }
  if ((m = /^\/user\/memberships\/orgs\/(.+)$/.exec(p))) return gh.members[m[1]!]?.includes(user) ? json({ state: 'active', role: gh.owners[m[1]!]?.includes(user) ? 'admin' : 'member' }) : json({}, 404);
  return json({}, 404);
});

// The app ------------------------------------------------------------------------------------------------
const app = createApp({ requestsPerMinute: 100_000 });
const url = (p: string) => `/api/v1${p}`;
let n = 0;
const wrap = (accessToken: string, id: string) => {
  const auth = { Authorization: `Bearer ${accessToken}` };
  return { id, get: (p: string) => request(app).get(url(p)).set(auth), post: (p: string, b: object = {}) => request(app).post(url(p)).set(auth).send(b), put: (p: string, b: object) => request(app).put(url(p)).set(auth).send(b), patch: (p: string, b: object) => request(app).patch(url(p)).set(auth).send(b), del: (p: string) => request(app).delete(url(p)).set(auth) };
};
type Person = ReturnType<typeof wrap>;
async function register(): Promise<Person> {
  const res = await request(app).post(url('/auth/register')).send({ name: `Admin ${++n}`, email: `g${n}@example.com`, password: 'correct horse 1', workspace: 'W' }).expect(201);
  return wrap(res.body.accessToken, res.body.user.id);
}
/** Registers somebody and moves them into the first person's workspace. */
async function join(admin: Person, role: 'Admin' | 'Developer' | 'Viewer') {
  const p = await register();
  const { workspace, organization } = (await Membership.findOne({ user: admin.id }).lean())!;
  await Promise.all([Membership.deleteMany({ user: p.id }), OrganizationMembership.deleteMany({ user: p.id })]);
  await Promise.all([Membership.create({ workspace, user: p.id, role }), OrganizationMembership.create({ organization, user: p.id, role: role === 'Viewer' ? 'Viewer' : 'Developer' })]);
  await mongoose.model('Session').updateMany({ user: p.id }, { workspace });
  return p;
}
/** What the browser does: leaves for GitHub, and comes back with a code and the state. */
async function begin(p: Person, githubUser: number) {
  const q = new URL((await p.post('/github/connect').expect(200)).body.url as string).searchParams;
  const code = `code${++gh.n}`;
  gh.codes.set(code, { user: githubUser, challenge: q.get('code_challenge')! });
  return { code, state: q.get('state')!, q };
}
const connect = async (p: Person, githubUser: number) => { const { code, state } = await begin(p, githubUser); return p.post('/github/callback', { code, state }).expect(200); };
const repoOf = async (p: Person, name: string) => ((await p.get('/repositories').expect(200)).body as { id: string; name: string; source: string; shared: boolean }[]).find((r) => r.name === name);
const appEvent = (event: string, payload: object, secret = 'w'.repeat(32)) => {
  const body = JSON.stringify(payload);
  return request(app).post(url('/webhooks/github-app')).set({ 'Content-Type': 'application/json', 'X-GitHub-Event': event, 'X-Hub-Signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` }).send(body);
};
const push = (repo: number, owner: number, installation: number, commit = A) => appEvent('push', {
  ref: 'refs/heads/main', repository: { id: repo, owner: { id: owner }, pushed_at: 100 + ++n }, installation: { id: installation }, head_commit: { id: commit, message: 'change', author: { name: 'Ann' } },
});
const critical: RawFinding = { scanner: 'semgrep', ruleId: 'rule', title: 'Injection in secret-notes', description: '', severity: 'critical', file: 'a.js', line: 1, identity: 'x', effort: 'Moderate', suggestedFix: 'fix it', steps: [] };

describe('GitHub accounts and organizations', () => {
  useTestDb();
  let toolDir: string;
  let admin: Person, dev: Person;
  beforeEach(async () => {
    resetGithub();
    forgetGithub();
    await Promise.all([GithubAccount, GithubOrganization, Repository, Scan, Pipeline, Finding, Notification].map((m) => (m as typeof Scan).deleteMany({})));
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(runner.run).mockReset();
    vi.mocked(mailer.sendMail).mockReset().mockResolvedValue(undefined as never);
    vi.mocked(tools.cloneRepo).mockReset().mockImplementation(async (_ws, _o, _n, _b, commit) => commit ?? A);
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig', 'trivyImage'] as const) vi.mocked(tools[t]).mockReset().mockResolvedValue({ findings: [], log: '' });
    admin = await register();
    dev = await join(admin, 'Developer');
  });
  const runScans = async () => { for (const s of await Scan.find({ status: 'queued' }).lean()) await runScan(s._id as Types.ObjectId, toolDir, new AbortController().signal); };
  const linkOrg = async () => { await connect(admin, 100); await admin.post('/github/organizations', { accountId: 500 }).expect(204); return (await admin.get('/github')).body.organizations[0].id as string; };

  describe('personal account', () => {
    it('connects through OAuth with state and PKCE, and stores the tokens encrypted only', async () => {
      const { q, code, state } = await begin(dev, 100);
      expect(Object.fromEntries(q)).toMatchObject({ client_id: 'Iv1.client', redirect_uri: 'http://localhost:5173/github/callback', code_challenge_method: 'S256' });
      const res = await dev.post('/github/callback', { code, state }).expect(200);
      expect(res.body).toEqual({ login: 'ann' });
      const saved = (await GithubAccount.findOne({ user: dev.id }).select('+secrets').lean())!;
      expect(JSON.stringify(saved)).not.toMatch(/gh[ur]_/);
      expect(JSON.parse(decrypt(saved.secrets!)).access).toMatch(/^ghu_/);
      const shown = await dev.get('/github').expect(200);
      expect(shown.body.account).toMatchObject({ login: 'ann', status: 'active' });
      expect(shown.text).not.toMatch(/gh[urs]_|secrets/);
    });

    it('refuses a sign-in that somebody else started, that was changed, or that is used twice', async () => {
      const eve = await begin(admin, 300);
      await dev.post('/github/callback', { code: eve.code, state: eve.state }).expect(400);
      const own = await begin(dev, 100);
      await dev.post('/github/callback', { code: own.code, state: `${own.state.slice(0, -6)}AAAA==` }).expect(400);
      expect(gh.codes.has(own.code)).toBe(true); // GitHub was not even asked
      await dev.post('/github/callback', { code: own.code, state: own.state }).expect(200);
      await dev.post('/github/callback', { code: own.code, state: own.state }).expect(400);
      const late = await begin(dev, 100);
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 });
      try { await dev.post('/github/callback', { code: late.code, state: late.state }).expect(400); } finally { vi.useRealTimers(); }
    });

    it('does not let two members use the same account, nor a Viewer connect', async () => {
      await connect(dev, 100);
      const second = await begin(admin, 100);
      await admin.post('/github/callback', { code: second.code, state: second.state }).expect(409);
      expect((await dev.get('/github/repositories?source=personal').expect(200)).body.total).toBe(2); // the first one still works
      const viewer = await join(admin, 'Viewer');
      await viewer.post('/github/connect').expect(403);
      await viewer.get('/github').expect(200);
    });

    it('lists only the repositories chosen on GitHub, and adds them unshared', async () => {
      await dev.get('/github/repositories?source=personal').expect(409);
      await connect(dev, 100);
      const list = await dev.get('/github/repositories?source=personal').expect(200);
      expect(list.body.items.map((r: { name: string }) => r.name)).toEqual(['secret-notes', 'site']);
      await dev.post('/github/repositories', { source: 'personal', names: ['not-chosen'] }).expect(409);
      const res = await dev.post('/github/repositories', { source: 'personal', names: ['secret-notes', 'not-chosen'] }).expect(201);
      expect(res.body).toMatchObject({ added: ['secret-notes'], failed: [{ name: 'not-chosen' }] });
      expect(await repoOf(dev, 'secret-notes')).toMatchObject({ source: 'personal', shared: false, private: true });
      expect((await dev.get('/github/repositories?source=personal')).body.items[0].connected).toBe(true);
      expect(gh.install.size).toBe(0); // the token used for adding is gone
    });

    it('refreshes an expired token once, even for requests at the same time', async () => {
      await connect(dev, 100);
      await GithubAccount.updateOne({ user: dev.id }, { expiresAt: new Date() });
      const before = gh.n;
      const answers = await Promise.all([1, 2, 3, 4].map(() => dev.get('/github/repositories?source=personal')));
      expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      expect(gh.n).toBe(before + 1);
      // The API and a worker at the same moment: they share no memory, and GitHub accepts the refresh token once.
      await GithubAccount.updateOne({ user: dev.id }, { expiresAt: new Date() });
      gh.slow = true;
      const first = dev.get('/github/repositories?source=personal').expect(200).then((r) => r);
      await new Promise((r) => setTimeout(r, 150));
      await Promise.all([first, dev.get('/github/repositories?source=personal').expect(200)]);
      gh.slow = false;
      expect(gh.n).toBe(before + 2);
      // A refresh token that GitHub does not accept ends the connection.
      gh.refresh.clear();
      await GithubAccount.updateOne({ user: dev.id }, { expiresAt: new Date() });
      await dev.get('/github/repositories?source=personal').expect(409);
      expect((await GithubAccount.findOne({ user: dev.id }).select('+secrets').lean())).toMatchObject({ status: 'revoked', secrets: null });
    });

    it('keeps the connection when GitHub is only unreachable', async () => {
      await connect(dev, 100);
      await GithubAccount.updateOne({ user: dev.id }, { expiresAt: new Date() });
      gh.down = true;
      await dev.get('/github/repositories?source=personal').expect(502);
      gh.down = false;
      await dev.get('/github/repositories?source=personal').expect(200);
    });

    it('ends the permission at GitHub on disconnect, and stops scans at once', async () => {
      await connect(dev, 100);
      await dev.post('/github/repositories', { source: 'personal', names: ['secret-notes'] }).expect(201);
      await dev.post('/scans', { url: 'https://github.com/ann/secret-notes', branch: 'main', modules: ['sast'] }).expect(201);
      expect((await dev.del('/github/account').expect(200)).body).toEqual({ revoked: true });
      expect(gh.access.size + gh.refresh.size).toBe(0);
      expect(await GithubAccount.countDocuments()).toBe(0);
      await runScans();
      const scan = await dev.get(`/scans/${(await dev.get('/scans')).body.items[0].id}`).expect(200);
      expect(scan.body).toMatchObject({ status: 'error', score: null });
      expect(scan.body.error).toContain('no longer connected');
      expect(tools.cloneRepo).not.toHaveBeenCalled();
    });

    it('disconnects also with an expired token, and says when GitHub did not confirm', async () => {
      await connect(dev, 100);
      await GithubAccount.updateOne({ user: dev.id }, { expiresAt: new Date(0) });
      gh.access.clear();
      expect((await dev.del('/github/account')).body).toEqual({ revoked: true });
      expect(gh.access.size).toBe(0);
      await connect(dev, 100);
      gh.down = true;
      expect((await dev.del('/github/account').expect(200)).body).toEqual({ revoked: false });
      expect(await GithubAccount.countDocuments()).toBe(0);
    });

    it('leaves the same person\'s connection in another workspace alone', async () => {
      const other = await register();
      await connect(dev, 100);
      await connect(other, 100);
      await dev.del('/github/account').expect(200);
      await other.get('/github/repositories?source=personal').expect(200);
    });

    it('notices when access was withdrawn on GitHub, by event and without one', async () => {
      await connect(dev, 100);
      await appEvent('github_app_authorization', { action: 'revoked', sender: { id: 100 } }, 'x'.repeat(32)).expect(401);
      expect((await dev.get('/github')).body.account.status).toBe('active');
      await appEvent('github_app_authorization', { action: 'revoked', sender: { id: 100 } }).expect(202);
      expect((await dev.get('/github')).body.account.status).toBe('revoked');
      await connect(dev, 100);
      await dev.post('/github/repositories', { source: 'personal', names: ['secret-notes'] }).expect(201);
      const { id } = (await repoOf(dev, 'secret-notes'))!;
      expect((await dev.get(`/repositories/${id}`)).body.github.error).toBeNull();
      gh.access.clear(); gh.refresh.clear(); forgetGithub();
      expect((await dev.get(`/repositories/${id}`)).body.github.error).toContain('ended');
      expect((await dev.get('/github')).body.account.status).toBe('revoked');
    });
  });

  describe('privacy of personal repositories', () => {
    let id: string, scanId: string, finding: string;
    beforeEach(async () => {
      await connect(dev, 100);
      await dev.post('/github/repositories', { source: 'personal', names: ['secret-notes'] }).expect(201);
      id = (await repoOf(dev, 'secret-notes'))!.id;
      vi.mocked(tools.semgrep).mockResolvedValue({ findings: [critical], log: '' });
      scanId = (await dev.post('/scans', { url: 'https://github.com/ann/secret-notes', branch: 'main', modules: ['sast'] }).expect(201)).body.id;
      await runScans();
      finding = (await dev.get('/findings').expect(200)).body.items[0].id;
    });

    it('hides everything about them from admins', async () => {
      expect((await dev.get(`/scans/${scanId}`)).body.status).toBe('failed');
      for (const p of ['/repositories', '/scans', '/findings', '/findings?q=secret', `/findings?repository=${id}`, `/scans?repository=${id}`, '/scans/export', '/jobs', '/dashboard', '/activity', '/activity?q=secret', '/activity/export', '/notifications', '/pipelines', '/agent/actions', '/github', '/reports', '/admin/overview']) {
        const res = await admin.get(p).expect(200);
        expect(res.text, p).not.toMatch(/secret-notes/);
      }
      expect((await admin.get('/findings')).body.total).toBe(0);
      expect((await admin.get('/dashboard')).body.findings.open).toBe(0);
      expect((await dev.get('/dashboard')).body.findings.open).toBe(1);
      expect((await admin.get('/github')).body).toMatchObject({ account: null, personalConnections: 1 });
      expect((await dev.get('/github')).body.personalConnections).toBeNull();
      expect((await admin.get('/activity')).text).toContain('an unshared personal repository');
    });

    it('answers "not found" to every change by an admin', async () => {
      const no = async (r: request.Test) => { const res = await r; expect(res.status, `${r.method} ${r.url}`).toBe(404); };
      await no(admin.get(`/repositories/${id}`));
      await no(admin.get(`/repositories/${id.toUpperCase()}`));
      await no(admin.del(`/repositories/${id}`));
      await no(admin.post(`/repositories/${id}/webhook`));
      await no(admin.del(`/repositories/${id}/webhook`));
      await no(admin.del(`/repositories/${id}/image`));
      await no(admin.put(`/repositories/${id}/image`, { image: 'a:1' }));
      await no(admin.get(`/scans/${scanId}`));
      await no(admin.post(`/scans/${scanId}/cancel`));
      await no(admin.patch(`/findings/${finding}`, { remediation: 'in-progress' }));
      await no(admin.put(`/findings/${finding}/task`, { member: null }));
      await no(admin.post(`/findings/${finding}/closure`, { kind: 'false-positive', description: 'long enough text' }));
      await no(admin.post('/pipelines', { repository: id, branch: 'main' }));
      await no(admin.post('/reports', { format: 'CSV', repository: id }));
      await no(admin.put(`/github/repositories/${id}/sharing`, { shared: true }));
      await no(admin.post('/scans', { url: 'https://github.com/ann/secret-notes', branch: 'main', modules: ['sast'] }));
      await no(admin.post('/repositories/validate', { url: 'https://github.com/ann/secret-notes' }));
      expect(await Repository.countDocuments()).toBe(1);
    });

    it('tells nobody else about the scan, and leaves the repository out of reports and summaries', async () => {
      const told = await Notification.distinct('user');
      expect(told.map(String)).toEqual([dev.id]);
      expect(new Set(vi.mocked(mailer.sendMail).mock.calls.map(([m]) => m.to))).toEqual(new Set([`g${n}@example.com`]));
      await dev.post('/reports', { format: 'CSV', repository: id }).expect(409);
      const report = await dev.post('/reports', { format: 'CSV' }).expect(202);
      await runJobs(toolDir);
      expect((await admin.get(`/reports/${report.body.id}/download`)).text).not.toContain('secret-notes');
      vi.mocked(mailer.sendMail).mockClear();
      await User.updateMany({ _id: { $in: [admin.id, dev.id] } }, { 'preferences.notify.digest': true });
      await sendSummaries(new Date('2026-12-22T10:00:00Z'));
      const counts = vi.mocked(mailer.sendMail).mock.calls.map(([m]) => /Open findings: (\d+)/.exec(m.text)![1]).sort();
      expect(counts).toEqual(['0', '1']);
    });

    it('hides the details of agent actions from admins', async () => {
      const { workspace } = (await Membership.findOne({ user: dev.id }).lean())!;
      const base = { workspace, user: dev.id, userName: 'Dev', conversation: dev.id, tool: 'start_scan', status: 'failed' as const, summary: 'Scan ann/secret-notes', args: { r: 'secret-notes' }, error: 'secret-notes', link: '/x' };
      await AgentAction.create({ ...base, callId: '1', private: true });
      const shown = (await admin.get('/agent/actions').expect(200));
      expect(shown.body.total).toBe(1);
      expect(shown.text).not.toContain('secret-notes');
      expect((await dev.get('/agent/actions')).text).toContain('secret-notes');
    });

    it('needs sharing before others are involved, and only the owner can share', async () => {
      await dev.post('/pipelines', { repository: id, branch: 'main' }).expect(409);
      await dev.post(`/repositories/${id}/webhook`).expect(409);
      await dev.post(`/findings/${finding}/closure`, { kind: 'false-positive', description: 'long enough text' }).expect(409);
      const adminMember = String((await Membership.findOne({ user: admin.id }).lean())!._id);
      await dev.put(`/findings/${finding}/task`, { member: adminMember }).expect(409);
      await dev.put(`/github/repositories/${id}/sharing`, { shared: true }).expect(204);
      expect(await repoOf(admin, 'secret-notes')).toMatchObject({ shared: true });
      expect((await admin.get('/findings')).body.total).toBe(1);
      await admin.put(`/github/repositories/${id}/sharing`, { shared: false }).expect(404);
      await dev.post(`/repositories/${id}/webhook`).expect(201);
      await dev.post(`/findings/${finding}/closure`, { kind: 'false-positive', description: 'long enough text' }).expect(201);
      await dev.put(`/github/repositories/${id}/sharing`, { shared: false }).expect(409); // the review is open
      await Finding.updateMany({}, { 'remediation.status': 'rejected' });
      await dev.post('/pipelines', { repository: id, branch: 'main' }).expect(201);
      await dev.put(`/github/repositories/${id}/sharing`, { shared: false }).expect(409); // the pipeline is open
      await admin.get('/pipelines/PL-1').expect(200);
      await Pipeline.updateMany({}, { open: false, status: 'rejected' });
      await dev.put(`/github/repositories/${id}/sharing`, { shared: false }).expect(204);
      await admin.get('/pipelines/PL-1').expect(404);
      expect((await admin.get('/pipelines')).body.total).toBe(0);
      expect((await dev.get(`/repositories/${id}`)).body.webhook.enabled).toBe(false);
    });

    it('goes away with its owner, while shared ones stay without access', async () => {
      await dev.post('/github/repositories', { source: 'personal', names: ['site'], shared: true }).expect(201);
      const member = String((await Membership.findOne({ user: dev.id }).lean())!._id);
      await admin.del(`/team/${member}`).expect(204);
      expect(gh.access.size).toBe(0);
      expect(await GithubAccount.countDocuments()).toBe(0);
      expect([await Scan.countDocuments(), await Finding.countDocuments()]).toEqual([0, 0]);
      const left = (await repoOf(admin, 'site'))!;
      expect((await admin.get(`/repositories/${left.id}`)).body.github.error).toContain('no longer connected');
      // It is public, so adding it by link makes it an ordinary public repository again.
      await admin.post('/scans', { url: 'https://github.com/ann/site', branch: 'main', modules: ['sast'] }).expect(201);
      expect(await repoOf(admin, 'site')).toMatchObject({ source: 'link' });
    });

    it('loses its access while its owner is only a Viewer', async () => {
      await Membership.updateOne({ user: dev.id }, { role: 'Viewer' });
      expect((await dev.get(`/repositories/${id}`)).body.github.error).toContain('no longer connected');
      await dev.get('/github/repositories?source=personal').expect(403);
      await dev.del('/github/account').expect(200);
    });
  });

  describe('organization', () => {
    it('is linked only by an admin who owns it on GitHub', async () => {
      await admin.post('/github/organizations', { accountId: 500 }).expect(409); // no own account yet
      await connect(admin, 200); // a member of the organization, but not an owner
      expect((await admin.get('/github/organizations/available').expect(200)).body).toMatchObject([{ login: 'acme-inc', owner: false }]);
      await admin.post('/github/organizations', { accountId: 500 }).expect(403);
      await admin.post('/github/organizations', { accountId: 999 }).expect(404);
      await connect(dev, 100); // an owner on GitHub, but not an admin here
      await dev.post('/github/organizations', { accountId: 500 }).expect(403);
      await dev.get('/github/organizations/available').expect(403);
      await connect(admin, 300); // has nothing to do with it
      await admin.post('/github/organizations', { accountId: 500 }).expect(404);
      expect(await GithubOrganization.countDocuments()).toBe(0);
    });

    it('lets members add only what they can change on GitHub themselves', async () => {
      const source = await linkOrg();
      await dev.post('/github/repositories', { source, names: ['shop'] }).expect(409); // no own GitHub account
      await connect(dev, 200);
      const { items } = (await dev.get(`/github/repositories?source=${source}`).expect(200)).body;
      expect(items.map((r: { name: string; allowed: boolean }) => [r.name, r.allowed])).toEqual([['shop', true], ['read-only', false]]);
      expect((await dev.post('/github/repositories', { source, names: ['shop', 'read-only'] }).expect(201)).body).toMatchObject({ added: ['shop'], failed: [{ name: 'read-only' }] });
      expect(await repoOf(admin, 'shop')).toMatchObject({ source: 'organization', shared: true });
      const outsider = await join(admin, 'Developer');
      await connect(outsider, 300);
      expect((await outsider.get(`/github/repositories?source=${source}`)).body.installed).toBe(false);
      await outsider.post('/github/repositories', { source, names: ['shop'] }).expect(409);
    });

    it('stays inside its workspace', async () => {
      const source = await linkOrg();
      const other = await register();
      await connect(other, 100);
      expect((await other.get('/github')).body.organizations).toEqual([]);
      await other.get(`/github/repositories?source=${source}`).expect(404);
      await other.post('/github/repositories', { source, names: ['shop'] }).expect(409);
      expect(await Repository.countDocuments()).toBe(0);
      await other.del(`/github/organizations/${source}`).expect(404);
    });

    it('scans with a token for that one repository, and ends it afterwards', async () => {
      const source = await linkOrg();
      await admin.post('/github/repositories', { source, names: ['shop'] }).expect(201);
      await dev.post('/scans', { url: 'https://github.com/acme-inc/shop', branch: 'main', modules: ['sast'] }).expect(201); // needs no GitHub account of their own
      let used: string | undefined;
      vi.mocked(tools.cloneRepo).mockImplementation(async (ws) => { used = ws.token; expect(gh.install.get(ws.token!)).toEqual({ installation: 7002, repo: 10 }); return A; });
      await runScans();
      expect(used).toMatch(/^ghs_/);
      expect(gh.install.has(used!)).toBe(false);
      const scan = await Scan.findOne().lean();
      expect(scan!.status).toBe('passed');
      expect(JSON.stringify(scan)).not.toMatch(/ghs_/);
      expect(vi.mocked(tools.semgrep).mock.calls[0]![0].token).toBeUndefined(); // the scanners never get it
    });

    it('takes a push through the whole pipeline with the app\'s own webhook', async () => {
      const source = await linkOrg();
      await admin.post('/github/repositories', { source, names: ['shop'] }).expect(201);
      const { id } = (await repoOf(admin, 'shop'))!;
      await push(10, 500, 7002).expect(202);
      expect(await Pipeline.countDocuments()).toBe(0); // not turned on
      await dev.post(`/repositories/${id}/webhook`).expect(403);
      expect((await admin.post(`/repositories/${id}/webhook`).expect(201)).body).toEqual({ url: null, secret: null });
      await push(10, 999, 7002).expect(202); // the same number, but another owner
      expect(await Pipeline.countDocuments()).toBe(0);
      await push(10, 500, 7002).expect(202);
      await advancePipelines(); await runScans(); await advancePipelines();
      expect((await admin.get('/pipelines/PL-1').expect(200)).body).toMatchObject({ status: 'approval', trigger: 'push' });
      await admin.post('/pipelines/PL-1/approve', { commit: A }).expect(200);
      expect((await admin.get('/github')).body.organizations[0].lastEventAt).not.toBeNull();
      // The old address does not accept the app's repositories, because they have no secret of their own.
      await request(app).post(url(`/webhooks/github/${id}`)).set({ 'X-Hub-Signature-256': 'sha256=' }).send('{}').expect(401);
    });

    it('stops when it is suspended, removed or unlinked', async () => {
      const source = await linkOrg();
      await admin.post('/github/repositories', { source, names: ['shop'] }).expect(201);
      const { id } = (await repoOf(admin, 'shop'))!;
      await admin.post(`/repositories/${id}/webhook`).expect(201);
      const error = async () => (await admin.get(`/repositories/${id}`)).body.github.error as string | null;
      expect(await error()).toBeNull();
      await appEvent('installation', { action: 'suspend', installation: { id: 7002 } }).expect(202);
      gh.installs[1]!.suspended_at = '2026-01-01';
      expect(await error()).toContain('suspended');
      await push(10, 500, 7002).expect(202);
      expect(await Pipeline.countDocuments()).toBe(0);
      gh.installs[1]!.suspended_at = null;
      await appEvent('installation', { action: 'unsuspend', installation: { id: 7002 } }).expect(202);
      expect(await error()).toBeNull();
      // Installed again: a new number, which an owner has to link again.
      gh.installs[1]!.id = 7003;
      forgetGithub();
      expect(await error()).toContain('installed again');
      expect((await admin.get('/github')).body.organizations[0].status).toBe('removed'); // noticed without an event
      await appEvent('installation', { action: 'unsuspend', installation: { id: 7002 } }).expect(202);
      expect(await error()).toContain('no longer linked');
      await admin.post('/github/organizations', { accountId: 500 }).expect(204);
      expect(await error()).toBeNull();
      await dev.del(`/github/organizations/${source}`).expect(403);
      await admin.del(`/github/organizations/${source}`).expect(204);
      expect(await error()).toContain('no longer linked');
    });

    it('stops when the repository is taken out of the installation', async () => {
      const source = await linkOrg();
      await admin.post('/github/repositories', { source, names: ['shop'] }).expect(201);
      gh.installs[1]!.repos = [11];
      await admin.post('/scans', { url: 'https://github.com/acme-inc/shop', branch: 'main', modules: ['sast'] }).expect(409);
      expect((await admin.get(`/repositories/${(await repoOf(admin, 'shop'))!.id}`)).body.github.error).toContain('may not read');
    });

    it('shows permissions an owner has not accepted, and keeps the last state while GitHub is down', async () => {
      await linkOrg();
      gh.installs[1]!.permissions = { contents: 'read', metadata: 'read', members: 'read' };
      forgetGithub();
      expect((await admin.get('/github')).body.organizations[0].missing).toEqual(['pull_requests']);
      forgetGithub(); gh.down = true;
      expect((await admin.get('/github').expect(200)).body).toMatchObject({ problem: expect.stringContaining('could not be reached'), organizations: [{ status: 'active' }] });
    });
  });

  it('keeps the token out of the command line, the logs and later git steps', async () => {
    const { cloneRepo } = await vi.importActual<typeof tools>('../src/scanners/tools.js');
    const secret = Buffer.from('x-access-token:ghs_top').toString('base64');
    for (const image of ['', 'osec-scanners:1']) {
      const calls: Parameters<typeof runner.run>[] = [];
      vi.mocked(runner.run).mockReset().mockImplementation(async (...a) => { calls.push(a); return { code: 0, log: A }; });
      const ws = { image, toolDir, root: toolDir, repo: path.join(toolDir, 'repo'), temp: toolDir, signal: new AbortController().signal, token: 'ghs_top' };
      await cloneRepo(ws, 'acme-inc', 'shop', 'main', A);
      expect(calls).toHaveLength(4);
      for (const [tool, args, options] of calls) {
        const line = JSON.stringify([args, options.env, image && containerArgs('x', tool, args, options)]);
        expect(line).not.toContain(secret); expect(line).not.toContain('ghs_top');
        expect(Boolean(options.secretEnv)).toBe(Boolean(options.network)); // only the download has it
      }
      const download = calls.find(([, , o]) => o.network)!;
      const slot = image ? 1 : 0;
      expect(download[2].secretEnv).toEqual({ [`GIT_CONFIG_VALUE_${slot}`]: `AUTHORIZATION: basic ${secret}` });
      expect(download[2].env).toMatchObject({ GIT_CONFIG_COUNT: String(slot + 1), [`GIT_CONFIG_KEY_${slot}`]: 'http.https://github.com/.extraheader' });
      if (image) expect(containerArgs('x', 'git', download[1], download[2]).join(' ')).toContain('--env GIT_CONFIG_VALUE_1 osec-scanners:1');
    }
  });

  it('still adds public repositories by link, without anybody\'s token', async () => {
    await connect(dev, 100);
    gh.calls.length = 0;
    await dev.post('/repositories', { url: 'https://github.com/ann/site' }).expect(201);
    expect(gh.calls.every((c) => !c.auth)).toBe(true);
    expect(await repoOf(admin, 'site')).toMatchObject({ source: 'link', shared: true });
    // Its owner can give it the access of their account. It was visible to all and stays so.
    await dev.post('/github/repositories', { source: 'personal', names: ['site'] }).expect(201);
    expect(await repoOf(admin, 'site')).toMatchObject({ source: 'personal', shared: true });
  });
});
