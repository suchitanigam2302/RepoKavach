import { useMemo, useState } from 'react';
import {
  ScrollText, ScanSearch, FolderGit2, FileBarChart, ShieldCheck, Users,
  Blocks, Bug, Download,
} from 'lucide-react';
import { PageHeader, EmptyState, Tabs } from '@/components/common/ui';
import { SearchInput } from '@/components/common/controls';
import { activityLog } from '@/data/mockExtended';
import type { ActivityType } from '@/data/types';

const typeMeta: Record<ActivityType, { icon: typeof ScanSearch; label: string; cls: string }> = {
  scan: { icon: ScanSearch, label: 'Scan', cls: 'text-blue-400 bg-blue-500/10 border-blue-500/25' },
  repository: { icon: FolderGit2, label: 'Repository', cls: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/25' },
  report: { icon: FileBarChart, label: 'Report', cls: 'text-violet-300 bg-violet-500/10 border-violet-500/25' },
  policy: { icon: ShieldCheck, label: 'Policy', cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25' },
  team: { icon: Users, label: 'Team', cls: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/25' },
  integration: { icon: Blocks, label: 'Integration', cls: 'text-orange-400 bg-orange-500/10 border-orange-500/25' },
  vulnerability: { icon: Bug, label: 'Finding', cls: 'text-red-400 bg-red-500/10 border-red-500/25' },
};

export default function ActivityLog() {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('all');

  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = { all: activityLog.length };
    activityLog.forEach((a) => { counts[a.type] = (counts[a.type] ?? 0) + 1; });
    return counts;
  }, []);

  const filtered = useMemo(
    () =>
      activityLog.filter((a) => {
        if (tab !== 'all' && a.type !== tab) return false;
        const q = query.toLowerCase();
        if (q && !`${a.actor} ${a.action} ${a.target}`.toLowerCase().includes(q)) return false;
        return true;
      }),
    [query, tab]
  );

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Activity Log']}
        title="Activity Log"
        subtitle="A chronological trail of scans, repository changes, reports and policy edits."
        actions={
          <button className="btn-secondary" onClick={() => window.alert('Log export is simulated in this prototype.')}>
            <Download className="w-4 h-4" /> Export Log
          </button>
        }
      />

      <div className="glass-panel overflow-hidden">
        <div className="px-5 pt-1">
          <Tabs
            tabs={[
              { id: 'all', label: 'All', count: typeCounts.all },
              { id: 'scan', label: 'Scans', count: typeCounts.scan ?? 0 },
              { id: 'repository', label: 'Repositories', count: typeCounts.repository ?? 0 },
              { id: 'report', label: 'Reports', count: typeCounts.report ?? 0 },
              { id: 'policy', label: 'Policies', count: typeCounts.policy ?? 0 },
              { id: 'team', label: 'Team', count: typeCounts.team ?? 0 },
            ]}
            active={tab}
            onChange={setTab}
          />
        </div>
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <SearchInput value={query} onChange={setQuery} placeholder="Search by user, action or target..." className="sm:max-w-xs" />
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title="No activity found"
            description="Nothing matches your search or the selected category."
          />
        ) : (
          <ol className="relative px-5 py-4">
            {filtered.map((a, i) => {
              const tm = typeMeta[a.type];
              const Icon = tm.icon;
              return (
                <li key={a.id} className="relative flex items-start gap-4 pb-5 last:pb-0">
                  {i < filtered.length - 1 && (
                    <span className="absolute left-[19px] top-11 bottom-0 w-px bg-white/[0.06]" aria-hidden />
                  )}
                  <span className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${tm.cls}`}>
                    <Icon className="w-4 h-4" />
                  </span>
                  <div className="flex-1 min-w-0 pt-1">
                    <p className="text-sm text-slate-300 leading-snug">
                      <span className="font-semibold text-white">{a.actor}</span> {a.action}{' '}
                      <span className="font-medium text-blue-300">{a.target}</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      <span className={`badge !px-1.5 !py-0.5 !text-[10px] ${tm.cls}`}>{tm.label}</span>
                      <span className="ml-2 align-middle">{a.time}</span>
                    </p>
                  </div>
                  <span className="hidden sm:flex w-8 h-8 rounded-full bg-gradient-to-br from-surface-700 to-surface-800 border border-white/[0.08] items-center justify-center text-[10px] font-bold text-slate-300 shrink-0 mt-1">
                    {a.initials}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
