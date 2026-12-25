import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Github, Container, Workflow, MessageSquare, Mail, KanbanSquare,
  Link2, Unlink, Settings2, CheckCircle2, XCircle,
} from 'lucide-react';
import { PageHeader, Modal, StatusBadge, ConfirmDialog } from '@/components/common/ui';
import { Loadable } from '@/components/common/data';
import { useAccount } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { dockerMeta, githubMeta } from '@/data/status';
import type { DockerStatus, GithubState, IntegrationState } from '@/data/types';
import { api } from '@/lib/api';
import { useConnection } from '@/lib/connection';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

interface FieldDef { key: string; label: string; placeholder: string; secret?: boolean }
interface Definition { id: string; name: string; category: string; description: string; icon: typeof Github; fields?: FieldDef[]; ending?: string }

/** What needs attention comes first. */
function githubBadge(g: GithubState | null) {
  if (!g) return dockerMeta.unknown;
  if (!g.enabled) return { ...dockerMeta.off, label: 'Public only' };
  const states = [...(g.account ? [g.account.status] : []), ...g.organizations.map((o) => o.status)];
  const worst = (['removed', 'suspended', 'revoked', 'active'] as const).find((s) => states.includes(s));
  return worst ? githubMeta[worst] : dockerMeta.disconnected;
}

const definitions: Definition[] = [
  { id: 'github', name: 'GitHub', category: 'Source Control', icon: Github, description: 'Scan repositories of your own account or of an organization. Public ones can also be added by link.' },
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
  { id: 'docker', name: 'Docker', category: 'Containers', icon: Container, description: 'Watch the containers on this server, find risky settings and scan images for vulnerabilities.', ending: 'This workspace can no longer see the containers, and scans of linked images end with an error until you connect it again.', fields: [
    { key: 'accessKey', label: 'Docker access key', placeholder: 'DOCKER_ACCESS_KEY from the server settings', secret: true },
  ] },
  { id: 'actions', category: 'CI/CD', icon: Workflow, name: 'Build Servers', description: 'Scan every change in GitHub Actions or another build server, and stop the build if it does not pass.' },
];

export default function Integrations() {
  const state = useApi<IntegrationState[]>('/integrations');
  const { role, platformAdmin } = useAccount();
  const isAdmin = role === 'Admin';
  const outage = useConnection().state !== 'connected';
  const dockerStatus = useApi<DockerStatus>(isAdmin ? '/docker/status' : null, () => 10_000);
  const docker = outage || dockerStatus.error ? null : dockerStatus.data; // an old answer may no longer be true
  const github = useApi<GithubState>('/github', () => 15_000).data;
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
    await Promise.all([state.reload(), dockerStatus.reload()]);
  });

  const disconnect = (d: Definition) => act(async () => {
    await api.delete(`/integrations/${d.id}`);
    toast('info', `${d.name} disconnected`, d.ending ?? 'RepoKavach no longer sends anything to it.');
    await Promise.all([state.reload(), dockerStatus.reload()]);
  });

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Integrations']}
        title="Integrations"
        subtitle="Connect RepoKavach to the tools your team already uses."
      />

      <Loadable state={state}>{(saved) => <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {definitions.map((d) => {
          const integration = saved.find((s) => s.kind === d.id);
          const i = { ...d, connected: d.id === 'github' ? Boolean(github?.account?.status === 'active' || github?.organizations.some((o) => o.status === 'active')) : integration?.connected ?? false };
          const Icon = d.icon;
          const isDocker = d.id === 'docker' && isAdmin; // others only see whether it is connected
          const off = isDocker && docker?.state === 'off';
          return (
            <div key={i.id} className="glass-panel glass-hover p-5 flex flex-col">
              <div className="flex items-start justify-between mb-4">
                <div className={`w-11 h-11 rounded-lg border flex items-center justify-center ${
                  i.connected ? 'bg-blue-500/10 border-blue-500/25' : 'bg-surface-800 border-white/[0.06]'
                }`}>
                  <Icon className={`w-5 h-5 ${i.connected ? 'text-blue-400' : 'text-slate-500'}`} />
                </div>
                {d.id !== 'actions' && <StatusBadge
                  meta={d.id === 'github' ? githubBadge(github) : isDocker ? dockerMeta[docker?.state ?? 'unknown'] : i.connected
                    ? { label: 'Connected', text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', dot: 'bg-emerald-400' }
                    : { label: 'Not connected', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' }}
                />}
              </div>

              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                {i.name}
                <span className="text-[10px] font-normal text-slate-500 uppercase tracking-wider">{i.category}</span>
              </h3>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed flex-1">{i.description}</p>

              {isDocker && docker && docker.state !== 'disconnected' && (
                <div className="mt-4 text-xs">
                  {docker.engine
                    ? <p className="text-slate-300">Docker {docker.engine.version}: {docker.engine.running} of {docker.engine.containers} containers running, {docker.engine.images} images.{platformAdmin && <> <Link to="/platform/docker" className="text-blue-400 hover:underline">Open Docker</Link></>}</p>
                    : <p role={off ? undefined : 'alert'} className={off ? 'text-slate-400' : 'text-red-400'}>{off ? 'The person who runs this server has to set DOCKER_ACCESS_KEY in its .env file and restart it.' : docker.detail}</p>}
                </div>
              )}
              {isDocker && dockerStatus.error && !outage && <p role="alert" className="mt-4 text-xs text-red-400">{dockerStatus.error}</p>}

              {d.id === 'actions' && <div className="mt-5 pt-4 border-t border-white/[0.05]"><Link to="/integrations/ci" className="btn-secondary w-full justify-center !py-2 text-xs"><Settings2 className="w-3.5 h-3.5" /> Set up</Link></div>}
              {d.id === 'github' && (
                <>
                  {github?.enabled && <p className="mt-4 text-xs text-slate-300">Your account: {github.account?.login ?? 'not connected'}. Organizations: {github.organizations.map((o) => o.login).join(', ') || 'none'}.</p>}
                  <div className="mt-5 pt-4 border-t border-white/[0.05]"><Link to="/integrations/github" className="btn-secondary w-full justify-center !py-2 text-xs"><Settings2 className="w-3.5 h-3.5" /> Manage</Link></div>
                </>
              )}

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

              {i.fields && isAdmin && (!off || i.connected) && <div className="flex items-center gap-2 mt-5 pt-4 border-t border-white/[0.05]">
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
        message={pendingToggle?.ending ?? 'RepoKavach will stop exchanging data with this service. Your configuration will be kept in case you reconnect later.'}
        confirmLabel="Disconnect"
      />
    </div>
  );
}
