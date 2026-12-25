import { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Activity, Integration, Invite, Membership, Policy, Session } from '../src/models/index.js';
import { testOutbox } from '../src/services/mailer.js';
import { useTestDb } from './db.js';

/** The pages of the admin panel that use the ordinary routes: every change, who may make it, and what is refused. */
const app = createApp({ requestsPerMinute: 10_000 });
const url = (p: string) => `/api/v1${p}`;
const password = 'correct horse 1';

let answer: () => Response;
const calls: { url: string; method: string; body?: string; auth?: string }[] = [];
vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
  calls.push({ url: input, method: init.method ?? 'GET', body: init.body as string, auth: (init.headers as Record<string, string>)?.Authorization });
  return answer();
});

let n = 0;
const as = (token: string) => {
  const auth = { Authorization: `Bearer ${token}` };
  return {
    token,
    get: (p: string) => request(app).get(url(p)).set(auth), del: (p: string) => request(app).delete(url(p)).set(auth),
    post: (p: string, b?: object) => request(app).post(url(p)).set(auth).send(b), put: (p: string, b?: object) => request(app).put(url(p)).set(auth).send(b),
    patch: (p: string, b?: object) => request(app).patch(url(p)).set(auth).send(b),
  };
};
type Client = ReturnType<typeof as>;
const address = (long = false) => `${long ? `${'l'.repeat(60)}` : 'mod'}${++n}@${long ? `${'d'.repeat(60)}.${'e'.repeat(60)}.${'f'.repeat(50)}.` : ''}example.com`;
async function register(name = 'Ada') {
  const { body } = await request(app).post(url('/auth/register')).send({ name, email: address(), password, workspace: 'W' }).expect(201);
  return { ...as(body.accessToken), workspace: new Types.ObjectId(body.user.workspace.id as string) };
}
const linkFor = (email: string) => /accept-invite#(\S+)/.exec(testOutbox.filter((m) => m.to === email).at(-1)!.text)![1]!;
async function join(admin: Client, name: string, role: string, long = false) {
  const email = address(long);
  await admin.post('/team/invites', { name, email, role }).expect(201);
  return as((await request(app).post(url('/auth/invite/accept')).send({ token: linkFor(email), name, password }).expect(201)).body.accessToken);
}
const idOf = async (c: Client, name: string) => (await c.get('/team')).body.find((m: { name: string }) => m.name === name)?.id as string;
const last = async (workspace: Types.ObjectId) => (await Activity.findOne({ workspace }).sort({ _id: -1 }).lean())!;
const ID = 'a'.repeat(24);
const threshold = { name: 'Limit', description: 'd', category: 'threshold', config: { maxHigh: 1 } };
const hours = { criticalHours: 1, highHours: 2, otherHours: 3, pipelineHours: 4, reminderHours: 5, escalationHours: 6, escalate: false };

describe('modules of the admin panel', () => {
  useTestDb();
  beforeEach(() => { calls.length = 0; answer = () => new Response('{}'); });

  it('refuses every change from other roles and without a sign-in', async () => {
    const admin = await register();
    const changes: [keyof Pick<Client, 'post' | 'put' | 'patch' | 'del'>, string, object?][] = [
      ['post', '/team/invites', { name: 'x', email: 'x@example.com', role: 'Admin' }], ['patch', `/team/${ID}`, { role: 'Admin' }], ['put', `/team/${ID}/manager`, { reportsTo: null }], ['del', `/team/${ID}`],
      ['post', '/policies', threshold], ['put', `/policies/${ID}`, threshold], ['patch', `/policies/${ID}/enabled`, { enabled: false }], ['del', `/policies/${ID}`],
      ['put', '/integrations/email', { recipients: 'a@example.com' }], ['del', '/integrations/email'], ['put', '/approvals/settings', hours],
    ];
    for (const member of [await join(admin, 'Dev', 'Developer'), await join(admin, 'Vic', 'Viewer')]) {
      for (const [method, path, body] of changes) expect([path, (await member[method](path, body)).status]).toEqual([path, 403]);
    }
    for (const [method, path, body] of changes) expect([path, (await as('nonsense')[method](path, body)).status]).toEqual([path, 401]);
  });

  it('team: invites, changes and withdraws, with clear refusals', async () => {
    const admin = await register();
    for (const bad of [{ name: ' ', email: 'a@example.com', role: 'Viewer' }, { name: 'x', email: 'nope', role: 'Viewer' }, { name: 'x', email: 'a@example.com', role: 'Owner' }, {}]) await admin.post('/team/invites', bad).expect(400);
    const email = address();
    await admin.post('/team/invites', { name: 'New', email: ` ${email.toUpperCase()} `, role: 'Viewer' }).expect(201);
    const first = linkFor(email);
    await admin.post('/team/invites', { name: 'New', email, role: 'Viewer' }).expect(201); // sent again: one invitation, only the new link works
    expect(await Invite.countDocuments({ workspace: admin.workspace })).toBe(1);
    await request(app).post(url('/auth/invite/accept')).send({ token: first, name: 'New', password }).expect(400);
    const id = await idOf(admin, 'New');
    await admin.patch(`/team/${id}`, { role: 'Developer' }).expect(204);
    expect((await request(app).post(url('/auth/invite/preview')).send({ token: linkFor(email) }).expect(200)).body.role).toBe('Developer');
    await admin.del(`/team/${id}`).expect(204);
    await request(app).post(url('/auth/invite/accept')).send({ token: linkFor(email), name: 'New', password }).expect(400);
    await admin.patch(`/team/${ID}`, { role: 'Viewer' }).expect(404);
    await admin.patch('/team/x', { role: 'Viewer' }).expect(400);
    await admin.del(`/team/${ID}`).expect(404);
  });

  it('team: changes with very long addresses are saved and recorded', async () => {
    const admin = await register();
    await join(admin, 'Long One', 'Developer', true);
    await join(admin, 'Long Two', 'Developer', true);
    const [one, two] = [await idOf(admin, 'Long One'), await idOf(admin, 'Long Two')];
    await admin.put(`/team/${one}/manager`, { reportsTo: two }).expect(204);
    expect(await last(admin.workspace)).toMatchObject({ action: 'changed the manager of', actorName: 'Ada' });
  });

  it('team: a removed member is signed out and the reporting line stays whole', async () => {
    const admin = await register();
    const dev = await join(admin, 'Dev', 'Developer');
    await join(admin, 'Lead', 'Developer');
    const [me, lead, member] = [await idOf(admin, 'Ada'), await idOf(admin, 'Lead'), await idOf(admin, 'Dev')];
    await admin.put(`/team/${member}/manager`, { reportsTo: lead }).expect(204);
    await admin.put(`/team/${lead}/manager`, { reportsTo: me }).expect(204);
    await admin.put(`/team/${me}/manager`, { reportsTo: member }).expect(400);
    await admin.del(`/team/${lead}`).expect(204);
    expect((await admin.get('/team')).body.find((m: { id: string }) => m.id === member).reportsTo).toBe(me);
    await admin.del(`/team/${member}`).expect(204);
    await dev.get('/me').expect(401);
    expect(await Session.countDocuments({ workspace: admin.workspace })).toBe(1);
  });

  it('team: two admins who remove each other at once leave one', async () => {
    const admin = await register();
    const other = await join(admin, 'Bob', 'Admin');
    const [a, b] = [await idOf(admin, 'Ada'), await idOf(admin, 'Bob')];
    await Promise.all([admin.del(`/team/${b}`), other.del(`/team/${a}`)]);
    expect(await Membership.countDocuments({ workspace: admin.workspace, role: 'Admin' })).toBeGreaterThan(0);
  });

  it('policies: creates, edits, switches off and deletes', async () => {
    const admin = await register();
    expect((await admin.get('/policies').expect(200)).body).toHaveLength(5);
    const { body: made } = await admin.post('/policies', { ...threshold, config: { maxCritical: 0, maxHigh: 5 } }).expect(201);
    expect(made).toMatchObject({ enabled: true, config: { maxCritical: 0, maxHigh: 5 } });
    expect((await admin.post('/policies', threshold).expect(409)).body.error.message).toContain('already exists');
    expect((await admin.put(`/policies/${made.id}`, threshold).expect(200)).body.config).toEqual({ maxHigh: 1 }); // a limit that was cleared is gone
    expect((await admin.put(`/policies/${made.id}`, { ...threshold, category: 'gate', config: { failOnSecrets: true } }).expect(200)).body.config).toEqual({ failOnSecrets: true });
    await admin.put(`/policies/${made.id}`, { ...threshold, name: 'Secrets Detection' }).expect(409);
    expect((await admin.patch(`/policies/${made.id}/enabled`, { enabled: false }).expect(200)).body.enabled).toBe(false);
    await admin.del(`/policies/${made.id}`).expect(204);
    await admin.del(`/policies/${made.id}`).expect(404);
    await admin.put(`/policies/${ID}`, threshold).expect(404);
    expect((await admin.get('/policies')).body).toHaveLength(5);
  });

  it('policies: every request sees the default rules, also after an interrupted start', async () => {
    const admin = await register();
    const lists = await Promise.all([1, 2, 3, 4].map(() => admin.get('/policies').expect(200)));
    expect(lists.map((l) => l.body.length)).toEqual([5, 5, 5, 5]);

    const other = await register();
    const spy = vi.spyOn(Policy, 'insertMany').mockRejectedValueOnce(Object.assign(new Error('gone'), { name: 'MongoNetworkError' }));
    await other.get('/policies').expect(503);
    spy.mockRestore();
    expect((await other.get('/policies').expect(200)).body).toHaveLength(5);
    await other.del(`/policies/${(await other.get('/policies')).body[0].id}`).expect(204);
    expect((await other.get('/policies')).body).toHaveLength(4); // deleted ones do not come back
  });

  it('policies: refuses rules that would mean something else', async () => {
    const admin = await register();
    for (const config of [{}, { maxHigh: null }, { maxHigh: '' }, { maxHigh: true }, { maxHigh: -1 }, { maxHigh: 1.5 }, { maxHigh: 1e9 }]) {
      expect([config, (await admin.post('/policies', { ...threshold, config })).status]).toEqual([config, 400]);
    }
    await admin.post('/policies', { ...threshold, category: 'compliance', config: { maxAgeDays: 0 } }).expect(400);
    await admin.post('/policies', { ...threshold, category: 'gate', config: { failOnSecrets: false } }).expect(400);
    await admin.post('/policies', { ...threshold, name: 'x'.repeat(101) }).expect(400);
    await admin.patch(`/policies/${ID}/enabled`, { enabled: 'no' }).expect(400);
  });

  it('integrations: says which field is missing', async () => {
    const admin = await register();
    const message = async (kind: string, body: object) => (await admin.put(`/integrations/${kind}`, body).expect(400)).body.error.details[0].message as string;
    expect(await message('slack', {})).toContain('Slack webhook link');
    expect(await message('email', { recipients: '  ' })).toContain('email address');
    expect(await message('email', { recipients: 'a@example.com, nope' })).toContain('email address');
    expect(await message('jira', { email: 'a@example.com', apiToken: 'x'.repeat(20), project: 'SEC' })).toContain('atlassian.net');
    expect(await message('jira', { site: 'a.atlassian.net', email: 'nope', apiToken: 'x'.repeat(20), project: 'SEC' })).toContain('email');
    expect(await message('jira', { site: 'a.atlassian.net', email: 'a@example.com', project: 'SEC' })).toContain('API token');
    await admin.put('/integrations/github', {}).expect(400);
    expect(calls).toHaveLength(0);
  });

  it('integrations: connects only after a real test, keeps the secret, and disconnects', async () => {
    const admin = await register();
    const jira = { site: 'acme.atlassian.net', email: 'a@example.com', apiToken: 'token-token-token', project: 'sec' };
    answer = () => new Response('', { status: 401 });
    expect((await admin.put('/integrations/jira', jira).expect(400)).body.error.message).toContain('401');
    expect(await Integration.countDocuments({ workspace: admin.workspace })).toBe(0);

    answer = () => new Response('{}');
    await admin.put('/integrations/jira', jira).expect(204);
    expect(calls.at(-1)).toMatchObject({ url: 'https://acme.atlassian.net/rest/api/3/project/SEC', method: 'GET' });
    const list = await admin.get('/integrations').expect(200);
    expect(list.text).not.toContain('token-token-token');
    expect(list.body.find((i: { kind: string }) => i.kind === 'jira')).toEqual({ kind: 'jira', connected: true, settings: { site: 'acme.atlassian.net', email: 'a@example.com', project: 'SEC' } });

    await admin.put('/integrations/jira', { ...jira, apiToken: '', project: 'OPS' }).expect(204); // a blank secret keeps the saved one
    expect(Buffer.from(calls.at(-1)!.auth!.slice(6), 'base64').toString()).toBe('a@example.com:token-token-token');

    // The saved token must not travel to an address that somebody enters later.
    const before = calls.length;
    expect((await admin.put('/integrations/jira', { ...jira, apiToken: '', site: 'evil.atlassian.net' }).expect(400)).body.error.details[0].message).toContain('API token');
    expect(calls).toHaveLength(before);

    await admin.del('/integrations/jira').expect(204);
    await admin.del('/integrations/jira').expect(404);
    expect((await last(admin.workspace)).action).toBe('disconnected integration');
  });

  it('integrations: a secret that can no longer be read asks for a new one', async () => {
    const admin = await register();
    await Integration.create({ workspace: admin.workspace, kind: 'slack', connected: true, secrets: 'made-with-another-key' });
    expect((await admin.put('/integrations/slack', {}).expect(400)).body.error.details[0].message).toContain('Slack webhook link');
    await admin.put('/integrations/slack', { webhookUrl: 'https://hooks.slack.com/services/T/B/x' }).expect(204);
  });

  it('approval deadlines: saves whole hours only', async () => {
    const admin = await register();
    expect((await admin.put('/approvals/settings', hours).expect(200)).body).toEqual(hours);
    expect((await admin.get('/approvals/settings')).body).toEqual(hours);
    for (const bad of [{ ...hours, highHours: 1.5 }, { ...hours, highHours: '3' }, { ...hours, escalate: 'yes' }, { criticalHours: 1 }]) await admin.put('/approvals/settings', bad).expect(400);
    expect((await admin.get('/approvals/settings')).body).toEqual(hours);
  });

  it('says so when the database does not answer, and hides everything else', async () => {
    const admin = await register();
    const read = async (error: Error) => {
      const spy = vi.spyOn(Session, 'findOne').mockImplementation(() => { throw error; });
      try { return await admin.get('/team'); } finally { spy.mockRestore(); }
    };
    const gone = await read(Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:27017'), { name: 'MongoServerSelectionError' }));
    expect([gone.status, gone.body.error.message]).toEqual([503, 'The database is not answering. Please try again in a moment.']);
    const other = await read(new Error('secret detail'));
    expect([other.status, other.body.error.message]).toEqual([500, 'Something went wrong. Please try again.']);
    expect(gone.text + other.text).not.toMatch(/10\.0\.0\.5|secret detail/);
  });

  it('activity: filters, pages and exports, only for this workspace', async () => {
    const admin = await register();
    const other = await register('Eve');
    await admin.post('/policies', { ...threshold, name: '=1+1 (.*)' }).expect(201);
    await other.post('/policies', { ...threshold, name: 'Theirs' }).expect(201);
    await admin.put('/approvals/settings', hours).expect(200);
    expect((await admin.get('/activity?type=policy')).body).toMatchObject({ total: 2, counts: { policy: 2 } });
    expect((await admin.get('/activity?type=policy&limit=1&page=2')).body.items[0].target).toBe('=1+1 (.*)');
    expect((await admin.get(`/activity?q=${encodeURIComponent('(.*)')}`)).body.total).toBe(1);
    expect((await admin.get('/activity?type=team')).body.items).toEqual([]);
    await admin.get('/activity?type=nope').expect(400);
    await admin.get('/activity?page=0').expect(400);
    const csv = (await admin.get('/activity/export').expect(200)).text;
    expect(csv).toContain(`"'=1+1 (.*)"`);
    expect(csv).not.toContain('Theirs');
  });
});
