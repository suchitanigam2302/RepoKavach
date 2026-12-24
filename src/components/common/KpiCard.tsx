import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';

/** One headline figure. `good` colours the note, and `to` makes the card a link. */
export function KpiCard({ icon: Icon, accent, value, label, note, good, to }: {
  icon: LucideIcon; accent: string; value: number | string; label: string; note: string; good: boolean; to?: string;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between mb-4">
        <div className={`w-10 h-10 rounded-lg border flex items-center justify-center ${accent}`}>
          <Icon className="w-5 h-5" />
        </div>
        <span className={`text-xs font-medium ${good ? 'text-emerald-400' : 'text-red-400'}`}>{note}</span>
      </div>
      <p className="text-3xl font-bold text-white tracking-tight">{value}</p>
      <p className="text-xs text-slate-500 mt-1">{label}</p>
    </>
  );
  return to ? <Link to={to} className="block glass-panel glass-hover p-5">{body}</Link> : <div className="glass-panel glass-hover p-5">{body}</div>;
}
