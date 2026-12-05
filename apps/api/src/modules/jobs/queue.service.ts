import { Global, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { config } from '../../config';
import { PrismaService } from '../../common/prisma.service';

export type JobHandler = (payload: any) => Promise<void>;

export interface EnqueueOptions {
  runAt?: Date;
  dedupeKey?: string; // prevents duplicate jobs (e.g. one reminder per invoice per day)
  maxAttempts?: number;
}

/**
 * Background job queue with two drivers:
 *  - "db"     : durable Postgres queue (SELECT ... FOR UPDATE SKIP LOCKED). No extra infra.
 *  - "bullmq" : Redis + BullMQ, for higher throughput deployments.
 * Handlers are registered by name and are identical for both drivers.
 * Failures retry with exponential backoff; a failed provider never blocks the user's request.
 */
@Injectable()
export class QueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private log = new Logger('Queue');
  private handlers = new Map<string, JobHandler>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private bull: { queue: any; worker: any } | null = null;

  constructor(private prisma: PrismaService) {}

  register(name: string, handler: JobHandler) {
    this.handlers.set(name, handler);
  }

  async enqueue(name: string, payload: Record<string, unknown>, opts: EnqueueOptions = {}) {
    if (this.bull) {
      await this.bull.queue.add(name, payload, {
        jobId: opts.dedupeKey,
        delay: opts.runAt ? Math.max(0, opts.runAt.getTime() - Date.now()) : undefined,
        attempts: opts.maxAttempts ?? 5,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 1000,
      });
      return;
    }
    try {
      await this.prisma.job.create({
        data: { queue: 'default', name, payload: payload as Prisma.InputJsonValue, runAt: opts.runAt ?? new Date(), dedupeKey: opts.dedupeKey, maxAttempts: opts.maxAttempts ?? 5 },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // deduplicated
      throw e;
    }
  }

  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    if (config().QUEUE_DRIVER === 'bullmq' && config().REDIS_URL) {
      const { Queue, Worker } = await import('bullmq');
      const url = new URL(config().REDIS_URL!);
      const connection = { host: url.hostname, port: Number(url.port || 6379), password: url.password || undefined, username: url.username || undefined };
      const queue = new Queue('traview', { connection });
      const worker = new Worker('traview', async (job) => this.dispatch(job.name, job.data), { connection, concurrency: 5 });
      worker.on('failed', (job, err) => this.log.warn(`Job ${job?.name} failed: ${err.message}`));
      this.bull = { queue, worker };
      this.log.log('Using BullMQ driver');
      return;
    }
    this.log.log('Using Postgres queue driver');
    this.timer = setInterval(() => void this.tick(), 2000);
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.bull) {
      await this.bull.worker.close();
      await this.bull.queue.close();
    }
  }

  private async dispatch(name: string, payload: any) {
    const h = this.handlers.get(name);
    if (!h) throw new Error(`No handler registered for job "${name}"`);
    await h(payload);
  }

  /** Process due jobs. Exposed for tests. */
  async tick(limit = 10) {
    if (this.running) return;
    this.running = true;
    try {
      // Recover jobs stuck in RUNNING (crashed worker).
      await this.prisma.$executeRaw`UPDATE "Job" SET status = 'PENDING', "lockedAt" = NULL WHERE status = 'RUNNING' AND "lockedAt" < now() - interval '10 minutes'`;
      const jobs = await this.prisma.$queryRaw<{ id: string; name: string; payload: any; attempts: number; maxAttempts: number }[]>`
        UPDATE "Job" SET status = 'RUNNING', "lockedAt" = now(), attempts = attempts + 1
        WHERE id IN (
          SELECT id FROM "Job" WHERE status = 'PENDING' AND "runAt" <= now()
          ORDER BY "runAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED
        ) RETURNING id, name, payload, attempts, "maxAttempts"`;
      for (const job of jobs) {
        try {
          await this.dispatch(job.name, job.payload);
          await this.prisma.job.update({ where: { id: job.id }, data: { status: 'COMPLETED', completedAt: new Date(), lastError: null } });
        } catch (e: any) {
          const failed = job.attempts >= job.maxAttempts;
          const backoffMs = Math.min(60 * 60 * 1000, 5000 * 2 ** job.attempts);
          this.log.warn(`Job ${job.name} attempt ${job.attempts} failed: ${e?.message}`);
          await this.prisma.job.update({
            where: { id: job.id },
            data: { status: failed ? 'FAILED' : 'PENDING', lastError: String(e?.message ?? e).slice(0, 1000), runAt: new Date(Date.now() + backoffMs), lockedAt: null },
          });
        }
      }
    } catch (e: any) {
      this.log.error(`Queue tick failed: ${e?.message}`);
    } finally {
      this.running = false;
    }
  }

  /** Run fn only on one instance at a time (Postgres advisory lock). */
  async withLeaderLock(lockId: number, fn: () => Promise<void>) {
    const [{ locked }] = await this.prisma.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(${lockId}) AS locked`;
    if (!locked) return;
    try {
      await fn();
    } finally {
      await this.prisma.$queryRaw`SELECT pg_advisory_unlock(${lockId})`;
    }
  }
}

@Global()
@Module({ providers: [QueueService], exports: [QueueService] })
export class QueueModule {}
