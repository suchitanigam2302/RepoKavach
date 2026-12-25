import { useState } from 'react';
import { useAccount } from '@/context/AuthContext';
import { DataProvider } from '@/context/DataContext';
import { NotificationProvider } from '@/context/NotificationContext';
import { AccountBanner } from '@/components/common/AccountBanner';
import { OutageBanner } from '@/components/common/OutageBanner';
import { AppRoutes } from '@/routes/AppRoutes';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

/** Everything behind sign-in. */
export function AppShell() {
  const { density } = useAccount().preferences;
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <DataProvider>
      <NotificationProvider>
        <div className={`min-h-screen bg-surface-950 relative ${density === 'compact' ? 'compact' : ''}`}>
          <div
            className="pointer-events-none fixed inset-0 opacity-60"
            style={{
              background:
                'radial-gradient(600px circle at 15% 0%, rgba(59,130,246,0.08), transparent 55%), radial-gradient(700px circle at 85% 100%, rgba(139,92,246,0.06), transparent 55%)',
            }}
          />
          <div className="relative flex min-h-screen">
            <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
            <div className="flex-1 flex flex-col min-w-0 min-h-screen">
              <Topbar onOpenMobile={() => setMobileOpen(true)} />
              <OutageBanner />
              <AccountBanner />
              <main className="flex-1 px-4 lg:px-6 py-8 max-w-[1600px] w-full mx-auto">
                <AppRoutes />
              </main>
            </div>
          </div>
        </div>
      </NotificationProvider>
    </DataProvider>
  );
}
