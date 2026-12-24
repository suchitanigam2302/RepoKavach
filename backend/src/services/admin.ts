import path from 'node:path';
import mongoose, { type Types } from 'mongoose';
import { dbStatus } from '../config/db.js';
import { env } from '../config/env.js';
import { workerStatus, type WorkerStatus } from '../jobs/worker.js';
import { Activity, AgentAction, Finding, Integration, Invite, Membership, Pipeline, Report, Repository, Scan } from '../models/index.js';
import { roles } from '../models/shared.js';
import { checkTools } from '../scanners/tools.js';
import { approvalStates, inState } from './approvals.js';
import { checkGemini } from './gemini.js';
import { fetchLimit } from './github.js';
import { checkApp, isAppReady } from './githubApp.js';
import { checkMail } from './mailer.js';

const DAY = 86_400_000;
const tally = (values: string[]) => values.reduce<Record<string, number>>((n, v) => ({ ...n, [v]: (n[v] ?? 0) + 1 }), {});

/** How the workspace is used and run. Security results are in workspaceStats. */
export async function adminOverview(workspace: Types.ObjectId, days: number) {
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const since = new Date(today - (days - 1) * DAY); // whole days in UTC, today included
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const [memberships, invited, scans, pipelines, released, actions, waiting, automatic, integrations, repositories, allScans, findings, allPipelines, reports, activities] = await Promise.all([
    Membership.find({ workspace }).populate<{ user: { name: string; twoFactor?: { enabled: boolean } } | null }>('user', 'name twoFactor.enabled').lean(),
    Invite.countDocuments({ workspace, expiresAt: { $gt: now } }),
    Scan.find({ workspace, createdAt: { $gte: since } }).select('status createdAt startedAt finishedAt').lean(),
    Pipeline.find({ workspace, open: true }).select('status').lean(),
    Pipeline.countDocuments({ workspace, status: 'released', stages: { $elemMatch: { key: 'production', finishedAt: { $gte: since } } } }),
    AgentAction.find({ workspace, createdAt: { $gte: since } }).select('status').lean(),
    Promise.all(approvalStates.map(async (state) => {
      const [fixes, changes] = await Promise.all([
        Finding.countDocuments({ workspace, 'remediation.status': 'pending-approval', ...inState('remediation.closure.deadline', state, now) }),
        Pipeline.countDocuments({ workspace, status: 'approval', ...inState('deadline', state, now) }),
      ]);
      return [state, { fixes, pipelines: changes }] as const;
    })),
    Repository.countDocuments({ workspace, 'webhook.enabledAt': { $ne: null } }),
    Integration.countDocuments({ workspace, connected: true }),
    Repository.countDocuments({ workspace }),
    Scan.countDocuments({ workspace }),
    Finding.countDocuments({ workspace }),
    Pipeline.countDocuments({ workspace }),
    Report.countDocuments({ workspace }),
    Activity.countDocuments({ workspace }),
  ]);

  const members = memberships.filter((m) => m.user);
  const byRole = tally(members.map((m) => m.role));
  const perDay = Array.from({ length: days }, (_, i) => ({ date: new Date(since.getTime() + i * DAY).toISOString().slice(0, 10), completed: 0, failed: 0, unfinished: 0 }));
  const totals = { completed: 0, failed: 0, unfinished: 0, active: 0 };
  const seconds: number[] = [];
  for (const s of scans) {
    if (s.status === 'queued' || s.status === 'running') { totals.active++; continue; }
    const outcome = s.status === 'failed' ? 'failed' : s.status === 'error' || s.status === 'cancelled' ? 'unfinished' : 'completed';
    totals[outcome]++;
    const day = perDay[Math.floor((s.createdAt.getTime() - since.getTime()) / DAY)];
    if (day) day[outcome]++;
    if (outcome !== 'unfinished' && s.startedAt && s.finishedAt) seconds.push((s.finishedAt.getTime() - s.startedAt.getTime()) / 1000);
  }
  const open = tally(pipelines.map((p) => p.status));
  const agent = tally(actions.map((a) => a.status));
  return {
    members: {
      total: members.length, invited,
      active: members.filter((m) => m.lastActiveAt && m.lastActiveAt >= weekAgo).length,
      roles: Object.fromEntries(roles.map((r) => [r, byRole[r] ?? 0])),
      withoutTwoFactor: members.filter((m) => !m.user!.twoFactor?.enabled).map((m) => m.user!.name).sort(),
    },
    scans: { ...totals, total: scans.length, averageSeconds: seconds.length ? Math.round(seconds.reduce((a, b) => a + b, 0) / seconds.length) : null, perDay },
    pipelines: { open: pipelines.length, scanning: open.scanning ?? 0, blocked: open.blocked ?? 0, approval: open.approval ?? 0, production: open.production ?? 0, released },
    approvals: Object.fromEntries(waiting),
    agent: { total: actions.length, done: agent.done ?? 0, failed: agent.failed ?? 0, declined: agent.declined ?? 0 },
    automation: { repositories: automatic, integrations },
    records: { repositories, scans: allScans, findings, pipelines: allPipelines, reports, activity: activities },
  };
}

export type HealthStatus = 'ok' | 'warning' | 'down' | 'off';
interface Check { key: string; name: string; status: HealthStatus; detail: string }
const check = (key: string, name: string, status: HealthStatus, detail: string): Check => ({ key, name, status, detail });

async function database() {
  const start = performance.now();
  try {
    await mongoose.connection.db!.admin().ping({ timeoutMS: 5000 });
    const { lastOutage: last } = dbStatus();
    const outage = last ? ` Last outage: ${last.from.toISOString().slice(0, 16).replace('T', ' ')} UTC, for ${Math.max(1, Math.round((last.to.getTime() - last.from.getTime()) / 1000))} seconds.` : '';
    const ms = Math.max(1, Math.round(performance.now() - start));
    return check('database', 'MongoDB', ms > 500 ? 'warning' : 'ok', `Answered in ${ms} ms.${outage}`);
  } catch { return check('database', 'MongoDB', 'down', 'The database did not answer.'); }
}

const workerChecks: Record<WorkerStatus, [HealthStatus, string]> = {
  stopped: ['down', 'The worker has stopped, so scans and reminders do not run. Restart the server.'],
  'no-scanners': ['down', 'SCANNER_DIR is not set or was missing when the server started. Scans stay queued.'],
  failing: ['warning', 'The last run ended with an error. See the server log.'],
  busy: ['ok', 'Running a scan.'],
  idle: ['ok', 'Ready for the next scan.'],
};

async function scanners() {
  if (!env.SCANNER_DIR) return check('scanners', 'Scanners', 'off', 'This server is not set up to run scans.');
  const problem = await checkTools(path.resolve(env.SCANNER_DIR), env.SCANNER_IMAGE);
  if (problem) return check('scanners', 'Scanners', 'down', problem);
  return check('scanners', 'Scanners', 'ok', env.SCANNER_IMAGE ? 'Docker is running and the scanner image is installed.' : 'Installed on this server. They run without a container, so scan only repositories you trust.');
}

async function email() {
  const works = await checkMail();
  if (works === null) return check('email', 'Email', 'off', 'No mail server is set up. Emails are written to the server log.');
  return works ? check('email', 'Email', 'ok', 'The mail server accepts connections.') : check('email', 'Email', 'down', 'The mail server did not answer or refused the sign-in.');
}

async function github() {
  try {
    const { limit, remaining, resetAt } = await fetchLimit();
    if (isAppReady() && !(await checkApp())) return check('github', 'GitHub', 'warning', 'GitHub does not accept the GitHub App settings of this server, so connected accounts and organizations do not work.');
    return check('github', 'GitHub', remaining < limit * 0.1 ? 'warning' : 'ok', `${remaining} of ${limit} requests left until ${resetAt.toISOString().slice(11, 16)} UTC.`);
  } catch (err) { return check('github', 'GitHub', 'down', (err as Error).message); }
}

async function gemini() {
  if (!env.GEMINI_API_KEY) return check('gemini', 'Gemini', 'off', 'No API key is set, so the AI agent is off.');
  const problem = await checkGemini();
  return problem ? check('gemini', 'Gemini', 'warning', problem) : check('gemini', 'Gemini', 'ok', `The key and the model ${env.GEMINI_MODEL} work.`);
}

/** The checks contact other services, so everyone who asks within this time gets the same result. */
const FRESH_MS = 15_000;
let latest: { at: number; result: Promise<{ checkedAt: Date; checks: Check[] }> } | null = null;
export const forgetHealth = () => { latest = null; }; // for tests

async function runChecks() {
  const [db, tools, ...rest] = await Promise.all([database(), scanners(), email(), github(), gemini()]);
  return { checkedAt: new Date(), checks: [db, check('worker', 'Scan worker', ...workerChecks[workerStatus()]), tools, ...rest] };
}

/** The state of this server, the same for every workspace, and the waiting scans of this one. */
export async function platformHealth(workspace: Types.ObjectId) {
  const restored = dbStatus().lastOutage?.to.getTime() ?? 0; // a result from before the outage says nothing any more
  if (!latest || Date.now() - latest.at > FRESH_MS || latest.at < restored) latest = { at: Date.now(), result: runChecks() };
  const [{ checkedAt, checks }, queued, running, oldest] = await Promise.all([
    latest.result,
    Scan.countDocuments({ workspace, status: 'queued' }),
    Scan.countDocuments({ workspace, status: 'running' }),
    Scan.findOne({ workspace, status: 'queued' }).sort({ createdAt: 1 }).select('createdAt').lean(),
  ]);
  const status = checks.some((c) => c.status === 'down') ? 'down' : checks.some((c) => c.status === 'warning') ? 'warning' : 'ok';
  return {
    status, checkedAt, checks,
    queue: { queued, running, oldestAt: oldest?.createdAt ?? null },
    server: { startedAt: new Date(Date.now() - process.uptime() * 1000), memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024) },
  };
}
