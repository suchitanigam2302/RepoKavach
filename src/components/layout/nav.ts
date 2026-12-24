import {
  LayoutDashboard, ScanSearch, FolderGit2, History, Bug, FileBarChart,
  GitBranch, ShieldCheck, Blocks, Users, Settings, Wrench, ScrollText, Bot, HelpCircle,
  Gauge, HeartPulse, AlarmClock, Container,
} from 'lucide-react';

export const navItems = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/agent', label: 'AI Agent', icon: Bot },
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

/** The admin panel's own navigation. Pages that also exist outside it are the same components. */
export const adminItems = [
  { to: '/admin', label: 'Dashboard', icon: Gauge },
  { to: '/admin/health', label: 'Platform Health', icon: HeartPulse },
  { to: '/admin/docker', label: 'Docker', icon: Container },
  { to: '/admin/team', label: 'Team & Access', icon: Users },
  { to: '/admin/policies', label: 'Policies', icon: ShieldCheck },
  { to: '/admin/approvals', label: 'Approval Deadlines', icon: AlarmClock },
  { to: '/admin/integrations', label: 'Integrations', icon: Blocks },
  { to: '/admin/agent', label: 'Agent Actions', icon: Bot },
  { to: '/admin/activity', label: 'Activity Log', icon: ScrollText },
];

export const inAdminPanel = (pathname: string) => pathname === '/admin' || pathname.startsWith('/admin/');
