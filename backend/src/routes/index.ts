import { Router } from 'express';
import { isDbReady } from '../config/db.js';
import { activity } from './activity.js';
import { auth } from './auth.js';
import { dashboard } from './dashboard.js';
import { findings } from './findings.js';
import { integrations } from './integrations.js';
import { me } from './me.js';
import { notifications } from './notifications.js';
import { policies } from './policies.js';
import { reports } from './reports.js';
import { repositories } from './repositories.js';
import { scans } from './scans.js';
import { team } from './team.js';

export const api = Router();

api.use('/auth', auth);
api.use('/me', me);
api.use('/team', team);
api.use('/repositories', repositories);
api.use('/scans', scans);
api.use('/findings', findings);
api.use('/dashboard', dashboard);
api.use('/policies', policies);
api.use('/integrations', integrations);
api.use('/reports', reports);
api.use('/activity', activity);
api.use('/notifications', notifications);

api.get('/health', (_req, res) => {
  const database = isDbReady();
  res.status(database ? 200 : 503).json({ status: database ? 'ok' : 'unavailable', database });
});
