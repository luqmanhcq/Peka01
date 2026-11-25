import { Injectable, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { User } from '../../entities/user.entity';
import { verifyPassword, sha256 } from '../../common/password.util';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private userRepo: Repository<User>,
    private jwt: JwtService
  ) {}

  async login(username: string, password: string) {
    const user = await this.userRepo.findOne({ where: { username } });
    if (!user || !verifyPassword(password, user.password_hash)) {
      throw new UnauthorizedException('Kredensial salah');
    }
    if (!user.aktif) throw new BadRequestException('Akun nonaktif');

    const accessToken = await this.jwt.signAsync(
      { sub: user.id, role: user.role, username: user.username },
      { expiresIn: '15m' }
    );
    const refreshToken = randomUUID();
    await this.userRepo.manager.query(
      `INSERT INTO refresh_token(user_id, token_hash, expires_at)
       VALUES($1, $2, now() + interval '7 days')`,
      [user.id, sha256(refreshToken)]
    );
    let opdIds: string[] = [];
    const opdRows: any[] = await this.userRepo.manager.query(
      `SELECT opd_id FROM user_opd WHERE user_id=$1`, [user.id]
    );
    opdIds = opdRows.map(r => r.opd_id);

    return {
      accessToken,
      refreshToken,
      user: { id: user.id, nama: user.nama, role: user.role, opdIds }
    };
  }

  async refresh(refreshToken: string) {
    const tokenHash = sha256(refreshToken);
    const found: any[] = await this.userRepo.manager.query(
      `SELECT rt.user_id, u.username, u.role FROM refresh_token rt
       JOIN users u ON u.id = rt.user_id
       WHERE rt.token_hash=$1 AND rt.revoked=false AND rt.expires_at > now()`,
      [tokenHash]
    );
    if (!found.length) throw new UnauthorizedException('Refresh token tidak valid');
    const u = found[0];
    const accessToken = await this.jwt.signAsync(
      { sub: u.user_id, role: u.role, username: u.username },
      { expiresIn: '15m' }
    );
    return { accessToken };
  }

  async logout(refreshToken: string) {
    await this.userRepo.manager.query(
      `UPDATE refresh_token SET revoked=true WHERE token_hash=$1`,
      [sha256(refreshToken)]
    );
  }
}
