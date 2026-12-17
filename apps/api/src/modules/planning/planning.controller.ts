import { Controller, Delete, Get, Post, Patch, Body, Param, Query, UseGuards, Req, ParseIntPipe } from '@nestjs/common';
import { PlanningService } from './planning.service';
import { JwtAuthGuard, RolesGuard } from '../../common/jwt-auth.guard';
import { Roles } from '../../common/decorators';
import { resolveScopedOpd, assertOpdAccess } from '../../common/scope';
import {
  CreateYearDto, UpdateJadwalDto, SaveGroupOrderDto, ResetGroupOrderDto,
  SaveCellsDto, LockOpdDto, SaveAbkDto, SaveAbkBulkDto, SnapshotRebuildDto,
  SetManualDto, UnassignManualDto, AssignBulkDto, CreateSlotDto,
} from './dto/planning.dto';

@Controller('planning')
export class PlanningController {
  constructor(private ps: PlanningService) {}

  @Get('opds')
  @UseGuards(JwtAuthGuard)
  listOpd(@Req() req: any) {
    // Semua role scoped (operator + unit) hanya melihat OPD-nya; tanpa OPD → [].
    const scoped = ['operator', 'upt_kesehatan', 'operator_pendidikan'].includes(req.user.role);
    return this.ps.listOpd(scoped ? (req.user.opdIds || []) : undefined);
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
    // operator, upt_kesehatan, operator_pendidikan semua punya opdIds
    const isUnitRole = ['operator', 'upt_kesehatan', 'operator_pendidikan'].includes(req.user.role);
    return this.ps.listYears(
      isUnitRole ? req.user.opdIds?.[0] : undefined,
      req.user
    );
  }

  @Post('years')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  createYear(@Body() body: CreateYearDto, @Req() req: any) {
    return this.ps.createYear(body.tahun, req.user.id);
  }

  // ---- v3.4: Urutan pengelompokan jabatan (admin) ----
  @Get('group-order')
  @UseGuards(JwtAuthGuard)
  listGroupOrder(@Req() req: any, @Query('opd') opdId?: string) {
    return this.ps.listGroupOrder(resolveScopedOpd(req.user, opdId) || req.user.opdIds?.[0]);
  }

  @Patch('group-order')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  saveGroupOrder(
    @Body() body: SaveGroupOrderDto,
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
  resetGroupOrder(@Body() body: ResetGroupOrderDto, @Req() req: any) {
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
    return this.ps.getDetail(tahun, opd, req.user, parseInt(page) || 0, parseInt(limit) || 0);
  }

  @Get(':tahun/detail')
  @UseGuards(JwtAuthGuard)
  detail(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Req() req: any,
    @Query('opd') opd: string,
    @Query('page') page: string,
    @Query('limit') limit: string,
    @Query('scopeType') scopeType?: 'unit' | 'kecamatan',
    @Query('scopeKey') scopeKey?: string,
  ) {
    const opdId = opd || req.user.opdIds?.[0];
    return this.ps.getDetail(tahun, opdId, req.user, parseInt(page) || 0, parseInt(limit) || 0, { scopeType, scopeKey });
  }

  // Progress tracking endpoints for large OPD loading
  @Get(':tahun/detail/progress/:jobId')
  @UseGuards(JwtAuthGuard)
  getProgress(@Param('jobId') jobId: string) {
    // Access progress tracker from service
    return (this.ps as any).progressTracker?.get(jobId) || { progress: 0, stage: 'unknown' };
  }

  @Get(':tahun/detail/is-large/:opdId')
  @UseGuards(JwtAuthGuard)
  async checkLargeOpd(@Req() req: any, @Param('tahun', ParseIntPipe) tahun: number, @Param('opdId') opdId: string) {
    assertOpdAccess(req.user, opdId);
    return { isLarge: await this.ps.isLargeOpd(opdId) };
  }

  @Patch(':tahun/cells')
  @UseGuards(JwtAuthGuard)
  saveCells(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Body() body: SaveCellsDto,
    @Req() req: any
  ) {
    const opdId = body.opdId || req.user.opdIds?.[0];
    return this.ps.saveCells(tahun, opdId, body.items, req.user);
  }

  @Post(':tahun/lock')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  lock(@Param('tahun', ParseIntPipe) tahun: number, @Body() body: LockOpdDto, @Req() req: any) {
    return this.ps.lockOpd(tahun, body.opdId, req.user.id);
  }

  @Post(':tahun/unlock')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  unlock(@Param('tahun', ParseIntPipe) tahun: number, @Body() body: LockOpdDto, @Req() req: any) {
    return this.ps.unlockOpd(tahun, body.opdId, req.user.id);
  }

  @Post(':tahun/finalize')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  finalize(@Param('tahun', ParseIntPipe) tahun: number) {
    return this.ps.finalize(tahun, '');
  }

  // v3.6: Atur jadwal edit/kirim per tahun perencanaan (admin)
  @Patch(':tahun/jadwal')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  updateJadwal(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Body() body: UpdateJadwalDto
  ) {
    return this.ps.updateJadwal(tahun, body);
  }

  // Edit ABK — admin-only, master per jabatan_satuan
  @Patch('abk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  saveAbk(@Body() body: SaveAbkDto) {
    return this.ps.saveAbk(body.jabatanSatuanId, body.abk);
  }

  /** v2.3: Bulk edit ABK (admin-only), N jabatan per request */
  @Patch('abk/bulk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  saveAbkBulk(@Body() body: SaveAbkBulkDto) {
    return this.ps.saveAbkBulk(body.items || []);
  }

  /** v2.6: Rebuild snapshot cache for a tahun (admin-only) */
  @Post(':tahun/snapshot-rebuild')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  snapshotRebuild(@Param('tahun', ParseIntPipe) tahun: number, @Body() body: SnapshotRebuildDto) {
    return this.ps.rebuildSnapshot(tahun, body?.opdId);
  }

  // --- Mapping Manual (v2.8) ---
  @Get('mapping/summary')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  mappingSummary() {
    return this.ps.mappingSummary();
  }

  @Get('mapping/candidates/:nip')
  @UseGuards(JwtAuthGuard)
  mappingCandidates(
    @Req() req: any,
    @Param('nip') nip: string,
    @Query('limit') limit?: string,
  ) {
    return this.ps.getCandidatesForAsn(nip, limit ? parseInt(limit) : 10, req.user);
  }

  @Get('mapping/linked')
  @UseGuards(JwtAuthGuard)
  listMappingLinked(@Req() req: any, @Query('opd') opdId?: string) {
    return this.ps.listMappingLinked(opdId, req.user);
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
    return this.ps.getSlotOptions(opdId || req.user.opdIds?.[0], q, Math.min(parseInt(limit) || 50, 200), req.user);
  }

  @Get('mapping/manual')
  @UseGuards(JwtAuthGuard)
  listMappingManual(
    @Req() req: any,
    @Query('opd') opdId?: string,
    @Query('includeAuto') includeAuto?: string,
    @Query('unit') unitFilter?: string,
  ) {
    // Scope ditegakkan di service: admin boleh 'all', operator hanya OPD-nya, role unit 403.
    const uf: 'all' | 'unmapped' = unitFilter === 'unmapped' ? 'unmapped' : 'all';
    return this.ps.listMappingManual(opdId, includeAuto === 'true', uf, req.user);
  }

  @Patch('mapping/manual/:asnNip/:jabatanSatuanId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  setJabatanSatuanManual(
    @Param('asnNip') asnNip: string,
    @Param('jabatanSatuanId') jabatanSatuanId: string,
    @Body() body: SetManualDto,
    @Req() req: any,
  ) {
    return this.ps.setJabatanSatuanManual(asnNip, jabatanSatuanId, req.user.id, body?.confirmOverAbk === true);
  }

  @Post('mapping/unassign')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  unassignManual(
    @Body() body: UnassignManualDto,
    @Req() req: any,
  ) {
    return this.ps.unassignManual(body?.nip, req.user.id);
  }

  @Post('mapping/assign-bulk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  assignBulk(@Body() body: AssignBulkDto, @Req() req: any) {
    return this.ps.assignBulk(body.items || [], req.user?.id, body.confirmOverAbk === true);
  }

  // --- Tambah jabatan satuan (admin-only) ---
  @Post(':tahun/slot')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  createSlot(
    @Param('tahun', ParseIntPipe) tahun: number,
    @Body() body: CreateSlotDto,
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
    return this.ps.getSlotAsn(jabatanSatuanId, req.user);
  }
}
