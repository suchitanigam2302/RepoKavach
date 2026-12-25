import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { listJobs } from '../services/jobs.js';
import { pagination, parse } from '../utils/validate.js';

/** The background jobs of this workspace, with their logs. Everyone sees the job of a scan on the page of that scan. */
export const jobs = Router();
jobs.use(requireAuth, requireRole('Admin'));

jobs.get('/', async (req, res) => {
  const filters = pagination.extend({ status: z.enum(['queued', 'running', 'done', 'failed', 'cancelled']).optional(), type: z.enum(['scan', 'report']).optional() });
  res.json(await listJobs(req.auth!, parse(filters, req.query)));
});
