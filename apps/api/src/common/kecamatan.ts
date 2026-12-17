/**
 * Daftar resmi 27 kecamatan Kabupaten Lamongan.
 *
 * Nilai disimpan UPPERCASE di users.scope_kecamatan dan harus sama dengan
 * akhiran "KEC. <nama>" pada nama unit SD (view v_unit_kecamatan).
 * Dipakai bersama oleh form pengguna (scope-options) dan validasi
 * create/update user role operator_pendidikan jenjang SD.
 */
export const KECAMATAN_LAMONGAN = [
  'BABAT',
  'BLULUK',
  'BRONDONG',
  'DEKET',
  'GLAGAH',
  'KALITENGAH',
  'KARANGBINANGUN',
  'KARANGGENENG',
  'KEDUNGPRING',
  'KEMBANGBAHU',
  'LAMONGAN',
  'LAREN',
  'MADURAN',
  'MANTUP',
  'MODO',
  'NGIMBANG',
  'PACIRAN',
  'PUCUK',
  'SAMBENG',
  'SARIREJO',
  'SEKARAN',
  'SOLOKURO',
  'SUGIO',
  'SUKODADI',
  'SUKORAME',
  'TIKUNG',
  'TURI',
] as const;

/** Penampung SD yang namanya tidak punya akhiran kecamatan (legacy). */
export const LAINNYA_KECAMATAN = 'LAINNYA';

/** Normalisasi nilai kecamatan dari input: trim + UPPERCASE, kosong -> null. */
export function normalizeScopeKecamatan(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().toUpperCase();
  return t ? t : null;
}

/** True bila nilai termasuk kecamatan Lamongan resmi atau LAINNYA. */
export function isValidScopeKecamatan(v: unknown): boolean {
  const t = normalizeScopeKecamatan(v);
  if (!t) return false;
  return t === LAINNYA_KECAMATAN || (KECAMATAN_LAMONGAN as readonly string[]).includes(t);
}
