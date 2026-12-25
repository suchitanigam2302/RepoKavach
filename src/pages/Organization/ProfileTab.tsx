import { useState } from 'react';
import { Select } from '@/components/common/controls';
import { useAccount, useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { companySizes, type OrganizationInfo } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { OwnerData } from './OwnerData';
import { Labeled, SaveRow } from '@/pages/Settings/parts';

export function ProfileTab({ base = '/organization', organization, canManage, onSaved }: { base?: string; organization: OrganizationInfo; canManage: boolean; onSaved: () => Promise<void> }) {
  const { refreshUser } = useAuth();
  const { timezone } = useAccount().preferences;
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [name, setName] = useState(organization.name);
  const [profile, setProfile] = useState(organization.profile);
  const text = (key: Exclude<keyof typeof profile, 'size'>, maxLength: number, placeholder = '') =>
    <input aria-label={key} disabled={!canManage} maxLength={maxLength} placeholder={canManage ? placeholder : ''} value={profile[key]} onChange={(e) => setProfile({ ...profile, [key]: e.target.value })} className="input-field disabled:opacity-60" />;

  const save = () => act(async () => {
    await api.patch(base, { name, profile });
    toast('success', 'Company profile saved', name);
    await Promise.all([onSaved(), refreshUser()]);
  });

  return (
    <div className="p-6 space-y-5 max-w-4xl">
      <div className="grid sm:grid-cols-2 gap-4">
        <Labeled label="Company name"><input aria-label="Company name" disabled={!canManage} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className="input-field disabled:opacity-60" /></Labeled>
        <Labeled label="Website">{text('website', 300, 'https://company.com')}</Labeled>
        <Labeled label="Industry">{text('industry', 100)}</Labeled>
        <Labeled label="Company size">
          <Select label="Company size" disabled={!canManage} value={profile.size} onChange={(v) => setProfile({ ...profile, size: v as typeof profile.size })}
            options={[{ value: '', label: 'Not given' }, ...companySizes.map((s) => ({ value: s, label: `${s} people` }))]} />
        </Labeled>
        <Labeled label="Country">{text('country', 100)}</Labeled>
        <Labeled label="Security contact (email)">{text('contactEmail', 254, 'security@company.com')}</Labeled>
      </div>
      <Labeled label="Description">
        <textarea aria-label="Description" disabled={!canManage} maxLength={1000} rows={3} value={profile.description} onChange={(e) => setProfile({ ...profile, description: e.target.value })} className="input-field disabled:opacity-60" />
      </Labeled>
      <p className="text-xs text-slate-500">Created {formatDate(organization.createdAt, timezone, false)}.{!canManage && ' You need the permission to edit the company profile to change this.'}</p>
      {canManage && <SaveRow onSave={() => void save()} disabled={busy || !name.trim()} />}
      {base === '/organization' && organization.role === 'Owner' && <OwnerData organization={organization} onChanged={async () => { await Promise.all([onSaved(), refreshUser()]); }} />}
    </div>
  );
}
