import { CircleAlert, CircleCheck, RefreshCw, TriangleAlert } from 'lucide-react';
import { Loadable } from '@/components/common/data';
import { PageHeader } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import type { PlatformHealth as Health } from '@/data/types';
import { duration, formatDate } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { outageTitle, seconds, secondsSince, useConnection, useRecoveries } from '@/lib/connection';
import { ServiceRow, useOutageChecks } from './services';

const summary = {
  ok: { icon: CircleCheck, text: 'Everything that is set up works', cls: 'text-emerald-400' },
  warning: { icon: TriangleAlert, text: 'RepoKavach works, but something needs attention', cls: 'text-yellow-400' },
  down: { icon: CircleAlert, text: 'Part of RepoKavach is not working', cls: 'text-red-400' },
};

function uptime(startedAt: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 60_000));
  const [d, h, m] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60];
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

/** The key drops results from before an outage, so that they are not shown again when it ends. */
export default function PlatformHealth() {
  return <Live key={useRecoveries()} />;
}

function Live() {
  const state = useApi<Health>('/platform/health', () => 15_000);
  const outage = useOutageChecks();
  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Platform Health']}
        title="Platform Health"
        subtitle="Live checks of this server and the services it depends on."
        actions={<button className="btn-secondary" disabled={state.loading} onClick={() => void state.reload()}><RefreshCw className={`w-4 h-4 ${state.loading ? 'animate-spin' : ''}`} /> Refresh</button>}
      />
      {outage ? <Outage checks={outage} /> : <Loadable state={state}>{(health) => <Details health={health} />}</Loadable>}
    </div>
  );
}

function Outage({ checks }: { checks: Health['checks'] }) {
  const { state, since } = useConnection();
  const { timezone } = useAccount().preferences;
  if (state === 'connected') return null;
  return (
    <>
      <div className="glass-panel p-5 mb-4 flex items-center gap-4">
        <CircleAlert className="w-7 h-7 shrink-0 text-red-400" />
        <div>
          <p className="text-base font-semibold text-white">{outageTitle[state]}</p>
          <p className="text-xs text-slate-500 mt-0.5">Since {formatDate(since, timezone)}, for {seconds(secondsSince(since))}. Reconnecting automatically.</p>
        </div>
      </div>
      <Services checks={checks} />
    </>
  );
}

const Services = ({ checks }: { checks: Health['checks'] }) => (
  <section className="glass-panel overflow-hidden">
    <h3 className="px-5 py-4 text-sm font-semibold text-white border-b border-white/[0.06]">Services</h3>
    <ul className="divide-y divide-white/[0.04]">{checks.map((c) => <ServiceRow key={c.key} check={c} detail />)}</ul>
  </section>
);

function Details({ health: { status, checkedAt, checks, queue, server } }: { health: Health }) {
  const { timezone } = useAccount().preferences;
  const { icon: Icon, text, cls } = summary[status];
  const figures = [
    ['Server running for', uptime(server.startedAt), `Since ${formatDate(server.startedAt, timezone)}`],
    ['Memory in use', `${server.memoryMb} MB`, 'By the API'],
    ['Scans waiting', queue.queued, queue.oldestAt ? `Oldest for ${duration(queue.oldestAt, null)}` : 'In all organizations'],
    ['Scans running', queue.running, 'In all organizations'],
  ] as const;
  return (
    <>
      <div className="glass-panel p-5 mb-4 flex items-center gap-4">
        <Icon className={`w-7 h-7 shrink-0 ${cls}`} />
        <div>
          <p className="text-base font-semibold text-white">{text}</p>
          <p className="text-xs text-slate-500 mt-0.5">Checked {formatDate(checkedAt, timezone)}</p>
        </div>
      </div>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-4">
        {figures.map(([label, value, note]) => (
          <div key={label} className="glass-panel p-5">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="text-2xl font-bold text-white tracking-tight mt-1">{value}</p>
            <p className="text-xs text-slate-500 mt-1">{note}</p>
          </div>
        ))}
      </div>
      <Services checks={checks} />
    </>
  );
}
