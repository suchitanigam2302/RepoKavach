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
  const [organization, setOrganization] = useState('');
  const [homeless, setHomeless] = useState(false); // removed from their last workspace

  const submit = () => run(async () => {
    try {
      const { data } = await api.post<SignInResult>('/auth/login', { email, password, ...(needsCode && { code }), ...(homeless && organization.trim() && { organization }) });
      signIn(data);
    } catch (err) {
      if (errorCode(err) === 'two_factor_required') { setNeedsCode(true); return; }
      if (errorCode(err) === 'no_workspace') setHomeless(true);
      throw err;
    }
  });

  return (
    <AuthLayout title="Sign in" subtitle="Welcome back to your security workspace."
      footer={<>New to RepoKavach? <Link to="/register" className="text-blue-400 hover:text-blue-300">Create an organization</Link></>}>
      <AuthForm onSubmit={submit} busy={busy} error={error} submitLabel="Sign in">
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="username" autoFocus />
        <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
        {needsCode && (
          <Field label="Authentication code" value={code} onChange={setCode} autoComplete="one-time-code" autoFocus hint="From your authenticator app, or one of your recovery codes." />
        )}
        {homeless && <Field label="New organization" value={organization} onChange={setOrganization} autoComplete="organization" maxLength={100} autoFocus hint={`Enter a name to create your own organization.${needsCode ? ' You also need a new authentication code.' : ''}`} />}
        <p className="text-right"><Link to="/forgot-password" className="text-xs text-blue-400 hover:text-blue-300">Forgot password?</Link></p>
      </AuthForm>
    </AuthLayout>
  );
}
