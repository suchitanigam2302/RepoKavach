import type { InferSchemaType, QueryFilter, Types } from 'mongoose';
import { logger } from '../config/logger.js';
import { Finding, Membership, Notification, Pipeline, Policy, Repository, Scan, Workspace } from '../models/index.js';
import { pipelineStages } from '../models/pipeline.js';
import { isActive, mandatorySeverities, modulesFor } from '../models/shared.js';
import { inOrganization } from '../models/tenant.js';
import { ApiError, conflict, notFound } from '../utils/errors.js';
import { isDuplicate } from './accounts.js';
import { logActivity } from './activity.js';
import { afterStep, managersOf, newDeadline, nextStep, presentDeadline, sendReminder, settingsOf } from './approvals.js';
import { evaluatePolicy } from './policies.js';
import { isPlanLimit } from './plans.js';
import { cancelScan, finished, queueScan } from './scans.js';
import { visible, type Viewer } from './visibility.js';

export type PipelineDoc = InferSchemaType<typeof Pipeline.schema> & { _id: Types.ObjectId };
type StageKey = (typeof pipelineStages)[number];
type StageValues = Partial<PipelineDoc['stages'][number]>;
type RepoDoc = { _id: Types.ObjectId; workspace: Types.ObjectId; owner: string; name: string };
export interface Change {
  trigger: PipelineDoc['trigger']; branch: string; commit: string; message: string; author: string; at: Date; pullRequest?: number; actor?: string;
}

export const pipelineId = (p: { number: number }) => `PL-${p.number}`;
const short = (commit: string) => commit.slice(0, 7);

/** The update that changes one stage and leaves the others alone. */
const stage = (key: StageKey, values: StageValues) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [`stages.${pipelineStages.indexOf(key)}.${k}`, v]));

const firstStages = (c: { commit: string; author: string }) => {
  const now = new Date();
  return pipelineStages.map((key) => key === 'development'
    ? { key, status: 'success' as const, startedAt: now, finishedAt: now, detail: `Commit ${short(c.commit)}${c.author && ` by ${c.author}`} received.` }
    : { key, status: 'pending' as const, detail: '' });
};

/** The only way a pipeline changes. The filter names the state it must be in, so two requests can never both succeed. */
const move = (filter: QueryFilter<PipelineDoc>, set: object, message: string, actor = 'System') =>
  Pipeline.findOneAndUpdate(filter, { $set: set, $push: { events: { $each: [{ at: new Date(), actor, message: message.slice(0, 2000) }], $slice: -200 } } }, { returnDocument: 'after' }).lean();

/** Starts a pipeline for a new commit, or moves the branch's open one back to scanning. Null: nothing new. */
export async function recordChange(repository: RepoDoc, c: Change): Promise<PipelineDoc | null> {
  const where = { repository: repository._id, branch: c.branch };
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await Pipeline.findOne(where).sort({ _id: -1 }).lean();
    if (current && c.trigger !== 'manual') {
      if (current.commit === c.commit && current.status !== 'cancelled') {
        // GitHub sends both a push and a pull request event for the same commit.
        if (current.open && c.pullRequest && !current.pullRequest) await move({ _id: current._id, open: true }, { pullRequest: c.pullRequest }, `Linked to pull request #${c.pullRequest}.`);
        return null;
      }
      if (c.at < current.eventAt) return null;
    }
    const values = { commit: c.commit, message: c.message.split('\n')[0]!.slice(0, 300), author: c.author.slice(0, 100), eventAt: c.at };
    if (current?.open) {
      if (current.commit === c.commit) throw conflict(`${pipelineId(current)} is already open for this commit.`);
      // An approval belongs to one commit. New code starts again at scanning.
      const next = await move({ _id: current._id, open: true, commit: current.commit }, {
        ...values, ...(c.pullRequest && { pullRequest: c.pullRequest }), status: 'scanning', scan: null, approval: null, stages: firstStages(c),
      }, `New commit ${short(c.commit)}. Security scanning starts again.`, c.actor);
      if (!next) continue; // it changed meanwhile
      if (current.scan) await cancelScan({ _id: current.scan });
      return next;
    }
    const counter = await Workspace.findByIdAndUpdate(repository.workspace, { $inc: { pipelineCounter: 1 } }, { returnDocument: 'after' });
    try {
      const created = await Pipeline.create({
        ...values, ...where, workspace: repository.workspace, number: counter!.pipelineCounter, trigger: c.trigger, pullRequest: c.pullRequest,
        stages: firstStages(c), events: [{ actor: c.actor ?? 'System', message: `Pipeline started for commit ${short(c.commit)} on ${c.branch}.` }],
      });
      return created.toObject();
    } catch (err) {
      if (!isDuplicate(err)) throw err; // another request opened one first: continue that one
    }
  }
  throw conflict('This branch is changing too quickly. Please try again.');
}

/** Closes the open pipeline of a deleted branch or a closed pull request. */
export async function closePipeline(repository: RepoDoc, where: { branch: string } | { pullRequest: number }, reason: string) {
  const closed = await move({ repository: repository._id, open: true, ...where }, { status: 'cancelled', open: false }, reason);
  if (closed?.scan) await cancelScan({ _id: closed.scan });
  return closed;
}

/** Why the scan of this pipeline does not allow it to continue. Empty: it may. Uses today's policies and findings. */
async function blockers(p: PipelineDoc): Promise<string[]> {
  const [scan, repository] = await Promise.all([p.scan && Scan.findById(p.scan).lean(), Repository.findById(p.repository).select('image').lean()]);
  if (!scan || scan.commit !== p.commit || !['passed', 'warning', 'failed'].includes(scan.status) || !modulesFor(repository).every((m) => scan.modules.includes(m))) {
    return ['The current commit has no complete security scan'];
  }
  const findings = await Finding.find({ _id: { $in: scan.findings }, status: { $ne: 'ignored' } }).select('severity scanner publishedAt cve threat').lean();
  const policies = await Policy.find({ workspace: p.workspace, enabled: true }).lean();
  return [
    ...policies.map((policy) => evaluatePolicy(policy, findings)).filter((r) => r.blocking && !r.passed).map((r) => `${r.policy}: ${r.detail}`),
    ...(await openClosures(p, scan.findings)),
  ];
}

/** Critical and high findings of this change that are still in the code, or whose fix nobody has approved. */
async function openClosures(p: PipelineDoc, detected: Types.ObjectId[]) {
  const seen = await Scan.distinct('findings', { _id: { $in: p.scans } });
  const found = await Finding.find({ repository: p.repository, severity: { $in: mandatorySeverities }, $or: [{ _id: { $in: seen } }, { branch: p.branch }] }).select('status remediation.status').lean();
  const present = new Set(detected.map(String));
  const count = { 'still in the code': 0, 'waiting for approval': 0, rejected: 0, 'without closure evidence': 0 };
  for (const f of found) {
    const state = f.remediation?.status;
    if (f.status !== 'ignored' && present.has(String(f._id))) count['still in the code']++;
    else if (state === 'pending-approval') count['waiting for approval']++;
    else if (state === 'rejected') count.rejected++;
    else if (state !== 'approved' && state !== 'resolved') count['without closure evidence']++;
  }
  const parts = Object.entries(count).filter(([, n]) => n).map(([what, n]) => `${n} ${what}`);
  return parts.length ? [`Critical and high vulnerabilities: ${parts.join(', ')}`] : [];
}

const blockAtFixing = (reasons: string[]) => ({
  status: 'blocked', approval: null,
  ...stage('fixing', { status: 'blocked', startedAt: new Date(), finishedAt: null, detail: `Not met: ${reasons.join('; ')}. Fix the code, then submit closure evidence in the Remediation Center.`.slice(0, 2000) }),
  ...stage('approval', { status: 'pending', startedAt: null, finishedAt: null, detail: '' }),
  ...stage('production', { status: 'pending', startedAt: null, finishedAt: null, detail: '' }),
});

/** Moves waiting pipelines on: starts their scan, or reads the result of a finished one. The worker calls this all the time. */
export async function advancePipelines() {
  for (const p of await Pipeline.find({ status: 'scanning' }).sort({ updatedAt: 1 }).lean()) {
    try {
      await inOrganization(p.organization, () => (p.scan ? settle(p) : startScan(p)));
    } catch (err) {
      logger.error({ err, pipeline: String(p._id) }, 'Pipeline could not continue');
    }
  }
}

async function startScan(p: PipelineDoc) {
  const repository = await Repository.findById(p.repository).select('image').lean();
  if (!repository) { await Pipeline.deleteOne({ _id: p._id }); return; }
  let scan;
  try {
    // Every check is mandatory here, whatever people choose for their own scans.
    scan = await queueScan({ workspace: p.workspace, repository: p.repository, branch: p.branch, commit: p.commit, modules: modulesFor(repository), trigger: p.trigger });
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) return; // another scan of this repository is running: wait
    if (isPlanLimit(err)) {
      await move({ _id: p._id, status: 'scanning', commit: p.commit, scan: null }, { status: 'blocked', ...stage('scanning', { status: 'blocked', finishedAt: new Date(), detail: err.message }) }, `Blocked at Security Scanning. ${err.message}`);
      return;
    }
    throw err;
  }
  const attached = await Pipeline.findOneAndUpdate({ _id: p._id, status: 'scanning', commit: p.commit, scan: null }, {
    $set: { scan: scan._id, ...stage('scanning', { status: 'running', startedAt: new Date(), detail: `Running SCN-${scan.number}.` }) },
    $push: { scans: scan._id, events: { $each: [{ at: new Date(), message: `SCN-${scan.number} started: Semgrep, Bandit, Gitleaks and Trivy${repository.image ? `, including the image ${repository.image}` : ''}.` }], $slice: -200 } },
  });
  if (!attached) await cancelScan({ _id: scan._id });
}

async function settle(p: PipelineDoc) {
  const scan = await Scan.findById(p.scan).lean();
  if (scan && !(finished as readonly string[]).includes(scan.status)) return;
  const now = new Date();
  const from = { _id: p._id, status: 'scanning' as const, scan: p.scan };
  const id = scan ? `SCN-${scan.number}` : 'The scan';
  if (!scan || scan.status === 'error' || scan.status === 'cancelled') {
    const reason = scan?.status === 'cancelled' ? `${id} was cancelled. This stage is mandatory, so run the scan again.` : `${id} did not finish: ${scan?.error ?? 'it no longer exists'}`;
    await move(from, { status: 'blocked', ...stage('scanning', { status: 'blocked', finishedAt: now, detail: reason }) }, `Blocked at Security Scanning. ${reason}`);
    return;
  }
  const { critical = 0, high = 0, medium = 0, low = 0 } = scan.severityCounts ?? {};
  const scanned = stage('scanning', { status: 'success', finishedAt: now, detail: `${id} finished with score ${scan.score}: ${critical} critical, ${high} high, ${medium} medium, ${low} low.` });
  const reasons = await blockers(p);
  if (reasons.length) {
    await move(from, { ...blockAtFixing(reasons), ...scanned }, `Blocked at Vulnerability Fixing. ${reasons.join('; ')}`);
    return;
  }
  const ignored = await Finding.countDocuments({ _id: { $in: scan.findings }, status: 'ignored' });
  const next = await move(from, {
    status: 'approval', ...scanned, deadline: await newDeadline(p.workspace, 'pipeline'),
    ...stage('fixing', { status: 'success', startedAt: now, finishedAt: now, detail: `Every blocking policy is met.${ignored ? ` ${ignored} findings are ignored; check the reasons before approving.` : ''}` }),
    ...stage('approval', { status: 'waiting', startedAt: now, detail: 'Waiting for an admin to approve this commit.' }),
  }, `${id} meets every blocking policy. Waiting for approval.`);
  if (!next) return;
  const [repository, admins] = await Promise.all([Repository.findById(p.repository).lean(), Membership.find({ workspace: p.workspace, role: 'Admin', ...isActive }).lean()]);
  await Notification.insertMany(admins.map((m) => ({
    workspace: p.workspace, user: m.user, kind: 'system', title: `${pipelineId(p)} is waiting for approval`,
    message: `${repository?.owner}/${repository?.name}@${p.branch} (${short(p.commit)}) passed its security scan.`, link: `/pipeline?run=${pipelineId(p)}`,
  })));
}

/** Any admin may approve a pipeline. When the deadline is missed it goes to the admins with no other admin above them. */
async function adminLevels(workspace: Types.ObjectId) {
  const members = await Membership.find({ workspace }).lean();
  const admins = members.filter((m) => m.role === 'Admin' && m.active !== false);
  const top = admins.filter((m) => !managersOf(members, m).some((above) => admins.includes(above)));
  const users = (list: typeof members) => list.map((m) => m.user);
  return [{ level: 'Admin', users: users(admins) }, ...(top.length && top.length < admins.length ? [{ level: 'Senior admin', users: users(top) }] : [])];
}

/** Reminds admins of pipelines that wait for approval, like `remindClosures` does for evidence. */
export async function remindPipelines(now = new Date()) {
  for (const p of await Pipeline.find({ status: 'approval' }).lean()) await inOrganization(p.organization, async () => {
    try {
      const same = { _id: p._id, status: 'approval' as const, commit: p.commit, scan: p.scan };
      const deadline = p.deadline;
      if (!deadline) { // was already waiting before deadlines existed: the time starts now
        await Pipeline.updateOne({ ...same, deadline: null }, { $set: { deadline: await newDeadline(p.workspace, 'pipeline', now) } });
        return;
      }
      const levels = await adminLevels(p.workspace);
      const at = Math.min(deadline.level, levels.length - 1);
      const current = { ...deadline, level: at };
      const step = nextStep(current, await settingsOf(p.workspace), levels.length, now);
      if (!step) return;
      const next = afterStep(current, step, now);
      const first = step === 'escalated' || !deadline.overdueAt;
      const level = levels[next.level]!;
      const claim = { ...same, 'deadline.lastAt': deadline.lastAt };
      const claimed = step !== 'reminder' && first
        ? await move(claim, { deadline: next }, step === 'overdue' ? 'The approval is overdue.' : `The approval was escalated to: ${level.level}.`)
        : (await Pipeline.updateOne(claim, { $set: { deadline: next } })).modifiedCount;
      if (!claimed) return;
      const repository = await Repository.findById(p.repository).lean();
      await sendReminder({
        workspace: p.workspace, repository: p.repository, subject: { pipeline: p._id }, step, first, level: level.level,
        users: step === 'escalated' ? level.users : levels[0]!.users,
        dueAt: deadline.dueAt, what: `${pipelineId(p)} · ${repository?.owner}/${repository?.name}@${p.branch} (${short(p.commit)})`, link: `/pipeline?run=${pipelineId(p)}`, type: 'scan',
      });
    } catch (err) {
      logger.error({ err, pipeline: String(p._id) }, 'Could not send approval reminders');
    }
  });
}

/** Called after a closure decision. Continues pipelines that waited only for it, without another scan. */
export async function recheckPipelines(repository: Types.ObjectId) {
  const fixing = { status: 'blocked' as const, [`stages.${pipelineStages.indexOf('fixing')}.status`]: 'blocked' };
  for (const p of await Pipeline.find({ repository, ...fixing }).lean()) {
    const reasons = await blockers(p);
    const same = { _id: p._id, ...fixing, scan: p.scan };
    if (reasons.length) await Pipeline.updateOne(same, { $set: blockAtFixing(reasons) });
    else {
      const next = await move(same, { status: 'scanning' }, 'Every mandatory fix is approved.');
      if (next) await settle(next);
    }
  }
}

interface Actor { user: Types.ObjectId; name: string }
const changed = () => conflict('This pipeline has changed or is not at that stage. Check its current state and try again.');

/** Checks the rules again at the moment of the decision. If they no longer hold, the pipeline goes back to fixing. */
async function requireClean(p: PipelineDoc, actor: Actor) {
  const reasons = await blockers(p);
  if (!reasons.length) return;
  await move({ _id: p._id, status: p.status, commit: p.commit }, blockAtFixing(reasons), `Blocked at Vulnerability Fixing. ${reasons.join('; ')}`, actor.name);
  throw conflict(`Security policies are no longer met. ${reasons.join('; ')}`);
}

const done = async (p: PipelineDoc | null, actor: Actor, action: string) => {
  if (!p) throw changed();
  const repository = await Repository.findById(p.repository).lean();
  await logActivity(p.workspace, actor.user, { type: 'scan', action, target: `${pipelineId(p)} · ${repository?.owner}/${repository?.name}@${p.branch}`.slice(0, 300) });
  return p;
};

/** `commit` is what the person saw on screen. If newer code arrived since, the decision does not count. */
export async function approve(p: PipelineDoc, commit: string, note: string, actor: Actor) {
  if (p.status !== 'approval' || p.commit !== commit) throw changed();
  await requireClean(p, actor);
  const now = new Date();
  return done(await move({ _id: p._id, status: 'approval', commit, scan: p.scan }, {
    status: 'production', approval: { user: actor.user, name: actor.name, note, at: now },
    ...stage('approval', { status: 'success', finishedAt: now, detail: `Approved by ${actor.name}.${note && ` ${note}`}` }),
    ...stage('production', { status: 'waiting', startedAt: now, detail: 'Approved. Ready to be released.' }),
  }, `Approved commit ${short(commit)}.${note && ` ${note}`}`, actor.name), actor, 'approved pipeline');
}

export async function release(p: PipelineDoc, commit: string, actor: Actor) {
  if (p.status !== 'production' || p.commit !== commit || !p.approval) throw changed();
  await requireClean(p, actor);
  return done(await move({ _id: p._id, status: 'production', commit, scan: p.scan }, {
    status: 'released', open: false, ...stage('production', { status: 'success', finishedAt: new Date(), detail: `Commit ${short(commit)} released by ${actor.name}.` }),
  }, `Released commit ${short(commit)} to production.`, actor.name), actor, 'released to production');
}

export async function reject(p: PipelineDoc, commit: string, reason: string, actor: Actor) {
  const at = p.status === 'production' ? 'production' : p.status === 'approval' ? 'approval' : p.stages.find((s) => s.status === 'blocked')?.key ?? 'approval';
  return done(await move({ _id: p._id, status: { $in: ['blocked', 'approval', 'production'] }, commit }, {
    status: 'rejected', open: false, approval: null, ...stage(at, { status: 'blocked', finishedAt: new Date(), detail: `Rejected by ${actor.name}. ${reason}` }),
  }, `Rejected: ${reason}`, actor.name), actor, 'rejected pipeline');
}

/** Scans the same commit again, for example after a scanner error or after ignoring a false positive. */
export async function rescan(p: PipelineDoc, commit: string, actor: Actor) {
  return done(await move({ _id: p._id, status: 'blocked', commit }, { status: 'scanning', scan: null, approval: null, stages: firstStages(p) }, 'Asked for a new security scan.', actor.name), actor, 'scanned again');
}

export async function findPipeline(viewer: Viewer, number: number) {
  const p = await Pipeline.findOne({ ...visible(viewer), number }).lean();
  if (!p) throw notFound('Pipeline');
  return p;
}

export function presentPipeline(p: PipelineDoc, repository?: { owner: string; name: string } | null) {
  return {
    id: pipelineId(p), repoId: String(p.repository), repo: repository?.name ?? 'Removed repository', owner: repository?.owner ?? '',
    trigger: p.trigger, branch: p.branch, commit: p.commit, message: p.message, author: p.author, pullRequest: p.pullRequest ?? null,
    status: p.status, open: p.open, createdAt: p.createdAt, updatedAt: p.updatedAt,
    stages: p.stages.map((s) => ({ key: s.key, status: s.status, startedAt: s.startedAt ?? null, finishedAt: s.finishedAt ?? null, detail: s.detail })),
    deadline: p.status === 'approval' ? presentDeadline(p.deadline) : null,
    approval: p.approval ? { name: p.approval.name, note: p.approval.note, at: p.approval.at } : null,
  };
}
