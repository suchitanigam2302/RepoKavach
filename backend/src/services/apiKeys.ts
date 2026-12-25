import type { RequestHandler } from 'express';
import type { InferSchemaType, Types } from 'mongoose';
import { ApiKey } from '../models/index.js';
import { enterOrganization } from '../models/tenant.js';
import { hashToken, randomToken } from '../utils/crypto.js';
import { unauthorized } from '../utils/errors.js';
import type { Viewer } from './visibility.js';
import { hiddenFrom } from './visibility.js';

/** A build server. It sees what the whole workspace sees, so never the repositories that members keep to themselves. */
export interface KeyAuth extends Viewer { key: Types.ObjectId; name: string }

export const newKey = () => { const key = `rk_${randomToken()}`; return { key, tokenHash: hashToken(key), hint: key.slice(0, 9) }; };

/** Signs in a build server with an API key. It gives access to /ci only: `requireAuth` does not accept these keys. */
export const requireKey: RequestHandler = async (req, _res, next) => {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token?.startsWith('rk_')) throw unauthorized('An API key is needed. An admin can create one under Integrations.');
  const key = await ApiKey.findOne({ tokenHash: hashToken(token), $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] }).lean();
  if (!key) throw unauthorized('This API key does not exist, was deleted or has expired.');
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) await ApiKey.updateOne({ _id: key._id }, { lastUsedAt: new Date() });
  req.ci = { key: key._id, name: key.name, workspace: key.workspace, hidden: await hiddenFrom(key.workspace, null) };
  enterOrganization(key.organization, next);
};

export const presentKey = (k: InferSchemaType<typeof ApiKey.schema> & { _id: Types.ObjectId }) => ({
  id: String(k._id), name: k.name, hint: k.hint, createdBy: k.createdByName, createdAt: k.createdAt, expiresAt: k.expiresAt ?? null, lastUsedAt: k.lastUsedAt ?? null,
});
