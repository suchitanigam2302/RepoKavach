import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { History, Eye, Download } from 'lucide-react';import { PageHeader, StatusBadge, EmptyState, Modal, StatusBadge as SB } from '@/components/common/ui';
import { SearchInput, Select } from '@/components/common/controls';
import { scans, statusMeta } from '@/data/mock';
import type { Scan } from '@/data/types';

export default function ScanHistory() {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [detail, setDetail] = useState<Scan | null>(null);

  const filtered = useMemo(
    () =>
      scans.filter((s) => {
        if (!s.repo.toLowerCase().includes(query.toLowerCase()) && !s.id.toLowerCase().includes(query.toLowerCase())) return false;
        if (statusFilter !== 'all' && s.status !== statusFilter) return false;
        if (dateFilter !== 'all') {
          const days = Number(dateFilter);
          const cutoff = new Date('2025-09-14').getTime() - days * 86400000;
          if (new Date(s.date).getTime() < cutoff) return false;
        }
        return true;
      }),
    [query, statusFilter, dateFilter]
  );

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Scan History']}
        title="Scan History"
        subtitle="Every scan executed by OSEC, with outcomes and findings."
        actions={
          <button className="btn-secondary" onClick={() => window.alert('CSV export is simulated in this prototype.')}>
            <Download className="w-4 h-4" /> Export CSV
          </button>
        }
      />

      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <SearchInput value={query} onChange={setQuery} placeholder="Search by repository or scan ID..." className="sm:max-w-xs" />
        <Select
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All statuses' },
            { value: 'passed', label: 'Passed' },
            { value: 'warning', label: 'Warning' },
            { value: 'failed', label: 'Failed' },
          ]}
          className="sm:w-40"
        />
        <Select
          value={dateFilter}
          onChange={setDateFilter}
          options={[
            { value: 'all', label: 'All time' },
            { value: '1', label: 'Last 24 hours' },
            { value: '3', label: 'Last 3 days' },
            { value: '7', label: 'Last 7 days' },
          ]}
          className="sm:w-40"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="glass-panel">
          <EmptyState
            icon={History}
            title="No scans match your filters"
            description="Adjust the search, status, or date range to find the scan you are looking for."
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
                {filtered.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => setDetail(s)}
                    className="hover:bg-white/[0.02] transition-colors cursor-pointer"
                  >                    <td className="table-cell font-mono text-xs text-blue-400">{s.id}</td>
                    <td className="table-cell font-medium text-white">{s.repo}</td>
                    <td className="table-cell font-mono text-xs text-slate-400">{s.branch}</td>
                    <td className="table-cell text-xs text-slate-400">{s.date}</td>
                    <td className="table-cell text-xs">{s.duration}</td>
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
                      <span className={`font-semibold ${
                        s.score >= 85 ? 'text-emerald-400' : s.score >= 70 ? 'text-yellow-400' : 'text-red-400'
                      }`}>{s.score}</span>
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
        </div>
      )}

      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail ? `Scan ${detail.id}` : ''} width="max-w-2xl">
        {detail && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ['Repository', detail.repo],
                ['Branch', detail.branch],
                ['Duration', detail.duration],
                ['Trigger', detail.trigger],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg bg-white/[0.03] border border-white/[0.05] px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">{k}</p>
                  <p className="text-sm font-medium text-white mt-0.5 truncate">{v}</p>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between">
              <StatusBadge meta={statusMeta[detail.status]} />
              <span className="text-xs text-slate-500">{detail.date}</span>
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
              <span className={`text-2xl font-bold ${
                detail.score >= 85 ? 'text-emerald-400' : detail.score >= 70 ? 'text-yellow-400' : 'text-red-400'
              }`}>{detail.score}</span>
            </div>
            <div className="flex justify-end gap-3">
              <Link to="/vulnerabilities" className="btn-primary">View related vulnerabilities</Link>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
