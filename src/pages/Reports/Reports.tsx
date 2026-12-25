import { useEffect, useRef, useState } from 'react';
import { Download, FileText, FileSpreadsheet, ShieldCheck, FolderGit2 } from 'lucide-react';
import { PageHeader, EmptyState, Spinner, StatusBadge } from '@/components/common/ui';
import { SearchInput, Select, Collapsible } from '@/components/common/controls';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { Loadable } from '@/components/common/data';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { useRepos } from '@/context/DataContext';
import { useToast } from '@/context/ToastContext';
import { severityMeta, statusMeta } from '@/data/status';
import type { DashboardStats, ReportSummary } from '@/data/types';
import { api, download, errorMessage } from '@/lib/api';
import { formatDate, scoreColor } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

const DAYS = 90;

export default function Reports() {
  const { toast } = useToast();
  const { timezone } = useAccount().preferences;
  const canEdit = useCanEdit();
  const { busy, act } = useAction();
  const [query, setQuery] = useState('');
  const [format, setFormat] = useState('all');
  const repos = useRepos().data ?? [];
  const history = useApi<ReportSummary[]>('/reports', (d) => (d.some((r) => r.status === 'queued' || r.status === 'running') ? 1500 : null));
  const stats = useApi<DashboardStats>(`/dashboard?days=${DAYS}`).data;
  const scanned = repos.filter((r) => r.score !== null);
  const repoStats = scanned.slice(0, 6).map((r) => ({ name: r.name, score: r.score, findings: r.openIssues }));
  const [now] = useState(() => new Date());
  const from = new Date(now.getTime() - DAYS * 86_400_000).toISOString();

  /** Asked for on this page, and downloaded as soon as a worker has made them. */
  const wanted = useRef(new Set<string>());
  const create = (fmt: 'PDF' | 'CSV', repository?: string) => act(async () => {
    const { data } = await api.post<{ id: string }>('/reports', { format: fmt, repository, days: DAYS });
    wanted.current.add(data.id);
    toast('info', `Creating the ${fmt} report`, 'It downloads by itself when it is ready. You can also find it in Report History.');
    await history.reload();
  });
  useEffect(() => {
    for (const r of history.data ?? []) {
      if (!wanted.current.has(r.id) || (r.status !== 'ready' && r.status !== 'failed')) continue;
      wanted.current.delete(r.id);
      if (r.status === 'failed') toast('error', `The ${r.format} report could not be created`, r.error ?? '');
      else download(`/reports/${r.id}/download`).then(
        () => toast('success', `${r.format} report ready`, 'It was downloaded and saved in Report History.'),
        (err) => toast('error', 'The report could not be downloaded', errorMessage(err)),
      );
    }
  }, [history.data, toast]);

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Reports']}
        title="Reports"
        subtitle="Security audit summaries, statistics and exportable reports."
        actions={canEdit &&
          <>
            <button className="btn-secondary" disabled={busy} onClick={() => create('CSV')}>
              <FileSpreadsheet className="w-4 h-4" /> Export CSV
            </button>
            <button className="btn-primary" disabled={busy} onClick={() => create('PDF')}>
              <FileText className="w-4 h-4" /> Download PDF
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        <div className="glass-panel p-6 lg:col-span-1">
          <h3 className="text-sm font-semibold text-white mb-1">Security Audit Summary</h3>
          <p className="text-xs text-slate-500 mb-5">{formatDate(from, timezone, false)} – {formatDate(now.toISOString(), timezone, false)}</p>
          <div className="text-center py-2">
            <p className={`text-5xl font-bold ${scoreColor(stats?.score ?? null)}`}>{stats?.score ?? '—'}</p>
            <p className="text-xs text-slate-500 uppercase tracking-wider mt-1">Overall security score</p>
          </div>
          <div className="mt-6 space-y-3">
            {[
              ['Critical vulnerabilities', stats?.findings.severities.critical, 'text-red-400'],
              ['Open findings', stats?.findings.open, 'text-yellow-400'],
              [`Resolved in ${DAYS} days`, stats?.findings.resolved, 'text-emerald-400'],
              ['Repositories scanned', scanned.length, 'text-blue-400'],
            ].map(([k, v, c]) => (
              <div key={k} className="flex items-center justify-between text-sm">
                <span className="text-slate-400">{k}</span>
                <span className={`font-semibold ${c}`}>{v ?? '—'}</span>
              </div>
            ))}
          </div>
          <div className="mt-6 flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-emerald-500/[0.06] border border-emerald-500/20">
            <ShieldCheck className={`w-4 h-4 shrink-0 mt-0.5 ${stats?.highRiskRepositories ? 'text-red-400' : 'text-emerald-400'}`} />
            <p className="text-xs text-slate-400">
              {!stats?.scans.completed ? 'Run a scan to fill this summary.' : stats.highRiskRepositories ? `${stats.highRiskRepositories} of ${scanned.length} scanned repositories score below 70.` : 'No scanned repository scores below 70.'}
            </p>
          </div>
        </div>

        <div className="glass-panel p-6 lg:col-span-2">
          <h3 className="text-sm font-semibold text-white mb-1">Vulnerability Statistics</h3>
          <p className="text-xs text-slate-500 mb-4">Open findings, and scores by repository</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
            {(['critical', 'high', 'medium', 'low'] as const).map((sev) => (
              <div key={sev} className={`rounded-lg border px-3 py-3.5 text-center ${severityMeta[sev].bg} ${severityMeta[sev].border}`}>
                <p className={`text-2xl font-bold ${severityMeta[sev].text}`}>
                  {stats?.findings.severities[sev] ?? '—'}
                </p>
                <p className="text-[10px] uppercase tracking-wider text-slate-500 mt-0.5">{severityMeta[sev].label}</p>
              </div>
            ))}
          </div>
          <div className="h-56">
            {repoStats.length === 0 ? (
              <EmptyState icon={FolderGit2} title="No scanned repositories" description="Repository scores appear here after a scan." />
            ) : <ResponsiveContainer width="100%" height="100%">
              <BarChart data={repoStats} margin={{ top: 0, right: 0, left: -25, bottom: 0 }}>
                <CartesianGrid stroke="rgb(var(--white) / 0.05)" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#64748B', fontSize: 10 }} axisLine={false} tickLine={false} interval={0} angle={-16} dy={8} height={44} />
                <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgb(var(--white) / 0.03)' }} />
                <Bar dataKey="score" name="Security score" fill="#3B82F6" radius={[4, 4, 0, 0]} maxBarSize={38} />
                <Bar dataKey="findings" name="Open findings" fill="#F87171" radius={[4, 4, 0, 0]} maxBarSize={38} />
              </BarChart>
            </ResponsiveContainer>}
          </div>
        </div>
      </div>

      <Collapsible title="Repository-wise reports" defaultOpen={false}>
        <div className="space-y-2">
          {repos.length === 0 && <p className="text-xs text-slate-500">No repositories connected.</p>}
          {repos.map((r) => (
            <div key={r.id} className="flex items-center gap-4 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.04]">
              <FolderGit2 className="w-4 h-4 text-blue-400 shrink-0" />
              <span className="text-sm font-medium text-white flex-1 min-w-0 truncate">{r.name}</span>
              <span className="text-xs text-slate-400 hidden sm:block">Score {r.score ?? '—'}</span>
              <span className="text-xs text-red-400 w-20 text-right">{r.openIssues} findings</span>
              {canEdit && <><button
                disabled={busy} onClick={() => create('PDF', r.id)}
                className="disabled:opacity-50 text-xs font-medium text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> PDF
              </button>
              <button
                disabled={busy} onClick={() => create('CSV', r.id)}
                className="disabled:opacity-50 text-xs font-medium text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button></>}
            </div>
          ))}
        </div>
      </Collapsible>

      <div className="glass-panel mt-6 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-5 py-4 border-b border-white/[0.06]">
          <div>
            <h3 className="text-sm font-semibold text-white">Report History</h3>
            <p className="text-xs text-slate-500 mt-0.5">Previously generated audit reports</p>
          </div>
          <div className="sm:ml-auto flex gap-3">
            <SearchInput value={query} onChange={setQuery} placeholder="Search reports..." className="sm:w-52" />
            <Select
              value={format}
              onChange={setFormat}
              options={[
                { value: 'all', label: 'All formats' },
                { value: 'PDF', label: 'PDF' },
                { value: 'CSV', label: 'CSV' },
              ]}
              className="sm:w-32"
            />
          </div>
        </div>
        <Loadable state={history}>{(reports) => {
          const filtered = reports.filter((r) => r.name.toLowerCase().includes(query.toLowerCase()) && (format === 'all' || r.format === format));
          return filtered.length === 0 ? (
          <EmptyState icon={FileText} title="No reports found" description="Adjust your search or generate a new report above." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head">Report</th>
                  <th className="table-head">Period</th>
                  <th className="table-head">Repos / Scans</th>
                  <th className="table-head">Score</th>
                  <th className="table-head">Critical</th>
                  <th className="table-head">Created</th>
                  <th className="table-head"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="table-cell">
                      <span className="flex items-center gap-2.5 font-medium text-white">
                        {r.format === 'PDF' ? <FileText className="w-4 h-4 text-red-400" /> : <FileSpreadsheet className="w-4 h-4 text-emerald-400" />}
                        {r.name}
                      </span>
                    </td>
                    <td className="table-cell text-xs text-slate-400">{formatDate(r.periodStart, timezone, false)} – {formatDate(r.periodEnd, timezone, false)}</td>
                    <td className="table-cell text-xs text-slate-400">{r.status === 'ready' ? `${r.repos} / ${r.scans}` : '—'}</td>
                    <td className="table-cell font-semibold"><span className={scoreColor(r.score)}>{r.score ?? '—'}</span></td>
                    <td className="table-cell font-semibold text-red-400">{r.status === 'ready' ? r.critical : '—'}</td>
                    <td className="table-cell text-xs text-slate-400">{formatDate(r.createdAt, timezone)}</td>
                    <td className="table-cell">
                      {r.status === 'ready' ? (
                        <button disabled={busy} onClick={() => act(() => download(`/reports/${r.id}/download`))} className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300">
                          <Download className="w-3.5 h-3.5" /> Download
                        </button>
                      ) : r.status === 'failed' ? (
                        <span title={r.error ?? undefined}><StatusBadge meta={statusMeta.failed} /></span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs text-slate-400"><Spinner className="w-3.5 h-3.5" /> {r.status === 'running' ? 'Being made' : 'Waiting'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          );
        }}</Loadable>
      </div>
    </div>
  );
}

const tooltipStyle = {
  background: 'rgb(var(--surface-850) / 0.95)',
  border: '1px solid rgb(var(--white) / 0.08)',
  borderRadius: '8px',
  fontSize: '12px',
  color: 'rgb(var(--slate-200))',
};
