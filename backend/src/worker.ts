/** A worker process: runs scans, image scans and reports, and moves pipelines and reminders on. It serves no requests. Start as many as needed. */
import './models/index.js';
import { connectWithRetry, disconnectDb } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { startWorker } from './jobs/worker.js';

let stopping = false;
let stopWorker = async () => {};

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    stopping = true;
    setTimeout(() => process.exit(1), 20_000).unref(); // unfinished jobs are then picked up again by themselves
    logger.info('Worker stopping. Running jobs go back to the queue.');
    await stopWorker().catch((err) => logger.error({ err }, 'The worker did not stop cleanly'));
    await disconnectDb();
    process.exit(0);
  });
}

await connectWithRetry(env.MONGO_URI);
if (!stopping) stopWorker = await startWorker();
