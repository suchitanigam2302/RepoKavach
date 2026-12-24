import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, GitBranch, Hourglass, ScanSearch, ScrollText, Users } from 'lucide-react';
import { ActivityList } from '@/components/common/ActivityList';
import { Select } from '@/components/common/controls';
import { Loadable } from '@/components/common/data';
import { KpiCard } from '@/components/common/KpiCard';
import { EmptyState, PageHeader } from '@/components/common/ui';
import type { ActivityEntry, AdminOverview, Page, PlatformHealth } from '@/data/types';
import { timeAgo } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { ScanOutcomes } from './ScanOutcomes';
import { useRecoveries } from '@/lib/connection';
import { ServiceRow, useOutageChecks } from './services';

const POLL = () => 30_000;

export default function AdminDashboard() {
  const [days, setDays] = useState('30');
  const overview = useApi<AdminOverview>(`/admin/overview?days=${days}`, POLL);
  const recoveries = useRecoveries();
  const activity = useApi<Page<ActivityEntry>>('/activity?limit=10', POLL);

  return (
    <div>
      <PageHeader
        breadcrumb={['Admin Panel', 'Dashboard']}
        title="Admin Dashboard"
        subtitle="How this workspace is used, what is waiting, and whether the platform works."
        actions={
          <Select label="Period" value={days} onChange={setDays} className="w-36" options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }]} />
        }
      />
      <Loadable state={overview}>{(data) => (
        <>
          <Kpis data={data} />
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 mb-6">
            <ScanOutcomes scans={data.scans} />
            <Health key={recoveries} />
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
            <Panel title="Recent Activity" note="Latest changes in this workspace" to="/admin/activity" more="View all" className="xl:col-span-2">
              <Loadable state={activity}>{({ items }) => items.length === 0
                ? <EmptyState icon={ScrollText} title="No activity yet" description="Scans, repository changes and team changes appear here." />
                : <ActivityList items={items} />}</Loadable>
            </Panel>
            <div className="space-y-4">
              <Access members={data.members} />
              <Statistics data={data} />
            </div>
          </div>
        </>
      )}</Loadable>
    </div>
  );
}

/** Remounted after an outage, so that results from before it are not shown again. */
function Health() {
  const health = useApi<PlatformHealth>('/admin/health', POLL);
  const outage = useOutageChecks();
  const rows = (checks: PlatformHealth['checks']) => <ul className="divide-y divide-white/[0.04]">{checks.map((c) => <ServiceRow key={c.key} check={c} />)}</ul>;
  return (
    <Panel title="Platform Health" note={outage ? 'Connection lost, reconnecting' : health.data ? `Checked ${timeAgo(health.data.checkedAt).toLowerCase()}` : 'Services RepoKavach depends on'} to="/admin/health" more="Details">
      {outage ? rows(outage) : <Loadable state={health}>{({ checks }) => rows(checks)}</Loadable>}
    </Panel>
  );
}

function Kpis({ data: { members, scans, approvals, pipelines } }: { data: AdminOverview }) {
  const waiting = approvals.pending.fixes + approvals.pending.pipelines;
  const overdue = approvals.overdue.fixes + approvals.overdue.pipelines;
  const escalated = approvals.escalated.fixes + approvals.escalated.pipelines;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
      <KpiCard icon={Users} accent="text-blue-400 bg-blue-500/10 border-blue-500/25" to="/admin/team" label="Active members in 7 days" value={`${members.active} of ${members.total}`} note={members.invited ? `${members.invited} invited` : 'No open invites'} good />
      <KpiCard icon={ScanSearch} accent="text-cyan-400 bg-cyan-500/10 border-cyan-500/25" to="/scan-history" label="Scans in this period" value={scans.total} note={scans.unfinished ? `${scans.unfinished} did not finish` : scans.active ? `${scans.active} in progress` : 'None interrupted'} good={scans.unfinished === 0} />
      <KpiCard icon={Hourglass} accent="text-yellow-400 bg-yellow-500/10 border-yellow-500/25" to={approvals.pending.fixes || !approvals.pending.pipelines ? '/remediation' : '/pipeline'} label={`Approvals waiting${escalated ? `, ${escalated} escalated` : ''}`} value={waiting} note={overdue ? `${overdue} overdue` : 'None overdue'} good={overdue === 0} />
      <KpiCard icon={GitBranch} accent="text-violet-300 bg-violet-500/10 border-violet-500/25" to="/pipeline" label="Open pipelines" value={pipelines.open} note={pipelines.blocked ? `${pipelines.blocked} blocked` : 'None blocked'} good={pipelines.blocked === 0} />
    </div>
  );
}

function Access({ members }: { members: AdminOverview['members'] }) {
  const open = members.withoutTwoFactor;
  return (
    <Panel title="Team Access" note="Who can sign in to this workspace" to="/admin/team" more="Manage">
      <dl className="px-5 py-4 space-y-2">
        <Row label="Admins" value={members.roles.Admin} />
        <Row label="Developers" value={members.roles.Developer} />
        <Row label="Viewers" value={members.roles.Viewer} />
        <Row label="Using two-factor sign-in" value={`${members.total - open.length} of ${members.total}`} />
      </dl>
      {open.length > 0 && <p className="px-5 pb-4 text-xs text-slate-500 break-words">Without two-factor: {open.slice(0, 5).join(', ')}{open.length > 5 && ` and ${open.length - 5} more`}</p>}
    </Panel>
  );
}

function Statistics({ data }: { data: AdminOverview }) {
  const { records, scans, agent, automation, pipelines } = data;
  const seconds = scans.averageSeconds;
  return (
    <Panel title="System Statistics" note="Everything stored for this workspace">
      <dl className="px-5 py-4 space-y-2">
        <Row label="Repositories" value={records.repositories} />
        <Row label="Repositories with automatic pipelines" value={automation.repositories} />
        <Row label="Scans" value={records.scans} />
        <Row label="Findings" value={records.findings} />
        <Row label="Pipelines" value={records.pipelines} />
        <Row label="Reports" value={records.reports} />
        <Row label="Activity entries" value={records.activity} />
        <Row label="Connected integrations" value={automation.integrations} />
      </dl>
      <dl className="px-5 py-4 space-y-2 border-t border-white/[0.06]">
        <p className="text-xs text-slate-500">Last {scans.perDay.length} days</p>
        <Row label="Average scan time" value={seconds === null ? '—' : seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`} />
        <Row label="Pipelines released" value={pipelines.released} />
        <Row label="AI agent actions" value={agent.failed ? `${agent.total} (${agent.failed} failed)` : agent.total} />
      </dl>
    </Panel>
  );
}

const Row = ({ label, value }: { label: string; value: number | string }) => (
  <div className="flex items-center justify-between gap-4 text-xs">
    <dt className="text-slate-400">{label}</dt>
    <dd className="font-semibold text-white">{typeof value === 'number' ? value.toLocaleString('en') : value}</dd>
  </div>
);

function Panel({ title, note, to, more, className = '', children }: { title: string; note: string; to?: string; more?: string; className?: string; children: ReactNode }) {
  return (
    <section className={`glass-panel overflow-hidden ${className}`}>
      <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-white/[0.06]">
        <div>
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          <p className="text-xs text-slate-500 mt-0.5">{note}</p>
        </div>
        {to && <Link to={to} className="shrink-0 text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1">{more} <ArrowRight className="w-3 h-3" /></Link>}
      </div>
      {children}
    </section>
  );
}
