import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fromBandit, fromGitleaks, fromSemgrep, fromTrivy, type RawFinding } from './normalize.js';
import { run, type RunOptions } from './run.js';

export interface Workspace { image?: string; toolDir: string; root: string; repo: string; temp: string; signal: AbortSignal }
export interface ToolResult { findings: RawFinding[]; log: string }

const MINUTE = 60_000;
const MAX_REPORT_BYTES = 100 * 1024 * 1024;
const exe = (ws: Workspace, ...parts: string[]) => ws.image ? parts.at(-1)! : path.join(ws.toolDir, ...parts) + (process.platform === 'win32' ? '.exe' : '');
// The working folder is never the repository, so tools do not pick up settings files from it.
const options = (ws: Workspace, minutes: number): RunOptions => ({ cwd: ws.root, timeoutMs: minutes * MINUTE, signal: ws.signal, toolDir: ws.toolDir, tempDir: ws.temp, image: ws.image });

/** Makes a tool's path relative to the repository. */
export function relative(ws: Pick<Workspace, 'root' | 'repo' | 'image'>, file: string): string {
  if (ws.image) return path.posix.relative('/work/repo', path.posix.resolve('/work', file));
  return path.relative(ws.repo, path.resolve(ws.root, file)).replaceAll('\\', '/');
}

/** A tool counts as finished only with an expected exit code and a readable report. */
async function runTool<T>(ws: Workspace, name: string, command: string, args: string[], report: string, minutes: number, okCodes = [0]) {
  const { code, log } = await run(command, args, options(ws, minutes));
  if (!okCodes.includes(code)) throw new Error(`${name} stopped with code ${code}. ${log.trim().slice(-500)}`);
  const { size } = await stat(report).catch(() => { throw new Error(`${name} did not produce a report.`); });
  if (size > MAX_REPORT_BYTES) throw new Error(`${name} produced a report that is too large.`);
  return { data: JSON.parse(await readFile(report, 'utf8')) as T, log };
}

export async function semgrep(ws: Workspace): Promise<ToolResult> {
  const report = path.join(ws.root, 'semgrep.json');
  const { data, log } = await runTool<Parameters<typeof fromSemgrep>[0]>(ws, 'Semgrep', exe(ws, 'py', 'Scripts', 'semgrep'), [
    'scan', '--config', path.join(ws.toolDir, 'rules', 'default.yaml'), '--metrics=off', '--disable-version-check', '--disable-nosem',
    '--timeout', '10', '--max-memory', '1500', '-j', '1', '--json', '--output', report, ws.repo,
  ], report, 15);
  const failures = data.errors.filter((e) => e.level === 'error');
  if (failures.length) throw new Error(`Semgrep reported errors: ${failures[0]!.message.slice(0, 300)}`);
  const findings = fromSemgrep({ ...data, results: data.results.map((r) => ({ ...r, path: relative(ws, r.path) })) });
  return { findings, log: `${log}\n${data.errors.length} files were only partly understood.` };
}

export async function bandit(ws: Workspace): Promise<ToolResult> {
  const report = path.join(ws.root, 'bandit.json');
  const ini = path.join(ws.root, 'bandit.ini');
  await writeFile(ini, '[bandit]\n');
  const { data, log } = await runTool<Parameters<typeof fromBandit>[0]>(ws, 'Bandit', exe(ws, 'py', 'Scripts', 'bandit'), [
    '-r', ws.repo, '--ini', ini, '--ignore-nosec', '-f', 'json', '-o', report, '-q',
  ], report, 10, [0, 1]); // 1 = issues found
  return { findings: fromBandit({ results: data.results.map((r) => ({ ...r, filename: relative(ws, r.filename) })) }), log };
}

export async function gitleaks(ws: Workspace): Promise<ToolResult> {
  const report = path.join(ws.root, 'gitleaks.json');
  const config = path.join(ws.root, 'gitleaks.toml');
  await writeFile(config, '[extend]\nuseDefault = true\n');
  const { data, log } = await runTool<Parameters<typeof fromGitleaks>[0]>(ws, 'Gitleaks', exe(ws, 'gitleaks', 'gitleaks'), [
    'dir', ws.repo, '--config', config, '--gitleaks-ignore-path', ws.root, '--ignore-gitleaks-allow', '--redact=100',
    '--report-format', 'json', '--report-path', report, '--no-banner', '--no-color', '--exit-code', '0',
  ], report, 10);
  const findings = fromGitleaks(data.map((r) => ({ ...r, File: relative(ws, r.File) })));
  return { findings: findings.filter((f) => !f.file.startsWith('.git/')), log };
}

const trivyArgs = (ws: Workspace, report: string) => [
  '--cache-dir', path.join(ws.toolDir, 'trivy-cache'), '--config', path.join(ws.root, 'trivy.yaml'),
  '--ignorefile', path.join(ws.root, 'trivyignore'), '--offline-scan', '--format', 'json', '--output', report, '--quiet',
];
const trivyExe = (ws: Workspace) => exe(ws, 'trivy', 'trivy');
const prepareTrivy = (ws: Workspace) => Promise.all([writeFile(path.join(ws.root, 'trivy.yaml'), '{}\n'), writeFile(path.join(ws.root, 'trivyignore'), '')]);

export async function trivyDependencies(ws: Workspace): Promise<ToolResult> {
  await prepareTrivy(ws);
  // Trivy downloads new advisories itself, at most once a day.
  const update = await run(trivyExe(ws), ['fs', '--cache-dir', path.join(ws.toolDir, 'trivy-cache'), '--config', path.join(ws.root, 'trivy.yaml'), '--download-db-only', '--quiet'], { ...options(ws, 10), network: true });
  if (update.code !== 0) throw new Error(`The advisory database could not be updated. ${update.log.trim().slice(-300)}`);
  const report = path.join(ws.root, 'trivy-deps.json');
  const { data, log } = await runTool<Parameters<typeof fromTrivy>[0]>(ws, 'Trivy', trivyExe(ws), [
    'fs', ...trivyArgs(ws, report), '--skip-db-update', '--scanners', 'vuln', '--skip-files', '**/*.jar', ws.repo,
  ], report, 10);
  return { findings: fromTrivy(data), log };
}

export async function trivyConfig(ws: Workspace): Promise<ToolResult> {
  await prepareTrivy(ws);
  const report = path.join(ws.root, 'trivy-config.json');
  const { data, log } = await runTool<Parameters<typeof fromTrivy>[0]>(ws, 'Trivy', trivyExe(ws), ['config', ...trivyArgs(ws, report).filter((a) => a !== '--offline-scan'), '--tf-exclude-downloaded-modules', '--skip-check-update', ws.repo], report, 10);
  return { findings: fromTrivy(data), log };
}

/** Downloads one commit of one branch. No hooks, submodules, symlinks or stored credentials. */
export async function cloneRepo(ws: Workspace, owner: string, name: string, branch: string) {
  const git = (args: string[], minutes: number) => run('git', args, {
    ...options(ws, minutes),
    network: minutes > 1, // only the download itself
    env: { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' && !ws.image ? 'NUL' : '/dev/null', GIT_LFS_SKIP_SMUDGE: '1', GIT_ALLOW_PROTOCOL: 'https' },
  });
  const url = `https://github.com/${owner}/${name}.git`;
  const { code, log } = await git([
    'clone', '--quiet', '--depth', '1', '--single-branch', '--no-tags', '--no-recurse-submodules', '--template=',
    '-c', 'core.symlinks=false', '-c', 'core.longpaths=true', '-c', 'credential.helper=', `--branch=${branch}`, '--', url, ws.repo,
  ], 5);
  if (code !== 0) throw new Error(`The repository could not be downloaded. ${log.trim().slice(-300)}`);
  const head = await git(['-C', ws.repo, 'rev-parse', 'HEAD'], 1);
  return head.log.trim();
}
