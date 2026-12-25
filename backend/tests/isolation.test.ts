import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import mongoose, { Types } from 'mongoose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { runJob } from '../src/jobs/runJob.js';
import {
  AgentAction, AgentConversation, ApiKey, ApprovalReminder, Finding, GithubAccount, GithubOrganization, Integration, Invite, Job, Membership, Notification, OrganizationMembership, Pipeline, Policy, Report, Repository, Scan, Workspace,
} from '../src/models/index.js';
import { inOrganization } from '../src/models/tenant.js';
import * as engine from '../src/scanners/docker.js';
import * as tools from '../src/scanners/tools.js';
import { logActivity } from '../src/services/activity.js';
import * as docker from '../src/services/docker.js';
import { advancePipelines, recordChange } from '../src/services/pipelines.js';
import { clients, type Client } from './client.js';
import { useTestDb } from './db.js';

vi.mock('../src/scanners/tools.js', { spy: true });
vi.mock('../src/services/docker.js', { spy: true });
vi.mock('../src/scanners/docker.js', { spy: true });
vi.stubGlobal('fetch', async (input: string) => input.endsWith('/repos/acme/shop')
  ? new Response(JSON.stringify({ id: 7, name: 'shop', owner: { login: 'acme' }, language: 'JavaScript', default_branch: 'main', private: false, size: 10 }))
  : new Response('{}', { status: 404 }));

const app = createApp({ requestsPerMinute: 10_000 });
const { register, invite } = clients(app);
const MARK = 'ACMESECRET'; // in every text of the first company
const commit = 'a'.repeat(40);

/** One of everything a company can own. */
async function fill(c: Client) {
  const { workspace, id: user } = c;
  const repo = await Repository.create({ workspace, githubId: 7, owner: 'acme', name: `shop-${MARK}`, defaultBranch: 'main', private: false });
  const base = { workspace, repository: repo._id };
  const scan = await Scan.create({ ...base, number: 777, branch: MARK, modules: ['sast'], trigger: 'manual', status: 'passed', score: 50 });
  const finding = await Finding.create({ ...base, fingerprint: 'f', scanner: 'semgrep', ruleId: 'r', title: MARK, severity: 'critical', file: MARK, branch: 'main', firstScan: scan._id, lastScan: scan._id });
  const pipeline = await Pipeline.create({ ...base, number: 777, trigger: 'manual', branch: MARK, commit, message: MARK, eventAt: new Date(), status: 'approval', stages: ['development', 'scanning', 'fixing', 'approval', 'production'].map((key) => ({ key })) });
  const conversation = await AgentConversation.create({ workspace, user, title: MARK });
  const action = await AgentAction.create({ workspace, user, userName: MARK, conversation: conversation._id, callId: '1', tool: 'x', summary: MARK, status: 'awaiting' });
  const report = await Report.create({ workspace, name: MARK, format: 'CSV', periodStart: new Date(), periodEnd: new Date(), createdBy: user, file: Buffer.from(MARK) });
  const apiKey = await ApiKey.create({ workspace, name: MARK, tokenHash: MARK, hint: 'rk_', createdBy: user, createdByName: MARK });
  const [policy, notification, , github, , ,] = await Promise.all([
    Policy.create({ workspace, name: MARK, description: MARK, category: 'gate', config: { failOnSecrets: true } }),
    Notification.create({ workspace, user, kind: 'system', title: MARK, message: MARK, link: '/' }),
    Integration.create({ workspace, kind: 'slack', connected: true, settings: { channel: MARK } }),
    GithubOrganization.create({ workspace, accountId: 9, login: MARK, installationId: 9, linkedBy: user, linkedByName: MARK }),
    GithubAccount.create({ workspace, user, githubId: 9, login: MARK }),
    ApprovalReminder.create({ ...base, finding: finding._id, kind: 'reminder', level: MARK, recipients: [MARK], dueAt: new Date() }),
    Job.create({ ...base, type: 'scan', scan: scan._id, status: 'done', log: [{ at: new Date(), level: 'info', message: MARK }] }),
    logActivity(workspace, user, { type: 'scan', action: MARK, target: MARK }),
  ]);
  await c.post('/organization/invites', { name: MARK, email: 'open-invite@example.com', workspace: String(workspace), role: 'Viewer' }).expect(201);
  const [open, membership, member] = await Promise.all([Invite.findOne({ workspace }).lean(), Membership.findOne({ workspace, user }).lean(), OrganizationMembership.findOne({ organization: c.organization, user }).lean()]);
  return { repo, scan, finding, pipeline, conversation, action, report, policy, notification, github, apiKey, invite: open!, membership: membership!, member: member! };
}
type Things = Awaited<ReturnType<typeof fill>>;

/** Every route with an id, called with the ids of the other company. `own`: the workspace of the caller. */
const attacks = (t: Things, foreign: string, own: string): Record<string, object | undefined> => ({
  [`get /agent/conversations/${t.conversation.id}`]: undefined,
  [`post /agent/conversations/${t.conversation.id}/messages`]: { message: 'hi' },
  [`post /agent/conversations/${t.conversation.id}/retry`]: {},
  [`delete /agent/conversations/${t.conversation.id}`]: undefined,
  [`post /agent/actions/${t.action.id}/decision`]: { approve: false },
  [`patch /findings/${t.finding.id}`]: { status: 'open' },
  [`put /findings/${t.finding.id}/task`]: { member: null },
  [`post /findings/${t.finding.id}/closure`]: { kind: 'false-positive', description: 'long enough to be accepted' },
  [`post /findings/${t.finding.id}/closure/decision`]: { approve: true, submittedAt: new Date() },
  [`delete /github/organizations/${t.github.id}`]: undefined,
  [`put /github/repositories/${t.repo.id}/sharing`]: { shared: false },
  [`delete /notifications/${t.notification.id}`]: undefined,
  [`patch /organization/workspaces/${foreign}`]: { name: 'x' },
  [`delete /organization/workspaces/${foreign}`]: undefined,
  [`delete /organization/invites/${String(t.invite._id)}`]: undefined,
  [`patch /organization/members/${String(t.member._id)}`]: { role: 'Developer' },
  [`put /organization/members/${String(t.member._id)}/permissions`]: { permissions: ['members'] },
  [`put /organization/members/${String(t.member._id)}/active`]: { active: false },
  [`post /organization/invites/${String(t.invite._id)}/resend`]: {},
  [`delete /organization/members/${String(t.member._id)}`]: undefined,
  [`put /organization/members/${String(t.member._id)}/workspaces/${own}`]: { role: 'Viewer' },
  [`delete /organization/members/${String(t.member._id)}/workspaces/${foreign}`]: undefined,
  [`get /pipelines/PL-777`]: undefined,
  [`post /pipelines/PL-777/approve`]: { commit },
  [`post /pipelines/PL-777/reject`]: { commit, reason: 'nope' },
  [`post /pipelines/PL-777/release`]: { commit },
  [`post /pipelines/PL-777/rescan`]: { commit },
  [`put /policies/${t.policy.id}`]: { name: 'x', description: 'x', category: 'threshold', config: { maxCritical: 9 } },
  [`patch /policies/${t.policy.id}/enabled`]: { enabled: false },
  [`delete /policies/${t.policy.id}`]: undefined,
  [`get /reports/${t.report.id}/download`]: undefined,
  [`get /repositories/${t.repo.id}`]: undefined,
  [`post /repositories/${t.repo.id}/webhook`]: {},
  [`delete /repositories/${t.repo.id}/webhook`]: undefined,
  [`put /repositories/${t.repo.id}/image`]: { image: 'a:b' },
  [`delete /repositories/${t.repo.id}/image`]: undefined,
  [`put /repositories/${t.repo.id}/schedule`]: { every: 'daily' },
  [`delete /repositories/${t.repo.id}`]: undefined,
  [`delete /api-keys/${t.apiKey.id}`]: undefined,
  [`get /scans/SCN-777/sarif`]: undefined,
  [`put /platform/organizations/${foreign}/plan`]: { plan: 'free' },
  [`get /scans/SCN-777`]: undefined,
  [`post /scans/SCN-777/cancel`]: {},
  [`patch /team/${String(t.membership._id)}`]: { role: 'Viewer' },
  [`put /team/${String(t.membership._id)}/manager`]: { reportsTo: null },
  [`delete /team/${String(t.membership._id)}`]: undefined,
  [`get /platform/organizations/${String(t.member.organization)}`]: undefined, // the rest is behind the same check, see platform.test.ts
  // Ids that travel in the body or the query.
  [`put /me/workspace`]: { workspace: foreign },
  [`post /organization/invites`]: { name: 'x', email: 'x@example.com', workspace: foreign, role: 'Admin' },
  [`post /pipelines`]: { repository: t.repo.id, branch: 'main' },
  [`post /reports`]: { format: 'CSV', repository: t.repo.id },
});
/** Routes with a parameter that is no id of a record, or that take an API key instead of a person: those are in ci.test.ts. */
const noRecord = ['put /integrations/:p', 'delete /integrations/:p', 'get /docker/containers/:p/logs', 'get /ci/scans/:p', 'get /ci/scans/:p/sarif'];

/** All routes, read from the source, so that a new one cannot be forgotten here. */
function routes() {
  const index = readFileSync(path.resolve('src/routes/index.ts'), 'utf8');
  return [...index.matchAll(/^api\.use\('(\/\w+)', (\w+)\)/gm)].flatMap(([, prefix, name]) =>
    [...readFileSync(path.resolve(`src/routes/${name}.ts`), 'utf8').matchAll(/^\s*\w+\.(get|post|put|patch|delete)\('([^']*)'/gm)].map(([, method, p]) => `${method} ${prefix}${p === '/' ? '' : p}`));
}
const shape = (route: string) => route.replace(/:\w+/g, ':p').replace(/\b([0-9a-f]{24}|(SCN|PL)-\d+)\b/g, ':p');

/** Everything a company has, without the times at which people were last seen. */
const stateOf = async (organization: Types.ObjectId) => (await Promise.all(Object.values(mongoose.models).filter((m) => m.schema.path('organization')).map(async (m) =>
  (await m.collection.find({ organization }).sort({ _id: 1 }).toArray()).map(({ lastActiveAt, updatedAt, ...rest }) => `${m.modelName} ${JSON.stringify({ ...rest, ...(!lastActiveAt && m.modelName !== 'Membership' && { updatedAt }) })}`)))).flat();

describe('one company never reaches the data of another', () => {
  useTestDb();
  let a: Client, b: Client, colleague: Client, things: Things;
  beforeAll(async () => {
    // Switched on, so that nothing is refused before the id is checked.
    env.GEMINI_API_KEY = 'test-key';
    vi.mocked(docker.requireDocker).mockResolvedValue();
    vi.mocked(engine.findImage).mockResolvedValue({} as never);
    a = await register(`Company ${MARK}`, `Workspace ${MARK}`);
    b = await register('Globex', 'Core');
    things = await fill(a);
    // Works for the same company, but in another workspace.
    const second = (await a.post('/organization/workspaces', { name: 'Second' }).expect(201)).body.id;
    colleague = await invite(a, { workspace: second, role: 'Admin' });
  });
  const send = (c: Client, route: string, body?: object) => { const [method, p] = route.split(' ') as [string, string]; return c[(method === 'delete' ? 'del' : method) as 'get'](p, body); };

  it('covers every route', () => {
    const tested = new Set([...Object.keys(attacks(things, String(a.workspace), String(b.workspace))).map(shape), ...noRecord]);
    const all = routes();
    expect(all.length).toBeGreaterThan(90);
    expect(all.filter((r) => r.includes(':')).map(shape).filter((r) => !tested.has(r))).toEqual([]);
  });

  it.each(['the owner of another company', 'an admin of another workspace of the same company'])('answers %s with 404 and changes nothing', async (who) => {
    const c = who.startsWith('the owner') ? b : colleague;
    const before = await stateOf(a.organization);
    const wrong: string[] = [];
    for (const [route, body] of Object.entries(attacks(things, String(a.workspace), String(c.workspace)))) {
      const res = await send(c, route, body);
      // The colleague is no admin of the organization, so those routes already end with 403.
      if (route.startsWith('delete /notifications')) { expect(res.status).toBe(204); continue; } // says the same for every id. Below: it is still there
      if (res.status !== 404 && !(c === colleague && route.includes('/organization/') && res.status === 403)) wrong.push(`${res.status} ${shape(route)} ${JSON.stringify(res.body)}`);
      if (res.text.includes(MARK)) wrong.push(`leak ${shape(route)}`);
    }
    expect(wrong).toEqual([]);
    const after = await stateOf(a.organization);
    expect(before.length).toBeGreaterThan(20);
    expect(after.filter((r) => !before.includes(r))).toEqual([]);
    expect(after).toHaveLength(before.length);
  });

  it('shows nothing of it on any list, search or export', async () => {
    const lists = routes().filter((r) => r.startsWith('get ') && !r.includes(':'));
    const found: string[] = [];
    let visible = 0;
    for (const route of lists) {
      for (const q of ['', `?q=${MARK}`]) if ((await send(b, route + q)).text.includes(MARK)) found.push(route);
      const mine = await send(colleague, route); // the name of the company and its Owner are not secret to them
      if (JSON.stringify(mine.body).replaceAll(`Company ${MARK}`, '').includes(MARK)) found.push(`colleague ${route}`);
      if ((await send(a, route)).text.includes(MARK)) visible++;
    }
    expect(found).toEqual([]);
    expect(visible).toBeGreaterThan(12); // the owner does see it, so the marks work
  });

  it('gives no access through the header, a body field or a moved session', async () => {
    await b.get('/repositories', undefined, { 'X-Workspace': String(a.workspace) }).expect(409);
    const { body } = await b.post('/policies', { name: 'P', description: 'd', category: 'gate', config: { failOnSecrets: true }, workspace: String(a.workspace), organization: String(a.organization) });
    if (body.id) expect(await Policy.findById(body.id).lean()).toMatchObject({ workspace: b.workspace, organization: b.organization });
    // Even with a session that points at the other company, the membership decides.
    await mongoose.model('Session').updateOne({ user: b.id }, { workspace: a.workspace });
    await b.get('/repositories').expect(401);
    await mongoose.model('Session').updateOne({ user: b.id }, { workspace: b.workspace });
    // A membership of the workspace without one of its organization is not enough either.
    const { _id } = (await OrganizationMembership.findOne({ user: b.id }).lean())!;
    await OrganizationMembership.collection.updateOne({ _id }, { $set: { user: new Types.ObjectId() } });
    await b.get('/repositories').expect(401);
    await OrganizationMembership.collection.updateOne({ _id }, { $set: { user: b.id } });
    await b.get('/repositories').expect(200);
  });
});

describe('the limit below the routes', () => {
  useTestDb();
  let a: Client, b: Client, things: Things;
  beforeAll(async () => { a = await register(); b = await register(); things = await fill(a); });
  const asB = <T>(work: () => PromiseLike<T> | T) => inOrganization(b.organization, work);

  it('covers every model that belongs to a workspace', () => {
    const open = Object.values(mongoose.models).filter((m) => m.schema.path('workspace') && !m.schema.path('organization')).map((m) => m.modelName);
    expect(open).toEqual(['Session']); // belongs to a person, and is read before the organization is known
  });

  it('hides records from queries that forgot to filter', async () => {
    for (const model of Object.values(mongoose.models).filter((m) => m.schema.path('organization'))) {
      const record = await model.collection.findOne({ organization: a.organization });
      expect(record, model.modelName).not.toBeNull();
      const where = { _id: record!._id };
      expect(await asB(async () => [
        await model.findById(where._id).lean(), (await model.find().lean()).filter((r) => !r.organization.equals(b.organization)).length, await model.countDocuments(where), await model.exists(where),
        (await model.distinct('_id', where)).length, (await model.aggregate([{ $match: where }])).length,
        ...(model.modelName === 'Activity' ? [] : [(await model.updateOne(where, { $set: { updatedAt: new Date(0) } })).matchedCount, (await model.updateMany({}, { $set: { createdAt: new Date(0) } })).matchedCount * 0, (await model.deleteOne(where)).deletedCount, await model.findOneAndDelete(where)]),
      ]), model.modelName).toEqual(expect.arrayContaining([null, 0]));
      expect(await model.collection.findOne(where), model.modelName).toEqual(record);
    }
    const streamed: unknown[] = [];
    await asB(async () => { for await (const r of Repository.find().cursor()) streamed.push(r); });
    expect(streamed).toEqual([]);
  });

  it('refuses every way to write for another organization', async () => {
    const policy = { workspace: a.workspace, name: 'N', description: 'd', category: 'gate' as const };
    const before = await Policy.collection.find().toArray();
    await expect(asB(() => Policy.create(policy))).rejects.toThrow('another organization');
    await expect(asB(() => Policy.insertMany([policy]))).rejects.toThrow('another organization');
    await expect(asB(() => Policy.updateOne({ workspace: a.workspace, name: 'N' }, { $set: { description: 'd', category: 'gate' } }, { upsert: true }))).rejects.toThrow('another organization');
    await expect(asB(() => Policy.bulkWrite([{ insertOne: { document: policy } }]))).rejects.toThrow('another organization');
    expect((await asB(() => Policy.bulkWrite([{ updateMany: { filter: { workspace: a.workspace }, update: { $set: { enabled: false } } } }, { deleteMany: { filter: { workspace: a.workspace } } }]))).matchedCount).toBe(0);
    await expect(asB(() => Workspace.create({ organization: a.organization, name: 'x' }))).rejects.toThrow('another organization');
    await expect(Policy.create({ ...policy, workspace: new Types.ObjectId() })).rejects.toThrow('does not exist');
    expect(await Policy.collection.find().toArray()).toEqual(before);
  });

  it('derives the organization, whatever the caller says, and never changes it', async () => {
    const made = await Policy.create({ workspace: a.workspace, organization: b.organization, name: 'Derived', description: 'd', category: 'gate' });
    expect(made.organization).toEqual(a.organization);
    await Policy.updateOne({ _id: made._id }, { $set: { organization: b.organization, enabled: false } });
    expect(await Policy.findById(made._id).lean()).toMatchObject({ organization: a.organization, enabled: false });
    await Policy.updateOne({ workspace: a.workspace, name: 'Upserted' }, { $set: { description: 'd', category: 'gate' } }, { upsert: true });
    expect((await Policy.findOne({ name: 'Upserted' }).lean())!.organization).toEqual(a.organization);
  });

  it('never runs without a limit by mistake', async () => {
    await expect(async () => inOrganization(undefined as never, () => Repository.find())).rejects.toThrow('no organization');
    await expect(asB(() => Repository.estimatedDocumentCount())).rejects.toThrow('countDocuments');
    expect(things.repo.organization).toEqual(a.organization);
  });
});

describe('workers', () => {
  useTestDb();
  let toolDir: string;
  beforeEach(async () => {
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockReset().mockResolvedValue(commit);
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig', 'trivyImage'] as const) vi.mocked(tools[t]).mockReset().mockResolvedValue({ findings: [], log: 'ok' });
  });
  const start = async (c: Client) => {
    await c.post('/scans', { url: 'https://github.com/acme/shop', branch: 'main', modules: ['sast'] }).expect(201);
    return (await Job.findOne({ workspace: c.workspace }).sort({ _id: -1 }).lean())!;
  };

  it('keeps the results of two companies that scan the same repository apart', async () => {
    const [a, b] = [await register(), await register()];
    const jobs = [await start(a), await start(b)];
    expect(jobs.map((j) => String(j.organization))).toEqual([a, b].map((c) => String(c.organization)));
    vi.mocked(tools.semgrep).mockImplementation(async () => ({ log: '', findings: [{ scanner: 'semgrep', ruleId: 'r', title: 'Found', description: '', severity: 'low', file: 'a.js', line: 1, identity: 'x', effort: 'Moderate', suggestedFix: '', steps: [] }] }));
    await Promise.all(jobs.map((j) => runJob(j._id, { toolDir }))); // at the same time, in one process
    await a.post('/reports', { format: 'CSV' }).expect(202);
    await runJob((await Job.findOne({ type: 'report' }).lean())!._id);
    for (const [c, other] of [[a, b], [b, a]] as const) {
      const [scan] = (await c.get('/scans').expect(200)).body.items;
      expect(scan).toMatchObject({ id: 'SCN-1', status: 'passed' });
      const { items } = (await c.get('/findings').expect(200)).body;
      expect(items).toHaveLength(1);
      expect(await Finding.findById(items[0].id).lean()).toMatchObject({ workspace: c.workspace, organization: c.organization });
      expect(await Notification.countDocuments({ user: c.id, workspace: other.workspace })).toBe(0);
    }
    for (const model of [Scan, Finding, Job, Report, Notification]) for (const r of await (model as typeof Scan).find().lean()) expect(r.organization).toEqual(r.workspace.equals(a.workspace) ? a.organization : b.organization);
  });

  it('does not run a job that names something of another company or workspace', async () => {
    const [a, b] = [await register(), await register()];
    const target = await start(a);
    const second = (await a.post('/organization/workspaces', { name: 'Second' }).expect(201)).body.id;
    for (const place of [{ workspace: b.workspace, organization: b.organization }, { workspace: new Types.ObjectId(second as string), organization: a.organization }]) {
      await Job.collection.updateOne({ _id: target._id }, { $set: { ...place, status: 'queued' } });
      const before = await Scan.findById(target.scan).lean();
      expect(await runJob(target._id, { toolDir })).toEqual({ state: 'finished' });
      expect((await Job.findById(target._id).lean())!.status).toBe('cancelled');
      expect(await Scan.findById(target.scan).lean()).toEqual(before);
    }
    expect(tools.cloneRepo).not.toHaveBeenCalled();
    await Job.collection.updateOne({ _id: target._id }, { $unset: { organization: 1 }, $set: { status: 'queued' } }); // belongs to nobody
    expect(await runJob(target._id, { toolDir })).toEqual({ state: 'finished' });
    expect(tools.cloneRepo).not.toHaveBeenCalled();
  });

  it('moves the pipelines of all companies, each inside its own', async () => {
    const [a, b] = [await register(), await register()];
    for (const c of [a, b]) {
      const repo = await Repository.create({ workspace: c.workspace, githubId: 7, owner: 'acme', name: 'shop', defaultBranch: 'main', private: false });
      await recordChange(repo.toObject(), { trigger: 'push', branch: 'main', commit, message: 'm', author: 'x', at: new Date() });
    }
    await advancePipelines();
    for (const c of [a, b]) {
      const [p] = await Pipeline.find({ workspace: c.workspace }).lean();
      expect(p!.organization).toEqual(c.organization);
      expect(await Scan.findById(p!.scan).lean()).toMatchObject({ workspace: c.workspace, organization: c.organization, trigger: 'push' });
    }
  });
});
