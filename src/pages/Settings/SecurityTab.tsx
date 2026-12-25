import { useState } from 'react';
import { Lock } from 'lucide-react';
import { Modal, Spinner } from '@/components/common/ui';
import { Toggle } from '@/components/common/controls';
import { useAccount, useAuth, type Account } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Field } from '@/pages/Auth/AuthLayout';
import { api, errorMessage } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useSubmit } from '@/lib/useSubmit';
import { DeleteAccount } from './DeleteAccount';
import { SectionHeader } from './parts';

type Dialog = 'password' | 'enable' | 'scan' | 'codes' | 'disable' | null;

const titles: Record<Exclude<Dialog, null>, string> = {
  password: 'Change password',
  enable: 'Turn on two-factor authentication',
  scan: 'Scan the QR code',
  codes: 'Save your recovery codes',
  disable: 'Turn off two-factor authentication',
};

export function SecurityTab() {
  const user = useAccount();
  const { setUser } = useAuth();
  const { toast } = useToast();
  const { busy, error, setError, run } = useSubmit();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState({ secret: '', qr: '' });
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

  const open = (d: Dialog) => { setCurrent(''); setNext(''); setCode(''); setError(''); setDialog(d); };
  const close = () => { open(null); setSetup({ secret: '', qr: '' }); setRecoveryCodes([]); };
  const reload = async () => setUser((await api.get<Account>('/me')).data);

  const submit = () => run(async () => {
    if (dialog === 'password') {
      await api.post('/me/password', { currentPassword: current, newPassword: next });
      close();
      toast('success', 'Password changed', 'Your other devices have been signed out.');
      await reload();
    } else if (dialog === 'enable') {
      setSetup((await api.post('/me/2fa/setup', { currentPassword: current })).data);
      open('scan');
    } else if (dialog === 'scan') {
      setRecoveryCodes((await api.post<{ recoveryCodes: string[] }>('/me/2fa/enable', { code })).data.recoveryCodes);
      open('codes');
      await reload();
    } else if (dialog === 'disable') {
      await api.post('/me/2fa/disable', { currentPassword: current, code });
      close();
      toast('info', 'Two-factor authentication is off');
      await reload();
    }
  });

  const setAlerts = async (sessionAlerts: boolean) => {
    try {
      setUser((await api.patch<Account>('/me/preferences', { sessionAlerts })).data);
      toast('info', 'Security setting updated', `New device alerts ${sessionAlerts ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      toast('error', 'Could not save', errorMessage(err));
    }
  };

  const row = 'flex items-center gap-4 px-4 py-3.5 rounded-lg bg-white/[0.02] border border-white/[0.04]';
  return (
    <div className="p-6 space-y-3">
      <SectionHeader icon={Lock} title="Security settings" desc="Protect your account with additional controls." />
      <div className={row}>
        <div className="flex-1">
          <p className="text-sm font-medium text-white">Two-factor authentication</p>
          <p className="text-xs text-slate-500">Require a verification code from an authenticator app at sign-in.</p>
        </div>
        <Toggle checked={user.twoFactorEnabled} onChange={(on) => open(on ? 'enable' : 'disable')} />
      </div>
      <div className={row}>
        <div className="flex-1">
          <p className="text-sm font-medium text-white">New device alerts</p>
          <p className="text-xs text-slate-500">Email me when a new device signs in to my account.</p>
        </div>
        <Toggle checked={user.preferences.sessionAlerts} onChange={setAlerts} />
      </div>
      <div className={`${row} justify-between`}>
        <div>
          <p className="text-sm font-medium text-white">Password</p>
          <p className="text-xs text-slate-500">Last changed: {timeAgo(user.passwordChangedAt)}</p>
        </div>
        <button className="btn-secondary !py-2 text-xs" onClick={() => open('password')}>Change password</button>
      </div>

      <DeleteAccount />

      <Modal open={dialog !== null} onClose={close} title={dialog ? titles[dialog] : ''}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (dialog === 'codes') close(); else void submit(); }}>
          {(dialog === 'password' || dialog === 'enable' || dialog === 'disable') && (
            <Field label="Current password" type="password" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus />
          )}
          {dialog === 'password' && (
            <Field label="New password" type="password" value={next} onChange={setNext} autoComplete="new-password" minLength={10} hint="At least 10 characters." />
          )}
          {dialog === 'scan' && (
            <>
              <img src={setup.qr} alt="QR code for your authenticator app" className="mx-auto rounded-lg" width={180} height={180} />
              <p className="text-xs text-slate-400 text-center">Or enter this key: <span className="font-mono text-slate-200 break-all">{setup.secret}</span></p>
            </>
          )}
          {(dialog === 'scan' || dialog === 'disable') && <Field label="Authentication code" value={code} onChange={setCode} autoComplete="one-time-code" />}
          {dialog === 'codes' && (
            <>
              <p className="text-sm text-slate-400">Each code signs you in once if you lose your authenticator app. They are not shown again.</p>
              <pre className="grid grid-cols-2 gap-2 p-4 rounded-lg bg-surface-950/80 border border-white/[0.05] font-mono text-xs text-emerald-300">
                {recoveryCodes.map((c) => <span key={c}>{c}</span>)}
              </pre>
            </>
          )}
          {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
          <div className="flex justify-end gap-3 pt-2">
            {dialog !== 'codes' && <button type="button" className="btn-secondary" onClick={close}>Cancel</button>}
            <button type="submit" className="btn-primary" disabled={busy}>{busy && <Spinner />} {dialog === 'codes' ? 'I saved them' : 'Continue'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
