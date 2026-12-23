import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { errorHandler, unknownRoute } from './middleware/errorHandler.js';
import { api } from './routes/index.js';
import { ApiError } from './utils/errors.js';

export function createApp({ requestsPerMinute = 300 } = {}) {
  const app = express();
  app.use(pinoHttp({ logger }));
  app.use(helmet());
  app.use(cors({ origin: env.APP_URL, credentials: true }));
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: requestsPerMinute,
      standardHeaders: true,
      legacyHeaders: false,
      handler: (_req, _res, next) => next(new ApiError(429, 'rate_limited', 'Too many requests. Please slow down.')),
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api/v1', api);
  app.use(unknownRoute);
  app.use(errorHandler);
  return app;
}
