import { useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState } from '@/components/common/ui';
import type { AdminOverview } from '@/data/types';
import { tooltipStyle } from '@/lib/chart';
import { formatDate } from '@/lib/format';

type Day = AdminOverview['scans']['perDay'][number];
/** From the baseline up. These colours stay apart in both themes and for colour-blind readers. */
const series = [
  { key: 'completed', label: 'Completed', color: '#2563EB' },
  { key: 'failed', label: 'Failed policies', color: '#DC2626' },
  { key: 'unfinished', label: 'Did not finish', color: '#64748B' },
] as const;
const dayLabel = (date: string) => formatDate(`${date}T00:00:00Z`, 'UTC', false).slice(0, 6);

/** Rounds the top of the column and leaves a small gap between its parts. */
function Segment({ index, x = 0, y = 0, width = 0, height = 0, payload }: { index: number; x?: number; y?: number; width?: number; height?: number; payload?: Day }) {
  if (!payload || height <= 0) return null;
  const top = series.slice(index + 1).every((s) => payload[s.key] === 0);
  const bottom = series.slice(0, index).every((s) => payload[s.key] === 0);
  const h = Math.max(1, height - (bottom ? 0 : 2));
  const r = top ? Math.min(4, h, width / 2) : 0;
  return <path fill={series[index].color} d={`M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + h}Z`} />;
}

function DayTooltip({ active, payload }: { active?: boolean; payload?: readonly { payload?: Day }[] }) {
  const day = payload?.[0]?.payload;
  if (!active || !day) return null;
  return (
    <div style={tooltipStyle} className="px-3 py-2 space-y-1">
      <p className="font-medium">{dayLabel(day.date)}</p>
      {series.map((s) => (
        <p key={s.key} className="flex items-center gap-2"><span className="w-2 h-2 rounded-sm" style={{ background: s.color }} />{s.label}<span className="ml-auto pl-4 font-semibold">{day[s.key]}</span></p>
      ))}
    </div>
  );
}

/** Finished scans per day, as a chart or a table. */
export function ScanOutcomes({ scans }: { scans: AdminOverview['scans'] }) {
  const [table, setTable] = useState(false);
  const days = scans.perDay.filter((d) => series.some((s) => d[s.key] > 0));
  return (
    <div className="glass-panel p-5 xl:col-span-2">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h3 className="text-sm font-semibold text-white">Scan Outcomes</h3>
          <p className="text-xs text-slate-500">Scans per day (UTC), by how they ended</p>
        </div>
        {days.length > 0 && <button className="text-xs font-medium text-blue-400 hover:text-blue-300" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button>}
      </div>
      {days.length === 0 ? <EmptyState icon={BarChart3} title="No finished scans" description="No scan ended in this period." /> : (
        <>
          <ul className="flex flex-wrap gap-x-5 gap-y-1 mb-3">
            {series.map((s) => (
              <li key={s.key} className="flex items-center gap-2 text-xs text-slate-400">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ background: s.color }} />{s.label}<span className="font-medium text-slate-300">{scans[s.key]}</span>
              </li>
            ))}
          </ul>
          {table ? (
            <div className="h-64 overflow-auto">
              <table className="w-full">
                <thead><tr className="border-b border-white/[0.06]"><th className="table-head">Day</th>{series.map((s) => <th key={s.key} className="table-head">{s.label}</th>)}</tr></thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {[...days].reverse().map((d) => <tr key={d.date}><td className="table-cell text-xs">{dayLabel(d.date)}</td>{series.map((s) => <td key={s.key} className="table-cell text-xs">{d[s.key]}</td>)}</tr>)}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={scans.perDay} margin={{ top: 5, right: 5, left: -22, bottom: 0 }} barCategoryGap="20%">
                  <CartesianGrid stroke="rgb(var(--white) / 0.05)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={24} tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip cursor={{ fill: 'rgb(var(--white) / 0.05)', stroke: 'none' }} content={<DayTooltip />} />
                  {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} stackId="day" fill={s.color} maxBarSize={24} isAnimationActive={false} shape={<Segment index={i} />} />)}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      )}
    </div>
  );
}
