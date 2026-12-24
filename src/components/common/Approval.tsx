import { AlarmClock, ArrowUpCircle } from 'lucide-react';
import { useAccount } from '@/context/AuthContext';
import type { ApprovalDeadline, ApprovalReminder } from '@/data/types';
import { formatDate } from '@/lib/format';

export function DeadlineBadges({ deadline }: { deadline: ApprovalDeadline | null | undefined }) {
  return (
    <>
      {deadline?.overdue && <span className="badge whitespace-nowrap bg-red-500/10 border-red-500/30 text-red-400"><AlarmClock className="w-3 h-3" /> Overdue</span>}
      {deadline?.escalated && <span className="badge whitespace-nowrap bg-orange-500/10 border-orange-500/30 text-orange-400"><ArrowUpCircle className="w-3 h-3" /> Escalated</span>}
    </>
  );
}

export function DeadlineText({ deadline }: { deadline: ApprovalDeadline }) {
  const { timezone } = useAccount().preferences;
  return <p className={`text-xs ${deadline.overdue ? 'text-red-400' : 'text-slate-400'}`}>{deadline.overdue ? 'Approval was due' : 'Approval due'} {formatDate(deadline.dueAt, timezone)}</p>;
}

const text = { reminder: 'Reminder sent to', overdue: 'Overdue notice sent to', escalated: 'Escalated to' } as const;

export function ReminderHistory({ reminders }: { reminders: ApprovalReminder[] }) {
  const { timezone } = useAccount().preferences;
  if (!reminders.length) return null;
  return (
    <div>
      <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Reminder history</h4>
      <ul className="space-y-2 text-xs max-h-48 overflow-auto">
        {reminders.map((r, i) => (
          <li key={reminders.length - i} className="text-slate-400 break-words">
            <span className="text-slate-500">{formatDate(r.at, timezone)}</span> · {text[r.kind]} <span className="font-medium text-slate-200">{r.recipients.join(', ')}</span>{r.kind === 'escalated' && ` (${r.level})`}
          </li>
        ))}
      </ul>
    </div>
  );
}
