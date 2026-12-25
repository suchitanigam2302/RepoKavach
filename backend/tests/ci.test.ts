import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Activity, ApiKey, Finding, Job, Notification, Repository, Scan } from '../src/models/index.js';
import type { RawFinding } from '../src/scanners/normalize.js';
import * as tools from '../src/scanners/tools.js';
import { nextRun, runScheduledScans } from '../src/services/scanSchedule.js';
import { clients, type Client } from './client.js';
import { useTestDb } from './db.js';
import { runJobs } from './jobs.js';

vi.mock('../src/scanners/tools.js', { spy: true });

const app = createApp({ requestsPerMinute: 10_000 });
const { register, invite } = clients(app);
const raw = (over: Partial<RawFinding> = {}): RawFinding => ({
  scanner: 'semgrep', ruleId: 'rule', title: 'Issue', description: '', severity: 'high', file: 'src/a b.js', line: 3, identity: 'x', effort: 'Moderate', suggestedFix: 'fix it', steps: [], ...over,
});
const found = (...findings: RawFinding[]) => async () => ({ findings, log: 'ok' });
const info = { id: 7, name: 'shop', owner: { login: 'acme' }, language: 'JavaScript', default_branch: 'main', private: false, size: 10 };
vi.stubGlobal('fetch', async (input: string) => new Response(JSON.stringify(info), { status: String(input).endsWith('/repos/acme/shop') ? 200 : 404 }));
const [first, second] = ['a'.repeat(40), 'b'.repeat(40)];

describe('build servers', () => {
  useTestDb();
  let toolDir: string;
  beforeEach(async () => {
    for (const model of Object.values(mongoose.models)) await model.collection.deleteMany({}); // every test counts from zero
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockImplementation(async (_ws, _owner, _name, _branch, commit) => commit ?? 'c'.repeat(40));
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig', 'trivyImage'] as const) vi.mocked(tools[t]).mockImplementation(found());
  });
  const keyFor = async (admin: Client, days: number | null = 90) => (await admin.post('/api-keys', { name: 'GitHub Actions', days }).expect(201)).body as { id: string; key: string };
  const build = (key: string) => {
    const auth = { Authorization: `Bearer ${key}` };
    return {
      start: (branch = 'main', commit = first, repository = 'acme/shop') => request(app).post('/api/v1/ci/scans').set(auth).type('form').send({ repository, branch, commit }),
      get: (p: string, accept = 'application/json') => request(app).get(`/api/v1/ci/scans/${p}`).set({ ...auth, Accept: accept }),
    };
  };

  it('shows a key once, stores only its hash, and lets only admins manage keys', async () => {
    const admin = await register();
    const created = await keyFor(admin);
    expect(created.key).toMatch(/^rk_[\w-]{43}$/);
    const listed = await admin.get('/api-keys').expect(200);
    expect(listed.body).toHaveLength(1);
    expect(listed.text).not.toContain(created.key);
    expect(JSON.stringify(await ApiKey.find().lean())).not.toContain(created.key);
    const developer = await invite(admin);
    for (const res of [developer.get('/api-keys'), developer.post('/api-keys', { name: 'x', days: null }), developer.del(`/api-keys/${created.id}`)]) await res.expect(403);
    await (await register()).del(`/api-keys/${created.id}`).expect(404);
    await admin.del(`/api-keys/${created.id}`).expect(204);
    await build(created.key).start().expect(401);
  });

  it('accepts a key only for /ci, and refuses expired ones and sessions', async () => {
    const admin = await register();
    const { id, key } = await keyFor(admin);
    for (const p of ['/scans', '/findings', '/api-keys', '/me']) await request(app).get(`/api/v1${p}`).set('Authorization', `Bearer ${key}`).expect(401);
    await request(app).get('/api/v1/ci/scans/SCN-1').set('Authorization', `Bearer ${admin.token}`).expect(401);
    await ApiKey.updateOne({ _id: id }, { expiresAt: new Date(Date.now() - 1000) });
    await build(key).start().expect(401);
  });

  it('scans the commit of a build with every scanner, once', async () => {
    const admin = await register();
    const ci = build((await keyFor(admin)).key);
    const { body } = await ci.start().expect(201);
    expect(body).toMatchObject({ finished: false, passed: null });
    expect((await ci.start().expect(201)).body.id).toBe(body.id); // the same commit again
    await ci.start('main', second).expect(409);
    const scan = (await Scan.findOne().lean())!;
    expect([scan.trigger, scan.commit, scan.modules]).toEqual(['ci', first, ['sast', 'sca', 'secrets', 'iac']]);
    await runJobs(toolDir);
    expect((await ci.get(body.id).expect(200)).body).toMatchObject({ finished: true, passed: true, score: 100 });
    expect(await Activity.countDocuments({ action: /build server/ })).toBe(2);
    await ci.start('main', 'nothex').expect(400);
    await ci.start('main', first, 'acme/../x').expect(400);
    await ci.start('main', first, 'acme/other').expect(404);
  });

  it('blocks a change only for what it adds, if the build asks for that', async () => {
    const admin = await register();
    const ci = build((await keyFor(admin)).key);
    const old = [1, 2, 3, 4].map((n) => raw({ file: `old${n}.js`, identity: String(n) }));
    vi.mocked(tools.semgrep).mockImplementation(found(...old));
    const main = (await ci.start()).body.id;
    await runJobs(toolDir);
    expect((await ci.get(`${main}?gate=policies`)).body).toMatchObject({ passed: false, newFindings: 4 });

    const same = (await ci.start('feature', second)).body.id;
    await runJobs(toolDir);
    expect((await ci.get(`${same}?gate=new`)).body).toMatchObject({ passed: true, newFindings: 0, compared: true });
    expect((await ci.get(`${same}?gate=policies`)).body.passed).toBe(false); // the policies still count everything

    vi.mocked(tools.semgrep).mockImplementation(found(...old, raw({ file: 'new.js', title: 'Bad\nstate=passed' }), raw({ file: 'minor.js', severity: 'low' })));
    const worse = (await ci.start('feature', 'd'.repeat(40))).body.id;
    await runJobs(toolDir);
    expect((await ci.get(`${worse}?gate=new`)).body).toMatchObject({ passed: false, newFindings: 1, findings: [{ file: 'new.js' }] });
    const text = (await ci.get(`${worse}?gate=new`, 'text/plain').expect(200)).text;
    expect(text.split('\n').filter((l) => l.startsWith('state='))).toEqual(['state=failed']); // a title cannot add a line
    await ci.get(`${worse}?gate=other`).expect(400);
  });

  it('never passes a build whose scan gave no result', async () => {
    const ci = build((await keyFor(await register())).key);
    vi.mocked(tools.semgrep).mockRejectedValue(new Error('Semgrep stopped with code 2.'));
    const { id } = (await ci.start()).body;
    await runJobs(toolDir);
    expect((await ci.get(id)).body).toMatchObject({ finished: true, passed: null, error: 'Semgrep stopped with code 2.' });
    expect((await ci.get(id, 'text/plain')).text).toContain('state=error');
  });

  it('shows a key nothing of other workspaces or of unshared repositories', async () => {
    const admin = await register();
    const { id } = (await build((await keyFor(admin)).key).start()).body;
    const other = await register();
    await build((await keyFor(other)).key).get(id).expect(404);
    await other.get(`/scans/${id}/sarif`).expect(404);
    await Repository.updateOne({}, { shared: false, githubUser: admin.id });
    await build((await keyFor(admin)).key).get(id).expect(404);
    await build((await keyFor(admin)).key).get(`${id}/sarif`).expect(404);
  });

  it('writes SARIF without ignored findings', async () => {
    const admin = await register();
    const ci = build((await keyFor(admin)).key);
    vi.mocked(tools.semgrep).mockImplementation(found(raw(), raw({ file: 'b.js', severity: 'critical' }), raw({ file: 'c.js', ruleId: 'other', severity: 'low' })));
    const { id } = (await ci.start()).body;
    await runJobs(toolDir);
    await Finding.updateOne({ file: 'c.js' }, { status: 'ignored' });
    const sarif = JSON.parse((await admin.get(`/scans/${id}/sarif`).buffer(true).parse((res, done) => { let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => done(null, s)); }).expect(200)).body);
    const [run] = sarif.runs;
    expect(run.tool.driver.rules).toMatchObject([{ id: 'semgrep/rule', properties: { 'security-severity': '9.5' } }]);
    expect(run.results.map((r: { level: string; locations: { physicalLocation: object }[] }) => [r.level, r.locations[0]!.physicalLocation])).toEqual([
      ['error', { artifactLocation: { uri: 'b.js' }, region: { startLine: 3 } }], ['error', { artifactLocation: { uri: 'src/a%20b.js' }, region: { startLine: 3 } }],
    ]);
  });

  it('tells people about automatic scans only when something serious is new in the main code', async () => {
    const admin = await register();
    const ci = build((await keyFor(admin)).key);
    vi.mocked(tools.semgrep).mockImplementation(found(raw()));
    await ci.start('feature');
    await runJobs(toolDir);
    expect(await Notification.countDocuments()).toBe(0);
    await ci.start('main', second);
    await runJobs(toolDir);
    expect(await Notification.countDocuments()).toBe(0); // the finding was known already
    vi.mocked(tools.semgrep).mockImplementation(found(raw(), raw({ file: 'n.js' })));
    await ci.start('main', 'd'.repeat(40));
    await runJobs(toolDir);
    expect(await Notification.countDocuments()).toBe(1);
  });

  it('starts scheduled scans once, on the default branch, and tries again soon if a scan is running', async () => {
    const admin = await register();
    await build((await keyFor(admin)).key).start();
    const repo = (await Repository.findOne().lean())!;
    const viewer = await invite(admin, { role: 'Viewer' });
    await viewer.put(`/repositories/${repo._id}/schedule`, { every: 'daily' }).expect(403);
    await (await register()).put(`/repositories/${repo._id}/schedule`, { every: 'daily' }).expect(404);
    const { schedule } = (await admin.put(`/repositories/${repo._id}/schedule`, { every: 'weekly' }).expect(200)).body;
    expect(new Date(schedule.nextAt).getTime()).toBeGreaterThan(Date.now());
    await runScheduledScans();
    expect(await Scan.countDocuments()).toBe(1); // not due

    const due = new Date(schedule.nextAt);
    await runScheduledScans(due);
    expect(await Scan.countDocuments()).toBe(1); // the scan of the build is still waiting
    expect((await Repository.findOne().lean())!.schedule!.nextAt!.getTime() - due.getTime()).toBe(600_000);
    await runJobs(toolDir);
    const later = new Date(due.getTime() + 600_000);
    await Promise.all([runScheduledScans(later), runScheduledScans(later)]);
    expect(await Scan.countDocuments({ trigger: 'schedule', branch: 'main' })).toBe(1);
    expect((await Repository.findOne().lean())!.schedule!.nextAt!.getTime() - due.getTime()).toBeGreaterThan(6 * 86_400_000 - 5 * 3_600_000);
    expect((await admin.get('/repositories')).body[0].schedule.every).toBe('weekly');
    await admin.put(`/repositories/${repo._id}/schedule`, { every: 'off' }).expect(200);
    expect((await admin.get('/repositories')).body[0].schedule).toBeNull();
    for (let i = 0; i < 50; i++) expect(nextRun('daily').getUTCHours()).toSatisfy((h: number) => h >= 1 && h < 5);
  });

  it('runs the real script of a build: passes, fails, and stops without a result', async () => {
    const admin = await register();
    const { key } = await keyFor(admin);
    const server = app.listen(0);
    const file = path.join(toolDir, 'client.sh');
    const sarif = path.join(toolDir, 'out.sarif');
    const script = (await request(app).get('/api/v1/ci/client.sh').expect(200)).text;
    await writeFile(file, script.replace('sleep 10', 'sleep 0.2').replace('sleep 15', 'sleep 0.2'));
    const run = (env: Record<string, string>) => new Promise<{ code: number; out: string }>((resolve) => {
      execFile(process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash', [file.replaceAll('\\', '/')], {
        cwd: toolDir, env: { PATH: process.env.PATH, REPOKAVACH_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, REPOKAVACH_API_KEY: key, GITHUB_REPOSITORY: 'acme/shop', GITHUB_REF_NAME: 'main', GITHUB_SHA: first, ...env },
      }, (err, stdout, stderr) => resolve({ code: err ? Number(err.code) : 0, out: stdout + stderr }));
    });
    const worker = setInterval(() => void runJobs(toolDir).catch(() => {}), 300);
    try {
      const good = await run({ REPOKAVACH_SARIF: sarif.replaceAll('\\', '/') });
      expect(good).toMatchObject({ code: 0, out: expect.stringContaining('passed') });
      expect(good.out).not.toContain(key);
      expect(JSON.parse(await readFile(sarif, 'utf8')).version).toBe('2.1.0');
      vi.mocked(tools.gitleaks).mockImplementation(found(raw({ scanner: 'gitleaks', severity: 'critical', title: 'Key in $(touch hacked)' })));
      const bad = await run({ GITHUB_SHA: second });
      expect(bad).toMatchObject({ code: 1, out: expect.stringContaining('critical: Key in $(touch hacked)') });
      expect((await run({ REPOKAVACH_API_KEY: 'rk_wrong' })).code).toBe(2);
      vi.mocked(tools.semgrep).mockRejectedValue(new Error('broken'));
      expect((await run({ GITHUB_SHA: 'd'.repeat(40) })).code).toBe(2);
    } finally { clearInterval(worker); server.close(); }
    expect(await Job.countDocuments({ status: 'queued' })).toBe(0);
  }, 60_000);
});
