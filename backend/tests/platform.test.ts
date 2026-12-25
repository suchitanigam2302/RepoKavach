import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Activity, Finding, Membership, Organization, OrganizationMembership, Repository, Scan, User } from '../src/models/index.js';
import { clients, type Client } from './client.js';
import { useTestDb } from './db.js';

const app = createApp({ requestsPerMinute: 10_000 });
const { register, invite } = clients(app);
const makeAdmin = (c: Client, value = true) => User.updateOne({ _id: c.id }, { platformAdmin: value });
const at = (c: Client) => `/platform/organizations/${String(c.organization)}`;

describe('platform admins', () => {
  useTestDb();

  it('are nobody by default: the pages do not exist for owners, admins and members', async () => {
    const owner = await register();
    const other = await register();
    const dev = await invite(owner);
    for (const c of [owner, dev]) {
      expect((await c.get('/me').expect(200)).body.platformAdmin).toBe(false);
      for (const p of ['/platform/organizations', '/platform/health', at(owner), `${at(other)}/members`]) await c.get(p).expect(404);
      await c.patch(at(other), { name: 'Mine' }).expect(404);
    }
    expect((await Organization.findById(other.organization).lean())!.name).toBe('Company');
  });

  it('cannot be made by a request', async () => {
    const owner = await register();
    await owner.patch('/me', { name: 'X', platformAdmin: true }).expect(200);
    await owner.patch('/me/preferences', { platformAdmin: true }).expect(200);
    expect(await User.countDocuments({ platformAdmin: true })).toBe(0);
  });

  it('see every organization with its use, but nothing of its work', async () => {
    const [root, a, b] = [await register('Root'), await register('Acme'), await register('Globex')];
    await makeAdmin(root);
    await invite(a);
    const repo = await Repository.create({ workspace: a.workspace, githubId: 1, owner: 'o', name: 'SECRETREPO', defaultBranch: 'main', private: false });
    const scan = await Scan.create({ workspace: a.workspace, repository: repo._id, number: 1, branch: 'main', modules: ['sast'], trigger: 'manual', status: 'passed' });
    await Finding.create({ workspace: a.workspace, repository: repo._id, fingerprint: 'f', scanner: 'semgrep', ruleId: 'r', title: 'SECRETREPO', severity: 'low', file: 'a', branch: 'main', firstScan: scan._id, lastScan: scan._id });
    const { body, text } = await root.get('/platform/organizations').expect(200);
    expect(body.total).toBeGreaterThanOrEqual(3);
    expect(body.items.find((o: { name: string }) => o.name === 'Acme')).toMatchObject({ owner: { email: a.email }, members: 2, workspaces: 1, repositories: 1, scans: 1 });
    expect((await root.get('/platform/organizations?q=glob').expect(200)).body.items.map((o: { id: string }) => o.id)).toEqual([String(b.organization)]);
    for (const p of [at(a), `${at(a)}/members`]) expect((await root.get(p).expect(200)).text).not.toContain('SECRETREPO');
    expect(text).not.toContain('SECRETREPO');
    // Their other pages stay in their own workspace.
    expect((await root.get('/repositories').expect(200)).body).toEqual([]);
    await root.get('/scans/SCN-1').expect(404);
    await root.put('/me/workspace', { workspace: String(a.workspace) }).expect(404);
  });

  it('manage the profile and members of any organization by its own rules, and it is logged there', async () => {
    const [root, a, b] = [await register('Root'), await register('Acme'), await register('Globex')];
    await makeAdmin(root);
    const dev = await invite(a);
    const people = async () => (await root.get(`${at(a)}/members`).expect(200)).body as { id: string; email: string }[];
    const idOf = async (c: Client) => (await people()).find((m) => m.email === c.email)!.id;
    await root.patch(at(a), { name: 'Acme Ltd' }).expect(204);
    await root.patch(`${at(a)}/members/${await idOf(dev)}`, { role: 'Security Manager' }).expect(204);
    await root.put(`${at(a)}/members/${await idOf(dev)}/active`, { active: false }).expect(204);
    await dev.get('/me').expect(401);
    await root.del(`${at(a)}/members/${await idOf(a)}`).expect(409); // the last Owner stays
    await root.patch(`${at(b)}/members/${await idOf(dev)}`, { role: 'Owner' }).expect(404); // of another organization than the address says
    expect((await Organization.findById(b.organization).lean())!.name).toBe('Globex');
    await vi.waitFor(async () => expect(await Activity.countDocuments({ workspace: a.workspace, action: 'made a change as platform admin of', actorName: { $exists: true } })).toBe(3));
    expect(await Activity.countDocuments({ workspace: { $in: [root.workspace, b.workspace] }, action: /platform admin/ })).toBe(0);
    expect((await a.get('/activity/verify').expect(200)).body.intact).toBe(true);
  });

  it('get no way into a workspace', async () => {
    const [root, a] = [await register('Root'), await register('Acme')];
    await makeAdmin(root);
    const [me] = (await a.get('/organization/members')).body;
    const ws = String(a.workspace);
    await root.post(at(a), { name: 'x', workspace: 'y' }).expect(404);
    await root.post(`${at(a)}/invites`, { name: 'x', email: root.email, workspace: ws, role: 'Admin' }).expect(404);
    await root.put(`${at(a)}/members/${me.id}/workspaces/${ws}`, { role: 'Admin' }).expect(404);
    await root.post(`${at(a)}/workspaces`, { name: 'x' }).expect(404);
    await root.del(`${at(a)}/workspaces/${ws}`).expect(404);
    expect(await Membership.countDocuments({ user: root.id })).toBe(1);
    expect(await OrganizationMembership.countDocuments({ user: root.id })).toBe(1);
    // A new route in the shared part has to be thought about here.
    expect([...readFileSync('src/routes/organization.ts', 'utf8').matchAll(/^organizationRecord\.(\w+)\('([^']+)'/gm)].map((m) => `${m[1]} ${m[2]}`).sort()).toEqual([
      'delete /members/:id', 'get /', 'get /members', 'patch /', 'patch /members/:id', 'put /members/:id/active', 'put /members/:id/permissions',
    ]);
  });

  it('lose it at once', async () => {
    const root = await register();
    await makeAdmin(root);
    await root.get('/platform/health').expect(200);
    await makeAdmin(root, false);
    await root.get('/platform/health').expect(404);
  });
});
