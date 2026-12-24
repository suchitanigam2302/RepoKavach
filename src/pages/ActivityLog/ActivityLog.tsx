import { useState } from 'react';
import {
  ScrollText, ScanSearch, FolderGit2, FileBarChart, ShieldCheck, Users,
  Blocks, Bug, Download,
} from 'lucide-react';
import { PageHeader, EmptyState, Tabs } from '@/components/common/ui';
import { SearchInput } from '@/components/common/controls';
import { Loadable, Pager } from '@/components/common/data';
import { useAccount } from '@/context/AuthContext';
import type { ActivityEntry, ActivityType, Page } from '@/data/types';
import { download } from '@/lib/api';
import { formatDate, initialsOf, timeAgo } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { query as toQuery, useApi, useDebounced } from '@/lib/useApi';

const LIMIT = 25;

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

  const [page, setPage] = useState(1);
  const { timezone } = useAccount().preferences;
  const { busy, act } = useAction();
  const filters = { q: useDebounced(query), type: tab };
  const state = useApi<Page<ActivityEntry> & { counts: Partial<Record<ActivityType, number>> }>(`/activity${toQuery({ ...filters, page, limit: LIMIT })}`, () => 15_000);
  const typeCounts = state.data?.counts ?? {};
  const all = Object.values(typeCounts).reduce((sum, n) => sum + n, 0);
  const filter = (set: (v: string) => void) => (v: string) => { set(v); setPage(1); };

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Activity Log']}
        title="Activity Log"
        subtitle="A chronological trail of scans, repository changes, reports and policy edits."
        actions={
          <button className="btn-secondary" disabled={busy} onClick={() => act(() => download(`/activity/export${toQuery(filters)}`))}>
            <Download className="w-4 h-4" /> Export Log
          </button>
        }
      />

      <div className="glass-panel overflow-hidden">
        <div className="px-5 pt-1">
          <Tabs
            tabs={[
              { id: 'all', label: 'All', count: all },
              { id: 'scan', label: 'Scans', count: typeCounts.scan ?? 0 },
              { id: 'repository', label: 'Repositories', count: typeCounts.repository ?? 0 },
              { id: 'report', label: 'Reports', count: typeCounts.report ?? 0 },
              { id: 'policy', label: 'Policies', count: typeCounts.policy ?? 0 },
              { id: 'team', label: 'Team', count: typeCounts.team ?? 0 },
              { id: 'vulnerability', label: 'Findings', count: typeCounts.vulnerability ?? 0 },
              { id: 'integration', label: 'Integrations', count: typeCounts.integration ?? 0 },
            ]}
            active={tab}
            onChange={filter(setTab)}
          />
        </div>
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <SearchInput value={query} onChange={filter(setQuery)} placeholder="Search by user, action or target..." className="sm:max-w-xs" />
        </div>

        <Loadable state={state}>{({ items, total }) => items.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title="No activity found"
            description="Nothing matches your search or the selected category."
          />
        ) : (
          <>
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
                    <p className="text-sm text-slate-300 leading-snug">
                      <span className="font-semibold text-white">{a.actor}</span> {a.action}{' '}
                      <span className="font-medium text-blue-300">{a.target}</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      <span className={`badge !px-1.5 !py-0.5 !text-[10px] ${tm.cls}`}>{tm.label}</span>
                      <span className="ml-2 align-middle" title={formatDate(a.createdAt, timezone)}>{timeAgo(a.createdAt)}</span>
                    </p>
                  </div>
                  <span className="hidden sm:flex w-8 h-8 rounded-full bg-gradient-to-br from-surface-700 to-surface-800 border border-white/[0.08] items-center justify-center text-[10px] font-bold text-slate-300 shrink-0 mt-1">
                    {initialsOf(a.actor)}
                  </span>
                </li>
              );
            })}
          </ol>
          <Pager page={page} total={total} limit={LIMIT} onChange={setPage} />
          </>
        )}</Loadable>
      </div>
    </div>
  );
}
