import { access } from 'node:fs/promises';
import path from 'node:path';
import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Job, Membership, Scan, User } from '../models/index.js';
import { sendMail } from '../services/mailer.js';
import { workspaceStats } from '../services/stats.js';
import { runScan } from './scanJob.js';

const LOCK_MS = 60_000;
const MAX_ATTEMPTS = 2;

/** Takes the oldest waiting job, or one whose worker stopped responding. */
async function claimJob() {
  const now = new Date();
  return Job.findOneAndUpdate(
    { $or: [{ status: 'queued' }, { status: 'running', lockedUntil: { $lt: now } }] },
    { $set: { status: 'running', lockedUntil: new Date(now.getTime() + LOCK_MS) }, $inc: { attempts: 1 } },
    { sort: { createdAt: 1 }, returnDocument: 'after' },
  );
}

async function work(job: { _id: Types.ObjectId; scan: Types.ObjectId; attempts: number }, toolDir: string) {
  if (job.attempts > MAX_ATTEMPTS) {
    await Scan.updateOne({ _id: job.scan, status: { $in: ['queued', 'running'] } }, { status: 'error', error: 'The scan was interrupted twice.', finishedAt: new Date() });
    await Job.updateOne({ _id: job._id }, { status: 'failed' });
    return;
  }
  const abort = new AbortController();
  const heartbeat = setInterval(async () => {
    try {
      await Job.updateOne({ _id: job._id }, { lockedUntil: new Date(Date.now() + LOCK_MS) });
      const scan = await Scan.findById(job.scan).select('status').lean();
      if (!scan || scan.status === 'cancelled') abort.abort(new Error('Cancelled'));
    } catch (err) { logger.error({ err }, 'Worker heartbeat failed'); }
  }, 2000);
  try {
    await runScan(job.scan, toolDir, abort.signal);
    await Job.updateOne({ _id: job._id }, { status: 'done' });
  } finally {
    clearInterval(heartbeat);
  }
}

/** Daily (from 09:00 UTC) and weekly (Mondays) summary emails, for people who asked for them. */
export async function sendSummaries(now = new Date()) {
  if (now.getUTCHours() < 9) return;
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const kinds = [
    { pref: 'digest', field: 'lastDigestAt', days: 1, title: 'Daily digest', due: true },
    { pref: 'weekly', field: 'lastWeeklyAt', days: 7, title: 'Weekly posture report', due: now.getUTCDay() === 1 },
  ];
  for (const k of kinds.filter((kind) => kind.due)) {
    for (;;) {
      const path = `preferences.${k.field}`;
      // Marking first means two servers cannot both send it.
      const user = await User.findOneAndUpdate({ [`preferences.notify.${k.pref}`]: true, $or: [{ [path]: null }, { [path]: { $lt: today } }] }, { $set: { [path]: now } });
      if (!user) break;
      const member = await Membership.findOne({ user: user._id });
      if (!member) continue;
      const s = await workspaceStats(member.workspace, k.days);
      await sendMail({ to: user.email, subject: `RepoKavach: ${k.title}`, text: `Security score: ${s.score ?? 'no scans yet'}\nScans in this period: ${s.scans.recent}\nOpen findings: ${s.findings.open} (${s.findings.severities.critical} critical, ${s.findings.severities.high} high)\nResolved in this period: ${s.findings.resolved}\n${env.APP_URL}` });
    }
  }
}

/** Runs scans one at a time in the background. Returns a function that stops it. */
export function startWorker(): () => void {
  let running = true;
  const loop = async () => {
    const toolDir = env.SCANNER_DIR && path.resolve(env.SCANNER_DIR);
    const ready = toolDir && (await access(toolDir).then(() => true, () => false));
    if (!ready) logger.warn('SCANNER_DIR is not set or missing. Scans will stay queued.');
    else logger.info('Scan worker ready');
    let nextSummary = 0;
    while (running) {
      try {
        if (Date.now() > nextSummary) { nextSummary = Date.now() + 10 * 60_000; await sendSummaries(); }
        const job = ready ? await claimJob() : null;
        if (job) { await work(job, toolDir as string); continue; }
      } catch (err) { logger.error({ err }, 'Worker error'); }
      await new Promise((r) => setTimeout(r, 1500));
    }
  };
  void loop();
  return () => { running = false; };
}
