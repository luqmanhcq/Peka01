import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Opd } from '../../entities/opd.entity';
import { PlanningService } from '../planning/planning.service';

@Injectable()
export class ProfilDaerahService {
  // Cache in-memory hasil rekap per (tahun+opd), divalidasi watermark data bersama.
  // Rekap template membaca seluruh slot aktif (~430ms) — hasil sama untuk data sama.
  private rekapCache = new Map<string, { ver: string | null; data: any }>();

  constructor(
    @InjectRepository(Opd) private opdRepo: Repository<Opd>,
    private planningService: PlanningService
  ) {}

  /** Nama OPD untuk keperluan nama file laporan. */
  async getOpdNama(opdId: string): Promise<string | null> {
    const r: any[] = await this.opdRepo.manager.query(
      `SELECT nama FROM opd WHERE id=$1`, [opdId]
    );
    return r[0]?.nama || null;
  }

  /**
   * Pejabat tertinggi OPD untuk blok tanda tangan PDF.
   * Prioritas: BUPATI (root) > KEPALA <OPD> (tanpa BIDANG/SUB BAGIAN) > KEPALA BIDANG > lainnya.
   * Nama memakai `nama_lengkap` (sudah termasuk gelar dari snapshot Simegilan).
   */
  async getPejabatOpd(opdId: string): Promise<{ jabatan: string; nama: string; nip: string }> {
    const rows: any[] = await this.opdRepo.manager.query(
      `SELECT a.jabatan_nama,
              COALESCE(NULLIF(a.nama_lengkap, ''), a.nama) AS nama,
              a.nip
         FROM asn a
         JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
        WHERE js.opd_id = $1
        ORDER BY
          CASE WHEN upper(a.jabatan_nama) LIKE 'BUPATI%' THEN 0 ELSE 1 END,
          CASE WHEN upper(a.jabatan_nama) LIKE 'KEPALA%'
                    AND upper(a.jabatan_nama) NOT LIKE '%BIDANG%'
                    AND upper(a.jabatan_nama) NOT LIKE '%SUB BAGIAN%' THEN 0 ELSE 1 END,
          CASE WHEN upper(a.jabatan_nama) LIKE '%BIDANG%' THEN 1
               WHEN upper(a.jabatan_nama) LIKE '%SUB BAGIAN%' THEN 2 ELSE 0 END,
          a.nip
        LIMIT 1`,
      [opdId]
    );
    const r = rows[0] || {};
    return {
      jabatan: r.jabatan_nama || '-',
      nama: r.nama || '-',
      nip: r.nip || '-',
    };
  }

  // ------------------------------------------------------------------
  // Profil Daerah (1 baris per tahun; admin-only edit)
  // ------------------------------------------------------------------

  async getProfil(tahun: number) {
    const rows: any[] = await this.opdRepo.manager.query(
      `SELECT * FROM profil_daerah WHERE tahun=$1`,
      [tahun]
    );
    if (!rows.length) {
      // Auto-create empty profil bila belum ada
      await this.opdRepo.manager.query(
        `INSERT INTO profil_daerah(tahun) VALUES($1) ON CONFLICT DO NOTHING`,
        [tahun]
      );
      const again: any[] = await this.opdRepo.manager.query(
        `SELECT * FROM profil_daerah WHERE tahun=$1`,
        [tahun]
      );
      return { tahun, data: again[0] };
    }
    return { tahun, data: rows[0] };
  }

  /** Ambil ringkasan perencanaan (bezetting PNS/CPNS/PPPK + BUP TA) untuk auto-fill profil. */
  async getPlanningSummary(tahun: number) {
    // Ambil planning_year_id
    const yr: any[] = await this.opdRepo.manager.query(
      `SELECT id FROM planning_year WHERE tahun=$1`, [tahun]
    );
    if (!yr.length) {
      return {
        total_pns: 0,
        total_cpns: 0,
        total_pppk: 0,
        total_asn: 0,
        bup_ta: 0,
      };
    }

    // Gunakan bezettingMap dari PlanningService (private, akses via bracket notation)
    const bez = await this.planningService['bezettingMap']();
    let totalPns = 0, totalCpns = 0, totalPppk = 0;
    for (const v of bez.map.values()) {
      totalPns += v.pns || 0;
      totalCpns += v.cpns || 0;
      totalPppk += v.pppk || 0;
    }
    const totalAsn = totalPns + totalCpns + totalPppk;

    // Hitung BUP TA (pensiun tahun berjalan) via pensiunByYear
    const tahunKolom = [tahun, tahun + 1, tahun + 2, tahun + 3, tahun + 4];
    const pensiunMap = await this.planningService['pensiunByYear']('', tahunKolom, bez.map);
    let bupTa = 0;
    for (const counts of pensiunMap.values()) {
      bupTa += counts[tahun] || 0;
    }

    return {
      total_pns: totalPns,
      total_cpns: totalCpns,
      total_pppk: totalPppk,
      total_asn: totalAsn,
      bup_ta: bupTa,
    };
  }

  async saveProfil(tahun: number, payload: Record<string, any>, updatedBy: string) {
    const fields = [
      'nama_daerah', 'kondisi_geografis',
      'luas_daratan', 'luas_perairan',
      'jumlah_kecamatan', 'jumlah_kelurahan_desa',
      'pad', 'belanja_aparatur', 'belanja_publik', 'pdrb',
      'jumlah_penduduk',
      'jml_kebutuhan', 'jml_pns', 'jml_cpns', 'jml_pppk',
      'jml_asn', 'bup_ta',
    ];
    // Pastikan profil ada
    await this.opdRepo.manager.query(
      `INSERT INTO profil_daerah(tahun) VALUES($1) ON CONFLICT DO NOTHING`,
      [tahun]
    );
    const sets: string[] = [];
    const params: any[] = [];
    for (const f of fields) {
      if (payload[f] !== undefined) {
        params.push(payload[f] ?? null);
        sets.push(`${f} = $${params.length}`);
      }
    }
    if (sets.length) {
      const n = params.length;
      params.push(updatedBy, tahun);
      await this.opdRepo.manager.query(
        `UPDATE profil_daerah SET ${sets.join(', ')}, updated_by=$${n + 1}, updated_at=now() WHERE tahun=$${n + 2}`,
        params
      );
    }
    return this.getProfil(tahun);
  }

  // ------------------------------------------------------------------
  // Rekap (agregat per OPD, menurunkan angka sheet REKAP)
  // ------------------------------------------------------------------

  // ------------------------------------------------------------------
  // v3.6: REKAP — satu sumber agregat untuk web, Excel, dan PDF.
  //   template (admin) : 77 baris mengikuti sheet REKAP Excel (76 baris template
  //                      + 1 baris PEMIMPIN DAERAH yang tidak ada di template)
  //   detail (operator): baris per unit pada OPD yang bersangkutan
  // ------------------------------------------------------------------

  private rekapKosong() {
    return {
      pns_jpt_madya: 0, pns_jpt_pratama: 0,
      pns_admin: 0, pns_pawas: 0,
      guru: 0, kesehatan: 0, fungsional: 0, pelaksana: 0,
      pns_jumlah: 0,
      pppk_madya: 0, pppk_pratama: 0,
      pppk_guru: 0, pppk_kesehatan: 0, pppk_fungsional: 0, pppk_pelaksana: 0,
      pppk_jumlah: 0,
      keb_madya: 0, keb_pratama: 0, keb_admin: 0, keb_pengawas: 0,
      keb_guru: 0, keb_kesehatan: 0, keb_fungsional: 0, keb_pelaksana: 0,
      kebutuhan: 0,
      bup: 0,
      pns: 0, cpns: 0, pppk: 0,
      struktural_abk: 0, abk: 0,
    };
  }

  /** Kategori kolom REKAP: D..K / M..R / T..AA. */
  private rekapKategori(jenis: string, kelas: string, nama: string): string {
    const n = String(nama || '').toUpperCase();
    if (kelas === '15') return 'madya';
    if (kelas === '14') return 'pratama';
    if (jenis === 'Struktural') {
      if (kelas === '12') return 'admin';
      if (['9', '8', '7', '6', '5'].includes(kelas)) return 'pengawas';
      return 'admin';
    }
    if (n.includes('GURU')) return 'guru';
    if (n.includes('KESEHATAN') || n.includes('PERAWAT') ||
        n.includes('DOKTER') || n.includes('BIDAN')) return 'kesehatan';
    return jenis === 'Fungsional' ? 'fungsional' : 'pelaksana';
  }

  private rekapTambah(target: any, source: any) {
    for (const k of Object.keys(source)) {
      if (typeof source[k] === 'number') target[k] = (Number(target[k]) || 0) + source[k];
    }
    return target;
  }

  /** Slot aktif beserta metrik turunan (PNS/PPPK, kebutuhan, BUP). */
  private async rekapSlotData(tahun: number, opdId?: string) {
    const yr: any[] = await this.opdRepo.manager.query(
      `SELECT id FROM planning_year WHERE tahun=$1`, [tahun]
    );
    if (!yr.length) throw new NotFoundException('Tahun belum dibuat');
    const pyId = yr[0].id;
    const tahunKolom = [tahun, tahun + 1, tahun + 2, tahun + 3, tahun + 4];

    const bez = await this.planningService['bezettingMap'](opdId);
    const pensiunMap = await this.planningService['pensiunByYear'](
      opdId || '', tahunKolom, bez.map
    );

    const cellRows: any[] = await this.opdRepo.manager.query(
      `SELECT jabatan_satuan_id, tahun_target, kebutuhan
         FROM planning_cell
        WHERE planning_year_id=$1
       ${opdId ? 'AND jabatan_satuan_id IN (SELECT id FROM jabatan_satuan WHERE opd_id=$2)' : ''}`,
      opdId ? [pyId, opdId] : [pyId]
    );
    const cellMap = new Map<string, Record<number, number>>();
    for (const c of cellRows) {
      if (!cellMap.has(c.jabatan_satuan_id)) cellMap.set(c.jabatan_satuan_id, {});
      cellMap.get(c.jabatan_satuan_id)![parseInt(c.tahun_target)] = parseInt(c.kebutuhan) || 0;
    }

    const slotSql = `
      SELECT js.id AS jsid, js.opd_id, o.nama AS opd_nama,
             COALESCE(js.grup_unit_id, js.unit_id) AS unit_id,
             u.nama AS unit_nama,
             j.jenis, j.kelas, j.nama AS jabatan, js.abk
        FROM jabatan_satuan js
        JOIN unit u ON u.id = COALESCE(js.grup_unit_id, js.unit_id)
                   AND u.opd_id = js.opd_id
        JOIN jabatan j ON j.id = js.jabatan_id
        JOIN opd o ON o.id = js.opd_id
       WHERE COALESCE(js.slot_status, 'active') = 'active'
       ${opdId ? 'AND js.opd_id = $1' : ''}
    `;
    const slots: any[] = await this.opdRepo.manager.query(slotSql, opdId ? [opdId] : []);

    // Guard: unit lintas OPD tidak masuk rekap.
    const mismatch: any[] = await this.opdRepo.manager.query(
      `SELECT count(*)::int AS n
         FROM jabatan_satuan js
         JOIN unit u ON u.id = COALESCE(js.grup_unit_id, js.unit_id)
        WHERE u.opd_id <> js.opd_id`
    );
    if (Number(mismatch[0]?.n) > 0) {
      console.warn(`[rekap] ${mismatch[0].n} slot memiliki unit lintas OPD dan tidak dihitung`);
    }

    const hitung = (abk: number, bezTotal: number, pj: Record<number, number>) => {
      const out: Record<number, number> = {};
      let akum = 0;
      for (const t of tahunKolom) {
        akum += pj[t] || 0;
        const staff = Math.max(0, bezTotal - akum);
        const need = Math.max(0, abk - staff);
        out[t] = Math.min(need, abk);
      }
      return out;
    };

    return slots.map((s) => {
      const m = this.rekapKosong();
      const b = bez.map.get(s.jsid) || { pns: 0, cpns: 0, pppk: 0, total: 0 };
      const pnsN = (Number(b.pns) || 0) + (Number(b.cpns) || 0);
      const pppkN = Number(b.pppk) || 0;
      const kat = this.rekapKategori(String(s.jenis), String(s.kelas), s.jabatan);
      const abk = parseInt(s.abk) || 0;

      // PNS (CPNS ikut dihitung sebagai PNS sesuai sheet REKAP).
      m.pns += Number(b.pns) || 0;
      m.cpns += Number(b.cpns) || 0;
      m.pns_jumlah += pnsN;
      if (kat === 'madya') m.pns_jpt_madya += pnsN;
      else if (kat === 'pratama') m.pns_jpt_pratama += pnsN;
      else if (kat === 'admin') m.pns_admin += pnsN;
      else if (kat === 'pengawas') m.pns_pawas += pnsN;
      else if (kat === 'guru') m.guru += pnsN;
      else if (kat === 'kesehatan') m.kesehatan += pnsN;
      else if (kat === 'fungsional') m.fungsional += pnsN;
      else m.pelaksana += pnsN;

      // PPPK (blok terpisah; tidak ada kolom Administrator/Pengawas -> pelaksana).
      m.pppk += pppkN;
      m.pppk_jumlah += pppkN;
      if (kat === 'madya') m.pppk_madya += pppkN;
      else if (kat === 'pratama') m.pppk_pratama += pppkN;
      else if (kat === 'guru') m.pppk_guru += pppkN;
      else if (kat === 'kesehatan') m.pppk_kesehatan += pppkN;
      else if (kat === 'fungsional') m.pppk_fungsional += pppkN;
      else m.pppk_pelaksana += pppkN;

      // Kebutuhan tahun berjalan: manual override bila ada,否则 hitungan sistem.
      const cm = cellMap.get(s.jsid) || {};
      const pj = pensiunMap.get(s.jsid) || {};
      const sysKeb = hitung(abk, Number(b.total) || 0, pj);
      const need = cm[tahun] !== undefined ? cm[tahun] : (sysKeb[tahun] || 0);
      m.kebutuhan += need;
      if (kat === 'madya') m.keb_madya += need;
      else if (kat === 'pratama') m.keb_pratama += need;
      else if (kat === 'admin') m.keb_admin += need;
      else if (kat === 'pengawas') m.keb_pengawas += need;
      else if (kat === 'guru') m.keb_guru += need;
      else if (kat === 'kesehatan') m.keb_kesehatan += need;
      else if (kat === 'fungsional') m.keb_fungsional += need;
      else m.keb_pelaksana += need;

      m.bup += Number(pj[tahun]) || 0;
      m.abk += abk;
      if (String(s.jenis) === 'Struktural') m.struktural_abk += abk;

      return { ...s, metrics: m };
    });
  }

  /** 77 baris persis seperti sheet REKAP Excel. opdId -> scope ke OPD tertentu. */
  async rekapTemplate(tahun: number, opdId?: string) {
    const [allTplRows, slots] = await Promise.all([
      this.opdRepo.manager.query(`SELECT * FROM rekap_template_row ORDER BY urutan`),
      this.rekapSlotData(tahun, opdId),
    ]);
    // Baris "none" adalah baris umum (tanpa OPD) dan tetap ditampilkan.
    const tplRows = opdId
      ? allTplRows.filter((t: any) => t.scope === 'none' || t.opd_id === opdId)
      : allTplRows;
    const opdBucket = new Map<string, any>();
    const unitBucket = new Map<string, any>();
    const orphanByOpd = new Map<string, any>();
    const buckets = new Map<string, any>();

    for (const t of tplRows) {
      buckets.set(t.id, {
        no: t.urutan, unit: t.label, tipe_opd: null, opdId: t.opd_id,
        scope: t.scope, ...this.rekapKosong(),
      });
      if (t.scope === 'opd' && t.opd_id) opdBucket.set(t.opd_id, t);
      if (t.scope === 'unit' && t.unit_id) unitBucket.set(t.unit_id, t);
      if (t.include_orphan && t.opd_id) orphanByOpd.set(t.opd_id, t);
    }

    let belumTerpetakan = 0;
    for (const s of slots) {
      const t =
        unitBucket.get(s.unit_id) ||
        orphanByOpd.get(s.opd_id) ||
        opdBucket.get(s.opd_id);
      if (!t) { belumTerpetakan++; continue; }
      this.rekapTambah(buckets.get(t.id), s.metrics);
    }
    if (belumTerpetakan) {
      console.warn(`[rekap] ${belumTerpetakan} slot aktif tidak masuk baris template REKAP`);
    }

    const rows = tplRows.map((t: any) => buckets.get(t.id));
    const totals = rows.reduce(
      (acc: any, r: any) => this.rekapTambah(acc, r), this.rekapKosong()
    );
    return { tahun, mode: 'template', totals, rows };
  }

  /** Operator / detail OPD: baris per unit organisasi. */
  async rekapOpd(tahun: number, opdId: string) {
    const slots = await this.rekapSlotData(tahun, opdId);
    const byUnit = new Map<string, any>();
    for (const s of slots) {
      let r = byUnit.get(s.unit_id);
      if (!r) {
        r = {
          no: 0, unit: s.unit_nama, opdId: s.opd_id, opd: s.opd_nama,
          tipe_opd: null, ...this.rekapKosong(),
        };
        byUnit.set(s.unit_id, r);
      }
      this.rekapTambah(r, s.metrics);
    }
    const rows = [...byUnit.values()].sort((a, b) =>
      String(a.unit).localeCompare(String(b.unit), 'id')
    );
    rows.forEach((r, i) => { r.no = i + 1; });
    const totals = rows.reduce(
      (acc: any, r: any) => this.rekapTambah(acc, r), this.rekapKosong()
    );
    return { tahun, mode: 'opd', totals, rows };
  }

  async rekap(tahun: number, opdId?: string) {
    const cacheKey = `${tahun}:${opdId || 'all'}`;
    const verBefore = await this.planningService.dataWatermark();
    const hit = this.rekapCache.get(cacheKey);
    if (hit && hit.ver === verBefore) {
      return JSON.parse(JSON.stringify(hit.data));
    }
    const data = opdId ? await this.rekapOpd(tahun, opdId) : await this.rekapTemplate(tahun);
    const verAfter = await this.planningService.dataWatermark();
    if (verAfter === verBefore) {
      if (this.rekapCache.size > 100) this.rekapCache.clear();
      this.rekapCache.set(cacheKey, { ver: verBefore, data: JSON.parse(JSON.stringify(data)) });
    }
    return data;
  }

  // ------------------------------------------------------------------
  // Arsip dokumen (PDF)
  // ------------------------------------------------------------------

  async listDocs(tahun: number, opdId?: string) {
    const sql = `
      SELECT d.id, d.tahun, d.opd_id, o.nama opd, d.file_name, d.size_bytes,
             d.status, d.keterangan, d.uploaded_at,
             (SELECT nama FROM users u WHERE u.id=d.uploaded_by) uploader
        FROM planning_doc_archive d
        JOIN opd o ON o.id = d.opd_id
       WHERE d.tahun = $1 ${opdId ? 'AND d.opd_id = $2' : ''}
       ORDER BY d.uploaded_at DESC
    `;
    const params: any[] = [tahun];
    if (opdId) params.push(opdId);
    const rows: any[] = await this.opdRepo.manager.query(sql, params);
    return rows;
  }

  async getLatestDoc(tahun: number, opdId: string) {
    const rows: any[] = await this.opdRepo.manager.query(
      `SELECT * FROM planning_doc_archive
        WHERE tahun=$1 AND opd_id=$2
        ORDER BY uploaded_at DESC LIMIT 1`,
      [tahun, opdId]
    );
    return rows[0] || null;
  }

  async uploadDoc(
    tahun: number,
    opdId: string,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    uploadedBy: string
  ) {
    if (file.mimetype !== 'application/pdf') {
      throw new BadRequestException('File harus PDF');
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new BadRequestException('Maksimal 10 MB');
    }
    const res: any[] = await this.opdRepo.manager.query(
      `INSERT INTO planning_doc_archive
         (tahun, opd_id, file_name, file_buffer, mime_type, size_bytes, status, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'ditandatangani', $7)
       RETURNING id, tahun, opd_id, file_name, size_bytes, status, uploaded_at`,
      [tahun, opdId, file.originalname, file.buffer, file.mimetype, file.size, uploadedBy]
    );
    return res[0];
  }

  async getDocBuffer(docId: string) {
    const rows: any[] = await this.opdRepo.manager.query(
      `SELECT file_buffer, file_name, mime_type FROM planning_doc_archive WHERE id=$1`,
      [docId]
    );
    if (!rows.length) throw new NotFoundException('Dokumen tidak ditemukan');
    return {
      buffer: Buffer.from(rows[0].file_buffer),
      filename: rows[0].file_name,
      mime: rows[0].mime_type,
    };
  }

  async updateDocStatus(docId: string, status: string, by: string) {
    if (!['ditandatangani', 'diajukan', 'diterima'].includes(status)) {
      throw new BadRequestException('Status tidak valid');
    }
    await this.opdRepo.manager.query(
      `UPDATE planning_doc_archive SET status=$1 WHERE id=$2`,
      [status, docId]
    );
  }
}
