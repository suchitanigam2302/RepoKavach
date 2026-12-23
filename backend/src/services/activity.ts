import type { InferSchemaType, Types } from 'mongoose';
import { Activity, User } from '../models/index.js';

type Entry = Pick<InferSchemaType<typeof Activity.schema>, 'type' | 'action' | 'target'>;

export async function logActivity(workspace: Types.ObjectId, actor: Types.ObjectId | null, entry: Entry) {
  const user = actor && (await User.findById(actor).select('name').lean());
  await Activity.create({ workspace, ...(actor && { actor }), actorName: user?.name ?? 'System', ...entry });
}
