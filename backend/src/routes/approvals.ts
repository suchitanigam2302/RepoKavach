import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Workspace } from '../models/index.js';
import { logActivity } from '../services/activity.js';
import { settingsOf } from '../services/approvals.js';
import { parse } from '../utils/validate.js';

export const approvals = Router();
approvals.use(requireAuth);

approvals.get('/settings', async (req, res) => { res.json(await settingsOf(req.auth!.workspace)); });

const hours = z.number().int().min(1).max(720);

approvals.put('/settings', requireRole('Admin', 'security'), async (req, res) => {
  const body = parse(z.object({
    criticalHours: hours, highHours: hours, otherHours: hours, pipelineHours: hours, reminderHours: hours, escalationHours: hours, escalate: z.boolean(),
  }), req.body);
  const { workspace, user } = req.auth!;
  await Workspace.updateOne({ _id: workspace }, { $set: { approvals: body } });
  await logActivity(workspace, user, { type: 'policy', action: 'changed the', target: 'approval deadlines' });
  res.json(await settingsOf(workspace));
});
