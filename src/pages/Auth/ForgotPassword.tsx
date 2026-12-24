import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/useSubmit';
import { AuthForm, AuthLayout, Field } from './AuthLayout';

export default function ForgotPassword() {
  const { busy, error, run } = useSubmit();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const back = <Link to="/login" className="text-blue-400 hover:text-blue-300">Back to sign in</Link>;

  if (sent) {
    return (
      <AuthLayout title="Check your inbox" subtitle={`If ${email} has a RepoKavach account, a reset link is on its way. It works for one hour.`}>{back}</AuthLayout>
    );
  }
  return (
    <AuthLayout title="Forgot password" subtitle="Enter your email and we will send you a reset link." footer={back}>
      <AuthForm busy={busy} error={error} submitLabel="Send reset link"
        onSubmit={() => run(async () => { await api.post('/auth/forgot', { email }); setSent(true); })}>
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="username" autoFocus />
      </AuthForm>
    </AuthLayout>
  );
}
