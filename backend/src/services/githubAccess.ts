import type { InferSchemaType, Types } from 'mongoose';
import { GithubAccount, GithubOrganization, Membership, Repository, User } from '../models/index.js';
import { isActive } from '../models/shared.js';
import { organizationOf } from '../models/tenant.js';
import { requireRepositoryRoom } from './plans.js';
import { acrossOrganizations } from '../models/tenant.js';
import { decrypt, encrypt, seal } from '../utils/crypto.js';
import { ApiError, badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { isDuplicate } from './accounts.js';
import { ask, failure, fetchRepo, repoPath } from './github.js';
import {
  authorizeUrl, dropToken, endGrant, exchangeCode, findInstallation, installationOf, isAppReady, missingPermissions, refreshGrant, repositoryToken, requireApp,
  type Grant, type Installation, type Tokens,
} from './githubApp.js';

/**
 * Decides which workspace and member may use which GitHub access. Tokens never leave the server and are never logged.
 * A personal account serves only the person who connected it. An organization serves the workspace an owner linked it to.
 */
type AccountDoc = InferSchemaType<typeof GithubAccount.schema> & { _id: Types.ObjectId };
type OrganizationDoc = InferSchemaType<typeof GithubOrganization.schema> & { _id: Types.ObjectId };
type RepoDoc = InferSchemaType<typeof Repository.schema> & { _id: Types.ObjectId };
export interface Member { workspace: Types.ObjectId; user: Types.ObjectId; session: Types.ObjectId }

const denied = (message: string) => new ApiError(409, 'github_access', message);
export const isDenied = (err: unknown) => err instanceof ApiError && err.code === 'github_access';
const ENDED = 'Your GitHub connection has ended. Connect your account again on the GitHub page.';

// Personal accounts --------------------------------------------------------------------------------

const STATE_MS = 10 * 60_000;
/** Derived from the state, so nothing has to be stored between the two steps. */
const verifierOf = (state: string) => seal(`github-pkce|${state}`);

export function startConnection(m: Member) {
  requireApp();
  // Encrypted and bound to this sign-in: a link prepared by somebody else cannot connect their account to this member.
  const state = encrypt(JSON.stringify({ user: String(m.user), workspace: String(m.workspace), session: String(m.session), until: Date.now() + STATE_MS }));
  return authorizeUrl(state, verifierOf(state));
}

function checkState(state: string, m: Member) {
  try {
    const s = JSON.parse(decrypt(state)) as { user: string; workspace: string; session: string; until: number };
    if (s.user === String(m.user) && s.workspace === String(m.workspace) && s.session === String(m.session) && s.until > Date.now()) return;
  } catch { /* not made by this server */ }
  throw badRequest('This GitHub sign-in has expired or was started elsewhere. Please connect again.');
}

const stored = (g: Grant) => ({ secrets: encrypt(JSON.stringify(g.tokens)), expiresAt: g.expiresAt, refreshingUntil: null });
const tokensOf = (a: { secrets?: string | null }) => (a.secrets ? (JSON.parse(decrypt(a.secrets)) as Tokens) : null);

export async function finishConnection(m: Member, code: string, state: string) {
  requireApp();
  checkState(state, m);
  const grant = await exchangeCode(code, verifierOf(state));
  if (!grant) throw badRequest('GitHub did not accept this sign-in. Please connect again.');
  const me = await ask('GET', '/user', { headers: { Authorization: `Bearer ${grant.tokens.access}` } });
  if (me.status !== 200) throw failure(me);
  const { id, login } = me.data as { id: number; login: string };
  const same = { workspace: m.workspace, user: m.user };
  try {
    const before = await GithubAccount.findOneAndUpdate(same, { $set: { githubId: id, login, status: 'active', connectedAt: new Date(), ...stored(grant) } }, { upsert: true }).select('+secrets').lean();
    if (before) await endAccount(before, before.githubId !== id);
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    await endGrant(grant.tokens.access, 'token');
    throw conflict('Another member of this workspace has already connected this GitHub account.');
  }
  confirmed.clear();
  return { login };
}

/** Ends stored tokens at GitHub. The grant stays if the same person uses it in another workspace. */
async function endAccount(a: AccountDoc, whole: boolean) {
  const tokens = tokensOf(a);
  if (!tokens || a.status === 'revoked') return true;
  let { access } = tokens;
  if (a.expiresAt && a.expiresAt.getTime() < Date.now() + 60_000 && tokens.refresh) { // GitHub accepts only a valid token here
    const fresh = await refreshGrant(tokens.refresh).catch(() => null);
    if (!fresh) return false;
    access = fresh.tokens.access;
  }
  const elsewhere = await acrossOrganizations(() => GithubAccount.exists({ githubId: a.githubId, status: 'active' }));
  return endGrant(access, whole && !elsewhere ? 'grant' : 'token');
}

/** Access ends here at once, whatever GitHub answers. null: nothing was connected. */
export async function disconnectAccount(workspace: Types.ObjectId, user: Types.ObjectId) {
  const account = await GithubAccount.findOneAndDelete({ workspace, user }).select('+secrets').lean();
  if (!account) return null;
  return { login: account.login, revoked: await endAccount(account, true) };
}

const revoke = (id: Types.ObjectId, secrets?: string | null) =>
  GithubAccount.updateOne({ _id: id, ...(secrets && { secrets }) }, { $set: { status: 'revoked', secrets: null, expiresAt: null } });

/** GitHub accepts a refresh token once, so requests that need a new one at the same moment share it. */
const refreshing = new Map<string, Promise<string>>();
const REFRESH_MS = 15_000; // longer than a request to GitHub may take

async function refresh(id: Types.ObjectId): Promise<string> {
  const account = await GithubAccount.findOne({ _id: id, status: 'active' }).select('+secrets').lean();
  const tokens = account && tokensOf(account);
  if (!account || !tokens) throw denied(ENDED);
  if (!account.expiresAt || account.expiresAt.getTime() > Date.now() + 5 * 60_000) return tokens.access; // refreshed meanwhile
  // The API and the workers are separate processes. If two of them used the same refresh token, the second would look like ended access.
  const now = new Date();
  const mine = await GithubAccount.updateOne({ _id: id, secrets: account.secrets, $or: [{ refreshingUntil: null }, { refreshingUntil: { $lt: now } }] }, { $set: { refreshingUntil: new Date(now.getTime() + REFRESH_MS) } });
  if (!mine.modifiedCount) {
    await new Promise((r) => setTimeout(r, 200));
    return refresh(id);
  }
  let grant: Grant | null;
  try {
    grant = tokens.refresh ? await refreshGrant(tokens.refresh) : null;
  } catch (err) { // GitHub did not answer: the next one may try at once
    await GithubAccount.updateOne({ _id: id, secrets: account.secrets }, { $set: { refreshingUntil: null } });
    throw err;
  }
  if (!grant) {
    if ((await revoke(id, account.secrets)).modifiedCount) throw denied(ENDED);
    return refresh(id);
  }
  const saved = await GithubAccount.updateOne({ _id: id, secrets: account.secrets }, { $set: stored(grant) });
  if (saved.modifiedCount) return grant.tokens.access;
  await endGrant(grant.tokens.access, 'token'); // disconnected in the meantime
  throw denied(ENDED);
}

function accessTokenOf(id: Types.ObjectId): Promise<string> {
  const key = String(id);
  const running = refreshing.get(key) ?? refresh(id).finally(() => refreshing.delete(key));
  refreshing.set(key, running);
  return running;
}

/** Reads from GitHub as the person, so GitHub itself decides what they may see. */
async function asPerson(account: { _id: Types.ObjectId }, path: string) {
  const token = await accessTokenOf(account._id);
  const res = await ask('GET', path, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status !== 401) return res;
  const now = await GithubAccount.findById(account._id).select('+secrets').lean();
  if (now && tokensOf(now)?.access === token) await revoke(account._id, now.secrets);
  throw denied(ENDED);
}

const ownAccount = async (workspace: Types.ObjectId, user: Types.ObjectId) => {
  requireApp();
  const account = await GithubAccount.findOne({ workspace, user }).lean();
  if (!account) throw denied('Connect your own GitHub account first.');
  if (account.status !== 'active') throw denied(ENDED);
  return account;
};

/** Notices within a minute that the person withdrew their permission on GitHub, even if the event did not arrive. */
const confirmed = new Map<string, number>();
async function confirmAccount(account: AccountDoc) {
  const key = String(account._id);
  if (Date.now() - (confirmed.get(key) ?? 0) < 60_000) return;
  const res = await asPerson(account, '/user');
  if (res.status !== 200) throw failure(res);
  if (confirmed.size > 1000) confirmed.clear();
  confirmed.set(key, Date.now());
}

async function installationsOf(account: { _id: Types.ObjectId }) {
  const list: Installation[] = [];
  for (let page = 1; page <= 10; page++) {
    const res = await asPerson(account, `/user/installations?per_page=100&page=${page}`);
    if (res.status !== 200) throw failure(res);
    const found = (res.data as { installations: Installation[] }).installations;
    list.push(...found);
    if (found.length < 100) break;
  }
  return list;
}

// Organizations ------------------------------------------------------------------------------------

const ownsOrganization = async (account: { _id: Types.ObjectId }, login: string) => {
  const res = await asPerson(account, `/user/memberships/orgs/${encodeURIComponent(login)}`);
  if (res.limited || res.status >= 500) throw failure(res);
  const m = res.data as { role?: string; state?: string } | null;
  return res.status === 200 && m?.role === 'admin' && m.state === 'active';
};

/** The organizations with the app that this person can see, and whether they own them on GitHub. */
export async function availableOrganizations(m: Member) {
  const account = await ownAccount(m.workspace, m.user);
  const installed = (await installationsOf(account)).filter((i) => i.account.type === 'Organization');
  const linked = await GithubOrganization.find({ workspace: m.workspace, status: { $ne: 'removed' } }).select('installationId').lean();
  return Promise.all(installed.map(async (i) => ({
    accountId: i.account.id, login: i.account.login, selection: i.repository_selection, suspended: Boolean(i.suspended_at),
    owner: await ownsOrganization(account, i.account.login), linked: linked.some((l) => l.installationId === i.id),
  })));
}

const facts = (i: Installation) => ({
  login: i.account.login, selection: i.repository_selection, status: i.suspended_at ? 'suspended' as const : 'active' as const, missing: missingPermissions(i) as string[],
});

/** The installation comes from GitHub's answer to this person, never from the browser, where its number could be made up. */
export async function linkOrganization(m: Member, accountId: number) {
  const account = await ownAccount(m.workspace, m.user);
  const installation = (await installationsOf(account)).find((i) => i.account.type === 'Organization' && i.account.id === accountId);
  if (!installation) throw notFound('Installation');
  if (!(await ownsOrganization(account, installation.account.login))) throw forbidden('Only an owner of this organization on GitHub can link it.');
  const name = (await User.findById(m.user).select('name').lean())?.name ?? 'Unknown';
  const set = { $set: { installationId: installation.id, ...facts(installation), linkedBy: m.user, linkedByName: name, linkedAt: new Date() } };
  const where = { workspace: m.workspace, accountId };
  try { await GithubOrganization.updateOne(where, set, { upsert: true }); }
  catch (err) { if (!isDuplicate(err)) throw err; await GithubOrganization.updateOne(where, set); }
  return installation.account.login;
}

const checked = new Map<string, number>();
/** Compares the stored state with GitHub, at most once a minute. The webhook does the same at once, if GitHub can reach this server. */
export async function currentOrganizations(workspace: Types.ObjectId) {
  const list = await GithubOrganization.find({ workspace }).sort({ login: 1 }).lean();
  if (!isAppReady()) return { list, problem: null };
  let problem: string | null = null;
  await Promise.all(list.filter((o) => o.status !== 'removed' && Date.now() - (checked.get(String(o._id)) ?? 0) > 60_000).map(async (o) => {
    try {
      const i = await findInstallation(o.installationId);
      Object.assign(o, i ? facts(i) : { status: 'removed' });
      await GithubOrganization.updateOne({ _id: o._id, installationId: o.installationId, status: { $ne: 'removed' } }, { $set: i ? facts(i) : { status: 'removed' } });
      if (checked.size > 1000) checked.clear();
      checked.set(String(o._id), Date.now());
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      problem = err.message; // show what is stored
    }
  }));
  return { list, problem };
}

// Repositories -------------------------------------------------------------------------------------

/** Whether RepoKavach itself still allows it. Asks only the database, so a disconnect counts at once. */
async function authorize(repo: RepoDoc): Promise<{ account?: AccountDoc; organization?: OrganizationDoc }> {
  if (!isAppReady()) throw denied('GitHub accounts and organizations are not set up on this server any more.');
  if (repo.githubUser) {
    const [account, member] = await Promise.all([
      GithubAccount.findOne({ workspace: repo.workspace, user: repo.githubUser, githubId: repo.githubAccountId!, status: 'active' }).lean(),
      Membership.findOne({ workspace: repo.workspace, user: repo.githubUser, role: { $ne: 'Viewer' }, ...isActive }).lean(),
    ]);
    if (!account || !member) throw denied(`The personal GitHub account that gave access to ${repo.owner}/${repo.name} is no longer connected. Its owner has to connect it again.`);
    return { account };
  }
  const organization = await GithubOrganization.findOne({ workspace: repo.workspace, accountId: repo.githubAccountId! }).lean();
  if (organization?.status === 'suspended') throw denied(`The GitHub App is suspended in the organization ${organization.login}. An owner can continue it on GitHub.`);
  if (organization?.status !== 'active') throw denied(`The GitHub organization ${repo.owner} is no longer linked. An owner has to link it again.`);
  return { organization };
}

export const isAuthorized = (repo: RepoDoc) => authorize(repo).then(() => true, (err) => { if (isDenied(err)) return false; throw err; });

/** Asks GitHub which installation covers the repository, and accepts only the one it was authorized for. */
async function mint(repo: Pick<RepoDoc, 'owner' | 'name' | 'githubId'>, accountId: number, organization?: OrganizationDoc) {
  const no = () => denied(`RepoKavach may not read ${repo.owner}/${repo.name} any more. Add the repository to the GitHub App's installation on GitHub.`);
  const i = await installationOf(repo.owner, repo.name);
  if (!i || i.account.id !== accountId) throw no();
  if (i.suspended_at) throw denied(`The GitHub App is suspended for ${i.account.login}.`);
  if (organization && organization.installationId !== i.id) throw denied(`The GitHub App was installed again in ${i.account.login}. An owner has to link the organization again.`);
  const token = await repositoryToken(i.id, repo.githubId);
  if (!token) throw no();
  return token;
}

/** A new token for one repository, for a scan. The caller ends it with `dropToken`. Undefined: a public repository that needs none. */
export async function newTokenFor(repo: RepoDoc) {
  if (!repo.githubAccountId) return undefined;
  const { account, organization } = await authorize(repo);
  if (account) await confirmAccount(account);
  return mint(repo, repo.githubAccountId, organization);
}

const TOKEN_MS = 5 * 60_000;
const tokens = new Map<string, { at: number; token: Promise<string> }>();

/** The same for showing branches and commits, kept in memory for a few minutes. Whether it may be used is checked every time. */
export async function tokenFor(repo: RepoDoc) {
  if (!repo.githubAccountId) return undefined;
  const { account, organization } = await authorize(repo);
  if (account) await confirmAccount(account);
  for (const [k, t] of tokens) if (Date.now() - t.at > TOKEN_MS) tokens.delete(k);
  const key = [repo._id, repo.githubId, repo.githubAccountId, organization?.installationId].join('|');
  const known = tokens.get(key);
  if (known) return known.token;
  const token = mint(repo, repo.githubAccountId, organization);
  tokens.set(key, { at: Date.now(), token });
  token.catch(() => tokens.delete(key));
  return token;
}
export const forgetGithub = () => { for (const m of [tokens, confirmed, checked, refreshing]) m.clear(); }; // for tests

interface GhListed { id: number; name: string; private: boolean; language: string | null; owner: { id: number; login: string }; permissions?: { admin?: boolean; push?: boolean } }
const mayAdd = (r: GhListed) => Boolean(r.permissions?.push || r.permissions?.admin);

/** `source` is "personal" or the id of a linked organization. */
async function sourceOf(m: Member, source: string) {
  const account = await ownAccount(m.workspace, m.user);
  if (source === 'personal') return { account, accountId: account.githubId, organization: undefined };
  const organization = await GithubOrganization.findOne({ _id: source, workspace: m.workspace }).lean();
  if (!organization) throw notFound('Organization');
  if (organization.status !== 'active') throw denied(`The organization ${organization.login} is not available at the moment.`);
  return { account, accountId: organization.accountId, organization };
}

/** The repositories the app may read and this person can see on GitHub. */
export async function listRepositories(m: Member, source: string, page: number) {
  const { account, accountId, organization } = await sourceOf(m, source);
  const installation = (await installationsOf(account)).find((i) => i.account.id === accountId && (!organization || i.id === organization.installationId));
  if (!installation) return { installed: false, items: [], total: 0 };
  const res = await asPerson(account, `/user/installations/${installation.id}/repositories?per_page=100&page=${page}`);
  if (res.status !== 200) throw failure(res);
  const { repositories, total_count: total } = res.data as { repositories: GhListed[]; total_count: number };
  const connected = await Repository.find({ workspace: m.workspace, githubId: { $in: repositories.map((r) => r.id) }, githubAccountId: accountId, githubUser: organization ? null : m.user }).select('githubId').lean();
  return {
    installed: true, total,
    items: repositories.map((r) => ({
      owner: r.owner.login, name: r.name, private: r.private, language: r.language, allowed: mayAdd(r), connected: connected.some((c) => c.githubId === r.id),
    })),
  };
}

/** Adds one repository with the person's own rights: they need write access to it on GitHub, and the app must be allowed to read it. */
export async function addRepository(m: Member, source: string, name: string, shared: boolean) {
  const { account, accountId, organization } = await sourceOf(m, source);
  const owner = organization?.login ?? account.login;
  const res = await asPerson(account, repoPath(owner, name));
  if (res.status === 404) throw notFound('Repository');
  if (res.status !== 200) throw failure(res);
  const seen = res.data as GhListed;
  if (seen.owner.id !== accountId) throw denied('This repository belongs to another GitHub account.');
  if (!mayAdd(seen)) throw forbidden('You need write access to this repository on GitHub to add it.');
  const token = await mint({ owner: seen.owner.login, name: seen.name, githubId: seen.id }, accountId, organization);
  try {
    const { sizeKb: _size, ...info } = await fetchRepo(seen.owner.login, seen.name, token);
    if (info.githubId !== seen.id) throw denied('This repository has just changed on GitHub. Please try again.');
    const values = { ...info, githubAccountId: accountId, githubUser: organization ? null : m.user, ...(organization && { shared: true }) };
    const where = { workspace: m.workspace, githubId: info.githubId };
    const taken = () => conflict('This repository cannot be added. It is already connected in another way.');
    // What another member keeps to themselves stays theirs.
    const updated = await Repository.findOneAndUpdate({ ...where, $or: [{ shared: { $ne: false } }, { githubUser: m.user }] }, { $set: values }, { returnDocument: 'after' });
    if (updated) return { repository: updated.toObject(), created: false };
    await requireRepositoryRoom(await organizationOf(m.workspace), organization || shared ? undefined : m.user);
    try {
      return { repository: (await Repository.create({ ...values, workspace: m.workspace, shared: organization ? true : shared })).toObject(), created: true };
    } catch (err) { if (isDuplicate(err)) throw taken(); throw err; }
  } finally { await dropToken(token); }
}

// Events from GitHub -------------------------------------------------------------------------------

/** `account` withdrew its permission on GitHub. */
export const accountRevoked = (githubId: number) => GithubAccount.updateMany({ githubId }, { $set: { status: 'revoked', secrets: null, expiresAt: null } });

export async function installationChanged(installationId: number, action: string) {
  const where = { installationId, status: { $ne: 'removed' as const } };
  const status = action === 'deleted' ? 'removed' : action === 'suspend' ? 'suspended' : action === 'unsuspend' ? 'active' : null;
  await GithubOrganization.updateMany(where, { $set: { lastEventAt: new Date(), ...(status && { status }) } });
  checked.clear(); // the page asks GitHub for the rest
}
