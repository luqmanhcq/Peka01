import { Injectable, BadRequestException, ForbiddenException, ConflictException, Inject } from '@nestjs/common';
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
import { ProgressTrackerService } from '../../common/progress-tracker.service';
import { isValidScopeKecamatan, normalizeScopeKecamatan } from '../../common/kecamatan';
import { isUnitRole, isAdmin } from '../../common/scope';

type BezVal = { cpns: number; pns: number; pppk: number; total: number };

@Injectable()
export class PlanningService {
  // Cache in-memory listYears per (opd+scope), divalidasi watermark data.
  // Query watermark jauh lebih murah daripada hitung ulang agregat pensiun/kebutuhan.
  private yearsCache = new Map<string, { ver: string | null; data: any }>();

  constructor(
    @InjectRepository(JabatanSatuan) private jsRepo: Repository<JabatanSatuan>,
    @InjectRepository(Opd) private opdRepo: Repository<Opd>,
    @InjectRepository(Unit) private unitRepo: Repository<Unit>,
    @InjectRepository(Jabatan) private jabRepo: Repository<Jabatan>,
    @InjectRepository(Asn) private asnRepo: Repository<Asn>,
    @Inject(ProgressTrackerService) private progressTracker: ProgressTrackerService
  ) {}

  // ------------------------------------------------------------------
  // Scope Resolution Helpers (v3.5)
  // ------------------------------------------------------------------

  /** Resolve unit IDs yang termasuk dalam scope user */
  async resolveScopeUnitIds(user: any, opdId: string): Promise<string[]> {
    if (!user) return [];

    // Admin & operator OPD: tidak dibatasi (return [] berarti semua)
    if (['admin', 'operator'].includes(user.role)) return [];

    // UPT Kesehatan: scope_unit_id (satu unit)
    if (user.role === 'upt_kesehatan' && user.scopeUnitId) {
      // Validasi unit milik OPD yang sama
      const unit = await this.unitRepo.findOne({ where: { id: user.scopeUnitId, opd_id: opdId } });
      return unit ? [user.scopeUnitId] : [];
    }

    // Operator Pendidikan
    if (user.role === 'operator_pendidikan') {
      // SMP: scope_unit_id (satu unit SMP)
      if (user.scopeUnitId) {
        const unit = await this.unitRepo.findOne({ where: { id: user.scopeUnitId, opd_id: opdId } });
        return unit ? [user.scopeUnitId] : [];
      }
      // SD: scope_kecamatan (bisa banyak unit SD)
      if (user.scopeKecamatan) {
        const kec = user.scopeKecamatan;
        if (kec === 'LAINNYA') {
          // Unit SD yang tidak punya kecamatan match
          const rows = await this.unitRepo.manager.query(`
            SELECT unit_id FROM v_unit_kecamatan 
            WHERE opd_id = $1 AND kecamatan = 'LAINNYA'
          `, [opdId]);
          return rows.map(r => r.unit_id);
        }
        const rows = await this.unitRepo.manager.query(`
          SELECT unit_id FROM v_unit_kecamatan 
          WHERE opd_id = $1 AND kecamatan = $2
        `, [opdId, kec]);
        return rows.map(r => r.unit_id);
      }
    }

    return [];
  }

  /** Cek apakah jabatan_satuan_id berada dalam scope user */
  async isInScope(jabatanSatuanId: string, scopeUnitIds: string[]): Promise<boolean> {
    if (!scopeUnitIds || scopeUnitIds.length === 0) return true; // no scope limit = all access
    const row = await this.jsRepo.manager.query(`
      SELECT unit_id, grup_unit_id FROM jabatan_satuan WHERE id=$1
    `, [jabatanSatuanId]);
    if (!row.length) return false;
    const unitId = row[0].unit_id;
    const grupUnitId = row[0].grup_unit_id;
    return scopeUnitIds.includes(unitId) || (grupUnitId && scopeUnitIds.includes(grupUnitId));
  }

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
    // Daftar eksplisit kosong = tanpa akses (bukan "semua") — role scoped tanpa OPD harus [].
    if (allowedOpdIds !== undefined && allowedOpdIds.length === 0) {
      return [];
    }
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

  async listYears(opdId?: string, user?: any) {
    // Cache per (opd + role + scope user): hasil hitung ulang mahal (bezetting+pensiun
    // semua jabatan). Validasi via watermark — berubah bila ada tabel sumber berubah.
    const cacheKey = `${opdId || 'all'}|${user?.role || '-'}|${user?.scopeUnitId || ''}|${user?.scopeKecamatan || ''}`;
    const verBefore = await this.watermark();
    const hit = this.yearsCache.get(cacheKey);
    if (hit && hit.ver === verBefore) {
      return JSON.parse(JSON.stringify(hit.data));
    }
    const years: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year ORDER BY tahun DESC`);
    const hasOpd = !!opdId;
    const params = hasOpd ? [opdId] : [];
    const filterOpd = hasOpd ? 'WHERE opd_id=$1' : '';

    // Scope filtering untuk role unit
    let scopeUnitIds: string[] = [];
    let isScoped = false;
    if (user && ['upt_kesehatan', 'operator_pendidikan'].includes(user.role) && opdId) {
      scopeUnitIds = await this.resolveScopeUnitIds(user, opdId);
      isScoped = scopeUnitIds.length > 0;
    }

    let abkTotal = 0;
    let bezTotalAll = 0;
    let pensiunMap: Map<string, Record<number, number>> = new Map();
    let jss: any[] = [];
    let bezMapForScope: Map<string, BezVal> = new Map();

    if (isScoped) {
      // Query hanya untuk unit yang di-scope
      const placeholders = scopeUnitIds.map((_, i) => `$${i + 2}`).join(',');
      const scopeParams = hasOpd ? [opdId, ...scopeUnitIds] : [...scopeUnitIds];

      const abkR = await this.jsRepo.manager.query(
        `SELECT COALESCE(SUM(abk),0) s FROM jabatan_satuan WHERE opd_id=$1 AND (unit_id IN (${placeholders}) OR grup_unit_id IN (${placeholders}))`,
        scopeParams
      );
      abkTotal = parseInt(abkR[0].s) || 0;

      const bez = await this.bezettingMap(opdId);
      // Filter bezetting hanya untuk unit yang di-scope
      const bezRows = await this.jsRepo.manager.query(
        `SELECT v.jabatan_satuan_id AS id, v.bezetting_cpns AS cpns, v.bezetting_pns AS pns, v.bezetting_pppk AS pppk,
                CASE WHEN j.jenis = 'Struktural' THEN LEAST(v.bezetting_total, 1) ELSE v.bezetting_total END AS total
         FROM js_bezetting v
         JOIN jabatan j ON j.id = v.jabatan_id
         WHERE v.opd_id = $1 AND v.jabatan_satuan_id IN (
           SELECT id FROM jabatan_satuan WHERE opd_id=$1 AND (unit_id IN (${placeholders}) OR grup_unit_id IN (${placeholders}))
         )`,
        scopeParams
      );
      bezTotalAll = 0;
      for (const r of bezRows) {
        const total = parseInt(r.total) || 0;
        bezTotalAll += total;
        // Build bez map for scope (untuk hitung kebutuhan per jabatan)
        bezMapForScope.set(r.id, {
          cpns: parseInt(r.cpns) || 0,
          pns: parseInt(r.pns) || 0,
          pppk: parseInt(r.pppk) || 0,
          total: total
        });
      }

      const minT = years.length ? Math.min(...years.map((y) => y.tahun)) : new Date().getFullYear();
      const maxT = years.length ? Math.max(...years.map((y) => y.tahun)) : minT;
      const pensiunWindow: number[] = [];
      for (let t = minT; t <= maxT + 4; t++) pensiunWindow.push(t);
      
      // Filter pensiun by scope
      const pensiunRows = await this.jsRepo.manager.query(`
        SELECT a.jabatan_satuan_id AS jsid, a.tgl_lahir, a.tmt_pensiun,
               j.jenis AS jenis_jabatan, j.kelas, j.nama AS jabatan_nama
          FROM asn a
          JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
          JOIN jabatan j ON j.id = js.jabatan_id
         WHERE a.jabatan_satuan_id IS NOT NULL
           AND js.opd_id = $1
           AND (js.unit_id IN (${placeholders}) OR js.grup_unit_id IN (${placeholders}))
      `, scopeParams);
      
      // Build bez map for scope (sudah dibuat di atas)
      pensiunMap = await this.pensiunByYearScoped(opdId, pensiunWindow, bezMapForScope, scopeUnitIds);

      jss = await this.jsRepo.manager.query(
        `SELECT id, abk FROM jabatan_satuan WHERE opd_id=$1 AND (unit_id IN (${placeholders}) OR grup_unit_id IN (${placeholders}))`,
        scopeParams
      );
    } else {
      // Original logic untuk admin/operator OPD
      const abkR: any[] = await this.jsRepo.manager.query(
        `SELECT COALESCE(SUM(abk),0) s FROM jabatan_satuan ${filterOpd}`, params
      );
      abkTotal = parseInt(abkR[0].s) || 0;

      const bez = await this.bezettingMap(opdId);
      for (const b of bez.map.values()) bezTotalAll += b.total;

      const minT = years.length ? Math.min(...years.map((y) => y.tahun)) : new Date().getFullYear();
      const maxT = years.length ? Math.max(...years.map((y) => y.tahun)) : minT;
      const pensiunWindow: number[] = [];
      for (let t = minT; t <= maxT + 4; t++) pensiunWindow.push(t);
      pensiunMap = await this.pensiunByYear(opdId || '', pensiunWindow, bez.map);

      jss = await this.jsRepo.manager.query(
        `SELECT id, abk FROM jabatan_satuan ${filterOpd}`, params
      );
      bezMapForScope = bez.map;
    }

    const result: any[] = [];
    for (const y of years) {
      const t = y.tahun;
      let pensiunTotal = 0;
      let kebutuhanTotal = 0;

      for (const js of jss) {
        const pj = pensiunMap.get(js.id) || {};
        const bezTotal = this.bezettingTotal(bezMapForScope, js.id);
        pensiunTotal += pj[t] || 0;
        const tahunJendela = [t, t + 1, t + 2, t + 3, t + 4];
        const keb = this.hitungKebutuhan(parseInt(js.abk) || 0, bezTotal, pj, tahunJendela);
        kebutuhanTotal += keb[t] || 0;
      }

      result.push({
        id: y.id,
        tahun: t,
        status: y.status,
        editMulai: this.jadwalIso(y.edit_mulai),
        editSelesai: this.jadwalIso(y.edit_selesai),
        kirimMulai: this.jadwalIso(y.kirim_mulai),
        kirimSelesai: this.jadwalIso(y.kirim_selesai),
        rekap: {
          abk: abkTotal,
          bezettingTotal: bezTotalAll,
          pensiun: pensiunTotal,
          kebutuhan: kebutuhanTotal,
        },
      });
    }
    // Simpan ke cache hanya bila data tidak berubah selama hitung (ver sebelum = sesudah).
    const verAfter = await this.watermark();
    if (verAfter === verBefore) {
      if (this.yearsCache.size > 100) this.yearsCache.clear();
      this.yearsCache.set(cacheKey, { ver: verBefore, data: JSON.parse(JSON.stringify(result)) });
    }
    return result;
  }

  /** Helper untuk pensiunByYear dengan scope filter */
  private async pensiunByYearScoped(
    opdId: string,
    tahunKolom: number[],
    bez: Map<string, BezVal>,
    scopeUnitIds: string[]
  ): Promise<Map<string, Record<number, number>>> {
    const hasOpd = !!opdId;
    const placeholders = scopeUnitIds.map((_, i) => `$${i + 2}`).join(',');
    const sql = `
      SELECT a.jabatan_satuan_id AS jsid, a.tgl_lahir, a.tmt_pensiun,
             j.jenis AS jenis_jabatan, j.kelas, j.nama AS jabatan_nama
        FROM asn a
        JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
        JOIN jabatan j ON j.id = js.jabatan_id
       WHERE a.jabatan_satuan_id IS NOT NULL
         ${hasOpd ? 'AND js.opd_id = $1' : ''}
         AND (js.unit_id IN (${placeholders}) OR js.grup_unit_id IN (${placeholders}))
    `;
    const params = hasOpd ? [opdId, ...scopeUnitIds] : [...scopeUnitIds];
    const rows: any[] = await this.asnRepo.manager.query(sql, params);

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
      if (th !== null && tahunKolom.includes(th)) {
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

  async getYearByTahun(tahun: number) {
    const rows: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year WHERE tahun=$1`, [tahun]);
    return rows[0] || null;
  }

  // ------------------------------------------------------------------
  // Large OPD Detection
  // ------------------------------------------------------------------

  private readonly LARGE_OPD_NAMES = ['DINAS PENDIDIKAN', 'DINAS KESEHATAN'];
  private readonly LARGE_OPD_THRESHOLD = 200; // jabatan_satuan count

  async isLargeOpd(opdId: string): Promise<boolean> {
    // Check by name first (faster)
    const opdNameResult = await this.jsRepo.manager.query(
      `SELECT nama FROM opd WHERE id = $1`, [opdId]
    );
    const opdName = opdNameResult[0]?.nama?.toUpperCase() || '';
    if (this.LARGE_OPD_NAMES.some(n => opdName.includes(n))) {
      return true;
    }

    // Fallback: check jabatan count
    const countResult = await this.jsRepo.manager.query(
      `SELECT count(*)::int AS c FROM jabatan_satuan WHERE opd_id = $1`, [opdId]
    );
    const count = parseInt(countResult[0]?.c || '0') || 0;
    return count > this.LARGE_OPD_THRESHOLD;
  }

  // ------------------------------------------------------------------
  // Detail (v2.6: snapshot cache, N+1-removed, single-pass)
  // ------------------------------------------------------------------

  async getDetail(
    tahun: number,
    opdId: string,
    user?: any, // user object dengan role, scopeUnitId, scopeKecamatan
    page = 0,
    limit = 0,
    verifyScope?: { scopeType?: 'unit' | 'kecamatan'; scopeKey?: string },
    jobId?: string // Optional jobId for progress tracking
  ) {
    const paginated = limit > 0 && page > 0;
    if (!opdId || opdId === 'all') {
      throw new BadRequestException('Pilih satu OPD terlebih dahulu');
    }

    const yearR: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!yearR.length) throw new BadRequestException('Tahun belum dibuat');
    const py = yearR[0];
    const tahunKolom = [tahun, tahun + 1, tahun + 2, tahun + 3, tahun + 4];

    const role = user?.role;
    const userId = user?.id;

    // Validasi akses OPD
    if (['operator', 'upt_kesehatan', 'operator_pendidikan'].includes(role)) {
      const uo: any[] = await this.jsRepo.manager.query(
        `SELECT opd_id FROM user_opd WHERE user_id=$1 AND opd_id=$2`,
        [userId, opdId]
      );
      if (!uo.length) throw new ForbiddenException('OPD tidak diizinkan');
    }

    // Resolve scope unit IDs untuk role unit
    const scopeUnitIds = await this.resolveScopeUnitIds(user, opdId);
    const isScoped = scopeUnitIds.length > 0;
    const isUnitOperator = ['upt_kesehatan', 'operator_pendidikan'].includes(role);

    // Verification mode scope filtering (from UsulanPage -> Planning)
    // KEAMANAN: mode verifikasi hanya untuk admin & operator OPD (unit induk).
    // Role unit (upt_kesehatan/operator_pendidikan) TIDAK boleh memakai verifyScope
    // untuk melihat scope lain — mereka selalu terbatas scopeUnitIds miliknya sendiri.
    // Tanpa validasi ini, operator kecamatan BABAT bisa meminta scopeKey=SUGIO
    // dan membaca seluruh data kecamatan lain hanya dengan mengganti query param.
    let verifyScopeUnitIds: string[] = [];
    let isVerifyScoped = false;
    if (verifyScope?.scopeType && verifyScope?.scopeKey) {
      if (!['admin', 'operator'].includes(role)) {
        throw new ForbiddenException('Mode verifikasi hanya untuk admin/operator OPD');
      }
      if (verifyScope.scopeType === 'unit') {
        const unit = await this.unitRepo.findOne({ where: { id: verifyScope.scopeKey, opd_id: opdId } });
        if (!unit) throw new BadRequestException('Unit verifikasi tidak ditemukan pada OPD ini');
        verifyScopeUnitIds = [verifyScope.scopeKey];
      } else if (verifyScope.scopeType === 'kecamatan') {
        const kec = normalizeScopeKecamatan(verifyScope.scopeKey);
        if (!kec || !isValidScopeKecamatan(kec)) {
          throw new BadRequestException('Kecamatan verifikasi tidak valid');
        }
        const kecUnits = await this.jsRepo.manager.query(
          `SELECT unit_id AS id FROM v_unit_kecamatan WHERE opd_id=$1 AND kecamatan=$2`,
          [opdId, kec]
        );
        verifyScopeUnitIds = kecUnits.map((u: any) => u.id);
      } else {
        throw new BadRequestException('scopeType tidak valid');
      }
      isVerifyScoped = verifyScopeUnitIds.length > 0;
    }

    // v2.6: snapshot freshness check — if fresh, return cached rows immediately.
    // v3.1: permintaan halaman tidak memakai snapshot penuh.
    // v3.5: role unit TIDAK pakai snapshot OPD-wide (bocor antar unit), ambil fresh selalu.
    // v3.6: verification mode also bypasses snapshot
    let totalRows = 0;
    if (!paginated && !isUnitOperator && !isVerifyScoped) {
      const snap = await this.loadSnapshot(py.id, opdId);
      if (snap) return snap;
    } else if (paginated) {
      // Total harus mengikuti scope efektif (unit role / mode verifikasi),
      // bukan selalu total se-OPD.
      const effIds = isVerifyScoped ? verifyScopeUnitIds : scopeUnitIds;
      if (effIds.length > 0) {
        const cnt: any[] = await this.jsRepo.manager.query(
          `SELECT count(*)::int AS c FROM jabatan_satuan
           WHERE opd_id=$1 AND (unit_id = ANY($2::uuid[]) OR grup_unit_id = ANY($2::uuid[]))`,
          [opdId, effIds]);
        totalRows = parseInt(cnt[0]?.c || '0') || 0;
      } else {
        const cnt: any[] = await this.jsRepo.manager.query(
          `SELECT count(*)::int AS c FROM jabatan_satuan WHERE opd_id=$1`, [opdId]);
        totalRows = parseInt(cnt[0]?.c || '0') || 0;
      }
    }

    // Progress tracking for large OPDs
    const isLarge = await this.isLargeOpd(opdId);
    const progressJobId = jobId || `planning:${opdId}:${tahun}:${Date.now()}`;
    const TOTAL_STAGES = 5;
    
    if (jobId || isLarge) {
      this.progressTracker.start(progressJobId, TOTAL_STAGES, 'Inisialisasi');
    }

    // Stage 1: Bezetting
    if (jobId || isLarge) {
      this.progressTracker.update(progressJobId, 1, 'Menghitung bezetting');
    }
    const bez = await this.bezettingMap(opdId);

    // v3.4: urutan antar-grup memakai planning_group_order (diatur admin lewat drag / naik-turun).
    //       Grup yang belum punya override memakai urutan asli Excel (urut_grup) dan tampil
    //       setelah grup yang sudah diatur. Baris dalam grup tetap urut menurut No.
    
    // Build scope filter untuk SQL
    let scopeWhere = '';
    let scopeParams: any[] = [opdId];
    let effectiveScopeUnitIds = scopeUnitIds;
    let effectiveIsScoped = isScoped;
    
    if (isVerifyScoped) {
      // Verification mode takes precedence
      const placeholders = verifyScopeUnitIds.map((_, i) => `$${i + 2}`).join(',');
      scopeWhere = `AND (js.unit_id IN (${placeholders}) OR js.grup_unit_id IN (${placeholders}))`;
      scopeParams.push(...verifyScopeUnitIds);
      effectiveScopeUnitIds = verifyScopeUnitIds;
      effectiveIsScoped = true;
    } else if (isScoped) {
      const placeholders = scopeUnitIds.map((_, i) => `$${i + 2}`).join(',');
      scopeWhere = `AND (js.unit_id IN (${placeholders}) OR js.grup_unit_id IN (${placeholders}))`;
      scopeParams.push(...scopeUnitIds);
    }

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
                      ${scopeWhere}
                      ORDER BY ${PLANNING_GROUP_ORDER_SQL}
                      ${paginated ? `LIMIT $${scopeParams.length + 1} OFFSET $${scopeParams.length + 2}` : ''}`;
    const queryParams = paginated ? [...scopeParams, limit, (page - 1) * limit] : scopeParams;

    // Stage 3: Query jabatan_satuan rows
    if (jobId || isLarge) {
      this.progressTracker.update(progressJobId, 3, 'Memuat data jabatan');
    }
    const rows: any[] = await this.jsRepo.manager.query(baseSql, queryParams);

    // Stage 4: Query cells
    if (jobId || isLarge) {
      this.progressTracker.update(progressJobId, 4, 'Memproses sel perencanaan');
    }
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

    // Stage 2: Pensiun calculation
    if (jobId || isLarge) {
      this.progressTracker.update(progressJobId, 2, 'Menghitung pensiun');
    }
    // Use scoped pensiun calculation when in verification mode or unit operator scope
    const pensiunMap = effectiveIsScoped
      ? await this.pensiunByYearScoped(opdId, tahunKolom, bez.map, effectiveScopeUnitIds)
      : await this.pensiunByYear(opdId, tahunKolom, bez.map);

    const slotAsnCountR: any[] = await this.asnRepo.manager.query(
      `SELECT a.jabatan_satuan_id AS jsid, count(*)::int AS c
       FROM asn a
       JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
       WHERE a.jabatan_satuan_id IS NOT NULL AND js.opd_id = $1
       ${effectiveIsScoped ? 'AND (js.unit_id IN (' + effectiveScopeUnitIds.map((_, i) => `$${i + 2}`).join(',') + ') OR js.grup_unit_id IN (' + effectiveScopeUnitIds.map((_, i) => `$${i + 2}`).join(',') + '))' : ''}
       GROUP BY a.jabatan_satuan_id`,
      effectiveIsScoped ? [opdId, ...effectiveScopeUnitIds] : [opdId]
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
      // v3.6: jendela edit/kirim per tahun (diatur admin) — null = tanpa batas.
      jadwal: {
        editMulai: this.jadwalIso(py.edit_mulai),
        editSelesai: this.jadwalIso(py.edit_selesai),
        kirimMulai: this.jadwalIso(py.kirim_mulai),
        kirimSelesai: this.jadwalIso(py.kirim_selesai),
      },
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
      // v3.5: submission status untuk role unit
      submission: isUnitOperator ? {
        status: 'draf', // default, akan di-overwrite jika ada submission
        scopeType: user?.scopeUnitId ? 'unit' : (user?.scopeKecamatan ? 'kecamatan' : null),
        scopeKey: user?.scopeUnitId || user?.scopeKecamatan,
        scopeLabel: user?.scopeUnitId ? `UPT` : (user?.scopeKecamatan ? (user.scopeKecamatan === 'LAINNYA' ? 'SD: Lainnya' : `SD Kec. ${user.scopeKecamatan}`) : null),
        readOnly: false, // akan diupdate di bawah
        catatan: null
      } : undefined
    };

    // Ambil submission status aktual dari DB untuk role unit (scope-aware)
    if (isUnitOperator) {
      // Tentukan scopeType & scopeKey user ini (sudah dihitung di atas baris 711-718)
      const scopeType = payload.submission!.scopeType;
      const scopeKey = payload.submission!.scopeKey;
      
      if (scopeType && scopeKey) {
        const sub = await this.jsRepo.manager.query(`
          SELECT status, catatan FROM planning_submission 
          WHERE planning_year_id=$1 AND opd_id=$2
            AND scope_type=$3::varchar AND scope_key=$4
        `, [py.id, opdId, scopeType, scopeKey]);
        if (sub.length) {
          payload.submission!.status = sub[0].status;
          payload.submission!.catatan = sub[0].catatan;
          // readOnly jika sudah dikirim atau diverifikasi
          payload.submission!.readOnly = sub[0].status === 'dikirim' || sub[0].status === 'verifikasi_dinas';
        }
      }
    }

    // v2.6: cache result for next reads (hanya respons lengkap, bukan agregat)
    // v3.5: role unit TIDAK cache snapshot (data per unit, bukan OPD-wide)
    // P0: mode verifikasi (isVerifyScoped) juga TIDAK boleh menimpa snapshot OPD-wide —
    // dulu hasil terfilter satu kecamatan (mis. 120 baris) menimpa snapshot penuh (2.831 baris)
    // sehingga admin lain melihat data tidak lengkap tanpa error.
    if (!paginated && !isUnitOperator && !isVerifyScoped) await this.storeSnapshot(py.id, opdId, payload);

    // Stage 5: Complete
    if (jobId || isLarge) {
      this.progressTracker.update(progressJobId, 5, 'Menyelesaikan');
      this.progressTracker.complete(progressJobId);
    }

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
        (SELECT max(updated_at) FROM planning_group_order),
        (SELECT max(updated_at) FROM planning_year),
        (SELECT max(locked_at) FROM planning_lock),
        (SELECT max(updated_at) FROM planning_submission),
        (SELECT max(created_at) FROM planning_submission),
        (SELECT max(updated_at) FROM jabatan_siasn),
        (SELECT max(created_at) FROM jabatan_mapping),
        (SELECT max(created_at) FROM rekap_template_row)
      ) AS w`
    );
    return r[0]?.w ? new Date(r[0].w).toISOString() : null;
  }

  /** Watermark data bersama — dipakai cache listYears & rekap (ProfilService). */
  async dataWatermark(): Promise<string | null> {
    return this.watermark();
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
    this.yearsCache.clear(); // invalidate in-memory listYears cache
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

  async saveCells(tahun: number, opdId: string, items: any[], user: any) {
    const yearR: any[] = await this.jsRepo.manager.query(`SELECT * FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!yearR.length) throw new BadRequestException('Tahun belum dibuat');
    const py = yearR[0];
    if (py.status === 'final') throw new ForbiddenException('Tahun sudah final');

    const userId = user?.id;
    const role = user?.role;

    // Validasi akses OPD
    if (['operator', 'upt_kesehatan', 'operator_pendidikan'].includes(role)) {
      const uo: any[] = await this.jsRepo.manager.query(
        `SELECT 1 FROM user_opd WHERE user_id=$1 AND opd_id=$2`,
        [userId, opdId]
      );
      if (!uo.length) throw new ForbiddenException('OPD tidak diizinkan');
    }

    // Cek status submission untuk role unit - scope-aware
    if (['upt_kesehatan', 'operator_pendidikan'].includes(role)) {
      // Resolve scope unit IDs first
      const scopeUnitIds = await this.resolveScopeUnitIds(user, opdId);
      if (scopeUnitIds.length > 0) {
        let scopeType = 'unit';
        let scopeKey: string;
        
        if (role === 'operator_pendidikan' && user.scopeKecamatan) {
          scopeType = 'kecamatan';
          scopeKey = user.scopeKecamatan;
        } else if (scopeUnitIds.length === 1) {
          scopeKey = scopeUnitIds[0];
        } else {
          scopeKey = scopeUnitIds[0]; // fallback
        }
        
        const sub = await this.jsRepo.manager.query(`
          SELECT status FROM planning_submission 
          WHERE planning_year_id=$1 AND opd_id=$2 AND scope_type=$3::varchar AND scope_key=$4
        `, [py.id, opdId, scopeType, scopeKey]);
        if (sub.length) {
          const status = sub[0].status;
          if (status === 'dikirim' || status === 'verifikasi_dinas') {
            throw new ForbiddenException(`Usulan sudah ${status}, tidak bisa diedit`);
          }
        }
      }
    }

    // Resolve scope unit IDs untuk validasi item
    const scopeUnitIds = await this.resolveScopeUnitIds(user, opdId);
    const isScoped = scopeUnitIds.length > 0;

    // v2.6: preload ABK + bezetting ONCE (eliminates per-item bezetting queries).
    // v2.7: pakai VIEW js_bezetting (single source of truth)
    const metaRows: any[] = await this.jsRepo.manager.query(
      `SELECT v.jabatan_satuan_id AS id, js.abk, v.bezetting_total AS bez_total,
              js.unit_id, js.grup_unit_id
       FROM js_bezetting v
       JOIN jabatan_satuan js ON js.id = v.jabatan_satuan_id
       WHERE v.opd_id = $1`,
      [opdId]
    );
    const abkMap = new Map<string, number>();
    const bezMap = new Map<string, number>();
    const scopeCheckMap = new Map<string, { unitId: string; grupUnitId: string | null }>();
    for (const r of metaRows) {
      abkMap.set(r.id, parseInt(r.abk) || 0);
      bezMap.set(r.id, parseInt(r.bez_total) || 0);
      scopeCheckMap.set(r.id, { unitId: r.unit_id, grupUnitId: r.grup_unit_id });
    }

    // Transaksi batch: semua penulisan dalam satu transaksi DB.
    // - Savepoint per item: pasangan (planning_cell + planning_prioritas) untuk satu
    //   jabatan bersifat atomik; satu item gagal tidak membatalkan item lain,
    //   dan kegagalan fatal di tengah batch me-rollback seluruh batch yang belum commit.
    // - Auto-calc membaca planning_cell lewat manager transaksi yang sama, sehingga
    //   penulisan item sebelumnya dalam batch yang sama terlihat (konsisten).
    let saved = 0,
      failed = 0;
    if (items.length > 0) {
      await this.jsRepo.manager.transaction(async (manager) => {
        for (const it of items) {
          // Validasi scope untuk role unit (in-memory dari preload, tanpa query per item)
          if (isScoped && it.jabatanSatuanId) {
            const sc = scopeCheckMap.get(it.jabatanSatuanId);
            const inScope = !!sc && (scopeUnitIds.includes(sc.unitId) || (sc.grupUnitId && scopeUnitIds.includes(sc.grupUnitId)));
            if (!inScope) {
              failed++;
              continue; // skip item di luar scope
            }
          }

          await manager.query(`SAVEPOINT sp_item`);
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
                const allPensiun: any[] = await manager.query(
                  `SELECT tahun_target, pensiun FROM planning_cell
                   WHERE planning_year_id=$1 AND jabatan_satuan_id=$2
                   ORDER BY tahun_target`,
                  [py.id, it.jabatanSatuanId]
                );
                const bezTotal = bezMap.get(it.jabatanSatuanId) || 0;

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

              await manager.query(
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
              await manager.query(
                `INSERT INTO planning_prioritas(planning_year_id, jabatan_satuan_id, prioritas)
                 VALUES($1,$2,$3)
                 ON CONFLICT (planning_year_id, jabatan_satuan_id)
                 DO UPDATE SET prioritas=$3`,
                [py.id, it.jabatanSatuanId, it.prioritas === null ? null : it.prioritas]
              );
            }
            await manager.query(`RELEASE SAVEPOINT sp_item`);
            saved++;
          } catch {
            await manager.query(`ROLLBACK TO SAVEPOINT sp_item`);
            await manager.query(`RELEASE SAVEPOINT sp_item`);
            failed++;
          }
        }
      });
    }

    // Manual save → snapshot per OPD stale (setelah transaksi commit)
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

  // ------------------------------------------------------------------
  // v3.6: Jadwal edit & kirim per tahun perencanaan (diatur admin)
  // ------------------------------------------------------------------

  private jadwalIso(v: any): string | null {
    if (!v) return null;
    let d = v instanceof Date ? v : new Date(v);
    if (Number.isNaN(d.getTime()) && typeof v === 'string') {
      // Format mentah pg, mis. "2026-12-20 00:00:00+07" — normalisasi agar terbaca.
      const s = v.trim().replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
      d = new Date(s);
    }
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  /** Tanggal `YYYY-MM-DD` dari input admin: mulai = 00:00, selesai = akhir hari 23:59:59.999. */
  private parseJadwalDate(value: any, endOfDay: boolean): Date | null {
    if (value === null || value === undefined || String(value).trim() === '') return null;
    const s = String(value).trim();
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T${endOfDay ? '23:59:59.999' : '00:00:00'}` : s;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) throw new BadRequestException(`Tanggal tidak valid: ${value}`);
    return d;
  }

  async updateJadwal(tahun: number, body: any) {
    const yearR: any[] = await this.jsRepo.manager.query(`SELECT id FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!yearR.length) throw new BadRequestException('Tahun belum dibuat');

    const editMulai = this.parseJadwalDate(body?.editMulai ?? body?.edit_mulai, false);
    const editSelesai = this.parseJadwalDate(body?.editSelesai ?? body?.edit_selesai, true);
    const kirimMulai = this.parseJadwalDate(body?.kirimMulai ?? body?.kirim_mulai, false);
    const kirimSelesai = this.parseJadwalDate(body?.kirimSelesai ?? body?.kirim_selesai, true);

    if (editMulai && editSelesai && editSelesai < editMulai) {
      throw new BadRequestException('Tanggal selesai edit harus >= tanggal mulai edit');
    }
    if (kirimMulai && kirimSelesai && kirimSelesai < kirimMulai) {
      throw new BadRequestException('Tanggal selesai kirim harus >= tanggal mulai kirim');
    }

    await this.jsRepo.manager.query(
      `UPDATE planning_year
          SET edit_mulai=$2, edit_selesai=$3, kirim_mulai=$4, kirim_selesai=$5, updated_at=now()
        WHERE tahun=$1`,
      [tahun, editMulai, editSelesai, kirimMulai, kirimSelesai]
    );
    // Baca ulang lewat SELECT * (jalur yang sama dengan detail/years) untuk respons.
    const row = await this.getYearByTahun(tahun);
    // Jadwal tampil di detail (snapshot) → invalidasi snapshot tahun ini.
    await this.invalidateSnapshot(yearR[0].id);
    return {
      ok: true,
      tahun,
      jadwal: {
        editMulai: this.jadwalIso(row?.edit_mulai),
        editSelesai: this.jadwalIso(row?.edit_selesai),
        kirimMulai: this.jadwalIso(row?.kirim_mulai),
        kirimSelesai: this.jadwalIso(row?.kirim_selesai),
      },
    };
  }

  // --- Mapping Manual ---

  /**
   * Guard scope baca mapping (manual/linked/slots/candidates):
   * - tanpa user (pemanggilan internal) → tidak dibatasi.
   * - role unit (upt_kesehatan/operator_pendidikan) → 403 (halaman mapping admin-only di UI).
   * - operator OPD → hanya OPD-nya; 'all'/OPD lain dipetakan/ditolak, tidak pernah semua OPD.
   * - admin → sesuai permintaan ('all'/undefined = semua OPD).
   */
  private resolveMappingOpd(user: any, requestedOpdId?: string | null): string | undefined {
    if (!user) return requestedOpdId && requestedOpdId !== 'all' ? requestedOpdId : undefined;
    if (isUnitRole(user)) {
      throw new ForbiddenException('Mapping hanya untuk admin/operator OPD');
    }
    if (isAdmin(user)) {
      return requestedOpdId && requestedOpdId !== 'all' ? requestedOpdId : undefined;
    }
    const own: string[] = Array.isArray(user.opdIds) ? user.opdIds : [];
    if (!own.length) throw new ForbiddenException('User tidak memiliki OPD');
    if (requestedOpdId && requestedOpdId !== 'all' && !own.includes(requestedOpdId)) {
      throw new ForbiddenException('OPD tidak diizinkan');
    }
    return own[0];
  }

  /** v3.0: Opsi slot ringan untuk dropdown — tanpa mengunduh seluruh detail. */
  async getSlotOptions(opdId: string, q?: string, limit = 50, user?: any) {
    const scopedOpdId = this.resolveMappingOpd(user, opdId);
    if (!scopedOpdId || scopedOpdId === 'all') return [];
    opdId = scopedOpdId;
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
  async listMappingManual(opdId?: string, includeAuto = false, unitFilter: 'all' | 'unmapped' = 'all', user?: any) {
    opdId = this.resolveMappingOpd(user, opdId);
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
  async listMappingLinked(opdId?: string, user?: any) {
    opdId = this.resolveMappingOpd(user, opdId);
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
  async getCandidatesForAsn(asnNip: string, limit = 10, user?: any) {
    if (user && isUnitRole(user)) {
      throw new ForbiddenException('Mapping hanya untuk admin/operator OPD');
    }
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
    // Operator OPD hanya boleh kandidat untuk ASN di OPD-nya sendiri.
    if (user && !isAdmin(user) && !(Array.isArray(user.opdIds) && user.opdIds.includes(opdId))) {
      throw new ForbiddenException('OPD tidak diizinkan');
    }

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
  async getSlotAsn(jabatanSatuanId: string, userOrOpdIds?: any) {
    // Validasi akses: admin semua; operator OPD-nya; role unit hanya slot dalam scope-nya.
    // (Argumen array dipertahankan untuk pemanggilan internal lama.)
    const slotRow: any[] = await this.jsRepo.manager.query(
      `SELECT id, opd_id, unit_id, grup_unit_id FROM jabatan_satuan WHERE id=$1`, [jabatanSatuanId]
    );
    if (Array.isArray(userOrOpdIds)) {
      if (userOrOpdIds.length > 0) {
        if (!slotRow.length || !userOrOpdIds.includes(slotRow[0].opd_id)) {
          throw new ForbiddenException('Akses diluar OPD Anda');
        }
      }
    } else if (userOrOpdIds) {
      const user = userOrOpdIds;
      if (!slotRow.length) throw new ForbiddenException('Akses diluar OPD Anda');
      const slot = slotRow[0];
      if (isAdmin(user)) {
        // bebas
      } else if (isUnitRole(user)) {
        const scopeIds = await this.resolveScopeUnitIds(user, slot.opd_id);
        const inScope = scopeIds.includes(slot.unit_id) || (slot.grup_unit_id && scopeIds.includes(slot.grup_unit_id));
        if (!inScope) throw new ForbiddenException('Akses diluar unit Anda');
      } else if (!(Array.isArray(user.opdIds) && user.opdIds.includes(slot.opd_id))) {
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
