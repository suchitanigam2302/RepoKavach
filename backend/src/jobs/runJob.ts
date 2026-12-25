import { randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import { databaseGone } from '../config/db.js';
import { logger } from '../config/logger.js';
import { Job, Report, Repository, Scan } from '../models/index.js';
import { inOrganization } from '../models/tenant.js';
import { logged, MAX_ATTEMPTS, type JobDoc, type JobType } from '../services/jobs.js';
import { announceScan } from '../services/notify.js';
import { ApiError, isTemporary } from '../utils/errors.js';
import { buildReport, failReport } from './reportJob.js';
import { failScan, Interrupted, runScan } from './scanJob.js';

const LOCK_MS = 30_000;
const BEAT_MS = 2000;

/**
 * finished: nothing is left to do, whatever the result was. retry: this attempt failed, but a later one may work.
 * wait: somebody else has the job, or it was interrupted. That does not count as a failure.
 */
export type Outcome = { state: 'finished' } | { state: 'retry'; error: string } | { state: 'wait' };

interface Handler {
  /** Whether the job and what it works on are from the same workspace and repository. False also if it was deleted. */
  matches(job: JobDoc): Promise<unknown>;
  run(job: JobDoc, o: { toolDir: string; signal: AbortSignal; last: boolean }): Promise<void>;
  /** The result as the user sees it: null = it worked. */
  result(job: JobDoc): Promise<{ status: 'done' | 'failed' | 'cancelled'; error?: string | null }>;
  /** Before another attempt: it waits again. */
  release(job: JobDoc): Promise<unknown>;
  /** There is no other attempt. */
  fail(job: JobDoc, error: string): Promise<unknown>;
  isCancelled(job: JobDoc): Promise<boolean>;
}

const handlers: Record<JobType, Handler> = {
  scan: {
    matches: async (job) => (await Scan.exists({ _id: job.scan, workspace: job.workspace, repository: job.repository })) && Repository.exists({ _id: job.repository, workspace: job.workspace }),
    run: (job, { toolDir, signal, last }) => runScan(job.scan!, toolDir, signal, last),
    result: async (job) => {
      const scan = await Scan.findById(job.scan).select('status error').lean();
      if (!scan || scan.status === 'cancelled') return { status: 'cancelled' };
      return scan.status === 'error' ? { status: 'failed', error: scan.error } : { status: 'done' };
    },
    release: (job) => Scan.updateOne({ _id: job.scan, status: 'running' }, { status: 'queued' }),
    fail: async (job, error) => { if (await failScan(job.scan!, error)) await announceScan(job.scan!); },
    isCancelled: async (job) => { const scan = await Scan.findById(job.scan).select('status').lean(); return !scan || scan.status === 'cancelled'; },
  },
  report: {
    matches: (job) => Report.exists({ _id: job.report, workspace: job.workspace }),
    run: (job) => buildReport(job.report!),
    result: async (job) => {
      const report = await Report.findById(job.report).select('status error').lean();
      return !report ? { status: 'cancelled' } : report.status === 'failed' ? { status: 'failed', error: report.error } : { status: 'done' };
    },
    release: (job) => Report.updateOne({ _id: job.report, status: 'running' }, { status: 'queued' }),
    fail: (job, error) => failReport(job.report!, error),
    isCancelled: async () => false,
  },
};

/** Only one run can hold a job, whatever Redis says. */
async function claim(id: Types.ObjectId | string, runner: string) {
  const now = new Date();
  const before = await Job.findOneAndUpdate(
    { _id: id, $or: [{ status: 'queued' }, { status: 'running', $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] }] },
    { $set: { status: 'running', runner, lockedUntil: new Date(now.getTime() + LOCK_MS), startedAt: now, nextAttemptAt: null }, $inc: { attempts: 1 } },
    { returnDocument: 'before' },
  ).lean();
  return before && { job: { ...before, attempts: before.attempts + 1 } as JobDoc, crashed: before.status === 'running' };
}

/** Runs one attempt of a job and records how it went. `stop` ends it when the worker shuts down. */
export async function runJob(id: Types.ObjectId | string, { toolDir = '', stop }: { toolDir?: string; stop?: AbortSignal } = {}): Promise<Outcome> {
  const runner = randomUUID();
  let claimed: Awaited<ReturnType<typeof claim>>;
  try {
    claimed = await claim(id, runner);
    if (!claimed) {
      const known = await Job.findById(id).select('status').lean();
      return { state: known?.status === 'queued' || known?.status === 'running' ? 'wait' : 'finished' };
    }
  } catch (err) {
    if (databaseGone(err)) return { state: 'wait' };
    throw err;
  }
  const { job, crashed } = claimed;
  if (!job.organization) { // from before organizations existed, and its scan is gone
    await Job.updateOne({ _id: job._id, runner }, { $set: { status: 'cancelled', finishedAt: new Date(), lockedUntil: null } });
    return { state: 'finished' };
  }
  // From here on the worker sees and changes only what belongs to the organization of the job.
  return inOrganization(job.organization, () => attempt(job, crashed, runner, toolDir, stop));
}

async function attempt(job: JobDoc, crashed: boolean, runner: string, toolDir: string, stop?: AbortSignal): Promise<Outcome> {
  const handler = handlers[job.type];
  const log = logger.child({ job: String(job._id), type: job.type, attempt: job.attempts });
  /** Every change names this run, so one that lost the job cannot overwrite what the next one wrote. */
  const update = (set: object, level: 'info' | 'warning' | 'error', message: string, more: object = {}) =>
    Job.updateOne({ _id: job._id, runner, status: 'running' }, { $set: set, ...more, ...logged(level, message) });
  const end = (status: 'done' | 'failed' | 'cancelled', level: 'info' | 'error', message: string, error?: string) =>
    update({ status, finishedAt: new Date(), lockedUntil: null, ...(error && { error: error.slice(0, 1000) }) }, level, message);
  const giveUp = async (error: string): Promise<Outcome> => {
    await handler.fail(job, error);
    await end('failed', 'error', error, error);
    log.warn({ error }, 'Job failed');
    return { state: 'finished' };
  };

  const local = new AbortController();
  const signal = stop ? AbortSignal.any([local.signal, stop]) : local.signal;
  let lost = false;
  const beat = setInterval(async () => {
    try {
      const held = await Job.updateOne({ _id: job._id, runner, status: 'running' }, { $set: { lockedUntil: new Date(Date.now() + LOCK_MS) } });
      if (await handler.isCancelled(job)) local.abort(new Error('Cancelled'));
      else if (!held.matchedCount) { lost = true; local.abort(new Interrupted('Another run has taken over this job')); }
    } catch (err) { if (!databaseGone(err)) log.error({ err }, 'Job heartbeat failed'); }
  }, BEAT_MS);

  try {
    if (crashed) await update({}, 'warning', `Attempt ${job.attempts - 1} ended without a word: its worker crashed or was stopped.`);
    // Only runs that never came to an end get here: a crash of the worker, or of the computer.
    if (job.attempts > MAX_ATTEMPTS) return await giveUp(`It stopped unexpectedly and has used all ${MAX_ATTEMPTS} attempts.`);
    if (!(await handler.matches(job))) {
      await end('cancelled', 'info', 'What it was for has been removed.');
      return { state: 'finished' };
    }
    await update({}, 'info', `Attempt ${job.attempts} of ${MAX_ATTEMPTS} started.`);
    log.info('Job started');
    const last = job.attempts === MAX_ATTEMPTS;
    try {
      signal.throwIfAborted();
      await handler.run(job, { toolDir, signal, last });
    } catch (err) {
      if (databaseGone(err)) return { state: 'wait' }; // nothing can be recorded now. The lock expires
      if (lost) return { state: 'wait' };
      if (signal.reason instanceof Interrupted) {
        await handler.release(job);
        await update({ status: 'queued', lockedUntil: null }, 'warning', 'The worker was stopped. The job starts again.', { $inc: { attempts: -1 } });
        return { state: 'wait' };
      }
      const expected = err instanceof ApiError || isTemporary(err);
      if (!expected) log.error({ err }, 'Unexpected error in a job');
      const message = expected ? (err as Error).message : 'An unexpected error occurred. See the log of the worker.';
      if (last || (expected && !isTemporary(err))) return await giveUp(message);
      await handler.release(job);
      const waitMs = 10_000 * 2 ** (job.attempts - 1); // the same as the backoff in services/jobs.ts
      await update({ status: 'queued', lockedUntil: null, nextAttemptAt: new Date(Date.now() + waitMs) }, 'warning', `Attempt ${job.attempts} failed: ${message} Trying again in ${waitMs / 1000} seconds.`);
      return { state: 'retry', error: message };
    }
    const { status, error } = await handler.result(job);
    if (status === 'failed') await end('failed', 'error', error ?? 'It did not finish.', error ?? 'It did not finish.');
    else await end(status, 'info', status === 'done' ? 'Finished.' : 'Cancelled.');
    log.info({ status }, 'Job ended');
    return { state: 'finished' };
  } catch (err) {
    if (databaseGone(err)) return { state: 'wait' };
    throw err;
  } finally {
    clearInterval(beat);
  }
}
