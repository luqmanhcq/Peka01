import { Injectable, Logger, OnModuleInit, BadGatewayException, ServiceUnavailableException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom, firstValueFrom } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { SimpegToken } from '../../entities/simpeg-token.entity';
import { Asn } from '../../entities/asn.entity';
import { JabatanSatuan } from '../../entities/jabatan-satuan.entity';
import { Opd } from '../../entities/opd.entity';
import { Unit } from '../../entities/unit.entity';
import { Jabatan } from '../../entities/jabatan.entity';
import { bupUmur, tahunPensiun } from '../../common/bup';
import { SimegMapCache } from './simeg-map-cache.service';
import { AuditLog } from '../../entities/audit-log.entity';

/** Auto-seed batch: dikumpulkan per batch & flush 1x (bukan per-NIP). */
type SeedRow = { kind: 'unorinduk' | 'unor' | 'jabatan'; simegId: string; sipekaId: string; nama: string };

const SIMPEG_BASE = 'https://simpeg.lamongankab.go.id/api';
const SIMPEG_USER = process.env.SIMPEG_USER || 'bkpsdm';
const SIMPEG_PASS = process.env.SIMPEG_PASS || 'Bkpsdm123!';
const TOKEN_TTL = 43200; // 12 hours
const RATE_LIMIT_INTERVAL = 400; // ms between requests ~ 150 req/min, stays under 1000/day quota

@Injectable()
export class SimpegService implements OnModuleInit {
  private readonly logger = new Logger(SimpegService.name);

  /**
   * v2.5-B: backoff global 429.
   * Saat worker kena 429, catat waktu "jangan panggil SimPEG lagi" sampai detik ini.
   * Semua tick worker + syncNip manual cek flag ini dulu agar tidak membakar kuota.
   * reset_at = now + retryAfterSec (atau default 24 jam bila API tidak kasih header).
   */
  private rateLimit: { resetAt: number; reason: string } | null = null;
  private static readonly DEFAULT_429_RESET_SEC = 60 * 60 * 24; // 24 jam (quota harian)

  /** v2.7: antrean auto-seed simeg_map (di-flush batch di akhir batch-worker). */
  private seedQueue: SeedRow[] = [];
  /** v2.7: cache lookup jabatan_satuan by (opd,unit,jabatan) & (opd,jabatan) — O(1). */
  private jsCache: { byOpdUnitJab: Map<string, string>; loadedAt: number } | null = null;
  private static readonly JS_CACHE_TTL = 5 * 60 * 1000;

  constructor(
    private http: HttpService,
    @InjectRepository(SimpegToken) private tokenRepo: Repository<SimpegToken>,
    @InjectRepository(AuditLog) private auditRepo: Repository<AuditLog>,
    @InjectRepository(Asn) private asnRepo: Repository<Asn>,
    @InjectRepository(JabatanSatuan) private jsRepo: Repository<JabatanSatuan>,
    @InjectRepository(Opd) private opdRepo: Repository<Opd>,
    @InjectRepository(Unit) private unitRepo: Repository<Unit>,
    @InjectRepository(Jabatan) private jabRepo: Repository<Jabatan>,
    private cache: SimegMapCache,
  ) {}

  /** v2.7: restore rate-limit state from DB + preload caches at boot. */
  onModuleInit() {
    this.restoreRateLimit();
    this.ensureJsCache();
  }

  /** Get cached token or login */
  private async getValidToken(): Promise<string> {
    const cached: any[] = await this.tokenRepo.manager.query(
      `SELECT token, expires_at FROM simpeg_token ORDER BY refreshed_at DESC LIMIT 1`
    );
    if (cached.length && new Date(cached[0].expires_at) > new Date(Date.now() + 60000)) {
      return cached[0].token;
    }
    return this.loginAndStore();
  }

  private async loginAndStore(): Promise<string> {
    try {
      const resp: any = await firstValueFrom(
        this.http.post(`${SIMPEG_BASE}/publik/login`, {
          username: SIMPEG_USER,
          password: SIMPEG_PASS,
        }).pipe(
          catchError(e => { throw new BadGatewayException(`Login SimPEG gagal: ${e.message}`); })
        )
      );
      const token = resp.data?.token;
      if (!token) throw new BadGatewayException('Login SimPEG tidak mengembalikan token');
      const expiresAt = new Date(Date.now() + TOKEN_TTL * 1000);
      await this.tokenRepo.manager.query(
        `INSERT INTO simpeg_token(token, expires_at, refreshed_at) VALUES($1, $2, NOW())
         ON CONFLICT (id) DO UPDATE SET token=$1, expires_at=$2, refreshed_at=NOW()`,
        [token, expiresAt]
      );
      this.logger.log('Login SimPEG berhasil, token disimpan');
      return token;
    } catch (e) {
      this.logger.error('Login SimPEG gagal', e);
      throw e;
    }
  }


  /** v2.7: Log audit trail untuk perubahan mapping / assignment manual. */
  private async logAudit(userId: string | null, action: string, tableName: string, recordId: string | null, before: any = null, after: any = null) {
    try {
      await this.auditRepo.manager.query(
        `INSERT INTO audit_log(user_id, action, table_name, record_id, before, after, ts)
         VALUES($1, $2, $3, $4, $5::jsonb, $6::jsonb, NOW())`,
        [userId, action, tableName, recordId, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null]
      );
    } catch (e: any) {
      this.logger.warn(`audit log gagal: ${e.message}`);
    }
  }

  /**
   * v2.7: Resolve NIP → jabatan_satuan.id via SATUAN ID SIASN + cache in-memory.
   * - Lapis 1 (ID presisi): cache O(1) utk OPD/unit/jabatan via simeg_map.
   * - Lapis 2 (fuzzy nama unit): hanya DB bila cache miss.
   * - Lapis 3 (fallback exact-name): strict exact jabatan name match di OPD.
   *   TIDAK ADA fuzzy fallback — gap mapping = explicit report, bukan silent inflation.
   * Auto-seed simeg_map dikumpulkan & di-flush 1x per batch (flushSeedQueue).
   */
  private async resolveJsIdV2(du: any): Promise<{ jsId: string | null; note: string; unitId: string | null; opdId: string | null; audit: {
    simegJabatanId: string | null; simegUnorId: string | null; simegUnorindukId: string | null;
  } }> {
    const q = (sql: string, p: any[] = []) => this.asnRepo.manager.query(sql, p);
    const normUpper = (s: string) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

    // ---- Ambil ID Simegilan dari payload ----
    const unorIndukId = du.unorindukid || du.unor_induk_id || null;
    const unorId = du.unorid || du.unor_id || null;
    const jenisJab = String(du.jenisjabatan || du.jenis_jabatan || '').toUpperCase();
    let simegJabId: string | null = null;
    if (jenisJab.includes('FUNGSIONAL_UMUM')) simegJabId = du.jabatanfungsionalumumid || null;
    else if (jenisJab.includes('FUNGSIONAL')) simegJabId = du.jabatanfungsionalid || null;
    else if (jenisJab.includes('STRUKTURAL')) simegJabId = du.jabatanstrukturalid || null;

    const audit = {
      simegJabatanId: simegJabId,
      simegUnorId: unorId,
      simegUnorindukId: unorIndukId,
    };

    // ---- Lapis 1a: resolve OPD via cache (O(1)) ----
    let opdId: string | null = null;
    if (unorIndukId) opdId = this.cache.opdBySimegId(unorIndukId) || null;
    // Fallback nama: OPD by unorinduknama (cache O(1), auto-seed bila ID belum ada)
    if (!opdId && du.unorinduknama) {
      opdId = this.cache.opdIdByName(normUpper(du.unorinduknama)) || null;
      if (opdId && unorIndukId) {
        this.seedQueue.push({ kind: 'unorinduk', simegId: unorIndukId, sipekaId: opdId, nama: du.unorinduknama });
      }
    }
    // v2.7: fallback utk root UNORINDUK — coba UNOR (unit) → parent-unit → unorinduk(opd)
    if (!opdId && unorId) {
      // 1. Coba parent-unit. Target lama bisa berupa unit ATAU opd —
      //    selalu turunkan opd_id aslinya, jangan pakai sipeka_id mentah sbg opd.
      const fallback: any[] = await q(
        `SELECT coalesce(u.opd_id, pm.sipeka_id) AS opd_id
         FROM simeg_map pm
         LEFT JOIN unit u ON u.id = pm.sipeka_id
         WHERE pm.kind='parent-unit' AND lower(pm.simeg_id) = lower($1)
         LIMIT 1`,
        [unorId]
      );
      // 2. Coba unorinduk langsung untuk unorId (bukan unorIndukId) - utk BKPSDM dll
      if (!fallback.length) {
        const unorindukMap: any[] = await q(
          `SELECT sipeka_id AS opd_id FROM simeg_map WHERE kind='unorinduk' AND lower(simeg_id)=lower($1) LIMIT 1`,
          [unorId]
        );
        if (unorindukMap.length) fallback.push(unorindukMap[0]);
      }
      if (fallback.length) {
        opdId = fallback[0].opd_id;
      }
    }
    if (!opdId) {
      return { jsId: null, note: 'unit-unresolved', unitId: null, opdId: null, audit };
    }

    // ---- Lapis 1b: resolve Unit via cache (O(1)) ----
    let unitId: string | null = null;
    if (unorId) unitId = this.cache.unitBySimegId(unorId) || null;
    // Fallback: via parent-unit (untuk UNOR sub yang tak punya mapping UNOR langsung)
    // Hanya pakai bila target benar-benar unit di OPD yang sama —
    // parent-unit historis berisi unit pertama OPD secara arbitrer.
    if (!unitId && unorId) {
      const pu: any[] = await q(
        `SELECT pm.sipeka_id FROM simeg_map pm
         JOIN unit u ON u.id = pm.sipeka_id AND u.opd_id = $2
         WHERE pm.kind='parent-unit' AND lower(pm.simeg_id)=lower($1) LIMIT 1`,
        [unorId, opdId]
      );
      if (pu.length) unitId = pu[0].sipeka_id;
    }
    // Fallback nama + opd
    if (!unitId && du.unornama) {
      unitId = this.cache.unitIdByName(opdId, normUpper(du.unornama)) || null;
      if (unitId && unorId) {
        this.seedQueue.push({ kind: 'unor', simegId: unorId, sipekaId: unitId, nama: du.unornama });
      }
    }
    // Lapis 2: nama ternormalisasi via tabel alias (unit_alias) — DB exact,
    // fallback aman bila tabel belum ada. Fuzzy substring DIHAPUS karena
    // memilih unit pertama yang mengandung nama (mis. DINAS PENDIDIKAN).
    if (!unitId && du.unornama) {
      try {
        const al: any[] = await q(
          `SELECT ua.unit_id FROM unit_alias ua
           JOIN unit u ON u.id = ua.unit_id AND u.opd_id = $1
           WHERE ua.alias_norm = upper(regexp_replace(trim($2),'\\s+',' ','g'))
           LIMIT 1`,
          [opdId, du.unornama]
        );
        if (al.length) unitId = al[0].unit_id;
      } catch { /* unit_alias belum ada — abaikan */ }
    }
    if (!unitId && du.unornama) {
      const u: any[] = await q(
        `SELECT u.id FROM unit u
         WHERE u.opd_id = $1 AND upper(trim(u.nama)) = upper(trim($2))
         ORDER BY length(u.nama) LIMIT 1`,
        [opdId, du.unornama]
      );
      if (u.length) unitId = u[0].id;
    }
    // unitId boleh null → fallback OPD-level

    // ---- Lapis 1c: resolve Jabatan via cache (O(1)) ----
    let jabatanId: string | null = null;
    if (simegJabId) jabatanId = this.cache.jabatanBySimegId(simegJabId) || null;
    // Fallback nama + jenis (normalisasi: strip "JF " prefix)
    if (!jabatanId && du.jabatannama) {
      const sipekaJenis =
        jenisJab.includes('FUNGSIONAL_UMUM') ? 'Pelaksana'
        : jenisJab.includes('FUNGSIONAL') ? 'Fungsional'
        : jenisJab.includes('STRUKTURAL') ? 'Struktural'
        : null;
      if (sipekaJenis) {
        const normJab = du.jabatannama.toUpperCase().replace(/^JF\s+/i, '');
        const j: any[] = await q(
          `SELECT id FROM jabatan WHERE upper(regexp_replace(nama,'^JF\\s+','','i')) = $1 AND jenis = $2 LIMIT 1`,
          [normJab, sipekaJenis]
        );
        if (j.length) {
          jabatanId = j[0].id;
          if (simegJabId) {
            this.seedQueue.push({ kind: 'jabatan', simegId: simegJabId, sipekaId: jabatanId, nama: du.jabatannama });
          }
        }
      }
    }

    // ---- Lapis 1d: pilih jabatan_satuan (opd + unit + jabatan) via cache + DB fallback ----
    await this.ensureJsCache();
    let jsId: string | null = null;
    if (jabatanId) {
      // 1. Exact match: opd_id + unit_id + jabatan_id (cache O(1))
      if (unitId) {
        jsId = this.jsCache?.byOpdUnitJab.get(`${opdId}||${unitId}||${jabatanId}`) || null;
      }
      // 2. DB fallback exact: query DB langsung (tanpa cache global yg kontaminasi)
      if (!jsId && unitId) {
        const exact: any[] = await q(
          `SELECT id FROM jabatan_satuan WHERE opd_id=$1 AND unit_id=$2 AND jabatan_id=$3 LIMIT 1`,
          [opdId, unitId, jabatanId]
        );
        if (exact.length) jsId = exact[0].id;
      }
      // 3. DB fallback: jabatan di level OPD (unit_id IS NULL) - utk jabatan struktural OPD
      if (!jsId) {
        const opdLevel: any[] = await q(
          `SELECT id FROM jabatan_satuan WHERE opd_id=$1 AND jabatan_id=$2 AND unit_id IS NULL LIMIT 1`,
          [opdId, jabatanId]
        );
        if (opdLevel.length) jsId = opdLevel[0].id;
      }
    }
    if (jsId) {
      return { jsId, note: 'id-map', unitId, opdId, audit };
    }

    // ---- Fallback ketat: exact jabatan name match (no fuzzy/partial) ----
    if (du.jabatannama) {
      const strict: any[] = await q(
        `SELECT js.id FROM jabatan_satuan js
         JOIN jabatan j ON j.id = js.jabatan_id
         WHERE js.opd_id = $1
           AND upper(regexp_replace(j.nama,'^JF\\s+','','i')) = upper(regexp_replace($2,'^JF\\s+','','i'))
           AND (js.unit_id IS NULL OR js.unit_id = $3)
         LIMIT 1`,
        [opdId, du.jabatannama, unitId || '00000000-0000-0000-0000-000000000000']
      );
      if (strict.length) return { jsId: strict[0].id, note: 'exact-name-fallback', unitId, opdId, audit };
    }
    return { jsId: null, note: 'no-exact-match', unitId, opdId, audit };
  }

  /** v2.7: Pre-load cache jabatan_satuan (O(1) resolve di Lapis 1d).
   *  HANYA byOpdUnitJab (opd_id + unit_id + jabatan_id) -- byOpdJab & byJab DIHAPUS
   *  karena menyebabkan cross-contamination (ASN unit berbeda ter-map ke js yang sama).
   */
  private ensureJsCache(): Promise<void> {
    if (this.jsCache && Date.now() - this.jsCache.loadedAt < SimpegService.JS_CACHE_TTL) return Promise.resolve();
    if (this.jsLoadPromise) return this.jsLoadPromise;
    this.jsLoadPromise = (async () => {
      const byOpdUnitJab = new Map<string, string>();
      const rows: any[] = await this.asnRepo.manager.query(
        `SELECT opd_id, unit_id, jabatan_id, id FROM jabatan_satuan`
      );
      for (const r of rows) {
        byOpdUnitJab.set(`${r.opd_id}||${r.unit_id}||${r.jabatan_id}`, r.id);
      }
      this.jsCache = { byOpdUnitJab, loadedAt: Date.now() };
      this.jsLoadPromise = null;
    })();
    return this.jsLoadPromise;
  }

  private jsLoadPromise: Promise<void> | null = null;

  /** v2.7: Flush antrean auto-seed simeg_map (dipanggil worker tiap batch selesai). */
  async flushSeedQueue(): Promise<number> {
    if (this.seedQueue.length === 0) return 0;
    const items = this.seedQueue.splice(0, this.seedQueue.length);
    const seen = new Set<string>();
    const uniq = items.filter((i) => {
      const k = `${i.kind}||${String(i.simegId).toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    let n = 0;
    for (const it of uniq) {
      try {
        await this.asnRepo.manager.query(
          `INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber)
           VALUES($1, $2, $3, $4, 'auto')
           ON CONFLICT(kind, simeg_id) DO UPDATE SET
             sipeka_id=COALESCE(simeg_map.sipeka_id, EXCLUDED.sipeka_id),
             sumber=CASE WHEN simeg_map.sumber='manual' THEN 'manual' ELSE EXCLUDED.sumber END`,
          [it.kind, String(it.simegId).toLowerCase(), it.sipekaId, it.nama]
        );
        n++;
      } catch { /* ignore */ }
    }
    if (n > 0) this.cache.reload();
    return n;
  }

  /** Hitung BUP: otoritatif dari jabatan_siasn.bup_usai, fallback heuristik bup.ts */
  private async hitungBup(jabatanNama: string, jsId: string | null): Promise<number> {
    const normJab = jabatanNama.toUpperCase().replace(/^(JF|JP|JFU)\s+/i, '').replace(/[^A-Z0-9]/g, '');
    if (normJab) {
      const siasn: any[] = await this.asnRepo.manager.query(
        `SELECT js.bup_usai FROM jabatan_siasn js WHERE js.nama_norm = $1 LIMIT 1`,
        [normJab]
      );
      if (siasn.length && siasn[0].bup_usai) return parseInt(siasn[0].bup_usai);
    }
    if (jsId) {
      const jab: any[] = await this.jabRepo.manager.query(
        `SELECT j.jenis, j.kelas, j.nama FROM jabatan j
         JOIN jabatan_satuan js ON js.jabatan_id = j.id
         WHERE js.id = $1 LIMIT 1`,
        [jsId]
      );
      if (jab[0]) return bupUmur(jab[0].jenis, jab[0].kelas, jab[0].nama);
    }
    const jab2: any[] = await this.jabRepo.manager.query(
      `SELECT jenis, kelas, nama FROM jabatan WHERE nama ILIKE $1 LIMIT 1`,
      [`%${jabatanNama}%`]
    );
    if (jab2[0]) return bupUmur(jab2[0].jenis, jab2[0].kelas, jab2[0].nama);
    return 58;
  }

  /** Parse tanggal Simegilan: dukung DD-MM-YYYY, YYYY-MM-DD, ISO datetime. */
  private parseTanggal(v: any): Date | null {
    if (!v) return null;
    const s = String(v).trim();
    const m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (m) {
      const d = new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00Z`);
      return isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  /** Import or update ASN dari response data-utama SimPEG */
  private async upsertAsn(nip: string, du: any): Promise<Asn> {
    const { jsId, note, unitId: resolvedUnitId, audit } = await this.resolveJsIdV2(du);
    const jabatanNama = du.jabatannama || du.jabatan_nama || '';
    const bup = await this.hitungBup(jabatanNama, jsId);

    // Unit ASN: dari resolve, fallback unit slot (bila slot level OPD)
    let unitId: string | null = resolvedUnitId;
    if (!unitId && jsId) {
      const u: any[] = await this.asnRepo.manager.query(
        `SELECT unit_id FROM jabatan_satuan WHERE id=$1`, [jsId]
      );
      unitId = u[0]?.unit_id || null;
    }
    const mappingStatus = jsId
      ? (note === 'id-map' ? 'linked' : 'auto')
      : (note === 'unit-unresolved' ? 'review' : 'exception');
    const matchSource = note === 'id-map' ? 'tier1-id'
      : note === 'exact-name-fallback' ? 'tier4-name'
      : note === 'unit-unresolved' ? 'no-unit'
      : 'manual-required';

    // Parse & validate dates safely (DD-MM-YYYY didukung)
    const tglLahir = du.tgllahir || du.tgl_lahir || null;
    const tglLahirDate = this.parseTanggal(tglLahir);
    const validTglLahir = tglLahirDate ? tglLahirDate.toISOString().slice(0, 10) : null;

    let tmtPensiun: Date | null = null;
    if (du.tmtpensiun) {
      tmtPensiun = this.parseTanggal(du.tmtpensiun);
    } else if (validTglLahir && tglLahirDate) {
      const d = new Date(`${validTglLahir}T00:00:00Z`);
      d.setUTCFullYear(d.getUTCFullYear() + bup);
      if (!isNaN(d.getTime())) tmtPensiun = d;
    }
    const validTmtPensiun = tmtPensiun && !isNaN(tmtPensiun.getTime())
      ? tmtPensiun.toISOString().slice(0, 10)
      : null;

    // Normalisasi jenis (PNS/CPNS/PPPK)
    const rawJenis = (du.statuspegawai || du.jenis || '').toUpperCase();
    let jenis = rawJenis;
    if (rawJenis.includes('CPNS')) jenis = 'CPNS';
    else if (rawJenis.includes('PNS')) jenis = 'PNS';
    else if (rawJenis.includes('PPPK')) jenis = 'PPPK';

    const existing: any[] = await this.asnRepo.manager.query(
      `SELECT nip FROM asn WHERE nip=$1`,
      [nip]
    );

    const record = {
      nama: du.nama || '',
      jenis,
      jenis_jabatan: du.jenis_jabatan || '',
      unor_nama: du.unornama || du.unor_nama || '',
      unor_induk_nama: du.unorinduk_nama || du.unor_induk_nama || '',
      jabatan_nama: jabatanNama,
      tgl_lahir: validTglLahir,
      tmt_pensiun: validTmtPensiun,
      jabatan_satuan_id: jsId,
      unit_id: unitId,
      mapping_status: mappingStatus,
      match_source: matchSource,
      bup_umur: bup,
      raw_data: this.redactPii(du),
      match_note: note,
      sync_status: jsId ? 'synced' : 'enrich-needed',
      // audit ID Simegilan (dinormalisasi lowercase)
      simeg_jabatan_id: audit.simegJabatanId ? String(audit.simegJabatanId).toLowerCase() : null,
      simeg_unor_id: audit.simegUnorId ? String(audit.simegUnorId).toLowerCase() : null,
      simeg_unorinduk_id: audit.simegUnorindukId ? String(audit.simegUnorindukId).toLowerCase() : null,
      jabatan_simeg_id: audit.simegJabatanId ? String(audit.simegJabatanId).toLowerCase() : null,
      unor_simeg_id: audit.simegUnorId ? String(audit.simegUnorId).toLowerCase() : null,
      unorinduk_simeg_id: audit.simegUnorindukId ? String(audit.simegUnorindukId).toLowerCase() : null,
    };

    if (existing.length) {
      await this.asnRepo.manager.query(
        `UPDATE asn SET nama=$1, jenis=$2, jenis_jabatan=$3, unor_nama=$4, unor_induk_nama=$5,
         jabatan_nama=$6, tgl_lahir=$7, tmt_pensiun=$8, jabatan_satuan_id=$9,
         bup_umur=$10, raw_data=$11, match_note=$12, sync_status=$13,
         jabatan_simeg_id=$14, unor_simeg_id=$15, unorinduk_simeg_id=$16,
         unit_id=$17, mapping_status=$18, match_source=$19,
         last_synced_at=NOW(), updated_at=NOW()
         WHERE nip=$20`,
        [
          record.nama, record.jenis, record.jenis_jabatan, record.unor_nama, record.unor_induk_nama,
          record.jabatan_nama, record.tgl_lahir, record.tmt_pensiun,
          record.jabatan_satuan_id, record.bup_umur, JSON.stringify(record.raw_data),
          record.match_note, record.sync_status,
          record.jabatan_simeg_id, record.unor_simeg_id, record.unorinduk_simeg_id,
          record.unit_id, record.mapping_status, record.match_source,
          nip
        ]
      );
    } else {
      await this.asnRepo.manager.query(
        `INSERT INTO asn(nip, nama, jenis, jenis_jabatan, unor_nama, unor_induk_nama, jabatan_nama,
         tgl_lahir, tmt_pensiun, jabatan_satuan_id, bup_umur, raw_data,
         match_note, sync_status, jabatan_simeg_id, unor_simeg_id, unorinduk_simeg_id,
         unit_id, mapping_status, match_source,
         last_synced_at, created_at, updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,NOW(),NOW(),NOW())`,
        [
          nip, record.nama, record.jenis, record.jenis_jabatan, record.unor_nama, record.unor_induk_nama,
          record.jabatan_nama, record.tgl_lahir, record.tmt_pensiun,
          record.jabatan_satuan_id, record.bup_umur, JSON.stringify(record.raw_data),
          record.match_note, record.sync_status,
          record.jabatan_simeg_id, record.unor_simeg_id, record.unorinduk_simeg_id,
          record.unit_id, record.mapping_status, record.match_source
        ]
      );
    }
    return { nip, ...record } as any;
  }

  /** Public: fetch one NIP's data-utama and upsert */
  async syncNip(nip: string): Promise<any> {
    // v2.5-B: cek rate-limit global dulu
    if (this.rateLimit && this.rateLimit.resetAt > Date.now()) {
      const remainingSec = Math.ceil((this.rateLimit.resetAt - Date.now()) / 1000);
      return {
        nip,
        synced: false,
        rateLimited: true,
        retryAfterSec: remainingSec,
        error: `Rate limited (global pause). Coba lagi dalam ${remainingSec} detik.`,
      };
    }

    const token = await this.getValidToken();
    try {
      const resp: any = await firstValueFrom(
        this.http.get(`${SIMPEG_BASE}/publik/data-utama/${nip}`, {
          headers: { Authorization: `Bearer ${token}` }
        }).pipe(
          catchError(e => { throw new BadGatewayException(`data-utama NIP ${nip} gagal: ${e.message}`); })
        )
      );
      const du = resp.data;
      const asn = await this.upsertAsn(nip, du);
      // sukses → reset rate-limit flag
      this.rateLimit = null;
      this.persistRateLimit();
      return { nip, synced: true, nama: du.nama, jenis: asn.jenis };
    } catch (e: any) {
      if (e.response?.status === 404) {
        return { nip, synced: false, error: 'NIP tidak ditemukan di SimPEG' };
      }
      if (e.response?.status === 401) {
        await this.loginAndStore();
        return this.syncNip(nip);
      }
      if (e.response?.status === 429) {
        const retryAfterSec = parseInt(e.response?.data?.message?.match(/(\d+)\s*detik/)?.[1] || '', 10)
          || parseInt(e.response.headers?.['retry-after'], 10)
          || SimpegService.DEFAULT_429_RESET_SEC;
        this.rateLimit = {
          resetAt: Date.now() + retryAfterSec * 1000,
          reason: e.response?.data?.message || 'Quota exceeded',
        };
        this.persistRateLimit();
        this.logger.warn(`429 Rate limited. Pause sampai ${new Date(this.rateLimit.resetAt).toISOString()} (${retryAfterSec}s)`);
        return {
          nip,
          synced: false,
          rateLimited: true,
          retryAfterSec,
          error: `Rate limited: ${this.rateLimit.reason}`,
        };
      }
      throw e;
    }
  }

  /** Upload NIPs to sync queue. v2.7: audit log. */
  async enqueueNips(nips: string[], userId?: string): Promise<{ queued: number; invalid: number }> {
    const valid = nips.filter(n => /^\d{18}$/.test(n));
    const invalid = nips.length - valid.length;
    if (valid.length > 0) {
      // v2.7: bulk insert chunked (avoid per-row round-trip)
      const CHUNK = 500;
      for (let i = 0; i < valid.length; i += CHUNK) {
        const chunk = valid.slice(i, i + CHUNK);
        const vals: any[] = [];
        const sqlParts: string[] = [];
        let idx = 1;
        for (const nip of chunk) {
          sqlParts.push(`($${idx++}, $${idx++})`);
          vals.push(nip, 10);
        }
        await this.asnRepo.manager.query(
          `INSERT INTO simpeg_sync_queue(nip, priority, attempt)
           VALUES ${sqlParts.join(', ')}
           ON CONFLICT (nip) DO UPDATE SET priority=10, retry_after=NULL
           WHERE simpeg_sync_queue.attempt < 5`,
          vals
        );
      }
    }
    if (valid.length > 0) {
      await this.logAudit(userId || null, 'enqueueNips', 'simpeg_sync_queue', null, null, { queued: valid.length, invalid });
    }
    return { queued: valid.length, invalid };
  }

  /** Status: counts of queued/processing */
  async status() {
    const q: any[] = await this.asnRepo.manager.query(
      `SELECT status, count(*) FROM simpeg_sync_queue GROUP BY status`
    );
    const counts: Record<string, number> = {};
    for (const r of q) counts[r.status] = parseInt(r.count);
    return counts;
  }

  /** Daftar ASN unmatched (jabatan_satuan_id NULL) */
  async unmatched() {
    const rows: any[] = await this.asnRepo.manager.query(
      `SELECT nip, nama, jenis, jabatan_nama, unor_nama, unor_induk_nama, match_note
       FROM asn WHERE jabatan_satuan_id IS NULL
       ORDER BY nama LIMIT 200`
    );
    return rows;
  }

  /** Assign manual: set jabatan_satuan_id untuk NIP tertentu. v2.7: audit log.
   *  Guardrail: unit_id mengikuti slot; slot ABK=0 ditandai review. */
  async assignJabatan(nip: string, jabatanSatuanId: string, userId?: string) {
    const prev: any[] = await this.asnRepo.manager.query(
      `SELECT jabatan_satuan_id, unit_id FROM asn WHERE nip=$1`, [nip]
    );
    if (!prev.length) throw new BadGatewayException('NIP tidak ditemukan');
    const slot: any[] = await this.asnRepo.manager.query(
      `SELECT id, unit_id, opd_id, abk FROM jabatan_satuan WHERE id=$1`, [jabatanSatuanId]
    );
    if (!slot.length) throw new BadGatewayException('Jabatan satuan tidak ditemukan');
    const s = slot[0];
    const before = { jabatanSatuanId: prev[0].jabatan_satuan_id, unitId: prev[0].unit_id };
    const status = (s.abk ?? 0) === 0 ? 'review' : 'linked';
    if (status === 'review') {
      this.logger.warn(`assignJabatan ${nip} ke slot ABK=0 (${jabatanSatuanId}) — ditandai review`);
    }
    const updated: any[] = await this.asnRepo.manager.query(
      `UPDATE asn SET jabatan_satuan_id=$1, unit_id=$2, match_note='manual',
       mapping_status=$3, match_source='manual', sync_status='assigned', updated_at=NOW()
       WHERE nip=$4 RETURNING nip`,
      [jabatanSatuanId, s.unit_id, status, nip]
    );
    if (!updated.length) throw new BadGatewayException('NIP tidak ditemukan');
    await this.logAudit(userId || null, 'assignJabatan', 'asn', nip, before, {
      jabatanSatuanId, unitId: s.unit_id, opdId: s.opd_id, abk: s.abk, mappingStatus: status,
    });
    return { ok: true, nip, mappingStatus: status };
  }

  /** Ringkasan: jumlah ASN, unmatched, terakhir sync */
  async summary() {
    const total: any[] = await this.asnRepo.manager.query(
      `SELECT count(*) AS c FROM asn`
    );
    const unmatched: any[] = await this.asnRepo.manager.query(
      `SELECT count(*) AS c FROM asn WHERE jabatan_satuan_id IS NULL`
    );
    const lastSync: any[] = await this.asnRepo.manager.query(
      `SELECT max(last_synced_at) AS t FROM asn WHERE last_synced_at IS NOT NULL`
    );
    const perOpd: any[] = await this.asnRepo.manager.query(
      `SELECT o.nama AS opd, count(*) AS c
       FROM asn a JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
       JOIN opd o ON o.id = js.opd_id
       WHERE a.jabatan_satuan_id IS NOT NULL
       GROUP BY o.nama ORDER BY c DESC`
    );
    return {
      total: parseInt(total[0]?.c || 0),
      unmatched: parseInt(unmatched[0]?.c || 0),
      lastSynced: lastSync[0]?.t || null,
      perOpd,
    };
  }

  // ------------------------------------------------------------------
  // v2.3: SIASN mapping CRUD + coverage + import-ref + auto-map
  // ------------------------------------------------------------------

  async listJabatanMap(body: { siasn_id?: string; jabatan_id?: string }) {
    let sql = `
      SELECT jm.id, jm.jabatan_id, jm.siasn_id, jm.metode, jm.confidence,
             j.nama AS jabatan_nama, j.kelas AS jabatan_kelas, j.jenis AS jabatan_jenis,
             js.nama_asli AS siasn_nama, js.jenis AS siasn_jenis, js.jenjang AS siasn_jenjang
      FROM jabatan_mapping jm
      JOIN jabatan j ON j.id = jm.jabatan_id
      JOIN jabatan_siasn js ON js.id = jm.siasn_id
    `;
    const params: any[] = [];
    const where: string[] = [];
    if (body?.siasn_id) { params.push(body.siasn_id); where.push(`jm.siasn_id = $${params.length}`); }
    if (body?.jabatan_id) { params.push(body.jabatan_id); where.push(`jm.jabatan_id = $${params.length}`); }
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ` ORDER BY js.jenis, js.nama_asli LIMIT 500`;
    const rows: any[] = await this.jsRepo.manager.query(sql, params);
    return rows;
  }

  async createJabatanMap(body: { jabatan_id: string; siasn_id: string; confidence?: number; userId?: string }) {
    if (!body?.jabatan_id || !body?.siasn_id) {
      throw new BadRequestException('jabatan_id dan siasn_id wajib diisi');
    }
    const ins: any[] = await this.jsRepo.manager.query(
      `INSERT INTO jabatan_mapping(jabatan_id, siasn_id, metode, confidence)
       VALUES($1, $2, 'manual', COALESCE($3, 100))
       ON CONFLICT (jabatan_id, siasn_id)
       DO UPDATE SET metode='manual', confidence=COALESCE(EXCLUDED.confidence, 100)
       RETURNING id, jabatan_id, siasn_id, metode, confidence`,
      [body.jabatan_id, body.siasn_id, body.confidence ?? null]
    );
    if (!ins.length) throw new BadRequestException('Gagal membuat mapping');
    await this.logAudit(body.userId || null, 'createJabatanMap', 'jabatan_mapping', ins[0].id, null, ins[0]);
    return ins[0];
  }

  async updateJabatanMap(id: string, body: { confidence?: number; metode?: string; userId?: string }) {
    const beforeRow: any[] = await this.jsRepo.manager.query(
      `SELECT confidence, metode FROM jabatan_mapping WHERE id=$1`, [id]
    );
    const before = beforeRow.length ? beforeRow[0] : null;
    const sets: string[] = [];
    const params: any[] = [id];
    if (body.confidence !== undefined) { params.push(body.confidence); sets.push(`confidence = $${params.length}`); }
    if (body.metode) { params.push(body.metode); sets.push(`metode = $${params.length}`); }
    if (sets.length === 0) throw new BadRequestException('Tidak ada field untuk di-update');
    const upd: any[] = await this.jsRepo.manager.query(
      `UPDATE jabatan_mapping SET ${sets.join(', ')} WHERE id = $1 RETURNING id, jabatan_id, siasn_id, metode, confidence`,
      params
    );
    if (!upd.length) throw new BadRequestException('Mapping tidak ditemukan');
    await this.logAudit(body.userId || null, 'updateJabatanMap', 'jabatan_mapping', id, before, upd[0]);
    return upd[0];
  }

  async deleteJabatanMap(id: string, userId?: string) {
    const beforeRow: any[] = await this.jsRepo.manager.query(
      `SELECT * FROM jabatan_mapping WHERE id=$1`, [id]
    );
    const del: any[] = await this.jsRepo.manager.query(
      `DELETE FROM jabatan_mapping WHERE id=$1 RETURNING id`,
      [id]
    );
    if (!del.length) throw new BadRequestException('Mapping tidak ditemukan');
    await this.logAudit(userId || null, 'deleteJabatanMap', 'jabatan_mapping', id, beforeRow[0] || null, null);
    return { ok: true, id };
  }

  /**
   * Laporan kesehatan mapping (view mapping_health, migration 0037):
   * coverage per OPD — ASN terlink, slot ABK=0 terisi, slot melebihi ABK,
   * ASN tanpa tanggal/pensiun, exception/review; plus konsentrasi anomali
   * (slot dengan ASN terbanyak) dan ASN unlinked global.
   */
  async mappingHealth() {
    const perOpd: any[] = await this.jsRepo.manager.query(
      `SELECT * FROM mapping_health ORDER BY asn_di_unit_opd DESC`
    );
    const globalR: any[] = await this.jsRepo.manager.query(`
      SELECT
        count(*) total_asn,
        count(*) FILTER (WHERE jabatan_satuan_id IS NULL) asn_unlinked,
        count(*) FILTER (WHERE tgl_lahir IS NULL) asn_tgl_null,
        count(*) FILTER (WHERE tmt_pensiun IS NULL) asn_pensiun_null,
        count(*) FILTER (WHERE mapping_status = 'exception') asn_exception,
        count(*) FILTER (WHERE mapping_status = 'review') asn_review,
        count(*) FILTER (WHERE mapping_status = 'linked') asn_linked
      FROM asn`);
    const topSlots: any[] = await this.jsRepo.manager.query(`
      SELECT o.nama AS opd_nama, u.nama AS unit_nama, j.nama AS jabatan_nama,
             js.abk, count(a.nip) AS asn_n
      FROM asn a
      JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
      JOIN opd o ON o.id = js.opd_id
      LEFT JOIN unit u ON u.id = js.unit_id
      JOIN jabatan j ON j.id = js.jabatan_id
      GROUP BY o.nama, u.nama, j.nama, js.abk
      ORDER BY asn_n DESC
      LIMIT 20`);
    const byStatus: any[] = await this.jsRepo.manager.query(
      `SELECT coalesce(mapping_status, '(null)') AS status, count(*) c FROM asn GROUP BY 1 ORDER BY c DESC`
    );
    const g = globalR[0] || {};
    return {
      generatedAt: new Date().toISOString(),
      global: {
        totalAsn: parseInt(g.total_asn || 0),
        linked: parseInt(g.asn_linked || 0),
        unlinked: parseInt(g.asn_unlinked || 0),
        tglLahirNull: parseInt(g.asn_tgl_null || 0),
        pensiunNull: parseInt(g.asn_pensiun_null || 0),
        exception: parseInt(g.asn_exception || 0),
        review: parseInt(g.asn_review || 0),
        byStatus: byStatus.map((r: any) => ({ status: r.status, count: parseInt(r.c) })),
      },
      perOpd: perOpd.map((r: any) => ({
        opdId: r.opd_id,
        opdNama: r.opd_nama,
        totalUnit: parseInt(r.total_unit || 0),
        totalSlot: parseInt(r.total_slot || 0),
        slotAbk0: parseInt(r.slot_abk0 || 0),
        slotAbk0Terisi: parseInt(r.slot_abk0_terisi || 0),
        slotMelebihiAbk: parseInt(r.slot_melebihi_abk || 0),
        asnTerlink: parseInt(r.asn_terlink || 0),
        asnDiUnitOpd: parseInt(r.asn_di_unit_opd || 0),
        asnTglLahirNull: parseInt(r.asn_tgl_lahir_null || 0),
        asnPensiunNull: parseInt(r.asn_pensiun_null || 0),
        asnException: parseInt(r.asn_exception || 0),
        asnReview: parseInt(r.asn_review || 0),
      })),
      topSlots: topSlots.map((r: any) => ({
        opdNama: r.opd_nama,
        unitNama: r.unit_nama,
        jabatanNama: r.jabatan_nama,
        abk: r.abk != null ? parseInt(r.abk) : null,
        asn: parseInt(r.asn_n || 0),
      })),
    };
  }

  async coverage() {
    const siasnTotalR: any[] = await this.jsRepo.manager.query(`SELECT count(*) c FROM jabatan_siasn`);
    const siasnTotal = parseInt(siasnTotalR[0]?.c || 0) || 0;
    const mappedR: any[] = await this.jsRepo.manager.query(`SELECT count(*) c FROM jabatan_mapping`);
    const matched = parseInt(mappedR[0]?.c || 0) || 0;
    const byMetodeR: any[] = await this.jsRepo.manager.query(
      `SELECT metode, count(*) c FROM jabatan_mapping GROUP BY metode ORDER BY metode`
    );
    const lastImportR: any[] = await this.jsRepo.manager.query(`SELECT max(updated_at) t FROM jabatan_siasn`);
    return {
      siasnTotal,
      matched,
      unmapped: Math.max(0, siasnTotal - matched),
      byMetode: byMetodeR.map((r: any) => ({ metode: r.metode, count: parseInt(r.c) })),
      lastImportAt: lastImportR[0]?.t ? new Date(lastImportR[0].t).toISOString() : null,
    };
  }

  /**
   * Import ulang referensi SIASN dari JSON (fungsional & pelaksana).
   * Upsert jabatan_siasn + auto-mapping baru (auto/alias/fuzzy).
   * Mapping manual tidak dihapus.
   * v2.7: audit log + redact PII (raw_data hanya field penting).
   */
  async importRef(userId?: string) {
    const path = require('path');
    const fs = require('fs');
    const refDir = path.resolve(__dirname, '../../../../..', 'document');
    const fPath = path.join(refDir, 'referensi_jabatan_fungsional_siasn.json');
    const pPath = path.join(refDir, 'referensi_jabatan_pelaksana_siasn.json');
    let funsional: any[] = [], pelaksana: any[] = [];
    if (fs.existsSync(fPath)) {
      funsional = JSON.parse(fs.readFileSync(fPath, 'utf8')).results || [];
    }
    if (fs.existsSync(pPath)) {
      pelaksana = JSON.parse(fs.readFileSync(pPath, 'utf8')).results || [];
    }
    const all = [
      ...funsional.map((r) => ({ jenis: 'Fungsional', ...r })),
      ...pelaksana.map((r) => ({ jenis: 'Pelaksana', ...r })),
    ];

    const norm = (s: string) => String(s || '').toUpperCase().replace(/^(JF|JP|JFU)\s+/i, '').replace(/[^A-Z0-9]/g, '');
    let upsert = 0, autoMap = 0, fuzzyMap = 0, aliasMap = 0, unmapped = 0;

    for (const r of all) {
      const nNorm = norm(r.nama);
      if (!nNorm) continue;

      const bupUsia = r.bupUsia ?? r.bup_usia ?? null;
      const jenjang = String(r.jenjang || r.jenis_jabatan_umum_id || '');
      const cepatKode = String(r.cepatKode || r.cepat_kode || '');
      const kodeMenpan = String(r.kode_menpan || '');
      const status = String(r.status || '');

      const up: any[] = await this.jsRepo.manager.query(
        `INSERT INTO jabatan_siasn(jenis, nama_asli, nama_norm, jenjang, bup_usai, cepat_kode, kode_menpan, status)
         VALUES($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT(nama_norm) DO UPDATE SET
           jenis=EXCLUDED.jenis, nama_asli=EXCLUDED.nama_asli,
           jenjang=EXCLUDED.jenjang, bup_usai=EXCLUDED.bup_usai,
           cepat_kode=EXCLUDED.cepat_kode, kode_menpan=EXCLUDED.kode_menpan, status=EXCLUDED.status
         RETURNING id`,
        [r.jenis, r.nama, nNorm, jenjang || null, bupUsia || null, cepatKode || null, kodeMenpan || null, status || null]
      );
      const siasnId = up[0].id;
      upsert++;

      // Cek mapping yang sudah ada (manual tidak dihapus)
      const existing: any[] = await this.jsRepo.manager.query(
        `SELECT metode FROM jabatan_mapping WHERE siasn_id=$1`,
        [siasnId]
      );
      if (existing.some((e: any) => e.metode === 'manual')) continue; // skip manual

      // Auto map: jabatan DB yang nama_norm-nya sama
      const autoMatch: any[] = await this.jsRepo.manager.query(
        `SELECT j.id, j.jenis FROM jabatan j
         WHERE upper(j.nama) = $1 OR j.nama = $2
           AND j.jenis IN ('Fungsional','Pelaksana')`,
        [nNorm, r.nama]
      );
      let matched = false;
      if (autoMatch.length) {
        for (const m of autoMatch) {
          await this.jsRepo.manager.query(
            `INSERT INTO jabatan_mapping(jabatan_id, siasn_id, metode, confidence)
             VALUES($1, $2, 'auto', 100) ON CONFLICT(jabatan_id, siasn_id) DO NOTHING`,
            [m.id, siasnId]
          );
          autoMap++;
        }
        matched = true;
      }
      if (matched) continue;

      // Fuzzy: strip suffix jenjang, cari prefix
      const base = nNorm.replace(/(TERAMPIL|MAHIR|PENYELIA|PEMULA|AHLIPERTAMA|AHLIMUDA|AHLIMADYA|AHLIUTAMA|AHLIGENIUS)$/, '');
      if (base.length >= 4) {
        const fuzzy: any[] = await this.jsRepo.manager.query(
          `SELECT j.id FROM jabatan j
           WHERE j.jenis = $1
             AND upper(replace(j.nama, ' ', '')) LIKE $2 || '%'
           LIMIT 5`,
          [r.jenis, base]
        );
        if (fuzzy.length) {
          for (const f of fuzzy.slice(0, 1)) {
            await this.jsRepo.manager.query(
              `INSERT INTO jabatan_mapping(jabatan_id, siasn_id, metode, confidence)
               VALUES($1, $2, 'fuzzy', 80) ON CONFLICT(jabatan_id, siasn_id) DO NOTHING`,
              [f.id, siasnId]
            );
            fuzzyMap++;
          }
          continue;
        }
      }
      unmapped++;
    }

    return {
      total: all.length,
      upsert,
      autoMap,
      fuzzyMap,
      aliasMap,
      unmapped,
    };
  }

  // ------------------------------------------------------------------
  // v2.4: Enrich (3 scope: nip/opd/all) + queue status
  // ------------------------------------------------------------------

  /**
   * Enrich: isi simpeg_sync_queue untuk NIP tertentu / per OPD / semua.
   * - scope='nip'  → nips[] wajib diisi (1..N NIP)
   * - scope='opd'  → opdId wajib, ambil semua NIP di OPD tsb dari asn
   * - scope='all'  → seluruh NIP di asn + yang sudah pending di queue
   * - scope='unit-unresolved'    → NIP ASN yang match_note='unit-unresolved' (auto-scope)
   * - scope='jab-unit-missing'   → NIP ASN yang match_note='jab-unit-missing' (auto-scope)
   *
   * Return: { queued, alreadyQueued, skipped }
   */
  async enrich(body: {
    scope: 'nip' | 'opd' | 'all' | 'unit-unresolved' | 'jab-unit-missing';
    nips?: string[];
    opdId?: string;
    priority?: number;
    userId?: string;
  }) {
    const { scope, nips = [], opdId, priority: prioOverride } = body;
    let targetNips: string[] = [];
    let priority = 10; // default high untuk nip-scope

    if (scope === 'nip') {
      if (!nips || nips.length === 0) {
        throw new BadRequestException('nips[] wajib diisi untuk scope=nip');
      }
      // Validasi format 18 digit
      const valid = nips.filter(n => /^\d{18}$/.test(n));
      const invalid = nips.length - valid.length;
      targetNips = valid;
      priority = 20; // higher priority for explicit NIP requests
      if (invalid > 0) {
        this.logger.warn(`${invalid} NIP tidak valid (bukan 18 digit)`);
      }
    } else if (scope === 'opd') {
      if (!opdId) {
        throw new BadRequestException('opdId wajib diisi untuk scope=opd');
      }
      // Ambil semua NIP dari asn yang jabatan_satuan_id-nya ada di OPD tsb
      const rows: any[] = await this.asnRepo.manager.query(
        `SELECT DISTINCT a.nip FROM asn a
         JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id
         WHERE js.opd_id = $1`,
        [opdId]
      );
      targetNips = rows.map(r => r.nip);
      priority = 10;
    } else if (scope === 'all') {
      // Ambil semua NIP dari asn (termasuk yang belum ter-resolve)
      const rows: any[] = await this.asnRepo.manager.query(
        `SELECT DISTINCT nip FROM asn`
      );
      targetNips = rows.map(r => r.nip);
      priority = 5; // lower priority for bulk
    } else if (scope === 'unit-unresolved') {
      // Auto-scope: ambil semua NIP ASN yang match_note='unit-unresolved'
      const rows: any[] = await this.asnRepo.manager.query(
        `SELECT DISTINCT nip FROM asn WHERE match_note = 'unit-unresolved'`
      );
      targetNips = rows.map(r => r.nip);
      priority = 15; // medium-high, lebih penting dari all
      this.logger.log(`enrich unit-unresolved: ${targetNips.length} NIP butuh re-resolve unit`);
    } else if (scope === 'jab-unit-missing') {
      // Auto-scope: ambil semua NIP ASN yang match_note='jab-unit-missing'
      const rows: any[] = await this.asnRepo.manager.query(
        `SELECT DISTINCT nip FROM asn WHERE match_note = 'jab-unit-missing'`
      );
      targetNips = rows.map(r => r.nip);
      priority = 8; // medium, lebih rendah dari unit-unresolved
      this.logger.log(`enrich jab-unit-missing: ${targetNips.length} NIP butuh jabatan_satuan baru`);
    } else {
      throw new BadRequestException('scope harus nip, opd, all, unit-unresolved, atau jab-unit-missing');
    }

    if (prioOverride !== undefined) priority = prioOverride;

    if (targetNips.length === 0) {
      return { queued: 0, alreadyQueued: 0, skipped: 0 };
    }

    // Check existing queue entries
    const existing: any[] = await this.asnRepo.manager.query(
      `SELECT nip, status FROM simpeg_sync_queue WHERE nip = ANY($1)`,
      [targetNips]
    );
    const existingSet = new Set(existing.map(r => r.nip));
    const newNips = targetNips.filter(n => !existingSet.has(n));
    const alreadyQueued = existingSet.size;

    // v2.7: Bulk insert new entries (chunked, not per-row)
    let queued = 0;
    const CHUNK = 500;
    for (let i = 0; i < newNips.length; i += CHUNK) {
      const chunk = newNips.slice(i, i + CHUNK);
      const vals: any[] = [];
      const sqlParts: string[] = [];
      let idx = 1;
      for (const nip of chunk) {
        sqlParts.push(`($${idx++}, $${idx++}, $${idx++})`);
        vals.push(nip, priority, scope);
      }
      await this.asnRepo.manager.query(
        `INSERT INTO simpeg_sync_queue(nip, priority, attempt, status, scope)
         VALUES ${sqlParts.join(', ')}
         ON CONFLICT (nip) DO UPDATE SET priority=EXCLUDED.priority, retry_after=NULL, status='pending', scope=EXCLUDED.scope
         WHERE simpeg_sync_queue.attempt < 5`,
        vals
      );
      queued += chunk.length;
    }

    this.logger.log(`enrich scope=${scope}: queued ${queued}, alreadyQueued ${alreadyQueued}`);
    return { queued, alreadyQueued, skipped: targetNips.length - queued - alreadyQueued };
  }

  /** Status queue: pending, processing, done, failed counts + ETA */
  async queueStatus() {
    const counts: any[] = await this.asnRepo.manager.query(
      `SELECT status, count(*) c FROM simpeg_sync_queue GROUP BY status`
    );
    const result: Record<string, number> = {};
    for (const r of counts) result[r.status] = parseInt(r.c) || 0;

    const pending = result['pending'] || 0;
    const processing = result['processing'] || 0;
    const done = result['done'] || 0;
    const failed = result['failed'] || 0;

    // ETA: worker ambil 5 per tick, tick tiap 30s → ~10 req/menit konservatif
    // Tapi rate dibatasi 400ms/req → ~150 req/menit (memicu quota 1000/hari)
    const ratePerMin = 150;
    const remainingMinutes = Math.ceil((pending + processing) / ratePerMin);

    const lastProcessed: any[] = await this.asnRepo.manager.query(
      `SELECT max(updated_at) t FROM simpeg_sync_queue WHERE status IN ('done', 'skipped')`
    );

    return {
      pending,
      processing,
      done,
      failed,
      total: pending + processing + done + failed,
      estimatedMinutes: pending > 0 ? remainingMinutes : 0,
      lastProcessedAt: lastProcessed[0]?.t || null,
    };
  }

  // ------------------------------------------------------------------
  // v2.5: Progress + Result per NIP (panel UI)
  // ------------------------------------------------------------------

  /** v2.5: Status rate-limit global (untuk UI + worker). */
  rateLimitStatus(): {
    paused: boolean;
    resetAt: number | null;
    resetAtIso: string | null;
    remainingSec: number;
    reason: string | null;
  } {
    const active = this.rateLimit && this.rateLimit.resetAt > Date.now();
    if (!active) {
      return { paused: false, resetAt: null, resetAtIso: null, remainingSec: 0, reason: null };
    }
    const remainingSec = Math.ceil((this.rateLimit!.resetAt - Date.now()) / 1000);
    return {
      paused: true,
      resetAt: this.rateLimit!.resetAt,
      resetAtIso: new Date(this.rateLimit!.resetAt).toISOString(),
      remainingSec,
      reason: this.rateLimit!.reason,
    };
  }

  /**
   * Progress agregat dari tabel simpeg_result (write-through worker).
   * Fallback ke simpeg_sync_queue bila simpeg_result masih kosong.
   */
  async progress() {
    const q: any[] = await this.asnRepo.manager.query(
      `SELECT status, count(*) c FROM simpeg_result GROUP BY status`
    );
    const counts: Record<string, number> = {};
    for (const r of q) counts[r.status] = parseInt(r.c) || 0;
    const done = counts['done'] || 0;
    const failed = counts['failed'] || 0;
    const skipped = counts['skipped'] || 0;
    const pending = (counts['pending'] || 0) + (counts['processing'] || 0);
    const total = done + failed + skipped + pending;

    // Bila simpeg_result masih kosong, ambil dari queue
    let totalEff = total;
    if (total === 0) {
      const qc: any[] = await this.asnRepo.manager.query(
        `SELECT status, count(*) c FROM simpeg_sync_queue GROUP BY status`
      );
      for (const r of qc) counts[r.status] = parseInt(r.c) || 0;
      const p = (counts['pending'] || 0) + (counts['processing'] || 0);
      totalEff = (counts['done'] || 0) + (counts['skipped'] || 0) + (counts['failed'] || 0) + p;
    }

    // Quota: max 1000 req/hari → ETA realistis
    const etaMenit = pending > 0 ? Math.ceil(pending / 150) : 0;
    const lastProcessed: any[] = await this.asnRepo.manager.query(
      `SELECT max(updated_at) t FROM simpeg_result`
    );

    const rl = this.rateLimitStatus();
    return {
      total: totalEff,
      done,
      failed,
      skipped,
      pending,
      pct: totalEff > 0 ? Math.round(((done + skipped) / totalEff) * 100) : 0,
      etaMenit,
      lastProcessedAt: lastProcessed[0]?.t || null,
      // v2.5-B: status rate-limit
      rateLimited: rl.paused,
      rateLimitResetAt: rl.resetAtIso,
      rateLimitRemainingSec: rl.remainingSec,
      rateLimitReason: rl.reason,
    };
  }

  /**
   * Hasil sinkron per NIP (panel "Hasil Sinkron per NIP").
   * Query dinamis: status / q / opdId / limit.
   * Source: tabel simpeg_result + JOIN asn + opd + unit untuk konteks.
   */
  async getResult(params: {
    status?: string;
    q?: string;
    opdId?: string;
    opdIds?: string[];
    limit?: number;
    offset?: number;
  }) {
    const { status, q, opdId } = params;
    const limit = Math.min(parseInt(String(params.limit), 10) || 200, 500);
    const offset = Math.max(parseInt(String(params.offset), 10) || 0, 0);

    const where: string[] = [];
    const vals: any[] = [];
    if (status) { vals.push(status); where.push(`r.status = $${vals.length}`); }
    if (q) {
      vals.push(`%${q}%`);
      where.push(`(r.nip ILIKE $${vals.length} OR r.nama ILIKE $${vals.length})`);
    }
    if (opdId) { vals.push(opdId); where.push(`r.opd_id = $${vals.length}`); }
    else if (params.opdIds && params.opdIds.length > 0) {
      // Operator scope: filter by their opdIds
      vals.push(params.opdIds);
      where.push(`r.opd_id = ANY($${vals.length})`);
    }

    const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const rows: any[] = await this.asnRepo.manager.query(
      `SELECT r.nip, r.status, r.nama, r.last_error, r.last_synced_at, r.opd_id, r.unit_id,
              o.nama AS opd_nama, u.nama AS unit_nama
       FROM simpeg_result r
       LEFT JOIN opd o ON o.id = r.opd_id
       LEFT JOIN unit u ON u.id = r.unit_id
       ${whereSql}
       ORDER BY r.updated_at DESC
       LIMIT ${limit} OFFSET ${offset}`,
      vals
    );

    // Aggregate counts untuk filter chips
    const cnt: any[] = await this.asnRepo.manager.query(
      `SELECT status, count(*) c FROM simpeg_result GROUP BY status`
    );
    const counts: Record<string, number> = {};
    for (const c of cnt) counts[c.status] = parseInt(c.c) || 0;

    return { rows, counts, limit, offset };
  }

  /**
   * v2.5: Count ASN yang butuh enrich per scope (unit-unresolved / jab-unit-missing)
   * — untuk badge jumlah di UI.
   */
  async enrichCounts() {
    const r: any[] = await this.asnRepo.manager.query(
      `SELECT
         count(*) FILTER (WHERE match_note = 'unit-unresolved') AS unit_unresolved,
         count(*) FILTER (WHERE match_note = 'jab-unit-missing') AS jab_missing
       FROM asn`
    );
    const x = r[0] || {};
    return {
      unitUnresolved: parseInt(x.unit_unresolved || 0),
      jabUnitMissing: parseInt(x.jab_missing || 0),
    };
  }

  /**
   * v2.5-C: Status coverage cross-mapping (untuk panel UI)
   * Dipanggil via SimegMapService di controller.
   */
  async simegMapCoverage() {
    const jsTotalR: any[] = await this.asnRepo.manager.query(`SELECT count(*) c FROM jabatan_satuan`);
    const jsTotal = parseInt(jsTotalR[0]?.c || 0);
    const mappedJabR: any[] = await this.asnRepo.manager.query(
      `SELECT count(DISTINCT js.id) c FROM jabatan_satuan js
       JOIN jabatan j ON j.id = js.jabatan_id
       JOIN simeg_map m ON m.kind='jabatan' AND m.sipeka_id = j.id`
    );
    const mappedJab = parseInt(mappedJabR[0]?.c || 0);
    const unorTotalR: any[] = await this.asnRepo.manager.query(`SELECT count(*) c FROM simeg_unor WHERE level='sub'`);
    const unorTotal = parseInt(unorTotalR[0]?.c || 0);
    const mappedUnorR: any[] = await this.asnRepo.manager.query(`SELECT count(DISTINCT simeg_id) c FROM simeg_map WHERE kind='unor'`);
    const mappedUnorCount = parseInt(mappedUnorR[0]?.c || 0);
    const byKindR: any[] = await this.asnRepo.manager.query(`SELECT kind, count(*) c FROM simeg_map GROUP BY kind`);
    const byKindObj: Record<string, number> = {};
    for (const r of byKindR) byKindObj[r.kind] = parseInt(r.c);

    return {
      jsTotal, mappedJab,
      pctJabatan: jsTotal ? Math.round((mappedJab / jsTotal) * 100) : 0,
      unorTotal, mappedUnorCount,
      pctUnor: unorTotal ? Math.round((mappedUnorCount / unorTotal) * 100) : 0,
      byKind: byKindObj,
    };
  }

  /** Re-run auto-map untuk siasn yang belum ada mapping (tanpa hapus manual). v2.7: audit log. */
  async autoMap(userId?: string) {
    const norm = (s: string) => String(s || '').toUpperCase().replace(/^(JF|JP|JFU)\s+/i, '').replace(/[^A-Z0-9]/g, '');
    const siasnRows: any[] = await this.jsRepo.manager.query(
      `SELECT js.id, js.nama_norm, js.jenis, js.jenjang
       FROM jabatan_siasn js
       WHERE NOT EXISTS (SELECT 1 FROM jabatan_mapping jm WHERE jm.siasn_id = js.id)`
    );
    let matched = 0, fuzzy = 0;
    for (const s of siasnRows) {
      // Auto
      const auto: any[] = await this.jsRepo.manager.query(
        `SELECT j.id FROM jabatan j
         WHERE j.jenis = $1
           AND (upper(replace(j.nama, ' ', '')) = $2 OR j.nama = $3)
         LIMIT 5`,
        [s.jenis, s.nama_norm, s.nama_norm.replace(/^[A-Z]+/g, '')]
      );
      if (auto.length) {
        for (const a of auto) {
          await this.jsRepo.manager.query(
            `INSERT INTO jabatan_mapping(jabatan_id, siasn_id, metode, confidence)
             VALUES($1, $2, 'auto', 100) ON CONFLICT(jabatan_id, siasn_id) DO NOTHING`,
            [a.id, s.id]
          );
        }
        matched++;
        continue;
      }
      // Fuzzy
      const base = s.nama_norm.replace(/(TERAMPIL|MAHIR|PENYELIA|PEMULA|AHLIPERTAMA|AHLIMUDA|AHLIMADYA|AHLIUTAMA|AHLIGENIUS)$/, '');
      if (base.length >= 4) {
        const fz: any[] = await this.jsRepo.manager.query(
          `SELECT j.id FROM jabatan j WHERE j.jenis = $1
           AND upper(replace(j.nama, ' ', '')) LIKE $2 || '%' LIMIT 3`,
          [s.jenis, base]
        );
        if (fz.length) {
          await this.jsRepo.manager.query(
            `INSERT INTO jabatan_mapping(jabatan_id, siasn_id, metode, confidence)
             VALUES($1, $2, 'fuzzy', 80) ON CONFLICT(jabatan_id, siasn_id) DO NOTHING`,
            [fz[0].id, s.id]
          );
          fuzzy++;
          continue;
        }
      }
    }
    if (matched + fuzzy > 0) {
      await this.logAudit(userId || null, 'autoMap', 'jabatan_mapping', null, null, { matched, fuzzy });
    }
    return { unmatched: siasnRows.length, matched, fuzzy };
  }

  /**
   * v2.7: Redact PII — simpan hanya field esensial ke raw_data,
   * hapus data sensitif (nomor telepon, alamat, dll) untuk keamanan.
   * Field yang dipertahankan: nid/nip, nama, jabatan, unit, jenis, tgl lahir.
   */
  private redactPii(du: any): any {
    if (!du) return null;
    const keep = ['nid', 'nip', 'nama', 'jabatannama', 'jabatan_nama',
                  'unornama', 'unor_nama', 'unorinduk_nama', 'unor_induk_nama',
                  'unorindukid', 'unor_id', 'unorinduknama', 'unorinduk_induk_nama',
                  'jenisjabatan', 'jenis_jabatan', 'statuspegawai', 'jenis',
                  'tgllahir', 'tgl_lahir', 'tmtpensiun', 'tmt_pensiun',
                  'jabatanstrukturalid', 'jabatanfungsionalid', 'jabatanfungsionalumumid'];
    const redacted: Record<string, any> = {};
    for (const k of keep) {
      if (du[k] !== undefined) redacted[k] = du[k];
    }
    // Also preserve IDs used for mapping
    if (du.unorindukid) redacted.unorindukid = du.unorindukid;
    if (du.unorid) redacted.unorid = du.unorid;
    return redacted;
  }

  /** v2.7: Persist rate-limit state ke DB agar tidak hilang saat restart API. */
  async persistRateLimit() {
    if (!this.rateLimit) {
      await this.asnRepo.manager.query(
        `DELETE FROM simpeg_rl_state WHERE id=1`
      );
      return;
    }
    await this.asnRepo.manager.query(
      `CREATE TABLE IF NOT EXISTS simpeg_rl_state (
        id INTEGER PRIMARY KEY,
        reset_at TIMESTAMPTZ,
        reason TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )`
    );
    await this.asnRepo.manager.query(
      `INSERT INTO simpeg_rl_state(id, reset_at, reason, updated_at)
       VALUES(1, to_timestamp($1/1000.0), $2, NOW())
       ON CONFLICT(id) DO UPDATE SET reset_at=EXCLUDED.reset_at, reason=EXCLUDED.reason, updated_at=NOW()`,
      [this.rateLimit.resetAt, this.rateLimit.reason]
    );
  }

  /** v2.7: Restore rate-limit state dari DB saat boot. */
  async restoreRateLimit() {
    try {
      const rows: any[] = await this.asnRepo.manager.query(
        `SELECT reset_at, reason FROM simpeg_rl_state WHERE id=1`
      );
      if (rows.length && new Date(rows[0].reset_at).getTime() > Date.now()) {
        this.rateLimit = {
          resetAt: new Date(rows[0].reset_at).getTime(),
          reason: rows[0].reason || 'Restored from DB',
        };
        this.logger.log(`Rate-limit state restored: paused until ${new Date(rows[0].reset_at).toISOString()}`);
      }
    } catch {
      // table might not exist yet
    }
  }
}
