import { Router, type Request } from 'express';
import type { InferSchemaType, Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Finding, Repository, Scan } from '../models/index.js';
import { logActivity } from '../services/activity.js';
import { fetchBranches, fetchCommits, parseRepoUrl } from '../services/github.js';
import { requireDocker } from '../services/docker.js';
import { tokenFor } from '../services/githubAccess.js';
import { nextRun } from '../services/scanSchedule.js';
import { connectRepository, readRepository, removeRepository } from '../services/scans.js';
import { logName, requireShared, visibleRepos } from '../services/visibility.js';
import { findImage, imageName } from '../scanners/docker.js';
import { env } from '../config/env.js';
import { encrypt, randomToken } from '../utils/crypto.js';
import { ApiError, conflict, forbidden, notFound } from '../utils/errors.js';
import { objectId, parse } from '../utils/validate.js';

export const repositories = Router();
repositories.use(requireAuth);
const developer = requireRole('Developer');
/** A repository that somebody keeps to themselves does not exist for others, whatever they ask. */
repositories.param('id', (req, _res, next, id) => next(req.auth!.hidden.some((h) => String(h) === String(id).toLowerCase()) ? notFound('Repository') : undefined));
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
    id: String(r._id), name: r.name, owner: r.owner, language: r.language, branch: r.defaultBranch, private: r.private, shared: r.shared !== false,
    source: !r.githubAccountId ? 'link' : r.githubUser ? 'personal' : 'organization', image: r.image ?? null,
    schedule: r.schedule?.every ? { every: r.schedule.every, nextAt: r.schedule.nextAt ?? null } : null,
    lastScanAt: r.lastScanAt ?? null, score: r.score ?? null, status: statusOf.get(String(r._id)) ?? 'unscanned', openIssues: issuesOf.get(String(r._id)) ?? 0,
  }));
}

repositories.get('/', async (req, res) => {
  res.json(await present(await Repository.find(visibleRepos(req.auth!)).sort({ createdAt: -1 }).lean()));
});

repositories.post('/validate', developer, async (req, res) => {
  const { owner, name } = parseRepoUrl(parse(link, req.body).url);
  const { info: repo, token } = await readRepository(req.auth!, owner, name);
  const branches = await fetchBranches(repo.owner, repo.name, repo.defaultBranch, token);
  res.json({ owner: repo.owner, name: repo.name, language: repo.language, defaultBranch: repo.defaultBranch, branches: branches.map((b) => b.name) });
});

repositories.post('/', developer, async (req, res) => {
  const { owner, name } = parseRepoUrl(parse(link, req.body).url);
  const { workspace, user } = req.auth!;
  const { repository, created } = await connectRepository(req.auth!, owner, name);
  if (!created) throw conflict('That repository is already connected.');
  await logActivity(workspace, user, { type: 'repository', action: 'connected a new repository', target: logName(repository) });
  res.status(201).json((await present([repository.toObject()]))[0]);
});

repositories.get('/:id', async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const repo = await Repository.findOne({ _id: id, workspace: req.auth!.workspace }).lean();
  if (!repo) throw notFound('Repository');
  let github: { branches: unknown[]; commits: unknown[]; error: string | null };
  try {
    const token = await tokenFor(repo);
    const [branches, commits] = await Promise.all([fetchBranches(repo.owner, repo.name, repo.defaultBranch, token), fetchCommits(repo.owner, repo.name, token)]);
    github = { branches, commits, error: null };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    github = { branches: [], commits: [], error: err.message }; // still show what RepoKavach has stored
  }
  res.json({ ...(await present([repo]))[0], scanCount: await Scan.countDocuments({ repository: repo._id }), github,
    mine: Boolean(repo.githubUser?.equals(req.auth!.user)), webhook: { enabled: Boolean(repo.webhook?.enabledAt), managed: Boolean(repo.githubAccountId), lastEventAt: repo.webhook?.lastEventAt ?? null } });
});

/** Admins decide about automatic pipelines, and people about the repositories of their own account. */
async function forAutomation(req: Request) {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const { workspace, user, role } = req.auth!;
  const repo = await Repository.findOne({ _id: id, workspace }).lean();
  if (!repo) throw notFound('Repository');
  if (role !== 'Admin' && !repo.githubUser?.equals(user)) throw forbidden();
  return repo;
}

/** Events of the GitHub App need no further setup. Other repositories get a secret for a webhook, shown once; calling this again replaces it. */
repositories.post('/:id/webhook', developer, async (req, res) => {
  const { _id, workspace, ...repo } = await forAutomation(req);
  requireShared(repo, 'A pipeline needs the approval of');
  const secret = repo.githubAccountId ? null : randomToken();
  await Repository.updateOne({ _id, workspace }, { webhook: { ...(secret && { secret: encrypt(secret) }), enabledAt: new Date() } });
  await logActivity(workspace, req.auth!.user, { type: 'integration', action: 'turned on automatic pipelines for', target: logName(repo) });
  res.status(201).json(secret ? { url: `${env.APP_URL.replace(/\/$/, '')}/api/v1/webhooks/github/${String(_id)}`, secret } : { url: null, secret: null });
});

repositories.delete('/:id/webhook', developer, async (req, res) => {
  const repo = await forAutomation(req);
  await Repository.updateOne({ _id: repo._id }, { $unset: { webhook: 1 } });
  await logActivity(repo.workspace, req.auth!.user, { type: 'integration', action: 'turned off automatic pipelines for', target: logName(repo) });
  res.status(204).end();
});

/** Scans the default branch once a day or week, so that newly published vulnerabilities are found in code that does not change. */
repositories.put('/:id/schedule', developer, async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const { every } = parse(z.object({ every: z.enum(['off', 'daily', 'weekly']) }), req.body);
  const { workspace, user } = req.auth!;
  const schedule = every === 'off' ? null : { every, nextAt: nextRun('daily') };
  const repo = await Repository.findOneAndUpdate({ _id: id, workspace }, schedule ? { $set: { schedule } } : { $unset: { schedule: 1 } }).lean();
  if (!repo) throw notFound('Repository');
  await logActivity(workspace, user, { type: 'repository', action: every === 'off' ? 'turned off scheduled scans of' : `turned on ${every} scans of`, target: logName(repo) });
  res.json({ schedule });
});

/** Links an image of this server's Docker. From then on it can be scanned, and every pipeline of the repository has to. */
repositories.put('/:id/image', requireRole('Admin'), async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const { image } = parse(z.object({ image: z.string().trim().max(255).regex(imageName, 'Enter an image with its tag, such as shop:1.4') }), req.body);
  const { workspace, user } = req.auth!;
  await requireDocker(workspace);
  if (!(await findImage(image))) throw notFound('Image');
  const repo = await Repository.findOneAndUpdate({ _id: id, workspace }, { image }).lean();
  if (!repo) throw notFound('Repository');
  await logActivity(workspace, user, { type: 'repository', action: `linked the Docker image ${image} to`, target: logName(repo) });
  res.status(204).end();
});

/** Works without Docker, so that a repository is never stuck with an image nobody can scan. */
repositories.delete('/:id/image', requireRole('Admin'), async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const { workspace, user } = req.auth!;
  const repo = await Repository.findOneAndUpdate({ _id: id, workspace, image: { $ne: null } }, { $unset: { image: 1 } }).lean();
  if (!repo) throw notFound('Linked image');
  await logActivity(workspace, user, { type: 'repository', action: `unlinked the Docker image ${repo.image} from`, target: logName(repo) });
  res.status(204).end();
});

repositories.delete('/:id', developer, async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const { workspace, user } = req.auth!;
  const repo = await Repository.findOne({ _id: id, workspace }).lean();
  if (!repo) throw notFound('Repository');
  if (await Scan.exists({ repository: repo._id, status: { $in: ['queued', 'running'] } })) throw conflict('Cancel the running scan before removing this repository.');
  await removeRepository(repo._id);
  await logActivity(workspace, user, { type: 'repository', action: 'removed repository', target: logName(repo) });
  res.status(204).end();
});
