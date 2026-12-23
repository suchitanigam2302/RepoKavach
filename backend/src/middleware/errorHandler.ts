import type { ErrorRequestHandler, RequestHandler } from 'express';
import { logger } from '../config/logger.js';
import { ApiError, notFound } from '../utils/errors.js';

export const unknownRoute: RequestHandler = () => {
  throw notFound('Endpoint');
};

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  let error: ApiError;
  if (err instanceof ApiError) error = err;
  else if (err?.type === 'entity.parse.failed') error = new ApiError(400, 'bad_request', 'The request body is not valid JSON.');
  else if (err?.type === 'entity.too.large') error = new ApiError(413, 'too_large', 'The request is too large.');
  else {
    (req.log ?? logger).error({ err }, 'Unhandled error');
    error = new ApiError(500, 'internal', 'Something went wrong. Please try again.');
  }
  res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
};
