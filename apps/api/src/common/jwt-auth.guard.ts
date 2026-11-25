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
      if (user.role === 'operator') {
        user.opdIds = await this.fetchOpdIds(payload.sub);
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
