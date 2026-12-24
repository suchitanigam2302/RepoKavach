export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type ScanStatus = 'queued' | 'running' | 'passed' | 'warning' | 'failed' | 'error' | 'cancelled';
export type ScanModule = 'sast' | 'sca' | 'secrets' | 'iac';
export type SeverityCounts = Record<Severity, number>;

export interface Page<T> { items: T[]; total: number }

export interface Repo {
  id: string; name: string; owner: string; language: string; branch: string; private: boolean;
  lastScanAt: string | null; score: number | null; status: ScanStatus | 'unscanned'; openIssues: number;
}

export interface BranchInfo { name: string; commit: string; protected: boolean }
export interface RepoCommit { hash: string; message: string; author: string; date: string | null }
export interface RepoDetails extends Repo {
  scanCount: number;
  github: { branches: BranchInfo[]; commits: RepoCommit[]; error: string | null };
}

export type StageKey = 'validate' | 'source' | 'secrets' | 'dependencies' | 'container' | 'aggregate' | 'risk' | 'result';
export interface ScanStage {
  key: StageKey; status: 'pending' | 'running' | 'success' | 'failed' | 'skipped';
  startedAt: string | null; finishedAt: string | null; detail: string; log?: string;
}

export interface Scan {
  id: string; repoId: string; repo: string; owner: string; branch: string; commit: string | null; modules: ScanModule[];
  trigger: string; status: ScanStatus; createdAt: string; startedAt: string | null; finishedAt: string | null;
  severityCounts: SeverityCounts; score: number | null; error: string | null; stages: ScanStage[];
  policyResults: { policy: string; passed: boolean; blocking: boolean; detail: string }[];
}
export interface ScanDetail extends Scan { findings: Finding[]; findingCount: number }

export type RemediationStatus = 'unresolved' | 'in-progress' | 'resolved';
export interface Finding {
  id: string; repo: string; scanner: string; ruleId: string; title: string; description: string; severity: Severity;
  cve: string | null; cwe: string | null; file: string; line: number | null; branch: string;
  status: 'open' | 'resolved' | 'ignored'; falsePositiveReason: string | null; detectedAt: string;
  remediation: {
    status: RemediationStatus; effort: 'Quick fix' | 'Moderate' | 'Major refactor'; suggestedFix: string;
    steps: { instruction: string; code?: string }[];
  };
}
export interface FindingPage extends Page<Finding> {
  severityCounts: SeverityCounts;
  remediationCounts: Record<RemediationStatus, number>;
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

export interface PolicyConfig { maxCritical?: number; maxHigh?: number; failOnSecrets?: boolean; maxAgeDays?: number }
export interface Policy {
  id: string; name: string; description: string; category: 'threshold' | 'gate' | 'compliance'; enabled: boolean; config: PolicyConfig;
}

export interface IntegrationState { kind: 'slack' | 'email' | 'jira'; connected: boolean; settings: Record<string, string> }

export interface TeamMember {
  id: string; name: string; email: string; role: 'Admin' | 'Developer' | 'Viewer'; status: 'active' | 'invited';
  lastActiveAt: string | null; isYou: boolean;
}

export interface ReportSummary {
  id: string; name: string; format: 'PDF' | 'CSV'; periodStart: string; periodEnd: string;
  repos: number; scans: number; score: number | null; critical: number; createdAt: string;
}

export type ActivityType = 'scan' | 'repository' | 'report' | 'policy' | 'team' | 'integration' | 'vulnerability';
export interface ActivityEntry { id: string; actor: string; action: string; type: ActivityType; target: string; createdAt: string }

export type NotificationKind = 'scan-completed' | 'scan-failed' | 'critical-vuln' | 'system';
export interface AppNotification { id: string; kind: NotificationKind; title: string; message: string; createdAt: string; read: boolean; link: string }

export interface HelpArticle {
  id: string; title: string; category: 'Getting Started' | 'Scanning' | 'Policies' | 'Reports' | 'Integrations'; summary: string; body: string[];
}
