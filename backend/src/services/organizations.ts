import { Types, type InferSchemaType } from 'mongoose';
import { env } from '../config/env.js';
import {
  AgentConversation, ApiKey, Finding, GithubOrganization, Integration, Invite, Job, Membership, Notification, Organization, OrganizationMembership, Policy, Report, Repository, Session, User, Workspace,
} from '../models/index.js';
import { hasOwnPermissions, isActive, organizationRoleFor, permissionsOf, type organizationPermissions, type organizationRoles, type roles } from '../models/shared.js';
import { inOrganization } from '../models/tenant.js';
import { hashToken, randomToken } from '../utils/crypto.js';
import { conflict, forbidden, notFound } from '../utils/errors.js';
import { isDuplicate } from './accounts.js';
import { logActivity } from './activity.js';
import { disconnectAccount } from './githubAccess.js';
import { sendMail } from './mailer.js';
import { requireMemberRoom } from './plans.js';
import { cancelScan, removeRepository } from './scans.js';

/** Organizations, their workspaces, and who belongs to them. Used by routes/team.ts for one workspace and by routes/organization.ts for the whole organization. */
export type Role = (typeof roles)[number];
export type OrganizationRole = (typeof organizationRoles)[number];
export type Permission = (typeof organizationPermissions)[number];
/** Somebody who changes something, in the organization they are signed in to. */
export interface Manager { organization: Types.ObjectId; user: Types.ObjectId; organizationRole: OrganizationRole; permissions: readonly Permission[]; workspace: Types.ObjectId }
type OrganizationMembershipDoc = InferSchemaType<typeof OrganizationMembership.schema> & { _id: Types.ObjectId };
type MembershipDoc = InferSchemaType<typeof Membership.schema> & { _id: Types.ObjectId };
type InviteDoc = InferSchemaType<typeof Invite.schema> & { _id: Types.ObjectId };

const emailOf = async (user: Types.ObjectId) => (await User.findById(user).select('email').lean())?.email ?? 'a member';

// Creating -----------------------------------------------------------------------------------------

const MAX_OWN = 3;
/** A new organization with its first workspace. Whoever creates it is the Owner, and admin of that workspace. */
export async function createOrganization(user: Types.ObjectId, name: string, workspaceName: string) {
  // Otherwise anyone could get around the limits of a plan with more and more organizations.
  if (env.DEFAULT_PLAN !== 'unlimited' && (await Organization.countDocuments({ createdBy: user, plan: env.DEFAULT_PLAN })) >= MAX_OWN) throw conflict(`You can create ${MAX_OWN} organizations with the plan for new customers.`);
  const organization = await Organization.create({ name, createdBy: user, plan: env.DEFAULT_PLAN });
  return inOrganization(organization._id, async () => {
    try {
      await OrganizationMembership.create({ organization: organization._id, user, role: 'Owner' });
      return await createWorkspace(organization._id, user, workspaceName);
    } catch (err) { // undo a half-finished one
      await OrganizationMembership.deleteMany({ organization: organization._id });
      await Organization.deleteOne({ _id: organization._id });
      throw err;
    }
  });
}

export async function createWorkspace(organization: Types.ObjectId, user: Types.ObjectId, name: string) {
  const workspace = await Workspace.create({ organization, name });
  try {
    await Membership.create({ workspace: workspace._id, user, role: 'Admin' });
  } catch (err) {
    await workspace.deleteOne();
    throw err;
  }
  return workspace._id;
}

/** Only an empty workspace can be deleted, so this never destroys results. Its activity log stays in the database: entries are never removed. */
export async function deleteWorkspace(actor: Manager, id: string) {
  const workspace = await Workspace.findOne({ _id: id, organization: actor.organization }).lean();
  if (!workspace) throw notFound('Workspace');
  if (workspace._id.equals(actor.workspace)) throw conflict('You are working in this workspace. Switch to another one first.');
  const where = { workspace: workspace._id };
  if (await Repository.exists(where) || await Membership.exists({ ...where, user: { $ne: actor.user } })) throw conflict('Only an empty workspace can be deleted. Remove its repositories and its other members first.');
  await disconnectAccount(workspace._id, actor.user);
  await Workspace.deleteOne({ _id: workspace._id });
  await Promise.all([
    Membership.deleteMany(where), Invite.deleteMany(where), Session.deleteMany(where), Policy.deleteMany(where), Integration.deleteMany(where), ApiKey.deleteMany(where), GithubOrganization.deleteMany(where),
    Notification.deleteMany(where), Report.deleteMany(where), Job.deleteMany(where), AgentConversation.deleteMany(where),
  ]);
  return workspace.name;
}

// Who may do what ----------------------------------------------------------------------------------

/** Nobody gives more than they have themselves, and only an Owner makes somebody Admin or Owner. */
export const mayAssign = (actor: Manager, role: OrganizationRole) =>
  actor.organizationRole === 'Owner' || (role !== 'Owner' && role !== 'Admin' && permissionsOf({ role }).every((p) => actor.permissions.includes(p)));
function requireAssignable(actor: Manager, role: OrganizationRole) {
  if (!mayAssign(actor, role)) throw forbidden(`Only an Owner of the organization can make somebody ${role}.`);
}

/** Owners manage everybody. The others manage only people who help to run nothing. */
export const mayManage = (actor: Manager, m: Pick<OrganizationMembershipDoc, 'role' | 'permissions'>) =>
  actor.organizationRole === 'Owner' || (m.role !== 'Owner' && m.role !== 'Admin' && !permissionsOf(m).includes('members'));

/** A Viewer of the organization is read-only everywhere. requireAuth makes sure of it as well. */
function requireWithin(organizationRole: OrganizationRole, role: Role) {
  if (organizationRole === 'Viewer' && role !== 'Viewer') throw conflict('This person is a Viewer in the organization, which is read-only in every workspace. Change their organization role first.');
}

export async function requireNotDeactivated(organization: Types.ObjectId, user: Types.ObjectId) {
  if (await OrganizationMembership.exists({ organization, user, active: false })) throw conflict('This person was deactivated in the organization. An Owner or Admin has to activate them again.');
}

/** Everybody in these workspaces, and in the one the change was made from, can see it. */
async function logMember(actor: Manager, workspaces: Types.ObjectId[], action: string, target: string) {
  for (const id of new Set([actor.workspace, ...workspaces].map(String))) await logActivity(new Types.ObjectId(id), actor.user, { type: 'team', action, target });
}

// Inviting -----------------------------------------------------------------------------------------

export const inviteDays = [1, 3, 7, 14, 30] as const;
const DAY = 24 * 60 * 60_000;
const KEEP_EXPIRED = 30 * DAY; // time to notice it and send another

/** Invites somebody to a workspace. That also makes them a member of the organization once they accept. `again`: an earlier invitation is sent once more. */
export async function invite(actor: Manager, workspace: Types.ObjectId, person: { name: string; email: string; role: Role; organizationRole?: OrganizationRole }, days: number = 7, again = false) {
  const organizationRole = person.organizationRole ?? organizationRoleFor(person.role);
  if (person.organizationRole) requireAssignable(actor, person.organizationRole); // otherwise it follows from the workspace, which its admins decide about
  requireWithin(organizationRole, person.role);
  const existing = await User.findOne({ email: person.email }).select('_id').lean();
  if (!existing || !(await OrganizationMembership.exists({ organization: actor.organization, user: existing._id }))) await requireMemberRoom(actor.organization, person.email);
  if (existing) {
    await requireNotDeactivated(actor.organization, existing._id);
    if (await Membership.exists({ workspace, user: existing._id })) throw conflict('That person is already a member.');
    const member = await OrganizationMembership.findOne({ organization: actor.organization, user: existing._id }).lean();
    if (member) requireWithin(member.role, person.role); // accepting does not change the role they have
  }
  const [place, organization] = await Promise.all([Workspace.findById(workspace).lean(), Organization.findById(actor.organization).lean()]);
  if (!place || !organization) throw notFound('Workspace');
  const token = randomToken();
  const ends = Date.now() + days * DAY;
  // Inviting the same address again replaces the earlier link, with every right it gave.
  const created = await Invite.findOneAndUpdate(
    { workspace, email: person.email },
    { ...person, organizationRole, invitedBy: actor.user, tokenHash: hashToken(token), linkExpiresAt: new Date(ends), expiresAt: new Date(ends + KEEP_EXPIRED) },
    { upsert: true, returnDocument: 'after' },
  );
  const emailSent = await sendMail({
    to: person.email, subject: 'You have been invited to RepoKavach',
    text: `You have been invited to join the RepoKavach workspace "${place.name}" of ${organization.name} as ${person.role}.\nAccept within ${days === 1 ? '1 day' : `${days} days`}:\n${env.APP_URL}/accept-invite#${token}`,
  });
  await logActivity(workspace, actor.user, { type: 'team', action: again ? 'sent a new invitation to' : 'invited a new team member', target: `${person.email} (${person.role}, organization role ${organizationRole})` });
  return { id: String(created!._id), emailSent };
}

/** Sends an invitation again with a new link. The old one stops working. */
export async function resendInvite(actor: Manager, id: string, days?: number) {
  const found = await Invite.findOne({ _id: id, organization: actor.organization }).lean();
  if (!found) throw notFound('Invitation');
  const { name, email, role } = found;
  return invite(actor, found.workspace, { name, email, role, organizationRole: found.organizationRole ?? organizationRoleFor(role) }, days, true);
}

export async function withdrawInvite(actor: Manager, id: string) {
  const found = await Invite.findOneAndDelete({ _id: id, organization: actor.organization, ...(actor.organizationRole !== 'Owner' && { organizationRole: { $nin: ['Owner', 'Admin'] } }) }).lean();
  if (!found) throw notFound('Invitation');
  await logActivity(found.workspace, actor.user, { type: 'team', action: 'withdrew the invitation of', target: found.email });
}

/** Joins the workspace of an invitation that was just claimed. A role in the organization that somebody already has stays as it is. */
export async function join(i: InviteDoc, user: Types.ObjectId) {
  await inOrganization(i.organization, async () => {
    await requireNotDeactivated(i.organization, user);
    try { await OrganizationMembership.create({ organization: i.organization, user, role: i.organizationRole }); } catch (err) { if (!isDuplicate(err)) throw err; }
    const viewer = (await roleIn(i.organization, user)) === 'Viewer'; // may have changed since they were invited
    const role = viewer ? 'Viewer' : i.role;
    await Membership.create({ workspace: i.workspace, user, role });
    await logActivity(i.workspace, user, { type: 'team', action: 'accepted an invitation and joined the workspace as', target: role });
  });
}

// Changing and removing ----------------------------------------------------------------------------

const roleIn = async (organization: Types.ObjectId, user: Types.ObjectId) => (await OrganizationMembership.findOne({ organization, user }).lean())?.role;

/** Only an Owner may change what an Owner may do, wherever that is. An admin of a workspace could otherwise lock them out. */
export async function requireNotOwner(actor: Manager, user: Types.ObjectId) {
  if (actor.organizationRole !== 'Owner' && !actor.user.equals(user) && (await roleIn(actor.organization, user)) === 'Owner') throw forbidden('Only an Owner of the organization can change another Owner.');
}

/** For changes to one member. `self`: also allowed for oneself. */
export function requireBelow(actor: Manager, m: OrganizationMembershipDoc, self = false) {
  if (!mayManage(actor, m) && !(self && actor.user.equals(m.user))) throw forbidden('Only an Owner of the organization can change people who help to run it.');
}

export async function findMember(actor: Manager, id: string) {
  const member = await OrganizationMembership.findOne({ _id: id, organization: actor.organization }).lean();
  if (!member) throw notFound('Member');
  return member;
}

/** Changes a member only if nobody else did since their rights were checked. */
async function changeMember(before: OrganizationMembershipDoc & { updatedAt?: Date }, set: Partial<Pick<OrganizationMembershipDoc, 'role' | 'permissions' | 'active'>>) {
  const { matchedCount } = await OrganizationMembership.updateOne({ _id: before._id, updatedAt: before.updatedAt }, { $set: set });
  if (!matchedCount) throw conflict('Somebody else has just changed this member. Please look again.');
}
const restoreMember = ({ _id, role, permissions, active }: OrganizationMembershipDoc) => OrganizationMembership.updateOne({ _id }, { $set: { role, permissions, active } });

const hasAdmin = (workspace: Types.ObjectId, without?: Types.ObjectId) => Membership.exists({ workspace, role: 'Admin', ...isActive, ...(without && { user: { $ne: without } }) });

/** Somebody whose admin roles are about to end must not be the only admin anywhere. */
async function requireOtherAdmins(memberships: MembershipDoc[]) {
  for (const m of memberships.filter((x) => x.role === 'Admin')) {
    if (await hasAdmin(m.workspace, m.user)) continue;
    const place = await Workspace.findById(m.workspace).select('name').lean();
    throw conflict(`${place?.name ?? 'A workspace'} has no other active admin. Give somebody else that role first.`);
  }
}

/** Runs the change, then puts it back if it left the workspace without an admin. */
async function keepAnAdmin(workspace: Types.ObjectId, undo: () => Promise<unknown>) {
  if (await hasAdmin(workspace)) return;
  await undo();
  throw conflict('A workspace needs at least one active admin.');
}

export async function changeRole(actor: Manager, membership: MembershipDoc, role: Role) {
  requireWithin((await roleIn(membership.organization, membership.user)) ?? 'Viewer', role);
  const before = await Membership.findOneAndUpdate({ _id: membership._id, workspace: membership.workspace }, { role }).lean();
  if (!before) throw notFound('Member');
  await keepAnAdmin(before.workspace, () => Membership.updateOne({ _id: before._id }, { role: before.role }));
  await logActivity(before.workspace, actor.user, { type: 'team', action: 'changed the role of', target: `${await emailOf(before.user)} to ${role}` });
}

/** Gives a member of the organization access to one more workspace. */
export async function grantAccess(actor: Manager, workspace: Types.ObjectId, member: OrganizationMembershipDoc, role: Role) {
  const { user } = member;
  if (member.active === false) throw conflict('Activate this person first.');
  requireWithin(member.role, role);
  try { await Membership.create({ workspace, user, role }); } catch (err) { if (isDuplicate(err)) throw conflict('That person is already a member.'); throw err; }
  await logActivity(workspace, actor.user, { type: 'team', action: 'gave access to this workspace to', target: `${await emailOf(user)} (${role})` });
}

/** Ends somebody's access to one workspace, and their membership of the organization if this was their last one. `leaving`: they are being removed from the organization itself. */
export async function removeFromWorkspace(actor: Manager, membership: MembershipDoc, leaving = false) {
  const { organization, workspace, user } = membership;
  const last = !(await Membership.exists({ organization, user, workspace: { $ne: workspace } }));
  if (last && !leaving) {
    const member = await OrganizationMembership.findOne({ organization, user }).lean();
    if (member && (member.active === false || permissionsOf(member).some((p) => p !== 'security'))) {
      throw conflict(member.active === false ? 'This is their only workspace, and they are deactivated. Remove them from the organization instead.' : 'This is their only workspace, and they help to run the organization. Change their organization role first.');
    }
  }
  const removed = await Membership.findOneAndDelete({ _id: membership._id, workspace }).lean();
  if (!removed) throw notFound('Member');
  await keepAnAdmin(workspace, () => Membership.create(removed));
  await Session.deleteMany({ user, workspace });
  // Their GitHub permission leaves with them, and so does what they never shared. Shared repositories stay without access until somebody adds them again.
  await disconnectAccount(workspace, user);
  for (const { _id } of await Repository.find({ workspace, githubUser: user, shared: false }).select('_id').lean()) {
    await cancelScan({ repository: _id });
    await removeRepository(_id);
  }
  await Finding.updateMany({ workspace, 'remediation.task.assignee': user }, { $set: { 'remediation.task': null } });
  await Membership.updateMany({ workspace, reportsTo: removed._id }, { reportsTo: removed.reportsTo ?? null }); // close the gap in the reporting line
  if (last && !leaving) await OrganizationMembership.deleteOne({ organization, user, role: { $nin: ['Owner', 'Admin'] } });
  await logActivity(workspace, actor.user, { type: 'team', action: 'removed', target: await emailOf(user) });
}

/** Runs the change, then puts it back if it left the organization without an owner. */
async function keepAnOwner(organization: Types.ObjectId, undo: () => Promise<unknown>) {
  if (await OrganizationMembership.exists({ organization, role: 'Owner', ...isActive })) return;
  await undo();
  throw conflict('An organization needs at least one active Owner. Make somebody else an Owner first.');
}

/** The new role brings its own permissions. */
export async function changeOrganizationRole(actor: Manager, id: string, role: OrganizationRole) {
  const before = await findMember(actor, id);
  requireBelow(actor, before);
  requireAssignable(actor, role);
  if (before.role === role) return;
  const { organization } = actor;
  const { user } = before;
  const lowered = role === 'Viewer' ? await Membership.find({ organization, user, role: { $ne: 'Viewer' } }).lean() : [];
  if (before.active !== false) await requireOtherAdmins(lowered);
  await changeMember(before, { role, permissions: null });
  await keepAnOwner(organization, () => restoreMember(before));
  for (const m of lowered) await changeRole(actor, m, 'Viewer');
  // Somebody who is no Owner any more must not leave a way back.
  if (before.role === 'Owner') await Invite.deleteMany({ organization, invitedBy: user, organizationRole: { $in: ['Owner', 'Admin'] } });
  await logMember(actor, await workspacesWith(actor, user), 'changed the organization role of', `${await emailOf(user)} from ${before.role} to ${role}`);
}

const workspacesWith = (actor: Manager, user: Types.ObjectId) => Membership.distinct('workspace', { organization: actor.organization, user }) as Promise<Types.ObjectId[]>;

/** Owners only, see the route. Null gives back what comes with the role. */
export async function changePermissions(actor: Manager, id: string, permissions: Permission[] | null) {
  const before = await findMember(actor, id);
  if (!hasOwnPermissions(before.role)) throw conflict(before.role === 'Owner' ? 'Owners always have every permission.' : 'Viewers are read-only. Give them another role first.');
  await changeMember(before, { permissions });
  await logMember(actor, await workspacesWith(actor, before.user), 'changed the organization permissions of', `${await emailOf(before.user)} to ${permissionsOf({ role: before.role, permissions }).join(', ') || 'none'}`);
}

/** Somebody inactive keeps their roles, tasks and results, but is signed out and cannot come back until they are activated. */
export async function setActive(actor: Manager, id: string, active: boolean) {
  const before = await findMember(actor, id);
  requireBelow(actor, before);
  const { organization } = actor;
  const { user } = before;
  if (user.equals(actor.user)) throw conflict('You cannot deactivate yourself.');
  if ((before.active !== false) === active) return;
  const memberships = await Membership.find({ organization, user }).lean();
  const copy = (value: boolean) => Membership.updateMany({ organization, user }, { $set: { active: value } });
  if (active) await requireMemberRoom(organization);
  if (!active) await requireOtherAdmins(memberships);
  await changeMember(before, { active }); // from here on requireAuth refuses or lets them in
  await copy(active);
  if (!active) {
    const undo = async () => { await restoreMember(before); await copy(true); };
    await keepAnOwner(organization, undo);
    for (const m of memberships.filter((x) => x.role === 'Admin')) await keepAnAdmin(m.workspace, undo); // two people may have been deactivated at once
    await endAccess(organization, user, memberships);
  }
  await logMember(actor, memberships.map((m) => m.workspace), active ? 'activated the member' : 'deactivated the member', await emailOf(user));
}

/** What somebody without access must not keep: open sign-ins, invitations that let others in, and scans only they can see. */
async function endAccess(organization: Types.ObjectId, user: Types.ObjectId, memberships: MembershipDoc[]) {
  await Session.deleteMany({ user, workspace: { $in: memberships.map((m) => m.workspace) } });
  await Invite.deleteMany({ organization, invitedBy: user });
  for (const { _id } of await Repository.find({ organization, githubUser: user, shared: false }).select('_id').lean()) await cancelScan({ repository: _id });
}

/** Ends every access to the organization. Nothing happens if a workspace would be left without an admin. */
export async function removeFromOrganization(actor: Manager, id: string) {
  const { organization } = actor;
  const member = await findMember(actor, id);
  requireBelow(actor, member);
  const memberships = await Membership.find({ organization, user: member.user }).lean();
  if (member.active !== false) await requireOtherAdmins(memberships);
  const { deletedCount } = await OrganizationMembership.deleteOne({ _id: member._id, updatedAt: (member as { updatedAt?: Date }).updatedAt });
  if (!deletedCount) throw conflict('Somebody else has just changed this member. Please look again.');
  await keepAnOwner(organization, () => OrganizationMembership.create(member));
  const email = await emailOf(member.user);
  await Invite.deleteMany({ organization, email });
  await endAccess(organization, member.user, memberships);
  for (const m of memberships) await removeFromWorkspace(actor, m, true);
  await logActivity(actor.workspace, actor.user, { type: 'team', action: 'removed from the organization', target: email });
}
