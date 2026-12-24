import { createContext, useContext, type ReactNode } from 'react';
import type { Repo } from '@/data/types';
import { useApi, type ApiState } from '@/lib/useApi';

/** Connected repositories, shared by the Repositories page and the search box. */
const DataContext = createContext<ApiState<Repo[]> | null>(null);

const isBusy = (repo: Repo) => repo.status === 'queued' || repo.status === 'running';

export function DataProvider({ children }: { children: ReactNode }) {
  const repos = useApi<Repo[]>('/repositories', (list) => (list.some(isBusy) ? 5000 : null));
  return <DataContext.Provider value={repos}>{children}</DataContext.Provider>;
}

export function useRepos() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useRepos must be used within DataProvider');
  return ctx;
}
