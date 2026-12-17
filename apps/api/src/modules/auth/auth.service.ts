import { Injectable, UnauthorizedException, BadRequestException, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { User } from '../../entities/user.entity';
import { verifyPasswordAsync, sha256 } from '../../common/password.util';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  // Rate limit login in-memory (per proses): 10x gagal / 15 menit per (IP+username) → kunci 15 menit.
  private readonly loginAttempts = new Map<string, { count: number; resetAt: number; lockedUntil: number }>();
  private static readonly LOGIN_MAX_FAIL = 10;
  private static readonly LOGIN_WINDOW_MS = 15 * 60 * 1000;

  constructor(
    @InjectRepository(User) private userRepo: Repository<User>,
    private jwt: JwtService
  ) {}

  private loginKey(username: string, ip?: string) {
    return `${ip || '-'}|${String(username || '').toLowerCase()}`;
  }

  private assertLoginNotLocked(key: string) {
    const rec = this.loginAttempts.get(key);
    if (!rec) return;
    const now = Date.now();
    if (rec.lockedUntil && now < rec.lockedUntil) {
      throw new HttpException('Terlalu banyak percobaan login. Coba lagi nanti.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (now > rec.resetAt) this.loginAttempts.delete(key);
  }

  private recordLoginFailure(key: string) {
    const now = Date.now();
    const rec = this.loginAttempts.get(key);
    if (!rec || now > rec.resetAt) {
      this.loginAttempts.set(key, { count: 1, resetAt: now + AuthService.LOGIN_WINDOW_MS, lockedUntil: 0 });
      return;
    }
    rec.count += 1;
    if (rec.count >= AuthService.LOGIN_MAX_FAIL) {
      rec.lockedUntil = now + AuthService.LOGIN_WINDOW_MS;
      this.logger.warn(`Login terkunci sementara: ${key}`);
    }
  }

  /** Bersihkan token kedaluwarsa agar tabel refresh_token tidak membengkak. Best-effort. */
  private async cleanupRefreshTokens() {
    try {
      await this.userRepo.manager.query(
        `DELETE FROM refresh_token WHERE expires_at < now() AND revoked = true`
      );
      await this.userRepo.manager.query(
        `DELETE FROM refresh_token WHERE expires_at < now() - interval '7 days'`
      );
    } catch {
      /* best-effort */
    }
  }

  async login(username: string, password: string, ip?: string) {
    const key = this.loginKey(username, ip);
    this.assertLoginNotLocked(key);
    const user = await this.userRepo.findOne({
      where: { username },
      relations: ['scopeUnit']
    });
    const ok = user ? await verifyPasswordAsync(password, user.password_hash) : false;
    if (!user || !ok) {
      this.recordLoginFailure(key);
      throw new UnauthorizedException('Kredensial salah');
    }
    this.loginAttempts.delete(key);
    if (!user.aktif) throw new BadRequestException('Akun nonaktif');
    void this.cleanupRefreshTokens();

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

    const scopeLabel = this.buildScopeLabel(user);

    return {
      accessToken,
      refreshToken,
      user: { 
        id: user.id, 
        nama: user.nama, 
        role: user.role, 
        opdIds,
        scopeUnitId: user.scopeUnitId,
        scopeKecamatan: user.scopeKecamatan,
        scopeLabel
      }
    };
  }

  private buildScopeLabel(user: User): string | null {
    if (user.role === 'upt_kesehatan' && user.scopeUnitId && user.scopeUnit) {
      return `UPT: ${user.scopeUnit.nama}`;
    }
    if (user.role === 'operator_pendidikan') {
      if (user.scopeKecamatan && user.scopeKecamatan !== 'LAINNYA') {
        return `SD Kec. ${user.scopeKecamatan}`;
      }
      if (user.scopeKecamatan === 'LAINNYA') {
        return 'SD: Lainnya';
      }
      if (user.scopeUnitId && user.scopeUnit) {
        return `SMP: ${user.scopeUnit.nama}`;
      }
    }
    return null;
  }

  async refresh(refreshToken: string) {
    if (!refreshToken) throw new UnauthorizedException('Refresh token tidak valid');
    const tokenHash = sha256(refreshToken);
    const found: any[] = await this.userRepo.manager.query(
      `SELECT rt.id AS token_id, rt.user_id, u.username, u.role FROM refresh_token rt
       JOIN users u ON u.id = rt.user_id
       WHERE rt.token_hash=$1 AND rt.revoked=false AND rt.expires_at > now() AND u.aktif = true`,
      [tokenHash]
    );
    if (!found.length) throw new UnauthorizedException('Refresh token tidak valid');
    const u = found[0];
    // Rotasi: token lama dicabut, token baru diterbitkan. Token hasil curian
    // hanya berlaku satu kali pakai.
    const newRefreshToken = randomUUID();
    await this.userRepo.manager.query(
      `UPDATE refresh_token SET revoked=true WHERE id=$1`, [u.token_id]
    );
    await this.userRepo.manager.query(
      `INSERT INTO refresh_token(user_id, token_hash, expires_at)
       VALUES($1, $2, now() + interval '7 days')`,
      [u.user_id, sha256(newRefreshToken)]
    );
    void this.cleanupRefreshTokens();
    const accessToken = await this.jwt.signAsync(
      { sub: u.user_id, role: u.role, username: u.username },
      { expiresIn: '15m' }
    );
    return { accessToken, refreshToken: newRefreshToken };
  }

  async logout(refreshToken: string) {
    await this.userRepo.manager.query(
      `UPDATE refresh_token SET revoked=true WHERE token_hash=$1`,
      [sha256(refreshToken)]
    );
  }
}