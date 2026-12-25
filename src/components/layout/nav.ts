import {
  LayoutDashboard, ScanSearch, FolderGit2, History, Bug, FileBarChart,
  GitBranch, ShieldCheck, Blocks, Users, Settings, Wrench, ScrollText, Bot, HelpCircle,
  Gauge, HeartPulse, AlarmClock, Container, Building2, Boxes, ListChecks, UserCog, ChartPie, type LucideIcon,
} from 'lucide-react';
import type { Account } from '@/context/AuthContext';

/**
 * The three interfaces of the app. Each has its own address, navigation and layout, and only shows what the person may use. The API checks every request again.
 * platform: the people who run this server. organization: everybody who manages something in the company or the workspace. user: daily work.
 */
export type PanelId = 'platform' | 'organization' | 'user';
export interface NavItem { to: string; label: string; icon: LucideIcon; show?: (user: Account) => boolean }
export interface Panel { id: PanelId; name: string; home: string; accent: string; /** Works inside one workspace, so it can be switched. */ workspace: boolean; items: NavItem[] }

const isWorkspaceAdmin = (u: Account) => u.role === 'Admin';
export const mayOpen: Record<PanelId, (user: Account) => boolean> = {
  platform: (u) => u.platformAdmin,
  organization: (u) => isWorkspaceAdmin(u) || u.organization.permissions.length > 0,
  user: () => true,
};

/** These pages are managed in the organization panel. People who cannot open it read them in the user panel. */
export const sharedPages = [
  { path: 'team', label: 'Team & Access', icon: Users },
  { path: 'policies', label: 'Policies', icon: ShieldCheck },
  { path: 'integrations', label: 'Integrations', icon: Blocks },
  { path: 'activity', label: 'Activity Log', icon: ScrollText },
];
const readOnly = (u: Account) => !mayOpen.organization(u);

export const panels: Record<PanelId, Panel> = {
  platform: {
    id: 'platform', name: 'Platform Admin Panel', home: '/platform', accent: 'text-violet-300', workspace: false,
    items: [
      { to: '/platform/organizations', label: 'Organizations', icon: Building2 },
      { to: '/platform/health', label: 'Platform Health', icon: HeartPulse },
      { to: '/platform/docker', label: 'Docker', icon: Container },
    ],
  },
  organization: {
    id: 'organization', name: 'Organization Panel', home: '/organization', accent: 'text-cyan-400', workspace: true,
    items: [
      { to: '/organization', label: 'Dashboard', icon: Gauge, show: isWorkspaceAdmin },
      { to: '/organization/profile', label: 'Company Profile', icon: Building2 },
      { to: '/organization/plan', label: 'Plan & Usage', icon: ChartPie, show: (u) => u.organization.permissions.includes('profile') },
      { to: '/organization/workspaces', label: 'Workspaces', icon: Boxes },
      { to: '/organization/members', label: 'Members', icon: UserCog, show: (u) => u.organization.permissions.includes('members') },
      ...sharedPages.slice(0, 2).map(({ path, ...p }) => ({ to: `/organization/${path}`, ...p })),
      { to: '/organization/approvals', label: 'Approval Deadlines', icon: AlarmClock },
      { to: '/organization/integrations', label: 'Integrations', icon: Blocks },
      { to: '/organization/jobs', label: 'Background Jobs', icon: ListChecks, show: isWorkspaceAdmin },
      { to: '/organization/agent', label: 'Agent Actions', icon: Bot, show: isWorkspaceAdmin },
      { to: '/organization/activity', label: 'Activity Log', icon: ScrollText },
    ],
  },
  user: {
    id: 'user', name: 'User Panel', home: '/', accent: 'text-slate-500', workspace: true,
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard },
      { to: '/agent', label: 'AI Agent', icon: Bot },
      { to: '/new-scan', label: 'New Scan', icon: ScanSearch },
      { to: '/repositories', label: 'Repositories', icon: FolderGit2 },
      { to: '/scan-history', label: 'Scan History', icon: History },
      { to: '/vulnerabilities', label: 'Vulnerabilities', icon: Bug },
      { to: '/remediation', label: 'Remediation Center', icon: Wrench },
      { to: '/reports', label: 'Reports', icon: FileBarChart },
      { to: '/pipeline', label: 'Security Pipeline', icon: GitBranch },
      ...sharedPages.map(({ path, ...p }) => ({ to: `/${path}`, ...p, show: readOnly })),
      { to: '/settings', label: 'Settings', icon: Settings },
      { to: '/help', label: 'Help & Docs', icon: HelpCircle },
    ],
  },
};

const within = (pathname: string, path: string) => pathname === path || pathname.startsWith(`${path}/`);
export const panelAt = (pathname: string) => within(pathname, '/platform') ? panels.platform : within(pathname, '/organization') ? panels.organization : panels.user;
export const itemsFor = (panel: Panel, user: Account) => panel.items.filter((i) => !i.show || i.show(user));
/** Pages below an entry, such as one repository, belong to it. */
export const isCurrent = (panel: Panel, item: NavItem, pathname: string) => item.to === panel.home ? pathname === item.to : within(pathname, item.to);
export const panelsFor = (user: Account) => Object.values(panels).filter((p) => mayOpen[p.id](user));
/** Where somebody starts after signing in. */
export const homeOf = (user: Account) => user.platformAdmin ? panels.platform.home : ['Owner', 'Admin'].includes(user.organization.role) ? panels.organization.home : panels.user.home;
