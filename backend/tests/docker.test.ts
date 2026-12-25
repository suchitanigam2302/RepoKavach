import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { runScan } from '../src/jobs/scanJob.js';
import { Activity, Integration, Membership, Repository, Scan, User } from '../src/models/index.js';
import { containerRisks, portsOf, type ContainerInfo } from '../src/scanners/containerRisks.js';
import { imageName, redactLog } from '../src/scanners/docker.js';
import { finalize, fromTrivyImage, type RawFinding } from '../src/scanners/normalize.js';
import * as runner from '../src/scanners/run.js';
import * as tools from '../src/scanners/tools.js';
import { forgetDocker } from '../src/services/docker.js';
import { advancePipelines, recordChange } from '../src/services/pipelines.js';
import { useTestDb } from './db.js';

vi.mock('../src/scanners/run.js', { spy: true });
vi.mock('../src/scanners/tools.js', { spy: true });
vi.stubGlobal('fetch', async (input: string) => new Response(JSON.stringify(
  input.endsWith('/repos/acme/shop') ? { id: 7, name: 'shop', owner: { login: 'acme' }, language: 'Go', default_branch: 'main', private: false, size: 10 } : [])));

const KEY = 'server-owner-key-0123456789';
const app = createApp({ requestsPerMinute: 10_000 });
const [C1, C2, IMAGE, NEWER] = ['1'.repeat(64), '2'.repeat(64), `sha256:${'a'.repeat(64)}`, `sha256:${'b'.repeat(64)}`];

type Changes = { [K in 'State' | 'Config' | 'HostConfig']?: Partial<ContainerInfo[K]> } & Partial<Omit<ContainerInfo, 'State' | 'Config' | 'HostConfig'>>;
const container = ({ State, Config, HostConfig, ...rest }: Changes = {}): ContainerInfo => ({
  Id: C1, Name: '/shop-web', Created: '2026-12-20T08:00:00Z', Image: IMAGE, RestartCount: 2, Mounts: [], ...rest,
  State: { Status: 'running', Running: true, ExitCode: 0, StartedAt: '2026-12-24T08:00:00Z', FinishedAt: '0001-01-01T00:00:00Z', Health: { Status: 'healthy' }, ...State },
  Config: { Image: 'shop:1.4', User: '1000', Env: ['PATH=/bin'], ...Config },
  HostConfig: { Memory: 1, ReadonlyRootfs: true, SecurityOpt: ['no-new-privileges'], ...HostConfig },
});

/** Answers like the docker program. Only the commands below exist, so a new one makes a test fail. */
let engine: { down: boolean; containers: ContainerInfo[]; images: { ID: string; Repository: string; Tag: string }[]; stdout: string; stderr: string };
async function dockerProgram(_command: string, args: string[]) {
  const answer = (stdout: unknown, stderr = '', code = 0) => ({ code, stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout), stderr });
  if (engine.down) return answer('null', 'error during connect: open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.', 1);
  const [a, b] = args;
  if (a === 'version') return answer({ Version: '28.3.2', Os: 'linux', Arch: 'amd64' });
  if (a === 'ps') return answer(engine.containers.map((c) => c.Id).join('\n'));
  if (a === 'stats') return answer(JSON.stringify({ ID: C1, CPUPerc: '0.50%', MemUsage: '25MiB / 1GiB', MemPerc: '2.50%' }));
  if (a === 'logs') return answer(engine.stdout, engine.stderr);
  if (a === 'image' && b === 'ls') return answer(engine.images.map((i) => JSON.stringify({ ...i, Size: '50.6MB', CreatedAt: '2026-12-24 12:44:24 +0530 IST' })).join('\n'));
  if (b === 'inspect') {
    const ids = args.slice(2);
    const found = a === 'image' ? engine.images.filter((i) => ids.includes(`${i.Repository}:${i.Tag}`)).map((i) => ({ Id: i.ID, Config: {} })) : engine.containers.filter((c) => ids.includes(c.Id));
    return found.length === ids.length ? answer(found) : answer(found, `Error response from daemon: No such ${a}`, 1);
  }
  throw new Error(`Unexpected docker command: ${args.join(' ')}`);
}

let n = 0;
async function account() {
  const { body } = await request(app).post('/api/v1/auth/register').send({ name: 'U', email: `docker${++n}@example.com`, password: 'correct horse 1', workspace: 'W' }).expect(201);
  const call = (method: 'get' | 'post' | 'put' | 'delete') => (p: string, b?: object) => request(app)[method](`/api/v1${p}`).set({ Authorization: `Bearer ${body.accessToken}` }).send(b);
  const membership = (await Membership.findOne({ user: body.user.id }))!;
  const platformAdmin = (value: boolean) => User.updateOne({ _id: body.user.id }, { platformAdmin: value });
  await platformAdmin(true);
  return { get: call('get'), post: call('post'), put: call('put'), del: call('delete'), workspace: membership.workspace as Types.ObjectId, platformAdmin, role: (role: string) => Membership.updateOne({ _id: membership._id }, { role }) };
}
async function connected() {
  const user = await account();
  await user.put('/integrations/docker', { accessKey: KEY }).expect(204);
  return user;
}
const error = (res: { body: { error: { message: string } } }) => res.body.error.message;

beforeEach(() => {
  env.DOCKER_ACCESS_KEY = KEY;
  forgetDocker();
  engine = { down: false, containers: [container()], images: [{ ID: IMAGE, Repository: 'shop', Tag: '1.4' }], stdout: '', stderr: '' };
  vi.mocked(runner.capture).mockReset().mockImplementation(dockerProgram);
});

describe('access to Docker', () => {
  useTestDb();
  const pages = ['/docker/containers', '/docker/images', `/docker/containers/${C1}/logs`];

  it('shows nothing before the access key is entered, and keeps the key secret', async () => {
    const user = await account();
    expect((await user.get('/docker/status').expect(200)).body).toMatchObject({ state: 'disconnected', engine: null });
    for (const p of pages) await user.get(p).expect(409);
    expect(error(await user.put('/integrations/docker', { accessKey: 'a-wrong-key-that-is-long-enough' }).expect(400))).toContain('not the Docker access key');
    expect(runner.capture).not.toHaveBeenCalled();
    expect(await Activity.countDocuments({ workspace: user.workspace, action: /wrong key/ })).toBe(1);

    await user.put('/integrations/docker', { accessKey: KEY }).expect(204);
    expect((await user.get('/docker/status')).body).toMatchObject({ state: 'connected', engine: { version: '28.3.2', os: 'linux/amd64', containers: 1, running: 1, images: 1 } });
    for (const p of pages) await user.get(p).expect(200);
    expect(JSON.stringify((await user.get('/integrations')).body)).not.toContain(KEY);
    expect(JSON.stringify(await Integration.find({ workspace: user.workspace }).select('+secrets').lean())).not.toContain(KEY);
  });

  it('is not shared with another workspace', async () => {
    await connected();
    const other = await account();
    for (const p of pages) await other.get(p).expect(409);
  });

  it('is for admins only', async () => {
    const user = await connected();
    for (const role of ['Developer', 'Viewer']) {
      await user.role(role);
      for (const p of ['/docker/status', ...pages]) await user.get(p).expect(403);
      await user.put('/integrations/docker', { accessKey: KEY }).expect(403);
      await user.put(`/repositories/${'a'.repeat(24)}/image`, { image: 'shop:1.4' }).expect(403);
    }
    await request(app).get('/api/v1/docker/status').expect(401);
  });

  it('shows containers and logs only to platform admins, and images to every admin with the key', async () => {
    const user = await connected();
    await user.platformAdmin(false);
    for (const p of ['/docker/containers', `/docker/containers/${C1}/logs`]) await user.get(p).expect(404);
    for (const p of ['/docker/status', '/docker/images']) await user.get(p).expect(200);
  });

  it('ends when the server key changes or is removed, and after disconnecting', async () => {
    const user = await connected();
    env.DOCKER_ACCESS_KEY = 'another-key-0123456789-0123456789';
    expect((await user.get('/docker/status')).body.state).toBe('revoked');
    for (const p of pages) await user.get(p).expect(409);
    env.DOCKER_ACCESS_KEY = '';
    expect((await user.get('/docker/status')).body.state).toBe('off');
    expect(error(await user.put('/integrations/docker', { accessKey: KEY }).expect(400))).toContain('not set up on this server');
    env.DOCKER_ACCESS_KEY = KEY;
    await user.del('/integrations/docker').expect(204);
    await user.get('/docker/containers').expect(409);
  });

  it('limits attempts to guess the key', async () => {
    const user = await account();
    for (let i = 0; i < 10; i++) await user.put('/integrations/docker', { accessKey: `wrong-${i}` }).expect(400);
    await user.put('/integrations/docker', { accessKey: KEY }).expect(429);
  });

  it('says so when Docker is not running, and recovers by itself', async () => {
    const user = await connected();
    engine.down = true;
    forgetDocker();
    expect((await user.get('/docker/status').expect(200)).body).toMatchObject({ state: 'unavailable', detail: 'Docker is not running on this server.', engine: null });
    const res = await user.get('/docker/containers').expect(502); // not 503: that means the database is gone
    expect(res.body.error).toMatchObject({ code: 'docker_unavailable', message: 'Docker is not running on this server.' });
    expect(error(await user.put('/integrations/docker', { accessKey: KEY }).expect(400))).toContain('Docker is not running');
    vi.mocked(runner.capture).mockRejectedValue(Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }));
    forgetDocker();
    expect((await user.get('/docker/status')).body.detail).toBe('Docker is not installed on this server.');
    vi.mocked(runner.capture).mockImplementation(dockerProgram);
    engine.down = false;
    forgetDocker();
    expect((await user.get('/docker/status')).body.state).toBe('connected');
  });
});

describe('containers, images and logs', () => {
  useTestDb();

  it('lists state, use, ports and risks, but never the settings themselves', async () => {
    const user = await connected();
    engine.images = [{ ID: NEWER, Repository: 'shop', Tag: '1.4' }, { ID: IMAGE, Repository: '<none>', Tag: '<none>' }];
    engine.containers = [
      container({ Id: C2, Name: '/old-job', State: { Status: 'exited', Running: false, ExitCode: 137, OOMKilled: true, FinishedAt: '2026-12-24T09:00:00Z' } }),
      container({ Config: { Env: ['DB_PASSWORD=hunter2-very-secret'] } }),
    ];
    const { body } = await user.get('/docker/containers').expect(200);
    expect(body).toHaveLength(2);
    expect(body[0]).toMatchObject({ name: 'shop-web', state: 'running', health: 'healthy', restarts: 2, outdated: true, exitCode: null, usage: { cpu: '0.50%', memory: '25MiB', memoryPercent: '2.50%' } });
    expect(body[1]).toMatchObject({ name: 'old-job', state: 'exited', health: null, exitCode: 137, outOfMemory: true, usage: null });
    expect(body[0].risks).toEqual([expect.objectContaining({ id: 'env-secrets', detail: expect.stringContaining('DB_PASSWORD') })]);
    expect(JSON.stringify(body)).not.toContain('hunter2');
    const images = (await user.get('/docker/images').expect(200)).body;
    expect(images.find((i: { id: string }) => i.id === IMAGE)).toMatchObject({ tags: [], size: 50_600_000, createdAt: '2026-12-24T07:14:24.000Z', containers: [{ name: 'old-job', running: false }, { name: 'shop-web', running: true }] });
  });

  it('shows logs in order, cleaned and without secrets, and records who read them once', async () => {
    const user = await connected();
    engine.containers = [container({ Config: { Env: ['API_KEY=zx81-spectrum'] } })];
    engine.stdout = '2026-12-24T10:00:01.000000000Z \x1b[32mstarted\x1b[0m with zx81-spectrum\n2026-12-24T10:00:03.000000000Z third\n';
    engine.stderr = '2026-12-24T10:00:02.000000000Z password=letmein ok\n';
    const { body } = await user.get(`/docker/containers/${C1}/logs?tail=50`).expect(200);
    expect(body).toMatchObject({ name: 'shop-web', text: '2026-12-24T10:00:01.000000000Z started with [hidden]\n2026-12-24T10:00:02.000000000Z password=[hidden] ok\n2026-12-24T10:00:03.000000000Z third' });
    await user.get(`/docker/containers/${C1}/logs`).expect(200);
    expect(await Activity.countDocuments({ workspace: user.workspace, action: 'viewed the logs of container', target: 'shop-web' })).toBe(1);
  });

  it('refuses ids and sizes that are not valid, before Docker sees them', async () => {
    const user = await connected();
    vi.mocked(runner.capture).mockClear();
    for (const id of ['--help', 'shop-web', `${C1}%20--follow`, '..%2f..']) expect([400, 404]).toContain((await user.get(`/docker/containers/${id}/logs`)).status);
    for (const tail of ['0', 'all', '5000', '-1']) await user.get(`/docker/containers/${C1}/logs?tail=${tail}`).expect(400);
    expect(runner.capture).not.toHaveBeenCalled();
    await user.get(`/docker/containers/${'9'.repeat(64)}/logs`).expect(404);
  });
});

describe('risk rules', () => {
  const ids = (c: Changes) => containerRisks(container(c)).map((r) => `${r.severity}:${r.id}`);

  it('finds nothing wrong with a locked-down container', () => {
    expect(ids({})).toEqual([]);
    expect(ids({ Mounts: [{ Type: 'volume', Source: '/var/lib/docker/volumes/x/_data', Destination: '/data', RW: true }, { Type: 'bind', Source: '/srv/shop', Destination: '/srv', RW: true }, { Type: 'bind', Source: '/run/desktop/mnt/host/c/shop', Destination: '/app', RW: true }, { Type: 'bind', Source: '/etc/localtime', Destination: '/etc/localtime', RW: false }] })).toEqual([]);
    expect(ids({ Config: { Env: ['PWD=/srv/app', 'DB_PASSWORD_FILE=/run/secrets/db', 'TOKEN=', 'KEYBOARD=us'] } })).toEqual([]);
    expect(ids({ Config: { Image: 'registry.example:5000/shop@sha256:abc' } })).toEqual([]);
  });

  it.each<[string, Changes]>([
    ['critical:privileged', { HostConfig: { Privileged: true } }],
    ['critical:engine-socket', { Mounts: [{ Type: 'bind', Source: '/var/run/docker.sock', Destination: '/var/run/docker.sock', RW: false }] }],
    ['high:system-folder', { Mounts: [{ Type: 'bind', Source: '/', Destination: '/host', RW: true }] }],
    ['medium:system-folder', { Mounts: [{ Type: 'bind', Source: '/etc', Destination: '/host', RW: false }] }],
    ['high:system-folder', { Mounts: [{ Type: 'bind', Source: 'C:\\', Destination: '/host', RW: true }] }],
    ['high:host-namespace', { HostConfig: { PidMode: 'host', SecurityOpt: ['no-new-privileges', 'label=disable'] } }],
    ['high:capabilities', { HostConfig: { CapAdd: ['CAP_SYS_ADMIN'] } }],
    ['high:unconfined', { HostConfig: { SecurityOpt: ['seccomp=unconfined', 'no-new-privileges:true'] } }],
    ['medium:devices', { HostConfig: { Devices: [{}] } }],
    ['medium:open-ports', { NetworkSettings: { Ports: { '80/tcp': [{ HostIp: '0.0.0.0', HostPort: '8080' }, { HostIp: '::', HostPort: '8080' }] } } }],
    ['medium:root-user', { Config: { User: '0:0' } }],
    ['medium:env-secrets', { Config: { Env: ['DATABASE_URL=postgres://app:pw@db/x'] } }],
    ['low:no-memory-limit', { HostConfig: { Memory: 0 } }],
    ['low:new-privileges', { HostConfig: { SecurityOpt: null } }],
    ['low:writable-system', { HostConfig: { ReadonlyRootfs: false } }],
    ['low:moving-tag', { Config: { Image: 'localhost:5000/shop' } }],
  ])('reports %s', (id, c) => expect(ids(c)).toEqual([id]));

  it('knows which ports only this computer can reach', () => {
    const at = (HostIp: string) => portsOf(container({ NetworkSettings: { Ports: { '80/tcp': [{ HostIp, HostPort: '80' }], '9/tcp': null } } }))[0];
    expect([at('127.0.0.1')!.exposed, at('::1')!.exposed, at('')!.exposed, at('192.168.1.5')!.exposed]).toEqual([false, false, true, true]);
  });

  it('hides secrets that programs print', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123';
    const clean = redactLog(`mongodb://root:s3cret@db/x\nAuthorization: Bearer abcdef123456\n${jwt}\n{"password": "a b c", "user": "ann"}\nAKIAIOSFODNN7EXAMPLE\nlistening on http://localhost:80/`);
    for (const secret of ['s3cret', 'abcdef123456', jwt, 'a b c', 'AKIAIOSFODNN7EXAMPLE']) expect(clean).not.toContain(secret);
    expect(clean).toContain('"user": "ann"');
    expect(clean).toContain('listening on http://localhost:80/');
  });

  it('accepts only image names with a tag', () => {
    for (const ok of ['shop:1.4', 'localhost:5000/team/shop:latest', 'ghcr.io/a/b_c:v1']) expect(ok).toMatch(imageName);
    for (const bad of ['shop', '--help:1', '-o:x', 'shop:1 --all', 'shop@sha256:abc', 'a:b\nc', '']) expect(bad).not.toMatch(imageName);
  });
});

describe('image findings', () => {
  const vulnerability = { VulnerabilityID: 'CVE-1', PkgName: 'openssl', InstalledVersion: '3.0.1', FixedVersion: '3.0.2', Severity: 'HIGH' };
  const report = (system: string) => ({ Results: [{ Target: `/work/image.tar (${system})`, Class: 'os-pkgs', Vulnerabilities: [vulnerability] }, { Target: 'app/server', Class: 'lang-pkgs', Vulnerabilities: [vulnerability] }] });

  it('stay the same when the image is rebuilt with another tag or base version', () => {
    const prints = (system: string, image: string) => finalize(fromTrivyImage(report(system), image), () => '').map((f) => f.fingerprint);
    expect(prints('alpine 3.22', 'localhost:5000/shop:1.4')).toEqual(prints('alpine 3.23', 'localhost:5000/shop:1.5'));
    const found = fromTrivyImage(report('alpine 3.22'), 'localhost:5000/shop:1.4');
    expect(found.map((f) => [f.scanner, f.file, f.severity])).toEqual([['trivy-image', 'image://localhost:5000/shop', 'high'], ['trivy-image', 'image://localhost:5000/shop/app/server', 'high']]);
    expect(found[0]!.steps.at(-2)!.instruction).toContain('rebuild the image');
  });
});

describe('image scans in the pipeline', () => {
  useTestDb();
  let toolDir: string;
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
  const finding: RawFinding = { scanner: 'trivy-image', ruleId: 'CVE-1', cve: 'CVE-1', title: 'Issue', description: '', severity: 'medium', file: 'image://shop', identity: 'openssl@3', effort: 'Moderate', suggestedFix: 'fix', steps: [] };
  const image = (...findings: RawFinding[]) => vi.mocked(tools.trivyImage).mockResolvedValue({ findings, log: '', note: 'shop:1.4' });

  beforeEach(async () => {
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockReset().mockImplementation(async (_w, _o, _n, _b, commit) => commit ?? A);
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig'] as const) vi.mocked(tools[t]).mockReset().mockResolvedValue({ findings: [], log: '' });
    vi.mocked(tools.trivyImage).mockReset();
    image();
  });
  async function linked() {
    const user = await connected();
    const repo = (await user.post('/repositories', { url: 'https://github.com/acme/shop' }).expect(201)).body;
    await user.put(`/repositories/${repo.id}/image`, { image: 'shop:1.4' }).expect(204);
    return { user, repo: repo.id as string };
  }
  const runQueued = async (workspace: Types.ObjectId) => { for (const s of await Scan.find({ workspace, status: 'queued' }).lean()) await runScan(s._id, toolDir, new AbortController().signal); };
  async function scan(user: Awaited<ReturnType<typeof account>>, modules: string[]) {
    const { id } = (await user.post('/scans', { url: 'https://github.com/acme/shop', branch: 'main', modules }).expect(201)).body;
    await runQueued(user.workspace);
    return (await user.get(`/scans/${id}`).expect(200)).body;
  }

  it('links only images that exist, and only in the own workspace', async () => {
    const { user, repo } = await linked();
    expect((await user.get('/repositories')).body[0].image).toBe('shop:1.4');
    expect((await user.get('/docker/images')).body[0].repositories).toEqual([{ id: repo, name: 'acme/shop', image: 'shop:1.4' }]);
    await user.put(`/repositories/${repo}/image`, { image: 'missing:1' }).expect(404);
    await user.put(`/repositories/${repo}/image`, { image: '--help:1' }).expect(400);
    const other = await connected();
    await other.put(`/repositories/${repo}/image`, { image: 'shop:1.4' }).expect(404);
    await other.del(`/repositories/${repo}/image`).expect(404);
    expect((await other.get('/docker/images')).body[0].repositories).toEqual([]);
    await user.del(`/repositories/${repo}/image`).expect(204);
    await user.del(`/repositories/${repo}/image`).expect(404);
    expect(error(await user.post('/scans', { url: 'https://github.com/acme/shop', branch: 'main', modules: ['image'] }).expect(400))).toContain('No Docker image is linked');
  });

  it('closes image findings only when the image was scanned again', async () => {
    const { user } = await linked();
    image(finding);
    const first = await scan(user, ['image']);
    expect(first).toMatchObject({ status: 'passed', findingCount: 1 });
    expect(first.stages.find((s: { key: string }) => s.key === 'container').detail).toBe('Image: 1 findings (shop:1.4)');
    expect(vi.mocked(tools.trivyImage).mock.calls[0]!.slice(1)).toEqual(['shop:1.4', A]);
    await scan(user, ['sast', 'sca', 'secrets', 'iac']);
    expect((await user.get('/findings?status=open')).body.total).toBe(1);
    image();
    await scan(user, ['image']);
    expect((await user.get('/findings?status=open')).body.total).toBe(0);
  });

  it('gives no verdict without Docker access, and keeps known findings open', async () => {
    const { user } = await linked();
    image(finding);
    await scan(user, ['image']);
    env.DOCKER_ACCESS_KEY = 'another-key-0123456789-0123456789';
    expect(await scan(user, ['image'])).toMatchObject({ status: 'error', score: null, error: expect.stringContaining('access key of this server has changed') });
    env.DOCKER_ACCESS_KEY = KEY;
    vi.mocked(tools.trivyImage).mockRejectedValue(new Error('The image shop:1.4 is not on this server.'));
    expect(await scan(user, ['image'])).toMatchObject({ status: 'error', score: null });
    expect((await user.get('/findings?status=open')).body.total).toBe(1);
  });

  it('is mandatory for pipelines of a repository with an image, and blocks production', async () => {
    const { user, repo } = await linked();
    const repository = (await Repository.findById(repo).lean())!;
    const start = (commit: string) => recordChange(repository, { trigger: 'push', branch: 'main', commit, message: 'm', author: 'a', at: new Date() });
    const work = async () => { await advancePipelines(); await runQueued(user.workspace); await advancePipelines(); };
    const get = async (id = 'PL-1') => (await user.get(`/pipelines/${id}`).expect(200)).body;
    image({ ...finding, severity: 'critical' });
    await start(A);
    await work();
    expect((await Scan.findOne({ workspace: user.workspace }).lean())!.modules).toContain('image');
    expect(await get()).toMatchObject({ status: 'blocked' });
    image();
    await start(B);
    await work();
    expect((await get()).stages.find((s: { key: string }) => s.key === 'fixing').detail).toContain('without closure evidence'); // the critical one still needs approval
  });

  it('needs a new scan when an image is linked while a pipeline waits for approval', async () => {
    const { user, repo } = await linked();
    await user.del(`/repositories/${repo}/image`).expect(204);
    await recordChange((await Repository.findById(repo).lean())!, { trigger: 'push', branch: 'main', commit: A, message: 'm', author: 'a', at: new Date() });
    await advancePipelines(); await runQueued(user.workspace); await advancePipelines();
    expect(tools.trivyImage).not.toHaveBeenCalled();
    expect((await user.get('/pipelines/PL-1')).body.status).toBe('approval');
    await user.put(`/repositories/${repo}/image`, { image: 'shop:1.4' }).expect(204);
    expect(error(await user.post('/pipelines/PL-1/approve', { commit: A }).expect(409))).toContain('no complete security scan');
  });
});

describe('the scanner itself', () => {
  it('copies the image by id, scans the copy without network, and deletes it', async () => {
    const real = await vi.importActual<typeof tools>('../src/scanners/tools.js');
    vi.mocked(tools.trivyImage).mockReset().mockImplementation(real.trivyImage);
    const root = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    const { writeFile, readdir } = await import('node:fs/promises');
    const calls: { tool: string; args: string[]; image?: string; network?: boolean }[] = [];
    vi.mocked(runner.run).mockReset().mockImplementation(async (tool, args, o) => {
      calls.push({ tool, args, image: o.image, network: o.network });
      const output = args.indexOf('--output');
      if (output > 0) await writeFile(args[output + 1]!, tool === 'docker' ? 'tar' : '{}');
      return { code: 0, log: '' };
    });
    const ws = { image: 'osec-scanners:1', toolDir: root, root, repo: path.join(root, 'repo'), temp: root, signal: new AbortController().signal };
    const result = await tools.trivyImage(ws, 'shop:1.4', 'c'.repeat(40));
    expect(result).toMatchObject({ findings: [], note: expect.stringContaining('does not say which commit') });
    expect(calls.map((c) => [c.tool, c.image, c.network])).toEqual([['trivy', 'osec-scanners:1', true], ['docker', undefined, undefined], ['trivy', 'osec-scanners:1', undefined]]);
    expect(calls[1]!.args.at(-1)).toBe(IMAGE);
    expect(await readdir(root)).not.toContain('image.tar');
    await expect(tools.trivyImage(ws, 'gone:1', 'c'.repeat(40))).rejects.toThrow('is not on this server');
    engine.down = true;
    await expect(tools.trivyImage(ws, 'shop:1.4', 'c'.repeat(40))).rejects.toThrow('Docker is not running');
  });
});
