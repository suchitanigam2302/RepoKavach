import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, FolderGit2, ExternalLink, GitBranch, ShieldCheck, Bug,
  FileCode, History, Lock, LockOpen, ChevronRight,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState, SkeletonRows } from '@/components/common/ui';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { severityMeta, statusMeta } from '@/data/status';
import type { Finding, Page, RepoDetails, Scan } from '@/data/types';
import { duration, formatDate, location, scoreColor } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { AutomaticPipelines } from './AutomaticPipelines';
import { ContainerImage } from './ContainerImage';
import { GithubAccess } from './GithubAccess';
import { ScheduledScans } from './ScheduledScans';

export default function RepositoryDetails() {
  const { repoId } = useParams<{ repoId: string }>();
  const { timezone } = useAccount().preferences;
  const canEdit = useCanEdit();
  const { data: repo, error, reload } = useApi<RepoDetails>(`/repositories/${repoId}`, (d) => (d.status === 'running' || d.status === 'queued' ? 5000 : null));
  const refresh = () => (repo?.status === 'running' || repo?.status === 'queued' ? 5000 : null);
  const repoScans = useApi<Page<Scan>>(`/scans?repository=${repoId}&limit=5`, refresh).data?.items ?? [];
  const repoVulns = useApi<Page<Finding>>(`/findings?repository=${repoId}&status=open&limit=5`, refresh).data?.items ?? [];

  if (!repo && !error) return <div className="glass-panel overflow-hidden"><SkeletonRows /></div>;
  if (!repo) {
    return (
      <div className="glass-panel">
        <EmptyState
          icon={FolderGit2}
          title="Repository not found"
          description={error || 'This repository may have been disconnected from the workspace.'}
          action={<Link to="/repositories" className="btn-secondary">Back to Repositories</Link>}
        />
      </div>
    );
  }

  const { branches, commits } = repo.github;
  const posture = repo.score === null ? 'Not scanned yet' : repo.score >= 85 ? 'Strong' : repo.score >= 70 ? 'Needs attention' : 'At risk';

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Repositories', repo.name]}
        title={repo.name}
        subtitle={`${repo.owner}/${repo.name} · ${repo.language} · primary branch ${repo.branch}`}
        actions={
          <>
            <a
              href={`https://github.com/${repo.owner}/${repo.name}`}
              target="_blank"
              rel="noreferrer"
              className="btn-secondary"
            >
              <ExternalLink className="w-4 h-4" /> Open on GitHub
            </a>
            <Link to="/repositories" className="btn-secondary">
              <ArrowLeft className="w-4 h-4" /> Back
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        <div className="glass-panel p-5">
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-2.5">
            <ShieldCheck className="w-3.5 h-3.5" /> Security score
          </div>
          <p className={`text-3xl font-bold ${scoreColor(repo.score)}`}>
            {repo.score ?? '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1">{posture}</p>
        </div>
        <div className="glass-panel p-5">
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-2.5">
            <History className="w-3.5 h-3.5" /> Last scan
          </div>
          <p className="text-sm font-semibold text-white">{repo.lastScanAt ? formatDate(repo.lastScanAt, timezone) : 'Never'}</p>
          <p className="text-xs text-slate-500 mt-1">{repo.scanCount} {repo.scanCount === 1 ? 'scan' : 'scans'} on record</p>
        </div>
        <div className="glass-panel p-5">
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-2.5">
            <Bug className="w-3.5 h-3.5" /> Open vulnerabilities
          </div>
          <p className={`text-3xl font-bold ${repo.openIssues > 5 ? 'text-red-400' : repo.openIssues > 0 ? 'text-yellow-400' : 'text-emerald-400'}`}>
            {repo.openIssues}
          </p>
          <p className="text-xs text-slate-500 mt-1">across all branches</p>
        </div>
        <div className="glass-panel p-5">
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-2.5">
            <GitBranch className="w-3.5 h-3.5" /> Scan status
          </div>
          <div className="mt-1"><StatusBadge meta={statusMeta[repo.status]} /></div>
        </div>
      </div>
      <GithubAccess repo={repo} reload={reload} />

      <AutomaticPipelines repo={repo} reload={reload} />
      <ScheduledScans repo={repo} reload={reload} />
      <ContainerImage repo={repo} reload={reload} />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 mb-6">
        <div className="glass-panel overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.06]">
            <h3 className="text-sm font-semibold text-white">Branches</h3>
            <p className="text-xs text-slate-500 mt-0.5">Branches available for scanning</p>
          </div>
          <div className="divide-y divide-white/[0.04]">
            {repo.github.error && <p className="px-5 py-6 text-xs text-yellow-400">{repo.github.error}</p>}
            {branches.slice(0, 6).map((b) => (
              <div key={b.name} className="flex items-center gap-3 px-5 py-3.5">
                {b.protected ? <Lock className="w-3.5 h-3.5 text-yellow-400 shrink-0" /> : <LockOpen className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white font-mono">{b.name}</p>
                  <p className="text-xs text-slate-500 truncate">Latest commit {b.commit}</p>
                </div>
                {b.name === repo.branch && <span className="text-xs text-slate-500 shrink-0">default</span>}
              </div>
            ))}
          </div>
          <div className="px-5 pb-4 pt-1">
            {branches.length > 6 && <p className="text-xs text-slate-500 pb-3">{branches.length - 6}{branches.length === 100 ? '+' : ''} more branches on GitHub</p>}
            {canEdit && <Link to={`/new-scan?repo=${repo.owner}/${repo.name}`} className="btn-secondary !py-2 text-xs w-full">Scan a branch</Link>}
          </div>
        </div>

        <div className="glass-panel overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.06]">
            <h3 className="text-sm font-semibold text-white">Recent commits</h3>
            <p className="text-xs text-slate-500 mt-0.5">Latest changes on the default branch</p>
          </div>
          <div className="divide-y divide-white/[0.04]">
            {commits.map((c) => (
              <div key={c.hash} className="flex items-center gap-3 px-5 py-3.5">
                <FileCode className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-slate-200 truncate">{c.message}</p>
                  <p className="text-xs text-slate-500">{c.author} · {formatDate(c.date, timezone, false)}</p>
                </div>
                <span className="font-mono text-xs text-slate-400 shrink-0">{c.hash}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="glass-panel overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">Scan history</h3>
              <p className="text-xs text-slate-500 mt-0.5">Scans recorded for this repository</p>
            </div>
            <Link to="/scan-history" className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1">
              All scans <ChevronRight className="w-3 h-3" />
            </Link>
          </div>
          {repoScans.length === 0 ? (
            <EmptyState icon={History} title="No scans yet" description="This repository has not been scanned." />
          ) : (
            <div className="divide-y divide-white/[0.04]">
              {repoScans.map((s) => (
                <Link
                  key={s.id}
                  to={`/scans/${s.id}`}
                  className="flex items-center gap-3 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-mono text-blue-300">{s.id}</p>
                    <p className="text-xs text-slate-500">{formatDate(s.createdAt, timezone)} · {duration(s.startedAt, s.finishedAt)}</p>
                  </div>
                  <span className={`text-sm font-semibold ${scoreColor(s.score)}`}>{s.score ?? '—'}</span>
                  <StatusBadge meta={statusMeta[s.status]} />
                  <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="glass-panel overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">Vulnerabilities</h3>
              <p className="text-xs text-slate-500 mt-0.5">Open findings in this repository</p>
            </div>
            <Link to="/vulnerabilities" className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1">
              All findings <ChevronRight className="w-3 h-3" />
            </Link>
          </div>
          {repoVulns.length === 0 ? (
            <EmptyState icon={ShieldCheck} title="No open findings" description={repo.lastScanAt ? 'This repository currently has no open vulnerabilities.' : 'Scan this repository to find out.'} />
          ) : (
            <div className="divide-y divide-white/[0.04]">
              {repoVulns.map((v) => (
                <Link
                  key={v.id}
                  to="/vulnerabilities"
                  className="flex items-center gap-3 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-white truncate">{v.title}</p>
                    <p className="text-xs text-slate-500 font-mono">{v.cve ?? v.cwe ?? v.ruleId} · {location(v)}</p>
                  </div>
                  <StatusBadge meta={severityMeta[v.severity]} />
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
