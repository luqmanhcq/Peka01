import { Injectable, CanActivate, ExecutionContext, UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private jwt: JwtService,
    private reflector: Reflector,
    @InjectDataSource() private ds: DataSource,
  ) {}

  private async fetchOpdIds(userId: string): Promise<string[]> {
    try {
      const rows: any[] = await this.ds.query(
        `SELECT opd_id FROM user_opd WHERE user_id=$1`, [userId]
      );
      return rows.map(r => r.opd_id);
    } catch {
      return [];
    }
  }

  // Ambil konteks user langsung dari DB per request: status aktif + scope.
  // Token user yang baru dinonaktifkan admin langsung tidak berlaku (bukan menunggu 15 menit).
  private async fetchUserContext(userId: string): Promise<{ aktif: boolean; scopeUnitId: string | null; scopeKecamatan: string | null }> {
    const rows: any[] = await this.ds.query(
      `SELECT aktif, scope_unit_id, scope_kecamatan FROM users WHERE id=$1`, [userId]
    );
    if (rows[0]) {
      return { aktif: rows[0].aktif === true, scopeUnitId: rows[0].scope_unit_id, scopeKecamatan: rows[0].scope_kecamatan };
    }
    return { aktif: false, scopeUnitId: null, scopeKecamatan: null };
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>('isPublic', [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    // v3.3: guard terdaftar global (APP_GUARD) DAN per-controller.
    // Lewati verifikasi kedua agar JWT tidak diverifikasi/query opd dua kali.
    if (req.__jwtChecked) return true;
    req.__jwtChecked = true;

    const header: string = req.headers['authorization'] || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException('Token tidak ada');

    try {
      const payload = this.jwt.verify(token);
      const user: any = { id: payload.sub, role: payload.role, username: payload.username };
      
      // Semua role operator mendapat opdIds
      if (['operator', 'upt_kesehatan', 'operator_pendidikan'].includes(user.role)) {
        user.opdIds = await this.fetchOpdIds(payload.sub);
      }
      
      // Status aktif + scope selalu dari DB (token lama user nonaktif langsung mati).
      const ctxUser = await this.fetchUserContext(payload.sub);
      if (!ctxUser.aktif) throw new UnauthorizedException('Akun nonaktif');
      if (['upt_kesehatan', 'operator_pendidikan'].includes(user.role)) {
        user.scopeUnitId = ctxUser.scopeUnitId;
        user.scopeKecamatan = ctxUser.scopeKecamatan;
      }
      
      req.user = user;
      return true;
    } catch {
      throw new UnauthorizedException('Token tidak valid');
    }
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<string[]>('roles', [ctx.getHandler(), ctx.getClass()]);
    if (!roles || roles.length === 0) return true;
    const { user } = ctx.switchToHttp().getRequest();
    if (!user || !roles.includes(user.role)) throw new ForbiddenException('Akses ditolak');
    return true;
  }
}