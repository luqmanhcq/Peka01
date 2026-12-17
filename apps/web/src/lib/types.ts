export type Role = 'admin' | 'operator' | 'upt_kesehatan' | 'operator_pendidikan';

export interface AuthUser {
  id: string;
  username: string;
  nama: string;
  role: Role;
  opdIds?: string[];
  /** v3.5: scope role unit (UPT Kesehatan / Operator Pendidikan). */
  scopeUnitId?: string | null;
  scopeKecamatan?: string | null;
  scopeLabel?: string | null;
}

export interface PlanningOpd {
  id: string;
  kode?: string;
  nama: string;
  is_aggregate?: boolean;
}

/** v3.4: satu grup pengelompokan jabatan pada sebuah OPD. */
export interface PlanningGroupOrder {
  groupKey: string;
  nama: string;
  jumlahJabatan: number;
  /** null = belum pernah diatur admin; memakai urutan asli Excel. */
  urutan: number | null;
  urutanDefault: number;
}

export interface PlanningRow {
  jabatanSatuanId: string;
  opdId: string;
  opdName: string;
  unitId?: string | null;
  unit: string;
  unitLevel?: number;
  parentUnitId?: string | null;
  isInduk?: boolean;
  jabatan: string;
  kelas: string;
  jenis: 'Struktural' | 'Fungsional' | 'Pelaksana' | string;
  abk: number;
  no?: number | null;
  urutGrup?: number;
  /** v3.4: identitas grup & urutan hasil pengaturan admin (drag / naik-turun). */
  groupKey?: string | null;
  groupUrutan?: number | null;
  isAuto?: boolean;
  cpns: number;
  pns: number;
  pppk: number;
  bezettingTotal: number;
  asnCount?: number;
  totalKebutuhan5Tahun?: number;
  kebutuhanAkhir?: number;
  prioritas: number | null;
  cells: {
    pensiun: number;
    kebutuhan: number;
    prioritas: number | null;
    source: string;
    pensiunSource?: string;
    kebutuhanSource?: string;
  }[];
}

export interface SimpegQueueStatus {
  pending: number;
  processing: number;
  done: number;
  failed: number;
  total: number;
  estimatedMinutes: number;
  lastProcessedAt: string | null;
}

/** v2.5: Progress agregat (panel progress bar) */
export interface SimpegProgress {
  total: number;
  done: number;
  failed: number;
  skipped: number;
  pending: number;
  pct: number;
  etaMenit: number;
  lastProcessedAt: string | null;
  // v2.5-B: rate-limit status
  rateLimited: boolean;
  rateLimitResetAt: string | null;
  rateLimitRemainingSec: number;
  rateLimitReason: string | null;
}

/** v2.5-B: Status rate-limit global (429) */
export interface SimpegRateLimitStatus {
  paused: boolean;
  resetAt: number | null;
  resetAtIso: string | null;
  remainingSec: number;
  reason: string | null;
}

/** v2.5: Baris hasil sinkron per NIP */
export interface SimpegResultRow {
  nip: string;
  status: 'done' | 'skipped' | 'failed' | 'pending' | 'processing';
  nama: string | null;
  last_error: string | null;
  last_synced_at: string | null;
  opd_id: string | null;
  unit_id: string | null;
  opd_nama?: string | null;
  unit_nama?: string | null;
}

/** v2.5: Scope enrich Simegilan */
export type SimpegEnrichScope = 'nip' | 'opd' | 'all' | 'unit-unresolved' | 'jab-unit-missing';

export interface PlanningRekap {
  abk: number;
  bezettingTotal: number;
  pensiun: number;
  kebutuhan: number;
}

export interface PlanningYear {
  id: string;
  tahun: number;
  status: string;
  /** v3.6: jadwal edit/kirim per tahun (ISO string; null = tanpa batas). */
  editMulai?: string | null;
  editSelesai?: string | null;
  kirimMulai?: string | null;
  kirimSelesai?: string | null;
  rekap: PlanningRekap;
}

/** v3.6: jendela edit/kirim satu tahun perencanaan. */
export interface PlanningJadwal {
  editMulai: string | null;
  editSelesai: string | null;
  kirimMulai: string | null;
  kirimSelesai: string | null;
}

export interface SiasnCoverage {
  matched: number;
  unmapped: number;
  siasnTotal: number;
}

export interface PlanningDetailResponse {
  tahun: number;
  tahunKolom: number[];
  opd: { id: string | null; label: string };
  status: string;
  rows: PlanningRow[];
  page?: number;
  limit?: number;
  totalRows?: number;
  totalPages?: number;
  locked: boolean;
  bezettingSource: 'asn' | 'fallback';
  asnCount: number;
  asnTotal?: number;
  asnLinked?: number;
  asnUnlinked?: number;
  siasnCoverage?: SiasnCoverage;
  lastSiasnImportAt?: string | null;
  rumus: { pensiun: string; kebutuhan: string };
  /** v3.6: jendela edit/kirim tahun ini (null = tanpa batas). */
  jadwal?: PlanningJadwal;
  /** v3.5: status usulan milik user unit untuk tahun+OPD ini (hanya role unit). */
  submission?: {
    status: SubmissionStatus | string;
    catatan?: string | null;
    readOnly?: boolean;
    scopeType?: 'unit' | 'kecamatan' | null;
    scopeKey?: string | null;
    scopeLabel?: string | null;
  };
}

export interface UserRecord {
  id: string;
  username: string;
  nama: string;
  role: Role;
  aktif: boolean;
  opd: { id: string; nama: string }[];
  /** v3.5: scope role unit. */
  scopeUnitId?: string | null;
  scopeKecamatan?: string | null;
  scopeUnit?: { id: string; nama: string } | null;
}

/** v3.5: status usulan perencanaan unit. */
export type SubmissionStatus = 'draf' | 'dikirim' | 'revisi' | 'verifikasi_dinas';

export interface PlanningSubmission {
  id: string;
  planning_year_id: string;
  /** Tahun perencanaan (dari join planning_year; hanya diisi endpoint daftar milik user). */
  tahun?: number;
  opd_id: string;
  opd_nama?: string | null;
  scope_type: 'unit' | 'kecamatan';
  scope_key: string;
  scope_label: string;
  status: SubmissionStatus;
  catatan: string | null;
  submitted_by?: string | null;
  submitted_at: string | null;
  verified_by?: string | null;
  verified_at: string | null;
  submitter_nama?: string | null;
  submitter_username?: string | null;
  verifier_nama?: string | null;
  unit_nama?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface PlanningSubmissionDetail extends PlanningSubmission {
  tahun: number;
  tahunKolom: number[];
  rows: PlanningRow[];
}

export interface SimpegStatus {
  pending: number;
  processing: number;
  done: number;
  failed: number;
}
