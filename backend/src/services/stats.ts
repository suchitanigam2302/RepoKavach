import { Finding, Repository, Scan } from '../models/index.js';
import { completed, presentScan } from './scans.js';
import { countSeverities } from './scoring.js';
import { visible, visibleRepos, type Viewer } from './visibility.js';

const DAY = 86_400_000;
const average = (values: number[]) => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null);
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);
/** Days allowed to fix, as shown on the Vulnerabilities page. */
const fixWithin = { critical: 1, high: 7, medium: 30, low: 90 };

/** Everything the dashboard shows, worked out from stored scans and findings. Null means "no data yet". */
export async function workspaceStats(viewer: Viewer, days: number) {
  const mine = visible(viewer);
  const now = Date.now();
  const since = new Date(now - days * DAY);
  const previous = new Date(now - 2 * days * DAY);
  const [repositories, scans, open, resolved, newCritical] = await Promise.all([
    Repository.find(visibleRepos(viewer)).lean(),
    Scan.find(mine).select('-stages -findings').sort({ createdAt: -1 }).lean(),
    Finding.find({ ...mine, status: 'open' }).select('severity createdAt repository title').sort({ createdAt: -1 }).lean(),
    Finding.countDocuments({ ...mine, status: 'resolved', resolvedAt: { $gte: since } }),
    Finding.countDocuments({ ...mine, severity: 'critical', createdAt: { $gte: since } }),
  ]);
  const names = new Map(repositories.map((r) => [String(r._id), r]));
  const scored = scans.filter((s) => (completed as readonly string[]).includes(s.status));
  const latest = new Map<string, (typeof scans)[number]>();
  for (const s of scored) if (!latest.has(String(s.repository))) latest.set(String(s.repository), s);
  const severities = countSeverities(open);
  const inPeriod = (from: Date, to = new Date(now)) => scans.filter((s) => s.createdAt >= from && s.createdAt < to).length;

  // One point per step: the average of each repository's latest score at that moment.
  const steps = Math.min(days, 10);
  const oldestFirst = [...scored].reverse();
  const trend = Array.from({ length: steps }, (_, i) => new Date(now - ((steps - 1 - i) * days * DAY) / steps)).flatMap((date) => {
    const scores = new Map<string, number>();
    for (const s of oldestFirst) if ((s.finishedAt ?? s.createdAt) <= date && s.score != null) scores.set(String(s.repository), s.score);
    const score = average([...scores.values()]);
    return score === null ? [] : [{ date, score }];
  });

  const withCritical = new Set(open.filter((f) => f.severity === 'critical').map((f) => String(f.repository)));
  const onTime = open.filter((f) => now - f.createdAt.getTime() <= fixWithin[f.severity] * DAY).length;
  return {
    repositories: { total: repositories.length, added: repositories.filter((r) => r.createdAt >= since).length },
    scans: {
      total: scans.length, recent: inPeriod(since), previous: inPeriod(previous, since), completed: scored.length,
      failed: scans.filter((s) => s.status === 'failed').length, errors: scans.filter((s) => s.status === 'error').length,
      passedPercent: percent(scored.filter((s) => s.status !== 'failed').length, scored.length),
    },
    findings: { open: open.length, resolved, newCritical, severities },
    highRiskRepositories: repositories.filter((r) => r.score != null && r.score < 70).length,
    score: average(repositories.flatMap((r) => (r.score == null ? [] : [r.score]))),
    posture: {
      prevention: percent([...latest.keys()].filter((id) => !withCritical.has(id)).length, latest.size),
      management: latest.size ? (percent(onTime, open.length) ?? 100) : null,
      compliance: percent([...latest.values()].filter((s) => s.policyResults.every((p) => p.passed)).length, latest.size),
    },
    trend,
    recentScans: scans.slice(0, 5).map((s) => presentScan({ ...s, stages: [] } as never, names.get(String(s.repository)))),
    alerts: open.filter((f) => f.severity === 'critical' || f.severity === 'high')
      .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical')).slice(0, 5)
      .map((f) => ({ id: String(f._id), severity: f.severity, title: f.title, repo: names.get(String(f.repository))?.name ?? '', createdAt: f.createdAt })),
  };
}
