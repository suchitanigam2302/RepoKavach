import path from 'node:path';
import { env } from '../config/env.js';
import { WorkerState } from '../models/index.js';
import { checkTools } from '../scanners/tools.js';

const ALIVE_MS = 20_000;
export type WorkerStatus = 'stopped' | 'no-scanners' | 'failing' | 'busy' | 'idle';

/** What the worker processes last said about themselves, for the admin panel. They run elsewhere, so the API cannot look for itself. */
export async function workerStatus(now = Date.now()) {
  const alive = await WorkerState.find({ seenAt: { $gt: new Date(now - ALIVE_MS) } }).lean();
  const status: WorkerStatus = !alive.length ? 'stopped' : alive.some((w) => w.failing) ? 'failing' : !alive.some((w) => w.scansReady) ? 'no-scanners' : alive.some((w) => w.busy) ? 'busy' : 'idle';
  // One worker that can scan is enough.
  const scanners = alive.map((w) => w.scanners).filter((s) => s?.status).sort((a, b) => Number(b!.status === 'ok') - Number(a!.status === 'ok'))[0];
  return { status, workers: alive.length, running: alive.reduce((n, w) => n + w.busy, 0), scanners: scanners ? { status: scanners.status!, detail: scanners.detail ?? '' } : null };
}

/** Runs in the worker, which may be on another computer than the API. */
export async function checkScanners(): Promise<{ status: 'ok' | 'down' | 'off'; detail: string }> {
  if (!env.SCANNER_DIR) return { status: 'off', detail: 'The worker is not set up to run scans.' };
  const problem = await checkTools(path.resolve(env.SCANNER_DIR), env.SCANNER_IMAGE);
  if (problem) return { status: 'down', detail: problem };
  return { status: 'ok', detail: env.SCANNER_IMAGE ? 'Docker is running and the scanner image is installed.' : 'Installed on the server. They run without a container, so scan only repositories you trust.' };
}
