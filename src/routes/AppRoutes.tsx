import type { ReactNode } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { itemsFor, mayOpen, panels, type PanelId } from '@/components/layout/nav';
import { useAccount } from '@/context/AuthContext';
import AdminDashboard from '@/pages/Admin/AdminDashboard';
import AgentActions from '@/pages/Admin/AgentActions';
import ApprovalDeadlines from '@/pages/Admin/ApprovalDeadlines';
import { BackgroundJobs } from '@/pages/Admin/BackgroundJobs';
import Docker from '@/pages/Admin/Docker';
import PlatformHealth from '@/pages/Admin/PlatformHealth';
import Agent from '@/pages/Agent/Agent';
import Overview from '@/pages/Overview/Overview';
import NewScan from '@/pages/NewScan/NewScan';
import Repositories from '@/pages/Repositories/Repositories';
import RepositoryDetails from '@/pages/RepositoryDetails/RepositoryDetails';
import ScanHistory from '@/pages/ScanHistory/ScanHistory';
import ScanDetails from '@/pages/ScanDetails/ScanDetails';
import Vulnerabilities from '@/pages/Vulnerabilities/Vulnerabilities';
import Reports from '@/pages/Reports/Reports';
import Pipeline from '@/pages/Pipeline/Pipeline';
import Policies from '@/pages/Policies/Policies';
import BuildServers from '@/pages/Integrations/BuildServers';
import Github from '@/pages/Integrations/Github';
import GithubCallback from '@/pages/Integrations/GithubCallback';
import Integrations from '@/pages/Integrations/Integrations';
import Organization from '@/pages/Organization/Organization';
import PlanPage from '@/pages/Organization/Plan';
import Organizations from '@/pages/Platform/Organizations';
import PlatformOrganization from '@/pages/Platform/PlatformOrganization';
import Team from '@/pages/Team/Team';
import Settings from '@/pages/Settings/Settings';
import RemediationCenter from '@/pages/RemediationCenter/RemediationCenter';
import ActivityLog from '@/pages/ActivityLog/ActivityLog';
import Help from '@/pages/Help/Help';

/** Keeps others out of a panel, and out of its pages that they may not use. The API checks again on every request. */
function PanelOnly({ id }: { id: PanelId }) {
  return mayOpen[id](useAccount()) ? <Outlet /> : <Navigate to="/" replace />;
}
function Permitted({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const panel = panels.organization;
  const items = itemsFor(panel, useAccount());
  return items.some((i) => i.to === pathname) ? children : <Navigate to={items[0]!.to} replace />;
}

/** A page of the organization panel for those who can open it, and to read here for the others. Old links lead to the right one. */
function Shared({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  return mayOpen.organization(useAccount()) ? <Navigate to={`/organization${pathname}${search}`} replace /> : children;
}

/** The admin panel was split into the other two. */
function FromAdmin() {
  const { pathname } = useLocation();
  const page = pathname.slice('/admin'.length);
  return <Navigate to={page === '/health' || page === '/docker' ? `/platform${page}` : `/organization${page}`} replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Overview />} />
      <Route path="/agent" element={<Agent />} />
      <Route path="/new-scan" element={<NewScan />} />
      <Route path="/repositories" element={<Repositories />} />
      <Route path="/repositories/:repoId" element={<RepositoryDetails />} />
      <Route path="/scan-history" element={<ScanHistory />} />
      <Route path="/scans/:scanId" element={<ScanDetails />} />
      <Route path="/vulnerabilities" element={<Vulnerabilities />} />
      <Route path="/remediation" element={<RemediationCenter />} />
      <Route path="/reports" element={<Reports />} />
      <Route path="/pipeline" element={<Pipeline />} />
      <Route path="/team" element={<Shared><Team /></Shared>} />
      <Route path="/policies" element={<Shared><Policies /></Shared>} />
      <Route path="/integrations" element={<Shared><Integrations /></Shared>} />
      <Route path="/integrations/github" element={<Shared><Github /></Shared>} />
      <Route path="/integrations/ci" element={<Shared><BuildServers /></Shared>} />
      <Route path="/activity" element={<Shared><ActivityLog /></Shared>} />
      <Route path="/github/callback" element={<GithubCallback />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/help" element={<Help />} />

      <Route path="/organization" element={<PanelOnly id="organization" />}>
        <Route index element={<Permitted><AdminDashboard /></Permitted>} />
        <Route path="profile" element={<Organization section="profile" />} />
        <Route path="plan" element={<Permitted><PlanPage /></Permitted>} />
        <Route path="workspaces" element={<Organization section="workspaces" />} />
        <Route path="members" element={<Permitted><Organization section="members" /></Permitted>} />
        <Route path="team" element={<Team />} />
        <Route path="policies" element={<Policies />} />
        <Route path="approvals" element={<ApprovalDeadlines />} />
        <Route path="integrations" element={<Integrations />} />
        <Route path="integrations/github" element={<Github />} />
        <Route path="integrations/ci" element={<BuildServers />} />
        <Route path="jobs" element={<Permitted><BackgroundJobs /></Permitted>} />
        <Route path="agent" element={<Permitted><AgentActions /></Permitted>} />
        <Route path="activity" element={<ActivityLog />} />
        <Route path="*" element={<Navigate to="/organization" replace />} />
      </Route>

      <Route path="/platform" element={<PanelOnly id="platform" />}>
        <Route index element={<Navigate to="/platform/organizations" replace />} />
        <Route path="organizations" element={<Organizations />} />
        <Route path="organizations/:id" element={<PlatformOrganization />} />
        <Route path="health" element={<PlatformHealth />} />
        <Route path="docker" element={<Docker />} />
        <Route path="*" element={<Navigate to="/platform" replace />} />
      </Route>

      <Route path="/admin/*" element={<FromAdmin />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
