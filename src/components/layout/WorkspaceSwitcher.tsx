import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Check, ChevronsUpDown, Plus, Settings2 } from 'lucide-react';
import { mayOpen } from './nav';
import { Modal } from '@/components/common/ui';
import { useAccount, useAuth, type Account } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { Labeled } from '@/pages/Settings/parts';

/** Shows where the user is working, and moves them to another workspace or organization. */
export function WorkspaceSwitcher({ collapsed, onNavigate }: { collapsed: boolean; onNavigate: () => void }) {
  const user = useAccount();
  const { openWorkspace, setUser } = useAuth();
  const { busy, act } = useAction();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', workspace: '' });
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onClick); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const organizations = [...new Map(user.workspaces.map((w) => [w.organization.id, w.organization])).values()];
  const create = () => act(async () => setUser((await api.post<Account>('/organization', form)).data));

  return (
    <div ref={box} className="relative px-2.5 pt-3">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`Workspace ${user.workspace.name} of ${user.organization.name}. Switch`}
        title={collapsed ? `${user.organization.name} · ${user.workspace.name}` : undefined}
        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg border border-white/[0.06] bg-white/[0.02] hover:border-white/[0.12] transition-colors text-left ${collapsed ? 'lg:justify-center' : ''}`}
      >
        <Building2 className="w-4 h-4 text-blue-400 shrink-0" />
        <span className={`min-w-0 flex-1 ${collapsed ? 'lg:hidden' : ''}`}>
          <span className="block text-xs font-semibold text-white truncate">{user.workspace.name}</span>
          <span className="block text-[10px] text-slate-500 truncate">{user.organization.name}</span>
        </span>
        <ChevronsUpDown className={`w-3.5 h-3.5 text-slate-500 shrink-0 ${collapsed ? 'lg:hidden' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-2.5 top-full mt-1.5 z-10 w-56 glass-panel bg-surface-850 p-1.5 shadow-glass">
          <div className="max-h-72 overflow-y-auto">
            {organizations.map((o) => (
              <div key={o.id} className="mb-1">
                <p className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">{o.name}</p>
                {user.workspaces.filter((w) => w.organization.id === o.id).map((w) => {
                  const current = w.id === user.workspace.id;
                  return (
                    <button
                      key={w.id}
                      disabled={busy}
                      aria-current={current || undefined}
                      onClick={() => (current ? setOpen(false) : void act(() => openWorkspace(w.id)))}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm text-slate-300 hover:bg-white/[0.05] hover:text-white transition-colors text-left disabled:opacity-50"
                    >
                      <span className="flex-1 truncate">{w.name}</span>
                      <span className="text-[10px] text-slate-500">{w.role}</span>
                      {current && <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="border-t border-white/[0.06] pt-1.5">
            {mayOpen.organization(user) && <Link to="/organization/workspaces" onClick={() => { setOpen(false); onNavigate(); }} className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm text-slate-300 hover:bg-white/[0.05] hover:text-white transition-colors">
              <Settings2 className="w-4 h-4 text-slate-500" /> Manage workspaces
            </Link>}
            <button onClick={() => { setOpen(false); setCreating(true); }} className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm text-slate-300 hover:bg-white/[0.05] hover:text-white transition-colors">
              <Plus className="w-4 h-4 text-slate-500" /> New organization
            </button>
          </div>
        </div>
      )}

      <Modal open={creating} onClose={() => setCreating(false)} title="New organization" footer={
        <>
          <button className="btn-secondary" onClick={() => setCreating(false)}>Cancel</button>
          <button className="btn-primary" disabled={busy || !form.name.trim() || !form.workspace.trim()} onClick={() => void create()}>Create organization</button>
        </>
      }>
        <div className="space-y-4">
          <p className="text-sm text-slate-400">For another company. You will be its Owner. Nobody from {user.organization.name} can see it, unless you invite them.</p>
          <Labeled label="Organization name"><input aria-label="Organization name" autoFocus maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input-field" /></Labeled>
          <Labeled label="First workspace"><input aria-label="First workspace" maxLength={100} value={form.workspace} onChange={(e) => setForm({ ...form, workspace: e.target.value })} className="input-field" /></Labeled>
        </div>
      </Modal>
    </div>
  );
}
