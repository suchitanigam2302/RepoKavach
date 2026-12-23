import { Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, ScanSearch, FolderGit2, History, Bug, FileBarChart,
  GitBranch, ShieldCheck, Blocks, Users, Settings, PanelLeftClose, PanelLeftOpen,
  Wrench, ScrollText, HelpCircle,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useAccount } from '@/context/AuthContext';
import { initialsOf } from '@/lib/format';
import { motion } from 'framer-motion';

export const navItems = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/new-scan', label: 'New Scan', icon: ScanSearch },
  { to: '/repositories', label: 'Repositories', icon: FolderGit2 },
  { to: '/scan-history', label: 'Scan History', icon: History },
  { to: '/vulnerabilities', label: 'Vulnerabilities', icon: Bug },
  { to: '/remediation', label: 'Remediation Center', icon: Wrench },
  { to: '/reports', label: 'Reports', icon: FileBarChart },
  { to: '/pipeline', label: 'Security Pipeline', icon: GitBranch },
  { to: '/policies', label: 'Policies', icon: ShieldCheck },
  { to: '/integrations', label: 'Integrations', icon: Blocks },
  { to: '/team', label: 'Team & Access', icon: Users },
  { to: '/activity', label: 'Activity Log', icon: ScrollText },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/help', label: 'Help & Docs', icon: HelpCircle },
];

export function Sidebar({ mobileOpen, onCloseMobile }: { mobileOpen: boolean; onCloseMobile: () => void }) {
  const { sidebarCollapsed, toggleSidebar } = useApp();
  const user = useAccount();
  const location = useLocation();

  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 bg-black/60 z-40 lg:hidden" onClick={onCloseMobile} />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col border-r border-white/[0.06] bg-surface-900/80 backdrop-blur-xl transition-all duration-300 lg:static lg:translate-x-0 ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-60'
        } w-60 ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="flex items-center gap-3 h-16 px-4 shrink-0 border-b border-white/[0.06]">
          <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-blue-500 to-violet-500 flex items-center justify-center shadow-glow-blue shrink-0">
            <ShieldCheck className="w-5 h-5 text-white" />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <p className="text-sm font-bold text-white tracking-wide">OSEC</p>
              <p className="text-[10px] text-slate-500 leading-tight">Security Platform</p>
            </div>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto py-4 px-2.5 space-y-0.5">
          {navItems.map((item) => {
            const active = location.pathname === item.to;
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={onCloseMobile}
                title={sidebarCollapsed ? item.label : undefined}
                className={`relative flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active ? 'text-white bg-white/[0.06]' : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
                } ${sidebarCollapsed ? 'justify-center' : ''}`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-indicator"
                    className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-blue-500 rounded-full"
                  />
                )}
                <Icon className={`w-[18px] h-[18px] shrink-0 ${active ? 'text-blue-400' : ''}`} />
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        <div className="shrink-0 border-t border-white/[0.06] p-3">
          <div className={`flex items-center gap-3 ${sidebarCollapsed ? 'justify-center' : ''}`}>
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center text-xs font-bold text-white shrink-0">
              {initialsOf(user.name)}
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-white truncate">{user.name}</p>
                <p className="text-[10px] text-slate-500">{user.title || user.role}</p>
              </div>
            )}
            <button
              onClick={toggleSidebar}
              className="hidden lg:block text-slate-500 hover:text-white transition-colors"
              aria-label="Toggle sidebar"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
