import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AxiosError } from 'axios';
import { api, refreshAccessToken, setAccessToken, setForbiddenHandler, setShownWorkspace, setSignedOutHandler, setWorkspaceChangedHandler } from '@/lib/api';
import { noticeOutage, useRecoveries } from '@/lib/connection';
import { applyTheme } from '@/lib/theme';
import type { OrganizationPermission, OrganizationRole, TeamMember } from '@/data/types';

export interface Account {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  /** An address that still has to be confirmed. */
  pendingEmail: string | null;
  title: string;
  role: TeamMember['role'];
  /** Runs this server, so may open the platform panel. */
  platformAdmin: boolean;
  workspace: { id: string; name: string };
  organization: { id: string; name: string; /** When it will be deleted, if an Owner asked for that. */ deleteAt: string | null; role: OrganizationRole; permissions: OrganizationPermission[] };
  /** Every workspace this person can open, in all their organizations. */
  workspaces: { id: string; name: string; role: TeamMember['role']; organization: { id: string; name: string } }[];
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
  /** Continues in another workspace. Every page starts afresh there. */
  openWorkspace: (id: string) => Promise<void>;
  retry: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, show] = useState<Account | null>(null);
  const [state, setState] = useState<'loading' | 'offline' | 'ready'>('loading');

  const setUser = useCallback((account: Account | null) => { setShownWorkspace(account?.workspace.id ?? null); show(account); }, []);

  const clear = useCallback(() => { setAccessToken(null); setUser(null); }, [setUser]);

  const refreshUser = useCallback(async () => {
    const { data } = await api.get<Account>('/me');
    show((current) => { // unchanged: the same object, so that nothing is drawn again
      if (!current) return current;
      setShownWorkspace(data.workspace.id);
      return JSON.stringify(current) === JSON.stringify(data) ? current : data;
    });
  }, []);

  const openWorkspace = useCallback(async (id: string) => { setUser((await api.put<Account>('/me/workspace', { workspace: id })).data); }, [setUser]);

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
  }, [clear, setUser]);

  useEffect(() => {
    setSignedOutHandler(clear);
    setForbiddenHandler(() => { refreshUser().catch(() => {}); }); // the refusal itself is already shown
    setWorkspaceChangedHandler(() => { setShownWorkspace(null); refreshUser().catch(() => {}); }); // follow the other tab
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
    openWorkspace,
    retry: () => void resume(),
    signIn: (result) => { setAccessToken(result.accessToken); setUser(result.user); setState('ready'); },
    signOut: async () => { await api.post('/auth/logout'); clear(); },
  }), [state, user, resume, clear, refreshUser, setUser, openWorkspace]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

/** Developers and admins may change things; viewers may only look. */
export const useCanEdit = () => useAccount().role !== 'Viewer';

/** Policies, approval deadlines and security events: for admins of the workspace, and for people with this permission in the organization. */
export const useManagesSecurity = () => {
  const { role, organization } = useAccount();
  return role === 'Admin' || organization.permissions.includes('security');
};

/** For pages behind sign-in, where a user always exists. */
export function useAccount() {
  const { user } = useAuth();
  if (!user) throw new Error('useAccount must be used while signed in');
  return user;
}
