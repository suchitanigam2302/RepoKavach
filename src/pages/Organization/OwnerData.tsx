import { useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { Modal, Spinner } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { OrganizationInfo } from '@/data/types';
import { api, download } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { useSubmit } from '@/lib/useSubmit';
import { Field } from '@/pages/Auth/AuthLayout';

/** For Owners: take all data along, or delete the organization. */
export function OwnerData({ organization, onChanged }: { organization: OrganizationInfo; onChanged: () => Promise<void> }) {
  const { timezone } = useAccount().preferences;
  const { toast } = useToast();
  const { busy: stopping, act } = useAction();
  const { busy, error, setError, run } = useSubmit();
  const [dialog, setDialog] = useState<'export' | 'delete' | null>(null);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const open = (d: typeof dialog) => { setPassword(''); setName(''); setError(''); setDialog(d); };

  const submit = () => run(async () => {
    if (dialog === 'export') await download('/organization/export', { currentPassword: password });
    else {
      await api.post('/organization/deletion', { currentPassword: password, name });
      toast('info', 'The organization will be deleted', 'Every Owner was told by email and can still stop it.');
      await onChanged();
    }
    setDialog(null);
  });
  const stop = () => act(async () => { await api.delete('/organization/deletion'); toast('success', 'The organization stays', organization.name); await onChanged(); });

  const row = 'flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 rounded-lg border';
  return (
    <div className="space-y-3 pt-5 border-t border-white/[0.05]">
      <div className={`${row} bg-white/[0.02] border-white/[0.04]`}>
        <div className="flex-1 min-w-[220px]">
          <p className="text-sm font-medium text-white">Export all data</p>
          <p className="text-xs text-slate-500">One JSON file with every workspace, member, repository, scan, finding, pipeline, policy and activity entry. Without passwords, keys and unshared personal repositories.</p>
        </div>
        <button className="btn-secondary !py-2 text-xs" onClick={() => open('export')}><Download className="w-3.5 h-3.5" /> Export</button>
      </div>
      <div className={`${row} bg-red-500/[0.04] border-red-500/20`}>
        <div className="flex-1 min-w-[220px]">
          <p className="text-sm font-medium text-white">Delete organization</p>
          <p className="text-xs text-slate-500">{organization.deleteAt ? `Everything is deleted on ${formatDate(organization.deleteAt, timezone)}. Until then it works as usual.` : 'Deletes every workspace with all its data after 7 days. Until then every Owner can stop it.'}</p>
        </div>
        {organization.deleteAt ? <button className="btn-primary !py-2 text-xs" disabled={stopping} onClick={stop}>Keep the organization</button>
          : <button className="btn-danger !py-2 text-xs" onClick={() => open('delete')}><Trash2 className="w-3.5 h-3.5" /> Delete</button>}
      </div>
      <Modal open={dialog !== null} onClose={() => setDialog(null)} title={dialog === 'export' ? 'Export all data' : `Delete ${organization.name}?`}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <p className="text-sm text-slate-300">{dialog === 'export' ? 'The file contains the names and email addresses of your members and every open vulnerability. Keep it safe. The export is recorded in every activity log.'
            : 'In 7 days, all workspaces, repositories, scans, findings, reports and activity logs are deleted for good, for everybody. The members keep their accounts. Export the data first if you may need it.'}</p>
          {dialog === 'delete' && <Field label={`Type ${organization.name} to confirm`} value={name} onChange={setName} autoComplete="off" autoFocus />}
          <Field label="Current password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
          {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
          <div className="flex justify-end gap-3">
            <button type="button" className="btn-secondary" onClick={() => setDialog(null)}>Cancel</button>
            <button className={dialog === 'export' ? 'btn-primary' : 'btn-danger'} disabled={busy || (dialog === 'delete' && name !== organization.name)}>{busy && <Spinner />} {dialog === 'export' ? 'Export' : 'Delete in 7 days'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
