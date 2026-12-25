import { Fragment, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Select } from '@/components/common/controls';
import { Loadable, Pager } from '@/components/common/data';
import { JobLog } from '@/components/common/JobPanel';
import { PageHeader, StatusBadge } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import { isJobActive, jobMeta } from '@/data/status';
import type { Job, JobEntry, Page } from '@/data/types';
import { duration, formatDate } from '@/lib/format';
import { query, useApi } from '@/lib/useApi';

const LIMIT = 10;
const statuses = Object.keys(jobMeta) as Job['status'][];

/** Scans and reports of this workspace as the workers see them. */
export function BackgroundJobs() {
  const { timezone } = useAccount().preferences;
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('all');
  const [open, setOpen] = useState<string | null>(null);
  const state = useApi<Page<JobEntry>>(`/jobs${query({ page, limit: LIMIT, status })}`, (d) => (d.items.some(isJobActive) ? 3000 : 15_000));
  return (
    <>
    <PageHeader breadcrumb={['', 'Background Jobs']} title="Background Jobs" subtitle="Scans and reports of this workspace as the workers see them, with the log of every attempt." />
    <section className="glass-panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.06]">
        <div>
          <h3 className="text-sm font-semibold text-white">Background jobs</h3>
          <p className="text-xs text-slate-500 mt-0.5">Scans and reports in this workspace, newest first</p>
        </div>
        <Select value={status} onChange={(v) => { setStatus(v); setPage(1); }} className="!w-40 !py-1.5 !text-xs" options={[{ value: 'all', label: 'All jobs' }, ...statuses.map((s) => ({ value: s, label: jobMeta[s].label }))]} />
      </div>
      <Loadable state={state}>{({ items, total }) => (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead>
                <tr className="border-b border-white/[0.06]">{['Job', 'Status', 'Attempts', 'Added', 'Duration', ''].map((h) => <th key={h} className="table-head">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {items.map((j) => (
                  <Fragment key={j.id}>
                    <tr>
                      <td className="table-cell text-sm">{j.link ? <Link to={j.link} className="font-medium text-blue-300 hover:text-blue-200">{j.title}</Link> : <span className="text-slate-400">{j.title}</span>}</td>
                      <td className="table-cell"><StatusBadge meta={jobMeta[j.status]} /></td>
                      <td className="table-cell text-xs text-slate-400">{j.attempts} of {j.maxAttempts}</td>
                      <td className="table-cell text-xs text-slate-400">{formatDate(j.createdAt, timezone)}</td>
                      <td className="table-cell text-xs text-slate-400">{j.status === 'queued' ? '—' : duration(j.startedAt, j.finishedAt)}</td>
                      <td className="table-cell">
                        <button aria-expanded={open === j.id} onClick={() => setOpen(open === j.id ? null : j.id)} className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300">
                          Log <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open === j.id ? 'rotate-180' : ''}`} />
                        </button>
                      </td>
                    </tr>
                    {open === j.id && <tr><td colSpan={6} className="px-5 py-4 bg-white/[0.02]"><JobLog job={j} /></td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table>
            {items.length === 0 && <p className="px-5 py-8 text-center text-sm text-slate-500">{status === 'all' ? 'No jobs yet.' : 'No jobs match this filter.'}</p>}
          </div>
          <Pager page={page} total={total} limit={LIMIT} onChange={setPage} />
        </>
      )}</Loadable>
    </section>
    </>
  );
}
