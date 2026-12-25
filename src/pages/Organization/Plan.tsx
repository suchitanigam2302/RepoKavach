import { Loadable } from '@/components/common/data';
import { PageHeader } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import type { PlanUsage } from '@/data/types';
import { formatDate } from '@/lib/format';
import { useApi } from '@/lib/useApi';

const limitText = (n: number | null) => n === null ? 'No limit' : n.toLocaleString('en');

function Usage({ label, used, limit, note }: { label: string; used: number; limit: number | null; note: string }) {
  const share = limit === null ? 0 : Math.min(1, used / limit);
  return (
    <div className="glass-panel p-5">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-2xl font-bold text-white mt-1">{used.toLocaleString('en')} <span className="text-sm font-normal text-slate-500">{limit === null ? 'no limit' : `of ${limitText(limit)}`}</span></p>
      {limit !== null && (
        <div role="meter" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit} className="h-1.5 rounded-full bg-surface-800 overflow-hidden mt-3">
          <div className={`h-full rounded-full ${share >= 1 ? 'bg-red-400' : share >= 0.8 ? 'bg-yellow-400' : 'bg-blue-400'}`} style={{ width: `${share * 100}%` }} />
        </div>
      )}
      <p className={`text-xs mt-2 ${share >= 1 ? 'text-red-400' : 'text-slate-500'}`}>{share >= 1 ? 'The limit is reached. ' : ''}{note}</p>
    </div>
  );
}

export default function PlanPage() {
  const { timezone } = useAccount().preferences;
  const state = useApi<PlanUsage>('/organization/usage');
  return (
    <div>
      <PageHeader breadcrumb={['', 'Plan & Usage']} title="Plan & Usage" subtitle="What your organization uses, in all its workspaces together." />
      <Loadable state={state}>{({ plan, plans, usage, resetsAt }) => {
        const own = plans.find((p) => p.id === plan)!;
        return (
          <>
            <div className="grid md:grid-cols-3 gap-4 mb-6">
              <Usage label="Members" used={usage.members} limit={own.members} note={usage.invited ? `${usage.invited} open ${usage.invited === 1 ? 'invitation counts' : 'invitations count'} towards the limit too.` : 'Active members of the organization.'} />
              <Usage label="Repositories" used={usage.repositories} limit={own.repositories} note="Shared ones. Each member can also keep as many to themselves as the plan includes." />
              <Usage label="Scans this month" used={usage.scans} limit={own.scansPerMonth} note={`Counted again from ${formatDate(resetsAt, timezone, false)}.`} />
            </div>
            <div className="glass-panel overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px]">
                  <thead><tr className="border-b border-white/[0.06]">{['Plan', 'Members', 'Repositories', 'Scans per month'].map((h) => <th key={h} className="table-head">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {plans.map((p) => (
                      <tr key={p.id} className={p.id === plan ? 'bg-blue-500/[0.04]' : ''}>
                        <td className="table-cell text-sm font-medium text-white">{p.label} {p.id === plan && <span className="badge ml-2 bg-blue-500/10 border-blue-500/20 text-blue-300">Your plan</span>}</td>
                        {[p.members, p.repositories, p.scansPerMonth].map((n, i) => <td key={i} className="table-cell text-sm text-slate-300">{limitText(n)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="px-5 py-4 text-xs text-slate-500 border-t border-white/[0.04]">To change the plan, ask the people who run this RepoKavach server. A smaller plan deletes nothing: it only stops new members, repositories and scans above its limits.</p>
            </div>
          </>
        );
      }}</Loadable>
    </div>
  );
}
