import type { Response } from 'express';
import type { Types } from 'mongoose';
import { Activity, Finding, Membership, Organization, OrganizationMembership, Pipeline, Policy, Report, Repository, Scan, User, Workspace } from '../models/index.js';

/**
 * Everything the organization owns, as one JSON file that is written while it is read. Only named fields: no secrets, tokens or keys.
 * Personal repositories that somebody does not share are left out, because nobody else may know about them.
 */
export async function writeExport(res: Response, organization: Types.ObjectId) {
  const hidden = await Repository.distinct('_id', { organization, shared: false }) as Types.ObjectId[];
  const open = { organization, repository: { $nin: hidden } };
  const company = (await Organization.findById(organization).lean())!;
  const people = new Map((await User.find({ _id: { $in: await OrganizationMembership.distinct('user', { organization }) } }).select('name email title').lean()).map((u) => [String(u._id), u]));
  const write = async (text: string) => { if (!res.write(text) && !res.destroyed) await new Promise<void>((resolve) => { const go = () => { res.off('drain', go); res.off('close', go); resolve(); }; res.on('drain', go); res.on('close', go); }); };
  const list = async <T>(name: string, rows: AsyncIterable<T>, present: (row: T) => object = (row) => row as object) => {
    await write(`,\n"${name}":[`);
    let first = true;
    for await (const row of rows) { if (res.destroyed) return; await write(`${first ? '\n' : ',\n'}${JSON.stringify(present(row))}`); first = false; }
    await write(']');
  };
  await write(`{"format":"repokavach-export-1","exportedAt":${JSON.stringify(new Date())},\n"organization":${JSON.stringify({ id: company._id, name: company.name, plan: company.plan, profile: company.profile, createdAt: company.createdAt })}`);
  await list('workspaces', Workspace.find({ organization }).select('name approvals createdAt').lean().cursor());
  await list('members', OrganizationMembership.find({ organization }).lean().cursor(), (m) => { const u = people.get(String(m.user)); return { user: m.user, name: u?.name, email: u?.email, title: u?.title, role: m.role, active: m.active !== false, joinedAt: m.createdAt }; });
  await list('workspaceMembers', Membership.find({ organization }).select('workspace user role reportsTo createdAt').lean().cursor());
  await list('repositories', Repository.find({ organization, _id: { $nin: hidden } }).select('workspace owner name language defaultBranch private image score lastScanAt schedule createdAt').lean().cursor());
  await list('policies', Policy.find({ organization }).select('workspace name description category enabled config createdAt').lean().cursor());
  await list('scans', Scan.find(open).select('-stages -findings -organization -__v').lean().cursor());
  await list('findings', Finding.find(open).select('-organization -__v').lean().cursor());
  await list('pipelines', Pipeline.find(open).select('-organization -__v').lean().cursor());
  await list('reports', Report.find(open).select('workspace repository name format periodStart periodEnd repositories scans score severityCounts createdAt').lean().cursor());
  await list('activity', Activity.find({ organization }).sort({ workspace: 1, _id: 1 }).select('workspace seq actorName type action target event outcome ip createdAt').lean().cursor());
  await write('\n}\n');
  res.end();
}
