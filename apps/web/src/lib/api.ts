import axios from 'axios';

const API = '/api';

const instance = axios.create({ baseURL: API, withCredentials: true });

// Attach access token on every call
instance.interceptors.request.use((config) => {
  const token = localStorage.getItem('accessToken');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// 401 -> refresh once
let refreshing = false;
let pending: Array<() => void> = [];

instance.interceptors.response.use(
  (res) => res,
  async (err) => {
    const { config, response } = err;
    if (response?.status === 401 && !config._retry && !config.url.includes('/auth/')) {
      if (refreshing) {
        await new Promise<void>((resolve) => pending.push(resolve));
        const token = localStorage.getItem('accessToken');
        if (token) config.headers.Authorization = `Bearer ${token}`;
        return instance.request(config);
      }
      config._retry = true;
      refreshing = true;
      try {
        const rt = localStorage.getItem('refreshToken');
        const { data } = await axios.post(`${API}/auth/refresh`, { refreshToken: rt });
        localStorage.setItem('accessToken', data.accessToken);
        config.headers.Authorization = `Bearer ${data.accessToken}`;
        pending.forEach((fn) => fn());
        pending = [];
        return instance.request(config);
      } catch {
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('user');
        window.location.hash = '#/';
      } finally {
        refreshing = false;
      }
    }
    return Promise.reject(err);
  }
);

export default instance;
