import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { finalize, fromGitleaks, fromSemgrep, fromTrivy } from '../src/scanners/normalize.js';
import { containerArgs, run } from '../src/scanners/run.js';
import { relative } from '../src/scanners/tools.js';
import { sendSummaries } from '../src/jobs/schedule.js';
import { User } from '../src/models/index.js';
import { useTestDb } from './db.js';

const semgrep = (line: number, extra = {}) => ({ check_id: 'E.tools.rules.javascript.eval-detected', path: 'a.js', start: { line }, extra: { message: 'Avoid eval.', severity: 'ERROR', metadata: { cwe: ['CWE-95: Eval'], impact: 'HIGH', likelihood: 'HIGH' }, ...extra } });

describe('scanner results', () => {
  it('reads each tool, and keeps the fingerprint when code moves', () => {
    const [f] = fromSemgrep({ results: [semgrep(3)], errors: [] });
    expect(f).toMatchObject({ ruleId: 'javascript.eval-detected', title: 'Eval detected', severity: 'critical', cwe: 'CWE-95' });
    const text = () => 'eval(x)';
    const [before] = finalize(fromSemgrep({ results: [semgrep(3)], errors: [] }), text);
    const [after] = finalize(fromSemgrep({ results: [semgrep(40)], errors: [] }), text);
    expect(before!.fingerprint).toBe(after!.fingerprint);
    expect(finalize(fromSemgrep({ results: [semgrep(3), semgrep(9)], errors: [] }), text)).toHaveLength(2);
  });

  it('describes dependency problems with the exact update to make', () => {
    const [f] = fromTrivy({ Results: [{ Target: 'package-lock.json', Vulnerabilities: [{ VulnerabilityID: 'CVE-1', PkgName: 'left', InstalledVersion: '1.0.0', FixedVersion: '1.2.0', Severity: 'HIGH' }] }] });
    expect(f).toMatchObject({ severity: 'high', cve: 'CVE-1', suggestedFix: 'Update left from 1.0.0 to 1.2.0.', effort: 'Quick fix' });
    expect(fromTrivy({})).toEqual([]);
  });

  it('reports a secret once when two tools see it', () => {
    const both = [...fromGitleaks([{ RuleID: 'private-key', Description: 'd', File: 'a.js', StartLine: 3 }]), ...fromSemgrep({ results: [{ ...semgrep(3), check_id: 'x.rules.generic.secrets.key' }], errors: [] })];
    expect(finalize(both, () => '').map((f) => f.scanner)).toEqual(['gitleaks']);
  });

  it('makes paths relative to the repository', () => {
    const root = path.resolve('work');
    expect(relative({ root, repo: path.join(root, 'repo') }, path.join('repo', 'src', 'a.js'))).toBe('src/a.js');
  });
});

describe('running tools', () => {
  const base = { cwd: process.cwd(), toolDir: '.', tempDir: process.cwd() };
  it('hides RepoKavach secrets from them', async () => {
    const { log } = await run(process.execPath, ['-e', 'console.log(JSON.stringify(process.env))'], { ...base, timeoutMs: 10_000, signal: new AbortController().signal });
    expect(log).toContain('PATH');
    expect(log).not.toMatch(/JWT|ENCRYPTION|MONGO/);
  });
  it('stops them at the time limit and on cancel', async () => {
    const args = ['-e', 'setInterval(() => {}, 1000)'];
    await expect(run(process.execPath, args, { ...base, timeoutMs: 300, signal: new AbortController().signal })).rejects.toThrow('Stopped after');
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 200);
    await expect(run(process.execPath, args, { ...base, timeoutMs: 10_000, signal: abort.signal })).rejects.toThrow('Cancelled');
  });
});

describe('containers', () => {
  const root = path.resolve('tools', 'work', 'scan-1');
  const base = { cwd: root, toolDir: path.resolve('tools'), tempDir: root, timeoutMs: 1000, signal: new AbortController().signal, image: 'img' };
  const args = (command: string, network = false) => containerArgs('n', command, ['-o', path.join(root, 'out.json'), path.join(root, 'repo')], { ...base, network });
  it('are locked down and see only the scan folder', () => {
    const line = args('semgrep').join(' ');
    for (const part of ['--network none', '--read-only', '--cap-drop ALL', 'no-new-privileges', '--memory 1700m', 'target=/work/repo,readonly']) expect(line).toContain(part);
    expect(line).toMatch(/img timeout -k 5 11 semgrep -o \/work\/out\.json \/work\/repo$/);
    expect(line).not.toMatch(/JWT|ENCRYPTION|MONGO|docker\.sock/);
    expect(args('git', true).join(' ')).toContain('--network bridge');
  });
  it('report paths relative to the repository', () => {
    expect(relative({ root, repo: path.join(root, 'repo'), image: 'img' }, '/work/repo/src/a.js')).toBe('src/a.js');
  });
});

describe('summary emails', () => {
  useTestDb();
  it('are sent once a day, only to people who asked', async () => {
    const make = (email: string, digest: boolean) => User.create({ name: 'x', email, passwordHash: 'x', preferences: { notify: { digest } } });
    await make('yes@example.com', true);
    await make('no@example.com', false);
    await sendSummaries(new Date('2026-01-06T10:00:00Z'));
    expect((await User.findOne({ email: 'yes@example.com' }))!.preferences!.lastDigestAt).toBeTruthy();
    expect((await User.findOne({ email: 'no@example.com' }))!.preferences!.lastDigestAt).toBeFalsy();
  });
});
