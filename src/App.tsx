import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { homeOf } from '@/components/layout/nav';
import { Spinner } from '@/components/common/ui';
import { AppProvider } from '@/context/AppContext';
import { outageTitle, useConnection } from '@/lib/connection';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ToastProvider } from '@/context/ToastContext';
import AcceptInvite from '@/pages/Auth/AcceptInvite';
import { AuthLayout } from '@/pages/Auth/AuthLayout';
import ForgotPassword from '@/pages/Auth/ForgotPassword';
import Login from '@/pages/Auth/Login';
import Register from '@/pages/Auth/Register';
import ResetPassword from '@/pages/Auth/ResetPassword';
import VerifyEmail from '@/pages/Auth/VerifyEmail';

function Gate() {
  const { status, user, retry } = useAuth();
  const { state } = useConnection();
  const location = useLocation();

  if (status === 'loading') {
    return <div className="min-h-screen flex items-center justify-center"><Spinner className="w-6 h-6 text-blue-400" /></div>;
  }
  if (status === 'offline') {
    return (
      <AuthLayout title={state === 'connected' ? 'RepoKavach is unavailable' : outageTitle[state]} subtitle="RepoKavach is reconnecting by itself. This page continues as soon as it works again.">
        <button className="btn-primary w-full" onClick={retry}>Try again</button>
      </AuthLayout>
    );
  }

  const signedIn = status === 'signedIn';
  const asked = (location.state as { from?: string } | null)?.from;
  const from = asked && asked !== '/' ? asked : user ? homeOf(user) : '/';
  const guestOnly = (page: React.ReactNode) => (signedIn ? <Navigate to={from} replace /> : page);
  return (
    <Routes>
      <Route path="/login" element={guestOnly(<Login />)} />
      <Route path="/register" element={guestOnly(<Register />)} />
      <Route path="/forgot-password" element={guestOnly(<ForgotPassword />)} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/accept-invite" element={<AcceptInvite />} />
      {/* The key gives each account and each workspace fresh page state, so nothing of one is ever shown in another. */}
      <Route path="*" element={signedIn ? <AppShell key={`${user?.id}:${user?.workspace.id}`} /> : <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AppProvider>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
            <Gate />
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </AppProvider>
  );
}
