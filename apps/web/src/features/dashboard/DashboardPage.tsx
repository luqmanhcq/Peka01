import { useState } from 'react';
import { useAuthStore } from '../../store/auth';
import { usePlanningYears, useCreateYear } from '../../hooks/planning';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Modal } from '../../components/ui/modal';
import { Input } from '../../components/ui/input';
import { Plus, Calendar, Users, FileText, Lock, Map, BarChart3, Folder, ArrowRight, ClipboardList } from 'lucide-react';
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
            <YearCard key={y.id} y={y} />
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
    </div>
  );
}

function YearCard({
  y,
}: {
  y: {
    id: string;
    tahun: number;
    status: string;
    rekap: { abk: number; bezettingTotal: number; pensiun: number; kebutuhan: number };
  }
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
