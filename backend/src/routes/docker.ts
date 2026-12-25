import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePlatformAdmin, requireRole } from '../middleware/auth.js';
import { dockerStatus, presentContainers, presentImages, readLogs } from '../services/docker.js';
import { parse } from '../utils/validate.js';

/** Only reads. Containers and their logs concern the whole server, so they are for platform admins. Admins of a workspace choose from the images. Connecting is in routes/integrations.ts, linking an image in routes/repositories.ts. */
export const docker = Router();
docker.use(requireAuth, requireRole('Admin'));

docker.get('/status', async (req, res) => {
  res.json(await dockerStatus(req.auth!.workspace));
});

docker.get('/containers', requirePlatformAdmin, async (req, res) => {
  res.json(await presentContainers(req.auth!.workspace));
});

docker.get('/images', async (req, res) => {
  res.json(await presentImages(req.auth!));
});

docker.get('/containers/:id/logs', requirePlatformAdmin, async (req, res) => {
  const { id } = parse(z.object({ id: z.string().regex(/^[0-9a-f]{64}$/, 'Invalid container id') }), req.params);
  const { tail } = parse(z.object({ tail: z.coerce.number().int().min(1).max(1000).default(200) }), req.query);
  res.json(await readLogs(req.auth!.workspace, req.auth!.user, id, tail));
});
