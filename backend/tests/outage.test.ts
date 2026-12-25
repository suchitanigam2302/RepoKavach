import { mkdtemp } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { connectWithRetry, databaseGone, disconnectDb } from '../src/config/db.js';
import { startWorker } from '../src/jobs/worker.js';
import { workerStatus } from '../src/jobs/workerState.js';
import { Activity, Policy, WorkerState, User } from '../src/models/index.js';

/** A MongoDB of its own, that these tests really stop and start again. The app reaches it through a small relay, which can also go silent. */
const cache = path.resolve('node_modules/.cache/mongodb');
let mongo: MongoMemoryServer | null = null;
let dbPath: string;
let dbPort: number;
const sockets = new Set<net.Socket>();
let silent = false;
const relay = net.createServer((client) => {
  const server = net.connect(dbPort, '127.0.0.1');
  for (const [from, to] of [[client, server], [server, client]] as const) {
    sockets.add(from);
    from.on('data', (d) => { if (!silent) to.write(d); }).on('error', () => {}).on('close', () => { sockets.delete(from); to.destroy(); });
  }
});
async function start() {
  mongo = await MongoMemoryServer.create({ binary: { version: '8.0.4', downloadDir: cache }, instance: { dbPath, port: dbPort, storageEngine: 'wiredTiger' } });
  dbPort = mongo.instanceInfo!.port; // it takes another one if the old one is not free yet
}
async function stop() { await mongo?.stop({ doCleanup: false }); mongo = null; }

const app = createApp({ requestsPerMinute: 10_000 });
const url = (p: string) => `/api/v1${p}`;
const health = async () => (await request(app).get(url('/health'))).body as { database: boolean; connection: string; since: string; lastOutage: { from: string; to: string } | null };
const until = (connection: string, timeout: number) => expect.poll(async () => (await health()).connection, { timeout, interval: 100 }).toBe(connection);
vi.stubGlobal('fetch', async () => { throw new Error('offline'); }); // GitHub, for the health page

describe('database outage', () => {
  let token: string;
  const get = (p: string) => request(app).get(url(p)).set({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    dbPath = await mkdtemp(path.join(cache, 'data-outage-'));
    const probe = net.createServer().listen(0, '127.0.0.1');
    await new Promise((r) => probe.once('listening', r));
    dbPort = (probe.address() as net.AddressInfo).port;
    await new Promise((r) => probe.close(r));
    await new Promise<void>((r) => { relay.listen(0, '127.0.0.1', r); });
  });
  afterAll(async () => {
    await disconnectDb();
    for (const s of sockets) s.destroy();
    relay.close();
    await mongo?.stop({ doCleanup: true, force: true });
  });

  it('starts without a database, says so, and connects once it is there', async () => {
    const connected = connectWithRetry(`mongodb://127.0.0.1:${(relay.address() as net.AddressInfo).port}/outage`);
    await new Promise((r) => setTimeout(r, 6500)); // one attempt has failed completely
    expect(await health()).toMatchObject({ database: false, connection: 'connecting' });
    await request(app).get(url('/me')).expect(503);
    await start();
    await connected;
    expect((await health()).connection).toBe('connected');
    const { body } = await request(app).post(url('/auth/register')).send({ name: 'Ada', email: 'ada@example.com', password: 'correct horse 1', workspace: 'W' }).expect(201);
    token = body.accessToken;
    await User.updateOne({}, { platformAdmin: true });
    expect((await Policy.collection.indexes()).some((i) => i.unique && i.key.name)).toBe(true); // rules that keep data unique exist
  }, 40_000);

  it('notices a shutdown at once, refuses quickly, and recovers with all data', async () => {
    expect((await get('/platform/health').expect(200)).body.checks[0]).toMatchObject({ key: 'database', status: 'ok' });
    const stopWorker = await startWorker();
    await vi.waitFor(async () => expect((await workerStatus()).status).not.toBe('stopped'), { timeout: 5000 });
    const before = await Activity.countDocuments();
    await stop();
    await until('reconnecting', 3000);

    const started = Date.now();
    for (const p of ['/platform/health', '/me', '/team', '/activity']) {
      const res = await get(p).expect(503);
      expect(res.body.error).toMatchObject({ code: 'unavailable', message: expect.stringContaining('database is not answering') });
      expect(res.headers['retry-after']).toBe('5');
    }
    await request(app).post(url('/auth/login')).send({ email: 'ada@example.com', password: 'correct horse 1' }).expect(503); // not "wrong password"
    await request(app).post(url('/auth/refresh')).expect(503); // not 401, which would sign people out
    await request(app).post(url('/webhooks/github/x')).expect(503);
    expect(Date.now() - started).toBeLessThan(1000);

    const { since } = await health();
    await new Promise((r) => setTimeout(r, 2500));
    expect((await health()).since).toBe(since); // one outage, not a new one per attempt
    await start();
    await until('connected', 10_000);
    expect((await health()).lastOutage!.from).toBe(since);
    await get('/me').expect(200); // still signed in
    expect(await Activity.countDocuments()).toBe(before);
    const { body } = await get('/platform/health').expect(200); // checked again, not the result from before
    expect(body.checks[0]).toMatchObject({ status: 'ok', detail: expect.stringMatching(/Last outage: .* UTC, for \d+ seconds/) });
    const back = Date.now(); // seen again after the outage, not only before it
    await vi.waitFor(async () => { expect((await WorkerState.findOne().lean())!.seenAt.getTime()).toBeGreaterThan(back); expect((await workerStatus()).status).not.toMatch(/stopped|failing/); }, { timeout: 12_000 });
    await stopWorker();
  }, 40_000);

  it('notices a database that stays connected but no longer answers', async () => {
    silent = true;
    await until('reconnecting', 8000);
    await get('/me').expect(503);
    silent = false;
    for (const s of sockets) s.destroy();
    await until('connected', 10_000);
    await get('/me').expect(200);
  }, 30_000);

  it('tells an outage from a mistake in a query or in the settings', async () => {
    const named = (name: string, extra = {}) => Object.assign(new Error('x'), { name, ...extra });
    for (const e of [named('MongoNetworkError'), named('MongooseServerSelectionError'), named('MongoServerError', { code: 11600 }), new Error('Operation `users.findOne()` buffering timed out after 10000ms')]) expect(databaseGone(e)).toBe(true);
    for (const e of [named('MongoServerError', { code: 18 }), named('MongoServerError', { code: 11000 }), named('ValidationError'), new Error('x'), null]) expect(databaseGone(e)).toBe(false);
    expect(mongoose.connection.readyState).toBe(1);
  });
});
