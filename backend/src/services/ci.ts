import type { InferSchemaType, Types } from 'mongoose';
import { env } from '../config/env.js';
import { Finding, Repository, Scan } from '../models/index.js';
import { mandatorySeverities, modulesFor } from '../models/shared.js';
import { conflict } from '../utils/errors.js';
import { logActivity } from './activity.js';
import type { KeyAuth } from './apiKeys.js';
import { completed, connectRepository, finished, queueScan } from './scans.js';
import { logName } from './visibility.js';

type ScanDoc = InferSchemaType<typeof Scan.schema> & { _id: Types.ObjectId };
/** policies: the verdict of the workspace's policies. new: only critical and high findings that the default branch does not have. */
export const gates = ['policies', 'new'] as const;
export type Gate = (typeof gates)[number];

/** Scans one commit for a build server. If somebody already scans exactly this commit completely, that scan is used. */
export async function startCiScan(ci: KeyAuth, input: { owner: string; name: string; branch: string; commit: string }) {
  const { repository, created } = await connectRepository(ci, input.owner, input.name);
  if (created) await logActivity(ci.workspace, null, { type: 'repository', action: 'connected a new repository for a build server:', target: logName(repository) });
  const modules = modulesFor(repository);
  const active = await Scan.findOne({ repository: repository._id, status: { $in: ['queued', 'running'] } }).lean();
  if (active) {
    if (active.commit === input.commit && active.branch === input.branch && modules.every((m) => active.modules.includes(m))) return active;
    throw conflict('Another scan of this repository is in progress.');
  }
  const scan = await queueScan({ workspace: ci.workspace, repository: repository._id, branch: input.branch, commit: input.commit, modules, trigger: 'ci' });
  await logActivity(ci.workspace, null, { type: 'scan', action: `started a scan for the build server “${ci.name}” on`, target: logName(repository, input.branch) });
  return scan.toObject() as ScanDoc;
}

/** The result as a build server needs it. `passed` is null until the scan has ended, and stays null if it gave no result. */
export async function ciResult(scan: ScanDoc, gate: Gate) {
  const repository = await Repository.findById(scan.repository).select('defaultBranch').lean();
  const main = repository?.defaultBranch;
  const isDone = (finished as readonly string[]).includes(scan.status);
  const hasResult = (completed as readonly string[]).includes(scan.status);
  const serious = hasResult ? await Finding.find({ _id: { $in: scan.findings }, status: { $ne: 'ignored' }, severity: { $in: mandatorySeverities } }).select('title severity file line branch firstScan').limit(5000).lean() : [];
  // On the default branch itself, new means that this scan was the first to see it.
  const added = serious.filter((f) => (scan.branch === main ? f.firstScan?.equals(scan._id) : f.branch !== main));
  const compared = scan.branch === main || Boolean(await Scan.exists({ repository: scan.repository, branch: main, status: { $in: completed } }));
  const failedPolicies = scan.policyResults.filter((r) => !r.passed && r.blocking).map((r) => `${r.policy}: ${r.detail}`);
  return {
    id: `SCN-${scan.number}`, status: scan.status, finished: isDone, gate, passed: !hasResult ? null : gate === 'new' ? added.length === 0 : scan.status !== 'failed',
    score: scan.score ?? null, severityCounts: scan.severityCounts ?? null, error: scan.error ?? null, url: `${env.APP_URL.replace(/\/$/, '')}/scans/SCN-${scan.number}`,
    failedPolicies, newFindings: added.length, compared,
    findings: (gate === 'new' ? added : serious).slice(0, 20).map((f) => ({ severity: f.severity, title: f.title, file: f.file, line: f.line ?? null })),
  };
}

/** The same as lines of text, for shell scripts without a JSON parser. */
export function ciText(r: Awaited<ReturnType<typeof ciResult>>) {
  const oneLine = (text: string) => text.replace(/[\p{Cc}\s]+/gu, ' ').trim(); // titles and file names come from the scanned code
  const summary = !r.finished ? `${r.id} is ${r.status}.`
    : r.passed === null ? `${r.id} gave no result: ${r.error ?? `it was ${r.status}`}`
    : `${r.id}: score ${r.score}, ${r.severityCounts?.critical ?? 0} critical, ${r.severityCounts?.high ?? 0} high, ${r.newFindings} of them new.`;
  const reasons = !r.finished || r.passed === null ? [] : [
    ...(r.gate === 'new' ? (r.compared ? [] : ['The default branch has not been scanned yet, so every finding counts as new.']) : r.failedPolicies.map((p) => `Not met: ${p}`)),
    ...(r.passed ? [] : r.findings.map((f) => `${f.severity}: ${f.title} (${f.file}${f.line ? `:${f.line}` : ''})`)),
  ];
  return [`id=${r.id}`, `state=${!r.finished ? 'waiting' : r.passed === null ? 'error' : r.passed ? 'passed' : 'failed'}`, `url=${r.url}`, `message=${oneLine(summary)}`, ...reasons.map((x) => `message=${oneLine(x)}`)].join('\n') + '\n';
}
