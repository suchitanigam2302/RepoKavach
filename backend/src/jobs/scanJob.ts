import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Finding, Policy, Repository, Scan } from '../models/index.js';
import { finalize, type RawFinding } from '../scanners/normalize.js';
import { bandit, cloneRepo, gitleaks, semgrep, trivyConfig, trivyDependencies, type ToolResult, type Workspace } from '../scanners/tools.js';
import { fetchRepo } from '../services/github.js';
import { announceScan } from '../services/notify.js';
import { ensureDefaultPolicies, evaluatePolicy } from '../services/policies.js';
import type { stageKeys } from '../services/scans.js';
import { countSeverities, scoreOf } from '../services/scoring.js';

type StageKey = (typeof stageKeys)[number];
const MAX_REPO_KB = 500 * 1024;
const MAX_FINDINGS = 5000;

/** Runs one scan from start to finish. A scan gets a verdict only if every chosen scanner finished. */
export async function runScan(scanId: Types.ObjectId, toolDir: string, signal: AbortSignal) {
  const scan = await Scan.findOneAndUpdate(
    { _id: scanId, status: { $in: ['queued', 'running'] } },
    { $set: { status: 'running', startedAt: new Date(), 'stages.$[].status': 'pending', 'stages.$[].detail': '', 'stages.$[].log': '' } },
    { returnDocument: 'after' },
  ).lean();
  if (!scan) return;
  const repository = await Repository.findById(scan.repository).lean();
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
      await setStage(key, { status: 'success', finishedAt: new Date(), detail, log: log.replaceAll(root, '').slice(-50_000) });
      return value;
    } catch (err) {
      const message = (err as Error).message.replaceAll(root, '').slice(0, 1000);
      await setStage(key, { status: 'failed', finishedAt: new Date(), detail: message });
      throw new Error(message);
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
            parts.push(`${name}: ${result.findings.length} findings`);
            log += `== ${name}\n${result.log}\n`;
          }
          return { detail: parts.join(', '), log, value: found };
        })
      : setStage(key, { status: 'skipped', detail: 'Not selected for this scan.' }).then(() => [] as RawFinding[]);

  try {
    await stage('validate', async () => {
      const info = await fetchRepo(repository.owner, repository.name);
      if (info.sizeKb > MAX_REPO_KB) throw new Error('This repository is larger than the 500 MB limit.');
      const commit = await cloneRepo(ws, info.owner, info.name, scan.branch);
      await Scan.updateOne({ _id: scanId }, { commit });
      return { detail: `Downloaded ${info.owner}/${info.name}@${scan.branch} (commit ${commit.slice(0, 7)}).`, value: null };
    });

    const on = (m: (typeof scan.modules)[number]) => scan.modules.includes(m);
    // One after another: running all scanners at once needs too much memory for a small machine.
    const raw = [
      ...(await scanners('source', on('sast'), [['Semgrep', semgrep], ['Bandit', bandit]])),
      ...(await scanners('secrets', on('secrets'), [['Gitleaks', gitleaks]])),
      ...(await scanners('dependencies', on('sca'), [['Trivy', trivyDependencies]])),
      ...(await scanners('container', on('iac'), [['Trivy', trivyConfig]])),
    ];

    const active = await stage('aggregate', async () => {
      const found = finalize(raw, lineReader(ws.repo));
      if (found.length > MAX_FINDINGS) throw new Error(`More than ${MAX_FINDINGS} findings. Narrow the scan to fewer modules.`);
      const saved = await saveFindings(scan, found);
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
    await Repository.updateOne({ _id: repository._id }, { lastScanAt: now, score });
  } catch (err) {
    logger.warn({ err, scan: String(scanId) }, 'Scan did not finish');
    await Scan.updateOne({ _id: scanId, status: 'running' }, { $set: { status: 'error', error: (err as Error).message, finishedAt: new Date() } });
    await setStage('result', { status: 'failed', detail: 'No verdict: the scan did not finish.' });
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

async function saveFindings(scan: { _id: Types.ObjectId; workspace: Types.ObjectId; repository: Types.ObjectId; branch: string; modules: string[] }, found: ReturnType<typeof finalize>) {
  const { repository, workspace, branch } = scan;
  const now = new Date();
  const before = new Set(await Finding.distinct('fingerprint', { repository }));
  if (found.length) {
    await Finding.bulkWrite(found.map(({ identity: _identity, effort, suggestedFix, steps, ...f }) => ({
      updateOne: {
        filter: { repository, fingerprint: f.fingerprint },
        update: {
          $set: { ...f, title: f.title.slice(0, 500), workspace, branch, lastScan: scan._id, 'remediation.effort': effort, 'remediation.suggestedFix': suggestedFix, 'remediation.steps': steps },
          $setOnInsert: { firstScan: scan._id, status: 'open' as const, 'remediation.status': 'unresolved' as const },
        },
        upsert: true,
      },
    })));
  }
  const fingerprints = found.map((f) => f.fingerprint);
  // Marked resolved, but still in the code: open it again.
  await Finding.updateMany({ repository, fingerprint: { $in: fingerprints }, status: 'resolved' }, { $set: { status: 'open', 'remediation.status': 'unresolved' }, $unset: { resolvedAt: 1 } });
  // Not seen any more by a scanner that ran on the same branch: fixed.
  const ran = [
    ...(scan.modules.includes('sast') ? [{ scanner: 'semgrep' as const }, { scanner: 'bandit' as const }] : []),
    ...(scan.modules.includes('secrets') ? [{ scanner: 'gitleaks' as const }] : []),
    ...(scan.modules.includes('sca') ? [{ scanner: 'trivy' as const, cve: { $exists: true } }] : []),
    ...(scan.modules.includes('iac') ? [{ scanner: 'trivy' as const, cve: { $exists: false } }] : []),
  ];
  const resolved = await Finding.updateMany(
    { repository, branch, status: 'open', fingerprint: { $nin: fingerprints }, $or: ran },
    { $set: { status: 'resolved', 'remediation.status': 'resolved', resolvedAt: now } },
  );
  const saved = await Finding.find({ repository, fingerprint: { $in: fingerprints } }).select('severity scanner publishedAt status').lean();
  await Scan.updateOne({ _id: scan._id }, { findings: saved.map((f) => f._id) });
  return { added: fingerprints.filter((f) => !before.has(f)).length, resolved: resolved.modifiedCount, active: saved.filter((f) => f.status !== 'ignored') };
}
