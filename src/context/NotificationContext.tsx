import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { AppNotification } from '@/data/types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/useAction';
import { useApi } from '@/lib/useApi';

interface NotificationContextValue {
  notifications: AppNotification[];
  unreadCount: number;
  markRead: (id: string) => void;
  markAllRead: () => void;
  remove: (id: string) => void;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { data, reload } = useApi<AppNotification[]>('/notifications', () => 15_000);
  const { act } = useAction();

  const value = useMemo<NotificationContextValue>(() => {
    const change = (request: () => Promise<unknown>) => void act(async () => { await request(); await reload(); });
    const notifications = data ?? [];
    return {
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
      markRead: (id) => change(() => api.post('/notifications/read', { id })),
      markAllRead: () => change(() => api.post('/notifications/read', {})),
      remove: (id) => change(() => api.delete(`/notifications/${id}`)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- act only wraps stable setters
  }, [data, reload]);

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotifications must be used within NotificationProvider');
  return ctx;
}
