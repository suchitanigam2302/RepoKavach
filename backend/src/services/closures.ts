import type { InferSchemaType, Types } from 'mongoose';
import { logger } from '../config/logger.js';
import { Finding, Membership, Notification, Repository, Scan, User } from '../models/index.js';
import { mandatorySeverities } from '../models/shared.js';
import { inOrganization } from '../models/tenant.js';
import { ApiError, badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { logActivity } from './activity.js';
import { afterStep, managersOf, newDeadline, nextStep, presentDeadline, sendReminder, settingsOf } from './approvals.js';
import { fetchCommit } from './github.js';
import { tokenFor } from './githubAccess.js';
import { recheckPipelines } from './pipelines.js';
import { completed } from './scans.js';
import { requireShared } from './visibility.js';

export type FindingDoc = InferSchemaType<typeof Finding.schema> & { _id: Types.ObjectId };
export interface Evidence { kind: 'fixed' | 'false-positive'; description: string; commit?: string; details: string }
interface Actor { workspace: Types.ObjectId; user: Types.ObjectId }

/** Critical and high findings can only be closed with approved evidence. */
export const isMandatory = (f: { severity: string }) => (mandatorySeverities as readonly string[]).includes(f.severity);

const nameOf = async (user: Types.ObjectId) => (await User.findById(user).select('name').lean())?.name ?? 'Unknown';
export const historyEntry = (entry: { actor: string; action: 'submitted' | 'approved' | 'rejected' | 'withdrawn' | 'reopened'; comment?: string; commit?: string | null }) =>
  ({ $each: [{ at: new Date(), comment: '', ...entry }], $slice: -100 });

/**
 * Who may decide on a fix: the submitter's manager's manager (N+2) and everyone above.
 * If the reporting line is shorter than that, any other admin. Never the submitter.
 * The N+2 is asked first. Every escalation asks one level more, and at the end the admins outside the line,
 * who may only decide once it has reached them.
 */
async function reviewersOf(workspace: Types.ObjectId, submitter: Types.ObjectId, level = 0) {
  const members = await Membership.find({ workspace }).lean();
  const above = managersOf(members, members.find((m) => m.user.equals(submitter)));
  const allowed = (m: (typeof members)[number]) => !m.user.equals(submitter) && m.role !== 'Viewer' && m.active !== false;
  const senior = above.map((m, i) => ({ m, level: `N+${i + 1}` })).slice(1).filter(({ m }) => allowed(m)).map(({ m, level: name }) => ({ level: name, users: [m.user] }));
  const admins = members.filter((m) => m.role === 'Admin' && allowed(m) && !(senior.length && above.includes(m))).map((m) => m.user);
  const levels = senior.length && !admins.length ? senior : [...senior, { level: 'Admin', users: admins }];
  const at = Math.min(level, levels.length - 1);
  const asked = levels.slice(0, at + 1).flatMap((l) => l.users);
  return { levels, at, level: levels[at]!.level, asked, users: [...asked, ...levels.slice(at + 1).filter((l) => l.level !== 'Admin').flatMap((l) => l.users)] };
}

const moduleOf = (f: FindingDoc) => f.scanner === 'gitleaks' ? 'secrets' : f.scanner === 'trivy-image' ? 'image' : f.scanner !== 'trivy' ? 'sast' : f.cve ? 'sca' : 'iac';

/** The finished scan of the submitted commit that no longer finds the problem, if there is one. */
async function verifyingScan(f: FindingDoc) {
  const commit = f.remediation?.closure?.commit;
  if (!commit) return null;
  return Scan.findOne({
    repository: f.repository, commit, status: { $in: completed }, modules: moduleOf(f), findings: { $ne: f._id },
    createdAt: { $gt: f.remediation?.reopenedAt ?? f.createdAt }, // an older scan proves nothing
  }).sort({ _id: -1 }).select('number').lean();
}

/** What the signed-in person needs to know to review a waiting closure. */
export async function reviewState(f: FindingDoc, actor: Actor) {
  const closure = f.remediation?.closure;
  if (f.remediation?.status !== 'pending-approval' || !closure) return null;
  const [reviewers, scan] = await Promise.all([reviewersOf(actor.workspace, closure.submittedBy, closure.deadline?.level), verifyingScan(f)]);
  const people = await User.find({ _id: { $in: reviewers.users } }).select('name').lean();
  const names = (users: Types.ObjectId[]) => users.flatMap((u) => people.find((p) => p._id.equals(u))?.name ?? []);
  return {
    level: reviewers.level, approvers: names(reviewers.users), asked: names(reviewers.asked), deadline: presentDeadline(closure.deadline), canReview: reviewers.users.some((u) => u.equals(actor.user)),
    verified: closure.kind === 'false-positive' || Boolean(scan), verifiedBy: scan ? `SCN-${scan.number}` : null,
  };
}

export const notify = (workspace: Types.ObjectId, users: Types.ObjectId[], f: FindingDoc, title: string, message: string) =>
  Notification.insertMany(users.map((user) => ({ workspace, user, kind: 'system', title, message: message.slice(0, 1000), link: `/remediation?finding=${String(f._id)}` })));

export async function submitClosure(id: string, evidence: Evidence, actor: Actor) {
  const finding = await Finding.findOne({ _id: id, workspace: actor.workspace }).lean();
  if (!finding) throw notFound('Finding');
  const repository = await Repository.findById(finding.repository).lean();
  if (!repository) throw notFound('Repository');
  requireShared(repository, 'Closure evidence is reviewed by');
  let commit: string | null = null;
  if (evidence.kind === 'fixed') {
    if (!evidence.commit) throw badRequest('Enter the commit that contains the fix.');
    commit = await fetchCommit(repository.owner, repository.name, evidence.commit, await tokenFor(repository));
  }
  const actorName = await nameOf(actor.user);
  const updated = await Finding.findOneAndUpdate({ _id: id, workspace: actor.workspace, 'remediation.status': { $in: ['unresolved', 'in-progress', 'rejected'] } }, {
    $set: {
      'remediation.status': 'pending-approval',
      'remediation.closure': { kind: evidence.kind, description: evidence.description, details: evidence.details, commit, submittedBy: actor.user, submittedByName: actorName, submittedAt: new Date(), deadline: await newDeadline(actor.workspace, finding.severity) },
    },
    $push: { 'remediation.history': historyEntry({ actor: actorName, action: 'submitted', comment: evidence.description, commit }) },
  }, { returnDocument: 'after' }).lean();
  if (!updated) throw conflict('This finding is already waiting for approval or closed.');
  const { asked } = await reviewersOf(actor.workspace, actor.user);
  await notify(actor.workspace, asked, updated, 'A vulnerability fix needs your approval', `${actorName} submitted evidence for: ${finding.title}`);
  await logActivity(actor.workspace, actor.user, { type: 'vulnerability', action: 'requested closure of', target: finding.title.slice(0, 280) });
  await recheckPipelines(finding.repository); // the reason they are blocked has changed
  return updated;
}

/** `submittedAt` names the evidence the reviewer saw. If it was replaced since, the decision does not count. */
export async function decideClosure(id: string, decision: { approve: boolean; comment: string; submittedAt: Date }, actor: Actor) {
  const finding = await Finding.findOne({ _id: id, workspace: actor.workspace }).lean();
  if (!finding) throw notFound('Finding');
  const changed = () => conflict('This evidence has changed or was already reviewed. Check it again.');
  const review = await reviewState(finding, actor);
  const closure = finding.remediation?.closure;
  if (!review || !closure) throw changed();
  if (!review.canReview) {
    throw forbidden(closure.submittedBy.equals(actor.user) ? 'You cannot review your own fix.' : `Only these people can review this fix: ${review.approvers.join(', ') || 'nobody yet. Add another admin or a reporting line on the Team page'}.`);
  }
  if (decision.approve && !review.verified) {
    throw new ApiError(409, 'not_verified', `No finished scan of commit ${closure.commit?.slice(0, 7)} shows that this is fixed. Scan that commit first, or reject the evidence.`);
  }
  const actorName = await nameOf(actor.user);
  const updated = await Finding.findOneAndUpdate({ _id: id, workspace: actor.workspace, 'remediation.status': 'pending-approval', 'remediation.closure.submittedAt': decision.submittedAt }, {
    $set: {
      'remediation.status': decision.approve ? 'approved' : 'rejected',
      ...(decision.approve && closure.kind === 'false-positive' && { status: 'ignored', falsePositiveReason: closure.description }),
    },
    $push: { 'remediation.history': historyEntry({ actor: actorName, action: decision.approve ? 'approved' : 'rejected', comment: decision.comment, commit: closure.commit }) },
  }, { returnDocument: 'after' }).lean();
  if (!updated) throw changed();
  await notify(actor.workspace, [closure.submittedBy], updated, decision.approve ? 'Your fix was approved' : 'Your fix was rejected', `${finding.title}${decision.comment && `: ${decision.comment}`}`);
  await logActivity(actor.workspace, actor.user, { type: 'vulnerability', action: `${decision.approve ? 'approved' : 'rejected'} the closure of`, target: finding.title.slice(0, 280) });
  await recheckPipelines(finding.repository);
  return updated;
}

/** Reminds the approvers of waiting evidence, and asks the next level when the deadline is missed. The worker calls this. */
export async function remindClosures(now = new Date()) {
  for (const f of await Finding.find({ 'remediation.status': 'pending-approval' }).lean()) await inOrganization(f.organization, async () => {
    try {
      const closure = f.remediation?.closure;
      if (!closure) return;
      const same = { _id: f._id, 'remediation.status': 'pending-approval' as const, 'remediation.closure.submittedAt': closure.submittedAt };
      const path = 'remediation.closure.deadline';
      const deadline = closure.deadline;
      if (!deadline) { // submitted before deadlines existed: the time starts now
        await Finding.updateOne({ ...same, [path]: null }, { $set: { [path]: await newDeadline(f.workspace, f.severity, now) } });
        return;
      }
      const { levels, at } = await reviewersOf(f.workspace, closure.submittedBy, deadline.level);
      const current = { ...deadline, level: at }; // the reporting line may have become shorter
      const step = nextStep(current, await settingsOf(f.workspace), levels.length, now);
      if (!step) return;
      const next = afterStep(current, step, now);
      // Marking first means that two servers cannot both send it, and that a decision made meanwhile wins.
      const claimed = await Finding.updateOne({ ...same, [`${path}.lastAt`]: deadline.lastAt }, { $set: { [path]: next } });
      if (!claimed.modifiedCount) return;
      const first = step === 'escalated' || !deadline.overdueAt;
      const asked = step === 'escalated' ? levels[next.level]!.users : levels.slice(0, at + 1).flatMap((l) => l.users);
      await sendReminder({
        workspace: f.workspace, repository: f.repository, subject: { finding: f._id }, step, first, level: levels[next.level]!.level,
        users: step === 'overdue' && first ? [...asked, closure.submittedBy] : asked,
        dueAt: deadline.dueAt, what: `${closure.submittedByName} asked to close: ${f.title}`, link: `/remediation?finding=${String(f._id)}`, type: 'vulnerability',
      });
    } catch (err) {
      logger.error({ err, finding: String(f._id) }, 'Could not send approval reminders');
    }
  });
}
