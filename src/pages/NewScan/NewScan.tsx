import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  GitBranch, ShieldCheck, Bug, Lock, FileSearch, CheckCircle2, XCircle,
  Play, RotateCcw, FolderGit2, ChevronRight,
} from 'lucide-react';
import { PageHeader, Spinner } from '@/components/common/ui';
import { Select, Toggle } from '@/components/common/controls';
import { useToast } from '@/context/ToastContext';

type Phase = 'idle' | 'validating' | 'validated' | 'invalid' | 'running' | 'complete';

const scanOptions = [
  { id: 'sast', label: 'Static Analysis (SAST)', description: 'Analyze source code for vulnerable patterns.', icon: FileSearch, defaultChecked: true },
  { id: 'sca', label: 'Dependency Scan (SCA)', description: 'Check third-party packages against advisories.', icon: Bug, defaultChecked: true },
  { id: 'secrets', label: 'Secrets Detection', description: 'Detect hardcoded keys, tokens and credentials.', icon: Lock, defaultChecked: true },
  { id: 'iac', label: 'Infrastructure as Code', description: 'Audit Terraform and Kubernetes manifests.', icon: GitBranch, defaultChecked: false },
];

const runStages = [
  { id: 'clone', label: 'Cloning repository' },
  { id: 'analyze', label: 'Static analysis (SAST)' },
  { id: 'deps', label: 'Dependency scan (SCA)' },
  { id: 'secrets', label: 'Secrets detection' },
  { id: 'report', label: 'Generating report' },
];

export default function NewScan() {
  const { toast } = useToast();
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [options, setOptions] = useState<Record<string, boolean>>(
    Object.fromEntries(scanOptions.map((o) => [o.id, o.defaultChecked]))
  );
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [currentStage, setCurrentStage] = useState(0);
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const urlValid = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url.trim());
  const repoName = url.trim().split('/').slice(-1)[0] || '';

  const validate = () => {
    if (!urlValid) return;
    setPhase('validating');
    timers.current.push(
      window.setTimeout(() => {
        setPhase(url.includes('private') || repoName === 'missing-repo' ? 'invalid' : 'validated');
      }, 1200)
    );
  };

  const startScan = () => {
    setPhase('running');
    setProgress(0);
    setCurrentStage(0);
    const total = 6000;
    const tick = 120;
    let elapsed = 0;
    const interval = window.setInterval(() => {
      elapsed += tick;
      const pct = Math.min(100, Math.round((elapsed / total) * 100));
      setProgress(pct);
      setCurrentStage(Math.min(runStages.length - 1, Math.floor((pct / 100) * runStages.length)));
      if (pct >= 100) {
        window.clearInterval(interval);
        setPhase('complete');
        toast('success', 'Scan completed', `${repoName}@${branch} finished with 2 findings.`);
      }
    }, tick);
    timers.current.push(interval);
  };

  const reset = () => {
    setPhase('idle');
    setProgress(0);
    setCurrentStage(0);
  };

  return (
    <div className="max-w-4xl">
      <PageHeader
        breadcrumb={['Dashboard', 'New Scan']}
        title="New Security Scan"
        subtitle="Configure and launch a security scan against a GitHub repository. Results shown here are simulated for this prototype."
      />

      {phase === 'complete' ? (
        <div className="glass-panel p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto mb-5">
            <CheckCircle2 className="w-8 h-8 text-emerald-400" />
          </div>
          <h2 className="text-xl font-bold text-white">Scan completed successfully</h2>
          <p className="text-sm text-slate-400 mt-2 max-w-md mx-auto">
            {repoName}@{branch} was scanned with {Object.values(options).filter(Boolean).length} modules enabled.
            2 findings detected: 0 critical, 1 medium, 1 low.
          </p>
          <div className="flex items-center justify-center gap-3 mt-6 flex-wrap">
            <Link to="/vulnerabilities" className="btn-primary">
              <Bug className="w-4 h-4" /> View Findings
            </Link>
            <Link to="/scan-history" className="btn-secondary">
              <FolderGit2 className="w-4 h-4" /> Scan History
            </Link>
            <button onClick={reset} className="btn-secondary">
              <RotateCcw className="w-4 h-4" /> New Scan
            </button>
          </div>
        </div>
      ) : phase === 'running' ? (
        <div className="glass-panel p-8">
          <div className="flex items-center gap-3 mb-6">
            <Spinner className="w-5 h-5 text-blue-400" />
            <h2 className="text-lg font-semibold text-white">Scan in progress — {repoName}@{branch}</h2>
          </div>
          <div className="h-2.5 rounded-full bg-surface-800 overflow-hidden mb-2">
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-all duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="text-xs text-slate-500 text-right mb-8">{progress}%</p>
          <div className="space-y-1">
            {runStages.map((s, i) => {
              const done = i < currentStage || progress === 100;
              const active = i === currentStage && progress < 100;
              return (
                <div key={s.id} className="flex items-center gap-3 px-4 py-3 rounded-lg border border-white/[0.04]">
                  {done ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : active ? (
                    <Spinner className="w-4 h-4 text-blue-400 shrink-0" />
                  ) : (
                    <span className="w-4 h-4 rounded-full border border-slate-600 shrink-0" />
                  )}
                  <span className={`text-sm ${done ? 'text-slate-400' : active ? 'text-white font-medium' : 'text-slate-500'}`}>
                    {s.label}
                  </span>
                  {active && <span className="ml-auto text-xs text-blue-400">running…</span>}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="glass-panel p-6">
            <label className="block text-sm font-semibold text-white mb-2">GitHub repository URL</label>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                value={url}
                onChange={(e) => { setUrl(e.target.value); setPhase('idle'); }}
                placeholder="https://github.com/osec-labs/api-gateway"
                className={`input-field flex-1 ${url && !urlValid ? 'border-red-500/50' : ''}`}
              />
              <button onClick={validate} disabled={!urlValid || phase === 'validating'} className="btn-secondary shrink-0">
                {phase === 'validating' ? <><Spinner /> Validating…</> : 'Validate Repository'}
              </button>
            </div>
            {url && !urlValid && (
              <p className="text-xs text-red-400 mt-2">Enter a valid GitHub URL, e.g. https://github.com/org/repo</p>
            )}

            {phase === 'validating' && (
              <div className="mt-4 flex items-center gap-2.5 text-sm text-slate-400">
                <Spinner className="text-blue-400" /> Contacting GitHub and checking access permissions…
              </div>
            )}

            {phase === 'validated' && (
              <div className="mt-4 flex items-start gap-3 px-4 py-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-emerald-300">Repository accessible</p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    osec-labs/{repoName} · {['main', 'develop', 'staging'].length} branches detected · read access confirmed
                  </p>
                </div>
              </div>
            )}
            {phase === 'invalid' && (
              <div className="mt-4 flex items-start gap-3 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30">
                <XCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-red-300">Repository not accessible</p>
                  <p className="text-xs text-slate-400 mt-0.5">The OSEC GitHub App is not installed on this repository, or it does not exist.</p>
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
                  options={[
                    { value: 'main', label: 'main' },
                    { value: 'develop', label: 'develop' },
                    { value: 'staging', label: 'staging' },
                  ]}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Scan profile</label>
                <Select
                  value="standard"
                  onChange={() => {}}
                  options={[
                    { value: 'quick', label: 'Quick (SAST only)' },
                    { value: 'standard', label: 'Standard (SAST + SCA)' },
                    { value: 'deep', label: 'Deep (all modules)' },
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
                      <p className="text-xs text-slate-500">{o.description}</p>
                    </div>
                    <Toggle
                      checked={options[o.id]}
                      onChange={(v) => setOptions((prev) => ({ ...prev, [o.id]: v }))}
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
              disabled={phase !== 'validated' || !Object.values(options).some(Boolean)}
              className="btn-primary"
            >
              <Play className="w-4 h-4" /> Start Scan
            </button>
          </div>

          <div className="glass-panel px-5 py-4 flex items-start gap-3">
            <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
            <p className="text-xs text-slate-400">
              OSEC clones your repository into an isolated environment, runs the selected modules, then discards the
              source. No code is retained.{' '}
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
