import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Circle } from 'lucide-react';
import type { AdminOverview } from '@/data/types';

/** First steps for a new workspace. Disappears when they are done, or once the workspace is clearly in use. */
export function GetStarted({ data: { records, automation, members } }: { data: AdminOverview }) {
  const steps = [
    { done: records.scans > 0, title: 'Scan your first repository', text: 'Paste a GitHub link and see the first results in a few minutes.', to: '/new-scan' },
    { done: automation.apiKeys + automation.repositories > 0, title: 'Check every change', text: 'Add RepoKavach to GitHub Actions or your build server.', to: '/organization/integrations/ci' },
    { done: members.total > 1 || members.invited > 0, title: 'Invite your team', text: 'Fixes of critical and high findings need a second person to approve them.', to: '/organization/team' },
  ];
  if (records.scans >= 10 || steps.every((s) => s.done)) return null;
  return (
    <section className="glass-panel p-5 mb-6">
      <h2 className="text-sm font-semibold text-white mb-3">Get started</h2>
      <ol className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {steps.map(({ done, title, text, to }) => {
          const Icon = done ? CheckCircle2 : Circle;
          return (
            <li key={to}>
              <Link to={to} className="flex gap-3 h-full rounded-lg border border-white/[0.06] p-3.5 hover:bg-white/[0.03] transition-colors">
                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${done ? 'text-emerald-400' : 'text-slate-500'}`} aria-label={done ? 'Done' : 'To do'} />
                <span className="flex-1"><span className="block text-sm font-medium text-white">{title}</span><span className="block text-xs text-slate-500 mt-0.5">{text}</span></span>
                {!done && <ArrowRight className="w-4 h-4 mt-0.5 shrink-0 text-blue-400" />}
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
