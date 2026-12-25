import { Router } from 'express';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Invite, Membership, openInvite, User } from '../models/index.js';
import { organizationRoleFor, roles } from '../models/shared.js';
import { logActivity } from '../services/activity.js';
import { changeRole, invite, removeFromWorkspace, requireNotOwner } from '../services/organizations.js';
import { badRequest, notFound } from '../utils/errors.js';
import { objectId, parse } from '../utils/validate.js';

export const team = Router();
team.use(requireAuth);
const admin = requireRole('Admin');
const params = z.object({ id: objectId });
const role = z.enum(roles);

team.get('/', async (req, res) => {
  const { workspace } = req.auth!;
  const [members, invites] = await Promise.all([
    Membership.find({ workspace }).populate<{ user: { _id: Types.ObjectId; name: string; email: string } | null }>('user', 'name email').lean(),
    Invite.find({ workspace, ...openInvite() }).lean(),
  ]);
  res.json([
    ...members.filter((m) => m.user).map((m) => ({
      id: String(m._id), name: m.user!.name, email: m.user!.email, role: m.role, status: m.active === false ? 'inactive' : 'active',
      reportsTo: m.reportsTo ? String(m.reportsTo) : null, lastActiveAt: m.lastActiveAt ?? null, isYou: m.user!._id.equals(req.auth!.user),
    })),
    ...invites.map((i) => ({ id: String(i._id), name: i.name, email: i.email, role: i.role, status: 'invited', reportsTo: null, lastActiveAt: null, isYou: false })),
  ]);
});

team.post('/invites', admin, async (req, res) => {
  const body = parse(z.object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
    role,
  }), req.body);
  res.status(201).json(await invite(req.auth!, req.auth!.workspace, body));
});

team.patch('/:id', admin, async (req, res) => {
  const { id } = parse(params, req.params);
  const body = parse(z.object({ role }), req.body);
  const { workspace, user } = req.auth!;
  const member = await Membership.findOne({ _id: id, workspace }).lean();
  if (member) {
    await requireNotOwner(req.auth!, member.user);
    await changeRole(req.auth!, member, body.role);
  } else {
    const found = await Invite.findOneAndUpdate({ _id: id, workspace }, { role: body.role }).lean();
    if (!found) throw notFound('Member');
    // As if they had been invited with this role. Roles that help to run the organization are not decided here.
    await Invite.updateOne({ _id: id, workspace, organizationRole: { $in: ['Developer', 'Viewer'] } }, { organizationRole: organizationRoleFor(body.role) });
    await logActivity(workspace, user, { type: 'team', action: 'changed the role of', target: `${found.email} to ${body.role}` });
  }
  res.status(204).end();
});

/** Sets the direct manager. The reporting line decides who is N+2 for approving fixes. */
team.put('/:id/manager', admin, async (req, res) => {
  const { id } = parse(params, req.params);
  const { reportsTo } = parse(z.object({ reportsTo: objectId.nullable() }), req.body);
  const { workspace, user } = req.auth!;
  const members = await Membership.find({ workspace }).lean();
  const byId = new Map(members.map((m) => [String(m._id), m]));
  const member = byId.get(id);
  if (!member || (reportsTo && !byId.has(reportsTo))) throw notFound('Member');
  const passed = new Set<string>();
  for (let up = reportsTo; up && !passed.has(up); up = byId.get(up)?.reportsTo?.toString() ?? null) {
    if (up === id) throw badRequest('People cannot report to themselves, directly or through others.');
    passed.add(up);
  }
  await Membership.updateOne({ _id: id, workspace }, { reportsTo });
  const email = async (m?: (typeof members)[number]) => m && (await User.findById(m.user).lean())?.email;
  await logActivity(workspace, user, { type: 'team', action: 'changed the manager of', target: `${await email(member)} to ${reportsTo ? await email(byId.get(reportsTo)) : 'nobody'}` });
  res.status(204).end();
});

team.delete('/:id', admin, async (req, res) => {
  const { id } = parse(params, req.params);
  const { workspace, user } = req.auth!;
  const member = await Membership.findOne({ _id: id, workspace }).lean();
  if (member) {
    await requireNotOwner(req.auth!, member.user);
    await removeFromWorkspace(req.auth!, member);
  } else {
    const found = await Invite.findOneAndDelete({ _id: id, workspace }).lean();
    if (!found) throw notFound('Member');
    await logActivity(workspace, user, { type: 'team', action: 'withdrew the invitation of', target: found.email });
  }
  res.status(204).end();
});
