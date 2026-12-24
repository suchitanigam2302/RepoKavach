import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export interface RunOptions { cwd: string; timeoutMs: number; signal: AbortSignal; toolDir: string; tempDir: string; env?: Record<string, string>;
  /** Docker image to run the tool in. Empty = run it directly on this computer. */
  image?: string;
  /** Containers get no network unless a step has to download something. */
  network?: boolean;
}

/** Scanners get only the variables they need, never RepoKavach's own secrets. */
const safeEnv = ({ toolDir, tempDir, env }: RunOptions): NodeJS.ProcessEnv => ({
  SystemRoot: process.env.SystemRoot,
  PATHEXT: process.env.PATHEXT,
  PATH: [path.join(toolDir, 'py', 'Scripts'), process.env.PATH].join(path.delimiter),
  TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir, HOME: tempDir, USERPROFILE: tempDir, APPDATA: tempDir, LOCALAPPDATA: tempDir,
  PYTHONUTF8: '1',
  ...env,
});

/** The `docker run` arguments that lock a tool in: no network, rights or writable code, and limited memory, processes and time. */
export function containerArgs(name: string, command: string, args: string[], o: RunOptions): string[] {
  const folders: [string, string][] = [[o.cwd, '/work'], [path.join(o.toolDir, 'trivy-cache'), '/cache'], [path.join(o.toolDir, 'rules'), '/rules']];
  const inside = (arg: string) => {
    const found = folders.find(([host]) => arg === host || arg.startsWith(host + path.sep));
    return found ? found[1] + arg.slice(found[0].length).replaceAll('\\', '/') : arg;
  };
  const env = { HOME: '/tmp', PYTHONUTF8: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*', ...(o.network && { TMPDIR: '/work/tmp' }), ...o.env };
  return [
    'run', '--rm', '--init', '--name', name, '--pull', 'never',
    '--network', o.network ? 'bridge' : 'none', '--read-only', '--tmpfs', '/tmp:size=256m', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', '1700m', '--memory-swap', '2600m', '--pids-limit', '256', '--cpus', '2',
    '--mount', `type=bind,source=${o.cwd},target=/work`,
    // Only the download step may write to the code.
    ...(command === 'git' ? [] : ['--mount', `type=bind,source=${path.join(o.cwd, 'repo')},target=/work/repo,readonly`]),
    '--mount', `type=bind,source=${path.join(o.toolDir, 'rules')},target=/rules,readonly`,
    '--mount', 'type=volume,source=osec-trivy-cache,target=/cache',
    ...Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
    o.image!,
    // The container also ends by itself, even if RepoKavach is no longer there to stop it.
    'timeout', '-k', '5', String(Math.ceil(o.timeoutMs / 1000) + 10), command, ...args.map(inside),
  ];
}

/** Runs a program without a shell, so nothing in its arguments can be read as a command. */
export function run(tool: string, toolArgs: string[], options: RunOptions): Promise<{ code: number; log: string }> {
  const container = options.image ? `osec-scan-${randomUUID()}` : '';
  const command = container ? 'docker' : tool;
  const args = container ? containerArgs(container, tool, toolArgs, options) : toolArgs;
  return new Promise((resolve, reject) => {
    options.signal.throwIfAborted();
    const windows = process.platform === 'win32';
    const child = spawn(command, args, { cwd: options.cwd, env: safeEnv(options), windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    const keep = (chunk: Buffer) => { log = (log + chunk.toString('utf8')).slice(-20_000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);

    let stopped: Error | null = null;
    const stop = (reason: Error) => {
      stopped ??= reason;
      if (!child.pid) return;
      // Stopping the docker command alone would leave its container running.
      if (container) spawn('docker', ['kill', container], { env: safeEnv(options), windowsHide: true, stdio: 'ignore' }).on('error', () => {});
      // End the whole process tree, not only the parent.
      if (windows) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => stop(new Error(`Stopped after ${Math.round(options.timeoutMs / 1000)} seconds`)), options.timeoutMs);
    const onAbort = () => stop(new Error('Cancelled'));
    options.signal.addEventListener('abort', onAbort, { once: true });
    const finish = () => { clearTimeout(timer); options.signal.removeEventListener('abort', onAbort); };
    child.once('error', (err) => { finish(); reject(err); });
    child.once('close', (code) => { finish(); if (stopped) reject(stopped); else if (container && code === 125) reject(new Error(`Docker could not start the scanner. Check that Docker Desktop is running. ${log.trim().slice(-300)}`)); else resolve({ code: code ?? -1, log }); });
  });
}
