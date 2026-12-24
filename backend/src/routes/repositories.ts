import { Router } from 'express';
import type { InferSchemaType, Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Finding, Job, Repository, Scan } from '../models/index.js';
import { logActivity } from '../services/activity.js';
import { fetchBranches, fetchCommits, fetchRepo, parseRepoUrl } from '../services/github.js';
import { connectRepository } from '../services/scans.js';
import { ApiError, conflict, notFound } from '../utils/errors.js';
import { objectId, parse } from '../utils/validate.js';

export const repositories = Router();
repositories.use(requireAuth);
const developer = requireRole('Developer');
const link = z.object({ url: z.string().max(300) });

async function present(list: (InferSchemaType<typeof Repository.schema> & { _id: Types.ObjectId })[]) {
  const ids = list.map((r) => r._id);
  const [issues, latest] = await Promise.all([
    Finding.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { repository: { $in: ids }, status: 'open' } }, { $group: { _id: '$repository', n: { $sum: 1 } } }]),
    Scan.aggregate<{ _id: Types.ObjectId; status: string }>([{ $match: { repository: { $in: ids } } }, { $sort: { createdAt: -1 } }, { $group: { _id: '$repository', status: { $first: '$status' } } }]),
  ]);
  const issuesOf = new Map(issues.map((i) => [String(i._id), i.n]));
  const statusOf = new Map(latest.map((s) => [String(s._id), s.status]));
  return list.map((r) => ({
    id: String(r._id), name: r.name, owner: r.owner, language: r.language, branch: r.defaultBranch, private: r.private,
    lastScanAt: r.lastScanAt ?? null, score: r.score ?? null, status: statusOf.get(String(r._id)) ?? 'unscanned', openIssues: issuesOf.get(String(r._id)) ?? 0,
  }));
}

repositories.get('/', async (req, res) => {
  res.json(await present(await Repository.find({ workspace: req.auth!.workspace }).sort({ createdAt: -1 }).lean()));
});

repositories.post('/validate', developer, async (req, res) => {
  const { owner, name } = parseRepoUrl(parse(link, req.body).url);
  const repo = await fetchRepo(owner, name);
  const branches = await fetchBranches(repo.owner, repo.name, repo.defaultBranch);
  res.json({ owner: repo.owner, name: repo.name, language: repo.language, defaultBranch: repo.defaultBranch, branches: branches.map((b) => b.name) });
});

repositories.post('/', developer, async (req, res) => {
  const { owner, name } = parseRepoUrl(parse(link, req.body).url);
  const { workspace, user } = req.auth!;
  const { repository, created } = await connectRepository(workspace, owner, name);
  if (!created) throw conflict('That repository is already connected.');
  await logActivity(workspace, user, { type: 'repository', action: 'connected a new repository', target: `${repository.owner}/${repository.name}` });
  res.status(201).json((await present([repository.toObject()]))[0]);
});

repositories.get('/:id', async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const repo = await Repository.findOne({ _id: id, workspace: req.auth!.workspace }).lean();
  if (!repo) throw notFound('Repository');
  let github: { branches: unknown[]; commits: unknown[]; error: string | null };
  try {
    const [branches, commits] = await Promise.all([fetchBranches(repo.owner, repo.name, repo.defaultBranch), fetchCommits(repo.owner, repo.name)]);
    github = { branches, commits, error: null };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    github = { branches: [], commits: [], error: err.message }; // still show what RepoKavach has stored
  }
  res.json({ ...(await present([repo]))[0], scanCount: await Scan.countDocuments({ repository: repo._id }), github });
});

repositories.delete('/:id', developer, async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const { workspace, user } = req.auth!;
  const repo = await Repository.findOne({ _id: id, workspace }).lean();
  if (!repo) throw notFound('Repository');
  if (await Scan.exists({ repository: repo._id, status: { $in: ['queued', 'running'] } })) throw conflict('Cancel the running scan before removing this repository.');
  await Repository.deleteOne({ _id: repo._id });
  const scanIds = (await Scan.find({ repository: repo._id }).select('_id').lean()).map((s) => s._id);
  await Promise.all([Job.deleteMany({ scan: { $in: scanIds } }), Scan.deleteMany({ repository: repo._id }), Finding.deleteMany({ repository: repo._id })]);
  await logActivity(workspace, user, { type: 'repository', action: 'removed repository', target: `${repo.owner}/${repo.name}` });
  res.status(204).end();
});
