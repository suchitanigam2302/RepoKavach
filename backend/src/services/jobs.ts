import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { InferSchemaType, Types } from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { connectRedis, queuePrefix } from '../config/redis.js';
import { Job, Report, Repository, Scan } from '../models/index.js';
import { visible, type Viewer } from './visibility.js';

/**
 * The queue between the API and the worker processes. MongoDB is the record of every job. BullMQ gets only its id: it wakes a worker,
 * waits before another attempt and notices workers that died. `dispatchWaiting` hands over whatever Redis does not know.
 */
export type JobDoc = InferSchemaType<typeof Job.schema> & { _id: Types.ObjectId };
export type JobType = JobDoc['type'];
export const queueNames = { scan: 'scans', report: 'reports' } as const;
export const MAX_ATTEMPTS = 3;

/** The number of tries is counted in MongoDB. Finished jobs leave Redis at once, so an id can be handed over again. */
const options = { attempts: MAX_ATTEMPTS, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: true, removeOnFail: true };

let connection: Redis | null = null;
const queues = new Map<JobType, Queue>();

/** Opens the connection before the first job needs it. */
export function openQueues() {
  if (!env.REDIS_URL || connection) return;
  connection = connectRedis();
  for (const [type, name] of Object.entries(queueNames) as [JobType, string][]) {
    queues.set(type, new Queue(name, { connection, prefix: queuePrefix }).on('error', () => {})); // reported by connectRedis
  }
}

export async function closeQueues() {
  await Promise.all([...queues.values()].map((q) => q.close().catch(() => {})));
  queues.clear();
  connection?.disconnect();
  connection = null;
}

/** Without this check, commands would wait inside the client until Redis is back. */
async function isReady() {
  openQueues();
  for (let i = 0; i < 10 && connection && connection.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 100)); // it may have been opened just now
  return connection?.status === 'ready';
}

/** null = not set up. */
export async function pingRedis(): Promise<boolean | null> {
  if (!env.REDIS_URL) return null;
  if (!(await isReady())) return false;
  const timeout = new Promise<false>((resolve) => { setTimeout(() => resolve(false), 3000).unref(); });
  return Promise.race([connection!.ping().then(() => true, () => false), timeout]);
}

/** The more jobs an organization already has waiting, the later its next one runs. So one that adds a hundred scans at once does not hold up the others. */
async function priorityOf(job: Pick<JobDoc, '_id' | 'type' | 'organization'>) {
  if (!job.organization) return 1;
  return Math.min(1 + (await Job.countDocuments({ organization: job.organization, type: job.type, status: { $in: ['queued', 'running'] }, _id: { $lt: job._id } })), 100_000);
}

async function dispatch(jobs: Pick<JobDoc, '_id' | 'type' | 'organization'>[]) {
  if (!jobs.length || !(await isReady())) return;
  for (const type of Object.keys(queueNames) as JobType[]) {
    const mine: { name: string; data: object; opts: object }[] = [];
    for (const j of jobs.filter((job) => job.type === type)) mine.push({ name: type, data: {}, opts: { ...options, jobId: String(j._id), priority: await priorityOf(j) } });
    // An id that Redis already has is left alone, so this can be repeated.
    if (mine.length) await queues.get(type)!.addBulk(mine);
  }
}

/** Never fails or waits because of Redis: the job is stored, and a worker finds it later. */
export async function enqueue(job: { type: 'scan'; scan: Types.ObjectId; workspace: Types.ObjectId; repository: Types.ObjectId } | { type: 'report'; report: Types.ObjectId; workspace: Types.ObjectId; repository?: Types.ObjectId }) {
  const created = await Job.create({ ...job, log: [entry('info', 'Added to the queue.')] });
  void dispatch([created]).catch((err) => logger.warn({ err, job: String(created._id) }, 'Could not hand a job to Redis. A worker will find it.'));
}

/** Jobs that Redis may not know: added while it was gone, or lost with its data. The workers call this all the time. */
export async function dispatchWaiting(now = new Date()) {
  const settled = new Date(now.getTime() - 10_000);
  await dispatch(await Job.find({ $or: [{ status: 'queued', updatedAt: { $lt: settled } }, { status: 'running', lockedUntil: { $lt: now } }] }).sort({ createdAt: 1 }).limit(500).select('type organization').lean());
}

type Level = JobDoc['log'][number]['level'];
export const entry = (level: Level, message: string) => ({ at: new Date(), level, message: message.slice(0, 1000) });
/** An update that also adds a line to the job's log. */
export const logged = (level: Level, message: string) => ({ $push: { log: { $each: [entry(level, message)], $slice: -100 } } });

/** Jobs from before the workers have no log. */
export function presentJob(job: JobDoc) {
  return {
    id: String(job._id), type: job.type, status: job.status, attempts: job.attempts, maxAttempts: MAX_ATTEMPTS, error: job.error ?? null,
    createdAt: job.createdAt, startedAt: job.startedAt ?? null, finishedAt: job.finishedAt ?? null, nextAttemptAt: job.nextAttemptAt ?? null,
    log: (job.log ?? []).map((l) => ({ at: l.at, level: l.level, message: l.message })),
  };
}

/** The jobs of a workspace, newest first. */
export async function listJobs(viewer: Viewer, f: { page: number; limit: number; status?: JobDoc['status']; type?: JobType }) {
  const where = { ...visible(viewer), ...(f.status && { status: f.status }), ...(f.type && { type: f.type }) };
  const [jobs, total] = await Promise.all([Job.find(where).sort({ createdAt: -1 }).skip((f.page - 1) * f.limit).limit(f.limit).lean(), Job.countDocuments(where)]);
  const ids = <T>(list: (T | null | undefined)[]) => list.filter((v): v is T => v != null);
  const [scans, reports, repositories] = await Promise.all([
    Scan.find({ _id: { $in: ids(jobs.map((j) => j.scan)) } }).select('number branch').lean(),
    Report.find({ _id: { $in: ids(jobs.map((j) => j.report)) } }).select('name format').lean(),
    Repository.find({ _id: { $in: ids(jobs.map((j) => j.repository)) } }).select('owner name').lean(),
  ]);
  const of = <T extends { _id: Types.ObjectId }>(list: T[], id?: Types.ObjectId | null) => list.find((x) => id && x._id.equals(id));
  return {
    total,
    items: jobs.map((j) => {
      const [scan, report, repository] = [of(scans, j.scan), of(reports, j.report), of(repositories, j.repository)];
      return {
        ...presentJob(j),
        title: scan ? `SCN-${scan.number} · ${repository ? `${repository.owner}/${repository.name}` : 'removed repository'}@${scan.branch}` : report ? `${report.name} (${report.format})` : 'Removed',
        link: scan ? `/scans/SCN-${scan.number}` : report ? '/reports' : null,
      };
    }),
  };
}
