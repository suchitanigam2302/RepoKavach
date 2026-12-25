import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose, { type Schema, Types } from 'mongoose';

/**
 * Keeps organizations apart below the routes and services, so that one forgotten filter cannot show a company's data to another.
 * While a request or a job runs, every query on a record with an `organization` is limited to the current one, and nothing can be written for another.
 */
const current = new AsyncLocalStorage<Types.ObjectId | null>();

/** Without an organization there would be no limit at all. */
function required(organization: Types.ObjectId | null | undefined) {
  if (!organization) throw new Error('This work belongs to no organization.');
  return organization;
}

/** Runs the rest of a request inside the organization of the signed-in person. */
export const enterOrganization = (organization: Types.ObjectId, next: () => void) => current.run(required(organization), next);
/** Runs background work inside the organization it belongs to. The work is awaited inside, because a query only starts when somebody waits for it. */
export const inOrganization = <T>(organization: Types.ObjectId, work: () => PromiseLike<T> | T): Promise<T> => current.run(required(organization), async () => await work());
/** For the few questions about a person or a GitHub account that concern several organizations. Never return what it finds about others. */
export const acrossOrganizations = <T>(work: () => PromiseLike<T> | T): Promise<T> => current.run(null, async () => await work());

/** A workspace never moves to another organization, so the answer can be kept. */
const known = new Map<string, Types.ObjectId>();
export const forgetWorkspaces = () => known.clear(); // for tests

export async function organizationOf(workspace: unknown): Promise<Types.ObjectId> {
  const key = String(workspace);
  const cached = known.get(key);
  if (cached) return cached;
  const found = Types.ObjectId.isValid(key) ? await mongoose.connection.collection('workspaces').findOne({ _id: new Types.ObjectId(key) }, { projection: { organization: 1 } }) : null;
  if (!found?.organization) throw new Error('This workspace does not exist or belongs to no organization.');
  if (known.size > 10_000) known.clear();
  known.set(key, found.organization as Types.ObjectId);
  return found.organization as Types.ObjectId;
}

function check(organization: Types.ObjectId) {
  const allowed = current.getStore();
  if (allowed && !allowed.equals(organization)) throw new Error('Refused to write a record of another organization.');
  return organization;
}

/** For every schema with an `organization`. It is derived from the workspace here, so no caller can forget it or choose another. */
export function guard(schema: Schema) {
  if (!schema.path('organization')) return;
  const owned = Boolean(schema.path('workspace'));

  schema.pre('validate', async function () {
    if (!this.isNew) return;
    if (!owned) { const given = this.get('organization'); if (given) check(given as Types.ObjectId); return; }
    const workspace: unknown = this.get('workspace');
    if (workspace) this.set('organization', check(await organizationOf(workspace))); // without one, the validation says so
  });

  const limit = async (filter: Record<string, unknown>, upsert = false) => {
    let organization = current.getStore() ?? null;
    if (upsert && owned && filter.workspace) organization = check(await organizationOf(filter.workspace)); // the new record gets it from the filter
    return organization && { ...filter, $and: [...((filter.$and as object[] | undefined) ?? []), { organization }] };
  };
  schema.pre(['find', 'findOne', 'countDocuments', 'distinct', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany'], { query: true, document: false }, async function () {
    const limited = await limit(this.getFilter(), Boolean(this.getOptions().upsert));
    if (limited) this.setQuery(limited);
  });
  schema.pre('estimatedDocumentCount', { query: true, document: false }, () => {
    if (current.getStore()) throw new Error('This count covers every organization. Use countDocuments.');
  });
  schema.pre('aggregate', function () {
    const organization = current.getStore();
    if (organization) this.pipeline().unshift({ $match: { organization } });
  });
  schema.pre('bulkWrite', async function (ops: Record<string, { filter?: Record<string, unknown>; upsert?: boolean; document?: Record<string, unknown> }>[]) {
    for (const op of ops) for (const part of Object.values(op)) {
      if (part.filter) part.filter = (await limit(part.filter, part.upsert)) ?? part.filter;
      if (part.document && owned) part.document.organization = check(await organizationOf(part.document.workspace));
    }
  });
}

// Before the first model is made: plugins only reach models that come later.
mongoose.plugin(guard);
