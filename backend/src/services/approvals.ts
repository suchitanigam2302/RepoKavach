import type { InferSchemaType, Types } from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { ApprovalReminder, Membership, Notification, User, Workspace } from '../models/index.js';
import { isActive, type approvalSettings, type deadlineSchema } from '../models/shared.js';
import { logActivity } from './activity.js';
import { alertIntegrations } from './integrations.js';
import { sendMail } from './mailer.js';

/** Deadlines, reminders and escalation, shared by closure evidence and pipeline approvals. */
export type ApprovalSettings = InferSchemaType<typeof approvalSettings>;
export type Deadline = InferSchemaType<typeof deadlineSchema>;
export type Step = 'reminder' | 'overdue' | 'escalated';
export const approvalStates = ['pending', 'overdue', 'escalated'] as const;
const HOUR = 60 * 60_000;

export async function settingsOf(workspace: Types.ObjectId): Promise<ApprovalSettings> {
  const found = await Workspace.findById(workspace).select('approvals'); // not lean: fills in the defaults of older workspaces
  return found!.toObject().approvals as ApprovalSettings;
}

export async function newDeadline(workspace: Types.ObjectId, kind: 'critical' | 'high' | 'medium' | 'low' | 'pipeline', now = new Date()): Promise<Deadline> {
  const s = await settingsOf(workspace);
  const hours = { critical: s.criticalHours, high: s.highHours, medium: s.otherHours, low: s.otherHours, pipeline: s.pipelineHours }[kind];
  return { dueAt: new Date(now.getTime() + hours * HOUR), lastAt: now, level: 0, overdueAt: null, escalatedAt: null };
}

/** What has to be sent now. After downtime this is one message, not one for every reminder that was missed. */
export function nextStep(d: Deadline, s: ApprovalSettings, levels: number, now: Date): Step | null {
  const passed = (from: Date, hours: number) => now.getTime() >= from.getTime() + hours * HOUR;
  if (now < d.dueAt) return passed(d.lastAt, s.reminderHours) ? 'reminder' : null;
  if (!d.overdueAt) return 'overdue';
  if (s.escalate && d.level < levels - 1 && (!d.escalatedAt || passed(d.escalatedAt, s.escalationHours))) return 'escalated';
  return passed(d.lastAt, s.reminderHours) ? 'overdue' : null;
}

export const afterStep = (d: Deadline, step: Step, now: Date): Deadline => ({
  ...d, lastAt: now, ...(step === 'overdue' && { overdueAt: d.overdueAt ?? now }), ...(step === 'escalated' && { escalatedAt: now, level: d.level + 1 }),
});

/** Everyone above this person in the reporting line, nearest first. */
export function managersOf<M extends { _id: Types.ObjectId; reportsTo?: Types.ObjectId | null }>(members: M[], from?: M): M[] {
  const above: M[] = [];
  for (let member = from; member?.reportsTo;) {
    const manager = members.find((m) => m._id.equals(member!.reportsTo!));
    if (!manager || above.includes(manager)) break;
    above.push(manager);
    member = manager;
  }
  return above;
}

const titles: Record<Step, string> = { reminder: 'Approval still pending', overdue: 'Approval overdue', escalated: 'Approval escalated to you' };

/** Stores one reminder and sends it: in the app, by email and, when a deadline is first missed or escalated, to connected tools. */
export async function sendReminder(r: {
  workspace: Types.ObjectId; repository: Types.ObjectId; subject: { finding: Types.ObjectId } | { pipeline: Types.ObjectId };
  step: Step; first: boolean; level: string; users: Types.ObjectId[]; dueAt: Date; what: string; link: string; type: 'vulnerability' | 'scan';
}) {
  // Only current members: somebody who left or was deactivated must not receive details any more.
  const members = await Membership.find({ workspace: r.workspace, user: { $in: r.users }, ...isActive }).select('user').lean();
  const users = await User.find({ _id: { $in: members.map((m) => m.user) } }).lean();
  if (!users.length) return; // nobody can decide yet; the app says so on the finding
  const what = r.what.slice(0, 850);
  const message = `${what}. ${r.step === 'reminder' ? 'Due' : 'Was due'} ${r.dueAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.`;
  await ApprovalReminder.create({ workspace: r.workspace, repository: r.repository, ...r.subject, kind: r.step, level: r.level, recipients: users.map((u) => u.name), dueAt: r.dueAt });
  await Notification.insertMany(users.map((u) => ({ workspace: r.workspace, user: u._id, kind: 'system', title: titles[r.step], message, link: r.link })));
  const text = `${message}\n${env.APP_URL}${r.link}`;
  await Promise.all(users.filter((u) => u.preferences?.notify?.approvals !== false).map((u) => sendMail({ to: u.email, subject: `RepoKavach: ${titles[r.step]}`, text })));
  if (r.step === 'reminder' || !r.first) return;
  await logActivity(r.workspace, null, { type: r.type, action: r.step === 'overdue' ? 'marked as overdue the approval of' : `escalated to ${r.level} the approval of`, target: what.slice(0, 280) });
  await alertIntegrations(r.workspace, { title: r.step === 'overdue' ? titles.overdue : `Approval escalated to ${r.level}`, text, important: true })
    .catch((err) => logger.error({ err }, 'Could not alert integrations'));
}

/** Selects waiting approvals by state. `path` is where the deadline is stored. */
export const inState = (path: string, state: (typeof approvalStates)[number], now = new Date()) =>
  state === 'overdue' ? { [`${path}.dueAt`]: { $lte: now } } : state === 'escalated' ? { [`${path}.escalatedAt`]: { $ne: null } } : {};

export const presentDeadline = (d?: Deadline | null) => d ? { dueAt: d.dueAt, overdue: d.dueAt <= new Date(), escalated: Boolean(d.escalatedAt) } : null;

export const remindersFor = async (subject: { finding: Types.ObjectId } | { pipeline: Types.ObjectId }) =>
  (await ApprovalReminder.find(subject).sort({ _id: -1 }).limit(50).lean()).map((r) => ({ at: r.createdAt, kind: r.kind, level: r.level, recipients: r.recipients, dueAt: r.dueAt }));
