import { access, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findImage } from './docker.js';
import { fromBandit, fromGitleaks, fromSemgrep, fromTrivy, fromTrivyImage, type RawFinding } from './normalize.js';
import { TemporaryError } from '../utils/errors.js';
import { run, type RunOptions } from './run.js';

export interface Workspace { image?: string; toolDir: string; root: string; repo: string; temp: string; signal: AbortSignal;
  /** Reads the repository on GitHub. Used only for the download, and undefined for a public repository. */
  token?: string;
}
/** `note` is shown with the result of the stage. */
export interface ToolResult { findings: RawFinding[]; log: string; note?: string }

const MINUTE = 60_000;
const MAX_REPORT_BYTES = 100 * 1024 * 1024;
const exe = (ws: Workspace, ...parts: string[]) => ws.image ? parts.at(-1)! : path.join(ws.toolDir, ...parts) + (process.platform === 'win32' ? '.exe' : '');
// The working folder is never the repository, so tools do not pick up settings files from it.
const options = (ws: Workspace, minutes: number): RunOptions => ({ cwd: ws.root, timeoutMs: minutes * MINUTE, signal: ws.signal, toolDir: ws.toolDir, tempDir: ws.temp, image: ws.image });

/** Checks that the scanners can be started, without starting one. Returns what is wrong, or null. */
export async function checkTools(toolDir: string, image: string): Promise<string | null> {
  const exists = (file: string) => access(file).then(() => true, () => false);
  if (!(await exists(path.join(toolDir, 'rules', 'default.yaml')))) return 'The Semgrep rules are missing from the scanner folder.';
  if (image) {
    try {
      const { code, log } = await run('docker', ['image', 'inspect', '--format', 'ok', image], { cwd: toolDir, timeoutMs: 8000, signal: new AbortController().signal, toolDir, tempDir: tmpdir() });
      if (code === 0) return null;
      return /no such image/i.test(log) ? 'The scanner image has not been built on this server.' : 'Docker is not running, so scans cannot start.';
    } catch { return 'Docker did not answer, so scans cannot start.'; }
  }
  const ws = { toolDir } as Workspace;
  const tools = { Semgrep: exe(ws, 'py', 'Scripts', 'semgrep'), Bandit: exe(ws, 'py', 'Scripts', 'bandit'), Gitleaks: exe(ws, 'gitleaks', 'gitleaks'), Trivy: trivyExe(ws) };
  const missing = (await Promise.all(Object.entries(tools).map(async ([name, file]) => ((await exists(file)) ? [] : [name])))).flat();
  return missing.length ? `Not installed: ${missing.join(', ')}.` : null;
}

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

async function updateAdvisories(ws: Workspace) {
  // Trivy downloads new advisories itself, at most once a day.
  const update = await run(trivyExe(ws), ['fs', '--cache-dir', path.join(ws.toolDir, 'trivy-cache'), '--config', path.join(ws.root, 'trivy.yaml'), '--download-db-only', '--quiet'], { ...options(ws, 10), network: true });
  if (update.code !== 0) throw new Error(`The advisory database could not be updated. ${update.log.trim().slice(-300)}`);
}

export async function trivyDependencies(ws: Workspace): Promise<ToolResult> {
  await prepareTrivy(ws);
  await updateAdvisories(ws);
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

const MAX_IMAGE_BYTES = 3e9;

/** Checks the packages inside a local image. The image is copied to a file and read from there: Trivy gets no access to Docker, and the image is never started. */
export async function trivyImage(ws: Workspace, name: string, commit: string): Promise<ToolResult> {
  const image = await findImage(name).catch((err: Error) => { throw new Error(`The image ${name} could not be read. ${err.message}`); });
  if (!image) throw new Error(`The image ${name} is not on this server. Build or pull it, then scan again.`);
  if (image.size > MAX_IMAGE_BYTES) throw new Error(`The image ${name} is larger than the 3 GB limit.`);
  await prepareTrivy(ws);
  await updateAdvisories(ws);
  const file = path.join(ws.root, 'image.tar');
  const report = path.join(ws.root, 'trivy-image.json');
  try {
    // By id, so that a rebuild in the meantime cannot change what is scanned.
    const saved = await run('docker', ['image', 'save', '--output', file, image.id], { ...options(ws, 10), image: undefined });
    if (saved.code !== 0) throw new Error(`The image ${name} could not be copied. ${saved.log.trim().slice(-300)}`);
    const { data, log } = await runTool<Parameters<typeof fromTrivyImage>[0]>(ws, 'Trivy', trivyExe(ws), [
      'image', '--input', file, ...trivyArgs(ws, report), '--skip-db-update', '--skip-java-db-update', '--scanners', 'vuln', ...['jar', 'war', 'ear', 'par'].flatMap((type) => ['--skip-files', `**/*.${type}`]),
    ], report, 15);
    const built = image.revision === null ? 'The image does not say which commit it was built from.'
      : image.revision === commit ? 'Built from this commit.' : `Built from another commit (${image.revision.slice(0, 7)}), so it may not contain this change.`;
    return { findings: fromTrivyImage(data, name), log: `${log}\nImage ${name}, ${image.id}\nJava archives are not checked.`, note: `${name}, ${image.id.replace('sha256:', '').slice(0, 12)}. ${built}` };
  } finally {
    await rm(file, { force: true }).catch(() => {}); // the whole folder is deleted after the scan
  }
}

/** Downloads one commit: the given one, or the newest of the branch. No hooks, submodules, symlinks or stored credentials. */
/** What git and curl say when the connection failed, as opposed to a missing branch or refused access. */
const networkProblem = /could not resolve host|timed out|failed to connect|couldn't connect|connection (was )?(reset|refused|closed)|recv failure|rpc failed|early eof|unexpected disconnect|requested url returned error: (429|5\d\d)/i;

export async function cloneRepo(ws: Workspace, owner: string, name: string, branch: string, commit?: string | null) {
  const slot = ws.image ? 1 : 0; // the container uses the first setting itself, see containerArgs
  const header = ws.token && `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${ws.token}`).toString('base64')}`;
  const git = (args: string[], minutes: number) => run('git', args, {
    ...options(ws, minutes),
    network: minutes > 1, // only the download itself
    // Never in the address or the arguments: those end up in logs, error messages and .git/config.
    ...(header && minutes > 1 && { secretEnv: { [`GIT_CONFIG_VALUE_${slot}`]: header } }),
    env: {
      ...(header && minutes > 1 && { GIT_CONFIG_COUNT: String(slot + 1), [`GIT_CONFIG_KEY_${slot}`]: 'http.https://github.com/.extraheader' }),
      GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' && !ws.image ? 'NUL' : '/dev/null', GIT_LFS_SKIP_SMUDGE: '1', GIT_ALLOW_PROTOCOL: 'https',
    },
  });
  const url = `https://github.com/${owner}/${name}.git`;
  const safe = ['-c', 'core.symlinks=false', '-c', 'core.longpaths=true', '-c', 'credential.helper=', ...(header ? ['-c', 'http.followRedirects=false'] : [])];
  const steps: [string[], number][] = commit
    ? [
        [['init', '--quiet', '--template=', '--', ws.repo], 1],
        [[...safe, '-C', ws.repo, 'fetch', '--quiet', '--depth', '1', '--no-tags', '--no-recurse-submodules', '--', url, commit], 5],
        [[...safe, '-C', ws.repo, 'checkout', '--quiet', '--detach', 'FETCH_HEAD'], 1],
      ]
    : [[['clone', '--quiet', '--depth', '1', '--single-branch', '--no-tags', '--no-recurse-submodules', '--template=', ...safe, `--branch=${branch}`, '--', url, ws.repo], 5]];
  for (const [args, minutes] of steps) {
    const { code, log } = await git(args, minutes);
    if (code !== 0) throw new (networkProblem.test(log) ? TemporaryError : Error)(`The repository could not be downloaded. ${log.trim().slice(-300)}`);
  }
  const head = (await git(['-C', ws.repo, 'rev-parse', 'HEAD'], 1)).log.trim();
  if (commit && head !== commit) throw new Error('GitHub returned a different commit than the one to scan.');
  return head;
}
