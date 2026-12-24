import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { ConfirmDialog } from '@/components/common/ui';
import { useRepos } from '@/context/DataContext';
import { useToast } from '@/context/ToastContext';
import type { RepoDetails } from '@/data/types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';

/** Where the access comes from. For a personal repository its owner, and nobody else, decides who sees it. */
export function GithubAccess({ repo, reload }: { repo: RepoDetails; reload: () => Promise<void> }) {
  const repos = useRepos();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [asking, setAsking] = useState(false);
  if (repo.source === 'link') return null;

  const change = () => act(async () => {
    await api.put(`/github/repositories/${repo.id}/sharing`, { shared: !repo.shared });
    toast('success', repo.shared ? 'Only you can see it now' : 'Shared with the workspace', repo.shared ? 'Nobody else finds this repository or its results any more.' : 'Everyone in the workspace can see this repository and its results.');
    await Promise.all([reload(), repos.reload()]);
  });
  const Icon = repo.shared ? Eye : EyeOff;
  return (
    <>
      <div className="glass-panel p-5 mb-6 flex flex-wrap items-center gap-4">
        <div className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${repo.shared ? 'bg-blue-500/10 border-blue-500/25 text-blue-400' : 'bg-surface-800 border-white/[0.06] text-slate-500'}`}><Icon className="w-5 h-5" /></div>
        <div className="flex-1 min-w-[220px]">
          <h3 className="text-sm font-semibold text-white">{repo.source === 'organization' ? 'Organization repository' : repo.shared ? 'Personal repository, shared' : 'Personal repository, only you can see it'}</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {repo.source === 'organization' ? 'Read through the GitHub App of the organization.'
              : !repo.mine ? 'Read through the personal GitHub account of a member, who can end the access at any time.'
                : repo.shared ? 'Everyone in the workspace sees it and its results.' : 'Admins do not see it either. Share it to use pipelines, closure approvals and tasks for others.'}
            {repo.github.error && <> <Link to="/integrations/github" className="text-blue-400 hover:underline">Check the connection</Link></>}
          </p>
        </div>
        {repo.mine && <button className={repo.shared ? 'btn-secondary' : 'btn-primary'} disabled={busy} onClick={() => setAsking(true)}>{repo.shared ? 'Stop Sharing' : 'Share'}</button>}
      </div>
      <ConfirmDialog
        open={asking} onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); void change(); }} danger={repo.shared}
        title={repo.shared ? 'Stop sharing this repository?' : 'Share this repository?'} confirmLabel={repo.shared ? 'Stop Sharing' : 'Share'}
        message={repo.shared
          ? 'Others can no longer see it, automatic pipelines are turned off and tasks given to others are removed. Reports, emails and activity entries made while it was shared stay as they are.'
          : 'Everyone in this workspace will see its name, scans, findings and file names. They get no access to it on GitHub.'}
      />
    </>
  );
}
