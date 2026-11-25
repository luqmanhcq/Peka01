import {
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { useAuthStore } from '../../store/auth';
import { useOpds } from '../../hooks/planning';
import api from '../../lib/api';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Select } from '../../components/ui/select';
import { Badge } from '../../components/ui/badge';
import { notify } from '../../components/ui/toast';
import { Upload, FileText, Download, Loader2 } from 'lucide-react';

interface DocRow {
  id: string;
  opd: string;
  file_name: string;
  size_bytes: number;
  status: string;
  uploaded_at: string;
  uploader?: string;
}

export default function DokumenPage({ tahun }: { tahun: number }) {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const { data: opds } = useOpds();
  const [opdSel, setOpdSel] = useState<string>('');
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [loading, setLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const opdOptions = useMemo(() => {
    if (!opds) return [];
    const filtered = isAdmin ? opds : opds.filter((o: any) => user?.opdIds?.includes(o.id));
    return filtered.map((o: any) => ({ value: o.id, label: o.nama }));
  }, [opds, isAdmin, user?.opdIds]);

  const effectiveOpd = opdSel || (user?.opdIds?.[0] || '');

  useEffect(() => {
    if (!effectiveOpd) return;
    (async () => {
      try {
        const sp = new URLSearchParams();
        if (effectiveOpd) sp.set('opd', effectiveOpd);
        const { data } = await api.get(`/profil/dokumen/${tahun}?${sp.toString()}`);
        setDocs(data || []);
      } catch {
        // ignore
      }
    })();
  }, [tahun, effectiveOpd]);

  const handleUpload = async (file: File) => {
    if (!effectiveOpd) {
      notify.error('Pilih OPD dulu');
      return;
    }
    setLoading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('opd', effectiveOpd);
      await api.post(`/profil/dokumen/${tahun}/upload`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      notify.success('PDF diunggah');
      // refresh
      const sp = new URLSearchParams();
      if (effectiveOpd) sp.set('opd', effectiveOpd);
      const { data } = await api.get(`/profil/dokumen/${tahun}?${sp.toString()}`);
      setDocs(data || []);
    } catch (e: any) {
      notify.error(e?.response?.data?.message || 'Gagal upload');
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = async (_id: string) => {
    if (!effectiveOpd) return;
    try {
      const res = await api.get(`/profil/dokumen/${tahun}/${effectiveOpd}/latest`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `perencanaan-${tahun}-${effectiveOpd}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      notify.error('Gagal download');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Arsip Dokumen — {tahun}</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Upload PDF hasil tanda tangan operator OPD ({isAdmin ? 'semua OPD' : 'OPD Anda'})
          </p>
        </div>
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-64">
            <Select
              value={effectiveOpd}
              onValueChange={setOpdSel}
              options={isAdmin ? opdOptions : opdOptions}
              placeholder="Pilih OPD"
            />
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUpload(f);
              e.target.value = '';
            }}
          />
          <Button
            size="sm"
            onClick={() => fileRef.current?.click()}
            disabled={loading || !effectiveOpd}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5 mr-1.5" />
            )}
            Upload PDF
          </Button>
          {docs.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleDownload(docs[0].id)}
            >
              <Download className="h-3.5 w-3.5 mr-1.5" />
              Download Terakhir
            </Button>
          )}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
          <p className="text-sm font-semibold text-slate-800">Riwayat Upload</p>
        </div>
        {docs.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-400">
            Belum ada dokumen diunggah.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-xs">
              <thead className="bg-slate-50">
                <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">OPD</th>
                  <th className="px-3 py-2">Nama File</th>
                  <th className="px-3 py-2 text-center">Ukuran</th>
                  <th className="px-3 py-2 text-center">Status</th>
                  <th className="px-3 py-2">Diunggah</th>
                  <th className="px-3 py-2 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                    <td className="px-3 py-2 font-medium text-slate-700">{d.opd}</td>
                    <td className="px-3 py-2">{d.file_name}</td>
                    <td className="px-3 py-2 text-center tabular-nums">
                      {(d.size_bytes / 1024 / 1024).toFixed(1)} MB
                    </td>
                    <td className="px-3 py-2 text-center">
                      <Badge
                        variant={
                          d.status === 'diterima'
                            ? 'green'
                            : d.status === 'diajukan'
                            ? 'amber'
                            : 'slate'
                        }
                      >
                        {d.status}
                      </Badge>
                    </td>
                    <td className="px-3 py-2">
                      {new Date(d.uploaded_at).toLocaleString('id-ID')}
                      {d.uploader && (
                        <span className="ml-1 text-slate-400">({d.uploader})</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDownload(d.id)}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
