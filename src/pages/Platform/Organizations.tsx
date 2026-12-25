import { useState } from 'react';
import { Building2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SearchInput } from '@/components/common/controls';
import { Loadable, Pager } from '@/components/common/data';
import { EmptyState, PageHeader } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import { planNames, type Page, type PlatformOrganizationRow } from '@/data/types';
import { formatDate, timeAgo } from '@/lib/format';
import { query, useApi } from '@/lib/useApi';

const LIMIT = 25;

export default function Organizations() {
  const { timezone } = useAccount().preferences;
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const state = useApi<Page<PlatformOrganizationRow>>(`/platform/organizations${query({ page, limit: LIMIT, q })}`);
  return (
    <div>
      <PageHeader breadcrumb={['', 'Organizations']} title="Organizations" subtitle="Every company on this server. You manage their profile and members. Their repositories, scans and findings stay closed to you." />
      <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search by name" className="mb-4 max-w-md" />
      <Loadable state={state}>{({ items, total }) => (
        <div className="glass-panel overflow-hidden">
          {items.length === 0 ? <EmptyState icon={Building2} title="No organization found" description="Change the search." /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px]">
                <thead><tr className="border-b border-white/[0.06]">{['Organization', 'Plan', 'Owner', 'Members', 'Workspaces', 'Repositories', 'Scans', 'Last active', 'Created'].map((h) => <th key={h} className="table-head">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {items.map((o) => (
                    <tr key={o.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="table-cell text-sm"><Link to={`/platform/organizations/${o.id}`} className="font-medium text-blue-300 hover:text-blue-200">{o.name}</Link>{o.deleteAt && <span className="block text-xs text-red-400">Will be deleted on {formatDate(o.deleteAt, timezone, false)}</span>}</td>
                      <td className="table-cell text-xs text-slate-300">{planNames[o.plan]}</td>
                      <td className="table-cell text-xs text-slate-400">{o.owner ? <>{o.owner.name}<span className="block text-slate-500">{o.owner.email}</span></> : 'None'}</td>
                      {[o.members, o.workspaces, o.repositories, o.scans].map((n, i) => <td key={i} className="table-cell text-sm text-slate-300">{n}</td>)}
                      <td className="table-cell text-xs text-slate-400">{timeAgo(o.lastActiveAt)}</td>
                      <td className="table-cell text-xs text-slate-400">{formatDate(o.createdAt, timezone, false)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager page={page} total={total} limit={LIMIT} onChange={setPage} />
        </div>
      )}</Loadable>
    </div>
  );
}
