import { tmpdir } from 'node:os';
import { ApiError, notFound } from '../utils/errors.js';
import { secretEnv, type ContainerInfo } from './containerRisks.js';
import { capture } from './run.js';

/**
 * Reads the Docker engine that also runs the scanners. Only these commands are ever used, and all of them only read:
 * version, ps, inspect, logs, stats, image ls, image inspect (and image save, in tools.ts). Never add one that changes something.
 */
const MB = 1024 * 1024;
export const dockerUnavailable = (message: string) => new ApiError(502, 'docker_unavailable', message);

function explain(log: string) {
  if (/permission denied/i.test(log)) return 'RepoKavach is not allowed to use Docker on this server.';
  if (/cannot connect|error during connect|is the docker daemon running|failed to connect|connection refused|cannot find the file|docker desktop is/i.test(log)) return 'Docker is not running on this server.';
  return null;
}

async function docker(args: string[], options: { maxBytes?: number; tail?: boolean; okCodes?: number[] } = {}) {
  let result;
  try {
    result = await capture('docker', args, { timeoutMs: 15_000, maxBytes: options.maxBytes ?? 20 * MB, tail: options.tail, tempDir: tmpdir() });
  } catch (err) {
    throw dockerUnavailable((err as NodeJS.ErrnoException).code === 'ENOENT' ? 'Docker is not installed on this server.' : 'Docker did not answer in time.');
  }
  if (result.code === 0 || options.okCodes?.includes(result.code)) return result;
  if (/no such (container|image|object)/i.test(result.stderr)) throw notFound(args[0] === 'image' ? 'Image' : 'Container');
  throw dockerUnavailable(explain(result.stderr) ?? 'Docker answered with an error.');
}
const lines = <T>(text: string) => text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as T);

export async function engineInfo() {
  // The client answers even if the engine does not, with an error code and no Server part.
  const { stdout } = await docker(['version', '--format', '{{json .Server}}']);
  const server = JSON.parse(stdout) as { Version?: string; Os?: string; Arch?: string } | null;
  if (!server?.Version) throw dockerUnavailable('Docker is not running on this server.');
  return { version: server.Version, os: `${server.Os}/${server.Arch}` };
}

/** Inspects many objects. One that disappears meanwhile is left out: the others are still printed. */
async function inspect<T>(kind: 'container' | 'image', ids: string[]) {
  const found: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { code, stdout, stderr } = await docker([kind, 'inspect', ...ids.slice(i, i + 100)], { okCodes: [1] });
    if (code && !/no such/i.test(stderr)) throw dockerUnavailable(explain(stderr) ?? 'Docker answered with an error.');
    found.push(...(JSON.parse(stdout || '[]') as T[]));
  }
  return found;
}

export async function listContainers() {
  const { stdout } = await docker(['ps', '--all', '--quiet', '--no-trunc']);
  return inspect<ContainerInfo>('container', stdout.split('\n').filter(Boolean));
}

/** Processor and memory use. Takes about two seconds, because Docker measures it. */
export async function usage() {
  const { stdout } = await docker(['stats', '--no-stream', '--no-trunc', '--format', '{{json .}}']);
  return new Map(lines<{ ID: string; CPUPerc: string; MemUsage: string; MemPerc: string }>(stdout).map((s) => [s.ID, { cpu: s.CPUPerc, memory: s.MemUsage.split(' / ')[0]!, memoryPercent: s.MemPerc }]));
}

const units: Record<string, number> = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };
const bytesOf = (size: string) => { const [, n, unit] = /^([\d.]+)\s*([A-Z]+)/i.exec(size) ?? []; return Math.round(Number(n ?? 0) * (units[unit?.toUpperCase() ?? ''] ?? 1)); };

export interface DockerImage { id: string; tags: string[]; size: number; createdAt: string }
/** One entry per image, with all its tags. */
export async function listImages(): Promise<DockerImage[]> {
  const { stdout } = await docker(['image', 'ls', '--no-trunc', '--format', '{{json .}}']);
  const images = new Map<string, DockerImage>();
  for (const i of lines<{ ID: string; Repository: string; Tag: string; Size: string; CreatedAt: string }>(stdout)) {
    const image = images.get(i.ID) ?? { id: i.ID, tags: [], size: bytesOf(i.Size), createdAt: new Date(i.CreatedAt.replace(/ [A-Z]{2,5}$/, '')).toISOString() };
    if (i.Repository !== '<none>' && i.Tag !== '<none>') image.tags.push(`${i.Repository}:${i.Tag}`);
    images.set(i.ID, image);
  }
  return [...images.values()];
}

/** An image name with its tag. Cannot start with a dash, so it is never read as an option. */
export const imageName = /^[a-z0-9][a-z0-9._:/-]*:[\w][\w.-]{0,127}$/;

export async function findImage(name: string) {
  const [image] = await inspect<{ Id: string; Config?: { Labels?: Record<string, string> | null } }>('image', [name]);
  if (!image) return null;
  const size = (await listImages()).find((i) => i.id === image.Id)?.size ?? 0;
  return { id: image.Id, size, revision: image.Config?.Labels?.['org.opencontainers.image.revision'] ?? null };
}

/** Removes what could be a secret. Programs log in many ways, so this cannot catch everything. */
export function redactLog(text: string, known: string[] = []) {
  let clean = text;
  for (const value of known.filter((v) => v.length >= 6).sort((a, b) => b.length - a.length)) clean = clean.replaceAll(value, '[hidden]');
  return clean
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[hidden private key]')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]*):[^\s@/]+@/gi, '$1:[hidden]@')
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [hidden]')
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, '[hidden token]')
    .replace(/\b(AKIA|ASIA)[A-Z0-9]{16}\b|\bgh[opsur]_\w{20,}|\bgithub_pat_\w{20,}|\bxox[abprs]-[\w-]{10,}|\bAIza[\w-]{30,}/g, '[hidden key]')
    .replace(/((?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,;&}]+)/gi, '$1[hidden]');
}

// Colours and other control characters, but not tabs and line breaks.
// eslint-disable-next-line no-control-regex
const control = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
const LOG_BYTES = 256 * 1024;

/** The last lines a container wrote, oldest first. */
export async function containerLogs(id: string, tail: number) {
  const [info] = await inspect<ContainerInfo>('container', [id]);
  if (!info) throw notFound('Container');
  const { stdout, stderr, code } = await docker(['logs', '--timestamps', '--tail', String(tail), info.Id], { maxBytes: LOG_BYTES, tail: true, okCodes: [1] });
  if (code) throw /logging driver/i.test(stderr) ? new ApiError(409, 'conflict', 'This container sends its logs elsewhere, so Docker cannot show them.') : dockerUnavailable(explain(stderr) ?? 'Docker could not read these logs.');
  // Docker prints the two streams separately. The time at the start of each line puts them back in order.
  const stamped = [stdout, stderr].flatMap((text) => text.split('\n').filter((l) => /^\d{4}-\d\d-\d\dT\S+ ?/.test(l)));
  const text = stamped.map((l) => [l.slice(0, l.indexOf('Z') + 1), l] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).slice(-tail).map(([, l]) => l).join('\n');
  return { name: info.Name.replace(/^\//, ''), text: redactLog(text.replace(control, ''), secretEnv(info).map((s) => s.value)) };
}
