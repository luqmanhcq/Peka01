import React, { useState, useEffect, useMemo, type ReactNode } from 'react';
import { useAuthStore } from '../../store/auth';
import { useMySubmissions, useVerificationList, useSubmissionDetail, useUpdateSubmissionStatus, useSubmitUsulan } from '../../hooks/usulan';
import { usePlanningYears } from '../../hooks/planning';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Select } from '../../components/ui/select';
import { Modal } from '../../components/ui/modal';
import { LoadingOverlay, Spinner } from '../../components/ui/Loading';
import { cn } from '../../lib/utils';
import { navigate, type Route } from '../../router/hash';
import type { SubmissionStatus } from '../../lib/types';
import { ClipboardList, Send, CheckCircle, AlertCircle, XCircle, RotateCcw, Filter, Eye, MessageSquare } from 'lucide-react';
import { notify } from '../../components/ui/toast';

const statusStyles: Record<SubmissionStatus, { bg: string; text: string; label: string }> = {
  draf: { bg: 'bg-slate-100', text: 'text-slate-700', label: 'Draf' },
  dikirim: { bg: 'bg-blue-50', text: 'text-blue-700', label: 'Dikirim' },
  revisi: { bg: 'bg-amber-50', text: 'text-amber-700', label: 'Revisi' },
  verifikasi_dinas: { bg: 'bg-emerald-50', text: 'text-emerald-700', label: 'Verifikasi Dinas' },
};

const statusIcons: Record<SubmissionStatus, any> = {
  draf: <ClipboardList className="h-4 w-4" />,
  dikirim: <Send className="h-4 w-4" />,
  revisi: <RotateCcw className="h-4 w-4" />,
  verifikasi_dinas: <CheckCircle className="h-4 w-4" />,
};

function StatusBadge({ status }: { status: SubmissionStatus }) {
  const s = statusStyles[status];
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium', s.bg, s.text)}>
      {statusIcons[status]}
      {s.label}
    </span>
  );
}

interface SubmissionRow {
  id: string;
  tahun?: number;
  opd_nama: string;
  opd_id: string;
  scope_label: string;
  scope_type: 'unit' | 'kecamatan';
  scope_key: string;
  status: SubmissionStatus;
  catatan: string | null;
  submitted_at: string | null;
  verified_at: string | null;
  submitter_nama: string;
  verifier_nama: string | null;
}

interface TableColumn {
  header: string;
  render: (row: any) => ReactNode;
}

/** Header dan sel diambil dari SATU definisi kolom yang sama — tidak bisa bergeser/tertukar. */
function SimpleTable({ columns, rows, emptyMessage }: {
  columns: TableColumn[];
  rows: any[];
  emptyMessage: string;
}) {
  if (!rows || rows.length === 0) {
    return <div className="flex h-[300px] items-center justify-center text-slate-400">{emptyMessage}</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px]">
        <thead className="bg-slate-50">
          <tr>
            {columns.map((c, i) => <th key={i} className="p-1 text-left font-medium text-slate-600">{c.header}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || i} className="border-t border-slate-100 hover:bg-slate-50">
              {columns.map((c, j) => <React.Fragment key={j}>{c.render(r)}</React.Fragment>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function UsulanPage({ mode, tahun: initialTahun }: { mode?: 'mine' | 'verify'; tahun?: number }) {
  const role = useAuthStore((s) => s.user?.role);
  const opdIds = useAuthStore((s) => s.user?.opdIds);
  const isUnitOperator = role === 'upt_kesehatan' || role === 'operator_pendidikan';
  const isAdmin = role === 'admin';
  const isOperator = role === 'operator';

  // Default tampilkan semua tahun ("Pilih Semua") kecuali route menyebut tahun tertentu.
  const [tahun, setTahun] = useState<number | 'all'>(initialTahun ?? 'all');
  const [statusFilter, setStatusFilter] = useState<'all' | SubmissionStatus>('all');
  const [opdFilter, setOpdFilter] = useState('');

  // Verification modal state
  const [verifyModal, setVerifyModal] = useState<{ open: boolean; submission: SubmissionRow | null }>({ open: false, submission: null });
  const [verifyAction, setVerifyAction] = useState<'revisi' | 'verifikasi_dinas'>('verifikasi_dinas');
  const [verifyCatatan, setVerifyCatatan] = useState('');

  const { data: mySubs, isLoading: loadingMine, refetch: refetchMine } = useMySubmissions();
  const { data: verifySubs, isLoading: loadingVerify, refetch: refetchVerify } = useVerificationList(tahun, {
    status: statusFilter === 'all' ? undefined : statusFilter,
    opdId: opdFilter || undefined,
  });

  const { data: planningYears } = usePlanningYears();

  // Opsi tahun: "Pilih Semua" di pertama, lalu tahun perencanaan yang sudah dibuat
  // admin (mis. 2026, 2027, dst.) digabung rentang tahun berjalan s.d. +5.
  const tahunOptions = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const set = new Set<number>();
    for (let y = currentYear; y <= currentYear + 5; y++) set.add(y);
    (planningYears ?? []).forEach((y) => set.add(y.tahun));
    if (typeof tahun === 'number') set.add(tahun);
    const years = [...set].sort((a, b) => a - b).map((y) => ({ value: String(y), label: String(y) }));
    return [{ value: 'all', label: 'Pilih Semua' }, ...years];
  }, [planningYears, tahun]);

  const submitMutation = useSubmitUsulan(typeof tahun === 'number' ? tahun : new Date().getFullYear() + 1);
  const updateStatusMutation = useUpdateSubmissionStatus();

  const isMine = !(mode === 'verify' || isAdmin || isOperator);
  // Kolom tahun tampil di Usulan Saya, dan di verifikasi hanya saat "Pilih Semua" (semua tahun).
  const showTahunColumn = isMine || tahun === 'all';
  const submissions = isMine ? mySubs : verifySubs;
  const isLoading = (mode === 'verify' || isAdmin || isOperator) ? loadingVerify : loadingMine;
  const refetch = (mode === 'verify' || isAdmin || isOperator) ? refetchVerify : refetchMine;

  // Format tanggal
  const fmt = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '-';

  // Filter OPD options
  const opdOptions = Array.from(new Map(
    (submissions || []).filter(s => s.opd_nama).map(s => [s.opd_nama!, s.opd_nama!])
  ).entries()).map(([_, nama]) => nama);

  const pageTitle = mode === 'mine' ? 'Usulan Saya' : (isAdmin ? 'Verifikasi Usulan' : 'Usulan');

  const handleNavigateToVerification = (s: SubmissionRow) => {
    // Navigate to planning page with verification context
    const params = new URLSearchParams({
      opd: s.opd_id,
      verify: 'true',
      submissionId: s.id,
      scopeType: s.scope_type,
      scopeKey: s.scope_key,
    });
    const targetTahun = s.tahun ?? (typeof tahun === 'number' ? tahun : new Date().getFullYear() + 1);
    navigate(`/planning/${targetTahun}?${params.toString()}`);
  };

  // Open verification modal
  const handleOpenVerifyModal = (s: SubmissionRow) => {
    setVerifyModal({ open: true, submission: s });
    setVerifyAction('verifikasi_dinas');
    setVerifyCatatan('');
  };

  // Handle verification submit
  const handleVerifySubmit = async () => {
    if (!verifyModal.submission) return;
    try {
      await updateStatusMutation.mutateAsync({
        id: verifyModal.submission.id,
        status: verifyAction,
        catatan: verifyCatatan || undefined,
      });
      notify.success(verifyAction === 'verifikasi_dinas' ? 'Usulan diverifikasi dinas' : 'Usulan dikembalikan untuk revisi');
      setVerifyModal({ open: false, submission: null });
      setVerifyCatatan('');
      refetch();
    } catch (e: any) {
      notify.error(e?.response?.data?.message || 'Gagal verifikasi');
    }
  };

  if (isLoading) {
    return <LoadingOverlay fullscreen size="xl" label="Memuat daftar usulan…" />;
  }

  return (
    <div className="flex-1 p-4 lg:p-6 overflow-auto">
      {/* Header */}
      <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{pageTitle}</h1>
          <p className="text-sm text-slate-500">
            {mode === 'mine' ? 'Kelola usulan perencanaan unit Anda' : 'Verifikasi usulan dari unit perencana'}
          </p>
        </div>
      </div>

      {/* Filters */}
      {(mode === 'verify' || isAdmin || isOperator) && (
        <div className="mb-4 flex flex-wrap gap-2">
          <Select
            value={String(tahun)}
            onValueChange={v => setTahun(v === 'all' ? 'all' : parseInt(v))}
            options={tahunOptions}
          />
          <Select
            value={statusFilter}
            onValueChange={v => setStatusFilter(v as any)}
            options={[
              { value: 'all', label: 'Semua Status' },
              { value: 'draf', label: 'Draf' },
              { value: 'dikirim', label: 'Dikirim' },
              { value: 'revisi', label: 'Revisi' },
              { value: 'verifikasi_dinas', label: 'Verifikasi Dinas' },
            ]}
          />
          {isAdmin && (
            <Select
              value={opdFilter}
              onValueChange={v => setOpdFilter(v)}
              options={[{ value: 'all', label: 'Semua OPD' }, ...opdOptions.map(o => ({ value: o, label: o }))]}
            />
          )}
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RotateCcw className="h-4 w-4 mr-1" /> Refresh
          </Button>
        </div>
      )}

      {/* Table */}
      <div className="rounded-lg border border-slate-200 bg-white">
        {(!submissions || submissions.length === 0) && (
          <div className="flex h-[300px] items-center justify-center text-slate-400">
            {isMine ? 'Belum ada usulan' : 'Tidak ada usulan yang masuk'}
          </div>
        )}
        {submissions && submissions.length > 0 && (
          <SimpleTable
            columns={[
              {
                header: 'Unit / Kecamatan',
                render: (s: SubmissionRow) => <td className="p-1 font-medium text-slate-900">{s.scope_label}</td>,
              },
              ...(showTahunColumn
                ? [
                    {
                      header: 'Tahun Perencanaan',
                      render: (s: SubmissionRow) => (
                        <td className="p-1 text-sm text-slate-600 whitespace-nowrap">{s.tahun ?? '-'}</td>
                      ),
                    },
                  ]
                : []),
              ...(isAdmin
                ? [
                    {
                      header: 'OPD',
                      render: (s: SubmissionRow) => <td className="p-1 text-sm text-slate-600">{s.opd_nama}</td>,
                    },
                  ]
                : []),
              {
                header: 'Status',
                render: (s: SubmissionRow) => (
                  <td className="p-1"><StatusBadge status={s.status} /></td>
                ),
              },
              {
                header: 'Catatan',
                render: (s: SubmissionRow) => (
                  <td className="p-1 text-sm text-slate-600 max-w-[200px] truncate">{s.catatan || '-'}</td>
                ),
              },
              {
                header: 'Dikirim',
                render: (s: SubmissionRow) => (
                  <td className="p-1 text-sm text-slate-600 whitespace-nowrap">{fmt(s.submitted_at)}</td>
                ),
              },
              ...(isAdmin
                ? [
                    {
                      header: 'Verifikator',
                      render: (s: SubmissionRow) => (
                        <td className="p-1 text-sm text-slate-600">{s.verifier_nama || '-'}</td>
                      ),
                    },
                    {
                      header: 'Tgl Verifikasi',
                      render: (s: SubmissionRow) => (
                        <td className="p-1 text-sm text-slate-600 whitespace-nowrap">{fmt(s.verified_at)}</td>
                      ),
                    },
                  ]
                : []),
              {
                header: 'Aksi',
                render: (s: SubmissionRow) => (
                  <td className="p-1 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {/* Verifikasi button - show for dikirim AND verifikasi_dinas */}
                      {((mode === 'verify' || isAdmin || isOperator) && (s.status === 'dikirim' || s.status === 'verifikasi_dinas')) && (
                        <Button variant="ghost" size="icon" onClick={() => handleOpenVerifyModal(s)} title="Verifikasi">
                          <CheckCircle className="h-4 w-4" />
                        </Button>
                      )}
                      {/* Lihat Detail button - show for dikirim AND verifikasi_dinas */}
                      {((mode === 'verify' || isAdmin || isOperator) && (s.status === 'dikirim' || s.status === 'verifikasi_dinas')) && (
                        <Button variant="outline" size="icon" onClick={() => handleNavigateToVerification(s)} title="Lihat Detail">
                          <Eye className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </td>
                ),
              },
            ]}
            rows={submissions}
            emptyMessage="Tidak ada data"
          />
        )}
      </div>

      {/* Verification Modal */}
      <Modal
        open={verifyModal.open}
        onOpenChange={(open) => setVerifyModal({ open, submission: null })}
        title="Verifikasi Usulan"
      >
        {verifyModal.submission && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-medium text-slate-900">{verifyModal.submission.scope_label}</p>
              <p className="text-xs text-slate-500">OPD: {verifyModal.submission.opd_nama}</p>
              <p className="text-xs text-slate-500">Status saat ini: <StatusBadge status={verifyModal.submission.status} /></p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Aksi</label>
              <select
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                value={verifyAction}
                onChange={(e) => setVerifyAction(e.target.value as 'revisi' | 'verifikasi_dinas')}
              >
                <option value="verifikasi_dinas">✅ Verifikasi Dinas (Setujui)</option>
                <option value="revisi">🔄 Kembalikan untuk Revisi</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Catatan (opsional)</label>
              <textarea
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 h-24 resize-none"
                placeholder="Masukkan catatan verifikasi..."
                value={verifyCatatan}
                onChange={(e) => setVerifyCatatan(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setVerifyModal({ open: false, submission: null })}>
                Batal
              </Button>
              <Button size="sm" onClick={handleVerifySubmit} disabled={updateStatusMutation.isPending}>
                {updateStatusMutation.isPending ? <Spinner size="sm" aria-label="Menyimpan…" /> : 'Simpan'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}