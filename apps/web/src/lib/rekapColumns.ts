/**
 * v3.6 — Definisi kolom sheet REKAP.
 * Satu sumber untuk tampilan admin (persis mengikuti Excel) dan operator
 * (ringkasan + rincian yang lebih ramah dibaca).
 */

export interface RekapMetric {
  pns_jpt_madya: number;
  pns_jpt_pratama: number;
  pns_admin: number;
  pns_pawas: number;
  guru: number;
  kesehatan: number;
  fungsional: number;
  pelaksana: number;
  pns_jumlah: number;
  pppk_madya: number;
  pppk_pratama: number;
  pppk_guru: number;
  pppk_kesehatan: number;
  pppk_fungsional: number;
  pppk_pelaksana: number;
  pppk_jumlah: number;
  keb_madya: number;
  keb_pratama: number;
  keb_admin: number;
  keb_pengawas: number;
  keb_guru: number;
  keb_kesehatan: number;
  keb_fungsional: number;
  keb_pelaksana: number;
  kebutuhan: number;
  bup: number;
  pns: number;
  cpns: number;
  pppk: number;
  struktural_abk: number;
  abk: number;
}

export interface RekapRow extends RekapMetric {
  no: number;
  unit: string;
  opd?: string;
  opdId?: string;
  tipe_opd?: string | null;
  scope?: string;
}

export interface RekapResponse {
  tahun: number;
  mode: 'template' | 'opd';
  totals: RekapMetric;
  rows: RekapRow[];
}

export interface RekapColumn {
  key: keyof RekapMetric;
  label: string;
  sub?: string;
  hint?: string;
}

export interface RekapGroup {
  key: string;
  label: string;
  columns: RekapColumn[];
}

/** Urutan ini identik dengan kolom D..AB pada sheet REKAP Excel. */
export const REKAP_GROUPS: RekapGroup[] = [
  {
    key: 'pns',
    label: 'JUMLAH PNS KEADAAN PER 31 JANUARI',
    columns: [
      { key: 'pns_jpt_madya', label: 'Madya', sub: 'ES. I', hint: 'Jabatan Pimpinan Tinggi Madya' },
      { key: 'pns_jpt_pratama', label: 'Pratama', sub: 'ES. II', hint: 'Jabatan Pimpinan Tinggi Pratama' },
      { key: 'pns_admin', label: 'Administrator', sub: 'ES. III', hint: 'Jabatan Administrasi' },
      { key: 'pns_pawas', label: 'Pengawas', sub: 'ES. IV', hint: 'Jabatan Pengawas' },
      { key: 'guru', label: 'Guru', hint: 'Tenaga Guru' },
      { key: 'kesehatan', label: 'Kesehatan', hint: 'Tenaga Kesehatan' },
      { key: 'fungsional', label: 'Fungsional', hint: 'Jabatan Fungsional' },
      { key: 'pelaksana', label: 'Pelaksana', hint: 'Jabatan Pelaksana' },
      { key: 'pns_jumlah', label: 'JUMLAH', hint: 'Total PNS (termasuk CPNS)' },
    ],
  },
  {
    key: 'pppk',
    label: 'JUMLAH PPPK KEADAAN PER 31 JANUARI',
    columns: [
      { key: 'pppk_madya', label: 'Madya', sub: 'ES. I', hint: 'PPPK Madya' },
      { key: 'pppk_pratama', label: 'Pratama', sub: 'ES. II', hint: 'PPPK Pratama' },
      { key: 'pppk_guru', label: 'Guru', hint: 'PPPK Guru' },
      { key: 'pppk_kesehatan', label: 'Kesehatan', hint: 'PPPK Kesehatan' },
      { key: 'pppk_fungsional', label: 'Fungsional', hint: 'PPPK Fungsional' },
      { key: 'pppk_pelaksana', label: 'Pelaksana', hint: 'PPPK Pelaksana' },
      { key: 'pppk_jumlah', label: 'JUMLAH', hint: 'Total PPPK' },
    ],
  },
  {
    key: 'keb',
    label: 'JUMLAH KEBUTUHAN ASN BERDASARKAN ANALISIS BEBAN KERJA',
    columns: [
      { key: 'keb_madya', label: 'Madya', sub: 'ES. I', hint: 'KebutuhanMadya' },
      { key: 'keb_pratama', label: 'Pratama', sub: 'ES. II', hint: 'Kebutuhan Pratama' },
      { key: 'keb_admin', label: 'Administrator', sub: 'ES. III', hint: 'Kebutuhan Administrator' },
      { key: 'keb_pengawas', label: 'Pengawas', sub: 'ES. IV', hint: 'Kebutuhan Pengawas' },
      { key: 'keb_guru', label: 'Guru', hint: 'Kebutuhan Guru' },
      { key: 'keb_kesehatan', label: 'Kesehatan', hint: 'Kebutuhan Kesehatan' },
      { key: 'keb_fungsional', label: 'Fungsional', hint: 'Kebutuhan Fungsional' },
      { key: 'keb_pelaksana', label: 'Pelaksana', hint: 'Kebutuhan Pelaksana' },
      { key: 'kebutuhan', label: 'JUMLAH', hint: 'Total Kebutuhan' },
    ],
  },
];

export const BUP_COLUMN: RekapColumn = {
  key: 'bup',
  label: 'BUP TH. 2026',
  hint: 'Batas Usia Pensiun tahun 2026',
};

export const fmt = (v: any) => (Number(v) || 0).toLocaleString('id-ID');
