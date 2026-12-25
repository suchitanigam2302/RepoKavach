import type { Types } from 'mongoose';
import { Membership, Organization, OrganizationMembership, User, Workspace } from '../models/index.js';
import { isActive, permissionsOf } from '../models/shared.js';
import { acrossOrganizations } from '../models/tenant.js';
import { pendingEmail } from './verification.js';
import { notFound } from '../utils/errors.js';

/** The workspace somebody used last. Null: they are in none, or only in organizations that deactivated them. */
export const lastMembership = (user: Types.ObjectId) => acrossOrganizations(() => Membership.findOne({ user, ...isActive }).sort({ lastActiveAt: -1, _id: 1 }).lean());

/** Every workspace somebody may open, in all their organizations. Only for that person. */
async function workspacesOf(user: Types.ObjectId) {
  const memberships = await acrossOrganizations(() => Membership.find({ user, ...isActive }).lean());
  const [workspaces, organizations] = await acrossOrganizations(() => Promise.all([
    Workspace.find({ _id: { $in: memberships.map((m) => m.workspace) } }).select('name').lean(),
    Organization.find({ _id: { $in: memberships.map((m) => m.organization) } }).select('name deletion').lean(),
  ]));
  return memberships.flatMap((m) => {
    const workspace = workspaces.find((w) => w._id.equals(m.workspace));
    const organization = organizations.find((o) => o._id.equals(m.organization));
    return workspace && organization ? [{ id: String(workspace._id), name: workspace.name, role: m.role, organization: { id: String(organization._id), name: organization.name, deleteAt: organization.deletion?.at ?? null } }] : [];
  }).sort((a, b) => a.organization.name.localeCompare(b.organization.name) || a.organization.id.localeCompare(b.organization.id) || a.name.localeCompare(b.name));
}

/** What the frontend knows about the signed-in user. Contains no secrets. */
export async function describeAccount(userId: Types.ObjectId, workspaceId: Types.ObjectId) {
  const [user, membership, workspaces, pending] = await Promise.all([
    User.findById(userId).lean(),
    acrossOrganizations(() => Membership.findOne({ user: userId, workspace: workspaceId }).lean()),
    workspacesOf(userId),
    pendingEmail(userId),
  ]);
  const workspace = workspaces.find((w) => w.id === String(workspaceId));
  const inOrganization = membership && (await acrossOrganizations(() => OrganizationMembership.findOne({ organization: membership.organization, user: userId }).lean()));
  if (!user || !membership || !workspace || !inOrganization) throw notFound('Account');
  return {
    id: String(user._id), name: user.name, email: user.email, emailVerified: user.emailVerified !== false, pendingEmail: pending, title: user.title, role: membership.role, platformAdmin: user.platformAdmin ?? false,
    workspace: { id: workspace.id, name: workspace.name },
    organization: { ...workspace.organization, role: inOrganization.role, permissions: permissionsOf(inOrganization) },
    workspaces,
    twoFactorEnabled: user.twoFactor?.enabled ?? false,
    passwordChangedAt: user.passwordChangedAt,
    preferences: user.preferences,
  };
}

export const isDuplicate = (err: unknown) => (err as { code?: number } | null)?.code === 11000;
