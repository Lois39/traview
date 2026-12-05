import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { CostStatus, PaymentMethod, Prisma, SupplierType } from '@prisma/client';
import { AuditService, NumberingService } from '../../common/audit.service';
import { Ctx } from '../../common/context';
import { D, r2 } from '../../common/money';
import { PrismaService, Tx } from '../../common/prisma.service';
import { IntelligenceService, safeEvaluate } from '../intelligence/engine.service';
import { ACCOUNTS, LedgerService } from './ledger.service';
import { requireRate } from './receivables.service';

export interface SupplierInput {
  name: string; type?: SupplierType; contactName?: string | null; email?: string | null; phone?: string | null; address?: string | null;
  bankDetails?: string | null; currency?: string | null; paymentTermsDays?: number | null; notes?: string | null; isActive?: boolean;
}

@Injectable()
export class PayablesService {
  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
    private audit: AuditService,
    private numbers: NumberingService,
    private engine: IntelligenceService,
  ) {}

  // ───────────────────────── Suppliers ─────────────────────────

  async listSuppliers(ctx: Ctx, q?: string) {
    const suppliers = await this.prisma.supplier.findMany({
      where: { agencyId: ctx.agencyId, ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}) },
      orderBy: { name: 'asc' },
    });
    const balances = await this.prisma.$queryRaw<{ supplierId: string; payable: any; billed: any }[]>`
      SELECT "supplierId", SUM(("amount" - "amountPaid") * "fxRate") AS payable, SUM("reportingAmount") AS billed
      FROM "SupplierBill" WHERE "agencyId" = ${ctx.agencyId} AND "costStatus" = 'CONFIRMED' AND "voidedAt" IS NULL GROUP BY "supplierId"`;
    const map = new Map(balances.map((b) => [b.supplierId, b]));
    return suppliers.map((s) => ({ ...s, payable: D(map.get(s.id)?.payable).toFixed(2), totalBilled: D(map.get(s.id)?.billed).toFixed(2) }));
  }

  async getSupplier(ctx: Ctx, id: string) {
    const s = await this.prisma.supplier.findFirst({
      where: { id, agencyId: ctx.agencyId },
      include: {
        bills: { orderBy: { createdAt: 'desc' }, take: 100, include: { booking: { select: { id: true, reference: true, title: true } } } },
        payments: { orderBy: { paidAt: 'desc' }, take: 100 },
      },
    });
    if (!s) throw new NotFoundException('Supplier not found');
    return s;
  }

  async createSupplier(ctx: Ctx, input: SupplierInput) {
    const s = await this.prisma.supplier.create({ data: { agencyId: ctx.agencyId, ...input, currency: input.currency?.toUpperCase() ?? null } });
    await this.audit.log(ctx, { action: 'supplier.created', entityType: 'Supplier', entityId: s.id, summary: `Created supplier ${s.name}` });
    return s;
  }

  async updateSupplier(ctx: Ctx, id: string, input: Partial<SupplierInput>) {
    await this.getSupplier(ctx, id);
    const s = await this.prisma.supplier.update({ where: { id }, data: input });
    await this.audit.log(ctx, { action: 'supplier.updated', entityType: 'Supplier', entityId: id, summary: `Updated supplier ${s.name}` });
    return s;
  }

  // ───────────────────────── Supplier costs / bills ─────────────────────────

  private async postBill(tx: Tx, ctx: Ctx, bill: { id: string; number: string; amount: any; currency: string; fxRate: any; supplierId: string; bookingId: string | null; description: string }) {
    const rep = r2(D(bill.amount).mul(bill.fxRate));
    await this.ledger.post(tx, {
      agencyId: ctx.agencyId, date: new Date(), description: `Supplier cost ${bill.number}: ${bill.description}`, sourceType: 'SUPPLIER_BILL', sourceId: bill.id, createdById: ctx.userId,
      lines: [
        { account: bill.bookingId ? ACCOUNTS.COGS : ACCOUNTS.EXPENSES, debit: rep.toFixed(2), currency: bill.currency, originalAmount: bill.amount.toString(), fxRate: bill.fxRate.toString(), supplierId: bill.supplierId, bookingId: bill.bookingId },
        { account: ACCOUNTS.AP, credit: rep.toFixed(2), currency: bill.currency, originalAmount: bill.amount.toString(), fxRate: bill.fxRate.toString(), supplierId: bill.supplierId, bookingId: bill.bookingId },
      ],
    });
  }

  async createBill(ctx: Ctx, input: {
    supplierId: string; bookingId?: string | null; description: string; currency: string; amount: number; fxRate?: number | null;
    costStatus?: CostStatus; supplierInvoiceNo?: string | null; billReceivedAt?: Date | null; dueDate?: Date | null; notes?: string | null; documentId?: string | null;
  }) {
    const supplier = await this.prisma.supplier.findFirst({ where: { id: input.supplierId, agencyId: ctx.agencyId } });
    if (!supplier) throw new NotFoundException('Supplier not found');
    if (input.bookingId && !(await this.prisma.booking.findFirst({ where: { id: input.bookingId, agencyId: ctx.agencyId } }))) throw new NotFoundException('Booking not found');
    const currency = input.currency.toUpperCase();
    const rate = requireRate(currency, ctx.reportingCurrency, input.fxRate);
    const costStatus = input.costStatus ?? 'CONFIRMED';
    const dueDate = input.dueDate ?? (supplier.paymentTermsDays != null && costStatus === 'CONFIRMED' ? new Date(Date.now() + supplier.paymentTermsDays * 86_400_000) : null);

    const bill = await this.prisma.$transaction(async (tx) => {
      const number = await this.numbers.format(ctx.agencyId, 'bill', 'BILL', tx);
      const b = await tx.supplierBill.create({
        data: {
          agencyId: ctx.agencyId, number, supplierId: input.supplierId, bookingId: input.bookingId ?? null, description: input.description, currency,
          amount: D(input.amount).toFixed(2), fxRate: rate.toFixed(8), fxRateDate: new Date(), reportingAmount: r2(D(input.amount).mul(rate)).toFixed(2),
          costStatus, supplierInvoiceNo: input.supplierInvoiceNo ?? null, billReceivedAt: input.billReceivedAt ?? null, dueDate, notes: input.notes ?? null,
          documentId: input.documentId ?? null, createdById: ctx.userId,
        },
      });
      if (costStatus === 'CONFIRMED') await this.postBill(tx, ctx, b);
      await this.audit.log(ctx, { action: 'supplier_cost.recorded', entityType: 'SupplierBill', entityId: b.id, summary: `Recorded ${costStatus.toLowerCase()} supplier cost ${number}: ${currency} ${D(input.amount).toFixed(2)} (${supplier.name})` }, tx);
      if (b.bookingId) await tx.bookingEvent.create({ data: { agencyId: ctx.agencyId, bookingId: b.bookingId, type: 'COST', message: `${costStatus === 'ESTIMATED' ? 'Estimated' : 'Confirmed'} supplier cost recorded: ${supplier.name} ${currency} ${D(input.amount).toFixed(2)}`, actorId: ctx.userId } });
      return b;
    });
    await safeEvaluate(this.engine, ctx.agencyId, bill.bookingId);
    return bill;
  }

  private async getBill(ctx: Ctx, id: string) {
    const b = await this.prisma.supplierBill.findFirst({ where: { id, agencyId: ctx.agencyId }, include: { supplier: true } });
    if (!b) throw new NotFoundException('Supplier cost not found');
    return b;
  }

  /** Confirm an estimated cost, or adjust a confirmed one (history kept via reversal + re-post). */
  async confirmOrAdjustBill(ctx: Ctx, id: string, input: { amount?: number; fxRate?: number | null; reason?: string; dueDate?: Date | null; supplierInvoiceNo?: string | null; billReceivedAt?: Date | null }) {
    const b = await this.getBill(ctx, id);
    if (b.voidedAt) throw new BadRequestException('This cost is void');
    const amount = input.amount != null ? D(input.amount) : D(b.amount);
    if (amount.lt(b.amountPaid)) throw new BadRequestException('Cost cannot be lower than the amount already paid to the supplier');
    const rate = input.fxRate != null ? requireRate(b.currency, ctx.reportingCurrency, input.fxRate) : Number(b.fxRate);
    const changingAmount = !amount.eq(D(b.amount)) || rate !== Number(b.fxRate);
    await this.prisma.$transaction(async (tx) => {
      if (b.costStatus === 'CONFIRMED' && changingAmount) {
        if (!input.reason) throw new BadRequestException('A reason is required to adjust a confirmed supplier cost');
        await this.ledger.reverseSource(tx, ctx.agencyId, 'SUPPLIER_BILL', id, input.reason, ctx.userId);
      }
      const updated = await tx.supplierBill.update({
        where: { id },
        data: {
          amount: amount.toFixed(2), fxRate: D(rate).toFixed(8), reportingAmount: r2(amount.mul(rate)).toFixed(2), costStatus: 'CONFIRMED',
          dueDate: input.dueDate === undefined ? undefined : input.dueDate, supplierInvoiceNo: input.supplierInvoiceNo ?? undefined,
          billReceivedAt: input.billReceivedAt === undefined ? undefined : input.billReceivedAt,
        },
      });
      if (b.costStatus !== 'CONFIRMED' || changingAmount) await this.postBill(tx, ctx, updated);
      await this.audit.log(ctx, {
        action: b.costStatus === 'CONFIRMED' ? 'finance.adjustment' : 'supplier_cost.confirmed', entityType: 'SupplierBill', entityId: id,
        summary: b.costStatus === 'CONFIRMED' ? `Adjusted supplier cost ${b.number}${input.reason ? `: ${input.reason}` : ''}` : `Confirmed supplier cost ${b.number}`,
        changes: { amount: { from: b.amount.toString(), to: amount.toFixed(2) } },
      }, tx);
    });
    await safeEvaluate(this.engine, ctx.agencyId, b.bookingId);
    return this.getBill(ctx, id);
  }

  async voidBill(ctx: Ctx, id: string, reason: string) {
    const b = await this.getBill(ctx, id);
    if (D(b.amountPaid).gt(0)) throw new BadRequestException('Reverse the supplier payments before voiding this cost');
    await this.prisma.$transaction(async (tx) => {
      await tx.supplierBill.update({ where: { id }, data: { costStatus: 'VOID', voidedAt: new Date(), voidReason: reason } });
      await this.ledger.reverseSource(tx, ctx.agencyId, 'SUPPLIER_BILL', id, reason, ctx.userId);
      await this.audit.log(ctx, { action: 'supplier_cost.voided', entityType: 'SupplierBill', entityId: id, summary: `Voided supplier cost ${b.number}: ${reason}` }, tx);
    });
    await safeEvaluate(this.engine, ctx.agencyId, b.bookingId);
  }

  async listBills(ctx: Ctx, filter: { supplierId?: string; bookingId?: string; open?: boolean }) {
    return this.prisma.supplierBill.findMany({
      where: {
        agencyId: ctx.agencyId, supplierId: filter.supplierId, bookingId: filter.bookingId,
        ...(filter.open ? { costStatus: 'CONFIRMED', voidedAt: null } : {}),
      },
      include: { supplier: { select: { id: true, name: true } }, booking: { select: { id: true, reference: true, title: true } }, payments: { where: { status: 'POSTED' } } },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
      take: 300,
    }).then((rows) => (filter.open ? rows.filter((r) => D(r.amount).gt(r.amountPaid)) : rows));
  }

  // ───────────────────────── Supplier payments ─────────────────────────

  async paySupplier(ctx: Ctx, input: { supplierBillId: string; amount: number; fxRate?: number | null; method: PaymentMethod; reference?: string | null; paidAt: Date; notes?: string | null; idempotencyKey?: string | null }) {
    const bill = await this.getBill(ctx, input.supplierBillId);
    if (bill.costStatus !== 'CONFIRMED') throw new BadRequestException('Confirm the supplier cost before recording a payment against it');
    if (input.idempotencyKey) {
      const dup = await this.prisma.supplierPayment.findUnique({ where: { agencyId_idempotencyKey: { agencyId: ctx.agencyId, idempotencyKey: input.idempotencyKey } } });
      if (dup) return dup;
    }
    const outstanding = D(bill.amount).minus(bill.amountPaid);
    if (D(input.amount).gt(outstanding.plus(0.001))) throw new BadRequestException(`Payment exceeds the outstanding amount (${bill.currency} ${outstanding.toFixed(2)})`);
    const rate = requireRate(bill.currency, ctx.reportingCurrency, input.fxRate ?? Number(bill.fxRate));
    const payment = await this.prisma.$transaction(async (tx) => {
      const number = await this.numbers.format(ctx.agencyId, 'supplierPayment', 'SPAY', tx);
      const rep = r2(D(input.amount).mul(rate));
      const p = await tx.supplierPayment.create({
        data: {
          agencyId: ctx.agencyId, number, supplierId: bill.supplierId, supplierBillId: bill.id, amount: D(input.amount).toFixed(2), currency: bill.currency,
          fxRate: D(rate).toFixed(8), reportingAmount: rep.toFixed(2), method: input.method, reference: input.reference ?? null, paidAt: input.paidAt,
          notes: input.notes ?? null, idempotencyKey: input.idempotencyKey ?? null, recordedById: ctx.userId,
        },
      });
      await tx.supplierBill.update({ where: { id: bill.id }, data: { amountPaid: D(bill.amountPaid).plus(input.amount).toFixed(2) } });
      // AP is relieved at the bill's rate; any difference to the cash rate is an FX gain/loss.
      const apValue = r2(D(input.amount).mul(bill.fxRate));
      const fx = apValue.minus(rep);
      await this.ledger.post(tx, {
        agencyId: ctx.agencyId, date: input.paidAt, description: `Supplier payment ${number} (${bill.supplier.name})`, sourceType: 'SUPPLIER_PAYMENT', sourceId: p.id, createdById: ctx.userId,
        lines: [
          { account: ACCOUNTS.AP, debit: apValue.toFixed(2), currency: bill.currency, originalAmount: input.amount, fxRate: bill.fxRate.toString(), supplierId: bill.supplierId, bookingId: bill.bookingId },
          { account: ACCOUNTS.CASH, credit: rep.toFixed(2), currency: bill.currency, originalAmount: input.amount, fxRate: rate, supplierId: bill.supplierId, bookingId: bill.bookingId },
          ...(fx.isZero() ? [] : [{ account: ACCOUNTS.FX, ...(fx.gt(0) ? { credit: fx.toFixed(2) } : { debit: fx.abs().toFixed(2) }), currency: bill.currency, originalAmount: 0, fxRate: 1, bookingId: bill.bookingId }]),
        ],
      });
      await this.audit.log(ctx, { action: 'supplier_payment.recorded', entityType: 'SupplierPayment', entityId: p.id, summary: `Paid ${bill.supplier.name} ${bill.currency} ${D(input.amount).toFixed(2)} against ${bill.number}` }, tx);
      if (bill.bookingId) await tx.bookingEvent.create({ data: { agencyId: ctx.agencyId, bookingId: bill.bookingId, type: 'SUPPLIER_PAYMENT', message: `Supplier payment ${number}: ${bill.currency} ${D(input.amount).toFixed(2)} to ${bill.supplier.name}`, actorId: ctx.userId } });
      return p;
    });
    await safeEvaluate(this.engine, ctx.agencyId, bill.bookingId);
    return payment;
  }

  async reverseSupplierPayment(ctx: Ctx, id: string, reason: string) {
    const p = await this.prisma.supplierPayment.findFirst({ where: { id, agencyId: ctx.agencyId }, include: { bill: true } });
    if (!p) throw new NotFoundException('Supplier payment not found');
    if (p.status === 'REVERSED') throw new BadRequestException('Already reversed');
    await this.prisma.$transaction(async (tx) => {
      await tx.supplierPayment.update({ where: { id }, data: { status: 'REVERSED', reversedAt: new Date(), reversedById: ctx.userId, reversalReason: reason } });
      await tx.supplierBill.update({ where: { id: p.supplierBillId }, data: { amountPaid: D(p.bill.amountPaid).minus(p.amount).toFixed(2) } });
      await this.ledger.reverseSource(tx, ctx.agencyId, 'SUPPLIER_PAYMENT', id, reason, ctx.userId);
      await this.audit.log(ctx, { action: 'supplier_payment.reversed', entityType: 'SupplierPayment', entityId: id, summary: `Reversed supplier payment ${p.number}: ${reason}` }, tx);
    });
    await safeEvaluate(this.engine, ctx.agencyId, p.bill.bookingId);
  }

  // ───────────────────────── Expenses ─────────────────────────

  async recordExpense(ctx: Ctx, input: {
    bookingId?: string | null; supplierId?: string | null; category: string; description: string; currency: string; amount: number; fxRate?: number | null;
    expenseDate: Date; method?: PaymentMethod | null; reference?: string | null; receiptDocumentId?: string | null;
  }) {
    if (input.bookingId && !(await this.prisma.booking.findFirst({ where: { id: input.bookingId, agencyId: ctx.agencyId } }))) throw new NotFoundException('Booking not found');
    const currency = input.currency.toUpperCase();
    const rate = requireRate(currency, ctx.reportingCurrency, input.fxRate);
    const e = await this.prisma.$transaction(async (tx) => {
      const number = await this.numbers.format(ctx.agencyId, 'expense', 'EXP', tx);
      const rep = r2(D(input.amount).mul(rate));
      const row = await tx.expense.create({
        data: {
          agencyId: ctx.agencyId, number, bookingId: input.bookingId ?? null, supplierId: input.supplierId ?? null, category: input.category, description: input.description,
          currency, amount: D(input.amount).toFixed(2), fxRate: D(rate).toFixed(8), reportingAmount: rep.toFixed(2), expenseDate: input.expenseDate,
          method: input.method ?? null, reference: input.reference ?? null, receiptDocumentId: input.receiptDocumentId ?? null, recordedById: ctx.userId,
        },
      });
      await this.ledger.post(tx, {
        agencyId: ctx.agencyId, date: input.expenseDate, description: `Expense ${number}: ${input.description}`, sourceType: 'EXPENSE', sourceId: row.id, createdById: ctx.userId,
        lines: [
          { account: input.bookingId ? ACCOUNTS.COGS : ACCOUNTS.EXPENSES, debit: rep.toFixed(2), currency, originalAmount: input.amount, fxRate: rate, bookingId: input.bookingId, supplierId: input.supplierId },
          { account: ACCOUNTS.CASH, credit: rep.toFixed(2), currency, originalAmount: input.amount, fxRate: rate, bookingId: input.bookingId, supplierId: input.supplierId },
        ],
      });
      await this.audit.log(ctx, { action: 'expense.recorded', entityType: 'Expense', entityId: row.id, summary: `Recorded expense ${number}: ${currency} ${D(input.amount).toFixed(2)} (${input.category})` }, tx);
      if (input.bookingId) await tx.bookingEvent.create({ data: { agencyId: ctx.agencyId, bookingId: input.bookingId, type: 'EXPENSE', message: `Expense ${number}: ${input.description} ${currency} ${D(input.amount).toFixed(2)}`, actorId: ctx.userId } });
      return row;
    });
    await safeEvaluate(this.engine, ctx.agencyId, e.bookingId);
    return e;
  }

  async reverseExpense(ctx: Ctx, id: string, reason: string) {
    const e = await this.prisma.expense.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!e) throw new NotFoundException('Expense not found');
    if (e.status === 'REVERSED') throw new BadRequestException('Already reversed');
    await this.prisma.$transaction(async (tx) => {
      await tx.expense.update({ where: { id }, data: { status: 'REVERSED', reversedAt: new Date(), reversalReason: reason } });
      await this.ledger.reverseSource(tx, ctx.agencyId, 'EXPENSE', id, reason, ctx.userId);
      await this.audit.log(ctx, { action: 'expense.reversed', entityType: 'Expense', entityId: id, summary: `Reversed expense ${e.number}: ${reason}` }, tx);
    });
    await safeEvaluate(this.engine, ctx.agencyId, e.bookingId);
  }

  async listExpenses(ctx: Ctx, f: { from?: Date; to?: Date; category?: string; bookingId?: string }) {
    const where: Prisma.ExpenseWhereInput = { agencyId: ctx.agencyId, category: f.category, bookingId: f.bookingId, expenseDate: { gte: f.from, lte: f.to } };
    return this.prisma.expense.findMany({ where, include: { booking: { select: { id: true, reference: true, title: true } } }, orderBy: { expenseDate: 'desc' }, take: 500 });
  }
}
