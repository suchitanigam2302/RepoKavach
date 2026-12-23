import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/useSubmit';
import { AuthForm, AuthLayout, Field } from './AuthLayout';

export default function ResetPassword() {
  // The token follows "#", so browsers never send it to a server or in a Referer header.
  const token = useLocation().hash.slice(1);
  const navigate = useNavigate();
  const { retry } = useAuth();
  const { toast } = useToast();
  const { busy, error, setError, run } = useSubmit();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');

  const submit = () => {
    if (password !== repeat) return setError('The two passwords do not match.');
    void run(async () => {
      await api.post('/auth/reset', { token, password });
      toast('success', 'Password changed', 'Sign in with your new password.');
      navigate('/login', { replace: true });
      retry(); // any session in this browser has just ended
    });
  };

  return (
    <AuthLayout title="Choose a new password" subtitle="This signs you out on all your devices."
      footer={<Link to="/forgot-password" className="text-blue-400 hover:text-blue-300">Request a new link</Link>}>
      <AuthForm onSubmit={submit} busy={busy} error={error} submitLabel="Change password">
        <Field label="New password" type="password" value={password} onChange={setPassword} autoComplete="new-password" minLength={10} hint="At least 10 characters." autoFocus />
        <Field label="Repeat new password" type="password" value={repeat} onChange={setRepeat} autoComplete="new-password" />
      </AuthForm>
    </AuthLayout>
  );
}
