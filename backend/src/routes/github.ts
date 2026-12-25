import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { limitByUser, requireAuth, requireRole } from '../middleware/auth.js';
import { requireRepositoryRoom } from '../services/plans.js';
import { Finding, GithubAccount, GithubOrganization, Pipeline, Repository } from '../models/index.js';
import { logActivity } from '../services/activity.js';
import { addRepository, availableOrganizations, currentOrganizations, disconnectAccount, finishConnection, linkOrganization, listRepositories, startConnection } from '../services/githubAccess.js';
import { installUrl, isAppReady } from '../services/githubApp.js';
import { logName } from '../services/visibility.js';
import { ApiError, conflict, notFound } from '../utils/errors.js';
import { objectId, parse } from '../utils/validate.js';

/** Connections to GitHub. Every member manages only their own account: nothing here lets an admin use, see or end somebody else's. */
export const github = Router();
github.use(requireAuth);
const developer = requireRole('Developer');
const admin = requireRole('Admin');
const limit = limitByUser(env.NODE_ENV === 'test' ? 1000 : 60);
const params = z.object({ id: objectId });

github.get('/', async (req, res) => {
  const { workspace, user, role } = req.auth!;
  const [account, { list, problem }, connections, repositories] = await Promise.all([
    GithubAccount.findOne({ workspace, user }).lean(),
    currentOrganizations(workspace),
    role === 'Admin' ? GithubAccount.countDocuments({ workspace, status: 'active' }) : null,
    Repository.find({ workspace, githubAccountId: { $ne: null } }).select('githubAccountId githubUser').lean(),
  ]);
  res.json({
    enabled: isAppReady(), installUrl: isAppReady() ? installUrl() : null, problem,
    account: account && {
      login: account.login, status: account.status, connectedAt: account.connectedAt,
      repositories: repositories.filter((r) => r.githubUser?.equals(user)).length,
    },
    organizations: list.map((o) => ({
      id: String(o._id), login: o.login, status: o.status, selection: o.selection, missing: o.missing, linkedBy: o.linkedByName, linkedAt: o.linkedAt, lastEventAt: o.lastEventAt ?? null,
      repositories: repositories.filter((r) => !r.githubUser && r.githubAccountId === o.accountId).length,
    })),
    personalConnections: connections, // admins learn how many there are, not whose
  });
});

github.post('/connect', developer, limit, (req, res) => { res.json({ url: startConnection(req.auth!) }); });

github.post('/callback', developer, limit, async (req, res) => {
  const { code, state } = parse(z.object({ code: z.string().min(1).max(500), state: z.string().min(1).max(2000) }), req.body);
  const { login } = await finishConnection(req.auth!, code, state);
  await logActivity(req.auth!.workspace, req.auth!.user, { type: 'integration', action: 'connected', target: 'their personal GitHub account' });
  res.json({ login });
});

/** Open to every role: people can always take back their own permission. */
github.delete('/account', async (req, res) => {
  const { workspace, user } = req.auth!;
  const ended = await disconnectAccount(workspace, user);
  if (!ended) throw notFound('GitHub account');
  await logActivity(workspace, user, { type: 'integration', action: 'disconnected', target: 'their personal GitHub account' });
  res.json({ revoked: ended.revoked });
});

github.get('/organizations/available', admin, limit, async (req, res) => { res.json(await availableOrganizations(req.auth!)); });

github.post('/organizations', admin, limit, async (req, res) => {
  const { accountId } = parse(z.object({ accountId: z.number().int().positive() }), req.body);
  const { workspace, user } = req.auth!;
  const login = await linkOrganization(req.auth!, accountId);
  await logActivity(workspace, user, { type: 'integration', action: 'linked the GitHub organization', target: login });
  res.status(204).end();
});

/** Ends this workspace's access. The app stays installed on GitHub, where only an owner can remove it. */
github.delete('/organizations/:id', admin, async (req, res) => {
  const { workspace, user } = req.auth!;
  const removed = await GithubOrganization.findOneAndDelete({ _id: parse(params, req.params).id, workspace }).lean();
  if (!removed) throw notFound('Organization');
  await logActivity(workspace, user, { type: 'integration', action: 'unlinked the GitHub organization', target: removed.login });
  res.status(204).end();
});

const source = z.union([z.literal('personal'), objectId]);

github.get('/repositories', developer, limit, async (req, res) => {
  const f = parse(z.object({ source, page: z.coerce.number().int().min(1).max(100).default(1) }), req.query);
  res.json(await listRepositories(req.auth!, f.source, f.page));
});

github.post('/repositories', developer, limit, async (req, res) => {
  const body = parse(z.object({
    source, names: z.array(z.string().regex(/^[\w.-]{1,100}$/).refine((n) => !/^\.+$/.test(n), 'Invalid name')).min(1).max(25), shared: z.boolean().default(false),
  }), req.body);
  const { workspace, user } = req.auth!;
  const added: string[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const name of new Set(body.names)) {
    try {
      const { repository, created } = await addRepository(req.auth!, body.source, name, body.shared);
      added.push(repository.name);
      await logActivity(workspace, user, { type: 'repository', action: created ? 'connected a new repository' : 'updated the GitHub access of', target: logName(repository) });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      failed.push({ name, error: err.message });
    }
  }
  res.status(added.length ? 201 : 409).json(added.length ? { added, failed } : { error: { code: 'github_access', message: failed.map((f) => `${f.name}: ${f.error}`).join(' ') } });
});

/** Only the member whose account it comes from decides who sees a personal repository. */
github.put('/repositories/:id/sharing', async (req, res) => {
  const { id } = parse(params, req.params);
  const { shared } = parse(z.object({ shared: z.boolean() }), req.body);
  const { workspace, user } = req.auth!;
  const repo = await Repository.findOne({ _id: id, workspace, githubUser: user }).lean();
  if (!repo) throw notFound('Personal repository');
  if ((repo.shared !== false) === shared) { res.status(204).end(); return; }
  if (!shared) {
    if (await Pipeline.exists({ repository: repo._id, open: true })) throw conflict('A pipeline of this repository is still open. Finish or reject it first.');
    if (await Finding.exists({ repository: repo._id, 'remediation.status': 'pending-approval' })) throw conflict('Closure evidence of this repository is waiting for approval. Finish the review first.');
  }
  // Without a pipeline nobody else needs, automatic ones end with sharing. Tasks of others end too: they could not open them.
  await requireRepositoryRoom(req.auth!.organization, shared ? undefined : user);
  await Repository.updateOne({ _id: repo._id }, { $set: { shared }, ...(!shared && { $unset: { webhook: 1 } }) });
  if (!shared) await Finding.updateMany({ repository: repo._id, 'remediation.task.assignee': { $ne: user } }, { $set: { 'remediation.task': null } });
  await logActivity(workspace, user, { type: 'repository', action: shared ? 'shared a personal repository with the workspace:' : 'stopped sharing', target: logName({ ...repo, shared }) });
  res.status(204).end();
});
