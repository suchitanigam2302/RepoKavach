import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

/** Starts the API and one worker together. Without a worker, scans and reports stay queued and pipelines do not move. */
const tsx = createRequire(import.meta.url).resolve('tsx/cli');
const children = ['src/server.ts', 'src/worker.ts'].map((file) => spawn(process.execPath, [tsx, 'watch', file], { stdio: ['ignore', 'inherit', 'inherit'] }));
let ending = false;
const stop = () => { ending = true; for (const child of children) child.kill(); };
process.on('SIGINT', () => { ending = true; }); // Ctrl+C reaches the children too, and they finish in order
process.on('SIGTERM', stop);
for (const child of children) child.on('exit', (code) => { process.exitCode = code ?? 0; if (!ending) stop(); });
