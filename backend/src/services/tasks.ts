import type { Types } from 'mongoose';
import { Finding, Membership, Repository, User } from '../models/index.js';
import { conflict, notFound } from '../utils/errors.js';
import { logActivity } from './activity.js';
import { notify } from './closures.js';
import { isUnshared, logName, requireShared } from './visibility.js';

export interface TaskInput { member: string | null; note: string; dueOn: string | null }

/** Gives a finding to one person, with instructions and a date if wanted. It does not change how the finding is closed. */
export async function assignFinding(id: string, input: TaskInput, actor: { workspace: Types.ObjectId; user: Types.ObjectId }) {
  const { workspace, user } = actor;
  const member = input.member ? await Membership.findOne({ _id: input.member, workspace }).lean() : null;
  if (input.member && !member) throw notFound('Member');
  if (member?.role === 'Viewer') throw conflict('Viewers cannot work on findings. Choose a developer or an admin.');
  if (member?.active === false) throw conflict('This person was deactivated. Choose somebody else.');
  const known = await Finding.findOne({ _id: id, workspace }).select('repository').lean();
  if (!known) throw notFound('Finding');
  const repository = await Repository.findById(known.repository).select('owner name shared').lean();
  if (member && !member.user.equals(user)) requireShared(repository, 'A task cannot be given to');
  const nameOf = async (who: Types.ObjectId) => (await User.findById(who).select('name').lean())?.name ?? 'Unknown';
  const [assigneeName, assignedBy] = await Promise.all([member && nameOf(member.user), nameOf(user)]);
  const task = member && { assignee: member.user, assigneeName, note: input.note, dueOn: input.dueOn, assignedBy, assignedAt: new Date() };
  const finding = await Finding.findOneAndUpdate(
    { _id: id, workspace, status: { $ne: 'ignored' }, 'remediation.status': { $nin: ['approved', 'resolved'] } },
    { $set: { 'remediation.task': task } }, { returnDocument: 'after' },
  ).lean();
  if (!finding) throw conflict('This finding is already closed.');
  if (member && !member.user.equals(user)) {
    await notify(workspace, [member.user], finding, 'A vulnerability was assigned to you', `${assignedBy} assigned you: ${finding.title}${input.dueOn ? `. Due ${input.dueOn}` : ''}`);
  }
  await logActivity(workspace, user, { type: 'vulnerability', action: member ? `assigned to ${assigneeName}` : 'removed the assignment of', target: repository && isUnshared(repository) ? `a finding in ${logName(repository)}` : finding.title.slice(0, 280) });
  return finding;
}
