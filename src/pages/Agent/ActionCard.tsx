import { Link } from 'react-router-dom';
import { ArrowRight, Check, ShieldQuestion, Wrench, X } from 'lucide-react';
import { StatusBadge } from '@/components/common/ui';
import { agentStatusMeta } from '@/data/status';
import type { AgentAction } from '@/data/types';

/** One tool the agent used. The text comes from the server, not from the model. */
export function ActionCard({ action, disabled, onDecide }: { action: AgentAction; disabled: boolean; onDecide: (approve: boolean) => void }) {
  const awaiting = action.status === 'awaiting';
  const Icon = awaiting ? ShieldQuestion : Wrench;
  return (
    <div role={awaiting ? 'group' : undefined} aria-label={awaiting ? 'Authorization needed' : undefined}
      className={`max-w-[85%] rounded-lg border px-4 py-3 ${awaiting ? 'bg-yellow-500/[0.06] border-yellow-500/40' : 'bg-white/[0.02] border-white/[0.06]'}`}>
      <div className="flex flex-wrap items-center gap-2.5">
        <Icon className={`w-4 h-4 shrink-0 ${awaiting ? 'text-yellow-400' : 'text-slate-500'}`} />
        <span className="text-xs font-medium text-slate-200">{action.label}</span>
        <StatusBadge meta={agentStatusMeta[action.status]} />
        {action.link && action.status === 'done' && <Link to={action.link} className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300">Open <ArrowRight className="w-3 h-3" /></Link>}
      </div>
      {action.summary && <p className="text-sm text-slate-300 mt-2 whitespace-pre-line break-words">{action.summary}</p>}
      {action.error && action.status === 'failed' && <p className="text-xs text-red-400 mt-2 break-words">{action.error}</p>}
      {awaiting && (
        <div className="flex gap-3 mt-3">
          <button className="btn-primary !py-2 text-xs" disabled={disabled} onClick={() => onDecide(true)}><Check className="w-3.5 h-3.5" /> Authorize</button>
          <button className="btn-secondary !py-2 text-xs" disabled={disabled} onClick={() => onDecide(false)}><X className="w-3.5 h-3.5" /> Decline</button>
        </div>
      )}
    </div>
  );
}
