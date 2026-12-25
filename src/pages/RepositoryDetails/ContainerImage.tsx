import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Container } from 'lucide-react';
import { Select } from '@/components/common/controls';
import { Loadable } from '@/components/common/data';
import { ConfirmDialog, Modal } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import { useRepos } from '@/context/DataContext';
import { useToast } from '@/context/ToastContext';
import type { DockerImage, RepoDetails } from '@/data/types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

/** Lets an admin choose the Docker image that is built from this repository, so that scans include it. */
export function ContainerImage({ repo, reload }: { repo: RepoDetails; reload: () => Promise<void> }) {
  const isAdmin = useAccount().role === 'Admin';
  const repos = useRepos();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [choosing, setChoosing] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [chosen, setChosen] = useState('');
  const images = useApi<DockerImage[]>(choosing ? '/docker/images' : null);
  if (!repo.image && !isAdmin) return null;

  const refresh = () => Promise.all([reload(), repos.reload()]);
  const save = () => act(async () => {
    await api.put(`/repositories/${repo.id}/image`, { image: chosen });
    toast('success', 'Image linked', 'New scans can include it, and security pipelines always do.');
    setChoosing(false);
    await refresh();
  });
  const unlink = () => act(async () => {
    await api.delete(`/repositories/${repo.id}/image`);
    toast('info', 'Image unlinked', 'It is no longer part of new scans.');
    await refresh();
  });

  return (
    <>
      <div className="glass-panel p-5 mb-6 flex flex-wrap items-center gap-4">
        <div className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${repo.image ? 'bg-blue-500/10 border-blue-500/25 text-blue-400' : 'bg-surface-800 border-white/[0.06] text-slate-500'}`}>
          <Container className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-[220px]">
          <h3 className="text-sm font-semibold text-white">Docker image</h3>
          <p className="text-xs text-slate-500 mt-0.5 break-words">
            {repo.image ? <><span className="font-mono text-slate-300">{repo.image}</span> is part of this repository's security pipeline.</> : 'None linked. Link the image built from this repository to check its packages for vulnerabilities.'}
          </p>
        </div>
        {isAdmin && (
          <div className="flex gap-3">
            <button className={repo.image ? 'btn-secondary' : 'btn-primary'} disabled={busy} onClick={() => { setChosen(repo.image ?? ''); setChoosing(true); }}>{repo.image ? 'Change' : 'Link Image'}</button>
            {repo.image && <button className="btn-secondary" disabled={busy} onClick={() => setUnlinking(true)}>Unlink</button>}
          </div>
        )}
      </div>

      <Modal open={choosing} onClose={() => setChoosing(false)} title="Link a Docker image" footer={<>
        <button className="btn-secondary" onClick={() => setChoosing(false)}>Cancel</button>
        <button className="btn-primary" disabled={busy || !chosen || !images.data} onClick={save}>Link Image</button>
      </>}>
        <Loadable state={images}>{(list) => {
          const tags = list.flatMap((i) => i.tags).sort();
          return (
            <label className="block">
              <span className="block text-xs font-medium text-slate-400 mb-1.5">Image on this server</span>
              <Select value={tags.includes(chosen) ? chosen : ''} onChange={setChosen} options={[{ value: '', label: tags.length ? 'Choose an image' : 'No image has a tag' }, ...tags.map((t) => ({ value: t, label: t }))]} />
            </label>
          );
        }}</Loadable>
        <p className="text-xs text-slate-500 mt-4">
          RepoKavach scans whatever this name means at the time of the scan, so build the image before you push. Docker has to be <Link to="/organization/integrations" className="text-blue-400 hover:underline">connected</Link>.
        </p>
      </Modal>
      <ConfirmDialog
        open={unlinking}
        onClose={() => setUnlinking(false)}
        onConfirm={() => { setUnlinking(false); void unlink(); }}
        title="Unlink this image?"
        message="New scans and pipelines no longer check it. Findings already made stay, and critical and high ones still need an approved closure before production."
        confirmLabel="Unlink"
      />
    </>
  );
}
