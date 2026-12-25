import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bug, MapPin, Wrench, FileCode, CheckCircle2, EyeOff, Flame } from 'lucide-react';
import { PageHeader, EmptyState, Tabs, StatusBadge } from '@/components/common/ui';
import { ClosurePanel } from '@/components/common/ClosurePanel';
import { ThreatBadge, ThreatNote } from '@/components/common/Threat';
import { TaskPanel } from '@/components/common/TaskPanel';
import { SearchInput, Select, Toggle } from '@/components/common/controls';
import { Loadable, Pager } from '@/components/common/data';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { remediationMeta, severityMeta } from '@/data/status';
import type { Finding, FindingPage, Severity } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate, location } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { query as toQuery, useApi, useDebounced } from '@/lib/useApi';

const LIMIT = 25;

/** Where the finding is on its way to being closed. */
const statusOf = (f: Finding) => (f.status === 'ignored' ? { label: 'Ignored', text: 'text-slate-500' } : remediationMeta[f.remediation.status]);

const severities: Severity[] = ['critical', 'high', 'medium', 'low'];

export default function Vulnerabilities() {
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [repoFilter, setRepoFilter] = useState('all');
  const [activeTab, setActiveTab] = useState('all');
  const [selected, setSelected] = useState<Finding | null>(null);
  const [params, setParams] = useSearchParams();
  const attacked = params.get('attacked') === '1'; // in the address, because notifications link to it
  const [onlyOpen, setOnlyOpen] = useState(attacked);

  const [page, setPage] = useState(1);
  const [reason, setReason] = useState<string | null>(null); // null = the ignore form is closed
  const { timezone } = useAccount().preferences;
  const canEdit = useCanEdit();
  const { busy, act } = useAction();
  const state = useApi<FindingPage>(`/findings${toQuery({
    q: useDebounced(query), severity: activeTab, repository: repoFilter, status: onlyOpen ? 'open' : undefined, attacked: attacked ? '1' : undefined, page, limit: LIMIT,
  })}`);
  const bySeverity = state.data?.severityCounts;
  const counts = { critical: 0, high: 0, medium: 0, low: 0, ...bySeverity };
  const all = counts.critical + counts.high + counts.medium + counts.low;
  const filter = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const select = (f: Finding | null) => { setSelected(f); setReason(null); };

  const change = (body: object, title: string) => act(async () => {
    if (!selected) return;
    const { data } = await api.patch<Finding>(`/findings/${selected.id}`, body);
    select(data);
    toast('success', title, data.title);
    await state.reload();
  });

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Vulnerabilities']}
        title="Vulnerabilities"
        subtitle="Confirmed findings across all repositories, with remediation guidance."
      />

      {(attacked || Boolean(state.data?.attackedCount)) && (
        <div className="mb-6 flex flex-wrap items-center gap-3 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30">
          <Flame className="w-5 h-5 text-red-400 shrink-0" />
          <p className="text-sm text-slate-300 flex-1 min-w-[220px]">
            <b className="text-white">{state.data?.attackedCount ?? 0} open {state.data?.attackedCount === 1 ? 'vulnerability is' : 'vulnerabilities are'} known to be exploited.</b> Attackers already use {state.data?.attackedCount === 1 ? 'it' : 'them'}, so fix {state.data?.attackedCount === 1 ? 'it' : 'them'} first, whatever the severity.
          </p>
          <button className="btn-secondary !py-2 text-xs" onClick={() => { setParams(attacked ? {} : { attacked: '1' }, { replace: true }); setOnlyOpen(!attacked); setActiveTab('all'); setPage(1); }}>{attacked ? 'Show all' : 'Show only these'}</button>
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        {severities.map((sev) => {
          const m = severityMeta[sev];
          return (
            <button
              key={sev}
              onClick={() => filter(setActiveTab)(activeTab === sev ? 'all' : sev)}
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
              { id: 'all', label: 'All', count: all },
              ...severities.map((s) => ({ id: s, label: severityMeta[s].label, count: counts[s] })),
            ]}
            active={activeTab}
            onChange={filter(setActiveTab)}
          />
        </div>

        <div className="flex flex-col sm:flex-row gap-3 px-5 py-4 border-b border-white/[0.06]">
          <SearchInput value={query} onChange={filter(setQuery)} placeholder="Search CVE, CWE, file..." className="sm:max-w-xs" />
          <Select
            value={repoFilter}
            onChange={filter(setRepoFilter)}
            options={[{ value: 'all', label: 'All repositories' }, ...(state.data?.repositories ?? []).map((r) => ({ value: r.id, label: r.name }))]}
            className="sm:w-48"
          />
          <div className="flex items-center gap-2.5 sm:ml-auto">
            <span className="text-xs text-slate-400 whitespace-nowrap">Open only</span>
            <Toggle checked={onlyOpen} onChange={filter(setOnlyOpen)} />
          </div>
        </div>

        <Loadable state={state}>{({ items, total }) => items.length === 0 ? (
          <EmptyState
            icon={Bug}
            title="No vulnerabilities found"
            description="Nothing matches these filters. Findings appear here after a scan."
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
                {items.map((v) => {
                  const m = severityMeta[v.severity];
                  return (
                    <tr
                      key={v.id}
                      onClick={() => select(v)}
                      className="hover:bg-white/[0.02] transition-colors cursor-pointer"
                    >
                      <td className="table-cell">
                        <span className={`badge ${m.bg} ${m.border} ${m.text}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${m.dot}`} /> {m.label}
                        </span>
                      </td>
                      <td className="table-cell max-w-[260px]">
                        <span className="font-medium text-white block truncate">{v.title}</span>
                        <ThreatBadge threat={v.threat} />
                      </td>
                      <td className="table-cell">
                        <span className="font-mono text-xs text-slate-300 block">{v.cve ?? '—'}</span>
                        <span className="font-mono text-[10px] text-slate-500">{v.cwe}</span>
                      </td>
                      <td className="table-cell text-sm">{v.repo}</td>
                      <td className="table-cell">
                        <span className="font-mono text-xs text-slate-400 flex items-center gap-1.5">
                          <MapPin className="w-3 h-3 shrink-0" />
                          {location(v)}
                        </span>
                      </td>
                      <td className="table-cell">
                        <span className={`text-xs font-medium whitespace-nowrap ${statusOf(v).text}`}>{statusOf(v).label}</span>
                      </td>
                      <td className="table-cell">
                        <span className="text-xs font-medium text-blue-400">View</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager page={page} total={total} limit={LIMIT} onChange={setPage} />
          </div>
        )}</Loadable>
      </div>

      {selected && (
        <div className="fixed inset-0 z-[85]">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => select(null)} />
          <aside className="absolute right-0 top-0 bottom-0 w-full max-w-xl bg-surface-900 border-l border-white/[0.08] shadow-glass overflow-y-auto">
            <div className="sticky top-0 bg-surface-900/95 backdrop-blur border-b border-white/[0.06] px-6 py-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Vulnerability Detail</h2>
              <button onClick={() => select(null)} className="text-xs text-slate-400 hover:text-white">Close</button>
            </div>
            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-white leading-snug">{selected.title}</h3>
                  <p className="text-xs text-slate-500 mt-1 font-mono">
                    {[selected.cve, selected.cwe, selected.ruleId !== selected.cve && selected.ruleId].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <StatusBadge meta={severityMeta[selected.severity]} />
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <Detail label="Repository" value={selected.repo} />
                <Detail label="Detected" value={formatDate(selected.detectedAt, timezone)} />
                <Detail
                  label="Location"
                  value={location(selected)}
                  icon={<FileCode className="w-3.5 h-3.5" />}
                />
                <Detail label="Found by" value={`${selected.scanner} on ${selected.branch}`} />
                <Detail label="Current status" value={statusOf(selected).label} />
              </div>

              <ThreatNote finding={selected} />

              <section>
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Description</h4>
                <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line break-words">{selected.description || 'The scanner gave no description.'}</p>
              </section>

              <section className="rounded-lg bg-blue-500/[0.06] border border-blue-500/20 p-4">
                <h4 className="text-xs font-semibold text-blue-300 uppercase tracking-wider mb-2 flex items-center gap-2">
                  <Wrench className="w-3.5 h-3.5" /> Recommended remediation
                </h4>
                <p className="text-sm text-slate-300 leading-relaxed break-words">{selected.remediation.suggestedFix}</p>
              </section>

              {selected.falsePositiveReason && <p className="text-sm text-slate-400">Ignored because: {selected.falsePositiveReason}</p>}

              <TaskPanel key={`task-${selected.id}`} finding={selected} onChanged={async () => { select((await api.get<FindingPage>(`/findings?finding=${selected.id}`)).data.items[0] ?? null); await state.reload(); }} />
              <ClosurePanel key={selected.id} finding={selected} onChanged={async (f) => { select(f); await state.reload(); }} />

              {canEdit && (!selected.mandatory || selected.status === 'ignored') && (reason === null ? (
                <div className="flex flex-wrap gap-3 pt-2">
                  {selected.status === 'open' ? (
                    <>
                      <button className="btn-primary" disabled={busy} onClick={() => change({ status: 'resolved' }, 'Vulnerability resolved')}>
                        <CheckCircle2 className="w-4 h-4" /> Mark as Resolved
                      </button>
                      <button className="btn-secondary" onClick={() => setReason('')}><EyeOff className="w-4 h-4" /> Ignore Finding</button>
                    </>
                  ) : (
                    <button className="btn-secondary" disabled={busy} onClick={() => change({ status: 'open' }, 'Reopened')}>Reopen</button>
                  )}
                </div>
              ) : (
                <form className="space-y-3 pt-2" onSubmit={(e) => { e.preventDefault(); void change({ status: 'ignored', reason }, 'Finding ignored'); }}>
                  <label className="block text-xs font-medium text-slate-400">
                    Why can this be ignored?
                    <textarea autoFocus required minLength={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)}
                      className="input-field min-h-[72px] resize-none mt-1.5" placeholder="e.g. False positive: this file is only used in tests" />
                  </label>
                  <p className="text-xs text-slate-500">Ignored findings no longer affect scores and policies, starting with the next scan.</p>
                  <div className="flex gap-3">
                    <button className="btn-primary" disabled={busy || reason.trim().length < 3}>Ignore Finding</button>
                    <button type="button" className="btn-secondary" onClick={() => setReason(null)}>Cancel</button>
                  </div>
                </form>
              ))}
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
