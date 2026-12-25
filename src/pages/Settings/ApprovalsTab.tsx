import { useState } from 'react';
import { AlarmClock } from 'lucide-react';
import { Toggle } from '@/components/common/controls';
import { Loadable } from '@/components/common/data';
import { useManagesSecurity } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { ApprovalSettings } from '@/data/types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';
import { Labeled, SaveRow, SectionHeader } from './parts';

export function ApprovalsTab() {
  const state = useApi<ApprovalSettings>('/approvals/settings');
  return <Loadable state={state}>{(settings) => <Form initial={settings} />}</Loadable>;
}

const fields = [
  ['criticalHours', 'Critical fixes'], ['highHours', 'High fixes'], ['otherHours', 'Medium and low fixes'], ['pipelineHours', 'Pipeline approvals'],
] as const;

function Form({ initial }: { initial: ApprovalSettings }) {
  const mayManage = useManagesSecurity();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [form, setForm] = useState(initial);
  const hours = Object.values(form).filter((v) => typeof v === 'number');
  const valid = hours.every((v) => Number.isInteger(v) && v >= 1 && v <= 720);
  const field = (key: Exclude<keyof ApprovalSettings, 'escalate'>, label: string, disabled = false) => (
    <Labeled key={key} label={`${label} (hours)`}>
      <input type="number" min={1} max={720} aria-label={label} disabled={!mayManage || disabled} value={form[key] || ''} onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })} className="input-field disabled:opacity-60" />
    </Labeled>
  );
  const save = () => act(async () => {
    setForm((await api.put<ApprovalSettings>('/approvals/settings', form)).data);
    toast('success', 'Approval settings saved', 'New deadlines apply to new requests. Reminders and escalation change at once.');
  });

  return (
    <div className="p-6 space-y-5">
      <SectionHeader icon={AlarmClock} title="Approval deadlines" desc="How long approvers have to decide. These settings apply to the whole workspace." />
      <div className="grid sm:grid-cols-2 gap-4">{fields.map(([key, label]) => field(key, label))}</div>
      <div className="grid sm:grid-cols-2 gap-4">{field('reminderHours', 'Time between reminders')}</div>
      <div className="flex items-center gap-4 px-4 py-3.5 rounded-lg bg-white/[0.02] border border-white/[0.04]">
        <div className="flex-1">
          <p className="text-sm font-medium text-white">Escalate overdue approvals</p>
          <p className="text-xs text-slate-500">Fixes go to the next manager in the reporting line, then to the other admins. Pipelines go to the most senior admins.</p>
        </div>
        <Toggle label="Escalate overdue approvals" disabled={!mayManage} checked={form.escalate} onChange={(escalate) => setForm({ ...form, escalate })} />
      </div>
      <div className="grid sm:grid-cols-2 gap-4">{field('escalationHours', 'Time at each level before the next', !form.escalate)}</div>
      {!valid && <p role="alert" className="text-xs text-red-400">Enter whole hours from 1 to 720.</p>}
      {mayManage ? <SaveRow onSave={save} disabled={busy || !valid} /> : <p className="text-xs text-slate-500">Only admins can change these settings.</p>}
    </div>
  );
}
