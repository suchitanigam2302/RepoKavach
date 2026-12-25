import './models/index.js';
import { createApp } from './app.js';
import { connectWithRetry, disconnectDb } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { closeQueues, openQueues } from './services/jobs.js';

const server = createApp().listen(env.PORT, env.HOST, (err) => {
  if (err) throw err;
  logger.info(`RepoKavach API listening on http://${env.HOST}:${env.PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(async () => {
      await Promise.all([closeQueues(), disconnectDb()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}

// The API already answers meanwhile, so that people see what is wrong.
openQueues();
await connectWithRetry(env.MONGO_URI);
