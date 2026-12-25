import { useState } from 'react';
import { Plus, ShieldCheck, Pencil, Trash2, Gauge, DoorOpen, ClipboardCheck } from 'lucide-react';
import { PageHeader, Modal, ConfirmDialog, EmptyState } from '@/components/common/ui';
import { Select, Toggle } from '@/components/common/controls';
import { Loadable } from '@/components/common/data';
import { useManagesSecurity } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { Policy, PolicyConfig } from '@/data/types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

const categoryMeta: Record<Policy['category'], { label: string; icon: typeof Gauge; color: string }> = {
  threshold: { label: 'Severity Threshold', icon: Gauge, color: 'text-red-400 bg-red-500/10 border-red-500/20' },
  gate: { label: 'Gate', icon: DoorOpen, color: 'text-blue-400 bg-blue-500/10 border-blue-500/20' },
  compliance: { label: 'Compliance', icon: ClipboardCheck, color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' },
};

const emptyForm = { name: '', description: '', category: 'threshold' as Policy['category'], maxCritical: '0', maxHigh: '', maxAgeDays: '90', failOnSecrets: true, failOnExploited: false };

const rules = (c: PolicyConfig) => [
  c.maxCritical !== undefined && `Max critical: ${c.maxCritical}`,
  c.maxHigh !== undefined && `Max high: ${c.maxHigh}`,
  c.failOnSecrets && 'No secrets allowed',
  c.failOnExploited && 'No exploited vulnerabilities',
  c.maxAgeDays !== undefined && `Warn after ${c.maxAgeDays} days`,
].filter((v): v is string => Boolean(v));

export default function Policies() {
  const state = useApi<Policy[]>('/policies');
  const mayManage = useManagesSecurity();
  const { busy, act } = useAction();
  const { toast } = useToast();
  const [editing, setEditing] = useState<Policy | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [pendingDelete, setPendingDelete] = useState<Policy | null>(null);

  const text = (v: number | undefined, fallback = '') => (v === undefined ? fallback : String(v));
  const openEdit = (p: Policy) => {
    setEditing(p);
    setForm({ name: p.name, description: p.description, category: p.category, maxCritical: text(p.config.maxCritical), maxHigh: text(p.config.maxHigh), maxAgeDays: text(p.config.maxAgeDays, '90'), failOnSecrets: Boolean(p.config.failOnSecrets), failOnExploited: Boolean(p.config.failOnExploited) });
  };

  const config = (): PolicyConfig =>
    form.category === 'gate' ? { ...(form.failOnSecrets && { failOnSecrets: true }), ...(form.failOnExploited && { failOnExploited: true }) }
      : form.category === 'compliance' ? { maxAgeDays: Number(form.maxAgeDays) }
        : { ...(form.maxCritical !== '' && { maxCritical: Number(form.maxCritical) }), ...(form.maxHigh !== '' && { maxHigh: Number(form.maxHigh) }) };
  const complete = form.name.trim() && form.description.trim() && (form.category !== 'threshold' || form.maxCritical !== '' || form.maxHigh !== '') && (form.category !== 'gate' || form.failOnSecrets || form.failOnExploited) && (form.category !== 'compliance' || Number(form.maxAgeDays) > 0);

  const save = () => act(async () => {
    const body = { name: form.name, description: form.description, category: form.category, config: config() };
    if (editing) await api.put(`/policies/${editing.id}`, body);
    else await api.post('/policies', body);
    toast('success', editing ? 'Policy updated' : 'Policy created', 'It applies from the next scan.');
    setEditing(null);
    setAddOpen(false);
    setForm(emptyForm);
    await state.reload();
  });

  const toggle = (p: Policy) => act(async () => { await api.patch(`/policies/${p.id}/enabled`, { enabled: !p.enabled }); await state.reload(); });
  const remove = (p: Policy) => act(async () => { await api.delete(`/policies/${p.id}`); toast('info', 'Policy deleted', p.name); await state.reload(); });

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Policies']}
        title="Security Policies"
        subtitle="Define the rules that decide whether a scan passes, warns or fails."
        actions={mayManage &&
          <button className="btn-primary" onClick={() => { setAddOpen(true); setForm(emptyForm); }}>
            <Plus className="w-4 h-4" /> Add Policy
          </button>
        }
      />

      <Loadable state={state}>{(policies) => <>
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
                <Toggle label={`${p.name} enabled`} checked={p.enabled} disabled={!mayManage || busy} onChange={() => toggle(p)} />
              </div>
              <h3 className="text-sm font-semibold text-white">{p.name}</h3>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed flex-1">{p.description}</p>

              <div className="flex items-center gap-2 mt-4 flex-wrap">
                <span className="badge bg-white/[0.04] border-white/[0.08] text-slate-400">{cm.label}</span>
                {rules(p.config).map((rule) => (
                  <span key={rule} className="badge bg-blue-500/10 border-blue-500/20 text-blue-300">{rule}</span>
                ))}
              </div>

              {mayManage && <div className="flex items-center justify-end gap-1 mt-4 pt-3 border-t border-white/[0.05]">
                <button onClick={() => openEdit(p)} className="p-2 rounded-lg text-slate-500 hover:text-blue-400 hover:bg-blue-500/10 transition-colors" aria-label="Edit policy">
                  <Pencil className="w-4 h-4" />
                </button>
                <button onClick={() => setPendingDelete(p)} className="p-2 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors" aria-label="Delete policy">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>}
            </div>
          );
        })}
      </div>

      {policies.length === 0 && (
        <div className="glass-panel">
          <EmptyState icon={ShieldCheck} title="No policies configured" description="Without policies, every completed scan passes." />
        </div>
      )}
      </>}</Loadable>

      <Modal
        open={addOpen || !!editing}
        onClose={() => { setAddOpen(false); setEditing(null); }}
        title={editing ? 'Edit Policy' : 'Add Policy'}
        footer={
          <>
            <button className="btn-secondary" onClick={() => { setAddOpen(false); setEditing(null); }}>Cancel</button>
            <button className="btn-primary" onClick={save} disabled={!complete || busy}>Save Policy</button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Policy name</label>
            <input aria-label="Policy name" maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input-field" placeholder="e.g. Zero Critical Policy" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Description</label>
            <textarea
              aria-label="Description"
              maxLength={500}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="input-field min-h-[72px] resize-none"
              placeholder="What does this policy enforce?"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Category</label>
            <Select
              label="Category"
              value={form.category}
              onChange={(v) => setForm({ ...form, category: v as Policy['category'] })}
              options={[
                { value: 'threshold', label: 'Severity Threshold' },
                { value: 'gate', label: 'Gate: fail on certain findings' },
                { value: 'compliance', label: 'Compliance: warn on old advisories' },
              ]}
            />
          </div>
          {form.category === 'threshold' && (
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">Maximum allowed critical findings</label>
              <input
                type="number"
                min={0}
                aria-label="Maximum allowed critical findings"
                value={form.maxCritical}
                onChange={(e) => setForm({ ...form, maxCritical: e.target.value })}
                className="input-field"
              />
              <label className="block text-xs font-medium text-slate-400 mt-4 mb-1.5">Maximum allowed high findings</label>
              <input type="number" min={0} aria-label="Maximum allowed high findings" value={form.maxHigh} onChange={(e) => setForm({ ...form, maxHigh: e.target.value })} className="input-field" />
              <p className="text-xs text-slate-500 mt-1.5">Leave a field empty to set no limit.</p>
            </div>
          )}
          {form.category === 'gate' && ([['failOnSecrets', 'Fail on any secret in the code'], ['failOnExploited', 'Fail on any vulnerability that is known to be exploited (CISA list)']] as const).map(([key, label]) => (
            <label key={key} className="flex items-center gap-3 text-sm text-slate-300">
              <Toggle label={label} checked={form[key]} onChange={(on) => setForm({ ...form, [key]: on })} /> {label}
            </label>
          ))}
          {form.category === 'compliance' && (
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">Warn when an advisory has been public for more than (days)</label>
              <input type="number" min={1} aria-label="Days an advisory may be public" value={form.maxAgeDays} onChange={(e) => setForm({ ...form, maxAgeDays: e.target.value })} className="input-field" />
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void remove(pendingDelete);
          setPendingDelete(null);
        }}
        title="Delete policy?"
        message={`${pendingDelete?.name ?? ''} will be permanently removed. Scans will no longer be gated by this rule.`}
        confirmLabel="Delete"
      />
    </div>
  );
}
