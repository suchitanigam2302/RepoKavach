import type { Scan, AgentStatus, ApprovalState, DockerState, HealthStatus, Job, PipelineStatus, RemediationStatus, Severity } from './types';

export const severityMeta: Record<Severity, { label: string; text: string; bg: string; border: string; dot: string }> = {
  critical: { label: 'Critical', text: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/30', dot: 'bg-red-400' },
  high: { label: 'High', text: 'text-orange-400', bg: 'bg-orange-500/10', border: 'border-orange-500/30', dot: 'bg-orange-400' },
  medium: { label: 'Medium', text: 'text-yellow-400', bg: 'bg-yellow-500/10', border: 'border-yellow-500/30', dot: 'bg-yellow-400' },
  low: { label: 'Low', text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', dot: 'bg-emerald-400' },
};

export const statusMeta: Record<string, { label: string; text: string; bg: string; border: string; dot: string }> = {
  passed: { label: 'Passed', text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', dot: 'bg-emerald-400' },
  success: { label: 'Success', text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', dot: 'bg-emerald-400' },
  failed: { label: 'Failed', text: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/30', dot: 'bg-red-400' },
  running: { label: 'Running', text: 'text-blue-400', bg: 'bg-blue-500/10', border: 'border-blue-500/30', dot: 'bg-blue-400' },
  queued: { label: 'Queued', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' },
  warning: { label: 'Warning', text: 'text-yellow-400', bg: 'bg-yellow-500/10', border: 'border-yellow-500/30', dot: 'bg-yellow-400' },
  blocked: { label: 'Blocked', text: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/30', dot: 'bg-red-400' },
  waiting: { label: 'Action needed', text: 'text-yellow-400', bg: 'bg-yellow-500/10', border: 'border-yellow-500/30', dot: 'bg-yellow-400' },
  pending: { label: 'Pending', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' },
  error: { label: 'Error', text: 'text-orange-400', bg: 'bg-orange-500/10', border: 'border-orange-500/30', dot: 'bg-orange-400' },
  cancelled: { label: 'Cancelled', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' },
  skipped: { label: 'Skipped', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' },
  unscanned: { label: 'Not scanned', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' },
};

export const pipelineStatusMeta: Record<PipelineStatus, (typeof statusMeta)[string]> = {
  scanning: { ...statusMeta.running, label: 'Scanning' },
  blocked: statusMeta.blocked,
  approval: { ...statusMeta.waiting, label: 'Awaiting approval' },
  production: { ...statusMeta.waiting, label: 'Ready to release' },
  released: { ...statusMeta.passed, label: 'Released' },
  rejected: { ...statusMeta.failed, label: 'Rejected' },
  cancelled: { ...statusMeta.cancelled, label: 'Closed' },
};

export const jobMeta: Record<Job['status'], (typeof statusMeta)[string]> = {
  queued: statusMeta.queued,
  running: statusMeta.running,
  done: { ...statusMeta.passed, label: 'Done' },
  failed: statusMeta.failed,
  cancelled: statusMeta.cancelled,
};

export const isJobActive = (job: Job | null) => job?.status === 'queued' || job?.status === 'running';

export const agentStatusMeta: Record<AgentStatus, (typeof statusMeta)[string]> = {
  awaiting: { ...statusMeta.waiting, label: 'Needs authorization' },
  approved: { ...statusMeta.running, label: 'Authorized' },
  running: statusMeta.running,
  done: { ...statusMeta.passed, label: 'Done' },
  failed: statusMeta.failed,
  declined: { ...statusMeta.cancelled, label: 'Declined' },
};

export const healthMeta: Record<HealthStatus, (typeof statusMeta)[string]> = {
  ok: { ...statusMeta.passed, label: 'Healthy' },
  warning: { ...statusMeta.warning, label: 'Needs attention' },
  down: { ...statusMeta.failed, label: 'Not working' },
  off: { ...statusMeta.cancelled, label: 'Not set up' },
  unknown: { ...statusMeta.cancelled, label: 'Unknown' },
};

export const dockerMeta: Record<DockerState, (typeof statusMeta)[string]> = {
  connected: { ...statusMeta.passed, label: 'Connected' },
  unavailable: { ...statusMeta.failed, label: 'Not reachable' },
  revoked: { ...statusMeta.warning, label: 'New key needed' },
  disconnected: { ...statusMeta.cancelled, label: 'Not connected' },
  off: { ...statusMeta.cancelled, label: 'Not set up' },
  unknown: { ...statusMeta.cancelled, label: 'Unknown' },
};

/** Personal accounts and organizations. */
export const githubMeta: Record<'active' | 'revoked' | 'suspended' | 'removed', (typeof statusMeta)[string]> = {
  active: { ...statusMeta.passed, label: 'Connected' },
  revoked: { ...statusMeta.warning, label: 'Access ended' },
  suspended: { ...statusMeta.warning, label: 'Suspended' },
  removed: { ...statusMeta.failed, label: 'Uninstalled' },
};

/** Docker's own states and health results. */
export const containerMeta: Record<string, (typeof statusMeta)[string]> = {
  running: { ...statusMeta.passed, label: 'Running' },
  healthy: { ...statusMeta.passed, label: 'Running, healthy' },
  starting: { ...statusMeta.running, label: 'Starting' },
  unhealthy: { ...statusMeta.failed, label: 'Unhealthy' },
  restarting: { ...statusMeta.error, label: 'Restarting' },
  paused: { ...statusMeta.warning, label: 'Paused' },
  exited: { ...statusMeta.cancelled, label: 'Stopped' },
  created: { ...statusMeta.cancelled, label: 'Not started' },
  removing: { ...statusMeta.cancelled, label: 'Being removed' },
  dead: { ...statusMeta.failed, label: 'Dead' },
};

export const remediationMeta: Record<RemediationStatus, (typeof statusMeta)[string]> = {
  unresolved: { ...statusMeta.failed, label: 'Open' },
  'in-progress': { ...statusMeta.warning, label: 'In Progress' },
  'pending-approval': { label: 'Pending Approval', text: 'text-violet-300', bg: 'bg-violet-500/10', border: 'border-violet-500/30', dot: 'bg-violet-400' },
  approved: { ...statusMeta.passed, label: 'Approved' },
  rejected: { ...statusMeta.error, label: 'Rejected' },
  resolved: { ...statusMeta.cancelled, label: 'Resolved' },
};

export const approvalStates: { value: ApprovalState; label: string }[] = [
  { value: 'pending', label: 'All pending' }, { value: 'overdue', label: 'Overdue' }, { value: 'escalated', label: 'Escalated' },
];

/** How a scan began, after "Security scan of …,". */
export const triggerText: Record<Scan['trigger'], string> = {
  manual: 'started by hand', push: 'started by a push', pull_request: 'started by a pull request', schedule: 'started by its schedule', ci: 'started by a build server',
};
