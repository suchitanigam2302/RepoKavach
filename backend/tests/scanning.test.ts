import { mkdtemp, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { runScan } from '../src/jobs/scanJob.js';
import { Finding, Job, Notification, Scan } from '../src/models/index.js';
import type { RawFinding } from '../src/scanners/normalize.js';
import * as tools from '../src/scanners/tools.js';
import { testOutbox } from '../src/services/mailer.js';
import { useTestDb } from './db.js';
import { runJobs } from './jobs.js';

vi.mock('../src/scanners/tools.js', { spy: true });

const app = createApp({ requestsPerMinute: 10_000 });
const url = (p: string) => `/api/v1${p}`;
const raw = (over: Partial<RawFinding> = {}): RawFinding => ({
  scanner: 'semgrep', ruleId: 'rule', title: 'Issue', description: '', severity: 'medium', file: 'a.js', line: 1, identity: 'x', effort: 'Moderate', suggestedFix: 'fix it', steps: [], ...over,
});
const found = (...findings: RawFinding[]) => async () => ({ findings, log: 'ok' });

// Only github.com is replaced here; everything else is the real code.
const github: Record<string, unknown> = {
  '/repos/acme/shop': { id: 7, name: 'shop', owner: { login: 'acme' }, language: 'JavaScript', default_branch: 'main', private: false, size: 10 },
  '/repos/acme/shop/branches?per_page=100': [{ name: 'dev', protected: false, commit: { sha: 'b'.repeat(40) } }, { name: 'main', protected: true, commit: { sha: 'a'.repeat(40) } }],
  '/repos/acme/shop/commits?per_page=6': [{ sha: 'a'.repeat(40), commit: { message: 'first\nmore', author: { name: 'Ann', date: '2026-01-01T00:00:00Z' } } }],
};
vi.stubGlobal('fetch', async (input: string) => {
  const body = github[input.replace('https://api.github.com', '')];
  return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 });
});

let n = 0;
async function account() {
  const res = await request(app).post(url('/auth/register')).send({ name: 'U', email: `s${++n}@example.com`, password: 'correct horse 1', workspace: 'W' }).expect(201);
  const auth = { Authorization: `Bearer ${res.body.accessToken}` };
  return {
    email: res.body.user.email as string,
    get: (p: string) => request(app).get(url(p)).set(auth), post: (p: string, b: object = {}) => request(app).post(url(p)).set(auth).send(b),
    patch: (p: string, b: object) => request(app).patch(url(p)).set(auth).send(b), put: (p: string, b: object) => request(app).put(url(p)).set(auth).send(b),
    del: (p: string) => request(app).delete(url(p)).set(auth),
  };
}
type Account = Awaited<ReturnType<typeof account>>;

describe('scanning', () => {
  useTestDb();
  let toolDir: string;
  beforeEach(async () => {
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockResolvedValue('c'.repeat(40));
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig', 'trivyImage'] as const) vi.mocked(tools[t]).mockImplementation(found());
  });

  async function scan(user: Account, modules = ['sast', 'secrets', 'sca'], branch = 'main') {
    const { body } = await user.post('/scans', { url: 'https://github.com/acme/shop', branch, modules }).expect(201);
    const doc = await Scan.findById((await Job.findOne().sort({ _id: -1 }))!.scan);
    await runScan(doc!._id, toolDir, new AbortController().signal);
    return (await user.get(`/scans/${body.id}`).expect(200)).body;
  }

  it('gives a clean scan a pass, and deletes the downloaded code', async () => {
    const result = await scan(await account());
    expect(result).toMatchObject({ status: 'passed', score: 100, commit: 'ccccccc', findingCount: 0 });
    expect(result.stages.map((s: { status: string }) => s.status)).toEqual(['success', 'success', 'success', 'success', 'skipped', 'success', 'success', 'success']);
    expect(await readdir(path.join(toolDir, 'work'))).toEqual([]);
  });

  it('never passes when a scanner fails, and leaves known findings open', async () => {
    const user = await account();
    vi.mocked(tools.semgrep).mockImplementation(found(raw()));
    await scan(user);
    vi.mocked(tools.semgrep).mockRejectedValue(new Error('Semgrep stopped with code 2.'));
    const result = await scan(user);
    expect(result).toMatchObject({ status: 'error', score: null, error: 'Semgrep stopped with code 2.' });
    expect((await user.get('/findings?status=open')).body.total).toBe(1);
  });

  it('gives no result when the database goes away, so that the scan can run again', async () => {
    const user = await account();
    const lost = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:27017'), { name: 'MongoNetworkError' });
    vi.mocked(tools.semgrep).mockRejectedValueOnce(lost);
    await expect(scan(user)).rejects.toBe(lost);
    const doc = (await Scan.findOne({}).sort({ _id: -1 }))!;
    expect([doc.status, doc.error ?? null]).toEqual(['running', null]);
    expect(await readdir(path.join(toolDir, 'work'))).toEqual([]);
    vi.mocked(tools.semgrep).mockImplementation(found());
    await runScan(doc._id, toolDir, new AbortController().signal); // what the worker does after the lock expires
    expect((await Scan.findById(doc._id))!.status).toBe('passed');
  });

  it('fails on critical findings, notifies and emails', async () => {
    const user = await account();
    vi.mocked(tools.gitleaks).mockImplementation(found(raw({ scanner: 'gitleaks', severity: 'critical' })));
    const result = await scan(user);
    expect(result).toMatchObject({ status: 'failed', score: 75 });
    expect(result.policyResults.filter((p: { passed: boolean }) => !p.passed).map((p: { policy: string }) => p.policy)).toEqual(['Zero Critical Policy', 'Secrets Detection']);
    expect((await user.get('/notifications')).body.map((x: { kind: string }) => x.kind).sort()).toEqual(['critical-vuln', 'scan-failed']);
    expect(testOutbox.some((m) => m.to === user.email && m.subject.includes('failed'))).toBe(true);
  });

  it('only warns for compliance policies', async () => {
    const user = await account();
    vi.mocked(tools.trivyDependencies).mockImplementation(found(raw({ scanner: 'trivy', cve: 'CVE-1', severity: 'low', publishedAt: new Date('2020-01-01') })));
    expect((await scan(user)).status).toBe('warning');
  });

  it('tracks a finding across scans: same issue once, ignored stays ignored, resolved reopens, gone closes', async () => {
    const user = await account();
    vi.mocked(tools.semgrep).mockImplementation(found(raw({ severity: 'medium' }))); // higher ones need approval, see closures.test.ts
    await scan(user);
    await scan(user);
    const { items, total } = (await user.get('/findings')).body;
    expect(total).toBe(1);

    await user.patch(`/findings/${items[0].id}`, { status: 'ignored' }).expect(400); // needs a reason
    await user.patch(`/findings/${items[0].id}`, { status: 'ignored', reason: 'test fixture' }).expect(200);
    expect(await scan(user)).toMatchObject({ status: 'passed', score: 100 });

    await user.patch(`/findings/${items[0].id}`, { remediation: 'resolved' }).expect(200);
    await scan(user);
    expect((await user.get('/findings')).body.items[0]).toMatchObject({ status: 'open', remediation: { status: 'unresolved' } });

    vi.mocked(tools.semgrep).mockImplementation(found());
    await scan(user, ['secrets']); // semgrep did not run, so nothing is closed
    await scan(user, ['sast'], 'dev'); // a different branch says nothing about main
    expect((await user.get('/findings?status=open')).body.total).toBe(1);
    await scan(user, ['sast']);
    expect((await user.get('/findings?status=resolved')).body.total).toBe(1);
  });

  it('cancels a waiting scan and allows only one at a time', async () => {
    const user = await account();
    const body = { url: 'https://github.com/acme/shop', branch: 'main', modules: ['sast'] };
    const { id } = (await user.post('/scans', body).expect(201)).body;
    await user.post('/scans', body).expect(409);
    await user.post(`/scans/${id}/cancel`).expect(204);
    const doc = await Scan.findOne().sort({ _id: -1 });
    await runScan(doc!._id, toolDir, new AbortController().signal);
    expect((await user.get(`/scans/${id}`)).body.status).toBe('cancelled');
  });

  it('rejects unsafe links and branch names', async () => {
    const user = await account();
    const ok = { url: 'https://github.com/acme/shop', branch: 'main', modules: ['sast'] };
    for (const bad of ['http://github.com/acme/shop', 'https://evil.example/acme/shop', 'https://github.com/acme/..', 'https://github.com/a/b/../../c', '--upload-pack=x']) await user.post('/scans', { ...ok, url: bad }).expect(400);
    for (const bad of ['--upload-pack=x', 'a b', 'a\nb']) await user.post('/scans', { ...ok, branch: bad }).expect(400);
    await user.post('/scans', { ...ok, url: 'https://github.com/acme/missing' }).expect(404);
  });

  it('starts empty, then shows real figures everywhere', async () => {
    const user = await account();
    expect((await user.get('/dashboard')).body).toMatchObject({ score: null, repositories: { total: 0 }, scans: { total: 0 }, trend: [], recentScans: [], alerts: [] });
    vi.mocked(tools.semgrep).mockImplementation(found(raw({ severity: 'high' }), raw({ severity: 'low', identity: 'y' })));
    await scan(user);
    const d = (await user.get('/dashboard')).body;
    expect(d).toMatchObject({ score: 89, repositories: { total: 1, added: 1 }, scans: { total: 1, passedPercent: 100 }, findings: { open: 2 } });
    const repo = (await user.get('/repositories')).body[0];
    expect(repo).toMatchObject({ name: 'shop', score: 89, status: 'passed', openIssues: 2 });
    const details = (await user.get(`/repositories/${repo.id}`)).body;
    expect(details.github.branches.map((b: { name: string }) => b.name)).toEqual(['main', 'dev']);
    expect(details.github.commits[0].message).toBe('first');
    expect((await user.get('/activity')).body.counts).toMatchObject({ scan: 2, repository: 1 });
  });

  it('makes real PDF and CSV reports, safe to open in a spreadsheet', async () => {
    const user = await account();
    vi.mocked(tools.semgrep).mockImplementation(found(raw({ title: '=HYPERLINK("http://evil")' })));
    await scan(user);
    const create = async (format: string) => {
      const { body } = await user.post('/reports', { format }).expect(202);
      expect((await user.get('/reports')).body[0]).toMatchObject({ id: body.id, status: 'queued' });
      await user.get(`/reports/${body.id}/download`).expect(409); // not made yet
      await runJobs();
      return body.id as string;
    };
    const make = async (format: string) => user.get(`/reports/${await create(format)}/download`).buffer().parse((r, cb) => {
      const c: Buffer[] = []; r.on('data', (x: Buffer) => c.push(x)); r.on('end', () => cb(null, Buffer.concat(c)));
    }).expect(200);
    expect((await make('PDF')).body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await make('CSV')).body.toString()).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect((await user.get('/reports')).body).toHaveLength(2);
  });

  it('keeps every kind of data inside its workspace', async () => {
    const a = await account();
    const b = await account();
    vi.mocked(tools.semgrep).mockImplementation(found(raw()));
    const s = await scan(a);
    const repo = (await a.get('/repositories')).body[0].id;
    const finding = (await a.get('/findings')).body.items[0].id;
    const policy = (await a.get('/policies')).body[0].id;
    const report = (await a.post('/reports', { format: 'CSV' })).body.id;
    await runJobs();
    await a.get(`/reports/${report}/download`).expect(200);
    const note = (await a.get('/notifications')).body[0].id;
    await b.get(`/scans/${s.id}`).expect(404);
    await b.get(`/repositories/${repo}`).expect(404);
    await b.del(`/repositories/${repo}`).expect(404);
    await b.patch(`/findings/${finding}`, { status: 'resolved' }).expect(404);
    await b.del(`/policies/${policy}`).expect(404);
    await b.get(`/reports/${report}/download`).expect(404);
    await b.post('/reports', { format: 'CSV', repository: repo }).expect(404);
    await b.del(`/notifications/${note}`);
    expect(await Notification.exists({ _id: note })).not.toBeNull();
    for (const p of ['/repositories', '/notifications', '/reports']) expect((await b.get(p)).body).toEqual([]);
    for (const p of ['/jobs', '/scans', '/findings', '/activity?type=scan', '/activity?type=repository', `/findings?repository=${repo}`]) expect((await b.get(p)).body.total).toBe(0);
  });

  it('removes a repository together with its scans and findings', async () => {
    const user = await account();
    vi.mocked(tools.semgrep).mockImplementation(found(raw()));
    await scan(user);
    const { id } = (await user.get('/repositories')).body[0];
    await user.del(`/repositories/${id}`).expect(204);
    expect(await Finding.countDocuments({ repository: new Types.ObjectId(id) })).toBe(0);
    expect((await user.get('/scans')).body.total).toBe(0);
  });

  it('checks policy rules, and never returns integration secrets', async () => {
    const user = await account();
    await user.post('/policies', { name: 'p', description: 'd', category: 'threshold', config: {} }).expect(400);
    const { id } = (await user.post('/policies', { name: 'p', description: 'd', category: 'threshold', config: { maxHigh: 1 } }).expect(201)).body;
    await user.put(`/policies/${id}`, { name: 'p', description: 'd', category: 'threshold', config: { maxHigh: 9 } }).expect(200);
    await user.put('/integrations/slack', { webhookUrl: 'http://169.254.169.254/' }).expect(400);
    await user.put('/integrations/email', { recipients: 'a@example.com; b@example.com' }).expect(204);
    const list = await user.get('/integrations');
    expect(list.body.find((i: { kind: string }) => i.kind === 'email')).toMatchObject({ connected: true, settings: { recipients: 'a@example.com, b@example.com' } });
    expect(list.text).not.toContain('secrets');
  });
});
