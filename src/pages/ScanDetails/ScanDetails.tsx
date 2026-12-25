import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, Clock, GitBranch, ScanSearch, MapPin, FileCode, Wrench,
  ShieldCheck, CalendarDays, Download, Zap, XCircle,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState, SkeletonRows } from '@/components/common/ui';
import { ThreatBadge } from '@/components/common/Threat';
import { JobPanel } from '@/components/common/JobPanel';
import { StageList } from '@/components/common/StageList';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { isJobActive, severityMeta, statusMeta, triggerText } from '@/data/status';
import type { ScanDetail } from '@/data/types';
import { api, download } from '@/lib/api';
import { duration, formatDate, location, scoreColor } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

const isActive = (scan: ScanDetail) => scan.status === 'queued' || scan.status === 'running';

export default function ScanDetails() {
  const { scanId } = useParams<{ scanId: string }>();
  const { timezone } = useAccount().preferences;
  const canEdit = useCanEdit();
  const { busy, act } = useAction();
  const { data: scan, error, reload } = useApi<ScanDetail>(`/scans/${scanId}`, (s) => (isActive(s) || isJobActive(s.job) ? 2000 : null));

  if (!scan && !error) return <div className="glass-panel overflow-hidden"><SkeletonRows /></div>;
  if (!scan) {
    return (
      <div className="glass-panel">
        <EmptyState
          icon={ScanSearch}
          title="Scan not found"
          description={error || `No scan matches "${scanId ?? ''}".`}
          action={<Link to="/scan-history" className="btn-secondary">Back to Scan History</Link>}
        />
      </div>
    );
  }

  const active = isActive(scan);
  const complete = scan.score !== null;
  const cancel = () => act(async () => { await api.post(`/scans/${scan.id}/cancel`); await reload(); });

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Scan History', scan.id]}
        title={`Scan ${scan.id}`}
        subtitle={`Security scan of ${scan.repo}@${scan.branch}, ${triggerText[scan.trigger]}.`}
        actions={
          <>
            {active && canEdit && <button className="btn-danger" onClick={cancel} disabled={busy}><XCircle className="w-4 h-4" /> Cancel scan</button>}
            {complete && <button className="btn-secondary" disabled={busy} title="For GitHub code scanning and editors" onClick={() => act(() => download(`/scans/${scan.id}/sarif`))}><Download className="w-4 h-4" /> SARIF</button>}
            <Link to="/scan-history" className="btn-secondary">
              <ArrowLeft className="w-4 h-4" /> Back to History
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        <Metric icon={ScanSearch} label="Status" value={<StatusBadge meta={statusMeta[scan.status]} />} />
        <Metric icon={ShieldCheck} label="Security score" value={scan.score ?? '—'} tone={scoreColor(scan.score)} />
        <Metric icon={Clock} label="Duration" value={duration(scan.startedAt, scan.finishedAt)} tone="text-slate-200" />
        <Metric icon={CalendarDays} label="Completed" value={formatDate(scan.finishedAt, timezone)} tone="text-slate-200" small />
      </div>

      {scan.error && (
        <div role="alert" className="mb-6 flex items-start gap-3 px-4 py-3 rounded-lg bg-orange-500/10 border border-orange-500/30">
          <XCircle className="w-5 h-5 text-orange-400 shrink-0" />
          <p className="text-sm text-slate-300 break-words min-w-0">This scan did not finish, so it has no result. {scan.error}</p>
        </div>
      )}

      <div className="glass-panel p-5 mb-6">
        <h3 className="text-sm font-semibold text-white mb-4">Stages</h3>
        <StageList stages={scan.stages} />
      </div>

      {scan.job && <div className="glass-panel p-5 mb-6"><JobPanel job={scan.job} /></div>}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 mb-6">
        <div className="glass-panel p-5">
          <h3 className="text-sm font-semibold text-white mb-4">Findings by severity</h3>
          <div className="space-y-3">
            {(['critical', 'high', 'medium', 'low'] as const).map((sev) => {
              const count = scan.severityCounts[sev];
              const m = severityMeta[sev];
              const total = Object.values(scan.severityCounts).reduce((a, b) => a + b, 0) || 1;
              return (
                <div key={sev}>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className={`font-medium ${m.text}`}>{m.label}</span>
                    <span className="text-slate-400">{count}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface-800 overflow-hidden">
                    <div className={`h-full rounded-full ${m.dot}`} style={{ width: `${(count / total) * 100}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-5 pt-4 border-t border-white/[0.05] flex items-center gap-2.5 text-xs text-slate-400">
            <GitBranch className="w-3.5 h-3.5 shrink-0" />
            <span className="font-mono">{scan.branch}</span>
            <span className="text-slate-600">·</span>
            <span>{triggerText[scan.trigger]}</span>
          </div>
        </div>

        <div className="glass-panel xl:col-span-2 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06]">
            <div>
              <h3 className="text-sm font-semibold text-white">Affected files</h3>
              <p className="text-xs text-slate-500 mt-0.5">Most serious first{scan.findingCount > scan.findings.length && `, ${scan.findings.length} of ${scan.findingCount} shown`}</p>
            </div>
          </div>
          {scan.findings.length === 0 ? (
            <EmptyState
              icon={FileCode}
              title={complete ? 'No affected files' : 'No results'}
              description={complete ? 'The checks you selected found nothing.' : active ? 'Results appear when the scan finishes.' : 'This scan did not finish.'}
            />
          ) : (
            <div className="overflow-auto max-h-[28rem]">
              <table className="w-full min-w-[560px]">
                <thead>
                  <tr className="border-b border-white/[0.06]">
                    <th className="table-head">File</th>
                    <th className="table-head">Finding</th>
                    <th className="table-head">Severity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {scan.findings.map((f) => (
                    <tr key={f.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="table-cell">
                        <span className="font-mono text-xs text-blue-300 flex items-center gap-1.5">
                          <MapPin className="w-3 h-3 shrink-0" /> {location(f)}
                        </span>
                      </td>
                      <td className="table-cell text-sm text-slate-300">{f.title} <ThreatBadge threat={f.threat} /></td>
                      <td className="table-cell">
                        <StatusBadge meta={severityMeta[f.severity]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {complete && scan.policyResults.length > 0 && (
        <div className="glass-panel p-5 mb-6">
          <h3 className="text-sm font-semibold text-white mb-3">Policy checks</h3>
          <div className="space-y-2">
            {scan.policyResults.map((p) => (
              <div key={p.policy} className="flex items-center gap-3 text-sm">
                <StatusBadge meta={statusMeta[p.passed ? 'passed' : p.blocking ? 'failed' : 'warning']} />
                <span className="text-slate-200">{p.policy}</span>
                <span className="text-xs text-slate-500 ml-auto text-right">{p.detail}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {complete && <div className="glass-panel overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <h3 className="text-sm font-semibold text-white">Recommendations</h3>
          <p className="text-xs text-slate-500 mt-0.5">Next steps based on this scan's outcome</p>
        </div>
        <div className="p-5 space-y-3">
          {scan.findings.length === 0 ? (
            <div className="flex items-start gap-3 px-4 py-3.5 rounded-lg bg-emerald-500/[0.06] border border-emerald-500/20">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-sm text-slate-300">
                Nothing to fix from this scan. Scan again after your next changes.
              </p>
            </div>
          ) : (
            <>
              {scan.findings.slice(0, 3).map((v) => (
                <div key={v.id} className="flex items-start gap-3 px-4 py-3.5 rounded-lg bg-white/[0.02] border border-white/[0.05]">
                  <Zap className={`w-4 h-4 shrink-0 mt-0.5 ${severityMeta[v.severity].text}`} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-slate-300">{v.remediation.suggestedFix}</p>
                    <p className="text-xs text-slate-500 mt-1.5">{v.title}</p>
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap gap-3 pt-2">
                <Link to="/remediation" className="btn-primary">
                  <Wrench className="w-4 h-4" /> Open Remediation Center
                </Link>
                <Link to="/vulnerabilities" className="btn-secondary">View all vulnerabilities</Link>
              </div>
            </>
          )}
        </div>
      </div>}
    </div>
  );
}

function Metric({
  icon: Icon, label, value, tone = '', small,
}: {
  icon: typeof Clock;
  label: string;
  value: ReactNode;
  tone?: string;
  small?: boolean;
}) {
  return (
    <div className="glass-panel p-5">
      <div className="flex items-center gap-2 text-xs text-slate-500 mb-2.5">
        <Icon className="w-3.5 h-3.5" /> {label}
      </div>
      <div className={`${small ? 'text-sm' : 'text-2xl'} font-bold ${tone}`}>{value}</div>
    </div>
  );
}
