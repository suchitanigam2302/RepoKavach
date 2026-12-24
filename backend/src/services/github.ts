import { ApiError, badRequest } from '../utils/errors.js';

/** Public GitHub data only. Names are checked before they are placed in a URL or a git command. */
const API = 'https://api.github.com';
const TTL_MS = 60_000;
const cache = new Map<string, { at: number; data: unknown }>();

async function get<T>(path: string): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data as T;
  let res: Response;
  try {
    res = await fetch(API + path, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'osec' }, signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ApiError(502, 'github_unreachable', 'GitHub could not be reached. Please try again.');
  }
  if (res.status === 404) throw new ApiError(404, 'not_found', 'GitHub has no public repository at this address. Private repositories are not supported yet.');
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
    const minutes = Math.max(1, Math.ceil((Number(res.headers.get('x-ratelimit-reset')) * 1000 - Date.now()) / 60_000));
    throw new ApiError(503, 'github_limit', `GitHub's hourly request limit was reached. Try again in ${minutes} min.`);
  }
  if (!res.ok) throw new ApiError(502, 'github_error', `GitHub answered with an error (${res.status}).`);
  const data = (await res.json()) as T;
  if (cache.size > 500) cache.clear();
  cache.set(path, { at: Date.now(), data });
  return data;
}

export function parseRepoUrl(url: string): { owner: string; name: string } {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([\w.-]{1,100}?)(?:\.git)?\/?$/.exec(url.trim());
  if (!match || /^\.+$/.test(match[2]!)) throw badRequest('Enter a GitHub link such as https://github.com/owner/repository');
  return { owner: match[1]!, name: match[2]! };
}

interface GhRepo { id: number; name: string; owner: { login: string }; language: string | null; default_branch: string; private: boolean; size: number }
interface GhBranch { name: string; protected: boolean; commit: { sha: string } }
interface GhCommit { sha: string; commit: { message: string; author: { name: string; date: string } | null } }

const repoPath = (owner: string, name: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

export async function fetchRepo(owner: string, name: string) {
  const r = await get<GhRepo>(repoPath(owner, name));
  return {
    githubId: r.id, owner: r.owner.login, name: r.name, language: r.language ?? 'Unknown',
    defaultBranch: r.default_branch, private: r.private, sizeKb: r.size,
  };
}

/** Up to 100 branches, default first. */
export async function fetchBranches(owner: string, name: string, defaultBranch: string) {
  const list = await get<GhBranch[]>(`${repoPath(owner, name)}/branches?per_page=100`);
  return list
    .map((b) => ({ name: b.name, commit: b.commit.sha.slice(0, 7), protected: b.protected }))
    .sort((a, b) => Number(b.name === defaultBranch) - Number(a.name === defaultBranch));
}

export async function fetchCommits(owner: string, name: string) {
  const list = await get<GhCommit[]>(`${repoPath(owner, name)}/commits?per_page=6`);
  return list.map((c) => ({
    hash: c.sha.slice(0, 7), message: c.commit.message.split('\n')[0]!, author: c.commit.author?.name ?? 'Unknown', date: c.commit.author?.date ?? null,
  }));
}
