import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Finding, Membership, Notification, Repository, Scan, User } from '../models/index.js';
import { isActive } from '../models/shared.js';
import { logActivity } from './activity.js';
import { alertIntegrations } from './integrations.js';
import { sendMail } from './mailer.js';
import { isUnshared, logName } from './visibility.js';

/** Tells the workspace how a scan ended: activity log, in-app, email and connected tools. */
export async function announceScan(scanId: Types.ObjectId) {
  const scan = await Scan.findById(scanId).lean();
  const repository = scan && (await Repository.findById(scan.repository).lean());
  if (!scan || !repository || scan.status === 'cancelled') return;
  const id = `SCN-${scan.number}`;
  const link = `/scans/${id}`;
  const name = `${repository.owner}/${repository.name}`;
  const unshared = isUnshared(repository);
  const { critical = 0, high = 0 } = scan.severityCounts ?? {};
  const [newCritical, newHigh] = await Promise.all((['critical', 'high'] as const).map((severity) => Finding.countDocuments({ firstScan: scanId, severity, status: 'open' })));
  const newAttacked = await Finding.countDocuments({ firstScan: scanId, status: 'open', 'threat.exploited': true });

  const bad = scan.status === 'failed' || scan.status === 'error';
  const outcome = {
    title: scan.status === 'error' ? 'Scan could not finish' : scan.status === 'failed' ? 'Scan failed policy checks' : 'Scan completed',
    message: scan.status === 'error' ? `${id} on ${name}: ${scan.error}`.slice(0, 1000) : `${id} on ${name}: score ${scan.score}, ${critical} critical and ${high} high findings.`,
  };
  await logActivity(scan.workspace, null, { type: 'scan', action: scan.status === 'error' ? 'could not finish scan' : `finished scan (${scan.status})`, target: `${id} · ${logName(repository, scan.branch)}` });
  if (newCritical) await logActivity(scan.workspace, null, { type: 'vulnerability', action: `detected ${newCritical} new critical findings in`, target: logName(repository) });

  // Build servers show the result themselves, and a schedule repeats what everyone knows. People only hear about what is new in the main code.
  const automatic = scan.trigger === 'ci' || scan.trigger === 'schedule';
  if (automatic && !(scan.trigger === 'schedule' && scan.status === 'error') && !(newCritical! + newHigh! + newAttacked > 0 && scan.branch === repository.defaultBranch)) return;

  const members = await Membership.find({ workspace: scan.workspace, ...isActive, ...(unshared && { user: repository.githubUser }) }).lean();
  const users = await User.find({ _id: { $in: members.map((m) => m.user) } }).lean();
  await Notification.insertMany(users.flatMap((u) => [
    { workspace: scan.workspace, user: u._id, kind: bad ? 'scan-failed' as const : 'scan-completed' as const, ...outcome, link },
    ...(newCritical ? [{ workspace: scan.workspace, user: u._id, kind: 'critical-vuln' as const, title: 'New critical vulnerabilities', message: `${newCritical} new critical findings in ${name}.`, link }] : []),
  ]));

  const text = `${outcome.message}${newCritical ? `\n${newCritical} critical findings are new.` : ''}${newAttacked ? `\n${newAttacked} new vulnerabilities are known to be exploited. Fix them first.` : ''}\n${env.APP_URL}${link}`;
  await Promise.all(users
    .filter((u) => (bad && u.preferences?.notify?.pipeline) || (newCritical && u.preferences?.notify?.critical))
    .map((u) => sendMail({ to: u.email, subject: `RepoKavach: ${outcome.title} (${repository.name})`, text })));
  if (!unshared) await alertIntegrations(scan.workspace, { scanId, title: outcome.title, text, important: bad || newCritical! + newAttacked > 0 })
    .catch((err) => logger.error({ err }, 'Could not alert integrations'));
}
