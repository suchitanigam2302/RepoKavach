import { Router } from 'express';
import { z } from 'zod';
import { limitByUser, requireAuth, requireRole } from '../middleware/auth.js';
import { Integration } from '../models/index.js';
import { logActivity } from '../services/activity.js';
import { isDockerKey, savedSecrets, secretFields, settingsSchemas, testIntegration, type Kind } from '../services/integrations.js';
import { encrypt } from '../utils/crypto.js';
import { notFound } from '../utils/errors.js';
import { parse } from '../utils/validate.js';

export const integrations = Router();
integrations.use(requireAuth);
const admin = requireRole('Admin');
const kinds = Object.keys(settingsSchemas) as [Kind, ...Kind[]];
const params = z.object({ kind: z.enum(kinds) });

integrations.get('/', async (req, res) => {
  const saved = await Integration.find({ workspace: req.auth!.workspace }).lean();
  // Secrets never leave the server; the page only learns whether the integration is connected.
  res.json(kinds.map((kind) => {
    const i = saved.find((s) => s.kind === kind);
    return { kind, connected: i?.connected ?? false, settings: i?.settings ?? {} };
  }));
});

const limitKeys = limitByUser();
integrations.put('/docker', admin, limitKeys); // nobody may guess the access key

integrations.put('/:kind', admin, async (req, res) => {
  const { kind } = parse(params, req.params);
  const { workspace, user } = req.auth!;
  const existing = await Integration.findOne({ workspace, kind }).select('+secrets').lean();
  const entered = Object.fromEntries(Object.entries(parse(z.record(z.string().max(50), z.string().max(1000)), req.body)).filter(([, v]) => v.trim()));
  // A secret left blank keeps its stored value, but is never sent to another site than the one it was entered for.
  const moved = entered.site !== undefined && entered.site.trim().toLowerCase() !== existing?.settings?.site;
  const known = moved ? {} : savedSecrets(existing?.secrets);
  const values = parse(settingsSchemas[kind], { ...known, ...entered }) as Record<string, string>;
  if (kind === 'docker' && !isDockerKey(values.accessKey)) await logActivity(workspace, user, { type: 'integration', action: 'tried to connect integration with a wrong key', target: kind });
  await testIntegration(kind, values);
  const pick = (secret: boolean) => Object.fromEntries(Object.entries(values).filter(([key]) => secretFields[kind].includes(key) === secret));
  await Integration.updateOne({ workspace, kind }, { $set: { connected: true, settings: pick(false), secrets: encrypt(JSON.stringify(pick(true))) } }, { upsert: true });
  await logActivity(workspace, user, { type: 'integration', action: 'connected integration', target: kind });
  res.status(204).end();
});

integrations.delete('/:kind', admin, async (req, res) => {
  const { kind } = parse(params, req.params);
  const { workspace, user } = req.auth!;
  const found = await Integration.findOneAndUpdate({ workspace, kind, connected: true }, { connected: false });
  if (!found) throw notFound('Integration');
  await logActivity(workspace, user, { type: 'integration', action: 'disconnected integration', target: kind });
  res.status(204).end();
});
