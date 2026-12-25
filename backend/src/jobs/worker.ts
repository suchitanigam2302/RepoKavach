import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DelayedError, Worker } from 'bullmq';
import { isDbReady } from '../config/db.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { connectRedis, queuePrefix } from '../config/redis.js';
import { WorkerState } from '../models/index.js';
import { closeQueues, openQueues } from '../services/jobs.js';
import { runJob } from './runJob.js';
import { Interrupted, removeLeftovers } from './scanJob.js';
import { startSchedule } from './schedule.js';
import { checkScanners } from './workerState.js';

/** Scans need about 2 GB of memory each. For more at the same time, start more workers. */
const CONCURRENCY = { scans: 1, reports: 2 };

/** Runs the jobs of the queues in WORKER_QUEUES, and the schedule. Returns a function that stops it and hands running jobs back. */
export async function startWorker(): Promise<() => Promise<void>> {
  const id = `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const toolDir = env.SCANNER_DIR && path.resolve(env.SCANNER_DIR);
  const hasTools = Boolean(toolDir) && (await access(toolDir).then(() => true, () => false));
  const stop = new AbortController();
  const state = { busy: 0, failing: false };

  if (hasTools) await removeLeftovers(toolDir);
  const queues = env.WORKER_QUEUES.filter((q) => q !== 'scans' || hasTools);
  if (env.WORKER_QUEUES.includes('scans') && !hasTools) logger.warn('SCANNER_DIR is not set or missing. Scans will stay queued.');
  if (!env.REDIS_URL) logger.warn('REDIS_URL is empty. Background jobs will stay queued.');
  openQueues();
  const connection = env.REDIS_URL ? connectRedis() : null;
  const workers = !connection ? [] : queues.map((name) => new Worker(name, async (job, token) => {
    state.busy++;
    try {
      const outcome = await runJob(job.id!, { toolDir, stop: stop.signal });
      if (outcome.state === 'retry') throw new Error(outcome.error); // BullMQ waits and runs it again
      if (outcome.state === 'finished') return;
    } finally { state.busy--; }
    await job.moveToDelayed(Date.now() + 5000, token);
    throw new DelayedError(); // tells BullMQ that it was moved, not that it failed
  }, {
    connection, prefix: queuePrefix, concurrency: CONCURRENCY[name], lockDuration: 30_000, stalledInterval: 15_000, maxStalledCount: 10, // attempts are counted in runJob
    removeOnComplete: { count: 0 }, removeOnFail: { count: 0 },
  }).on('error', (err) => logger.debug({ err }, 'Queue error'))); // connection problems are reported by connectRedis

  const stopSchedule = startSchedule(id, (failed) => { state.failing = failed; });
  let scanners: Awaited<ReturnType<typeof checkScanners>> | undefined;
  let checkedAt = 0;
  const beat = async () => {
    if (!isDbReady()) return;
    if (env.WORKER_QUEUES.includes('scans') && Date.now() - checkedAt > 60_000) { checkedAt = Date.now(); scanners = await checkScanners(); }
    if (stop.signal.aborted) return;
    await WorkerState.updateOne({ _id: id }, { $set: { queues, busy: state.busy, failing: state.failing, scansReady: queues.includes('scans'), seenAt: new Date(), ...(scanners && { scanners }) } }, { upsert: true });
  };
  let beating = Promise.resolve();
  const report = () => { beating = beating.then(beat).catch((err) => logger.warn({ err }, 'Could not record the state of the worker')); };
  report();
  const timer = setInterval(report, 5000);
  logger.info({ queues }, 'Worker ready');

  return async () => {
    clearInterval(timer);
    stop.abort(new Interrupted('The worker is stopping'));
    await Promise.all([...workers.map((w) => w.close()), stopSchedule(), beating]);
    connection?.disconnect();
    await closeQueues();
    if (isDbReady()) await WorkerState.deleteOne({ _id: id }).catch(() => {});
  };
}

