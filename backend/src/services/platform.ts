import type { Types } from 'mongoose';
import { logger } from '../config/logger.js';
import { Membership, Organization, OrganizationMembership, Repository, Scan, User, Workspace } from '../models/index.js';
import { isActive, plans, type PlanId } from '../models/shared.js';
import { acrossOrganizations, inOrganization } from '../models/tenant.js';
import { notFound } from '../utils/errors.js';
import { contains } from '../utils/search.js';
import { logActivity } from './activity.js';
import type { Manager } from './organizations.js';

/** What the people who run the server see of its organizations: who they are and how much they use it. Never names of repositories or findings. */
export const listOrganizations = ({ page, limit, q }: { page: number; limit: number; q: string }) => acrossOrganizations(async () => {
  const where = q ? { name: contains(q) } : {};
  const [found, total] = await Promise.all([Organization.find(where).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Organization.countDocuments(where)]);
  const ids = { organization: { $in: found.map((o) => o._id) } };
  const count = async (model: unknown) => new Map((await (model as typeof Membership).aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: ids }, { $group: { _id: '$organization', n: { $sum: 1 } } }])).map((g) => [String(g._id), g.n]));
  const [members, workspaces, repositories, scans, owners, seen] = await Promise.all([
    count(OrganizationMembership), count(Workspace), count(Repository), count(Scan),
    OrganizationMembership.find({ ...ids, role: 'Owner', ...isActive }).sort({ _id: 1 }).lean(),
    Membership.aggregate<{ _id: Types.ObjectId; at: Date | null }>([{ $match: ids }, { $group: { _id: '$organization', at: { $max: '$lastActiveAt' } } }]),
  ]);
  const people = await User.find({ _id: { $in: owners.map((o) => o.user) } }).select('name email').lean();
  return {
    total,
    items: found.map((o) => {
      const id = String(o._id);
      const first = owners.find((m) => m.organization.equals(o._id));
      const owner = first && people.find((p) => p._id.equals(first.user));
      return {
        id, name: o.name, plan: o.plan ?? 'unlimited', deleteAt: o.deletion?.at ?? null, createdAt: o.createdAt, owner: owner ? { name: owner.name, email: owner.email } : null, lastActiveAt: seen.find((s) => s._id.equals(o._id))?.at ?? null,
        members: members.get(id) ?? 0, workspaces: workspaces.get(id) ?? 0, repositories: repositories.get(id) ?? 0, scans: scans.get(id) ?? 0,
      };
    }),
  };
});

/** Lets a platform admin change the profile and the members of an organization like an Owner. Changes are logged in its first workspace. */
export async function managerOf(organization: string, user: Types.ObjectId): Promise<Manager> {
  const first = await acrossOrganizations(() => Workspace.findOne({ organization }).sort({ _id: 1 }).select('organization').lean());
  if (!first) throw notFound('Organization');
  return { organization: first.organization, workspace: first._id, user, organizationRole: 'Owner', permissions: ['members', 'profile'] };
}

/** The organization can see that the change came from outside. */
export const recordPlatformChange = (m: Manager) => inOrganization(m.organization, () => logActivity(m.workspace, m.user, { type: 'team', action: 'made a change as platform admin of', target: 'this RepoKavach server' }))
  .catch((err) => logger.error({ err }, 'Could not record a change by a platform admin'));

/** A smaller plan takes nothing away: it only stops new members, repositories and scans. */
export async function setPlan(m: Manager, plan: PlanId) {
  await Organization.updateOne({ _id: m.organization }, { $set: { plan } });
  await inOrganization(m.organization, () => logActivity(m.workspace, m.user, { type: 'team', action: 'changed the plan of the organization to', target: plans[plan].label }));
}
