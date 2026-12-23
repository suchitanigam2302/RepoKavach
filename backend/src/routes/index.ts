import { Router } from 'express';
import { isDbReady } from '../config/db.js';

export const api = Router();

api.get('/health', (_req, res) => {
  const database = isDbReady();
  res.status(database ? 200 : 503).json({ status: database ? 'ok' : 'unavailable', database });
});
