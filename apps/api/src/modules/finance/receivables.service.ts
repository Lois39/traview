import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PaymentMethod, Prisma } from '@prisma/client';
import { AuditService, NumberingService } from '../../common/audit.service';
import { Ctx } from '../../common/context';
import { D, Decimal, r2 } from '../../common/money';
import { PrismaService, Tx } from '../../common/prisma.service';
import { IntelligenceService, safeEvaluate } from '../intelligence/engine.service';
import { NotifierService } from '../communications/notifier.service';
import { ACCOUNTS, LedgerService } from './ledger.service';

export interface InvoiceLineInput { description: string; quantity: number; unitPrice: number; taxRate?: number }

export function requireRate(currency: string, reporting: string, fxRate?: number | null): number {
  if (currency === reporting) return 1;
  if (!fxRate || fxRate <= 0) {
    throw new BadRequestException(`An exchange rate to ${reporting} is required for ${currency} transactions. Enter the rate you actually used.`);
  }
  return fxRate;
}

@Injectable()
export class ReceivablesService {
  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
    private audit: AuditService,
    private numbers: NumberingService,
    private engine: IntelligenceService,
    private notifier: NotifierService,
  ) {}

  private async prefix(agencyId: string, key: string, fallback: string) {
    const a = await this.prisma.agency.findUniqueOrThrow({ where: { id: agencyId }, select: { settings: true } });
    return ((a.settings as any)?.numbering?.[key] as string) || fallback;
  }

  // ───────────────────────── Invoices ─────────────────────────

  private totals(lines: InvoiceLineInput[], discount = 0) {
    const computed = lines.map((l, i) => {
      const net = r2(D(l.quantity).mul(l.unitPrice));
      return { description: l.description, quantity: D(l.quantity).toFixed(2), unitPrice: D(l.unitPrice).toFixed(2), taxRate: D(l.taxRate ?? 0).toFixed(3), amount: net.toFixed(2), sortOrder: i, tax: r2(net.mul(D(l.taxRate ?? 0)).div(100)) };
    });
    const subtotal = computed.reduce((a, l) => a.plus(l.amount), D(0));
    const tax = computed.reduce((a, l) => a.plus(l.tax), D(0));
    const total = subtotal.plus(tax).minus(discount);
    if (total.lt(0)) throw new BadRequestException('Discount cannot exceed the invoice amount');
    return { lines: computed.map(({ tax: _t, ...l }) => l), subtotal, tax, total };
  }

  async createInvoice(ctx: Ctx, input: {
    customerId: string; bookingId?: string | null; currency?: string; fxRate?: number | null; dueDate?: Date | null;
    lines: InvoiceLineInput[]; discount?: number; notes?: string | null; terms?: string | null; issue?: boolean;
  }) {
    const customer = await this.prisma.customer.findFirst({ where: { id: input.customerId, agencyId: ctx.agencyId } });
    if (!customer) throw new NotFoundException('Customer not found');
    let currency = input.currency;
    let fxRate = input.fxRate ?? undefined;
    if (input.bookingId) {
      const booking = await this.prisma.booking.findFirst({ where: { id: input.bookingId, agencyId: ctx.agencyId } });
      if (!booking) throw new NotFoundException('Booking not found');
      if (booking.customerId !== input.customerId) throw new BadRequestException('Booking belongs to a different customer');
      if (booking.lifecycleStatus === 'CANCELLED') throw new BadRequestException('Cannot invoice a cancelled booking');
      currency ??= booking.currency;
      if (currency === booking.currency && !fxRate) fxRate = Number(booking.fxRate);
    }
    currency = (currency ?? ctx.reportingCurrency).toUpperCase();
    const rate = requireRate(currency, ctx.reportingCurrency, fxRate);
    if (!input.lines.length) throw new BadRequestException('An invoice needs at least one line');
    const t = this.totals(input.lines, input.discount ?? 0);
    const agency = await this.prisma.agency.findUniqueOrThrow({ where: { id: ctx.agencyId }, select: { settings: true } });
    const s = agency.settings as any;
    const dueDate = input.dueDate ?? new Date(Date.now() + (s?.invoice?.dueDays ?? 7) * 86_400_000);

    const invoice = await this.prisma.$transaction(async (tx) => {
      const number = await this.numbers.format(ctx.agencyId, 'invoice', s?.numbering?.invoice || 'INV', tx);
      const inv = await tx.invoice.create({
        data: {
          agencyId: ctx.agencyId, number, customerId: input.customerId, bookingId: input.bookingId ?? null, currency,
          fxRate: rate.toFixed(8), fxRateDate: new Date(), dueDate, subtotal: t.subtotal.toFixed(2), discount: D(input.discount ?? 0).toFixed(2),
          taxTotal: t.tax.toFixed(2), total: t.total.toFixed(2), balance: t.total.toFixed(2), notes: input.notes ?? null,
          terms: input.terms ?? s?.invoice?.terms ?? null, createdById: ctx.userId, lines: { create: t.lines },
        },
      });
      await this.audit.log(ctx, { action: 'invoice.created', entityType: 'Invoice', entityId: inv.id, summary: `Created invoice ${number} for ${currency} ${t.total.toFixed(2)}` }, tx);
      return inv;
    });
    if (input.issue) return this.issueInvoice(ctx, invoice.id);
    await safeEvaluate(this.engine, ctx.agencyId, invoice.bookingId);
    return invoice;
  }

  /** Invoice the uninvoiced part of a booking (whole booking, or a deposit percentage). */
  async invoiceBooking(ctx: Ctx, bookingId: string, opts: { percentage?: number; dueDate?: Date | null; issue?: boolean }) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, agencyId: ctx.agencyId },
      include: { items: { orderBy: { sortOrder: 'asc' } }, invoices: { where: { status: { not: 'VOID' } } } },
    });
    if (!booking) throw new NotFoundException('Booking not found');
    const invoiced = booking.invoices.filter((i) => i.currency === booking.currency).reduce((a, i) => a.plus(D(i.total)), D(0));
    const remaining = D(booking.sellingPrice).minus(invoiced);
    if (remaining.lte(0)) throw new BadRequestException('This booking is already fully invoiced');
    const pct = opts.percentage && opts.percentage > 0 && opts.percentage < 100 ? opts.percentage : null;
    let lines: InvoiceLineInput[];
    if (!booking.invoices.length && !pct && booking.items.length) {
      lines = booking.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: Number(i.unitPrice) }));
    } else {
      const amount = pct ? r2(remaining.mul(pct).div(100)) : remaining;
      lines = [{ description: `${pct ? `Deposit (${pct}%)` : booking.invoices.length ? 'Balance' : 'Payment'} — ${booking.title} (${booking.reference})`, quantity: 1, unitPrice: Number(amount) }];
    }
    return this.createInvoice(ctx, { customerId: booking.customerId, bookingId, currency: booking.currency, fxRate: Number(booking.fxRate), dueDate: opts.dueDate, lines, issue: opts.issue ?? true });
  }

  async updateDraftInvoice(ctx: Ctx, id: string, input: { dueDate?: Date | null; notes?: string | null; terms?: string | null; lines?: InvoiceLineInput[]; discount?: number }) {
    const inv = await this.getInvoiceRow(ctx, id);
    if (inv.status === 'VOID') throw new BadRequestException('Void invoices cannot be changed');
    if (inv.status !== 'DRAFT' && (input.lines || input.discount !== undefined)) {
      throw new BadRequestException('Issued invoice amounts cannot be edited. Use a credit note or void and re-issue.');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const data: Prisma.InvoiceUpdateInput = { dueDate: input.dueDate === undefined ? undefined : input.dueDate, notes: input.notes, terms: input.terms };
      if (input.lines) {
        const t = this.totals(input.lines, input.discount ?? Number(inv.discount));
        await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
        Object.assign(data, { subtotal: t.subtotal.toFixed(2), taxTotal: t.tax.toFixed(2), total: t.total.toFixed(2), balance: t.total.toFixed(2), discount: D(input.discount ?? inv.discount).toFixed(2), lines: { create: t.lines } });
      }
      const u = await tx.invoice.update({ where: { id }, data });
      await this.audit.log(ctx, { action: 'invoice.modified', entityType: 'Invoice', entityId: id, summary: `Modified invoice ${inv.number}`, changes: { dueDate: input.dueDate, notes: input.notes, linesChanged: !!input.lines } }, tx);
      return u;
    });
    await safeEvaluate(this.engine, ctx.agencyId, inv.bookingId);
    return updated;
  }

  async issueInvoice(ctx: Ctx, id: string) {
    const inv = await this.getInvoiceRow(ctx, id);
    if (inv.status !== 'DRAFT') throw new BadRequestException('Only draft invoices can be issued');
    const issued = await this.prisma.$transaction(async (tx) => {
      const u = await tx.invoice.update({ where: { id }, data: { status: 'ISSUED', issuedAt: new Date(), issueDate: new Date() } });
      const rep = r2(D(inv.total).mul(inv.fxRate));
      await this.ledger.post(tx, {
        agencyId: ctx.agencyId, date: new Date(), description: `Invoice ${inv.number}`, sourceType: 'INVOICE', sourceId: id, createdById: ctx.userId,
        lines: [
          { account: ACCOUNTS.AR, debit: rep.toFixed(2), currency: inv.currency, originalAmount: inv.total.toString(), fxRate: inv.fxRate.toString(), customerId: inv.customerId, bookingId: inv.bookingId },
          { account: ACCOUNTS.REVENUE, credit: rep.toFixed(2), currency: inv.currency, originalAmount: inv.total.toString(), fxRate: inv.fxRate.toString(), customerId: inv.customerId, bookingId: inv.bookingId },
        ],
      });
      await this.audit.log(ctx, { action: 'invoice.issued', entityType: 'Invoice', entityId: id, summary: `Issued invoice ${inv.number}` }, tx);
      if (inv.bookingId) await tx.bookingEvent.create({ data: { agencyId: ctx.agencyId, bookingId: inv.bookingId, type: 'INVOICE', message: `Invoice ${inv.number} issued (${inv.currency} ${D(inv.total).toFixed(2)})`, actorId: ctx.userId } });
      return u;
    });
    // Apply any unallocated deposits the customer already paid against this booking.
    await this.autoApplyDeposits(ctx, issued.id);
    await safeEvaluate(this.engine, ctx.agencyId, inv.bookingId);
    await this.notifier.trigger(ctx.agencyId, 'invoice.issued', { customerId: inv.customerId, bookingId: inv.bookingId, invoiceId: id, actorId: ctx.userId });
    return this.prisma.invoice.findUniqueOrThrow({ where: { id } });
  }

  async voidInvoice(ctx: Ctx, id: string, reason: string) {
    const inv = await this.getInvoiceRow(ctx, id);
    if (inv.status === 'VOID') throw new BadRequestException('Invoice is already void');
    const active = await this.prisma.paymentAllocation.count({ where: { invoiceId: id, reversedAt: null } });
    if (active) throw new BadRequestException('Unallocate the payments applied to this invoice before voiding it');
    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({ where: { id }, data: { status: 'VOID', voidedAt: new Date(), voidReason: reason, balance: 0 } });
      await this.ledger.reverseSource(tx, ctx.agencyId, 'INVOICE', id, reason, ctx.userId);
      await this.audit.log(ctx, { action: 'invoice.voided', entityType: 'Invoice', entityId: id, summary: `Voided invoice ${inv.number}: ${reason}` }, tx);
    });
    await safeEvaluate(this.engine, ctx.agencyId, inv.bookingId);
  }

  private async getInvoiceRow(ctx: Ctx, id: string) {
    const inv = await this.prisma.invoice.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!inv) throw new NotFoundException('Invoice not found');
    return inv;
  }

  /** Recalculate an invoice's paid/credited/balance from its allocations and credit notes. */
  async recalcInvoice(tx: Tx, invoiceId: string) {
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { allocations: { where: { reversedAt: null } }, creditNotes: true } });
    const paid = inv.allocations.reduce((a, x) => a.plus(D(x.amountApplied)), D(0));
    const credited = inv.creditNotes.reduce((a, x) => a.plus(D(x.amount)), D(0));
    const balance = D(inv.total).minus(paid).minus(credited);
    let status = inv.status;
    if (inv.status !== 'DRAFT' && inv.status !== 'VOID') status = balance.lte(0) ? 'PAID' : paid.gt(0) ? 'PARTIALLY_PAID' : 'ISSUED';
    await tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: paid.toFixed(2), amountCredited: credited.toFixed(2), balance: balance.toFixed(2), status } });
  }

  // ───────────────────────── Payments ─────────────────────────

  async paymentUnallocated(tx: Tx | PrismaService, paymentId: string) {
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { allocations: { where: { reversedAt: null } }, refunds: { where: { status: { not: 'REJECTED' } } } } });
    const allocated = p.allocations.reduce((a, x) => a.plus(D(x.amountFromPayment)), D(0));
    const refunded = p.refunds.reduce((a, x) => a.plus(D(x.amount)), D(0));
    return { payment: p, allocated, refunded, free: D(p.amount).minus(allocated).minus(refunded) };
  }

  async recordPayment(ctx: Ctx, input: {
    customerId: string; bookingId?: string | null; amount: number; currency: string; fxRate?: number | null; method: PaymentMethod;
    reference?: string | null; receivedAt: Date; receivingAccount?: string | null; notes?: string | null; idempotencyKey?: string | null;
    allocations?: { invoiceId: string; amount: number; rate?: number }[]; autoAllocate?: boolean; evidenceDocumentId?: string | null;
    confirmPossibleDuplicate?: boolean; provider?: string; providerRef?: string;
  }) {
    const customer = await this.prisma.customer.findFirst({ where: { id: input.customerId, agencyId: ctx.agencyId } });
    if (!customer) throw new NotFoundException('Customer not found');
    const currency = input.currency.toUpperCase();
    const rate = requireRate(currency, ctx.reportingCurrency, input.fxRate);
    if (input.bookingId) {
      const b = await this.prisma.booking.findFirst({ where: { id: input.bookingId, agencyId: ctx.agencyId, customerId: input.customerId } });
      if (!b) throw new BadRequestException('Booking not found for this customer');
    }
    // Idempotency: the same submission (double click, retry on a flaky connection) never records twice.
    if (input.idempotencyKey) {
      const existing = await this.prisma.payment.findUnique({ where: { agencyId_idempotencyKey: { agencyId: ctx.agencyId, idempotencyKey: input.idempotencyKey } } });
      if (existing) return { payment: existing, duplicate: true };
    }
    // Soft duplicate check for manual entries: same customer, amount and bank reference within 14 days.
    if (!input.confirmPossibleDuplicate && input.reference) {
      const similar = await this.prisma.payment.findFirst({
        where: { agencyId: ctx.agencyId, customerId: input.customerId, status: 'POSTED', reference: input.reference, amount: D(input.amount).toFixed(2), receivedAt: { gte: new Date(input.receivedAt.getTime() - 14 * 86_400_000) } },
      });
      if (similar) throw new ConflictException({ message: `A payment of ${currency} ${input.amount} with reference "${input.reference}" was already recorded (${similar.number}). Confirm if this is a separate payment.`, code: 'POSSIBLE_DUPLICATE', existingId: similar.id });
    }
    const prefix = await this.prefix(ctx.agencyId, 'receipt', 'RCT');
    const affected = new Set<string>();

    const payment = await this.prisma.$transaction(async (tx) => {
      const number = await this.numbers.format(ctx.agencyId, 'receipt', prefix, tx);
      const reporting = r2(D(input.amount).mul(rate));
      const p = await tx.payment.create({
        data: {
          agencyId: ctx.agencyId, number, customerId: input.customerId, bookingId: input.bookingId ?? null, amount: D(input.amount).toFixed(2),
          currency, fxRate: rate.toFixed(8), reportingAmount: reporting.toFixed(2), method: input.method, reference: input.reference ?? null,
          receivedAt: input.receivedAt, receivingAccount: input.receivingAccount ?? null, notes: input.notes ?? null,
          idempotencyKey: input.idempotencyKey ?? null, evidenceDocumentId: input.evidenceDocumentId ?? null, recordedById: ctx.userId,
          provider: input.provider ?? null, providerRef: input.providerRef ?? null,
        },
      });
      await this.ledger.post(tx, {
        agencyId: ctx.agencyId, date: input.receivedAt, description: `Payment ${number} received (${input.method})`, sourceType: 'PAYMENT', sourceId: p.id, createdById: ctx.userId,
        lines: [
          { account: ACCOUNTS.CASH, debit: reporting.toFixed(2), currency, originalAmount: input.amount, fxRate: rate, customerId: input.customerId, bookingId: input.bookingId },
          { account: ACCOUNTS.DEPOSITS, credit: reporting.toFixed(2), currency, originalAmount: input.amount, fxRate: rate, customerId: input.customerId, bookingId: input.bookingId },
        ],
      });

      let allocs = input.allocations ?? [];
      if (!allocs.length && input.autoAllocate !== false) allocs = await this.suggestAllocations(tx, ctx.agencyId, p.id, input.customerId, input.bookingId);
      for (const a of allocs) {
        const inv = await this.applyAllocation(tx, ctx, p.id, a.invoiceId, a.amount, a.rate);
        if (inv.bookingId) affected.add(inv.bookingId);
      }
      await this.audit.log(ctx, { action: 'payment.recorded', entityType: 'Payment', entityId: p.id, summary: `Recorded payment ${number}: ${currency} ${D(input.amount).toFixed(2)} via ${input.method}${input.reference ? ` (ref ${input.reference})` : ''}` }, tx);
      if (input.bookingId) {
        affected.add(input.bookingId);
        await tx.bookingEvent.create({ data: { agencyId: ctx.agencyId, bookingId: input.bookingId, type: 'PAYMENT', message: `Payment ${number} received: ${currency} ${D(input.amount).toFixed(2)} (${input.method.replace('_', ' ').toLowerCase()})`, actorId: ctx.userId } });
      }
      return p;
    });

    for (const b of affected) await safeEvaluate(this.engine, ctx.agencyId, b);
    await this.notifier.trigger(ctx.agencyId, 'payment.received', { customerId: input.customerId, bookingId: input.bookingId ?? [...affected][0] ?? null, paymentId: payment.id, actorId: ctx.userId });
    return { payment, duplicate: false };
  }

  /** Oldest-first allocation across the customer's open invoices (booking's invoices first). */
  private async suggestAllocations(tx: Tx, agencyId: string, paymentId: string, customerId: string, bookingId?: string | null) {
    const { payment, free } = await this.paymentUnallocated(tx, paymentId);
    let remaining = free;
    const invoices = await tx.invoice.findMany({
      where: { agencyId, customerId, status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, currency: payment.currency, ...(bookingId ? { bookingId } : {}) },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    });
    const out: { invoiceId: string; amount: number }[] = [];
    for (const inv of invoices) {
      if (remaining.lte(0)) break;
      const take = Decimal.min(remaining, D(inv.balance));
      if (take.lte(0)) continue;
      out.push({ invoiceId: inv.id, amount: Number(take) });
      remaining = remaining.minus(take);
    }
    return out;
  }

  private async applyAllocation(tx: Tx, ctx: Ctx, paymentId: string, invoiceId: string, amountApplied: number, rateOverride?: number) {
    const { payment, free } = await this.paymentUnallocated(tx, paymentId);
    if (payment.status !== 'POSTED') throw new BadRequestException('Cannot allocate a reversed payment');
    const inv = await tx.invoice.findFirst({ where: { id: invoiceId, agencyId: ctx.agencyId } });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (inv.customerId !== payment.customerId) throw new BadRequestException(`Invoice ${inv.number} belongs to a different customer`);
    if (inv.status === 'DRAFT' || inv.status === 'VOID') throw new BadRequestException(`Invoice ${inv.number} is ${inv.status.toLowerCase()}`);
    const applied = r2(amountApplied);
    if (applied.lte(0)) throw new BadRequestException('Allocation amount must be positive');
    if (applied.gt(D(inv.balance).plus(0.001))) throw new BadRequestException(`Allocation exceeds the balance of invoice ${inv.number} (${inv.currency} ${D(inv.balance).toFixed(2)})`);
    // Cross-currency: rate converts invoice currency -> payment currency.
    const rate = inv.currency === payment.currency ? D(1) : rateOverride ? D(rateOverride) : D(inv.fxRate).div(D(payment.fxRate));
    const fromPayment = r2(applied.mul(rate));
    if (fromPayment.gt(free.plus(0.001))) throw new BadRequestException(`Allocation exceeds the unallocated amount of payment ${payment.number} (${payment.currency} ${free.toFixed(2)})`);

    const alloc = await tx.paymentAllocation.create({
      data: { agencyId: ctx.agencyId, paymentId, invoiceId, amountApplied: applied.toFixed(2), amountFromPayment: fromPayment.toFixed(2), rate: rate.toFixed(8), createdById: ctx.userId },
    });
    const depositValue = r2(fromPayment.mul(payment.fxRate));
    const arValue = r2(applied.mul(inv.fxRate));
    const fx = depositValue.minus(arValue);
    await this.ledger.post(tx, {
      agencyId: ctx.agencyId, date: new Date(), description: `Payment ${payment.number} applied to ${inv.number}`, sourceType: 'ALLOCATION', sourceId: alloc.id, createdById: ctx.userId,
      lines: [
        { account: ACCOUNTS.DEPOSITS, debit: depositValue.toFixed(2), currency: payment.currency, originalAmount: fromPayment.toFixed(2), fxRate: payment.fxRate.toString(), customerId: inv.customerId, bookingId: inv.bookingId },
        { account: ACCOUNTS.AR, credit: arValue.toFixed(2), currency: inv.currency, originalAmount: applied.toFixed(2), fxRate: inv.fxRate.toString(), customerId: inv.customerId, bookingId: inv.bookingId },
        ...(fx.isZero() ? [] : [{ account: ACCOUNTS.FX, ...(fx.gt(0) ? { credit: fx.toFixed(2) } : { debit: fx.abs().toFixed(2) }), currency: inv.currency, originalAmount: 0, fxRate: 1, bookingId: inv.bookingId }]),
      ],
    });
    await this.recalcInvoice(tx, invoiceId);
    return inv;
  }

  async allocate(ctx: Ctx, paymentId: string, allocations: { invoiceId: string; amount: number; rate?: number }[]) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, agencyId: ctx.agencyId } });
    if (!p) throw new NotFoundException('Payment not found');
    const affected = new Set<string>();
    await this.prisma.$transaction(async (tx) => {
      for (const a of allocations) {
        const inv = await this.applyAllocation(tx, ctx, paymentId, a.invoiceId, a.amount, a.rate);
        if (inv.bookingId) affected.add(inv.bookingId);
      }
      await this.audit.log(ctx, { action: 'payment.allocated', entityType: 'Payment', entityId: paymentId, summary: `Allocated payment ${p.number} to ${allocations.length} invoice(s)`, changes: { allocations } }, tx);
    });
    for (const b of affected) await safeEvaluate(this.engine, ctx.agencyId, b);
    return this.getPayment(ctx, paymentId);
  }

  async unallocate(ctx: Ctx, allocationId: string) {
    const a = await this.prisma.paymentAllocation.findFirst({ where: { id: allocationId, agencyId: ctx.agencyId, reversedAt: null }, include: { invoice: true, payment: true } });
    if (!a) throw new NotFoundException('Allocation not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.paymentAllocation.update({ where: { id: a.id }, data: { reversedAt: new Date(), reversedById: ctx.userId } });
      await this.ledger.reverseSource(tx, ctx.agencyId, 'ALLOCATION', a.id, 'Allocation removed', ctx.userId);
      await this.recalcInvoice(tx, a.invoiceId);
      await this.audit.log(ctx, { action: 'payment.unallocated', entityType: 'Payment', entityId: a.paymentId, summary: `Removed allocation of ${a.payment.number} from ${a.invoice.number}` }, tx);
    });
    await safeEvaluate(this.engine, ctx.agencyId, a.invoice.bookingId);
  }

  /** Reverse a posted payment. History is preserved; reversing entries are posted. */
  async reversePayment(ctx: Ctx, paymentId: string, reason: string) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, agencyId: ctx.agencyId }, include: { allocations: { where: { reversedAt: null }, include: { invoice: true } }, refunds: { where: { status: { in: ['APPROVED', 'PAID'] } } } } });
    if (!p) throw new NotFoundException('Payment not found');
    if (p.status === 'REVERSED') throw new BadRequestException('Payment already reversed');
    if (p.refunds.length) throw new BadRequestException('This payment has approved or paid refunds and cannot be reversed');
    const affected = new Set<string>(p.bookingId ? [p.bookingId] : []);
    await this.prisma.$transaction(async (tx) => {
      for (const a of p.allocations) {
        await tx.paymentAllocation.update({ where: { id: a.id }, data: { reversedAt: new Date(), reversedById: ctx.userId } });
        await this.ledger.reverseSource(tx, ctx.agencyId, 'ALLOCATION', a.id, reason, ctx.userId);
        await this.recalcInvoice(tx, a.invoiceId);
        if (a.invoice.bookingId) affected.add(a.invoice.bookingId);
      }
      await tx.payment.update({ where: { id: paymentId }, data: { status: 'REVERSED', reversedAt: new Date(), reversedById: ctx.userId, reversalReason: reason } });
      await this.ledger.reverseSource(tx, ctx.agencyId, 'PAYMENT', paymentId, reason, ctx.userId);
      await this.audit.log(ctx, { action: 'payment.reversed', entityType: 'Payment', entityId: paymentId, summary: `Reversed payment ${p.number}: ${reason}` }, tx);
    });
    for (const b of affected) await safeEvaluate(this.engine, ctx.agencyId, b);
  }

  async getPayment(ctx: Ctx, id: string) {
    const p = await this.prisma.payment.findFirst({
      where: { id, agencyId: ctx.agencyId },
      include: { customer: { select: { id: true, firstName: true, lastName: true, companyName: true } }, allocations: { include: { invoice: { select: { id: true, number: true, currency: true, bookingId: true } } }, orderBy: { createdAt: 'asc' } }, refunds: true },
    });
    if (!p) throw new NotFoundException('Payment not found');
    const { free, allocated } = await this.paymentUnallocated(this.prisma, id);
    return { ...p, allocated: allocated.toFixed(2), unallocated: free.toFixed(2) };
  }

  private async autoApplyDeposits(ctx: Ctx, invoiceId: string) {
    const inv = await this.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    if (!inv.bookingId) return;
    const deposits = await this.prisma.payment.findMany({ where: { agencyId: ctx.agencyId, bookingId: inv.bookingId, customerId: inv.customerId, status: 'POSTED', currency: inv.currency }, orderBy: { receivedAt: 'asc' } });
    for (const d of deposits) {
      const fresh = await this.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
      if (D(fresh.balance).lte(0)) break;
      const { free } = await this.paymentUnallocated(this.prisma, d.id);
      const take = Decimal.min(free, D(fresh.balance));
      if (take.lte(0)) continue;
      await this.prisma.$transaction((tx) => this.applyAllocation(tx, ctx, d.id, invoiceId, Number(take)));
    }
  }

  // ───────────────────────── Credit notes ─────────────────────────

  async creditNote(ctx: Ctx, invoiceId: string, amount: number, reason: string) {
    const inv = await this.getInvoiceRow(ctx, invoiceId);
    if (inv.status === 'DRAFT' || inv.status === 'VOID') throw new BadRequestException('Credit notes apply to issued invoices only');
    const max = D(inv.total).minus(inv.amountCredited);
    if (D(amount).gt(max)) throw new BadRequestException(`Credit cannot exceed ${inv.currency} ${max.toFixed(2)}`);
    const prefix = await this.prefix(ctx.agencyId, 'creditNote', 'CN');
    const cn = await this.prisma.$transaction(async (tx) => {
      const number = await this.numbers.format(ctx.agencyId, 'creditNote', prefix, tx);
      const c = await tx.creditNote.create({ data: { agencyId: ctx.agencyId, number, invoiceId, customerId: inv.customerId, amount: D(amount).toFixed(2), currency: inv.currency, reason, createdById: ctx.userId } });
      const rep = r2(D(amount).mul(inv.fxRate));
      await this.ledger.post(tx, {
        agencyId: ctx.agencyId, date: new Date(), description: `Credit note ${number} on ${inv.number}`, sourceType: 'CREDIT_NOTE', sourceId: c.id, createdById: ctx.userId,
        lines: [
          { account: ACCOUNTS.REVENUE, debit: rep.toFixed(2), currency: inv.currency, originalAmount: amount, fxRate: inv.fxRate.toString(), customerId: inv.customerId, bookingId: inv.bookingId },
          { account: ACCOUNTS.AR, credit: rep.toFixed(2), currency: inv.currency, originalAmount: amount, fxRate: inv.fxRate.toString(), customerId: inv.customerId, bookingId: inv.bookingId },
        ],
      });
      await this.recalcInvoice(tx, invoiceId);
      await this.audit.log(ctx, { action: 'finance.adjustment', entityType: 'Invoice', entityId: invoiceId, summary: `Credit note ${number} for ${inv.currency} ${D(amount).toFixed(2)} on ${inv.number}: ${reason}` }, tx);
      return c;
    });
    await safeEvaluate(this.engine, ctx.agencyId, inv.bookingId);
    return cn;
  }

  // ───────────────────────── Refunds ─────────────────────────

  async requestRefund(ctx: Ctx, input: { paymentId: string; amount: number; reason: string; bookingId?: string | null }) {
    const { payment, refunded } = await this.paymentUnallocated(this.prisma, input.paymentId);
    if (payment.agencyId !== ctx.agencyId) throw new NotFoundException('Payment not found');
    if (payment.status !== 'POSTED') throw new BadRequestException('Cannot refund a reversed payment');
    const max = D(payment.amount).minus(refunded);
    if (D(input.amount).gt(max)) throw new BadRequestException(`Refund cannot exceed ${payment.currency} ${max.toFixed(2)} remaining on payment ${payment.number}`);
    const bookingId = input.bookingId ?? payment.bookingId ?? (await this.prisma.paymentAllocation.findFirst({ where: { paymentId: payment.id, reversedAt: null }, include: { invoice: true } }))?.invoice.bookingId ?? null;
    const prefix = await this.prefix(ctx.agencyId, 'refund', 'RFD');
    const refund = await this.prisma.$transaction(async (tx) => {
      const number = await this.numbers.format(ctx.agencyId, 'refund', prefix, tx);
      const r = await tx.refund.create({
        data: { agencyId: ctx.agencyId, number, customerId: payment.customerId, paymentId: payment.id, bookingId, amount: D(input.amount).toFixed(2), currency: payment.currency, fxRate: payment.fxRate, reason: input.reason, requestedById: ctx.userId },
      });
      await this.audit.log(ctx, { action: 'refund.requested', entityType: 'Refund', entityId: r.id, summary: `Refund ${number} requested: ${payment.currency} ${D(input.amount).toFixed(2)} against ${payment.number}` }, tx);
      if (bookingId) await tx.bookingEvent.create({ data: { agencyId: ctx.agencyId, bookingId, type: 'REFUND', message: `Refund ${number} requested (${payment.currency} ${D(input.amount).toFixed(2)}): ${input.reason}`, actorId: ctx.userId } });
      return r;
    });
    await safeEvaluate(this.engine, ctx.agencyId, bookingId);
    return refund;
  }

  async decideRefund(ctx: Ctx, id: string, approve: boolean, note?: string) {
    const r = await this.prisma.refund.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!r) throw new NotFoundException('Refund not found');
    if (r.status !== 'PENDING') throw new BadRequestException('Refund has already been decided');
    await this.prisma.$transaction(async (tx) => {
      await tx.refund.update({ where: { id }, data: approve ? { status: 'APPROVED', approvedById: ctx.userId, approvedAt: new Date() } : { status: 'REJECTED', rejectedReason: note ?? null, approvedById: ctx.userId } });
      await this.audit.log(ctx, { action: approve ? 'refund.approved' : 'refund.rejected', entityType: 'Refund', entityId: id, summary: `${approve ? 'Approved' : 'Rejected'} refund ${r.number}${note ? `: ${note}` : ''}` }, tx);
    });
    await safeEvaluate(this.engine, ctx.agencyId, r.bookingId);
  }

  async payRefund(ctx: Ctx, id: string, input: { method: PaymentMethod; reference?: string | null; paidAt?: Date }) {
    const r = await this.prisma.refund.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!r) throw new NotFoundException('Refund not found');
    if (r.status !== 'APPROVED') throw new BadRequestException('Only approved refunds can be paid');
    const { free } = await this.paymentUnallocated(this.prisma, r.paymentId);
    // If the refunded money was never applied to an invoice it comes out of deposits; otherwise it is a sales refund.
    // `free` already subtracts this refund, so free >= 0 means it was covered by unallocated money.
    const fromDeposits = free.gte(0);
    await this.prisma.$transaction(async (tx) => {
      await tx.refund.update({ where: { id }, data: { status: 'PAID', paidAt: input.paidAt ?? new Date(), method: input.method, reference: input.reference ?? null } });
      const rep = r2(D(r.amount).mul(r.fxRate));
      await this.ledger.post(tx, {
        agencyId: ctx.agencyId, date: input.paidAt ?? new Date(), description: `Refund ${r.number} paid`, sourceType: 'REFUND', sourceId: id, createdById: ctx.userId,
        lines: [
          { account: fromDeposits ? ACCOUNTS.DEPOSITS : ACCOUNTS.REFUNDS, debit: rep.toFixed(2), currency: r.currency, originalAmount: r.amount.toString(), fxRate: r.fxRate.toString(), customerId: r.customerId, bookingId: r.bookingId },
          { account: ACCOUNTS.CASH, credit: rep.toFixed(2), currency: r.currency, originalAmount: r.amount.toString(), fxRate: r.fxRate.toString(), customerId: r.customerId, bookingId: r.bookingId },
        ],
      });
      await this.audit.log(ctx, { action: 'refund.paid', entityType: 'Refund', entityId: id, summary: `Refund ${r.number} paid via ${input.method}` }, tx);
      if (r.bookingId) await tx.bookingEvent.create({ data: { agencyId: ctx.agencyId, bookingId: r.bookingId, type: 'REFUND', message: `Refund ${r.number} paid (${r.currency} ${D(r.amount).toFixed(2)})`, actorId: ctx.userId } });
    });
    await safeEvaluate(this.engine, ctx.agencyId, r.bookingId);
    await this.notifier.trigger(ctx.agencyId, 'refund.processed', { customerId: r.customerId, bookingId: r.bookingId, refundId: id, actorId: ctx.userId });
  }
}
