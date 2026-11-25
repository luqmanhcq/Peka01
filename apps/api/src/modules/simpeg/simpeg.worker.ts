import { Injectable, Logger } from '@nestjs/common';
import { SimpegService } from './simpeg.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Asn } from '../../entities/asn.entity';
import { OnModuleInit, OnModuleDestroy } from '@nestjs/common';

/**
 * v2.5: Worker Simegilan sync.
 * - Ambil batch 5 NIP/tick (setiap 30s), ~400ms/req → ≤150 req/menit (quota 1000/hari aman)
 * - Write-through ke tabel `simpeg_result` setiap NIP selesai (untuk panel UI)
 * - Update `asn.sync_status` / `asn.match_note` bila resolve unit gagal
 *
 * v2.5-B: backoff 429 —
 * - Bila `syncNip` return rateLimited=true, worker pause global (skip semua tick)
 *   sampai `rateLimit.resetAt` lewat. Tidak bakar kuota, tidak retry spam.
 * - Tick berikutnya check rateLimitStatus() sebelum ambil batch.
 */
@Injectable()
export class SimpegWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SimpegWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  // v2.5-C+: kecepatan configurable. API tidak dibatasi lagi → default lebih cepat.
  private readonly INTERVAL_MS = parseInt(process.env.SIMEG_WORKER_INTERVAL_MS || '100', 10);
  private readonly BATCH_SIZE = parseInt(process.env.SIMEG_WORKER_BATCH || '25', 10);

  constructor(
    private ss: SimpegService,
    @InjectRepository(Asn) private asnRepo: Repository<Asn>,
  ) {}

  onModuleInit() {
    // Tick cepat (2s) — batch akan memproses sampai habis; bila kosong tick berikutnya skip.
    this.timer = setInterval(() => this.tick(), 2000);
    this.logger.log(`Worker aktif (batch=${this.BATCH_SIZE}, interval=${this.INTERVAL_MS}ms)`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** v2.5: write-through hasil per NIP ke tabel denormalisasi */
  private async writeResult(nip: string, status: string, extra?: {
    nama?: string | null;
    lastError?: string | null;
    opdId?: string | null;
    unitId?: string | null;
  }) {
    try {
      const nm = extra?.nama !== undefined ? extra.nama : null;
      await this.asnRepo.manager.query(
        `INSERT INTO simpeg_result(nip, status, nama, last_error, last_synced_at, opd_id, unit_id, updated_at)
         VALUES($1, $2, $3, $4, NOW(), $5, $6, NOW())
         ON CONFLICT (nip) DO UPDATE SET
           status = EXCLUDED.status,
           nama = COALESCE(EXCLUDED.nama, simpeg_result.nama),
           last_error = COALESCE(EXCLUDED.last_error, simpeg_result.last_error),
           last_synced_at = EXCLUDED.last_synced_at,
           opd_id = COALESCE(EXCLUDED.opd_id, simpeg_result.opd_id),
           unit_id = COALESCE(EXCLUDED.unit_id, simpeg_result.unit_id),
           updated_at = NOW()`,
        [
          nip,
          status,
          nm,
          extra?.lastError ?? null,
          extra?.opdId ?? null,
          extra?.unitId ?? null,
        ]
      );
    } catch (e: any) {
      this.logger.warn(`write-result nip=${nip} gagal: ${e.message}`);
    }
  }

  /** v2.5: ambil opd_id + unit_id + nama dari asn (untuk denormalisasi simpeg_result) */
  private async contextOf(nip: string): Promise<{
    nama: string | null; opdId: string | null; unitId: string | null;
  }> {
    const rows: any[] = await this.asnRepo.manager.query(
      `SELECT nama,
              COALESCE((SELECT opd_id FROM jabatan_satuan WHERE id = asn.jabatan_satuan_id), asn.unit_id) AS opd_id,
              COALESCE(asn.unit_id,
                (SELECT unit_id FROM jabatan_satuan WHERE id = asn.jabatan_satuan_id)) AS unit_id
       FROM asn WHERE nip = $1`,
      [nip]
    );
    if (!rows.length) return { nama: null, opdId: null, unitId: null };
    const r = rows[0];
    return {
      nama: r.nama || null,
      opdId: r.opd_id || null,
      unitId: r.unit_id || null,
    };
  }

  /** v2.7: flush auto-seed simeg_map setelah batch selesai (batch, bukan per-NIP). */
  private async flushSeeds() {
    try {
      const flushed = await this.ss.flushSeedQueue();
      if (flushed > 0) this.logger.log(`Flushed ${flushed} auto-seed simeg_map entries`);
    } catch (e: any) {
      this.logger.warn(`flushSeedQueue gagal: ${e.message}`);
    }
  }

  private async tick() {
    if (this.running) return;
    this.running = true;

    try {
      // v2.5-B: cek rate-limit global dulu — skip tick bila masih di-pause
      const rl = (this.ss as any).rateLimitStatus?.();
      if (rl?.paused) {
        this.logger.debug(`Worker pause (429): resetAt=${rl.resetAtIso} (${rl.remainingSec}s lagi)`);
        return; // skip batch ini, tick berikutnya cek lagi
      }

      // Grab next batch
      const next: any[] = await this.asnRepo.manager.query(
        `SELECT nip FROM simpeg_sync_queue
         WHERE status='pending' AND (retry_after IS NULL OR retry_after <= NOW())
         ORDER BY priority DESC, created_at ASC LIMIT ${this.BATCH_SIZE}`
      );
      if (!next.length) { this.running = false; return; }

      for (const n of next) {
        // Mark as processing
        await this.asnRepo.manager.query(
          `UPDATE simpeg_sync_queue SET status='processing' WHERE nip=$1`,
          [n.nip]
        );
        await this.writeResult(n.nip, 'processing');

        try {
          const result = await this.ss.syncNip(n.nip);

          // v2.5-B: 429 → worker pause global, simpan NIP tetap pending (tidak bakar kuota)
          if (result.rateLimited) {
            this.logger.warn(
              `429 global pause: NIP ${n.nip} ditunda ${result.retryAfterSec}s. ` +
              `Worker berhenti mengambil batch sampai reset.`
            );
            await this.asnRepo.manager.query(
              `UPDATE simpeg_sync_queue SET status='pending', retry_after=NOW() + ($2 || ' seconds')::interval,
               last_error=$3 WHERE nip=$1`,
              [n.nip, String(result.retryAfterSec), `Rate limited: ${result.error}`]
            );
            await this.writeResult(n.nip, 'pending', {
              lastError: `Rate limited — coba lagi dalam ${result.retryAfterSec} detik`,
            });
            // Hentikan batch ini; tick berikutnya akan cek rateLimitStatus()
            break;
          }

          if (result.synced) {
            const ctx = await this.contextOf(n.nip);
            await this.asnRepo.manager.query(
              `UPDATE simpeg_sync_queue SET status='done', last_error=NULL WHERE nip=$1`,
              [n.nip]
            );
            await this.writeResult(n.nip, 'done', {
              nama: ctx.nama, opdId: ctx.opdId, unitId: ctx.unitId,
            });
          } else {
            const ctx = await this.contextOf(n.nip);
            await this.asnRepo.manager.query(
              `UPDATE simpeg_sync_queue SET status='skipped', last_error=$2 WHERE nip=$1`,
              [n.nip, result.error]
            );
            await this.writeResult(n.nip, 'skipped', {
              nama: ctx.nama, lastError: result.error, opdId: ctx.opdId, unitId: ctx.unitId,
            });
          }
        } catch (e: any) {
          const attempt: any[] = await this.asnRepo.manager.query(
            `SELECT attempt FROM simpeg_sync_queue WHERE nip=$1`, [n.nip]
          );
          const cur = attempt.length ? parseInt(attempt[0].attempt) : 0;
          if (cur >= 5) {
            await this.asnRepo.manager.query(
              `UPDATE simpeg_sync_queue SET status='failed', last_error=$2, retry_after=NULL WHERE nip=$1`,
              [n.nip, e.message]
            );
            await this.writeResult(n.nip, 'failed', { lastError: e.message });
          } else {
            await this.asnRepo.manager.query(
              `UPDATE simpeg_sync_queue SET status='pending', attempt=attempt+1, last_error=$2,
               retry_after=NOW()+interval '2 minutes' WHERE nip=$1`,
              [n.nip, e.message]
            );
            await this.writeResult(n.nip, 'pending', { lastError: e.message });
          }
        }

        await new Promise(r => setTimeout(r, this.INTERVAL_MS));
      }
    } catch (e) {
      this.logger.error('Tick error', e);
    } finally {
      // v2.7: flush auto-seed batch setelah selesai
      await this.flushSeeds()
      this.running = false;
    }
  }
}
