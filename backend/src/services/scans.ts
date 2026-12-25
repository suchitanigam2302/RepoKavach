import type { InferSchemaType, QueryFilter, Types } from 'mongoose';
import { ApprovalReminder, Finding, Job, Pipeline, Repository, Scan, Workspace } from '../models/index.js';
import type { scanModules } from '../models/shared.js';
import { organizationOf } from '../models/tenant.js';
import { conflict } from '../utils/errors.js';
import { isDuplicate } from './accounts.js';
import { fetchRepo } from './github.js';
import { isDenied, tokenFor } from './githubAccess.js';
import { enqueue } from './jobs.js';
import { countScan, requireRepositoryRoom } from './plans.js';
import { visibleRepos, type Viewer } from './visibility.js';

export const stageKeys = ['validate', 'source', 'secrets', 'dependencies', 'container', 'aggregate', 'risk', 'result'] as const;
export const finished = ['passed', 'warning', 'failed', 'error', 'cancelled'] as const;
/** Scans that ran completely and so have a score. */
export const completed = ['passed', 'warning', 'failed'] as const;

/** Reads a repository from GitHub: with the access it was added with if it is connected, otherwise only if it is public. */
export async function readRepository(viewer: Viewer, owner: string, name: string) {
  const known = await Repository.findOne({ ...visibleRepos(viewer), owner, name, githubAccountId: { $ne: null } }).collation({ locale: 'en', strength: 2 }).lean();
  let token: string | undefined, lost: unknown;
  if (known) try { token = await tokenFor(known); } catch (err) { if (!isDenied(err)) throw err; lost = err; }
  try {
    return { info: await fetchRepo(owner, name, token), token, lost: Boolean(lost) };
  } catch (err) { throw lost ?? err; } // private, and the access has ended: say that
}

/** Adds a repository by its link. Private ones are added on the GitHub page. */
export async function connectRepository(viewer: Viewer, owner: string, name: string) {
  const { workspace, hidden } = viewer;
  const { info: { sizeKb: _size, ...info }, lost } = await readRepository(viewer, owner, name);
  // The same answer as for any other clash: it must not tell who keeps this repository to themselves.
  if (await Repository.exists({ workspace, githubId: info.githubId, _id: { $in: hidden } })) throw conflict('This repository cannot be added. It is already connected in another way.');
  const where = { workspace, githubId: info.githubId };
  // Its account is gone, but everyone can read it: from now on it is an ordinary public repository.
  if (lost && !info.private) await Repository.updateOne({ ...where, shared: { $ne: false } }, { $set: { githubAccountId: null, githubUser: null }, $unset: { webhook: 1 } });
  const existing = await Repository.findOneAndUpdate(where, info, { returnDocument: 'after' });
  if (existing) return { repository: existing, created: false };
  await requireRepositoryRoom(await organizationOf(workspace));
  try {
    return { repository: await Repository.create({ workspace, ...info }), created: true };
  } catch (err) {
    if (isDuplicate(err)) throw conflict('That repository is already connected.');
    throw err;
  }
}

export async function queueScan(input: {
  workspace: Types.ObjectId; repository: Types.ObjectId; branch: string; modules: (typeof scanModules)[number][];
  trigger: ScanDoc['trigger']; requestedBy?: Types.ObjectId;
  /** Scan exactly this commit instead of the newest one on the branch. */
  commit?: string;
}) {
  const active = await Scan.exists({ repository: input.repository, status: { $in: ['queued', 'running'] } });
  if (active) throw conflict('A scan of this repository is already in progress.');
  await countScan(await organizationOf(input.workspace));
  const counter = await Workspace.findByIdAndUpdate(input.workspace, { $inc: { scanCounter: 1 } }, { returnDocument: 'after' });
  const scan = await Scan.create({ ...input, number: counter!.scanCounter, stages: stageKeys.map((key) => ({ key })) });
  await enqueue({ type: 'scan', scan: scan._id, workspace: input.workspace, repository: input.repository });
  return scan;
}

type ScanDoc = InferSchemaType<typeof Scan.schema>;

/** Stops a waiting or running scan. False: it had already finished. */
export async function cancelScan(where: QueryFilter<ScanDoc>) {
  const scan = await Scan.findOneAndUpdate({ ...where, status: { $in: ['queued', 'running'] } }, { status: 'cancelled', finishedAt: new Date() });
  if (scan) await Job.updateOne({ scan: scan._id, status: 'queued' }, { status: 'cancelled', finishedAt: new Date(), nextAttemptAt: null });
  return Boolean(scan);
}

/** Deletes a repository with everything known about it. */
export async function removeRepository(repository: Types.ObjectId) {
  await Repository.deleteOne({ _id: repository });
  const scanIds = (await Scan.find({ repository }).select('_id').lean()).map((s) => s._id);
  await Promise.all([Job.deleteMany({ scan: { $in: scanIds } }), Scan.deleteMany({ repository }), Pipeline.deleteMany({ repository }), Finding.deleteMany({ repository }), ApprovalReminder.deleteMany({ repository })]);
}

export function presentScan(scan: ScanDoc & { _id: Types.ObjectId }, repository?: { owner: string; name: string } | null, withLogs = false) {
  return {
    id: `SCN-${scan.number}`, number: scan.number, repoId: String(scan.repository),
    repo: repository?.name ?? 'Removed repository', owner: repository?.owner ?? '',
    branch: scan.branch, commit: scan.commit?.slice(0, 7) ?? null, modules: scan.modules, trigger: scan.trigger, status: scan.status,
    createdAt: scan.createdAt, startedAt: scan.startedAt ?? null, finishedAt: scan.finishedAt ?? null,
    severityCounts: scan.severityCounts, score: scan.score ?? null, policyResults: scan.policyResults, error: scan.error ?? null,
    stages: scan.stages.map((s) => ({
      key: s.key, status: s.status, startedAt: s.startedAt ?? null, finishedAt: s.finishedAt ?? null, detail: s.detail, ...(withLogs && { log: s.log }),
    })),
  };
}
