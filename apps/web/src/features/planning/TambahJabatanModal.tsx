import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { Modal } from '../../components/ui/modal';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { notify } from '../../components/ui/toast';
import { Loader2 } from 'lucide-react';
import { useCreateJabatanSatuan } from '../../hooks/planning';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tahun: number;
  opdId: string;
  tahunKolom: number[];
  unitOptions: { value: string; label: string }[];
  onSuccess?: () => void;
}

/** Form Tambah Jabatan (admin-only): unit + master jabatan + seluruh nilai perencanaan. */
export default function TambahJabatanModal({
  open, onOpenChange, tahun, opdId, tahunKolom, unitOptions, onSuccess,
}: Props) {
  const [unitId, setUnitId] = useState('');
  const [jabatanId, setJabatanId] = useState('');
  const [cari, setCari] = useState('');
  const [abk, setAbk] = useState('0');
  const [pensiun, setPensiun] = useState<string[]>(['0', '0', '0', '0', '0']);
  const [kebutuhan, setKebutuhan] = useState<string[]>(['0', '0', '0', '0', '0']);
  const [prioritas, setPrioritas] = useState('');

  const mut = useCreateJabatanSatuan();

  useEffect(() => {
    if (!open) return;
    setUnitId('');
    setJabatanId('');
    setCari('');
    setAbk('0');
    setPensiun(['0', '0', '0', '0', '0']);
    setKebutuhan(['0', '0', '0', '0', '0']);
    setPrioritas('');
  }, [open]);

  const { data: master = [], isFetching } = useQuery({
    queryKey: ['jabatan-master', cari],
    queryFn: async () => {
      const { data } = await api.get(`/planning/jabatan-master?q=${encodeURIComponent(cari)}`);
      return (data || []) as { id: string; nama: string; jenis?: string; kelas?: string }[];
    },
    enabled: open,
  });

  const isi = (arr: string[], i: number, v: string, set: (x: string[]) => void) => {
    const next = [...arr];
    next[i] = v;
    set(next);
  };

  const simpan = async () => {
    if (!unitId || !jabatanId) {
      notify.error('Pilih unit dan jabatan dulu');
      return;
    }
    try {
      await mut.mutateAsync({
        tahun,
        opdId,
        unitId,
        jabatanId,
        abk: Math.max(0, parseInt(abk) || 0),
        pensiun: pensiun.map((v) => Math.max(0, parseInt(v) || 0)),
        kebutuhan: kebutuhan.map((v) => Math.max(0, parseInt(v) || 0)),
        prioritas: prioritas === '' ? null : Math.max(0, parseInt(prioritas) || 0),
      });
      notify.success('Jabatan berhasil ditambahkan');
      onOpenChange(false);
      onSuccess?.();
    } catch (e: any) {
      notify.error(e?.response?.data?.message || 'Gagal menambah jabatan');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Tambah Jabatan"
      description={`Tahun ${tahun} — isi seluruh data perencanaan`}
      className="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Unit</label>
            <Select
              value={unitId}
              onValueChange={setUnitId}
              options={unitOptions}
              placeholder="Pilih unit"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Cari Jabatan</label>
            <Input value={cari} onChange={(e: any) => setCari(e.target.value)} placeholder="Nama jabatan" />
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">Jabatan</label>
          <Select
            value={jabatanId}
            onValueChange={setJabatanId}
            options={master.map((j) => ({ value: j.id, label: j.nama }))}
            placeholder={isFetching ? 'Memuat…' : 'Pilih jabatan'}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">ABK</label>
            <Input type="number" min={0} value={abk} onChange={(e: any) => setAbk(e.target.value)} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Prioritas {tahun}</label>
            <Input type="number" min={0} value={prioritas} onChange={(e: any) => setPrioritas(e.target.value)} placeholder="—" />
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-700 mb-2">Pensiun per tahun</p>
          <div className="grid grid-cols-5 gap-2">
            {tahunKolom.map((t, i) => (
              <div key={t}>
                <label className="text-[10px] text-slate-500 block mb-1">{t}</label>
                <Input type="number" min={0} value={pensiun[i] ?? '0'} onChange={(e: any) => isi(pensiun, i, e.target.value, setPensiun)} />
              </div>
            ))}
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-700 mb-2">Kebutuhan per tahun</p>
          <div className="grid grid-cols-5 gap-2">
            {tahunKolom.map((t, i) => (
              <div key={t}>
                <label className="text-[10px] text-slate-500 block mb-1">{t}</label>
                <Input type="number" min={0} value={kebutuhan[i] ?? '0'} onChange={(e: any) => isi(kebutuhan, i, e.target.value, setKebutuhan)} />
              </div>
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button size="sm" onClick={simpan} disabled={mut.isPending}>
            {mut.isPending && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
            Simpan Jabatan
          </Button>
        </div>
      </div>
    </Modal>
  );
}
