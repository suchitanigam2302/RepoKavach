import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, FolderGit2, ExternalLink, GitBranch, ShieldCheck, Bug,
  FileCode, History, Lock, LockOpen, ChevronRight,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState } from '@/components/common/ui';
import { useData } from '@/context/DataContext';
import { scans, statusMeta, severityMeta } from '@/data/mock';
import { getBranchesForRepo, recentCommits } from '@/data/mockExtended';

export default function RepositoryDetails() {
  const { repoId } = useParams<{ repoId: string }>();
  const { repos } = useData();
  const repo = useMemo(() => repos.find((r) => r.id === repoId || r.name === repoId), [repos, repoId]);

  if (!repo) {
    return (
      <div className="glass-panel">
        <EmptyState
          icon={FolderGit2}
          title="Repository not found"
          description="This repository may have been disconnected from the workspace."
          action={<Link to="/repositories" className="btn-secondary">Back to Repositories</Link>}
        />
      </div>
    );
  }

  const repoScans = scans.filter((s) => s.repo === repo.name);
  const branches = getBranchesForRepo(repo.name);
  const repoVulns = repoVulnsFor(repo.name);
  const posture = repo.score >= 85 ? 'Strong' : repo.score >= 70 ? 'Needs attention' : 'At risk';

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
          <p className={`text-3xl font-bold ${repo.score >= 85 ? 'text-emerald-400' : repo.score >= 70 ? 'text-yellow-400' : 'text-red-400'}`}>
            {repo.score}
          </p>
          <p className="text-xs text-slate-500 mt-1">{posture}</p>
        </div>
        <div className="glass-panel p-5">
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-2.5">
            <History className="w-3.5 h-3.5" /> Last scan
          </div>
          <p className="text-sm font-semibold text-white">{repo.lastScan}</p>
          <p className="text-xs text-slate-500 mt-1">{repoScans.length} scans on record</p>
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

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 mb-6">
        <div className="glass-panel overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.06]">
            <h3 className="text-sm font-semibold text-white">Branches</h3>
            <p className="text-xs text-slate-500 mt-0.5">Branches available for scanning</p>
          </div>
          <div className="divide-y divide-white/[0.04]">
            {branches.map((b) => (
              <div key={b.name} className="flex items-center gap-3 px-5 py-3.5">
                {b.protected ? <Lock className="w-3.5 h-3.5 text-yellow-400 shrink-0" /> : <LockOpen className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white font-mono">{b.name}</p>
                  <p className="text-xs text-slate-500 truncate">{b.lastCommit}</p>
                </div>
                <span className="text-xs text-slate-500 shrink-0">{b.updated}</span>
              </div>
            ))}
          </div>
          <div className="px-5 pb-4 pt-1">
            <Link to="/new-scan" className="btn-secondary !py-2 text-xs w-full">Scan a branch</Link>
          </div>
        </div>

        <div className="glass-panel overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.06]">
            <h3 className="text-sm font-semibold text-white">Recent commits</h3>
            <p className="text-xs text-slate-500 mt-0.5">Latest changes observed by OSEC</p>
          </div>
          <div className="divide-y divide-white/[0.04]">
            {recentCommits.map((c) => (
              <div key={c.hash} className="flex items-center gap-3 px-5 py-3.5">
                <FileCode className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-slate-200 truncate">{c.message}</p>
                  <p className="text-xs text-slate-500">{c.author} · {c.date}</p>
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
              {repoScans.slice(0, 5).map((s) => (
                <Link
                  key={s.id}
                  to={`/scans/${s.id}`}
                  className="flex items-center gap-3 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-mono text-blue-300">{s.id}</p>
                    <p className="text-xs text-slate-500">{s.date} · {s.duration}</p>
                  </div>
                  <span className={`text-sm font-semibold ${s.score >= 85 ? 'text-emerald-400' : s.score >= 70 ? 'text-yellow-400' : 'text-red-400'}`}>{s.score}</span>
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
            <EmptyState icon={ShieldCheck} title="No open findings" description="This repository currently has no open vulnerabilities." />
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
                    <p className="text-xs text-slate-500 font-mono">{v.cwe} · {v.file}:{v.line}</p>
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

function repoVulnsFor(repoName: string) {
  const map: Record<string, { id: string; title: string; cwe: string; file: string; line: number; severity: 'critical' | 'high' | 'medium' | 'low' }[]> = {
    'payment-service': [
      { id: 'v1', title: 'SQL Injection in user query builder', cwe: 'CWE-89', file: 'src/db/queries.ts', line: 142, severity: 'critical' },
      { id: 'v5', title: 'TLS certificate verification disabled', cwe: 'CWE-295', file: 'client/http.go', line: 77, severity: 'high' },
    ],
    'web-dashboard': [
      { id: 'v2', title: 'Reflected XSS in search results page', cwe: 'CWE-79', file: 'pages/search.tsx', line: 63, severity: 'critical' },
    ],
    'legacy-billing': [
      { id: 'v3', title: 'Hardcoded API credentials in config', cwe: 'CWE-798', file: 'config/prod.env', line: 8, severity: 'critical' },
      { id: 'v4', title: 'XML external entity injection in importer', cwe: 'CWE-611', file: 'lib/invoice-parser.java', line: 210, severity: 'high' },
    ],
    'api-gateway': [
      { id: 'v8', title: 'Weak cipher suite negotiated', cwe: 'CWE-16', file: 'config/tls.yaml', line: 19, severity: 'medium' },
    ],
    'auth-service': [
      { id: 'v7', title: 'Missing rate limit on login endpoint', cwe: 'CWE-307', file: 'views/login.py', line: 34, severity: 'medium' },
      { id: 'v9', title: 'Password hashed with outdated algorithm', cwe: 'CWE-916', file: 'models/user.py', line: 88, severity: 'medium' },
    ],
  };
  return map[repoName] ?? [];
}
