import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { runScan } from '../src/jobs/scanJob.js';
import { ApprovalReminder, Finding, Notification, Pipeline, Repository, Scan } from '../src/models/index.js';
import type { RawFinding } from '../src/scanners/normalize.js';
import * as tools from '../src/scanners/tools.js';
import { remindClosures } from '../src/services/closures.js';
import { testOutbox } from '../src/services/mailer.js';
import { advancePipelines, recordChange, remindPipelines } from '../src/services/pipelines.js';
import { useTestDb } from './db.js';

vi.mock('../src/scanners/tools.js', { spy: true });

const app = createApp({ requestsPerMinute: 10_000 });
const url = (p: string) => `/api/v1${p}`;
const [A, B, C] = ['a', 'b', 'c'].map((c) => c.repeat(40)) as [string, string, string];
const finding = (over: Partial<RawFinding> = {}): RawFinding => ({ scanner: 'semgrep', ruleId: 'rule', title: 'Injection', description: '', severity: 'critical', file: 'a.js', line: 1, identity: 'x', effort: 'Moderate', suggestedFix: 'fix it', steps: [], ...over });
const semgrepFinds = (...findings: RawFinding[]) => vi.mocked(tools.semgrep).mockResolvedValue({ findings, log: '' });

vi.stubGlobal('fetch', async (input: string) => {
  const p = input.replace('https://api.github.com', '');
  const known = [A, B, C].find((c) => p.startsWith('/repos/acme/shop/commits/') && c.startsWith(p.split('/').at(-1)!));
  const body = p === '/repos/acme/shop' ? { id: 7, name: 'shop', owner: { login: 'acme' }, language: null, default_branch: 'main', private: false, size: 1 } : known ? { sha: known, commit: { message: '', author: null } } : null;
  return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 422 });
});

let n = 0;
const client = (token: string, id: string) => {
  const auth = { Authorization: `Bearer ${token}` };
  return { id, get: (p: string) => request(app).get(url(p)).set(auth), post: (p: string, b: object = {}) => request(app).post(url(p)).set(auth).send(b), patch: (p: string, b: object) => request(app).patch(url(p)).set(auth).send(b), put: (p: string, b: object) => request(app).put(url(p)).set(auth).send(b), del: (p: string) => request(app).delete(url(p)).set(auth) };
};
type Client = ReturnType<typeof client>;

async function setup() {
  const { body } = await request(app).post(url('/auth/register')).send({ name: 'Ada', email: `c${++n}@example.com`, password: 'correct horse 1', workspace: 'W' }).expect(201);
  const admin = client(body.accessToken, body.user.id);
  const join = async (name: string, role = 'Developer') => {
    const email = `c${++n}@example.com`;
    await admin.post('/team/invites', { name, email, role }).expect(201);
    const token = /accept-invite#(\S+)/.exec(testOutbox.filter((m) => m.to === email).at(-1)!.text)![1];
    const res = await request(app).post(url('/auth/invite/accept')).send({ token, name, password: 'correct horse 1' }).expect(201);
    return client(res.body.accessToken, res.body.user.id);
  };
  const members = async () => new Map((await admin.get('/team')).body.map((m: { name: string; id: string }) => [m.name, m.id])) as Map<string, string>;
  const reports = async (who: string, to: string | null, status = 204) => { const m = await members(); return admin.put(`/team/${m.get(who)}/manager`, { reportsTo: to && m.get(to) }).expect(status); };
  const repoId = (await admin.post('/repositories', { url: 'https://github.com/acme/shop' }).expect(201)).body.id;
  const repo = (await Repository.findById(repoId).lean())!;
  let at = 0;
  const push = async (commit: string, branch = 'main') => { await recordChange(repo, { trigger: 'push', branch, commit, message: '', author: '', at: new Date(++at * 1000) }); await work(); };
  const pipeline = async (id = 'PL-1') => (await admin.get(`/pipelines/${id}`)).body;
  const first = async (user: Client = admin) => (await user.get('/findings')).body.items[0];
  return { workspace: repo.workspace, repoId, admin, join, reports, members, push, pipeline, first };
}

let toolDir: string;
/** What the worker loop does. */
async function work() {
  await advancePipelines();
  for (const s of await Scan.find({ status: 'queued' }).lean()) await runScan(s._id as Types.ObjectId, toolDir, new AbortController().signal);
  await advancePipelines();
}
const HOUR = 60 * 60_000;
const after = (hours: number) => new Date(Date.now() + hours * HOUR + 1000);
const evidence = { description: 'Uses a prepared statement now', commit: B.slice(0, 7), details: 'See the unit test' };
const decide = (user: Client, f: { id: string; remediation: { closure: { submittedAt: string } } }, approve: boolean, comment = '') => user.post(`/findings/${f.id}/closure/decision`, { approve, comment, submittedAt: f.remediation.closure.submittedAt });


/** Titles of the approval messages this person received, oldest first. */
const inbox = async (workspace: Types.ObjectId, user: Client) =>
  (await Notification.find({ workspace, user: user.id, title: /^Approval|needs your approval/ }).sort({ _id: 1 }).lean()).map((x) => x.title);
const settings = { criticalHours: 24, highHours: 48, otherHours: 72, pipelineHours: 24, reminderHours: 12, escalationHours: 24, escalate: true };
const [NEW, REMINDER, OVERDUE, ESCALATED] = ['A vulnerability fix needs your approval', 'Approval still pending', 'Approval overdue', 'Approval escalated to you'];

describe('approval reminders and escalation', () => {
  useTestDb();
  beforeEach(async () => {
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockReset().mockImplementation(async (_w, _o, _n, _b, commit) => commit ?? A);
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig', 'trivyImage'] as const) vi.mocked(tools[t]).mockReset().mockResolvedValue({ findings: [], log: '' });
  });

  /** Dev → Lead → Head (N+2) → Chief (N+3), with an admin outside the line. The fix is verified. */
  async function waitingFix() {
    const s = await setup();
    const [dev, lead, head, chief] = [await s.join('Dev'), await s.join('Lead'), await s.join('Head'), await s.join('Chief')];
    await s.reports('Dev', 'Lead'); await s.reports('Lead', 'Head'); await s.reports('Head', 'Chief');
    semgrepFinds(finding());
    await s.push(A);
    semgrepFinds();
    await s.push(B);
    const f = (await dev.post(`/findings/${(await s.first(dev)).id}/closure`, evidence).expect(201)).body;
    return { ...s, dev, lead, head, chief, f, titles: (u: Client) => inbox(s.workspace, u) };
  }

  it('reminds, reports overdue, escalates level by level and keeps the history', async () => {
    const { admin, dev, lead, head, chief, f, titles, first } = await waitingFix();
    expect(f.review).toMatchObject({ level: 'N+2', asked: ['Head'], approvers: ['Head', 'Chief'], deadline: { overdue: false, escalated: false } });
    const hours = (Date.parse(f.review.deadline.dueAt) - Date.now()) / HOUR;
    expect(hours).toBeGreaterThan(23.9); expect(hours).toBeLessThanOrEqual(24);

    await remindClosures(after(1));
    expect(await titles(head)).toEqual([NEW]);
    await remindClosures(after(12));
    await remindClosures(after(12)); // not twice
    expect(await titles(head)).toEqual([NEW, REMINDER]);
    expect(await titles(chief)).toEqual([]);

    await remindClosures(after(25));
    expect(await titles(head)).toEqual([NEW, REMINDER, OVERDUE]);
    expect(await titles(dev)).toEqual([OVERDUE]);
    await decide(admin, f, true).expect(403); // outside the line, and not reached yet
    await remindClosures(after(25));
    expect(await titles(chief)).toEqual([ESCALATED]);
    expect((await first(chief)).review).toMatchObject({ level: 'N+3', asked: ['Head', 'Chief'], canReview: true, deadline: { escalated: true } });

    await remindClosures(after(38)); // the next level is not due yet, so everyone asked so far is reminded
    expect((await titles(chief)).at(-1)).toBe(OVERDUE);
    expect(await titles(admin)).toEqual([]);
    await remindClosures(after(50));
    expect(await titles(admin)).toEqual([ESCALATED]);
    expect((await first(admin)).review).toMatchObject({ level: 'Admin', asked: ['Head', 'Chief', 'Ada'], canReview: true });
    await remindClosures(after(80)); // the top: only reminders from here
    const now = await first(admin);
    expect(now.reminders.map((r: { kind: string; level: string; recipients: string[] }) => `${r.kind} ${r.level} ${[...r.recipients].sort().join('+')}`).reverse()).toEqual([
      'reminder N+2 Head', 'overdue N+2 Dev+Head', 'escalated N+3 Chief', 'overdue N+3 Chief+Head', 'escalated Admin Ada', 'overdue Admin Ada+Chief+Head',
    ]);
    expect(testOutbox.filter((m) => m.subject === 'RepoKavach: Approval escalated to you').at(-1)!.text).toContain(`/remediation?finding=${f.id}`);
    expect((await admin.get('/activity')).body.items.some((x: { action: string }) => x.action.startsWith('escalated to Admin'))).toBe(true);

    // Being escalated never helps the submitter or the direct manager.
    for (const user of [dev, lead]) await decide(user, f, true).expect(403);
    await decide(admin, f, true).expect(200);
    await remindClosures(after(500));
    const closed = await first(admin);
    expect(closed.review).toBeNull();
    expect(closed.reminders).toHaveLength(6); // kept, and nothing new
  });

  it('sends one message after downtime, and only once with two servers', async () => {
    const { head, chief, titles } = await waitingFix();
    await Promise.all([remindClosures(after(200)), remindClosures(after(200))]);
    expect(await titles(head)).toEqual([NEW, OVERDUE]);
    await Promise.all([remindClosures(after(200)), remindClosures(after(200))]);
    expect(await titles(chief)).toEqual([ESCALATED]);
  });

  it('starts a new clock for new evidence and for requests from before deadlines existed', async () => {
    const { dev, head, f, first, titles } = await waitingFix();
    await remindClosures(after(25)); await remindClosures(after(25));
    await decide(head, f, false, 'Add a test').expect(200);
    const again = (await dev.post(`/findings/${f.id}/closure`, evidence).expect(201)).body;
    expect(again.review).toMatchObject({ level: 'N+2', asked: ['Head'], deadline: { escalated: false } });
    expect(again.reminders).toHaveLength(2);
    await Finding.updateOne({ _id: f.id }, { $unset: { 'remediation.closure.deadline': 1 } });
    const before = (await titles(head)).length;
    await remindClosures();
    expect((await first(head)).review.deadline).toMatchObject({ overdue: false });
    expect(await titles(head)).toHaveLength(before);
  });

  it('uses the settings of the workspace, which only admins change', async () => {
    const { admin, dev, head, chief, titles, first } = await waitingFix();
    expect((await dev.get('/approvals/settings').expect(200)).body).toEqual(settings);
    await dev.put('/approvals/settings', settings).expect(403);
    await admin.put('/approvals/settings', { ...settings, criticalHours: 0 }).expect(400);
    await admin.put('/approvals/settings', { ...settings, criticalHours: 721 }).expect(400);
    const changed = { ...settings, criticalHours: 2, reminderHours: 1, escalate: false };
    expect((await admin.put('/approvals/settings', changed).expect(200)).body).toEqual(changed);
    const other = await setup();
    expect((await other.admin.get('/approvals/settings')).body).toEqual(settings);

    await remindClosures(after(1)); // the reminder interval applies at once
    expect(await titles(head)).toEqual([NEW, REMINDER]);
    await remindClosures(after(25)); await remindClosures(after(100));
    expect((await titles(chief))).toEqual([]); // escalation is off
    const f = await first(dev);
    await dev.patch(`/findings/${f.id}`, { remediation: 'unresolved' }).expect(200);
    const again = (await dev.post(`/findings/${f.id}/closure`, evidence).expect(201)).body;
    expect((Date.parse(again.review.deadline.dueAt) - Date.now()) / HOUR).toBeLessThanOrEqual(2);
  });

  it('respects the email preference and does not write to people who left', async () => {
    const { admin, dev, members, titles, workspace, f } = await waitingFix();
    await admin.patch('/me/preferences', { notify: { approvals: false } }).expect(200);
    await admin.del(`/team/${(await members()).get('Dev')}`).expect(204);
    const email = (await admin.get('/me')).body.email;
    const reminders = () => testOutbox.filter((m) => m.to === email && m.subject.includes('Approval'));
    await remindClosures(after(25));
    expect(await titles(admin)).toEqual([OVERDUE]); // without the submitter there is no reporting line
    expect(await titles(dev)).toEqual([]);
    expect(reminders()).toEqual([]);
    await admin.patch('/me/preferences', { notify: { approvals: true } }).expect(200);
    await remindClosures(after(40));
    expect(reminders()).toHaveLength(1);
    expect((await ApprovalReminder.findOne({ workspace, finding: f.id }).sort({ _id: 1 }).lean())!.recipients).toEqual(['Ada']);
  });

  it('filters and counts pending, overdue and escalated approvals per workspace', async () => {
    const { admin, f } = await waitingFix();
    const other = await setup();
    const list = async (state: string, user = admin) => (await user.get(`/findings?remediation=any&approval=${state}`).expect(200)).body;
    expect(await list('pending')).toMatchObject({ total: 1, approvalCounts: { pending: 1, overdue: 0, escalated: 0 } });
    expect((await list('overdue')).total).toBe(0);
    await Finding.updateOne({ _id: f.id }, { $set: { 'remediation.closure.deadline.dueAt': new Date(Date.now() - HOUR) } });
    await remindClosures(); await remindClosures();
    for (const state of ['overdue', 'escalated']) expect(await list(state)).toMatchObject({ total: 1, approvalCounts: { pending: 1, overdue: 1, escalated: 1 } });
    expect(await list('pending', other.admin)).toMatchObject({ total: 0, approvalCounts: { pending: 0, overdue: 0, escalated: 0 } });
    await admin.get('/findings?approval=late').expect(400);
  });

  it('reminds admins about pipelines and escalates to the most senior one', async () => {
    const { admin, join, reports, push, pipeline, workspace, repoId } = await setup();
    const second = await join('Second', 'Admin');
    await reports('Second', 'Ada');
    await push(A);
    expect(await pipeline()).toMatchObject({ status: 'approval', deadline: { overdue: false, escalated: false }, reminders: [] });
    await Pipeline.updateOne({ number: 1, workspace }, { $set: { 'deadline.dueAt': new Date(Date.now() - HOUR) } });
    await remindPipelines(); await remindPipelines(); await remindPipelines();
    expect(await inbox(workspace, second)).toEqual([OVERDUE]);
    expect(await inbox(workspace, admin)).toEqual([OVERDUE, ESCALATED]);
    const p = await pipeline();
    expect(p).toMatchObject({ deadline: { overdue: true, escalated: true }, reminders: [{ kind: 'escalated', level: 'Senior admin', recipients: ['Ada'] }, { kind: 'overdue' }] });
    expect(p.events.at(-1).message).toContain('escalated');
    expect((await admin.get('/pipelines?approval=escalated')).body.total).toBe(1);

    // A new commit needs a new approval, so its time starts again.
    await push(B);
    expect(await pipeline()).toMatchObject({ status: 'approval', deadline: { overdue: false, escalated: false } });
    await admin.post('/pipelines/PL-1/approve', { commit: B }).expect(200);
    await remindPipelines(after(500));
    expect((await pipeline()).deadline).toBeNull();
    expect((await pipeline()).reminders).toHaveLength(2);
    await admin.del(`/repositories/${repoId}`).expect(204);
    expect(await ApprovalReminder.countDocuments({ workspace })).toBe(0);
  });

  it('does not claim an escalation when nobody is higher', async () => {
    const { admin, push, pipeline, workspace } = await setup();
    await push(A);
    await remindPipelines(after(25)); await remindPipelines(after(30));
    expect(await inbox(workspace, admin)).toEqual([OVERDUE]);
    expect((await pipeline()).deadline.escalated).toBe(false);
  });
});
