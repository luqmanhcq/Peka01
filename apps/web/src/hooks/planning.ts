import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, useEffect } from 'react';
import api from '../lib/api';
import type { UseQueryResult } from '@tanstack/react-query';
import type { PlanningYear, PlanningOpd, PlanningDetailResponse, UserRecord, SimpegStatus, SimpegQueueStatus, SimpegProgress, SimpegResultRow, SimpegEnrichScope, SimpegRateLimitStatus, PlanningGroupOrder } from '../lib/types';

export function useOpds() {
  return useQuery({
    queryKey: ['opds'],
    queryFn: async (): Promise<PlanningOpd[]> => {
      const { data } = await api.get('/planning/opds');
      return data;
    },
    staleTime: 1000 * 60 * 30,
  });
}

export function usePlanningYears() {
  return useQuery({
    queryKey: ['planning-years'],
    queryFn: async (): Promise<PlanningYear[]> => {
      const { data } = await api.get('/planning/years');
      return data;
    },
  });
}

export function usePlanningDetail(
  tahun: number | null,
  opdId: string | null,
  page = 0,
  limit = 0
) {
  const qs = new URLSearchParams();
  if (opdId) qs.set('opd', opdId);
  if (page > 0 && limit > 0) {
    qs.set('page', String(page));
    qs.set('limit', String(limit));
  }
  return useQuery({
    queryKey: ['planning-detail', tahun, opdId, page, limit],
    queryFn: async (): Promise<PlanningDetailResponse> => {
      const { data } = await api.get(`/planning/${tahun}/detail?${qs.toString()}`);
      return data;
    },
    enabled: !!tahun && !!opdId,
    // v3.0: hindari refetch berulang saat ganti filter/route.
    staleTime: 30000,
    refetchOnWindowFocus: false,
    // v3.3: saat pindah halaman agregat, tampilkan data lama dulu (tanpa flicker).
    placeholderData: (prev: PlanningDetailResponse | undefined) => prev,
  });
}

// Progress tracking for large OPDs
export interface ProgressStatus {
  progress: number;
  stage: string;
  total?: number;
  current?: number;
}

export type UsePlanningDetailWithProgressResult = UseQueryResult<PlanningDetailResponse, Error> & {
  progress: ProgressStatus | null;
  isLargeOpd: boolean;
};

export function usePlanningDetailWithProgress(
  tahun: number | null,
  opdId: string | null,
  page = 0,
  limit = 0
): UsePlanningDetailWithProgressResult {
  const [progress, setProgress] = useState<ProgressStatus | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [isPolling, setIsPolling] = useState(false);
  const [simulatedProgress, setSimulatedProgress] = useState<ProgressStatus | null>(null);

  // Check if OPD is large
  const { data: largeCheck } = useQuery({
    queryKey: ['planning-large-check', tahun, opdId],
    queryFn: async (): Promise<{ isLarge: boolean }> => {
      if (!tahun || !opdId) return { isLarge: false };
      const { data } = await api.get(`/planning/${tahun}/detail/is-large/${opdId}`);
      return data;
    },
    enabled: !!tahun && !!opdId,
    staleTime: 1000 * 60 * 10, // 10 minutes
  });

  const isLargeOpd = largeCheck?.isLarge ?? false;

  // Fetch detail - with progress tracking for large OPDs, without for small ones
  const detailQuery = useQuery({
    queryKey: ['planning-detail-progress', tahun, opdId, page, limit],
    queryFn: async (): Promise<PlanningDetailResponse> => {
      if (!tahun || !opdId) throw new Error('Missing params');
      
      const qs = new URLSearchParams();
      if (opdId) qs.set('opd', opdId);
      if (page > 0 && limit > 0) {
        qs.set('page', String(page));
        qs.set('limit', String(limit));
      }
      
      // For large OPDs, add jobId for progress tracking
      if (isLargeOpd) {
        const newJobId = `planning:${opdId}:${tahun}:${Date.now()}`;
        setJobId(newJobId);
        qs.set('jobId', newJobId);
        setIsPolling(true);
        setProgress({ progress: 0, stage: 'Inisialisasi' });
        
        const { data } = await api.get(`/planning/${tahun}/detail?${qs.toString()}`);
        return data;
      } else {
        // For small OPDs, start simulated progress
        setSimulatedProgress({ progress: 0, stage: 'Memuat data...' });
        // Animate progress: 0 -> 30 -> 60 -> 90 -> 100
        const stages = [
          { progress: 10, stage: 'Memuat struktur organisasi...' },
          { progress: 30, stage: 'Memuat data jabatan...' },
          { progress: 50, stage: 'Menghitung bezetting...' },
          { progress: 70, stage: 'Menghitung pensiun & kebutuhan...' },
          { progress: 90, stage: 'Menyusun tampilan...' },
          { progress: 100, stage: 'Selesai' },
        ];
        let stageIndex = 0;
        const simulateInterval = setInterval(() => {
          if (stageIndex < stages.length) {
            setSimulatedProgress(stages[stageIndex]);
            stageIndex++;
          } else {
            clearInterval(simulateInterval);
          }
        }, 200); // Fast simulation for small OPDs
        
        // Cleanup on unmount or when query completes
        return new Promise((resolve, reject) => {
          api.get(`/planning/${tahun}/detail?${qs.toString()}`)
            .then(({ data }) => {
              clearInterval(simulateInterval);
              setSimulatedProgress({ progress: 100, stage: 'Selesai' });
              resolve(data);
            })
            .catch((err) => {
              clearInterval(simulateInterval);
              setSimulatedProgress(null);
              reject(err);
            });
        }) as Promise<PlanningDetailResponse>;
      }
    },
    enabled: !!tahun && !!opdId,
    staleTime: 30000,
    refetchOnWindowFocus: false,
    placeholderData: (prev: PlanningDetailResponse | undefined) => prev,
  });

  // Poll progress for large OPDs
  useEffect(() => {
    if (!isLargeOpd || !jobId || !isPolling) return;
    
    let mounted = true;
    const pollInterval = 500; // ms

    const poll = async () => {
      try {
        const { data } = await api.get(`/planning/${tahun}/detail/progress/${jobId}`);
        if (mounted && data) {
          setProgress({
            progress: data.progress ?? 0,
            stage: data.stage || 'unknown',
            total: data.total,
            current: data.current,
          });
          
          if (data.progress >= 100 || data.stage === 'complete') {
            setIsPolling(false);
            // Wait a bit then refetch detail to get fresh data
            setTimeout(() => {
              detailQuery.refetch();
            }, 300);
          }
        }
      } catch (e) {
        // Ignore polling errors
      }
    };

    const interval = setInterval(poll, pollInterval);
    poll(); // Initial poll
    
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [isLargeOpd, jobId, isPolling, tahun, detailQuery]);

  // Determine which progress to use
  const activeProgress = isLargeOpd ? progress : simulatedProgress;

  // Return combined state with consistent type
  return {
    ...detailQuery,
    data: detailQuery.data,
    isLoading: detailQuery.isLoading || isPolling,
    progress: activeProgress,
    isLargeOpd,
  } as UsePlanningDetailWithProgressResult;
}

// ------------------------------------------------------------------
// v3.4: Urutan pengelompokan jabatan (admin — drag / naik-turun)
// ------------------------------------------------------------------

export function useGroupOrder(opdId: string | null) {
  return useQuery({
    queryKey: ['group-order', opdId],
    queryFn: async (): Promise<PlanningGroupOrder[]> => {
      const { data } = await api.get(`/planning/group-order?opd=${opdId}`);
      return data;
    },
    enabled: !!opdId,
    staleTime: 30000,
  });
}

/** Simpan urutan grup baru. Mengembalikan array groupKey terurut. */
export function useSaveGroupOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ opdId, orderedGroupKeys }: { opdId: string; orderedGroupKeys: string[] }) => {
      const { data } = await api.patch('/planning/group-order', { opdId, orderedGroupKeys });
      return data;
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['planning-detail'] });
      qc.invalidateQueries({ queryKey: ['group-order', vars.opdId] });
      qc.invalidateQueries({ queryKey: ['planning-years'] });
    },
  });
}

/** Kembalikan urutan grup ke nilai asli Excel. */
export function useResetGroupOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (opdId: string) => {
      const { data } = await api.post('/planning/group-order/reset', { opdId });
      return data;
    },
    onSuccess: (_data, opdId) => {
      qc.invalidateQueries({ queryKey: ['planning-detail'] });
      qc.invalidateQueries({ queryKey: ['group-order', opdId] });
      qc.invalidateQueries({ queryKey: ['planning-years'] });
    },
  });
}

interface SaveItem {
  jabatanSatuanId: string;
  tahunTarget?: number;
  pensiun?: number;
  kebutuhan?: number;
  prioritas?: number | null;
}

export function useSaveCells() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ tahun, opdId, items }: { tahun: number; opdId: string; items: SaveItem[] }) => {
      const { data } = await api.patch(`/planning/${tahun}/cells`, { opdId, items });
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['planning-detail'] });
      qc.invalidateQueries({ queryKey: ['planning-years'] });
    },
  });
}

/** Edit ABK (admin-only, auto-save). ABK adalah master per jabatan_satuan. */
export function useUpdateAbk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ jabatanSatuanId, abk }: { jabatanSatuanId: string; abk: number }) => {
      const { data } = await api.patch('/planning/abk', { jabatanSatuanId, abk });
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['planning-detail'] });
      qc.invalidateQueries({ queryKey: ['planning-years'] });
    },
  });
}

export function useLockOpd() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tahun, opdId }: { tahun: number; opdId: string }) =>
      api.post(`/planning/${tahun}/lock`, { opdId }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planning-detail'] }),
  });
}

export function useUnlockOpd() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tahun, opdId }: { tahun: number; opdId: string }) =>
      api.post(`/planning/${tahun}/unlock`, { opdId }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planning-detail'] }),
  });
}

/** Submit usulan ke unit induk (role unit: upt_kesehatan, operator_pendidikan) */
export function useSubmitPlanning() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ tahun, opdId, items }: { tahun: number; opdId: string; items: SaveItem[] }) => {
      const { data } = await api.post(`/usulan/${tahun}/kirim`, { items });
      return { data, tahun, opdId };
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['planning-detail', vars.tahun, vars.opdId] });
      qc.invalidateQueries({ queryKey: ['usulan'] });
    },
  });
}

export function useFinalize() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tahun: number) => api.post(`/planning/${tahun}/finalize`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planning-years'] }),
  });
}

export function useCreateYear() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tahun: number) => api.post('/planning/years', { tahun }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planning-years'] }),
  });
}

/** v3.6: atur jadwal edit/kirim per tahun perencanaan (admin). Nilai kosong/null = tanpa batas. */
export function useUpdateJadwal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      tahun,
      jadwal,
    }: {
      tahun: number;
      jadwal: { editMulai: string | null; editSelesai: string | null; kirimMulai: string | null; kirimSelesai: string | null };
    }) => api.patch(`/planning/${tahun}/jadwal`, jadwal).then((r) => r.data),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['planning-years'] });
      qc.invalidateQueries({ queryKey: ['planning-detail', vars.tahun] });
    },
  });
}

/** Scope options untuk admin create user (uptUnits, kecamatanList, smpUnits) */
export function useScopeOptions() {
  return useQuery({
    queryKey: ['scope-options'],
    queryFn: async () => {
      const { data } = await api.get('/users/scope-options');
      return data as { uptUnits: any[]; kecamatanList: string[]; smpUnits: any[] };
    },
    staleTime: 1000 * 60 * 10,
  });
}

export function useUsers() {
  return useQuery({
    queryKey: ['users'],
    queryFn: async (): Promise<UserRecord[]> => {
      const { data } = await api.get('/users');
      return data;
    },
  });
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: any) => api.post('/users', dto).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, dto }: { id: string; dto: any }) =>
      api.patch(`/users/${id}`, dto).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

export function useResetPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, newPassword }: { id: string; newPassword: string }) =>
      api.post(`/users/${id}/reset-password`, { newPassword }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

export function useSimpegStatus() {
  return useQuery({
    queryKey: ['simpeg-status'],
    queryFn: async (): Promise<SimpegStatus> => {
      const { data } = await api.get('/simpeg/status');
      return data;
    },
    refetchInterval: 10000,
  });
}

export function useUploadNips() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (nips: string[]) => api.post('/simpeg/upload', { nips }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['simpeg-status'] }),
  });
}

export function useSyncNip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (nip: string) => api.post(`/simpeg/sync/${nip}`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['simpeg-status'] }),
  });
}

/** v2.3: Bulk edit ABK per jabatan_satuan (admin-only). */
export function useSaveAbkBulk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: { jabatanSatuanId: string; abk: number }[]) =>
      api.patch('/planning/abk/bulk', { items }).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['planning-detail'] });
      qc.invalidateQueries({ queryKey: ['planning-years'] });
    },
  });
}

/** v2.3: Coverage SIASN global. */
export function useSiasnCoverage() {
  return useQuery({
    queryKey: ['siasn-coverage'],
    queryFn: async () => {
      const { data } = await api.get('/simpeg/coverage');
      return data;
    },
    staleTime: 1000 * 60 * 10,
  });
}

/** v2.3: Mapping SIASN manual (jabatan_id <-> siasn_id). */
export function useJabatanMapping() {
  const qc = useQueryClient();
  return {
    // Create mapping manual
    create: useMutation({
      mutationFn: (body: { jabatan_id: string; siasn_id: string }) =>
        api.post('/simpeg/jabatan-map', body).then((r) => r.data),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['siasn-coverage'] }),
    }),
    // Update confidence / metode
    update: useMutation({
      mutationFn: ({ id, ...body }: { id: string; confidence?: number; metode?: string }) =>
        api.patch(`/simpeg/jabatan-map/${id}`, body).then((r) => r.data),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['siasn-coverage'] }),
    }),
    // Delete
    remove: useMutation({
      mutationFn: (id: string) => api.delete(`/simpeg/jabatan-map/${id}`).then((r) => r.data),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['siasn-coverage'] }),
    }),
    // Auto re-map
    reAutoMap: useMutation({
      mutationFn: () => api.post('/simpeg/auto-map').then((r) => r.data),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['siasn-coverage'] }),
    }),
    // Import SIASN referensi dari JSON
    importRef: useMutation({
      mutationFn: () => api.post('/simpeg/import-ref').then((r) => r.data),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['siasn-coverage'] }),
    }),
  };
}

/** v2.4: Status queue Simegilan (admin-only) */
export function useSimpegQueue() {
  return useQuery({
    queryKey: ['simpeg-queue'],
    queryFn: async (): Promise<SimpegQueueStatus> => {
      const { data } = await api.get('/simpeg/queue');
      return data;
    },
    refetchInterval: 30000,
  });
}

/** v2.4: Enrich Simegilan (3 scope: nip/opd/all) */
export function useSimpegEnrich() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { scope: SimpegEnrichScope; nips?: string[]; opdId?: string }) =>
      api.post('/simpeg/enrich', body).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['simpeg-queue'] });
      qc.invalidateQueries({ queryKey: ['simpeg-status'] });
      qc.invalidateQueries({ queryKey: ['simpeg-progress'] });
    },
  });
}

// ------------------------------------------------------------------
// v2.5: Progress + Result per NIP
// ------------------------------------------------------------------

/** v2.5: Progress agregat sinkronisasi (untuk progress bar UI) */
export function useSimpegProgress() {
  return useQuery({
    queryKey: ['simpeg-progress'],
    queryFn: async (): Promise<SimpegProgress> => {
      const { data } = await api.get('/simpeg/progress');
      return data;
    },
    refetchInterval: 30000, // auto-refresh tiap 30 detik
  });
}

/** v2.5: Hasil sinkron per NIP (panel "Hasil Sinkron per NIP") */
export function useSimpegResult(params: {
  status?: string;
  q?: string;
  opdId?: string;
  limit?: number;
  offset?: number;
}) {
  return useQuery({
    queryKey: ['simpeg-result', params],
    queryFn: async (): Promise<{ rows: SimpegResultRow[]; counts: Record<string, number>; limit: number; offset: number }> => {
      const sp = new URLSearchParams();
      if (params.status) sp.set('status', params.status);
      if (params.q) sp.set('q', params.q);
      if (params.opdId) sp.set('opdId', params.opdId);
      if (params.limit) sp.set('limit', String(params.limit));
      if (params.offset) sp.set('offset', String(params.offset));
      const { data } = await api.get(`/simpeg/result?${sp.toString()}`);
      return data;
    },
    // Auto-refresh tiap 30 detik HANYA bila ada pending
    refetchInterval: (query) => {
      const d = query.state.data as any;
      if (d?.counts?.pending && d.counts.pending > 0) return 30000;
      return false;
    },
    staleTime: 10000,
  });
}

/** v2.5: Jumlah ASN per scope yang butuh enrich (badge di UI) */
export function useSimpegEnrichCounts() {
  return useQuery({
    queryKey: ['simpeg-enrich-counts'],
    queryFn: async (): Promise<{ unitUnresolved: number; jabUnitMissing: number }> => {
      const { data } = await api.get('/simpeg/enrich-counts');
      return data;
    },
    staleTime: 60000,
  });
}

/** v2.5-B: Status rate-limit global (untuk peringatan "worker dipause") */
export function useSimpegRateLimit() {
  return useQuery({
    queryKey: ['simpeg-rate-limit'],
    queryFn: async (): Promise<SimpegRateLimitStatus> => {
      const { data } = await api.get('/simpeg/rate-limit');
      return data;
    },
    // Poll cepat saat dipause agar counter turun, stale lama saat normal
    refetchInterval: (query) => {
      const d = query.state.data as SimpegRateLimitStatus | undefined;
      if (d?.paused) return 10000;
      return 60000;
    },
  });
}

// ------------------------------------------------------------------
// v2.5-C: Cross-mapping ID Simeg ↔ Peka (panel "Mapping Simeg↔Peka")
// ------------------------------------------------------------------

export interface SimegMapCoverage {
  jsTotal: number;
  mappedJab: number;
  pctJabatan: number;
  unorTotal: number;
  mappedUnorCount: number;
  pctUnor: number;
  byKind: Record<string, number>;
}

export interface SimegMapRow {
  id: string;
  kind: 'jabatan' | 'unor' | 'unorinduk' | 'parent-unit';
  simeg_id: string;
  sipeka_id: string;
  nama: string | null;
  sumber: string;
  review: boolean;
  sipeka_nama: string | null;
  simeg_nama_ref?: string | null;
}

/** v2.5-C: Coverage cross-mapping */
export function useSimegMapCoverage() {
  return useQuery({
    queryKey: ['simeg-map-coverage'],
    queryFn: async (): Promise<SimegMapCoverage> => {
      const { data } = await api.get('/simpeg/map/coverage');
      return data;
    },
    staleTime: 60000,
  });
}

/** v2.5-C: List mapping (filter per kind / review) */
export function useSimegMapList(params: {
  kind?: string;
  review?: boolean;
  limit?: number;
  offset?: number;
}) {
  return useQuery({
    queryKey: ['simeg-map-list', params],
    queryFn: async (): Promise<SimegMapRow[]> => {
      const sp = new URLSearchParams();
      if (params.kind) sp.set('kind', params.kind);
      if (params.review !== undefined) sp.set('review', String(params.review));
      if (params.limit) sp.set('limit', String(params.limit));
      if (params.offset) sp.set('offset', String(params.offset));
      const { data } = await api.get(`/simpeg/map?${sp.toString()}`);
      return data;
    },
    enabled: true,
  });
}

/** v2.5-C: Mutations untuk CRUD mapping */
export function useSimegMapMutations() {
  const qc = useQueryClient();
  return {
    build: useMutation({
      mutationFn: () => api.post('/simpeg/map/build').then((r) => r.data),
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: ['simeg-map-coverage'] });
        qc.invalidateQueries({ queryKey: ['simeg-map-list'] });
      },
    }),
    create: useMutation({
      mutationFn: (body: { kind: string; simeg_id: string; sipeka_id: string; nama?: string }) =>
        api.post('/simpeg/map', body).then((r) => r.data),
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: ['simeg-map-coverage'] });
        qc.invalidateQueries({ queryKey: ['simeg-map-list'] });
      },
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: { id: string; sipeka_id?: string; nama?: string; review?: boolean }) =>
        api.patch(`/simpeg/map/${id}`, body).then((r) => r.data),
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: ['simeg-map-coverage'] });
        qc.invalidateQueries({ queryKey: ['simeg-map-list'] });
      },
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.delete(`/simpeg/map/${id}`).then((r) => r.data),
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: ['simeg-map-coverage'] });
        qc.invalidateQueries({ queryKey: ['simeg-map-list'] });
      },
    }),
  };
}

// ------------------------------------------------------------------
// v2.9: Slot ASN Detail + Manual Mapping
// ------------------------------------------------------------------

export interface SlotAsnRow {
  nip: string;
  nama: string;
  jenis: string;
  jabatan_nama?: string | null;
  unor_nama?: string | null;
  mapping_status?: string;
  match_source?: string | null;
  updated_at?: string;
}

export interface SlotAsnResponse {
  slot: {
    id: string;
    opd_id: string;
    no: number | null;
    abk: number;
    jabatan: string;
    jenis: string;
    kelas: string;
    unit: string;
    bezetting_total: number;
    pns: number;
    cpns: number;
    pppk: number;
    is_auto: boolean;
  };
  asn: SlotAsnRow[];
  total_asn: number;
}

/** v2.9: Detail ASN per slot (modal klik bezetting) */
export function useSlotAsn(jabatanSatuanId: string | null) {
  return useQuery({
    queryKey: ['slot-asn', jabatanSatuanId],
    queryFn: async (): Promise<SlotAsnResponse | null> => {
      const { data } = await api.get(`/planning/2026/slot/${jabatanSatuanId}/asn`);
      return data;
    },
    enabled: !!jabatanSatuanId,
    staleTime: 30000,
  });
}

/** v2.9: Assign ASN ke slot (admin-only, dengan validasi over-ABK + audit log) */
export function useAssignAsn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { nip: string; jabatanSatuanId: string; confirmOverAbk?: boolean }) => {
      const { data } = await api.patch(
        `/planning/mapping/manual/${args.nip}/${args.jabatanSatuanId}`,
        { confirmOverAbk: args.confirmOverAbk === true }
      );
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['slot-asn'] });
      qc.invalidateQueries({ queryKey: ['planning-detail'] });
      qc.invalidateQueries({ queryKey: ['mapping-manual'] });
      qc.invalidateQueries({ queryKey: ['mapping-summary'] });
    },
  });
}

/** Tambah jabatan satuan lengkap dengan 5 tahun data (admin-only). */
export function useCreateJabatanSatuan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: {
      tahun: number;
      opdId: string;
      unitId: string;
      jabatanId: string;
      abk: number;
      pensiun: number[];
      kebutuhan: number[];
      prioritas: number | null;
    }) => {
      const { tahun, ...body } = args;
      const { data } = await api.post(`/planning/${tahun}/slot`, body);
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['planning-detail'] });
      qc.invalidateQueries({ queryKey: ['planning-years'] });
      qc.invalidateQueries({ queryKey: ['mapping-manual'] });
      qc.invalidateQueries({ queryKey: ['mapping-summary'] });
    },
  });
}

/** Hapus jabatan satuan (admin-only). ASN terkait otomatis dilepas menjadi review; unit kosong ikut dihapus. */
export function useDeleteJabatanSatuan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jabatanSatuanId: string) =>
      api.delete(`/planning/slot/${jabatanSatuanId}`).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['planning-detail'] });
      qc.invalidateQueries({ queryKey: ['planning-years'] });
      qc.invalidateQueries({ queryKey: ['mapping-manual'] });
      qc.invalidateQueries({ queryKey: ['mapping-summary'] });
      qc.invalidateQueries({ queryKey: ['slot-asn'] });
    },
  });
}

/** v2.9: Unassign ASN dari slot (admin-only) */
export function useUnassignAsn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (nip: string) => {
      const { data } = await api.post('/planning/mapping/unassign', { nip });
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['slot-asn'] });
      qc.invalidateQueries({ queryKey: ['planning-detail'] });
      qc.invalidateQueries({ queryKey: ['mapping-manual'] });
      qc.invalidateQueries({ queryKey: ['mapping-summary'] });
    },
  });
}

/** v2.9: Ringkasan mapping (KPI page) */
export function useMappingSummary() {
  return useQuery({
    queryKey: ['mapping-summary'],
    queryFn: async () => {
      const { data } = await api.get('/planning/mapping/summary');
      return data;
    },
    refetchInterval: 60000,
  });
}

/** v2.9: Kandidat slot untuk ASN tertentu */
export function useMappingCandidates(nip: string | null) {
  return useQuery({
    queryKey: ['mapping-candidates', nip],
    queryFn: async () => {
      const { data } = await api.get(`/planning/mapping/candidates/${nip}?limit=10`);
      return data;
    },
    enabled: !!nip,
    staleTime: 60000,
  });
}

/** v2.9: Antrean mapping manual (ASN belum/review/exception) */
export function useMappingManual(opdId: string | null, includeAuto = false) {
  return useQuery({
    queryKey: ['mapping-manual', opdId, includeAuto],
    queryFn: async () => {
      const sp = new URLSearchParams();
      if (opdId) sp.set('opd', opdId);
      if (includeAuto) sp.set('includeAuto', 'true');
      const { data } = await api.get(`/planning/mapping/manual?${sp.toString()}`);
      return data;
    },
    enabled: !!opdId,
    staleTime: 30000,
  });
}

/** v2.9: ASN terpetakan per OPD (tab "Terpetakan" di MappingManualPage) */
export function useMappingLinked(opdId: string | null) {
  return useQuery({
    queryKey: ['mapping-linked', opdId],
    queryFn: async () => {
      const sp = new URLSearchParams();
      if (opdId) sp.set('opd', opdId);
      const { data } = await api.get(`/planning/mapping/linked?${sp.toString()}`);
      return data;
    },
    enabled: !!opdId,
    staleTime: 30000,
  });
}

