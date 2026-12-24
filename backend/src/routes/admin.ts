import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { adminOverview, platformHealth } from '../services/admin.js';
import { parse } from '../utils/validate.js';

/** Figures for the admin panel. Its other pages use the ordinary routes. */
export const admin = Router();
admin.use(requireAuth, requireRole('Admin'));

admin.get('/overview', async (req, res) => {
  const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }), req.query);
  res.json(await adminOverview(req.auth!.workspace, days));
});

admin.get('/health', async (req, res) => { res.json(await platformHealth(req.auth!.workspace)); });
