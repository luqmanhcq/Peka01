import { Injectable, ForbiddenException, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../entities/user.entity';
import { Opd } from '../../entities/opd.entity';
import { Unit } from '../../entities/unit.entity';
import { hashPasswordAsync, verifyPasswordAsync, validatePassword } from '../../common/password.util';
import { KECAMATAN_LAMONGAN, LAINNYA_KECAMATAN, isValidScopeKecamatan, normalizeScopeKecamatan } from '../../common/kecamatan';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private userRepo: Repository<User>,
    @InjectRepository(Opd) private opdRepo: Repository<Opd>,
    @InjectRepository(Unit) private unitRepo: Repository<Unit>
  ) {}

  async list() {
    const users = await this.userRepo.find({ relations: ['scopeUnit'] });
    const rows: any[] = [];
    for (const u of users) {
      const opdRows: any[] = await this.userRepo.manager.query(
        `SELECT o.id, o.nama FROM user_opd uo JOIN opd o ON o.id=uo.opd_id WHERE uo.user_id=$1`, [u.id]
      );
      rows.push({ 
        id: u.id, 
        username: u.username, 
        nama: u.nama, 
        role: u.role, 
        aktif: u.aktif, 
        opd: opdRows,
        scopeUnitId: u.scopeUnitId,
        scopeKecamatan: u.scopeKecamatan,
        scopeUnit: u.scopeUnit ? { id: u.scopeUnit.id, nama: u.scopeUnit.nama } : null
      });
    }
    return rows;
  }

  /** Audit best-effort — kegagalan audit tidak menggagalkan operasi utama. */
  private async audit(userId: string | null, action: string, recordId: string, before: any, after: any) {
    try {
      await this.userRepo.manager.query(
        `INSERT INTO audit_log (user_id, action, table_name, record_id, before, after, ts)
         VALUES ($1,$2,'users',$3,$4,$5,now())`,
        [userId, action, recordId, JSON.stringify(before || {}), JSON.stringify(after || {})]
      );
    } catch {
      /* best-effort */
    }
  }

  async create(dto: any) {
    const exists = await this.userRepo.findOne({ where: { username: dto.username } });
    if (exists) throw new ForbiddenException('Username sudah dipakai');
    const pwErr = validatePassword(dto.password);
    if (pwErr) throw new BadRequestException(pwErr);
    
    // Validasi scope untuk role baru
    if (dto.role === 'upt_kesehatan') {
      if (!dto.scopeUnitId) throw new BadRequestException('UPT Kesehatan wajib memilih unit UPT/Puskesmas');
      const unit = await this.unitRepo.findOne({ where: { id: dto.scopeUnitId } });
      if (!unit) throw new BadRequestException('Unit UPT tidak ditemukan');
      // Pastikan unit adalah UPT/Puskesmas (di Dinas Kesehatan)
      if (!unit.nama.toUpperCase().includes('PUSKESMAS') && !unit.nama.toUpperCase().includes('UPT')) {
        throw new BadRequestException('Unit harus Puskesmas atau UPT');
      }
    }
    if (dto.role === 'operator_pendidikan') {
      const jenjang = dto.jenjang; // 'SD' atau 'SMP'
      if (!jenjang || !['SD', 'SMP'].includes(jenjang)) {
        throw new BadRequestException('Operator Pendidikan wajib memilih jenjang: SD atau SMP');
      }
      if (jenjang === 'SD') {
        if (!dto.scopeKecamatan) throw new BadRequestException('SD wajib memilih kecamatan');
        if (!isValidScopeKecamatan(dto.scopeKecamatan)) throw new BadRequestException('Kecamatan tidak valid');
      }
      if (jenjang === 'SMP') {
        if (!dto.scopeUnitId) throw new BadRequestException('SMP wajib memilih unit SMP');
        const unit = await this.unitRepo.findOne({ where: { id: dto.scopeUnitId } });
        if (!unit) throw new BadRequestException('Unit SMP tidak ditemukan');
        if (!unit.nama.toUpperCase().startsWith('SMP')) {
          throw new BadRequestException('Unit harus SMP');
        }
      }
    }

    const hash = await hashPasswordAsync(dto.password);
    const saved = await this.userRepo.save({ 
      username: dto.username, 
      password_hash: hash, 
      nama: dto.nama, 
      role: dto.role,
      scopeUnitId: dto.scopeUnitId || null,
      scopeKecamatan: normalizeScopeKecamatan(dto.scopeKecamatan)
    });
    
    // Isi user_opd otomatis untuk role baru
    if (dto.role === 'operator' && dto.opdIds && dto.opdIds.length) {
      await this.userRepo.manager.query(
        `INSERT INTO user_opd(user_id,opd_id) SELECT $1, unnest($2::uuid[])`, [saved.id, dto.opdIds]
      );
    }
    if (dto.role === 'upt_kesehatan' && saved.scopeUnitId) {
      const unit = await this.unitRepo.findOne({ where: { id: saved.scopeUnitId } });
      if (unit?.opd_id) {
        await this.userRepo.manager.query(
          `INSERT INTO user_opd(user_id,opd_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, 
          [saved.id, unit.opd_id]
        );
      }
    }
    if (dto.role === 'operator_pendidikan') {
      const opdPendidikan = await this.opdRepo.findOne({ where: { nama: 'DINAS PENDIDIKAN' } });
      if (opdPendidikan) {
        await this.userRepo.manager.query(
          `INSERT INTO user_opd(user_id,opd_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, 
          [saved.id, opdPendidikan.id]
        );
      }
    }
    
    await this.audit(saved.id, 'createUser', saved.id, {}, {
      username: saved.username, role: saved.role,
      scopeUnitId: saved.scopeUnitId, scopeKecamatan: saved.scopeKecamatan,
    });
    return this.getById(saved.id);
  }

  async update(id: string, dto: any) {
    const existing = await this.userRepo.findOne({ where: { id } });
    if (!existing) throw new NotFoundException('Pengguna tidak ditemukan');

    // Scope efektif setelah edit (dto menimpa nilai lama). Div selalu menulis
    // kedua field scope, jadi pasangan ini konsisten dengan yang ditampilkan UI.
    const targetRole = dto.role !== undefined ? dto.role : existing.role;
    let effUnitId: string | null = dto.scopeUnitId !== undefined ? (dto.scopeUnitId || null) : existing.scopeUnitId;
    let effKecamatan: string | null = dto.scopeKecamatan !== undefined
      ? normalizeScopeKecamatan(dto.scopeKecamatan)
      : normalizeScopeKecamatan(existing.scopeKecamatan);

    if (targetRole === 'operator_pendidikan') {
      if (!effUnitId && !effKecamatan) {
        throw new BadRequestException('Operator Pendidikan wajib memilih kecamatan (SD) atau unit SMP');
      }
      if (effUnitId && effKecamatan) {
        throw new BadRequestException('Operator Pendidikan hanya boleh memilih salah satu: kecamatan (SD) atau unit SMP');
      }
      if (effKecamatan && !isValidScopeKecamatan(effKecamatan)) {
        throw new BadRequestException('Kecamatan tidak valid');
      }
      if (effUnitId) {
        const unit = await this.unitRepo.findOne({ where: { id: effUnitId } });
        if (!unit) throw new BadRequestException('Unit SMP tidak ditemukan');
        if (!unit.nama.toUpperCase().startsWith('SMP')) {
          throw new BadRequestException('Unit harus SMP');
        }
      }
    } else if (targetRole === 'upt_kesehatan') {
      if (!effUnitId) throw new BadRequestException('UPT Kesehatan wajib memilih unit UPT/Puskesmas');
      const unit = await this.unitRepo.findOne({ where: { id: effUnitId } });
      if (!unit) throw new BadRequestException('Unit UPT tidak ditemukan');
      if (!unit.nama.toUpperCase().includes('PUSKESMAS') && !unit.nama.toUpperCase().includes('UPT')) {
        throw new BadRequestException('Unit harus Puskesmas atau UPT');
      }
      effKecamatan = null;
    } else {
      effUnitId = null;
      effKecamatan = null;
    }

    if (dto.nama !== undefined) await this.userRepo.manager.query(`UPDATE users SET nama=$1 WHERE id=$2`, [dto.nama, id]);
    if (dto.role !== undefined) await this.userRepo.manager.query(`UPDATE users SET role=$1 WHERE id=$2`, [dto.role, id]);
    if (dto.aktif !== undefined) await this.userRepo.manager.query(`UPDATE users SET aktif=$1 WHERE id=$2`, [dto.aktif, id]);
    if (dto.scopeUnitId !== undefined || dto.scopeKecamatan !== undefined || dto.role !== undefined) {
      await this.userRepo.manager.query(
        `UPDATE users SET scope_unit_id=$1, scope_kecamatan=$2 WHERE id=$3`, [effUnitId, effKecamatan, id]
      );
    }

    if (dto.opdIds) {
      await this.userRepo.manager.query(`DELETE FROM user_opd WHERE user_id=$1`, [id]);
      if (dto.opdIds.length) {
        await this.userRepo.manager.query(
          `INSERT INTO user_opd(user_id,opd_id) SELECT $1, unnest($2::uuid[])`, [id, dto.opdIds]
        );
      }
    }

    // Operator Pendidikan selalu terikat ke Dinas Pendidikan. Pastikan baris
    // user_opd-nya ada juga saat role diubah lewat edit (create() sudah mengisinya).
    if (targetRole === 'operator_pendidikan') {
      const opdPendidikan = await this.opdRepo.findOne({ where: { nama: 'DINAS PENDIDIKAN' } });
      if (opdPendidikan) {
        await this.userRepo.manager.query(
          `INSERT INTO user_opd(user_id,opd_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [id, opdPendidikan.id]
        );
      }
    }
    await this.audit(id, 'updateUser', id,
      { role: existing.role, aktif: existing.aktif, scopeUnitId: existing.scopeUnitId, scopeKecamatan: existing.scopeKecamatan },
      { role: targetRole, aktif: dto.aktif !== undefined ? dto.aktif : existing.aktif, scopeUnitId: effUnitId, scopeKecamatan: effKecamatan });
    return this.getById(id);
  }

  async resetPassword(id: string, newPassword: string) {
    const pwErr = validatePassword(newPassword);
    if (pwErr) throw new BadRequestException(pwErr);
    await this.userRepo.manager.query(`UPDATE users SET password_hash=$1 WHERE id=$2`, [await hashPasswordAsync(newPassword), id]);
    await this.userRepo.manager.query(`UPDATE refresh_token SET revoked=true WHERE user_id=$1`, [id]);
    await this.audit(id, 'resetPassword', id, {}, {});
    return { ok: true };
  }

  async changePassword(id: string, oldPw: string, newPw: string) {
    const pwErr = validatePassword(newPw);
    if (pwErr) throw new BadRequestException(pwErr);
    const u = await this.userRepo.findOne({ where: { id } });
    if (!u || !(await verifyPasswordAsync(oldPw, u.password_hash))) throw new ForbiddenException('Password lama salah');
    await this.userRepo.manager.query(`UPDATE users SET password_hash=$1 WHERE id=$2`, [await hashPasswordAsync(newPw), id]);
    await this.audit(id, 'changePassword', id, {}, {});
    return { ok: true };
  }

  async getById(id: string) {
    const u = await this.userRepo.findOne({ where: { id }, relations: ['scopeUnit'] });
    if (!u) return null;
    const opdRows: any[] = await this.userRepo.manager.query(`SELECT opd_id FROM user_opd WHERE user_id=$1`, [id]);
    return {
      id: u.id, username: u.username, nama: u.nama, role: u.role, aktif: u.aktif,
      opdIds: opdRows.map(r => r.opd_id),
      scopeUnitId: u.scopeUnitId,
      scopeKecamatan: u.scopeKecamatan,
      scopeUnit: u.scopeUnit ? { id: u.scopeUnit.id, nama: u.scopeUnit.nama } : null
    };
  }

  // Scope options untuk admin membuat user baru
  async getScopeOptions() {
    // Unit UPT/Puskesmas (Dinas Kesehatan)
    const uptUnits: any[] = await this.unitRepo.manager.query(`
      SELECT u.id, u.nama, o.nama AS opd_nama
      FROM unit u
      JOIN opd o ON o.id = u.opd_id
      WHERE o.nama ILIKE '%KESEHATAN%' 
        AND (u.nama ILIKE '%PUSKESMAS%' OR u.nama ILIKE '%UPT%')
      ORDER BY u.nama
    `);

    // Kecamatan untuk SD: daftar resmi 27 kecamatan Lamongan selalu ditampilkan
    // penuh; 'LAINNYA' hanya bila masih ada unit SD tanpa akhiran kecamatan.
    const kecamatanList: string[] = [...KECAMATAN_LAMONGAN];
    const lainnyaRows: any[] = await this.unitRepo.manager.query(`
      SELECT 1 FROM v_unit_kecamatan WHERE kecamatan = $1 LIMIT 1
    `, [LAINNYA_KECAMATAN]);
    if (lainnyaRows.length) kecamatanList.push(LAINNYA_KECAMATAN);

    // Unit SMP (Dinas Pendidikan)
    const smpUnits: any[] = await this.unitRepo.manager.query(`
      SELECT u.id, u.nama, o.nama AS opd_nama
      FROM unit u
      JOIN opd o ON o.id = u.opd_id
      WHERE o.nama ILIKE '%PENDIDIKAN%' 
        AND u.nama ILIKE 'SMP%'
      ORDER BY u.nama
    `);

    return {
      uptUnits,
      kecamatanList,
      smpUnits
    };
  }
}