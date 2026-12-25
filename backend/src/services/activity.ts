import type { Request } from 'express';
import type { InferSchemaType, Types } from 'mongoose';
import { logger } from '../config/logger.js';
import { Activity, User, Workspace } from '../models/index.js';
import type { securityEvents } from '../models/shared.js';
import { acrossOrganizations, organizationOf } from '../models/tenant.js';
import { seal } from '../utils/crypto.js';
import { isDuplicate, lastMembership } from './accounts.js';

type ActivityDoc = InferSchemaType<typeof Activity.schema>;
type Entry = Pick<ActivityDoc, 'type' | 'action' | 'target'> & Partial<Pick<ActivityDoc, 'event' | 'outcome' | 'ip'>>;
export type SecurityEvent = (typeof securityEvents)[number];

const sealOf = (a: ActivityDoc) => seal(JSON.stringify([
  String(a.workspace), a.seq, a.actor ? String(a.actor) : null, a.actorName, a.type, a.action, a.target, a.event ?? null, a.outcome ?? null, a.ip ?? null, a.createdAt.toISOString(),
]));

/** Cuts long texts, and replaces a character that was cut in half just as the database would. */
const cut = (text: string, length: number) => Buffer.from(text.slice(0, length)).toString();

/** Adds the entry after the last one. The unique index lets only one of two servers use a number. */
async function append(workspace: Types.ObjectId, actor: Types.ObjectId | null, entry: Entry) {
  const user = actor && (await User.findById(actor).select('name').lean());
  for (let attempt = 0; attempt < 20; attempt++) {
    // If the newest entries were deleted, their numbers are not used again: the gap stays visible.
    const counted = (await Workspace.findById(workspace).select('activityCount').lean())?.activityCount ?? 0;
    const last = await Activity.findOne({ workspace, seq: { $gt: 0 } }).sort({ seq: -1 }).select('seq').lean();
    const seq = Math.max(counted, last?.seq ?? 0) + 1;
    const created = new Activity({
      ...entry, workspace, ...(actor && { actor }), actorName: user?.name ?? 'System', action: cut(entry.action, 200), target: cut(entry.target, 300), createdAt: new Date(), seq,
    });
    created.seal = sealOf(created);
    try {
      await created.save();
    } catch (err) {
      if (isDuplicate(err)) continue;
      throw err;
    }
    await Workspace.updateOne({ _id: workspace }, { $max: { activityCount: seq } });
    return;
  }
  throw new Error('Could not number an activity entry');
}

const waiting = new Map<string, Promise<void>>();

/** Records who did what. Entries of one workspace are written in turn. */
export async function logActivity(workspace: Types.ObjectId, actor: Types.ObjectId | null, entry: Entry) {
  const key = String(workspace);
  const mine = (waiting.get(key) ?? Promise.resolve()).then(() => append(workspace, actor, entry));
  const settled = mine.catch(() => {});
  waiting.set(key, settled);
  try { await mine; } finally { if (waiting.get(key) === settled) waiting.delete(key); }
}

/**
 * Records a sign-in or another security event of an account, in the given workspace, or else in the one that person used last. Never throws: what it records has already happened.
 * Do not wait for it where the time taken would reveal whether an account exists.
 */
export async function logSecurity(req: Request, user: Types.ObjectId | null | undefined, event: SecurityEvent, outcome: 'success' | 'failure', action: string, target: string, workspace?: Types.ObjectId) {
  const ip = req.ip?.replace(/^::ffff:/, ''); // read now: it is gone once the connection closes
  try {
    const place = workspace ?? (user && (await lastMembership(user))?.workspace);
    // Nobody's workspace, so no customer may see it. The typed address is left out: people enter passwords there by mistake.
    if (!user || !place) { logger.warn({ event, outcome, ip }, 'Security event without a workspace'); return; }
    await logActivity(place, user, { type: 'security', event, outcome, ip, action, target });
  } catch (err) {
    logger.error({ err, event, outcome, ip }, 'Could not record a security event');
  }
}

/**
 * Compares every entry with its signature, and looks for missing numbers. Reports the first problem.
 * It looks past the limit to one organization, so that an entry that was given another one is found instead of hidden.
 */
export const verifyActivity = (workspace: Types.ObjectId) => acrossOrganizations(() => verify(workspace));

async function verify(workspace: Types.ObjectId) {
  const expected = (await Workspace.findById(workspace).select('activityCount').lean())?.activityCount ?? 0; // read first: entries may be added meanwhile
  const organization = await organizationOf(workspace);
  let checked = 0;
  let first: Date | undefined;
  const result = async (problem: string | null) => ({ intact: !problem, problem, checked, unprotected: await Activity.countDocuments({ workspace, seq: { $not: { $gt: 0 } } }) });
  const missing = (from: number, to: number) => result(to > from ? `Entries ${from} to ${to} are missing.` : `Entry ${from} is missing.`);
  for await (const a of Activity.find({ workspace, seq: { $gt: 0 } }).sort({ seq: 1 }).lean().cursor()) {
    if (a.seq !== checked + 1) return missing(checked + 1, (a.seq ?? 0) - 1);
    if (a.seal !== sealOf(a) || !a.organization?.equals(organization)) return result(`Entry ${a.seq} was changed after it was recorded.`);
    first ??= a.createdAt;
    checked++;
  }
  if (checked < expected) return missing(checked + 1, expected);
  if (first && (await Activity.exists({ workspace, seq: { $not: { $gt: 0 } }, createdAt: { $gt: first } }))) return result('An entry was added without RepoKavach.');
  return result(null);
}
