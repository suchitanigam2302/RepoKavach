import type { Types } from 'mongoose';
import { Repository } from '../models/index.js';
import { conflict } from '../utils/errors.js';

/** Somebody who looks at a workspace. `hidden` are the repositories other members keep to themselves. Admins are no exception. */
export interface Viewer { workspace: Types.ObjectId; hidden: Types.ObjectId[] }

/** Repositories from personal accounts that their owner has not shared. Without a user: all of them. */
export const hiddenFrom = (workspace: Types.ObjectId, user: Types.ObjectId | null) =>
  Repository.distinct('_id', { workspace, shared: false, ...(user && { githubUser: { $ne: user } }) }) as Promise<Types.ObjectId[]>;

/** Filter for everything that belongs to a repository: scans, findings, pipelines. It uses $and, so that callers can add their own `repository`. */
export const visible = (v: Viewer) => ({ workspace: v.workspace, $and: [{ repository: { $nin: v.hidden } }] });
export const visibleRepos = (v: Viewer) => ({ workspace: v.workspace, $and: [{ _id: { $nin: v.hidden } }] });

type Named = { owner: string; name: string; shared?: boolean | null };
export const isUnshared = (r?: { shared?: boolean | null } | null) => r?.shared === false;
/** The name for the activity log, which the whole workspace reads. */
export const logName = (r: Named, branch?: string) => isUnshared(r) ? 'an unshared personal repository' : `${r.owner}/${r.name}${branch ? `@${branch}` : ''}`;

/** Work that needs other people cannot be done on something they may not see. */
export function requireShared(r: { shared?: boolean | null } | null, what: string) {
  if (isUnshared(r)) throw conflict(`${what} other members. Share this repository with the workspace first.`);
}
