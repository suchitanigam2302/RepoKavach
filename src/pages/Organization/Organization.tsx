import { Loadable } from '@/components/common/data';
import { PageHeader } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import type { OrganizationInfo } from '@/data/types';
import { useApi } from '@/lib/useApi';
import { MembersTab } from './MembersTab';
import { ProfileTab } from './ProfileTab';
import { WorkspacesTab } from './WorkspacesTab';

const titles = { profile: 'Company Profile', workspaces: 'Workspaces', members: 'Members' };

/** The pages about the company itself. */
export default function Organization({ section }: { section: keyof typeof titles }) {
  const { organization } = useAccount();
  const state = useApi<OrganizationInfo>('/organization');
  return (
    <div>
      <PageHeader breadcrumb={['', titles[section]]} title={titles[section]} subtitle={`${state.data?.name ?? organization.name}. Your organization role: ${organization.role}.`} />
      <Loadable state={state}>{(data) => (
        <div className="glass-panel overflow-hidden">
          {section === 'profile' ? <ProfileTab key={data.id} organization={data} canManage={organization.permissions.includes('profile')} onSaved={state.reload} />
            : section === 'workspaces' ? <WorkspacesTab organization={data} onChanged={state.reload} />
            : <MembersTab organization={data} onChanged={state.reload} />}
        </div>
      )}</Loadable>
    </div>
  );
}
