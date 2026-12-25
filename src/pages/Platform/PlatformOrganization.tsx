import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loadable } from '@/components/common/data';
import { PageHeader, Tabs } from '@/components/common/ui';
import type { OrganizationInfo } from '@/data/types';
import { useApi } from '@/lib/useApi';
import { MembersTab } from '@/pages/Organization/MembersTab';
import { PlanSelect } from './PlanSelect';
import { ProfileTab } from '@/pages/Organization/ProfileTab';

/** One organization for platform admins, with the forms its own Owner uses. */
export default function PlatformOrganization() {
  const base = `/platform/organizations/${useParams().id ?? ''}`;
  const state = useApi<OrganizationInfo>(base);
  const [tab, setTab] = useState('members');
  return (
    <div>
      <PageHeader breadcrumb={['', 'Organizations', state.data?.name ?? '…']} title={state.data?.name ?? 'Organization'} subtitle="Every change you make here is recorded in the activity log of this organization." actions={state.data && <PlanSelect base={base} name={state.data.name} plan={state.data.plan} onChanged={state.reload} />} />
      <Loadable state={state}>{(organization) => (
        <div className="glass-panel overflow-hidden">
          <div className="px-5 pt-1"><Tabs active={tab} onChange={setTab} tabs={[{ id: 'members', label: 'Members', count: organization.members }, { id: 'profile', label: 'Company Profile' }]} /></div>
          {tab === 'members' ? <MembersTab base={base} organization={organization} onChanged={state.reload} /> : <ProfileTab base={base} organization={organization} canManage onSaved={state.reload} />}
        </div>
      )}</Loadable>
    </div>
  );
}
