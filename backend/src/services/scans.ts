import type { InferSchemaType, Types } from 'mongoose';
import { Job, Repository, Scan, Workspace } from '../models/index.js';
import type { scanModules } from '../models/shared.js';
import { conflict } from '../utils/errors.js';
import { isDuplicate } from './accounts.js';
import { fetchRepo } from './github.js';

export const stageKeys = ['validate', 'source', 'secrets', 'dependencies', 'container', 'aggregate', 'risk', 'result'] as const;
export const finished = ['passed', 'warning', 'failed', 'error', 'cancelled'] as const;
/** Scans that ran completely and so have a score. */
export const completed = ['passed', 'warning', 'failed'] as const;

export async function connectRepository(workspace: Types.ObjectId, owner: string, name: string) {
  const { sizeKb: _size, ...info } = await fetchRepo(owner, name);
  const existing = await Repository.findOneAndUpdate({ workspace, githubId: info.githubId }, info, { returnDocument: 'after' });
  if (existing) return { repository: existing, created: false };
  try {
    return { repository: await Repository.create({ workspace, ...info }), created: true };
  } catch (err) {
    if (isDuplicate(err)) throw conflict('That repository is already connected.');
    throw err;
  }
}

export async function queueScan(input: {
  workspace: Types.ObjectId; repository: Types.ObjectId; branch: string; modules: (typeof scanModules)[number][];
  trigger: 'manual' | 'schedule'; requestedBy?: Types.ObjectId;
}) {
  const active = await Scan.exists({ repository: input.repository, status: { $in: ['queued', 'running'] } });
  if (active) throw conflict('A scan of this repository is already in progress.');
  const counter = await Workspace.findByIdAndUpdate(input.workspace, { $inc: { scanCounter: 1 } }, { returnDocument: 'after' });
  const scan = await Scan.create({ ...input, number: counter!.scanCounter, stages: stageKeys.map((key) => ({ key })) });
  await Job.create({ type: 'scan', scan: scan._id });
  return scan;
}

type ScanDoc = InferSchemaType<typeof Scan.schema>;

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
