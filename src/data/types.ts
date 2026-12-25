export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type ScanStatus = 'queued' | 'running' | 'passed' | 'warning' | 'failed' | 'error' | 'cancelled';
export type ScanModule = 'sast' | 'sca' | 'secrets' | 'iac' | 'image';
export type SeverityCounts = Record<Severity, number>;

export interface Page<T> { items: T[]; total: number }

export interface Repo {
  id: string; name: string; owner: string; language: string; branch: string; private: boolean;
  lastScanAt: string | null; score: number | null; status: ScanStatus | 'unscanned'; openIssues: number;
  image: string | null; // the linked Docker image
  source: 'link' | 'personal' | 'organization'; // where the access comes from
  shared: boolean; // false = only you can see it
  schedule: { every: 'daily' | 'weekly'; nextAt: string | null } | null;
}

export interface BranchInfo { name: string; commit: string; protected: boolean }
export interface RepoCommit { hash: string; message: string; author: string; date: string | null }
export interface RepoDetails extends Repo {
  scanCount: number;
  github: { branches: BranchInfo[]; commits: RepoCommit[]; error: string | null };
  mine: boolean; // it comes from your own GitHub account
  webhook: { enabled: boolean; managed: boolean; lastEventAt: string | null }; // managed: the GitHub App sends the events
}

export interface GithubOrganization {
  id: string; login: string; status: 'active' | 'suspended' | 'removed'; selection: 'all' | 'selected'; missing: string[];
  linkedBy: string; linkedAt: string; lastEventAt: string | null; repositories: number;
}
export interface GithubState {
  enabled: boolean; installUrl: string | null; problem: string | null;
  account: { login: string; status: 'active' | 'revoked'; connectedAt: string; repositories: number } | null;
  organizations: GithubOrganization[];
  personalConnections: number | null; // admins only
}
export interface AvailableOrganization { accountId: number; login: string; selection: 'all' | 'selected'; suspended: boolean; owner: boolean; linked: boolean }
export interface GithubRepository { owner: string; name: string; private: boolean; language: string | null; allowed: boolean; connected: boolean }

export type StageKey = 'validate' | 'source' | 'secrets' | 'dependencies' | 'container' | 'aggregate' | 'risk' | 'result';
export interface ScanStage {
  key: StageKey; status: 'pending' | 'running' | 'success' | 'failed' | 'skipped';
  startedAt: string | null; finishedAt: string | null; detail: string; log?: string;
}

export interface Scan {
  id: string; repoId: string; repo: string; owner: string; branch: string; commit: string | null; modules: ScanModule[];
  trigger: 'manual' | 'push' | 'pull_request' | 'schedule' | 'ci'; status: ScanStatus; createdAt: string; startedAt: string | null; finishedAt: string | null;
  severityCounts: SeverityCounts; score: number | null; error: string | null; stages: ScanStage[];
  policyResults: { policy: string; passed: boolean; blocking: boolean; detail: string }[];
}
export interface ScanDetail extends Scan { findings: Finding[]; findingCount: number; job: Job | null }

/** Work that a worker process does in the background. */
export interface Job {
  id: string; type: 'scan' | 'report'; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; attempts: number; maxAttempts: number; error: string | null;
  createdAt: string; startedAt: string | null; finishedAt: string | null; nextAttemptAt: string | null;
  log: { at: string; level: 'info' | 'warning' | 'error'; message: string }[];
}
export interface JobEntry extends Job { title: string; link: string | null }

export type PipelineStageKey = 'development' | 'scanning' | 'fixing' | 'approval' | 'production';
export type PipelineStatus = 'scanning' | 'blocked' | 'approval' | 'production' | 'released' | 'rejected' | 'cancelled';
export interface Pipeline {
  id: string; repoId: string; repo: string; owner: string; trigger: 'push' | 'pull_request' | 'manual'; branch: string; commit: string;
  message: string; author: string; pullRequest: number | null; status: PipelineStatus; open: boolean; createdAt: string; updatedAt: string;
  stages: { key: PipelineStageKey; status: 'pending' | 'running' | 'waiting' | 'blocked' | 'success'; startedAt: string | null; finishedAt: string | null; detail: string }[];
  approval: { name: string; note: string; at: string } | null;
  /** Only while it waits for approval. */
  deadline: ApprovalDeadline | null;
}
export interface PipelineDetail extends Pipeline {
  scanId: string | null;
  scans: { id: string; status: ScanStatus; commit: string | null }[];
  reminders: ApprovalReminder[];
  events: { at: string; actor: string; message: string }[];
}

export type ApprovalState = 'pending' | 'overdue' | 'escalated';
export interface ApprovalDeadline { dueAt: string; overdue: boolean; escalated: boolean }
export interface ApprovalReminder { at: string; kind: 'reminder' | 'overdue' | 'escalated'; level: string; recipients: string[]; dueAt: string }
export interface ApprovalSettings {
  criticalHours: number; highHours: number; otherHours: number; pipelineHours: number; reminderHours: number; escalationHours: number; escalate: boolean;
}

export type RemediationStatus = 'unresolved' | 'in-progress' | 'pending-approval' | 'approved' | 'rejected' | 'resolved';
export interface Finding {
  id: string; repo: string; scanner: string; ruleId: string; title: string; description: string; severity: Severity;
  cve: string | null; cwe: string | null; threat: { exploited: boolean; since: string | null; epss: number | null } | null; file: string; // threat: null = nothing is known, or not a published vulnerability
  line: number | null; branch: string;
  status: 'open' | 'resolved' | 'ignored'; falsePositiveReason: string | null; detectedAt: string;
  /** Critical and high: closing it needs approved evidence. */
  mandatory: boolean;
  remediation: {
    status: RemediationStatus; effort: 'Quick fix' | 'Moderate' | 'Major refactor'; suggestedFix: string;
    steps: { instruction: string; code?: string }[];
    closure: { kind: 'fixed' | 'false-positive'; description: string; commit: string | null; details: string; submittedBy: string; submittedAt: string } | null;
    task: { assignee: string; note: string; dueOn: string | null; assignedBy: string; assignedAt: string } | null;
    history: { at: string; actor: string; action: 'submitted' | 'approved' | 'rejected' | 'withdrawn' | 'reopened'; comment: string; commit: string | null }[];
  };
  /** Only while evidence waits for a decision. */
  review?: { level: string; approvers: string[]; asked: string[]; deadline: ApprovalDeadline | null; canReview: boolean; verified: boolean; verifiedBy: string | null } | null;
  reminders?: ApprovalReminder[];
}
export interface FindingPage extends Page<Finding> {
  severityCounts: SeverityCounts;
  remediationCounts: Record<RemediationStatus, number>;
  approvalCounts: Record<ApprovalState, number>;
  attackedCount: number; // open ones that are known to be exploited, whatever the filters
  repositories: { id: string; name: string }[];
}

export interface DashboardStats {
  repositories: { total: number; added: number };
  scans: { total: number; recent: number; previous: number; completed: number; failed: number; errors: number; passedPercent: number | null };
  findings: { open: number; resolved: number; newCritical: number; severities: SeverityCounts };
  highRiskRepositories: number;
  score: number | null;
  posture: { prevention: number | null; management: number | null; compliance: number | null };
  trend: { date: string; score: number }[];
  recentScans: Scan[];
  alerts: { id: string; severity: Severity; title: string; repo: string; createdAt: string }[];
}

export interface AdminOverview {
  members: { total: number; invited: number; active: number; roles: Record<TeamMember['role'], number>; withoutTwoFactor: string[] };
  scans: {
    total: number; completed: number; failed: number; unfinished: number; active: number; averageSeconds: number | null;
    perDay: { date: string; completed: number; failed: number; unfinished: number }[]; // days in UTC
  };
  pipelines: { open: number; scanning: number; blocked: number; approval: number; production: number; released: number };
  approvals: Record<ApprovalState, { fixes: number; pipelines: number }>;
  agent: { total: number; done: number; failed: number; declined: number };
  automation: { repositories: number; integrations: number; apiKeys: number };
  records: { repositories: number; scans: number; findings: number; pipelines: number; reports: number; activity: number };
}

/** `unknown` is only used in the app, while the server cannot be asked. */
export type HealthStatus = 'ok' | 'warning' | 'down' | 'off' | 'unknown';
export interface PlatformHealth {
  status: Exclude<HealthStatus, 'off' | 'unknown'>;
  checkedAt: string;
  checks: { key: 'database' | 'queue' | 'worker' | 'scanners' | 'email' | 'github' | 'threats' | 'gemini'; name: string; status: HealthStatus; detail: string }[];
  queue: { queued: number; running: number; oldestAt: string | null };
  server: { startedAt: string; memoryMb: number };
}

export interface PolicyConfig { maxCritical?: number; maxHigh?: number; failOnSecrets?: boolean; failOnExploited?: boolean; maxAgeDays?: number }
export interface Policy {
  id: string; name: string; description: string; category: 'threshold' | 'gate' | 'compliance'; enabled: boolean; config: PolicyConfig;
}

export interface IntegrationState { kind: 'docker' | 'slack' | 'email' | 'jira'; connected: boolean; settings: Record<string, string> }

/** `unknown` is only used in the app, while the server cannot be asked. */
export type DockerState = 'off' | 'disconnected' | 'revoked' | 'unavailable' | 'connected' | 'unknown';
export interface DockerStatus {
  state: Exclude<DockerState, 'unknown'>; detail: string; checkedAt: string;
  engine: { version: string; os: string; containers: number; running: number; images: number } | null;
}
export interface DockerContainer {
  id: string; name: string; image: string; state: string; health: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null;
  exitCode: number | null; outOfMemory: boolean; restarts: number; outdated: boolean;
  ports: { container: string; host: string; address: string; exposed: boolean }[];
  usage: { cpu: string; memory: string; memoryPercent: string } | null;
  risks: { id: string; severity: Severity; title: string; detail: string; fix: string }[];
}
export interface DockerImage {
  id: string; tags: string[]; size: number; createdAt: string;
  containers: { name: string; running: boolean }[]; repositories: { id: string; name: string; image: string }[];
}

export const companySizes = ['1-10', '11-50', '51-200', '201-1000', '1000+'] as const;
export const organizationRoles = ['Owner', 'Admin', 'Security Manager', 'Developer', 'Viewer'] as const;
export type OrganizationRole = (typeof organizationRoles)[number];
export type OrganizationPermission = 'members' | 'workspaces' | 'profile' | 'security';

export interface OrganizationInfo {
  id: string; name: string; role: OrganizationRole; permissions: OrganizationPermission[]; createdAt: string; members: number; deleteAt: string | null; plan: PlanId;
  profile: { website: string; industry: string; size: '' | (typeof companySizes)[number]; country: string; contactEmail: string; description: string };
  workspaces: { id: string; name: string; createdAt: string; members: number; repositories: number; role: TeamMember['role'] | null }[]; // only their own, for people who manage neither members nor workspaces
}

export const planNames = { free: 'Free', team: 'Team', business: 'Business', unlimited: 'Unlimited' } as const;
export type PlanId = keyof typeof planNames;
/** null = no limit */
export interface PlanUsage {
  plan: PlanId; plans: { id: PlanId; label: string; members: number | null; repositories: number | null; scansPerMonth: number | null }[];
  usage: { members: number; invited: number; repositories: number; scans: number }; resetsAt: string;
}
export interface ApiKey { id: string; name: string; hint: string; createdBy: string; createdAt: string; expiresAt: string | null; lastUsedAt: string | null }

/** An organization as platform admins see it. */
export interface PlatformOrganizationRow {
  id: string; name: string; plan: PlanId; deleteAt: string | null; createdAt: string; owner: { name: string; email: string } | null; lastActiveAt: string | null;
  members: number; workspaces: number; repositories: number; scans: number;
}

export interface OrganizationMember {
  id: string; name: string; email: string; role: OrganizationRole; status: 'active' | 'inactive' | 'invited' | 'expired'; isYou: boolean; lastActiveAt: string | null;
  canManage: boolean; permissions: OrganizationPermission[]; customPermissions: boolean; expiresAt: string | null; // expiresAt: of an invitation
  workspaces: { id: string; role: TeamMember['role'] }[];
}

export interface TeamMember {
  id: string; name: string; email: string; role: 'Admin' | 'Developer' | 'Viewer'; status: 'active' | 'inactive' | 'invited';
  reportsTo: string | null; lastActiveAt: string | null; isYou: boolean;
}

export interface ReportSummary {
  id: string; name: string; format: 'PDF' | 'CSV'; periodStart: string; periodEnd: string;
  repos: number; scans: number; score: number | null; critical: number; createdAt: string;
  status: 'queued' | 'running' | 'ready' | 'failed'; error: string | null; // the file and the figures exist once it is ready
}

export type ActivityType = 'scan' | 'repository' | 'report' | 'policy' | 'team' | 'integration' | 'vulnerability' | 'security';
export type SecurityEvent = 'sign-in' | 'sign-in-blocked' | 'sign-out' | 'session-replay' | 'password-change' | 'password-reset-request' | 'password-reset' | 'two-factor-enable' | 'two-factor-disable' | 'recovery-code' | 'email-change' | 'email-verify' | 'data-export' | 'account-delete' | 'organization-delete';
/** `event`, `outcome` and `ip` are only set for type security, which only admins and people with the security permission receive. */
export interface ActivityEntry { id: string; actor: string; action: string; type: ActivityType; target: string; createdAt: string; event: SecurityEvent | null; outcome: 'success' | 'failure' | null; ip: string | null }
export interface ActivityCheck { intact: boolean; problem: string | null; checked: number; unprotected: number }

export type NotificationKind = 'scan-completed' | 'scan-failed' | 'critical-vuln' | 'system';
export interface AppNotification { id: string; kind: NotificationKind; title: string; message: string; createdAt: string; read: boolean; link: string }

export type AgentStatus = 'awaiting' | 'approved' | 'running' | 'done' | 'failed' | 'declined';
export interface AgentInfo { enabled: boolean; model: string; tools: { name: string; label: string; sensitive: boolean; allowed: boolean }[] }
export interface AgentSummary { id: string; title: string; updatedAt: string }
export interface AgentAction {
  id: string; tool: string; label: string; args: Record<string, unknown>; sensitive: boolean; summary: string; status: AgentStatus;
  error: string | null; link: string | null; user: string; conversationId: string; createdAt: string; decidedAt: string | null; finishedAt: string | null;
}
export interface AgentConversation extends AgentSummary {
  busy: boolean; error: string | null;
  entries: ({ kind: 'user' | 'agent'; text: string } | { kind: 'action'; action: AgentAction })[];
}

export interface HelpArticle {
  id: string; title: string; category: 'Getting Started' | 'Scanning' | 'Policies' | 'Reports' | 'Integrations'; summary: string; body: string[];
}
