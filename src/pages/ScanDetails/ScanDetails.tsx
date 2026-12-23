import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, Clock, GitBranch, ScanSearch, MapPin, FileCode, Wrench,
  ShieldCheck, CalendarDays, Zap,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState } from '@/components/common/ui';
import { scans, statusMeta, severityMeta } from '@/data/mock';
import { getScanFindings } from '@/data/mockExtended';

export default function ScanDetails() {
  const { scanId } = useParams<{ scanId: string }>();
  const scan = useMemo(() => scans.find((s) => s.id === scanId), [scanId]);

  if (!scan) {
    return (
      <div className="glass-panel">
        <EmptyState
          icon={ScanSearch}
          title="Scan not found"
          description={`No scan matches the identifier "${scanId ?? ''}". It may have been removed.`}
          action={<Link to="/scan-history" className="btn-secondary">Back to Scan History</Link>}
        />
      </div>
    );
  }

  const { affectedFiles, relatedVulns } = getScanFindings(scan.id);

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Scan History', scan.id]}
        title={`Scan ${scan.id}`}
        subtitle={`Security scan of ${scan.repo}@${scan.branch}, triggered by ${scan.trigger}.`}
        actions={
          <Link to="/scan-history" className="btn-secondary">
            <ArrowLeft className="w-4 h-4" /> Back to History
          </Link>
        }
      />

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        <Metric icon={ScanSearch} label="Status" value={statusMeta[scan.status].label} tone={statusMeta[scan.status].text} badge />
        <Metric icon={ShieldCheck} label="Security score" value={String(scan.score)} tone={scan.score >= 85 ? 'text-emerald-400' : scan.score >= 70 ? 'text-yellow-400' : 'text-red-400'} />
        <Metric icon={Clock} label="Duration" value={scan.duration} tone="text-slate-200" />
        <Metric icon={CalendarDays} label="Completed" value={scan.date} tone="text-slate-200" small />
      </div>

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
            <span>{scan.trigger} trigger</span>
          </div>
        </div>

        <div className="glass-panel xl:col-span-2 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06]">
            <div>
              <h3 className="text-sm font-semibold text-white">Affected files</h3>
              <p className="text-xs text-slate-500 mt-0.5">Code locations flagged during this scan</p>
            </div>
          </div>
          {affectedFiles.length === 0 ? (
            <EmptyState
              icon={FileCode}
              title="No affected files"
              description="This scan reported no findings mapped to source locations — a clean run."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px]">
                <thead>
                  <tr className="border-b border-white/[0.06]">
                    <th className="table-head">File</th>
                    <th className="table-head">Finding</th>
                    <th className="table-head">Severity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {affectedFiles.map((f, i) => (
                    <tr key={i} className="hover:bg-white/[0.02] transition-colors">
                      <td className="table-cell">
                        <span className="font-mono text-xs text-blue-300 flex items-center gap-1.5">
                          <MapPin className="w-3 h-3 shrink-0" /> {f.file}:{f.line}
                        </span>
                      </td>
                      <td className="table-cell text-sm text-slate-300">{f.finding}</td>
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

      <div className="glass-panel overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <h3 className="text-sm font-semibold text-white">Recommendations</h3>
          <p className="text-xs text-slate-500 mt-0.5">Next steps based on this scan's outcome</p>
        </div>
        <div className="p-5 space-y-3">
          {relatedVulns.length === 0 ? (
            <div className="flex items-start gap-3 px-4 py-3.5 rounded-lg bg-emerald-500/[0.06] border border-emerald-500/20">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-sm text-slate-300">
                No remediation is required for this scan. Keep weekly scheduled scans enabled to maintain coverage.
              </p>
            </div>
          ) : (
            <>
              {relatedVulns.slice(0, 2).map((v) => (
                <div key={v.id} className="flex items-start gap-3 px-4 py-3.5 rounded-lg bg-white/[0.02] border border-white/[0.05]">
                  <Zap className={`w-4 h-4 shrink-0 mt-0.5 ${severityMeta[v.severity].text}`} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-slate-300">{v.remediation}</p>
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
      </div>
    </div>
  );
}

function Metric({
  icon: Icon, label, value, tone, small, badge,
}: {
  icon: typeof Clock;
  label: string;
  value: string;
  tone: string;
  small?: boolean;
  badge?: boolean;
}) {
  return (
    <div className="glass-panel p-5">
      <div className="flex items-center gap-2 text-xs text-slate-500 mb-2.5">
        <Icon className="w-3.5 h-3.5" /> {label}
      </div>
      {badge ? (
        <StatusBadge meta={statusMeta[scanStatusFor(value)]} />
      ) : (
        <p className={`${small ? 'text-sm' : 'text-2xl'} font-bold ${tone}`}>{value}</p>
      )}
    </div>
  );
}

function scanStatusFor(label: string): 'passed' | 'failed' | 'warning' {
  return label === 'Passed' ? 'passed' : label === 'Failed' ? 'failed' : 'warning';
}
