import { Injectable, BadRequestException, ForbiddenException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JabatanSatuan } from '../../entities/jabatan-satuan.entity';
import { Opd } from '../../entities/opd.entity';
import { Unit } from '../../entities/unit.entity';
import { Jabatan } from '../../entities/jabatan.entity';
import { Asn } from '../../entities/asn.entity';
import { bupUmur, tahunPensiun } from '../../common/bup';
import {
  PLANNING_GROUP_ORDER_SQL,
  aggregateReportRows,
  groupReportRows,
} from './report-rows.util';

type BezVal = { cpns: number; pns: number; pppk: number; total: number };

@Injectable()
export class PlanningService {
  constructor(
    @InjectRepository(JabatanSatuan) private jsRepo: Repository<JabatanSatuan>,
    @InjectRepository(Opd) private opdRepo: Repository<Opd>,
    @InjectRepository(Unit) private unitRepo: Repository<Unit>,
    @InjectRepository(Jabatan) private jabRepo: Repository<Jabatan>,
    @InjectRepository(Asn) private asnRepo: Repository<Asn>
  ) {}

  // ------------------------------------------------------------------
  // Aturan BUP terpusat (diimpor dari common/bup.ts)
  // ------------------------------------------------------------------

  async listOpd(allowedOpdIds?: string[]) {
    // Urutan: OPD "root" (unor_induk sama dengan nama sendiri, mis.
    // "KABUPATEN LAMONGAN", "SEKRETARIAT DAERAH") tampil di paling atas,
    // lalu OPD lain alfabetis.
    const qb = this.opdRepo
      .createQueryBuilder('o')
      // CASE WHEN self-referencing = 0 (root), lain = 1 → root di atas
      .addSelect('CASE WHEN o.unor_induk = o.nama THEN 0 ELSE 1 END', 'is_root')
      .addOrderBy('is_root', 'ASC')
      .addOrderBy('o.nama', 'ASC');
    if (allowedOpdIds && allowedOpdIds.length > 0) {
      qb.andWhere('o.id IN (:...ids)', { ids: allowedOpdIds });
    }
    return qb.getMany();
  }

  /**
   * v2.7: Bezetting per jabatan_satuan dari VIEW js_bezetting (single source of truth).
   * VIEW menghitung real-time dari ASN → tidak pernah stale.
   * Cap bezetting_total = 1 utk jabatan jenis='Struktural' (PP 11/2017).
   */
  private async bezettingMap(
    opdId?: string
  ): Promise<{ map: Map<string, BezVal>; source: 'asn' | 'fallback' }> {
    const m = new Map<string, BezVal>();
    const hasOpd = !!opdId;
    const sql = `
      SELECT v.jabatan_satuan_id AS id,
             j.jenis AS jenis_jabatan,
             v.bezetting_cpns AS cpns,
             v.bezetting_pns  AS pns,
             v.bezetting_pppk AS pppk,
             CASE
               WHEN j.jenis = 'Struktural' THEN LEAST(v.bezetting_total, 1)
               ELSE v.bezetting_total
             END AS total
        FROM js_bezetting v
        JOIN jabatan j ON j.id = v.jabatan_id
        ${hasOpd ? 'WHERE v.opd_id = $1' : ''}
    `;
    const rows: any[] = await this.jsRepo.manager.query(sql, hasOpd ? [opdId] : []);
    let anyAsn = false;
    for (const r of rows) {
      const cpns = parseInt(r.cpns) || 0;
      const pns = parseInt(r.pns) || 0;
      const pppk = parseInt(r.pppk) || 0;
      if (cpns + pns + pppk > 0) anyAsn = true;
      // v2.7: Cap struktural — bezetting_total maks 1 (PP 11/2017: 1 jabatan struktural = 1 pemegang)
      const total = parseInt(r.total) || 0;
      m.set(r.id, { cpns, pns, pppk, total });
    }
    return { map: m, source: anyAsn ? 'asn' : 'fallback' };
  }
  /** O(1) total bezetting per jsId. */
  private bezettingTotal(bez: Map<string, BezVal>, jsId: string): number {
    return bez.get(jsId)?.total || 0;
  }

  /**
   * v2.6: Hitung jumlah ASN pensiun per tahun (BUP).
   * 1 query batch + Map<jsId, bezTotal> dari bezettingMap -> bebas N+1.
   * Hasil: Map<jsId, { tahun: jumlah }> — sudah di-cap total bezetting.
   */
  private async pensiunByYear(
    opdId: string,
    tahunKolom: number[],
    bez: Map<string, BezVal>
  ): Promise<Map<string, Record<number, number>>> {
    const hasOpd = opdId && opdId.length > 0;
    const tahunSet = new Set(tahunKolom);
    const sql = `
      SELECT a.jabatan_satuan_id AS jsid, a.tgl_lahir, a.tmt_pensiun,
             j.jenis AS jenis_jabatan, j.kelas, j.nama AS jabatan_nama
        FROM asn a
        JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
        JOIN jabatan j ON j.id = js.jabatan_id
       WHERE a.jabatan_satuan_id IS NOT NULL
         ${hasOpd ? 'AND js.opd_id = $1' : ''}
    `;
    const rows: any[] = await this.asnRepo.manager.query(sql, hasOpd ? [opdId] : []);

    const perJs: Map<string, Record<number, number>> = new Map();
    for (const r of rows) {
      let th: number | null = null;
      const bup = bupUmur(r.jenis_jabatan, r.kelas, r.jabatan_nama);
      th = tahunPensiun(r.tgl_lahir, bup);
      if (th === null && r.tmt_pensiun) {
        th = typeof r.tmt_pensiun === 'string'
          ? parseInt(r.tmt_pensiun.substring(0, 4), 10)
          : new Date(r.tmt_pensiun).getFullYear();
        if (Number.isNaN(th as number)) th = null;
      }
      if (th !== null && tahunSet.has(th)) {
        let counts = perJs.get(r.jsid);
        if (!counts) { counts = {}; perJs.set(r.jsid, counts); }
        counts[th] = (counts[th] || 0) + 1;
      }
    }

    const pensiunMap = new Map<string, Record<number, number>>();
    for (const [jsid, counts] of perJs) {
      const bezTotal = this.bezettingTotal(bez, jsid);
      const capped: Record<number, number> = {};
      for (const t of tahunKolom) capped[t] = Math.min(counts[t] || 0, bezTotal);
      pensiunMap.set(jsid, capped);
    }
    return pensiunMap;
  }

  /**
   * v2.3 — Kebutuhan stok/kumulatif (supersede v2.2 incremental).
   *   staff(t)  = max(0, bezetting − Σ pensiun(awal..t))
   *   need(t)   = max(0, ABK − staff(t))
   *   kebutuhan(t) = min(need(t), ABK)   -- cap per sel = ABK
   */
  private hitungKebutuhan(
    abk: number,
    bezTotal: number,
    pensiunPerTahun: Record<number, number>,
    tahunKolom: number[]
  ): Record<number, number> {
    const out: Record<number, number> = {};
    let akumPensiun = 0;
    for (const t of tahunKolom) {
      akumPensiun += pensiunPerTahun[t] || 0;
      const staff = Math.max(0, bezTotal - akumPensiun);
      const need = Math.max(0, abk - staff);
      out[t] = Math.min(need, abk);
    }
    return out;
  }

  // ------------------------------------------------------------------
  // CRUD tahun
  // ------------------------------------------------------------------

  async createYear(tahun: number, createdById: string) {
    let years: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!years.length) {
      years = await this.jsRepo.manager.query(
        `INSERT INTO planning_year(tahun, created_by) VALUES($1,$2) RETURNING *`,
        [tahun, createdById]
      );
    }
    const pyId = years[0].id;
    const jss = await this.jsRepo.find();

    let sql = `INSERT INTO planning_cell(planning_year_id, jabatan_satuan_id, tahun_target,
            pensiun, kebutuhan, prioritas, source, pensiun_source, kebutuhan_source)
            VALUES`;
    const values: any[] = [];
    let idx = 1;
    for (const js of jss) {
      for (let t = tahun; t < tahun + 5; t++) {
        sql += `(${idx > 1 ? ',' : ''}($${idx}, $${idx + 1}, $${idx + 2}, 0, 0, NULL, 'sistem', 'sistem', 'sistem'))`;
        values.push(pyId, js.id, t);
        idx += 3;
      }
    }
    sql += ` ON CONFLICT (planning_year_id, jabatan_satuan_id, tahun_target) DO NOTHING`;
    await this.jsRepo.manager.query(sql, values);

    return this.getYearByTahun(tahun);
  }

  async listYears(opdId?: string) {
    const years: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year ORDER BY tahun DESC`);
    const hasOpd = !!opdId;
    const params = hasOpd ? [opdId] : [];
    const filterOpd = hasOpd ? 'WHERE opd_id=$1' : '';

    const abkR: any[] = await this.jsRepo.manager.query(
      `SELECT COALESCE(SUM(abk),0) s FROM jabatan_satuan ${filterOpd}`, params
    );
    const abkTotal = parseInt(abkR[0].s) || 0;

    const bez = await this.bezettingMap(opdId);
    let bezTotalAll = 0;
    for (const b of bez.map.values()) bezTotalAll += b.total;

    // Rentang tahun dinamis: dari tahun terkecil s.d. tahun terbesar + 4
    const minT = years.length ? Math.min(...years.map((y) => y.tahun)) : new Date().getFullYear();
    const maxT = years.length ? Math.max(...years.map((y) => y.tahun)) : minT;
    const pensiunWindow: number[] = [];
    for (let t = minT; t <= maxT + 4; t++) pensiunWindow.push(t);
    const pensiunMap = await this.pensiunByYear(opdId || '', pensiunWindow, bez.map);

    const jss: any[] = await this.jsRepo.manager.query(
      `SELECT id, abk FROM jabatan_satuan ${filterOpd}`, params
    );

    const result: any[] = [];
    for (const y of years) {
      const t = y.tahun;
      let pensiunTotal = 0;
      let kebutuhanTotal = 0;

      for (const js of jss) {
        const pj = pensiunMap.get(js.id) || {};
        const bz = this.bezettingTotal(bez.map, js.id);
        pensiunTotal += pj[t] || 0;
        const tahunJendela = [t, t + 1, t + 2, t + 3, t + 4];
        const keb = this.hitungKebutuhan(parseInt(js.abk) || 0, bz, pj, tahunJendela);
        kebutuhanTotal += keb[t] || 0;
      }

      result.push({
        id: y.id,
        tahun: t,
        status: y.status,
        rekap: {
          abk: abkTotal,
          bezettingTotal: bezTotalAll,
          pensiun: pensiunTotal,
          kebutuhan: kebutuhanTotal,
        },
      });
    }
    return result;
  }

  async getYearByTahun(tahun: number) {
    const rows: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year WHERE tahun=$1`, [tahun]);
    return rows[0] || null;
  }

  // ------------------------------------------------------------------
  // Detail (v2.6: snapshot cache, N+1-removed, single-pass)
  // ------------------------------------------------------------------

  async getDetail(
    tahun: number,
    opdId: string,
    userId?: string,
    role?: string,
    page = 0,
    limit = 0
  ) {
    const paginated = limit > 0 && page > 0;
    if (!opdId || opdId === 'all') {
      throw new BadRequestException('Pilih satu OPD terlebih dahulu');
    }

    const yearR: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!yearR.length) throw new BadRequestException('Tahun belum dibuat');
    const py = yearR[0];
    const tahunKolom = [tahun, tahun + 1, tahun + 2, tahun + 3, tahun + 4];

    if (role === 'operator') {
      const uo: any[] = await this.jsRepo.manager.query(
        `SELECT opd_id FROM user_opd WHERE user_id=$1 AND opd_id=$2`,
        [userId, opdId]
      );
      if (!uo.length) throw new ForbiddenException('OPD tidak diizinkan untuk operator');
    }

    // v2.6: snapshot freshness check — if fresh, return cached rows immediately.
    // v3.1: permintaan halaman tidak memakai snapshot penuh.
    let totalRows = 0;
    if (!paginated) {
      const snap = await this.loadSnapshot(py.id, opdId);
      if (snap) return snap;
    } else {
      const cnt: any[] = await this.jsRepo.manager.query(
        `SELECT count(*)::int AS c FROM jabatan_satuan WHERE opd_id=$1`, [opdId]);
      totalRows = parseInt(cnt[0]?.c || '0') || 0;
    }

    const bez = await this.bezettingMap(opdId);

    // v3.4: urutan antar-grup memakai planning_group_order (diatur admin lewat drag / naik-turun).
    //       Grup yang belum punya override memakai urutan asli Excel (urut_grup) dan tampil
    //       setelah grup yang sudah diatur. Baris dalam grup tetap urut menurut No.
    const baseSql = `SELECT js.id AS jsid, COALESCE(js.grup_unor_nama, gu.nama, '(Tanpa Unor)') AS unit, j.nama AS jabatan, j.kelas, j.jenis, js.abk,
                             js.no AS urutan,
                             js.opd_id, o.nama AS opd_name,
                             COALESCE(js.urut_grup, 999999) AS urut_grup,
                              COALESCE(gu.level, 0) AS unit_level,
                              gu.parent_id AS parent_unit_id,
                              gu.nama AS group_unit_nama,
                              COALESCE(js.grup_unit_id, js.unit_id) AS group_unit_id,
                              COALESCE(js.grup_unit_id, js.unit_id)::text AS group_key,
                              go.urutan AS group_urutan,
                              CASE WHEN gu.nama = o.nama THEN 0 ELSE 1 END AS is_induk,
                              js.is_auto AS is_auto
                      FROM jabatan_satuan js
                      LEFT JOIN unit gu ON gu.id=COALESCE(js.grup_unit_id, js.unit_id)
                      JOIN jabatan j ON j.id=js.jabatan_id
                      JOIN opd o ON o.id=js.opd_id
                      LEFT JOIN planning_group_order go
                        ON go.opd_id = js.opd_id
                       AND go.group_key = COALESCE(js.grup_unit_id, js.unit_id)::text
                      WHERE js.opd_id = $1
                      ORDER BY ${PLANNING_GROUP_ORDER_SQL}
                      ${paginated ? 'LIMIT $2 OFFSET $3' : ''}`;
    const rows: any[] = paginated
      ? await this.jsRepo.manager.query(baseSql, [opdId, limit, (page - 1) * limit])
      : await this.jsRepo.manager.query(baseSql, [opdId]);

    const cells: any[] = await this.jsRepo.manager.query(
      `SELECT jabatan_satuan_id, tahun_target, pensiun, kebutuhan, prioritas, source,
               pensiun_source, kebutuhan_source
        FROM planning_cell WHERE planning_year_id=$1 AND jabatan_satuan_id IN
          (SELECT id FROM jabatan_satuan WHERE opd_id=$2)`,
      [py.id, opdId]
    );

    const cellMap = new Map<string, Record<number, any>>();
    for (const c of cells) {
      if (!cellMap.has(c.jabatan_satuan_id)) cellMap.set(c.jabatan_satuan_id, {});
      const targetYear = parseInt(c.tahun_target);
      (cellMap.get(c.jabatan_satuan_id) as any)[targetYear] = {
        pensiun: parseInt(c.pensiun) || 0,
        kebutuhan: parseInt(c.kebutuhan) || 0,
        prioritas: c.prioritas === null ? null : parseInt(c.prioritas),
        source: c.source,
        pensiunSource: c.pensiun_source || 'sistem',
        kebutuhanSource: c.kebutuhan_source || 'sistem',
      };
    }

    const prioRows: any[] = await this.jsRepo.manager.query(
      `SELECT jabatan_satuan_id, prioritas FROM planning_prioritas WHERE planning_year_id=$1`,
      [py.id]
    );
    const prioMap = new Map<string, number | null>();
    for (const p of prioRows) {
      prioMap.set(p.jabatan_satuan_id, p.prioritas === null ? null : parseInt(p.prioritas));
    }

    const pensiunMap = await this.pensiunByYear(opdId, tahunKolom, bez.map);

    const slotAsnCountR: any[] = await this.asnRepo.manager.query(
      `SELECT a.jabatan_satuan_id AS jsid, count(*)::int AS c
       FROM asn a
       JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
       WHERE a.jabatan_satuan_id IS NOT NULL AND js.opd_id = $1
       GROUP BY a.jabatan_satuan_id`,
      [opdId]
    );
    const slotAsnCountMap = new Map<string, number>();
    for (const r of slotAsnCountR) slotAsnCountMap.set(r.jsid, r.c || 0);

    // v3.2: 7 query agregat global → 1 CTE (dulu 7 round-trip per cache miss).
    const statR: any[] = await this.jsRepo.manager.query(
      `SELECT
         (SELECT count(*) FROM asn WHERE jabatan_satuan_id IS NOT NULL)::int AS asn_linked,
         (SELECT count(*) FROM asn)::int AS asn_total,
         (SELECT count(*) FROM asn WHERE jabatan_satuan_id IS NULL)::int AS asn_unlinked,
         (SELECT count(*) FROM jabatan_siasn)::int AS siasn_total,
         (SELECT count(*) FROM jabatan_mapping)::int AS mapped,
         (SELECT max(updated_at) FROM jabatan_siasn) AS last_import`
    );
    const s = statR[0] || {};
    const asnCount = parseInt(s.asn_linked) || 0;
    const asnTotal = parseInt(s.asn_total) || 0;
    const asnUnlinked = parseInt(s.asn_unlinked) || 0;
    const siasnTotal = parseInt(s.siasn_total) || 0;
    const matched = parseInt(s.mapped) || 0;
    const lastSiasnImportAt = s.last_import ? new Date(s.last_import).toISOString() : null;

    const resultRows = rows.map((r: any) => {
      const cm: Record<number, any> = cellMap.get(r.jsid) || {};
      const b = bez.map.get(r.jsid) || { cpns: 0, pns: 0, pppk: 0, total: 0 };
      const pj = pensiunMap.get(r.jsid) || {};
      const bezTotal = this.bezettingTotal(bez.map, r.jsid);

      const kebSistem = this.hitungKebutuhan(parseInt(r.abk) || 0, bezTotal, pj, tahunKolom);

      const abkVal = parseInt(r.abk) || 0;
      let totalKebSistem = 0;

      const cellsArr = tahunKolom.map((t: number) => {
        const c = cm[t] || {
          pensiun: 0,
          kebutuhan: 0,
          prioritas: null,
          source: 'sistem',
          pensiunSource: 'sistem',
          kebutuhanSource: 'sistem',
        };

        const autoPensiun = Math.min(pj[t] || 0, bezTotal);
        const pensiun = c.pensiunSource === 'manual' ? Math.min(c.pensiun, bezTotal) : autoPensiun;

        // v2.3: clamp per sel ke [0, abk], bukan kumulatif
        let kebutuhan: number;
        if (c.kebutuhanSource === 'manual') {
          kebutuhan = Math.max(0, Math.min(c.kebutuhan, abkVal));
        } else {
          kebutuhan = Math.max(0, Math.min(kebSistem[t] || 0, abkVal));
        }
        totalKebSistem += kebutuhan;

        return {
          pensiun,
          kebutuhan,
          prioritas: c.prioritas,
          source: c.source,
          pensiunSource: c.pensiunSource,
          kebutuhanSource: c.kebutuhanSource,
        };
      });
      const kebutuhanAkhir = cellsArr.length > 0 ? cellsArr[cellsArr.length - 1].kebutuhan : 0;

      const prioritas = prioMap.get(r.jsid) ?? null;
      return {
        jabatanSatuanId: r.jsid,
        opdId: r.opd_id,
        opdName: r.opd_name,
        unit: r.unit,
        unitLevel: parseInt(r.unit_level) || 0,
        parentUnitId: r.parent_unit_id || null,
        isInduk: parseInt(r.is_induk) === 0,
        // v3.4: identitas grup & urutan yang diatur admin (drag / naik-turun).
        groupKey: r.group_key || null,
        groupUrutan:
          r.group_urutan !== null && r.group_urutan !== undefined
            ? parseInt(r.group_urutan)
            : null,
        unitId: r.group_unit_id || null,
        jabatan: r.jabatan,
        kelas: r.kelas || '-',
        jenis: r.jenis || '-',
        abk: abkVal,
        no: r.urutan !== null ? parseInt(r.urutan) : null,
        urutGrup: parseInt(r.urut_grup),
        isAuto: r.is_auto === true,
        cpns: b.cpns,
        pns: b.pns,
        pppk: b.pppk,
        bezettingTotal: bezTotal,
        totalKebutuhan5Tahun: totalKebSistem,
        kebutuhanAkhir,
        prioritas,
        cells: cellsArr,
        asnCount: slotAsnCountMap.get(r.jsid) || 0,
      };
    });

    const lock: any[] = await this.jsRepo.manager.query(
      `SELECT 1 FROM planning_lock WHERE planning_year_id=$1 AND opd_id=$2`,
      [py.id, opdId]
    );

    const payload = {
      tahun,
      tahunKolom,
      opd: {
        id: opdId,
        label: resultRows[0]?.opdName || ''
      },
      status: py.status,
      ...(paginated ? { page, limit, totalRows, totalPages: Math.ceil(totalRows / limit) } : {}),
      rows: resultRows,
      locked: lock.length > 0,
      bezettingSource: bez.source,
      asnCount,
      asnTotal,
      asnUnlinked,
      siasnCoverage: { siasnTotal, matched },
      lastSiasnImportAt,
      rumus: {
        pensiun: 'BUP per jabatan (otentik SIASN bila tersedia), cap bezetting',
        kebutuhan: 'stok/kumulatif: max(0, abk − bezetting_total + Σpensiun) cap abk per sel (v2.3)',
      },
    };

    // v2.6: cache result for next reads (hanya respons lengkap, bukan agregat)
    if (!paginated) await this.storeSnapshot(py.id, opdId, payload);

    return payload;
  }

  // ------------------------------------------------------------------
  // Snapshot cache (v2.6)
  // ------------------------------------------------------------------

  private async watermark(): Promise<string | null> {
    const r: any[] = await this.jsRepo.manager.query(
      `SELECT GREATEST(
        (SELECT max(updated_at) FROM asn),
        (SELECT max(updated_at) FROM jabatan_satuan),
        (SELECT max(created_at) FROM jabatan_satuan),
        (SELECT max(updated_at) FROM planning_cell),
        (SELECT max(updated_at) FROM organigram_node),
        (SELECT max(updated_at) FROM planning_group_order)
      ) AS w`
    );
    return r[0]?.w ? new Date(r[0].w).toISOString() : null;
  }

  private async loadSnapshot(pyId: string, opdId: string): Promise<any | null> {
    const r: any[] = await this.jsRepo.manager.query(
      `SELECT data, computed_from FROM planning_snapshot WHERE planning_year_id=$1 AND opd_id=$2`,
      [pyId, opdId]
    );
    if (!r.length) return null;
    const from = r[0].computed_from ? new Date(r[0].computed_from).toISOString() : null;
    const cur = await this.watermark();
    if (from && cur && from < cur) return null; // stale → recompute
    return { ...(r[0].data as object), _cached: true };
  }

  private async storeSnapshot(pyId: string, opdId: string, data: object): Promise<void> {
    try {
      const wm = await this.watermark();
      await this.jsRepo.manager.query(
        `INSERT INTO planning_snapshot(planning_year_id, opd_id, computed_at, computed_from, data)
         VALUES($1,$2,NOW(),$3,$4::jsonb)
         ON CONFLICT(planning_year_id, opd_id) DO UPDATE SET
           computed_at = NOW(), computed_from = $3, data = $4::jsonb`,
        [pyId, opdId, wm, JSON.stringify(data)]
      );
    } catch {
      /* snapshot cache is best-effort */
    }
  }

  /** v2.6: explicit rebuild — delete snapshot for a tahun (optionally one OPD). */
  async rebuildSnapshot(tahun: number, opdId?: string): Promise<{ ok: boolean }> {
    const yearR: any[] = await this.jsRepo.manager.query(`SELECT id FROM planning_year WHERE tahun=$1`, [tahun]);
    const pyId = yearR[0]?.id;
    if (pyId) await this.invalidateSnapshot(pyId, opdId);
    return { ok: true };
  }

  /** Invalidation call — invoked after manual saves / ABK edits. pyId=null = all tahun. */
  async invalidateSnapshot(pyId: string | null, opdId?: string): Promise<void> {
    if (pyId === null) {
      if (opdId) {
        await this.jsRepo.manager.query(
          `DELETE FROM planning_snapshot WHERE opd_id=$1`, [opdId]);
      } else {
        await this.jsRepo.manager.query(`DELETE FROM planning_snapshot`);
      }
      return;
    }
    if (opdId) {
      await this.jsRepo.manager.query(
        `DELETE FROM planning_snapshot WHERE planning_year_id=$1 AND opd_id=$2`,
        [pyId, opdId]
      );
    } else {
      await this.jsRepo.manager.query(`DELETE FROM planning_snapshot WHERE planning_year_id=$1`, [pyId]);
    }
  }

  // ------------------------------------------------------------------
  // v3.4: Urutan pengelompokan jabatan (admin — drag / naik-turun)
  // ------------------------------------------------------------------

  /** Semua grup jabatan sebuah OPD beserta urutan efektifnya (override atau Excel). */
  async listGroupOrder(opdId: string) {
    const rows: any[] = await this.jsRepo.manager.query(
      `SELECT COALESCE(js.grup_unit_id, js.unit_id)::text AS group_key,
              COALESCE(js.grup_unor_nama, gu.nama, '(Tanpa Unor)') AS nama,
              COALESCE(js.urut_grup, 999999) AS urut_default,
              CASE WHEN gu.nama = o.nama THEN 0 ELSE 1 END AS is_induk,
              COALESCE(gu.level, 0) AS unit_level
         FROM jabatan_satuan js
         LEFT JOIN unit gu ON gu.id = COALESCE(js.grup_unit_id, js.unit_id)
         JOIN opd o ON o.id = js.opd_id
         JOIN jabatan j ON j.id = js.jabatan_id
        WHERE js.opd_id = $1
        ORDER BY CASE WHEN gu.nama = o.nama THEN 0 ELSE 1 END,
                 COALESCE(gu.level, 0),
                 COALESCE(js.urut_grup, 999999),
                 js.no NULLS LAST,
                 j.nama`,
      [opdId]
    );
    const overrides: any[] = await this.jsRepo.manager.query(
      `SELECT group_key, urutan FROM planning_group_order WHERE opd_id=$1`,
      [opdId]
    );
    const ov = new Map(overrides.map((r) => [r.group_key as string, parseInt(r.urutan)]));

    const byKey = new Map<string, {
      groupKey: string;
      nama: string;
      jumlahJabatan: number;
      urutan: number | null;
      urutanDefault: number;
    }>();
    for (const r of rows) {
      const key = r.group_key as string;
      const cur = byKey.get(key);
      if (cur) {
        cur.jumlahJabatan++;
        continue;
      }
      byKey.set(key, {
        groupKey: key,
        nama: r.nama || '(Tanpa Unor)',
        jumlahJabatan: 1,
        urutan: ov.has(key) ? ov.get(key)! : null,
        urutanDefault: parseInt(r.urut_default) || 0,
      });
    }

    // `byKey` sudah terurut sesuai query (sama seperti urutan tabel). Sort stabil
    // hanya untuk mendahulukan grup yang punya override; sisanya mempertahankan
    // urutan kemunculan asli.
    const out = [...byKey.values()];
    out.sort((a, b) => {
      const ca = a.urutan === null ? 1 : 0;
      const cb = b.urutan === null ? 1 : 0;
      if (ca !== cb) return ca - cb;
      if (ca === 0) return a.urutan! - b.urutan!;
      return 0;
    });
    return out;
  }

  /** Simpan urutan baru. `orderedGroupKeys` harus berisi semua grup OPD (tanpa duplikat). */
  async saveGroupOrder(opdId: string, orderedGroupKeys: string[], userId?: string) {
    if (!opdId) throw new BadRequestException('OPD wajib dipilih');
    if (!Array.isArray(orderedGroupKeys) || orderedGroupKeys.length === 0) {
      throw new BadRequestException('Daftar urutan grup kosong');
    }
    if (new Set(orderedGroupKeys).size !== orderedGroupKeys.length) {
      throw new BadRequestException('Ada grup ganda dalam urutan');
    }

    const groups = await this.listGroupOrder(opdId);
    const valid = new Set(groups.map((g) => g.groupKey));
    const missing = groups.filter((g) => !orderedGroupKeys.includes(g.groupKey)).length;
    const extra = orderedGroupKeys.filter((k) => !valid.has(k)).length;
    if (missing || extra) {
      throw new BadRequestException(
        `Urutan grup tidak lengkap: ${missing} grup hilang, ${extra} grup tidak dikenal`
      );
    }

    const before = groups.map((g) => g.groupKey);
    const after = orderedGroupKeys;
    if (before.length === after.length && before.every((k, i) => k === after[i])) {
      return { ok: true, changed: 0 };
    }

    const namaByKey = new Map(groups.map((g) => [g.groupKey, g.nama]));
    await this.jsRepo.manager.transaction(async (tx) => {
      await tx.query(`DELETE FROM planning_group_order WHERE opd_id=$1`, [opdId]);
      for (let i = 0; i < after.length; i++) {
        await tx.query(
          `INSERT INTO planning_group_order (opd_id, group_key, group_nama, urutan, updated_by, updated_at)
           VALUES ($1,$2,$3,$4,$5,now())`,
          [opdId, after[i], namaByKey.get(after[i]) || null, i + 1, userId || null]
        );
      }
      await tx.query(
        `INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
         VALUES ($1,'reorderGroupOrder','planning_group_order',$2,$3::jsonb,$4::jsonb,now())`,
        [userId || null, opdId, JSON.stringify(before), JSON.stringify(after)]
      );
    });

    await this.invalidateSnapshot(null, opdId);
    return { ok: true, changed: 1, jumlahGrup: after.length };
  }

  /** Kembalikan urutan ke nilai asli Excel (hapus semua override OPD). */
  async resetGroupOrder(opdId: string, userId?: string) {
    if (!opdId) throw new BadRequestException('OPD wajib dipilih');
    const before = (await this.listGroupOrder(opdId))
      .filter((g) => g.urutan !== null)
      .map((g) => g.groupKey);
    if (!before.length) return { ok: true, changed: 0 };

    await this.jsRepo.manager.transaction(async (tx) => {
      await tx.query(`DELETE FROM planning_group_order WHERE opd_id=$1`, [opdId]);
      await tx.query(
        `INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
         VALUES ($1,'resetGroupOrder','planning_group_order',$2,$3::jsonb,$4::jsonb,now())`,
        [userId || null, opdId, JSON.stringify(before), JSON.stringify([])]
      );
    });

    await this.invalidateSnapshot(null, opdId);
    return { ok: true, changed: 1 };
  }

  // ------------------------------------------------------------------
  // Simpan
  // ------------------------------------------------------------------

  async saveCells(tahun: number, opdId: string, items: any[], userId: string, role: string) {
    const yearR: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!yearR.length) throw new BadRequestException('Tahun belum dibuat');
    const py = yearR[0];
    if (py.status === 'final') throw new ForbiddenException('Tahun sudah final');

    if (role === 'operator' && opdId) {
      const uo: any[] = await this.jsRepo.manager.query(
        `SELECT 1 FROM user_opd WHERE user_id=$1 AND opd_id=$2`,
        [userId, opdId]
      );
      if (!uo.length) throw new ForbiddenException('OPD tidak diizinkan');
    }

    // v2.6: preload ABK + bezetting ONCE (eliminates per-item bezetting queries).
    // v2.7: pakai VIEW js_bezetting (single source of truth)
    const metaRows: any[] = await this.jsRepo.manager.query(
      `SELECT v.jabatan_satuan_id AS id, js.abk, v.bezetting_total AS bez_total
       FROM js_bezetting v
       JOIN jabatan_satuan js ON js.id = v.jabatan_satuan_id
       WHERE v.opd_id = $1`,
      [opdId]
    );
    const abkMap = new Map<string, number>();
    for (const r of metaRows) {
      abkMap.set(r.id, parseInt(r.abk) || 0);
    }

    let saved = 0,
      failed = 0;
    for (const it of items) {
      try {
        if (it.tahunTarget !== undefined && (it.pensiun !== undefined || it.kebutuhan !== undefined)) {
          const abkVal = abkMap.get(it.jabatanSatuanId) || 0;
          const pensiunVal = it.pensiun !== undefined ? Math.min(Math.max(0, parseInt(it.pensiun) || 0), abkVal) : null;
          
          let kebutuhanVal: number | null;
          if (it.kebutuhan !== undefined) {
            // Manual override oleh user
            kebutuhanVal = Math.min(Math.max(0, parseInt(it.kebutuhan) || 0), abkVal);
          } else if (it.pensiun !== undefined) {
            // Auto-calc: hitung kebutuhan kumulatif dari DB (pensiun tahun-tahun sebelumnya + yang baru)
            const allPensiun: any[] = await this.jsRepo.manager.query(
              `SELECT tahun_target, pensiun FROM planning_cell 
               WHERE planning_year_id=$1 AND jabatan_satuan_id=$2
               ORDER BY tahun_target`,
              [py.id, it.jabatanSatuanId]
            );
            // Bezetting total dari view
            const bezRow: any[] = await this.jsRepo.manager.query(
              `SELECT COALESCE(bezetting_total, 0) AS bez FROM js_bezetting WHERE jabatan_satuan_id=$1`,
              [it.jabatanSatuanId]
            );
            const bezTotal = parseInt(bezRow[0]?.bez) || 0;
            
            // Hitung akumulasi pensiun sampai tahun target (termasuk yang baru dikirim)
            let akumPensiun = 0;
            for (const p of allPensiun) {
              const tahunP = parseInt(p.tahun_target);
              if (tahunP > it.tahunTarget) break;
              const val = (tahunP === it.tahunTarget && pensiunVal !== null) ? pensiunVal : (parseInt(p.pensiun) || 0);
              akumPensiun += val;
            }
            const staff = Math.max(0, bezTotal - akumPensiun);
            const need = Math.max(0, abkVal - staff);
            kebutuhanVal = Math.min(need, abkVal);
          } else {
            kebutuhanVal = null;
          }

          await this.jsRepo.manager.query(
            `INSERT INTO planning_cell(
                planning_year_id, jabatan_satuan_id, tahun_target,
                pensiun, kebutuhan, prioritas, source, pensiun_source, kebutuhan_source, updated_by
              )
              VALUES($1,$2,$3,
                COALESCE($4, 0), COALESCE($5, 0), $6, 'manual',
                CASE WHEN $4 IS NULL THEN 'sistem' ELSE 'manual' END,
                CASE WHEN $5 IS NULL THEN 'sistem' ELSE 'manual' END,
                $7
              )
              ON CONFLICT (planning_year_id, jabatan_satuan_id, tahun_target) DO UPDATE SET
                pensiun = COALESCE($4, planning_cell.pensiun),
                kebutuhan = COALESCE($5, planning_cell.kebutuhan),
                pensiun_source = CASE WHEN $4 IS NULL THEN planning_cell.pensiun_source ELSE 'manual' END,
                kebutuhan_source = CASE WHEN $5 IS NULL THEN planning_cell.kebutuhan_source ELSE 'manual' END,
                source = CASE WHEN $4 IS NULL AND $5 IS NULL THEN planning_cell.source ELSE 'manual' END,
                updated_by = $7, updated_at = now()`,
            [py.id, it.jabatanSatuanId, it.tahunTarget, pensiunVal, kebutuhanVal, it.prioritas ?? null, userId]
          );
        }

        if (it.prioritas !== undefined && it.jabatanSatuanId) {
          await this.jsRepo.manager.query(
            `INSERT INTO planning_prioritas(planning_year_id, jabatan_satuan_id, prioritas)
             VALUES($1,$2,$3)
             ON CONFLICT (planning_year_id, jabatan_satuan_id)
             DO UPDATE SET prioritas=$3`,
            [py.id, it.jabatanSatuanId, it.prioritas === null ? null : it.prioritas]
          );
        }
        saved++;
      } catch {
        failed++;
      }
    }

    // Manual save → snapshot per OPD stale
    if (saved > 0) await this.invalidateSnapshot(py.id, opdId);

    return { saved, failed, message: failed === 0 ? 'Tersimpan' : `${failed} gagal` };
  }

  async lockOpd(tahun: number, opdId: string, userId: string) {
    const yearR: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!yearR.length) throw new BadRequestException('Tahun belum dibuat');
    await this.jsRepo.manager.query(
      `INSERT INTO planning_lock(planning_year_id, opd_id, locked_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,
      [yearR[0].id, opdId, userId]
    );
    // v3.2: lock mengubah status tampilan → invalidasi snapshot OPD ini
    await this.invalidateSnapshot(yearR[0].id, opdId);
    return { ok: true };
  }

  async unlockOpd(tahun: number, opdId: string, _userId: string) {
    const yearR: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!yearR.length) return { ok: true };
    await this.jsRepo.manager.query(
      `DELETE FROM planning_lock WHERE planning_year_id=$1 AND opd_id=$2`,
      [yearR[0].id, opdId]
    );
    await this.invalidateSnapshot(yearR[0].id, opdId);
    return { ok: true };
  }

  async saveAbk(jabatanSatuanId: string, abk: number): Promise<{ ok: boolean; abk: number }> {
    if (!Number.isInteger(abk) || abk < 0) {
      throw new BadRequestException('ABK harus bilangan bulat >= 0');
    }
    const updated: any[] = await this.jsRepo.manager.query(
      `UPDATE jabatan_satuan SET abk=$2 WHERE id=$1 RETURNING abk`,
      [jabatanSatuanId, abk]
    );
    if (!updated.length) throw new BadRequestException('Jabatan satuan tidak ditemukan');
    const newAbk = parseInt(updated[0].abk) || abk;
    await this.invalidateSnapshot(null, undefined); // abk change invalidates global
    return { ok: true, abk: newAbk };
  }

  /**
   * v2.3: Bulk edit ABK per jabatan_satuan (admin-only).
   * 1 transaksi untuk N baris.
   */
  async saveAbkBulk(items: { jabatanSatuanId: string; abk: number }[]): Promise<{ saved: number; failed: number; errors: string[] }> {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('items tidak boleh kosong');
    }
    const errors: string[] = [];
    const valid = items.filter((it) => {
      if (!it || !it.jabatanSatuanId || it.abk === undefined || !Number.isInteger(it.abk) || it.abk < 0) {
        errors.push(`item invalid: ${JSON.stringify(it)}`);
        return false;
      }
      return true;
    });
    if (!valid.length) return { saved: 0, failed: items.length, errors };

    // v3.2: 1 UPDATE untuk N baris (dulu 1 query per baris).
    const ids = valid.map((it) => it.jabatanSatuanId);
    const abks = valid.map((it) => it.abk);
    const updated: any[] = await this.jsRepo.manager.query(
      `UPDATE jabatan_satuan js SET abk = v.abk
         FROM unnest($1::uuid[], $2::int[]) AS v(id, abk)
        WHERE js.id = v.id
        RETURNING js.id`,
      [ids, abks]
    );
    const found = new Set(updated.map((r) => r.id));
    for (const it of valid) if (!found.has(it.jabatanSatuanId)) errors.push(`jabatanSatuanId tidak ditemukan: ${it.jabatanSatuanId}`);
    const saved = updated.length;
    if (saved > 0) await this.invalidateSnapshot(null, undefined);
    return { saved, failed: items.length - saved, errors };
  }

  async finalize(tahun: number, _userId: string) {
    const yearR: any[] = await this.jsRepo.manager.query(`SELECT id FROM planning_year WHERE tahun=$1`, [tahun]);
    await this.jsRepo.manager.query(`UPDATE planning_year SET status='final' WHERE tahun=$1`, [tahun]);
    // v3.2: status final mengubah seluruh tampilan → invalidasi semua snapshot tahun ini
    if (yearR[0]?.id) await this.invalidateSnapshot(yearR[0].id);
    return { ok: true };
  }

  // --- Mapping Manual ---

  /** v3.0: Opsi slot ringan untuk dropdown — tanpa mengunduh seluruh detail. */
  async getSlotOptions(opdId: string, q?: string, limit = 50) {
    if (!opdId || opdId === 'all') return [];
    const params: any[] = [opdId];
    let where = `js.opd_id = $1`;
    if (q && q.trim()) {
      params.push(`%${q.trim().toUpperCase()}%`);
      where += ` AND (upper(j.nama) LIKE $2 OR upper(u.nama) LIKE $2)`;
    }
    params.push(limit);
    const rows: any[] = await this.jsRepo.manager.query(
      `SELECT js.id AS jabatan_satuan_id, j.nama AS jabatan, u.nama AS unit,
              j.jenis, js.abk, js.no
         FROM jabatan_satuan js
         JOIN jabatan j ON j.id = js.jabatan_id
         LEFT JOIN unit u ON u.id = COALESCE(js.grup_unit_id, js.unit_id)
        WHERE ${where}
        ORDER BY js.no NULLS LAST, j.nama
        LIMIT $${params.length}`,
      params
    );
    return rows;
  }

  /**
   * List ASN yang belum mapping. Filter:
   * - `opdId` = 'all' / undefined → semua OPD
   * - `unitFilter` = 'all' (default) / 'unmapped' (hanya ASN yang belum punya unit di DB)
   */
  async listMappingManual(opdId?: string, includeAuto = false, unitFilter: 'all' | 'unmapped' = 'all') {
    const baseWhere = includeAuto
      ? `a.mapping_status IN ('unlinked','review','exception','unmapped')`
      : `(a.jabatan_satuan_id IS NULL OR a.mapping_status IN ('review','unlinked','exception','unmapped'))`;

    const unitClause =
      unitFilter === 'unmapped' ? `AND a.unit_id IS NULL` : '';

    if (opdId && opdId !== 'all') {
      const rows = await this.asnRepo.manager.query(
        `SELECT a.nip, a.nama, a.jenis, a.jabatan_nama, a.unor_nama,
                o.nama AS opd_name, u.nama AS unit_name, a.unit_id,
                a.mapping_status, a.match_source, a.match_confidence,
                js.id AS jabatan_satuan_id, j.nama AS jabatan_satuan_nama
         FROM asn a
         LEFT JOIN unit u ON u.id = a.unit_id
         LEFT JOIN opd o ON o.id = u.opd_id
         LEFT JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
         LEFT JOIN jabatan j ON j.id = js.jabatan_id
         WHERE ${baseWhere}
           AND (o.id = $1 OR (o.id IS NULL AND a.unit_id IS NULL))
           ${unitClause}
         ORDER BY a.jabatan_nama, a.nip`,
        [opdId]
      );
      return rows;
    }

    // 'all' atau undefined → semua OPD
    const rows = await this.asnRepo.manager.query(
      `SELECT a.nip, a.nama, a.jenis, a.jabatan_nama, a.unor_nama,
              o.nama AS opd_name, u.nama AS unit_name, a.unit_id,
              a.mapping_status, a.match_source, a.match_confidence,
              js.id AS jabatan_satuan_id, j.nama AS jabatan_satuan_nama
       FROM asn a
       LEFT JOIN unit u ON u.id = a.unit_id
       LEFT JOIN opd o ON o.id = u.opd_id
       LEFT JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
       LEFT JOIN jabatan j ON j.id = js.jabatan_id
       WHERE ${baseWhere}
         ${unitClause}
       ORDER BY o.nama, a.jabatan_nama, a.nip`
    );
    return rows;
  }

  /** v2.9: Linked ASN per OPD — untuk tab "Terpetakan" di MappingManualPage (audit/pindah slot). */
  async listMappingLinked(opdId?: string) {
    const base = `SELECT a.nip, a.nama, a.jenis,
                 j.nama AS slot_jabatan, o.nama AS opd_name, u.nama AS unit_name,
                 a.mapping_status, a.match_source, a.match_confidence,
                 js.id AS jabatan_satuan_id, js.abk AS slot_abk,
                 COALESCE(v.bezetting_total, 0) AS slot_bez
          FROM asn a
          JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
          JOIN jabatan j ON j.id = js.jabatan_id
          JOIN unit u ON u.id = js.unit_id
          JOIN opd o ON o.id = u.opd_id
          LEFT JOIN js_bezetting v ON v.jabatan_satuan_id = js.id`;
    if (opdId) {
      const rows = await this.asnRepo.manager.query(
        `${base} WHERE o.id = $1 ORDER BY o.nama, j.nama, a.nip`,
        [opdId]
      );
      return rows;
    }
    const rows = await this.asnRepo.manager.query(
      `${base} ORDER BY o.nama, j.nama, a.nip`
    );
    return rows;
  }

  /** v2.8: Manual mapping — assign ASN to a specific slot. */
  async setJabatanSatuanManual(asnNip: string, jabatanSatuanId: string, userId: string, confirmOverAbk = false) {
    const slot: any[] = await this.jsRepo.manager.query(
      `SELECT js.id, js.opd_id, js.abk, j.nama AS jabatan, j.jenis,
              COALESCE(v.bezetting_total, 0) AS bezetting
       FROM jabatan_satuan js
       JOIN jabatan j ON j.id = js.jabatan_id
       LEFT JOIN js_bezetting v ON v.jabatan_satuan_id = js.id
       WHERE js.id = $1`,
      [jabatanSatuanId]
    );
    if (!slot.length) return { ok: false, error: 'Slot jabatan tidak ditemukan' };
    const s = slot[0];

    // Validasi: struktural cap = 1
    const bezNow = parseInt(s.bezetting) || 0;
    const abkNow = parseInt(s.abk) || 0;
    if (s.jenis === 'Struktural' && bezNow >= 1) {
      return { ok: false, error: 'Slot struktural sudah terisi (1 ASN). Tidak boleh melebihi 1.' };
    }

    // Validasi: over ABK — peringatan + konfirmasi
    if (abkNow > 0 && bezNow >= abkNow && !confirmOverAbk) {
      return {
        ok: false,
        code: 'OVER_ABK',
        error: `Slot sudah penuh (bezetting ${bezNow} >= ABK ${abkNow}). Konfirmasi untuk tetap simpan.`,
      };
    }

    const upd = await this.asnRepo.manager.query(
      `UPDATE asn SET jabatan_satuan_id = $1, mapping_status = 'linked',
           match_source = 'manual', match_confidence = 100,
           updated_at = now() WHERE nip = $2 RETURNING nip,
           (SELECT COALESCE(jabatan_satuan_id::text,'') FROM asn a2 WHERE a2.nip = $2)`,
      [jabatanSatuanId, asnNip]
    );
    if (!upd || upd.length === 0) return { ok: false, error: 'ASN tidak ditemukan' };
    const oldJs = upd[0][Object.keys(upd[0])[1]] ?? null;

    // Hapus dari antrean mapping_manual (table legacy)
    await this.asnRepo.manager.query(
      `DELETE FROM mapping_manual WHERE asn_nip = $1`,
      [asnNip]
    );

    // Audit log
    const overAbkNow = abkNow > 0 && bezNow >= abkNow;
    await this.asnRepo.manager.query(
      `INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
       VALUES ($1, 'manualAssign', 'asn', $2,
               jsonb_build_object('jabatan_satuan_id', $3::text),
               jsonb_build_object('jabatan_satuan_id', $4::text, 'over_abk', $5::boolean),
               now())`,
      [userId, asnNip, oldJs, jabatanSatuanId, overAbkNow]
    );

    await this.invalidateSnapshot(null, undefined);
    return { ok: true };
  }

  /** v2.8: Unassign ASN from slot — set to review for re-verification. */
  async unassignManual(asnNip: string, userId: string) {
    const upd = await this.asnRepo.manager.query(
      `UPDATE asn SET jabatan_satuan_id = NULL, mapping_status = 'review',
           match_source = NULL, match_confidence = NULL,
           updated_at = now() WHERE nip = $1 RETURNING nip, jabatan_satuan_id AS old_js`,
      [asnNip]
    );
    if (!upd || upd.length === 0) return { ok: false, error: 'ASN tidak ditemukan' };
    // Audit log
    const oldJs: string | null = upd[0].old_js || null;
    await this.asnRepo.manager.query(
      `INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
       VALUES ($1, 'manualUnassign', 'asn', $2,
               jsonb_build_object('jabatan_satuan_id', $3::text),
               jsonb_build_object('mapping_status', 'review'),
               now())`,
      [userId, asnNip, oldJs]
    );
    await this.invalidateSnapshot(null, undefined);
    return { ok: true };
  }

  /** v2.8: Get candidates for an ASN — ranked by ID matching + unit fit. */
  async getCandidatesForAsn(asnNip: string, limit = 10) {
    const asn: any[] = await this.asnRepo.manager.query(
      `SELECT a.nip, a.jabatan_simeg_id, a.unor_simeg_id, a.unorinduk_simeg_id,
              a.jabatan_nama, a.unit_id, u.opd_id, a.mapping_status,
              j.nama AS jabatan_master_name
       FROM asn a
       LEFT JOIN unit u ON u.id = a.unit_id
       LEFT JOIN jabatan j ON j.id = (
         SELECT j2.id FROM jabatan j2
         WHERE upper(regexp_replace(j2.nama,'[^A-Za-z0-9]','','g')) = 
               upper(regexp_replace(coalesce(a.jabatan_nama,''),'[^A-Za-z0-9]','','g'))
         LIMIT 1
       )
       WHERE a.nip = $1`,
      [asnNip]
    );
    if (!asn.length) return [];
    const a = asn[0];
    const opdId = a.opd_id;
    if (!opdId) return [];

    // Candidates: slots in the same OPD with matching jabatan ID or name
    const sql = `
      SELECT js.id, j.nama AS jabatan, j.jenis AS jenis_jabatan, js.abk,
             js.slot_source, COALESCE(v.bezetting_total, 0) AS bezetting,
             u.nama AS unit_name,
             CASE
               WHEN upper(coalesce(js.simeg_jabatan_id,'')) = $2 THEN 45
               ELSE 0
             END +
             CASE
               WHEN upper(coalesce(js.simeg_unor_id,'')) = $3 OR
                    upper(coalesce(js.simeg_unor_id,'')) = $4 OR
                    upper(coalesce(js.simeg_unorinduk_id,'')) = $4 THEN 30
               WHEN upper(coalesce(js.simeg_unor_id,'')) = $4 THEN 25
               ELSE 0
             END +
             CASE
               WHEN js.unit_id = $5 THEN 18
               ELSE 0
             END +
             CASE
               WHEN (js.abk - COALESCE(v.bezetting_total,0)) > 0 THEN 5
               ELSE -5
             END +
             CASE
               WHEN js.slot_source = 'peta' THEN 3
               ELSE 0
             END AS score,
             CASE
               WHEN upper(coalesce(js.simeg_jabatan_id,'')) = $2 AND
                    (upper(coalesce(js.simeg_unor_id,'')) = $3 OR
                     upper(coalesce(js.simeg_unor_id,'')) = $4 OR
                     upper(coalesce(js.simeg_unorinduk_id,'')) = $4)
               THEN 'jabatan ID + unor/induk ID cocok'
               WHEN upper(coalesce(js.simeg_jabatan_id,'')) = $2
               THEN 'jabatan ID cocok'
               ELSE 'nama jabatan cocok'
             END AS alasan
       FROM jabatan_satuan js
       JOIN jabatan j ON j.id = js.jabatan_id
       JOIN unit u ON u.id = js.unit_id
       LEFT JOIN js_bezetting v ON v.jabatan_satuan_id = js.id
       WHERE js.opd_id = $1
         AND (
           upper(coalesce(js.simeg_jabatan_id,'')) = $2
           OR upper(regexp_replace(j.nama,'[^A-Za-z0-9]','','g')) = 
              upper(regexp_replace(coalesce($6,''),'[^A-Za-z0-9]','','g'))
         )
       ORDER BY score DESC, js.abk ASC
       LIMIT $7
    `;
    const rows: any[] = await this.jsRepo.manager.query(
      sql,
      [
        opdId,
        a.jabatan_simeg_id || '',
        a.unor_simeg_id || '',
        a.unorinduk_simeg_id || '',
        a.unit_id || '',
        a.jabatan_nama || '',
        limit,
      ]
    );
    return rows.map((r) => ({
      ...r,
      score: Math.max(0, Math.min(100, parseInt(r.score) || 0)),
      sisa_formasi: Math.max(0, parseInt(r.abk) - parseInt(r.bezetting)),
    }));
  }

  /** v2.8: Bulk assign — multiple ASN to the same slot in one transaction. */
  async assignBulk(items: { nip: string; jabatanSatuanId: string }[], userId?: string, confirmOverAbk = false) {
    if (!Array.isArray(items) || items.length === 0) return { ok: false, error: 'items kosong' };
    let ok = 0, fail = 0;
    const failReasons: string[] = [];
    for (const it of items) {
      if (!it.nip || !it.jabatanSatuanId) { fail++; failReasons.push(`nip/slot kosong`); continue; }
      const r = await this.setJabatanSatuanManual(it.nip, it.jabatanSatuanId, userId || '', confirmOverAbk);
      if (r.ok) ok++;
      else { fail++; failReasons.push(`${it.nip}: ${r.error || r.code || 'gagal'}`); }
    }
    await this.invalidateSnapshot(null, undefined);
    return { ok: true, saved: ok, failed: fail, failReasons: failReasons.slice(0, 10) };
  }

  /** v2.8: Summary stats for dashboard. */
  async mappingSummary() {
    const [totalR, linkedR, unlinkedR, autoR, reviewR, exceptionR] = await Promise.all([
      this.asnRepo.manager.query(`SELECT count(*)::int c FROM asn`),
      this.asnRepo.manager.query(`SELECT count(*)::int c FROM asn WHERE jabatan_satuan_id IS NOT NULL`),
      this.asnRepo.manager.query(`SELECT count(*)::int c FROM asn WHERE jabatan_satuan_id IS NULL`),
      this.asnRepo.manager.query(`SELECT count(*)::int c FROM asn WHERE mapping_status='auto'`),
      this.asnRepo.manager.query(`SELECT count(*)::int c FROM asn WHERE mapping_status='review'`),
      this.asnRepo.manager.query(`SELECT count(*)::int c FROM asn WHERE mapping_status='exception'`),
    ]);
    const total = totalR[0]?.c || 0;
    const linked = linkedR[0]?.c || 0;
    const unlinked = unlinkedR[0]?.c || 0;
    const auto = autoR[0]?.c || 0;
    const review = reviewR[0]?.c || 0;
    const exception = exceptionR[0]?.c || 0;
    return {
      total,
      linked,
      unlinked,
      auto,
      review,
      exception,
      coverage: total > 0 ? Math.round((linked / total) * 1000) / 10 : 0,
      perJenis: await this.asnRepo.manager.query(
        `SELECT jenis, count(*)::int total,
                count(*) FILTER (WHERE jabatan_satuan_id IS NOT NULL) linked,
                count(*) FILTER (WHERE mapping_status IN ('review','unmapped','exception','unlinked')) unlinked
         FROM asn GROUP BY jenis ORDER BY jenis`
      ),
      perOpd: await this.asnRepo.manager.query(
        `SELECT o.nama AS opd,
                count(*) FILTER (WHERE a.jabatan_satuan_id IS NULL OR a.mapping_status IN ('review','exception','unmapped','unlinked')) unlinked
         FROM asn a
         LEFT JOIN unit u ON u.id = a.unit_id
         LEFT JOIN opd o ON o.id = u.opd_id
         WHERE a.jabatan_satuan_id IS NULL OR a.mapping_status IN ('review','exception','unmapped','unlinked')
         GROUP BY o.nama
         ORDER BY unlinked DESC
         LIMIT 15`
      ),
    };
  }

  /**
   * Hapus satu slot jabatan_satuan (admin-only).
   * - ASN yang masih terpetakan ke slot ini dilepas menjadi review.
   * - Data perencanaan terkait (planning_cell, planning_prioritas) ikut dihapus.
   * - Jika tidak ada lagi jabatan_satuan lain yang mereferensikan unit terkait,
   *   unit kosong (grup/unit leaf) ikut dihapus.
   */
  /** Daftar master jabatan untuk form Tambah Jabatan. */
  async listJabatanMaster(q?: string) {
    const cari = String(q || '').trim();
    const rows: any[] = await this.jsRepo.manager.query(
      `SELECT id, kode, nama, kelas, jenis
         FROM jabatan
        ${cari ? 'WHERE nama ILIKE $1' : ''}
        ORDER BY nama ASC
        LIMIT 500`,
      cari ? [`%${cari}%`] : []
    );
    return rows;
  }

  /** Buat jabatan satuan baru beserta 5 tahun planning_cell (admin-only). */
  async createJabatanSatuan(
    tahun: number,
    body: {
      opdId: string; unitId: string; jabatanId: string;
      abk: number; pensiun?: number[]; kebutuhan?: number[];
      prioritas?: number | null;
    },
    userId: string,
  ) {
    const yearR: any[] = await this.jsRepo.manager.query(
      `SELECT id FROM planning_year WHERE tahun=$1`, [tahun]
    );
    if (!yearR.length) throw new BadRequestException('Tahun belum dibuat');
    const pyId = yearR[0].id;

    const unitR: any[] = await this.jsRepo.manager.query(
      `SELECT id, nama, opd_id FROM unit WHERE id=$1`, [body.unitId]
    );
    if (!unitR.length || unitR[0].opd_id !== body.opdId) {
      throw new BadRequestException('Unit tidak valid untuk OPD ini');
    }
    const jabR: any[] = await this.jsRepo.manager.query(
      `SELECT id, nama FROM jabatan WHERE id=$1`, [body.jabatanId]
    );
    if (!jabR.length) throw new BadRequestException('Jabatan tidak ditemukan');

    const dup: any[] = await this.jsRepo.manager.query(
      `SELECT id FROM jabatan_satuan
        WHERE opd_id=$1 AND unit_id=$2 AND jabatan_id=$3`,
      [body.opdId, body.unitId, body.jabatanId]
    );
    if (dup.length) throw new ConflictException('Jabatan pada unit ini sudah ada');

    const maxR: any[] = await this.jsRepo.manager.query(
      `SELECT COALESCE(MAX(no), 0)::int AS n FROM jabatan_satuan WHERE opd_id=$1`,
      [body.opdId]
    );
    const no = (parseInt(maxR[0]?.n) || 0) + 1;

    const ins: any[] = await this.jsRepo.manager.query(
      `INSERT INTO jabatan_satuan
         (jabatan_id, unit_id, opd_id, abk, no, grup_unit_id, grup_unor_nama,
          slot_source, slot_status, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$2,$6,'manual','active',now(),now())
       RETURNING id`,
      [body.jabatanId, body.unitId, body.opdId, Number(body.abk) || 0, no, unitR[0].nama]
    );
    const jsid = ins[0].id;

    for (let i = 0; i < 5; i++) {
      await this.jsRepo.manager.query(
        `INSERT INTO planning_cell
           (planning_year_id, jabatan_satuan_id, tahun_target,
            pensiun, kebutuhan, prioritas, source, pensiun_source, kebutuhan_source, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,'manual','manual','manual',$7)
         ON CONFLICT (planning_year_id, jabatan_satuan_id, tahun_target) DO NOTHING`,
        [
          pyId, jsid, tahun + i,
          Number(body.pensiun?.[i]) || 0,
          Number(body.kebutuhan?.[i]) || 0,
          i === 0 ? (body.prioritas ?? null) : null,
          userId,
        ]
      );
    }

    await this.jsRepo.manager.query(
      `INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
       VALUES ($1, 'createJabatanSatuan', 'jabatan_satuan', $2,
               '{}'::jsonb,
               jsonb_build_object('opd_id', $3::text, 'unit_id', $4::text,
                                  'jabatan_id', $5::text, 'abk', $6::int),
               now())`,
      [userId, jsid, body.opdId, body.unitId, body.jabatanId, Number(body.abk) || 0]
    );

    await this.invalidateSnapshot(pyId, body.opdId);
    return { id: jsid, no, jabatan: jabR[0].nama, unit: unitR[0].nama };
  }

  async deleteJabatanSatuan(jabatanSatuanId: string, userId: string) {
    const js: any[] = await this.jsRepo.manager.query(
      `SELECT id, opd_id, unit_id, grup_unit_id, jabatan_id, abk, no, is_auto, keterangan
       FROM jabatan_satuan WHERE id=$1`,
      [jabatanSatuanId]
    );
    if (!js.length) throw new BadRequestException('Jabatan satuan tidak ditemukan');
    const row = js[0];

    // 1) Lepas ASN yang masih menempati slot ini -> status review
    const asnCountR: any[] = await this.asnRepo.manager.query(
      `UPDATE asn
       SET jabatan_satuan_id = NULL,
           mapping_status = 'review',
           match_source = NULL,
           match_confidence = NULL,
           updated_at = now()
       WHERE jabatan_satuan_id = $1
       RETURNING nip`,
      [jabatanSatuanId]
    );
    const asnUnlinked = asnCountR.length;

    // 2) Hapus data perencanaan terkait slot ini
    await this.jsRepo.manager.query(
      `DELETE FROM planning_cell WHERE jabatan_satuan_id = $1`,
      [jabatanSatuanId]
    );
    await this.jsRepo.manager.query(
      `DELETE FROM planning_prioritas WHERE jabatan_satuan_id = $1`,
      [jabatanSatuanId]
    );

    // 3) Hapus slot
    await this.jsRepo.manager.query(`DELETE FROM jabatan_satuan WHERE id=$1`, [jabatanSatuanId]);

    // 4) Bersihkan unit/kelompok yang sudah tidak dipakai lagi
    const candidateUnitIds = [row.unit_id, row.grup_unit_id].filter(
      (id: string | null): id is string => !!id
    );
    const uniqueUnitIds = [...new Set(candidateUnitIds)];
    for (const unitId of uniqueUnitIds) {
      const remaining: any[] = await this.jsRepo.manager.query(
        `SELECT 1
         FROM (
           SELECT 1 FROM jabatan_satuan WHERE unit_id = $1
           UNION
           SELECT 1 FROM jabatan_satuan WHERE grup_unit_id = $1
         ) t
         LIMIT 1`,
        [unitId]
      );
      if (remaining.length === 0) {
        const unitRow: any[] = await this.unitRepo.manager.query(
          `SELECT id, opd_id, parent_id FROM unit WHERE id=$1`,
          [unitId]
        );
        if (unitRow.length === 0) continue;
        // Jangan hapus unit yang masih menjadi grup/unit untuk ASN atau menjadi parent unit anak
        const parentRefs: any[] = await this.unitRepo.manager.query(
          `SELECT 1 FROM unit WHERE parent_id = $1 LIMIT 1`,
          [unitId]
        );
        const asnRefs: any[] = await this.asnRepo.manager.query(
          `SELECT 1 FROM asn WHERE unit_id = $1 LIMIT 1`,
          [unitId]
        );
        if (parentRefs.length === 0 && asnRefs.length === 0) {
          await this.unitRepo.manager.query(`DELETE FROM unit WHERE id=$1`, [unitId]);
        }
      }
    }

    // 5) Audit log
    await this.asnRepo.manager.query(
      `INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
       VALUES ($1, 'deleteJabatanSatuan', 'jabatan_satuan', $2,
               jsonb_build_object(
                 'jabatan_satuan_id', $3::text,
                 'jabatan_id', $4::text,
                 'opd_id', $5::text,
                 'unit_id', $6::text,
                 'grup_unit_id', $7::text,
                 'abk', $8::int,
                 'no', $9::int,
                 'is_auto', $10::boolean,
                 'keterangan', $11::text,
                 'asn_unlinked', $12::int
               ),
               jsonb_build_object('deleted', true),
               now())`,
      [
        userId,
        jabatanSatuanId,
        jabatanSatuanId,
        row.jabatan_id,
        row.opd_id,
        row.unit_id,
        row.grup_unit_id,
        row.abk,
        row.no,
        row.is_auto === true,
        row.keterangan,
        asnUnlinked,
      ]
    );

    // 6) Snapshot stale
    await this.invalidateSnapshot(null, undefined);

    return { ok: true, asnUnlinked };
  }

  /** v2.9: Detail ASN per slot — digunakan modal klik bezetting di tabel perencanaan. */
  async getSlotAsn(jabatanSatuanId: string, opdIds?: string[]) {
    // Validasi akses OPD
    if (opdIds && opdIds.length > 0) {
      const row: any[] = await this.jsRepo.manager.query(
        `SELECT id, opd_id FROM jabatan_satuan WHERE id=$1`, [jabatanSatuanId]
      );
      if (!row.length || !opdIds.includes(row[0].opd_id)) {
        throw new ForbiddenException('Akses diluar OPD Anda');
      }
    }
    const slot: any[] = await this.jsRepo.manager.query(
      `SELECT js.id, js.opd_id, js.no, js.abk, j.nama AS jabatan, j.jenis, j.kelas,
              u.nama AS unit, COALESCE(v.bezetting_total,0) AS bezetting_total,
              COALESCE(v.bezetting_pns,0) AS pns, COALESCE(v.bezetting_cpns,0) AS cpns, COALESCE(v.bezetting_pppk,0) AS pppk,
              js.is_auto
       FROM jabatan_satuan js
       JOIN jabatan j ON j.id = js.jabatan_id
       JOIN unit u ON u.id = js.unit_id
       LEFT JOIN js_bezetting v ON v.jabatan_satuan_id = js.id
       WHERE js.id = $1`,
      [jabatanSatuanId]
    );
    if (!slot.length) return null;
    const s = slot[0];
    const asnRows: any[] = await this.asnRepo.manager.query(
      `SELECT a.nip, a.nama, a.jenis, a.jabatan_nama, a.unor_nama, a.mapping_status,
              a.match_source, a.updated_at
       FROM asn a
       WHERE a.jabatan_satuan_id = $1
       ORDER BY a.jenis DESC, a.nama ASC, a.nip ASC`,
      [jabatanSatuanId]
    );
    return { slot: s, asn: asnRows, total_asn: asnRows.length };
  }


  // ------------------------------------------------------------------
  // v3.5: baris laporan PERNCANAAN (semua / subset OPD, tanpa snapshot)
  // ------------------------------------------------------------------
  async getReportRows(tahun: number, opdIds?: string[]) {
    const yearR: any[] = await this.jsRepo.manager.query(
      `SELECT id FROM planning_year WHERE tahun=$1`, [tahun]
    );
    if (!yearR.length) throw new BadRequestException('Tahun belum dibuat');
    const pyId = yearR[0].id;
    const tahunKolom = [tahun, tahun + 1, tahun + 2, tahun + 3, tahun + 4];

    const singleOpd = opdIds?.length === 1 ? opdIds[0] : undefined;
    const bez = await this.bezettingMap(singleOpd);
    const useFilter = !!opdIds && opdIds.length > 0;

    const baseSql = `SELECT js.id AS jsid, js.opd_id, o.nama AS opd_name,
                            COALESCE(js.grup_unor_nama, gu.nama, '(Tanpa Unor)') AS unit,
                            j.nama AS jabatan, js.abk, js.no AS urutan,
                            js.unit_id AS unit_id, js.is_auto AS is_auto,
                            CASE WHEN upper(btrim(COALESCE(js.grup_unor_nama, gu.nama, ''))) = upper(btrim(o.nama)) THEN TRUE ELSE FALSE END AS is_opd,
                            COALESCE(js.grup_unit_id, js.unit_id)::text AS group_key,
                            COALESCE(js.urut_grup, 999999) AS urut_grup,
                            go.urutan AS group_urutan
                     FROM jabatan_satuan js
                     LEFT JOIN unit gu ON gu.id=COALESCE(js.grup_unit_id, js.unit_id)
                     JOIN jabatan j ON j.id=js.jabatan_id
                     JOIN opd o ON o.id=js.opd_id
                     LEFT JOIN planning_group_order go
                       ON go.opd_id=js.opd_id
                      AND go.group_key=COALESCE(js.grup_unit_id, js.unit_id)::text
                     ${useFilter ? 'WHERE js.opd_id = ANY($1::uuid[])' : ''}
                     ORDER BY ${
                        useFilter
                          ? ''
                          : `CASE WHEN o.unor_induk = o.nama THEN 0 ELSE 1 END ASC,
                             o.nama ASC,`
                      } ${PLANNING_GROUP_ORDER_SQL}`;
    const rows: any[] = await this.jsRepo.manager.query(baseSql, useFilter ? [opdIds] : []);

    const cells: any[] = await this.jsRepo.manager.query(
      `SELECT jabatan_satuan_id, tahun_target, kebutuhan
         FROM planning_cell
        WHERE planning_year_id=$1
          AND jabatan_satuan_id IN
            (SELECT id FROM jabatan_satuan ${useFilter ? 'WHERE opd_id = ANY($2::uuid[])' : ''})`,
      useFilter ? [pyId, opdIds] : [pyId]
    );
    const cellMap = new Map<string, Record<number, number>>();
    for (const c of cells) {
      if (!cellMap.has(c.jabatan_satuan_id)) cellMap.set(c.jabatan_satuan_id, {});
      cellMap.get(c.jabatan_satuan_id)![parseInt(c.tahun_target)] = parseInt(c.kebutuhan) || 0;
    }

    const pensiunMap = await this.pensiunByYear(singleOpd || '', tahunKolom, bez.map);

    const flat = rows.map((r) => {
      const b = bez.map.get(r.jsid) || { cpns: 0, pns: 0, pppk: 0, total: 0 };
      const abk = parseInt(r.abk) || 0;
      const bezTotal = this.bezettingTotal(bez.map, r.jsid);
      const pj = pensiunMap.get(r.jsid) || {};
      const sysKeb = this.hitungKebutuhan(abk, bezTotal, pj, tahunKolom);
      const cm = cellMap.get(r.jsid) || {};
      return {
        jabatanSatuanId: r.jsid,
        opdId: r.opd_id,
        opdName: r.opd_name,
        unit: r.unit,
        jabatan: r.jabatan,
        abk,
        no: r.urutan !== null ? parseInt(r.urutan) : null,
        unitId: r.unit_id || null,
        isAuto: r.is_auto === true,
        isOpd: r.is_opd === true,
        groupKey: r.group_key,
        urutGrup: parseInt(r.urut_grup),
        groupUrutan: r.group_urutan != null ? parseInt(r.group_urutan) : null,
        cpns: b.cpns,
        pns: b.pns,
        pppk: b.pppk,
        bezettingTotal: bezTotal,
        pensiun: tahunKolom.map((t) => pj[t] || 0),
        kebutuhan: tahunKolom.map((t) => (cm[t] !== undefined ? cm[t] : sysKeb[t] || 0)),
        tahunKolom,
      };
    });

    // Excel: baris tanpa duplikat visual + grup mengikuti aturan menu Perencanaan.
    // PDF tetap memakai `flat` agar perilaku lama tidak berubah.
    return {
      rows: flat,
      groups: groupReportRows(aggregateReportRows(flat)),
    };
  }
}
