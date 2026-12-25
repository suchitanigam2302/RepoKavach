import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { limitByUser, requireAuth, requireRole } from '../middleware/auth.js';
import { Activity } from '../models/index.js';
import { securityEvents } from '../models/shared.js';
import { verifyActivity } from '../services/activity.js';
import { sendCsv, toCsv } from '../utils/csv.js';
import { contains } from '../utils/search.js';
import { pagination, parse } from '../utils/validate.js';

export const activity = Router();
activity.use(requireAuth);

const filters = pagination.extend({
  q: z.string().trim().max(100).default(''),
  type: z.enum(['scan', 'repository', 'report', 'policy', 'team', 'integration', 'vulnerability', 'security']).optional(),
  event: z.enum(securityEvents).optional(),
  outcome: z.enum(['success', 'failure']).optional(),
});
/** Security events show addresses and failed sign-ins of colleagues, so only admins and people with the security permission get them. */
const visible = (req: Request) => ({ workspace: req.auth!.workspace, ...(req.auth!.role !== 'Admin' && !req.auth!.permissions.includes('security') && { type: { $ne: 'security' as const } }) });
const where = (req: Request, f: z.output<typeof filters>) => ({
  $and: [visible(req)], ...(f.type && { type: f.type }), ...(f.event && { event: f.event }), ...(f.outcome && { outcome: f.outcome }),
  ...(f.q && { $or: [{ actorName: contains(f.q) }, { action: contains(f.q) }, { target: contains(f.q) }, { ip: contains(f.q) }] }),
});

activity.get('/', async (req, res) => {
  const f = parse(filters, req.query);
  const [items, total, groups] = await Promise.all([
    Activity.find(where(req, f)).sort({ createdAt: -1 }).skip((f.page - 1) * f.limit).limit(f.limit).lean(),
    Activity.countDocuments(where(req, f)),
    Activity.aggregate<{ _id: string; n: number }>([{ $match: visible(req) }, { $group: { _id: '$type', n: { $sum: 1 } } }]),
  ]);
  res.json({
    items: items.map((a) => ({ id: String(a._id), actor: a.actorName, action: a.action, type: a.type, target: a.target, createdAt: a.createdAt, event: a.event ?? null, outcome: a.outcome ?? null, ip: a.ip ?? null })),
    total, counts: Object.fromEntries(groups.map((g) => [g._id, g.n])),
  });
});

activity.get('/export', async (req, res) => {
  const items = await Activity.find(where(req, parse(filters, req.query))).sort({ createdAt: -1 }).limit(10_000).lean();
  sendCsv(res, 'repokavach-activity.csv', toCsv(['Time', 'Who', 'Action', 'Target', 'Type', 'Event', 'Outcome', 'IP address'], items.map((a) => [a.createdAt, a.actorName, a.action, a.target, a.type, a.event, a.outcome, a.ip])));
});

/** There is no way to change or delete entries. This checks that nobody did so directly in the database. */
activity.get('/verify', requireRole('Admin', 'security'), limitByUser(env.NODE_ENV === 'test' ? 1000 : 20), async (req, res) => { res.json(await verifyActivity(req.auth!.workspace)); });
