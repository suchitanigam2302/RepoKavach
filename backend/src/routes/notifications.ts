import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { Notification } from '../models/index.js';
import { objectId, parse } from '../utils/validate.js';

export const notifications = Router();
notifications.use(requireAuth);
const mine = (auth: Express.Request['auth']) => ({ workspace: auth!.workspace, user: auth!.user });
const params = z.object({ id: objectId });

notifications.get('/', async (req, res) => {
  const items = await Notification.find(mine(req.auth)).sort({ createdAt: -1 }).limit(50).lean();
  res.json(items.map((n) => ({ id: String(n._id), kind: n.kind, title: n.title, message: n.message, link: n.link, read: n.read, createdAt: n.createdAt })));
});

notifications.post('/read', async (req, res) => {
  const { id } = parse(z.object({ id: objectId.optional() }), req.body ?? {});
  await Notification.updateMany({ ...mine(req.auth), ...(id && { _id: id }) }, { read: true });
  res.status(204).end();
});

notifications.delete('/:id', async (req, res) => {
  await Notification.deleteOne({ ...mine(req.auth), _id: parse(params, req.params).id });
  res.status(204).end();
});
