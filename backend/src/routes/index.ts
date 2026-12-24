import { Router } from 'express';
import { dbStatus } from '../config/db.js';
import { activity } from './activity.js';
import { admin } from './admin.js';
import { agent } from './agent.js';
import { approvals } from './approvals.js';
import { auth } from './auth.js';
import { dashboard } from './dashboard.js';
import { docker } from './docker.js';
import { findings } from './findings.js';
import { github } from './github.js';
import { integrations } from './integrations.js';
import { me } from './me.js';
import { notifications } from './notifications.js';
import { pipelines } from './pipelines.js';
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
api.use('/pipelines', pipelines);
api.use('/findings', findings);
api.use('/approvals', approvals);
api.use('/agent', agent);
api.use('/dashboard', dashboard);
api.use('/admin', admin);
api.use('/policies', policies);
api.use('/integrations', integrations);
api.use('/github', github);
api.use('/docker', docker);
api.use('/reports', reports);
api.use('/activity', activity);
api.use('/notifications', notifications);

/** Needs no sign-in, because that needs the database too. The app asks it every few seconds to notice an outage and its end. */
api.get('/health', (_req, res) => {
  const { connection, since, lastOutage } = dbStatus();
  const database = connection === 'connected';
  res.status(database ? 200 : 503).json({ status: database ? 'ok' : 'unavailable', database, connection, since, lastOutage });
});
