import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { ApiKey, User } from '../models/index.js';
import { logActivity } from '../services/activity.js';
import { newKey, presentKey } from '../services/apiKeys.js';
import { conflict, notFound } from '../utils/errors.js';
import { objectId, parse } from '../utils/validate.js';

/** Keys for build servers, see routes/ci.ts. */
export const apiKeys = Router();
apiKeys.use(requireAuth, requireRole('Admin'));
const MAX_KEYS = 50;

apiKeys.get('/', async (req, res) => {
  res.json((await ApiKey.find({ workspace: req.auth!.workspace }).sort({ _id: -1 }).lean()).map(presentKey));
});

/** The key itself is shown once, here. */
apiKeys.post('/', async (req, res) => {
  const { name, days } = parse(z.object({ name: z.string().trim().min(1, 'Enter a name').max(100), days: z.union([z.literal(30), z.literal(90), z.literal(365)]).nullable() }), req.body);
  const { workspace, user } = req.auth!;
  if ((await ApiKey.countDocuments({ workspace })) >= MAX_KEYS) throw conflict(`A workspace can have ${MAX_KEYS} keys. Delete one you no longer use.`);
  const { key, ...stored } = newKey();
  const created = await ApiKey.create({
    ...stored, name, workspace, createdBy: user, createdByName: (await User.findById(user).select('name').lean())!.name, expiresAt: days && new Date(Date.now() + days * 86_400_000),
  });
  await logActivity(workspace, user, { type: 'integration', action: 'created the API key', target: name });
  res.status(201).json({ ...presentKey(created.toObject()), key });
});

apiKeys.delete('/:id', async (req, res) => {
  const { workspace, user } = req.auth!;
  const deleted = await ApiKey.findOneAndDelete({ _id: parse(z.object({ id: objectId }), req.params).id, workspace }).lean();
  if (!deleted) throw notFound('API key');
  await logActivity(workspace, user, { type: 'integration', action: 'deleted the API key', target: deleted.name });
  res.status(204).end();
});
