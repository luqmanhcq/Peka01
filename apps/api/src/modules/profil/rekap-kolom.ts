/** Mirror dari apps/web/src/lib/rekapColumns.ts — urutan kolom sheet REKAP. */
export interface RekapKolom {
  key: string;
  label: string;
  sub?: string;
}

export interface RekapGrup {
  key: string;
  label: string;
  columns: RekapKolom[];
}

export const REKAP_GRUP: RekapGrup[] = [
  {
    key: 'pns',
    label: 'JUMLAH PNS KEADAAN PER 31 JANUARI',
    columns: [
      { key: 'pns_jpt_madya', label: 'Madya', sub: 'ES. I' },
      { key: 'pns_jpt_pratama', label: 'Pratama', sub: 'ES. II' },
      { key: 'pns_admin', label: 'Administrator', sub: 'ES. III' },
      { key: 'pns_pawas', label: 'Pengawas', sub: 'ES. IV' },
      { key: 'guru', label: 'Guru' },
      { key: 'kesehatan', label: 'Kesehatan' },
      { key: 'fungsional', label: 'Fungsional' },
      { key: 'pelaksana', label: 'Pelaksana' },
      { key: 'pns_jumlah', label: 'JUMLAH' },
    ],
  },
  {
    key: 'pppk',
    label: 'JUMLAH PPPK KEADAAN PER 31 JANUARI',
    columns: [
      { key: 'pppk_madya', label: 'Madya', sub: 'ES. I' },
      { key: 'pppk_pratama', label: 'Pratama', sub: 'ES. II' },
      { key: 'pppk_guru', label: 'Guru' },
      { key: 'pppk_kesehatan', label: 'Kesehatan' },
      { key: 'pppk_fungsional', label: 'Fungsional' },
      { key: 'pppk_pelaksana', label: 'Pelaksana' },
      { key: 'pppk_jumlah', label: 'JUMLAH' },
    ],
  },
  {
    key: 'keb',
    label: 'JUMLAH KEBUTUHAN ASN BERDASARKAN ANALISIS BEBAN KERJA',
    columns: [
      { key: 'keb_madya', label: 'Madya', sub: 'ES. I' },
      { key: 'keb_pratama', label: 'Pratama', sub: 'ES. II' },
      { key: 'keb_admin', label: 'Administrator', sub: 'ES. III' },
      { key: 'keb_pengawas', label: 'Pengawas', sub: 'ES. IV' },
      { key: 'keb_guru', label: 'Guru' },
      { key: 'keb_kesehatan', label: 'Kesehatan' },
      { key: 'keb_fungsional', label: 'Fungsional' },
      { key: 'keb_pelaksana', label: 'Pelaksana' },
      { key: 'kebutuhan', label: 'JUMLAH' },
    ],
  },
];

export const REKAP_BUP_LABEL = 'BUP TH. 2026';
export const REKAP_KOLOM = REKAP_GRUP.flatMap((g) => g.columns);
