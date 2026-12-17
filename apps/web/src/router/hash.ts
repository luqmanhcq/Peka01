import { useEffect, useState } from 'react';

export type Route =
  | { page: 'dashboard' }
  | { page: 'planning'; tahun: number }
  | { page: 'mapping' }
  | { page: 'users' }
  | { page: 'profil'; tahun: number }
  | { page: 'rekap'; tahun: number }
  | { page: 'dokumen'; tahun: number }
  | { page: 'usulan'; mode?: 'mine' | 'verify'; tahun?: number };

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, '');
  const m = h.match(/^\/planning\/(\d+)(?:\?.*)?$/);
  if (m) return { page: 'planning', tahun: parseInt(m[1]) };
  const mp = h.match(/^\/profil(?:\/(\d+))?$/);
  if (mp) return { page: 'profil', tahun: parseInt(mp[1] || String(new Date().getFullYear() + 1)) };
  const mr = h.match(/^\/rekap(?:\/(\d+))?$/);
  if (mr) return { page: 'rekap', tahun: parseInt(mr[1] || String(new Date().getFullYear() + 1)) };
  // v3.0: route cetak dari DetailPage — dulu jatuh ke dashboard.
  const mpr = h.match(/^\/print-perencanaan\/(\d+)(?:\?.*)?$/);
  if (mpr) return { page: 'rekap', tahun: parseInt(mpr[1]) };
  const md = h.match(/^\/dokumen(?:\/(\d+))?$/);
  if (md) return { page: 'dokumen', tahun: parseInt(md[1] || String(new Date().getFullYear() + 1)) };
  if (h === '/mapping') return { page: 'mapping' };
  if (h === '/users') return { page: 'users' };
  // v3.5: usulan routes
  const mu = h.match(/^\/usulan(?:\/(\d+))?(?:\?(.*))?$/);
  if (mu) {
    const mode = new URLSearchParams(mu[2] || '').get('mode') as 'mine' | 'verify' | null;
    return { page: 'usulan', mode: mode || undefined, tahun: mu[1] ? parseInt(mu[1]) : undefined };
  }
  return { page: 'dashboard' };
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const handler = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, []);
  return route;
}

export function navigate(hash: string) {
  window.location.hash = hash;
}