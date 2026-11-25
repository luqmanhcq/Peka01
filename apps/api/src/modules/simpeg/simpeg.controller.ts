import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards, Req } from '@nestjs/common';
import { SimpegService } from './simpeg.service';
import { SimegMapService } from './simeg-map.service';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { Roles } from '../../common/decorators';

@Controller('simpeg')
export class SimpegController {
  constructor(private ss: SimpegService, private sms: SimegMapService) {}

  @Get('status')
  @UseGuards(JwtAuthGuard)
  status() {
    return this.ss.status();
  }

  @Get('summary')
  @UseGuards(JwtAuthGuard)
  summary() {
    return this.ss.summary();
  }

  @Get('unmatched')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  unmatched() {
    return this.ss.unmatched();
  }

  @Patch('asn/:nip/jabatan')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  assignJabatan(@Param('nip') nip: string, @Body() body: { jabatanSatuanId: string }, @Req() req: any) {
    return this.ss.assignJabatan(nip, body.jabatanSatuanId, req.user?.id);
  }

  @Post('sync/:nip')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  syncOne(@Param('nip') nip: string) {
    return this.ss.syncNip(nip);
  }

  @Post('upload')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  uploadNips(@Body() body: { nips: string[] }, @Req() req: any) {
    return this.ss.enqueueNips(body.nips, req.user?.id);
  }

  // ---- v2.3: SIASN mapping ----

  @Get('jabatan-map')
  @UseGuards(JwtAuthGuard)
  listJabatanMap(@Query() query: { siasn_id?: string; jabatan_id?: string }) {
    return this.ss.listJabatanMap(query);
  }

  @Post('jabatan-map')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  createJabatanMap(@Body() body: { jabatan_id: string; siasn_id: string; confidence?: number }, @Req() req: any) {
    return this.ss.createJabatanMap({ ...body, userId: req.user?.id });
  }

  @Patch('jabatan-map/:id')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  updateJabatanMap(@Param('id') id: string, @Body() body: { confidence?: number; metode?: string }, @Req() req: any) {
    return this.ss.updateJabatanMap(id, { ...body, userId: req.user?.id });
  }

  @Post('jabatan-map/delete')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  deleteJabatanMap(@Body() body: { id: string }, @Req() req: any) {
    return this.ss.deleteJabatanMap(body.id, req.user?.id);
  }

  @Get('coverage')
  @UseGuards(JwtAuthGuard)
  coverage() {
    return this.ss.coverage();
  }

  @Post('import-ref')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  importRef(@Req() req: any) {
    return this.ss.importRef(req.user?.id);
  }

  @Post('auto-map')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  autoMap(@Req() req: any) {
    return this.ss.autoMap(req.user?.id);
  }

  // ---- v2.4: Enrich (3 scope) + queue status ----

  /**
   * Enrich: isi antrean Simegilan sync.
   * - scope='nip' → nips[] wajib
   * - scope='opd' → opdId wajib, semua NIP di OPD tsb
   * - scope='all' → semua NIP di asn
   * - scope='unit-unresolved' → auto: semua NIP ASN yang match_note='unit-unresolved'
   * - scope='jab-unit-missing' → auto: semua NIP ASN yang match_note='jab-unit-missing'
   */
  @Post('enrich')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  enrich(@Body() body: {
    scope: 'nip' | 'opd' | 'all' | 'unit-unresolved' | 'jab-unit-missing';
    nips?: string[];
    opdId?: string;
  }, @Req() req: any) {
    return this.ss.enrich({ ...body, userId: req.user?.id });
  }

  @Get('queue')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  queue() {
    return this.ss.queueStatus();
  }

  // ---- v2.5: Progress + Result per NIP + enrich counts ----

  /** v2.5: Progress agregat sinkronisasi (panel progress bar) */
  @Get('progress')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  progress() {
    return this.ss.progress();
  }

  /** v2.5: Hasil sinkron per NIP (panel "Hasil Sinkron per NIP") */
  /** v2.7: hasil sinkron per NIP — operator ter-scoped ke OPD-nya */
  @Get('result')
  @UseGuards(JwtAuthGuard)
  getResult(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('opdId') opdId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const opdIds = req.user?.role === 'operator' ? req.user.opdIds : undefined;
    return this.ss.getResult({
      status, q, opdId, opdIds,
      limit: limit ? parseInt(limit, 10) : 200,
      offset: offset ? parseInt(offset, 10) : 0,
    });
  }

  /** v2.5: Jumlah ASN per scope yang butuh enrich */
  @Get('enrich-counts')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  enrichCounts() {
    return this.ss.enrichCounts();
  }

  /**
   * v2.5-B: Status rate-limit global (429).
   * UI: tampilkan peringatan "Worker dipause sampai jam X — kuota reset".
   */
  @Get('rate-limit')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  rateLimitStatus() {
    return (this.ss as any).rateLimitStatus();
  }

  // ---- v2.5-C: Cross-mapping ID Simeg ↔ Sipeka ----

  /** v2.5-C: Auto-build simeg_map dari simeg_unor + asn.raw_data + master */
  @Post('map/build')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  buildMap() {
    return this.sms.buildMap();
  }

  /** v2.5-C: Coverage mapping (jabatan / unor / jabatan_satuan) */
  @Get('map/coverage')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  mapCoverage() {
    return this.sms.coverage();
  }

  /** v2.5-C: List mapping per kind / review */
  @Get('map')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  listMap(
    @Query('kind') kind?: string,
    @Query('review') review?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.sms.listMap({
      kind: kind as any,
      review: review === 'true' ? true : review === 'false' ? false : undefined,
      limit: limit ? parseInt(limit, 10) : 200,
      offset: offset ? parseInt(offset, 10) : 0,
    });
  }

  /** v2.5-C: Create mapping manual */
  @Post('map')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  createMap(
    @Body() body: { kind: 'jabatan' | 'unor' | 'unorinduk'; simeg_id: string; sipeka_id: string; nama?: string },
  ) {
    return this.sms.createMap(body);
  }

  /** v2.5-C: Update mapping (manual / review) */
  @Patch('map/:id')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  updateMap(
    @Param('id') id: string,
    @Body() body: { sipeka_id?: string; nama?: string; review?: boolean },
  ) {
    return this.sms.updateMap(id, body);
  }

  /** v2.5-C: Hapus mapping */
  @Delete('map/:id')
  @UseGuards(JwtAuthGuard)
  @Roles('admin')
  deleteMap(@Param('id') id: string) {
    return this.sms.deleteMap(id);
  }
}
