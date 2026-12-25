import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Finding, Job, Repository, Scan } from '../models/index.js';
import { scanModules } from '../models/shared.js';
import { scanStatuses } from '../models/security.js';
import { logActivity } from '../services/activity.js';
import { parseRepoUrl } from '../services/github.js';
import { presentJob } from '../services/jobs.js';
import { cancelScan, connectRepository, presentScan, queueScan } from '../services/scans.js';
import { sarifOf } from '../services/sarif.js';
import { logName, visible, visibleRepos, type Viewer } from '../services/visibility.js';
import { sendCsv, toCsv } from '../utils/csv.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { contains } from '../utils/search.js';
import { branchName, objectId, pagination, parse } from '../utils/validate.js';
import { presentFinding } from './findings.js';

export const scans = Router();
scans.use(requireAuth);
const developer = requireRole('Developer');

const filters = pagination.extend({
  q: z.string().trim().max(100).default(''),
  status: z.enum(scanStatuses).optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  repository: objectId.optional(),
});

async function find(viewer: Viewer, query: unknown, limitOverride?: number) {
  const f = parse(filters, query);
  const repos = await Repository.find(visibleRepos(viewer)).select('name owner').lean();
  const names = new Map(repos.map((r) => [String(r._id), r]));
  const number = /^(?:scn-)?(\d{1,9})$/i.exec(f.q)?.[1];
  const matching = repos.filter((r) => contains(f.q).test(`${r.owner}/${r.name}`)).map((r) => r._id);
  const where = {
    ...visible(viewer),
    ...(f.status && { status: f.status }),
    ...(f.days && { createdAt: { $gte: new Date(Date.now() - f.days * 86_400_000) } }),
    ...(f.repository && { repository: f.repository }),
    ...(f.q && { $or: [{ repository: { $in: matching } }, ...(number ? [{ number: Number(number) }] : [])] }),
  };
  const limit = limitOverride ?? f.limit;
  const [items, total] = await Promise.all([
    Scan.find(where).select('-stages.log -findings').sort({ createdAt: -1 }).skip(limitOverride ? 0 : (f.page - 1) * f.limit).limit(limit).lean(),
    Scan.countDocuments(where),
  ]);
  return { items: items.map((s) => presentScan(s, names.get(String(s.repository)))), total };
}

scans.get('/', async (req, res) => {
  res.json(await find(req.auth!, req.query));
});

scans.get('/engine', (_req, res) => {
  res.json({ isolated: Boolean(env.SCANNER_IMAGE) });
});

scans.get('/export', async (req, res) => {
  const { items } = await find(req.auth!, req.query, 10_000);
  sendCsv(res, 'repokavach-scans.csv', toCsv(
    ['Scan', 'Repository', 'Branch', 'Commit', 'Started', 'Finished', 'Status', 'Score', 'Critical', 'High', 'Medium', 'Low'],
    items.map((s) => [s.id, `${s.owner}/${s.repo}`, s.branch, s.commit, s.startedAt, s.finishedAt, s.status, s.score, s.severityCounts?.critical, s.severityCounts?.high, s.severityCounts?.medium, s.severityCounts?.low]),
  ));
});

scans.post('/', developer, async (req, res) => {
  const body = parse(z.object({
    url: z.string().max(300),
    branch: branchName,
    modules: z.array(z.enum(scanModules)).min(1).max(scanModules.length),
  }), req.body);
  const { workspace, user } = req.auth!;
  const { owner, name } = parseRepoUrl(body.url);
  const { repository, created } = await connectRepository(req.auth!, owner, name);
  if (created) await logActivity(workspace, user, { type: 'repository', action: 'connected a new repository', target: logName(repository) });
  if (body.modules.includes('image') && !repository.image) throw badRequest('No Docker image is linked to this repository. An admin can link one on the repository page.');
  const scan = await queueScan({ workspace, repository: repository._id, branch: body.branch, modules: [...new Set(body.modules)], trigger: 'manual', requestedBy: user });
  await logActivity(workspace, user, { type: 'scan', action: 'started a security scan on', target: logName(repository, body.branch) });
  res.status(201).json(presentScan(scan.toObject(), repository));
});

async function findOne(viewer: Viewer, params: unknown) {
  const { id } = parse(z.object({ id: z.string().regex(/^SCN-\d{1,9}$/i, 'Invalid scan id') }), params);
  const scan = await Scan.findOne({ ...visible(viewer), number: Number(id.slice(4)) }).lean();
  if (!scan) throw notFound('Scan');
  return scan;
}

scans.get('/:id', async (req, res) => {
  const scan = await findOne(req.auth!, req.params);
  const [repository, job] = await Promise.all([Repository.findById(scan.repository).lean(), Job.findOne({ scan: scan._id }).lean()]);
  const found = await Finding.find({ _id: { $in: scan.findings } }).lean();
  const order = ['critical', 'high', 'medium', 'low'];
  const rank = (f: (typeof found)[number]) => (f.threat?.exploited ? 0 : 10) + order.indexOf(f.severity) - (f.threat?.epss ?? 0) / 2;
  res.json({
    ...presentScan(scan, repository, true),
    findings: found.sort((a, b) => rank(a) - rank(b)).slice(0, 200).map((f) => presentFinding(f, repository?.name)),
    findingCount: found.length,
    job: job && presentJob(job),
  });
});

/** The findings in the format that GitHub code scanning and most editors read. */
scans.get('/:id/sarif', async (req, res) => {
  const scan = await findOne(req.auth!, req.params);
  res.attachment(`SCN-${scan.number}.sarif`).type('application/sarif+json').send(JSON.stringify(await sarifOf(scan)));
});

scans.post('/:id/cancel', developer, async (req, res) => {
  const { workspace, user } = req.auth!;
  const scan = await findOne(req.auth!, req.params);
  if (!(await cancelScan({ _id: scan._id }))) throw conflict('This scan has already finished.');
  await logActivity(workspace, user, { type: 'scan', action: 'cancelled scan', target: `SCN-${scan.number}` });
  res.status(204).end();
});
