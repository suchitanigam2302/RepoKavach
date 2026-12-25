import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Boxes, ChevronDown, ChevronUp, Container as ContainerIcon, FileText, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { SearchInput, Select } from '@/components/common/controls';
import { Loadable } from '@/components/common/data';
import { EmptyState, PageHeader, StatusBadge, Tabs } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import { containerMeta, dockerMeta, severityMeta } from '@/data/status';
import type { DockerContainer, DockerImage, DockerStatus } from '@/data/types';
import { useConnection, useRecoveries } from '@/lib/connection';
import { fileSize, formatDate, timeAgo } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { ContainerLogs } from './ContainerLogs';

/** The key drops results from before an outage, so that they are not shown again when it ends. */
export default function Docker() {
  return <Live key={useRecoveries()} />;
}

function Live() {
  const status = useApi<DockerStatus>('/docker/status', () => 5000);
  const outage = useConnection().state !== 'connected';
  const { timezone } = useAccount().preferences;
  const [tab, setTab] = useState('containers');
  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Docker']}
        title="Docker"
        subtitle="Containers and images on this server, and what makes them risky. RepoKavach only reads: it never starts, stops or changes anything."
        actions={<button className="btn-secondary" disabled={status.loading} onClick={() => void status.reload()}><RefreshCw className={`w-4 h-4 ${status.loading ? 'animate-spin' : ''}`} /> Refresh</button>}
      />
      {outage ? <div className="glass-panel"><EmptyState icon={Boxes} title="Docker cannot be checked right now" description="Its state is shown again as soon as RepoKavach is back." /></div> : (
        <Loadable state={status}>{(s) => (
          <>
            <div className="glass-panel p-5 mb-4 flex flex-wrap items-center gap-4">
              <ContainerIcon className="w-7 h-7 shrink-0 text-slate-400" />
              <div className="flex-1 min-w-[200px]">
                <p className="text-sm font-semibold text-white">{s.engine ? `Docker ${s.engine.version} (${s.engine.os})` : s.detail}</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {s.engine ? `${s.engine.running} of ${s.engine.containers} containers running, ${s.engine.images} images. ` : ''}Checked {formatDate(s.checkedAt, timezone)}
                </p>
              </div>
              <StatusBadge meta={dockerMeta[s.state]} />
              {s.state !== 'connected' && s.state !== 'unavailable' && <Link to="/organization/integrations" className="btn-secondary !py-2 text-xs">Open Integrations</Link>}
            </div>
            {s.state === 'unavailable' && <p role="alert" className="px-1 text-sm text-red-400">Start Docker on the server. This page continues by itself. Until then, scans that need Docker end with an error.</p>}
            {s.state === 'connected' && (
              <>
                <Tabs tabs={[{ id: 'containers', label: 'Containers', count: s.engine?.containers }, { id: 'images', label: 'Images', count: s.engine?.images }]} active={tab} onChange={setTab} />
                <div className="mt-4">{tab === 'containers' ? <Containers /> : <Images />}</div>
              </>
            )}
          </>
        )}</Loadable>
      )}
    </div>
  );
}

const serious = (c: DockerContainer) => c.risks.some((r) => r.severity === 'critical' || r.severity === 'high');

function Containers() {
  const state = useApi<DockerContainer[]>('/docker/containers', () => 10_000);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState('all');
  const [reading, setReading] = useState<DockerContainer | null>(null);
  return (
    <>
      <Loadable state={state}>{(all) => {
        const list = all.filter((c) => `${c.name} ${c.image}`.toLowerCase().includes(search.trim().toLowerCase()) && (show === 'all' || (show === 'running' ? c.state === 'running' : serious(c))));
        return (
          <>
            <div className="flex flex-col sm:flex-row gap-3 mb-4">
              <SearchInput value={search} onChange={setSearch} placeholder="Search name or image" className="sm:max-w-xs" />
              <Select label="Show" value={show} onChange={setShow} className="sm:!w-56" options={[{ value: 'all', label: 'All containers' }, { value: 'running', label: 'Running' }, { value: 'risky', label: 'Critical or high risks' }]} />
            </div>
            <div className="glass-panel overflow-hidden">
              {list.length ? <ul className="divide-y divide-white/[0.04]">{list.map((c) => <Row key={c.id} container={c} onLogs={() => setReading(c)} />)}</ul>
                : <EmptyState icon={ContainerIcon} title="No containers" description={all.length ? 'Nothing matches this search.' : 'There are no containers on this server.'} />}
            </div>
          </>
        );
      }}</Loadable>
      {reading && <ContainerLogs container={reading} onClose={() => setReading(null)} />}
    </>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0"><dt className="text-[11px] text-slate-500">{label}</dt><dd className="text-xs text-slate-300 mt-0.5 break-words">{children}</dd></div>
);

function Row({ container: c, onLogs }: { container: DockerContainer; onLogs: () => void }) {
  const [open, setOpen] = useState(false);
  const running = c.state === 'running';
  const badge = running && c.health && c.health !== 'none' ? c.health : c.state;
  const worst = c.risks[0]?.severity;
  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[180px]">
          <p className="text-sm font-medium text-white break-words">{c.name}</p>
          <p className="text-xs text-slate-500 font-mono break-all">{c.image}</p>
        </div>
        <StatusBadge meta={containerMeta[badge] ?? containerMeta.created} />
        <button className="btn-secondary !px-3 !py-1.5 text-xs" aria-expanded={open} onClick={() => setOpen(!open)}>
          {worst ? <ShieldAlert className={`w-3.5 h-3.5 ${severityMeta[worst].text}`} /> : <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />}
          {c.risks.length} {c.risks.length === 1 ? 'risk' : 'risks'}
          {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
        <button className="btn-secondary !px-3 !py-1.5 text-xs" onClick={onLogs}><FileText className="w-3.5 h-3.5" /> Logs</button>
      </div>
      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
        <Fact label={running ? 'Started' : 'Stopped'}>{running ? timeAgo(c.startedAt) : c.finishedAt ? `${timeAgo(c.finishedAt)}, exit code ${c.exitCode}` : 'Never started'}{c.outOfMemory && <span className="text-red-400"> (out of memory)</span>}</Fact>
        <Fact label="CPU and memory">{c.usage ? `${c.usage.cpu}, ${c.usage.memory} (${c.usage.memoryPercent})` : '—'}</Fact>
        <Fact label="Ports">{c.ports.length ? c.ports.map((p) => `${p.host} → ${p.container}${p.exposed ? '' : ' (this server only)'}`).join(', ') : 'None'}</Fact>
        <Fact label="Restarts">{c.restarts}</Fact>
      </dl>
      {c.outdated && <p className="text-xs text-yellow-400 mt-3">A newer build of this image exists. Recreate the container to use it.</p>}
      {open && (c.risks.length ? (
        <ul className="mt-4 space-y-3 border-t border-white/[0.05] pt-4">
          {c.risks.map((r, i) => (
            <li key={`${r.id}-${i}`} className="flex flex-col sm:flex-row gap-2 sm:gap-4">
              <span className="sm:w-20 shrink-0"><StatusBadge meta={severityMeta[r.severity]} /></span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">{r.title}</p>
                <p className="text-xs text-slate-400 mt-0.5 break-words">{r.detail}</p>
                <p className="text-xs text-slate-300 mt-1 break-words"><span className="text-slate-500">Fix:</span> {r.fix}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="mt-4 text-xs text-slate-400">No risky settings found.</p>)}
    </li>
  );
}

function Images() {
  const state = useApi<DockerImage[]>('/docker/images', () => 15_000);
  const { timezone } = useAccount().preferences;
  return (
    <>
      <p className="text-xs text-slate-500 mb-4">To check an image for vulnerable packages, link it to its repository on the repository page. It is then part of that repository's scans and security pipeline.</p>
      <Loadable state={state}>{(images) => (
        <div className="glass-panel overflow-hidden">
          {images.length ? <ul className="divide-y divide-white/[0.04]">{images.map((i) => (
            <li key={i.id} className="px-5 py-4">
              <p className="text-sm font-medium text-white font-mono break-all">{i.tags.join(', ') || 'Without a tag'}</p>
              <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
                <Fact label="Built">{formatDate(i.createdAt, timezone, false)}</Fact>
                <Fact label="Size">{fileSize(i.size)}</Fact>
                <Fact label="Used by">{i.containers.length ? i.containers.map((c) => `${c.name}${c.running ? '' : ' (stopped)'}`).join(', ') : 'No container'}</Fact>
                <Fact label="Repository">{i.repositories.length ? i.repositories.map((r) => <Link key={r.id} to={`/repositories/${r.id}`} className="block text-blue-400 hover:underline">{r.name}</Link>) : 'Not linked'}</Fact>
              </dl>
            </li>
          ))}</ul> : <EmptyState icon={Boxes} title="No images" description="There are no images on this server." />}
        </div>
      )}</Loadable>
    </>
  );
}
