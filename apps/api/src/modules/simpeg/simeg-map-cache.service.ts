import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * v2.7: In-memory cache for simeg_map + master lookups (O(1) resolve).
 *
 * Masalah yang diatasi (N+1 di resolveJsIdV2 & buildMap):
 *   - Setiap NIP memanggil 5-10 query SQL berurutan utk simeg_map/unorinduk/unor/jabatan.
 *   - Dengan 14.338 ASN, itu = ratusan ribu query kecil.
 *
 * Solusi:
 *   - Muat semua simeg_map + jabatan + unit + opd sekali → Map in-memory.
 *   - Invalidasi hanya saat: createMap/updateMap/deleteMap/buildMap, atau map/build dipanggil.
 *   - Fallback DB bila cache belum di-load (cold start).
 *
 * Note: cache per-instance. Dengan pm2 cluster=1 aman.
 */
type Kinds = {
  jabatan: Map<string, string>;
  unor: Map<string, string>;
  unorinduk: Map<string, string>;
  'parent-unit': Map<string, string>;
};

@Injectable()
export class SimegMapCache implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SimegMapCache.name);

  private byKind: Kinds | null = null;
  private jabNama = new Map<string, string>();
  private unitNamaOpd = new Map<string, string>();
  private opdNama = new Map<string, string>();
  private loadedAt: number | null = null;
  private TTL_MS = 5 * 60 * 1000;

  constructor(@InjectDataSource() private ds: DataSource) {}

  /** Load cache warm at boot (agar resolve awal tak menunggu cold-start). */
  onModuleInit() {
    this.reload();
  }

  private ensureLoaded() {
    if (this.byKind && this.loadedAt && Date.now() - this.loadedAt < this.TTL_MS) return;
    this.reload();
  }

  /** Muat ulang seluruh mapping. Dipanggil di init + setelah mutasi.
   *  Single-flight: jika load sudah berjalan, kembalikan promise yang sama. */
  reload(): Promise<void> {
    if (this._loadPromise) return this._loadPromise;
    const maps: Kinds = {
      jabatan: new Map(),
      unor: new Map(),
      unorinduk: new Map(),
      'parent-unit': new Map(),
    };
    this._loadPromise = this.doLoad(maps).then(() => {
      this.byKind = maps;
      this.loadedAt = Date.now();
      this._loadPromise = null;
    });
    return this._loadPromise;
  }

  private _loadPromise: Promise<void> | null = null;

  private async doLoad(maps: Kinds) {
    try {
      const rows: any[] = await this.ds.query(`SELECT kind, simeg_id, sipeka_id FROM simeg_map`);
      for (const r of rows) {
        if (r.kind in maps) maps[r.kind].set(String(r.simeg_id).toLowerCase(), r.sipeka_id);
      }
      const jabs: any[] = await this.ds.query(`SELECT id, upper(nama) n FROM jabatan`);
      this.jabNama = new Map(jabs.map((r: any) => [r.n, r.id]));
      const units: any[] = await this.ds.query(`SELECT id, opd_id, upper(nama) n FROM unit`);
      this.unitNamaOpd = new Map(units.map((r: any) => [`${r.opd_id}||${r.n}`, r.id]));
      const opds: any[] = await this.ds.query(`SELECT id, upper(nama) n FROM opd`);
      this.opdNama = new Map(opds.map((r: any) => [r.n, r.id]));
      this.loadedAt = Date.now();
      this.logger.debug(
        `SimegMapCache loaded: jabatan=${maps.jabatan.size} unor=${maps.unor.size} ` +
          `unorinduk=${maps.unorinduk.size} parent=${maps['parent-unit'].size} ` +
          `jabNama=${this.jabNama.size} unitNamaOpd=${this.unitNamaOpd.size}`
      );
    } catch (e: any) {
      this.logger.warn(`SimegMapCache load gagal: ${e.message}`);
    }
  }

  /** O(1) lookup per kind. ID disimpan lowercase; input dinormalisasi. */
  jabatanBySimegId(id: string): string | undefined {
    this.ensureLoaded();
    return this.byKind?.jabatan.get(String(id || '').toLowerCase());
  }
  unitBySimegId(id: string): string | undefined {
    this.ensureLoaded();
    return this.byKind?.unor.get(String(id || '').toLowerCase());
  }
  opdBySimegId(id: string): string | undefined {
    this.ensureLoaded();
    return this.byKind?.unorinduk.get(String(id || '').toLowerCase());
  }
  /** Fallback by-name (untuk auto-seed & resolve tanpa ID). */
  jabIdByName(normUpper: string): string | undefined {
    this.ensureLoaded();
    return this.jabNama.get(normUpper);
  }
  unitIdByName(opdId: string, normUpperUnit: string): string | undefined {
    this.ensureLoaded();
    return this.unitNamaOpd.get(`${opdId}||${normUpperUnit}`);
  }
  opdIdByName(normUpper: string): string | undefined {
    this.ensureLoaded();
    return this.opdNama.get(normUpper);
  }

  isReady(): boolean {
    return this.byKind !== null && this.loadedAt !== null;
  }

  onModuleDestroy() {
    this.byKind = null;
    this.loadedAt = null;
  }
}
