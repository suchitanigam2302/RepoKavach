import { useState } from 'react';
import { Link } from 'react-router-dom';
import { History, Eye, Download } from 'lucide-react';
import { Loadable, Pager } from '@/components/common/data';
import { PageHeader, StatusBadge, EmptyState, Modal, StatusBadge as SB } from '@/components/common/ui';
import { SearchInput, Select } from '@/components/common/controls';
import { useAccount } from '@/context/AuthContext';
import { statusMeta, triggerText } from '@/data/status';
import type { Page, Scan } from '@/data/types';
import { download } from '@/lib/api';
import { duration, formatDate, scoreColor } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { query as toQuery, useApi, useDebounced } from '@/lib/useApi';

const LIMIT = 25;

export default function ScanHistory() {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [detail, setDetail] = useState<Scan | null>(null);

  const [page, setPage] = useState(1);
  const { timezone } = useAccount().preferences;
  const { busy, act } = useAction();
  const filters = { q: useDebounced(query), status: statusFilter, days: dateFilter };
  const state = useApi<Page<Scan>>(`/scans${toQuery({ ...filters, page, limit: LIMIT })}`, (d) => (d.items.some((s) => s.status === 'running' || s.status === 'queued') ? 4000 : null));
  const filter = (set: (v: string) => void) => (v: string) => { set(v); setPage(1); };

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Scan History']}
        title="Scan History"
        subtitle="Every scan executed by RepoKavach, with outcomes and findings."
        actions={
          <button className="btn-secondary" disabled={busy} onClick={() => act(() => download(`/scans/export${toQuery(filters)}`))}>
            <Download className="w-4 h-4" /> Export CSV
          </button>
        }
      />

      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <SearchInput value={query} onChange={filter(setQuery)} placeholder="Search by repository or scan ID..." className="sm:max-w-xs" />
        <Select
          value={statusFilter}
          onChange={filter(setStatusFilter)}
          options={[
            { value: 'all', label: 'All statuses' },
            { value: 'passed', label: 'Passed' },
            { value: 'warning', label: 'Warning' },
            { value: 'failed', label: 'Failed' },
            { value: 'error', label: 'Error' },
            { value: 'running', label: 'Running' },
          ]}
          className="sm:w-40"
        />
        <Select
          value={dateFilter}
          onChange={filter(setDateFilter)}
          options={[
            { value: 'all', label: 'All time' },
            { value: '1', label: 'Last 24 hours' },
            { value: '7', label: 'Last 7 days' },
            { value: '30', label: 'Last 30 days' },
          ]}
          className="sm:w-40"
        />
      </div>

      <Loadable state={state}>{({ items, total }) => items.length === 0 ? (
        <div className="glass-panel">
          <EmptyState
            icon={History}
            title="No scans found"
            description="No scan matches these filters. New scans appear here as soon as they start."
          />
        </div>
      ) : (
        <div className="glass-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head">Scan ID</th>
                  <th className="table-head">Repository</th>
                  <th className="table-head">Branch</th>
                  <th className="table-head">Date</th>
                  <th className="table-head">Duration</th>
                  <th className="table-head">Findings</th>
                  <th className="table-head">Score</th>
                  <th className="table-head">Status</th>
                  <th className="table-head"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {items.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => setDetail(s)}
                    className="hover:bg-white/[0.02] transition-colors cursor-pointer"
                  >
                    <td className="table-cell font-mono text-xs text-blue-400">{s.id}</td>
                    <td className="table-cell font-medium text-white">{s.repo}</td>
                    <td className="table-cell font-mono text-xs text-slate-400">{s.branch}</td>
                    <td className="table-cell text-xs text-slate-400">{formatDate(s.createdAt, timezone)}</td>
                    <td className="table-cell text-xs">{duration(s.startedAt, s.finishedAt)}</td>
                    <td className="table-cell">
                      <span className="flex items-center gap-2 text-xs">
                        {(['critical', 'high', 'medium', 'low'] as const).map((sev) => (
                          <span
                            key={sev}
                            title={`${s.severityCounts[sev]} ${sev}`}
                            className={`w-6 h-6 rounded flex items-center justify-center font-semibold ${
                              s.severityCounts[sev] === 0
                                ? 'bg-surface-800 text-slate-600'
                                : sev === 'critical'
                                ? 'bg-red-500/15 text-red-400'
                                : sev === 'high'
                                ? 'bg-orange-500/15 text-orange-400'
                                : sev === 'medium'
                                ? 'bg-yellow-500/15 text-yellow-400'
                                : 'bg-emerald-500/15 text-emerald-400'
                            }`}
                          >
                            {s.severityCounts[sev]}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td className="table-cell">
                      <span className={`font-semibold ${scoreColor(s.score)}`}>{s.score ?? '—'}</span>
                    </td>
                    <td className="table-cell"><SB meta={statusMeta[s.status]} /></td>
                    <td className="table-cell">
                      <Link
                        to={`/scans/${s.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300"
                      >
                        <Eye className="w-3.5 h-3.5" /> Details
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={total} limit={LIMIT} onChange={setPage} />
        </div>
      )}</Loadable>

      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail ? `Scan ${detail.id}` : ''} width="max-w-2xl">
        {detail && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ['Repository', detail.repo],
                ['Branch', detail.branch],
                ['Duration', duration(detail.startedAt, detail.finishedAt)],
                ['Trigger', triggerText[detail.trigger]],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg bg-white/[0.03] border border-white/[0.05] px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">{k}</p>
                  <p className="text-sm font-medium text-white mt-0.5 truncate">{v}</p>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between">
              <StatusBadge meta={statusMeta[detail.status]} />
              <span className="text-xs text-slate-500">{formatDate(detail.createdAt, timezone)}</span>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Findings by severity</p>
              <div className="grid grid-cols-4 gap-3">
                {(['critical', 'high', 'medium', 'low'] as const).map((sev) => (
                  <div key={sev} className="rounded-lg bg-white/[0.03] border border-white/[0.05] px-3 py-3 text-center">
                    <p className={`text-xl font-bold ${
                      sev === 'critical' ? 'text-red-400' : sev === 'high' ? 'text-orange-400' : sev === 'medium' ? 'text-yellow-400' : 'text-emerald-400'
                    }`}>{detail.severityCounts[sev]}</p>
                    <p className="text-[10px] uppercase tracking-wider text-slate-500 mt-0.5">{sev}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-lg bg-white/[0.03] border border-white/[0.05] px-4 py-3 flex items-center justify-between">
              <span className="text-sm text-slate-300">Security score</span>
              <span className={`text-2xl font-bold ${scoreColor(detail.score)}`}>{detail.score ?? '—'}</span>
            </div>
            <div className="flex justify-end gap-3">
              <Link to={`/scans/${detail.id}`} className="btn-primary">View scan details</Link>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
