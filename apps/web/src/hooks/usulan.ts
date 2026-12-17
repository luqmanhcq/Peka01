import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import type { PlanningSubmission, PlanningSubmissionDetail } from '../lib/types';

export function useMySubmissions() {
  return useQuery({
    queryKey: ['usulan', 'mine'],
    queryFn: async () => {
      const { data } = await api.get<PlanningSubmission[]>(`/usulan`);
      return data;
    },
  });
}

/** `tahun: 'all'` = semua tahun (Pilih Semua) — parameter tahun tidak dikirim. */
export function useVerificationList(tahun: number | 'all', filters?: { status?: string; opdId?: string }) {
  return useQuery({
    queryKey: ['usulan', 'verify', tahun, filters],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (typeof tahun === 'number') params.set('tahun', String(tahun));
      if (filters?.status) params.set('status', filters.status);
      if (filters?.opdId) params.set('opdId', filters.opdId);
      const qs = params.toString();
      const { data } = await api.get<PlanningSubmission[]>(`/usulan/verifikasi${qs ? `?${qs}` : ''}`);
      return data;
    },
    enabled: !!tahun,
  });
}

export function useSubmissionDetail(id: string) {
  return useQuery({
    queryKey: ['usulan', 'detail', id],
    queryFn: async () => {
      const { data } = await api.get<PlanningSubmissionDetail>(`/usulan/${id}/detail`);
      return data;
    },
    enabled: !!id,
  });
}

export function useSubmitUsulan(tahun: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (items: any[]) => {
      const { data } = await api.post(`/usulan/${tahun}/kirim`, { items });
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['usulan', 'mine'] });
      qc.invalidateQueries({ queryKey: ['planning-detail', tahun] });
    },
  });
}

export function useUpdateSubmissionStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status, catatan }: { id: string; status: 'revisi' | 'verifikasi_dinas'; catatan?: string }) => {
      const { data } = await api.patch(`/usulan/${id}/status`, { status, catatan });
      return data;
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['usulan', 'verify'] });
      qc.invalidateQueries({ queryKey: ['usulan', 'detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['planning', 'detail'] });
    },
  });
}