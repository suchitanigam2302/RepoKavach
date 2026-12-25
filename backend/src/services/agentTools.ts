import { z } from 'zod';
import type { roles } from '../models/shared.js';
import { modulesFor, remediationStatuses, scanModules, severities } from '../models/shared.js';
import { scanStatuses } from '../models/security.js';
import { pipelineStatuses } from '../models/pipeline.js';
import { branchName, objectId } from '../utils/validate.js';
import type { FunctionTool } from './gemini.js';

/** A failure the user and the model may read. */
export class ToolError extends Error {}

/* The API's own answers, read with care: only the listed fields ever leave the server. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;
export type Call = (method: 'GET' | 'POST' | 'PUT', path: string, body?: object) => Promise<Json>;
export type Role = (typeof roles)[number];

/**
 * Calls RepoKavach's own API as the signed-in user. Roles, validation, workspace separation and
 * workflow rules are therefore the same as in the app, and the agent has no other way to change anything.
 * If the user switches to another workspace meanwhile, the API refuses the call instead of acting there.
 */
export const apiAs = (base: string, authorization: string, workspace: string): Call => async (method, path, body) => {
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { Authorization: authorization, 'X-Workspace': workspace, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }),
    });
  } catch { throw new ToolError('The RepoKavach API did not answer in time. Check whether the action took effect before trying again.'); }
  const data: Json = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ToolError(data?.error?.details?.[0]?.message ?? data?.error?.message ?? `The request failed with status ${res.status}.`);
  return data;
};

const query = (values: Record<string, unknown>) =>
  `?${new URLSearchParams(Object.entries(values).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])))}`;

interface Tool<S extends z.ZodObject = z.ZodObject> {
  label: string;
  description: string;
  role: Role;
  input: S;
  /** Sensitive tools have this. It says what will happen, from stored data, and the user must agree first. */
  confirm?: (args: z.output<S>, call: Call) => Promise<string>;
  run: (args: z.output<S>, call: Call) => Promise<{ result: unknown; link?: string }>;
}
const tool = <S extends z.ZodObject>(t: Tool<S>) => t as unknown as Tool;

const id = (what: string) => objectId.describe(`${what} id: 24 hexadecimal characters, from a list tool`);
const scanId = z.string().regex(/^SCN-\d{1,9}$/i, 'Invalid scan id').describe('Scan id such as SCN-12');
const pipelineId = z.string().regex(/^PL-\d{1,9}$/i, 'Invalid pipeline id').describe('Pipeline id such as PL-3');
const page = z.number().int().min(1).max(1000).default(1).describe('Page number, 20 items each');
const none = z.object({});

const shortFinding = (f: Json) => ({
  id: f.id, title: f.title, severity: f.severity, repository: f.repo, file: f.file, line: f.line, cve: f.cve, status: f.status,
  remediationStatus: f.remediation.status, needsApprovalToClose: f.mandatory, assignedTo: f.remediation.task?.assignee ?? null, dueOn: f.remediation.task?.dueOn ?? null,
});
const shortScan = (s: Json) => ({
  id: s.id, repository: `${s.owner}/${s.repo}`, branch: s.branch, commit: s.commit, status: s.status, startedAt: s.startedAt, finishedAt: s.finishedAt,
  score: s.score, findings: s.severityCounts, error: s.error,
});
const shortPipeline = (p: Json) => ({
  id: p.id, repository: `${p.owner}/${p.repo}`, branch: p.branch, commit: p.commit.slice(0, 7), trigger: p.trigger, status: p.status, createdAt: p.createdAt,
  approvalOverdue: p.deadline?.overdue ?? false, stages: p.stages.map((s: Json) => ({ stage: s.key, status: s.status, detail: s.detail })),
});
const failedPolicies = (s: Json) => s.policyResults.filter((r: Json) => !r.passed).map((r: Json) => ({ policy: r.policy, blocksRelease: r.blocking, detail: r.detail }));

const findRepository = async (call: Call, repository: string) => {
  const repo = ((await call('GET', '/repositories')) as Json[]).find((r) => r.id === repository);
  if (!repo) throw new ToolError('Repository not found.');
  return repo;
};
const findMember = async (call: Call, member: string) => {
  const person = ((await call('GET', '/team')) as Json[]).find((m) => m.id === member && m.status === 'active');
  if (!person) throw new ToolError('Team member not found.');
  return person;
};
const findFinding = async (call: Call, finding: string) => {
  const f = (await call('GET', `/findings${query({ finding })}`)).items[0];
  if (!f) throw new ToolError('Vulnerability not found.');
  return f;
};
const describe = (f: Json) => `“${f.title}” (${f.severity}, ${f.repo}, ${f.file}${f.line ? `:${f.line}` : ''})`;
const reportScope = async (call: Call, repository?: string) => (repository ? `${(await findRepository(call, repository)).name}` : 'all repositories');

export const agentTools: Record<string, Tool> = {
  get_security_overview: tool({
    label: 'Read the security overview', role: 'Viewer', input: z.object({ days: z.number().int().min(1).max(365).default(30).describe('Period in days') }),
    description: 'Security score, open and resolved findings by severity, scan counts and high-risk repositories of the workspace.',
    run: async ({ days }, call) => {
      const d = await call('GET', `/dashboard${query({ days })}`);
      return { result: { score: d.score, repositories: d.repositories.total, scans: d.scans, findings: d.findings, highRiskRepositories: d.highRiskRepositories }, link: '/' };
    },
  }),
  list_repositories: tool({
    label: 'List repositories', role: 'Viewer', input: none,
    description: 'All connected repositories with their id, default branch, latest scan status, score and number of open findings.',
    run: async (_a, call) => ({
      result: ((await call('GET', '/repositories')) as Json[]).slice(0, 100).map((r) => ({ id: r.id, name: `${r.owner}/${r.name}`, defaultBranch: r.branch, language: r.language, lastScanAt: r.lastScanAt, scanStatus: r.status, score: r.score, openFindings: r.openIssues })),
      link: '/repositories',
    }),
  }),
  list_scans: tool({
    label: 'List scans', role: 'Viewer', input: z.object({ repository: id('Repository').optional(), status: z.enum(scanStatuses).optional(), page }),
    description: 'Security scans, newest first. Status passed, warning and failed are policy results; error means a scanner did not finish.',
    run: async (a, call) => {
      const { items, total } = await call('GET', `/scans${query({ ...a, limit: 20 })}`);
      return { result: { total, scans: items.map(shortScan) }, link: '/scan-history' };
    },
  }),
  get_scan: tool({
    label: 'Read a scan', role: 'Viewer', input: z.object({ scan: scanId }),
    description: 'One scan with the result of each stage, failed policies and its most severe findings.',
    run: async ({ scan }, call) => {
      const s = await call('GET', `/scans/${scan}`);
      return {
        result: { ...shortScan(s), stages: s.stages.map((x: Json) => ({ stage: x.key, status: x.status, detail: x.detail })), failedPolicies: failedPolicies(s), findingCount: s.findingCount, topFindings: s.findings.slice(0, 20).map(shortFinding) },
        link: `/scans/${s.id}`,
      };
    },
  }),
  list_vulnerabilities: tool({
    label: 'Search vulnerabilities', role: 'Viewer',
    input: z.object({
      search: z.string().trim().max(100).optional().describe('Text in the title, CVE, CWE, file or repository name'),
      severity: z.enum(severities).optional(), repository: id('Repository').optional(),
      status: z.enum(['open', 'resolved', 'ignored']).optional().describe('open means the latest scan still finds it'),
      remediationStatus: z.enum(remediationStatuses).optional().describe('Where it is in the closure workflow'),
      assignment: z.enum(['me', 'nobody']).optional().describe('Only findings assigned to the user, or to nobody'), page,
    }),
    description: 'Search vulnerabilities (findings), most severe first. Returns the ids that other tools need.',
    run: async ({ search, remediationStatus, assignment, ...a }, call) => {
      const { items, total, severityCounts } = await call('GET', `/findings${query({ ...a, q: search, remediation: remediationStatus, assigned: assignment, limit: 20 })}`);
      return { result: { total, bySeverity: severityCounts, vulnerabilities: items.map(shortFinding) }, link: '/vulnerabilities' };
    },
  }),
  get_vulnerability: tool({
    label: 'Read a vulnerability', role: 'Viewer', input: z.object({ vulnerability: id('Vulnerability') }),
    description: 'One vulnerability with its description, suggested fix, remediation steps, task and approval state.',
    run: async ({ vulnerability }, call) => {
      const f = await findFinding(call, vulnerability);
      return {
        result: {
          ...shortFinding(f), scanner: f.scanner, rule: f.ruleId, cwe: f.cwe, description: f.description.slice(0, 3000), suggestedFix: f.remediation.suggestedFix, steps: f.remediation.steps, effort: f.remediation.effort,
          taskInstructions: f.remediation.task?.note ?? null, waitingForApprovalOf: f.review?.asked ?? null, approvalOverdue: f.review?.deadline?.overdue ?? false,
        }, link: `/remediation?finding=${f.id}`,
      };
    },
  }),
  list_pipelines: tool({
    label: 'List pipelines', role: 'Viewer', input: z.object({ repository: id('Repository').optional(), status: z.enum(pipelineStatuses).optional(), page }),
    description: 'CI/CD security pipelines, newest first. The stages are development, scanning, fixing, approval and production.',
    run: async (a, call) => {
      const { items, total } = await call('GET', `/pipelines${query({ ...a, limit: 20 })}`);
      return { result: { total, pipelines: items.map(shortPipeline) }, link: '/pipeline' };
    },
  }),
  analyze_pipeline_failure: tool({
    label: 'Analyze a pipeline', role: 'Viewer', input: z.object({ pipeline: pipelineId.optional().describe('Pipeline id such as PL-3. Leave out for the latest blocked pipeline') }),
    description: 'Collects why a pipeline is blocked: the blocked stage and its reason, scanner errors, failed policies and the vulnerabilities that stop it. Use it to explain a failure and the next steps.',
    run: async ({ pipeline }, call) => {
      const chosen = pipeline ?? (await call('GET', '/pipelines?status=blocked&limit=1')).items[0]?.id;
      if (!chosen) return { result: { message: 'No pipeline is blocked.' }, link: '/pipeline' };
      const p = await call('GET', `/pipelines/${chosen}`);
      const scan = p.scanId ? await call('GET', `/scans/${p.scanId}`) : null;
      const blocked = p.stages.find((s: Json) => s.status === 'blocked');
      return {
        result: {
          ...shortPipeline(p), blockedStage: blocked?.key ?? null, reason: blocked?.detail ?? null, recentEvents: p.events.slice(-10).map((e: Json) => ({ at: e.at, message: e.message })),
          scan: scan && { ...shortScan(scan), failedStages: scan.stages.filter((s: Json) => s.status === 'failed').map((s: Json) => ({ stage: s.key, detail: s.detail })), failedPolicies: failedPolicies(scan) },
          criticalAndHigh: (scan?.findings ?? []).filter((f: Json) => f.mandatory && f.status !== 'ignored').slice(0, 20).map((f: Json) => ({ ...shortFinding(f), suggestedFix: f.remediation.suggestedFix })),
        }, link: `/pipeline?run=${p.id}`,
      };
    },
  }),
  list_team_members: tool({
    label: 'List team members', role: 'Viewer', input: none,
    description: 'Active members with the id needed to assign work, their role and which one is the user.',
    run: async (_a, call) => ({
      result: ((await call('GET', '/team')) as Json[]).filter((m) => m.status === 'active').map((m) => ({ id: m.id, name: m.name, role: m.role, isUser: m.isYou })), link: '/team',
    }),
  }),
  list_reports: tool({
    label: 'List reports', role: 'Viewer', input: none, description: 'Reports created so far, newest first.',
    run: async (_a, call) => ({ result: ((await call('GET', '/reports')) as Json[]).slice(0, 30).map((r) => ({ id: r.id, name: r.name, format: r.format, createdAt: r.createdAt, status: r.status, ...(r.status === 'ready' && { score: r.score, criticalFindings: r.critical }) })), link: '/reports' }),
  }),
  start_scan: tool({
    label: 'Start a security scan', role: 'Developer',
    input: z.object({
      repository: id('Repository'), branch: branchName.optional().describe('Leave out for the default branch'),
      checks: z.array(z.enum(scanModules)).min(1).max(scanModules.length).optional().describe('sast = code, sca = dependencies, secrets, iac = infrastructure files, image = the Docker image linked to the repository. Leave out for all that apply'),
    }),
    description: 'Starts a security scan of a connected repository. It runs in the background and usually takes a few minutes.',
    run: async ({ repository, branch, checks }, call) => {
      const repo = await findRepository(call, repository);
      const s = await call('POST', '/scans', { url: `https://github.com/${repo.owner}/${repo.name}`, branch: branch ?? repo.branch, modules: checks ?? modulesFor(repo) });
      return { result: { ...shortScan(s), checks: s.modules, note: 'Queued. The result is not known yet.' }, link: `/scans/${s.id}` };
    },
  }),
  generate_report: tool({
    label: 'Generate a report', role: 'Developer',
    input: z.object({ format: z.enum(['PDF', 'CSV']).default('PDF'), repository: id('Repository').optional().describe('Leave out for all repositories'), days: z.number().int().min(1).max(365).default(90).describe('Period in days') }),
    description: 'Creates a security report file in the background, which the user can download on the Reports page. PDF is a summary, CSV lists every finding.',
    run: async (a, call) => {
      const scope = await reportScope(call, a.repository);
      const { id: report } = await call('POST', '/reports', a);
      return { result: { id: report, format: a.format, scope, days: a.days, note: 'It is being made and can be downloaded on the Reports page in a moment.' }, link: '/reports' };
    },
  }),
  cancel_scan: tool({
    label: 'Cancel a scan', role: 'Developer', input: z.object({ scan: scanId }), description: 'Stops a queued or running scan.',
    confirm: async ({ scan }, call) => { const s = await call('GET', `/scans/${scan}`); return `Cancel ${s.id} of ${s.owner}/${s.repo}@${s.branch}. It is ${s.status}.`; },
    run: async ({ scan }, call) => { await call('POST', `/scans/${scan}/cancel`); return { result: { scan, status: 'cancelled' }, link: `/scans/${scan.toUpperCase()}` }; },
  }),
  assign_vulnerability: tool({
    label: 'Assign a vulnerability', role: 'Developer', input: z.object({ vulnerability: id('Vulnerability'), member: id('Team member') }),
    description: 'Makes one team member responsible for a vulnerability and notifies them. Existing instructions and a due date that has not passed are kept.',
    confirm: async (a, call) => {
      const [f, m] = await Promise.all([findFinding(call, a.vulnerability), findMember(call, a.member)]);
      return `Assign ${describe(f)} to ${m.name}.${f.remediation.task ? ` It is assigned to ${f.remediation.task.assignee} now.` : ''}`;
    },
    run: async (a, call) => {
      const { task } = (await findFinding(call, a.vulnerability)).remediation;
      const f = await call('PUT', `/findings/${a.vulnerability}/task`, { member: a.member, note: task?.note ?? '', dueOn: task?.dueOn >= new Date().toISOString().slice(0, 10) ? task.dueOn : null });
      return { result: shortFinding(f), link: `/remediation?finding=${f.id}` };
    },
  }),
  create_remediation_task: tool({
    label: 'Create a remediation task', role: 'Developer',
    input: z.object({
      vulnerability: id('Vulnerability'), member: id('Team member'),
      instructions: z.string().trim().min(3).max(2000).describe('What the person should do'), dueOn: z.iso.date().optional().describe('Due date as YYYY-MM-DD'),
    }),
    description: 'Creates the remediation task of a vulnerability: who fixes it, how and by when. A vulnerability has one task, so this replaces an earlier one.',
    confirm: async (a, call) => {
      const [f, m] = await Promise.all([findFinding(call, a.vulnerability), findMember(call, a.member)]);
      return `Create a task for ${m.name} to fix ${describe(f)}${a.dueOn ? ` by ${a.dueOn}` : ''}.${f.remediation.task ? ` This replaces the task of ${f.remediation.task.assignee}.` : ''}\nInstructions: ${a.instructions}`;
    },
    run: async (a, call) => {
      const f = await call('PUT', `/findings/${a.vulnerability}/task`, { member: a.member, note: a.instructions, dueOn: a.dueOn ?? null });
      return { result: { ...shortFinding(f), taskInstructions: f.remediation.task.note }, link: `/remediation?finding=${f.id}` };
    },
  }),
  start_pipeline: tool({
    label: 'Run a pipeline', role: 'Developer', input: z.object({ repository: id('Repository'), branch: branchName.optional().describe('Leave out for the default branch') }),
    description: 'Runs the mandatory security pipeline for the newest commit of a branch.',
    confirm: async (a, call) => { const r = await findRepository(call, a.repository); return `Run the security pipeline for the newest commit of ${r.owner}/${r.name}@${a.branch ?? r.branch}. If one is open for an older commit, it starts again and loses its approval.`; },
    run: async (a, call) => {
      const r = await findRepository(call, a.repository);
      const p = await call('POST', '/pipelines', { repository: a.repository, branch: a.branch ?? r.branch });
      return { result: shortPipeline(p), link: `/pipeline?run=${p.id}` };
    },
  }),
  rescan_pipeline: tool({
    label: 'Scan a pipeline again', role: 'Developer', input: z.object({ pipeline: pipelineId }),
    description: 'Scans the commit of a blocked pipeline again, for example after a scanner error. It does not skip any rule.',
    confirm: async ({ pipeline }, call) => { const p = await call('GET', `/pipelines/${pipeline}`); return `Scan ${p.id} (${p.owner}/${p.repo}@${p.branch}, commit ${p.commit.slice(0, 7)}) again.`; },
    run: async ({ pipeline }, call) => {
      const { commit } = await call('GET', `/pipelines/${pipeline}`);
      const p = await call('POST', `/pipelines/${pipeline}/rescan`, { commit });
      return { result: shortPipeline(p), link: `/pipeline?run=${p.id}` };
    },
  }),
};

const rank: Record<Role, number> = { Viewer: 0, Developer: 1, Admin: 2 };
export const mayUse = (role: Role, t: { role: Role }) => rank[role] >= rank[t.role];

/** Keeps the simple parts of JSON Schema that Gemini supports. The full rules are checked here on the server. */
function simplify(schema: Json): Json {
  const { type, description, properties, required, items, enum: values } = schema;
  return {
    type, ...(description && { description }), ...(values && { enum: values }), ...(items && { items: simplify(items) }),
    ...(properties && { properties: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, simplify(v)])) }), ...(required?.length && { required }),
  };
}

export const declarations = (role: Role): FunctionTool[] => Object.entries(agentTools).filter(([, t]) => mayUse(role, t)).map(([name, t]) => ({
  type: 'function', name, description: `${t.description}${t.confirm ? ' The user is asked for authorization first.' : ''}`, parameters: simplify(z.toJSONSchema(t.input, { io: 'input' })),
}));
