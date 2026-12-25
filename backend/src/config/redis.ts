import { Redis } from 'ioredis';
import { env } from './env.js';
import { logger } from './logger.js';

/** All keys start with this, so that the same Redis can serve something else as well. */
export const queuePrefix = 'repokavach';

/** A connection for BullMQ. It reconnects for ever, and says once that Redis is gone and once that it is back. */
export function connectRedis() {
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, connectTimeout: 5000, retryStrategy: (n) => Math.min(n * 500, 5000) });
  let gone = false;
  redis.on('ready', () => { if (gone) logger.info('Redis connection restored'); gone = false; });
  redis.on('error', (err: NodeJS.ErrnoException) => {
    if (!gone) logger.error({ reason: err.code ?? err.message }, 'Redis cannot be reached. Background jobs wait until it is back.');
    gone = true;
  });
  return redis;
}
