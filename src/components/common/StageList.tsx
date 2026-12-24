import { CheckCircle2, MinusCircle, XCircle } from 'lucide-react';
import { stageLabels } from '@/data/stages';
import type { ScanStage } from '@/data/types';
import { duration } from '@/lib/format';
import { Spinner } from './ui';

const icons = {
  success: <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />,
  failed: <XCircle className="w-4 h-4 text-red-400 shrink-0" />,
  running: <Spinner className="w-4 h-4 text-blue-400 shrink-0" />,
  skipped: <MinusCircle className="w-4 h-4 text-slate-600 shrink-0" />,
  pending: <span className="w-4 h-4 rounded-full border border-slate-600 shrink-0" />,
};

export function StageList({ stages }: { stages: ScanStage[] }) {
  return (
    <div className="space-y-1">
      {stages.map((s) => (
        <div key={s.key} className="flex items-center gap-3 px-4 py-3 rounded-lg border border-white/[0.04]">
          {icons[s.status]}
          <span className={`text-sm shrink-0 ${s.status === 'running' ? 'text-white font-medium' : s.status === 'success' ? 'text-slate-300' : 'text-slate-500'}`}>{stageLabels[s.key]}</span>
          <span className="text-xs text-slate-500 min-w-0 truncate" title={s.detail}>{s.detail}</span>
          <span className={`ml-auto text-xs shrink-0 ${s.status === 'running' ? 'text-blue-400' : 'text-slate-500'}`}>
            {s.status === 'running' ? 'running…' : s.startedAt && s.finishedAt ? duration(s.startedAt, s.finishedAt) : ''}
          </span>
        </div>
      ))}
    </div>
  );
}
