import { Router } from 'express';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Finding, Invite, Membership, Repository, Session, User, Workspace } from '../models/index.js';
import { roles } from '../models/shared.js';
import { logActivity } from '../services/activity.js';
import { disconnectAccount } from '../services/githubAccess.js';
import { sendMail } from '../services/mailer.js';
import { cancelScan, removeRepository } from '../services/scans.js';
import { hashToken, randomToken } from '../utils/crypto.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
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
    Invite.find({ workspace, expiresAt: { $gt: new Date() } }).lean(),
  ]);
  res.json([
    ...members.filter((m) => m.user).map((m) => ({
      id: String(m._id), name: m.user!.name, email: m.user!.email, role: m.role, status: 'active',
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
  const { workspace, user } = req.auth!;
  const existing = await User.findOne({ email: body.email });
  if (existing && (await Membership.exists({ workspace, user: existing._id }))) throw conflict('That person is already a member.');

  const token = randomToken();
  // Inviting the same address again replaces the earlier link.
  const invite = await Invite.findOneAndUpdate(
    { workspace, email: body.email },
    { ...body, invitedBy: user, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60_000) },
    { upsert: true, returnDocument: 'after' },
  );
  const place = await Workspace.findById(workspace).lean();
  const emailSent = await sendMail({
    to: body.email, subject: 'You have been invited to RepoKavach',
    text: `You have been invited to join the RepoKavach workspace "${place?.name}" as ${body.role}.\nAccept within 7 days:\n${env.APP_URL}/accept-invite#${token}`,
  });
  await logActivity(workspace, user, { type: 'team', action: 'invited a new team member', target: `${body.email} (${body.role})` });
  res.status(201).json({ id: String(invite!._id), emailSent });
});

/** Runs the change, then puts it back if it left the workspace without an admin. */
async function keepAnAdmin(workspace: Types.ObjectId, undo: () => Promise<unknown>) {
  if (await Membership.exists({ workspace, role: 'Admin' })) return;
  await undo();
  throw conflict('A workspace needs at least one admin.');
}

team.patch('/:id', admin, async (req, res) => {
  const { id } = parse(params, req.params);
  const body = parse(z.object({ role }), req.body);
  const { workspace, user } = req.auth!;
  const before = await Membership.findOneAndUpdate({ _id: id, workspace }, { role: body.role });
  const invite = before ? null : await Invite.findOneAndUpdate({ _id: id, workspace }, { role: body.role });
  if (before) await keepAnAdmin(workspace, () => Membership.updateOne({ _id: id }, { role: before.role }));
  else if (!invite) throw notFound('Member');
  const person = before ? (await User.findById(before.user).lean())?.email : invite?.email;
  await logActivity(workspace, user, { type: 'team', action: 'changed the role of', target: `${person} to ${body.role}` });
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
  const removed = await Membership.findOneAndDelete({ _id: id, workspace }).lean();
  const invite = removed ? null : await Invite.findOneAndDelete({ _id: id, workspace }).lean();
  if (removed) {
    await keepAnAdmin(workspace, () => Membership.create(removed));
    await Session.deleteMany({ user: removed.user, workspace });
    // Their GitHub permission leaves with them, and so does what they never shared. Shared repositories stay without access until somebody adds them again.
    await disconnectAccount(workspace, removed.user);
    for (const { _id } of await Repository.find({ workspace, githubUser: removed.user, shared: false }).select('_id').lean()) {
      await cancelScan({ repository: _id });
      await removeRepository(_id);
    }
    await Finding.updateMany({ workspace, 'remediation.task.assignee': removed.user }, { $set: { 'remediation.task': null } });
    await Membership.updateMany({ workspace, reportsTo: removed._id }, { reportsTo: removed.reportsTo ?? null }); // close the gap in the reporting line
  } else if (!invite) throw notFound('Member');
  const person = removed ? (await User.findById(removed.user).lean())?.email : invite?.email;
  await logActivity(workspace, user, { type: 'team', action: 'removed', target: person ?? 'a member' });
  res.status(204).end();
});
