import { Router } from 'express';
import type { InferSchemaType, Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Finding, Repository } from '../models/index.js';
import { severities } from '../models/shared.js';
import { logActivity } from '../services/activity.js';
import { notFound } from '../utils/errors.js';
import { contains } from '../utils/search.js';
import { objectId, pagination, parse } from '../utils/validate.js';

export const findings = Router();
findings.use(requireAuth);

export const presentFinding = (f: InferSchemaType<typeof Finding.schema> & { _id: Types.ObjectId }, repo = '') => ({
  id: String(f._id), repo, scanner: f.scanner, ruleId: f.ruleId, title: f.title, description: f.description, severity: f.severity,
  cve: f.cve ?? null, cwe: f.cwe ?? null, file: f.file, line: f.line ?? null, branch: f.branch, status: f.status,
  falsePositiveReason: f.falsePositiveReason ?? null, detectedAt: f.createdAt,
  remediation: { status: f.remediation?.status, effort: f.remediation?.effort, suggestedFix: f.remediation?.suggestedFix, steps: f.remediation?.steps },
});

const remediationStatus = z.enum(['unresolved', 'in-progress', 'resolved']);

findings.get('/', async (req, res) => {
  const f = parse(pagination.extend({
    q: z.string().trim().max(100).default(''),
    severity: z.enum(severities).optional(),
    status: z.enum(['open', 'resolved', 'ignored']).optional(),
    remediation: remediationStatus.or(z.literal('any')).optional(),
    repository: objectId.optional(),
  }), req.query);
  const { workspace } = req.auth!;
  const repos = await Repository.find({ workspace }).select('name').sort({ name: 1 }).lean();
  const names = new Map(repos.map((r) => [String(r._id), r.name]));
  const text = contains(f.q);
  const base = {
    workspace,
    ...(f.repository && { repository: f.repository }),
    ...(f.status && { status: f.status }),
    ...(f.remediation && { status: { $ne: 'ignored' as const } }),
    ...(f.q && { $or: [{ title: text }, { cve: text }, { cwe: text }, { file: text }, { repository: { $in: repos.filter((r) => text.test(r.name)).map((r) => r._id) } }] }),
  };
  const where = { ...base, ...(f.severity && { severity: f.severity }), ...(f.remediation && f.remediation !== 'any' && { 'remediation.status': f.remediation }) };
  const [items, total, bySeverity, byRemediation] = await Promise.all([
    Finding.aggregate([
      { $match: Finding.find(where).cast(Finding) as object },
      { $addFields: { rank: { $indexOfArray: [[...severities], '$severity'] } } },
      { $sort: { rank: 1, createdAt: -1, _id: 1 } }, { $skip: (f.page - 1) * f.limit }, { $limit: f.limit },
    ]),
    Finding.countDocuments(where),
    Promise.all(severities.map((severity) => Finding.countDocuments({ ...base, severity }))),
    Promise.all(remediationStatus.options.map((s) => Finding.countDocuments({ ...base, 'remediation.status': s }))),
  ]);
  res.json({
    items: items.map((i) => presentFinding(i, names.get(String(i.repository)))), total,
    severityCounts: Object.fromEntries(severities.map((s, i) => [s, bySeverity[i]])),
    remediationCounts: Object.fromEntries(remediationStatus.options.map((s, i) => [s, byRemediation[i]])),
    repositories: repos.map((r) => ({ id: String(r._id), name: r.name })),
  });
});

findings.patch('/:id', requireRole('Developer'), async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const body = parse(z.union([
    z.object({ status: z.enum(['open', 'resolved']) }),
    z.object({ status: z.literal('ignored'), reason: z.string().trim().min(3, 'Say briefly why this can be ignored').max(1000) }),
    z.object({ remediation: remediationStatus }),
  ]), req.body);
  // The two pages describe the same finding, so both statuses always move together.
  const change = 'remediation' in body
    ? { status: body.remediation === 'resolved' ? 'resolved' : 'open', remediation: body.remediation }
    : { status: body.status, remediation: body.status === 'resolved' ? 'resolved' : 'unresolved' };
  const { workspace, user } = req.auth!;
  const finding = await Finding.findOneAndUpdate({ _id: id, workspace }, {
    $set: {
      status: change.status, 'remediation.status': change.remediation,
      ...(change.status === 'resolved' && { resolvedAt: new Date() }), ...('reason' in body && { falsePositiveReason: body.reason }),
    },
    $unset: { ...(change.status !== 'resolved' && { resolvedAt: 1 }), ...(!('reason' in body) && { falsePositiveReason: 1 }) },
  }, { returnDocument: 'after' }).lean();
  if (!finding) throw notFound('Finding');
  const repo = await Repository.findById(finding.repository).lean();
  const verb = 'remediation' in body && body.remediation === 'in-progress' ? 'started fixing' : { open: 'reopened', resolved: 'resolved', ignored: 'ignored' }[change.status as 'open'];
  await logActivity(workspace, user, { type: 'vulnerability', action: `${verb} a finding in ${repo?.name}:`, target: finding.title.slice(0, 280) });
  res.json(presentFinding(finding, repo?.name));
});
