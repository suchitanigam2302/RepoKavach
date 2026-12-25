import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePlatformAdmin } from '../middleware/auth.js';
import { planIds } from '../models/shared.js';
import { enterOrganization } from '../models/tenant.js';
import { platformHealth } from '../services/admin.js';
import { listOrganizations, managerOf, recordPlatformChange, setPlan } from '../services/platform.js';
import { objectId, pagination, parse } from '../utils/validate.js';
import { organizationRecord } from './organization.js';

/** For the people who run this server: every organization, and the server itself. It opens no workspace, so nobody's repositories or findings. */
export const platform = Router();
platform.use(requireAuth, requirePlatformAdmin);

platform.get('/organizations', async (req, res) => {
  res.json(await listOrganizations(parse(pagination.extend({ q: z.string().trim().max(100).default('') }), req.query)));
});

platform.get('/health', async (_req, res) => { res.json(await platformHealth()); });

platform.put('/organizations/:organization/plan', async (req, res) => {
  const { organization } = parse(z.object({ organization: objectId }), req.params);
  await setPlan(await managerOf(organization, req.auth!.user), parse(z.object({ plan: z.enum(planIds) }), req.body).plan);
  res.status(204).end();
});

/** The profile and members of one organization, with the same routes and rules its own Owner uses. */
platform.use('/organizations/:organization', async (req, res, next) => {
  const { organization } = parse(z.object({ organization: objectId }), req.params);
  const { user } = req.auth!;
  const manager = await managerOf(organization, user);
  req.auth = { ...req.auth!, ...manager, role: 'Viewer', hidden: [] };
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) void recordPlatformChange(manager); });
  enterOrganization(manager.organization, next);
}, organizationRecord);
