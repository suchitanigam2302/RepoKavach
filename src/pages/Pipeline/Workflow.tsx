import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bot, Bug, CheckCircle2, Clock, GitCommitHorizontal, Play, RotateCw, Rocket, ScanSearch, ShieldAlert, UserCheck, XCircle } from 'lucide-react';
import { DeadlineBadges, DeadlineText, ReminderHistory } from '@/components/common/Approval';
import { EmptyState, Modal, PageHeader, StatusBadge } from '@/components/common/ui';
import { Select } from '@/components/common/controls';
import { Loadable, Pager } from '@/components/common/data';
import { JobPanel } from '@/components/common/JobPanel';
import { StageList } from '@/components/common/StageList';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { useRepos } from '@/context/DataContext';
import { useToast } from '@/context/ToastContext';
import { pipelineStageLabels, stageLabels } from '@/data/stages';
import { approvalStates, isJobActive, pipelineStatusMeta, statusMeta } from '@/data/status';
import type { Page, Pipeline, PipelineDetail, PipelineStageKey, RepoDetails, ScanDetail } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { query, useApi } from '@/lib/useApi';
import { StageCards } from './StageCards';

const icons: Record<PipelineStageKey, typeof Bug> = {
  development: GitCommitHorizontal, scanning: ScanSearch, fixing: Bug, approval: UserCheck, production: Rocket,
};
const LIMIT = 15;
const triggerLabel = (p: Pipeline) => (p.pullRequest ? `pull request #${p.pullRequest}` : p.trigger === 'manual' ? 'started by hand' : p.trigger);
const complete = (p: Pipeline) => p.stages.filter((s) => s.status === 'success').length;

/** The mandatory path of a change to production. The server decides every step; this page only shows it. */
export function Workflow({ tabs }: { tabs: ReactNode }) {
  const canEdit = useCanEdit();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [approval, setApproval] = useState('all');
  const [starting, setStarting] = useState(false);
  // Pushes arrive at any time, so the list keeps refreshing.
  const list = useApi<Page<Pipeline>>(`/pipelines${query({ page, limit: LIMIT, approval })}`, (d) => (d.items.some((p) => p.status === 'scanning') ? 3000 : 10_000));
  const select = (id: string) => setParams({ run: id }, { replace: true });

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Security Pipeline']}
        title="Security Pipeline"
        subtitle="Every change passes a security scan, fixes and an approval before production."
        actions={canEdit && <button className="btn-primary" onClick={() => setStarting(true)}><Play className="w-4 h-4" /> Run Pipeline</button>}
      />
      {tabs}
      <Loadable state={list}>{({ items, total }) => {
        const id = params.get('run') ?? items[0]?.id;
        if (!id && approval === 'all') {
          return (
            <div className="glass-panel">
              <EmptyState icon={Rocket} title="No pipeline runs yet" description="Turn on automatic pipelines on a repository's page to start one with every push and pull request, or run one by hand." />
            </div>
          );
        }
        return (
          <>
            {id && <Run key={id} id={id} onChanged={list.reload} />}
            <History items={items} selected={id} onSelect={select} approval={approval} onApproval={(v) => { setApproval(v); setPage(1); }} />
            <Pager page={page} total={total} limit={LIMIT} onChange={setPage} />
          </>
        );
      }}</Loadable>
      {starting && <StartDialog onClose={() => setStarting(false)} onStarted={(id) => { setStarting(false); setPage(1); select(id); void list.reload(); }} />}
    </div>
  );
}

function Run({ id, onChanged }: { id: string; onChanged: () => Promise<void> }) {
  const state = useApi<PipelineDetail>(`/pipelines/${id}`, (p) => (p.status === 'scanning' ? 2000 : p.open ? 5000 : null));
  return <Loadable state={state}>{(run) => <RunDetails run={run} reload={async () => { await Promise.all([state.reload(), onChanged()]); }} />}</Loadable>;
}

type Decision = 'approve' | 'reject';

function RunDetails({ run, reload }: { run: PipelineDetail; reload: () => Promise<void> }) {
  const { role, preferences: { timezone } } = useAccount();
  const canEdit = useCanEdit();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [chosen, setChosen] = useState<PipelineStageKey | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [text, setText] = useState('');

  const blocked = run.stages.find((s) => s.status === 'blocked');
  const current = blocked ?? run.stages.find((s) => s.status === 'running' || s.status === 'waiting') ?? (run.status === 'released' ? run.stages[4] : run.stages[1]);
  const stage = run.stages.find((s) => s.key === chosen) ?? current;
  const good = run.status === 'released';
  const bad = run.status === 'blocked' || run.status === 'rejected';
  const progress = Math.round((complete(run) / run.stages.length) * 100);

  // The commit on screen is sent along, so newer code can never be approved by accident.
  const send = (action: string, title: string, body: object = {}) => act(async () => {
    try {
      await api.post(`/pipelines/${run.id}/${action}`, { commit: run.commit, ...body });
      toast('success', title, `${run.id} · ${run.repo}@${run.branch}`);
    } finally {
      // Also after a refusal: the page then shows the reason.
      setDecision(null);
      setText('');
      setChosen(null);
      await reload();
    }
  });

  return (
    <>
      <div className="glass-panel p-6 mb-6">
        <div className="flex flex-col lg:flex-row lg:items-center gap-4 mb-6">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-11 h-11 rounded-lg border flex items-center justify-center shrink-0 ${
              good ? 'bg-emerald-500/10 border-emerald-500/30' : bad ? 'bg-red-500/10 border-red-500/30' : 'bg-blue-500/10 border-blue-500/30'
            }`}>
              {good ? <CheckCircle2 className="w-5 h-5 text-emerald-400" /> : bad ? <XCircle className="w-5 h-5 text-red-400" /> : <Clock className="w-5 h-5 text-blue-400" />}
            </div>
            <div className="min-w-0">
              <p className="text-base font-semibold text-white truncate">{run.repo} <span className="text-xs font-mono font-normal text-slate-500">{run.id}</span></p>
              <p className="text-xs text-slate-500 truncate">{run.branch} ({run.commit.slice(0, 7)}) · {triggerLabel(run)} · {formatDate(run.createdAt, timezone)}</p>
              {run.message && <p className="text-xs text-slate-400 truncate mt-0.5">{run.message}</p>}
            </div>
          </div>
          <div className="lg:ml-auto flex items-center gap-4 shrink-0">
            <StatusBadge meta={pipelineStatusMeta[run.status]} />
            <DeadlineBadges deadline={run.deadline} />
            <div className="w-36">
              <div className="h-1.5 rounded-full bg-surface-800 overflow-hidden">
                <div className={`h-full rounded-full transition-all duration-500 ${bad ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${progress}%` }} />
              </div>
              <p className="text-[10px] text-slate-500 mt-1 text-right">{progress}% stages complete</p>
            </div>
          </div>
        </div>

        {blocked && (
          <div role="alert" className="flex items-start gap-3 px-4 py-3 mb-6 rounded-lg bg-red-500/10 border border-red-500/30">
            <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">{run.status === 'rejected' ? 'Rejected' : 'Blocked'} at {pipelineStageLabels[blocked.key]}</p>
              <p className="text-xs text-slate-300 mt-0.5 break-words">{blocked.detail}</p>
              {run.status === 'blocked' && <Link to={`/agent?ask=${encodeURIComponent(`Why is pipeline ${run.id} blocked, and what should we do next?`)}`} className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300 mt-2"><Bot className="w-3.5 h-3.5" /> Ask the AI agent</Link>}
            </div>
          </div>
        )}

        <StageCards
          columns="xl:grid-cols-5"
          stages={run.stages.map((s) => ({ ...s, label: pipelineStageLabels[s.key], icon: icons[s.key] }))}
          selected={stage.key}
          onSelect={(key) => setChosen(key as PipelineStageKey)}
        />

        {run.open && run.status !== 'scanning' && (
          <div className="flex flex-wrap items-center gap-3 mt-6 pt-5 border-t border-white/[0.06]">
            {run.status === 'blocked' && canEdit && (
              <>
                {blocked?.key === 'fixing' && <Link to="/remediation" className="btn-secondary"><Bug className="w-4 h-4" /> View Fixes</Link>}
                <button className="btn-primary" disabled={busy} onClick={() => send('rescan', 'Security scan requested')}><RotateCw className="w-4 h-4" /> Scan Again</button>
              </>
            )}
            {run.status === 'approval' && role === 'Admin' && <button className="btn-primary" disabled={busy} onClick={() => setDecision('approve')}><UserCheck className="w-4 h-4" /> Approve</button>}
            {run.status === 'approval' && role !== 'Admin' && <p className="text-xs text-slate-500">An admin has to approve this commit.</p>}
            {run.status === 'production' && canEdit && <button className="btn-primary" disabled={busy} onClick={() => send('release', 'Released to production')}><Rocket className="w-4 h-4" /> Release to Production</button>}
            {role === 'Admin' && <button className="btn-secondary" disabled={busy} onClick={() => setDecision('reject')}><XCircle className="w-4 h-4" /> Reject</button>}
          </div>
        )}
      </div>

      <div className="glass-panel p-6 mb-6 border-blue-500/20">
        <div className="flex items-center gap-3 mb-3">
          <h3 className="text-base font-semibold text-white">{pipelineStageLabels[stage.key]}</h3>
          <StatusBadge meta={statusMeta[stage.status]} />
        </div>
        <p className="text-sm text-slate-300 leading-relaxed break-words">
          {stage.detail || (stage.key === 'scanning' && run.status === 'scanning' ? 'Waiting for another scan of this repository, or for a worker.' : 'This stage starts when every stage before it is complete.')}
        </p>
        {stage.key === 'scanning' && run.scanId && <ScanLogs key={run.scanId} id={run.scanId} />}
        {stage.key === 'approval' && <div className="mt-3 space-y-4">{run.deadline && <DeadlineText deadline={run.deadline} />}<ReminderHistory reminders={run.reminders} /></div>}
        {stage.key === 'approval' && run.approval && <p className="text-xs text-slate-500 mt-2">{run.approval.name} · {formatDate(run.approval.at, timezone)}</p>}
      </div>

      <div className="glass-panel overflow-hidden mb-6">
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <h3 className="text-sm font-semibold text-white">Execution Log</h3>
          <p className="text-xs text-slate-500 mt-0.5">Every step of this pipeline, newest first{run.scans.length > 0 && ` · scans: ${run.scans.map((s) => s.id).join(', ')}`}</p>
        </div>
        <ul className="max-h-72 overflow-auto px-5 py-4 space-y-2 font-mono text-xs">
          {[...run.events].reverse().map((e, i) => (
            <li key={run.events.length - i} className="flex gap-3">
              <span className="text-slate-500 shrink-0">{formatDate(e.at, timezone)}</span>
              <span className="text-blue-300 shrink-0">{e.actor}</span>
              <span className="text-slate-300 min-w-0 break-words">{e.message}</span>
            </li>
          ))}
        </ul>
      </div>

      <Modal
        open={decision !== null}
        onClose={() => setDecision(null)}
        title={decision === 'approve' ? 'Approve for production' : 'Reject this pipeline'}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setDecision(null)}>Cancel</button>
            {decision === 'approve'
              ? <button className="btn-primary" disabled={busy} onClick={() => send('approve', 'Pipeline approved', { note: text })}>Approve</button>
              : <button className="btn-danger" disabled={busy || text.trim().length < 3} onClick={() => send('reject', 'Pipeline rejected', { reason: text })}>Reject</button>}
          </>
        }
      >
        <p className="text-sm text-slate-400 mb-4">
          {decision === 'approve'
            ? `You are approving commit ${run.commit.slice(0, 7)} only. A new commit needs a new scan and a new approval.`
            : 'This closes the pipeline. The next push to this branch starts a new one.'}
        </p>
        <label className="block">
          <span className="block text-xs font-medium text-slate-400 mb-1.5">{decision === 'approve' ? 'Note (optional)' : 'Reason'}</span>
          <input className="input-field" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </Modal>
    </>
  );
}

/** The stages and scanner output of the pipeline's scan, refreshed while it runs. */
function ScanLogs({ id }: { id: string }) {
  const { data: scan } = useApi<ScanDetail>(`/scans/${id}`, (s) => (s.status === 'queued' || s.status === 'running' || isJobActive(s.job) ? 2000 : null));
  if (!scan) return null;
  const log = scan.stages.filter((s) => s.log?.trim()).map((s) => `# ${stageLabels[s.key]}\n${s.log!.trim()}`).join('\n\n');
  return (
    <div className="mt-4 space-y-4">
      <StageList stages={scan.stages} />
      {scan.job && <JobPanel job={scan.job} />}
      {log && <pre className="max-h-72 overflow-auto font-mono text-xs text-slate-400 bg-surface-950/60 border border-white/[0.05] rounded-lg px-4 py-3 whitespace-pre-wrap break-words">{log}</pre>}
      <Link to={`/scans/${id}`} className="inline-block text-xs font-medium text-blue-400 hover:text-blue-300">Open {id} with all findings</Link>
    </div>
  );
}

function History({ items, selected, onSelect, approval, onApproval }: { items: Pipeline[]; selected?: string; onSelect: (id: string) => void; approval: string; onApproval: (v: string) => void }) {
  const { timezone } = useAccount().preferences;
  return (
    <div className="glass-panel overflow-hidden">
      <div className="px-5 py-4 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Pipeline History</h3>
          <p className="text-xs text-slate-500 mt-0.5">Every change, across all repositories</p>
        </div>
        <Select value={approval} onChange={onApproval} className="!w-52 !py-1.5 !text-xs" options={[{ value: 'all', label: 'All pipelines' }, ...approvalStates.map((s) => ({ value: s.value, label: `${s.label} approvals` }))]} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px]">
          <thead>
            <tr className="border-b border-white/[0.06]">
              {['Pipeline', 'Repository', 'Branch', 'Started', 'Trigger', 'Stages Complete', 'Status'].map((h) => <th key={h} className="table-head">{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {items.map((p) => (
              <tr key={p.id} onClick={() => onSelect(p.id)} className={`hover:bg-white/[0.02] transition-colors cursor-pointer ${p.id === selected ? 'bg-blue-500/[0.04]' : ''}`}>
                <td className="table-cell"><button className="font-mono text-blue-300">{p.id}</button></td>
                <td className="table-cell font-medium text-white">{p.repo}</td>
                <td className="table-cell text-xs"><span className="block max-w-[180px] truncate">{p.branch}</span></td>
                <td className="table-cell text-xs text-slate-400">{formatDate(p.createdAt, timezone)}</td>
                <td className="table-cell text-xs">{triggerLabel(p)}</td>
                <td className="table-cell">{complete(p)}/{p.stages.length}</td>
                <td className="table-cell"><span className="flex flex-wrap gap-1.5"><StatusBadge meta={pipelineStatusMeta[p.status]} /><DeadlineBadges deadline={p.deadline} /></span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {items.length === 0 && <p className="px-5 py-8 text-center text-sm text-slate-500">No pipelines match this filter.</p>}
      </div>
    </div>
  );
}

function StartDialog({ onClose, onStarted }: { onClose: () => void; onStarted: (id: string) => void }) {
  const repos = useRepos().data ?? [];
  const { busy, act } = useAction();
  const [repo, setRepo] = useState(repos[0]?.id ?? '');
  const [picked, setPicked] = useState('');
  const { data } = useApi<RepoDetails>(repo ? `/repositories/${repo}` : null);
  const details = data?.id === repo ? data : null;
  const names = details ? (details.github.branches.length ? details.github.branches.map((b) => b.name) : [details.branch]) : [];
  const branch = names.includes(picked) ? picked : names[0] ?? '';
  const start = () => act(async () => { onStarted((await api.post<Pipeline>('/pipelines', { repository: repo, branch })).data.id); });
  return (
    <Modal open onClose={onClose} title="Run pipeline" footer={repos.length > 0 && (
      <>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={busy || !branch} onClick={start}>Start</button>
      </>
    )}>
      {repos.length === 0 ? (
        <p className="text-sm text-slate-400">Connect a repository on the <Link className="text-blue-400" to="/repositories">Repositories page</Link> first.</p>
      ) : (
        <div className="space-y-4">
          <label className="block">
            <span className="block text-xs font-medium text-slate-400 mb-1.5">Repository</span>
            <Select value={repo} onChange={setRepo} options={repos.map((r) => ({ value: r.id, label: `${r.owner}/${r.name}` }))} />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-400 mb-1.5">Branch</span>
            <Select value={branch} onChange={setPicked} disabled={!names.length} options={names.length ? names.map((n) => ({ value: n, label: n })) : [{ value: '', label: 'Loading…' }]} />
          </label>
          <p className="text-xs text-slate-500">The newest commit goes through every stage. All four security checks are mandatory.</p>
        </div>
      )}
    </Modal>
  );
}
