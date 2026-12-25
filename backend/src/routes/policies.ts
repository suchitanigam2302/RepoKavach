import { Router } from 'express';
import type { InferSchemaType, Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Policy } from '../models/index.js';
import { isDuplicate } from '../services/accounts.js';
import { logActivity } from '../services/activity.js';
import { ensureDefaultPolicies } from '../services/policies.js';
import { conflict, notFound } from '../utils/errors.js';
import { objectId, parse } from '../utils/validate.js';

export const policies = Router();
policies.use(requireAuth);
const admin = requireRole('Admin', 'security');
const params = z.object({ id: objectId });
const limit = z.number().int('Enter a whole number').min(0, 'Enter 0 or more').max(100_000, 'Enter at most 100000'); // not coerced: an empty value would become 0
const text = { name: z.string().trim().min(1).max(100), description: z.string().trim().min(1).max(500) };

/** Each kind of policy must contain at least one rule RepoKavach can really check. */
const definition = z.discriminatedUnion('category', [
  z.object({ ...text, category: z.literal('threshold'), config: z.object({ maxCritical: limit.optional(), maxHigh: limit.optional() }).refine((c) => c.maxCritical !== undefined || c.maxHigh !== undefined, 'Set at least one limit') }),
  z.object({ ...text, category: z.literal('gate'), config: z.object({ failOnSecrets: z.literal(true).optional(), failOnExploited: z.literal(true).optional() }).refine((c) => c.failOnSecrets || c.failOnExploited, 'Choose at least one rule') }),
  z.object({ ...text, category: z.literal('compliance'), config: z.object({ maxAgeDays: limit.min(1, 'Enter at least 1 day') }) }),
]);

const present = (p: InferSchemaType<typeof Policy.schema> & { _id: Types.ObjectId }) => ({
  id: String(p._id), name: p.name, description: p.description, category: p.category, enabled: p.enabled, config: p.config ?? {},
});
const unique = <T>(work: Promise<T>) => work.catch((err) => { throw isDuplicate(err) ? conflict('A policy with this name already exists.') : err; });

policies.get('/', async (req, res) => {
  await ensureDefaultPolicies(req.auth!.workspace);
  res.json((await Policy.find({ workspace: req.auth!.workspace }).sort({ createdAt: 1, _id: 1 }).lean()).map(present));
});

policies.post('/', admin, async (req, res) => {
  const { workspace, user } = req.auth!;
  const policy = await unique(Policy.create({ workspace, ...parse(definition, req.body) }));
  await logActivity(workspace, user, { type: 'policy', action: 'created policy', target: policy.name });
  res.status(201).json(present(policy.toObject()));
});

policies.put('/:id', admin, async (req, res) => {
  const { id } = parse(params, req.params);
  const { workspace, user } = req.auth!;
  const policy = await unique(Policy.findOneAndUpdate({ _id: id, workspace }, { $set: parse(definition, req.body) }, { returnDocument: 'after' }).lean().exec());
  if (!policy) throw notFound('Policy');
  await logActivity(workspace, user, { type: 'policy', action: 'updated policy', target: policy.name });
  res.json(present(policy));
});

policies.patch('/:id/enabled', admin, async (req, res) => {
  const { id } = parse(params, req.params);
  const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
  const { workspace, user } = req.auth!;
  const policy = await Policy.findOneAndUpdate({ _id: id, workspace }, { enabled }, { returnDocument: 'after' }).lean();
  if (!policy) throw notFound('Policy');
  await logActivity(workspace, user, { type: 'policy', action: `${enabled ? 'enabled' : 'disabled'} policy`, target: policy.name });
  res.json(present(policy));
});

policies.delete('/:id', admin, async (req, res) => {
  const { id } = parse(params, req.params);
  const { workspace, user } = req.auth!;
  const policy = await Policy.findOneAndDelete({ _id: id, workspace });
  if (!policy) throw notFound('Policy');
  await logActivity(workspace, user, { type: 'policy', action: 'deleted policy', target: policy.name });
  res.status(204).end();
});
