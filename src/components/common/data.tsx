import type { ReactNode } from 'react';
import { CloudOff } from 'lucide-react';
import { useConnection } from '@/lib/connection';
import type { ApiState } from '@/lib/useApi';
import { EmptyState, SkeletonRows } from './ui';

/** Shows placeholders while loading, a retry button on failure, and the content once there is data. Says so when a later refresh fails. */
export function Loadable<T>({ state, children }: { state: ApiState<T>; children: (data: T) => ReactNode }) {
  const outage = useConnection().state !== 'connected'; // the banner on top says it already
  if (state.data) return (
    <>
      {state.error && !outage && <p role="alert" className="px-1 py-2 text-sm text-red-400">Could not refresh: {state.error} What you see may be out of date.</p>}
      {children(state.data)}
    </>
  );
  return (
    <div className="glass-panel overflow-hidden">
      {state.error ? (
        <EmptyState icon={CloudOff} title="Could not load this" description={state.error}
          action={<button className="btn-secondary" onClick={() => void state.reload()}>Try again</button>} />
      ) : <SkeletonRows />}
    </div>
  );
}

export function Pager({ page, total, limit, onChange }: { page: number; total: number; limit: number; onChange: (page: number) => void }) {
  if (total <= limit) return null;
  const pages = Math.ceil(total / limit);
  return (
    <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-white/[0.06] text-xs text-slate-500">
      <span>{(page - 1) * limit + 1}–{Math.min(page * limit, total)} of {total}</span>
      <span className="flex items-center gap-2">
        <button className="btn-secondary !px-3 !py-1.5 text-xs" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
        <button className="btn-secondary !px-3 !py-1.5 text-xs" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button>
      </span>
    </div>
  );
}
