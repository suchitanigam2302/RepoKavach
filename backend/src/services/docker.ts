import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { Integration, Repository } from '../models/index.js';
import { containerRisks, portsOf } from '../scanners/containerRisks.js';
import { containerLogs, engineInfo, listContainers, listImages, usage } from '../scanners/docker.js';
import { ApiError, conflict } from '../utils/errors.js';
import { logActivity } from './activity.js';
import { isDockerKey, savedSecrets } from './integrations.js';
import { visibleRepos, type Viewer } from './visibility.js';

/**
 * This server has one Docker engine but many workspaces, and anyone can register one. A workspace may see the engine only
 * while the key it saved equals DOCKER_ACCESS_KEY, which only the person who runs the server knows. Changing it locks everyone out.
 */
async function accessOf(workspace: Types.ObjectId) {
  if (!env.DOCKER_ACCESS_KEY) return 'off' as const;
  const saved = await Integration.findOne({ workspace, kind: 'docker', connected: true }).select('+secrets').lean();
  if (!saved) return 'disconnected' as const;
  return isDockerKey(savedSecrets(saved.secrets).accessKey) ? 'connected' as const : 'revoked' as const;
}

const refusals = {
  off: 'Docker access is not set up on this server.',
  disconnected: 'Docker is not connected. An admin can connect it on the Integrations page.',
  revoked: 'The Docker access key of this server has changed. An admin has to enter the new one on the Integrations page.',
};

/** Every use of Docker for a workspace starts here, scans included. */
export async function requireDocker(workspace: Types.ObjectId) {
  const access = await accessOf(workspace);
  if (access !== 'connected') throw conflict(refusals[access]);
}

/** Several open pages share one answer, so polling does not start a program for each of them. */
const answers = new Map<string, { at: number; result: Promise<unknown> }>();
export const forgetDocker = () => answers.clear(); // for tests
function shared<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
  const known = answers.get(key);
  if (known && Date.now() - known.at < ms) return known.result as Promise<T>;
  const result = load();
  answers.set(key, { at: Date.now(), result });
  return result;
}
const containers = () => shared('containers', 3000, listContainers);
const images = () => shared('images', 3000, listImages);

/** Never throws because of Docker: a problem is the status. */
export async function dockerStatus(workspace: Types.ObjectId) {
  const access = await accessOf(workspace);
  const result = { checkedAt: new Date(), engine: null as { version: string; os: string; containers: number; running: number; images: number } | null };
  if (access !== 'connected') return { state: access, detail: refusals[access], ...result };
  try {
    const [info, all, stored] = await Promise.all([shared('engine', 3000, engineInfo), containers(), images()]);
    return { state: access, detail: 'Docker is running.', ...result, engine: { ...info, containers: all.length, running: all.filter((c) => c.State.Running).length, images: stored.length } };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    return { state: 'unavailable' as const, detail: err.message, ...result };
  }
}

export async function presentContainers(workspace: Types.ObjectId) {
  await requireDocker(workspace);
  // The figures are only an extra: without them the list is still right.
  const [all, stored, used] = await Promise.all([containers(), images(), shared('usage', 5000, usage).catch(() => null)]);
  return all.map((c) => {
    const current = stored.find((i) => i.tags.includes(/:[^/]+$/.test(c.Config.Image) ? c.Config.Image : `${c.Config.Image}:latest`));
    const { Status, Running, Health, StartedAt, FinishedAt, ExitCode, OOMKilled } = c.State;
    return {
      id: c.Id, name: c.Name.replace(/^\//, ''), image: c.Config.Image, state: Status, health: Running ? Health?.Status ?? null : null, createdAt: c.Created,
      startedAt: StartedAt.startsWith('0001') ? null : StartedAt, finishedAt: Running || FinishedAt.startsWith('0001') ? null : FinishedAt,
      exitCode: Running ? null : ExitCode, outOfMemory: OOMKilled ?? false, restarts: c.RestartCount ?? 0,
      outdated: Boolean(current && current.id !== c.Image), // the tag now means a newer image than the one it runs
      ports: portsOf(c), usage: (Running && used?.get(c.Id)) || null, risks: containerRisks(c),
    };
  }).sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || a.name.localeCompare(b.name));
}

export async function presentImages(viewer: Viewer) {
  const { workspace } = viewer;
  await requireDocker(workspace);
  const [all, stored, linked] = await Promise.all([containers(), images(), Repository.find({ ...visibleRepos(viewer), image: { $ne: null } }).select('owner name image').lean()]);
  return stored.map((i) => ({
    ...i,
    containers: all.filter((c) => c.Image === i.id).map((c) => ({ name: c.Name.replace(/^\//, ''), running: c.State.Running })),
    repositories: linked.filter((r) => i.tags.includes(r.image!)).map((r) => ({ id: String(r._id), name: `${r.owner}/${r.name}`, image: r.image! })),
  })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const viewed = new Map<string, number>();
const AGAIN_MS = 10 * 60_000;

export async function readLogs(workspace: Types.ObjectId, user: Types.ObjectId, id: string, tail: number) {
  await requireDocker(workspace);
  const logs = await containerLogs(id, tail);
  // Logs can contain personal data, so the activity log says who read them. Refreshing is not a new entry.
  const [key, now] = [`${user}|${workspace}|${logs.name}`, Date.now()];
  for (const [k, at] of viewed) if (now - at > AGAIN_MS) viewed.delete(k);
  if (!viewed.has(key)) {
    viewed.set(key, now);
    await logActivity(workspace, user, { type: 'integration', action: 'viewed the logs of container', target: logs.name });
  }
  return { ...logs, readAt: new Date() };
}
