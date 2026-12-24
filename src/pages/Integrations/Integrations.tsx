import { useState } from 'react';
import {
  Github, Container, Workflow, MessageSquare, Mail, KanbanSquare,
  Link2, Unlink, Settings2, CheckCircle2, XCircle,
} from 'lucide-react';
import { PageHeader, Modal, StatusBadge, ConfirmDialog } from '@/components/common/ui';
import { Loadable } from '@/components/common/data';
import { useAccount } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { IntegrationState } from '@/data/types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

interface FieldDef { key: string; label: string; placeholder: string; secret?: boolean }
interface Definition { id: string; name: string; category: string; description: string; icon: typeof Github; fields?: FieldDef[]; builtIn?: boolean }

/** Cards without fields cannot be connected yet. */
const definitions: Definition[] = [
  { id: 'github', name: 'GitHub', category: 'Source Control', icon: Github, builtIn: true, description: 'Reads public repositories, branches and commits. Private repositories are not supported yet.' },
  { id: 'slack', name: 'Slack', category: 'Notifications', icon: MessageSquare, description: 'Send the result of every scan to a Slack channel.', fields: [
    { key: 'webhookUrl', label: 'Incoming webhook link', placeholder: 'https://hooks.slack.com/services/…', secret: true },
  ] },
  { id: 'email', name: 'Email', category: 'Notifications', icon: Mail, description: 'Alert these people when a scan fails or finds new critical problems.', fields: [
    { key: 'recipients', label: 'Recipients, separated by commas', placeholder: 'security@company.com' },
  ] },
  { id: 'jira', name: 'Jira', category: 'Issue Tracking', icon: KanbanSquare, description: 'Create a ticket for each new critical finding.', fields: [
    { key: 'site', label: 'Site', placeholder: 'company.atlassian.net' }, { key: 'email', label: 'Account email', placeholder: 'you@company.com' },
    { key: 'apiToken', label: 'API token', placeholder: 'From your Atlassian account settings', secret: true }, { key: 'project', label: 'Project key', placeholder: 'SEC' },
  ] },
  { id: 'docker', name: 'Docker', category: 'Containers', icon: Container, description: 'Scan container images. Not available yet; Dockerfiles are already checked by the IaC module.' },
  { id: 'actions', name: 'GitHub Actions', category: 'CI/CD', icon: Workflow, description: 'Start scans from your GitHub workflows. Not available yet.' },
];

export default function Integrations() {
  const state = useApi<IntegrationState[]>('/integrations');
  const isAdmin = useAccount().role === 'Admin';
  const { busy, act } = useAction();
  const { toast } = useToast();
  const [configuring, setConfiguring] = useState<(Definition & { connected: boolean }) | null>(null);
  const [pendingToggle, setPendingToggle] = useState<Definition | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const openConfig = (d: Definition, saved?: IntegrationState) => {
    setConfiguring({ ...d, connected: saved?.connected ?? false });
    setDraft({ ...saved?.settings });
  };

  const saveConfig = () => act(async () => {
    if (!configuring) return;
    await api.put(`/integrations/${configuring.id}`, draft);
    toast('success', `${configuring.name} connected`, 'The connection was tested and works.');
    setConfiguring(null);
    await state.reload();
  });

  const disconnect = (d: Definition) => act(async () => {
    await api.delete(`/integrations/${d.id}`);
    toast('info', `${d.name} disconnected`, 'RepoKavach no longer sends anything to it.');
    await state.reload();
  });

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Integrations']}
        title="Integrations"
        subtitle="Send scan results to the tools your team already uses."
      />

      <Loadable state={state}>{(saved) => <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {definitions.map((d) => {
          const integration = saved.find((s) => s.kind === d.id);
          const i = { ...d, connected: d.builtIn || (integration?.connected ?? false) };
          const Icon = d.icon;
          return (
            <div key={i.id} className="glass-panel glass-hover p-5 flex flex-col">
              <div className="flex items-start justify-between mb-4">
                <div className={`w-11 h-11 rounded-lg border flex items-center justify-center ${
                  i.connected ? 'bg-blue-500/10 border-blue-500/25' : 'bg-surface-800 border-white/[0.06]'
                }`}>
                  <Icon className={`w-5 h-5 ${i.connected ? 'text-blue-400' : 'text-slate-500'}`} />
                </div>
                <StatusBadge
                  meta={i.connected
                    ? { label: 'Connected', text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', dot: 'bg-emerald-400' }
                    : { label: d.fields ? 'Not connected' : 'Not available yet', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' }}
                />
              </div>

              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                {i.name}
                <span className="text-[10px] font-normal text-slate-500 uppercase tracking-wider">{i.category}</span>
              </h3>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed flex-1">{i.description}</p>

              {i.connected && i.fields && (
                <div className="mt-4 space-y-1.5">
                  {i.fields.map((f) => (
                    <div key={f.key} className="flex items-center justify-between gap-3 text-xs">
                      <span className="text-slate-500 shrink-0">{f.label}</span>
                      <span className="font-medium text-slate-300 truncate">{f.secret ? 'Saved securely' : integration?.settings[f.key]}</span>
                    </div>
                  ))}
                </div>
              )}

              {i.fields && isAdmin && <div className="flex items-center gap-2 mt-5 pt-4 border-t border-white/[0.05]">
                {i.connected ? (
                  <>
                    <button className="btn-secondary flex-1 !py-2 text-xs" onClick={() => openConfig(d, integration)}>
                      <Settings2 className="w-3.5 h-3.5" /> Configure
                    </button>
                    <button
                      className="btn-secondary !py-2 text-xs !text-red-400 hover:!bg-red-500/10"
                      onClick={() => setPendingToggle(d)}
                    >
                      <Unlink className="w-3.5 h-3.5" /> Disconnect
                    </button>
                  </>
                ) : (
                  <button className="btn-primary flex-1 !py-2 text-xs" onClick={() => openConfig(d, integration)}>
                    <Link2 className="w-3.5 h-3.5" /> Connect
                  </button>
                )}
              </div>}
            </div>
          );
        })}
      </div>}</Loadable>

      <Modal
        open={!!configuring}
        onClose={() => setConfiguring(null)}
        title={configuring ? `${configuring.name} configuration` : ''}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setConfiguring(null)}>Cancel</button>
            <button className="btn-primary" onClick={saveConfig} disabled={busy}>
              {busy ? 'Testing…' : configuring?.connected ? 'Save Changes' : 'Connect'}
            </button>
          </>
        }
      >
        {configuring && (
          <div className="space-y-4">
            <div className={`flex items-start gap-3 px-4 py-3 rounded-lg border ${
              configuring.connected ? 'bg-emerald-500/[0.06] border-emerald-500/25' : 'bg-blue-500/[0.06] border-blue-500/25'
            }`}>
              {configuring.connected
                ? <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                : <XCircle className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />}
              <p className="text-xs text-slate-400">
                {configuring.connected
                  ? 'This integration is active. Leave a hidden field empty to keep its saved value.'
                  : `RepoKavach tests the connection before saving it. Tokens and webhook links are stored encrypted.`}
              </p>
            </div>
            {(configuring.fields ?? []).map((f) => (
              <label key={f.key} className="block">
                <span className="block text-xs font-medium text-slate-400 mb-1.5">{f.label}</span>
                <input
                  type={f.secret ? 'password' : 'text'}
                  autoComplete="off"
                  placeholder={f.placeholder}
                  value={draft[f.key] ?? ''}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  className="input-field"
                />
              </label>
            ))}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!pendingToggle}
        onClose={() => setPendingToggle(null)}
        onConfirm={() => { if (pendingToggle) void disconnect(pendingToggle); setPendingToggle(null); }}
        title={`Disconnect ${pendingToggle?.name ?? ''}?`}
        message="RepoKavach will stop exchanging data with this service. Your configuration will be kept in case you reconnect later."
        confirmLabel="Disconnect"
      />
    </div>
  );
}
