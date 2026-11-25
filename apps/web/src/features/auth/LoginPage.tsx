import { useState } from 'react';
import { useAuthStore } from '../../store/auth';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { notify } from '../../components/ui/toast';
import { ShieldCheck, Eye, EyeOff } from 'lucide-react';

export default function LoginPage() {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const login = useAuthStore((s) => s.login);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(username, password);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Login gagal, periksa kredensial');
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-white px-4 py-8">
      <div className="w-full max-w-md">
        <div className="rounded-2xl border border-slate-100 bg-white p-8 shadow-[0_18px_45px_-18px_rgba(22,131,214,0.45)]">
          {/* Brand */}
          <div className="mb-8 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1683d6]/10 text-xl font-bold text-[#1683d6]">
              P
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">PEKA</h1>
            <p className="mt-1 text-sm text-slate-500">Sistem Perencanaan Kebutuhan ASN</p>
            <p className="text-xs text-slate-400">Pemerintah Kabupaten Lamongan</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Username</label>
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                required
                autoFocus
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
              <div className="relative">
                <Input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  className="pr-10"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  onClick={() => setShowPw(!showPw)}
                  aria-label={showPw ? 'Sembunyikan' : 'Lihat password'}
                >
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <Button type="submit" disabled={loading} className="min-h-11 w-full">
              {loading ? 'Memproses…' : 'Masuk'}
            </Button>
          </form>

          <div className="my-6 flex items-center gap-3 text-xs text-slate-400">
            <span className="h-px flex-1 bg-slate-100" />
            atau
            <span className="h-px flex-1 bg-slate-100" />
          </div>

          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full"
            onClick={() => notify.info('Login SSO SimPEG segera tersedia')}
          >
            <ShieldCheck className="mr-2 h-4 w-4" />
            Masuk dengan SSO SimPEG
          </Button>
        </div>
      </div>
    </div>
  );
}
