import { useState, useRef } from 'react';
import {
  useSimpegStatus, useUploadNips, useSyncNip, useSiasnCoverage,
  useJabatanMapping, useSimpegQueue, useSimpegEnrich, useOpds,
  useSimpegProgress, useSimpegResult, useSimpegEnrichCounts, useSimpegRateLimit,
  useSimegMapCoverage, useSimegMapList, useSimegMapMutations,
} from '../../hooks/planning';
import { navigate } from '../../router/hash';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Badge } from '../../components/ui/badge';
import { Skeleton } from '../../components/ui/skeleton';
import { notify } from '../../components/ui/toast';
import {
  Upload, RefreshCw, Send, ClipboardPaste, Database, Link2,
  Loader2, MapPin, Zap, Users, Globe, BarChart3, Search, CheckCircle2,
  XCircle, Clock, AlertTriangle, ListOrdered, ShieldAlert,
} from 'lucide-react';
import type { SimpegEnrichScope, SimpegResultRow } from '../../lib/types';

export default function SimpegPage() {
  const { data: status, isLoading, refetch } = useSimpegStatus();
  const upload = useUploadNips();
  const sync = useSyncNip();
  const [nipList, setNipList] = useState('');

  const handleUpload = async () => {
    const nips = nipList
      .split('\n')
      .map((n) => n.trim())
      .filter((n) => /^\d{18}$/.test(n));
    if (nips.length === 0) return notify.error('Masukkan minimal 1 NIP valid (18 digit)');
    try {
      const res = await upload.mutateAsync(nips);
      notify.success(`${res.queued} NIP dimasukkan ke antrean`);
      setNipList('');
      refetch();
    } catch {
      notify.error('Gagal memasukkan NIP');
    }
  };

  const handleSyncOne = async (nip: string) => {
    try {
      await sync.mutateAsync(nip);
      notify.success(`NIP ${nip} disinkronkan`);
      refetch();
    } catch (e: any) {
      if (e.response?.status === 429) {
        notify.error(`Rate limited: ${e.response.data?.message || ''}`);
      } else {
        notify.error(`Gagal sync ${nip}`);
      }
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Sinkronisasi SimPEG</h2>
        <p className="text-sm text-slate-500">
          Sinkron data ASN per-NIP ke tabel master <code className="rounded bg-slate-100 px-1 text-xs">asn</code>.
        </p>
      </div>

      {/* Status */}
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold text-slate-700">Status Antrean</h3>
        {isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full sm:col-span-1" />
            <Skeleton className="h-14 w-full sm:col-span-1" />
            <Skeleton className="h-14 w-full sm:col-span-1" />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Pending" value={status?.pending ?? 0} />
            <Stat label="Processing" value={status?.processing ?? 0} />
            <Stat label="Done" value={status?.done ?? 0} />
            <Stat label="Gagal" value={status?.failed ?? 0} />
          </div>
        )}
      </Card>

      {/* Upload NIP */}
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold text-slate-700">Upload NIP</h3>
        <p className="mb-2 text-[11px] text-slate-500">
          Masukkan satu NIP per baris (18 digit). Antrean diproses otomatis oleh worker (≈150 req/menit).
        </p>
        <div className="space-y-3">
          <div className="relative">
            <textarea
              value={nipList}
              onChange={(e) => setNipList(e.target.value)}
              placeholder="198201012008011003&#10;198212012012342001&#10;..."
              className="h-24 w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            />
            <ClipboardPaste className="absolute left-3 top-2.5 h-4 w-4 text-slate-300" />
          </div>
          <Button onClick={handleUpload} disabled={upload.isPending}>
            {upload.isPending ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                Memproses…
              </>
            ) : (
              <>
                <Upload className="h-4 w-4 mr-1.5" />
                Masukkan Antrean
              </>
            )}
          </Button>
        </div>
      </Card>

      {/* Sync single NIP */}
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold text-slate-700">Sync Satu NIP Sekarang</h3>
        <SyncOneForm onSync={handleSyncOne} isPending={sync.isPending} />
      </Card>

      <p className="text-[11px] text-slate-400">
        <RefreshCw className="h-3 w-3 inline" /> Worker tik tiap 30s, ~400ms/req (≈150/menit ≤ 1000/hari).
      </p>

      {/* v2.4: Sinkronisasi Bezetting — 3 scope */}
      <BezettingSyncSection />

      {/* v2.5: Panel baru — Hasil Sinkron per NIP */}
      <SyncResultPanel />

      {/* v2.3: Mapping SIASN */}
      <SiasnMappingSection />
    </div>
  );
}

// ---- v2.5: Progress bar (dipakai di panel Bezetting) ----

function ProgressBar({ done, total, pct, etaMenit }: {
  done: number; total: number; pct: number; etaMenit: number;
}) {
  if (total === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 py-3 text-center text-xs text-slate-400">
        Belum ada sinkronisasi berjalan
      </div>
    );
  }
  const active = total > 0 && (done < total);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500">
          {done} dari {total} selesai ({pct}%)
        </span>
        {active ? (
          <span className="flex items-center gap-1 text-amber-600">
            <Clock className="h-3 w-3" /> ~{etaMenit} menit lagi
          </span>
        ) : (
          <span className="flex items-center gap-1 text-emerald-600">
            <CheckCircle2 className="h-3 w-3" /> Selesai
          </span>
        )}
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${pct}%`,
            background: pct >= 100 ? '#10b981' : pct >= 50 ? '#3b82f6' : '#f59e0b',
          }}
        />
      </div>
    </div>
  );
}

// ---- v2.5: Panel "Hasil Sinkron per NIP" ----

const STATUS_META: Record<string, { label: string; color: string; icon: any }> = {
  done:     { label: 'Selesai', color: 'emerald', icon: CheckCircle2 },
  pending:  { label: 'Menunggu', color: 'amber',   icon: Clock },
  processing:{ label: 'Proses',  color: 'blue',    icon: Loader2 },
  skipped:  { label: 'Dilewati', color: 'slate',   icon: AlertTriangle },
  failed:   { label: 'Gagal',    color: 'red',     icon: XCircle },
};

function SyncResultPanel() {
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(50);
  const [offset, setOffset] = useState(0);

  const result = useSimpegResult({
    status: statusFilter || undefined,
    q: search.trim() || undefined,
    limit,
    offset,
  });
  const { data: enrichCounts } = useSimpegEnrichCounts();

  const rows: SimpegResultRow[] = result.data?.rows ?? [];
  const counts = result.data?.counts ?? {};

  const statusFilters = [
    { key: '', label: 'Semua', count: undefined },
    { key: 'done', label: 'Selesai', count: counts['done'] },
    { key: 'pending', label: 'Menunggu', count: counts['pending'] },
    { key: 'processing', label: 'Proses', count: counts['processing'] },
    { key: 'skipped', label: 'Dilewati', count: counts['skipped'] },
    { key: 'failed', label: 'Gagal', count: counts['failed'] },
  ];

  const busy = result.isFetching;

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
            <ListOrdered className="h-4 w-4 text-[#8b5cf6]" />
            Hasil Sinkron per NIP
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Status sinkronisasi tiap NIP. Filter status atau cari NIP/nama.
            {enrichCounts ? (
              <span className="ml-2 inline-flex gap-1">
                <Badge variant="slate">Unit tak ter-resolve: {enrichCounts.unitUnresolved}</Badge>
                <Badge variant="slate">Jabatan tak ada: {enrichCounts.jabUnitMissing}</Badge>
              </span>
            ) : null}
          </p>
        </div>
        {busy ? <Loader2 className="h-4 w-4 animate-spin text-slate-400" /> : null}
      </div>

      {/* Filter chips + search */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {statusFilters.map((f) => (
            <button
              key={f.key}
              onClick={() => { setStatusFilter(f.key); setOffset(0); }}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors
                ${statusFilter === f.key
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300'}`}
            >
              {f.label}
              {f.count !== undefined ? (
                <span className="ml-1 tabular-nums text-slate-400">{f.count}</span>
              ) : null}
            </button>
          ))}
        </div>
        <div className="relative ml-auto">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setOffset(0); }}
            placeholder="Cari NIP atau nama…"
            className="w-44 rounded-md border border-slate-200 bg-white py-1 pl-7 pr-2 text-xs text-slate-700 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/70 text-left">
              <th className="px-3 py-2 font-semibold text-slate-600">NIP</th>
              <th className="px-3 py-2 font-semibold text-slate-600">Nama</th>
              <th className="px-3 py-2 font-semibold text-slate-600">Status</th>
              <th className="px-3 py-2 font-semibold text-slate-600">Error / Catatan</th>
              <th className="px-3 py-2 font-semibold text-slate-600">Terakhir Sinkron</th>
              <th className="px-3 py-2 font-semibold text-slate-600">OPD / Unit</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                  {busy ? 'Memuat…' : 'Belum ada hasil sinkron. Jalankan "Sinkronisasi Bezetting" terlebih dahulu.'}
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const meta = STATUS_META[r.status] || STATUS_META['pending'];
                const Ico = meta.icon;
                return (
                  <tr key={r.nip} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/50">
                    <td className="px-3 py-2 font-mono tabular-nums text-slate-700">{r.nip}</td>
                    <td className="px-3 py-2 text-slate-800">{r.nama || '—'}</td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold
                        ${meta.color === 'emerald' ? 'bg-emerald-50 text-emerald-700' :
                          meta.color === 'amber'   ? 'bg-amber-50 text-amber-700' :
                          meta.color === 'blue'     ? 'bg-blue-50 text-blue-700' :
                          meta.color === 'red'     ? 'bg-red-50 text-red-700' :
                          'bg-slate-100 text-slate-600'}`}>
                        <Ico className={`h-3 w-3 ${r.status === 'processing' ? 'animate-spin' : ''}`} />
                        {meta.label}
                      </span>
                    </td>
                    <td className="max-w-[200px] px-3 py-2 text-slate-500">
                      <span className="block truncate" title={r.last_error || ''}>
                        {r.last_error || '—'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-500">
                      {r.last_synced_at
                        ? new Date(r.last_synced_at).toLocaleString('id-ID', {
                            day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
                          })
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-slate-500">
                      <span className="block max-w-[140px] truncate">{r.opd_nama || '—'}</span>
                      {r.unit_nama ? (
                        <span className="block text-[10px] text-slate-400">{r.unit_nama}</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {rows.length > 0 && (
        <div className="mt-3 flex items-center justify-between text-xs">
          <span className="text-slate-500">
            Menampilkan {offset + 1}–{offset + rows.length} dari {result.data?.counts?.['*'] ?? '…'}
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={offset === 0 || busy}
              onClick={() => setOffset(Math.max(0, offset - limit))}
            >
              ← Sebelumnya
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={rows.length < limit || busy}
              onClick={() => setOffset(offset + limit)}
            >
              Berikutnya →
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

// ---- v2.3: Mapping SIASN section ----

function SiasnMappingSection() {
  const { data: coverage, isLoading: covLoading, refetch: refetchCov } = useSiasnCoverage();
  const { reAutoMap, importRef } = useJabatanMapping();
  const [busy, setBusy] = useState<'auto' | 'import' | null>(null);

  const handleAutoMap = async () => {
    setBusy('auto');
    try {
      const res = await reAutoMap.mutateAsync();
      notify.success(`Auto-map: ${res.matched ?? 0} baru dicocokkan, ${res.unmatched ?? 0} belum`);
      refetchCov();
    } catch {
      notify.error('Gagal menjalankan auto-map');
    } finally {
      setBusy(null);
    }
  };

  const handleImportRef = async () => {
    setBusy('import');
    try {
      const res = await importRef.mutateAsync();
      notify.success(`Import: ${res.upsert ?? 0} referensi, ${res.autoMap ?? 0} auto, ${res.fuzzyMap ?? 0} fuzzy, ${res.unmapped ?? 0} belum`);
      refetchCov();
    } catch {
      notify.error('Gagal import referensi SIASN');
    } finally {
      setBusy(null);
    }
  };

  const matched = coverage?.matched ?? 0;
  const total = coverage?.siasnTotal ?? 0;
  const pct = total > 0 ? Math.round((matched / total) * 100) : 0;

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
            <Link2 className="h-4 w-4 text-[#1683d6]" />
            Mapping SIASN
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Pemetaan jabatan SimPEG → referensi SIASN (fungsional & pelaksana) untuk bezetting per baris perencanaan.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleAutoMap} disabled={busy !== null}>
            {busy === 'auto' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Auto-Map
          </Button>
          <Button variant="outline" size="sm" onClick={handleImportRef} disabled={busy !== null}>
            {busy === 'import' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5" />}
            Import Ref
          </Button>
        </div>
      </div>

      {covLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : coverage ? (
        <div className="space-y-3">
          {/* Coverage bar */}
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-slate-500">
                {matched} dari {total} referensi ter-mapping
              </span>
              <span className="font-semibold tabular-nums text-slate-700">{pct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${pct}%`, background: pct >= 90 ? '#10b981' : pct >= 50 ? '#f59e0b' : '#ef4444' }}
              />
            </div>
          </div>

          {/* By metode */}
          {coverage.byMetode && coverage.byMetode.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {coverage.byMetode.map((m: any) => (
                <Badge key={m.metode} variant="slate">
                  {m.metode}: {m.count}
                </Badge>
              ))}
            </div>
          )}

          {/* Last import */}
          {coverage.lastImportAt && (
            <p className="text-[10px] text-slate-400">
              Import terakhir: {new Date(coverage.lastImportAt).toLocaleString('id-ID')}
            </p>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400">
          Belum ada data coverage SIASN
        </div>
      )}
    </Card>
  );
}

function Stat({ label, value }: {
  label: string;
  value: number;
}) {
  return (
    <div className="rounded-lg border border-slate-200/70 bg-slate-50/60 px-3 py-2.5">
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <div className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{value}</div>
    </div>
  );
}

function SyncOneForm({ onSync, isPending }: { onSync: (nip: string) => void; isPending: boolean }) {
  const [nip, setNip] = useState('');
  return (
    <div className="flex items-end gap-2">
      <div className="flex-1">
        <label className="mb-1.5 block text-xs font-medium text-slate-700">NIP (18 digit)</label>
        <Input
          value={nip}
          onChange={(e) => setNip(e.target.value)}
          placeholder="198201012008011003"
          maxLength={20}
        />
      </div>
      <Button
        onClick={() => {
          if (!/^\d{18}$/.test(nip)) return;
          onSync(nip);
          setNip('');
        }}
        disabled={isPending || !/^\d{18}$/.test(nip)}
      >
        <Send className="h-4 w-4" />
      </Button>
    </div>
  );
}

// ---- v2.4: Sinkronisasi Bezetting (scope buttons + v2.5 progress bar) ----

function BezettingSyncSection() {
  const { data: queue, isLoading: qLoading, refetch: refetchQ } = useSimpegQueue();
  const progress = useSimpegProgress();
  const enrich = useSimpegEnrich();
  const { data: opds } = useOpds();
  const [scope, setScope] = useState<SimpegEnrichScope>('nip');
  const [nipInput, setNipInput] = useState('');
  const [selectedOpd, setSelectedOpd] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const doEnrich = async (s: SimpegEnrichScope) => {
    if (enrich.isPending) return;
    setBusy(true);
    try {
      const body: any = { scope: s };
      if (s === 'nip') {
        const valid = nipInput
          .split('\n')
          .map((n) => n.trim())
          .filter((n) => /^\d{18}$/.test(n));
        if (valid.length === 0) {
          notify.error('Masukkan minimal 1 NIP valid (18 digit)');
          return;
        }
        body.nips = valid;
      } else if (s === 'opd') {
        if (!selectedOpd) {
          notify.error('Pilih OPD terlebih dahulu');
          return;
        }
        body.opdId = selectedOpd;
      }
      const res = await enrich.mutateAsync(body);
      notify.success(
        `Sinkronisasi ${s}: ${res.queued} NIP masuk antrean, ${res.alreadyQueued} sudah ada`
      );
      setNipInput('');
      refetchQ();
    } catch (e: any) {
      notify.error(e?.response?.data?.message || 'Gagal sinkronisasi');
    } finally {
      setBusy(false);
    }
  };

  // v2.5: quick actions untuk unit-unresolved / jab-unit-missing
  const doQuickScope = async (s: 'unit-unresolved' | 'jab-unit-missing') => {
    if (enrich.isPending) return;
    setBusy(true);
    try {
      const res = await enrich.mutateAsync({ scope: s });
      notify.success(
        `Sinkron ${s}: ${res.queued} NIP masuk antrean, ${res.alreadyQueued} sudah ada`
      );
      refetchQ();
    } catch (e: any) {
      notify.error(e?.response?.data?.message || 'Gagal sinkronisasi');
    } finally {
      setBusy(false);
    }
  };

  // v2.5-B: rate-limit status (untuk peringatan 429 di panel)
  const { data: rl } = useSimpegRateLimit();

  const etaText = queue ? (
    queue.estimatedMinutes > 0 ? (
      <span className="text-[10px] text-amber-600">~{queue.estimatedMinutes} menit lagi</span>
    ) : null
  ) : null;

  // v2.5: progress dari useSimpegProgress
  const prog = progress.data;

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
            <Zap className="h-4 w-4 text-[#f59e0b]" />
            Sinkronisasi Bezetting via Simegilan
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Sumber awal = Excel ({queue?.total ?? 0} NIP). Tombol ini hanya refresh / validasi via API Simegilan (≈150 req/menit).
          </p>
        </div>
        {qLoading ? (
          <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
        ) : queue ? (
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <span>Pending: <strong className="text-slate-700">{queue.pending}</strong></span>
            {etaText}
          </div>
        ) : null}
      </div>

      {/* v2.5-B: Peringatan rate-limit 429 */}
      {rl?.paused && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-red-800">
                Worker DIPAUSE — kuota API Simegilan habis (429)
              </p>
              <p className="text-[11px] text-red-700">
                {rl.reason || 'Batas request harian terlampaui (1000/hari).'}
                NIP {queue?.pending ?? 0} tetap di antrean, tidak akan dibakar kuota.
              </p>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] font-semibold text-red-700">
                <Clock className="h-3.5 w-3.5" />
                Est. reset dalam{' '}
                {rl.remainingSec > 0
                  ? `${Math.floor(rl.remainingSec / 3600)}j ${Math.floor((rl.remainingSec % 3600) / 60)}m ${rl.remainingSec % 60}s`
                  : 'sekarang'}
                {rl.resetAtIso && (
                  <span className="font-normal text-red-600">
                    ({new Date(rl.resetAtIso).toLocaleString('id-ID', { hour: '2-digit', minute: '2-digit' })})
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* v2.5: Progress bar live */}
      <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50/50 p-3">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
          <BarChart3 className="h-3.5 w-3.5 text-[#8b5cf6]" />
          Progres Sinkronisasi
        </div>
        {progress.isLoading ? (
          <Skeleton className="h-2.5 w-full" />
        ) : prog ? (
          <ProgressBar
            done={prog.done + prog.skipped}
            total={prog.total}
            pct={prog.pct}
            etaMenit={prog.etaMenit}
          />
        ) : null}
      </div>

      {/* Scope selector */}
      <div className="mb-3 flex flex-wrap gap-2">
        {[
          { key: 'nip', label: 'Per NIP', icon: Users, desc: 'Isi NIP manual' },
          { key: 'opd', label: 'Per OPD', icon: MapPin, desc: 'Semua NIP di OPD' },
          { key: 'all', label: 'Semua', icon: Globe, desc: 'Semua NIP di asn' },
        ].map(({ key, label, icon: Ic, desc }) => (
          <button
            key={key}
            onClick={() => setScope(key as SimpegEnrichScope)}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors
              ${scope === key
                ? 'border-primary/40 bg-primary/8 text-white'
                : 'border-slate-200 bg-white text-slate-600 hover:border-primary/40 hover:bg-primary/5'}`}
          >
            <Ic className="h-3.5 w-3.5" />
            {label}
            <span className="text-[10px] opacity-60">{desc}</span>
          </button>
        ))}
      </div>

      {/* Input per scope */}
      <div className="mb-3 space-y-2">
        {scope === 'nip' && (
          <div>
            <textarea
              value={nipInput}
              onChange={(e) => setNipInput(e.target.value)}
              placeholder="Paste NIP per baris (18 digit)&#10;Contoh:&#10;198201012008011003&#10;198212012012342001"
              className="h-20 w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            />
            <p className="mt-1 text-[10px] text-slate-400">
              {nipInput.split('\n').filter((n) => /^\d{18}$/.test(n.trim())).length} NIP valid dari input
            </p>
          </div>
        )}
        {scope === 'opd' && (
          <select
            value={selectedOpd}
            onChange={(e) => setSelectedOpd(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          >
            <option value="">— Pilih OPD —</option>
            {opds?.map((o) => (
              <option key={o.id} value={o.id}>{o.nama}</option>
            ))}
          </select>
        )}
        {scope === 'all' && (
          <p className="text-[11px] text-amber-600">
            ⚠ Akan sinkron semua {queue?.total ?? '?'} NIP. Estimasi ~{queue?.estimatedMinutes ?? '?'} menit.
          </p>
        )}
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => doEnrich(scope)}
          disabled={busy || (scope === 'nip' && !nipInput.trim()) || (scope === 'opd' && !selectedOpd)}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Sinkron {scope === 'nip' ? 'NIP' : scope === 'opd' ? 'OPD' : 'Semua'}
        </Button>
        {scope === 'all' && (
          <Button
            size="sm"
            variant="destructive"
            onClick={() => {
              if (confirm('Ini akan sinkron semua ASN (~14.338). Quota API 1000/hari = ±15 hari proses. Lanjutkan?')) {
                doEnrich('all');
              }
            }}
            disabled={busy}
          >
            <Globe className="h-3.5 w-3.5" />
            Semua NIP (konfirmasi)
          </Button>
        )}
      </div>

      {/* v2.5: Quick-scope buttons */}
      <div className="mt-3 border-t border-slate-100 pt-3">
        <p className="mb-2 text-[11px] font-semibold text-slate-500">
          Quick Sinkron (auto-scope, tanpa input)
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => doQuickScope('unit-unresolved')} disabled={busy}>
            <MapPin className="h-3.5 w-3.5 text-[#f59e0b]" />
            Sinkron Unit-Unresolved
            <span className="ml-1 text-[10px] text-slate-400">(pri 15)</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => doQuickScope('jab-unit-missing')} disabled={busy}>
            <AlertTriangle className="h-3.5 w-3.5 text-[#ef4444]" />
            Sinkron Jab-Unit-Missing
            <span className="ml-1 text-[10px] text-slate-400">(pri 8)</span>
          </Button>
        </div>
        <p className="mt-1.5 text-[10px] text-slate-400">
          <MapPin className="inline h-3 w-3" /> Unit-Unresolved: jabatan tak bisa ditempel ke unit karena SATKER belum cocok di DB.
          <AlertTriangle className="inline h-3 w-3 ml-2" /> Jab-Unit-Missing: jabatan ada di unit tsb tapi <code>jabatan_satuan</code> belum dibuat — enrich untuk membuat.
        </p>
      </div>

      {/* Queue status mini */}
      {queue && queue.pending > 0 && (
        <div className="mt-3 flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-700">
          <Loader2 className="h-3 w-3 animate-spin" />
          Ada <strong>{queue.pending}</strong> NIP menunggu · Diperbarui setiap 30 detik
        </div>
      )}

      {/* v2.5-C: Panel Mapping ID Simeg ↔ Peka */}
      <SimegMapPanel />
    </Card>
  );
}

// ------------------------------------------------------------------
// Panel Mapping (v2.5-C)
// ------------------------------------------------------------------
function SimegMapPanel() {
  const [tab, setTab] = useState<'coverage' | 'map'>('coverage');
  const [kind, setKind] = useState<string>('');
  const [reviewOnly, setReviewOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const LIMIT = 100;

  const coverage = useSimegMapCoverage();
  const list = useSimegMapList({ kind: kind || undefined, review: reviewOnly, limit: LIMIT, offset });
  const mutations = useSimegMapMutations();

  const handleBuild = async () => {
    try {
      await mutations.build.mutateAsync();
      notify.success('Build map selesai');
    } catch (e: any) {
      notify.error('Gagal build: ' + (e.response?.data?.message || e.message));
    }
  };

  const kindLabel = (k: string) => {
    if (k === 'unorinduk') return 'OPD (Induk UNOR)';
    if (k === 'unor') return 'Unit / Sub-Unit';
    if (k === 'parent-unit') return 'Parent-Unit (konteks)';
    if (k === 'jabatan') return 'Jabatan';
    return k;
  };

  const sumberBadge = (s: string) => {
    if (s === 'manual') return <span className="inline-flex items-center gap-1 text-xs text-emerald-600">● manual</span>;
    if (s === 'auto') return <span className="inline-flex items-center gap-1 text-xs text-blue-600">● auto</span>;
    if (s === 'fuzzy') return <span className="inline-flex items-center gap-1 text-xs text-amber-600">● fuzzy</span>;
    return <span className="text-xs text-slate-400">{s}</span>;
  };

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-slate-700">Mapping ID Simeg ↔ Peka (v2.5-C)</h3>
      <p className="text-[11px] text-slate-500">
        Cross-mapping ini menghubungkan ID Simegilan (<code className="bg-slate-100 px-1">unorindukid</code>,
        <code className="bg-slate-100 px-1">unorid</code>,
        <code className="bg-slate-100 px-1">jabatanXxxid</code>) ke ID Peka
        (<code className="bg-slate-100 px-1">opd.id</code>, <code className="bg-slate-100 px-1">unit.id</code>,
        <code className="bg-slate-100 px-1">jabatan.id</code>).
      </p>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-slate-200">
        <button
          onClick={() => setTab('coverage')}
          className={`px-3 py-1.5 text-sm font-medium rounded-t ${tab === 'coverage' ? 'bg-primary/10 text-primary border-b-2 border-primary' : 'text-slate-500 hover:text-slate-700'}`}
        >
          Coverage
        </button>
        <button
          onClick={() => setTab('map')}
          className={`px-3 py-1.5 text-sm font-medium rounded-t ${tab === 'map' ? 'bg-primary/10 text-primary border-b-2 border-primary' : 'text-slate-500 hover:text-slate-700'}`}
        >
          List Mapping
        </button>
      </div>

      {/* Coverage tab */}
      {tab === 'coverage' && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-700">
              <Database className="inline h-4 w-4 mr-1 text-primary" />
              Coverage Mapping
            </p>
            <Button size="sm" onClick={handleBuild} disabled={mutations.build.isPending}>
              {mutations.build.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Rebuild Map (auto)
            </Button>
          </div>

          {coverage.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <StatCard
                label="OPD (unorinduk)"
                value={coverage.data?.byKind['unorinduk'] || 0}
                sub={`${coverage.data?.pctJabatan}% dari jabatan_satuan`}/>
              <StatCard
                label="Unit (unor)"
                value={coverage.data?.byKind['unor'] || 0}
                sub={`${coverage.data?.pctUnor}% dari UNOR`}/>
              <StatCard
                label="Jabatan"
                value={coverage.data?.byKind['jabatan'] || 0}
                sub="via jabatanXxxid"/>
              <StatCard
                label="Parent-unit"
                value={coverage.data?.byKind['parent-unit'] || 0}
                sub="fallback konteks"/>
            </div>
          )}

          <div className="rounded-md border border-slate-100 bg-slate-50 p-3 text-[11px] text-slate-600">
            <p>
              <strong>Prinsip:</strong> NIP di-assign ke <code className="font-mono">jabatan_satuan_id</code>
              via presisi ID (bukan nama). Bila NIP punya UNOR Simegilan yang tidak punya padanan di Peka,
              NIP tersebut akan <span className="text-amber-600 font-medium">unit-unresolved</span> dan tidak ikut
              perhitungan bezetting. Ini <strong>disengaja</strong>: lebih aman under-count (presisi tinggi) daripada
              over-count (salah match).
            </p>
            <p className="mt-1">
              Untuk memperbaiki: tambahkan <code className="font-mono">unit</code> baru di menu <strong>Master Data → Unit</strong>,
              atau buat mapping manual via tab "List Mapping".
            </p>
          </div>
        </div>
      )}

      {/* Map list tab */}
      {tab === 'map' && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={kind}
              onChange={(e) => { setKind(e.target.value); setOffset(0); }}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
            >
              <option value="">Semua kind</option>
              <option value="unorinduk">OPD (unorinduk)</option>
              <option value="unor">Unit (unor)</option>
              <option value="jabatan">Jabatan</option>
              <option value="parent-unit">Parent-unit</option>
            </select>
            <label className="flex items-center gap-1.5 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={reviewOnly}
                onChange={(e) => { setReviewOnly(e.target.checked); setOffset(0); }}
                className="rounded border-slate-300"
              />
              Tampilkan review saja
            </label>
            <div className="ml-auto text-xs text-slate-400">
              Menampilkan {list.isLoading ? '…' : `${Math.min(list.data?.length || 0, LIMIT)} baris`}
            </div>
          </div>

          {list.isLoading ? (
            <div className="space-y-2">
              {[1,2,3,4].map(i => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : !list.data?.length ? (
            <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-500">
              Belum ada mapping untuk filter ini. Coba klik "Rebuild Map" dulu.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="pb-2 pr-4">Kind</th>
                    <th className="pb-2 pr-4">ID Simeg</th>
                    <th className="pb-2 pr-4">Nama Simeg</th>
                    <th className="pb-2 pr-4">ID Peka</th>
                    <th className="pb-2 pr-4">Nama Peka</th>
                    <th className="pb-2 pr-4">Sumber</th>
                    <th className="pb-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.map((row) => (
                    <tr key={row.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-2 pr-4">
                        <span className="text-xs font-mono text-slate-500">{kindLabel(row.kind)}</span>
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs text-slate-600">
                        {row.simeg_id}
                      </td>
                      <td className="py-2 pr-4 text-xs text-slate-700 max-w-[200px] truncate">
                        {row.nama || row.simeg_nama_ref || '-'}
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs text-slate-600">
                        {row.sipeka_id}
                      </td>
                      <td className="py-2 pr-4 text-xs text-slate-700 max-w-[200px] truncate">
                        {row.sipeka_nama || '-'}
                      </td>
                      <td className="py-2 pr-4">
                        {sumberBadge(row.sumber)}
                        {row.review && <span className="ml-1 text-[10px] text-amber-600">review</span>}
                      </td>
                      <td className="py-2">
                        <button
                          onClick={async () => {
                            if (!confirm(`Hapus mapping ${row.nama || row.simeg_id}?`)) return;
                            await mutations.remove.mutateAsync(row.id);
                            notify.success('Mapping dihapus');
                          }}
                          className="text-xs text-red-500 hover:text-red-700"
                        >
                          Hapus
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: number | string; sub?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
      {sub && <p className="mt-0.5 text-[10px] text-slate-400">{sub}</p>}
    </div>
  );
}
