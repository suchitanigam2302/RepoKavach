import { Router } from 'express';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { Activity } from '../models/index.js';
import { sendCsv, toCsv } from '../utils/csv.js';
import { contains } from '../utils/search.js';
import { pagination, parse } from '../utils/validate.js';

export const activity = Router();
activity.use(requireAuth);

const filters = pagination.extend({
  q: z.string().trim().max(100).default(''),
  type: z.enum(['scan', 'repository', 'report', 'policy', 'team', 'integration', 'vulnerability']).optional(),
});
const where = (workspace: Types.ObjectId, f: z.output<typeof filters>) => ({
  workspace, ...(f.type && { type: f.type }),
  ...(f.q && { $or: [{ actorName: contains(f.q) }, { action: contains(f.q) }, { target: contains(f.q) }] }),
});

activity.get('/', async (req, res) => {
  const f = parse(filters, req.query);
  const { workspace } = req.auth!;
  const [items, total, groups] = await Promise.all([
    Activity.find(where(workspace, f)).sort({ createdAt: -1 }).skip((f.page - 1) * f.limit).limit(f.limit).lean(),
    Activity.countDocuments(where(workspace, f)),
    Activity.aggregate<{ _id: string; n: number }>([{ $match: { workspace } }, { $group: { _id: '$type', n: { $sum: 1 } } }]),
  ]);
  res.json({
    items: items.map((a) => ({ id: String(a._id), actor: a.actorName, action: a.action, type: a.type, target: a.target, createdAt: a.createdAt })),
    total, counts: Object.fromEntries(groups.map((g) => [g._id, g.n])),
  });
});

activity.get('/export', async (req, res) => {
  const items = await Activity.find(where(req.auth!.workspace, parse(filters, req.query))).sort({ createdAt: -1 }).limit(10_000).lean();
  sendCsv(res, 'repokavach-activity.csv', toCsv(['Time', 'Who', 'Action', 'Target', 'Type'], items.map((a) => [a.createdAt, a.actorName, a.action, a.target, a.type])));
});
