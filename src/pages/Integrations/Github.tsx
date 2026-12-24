import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Building2, ExternalLink, FolderPlus, Github as GithubIcon, Link2, Plus, Unlink, UserRound } from 'lucide-react';
import { Loadable } from '@/components/common/data';
import { ConfirmDialog, EmptyState, Modal, PageHeader, StatusBadge } from '@/components/common/ui';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { useRepos } from '@/context/DataContext';
import { useToast } from '@/context/ToastContext';
import { githubMeta } from '@/data/status';
import type { AvailableOrganization, GithubOrganization, GithubState } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate, timeAgo } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';
import { GithubRepositories } from './GithubRepositories';

const count = (n: number) => `${n} ${n === 1 ? 'repository' : 'repositories'}`;

/** Everybody manages their own account here. Admins also link organizations, but have no control over the accounts of others. */
export default function Github() {
  const state = useApi<GithubState>('/github', () => 15_000);
  return (
    <div>
      <PageHeader breadcrumb={['Dashboard', 'Integrations', 'GitHub']} title="GitHub" subtitle="Give RepoKavach read access to the repositories you choose, from your own account or from an organization." />
      <Loadable state={state}>{(s) => (s.enabled ? <Connections state={s} reload={state.reload} /> : (
        <div className="glass-panel">
          <EmptyState icon={GithubIcon} title="GitHub accounts are not set up on this server" description="The person who runs this server has to create a GitHub App and enter its settings. The README explains how. Until then, public repositories can be added by link."
            action={<Link to="/repositories" className="btn-secondary">Open Repositories</Link>} />
        </div>
      ))}</Loadable>
    </div>
  );
}

function Panel({ icon: Icon, title, text, badge, children }: { icon: typeof UserRound; title: string; text: ReactNode; badge?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="w-10 h-10 rounded-lg border bg-surface-800 border-white/[0.06] text-slate-400 flex items-center justify-center shrink-0"><Icon className="w-5 h-5" /></div>
      <div className="flex-1 min-w-[220px]">
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-white break-all">{title}</h3>{badge}</div>
        <div className="text-xs text-slate-500 mt-1 space-y-1">{text}</div>
      </div>
      <div className="flex flex-wrap gap-3">{children}</div>
    </div>
  );
}

function Connections({ state, reload }: { state: GithubState; reload: () => Promise<void> }) {
  const { role, preferences: { timezone } } = useAccount();
  const isAdmin = role === 'Admin';
  const canEdit = useCanEdit();
  const repos = useRepos();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [adding, setAdding] = useState<{ source: string; name: string } | null>(null);
  const [linking, setLinking] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [unlinking, setUnlinking] = useState<GithubOrganization | null>(null);
  const { account, organizations } = state;
  const active = account?.status === 'active';

  const connect = () => act(async () => { window.location.assign((await api.post<{ url: string }>('/github/connect')).data.url); });
  const disconnect = () => act(async () => {
    const { data } = await api.delete<{ revoked: boolean }>('/github/account');
    if (data.revoked) toast('info', 'GitHub account disconnected', 'RepoKavach deleted its tokens, and GitHub ended them.');
    else toast('error', 'Disconnected, but GitHub did not confirm it', 'RepoKavach deleted its tokens. Also remove RepoKavach on GitHub under Settings, Applications, Authorized GitHub Apps.');
    await reload();
  });
  const unlink = (o: GithubOrganization) => act(async () => {
    await api.delete(`/github/organizations/${o.id}`);
    toast('info', `${o.login} unlinked`, 'To remove the GitHub App as well, an owner uninstalls it on GitHub.');
    await reload();
  });

  return (
    <>
      {state.problem && <p role="alert" className="mb-4 flex items-start gap-2 text-sm text-yellow-400"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {state.problem} This page shows the last known state.</p>}

      <h2 className="text-sm font-semibold text-white mb-3">Your account</h2>
      <div className="glass-panel p-5 mb-6">
        <Panel
          icon={UserRound}
          title={account?.login ?? 'No account connected'}
          badge={account && <StatusBadge meta={githubMeta[account.status]} />}
          text={account ? (active
            ? <p>Connected {formatDate(account.connectedAt, timezone)}. {count(account.repositories)} added.</p>
            : <p>GitHub no longer accepts this connection. Scans of your repositories end with an error until you connect again.</p>)
            : <p>Only you can use your connection. Admins cannot see or use it, or connect it for you. What you add stays visible to you alone until you share it.</p>}
        >
          {canEdit && active && <button className="btn-primary" onClick={() => setAdding({ source: 'personal', name: account.login })}><FolderPlus className="w-4 h-4" /> Add Repositories</button>}
          {canEdit && !active && <button className="btn-primary" disabled={busy} onClick={connect}><Link2 className="w-4 h-4" /> {account ? 'Connect Again' : 'Connect GitHub'}</button>}
          {account && <button className="btn-secondary" disabled={busy} onClick={() => setDisconnecting(true)}><Unlink className="w-4 h-4" /> Disconnect</button>}
        </Panel>
        {active && canEdit && state.installUrl && (
          <p className="text-xs text-slate-500 mt-4 pt-4 border-t border-white/[0.05]">
            You choose on GitHub which repositories RepoKavach may read, and can change it there at any time. <a href={state.installUrl} target="_blank" rel="noreferrer" className="text-blue-400 hover:underline inline-flex items-center gap-1">Choose repositories on GitHub <ExternalLink className="w-3 h-3" /></a>
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 className="text-sm font-semibold text-white">Organizations</h2>
        {isAdmin && <button className="btn-secondary !py-2 text-xs" onClick={() => setLinking(true)}><Plus className="w-3.5 h-3.5" /> Link Organization</button>}
      </div>
      <div className="glass-panel overflow-hidden mb-6">
        {organizations.length ? <ul className="divide-y divide-white/[0.04]">{organizations.map((o) => (
          <li key={o.id} className="p-5">
            <Panel
              icon={Building2} title={o.login} badge={<StatusBadge meta={githubMeta[o.status]} />}
              text={<>
                <p>{o.selection === 'all' ? 'All repositories are authorized' : 'Selected repositories are authorized'}, {count(o.repositories)} added. Linked by {o.linkedBy} on {formatDate(o.linkedAt, timezone, false)}.</p>
                {o.status === 'active' && <p>{o.lastEventAt ? `Last event from GitHub: ${timeAgo(o.lastEventAt)}.` : 'No events from GitHub yet. Automatic pipelines need them.'}</p>}
                {o.status === 'suspended' && <p className="text-yellow-400">An owner suspended the app on GitHub. Scans end with an error until it is continued there.</p>}
                {o.status === 'removed' && <p className="text-red-400">The app was uninstalled on GitHub. To use the organization again, an owner installs the app and links it here.</p>}
                {o.missing.length > 0 && o.status !== 'removed' && <p className="text-yellow-400">Permissions not accepted on GitHub: {o.missing.join(', ').replace(/_/g, ' ')}. An owner can accept them in the settings of the installation.</p>}
              </>}
            >
              {canEdit && o.status === 'active' && <button className="btn-secondary" disabled={!active} title={active ? undefined : 'Connect your own account first'} onClick={() => setAdding({ source: o.id, name: o.login })}><FolderPlus className="w-4 h-4" /> Add Repositories</button>}
              {isAdmin && <button className="btn-secondary" disabled={busy} onClick={() => setUnlinking(o)}><Unlink className="w-4 h-4" /> Unlink</button>}
            </Panel>
          </li>
        ))}</ul> : <EmptyState icon={Building2} title="No organizations linked" description={isAdmin ? 'Link an organization that you own on GitHub to scan its repositories with your team.' : 'An admin who owns the organization on GitHub can link it here.'} />}
      </div>
      {!active && canEdit && organizations.some((o) => o.status === 'active') && <p className="text-xs text-slate-500 mb-6">To add repositories of an organization, connect your own account first. GitHub then decides which ones you may add.</p>}

      {state.personalConnections !== null && <p className="text-xs text-slate-500">{state.personalConnections} {state.personalConnections === 1 ? 'member has' : 'members have'} connected a personal account. Whose they are and what they contain is not shown to admins.</p>}

      {adding && <GithubRepositories source={adding.source} name={adding.name} installUrl={state.installUrl} onClose={() => setAdding(null)} onAdded={() => Promise.all([reload(), repos.reload()])} />}
      {linking && <LinkOrganization ready={active} installUrl={state.installUrl} onClose={() => setLinking(false)} onLinked={reload} />}
      <ConfirmDialog
        open={disconnecting} onClose={() => setDisconnecting(false)} onConfirm={() => { setDisconnecting(false); void disconnect(); }}
        title="Disconnect your GitHub account?" confirmLabel="Disconnect"
        message="RepoKavach ends its access on GitHub and deletes your tokens. Repositories you added and their results stay, but can no longer be scanned until you connect again."
      />
      <ConfirmDialog
        open={!!unlinking} onClose={() => setUnlinking(null)} onConfirm={() => { if (unlinking) void unlink(unlinking); setUnlinking(null); }}
        title={`Unlink ${unlinking?.login ?? ''}?`} confirmLabel="Unlink"
        message="This workspace loses access to the organization at once. Its repositories and their results stay, but can no longer be scanned."
      />
    </>
  );
}

function LinkOrganization({ ready, installUrl, onClose, onLinked }: { ready: boolean; installUrl: string | null; onClose: () => void; onLinked: () => Promise<void> }) {
  const state = useApi<AvailableOrganization[]>(ready ? '/github/organizations/available' : null);
  const { toast } = useToast();
  const { busy, act } = useAction();
  const link = (o: AvailableOrganization) => act(async () => {
    await api.post('/github/organizations', { accountId: o.accountId });
    toast('success', `${o.login} linked`, 'Members can now add its repositories that they can change on GitHub.');
    onClose();
    await onLinked();
  });
  return (
    <Modal open onClose={onClose} title="Link an organization" footer={<button className="btn-secondary" onClick={onClose}>Close</button>}>
      {!ready ? <p className="text-sm text-slate-400">Connect your own GitHub account first. RepoKavach asks GitHub with it whether you own the organization.</p> : (
        <>
          <ol className="list-decimal pl-4 space-y-1.5 text-sm text-slate-400 mb-4">
            <li>Install the app in the organization and choose its repositories. <a href={installUrl ?? undefined} target="_blank" rel="noreferrer" className="text-blue-400 hover:underline inline-flex items-center gap-1">Install on GitHub <ExternalLink className="w-3 h-3" /></a></li>
            <li>Come back and link it to this workspace.</li>
          </ol>
          <Loadable state={state}>{(list) => (list.length ? (
            <ul className="divide-y divide-white/[0.06] border-y border-white/[0.06]">{list.map((o) => (
              <li key={o.accountId} className="flex items-center gap-3 py-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-white break-all">{o.login}</p>
                  {!o.owner && <p className="text-xs text-slate-500">You are not an owner of it on GitHub, so you cannot link it.</p>}
                  {o.suspended && <p className="text-xs text-yellow-400">The app is suspended.</p>}
                </div>
                {o.linked ? <span className="text-xs text-emerald-400">Linked</span> : <button className="btn-primary !py-1.5 text-xs" disabled={busy || !o.owner} onClick={() => void link(o)}>Link</button>}
              </li>
            ))}</ul>
          ) : <p className="text-sm text-slate-400">The app is not installed in any organization you belong to.</p>)}</Loadable>
          <button className="btn-secondary mt-4 !py-2 text-xs" disabled={state.loading} onClick={() => void state.reload()}>Check again</button>
        </>
      )}
    </Modal>
  );
}
