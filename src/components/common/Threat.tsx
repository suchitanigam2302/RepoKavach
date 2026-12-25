import { Flame } from 'lucide-react';
import type { Finding } from '@/data/types';

const percent = (epss: number) => (epss > 0.99 ? 'over 99%' : `${Math.round(epss * 100)}%`);

/** Shown only when it matters: attacked already, or likely to be soon. */
export function ThreatBadge({ threat }: { threat: Finding['threat'] }) {
  if (threat?.exploited) return <span className="badge bg-red-500/10 border-red-500/30 text-red-400 whitespace-nowrap"><Flame className="w-3 h-3" /> Exploited</span>;
  if (threat?.epss && threat.epss >= 0.1) return <span className="badge bg-orange-500/10 border-orange-500/30 text-orange-400 whitespace-nowrap" title="Chance of attacks in the next 30 days, estimated by FIRST (EPSS)">{percent(threat.epss)} attack risk</span>;
  return null;
}

export function ThreatNote({ finding: { cve, threat } }: { finding: Finding }) {
  if (!cve || !threat) return null;
  const chance = threat.epss ? `The chance of attacks in the next 30 days is estimated at ${percent(threat.epss)} (EPSS by FIRST).` : '';
  if (!threat.exploited && !chance) return null;
  return (
    <section className={`rounded-lg border p-4 ${threat.exploited ? 'bg-red-500/10 border-red-500/30' : 'bg-white/[0.03] border-white/[0.05]'}`}>
      <h4 className={`text-xs font-semibold uppercase tracking-wider mb-2 flex items-center gap-2 ${threat.exploited ? 'text-red-400' : 'text-slate-400'}`}><Flame className="w-3.5 h-3.5" /> {threat.exploited ? 'Attackers use this now' : 'Risk of attack'}</h4>
      <p className="text-sm text-slate-300 leading-relaxed">
        {threat.exploited && <>{cve} has been on CISA&apos;s list of known exploited vulnerabilities since {threat.since}. Fix it first, whatever its severity. </>}{chance}
      </p>
    </section>
  );
}
