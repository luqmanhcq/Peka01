/**
 * Aturan urutan & pengelompokan baris laporan PERNCANAAN.
 *
 * Dipakai bersama oleh:
 *  - PlanningService.getDetail()  -> tampilan menu Perencanaan
 *  - PlanningService.getReportRows() -> sheet PERNCANAAN pada Excel/PDF
 *
 * Tujuannya: urutan grup, nomor grup, dan isi grup di Excel identik dengan
 * yang dilihat user di menu Perencanaan.
 */

/**
 * Klausa ORDER BY antar-grup.
 * Grup SD dikelompokkan per kecamatan (akhiran "KEC. <nama>" pada nama unit kanonik):
 * blok SD setelah blok non-SD, lalu kecamatan A-Z, lalu nama sekolah A-Z.
 * Ketiga kunci SD ini khusus grup SD dan mendahului override urutan manual,
 * sehingga SD satu kecamatan selalu berurutan berdempetan, tidak pencar.
 * Grup non-SD tetap memakai urutan lama (override manual -> urutan Excel).
 * Hanya urutan baca yang berubah; nama & data grup tidak diubah sama sekali.
 */
export const PLANNING_GROUP_ORDER_SQL = `CASE WHEN COALESCE(gu.nama, js.grup_unor_nama, '') ~* '^[[:space:]]*SD[[:space:]]' THEN 1 ELSE 0 END ASC,
                                 CASE WHEN COALESCE(gu.nama, js.grup_unor_nama, '') ~* '^[[:space:]]*SD[[:space:]]' AND COALESCE(gu.nama, js.grup_unor_nama, '') ILIKE '%KEC.%'
                                      THEN upper(btrim(substr(COALESCE(gu.nama, js.grup_unor_nama, ''), strpos(upper(COALESCE(gu.nama, js.grup_unor_nama, '')), 'KEC.') + 4)))
                                      ELSE '' END ASC,
                                 CASE WHEN COALESCE(gu.nama, js.grup_unor_nama, '') ~* '^[[:space:]]*SD[[:space:]]' THEN COALESCE(gu.nama, js.grup_unor_nama, '') ELSE '' END ASC,
                                 CASE WHEN go.urutan IS NOT NULL THEN 0 ELSE 1 END ASC,
                                 go.urutan ASC NULLS LAST,
                                 CASE WHEN gu.nama = o.nama THEN 0 ELSE 1 END ASC,
                                 COALESCE(gu.level, 0) ASC,
                                 COALESCE(js.urut_grup, 999999),
                                 js.no NULLS LAST,
                                 j.nama`;

const normal = (v: any) => String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

/**
 * Gabungkan slot yang secara visual ganda dalam satu grup menjadi satu baris.
 * Database TIDAK diubah — dedupe hanya terjadi di object laporan.
 *
 * Kunci: OPD + grup + unit + nama jabatan (normal).
 * Nilai numerik dijumlah agar total ABK/bezetting/pensiun/kebutuhan tetap benar
 * (mis. 8 slot "Penata Perizinan Ahli Pertama" di DPMPTSP -> 1 baris ABK 10).
 */
export function aggregateReportRows(rows: any[]): any[] {
  const map = new Map<string, any>();

  for (const r of rows) {
    const key = [r.opdId, r.groupKey || r.unit, r.unitId || '', normal(r.jabatan)].join('|');
    const found = map.get(key);
    if (!found) {
      map.set(key, {
        ...r,
        pensiun: [...(r.pensiun || [])],
        kebutuhan: [...(r.kebutuhan || [])],
      });
      continue;
    }

    found.abk = Number(found.abk || 0) + Number(r.abk || 0);
    found.pns = Number(found.pns || 0) + Number(r.pns || 0);
    found.cpns = Number(found.cpns || 0) + Number(r.cpns || 0);
    found.pppk = Number(found.pppk || 0) + Number(r.pppk || 0);
    found.bezettingTotal = Number(found.bezettingTotal || 0) + Number(r.bezettingTotal || 0);

    for (let i = 0; i < 5; i++) {
      found.pensiun[i] = Number(found.pensiun[i] || 0) + Number(r.pensiun?.[i] || 0);
      found.kebutuhan[i] = Number(found.kebutuhan[i] || 0) + Number(r.kebutuhan?.[i] || 0);
    }

    // Simpan metadata baris "utama" (bukan auto, punya No, id terkecil).
    const better =
      (!!r.no && !found.no) ||
      (!r.isAuto && !!found.isAuto) ||
      (!r.no && !found.no && String(r.jabatanSatuanId || '') < String(found.jabatanSatuanId || ''));
    if (better) {
      found.jabatanSatuanId = r.jabatanSatuanId;
      found.isAuto = r.isAuto;
      found.no = r.no;
      found.urutGrup = r.urutGrup;
    }
  }

  return [...map.values()];
}

/**
 * Kelompokkan baris seperti UI menu Perencanaan (Map berdasarkan groupKey):
 * satu grup = satu blok, posisi mengikuti kemunculan pertama, nomor 1..n.
 */
export function groupReportRows(rows: any[]): any[] {
  const map = new Map<string, any>();
  for (const r of rows) {
    const key = `${r.opdId}|${r.groupKey || r.unit}`;
    let g = map.get(key);
    if (!g) {
      g = {
        no: map.size + 1,
        groupKey: r.groupKey || r.unit,
        unit: r.unit,
        opdId: r.opdId,
        opdName: r.opdName,
        isOpd: r.isOpd === true,
        rows: [],
      };
      map.set(key, g);
    }
    g.rows.push(r);
  }
  return [...map.values()];
}
