import { Fragment, useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '../../store/auth';
import { useOpds } from '../../hooks/planning';
import { downloadLaporan } from '../../hooks/profil';
import api from '../../lib/api';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Select } from '../../components/ui/select';
import { notify } from '../../components/ui/toast';
import {
  Printer, FileSpreadsheet, FileText, ChevronDown, ChevronRight, Loader2,
} from 'lucide-react';
import {
  BUP_COLUMN, REKAP_GROUPS, fmt,
  type RekapResponse, type RekapColumn,
} from '../../lib/rekapColumns';

/** Tabel admin: 29 kolom persis seperti sheet REKAP pada file Excel. */
function AdminTable({ rekap }: { rekap: RekapResponse }) {
  const allColumns: RekapColumn[] = REKAP_GROUPS.flatMap((g) => g.columns);
  const cellCls = 'px-2 py-1.5 text-center tabular-nums border-l border-slate-100';
  const headCls = 'px-2 py-2 text-center font-semibold border-l border-slate-200';
  const stickyHead = 'sticky left-0 z-30 bg-slate-100 px-3 py-2 text-left';
  const stickyUnit = 'sticky left-0 z-20 min-w-[260px] bg-white px-3 py-1.5 text-left font-medium text-slate-700 border-r border-slate-200';

  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[2500px] border-collapse text-[11px]">
          <thead>
            <tr className="bg-slate-100 text-[10px] uppercase tracking-wide text-slate-600">
              <th rowSpan={2} className={`${stickyHead} w-12`}>NO</th>
              <th rowSpan={2} className={`sticky left-12 z-30 min-w-[260px] bg-slate-100 px-3 py-2 text-left`}>
                UNIT ORGANISASI
              </th>
              <th rowSpan={2} className="px-2 py-2 text-left">TIPE OPD</th>
              {REKAP_GROUPS.map((g) => (
                <th key={g.key} colSpan={g.columns.length} className={`${headCls} bg-slate-100`}>
                  {g.label}
                </th>
              ))}
              <th rowSpan={2} className={`${headCls} bg-slate-100 min-w-[90px]`}>
                {BUP_COLUMN.label}
              </th>
            </tr>
            <tr className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
              {allColumns.map((c) => (
                <th key={`${c.key}`} title={c.hint} className={headCls}>
                  {c.label}
                  {c.sub && <span className="block text-[9px] font-normal normal-case text-slate-400">{c.sub}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rekap.rows.map((r) => (
              <tr key={r.no} className="group border-t border-slate-100 hover:bg-slate-50/70">
                <td className={`${stickyHead} bg-white py-1.5 text-slate-500 group-hover:bg-slate-50`}>
                  {r.no}
                </td>
                <td className={`${stickyUnit} group-hover:bg-slate-50`}>{r.unit}</td>
                <td className="px-2 py-1.5 text-slate-400">{r.tipe_opd || '-'}</td>
                {allColumns.map((c) => (
                  <td key={c.key} className={cellCls}>{fmt(r[c.key])}</td>
                ))}
                <td className={cellCls}>{fmt(r.bup)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-300 bg-slate-100/70 font-semibold text-slate-800">
              <td className={`${stickyHead} bg-slate-100/70`} />
              <td className="sticky left-12 z-20 min-w-[260px] bg-slate-100/70 px-3 py-2 text-left">
                JUMLAH SELURUHNYA
              </td>
              <td />
              {allColumns.map((c) => (
                <td key={c.key} className={cellCls}>{fmt(rekap.totals[c.key])}</td>
              ))}
              <td className={cellCls}>{fmt(rekap.totals.bup)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

/** Tampilan operator: ringkasan dulu, rincian per unit dengan 3 blok kategori. */
function OperatorView({ rekap }: { rekap: RekapResponse }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (unit: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(unit)) next.delete(unit);
      else next.add(unit);
      return next;
    });
  };

  const jumlahAsn = (r: any) =>
    (Number(r.pns) || 0) + (Number(r.cpns) || 0) + (Number(r.pppk) || 0);

  const ringkasan: [string, any, string][] = [
    ['Jumlah ASN', jumlahAsn(rekap.totals), 'PNS + CPNS + PPPK'],
    ['PNS', rekap.totals.pns, 'Pegawai Negeri Sipil'],
    ['CPNS', rekap.totals.cpns, 'Calon PNS'],
    ['PPPK', rekap.totals.pppk, 'Pegawai Pemerintah dengan Perjanjian Kerja'],
    ['Kebutuhan', rekap.totals.kebutuhan, `Analisis beban kerja ${rekap.tahun}`],
    ['BUP', rekap.totals.bup, `Batas usia pensiun ${rekap.tahun}`],
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {ringkasan.map(([label, val, hint]) => (
          <Card key={label} className="p-3" title={hint}>
            <p className="text-xs text-slate-500">{label}</p>
            <p className="text-2xl font-bold tabular-nums text-slate-900">{fmt(val)}</p>
            <p className="mt-0.5 truncate text-[10px] text-slate-400">{hint}</p>
          </Card>
        ))}
      </div>

      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
          <p className="text-sm font-semibold text-slate-800">Rincian per Unit Kerja</p>
          <p className="text-xs text-slate-500">
            Klik unit kerja untuk melihat rincian kategori jabatan (PNS, PPPK, dan Kebutuhan).
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-xs">
            <thead className="bg-slate-50">
              <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2">Unit Kerja</th>
                <th className="px-3 py-2 text-center">PNS</th>
                <th className="px-3 py-2 text-center">CPNS</th>
                <th className="px-3 py-2 text-center">PPPK</th>
                <th className="px-3 py-2 text-center">Jumlah</th>
                <th className="px-3 py-2 text-center">Kebutuhan</th>
                <th className="px-3 py-2 text-center">BUP</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {rekap.rows.map((r) => (
                <Fragment key={r.unit}>
                  <tr className="border-t border-slate-100 hover:bg-slate-50/60">
                    <td className="px-3 py-2 font-medium text-slate-700">{r.unit}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{fmt(r.pns)}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{fmt(r.cpns)}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{fmt(r.pppk)}</td>
                    <td className="px-3 py-2 text-center tabular-nums font-semibold">{fmt(jumlahAsn(r))}</td>
                    <td className="px-3 py-2 text-center tabular-nums font-semibold text-emerald-700">
                      {fmt(r.kebutuhan)}
                    </td>
                    <td className="px-3 py-2 text-center tabular-nums text-slate-500">{fmt(r.bup)}</td>
                    <td className="px-2 py-2 text-center">
                      <button
                        type="button"
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        onClick={() => toggle(r.unit)}
                        aria-label={open.has(r.unit) ? 'Tutup rincian' : 'Lihat rincian'}
                      >
                        {open.has(r.unit)
                          ? <ChevronDown className="h-4 w-4" />
                          : <ChevronRight className="h-4 w-4" />}
                      </button>
                    </td>
                  </tr>
                  {open.has(r.unit) && (
                    <tr className="border-t border-slate-100 bg-slate-50/70">
                      <td colSpan={8} className="px-4 py-4">
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                          {REKAP_GROUPS.map((g) => (
                            <div key={g.key} className="rounded-lg border border-slate-200 bg-white p-3">
                              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                                {g.label}
                              </p>
                              <table className="w-full text-[11px]">
                                <tbody>
                                  {g.columns.map((c) => (
                                    <tr key={c.key} className="border-t border-slate-100 first:border-0">
                                      <td className="py-1 text-slate-500" title={c.hint}>
                                        {c.label}{c.sub ? ` (${c.sub})` : ''}
                                      </td>
                                      <td className="py-1 text-right font-medium tabular-nums text-slate-800">
                                        {fmt(r[c.key])}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-100/60 font-semibold text-slate-800">
                <td className="px-3 py-2">JUMLAH</td>
                <td className="px-3 py-2 text-center tabular-nums">{fmt(rekap.totals.pns)}</td>
                <td className="px-3 py-2 text-center tabular-nums">{fmt(rekap.totals.cpns)}</td>
                <td className="px-3 py-2 text-center tabular-nums">{fmt(rekap.totals.pppk)}</td>
                <td className="px-3 py-2 text-center tabular-nums">{fmt(jumlahAsn(rekap.totals))}</td>
                <td className="px-3 py-2 text-center tabular-nums text-emerald-700">
                  {fmt(rekap.totals.kebutuhan)}
                </td>
                <td className="px-3 py-2 text-center tabular-nums">{fmt(rekap.totals.bup)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
    </div>
  );
}

export default function RekapPage({ tahun }: { tahun: number }) {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const { data: opds } = useOpds();
  const [opdSel, setOpdSel] = useState<string>('');
  const [busy, setBusy] = useState<'pdf' | 'excel' | null>(null);
  const [rekap, setRekap] = useState<RekapResponse | null>(null);
  const allowed = isAdmin ? undefined : user?.opdIds?.[0];

  useEffect(() => {
    (async () => {
      try {
        const sp = new URLSearchParams();
        if (opdSel) sp.set('opd', opdSel);
        else if (allowed) sp.set('opd', allowed);
        const { data } = await api.get<RekapResponse>(`/profil/rekap/${tahun}?${sp.toString()}`);
        setRekap(data);
      } catch {
        // ignore
      }
    })();
  }, [tahun, isAdmin, allowed, opdSel]);

  const opdOptions = useMemo(() => {
    if (!opds || !isAdmin) return [];
    return opds.map((o: any) => ({ value: o.id, label: o.nama }));
  }, [opds, isAdmin]);

  const handleExportExcel = async () => {
    setBusy('excel');
    try {
      await downloadLaporan('excel', tahun, opdSel || allowed || null);
      notify.success('Excel berhasil diunduh');
    } catch {
      notify.error('Gagal mengunduh Excel');
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadPdf = async () => {
    setBusy('pdf');
    try {
      await downloadLaporan('pdf', tahun, opdSel || allowed || null);
      notify.success('PDF berhasil diunduh');
    } catch {
      notify.error('Gagal mengunduh PDF');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Rekapitulasi Perencanaan — {tahun}</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            {isAdmin
              ? 'Mengikuti 76 baris sheet REKAP pada Dokumen Perencanaan Kebutuhan ASN.'
              : 'Ringkasan dan rincian unit kerja OPD Anda.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <div className="w-64">
              <Select
                value={opdSel}
                onValueChange={setOpdSel}
                options={opdOptions}
                placeholder="Semua OPD"
              />
            </div>
          )}
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="mr-1.5 h-3.5 w-3.5" />
            Cetak
          </Button>
          {isAdmin && (
            <Button size="sm" variant="outline" onClick={handleExportExcel} disabled={!!busy} title="Unduh laporan Excel (3 sheet)">
              {busy === 'excel'
                ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                : <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />}
              {busy === 'excel' ? 'Mengunduh…' : 'Unduh Excel'}
            </Button>
          )}
          {!isAdmin && (
            <Button size="sm" variant="outline" onClick={handleDownloadPdf} disabled={!!busy}>
              {busy === 'pdf'
                ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                : <FileText className="mr-1.5 h-3.5 w-3.5" />}
              {busy === 'pdf' ? 'Mengunduh…' : 'PDF'}
            </Button>
          )}
        </div>
      </div>

      {!rekap && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-20 text-center text-sm text-slate-400">
          Muat data…
        </div>
      )}

      {rekap && (isAdmin ? <AdminTable rekap={rekap} /> : <OperatorView rekap={rekap} />)}
    </div>
  );
}
