import { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Github } from 'lucide-react';
import { EmptyState, Spinner } from '@/components/common/ui';
import { useToast } from '@/context/ToastContext';
import { api, errorMessage } from '@/lib/api';

/** A code works once, and React may run an effect twice. */
let sent: { state: string; result: Promise<string> } | null = null;
const finish = (code: string, state: string) => {
  if (sent?.state !== state) sent = { state, result: api.post<{ login: string }>('/github/callback', { code, state }).then((r) => r.data.login) };
  return sent.result;
};

/** GitHub sends people back here after they allowed, or refused, the connection. */
export default function GithubCallback() {
  const [params] = useSearchParams();
  const [code, state] = [params.get('code'), params.get('state')];
  const refused = params.get('error');
  const { toast } = useToast();
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!code || !state) return;
    let current = true;
    finish(code, state).then(
      (login) => { if (current) { toast('success', 'GitHub account connected', `You are connected as ${login}.`); setDone(true); } },
      (err) => { if (current) setError(errorMessage(err)); },
    );
    return () => { current = false; };
  }, [code, state, toast]);

  if (done) return <Navigate to="/integrations/github" replace />;
  const problem = error || (refused ? 'You did not allow the connection on GitHub.' : !code || !state ? 'This link is incomplete.' : '');
  return (
    <div className="glass-panel">
      {problem
        ? <EmptyState icon={Github} title="Your GitHub account was not connected" description={problem} action={<Link to="/integrations/github" className="btn-primary">Back to GitHub</Link>} />
        : <div className="p-10 flex items-center justify-center gap-3 text-sm text-slate-400"><Spinner /> Connecting your GitHub account…</div>}
    </div>
  );
}
