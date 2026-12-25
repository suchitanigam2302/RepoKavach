import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';
import { limitByUser, requireAuth, requireOwner, requirePermission } from '../middleware/auth.js';
import { Invite, Membership, Organization, OrganizationMembership, Repository, User, Workspace } from '../models/index.js';
import { companySizes, hasOwnPermissions, organizationPermissions, organizationRoleFor, organizationRoles, permissionsOf, roles } from '../models/shared.js';
import { inOrganization, organizationOf } from '../models/tenant.js';
import { describeAccount } from '../services/accounts.js';
import { logActivity, logSecurity } from '../services/activity.js';
import {
  changeOrganizationRole, changePermissions, changeRole, createOrganization, createWorkspace, deleteWorkspace, findMember, grantAccess, invite, inviteDays, mayAssign, mayManage, removeFromOrganization,
  removeFromWorkspace, requireBelow, resendInvite, setActive, withdrawInvite,
} from '../services/organizations.js';
import { checkPassword } from '../services/confirm.js';
import { scheduleDeletion, stopDeletion } from '../services/deletion.js';
import { writeExport } from '../services/exportData.js';
import { usageOf } from '../services/plans.js';
import { openWorkspace } from '../services/sessions.js';
import { badRequest, notFound } from '../utils/errors.js';
import { objectId, parse } from '../utils/validate.js';

/** The organization of the current workspace: its profile, its workspaces and its people. It gives no access to what is inside a workspace. */
export const organization = Router();
/** The part that platform admins use too, for any organization. See routes/platform.ts. */
export const organizationRecord = Router();
organization.use(requireAuth, organizationRecord);
const [manageMembers, manageWorkspaces, manageProfile] = [requirePermission('members'), requirePermission('workspaces'), requirePermission('profile')];
const limit = limitByUser(env.NODE_ENV === 'test' ? 1000 : 20);
const inviteLimit = limitByUser(env.NODE_ENV === 'test' ? 1000 : 100); // every invitation sends an email
const params = z.object({ id: objectId });
const name = z.string().trim().min(1).max(100);
const role = z.enum(roles);
const organizationRole = z.enum(organizationRoles);

organizationRecord.get('/', async (req, res) => {
  const { organization: id, organizationRole: mine, permissions, user } = req.auth!;
  const [found, own, people] = await Promise.all([
    Organization.findById(id).lean(), Membership.find({ organization: id, user }).lean(), OrganizationMembership.countDocuments({ organization: id }),
  ]);
  if (!found) throw notFound('Organization');
  const seesAll = permissions.includes('members') || permissions.includes('workspaces');
  // The others see only the workspaces they belong to: the rest may be confidential.
  const workspaces = await Workspace.find({ organization: id, ...(!seesAll && { _id: { $in: own.map((m) => m.workspace) } }) }).sort({ name: 1 }).lean();
  const counts = async (model: typeof Membership | typeof Repository, where: object = {}) =>
    new Map((await (model as typeof Membership).aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { workspace: { $in: workspaces.map((w) => w._id) }, ...where } }, { $group: { _id: '$workspace', n: { $sum: 1 } } }])).map((g) => [String(g._id), g.n]));
  // Unshared personal repositories are not counted: that they exist is their owner's business.
  const [members, repositories] = await Promise.all([counts(Membership), counts(Repository, { shared: { $ne: false } })]);
  const profile = found.profile;
  res.json({
    id: String(found._id), name: found.name, role: mine, permissions, createdAt: found.createdAt, members: people, deleteAt: found.deletion?.at ?? null, plan: found.plan ?? 'unlimited',
    profile: { website: profile?.website ?? '', industry: profile?.industry ?? '', size: profile?.size ?? '', country: profile?.country ?? '', contactEmail: profile?.contactEmail ?? '', description: profile?.description ?? '' },
    workspaces: workspaces.map((w) => ({
      id: String(w._id), name: w.name, createdAt: w.createdAt, members: members.get(String(w._id)) ?? 0, repositories: repositories.get(String(w._id)) ?? 0,
      role: own.find((m) => m.workspace.equals(w._id))?.role ?? null,
    })),
  });
});

const optional = (max: number) => z.string().trim().max(max);
organizationRecord.patch('/', manageProfile, async (req, res) => {
  const body = parse(z.object({
    name,
    profile: z.object({
      website: z.union([z.literal(''), z.url({ protocol: /^https?$/, error: 'Enter a web address that starts with https://' }).max(300)]), // shown as a link: no other scheme
      industry: optional(100), size: z.enum(['', ...companySizes]), country: optional(100),
      contactEmail: z.union([z.literal(''), z.string().trim().toLowerCase().max(254).pipe(z.email())]), description: optional(1000),
    }).partial(),
  }).partial(), req.body);
  const { organization: id, workspace, user } = req.auth!;
  await Organization.updateOne({ _id: id }, { $set: { ...(body.name && { name: body.name }), ...Object.fromEntries(Object.entries(body.profile ?? {}).map(([k, v]) => [`profile.${k}`, v])) } });
  await logActivity(workspace, user, { type: 'team', action: 'updated the company profile of', target: (await Organization.findById(id).lean())!.name });
  res.status(204).end();
});

/** Anyone who is signed in can start another organization. They then work in it. */
organization.post('/', limit, async (req, res) => {
  const body = parse(z.object({ name, workspace: name }), req.body);
  const { user, session } = req.auth!;
  const workspace = await createOrganization(user, body.name, body.workspace);
  await inOrganization(await organizationOf(workspace), () => logActivity(workspace, user, { type: 'team', action: 'created the organization', target: body.name }));
  await openWorkspace(session, user, String(workspace));
  res.status(201).json(await describeAccount(user, workspace));
});

organization.get('/usage', manageProfile, async (req, res) => { res.json(await usageOf(req.auth!.organization)); });

// Leaving ------------------------------------------------------------------------------------------

const again = z.object({ currentPassword: z.string().min(1).max(200) });

/** A copy of all data. An Owner can open every workspace, but members should know when all of it leaves the server. */
organization.post('/export', requireOwner, limit, async (req, res) => {
  await checkPassword(req, parse(again, req.body).currentPassword, 'data-export', 'export the data of the organization');
  const { organization: id, user } = req.auth!;
  for (const w of await Workspace.find({ organization: id }).select('_id').lean()) await logSecurity(req, user, 'data-export', 'success', 'exported', 'all data of the organization', w._id);
  res.attachment(`repokavach-export-${new Date().toISOString().slice(0, 10)}.json`).type('application/json');
  try { await writeExport(res, id); } catch (err) { logger.error({ err }, 'An export stopped'); res.destroy(); } // the browser reports a broken download, not half a file
});

organization.post('/deletion', requireOwner, limit, async (req, res) => {
  const body = parse(again.extend({ name }), req.body);
  await checkPassword(req, body.currentPassword, 'organization-delete', 'delete the organization');
  if (body.name !== (await Organization.findById(req.auth!.organization).lean())!.name) throw badRequest('That is not the name of this organization.');
  res.status(201).json({ deleteAt: await scheduleDeletion(req.auth!) });
});

organization.delete('/deletion', requireOwner, async (req, res) => {
  await stopDeletion(req.auth!);
  res.status(204).end();
});

// Workspaces ---------------------------------------------------------------------------------------

const findWorkspace = async (organization: Types.ObjectId, id: string) => {
  const found = await Workspace.findOne({ _id: id, organization }).lean();
  if (!found) throw notFound('Workspace');
  return found;
};

organization.post('/workspaces', manageWorkspaces, limit, async (req, res) => {
  const body = parse(z.object({ name }), req.body);
  const { organization: id, user } = req.auth!;
  const workspace = await createWorkspace(id, user, body.name);
  await logActivity(workspace, user, { type: 'team', action: 'created the workspace', target: body.name });
  res.status(201).json({ id: String(workspace) });
});

organization.patch('/workspaces/:id', manageWorkspaces, async (req, res) => {
  const body = parse(z.object({ name }), req.body);
  const before = await findWorkspace(req.auth!.organization, parse(params, req.params).id);
  await Workspace.updateOne({ _id: before._id }, { $set: { name: body.name } });
  await logActivity(before._id, req.auth!.user, { type: 'team', action: 'renamed the workspace', target: `${before.name} to ${body.name}` });
  res.status(204).end();
});

organization.delete('/workspaces/:id', requireOwner, async (req, res) => {
  const deleted = await deleteWorkspace(req.auth!, parse(params, req.params).id);
  await logActivity(req.auth!.workspace, req.auth!.user, { type: 'team', action: 'deleted the empty workspace', target: deleted });
  res.status(204).end();
});

// People -------------------------------------------------------------------------------------------

organizationRecord.get('/members', manageMembers, async (req, res) => {
  const { organization: id, user } = req.auth!;
  const [members, memberships, invites] = await Promise.all([
    OrganizationMembership.find({ organization: id }).sort({ _id: 1 }).lean(), Membership.find({ organization: id }).lean(), Invite.find({ organization: id }).sort({ _id: 1 }).lean(),
  ]);
  const users = await User.find({ _id: { $in: members.map((m) => m.user) } }).select('name email').lean();
  res.json([
    ...members.flatMap((m) => {
      const person = users.find((u) => u._id.equals(m.user));
      const own = memberships.filter((x) => x.user.equals(m.user));
      const active = own.map((x) => x.lastActiveAt?.getTime() ?? 0).reduce((a, b) => Math.max(a, b), 0);
      return person ? [{
        id: String(m._id), name: person.name, email: person.email, role: m.role, status: m.active === false ? 'inactive' : 'active', isYou: m.user.equals(user), canManage: mayManage(req.auth!, m),
        permissions: permissionsOf(m), customPermissions: hasOwnPermissions(m.role) && Boolean(m.permissions), lastActiveAt: active ? new Date(active) : null, expiresAt: null,
        workspaces: own.map((x) => ({ id: String(x.workspace), role: x.role })),
      }] : [];
    }),
    ...invites.map((i) => {
      const organizationRole = i.organizationRole ?? organizationRoleFor(i.role);
      const ends = i.linkExpiresAt ?? i.expiresAt;
      return {
        id: String(i._id), name: i.name, email: i.email, role: organizationRole, status: ends > new Date() ? 'invited' : 'expired', isYou: false, canManage: mayAssign(req.auth!, organizationRole),
        permissions: permissionsOf({ role: organizationRole }), customPermissions: false, lastActiveAt: null, expiresAt: ends, workspaces: [{ id: String(i.workspace), role: i.role }],
      };
    }),
  ]);
});

const days = z.union(inviteDays.map((d) => z.literal(d))).optional();

organization.post('/invites', manageMembers, inviteLimit, async (req, res) => {
  const body = parse(z.object({ name, email: z.string().trim().toLowerCase().max(254).pipe(z.email()), workspace: objectId, role, organizationRole: organizationRole.optional(), days }), req.body);
  const { workspace, days: valid, ...person } = body;
  const place = await findWorkspace(req.auth!.organization, workspace);
  res.status(201).json(await invite(req.auth!, place._id, { ...person, organizationRole: person.organizationRole ?? organizationRoleFor(person.role) }, valid));
});

organization.post('/invites/:id/resend', manageMembers, inviteLimit, async (req, res) => {
  const { id } = parse(params, req.params);
  res.json(await resendInvite(req.auth!, id, parse(z.object({ days }), req.body ?? {}).days));
});

organization.delete('/invites/:id', manageMembers, async (req, res) => {
  await withdrawInvite(req.auth!, parse(params, req.params).id);
  res.status(204).end();
});

organizationRecord.patch('/members/:id', manageMembers, async (req, res) => {
  const body = parse(z.object({ role: organizationRole }), req.body);
  await changeOrganizationRole(req.auth!, parse(params, req.params).id, body.role);
  res.status(204).end();
});

organizationRecord.put('/members/:id/permissions', requireOwner, async (req, res) => {
  const body = parse(z.object({ permissions: z.array(z.enum(organizationPermissions)).max(20).transform((list) => organizationPermissions.filter((p) => list.includes(p))).nullable() }), req.body);
  await changePermissions(req.auth!, parse(params, req.params).id, body.permissions);
  res.status(204).end();
});

organizationRecord.put('/members/:id/active', manageMembers, async (req, res) => {
  const { active } = parse(z.object({ active: z.boolean() }), req.body);
  await setActive(req.auth!, parse(params, req.params).id, active);
  res.status(204).end();
});

organizationRecord.delete('/members/:id', manageMembers, async (req, res) => {
  await removeFromOrganization(req.auth!, parse(params, req.params).id);
  res.status(204).end();
});

const access = z.object({ id: objectId, workspace: objectId });
/** The member and the workspace of the address, both from the caller's organization, and whether the caller may change them. */
async function findAccess(auth: NonNullable<Express.Request['auth']>, input: unknown) {
  const p = parse(access, input);
  const [member, workspace] = await Promise.all([findMember(auth, p.id), findWorkspace(auth.organization, p.workspace)]);
  requireBelow(auth, member, true);
  return { member, workspace: workspace._id, membership: await Membership.findOne({ workspace: workspace._id, user: member.user }).lean() };
}

organization.put('/members/:id/workspaces/:workspace', manageMembers, async (req, res) => {
  const body = parse(z.object({ role }), req.body);
  const { member, workspace, membership } = await findAccess(req.auth!, req.params);
  if (!membership) await grantAccess(req.auth!, workspace, member, body.role);
  else if (membership.role !== body.role) await changeRole(req.auth!, membership, body.role);
  res.status(204).end();
});

organization.delete('/members/:id/workspaces/:workspace', manageMembers, async (req, res) => {
  const { membership } = await findAccess(req.auth!, req.params);
  if (!membership) throw notFound('Member');
  await removeFromWorkspace(req.auth!, membership);
  res.status(204).end();
});
