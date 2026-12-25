import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { migrateOrganizations } from '../src/migrations/organizations.js';
import { Finding, Job, Report, Repository, Scan } from '../src/models/index.js';
import { forgetWorkspaces } from '../src/models/tenant.js';
import { clients, password, type Client } from './client.js';

/** Turns the database back into what it was before organizations, and starts the server on it again. */
const app = createApp({ requestsPerMinute: 10_000 });
const { register, as } = clients(app);
const raw = (name: string) => mongoose.connection.collection(name);
const uri = `${inject('mongoUri')}test-${randomUUID()}`;
const owned = Object.values(mongoose.models).filter((m) => m.schema.path('organization') && m.modelName !== 'OrganizationMembership').map((m) => m.collection.name);

async function backToTheOldShape() {
  for (const name of owned) await raw(name).updateMany({}, { $unset: { organization: 1, organizationRole: 1 } });
  await raw('organizations').deleteMany({});
  await raw('organizationmemberships').deleteMany({});
}
const everything = async () => Object.fromEntries(await Promise.all(owned.map(async (name) => [name, await raw(name).find().sort({ _id: 1 }).toArray()] as const)));
const without = (data: Record<string, Record<string, unknown>[]>) => Object.fromEntries(Object.entries(data).map(([k, list]) => [k, list.map(({ organization: _o, organizationRole: _r, ...rest }) => rest)]));

describe('moving existing data into organizations', () => {
  beforeAll(() => connectDb(uri));
  afterAll(async () => { await mongoose.connection.dropDatabase(); await disconnectDb(); });
  let a: Client, b: Client, dev: Client;

  it('gives every record its organization and changes nothing else', async () => {
    a = await register('A', 'Alpha');
    b = await register('B', 'Beta');
    const link = async (email: string) => (await import('../src/services/mailer.js')).testOutbox.filter((m) => m.to === email).at(-1)!.text.match(/#(\S+)/)![1]!;
    await a.post('/team/invites', { name: 'Dev', email: 'dev@example.com', role: 'Admin' }).expect(201);
    dev = as((await request(app).post('/api/v1/auth/invite/accept').send({ token: await link('dev@example.com'), name: 'Dev', password }).expect(201)).body);
    for (const c of [a, b]) {
      await c.get('/policies').expect(200);
      const repo = await Repository.create({ workspace: c.workspace, githubId: 1, owner: 'acme', name: 'shop', defaultBranch: 'main', private: false });
      const scan = await Scan.create({ workspace: c.workspace, repository: repo._id, number: 1, branch: 'main', modules: ['sast'], trigger: 'manual', status: 'passed' });
      await Finding.create({ workspace: c.workspace, repository: repo._id, fingerprint: 'f', scanner: 'semgrep', ruleId: 'r', title: 'T', severity: 'low', file: 'a', branch: 'main', firstScan: scan._id, lastScan: scan._id });
      await Job.create({ type: 'scan', workspace: c.workspace, repository: repo._id, scan: scan._id, status: 'done' });
      await c.post('/reports', { format: 'CSV' }).expect(202);
      await c.post('/team/invites', { name: 'Open', email: 'open@example.com', role: 'Viewer' }).expect(201);
    }
    await backToTheOldShape();
    const job = (await raw('jobs').findOneAndUpdate({ type: 'scan' }, { $unset: { workspace: 1, repository: 1 } }))!; // from before the workers
    const before = await everything();
    await disconnectDb();
    forgetWorkspaces(); // a new process
    await connectDb(uri);
    const after = await everything();

    for (const [name, list] of Object.entries(after)) for (const record of list) {
      const workspace = name === 'workspaces' ? record._id : record.workspace;
      expect(String(record.organization), name).toBe(String(workspace));
    }
    const completed = before.jobs!.map((j) => (j._id.equals(job._id) ? { ...j, workspace: job.workspace, repository: job.repository } : j));
    const byId = (d: unknown) => JSON.parse(JSON.stringify(d));
    expect(byId(without(after))).toEqual(byId(without({ ...before, jobs: completed })));
  });

  it('makes the first admin the Owner and keeps every role, sign-in and result', async () => {
    const me = async (c: Client) => (await c.get('/me').expect(200)).body; // the same session as before
    expect(await me(a)).toMatchObject({ role: 'Admin', workspace: { name: 'Alpha' }, organization: { name: 'Alpha', role: 'Owner' } });
    expect(await me(dev)).toMatchObject({ role: 'Admin', organization: { name: 'Alpha', role: 'Admin' } }); // could already manage all of it
    for (const c of [a, b]) {
      expect((await c.get('/repositories').expect(200)).body).toHaveLength(1);
      expect((await c.get('/scans').expect(200)).body.total).toBe(1);
      expect((await c.get('/findings').expect(200)).body.total).toBe(1);
      expect((await c.get('/reports').expect(200)).body).toHaveLength(1);
      expect((await c.get('/activity/verify').expect(200)).body).toMatchObject({ intact: true, unprotected: 0 });
    }
    expect((await a.get('/team')).body).toHaveLength(3);
  });

  it('can be repeated, run twice at once, and continued after it was interrupted', async () => {
    const first = await everything();
    expect(await migrateOrganizations()).toEqual({ organizations: 0, records: 0 });
    await backToTheOldShape();
    // Stopped halfway: one workspace is done, but not its records. The other has an organization without members.
    await raw('organizations').insertOne({ _id: b.workspace, name: 'Beta', createdBy: b.id });
    await raw('workspaces').updateOne({ _id: a.workspace }, { $set: { organization: a.workspace } });
    await raw('organizations').insertOne({ _id: a.workspace, name: 'Alpha', createdBy: a.id });
    await raw('organizationmemberships').insertOne({ organization: a.workspace, user: a.id, role: 'Owner' });
    await raw('organizationmemberships').insertOne({ organization: a.workspace, user: dev.id, role: 'Admin' });
    await Promise.all([migrateOrganizations(), migrateOrganizations()]);
    expect(JSON.stringify(without(await everything()))).toBe(JSON.stringify(without(first)));
    expect(await raw('organizations').countDocuments()).toBe(2);
    expect(await raw('organizationmemberships').countDocuments({ role: 'Owner' })).toBe(2);
    expect(await raw('organizationmemberships').countDocuments()).toBe(3);
  });

  it('takes over records that an old version added later, and ignores what belongs to nothing', async () => {
    const orphan = new Types.ObjectId();
    await raw('notifications').insertMany([{ workspace: a.workspace, user: a.id, title: 'late', read: false }, { workspace: orphan, title: 'orphan' }]);
    expect(await migrateOrganizations()).toEqual({ organizations: 0, records: 1 });
    expect((await a.get('/notifications').expect(200)).text).toContain('late');
    expect(await raw('notifications').countDocuments({ workspace: orphan, organization: { $exists: false } })).toBe(1);
    expect(await Report.countDocuments()).toBe(2);
  });
});
