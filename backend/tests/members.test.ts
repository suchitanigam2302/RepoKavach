import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { sendSummaries } from '../src/jobs/schedule.js';
import { Activity, Finding, GithubAccount, Invite, Membership, Notification, OrganizationMembership, Repository, Scan, Session, User } from '../src/models/index.js';
import { inOrganization } from '../src/models/tenant.js';
import { reviewState, submitClosure } from '../src/services/closures.js';
import { isAuthorized } from '../src/services/githubAccess.js';
import { testOutbox } from '../src/services/mailer.js';
import { announceScan } from '../src/services/notify.js';
import { setActive } from '../src/services/organizations.js';
import { clients, password, type Client } from './client.js';
import { useTestDb } from './db.js';

vi.mock('../src/services/githubApp.js', async (original) => ({ ...(await original<object>()), isAppReady: () => true }));

const app = createApp({ requestsPerMinute: 10_000 });
const { register, accept, invite, login, linkFor } = clients(app);
type Person = { id: string; email: string; role: string; status: string; canManage: boolean; permissions: string[]; customPermissions: boolean; expiresAt: string | null; workspaces: { id: string; role: string }[] };
const people = async (c: Client) => (await c.get('/organization/members').expect(200)).body as Person[];
const find = async (by: Client, email: string) => (await people(by)).find((m) => m.email === email)!;
const path = async (by: Client, who: Client) => `/organization/members/${(await find(by, who.email)).id}`;
const me = async (c: Client) => (await c.get('/me').expect(200)).body;
const logged = async (c: Client, action: string) => (await c.get(`/activity?type=team&q=${encodeURIComponent(action)}`).expect(200)).body.items as { target: string; actor: string }[];
const add = async (c: Client, name: string) => (await c.post('/organization/workspaces', { name }).expect(201)).body.id as string;
const threshold = (name: string) => ({ name, description: 'd', category: 'threshold', config: { maxCritical: 0 } });

describe('organization roles and permissions', () => {
  useTestDb();

  it('gives every role its permissions', async () => {
    const owner = await register();
    const expected: Record<string, string[]> = { Owner: ['members', 'workspaces', 'profile', 'security'], Admin: ['members', 'workspaces', 'profile', 'security'], 'Security Manager': ['security'], Developer: [], Viewer: [] };
    for (const [role, permissions] of Object.entries(expected)) {
      const c = await invite(owner, { organizationRole: role, role: 'Viewer' });
      expect((await me(c)).organization).toMatchObject({ role, permissions });
      await c.get('/organization/members').expect(permissions.includes('members') ? 200 : 403);
      await c.patch('/organization', { profile: { country: 'India' } }).expect(permissions.includes('profile') ? 204 : 403);
      await c.post('/organization/workspaces', { name: `By ${role}` }).expect(permissions.includes('workspaces') ? 201 : 403);
      await c.post('/policies', threshold(`By ${role}`)).expect(permissions.includes('security') ? 201 : 403);
      const seen = (await c.get('/activity').expect(200)).body.counts;
      expect('security' in seen, role).toBe(permissions.includes('security'));
    }
    await owner.post('/organization/invites', { name: 'X', email: 'x@example.com', workspace: String(owner.workspace), role: 'Viewer', organizationRole: 'Member' }).expect(400);
  });

  it('lets a Security Manager set the rules, and nothing else an admin can do', async () => {
    const owner = await register();
    const manager = await invite(owner, { organizationRole: 'Security Manager' });
    const id = (await manager.post('/policies', threshold('No criticals')).expect(201)).body.id;
    await manager.patch(`/policies/${id}/enabled`, { enabled: false }).expect(200);
    await manager.put('/approvals/settings', { criticalHours: 1, highHours: 2, otherHours: 3, pipelineHours: 4, reminderHours: 5, escalationHours: 6, escalate: true }).expect(200);
    await manager.get('/activity/verify').expect(200);
    for (const p of ['/admin/overview', '/docker/status', '/jobs']) await manager.get(p).expect(403);
    await manager.post('/team/invites', { name: 'X', email: 'x@example.com', role: 'Viewer' }).expect(403);
    const second = await add(owner, 'Second');
    await manager.put('/me/workspace', { workspace: second }).expect(404); // only where they belong
  });

  it('lets an Owner change the permissions of one person, until their role changes', async () => {
    const owner = await register();
    const dev = await invite(owner);
    const at = await path(owner, dev);
    await dev.get('/organization/members').expect(403);
    await owner.put(`${at}/permissions`, { permissions: ['profile', 'members', 'members'] }).expect(204);
    expect(await find(owner, dev.email)).toMatchObject({ permissions: ['members', 'profile'], customPermissions: true });
    await dev.get('/organization/members').expect(200); // at once, with the same sign-in
    await dev.put(`${at}/permissions`, { permissions: ['workspaces'] }).expect(403);
    await owner.put(`${at}/permissions`, { permissions: [] }).expect(204); // none is not the same as those of the role
    expect(await find(owner, dev.email)).toMatchObject({ permissions: [], customPermissions: true });
    await owner.put(`${at}/permissions`, { permissions: ['root'] }).expect(400);
    await owner.patch(at, { role: 'Security Manager' }).expect(204);
    expect(await find(owner, dev.email)).toMatchObject({ permissions: ['security'], customPermissions: false });
    await owner.put(`${at}/permissions`, { permissions: ['workspaces'] }).expect(204);
    await owner.put(`${at}/permissions`, { permissions: null }).expect(204);
    expect(await find(owner, dev.email)).toMatchObject({ permissions: ['security'], customPermissions: false });
    await owner.put(`${await path(owner, owner)}/permissions`, { permissions: [] }).expect(409);
    await owner.patch(at, { role: 'Viewer' }).expect(204);
    await owner.put(`${at}/permissions`, { permissions: ['members'] }).expect(409);
    expect((await logged(owner, 'permissions of')).map((i) => i.target)).toContain(`${dev.email} to members, profile`);
  });

  it('gives nobody a way to get or give more than they have', async () => {
    const owner = await register();
    const [admin, helper, dev] = [await invite(owner, { organizationRole: 'Admin' }), await invite(owner), await invite(owner)];
    const [ownerAt, adminAt, helperAt, devAt] = [await path(owner, owner), await path(owner, admin), await path(owner, helper), await path(owner, dev)];
    await owner.put(`${helperAt}/permissions`, { permissions: ['members'] }).expect(204);
    for (const role of ['Owner', 'Admin']) await admin.patch(devAt, { role }).expect(403);
    await admin.put(`${devAt}/permissions`, { permissions: ['security'] }).expect(403);
    for (const at of [ownerAt, adminAt, helperAt]) {
      await admin.patch(at, { role: 'Developer' }).expect(403);
      await admin.put(`${at}/active`, { active: false }).expect(403);
      await admin.del(at).expect(403);
    }
    await helper.patch(devAt, { role: 'Security Manager' }).expect(403); // a permission they do not have
    await helper.patch(helperAt, { role: 'Security Manager' }).expect(403);
    const ws = String(owner.workspace);
    await helper.post('/organization/invites', { name: 'X', email: 'x@example.com', workspace: ws, role: 'Developer', organizationRole: 'Security Manager' }).expect(403);
    await helper.patch(devAt, { role: 'Viewer' }).expect(204);
    await admin.patch(devAt, { role: 'Security Manager' }).expect(204);
    expect((await people(admin)).filter((m) => m.canManage).map((m) => m.email)).toEqual([dev.email]);
    // Nor by sending somebody else's invitation again.
    await owner.post('/organization/invites', { name: 'X', email: 'boss@example.com', workspace: ws, role: 'Admin', organizationRole: 'Admin' }).expect(201);
    const { id } = await find(owner, 'boss@example.com');
    await admin.post(`/organization/invites/${id}/resend`).expect(403);
    await admin.del(`/organization/invites/${id}`).expect(404);
  });

  it('keeps a Viewer of the organization read-only in every workspace', async () => {
    const owner = await register();
    const dev = await invite(owner, { role: 'Admin' });
    const second = await add(owner, 'Second');
    const at = await path(owner, dev);
    await owner.put(`${at}/workspaces/${second}`, { role: 'Developer' }).expect(204);
    await owner.patch(at, { role: 'Viewer' }).expect(204);
    expect((await find(owner, dev.email)).workspaces.map((w) => w.role)).toEqual(['Viewer', 'Viewer']);
    await dev.post('/repositories', { url: 'https://github.com/a/b' }).expect(403);
    await owner.put(`${at}/workspaces/${second}`, { role: 'Developer' }).expect(409);
    const inTeam = (await owner.get('/team')).body.find((m: Person) => m.email === dev.email).id;
    await owner.patch(`/team/${inTeam}`, { role: 'Admin' }).expect(409);
    await Membership.updateOne({ _id: inTeam }, { role: 'Admin' }); // even if the records disagree
    await dev.post('/policies', threshold('x')).expect(403);
    await owner.patch(at, { role: 'Developer' }).expect(204);
    await owner.put(`${at}/workspaces/${second}`, { role: 'Developer' }).expect(204);
  });

  it('does not make the only admin of a workspace a Viewer', async () => {
    const owner = await register();
    const admin = await invite(owner, { organizationRole: 'Admin' });
    await add(admin, 'Theirs');
    const refused = await owner.patch(await path(owner, admin), { role: 'Viewer' }).expect(409);
    expect(refused.body.error.message).toContain('Theirs');
    expect((await find(owner, admin.email)).role).toBe('Admin');
  });
});

describe('activating and deactivating members', () => {
  useTestDb();

  it('ends access at once, keeps everything, and gives it back', async () => {
    const owner = await register('Acme', 'Web');
    const dev = await invite(owner, { role: 'Admin' });
    const cookie = (await login(dev.email).expect(200)).headers['set-cookie'] as unknown as string[];
    const at = await path(owner, dev);
    await owner.put(`${at}/active`, { active: false }).expect(204);
    await owner.put(`${at}/active`, { active: false }).expect(204); // again changes nothing
    await dev.get('/me').expect(401);
    await dev.put('/me/workspace', { workspace: String(owner.workspace) }).expect(401);
    await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).expect(401);
    const refused = await login(dev.email).expect(403);
    expect(refused.body.error).toMatchObject({ code: 'no_workspace', message: expect.stringContaining('deactivated') });
    expect(await find(owner, dev.email)).toMatchObject({ status: 'inactive', role: 'Developer', workspaces: [{ role: 'Admin' }] });
    expect((await owner.get('/team')).body.find((m: Person) => m.email === dev.email)).toMatchObject({ status: 'inactive' });

    await owner.put(`${at}/active`, { active: true }).expect(204);
    const again = await login(dev.email).expect(200);
    expect(again.body.user).toMatchObject({ role: 'Admin', workspace: { name: 'Web' } });
    expect(await logged(owner, 'deactivated the member')).toMatchObject([{ target: dev.email }]);
    expect((await logged(owner, 'activated the member')).length).toBe(2); // the search finds both
  });

  it('concerns one organization only', async () => {
    const [acme, globex] = [await register('Acme'), await register('Globex')];
    await acme.post('/organization/invites', { name: 'X', email: globex.email, workspace: String(acme.workspace), role: 'Developer' }).expect(201);
    const inAcme = await accept(globex.email);
    await acme.put(`${await path(acme, inAcme)}/active`, { active: false }).expect(204);
    await inAcme.get('/me').expect(401);
    expect((await me(globex)).workspaces).toHaveLength(1); // still signed in at Globex, and Acme is not offered any more
    await globex.put('/me/workspace', { workspace: String(acme.workspace) }).expect(404);
    await globex.put(`/organization/members/${(await find(acme, globex.email)).id}/active`, { active: true }).expect(404); // not by themselves from outside
    expect((await login(globex.email).expect(200)).body.user.organization.name).toBe('Globex');
  });

  it('refuses invitations as a way back in', async () => {
    const owner = await register();
    const dev = await invite(owner);
    const second = await add(owner, 'Second');
    await owner.post('/organization/invites', { name: 'X', email: dev.email, workspace: second, role: 'Viewer' }).expect(201);
    const at = await path(owner, dev);
    await owner.put(`${at}/active`, { active: false }).expect(204);
    await request(app).post('/api/v1/auth/invite/accept').send({ token: linkFor(dev.email), password }).expect(409);
    expect(await Membership.countDocuments({ user: dev.id })).toBe(1);
    await owner.post('/team/invites', { name: 'X', email: dev.email, role: 'Viewer' }).expect(409);
    await owner.put(`${at}/workspaces/${second}`, { role: 'Viewer' }).expect(409);
    await owner.put(`${at}/active`, { active: true }).expect(204);
    await accept(dev.email); // was not used up
  });

  it('withdraws what a deactivated person could come back with', async () => {
    const owner = await register();
    const admin = await invite(owner, { organizationRole: 'Admin' });
    await admin.post('/organization/invites', { name: 'X', email: 'planted@example.com', workspace: String(owner.workspace), role: 'Developer' }).expect(201);
    await owner.put(`${await path(owner, admin)}/active`, { active: false }).expect(204);
    await request(app).post('/api/v1/auth/invite/preview').send({ token: linkFor('planted@example.com') }).expect(400);
    // The same for an Owner who is one no more.
    const second = await invite(owner, { organizationRole: 'Owner' });
    await second.post('/organization/invites', { name: 'X', email: 'planted2@example.com', workspace: String(owner.workspace), role: 'Developer', organizationRole: 'Owner' }).expect(201);
    await owner.patch(await path(owner, second), { role: 'Developer' }).expect(204);
    expect(await Invite.countDocuments({ email: 'planted2@example.com' })).toBe(0);
  });

  it('never leaves an organization without an Owner or a workspace without an admin, also with two at once', async () => {
    const owner = await register();
    const second = await invite(owner, { organizationRole: 'Owner', role: 'Admin' });
    const [ownerAt, secondAt] = [await path(owner, owner), await path(owner, second)];
    await owner.put(`${ownerAt}/active`, { active: false }).expect(409); // oneself
    await second.put(`${ownerAt}/active`, { active: false }).expect(204);
    await second.patch(secondAt, { role: 'Developer' }).expect(409); // the inactive Owner does not count
    await second.put(`${ownerAt}/active`, { active: true }).expect(204);

    const actor = (c: Client) => ({ organization: owner.organization, user: c.id, organizationRole: 'Owner' as const, permissions: [], workspace: owner.workspace });
    const results = await Promise.allSettled([
      inOrganization(owner.organization, () => setActive(actor(owner), secondAt.split('/').at(-1)!, false)),
      inOrganization(owner.organization, () => setActive(actor(second), ownerAt.split('/').at(-1)!, false)),
    ]);
    expect(results.some((r) => r.status === 'rejected')).toBe(true);
    expect(await OrganizationMembership.countDocuments({ role: 'Owner', active: true })).toBeGreaterThan(0);
    expect(await Membership.countDocuments({ workspace: owner.workspace, role: 'Admin', active: true })).toBeGreaterThan(0);

    const other = await register();
    const lead = await invite(other, { organizationRole: 'Admin' });
    await add(lead, 'Theirs');
    expect((await other.put(`${await path(other, lead)}/active`, { active: false }).expect(409)).body.error.message).toContain('Theirs');
    await me(lead);
  });

  it('asks and tells only active people, and stops using their GitHub access', async () => {
    const owner = await register();
    const [dev, manager, boss, admin] = [await invite(owner), await invite(owner), await invite(owner), await invite(owner, { role: 'Admin' })];
    const { workspace } = owner;
    const m = async (c: Client) => (await Membership.findOne({ workspace, user: c.id }).lean())!._id;
    await Membership.updateOne({ user: dev.id }, { reportsTo: await m(manager) });
    await Membership.updateOne({ user: manager.id }, { reportsTo: await m(boss) });
    await Membership.updateOne({ user: boss.id }, { reportsTo: await m(admin) });
    const repo = await Repository.create({ workspace, githubId: 1, owner: 'acme', name: 'shop', defaultBranch: 'main', private: false });
    const scan = await Scan.create({ workspace, repository: repo._id, number: 1, branch: 'main', modules: ['sast'], trigger: 'manual', status: 'passed', score: 100 });
    const finding = await Finding.create({ workspace, repository: repo._id, fingerprint: 'f', scanner: 'semgrep', ruleId: 'r', title: 'T', severity: 'high', file: 'a', branch: 'main', firstScan: scan._id, lastScan: scan._id });
    await inOrganization(owner.organization, () => submitClosure(String(finding._id), { kind: 'false-positive', description: 'Only test data', details: 'Checked' }, { workspace, user: dev.id }));
    const review = async (c: Client) => inOrganization(owner.organization, async () => reviewState((await Finding.findById(finding._id).lean())!, { workspace, user: c.id }));
    expect(await review(boss)).toMatchObject({ level: 'N+2', canReview: true });

    const own = { workspace, user: boss.id, githubId: 9, login: 'boss', status: 'active' as const, secrets: 'x' };
    await GithubAccount.create(own);
    const personal = await Repository.create({ workspace, githubId: 2, owner: 'boss', name: 'own', defaultBranch: 'main', private: true, githubAccountId: 9, githubUser: boss.id, shared: false });
    const queued = await Scan.create({ workspace, repository: personal._id, number: 2, branch: 'main', modules: ['sast'], trigger: 'manual', status: 'queued' });
    expect(await isAuthorized(personal.toObject())).toBe(true);

    await owner.put(`${await path(owner, boss)}/active`, { active: false }).expect(204);
    expect(await review(boss)).toMatchObject({ level: 'N+3', canReview: false }); // it goes to the next one up
    expect(await review(admin)).toMatchObject({ canReview: true });
    expect(await isAuthorized(personal.toObject())).toBe(false);
    expect((await Scan.findById(queued._id).lean())!.status).toBe('cancelled');
    expect(await GithubAccount.countDocuments({ user: boss.id })).toBe(1); // kept for when they come back

    await Notification.deleteMany({});
    await announceScan(scan._id);
    expect((await Notification.distinct('user', { workspace })).map(String)).not.toContain(String(boss.id));
    expect(await Notification.countDocuments({ workspace })).toBe(4);
    const task = (member: unknown) => owner.put(`/findings/${String(finding._id)}/task`, { member: String(member), note: '', dueOn: null });
    expect((await task(await m(boss)).expect(409)).body.error.message).toContain('deactivated');
    await task(await m(dev)).expect(200);
    await User.updateOne({ _id: boss.id }, { 'preferences.notify.digest': true });
    testOutbox.length = 0;
    await sendSummaries(new Date('2026-07-01T10:00:00Z'));
    expect(testOutbox.filter((x) => x.to === boss.email)).toHaveLength(0);
  });
});

describe('invitations', () => {
  useTestDb();
  const preview = (email: string) => request(app).post('/api/v1/auth/invite/preview').send({ token: linkFor(email) });

  it('stop working when they expire, and can be sent again with a new link', async () => {
    const owner = await register();
    const email = 'late@example.com';
    await owner.post('/organization/invites', { name: 'Late', email, workspace: String(owner.workspace), role: 'Developer', organizationRole: 'Security Manager', days: 1 }).expect(201);
    expect(testOutbox.at(-1)!.text).toContain('within 1 day:');
    const first = linkFor(email);
    const found = await find(owner, email);
    expect(found).toMatchObject({ status: 'invited', role: 'Security Manager' });
    expect(Date.parse(found.expiresAt!) - Date.now()).toBeLessThanOrEqual(24 * 60 * 60_000);
    await preview(email).expect(200);

    await Invite.updateOne({ email }, { linkExpiresAt: new Date(Date.now() - 1000) });
    await preview(email).expect(400);
    await request(app).post('/api/v1/auth/invite/accept').send({ token: first, password }).expect(400);
    expect((await find(owner, email)).status).toBe('expired');
    expect((await owner.get('/team')).body.map((m: Person) => m.email)).not.toContain(email);

    await owner.post(`/organization/invites/${found.id}/resend`, { days: 30 }).expect(200);
    expect((await find(owner, email)).status).toBe('invited');
    await request(app).post('/api/v1/auth/invite/accept').send({ token: first, password }).expect(400); // the old link stays dead
    expect((await me(await accept(email))).organization.role).toBe('Security Manager');
    expect(await logged(owner, 'sent a new invitation to')).toHaveLength(1);
    expect(await logged(owner, 'accepted an invitation')).toHaveLength(1);
    await owner.post('/organization/invites', { name: 'x', email: 'y@example.com', workspace: String(owner.workspace), role: 'Viewer', days: 365 }).expect(400);
  });

  it('from before this version keep their own date', async () => {
    const owner = await register();
    await owner.post('/team/invites', { name: 'Old', email: 'old@example.com', role: 'Viewer' }).expect(201);
    await Invite.collection.updateOne({ email: 'old@example.com' }, { $unset: { linkExpiresAt: 1, organizationRole: 1 } });
    expect(await find(owner, 'old@example.com')).toMatchObject({ status: 'invited', role: 'Viewer' });
    expect((await me(await accept('old@example.com'))).organization.role).toBe('Viewer');
  });

  it('give a role that fits, and never more than somebody already has', async () => {
    const owner = await register();
    const ws = String(owner.workspace);
    await owner.post('/organization/invites', { name: 'x', email: 'x@example.com', workspace: ws, role: 'Admin', organizationRole: 'Viewer' }).expect(409);
    const viewer = await invite(owner, { role: 'Viewer' });
    const second = await add(owner, 'Second');
    await owner.post('/organization/invites', { name: 'x', email: viewer.email, workspace: second, role: 'Admin' }).expect(409);
    // Changing the role of an open invitation in the team settings.
    await owner.post('/team/invites', { name: 'x', email: 'z@example.com', role: 'Viewer' }).expect(201);
    const { id } = (await owner.get('/team')).body.find((m: Person) => m.email === 'z@example.com');
    await owner.patch(`/team/${id}`, { role: 'Developer' }).expect(204);
    expect(await me(await accept('z@example.com'))).toMatchObject({ role: 'Developer', organization: { role: 'Developer' } });
    // Became a Viewer after the invitation was sent.
    const dev = await invite(owner);
    await owner.post('/organization/invites', { name: 'x', email: dev.email, workspace: second, role: 'Admin' }).expect(201);
    await owner.patch(await path(owner, dev), { role: 'Viewer' }).expect(204);
    expect((await me(await accept(dev.email))).role).toBe('Viewer');
  });

  it('are accepted once', async () => {
    const owner = await register();
    await owner.post('/team/invites', { name: 'x', email: 'once@example.com', role: 'Viewer' }).expect(201);
    const token = linkFor('once@example.com');
    const answers = await Promise.all([1, 2, 3].map(() => request(app).post('/api/v1/auth/invite/accept').send({ token, name: 'x', password })));
    expect(answers.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await Membership.countDocuments({ workspace: owner.workspace })).toBe(2);
  });
});

describe('the activity log', () => {
  useTestDb();

  it('has an entry for every change to a member, in each workspace concerned, and stays intact', async () => {
    const owner = await register('Acme', 'Web');
    const second = await add(owner, 'Second');
    const dev = await invite(owner);
    const at = await path(owner, dev);
    await owner.put(`${at}/workspaces/${second}`, { role: 'Viewer' }).expect(204);
    await owner.patch(at, { role: 'Security Manager' }).expect(204);
    await owner.put(`${at}/permissions`, { permissions: ['profile'] }).expect(204);
    await owner.put(`${at}/active`, { active: false }).expect(204);
    await owner.put(`${at}/active`, { active: true }).expect(204);
    await owner.del(at).expect(204);
    await owner.post('/organization/invites', { name: 'x', email: 'gone@example.com', workspace: second, role: 'Viewer' }).expect(201);
    await owner.del(`/organization/invites/${(await find(owner, 'gone@example.com')).id}`).expect(204);
    const actions = async (workspace: unknown) => (await Activity.find({ workspace: workspace as string, type: 'team' }).lean()).map((a) => a.action);
    const both = ['changed the organization role of', 'changed the organization permissions of', 'deactivated the member', 'activated the member', 'removed'];
    expect(await actions(owner.workspace)).toEqual(expect.arrayContaining([...both, 'invited a new team member', 'accepted an invitation and joined the workspace as', 'removed from the organization']));
    expect(await actions(second)).toEqual(expect.arrayContaining([...both, 'gave access to this workspace to', 'withdrew the invitation of']));
    expect((await owner.get('/activity/verify').expect(200)).body.intact).toBe(true);
    expect(await Session.countDocuments({ user: dev.id })).toBe(0);
  });
});
