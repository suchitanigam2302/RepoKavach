import { useState } from 'react';
import { Plus, ShieldCheck, Pencil, Trash2, Gauge, DoorOpen, ClipboardCheck } from 'lucide-react';
import { PageHeader, Modal, ConfirmDialog, EmptyState } from '@/components/common/ui';
import { Select, Toggle } from '@/components/common/controls';
import { useData } from '@/context/DataContext';
import { useToast } from '@/context/ToastContext';
import type { Policy } from '@/data/types';

const categoryMeta: Record<Policy['category'], { label: string; icon: typeof Gauge; color: string }> = {
  threshold: { label: 'Severity Threshold', icon: Gauge, color: 'text-red-400 bg-red-500/10 border-red-500/20' },
  gate: { label: 'Pipeline Gate', icon: DoorOpen, color: 'text-blue-400 bg-blue-500/10 border-blue-500/20' },
  compliance: { label: 'Compliance', icon: ClipboardCheck, color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' },
};

const emptyForm = { name: '', description: '', category: 'threshold' as Policy['category'], maxCritical: '0' };

export default function Policies() {
  const { policies, togglePolicy, addPolicy, updatePolicy, removePolicySafe } = usePoliciesApi();
  const { toast } = useToast();
  const [editing, setEditing] = useState<Policy | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [pendingDelete, setPendingDelete] = useState<Policy | null>(null);

  const openEdit = (p: Policy) => {
    setEditing(p);
    setForm({ name: p.name, description: p.description, category: p.category, maxCritical: String(p.config.maxCritical ?? 0) });
  };

  const save = () => {
    if (!form.name.trim()) return;
    if (editing) {
      updatePolicy(editing.id, { name: form.name, description: form.description, category: form.category });
      toast('success', 'Policy updated', form.name);
    } else {
      addPolicy({
        name: form.name,
        description: form.description,
        category: form.category,
        enabled: true,
        config: form.category === 'threshold' ? { maxCritical: Number(form.maxCritical) } : { enabled: 'yes' },
      });
      toast('success', 'Policy created', form.name);
    }
    setEditing(null);
    setAddOpen(false);
    setForm(emptyForm);
  };

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Policies']}
        title="Security Policies"
        subtitle="Define the rules that decide whether a scan or deployment is allowed to pass."
        actions={
          <button className="btn-primary" onClick={() => { setAddOpen(true); setForm(emptyForm); }}>
            <Plus className="w-4 h-4" /> Add Policy
          </button>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {policies.map((p) => {
          const cm = categoryMeta[p.category];
          const Icon = cm.icon;
          return (
            <div key={p.id} className={`glass-panel glass-hover p-5 flex flex-col ${p.enabled ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${cm.color}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <Toggle checked={p.enabled} onChange={() => togglePolicy(p.id)} />
              </div>
              <h3 className="text-sm font-semibold text-white">{p.name}</h3>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed flex-1">{p.description}</p>

              <div className="flex items-center gap-2 mt-4 flex-wrap">
                <span className="badge bg-white/[0.04] border-white/[0.08] text-slate-400">{cm.label}</span>
                {Object.entries(p.config).map(([k, v]) => (
                  <span key={k} className="badge bg-blue-500/10 border-blue-500/20 text-blue-300">
                    {k.replace(/([A-Z])/g, ' $1').trim()}: {String(v)}
                  </span>
                ))}
              </div>

              <div className="flex items-center justify-end gap-1 mt-4 pt-3 border-t border-white/[0.05]">
                <button onClick={() => openEdit(p)} className="p-2 rounded-lg text-slate-500 hover:text-blue-400 hover:bg-blue-500/10 transition-colors" aria-label="Edit policy">
                  <Pencil className="w-4 h-4" />
                </button>
                <button onClick={() => setPendingDelete(p)} className="p-2 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors" aria-label="Delete policy">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {policies.length === 0 && (
        <div className="glass-panel">
          <EmptyState icon={ShieldCheck} title="No policies configured" description="Create your first policy to start enforcing security gates." />
        </div>
      )}

      <Modal
        open={addOpen || !!editing}
        onClose={() => { setAddOpen(false); setEditing(null); }}
        title={editing ? 'Edit Policy' : 'Add Policy'}
        footer={
          <>
            <button className="btn-secondary" onClick={() => { setAddOpen(false); setEditing(null); }}>Cancel</button>
            <button className="btn-primary" onClick={save} disabled={!form.name.trim() || !form.description.trim()}>Save Policy</button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Policy name</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input-field" placeholder="e.g. Zero Critical Policy" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Description</label>
            <textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="input-field min-h-[72px] resize-none"
              placeholder="What does this policy enforce?"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Category</label>
            <Select
              value={form.category}
              onChange={(v) => setForm({ ...form, category: v as Policy['category'] })}
              options={[
                { value: 'threshold', label: 'Severity Threshold' },
                { value: 'gate', label: 'Pipeline Gate' },
                { value: 'compliance', label: 'Compliance' },
              ]}
            />
          </div>
          {form.category === 'threshold' && (
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">Maximum allowed critical findings</label>
              <input
                type="number"
                min={0}
                value={form.maxCritical}
                onChange={(e) => setForm({ ...form, maxCritical: e.target.value })}
                className="input-field"
              />
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            removePolicySafe(pendingDelete.id);
            toast('info', 'Policy deleted', pendingDelete.name);
          }
          setPendingDelete(null);
        }}
        title="Delete policy?"
        message={`${pendingDelete?.name ?? ''} will be permanently removed. Scans will no longer be gated by this rule.`}
        confirmLabel="Delete"
      />
    </div>
  );
}

// thin wrapper so the page only pulls what it needs
function usePoliciesApi() {
  const { policies, togglePolicy, updatePolicy, addPolicy, removePolicy } = useData();
  return { policies, togglePolicy, updatePolicy, addPolicy, removePolicySafe: removePolicy };
}
