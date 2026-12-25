import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Finding, Repository, User } from '../models/index.js';
import { mandatorySeverities, remediationStatuses, severities } from '../models/shared.js';
import { logActivity } from '../services/activity.js';
import { approvalStates, inState, remindersFor } from '../services/approvals.js';
import { decideClosure, historyEntry, isMandatory, reviewState, submitClosure, type FindingDoc } from '../services/closures.js';
import { assignFinding } from '../services/tasks.js';
import { isUnshared, logName, visible, visibleRepos } from '../services/visibility.js';
import { conflict, notFound } from '../utils/errors.js';
import { contains } from '../utils/search.js';
import { objectId, pagination, parse } from '../utils/validate.js';

export const findings = Router();
findings.use(requireAuth);
/** Findings of a repository that somebody keeps to themselves do not exist for others, whatever they ask. */
findings.param('id', async (req, _res, next, id) => {
  const { hidden } = req.auth!;
  if (hidden.length && (await Finding.exists({ _id: parse(objectId, id), repository: { $in: hidden } }))) throw notFound('Finding');
  next();
});

export const presentFinding = (f: FindingDoc, repo = '') => ({
  id: String(f._id), repo, scanner: f.scanner, ruleId: f.ruleId, title: f.title, description: f.description, severity: f.severity,
  cve: f.cve ?? null, cwe: f.cwe ?? null, threat: f.threat ? { exploited: f.threat.exploited, since: f.threat.since ?? null, epss: f.threat.epss ?? null } : null, file: f.file, line: f.line ?? null, branch: f.branch, status: f.status,
  falsePositiveReason: f.falsePositiveReason ?? null, detectedAt: f.createdAt, mandatory: isMandatory(f),
  remediation: {
    status: f.remediation?.status, effort: f.remediation?.effort, suggestedFix: f.remediation?.suggestedFix, steps: f.remediation?.steps,
    closure: f.remediation?.closure ? { kind: f.remediation.closure.kind, description: f.remediation.closure.description, commit: f.remediation.closure.commit, details: f.remediation.closure.details, submittedBy: f.remediation.closure.submittedByName, submittedAt: f.remediation.closure.submittedAt } : null,
    task: f.remediation?.task ? { assignee: f.remediation.task.assigneeName, note: f.remediation.task.note, dueOn: f.remediation.task.dueOn ?? null, assignedBy: f.remediation.task.assignedBy, assignedAt: f.remediation.task.assignedAt } : null,
    history: (f.remediation?.history ?? []).map((h) => ({ at: h.at, actor: h.actor, action: h.action, comment: h.comment, commit: h.commit ?? null })),
  },
});
/** The finding as the signed-in person sees it, including whether they may review it. */
const present = async (f: FindingDoc, req: Request, repo?: string) => ({
  ...presentFinding(f, repo ?? (await Repository.findById(f.repository).lean())?.name), review: await reviewState(f, req.auth!),
  reminders: f.remediation?.history?.length ? await remindersFor({ finding: f._id }) : [],
});

const remediationStatus = z.enum(remediationStatuses);

findings.get('/', async (req, res) => {
  const f = parse(pagination.extend({
    q: z.string().trim().max(100).default(''),
    severity: z.enum(severities).optional(),
    status: z.enum(['open', 'resolved', 'ignored']).optional(),
    remediation: remediationStatus.or(z.literal('any')).optional(),
    approval: z.enum(approvalStates).optional(),
    attacked: z.literal('1').optional(),
    assigned: z.enum(['me', 'nobody']).optional(),
    repository: objectId.optional(),
    finding: objectId.optional(),
  }), req.query);
  const repos = await Repository.find(visibleRepos(req.auth!)).select('name').sort({ name: 1 }).lean();
  const names = new Map(repos.map((r) => [String(r._id), r.name]));
  const text = contains(f.q);
  const base = {
    ...visible(req.auth!),
    ...(f.repository && { repository: f.repository }),
    ...(f.status && { status: f.status }),
    ...(f.attacked && { 'threat.exploited': true }),
    ...(f.finding && { _id: f.finding }),
    ...(f.assigned && { 'remediation.task.assignee': f.assigned === 'me' ? req.auth!.user : null }),
    // Ignored findings are only listed if ignoring them needs, or had, an approval.
    ...(f.remediation && { $nor: [{ status: 'ignored' as const, severity: { $nin: mandatorySeverities }, 'remediation.status': { $nin: ['pending-approval' as const, 'approved' as const] } }] }),
    ...(f.q && { $or: [{ title: text }, { cve: text }, { cwe: text }, { file: text }, { repository: { $in: repos.filter((r) => text.test(r.name)).map((r) => r._id) } }] }),
  };
  const waiting = (state: (typeof approvalStates)[number]) => ({ 'remediation.status': 'pending-approval' as const, ...inState('remediation.closure.deadline', state) });
  const where = { ...base, ...(f.severity && { severity: f.severity }), ...(f.remediation && f.remediation !== 'any' && { 'remediation.status': f.remediation }), ...(f.approval && waiting(f.approval)) };
  const [items, total, bySeverity, byRemediation, byApproval, attacked] = await Promise.all([
    Finding.aggregate([
      { $match: Finding.find(where).cast(Finding) as object },
      { $addFields: { rank: { $indexOfArray: [[...severities], '$severity'] }, attacked: { $eq: ['$threat.exploited', true] } } },
      // First what is attacked already, then by severity, then what will probably be attacked.
      { $sort: { attacked: -1, rank: 1, 'threat.epss': -1, createdAt: -1, _id: 1 } }, { $skip: (f.page - 1) * f.limit }, { $limit: f.limit },
    ]),
    Finding.countDocuments(where),
    Promise.all(severities.map((severity) => Finding.countDocuments({ ...base, severity }))),
    Promise.all(remediationStatus.options.map((s) => Finding.countDocuments({ ...base, 'remediation.status': s }))),
    Promise.all(approvalStates.map((s) => Finding.countDocuments({ ...base, ...waiting(s) }))),
    Finding.countDocuments({ ...visible(req.auth!), status: 'open', 'threat.exploited': true }),
  ]);
  res.json({
    items: await Promise.all(items.map((i) => present(i, req, names.get(String(i.repository))))), total,
    severityCounts: Object.fromEntries(severities.map((s, i) => [s, bySeverity[i]])),
    remediationCounts: Object.fromEntries(remediationStatus.options.map((s, i) => [s, byRemediation[i]])),
    approvalCounts: Object.fromEntries(approvalStates.map((s, i) => [s, byApproval[i]])),
    attackedCount: attacked,
    repositories: repos.map((r) => ({ id: String(r._id), name: r.name })),
  });
});

findings.patch('/:id', requireRole('Developer'), async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const body = parse(z.union([
    z.object({ status: z.enum(['open', 'resolved']) }),
    z.object({ status: z.literal('ignored'), reason: z.string().trim().min(3, 'Say briefly why this can be ignored').max(1000) }),
    z.object({ remediation: z.enum(['unresolved', 'in-progress', 'resolved']) }),
  ]), req.body);
  const { workspace, user } = req.auth!;
  const before = await Finding.findOne({ _id: id, workspace }).lean();
  if (!before) throw notFound('Finding');
  const target = 'remediation' in body ? body.remediation : body.status === 'open' ? 'unresolved' : body.status;
  const closing = target === 'resolved' || target === 'ignored';
  if (closing && isMandatory(before)) throw conflict('Critical and high findings are closed with evidence that a senior approver accepts. Submit it in the Remediation Center.');
  // Gone from the code but not approved yet: starting work on the evidence does not bring the problem back.
  const status = closing ? target : isMandatory(before) && before.status === 'resolved' ? 'resolved' : 'open';
  const state = before.remediation?.status;
  const actorName = (await User.findById(user).select('name').lean())?.name ?? 'Unknown';
  const finding = await Finding.findOneAndUpdate({ _id: id, workspace, 'remediation.status': state, status: before.status }, {
    $set: {
      status, 'remediation.status': target === 'ignored' ? 'unresolved' : target,
      ...(target === 'resolved' && { resolvedAt: new Date() }), ...('reason' in body && { falsePositiveReason: body.reason }),
    },
    $unset: { ...(status !== 'resolved' && { resolvedAt: 1 }), ...(!('reason' in body) && { falsePositiveReason: 1 }) },
    ...((state === 'pending-approval' || state === 'approved') && { $push: { 'remediation.history': historyEntry({ actor: actorName, action: state === 'approved' ? 'reopened' : 'withdrawn' }) } }),
  }, { returnDocument: 'after' }).lean();
  if (!finding) throw conflict('This finding has just changed. Please try again.');
  const repo = await Repository.findById(finding.repository).lean();
  const verb = { 'in-progress': 'started fixing', unresolved: 'reopened', resolved: 'resolved', ignored: 'ignored' }[target];
  await logActivity(workspace, user, { type: 'vulnerability', ...(repo && isUnshared(repo) ? { action: `${verb} a finding in`, target: logName(repo) } : { action: `${verb} a finding in ${repo?.name}:`, target: finding.title.slice(0, 280) }) });
  res.json(await present(finding, req, repo?.name));
});

const params = z.object({ id: objectId });

/** Makes one member responsible for the fix, or nobody. */
findings.put('/:id/task', requireRole('Developer'), async (req, res) => {
  const body = parse(z.object({
    member: objectId.nullable(), note: z.string().trim().max(2000).default(''),
    dueOn: z.iso.date().refine((d) => d >= new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), 'The due date is in the past').nullable().default(null),
  }), req.body);
  res.json(await present(await assignFinding(parse(params, req.params).id, body, req.auth!), req));
});

/** Sends the evidence for a fix, or for a false positive, to the N+2 approvers. */
findings.post('/:id/closure', requireRole('Developer'), async (req, res) => {
  const evidence = parse(z.object({
    kind: z.enum(['fixed', 'false-positive']).default('fixed'),
    description: z.string().trim().min(10, 'Describe the fix in at least 10 characters').max(2000),
    commit: z.string().trim().toLowerCase().regex(/^[0-9a-f]{7,40}$/, 'Enter a commit id of 7 to 40 characters').optional(),
    details: z.string().trim().max(5000).default(''),
  }), req.body);
  res.status(201).json(await present(await submitClosure(parse(params, req.params).id, evidence, req.auth!), req));
});

/** Who may decide depends on the submitter's reporting line, so the service checks it. */
findings.post('/:id/closure/decision', requireRole('Developer'), async (req, res) => {
  const body = parse(z.object({
    approve: z.boolean(), comment: z.string().trim().max(2000).default(''), submittedAt: z.coerce.date(),
  }).refine((b) => b.approve || b.comment.length >= 3, { path: ['comment'], message: 'Say what has to be corrected' }), req.body);
  res.json(await present(await decideClosure(parse(params, req.params).id, body, req.auth!), req));
});
