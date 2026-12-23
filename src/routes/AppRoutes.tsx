import { Navigate, Route, Routes } from 'react-router-dom';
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
import Integrations from '@/pages/Integrations/Integrations';
import Team from '@/pages/Team/Team';
import Settings from '@/pages/Settings/Settings';
import RemediationCenter from '@/pages/RemediationCenter/RemediationCenter';
import ActivityLog from '@/pages/ActivityLog/ActivityLog';
import Help from '@/pages/Help/Help';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Overview />} />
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
      <Route path="/team" element={<Team />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/remediation" element={<RemediationCenter />} />
      <Route path="/activity" element={<ActivityLog />} />
      <Route path="/help" element={<Help />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
