import { useState } from 'react';
import {
  Code, FolderGit2, Lock, Package, Container, ListChecks, Gauge, Flag, Rocket,
  ChevronRight, XCircle, Clock, CheckCircle2, ChevronDown,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState } from '@/components/common/ui';
import { Select } from '@/components/common/controls';
import { Loadable } from '@/components/common/data';
import { useAccount } from '@/context/AuthContext';
import { stageLabels } from '@/data/stages';
import { statusMeta } from '@/data/status';
import type { Page, Scan, ScanDetail, StageKey } from '@/data/types';
import { duration, formatDate } from '@/lib/format';
import { useApi } from '@/lib/useApi';

const stageIcons: Record<StageKey, typeof Code> = {
  validate: FolderGit2, source: Code, secrets: Lock, dependencies: Package, container: Container, aggregate: ListChecks, risk: Gauge, result: Flag,
};
const isActive = (scan: Scan) => scan.status === 'queued' || scan.status === 'running';

/** Each pipeline run is one scan, shown stage by stage. */
export default function Pipeline() {
  const runs = useApi<Page<Scan>>('/scans?limit=25', (d) => (d.items.some(isActive) ? 3000 : null));
  return (
    <Loadable state={runs}>{({ items }) => (items.length === 0 ? (
      <div>
        <PageHeader breadcrumb={['Dashboard', 'Security Pipeline']} title="Security Pipeline" subtitle="Every scan, stage by stage, from download to final result." />
        <div className="glass-panel">
          <EmptyState icon={Rocket} title="No pipeline runs yet" description="Each scan you start appears here with all its stages." />
        </div>
      </div>
    ) : <Runs runs={items} />)}</Loadable>
  );
}

function Runs({ runs }: { runs: Scan[] }) {
  const { timezone } = useAccount().preferences;
  const [chosen, setChosen] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [stageKey, setStageKey] = useState<StageKey | null>(null);
  const listed = runs.find((r) => r.id === chosen) ?? runs[0];
  const { data } = useApi<ScanDetail>(`/scans/${listed.id}`, (s) => (isActive(s) ? 2000 : null));
  const run: Scan = data?.id === listed.id ? data : listed;
  const selectedStage = run.stages.find((s) => s.key === stageKey);
  const label = (r: Scan) => `${r.id} · ${r.repo} · ${formatDate(r.createdAt, timezone)}`;
  const passed = (r: Scan) => r.stages.filter((s) => s.status === 'success' || s.status === 'skipped').length;
  const good = run.status === 'passed' || run.status === 'warning';
  const bad = run.status === 'failed' || run.status === 'error';

  const progressPct = Math.round((passed(run) / run.stages.length) * 100);

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Security Pipeline']}
        title="Security Pipeline"
        subtitle="Every scan, stage by stage, from download to final result."
        actions={
          <Select
            value={run.id}
            onChange={(v) => { setChosen(v); setStageKey(null); }}
            options={runs.map((r) => ({ value: r.id, label: label(r) }))}
            className="w-64"
          />
        }
      />

      <div className="glass-panel p-6 mb-6">
        <div className="flex flex-col lg:flex-row lg:items-center gap-4 mb-8">
          <div className="flex items-center gap-3">
            <div className={`w-11 h-11 rounded-lg border flex items-center justify-center ${
              good ? 'bg-emerald-500/10 border-emerald-500/30' : bad ? 'bg-red-500/10 border-red-500/30' : 'bg-blue-500/10 border-blue-500/30'
            }`}>
              {good ? <CheckCircle2 className="w-5 h-5 text-emerald-400" /> : bad ? <XCircle className="w-5 h-5 text-red-400" /> : <Clock className="w-5 h-5 text-blue-400" />}
            </div>
            <div>
              <p className="text-base font-semibold text-white">{run.repo}</p>
              <p className="text-xs text-slate-500">{run.branch}{run.commit && ` (${run.commit})`} · {run.trigger} · {formatDate(run.createdAt, timezone)}</p>
            </div>
          </div>
          <div className="lg:ml-auto flex items-center gap-4">
            <StatusBadge meta={statusMeta[run.status]} />
            <div className="w-36">
              <div className="h-1.5 rounded-full bg-surface-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${bad ? 'bg-red-500' : 'bg-emerald-500'}`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <p className="text-[10px] text-slate-500 mt-1 text-right">{progressPct}% stages complete</p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-8 gap-3">
          {run.stages.map((stage, i) => {
            const Icon = stageIcons[stage.key];
            const m = statusMeta[stage.status];
            return (
              <div key={stage.key} className="relative">
                {i < run.stages.length - 1 && (
                  <ChevronRight className="hidden 2xl:block absolute top-1/2 -right-[13px] -translate-y-1/2 w-4 h-4 text-slate-600 z-10" />
                )}
                <button
                  onClick={() => setStageKey(stage.key)}
                  className={`w-full text-left glass-panel glass-hover p-4 h-full border ${
                    stageKey === stage.key ? 'ring-1 ring-blue-500/40' : ''
                  } ${m.border}`}
                >
                  <div className={`w-9 h-9 rounded-lg border flex items-center justify-center mb-3 ${m.bg} ${m.border}`}>
                    <Icon className={`w-4.5 h-4.5 w-[18px] h-[18px] ${m.text}`} />
                  </div>
                  <p className="text-sm font-semibold text-white leading-tight">{stageLabels[stage.key]}</p>
                  <p className={`text-xs mt-1 ${m.text}`}>{m.label}</p>
                  <p className="text-[10px] text-slate-500 mt-2 font-mono">{stage.status === 'skipped' ? '—' : duration(stage.startedAt, stage.finishedAt)}</p>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {selectedStage && (
        <div className="glass-panel p-6 mb-6 border-blue-500/20">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-lg border flex items-center justify-center ${statusMeta[selectedStage.status].bg} ${statusMeta[selectedStage.status].border}`}>
                {(() => {
                  const Icon = stageIcons[selectedStage.key];
                  return <Icon className={`w-5 h-5 ${statusMeta[selectedStage.status].text}`} />;
                })()}
              </div>
              <div>
                <h3 className="text-base font-semibold text-white">{stageLabels[selectedStage.key]}</h3>
                <p className="text-xs text-slate-500">Duration: {duration(selectedStage.startedAt, selectedStage.finishedAt)}</p>
              </div>
            </div>
            <button onClick={() => setStageKey(null)} className="text-xs text-slate-400 hover:text-white">Close</button>
          </div>
          <p className="text-sm text-slate-300 leading-relaxed break-words">{selectedStage.detail || 'This stage has not started.'}</p>
          {selectedStage.log?.trim() && (
            <pre className="mt-4 max-h-72 overflow-auto font-mono text-xs text-slate-400 bg-surface-950/60 border border-white/[0.05] rounded-lg px-4 py-3 whitespace-pre-wrap break-words">{selectedStage.log.trim()}</pre>
          )}
        </div>
      )}

      <div className="glass-panel overflow-hidden">
        <button
          onClick={() => setHistoryOpen((v) => !v)}
          className="w-full flex items-center justify-between px-5 py-4 border-b border-white/[0.06] hover:bg-white/[0.02] transition-colors"
        >
          <div className="text-left">
            <h3 className="text-sm font-semibold text-white">Execution History</h3>
            <p className="text-xs text-slate-500 mt-0.5">The 25 most recent runs across all repositories</p>
          </div>
          <ChevronDown className={`w-4 h-4 text-slate-500 transition-transform ${historyOpen ? 'rotate-180' : ''}`} />
        </button>
        {historyOpen && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px]">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head">Repository</th>
                  <th className="table-head">Started</th>
                  <th className="table-head">Trigger</th>
                  <th className="table-head">Stages Complete</th>
                  <th className="table-head">Status</th>
                  <th className="table-head"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {runs.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => { setChosen(r.id); setStageKey(null); }}
                    className={`hover:bg-white/[0.02] transition-colors cursor-pointer ${r.id === run.id ? 'bg-blue-500/[0.04]' : ''}`}
                  >
                    <td className="table-cell font-medium text-white">{r.repo}</td>
                    <td className="table-cell text-xs text-slate-400">{formatDate(r.createdAt, timezone)}</td>
                    <td className="table-cell text-xs capitalize">{r.trigger}</td>
                    <td className="table-cell">
                      <span className="text-sm font-medium text-slate-200">
                        {passed(r)}/{r.stages.length}
                      </span>
                    </td>
                    <td className="table-cell"><StatusBadge meta={statusMeta[r.status]} /></td>
                    <td className="table-cell">
                      <span className="text-xs font-medium text-blue-400">View pipeline</span>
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
