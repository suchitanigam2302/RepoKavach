import { useState } from 'react';
import { ExternalLink, Lock } from 'lucide-react';
import { SearchInput, Toggle } from '@/components/common/controls';
import { Loadable, Pager } from '@/components/common/data';
import { Modal } from '@/components/common/ui';
import { useToast } from '@/context/ToastContext';
import type { GithubRepository } from '@/data/types';
import { api } from '@/lib/api';
import { query } from '@/lib/useApi';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

const LIMIT = 100, MOST = 25;

/** Chooses among the repositories that the GitHub App may read and that the person can see on GitHub. */
export function GithubRepositories({ source, name, installUrl, onClose, onAdded }: { source: string; name: string; installUrl: string | null; onClose: () => void; onAdded: () => Promise<unknown> }) {
  const personal = source === 'personal';
  const [page, setPage] = useState(1);
  const state = useApi<{ installed: boolean; total: number; items: GithubRepository[] }>(`/github/repositories${query({ source, page })}`);
  const [chosen, setChosen] = useState<string[]>([]);
  const [shared, setShared] = useState(false);
  const [search, setSearch] = useState('');
  const { toast } = useToast();
  const { busy, act } = useAction();

  const add = () => act(async () => {
    const { data } = await api.post<{ added: string[]; failed: { name: string; error: string }[] }>('/github/repositories', { source, names: chosen, shared });
    toast('success', `${data.added.length} ${data.added.length === 1 ? 'repository' : 'repositories'} added`, personal && !shared ? 'Only you can see them until you share them.' : 'Start the first scan from New Scan.');
    if (data.failed.length) toast('error', 'Not everything was added', data.failed.map((f) => `${f.name}: ${f.error}`).join(' '));
    onClose();
    await onAdded();
  });
  const choose = (n: string, on: boolean) => setChosen((c) => (on ? [...c, n] : c.filter((x) => x !== n)));

  return (
    <Modal open onClose={onClose} title={`Add repositories of ${name}`} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={busy || !chosen.length || chosen.length > MOST} onClick={add}>{busy ? 'Adding…' : chosen.length ? `Add ${chosen.length}` : 'Add'}</button>
    </>}>
      <Loadable state={state}>{({ installed, items, total }) => {
        const list = items.filter((r) => r.name.toLowerCase().includes(search.trim().toLowerCase()));
        return (
          <>
            {items.length > 8 && <SearchInput value={search} onChange={setSearch} placeholder="Search repositories" className="mb-3" />}
            {list.length ? (
              <ul className="max-h-72 overflow-y-auto divide-y divide-white/[0.06] border-y border-white/[0.06]">{list.map((r) => (
                <li key={r.name}>
                  <label className={`flex items-center gap-3 py-2.5 ${r.allowed && !r.connected ? 'cursor-pointer' : 'opacity-60'}`}>
                    <input type="checkbox" className="accent-blue-600 w-4 h-4 shrink-0" checked={r.connected || chosen.includes(r.name)} disabled={!r.allowed || r.connected} onChange={(e) => choose(r.name, e.target.checked)} />
                    <span className="flex-1 min-w-0 text-sm text-white break-all">{r.name}{r.private && <Lock aria-label="Private" className="inline w-3 h-3 ml-1.5 text-slate-500" />}</span>
                    <span className="text-xs text-slate-500 shrink-0">{r.connected ? 'Added' : r.allowed ? r.language ?? '' : 'Needs write access'}</span>
                  </label>
                </li>
              ))}</ul>
            ) : <p className="text-sm text-slate-400">{items.length ? 'Nothing matches this search.' : installed ? 'No repositories are authorized yet.' : personal ? 'The app is not installed in your account yet. Install it on GitHub and choose the repositories RepoKavach may read.' : 'GitHub does not show you any repositories of this organization.'}</p>}
            <Pager page={page} total={total} limit={LIMIT} onChange={(p) => { setPage(p); setChosen([]); }} />
            {chosen.length > MOST && <p role="alert" className="text-xs text-yellow-400 mt-3">Add at most {MOST} at a time.</p>}
          </>
        );
      }}</Loadable>
      {personal && (
        <div className="flex items-start gap-3 mt-4">
          <Toggle checked={shared} onChange={setShared} label="Share with the workspace" />
          <div>
            <p className="text-sm text-white">Share with the workspace</p>
            <p className="text-xs text-slate-500 mt-0.5">{shared ? 'Everyone here sees these repositories, their scans and findings.' : 'Only you see them, not even admins. Pipelines and approvals need sharing. You can change it later.'}</p>
          </div>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-4 text-xs">
        {installUrl && <a href={installUrl} target="_blank" rel="noreferrer" className="text-blue-400 hover:underline inline-flex items-center gap-1">Change the selection on GitHub <ExternalLink className="w-3 h-3" /></a>}
        <button className="text-blue-400 hover:underline" disabled={state.loading} onClick={() => void state.reload()}>Check again</button>
      </div>
    </Modal>
  );
}
