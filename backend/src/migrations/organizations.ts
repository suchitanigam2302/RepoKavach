import mongoose, { type Types } from 'mongoose';
import { logger } from '../config/logger.js';
import { isDuplicate } from '../services/accounts.js';

/** The first admin becomes the Owner. The others can do for the company what they could already do: it is only this one workspace. */
const roleFor = (role: string) => role === 'Admin' ? 'Admin' : role === 'Viewer' ? 'Viewer' : 'Developer';

/**
 * Gives data from before organizations existed its organization: each workspace becomes one of its own, owned by its first admin.
 * It only adds fields and records. Every step can be repeated and run by several processes at once, so an interrupted run is finished by the next start.
 * It works below the models, because activity entries refuse every change. Their signatures do not cover the organization and stay valid.
 */
const collections = [
  'memberships', 'invites', 'repositories', 'scans', 'findings', 'policies', 'integrations', 'reports', 'notifications', 'approvalreminders', 'activities', 'jobs',
  'pipelines', 'agentconversations', 'agentactions', 'githubaccounts', 'githuborganizations',
];
const missing = { organization: null }; // null also matches records without the field

const raw = (name: string) => mongoose.connection.collection(name);

/** Two processes may start together: the other one has just added the same record. */
const addOnce = async (name: string, where: object, values: object) => {
  try { await raw(name).updateOne(where, { $setOnInsert: values }, { upsert: true }); } catch (err) { if (!isDuplicate(err)) throw err; }
};

async function adopt(w: { _id: Types.ObjectId; name?: string; createdAt?: Date }) {
  const members = await raw('memberships').find({ workspace: w._id }).sort({ _id: 1 }).toArray();
  const owner = members.find((m) => m.role === 'Admin') ?? members[0];
  const now = new Date();
  // The same id as the workspace: a second run finds the same organization instead of making another.
  await addOnce('organizations', { _id: w._id }, {
    name: w.name ?? 'Organization', profile: { website: '', industry: '', size: '', country: '', contactEmail: '', description: '' }, createdBy: owner?.user ?? null, createdAt: w.createdAt ?? now, updatedAt: now,
  });
  for (const m of members) {
    await addOnce('organizationmemberships', { organization: w._id, user: m.user }, { role: m === owner ? 'Owner' : roleFor(m.role), active: true, createdAt: m.createdAt ?? now, updatedAt: now });
  }
  await raw('workspaces').updateOne({ _id: w._id, ...missing }, { $set: { organization: w._id } }); // last: now the workspace is done
}

/** Jobs from before the workers name only their scan. */
async function completeJobs() {
  for await (const job of raw('jobs').find({ workspace: null, scan: { $ne: null } })) {
    const scan = await raw('scans').findOne({ _id: job.scan }, { projection: { workspace: 1, repository: 1 } });
    if (scan) await raw('jobs').updateOne({ _id: job._id }, { $set: { workspace: scan.workspace, repository: scan.repository } });
  }
}

export async function migrateOrganizations() {
  const old = await raw('workspaces').find(missing).project<{ _id: Types.ObjectId; name?: string; createdAt?: Date }>({ name: 1, createdAt: 1 }).toArray();
  for (const w of old) await adopt(w);
  await completeJobs();

  let records = 0;
  for (const name of collections) {
    // Also on later starts: an old version that was still running may have added records in the meantime.
    const places = await raw(name).distinct('workspace', missing);
    for (const workspace of places) {
      const w = await raw('workspaces').findOne({ _id: workspace }, { projection: { organization: 1 } });
      if (!w?.organization) continue; // left over from something deleted. Nobody can see it
      records += (await raw(name).updateMany({ workspace, ...missing }, { $set: { organization: w.organization } })).modifiedCount;
    }
  }
  if (old.length || records) logger.info({ organizations: old.length, records }, 'Existing data was assigned to organizations');
  return { organizations: old.length, records };
}
