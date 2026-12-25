import { Router } from 'express';
import { dbStatus } from '../config/db.js';
import { activity } from './activity.js';
import { admin } from './admin.js';
import { agent } from './agent.js';
import { apiKeys } from './apiKeys.js';
import { approvals } from './approvals.js';
import { auth } from './auth.js';
import { ci } from './ci.js';
import { dashboard } from './dashboard.js';
import { docker } from './docker.js';
import { findings } from './findings.js';
import { github } from './github.js';
import { integrations } from './integrations.js';
import { jobs } from './jobs.js';
import { me } from './me.js';
import { notifications } from './notifications.js';
import { organization } from './organization.js';
import { pipelines } from './pipelines.js';
import { platform } from './platform.js';
import { policies } from './policies.js';
import { reports } from './reports.js';
import { repositories } from './repositories.js';
import { scans } from './scans.js';
import { team } from './team.js';

export const api = Router();

api.use('/auth', auth);
api.use('/me', me);
api.use('/organization', organization);
api.use('/team', team);
api.use('/repositories', repositories);
api.use('/scans', scans);
api.use('/pipelines', pipelines);
api.use('/findings', findings);
api.use('/approvals', approvals);
api.use('/agent', agent);
api.use('/dashboard', dashboard);
api.use('/admin', admin);
api.use('/platform', platform);
api.use('/policies', policies);
api.use('/integrations', integrations);
api.use('/github', github);
api.use('/docker', docker);
api.use('/api-keys', apiKeys);
api.use('/ci', ci);
api.use('/reports', reports);
api.use('/jobs', jobs);
api.use('/activity', activity);
api.use('/notifications', notifications);

/** Needs no sign-in, because that needs the database too. The app asks it every few seconds to notice an outage and its end. */
api.get('/health', (_req, res) => {
  const { connection, since, lastOutage } = dbStatus();
  const database = connection === 'connected';
  res.status(database ? 200 : 503).json({ status: database ? 'ok' : 'unavailable', database, connection, since, lastOutage });
});
