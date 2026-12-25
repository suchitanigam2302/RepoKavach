import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { Invite, Membership, Notification, openInvite, Organization, OrganizationMembership, Repository, User } from '../models/index.js';
import { plans, type PlanId } from '../models/plans.js';
import { isActive } from '../models/shared.js';
import { ApiError, notFound } from '../utils/errors.js';
import { sendMail } from './mailer.js';

/** What an organization uses, and the limits of its plan. A lower plan never takes anything away: it only stops new things. */
const refuse = (plan: PlanId, what: string) => new ApiError(403, 'plan_limit', `The ${plans[plan].label} plan of your organization includes ${what}. An Owner can see the usage under Plan & Usage.`);
export const isPlanLimit = (err: unknown): err is ApiError => err instanceof ApiError && err.code === 'plan_limit';

const planOf = async (organization: Types.ObjectId) => (await Organization.findById(organization).select('plan').lean())?.plan ?? 'unlimited';
const monthOf = (now: Date) => now.toISOString().slice(0, 7);

const membersOf = (organization: Types.ObjectId) => OrganizationMembership.countDocuments({ organization, ...isActive });
/** Unshared repositories are not counted: that they exist is their owner's business. They have a limit of their own, per person. */
const sharedOf = (organization: Types.ObjectId) => Repository.countDocuments({ organization, shared: { $ne: false } });

/** Before somebody new joins. `invited`: the address that is invited. Open invitations then count as well. */
export async function requireMemberRoom(organization: Types.ObjectId, invited?: string) {
  const plan = await planOf(organization);
  const limit = plans[plan].members;
  if (limit === null) return;
  const waiting = invited ? (await Invite.distinct('email', { organization, email: { $ne: invited }, ...openInvite() })) as string[] : [];
  // Members who are invited to one more workspace are counted already.
  const known = waiting.length ? await OrganizationMembership.countDocuments({ organization, ...isActive, user: { $in: (await User.distinct('_id', { email: { $in: waiting } })) as Types.ObjectId[] } }) : 0;
  if ((await membersOf(organization)) + waiting.length - known >= limit) throw refuse(plan, `${limit} members`);
}

export async function requireRepositoryRoom(organization: Types.ObjectId, unsharedOf?: Types.ObjectId) {
  const plan = await planOf(organization);
  const limit = plans[plan].repositories;
  if (limit === null) return;
  const used = unsharedOf ? await Repository.countDocuments({ organization, shared: false, githubUser: unsharedOf }) : await sharedOf(organization);
  if (used >= limit) throw refuse(plan, unsharedOf ? `${limit} unshared repositories per person` : `${limit} repositories`);
}

/** Counts one more scan of this month, or refuses it. Deleting a repository does not give its scans back. */
export async function countScan(organization: Types.ObjectId, now = new Date()) {
  const month = monthOf(now);
  await Organization.updateOne({ _id: organization, 'usage.month': { $ne: month } }, { $set: { usage: { month, scans: 0 } } });
  const plan = await planOf(organization);
  const limit = plans[plan].scansPerMonth;
  const after = await Organization.findOneAndUpdate({ _id: organization, 'usage.month': month, ...(limit !== null && { 'usage.scans': { $lt: limit } }) }, { $inc: { 'usage.scans': 1 } }, { returnDocument: 'after' }).lean();
  if (!after) throw refuse(plan, `${limit} scans per month`);
  if (after.usage?.scans === limit) await tellOwners(organization, `Your organization has used all ${limit} scans of its ${plans[plan].label} plan for this month. New scans, scheduled ones included, start again next month or with a larger plan.`);
}

async function tellOwners(organization: Types.ObjectId, message: string) {
  const owners = await OrganizationMembership.find({ organization, role: 'Owner', ...isActive }).lean();
  for (const { user } of owners) {
    const [place, person] = await Promise.all([Membership.findOne({ organization, user }).sort({ lastActiveAt: -1 }).lean(), User.findById(user).select('email').lean()]);
    if (place) await Notification.create({ workspace: place.workspace, user, kind: 'system', title: 'All scans of this month are used', message, link: '/organization/plan' });
    if (person) await sendMail({ to: person.email, subject: 'RepoKavach: all scans of this month are used', text: `${message}\n${env.APP_URL}/organization/plan` });
  }
}

export async function usageOf(organization: Types.ObjectId, now = new Date()) {
  const [found, members, invited, repositories] = await Promise.all([
    Organization.findById(organization).select('plan usage').lean(), membersOf(organization), Invite.countDocuments({ organization, ...openInvite(now) }), sharedOf(organization),
  ]);
  if (!found) throw notFound('Organization');
  return {
    plan: found.plan ?? 'unlimited', plans: Object.entries(plans).map(([id, p]) => ({ id, ...p })),
    usage: { members, invited, repositories, scans: found.usage?.month === monthOf(now) ? found.usage.scans : 0 },
    resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  };
}
