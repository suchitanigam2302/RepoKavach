import { useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { AppProvider } from '@/context/AppContext';
import { ToastProvider } from '@/context/ToastContext';
import { DataProvider } from '@/context/DataContext';
import { NotificationProvider } from '@/context/NotificationContext';
import { Sidebar } from '@/components/layout/Sidebar';
import { Topbar } from '@/components/layout/Topbar';
import { AppRoutes } from '@/routes/AppRoutes';

export default function App() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <AppProvider>
      <ToastProvider>
        <DataProvider>
          <NotificationProvider>
            <BrowserRouter>
            <div className="min-h-screen bg-surface-950 relative">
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
                  <main className="flex-1 px-4 lg:px-6 py-8 max-w-[1600px] w-full mx-auto">
                    <AppRoutes />
                  </main>
                </div>
              </div>
            </div>
          </BrowserRouter>
          </NotificationProvider>
        </DataProvider>
      </ToastProvider>
    </AppProvider>
  );
}
