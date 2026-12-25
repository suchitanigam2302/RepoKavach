import { logger } from '../config/logger.js';
import { Repository } from '../models/index.js';
import { modulesFor } from '../models/shared.js';
import { inOrganization } from '../models/tenant.js';
import { ApiError } from '../utils/errors.js';
import { queueScan } from './scans.js';

const DAY = 86_400_000;
type Every = 'daily' | 'weekly';

/** A moment in the coming night (01:00 to 05:00 UTC). It is random, so that not every repository is scanned at the same time. */
export function nextRun(every: Every, now = new Date()) {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(midnight + (every === 'daily' ? 1 : 7) * DAY + 3_600_000 + Math.floor(Math.random() * 4 * 3_600_000));
}

/** Starts the scans that are due. A worker calls this every minute. */
export async function runScheduledScans(now = new Date()) {
  for (const repo of await Repository.find({ 'schedule.nextAt': { $lte: now } }).sort({ 'schedule.nextAt': 1 }).limit(200).lean()) {
    await inOrganization(repo.organization, async () => {
      const at = repo.schedule!.nextAt!;
      // Moving it on first means that two workers cannot both start it.
      const claimed = await Repository.updateOne({ _id: repo._id, 'schedule.nextAt': at }, { $set: { 'schedule.nextAt': nextRun(repo.schedule!.every ?? 'daily', now) } });
      if (!claimed.modifiedCount) return;
      try {
        await queueScan({ workspace: repo.workspace, repository: repo._id, branch: repo.defaultBranch, modules: modulesFor(repo), trigger: 'schedule' });
      } catch (err) {
        // Another scan is running: soon again. Anything else waits for the next night.
        if (err instanceof ApiError && err.status === 409) await Repository.updateOne({ _id: repo._id, schedule: { $exists: true } }, { $set: { 'schedule.nextAt': new Date(now.getTime() + 10 * 60_000) } });
        else logger.warn({ err, repository: String(repo._id) }, 'A scheduled scan could not start');
      }
    });
  }
}
