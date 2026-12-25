import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRightLeft, Bell, ChevronDown, Search, Menu, LogOut, Settings, UserCircle, CheckCheck, X, ScanSearch, Bug, XCircle, Info } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useAccount, useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from '@/lib/api';
import { initialsOf, timeAgo } from '@/lib/format';
import { useRepos } from '@/context/DataContext';
import { useNotifications } from '@/context/NotificationContext';
import { isCurrent, itemsFor, panelAt, panelsFor } from './nav';
import type { AppNotification } from '@/data/types';

export function Topbar({ onOpenMobile }: { onOpenMobile: () => void }) {
  const { setSearchOpen } = useApp();
  const user = useAccount();
  const { signOut } = useAuth();
  const { toast } = useToast();
  const { notifications, unreadCount, markRead, markAllRead, remove } = useNotifications();
  const [userMenu, setUserMenu] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const location = useLocation();
  const panel = panelAt(location.pathname);
  const current = itemsFor(panel, user).find((n) => isCurrent(panel, n, location.pathname));

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target)) setUserMenu(false);
      if (!notifRef.current?.contains(target)) setNotifOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <header className="sticky top-0 z-30 h-16 shrink-0 border-b border-white/[0.06] bg-surface-950/70 backdrop-blur-xl flex items-center gap-3 px-4 lg:px-6">
      <button onClick={onOpenMobile} className="lg:hidden text-slate-400 hover:text-white" aria-label="Open menu">
        <Menu className="w-5 h-5" />
      </button>

      <p className="hidden md:block text-sm text-slate-400">
        {current ? <><span className="text-slate-600">{panel.name} / </span><span className="text-white font-medium">{current.label}</span></> : panel.name}
      </p>

      <div className="flex-1 flex items-center justify-end gap-2 lg:gap-3">
        <button
          onClick={() => setSearchOpen(true)}
          className="flex items-center gap-2.5 h-9 px-3 rounded-lg bg-surface-800/70 border border-white/[0.06] text-slate-500 text-sm hover:border-white/[0.12] transition-colors w-10 sm:w-64 md:w-72 justify-center sm:justify-start"
        >
          <Search className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline flex-1 text-left">Search...</span>
          <kbd className="hidden sm:inline-flex items-center gap-0.5 text-[10px] text-slate-500 border border-white/[0.08] rounded px-1.5 py-0.5">
            Ctrl K
          </kbd>
        </button>

        {panel.workspace && <div className="sm:relative" ref={notifRef}>
          <button
            onClick={() => { setNotifOpen((v) => !v); setUserMenu(false); }}
            className="relative w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors"
            aria-label="Notifications"
          >
            <Bell className="w-[18px] h-[18px]" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-[9px] font-bold text-pure flex items-center justify-center">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
          {notifOpen && (
            <div className="absolute inset-x-4 top-full sm:left-auto sm:right-0 mt-2 sm:w-[22rem] glass-panel bg-surface-850 shadow-glass overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
                <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                  Notifications{unreadCount > 0 ? ` · ${unreadCount} new` : ''}
                </p>
                <button
                  onClick={markAllRead}
                  disabled={unreadCount === 0}
                  className="flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <CheckCheck className="w-3.5 h-3.5" /> Mark all read
                </button>
              </div>
              <div className="max-h-96 overflow-y-auto">
                {notifications.length === 0 ? (
                  <p className="px-4 py-8 text-center text-xs text-slate-500">You're all caught up.</p>
                ) : (
                  notifications.map((n) => (
                    <NotificationRow
                      key={n.id}
                      notification={n}
                      onRead={() => markRead(n.id)}
                      onRemove={() => remove(n.id)}
                      onClose={() => setNotifOpen(false)}
                    />
                  ))
                )}
              </div>
            </div>
          )}
        </div>}

        <div className="relative" ref={menuRef}>
          <button
            onClick={() => { setUserMenu((v) => !v); setNotifOpen(false); }}
            className="flex items-center gap-2.5 rounded-lg px-1.5 py-1 hover:bg-white/[0.05] transition-colors"
          >
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center text-xs font-bold text-pure">
              {initialsOf(user.name)}
            </div>
            <span className="hidden xl:block text-sm font-medium text-slate-200">{user.name}</span>
            <ChevronDown className="hidden xl:block w-3.5 h-3.5 text-slate-500" />
          </button>
          {userMenu && (
            <div className="absolute right-0 mt-2 w-60 glass-panel bg-surface-850 p-1.5 shadow-glass">
              <div className="px-3 py-2.5 border-b border-white/[0.06] mb-1.5">
                <p className="text-sm font-semibold text-white">{user.name}</p>
                <p className="text-xs text-slate-500">{user.email}</p>
              </div>
              {[
                { icon: UserCircle, label: 'Profile', to: '/settings' },
                { icon: Settings, label: 'Settings', to: '/settings' },
                ...panelsFor(user).filter((p) => p.id !== panel.id).map((p) => ({ icon: ArrowRightLeft, label: p.name, to: p.home })),
              ].map((i) => (
                <Link
                  key={i.label}
                  to={i.to}
                  onClick={() => setUserMenu(false)}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-slate-300 hover:bg-white/[0.05] hover:text-white transition-colors"
                >
                  <i.icon className="w-4 h-4 text-slate-500" />
                  {i.label}
                </Link>
              ))}
              <button
                onClick={() => signOut().catch((err) => toast('error', 'Could not sign out', errorMessage(err)))}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-red-400 hover:bg-red-500/10 transition-colors">
                <LogOut className="w-4 h-4" />
                Log out
              </button>
            </div>
          )}
        </div>
      </div>

      <GlobalSearch />
    </header>
  );
}

function NotificationRow({
  notification: n, onRead, onRemove, onClose,
}: {
  notification: AppNotification;
  onRead: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const kindMeta = {
    'scan-completed': { icon: ScanSearch, cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25' },
    'scan-failed': { icon: XCircle, cls: 'text-red-400 bg-red-500/10 border-red-500/25' },
    'critical-vuln': { icon: Bug, cls: 'text-red-400 bg-red-500/10 border-red-500/25' },
    system: { icon: Info, cls: 'text-blue-400 bg-blue-500/10 border-blue-500/25' },
  }[n.kind];
  const Icon = kindMeta.icon;
  return (
    <div className={`group relative flex items-start gap-3 px-4 py-3 border-b border-white/[0.04] last:border-0 transition-colors ${n.read ? '' : 'bg-blue-500/[0.05]'}`}>
      <span className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${kindMeta.cls}`}>
        <Icon className="w-3.5 h-3.5" />
      </span>
      <Link to={n.link} onClick={() => { onRead(); onClose(); }} className="flex-1 min-w-0">
        <p className={`text-xs leading-snug ${n.read ? 'text-slate-300' : 'text-white font-medium'}`}>{n.title}</p>
        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{n.message}</p>
        <p className="text-[10px] text-slate-600 mt-1">{timeAgo(n.createdAt)}</p>
      </Link>
      <button
        onClick={onRemove}
        className="opacity-0 group-hover:opacity-100 text-slate-600 hover:text-red-400 transition-all p-0.5"
        aria-label="Dismiss notification"
      >
        <X className="w-3.5 h-3.5" />
      </button>
      {!n.read && <span className="absolute left-1 top-1/2 -translate-y-1/2 w-1 h-1 rounded-full bg-blue-400" />}
    </div>
  );
}

function GlobalSearch() {
  const { searchOpen, setSearchOpen } = useApp();
  const repos = useRepos().data ?? [];
  const user = useAccount();
  const panel = panelAt(useLocation().pathname);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!searchOpen) setQuery('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSearchOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen, setSearchOpen]);

  if (!searchOpen) return null;

  const pages = itemsFor(panel, user).map((n) => ({ ...n, type: 'Page' }));
  const pageMatches = query.length > 1
    ? pages.filter((n) => n.label.toLowerCase().includes(query.toLowerCase()))
    : [];
  const repoMatches = query.length > 1 && panel.id === 'user'
    ? repos.filter((r) => r.name.toLowerCase().includes(query.toLowerCase()))
    : [];

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center pt-24 px-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setSearchOpen(false)} />
      <div className="relative w-full max-w-xl glass-panel bg-surface-850/95 shadow-glass overflow-hidden">
        <div className="flex items-center gap-3 px-4 border-b border-white/[0.06]">
          <Search className="w-4 h-4 text-slate-500" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={panel.id === 'user' ? 'Search pages, repositories...' : 'Search pages...'}
            className="flex-1 bg-transparent py-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
          <kbd className="text-[10px] text-slate-500 border border-white/[0.08] rounded px-1.5 py-0.5">ESC</kbd>
        </div>
        <div className="p-2 max-h-80 overflow-y-auto">
          {query.length <= 1 && (
            <p className="px-3 py-6 text-center text-xs text-slate-500">Type at least 2 characters to search.</p>
          )}
          {query.length > 1 && pageMatches.length === 0 && repoMatches.length === 0 && (
            <p className="px-3 py-6 text-center text-xs text-slate-500">No results for “{query}”.</p>
          )}
          {pageMatches.map((p) => (
            <SearchResult key={p.to} to={p.to} label={p.label} type={p.type} onNavigate={() => setSearchOpen(false)} />
          ))}
          {repoMatches.map((r) => (
            <SearchResult key={r.id} to={`/repositories/${r.id}`} label={r.name} type="Repository" onNavigate={() => setSearchOpen(false)} />
          ))}
        </div>
      </div>
    </div>
  );
}

function SearchResult({ to, label, type, onNavigate }: { to: string; label: string; type: string; onNavigate: () => void }) {
  return (
    <Link
      to={to}
      onClick={onNavigate}
      className="flex items-center justify-between px-3 py-2.5 rounded-lg hover:bg-white/[0.05] transition-colors"
    >
      <span className="text-sm text-slate-200">{label}</span>
      <span className="text-[10px] uppercase tracking-wider text-slate-500">{type}</span>
    </Link>
  );
}
