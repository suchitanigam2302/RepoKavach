import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Wrench, CheckCircle2, Circle, CircleDot, MapPin, ChevronDown, ChevronUp,
  ClipboardCheck, Clock, Filter, Hourglass, XCircle,
} from 'lucide-react';
import { PageHeader, EmptyState, StatusBadge } from '@/components/common/ui';
import { DeadlineBadges } from '@/components/common/Approval';
import { ClosurePanel } from '@/components/common/ClosurePanel';
import { TaskPanel } from '@/components/common/TaskPanel';
import { SearchInput, Select } from '@/components/common/controls';
import { Loadable, Pager } from '@/components/common/data';
import { useCanEdit } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { ThreatBadge } from '@/components/common/Threat';
import { approvalStates, remediationMeta, severityMeta } from '@/data/status';
import type { ApprovalState, Finding, FindingPage, RemediationStatus } from '@/data/types';
import { api } from '@/lib/api';
import { location } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { query as toQuery, useApi, useDebounced } from '@/lib/useApi';

const LIMIT = 20;

const statuses: { key: RemediationStatus; icon: typeof Circle }[] = [
  { key: 'unresolved', icon: Circle }, { key: 'in-progress', icon: CircleDot }, { key: 'pending-approval', icon: Hourglass },
  { key: 'approved', icon: CheckCircle2 }, { key: 'rejected', icon: XCircle }, { key: 'resolved', icon: CheckCircle2 },
];

const effortTone: Record<Finding['remediation']['effort'], string> = {
  'Quick fix': 'text-emerald-400',
  Moderate: 'text-yellow-400',
  'Major refactor': 'text-red-400',
};

export default function RemediationCenter() {
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [params, setParams] = useSearchParams();
  const linked = params.get('finding'); // opened from a notification: show only this one
  const [statusFilter, setStatusFilter] = useState('unresolved');
  const [approval, setApproval] = useState<ApprovalState>('pending');
  const [assigned, setAssigned] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [expanded, setExpanded] = useState<string | null>(linked);
  const [page, setPage] = useState(1);
  const canEdit = useCanEdit();
  const { busy, act } = useAction();
  const filter = (set: (v: string) => void) => (v: string) => { set(v); setPage(1); if (linked) setParams({}, { replace: true }); };
  const pickStatus = (v: string) => { setApproval('pending'); filter(setStatusFilter)(v); };
  const shown = linked ? 'all' : statusFilter;
  const search = useDebounced(query);
  const state = useApi<FindingPage>(`/findings${toQuery(linked ? { finding: linked } : {
    q: search, severity: severityFilter, assigned, remediation: statusFilter === 'all' ? 'any' : statusFilter, approval: statusFilter === 'pending-approval' ? approval : undefined, page, limit: LIMIT,
  })}`);
  const counts = state.data?.remediationCounts;
  // After a change the item may belong to another status, so follow it there.
  const follow = async (item: Finding) => {
    if (linked || statusFilter === 'all') await state.reload();
    else { setApproval('pending'); setStatusFilter(item.remediation.status); }
    setExpanded(item.id);
  };

  const updateStatus = (item: Finding, status: RemediationStatus) => act(async () => {
    await api.patch(`/findings/${item.id}`, { remediation: status });
    toast(status === 'resolved' ? 'success' : 'info', `Marked ${remediationMeta[status].label.toLowerCase()}`, item.title);
    await state.reload();
  });

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Remediation Center']}
        title="Remediation Center"
        subtitle="Suggested fixes and step-by-step guidance for every confirmed finding."
      />

      <div className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-6 gap-4 mb-6">
        {statuses.map(({ key: s, icon: Icon }) => {
          const m = remediationMeta[s];
          return (
            <button
              key={s}
              onClick={() => pickStatus(shown === s ? 'all' : s)}
              className={`glass-panel glass-hover p-5 text-left ${shown === s ? `ring-1 ${m.border}` : ''}`}
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className={`shrink-0 w-9 h-9 rounded-lg border flex items-center justify-center ${m.bg} ${m.border}`}>
                  <Icon className={`w-4.5 h-4.5 w-[18px] h-[18px] ${m.text}`} />
                </span>
                <span className={`badge !px-2 whitespace-nowrap ${m.bg} ${m.border} ${m.text}`}>{m.label}</span>
              </div>
              <p className={`text-3xl font-bold ${m.text}`}>{counts?.[s] ?? 0}</p>
              <p className="text-xs text-slate-500 mt-1">remediation items</p>
            </button>
          );
        })}
      </div>

      {(state.data?.approvalCounts.pending ?? 0) > 0 && !linked && (
        <div className="flex flex-wrap items-center gap-2 mb-4" role="group" aria-label="Approvals">
          <span className="text-xs text-slate-500 mr-1">Approvals:</span>
          {approvalStates.map(({ value, label }) => {
            const active = statusFilter === 'pending-approval' && approval === value;
            return (
              <button key={value} aria-pressed={active} onClick={() => { setApproval(value); filter(setStatusFilter)('pending-approval'); }}
                className={`badge ${active ? 'bg-blue-500/10 border-blue-500/50 text-blue-300' : 'bg-white/[0.02] border-white/[0.08] text-slate-400 hover:border-white/[0.16]'}`}>
                {label} <span className="font-bold">{state.data!.approvalCounts[value]}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <SearchInput value={query} onChange={filter(setQuery)} placeholder="Search CVE, CWE, file or repo..." className="sm:max-w-xs" />
        <Select
          value={shown}
          onChange={pickStatus}
          options={[
            { value: 'all', label: 'All statuses' },
            ...statuses.map(({ key }) => ({ value: key, label: remediationMeta[key].label })),
          ]}
          className="sm:w-48"
        />
        <Select
          value={severityFilter}
          onChange={filter(setSeverityFilter)}
          options={[
            { value: 'all', label: 'All severities' },
            { value: 'critical', label: 'Critical' },
            { value: 'high', label: 'High' },
            { value: 'medium', label: 'Medium' },
            { value: 'low', label: 'Low' },
          ]}
          className="sm:w-40"
        />
        <Select
          value={assigned}
          onChange={filter(setAssigned)}
          options={[{ value: 'all', label: 'Anyone' }, { value: 'me', label: 'Assigned to me' }, { value: 'nobody', label: 'Unassigned' }]}
          className="sm:w-44"
        />
        <p className="text-xs text-slate-500 self-center sm:ml-auto flex items-center gap-1.5">
          <Filter className="w-3.5 h-3.5" /> {state.data?.total ?? 0} found
          {linked && <button className="font-medium text-blue-400 hover:text-blue-300" onClick={() => setParams({}, { replace: true })}>Show all</button>}
        </p>
      </div>

      <Loadable state={state}>{({ items, total }) => items.length === 0 ? (
        <div className="glass-panel">
          <EmptyState
            icon={Wrench}
            title="No remediation items found"
            description="Nothing matches these filters. Items appear here when a scan finds something to fix."
          />
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((r) => {
            const m = severityMeta[r.severity];
            const status = r.remediation.status;
            const sm = remediationMeta[status];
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
                      <ThreatBadge threat={r.threat} />
                      <DeadlineBadges deadline={r.review?.deadline} />
                    </div>
                    <p className="text-xs text-slate-500 mt-1.5 font-mono">
                      {[r.cve, r.cwe, r.repo].filter(Boolean).join(' · ')} · <MapPin className="w-3 h-3 inline" /> {location(r)}{r.remediation.task && ` · ${r.remediation.task.assignee}`}
                    </p>
                  </div>
                  <div className="hidden sm:flex flex-col items-end gap-1.5 shrink-0">
                    <span className={`text-xs font-medium ${effortTone[r.remediation.effort]}`}>{r.remediation.effort}</span>
                    {open ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                  </div>
                </button>

                {open && (
                  <div className="px-5 pb-5 pt-1 border-t border-white/[0.04]">
                    <div className="mt-4 rounded-lg bg-blue-500/[0.06] border border-blue-500/20 px-4 py-3">
                      <p className="text-xs font-semibold text-blue-300 uppercase tracking-wider mb-1">Suggested fix</p>
                      <p className="text-sm text-slate-300">{r.remediation.suggestedFix}</p>
                    </div>

                    <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mt-5 mb-3 flex items-center gap-2">
                      <ClipboardCheck className="w-3.5 h-3.5" /> Remediation steps
                    </p>
                    <ol className="space-y-2">
                      {r.remediation.steps.map((step, i) => (
                        <li key={i} className="flex items-start gap-3 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.04]">
                          <span className="w-5 h-5 rounded-full bg-surface-700 text-[10px] font-bold text-slate-300 flex items-center justify-center shrink-0 mt-0.5">
                            {i + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-slate-300 break-words">{step.instruction}</p>
                            {step.code && (
                              <pre className="mt-2 px-3 py-2 rounded bg-surface-950/80 border border-white/[0.05] font-mono text-[11px] text-emerald-300 overflow-x-auto">
                                {step.code}
                              </pre>
                            )}
                          </div>
                        </li>
                      ))}
                    </ol>

                    <div className="mt-5 space-y-4"><TaskPanel finding={r} onChanged={state.reload} /><ClosurePanel finding={r} onChanged={follow} /></div>

                    <div className="flex flex-wrap items-center gap-3 mt-5 pt-4 border-t border-white/[0.05]">
                      {canEdit && !r.mandatory && (status === 'unresolved' || status === 'in-progress') && (
                        <button className="btn-primary !py-2 text-xs" disabled={busy} onClick={() => updateStatus(r, 'resolved')}>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Mark Resolved
                        </button>
                      )}
                      {canEdit && (status === 'unresolved' || status === 'rejected') && (
                        <button className="btn-secondary !py-2 text-xs" disabled={busy} onClick={() => updateStatus(r, 'in-progress')}>
                          <Clock className="w-3.5 h-3.5" /> Start Remediation
                        </button>
                      )}
                      {canEdit && status !== 'unresolved' && (
                        <button className="btn-secondary !py-2 text-xs" disabled={busy} onClick={() => updateStatus(r, 'unresolved')}>
                          {status === 'pending-approval' ? 'Withdraw' : 'Reopen'}
                        </button>
                      )}
                      <span className="text-xs text-slate-500 sm:ml-auto">Effort estimate: <span className={effortTone[r.remediation.effort]}>{r.remediation.effort}</span></span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <Pager page={page} total={total} limit={LIMIT} onChange={setPage} />
        </div>
      )}</Loadable>
    </div>
  );
}
