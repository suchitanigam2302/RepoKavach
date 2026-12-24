import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AxiosError } from 'axios';
import { api, refreshAccessToken, setAccessToken, setSignedOutHandler } from '@/lib/api';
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
    notify: { critical: boolean; digest: boolean; pipeline: boolean; weekly: boolean };
  };
}

export interface SignInResult { accessToken: string; user: Account }

interface AuthContextValue {
  status: 'loading' | 'offline' | 'signedOut' | 'signedIn';
  user: Account | null;
  signIn: (result: SignInResult) => void;
  signOut: () => Promise<void>;
  setUser: (user: Account) => void;
  retry: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Account | null>(null);
  const [state, setState] = useState<'loading' | 'offline' | 'ready'>('loading');

  const clear = useCallback(() => { setAccessToken(null); setUser(null); }, []);

  /** Picks up an existing session after a page reload. */
  const resume = useCallback(async () => {
    setState('loading');
    try {
      await refreshAccessToken();
      setUser((await api.get<Account>('/me')).data);
      setState('ready');
    } catch (error) {
      clear();
      setState(error instanceof AxiosError && error.response?.status === 401 ? 'ready' : 'offline');
    }
  }, [clear]);

  useEffect(() => {
    setSignedOutHandler(clear);
    void resume();
  }, [clear, resume]);

  const value = useMemo<AuthContextValue>(() => ({
    status: state === 'ready' ? (user ? 'signedIn' : 'signedOut') : state,
    user,
    setUser,
    retry: () => void resume(),
    signIn: (result) => { setAccessToken(result.accessToken); setUser(result.user); setState('ready'); },
    signOut: async () => { await api.post('/auth/logout'); clear(); },
  }), [state, user, resume, clear]);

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
