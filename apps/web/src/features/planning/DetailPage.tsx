import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthStore } from '../../store/auth';
import {
  useOpds,
  usePlanningDetail,
  useSaveCells,
  useLockOpd,
  useUnlockOpd,
  useUpdateAbk,
  useDeleteJabatanSatuan,
  useSaveGroupOrder,
  useResetGroupOrder,
} from '../../hooks/planning';
import { downloadLaporan } from '../../hooks/profil';
import { useSubmitUsulan } from '../../hooks/usulan';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Modal } from '../../components/ui/modal';
import { Select } from '../../components/ui/select';
import { JenisBadge, Badge } from '../../components/ui/badge';
import { InlineSpinner, LoadingOverlay } from '../../components/ui/Loading';
import { notify } from '../../components/ui/toast';
import {
  Save,
  Lock,
  Unlock,
  Loader2,
  ChevronDown,
  ChevronRight,
  ArrowDown,
  ArrowUp,
  GripVertical,
  ListOrdered,
  RotateCcw,
  Users,
  Search,
  Pencil,
  Trash2,
  UserPlus,
  FileText,
  FileSpreadsheet,
  Plus,
  Send,
  CheckCircle2,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { applyGroupOrder, moveGroupKey, shiftGroupKey } from '../../lib/groupOrder';
import type { PlanningRow } from '../../lib/types';
// v3.0: modal berat dimuat hanya saat dibuka
const JabatanEditPanel = lazy(() => import('./JabatanEditPanel'));
const TambahJabatanModal = lazy(() => import('./TambahJabatanModal'));
const SlotAsnModal = lazy(() => import('./SlotAsnModal'));
const MapAsnModal = lazy(() => import('./MapAsnModal'));
const GroupOrderModal = lazy(() => import('./GroupOrderModal'));

type JenisFilter = 'Semua' | 'Struktural' | 'Fungsional' | 'Pelaksana';

interface EditableCell {
  pensiun: number;
  kebutuhan: number;
}

type DisplayRow = PlanningRow & { displayUnit: string };

// Column geometry (table-fixed + colgroup) so sticky offsets are deterministic.
const COL = {
  unit: 140,
  jabatan: 260,
  abk: 56,
  bezet: 52, // width per cpns/pns/pppk cell
  tahun: 64,
  prio: 80,
} as const;
const L_UNIT = 0;
const L_JABATAN = COL.unit;

export default function DetailPage({ tahun }: { tahun: number }) {
  const user = useAuthStore((s) => s.user);
  const { data: opds } = useOpds();
  const [selectedOpd, setSelectedOpd] = useState<string>('');
  const [tambahOpen, setTambahOpen] = useState(false);
  const [busy, setBusy] = useState<'pdf' | 'excel' | null>(null);
  const [jenisFilter, setJenisFilter] = useState<JenisFilter>('Semua');
  const [search, setSearch] = useState('');
  // Pencarian memakai nilai tertunda agar mengetik tetap responsif (input tidak
  // menunggu re-render ribuan baris selesai) — filter berat memperbarui tabel
  // di render berikutnya.
  const deferredSearch = useDeferredValue(search);

  const isAdmin = user?.role === 'admin';
  // v3.6: tombol Kirim hanya untuk role unit (backend submit juga khusus role ini).
  const isUnitRole = user?.role === 'upt_kesehatan' || user?.role === 'operator_pendidikan';
  const allowedOpdIds = user?.opdIds;

  // Pulihkan pilihan OPD dari URL hash (#/planning/2026?opd=…).
  useEffect(() => {
    const q = new URLSearchParams(window.location.hash.split('?')[1] || '');
    const fromUrl = q.get('opd');
    if (fromUrl && fromUrl !== 'all' && opds?.some((o) => o.id === fromUrl)) {
      setSelectedOpd(fromUrl);
      return;
    }
    if (allowedOpdIds && allowedOpdIds.length > 0 && !selectedOpd) {
      setSelectedOpd(allowedOpdIds[0]);
    }
  }, [allowedOpdIds, opds]);

  // Simpan pilihan tanpa memicu hashchange (replaceState).
  useEffect(() => {
    if (!selectedOpd) return;
    const base = `#/planning/${tahun}`;
    const current = window.location.hash;
    if (!current.startsWith(base)) return;
    const next = `${base}?opd=${encodeURIComponent(selectedOpd)}`;
    if (current !== next) window.history.replaceState(null, '', next);
  }, [selectedOpd, tahun]);

  const opdOptions = useMemo(() => {
    const filtered =
      !opds ? [] :
      allowedOpdIds && !isAdmin ? opds.filter((o) => allowedOpdIds.includes(o.id)) : opds;
    return filtered.map((o) => ({ value: o.id, label: o.nama }));
  }, [opds, allowedOpdIds, isAdmin]);

  const { data: detail, isLoading, isFetching, refetch } = usePlanningDetail(tahun, selectedOpd || null);
  const saveCells = useSaveCells();
  const lockMut = useLockOpd();
  const unlockMut = useUnlockOpd();
  const updateAbk = useUpdateAbk();
  const deleteSlotMut = useDeleteJabatanSatuan();
  const saveOrderMut = useSaveGroupOrder();
  const resetOrderMut = useResetGroupOrder();
  const submitUsulan = useSubmitUsulan(tahun);
  const [kirimConfirmOpen, setKirimConfirmOpen] = useState(false);

  const [editMap, setEditMap] = useState<Record<string, Record<number, EditableCell>>>({});
  const [prioritasMap, setPrioritasMap] = useState<Record<string, number | null>>({});
  const [collapsedUnits, setCollapsedUnits] = useState<Set<string>>(new Set());
  const [collapsedDetailKey, setCollapsedDetailKey] = useState<string | null>(null);
  // Virtualisasi render bertahap: DOM dibatasi maks. renderLimit baris jabatan terbuka.
  // Baris berikutnya dimuat otomatis saat scroll mendekati bawah (atau tombol "Muat lebih banyak").
  // Nilai edit tetap aman: sumber kebenaran adalah editMap/prioritasMap (state), bukan DOM.
  const [renderLimit, setRenderLimit] = useState(400);
  // v3.4: urutan grup (optimistis) + modal atur urutan
  const [orderOverride, setOrderOverride] = useState<string[] | null>(null);
  const [draggingGroup, setDraggingGroup] = useState<string | null>(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  // v2.3: bulk select + per-jabatan edit panel
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [editingPanel, setEditingPanel] = useState<PlanningRow[] | null>(null);
  const [slotModalJsId, setSlotModalJsId] = useState<string | null>(null);
  const [mapAsnModalOpen, setMapAsnModalOpen] = useState(false);
  const [mapAsnTargetJsId, setMapAsnTargetJsId] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<DisplayRow | null>(null);

  useEffect(() => {
    if (!detail) return;
    const m: Record<string, Record<number, EditableCell>> = {};
    const pmap: Record<string, number | null> = {};
    for (const row of detail.rows) {
      m[row.jabatanSatuanId] = {};
      detail.tahunKolom.forEach((t, i) => {
        const cell = row.cells[i];
        m[row.jabatanSatuanId][t] = {
          pensiun: cell.pensiun ?? 0,
          kebutuhan: cell.kebutuhan ?? 0,
        };
      });
      pmap[row.jabatanSatuanId] = row.prioritas;
    }
    setEditMap(m);
    setPrioritasMap(pmap);
  }, [detail]);

  // Default collapse untuk OPD besar diterapkan SAAT RENDER (sebelum commit),
  // bukan di effect — effect berjalan setelah render pertama yang membuka semua
  // grup (2.831 baris / 170rb node), sehingga halaman tetap lambat di muat awal.
  // Pola "adjust state during render" resmi React untuk nilai turunan dari props/data baru.
  const detailKey = detail
    ? `${tahun}:${selectedOpd}:${detail.rows.length}:${detail.rows[0]?.jabatanSatuanId ?? ''}`
    : null;
  if (detail && detailKey !== collapsedDetailKey) {
    setCollapsedDetailKey(detailKey);
    // OPD besar (mis. Dinas Pendidikan 2.831 baris / 660 grup): default semua grup
    // tertutup agar halaman langsung ringan. Pengguna membuka grup satu per satu
    // atau lewat tombol "Buka semua".
    setCollapsedUnits(
      detail.rows.length > 500
        ? new Set(detail.rows.map((r) => r.unit || '(Tanpa Unit)'))
        : new Set(),
    );
    setOrderOverride(null);
  }

  // Reset collapsed groups whenever the filter/search changes so rows never stay hidden across tabs.
  // Spinner "Memfilter data…" ditampilkan minimal 250ms setiap perubahan filter/pencarian
  // (kecuali render pertama) agar perubahan terasa — filter tetap instan di bawah overlay.
  const [filterLoading, setFilterLoading] = useState(false);
  const filterMountedRef = useRef(false);
  const filterTimerRef = useRef<number | null>(null);
  useEffect(() => {
    setRenderLimit(400); // reset jendela virtualisasi saat filter/pencarian/detail berubah
    setOrderOverride(null);
    // Saat memfilter/mencari: buka grup yang cocok — tapi untuk OPD besar hanya
    // 25 grup pertama (sisanya tetap bisa dibuka lewat header grup / "Buka semua").
    // Membuka semua grup hasil pencarian pada 2.831 baris membuat halaman membeku.
    if (detail && (deferredSearch.trim() || jenisFilter !== 'Semua')) {
      const q = deferredSearch.trim().toLowerCase();
      const matchingUnits: string[] = [];
      const seen = new Set<string>();
      for (const r of detail.rows) {
        if (jenisFilter !== 'Semua' && r.jenis !== jenisFilter) continue;
        if (q && !r.jabatan.toLowerCase().includes(q) && !r.unit.toLowerCase().includes(q)) continue;
        const u = r.unit || '(Tanpa Unit)';
        if (!seen.has(u)) { seen.add(u); matchingUnits.push(u); }
      }
      const cap = detail.rows.length > 500 ? 25 : matchingUnits.length;
      const expand = new Set(matchingUnits.slice(0, cap));
      setCollapsedUnits((prev) => {
        const next = new Set(prev);
        for (const u of expand) next.delete(u);
        return next;
      });
    }
    if (!filterMountedRef.current) {
      filterMountedRef.current = true;
      return;
    }
    setFilterLoading(true);
    if (filterTimerRef.current) window.clearTimeout(filterTimerRef.current);
    filterTimerRef.current = window.setTimeout(() => setFilterLoading(false), 250);
  }, [jenisFilter, deferredSearch, detail]);

  useEffect(
    () => () => {
      if (filterTimerRef.current) window.clearTimeout(filterTimerRef.current);
    },
    []
  );

  /** Hitung kebutuhan kumulatif untuk tahun startYear dan setelahnya. */
  const autoCalcKebutuhan = (jsId: string, startYear: number, pensiunBaru: number) => {
    if (!detail) return;
    const row = detail.rows.find((r) => r.jabatanSatuanId === jsId);
    if (!row) return;
    const abk = row.abk;
    const bezTotal = row.bezettingTotal ?? 0;
    const tk = detail.tahunKolom;

    // Ambil nilai pensiun: dari editMap (manual) atau dari row.cells (sistem)
    // Untuk tahun startYear, pakai nilai pensiunBaru (yang baru di-set)
    const pensiunVals: Record<number, number> = {};
    tk.forEach((t, i) => {
      if (t === startYear) {
        pensiunVals[t] = pensiunBaru;
      } else {
        pensiunVals[t] = editMap[jsId]?.[t]?.pensiun ?? row.cells[i]?.pensiun ?? 0;
      }
    });

    setEditMap((prev) => {
      const next = { ...prev };
      next[jsId] = { ...prev[jsId] };

      let akumPensiun = 0;
      for (const t of tk) {
        akumPensiun += pensiunVals[t] || 0;
        if (t < startYear) continue; // hanya update dari startYear
        const staff = Math.max(0, bezTotal - akumPensiun);
        const need = Math.max(0, abk - staff);
        const keb = Math.min(need, abk);
        next[jsId][t] = {
          pensiun: pensiunVals[t] || 0,
          kebutuhan: keb,
        };
      }
      return next;
    });
  };

  const setCell = (jsId: string, t: number, field: keyof EditableCell, value: number) => {
    const cur = editMap[jsId]?.[t] || { pensiun: 0, kebutuhan: 0 };
    setEditMap((prev) => ({
      ...prev,
      [jsId]: { ...prev[jsId], [t]: { ...cur, [field]: value } },
    }));
    // Auto-calc kebutuhan saat pensiun diubah (operator & admin)
    if (field === 'pensiun') {
      autoCalcKebutuhan(jsId, t, value);
    }
  };

  /** Check if pensiun value differs from system */
  const isPensiunDirty = (jsId: string, t: number): boolean => {
    if (!detail) return false;
    const row = detail.rows.find((r) => r.jabatanSatuanId === jsId);
    if (!row) return false;
    const idx = detail.tahunKolom.indexOf(t);
    if (idx === -1) return false;
    const sys = row.cells[idx];
    const e = editMap[jsId]?.[t];
    if (!e) return false;
    return e.pensiun !== (sys.pensiun ?? 0);
  };

  /** Check if kebutuhan value differs from system */
  const isKebutuhanDirty = (jsId: string, t: number): boolean => {
    if (!detail) return false;
    const row = detail.rows.find((r) => r.jabatanSatuanId === jsId);
    if (!row) return false;
    const idx = detail.tahunKolom.indexOf(t);
    if (idx === -1) return false;
    const sys = row.cells[idx];
    const e = editMap[jsId]?.[t];
    if (!e) return false;
    return e.kebutuhan !== (sys.kebutuhan ?? 0);
  };

  const isCellDirty = (jsId: string, t: number): boolean =>
    isPensiunDirty(jsId, t) || isKebutuhanDirty(jsId, t);

  const isPrioritasDirty = (jsId: string) => {
    if (!detail) return false;
    const row = detail.rows.find((r) => r.jabatanSatuanId === jsId);
    if (!row) return false;
    return prioritasMap[jsId] !== row.prioritas;
  };

  /** Payload perubahan belum tersimpan — dipakai tombol Simpan dan Kirim Usulan. */
  const buildDirtyItems = (): any[] => {
    if (!detail) return [];
    const items: any[] = [];

    detail.rows.forEach((row) => {
      detail.tahunKolom.forEach((t) => {
        const pensDirty = isPensiunDirty(row.jabatanSatuanId, t);
        const kebDirty = isKebutuhanDirty(row.jabatanSatuanId, t);
        if (!pensDirty && !kebDirty) return;
        const e = editMap[row.jabatanSatuanId]?.[t];
        if (!e) return;

        const item: any = { jabatanSatuanId: row.jabatanSatuanId, tahunTarget: t };
        if (pensDirty) item.pensiun = e.pensiun;
        if (kebDirty) item.kebutuhan = e.kebutuhan;
        items.push(item);
      });
      if (isPrioritasDirty(row.jabatanSatuanId)) {
        items.push({
          jabatanSatuanId: row.jabatanSatuanId,
          prioritas: prioritasMap[row.jabatanSatuanId],
        });
      }
    });

    return items;
  };

  const handleSaveAll = async () => {
    if (!detail) return;
    const opdId = selectedOpd || detail.rows[0]?.opdId || '';
    const items = buildDirtyItems();

    if (items.length === 0) return;
    try {
      const res = await saveCells.mutateAsync({ tahun, opdId, items });
      notify.success(`${res.saved} perubahan disimpan`);
      refetch();
    } catch {
      notify.error('Gagal menyimpan perubahan');
    }
  };

  /** v3.6: kirim usulan tahun ini (perubahan belum disimpan ikut terkirim). */
  const handleKirimUsulan = async () => {
    if (!detail) return;
    const items = buildDirtyItems();
    try {
      await submitUsulan.mutateAsync(items);
      notify.success(`Usulan tahun ${tahun} berhasil dikirim`);
      setKirimConfirmOpen(false);
      refetch();
    } catch (err: any) {
      const msg = err?.response?.data?.message;
      notify.error(Array.isArray(msg) ? msg[0] : msg || 'Gagal mengirim usulan');
      refetch();
    }
  };

  const dirtyCount = useMemo(() => {
    if (!detail) return 0;
    let count = 0;
    for (const row of detail.rows) {
      for (const t of detail.tahunKolom) {
        if (isCellDirty(row.jabatanSatuanId, t)) count++;
      }
      if (isPrioritasDirty(row.jabatanSatuanId)) count++;
    }
    return count;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editMap, prioritasMap, detail]);

  const tahunKolom = detail?.tahunKolom ?? [tahun];
  const locked = detail?.locked ?? false;

  // v3.6: status tombol Kirim per (tahun + OPD yang sedang dibuka).
  // Status kirim didahulukan atas masa kirim: 2026 yang sudah dikirim tetap
  // "Sudah Dikirim" walau masa kirimnya lewat; 2027 yang belum dikirim tetap aktif.
  const fmtTanggalId = (d: Date) =>
    d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  const submissionStatus = detail?.submission?.status ?? 'draf';
  const kirimMulaiDate = detail?.jadwal?.kirimMulai ? new Date(detail.jadwal.kirimMulai) : null;
  const kirimSelesaiDate = detail?.jadwal?.kirimSelesai ? new Date(detail.jadwal.kirimSelesai) : null;
  const nowForKirim = new Date();
  const dalamMasaKirim =
    (!kirimMulaiDate || nowForKirim >= kirimMulaiDate) &&
    (!kirimSelesaiDate || nowForKirim <= kirimSelesaiDate);
  const sudahKirim = submissionStatus === 'dikirim' || submissionStatus === 'verifikasi_dinas';
  const kirimLabel =
    submissionStatus === 'dikirim'
      ? 'Sudah Dikirim'
      : submissionStatus === 'verifikasi_dinas'
        ? 'Sudah Diverifikasi'
        : submissionStatus === 'revisi'
          ? 'Kirim Ulang Usulan'
          : 'Kirim Usulan';
  const kirimDisabledReason: string | null = sudahKirim
    ? submissionStatus === 'dikirim'
      ? 'Usulan tahun ini sudah dikirim dan menunggu verifikasi'
      : 'Usulan tahun ini sudah diverifikasi dinas'
    : !dalamMasaKirim
      ? kirimMulaiDate && nowForKirim < kirimMulaiDate
        ? `Masa kirim dimulai ${fmtTanggalId(kirimMulaiDate)}`
        : `Masa kirim berakhir ${kirimSelesaiDate ? fmtTanggalId(kirimSelesaiDate) : ''}`.trim()
      : locked
        ? 'OPD terkunci — hubungi admin untuk membuka kunci'
        : detail?.status === 'final'
          ? `Tahun ${tahun} sudah difinalisasi`
          : null;

  const resolveUnit = (row: PlanningRow): string => row.unit || '(Tanpa Unit)';

  const visibleRows = useMemo<DisplayRow[]>(() => {
    if (!detail) return [];
    return detail.rows
      .filter((r) => {
        if (jenisFilter !== 'Semua' && r.jenis !== jenisFilter) return false;
        if (deferredSearch.trim()) {
          const q = deferredSearch.trim().toLowerCase();
          if (!r.jabatan.toLowerCase().includes(q) && !r.unit.toLowerCase().includes(q)) return false;
        }
        return true;
      })
      .map((r) => ({ ...r, displayUnit: resolveUnit(r) }));
  }, [detail, jenisFilter, deferredSearch]);

  // v3.4: grup memakai groupKey dari API. API sudah mengembalikan baris dalam urutan
  // final (urutan kustom admin + fallback Excel), jadi UI tidak meng-sort ulang.
  const grouped = useMemo(() => {
    const map = new Map<string, {
      groupKey: string;
      unit: string;
      level: number;
      urut: number;
      customOrder: boolean;
      rows: DisplayRow[];
    }>();
    for (const row of visibleRows) {
      const key = row.groupKey || row.displayUnit;
      let g = map.get(key);
      if (!g) {
        g = {
          groupKey: key,
          unit: row.displayUnit,
          level: row.unitLevel ?? 0,
          urut: row.groupUrutan ?? row.urutGrup ?? 999999,
          customOrder: row.groupUrutan != null,
          rows: [],
        };
        map.set(key, g);
      }
      g.rows.push(row);
    }
    return [...map.values()];
  }, [visibleRows]);

  const unitOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of detail?.rows || []) {
      const key = r.unitId || r.groupKey || r.unit;
      if (key && !m.has(String(key))) m.set(String(key), r.unit);
    }
    return [...m].map(([value, label]) => ({ value, label }));
  }, [detail]);

  // Urutan grup hanya bisa diubah admin, saat OPD tidak terkunci/final, tidak agregat,
  // dan tidak ada filter (agar semua grup terlihat). Modal "Atur Urutan" tetap tersedia
  // lewat toolbar saat filter aktif.
  const canReorder =
    isAdmin &&
    !!selectedOpd &&
    !locked &&
    detail?.status !== 'final' &&
    jenisFilter === 'Semua' &&
    !deferredSearch.trim() &&
    !saveOrderMut.isPending;

  const orderedGroups = useMemo(
    () => applyGroupOrder(grouped, orderOverride),
    [grouped, orderOverride]
  );

  // Jendela virtualisasi: susun grup yang benar-benar dirender (urut scroll).
  // Grup tertutup hanya me-render header; grup terbuka dibatasi renderLimit baris kumulatif.
  // Grup sesudah jendela penuh tidak dirender sama sekali sampai pengguna scroll/memuat lebih banyak.
  const { windowedGroups, expandedTotalRows, renderedDataRows } = useMemo(() => {
    let budget = renderLimit;
    let expandedTotal = 0;
    let rendered = 0;
    let exhausted = false;
    const gs: Array<{
      groupKey: string; unit: string; level: number; urut: number; customOrder: boolean;
      rows: DisplayRow[]; visibleRows: DisplayRow[]; collapsed: boolean;
    }> = [];
    for (const g of orderedGroups) {
      const collapsed = collapsedUnits.has(g.unit);
      if (!collapsed) expandedTotal += g.rows.length;
      if (exhausted) continue; // di luar jendela — tidak dirender
      if (collapsed) {
        gs.push({ ...g, visibleRows: [], collapsed: true });
        continue;
      }
      const slice = g.rows.slice(0, Math.max(0, budget));
      budget -= slice.length;
      rendered += slice.length;
      gs.push({ ...g, visibleRows: slice, collapsed: false });
      if (slice.length < g.rows.length) exhausted = true;
    }
    return { windowedGroups: gs, expandedTotalRows: expandedTotal, renderedDataRows: rendered };
  }, [orderedGroups, collapsedUnits, renderLimit]);
  const hasMoreRows = expandedTotalRows > renderedDataRows;

  const applyOrder = (keys: string[]) => {
    if (!selectedOpd) return;
    setOrderOverride(keys);
    saveOrderMut.mutate(
      { opdId: selectedOpd, orderedGroupKeys: keys },
      {
        onSuccess: (res: any) => {
          // Pertahankan urutan optimistis sampai detail baru tiba (useEffect [detail]
          // yang akan menghapus override) agar tidak berkedip.
          if (res?.changed === 0) notify.info('Urutan tidak berubah');
          else notify.success('Urutan grup disimpan');
          refetch();
        },
        onError: (err: any) => {
          const msg = err?.response?.data?.message;
          notify.error(Array.isArray(msg) ? msg[0] : msg || 'Gagal menyimpan urutan grup');
          setOrderOverride(null);
        },
      }
    );
  };

  const moveGroup = (fromKey: string, toKey: string) => {
    applyOrder(moveGroupKey(orderedGroups.map((g) => g.groupKey), fromKey, toKey));
  };

  const shiftGroup = (groupKey: string, delta: number) => {
    applyOrder(shiftGroupKey(orderedGroups.map((g) => g.groupKey), groupKey, delta));
  };

  const handleResetOrder = () => {
    if (!selectedOpd) return;
    resetOrderMut.mutate(selectedOpd, {
      onSuccess: (res: any) => {
        setOrderOverride(null);
        notify.success(res?.changed ? 'Urutan dikembalikan ke asli Excel' : 'Belum ada urutan kustom');
        refetch();
      },
      onError: (err: any) => {
        const msg = err?.response?.data?.message;
        notify.error(Array.isArray(msg) ? msg[0] : msg || 'Gagal mereset urutan grup');
      },
    });
  };

  const toggleUnit = (unit: string) => {
    setCollapsedUnits((prev) => {
      const next = new Set(prev);
      if (next.has(unit)) next.delete(unit);
      else next.add(unit);
      return next;
    });
  };

  const handleToggleLock = async () => {
    if (!detail || !selectedOpd) return;
    try {
      if (locked) {
        await unlockMut.mutateAsync({ tahun, opdId: selectedOpd });
        notify.success('OPD dibuka kunci');
      } else {
        await lockMut.mutateAsync({ tahun, opdId: selectedOpd });
        notify.success('OPD dikunci');
      }
      refetch();
    } catch {
      notify.error('Gagal mengubah status kunci');
    }
  };

  const handleDeleteRow = async () => {
    if (!deleteConfirm || !isAdmin) return;
    try {
      const res = await deleteSlotMut.mutateAsync(deleteConfirm.jabatanSatuanId);
      notify.success(
        res.asnUnlinked > 0
          ? `Jabatan dihapus. ${res.asnUnlinked} ASN dilepas ke review`
          : 'Jabatan dihapus'
      );
      setDeleteConfirm(null);
      refetch();
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Gagal menghapus jabatan';
      notify.error(Array.isArray(msg) ? msg[0] : msg);
    }
  };

  /** Unduh laporan perencanaan per OPD (operator: PDF, admin: Excel) */
  const handlePrintPdf = async () => {
    if (!selectedOpd) {
      notify.error('Pilih OPD dulu');
      return;
    }
    setBusy('pdf');
    try {
      await downloadLaporan('pdf', tahun, selectedOpd);
      notify.success('PDF berhasil diunduh');
    } catch {
      notify.error('Gagal mengunduh PDF');
    } finally {
      setBusy(null);
    }
  };

  const handleExportExcel = async () => {
    if (!selectedOpd) {
      notify.error('Pilih OPD dulu');
      return;
    }
    setBusy('excel');
    try {
      await downloadLaporan('excel', tahun, selectedOpd);
      notify.success('Excel berhasil diunduh');
    } catch {
      notify.error('Gagal mengunduh Excel');
    } finally {
      setBusy(null);
    }
  };

  const jenisCount = useMemo(() => {
    if (!detail) return { Semua: 0, Struktural: 0, Fungsional: 0, Pelaksana: 0 };
    const c: Record<string, number> = {
      Semua: detail.rows.length,
      Struktural: 0,
      Fungsional: 0,
      Pelaksana: 0,
    };
    for (const r of detail.rows) c[r.jenis] = (c[r.jenis] || 0) + 1;
    return c;
  }, [detail]);

  const nBezet = 3;
  const nPensiun = tahunKolom.length;
  const nKebutuhan = tahunKolom.length;
  const totalCols = 2 + 1 + nBezet + nPensiun + nKebutuhan + 1; // unit,jab,abk,bezet,pensiun,keb,prio

  // Loading states: buka halaman / ganti OPD (refetch) / filter berubah.
  const selectedOpdLabel =
    opdOptions.find((o) => o.value === selectedOpd)?.label ?? detail?.opd.label ?? '';
  const isInitialLoading = isLoading && !detail;
  const isRefetchingDetail = isFetching && !!detail && !isLoading;
  const showContentOverlay =
    !!selectedOpd && !isInitialLoading && (isRefetchingDetail || filterLoading);
  const contentOverlayLabel = isRefetchingDetail
    ? `Memuat data ${selectedOpdLabel || 'OPD'}…`
    : 'Memfilter data…';

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="sticky top-0 z-40 w-full border-b border-slate-200/70 bg-white py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-[220px] flex-1 items-center gap-2">
            <Users className="h-4 w-4 shrink-0 text-slate-400" />
            <div className="w-full max-w-sm">
              <Select
                value={selectedOpd}
                onValueChange={setSelectedOpd}
                options={opdOptions}
                placeholder="Pilih OPD"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500">
            {locked ? (
              <Badge variant="slate">
                <Lock className="h-3 w-3 mr-1" />
                Terkunci
              </Badge>
            ) : (
              <Badge variant="green">Editable</Badge>
            )}
            {detail?.opd.label && <span className="max-w-[220px] truncate">{detail.opd.label}</span>}
          </div>

          <div className="ml-auto flex items-center gap-2">
            {isAdmin && selectedOpd && !locked && detail?.status !== 'final' && (
              <Button
                size="sm"
                variant="outline"
                title="Tambah jabatan baru pada OPD ini"
                onClick={() => setTambahOpen(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Jabatan
              </Button>
            )}
            {/* v3.4: atur urutan grup pengelompokan jabatan (admin) */}
            {isAdmin && selectedOpd && !locked && detail?.status !== 'final' && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  title="Atur urutan semua grup jabatan (drag / panah)"
                  onClick={() => setOrderModalOpen(true)}
                >
                  <ListOrdered className="h-3.5 w-3.5" />
                  Atur Urutan
                </Button>
                {(detail?.rows || []).some((r) => r.groupUrutan != null) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    title="Kembalikan urutan ke asli Excel"
                    onClick={handleResetOrder}
                    disabled={resetOrderMut.isPending}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset urutan
                  </Button>
                )}
              </>
            )}
            {isAdmin && selectedOpd && (
              <Button size="sm" variant="outline" onClick={handleToggleLock} disabled={!detail || saveCells.isPending}>
                {locked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                {locked ? 'Buka Kunci' : 'Kunci OPD'}
              </Button>
            )}
            {isAdmin && selectedRows.size > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setEditingPanel(
                    visibleRows.filter((r) => selectedRows.has(r.jabatanSatuanId))
                  )
                }
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit {selectedRows.size} Jabatan
              </Button>
            )}
            {isAdmin && selectedOpd && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setMapAsnTargetJsId(null);
                  setMapAsnModalOpen(true);
                }}
              >
                <UserPlus className="h-3.5 w-3.5" />
                Petakan ASN
              </Button>
            )}
            {!isAdmin && selectedOpd && (
              <Button
                size="sm"
                variant="outline"
                onClick={handlePrintPdf}
                disabled={!!busy}
                title="Unduh laporan PDF"
              >
                {busy === 'pdf'
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  : <FileText className="h-3.5 w-3.5" />}
                {busy === 'pdf' ? 'Mengunduh PDF…' : 'Unduh PDF'}
              </Button>
            )}
            {isAdmin && selectedOpd && (
              <Button
                size="sm"
                variant="outline"
                onClick={handleExportExcel}
                disabled={!!busy}
                title="Unduh laporan Excel (3 sheet)"
              >
                {busy === 'excel'
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  : <FileSpreadsheet className="h-3.5 w-3.5" />}
                {busy === 'excel' ? 'Mengunduh Excel…' : 'Unduh Excel'}
              </Button>
            )}
            {/* v3.6: Kirim Usulan — khusus role unit, per tahun yang dibuka */}
            {isUnitRole && selectedOpd && detail && (
              <>
                {(kirimMulaiDate || kirimSelesaiDate) && (
                  <span className="hidden text-[11px] text-slate-400 xl:inline">
                    Masa kirim:{' '}
                    {kirimMulaiDate ? fmtTanggalId(kirimMulaiDate) : '…'} –{' '}
                    {kirimSelesaiDate ? fmtTanggalId(kirimSelesaiDate) : '…'}
                  </span>
                )}
                <span title={kirimDisabledReason ?? undefined}>
                  <Button
                    size="sm"
                    className={cn(
                      !sudahKirim && 'bg-emerald-600 text-white hover:bg-emerald-700'
                    )}
                    onClick={() => setKirimConfirmOpen(true)}
                    disabled={!!kirimDisabledReason || submitUsulan.isPending}
                  >
                    {submitUsulan.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : sudahKirim ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {kirimLabel}
                  </Button>
                </span>
              </>
            )}
            <span
              className={cn(
                'text-xs font-medium tabular-nums',
                dirtyCount > 0 ? 'text-[#1683d6]' : 'text-slate-400'
              )}
            >
              {dirtyCount} perubahan
            </span>
            <Button
              size="sm"
              onClick={handleSaveAll}
              disabled={dirtyCount === 0 || saveCells.isPending || locked || !selectedOpd}
            >
              {saveCells.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Simpan
            </Button>
          </div>
        </div>

        {/* Filter row */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {(['Semua', 'Struktural', 'Fungsional', 'Pelaksana'] as JenisFilter[]).map((j) => (
            <button
              key={j}
              type="button"
              onClick={() => setJenisFilter(j)}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                jenisFilter === j
                  ? 'bg-primary text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              )}
            >
              {j}
              {detail && <span className="ml-1 opacity-70">{jenisCount[j]}</span>}
            </button>
          ))}
          {(filterLoading || isFetching) && (
            <span className="flex items-center text-xs text-slate-500" aria-live="polite">
              <InlineSpinner aria-label="Memuat…" />
              {filterLoading && !isFetching ? 'Memfilter…' : 'Memuat…'}
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCollapsedUnits(new Set())}
              className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-200"
              title="Tampilkan semua baris jabatan (halaman besar bisa lambat)"
            >
              Buka semua
            </button>
            <button
              type="button"
              onClick={() => setCollapsedUnits(new Set(orderedGroups.map((g) => g.unit)))}
              className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-200"
              title="Tutup semua grup"
            >
              Tutup semua
            </button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari jabatan / unit…"
              className="h-8 w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            />
          </div>
        </div>
      </div>

      {/* Content — dibungkus relative agar overlay loading hanya menutup area ini (toolbar tetap bisa dipakai) */}
      <div className="relative space-y-4">
        {/* Buka halaman / muat pertama: overlay layar penuh */}
        {isInitialLoading && (
          <LoadingOverlay fullscreen size="xl" label={`Memuat perencanaan tahun ${tahun}…`} />
        )}
        {/* Ganti OPD/tahun (refetch) atau filter berubah: overlay di area konten, tabel lama diredupkan */}
        {showContentOverlay && (
          <LoadingOverlay size="lg" label={contentOverlayLabel} className="rounded-xl" />
        )}

      {!isLoading && !selectedOpd && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-20 text-center text-sm text-slate-400">
          Pilih OPD di atas untuk melihat detail perencanaan tahun {tahun}.
        </div>
      )}

      {/* Banner: OPD terkunci — input disabled */}
      {!isLoading && selectedOpd && locked && detail && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
          <div className="text-xs text-red-700">
            <strong>OPD terkunci.</strong> Kolom Pensiun, Kebutuhan, dan Prioritas tidak dapat
            diubah.
            {isAdmin
              ? ' Klik "Buka Kunci" di toolbar untuk mengedit.'
              : ' Hubungi admin untuk membuka kunci OPD ini.'}
          </div>
        </div>
      )}

      {/* Banner: tahun difinalisasi */}
      {!isLoading && selectedOpd && detail?.status === 'final' && detail && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <div className="text-xs text-amber-700">
            <strong>Tahun {tahun} sudah difinalisasi.</strong> Data perencanaan tidak dapat diubah.
          </div>
        </div>
      )}

      {!isLoading && !filterLoading && !isRefetchingDetail && selectedOpd && detail && visibleRows.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-20 text-center text-sm text-slate-400">
          Tidak ada baris yang cocok dengan filter.
        </div>
      )}

      {detail && visibleRows.length > 0 && (
        <Card className="w-full overflow-hidden">
          <div
            className="scroll-thin max-h-[calc(100vh-210px)] overflow-x-auto overflow-y-auto"
            onScroll={(e) => {
              // Virtualisasi: muat 400 baris berikutnya saat scroll mendekati bawah
              if (!hasMoreRows) return;
              const el = e.currentTarget;
              if (el.scrollTop + el.clientHeight >= el.scrollHeight - 600) {
                setRenderLimit((l) => l + 400);
              }
            }}
          >
            <table className="w-full min-w-[1340px] table-fixed border-separate border-spacing-0 text-xs">
              <colgroup>
                <col style={{ width: COL.unit }} />
                <col style={{ width: COL.jabatan }} />
                <col style={{ width: COL.abk }} />
                {Array.from({ length: nBezet }).map((_, i) => (
                  <col key={`bezet-${i}`} style={{ width: COL.bezet }} />
                ))}
                {tahunKolom.map((t) => (
                  <col key={`pen-${t}`} style={{ width: COL.tahun }} />
                ))}
                {tahunKolom.map((t) => (
                  <col key={`keb-${t}`} style={{ width: COL.tahun }} />
                ))}
                <col style={{ width: COL.prio }} />
              </colgroup>

              {/* Two-level header */}
              <thead className="sticky top-0 z-20 bg-white">
                <tr>
                  <th className="sticky left-0 z-30 border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Unit
                  </th>
                  <th
                    className="sticky z-30 border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500"
                    style={{ left: L_JABATAN }}
                  >
                    Jabatan
                  </th>
                  <th className="border-b border-l border-slate-200 bg-blue-100/60 px-2 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    ABK
                  </th>
                  <th
                    colSpan={nBezet}
                    className="border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-500"
                  >
                    Bezetting
                  </th>
                  <th colSpan={nPensiun} className="border-b border-l border-slate-200 bg-blue-50/60 px-2 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-[#1683d6]">
                    Pensiun
                  </th>
                  <th colSpan={nKebutuhan} className="border-b border-l border-slate-200 bg-emerald-50/60 px-2 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    Kebutuhan
                  </th>
                  <th
                    rowSpan={2}
                    className="border-b border-l border-slate-200 bg-slate-50 px-2 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-500"
                  >
                    Prioritas {tahun}
                  </th>
                </tr>
                <tr>
                  <th className="sticky left-0 z-30 border-b border-slate-200 bg-slate-50 px-2 py-1" style={{ width: COL.unit }} />
                  <th
                    className="sticky z-30 border-b border-slate-200 bg-slate-50 px-2 py-1"
                    style={{ left: L_JABATAN, width: COL.jabatan }}
                  />
                  <th className="border-b border-l border-slate-200 bg-blue-100/60 px-2 py-1" style={{ width: COL.abk }} />
                  {(['CPNS', 'PNS', 'PPPK'] as const).map((h) => (
                    <th
                      key={h}
                      className="border-b border-slate-200 bg-slate-50 px-2 py-1 text-center text-[10px] font-semibold uppercase tracking-wide text-slate-500"
                      style={{ width: COL.bezet }}
                    >
                      {h}
                    </th>
                  ))}
                  {tahunKolom.map((t) => (
                    <th
                      key={`p-${t}`}
                      className="border-b border-l border-slate-200 bg-blue-50/60 px-2 py-1 text-center text-[10px] font-semibold tabular-nums text-slate-600"
                    >
                      {t}
                    </th>
                  ))}
                  {tahunKolom.map((t) => (
                    <th
                      key={`k-${t}`}
                      className="border-b border-l border-slate-200 bg-emerald-50/60 px-2 py-1 text-center text-[10px] font-semibold tabular-nums text-slate-600"
                    >
                      {t}
                    </th>
                  ))}
                  <th className="border-b border-l border-slate-200 bg-slate-50 px-2 py-1" style={{ width: COL.prio }} />
                </tr>
              </thead>

              <tbody>
                {windowedGroups.map((group, groupIndex) => {
                  const { unit, rows, visibleRows: groupVisibleRows } = group;
                  const collapsed = group.collapsed;
                  return [
                    <tr
                      key={`${group.groupKey}__header`}
                      className={cn(
                        'bg-slate-100/70',
                        draggingGroup === group.groupKey && 'opacity-60'
                      )}
                      onDragOver={(e) => {
                        if (canReorder) e.preventDefault();
                      }}
                      onDrop={(e) => {
                        if (!canReorder) return;
                        e.preventDefault();
                        const from = e.dataTransfer.getData('text/plain') || draggingGroup;
                        setDraggingGroup(null);
                        if (from && from !== group.groupKey) moveGroup(from, group.groupKey);
                      }}
                    >
                      <td
                        colSpan={2}
                        className="sticky left-0 z-15 border-b border-slate-200 bg-slate-100 px-3 py-1.5 font-semibold text-slate-700 select-none"
                      >
                        <div className="flex items-center gap-1.5">
                          {canReorder && !hasMoreRows && (
                            <>
                              <span
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.setData('text/plain', group.groupKey);
                                  e.dataTransfer.effectAllowed = 'move';
                                  setDraggingGroup(group.groupKey);
                                }}
                                onDragEnd={() => setDraggingGroup(null)}
                                title="Tarik untuk mengubah urutan grup"
                                className="cursor-grab text-slate-400 hover:text-[#1683d6] active:cursor-grabbing"
                              >
                                <GripVertical className="h-3.5 w-3.5" />
                              </span>
                              <span className="w-5 text-right text-[10px] font-semibold tabular-nums text-slate-400">
                                {groupIndex + 1}
                              </span>
                              <button
                                type="button"
                                title="Naikkan grup"
                                disabled={groupIndex === 0}
                                onClick={() => shiftGroup(group.groupKey, -1)}
                                className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-[#1683d6] disabled:opacity-25"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title="Turunkan grup"
                                disabled={groupIndex === orderedGroups.length - 1}
                                onClick={() => shiftGroup(group.groupKey, 1)}
                                className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-[#1683d6] disabled:opacity-25"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                            </>
                          )}
                          <span
                            className="flex min-w-0 flex-1 cursor-pointer items-center"
                            onClick={() => toggleUnit(unit)}
                          >
                            <span className="mr-2 inline-block text-[10px] text-slate-400">
                              {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            </span>
                            <span className="line-clamp-1">{unit}</span>
                            <span className="ml-2 text-[10px] font-normal text-slate-400">
                              {rows.length} jabatan
                            </span>
                          </span>
                        </div>
                      </td>
                      <td colSpan={totalCols - 2} className="border-b border-slate-200 bg-slate-100/70" />
                    </tr>,
                    ...(!collapsed
                      ? groupVisibleRows.map((row) => (
                          <tr
                            key={row.jabatanSatuanId}
                            className={cn(
                              'border-t border-slate-100 hover:bg-slate-50/60',
                              locked && 'bg-slate-50/40'
                            )}
                          >
                            <RowContent
                              row={row}
                              unitLabel={row.displayUnit}
                              tahunKolom={tahunKolom}
                              editMap={editMap}
                              prioritasMap={prioritasMap}
                              setCell={setCell}
                              setPrioritas={(id, v) =>
                                setPrioritasMap((p) => ({ ...p, [id]: v }))
                              }
                              isPensiunDirty={isPensiunDirty}
                              isKebutuhanDirty={isKebutuhanDirty}
                              isPrioritasDirty={isPrioritasDirty}
                              locked={locked}
                              isAdmin={isAdmin}
                              selected={selectedRows.has(row.jabatanSatuanId)}
                              onToggleSelect={() =>
                                setSelectedRows((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(row.jabatanSatuanId)) next.delete(row.jabatanSatuanId);
                                  else next.add(row.jabatanSatuanId);
                                  return next;
                                })
                              }
                              onEdit={() => setEditingPanel([row])}
                              onDelete={() => setDeleteConfirm(row)}
                              onOpenSlot={(jsId) => setSlotModalJsId(jsId)}
                            />
                          </tr>
                        ))
                      : []),
                    ];
                  })}
              </tbody>
            </table>
            {hasMoreRows && (
              <div className="flex items-center justify-center gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-500">
                <span>
                  Menampilkan {renderedDataRows.toLocaleString('id-ID')} dari {expandedTotalRows.toLocaleString('id-ID')} baris jabatan terbuka
                </span>
                <button
                  type="button"
                  onClick={() => setRenderLimit((l) => l + 400)}
                  className="rounded-full bg-white px-3 py-1 font-medium text-slate-600 shadow-sm ring-1 ring-slate-200 transition-colors hover:bg-slate-100"
                >
                  Muat lebih banyak
                </button>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* Display hint — teks teknis (petunjuk kolom, rumus, sumber bezetting,
          Mapping SIASN) hanya ditampilkan untuk admin. Operator tidak melihatnya. */}
      {detail && (
        <div className="space-y-1">
          {isAdmin && (
            <>
              <p className="text-[11px] text-slate-400">
                {'Kolom CPNS, PNS, PPPK hanya ditampilkan (dari master / sinkron SimPEG). Kolom ABK dapat diedit (auto-save). Kolom Pensiun & Kebutuhan bisa diisi manual; Prioritas per jabatan.'}
              </p>
              {/* Rumus aktif */}
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                <span>
                  Rumus kebutuhan:{' '}
                  <code className="rounded bg-slate-100 px-1 py-0.5 text-[10px]">
                    stok/kumulatif: need(t) = max(0, abk − bezetting_total + Σpensiun), cap abk per sel (v2.3)
                  </code>
                </span>
                <span>
                  Pensiun:{' '}
                  <code className="rounded bg-slate-100 px-1 py-0.5 text-[10px]">
                    BUP per jabatan, cap bezetting
                  </code>
                </span>
                <span className="text-slate-400">
                  Sumber bezetting:{' '}
                  {detail.bezettingSource === 'asn' ? 'SimPEG API' : 'master'}
                  {detail.asnCount > 0 && ` · ${detail.asnCount} terpetakan`}
                  {detail.asnTotal != null && ` / ${detail.asnTotal} total`}
                </span>
              </div>
            </>
          )}
          {/* Banner data belum lengkap */}
          {detail.asnCount === 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              ⚠ Data ASN belum tersedia — bezetting dan pensiun otomatis masih 0. Upload daftar NIP di
              halaman SimPEG untuk mengisi data.
            </div>
          )}
          {/* Banner SIASN coverage — hanya admin */}
          {isAdmin && detail.siasnCoverage && detail.siasnCoverage.matched < detail.siasnCoverage.siasnTotal && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-800">
              ℹ Mapping SIASN: {detail.siasnCoverage.matched}/{detail.siasnCoverage.siasnTotal} referensi
              ter-mapping{detail.siasnCoverage.unmapped > 0 ? ` (${detail.siasnCoverage.unmapped} belum terpetakan — cek halaman SimPEG → Mapping SIASN)` : ''}
              {detail.lastSiasnImportAt && (
                <span className="ml-2 text-blue-600">
                  · import terakhir: {new Date(detail.lastSiasnImportAt).toLocaleString('id-ID')}
                </span>
              )}
            </div>
          )}
        </div>
      )}
      </div>

      {/* v2.3: per-jabatan edit panel (lazy) */}
      {editingPanel && detail && (
        <Suspense fallback={null}>
          <JabatanEditPanel
            tahun={tahun}
            opdId={selectedOpd || detail.rows[0]?.opdId || ''}
            rows={editingPanel}
            tahunKolom={detail.tahunKolom}
            onClose={() => setEditingPanel(null)}
          />
        </Suspense>
      )}
      {/* Konfirmasi hapus jabatan satuan */}
      <Modal
        open={!!deleteConfirm}
        onOpenChange={(o) => !o && setDeleteConfirm(null)}
        title="Hapus jabatan"
        description={
          deleteConfirm
            ? `Hapus ${deleteConfirm.no != null ? `${deleteConfirm.no}. ` : ''}${deleteConfirm.jabatan}? Tindakan ini tidak dapat dibatalkan.`
            : undefined
        }
      >
        {deleteConfirm && (
          <div className="space-y-3">
            {deleteConfirm.asnCount && deleteConfirm.asnCount > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                ⚠ {deleteConfirm.asnCount} ASN yang terpetakan di jabatan ini akan dilepas ke status
                <span className="font-medium"> review</span>.
              </div>
            )}
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
              Jika setelah hapus tidak ada jabatan lain di unit/kelompok
              <span className="font-medium"> {deleteConfirm.unit}</span>, unit tersebut juga akan
              dihapus otomatis.
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setDeleteConfirm(null)}>
                Batal
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleDeleteRow}
                disabled={deleteSlotMut.isPending}
              >
                {deleteSlotMut.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                Hapus
              </Button>
            </div>
          </div>
        )}
      </Modal>
      {/* v3.6: Konfirmasi kirim usulan (role unit) */}
      <Modal
        open={kirimConfirmOpen}
        onOpenChange={(o) => !o && setKirimConfirmOpen(false)}
        title={`Kirim Usulan Tahun ${tahun}`}
        description={detail?.opd.label ? `OPD: ${detail.opd.label}` : undefined}
      >
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            {submissionStatus === 'revisi'
              ? 'Kirim ulang usulan ini ke unit induk untuk diverifikasi kembali.'
              : 'Kirim usulan perencanaan tahun ini ke unit induk untuk diverifikasi.'}{' '}
            Setelah dikirim, data tahun ini tidak dapat diubah sampai dikembalikan (revisi).
          </p>
          {dirtyCount > 0 && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
              ℹ {dirtyCount} perubahan yang belum disimpan akan ikut terkirim.
            </div>
          )}
          {submissionStatus === 'revisi' && detail?.submission?.catatan && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <span className="font-medium">Catatan revisi:</span> {detail.submission.catatan}
            </div>
          )}
          {(kirimMulaiDate || kirimSelesaiDate) && (
            <p className="text-xs text-slate-500">
              Masa kirim: {kirimMulaiDate ? fmtTanggalId(kirimMulaiDate) : '…'} –{' '}
              {kirimSelesaiDate ? fmtTanggalId(kirimSelesaiDate) : '…'}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setKirimConfirmOpen(false)}
              disabled={submitUsulan.isPending}
            >
              Batal
            </Button>
            <Button
              size="sm"
              className="bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={handleKirimUsulan}
              disabled={submitUsulan.isPending}
            >
              {submitUsulan.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              {submitUsulan.isPending ? 'Mengirim…' : kirimLabel}
            </Button>
          </div>
        </div>
      </Modal>
      {/* v2.9: Slot ASN Detail modal (lazy, hanya mount saat dibuka) */}
      {slotModalJsId && (
        <Suspense fallback={null}>
          <SlotAsnModal
            jabatanSatuanId={slotModalJsId}
            onClose={() => setSlotModalJsId(null)}
            onAssignToSlot={(jsId) => {
              setSlotModalJsId(null);
              setMapAsnTargetJsId(jsId);
              setMapAsnModalOpen(true);
            }}
          />
        </Suspense>
      )}

      {/* v2.9: Map ASN modal (lazy, hanya mount saat dibuka) */}
      {mapAsnModalOpen && (
        <Suspense fallback={null}>
          <MapAsnModal
            open={mapAsnModalOpen}
            targetJsId={mapAsnTargetJsId}
            opdId={selectedOpd}
            onClose={() => {
              setMapAsnModalOpen(false);
              setMapAsnTargetJsId(null);
            }}
            onAssigned={() => refetch()}
          />
        </Suspense>
      )}

      {isAdmin && tambahOpen && selectedOpd && (
        <Suspense fallback={null}>
          <TambahJabatanModal
            open={tambahOpen}
            onOpenChange={setTambahOpen}
            tahun={tahun}
            opdId={selectedOpd}
            tahunKolom={detail?.tahunKolom || [tahun, tahun + 1, tahun + 2, tahun + 3, tahun + 4]}
            unitOptions={unitOptions}
            onSuccess={() => refetch()}
          />
        </Suspense>
      )}

      {/* v3.4: Atur urutan grup (lazy, hanya mount saat dibuka) */}
      {orderModalOpen && (
        <Suspense fallback={null}>
          <GroupOrderModal
            open={orderModalOpen}
            opdId={selectedOpd}
            onClose={() => setOrderModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

function RowContent({
  row,
  unitLabel,
  tahunKolom,
  editMap,
  prioritasMap,
  setCell,
  setPrioritas,
  isPensiunDirty,
  isKebutuhanDirty,
  isPrioritasDirty,
  locked,
  isAdmin,
  selected,
  onToggleSelect,
  onEdit,
  onDelete,
  onOpenSlot,
  indentLevel = 0,
}: {
  row: DisplayRow;
  unitLabel: string;
  tahunKolom: number[];
  editMap: Record<string, Record<number, EditableCell>>;
  prioritasMap: Record<string, number | null>;
  setCell: (jsId: string, t: number, field: keyof EditableCell, value: number) => void;
  setPrioritas: (id: string, v: number | null) => void;
  isPensiunDirty: (jsId: string, t: number) => boolean;
  isKebutuhanDirty: (jsId: string, t: number) => boolean;
  isPrioritasDirty: (jsId: string) => boolean;
  locked: boolean;
  isAdmin: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onOpenSlot?: (jsId: string) => void;
  indentLevel?: number;
}) {
  const prio = prioritasMap[row.jabatanSatuanId];
  const rowDirty = isPrioritasDirty(row.jabatanSatuanId);

  return (
    <>
      <td
        className="sticky left-0 z-10 border-r border-slate-100 bg-white px-2 py-1.5 text-[11px] text-slate-400"
        style={{ width: COL.unit, paddingLeft: 8 + indentLevel * 20 }}
      >
        <div className="line-clamp-2">{unitLabel}</div>
      </td>
      <td
        className="sticky z-10 border-r border-slate-100 bg-white px-3 py-1.5 font-medium text-slate-700"
        style={{ left: L_JABATAN, width: COL.jabatan }}
      >
        <div className="flex items-start gap-1.5">
          {isAdmin && onToggleSelect && (
            <input
              type="checkbox"
              checked={!!selected}
              onChange={onToggleSelect}
              className="mt-0.5 h-3 w-3 shrink-0 accent-[#1683d6]"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="line-clamp-2">
              {row.no != null && (
                <span className="mr-1 inline-block min-w-[18px] text-right text-[10px] font-semibold tabular-nums text-slate-400">
                  {row.no}.
                </span>
              )}
              <span>{row.jabatan}</span>
            </div>
            <div className="mt-0.5 flex items-center gap-1">
              <JenisBadge jenis={row.jenis} />
              {row.isAuto && (
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                  Auto
                </span>
              )}
              {row.kelas !== '-' && (
                <span className="text-[10px] text-slate-400">kelas {row.kelas}</span>
              )}
            </div>
          </div>
          {isAdmin && onEdit && !locked && (
            <button
              onClick={onEdit}
              title="Edit jabatan"
              className="shrink-0 rounded p-0.5 text-slate-300 transition-colors hover:bg-primary/10 hover:text-[#1683d6]"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
          {isAdmin && onDelete && !locked && (
            <button
              onClick={onDelete}
              title="Hapus jabatan"
              className="shrink-0 rounded p-0.5 text-slate-300 transition-colors hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </td>

      <td className="border-l border-slate-100 px-1 py-1 text-right" style={{ width: COL.abk }}>
        {isAdmin ? <AbkInput row={row} /> : <span className="text-right font-semibold tabular-nums text-slate-900">{row.abk}</span>}
      </td>

      {([row.cpns, row.pns, row.pppk] as number[]).map((v, i) => (
        <td
          key={`bezet-${i}`}
          className="border-slate-100 px-2 py-1.5 text-center tabular-nums text-slate-500"
          style={{ width: COL.bezet }}
        >
          {onOpenSlot ? (
            <button
              onClick={() => onOpenSlot(row.jabatanSatuanId)}
              title="Klik untuk detail ASN di slot ini"
              className="inline-block cursor-pointer rounded px-1 text-slate-700 hover:bg-primary/10 hover:text-[#1683d6] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/60"
            >
              {v}
            </button>
          ) : (
            <span>{v}</span>
          )}
        </td>
      ))}

      {tahunKolom.map((t) => {
        const e = editMap[row.jabatanSatuanId]?.[t];
        const dirty = isPensiunDirty(row.jabatanSatuanId, t);
        return (
          <td key={`p-${t}`} className="border-l border-slate-100 px-1 py-1 text-center" style={{ width: COL.tahun }}>
            <InputNum
              value={e?.pensiun ?? 0}
              disabled={locked}
              max={row.abk}
              onChange={(v) => setCell(row.jabatanSatuanId, t, 'pensiun', v)}
              dirty={dirty}
            />
          </td>
        );
      })}
      {tahunKolom.map((t) => {
        const e = editMap[row.jabatanSatuanId]?.[t];
        const dirty = isKebutuhanDirty(row.jabatanSatuanId, t);
        return (
          <td key={`k-${t}`} className="border-l border-slate-100 px-1 py-1 text-center" style={{ width: COL.tahun }}>
            <InputNum
              value={e?.kebutuhan ?? 0}
              disabled={locked}
              max={row.abk}
              onChange={(v) => setCell(row.jabatanSatuanId, t, 'kebutuhan', v)}
              dirty={dirty}
            />
          </td>
        );
      })}

      <td className="border-l border-slate-100 px-2 py-1.5 text-center" style={{ width: COL.prio }}>
        <input
          type="number"
          min={0}
          value={prio ?? ''}
          placeholder="—"
          disabled={locked}
          onChange={(e) =>
            setPrioritas(row.jabatanSatuanId, e.target.value === '' ? null : parseInt(e.target.value))
          }
          className={cn(
            'w-14 rounded-md border px-1 py-1 text-center text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/60',
            rowDirty ? 'border-primary bg-primary/5 font-semibold text-[#1683d6]' : 'border-slate-200 bg-white text-slate-800',
            locked && 'bg-slate-100 text-slate-400'
          )}
        />
      </td>
    </>
  );
}

/** ABK input untuk admin dengan auto-save (debounce 600ms). */
function AbkInput({ row }: { row: DisplayRow }) {
  const { mutate: updateAbk, isPending } = useUpdateAbk();
  const [val, setVal] = useState<string>(String(row.abk));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastVal = useRef<string>(String(row.abk));

  useEffect(() => {
    setVal(String(row.abk));
    lastVal.current = String(row.abk);
  }, [row.abk]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setVal(v);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const n = parseInt(v) || 0;
      if (String(n) !== String(row.abk) && n >= 0) {
        updateAbk(
          { jabatanSatuanId: row.jabatanSatuanId, abk: n },
          {
            onSuccess: () => {
              notify.success(`ABK ${row.jabatan} → ${n}`);
            },
            onError: () => {
              notify.error('Gagal menyimpan ABK');
              setVal(String(row.abk));
            },
          }
        );
      }
    }, 600);
  };

  return (
    <div className="flex items-center justify-end gap-1">
      <input
        type="number"
        min={0}
        value={val}
        onChange={handleChange}
        onBlur={() => {
          if (timerRef.current) clearTimeout(timerRef.current);
          const n = parseInt(val) || 0;
          if (String(n) !== String(row.abk) && n >= 0) {
            updateAbk({ jabatanSatuanId: row.jabatanSatuanId, abk: n });
          }
        }}
        className={cn(
          'w-12 rounded-md border px-1 py-1 text-center text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/60',
          val !== String(row.abk) ? 'border-primary bg-primary/5 font-semibold text-[#1683d6]' : 'border-slate-200 bg-white text-slate-800',
          isPending && 'opacity-60'
        )}
      />
    </div>
  );
}

function InputNum({
  value,
  onChange,
  disabled,
  dirty,
  max,
}: {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  dirty?: boolean;
  max?: number;
}) {
  return (
    <input
      type="number"
      min={0}
      max={max}
      value={value}
      onChange={(e) => {
        const raw = parseInt(e.target.value);
        const v = Number.isNaN(raw) ? 0 : raw;
        onChange(Math.max(0, Math.min(v, max ?? Infinity)));
      }}
      disabled={disabled}
      className={cn(
        'w-12 rounded-md border px-1 py-1 text-center text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/60',
        dirty
          ? 'border-primary bg-primary/5 font-semibold text-[#1683d6]'
          : 'border-slate-200 bg-white text-slate-800',
        disabled && 'bg-slate-100 text-slate-400'
      )}
    />
  );
}
