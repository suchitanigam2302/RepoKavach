import { CalendarClock } from 'lucide-react';
import { Select } from '@/components/common/controls';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { RepoDetails } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useAction } from '@/lib/useAction';

/** Scans the default branch by itself, because new vulnerabilities are published for code that nobody changes. */
export function ScheduledScans({ repo, reload }: { repo: RepoDetails; reload: () => Promise<void> }) {
  const { timezone } = useAccount().preferences;
  const canEdit = useCanEdit();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const { schedule } = repo;
  const change = (every: string) => act(async () => {
    await api.put(`/repositories/${repo.id}/schedule`, { every });
    toast('success', every === 'off' ? 'Scheduled scans are off' : `Scans ${every} from now on`, every === 'off' ? undefined : 'You are told only when something serious is new, or when a scan cannot finish.');
    await reload();
  });
  return (
    <div className="glass-panel p-5 mb-6 flex flex-wrap items-center gap-4">
      <div className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${schedule ? 'bg-blue-500/10 border-blue-500/25 text-blue-400' : 'bg-surface-800 border-white/[0.06] text-slate-500'}`}>
        <CalendarClock className="w-5 h-5" />
      </div>
      <div className="flex-1 min-w-[220px]">
        <h3 className="text-sm font-semibold text-white">Scheduled scans</h3>
        <p className="text-xs text-slate-500 mt-0.5">{schedule ? `The branch ${repo.branch} is scanned ${schedule.every}. Next: ${formatDate(schedule.nextAt, timezone)}.` : 'Off. New vulnerabilities are published every day, also for code that does not change.'}</p>
      </div>
      <Select label="Scheduled scans" className="w-40" disabled={!canEdit || busy} value={schedule?.every ?? 'off'} onChange={change} options={[{ value: 'off', label: 'Off' }, { value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }]} />
    </div>
  );
}
