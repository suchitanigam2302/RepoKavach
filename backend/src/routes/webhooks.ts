import { createHmac, timingSafeEqual } from 'node:crypto';
import express, { Router, type Request } from 'express';
import type { InferSchemaType, Types } from 'mongoose';
import { z } from 'zod';
import { databaseGone } from '../config/db.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Repository } from '../models/index.js';
import { inOrganization } from '../models/tenant.js';
import { accountRevoked, installationChanged, isAuthorized } from '../services/githubAccess.js';
import { closePipeline, pipelineId, recordChange } from '../services/pipelines.js';
import { decrypt } from '../utils/crypto.js';
import { badRequest, unauthorized } from '../utils/errors.js';
import { branchName, commitSha, objectId, parse } from '../utils/validate.js';

/** Called by GitHub, not by signed-in people. The signature proves that a request is genuine. */
export const webhooks = Router();

const repository = z.object({ id: z.number() });
const pushEvent = z.object({
  repository: repository.extend({ pushed_at: z.number() }), ref: z.string().max(300), deleted: z.boolean().default(false),
  head_commit: z.object({ id: commitSha, message: z.string(), author: z.object({ name: z.string() }) }).nullish(),
});
const pullRequestEvent = z.object({
  repository, action: z.string(), number: z.number().int().positive(),
  pull_request: z.object({
    title: z.string(), updated_at: z.coerce.date(), user: z.object({ login: z.string() }).nullish(),
    head: z.object({ sha: commitSha, ref: branchName, repo: repository.nullish() }),
  }),
});

type RepoDoc = InferSchemaType<typeof Repository.schema> & { _id: Types.ObjectId };
const rawBody = express.raw({ type: () => true, limit: '5mb' });

/** Without a secret nothing is valid. */
function checkSignature(req: Request, secret?: string) {
  const body: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const given = Buffer.from(req.get('x-hub-signature-256') ?? '');
  const expected = Buffer.from(secret ? `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` : '');
  if (!expected.length || given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized('The webhook signature is not valid.');
  try { return JSON.parse(body.toString('utf8')) as unknown; } catch { throw badRequest('Set the webhook content type to application/json.'); }
}

/** Starts, moves or closes the pipeline that a push or pull request belongs to. */
async function handleEvent(repo: RepoDoc, event: string | undefined, payload: unknown) {
  await Repository.updateOne({ _id: repo._id }, { 'webhook.lastEventAt': new Date() });
  if (event === 'push') {
    const e = parse(pushEvent, payload);
    if (!e.ref.startsWith('refs/heads/')) return null;
    const branch = parse(branchName, e.ref.slice('refs/heads/'.length));
    if (e.deleted) return closePipeline(repo, { branch }, 'Closed: the branch was deleted.');
    return e.head_commit ? recordChange(repo, { trigger: 'push', branch, commit: e.head_commit.id, message: e.head_commit.message, author: e.head_commit.author.name, at: new Date(e.repository.pushed_at * 1000) }) : null;
  }
  if (event === 'pull_request') {
    const { action, number, pull_request: pr } = parse(pullRequestEvent, payload);
    if (action === 'closed') return closePipeline(repo, { pullRequest: number }, `Closed: pull request #${number} was closed.`);
    if (['opened', 'reopened', 'synchronize', 'ready_for_review'].includes(action)) {
      const branch = pr.head.repo?.id === repo.githubId ? pr.head.ref : `pull/${number}/head`;
      return recordChange(repo, { trigger: 'pull_request', branch, commit: pr.head.sha, message: pr.title, author: pr.user?.login ?? '', at: pr.updated_at, pullRequest: number });
    }
  }
  return null;
}

/** For repositories added by link. Each has its own secret. */
webhooks.post('/github/:id', rawBody, async (req, res) => {
  const { id } = parse(z.object({ id: objectId }), req.params);
  const repo = await Repository.findById(id).select('+webhook.secret').lean();
  // An unknown repository gets the same answer as a wrong signature.
  const payload = checkSignature(req, repo?.webhook?.secret ? decrypt(repo.webhook.secret) : undefined);
  if (parse(z.object({ repository }), payload).repository.id !== repo!.githubId) throw badRequest('This webhook belongs to another repository.');
  const pipeline = await inOrganization(repo!.organization, () => handleEvent(repo!, req.get('x-github-event'), payload));
  res.status(202).json({ pipeline: pipeline && pipelineId(pipeline) });
});

const appInstallation = z.object({ installation: z.object({ id: z.number() }) });

/** For the GitHub App: one address and one secret for all its installations, so every event is matched with what each workspace allowed. */
webhooks.post('/github-app', rawBody, async (req, res) => {
  const payload = checkSignature(req, env.GITHUB_APP_WEBHOOK_SECRET);
  const event = req.get('x-github-event');
  if (event === 'github_app_authorization') {
    const { action, sender } = parse(z.object({ action: z.string(), sender: z.object({ id: z.number() }) }), payload);
    if (action === 'revoked') await accountRevoked(sender.id);
  } else if (event === 'installation' || event === 'installation_repositories') {
    const { action, installation } = parse(appInstallation.extend({ action: z.string() }), payload);
    await installationChanged(installation.id, event === 'installation' ? action : '');
  } else if (event === 'push' || event === 'pull_request') {
    const { repository: r, installation } = parse(appInstallation.extend({ repository: repository.extend({ owner: z.object({ id: z.number() }) }) }), payload);
    await installationChanged(installation.id, '');
    const repos = await Repository.find({ githubId: r.id, githubAccountId: r.owner.id, shared: { $ne: false }, 'webhook.enabledAt': { $ne: null }, 'webhook.secret': null }).lean();
    for (const repo of repos) {
      // A problem in one workspace must not stop the others.
      await inOrganization(repo.organization, async () => { if (await isAuthorized(repo)) await handleEvent(repo, event, payload); }).catch((err) => { if (databaseGone(err)) throw err; logger.error({ err, repository: String(repo._id) }, 'Could not handle a GitHub event'); });
    }
  }
  res.status(202).json({ received: true }); // says nothing about who uses the repository
});
