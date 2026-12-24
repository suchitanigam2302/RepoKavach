import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Select, Toggle } from '@/components/common/controls';
import { Loadable } from '@/components/common/data';
import { Modal } from '@/components/common/ui';
import type { DockerContainer } from '@/data/types';
import { useApi } from '@/lib/useApi';

export function ContainerLogs({ container, onClose }: { container: DockerContainer; onClose: () => void }) {
  const [tail, setTail] = useState('200');
  const [live, setLive] = useState(false);
  const logs = useApi<{ text: string }>(`/docker/containers/${container.id}/logs?tail=${tail}`, () => (live ? 3000 : null));
  const box = useRef<HTMLPreElement>(null);
  const text = logs.data?.text;
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [text]);

  return (
    <Modal open onClose={onClose} title={`Logs of ${container.name}`} width="max-w-5xl" footer={<button className="btn-secondary" onClick={onClose}>Close</button>}>
      <div className="flex flex-wrap items-center gap-4 mb-4">
        <Select label="Number of lines" value={tail} onChange={setTail} className="!w-44" options={['200', '500', '1000'].map((n) => ({ value: n, label: `Last ${n} lines` }))} />
        <span className="flex items-center gap-2 text-xs text-slate-400">
          <Toggle label="Live" checked={live} onChange={(on) => { setLive(on); if (on) void logs.reload(); }} /> Live
        </span>
        <button className="btn-secondary !py-2 text-xs" disabled={logs.loading} onClick={() => void logs.reload()}><RefreshCw className={`w-3.5 h-3.5 ${logs.loading ? 'animate-spin' : ''}`} /> Refresh</button>
      </div>
      <Loadable state={logs}>{(d) => (
        <pre ref={box} tabIndex={0} aria-label="Log" className="h-[50vh] overflow-auto rounded-lg border border-white/[0.06] bg-surface-900 p-4 text-xs leading-relaxed text-slate-300 font-mono whitespace-pre-wrap break-all">{d.text || 'This container has not written anything.'}</pre>
      )}</Loadable>
      <p className="text-xs text-slate-500 mt-3">Times are in UTC. Values that look like secrets are hidden, but some may be missed. Opening a log is recorded in the activity log.</p>
    </Modal>
  );
}
