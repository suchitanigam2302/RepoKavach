import { PageHeader } from '@/components/common/ui';
import { ActionLog } from '@/pages/Agent/Agent';

export default function AgentActions() {
  return (
    <div>
      <PageHeader breadcrumb={['Dashboard', 'Agent Actions']} title="Agent Actions" subtitle="What the AI agent did for each member, including actions that failed or were declined." />
      <ActionLog />
    </div>
  );
}
