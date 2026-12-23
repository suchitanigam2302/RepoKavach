import { useMemo, useState } from 'react';
import { Bug, MapPin, Wrench, FileCode, CheckCircle2, EyeOff } from 'lucide-react';
import { PageHeader, EmptyState, Tabs, StatusBadge } from '@/components/common/ui';
import { SearchInput, Select, Toggle } from '@/components/common/controls';
import { vulnerabilities, severityMeta } from '@/data/mock';
import { useToast } from '@/context/ToastContext';
import type { Severity, Vulnerability } from '@/data/types';

const severities: Severity[] = ['critical', 'high', 'medium', 'low'];

export default function Vulnerabilities() {
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [repoFilter, setRepoFilter] = useState('all');
  const [activeTab, setActiveTab] = useState('all');
  const [selected, setSelected] = useState<Vulnerability | null>(null);
  const [onlyOpen, setOnlyOpen] = useState(false);

  const counts = useMemo(() => {
    const c: Record<Severity | 'all', number> = { all: 0, critical: 0, high: 0, medium: 0, low: 0 };
    vulnerabilities.forEach((v) => c[v.severity]++);
    c.all = vulnerabilities.length;
    return c;
  }, []);

  const repoNames = useMemo(() => Array.from(new Set(vulnerabilities.map((v) => v.repo))), []);

  const filtered = useMemo(
    () =>
      vulnerabilities.filter((v) => {
        if (activeTab !== 'all' && v.severity !== activeTab) return false;
        if (repoFilter !== 'all' && v.repo !== repoFilter) return false;
        if (onlyOpen && v.status !== 'open') return false;
        const q = query.toLowerCase();
        if (q && !`${v.title} ${v.cve} ${v.cwe} ${v.file}`.toLowerCase().includes(q)) return false;
        return true;
      }),
    [query, repoFilter, activeTab, onlyOpen]
  );

  const resolve = (v: Vulnerability) => {
    v.status = v.status === 'open' ? 'resolved' : 'open';
    setSelected({ ...v });
    toast(
      'success',
      v.status === 'resolved' ? 'Vulnerability resolved' : 'Reopened',
      `${v.cve !== '—' ? v.cve : v.cwe} — ${v.title}`
    );
  };

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Vulnerabilities']}
        title="Vulnerabilities"
        subtitle="Confirmed findings across all repositories, with remediation guidance."
      />

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        {severities.map((sev) => {
          const m = severityMeta[sev];
          return (
            <button
              key={sev}
              onClick={() => setActiveTab(activeTab === sev ? 'all' : sev)}
              className={`glass-panel glass-hover p-5 text-left transition-all ${
                activeTab === sev ? `ring-1 ${m.border}` : ''
              }`}
            >
              <div className="flex items-center justify-between mb-3">
                <span className={`badge ${m.bg} ${m.border} ${m.text}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${m.dot}`} /> {m.label}
                </span>
              </div>
              <p className={`text-3xl font-bold ${m.text}`}>{counts[sev]}</p>
              <p className="text-xs text-slate-500 mt-1">
                {sev === 'critical' ? 'Immediate action required' : sev === 'high' ? 'Fix within 7 days' : sev === 'medium' ? 'Fix within 30 days' : 'Track and schedule'}
              </p>
            </button>
          );
        })}
      </div>

      <div className="glass-panel overflow-hidden">
        <div className="px-5 pt-1">
          <Tabs
            tabs={[
              { id: 'all', label: 'All', count: counts.all },
              ...severities.map((s) => ({ id: s, label: severityMeta[s].label, count: counts[s] })),
            ]}
            active={activeTab}
            onChange={setActiveTab}
          />
        </div>

        <div className="flex flex-col sm:flex-row gap-3 px-5 py-4 border-b border-white/[0.06]">
          <SearchInput value={query} onChange={setQuery} placeholder="Search CVE, CWE, file..." className="sm:max-w-xs" />
          <Select
            value={repoFilter}
            onChange={setRepoFilter}
            options={[{ value: 'all', label: 'All repositories' }, ...repoNames.map((r) => ({ value: r, label: r }))]}
            className="sm:w-48"
          />
          <div className="flex items-center gap-2.5 sm:ml-auto">
            <span className="text-xs text-slate-400 whitespace-nowrap">Open only</span>
            <Toggle checked={onlyOpen} onChange={setOnlyOpen} />
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={Bug}
            title="No vulnerabilities found"
            description="Nothing matches the current filters. Great news if this is your whole fleet."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px]">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head">Severity</th>
                  <th className="table-head">Finding</th>
                  <th className="table-head">CVE / CWE</th>
                  <th className="table-head">Repository</th>
                  <th className="table-head">Location</th>
                  <th className="table-head">Status</th>
                  <th className="table-head"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filtered.map((v) => {
                  const m = severityMeta[v.severity];
                  return (
                    <tr
                      key={v.id}
                      onClick={() => setSelected(v)}
                      className="hover:bg-white/[0.02] transition-colors cursor-pointer"
                    >
                      <td className="table-cell">
                        <span className={`badge ${m.bg} ${m.border} ${m.text}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${m.dot}`} /> {m.label}
                        </span>
                      </td>
                      <td className="table-cell max-w-[260px]">
                        <span className="font-medium text-white block truncate">{v.title}</span>
                      </td>
                      <td className="table-cell">
                        <span className="font-mono text-xs text-slate-300 block">{v.cve}</span>
                        <span className="font-mono text-[10px] text-slate-500">{v.cwe}</span>
                      </td>
                      <td className="table-cell text-sm">{v.repo}</td>
                      <td className="table-cell">
                        <span className="font-mono text-xs text-slate-400 flex items-center gap-1.5">
                          <MapPin className="w-3 h-3 shrink-0" />
                          {v.file}:{v.line}
                        </span>
                      </td>
                      <td className="table-cell">
                        <span className={`text-xs font-medium ${
                          v.status === 'open' ? 'text-yellow-400' : v.status === 'resolved' ? 'text-emerald-400' : 'text-slate-500'
                        }`}>{v.status === 'open' ? 'Open' : v.status === 'resolved' ? 'Resolved' : 'Ignored'}</span>
                      </td>
                      <td className="table-cell">
                        <span className="text-xs font-medium text-blue-400">View</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <div className="fixed inset-0 z-[85]">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setSelected(null)} />
          <aside className="absolute right-0 top-0 bottom-0 w-full max-w-xl bg-surface-900 border-l border-white/[0.08] shadow-glass overflow-y-auto">
            <div className="sticky top-0 bg-surface-900/95 backdrop-blur border-b border-white/[0.06] px-6 py-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Vulnerability Detail</h2>
              <button onClick={() => setSelected(null)} className="text-xs text-slate-400 hover:text-white">Close</button>
            </div>
            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-white leading-snug">{selected.title}</h3>
                  <p className="text-xs text-slate-500 mt-1 font-mono">
                    {selected.cve !== '—' ? `${selected.cve} · ` : ''}{selected.cwe}
                  </p>
                </div>
                <StatusBadge meta={severityMeta[selected.severity]} />
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <Detail label="Repository" value={selected.repo} />
                <Detail label="Detected" value={selected.detected} />
                <Detail
                  label="Location"
                  value={`${selected.file}:${selected.line}`}
                  icon={<FileCode className="w-3.5 h-3.5" />}
                />
                <Detail label="Current status" value={selected.status === 'open' ? 'Open' : selected.status === 'resolved' ? 'Resolved' : 'Ignored'} />
              </div>

              <section>
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Description</h4>
                <p className="text-sm text-slate-300 leading-relaxed">{selected.description}</p>
              </section>

              <section className="rounded-lg bg-blue-500/[0.06] border border-blue-500/20 p-4">
                <h4 className="text-xs font-semibold text-blue-300 uppercase tracking-wider mb-2 flex items-center gap-2">
                  <Wrench className="w-3.5 h-3.5" /> Recommended remediation
                </h4>
                <p className="text-sm text-slate-300 leading-relaxed">{selected.remediation}</p>
              </section>

              <div className="flex flex-wrap gap-3 pt-2">
                {selected.status === 'open' ? (
                  <button className="btn-primary" onClick={() => resolve(selected)}>
                    <CheckCircle2 className="w-4 h-4" /> Mark as Resolved
                  </button>
                ) : (
                  <button className="btn-secondary" onClick={() => resolve(selected)}>Reopen</button>
                )}
                <button className="btn-secondary" onClick={() => { setSelected(null); toast('info', 'Finding ignored', 'This finding will not affect pipeline gates.'); }}>
                  <EyeOff className="w-4 h-4" /> Ignore Finding
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function Detail({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-white/[0.03] border border-white/[0.05] px-3 py-2.5">
      <p className="text-[10px] uppercase tracking-wider text-slate-500">{label}</p>
      <p className="text-sm font-medium text-white mt-0.5 flex items-center gap-1.5 truncate">{icon}{value}</p>
    </div>
  );
}
