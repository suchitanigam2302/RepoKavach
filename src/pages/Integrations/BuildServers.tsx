import { useState } from 'react';
import { Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import { Loadable } from '@/components/common/data';
import { Select, Toggle } from '@/components/common/controls';
import { ConfirmDialog, EmptyState, Modal, PageHeader } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { ApiKey } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate, timeAgo } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

const server = window.location.origin;
const workflow = (onlyNew: boolean) => `name: RepoKavach
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read
  security-events: write # only for showing the findings on GitHub

jobs:
  security-scan:
    # Pull requests from forks get no secrets, so they cannot be scanned here.
    if: github.event_name == 'push' || github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 65
    steps:
      - name: Scan with RepoKavach
        env:
          REPOKAVACH_URL: ${server}
          REPOKAVACH_API_KEY: \${{ secrets.REPOKAVACH_API_KEY }}
          REPOKAVACH_GATE: ${onlyNew ? 'new' : 'policies'}
          REPOKAVACH_COMMIT: \${{ github.event.pull_request.head.sha || github.sha }}
          REPOKAVACH_SARIF: repokavach.sarif
        run: |
          curl -fsSL "$REPOKAVACH_URL/api/v1/ci/client.sh" -o repokavach.sh
          bash repokavach.sh
      - name: Show the findings on GitHub
        if: always() && hashFiles('repokavach.sarif') != ''
        continue-on-error: true # private repositories need GitHub code scanning for this
        uses: github/codeql-action/upload-sarif@v4
        with:
          sarif_file: repokavach.sarif
          sha: \${{ github.event.pull_request.head.sha || github.sha }}
          ref: \${{ github.event_name == 'pull_request' && format('refs/pull/{0}/head', github.event.number) || github.ref }}
`;
const other = (onlyNew: boolean) => `export REPOKAVACH_URL=${server}
export REPOKAVACH_API_KEY=…            # from the secrets of your build server
export REPOKAVACH_REPOSITORY=owner/name
export REPOKAVACH_BRANCH=main
export REPOKAVACH_COMMIT=…             # the full commit id
export REPOKAVACH_GATE=${onlyNew ? 'new' : 'policies'}
curl -fsSL "$REPOKAVACH_URL/api/v1/ci/client.sh" -o repokavach.sh
bash repokavach.sh                     # ends with 0 = passed, 1 = did not pass, 2 = no result
`;

function Code({ text, label }: { text: string; label: string }) {
  const { toast } = useToast();
  const copy = () => navigator.clipboard.writeText(text).then(() => toast('success', 'Copied'), () => toast('error', 'Could not copy', 'Select the text and copy it yourself.'));
  return (
    <div className="relative">
      <button className="btn-secondary !py-1.5 text-xs absolute top-2 right-2" onClick={copy}><Copy className="w-3.5 h-3.5" /> Copy</button>
      <pre aria-label={label} tabIndex={0} className="rounded-lg bg-surface-950 border border-white/[0.06] p-4 pr-24 text-xs font-mono text-slate-300 overflow-auto max-h-[26rem]">{text}</pre>
    </div>
  );
}

/** Keys and instructions for GitHub Actions and other build servers. */
export default function BuildServers() {
  const { role, workspace } = useAccount();
  const [onlyNew, setOnlyNew] = useState(true);
  const local = /^(localhost|127\.|10\.|192\.168\.|\[::1\])/.test(window.location.hostname);
  return (
    <div>
      <PageHeader breadcrumb={['', 'Integrations', 'Build Servers']} title="Build Servers" subtitle="Scan every change before it is merged, in GitHub Actions or any other build server that runs bash." />
      {local && <p role="alert" className="mb-6 px-4 py-3 rounded-lg bg-yellow-500/10 border border-yellow-500/30 text-sm text-slate-300">You opened RepoKavach at {server}. The build servers of GitHub cannot reach this address. They need one that is open to the internet, or a runner in your own network.</p>}
      {role === 'Admin' ? <Keys /> : <p className="mb-6 text-sm text-slate-400">An admin of {workspace.name} creates the API key that the build server needs.</p>}

      <div className="glass-panel p-6 mb-6 space-y-5">
        <div>
          <h3 className="text-sm font-semibold text-white">When should a build stop?</h3>
          <label className="flex items-start gap-3 mt-3 text-sm text-slate-300">
            <Toggle label="Only for new problems" checked={onlyNew} onChange={setOnlyNew} />
            <span>Only for new problems<span className="block text-xs text-slate-500 mt-0.5">{onlyNew ? 'The build stops if the change adds a critical or high finding that the default branch does not have. Good for projects with older findings.' : 'The build stops if a blocking policy of this workspace is not met, older findings included.'}</span></span>
          </label>
        </div>
        <div>
          <h3 className="text-sm font-semibold text-white">GitHub Actions</h3>
          <ol className="list-decimal pl-4 mt-2 mb-3 space-y-1 text-sm text-slate-400">
            <li>On GitHub, open the repository, then Settings, Secrets and variables, Actions. Add the API key as the secret <b className="text-slate-300">REPOKAVACH_API_KEY</b>.</li>
            <li>Save this as <span className="font-mono text-xs text-slate-300">.github/workflows/repokavach.yml</span>. Change <span className="font-mono text-xs">main</span> if your default branch has another name.</li>
            <li>To make it mandatory, add <span className="font-mono text-xs text-slate-300">security-scan</span> as a required status check of the branch.</li>
          </ol>
          <Code label="Workflow for GitHub Actions" text={workflow(onlyNew)} />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-white mb-3">Other build servers</h3>
          <Code label="Commands for other build servers" text={other(onlyNew)} />
        </div>
      </div>
    </div>
  );
}

function Keys() {
  const { timezone } = useAccount().preferences;
  const { toast } = useToast();
  const state = useApi<ApiKey[]>('/api-keys');
  const { busy, act } = useAction();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [days, setDays] = useState('90');
  const [created, setCreated] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ApiKey | null>(null);

  const create = () => act(async () => {
    const { data } = await api.post<ApiKey & { key: string }>('/api-keys', { name, days: days === 'never' ? null : Number(days) });
    setAdding(false); setName(''); setCreated(data.key);
    await state.reload();
  });
  const remove = (k: ApiKey) => act(async () => { await api.delete(`/api-keys/${k.id}`); toast('info', 'API key deleted', k.name); await state.reload(); });

  return (
    <>
      <div className="glass-panel overflow-hidden mb-6">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-white/[0.06]">
          <div>
            <h3 className="text-sm font-semibold text-white">API keys</h3>
            <p className="text-xs text-slate-500 mt-0.5">A key can start scans in this workspace and read their results. Nothing else.</p>
          </div>
          <button className="btn-primary !py-2 text-xs" onClick={() => setAdding(true)}><Plus className="w-3.5 h-3.5" /> New Key</button>
        </div>
        <Loadable state={state}>{(keys) => keys.length === 0 ? <EmptyState icon={KeyRound} title="No API keys" description="Create one for each build server, so that you can end them separately." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead><tr className="border-b border-white/[0.06]">{['Name', 'Key', 'Created', 'Last used', 'Expires', ''].map((h) => <th key={h} className="table-head">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-white/[0.04]">
                {keys.map((k) => {
                  const expired = k.expiresAt && new Date(k.expiresAt) < new Date();
                  return (
                    <tr key={k.id}>
                      <td className="table-cell text-sm font-medium text-white">{k.name}</td>
                      <td className="table-cell font-mono text-xs text-slate-400">{k.hint}…</td>
                      <td className="table-cell text-xs text-slate-400">{formatDate(k.createdAt, timezone, false)} by {k.createdBy}</td>
                      <td className="table-cell text-xs text-slate-400">{timeAgo(k.lastUsedAt)}</td>
                      <td className={`table-cell text-xs ${expired ? 'text-red-400' : 'text-slate-400'}`}>{k.expiresAt ? `${expired ? 'Expired ' : ''}${formatDate(k.expiresAt, timezone, false)}` : 'Never'}</td>
                      <td className="table-cell text-right"><button aria-label={`Delete ${k.name}`} onClick={() => setDeleting(k)} className="p-2 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10"><Trash2 className="w-4 h-4" /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}</Loadable>
      </div>

      <Modal open={adding} onClose={() => setAdding(false)} title="New API key" footer={<><button className="btn-secondary" onClick={() => setAdding(false)}>Cancel</button><button className="btn-primary" disabled={busy || !name.trim()} onClick={create}>Create</button></>}>
        <div className="space-y-4">
          <label className="block"><span className="block text-xs font-medium text-slate-400 mb-1.5">Name</span><input autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. GitHub Actions" className="input-field" /></label>
          <div><span className="block text-xs font-medium text-slate-400 mb-1.5">Valid for</span><Select label="Valid for" value={days} onChange={setDays} options={[{ value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '365', label: '1 year' }, { value: 'never', label: 'No end' }]} /></div>
        </div>
      </Modal>
      <Modal open={created !== null} onClose={() => setCreated(null)} title="Copy your API key" footer={<button className="btn-primary" onClick={() => setCreated(null)}>Done</button>}>
        <input readOnly aria-label="API key" value={created ?? ''} onFocus={(e) => e.target.select()} className="input-field font-mono text-xs" />
        <p className="text-xs text-yellow-400 mt-3">It is shown only this once. Save it as a secret of your build server, never in the code.</p>
      </Modal>
      <ConfirmDialog open={deleting !== null} onClose={() => setDeleting(null)} onConfirm={() => { if (deleting) void remove(deleting); setDeleting(null); }} title="Delete this API key?" message={`Builds that use ${deleting?.name ?? ''} can no longer start scans, and will stop.`} confirmLabel="Delete" />
    </>
  );
}
