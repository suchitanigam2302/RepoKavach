import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AxiosError } from 'axios';
import { api, refreshAccessToken, setAccessToken, setForbiddenHandler, setSignedOutHandler } from '@/lib/api';
import { noticeOutage, useRecoveries } from '@/lib/connection';
import { applyTheme } from '@/lib/theme';
import type { TeamMember } from '@/data/types';

export interface Account {
  id: string;
  name: string;
  email: string;
  title: string;
  role: TeamMember['role'];
  workspace: { id: string; name: string };
  twoFactorEnabled: boolean;
  passwordChangedAt: string;
  preferences: {
    theme: 'dark' | 'light' | 'system';
    density: 'comfortable' | 'compact';
    timezone: 'Local' | 'UTC' | 'CET' | 'EST';
    sessionAlerts: boolean;
    notify: { critical: boolean; digest: boolean; pipeline: boolean; weekly: boolean; approvals?: boolean };
  };
}

export interface SignInResult { accessToken: string; user: Account }

interface AuthContextValue {
  status: 'loading' | 'offline' | 'signedOut' | 'signedIn';
  user: Account | null;
  signIn: (result: SignInResult) => void;
  signOut: () => Promise<void>;
  setUser: (user: Account) => void;
  /** Reads the account again, for example after a role change. */
  refreshUser: () => Promise<void>;
  retry: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Account | null>(null);
  const [state, setState] = useState<'loading' | 'offline' | 'ready'>('loading');

  const clear = useCallback(() => { setAccessToken(null); setUser(null); }, []);

  const refreshUser = useCallback(async () => {
    const { data } = await api.get<Account>('/me');
    setUser((current) => current && (current.role === data.role ? current : data));
  }, []);

  /** Picks up an existing session after a page reload. */
  const resume = useCallback(async () => {
    setState('loading');
    try {
      await refreshAccessToken();
      setUser((await api.get<Account>('/me')).data);
      setState('ready');
    } catch (error) {
      clear();
      noticeOutage(error, true);
      setState(error instanceof AxiosError && error.response?.status === 401 ? 'ready' : 'offline');
    }
  }, [clear]);

  useEffect(() => {
    setSignedOutHandler(clear);
    setForbiddenHandler(() => { refreshUser().catch(() => {}); }); // the refusal itself is already shown
    void resume();
  }, [clear, resume, refreshUser]);

  // Opened during an outage: go on as soon as it ends.
  const recoveries = useRecoveries();
  const tried = useRef(recoveries);
  useEffect(() => {
    if (recoveries === tried.current) return;
    tried.current = recoveries;
    if (state === 'offline') void resume();
  }, [recoveries, state, resume]);

  const theme = user?.preferences.theme;
  useEffect(() => { if (theme) applyTheme(theme); }, [theme]);

  const value = useMemo<AuthContextValue>(() => ({
    status: state === 'ready' ? (user ? 'signedIn' : 'signedOut') : state,
    user,
    setUser,
    refreshUser,
    retry: () => void resume(),
    signIn: (result) => { setAccessToken(result.accessToken); setUser(result.user); setState('ready'); },
    signOut: async () => { await api.post('/auth/logout'); clear(); },
  }), [state, user, resume, clear, refreshUser]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

/** Developers and admins may change things; viewers may only look. */
export const useCanEdit = () => useAccount().role !== 'Viewer';

/** For pages behind sign-in, where a user always exists. */
export function useAccount() {
  const { user } = useAuth();
  if (!user) throw new Error('useAccount must be used while signed in');
  return user;
}
