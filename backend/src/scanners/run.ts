import { spawn } from 'node:child_process';
import path from 'node:path';

export interface RunOptions { cwd: string; timeoutMs: number; signal: AbortSignal; toolDir: string; tempDir: string; env?: Record<string, string> }

/** Scanners get only the variables they need, never OSEC's own secrets. */
const safeEnv = ({ toolDir, tempDir, env }: RunOptions): NodeJS.ProcessEnv => ({
  SystemRoot: process.env.SystemRoot,
  PATHEXT: process.env.PATHEXT,
  PATH: [path.join(toolDir, 'py', 'Scripts'), process.env.PATH].join(path.delimiter),
  TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir, HOME: tempDir, USERPROFILE: tempDir, APPDATA: tempDir, LOCALAPPDATA: tempDir,
  PYTHONUTF8: '1',
  ...env,
});

/** Runs a program without a shell, so nothing in its arguments can be read as a command. */
export function run(command: string, args: string[], options: RunOptions): Promise<{ code: number; log: string }> {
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
      // End the whole process tree, not only the parent.
      if (windows) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => stop(new Error(`Stopped after ${Math.round(options.timeoutMs / 1000)} seconds`)), options.timeoutMs);
    const onAbort = () => stop(new Error('Cancelled'));
    options.signal.addEventListener('abort', onAbort, { once: true });
    const finish = () => { clearTimeout(timer); options.signal.removeEventListener('abort', onAbort); };
    child.once('error', (err) => { finish(); reject(err); });
    child.once('close', (code) => { finish(); if (stopped) reject(stopped); else resolve({ code: code ?? -1, log }); });
  });
}
