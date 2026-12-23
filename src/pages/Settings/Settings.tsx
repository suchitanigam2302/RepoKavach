import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  UserCircle, Bell, Lock, Palette, LogOut, Monitor, Moon, Sun,
  CheckCircle2,
} from 'lucide-react';
import { PageHeader, ConfirmDialog, Tabs } from '@/components/common/ui';
import { Toggle, Select } from '@/components/common/controls';
import { useToast } from '@/context/ToastContext';

export default function Settings() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [tab, setTab] = useState('profile');
  const [logoutOpen, setLogoutOpen] = useState(false);

  const [profile, setProfile] = useState({ name: 'Ava Martinez', email: 'ava@osec.dev', title: 'Security Admin' });
  const [notifications, setNotifications] = useState({ critical: true, digest: true, pipeline: false, weekly: true });
  const [prefs, setPrefs] = useState({ theme: 'dark', density: 'comfortable', timezone: 'UTC' });
  const [security, setSecurity] = useState({ twoFactor: true, sessionAlerts: false });

  return (
    <div className="max-w-4xl">
      <PageHeader breadcrumb={['Dashboard', 'Settings']} title="Settings" subtitle="Manage your profile, preferences and workspace security." />

      <div className="glass-panel overflow-hidden">
        <div className="px-5 pt-1">
          <Tabs
            tabs={[
              { id: 'profile', label: 'Profile' },
              { id: 'notifications', label: 'Notifications' },
              { id: 'security', label: 'Security' },
              { id: 'preferences', label: 'Preferences' },
            ]}
            active={tab}
            onChange={setTab}
          />
        </div>

        {tab === 'profile' && (
          <div className="p-6 space-y-5">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-full bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center text-xl font-bold text-white">
                AM
              </div>
              <div>
                <p className="text-sm font-semibold text-white">{profile.name}</p>
                <p className="text-xs text-slate-500">{profile.title} · osec-labs</p>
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
            </div>
            <SaveRow onSave={() => toast('success', 'Profile saved', 'Your account details have been updated.')} />
          </div>
        )}

        {tab === 'notifications' && (
          <div className="p-6 space-y-3">
            <SectionHeader icon={Bell} title="Notification preferences" desc="Choose which events trigger a notification." />
            {([
              ['critical', 'Critical vulnerability alerts', 'Immediate email when a critical finding is confirmed.'],
              ['digest', 'Daily digest', 'Summary of all scan activity at 09:00 each day.'],
              ['pipeline', 'Pipeline results', 'Notify me when a pipeline run fails its security gate.'],
              ['weekly', 'Weekly posture report', 'Weekly summary of your security score trend.'],
            ] as const).map(([key, title, desc]) => (
              <div key={key} className="flex items-center gap-4 px-4 py-3.5 rounded-lg bg-white/[0.02] border border-white/[0.04]">
                <div className="flex-1">
                  <p className="text-sm font-medium text-white">{title}</p>
                  <p className="text-xs text-slate-500">{desc}</p>
                </div>
                <Toggle
                  checked={notifications[key]}
                  onChange={(v) => {
                    setNotifications((prev) => ({ ...prev, [key]: v }));
                    toast('info', 'Preference updated', `${title} ${v ? 'enabled' : 'disabled'}.`);
                  }}
                />
              </div>
            ))}
          </div>
        )}

        {tab === 'security' && (
          <div className="p-6 space-y-3">
            <SectionHeader icon={Lock} title="Security settings" desc="Protect your account with additional controls." />
            {([
              ['twoFactor', 'Two-factor authentication', 'Require a verification code from an authenticator app at sign-in.'],
              ['sessionAlerts', 'New device alerts', 'Email me when a new device signs in to my account.'],
            ] as const).map(([key, title, desc]) => (
              <div key={key} className="flex items-center gap-4 px-4 py-3.5 rounded-lg bg-white/[0.02] border border-white/[0.04]">
                <div className="flex-1">
                  <p className="text-sm font-medium text-white">{title}</p>
                  <p className="text-xs text-slate-500">{desc}</p>
                </div>
                <Toggle
                  checked={security[key]}
                  onChange={(v) => {
                    setSecurity((prev) => ({ ...prev, [key]: v }));
                    toast('info', 'Security setting updated', `${title} ${v ? 'enabled' : 'disabled'}.`);
                  }}
                />
              </div>
            ))}
            <div className="flex items-center justify-between px-4 py-3.5 rounded-lg bg-white/[0.02] border border-white/[0.04]">
              <div>
                <p className="text-sm font-medium text-white">Password</p>
                <p className="text-xs text-slate-500">Last changed 3 months ago.</p>
              </div>
              <button className="btn-secondary !py-2 text-xs" onClick={() => toast('info', 'Password reset sent', 'Check your inbox for the reset link.')}>
                Change password
              </button>
            </div>
          </div>
        )}

        {tab === 'preferences' && (
          <div className="p-6 space-y-5">
            <SectionHeader icon={Palette} title="Theme & appearance" desc="OSEC currently uses the dark enterprise theme." />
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
                    onClick={() => {
                      setPrefs((p) => ({ ...p, theme: id }));
                      if (id !== 'dark') toast('warning', 'Theme preview', 'The light and system themes arrive with the backend phase — dark stays active for now.');
                      else toast('info', 'Theme', 'Dark theme is active.');
                    }}
                    className={`flex flex-col items-center gap-2 px-4 py-5 rounded-lg border transition-all ${
                      prefs.theme === id
                        ? 'border-blue-500/50 bg-blue-500/[0.06] text-blue-300'
                        : 'border-white/[0.06] bg-white/[0.02] text-slate-400 hover:border-white/[0.12]'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-xs font-medium">{label}</span>
                    {prefs.theme === id && <CheckCircle2 className="w-3.5 h-3.5 text-blue-400" />}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Labeled label="Layout density">
                <Select
                  value={prefs.density}
                  onChange={(v) => { setPrefs((p) => ({ ...p, density: v })); toast('info', 'Density updated', `Layout set to ${v}.`); }}
                  options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]}
                />
              </Labeled>
              <Labeled label="Timezone">
                <Select
                  value={prefs.timezone}
                  onChange={(v) => setPrefs((p) => ({ ...p, timezone: v }))}
                  options={[{ value: 'UTC', label: 'UTC' }, { value: 'CET', label: 'CET (Berlin)' }, { value: 'EST', label: 'EST (New York)' }]}
                />
              </Labeled>
            </div>
            <SaveRow onSave={() => toast('success', 'Preferences saved', 'Your display settings have been updated.')} />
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
        onConfirm={() => { setLogoutOpen(false); toast('success', 'Signed out', 'This is a prototype — you remain signed in.'); navigate('/'); }}
        title="Log out of OSEC?"
        message="You will be returned to the sign-in screen. Any unsaved dashboard filters will be cleared."
        confirmLabel="Log out"
        danger
      />
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-slate-400 mb-1.5">{label}</label>
      {children}
    </div>
  );
}

function SaveRow({ onSave }: { onSave: () => void }) {
  return (
    <div className="flex justify-end pt-2 border-t border-white/[0.05]">
      <button className="btn-primary" onClick={onSave}>Save Changes</button>
    </div>
  );
}

function SectionHeader({ icon: Icon, title, desc }: { icon: typeof Bell; title: string; desc: string }) {
  return (
    <div className="flex items-center gap-3 pb-1">
      <Icon className="w-4 h-4 text-blue-400" />
      <div>
        <p className="text-sm font-semibold text-white">{title}</p>
        <p className="text-xs text-slate-500">{desc}</p>
      </div>
    </div>
  );
}
