import { useState } from 'react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { navigate } from '../../router/hash';
import type { Route } from '../../router/hash';
import { cn } from '../../lib/utils';

export function AppShell({
  route,
  children,
}: {
  route: Route;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const nav = (h: string) => {
    navigate(h);
    setMobileOpen(false);
  };

  return (
    <div className="flex h-[100dvh] bg-canvas text-slate-800">
      {/* Desktop sidebar */}
      <div className="hidden lg:block">
        <Sidebar onNavigate={nav} current={route} />
      </div>

      {/* Mobile sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
          />
          <div className="absolute left-0 top-0 h-full">
            <Sidebar onNavigate={nav} current={route} />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200/70 bg-white px-4 lg:px-6">
          <button
            type="button"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="Buka menu"
          >
            ☰
          </button>
          <div className={cn('hidden flex-1 lg:block')} />
          <Topbar page={route.page} />
        </div>
        <main className="flex-1 overflow-x-hidden overflow-y-auto p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
