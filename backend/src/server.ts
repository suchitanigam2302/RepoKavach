import './models/index.js';
import { createApp } from './app.js';
import { connectDb, disconnectDb } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { startWorker } from './jobs/worker.js';

await connectDb(env.MONGO_URI);
const server = createApp().listen(env.PORT, env.HOST, (err) => {
  if (err) throw err;
  logger.info(`RepoKavach API listening on http://${env.HOST}:${env.PORT}`);
});

const stopWorker = startWorker();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    stopWorker();
    server.close(async () => {
      await disconnectDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
