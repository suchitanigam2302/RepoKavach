import type { Types } from 'mongoose';
import { Membership, User, Workspace } from '../models/index.js';
import { notFound } from '../utils/errors.js';

/** What the frontend knows about the signed-in user. Contains no secrets. */
export async function describeAccount(userId: Types.ObjectId, workspaceId: Types.ObjectId) {
  const [user, membership, workspace] = await Promise.all([
    User.findById(userId).lean(),
    Membership.findOne({ user: userId, workspace: workspaceId }).lean(),
    Workspace.findById(workspaceId).lean(),
  ]);
  if (!user || !membership || !workspace) throw notFound('Account');
  return {
    id: String(user._id), name: user.name, email: user.email, title: user.title, role: membership.role,
    workspace: { id: String(workspace._id), name: workspace.name },
    twoFactorEnabled: user.twoFactor?.enabled ?? false,
    passwordChangedAt: user.passwordChangedAt,
    preferences: user.preferences,
  };
}

export const isDuplicate = (err: unknown) => (err as { code?: number } | null)?.code === 11000;
