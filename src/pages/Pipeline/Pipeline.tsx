import { useState } from 'react';
import {
  Code, Hammer, FlaskConical, ShieldCheck, FileBarChart, Rocket,
  ChevronRight, XCircle, Clock, CheckCircle2, ChevronDown,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState } from '@/components/common/ui';
import { Select } from '@/components/common/controls';
import { pipelineRuns, statusMeta } from '@/data/mock';
import type { PipelineRun, PipelineStage } from '@/data/types';

const stageIcons: Record<string, typeof Code> = {
  Code, Build: Hammer, Test: FlaskConical, 'Security Analysis': ShieldCheck, Report: FileBarChart, Deployment: Rocket,
};

export default function Pipeline() {
  const [runId, setRunId] = useState('run-1');
  const [historyOpen, setHistoryOpen] = useState(true);
  const run: PipelineRun = pipelineRuns.find((r) => r.id === runId) ?? pipelineRuns[0];
  const [selectedStage, setSelectedStage] = useState<PipelineStage | null>(null);

  const completed = run.stages.filter((s) => s.status === 'success').length;
  const progressPct = Math.round((completed / run.stages.length) * 100);

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Security Pipeline']}
        title="Security Pipeline"
        subtitle="DevSecOps pipeline with security gates between build and deployment."
        actions={
          <Select
            value={runId}
            onChange={setRunId}
            options={pipelineRuns.map((r) => ({ value: r.id, label: `${r.repo} · ${r.startedAt}` }))}
            className="w-64"
          />
        }
      />

      <div className="glass-panel p-6 mb-6">
        <div className="flex flex-col lg:flex-row lg:items-center gap-4 mb-8">
          <div className="flex items-center gap-3">
            <div className={`w-11 h-11 rounded-lg border flex items-center justify-center ${
              run.status === 'success' ? 'bg-emerald-500/10 border-emerald-500/30' : run.status === 'failed' ? 'bg-red-500/10 border-red-500/30' : 'bg-blue-500/10 border-blue-500/30'
            }`}>
              {run.status === 'success' ? <CheckCircle2 className="w-5 h-5 text-emerald-400" /> : run.status === 'failed' ? <XCircle className="w-5 h-5 text-red-400" /> : <Clock className="w-5 h-5 text-blue-400" />}
            </div>
            <div>
              <p className="text-base font-semibold text-white">{run.repo}</p>
              <p className="text-xs text-slate-500">Triggered by {run.trigger} · {run.startedAt}</p>
            </div>
          </div>
          <div className="lg:ml-auto flex items-center gap-4">
            <StatusBadge meta={statusMeta[run.status]} />
            <div className="w-36">
              <div className="h-1.5 rounded-full bg-surface-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${run.status === 'failed' ? 'bg-red-500' : 'bg-emerald-500'}`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <p className="text-[10px] text-slate-500 mt-1 text-right">{progressPct}% stages passed</p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {run.stages.map((stage, i) => {
            const Icon = stageIcons[stage.name] ?? Code;
            const m = statusMeta[stage.status];
            const isSecurity = stage.name === 'Security Analysis';
            return (
              <div key={stage.id} className="relative">
                {i < run.stages.length - 1 && (
                  <ChevronRight className="hidden xl:block absolute top-1/2 -right-[13px] -translate-y-1/2 w-4 h-4 text-slate-600 z-10" />
                )}
                <button
                  onClick={() => setSelectedStage(stage)}
                  className={`w-full text-left glass-panel glass-hover p-4 h-full border ${
                    selectedStage?.id === stage.id ? 'ring-1 ring-blue-500/40' : ''
                  } ${m.border}`}
                >
                  <div className={`w-9 h-9 rounded-lg border flex items-center justify-center mb-3 ${m.bg} ${m.border}`}>
                    <Icon className={`w-4.5 h-4.5 w-[18px] h-[18px] ${m.text}`} />
                  </div>
                  <p className="text-sm font-semibold text-white leading-tight">{stage.name}</p>
                  <p className={`text-xs mt-1 ${m.text}`}>{m.label}</p>
                  <p className="text-[10px] text-slate-500 mt-2 font-mono">{stage.duration}</p>
                  {isSecurity && stage.status === 'failed' && (
                    <p className="text-[10px] text-red-400 mt-2 font-medium">Deployment blocked</p>
                  )}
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
                  const Icon = stageIcons[selectedStage.name] ?? Code;
                  return <Icon className={`w-5 h-5 ${statusMeta[selectedStage.status].text}`} />;
                })()}
              </div>
              <div>
                <h3 className="text-base font-semibold text-white">{selectedStage.name}</h3>
                <p className="text-xs text-slate-500">Duration: {selectedStage.duration}</p>
              </div>
            </div>
            <button onClick={() => setSelectedStage(null)} className="text-xs text-slate-400 hover:text-white">Close</button>
          </div>
          <p className="text-sm text-slate-300 leading-relaxed">{selectedStage.detail}</p>
          <div className="mt-4 flex items-center gap-2 font-mono text-xs text-slate-400 bg-surface-950/60 border border-white/[0.05] rounded-lg px-4 py-3">
            <span className="text-emerald-400">$</span> osec scan --stage {selectedStage.name.toLowerCase().replace(' ', '-')} --json
          </div>
        </div>
      )}

      <div className="glass-panel overflow-hidden">
        <button
          onClick={() => setHistoryOpen((v) => !v)}
          className="w-full flex items-center justify-between px-5 py-4 border-b border-white/[0.06] hover:bg-white/[0.02] transition-colors"
        >
          <div className="text-left">
            <h3 className="text-sm font-semibold text-white">Execution History</h3>
            <p className="text-xs text-slate-500 mt-0.5">Recent pipeline runs across all repositories</p>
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
                  <th className="table-head">Stages Passed</th>
                  <th className="table-head">Status</th>
                  <th className="table-head"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {pipelineRuns.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => { setRunId(r.id); setSelectedStage(null); }}
                    className={`hover:bg-white/[0.02] transition-colors cursor-pointer ${r.id === runId ? 'bg-blue-500/[0.04]' : ''}`}
                  >
                    <td className="table-cell font-medium text-white">{r.repo}</td>
                    <td className="table-cell text-xs text-slate-400">{r.startedAt}</td>
                    <td className="table-cell text-xs capitalize">{r.trigger}</td>
                    <td className="table-cell">
                      <span className="text-sm font-medium text-slate-200">
                        {r.stages.filter((s) => s.status === 'success').length}/{r.stages.length}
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
        {pipelineRuns.length === 0 && (
          <EmptyState icon={Rocket} title="No pipeline runs yet" description="Runs will appear here once the security pipeline executes." />
        )}
      </div>
    </div>
  );
}
