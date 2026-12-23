export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type ScanStatus = 'passed' | 'failed' | 'running' | 'queued' | 'warning';
export type RepoStatus = 'active' | 'archived';

export interface Kpi {
  id: string;
  label: string;
  value: string;
  delta: string;
  deltaTrend: 'up' | 'down';
  trend: number[];
}

export interface Repo {
  id: string;
  name: string;
  owner: string;
  language: string;
  branch: string;
  lastScan: string;
  score: number;
  status: ScanStatus;
  openIssues: number;
  archived?: boolean;
}

export interface Scan {
  id: string;
  repo: string;
  branch: string;
  date: string;
  duration: string;
  status: ScanStatus;
  trigger: string;
  severityCounts: Record<Severity, number>;
  score: number;
}

export interface Vulnerability {
  id: string;
  cve: string;
  cwe: string;
  title: string;
  severity: Severity;
  repo: string;
  file: string;
  line: number;
  description: string;
  remediation: string;
  status: 'open' | 'resolved' | 'ignored';
  detected: string;
}

export interface PipelineStage {
  id: string;
  name: string;
  icon: string;
  status: 'success' | 'failed' | 'running' | 'pending';
  duration: string;
  detail: string;
}

export interface PipelineRun {
  id: string;
  repo: string;
  startedAt: string;
  trigger: string;
  status: 'success' | 'failed' | 'running';
  stages: PipelineStage[];
}

export interface Policy {
  id: string;
  name: string;
  description: string;
  category: 'threshold' | 'gate' | 'compliance';
  enabled: boolean;
  config: Record<string, string | number>;
}

export interface Integration {
  id: string;
  name: string;
  category: string;
  description: string;
  connected: boolean;
  config?: { label: string; value: string }[];
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: 'Admin' | 'Developer' | 'Viewer';
  status: 'active' | 'invited';
  lastActiveAt: string | null;
  isYou: boolean;
}

export interface SecurityAlert {
  id: string;
  severity: Severity;
  title: string;
  repo: string;
  time: string;
}

export interface ReportSummary {
  id: string;
  name: string;
  period: string;
  repos: number;
  scans: number;
  score: number;
  critical: number;
  createdAt: string;
  format: 'PDF' | 'CSV';
}

export interface RemediationStep {
  id: string;
  order: number;
  instruction: string;
  code?: string;
}

export interface RemediationItem {
  id: string;
  vulnerabilityId: string;
  title: string;
  severity: Severity;
  repo: string;
  file: string;
  line: number;
  cve: string;
  cwe: string;
  effort: 'Quick fix' | 'Moderate' | 'Major refactor';
  status: 'unresolved' | 'in-progress' | 'resolved';
  suggestedFix: string;
  steps: RemediationStep[];
}

export type ActivityType = 'scan' | 'repository' | 'report' | 'policy' | 'team' | 'integration' | 'vulnerability';

export interface ActivityEntry {
  id: string;
  actor: string;
  initials: string;
  action: string;
  type: ActivityType;
  target: string;
  time: string;
}

export type NotificationKind = 'scan-completed' | 'scan-failed' | 'critical-vuln' | 'system';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  message: string;
  time: string;
  read: boolean;
  link: string;
}

export interface BranchInfo {
  name: string;
  lastCommit: string;
  updated: string;
  protected: boolean;
}

export interface RepoCommit {
  hash: string;
  message: string;
  author: string;
  date: string;
}

export interface HelpArticle {
  id: string;
  title: string;
  category: 'Getting Started' | 'Scanning' | 'Policies' | 'Reports' | 'Integrations';
  summary: string;
  body: string[];
}

