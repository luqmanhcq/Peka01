import { useState } from 'react';
import { useAuthStore } from '../../store/auth';
import { usePlanningYears, useCreateYear, useUpdateJadwal } from '../../hooks/planning';
import type { PlanningYear } from '../../lib/types';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Modal } from '../../components/ui/modal';
import { Input } from '../../components/ui/input';
import { Plus, Calendar, Users, FileText, Lock, Map, BarChart3, Folder, ArrowRight, ClipboardList, CalendarClock, Send } from 'lucide-react';
import { cn } from '../../lib/utils';
import { notify } from '../../components/ui/toast';

function KpiCard({ icon, label, value }: {
  icon: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <Card className="p-3">
      <div className="flex items-center gap-2">
        {icon}
        <div>
          <p className="text-xs text-slate-500">{label}</p>
          <p className="text-xl font-bold tabular-nums text-slate-900">{value.toLocaleString('id-ID')}</p>
        </div>
      </div>
    </Card>
  );
}

export default function DashboardPage() {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const { data: years, isLoading } = usePlanningYears();
  const createYear = useCreateYear();
  const [showNewYear, setShowNewYear] = useState(false);
  const [newTahun, setNewTahun] = useState(new Date().getFullYear() + 1);
  // v3.6: tahun yang sedang diatur jadwal edit/kirimnya (admin)
  const [jadwalYear, setJadwalYear] = useState<PlanningYear | null>(null);

  const yearList = years ?? [];
  const latest = yearList[0];

  return (
    <div className="max-w-7xl mx-auto px-6 py-6">
      <div className="mb-6">
        <h2 className="text-xl font-bold text-slate-900">Tahun Perencanaan</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Kelola dan pantau kebutuhan ASN per tahun perencanaan.
        </p>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
        <KpiCard
          icon={<Users className="h-5 w-5 text-[#30AFFF]" />}
          label="ABK"
          value={latest?.rekap.abk ?? 0}
        />
        <KpiCard
          icon={<FileText className="h-5 w-5 text-emerald-500" />}
          label="Bezetting (PNS+PPPK)"
          value={latest?.rekap.bezettingTotal ?? 0}
        />
        <KpiCard
          icon={<Lock className="h-5 w-5 text-amber-500" />}
          label="Pensiun"
          value={latest?.rekap.pensiun ?? 0}
        />
        <KpiCard
          icon={<Calendar className="h-5 w-5 text-[#30AFFF]" />}
          label="Kebutuhan"
          value={latest?.rekap.kebutuhan ?? 0}
        />
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-20 text-slate-400">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#30AFFF] border-t-transparent" />
        </div>
      )}

      {!isLoading && yearList.length === 0 && (
        <div className="text-center py-20">
          <ClipboardList className="mx-auto mb-4 h-12 w-12 text-slate-300" strokeWidth={1.5} />
          <h3 className="text-lg font-semibold text-slate-900">Belum Ada Tahun Perencanaan</h3>
          <p className="text-sm text-slate-500 mt-1">
            {isAdmin
              ? 'Buat tahun perencanaan pertama untuk memulai.'
              : 'Silakan tunggu admin membuat tahun perencanaan.'}
          </p>
          {isAdmin && (
            <Button className="mt-4" onClick={() => setShowNewYear(true)}>
              <Plus className="h-4 w-4 mr-1.5" />
              Buat Tahun Perencanaan
            </Button>
          )}
        </div>
      )}

      {!isLoading && (yearList.length > 0 || isAdmin) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {yearList.map((y) => (
            <YearCard key={y.id} y={y} onAturJadwal={isAdmin ? setJadwalYear : undefined} />
          ))}
          {isAdmin && <CreateYearCard onClick={() => setShowNewYear(true)} />}
        </div>
      )}

      <Modal
        open={showNewYear}
        onOpenChange={setShowNewYear}
        title="Buat Tahun Perencanaan Baru"
        description="Masukkan tahun perencanaan (akan memproses 5 periode tahunan)."
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Tahun</label>
            <Input
              type="number"
              min={2025}
              max={2099}
              value={newTahun}
              onChange={(e) => setNewTahun(parseInt(e.target.value) || 2026)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setShowNewYear(false)}>
              Batal
            </Button>
            <Button
              size="sm"
              disabled={createYear.isPending}
              onClick={async () => {
                await createYear.mutateAsync(newTahun);
                setShowNewYear(false);
                notify.success(`Tahun ${newTahun} berhasil dibuat`);
              }}
            >
              {createYear.isPending ? 'Memproses…' : 'Buat'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* v3.6: Atur jadwal edit/kirim per tahun (admin) */}
      {jadwalYear && (
        <JadwalModal y={jadwalYear} onClose={() => setJadwalYear(null)} />
      )}
    </div>
  );
}

function JadwalModal({ y, onClose }: { y: PlanningYear; onClose: () => void }) {
  const updateJadwal = useUpdateJadwal();
  const [editMulai, setEditMulai] = useState(toDateInputValue(y.editMulai));
  const [editSelesai, setEditSelesai] = useState(toDateInputValue(y.editSelesai));
  const [kirimMulai, setKirimMulai] = useState(toDateInputValue(y.kirimMulai));
  const [kirimSelesai, setKirimSelesai] = useState(toDateInputValue(y.kirimSelesai));

  const handleSave = async () => {
    if (editMulai && editSelesai && editSelesai < editMulai) {
      notify.error('Tanggal selesai edit harus >= tanggal mulai edit');
      return;
    }
    if (kirimMulai && kirimSelesai && kirimSelesai < kirimMulai) {
      notify.error('Tanggal selesai kirim harus >= tanggal mulai kirim');
      return;
    }
    try {
      await updateJadwal.mutateAsync({
        tahun: y.tahun,
        jadwal: {
          editMulai: editMulai || null,
          editSelesai: editSelesai || null,
          kirimMulai: kirimMulai || null,
          kirimSelesai: kirimSelesai || null,
        },
      });
      notify.success(`Jadwal tahun ${y.tahun} disimpan`);
      onClose();
    } catch (err: any) {
      const msg = err?.response?.data?.message;
      notify.error(Array.isArray(msg) ? msg[0] : msg || 'Gagal menyimpan jadwal');
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Atur Jadwal Tahun ${y.tahun}`}
      description="Tanggal mulai/selesai edit dan kirim perencanaan. Kosongkan tanggal untuk tanpa batas. Tanggal selesai berlaku sampai akhir hari."
    >
      <div className="space-y-5">
        <fieldset className="space-y-3">
          <legend className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <CalendarClock className="h-3.5 w-3.5" /> Masa Edit
          </legend>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Mulai Edit</label>
              <Input type="date" value={editMulai} onChange={(e) => setEditMulai(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Selesai Edit</label>
              <Input type="date" value={editSelesai} onChange={(e) => setEditSelesai(e.target.value)} />
            </div>
          </div>
          <p className="text-[11px] text-slate-400">Masa edit hanya sebagai informasi; tidak membatasi penyimpanan perubahan.</p>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-600">
            <Send className="h-3.5 w-3.5" /> Masa Kirim Usulan
          </legend>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Mulai Kirim</label>
              <Input type="date" value={kirimMulai} onChange={(e) => setKirimMulai(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Selesai Kirim</label>
              <Input type="date" value={kirimSelesai} onChange={(e) => setKirimSelesai(e.target.value)} />
            </div>
          </div>
          <p className="text-[11px] text-slate-400">Di luar masa ini tombol Kirim Usulan nonaktif dan pengiriman ditolak server.</p>
        </fieldset>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={updateJadwal.isPending}>
            Batal
          </Button>
          <Button size="sm" disabled={updateJadwal.isPending} onClick={handleSave}>
            {updateJadwal.isPending ? 'Menyimpan…' : 'Simpan Jadwal'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** ISO timestamp → nilai input `date` (YYYY-MM-DD) dari komponen tanggal lokal. */
function toDateInputValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fmtTanggalSingkat(iso?: string | null): string {
  if (!iso) return '…';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '…';
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

function YearCard({
  y,
  onAturJadwal,
}: {
  y: PlanningYear;
  onAturJadwal?: (y: PlanningYear) => void;
}) {
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const statusColor: Record<string, string> = {
    draft: 'bg-blue-100 text-blue-700',
    final: 'bg-green-100 text-green-700',
    terkunci: 'bg-slate-100 text-slate-600',
  };
  const statusText: Record<string, string> = {
    draft: 'Draft',
    final: 'Final',
    terkunci: 'Terkunci',
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => {
        window.location.hash = `#/planning/${y.tahun}`;
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          window.location.hash = `#/planning/${y.tahun}`;
        }
      }}
      className="text-left rounded-xl border border-slate-200 bg-white p-5 shadow-sm hover:shadow-md hover:border-[#30AFFF]/50 transition-all cursor-pointer"
    >
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Calendar className="h-5 w-5 text-[#30AFFF]" />
          <span className="text-2xl font-bold text-slate-900">{y.tahun}</span>
        </div>
        <span className={cn('text-xs font-medium rounded-full px-2.5 py-0.5', statusColor[y.status] || statusColor.draft)}>
          {statusText[y.status] ?? 'Draft'}
        </span>
      </div>

      <div className="space-y-2">
        <RekapRow icon={<Users className="h-3.5 w-3.5" />} label="ABK" value={y.rekap.abk} />
        <RekapRow
          icon={<FileText className="h-3.5 w-3.5" />}
          label="Bezetting (PNS+PPPK)"
          value={y.rekap.bezettingTotal}
        />
        <RekapRow icon={<Lock className="h-3.5 w-3.5" />} label="Pensiun" value={y.rekap.pensiun} />
        <RekapRow icon={<Calendar className="h-3.5 w-3.5" />} label="Kebutuhan" value={y.rekap.kebutuhan} />
      </div>

      {(y.kirimMulai || y.kirimSelesai || y.editMulai || y.editSelesai) && (
        <div className="mt-3 space-y-1 text-[11px] text-slate-500">
          {(y.editMulai || y.editSelesai) && (
            <p>
              <span className="font-medium text-slate-600">Edit:</span>{' '}
              {fmtTanggalSingkat(y.editMulai)} – {fmtTanggalSingkat(y.editSelesai)}
            </p>
          )}
          {(y.kirimMulai || y.kirimSelesai) && (
            <p>
              <span className="font-medium text-emerald-700">Kirim:</span>{' '}
              {fmtTanggalSingkat(y.kirimMulai)} – {fmtTanggalSingkat(y.kirimSelesai)}
            </p>
          )}
        </div>
      )}

      <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-1">
        {isAdmin && (
          <a
            href={`#/profil/${y.tahun}`}
            title="Profil Daerah"
            onClick={(e) => e.stopPropagation()}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-[#30AFFF]/10 hover:text-[#30AFFF] transition-colors"
          >
            <Map className="h-4 w-4" />
          </a>
        )}
        <a
          href={`#/rekap/${y.tahun}`}
          title="Rekapitulasi"
          onClick={(e) => e.stopPropagation()}
          className="p-1.5 rounded-lg text-slate-400 hover:bg-emerald-500/10 hover:text-emerald-600 transition-colors"
        >
          <BarChart3 className="h-4 w-4" />
        </a>
        <a
          href={`#/dokumen/${y.tahun}`}
          title="Arsip Dokumen — unggah hasil unduhan"
          onClick={(e) => e.stopPropagation()}
          className="p-1.5 rounded-lg text-slate-400 hover:bg-amber-500/10 hover:text-amber-600 transition-colors"
        >
          <Folder className="h-4 w-4" />
        </a>
        {isAdmin && onAturJadwal && (
          <button
            type="button"
            title="Atur jadwal edit/kirim"
            onClick={(e) => {
              e.stopPropagation();
              onAturJadwal(y);
            }}
            className="flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium text-slate-400 hover:bg-[#30AFFF]/10 hover:text-[#30AFFF] transition-colors"
          >
            <CalendarClock className="h-4 w-4" />
            Atur Jadwal
          </button>
        )}
        <span className="ml-auto flex items-center gap-1 text-[10px] text-slate-400">
          Detail <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </div>
  );
}

function CreateYearCard({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/50 p-5 text-slate-400 transition-all hover:border-[#30AFFF]/60 hover:bg-white hover:shadow-md hover:text-[#30AFFF] min-h-[220px]"
    >
      <div className="rounded-full bg-white border border-slate-200 p-3 shadow-sm">
        <Plus className="h-6 w-6" />
      </div>
      <div className="text-center">
        <p className="text-sm font-semibold text-slate-600">Buat Tahun Baru</p>
        <p className="text-xs text-slate-400 mt-0.5">Tambahkan tahun perencanaan berikutnya</p>
      </div>
    </button>
  );
}

function RekapRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-1.5 text-xs text-slate-500">
        {icon}
        {label}
      </div>
      <div className="text-sm font-semibold tabular-nums text-slate-800">
        {value.toLocaleString('id-ID')}
      </div>
    </div>
  );
}
