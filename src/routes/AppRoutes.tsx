import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { useAccount } from '@/context/AuthContext';
import AdminDashboard from '@/pages/Admin/AdminDashboard';
import AgentActions from '@/pages/Admin/AgentActions';
import ApprovalDeadlines from '@/pages/Admin/ApprovalDeadlines';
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
import Github from '@/pages/Integrations/Github';
import GithubCallback from '@/pages/Integrations/GithubCallback';
import Integrations from '@/pages/Integrations/Integrations';
import Team from '@/pages/Team/Team';
import Settings from '@/pages/Settings/Settings';
import RemediationCenter from '@/pages/RemediationCenter/RemediationCenter';
import ActivityLog from '@/pages/ActivityLog/ActivityLog';
import Help from '@/pages/Help/Help';

/** Keeps others out of the admin pages. The API checks the role again on every request. */
function AdminOnly() {
  return useAccount().role === 'Admin' ? <Outlet /> : <Navigate to="/" replace />;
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
      <Route path="/reports" element={<Reports />} />
      <Route path="/pipeline" element={<Pipeline />} />
      <Route path="/policies" element={<Policies />} />
      <Route path="/integrations" element={<Integrations />} />
      <Route path="/integrations/github" element={<Github />} />
      <Route path="/github/callback" element={<GithubCallback />} />
      <Route path="/team" element={<Team />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/remediation" element={<RemediationCenter />} />
      <Route path="/activity" element={<ActivityLog />} />
      <Route path="/help" element={<Help />} />
      <Route path="/admin" element={<AdminOnly />}>
        <Route index element={<AdminDashboard />} />
        <Route path="health" element={<PlatformHealth />} />
        <Route path="docker" element={<Docker />} />
        <Route path="team" element={<Team />} />
        <Route path="policies" element={<Policies />} />
        <Route path="approvals" element={<ApprovalDeadlines />} />
        <Route path="integrations" element={<Integrations />} />
        <Route path="integrations/github" element={<Github />} />
        <Route path="agent" element={<AgentActions />} />
        <Route path="activity" element={<ActivityLog />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
