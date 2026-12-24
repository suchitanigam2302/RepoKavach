import { Schema } from 'mongoose';

export const severities = ['critical', 'high', 'medium', 'low'] as const;
/** Findings of these severities need approved closure evidence before production. */
export const mandatorySeverities = ['critical', 'high'] as const;
/** resolved = closed by a scan or by hand, which is only possible for findings that need no approval. */
export const remediationStatuses = ['unresolved', 'in-progress', 'pending-approval', 'approved', 'rejected', 'resolved'] as const;
export const roles = ['Admin', 'Developer', 'Viewer'] as const;
export const securityEvents = [
  'sign-in', 'sign-in-blocked', 'sign-out', 'session-replay', 'password-change', 'password-reset-request', 'password-reset',
  'two-factor-enable', 'two-factor-disable', 'recovery-code', 'email-change',
] as const;
/** image needs a Docker image linked to the repository, see `modulesFor`. */
export const scanModules = ['sast', 'sca', 'secrets', 'iac', 'image'] as const;
/** Every check that applies to a repository. Pipelines need all of them. */
export const modulesFor = (repository?: { image?: string | null } | null) => scanModules.filter((m) => m !== 'image' || repository?.image);

export const ref = (model: string) => ({ type: Schema.Types.ObjectId, ref: model, required: true as const });

/** Every record a customer owns carries this, and every query must filter on it. */
export const workspaceRef = ref('Workspace');

const count = { type: Number, default: 0, min: 0 };
export const severityCounts = { critical: count, high: count, medium: count, low: count };

const hours = (value: number) => ({ type: Number, default: value, min: 1, max: 720 });
/** How long approvals may take, per workspace. */
export const approvalSettings = new Schema({
  criticalHours: hours(24), highHours: hours(48), otherHours: hours(72), // closure evidence, by severity
  pipelineHours: hours(24),
  reminderHours: hours(12), // between two reminders
  escalate: { type: Boolean, default: true },
  escalationHours: hours(24), // how long each higher level gets before the next one
}, { _id: false });

/** The clock of one approval that is waiting. A new request starts a new one. */
export const deadlineSchema = new Schema({
  dueAt: { type: Date, required: true },
  lastAt: { type: Date, required: true }, // when the approvers last heard about it
  level: { type: Number, default: 0 }, // how often it moved up
  overdueAt: { type: Date, default: null }, // when they were told it is overdue
  escalatedAt: { type: Date, default: null },
}, { _id: false });

export const text = (maxlength = 200) => ({ type: String, required: true as const, trim: true, maxlength });
