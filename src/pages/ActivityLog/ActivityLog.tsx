import { useState } from 'react';
import { ScrollText, Download, ShieldCheck } from 'lucide-react';
import { ActivityList } from '@/components/common/ActivityList';
import { PageHeader, EmptyState, Tabs } from '@/components/common/ui';
import { SearchInput, Select } from '@/components/common/controls';
import { Loadable, Pager } from '@/components/common/data';
import { useManagesSecurity } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { ActivityCheck, ActivityEntry, ActivityType, Page, SecurityEvent } from '@/data/types';
import { api, download } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { query as toQuery, useApi, useDebounced } from '@/lib/useApi';

const LIMIT = 25;
const eventLabels: Record<SecurityEvent, string> = {
  'sign-in': 'Sign-ins', 'sign-in-blocked': 'Blocked sign-ins', 'sign-out': 'Sign-outs', 'session-replay': 'Reused sessions', 'password-change': 'Password changes',
  'password-reset-request': 'Password reset requests', 'password-reset': 'Password resets', 'two-factor-enable': 'Two-factor turned on', 'two-factor-disable': 'Two-factor turned off',
  'recovery-code': 'Recovery codes used', 'email-change': 'Email changes', 'email-verify': 'Email confirmations', 'data-export': 'Data exports', 'account-delete': 'Account deletions', 'organization-delete': 'Organization deletions',
};

export default function ActivityLog() {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('all');
  const [event, setEvent] = useState('all');
  const [outcome, setOutcome] = useState('all');
  const mayManage = useManagesSecurity(); // others do not receive security events
  const { toast } = useToast();

  const [page, setPage] = useState(1);
  const { busy, act } = useAction();
  const filters = { q: useDebounced(query), type: tab, ...(tab === 'security' && { event, outcome }) };
  const state = useApi<Page<ActivityEntry> & { counts: Partial<Record<ActivityType, number>> }>(`/activity${toQuery({ ...filters, page, limit: LIMIT })}`, () => 15_000);
  const typeCounts = state.data?.counts ?? {};
  const all = Object.values(typeCounts).reduce((sum, n) => sum + n, 0);
  const filter = (set: (v: string) => void) => (v: string) => { set(v); setPage(1); };

  const verify = () => act(async () => {
    const { data } = await api.get<ActivityCheck>('/activity/verify');
    const older = data.unprotected ? ` ${data.unprotected} older entries were recorded before this protection existed.` : '';
    if (data.intact) toast('success', 'The log is intact', `${data.checked} entries checked. None was changed or removed.${older}`);
    else toast('error', 'The log was changed outside RepoKavach', data.problem ?? undefined);
  });

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Activity Log']}
        title="Activity Log"
        subtitle="A chronological trail of scans, repository changes, reports and policy edits."
        actions={<>
          {mayManage && <button className="btn-secondary" disabled={busy} onClick={verify}><ShieldCheck className="w-4 h-4" /> Check Integrity</button>}
          <button className="btn-secondary" disabled={busy} onClick={() => act(() => download(`/activity/export${toQuery(filters)}`))}>
            <Download className="w-4 h-4" /> Export Log
          </button>
        </>}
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
              ...(mayManage ? [{ id: 'security', label: 'Security', count: typeCounts.security ?? 0 }] : []),
            ]}
            active={tab}
            onChange={filter(setTab)}
          />
        </div>
        <div className="px-5 py-4 border-b border-white/[0.06] flex flex-col sm:flex-row gap-3">
          <SearchInput value={query} onChange={filter(setQuery)} placeholder={tab === 'security' ? 'Search by user, action or IP address...' : 'Search by user, action or target...'} className="sm:max-w-xs" />
          {tab === 'security' && <>
            <Select label="Event" value={event} onChange={filter(setEvent)} className="sm:!w-56" options={[{ value: 'all', label: 'All events' }, ...Object.entries(eventLabels).map(([value, label]) => ({ value, label }))]} />
            <Select label="Outcome" value={outcome} onChange={filter(setOutcome)} className="sm:!w-44" options={[{ value: 'all', label: 'Any outcome' }, { value: 'success', label: 'Succeeded' }, { value: 'failure', label: 'Failed' }]} />
          </>}
        </div>

        <Loadable state={state}>{({ items, total }) => items.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title="No activity found"
            description="Nothing matches your search or the selected category."
          />
        ) : (
          <>
          <ActivityList items={items} />
          <Pager page={page} total={total} limit={LIMIT} onChange={setPage} />
          </>
        )}</Loadable>
      </div>
    </div>
  );
}
