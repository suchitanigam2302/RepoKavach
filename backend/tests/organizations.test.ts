import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { sendSummaries } from '../src/jobs/schedule.js';
import { Activity, Membership, Organization, OrganizationMembership, Policy, Repository, User, Workspace } from '../src/models/index.js';
import { testOutbox } from '../src/services/mailer.js';
import { clients, type Client } from './client.js';
import { useTestDb } from './db.js';

const app = createApp({ requestsPerMinute: 10_000 });
const { register, accept, invite, login, linkFor, as } = clients(app);
type Person = { id: string; email: string; role: string; status: string; workspaces: { id: string; role: string }[] };
const people = async (c: Client) => (await c.get('/organization/members').expect(200)).body as Person[];
const idOf = async (by: Client, who: Client) => (await people(by)).find((m) => m.email === who.email)!.id;
const add = async (c: Client, name: string) => (await c.post('/organization/workspaces', { name }).expect(201)).body.id as string;
const me = async (c: Client) => (await c.get('/me').expect(200)).body;

describe('organizations', () => {
  useTestDb();

  it('makes whoever creates one its Owner, also when they already have another', async () => {
    const a = await register('Acme', 'Web');
    expect(await me(a)).toMatchObject({ role: 'Admin', workspace: { name: 'Web' }, organization: { name: 'Acme', role: 'Owner' }, workspaces: [{ name: 'Web' }] });
    const second = (await a.post('/organization', { name: 'Side Ltd', workspace: 'Lab' }).expect(201)).body;
    expect(second).toMatchObject({ role: 'Admin', workspace: { name: 'Lab' }, organization: { name: 'Side Ltd', role: 'Owner' } });
    expect(second.workspaces.map((w: { organization: { name: string } }) => w.organization.name)).toEqual(['Acme', 'Side Ltd']);
    expect((await a.get('/organization').expect(200)).body).toMatchObject({ name: 'Side Ltd', members: 1, workspaces: [{ name: 'Lab', members: 1, repositories: 0, role: 'Admin' }] });
    expect(await Organization.countDocuments({ createdBy: a.id })).toBe(2);
  });

  it('names the organization after the workspace if none is given, as before', async () => {
    const { body } = await request(app).post('/api/v1/auth/register').send({ name: 'Old', email: 'old-client@example.com', password: 'correct horse 1', workspace: 'Only' }).expect(201);
    expect(body.user).toMatchObject({ workspace: { name: 'Only' }, organization: { name: 'Only', role: 'Owner' } });
  });

  it('keeps the company profile, and checks it', async () => {
    const a = await register();
    const member = await invite(a, { role: 'Admin', organizationRole: 'Developer' });
    const profile = { website: 'https://acme.example', industry: 'Retail', size: '11-50', country: 'India', contactEmail: 'Security@Acme.example', description: 'Shops' };
    await a.patch('/organization', { name: 'Acme Ltd', profile }).expect(204);
    await a.patch('/organization', { profile: { country: 'Nepal' } }).expect(204); // leaves the rest
    expect((await member.get('/organization').expect(200)).body).toMatchObject({ name: 'Acme Ltd', profile: { ...profile, country: 'Nepal', contactEmail: 'security@acme.example' } });
    for (const bad of [{ website: 'javascript:alert(1)' }, { website: 'acme' }, { size: 'huge' }, { contactEmail: 'x' }, { description: 'x'.repeat(1001) }]) await a.patch('/organization', { profile: bad }).expect(400);
    await a.patch('/organization', { name: ' ' }).expect(400);
    await member.patch('/organization', { name: 'Mine' }).expect(403); // admin of a workspace, not of the organization
  });

  it('manages separate workspaces, each with its own members, policies and numbers', async () => {
    const a = await register('Acme', 'Web');
    const dev = await invite(a);
    const mobile = await add(a, 'Mobile');
    await a.patch(`/organization/workspaces/${mobile}`, { name: 'Apps' }).expect(204);
    expect((await a.get('/organization')).body.workspaces.map((w: { name: string }) => w.name)).toEqual(['Apps', 'Web']);
    expect((await dev.get('/organization')).body.workspaces.map((w: { name: string }) => w.name)).toEqual(['Web']); // a member does not learn of others
    await dev.put('/me/workspace', { workspace: mobile }).expect(404);

    const policy = (await a.get('/policies')).body[0].id;
    expect((await a.put('/me/workspace', { workspace: mobile }).expect(200)).body).toMatchObject({ workspace: { name: 'Apps' }, role: 'Admin' });
    expect((await a.get('/team')).body).toHaveLength(1);
    await a.del(`/policies/${policy}`).expect(404); // of the other workspace
    expect(await Policy.exists({ _id: policy })).not.toBeNull();
  });

  it('deletes only an empty workspace, never the current one, and keeps its activity log', async () => {
    const a = await register();
    const dev = await invite(a);
    const old = await add(a, 'Old');
    const id = await idOf(a, dev);
    await a.del(`/organization/workspaces/${String(a.workspace)}`).expect(409);
    await a.put(`/organization/members/${id}/workspaces/${old}`, { role: 'Viewer' }).expect(204);
    await a.del(`/organization/workspaces/${old}`).expect(409);
    await a.del(`/organization/members/${id}/workspaces/${old}`).expect(204);
    const repo = await Repository.create({ workspace: old, githubId: 1, owner: 'o', name: 'r', defaultBranch: 'main', private: false });
    await a.del(`/organization/workspaces/${old}`).expect(409);
    await repo.deleteOne();
    await a.patch(`/organization/members/${id}`, { role: 'Admin' }).expect(204);
    await dev.del(`/organization/workspaces/${old}`).expect(403); // Owners only
    await a.del(`/organization/workspaces/${old}`).expect(204);
    expect(await Promise.all([Workspace.countDocuments({ _id: old }), Membership.countDocuments({ workspace: old })])).toEqual([0, 0]);
    expect(await Activity.countDocuments({ workspace: old })).toBeGreaterThan(0);
  });

  it('invites new people and people who already have an account elsewhere', async () => {
    const a = await register('Acme', 'Web');
    const b = await register('Globex', 'Core');
    const preview = async (email: string) => (await request(app).post('/api/v1/auth/invite/preview').send({ token: linkFor(email) }).expect(200)).body;
    const send = (values: object) => a.post('/organization/invites', { name: 'X', workspace: String(a.workspace), role: 'Viewer', ...values });
    await send({ email: 'fresh@example.com' }).expect(201);
    expect(await preview('fresh@example.com')).toMatchObject({ organization: 'Acme', workspace: 'Web', hasAccount: false });
    await send({ email: b.email }).expect(201);
    expect(await preview(b.email)).toMatchObject({ hasAccount: true });
    await request(app).post('/api/v1/auth/invite/accept').send({ token: linkFor(b.email), password: 'not the password' }).expect(400);

    const inAcme = await accept(b.email);
    expect(await me(inAcme)).toMatchObject({ id: String(b.id), role: 'Viewer', organization: { name: 'Acme', role: 'Viewer' }, workspaces: [{ name: 'Web', role: 'Viewer' }, { name: 'Core', role: 'Admin' }] });
    expect(await me(b)).toMatchObject({ role: 'Admin', organization: { name: 'Globex', role: 'Owner' } }); // the other sign-in stays where it was
    await inAcme.post('/policies', {}).expect(403); // Admin at Globex means nothing here
    await send({ email: b.email }).expect(409);
    expect(await User.countDocuments({ email: b.email })).toBe(1);
  });

  it('refuses requests from a tab that still shows another workspace', async () => {
    const a = await register();
    const second = await add(a, 'Second');
    await a.get('/team', undefined, { 'X-Workspace': String(a.workspace) }).expect(200);
    await a.put('/me/workspace', { workspace: second }).expect(200);
    const stale = await a.post('/team/invites', { name: 'X', email: 'x@example.com', role: 'Admin' }, { 'X-Workspace': String(a.workspace) }).expect(409);
    expect(stale.body.error.code).toBe('workspace_changed');
    await a.get('/team', undefined, { 'X-Workspace': second }).expect(200);
  });

  it('opens the workspace used last at the next sign-in', async () => {
    const a = await register('Acme', 'One');
    const two = await add(a, 'Two');
    await a.put('/me/workspace', { workspace: two }).expect(200);
    expect((await login(a.email).expect(200)).body.user.workspace.name).toBe('Two');
  });

  it('sends one summary with a part for every workspace', async () => {
    const a = await register('Acme', 'One');
    await add(a, 'Two');
    await a.patch('/me/preferences', { notify: { digest: true } }).expect(200);
    await sendSummaries(new Date('2026-07-01T10:00:00Z'));
    const mails = testOutbox.filter((m) => m.to === a.email);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toMatch(/Acme · One[\s\S]*Acme · Two/);
  });
});

describe('organization roles', () => {
  useTestDb();

  it('lets members only look, admins manage members, and only owners manage admins', async () => {
    const owner = await register();
    const admin = await invite(owner, { organizationRole: 'Admin', role: 'Viewer' });
    await owner.put(`/organization/members/${await idOf(owner, admin)}/permissions`, { permissions: ['members', 'workspaces', 'profile'] }).expect(204);
    const member = await invite(owner, { role: 'Admin' });
    const other = await invite(owner);
    const [ownerId, adminId, memberId, otherId] = await Promise.all([owner, admin, member, other].map((c) => idOf(owner, c)));
    const ws = String(owner.workspace);

    await member.get('/organization').expect(200);
    for (const [method, path, body] of [
      ['get', '/organization/members'], ['patch', '/organization', { name: 'x' }], ['post', '/organization/workspaces', { name: 'x' }], ['patch', `/organization/workspaces/${ws}`, { name: 'x' }], ['del', `/organization/workspaces/${ws}`],
      ['post', '/organization/invites', { name: 'x', email: 'x@example.com', workspace: ws, role: 'Viewer' }], ['patch', `/organization/members/${otherId}`, { role: 'Owner' }], ['del', `/organization/members/${otherId}`],
      ['put', `/organization/members/${memberId}/workspaces/${ws}`, { role: 'Admin' }], ['del', `/organization/members/${otherId}/workspaces/${ws}`], ['del', `/organization/invites/${otherId}`],
    ] as [keyof Pick<Client, 'get' | 'post' | 'put' | 'patch' | 'del'>, string, object?][]) await member[method](path, body).expect(403);

    // An organization admin has no way up, and none over owners and other admins.
    await admin.patch(`/organization/members/${adminId}`, { role: 'Owner' }).expect(403);
    await admin.post('/organization/invites', { name: 'x', email: 'x@example.com', workspace: ws, role: 'Viewer', organizationRole: 'Owner' }).expect(403);
    await admin.del(`/organization/members/${ownerId}`).expect(403);
    await admin.put(`/organization/members/${ownerId}/workspaces/${ws}`, { role: 'Viewer' }).expect(403);
    await admin.put(`/organization/members/${otherId}/workspaces/${ws}`, { role: 'Viewer' }).expect(204);
    await admin.post('/policies', { name: 'x' }).expect(403); // a Viewer inside the workspace
    // Neither has the admin of a workspace over the Owner.
    const inTeam = (await member.get('/team')).body.find((m: Person) => m.email === owner.email).id;
    await member.patch(`/team/${inTeam}`, { role: 'Viewer' }).expect(403);
    await member.del(`/team/${inTeam}`).expect(403);
  });

  it('always keeps an Owner', async () => {
    const owner = await register();
    const second = await invite(owner, { organizationRole: 'Admin' });
    const [id, secondId] = [await idOf(owner, owner), await idOf(owner, second)];
    await owner.patch(`/organization/members/${id}`, { role: 'Developer' }).expect(409);
    await owner.del(`/organization/members/${id}`).expect(409);
    expect((await people(owner)).find((m) => m.id === id)!.role).toBe('Owner');
    await owner.patch(`/organization/members/${secondId}`, { role: 'Owner' }).expect(204);
    await second.patch(`/organization/members/${id}`, { role: 'Developer' }).expect(204); // works at once, both ways
    await owner.patch('/organization', { name: 'x' }).expect(403);
  });

  it('does not let a later invitation keep rights that an earlier one gave', async () => {
    const owner = await register();
    const admin = await invite(owner, { role: 'Admin' });
    await owner.post('/organization/invites', { name: 'X', email: 'again@example.com', workspace: String(owner.workspace), role: 'Admin', organizationRole: 'Owner' }).expect(201);
    await admin.post('/team/invites', { name: 'X', email: 'again@example.com', role: 'Viewer' }).expect(201);
    expect(await me(await accept('again@example.com'))).toMatchObject({ role: 'Viewer', organization: { role: 'Viewer' } });
  });

  it('ends all access when somebody leaves, and lets them start again', async () => {
    const owner = await register();
    const dev = await invite(owner);
    const second = await add(owner, 'Second');
    const id = await idOf(owner, dev);
    await owner.put(`/organization/members/${id}/workspaces/${second}`, { role: 'Admin' }).expect(204);
    await owner.del(`/organization/members/${id}`).expect(204);
    await dev.get('/me').expect(401);
    expect(await Promise.all([Membership.countDocuments({ user: dev.id }), OrganizationMembership.countDocuments({ user: dev.id })])).toEqual([0, 0]);

    expect((await login(dev.email).expect(403)).body.error.code).toBe('no_workspace');
    await login(dev.email, { password: 'wrong one', organization: 'Own' }).expect(401);
    expect(as((await login(dev.email, { organization: 'Own' }).expect(200)).body).organization).not.toEqual(owner.organization);
    await owner.post('/team/invites', { name: 'X', email: dev.email, role: 'Viewer' }).expect(201); // and they can be invited back
    expect((await me(await accept(dev.email))).workspaces).toHaveLength(2);
  });

  it('ends the membership with the last workspace, but not for people who run the organization', async () => {
    const owner = await register();
    const [dev, admin] = [await invite(owner), await invite(owner, { organizationRole: 'Admin' })];
    const inTeam = async (c: Client) => (await owner.get('/team')).body.find((m: Person) => m.email === c.email).id;
    await owner.del(`/team/${await inTeam(dev)}`).expect(204);
    expect(await OrganizationMembership.countDocuments({ user: dev.id })).toBe(0);
    await owner.del(`/team/${await inTeam(admin)}`).expect(409);
    await admin.get('/me').expect(200);
  });

  it('never leaves a workspace without an admin', async () => {
    const owner = await register();
    const dev = await invite(owner, { organizationRole: 'Admin' });
    const own = await add(dev, 'Theirs'); // dev is its only admin
    const id = await idOf(owner, dev);
    await owner.del(`/organization/members/${id}`).expect(409);
    await owner.put(`/organization/members/${id}/workspaces/${own}`, { role: 'Viewer' }).expect(409);
    await dev.get('/me').expect(200);
    await owner.put(`/organization/members/${await idOf(owner, owner)}/workspaces/${own}`, { role: 'Admin' }).expect(204);
    await owner.del(`/organization/members/${id}`).expect(204);
  });
});
