import type { Types } from 'mongoose';
import { Finding, Organization, Report, Repository, Scan, Workspace } from '../models/index.js';
import { severities } from '../models/shared.js';
import { logActivity } from '../services/activity.js';
import { csvReport, pdfReport } from '../services/reportFile.js';
import { countSeverities } from '../services/scoring.js';
import { notFound } from '../utils/errors.js';

/** Makes the file of a report that was asked for in `routes/reports.ts`. */
export async function buildReport(id: Types.ObjectId) {
  const report = await Report.findOneAndUpdate({ _id: id, status: { $in: ['queued', 'running'] } }, { status: 'running' }, { returnDocument: 'after' }).lean();
  if (!report) return;
  const { workspace, periodStart: from, periodEnd: to } = report;
  // Everyone in the workspace can open a report, so unshared repositories are never part of one. That may have changed since it was asked for.
  const repos = await Repository.find({ workspace, shared: { $ne: false }, ...(report.repository && { _id: report.repository }) }).lean();
  if (report.repository && !repos.length) throw notFound('Repository');
  const ids = repos.map((r) => r._id);
  const [found, scans, place, company] = await Promise.all([
    Finding.find({ repository: { $in: ids } }).lean(),
    Scan.countDocuments({ repository: { $in: ids }, createdAt: { $gte: from } }),
    Workspace.findById(workspace).lean(),
    Organization.findById(report.organization).lean(),
  ]);
  found.sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity));
  const names = new Map(repos.map((r) => [String(r._id), r.name]));
  const open = found.filter((f) => f.status === 'open');
  const scores = repos.flatMap((r) => (r.score == null ? [] : [r.score]));
  const score = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  const counts = countSeverities(open);
  const file = await (report.format === 'PDF' ? pdfReport : csvReport)({
    name: report.name, workspace: company && company.name !== place!.name ? `${company.name} · ${place!.name}` : place!.name, from, to, score, scans, counts,
    repositories: repos.map((r) => ({ name: `${r.owner}/${r.name}`, score: r.score ?? null, lastScanAt: r.lastScanAt, open: open.filter((f) => f.repository.equals(r._id)).length })),
    findings: found.map((f) => ({ severity: f.severity, title: f.title, repo: names.get(String(f.repository))!, file: f.file, line: f.line, cve: f.cve, cwe: f.cwe, scanner: f.scanner, status: f.status, fix: f.remediation?.suggestedFix ?? '' })),
  });
  const done = await Report.updateOne({ _id: id, status: 'running' }, { $set: { status: 'ready', repositories: repos.length, scans, score, severityCounts: counts, file } });
  if (done.modifiedCount) await logActivity(workspace, report.createdBy, { type: 'report', action: 'generated report', target: `${report.name} (${report.format})` });
}

export const failReport = (id: Types.ObjectId, error: string) => Report.updateOne({ _id: id, status: { $in: ['queued', 'running'] } }, { $set: { status: 'failed', error } });
