import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, type SignInResult } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/useSubmit';
import { AuthForm, AuthLayout, Field } from './AuthLayout';

export default function Register() {
  const { signIn } = useAuth();
  const { busy, error, run } = useSubmit();
  const [form, setForm] = useState({ name: '', organization: '', workspace: '', email: '', password: '' });
  const set = (key: keyof typeof form) => (value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <AuthLayout title="Create your organization" subtitle="You will be its Owner and can invite your team later."
      footer={<>Already have an account? <Link to="/login" className="text-blue-400 hover:text-blue-300">Sign in</Link></>}>
      <AuthForm busy={busy} error={error} submitLabel="Create workspace"
        onSubmit={() => run(async () => signIn((await api.post<SignInResult>('/auth/register', form)).data))}>
        <Field label="Full name" value={form.name} onChange={set('name')} autoComplete="name" maxLength={100} autoFocus />
        <Field label="Organization name" value={form.organization} onChange={set('organization')} autoComplete="organization" maxLength={100} hint="Your company." />
        <Field label="Workspace name" value={form.workspace} onChange={set('workspace')} autoComplete="off" maxLength={100} hint="The first team or product. You can add more later." />
        <Field label="Work email" type="email" value={form.email} onChange={set('email')} autoComplete="username" />
        <Field label="Password" type="password" value={form.password} onChange={set('password')} autoComplete="new-password" minLength={10} hint="At least 10 characters." />
      </AuthForm>
    </AuthLayout>
  );
}
