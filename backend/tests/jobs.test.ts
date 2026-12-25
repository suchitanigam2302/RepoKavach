import { mkdir, mkdtemp, readdir, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { runJob } from '../src/jobs/runJob.js';
import { Interrupted, removeLeftovers } from '../src/jobs/scanJob.js';
import { holdLease } from '../src/jobs/schedule.js';
import { Activity, Job, Notification, Pipeline, Report, Repository, Scan } from '../src/models/index.js';
import { pipelineStages } from '../src/models/pipeline.js';
import * as tools from '../src/scanners/tools.js';
import { advancePipelines } from '../src/services/pipelines.js';
import * as reportFile from '../src/services/reportFile.js';
import { TemporaryError } from '../src/utils/errors.js';
import { useTestDb } from './db.js';

vi.mock('../src/scanners/tools.js', { spy: true });
vi.mock('../src/services/reportFile.js', { spy: true });

const app = createApp({ requestsPerMinute: 10_000 });
const url = (p: string) => `/api/v1${p}`;
vi.stubGlobal('fetch', async (input: string) => {
  if (input.endsWith('/repos/acme/shop')) return new Response(JSON.stringify({ id: 7, name: 'shop', owner: { login: 'acme' }, language: 'JavaScript', default_branch: 'main', private: false, size: 10 }));
  return new Response('{}', { status: 404 });
});

let n = 0;
async function account() {
  const { body } = await request(app).post(url('/auth/register')).send({ name: 'U', email: `j${++n}@example.com`, password: 'correct horse 1', workspace: 'W' }).expect(201);
  const auth = { Authorization: `Bearer ${body.accessToken}` };
  return { get: (p: string) => request(app).get(url(p)).set(auth), post: (p: string, b: object = {}) => request(app).post(url(p)).set(auth).send(b) };
}
const commit = 'c'.repeat(40);
const lost = () => new TemporaryError('The repository could not be downloaded. Connection reset');

describe('background jobs', () => {
  useTestDb();
  let toolDir: string;
  beforeEach(async () => {
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockReset().mockResolvedValue(commit);
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig', 'trivyImage'] as const) vi.mocked(tools[t]).mockReset().mockResolvedValue({ findings: [], log: 'ok' });
  });

  async function queued() {
    const user = await account();
    const { id } = (await user.post('/scans', { url: 'https://github.com/acme/shop', branch: 'main', modules: ['sast'] }).expect(201)).body;
    const job = (await Job.findOne().sort({ _id: -1 }).lean())!;
    const scan = async () => (await user.get(`/scans/${id}`).expect(200)).body;
    return { user, id: job._id, scan, stored: async () => (await Job.findById(job._id).lean())! };
  }
  const run = (id: Types.ObjectId, stop?: AbortSignal) => runJob(id, { toolDir, stop });
  const unlock = (id: Types.ObjectId) => Job.updateOne({ _id: id }, { lockedUntil: new Date(0) });

  it('shows a job from start to end with its log', async () => {
    const { user, id, scan } = await queued();
    expect((await scan()).job).toMatchObject({ status: 'queued', attempts: 0, maxAttempts: 3 });
    expect(await run(id)).toEqual({ state: 'finished' });
    const { job, status } = await scan();
    expect(status).toBe('passed');
    expect(job).toMatchObject({ status: 'done', attempts: 1, error: null });
    expect(job.log.map((l: { message: string }) => l.message)).toEqual(['Added to the queue.', 'Attempt 1 of 3 started.', 'Finished.']);
    const list = await user.get('/jobs').expect(200);
    expect(list.body).toMatchObject({ total: 1, items: [{ title: expect.stringContaining('acme/shop@main'), link: '/scans/SCN-1' }] });
    expect(list.text).not.toContain('runner');
    expect((await user.get('/jobs?status=failed')).body.total).toBe(0);
    expect(await run(id)).toEqual({ state: 'finished' }); // delivered twice
    expect(tools.semgrep).toHaveBeenCalledTimes(1);
  });

  it('tries again after a temporary problem, without a result or a message in between', async () => {
    const { id, scan } = await queued();
    vi.mocked(tools.cloneRepo).mockRejectedValueOnce(lost());
    expect(await run(id)).toMatchObject({ state: 'retry' });
    const between = await scan();
    expect(between).toMatchObject({ status: 'queued', error: null, job: { status: 'queued', attempts: 1 } });
    expect(new Date(between.job.nextAttemptAt).getTime()).toBeGreaterThan(Date.now() + 5000);
    expect(await Notification.countDocuments({ link: `/scans/${between.id}`, workspace: (await Job.findById(id))!.workspace })).toBe(0);
    expect(await run(id)).toEqual({ state: 'finished' });
    expect(await scan()).toMatchObject({ status: 'passed', job: { attempts: 2, nextAttemptAt: null } });
    expect(await readdir(path.join(toolDir, 'work'))).toEqual([]);
  });

  it('ends as an error after the last attempt, and tells people once', async () => {
    const { user, id, scan } = await queued();
    vi.mocked(tools.cloneRepo).mockRejectedValue(lost());
    expect([(await run(id)).state, (await run(id)).state, (await run(id)).state]).toEqual(['retry', 'retry', 'finished']);
    expect(await scan()).toMatchObject({ status: 'error', score: null, error: expect.stringContaining('Connection reset'), job: { status: 'failed', attempts: 3, error: expect.stringContaining('Connection reset') } });
    expect((await user.get('/notifications')).body).toHaveLength(1);
  });

  it('does not repeat what would fail again', async () => {
    const { id, scan } = await queued();
    vi.mocked(tools.semgrep).mockRejectedValue(new Error('Semgrep stopped with code 2.'));
    expect(await run(id)).toEqual({ state: 'finished' });
    expect(await scan()).toMatchObject({ status: 'error', job: { status: 'failed', attempts: 1 } });
  });

  it('gives a job to one worker only, and takes it over when that one is gone', async () => {
    const { id, scan } = await queued();
    let go = () => {};
    vi.mocked(tools.semgrep).mockImplementationOnce(() => new Promise((resolve) => { go = () => resolve({ findings: [], log: 'old' }); }));
    const first = run(id);
    await vi.waitFor(() => expect(tools.semgrep).toHaveBeenCalledTimes(1));
    expect(await run(id)).toEqual({ state: 'wait' });
    await unlock(id); // the first one hangs and its lock has expired
    expect(await run(id)).toEqual({ state: 'finished' });
    const result = await scan();
    await new Promise((r) => setTimeout(r, 2300)); // the first one notices
    go();
    expect(await first).toEqual({ state: 'wait' });
    expect(await scan()).toEqual(result); // it changed nothing
    expect(result.job).toMatchObject({ status: 'done', attempts: 2 });
    expect(result.job.log.map((l: { message: string }) => l.message)).toContain('Attempt 1 ended without a word: its worker crashed or was stopped.');
  });

  it('deletes code that a crashed worker left behind, and nothing newer', async () => {
    const old = path.join(toolDir, 'work', 'scan-old');
    for (const name of ['scan-old', 'scan-new', 'other']) await mkdir(path.join(toolDir, 'work', name, 'repo'), { recursive: true });
    await utimes(old, 1, 1);
    await utimes(path.join(toolDir, 'work', 'other'), 1, 1);
    await removeLeftovers(toolDir);
    expect((await readdir(path.join(toolDir, 'work'))).sort()).toEqual(['other', 'scan-new']);
    await removeLeftovers(path.join(toolDir, 'missing'));
  });

  it('gives up on a job that crashes every worker', async () => {
    const { user, id, scan } = await queued();
    await Scan.updateOne({ _id: (await Job.findById(id))!.scan }, { status: 'running', 'stages.0.status': 'running' });
    await Job.updateOne({ _id: id }, { status: 'running', attempts: 3, lockedUntil: new Date(0) });
    expect(await run(id)).toEqual({ state: 'finished' });
    const result = await scan();
    expect(result).toMatchObject({ status: 'error', error: expect.stringContaining('stopped unexpectedly'), job: { status: 'failed' } });
    expect(result.stages.map((s: { status: string }) => s.status)).not.toContain('running');
    expect((await user.get('/notifications')).body).toHaveLength(1);
    expect(tools.cloneRepo).not.toHaveBeenCalled();
  });

  it('hands a running scan back when the worker shuts down, without counting it', async () => {
    const { id, scan } = await queued();
    const stop = new AbortController();
    vi.mocked(tools.semgrep).mockImplementationOnce((ws) => new Promise((_r, reject) => { ws.signal.addEventListener('abort', () => reject(new Error('Cancelled'))); }));
    const running = run(id, stop.signal);
    await vi.waitFor(() => expect(tools.semgrep).toHaveBeenCalled());
    stop.abort(new Interrupted('stop'));
    expect(await running).toEqual({ state: 'wait' });
    expect(await scan()).toMatchObject({ status: 'queued', error: null, job: { status: 'queued', attempts: 0 } });
    expect(await run(id)).toEqual({ state: 'finished' });
    expect((await scan()).status).toBe('passed');
  });

  it('stops a cancelled scan, running or waiting', async () => {
    const running = await queued();
    vi.mocked(tools.semgrep).mockImplementationOnce((ws) => new Promise((_r, reject) => { ws.signal.addEventListener('abort', () => reject(new Error('Cancelled'))); }));
    const ended = run(running.id);
    await vi.waitFor(() => expect(tools.semgrep).toHaveBeenCalled());
    await running.user.post(`/scans/${(await running.scan()).id}/cancel`).expect(204);
    expect(await ended).toEqual({ state: 'finished' });
    expect(await running.scan()).toMatchObject({ status: 'cancelled', job: { status: 'cancelled' } });

    const waiting = await queued();
    vi.mocked(tools.cloneRepo).mockRejectedValueOnce(lost());
    await run(waiting.id);
    await waiting.user.post(`/scans/${(await waiting.scan()).id}/cancel`).expect(204);
    expect(await run(waiting.id)).toEqual({ state: 'finished' });
    expect(await waiting.scan()).toMatchObject({ status: 'cancelled', job: { status: 'cancelled' } });
  });

  it('keeps the pipeline scanning between two attempts, with the image scan included', async () => {
    const user = await account();
    await user.post('/scans', { url: 'https://github.com/acme/shop', branch: 'main', modules: ['sast'] }).expect(201);
    const first = (await Job.findOne().sort({ _id: -1 }).lean())!;
    await run(first._id);
    await Pipeline.create({ workspace: first.workspace!, repository: first.repository!, number: 1, trigger: 'manual', branch: 'main', commit, eventAt: new Date(), stages: pipelineStages.map((key) => ({ key })) });
    await advancePipelines();
    const job = (await Job.findOne().sort({ _id: -1 }).lean())!;
    const state = async () => { await advancePipelines(); return (await Pipeline.findOne({ workspace: first.workspace }).lean())!.status; };
    vi.mocked(tools.trivyDependencies).mockRejectedValueOnce(new TemporaryError('Docker could not start the scanner.'));
    expect((await run(job._id)).state).toBe('retry');
    expect(await state()).toBe('scanning');
    await run(job._id);
    expect(await state()).toBe('approval');
  });

  it('makes a report again after an error, and records it once', async () => {
    const user = await account();
    const { id } = (await user.post('/reports', { format: 'CSV' }).expect(202)).body;
    const job = (await Job.findOne({ report: new Types.ObjectId(id as string) }).lean())!;
    vi.mocked(reportFile.csvReport).mockImplementationOnce(() => { throw new Error('secret detail'); });
    expect(await run(job._id)).toMatchObject({ state: 'retry' });
    expect((await user.get('/reports')).body[0]).toMatchObject({ status: 'queued' });
    await run(job._id);
    expect((await user.get('/reports')).body[0]).toMatchObject({ status: 'ready' });
    expect((await user.get('/jobs')).text).not.toContain('secret detail');
    expect(await Activity.countDocuments({ workspace: job.workspace!, action: 'generated report' })).toBe(1);
  });

  it('says why a report failed, and never includes a repository that is private by now', async () => {
    const { user, id } = await queued();
    await run(id);
    const repository = (await Repository.findOne({}).sort({ _id: -1 }))!;
    const report = (await user.post('/reports', { format: 'PDF', repository: String(repository._id) }).expect(202)).body.id;
    await Repository.updateOne({ _id: repository._id }, { shared: false });
    await run((await Job.findOne({ report: new Types.ObjectId(report as string) }).lean())!._id);
    expect((await user.get('/reports')).body[0]).toMatchObject({ status: 'failed', error: 'Repository not found.' });
    await user.get(`/reports/${report}/download`).expect(409);
  });

  it('still opens jobs and scans from before the workers', async () => {
    const { user, id, scan } = await queued();
    await Job.collection.updateOne({ _id: id }, { $unset: { log: 1 } });
    expect((await user.get('/jobs').expect(200)).body.items[0].log).toEqual([]);
    expect((await scan()).job.log).toEqual([]);
  });

  it('still opens reports from before the workers', async () => {
    const user = await account();
    const { id } = (await user.post('/reports', { format: 'CSV' })).body;
    await Report.collection.updateOne({ _id: (await Report.findById(id))!._id }, { $unset: { status: 1 }, $set: { file: Buffer.from('old') } });
    expect((await user.get('/reports')).body[0].status).toBe('ready');
    expect((await user.get(`/reports/${id}/download`).expect(200)).text).toBe('old');
  });

  it('lets one worker at a time do the scheduled work', async () => {
    const now = new Date();
    const later = new Date(now.getTime() + 31_000);
    expect((await Promise.all([holdLease('a', now), holdLease('b', now)])).filter(Boolean)).toHaveLength(1);
    const winner = (await holdLease('a', now)) ? 'a' : 'b';
    const other = winner === 'a' ? 'b' : 'a';
    expect(await holdLease(other, now)).toBe(false);
    expect(await holdLease(other, later)).toBe(true); // the first one has crashed
    expect(await holdLease(winner, later)).toBe(false);
  });
});
