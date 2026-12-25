import { useState } from 'react';
import { KeyRound, Mail, Send, Trash2, UserCheck, UserPlus, Users, UserX } from 'lucide-react';
import { SearchInput, Select } from '@/components/common/controls';
import { ConfirmDialog, EmptyState, Modal, SkeletonRows } from '@/components/common/ui';
import { useAccount, useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { organizationRoles, type OrganizationInfo, type OrganizationMember, type OrganizationPermission, type OrganizationRole, type TeamMember } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate, timeAgo } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';
import { Labeled } from '@/pages/Settings/parts';

const option = (value: string) => ({ value, label: value });
const roles = ['Admin', 'Developer', 'Viewer'].map(option);
const permissions: { id: OrganizationPermission; label: string; hint: string }[] = [
  { id: 'members', label: 'Manage members', hint: 'Invite, deactivate and remove people, and decide who opens which workspace, including themselves' },
  { id: 'workspaces', label: 'Manage workspaces', hint: 'Create and rename workspaces' },
  { id: 'profile', label: 'Edit company profile', hint: 'Name, website and other details' },
  { id: 'security', label: 'Manage security rules', hint: 'Policies, approval deadlines and security events, in the workspaces they can open' },
];
const statuses = {
  active: { label: 'Active', badge: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' },
  inactive: { label: 'Deactivated', badge: 'bg-slate-500/10 border-slate-500/30 text-slate-400' },
  invited: { label: 'Invited', badge: 'bg-yellow-500/10 border-yellow-500/30 text-yellow-400' },
  expired: { label: 'Invitation expired', badge: 'bg-red-500/10 border-red-500/30 text-red-400' },
};
const validity = [1, 3, 7, 14, 30].map((d) => ({ value: String(d), label: d === 1 ? '1 day' : `${d} days` }));
const icon = 'p-1.5 rounded text-slate-500 transition-colors disabled:opacity-40';
const isInvite = (m: OrganizationMember) => m.status === 'invited' || m.status === 'expired';

/** `base`: where the API has this organization. Platform admins use another one, which cannot invite anybody or open a workspace. */
export function MembersTab({ base = '/organization', organization, onChanged }: { base?: string; organization: OrganizationInfo; onChanged: () => Promise<void> }) {
  const account = useAccount();
  const { refreshUser } = useAuth();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const { data, error, reload } = useApi<OrganizationMember[]>(`${base}/members`);
  const own = base === '/organization';
  const isOwner = !own || account.organization.role === 'Owner';
  const empty = { name: '', email: '', workspace: account.workspace.id, role: 'Developer' as TeamMember['role'], organizationRole: 'Developer' as OrganizationRole, days: 7 };
  const [invite, setInvite] = useState<typeof empty | null>(null);
  const [accessOf, setAccessOf] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ what: 'remove' | 'deactivate'; m: OrganizationMember } | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');

  const nameOf = (id: string) => organization.workspaces.find((w) => w.id === id)?.name ?? 'Unknown';
  /** Only Owners make somebody Admin or Owner, and nobody gives a permission they lack. The API decides again. */
  const assignable = organizationRoles.filter((r) => isOwner || r === 'Developer' || r === 'Viewer' || (r === 'Security Manager' && account.organization.permissions.includes('security')));

  const change = (m: OrganizationMember | null, task: () => Promise<void>) => act(async () => {
    try { await task(); } finally { await Promise.all([reload(), onChanged(), ...(m?.isYou ? [refreshUser()] : [])]); }
  });
  const sentTo = (sent: { emailSent: boolean }, name: string, email: string) => sent.emailSent
    ? toast('success', 'Invitation sent', `${name} will receive an email at ${email}.`)
    : toast('warning', 'Invitation saved, but the email failed', 'Check the email settings, then send it again.');
  const send = () => invite && change(null, async () => {
    sentTo((await api.post<{ emailSent: boolean }>('/organization/invites', invite)).data, invite.name, invite.email);
    setInvite(null);
  });
  const resend = (m: OrganizationMember) => change(null, async () => sentTo((await api.post<{ emailSent: boolean }>(`/organization/invites/${m.id}/resend`)).data, m.name, m.email));
  const setRole = (m: OrganizationMember, role: string) => change(m, async () => {
    await api.patch(`${base}/members/${m.id}`, { role });
    toast('info', 'Organization role updated', `${m.name}: ${role}`);
  });
  const setPermissions = (m: OrganizationMember, list: OrganizationPermission[] | null) => change(m, async () => {
    await api.put(`${base}/members/${m.id}/permissions`, { permissions: list });
    toast('info', 'Permissions updated', m.name);
  });
  const setAccess = (m: OrganizationMember, workspace: string, role: string) => change(m, async () => {
    const path = `/organization/members/${m.id}/workspaces/${workspace}`;
    await (role ? api.put(path, { role }) : api.delete(path));
    toast('info', 'Access updated', `${m.name}: ${role || 'no access'} in ${nameOf(workspace)}`);
  });
  const setActive = (m: OrganizationMember, active: boolean) => change(null, async () => {
    await api.put(`${base}/members/${m.id}/active`, { active });
    toast('info', active ? 'Member activated' : 'Member deactivated', m.name);
  });
  const remove = (m: OrganizationMember) => change(null, async () => {
    await api.delete(`${base}/${isInvite(m) ? 'invites' : 'members'}/${m.id}`);
    toast('info', isInvite(m) ? 'Invitation withdrawn' : 'Member removed', m.name);
  });

  if (!data) return error ? <EmptyState icon={Users} title="Could not load the members" description={error} action={<button className="btn-secondary" onClick={() => void reload()}>Try again</button>} /> : <SkeletonRows />;
  const shown = data.filter((m) => (!status || m.status === status) && `${m.name} ${m.email}`.toLowerCase().includes(search.trim().toLowerCase()));
  const open = data.find((m) => m.id === accessOf && !isInvite(m));
  const custom = open && open.role !== 'Owner' && open.role !== 'Viewer';
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invite?.email ?? '');
  const question = asking && (asking.what === 'deactivate'
    ? { title: 'Deactivate this member?', confirm: 'Deactivate', message: `${asking.m.name} is signed out of ${organization.name} and cannot open anything until somebody activates them again. Their roles, tasks and results are kept. Invitations they sent are withdrawn.` }
    : isInvite(asking.m)
      ? { title: 'Withdraw invitation?', confirm: 'Withdraw', message: `The link sent to ${asking.m.email} will stop working.` }
      : { title: 'Remove from the organization?', confirm: 'Remove', message: `${asking.m.name} immediately loses access to every workspace of ${organization.name}. Their GitHub connections end, and personal repositories they never shared are deleted with their results. To keep everything, deactivate them instead.` });

  return (
    <div>
      <div className="flex items-start justify-between gap-4 flex-wrap px-6 pt-6 pb-4">
        <p className="text-xs text-slate-500 max-w-xl">Owners manage everything, Admins everybody below them. Security Managers set policies and deadlines. Viewers are read-only everywhere. Who opens which workspace is set separately, with the key.</p>
        {own && <button className="btn-primary" onClick={() => setInvite(empty)}><UserPlus className="w-4 h-4" /> Invite</button>}
      </div>
      <div className="flex gap-3 flex-wrap px-6 pb-4">
        <SearchInput value={search} onChange={setSearch} placeholder="Search by name or email" className="flex-1 min-w-[12rem]" />
        <Select label="Status" value={status} onChange={setStatus} className="!w-auto" options={[{ value: '', label: 'All statuses' }, ...Object.entries(statuses).map(([value, s]) => ({ value, label: s.label }))]} />
      </div>
      {!shown.length ? <EmptyState icon={Users} title="Nobody found" description="Change the search or the status." /> : <div className="overflow-x-auto">
        <table className="w-full min-w-[900px]">
          <thead><tr className="border-b border-white/[0.06]"><th className="table-head">Member</th><th className="table-head">Status</th><th className="table-head">Organization Role</th><th className="table-head">Workspaces</th><th className="table-head">Last Active</th><th className="table-head"></th></tr></thead>
          <tbody className="divide-y divide-white/[0.04]">
            {shown.map((m) => (
              <tr key={m.id} className="hover:bg-white/[0.02] transition-colors">
                <td className="table-cell">
                  <span className="block font-medium text-white text-sm">{m.name}{m.isYou && ' (you)'}</span>
                  <span className="block text-xs text-slate-500">{m.email}</span>
                </td>
                <td className="table-cell"><span className={`badge whitespace-nowrap ${statuses[m.status].badge}`}>{statuses[m.status].label}</span></td>
                <td className="table-cell">
                  {isInvite(m) || !m.canManage
                    ? <span className="text-xs text-slate-400">{m.role}</span>
                    : <Select label={`Organization role of ${m.name}`} value={m.role} disabled={busy} onChange={(v) => void setRole(m, v)} options={assignable.map(option)} className="!w-44 !py-1.5 !text-xs" />}
                  {m.customPermissions && <span className="block text-xs text-slate-500 mt-1">Custom permissions</span>}
                </td>
                <td className="table-cell text-xs text-slate-400">{m.workspaces.map((w) => `${nameOf(w.id)} (${w.role})`).join(', ') || 'None'}</td>
                <td className="table-cell text-xs text-slate-400">{m.expiresAt ? `${m.status === 'expired' ? 'Expired' : 'Expires'} ${formatDate(m.expiresAt, account.preferences.timezone)}` : timeAgo(m.lastActiveAt)}</td>
                <td className="table-cell whitespace-nowrap text-right">
                  {own && isInvite(m) && m.canManage && <button className={`${icon} hover:text-white`} aria-label={`Send the invitation of ${m.name} again`} title="Send again" disabled={busy} onClick={() => void resend(m)}><Send className="w-4 h-4" /></button>}
                  {!isInvite(m) && (m.canManage || m.isYou) && <button className={`${icon} hover:text-white`} aria-label={`Access and permissions of ${m.name}`} title="Access and permissions" onClick={() => setAccessOf(m.id)}><KeyRound className="w-4 h-4" /></button>}
                  {m.canManage && !m.isYou && m.status === 'active' && <button className={`${icon} hover:text-yellow-400`} aria-label={`Deactivate ${m.name}`} title="Deactivate" disabled={busy} onClick={() => setAsking({ what: 'deactivate', m })}><UserX className="w-4 h-4" /></button>}
                  {m.canManage && m.status === 'inactive' && <button className={`${icon} hover:text-emerald-400`} aria-label={`Activate ${m.name}`} title="Activate" disabled={busy} onClick={() => void setActive(m, true)}><UserCheck className="w-4 h-4" /></button>}
                  {m.canManage && !m.isYou && (own || !isInvite(m)) && <button className={`${icon} hover:text-red-400`} aria-label={`${isInvite(m) ? 'Withdraw the invitation of' : 'Remove'} ${m.name}`} title={isInvite(m) ? 'Withdraw' : 'Remove'} disabled={busy} onClick={() => setAsking({ what: 'remove', m })}><Trash2 className="w-4 h-4" /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}

      <Modal open={!!open} onClose={() => setAccessOf(null)} title={`Access of ${open?.name ?? ''}`} footer={<button className="btn-secondary" onClick={() => setAccessOf(null)}>Close</button>}>
        {open && <div className="space-y-2">
          <h3 className="text-sm font-semibold text-white">Workspaces</h3>
          {open.status === 'inactive' && <p className="text-xs text-yellow-400">Deactivated: none of this works until they are activated again.</p>}
          {organization.workspaces.map((w) => {
            const current = open.workspaces.find((x) => x.id === w.id)?.role ?? '';
            return (
              <div key={w.id} className="flex items-center justify-between gap-4 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.04]">
                <span className="text-sm text-white break-words min-w-0">{w.name}</span>
                <Select label={`Access to ${w.name}`} disabled={busy || !own || (open.status === 'inactive' && !current)} value={current} onChange={(v) => void setAccess(open, w.id, v)} options={[{ value: '', label: 'No access' }, ...(open.role === 'Viewer' ? roles.filter((r) => r.value === 'Viewer') : roles)]} className="!w-32 !py-1.5 !text-xs" />
              </div>
            );
          })}
          <p className="text-xs text-slate-500 pt-1 pb-3">Changes apply at once. Ending access also ends their GitHub connection there and deletes personal repositories they never shared. Without any workspace, somebody who does not help to run the organization leaves it.</p>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-white">Organization permissions</h3>
            {isOwner && open.customPermissions && <button className="text-xs text-blue-400 hover:text-blue-300" disabled={busy} onClick={() => void setPermissions(open, null)}>Use those of the role</button>}
          </div>
          {permissions.map((p) => (
            <label key={p.id} className="flex items-start gap-3 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.04]">
              <input type="checkbox" className="mt-0.5 accent-blue-600" aria-label={p.label} checked={open.permissions.includes(p.id)} disabled={busy || !isOwner || !custom}
                onChange={(e) => void setPermissions(open, e.target.checked ? [...open.permissions, p.id] : open.permissions.filter((x) => x !== p.id))} />
              <span><span className="block text-sm text-white">{p.label}</span><span className="block text-xs text-slate-500">{p.hint}</span></span>
            </label>
          ))}
          <p className="text-xs text-slate-500 pt-1">{!custom ? `${open.role}s ${open.role === 'Owner' ? 'always have every permission' : 'are read-only and have none'}.` : isOwner ? 'A new organization role replaces these.' : 'Only an Owner can change these.'}</p>
        </div>}
      </Modal>

      <Modal open={!!invite} onClose={() => setInvite(null)} title={`Invite to ${organization.name}`} footer={
        <>
          <button className="btn-secondary" onClick={() => setInvite(null)}>Cancel</button>
          <button className="btn-primary" disabled={busy || !invite?.name.trim() || !emailValid} onClick={() => void send()}><Mail className="w-4 h-4" /> Send Invite</button>
        </>
      }>
        {invite && (
          <div className="space-y-4">
            <Labeled label="Full name"><input aria-label="Full name" maxLength={100} value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} className="input-field" /></Labeled>
            <Labeled label="Work email"><input aria-label="Work email" type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} className="input-field" placeholder="jane@company.com" /></Labeled>
            <div className="grid sm:grid-cols-2 gap-4">
              <Labeled label="Organization role"><Select label="Organization role" value={invite.organizationRole} onChange={(v) => setInvite({ ...invite, organizationRole: v as OrganizationRole, ...(v === 'Viewer' && { role: 'Viewer' }) })} options={assignable.map(option)} /></Labeled>
              <Labeled label="Link works for"><Select label="Link works for" value={String(invite.days)} onChange={(v) => setInvite({ ...invite, days: Number(v) })} options={validity} /></Labeled>
              <Labeled label="Workspace"><Select label="Workspace" value={invite.workspace} onChange={(v) => setInvite({ ...invite, workspace: v })} options={organization.workspaces.map((w) => ({ value: w.id, label: w.name }))} /></Labeled>
              <Labeled label="Role in the workspace"><Select label="Role in the workspace" disabled={invite.organizationRole === 'Viewer'} value={invite.role} onChange={(v) => setInvite({ ...invite, role: v as TeamMember['role'] })} options={roles} /></Labeled>
            </div>
            <p className="text-xs text-slate-500">New people choose a password. People who already use RepoKavach join with their existing account.</p>
          </div>
        )}
      </Modal>

      <ConfirmDialog open={!!asking} onClose={() => setAsking(null)} title={question?.title ?? ''} confirmLabel={question?.confirm} message={question?.message ?? ''}
        onConfirm={() => { if (asking) void (asking.what === 'deactivate' ? setActive(asking.m, false) : remove(asking.m)); setAsking(null); }} />
    </div>
  );
}
