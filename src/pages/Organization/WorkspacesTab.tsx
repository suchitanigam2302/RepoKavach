import { useState } from 'react';
import { ArrowRight, Boxes, Pencil, Plus, Trash2 } from 'lucide-react';
import { ConfirmDialog, Modal } from '@/components/common/ui';
import { useAccount, useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { OrganizationInfo } from '@/data/types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { Labeled } from '@/pages/Settings/parts';

type Workspace = OrganizationInfo['workspaces'][number];
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

export function WorkspacesTab({ organization, onChanged }: { organization: OrganizationInfo; onChanged: () => Promise<void> }) {
  const user = useAccount();
  const { openWorkspace, refreshUser } = useAuth();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const canManage = organization.permissions.includes('workspaces');
  const [editing, setEditing] = useState<{ id: string | null; name: string } | null>(null); // no id: a new one
  const [deleting, setDeleting] = useState<Workspace | null>(null);

  const change = (task: () => Promise<unknown>, title: string, message: string) => act(async () => {
    await task();
    toast('success', title, message);
    setEditing(null);
    await Promise.all([onChanged(), refreshUser()]);
  });
  const save = () => editing && (editing.id
    ? change(() => api.patch(`/organization/workspaces/${editing.id}`, { name: editing.name }), 'Workspace renamed', editing.name)
    : change(() => api.post('/organization/workspaces', { name: editing.name }), 'Workspace created', `You are the admin of ${editing.name}.`));

  return (
    <div className="p-6 space-y-3">
      <div className="flex items-start justify-between gap-4 flex-wrap mb-2">
        <p className="text-xs text-slate-500 max-w-xl">Each workspace has its own members, repositories, scans, policies and settings. Nobody sees another workspace without access to it, not even the people who run the organization.</p>
        {canManage && <button className="btn-primary" onClick={() => setEditing({ id: null, name: '' })}><Plus className="w-4 h-4" /> New Workspace</button>}
      </div>
      {organization.workspaces.map((w) => (
        <div key={w.id} className="flex items-center gap-4 px-4 py-3.5 rounded-lg bg-white/[0.02] border border-white/[0.04] flex-wrap">
          <Boxes className="w-4 h-4 text-blue-400 shrink-0" />
          <div className="flex-1 min-w-[10rem]">
            <p className="text-sm font-medium text-white break-words">{w.name}</p>
            <p className="text-xs text-slate-500">{many(w.members, 'member', 'members')} · {many(w.repositories, 'shared repository', 'shared repositories')} · {w.role ? `You are ${w.role}` : 'You have no access'}</p>
          </div>
          {w.id === user.workspace.id
            ? <span className="badge bg-blue-500/10 border-blue-500/30 text-blue-300">Current</span>
            : w.role && <button className="btn-secondary !py-1.5 !text-xs" disabled={busy} onClick={() => void act(() => openWorkspace(w.id))}>Open <ArrowRight className="w-3.5 h-3.5" /></button>}
          {canManage && <button className="p-1.5 rounded text-slate-500 hover:text-white transition-colors" aria-label={`Rename ${w.name}`} onClick={() => setEditing({ id: w.id, name: w.name })}><Pencil className="w-4 h-4" /></button>}
          {organization.role === 'Owner' && w.id !== user.workspace.id && <button className="p-1.5 rounded text-slate-500 hover:text-red-400 transition-colors" aria-label={`Delete ${w.name}`} onClick={() => setDeleting(w)}><Trash2 className="w-4 h-4" /></button>}
        </div>
      ))}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Rename workspace' : 'New workspace'} footer={
        <>
          <button className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
          <button className="btn-primary" disabled={busy || !editing?.name.trim()} onClick={() => void save()}>{editing?.id ? 'Rename' : 'Create workspace'}</button>
        </>
      }>
        <Labeled label="Workspace name"><input aria-label="Workspace name" autoFocus maxLength={100} value={editing?.name ?? ''} onChange={(e) => setEditing((v) => v && { ...v, name: e.target.value })} className="input-field" /></Labeled>
      </Modal>
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} title="Delete workspace?" confirmLabel="Delete"
        message={`${deleting?.name ?? ''} can only be deleted while it has no repositories and no other members. Its settings, policies and reports are deleted too.`}
        onConfirm={() => { if (deleting) void change(() => api.delete(`/organization/workspaces/${deleting.id}`), 'Workspace deleted', deleting.name); setDeleting(null); }} />
    </div>
  );
}
