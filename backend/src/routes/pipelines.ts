import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Pipeline, Repository, Scan, User } from '../models/index.js';
import { pipelineStatuses } from '../models/pipeline.js';
import { logActivity } from '../services/activity.js';
import { approvalStates, inState, remindersFor } from '../services/approvals.js';
import { fetchHead } from '../services/github.js';
import { tokenFor } from '../services/githubAccess.js';
import { approve, findPipeline, pipelineId, presentPipeline, recordChange, reject, release, rescan, type PipelineDoc } from '../services/pipelines.js';
import { requireShared, visible, visibleRepos } from '../services/visibility.js';
import { notFound } from '../utils/errors.js';
import { branchName, commitSha, objectId, pagination, parse } from '../utils/validate.js';

export const pipelines = Router();
pipelines.use(requireAuth);
const developer = requireRole('Developer');
const admin = requireRole('Admin');

const load = (req: Request) => {
  const { id } = parse(z.object({ id: z.string().regex(/^PL-\d{1,9}$/i, 'Invalid pipeline id') }), req.params);
  return findPipeline(req.auth!, Number(id.slice(3)));
};
const actorOf = async (req: Request) => ({ user: req.auth!.user, name: (await User.findById(req.auth!.user).select('name').lean())?.name ?? 'Unknown' });
const present = async (p: PipelineDoc) => presentPipeline(p, await Repository.findById(p.repository).lean());

pipelines.get('/', async (req, res) => {
  const f = parse(pagination.extend({ status: z.enum(pipelineStatuses).optional(), repository: objectId.optional(), approval: z.enum(approvalStates).optional() }), req.query);
  const where = { ...visible(req.auth!), ...(f.status && { status: f.status }), ...(f.repository && { repository: f.repository }), ...(f.approval && { status: 'approval' as const, ...inState('deadline', f.approval) }) };
  const [items, total, repos] = await Promise.all([
    Pipeline.find(where).select('-events -scans').sort({ _id: -1 }).skip((f.page - 1) * f.limit).limit(f.limit).lean(),
    Pipeline.countDocuments(where),
    Repository.find(visibleRepos(req.auth!)).select('name owner').lean(),
  ]);
  const names = new Map(repos.map((r) => [String(r._id), r]));
  res.json({ items: items.map((p) => presentPipeline(p as PipelineDoc, names.get(String(p.repository)))), total });
});

/** Runs the workflow for the newest commit of a branch, without waiting for a GitHub event. */
pipelines.post('/', developer, async (req, res) => {
  const body = parse(z.object({ repository: objectId, branch: branchName }), req.body);
  const { workspace, user } = req.auth!;
  const repository = await Repository.findOne({ ...visibleRepos(req.auth!), _id: body.repository }).lean();
  if (!repository) throw notFound('Repository');
  requireShared(repository, 'A pipeline needs the approval of');
  const head = await fetchHead(repository.owner, repository.name, body.branch, await tokenFor(repository));
  const p = await recordChange(repository, { trigger: 'manual', branch: body.branch, ...head, at: new Date(), actor: (await actorOf(req)).name });
  await logActivity(workspace, user, { type: 'scan', action: 'started pipeline', target: `${pipelineId(p!)} · ${repository.owner}/${repository.name}@${body.branch}`.slice(0, 300) });
  res.status(201).json(presentPipeline(p!, repository));
});

pipelines.get('/:id', async (req, res) => {
  const p = await load(req);
  const scans = await Scan.find({ _id: { $in: p.scans } }).select('number status commit').sort({ number: 1 }).lean();
  const current = scans.find((s) => String(s._id) === String(p.scan));
  res.json({
    ...(await present(p)), scanId: current ? `SCN-${current.number}` : null,
    scans: scans.map((s) => ({ id: `SCN-${s.number}`, status: s.status, commit: s.commit?.slice(0, 7) ?? null })),
    reminders: await remindersFor({ pipeline: p._id }),
    events: p.events.map((e) => ({ at: e.at, actor: e.actor, message: e.message })),
  });
});

const decision = z.object({ commit: commitSha });

pipelines.post('/:id/approve', admin, async (req, res) => {
  const { commit, note } = parse(decision.extend({ note: z.string().trim().max(500).default('') }), req.body);
  res.json(await present(await approve(await load(req), commit, note, await actorOf(req))));
});

pipelines.post('/:id/reject', admin, async (req, res) => {
  const { commit, reason } = parse(decision.extend({ reason: z.string().trim().min(3, 'Say briefly why').max(500) }), req.body);
  res.json(await present(await reject(await load(req), commit, reason, await actorOf(req))));
});

pipelines.post('/:id/release', developer, async (req, res) => {
  const { commit } = parse(decision, req.body);
  res.json(await present(await release(await load(req), commit, await actorOf(req))));
});

pipelines.post('/:id/rescan', developer, async (req, res) => {
  const { commit } = parse(decision, req.body);
  res.json(await present(await rescan(await load(req), commit, await actorOf(req))));
});
