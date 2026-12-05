import { Body, Controller, Delete, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Ctx, CurrentCtx, RequirePermissions } from '../../common/context';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { paged, V, zCurrency, zDate, zId, zMoney, zOptDate, zOptId, zOptStr, zPositiveMoney, zRate, zStr } from '../../common/zod';
import { LedgerService } from './ledger.service';
import { PayablesService } from './payables.service';
import { ReceivablesService } from './receivables.service';

const zMethod = z.enum(['BANK_TRANSFER', 'CASH', 'POS', 'CARD_ONLINE', 'CHEQUE', 'OTHER']);
const zLine = z.object({ description: zStr, quantity: z.coerce.number().positive().default(1), unitPrice: zMoney, taxRate: z.coerce.number().min(0).max(100).optional() });
const invoiceSchema = z.object({
  customerId: zId, bookingId: zOptId, currency: zCurrency.optional(), fxRate: zRate.nullish(), dueDate: zOptDate,
  lines: z.array(zLine).min(1), discount: zMoney.optional(), notes: zOptStr, terms: zOptStr, issue: z.boolean().optional(),
});
const paymentSchema = z.object({
  customerId: zId, bookingId: zOptId, amount: zPositiveMoney, currency: zCurrency, fxRate: zRate.nullish(), method: zMethod,
  reference: zOptStr, receivedAt: zDate, receivingAccount: zOptStr, notes: zOptStr, idempotencyKey: z.string().max(100).nullish(),
  allocations: z.array(z.object({ invoiceId: zId, amount: zPositiveMoney, rate: zRate.optional() })).optional(),
  autoAllocate: z.boolean().optional(), evidenceDocumentId: zOptId, confirmPossibleDuplicate: z.boolean().optional(),
});
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) });

@Controller('invoices')
export class InvoicesController {
  constructor(private prisma: PrismaService, private svc: ReceivablesService) {}

  @Get()
  @RequirePermissions('finance.view')
  async list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    const page = Number(q.page ?? 1), pageSize = Math.min(Number(q.pageSize ?? 25), 200);
    const where: Prisma.InvoiceWhereInput = {
      agencyId: ctx.agencyId, customerId: q.customerId, bookingId: q.bookingId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.overdue === 'true' ? { dueDate: { lt: new Date() }, balance: { gt: 0 }, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } } : {}),
      ...(q.open === 'true' ? { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } } : {}),
      ...(q.q ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { customer: { OR: [{ firstName: { contains: q.q, mode: 'insensitive' } }, { lastName: { contains: q.q, mode: 'insensitive' } }, { companyName: { contains: q.q, mode: 'insensitive' } }] } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.invoice.findMany({ where, include: { customer: { select: { id: true, firstName: true, lastName: true, companyName: true, type: true } }, booking: { select: { id: true, reference: true, title: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.invoice.count({ where }),
    ]);
    return paged(items, total, page, pageSize);
  }

  @Get(':id')
  @RequirePermissions('finance.view')
  async get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    const inv = await this.prisma.invoice.findFirst({
      where: { id, agencyId: ctx.agencyId },
      include: {
        lines: { orderBy: { sortOrder: 'asc' } }, customer: true, booking: { select: { id: true, reference: true, title: true } },
        allocations: { include: { payment: { select: { id: true, number: true, method: true, receivedAt: true, currency: true, reference: true, status: true } } }, orderBy: { createdAt: 'asc' } },
        creditNotes: true,
      },
    });
    if (!inv) throw new NotFoundException('Invoice not found');
    return inv;
  }

  @Post()
  @RequirePermissions('finance.manage')
  create(@CurrentCtx() ctx: Ctx, @Body(V(invoiceSchema)) b: z.infer<typeof invoiceSchema>) {
    return this.svc.createInvoice(ctx, b);
  }

  @Post('from-booking/:bookingId')
  @RequirePermissions('finance.manage')
  fromBooking(@CurrentCtx() ctx: Ctx, @Param('bookingId') bookingId: string, @Body(V(z.object({ percentage: z.coerce.number().min(1).max(100).optional(), dueDate: zOptDate, issue: z.boolean().optional() }))) b: any) {
    return this.svc.invoiceBooking(ctx, bookingId, b);
  }

  @Patch(':id')
  @RequirePermissions('finance.manage')
  update(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ dueDate: zOptDate, notes: zOptStr, terms: zOptStr, lines: z.array(zLine).min(1).optional(), discount: zMoney.optional() }))) b: any) {
    return this.svc.updateDraftInvoice(ctx, id, b);
  }

  @Post(':id/issue')
  @RequirePermissions('finance.manage')
  issue(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.issueInvoice(ctx, id);
  }

  @Post(':id/void')
  @RequirePermissions('finance.approve')
  void(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(reasonSchema)) b: { reason: string }) {
    return this.svc.voidInvoice(ctx, id, b.reason);
  }

  @Post(':id/credit-notes')
  @RequirePermissions('finance.approve')
  credit(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ amount: zPositiveMoney, reason: z.string().min(3) }))) b: any) {
    return this.svc.creditNote(ctx, id, b.amount, b.reason);
  }
}

@Controller('payments')
export class PaymentsController {
  constructor(private prisma: PrismaService, private svc: ReceivablesService) {}

  @Get()
  @RequirePermissions('finance.view')
  async list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    const page = Number(q.page ?? 1), pageSize = Math.min(Number(q.pageSize ?? 25), 200);
    const where: Prisma.PaymentWhereInput = {
      agencyId: ctx.agencyId, customerId: q.customerId, method: q.method || undefined, status: q.status || undefined,
      ...(q.bookingId ? { OR: [{ bookingId: q.bookingId }, { allocations: { some: { invoice: { bookingId: q.bookingId } } } }] } : {}),
      ...(q.from || q.to ? { receivedAt: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } } : {}),
      ...(q.q ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { reference: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.payment.findMany({ where, include: { customer: { select: { id: true, firstName: true, lastName: true, companyName: true, type: true } }, allocations: { where: { reversedAt: null }, select: { amountFromPayment: true, invoice: { select: { number: true } } } } }, orderBy: { receivedAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.payment.count({ where }),
    ]);
    return paged(items.map((p) => ({ ...p, unallocated: D(p.amount).minus(p.allocations.reduce((a, x) => a.plus(D(x.amountFromPayment)), D(0))).toFixed(2) })), total, page, pageSize);
  }

  @Get(':id')
  @RequirePermissions('finance.view')
  get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.getPayment(ctx, id);
  }

  @Post()
  @RequirePermissions('finance.manage')
  record(@CurrentCtx() ctx: Ctx, @Body(V(paymentSchema)) b: z.infer<typeof paymentSchema>) {
    return this.svc.recordPayment(ctx, b);
  }

  @Post(':id/allocate')
  @RequirePermissions('finance.manage')
  allocate(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ allocations: z.array(z.object({ invoiceId: zId, amount: zPositiveMoney, rate: zRate.optional() })).min(1) }))) b: any) {
    return this.svc.allocate(ctx, id, b.allocations);
  }

  @Delete('allocations/:allocationId')
  @RequirePermissions('finance.manage')
  unallocate(@CurrentCtx() ctx: Ctx, @Param('allocationId') allocationId: string) {
    return this.svc.unallocate(ctx, allocationId);
  }

  @Post(':id/reverse')
  @RequirePermissions('finance.approve')
  reverse(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(reasonSchema)) b: { reason: string }) {
    return this.svc.reversePayment(ctx, id, b.reason);
  }
}

@Controller('refunds')
export class RefundsController {
  constructor(private prisma: PrismaService, private svc: ReceivablesService) {}

  @Get()
  @RequirePermissions('finance.view')
  list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    return this.prisma.refund.findMany({
      where: { agencyId: ctx.agencyId, status: q.status || undefined, bookingId: q.bookingId, customerId: q.customerId },
      include: { payment: { select: { id: true, number: true, method: true } }, booking: { select: { id: true, reference: true } } },
      orderBy: { createdAt: 'desc' }, take: 300,
    });
  }

  @Post()
  @RequirePermissions('finance.manage')
  request(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ paymentId: zId, amount: zPositiveMoney, reason: z.string().min(3), bookingId: zOptId }))) b: any) {
    return this.svc.requestRefund(ctx, b);
  }

  @Post(':id/approve')
  @RequirePermissions('finance.approve')
  approve(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body() b: { note?: string }) {
    return this.svc.decideRefund(ctx, id, true, b?.note);
  }

  @Post(':id/reject')
  @RequirePermissions('finance.approve')
  reject(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ note: z.string().min(3) }))) b: any) {
    return this.svc.decideRefund(ctx, id, false, b.note);
  }

  @Post(':id/pay')
  @RequirePermissions('finance.manage')
  pay(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ method: zMethod, reference: zOptStr, paidAt: zOptDate }))) b: any) {
    return this.svc.payRefund(ctx, id, { ...b, paidAt: b.paidAt ?? undefined });
  }
}

const supplierSchema = z.object({
  name: zStr, type: z.enum(['AIRLINE', 'CONSOLIDATOR', 'HOTEL', 'TOUR_OPERATOR', 'VISA_SERVICE', 'TRANSPORT', 'INSURANCE', 'OTHER']).optional(),
  contactName: zOptStr, email: z.string().email().nullish().or(z.literal('')).transform((v) => v || null), phone: zOptStr, address: zOptStr,
  bankDetails: zOptStr, currency: zCurrency.nullish(), paymentTermsDays: z.coerce.number().int().min(0).max(365).nullish(), notes: zOptStr, isActive: z.boolean().optional(),
});
const billSchema = z.object({
  supplierId: zId, bookingId: zOptId, description: zStr, currency: zCurrency, amount: zPositiveMoney, fxRate: zRate.nullish(),
  costStatus: z.enum(['ESTIMATED', 'CONFIRMED']).optional(), supplierInvoiceNo: zOptStr, billReceivedAt: zOptDate, dueDate: zOptDate, notes: zOptStr, documentId: zOptId,
});

@Controller('suppliers')
export class SuppliersController {
  constructor(private svc: PayablesService) {}

  @Get()
  @RequirePermissions('finance.view')
  list(@CurrentCtx() ctx: Ctx, @Query('q') q?: string) {
    return this.svc.listSuppliers(ctx, q);
  }
  @Get(':id')
  @RequirePermissions('finance.view')
  get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.getSupplier(ctx, id);
  }
  @Post()
  @RequirePermissions('suppliers.manage')
  create(@CurrentCtx() ctx: Ctx, @Body(V(supplierSchema)) b: any) {
    return this.svc.createSupplier(ctx, b);
  }
  @Patch(':id')
  @RequirePermissions('suppliers.manage')
  update(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(supplierSchema.partial())) b: any) {
    return this.svc.updateSupplier(ctx, id, b);
  }
}

@Controller('supplier-bills')
export class SupplierBillsController {
  constructor(private svc: PayablesService) {}

  @Get()
  @RequirePermissions('finance.view')
  list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    return this.svc.listBills(ctx, { supplierId: q.supplierId, bookingId: q.bookingId, open: q.open === 'true' });
  }
  @Post()
  @RequirePermissions('finance.manage')
  create(@CurrentCtx() ctx: Ctx, @Body(V(billSchema)) b: any) {
    return this.svc.createBill(ctx, b);
  }
  @Post(':id/confirm')
  @RequirePermissions('finance.manage')
  confirm(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ amount: zPositiveMoney.optional(), fxRate: zRate.nullish(), reason: z.string().optional(), dueDate: zOptDate, supplierInvoiceNo: zOptStr, billReceivedAt: zOptDate }))) b: any) {
    return this.svc.confirmOrAdjustBill(ctx, id, b);
  }
  @Post(':id/void')
  @RequirePermissions('finance.approve')
  void(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(reasonSchema)) b: { reason: string }) {
    return this.svc.voidBill(ctx, id, b.reason);
  }
  @Post(':id/payments')
  @RequirePermissions('finance.manage')
  pay(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ amount: zPositiveMoney, fxRate: zRate.nullish(), method: zMethod, reference: zOptStr, paidAt: zDate, notes: zOptStr, idempotencyKey: z.string().max(100).nullish() }))) b: any) {
    return this.svc.paySupplier(ctx, { ...b, supplierBillId: id });
  }
  @Post('payments/:paymentId/reverse')
  @RequirePermissions('finance.approve')
  reversePayment(@CurrentCtx() ctx: Ctx, @Param('paymentId') paymentId: string, @Body(V(reasonSchema)) b: { reason: string }) {
    return this.svc.reverseSupplierPayment(ctx, paymentId, b.reason);
  }
}

@Controller('expenses')
export class ExpensesController {
  constructor(private svc: PayablesService) {}

  @Get()
  @RequirePermissions('finance.view')
  list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    return this.svc.listExpenses(ctx, { from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined, category: q.category || undefined, bookingId: q.bookingId });
  }
  @Post()
  @RequirePermissions('finance.manage')
  create(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ bookingId: zOptId, supplierId: zOptId, category: zStr, description: zStr, currency: zCurrency, amount: zPositiveMoney, fxRate: zRate.nullish(), expenseDate: zDate, method: zMethod.nullish(), reference: zOptStr, receiptDocumentId: zOptId }))) b: any) {
    return this.svc.recordExpense(ctx, b);
  }
  @Post(':id/reverse')
  @RequirePermissions('finance.approve')
  reverse(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(reasonSchema)) b: { reason: string }) {
    return this.svc.reverseExpense(ctx, id, b.reason);
  }
}

@Controller('finance')
export class FinanceOverviewController {
  constructor(private prisma: PrismaService) {}

  /** Finance dashboard: receivables, payables, collections and the journal trial balance. */
  @Get('overview')
  @RequirePermissions('finance.view')
  async overview(@CurrentCtx() ctx: Ctx) {
    const a = ctx.agencyId;
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const [recv, overdue, payable, collectedMonth, expensesMonth, pendingRefunds, aging] = await Promise.all([
      this.prisma.$queryRaw<{ v: any }[]>`SELECT COALESCE(SUM(balance * "fxRate"),0) v FROM "Invoice" WHERE "agencyId"=${a} AND status IN ('ISSUED','PARTIALLY_PAID')`,
      this.prisma.$queryRaw<{ v: any }[]>`SELECT COALESCE(SUM(balance * "fxRate"),0) v FROM "Invoice" WHERE "agencyId"=${a} AND status IN ('ISSUED','PARTIALLY_PAID') AND "dueDate" < now()`,
      this.prisma.$queryRaw<{ v: any }[]>`SELECT COALESCE(SUM((amount-"amountPaid") * "fxRate"),0) v FROM "SupplierBill" WHERE "agencyId"=${a} AND "costStatus"='CONFIRMED' AND "voidedAt" IS NULL`,
      this.prisma.$queryRaw<{ v: any }[]>`SELECT COALESCE(SUM("reportingAmount"),0) v FROM "Payment" WHERE "agencyId"=${a} AND status='POSTED' AND "receivedAt" >= ${monthStart}`,
      this.prisma.$queryRaw<{ v: any }[]>`SELECT COALESCE(SUM("reportingAmount"),0) v FROM "Expense" WHERE "agencyId"=${a} AND status='POSTED' AND "expenseDate" >= ${monthStart}`,
      this.prisma.refund.count({ where: { agencyId: a, status: { in: ['PENDING', 'APPROVED'] } } }),
      this.prisma.$queryRaw<{ bucket: string; v: any }[]>`
        SELECT CASE WHEN "dueDate" IS NULL OR "dueDate" >= now() THEN 'current'
                    WHEN "dueDate" >= now() - interval '30 days' THEN '1-30'
                    WHEN "dueDate" >= now() - interval '60 days' THEN '31-60'
                    WHEN "dueDate" >= now() - interval '90 days' THEN '61-90' ELSE '90+' END AS bucket,
               SUM(balance * "fxRate") v
        FROM "Invoice" WHERE "agencyId"=${a} AND status IN ('ISSUED','PARTIALLY_PAID') GROUP BY 1`,
    ]);
    const n = (r: { v: any }[]) => D(r[0]?.v).toFixed(2);
    return {
      currency: ctx.reportingCurrency,
      receivables: n(recv), overdueReceivables: n(overdue), supplierPayables: n(payable),
      collectedThisMonth: n(collectedMonth), expensesThisMonth: n(expensesMonth), pendingRefunds,
      aging: ['current', '1-30', '31-60', '61-90', '90+'].map((b) => ({ bucket: b, amount: D(aging.find((x) => x.bucket === b)?.v).toFixed(2) })),
    };
  }

  @Get('journal')
  @RequirePermissions('finance.approve')
  async journal(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    const take = Math.min(Number(q.take ?? 100), 500);
    const [entries, trial] = await Promise.all([
      this.prisma.journalEntry.findMany({ where: { agencyId: ctx.agencyId, sourceType: q.sourceType || undefined }, include: { lines: true }, orderBy: { entryNo: 'desc' }, take }),
      this.prisma.journalLine.groupBy({ by: ['account'], where: { agencyId: ctx.agencyId }, _sum: { debit: true, credit: true } }),
    ]);
    return {
      entries,
      trialBalance: trial.map((t) => ({ account: t.account, debit: D(t._sum.debit).toFixed(2), credit: D(t._sum.credit).toFixed(2), balance: D(t._sum.debit).minus(D(t._sum.credit)).toFixed(2) })),
    };
  }
}

@Module({
  controllers: [InvoicesController, PaymentsController, RefundsController, SuppliersController, SupplierBillsController, ExpensesController, FinanceOverviewController],
  providers: [LedgerService, ReceivablesService, PayablesService],
  exports: [ReceivablesService, PayablesService, LedgerService],
})
export class FinanceModule {}
