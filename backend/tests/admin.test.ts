import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { startWorker } from '../src/jobs/worker.js';
import { workerStatus } from '../src/jobs/workerState.js';
import { AgentAction, Finding, Integration, Membership, Pipeline, Repository, Scan, User, WorkerState } from '../src/models/index.js';
import { checkTools } from '../src/scanners/tools.js';
import { forgetHealth } from '../src/services/admin.js';
import * as mailer from '../src/services/mailer.js';
import { useTestDb } from './db.js';

vi.mock('../src/services/mailer.js', async (original) => ({ ...(await original<typeof mailer>()), checkMail: vi.fn() }));

const app = createApp({ requestsPerMinute: 10_000 });
const url = (p: string) => `/api/v1${p}`;
const DAY = 86_400_000;
const HOUR = 3_600_000;

let github: () => Response;
let gemini: () => Response;
const calls: string[] = [];
vi.stubGlobal('fetch', async (input: string) => {
  calls.push(input);
  if (input === 'https://api.github.com/rate_limit') return github();
  if (input.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')) return gemini();
  throw new Error(`Unexpected request to ${input}`);
});
const limit = (remaining: number) => new Response(JSON.stringify({ rate: { limit: 60, remaining, reset: Date.UTC(2099, 0, 1, 12, 30) / 1000 } }));

let n = 0;
const get = (token: string, p: string) => request(app).get(url(p)).set({ Authorization: `Bearer ${token}` });
async function setup() {
  const { body } = await request(app).post(url('/auth/register')).send({ name: 'Ada', email: `adm${++n}@example.com`, password: 'correct horse 1', workspace: 'W' }).expect(201);
  const admin = body.accessToken as string;
  const user = new Types.ObjectId(body.user.id as string);
  const { workspace } = (await Membership.findOne({ user }).lean())!;
  await User.updateOne({ _id: user }, { platformAdmin: true }); // for the health checks
  const join = async (name: string, role: string) => {
    const email = `adm${++n}@example.com`;
    await request(app).post(url('/team/invites')).set({ Authorization: `Bearer ${admin}` }).send({ name, email, role }).expect(201);
    const token = /accept-invite#(\S+)/.exec(mailer.testOutbox.filter((m) => m.to === email).at(-1)!.text)![1];
    return (await request(app).post(url('/auth/invite/accept')).send({ token, name, password: 'correct horse 1' }).expect(201)).body.accessToken as string;
  };
  return { admin, user, workspace, join };
}

describe('admin panel', () => {
  useTestDb();
  beforeEach(() => {
    forgetHealth();
    calls.length = 0;
    github = () => limit(58);
    gemini = () => new Response('{}');
    vi.mocked(mailer.checkMail).mockResolvedValue(null);
    Object.assign(env, { SCANNER_DIR: '', SCANNER_IMAGE: '', GEMINI_API_KEY: '' });
  });

  it('is only for admins, and a role change applies at once', async () => {
    const { admin, user, join } = await setup();
    const others = [await join('Dev', 'Developer'), await join('Vic', 'Viewer')];
    for (const p of ['/admin/overview']) {
      await request(app).get(url(p)).expect(401);
      for (const token of others) await get(token, p).expect(403);
      await get(admin, p).expect(200);
    }
    await Membership.updateOne({ user }, { role: 'Viewer' });
    await get(admin, '/admin/overview').expect(403);
  });

  it('rejects unusable periods', async () => {
    const { admin } = await setup();
    for (const days of ['0', '91', 'x']) await get(admin, `/admin/overview?days=${days}`).expect(400);
  });

  it('shows zeros and no average in a new workspace', async () => {
    const { admin } = await setup();
    const { body } = await get(admin, '/admin/overview?days=7').expect(200);
    expect(body.members).toEqual({ total: 1, invited: 0, active: 1, roles: { Admin: 1, Developer: 0, Viewer: 0 }, withoutTwoFactor: ['Ada'] });
    expect(body.scans).toMatchObject({ total: 0, completed: 0, failed: 0, unfinished: 0, active: 0, averageSeconds: null });
    expect(body.scans.perDay).toHaveLength(7);
    expect(body.scans.perDay.at(-1).date).toBe(new Date().toISOString().slice(0, 10));
    expect(body.approvals).toEqual({ pending: { fixes: 0, pipelines: 0 }, overdue: { fixes: 0, pipelines: 0 }, escalated: { fixes: 0, pipelines: 0 } });
    expect(body.records).toMatchObject({ repositories: 0, scans: 0, findings: 0, pipelines: 0, reports: 0 });
  });

  it('counts what is stored in this workspace and nothing from others', async () => {
    const mine = await setup();
    const other = await setup();
    await mine.join('Dev', 'Developer');
    await request(app).post(url('/team/invites')).set({ Authorization: `Bearer ${mine.admin}` }).send({ name: 'New', email: 'new@example.com', role: 'Viewer' }).expect(201);
    await User.updateOne({ _id: mine.user }, { 'twoFactor.enabled': true });
    await Membership.updateOne({ workspace: mine.workspace, role: 'Developer' }, { lastActiveAt: new Date(Date.now() - 8 * DAY) });

    const { workspace } = mine;
    const repo = await Repository.create({ workspace, githubId: 1, owner: 'acme', name: 'shop', defaultBranch: 'main', private: false, webhook: { enabledAt: new Date() } });
    const noon = new Date().setUTCHours(0, 0, 0, 0);
    const startedAt = new Date(noon);
    const scan = (number: number, status: string, days: number, seconds = 0) => ({
      workspace, repository: repo._id, number, branch: 'main', modules: ['sast'], trigger: 'manual', status, createdAt: new Date(noon - days * DAY), startedAt, finishedAt: new Date(startedAt.getTime() + seconds * 1000),
    });
    const scans = await Scan.insertMany([
      scan(1, 'passed', 0, 10), scan(2, 'warning', 0, 20), scan(3, 'failed', 1, 60), scan(4, 'error', 1, 999), scan(5, 'cancelled', 6, 999),
      scan(6, 'queued', 0), scan(7, 'passed', 7, 999), // one day too old for this period
    ]);
    const deadline = (hours: number, escalated = false) => ({ dueAt: new Date(Date.now() + hours * HOUR), lastAt: new Date(), escalatedAt: escalated ? new Date() : null });
    const closure = (d: object) => ({ kind: 'fixed', description: 'x', submittedBy: mine.user, submittedByName: 'Ada', submittedAt: new Date(), deadline: d });
    await Finding.insertMany([deadline(5), deadline(-5, true)].map((d, i) => ({
      workspace, repository: repo._id, fingerprint: `f${i}`, scanner: 'semgrep', ruleId: 'r', title: 't', severity: 'high', file: 'a', branch: 'main', firstScan: scans[0]!._id, lastScan: scans[0]!._id,
      remediation: { status: 'pending-approval', closure: closure(d) },
    })));
    const pipeline = (number: number, status: string, over: object = {}) => ({ workspace, repository: repo._id, number, trigger: 'push', branch: `b${number}`, commit: 'a'.repeat(40), eventAt: new Date(), status, ...over });
    await Pipeline.insertMany([
      pipeline(1, 'approval', { deadline: deadline(-1) }), pipeline(2, 'blocked'),
      pipeline(3, 'released', { open: false, stages: [{ key: 'production', status: 'success', finishedAt: new Date() }] }),
      pipeline(4, 'released', { open: false, stages: [{ key: 'production', status: 'success', finishedAt: new Date(Date.now() - 30 * DAY) }] }),
    ]);
    await AgentAction.insertMany(['done', 'done', 'failed'].map((status, i) => ({ workspace, user: mine.user, userName: 'Ada', conversation: new Types.ObjectId(), callId: `c${i}`, tool: 't', status })));
    await Integration.create({ workspace, kind: 'slack', connected: true });

    const { body } = await get(mine.admin, '/admin/overview?days=7').expect(200);
    expect(body.members).toEqual({ total: 2, invited: 1, active: 1, roles: { Admin: 1, Developer: 1, Viewer: 0 }, withoutTwoFactor: ['Dev'] });
    expect(body.scans).toMatchObject({ total: 6, completed: 2, failed: 1, unfinished: 2, active: 1, averageSeconds: 30 });
    expect(body.scans.perDay.at(-1)).toMatchObject({ completed: 2, failed: 0, unfinished: 0 });
    expect(body.scans.perDay.at(-2)).toMatchObject({ completed: 0, failed: 1, unfinished: 1 });
    expect(body.scans.perDay[0]).toMatchObject({ completed: 0, failed: 0, unfinished: 1 });
    expect(body.pipelines).toEqual({ open: 2, scanning: 0, blocked: 1, approval: 1, production: 0, released: 1 });
    expect(body.approvals).toEqual({ pending: { fixes: 2, pipelines: 1 }, overdue: { fixes: 1, pipelines: 1 }, escalated: { fixes: 1, pipelines: 0 } });
    expect(body.agent).toEqual({ total: 3, done: 2, failed: 1, declined: 0 });
    expect(body.automation).toEqual({ repositories: 1, integrations: 1, apiKeys: 0 });
    expect(body.records).toMatchObject({ repositories: 1, scans: 7, findings: 2, pipelines: 4, reports: 0 });
    expect(JSON.stringify(body)).not.toContain('@');
    expect((await get(mine.admin, '/platform/health').expect(200)).body.queue).toMatchObject({ queued: 1, running: 0, oldestAt: new Date(noon).toISOString() });

    const theirs = await get(other.admin, '/admin/overview?days=7').expect(200);
    expect(theirs.body.records).toMatchObject({ repositories: 0, scans: 0, findings: 0, pipelines: 0 });
    expect(theirs.body.scans.total + theirs.body.pipelines.open + theirs.body.agent.total + theirs.body.approvals.pending.fixes).toBe(0);
    expect((await get(other.admin, '/platform/health').expect(200)).body.queue).toMatchObject({ queued: 1, running: 0 }); // one figure for the whole server
  });

  const health = async (token: string) => {
    forgetHealth();
    const { body, text } = await get(token, '/platform/health').expect(200);
    return { status: body.status, text, of: (key: string) => body.checks.find((c: { key: string }) => c.key === key) };
  };

  it('reports each service as it is', async () => {
    const { admin } = await setup();
    let h = await health(admin);
    expect(h.status).toBe('down'); // the worker is not started in tests
    expect(['database', 'queue', 'worker', 'scanners', 'email', 'github', 'gemini'].map((k) => h.of(k).status)).toEqual(['ok', 'down', 'down', 'down', 'off', 'ok', 'off']);
    expect(h.of('github').detail).toBe('58 of 60 requests left until 12:30 UTC.');

    github = () => limit(2);
    vi.mocked(mailer.checkMail).mockResolvedValue(true);
    env.GEMINI_API_KEY = 'secret-key';
    h = await health(admin);
    expect([h.of('github').status, h.of('gemini').status, h.of('email').status]).toEqual(['warning', 'ok', 'ok']);

    github = () => { throw new Error('offline'); };
    gemini = () => new Response('{"error":{"message":"secret-key is wrong"}}', { status: 403 });
    await WorkerState.create({ _id: 'secret-host:1', seenAt: new Date(), scansReady: true, busy: 1, scanners: { status: 'down', detail: 'Docker is not running, so scans cannot start.' } });
    vi.mocked(mailer.checkMail).mockResolvedValue(false);
    h = await health(admin);
    expect([h.of('github').status, h.of('gemini').status, h.of('scanners').status, h.of('email').status]).toEqual(['down', 'warning', 'down', 'down']);
    expect(h.text).not.toContain('secret-key');
    expect(h.of('worker')).toMatchObject({ status: 'ok', detail: 'At work. 1 process, 1 job running.' });
    expect(h.text).not.toContain('secret-host');
    await WorkerState.deleteMany({});
  });

  it('checks other services once for requests that come together', async () => {
    const { admin } = await setup();
    await Promise.all([1, 2, 3].map(() => get(admin, '/platform/health').expect(200)));
    await get(admin, '/platform/health').expect(200);
    expect(calls).toHaveLength(1);
  });

  it('names scanners that are not installed', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'osec-tools-'));
    expect(await checkTools(dir, '')).toContain('rules');
    await mkdir(path.join(dir, 'rules'));
    await writeFile(path.join(dir, 'rules', 'default.yaml'), '');
    await mkdir(path.join(dir, 'gitleaks'));
    await writeFile(path.join(dir, 'gitleaks', process.platform === 'win32' ? 'gitleaks.exe' : 'gitleaks'), '');
    expect(await checkTools(dir, '')).toBe('Not installed: Semgrep, Bandit, Trivy.');
  });

  it('knows whether the worker runs', async () => {
    expect((await workerStatus()).status).toBe('stopped');
    env.SCANNER_DIR = os.tmpdir();
    await Scan.updateMany({}, { status: 'cancelled' });
    const stop = await startWorker();
    await vi.waitFor(async () => expect(await workerStatus()).toMatchObject({ status: 'idle', workers: 1, scanners: { status: 'down' } }), { timeout: 5000 });
    expect((await workerStatus(Date.now() + 61_000)).status).toBe('stopped'); // it crashed
    await stop();
    expect((await workerStatus()).status).toBe('stopped');
  });
});
