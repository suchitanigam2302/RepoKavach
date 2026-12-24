export const initialsOf = (name: string) =>
  name.split(/\s+/).filter(Boolean).map((part) => part[0]).join('').toUpperCase().slice(0, 2) || '?';

export function timeAgo(date: string | null): string {
  if (!date) return 'Never';
  const minutes = Math.floor((Date.now() - new Date(date).getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} hr ago`;
  const days = Math.floor(minutes / (60 * 24));
  return days === 1 ? 'Yesterday' : `${days} days ago`;
}

/** Local = the time zone of the device showing the page. */
const zones = { Local: undefined, UTC: 'UTC', CET: 'Europe/Berlin', EST: 'America/New_York' } as const;

export function formatDate(date: string | null, zone: keyof typeof zones, withTime = true): string {
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zones[zone], day: '2-digit', month: 'short', year: 'numeric', ...(withTime && { hour: '2-digit', minute: '2-digit' }),
  }).format(new Date(date));
}

export function duration(start: string | null, end: string | null): string {
  if (!start) return '—';
  const seconds = Math.max(0, Math.round(((end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime()) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

/** In the units Docker uses: 1 MB is a million bytes. */
export const fileSize = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} kB`;

export const location = (item: { file: string; line: number | null }) => (item.line ? `${item.file}:${item.line}` : item.file);

export const scoreColor = (score: number | null) =>
  score === null ? 'text-slate-500' : score >= 85 ? 'text-emerald-400' : score >= 70 ? 'text-yellow-400' : 'text-red-400';
