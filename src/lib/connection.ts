import { useSyncExternalStore } from 'react';
import axios, { AxiosError } from 'axios';

/** Whether the server and its database answer, for the whole app. */
export interface Connection {
  state: 'connected' | 'database-down' | 'server-down';
  since: string; // when this state began
  recoveries: number; // goes up when an outage ends, so that pages load again
  restoredAfter: number | null; // seconds, for a short time after an outage
}

const CHECK_MS = 3000;
const RECHECK_MS = 1500; // during an outage, or after one check without an answer
const SHOW_RESTORED_MS = 15_000;

let current: Connection = { state: 'connected', since: new Date().toISOString(), recoveries: 0, restoredAfter: null };
const listeners = new Set<() => void>();
let timer: number | undefined;
let checking = false;
let unanswered = 0;

function set(next: Partial<Connection>) {
  current = { ...current, ...next };
  listeners.forEach((l) => l());
}

function change(state: Connection['state'], since = new Date().toISOString()) {
  if (state === current.state) {
    if (state !== 'connected') set({ since }); // also refreshes the time shown
    return;
  }
  if (state !== 'connected') { set({ state, since: current.state === 'connected' ? since : current.since, restoredAfter: null }); return; }
  const restoredAfter = Math.max(1, Math.round((Date.now() - new Date(current.since).getTime()) / 1000));
  set({ state, since, restoredAfter, recoveries: current.recoveries + 1 });
  window.setTimeout(() => { if (current.restoredAfter === restoredAfter) set({ restoredAfter: null }); }, SHOW_RESTORED_MS);
}

/** Asks the public health check, which answers even without a database. */
async function check() {
  if (checking) return;
  checking = true;
  window.clearTimeout(timer);
  const body = await axios.get<{ database?: boolean; since?: string }>('/api/v1/health', { timeout: 5000, validateStatus: () => true }).then((r) => r.data, () => null);
  checking = false;
  if (typeof body?.database === 'boolean') {
    unanswered = 0;
    change(body.database ? 'connected' : 'database-down', body.since);
  } else if (++unanswered > 1 || current.state !== 'connected') change('server-down', current.state === 'server-down' ? current.since : undefined); // one lost request is not an outage
  timer = window.setTimeout(() => void check(), unanswered || current.state !== 'connected' ? RECHECK_MS : CHECK_MS);
}

/** What a failed request says about the connection. */
function outageOf(error: unknown): Exclude<Connection['state'], 'connected'> | null {
  if (!(error instanceof AxiosError) || error.code === 'ERR_CANCELED') return null;
  const body = error.response?.data as { error?: { code?: string } } | undefined;
  if (body?.error?.code === 'unavailable') return 'database-down';
  return !error.response || (error.response.status >= 500 && !body?.error) ? 'server-down' : null;
}

/** Notices an outage from any failed request, before the next check. `certain` skips the second look at a server that did not answer. */
export function noticeOutage(error: unknown, certain = false) {
  const outage = outageOf(error);
  if (outage === 'database-down' || (outage && certain)) { if (current.state !== outage) change(outage); }
  if (outage) void check();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) void check();
  return () => { listeners.delete(listener); if (!listeners.size) window.clearTimeout(timer); };
}

export const useConnection = () => useSyncExternalStore(subscribe, () => current);
export const useRecoveries = () => useSyncExternalStore(subscribe, () => current.recoveries);

export function seconds(n: number) {
  return n < 60 ? `${n} ${n === 1 ? 'second' : 'seconds'}` : n < 3600 ? `${Math.floor(n / 60)} min ${n % 60} s` : `${Math.floor(n / 3600)} h ${Math.floor(n / 60) % 60} min`;
}
export const secondsSince = (date: string) => Math.max(0, Math.round((Date.now() - new Date(date).getTime()) / 1000));
export const outageTitle = { 'database-down': 'The database is not available', 'server-down': 'The RepoKavach server is not available' } as const;
