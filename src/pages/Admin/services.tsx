import { Bot, Container, Database, Flame, Github, ListOrdered, Mail, ServerCog } from 'lucide-react';
import { StatusBadge } from '@/components/common/ui';
import { healthMeta } from '@/data/status';
import type { PlatformHealth } from '@/data/types';
import { seconds, secondsSince, useConnection, type Connection } from '@/lib/connection';

const icons = { database: Database, queue: ListOrdered, worker: ServerCog, scanners: Container, email: Mail, github: Github, threats: Flame, gemini: Bot };

const names = { database: 'MongoDB', queue: 'Job queue', worker: 'Workers', scanners: 'Scanners', email: 'Email', github: 'GitHub', threats: 'Attack lists', gemini: 'Gemini' };

/** What is known during an outage. Earlier results are not shown: they may no longer be true. */
function outageChecks({ state, since }: Connection): PlatformHealth['checks'] {
  return (Object.keys(names) as (keyof typeof names)[]).map((key) => key === 'database' && state === 'database-down'
    ? { key, name: names[key], status: 'down', detail: `Not answering for ${seconds(secondsSince(since))}. Reconnecting automatically.` }
    : { key, name: names[key], status: 'unknown', detail: `Can be checked again once the ${state === 'database-down' ? 'database' : 'server'} is back.` });
}

/** The services during an outage, or null while everything can be asked. */
export function useOutageChecks() {
  const connection = useConnection();
  return connection.state === 'connected' ? null : outageChecks(connection);
}

/** One checked service. Without `detail` it fits a narrow column. */
export function ServiceRow({ check, detail = false }: { check: PlatformHealth['checks'][number]; detail?: boolean }) {
  const Icon = icons[check.key];
  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <Icon className="w-4 h-4 text-slate-500 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-white">{check.name}</p>
        {(detail || check.status === 'down' || check.status === 'warning') && <p className="text-xs text-slate-400 mt-0.5 break-words">{check.detail}</p>}
      </div>
      <span className="shrink-0"><StatusBadge meta={healthMeta[check.status]} /></span>
    </li>
  );
}
