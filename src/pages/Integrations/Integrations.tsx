import { useState } from 'react';
import {
  Github, Container, Workflow, MessageSquare, Mail, KanbanSquare,
  Link2, Unlink, Settings2, CheckCircle2, XCircle,
} from 'lucide-react';
import { PageHeader, Modal, StatusBadge, ConfirmDialog } from '@/components/common/ui';
import { useData } from '@/context/DataContext';
import { useToast } from '@/context/ToastContext';
import type { Integration } from '@/data/types';

const icons: Record<string, typeof Github> = {
  GitHub: Github,
  Docker: Container,
  'GitHub Actions': Workflow,
  Slack: MessageSquare,
  Email: Mail,
  Jira: KanbanSquare,
};

export default function Integrations() {
  const { integrations, toggleIntegration, updateIntegrationConfig } = useData();
  const { toast } = useToast();
  const [configuring, setConfiguring] = useState<Integration | null>(null);
  const [pendingToggle, setPendingToggle] = useState<Integration | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const openConfig = (i: Integration) => {
    setConfiguring(i);
    setDraft(Object.fromEntries((i.config ?? []).map((c) => [c.label, c.value])));
  };

  const saveConfig = () => {
    if (!configuring) return;
    Object.entries(draft).forEach(([label, value]) => updateIntegrationConfig(configuring.id, label, value));
    if (!configuring.connected) toggleIntegration(configuring.id);
    toast('success', `${configuring.name} connected`, 'Your configuration has been saved and the integration is now active.');
    setConfiguring(null);
  };

  const disconnect = (i: Integration) => {
    toggleIntegration(i.id);
    toast('info', `${i.name} disconnected`, 'No further data will be exchanged with this integration.');
    setPendingToggle(null);
  };

  return (
    <div>
      <PageHeader
        breadcrumb={['Dashboard', 'Integrations']}
        title="Integrations"
        subtitle="Connect OSEC to your source control, CI/CD and notification tools."
      />

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {integrations.map((i) => {
          const Icon = icons[i.name] ?? Link2;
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
                    : { label: 'Not connected', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' }}
                />
              </div>

              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                {i.name}
                <span className="text-[10px] font-normal text-slate-500 uppercase tracking-wider">{i.category}</span>
              </h3>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed flex-1">{i.description}</p>

              {i.connected && i.config && (
                <div className="mt-4 space-y-1.5">
                  {i.config.map((c) => (
                    <div key={c.label} className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">{c.label}</span>
                      <span className="font-medium text-slate-300">{c.value}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 mt-5 pt-4 border-t border-white/[0.05]">
                {i.connected ? (
                  <>
                    <button className="btn-secondary flex-1 !py-2 text-xs" onClick={() => openConfig(i)}>
                      <Settings2 className="w-3.5 h-3.5" /> Configure
                    </button>
                    <button
                      className="btn-secondary !py-2 text-xs !text-red-400 hover:!bg-red-500/10"
                      onClick={() => setPendingToggle(i)}
                    >
                      <Unlink className="w-3.5 h-3.5" /> Disconnect
                    </button>
                  </>
                ) : (
                  <button className="btn-primary flex-1 !py-2 text-xs" onClick={() => openConfig(i)}>
                    <Link2 className="w-3.5 h-3.5" /> Connect
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <Modal
        open={!!configuring}
        onClose={() => setConfiguring(null)}
        title={configuring ? `${configuring.name} configuration` : ''}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setConfiguring(null)}>Cancel</button>
            <button className="btn-primary" onClick={saveConfig}>
              {configuring?.connected ? 'Save Changes' : 'Connect'}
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
                  ? `This integration is currently active. Changes apply to future scans immediately.`
                  : `Provide the details below to activate the ${configuring.name} integration. Credentials are stored encrypted.`}
              </p>
            </div>
            {(configuring.config ?? []).map((c) => (
              <div key={c.label}>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">{c.label}</label>
                <input
                  value={draft[c.label] ?? ''}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [c.label]: e.target.value }))}
                  className="input-field"
                />
              </div>
            ))}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!pendingToggle}
        onClose={() => setPendingToggle(null)}
        onConfirm={() => pendingToggle && disconnect(pendingToggle)}
        title={`Disconnect ${pendingToggle?.name ?? ''}?`}
        message="OSEC will stop exchanging data with this service. Your configuration will be kept in case you reconnect later."
        confirmLabel="Disconnect"
      />
    </div>
  );
}
