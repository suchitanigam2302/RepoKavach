import { useState } from 'react';
import { Download, FileText, FileSpreadsheet, ShieldCheck, Bug, FolderGit2, ScanSearch } from 'lucide-react';
import { PageHeader, EmptyState } from '@/components/common/ui';
import { SearchInput, Select, Collapsible } from '@/components/common/controls';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { useToast } from '@/context/ToastContext';
import { reportHistory, repos, vulnerabilities, severityMeta } from '@/data/mock';

const repoStats = repos.slice(0, 6).map((r) => ({
  name: r.name,
  score: r.score,
  findings: r.openIssues,
}));

export default function Reports() {
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [format, setFormat] = useState('all');

  const filtered = reportHistory.filter((r) => {
    if (!r.name.toLowerCase().includes(query.toLowerCase())) return false;
    if (format !== 'all' && r.format !== format) return false;
    return true;
  });

  const download = (name: string, fmt: string) =>
    toast('success', `${fmt} report generated`, `${name} has been queued for download.`);

  const criticalCount = vulnerabilities.filter((v) => v.severity === 'critical').length;

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Reports']}
        title="Reports"
        subtitle="Security audit summaries, statistics and exportable reports."
        actions={
          <>
            <button className="btn-secondary" onClick={() => download('Q3 Security Audit — Full', 'CSV')}>
              <FileSpreadsheet className="w-4 h-4" /> Export CSV
            </button>
            <button className="btn-primary" onClick={() => download('Q3 Security Audit — Full', 'PDF')}>
              <FileText className="w-4 h-4" /> Download PDF
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        <div className="glass-panel p-6 lg:col-span-1">
          <h3 className="text-sm font-semibold text-white mb-1">Security Audit Summary</h3>
          <p className="text-xs text-slate-500 mb-5">Q3 2025 · July 1 – September 14</p>
          <div className="text-center py-2">
            <p className="text-5xl font-bold text-emerald-400">86</p>
            <p className="text-xs text-slate-500 uppercase tracking-wider mt-1">Overall security score</p>
          </div>
          <div className="mt-6 space-y-3">
            {[
              ['Critical vulnerabilities', String(criticalCount), 'text-red-400'],
              ['Open findings', String(vulnerabilities.filter((v) => v.status === 'open').length), 'text-yellow-400'],
              ['Resolved this quarter', String(vulnerabilities.filter((v) => v.status === 'resolved').length), 'text-emerald-400'],
              ['Repositories audited', '24', 'text-blue-400'],
            ].map(([k, v, c]) => (
              <div key={k} className="flex items-center justify-between text-sm">
                <span className="text-slate-400">{k}</span>
                <span className={`font-semibold ${c}`}>{v}</span>
              </div>
            ))}
          </div>
          <div className="mt-6 flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-emerald-500/[0.06] border border-emerald-500/20">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <p className="text-xs text-slate-400">
              Score improved by 12 points quarter-over-quarter. Two repositories remain below the 70-point gate.
            </p>
          </div>
        </div>

        <div className="glass-panel p-6 lg:col-span-2">
          <h3 className="text-sm font-semibold text-white mb-1">Vulnerability Statistics</h3>
          <p className="text-xs text-slate-500 mb-4">Severity mix across the scanned fleet</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
            {(['critical', 'high', 'medium', 'low'] as const).map((sev) => (
              <div key={sev} className={`rounded-lg border px-3 py-3.5 text-center ${severityMeta[sev].bg} ${severityMeta[sev].border}`}>
                <p className={`text-2xl font-bold ${severityMeta[sev].text}`}>
                  {vulnerabilities.filter((v) => v.severity === sev).length}
                </p>
                <p className="text-[10px] uppercase tracking-wider text-slate-500 mt-0.5">{severityMeta[sev].label}</p>
              </div>
            ))}
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={repoStats} margin={{ top: 0, right: 0, left: -25, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#64748B', fontSize: 10 }} axisLine={false} tickLine={false} interval={0} angle={-16} dy={8} height={44} />
                <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                <Bar dataKey="score" name="Security score" fill="#3B82F6" radius={[4, 4, 0, 0]} maxBarSize={38} />
                <Bar dataKey="findings" name="Open findings" fill="#F87171" radius={[4, 4, 0, 0]} maxBarSize={38} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <Collapsible title="Repository-wise reports" defaultOpen={false}>
        <div className="space-y-2">
          {repoStats.map((r) => (
            <div key={r.name} className="flex items-center gap-4 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.04]">
              <FolderGit2 className="w-4 h-4 text-blue-400 shrink-0" />
              <span className="text-sm font-medium text-white flex-1 min-w-0 truncate">{r.name}</span>
              <span className="text-xs text-slate-400 hidden sm:block">Score {r.score}</span>
              <span className="text-xs text-red-400 w-20 text-right">{r.findings} findings</span>
              <button
                onClick={() => download(r.name, 'PDF')}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> PDF
              </button>
              <button
                onClick={() => download(r.name, 'CSV')}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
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
        {filtered.length === 0 ? (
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
                    <td className="table-cell text-xs text-slate-400">{r.period}</td>
                    <td className="table-cell text-xs text-slate-400">{r.repos} / {r.scans}</td>
                    <td className="table-cell font-semibold text-emerald-400">{r.score}</td>
                    <td className="table-cell font-semibold text-red-400">{r.critical}</td>
                    <td className="table-cell text-xs text-slate-400">{r.createdAt}</td>
                    <td className="table-cell">
                      <button onClick={() => download(r.name, r.format)} className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300">
                        <Download className="w-3.5 h-3.5" /> Download
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const tooltipStyle = {
  background: 'rgba(13, 19, 36, 0.95)',
  border: '1px solid rgba(255,255,255,0.08)',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#E2E8F0',
};
