import { lazy, Suspense, useEffect } from 'react';
import { useAuthStore } from './store/auth';
import { useHashRoute, navigate, type Route } from './router/hash';
import { AppShell } from './components/layout/AppShell';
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

function PageLoader() {
  return (
    <div className="flex h-full min-h-[240px] w-full items-center justify-center text-slate-400">
      <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-[#1683d6]" />
      Memuat halaman…
    </div>
  );
}

export default function App() {
  const route = useHashRoute();
  const { isLoggedIn, hydrated } = useAuthStore();
  const role = useAuthStore((s) => s.user?.role);

  // Operator hanya punya menu Dashboard di sidebar, tetapi boleh membuka
  // Perencanaan, Rekap, dan Arsip Dokumen lewat tombol pada kartu tahun.
  const terlarang = (page: Route['page']) =>
    role !== 'admin' &&
    page !== 'dashboard' &&
    page !== 'planning' &&
    page !== 'dokumen' &&
    page !== 'rekap';

  useEffect(() => {
    if (isLoggedIn && terlarang(route.page)) navigate('#/');
  }, [isLoggedIn, role, route.page]);

  if (!hydrated || !useAuthStore.getState().hydrated) {
    useAuthStore.getState().hydrate();
    return (
      <div className="flex h-screen w-full items-center justify-center bg-canvas text-slate-500">
        Memuat…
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
