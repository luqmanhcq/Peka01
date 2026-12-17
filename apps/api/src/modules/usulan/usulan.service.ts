import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PlanningService } from '../planning/planning.service';

@Injectable()
export class UsulanService {
  constructor(
    @InjectDataSource() private ds: DataSource,
    private planningService: PlanningService
  ) {}

  /**
   * Semua submission milik scope user (menu "Usulan Saya") — semua tahun,
   * opsional difilter satu tahun bila `tahun` diberikan.
   * Mengembalikan [] bila belum ada submission (tidak ada baris draf sintetis).
   */
  async listSubmissionsForUser(user: any, tahun?: number): Promise<any[]> {
    const opdId = user.opdIds?.[0];
    if (!opdId) throw new ForbiddenException('User tidak memiliki OPD');

    let scopeType: 'unit' | 'kecamatan' | null = null;
    let scopeKey: string | null = null;

    if (user.role === 'upt_kesehatan') {
      scopeType = 'unit';
      scopeKey = user.scopeUnitId;
    } else if (user.role === 'operator_pendidikan') {
      if (user.scopeKecamatan) {
        scopeType = 'kecamatan';
        scopeKey = user.scopeKecamatan;
      } else if (user.scopeUnitId) {
        scopeType = 'unit';
        scopeKey = user.scopeUnitId;
      }
    } else {
      return []; // admin/operator tidak punya submission sendiri
    }

    if (!scopeKey) return [];

    // Nama unit untuk label yang benar — JANGAN pakai UUID scopeKey sebagai label.
    let unitNama: string | null = null;
    if (scopeType === 'unit') {
      const u = await this.ds.query(`SELECT nama FROM unit WHERE id=$1`, [scopeKey]);
      unitNama = u[0]?.nama || null;
    }
    const scopeLabel =
      scopeType === 'kecamatan'
        ? scopeKey === 'LAINNYA' ? 'SD: Lainnya' : `SD Kec. ${scopeKey}`
        : user.role === 'upt_kesehatan'
          ? `UPT: ${unitNama || scopeKey}`
          : `SMP: ${unitNama || scopeKey}`;

    const params: any[] = [opdId, scopeType, scopeKey];
    let tahunFilter = '';
    if (tahun) {
      params.push(tahun);
      tahunFilter = ` AND py.tahun = $${params.length}`;
    }

    const rows = await this.ds.query(
      `SELECT ps.*, py.tahun AS tahun, o.nama AS opd_nama,
              u.nama AS unit_nama,
              u_sub.nama AS submitter_nama,
              u_sub.username AS submitter_username,
              u_ver.nama AS verifier_nama
         FROM planning_submission ps
         JOIN planning_year py ON py.id = ps.planning_year_id
         JOIN opd o ON o.id = ps.opd_id
         LEFT JOIN unit u ON u.id = CASE WHEN ps.scope_type = 'unit' THEN ps.scope_key::uuid ELSE NULL END
         LEFT JOIN users u_sub ON u_sub.id = ps.submitted_by
         LEFT JOIN users u_ver ON u_ver.id = ps.verified_by
        WHERE ps.opd_id = $1 AND ps.scope_type = $2::varchar AND ps.scope_key = $3${tahunFilter}
        ORDER BY py.tahun DESC, ps.created_at DESC`,
      params
    );

    // Baris lama yang label tersimpannya mengandung UUID (atau kosong) diperbaiki
    // dari nama unit hasil join; label yang sudah benar tidak disentuh.
    const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    return rows.map((r: any) => {
      r.tahun = Number(r.tahun);
      if (r.scope_label && !uuidRe.test(r.scope_label)) return r;
      if (r.scope_type === 'unit' && r.unit_nama) {
        const prefix = String(r.scope_label || '').startsWith('SMP') ? 'SMP' : user.role === 'operator_pendidikan' ? 'SMP' : 'UPT';
        r.scope_label = `${prefix}: ${r.unit_nama}`;
      } else {
        r.scope_label = scopeLabel;
      }
      return r;
    });
  }

  /** List submission untuk verifikasi (admin/operator OPD).
   *  `tahun` opsional: kosong = semua tahun (Pilih Semua); terisi = hanya tahun tersebut. */
  async listForVerification(tahun: number | undefined, user: any, filters: { status?: string; opdId?: string } = {}) {
    let where = '1=1';
    const params: any[] = [];
    let paramIdx = 1;

    if (tahun) {
      const yearR = await this.ds.query(`SELECT id FROM planning_year WHERE tahun=$1`, [tahun]);
      if (!yearR.length) throw new NotFoundException('Tahun tidak ditemukan');
      where = `ps.planning_year_id = $${paramIdx++}`;
      params.push(yearR[0].id);
    }

    if (user.role === 'operator') {
      // operator OPD hanya lihat OPD-nya
      const opdId = user.opdIds?.[0];
      if (!opdId) return [];
      where += ` AND ps.opd_id = $${paramIdx++}`;
      params.push(opdId);
    } else if (filters.opdId) {
      where += ` AND ps.opd_id = $${paramIdx++}`;
      params.push(filters.opdId);
    }

    if (filters.status) {
      where += ` AND ps.status = $${paramIdx++}`;
      params.push(filters.status);
    }

    const sql = `
      SELECT ps.*, py.tahun AS tahun, o.nama AS opd_nama,
             u.nama AS unit_nama,
             u_sub.nama AS submitter_nama,
             u_sub.username AS submitter_username,
             u_ver.nama AS verifier_nama
      FROM planning_submission ps
      JOIN planning_year py ON py.id = ps.planning_year_id
      JOIN opd o ON o.id = ps.opd_id
      LEFT JOIN unit u ON u.id = CASE WHEN ps.scope_type = 'unit' THEN ps.scope_key::uuid ELSE NULL END
      LEFT JOIN users u_sub ON u_sub.id = ps.submitted_by
      LEFT JOIN users u_ver ON u_ver.id = ps.verified_by
      WHERE ${where}
      ORDER BY py.tahun DESC, ps.created_at DESC
    `;

    const rows = await this.ds.query(sql, params);
    return rows.map((r: any) => ({ ...r, tahun: Number(r.tahun) }));
  }

  /** Detail submission + baris perencanaan (read-only) */
  async getDetail(submissionId: string, user: any) {
    const subRows = await this.ds.query(`
      SELECT ps.*, o.nama AS opd_nama,
             u.nama AS unit_nama,
             u_sub.nama AS submitter_nama,
             u_sub.username AS submitter_username,
             u_ver.nama AS verifier_nama
      FROM planning_submission ps
      JOIN opd o ON o.id = ps.opd_id
      LEFT JOIN unit u ON u.id = CASE WHEN ps.scope_type = 'unit' THEN ps.scope_key::uuid ELSE NULL END
      LEFT JOIN users u_sub ON u_sub.id = ps.submitted_by
      LEFT JOIN users u_ver ON u_ver.id = ps.verified_by
      WHERE ps.id = $1
    `, [submissionId]);
    const sub = subRows[0];
    if (!sub) throw new NotFoundException('Usulan tidak ditemukan');

    // Cek akses berdasar role:
    // - admin: semua
    // - operator: hanya OPD-nya
    // - role unit: hanya submission milik scope-nya sendiri (unit/kecamatan persis)
    if (user.role === 'admin') {
      // bebas
    } else if (user.role === 'operator') {
      if (!user.opdIds?.includes(sub.opd_id)) throw new ForbiddenException('OPD tidak diizinkan');
    } else if (user.role === 'upt_kesehatan' || user.role === 'operator_pendidikan') {
      const ownScopeKey = user.scopeKecamatan || user.scopeUnitId;
      const ownScopeType = user.scopeKecamatan ? 'kecamatan' : 'unit';
      if (
        !user.opdIds?.includes(sub.opd_id) ||
        !ownScopeKey ||
        sub.scope_type !== ownScopeType ||
        sub.scope_key !== ownScopeKey
      ) {
        throw new ForbiddenException('Usulan di luar scope Anda');
      }
    } else {
      throw new ForbiddenException('Akses ditolak');
    }

    // Ambil tahun dari planning_year
    const yearR = await this.ds.query(`SELECT tahun FROM planning_year WHERE id=$1`, [sub.planning_year_id]);
    const tahun = yearR[0]?.tahun;
    const tahunKolom = [tahun, tahun + 1, tahun + 2, tahun + 3, tahun + 4];

    // Ambil baris perencanaan sesuai scope
    const rows = await this.getPlanningRowsForSubmission(sub, tahun);
    
    return {
      ...sub,
      tahun,
      tahunKolom,
      rows,
      opd_nama: sub.opd_nama,
      unit_nama: sub.unit_nama,
      submitter_nama: sub.submitter_nama,
      submitter_username: sub.submitter_username,
      verifier_nama: sub.verifier_nama
    };
  }

  private async getPlanningRowsForSubmission(sub: any, tahun: number) {
    const yearR = await this.ds.query(`SELECT id FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!yearR.length) return [];
    const pyId = yearR[0].id;

    // Bangun filter unit_ids berdasarkan scope
    let unitIds: string[] = [];

    if (sub.scope_type === 'unit') {
      unitIds = [sub.scope_key];
    } else if (sub.scope_type === 'kecamatan') {
      // Ambil semua unit SD di kecamatan ini
      const kec = sub.scope_key;
      const rows = await this.ds.query(`
        SELECT unit_id FROM v_unit_kecamatan 
        WHERE opd_id = $1 AND kecamatan = $2
      `, [sub.opd_id, kec]);
      unitIds = rows.map(r => r.unit_id);
    }

    if (unitIds.length === 0) return [];

    // Query baris perencanaan (mirip getDetail tapi tanpa snapshot cache)
    const tahunKolom = [tahun, tahun + 1, tahun + 2, tahun + 3, tahun + 4];
    
    // Dapatkan jabatan_satuan yang unit/grup_unit_id-nya di unitIds
    const n = unitIds.length;
    const ph1 = unitIds.map((_, i) => `$${i + 2}`).join(',');
    const ph2 = unitIds.map((_, i) => `$${i + 2 + n}`).join(',');
    const jsRows: any[] = await this.ds.query(`
      SELECT js.id AS jsid, COALESCE(js.grup_unor_nama, gu.nama, '(Tanpa Unor)') AS unit, 
             j.nama AS jabatan, j.kelas, j.jenis, js.abk,
             js.no AS urutan, js.opd_id, o.nama AS opd_name,
             COALESCE(js.urut_grup, 999999) AS urut_grup,
             COALESCE(gu.level, 0) AS unit_level,
             gu.parent_id AS parent_unit_id,
             gu.nama AS group_unit_nama,
             COALESCE(js.grup_unit_id, js.unit_id) AS group_unit_id,
             COALESCE(js.grup_unit_id, js.unit_id)::text AS group_key,
             go.urutan AS group_urutan,
             CASE WHEN gu.nama = o.nama THEN 0 ELSE 1 END AS is_induk,
             js.is_auto AS is_auto,
             js.unit_id, js.grup_unit_id
      FROM jabatan_satuan js
      LEFT JOIN unit gu ON gu.id=COALESCE(js.grup_unit_id, js.unit_id)
      JOIN jabatan j ON j.id=js.jabatan_id
      JOIN opd o ON o.id=js.opd_id
      LEFT JOIN planning_group_order go
        ON go.opd_id = js.opd_id
       AND go.group_key = COALESCE(js.grup_unit_id, js.unit_id)::text
      WHERE js.opd_id = $1
        AND (js.unit_id IN (${ph1}) OR js.grup_unit_id IN (${ph2}))
      ORDER BY CASE WHEN go.urutan IS NOT NULL THEN 0 ELSE 1 END,
               go.urutan ASC NULLS LAST,
               CASE WHEN gu.nama = o.nama THEN 0 ELSE 1 END,
               COALESCE(gu.level, 0),
               COALESCE(js.urut_grup, 999999),
               js.no NULLS LAST,
               j.nama
    `, [sub.opd_id, ...unitIds, ...unitIds]);

    const cells: any[] = await this.ds.query(`
      SELECT jabatan_satuan_id, tahun_target, pensiun, kebutuhan, prioritas, source,
               pensiun_source, kebutuhan_source
        FROM planning_cell WHERE planning_year_id=$1 AND jabatan_satuan_id IN
          (SELECT id FROM jabatan_satuan WHERE opd_id=$2)
    `, [pyId, sub.opd_id]);

    const cellMap = new Map<string, Record<number, any>>();
    for (const c of cells) {
      if (!cellMap.has(c.jabatan_satuan_id)) cellMap.set(c.jabatan_satuan_id, {});
      const targetYear = parseInt(c.tahun_target);
      cellMap.get(c.jabatan_satuan_id)![targetYear] = {
        pensiun: parseInt(c.pensiun) || 0,
        kebutuhan: parseInt(c.kebutuhan) || 0,
        prioritas: c.prioritas === null ? null : parseInt(c.prioritas),
        source: c.source,
        pensiunSource: c.pensiun_source || 'sistem',
        kebutuhanSource: c.kebutuhan_source || 'sistem',
      };
    }

    const prioRows: any[] = await this.ds.query(`
      SELECT jabatan_satuan_id, prioritas FROM planning_prioritas WHERE planning_year_id=$1
    `, [pyId]);
    const prioMap = new Map<string, number | null>();
    for (const p of prioRows) {
      prioMap.set(p.jabatan_satuan_id, p.prioritas === null ? null : parseInt(p.prioritas));
    }

    // Hitung bezetting & pensiun otomatis (sama seperti planning service)
    const bez = await this.planningService['bezettingMap'](sub.opd_id);
    const pensiunMap = await this.planningService['pensiunByYear'](sub.opd_id, tahunKolom, bez.map);

    return jsRows.map((r: any) => {
      const cm: Record<number, any> = cellMap.get(r.jsid) || {};
      const b = bez.map.get(r.jsid) || { cpns: 0, pns: 0, pppk: 0, total: 0 };
      const pj = pensiunMap.get(r.jsid) || {};
      const bezTotal = this.planningService['bezettingTotal'](bez.map, r.jsid);

      const kebSistem = this.planningService['hitungKebutuhan'](
        parseInt(r.abk) || 0, bezTotal, pj, tahunKolom
      );

      const abkVal = parseInt(r.abk) || 0;

      const cellsArr = tahunKolom.map((t: number) => {
        const c = cm[t] || {
          pensiun: 0, kebutuhan: 0, prioritas: null, source: 'sistem',
          pensiunSource: 'sistem', kebutuhanSource: 'sistem'
        };
        const autoPensiun = Math.min(pj[t] || 0, bezTotal);
        const pensiun = c.pensiunSource === 'manual' ? Math.min(c.pensiun, bezTotal) : autoPensiun;
        let kebutuhan: number;
        if (c.kebutuhanSource === 'manual') {
          kebutuhan = Math.max(0, Math.min(c.kebutuhan, abkVal));
        } else {
          kebutuhan = Math.max(0, Math.min(kebSistem[t] || 0, abkVal));
        }
        return { pensiun, kebutuhan, prioritas: c.prioritas, source: c.source,
                 pensiunSource: c.pensiunSource, kebutuhanSource: c.kebutuhanSource };
      });

      return {
        jabatanSatuanId: r.jsid,
        opdId: r.opd_id,
        opdName: r.opd_name,
        unit: r.unit,
        unitLevel: parseInt(r.unit_level) || 0,
        parentUnitId: r.parent_unit_id || null,
        isInduk: parseInt(r.is_induk) === 0,
        groupKey: r.group_key || null,
        groupUrutan: r.group_urutan !== null && r.group_urutan !== undefined ? parseInt(r.group_urutan) : null,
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
        totalKebutuhan5Tahun: cellsArr.reduce((s, c) => s + c.kebutuhan, 0),
        kebutuhanAkhir: cellsArr[cellsArr.length - 1]?.kebutuhan || 0,
        prioritas: prioMap.get(r.jsid) ?? null,
        cells: cellsArr,
        asnCount: 0
      };
    });
  }

  /** Kirim usulan: simpan perubahan dulu, lalu ubah status ke 'dikirim' */
  async submit(tahun: number, user: any, items: any[]) {
    const yearR = await this.ds.query(`SELECT id, kirim_mulai, kirim_selesai FROM planning_year WHERE tahun=$1`, [tahun]);
    if (!yearR.length) throw new NotFoundException('Tahun tidak ditemukan');
    const pyId = yearR[0].id;
    const kirimMulai = yearR[0].kirim_mulai ? new Date(yearR[0].kirim_mulai) : null;
    const kirimSelesai = yearR[0].kirim_selesai ? new Date(yearR[0].kirim_selesai) : null;

    const opdId = user.opdIds?.[0];
    if (!opdId) throw new ForbiddenException('User tidak memiliki OPD');

    // Tentukan scope
    let scopeType: 'unit' | 'kecamatan' | null = null;
    let scopeKey: string | null = null;
    let scopeLabel: string | null = null;

    if (user.role === 'upt_kesehatan') {
      scopeType = 'unit';
      scopeKey = user.scopeUnitId;
      if (user.scopeUnitId) {
        const u = await this.ds.query(`SELECT nama FROM unit WHERE id=$1`, [user.scopeUnitId]);
        scopeLabel = `UPT: ${u[0]?.nama || user.scopeUnitId}`;
      }
    } else if (user.role === 'operator_pendidikan') {
      if (user.scopeKecamatan) {
        scopeType = 'kecamatan';
        scopeKey = user.scopeKecamatan;
        scopeLabel = user.scopeKecamatan === 'LAINNYA' ? 'SD: Lainnya' : `SD Kec. ${user.scopeKecamatan}`;
      } else if (user.scopeUnitId) {
        scopeType = 'unit';
        scopeKey = user.scopeUnitId;
        const u = await this.ds.query(`SELECT nama FROM unit WHERE id=$1`, [user.scopeUnitId]);
        scopeLabel = `SMP: ${u[0]?.nama || user.scopeUnitId}`;
      }
    } else {
      throw new ForbiddenException('Hanya role unit yang bisa kirim usulan');
    }

    if (!scopeKey) throw new BadRequestException('Scope tidak lengkap');

    // Cek status existing submission
    const existingRows = await this.ds.query(
      `SELECT * FROM planning_submission WHERE planning_year_id=$1 AND opd_id=$2 AND scope_type=$3::varchar AND scope_key=$4`,
      [pyId, opdId, scopeType, scopeKey]
    );
    const existing = existingRows[0];

    if (existing && existing.status === 'verifikasi_dinas') {
      throw new ForbiddenException('Usulan sudah diverifikasi dinas, tidak bisa diubah');
    }
    if (existing && existing.status === 'dikirim') {
      throw new ForbiddenException('Usulan sudah dikirim, tunggu verifikasi atau minta dikembalikan');
    }

    // v3.6: tegakkan masa kirim per tahun (diatur admin). NULL = tanpa batas.
    // Dicek SEBELUM perubahan sel disimpan, jadi kirim di luar masa tidak menyimpan apa pun.
    const nowW = new Date();
    const fmtTanggal = (d: Date) => d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    if (kirimMulai && nowW < kirimMulai) {
      throw new ForbiddenException(`Masa kirim usulan tahun ${tahun} belum dimulai (mulai ${fmtTanggal(kirimMulai)}).`);
    }
    if (kirimSelesai && nowW > kirimSelesai) {
      throw new ForbiddenException(`Masa kirim usulan tahun ${tahun} sudah berakhir (${fmtTanggal(kirimSelesai)}).`);
    }

    // 1. Simpan cell changes (pakai planning service saveCells logic)
    // Kita panggil planning service untuk simpan
    await this.planningService.saveCells(tahun, opdId, items, user);

    // 2. Upsert submission dengan status 'dikirim'
    const now = new Date();
    if (existing) {
      await this.ds.query(`
        UPDATE planning_submission 
        SET status='dikirim', submitted_by=$1, submitted_at=$2, catatan=null, updated_at=now()
        WHERE id=$3
      `, [user.id, now, existing.id]);
      // Audit log - build JSON in JS to avoid PG parameter type inference issues
      const beforeJson = JSON.stringify({ status: existing.status });
      const afterJson = JSON.stringify({ status: 'dikirim' });
      await this.ds.query(`
        INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
        VALUES ($1,'submit','planning_submission',$2,$3,$4,now())
      `, [user.id, existing.id, beforeJson, afterJson]);
    } else {
      const newId = await this.ds.query(`
        INSERT INTO planning_submission (planning_year_id, opd_id, scope_type, scope_key, scope_label, status, submitted_by, submitted_at)
        VALUES ($1,$2,$3::varchar,$4,$5,'dikirim',$6,$7)
        RETURNING id
      `, [pyId, opdId, scopeType, scopeKey, scopeLabel, user.id, now]);
      // Audit log - build JSON in JS to avoid PG parameter type inference issues
      const afterJson = JSON.stringify({ status: 'dikirim', scope_type: scopeType, scope_key: scopeKey });
      await this.ds.query(`
        INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
        VALUES ($1,'createSubmit','planning_submission',$2,$3,$4,now())
      `, [user.id, newId[0].id, '{}', afterJson]);
    }

    // Invalidate snapshot
    await this.planningService.invalidateSnapshot(pyId, opdId);

    return { ok: true, message: 'Usulan berhasil dikirim ke unit induk' };
  }

  /** Update status usulan (verifikasi/revisi) - admin & operator OPD */
  async updateStatus(submissionId: string, user: any, status: 'revisi' | 'verifikasi_dinas', catatan?: string) {
    const subRows = await this.ds.query(`SELECT * FROM planning_submission WHERE id=$1`, [submissionId]);
    const sub = subRows[0];
    if (!sub) throw new NotFoundException('Usulan tidak ditemukan');

    // Cek akses
    if (user.role === 'operator') {
      if (!user.opdIds?.includes(sub.opd_id)) throw new ForbiddenException('OPD tidak diizinkan');
    }
    if (!['admin', 'operator'].includes(user.role)) {
      throw new ForbiddenException('Hanya admin/unit induk yang bisa verifikasi');
    }

    const validTransitions: Record<string, string[]> = {
      draf: ['dikirim'],
      dikirim: ['revisi', 'verifikasi_dinas'],
      revisi: ['dikirim'],
      verifikasi_dinas: []
    };

    if (!validTransitions[sub.status]?.includes(status)) {
      throw new BadRequestException(`Tidak bisa mengubah status dari ${sub.status} ke ${status}`);
    }

    const now = new Date();
    await this.ds.query(`
      UPDATE planning_submission 
      SET status=$1, verified_by=$2, verified_at=$3, catatan=$4, updated_at=now()
      WHERE id=$5
    `, [status, user.id, now, catatan || null, submissionId]);

    // Audit log - build JSON in JS to avoid PG parameter type inference issues
    const beforeJson = JSON.stringify({ status: sub.status, catatan: sub.catatan });
    const afterJson = JSON.stringify({ status, catatan: catatan || null });
    await this.ds.query(`
      INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
      VALUES ($1,'verify','planning_submission',$2,$3,$4,now())
    `, [user.id, submissionId, beforeJson, afterJson]);

    // Invalidate snapshot
    const yearR = await this.ds.query(`SELECT tahun FROM planning_year WHERE id=$1`, [sub.planning_year_id]);
    if (yearR.length) {
      await this.planningService.invalidateSnapshot(sub.planning_year_id, sub.opd_id);
    }

    return { ok: true, status };
  }
}