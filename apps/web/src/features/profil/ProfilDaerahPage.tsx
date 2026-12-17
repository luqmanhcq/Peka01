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
import { Save, Lock, Upload, Download, FileText, Map, Users, Printer, RefreshCw } from 'lucide-react';

interface PlanningSummary {
  total_pns: number;
  total_cpns: number;
  total_pppk: number;
  total_asn: number;
  bup_ta: number;
}

export default function ProfilDaerahPage({ tahun }: { tahun: number }) {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const [profil, setProfil] = useState<any>({});
  const [dirty, setDirty] = useState(false);
  const [planningSummary, setPlanningSummary] = useState<PlanningSummary | null>(null);
  const [loadingPlanning, setLoadingPlanning] = useState(false);
  const [asnManuallyEdited, setAsnManuallyEdited] = useState(false);
  const [bupTaManuallyEdited, setBupTaManuallyEdited] = useState(false);
  const { data: opds } = useOpds();

  // Fetch profil data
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

  // Fetch planning summary for auto-fill
  useEffect(() => {
    let mounted = true;
    setLoadingPlanning(true);
    (async () => {
      try {
        const { data } = await api.get(`/profil/daerah/${tahun}/planning-summary`);
        if (mounted) {
          setPlanningSummary(data);
          // Auto-fill fields if they are empty/zero
          setProfil((prev: any) => {
            const next = { ...prev };
            let changed = false;
            
            // Auto-fill PNS, CPNS, PPPK from planning if empty
            if ((!prev.jml_pns || prev.jml_pns === 0) && data.total_pns > 0) {
              next.jml_pns = data.total_pns;
              changed = true;
            }
            if ((!prev.jml_cpns || prev.jml_cpns === 0) && data.total_cpns > 0) {
              next.jml_cpns = data.total_cpns;
              changed = true;
            }
            if ((!prev.jml_pppk || prev.jml_pppk === 0) && data.total_pppk > 0) {
              next.jml_pppk = data.total_pppk;
              changed = true;
            }
            // Auto-fill ASN (PNS + CPNS + PPPK) if empty
            if ((!prev.jml_asn || prev.jml_asn === 0) && data.total_asn > 0) {
              next.jml_asn = data.total_asn;
              changed = true;
            }
            // Auto-fill BUP TA if empty
            if ((!prev.bup_ta || prev.bup_ta === 0) && data.bup_ta > 0) {
              next.bup_ta = data.bup_ta;
              changed = true;
            }
            return changed ? next : prev;
          });
        }
      } catch {
        // ignore - planning might not exist yet
      } finally {
        if (mounted) setLoadingPlanning(false);
      }
    })();
    return () => { mounted = false; };
  }, [tahun]);

  const set = (k: string, v: string | number | null) => {
    setProfil((p: any) => ({ ...p, [k]: v }));
    setDirty(true);
  };

  // Handler untuk PNS - auto-update ASN jika user belum manual edit ASN
  const handlePnsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value ? parseInt(e.target.value) : null;
    set('jml_pns', val);
    if (!asnManuallyEdited) {
      const cpns = profil.jml_cpns || 0;
      const pppk = profil.jml_pppk || 0;
      const newAsn = (val || 0) + cpns + pppk;
      setProfil((p: any) => ({ ...p, jml_asn: newAsn }));
    }
  };

  const handleCpnsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value ? parseInt(e.target.value) : null;
    set('jml_cpns', val);
    if (!asnManuallyEdited) {
      const pns = profil.jml_pns || 0;
      const pppk = profil.jml_pppk || 0;
      const newAsn = pns + (val || 0) + pppk;
      setProfil((p: any) => ({ ...p, jml_asn: newAsn }));
    }
  };

  const handlePppkChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value ? parseInt(e.target.value) : null;
    set('jml_pppk', val);
    if (!asnManuallyEdited) {
      const pns = profil.jml_pns || 0;
      const cpns = profil.jml_cpns || 0;
      const newAsn = pns + cpns + (val || 0);
      setProfil((p: any) => ({ ...p, jml_asn: newAsn }));
    }
  };

  const handleAsnChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value ? parseInt(e.target.value) : null;
    set('jml_asn', val);
    setAsnManuallyEdited(true);
  };

  const handleBupTaChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value ? parseInt(e.target.value) : null;
    set('bup_ta', val);
    setBupTaManuallyEdited(true);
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

  const handleRefreshPlanning = async () => {
    setLoadingPlanning(true);
    try {
      const { data } = await api.get(`/profil/daerah/${tahun}/planning-summary`);
      setPlanningSummary(data);
      // Re-apply auto-fill
      setProfil((prev: any) => {
        const next = { ...prev };
        let changed = false;
        
        if ((!prev.jml_pns || prev.jml_pns === 0) && data.total_pns > 0) {
          next.jml_pns = data.total_pns;
          changed = true;
        }
        if ((!prev.jml_cpns || prev.jml_cpns === 0) && data.total_cpns > 0) {
          next.jml_cpns = data.total_cpns;
          changed = true;
        }
        if ((!prev.jml_pppk || prev.jml_pppk === 0) && data.total_pppk > 0) {
          next.jml_pppk = data.total_pppk;
          changed = true;
        }
        if ((!prev.jml_asn || prev.jml_asn === 0) && data.total_asn > 0) {
          next.jml_asn = data.total_asn;
          changed = true;
        }
        if ((!prev.bup_ta || prev.bup_ta === 0) && data.bup_ta > 0) {
          next.bup_ta = data.bup_ta;
          changed = true;
        }
        // Reset manual edit flags when refreshing
        setAsnManuallyEdited(false);
        setBupTaManuallyEdited(false);
        return changed ? next : prev;
      });
      notify.success('Data perencanaan dimuat ulang');
    } catch {
      notify.error('Gagal memuat data perencanaan');
    } finally {
      setLoadingPlanning(false);
    }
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
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={handleRefreshPlanning}
                disabled={loadingPlanning}
                title="Muat ulang data dari perencanaan (PNS, CPNS, PPPK, ASN, BUP TA)"
              >
                <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loadingPlanning ? 'animate-spin' : ''}`} />
                {loadingPlanning ? 'Memuat...' : 'Muat Perencanaan'}
              </Button>
              <Button size="sm" onClick={handleSave} disabled={!dirty}>
                <Save className="h-3.5 w-3.5 mr-1.5" />
                Simpan
              </Button>
            </>
          )}
        </div>
      </div>

      {planningSummary && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-blue-800">
          <strong>Data dari Perencanaan (otomatis):</strong>{' '}
          PNS: {planningSummary.total_pns.toLocaleString('id-ID')} |{' '}
          CPNS: {planningSummary.total_cpns.toLocaleString('id-ID')} |{' '}
          PPPK: {planningSummary.total_pppk.toLocaleString('id-ID')} |{' '}
          ASN: {planningSummary.total_asn.toLocaleString('id-ID')} |{' '}
          BUP TA: {planningSummary.bup_ta.toLocaleString('id-ID')}
        </div>
      )}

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
            <Input type="number" value={profil.jml_pns ?? ''} onChange={handlePnsChange} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah CPNS</label>
            <Input type="number" value={profil.jml_cpns ?? ''} onChange={handleCpnsChange} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah PPPK</label>
            <Input type="number" value={profil.jml_pppk ?? ''} onChange={handlePppkChange} disabled={!isAdmin} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Jumlah ASN</label>
            <Input
              type="number"
              value={profil.jml_asn ?? ''}
              onChange={handleAsnChange}
              disabled={!isAdmin}
              title="Diisi otomatis dari PNS+CPNS+PPPK. Bisa diedit manual."
            />
            {asnManuallyEdited && (
              <p className="text-xs text-amber-600 mt-0.5">Diedit manual (tidak ikut auto-sum)</p>
            )}
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">BUP TA</label>
            <Input
              type="number"
              value={profil.bup_ta ?? ''}
              onChange={handleBupTaChange}
              disabled={!isAdmin}
              title="Diisi otomatis dari perhitungan pensiun perencanaan. Bisa diedit manual."
            />
            {bupTaManuallyEdited && (
              <p className="text-xs text-amber-600 mt-0.5">Diedit manual</p>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}