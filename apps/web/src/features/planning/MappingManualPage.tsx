import { useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '../../store/auth';
import { useOpds } from '../../hooks/planning';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';
import { Skeleton } from '../../components/ui/skeleton';
import { Select } from '../../components/ui/select';
import { Search, Users, Check, Loader2, Unlink, GitMerge, Layers } from 'lucide-react';
import api from '../../lib/api';
import { notify } from '../../components/ui/toast';
import { cn } from '../../lib/utils';

interface MappingRow {
  nip: string;
  nama?: string;
  jenis?: string;
  jabatan_nama?: string;
  unor_nama?: string;
  opd_name?: string;
  unit_name?: string;
  unit_id?: string | null;
  mapping_status?: string;
  match_source?: string;
  match_confidence?: number;
  jabatan_satuan_id?: string;
  jabatan_satuan_nama?: string;
}

interface LinkedRow {
  nip: string;
  nama?: string;
  jenis?: string;
  slot_jabatan?: string;
  opd_name?: string;
  unit_name?: string;
  mapping_status?: string;
  match_source?: string;
  match_confidence?: number;
  jabatan_satuan_id?: string;
  slot_abk?: number;
  slot_bez?: number;
}

type TabId = 'queue' | 'linked';

interface PlanningRow {
  jabatanSatuanId: string;
  jabatan: string;
  unit: string;
  jenis?: string;
}

interface CandidateRow {
  id: string;
  jabatan: string;
  jenis_jabatan: string;
  abk: number;
  slot_source: string;
  bezetting: number;
  unit_name: string;
  score: number;
  alasan: string;
  sisa_formasi: number;
}

interface Summary {
  total: number;
  linked: number;
  unlinked: number;
  auto: number;
  review: number;
  exception: number;
  coverage: number;
  perJenis: { jenis: string; total: number; linked: number; unlinked: number }[];
  perOpd: { opd: string; unlinked: number }[];
}

export default function MappingManualPage() {
  const user = useAuthStore((s) => s.user);
  const { data: opds } = useOpds();
  const [selectedOpd, setSelectedOpd] = useState('');
  const [mapping, setMapping] = useState<MappingRow[]>([]);
  const [rows, setRows] = useState<PlanningRow[]>([]);
  const [candidates, setCandidates] = useState<CandidateRow[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [showCandidatesFor, setShowCandidatesFor] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tab, setTab] = useState<TabId>('queue');
  const [linked, setLinked] = useState<LinkedRow[]>([]);
  const [linkedSearch, setLinkedSearch] = useState('');
  const [unassigning, setUnassigning] = useState<string | null>(null);
  const [movingNip, setMovingNip] = useState<string | null>(null);

  const allowedOpdIds = user?.opdIds;
  const isAdmin = user?.role === 'admin';

  // Filter state
  const [unitFilter, setUnitFilter] = useState<'all' | 'unmapped'>('all');
  const [showAllOpds, setShowAllOpds] = useState(false);

  useEffect(() => {
    if (!showAllOpds && allowedOpdIds && allowedOpdIds.length > 0 && !selectedOpd) {
      setSelectedOpd(allowedOpdIds[0]);
    }
  }, [allowedOpdIds, selectedOpd, showAllOpds]);

  const loadMapping = async () => {
    const opdParam = showAllOpds ? 'all' : selectedOpd;
    if (!opdParam) return;
    setLoading(true);
    try {
      const res = await api.get(
        `/planning/mapping/manual?opd=${encodeURIComponent(opdParam)}&unit=${unitFilter}`
      );
      setMapping(res.data || []);
    } catch {
      notify('Gagal memuat daftar mapping');
    } finally {
      setLoading(false);
    }
    // v3.0: opsi slot ringan — jangan unduh seluruh detail OPD hanya untuk dropdown
    try {
      const res = await api.get(`/planning/mapping/slots?opd=${encodeURIComponent(opdParam)}&limit=50`);
      setRows((res.data || []).map((r: any) => ({
        jabatanSatuanId: r.jabatan_satuan_id,
        jabatan: r.jabatan,
        unit: r.unit,
        jenis: r.jenis,
      })));
    } catch {}
  };

  const loadLinked = async () => {
    if (!selectedOpd) return;
    try {
      const res = await api.get(`/planning/mapping/linked?opd=${selectedOpd}`);
      setLinked(res.data || []);
    } catch {
      setLinked([]);
    }
  };

  const loadSummary = async () => {
    try {
      const res = await api.get('/planning/mapping/summary');
      setSummary(res.data);
    } catch {}
  };

  useEffect(() => {
    loadMapping();
    loadSummary();
  }, [selectedOpd, unitFilter, showAllOpds]);

  // Muat linked saat tab diganti
  useEffect(() => {
    if (tab === 'linked') loadLinked();
  }, [tab, selectedOpd]);

  const opdOptions = useMemo(() => {
    if (!opds) return [];
    const filtered = allowedOpdIds && !isAdmin ? opds.filter((o) => allowedOpdIds.includes(o.id)) : opds;
    const base = filtered.map((o) => ({ value: o.id, label: o.nama }));
    if (isAdmin) {
      return [{ value: 'all', label: 'Semua OPD' }, ...base];
    }
    return base;
  }, [opds, allowedOpdIds, isAdmin]);

  const filtered = useMemo(() => {
    if (!search) return mapping;
    const q = search.toLowerCase();
    return mapping.filter(
      (m) =>
        m.nip.includes(q) ||
        (m.nama || '').toLowerCase().includes(q) ||
        (m.unor_nama || '').toLowerCase().includes(q) ||
        (m.jabatan_nama || '').toLowerCase().includes(q)
    );
  }, [mapping, search]);

  const filteredLinked = useMemo(() => {
    if (!linkedSearch) return linked;
    const q = linkedSearch.toLowerCase();
    return linked.filter(
      (m) =>
        m.nip.includes(q) ||
        (m.nama || '').toLowerCase().includes(q) ||
        (m.slot_jabatan || '').toLowerCase().includes(q) ||
        (m.unit_name || '').toLowerCase().includes(q)
    );
  }, [linked, linkedSearch]);

  const handleShowCandidates = async (nip: string) => {
    if (showCandidatesFor === nip) {
      setShowCandidatesFor(null);
      setCandidates([]);
      return;
    }
    setShowCandidatesFor(nip);
    try {
      const res = await api.get(`/planning/mapping/candidates/${nip}?limit=10`);
      setCandidates(res.data || []);
    } catch {
      setCandidates([]);
    }
  };

  const handleAssign = async (nip: string, jsId: string) => {
    setSaving(nip);
    try {
      const res = await api.patch(`/planning/mapping/manual/${nip}/${jsId}`, {
        confirmOverAbk: true,
      });
      if (res.data?.ok) {
        notify('ASN dipetakan ke baris');
        setMapping((prev) => prev.filter((m) => m.nip !== nip));
        setShowCandidatesFor(null);
        setCandidates([]);
        loadSummary();
      }
    } catch {
      notify('Gagal memetakan ASN');
    } finally {
      setSaving(null);
    }
  };

  const handleUnassign = async (nip: string) => {
    setUnassigning(nip);
    try {
      const res = await api.post('/planning/mapping/unassign', { nip });
      if (res.data?.ok) {
        notify(`ASN ${nip} dilepas → masuk antrean review`);
        loadMapping();
        loadLinked();
        loadSummary();
      }
    } catch {
      notify('Gagal melepas ASN');
    } finally {
      setUnassigning(null);
    }
  };

  const handleMoveToSlot = async (nip: string, jsId: string) => {
    setSaving(nip);
    try {
      const res = await api.patch(`/planning/mapping/manual/${nip}/${jsId}`, {
        confirmOverAbk: true,
      });
      if (res.data?.ok) {
        notify(`ASN ${nip} pindah ke slot baru`);
        setMovingNip(null);
        loadLinked();
        loadMapping();
        loadSummary();
      } else if (res.data?.error) {
        notify(res.data.error);
      }
    } catch {
      notify('Gagal memindahkan ASN');
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold">Mapping Manual ASN</h1>
          <p className="text-sm text-muted-foreground">
            Petakan ASN yang belum terpetakan ke baris jabatan
          </p>
        </div>
      </div>

      {/* Filter row: OPD + Unit */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            options={opdOptions}
            value={showAllOpds ? 'all' : selectedOpd}
            onValueChange={(v) => {
              const all = v === 'all';
              setShowAllOpds(all);
              if (!all && v) setSelectedOpd(v);
            }}
            placeholder="Pilih OPD…"
            className="w-56"
          />
          {!showAllOpds && (
            <>
              <span className="text-xs text-muted-foreground">Unit:</span>
              <Select
                options={[
                  { value: 'all', label: 'Semua ASN' },
                  { value: 'unmapped', label: 'Belum ada Unit' },
                ]}
                value={unitFilter}
                onValueChange={(v: string) => setUnitFilter(v as 'all' | 'unmapped')}
                className="w-40"
              />
            </>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Layers className="h-3 w-3" />
          <span>{mapping.length} ASN belum mapping</span>
        </div>
      </div>

      {/* Summary KPI */}
      {summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card className="p-3">
            <div className="text-xs text-muted-foreground">Total ASN</div>
            <div className="text-lg font-bold">{summary.total}</div>
          </Card>
          <Card className="p-3">
            <div className="text-xs text-muted-foreground">Terpetakan</div>
            <div className="text-lg font-bold text-emerald-600">{summary.linked}</div>
          </Card>
          <Card className="p-3">
            <div className="text-xs text-muted-foreground">Belum Terpetakan</div>
            <div className="text-lg font-bold text-amber-600">{summary.unlinked}</div>
          </Card>
          <Card className="p-3">
            <div className="text-xs text-muted-foreground">Coverage</div>
            <div className="text-lg font-bold">{summary.coverage}%</div>
          </Card>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 rounded-lg bg-muted p-1">
        <button
          onClick={() => setTab('queue')}
          className={
            'flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition ' +
            (tab === 'queue'
              ? 'bg-background shadow text-foreground'
              : 'text-muted-foreground hover:text-foreground')
          }
        >
          Antrean (review)
        </button>
        <button
          onClick={() => setTab('linked')}
          className={
            'flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition ' +
            (tab === 'linked'
              ? 'bg-background shadow text-foreground'
              : 'text-muted-foreground hover:text-foreground')
          }
        >
          Terpetakan {linked.length ? `(${linked.length})` : ''}
        </button>
      </div>

      {/* Search */}
      {tab === 'queue' && (
        <div className="relative w-64">
          <Search className="absolute left-2 top-2 h-4 w-4 text-muted-foreground" />
          <input
            className="w-full rounded-md border py-1.5 pl-8 pr-3 text-sm"
            placeholder="Cari NIP / nama / unit…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}
      {tab === 'linked' && (
        <div className="relative w-64">
          <Search className="absolute left-2 top-2 h-4 w-4 text-muted-foreground" />
          <input
            className="w-full rounded-md border py-1.5 pl-8 pr-3 text-sm"
            placeholder="Cari NIP / nama / slot…"
            value={linkedSearch}
            onChange={(e) => setLinkedSearch(e.target.value)}
          />
        </div>
      )}

      {loading && tab === 'queue' ? (
        <div className="space-y-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : tab === 'linked' ? (
        /* ================= TAB TERPETAKAN ================= */
        <div className="space-y-2">
          <Badge variant="slate" className="text-xs">
            <Users className="mr-1 h-3 w-3" />
            {filteredLinked.length} ASN terpetakan
          </Badge>
          {filteredLinked.length === 0 ? (
            <Card className="p-8 text-center">
              <Check className="mx-auto h-10 w-10 text-emerald-500" />
              <p className="mt-2 text-sm text-muted-foreground">
                Tidak ada ASN terpetakan di OPD ini.
              </p>
            </Card>
          ) : (
            <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
              {filteredLinked.map((m) => (
                <div key={m.nip} className="space-y-1">
                  <Card className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-mono text-sm font-medium">{m.nip}</div>
                        <div className="text-xs text-muted-foreground">
                          {m.nama || '—'}
                          {m.unit_name ? ` · ${m.unit_name}` : ''}
                        </div>
                        <div className="mt-1 text-xs text-emerald-700">
                          <span className="text-muted-foreground">Slot:</span>{' '}
                          {m.slot_jabatan}
                          <span className="ml-2 text-muted-foreground">
                            ABK {m.slot_abk} · Bez {m.slot_bez}
                          </span>
                        </div>
                      </div>
                      <Badge variant="green" className="text-[10px]">
                        {m.mapping_status}
                      </Badge>
                    </div>
                    {isAdmin && (
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="outline" onClick={() => setMovingNip(movingNip === m.nip ? null : m.nip)}>
                          <GitMerge className="mr-1 h-3 w-3" />
                          Ganti slot
                        </Button>
                        <Button size="sm" variant="outline" disabled={unassigning === m.nip} onClick={() => handleUnassign(m.nip)}>
                          {unassigning === m.nip ? <Loader2 className="h-3 w-3 animate-spin" /> : <Unlink className="mr-1 h-3 w-3" />}
                          Lepas
                        </Button>
                      </div>
                    )}
                  </Card>
                  {/* Ganti slot: pilih dari daftar baris OPD ini */}
                  {movingNip === m.nip && isAdmin && (
                    <div className="ml-4 space-y-1 rounded-md border p-2">
                      <div className="text-xs font-medium">Pilih slot tujuan di OPD {m.opd_name}:</div>
                      <div className="max-h-40 space-y-1 overflow-y-auto">
                        {rows
                          .filter((r) => r.jabatanSatuanId !== m.jabatan_satuan_id)
                          .slice(0, 20)
                          .map((r) => (
                            <div key={r.jabatanSatuanId} className="flex items-center justify-between gap-2 text-xs">
                              <div>
                                <span className="font-medium">{r.unit}</span> — {r.jabatan}
                                {r.jenis ? ` (${r.jenis})` : ''}
                              </div>
                              <Button size="sm" variant="outline" disabled={saving === m.nip} onClick={() => handleMoveToSlot(m.nip, r.jabatanSatuanId)}>
                                {saving === m.nip ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Pindahkan'}
                              </Button>
                            </div>
                          ))}
                      </div>
                      {rows.length === 0 && (
                        <div className="text-xs text-muted-foreground">Baris belum dimuat.</div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
      /* ================= TAB ANTREAN ================= */
      <div className="space-y-4">
          {mapping.length === 0 ? (
            <Card className="p-8 text-center">
              <Check className="mx-auto h-10 w-10 text-emerald-500" />
              <p className="mt-2 text-sm text-muted-foreground">
                Semua ASN di OPD ini sudah terpetakan
              </p>
            </Card>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <Badge variant="slate" className="text-xs">
                  <Users className="mr-1 h-3 w-3" />
                  {mapping.length} ASN belum terpetakan
                </Badge>
              </div>
              <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
                {filtered.map((m) => (
                  <div key={m.nip} className="space-y-1">
                    <Card className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="font-mono text-sm font-medium">{m.nip}</div>
                          <div className="text-xs text-muted-foreground">
                            {m.nama || '—'}
                            {m.unor_nama ? ` · ${m.unor_nama}` : ''}
                          </div>
                        </div>
                        <Badge variant="amber" className="text-[10px]">
                          {m.mapping_status}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          className="text-xs text-blue-600 hover:underline"
                          onClick={() => handleShowCandidates(m.nip)}
                        >
                          {showCandidatesFor === m.nip ? 'Tutup' : 'Lihat Kandidat'}
                        </button>
                        {saving === m.nip ? (
                          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                        ) : (
                          <Check className="h-4 w-4 text-muted-foreground" />
                        )}
                      </div>
                    </Card>
                    {showCandidatesFor === m.nip && candidates.length > 0 && (
                      <div className="ml-4 space-y-1 rounded-md border p-2">
                        {candidates.map((c) => (
                          <div key={c.id} className="flex items-center justify-between gap-2">
                            <div className="text-xs">
                              <span className="font-medium">{c.unit_name}</span> — {c.jabatan}
                              <span className="ml-2 text-muted-foreground">
                                (skor {c.score}, sisa {c.sisa_formasi})
                              </span>
                            </div>
                            <Button size="sm" onClick={() => handleAssign(m.nip, c.id)}>
                              Pilih
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    {showCandidatesFor === m.nip && candidates.length === 0 && (
                      <div className="ml-4 rounded-md border p-2 text-xs text-muted-foreground">
                        Tidak ada kandidat. Gunakan drop-down manual di bawah.
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {/* Fallback manual dropdown */}
              {mapping.length > 0 && (
                <div className="text-xs text-muted-foreground">
                  Fallback: pilih baris jabatan dari daftar di bawah untuk setiap ASN.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

