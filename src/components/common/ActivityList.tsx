import { ScanSearch, FolderGit2, FileBarChart, ShieldCheck, Users, Blocks, Bug, KeyRound } from 'lucide-react';
import { useAccount } from '@/context/AuthContext';
import type { ActivityEntry, ActivityType } from '@/data/types';
import { formatDate, initialsOf, timeAgo } from '@/lib/format';

const typeMeta: Record<ActivityType, { icon: typeof ScanSearch; label: string; cls: string }> = {
  scan: { icon: ScanSearch, label: 'Scan', cls: 'text-blue-400 bg-blue-500/10 border-blue-500/25' },
  repository: { icon: FolderGit2, label: 'Repository', cls: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/25' },
  report: { icon: FileBarChart, label: 'Report', cls: 'text-violet-300 bg-violet-500/10 border-violet-500/25' },
  policy: { icon: ShieldCheck, label: 'Policy', cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25' },
  team: { icon: Users, label: 'Team', cls: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/25' },
  integration: { icon: Blocks, label: 'Integration', cls: 'text-orange-400 bg-orange-500/10 border-orange-500/25' },
  vulnerability: { icon: Bug, label: 'Finding', cls: 'text-red-400 bg-red-500/10 border-red-500/25' },
  security: { icon: KeyRound, label: 'Security', cls: 'text-slate-300 bg-slate-500/10 border-slate-500/25' },
};

/** Who did what, newest first. */
export function ActivityList({ items }: { items: ActivityEntry[] }) {
  const { timezone } = useAccount().preferences;
  return (
    <ol className="relative px-5 py-4">
      {items.map((a, i) => {
        const tm = typeMeta[a.type];
        const Icon = tm.icon;
        return (
          <li key={a.id} className="relative flex items-start gap-4 pb-5 last:pb-0">
            {i < items.length - 1 && (
              <span className="absolute left-[19px] top-11 bottom-0 w-px bg-white/[0.06]" aria-hidden />
            )}
            <span className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${tm.cls}`}>
              <Icon className="w-4 h-4" />
            </span>
            <div className="flex-1 min-w-0 pt-1">
              <p className="text-sm text-slate-300 leading-snug break-words">
                <span className="font-semibold text-white">{a.actor}</span> {a.action}{' '}
                <span className="font-medium text-blue-300">{a.target}</span>
              </p>
              <p className="text-xs text-slate-500 mt-1">
                <span className={`badge !px-1.5 !py-0.5 !text-[10px] ${tm.cls}`}>{tm.label}</span>
                <span className="ml-2 align-middle" title={formatDate(a.createdAt, timezone)}>{timeAgo(a.createdAt)}</span>
                {a.outcome && <span className={`ml-2 align-middle font-medium ${a.outcome === 'success' ? 'text-emerald-400' : 'text-red-400'}`}>{a.outcome === 'success' ? 'Succeeded' : 'Failed'}</span>}
                {a.ip && <span className="ml-2 align-middle whitespace-nowrap">IP {a.ip}</span>}
              </p>
            </div>
            <span className="hidden sm:flex w-8 h-8 rounded-full bg-gradient-to-br from-surface-700 to-surface-800 border border-white/[0.08] items-center justify-center text-[10px] font-bold text-slate-300 shrink-0 mt-1">
              {initialsOf(a.actor)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
