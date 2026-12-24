import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, type SignInResult } from '@/context/AuthContext';
import { api, errorCode } from '@/lib/api';
import { useSubmit } from '@/lib/useSubmit';
import { AuthForm, AuthLayout, Field } from './AuthLayout';

export default function Login() {
  const { signIn } = useAuth();
  const { busy, error, run } = useSubmit();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);

  const submit = () => run(async () => {
    try {
      const { data } = await api.post<SignInResult>('/auth/login', { email, password, ...(needsCode && { code }) });
      signIn(data);
    } catch (err) {
      if (errorCode(err) !== 'two_factor_required') throw err;
      setNeedsCode(true);
    }
  });

  return (
    <AuthLayout title="Sign in" subtitle="Welcome back to your security workspace."
      footer={<>New to RepoKavach? <Link to="/register" className="text-blue-400 hover:text-blue-300">Create a workspace</Link></>}>
      <AuthForm onSubmit={submit} busy={busy} error={error} submitLabel="Sign in">
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="username" autoFocus />
        <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
        {needsCode && (
          <Field label="Authentication code" value={code} onChange={setCode} autoComplete="one-time-code" autoFocus hint="From your authenticator app, or one of your recovery codes." />
        )}
        <p className="text-right"><Link to="/forgot-password" className="text-xs text-blue-400 hover:text-blue-300">Forgot password?</Link></p>
      </AuthForm>
    </AuthLayout>
  );
}
