import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Plus, ExternalLink, FolderGit2, Trash2, EyeOff, LayoutGrid, List, Star, ChevronRight,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState, Modal, ConfirmDialog, Spinner } from '@/components/common/ui';
import { SearchInput, Select } from '@/components/common/controls';
import { Loadable } from '@/components/common/data';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { useRepos } from '@/context/DataContext';
import { useToast } from '@/context/ToastContext';
import { statusMeta } from '@/data/status';
import type { Repo } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate, scoreColor } from '@/lib/format';
import { useAction } from '@/lib/useAction';

function langColor(lang: string) {
  const map: Record<string, string> = {
    TypeScript: '#3B82F6', JavaScript: '#FACC15', Go: '#22D3EE', Python: '#FBBF24', Kotlin: '#A78BFA', Java: '#F87171', HCL: '#34D399',
  };
  return map[lang] ?? '#64748B';
}

export default function Repositories() {
  const state = useRepos();
  const repos = useMemo(() => state.data ?? [], [state.data]);
  const languages = useMemo(() => [...new Set(repos.map((r) => r.language))].sort(), [repos]);
  const canEdit = useCanEdit();
  const { timezone } = useAccount().preferences;
  const { busy: saving, act } = useAction();
  const lastScan = (r: Repo) => (r.lastScanAt ? formatDate(r.lastScanAt, timezone) : 'Never');
  const navigate = useNavigate();
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [langFilter, setLangFilter] = useState('all');
  const [view, setView] = useState<'grid' | 'table'>('grid');
  const [addOpen, setAddOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Repo | null>(null);
  const [newUrl, setNewUrl] = useState('');

  const filtered = useMemo(
    () =>
      repos.filter((r) => {
        if (!`${r.owner}/${r.name}`.toLowerCase().includes(query.toLowerCase())) return false;
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (langFilter !== 'all' && r.language !== langFilter) return false;
        return true;
      }),
    [repos, query, statusFilter, langFilter]
  );

  const handleAdd = () => act(async () => {
    const { data } = await api.post<Repo>('/repositories', { url: newUrl });
    setAddOpen(false);
    setNewUrl('');
    toast('success', 'Repository added', `${data.name} is connected. Start its first scan from New Scan.`);
    await state.reload();
  });

  const remove = (repo: Repo) => act(async () => {
    await api.delete(`/repositories/${repo.id}`);
    toast('info', 'Repository removed', `${repo.name} is no longer monitored.`);
    await state.reload();
  });

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Repositories']}
        title="Repositories"
        subtitle="Connected GitHub repositories monitored by RepoKavach."
        actions={canEdit &&
          <button className="btn-primary" onClick={() => setAddOpen(true)}>
            <Plus className="w-4 h-4" /> Add Repository
          </button>
        }
      />

      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <SearchInput value={query} onChange={setQuery} placeholder="Search repositories..." className="sm:max-w-xs" />
        <Select
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All statuses' },
            { value: 'passed', label: 'Passed' },
            { value: 'warning', label: 'Warning' },
            { value: 'failed', label: 'Failed' },
            { value: 'error', label: 'Error' },
            { value: 'unscanned', label: 'Not scanned' },
          ]}
          className="sm:w-40"
        />
        <Select
          value={langFilter}
          onChange={setLangFilter}
          options={[{ value: 'all', label: 'All languages' }, ...languages.map((l) => ({ value: l, label: l }))]}
          className="sm:w-40"
        />
        <div className="flex gap-1 self-start sm:ml-auto glass-panel p-1">
          {([['grid', LayoutGrid], ['table', List]] as const).map(([v, Icon]) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`p-1.5 rounded ${view === v ? 'bg-white/[0.08] text-white' : 'text-slate-500 hover:text-slate-300'}`}
              aria-label={`${v} view`}
            >
              <Icon className="w-4 h-4" />
            </button>
          ))}
        </div>
      </div>

      <Loadable state={state}>{() => filtered.length === 0 ? (
        <div className="glass-panel">
          <EmptyState
            icon={FolderGit2}
            title={repos.length ? 'No repositories found' : 'No repositories yet'}
            description={repos.length ? 'Try adjusting your search or filters.' : 'Connect a GitHub repository to start scanning.'}
            action={canEdit && <button className="btn-primary" onClick={() => setAddOpen(true)}><Plus className="w-4 h-4" /> Add Repository</button>}
          />
        </div>
      ) : view === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
          {filtered.map((r) => (
            <div
              key={r.id}
              className="glass-panel glass-hover p-5 flex flex-col cursor-pointer"
              onClick={() => navigate(`/repositories/${r.id}`)}
            >
              <div className="flex items-start justify-between gap-2 mb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FolderGit2 className="w-4 h-4 text-blue-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{r.name}{!r.shared && <EyeOff aria-label="Only you can see it" className="inline w-3.5 h-3.5 ml-1.5 text-slate-500" />}</p>
                    <a
                      href={`https://github.com/${r.owner}/${r.name}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-[11px] text-slate-500 hover:text-blue-400 inline-flex items-center gap-1"
                    >
                      {r.owner}/{r.name} <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
                <StatusBadge meta={statusMeta[r.status]} />
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-400 mb-1">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full" style={{ background: langColor(r.language) }} />
                  {r.language}
                </span>
                <span className="text-slate-600">•</span>
                <span>{r.branch}</span>
              </div>
              <p className="text-xs text-slate-500 mb-4">Last scan: {lastScan(r)}</p>

              <div className="mt-auto flex items-center justify-between pt-3 border-t border-white/[0.05]">
                <div>
                  <p className={`text-lg font-bold leading-none ${scoreColor(r.score)}`}>{r.score ?? '—'}</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">Security score</p>
                </div>
                <div className="text-right">
                  <p className={`text-sm font-semibold ${r.openIssues > 5 ? 'text-red-400' : r.openIssues > 0 ? 'text-yellow-400' : 'text-emerald-400'}`}>
                    {r.openIssues}
                  </p>
                  <p className="text-[10px] text-slate-500">open issues</p>
                </div>
                {canEdit && <button
                  onClick={(e) => { e.stopPropagation(); setPendingDelete(r); }}
                  className="p-2 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                  aria-label={`Remove ${r.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>}
                <ChevronRight className="w-4 h-4 text-slate-600" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="glass-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head">Repository</th>
                  <th className="table-head">Language</th>
                  <th className="table-head">Branch</th>
                  <th className="table-head">Last Scan</th>
                  <th className="table-head">Score</th>
                  <th className="table-head">Status</th>
                  <th className="table-head"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="table-cell">
                      <button className="font-medium text-white hover:text-blue-300" onClick={() => navigate(`/repositories/${r.id}`)}>{r.name}</button>{!r.shared && <EyeOff aria-label="Only you can see it" className="inline w-3.5 h-3.5 ml-1.5 text-slate-500" />}
                      <span className="block text-xs text-slate-500">{r.owner}</span>
                    </td>
                    <td className="table-cell">
                      <span className="flex items-center gap-2 text-xs">
                        <span className="w-2 h-2 rounded-full" style={{ background: langColor(r.language) }} />
                        {r.language}
                      </span>
                    </td>
                    <td className="table-cell text-xs font-mono">{r.branch}</td>
                    <td className="table-cell text-xs text-slate-400">{lastScan(r)}</td>
                    <td className="table-cell font-semibold">{r.score ?? '—'}</td>
                    <td className="table-cell"><StatusBadge meta={statusMeta[r.status]} /></td>
                    <td className="table-cell">
                      {canEdit && <button
                        onClick={() => setPendingDelete(r)}
                        className="p-1.5 rounded text-slate-500 hover:text-red-400 transition-colors"
                        aria-label={`Remove ${r.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}</Loadable>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Repository"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setAddOpen(false)}>Cancel</button>
            <button className="btn-primary" onClick={handleAdd} disabled={!newUrl.trim() || saving}>
              {saving ? <><Spinner /> Connecting…</> : <><Star className="w-4 h-4" /> Connect</>}
            </button>
          </>
        }
      >
        <label className="block text-sm font-medium text-slate-300 mb-2">GitHub repository URL</label>
        <input
          value={newUrl}
          onChange={(e) => setNewUrl(e.target.value)}
          placeholder="https://github.com/owner/repository"
          className="input-field"
        />
        <p className="text-xs text-slate-500 mt-3">For public repositories. To add private ones, or repositories of your organization, <Link to="/integrations/github" className="text-blue-400 hover:underline">use your GitHub connection</Link>.</p>
      </Modal>

      <ConfirmDialog
        open={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void remove(pendingDelete);
          setPendingDelete(null);
        }}
        title="Remove repository?"
        message={`${pendingDelete?.name ?? ''} will be disconnected, and its scans and findings will be deleted from RepoKavach. This cannot be undone.`}
        confirmLabel="Remove"
      />
    </div>
  );
}
