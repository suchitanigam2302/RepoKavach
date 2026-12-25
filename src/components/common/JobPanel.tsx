import { StatusBadge } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import { jobMeta } from '@/data/status';
import type { Job } from '@/data/types';
import { formatDate } from '@/lib/format';

const levels = { info: 'text-slate-300', warning: 'text-yellow-400', error: 'text-red-400' };

/** How the worker gets on with a job: its state, its attempts, and what happened so far. */
export function JobPanel({ job }: { job: Job }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <h3 className="text-sm font-semibold text-white">Background job</h3>
        <StatusBadge meta={jobMeta[job.status]} />
        <span className="text-xs text-slate-500">{job.attempts ? `Attempt ${job.attempts} of ${job.maxAttempts}` : 'Waiting for a worker'}</span>
      </div>
      <JobLog job={job} />
    </div>
  );
}

export function JobLog({ job }: { job: Job }) {
  const { timezone } = useAccount().preferences;
  return (
    <ul className="max-h-60 overflow-auto space-y-1.5 font-mono text-xs">
      {job.log.map((l, i) => (
        <li key={i} className="flex gap-3">
          <span className="text-slate-500 shrink-0">{formatDate(l.at, timezone)}</span>
          <span className={`min-w-0 break-words ${levels[l.level]}`}>{l.message}</span>
        </li>
      ))}
      {job.log.length === 0 && <li className="text-slate-500">Nothing was recorded for this job.</li>}
    </ul>
  );
}
