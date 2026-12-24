import { useState } from 'react';
import { UserCheck, UserPlus } from 'lucide-react';
import { Select } from '@/components/common/controls';
import { useCanEdit } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { Finding, TeamMember } from '@/data/types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

/** Who fixes a finding, how and by when. */
export function TaskPanel({ finding, onChanged }: { finding: Finding; onChanged: () => void | Promise<void> }) {
  const canEdit = useCanEdit();
  const [editing, setEditing] = useState(false);
  const { task, status } = finding.remediation;
  const editable = canEdit && finding.status !== 'ignored' && status !== 'approved' && status !== 'resolved';
  const late = task?.dueOn && editable && task.dueOn < new Date().toISOString().slice(0, 10);
  if (!task && !editable) return null;
  return (
    <section className="rounded-lg bg-white/[0.02] border border-white/[0.06] p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-2"><UserCheck className="w-3.5 h-3.5" /> Remediation task</h4>
        {editable && !editing && <button className="btn-secondary !py-1.5 text-xs ml-auto" onClick={() => setEditing(true)}><UserPlus className="w-3.5 h-3.5" /> {task ? 'Change' : 'Assign'}</button>}
      </div>
      {editing ? <Form finding={finding} onDone={async (changed) => { setEditing(false); if (changed) await onChanged(); }} /> : task ? (
        <div className="text-sm text-slate-300 space-y-1">
          <p>Assigned to <span className="font-medium text-white">{task.assignee}</span> by {task.assignedBy}{task.dueOn && <span className={late ? 'text-red-400' : ''}> · due {task.dueOn}</span>}</p>
          {task.note && <p className="whitespace-pre-line break-words text-slate-400">{task.note}</p>}
        </div>
      ) : <p className="text-xs text-slate-500">Nobody is assigned.</p>}
    </section>
  );
}

function Form({ finding, onDone }: { finding: Finding; onDone: (changed: boolean) => Promise<void> }) {
  const team = useApi<TeamMember[]>('/team').data?.filter((m) => m.status === 'active' && m.role !== 'Viewer') ?? [];
  const { task } = finding.remediation;
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState(task?.note ?? '');
  const [dueOn, setDueOn] = useState(task?.dueOn ?? '');
  const member = picked || (team.find((m) => m.name === task?.assignee) ?? team[0])?.id || '';
  const save = (to: string | null) => act(async () => {
    await api.put(`/findings/${finding.id}/task`, { member: to, note, dueOn: (to && dueOn) || null });
    toast('success', to ? 'Task saved' : 'Assignment removed', finding.title);
    await onDone(true);
  });
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(member); }}>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block text-xs font-medium text-slate-400">Assign to
          <Select value={member} onChange={setPicked} options={team.map((m) => ({ value: m.id, label: m.isYou ? `${m.name} (you)` : m.name }))} className="mt-1.5" />
        </label>
        <label className="block text-xs font-medium text-slate-400">Due date (optional)
          <input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} className="input-field mt-1.5" />
        </label>
      </div>
      <label className="block text-xs font-medium text-slate-400">Instructions (optional)
        <textarea maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} className="input-field min-h-[64px] resize-none mt-1.5" />
      </label>
      <div className="flex flex-wrap gap-3">
        <button className="btn-primary !py-2 text-xs" disabled={busy || !member}>Save Task</button>
        {task && <button type="button" className="btn-secondary !py-2 text-xs" disabled={busy} onClick={() => save(null)}>Remove Assignment</button>}
        <button type="button" className="btn-secondary !py-2 text-xs" onClick={() => void onDone(false)}>Cancel</button>
      </div>
    </form>
  );
}
