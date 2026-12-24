import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { isDbReady } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { errorHandler, unknownRoute } from './middleware/errorHandler.js';
import { api } from './routes/index.js';
import { webhooks } from './routes/webhooks.js';
import { ApiError, databaseUnavailable } from './utils/errors.js';

const HEALTH = '/api/v1/health';

export function createApp({ requestsPerMinute = 300 } = {}) {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY); // decides req.ip, used for rate limits and the activity log
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === HEALTH } }));
  app.use(helmet());
  app.use(cors({ origin: env.APP_URL, credentials: true }));
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: requestsPerMinute,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => req.path === HEALTH, // open pages ask every few seconds, and it needs no database
      handler: (_req, _res, next) => next(new ApiError(429, 'rate_limited', 'Too many requests. Please slow down.')),
    }),
  );
  // Refused at once: waiting for a database that is gone would only make every page hang.
  app.use('/api/v1', (req, res, next) => {
    if (req.path === '/health' || isDbReady()) return next();
    res.set('Retry-After', '5');
    next(databaseUnavailable());
  });
  app.use('/api/v1/webhooks', webhooks); // before the JSON parser: signatures cover the raw body
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api/v1', api);
  app.use(unknownRoute);
  app.use(errorHandler);
  return app;
}
