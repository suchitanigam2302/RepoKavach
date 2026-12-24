import { CircleCheck, DatabaseZap } from 'lucide-react';
import { outageTitle, seconds, secondsSince, useConnection } from '@/lib/connection';

/** Shown on every page during an outage, and for a short time after it. */
export function OutageBanner() {
  const { state, since, restoredAfter } = useConnection();
  if (state === 'connected') {
    if (restoredAfter === null) return null;
    return (
      <div role="status" className="mx-4 lg:mx-6 mt-4 flex items-start gap-3 px-4 py-3 rounded-lg border bg-emerald-500/10 border-emerald-500/30">
        <CircleCheck className="w-5 h-5 shrink-0 text-emerald-400" />
        <p className="text-sm text-slate-300"><span className="font-semibold text-white">Connection restored</span> after {seconds(restoredAfter)}. This page is up to date again.</p>
      </div>
    );
  }
  return (
    <div role="alert" className="mx-4 lg:mx-6 mt-4 flex items-start gap-3 px-4 py-3 rounded-lg border bg-red-500/10 border-red-500/30">
      <DatabaseZap className="w-5 h-5 shrink-0 text-red-400" />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-white">{outageTitle[state]}</p>
        <p className="text-xs text-slate-300 mt-0.5">Changes cannot be saved, and what you see may be out of date. RepoKavach is reconnecting by itself, so you do not need to reload.</p>
        <p className="text-xs text-slate-400 mt-1" aria-live="off">Reconnecting… No connection for {seconds(secondsSince(since))}.</p>
      </div>
    </div>
  );
}
