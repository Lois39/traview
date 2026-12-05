import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Ctx } from './context';
import { PrismaService, Tx } from './prisma.service';

export interface AuditInput {
  action: string; // e.g. booking.created
  entityType: string;
  entityId?: string | null;
  summary: string;
  changes?: Record<string, unknown> | null;
}

/** Compute a shallow before/after diff of changed keys. */
export function diff(before: Record<string, any> | null | undefined, after: Record<string, any>) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of Object.keys(after)) {
    const a = before?.[k];
    const b = after[k];
    const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : v != null && typeof v === 'object' && 'toFixed' in (v as any) ? String(v) : v);
    if (JSON.stringify(norm(a)) !== JSON.stringify(norm(b))) out[k] = { from: norm(a) ?? null, to: norm(b) ?? null };
  }
  return out;
}

/**
 * Immutable audit trail. Rows are never updated or deleted
 * (enforced by a database trigger in the initial migration).
 */
@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  async log(ctx: Ctx | null, input: AuditInput, tx?: Tx) {
    const db = tx ?? this.prisma;
    await db.auditLog.create({
      data: {
        agencyId: ctx?.agencyId ?? null,
        actorId: ctx?.userId ?? null,
        actorType: ctx ? 'USER' : 'SYSTEM',
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        summary: input.summary,
        changes: (input.changes ?? undefined) as Prisma.InputJsonValue | undefined,
        ip: ctx?.ip,
        userAgent: ctx?.userAgent?.slice(0, 250),
      },
    });
  }

  async system(agencyId: string | null, input: AuditInput, tx?: Tx) {
    const db = tx ?? this.prisma;
    await db.auditLog.create({ data: { agencyId, actorType: 'SYSTEM', ...input, entityId: input.entityId ?? null, changes: (input.changes ?? undefined) as any } });
  }

  async platform(adminId: string, input: AuditInput & { agencyId?: string | null; ip?: string }) {
    await this.prisma.auditLog.create({
      data: {
        agencyId: input.agencyId ?? null,
        actorId: adminId,
        actorType: 'PLATFORM_ADMIN',
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        summary: input.summary,
        changes: (input.changes ?? undefined) as any,
        ip: input.ip,
      },
    });
  }
}

/** Per-agency sequential numbering, safe under concurrency (row-level upsert). */
@Injectable()
export class NumberingService {
  constructor(private prisma: PrismaService) {}

  async next(agencyId: string, key: string, tx?: Tx): Promise<number> {
    const db = tx ?? this.prisma;
    const rows = await db.$queryRaw<{ value: number }[]>`
      INSERT INTO "Counter" ("agencyId", "key", "value") VALUES (${agencyId}, ${key}, 1)
      ON CONFLICT ("agencyId", "key") DO UPDATE SET "value" = "Counter"."value" + 1
      RETURNING "value"`;
    return Number(rows[0].value);
  }

  /** Format e.g. prefix "INV" -> INV-2026-00042 */
  async format(agencyId: string, key: string, prefix: string, tx?: Tx) {
    const n = await this.next(agencyId, key, tx);
    return `${prefix}-${new Date().getFullYear()}-${String(n).padStart(5, '0')}`;
  }
}

@Global()
@Module({ providers: [AuditService, NumberingService], exports: [AuditService, NumberingService] })
export class AuditModule {}
