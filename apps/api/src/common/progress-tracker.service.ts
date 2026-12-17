import { Injectable, Logger } from '@nestjs/common';

interface ProgressJob {
  progress: number;
  stage: string;
  total: number;
  current: number;
  startedAt: number;
  completedAt?: number;
}

@Injectable()
export class ProgressTrackerService {
  private readonly logger = new Logger(ProgressTrackerService.name);
  private readonly store = new Map<string, ProgressJob>();
  private readonly TTL_MS = 5 * 60 * 1000; // 5 minutes

  start(jobId: string, total: number, stage: string): void {
    this.store.set(jobId, {
      progress: 0,
      stage,
      total,
      current: 0,
      startedAt: Date.now(),
    });
    this.logger.debug(`Progress started: ${jobId} (${stage})`);
  }

  update(jobId: string, current: number, stage?: string): void {
    const job = this.store.get(jobId);
    if (!job) return;
    
    job.current = current;
    job.progress = Math.min(100, Math.round((current / job.total) * 100));
    if (stage) job.stage = stage;
    this.store.set(jobId, job);
    this.logger.debug(`Progress update: ${jobId} = ${job.progress}% (${job.stage})`);
  }

  complete(jobId: string): void {
    const job = this.store.get(jobId);
    if (!job) return;
    
    job.progress = 100;
    job.current = job.total;
    job.stage = 'complete';
    job.completedAt = Date.now();
    this.store.set(jobId, job);
    this.logger.debug(`Progress complete: ${jobId}`);
  }

  get(jobId: string): ProgressJob | null {
    const job = this.store.get(jobId);
    if (!job) return null;
    
    // Auto-cleanup completed jobs older than TTL
    if (job.completedAt && Date.now() - job.completedAt > this.TTL_MS) {
      this.store.delete(jobId);
      return null;
    }
    return job;
  }

  cleanup(jobId: string): void {
    this.store.delete(jobId);
  }

  // Cleanup old jobs periodically
  cleanupOldJobs(): void {
    const now = Date.now();
    for (const [jobId, job] of this.store.entries()) {
      if (job.completedAt && now - job.completedAt > this.TTL_MS) {
        this.store.delete(jobId);
      } else if (!job.completedAt && now - job.startedAt > this.TTL_MS * 2) {
        // Stale incomplete jobs
        this.store.delete(jobId);
      }
    }
  }
}