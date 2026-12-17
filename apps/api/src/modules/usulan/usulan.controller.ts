import { Controller, Get, Post, Patch, Param, Query, Body, UseGuards, Req, ParseIntPipe } from '@nestjs/common';
import { UsulanService } from './usulan.service';
import { JwtAuthGuard, RolesGuard } from '../../common/jwt-auth.guard';
import { Roles } from '../../common/decorators';
import { SubmitUsulanDto, UpdateStatusDto } from './dto/usulan.dto';

@Controller('usulan')
@UseGuards(JwtAuthGuard)
export class UsulanController {
  constructor(private svc: UsulanService) {}

  // GET /usulan → semua usulan milik user yg login (role unit), semua tahun.
  // GET /usulan?tahun=2025 → hanya tahun tersebut (opsional).
  @Get()
  async mySubmissions(@Req() req: any, @Query('tahun') tahun?: string) {
    const t = tahun ? parseInt(tahun, 10) : undefined;
    return this.svc.listSubmissionsForUser(req.user, Number.isNaN(t) ? undefined : t);
  }

  // GET /usulan/verifikasi?tahun=2025&status=dikirim&opdId=... → untuk admin/operator OPD
  // Tanpa `tahun` = semua tahun (Pilih Semua).
  @Get('verifikasi')
  @UseGuards(RolesGuard)
  @Roles('admin', 'operator')
  async listForVerification(
    @Req() req: any,
    @Query('tahun') tahun?: string,
    @Query('status') status?: string,
    @Query('opdId') opdId?: string
  ) {
    const t = tahun ? parseInt(tahun, 10) : undefined;
    return this.svc.listForVerification(Number.isNaN(t) ? undefined : t, req.user, { status, opdId });
  }

  // GET /usulan/:id/detail → detail usulan + baris perencanaan (read-only)
  @Get(':id/detail')
  async getDetail(@Param('id') id: string, @Req() req: any) {
    return this.svc.getDetail(id, req.user);
  }

  // POST /usulan/:tahun/kirim → kirim usulan (simpan + ubah status)
  @Post(':tahun/kirim')
  async submit(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Body() body: SubmitUsulanDto,
    @Req() req: any
  ) {
    return this.svc.submit(tahun, req.user, body.items || []);
  }

  // PATCH /usulan/:id/status → verifikasi/revisi (admin/operator OPD)
  @Patch(':id/status')
  @UseGuards(RolesGuard)
  @Roles('admin', 'operator')
  async updateStatus(
    @Param('id') id: string,
    @Body() body: UpdateStatusDto,
    @Req() req: any
  ) {
    return this.svc.updateStatus(id, req.user, body.status, body.catatan);
  }
}