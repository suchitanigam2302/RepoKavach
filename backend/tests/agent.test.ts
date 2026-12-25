import { mkdtemp } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { runScan } from '../src/jobs/scanJob.js';
import { AgentAction, AgentConversation, Finding, Repository, Scan } from '../src/models/index.js';
import type { RawFinding } from '../src/scanners/normalize.js';
import * as tools from '../src/scanners/tools.js';
import { agentTools } from '../src/services/agentTools.js';
import { testOutbox } from '../src/services/mailer.js';
import { advancePipelines } from '../src/services/pipelines.js';
import { useTestDb } from './db.js';
import { runJobs } from './jobs.js';

vi.mock('../src/scanners/tools.js', { spy: true });

const A = 'a'.repeat(40);
const finding = (over: Partial<RawFinding> = {}): RawFinding => ({ scanner: 'semgrep', ruleId: 'rule', title: 'Injection', description: 'Bad query', severity: 'critical', file: 'a.js', line: 1, identity: 'x', effort: 'Moderate', suggestedFix: 'Use parameters', steps: [], ...over });

/* Only Gemini and GitHub are replaced. The agent's calls to the API go over real HTTP to the running app. */
type Step = { type: string } & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface GeminiRequest { model: string; store: boolean; system_instruction: string; input: Step[]; tools: { type: string; name: string; description: string; parameters: { type: string; properties?: object } }[] }
let script: ((r: GeminiRequest) => Step[] | Response)[] = [];
let sent: GeminiRequest[] = [];
const realFetch = globalThis.fetch;
let calls = 0;
const use = (name: string, args: object = {}): Step => ({ type: 'function_call', id: `call_${++calls}`, name, arguments: args });
const say = (text: string): Step => ({ type: 'model_output', content: [{ type: 'text', text }] });
const thought = (): Step => ({ type: 'thought', signature: `sig-${++calls}` });
const failure = (status: number, code: string) => new Response(JSON.stringify({ error: { code, message: 'internal text of the provider' } }), { status });

/** Refuses what the documentation of the Interactions API forbids. */
function checkHistory(input: Step[]) {
  const open = new Map<string, string>();
  for (const s of input) {
    expect(['user_input', 'thought', 'model_output', 'function_call', 'function_result']).toContain(s.type);
    if (s.type === 'function_call') open.set(s.id, s.name);
    if (s.type === 'function_result') { expect(open.get(s.call_id)).toBe(s.name); open.delete(s.call_id); expect(s.result[0].type).toBe('text'); JSON.parse(s.result[0].text); }
    if (s.type === 'user_input') expect(open.size).toBe(0);
  }
  expect(open.size).toBe(0);
}
vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
  if (input.startsWith('http://127.0.0.1:')) return realFetch(input, init);
  if (input.startsWith('https://generativelanguage.googleapis.com/v1beta/interactions')) {
    expect(init.headers).toMatchObject({ 'x-goog-api-key': 'test-key' });
    const body = JSON.parse(String(init.body)) as GeminiRequest;
    checkHistory(body.input);
    sent.push(body);
    const next = script.shift();
    if (!next) throw new Error('The model was asked more often than expected');
    const answer = next(body);
    if (answer instanceof Response) return answer;
    return new Response(JSON.stringify({ id: 'i', status: answer.some((s) => s.type === 'function_call') ? 'requires_action' : 'completed', steps: answer }), { status: 200 });
  }
  const p = input.replace('https://api.github.com', '');
  const commit = { sha: A, commit: { message: 'first', author: { name: 'Ann', date: '' } } };
  const body = p === '/repos/acme/shop' ? { id: 7, name: 'shop', owner: { login: 'acme' }, language: 'Python', default_branch: 'main', private: false, size: 1 } : p === '/repos/acme/shop/branches/main' ? { commit } : null;
  return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 });
});

let server: Server, root: string, toolDir: string, n = 0;
beforeAll(async () => {
  server = createApp({ requestsPerMinute: 100_000 }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); server.closeAllConnections(); });
const client = (token: string, id: string) => {
  const auth = { Authorization: `Bearer ${token}` };
  const url = (p: string) => `/api/v1${p}`;
  const c = { id, get: (p: string) => request(root).get(url(p)).set(auth), post: (p: string, b: object = {}) => request(root).post(url(p)).set(auth).send(b), put: (p: string, b: object) => request(root).put(url(p)).set(auth).send(b), patch: (p: string, b: object) => request(root).patch(url(p)).set(auth).send(b), del: (p: string) => request(root).delete(url(p)).set(auth) };
  const settled = async (conversation: string) => {
    for (let i = 0; i < 400; i++) { const { body } = await c.get(`/agent/conversations/${conversation}`).expect(200); if (!body.busy) return body; await new Promise((r) => setTimeout(r, 15)); }
    throw new Error('The agent did not finish');
  };
  return {
    ...c, settled,
    ask: async (message: string, conversation?: string) => settled((await c.post(`/agent/conversations${conversation ? `/${conversation}/messages` : ''}`, { message }).expect(202)).body.id),
    decide: async (action: { id: string; conversationId: string }, approve: boolean) => { await c.post(`/agent/actions/${action.id}/decision`, { approve }).expect(202); return settled(action.conversationId); },
  };
};
type Client = ReturnType<typeof client>;
interface Entry { kind: string; text?: string; action?: { id: string; conversationId: string; tool: string; status: string; error: string | null; summary: string; link: string | null; sensitive: boolean } }
const actionsOf = (c: { entries: Entry[] }) => c.entries.flatMap((e) => (e.action ? [e.action] : []));
const lastText = (c: { entries: Entry[] }) => c.entries.at(-1)!.text;
const resultOf = (r: GeminiRequest, back = 1) => JSON.parse(r.input.filter((s) => s.type === 'function_result').at(-back)!.result[0].text);

async function setup() {
  const post = (p: string, b: object) => request(root).post(`/api/v1${p}`).send(b);
  const { body } = await post('/auth/register', { name: 'Ada', email: `g${++n}@example.com`, password: 'correct horse 1', workspace: 'W' }).expect(201);
  const admin = client(body.accessToken, body.user.id);
  const join = async (name: string, role: string) => {
    const email = `g${++n}@example.com`;
    await admin.post('/team/invites', { name, email, role }).expect(201);
    const token = /accept-invite#(\S+)/.exec(testOutbox.filter((m) => m.to === email).at(-1)!.text)![1];
    const res = await post('/auth/invite/accept', { token, name, password: 'correct horse 1' }).expect(201);
    return client(res.body.accessToken, res.body.user.id);
  };
  const repo = (await admin.post('/repositories', { url: 'https://github.com/acme/shop' }).expect(201)).body.id as string;
  const member = async (name: string) => (await admin.get('/team')).body.find((m: { name: string }) => m.name === name).id as string;
  return { admin, join, repo, member };
}
/** What the worker loop does. */
async function work() {
  await advancePipelines();
  for (const s of await Scan.find({ status: 'queued' }).lean()) await runScan(s._id as Types.ObjectId, toolDir, new AbortController().signal);
  await advancePipelines();
}
/** One request, one tool, one answer. Returns the action and what the model was told. */
async function runTool(user: Client, name: string, args: object = {}) {
  script = [() => [use(name, args)], () => [say('ok')]];
  let c = await user.ask(`please ${name}`);
  let action = actionsOf(c)[0]!;
  const { summary } = action;
  if (action.status === 'awaiting') { c = await user.decide(action, true); action = actionsOf(c)[0]!; }
  expect(c.error).toBeNull();
  return { action, summary, result: resultOf(sent.at(-1)!), conversation: c };
}

describe('AI DevSecOps agent', () => {
  useTestDb();
  beforeEach(async () => {
    env.GEMINI_API_KEY = 'test-key';
    script = []; sent = [];
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockReset().mockImplementation(async (_w, _o, _n, _b, commit) => commit ?? A);
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig', 'trivyImage'] as const) vi.mocked(tools[t]).mockReset().mockResolvedValue({ findings: [], log: '' });
  });

  it('runs every tool against the real API', async () => {
    const { admin, join, repo, member } = await setup();
    const dev = await join('Dev', 'Developer');
    const used = new Set<string>();
    const tool = async (name: string, args: object = {}) => { used.add(name); const r = await runTool(admin, name, args); expect(r.action, r.action.error ?? '').toMatchObject({ tool: name, status: 'done' }); return r; };

    expect((await tool('list_repositories')).result).toEqual([expect.objectContaining({ id: repo, name: 'acme/shop', defaultBranch: 'main', scanStatus: 'unscanned' })]);
    const team = await tool('list_team_members');
    expect(team.result).toContainEqual({ id: await member('Dev'), name: 'Dev', role: 'Developer', isUser: false });
    expect(JSON.stringify(sent)).not.toContain('@example.com'); // no addresses leave the server

    // A scan really gets queued, and the worker really runs it.
    vi.mocked(tools.semgrep).mockResolvedValue({ findings: [finding()], log: '' });
    const scan = await tool('start_scan', { repository: repo, checks: ['sast'] });
    expect(scan).toMatchObject({ result: { id: 'SCN-1', status: 'queued', checks: ['sast'] }, action: { link: '/scans/SCN-1', sensitive: false } });
    await work();
    expect((await tool('get_scan', { scan: 'SCN-1' })).result).toMatchObject({ status: 'failed', findingCount: 1, failedPolicies: [expect.objectContaining({ blocksRelease: true })], topFindings: [{ title: 'Injection' }] });
    expect((await tool('list_scans', { status: 'failed' })).result.total).toBe(1);
    await tool('start_scan', { repository: repo });
    const cancel = await tool('cancel_scan', { scan: 'SCN-2' });
    expect(cancel.summary).toBe('Cancel SCN-2 of acme/shop@main. It is queued.');
    expect((await admin.get('/scans/SCN-2')).body.status).toBe('cancelled');

    const found = (await tool('list_vulnerabilities', { severity: 'critical', assignment: 'nobody' })).result.vulnerabilities[0];
    expect((await tool('get_vulnerability', { vulnerability: found.id })).result).toMatchObject({ suggestedFix: 'Use parameters', needsApprovalToClose: true });

    const assigned = await tool('assign_vulnerability', { vulnerability: found.id, member: await member('Dev') });
    expect(assigned.summary).toBe('Assign “Injection” (critical, shop, a.js:1) to Dev.');
    expect((await dev.get('/findings?assigned=me')).body.items[0].remediation.task).toMatchObject({ assignee: 'Dev', assignedBy: 'Ada', note: '' });
    expect((await dev.get('/notifications')).body[0]).toMatchObject({ title: 'A vulnerability was assigned to you', link: `/remediation?finding=${found.id}` });
    const task = await tool('create_remediation_task', { vulnerability: found.id, member: await member('Dev'), instructions: 'Use a prepared statement', dueOn: '2099-01-31' });
    expect(task.summary).toContain('by 2099-01-31. This replaces the task of Dev.\nInstructions: Use a prepared statement');
    expect((await dev.get('/findings?assigned=me')).body.items[0].remediation).toMatchObject({ status: 'unresolved', task: { note: 'Use a prepared statement', dueOn: '2099-01-31' } });
    await tool('assign_vulnerability', { vulnerability: found.id, member: await member('Ada') });
    expect((await admin.get('/findings?assigned=me')).body.items[0].remediation.task).toMatchObject({ note: 'Use a prepared statement', dueOn: '2099-01-31' });

    expect((await tool('start_pipeline', { repository: repo })).action.link).toBe('/pipeline?run=PL-1');
    await work();
    const analysis = (await tool('analyze_pipeline_failure')).result;
    expect(analysis).toMatchObject({ id: 'PL-1', blockedStage: 'fixing', reason: expect.stringContaining('1 still in the code'), criticalAndHigh: [{ title: 'Injection', suggestedFix: 'Use parameters' }] });
    expect((await tool('list_pipelines', { status: 'blocked' })).result.total).toBe(1);
    await tool('rescan_pipeline', { pipeline: 'PL-1' });
    expect((await admin.get('/pipelines/PL-1')).body.status).toBe('scanning');

    const report = (await tool('generate_report', { format: 'CSV', repository: repo })).result;
    await runJobs(toolDir);
    expect((await admin.get(`/reports/${report.id}/download`).expect(200)).text).toContain('Injection');
    expect((await tool('list_reports')).result[0].id).toBe(report.id);
    expect((await tool('get_security_overview')).result.findings.open).toBe(1);

    expect([...used].sort()).toEqual(Object.keys(agentTools).sort()); // none was forgotten
    expect((await admin.get('/activity')).body.items.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['started a security scan on', 'cancelled scan', 'assigned to Dev', 'started pipeline', 'scanned again', 'generated report']));
  }, 30_000);

  it('describes the tools the way Gemini expects', async () => {
    const { admin } = await setup();
    script = [() => [thought(), say('Hello')]];
    const c = await admin.ask('hi');
    expect(lastText(c)).toBe('Hello');
    expect(sent[0]).toMatchObject({ model: 'gemini-helium', store: false, input: [{ type: 'user_input', content: [{ type: 'text', text: 'hi' }] }] });
    for (const t of sent[0]!.tools) { expect(t).toMatchObject({ type: 'function', parameters: { type: 'object' } }); expect(JSON.stringify(t.parameters)).not.toMatch(/\$schema|additionalProperties|pattern/); }
    expect(sent[0]!.tools.find((t) => t.name === 'start_scan')!.parameters).toMatchObject({ required: ['repository'], properties: { checks: { type: 'array', items: { type: 'string', enum: ['sast', 'sca', 'secrets', 'iac', 'image'] } } } });
  });

  it('chains tools, returns thoughts unchanged and keeps the history', async () => {
    const { admin, repo } = await setup();
    const first = { ...thought(), extra: { nested: [1] } };
    script = [() => [first, use('list_repositories')], (r) => [use('start_scan', { repository: resultOf(r)[0].id })], () => [say('Started.')], () => [say('Yes.')]];
    const c = await admin.ask('scan my shop');
    expect(actionsOf(c).map((a) => a.status)).toEqual(['done', 'done']);
    expect(sent[2]!.input[1]).toEqual(first);
    expect(JSON.stringify(c)).not.toContain('signature');
    await admin.ask('did it start?', c.id);
    expect(sent[3]!.input).toHaveLength(8);
    expect((await admin.get('/agent/conversations')).body).toEqual([expect.objectContaining({ id: c.id, title: 'scan my shop' })]);
    expect(await Scan.countDocuments({ repository: repo })).toBe(1);
  });

  it('does nothing sensitive before the user agrees', async () => {
    const { admin, repo } = await setup();
    script = [() => [use('start_scan', { repository: repo })], () => [say('ok')], () => [use('cancel_scan', { scan: 'SCN-1' })], () => [say('Not cancelled.')], () => [use('cancel_scan', { scan: 'SCN-1' })], () => [say('Fine.')], () => [use('cancel_scan', { scan: 'SCN-1' })], () => [say('Cancelled.')]];
    let c = await admin.ask('scan');
    const status = async () => (await admin.get('/scans/SCN-1')).body.status;
    c = await admin.ask('cancel it', c.id);
    let action = actionsOf(c).at(-1)!;
    expect(action).toMatchObject({ status: 'awaiting', sensitive: true });
    expect(await status()).toBe('queued');
    expect(sent).toHaveLength(3); // the model waits too

    c = await admin.decide(action, false);
    expect(actionsOf(c).at(-1)!.status).toBe('declined');
    expect(resultOf(sent.at(-1)!).error).toContain('declined');
    await admin.post(`/agent/actions/${action.id}/decision`, { approve: true }).expect(409);

    // Going on without an answer is not permission.
    c = await admin.ask('cancel it now', c.id);
    action = actionsOf(c).at(-1)!;
    c = await admin.ask('never mind', c.id);
    expect(actionsOf(c).at(-1)!.status).toBe('declined');
    await admin.post(`/agent/actions/${action.id}/decision`, { approve: true }).expect(409);
    expect(await status()).toBe('queued');

    c = await admin.ask('yes, cancel', c.id);
    action = actionsOf(c).at(-1)!;
    const both = await Promise.all([1, 2].map(() => admin.post(`/agent/actions/${action.id}/decision`, { approve: true })));
    expect(both.map((r) => r.status).sort()).toEqual([202, 409]);
    await admin.settled(c.id);
    expect(await status()).toBe('cancelled');
  });

  it('waits until every parallel action is decided', async () => {
    const { admin, join, repo, member } = await setup();
    await join('Dev', 'Developer');
    vi.mocked(tools.semgrep).mockResolvedValue({ findings: [finding(), finding({ title: 'XSS', identity: 'y' })], log: '' });
    await runTool(admin, 'start_scan', { repository: repo });
    await work();
    const ids = (await admin.get('/findings')).body.items.map((f: { id: string }) => f.id) as string[];
    const dev = await member('Dev');
    script = [() => ids.map((vulnerability) => use('assign_vulnerability', { vulnerability, member: dev })), (r) => { expect(resultOf(r, 2).assignedTo).toBe('Dev'); expect(resultOf(r).error).toContain('declined'); return [say('One of two.')]; }];
    let c = await admin.ask('assign both to Dev');
    expect(actionsOf(c).map((a) => a.status)).toEqual(['awaiting', 'awaiting']);
    c = await admin.decide(actionsOf(c)[0]!, true);
    expect(actionsOf(c).map((a) => a.status)).toEqual(['done', 'awaiting']);
    c = await admin.decide(actionsOf(c)[1]!, false);
    expect(lastText(c)).toBe('One of two.');
    expect(await Finding.countDocuments({ 'remediation.task.assigneeName': 'Dev' })).toBeGreaterThanOrEqual(1);
  });

  it('enforces roles, also when the role changes before the authorization', async () => {
    const { admin, join, repo, member } = await setup();
    const viewer = await join('Vic', 'Viewer');
    script = [(r) => { expect(r.tools.map((t) => t.name)).not.toContain('start_scan'); return [use('start_scan', { repository: repo })]; }, () => [say('You may not.')]];
    let c = await viewer.ask('scan');
    expect(actionsOf(c)[0]).toMatchObject({ status: 'failed', error: 'Your role (Viewer) does not allow this.' });
    expect(await Scan.countDocuments({ repository: repo })).toBe(0);

    const dev = await join('Dev', 'Developer');
    script = [() => [use('start_pipeline', { repository: repo })], () => [say('Refused.')]];
    c = await dev.ask('run the pipeline');
    expect(actionsOf(c)[0]!.status).toBe('awaiting');
    await admin.patch(`/team/${await member('Dev')}`, { role: 'Viewer' }).expect(204);
    c = await dev.decide(actionsOf(c)[0]!, true);
    expect(actionsOf(c)[0]).toMatchObject({ status: 'failed', error: 'You do not have permission to do that.' });
    expect((await admin.get('/pipelines')).body.total).toBe(0);
  });

  it('offers no way to approve, release or ignore, and reports workflow rules', async () => {
    const { admin, repo } = await setup();
    script = [() => ['approve_pipeline', 'release_pipeline', 'ignore_vulnerability', 'constructor'].map((t) => use(t)), () => [say('I cannot.')]];
    expect(actionsOf(await admin.ask('approve all')).map((a) => a.error)).toEqual(Array(4).fill('This tool does not exist.'));
    await runTool(admin, 'start_pipeline', { repository: repo });
    await work();
    expect((await runTool(admin, 'rescan_pipeline', { pipeline: 'PL-1' })).action).toMatchObject({ status: 'failed', error: expect.stringContaining('not at that stage') });
    await runTool(admin, 'start_scan', { repository: repo });
    expect((await runTool(admin, 'start_scan', { repository: repo })).result.error).toBe('A scan of this repository is already in progress.');
  });

  it('checks the input of the model', async () => {
    const { admin, repo } = await setup();
    for (const [name, args, error] of [
      ['get_scan', { scan: '../team' }, 'scan: Invalid scan id'], ['start_scan', {}, 'repository'], ['start_scan', { repository: repo, checks: ['all'] }, 'checks'], ['get_scan', { scan: 'SCN-99' }, 'Scan not found.'],
      ['assign_vulnerability', { vulnerability: 'f'.repeat(24), member: 'f'.repeat(24) }, 'not found'],
    ] as const) expect((await runTool(admin, name, args)).action, name).toMatchObject({ status: 'failed', error: expect.stringContaining(error) });
  });

  it('keeps conversations private and workspaces apart', async () => {
    const { admin, join, repo } = await setup();
    const dev = await join('Dev', 'Developer');
    const other = await setup();
    script = [() => [use('start_pipeline', { repository: repo })]];
    const c = await admin.ask('run it');
    const action = actionsOf(c)[0]!;
    for (const user of [dev, other.admin]) {
      await user.get(`/agent/conversations/${c.id}`).expect(404);
      await user.post(`/agent/conversations/${c.id}/messages`, { message: 'hi' }).expect(404);
      await user.post(`/agent/actions/${action.id}/decision`, { approve: true }).expect(404);
      await user.del(`/agent/conversations/${c.id}`).expect(404);
      expect((await user.get('/agent/actions')).body.total).toBe(0);
    }
    expect((await runTool(other.admin, 'start_scan', { repository: repo })).action.error).toBe('Repository not found.');
    await runTool(dev, 'list_repositories');
    expect((await dev.get('/agent/actions')).body.total).toBe(1);
    expect((await admin.get('/agent/actions')).body.items.map((a: { user: string }) => a.user)).toEqual(['Dev', 'Ada']); // admins see the log of everyone
    await admin.del(`/agent/conversations/${c.id}`).expect(204);
    expect(await AgentAction.findById(action.id).lean()).toMatchObject({ status: 'declined' }); // the log is kept
  });

  it('explains problems with Gemini, and can continue', async () => {
    const { admin } = await setup();
    for (const [status, code, text] of [[401, 'authentication', 'GEMINI_API_KEY'], [404, 'model_not_found', 'GEMINI_MODEL'], [429, 'quota_exceeded', 'used up'], [429, 'rate_limit_exceeded', 'too many requests'], [400, 'invalid_request', 'could not process']] as const) {
      script = [() => failure(status, code)];
      const { error } = await admin.ask('hi');
      expect(error).toContain(text);
      expect(error).not.toContain('internal text');
    }
    script = [() => failure(503, 'x'), () => failure(500, 'x'), () => [say('Back again.')]];
    expect(lastText(await admin.ask('hi'))).toBe('Back again.');
    script = [() => new Response('<html>', { status: 200 })];
    let c = await admin.ask('hi');
    expect(c.error).toContain('could not be read');
    script = [() => [say('Now it works.')]];
    await admin.post(`/agent/conversations/${c.id}/retry`).expect(202);
    c = await admin.settled(c.id);
    expect(c).toMatchObject({ error: null });
    expect(lastText(c)).toBe('Now it works.');
    await admin.post(`/agent/conversations/${c.id}/retry`).expect(409);
  });

  it('stops endless loops and never repeats an interrupted action', async () => {
    const { admin, repo } = await setup();
    script = Array.from({ length: 11 }, () => () => [use('list_reports')]);
    const c = await admin.ask('loop');
    expect(c.error).toContain('Stopped after 10 steps');
    script = [() => [use('start_pipeline', { repository: repo })], (r) => { expect(resultOf(r).error).toContain('stopped while this was running'); return [say('Please check.')]; }];
    const d = await admin.ask('run');
    await AgentAction.updateOne({ _id: actionsOf(d)[0]!.id }, { status: 'running' }); // the server died here
    await AgentConversation.updateOne({ _id: d.id }, { run: 'dead', lockedUntil: new Date(Date.now() - 1) });
    expect(lastText(await admin.ask('and?', d.id))).toBe('Please check.');
    expect((await admin.get('/pipelines')).body.total).toBe(0);
  });

  it('is off without a key', async () => {
    const { admin } = await setup();
    env.GEMINI_API_KEY = '';
    expect((await admin.get('/agent')).body.enabled).toBe(false);
    expect((await admin.post('/agent/conversations', { message: 'hi' }).expect(503)).body.error.message).toContain('GEMINI_API_KEY');
    expect((await request(root).get('/api/v1/agent')).status).toBe(401);
  });
});

describe('remediation tasks', () => {
  useTestDb();
  it('are checked like every other change', async () => {
    const { admin, join, member } = await setup();
    const [dev, viewer] = [await join('Dev', 'Developer'), await join('Vic', 'Viewer')];
    const other = await setup();
    const repository = (await Repository.findOne({ _id: (await admin.get('/repositories')).body[0].id }).lean())!;
    const f = await Finding.create({ workspace: repository.workspace, repository: repository._id, fingerprint: 'x', scanner: 'semgrep', ruleId: 'r', title: 'T', severity: 'high', file: 'a', branch: 'main', firstScan: repository._id, lastScan: repository._id });
    const put = (user: { put: Client['put'] }, body: object) => user.put(`/findings/${f.id}/task`, body);
    const devId = await member('Dev');
    await put(viewer, { member: devId }).expect(403);
    await put(other.admin, { member: devId }).expect(404);
    await put(admin, { member: await other.member('Ada') }).expect(404);
    await put(admin, { member: await member('Vic') }).expect(409);
    await put(admin, { member: devId, dueOn: '2020-01-01' }).expect(400);
    await put(admin, { member: devId, note: 'Fix it' }).expect(200);
    await put(dev, { member: null }).expect(200);
    expect((await admin.get('/findings?assigned=nobody')).body.total).toBe(1);
    await put(admin, { member: devId }).expect(200);
    await admin.del(`/team/${devId}`).expect(204);
    expect((await Finding.findById(f.id).lean())!.remediation!.task).toBeNull();
    await Finding.updateOne({ _id: f.id }, { 'remediation.status': 'approved' });
    await put(admin, { member: await member('Ada') }).expect(409);
  });
});
