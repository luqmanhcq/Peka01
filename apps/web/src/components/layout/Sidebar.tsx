import {
  LogOut,
  LayoutDashboard,
  Waypoints,
  UsersRound,
  ClipboardList,
  type LucideIcon,
} from 'lucide-react';
import { useAuthStore } from '../../store/auth';
import { Button } from '../ui/button';
import { cn } from '../../lib/utils';
import type { Route } from '../../router/hash';
import { navigate } from '../../router/hash';

export interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
  hash: string;
  adminOnly?: boolean;
}

const navItems: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, hash: '#/' },
  { key: 'mapping', label: 'Mapping Manual', icon: Waypoints, hash: '#/mapping', adminOnly: true },
  { key: 'users', label: 'Pengguna', icon: UsersRound, hash: '#/users', adminOnly: true },
];

export function Sidebar({ onNavigate, current }: {
  onNavigate: (h: string) => void;
  current: Route;
}) {
  const role = useAuthStore((s) => s.user?.role);
  const isAdmin = role === 'admin';
  const items = navItems.filter((i) => !i.adminOnly || isAdmin);
  const activeKey = current.page === 'planning' ? 'planning' : current.page;

  return (
    <aside className="flex w-[230px] shrink-0 flex-col h-[100dvh] bg-white border-r border-slate-200/70">
      <div className="flex h-14 items-center gap-2 border-b border-slate-200/70 px-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-sm font-bold text-[#1683d6]">P</div>
        <div>
          <p className="text-sm font-bold leading-none text-slate-900">PEKA</p>
          <p className="mt-0.5 text-[10px] text-slate-400">Perencanaan ASN</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 p-3">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => onNavigate(item.hash)}
            className={cn(
              'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors',
              activeKey === item.key
                ? 'bg-primary/10 font-medium text-[#1683d6]'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            )}
          >
            <item.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
            {item.label}
          </button>
        ))}

        {current.page === 'planning' && (
          <button
            type="button"
            onClick={() => onNavigate(`#/planning/${current.tahun}`)}
            className={cn(
              'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm',
              'bg-primary/10 font-medium text-[#1683d6]'
            )}
          >
            <ClipboardList className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
            Perencanaan {current.tahun}
          </button>
        )}

      </nav>

      <div className="border-t border-slate-200/70 p-3 pb-20 lg:pb-3">
        <div className="mb-2 px-2">
          <p className="truncate text-sm font-medium text-slate-800">
            {useAuthStore.getState().user?.nama ?? '—'}
          </p>
          <p className="text-[11px] text-slate-400 capitalize">{role}</p>
        </div>
        <Button variant="ghost" size="sm" className="w-full justify-start text-slate-500 hover:text-red-600" onClick={() => useAuthStore.getState().logout()}>
          <LogOut className="h-4 w-4" />
          Keluar
        </Button>
      </div>
    </aside>
  );
}
