import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { D, r2 } from '../../common/money';
import { Tx } from '../../common/prisma.service';

/** Chart of accounts used by the journal. Kept deliberately small for agency finance. */
export const ACCOUNTS = {
  CASH: 'CASH_AND_BANK',
  AR: 'ACCOUNTS_RECEIVABLE',
  DEPOSITS: 'CUSTOMER_DEPOSITS',
  REVENUE: 'SALES_REVENUE',
  REFUNDS: 'SALES_REFUNDS',
  AP: 'ACCOUNTS_PAYABLE',
  COGS: 'COST_OF_SALES',
  EXPENSES: 'OPERATING_EXPENSES',
  FX: 'FX_GAIN_LOSS',
} as const;

export interface JournalLineInput {
  account: string;
  debit?: string | number;
  credit?: string | number;
  currency: string;
  originalAmount: string | number;
  fxRate: string | number;
  customerId?: string | null;
  supplierId?: string | null;
  bookingId?: string | null;
}

/**
 * Append-only double-entry journal. The finance UI stays simple; this records
 * every movement as balanced debits/credits in the reporting currency while
 * preserving the original currency, amount and rate on each line.
 * Corrections never edit rows — they post a mirror reversal entry.
 */
@Injectable()
export class LedgerService {
  async post(
    tx: Tx,
    args: { agencyId: string; date: Date; description: string; sourceType: string; sourceId: string; createdById?: string | null; lines: JournalLineInput[] },
  ) {
    const lines = args.lines.map((l) => ({ ...l, debit: r2(l.debit ?? 0), credit: r2(l.credit ?? 0) }));
    const dr = lines.reduce((a, l) => a.plus(l.debit), D(0));
    const cr = lines.reduce((a, l) => a.plus(l.credit), D(0));
    if (!dr.eq(cr)) throw new InternalServerErrorException(`Unbalanced journal entry (${dr.toFixed(2)} != ${cr.toFixed(2)})`);
    if (dr.isZero()) return null;
    const [{ n }] = await tx.$queryRaw<{ n: number }[]>`
      INSERT INTO "Counter" ("agencyId", "key", "value") VALUES (${args.agencyId}, 'journal', 1)
      ON CONFLICT ("agencyId", "key") DO UPDATE SET "value" = "Counter"."value" + 1 RETURNING "value" AS n`;
    return tx.journalEntry.create({
      data: {
        agencyId: args.agencyId, entryNo: Number(n), entryDate: args.date, description: args.description,
        sourceType: args.sourceType, sourceId: args.sourceId, createdById: args.createdById ?? null,
        lines: {
          create: lines.map((l) => ({
            agencyId: args.agencyId, account: l.account, debit: l.debit.toFixed(2), credit: l.credit.toFixed(2),
            currency: l.currency, originalAmount: D(l.originalAmount).toFixed(2), fxRate: D(l.fxRate).toFixed(8),
            customerId: l.customerId ?? null, supplierId: l.supplierId ?? null, bookingId: l.bookingId ?? null,
          })),
        },
      },
    });
  }

  /** Reverse every entry posted for a source document. */
  async reverseSource(tx: Tx, agencyId: string, sourceType: string, sourceId: string, reason: string, userId?: string | null) {
    const entries = await tx.journalEntry.findMany({
      where: { agencyId, sourceType, sourceId, reversalOfId: null },
      include: { lines: true },
    });
    for (const e of entries) {
      const already = await tx.journalEntry.findUnique({ where: { reversalOfId: e.id } });
      if (already) continue;
      const [{ n }] = await tx.$queryRaw<{ n: number }[]>`
        INSERT INTO "Counter" ("agencyId", "key", "value") VALUES (${agencyId}, 'journal', 1)
        ON CONFLICT ("agencyId", "key") DO UPDATE SET "value" = "Counter"."value" + 1 RETURNING "value" AS n`;
      await tx.journalEntry.create({
        data: {
          agencyId, entryNo: Number(n), entryDate: new Date(), description: `Reversal: ${e.description} — ${reason}`,
          sourceType, sourceId, reversalOfId: e.id, createdById: userId ?? null,
          lines: {
            create: e.lines.map((l) => ({
              agencyId, account: l.account, debit: l.credit, credit: l.debit, currency: l.currency,
              originalAmount: l.originalAmount, fxRate: l.fxRate, customerId: l.customerId, supplierId: l.supplierId, bookingId: l.bookingId,
            })),
          },
        },
      });
    }
  }
}
