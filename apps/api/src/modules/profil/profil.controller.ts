import {
  Controller,
  Get,
  Put,
  Post,
  Patch,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
  UploadedFile,
  UseInterceptors,
  Res,
  ParseIntPipe,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage, diskStorage } from 'multer';
import { ProfilDaerahService } from './profil.service';
import { LaporanService } from './laporan.service';
import { JwtAuthGuard, RolesGuard } from '../../common/jwt-auth.guard';
import { Roles } from '../../common/decorators';
import { isUnitRole } from '../../common/scope';
import { SaveProfilDto, UpdateDocStatusDto } from './dto/profil.dto';

@Controller('profil')
export class ProfilController {
  constructor(private ps: ProfilDaerahService, private laporan: LaporanService) {}

  // ------------------------------------------------------------------
  // PROFIL DAERAH (admin-only edit)
  // ------------------------------------------------------------------

  @Get('daerah/:tahun')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  getProfil(@Param('tahun', ParseIntPipe) tahun: number) {
    return this.ps.getProfil(tahun);
  }

  @Get('daerah/:tahun/planning-summary')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  getPlanningSummary(@Param('tahun', ParseIntPipe) tahun: number) {
    return this.ps.getPlanningSummary(tahun);
  }

  @Put('daerah/:tahun')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  saveProfil(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Body() payload: SaveProfilDto,
    @Req() req: any
  ) {
    return this.ps.saveProfil(tahun, payload as Record<string, any>, req.user.id);
  }

  // ------------------------------------------------------------------
  // REKAP
  // ------------------------------------------------------------------

  @Get('rekap/:tahun')
  @UseGuards(JwtAuthGuard)
  rekap(@Param('tahun', ParseIntPipe) tahun: number, @Query('opd') opdId: string, @Req() req: any) {
    // Rekap hanya admin & operator OPD (UI role unit tidak punya akses rekap).
    if (isUnitRole(req.user)) {
      throw new ForbiddenException('Rekap hanya untuk admin/operator OPD');
    }
    if (req.user.role === 'operator') {
      // operator hanya bisa lihat OPD sendiri; abaikan query param
      const own = req.user.opdIds?.[0];
      if (!own) throw new BadRequestException('Operator tanpa OPD');
      return this.ps.rekap(tahun, own);
    }
    return this.ps.rekap(tahun, opdId || undefined);
  }

  // ------------------------------------------------------------------
  // LAPORAN (Excel admin-only, PDF admin & operator)
  // ------------------------------------------------------------------

  @Get('laporan/excel/:tahun')
  @UseGuards(JwtAuthGuard)
  async laporanExcel(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Query('opd') opdId: string,
    @Req() req: any,
    @Res() res: any,
  ) {
    // Admin: semua OPD (atau OPD yang dipilih). Operator: OPD-nya saja. Role unit: ditolak.
    if (isUnitRole(req.user)) {
      throw new ForbiddenException('Laporan hanya untuk admin/operator OPD');
    }
    const isAdmin = req.user.role === 'admin';
    const opdIds = isAdmin
      ? opdId
        ? [opdId]
        : undefined
      : [req.user.opdIds?.[0]].filter(Boolean);
    if (!isAdmin && (!opdIds || !opdIds.length)) {
      throw new BadRequestException('Operator tanpa OPD');
    }

    const buffer = await this.laporan.buildExcel({
      tahun,
      opdIds,
      includeProfil: true,
      isAdmin,
    });
    const suffix = opdIds?.length === 1
      ? ` - ${(await this.ps.getOpdNama(opdIds[0])) || 'OPD'}`
      : '';
    const filename = `Dokumen Perencanaan Kebutuhan ASN Tahun ${tahun}${suffix}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  }

  @Get('laporan/pdf/:tahun')
  @UseGuards(JwtAuthGuard)
  async laporanPdf(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Query('opd') _opdId: string,
    @Req() req: any,
    @Res() res: any,
  ) {
    // Admin hanya memakai laporan Excel; PDF khusus operator.
    if (req.user.role === 'admin') {
      throw new ForbiddenException('Laporan PDF hanya untuk operator');
    }
    if (isUnitRole(req.user)) {
      throw new ForbiddenException('Laporan hanya untuk admin/operator OPD');
    }
    const isAdmin = false;
    const opdIds = [req.user.opdIds?.[0]].filter(Boolean);
    if (!isAdmin && (!opdIds || !opdIds.length)) {
      throw new BadRequestException('Operator tanpa OPD');
    }

    const buffer = await this.laporan.buildPdf({
      tahun,
      opdIds,
      includeProfil: isAdmin,
      isAdmin,
    });
    const filename = `Laporan Perencanaan Kebutuhan ASN Tahun ${tahun}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  }

  // ------------------------------------------------------------------
  // DOKUMEN PDF (arsip tanda tangan operator)
  // ------------------------------------------------------------------

  @Get('dokumen/:tahun')
  @UseGuards(JwtAuthGuard)
  listDocs(@Param('tahun', ParseIntPipe) tahun: number, @Query('opd') opdId: string, @Req() req: any) {
    if (isUnitRole(req.user)) {
      throw new ForbiddenException('Dokumen hanya untuk admin/operator OPD');
    }
    // Operator selalu dibatasi OPD-nya sendiri, param ?opd= lain diabaikan/ditolak via own.
    const opd = req.user.role === 'operator' ? req.user.opdIds?.[0] : opdId || undefined;
    return this.ps.listDocs(tahun, opd);
  }

  @Post('dokumen/:tahun/upload')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('operator', 'admin')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (req, file, cb) => {
        if (file.mimetype === 'application/pdf') return cb(null, true);
        return cb(new BadRequestException('File harus PDF'), false);
      },
    })
  )
  uploadDoc(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Query('opd') opdId: string,
    @UploadedFile() file: any,
    @Req() req: any
  ) {
    // Operator hanya boleh upload untuk OPD-nya sendiri (abaikan ?opd= lain).
    const opd = req.user.role === 'operator' ? req.user.opdIds?.[0] : opdId || req.user.opdIds?.[0];
    if (!opd) throw new BadRequestException('OPD wajib');
    return this.ps.uploadDoc(tahun, opd, {
      buffer: file.buffer,
      originalname: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
    }, req.user.id);
  }

  @Get('dokumen/:tahun/:opd/latest')
  @UseGuards(JwtAuthGuard)
  async latestDoc(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Param('opd') opdId: string,
    @Res() res: any,
    @Req() req: any
  ) {
    if (isUnitRole(req.user)) {
      throw new ForbiddenException('Dokumen hanya untuk admin/operator OPD');
    }
    if (req.user.role === 'operator' && !req.user.opdIds?.includes(opdId)) {
      throw new ForbiddenException('OPD tidak diizinkan');
    }
    const doc = await this.ps.getLatestDoc(tahun, opdId);
    if (!doc) throw new BadRequestException('Belum ada dokumen');
    const { buffer, filename, mime } = await this.ps.getDocBuffer(doc.id);
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  }

  @Patch('dokumen/:tahun/:id/status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  updateDocStatus(
    @Param('tahun', ParseIntPipe) _tahun: number,
    @Param('id') id: string,
    @Body() body: UpdateDocStatusDto,
    @Req() _req: any
  ) {
    return this.ps.updateDocStatus(id, body.status, _req.user.id);
  }
}
