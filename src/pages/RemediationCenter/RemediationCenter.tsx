import { useMemo, useState } from 'react';
import {
  Wrench, CheckCircle2, Circle, CircleDot, MapPin, ChevronDown, ChevronUp,
  ClipboardCheck, Clock, Filter,
} from 'lucide-react';
import { PageHeader, EmptyState, StatusBadge } from '@/components/common/ui';
import { SearchInput, Select } from '@/components/common/controls';
import { useToast } from '@/context/ToastContext';
import { remediations as seedRemediations } from '@/data/mockExtended';
import { severityMeta } from '@/data/mock';
import type { RemediationItem } from '@/data/types';

const statusMetaMap = {
  unresolved: { label: 'Unresolved', text: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/30', dot: 'bg-red-400' },
  'in-progress': { label: 'In Progress', text: 'text-yellow-400', bg: 'bg-yellow-500/10', border: 'border-yellow-500/30', dot: 'bg-yellow-400' },
  resolved: { label: 'Resolved', text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', dot: 'bg-emerald-400' },
} as const;

const effortTone: Record<RemediationItem['effort'], string> = {
  'Quick fix': 'text-emerald-400',
  Moderate: 'text-yellow-400',
  'Major refactor': 'text-red-400',
};

export default function RemediationCenter() {
  const { toast } = useToast();
  const [items, setItems] = useState<RemediationItem[]>(seedRemediations);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [expanded, setExpanded] = useState<string | null>(seedRemediations[0]?.id ?? null);

  const updateStatus = (id: string, status: RemediationItem['status']) => {
    setItems((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
    const item = items.find((r) => r.id === id);
    toast(
      status === 'resolved' ? 'success' : 'info',
      `Marked ${statusMetaMap[status].label.toLowerCase()}`,
      item ? `${item.cve !== '—' ? item.cve : item.cwe} — ${item.title}` : undefined
    );
  };

  const filtered = useMemo(
    () =>
      items.filter((r) => {
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (severityFilter !== 'all' && r.severity !== severityFilter) return false;
        const q = query.toLowerCase();
        if (q && !`${r.title} ${r.cve} ${r.cwe} ${r.repo} ${r.file}`.toLowerCase().includes(q)) return false;
        return true;
      }),
    [items, query, statusFilter, severityFilter]
  );

  const counts = {
    unresolved: items.filter((r) => r.status === 'unresolved').length,
    'in-progress': items.filter((r) => r.status === 'in-progress').length,
    resolved: items.filter((r) => r.status === 'resolved').length,
  };

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Remediation Center']}
        title="Remediation Center"
        subtitle="Suggested fixes and step-by-step guidance for every confirmed finding."
      />

      <div className="grid grid-cols-3 gap-4 mb-6">
        {(['unresolved', 'in-progress', 'resolved'] as const).map((s) => {
          const m = statusMetaMap[s];
          const Icon = s === 'resolved' ? CheckCircle2 : s === 'in-progress' ? CircleDot : Circle;
          return (
            <button
              key={s}
              onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}
              className={`glass-panel glass-hover p-5 text-left ${statusFilter === s ? `ring-1 ${m.border}` : ''}`}
            >
              <div className="flex items-center justify-between mb-3">
                <span className={`w-9 h-9 rounded-lg border flex items-center justify-center ${m.bg} ${m.border}`}>
                  <Icon className={`w-4.5 h-4.5 w-[18px] h-[18px] ${m.text}`} />
                </span>
                <span className={`badge ${m.bg} ${m.border} ${m.text}`}>{m.label}</span>
              </div>
              <p className={`text-3xl font-bold ${m.text}`}>{counts[s]}</p>
              <p className="text-xs text-slate-500 mt-1">remediation items</p>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <SearchInput value={query} onChange={setQuery} placeholder="Search CVE, CWE, file or repo..." className="sm:max-w-xs" />
        <Select
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All statuses' },
            { value: 'unresolved', label: 'Unresolved' },
            { value: 'in-progress', label: 'In progress' },
            { value: 'resolved', label: 'Resolved' },
          ]}
          className="sm:w-40"
        />
        <Select
          value={severityFilter}
          onChange={setSeverityFilter}
          options={[
            { value: 'all', label: 'All severities' },
            { value: 'critical', label: 'Critical' },
            { value: 'high', label: 'High' },
            { value: 'medium', label: 'Medium' },
            { value: 'low', label: 'Low' },
          ]}
          className="sm:w-40"
        />
        <p className="text-xs text-slate-500 self-center sm:ml-auto flex items-center gap-1.5">
          <Filter className="w-3.5 h-3.5" /> {filtered.length} of {items.length} shown
        </p>
      </div>

      {filtered.length === 0 ? (
        <div className="glass-panel">
          <EmptyState
            icon={Wrench}
            title="No remediation items found"
            description="Nothing matches the current filters. All clear in this category."
          />
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((r) => {
            const m = severityMeta[r.severity];
            const sm = statusMetaMap[r.status];
            const open = expanded === r.id;
            return (
              <div key={r.id} className="glass-panel overflow-hidden">
                <button
                  onClick={() => setExpanded(open ? null : r.id)}
                  className="w-full flex items-start gap-4 px-5 py-4 text-left hover:bg-white/[0.02] transition-colors"
                >
                  <span className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${m.bg} ${m.border}`}>
                    <Wrench className={`w-4 h-4 ${m.text}`} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-white">{r.title}</p>
                      <StatusBadge meta={m} />
                      <span className={`badge ${sm.bg} ${sm.border} ${sm.text}`}>{sm.label}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1.5 font-mono">
                      {r.cve !== '—' ? `${r.cve} · ` : ''}{r.cwe} · {r.repo} · <MapPin className="w-3 h-3 inline" /> {r.file}:{r.line}
                    </p>
                  </div>
                  <div className="hidden sm:flex flex-col items-end gap-1.5 shrink-0">
                    <span className={`text-xs font-medium ${effortTone[r.effort]}`}>{r.effort}</span>
                    {open ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                  </div>
                </button>

                {open && (
                  <div className="px-5 pb-5 pt-1 border-t border-white/[0.04]">
                    <div className="mt-4 rounded-lg bg-blue-500/[0.06] border border-blue-500/20 px-4 py-3">
                      <p className="text-xs font-semibold text-blue-300 uppercase tracking-wider mb-1">Suggested fix</p>
                      <p className="text-sm text-slate-300">{r.suggestedFix}</p>
                    </div>

                    <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mt-5 mb-3 flex items-center gap-2">
                      <ClipboardCheck className="w-3.5 h-3.5" /> Remediation steps
                    </p>
                    <ol className="space-y-2">
                      {r.steps.map((step) => (
                        <li key={step.id} className="flex items-start gap-3 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.04]">
                          <span className="w-5 h-5 rounded-full bg-surface-700 text-[10px] font-bold text-slate-300 flex items-center justify-center shrink-0 mt-0.5">
                            {step.order}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-slate-300">{step.instruction}</p>
                            {step.code && (
                              <pre className="mt-2 px-3 py-2 rounded bg-surface-950/80 border border-white/[0.05] font-mono text-[11px] text-emerald-300 overflow-x-auto">
                                {step.code}
                              </pre>
                            )}
                          </div>
                        </li>
                      ))}
                    </ol>

                    <div className="flex flex-wrap items-center gap-3 mt-5 pt-4 border-t border-white/[0.05]">
                      {r.status !== 'resolved' && (
                        <button className="btn-primary !py-2 text-xs" onClick={() => updateStatus(r.id, 'resolved')}>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Mark Resolved
                        </button>
                      )}
                      {r.status === 'unresolved' && (
                        <button className="btn-secondary !py-2 text-xs" onClick={() => updateStatus(r.id, 'in-progress')}>
                          <Clock className="w-3.5 h-3.5" /> Start Remediation
                        </button>
                      )}
                      {r.status !== 'unresolved' && (
                        <button className="btn-secondary !py-2 text-xs" onClick={() => updateStatus(r.id, 'unresolved')}>
                          Reopen
                        </button>
                      )}
                      <span className="text-xs text-slate-500 sm:ml-auto">Effort estimate: <span className={effortTone[r.effort]}>{r.effort}</span></span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
