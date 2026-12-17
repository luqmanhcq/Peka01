import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Asn } from '../../entities/asn.entity';
import { Opd } from '../../entities/opd.entity';
import { Unit } from '../../entities/unit.entity';
import { Jabatan } from '../../entities/jabatan.entity';
import { SimegMapCache } from './simeg-map-cache.service';

/**
 * SimegMapService — CRUD + build-map untuk simeg_map (Simeg↔Sipeka ID bridge).
 *
 * 3 kind:
 *   - 'jabatan'    : simeg_id = jabatanfungsionalumumid/jabatanfungsionalid/jabatanstrukturalid
 *                    sipeka_id = jabatan.id (Sipeka)
 *   - 'unor'       : simeg_id = unorid
 *                    sipeka_id = unit.id
 *   - 'unorinduk'  : simeg_id = unorindukid
 *                    sipeka_id = opd.id
 *
 * 2 tier:
 *   - simeg_unor (pohon UNOR Simegilan, dari Excel)
 *   - simeg_map  (ID bridge, dibangun auto dari simeg_unor + asn.raw_data + master)
 */
@Injectable()
export class SimegMapService {
  private readonly logger = new Logger(SimegMapService.name);

  constructor(
    private readonly ds: DataSource,
    @InjectRepository(Asn) private readonly asnRepo: any,
    @InjectRepository(Opd) private readonly opdRepo: any,
    @InjectRepository(Unit) private readonly unitRepo: any,
    @InjectRepository(Jabatan) private readonly jabRepo: any,
    private readonly cache: SimegMapCache,
  ) {}

  /**
   * Auto-build simeg_map dari:
   *  1. simeg_unor (pohon UNOR) match nama ke opd.unit Sipeka
   *  2. asn.raw_data (contoh) untuk jabatan — match (jabatannama, jenisjabatan)
   *     ke jabatan Sipeka
   *
   * Hasil:
   *   - kind='unorinduk'   : simeg_id = unor_id level OPD -> opd.id Sipeka
   *   - kind='unor'        : simeg_id = unor_id level sub/unit -> unit.id Sipeka
   *   - kind='parent-unit' : simeg_id = unor_id parent -> unit.id Sipeka
   *                          (unit sub yang parent-nya belum ada mapping, pakai
   *                          parent-nya sebagai konteks)
   *   - kind='jabatan'     : simeg_id = jabatanXxxid -> jabatan.id Sipeka
   *
   * Manual tidak di-overwrite (skip bila sudah ada row manual).
   */
  async buildMap() {
    const q = (sql: string, p: any[] = []) => this.ds.query(sql, p);
    const norm = (s: string) => String(s || '').toUpperCase().replace(/_+\d*$/, '').replace(/[^A-Z0-9]/g, '');
    const lc = (s: any) => String(s ?? '').toLowerCase();

    // =====================================================================
    // v2.6 PHASE 0 — bridge SIASN ID -> Sipeka (deterministik, O(1))
    // Sumber: kolom simeg_* di jabatan_satuan (simeg_unorinduk_id, simeg_unor_id, simeg_jabatan_id)
    // Hasil: simeg_map(kind) terisi via JOIN, tanpa fuzzy trigram.
    // =====================================================================
    let siasnBridge = 0;
    try {
      // Build proper queries manually since bridge helper above has issues with subquery naming
      const uiidN: any[] = await q(`
        SELECT count(*) c FROM (
          INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber)
          SELECT 'unorinduk', lower(js.simeg_unorinduk_id), js.opd_id, o.nama, 'auto'
            FROM jabatan_satuan js JOIN opd o ON o.id = js.opd_id
           WHERE js.simeg_unorinduk_id IS NOT NULL
           GROUP BY lower(js.simeg_unorinduk_id), js.opd_id, o.nama
          ON CONFLICT(kind, simeg_id) DO UPDATE SET
            sipeka_id = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.sipeka_id ELSE EXCLUDED.sipeka_id END,
            nama      = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.nama ELSE EXCLUDED.nama END
          RETURNING 1
        ) t`);
      const unorN: any[] = await q(`
        SELECT count(*) c FROM (
          INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber)
          SELECT 'unor', lower(js.simeg_unor_id), js.unit_id, u.nama, 'auto'
            FROM jabatan_satuan js JOIN unit u ON u.id = js.unit_id
           WHERE js.simeg_unor_id IS NOT NULL
           GROUP BY lower(js.simeg_unor_id), js.unit_id, u.nama
          ON CONFLICT(kind, simeg_id) DO UPDATE SET
            sipeka_id = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.sipeka_id ELSE EXCLUDED.sipeka_id END,
            nama      = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.nama ELSE EXCLUDED.nama END
          RETURNING 1
        ) t`);
      const jabN: any[] = await q(`
        SELECT count(*) c FROM (
          INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber)
          SELECT 'jabatan', lower(js.simeg_jabatan_id), js.jabatan_id, j.nama, 'auto'
            FROM jabatan_satuan js JOIN jabatan j ON j.id = js.jabatan_id
           WHERE js.simeg_jabatan_id IS NOT NULL
           GROUP BY lower(js.simeg_jabatan_id), js.jabatan_id, j.nama
          ON CONFLICT(kind, simeg_id) DO UPDATE SET
            sipeka_id = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.sipeka_id ELSE EXCLUDED.sipeka_id END,
            nama      = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.nama ELSE EXCLUDED.nama END
          RETURNING 1
        ) t`);
      siasnBridge = parseInt(uiidN[0]?.c || 0) + parseInt(unorN[0]?.c || 0) + parseInt(jabN[0]?.c || 0);
    } catch (e) {
      this.logger.warn(`v2.6 siasn-bridge failed: ${e.message}`);
    }

    // ============ KIND: UNORINDUK (OPD Simeg -> OPD Sipeka) ============
    const unorOpd: any[] = await q(`
      SELECT u.unor_id, u.nama_unor
      FROM simeg_unor u
      WHERE u.level = 'opd'`);

    const opdRows: any[] = await q(`SELECT id, upper(nama) AS nama_u FROM opd`);
    const opdByName = new Map<string, string>(); // norm -> opd.id
    for (const o of opdRows) opdByName.set(norm(o.nama_u), o.id);

    let unorindukNew = 0;
    if (unorOpd.length > 0) {
      // v2.7: set-based upsert (1 query, not N)
      const values: string[] = [];
      const params: any[] = [];
      for (const u of unorOpd) {
        const n = norm(u.nama_unor);
        const opdId = opdByName.get(n);
        if (!opdId) continue;
        params.push(lc(u.unor_id), opdId, u.nama_unor);
        values.push(`($${params.length - 2}, $${params.length - 1}::uuid, $${params.length})`);
      }
      if (values.length > 0) {
        const res: any[] = await q(
          `INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber)
           SELECT 'unorinduk', v.simeg_id, v.sipeka_id, v.nama, 'auto'
             FROM (VALUES ${values.join(', ')}) AS v(simeg_id, sipeka_id, nama)
           ON CONFLICT(kind, simeg_id) DO UPDATE SET
             sipeka_id = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.sipeka_id ELSE EXCLUDED.sipeka_id END
           RETURNING 1`,
          params
        );
        // Fallback: individual upserts if the VALUES approach fails
        unorindukNew = res.length;
      }
    }

    // ============ KIND: UNOR (UNOR sub/unit -> Unit Sipeka) ============
    const unorRows: any[] = await q(`
      SELECT u.unor_id, u.nama_unor, p.parent_unor_id
      FROM simeg_unor u
      LEFT JOIN simeg_unor_parent p ON p.unor_id = u.unor_id
      WHERE u.level = 'sub'`);

    const unitRows: any[] = await q(`
      SELECT u.id, u.nama, u.opd_id, o.nama AS opd_nama
      FROM unit u JOIN opd o ON o.id = u.opd_id`);
    const unitByName = new Map<string, string>(); // norm unit -> unit.id
    for (const ur of unitRows) unitByName.set(norm(ur.nama), ur.id);

    // Trigram set untuk fuzzy scoring
    const trigrams = (s: string): Set<string> => {
      const clean = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const t = new Set<string>();
      for (let i = 0; i + 2 < clean.length; i++) t.add(clean.slice(i, i + 3));
      return t;
    };

    // Jaccard similarity antara dua string berdasarkan trigram
    const jaccard = (a: string, b: string): number => {
      const sa = trigrams(a), sb = trigrams(b);
      if (!sa.size || !sb.size) return 0;
      let inter = 0;
      for (const t of sa) if (sb.has(t)) inter++;
      const union = sa.size + sb.size - inter;
      return union ? inter / union : 0;
    };

    // parent_unor_id -> opd.id Sipeka (untuk konteks fuzzy)
    const parentToOpd = new Map<string, string>();
    for (const u of unorOpd) {
      const n = norm(u.nama_unor);
      const opdId = opdByName.get(n);
      if (opdId) parentToOpd.set(lc(u.unor_id), opdId);
    }

    let unorNew = 0;
    if (unorRows.length > 0) {
      // v2.7: resolve all UNOR in-memory first (O(n·m) once), then batch-write (1 query)
      const resolved: Array<{ unorId: string; unitId: string | null; src: 'auto' | 'fuzzy' | null; review: boolean; nama: string }> = [];
      for (const u of unorRows) {
        const n = norm(u.nama_unor);
        let unitId = unitByName.get(n);
        let src: 'auto' | 'fuzzy' | null = unitId ? 'auto' : null;
        let review = false;
        if (!unitId) {
          const parentOpd = u.parent_unor_id ? parentToOpd.get(lc(u.parent_unor_id)) : null;
          let best: any = null;
          let bestScore = 0;
          let cands = 0;
          for (const ur of unitRows) {
            if (parentOpd && ur.opd_id !== parentOpd) continue;
            const score = jaccard(u.nama_unor, ur.nama);
            if (score > bestScore) { bestScore = score; best = ur; cands = 1; }
            else if (score === bestScore && score > 0.3) { cands++; }
          }
          if (bestScore >= 0.75 && best) {
            unitId = best.id; src = 'fuzzy'; review = cands > 1;
          } else if (bestScore >= 0.5 && best) {
            unitId = best.id; src = 'fuzzy'; review = true;
          } else {
            review = true;
          }
        }
        resolved.push({ unorId: lc(u.unor_id), unitId, src, review, nama: u.nama_unor });
      }
      // Batch upsert: all rows in a single query
      const rows = resolved.filter(r => r.unitId);
      if (rows.length > 0) {
        const values: string[] = [];
        const params: any[] = [];
        for (const r of rows) {
          params.push(r.unorId, r.unitId, r.nama, r.src || 'auto', r.review);
          values.push(`($${params.length - 4}, $${params.length - 3}::uuid, $${params.length - 2}, $${params.length - 1}, $${params.length}::boolean)`);
        }
        const res: any[] = await q(
          `INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber, review)
           SELECT 'unor', v.simeg_id, v.sipeka_id, v.nama, v.sumber, v.review
             FROM (VALUES ${values.join(', ')}) AS v(simeg_id, sipeka_id, nama, sumber, review)
           ON CONFLICT(kind, simeg_id) DO UPDATE SET
             sipeka_id = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.sipeka_id ELSE EXCLUDED.sipeka_id END,
             sumber = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.sumber ELSE EXCLUDED.sumber END,
             review = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.review ELSE EXCLUDED.review END,
             nama = CASE WHEN simeg_map.sumber = 'manual' THEN simeg_map.nama ELSE EXCLUDED.nama END
           RETURNING 1`,
          params
        );
        unorNew = res.length;
      }
    }

    // ============ KIND: PARENT-UNIT (parent UNOR -> unit Sipeka, konteks) ============
    // Untuk UNOR sub yang belum map, tetapi parent-nya = UNOR level OPD Sipeka,
    // kita simpan parent_unor_id → opd.id (bukan unit.id, tapi sebagai konteks)
    // sehingga resolve bisa fallback ke OPD jika unit spesifik tidak ada.
    const parentRows: any[] = await q(`
      SELECT u.unor_id, p.parent_unor_id, u.nama_unor
      FROM simeg_unor u
      JOIN simeg_unor_parent p ON p.unor_id = u.unor_id
      WHERE u.level='sub' AND NOT EXISTS (
        SELECT 1 FROM simeg_map m WHERE m.kind='unor' AND m.simeg_id = lower(u.unor_id)
      )`);
    let parentUnitNew = 0;
    for (const r of parentRows) {
      if (!r.parent_unor_id) continue;
      const parentOpd = parentToOpd.get(r.parent_unor_id);
      if (!parentOpd) continue;
      // Cari unit Sipeka pertama di OPD ini (fallback unit)
      const u: any[] = await q(`SELECT id FROM unit WHERE opd_id=$1 LIMIT 1`, [parentOpd]);
      if (!u.length) continue;
      const exists: any[] = await q(`SELECT id, sumber FROM simeg_map WHERE kind='parent-unit' AND simeg_id=$1`, [lc(r.unor_id)]);
      if (exists.length) {
        if (exists[0].sumber === 'manual') continue;
        await q(`UPDATE simeg_map SET sipeka_id=$1, sumber='auto', review=true, nama=$2 WHERE id=$3`,
          [u[0].id, r.nama_unor, exists[0].id]);
        continue;
      }
      await q(
        `INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber, review)
         VALUES('parent-unit', $1, $2, $3, 'auto', true)
         ON CONFLICT(kind, simeg_id) DO NOTHING`,
        [lc(r.unor_id), u[0].id, r.nama_unor]
      );
      parentUnitNew++;
    }

    // ============ KIND: JABATAN (jabatan Simeg -> jabatan Sipeka) ============
    const jabSamples: any[] = await q(`
      SELECT DISTINCT
        raw_data->>'jabatannama'     AS jabNama,
        raw_data->>'jenisjabatan'    AS jenisJabatan,
        CASE
          WHEN upper(coalesce(raw_data->>'jenisjabatan','')) LIKE '%FUNGSIONAL_UMUM%'
            THEN raw_data->>'jabatanfungsionalumumid'
          WHEN upper(coalesce(raw_data->>'jenisjabatan','')) LIKE '%FUNGSIONAL%'
            THEN raw_data->>'jabatanfungsionalid'
          WHEN upper(coalesce(raw_data->>'jenisjabatan','')) LIKE '%STRUKTURAL%'
            THEN raw_data->>'jabatanstrukturalid'
          ELSE NULL
        END AS simegJabId
      FROM asn
      WHERE raw_data IS NOT NULL
        AND raw_data->>'jabatannama' IS NOT NULL
        AND raw_data->>'jenisjabatan' IS NOT NULL`);

    const jenisMap: Record<string, string> = {
      FUNGSIONAL_UMUM: 'Pelaksana',
      FUNGSIONAL: 'Fungsional',
      STRUKTURAL: 'Struktural',
    };

    let jabatanNew = 0;
    for (const s of jabSamples) {
      if (!s.simegJabId || !s.jabNama) continue;
      const simegJabId = lc(s.simegJabId);
      const sipekaJenis = jenisMap[String(s.jenisJabatan || '').toUpperCase()];
      if (!sipekaJenis) continue;

      const jabSipeka: any[] = await q(
        `SELECT id FROM jabatan WHERE upper(nama) = $1 AND jenis = $2 LIMIT 1`,
        [s.jabNama.toUpperCase(), sipekaJenis]
      );
      if (jabSipeka.length) {
        const exists: any[] = await q(`SELECT id, sumber FROM simeg_map WHERE kind='jabatan' AND simeg_id=$1`, [simegJabId]);
        if (exists.length) {
          if (exists[0].sumber === 'manual') continue;
          await q(`UPDATE simeg_map SET sipeka_id=$1, sumber='auto', review=false, nama=$2 WHERE id=$3`,
            [jabSipeka[0].id, s.jabNama, exists[0].id]);
          continue;
        }
        await q(
          `INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber)
           VALUES('jabatan', $1, $2, $3, 'auto')
           ON CONFLICT(kind, simeg_id) DO NOTHING`,
          [simegJabId, jabSipeka[0].id, s.jabNama]
        );
        jabatanNew++;
        continue;
      }

      // Fuzzy: strip JF prefix + wildcard
      const base = s.jabNama.toUpperCase().replace(/^JF\s+/, '');
      const fuzzy: any[] = await q(
        `SELECT id FROM jabatan WHERE jenis = $1 AND upper(nama) LIKE $2 LIMIT 1`,
        [sipekaJenis, `%${base}%`]
      );
      if (fuzzy.length) {
        await q(
          `INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber, review)
           VALUES('jabatan', $1, $2, $3, 'fuzzy', true)
           ON CONFLICT(kind, simeg_id) DO NOTHING`,
          [simegJabId, fuzzy[0].id, s.jabNama]
        );
        jabatanNew++;
      }
    }

    this.cache.reload();
    return {
      siasnBridge,
      unorinduk: unorindukNew,
      unor: unorNew,
      parentUnit: parentUnitNew,
      jabatan: jabatanNew,
      message: `Build selesai: ${siasnBridge} siasn-bridge, ${unorindukNew} unorinduk, ${unorNew} unor, ${parentUnitNew} parent-unit, ${jabatanNew} jabatan`,
    };
  }

  /**
   * Coverage: % jabatan_satuan yang punya mapping, % UNOR yang punya mapping unit,
   * dan jumlah mapping per kind.
   */
  async coverage() {
    const q = (sql: string, p: any[] = []) => this.ds.query(sql, p);

    const total = await q(`SELECT count(*) c FROM jabatan_satuan`);
    const jsTotal = parseInt(total[0]?.c || 0);

    // % jabatan_satuan yang punya mapping (via 3 jalan)
    const mapped = await q(`
      SELECT count(DISTINCT js.id) c
      FROM jabatan_satuan js
      JOIN jabatan j ON j.id = js.jabatan_id
      JOIN simeg_map m ON m.kind='jabatan' AND m.sipeka_id = j.id`);
    const mappedJab = parseInt(mapped[0]?.c || 0);

    const totalUnor = await q(`SELECT count(*) c FROM simeg_unor WHERE level='sub'`);
    const unorTotal = parseInt(totalUnor[0]?.c || 0);
    const mappedUnor = await q(`SELECT count(DISTINCT simeg_id) c FROM simeg_map WHERE kind='unor'`);
    const mappedUnorCount = parseInt(mappedUnor[0]?.c || 0);

    const byKind: any[] = await q(`SELECT kind, count(*) c FROM simeg_map GROUP BY kind`);
    const byKindObj: Record<string, number> = {};
    for (const r of byKind) byKindObj[r.kind] = parseInt(r.c);

    return {
      jsTotal, mappedJab,
      pctJabatan: jsTotal ? Math.round((mappedJab / jsTotal) * 100) : 0,
      unorTotal, mappedUnorCount,
      pctUnor: unorTotal ? Math.round((mappedUnorCount / unorTotal) * 100) : 0,
      byKind: byKindObj,
    };
  }

  /** List mapping, filter per kind / review / limit */
  async listMap(params: { kind?: string; review?: boolean; limit?: number; offset?: number }) {
    const q = (sql: string, p: any[] = []) => this.ds.query(sql, p);
    const limit = Math.min(parseInt(String(params.limit), 10) || 200, 1000);
    const offset = Math.max(parseInt(String(params.offset), 10) || 0, 0);
    const where: string[] = [];
    const p: any[] = [];
    if (params.kind) { p.push(params.kind); where.push(`m.kind = $${p.length}`); }
    if (params.review !== undefined) { p.push(params.review); where.push(`m.review = $${p.length}`); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows: any[] = await q(
      `SELECT m.id, m.kind, m.simeg_id, m.sipeka_id, m.nama, m.sumber, m.review,
              CASE m.kind
                WHEN 'jabatan'   THEN (SELECT nama FROM jabatan WHERE id = m.sipeka_id)
                WHEN 'unor'      THEN (SELECT nama FROM unit WHERE id = m.sipeka_id)
                WHEN 'unorinduk' THEN (SELECT nama FROM opd WHERE id = m.sipeka_id)
              END AS sipeka_nama,
              CASE m.kind
                WHEN 'jabatan'   THEN (SELECT upper(nama) FROM jabatan WHERE id = m.sipeka_id)
                WHEN 'unor'      THEN (SELECT upper(nama) FROM unit WHERE id = m.sipeka_id)
                WHEN 'unorinduk' THEN (SELECT upper(nama) FROM opd WHERE id = m.sipeka_id)
              END AS simeg_nama_ref
       FROM simeg_map m
       ${w}
       ORDER BY m.kind, m.updated_at DESC
       LIMIT ${limit} OFFSET ${offset}`,
      p
    );
    return rows;
  }

  async createMap(body: { kind: 'jabatan' | 'unor' | 'unorinduk'; simeg_id: string; sipeka_id: string; nama?: string }) {
    if (!body?.kind || !body.simeg_id || !body.sipeka_id) {
      throw new BadRequestException('kind, simeg_id, sipeka_id wajib diisi');
    }
    const q = (sql: string, p: any[] = []) => this.ds.query(sql, p);
    const ins: any[] = await q(
      `INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber)
       VALUES($1,$2,$3,$4,'manual')
       ON CONFLICT(kind, simeg_id)
       DO UPDATE SET sipeka_id = EXCLUDED.sipeka_id, sumber = 'manual', review = false
       RETURNING *`,
      [body.kind, String(body.simeg_id).toLowerCase(), body.sipeka_id, body.nama || null]
    );
    if (!ins.length) throw new BadRequestException('Gagal membuat mapping');
    this.cache.reload();
    return ins[0];
  }

  async updateMap(id: string, body: { sipeka_id?: string; nama?: string; review?: boolean }) {
    const q = (sql: string, p: any[] = []) => this.ds.query(sql, p);
    const sets: string[] = [];
    const p: any[] = [id];
    if (body.sipeka_id) { p.push(body.sipeka_id); sets.push(`sipeka_id = $${p.length}`); }
    if (body.nama !== undefined) { p.push(body.nama); sets.push(`nama = $${p.length}`); }
    if (body.review !== undefined) { p.push(body.review); sets.push(`review = $${p.length}`); }
    if (!sets.length) throw new BadRequestException('Tidak ada field untuk di-update');
    sets.push(`updated_at = now()`);
    const upd: any[] = await q(
      `UPDATE simeg_map SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, p
    );
    if (!upd.length) throw new BadRequestException('Mapping tidak ditemukan');
    this.cache.reload();
    return upd[0];
  }

  async deleteMap(id: string) {
    const q = (sql: string, p: any[] = []) => this.ds.query(sql, p);
    const del: any[] = await q(`DELETE FROM simeg_map WHERE id=$1 RETURNING id`, [id]);
    if (!del.length) throw new BadRequestException('Mapping tidak ditemukan');
    this.cache.reload();
    return { ok: true, id };
  }
}
