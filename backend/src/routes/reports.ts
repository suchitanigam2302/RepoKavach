import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Report, Repository } from '../models/index.js';
import { enqueue } from '../services/jobs.js';
import { requireShared, visibleRepos } from '../services/visibility.js';
import { conflict, notFound } from '../utils/errors.js';
import { objectId, parse } from '../utils/validate.js';

export const reports = Router();
reports.use(requireAuth);

reports.get('/', async (req, res) => {
  const items = await Report.find({ workspace: req.auth!.workspace }).sort({ createdAt: -1 }).limit(200).lean();
  res.json(items.map((r) => ({
    id: String(r._id), name: r.name, format: r.format, periodStart: r.periodStart, periodEnd: r.periodEnd,
    repos: r.repositories, scans: r.scans, score: r.score ?? null, critical: r.severityCounts?.critical ?? 0, createdAt: r.createdAt,
    status: r.status ?? 'ready', error: r.error ?? null,
  })));
});

/** Only records what is wanted. A worker makes the file, see `jobs/reportJob.ts`. */
reports.post('/', requireRole('Developer'), async (req, res) => {
  const body = parse(z.object({ format: z.enum(['PDF', 'CSV']), repository: objectId.optional(), days: z.number().int().min(1).max(365).default(90) }), req.body);
  const { workspace, user } = req.auth!;
  let repository = null;
  if (body.repository) {
    repository = await Repository.findOne({ ...visibleRepos(req.auth!), _id: body.repository }).lean();
    if (!repository) throw notFound('Repository');
    requireShared(repository, 'Reports can be read by'); // everyone in the workspace can open a report
  }
  const to = new Date();
  const report = await Report.create({
    workspace, repository: repository?._id, name: `${repository?.name ?? 'Security audit'} ${to.toISOString().slice(0, 10)}`, format: body.format, status: 'queued',
    periodStart: new Date(to.getTime() - body.days * 86_400_000), periodEnd: to, createdBy: user,
  });
  await enqueue({ type: 'report', report: report._id, workspace, repository: repository?._id });
  res.status(202).json({ id: String(report._id), status: report.status });
});

reports.get('/:id/download', async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const report = await Report.findOne({ _id: id, workspace: req.auth!.workspace }).select('+file');
  if (!report) throw notFound('Report');
  if (report.status !== 'ready') throw conflict(report.status === 'failed' ? 'This report could not be made. Create a new one.' : 'This report is still being made.');
  res.attachment(`repokavach-${report.name.replace(/[^\w.-]+/g, '-')}.${report.format.toLowerCase()}`);
  res.type(report.format === 'PDF' ? 'application/pdf' : 'text/csv').send(report.file);
});
