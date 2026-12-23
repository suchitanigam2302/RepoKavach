import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { repos as seedRepos, policies as seedPolicies, teamMembers as seedTeam, integrations as seedIntegrations } from '@/data/mock';
import type { Repo, Policy, TeamMember, Integration } from '@/data/types';

interface DataContextValue {
  repos: Repo[];
  addRepo: (repo: Omit<Repo, 'id'>) => void;
  removeRepo: (id: string) => void;
  policies: Policy[];
  togglePolicy: (id: string) => void;
  updatePolicy: (id: string, patch: Partial<Policy>) => void;
  addPolicy: (policy: Omit<Policy, 'id'>) => void;
  removePolicy: (id: string) => void;
  team: TeamMember[];
  addMember: (member: Omit<TeamMember, 'id'>) => void;
  removeMember: (id: string) => void;
  integrations: Integration[];
  toggleIntegration: (id: string) => void;
  updateIntegrationConfig: (id: string, label: string, value: string) => void;
}

const DataContext = createContext<DataContextValue | null>(null);

export function DataProvider({ children }: { children: ReactNode }) {
  const [repos, setRepos] = useState<Repo[]>(seedRepos);
  const [policies, setPolicies] = useState<Policy[]>(seedPolicies);
  const [team, setTeam] = useState<TeamMember[]>(seedTeam);
  const [integrations, setIntegrations] = useState<Integration[]>(seedIntegrations);

  const value = useMemo<DataContextValue>(() => ({
    repos,
    addRepo: (repo) => setRepos((prev) => [{ ...repo, id: `r${Date.now()}` }, ...prev]),
    removeRepo: (id) => setRepos((prev) => prev.filter((r) => r.id !== id)),
    policies,
    togglePolicy: (id) =>
      setPolicies((prev) => prev.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p))),
    updatePolicy: (id, patch) =>
      setPolicies((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p))),
    addPolicy: (policy) => setPolicies((prev) => [...prev, { ...policy, id: `p${Date.now()}` }]),
    removePolicy: (id) => setPolicies((prev) => prev.filter((p) => p.id !== id)),
    team,
    addMember: (member) => setTeam((prev) => [...prev, { ...member, id: `t${Date.now()}` }]),
    removeMember: (id) => setTeam((prev) => prev.filter((m) => m.id !== id)),
    integrations,
    toggleIntegration: (id) =>
      setIntegrations((prev) => prev.map((i) => (i.id === id ? { ...i, connected: !i.connected } : i))),
    updateIntegrationConfig: (id, label, value) =>
      setIntegrations((prev) =>
        prev.map((i) =>
          i.id === id
            ? { ...i, config: i.config?.map((c) => (c.label === label ? { ...c, value } : c)) }
            : i
        )
      ),
  }), [repos, policies, team, integrations]);

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used within DataProvider');
  return ctx;
}
