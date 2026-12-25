import { useState } from 'react';
import {
  Bell, Palette, LogOut, Monitor, Moon, Sun,
  CheckCircle2,
} from 'lucide-react';
import { PageHeader, ConfirmDialog, Tabs } from '@/components/common/ui';
import { mayOpen } from '@/components/layout/nav';
import { Toggle, Select } from '@/components/common/controls';
import { useAccount, useAuth, type Account } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { api, errorMessage } from '@/lib/api';
import { initialsOf } from '@/lib/format';
import { Labeled, SaveRow, SectionHeader } from './parts';
import { ApprovalsTab } from './ApprovalsTab';
import { SecurityTab } from './SecurityTab';

export default function Settings() {
  const { toast } = useToast();
  const user = useAccount();
  const { setUser, signOut } = useAuth();
  const [tab, setTab] = useState('profile');
  const [logoutOpen, setLogoutOpen] = useState(false);

  const [profile, setProfile] = useState({ name: user.name, email: user.email, title: user.title });
  const [currentPassword, setCurrentPassword] = useState('');
  const [prefs, setPrefs] = useState(user.preferences);
  const [saving, setSaving] = useState(false);
  const notifications = user.preferences.notify;
  const emailChanged = profile.email.trim().toLowerCase() !== user.email;

  const save = async (path: string, body: object, title: string, message: string, type: 'success' | 'info' = 'success') => {
    setSaving(true);
    try {
      setUser((await api.patch<Account>(path, body)).data);
      toast(type, title, message);
      return true;
    } catch (err) {
      toast('error', 'Could not save', errorMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveProfile = async () => {
    const body = { ...profile, ...(emailChanged && { currentPassword }) };
    if (await save('/me', body, 'Profile saved', 'Your account details have been updated.')) { setCurrentPassword(''); }
  };

  return (
    <div className="max-w-4xl">
      <PageHeader breadcrumb={['Dashboard', 'Settings']} title="Settings" subtitle="Manage your profile, preferences and account security." />

      <div className="glass-panel overflow-hidden">
        <div className="px-5 pt-1">
          <Tabs
            tabs={[
              { id: 'profile', label: 'Profile' },
              { id: 'notifications', label: 'Notifications' },
              { id: 'security', label: 'Security' },
              { id: 'preferences', label: 'Preferences' },
              ...(mayOpen.organization(user) ? [] : [{ id: 'approvals', label: 'Approvals' }]), // set in the organization panel, and to read here for the others
            ]}
            active={tab}
            onChange={setTab}
          />
        </div>

        {tab === 'profile' && (
          <div className="p-6 space-y-5">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-full bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center text-xl font-bold text-pure">
                {initialsOf(user.name)}
              </div>
              <div>
                <p className="text-sm font-semibold text-white">{user.name}</p>
                <p className="text-xs text-slate-500">{user.title || user.role} · {user.organization.name} · {user.workspace.name}</p>
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Labeled label="Full name">
                <input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} className="input-field" />
              </Labeled>
              <Labeled label="Email">
                <input value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} className="input-field" />
              </Labeled>
              <Labeled label="Job title">
                <input value={profile.title} onChange={(e) => setProfile({ ...profile, title: e.target.value })} className="input-field" />
              </Labeled>
              <Labeled label="Language">
                <Select value="en" onChange={() => {}} options={[{ value: 'en', label: 'English' }]} />
              </Labeled>
              {user.pendingEmail && user.emailVerified && <p className="sm:col-span-2 text-xs text-yellow-400">Your address changes to {user.pendingEmail} once you open the link we sent there. Until then {user.email} stays in use.</p>}
              {emailChanged && (
                <Labeled label="Current password (needed to change your email)">
                  <input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="input-field" />
                </Labeled>
              )}
            </div>
            <SaveRow onSave={saveProfile} disabled={saving || !profile.name.trim() || (emailChanged && !currentPassword)} />
          </div>
        )}

        {tab === 'notifications' && (
          <div className="p-6 space-y-3">
            <SectionHeader icon={Bell} title="Notification preferences" desc="Choose which events trigger a notification." />
            {([
              ['critical', 'Critical vulnerability alerts', 'Email me when a scan finds new critical problems.'],
              ['digest', 'Daily digest', 'Summary of all scan activity by email each day after 09:00 UTC.'],
              ['pipeline', 'Pipeline results', 'Email me when a scan fails its policies or cannot finish.'],
              ['approvals', 'Approval reminders', 'Email me about approvals that are pending, overdue or escalated to me.'],
              ['weekly', 'Weekly posture report', 'Summary by email every Monday.'],
            ] as const).map(([key, title, desc]) => (
              <div key={key} className="flex items-center gap-4 px-4 py-3.5 rounded-lg bg-white/[0.02] border border-white/[0.04]">
                <div className="flex-1">
                  <p className="text-sm font-medium text-white">{title}</p>
                  <p className="text-xs text-slate-500">{desc}</p>
                </div>
                <Toggle
                  checked={notifications[key] !== false}
                  onChange={(v) => {
                    void save('/me/preferences', { notify: { [key]: v } }, 'Preference updated', `${title} ${v ? 'enabled' : 'disabled'}.`, 'info');
                  }}
                />
              </div>
            ))}
          </div>
        )}

        {tab === 'security' && <SecurityTab />}
        {tab === 'approvals' && <ApprovalsTab />}

        {tab === 'preferences' && (
          <div className="p-6 space-y-5">
            <SectionHeader icon={Palette} title="Theme & appearance" desc="System follows the light or dark setting of this device." />
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-2">Theme</label>
              <div className="grid grid-cols-3 gap-3">
                {([
                  ['dark', Moon, 'Dark'],
                  ['system', Monitor, 'System'],
                  ['light', Sun, 'Light'],
                ] as const).map(([id, Icon, label]) => (
                  <button
                    key={id}
                    disabled={saving}
                    aria-pressed={user.preferences.theme === id}
                    onClick={() => void save('/me/preferences', { theme: id }, 'Theme updated', `${label} theme is active.`, 'info')}
                    className={`flex flex-col items-center gap-2 px-4 py-5 rounded-lg border transition-all ${
                      user.preferences.theme === id
                        ? 'border-blue-500/50 bg-blue-500/[0.06] text-blue-300'
                        : 'border-white/[0.06] bg-white/[0.02] text-slate-400 hover:border-white/[0.12]'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-xs font-medium">{label}</span>
                    {user.preferences.theme === id && <CheckCircle2 className="w-3.5 h-3.5 text-blue-400" />}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Labeled label="Layout density">
                <Select
                  value={prefs.density}
                  onChange={(v) => { setPrefs((p) => ({ ...p, density: v as typeof p.density })); }}
                  options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]}
                />
              </Labeled>
              <Labeled label="Timezone">
                <Select
                  value={prefs.timezone}
                  onChange={(v) => setPrefs((p) => ({ ...p, timezone: v as typeof p.timezone }))}
                  options={[{ value: 'Local', label: "This device's time" }, { value: 'UTC', label: 'UTC' }, { value: 'CET', label: 'CET (Berlin)' }, { value: 'EST', label: 'EST (New York)' }]}
                />
              </Labeled>
            </div>
            <SaveRow disabled={saving} onSave={() => save('/me/preferences', { density: prefs.density, timezone: prefs.timezone }, 'Preferences saved', 'Your display settings have been updated.')} />
          </div>
        )}
      </div>

      <div className="glass-panel p-6 mt-6 border-red-500/20">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <LogOut className="w-4 h-4 text-red-400" /> Sign out
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">End your session on this device.</p>
          </div>
          <button className="btn-danger" onClick={() => setLogoutOpen(true)}>Log out</button>
        </div>
      </div>

      <ConfirmDialog
        open={logoutOpen}
        onClose={() => setLogoutOpen(false)}
        onConfirm={() => { setLogoutOpen(false); signOut().catch((err) => toast('error', 'Could not sign out', errorMessage(err))); }}
        title="Log out of RepoKavach?"
        message="You will be returned to the sign-in screen. Any unsaved dashboard filters will be cleared."
        confirmLabel="Log out"
        danger
      />
    </div>
  );
}
