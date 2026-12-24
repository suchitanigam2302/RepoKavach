import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Finding, Report, Repository, Scan, Workspace } from '../models/index.js';
import { severities } from '../models/shared.js';
import { logActivity } from '../services/activity.js';
import { csvReport, pdfReport } from '../services/reportFile.js';
import { countSeverities } from '../services/scoring.js';
import { requireShared, visibleRepos } from '../services/visibility.js';
import { notFound } from '../utils/errors.js';
import { objectId, parse } from '../utils/validate.js';

export const reports = Router();
reports.use(requireAuth);

reports.get('/', async (req, res) => {
  const items = await Report.find({ workspace: req.auth!.workspace }).sort({ createdAt: -1 }).limit(200).lean();
  res.json(items.map((r) => ({
    id: String(r._id), name: r.name, format: r.format, periodStart: r.periodStart, periodEnd: r.periodEnd,
    repos: r.repositories, scans: r.scans, score: r.score ?? null, critical: r.severityCounts?.critical ?? 0, createdAt: r.createdAt,
  })));
});

reports.post('/', requireRole('Developer'), async (req, res) => {
  const body = parse(z.object({ format: z.enum(['PDF', 'CSV']), repository: objectId.optional(), days: z.number().int().min(1).max(365).default(90) }), req.body);
  const { workspace, user } = req.auth!;
  // Everyone in the workspace can open a report, so unshared repositories are never part of one.
  if (body.repository) requireShared(await Repository.findOne({ ...visibleRepos(req.auth!), _id: body.repository }).lean(), 'Reports can be read by');
  const repos = await Repository.find({ workspace, shared: { $ne: false }, ...(body.repository && { _id: body.repository }) }).lean();
  if (body.repository && !repos.length) throw notFound('Repository');
  const to = new Date();
  const from = new Date(to.getTime() - body.days * 86_400_000);
  const ids = repos.map((r) => r._id);
  const [found, scans, place] = await Promise.all([
    Finding.find({ repository: { $in: ids } }).lean(),
    Scan.countDocuments({ repository: { $in: ids }, createdAt: { $gte: from } }),
    Workspace.findById(workspace).lean(),
  ]);
  found.sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity));
  const names = new Map(repos.map((r) => [String(r._id), r.name]));
  const open = found.filter((f) => f.status === 'open');
  const scores = repos.flatMap((r) => (r.score == null ? [] : [r.score]));
  const score = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  const counts = countSeverities(open);
  const name = `${body.repository ? repos[0]!.name : 'Security audit'} ${to.toISOString().slice(0, 10)}`;
  const file = await (body.format === 'PDF' ? pdfReport : csvReport)({
    name, workspace: place!.name, from, to, score, scans, counts,
    repositories: repos.map((r) => ({ name: `${r.owner}/${r.name}`, score: r.score ?? null, lastScanAt: r.lastScanAt, open: open.filter((f) => f.repository.equals(r._id)).length })),
    findings: found.map((f) => ({ severity: f.severity, title: f.title, repo: names.get(String(f.repository))!, file: f.file, line: f.line, cve: f.cve, cwe: f.cwe, scanner: f.scanner, status: f.status, fix: f.remediation?.suggestedFix ?? '' })),
  });
  const report = await Report.create({ workspace, repository: body.repository, name, format: body.format, periodStart: from, periodEnd: to, repositories: repos.length, scans, score, severityCounts: counts, file, createdBy: user });
  await logActivity(workspace, user, { type: 'report', action: 'generated report', target: `${name} (${body.format})` });
  res.status(201).json({ id: String(report._id) });
});

reports.get('/:id/download', async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const report = await Report.findOne({ _id: id, workspace: req.auth!.workspace }).select('+file');
  if (!report) throw notFound('Report');
  res.attachment(`repokavach-${report.name.replace(/[^\w.-]+/g, '-')}.${report.format.toLowerCase()}`);
  res.type(report.format === 'PDF' ? 'application/pdf' : 'text/csv').send(report.file);
});
