import { ChevronRight, type LucideIcon } from 'lucide-react';
import { statusMeta } from '@/data/status';
import { duration } from '@/lib/format';

export interface StageCard { key: string; label: string; icon: LucideIcon; status: string; startedAt: string | null; finishedAt: string | null }

/** A row of stages. Selecting one shows its details below. */
export function StageCards({ stages, selected, onSelect, columns }: { stages: StageCard[]; selected: string | null; onSelect: (key: string) => void; columns: string }) {
  return (
    <div className={`grid grid-cols-2 md:grid-cols-3 gap-3 ${columns}`}>
      {stages.map((stage, i) => {
        const m = statusMeta[stage.status];
        return (
          <div key={stage.key} className="relative">
            {i < stages.length - 1 && (
              <ChevronRight className="hidden 2xl:block absolute top-1/2 -right-[13px] -translate-y-1/2 w-4 h-4 text-slate-600 z-10" />
            )}
            <button
              onClick={() => onSelect(stage.key)}
              className={`w-full text-left glass-panel glass-hover p-4 h-full border ${selected === stage.key ? 'ring-1 ring-blue-500/40' : ''} ${m.border}`}
            >
              <div className={`w-9 h-9 rounded-lg border flex items-center justify-center mb-3 ${m.bg} ${m.border}`}>
                <stage.icon className={`w-[18px] h-[18px] ${m.text}`} />
              </div>
              <p className="text-sm font-semibold text-white leading-tight">{stage.label}</p>
              <p className={`text-xs mt-1 ${m.text}`}>{m.label}</p>
              <p className="text-[10px] text-slate-500 mt-2 font-mono">{stage.status === 'skipped' ? '—' : duration(stage.startedAt, stage.finishedAt)}</p>
            </button>
          </div>
        );
      })}
    </div>
  );
}
