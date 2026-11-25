import { Controller, Delete, Get, Post, Patch, Body, Param, Query, UseGuards, Req, ParseIntPipe } from '@nestjs/common';
import { PlanningService } from './planning.service';
import { JwtAuthGuard, RolesGuard } from '../../common/jwt-auth.guard';
import { Roles } from '../../common/decorators';

@Controller('planning')
export class PlanningController {
  constructor(private ps: PlanningService) {}

  @Get('opds')
  @UseGuards(JwtAuthGuard)
  listOpd(@Req() req: any) {
    return this.ps.listOpd(req.user.role === 'operator' ? req.user.opdIds : undefined);
  }

  @Get('jabatan-master')
  @UseGuards(JwtAuthGuard)
  jabatanMaster(@Query('q') q?: string) {
    return this.ps.listJabatanMaster(q);
  }

  // ---- butuh auth ----
  @Get('years')
  @UseGuards(JwtAuthGuard)
  years(@Req() req: any) {
    return this.ps.listYears(
      req.user.role === 'operator' ? req.user.opdIds?.[0] : undefined
    );
  }

  @Post('years')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  createYear(@Body() body: { tahun: number }, @Req() req: any) {
    return this.ps.createYear(body.tahun, req.user.id);
  }

  // ---- v3.4: Urutan pengelompokan jabatan (admin) ----
  @Get('group-order')
  @UseGuards(JwtAuthGuard)
  listGroupOrder(@Req() req: any, @Query('opd') opdId?: string) {
    return this.ps.listGroupOrder(opdId || req.user.opdIds?.[0]);
  }

  @Patch('group-order')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  saveGroupOrder(
    @Body() body: { opdId?: string; orderedGroupKeys?: string[] },
    @Req() req: any
  ) {
    return this.ps.saveGroupOrder(
      body.opdId || req.user.opdIds?.[0],
      body.orderedGroupKeys || [],
      req.user.id
    );
  }

  @Post('group-order/reset')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  resetGroupOrder(@Body() body: { opdId?: string }, @Req() req: any) {
    return this.ps.resetGroupOrder(body?.opdId || req.user.opdIds?.[0], req.user.id);
  }

  // Detail now requires OPD
  @Get(':tahun')
  @UseGuards(JwtAuthGuard)
  rekapTahun(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Query('opd') opdIds: string,
    @Query('page') page: string,
    @Query('limit') limit: string,
    @Req() req: any
  ) {
    const opd = opdIds || req.user.opdIds?.[0];
    return this.ps.getDetail(tahun, opd, req.user.id, req.user.role, parseInt(page) || 0, parseInt(limit) || 0);
  }

  @Get(':tahun/detail')
  @UseGuards(JwtAuthGuard)
  detail(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Query('opd') opd: string,
    @Query('page') page: string,
    @Query('limit') limit: string,
    @Req() req: any
  ) {
    const opdId = opd || req.user.opdIds?.[0];
    return this.ps.getDetail(tahun, opdId, req.user.id, req.user.role, parseInt(page) || 0, parseInt(limit) || 0);
  }

  @Patch(':tahun/cells')
  @UseGuards(JwtAuthGuard)
  saveCells(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Body() body: { opdId: string; items: any[] },
    @Req() req: any
  ) {
    const opdId = body.opdId || req.user.opdIds?.[0];
    return this.ps.saveCells(tahun, opdId, body.items, req.user.id, req.user.role);
  }

  @Post(':tahun/lock')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  lock(@Param('tahun', ParseIntPipe) tahun: number, @Body() body: { opdId: string }, @Req() req: any) {
    return this.ps.lockOpd(tahun, body.opdId, req.user.id);
  }

  @Post(':tahun/unlock')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  unlock(@Param('tahun', ParseIntPipe) tahun: number, @Body() body: { opdId: string }, @Req() req: any) {
    return this.ps.unlockOpd(tahun, body.opdId, req.user.id);
  }

  @Post(':tahun/finalize')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  finalize(@Param('tahun', ParseIntPipe) tahun: number) {
    return this.ps.finalize(tahun, '');
  }

  // Edit ABK — admin-only, master per jabatan_satuan
  @Patch('abk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  saveAbk(@Body() body: { jabatanSatuanId: string; abk: number }) {
    return this.ps.saveAbk(body.jabatanSatuanId, body.abk);
  }

  /** v2.3: Bulk edit ABK (admin-only), N jabatan per request */
  @Patch('abk/bulk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  saveAbkBulk(@Body() body: { items: { jabatanSatuanId: string; abk: number }[] }) {
    return this.ps.saveAbkBulk(body.items || []);
  }

  /** v2.6: Rebuild snapshot cache for a tahun (admin-only) */
  @Post(':tahun/snapshot-rebuild')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  snapshotRebuild(@Param('tahun', ParseIntPipe) tahun: number, @Body() body: { opdId?: string }) {
    return this.ps.rebuildSnapshot(tahun, body?.opdId);
  }

  // --- Mapping Manual (v2.8) ---
  @Get('mapping/summary')
  @UseGuards(JwtAuthGuard)
  mappingSummary() {
    return this.ps.mappingSummary();
  }

  @Get('mapping/candidates/:nip')
  @UseGuards(JwtAuthGuard)
  mappingCandidates(
    @Param('nip') nip: string,
    @Query('limit') limit?: string,
  ) {
    return this.ps.getCandidatesForAsn(nip, limit ? parseInt(limit) : 10);
  }

  @Get('mapping/linked')
  @UseGuards(JwtAuthGuard)
  listMappingLinked(@Req() req: any, @Query('opd') opdId?: string) {
    return this.ps.listMappingLinked(opdId || req.user.opdIds?.[0]);
  }

  // v3.0: opsi slot ringan untuk dropdown (ganti unduhan full detail)
  @Get('mapping/slots')
  @UseGuards(JwtAuthGuard)
  slotOptions(
    @Req() req: any,
    @Query('opd') opdId?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    return this.ps.getSlotOptions(opdId || req.user.opdIds?.[0], q, Math.min(parseInt(limit) || 50, 200));
  }

  @Get('mapping/manual')
  @UseGuards(JwtAuthGuard)
  listMappingManual(
    @Req() req: any,
    @Query('opd') opdId?: string,
    @Query('includeAuto') includeAuto?: string,
    @Query('unit') unitFilter?: string,
  ) {
    // 'all' → semua OPD; selain itu pakai opdId atau opd user pertama
    const resolvedOpd = opdId && opdId !== 'all' ? opdId : undefined;
    const uf: 'all' | 'unmapped' = unitFilter === 'unmapped' ? 'unmapped' : 'all';
    if (opdId === 'all') {
      return this.ps.listMappingManual('all', includeAuto === 'true', uf);
    }
    return this.ps.listMappingManual(resolvedOpd || req.user.opdIds?.[0], includeAuto === 'true', uf);
  }

  @Patch('mapping/manual/:asnNip/:jabatanSatuanId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  setJabatanSatuanManual(
    @Param('asnNip') asnNip: string,
    @Param('jabatanSatuanId') jabatanSatuanId: string,
    @Body() body: { confirmOverAbk?: boolean },
    @Req() req: any,
  ) {
    return this.ps.setJabatanSatuanManual(asnNip, jabatanSatuanId, req.user.id, body?.confirmOverAbk === true);
  }

  @Post('mapping/unassign')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  unassignManual(
    @Body() body: { nip: string },
    @Req() req: any,
  ) {
    return this.ps.unassignManual(body?.nip, req.user.id);
  }

  @Post('mapping/assign-bulk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  assignBulk(@Body() body: { items: { nip: string; jabatanSatuanId: string }[]; confirmOverAbk?: boolean }, @Req() req: any) {
    return this.ps.assignBulk(body.items || [], req.user?.id, body.confirmOverAbk === true);
  }

  // --- Tambah jabatan satuan (admin-only) ---
  @Post(':tahun/slot')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  createSlot(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Body() body: {
      opdId: string; unitId: string; jabatanId: string;
      abk: number; pensiun?: number[]; kebutuhan?: number[];
      prioritas?: number | null;
    },
    @Req() req: any,
  ) {
    return this.ps.createJabatanSatuan(tahun, body, req.user.id);
  }

  // --- Hapus jabatan satuan (admin-only) ---
  @Delete('slot/:jabatanSatuanId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  deleteSlot(@Param('jabatanSatuanId') jabatanSatuanId: string, @Req() req: any) {
    return this.ps.deleteJabatanSatuan(jabatanSatuanId, req.user.id);
  }

  // --- Slot ASN Detail (v2.9: modal klik bezetting) ---
  @Get(':tahun/slot/:jabatanSatuanId/asn')
  @UseGuards(JwtAuthGuard)
  getSlotAsn(
    @Param('tahun') _tahun: string,
    @Param('jabatanSatuanId') jabatanSatuanId: string,
    @Req() req: any,
  ) {
    const opdIds = req.user.role === 'operator' ? req.user.opdIds : undefined;
    return this.ps.getSlotAsn(jabatanSatuanId, opdIds);
  }
}
