import { Router } from 'express';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Finding, Job, Repository, Scan } from '../models/index.js';
import { scanModules } from '../models/shared.js';
import { scanStatuses } from '../models/security.js';
import { logActivity } from '../services/activity.js';
import { parseRepoUrl } from '../services/github.js';
import { connectRepository, presentScan, queueScan } from '../services/scans.js';
import { sendCsv, toCsv } from '../utils/csv.js';
import { conflict, notFound } from '../utils/errors.js';
import { contains } from '../utils/search.js';
import { objectId, pagination, parse } from '../utils/validate.js';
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

async function find(workspace: Types.ObjectId, query: unknown, limitOverride?: number) {
  const f = parse(filters, query);
  const repos = await Repository.find({ workspace }).select('name owner').lean();
  const names = new Map(repos.map((r) => [String(r._id), r]));
  const number = /^(?:scn-)?(\d{1,9})$/i.exec(f.q)?.[1];
  const matching = repos.filter((r) => contains(f.q).test(`${r.owner}/${r.name}`)).map((r) => r._id);
  const where = {
    workspace,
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
  res.json(await find(req.auth!.workspace, req.query));
});

scans.get('/engine', (_req, res) => {
  res.json({ isolated: Boolean(env.SCANNER_IMAGE) });
});

scans.get('/export', async (req, res) => {
  const { items } = await find(req.auth!.workspace, req.query, 10_000);
  sendCsv(res, 'repokavach-scans.csv', toCsv(
    ['Scan', 'Repository', 'Branch', 'Commit', 'Started', 'Finished', 'Status', 'Score', 'Critical', 'High', 'Medium', 'Low'],
    items.map((s) => [s.id, `${s.owner}/${s.repo}`, s.branch, s.commit, s.startedAt, s.finishedAt, s.status, s.score, s.severityCounts?.critical, s.severityCounts?.high, s.severityCounts?.medium, s.severityCounts?.low]),
  ));
});

scans.post('/', developer, async (req, res) => {
  const body = parse(z.object({
    url: z.string().max(300),
    branch: z.string().min(1).max(255).regex(/^(?!-)[^\s~^:?*[\\\p{Cc}]+$/u, 'Invalid branch name'),
    modules: z.array(z.enum(scanModules)).min(1).max(4),
  }), req.body);
  const { workspace, user } = req.auth!;
  const { owner, name } = parseRepoUrl(body.url);
  const { repository, created } = await connectRepository(workspace, owner, name);
  if (created) await logActivity(workspace, user, { type: 'repository', action: 'connected a new repository', target: `${repository.owner}/${repository.name}` });
  const scan = await queueScan({ workspace, repository: repository._id, branch: body.branch, modules: [...new Set(body.modules)], trigger: 'manual', requestedBy: user });
  await logActivity(workspace, user, { type: 'scan', action: 'started a security scan on', target: `${repository.owner}/${repository.name}@${body.branch}` });
  res.status(201).json(presentScan(scan.toObject(), repository));
});

async function findOne(workspace: Types.ObjectId, params: unknown) {
  const { id } = parse(z.object({ id: z.string().regex(/^SCN-\d{1,9}$/i, 'Invalid scan id') }), params);
  const scan = await Scan.findOne({ workspace, number: Number(id.slice(4)) }).lean();
  if (!scan) throw notFound('Scan');
  return scan;
}

scans.get('/:id', async (req, res) => {
  const scan = await findOne(req.auth!.workspace, req.params);
  const repository = await Repository.findById(scan.repository).lean();
  const found = await Finding.find({ _id: { $in: scan.findings } }).lean();
  const order = ['critical', 'high', 'medium', 'low'];
  res.json({
    ...presentScan(scan, repository, true),
    findings: found.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity)).slice(0, 200).map((f) => presentFinding(f, repository?.name)),
    findingCount: found.length,
  });
});

scans.post('/:id/cancel', developer, async (req, res) => {
  const { workspace, user } = req.auth!;
  const scan = await findOne(workspace, req.params);
  const cancelled = await Scan.findOneAndUpdate({ _id: scan._id, status: { $in: ['queued', 'running'] } }, { status: 'cancelled', finishedAt: new Date() });
  if (!cancelled) throw conflict('This scan has already finished.');
  await Job.updateOne({ scan: scan._id, status: 'queued' }, { status: 'done' });
  await logActivity(workspace, user, { type: 'scan', action: 'cancelled scan', target: `SCN-${scan.number}` });
  res.status(204).end();
});
