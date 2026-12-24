import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Spinner } from '@/components/common/ui';
import { useAuth, type SignInResult } from '@/context/AuthContext';
import { api, errorCode, errorMessage } from '@/lib/api';
import { useSubmit } from '@/lib/useSubmit';
import { AuthForm, AuthLayout, Field } from './AuthLayout';

interface Preview { name: string; email: string; role: string; workspace: string }

export default function AcceptInvite() {
  const token = useLocation().hash.slice(1);
  const navigate = useNavigate();
  const { signIn } = useAuth();
  const { busy, error, run } = useSubmit();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);

  useEffect(() => {
    api.post<Preview>('/auth/invite/preview', { token })
      .then(({ data }) => { setPreview(data); setName(data.name); })
      .catch((err) => setProblem(errorMessage(err)));
  }, [token]);

  if (!preview) {
    return (
      <AuthLayout title="Invitation" subtitle={problem || 'Checking your invitation…'}>
        {problem ? <Link to="/login" className="text-sm text-blue-400 hover:text-blue-300">Go to sign in</Link> : <Spinner className="w-5 h-5 text-blue-400" />}
      </AuthLayout>
    );
  }

  const submit = () => run(async () => {
    try {
      const { data } = await api.post<SignInResult>('/auth/invite/accept', { token, name, password, ...(needsCode && { code }) });
      signIn(data);
      navigate('/', { replace: true });
    } catch (err) {
      if (errorCode(err) === 'two_factor_required') setNeedsCode(true);
      throw err;
    }
  });

  return (
    <AuthLayout title={`Join ${preview.workspace}`} subtitle={`You were invited as ${preview.role} with ${preview.email}.`}>
      <AuthForm onSubmit={submit} busy={busy} error={error} submitLabel="Join workspace">
        <Field label="Full name" value={name} onChange={setName} autoComplete="name" maxLength={100} />
        <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete="new-password" hint="At least 10 characters. If you already have a RepoKavach account, enter its password." autoFocus />
        {needsCode && <Field label="Authentication code" value={code} onChange={setCode} autoComplete="one-time-code" />}
      </AuthForm>
    </AuthLayout>
  );
}
