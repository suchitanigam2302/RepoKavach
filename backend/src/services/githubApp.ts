import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { ApiError, conflict } from '../utils/errors.js';
import { ask, failure, repoPath } from './github.js';

/** Talks to GitHub as RepoKavach's GitHub App. It knows nothing about workspaces or members: `githubAccess.ts` decides who may use what. */
export const isAppReady = () => Boolean(env.GITHUB_APP_SLUG);
export function requireApp() {
  if (!isAppReady()) throw conflict('GitHub accounts and organizations are not set up on this server. Public repositories can still be added by link.');
}
export const installUrl = () => `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`;
export const callbackUrl = () => `${env.APP_URL.replace(/\/$/, '')}/github/callback`;

/** What the app needs. Everything is read-only. */
const needed = ['contents', 'metadata', 'pull_requests', 'members'] as const;

export interface Installation {
  id: number; account: { id: number; login: string; type: string }; repository_selection: 'all' | 'selected';
  suspended_at?: string | null; permissions?: Record<string, string>;
}
export const missingPermissions = (i: Installation) => needed.filter((p) => !i.permissions?.[p] && (p !== 'members' || i.account.type === 'Organization'));

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
/** Signed with the app's private key, and valid for a few minutes only. */
const appToken = () => {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign({ iat: now - 60, exp: now + 8 * 60 }, env.GITHUB_APP_PRIVATE_KEY, { algorithm: 'RS256', issuer: env.GITHUB_APP_CLIENT_ID });
};

/** True if GitHub accepts the settings of this server. */
export async function checkApp() {
  const { status } = await ask('GET', '/app', { headers: bearer(appToken()) });
  return status === 200;
}

/** null: GitHub has no such installation any more. */
export async function findInstallation(id: number) {
  const res = await ask('GET', `/app/installations/${id}`, { headers: bearer(appToken()) });
  if (res.status === 404) return null;
  if (res.status !== 200) throw failure(res);
  return res.data as Installation;
}

/** The installation that covers a repository. null: the app may not read it. */
export async function installationOf(owner: string, name: string) {
  const res = await ask('GET', `${repoPath(owner, name)}/installation`, { headers: bearer(appToken()) });
  if (res.status === 404) return null;
  if (res.status !== 200) throw failure(res);
  return res.data as Installation;
}

/** A token that can read one repository and nothing else, for at most an hour. null: the app may not read it. */
export async function repositoryToken(installation: number, repository: number) {
  const res = await ask('POST', `/app/installations/${installation}/access_tokens`, {
    headers: bearer(appToken()), body: { repository_ids: [repository], permissions: { contents: 'read', metadata: 'read' } },
  });
  if ([403, 404, 422].includes(res.status) && !res.limited) return null;
  if (res.status !== 201) throw failure(res);
  return (res.data as { token: string }).token;
}

/** Ends a repository token early. It would end by itself, so a failure is only logged. */
export async function dropToken(token: string) {
  await ask('DELETE', '/installation/token', { headers: bearer(token) }).catch((err) => logger.warn({ err }, 'Could not end a GitHub token'));
}

// Signing in with a personal account ---------------------------------------------------------------

export interface Tokens { access: string; refresh: string | null }
export interface Grant { tokens: Tokens; expiresAt: Date | null }

export const authorizeUrl = (state: string, verifier: string) => `https://github.com/login/oauth/authorize?${new URLSearchParams({
  client_id: env.GITHUB_APP_CLIENT_ID, redirect_uri: callbackUrl(), state, allow_signup: 'false',
  code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
})}`;

/** null: GitHub refused the code or the refresh token. */
async function exchange(values: Record<string, string>): Promise<Grant | null> {
  const res = await ask('POST', 'https://github.com/login/oauth/access_token', {
    headers: { Accept: 'application/json' }, body: { client_id: env.GITHUB_APP_CLIENT_ID, client_secret: env.GITHUB_APP_CLIENT_SECRET, ...values },
  });
  const data = (res.data ?? {}) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  if (res.status >= 500 || res.limited) throw failure(res);
  if (data.error === 'incorrect_client_credentials' || data.error === 'redirect_uri_mismatch') {
    logger.error({ reason: data.error }, 'GitHub does not accept the GitHub App settings');
    throw new ApiError(502, 'github_setup', 'GitHub does not accept the GitHub App settings of this server. The person who runs it has to check them.');
  }
  if (!data.access_token) return null; // errors arrive with status 200
  return { tokens: { access: data.access_token, refresh: data.refresh_token ?? null }, expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : null };
}
export const exchangeCode = (code: string, verifier: string) => exchange({ code, code_verifier: verifier, redirect_uri: callbackUrl() });
export const refreshGrant = (refresh: string) => exchange({ grant_type: 'refresh_token', refresh_token: refresh });

/** Ends the token, or everything the person allowed RepoKavach to do. False: GitHub did not confirm it. */
export async function endGrant(access: string, what: 'token' | 'grant') {
  const basic = Buffer.from(`${env.GITHUB_APP_CLIENT_ID}:${env.GITHUB_APP_CLIENT_SECRET}`).toString('base64');
  try {
    const { status } = await ask('DELETE', `/applications/${env.GITHUB_APP_CLIENT_ID}/${what}`, { headers: { Authorization: `Basic ${basic}` }, body: { access_token: access } });
    return status === 204;
  } catch { return false; }
}
