import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Finding, Notification, Repository, ThreatFeed } from '../src/models/index.js';
import type { RawFinding } from '../src/scanners/normalize.js';
import * as tools from '../src/scanners/tools.js';
import { testOutbox } from '../src/services/mailer.js';
import { evaluatePolicy } from '../src/services/policies.js';
import { refreshThreats } from '../src/services/threats.js';
import { clients, type Client } from './client.js';
import { useTestDb } from './db.js';
import { runJobs } from './jobs.js';

vi.mock('../src/scanners/tools.js', { spy: true });
const app = createApp({ requestsPerMinute: 10_000 });
const { register } = clients(app);

const HOUR = 3_600_000;
const filler = (n: number) => Array.from({ length: n }, (_, i) => `CVE-1999-${10_000 + i}`);
const kev = (...cves: string[]) => new Response(JSON.stringify({ vulnerabilities: [...filler(1200), ...cves].map((cveID) => ({ cveID, dateAdded: '2024-05-01' })) }));
const epss = (scores: Record<string, number>) => new Response(gzipSync(`#model_version:v1\ncve,epss,percentile\n${[...filler(60_000).map((c) => `${c},0.02,0.5`), ...Object.entries(scores).map(([c, s]) => `${c},${s},0.9`)].join('\n')}\n`));
let lists = { kev: () => kev(), epss: () => epss({}) };
const asked: string[] = [];
vi.stubGlobal('fetch', async (input: string) => {
  asked.push(input);
  if (input.includes('cisa.gov')) return lists.kev();
  if (input.includes('empiricalsecurity')) return lists.epss();
  return new Response(JSON.stringify({ id: 7, name: 'shop', owner: { login: 'acme' }, language: 'JavaScript', default_branch: 'main', private: false, size: 10 }), { status: 200 });
});
const vuln = (cve: string, severity: RawFinding['severity']): RawFinding => ({ scanner: 'trivy', ruleId: cve, title: cve, description: '', severity, cve, file: 'package-lock.json', identity: cve, effort: 'Quick fix', suggestedFix: 'update', steps: [] });
const [quiet, attacked, likely, serious] = ['CVE-2024-1111', 'CVE-2024-2222', 'CVE-2024-3333', 'CVE-2024-4444'];

describe('known attacks', () => {
  useTestDb();
  let user: Client, toolDir: string;
  const scan = async () => { const { body } = await user.post('/scans', { url: 'https://github.com/acme/shop', branch: 'main', modules: ['sca'] }).expect(201); await runJobs(toolDir); return (await user.get(`/scans/${body.id}`).expect(200)).body; };
  const order = async (more = '') => (await user.get(`/findings${more}`).expect(200)).body.items.map((f: { cve: string }) => f.cve);

  beforeAll(async () => {
    toolDir = await mkdtemp(path.join(os.tmpdir(), 'osec-test-'));
    vi.mocked(tools.cloneRepo).mockResolvedValue('c'.repeat(40));
    vi.mocked(tools.trivyDependencies).mockResolvedValue({ findings: [vuln(quiet, 'medium'), vuln(attacked, 'low'), vuln(likely, 'medium'), vuln(serious, 'high')], log: '' });
    user = await register();
  });

  it('says that nothing is known before the lists are there', async () => {
    const result = await scan();
    expect(result.findings.every((f: { threat: unknown }) => f.threat === null)).toBe(true);
    expect(result.policyResults.find((p: { policy: string }) => p.policy === 'No Exploited Vulnerabilities')).toMatchObject({ passed: true, detail: '0 known to be exploited (allowed 0), 4 not compared with the list yet' });
  });

  it('updates stored findings, tells people once, and sorts by real danger', async () => {
    lists = { kev: () => kev(attacked), epss: () => epss({ [likely]: 0.876, [quiet]: 0.0004 }) };
    const before = await Notification.countDocuments();
    expect(await refreshThreats()).toBe(true);
    expect(await order()).toEqual([attacked, serious, likely, quiet]);
    const { body } = await user.get('/findings?attacked=1');
    expect(body).toMatchObject({ total: 1, attackedCount: 1, items: [{ cve: attacked, threat: { exploited: true, since: '2024-05-01', epss: null } }] });
    expect((await Finding.findOne({ cve: likely }).lean())!.threat).toEqual({ exploited: false, epss: 0.88 });
    expect(await Notification.countDocuments()).toBe(before + 1);
    expect(testOutbox.filter((m) => m.to === user.email && m.text.includes(attacked))).toHaveLength(1);
    // Only whole lists are asked for, never a single vulnerability.
    expect(asked.filter((u) => !u.includes('github')).some((u) => u.includes('CVE'))).toBe(false);

    expect(await refreshThreats()).toBe(false); // still fresh
    expect(await refreshThreats(new Date(Date.now() + 13 * HOUR))).toBe(true);
    expect(await Notification.countDocuments()).toBe(before + 1);
  });

  it('fails a scan with an attacked vulnerability, whatever its severity', async () => {
    const result = await scan();
    expect(result.findings[0]).toMatchObject({ cve: attacked, threat: { exploited: true } });
    expect(result).toMatchObject({ status: 'failed' });
    expect(result.policyResults.filter((p: { passed: boolean }) => !p.passed).map((p: { policy: string }) => p.policy)).toEqual(['No Exploited Vulnerabilities']);
    expect(evaluatePolicy({ name: 'x', category: 'gate', config: { failOnExploited: true } }, [{ severity: 'low', scanner: 'trivy', cve: 'x', threat: { exploited: false } }]).passed).toBe(true);
    await user.post('/policies', { name: 'Empty', description: 'x', category: 'gate', config: {} }).expect(400);
    await user.post('/policies', { name: 'Own', description: 'x', category: 'gate', config: { failOnExploited: true } }).expect(201);
  });

  it('keeps the last list if a download fails or is much too short', async () => {
    lists = { kev: () => new Response(JSON.stringify({ vulnerabilities: [] })), epss: () => new Response('no', { status: 500 }) };
    const later = new Date(Date.now() + 30 * HOUR);
    expect(await refreshThreats(later)).toBe(false);
    const feed = (await ThreatFeed.findById('kev').lean())!;
    expect(feed).toMatchObject({ count: 1201, error: 'The list has only 0 entries' });
    expect((await order())[0]).toBe(attacked);
    lists.kev = () => kev();
    expect(await refreshThreats(new Date(later.getTime() + 2 * HOUR))).toBe(true);
    expect((await order())[0]).toBe(serious); // taken off the list
  });

  it('does not tell others about an unshared repository', async () => {
    const other = await register();
    await Repository.updateOne({}, { shared: false, githubUser: other.id });
    lists.kev = () => kev(attacked);
    const before = await Notification.countDocuments();
    await refreshThreats(new Date(Date.now() + 60 * HOUR));
    expect(await Notification.countDocuments()).toBe(before);
  });
});
