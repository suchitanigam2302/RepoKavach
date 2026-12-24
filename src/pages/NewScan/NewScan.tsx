import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  GitBranch, ShieldCheck, Bug, Lock, FileSearch, CheckCircle2, XCircle,
  Play, RotateCcw, FolderGit2, ChevronRight, Container,
} from 'lucide-react';
import { PageHeader, Spinner, StatusBadge } from '@/components/common/ui';
import { Select, Toggle } from '@/components/common/controls';
import { StageList } from '@/components/common/StageList';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { useRepos } from '@/context/DataContext';
import { statusMeta } from '@/data/status';
import type { Scan, ScanDetail, ScanModule } from '@/data/types';
import { api, errorMessage } from '@/lib/api';
import { formatDate, scoreColor } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

type Phase = 'idle' | 'validating' | 'validated' | 'invalid';
interface RepoInfo { owner: string; name: string; language: string; defaultBranch: string; branches: string[] }

const scanOptions: { id: ScanModule; label: string; description: string; icon: typeof Bug }[] = [
  { id: 'sast', label: 'Static Analysis (SAST)', description: 'Analyze source code for vulnerable patterns.', icon: FileSearch },
  { id: 'sca', label: 'Dependency Scan (SCA)', description: 'Check third-party packages against advisories.', icon: Bug },
  { id: 'secrets', label: 'Secrets Detection', description: 'Detect hardcoded keys, tokens and credentials.', icon: Lock },
  { id: 'iac', label: 'Infrastructure as Code', description: 'Check Dockerfiles, Terraform and Kubernetes files.', icon: GitBranch },
  { id: 'image', label: 'Container Image', description: 'An admin can link a Docker image on the repository page.', icon: Container },
];

const profiles: Record<string, ScanModule[]> = {
  quick: ['sast'],
  standard: ['sast', 'sca', 'secrets'],
  deep: ['sast', 'sca', 'secrets', 'iac', 'image'],
};

export default function NewScan() {
  const [params] = useSearchParams();
  const preset = params.get('repo');
  const canEdit = useCanEdit();
  const { timezone } = useAccount().preferences;
  const repos = useRepos();
  const { busy, act } = useAction();
  const engine = useApi<{ isolated: boolean }>('/scans/engine').data;
  const [url, setUrl] = useState(preset ? `https://github.com/${preset}` : '');
  const [phase, setPhase] = useState<Phase>('idle');
  const [info, setInfo] = useState<RepoInfo | null>(null);
  const [problem, setProblem] = useState('');
  const [branch, setBranch] = useState('');
  const [modules, setModules] = useState<ScanModule[]>(profiles.standard);
  const [scanId, setScanId] = useState<string | null>(null);
  const { data: scan, reload } = useApi<ScanDetail>(scanId && `/scans/${scanId}`, (s) => (s.finishedAt ? null : 1500));

  const urlValid = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(url.trim());
  const image = phase === 'validated' ? repos.data?.find((r) => r.owner === info?.owner && r.name === info?.name)?.image : null;
  const fitting = (list: ScanModule[]) => list.filter((m) => m !== 'image' || image); // only repositories with a linked image have it
  const chosen = fitting(modules);
  const profile = Object.keys(profiles).find((p) => fitting(profiles[p]).length === chosen.length && fitting(profiles[p]).every((m) => chosen.includes(m))) ?? 'custom';

  const validate = async () => {
    setPhase('validating');
    try {
      const { data } = await api.post<RepoInfo>('/repositories/validate', { url });
      setInfo(data);
      setBranch(data.defaultBranch);
      setPhase('validated');
    } catch (err) {
      setProblem(errorMessage(err));
      setPhase('invalid');
    }
  };

  const startScan = () => act(async () => {
    const { data } = await api.post<Scan>('/scans', { url, branch, modules: chosen });
    setScanId(data.id);
    await repos.reload();
  });

  const cancel = () => act(async () => { await api.post(`/scans/${scanId}/cancel`); await reload(); });

  const reset = () => { setScanId(null); setPhase('idle'); void repos.reload(); };

  const current = scan?.id === scanId ? scan : null;
  const doneStages = current?.stages.filter((s) => s.status !== 'pending' && s.status !== 'running').length ?? 0;
  const progress = current ? Math.round((doneStages / current.stages.length) * 100) : 0;

  if (!canEdit) {
    return <div className="glass-panel p-8 text-center text-sm text-slate-400">Your role can view results but not start scans. Ask an admin for the Developer role.</div>;
  }

  return (
    <div className="max-w-4xl">
      <PageHeader
        breadcrumb={['Dashboard', 'New Scan']}
        title="New Security Scan"
        subtitle="Configure and launch a security scan against a GitHub repository."
      />

      {current?.finishedAt ? (
        <div className="glass-panel p-8 text-center">
          <div className={`w-16 h-16 rounded-full border flex items-center justify-center mx-auto mb-5 ${statusMeta[current.status].bg} ${statusMeta[current.status].border}`}>
            {current.score === null ? <XCircle className={`w-8 h-8 ${statusMeta[current.status].text}`} /> : <CheckCircle2 className={`w-8 h-8 ${statusMeta[current.status].text}`} />}
          </div>
          <h2 className="text-xl font-bold text-white">
            {current.status === 'cancelled' ? 'Scan cancelled' : current.score === null ? 'The scan could not finish' : 'Scan completed'}
          </h2>
          <div className="mt-3"><StatusBadge meta={statusMeta[current.status]} /></div>
          <p className="text-sm text-slate-400 mt-3 max-w-md mx-auto break-words">
            {current.score === null ? current.error : (
              <>
                {current.repo}@{current.branch} scored <span className={`font-semibold ${scoreColor(current.score)}`}>{current.score}</span>.{' '}
                {current.findingCount} findings: {current.severityCounts.critical} critical, {current.severityCounts.high} high, {current.severityCounts.medium} medium, {current.severityCounts.low} low.
              </>
            )}
          </p>
          <p className="text-xs text-slate-500 mt-1">{formatDate(current.finishedAt, timezone)}</p>
          <div className="flex items-center justify-center gap-3 mt-6 flex-wrap">
            <Link to={`/scans/${current.id}`} className="btn-primary">
              <Bug className="w-4 h-4" /> View Results
            </Link>
            <Link to="/scan-history" className="btn-secondary">
              <FolderGit2 className="w-4 h-4" /> Scan History
            </Link>
            <button onClick={reset} className="btn-secondary">
              <RotateCcw className="w-4 h-4" /> New Scan
            </button>
          </div>
        </div>
      ) : scanId ? (
        <div className="glass-panel p-8">
          <div className="flex items-center gap-3 mb-6">
            <Spinner className="w-5 h-5 text-blue-400" />
            <h2 className="text-lg font-semibold text-white flex-1 min-w-0 truncate">
              {current?.status === 'running' ? 'Scan in progress' : 'Waiting to start'} — {info?.name}@{branch}
            </h2>
            <button className="btn-secondary !py-2 text-xs" onClick={cancel} disabled={busy}>Cancel scan</button>
          </div>
          <div className="h-2.5 rounded-full bg-surface-800 overflow-hidden mb-2">
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-all duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="text-xs text-slate-500 text-right mb-8">{progress}%</p>
          {current && <StageList stages={current.stages} />}
          <p className="text-xs text-slate-500 mt-4">You can leave this page. The scan keeps running, and you get a notification when it ends.</p>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="glass-panel p-6">
            <label className="block text-sm font-semibold text-white mb-2">GitHub repository URL</label>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                value={url}
                onChange={(e) => { setUrl(e.target.value); setPhase('idle'); }}
                placeholder="https://github.com/owner/repository"
                className={`input-field flex-1 ${url && !urlValid ? 'border-red-500/50' : ''}`}
              />
              <button onClick={validate} disabled={!urlValid || phase === 'validating'} className="btn-secondary shrink-0">
                {phase === 'validating' ? <><Spinner /> Validating…</> : 'Validate Repository'}
              </button>
            </div>
            {url && !urlValid && (
              <p className="text-xs text-red-400 mt-2">Enter a valid GitHub URL, e.g. https://github.com/owner/repository</p>
            )}

            {phase === 'validating' && (
              <div className="mt-4 flex items-center gap-2.5 text-sm text-slate-400">
                <Spinner className="text-blue-400" /> Contacting GitHub…
              </div>
            )}

            {phase === 'validated' && info && (
              <div className="mt-4 flex items-start gap-3 px-4 py-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-emerald-300">Repository accessible</p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {info.owner}/{info.name} · {info.language} · {info.branches.length}{info.branches.length === 100 ? '+' : ''} branches
                  </p>
                </div>
              </div>
            )}
            {phase === 'invalid' && (
              <div className="mt-4 flex items-start gap-3 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30">
                <XCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-red-300">Repository not accessible</p>
                  <p className="text-xs text-slate-400 mt-0.5">{problem}</p>
                </div>
              </div>
            )}
          </div>

          <div className="glass-panel p-6">
            <h3 className="text-sm font-semibold text-white mb-4">Scan Configuration</h3>
            <div className="grid sm:grid-cols-2 gap-4 mb-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Branch</label>
                <Select
                  value={branch}
                  onChange={setBranch}
                  disabled={!info || phase !== 'validated'}
                  options={phase === 'validated' && info ? info.branches.map((b) => ({ value: b, label: b })) : [{ value: '', label: 'Validate the repository first' }]}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Scan profile</label>
                <Select
                  value={profile}
                  onChange={(v) => { if (profiles[v]) setModules(profiles[v]); }}
                  options={[
                    { value: 'quick', label: 'Quick (SAST only)' },
                    { value: 'standard', label: 'Standard (SAST + SCA + secrets)' },
                    { value: 'deep', label: 'Deep (all modules)' },
                    ...(profile === 'custom' ? [{ value: 'custom', label: 'Custom' }] : []),
                  ]}
                />
              </div>
            </div>

            <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Security Scan Options</h4>
            <div className="space-y-2">
              {scanOptions.map((o) => {
                const Icon = o.icon;
                return (
                  <div key={o.id} className="flex items-center gap-4 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.04]">
                    <Icon className="w-4 h-4 text-slate-400 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-white">{o.label}</p>
                      <p className="text-xs text-slate-500 break-words">{o.id === 'image' && image ? `Check the packages in ${image}.` : o.description}</p>
                    </div>
                    <Toggle
                      label={o.label}
                      disabled={o.id === 'image' && !image}
                      checked={chosen.includes(o.id)}
                      onChange={(v) => setModules((prev) => (v ? [...prev, o.id] : prev.filter((m) => m !== o.id)))}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3">
            <Link to="/repositories" className="btn-secondary">Cancel</Link>
            <button
              onClick={startScan}
              disabled={phase !== 'validated' || !branch || chosen.length === 0 || busy}
              className="btn-primary"
            >
              <Play className="w-4 h-4" /> Start Scan
            </button>
          </div>

          <div className="glass-panel px-5 py-4 flex items-start gap-3">
            <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
            <p className="text-xs text-slate-400">
              RepoKavach downloads the code to a temporary folder on this server, reads it without running it, then deletes it.
              {engine?.isolated ? 'Each scanner runs in its own locked container without internet access.' : 'Scan only repositories you trust.'}{' '}
              <Link to="/policies" className="text-blue-400 hover:underline inline-flex items-center">
                Review scan policies <ChevronRight className="w-3 h-3" />
              </Link>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
