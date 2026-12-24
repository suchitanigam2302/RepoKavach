import { useState } from 'react';
import { Workflow } from 'lucide-react';
import { ConfirmDialog, Modal } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { RepoDetails } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useAction } from '@/lib/useAction';

/** Lets an admin connect GitHub's push and pull request events to this repository. */
export function AutomaticPipelines({ repo, reload }: { repo: RepoDetails; reload: () => Promise<void> }) {
  const { role, preferences: { timezone } } = useAccount();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [created, setCreated] = useState<{ url: string; secret: string } | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const { enabled, managed, lastEventAt } = repo.webhook;
  const mayChange = role === 'Admin' || (repo.mine && role === 'Developer');
  if (!repo.shared) return null; // pipelines need approval by others

  const create = () => act(async () => {
    const { data } = await api.post<{ url: string; secret: string } | { url: null; secret: null }>(`/repositories/${repo.id}/webhook`);
    if (data.url) setCreated(data);
    else toast('success', 'Automatic pipelines are on', 'The GitHub App reports pushes and pull requests. Nothing has to be set up on GitHub.');
    await reload();
  });
  const turnOff = () => act(async () => {
    await api.delete(`/repositories/${repo.id}/webhook`);
    toast('info', 'Automatic pipelines are off', managed ? 'Events of this repository are ignored.' : 'You can also delete the webhook on GitHub.');
    await reload();
  });

  // The dialogs stay outside the panel: its blur would trap them behind the page.
  return (
    <>
      <div className="glass-panel p-5 mb-6 flex flex-wrap items-center gap-4">
        <div className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${enabled ? 'bg-blue-500/10 border-blue-500/25 text-blue-400' : 'bg-surface-800 border-white/[0.06] text-slate-500'}`}>
          <Workflow className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-[220px]">
          <h3 className="text-sm font-semibold text-white">Automatic pipelines</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {!enabled ? 'Off. Turn on to start the security pipeline with every push and pull request.'
              : lastEventAt ? `On. Last event from GitHub: ${formatDate(lastEventAt, timezone)}.` : 'On, but GitHub has not sent anything yet.'}
          </p>
        </div>
        {mayChange && (
          <div className="flex gap-3">
            {!(managed && enabled) && <button className={enabled ? 'btn-secondary' : 'btn-primary'} disabled={busy} onClick={create}>{enabled ? 'New Secret' : 'Turn On'}</button>}
            {enabled && <button className="btn-secondary" disabled={busy} onClick={() => setTurningOff(true)}>Turn Off</button>}
          </div>
        )}
      </div>

      <Modal open={!!created} onClose={() => setCreated(null)} title="Add this webhook on GitHub" footer={<button className="btn-primary" onClick={() => setCreated(null)}>Done</button>}>
        <ol className="list-decimal pl-4 space-y-1.5 text-sm text-slate-400 mb-4">
          <li>On GitHub, open <a className="text-blue-400" target="_blank" rel="noreferrer" href={`https://github.com/${repo.owner}/${repo.name}/settings/hooks/new`}>Settings, Webhooks, Add webhook</a>.</li>
          <li>Paste the two values below and choose the content type <b>application/json</b>.</li>
          <li>Choose “Let me select individual events”, then Pushes and Pull requests.</li>
        </ol>
        {created && ([['Payload URL', created.url], ['Secret', created.secret]] as const).map(([label, value]) => (
          <label key={label} className="block mb-3">
            <span className="block text-xs font-medium text-slate-400 mb-1.5">{label}</span>
            <input readOnly value={value} onFocus={(e) => e.target.select()} className="input-field font-mono text-xs" />
          </label>
        ))}
        <p className="text-xs text-yellow-400">The secret is shown only once. GitHub must be able to reach the address, so a server on localhost needs a public tunnel in front of its API.</p>
      </Modal>
      <ConfirmDialog
        open={turningOff}
        onClose={() => setTurningOff(false)}
        onConfirm={() => { setTurningOff(false); void turnOff(); }}
        title="Turn off automatic pipelines?"
        message={`Pushes and pull requests will no longer start a security pipeline.${managed ? '' : ' The current secret stops working.'}`}
        confirmLabel="Turn Off"
      />
    </>
  );
}
