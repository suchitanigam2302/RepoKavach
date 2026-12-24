import { createHash } from 'node:crypto';
import { ApiError, badRequest, notFound } from '../utils/errors.js';

/** The only client of GitHub's API. Names are checked before they are placed in a URL or a git command. */
const API = 'https://api.github.com';
const TTL_MS = 60_000;
const cache = new Map<string, { at: number; data: unknown }>();

export interface Answer { status: number; data: unknown; /** The request limit was reached. */ limited: boolean; resetAt: number }

/** One request. Any status is an answer; it only throws if there is none. */
export async function ask(method: 'GET' | 'POST' | 'DELETE', address: string, o: { headers?: Record<string, string>; body?: object } = {}): Promise<Answer> {
  let res: Response, text: string;
  try {
    res = await fetch(address.startsWith('https://') ? address : API + address, {
      method, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'osec', ...(o.body && { 'Content-Type': 'application/json' }), ...o.headers },
      ...(o.body && { body: JSON.stringify(o.body) }), signal: AbortSignal.timeout(10_000),
    });
    text = await res.text();
  } catch {
    throw new ApiError(502, 'github_unreachable', 'GitHub could not be reached. Please try again.');
  }
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON: the status says enough */ }
  return {
    status: res.status, data, limited: res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0'),
    resetAt: Number(res.headers.get('x-ratelimit-reset')) * 1000,
  };
}

/** What people are told about an answer that is not the expected one. */
export function failure(res: Answer) {
  if (!res.limited) return new ApiError(502, 'github_error', `GitHub answered with an error (${res.status}).`);
  return new ApiError(503, 'github_limit', `GitHub's hourly request limit was reached. Try again in ${Math.max(1, Math.ceil((res.resetAt - Date.now()) / 60_000))} min.`);
}

/** Without a token GitHub shows only public data. Answers are kept per token, so one that was read with a token is never given to somebody else. */
async function get<T>(path: string, o: { token?: string; fresh?: boolean } = {}): Promise<T> {
  const key = `${o.token ? createHash('sha256').update(o.token).digest('hex') : ''}|${path}`;
  const hit = o.fresh ? undefined : cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data as T;
  const res = await ask('GET', path, o.token ? { headers: { Authorization: `Bearer ${o.token}` } } : {});
  if (res.status === 404 || res.status === 422) {
    throw new ApiError(404, 'not_found', o.token ? 'GitHub does not show this to RepoKavach.' : 'GitHub has no public repository at this address. To add a private one, connect GitHub on the Integrations page.');
  }
  if (res.status !== 200) throw failure(res);
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), data: res.data });
  return res.data as T;
}

export function parseRepoUrl(url: string): { owner: string; name: string } {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([\w.-]{1,100}?)(?:\.git)?\/?$/.exec(url.trim());
  if (!match || /^\.+$/.test(match[2]!)) throw badRequest('Enter a GitHub link such as https://github.com/owner/repository');
  return { owner: match[1]!, name: match[2]! };
}

/** How many requests GitHub still accepts from this server. Asking does not count as one. */
export async function fetchLimit() {
  const { rate } = await get<{ rate: { limit: number; remaining: number; reset: number } }>('/rate_limit', { fresh: true });
  return { limit: rate.limit, remaining: rate.remaining, resetAt: new Date(rate.reset * 1000) };
}

interface GhRepo { id: number; name: string; owner: { login: string }; language: string | null; default_branch: string; private: boolean; size: number }
interface GhBranch { name: string; protected: boolean; commit: { sha: string } }
interface GhCommit { sha: string; commit: { message: string; author: { name: string; date: string } | null } }

export const repoPath = (owner: string, name: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

export async function fetchRepo(owner: string, name: string, token?: string) {
  const r = await get<GhRepo>(repoPath(owner, name), { token });
  return {
    githubId: r.id, owner: r.owner.login, name: r.name, language: r.language ?? 'Unknown',
    defaultBranch: r.default_branch, private: r.private, sizeKb: r.size,
  };
}

/** Up to 100 branches, default first. */
export async function fetchBranches(owner: string, name: string, defaultBranch: string, token?: string) {
  const list = await get<GhBranch[]>(`${repoPath(owner, name)}/branches?per_page=100`, { token });
  return list
    .map((b) => ({ name: b.name, commit: b.commit.sha.slice(0, 7), protected: b.protected }))
    .sort((a, b) => Number(b.name === defaultBranch) - Number(a.name === defaultBranch));
}

/** The newest commit of one branch. Never cached, because a pipeline must not start from old code. */
export async function fetchHead(owner: string, name: string, branch: string, token?: string) {
  try {
    const { commit } = await get<{ commit: GhCommit }>(`${repoPath(owner, name)}/branches/${encodeURIComponent(branch)}`, { token, fresh: true });
    return { commit: commit.sha, message: commit.commit.message, author: commit.commit.author?.name ?? '' };
  } catch (err) {
    throw err instanceof ApiError && err.status === 404 ? notFound('Branch') : err;
  }
}

/** Turns a short or full commit id into the full one, and fails if the repository does not have it. */
export async function fetchCommit(owner: string, name: string, commit: string, token?: string) {
  try {
    return (await get<GhCommit>(`${repoPath(owner, name)}/commits/${encodeURIComponent(commit)}`, { token })).sha;
  } catch (err) {
    throw err instanceof ApiError && err.status === 404 ? badRequest('This repository has no such commit on GitHub. Push the fix first.') : err;
  }
}

export async function fetchCommits(owner: string, name: string, token?: string) {
  const list = await get<GhCommit[]>(`${repoPath(owner, name)}/commits?per_page=6`, { token });
  return list.map((c) => ({
    hash: c.sha.slice(0, 7), message: c.commit.message.split('\n')[0]!, author: c.commit.author?.name ?? 'Unknown', date: c.commit.author?.date ?? null,
  }));
}
