import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bot, MessageSquare, Plus, RotateCw, Send, Trash2 } from 'lucide-react';
import { Loadable, Pager } from '@/components/common/data';
import { ConfirmDialog, EmptyState, PageHeader, Spinner, StatusBadge, Tabs } from '@/components/common/ui';
import { useAccount } from '@/context/AuthContext';
import { agentStatusMeta } from '@/data/status';
import type { AgentAction, AgentConversation, AgentInfo, AgentSummary, Page } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate, timeAgo } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';
import { ActionCard } from './ActionCard';

const examples = ['Which critical vulnerabilities are still open?', 'Why is the latest pipeline blocked, and what should we do?', 'Scan one of my repositories', 'Create a PDF report for the last 30 days'];
const LIMIT = 20;

export default function Agent() {
  const info = useApi<AgentInfo>('/agent');
  const [tab, setTab] = useState('chat');
  return (
    <div>
      <PageHeader breadcrumb={['Dashboard', 'AI Agent']} title="AI DevSecOps Agent" subtitle="Ask in your own words. The agent works with your permissions and asks before sensitive actions." />
      <div className="mb-6"><Tabs tabs={[{ id: 'chat', label: 'Chat' }, { id: 'log', label: 'Action Log' }]} active={tab} onChange={setTab} /></div>
      <Loadable state={info}>{(agent) => (tab === 'log' ? <ActionLog /> : agent.enabled ? <Chat info={agent} /> : (
        <div className="glass-panel">
          <EmptyState icon={Bot} title="The AI agent is not set up" description="An administrator has to add a Gemini API key as GEMINI_API_KEY to the server's .env file and restart the server." />
        </div>
      ))}</Loadable>
    </div>
  );
}

function Chat({ info }: { info: AgentInfo }) {
  const [params, setParams] = useSearchParams();
  const id = params.get('chat');
  const list = useApi<AgentSummary[]>('/agent/conversations');
  const [deleting, setDeleting] = useState<AgentSummary | null>(null);
  const { busy, act } = useAction();
  const open = (chat: string | null) => setParams(chat ? { chat } : {}, { replace: true });

  return (
    <div className="grid lg:grid-cols-[260px_1fr] gap-4 items-start">
      <div className="glass-panel p-3">
        <button className="btn-secondary w-full justify-center !py-2 text-xs" onClick={() => open(null)}><Plus className="w-3.5 h-3.5" /> New Conversation</button>
        <ul className="mt-3 space-y-0.5 max-h-40 lg:max-h-[60vh] overflow-y-auto" aria-label="Conversations">
          {(list.data ?? []).map((c) => (
            <li key={c.id} className={`group flex items-center gap-1 rounded-lg ${c.id === id ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'}`}>
              <button className="flex-1 min-w-0 text-left px-3 py-2" onClick={() => open(c.id)}>
                <span className="block text-xs font-medium text-slate-200 truncate">{c.title}</span>
                <span className="block text-[10px] text-slate-500">{timeAgo(c.updatedAt)}</span>
              </button>
              <button className="p-2 text-slate-500 hover:text-red-400" aria-label={`Delete ${c.title}`} onClick={() => setDeleting(c)}><Trash2 className="w-3.5 h-3.5" /></button>
            </li>
          ))}
          {list.data?.length === 0 && <li className="px-3 py-4 text-xs text-slate-500">No conversations yet.</li>}
        </ul>
      </div>
      <Conversation key={id ?? 'new'} id={id} info={info} draft={params.get('ask') ?? ''} onStarted={(chat) => { open(chat); void list.reload(); }} />
      <ConfirmDialog
        open={deleting !== null} onClose={() => setDeleting(null)} title="Delete this conversation?" confirmLabel="Delete"
        message="The messages are deleted. The record of what the agent did stays in the action log."
        onConfirm={() => act(async () => {
          if (!deleting || busy) return;
          await api.delete(`/agent/conversations/${deleting.id}`);
          if (deleting.id === id) open(null);
          setDeleting(null);
          await list.reload();
        })}
      />
    </div>
  );
}

function Conversation({ id, info, draft, onStarted }: { id: string | null; info: AgentInfo; draft: string; onStarted: (id: string) => void }) {
  const state = useApi<AgentConversation>(id && `/agent/conversations/${id}`, (c) => (c.busy ? 1000 : null));
  const [text, setText] = useState(draft);
  const { busy: sending, act } = useAction();
  const end = useRef<HTMLDivElement>(null);
  const chat = state.data;
  const working = Boolean(chat?.busy) || sending;
  const waiting = chat?.entries.some((e) => e.kind === 'action' && e.action.status === 'awaiting') ?? false;
  const count = chat?.entries.length ?? 0;
  useEffect(() => { if (count) end.current?.scrollIntoView({ block: 'nearest' }); }, [count, chat?.busy]);

  const send = (message: string) => act(async () => {
    if (id) { await api.post(`/agent/conversations/${id}/messages`, { message }); setText(''); await state.reload(); }
    else onStarted((await api.post<AgentConversation>('/agent/conversations', { message })).data.id);
  });
  const decide = (action: AgentAction, approve: boolean) => act(async () => {
    try { await api.post(`/agent/actions/${action.id}/decision`, { approve }); } finally { await state.reload(); }
  });
  const retry = () => act(async () => { await api.post(`/agent/conversations/${id}/retry`); await state.reload(); });

  return (
    <div className="glass-panel flex flex-col min-w-0 h-[70vh] min-h-[460px]">
      <div className="flex-1 overflow-y-auto p-5 space-y-4" aria-live="polite">
        {id && !chat && (state.error ? <EmptyState icon={MessageSquare} title="Could not open this conversation" description={state.error} /> : <Spinner className="w-5 h-5 text-blue-400" />)}
        {!id && (
          <div className="py-8 text-center">
            <Bot className="w-10 h-10 text-blue-400 mx-auto mb-4" />
            <p className="text-base font-semibold text-white">What should I do?</p>
            <div className="grid sm:grid-cols-2 gap-2 max-w-2xl mx-auto mt-5">
              {examples.map((e) => <button key={e} className="text-left text-xs text-slate-300 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.06] hover:border-blue-500/40" onClick={() => setText(e)}>{e}</button>)}
            </div>
          </div>
        )}
        {chat?.entries.map((e, i) => e.kind === 'action'
          ? <ActionCard key={e.action.id} action={e.action} disabled={working} onDecide={(approve) => decide(e.action, approve)} />
          : <Bubble key={i} mine={e.kind === 'user'} text={e.text} />)}
        {working && <p className="flex items-center gap-2 text-xs text-slate-500"><Spinner className="w-3.5 h-3.5 text-blue-400" /> Working…</p>}
        {chat?.error && !working && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-slate-300 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30">
            <span className="flex-1 min-w-0 break-words">{chat.error}</span>
            <button className="btn-secondary !py-1.5 text-xs" onClick={retry}><RotateCw className="w-3.5 h-3.5" /> Try Again</button>
          </div>
        )}
        <div ref={end} />
      </div>
      <form className="border-t border-white/[0.06] p-4" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !working) void send(text.trim()); }}>
        <div className="flex items-end gap-3">
          <textarea
            aria-label="Message" rows={2} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} className="input-field resize-none" placeholder="Ask a question or give a task"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
          />
          <button className="btn-primary" disabled={working || !text.trim()}><Send className="w-4 h-4" /> Send</button>
        </div>
        <p className="text-[11px] text-slate-500 mt-2">
          {waiting ? 'Authorize or decline the action above. Sending a message instead declines it.' : `Your messages and the security data the agent reads are sent to Google Gemini (${info.model}). Its answers can be wrong.`}
        </p>
      </form>
    </div>
  );
}

/** Plain text only: a link or image written by a model must never load or open anything. */
function Bubble({ mine, text }: { mine: boolean; text: string }) {
  return (
    <div className={`flex ${mine ? 'justify-end' : ''}`}>
      <p className={`max-w-[85%] text-sm leading-relaxed whitespace-pre-line break-words px-4 py-3 rounded-lg border ${mine ? 'bg-blue-500/10 border-blue-500/30 text-white' : 'bg-white/[0.02] border-white/[0.06] text-slate-300'}`}>
        {text.trim().split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i} className="text-white">{part}</strong> : part))}
      </p>
    </div>
  );
}

export function ActionLog() {
  const { role, preferences: { timezone } } = useAccount();
  const [page, setPage] = useState(1);
  const state = useApi<Page<AgentAction>>(`/agent/actions?page=${page}&limit=${LIMIT}`, () => 15_000);
  return (
    <Loadable state={state}>{({ items, total }) => (
      <div className="glass-panel overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <h3 className="text-sm font-semibold text-white">Action Log</h3>
          <p className="text-xs text-slate-500 mt-0.5">{role === 'Admin' ? 'Everything the agent did for the members of this workspace' : 'Everything the agent did for you'}</p>
        </div>
        {items.length === 0 ? <EmptyState icon={Bot} title="No actions yet" description="Every tool the agent uses is listed here." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr className="border-b border-white/[0.06]">{['Time', 'User', 'Action', 'Details', 'Status'].map((h) => <th key={h} className="table-head">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-white/[0.04]">
                {items.map((a) => (
                  <tr key={a.id}>
                    <td className="table-cell text-xs text-slate-400 whitespace-nowrap">{formatDate(a.createdAt, timezone)}</td>
                    <td className="table-cell text-xs">{a.user}</td>
                    <td className="table-cell text-sm font-medium text-white">{a.link && a.status === 'done' ? <Link className="hover:text-blue-300" to={a.link}>{a.label}</Link> : a.label}</td>
                    <td className="table-cell text-xs text-slate-400 max-w-[360px] break-words">{a.summary || Object.entries(a.args).map(([k, v]) => `${k}: ${String(v)}`).join(', ') || '—'}{a.error && <span className="block text-red-400 mt-1">{a.error}</span>}</td>
                    <td className="table-cell"><StatusBadge meta={agentStatusMeta[a.status]} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={total} limit={LIMIT} onChange={setPage} />
      </div>
    )}</Loadable>
  );
}
