import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { startWorker } from '../src/jobs/worker.js';
import { Job, WorkerState } from '../src/models/index.js';
import * as tools from '../src/scanners/tools.js';
import { closeQueues, openQueues, pingRedis } from '../src/services/jobs.js';
import { TemporaryError } from '../src/utils/errors.js';
import { useTestDb } from './db.js';

vi.mock('../src/scanners/tools.js', { spy: true });

/** Needs a real Redis, such as the one from `docker compose up -d redis`. Database 15 keeps it apart from the app's own jobs. */
const REDIS = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/15';
const probe = new Redis(REDIS, { lazyConnect: true, retryStrategy: () => null, connectTimeout: 2000 }).on('error', () => {});
const reachable = await probe.connect().then(() => true, () => false);
if (!reachable) console.warn(`Skipping queue.test.ts: no Redis at ${REDIS}`);

const app = createApp({ requestsPerMinute: 10_000 });
const url = (p: string) => `/api/v1${p}`;
vi.stubGlobal('fetch', async (input: string) => {
  const name = /\/repos\/acme\/(\w+)$/.exec(input)?.[1];
  return name ? new Response(JSON.stringify({ id: name.length, name, owner: { login: 'acme' }, language: null, default_branch: 'main', private: false, size: 10 })) : new Response('{}', { status: 404 });
});

describe.skipIf(!reachable)('queue with a real Redis', () => {
  useTestDb();
  let auth: { Authorization: string };
  let stop: (() => Promise<void>) | null = null;
  const get = (p: string) => request(app).get(url(p)).set(auth);
  const post = (p: string, b: object) => request(app).post(url(p)).set(auth).send(b);
  const scan = async (name: string) => (await post('/scans', { url: `https://github.com/acme/${name}`, branch: 'main', modules: ['sast'] }).expect(201)).body.id as string;
  const until = (id: string, status: string, timeout = 5000) => vi.waitFor(async () => expect((await get(`/scans/${id}`)).body.status).toBe(status), { timeout, interval: 100 });

  beforeAll(async () => {
    Object.assign(env, { REDIS_URL: REDIS, SCANNER_DIR: await mkdtemp(path.join(os.tmpdir(), 'osec-queue-')) });
    openQueues();
    expect(await pingRedis()).toBe(true);
    const { body } = await request(app).post(url('/auth/register')).send({ name: 'U', email: 'q@example.com', password: 'correct horse 1', workspace: 'W' }).expect(201);
    auth = { Authorization: `Bearer ${body.accessToken}` };
  });
  beforeEach(() => {
    vi.mocked(tools.checkTools).mockResolvedValue(null);
    vi.mocked(tools.cloneRepo).mockReset().mockResolvedValue('c'.repeat(40));
    for (const t of ['semgrep', 'bandit'] as const) vi.mocked(tools[t]).mockReset().mockResolvedValue({ findings: [], log: 'ok' });
  });
  afterEach(async () => { await stop?.(); stop = null; });
  afterAll(async () => { await closeQueues(); probe.disconnect(); });

  it('makes a report while a scan is running, and the API answers meanwhile', async () => {
    let go = () => {};
    vi.mocked(tools.semgrep).mockImplementation(() => new Promise((resolve) => { go = () => resolve({ findings: [], log: '' }); }));
    stop = await startWorker();
    const id = await scan('a');
    await until(id, 'running');
    const report = (await post('/reports', { format: 'PDF' }).expect(202)).body.id;
    await vi.waitFor(() => get(`/reports/${report}/download`).expect(200), { timeout: 5000 });
    expect((await get(`/scans/${id}`)).body.status).toBe('running');
    await vi.waitFor(async () => expect((await WorkerState.findOne().lean())?.busy).toBe(1), { timeout: 7000 });
    go();
    await until(id, 'passed');
  }, 20_000);

  it('waits and tries again by itself', async () => {
    vi.mocked(tools.cloneRepo).mockRejectedValueOnce(new TemporaryError('The repository could not be downloaded.'));
    stop = await startWorker();
    const id = await scan('bb');
    await vi.waitFor(async () => expect((await get(`/scans/${id}`)).body.job).toMatchObject({ attempts: 1, status: 'queued' }), { timeout: 5000 });
    await until(id, 'passed', 15_000);
    await vi.waitFor(async () => expect((await get(`/scans/${id}`)).body.job).toMatchObject({ attempts: 2, status: 'done' })); // just after the scan itself
  }, 30_000);

  it('passes a scan on when a worker stops', async () => {
    vi.mocked(tools.semgrep).mockImplementationOnce((ws) => new Promise((_r, reject) => { ws.signal.addEventListener('abort', () => reject(new Error('Cancelled'))); }));
    const first = await startWorker();
    const id = await scan('ccc');
    await vi.waitFor(() => expect(tools.semgrep).toHaveBeenCalled(), { timeout: 5000 });
    await first();
    expect((await get(`/scans/${id}`)).body).toMatchObject({ status: 'queued', job: { attempts: 0 } });
    stop = await startWorker();
    await until(id, 'passed', 12_000);
  }, 30_000);

  it('loses no job when Redis is gone or loses its data', async () => {
    await closeQueues();
    env.REDIS_URL = 'redis://127.0.0.1:1';
    const started = Date.now();
    const id = await scan('dddd');
    expect(Date.now() - started).toBeLessThan(2000); // the person does not wait for Redis
    expect(await pingRedis()).toBe(false);
    await closeQueues();
    env.REDIS_URL = REDIS;
    await Job.collection.updateMany({ status: 'queued' }, { $set: { updatedAt: new Date(0) } }); // some time later
    stop = await startWorker();
    await until(id, 'passed', 10_000);
  }, 30_000);
});
