import { Router } from 'express';
import { isDbReady } from '../config/db.js';
import { auth } from './auth.js';
import { me } from './me.js';
import { team } from './team.js';

export const api = Router();

api.use('/auth', auth);
api.use('/me', me);
api.use('/team', team);

api.get('/health', (_req, res) => {
  const database = isDbReady();
  res.status(database ? 200 : 503).json({ status: database ? 'ok' : 'unavailable', database });
});
