import { isDbReady } from '../config/db.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Lease, Membership, Organization, User, Workspace } from '../models/index.js';
import { isActive } from '../models/shared.js';
import { inOrganization } from '../models/tenant.js';
import { isDuplicate } from '../services/accounts.js';
import { remindClosures } from '../services/closures.js';
import { purgeOrganizations } from '../services/deletion.js';
import { dispatchWaiting } from '../services/jobs.js';
import { sendMail } from '../services/mailer.js';
import { advancePipelines, remindPipelines } from '../services/pipelines.js';
import { runScheduledScans } from '../services/scanSchedule.js';
import { refreshInBackground } from '../services/threats.js';
import { workspaceStats } from '../services/stats.js';
import { hiddenFrom } from '../services/visibility.js';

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
      const parts: string[] = [];
      for (const m of await Membership.find({ user: user._id, ...isActive }).sort({ _id: 1 }).lean()) {
        const text = await inOrganization(m.organization, async () => {
          const [s, place, company] = await Promise.all([
            workspaceStats({ workspace: m.workspace, hidden: await hiddenFrom(m.workspace, user._id) }, k.days), Workspace.findById(m.workspace).lean(), Organization.findById(m.organization).lean(),
          ]);
          return `${company?.name} · ${place?.name}\nSecurity score: ${s.score ?? 'no scans yet'}\nScans in this period: ${s.scans.recent}\nOpen findings: ${s.findings.open} (${s.findings.severities.critical} critical, ${s.findings.severities.high} high)\nResolved in this period: ${s.findings.resolved}`;
        });
        parts.push(text);
      }
      if (parts.length) await sendMail({ to: user.email, subject: `RepoKavach: ${k.title}`, text: `${parts.join('\n\n')}\n${env.APP_URL}` });
    }
  }
}

const LEASE_MS = 30_000;
/** True for one worker at a time. If it stops, another one takes over when the lease ends. */
export async function holdLease(holder: string, now = new Date()) {
  try {
    const mine = await Lease.updateOne({ _id: 'schedule', $or: [{ holder }, { until: { $lt: now } }] }, { $set: { holder, until: new Date(now.getTime() + LEASE_MS) } }, { upsert: true });
    return mine.matchedCount + mine.upsertedCount > 0;
  } catch (err) {
    if (isDuplicate(err)) return false; // somebody else holds it
    throw err;
  }
}

/** Work that no request starts: pipelines, reminders, summaries, and jobs that Redis does not know. It does not wait for running scans. */
export function startSchedule(holder: string, onResult: (failed: boolean) => void) {
  const tasks = [
    { every: 0, next: 0, run: () => advancePipelines() },
    { every: 5_000, next: 0, run: () => dispatchWaiting() },
    { every: 60_000, next: 0, run: async () => { await remindClosures(); await remindPipelines(); } },
    { every: 60_000, next: 0, run: () => runScheduledScans() },
    { every: 60_000, next: 0, run: () => purgeOrganizations() },
    { every: 5 * 60_000, next: 0, run: async () => refreshInBackground() },
    { every: 10 * 60_000, next: 0, run: () => sendSummaries() },
  ];
  let running = true;
  let wake = () => {};
  const loop = async () => {
    while (running) {
      if (isDbReady()) {
        try {
          if (await holdLease(holder)) {
            for (const task of tasks.filter((t) => Date.now() >= t.next)) { task.next = Date.now() + task.every; await task.run(); }
          }
          onResult(false);
        } catch (err) { onResult(true); logger.error({ err }, 'Scheduled work failed'); }
      }
      if (running) await new Promise<void>((r) => { const timer = setTimeout(r, 1500); wake = () => { clearTimeout(timer); r(); }; });
    }
    if (isDbReady()) await Lease.deleteOne({ _id: 'schedule', holder }).catch(() => {});
  };
  const ended = loop();
  return () => { running = false; wake(); return ended; };
}
