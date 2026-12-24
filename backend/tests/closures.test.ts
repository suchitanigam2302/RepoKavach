import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { runScan } from '../src/jobs/scanJob.js';
import { Finding, Repository, Scan } from '../src/models/index.js';
import type { RawFinding } from '../src/scanners/normalize.js';
import * as tools from '../src/scanners/tools.js';
import { testOutbox } from '../src/services/mailer.js';
import { advancePipelines, recordChange } from '../src/services/pipelines.js';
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
  return { admin, join, reports, members, push, pipeline, first };
}

let toolDir: string;
/** What the worker loop does. */
async function work() {
  await advancePipelines();
  for (const s of await Scan.find({ status: 'queued' }).lean()) await runScan(s._id as Types.ObjectId, toolDir, new AbortController().signal);
  await advancePipelines();
}
const evidence = { description: 'Uses a prepared statement now', commit: B.slice(0, 7), details: 'See the unit test' };
const decide = (user: Client, f: { id: string; remediation: { closure: { submittedAt: string } } }, approve: boolean, comment = '') => user.post(`/findings/${f.id}/closure/decision`, { approve, comment, submittedAt: f.remediation.closure.submittedAt });

describe('vulnerability closure and N+2 approval', () => {
  useTestDb();
  beforeEach(async () => {
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockReset().mockImplementation(async (_w, _o, _n, _b, commit) => commit ?? A);
    for (const t of ['semgrep', 'bandit', 'gitleaks', 'trivyDependencies', 'trivyConfig', 'trivyImage'] as const) vi.mocked(tools[t]).mockReset().mockResolvedValue({ findings: [], log: '' });
  });

  it('blocks production until the N+2 approves a verified fix, and returns rejected ones', async () => {
    const { admin, join, reports, push, pipeline, first } = await setup();
    const [dev, lead, head] = [await join('Dev'), await join('Lead'), await join('Head')];
    await reports('Dev', 'Lead');
    await reports('Lead', 'Head');
    semgrepFinds(finding());
    await push(A);
    let f = await first(dev);
    expect(f).toMatchObject({ mandatory: true, remediation: { status: 'unresolved', closure: null } });
    await dev.patch(`/findings/${f.id}`, { remediation: 'in-progress' }).expect(200);

    // Evidence for a commit that was not scanned can be sent, but not approved.
    await dev.post(`/findings/${f.id}/closure`, { ...evidence, description: 'short' }).expect(400);
    await dev.post(`/findings/${f.id}/closure`, { ...evidence, commit: undefined }).expect(400);
    await dev.post(`/findings/${f.id}/closure`, { ...evidence, commit: 'dddddddd' }).expect(400); // not on GitHub
    f = (await dev.post(`/findings/${f.id}/closure`, evidence).expect(201)).body;
    expect(f).toMatchObject({ remediation: { status: 'pending-approval', closure: { commit: B, submittedBy: 'Dev' } }, review: { level: 'N+2', approvers: ['Head'], canReview: false, verified: false } });
    await dev.post(`/findings/${f.id}/closure`, evidence).expect(409);
    expect((await decide(head, f, true).expect(409)).body.error.code).toBe('not_verified');

    semgrepFinds();
    await push(B);
    expect((await pipeline()).stages[2]).toMatchObject({ status: 'blocked', detail: expect.stringContaining('1 waiting for approval') });
    await admin.post('/pipelines/PL-1/approve', { commit: B }).expect(409);
    expect((await head.get('/notifications')).body.some((x: { link: string }) => x.link === `/remediation?finding=${f.id}`)).toBe(true);
    expect((await first(head)).review).toMatchObject({ canReview: true, verified: true, verifiedBy: 'SCN-2' });

    // Not the submitter, not the direct manager, not even an admin outside the line.
    for (const user of [dev, lead, admin]) await decide(user, f, true).expect(403);
    await decide(head, f, false).expect(400); // a rejection needs a comment
    await decide(head, f, false, 'Add a regression test').expect(200);
    f = await first(dev);
    expect(f.remediation.status).toBe('rejected');
    expect((await pipeline()).stages[2].detail).toContain('1 rejected');
    expect((await dev.get('/notifications')).body[0]).toMatchObject({ title: 'Your fix was rejected', message: expect.stringContaining('regression test') });

    const old = f;
    f = (await dev.post(`/findings/${f.id}/closure`, { ...evidence, details: 'Test added' }).expect(201)).body;
    await decide(head, old, true).expect(409); // decides on evidence that was replaced
    await decide(head, f, true, 'Good').expect(200);
    await decide(head, f, true).expect(409);
    f = await first(dev);
    expect(f.remediation).toMatchObject({ status: 'approved' });
    expect(f.remediation.history.map((h: { action: string; actor: string }) => `${h.actor} ${h.action}`)).toEqual(['Dev submitted', 'Head rejected', 'Dev submitted', 'Head approved']);
    // The pipeline continues by itself, without another scan.
    expect(await pipeline()).toMatchObject({ status: 'approval', scanId: 'SCN-2' });
    await admin.post('/pipelines/PL-1/approve', { commit: B }).expect(200);
    await dev.post('/pipelines/PL-1/release', { commit: B }).expect(200);
  });

  it('falls back to another admin, and never lets people approve themselves', async () => {
    const { admin, join, push, first } = await setup();
    semgrepFinds(finding());
    await push(A);
    semgrepFinds();
    await push(B);
    let f = await first();
    f = (await admin.post(`/findings/${f.id}/closure`, evidence).expect(201)).body;
    expect(f.review).toMatchObject({ level: 'Admin', approvers: [], canReview: false });
    expect((await decide(admin, f, true).expect(403)).body.error.message).toContain('your own fix');
    const second = await join('Second', 'Admin');
    const viewer = await join('Viewer', 'Viewer');
    await decide(viewer, f, true).expect(403);
    await viewer.post(`/findings/${f.id}/closure`, evidence).expect(403);
    await decide(second, f, true).expect(200);
  });

  it('has no way around the approval for critical and high findings', async () => {
    const { admin, join, push, pipeline, first } = await setup();
    const second = await join('Second', 'Admin');
    semgrepFinds(finding({ severity: 'high' }));
    await push(A);
    let f = await first();
    expect((await pipeline()).stages[2].detail).toContain('1 still in the code'); // although the policy allows 3 high
    await admin.patch(`/findings/${f.id}`, { status: 'resolved' }).expect(409);
    await admin.patch(`/findings/${f.id}`, { remediation: 'resolved' }).expect(409);
    await admin.patch(`/findings/${f.id}`, { remediation: 'approved' }).expect(400);
    await admin.patch(`/findings/${f.id}`, { status: 'ignored', reason: 'not important' }).expect(409);

    // A false positive needs the same approval. Then the finding may stay in the code.
    f = (await admin.post(`/findings/${f.id}/closure`, { kind: 'false-positive', description: 'Only used in test fixtures' }).expect(201)).body;
    await decide(second, f, true).expect(200);
    expect(await first()).toMatchObject({ status: 'ignored', falsePositiveReason: 'Only used in test fixtures', remediation: { status: 'approved' } });
    expect((await pipeline()).status).toBe('approval');
    // Reopening it blocks the release again.
    await admin.post('/pipelines/PL-1/approve', { commit: A }).expect(200);
    await admin.patch(`/findings/${f.id}`, { status: 'open' }).expect(200);
    await admin.post('/pipelines/PL-1/release', { commit: A }).expect(409);
  });

  it('needs a new approval when a fixed problem comes back', async () => {
    const { admin, join, push, pipeline, first } = await setup();
    const second = await join('Second', 'Admin');
    semgrepFinds(finding());
    await push(A);
    semgrepFinds();
    await push(B);
    let f = await first();
    f = (await admin.post(`/findings/${f.id}/closure`, evidence).expect(201)).body;
    await decide(second, f, true).expect(200);
    expect((await pipeline()).status).toBe('approval');
    semgrepFinds(finding());
    await push(C);
    expect(await first()).toMatchObject({ status: 'open', remediation: { status: 'unresolved', closure: null } });
    // The scan from before the return no longer counts as proof.
    f = (await admin.post(`/findings/${f.id}/closure`, evidence).expect(201)).body;
    expect(f.review.verified).toBe(false);
    await admin.patch(`/findings/${f.id}`, { remediation: 'unresolved' }).expect(200); // withdrawn
    await decide(second, f, true).expect(409);
  });

  it('keeps an approval given on a branch when the fix is merged', async () => {
    const { admin, join, push, pipeline, first } = await setup();
    const second = await join('Second', 'Admin');
    semgrepFinds(finding());
    await push(A);
    semgrepFinds();
    await push(B, 'feature');
    expect((await pipeline('PL-2')).status).toBe('approval'); // the change itself is clean
    let f = await first();
    f = (await admin.post(`/findings/${f.id}/closure`, evidence).expect(201)).body;
    await decide(second, f, true).expect(200);
    expect((await pipeline('PL-1')).stages[2].detail).toContain('1 still in the code'); // not merged yet
    await push(C);
    expect((await pipeline('PL-1')).status).toBe('approval');
  });

  it('closes medium and low findings without approval', async () => {
    const { push, pipeline, first } = await setup();
    semgrepFinds(finding({ severity: 'medium' }));
    await push(A);
    expect((await pipeline()).status).toBe('approval');
    semgrepFinds();
    await push(B);
    expect(await first()).toMatchObject({ mandatory: false, status: 'resolved', remediation: { status: 'resolved' } });
  });

  it('keeps the reporting line valid and inside the workspace', async () => {
    const { admin, join, reports, members } = await setup();
    const other = await setup();
    const dev = await join('Dev');
    await join('Lead'); await join('Head');
    await reports('Dev', 'Lead');
    await reports('Lead', 'Head');
    await reports('Head', 'Dev', 400);
    await reports('Dev', 'Dev', 400);
    const m = await members();
    await dev.put(`/team/${m.get('Dev')}/manager`, { reportsTo: null }).expect(403);
    await admin.put(`/team/${m.get('Dev')}/manager`, { reportsTo: (await other.members()).get('Ada') }).expect(404);
    await other.admin.put(`/team/${m.get('Dev')}/manager`, { reportsTo: null }).expect(404);
    await admin.del(`/team/${m.get('Lead')}`).expect(204);
    expect((await admin.get('/team')).body.find((x: { name: string }) => x.name === 'Dev').reportsTo).toBe(m.get('Head'));
  });

  it('keeps closures inside the workspace', async () => {
    const { push, first, admin } = await setup();
    const other = await setup();
    semgrepFinds(finding());
    await push(A);
    let f = await first();
    await other.admin.post(`/findings/${f.id}/closure`, evidence).expect(404);
    f = (await admin.post(`/findings/${f.id}/closure`, evidence).expect(201)).body;
    await decide(other.admin, f, false, 'not yours').expect(404);
    expect((await Finding.findById(f.id).lean())!.remediation!.status).toBe('pending-approval');
  });
});
