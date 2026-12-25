import mongoose, { type Types } from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  AgentConversation, EmailVerification, GithubAccount, Membership, Notification, Organization, OrganizationMembership, PasswordReset, Session, User, Workspace,
} from '../models/index.js';
import { isActive } from '../models/shared.js';
import { acrossOrganizations, inOrganization } from '../models/tenant.js';
import { conflict } from '../utils/errors.js';
import { logActivity } from './activity.js';
import { disconnectAccount } from './githubAccess.js';
import { sendMail } from './mailer.js';
import { removeFromOrganization, type Manager } from './organizations.js';
import { cancelScan } from './scans.js';

export const GRACE_DAYS = 7;

const ownersOf = async (organization: Types.ObjectId) => User.find({ _id: { $in: await OrganizationMembership.distinct('user', { organization, role: 'Owner', ...isActive }) } }).select('email').lean();
const everyWorkspace = async (actor: Manager, action: string, target: string) => {
  for (const { _id } of await Workspace.find({ organization: actor.organization }).select('_id').lean()) await logActivity(_id, actor.user, { type: 'team', action, target });
};

/** Nothing is deleted yet: for a week every Owner can stop it. */
export async function scheduleDeletion(actor: Manager) {
  const at = new Date(Date.now() + GRACE_DAYS * 86_400_000);
  const before = await Organization.findOneAndUpdate({ _id: actor.organization, 'deletion.at': null }, { $set: { deletion: { at, requestedBy: actor.user } } }).lean();
  if (!before) throw conflict('This organization is already going to be deleted.');
  await everyWorkspace(actor, 'asked to delete the organization', `${before.name}, on ${at.toISOString().slice(0, 10)}`);
  for (const { email } of await ownersOf(actor.organization)) {
    await sendMail({ to: email, subject: `RepoKavach: ${before.name} will be deleted`, text: `The organization ${before.name} will be deleted with everything in it on ${at.toISOString().slice(0, 16).replace('T', ' ')} UTC.\n\nUntil then every Owner can stop this on the page Company Profile:\n${env.APP_URL}/organization/profile` });
  }
  return at;
}

export async function stopDeletion(actor: Manager) {
  const before = await Organization.findOneAndUpdate({ _id: actor.organization, 'deletion.at': { $gt: new Date() } }, { $unset: { deletion: 1 } }).lean();
  if (!before) throw conflict('This organization is not going to be deleted.');
  await everyWorkspace(actor, 'stopped the deletion of the organization', before.name);
}

/** Deletes everything an organization has. The people keep their accounts. Safe to repeat. */
async function purge(organization: Types.ObjectId) {
  await inOrganization(organization, async () => {
    await stopScans(organization);
    for (const a of await GithubAccount.find({ organization }).select('workspace user').lean()) await disconnectAccount(a.workspace, a.user); // GitHub forgets the permission too
  });
  const workspaces = (await Workspace.find({ organization }).select('_id').lean()).map((w) => w._id);
  await Session.deleteMany({ workspace: { $in: workspaces } });
  // Every collection with an `organization`, so that a new one cannot be forgotten. Past mongoose, because the activity log refuses it: it ends only together with its organization.
  const owned = Object.values(mongoose.models).filter((m) => m.schema.path('organization'));
  for (const model of owned.sort((a, b) => Number(a.modelName === 'Workspace') - Number(b.modelName === 'Workspace'))) await model.collection.deleteMany({ organization });
}
async function stopScans(organization: Types.ObjectId) { while (await cancelScan({ organization })); }

/** Deletes the organizations whose week is over. A worker calls this every minute. */
export async function purgeOrganizations(now = new Date()) {
  for (const o of await Organization.find({ 'deletion.at': { $lte: now } }).lean()) {
    try {
      await acrossOrganizations(() => purge(o._id));
      // A scan that was running may still have written something. So the organization itself goes one round later.
      if (o.deletion?.purgedAt) { await Organization.deleteOne({ _id: o._id }); logger.info({ organization: String(o._id) }, 'Organization deleted'); }
      else await Organization.updateOne({ _id: o._id }, { $set: { 'deletion.purgedAt': now } });
    } catch (err) { logger.error({ err, organization: String(o._id) }, 'Could not delete an organization'); }
  }
}

/** What has to happen before somebody can delete their account, and what is deleted with it. */
export const accountDeletion = (user: Types.ObjectId) => acrossOrganizations(async () => {
  const mine = await OrganizationMembership.find({ user }).lean();
  const problems: string[] = [];
  const alone: { id: Types.ObjectId; name: string }[] = [];
  const shared: Types.ObjectId[] = [];
  for (const m of mine) {
    const name = (await Organization.findById(m.organization).select('name').lean())?.name ?? 'An organization';
    if (!(await OrganizationMembership.exists({ organization: m.organization, user: { $ne: user } }))) { alone.push({ id: m.organization, name }); continue; }
    shared.push(m.organization);
    const others = { organization: m.organization, user: { $ne: user }, ...isActive };
    if (m.role === 'Owner' && !(await OrganizationMembership.exists({ ...others, role: 'Owner' }))) problems.push(`You are the only Owner of ${name}. Make somebody else an Owner, or delete the organization first.`);
    for (const place of await Membership.find({ organization: m.organization, user, role: 'Admin' }).lean()) {
      if (!(await Membership.exists({ ...others, workspace: place.workspace, role: 'Admin' }))) problems.push(`The workspace ${(await Workspace.findById(place.workspace).select('name').lean())?.name} of ${name} has no other admin.`);
    }
  }
  return { problems, alone, shared };
});

/** Deletes the account. Organizations where nobody else is go with it. What others need to understand past decisions keeps the name: approvals and the activity log. */
export async function deleteAccount(user: Types.ObjectId) {
  const { problems, alone, shared } = await accountDeletion(user);
  if (problems.length) throw conflict(problems.join(' '));
  for (const organization of shared) await inOrganization(organization, async () => {
    const [member, place] = await Promise.all([OrganizationMembership.findOne({ organization, user }).lean(), Workspace.findOne({ organization }).sort({ _id: 1 }).lean()]);
    if (member && place) await removeFromOrganization({ organization, user, organizationRole: 'Owner', permissions: ['members'], workspace: place._id }, String(member._id));
  });
  for (const { id } of alone) {
    await Organization.updateOne({ _id: id }, { $set: { deletion: { at: new Date(), requestedBy: user, purgedAt: new Date() } } }); // a worker finishes it
    await acrossOrganizations(() => purge(id));
  }
  await acrossOrganizations(() => Promise.all([Session, PasswordReset, EmailVerification, Notification, AgentConversation].map((m) => (m as typeof Session).deleteMany({ user }))));
  await User.deleteOne({ _id: user });
}
