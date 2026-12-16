import { create } from 'zustand';
import api from '../lib/api';
import type { AuthUser } from '../lib/types';

const STORAGE_PREFIX = 'peka_';

interface AuthState {
  user: AuthUser | null;
  isLoggedIn: boolean;
  hydrated: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  hydrate: () => void;
}

function readUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}user`);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export const useAuthStore = create<AuthState>()((set) => ({
  user: null,
  isLoggedIn: false,
  hydrated: false,

  hydrate: () => {
    const user = readUser();
    const token = localStorage.getItem(`${STORAGE_PREFIX}accessToken`);
    api.defaults.headers.common['Authorization'] = token
      ? `Bearer ${token}`
      : '';
    set({
      user,
      isLoggedIn: !!(user && token),
      hydrated: true,
    });
  },

  async login(username, password) {
    const { data } = await api.post('/auth/login', { username, password });
    localStorage.setItem(`${STORAGE_PREFIX}accessToken`, data.accessToken);
    localStorage.setItem(`${STORAGE_PREFIX}refreshToken`, data.refreshToken);
    const user: AuthUser = {
      id: data.user.id,
      username: data.user.username,
      nama: data.user.nama,
      role: data.user.role,
      opdIds: data.user.opdIds,
      scopeUnitId: data.user.scopeUnitId,
      scopeKecamatan: data.user.scopeKecamatan,
      scopeLabel: data.user.scopeLabel
    };
    localStorage.setItem(`${STORAGE_PREFIX}user`, JSON.stringify(user));
    set({ user, isLoggedIn: true, hydrated: true });
  },

  logout: () => {
    const rt = localStorage.getItem(`${STORAGE_PREFIX}refreshToken`);
    if (rt) api.post('/auth/logout', { refreshToken: rt }).catch(() => {});
    localStorage.removeItem(`${STORAGE_PREFIX}accessToken`);
    localStorage.removeItem(`${STORAGE_PREFIX}refreshToken`);
    localStorage.removeItem(`${STORAGE_PREFIX}user`);
    api.defaults.headers.common['Authorization'] = '';
    set({ user: null, isLoggedIn: false });
  },
}));