/**
 * Modul BUP (Batas Usia Pensiun) terpusat
 * Dipakai oleh planning.service.ts dan simpeg.service.ts
 */

/** Whitelist jabatan nakes (BUP 60). Case-insensitive, pakai includes(). */
const NAKES_WHITELIST: readonly string[] = [
  'DOKTER GIGI',
  'DOKTER',
  'BIDAN',
  'PERAWAT',
  'APOTEKER',
  'NUTRISIONIS',
  'RADIOGRAFER',
  'FISIOTERAPIS',
  'TERAPIS',
  'ANALIS KESEHATAN',
  'EPIDEMIOLOG',
  'SANITARIAN',
  'MEDIK VETERINER',
  'PARAMEDIK',
  'ADMINISTRATOR KESEHATAN',
  'PENYULUH',
  'PENGELOLA',
];

export type JenisJabatan = 'Struktural' | 'Fungsional' | 'Pelaksana' | string;

/**
 * Hitung BUP (usia pensiun) berdasarkan jenis, kelas, dan nama jabatan.
 *
 * Aturan:
 * - Pelaksana            → 58
 * - Struktural kelas ≥14 → 60
 * - Struktural kelas <14 → 58
 * - Fungsional (nama mengandung GURU, nakes, atau MADYA) → 60
 * - Fungsional lainnya   → 58
 */
export function bupUmur(jenis: JenisJabatan, kelas: string | null | undefined, namaJabatan: string): number {
  const nama = (namaJabatan || '').toUpperCase();

  if (jenis === 'Pelaksana') return 58;

  if (jenis === 'Struktural') {
    const k = kelas ? parseInt(kelas, 10) : NaN;
    return Number.isFinite(k) && k >= 14 ? 60 : 58;
  }

  if (jenis === 'Fungsional') {
    if (/GURU/i.test(nama)) return 60;
    if (/MADYA/i.test(nama)) return 60;
    for (const w of NAKES_WHITELIST) {
      if (nama.includes(w)) return 60;
    }
    return 58;
  }

  return 58;
}

/** Tahun pensiun = tahun lahir + BUP. null jika tidak ada tgl lahir. */
export function tahunPensiun(tglLahir: string | Date | null, bup: number): number | null {
  if (!tglLahir) return null;
  const birthYear =
    typeof tglLahir === 'string'
      ? parseInt(tglLahir.substring(0, 4), 10)
      : new Date(tglLahir).getFullYear();
  if (Number.isNaN(birthYear)) return null;
  return birthYear + bup;
}
