import { useState } from 'react';
import { Select } from '@/components/common/controls';
import { ConfirmDialog } from '@/components/common/ui';
import { useToast } from '@/context/ToastContext';
import { planNames, type PlanId } from '@/data/types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';

/** Lets a platform admin choose the plan of an organization. */
export function PlanSelect({ base, name, plan, onChanged }: { base: string; name: string; plan: PlanId; onChanged: () => Promise<void> }) {
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [next, setNext] = useState<PlanId | null>(null);
  const save = (chosen: PlanId) => act(async () => { await api.put(`${base}/plan`, { plan: chosen }); toast('success', 'Plan changed', `${name}: ${planNames[chosen]}`); await onChanged(); });
  return (
    <>
      <div className="flex items-center gap-3"><span className="text-xs text-slate-400">Plan</span><Select label="Plan" className="w-40" disabled={busy} value={plan} onChange={(v) => setNext(v as PlanId)} options={Object.entries(planNames).map(([value, label]) => ({ value, label }))} /></div>
      <ConfirmDialog open={next !== null} onClose={() => setNext(null)} onConfirm={() => { if (next) void save(next); setNext(null); }} danger={false} confirmLabel="Change plan"
        title={`Change the plan of ${name}?`} message={`It becomes ${next ? planNames[next] : ''}. Nothing is deleted. Limits apply to new members, repositories and scans at once, and the change appears in the activity log of the organization.`} />
    </>
  );
}
