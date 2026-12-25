import { useState } from 'react';
import { Modal, Spinner } from '@/components/common/ui';
import { useAccount, useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { useSubmit } from '@/lib/useSubmit';
import { Field } from '@/pages/Auth/AuthLayout';

/** Deletes the account of the signed-in person, after showing what goes with it and what stands in the way. */
export function DeleteAccount() {
  const { twoFactorEnabled } = useAccount();
  const { retry } = useAuth();
  const { toast } = useToast();
  const { busy: checking, act } = useAction();
  const { busy, error, setError, run } = useSubmit();
  const [found, setFound] = useState<{ problems: string[]; organizations: string[] } | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');

  const open = () => act(async () => { setPassword(''); setCode(''); setError(''); setFound((await api.get('/me/deletion')).data); });
  const remove = () => run(async () => {
    await api.delete('/me', { data: { currentPassword: password, ...(twoFactorEnabled && { code }) } });
    toast('info', 'Your account was deleted');
    retry(); // the session ended with it
  });

  return (
    <>
      <div className="flex items-center gap-4 px-4 py-3.5 rounded-lg bg-red-500/[0.04] border border-red-500/20 justify-between">
        <div>
          <p className="text-sm font-medium text-white">Delete account</p>
          <p className="text-xs text-slate-500">Removes you from every organization, for good.</p>
        </div>
        <button className="btn-danger !py-2 text-xs" disabled={checking} onClick={open}>Delete my account</button>
      </div>
      <Modal open={found !== null} onClose={() => setFound(null)} title={found?.problems.length ? 'Your account cannot be deleted yet' : 'Delete your account?'}>
        {found?.problems.length ? (
          <ul className="list-disc pl-4 space-y-2 text-sm text-slate-300">{found.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void remove(); }}>
            <p className="text-sm text-slate-300">This happens at once and cannot be undone. Your account, your GitHub connection, your unshared repositories and your chats with the agent are deleted. Your name stays in activity logs and in approvals, so that others can still understand past decisions.</p>
            {Boolean(found?.organizations.length) && <p role="alert" className="text-sm text-red-400">You are the only member of {found!.organizations.join(', ')}. Everything in {found!.organizations.length === 1 ? 'it' : 'them'} is deleted too: repositories, scans, findings and reports.</p>}
            <Field label="Current password" type="password" value={password} onChange={setPassword} autoComplete="current-password" autoFocus />
            {twoFactorEnabled && <Field label="Authenticator or recovery code" value={code} onChange={setCode} autoComplete="one-time-code" />}
            {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-secondary" onClick={() => setFound(null)}>Cancel</button>
              <button className="btn-danger" disabled={busy}>{busy && <Spinner />} Delete everything</button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
