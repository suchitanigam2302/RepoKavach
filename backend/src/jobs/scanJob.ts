import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Types } from 'mongoose';
import { databaseGone } from '../config/db.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Finding, Policy, Repository, Scan } from '../models/index.js';
import { mandatorySeverities } from '../models/shared.js';
import { finalize, type RawFinding } from '../scanners/normalize.js';
import { bandit, cloneRepo, gitleaks, semgrep, trivyConfig, trivyDependencies, trivyImage, type ToolResult, type Workspace } from '../scanners/tools.js';
import { requireDocker } from '../services/docker.js';
import { fetchRepo } from '../services/github.js';
import { newTokenFor } from '../services/githubAccess.js';
import { dropToken } from '../services/githubApp.js';
import { historyEntry } from '../services/closures.js';
import { announceScan } from '../services/notify.js';
import { ensureDefaultPolicies, evaluatePolicy } from '../services/policies.js';
import type { stageKeys } from '../services/scans.js';
import { countSeverities, scoreOf } from '../services/scoring.js';
import { lookupThreats } from '../services/threats.js';
import { isTemporary } from '../utils/errors.js';

type StageKey = (typeof stageKeys)[number];
const MAX_REPO_KB = 500 * 1024;
const MAX_FINDINGS = 5000;

const LEFTOVER_MS = 6 * 60 * 60_000; // no scan takes this long
/** Deletes downloaded code that a crashed worker left behind. */
export async function removeLeftovers(toolDir: string, now = Date.now()) {
  const work = path.join(toolDir, 'work');
  for (const name of await readdir(work).catch(() => [] as string[])) {
    const folder = path.join(work, name);
    if (name.startsWith('scan-') && ((await stat(folder).catch(() => null))?.mtimeMs ?? now) < now - LEFTOVER_MS) await rm(folder, { recursive: true, force: true }).catch((err) => logger.warn({ err }, 'Could not delete old downloaded code'));
  }
}

/** Why a run stops although nobody cancelled the scan. It gives no result, and another run does the work again. */
export class Interrupted extends Error {}

/** Ends a scan without a verdict. False: it had already ended. */
export async function failScan(scanId: Types.ObjectId, error: string) {
  const { modifiedCount } = await Scan.updateOne({ _id: scanId, status: { $in: ['queued', 'running'] } }, { $set: { status: 'error', error, finishedAt: new Date() } });
  await Scan.updateOne({ _id: scanId }, { $set: { 'stages.$[stopped].status': 'failed', 'stages.$[stopped].finishedAt': new Date(), 'stages.$[stopped].detail': error } }, { arrayFilters: [{ 'stopped.status': 'running' }] });
  await Scan.updateOne({ _id: scanId, 'stages.key': 'result' }, { $set: { 'stages.$.status': 'failed', 'stages.$.detail': 'No verdict: the scan did not finish.' } });
  return modifiedCount > 0;
}

/**
 * Runs one scan from start to finish. A scan gets a verdict only if every chosen scanner finished.
 * It throws, and leaves the scan running, only if it should run again. `last`: there is no other attempt, so a temporary problem is the result.
 */
export async function runScan(scanId: Types.ObjectId, toolDir: string, signal: AbortSignal, last = true) {
  const again = (err: unknown) => databaseGone(err) || signal.reason instanceof Interrupted || (!last && isTemporary(err));
  const scan = await Scan.findOneAndUpdate(
    { _id: scanId, status: { $in: ['queued', 'running'] } },
    { $set: { status: 'running', startedAt: new Date(), 'stages.$[].status': 'pending', 'stages.$[].detail': '', 'stages.$[].log': '' } },
    { returnDocument: 'after' },
  ).lean();
  if (!scan) return;
  const repository = await Repository.findOne({ _id: scan.repository, workspace: scan.workspace }).lean();
  if (!repository) return;

  await mkdir(path.join(toolDir, 'work'), { recursive: true });
  const root = await mkdtemp(path.join(toolDir, 'work', 'scan-'));
  const ws: Workspace = { image: env.SCANNER_IMAGE, toolDir, root, repo: path.join(root, 'repo'), temp: path.join(root, 'tmp'), signal };
  await mkdir(ws.temp);

  const setStage = (key: StageKey, values: Record<string, unknown>) =>
    Scan.updateOne({ _id: scanId, 'stages.key': key }, { $set: Object.fromEntries(Object.entries(values).map(([k, v]) => [`stages.$.${k}`, v])) });
  const stage = async <T>(key: StageKey, work: () => Promise<{ detail: string; log?: string; value: T }>): Promise<T> => {
    signal.throwIfAborted();
    await setStage(key, { status: 'running', startedAt: new Date() });
    try {
      const { detail, log = '', value } = await work();
      signal.throwIfAborted(); // it may have lost the scan meanwhile
      await setStage(key, { status: 'success', finishedAt: new Date(), detail, log: log.replaceAll(root, '').slice(-50_000) });
      return value;
    } catch (err) {
      if (databaseGone(err) || signal.reason instanceof Interrupted) throw err;
      const message = (err as Error).message.replaceAll(root, '').slice(0, 1000);
      await setStage(key, { status: 'failed', finishedAt: new Date(), detail: message });
      throw new Error(message, { cause: err });
    }
  };
  const scanners = (key: StageKey, enabled: boolean, tools: [string, (w: Workspace) => Promise<ToolResult>][]) =>
    enabled
      ? stage(key, async () => {
          const found: RawFinding[] = [];
          const parts: string[] = [];
          let log = '';
          for (const [name, tool] of tools) {
            const result = await tool(ws);
            found.push(...result.findings);
            parts.push(`${name}: ${result.findings.length} findings${result.note ? ` (${result.note})` : ''}`);
            log += `== ${name}\n${result.log}\n`;
          }
          return { detail: parts.join(', '), log, value: found };
        })
      : setStage(key, { status: 'skipped', detail: 'Not selected for this scan.' }).then(() => [] as RawFinding[]);

  try {
    const commit = await stage('validate', async () => {
      const token = await newTokenFor(repository); // for this repository and this download only
      try {
        const info = await fetchRepo(repository.owner, repository.name, token);
        if (token && info.githubId !== repository.githubId) throw new Error('Another repository has this name on GitHub now. Add it again.');
        if (info.sizeKb > MAX_REPO_KB) throw new Error('This repository is larger than the 500 MB limit.');
        const commit = await cloneRepo({ ...ws, token }, info.owner, info.name, scan.branch, scan.commit);
        await Scan.updateOne({ _id: scanId }, { commit });
        return { detail: `Downloaded ${info.owner}/${info.name}@${scan.branch} (commit ${commit.slice(0, 7)}).`, value: commit };
      } finally { if (token) await dropToken(token); }
    });

    const on = (m: (typeof scan.modules)[number]) => scan.modules.includes(m);
    const image = async (w: Workspace) => {
      if (!repository.image) throw new Error('No Docker image is linked to this repository any more.');
      await requireDocker(scan.workspace);
      return trivyImage(w, repository.image, commit);
    };
    // One after another: running all scanners at once needs too much memory for a small machine.
    const raw = [
      ...(await scanners('source', on('sast'), [['Semgrep', semgrep], ['Bandit', bandit]])),
      ...(await scanners('secrets', on('secrets'), [['Gitleaks', gitleaks]])),
      ...(await scanners('dependencies', on('sca'), [['Trivy', trivyDependencies]])),
      ...(await scanners('container', on('iac') || on('image'), [...(on('iac') ? [['Trivy', trivyConfig] as [string, typeof trivyConfig]] : []), ...(on('image') ? [['Image', image] as [string, typeof image]] : [])])),
    ];

    const active = await stage('aggregate', async () => {
      const found = finalize(raw, lineReader(ws.repo));
      if (found.length > MAX_FINDINGS) throw new Error(`More than ${MAX_FINDINGS} findings. Narrow the scan to fewer modules.`);
      const saved = await saveFindings(scan, found, repository.defaultBranch);
      return { detail: `${found.length} unique findings, ${saved.added} new, ${saved.resolved} no longer present.`, value: saved.active };
    });

    const counts = countSeverities(active);
    const score = scoreOf(counts);
    const results = await stage('risk', async () => {
      await ensureDefaultPolicies(scan.workspace);
      const policies = await Policy.find({ workspace: scan.workspace, enabled: true }).sort({ createdAt: 1, _id: 1 }).lean();
      const value = policies.map((p) => evaluatePolicy(p, active));
      const failed = value.filter((r) => !r.passed);
      return { detail: `Score ${score}. ${failed.length ? `Not met: ${failed.map((r) => `${r.policy} (${r.detail})`).join('; ')}.` : 'All policies met.'}`, value };
    });

    const status = results.some((r) => !r.passed && r.blocking) ? 'failed' : results.some((r) => !r.passed) ? 'warning' : 'passed';
    const text = { passed: 'Passed: every policy is met.', warning: 'Passed with warnings.', failed: 'Failed: a blocking policy is not met.' }[status];
    signal.throwIfAborted();
    const now = new Date();
    const done = await Scan.findOneAndUpdate({ _id: scanId, status: 'running' }, { $set: { status, score, severityCounts: counts, policyResults: results, finishedAt: now } });
    if (!done) return;
    await setStage('result', { status: status === 'failed' ? 'failed' : 'success', startedAt: now, finishedAt: now, detail: text });
    // Automatic scans of other branches say nothing about the main code.
    const isMainScore = scan.trigger === 'manual' || scan.branch === repository.defaultBranch;
    await Repository.updateOne({ _id: repository._id }, { lastScanAt: now, ...(isMainScore && { score }) });
  } catch (err) {
    if (again(err)) throw err; // not a result: see runJob.ts
    logger.warn({ err, scan: String(scanId) }, 'Scan did not finish');
    await failScan(scanId, (err as Error).message);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch((err) => logger.error({ err }, 'Could not delete the downloaded code'));
  }
  await announceScan(scanId);
}

/** Reads single lines, for recognising a finding after the code around it moves. */
function lineReader(repo: string) {
  const files = new Map<string, string[]>();
  return (file: string, line: number) => {
    if (!files.has(file)) {
      const full = path.resolve(repo, file);
      let lines: string[] = [];
      if (full.startsWith(repo + path.sep)) try { lines = readFileSync(full, 'utf8').split('\n'); } catch { /* unreadable: fall back to the rule and file */ }
      files.set(file, lines);
    }
    return files.get(file)![line - 1]?.trim() ?? '';
  };
}

async function saveFindings(scan: { _id: Types.ObjectId; organization: Types.ObjectId; workspace: Types.ObjectId; repository: Types.ObjectId; branch: string; modules: string[] }, found: ReturnType<typeof finalize>, defaultBranch: string) {
  const { repository, workspace, branch } = scan;
  const now = new Date();
  const before = new Map((await Finding.find({ repository }).select('fingerprint branch status').lean()).map((f) => [f.fingerprint, f]));
  // Still open on the default branch: it stays there, so fixing it on another branch does not close it.
  const branchOf = (fingerprint: string) => {
    const known = before.get(fingerprint);
    return known?.branch === defaultBranch && known.status !== 'resolved' ? defaultBranch : branch;
  };
  const threats = await lookupThreats(found.flatMap((f) => f.cve ?? []));
  if (found.length) {
    await Finding.bulkWrite(found.map(({ identity: _identity, effort, suggestedFix, steps, ...f }) => ({
      updateOne: {
        filter: { repository, fingerprint: f.fingerprint },
        update: {
          $set: { ...f, title: f.title.slice(0, 500), ...(f.cve && threats && { threat: threats.get(f.cve) }), workspace, branch: branchOf(f.fingerprint), lastScan: scan._id, 'remediation.effort': effort, 'remediation.suggestedFix': suggestedFix, 'remediation.steps': steps },
          $setOnInsert: { organization: scan.organization, firstScan: scan._id, status: 'open' as const, 'remediation.status': 'unresolved' as const },
        },
        upsert: true,
      },
    })));
  }
  const fingerprints = found.map((f) => f.fingerprint);
  // Marked resolved, but still in the code: open it again.
  await Finding.updateMany({ repository, fingerprint: { $in: fingerprints }, status: 'resolved' }, {
    $set: { status: 'open', 'remediation.status': 'unresolved', 'remediation.reopenedAt': now, 'remediation.closure': null }, $unset: { resolvedAt: 1 },
    $push: { 'remediation.history': historyEntry({ actor: 'System', action: 'reopened', comment: 'A scan found this again.' }) },
  });
  // Not seen any more by a scanner that ran on the same branch: fixed.
  const ran = [
    ...(scan.modules.includes('sast') ? [{ scanner: 'semgrep' as const }, { scanner: 'bandit' as const }] : []),
    ...(scan.modules.includes('secrets') ? [{ scanner: 'gitleaks' as const }] : []),
    ...(scan.modules.includes('sca') ? [{ scanner: 'trivy' as const, cve: { $exists: true } }] : []),
    ...(scan.modules.includes('iac') ? [{ scanner: 'trivy' as const, cve: { $exists: false } }] : []),
    ...(scan.modules.includes('image') ? [{ scanner: 'trivy-image' as const }] : []),
  ];
  const gone = { repository, branch, status: 'open' as const, fingerprint: { $nin: fingerprints }, $or: ran };
  // Critical and high findings are gone from the code now, but still need approved evidence.
  await Finding.updateMany({ ...gone, severity: { $nin: mandatorySeverities }, 'remediation.status': { $in: ['unresolved', 'in-progress', 'rejected'] } }, { $set: { 'remediation.status': 'resolved' } });
  const resolved = await Finding.updateMany(gone, { $set: { status: 'resolved', resolvedAt: now } });
  const saved = await Finding.find({ repository, fingerprint: { $in: fingerprints } }).select('severity scanner publishedAt cve threat status').lean();
  await Scan.updateOne({ _id: scan._id }, { findings: saved.map((f) => f._id) });
  return { added: fingerprints.filter((f) => !before.has(f)).length, resolved: resolved.modifiedCount, active: saved.filter((f) => f.status !== 'ignored') };
}
