import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../entities/user.entity';
import { hashPassword, verifyPassword } from '../../common/password.util';

@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private userRepo: Repository<User>) {}

  async list() {
    const users = await this.userRepo.find();
    const rows: any[] = [];
    for (const u of users) {
      const opdRows: any[] = await this.userRepo.manager.query(
        `SELECT o.id, o.nama FROM user_opd uo JOIN opd o ON o.id=uo.opd_id WHERE uo.user_id=$1`, [u.id]
      );
      rows.push({ id: u.id, username: u.username, nama: u.nama, role: u.role, aktif: u.aktif, opd: opdRows });
    }
    return rows;
  }

  async create(dto: any) {
    const exists = await this.userRepo.findOne({ where: { username: dto.username } });
    if (exists) throw new ForbiddenException('Username sudah dipakai');
    const hash = hashPassword(dto.password);
    const saved = await this.userRepo.save({ username: dto.username, password_hash: hash, nama: dto.nama, role: dto.role });
    if (dto.role === 'operator' && dto.opdIds && dto.opdIds.length) {
      await this.userRepo.manager.query(
        `INSERT INTO user_opd(user_id,opd_id) SELECT $1, unnest($2::uuid[])`, [saved.id, dto.opdIds]
      );
    }
    return this.getById(saved.id);
  }

  async update(id: string, dto: any) {
    if (dto.nama !== undefined) await this.userRepo.manager.query(`UPDATE users SET nama=$1 WHERE id=$2`, [dto.nama, id]);
    if (dto.role !== undefined) await this.userRepo.manager.query(`UPDATE users SET role=$1 WHERE id=$2`, [dto.role, id]);
    if (dto.aktif !== undefined) await this.userRepo.manager.query(`UPDATE users SET aktif=$1 WHERE id=$2`, [dto.aktif, id]);
    if (dto.opdIds) {
      await this.userRepo.manager.query(`DELETE FROM user_opd WHERE user_id=$1`, [id]);
      if (dto.opdIds.length) {
        await this.userRepo.manager.query(
          `INSERT INTO user_opd(user_id,opd_id) SELECT $1, unnest($2::uuid[])`, [id, dto.opdIds]
        );
      }
    }
    return this.getById(id);
  }

  async resetPassword(id: string, newPassword: string) {
    await this.userRepo.manager.query(`UPDATE users SET password_hash=$1 WHERE id=$2`, [hashPassword(newPassword), id]);
    await this.userRepo.manager.query(`UPDATE refresh_token SET revoked=true WHERE user_id=$1`, [id]);
    return { ok: true };
  }

  async changePassword(id: string, oldPw: string, newPw: string) {
    const u = await this.userRepo.findOne({ where: { id } });
    if (!u || !verifyPassword(oldPw, u.password_hash)) throw new ForbiddenException('Password lama salah');
    await this.userRepo.manager.query(`UPDATE users SET password_hash=$1 WHERE id=$2`, [hashPassword(newPw), id]);
    return { ok: true };
  }

  async getById(id: string) {
    const u = await this.userRepo.findOne({ where: { id } });
    if (!u) return null;
    const opdRows: any[] = await this.userRepo.manager.query(`SELECT opd_id FROM user_opd WHERE user_id=$1`, [id]);
    return {
      id: u.id, username: u.username, nama: u.nama, role: u.role, aktif: u.aktif,
      opdIds: opdRows.map(r => r.opd_id)
    };
  }
}
