import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';

export function useProfilDaerah(tahun: number | null) {
  return useQuery({
    queryKey: ['profil-daerah', tahun],
    queryFn: async () => {
      const { data } = await api.get(`/profil/daerah/${tahun}`);
      return data;
    },
    enabled: !!tahun,
  });
}

export function useSaveProfilDaerah() {
  const qc = useQueryClient();
  return async (tahun: number, payload: Record<string, any>) => {
    await api.put(`/profil/daerah/${tahun}`, payload);
    qc.invalidateQueries({ queryKey: ['profil-daerah'] });
  };
}

export function useRekap(tahun: number | null, opdId?: string | null) {
  return useQuery({
    queryKey: ['rekap', tahun, opdId],
    queryFn: async () => {
      const sp = new URLSearchParams();
      if (opdId) sp.set('opd', opdId);
      const { data } = await api.get(`/profil/rekap/${tahun}?${sp.toString()}`);
      return data;
    },
    enabled: !!tahun,
  });
}

/** Unduh laporan. Excel untuk admin; PDF untuk operator. */
export async function downloadLaporan(
  format: 'excel' | 'pdf',
  tahun: number,
  opdId?: string | null,
) {
  const sp = new URLSearchParams();
  if (opdId) sp.set('opd', opdId);
  const { data } = await api.get(`/profil/laporan/${format}/${tahun}?${sp.toString()}`, {
    responseType: 'blob',
  });
  const mime =
    format === 'excel'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'application/pdf';
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download =
    format === 'excel'
      ? `Dokumen Perencanaan Kebutuhan ASN Tahun ${tahun}.xlsx`
      : `Laporan Perencanaan Kebutuhan ASN Tahun ${tahun}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function useDokumen(tahun: number | null, opdId?: string | null) {
  return useQuery({
    queryKey: ['dokumen', tahun, opdId],
    queryFn: async () => {
      const sp = new URLSearchParams();
      if (opdId) sp.set('opd', opdId);
      const { data } = await api.get(`/profil/dokumen/${tahun}?${sp.toString()}`);
      return data;
    },
    enabled: !!tahun,
  });
}
