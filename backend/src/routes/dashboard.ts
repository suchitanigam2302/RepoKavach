import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { workspaceStats } from '../services/stats.js';
import { parse } from '../utils/validate.js';

export const dashboard = Router();

dashboard.get('/', requireAuth, async (req, res) => {
  const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), req.query);
  res.json(await workspaceStats(req.auth!.workspace, days));
});
