import { lazy, Suspense, useEffect } from 'react';
import { useAuthStore } from './store/auth';
import { useHashRoute, navigate, type Route } from './router/hash';
import { AppShell } from './components/layout/AppShell';
import { Spinner } from './components/ui/Loading';
import { Toaster } from 'sonner';
import './index.css';

// v3.0: Lazy loading — tiap halaman dipecah ke chunk terpisah.
const LoginPage = lazy(() => import('./features/auth/LoginPage'));
const DashboardPage = lazy(() => import('./features/dashboard/DashboardPage'));
const DetailPage = lazy(() => import('./features/planning/DetailPage'));
const UsersPage = lazy(() => import('./features/users/UsersPage'));
const MappingManualPage = lazy(() => import('./features/planning/MappingManualPage'));
const ProfilDaerahPage = lazy(() => import('./features/profil/ProfilDaerahPage'));
const RekapPage = lazy(() => import('./features/rekap/RekapPage'));
const DokumenPage = lazy(() => import('./features/dokumen/DokumenPage'));
// v3.5: Usulan page
const UsulanPage = lazy(() => import('./features/usulan/UsulanPage'));

function PageLoader() {
  return (
    <div className="flex h-full min-h-[240px] w-full flex-col items-center justify-center gap-3 text-slate-500">
      <Spinner size="lg" aria-label="Memuat halaman…" />
      <span className="text-sm">Memuat halaman…</span>
    </div>
  );
}

export default function App() {
  const route = useHashRoute();
  const { isLoggedIn, hydrated } = useAuthStore();
  const role = useAuthStore((s) => s.user?.role);

  // Role unit baru (upt_kesehatan, operator_pendidikan):
  // - Bisa akses: dashboard, planning (read-only scoped), usulan (mine)
  // - TIDAK bisa: dokumen (upload PDF), rekap, profil, mapping, users
  // Operator (lama): dashboard, planning, dokumen, rekap
  // Admin: semua
  const terlarang = (page: Route['page']) =>
    role !== 'admin' &&
    page !== 'dashboard' &&
    page !== 'planning' &&
    page !== 'usulan' &&
    (role === 'operator' ? !(page === 'dokumen' || page === 'rekap') : true);

  useEffect(() => {
    if (isLoggedIn && terlarang(route.page)) navigate('#/');
  }, [isLoggedIn, role, route.page]);

  if (!hydrated || !useAuthStore.getState().hydrated) {
    useAuthStore.getState().hydrate();
    return (
      <div className="flex h-screen w-full flex-col items-center justify-center gap-3 bg-canvas text-slate-500">
        <Spinner size="lg" aria-label="Memuat…" />
        <span className="text-sm">Memuat…</span>
      </div>
    );
  }

  if (!isLoggedIn) {
    return (
      <>
        <Suspense fallback={<PageLoader />}><LoginPage /></Suspense>
        <Toaster position="bottom-right" richColors closeButton />
      </>
    );
  }

  const render = (r: Route) => {
    if (terlarang(r.page)) {
      return <DashboardPage />;
    }
    switch (r.page) {
      case 'planning':
        return <DetailPage tahun={r.tahun} />;
      case 'mapping':
        return <MappingManualPage />;
      case 'users':
        return <UsersPage />;
      case 'profil':
        return <ProfilDaerahPage tahun={r.tahun} />;
      case 'rekap':
        return <RekapPage tahun={r.tahun} />;
      case 'dokumen':
        return <DokumenPage tahun={r.tahun} />;
      case 'usulan':
        return <UsulanPage mode={r.mode} tahun={r.tahun} />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <AppShell route={route}>
      <Suspense fallback={<PageLoader />}>{render(route)}</Suspense>
      <Toaster position="bottom-right" richColors closeButton />
    </AppShell>
  );
}