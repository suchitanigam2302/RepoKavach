import { MailWarning, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAccount } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useAction } from '@/lib/useAction';

const box = 'mx-4 lg:mx-6 mt-4 flex flex-wrap items-center gap-3 px-4 py-3 rounded-lg border';

/** What the person has to know on every page: an address that is not confirmed, or an organization that is about to be deleted. */
export function AccountBanner() {
  const { email, emailVerified, pendingEmail, organization, preferences: { timezone } } = useAccount();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const send = () => act(async () => { await api.post('/me/verification'); toast('success', 'Email sent', `Open the link we sent to ${pendingEmail ?? email}.`); });
  return (
    <>
      {!emailVerified && (
        <div role="alert" className={`${box} bg-yellow-500/10 border-yellow-500/30`}>
          <MailWarning className="w-5 h-5 shrink-0 text-yellow-400" />
          <p className="text-sm text-slate-300 flex-1 min-w-[220px]"><span className="font-semibold text-white">Confirm your email address.</span> Open the link we sent to {pendingEmail ?? email}. Until then you can look around, but not change or start anything. Wrong address? Change it in <Link to="/settings" className="text-blue-400 hover:underline">Settings</Link>.</p>
          <button className="btn-secondary !py-2 text-xs" disabled={busy} onClick={send}>Send again</button>
        </div>
      )}
      {organization.deleteAt && (
        <div role="alert" className={`${box} bg-red-500/10 border-red-500/30`}>
          <Trash2 className="w-5 h-5 shrink-0 text-red-400" />
          <p className="text-sm text-slate-300 flex-1 min-w-[220px]"><span className="font-semibold text-white">{organization.name} will be deleted on {formatDate(organization.deleteAt, timezone)}.</span> {organization.role === 'Owner' ? <>You can stop this in the <Link to="/organization/profile" className="text-blue-400 hover:underline">Company Profile</Link>.</> : 'An Owner of the organization can stop this.'}</p>
        </div>
      )}
    </>
  );
}
