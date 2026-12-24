import { createHmac } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { runScan } from '../src/jobs/scanJob.js';
import { Finding, Job, Membership, Pipeline, Repository, Scan } from '../src/models/index.js';
import type { RawFinding } from '../src/scanners/normalize.js';
import * as tools from '../src/scanners/tools.js';
import { advancePipelines } from '../src/services/pipelines.js';
import { useTestDb } from './db.js';

vi.mock('../src/scanners/tools.js', { spy: true });

const app = createApp({ requestsPerMinute: 10_000 });
const url = (p: string) => `/api/v1${p}`;
const sha = (c: string) => c.repeat(40);
const [A, B, C] = [sha('a'), sha('b'), sha('c')];
const critical: RawFinding = { scanner: 'semgrep', ruleId: 'rule', title: 'Injection', description: '', severity: 'critical', file: 'a.js', line: 1, identity: 'x', effort: 'Moderate', suggestedFix: 'fix it', steps: [] };
const semgrepFinds = (...findings: RawFinding[]) => vi.mocked(tools.semgrep).mockImplementation(async () => ({ findings, log: 'semgrep output' }));

const repoInfo = { id: 7, name: 'shop', owner: { login: 'acme' }, language: 'JavaScript', default_branch: 'main', private: false, size: 10 };
vi.stubGlobal('fetch', async (input: string) => {
  const path = input.replace('https://api.github.com', '');
  const body = path === '/repos/acme/shop' ? repoInfo : path === '/repos/acme/shop/branches/main' ? { commit: { sha: A, commit: { message: 'first', author: { name: 'Ann', date: '' } } } } : null;
  return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 });
});

let n = 0;
async function setup() {
  const res = await request(app).post(url('/auth/register')).send({ name: 'Ada Admin', email: `p${++n}@example.com`, password: 'correct horse 1', workspace: 'W' }).expect(201);
  const auth = { Authorization: `Bearer ${res.body.accessToken}` };
  const user = { id: res.body.user.id as string, get: (p: string) => request(app).get(url(p)).set(auth), post: (p: string, b: object = {}) => request(app).post(url(p)).set(auth).send(b), patch: (p: string, b: object) => request(app).patch(url(p)).set(auth).send(b), put: (p: string, b: object) => request(app).put(url(p)).set(auth).send(b), del: (p: string) => request(app).delete(url(p)).set(auth) };
  const repo = (await user.post('/repositories', { url: 'https://github.com/acme/shop' }).expect(201)).body.id as string;
  const hook = (await user.post(`/repositories/${repo}/webhook`).expect(201)).body as { url: string; secret: string };
  const send = (event: string, payload: object, secret = hook.secret) => {
    const body = JSON.stringify(payload);
    return request(app).post(url(`/webhooks/github/${repo}`)).set({ 'Content-Type': 'application/json', 'X-GitHub-Event': event, 'X-Hub-Signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` }).send(body);
  };
  const push = (commit: string, at: number, branch = 'main') => send('push', { ref: `refs/heads/${branch}`, repository: { id: 7, pushed_at: at }, head_commit: { id: commit, message: 'change', author: { name: 'Ann' } } });
  const pull = (action: string, commit: string, at: number, head = { ref: 'feature', repo: { id: 7 } }) => send('pull_request', { action, number: 5, repository: { id: 7 }, pull_request: { title: 'My change', updated_at: new Date(at * 1000).toISOString(), user: { login: 'ann' }, head: { sha: commit, ...head } } });
  const get = async (id = 'PL-1') => (await user.get(`/pipelines/${id}`).expect(200)).body;
  return { user, repo, hook, send, push, pull, get };
}

describe('CI/CD security workflow', () => {
  useTestDb();
  let toolDir: string;
  beforeEach(async () => {
    await Promise.all([Pipeline.deleteMany({}), Scan.deleteMany({}), Job.deleteMany({})]);
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockReset().mockImplementation(async (_ws, _o, _n, _b, commit) => commit ?? A);
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig', 'trivyImage'] as const) vi.mocked(tools[t]).mockReset().mockResolvedValue({ findings: [], log: `${t} output` });
  });

  /** What the worker loop does: start the scan, run it, read its result. */
  async function work() {
    await advancePipelines();
    for (const s of await Scan.find({ status: 'queued' }).lean()) await runScan(s._id as Types.ObjectId, toolDir, new AbortController().signal);
    await advancePipelines();
  }
  const states = (p: { stages: { status: string }[] }) => p.stages.map((s) => s.status);

  it('takes a push through every stage to production, and records it', async () => {
    const { user, repo, push, get } = await setup();
    await push(A, 100).expect(202, { pipeline: 'PL-1' });
    expect(states(await get())).toEqual(['success', 'pending', 'pending', 'pending', 'pending']);
    await advancePipelines();
    expect(await get()).toMatchObject({ status: 'scanning', scanId: 'SCN-1', trigger: 'push' });
    await work();
    expect(vi.mocked(tools.cloneRepo).mock.calls[0]!.slice(1)).toEqual(['acme', 'shop', 'main', A]);
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig'] as const) expect(tools[t]).toHaveBeenCalledTimes(1);
    expect(states(await get())).toEqual(['success', 'success', 'success', 'waiting', 'pending']);
    expect((await user.get('/notifications')).body.some((x: { title: string; link: string }) => x.title.includes('waiting for approval') && x.link === '/pipeline?run=PL-1')).toBe(true);

    await user.post('/pipelines/PL-1/release', { commit: A }).expect(409); // approval cannot be skipped
    await user.post('/pipelines/PL-1/approve', { commit: B }).expect(409); // not the commit that was scanned
    await user.post('/pipelines/PL-1/approve', { commit: A, note: 'Looks good' }).expect(200);
    await user.post('/pipelines/PL-1/approve', { commit: A }).expect(409);
    await user.post('/pipelines/PL-1/release', { commit: A }).expect(200);
    const p = await get();
    expect(p).toMatchObject({ status: 'released', open: false, approval: { name: 'Ada Admin', note: 'Looks good' } });
    expect(states(p)).toEqual(Array(5).fill('success'));
    expect(p.events.map((e: { actor: string }) => e.actor)).toEqual(['System', 'System', 'System', 'Ada Admin', 'Ada Admin']);
    await user.post('/pipelines/PL-1/release', { commit: A }).expect(409);
    await push(A, 100).expect(202, { pipeline: null }); // delivered twice
    await push(B, 200).expect(202, { pipeline: 'PL-2' });
    expect((await user.get(`/pipelines?repository=${repo}`)).body.total).toBe(2);
  });

  it('blocks on failed policies until a fix is pushed', async () => {
    const { user, push, get } = await setup();
    semgrepFinds(critical);
    await push(A, 100);
    await work();
    let p = await get();
    expect(p.status).toBe('blocked');
    expect(states(p)).toEqual(['success', 'success', 'blocked', 'pending', 'pending']);
    expect(p.stages[2].detail).toContain('Zero Critical Policy: 1 critical (allowed 0)');
    for (const action of ['approve', 'release']) await user.post(`/pipelines/PL-1/${action}`, { commit: A }).expect(409);
    await user.post('/pipelines/PL-1/rescan', { commit: A }).expect(200);
    await work();
    expect((await get()).status).toBe('blocked'); // the problem is still there

    semgrepFinds();
    await push(B, 200).expect(202, { pipeline: 'PL-1' });
    await work();
    p = await get();
    expect(p).toMatchObject({ status: 'blocked', commit: B }); // fixed, but nobody approved the fix: see closures.test.ts
    expect(p.stages[2].detail).toContain('1 without closure evidence');
    expect(p.scans).toHaveLength(3);
  });

  it('blocks when a scanner fails or the scan is cancelled', async () => {
    const { user, push, get } = await setup();
    vi.mocked(tools.gitleaks).mockRejectedValueOnce(new Error('Gitleaks stopped with code 2.'));
    await push(A, 100);
    await work();
    let p = await get();
    expect(states(p)).toEqual(['success', 'blocked', 'pending', 'pending', 'pending']);
    expect(p.stages[1].detail).toContain('Gitleaks stopped with code 2.');
    await user.post('/pipelines/PL-1/approve', { commit: A }).expect(409);
    await user.post('/pipelines/PL-1/rescan', { commit: A }).expect(200);
    await advancePipelines();
    await user.post(`/scans/${(await get()).scanId}/cancel`).expect(204);
    await advancePipelines();
    p = await get();
    expect(p).toMatchObject({ status: 'blocked' });
    expect(p.stages[1].detail).toContain('mandatory');
  });

  it('drops an approval when new code arrives, and ignores late events', async () => {
    const { user, push, get } = await setup();
    await push(A, 100);
    await work();
    await user.post('/pipelines/PL-1/approve', { commit: A }).expect(200);
    await push(B, 200);
    expect(await get()).toMatchObject({ status: 'scanning', commit: B, approval: null });
    await user.post('/pipelines/PL-1/release', { commit: A }).expect(409);
    await user.post('/pipelines/PL-1/release', { commit: B }).expect(409);
    await push(C, 150).expect(202, { pipeline: null });
    expect((await get()).commit).toBe(B);
    // A scan of replaced code is stopped, and its result is never used.
    await advancePipelines();
    const old = (await get()).scanId;
    await push(C, 300);
    expect((await user.get(`/scans/${old}`)).body.status).toBe('cancelled');
    await work();
    expect(await get()).toMatchObject({ status: 'approval', commit: C });
  });

  it('checks policies again on approval and on release', async () => {
    const { user, push, get } = await setup();
    const strict = (await user.get('/policies')).body.find((x: { name: string }) => x.name === 'Secrets Detection').id;
    await user.patch(`/policies/${strict}/enabled`, { enabled: false }).expect(200);
    vi.mocked(tools.gitleaks).mockResolvedValue({ findings: [{ ...critical, scanner: 'gitleaks', severity: 'medium' }], log: '' });
    await push(A, 100);
    await work();
    await user.patch(`/policies/${strict}/enabled`, { enabled: true }).expect(200);
    expect((await user.post('/pipelines/PL-1/approve', { commit: A }).expect(409)).body.error.message).toContain('Secrets Detection');
    expect(states(await get())).toEqual(['success', 'success', 'blocked', 'pending', 'pending']);
    await user.patch(`/policies/${strict}/enabled`, { enabled: false }).expect(200);
    await user.post('/pipelines/PL-1/rescan', { commit: A }).expect(200);
    await work();
    await user.post('/pipelines/PL-1/approve', { commit: A }).expect(200);
    await user.patch(`/policies/${strict}/enabled`, { enabled: true }).expect(200);
    await user.post('/pipelines/PL-1/release', { commit: A }).expect(409);
    const p = await get();
    expect(p).toMatchObject({ status: 'blocked', approval: null });
    expect(p.stages[3]).toMatchObject({ status: 'pending', startedAt: null, finishedAt: null });
  });

  it('handles pull requests, also from forks, with one pipeline per branch', async () => {
    const { push, pull, get, user } = await setup();
    await push(A, 100, 'feature').expect(202, { pipeline: 'PL-1' });
    await pull('opened', A, 101).expect(202, { pipeline: null });
    expect(await get()).toMatchObject({ pullRequest: 5, branch: 'feature' });
    await pull('synchronize', B, 200).expect(202, { pipeline: 'PL-1' });
    await pull('closed', B, 201).expect(202, { pipeline: 'PL-1' });
    expect(await get()).toMatchObject({ status: 'cancelled', open: false });
    await pull('reopened', B, 202).expect(202, { pipeline: 'PL-2' });
    await pull('opened', C, 300, { ref: 'main', repo: { id: 99 } }).expect(202, { pipeline: 'PL-3' });
    expect(await get('PL-3')).toMatchObject({ branch: 'pull/5/head', commit: C });
    await pull('labeled', A, 400).expect(202, { pipeline: null });
    expect((await user.get('/pipelines')).body.total).toBe(3);
  });

  it('opens only one pipeline when events arrive together', async () => {
    const { push, user } = await setup();
    await Promise.all([push(A, 100), push(A, 100), push(B, 100), push(B, 100)]);
    const { items } = (await user.get('/pipelines')).body;
    expect(items.filter((p: { open: boolean }) => p.open)).toHaveLength(1);
  });

  it('accepts only signed events for the right repository', async () => {
    const { user, repo, hook, send, push, get } = await setup();
    const payload = { ref: 'refs/heads/main', repository: { id: 7, pushed_at: 1 }, head_commit: { id: A, message: '', author: { name: '' } } };
    await send('push', payload, 'wrong').expect(401);
    await request(app).post(url(`/webhooks/github/${repo}`)).set('X-GitHub-Event', 'push').send(payload).expect(401);
    await send('push', { ...payload, repository: { id: 8, pushed_at: 1 } }).expect(400);
    await send('push', { ...payload, head_commit: { ...payload.head_commit, id: '--upload-pack=x' } }).expect(400);
    await send('ping', { repository: { id: 7 } }).expect(202, { pipeline: null });
    await send('push', { ...payload, ref: 'refs/tags/v1' }).expect(202, { pipeline: null });
    expect((await user.get('/pipelines')).body.total).toBe(0);
    await send('push', { ...payload, padding: 'x'.repeat(300_000) }).expect(202, { pipeline: 'PL-1' }); // larger than other requests may be
    await push(B, 0).expect(202, { pipeline: null });
    expect((await get()).commit).toBe(A);

    expect(JSON.stringify(await Repository.findById(repo).select('+webhook.secret').lean())).not.toContain(hook.secret);
    expect((await user.get(`/repositories/${repo}`)).text).not.toContain('secret');
    await user.del(`/repositories/${repo}/webhook`).expect(204);
    await push(B, 500).expect(401);
  });

  it('enforces roles and workspaces', async () => {
    const { user, push, get, repo } = await setup();
    const other = await setup();
    await push(A, 100);
    await work();
    await other.user.get('/pipelines/PL-1').expect(404);
    await other.user.post('/pipelines/PL-1/approve', { commit: A }).expect(404);
    await other.user.post('/pipelines', { repository: repo, branch: 'main' }).expect(404);
    await other.user.post(`/repositories/${repo}/webhook`).expect(404);
    await request(app).get(url('/pipelines')).expect(401);

    const role = (r: string) => Membership.updateOne({ user: user.id }, { role: r });
    await role('Developer');
    await user.post('/pipelines/PL-1/approve', { commit: A }).expect(403);
    await user.post('/pipelines/PL-1/reject', { commit: A, reason: 'no thanks' }).expect(403);
    await user.post(`/repositories/${repo}/webhook`).expect(403);
    await role('Viewer');
    for (const action of ['approve', 'reject', 'release', 'rescan']) await user.post(`/pipelines/PL-1/${action}`, { commit: A, reason: 'no thanks' }).expect(403);
    await user.post('/pipelines', { repository: repo, branch: 'main' }).expect(403);
    await role('Admin');
    await user.post('/pipelines/PL-1/reject', { commit: A }).expect(400); // needs a reason
    await user.post('/pipelines/PL-1/reject', { commit: A, reason: 'Wrong branch' }).expect(200);
    expect(await get()).toMatchObject({ status: 'rejected', open: false });
  });

  it('can be started by hand, and is removed with its repository', async () => {
    const { user, repo } = await setup();
    await user.post('/pipelines', { repository: repo, branch: 'missing' }).expect(404);
    expect((await user.post('/pipelines', { repository: repo, branch: 'main' }).expect(201)).body).toMatchObject({ id: 'PL-1', trigger: 'manual', commit: A });
    await user.post('/pipelines', { repository: repo, branch: 'main' }).expect(409);
    await work();
    await user.del(`/repositories/${repo}`).expect(204);
    expect(await Pipeline.countDocuments({ repository: repo })).toBe(0);
  });

  it('does not close findings of the default branch when another branch fixes them', async () => {
    const { push, repo } = await setup();
    semgrepFinds(critical);
    await push(A, 100);
    await work();
    await push(B, 200, 'feature');
    await work();
    semgrepFinds();
    await push(C, 300, 'feature');
    await work();
    expect(await Finding.findOne({ repository: repo }).lean()).toMatchObject({ status: 'open', branch: 'main' });
    expect((await Repository.findById(repo).lean())!.score).toBe(75);
  });
});
