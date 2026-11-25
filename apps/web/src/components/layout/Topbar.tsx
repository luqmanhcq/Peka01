import { useAuthStore } from '../../store/auth';
import { RoleBadge } from '../ui/badge';
import { navigate } from '../../router/hash';

function Title({ page }: { page: string }) {
  switch (page) {
    case 'planning':
      return 'Detail Perencanaan';
    case 'users':
      return 'Pengguna';
    case 'simpeg':
      return 'Sinkronisasi SimPEG';
    default:
      return 'Dashboard';
  }
}

export function Topbar({ page }: { page: string }) {
  const user = useAuthStore((s) => s.user);
  return (
    <div className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200/70 bg-white px-6">
      <button
        type="button"
        onClick={() => navigate('#/')}
        className="text-sm font-medium text-slate-700 hover:text-[#1683d6]"
      >
        {user?.role === 'admin' && <span className="mr-2 text-xs text-slate-400">↩ Dashboard</span>}
      </button>
      <h1 className="text-sm font-semibold text-slate-900">
        <Title page={page} />
      </h1>
      <div className="flex items-center gap-2">
        {user && (
          <>
            <span className="hidden text-sm text-slate-700 md:block">{user.nama}</span>
            <RoleBadge role={user.role} />
          </>
        )}
      </div>
    </div>
  );
}
