import { PageHeader } from '@/components/common/ui';
import { ApprovalsTab } from '@/pages/Settings/ApprovalsTab';

export default function ApprovalDeadlines() {
  return (
    <div>
      <PageHeader breadcrumb={['Dashboard', 'Approval Deadlines']} title="Approval Deadlines" subtitle="When approvers are reminded and when an overdue approval moves up." />
      <div className="glass-panel overflow-hidden"><ApprovalsTab /></div>
    </div>
  );
}
