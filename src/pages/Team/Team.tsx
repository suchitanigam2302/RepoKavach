import { useCallback, useEffect, useMemo, useState } from 'react';
import { UserPlus, Users, Trash2, Shield, Mail } from 'lucide-react';
import { PageHeader, Modal, ConfirmDialog, EmptyState, SkeletonRows, Tabs } from '@/components/common/ui';
import { SearchInput, Select } from '@/components/common/controls';
import { useAccount, useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { TeamMember } from '@/data/types';
import { api, errorMessage } from '@/lib/api';
import { useRecoveries } from '@/lib/connection';
import { initialsOf, timeAgo } from '@/lib/format';

const roleMeta: Record<TeamMember['role'], { badge: string; desc: string }> = {
  Admin: { badge: 'bg-violet-500/10 text-violet-300 border-violet-500/30', desc: 'Full access: manage scans, policies, members and integrations.' },
  Developer: { badge: 'bg-blue-500/10 text-blue-300 border-blue-500/30', desc: 'Run scans, triage findings and configure repositories.' },
  Viewer: { badge: 'bg-slate-500/10 text-slate-300 border-slate-500/30', desc: 'Read-only access to dashboards, reports and history.' },
};

export default function Team() {
  const isAdmin = useAccount().role === 'Admin';
  const { refreshUser } = useAuth();
  const { toast } = useToast();
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [roleTab, setRoleTab] = useState('all');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<TeamMember | null>(null);
  const [invite, setInvite] = useState({ name: '', email: '', role: 'Developer' as TeamMember['role'] });

  const load = useCallback(async () => {
    try {
      setTeam((await api.get<TeamMember[]>('/team')).data);
      setLoadState('ready');
    } catch {
      setLoadState('error');
    }
  }, []);

  const recoveries = useRecoveries();
  useEffect(() => { void load(); }, [load, recoveries]); // again when an outage ends

  /** Runs a change, then reloads so the page always shows what the server has. */
  const act = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (err) {
      toast('error', 'That did not work', errorMessage(err));
    } finally {
      setBusy(false);
      await load();
    }
  };

  const filtered = useMemo(
    () =>
      team.filter((m) => {
        if (roleTab !== 'all' && m.role !== roleTab) return false;
        if (query && !`${m.name} ${m.email}`.toLowerCase().includes(query.toLowerCase())) return false;
        return true;
      }),
    [team, query, roleTab]
  );

  const sendInvite = () => act(async () => {
    const { data } = await api.post<{ emailSent: boolean }>('/team/invites', invite);
    if (data.emailSent) toast('success', 'Invitation sent', `${invite.name} will receive an email at ${invite.email}.`);
    else toast('warning', 'Invitation saved, but the email failed', 'Check the email settings, then invite them again.');
    setInviteOpen(false);
    setInvite({ name: '', email: '', role: 'Developer' });
  });

  const changeRole = (m: TeamMember, role: string) => act(async () => {
    await api.patch(`/team/${m.id}`, { role });
    toast('info', 'Role updated', `${m.name} is now ${role === 'Admin' ? 'an' : 'a'} ${role}.`);
    if (m.isYou) await refreshUser();
  });

  const changeManager = (m: TeamMember, manager: string) => act(async () => {
    await api.put(`/team/${m.id}/manager`, { reportsTo: manager || null });
    toast('info', 'Reporting line updated', m.name);
  });

  const remove = (m: TeamMember) => act(async () => {
    await api.delete(`/team/${m.id}`);
    toast('info', 'Member removed', `${m.name} no longer has access to this workspace.`);
  });

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invite.email);

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Team & Access']}
        title="Team & Access"
        subtitle="Manage who can view, scan and administer your RepoKavach workspace. Fixes are approved two levels up the reporting line (N+2)."
        actions={isAdmin &&
          <button className="btn-primary" onClick={() => setInviteOpen(true)}>
            <UserPlus className="w-4 h-4" /> Invite Member
          </button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        {(['Admin', 'Developer', 'Viewer'] as const).map((role) => (
          <div key={role} className="glass-panel p-5">
            <div className="flex items-center justify-between mb-3">
              <span className={`badge ${roleMeta[role].badge}`}>
                <Shield className="w-3 h-3" /> {role}
              </span>
              <span className="text-xs text-slate-500">{team.filter((m) => m.role === role).length} members</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">{roleMeta[role].desc}</p>
          </div>
        ))}
      </div>

      <div className="glass-panel overflow-hidden">
        <div className="px-5 pt-1">
          <Tabs
            tabs={[
              { id: 'all', label: 'All', count: team.length },
              { id: 'Admin', label: 'Admins', count: team.filter((m) => m.role === 'Admin').length },
              { id: 'Developer', label: 'Developers', count: team.filter((m) => m.role === 'Developer').length },
              { id: 'Viewer', label: 'Viewers', count: team.filter((m) => m.role === 'Viewer').length },
            ]}
            active={roleTab}
            onChange={setRoleTab}
          />
        </div>
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <SearchInput value={query} onChange={setQuery} placeholder="Search by name or email..." className="sm:max-w-xs" />
        </div>

        {loadState === 'loading' ? (
          <SkeletonRows />
        ) : loadState === 'error' ? (
          <EmptyState
            icon={Users}
            title="Could not load the team"
            description="The server did not respond as expected."
            action={<button className="btn-secondary" onClick={load}>Try again</button>}
          />
        ) : filtered.length === 0 ? (
          <EmptyState icon={Users} title="No members found" description="Try a different search or invite someone new." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head">Member</th>
                  <th className="table-head">Role</th>
                  <th className="table-head">Reports To</th>
                  <th className="table-head">Status</th>
                  <th className="table-head">Last Active</th>
                  <th className="table-head"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filtered.map((m) => (
                  <tr key={m.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="table-cell">
                      <span className="flex items-center gap-3">
                        <span className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-500/40 to-violet-500/40 border border-white/[0.08] flex items-center justify-center text-xs font-bold text-white shrink-0">
                          {initialsOf(m.name)}
                        </span>
                        <span className="min-w-0">
                          <span className="block font-medium text-white text-sm truncate">{m.name}{m.isYou && ' (you)'}</span>
                          <span className="block text-xs text-slate-500 truncate">{m.email}</span>
                        </span>
                      </span>
                    </td>
                    <td className="table-cell">
                      <Select
                        label={`Role of ${m.name}`}
                        value={m.role}
                        onChange={(v) => changeRole(m, v)}
                        disabled={!isAdmin || busy}
                        options={[
                          { value: 'Admin', label: 'Admin' },
                          { value: 'Developer', label: 'Developer' },
                          { value: 'Viewer', label: 'Viewer' },
                        ]}
                        className="!w-32 !py-1.5 !text-xs"
                      />
                    </td>
                    <td className="table-cell">
                      {m.status === 'active' ? (
                        <Select
                          label={`Manager of ${m.name}`}
                          value={m.reportsTo ?? ''}
                          onChange={(v) => changeManager(m, v)}
                          disabled={!isAdmin || busy}
                          options={[{ value: '', label: 'Nobody' }, ...team.filter((t) => t.status === 'active' && t.id !== m.id).map((t) => ({ value: t.id, label: t.name }))]}
                          className="!w-40 !py-1.5 !text-xs"
                        />
                      ) : <span className="text-xs text-slate-500">—</span>}
                    </td>
                    <td className="table-cell">
                      {m.status === 'active' ? (
                        <span className="badge bg-emerald-500/10 border-emerald-500/30 text-emerald-400">Active</span>
                      ) : (
                        <span className={`badge ${m.status === 'invited' ? 'bg-yellow-500/10 border-yellow-500/30 text-yellow-400' : 'bg-slate-500/10 border-slate-500/30 text-slate-400'}`}>{m.status === 'invited' ? 'Invited' : 'Deactivated'}</span>
                      )}
                    </td>
                    <td className="table-cell text-xs text-slate-400">{m.status === 'invited' ? 'Pending' : timeAgo(m.lastActiveAt)}</td>
                    <td className="table-cell">
                      {isAdmin && <button
                        onClick={() => setPendingDelete(m)}
                        className="p-1.5 rounded text-slate-500 hover:text-red-400 transition-colors"
                        aria-label={`Remove ${m.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite Team Member"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setInviteOpen(false)}>Cancel</button>
            <button className="btn-primary" onClick={sendInvite} disabled={!invite.name.trim() || !emailValid || busy}>
              <Mail className="w-4 h-4" /> Send Invite
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Full name</label>
            <input aria-label="Full name" maxLength={100} value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} className="input-field" placeholder="Jane Cooper" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Work email</label>
            <input
              type="email"
              aria-label="Work email"
              value={invite.email}
              onChange={(e) => setInvite({ ...invite, email: e.target.value })}
              className={`input-field ${invite.email && !emailValid ? 'border-red-500/50' : ''}`}
              placeholder="jane@company.com"
            />
            {invite.email && !emailValid && <p className="text-xs text-red-400 mt-1.5">Enter a valid email address.</p>}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Role</label>
            <Select
              label="Role"
              value={invite.role}
              onChange={(v) => setInvite({ ...invite, role: v as TeamMember['role'] })}
              options={[
                { value: 'Admin', label: 'Admin — full access' },
                { value: 'Developer', label: 'Developer — scan and triage' },
                { value: 'Viewer', label: 'Viewer — read only' },
              ]}
            />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void remove(pendingDelete);
          setPendingDelete(null);
        }}
        title="Remove member?"
        message={`${pendingDelete?.name ?? ''} will immediately lose access to this RepoKavach workspace. Their GitHub connection ends, and personal repositories they never shared are deleted with their results. Shared ones stay, but can no longer be scanned.`}
        confirmLabel="Remove"
      />
    </div>
  );
}
