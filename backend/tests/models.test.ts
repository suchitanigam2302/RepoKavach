import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { Finding, Membership, Notification, Repository, Scan, User, Workspace } from '../src/models/index.js';
import { useTestDb } from './db.js';

const id = () => new Types.ObjectId();
const place = async () => (await Workspace.create({ organization: id(), name: 'W' }))._id;
const duplicate = { code: 11000 };

describe('database schemas', () => {
  useTestDb();

  it('never returns the password hash by default and keeps emails unique', async () => {
    await User.create({ name: 'A', email: 'A@Example.com', passwordHash: 'hash' });
    const user = await User.findOne({ email: 'a@example.com' });
    expect(user).not.toBeNull();
    expect(user!.passwordHash).toBeUndefined();
    await expect(User.create({ name: 'B', email: 'a@example.com', passwordHash: 'x' })).rejects.toMatchObject(duplicate);
  });

  it('allows one membership per user per workspace, with known roles only', async () => {
    const member = { workspace: await place(), user: id(), role: 'Viewer' as const };
    await Membership.create(member);
    await expect(Membership.create(member)).rejects.toMatchObject(duplicate);
    await expect(new Membership({ workspace: await place(), user: id(), role: 'Owner' }).validate()).rejects.toThrow('role');
  });

  it('lets two workspaces connect the same repository, but not one workspace twice', async () => {
    const repo = { githubId: 1, owner: 'o', name: 'r', defaultBranch: 'main', private: false };
    const workspace = await place();
    await Repository.create({ ...repo, workspace });
    await Repository.create({ ...repo, workspace: await place() });
    await expect(Repository.create({ ...repo, workspace })).rejects.toMatchObject(duplicate);
  });

  it('starts scans without a score and requires a module', async () => {
    const base = { workspace: await place(), repository: id(), number: 1, branch: 'main', trigger: 'manual' as const };
    const scan = await Scan.create({ ...base, modules: ['sast'] });
    expect(scan.status).toBe('queued');
    expect(scan.score).toBeNull();
    await expect(new Scan({ ...base, modules: [] }).validate()).rejects.toThrow('modules');
  });

  it('deduplicates findings by fingerprint', async () => {
    const finding = {
      workspace: await place(), repository: id(), firstScan: id(), lastScan: id(), fingerprint: 'f1',
      scanner: 'semgrep' as const, ruleId: 'r', title: 't', severity: 'high' as const, file: 'a.js', branch: 'main',
    };
    await Finding.create(finding);
    await expect(Finding.create(finding)).rejects.toMatchObject(duplicate);
  });

  it('rejects notification links that leave the app', async () => {
    const n = { workspace: await place(), user: id(), kind: 'system', title: 't', message: 'm' };
    await expect(new Notification({ ...n, link: '//evil.example' }).validate()).rejects.toThrow('link');
    await expect(new Notification({ ...n, link: '/scans/1' }).validate()).resolves.toBeUndefined();
  });
});
