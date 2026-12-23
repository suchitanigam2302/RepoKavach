import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  TrendingUp, TrendingDown, FolderGit2, ScanSearch, Bug, CheckCircle2,
  Plus, ArrowRight, Bell,
} from 'lucide-react';
import {
  ResponsiveContainer, PieChart, Pie, Cell, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, RadialBarChart, RadialBar,
} from 'recharts';
import { PageHeader, StatusBadge } from '@/components/common/ui';
import { Select } from '@/components/common/controls';
import { kpis, severityDistribution, scoreTrend, scans, alerts, statusMeta, severityMeta } from '@/data/mock';

const kpiIcons: Record<string, typeof FolderGit2> = {
  repos: FolderGit2,
  scans: ScanSearch,
  critical: Bug,
  passed: CheckCircle2,
};

const kpiAccents: Record<string, string> = {
  repos: 'text-blue-400 bg-blue-500/10 border-blue-500/20',
  scans: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/20',
  critical: 'text-red-400 bg-red-500/10 border-red-500/20',
  passed: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
};

export default function Overview() {
  const [range, setRange] = useState('30');
  const [loading] = useState(false);

  const trend = range === '7' ? scoreTrend.slice(-4) : range === '90' ? scoreTrend : scoreTrend.slice(-6);

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Overview']}
        title="Security Overview"
        subtitle="Fleet-wide security posture across all connected repositories."
        actions={
          <>
            <Select
              value={range}
              onChange={setRange}
              options={[
                { value: '7', label: 'Last 7 days' },
                { value: '30', label: 'Last 30 days' },
                { value: '90', label: 'Last 90 days' },
              ]}
              className="w-36"
            />
            <Link to="/new-scan" className="btn-primary">
              <Plus className="w-4 h-4" /> New Scan
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        {kpis.map((k) => {
          const Icon = kpiIcons[k.id];
          return (
            <div key={k.id} className="glass-panel glass-hover p-5">
              <div className="flex items-start justify-between mb-4">
                <div className={`w-10 h-10 rounded-lg border flex items-center justify-center ${kpiAccents[k.id]}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <span className={`flex items-center gap-1 text-xs font-medium ${k.deltaTrend === 'up' ? 'text-emerald-400' : 'text-red-400'}`}>
                  {k.deltaTrend === 'up' ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                  {k.delta}
                </span>
              </div>
              <p className="text-3xl font-bold text-white tracking-tight">{k.value}</p>
              <p className="text-xs text-slate-500 mt-1">{k.label}</p>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 mb-6">
        <div className="glass-panel p-5">
          <h3 className="text-sm font-semibold text-white mb-1">Vulnerability Distribution</h3>
          <p className="text-xs text-slate-500 mb-2">Findings by severity across all scans</p>
          <div className="h-56 relative">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={severityDistribution}
                  dataKey="value"
                  nameKey="name"
                  innerRadius="62%"
                  outerRadius="88%"
                  paddingAngle={3}
                  strokeWidth={0}
                >
                  {severityDistribution.map((s) => (
                    <Cell key={s.name} fill={s.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(value, name) => [`${value} findings`, name]}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <p className="text-2xl font-bold text-white">289</p>
              <p className="text-[10px] text-slate-500 uppercase tracking-wider">Total</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 mt-2">
            {severityDistribution.map((s) => (
              <div key={s.name} className="flex items-center gap-2 text-xs text-slate-400">
                <span className="w-2 h-2 rounded-full" style={{ background: s.color }} />
                {s.name} <span className="text-slate-300 font-medium ml-auto">{s.value}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-panel p-5 xl:col-span-2">
          <div className="flex items-start justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Security Score Trend</h3>
              <p className="text-xs text-slate-500">Average posture score vs internal target (85)</p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trend} margin={{ top: 5, right: 10, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="date" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis domain={[50, 100]} tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line type="monotone" dataKey="score" name="Security Score" stroke="#3B82F6" strokeWidth={2.5} dot={{ r: 3, fill: '#3B82F6' }} activeDot={{ r: 5 }} />
                <Line type="monotone" dataKey="target" name="Target" stroke="#475569" strokeWidth={1.5} strokeDasharray="6 4" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 mb-6">
        <div className="glass-panel p-5 flex flex-col items-center">
          <h3 className="text-sm font-semibold text-white self-start">Security Posture</h3>
          <p className="text-xs text-slate-500 self-start mb-2">Weighted across all active repositories</p>
          <div className="h-44 w-full relative">
            <ResponsiveContainer width="100%" height="100%">
              <RadialBarChart
                data={[{ name: 'posture', value: 86, fill: '#34D399' }]}
                innerRadius="70%"
                outerRadius="100%"
                startAngle={210}
                endAngle={-30}
              >
                <RadialBar dataKey="value" cornerRadius={12} background={{ fill: 'rgba(255,255,255,0.05)' }} />
              </RadialBarChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <p className="text-3xl font-bold text-emerald-400">86</p>
              <p className="text-[10px] text-slate-500 uppercase tracking-wider mt-0.5">Good</p>
            </div>
          </div>
          <div className="w-full mt-2 space-y-2 text-xs">
            <Row label="Threat prevention" value="91" color="text-emerald-400" />
            <Row label="Vulnerability management" value="84" color="text-emerald-400" />
            <Row label="Compliance readiness" value="79" color="text-yellow-400" />
          </div>
        </div>

        <div className="glass-panel xl:col-span-2 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06]">
            <div>
              <h3 className="text-sm font-semibold text-white">Recent Scan Activity</h3>
              <p className="text-xs text-slate-500 mt-0.5">Latest scans across your repositories</p>
            </div>
            <Link to="/scan-history" className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1">
              View all <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px]">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head">Repository</th>
                  <th className="table-head">Scan ID</th>
                  <th className="table-head">Score</th>
                  <th className="table-head">Status</th>
                  <th className="table-head">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {scans.slice(0, 5).map((s) => (
                  <tr key={s.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="table-cell font-medium text-white">{s.repo}</td>
                    <td className="table-cell font-mono text-xs text-slate-400">{s.id}</td>
                    <td className="table-cell">
                      <span className={`font-semibold ${
                        s.score >= 85 ? 'text-emerald-400' : s.score >= 70 ? 'text-yellow-400' : 'text-red-400'
                      }`}>{s.score}</span>
                    </td>
                    <td className="table-cell"><StatusBadge meta={statusMeta[s.status]} /></td>
                    <td className="table-cell text-slate-400 text-xs">{s.date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="glass-panel p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-yellow-400" /> Recent Security Alerts
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">Findings that triggered notification rules</p>
          </div>
          <Link to="/vulnerabilities" className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1">
            All vulnerabilities <ArrowRight className="w-3 h-3" />
          </Link>
        </div>
        <div className="space-y-2">
          {alerts.map((a) => (
            <div key={a.id} className="flex items-center gap-3 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.04] hover:border-white/[0.08] transition-colors">
              <span className={`badge ${severityMeta[a.severity].bg} ${severityMeta[a.severity].border} ${severityMeta[a.severity].text} shrink-0`}>
                {severityMeta[a.severity].label}
              </span>
              <p className="text-sm text-slate-200 flex-1 min-w-0 truncate">{a.title}</p>
              <span className="text-xs text-slate-500 shrink-0 hidden sm:block">{a.repo}</span>
              <span className="text-xs text-slate-500 shrink-0 w-20 text-right">{a.time}</span>
            </div>
          ))}
        </div>
      </div>
      {loading && null}
    </div>
  );
}

function Row({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-slate-400">{label}</span>
      <span className={`font-semibold ${color}`}>{value}</span>
    </div>
  );
}

const tooltipStyle = {
  background: 'rgba(13, 19, 36, 0.95)',
  border: '1px solid rgba(255,255,255,0.08)',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#E2E8F0',
};
