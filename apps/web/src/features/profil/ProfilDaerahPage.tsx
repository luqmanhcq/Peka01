import {
  useEffect,
  useMemo,
  useState,
  useRef
} from 'react';
import { useAuthStore } from '../../store/auth';
import { useOpds } from '../../hooks/planning';
import api from '../../lib/api';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { Badge } from '../../components/ui/badge';
import { notify } from '../../components/ui/toast';
import { Save, Lock, Upload, Download, FileText, Map, Users, Printer } from 'lucide-react';

export default function ProfilDaerahPage({ tahun }: { tahun: number }) {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const [profil, setProfil] = useState<any>({});
  const [dirty, setDirty] = useState(false);
  const { data: opds } = useOpds();

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get(`/profil/daerah/${tahun}`);
        setProfil(data.data || {});
      } catch {
        // ignore
      }
    })();
  }, [tahun]);

  const set = (k: string, v: string | number | null) => {
    setProfil((p: any) => ({ ...p, [k]: v }));
    setDirty(true);
  };

  const handleSave = async () => {
    try {
      await api.put(`/profil/daerah/${tahun}`, profil);
      notify.success('Profil daerah disimpan');
      setDirty(false);
    } catch {
      notify.error('Gagal menyimpan');
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Profil Daerah — {tahun}</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {isAdmin ? 'Data profil dapat diedit (khusus admin).' : 'Data profil (read-only untuk operator)'}
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={handlePrint}>
            <Printer className="h-3.5 w-3.5 mr-1.5" />
            Cetak
          </Button>
          {isAdmin && (
            <Button size="sm" onClick={handleSave} disabled={!dirty}>
              <Save className="h-3.5 w-3.5 mr-1.5" />
              Simpan
            </Button>
          )}
        </div>
      </div>

      <Card className="p-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Nama Kabupaten</label>
            <Input value={profil.nama_daerah ?? ''} onChange={(e: any) => set('nama_daerah', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Kondisi Geografis</label>
            <Input value={profil.kondisi_geografis ?? ''} onChange={(e: any) => set('kondisi_geografis', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Luas Daratan (Km²)</label>
            <Input type="number" value={profil.luas_daratan ?? ''} onChange={(e: any) => set('luas_daratan', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Luas Perairan (Km²)</label>
            <Input type="number" value={profil.luas_perairan ?? ''} onChange={(e: any) => set('luas_perairan', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah Kecamatan</label>
            <Input type="number" value={profil.jumlah_kecamatan ?? ''} onChange={(e: any) => set('jumlah_kecamatan', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah Kelurahan/Desa</label>
            <Input value={profil.jumlah_kelurahan_desa ?? ''} onChange={(e: any) => set('jumlah_kelurahan_desa', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">PAD</label>
            <Input value={profil.pad ?? ''} onChange={(e: any) => set('pad', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Belanja Aparatur</label>
            <Input value={profil.belanja_aparatur ?? ''} onChange={(e: any) => set('belanja_aparatur', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Belanja Publik</label>
            <Input value={profil.belanja_publik ?? ''} onChange={(e: any) => set('belanja_publik', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">PDRB</label>
            <Input value={profil.pdrb ?? ''} onChange={(e: any) => set('pdrb', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah Penduduk</label>
            <Input value={profil.jumlah_penduduk ?? ''} onChange={(e: any) => set('jumlah_penduduk', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah Kebutuhan</label>
            <Input type="number" value={profil.jml_kebutuhan ?? ''} onChange={(e: any) => set('jml_kebutuhan', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah PNS</label>
            <Input type="number" value={profil.jml_pns ?? ''} onChange={(e: any) => set('jml_pns', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah CPNS</label>
            <Input type="number" value={profil.jml_cpns ?? ''} onChange={(e: any) => set('jml_cpns', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah PPPK</label>
            <Input type="number" value={profil.jml_pppk ?? ''} onChange={(e: any) => set('jml_pppk', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah PNS s.d. Maret</label>
            <Input type="number" value={profil.jml_pns_maret ?? ''} onChange={(e: any) => set('jml_pns_maret', e.target.value)} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">BUP TA</label>
            <Input type="number" value={profil.bup_ta ?? ''} onChange={(e: any) => set('bup_ta', e.target.value)} disabled={!isAdmin} />
          </div>
        </div>
      </Card>
    </div>
  );
}
