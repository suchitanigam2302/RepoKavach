import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Spinner } from '@/components/common/ui';
import { useAuth } from '@/context/AuthContext';
import { api, errorMessage } from '@/lib/api';
import { AuthLayout } from './AuthLayout';

export default function VerifyEmail() {
  // The token follows "#", so browsers never send it to a server or in a Referer header.
  const token = useLocation().hash.slice(1);
  const { status, refreshUser } = useAuth();
  const [result, setResult] = useState<'waiting' | 'done' | string>('waiting');
  const asked = useRef(false); // the link works once
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    api.post('/auth/verify', { token }).then(() => setResult('done'), (err) => setResult(errorMessage(err)));
  }, [token]);
  const signedIn = status === 'signedIn';
  useEffect(() => { if (result === 'done' && signedIn) refreshUser().catch(() => {}); }, [result, signedIn, refreshUser]);

  if (result === 'waiting') return <AuthLayout title="Confirming your email address" subtitle="One moment."><Spinner className="w-5 h-5 text-blue-400" /></AuthLayout>;
  return (
    <AuthLayout title={result === 'done' ? 'Email address confirmed' : 'This link did not work'} subtitle={result === 'done' ? 'Everything in RepoKavach is open to you now.' : result}>
      <Link to={signedIn ? '/' : '/login'} className="btn-primary w-full">{signedIn ? 'Continue' : 'Sign in'}</Link>
    </AuthLayout>
  );
}
