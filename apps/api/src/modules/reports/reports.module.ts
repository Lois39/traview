import { BadRequestException, Controller, ForbiddenException, Get, Module, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { can, Ctx, CurrentCtx, RequirePermissions } from '../../common/context';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';

interface Report { title: string; columns: { key: string; label: string; type?: 'money' | 'number' | 'date' | 'text' }[]; rows: Record<string, any>[]; totals?: Record<string, any>; note?: string }

const FINANCIAL = new Set(['revenue-by-period', 'collections', 'receivables', 'payables', 'expenses', 'profitability', 'revenue-by-employee', 'revenue-by-service', 'refunds']);

export const REPORTS = [
  { key: 'bookings-by-service', title: 'Bookings by service type', group: 'Operational' },
  { key: 'bookings-by-status', title: 'Bookings by status', group: 'Operational' },
  { key: 'upcoming-departures', title: 'Upcoming departures', group: 'Operational' },
  { key: 'visa-progress', title: 'Visa application progress', group: 'Operational' },
  { key: 'enquiry-conversion', title: 'Enquiry conversion by source', group: 'Operational' },
  { key: 'revenue-by-period', title: 'Revenue by month', group: 'Financial' },
  { key: 'revenue-by-service', title: 'Revenue & profit by service', group: 'Financial' },
  { key: 'collections', title: 'Payments collected', group: 'Financial' },
  { key: 'receivables', title: 'Outstanding customer balances', group: 'Financial' },
  { key: 'payables', title: 'Supplier payables', group: 'Financial' },
  { key: 'expenses', title: 'Expenses by category', group: 'Financial' },
  { key: 'profitability', title: 'Booking profitability', group: 'Financial' },
  { key: 'refunds', title: 'Refund history', group: 'Financial' },
  { key: 'revenue-by-employee', title: 'Revenue by employee', group: 'Financial' },
  { key: 'employee-activity', title: 'Employee activity & workload', group: 'Team' },
  { key: 'overdue-tasks', title: 'Overdue tasks', group: 'Team' },
];

@Controller('reports')
export class ReportsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('reports.view')
  list(@CurrentCtx() ctx: Ctx) {
    return REPORTS.filter((r) => !FINANCIAL.has(r.key) || can(ctx, 'reports.financial'));
  }

  @Get(':key')
  @RequirePermissions('reports.view')
  async get(@CurrentCtx() ctx: Ctx, @Param('key') key: string, @Query() q: any, @Res({ passthrough: true }) res: Response) {
    if (FINANCIAL.has(key) && !can(ctx, 'reports.financial')) throw new ForbiddenException('Financial reports require the reports.financial permission');
    const from = q.from ? new Date(q.from) : new Date(Date.now() - 365 * 86_400_000);
    const to = q.to ? new Date(new Date(q.to).getTime() + 86_399_999) : new Date();
    const report = await this.build(ctx, key, from, to, q);
    if (q.format === 'csv') {
      const esc = (v: any) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const csv = [report.columns.map((c) => esc(c.label)).join(','), ...report.rows.map((r) => report.columns.map((c) => esc(r[c.key] instanceof Date ? r[c.key].toISOString().slice(0, 10) : r[c.key])).join(','))].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${key}-${new Date().toISOString().slice(0, 10)}.csv"`);
      return '﻿' + csv;
    }
    return { ...report, currency: ctx.reportingCurrency, from, to };
  }

  private async build(ctx: Ctx, key: string, from: Date, to: Date, q: any): Promise<Report> {
    const a = ctx.agencyId;
    const n = (v: any) => D(v).toFixed(2);
    const users = async () => new Map((await this.prisma.membership.findMany({ where: { agencyId: a }, include: { user: true } })).map((m) => [m.userId, `${m.user.firstName} ${m.user.lastName}`]));
    switch (key) {
      case 'bookings-by-service': {
        const rows = await this.prisma.$queryRaw<any[]>`SELECT "serviceType" k, COUNT(*)::int total, COUNT(*) FILTER (WHERE "lifecycleStatus"='ACTIVE')::int active, COUNT(*) FILTER (WHERE "lifecycleStatus"='COMPLETED')::int completed, COUNT(*) FILTER (WHERE "lifecycleStatus"='CANCELLED')::int cancelled FROM "Booking" WHERE "agencyId"=${a} AND "createdAt" BETWEEN ${from} AND ${to} GROUP BY 1 ORDER BY 2 DESC`;
        return { title: 'Bookings by service type', columns: [{ key: 'k', label: 'Service' }, { key: 'total', label: 'Total', type: 'number' }, { key: 'active', label: 'Active', type: 'number' }, { key: 'completed', label: 'Completed', type: 'number' }, { key: 'cancelled', label: 'Cancelled', type: 'number' }], rows };
      }
      case 'bookings-by-status': {
        const rows = await this.prisma.$queryRaw<any[]>`SELECT "serviceType" service, "serviceStatus" status, "healthState" health, COUNT(*)::int count FROM "Booking" WHERE "agencyId"=${a} AND "lifecycleStatus" IN ('ACTIVE','DRAFT') GROUP BY 1,2,3 ORDER BY 1,2`;
        return { title: 'Active bookings by status', columns: [{ key: 'service', label: 'Service' }, { key: 'status', label: 'Stage' }, { key: 'health', label: 'Health' }, { key: 'count', label: 'Bookings', type: 'number' }], rows };
      }
      case 'upcoming-departures': {
        const days = Number(q.days ?? 30);
        const rows = await this.prisma.booking.findMany({ where: { agencyId: a, lifecycleStatus: 'ACTIVE', startDate: { gte: new Date(), lte: new Date(Date.now() + days * 86_400_000) } }, orderBy: { startDate: 'asc' }, include: { customer: true, flight: true } });
        return { title: `Departures in the next ${days} days`, columns: [{ key: 'date', label: 'Departure', type: 'date' }, { key: 'reference', label: 'Booking' }, { key: 'customer', label: 'Customer' }, { key: 'title', label: 'Service' }, { key: 'pnr', label: 'PNR' }, { key: 'payment', label: 'Payment' }, { key: 'health', label: 'Health' }], rows: rows.map((b) => ({ date: b.startDate, reference: b.reference, customer: `${b.customer.firstName} ${b.customer.lastName}`, title: b.title, pnr: b.flight?.pnr ?? '', payment: b.paymentStatus, health: b.healthState })) };
      }
      case 'visa-progress': {
        const rows = await this.prisma.$queryRaw<any[]>`SELECT v."destinationCountry" country, v."visaCategory" category, COUNT(*)::int total, COUNT(*) FILTER (WHERE v."submittedAt" IS NULL AND b."lifecycleStatus"='ACTIVE')::int preparing, COUNT(*) FILTER (WHERE v."submittedAt" IS NOT NULL AND v.decision='PENDING')::int awaiting, COUNT(*) FILTER (WHERE v.decision='APPROVED')::int approved, COUNT(*) FILTER (WHERE v.decision='REFUSED')::int refused FROM "VisaApplication" v JOIN "Booking" b ON b.id=v."bookingId" WHERE v."agencyId"=${a} AND b."createdAt" BETWEEN ${from} AND ${to} GROUP BY 1,2 ORDER BY 3 DESC`;
        return { title: 'Visa application progress', columns: [{ key: 'country', label: 'Destination' }, { key: 'category', label: 'Category' }, { key: 'total', label: 'Total', type: 'number' }, { key: 'preparing', label: 'Preparing', type: 'number' }, { key: 'awaiting', label: 'Awaiting decision', type: 'number' }, { key: 'approved', label: 'Approved', type: 'number' }, { key: 'refused', label: 'Refused', type: 'number' }], rows, note: 'Outcomes are recorded for operational tracking only; they do not predict future decisions.' };
      }
      case 'enquiry-conversion': {
        const rows = await this.prisma.$queryRaw<any[]>`SELECT source, COUNT(*)::int total, COUNT(*) FILTER (WHERE stage='CONVERTED')::int converted, COUNT(*) FILTER (WHERE stage='LOST')::int lost, COUNT(*) FILTER (WHERE stage NOT IN ('CONVERTED','LOST'))::int open FROM "Enquiry" WHERE "agencyId"=${a} AND "createdAt" BETWEEN ${from} AND ${to} GROUP BY 1 ORDER BY 2 DESC`;
        return { title: 'Enquiry conversion by source', columns: [{ key: 'source', label: 'Source' }, { key: 'total', label: 'Enquiries', type: 'number' }, { key: 'converted', label: 'Converted', type: 'number' }, { key: 'lost', label: 'Lost', type: 'number' }, { key: 'open', label: 'Open', type: 'number' }, { key: 'rate', label: 'Conversion %' }], rows: rows.map((r) => ({ ...r, rate: r.total ? ((r.converted / r.total) * 100).toFixed(1) : '0.0' })) };
      }
      case 'revenue-by-period': {
        const rows = await this.prisma.$queryRaw<any[]>`
          SELECT m.mon, COALESCE(i.invoiced,0) invoiced, COALESCE(p.collected,0) collected, COALESCE(e.expenses,0) expenses, COALESCE(c.costs,0) supplier_costs FROM
          (SELECT to_char(generate_series(date_trunc('month', ${from}::timestamp), ${to}::timestamp, '1 month'),'YYYY-MM') mon) m
          LEFT JOIN (SELECT to_char("issueDate",'YYYY-MM') mon, SUM(total*"fxRate") invoiced FROM "Invoice" WHERE "agencyId"=${a} AND status NOT IN ('DRAFT','VOID') GROUP BY 1) i USING (mon)
          LEFT JOIN (SELECT to_char("receivedAt",'YYYY-MM') mon, SUM("reportingAmount") collected FROM "Payment" WHERE "agencyId"=${a} AND status='POSTED' GROUP BY 1) p USING (mon)
          LEFT JOIN (SELECT to_char("expenseDate",'YYYY-MM') mon, SUM("reportingAmount") expenses FROM "Expense" WHERE "agencyId"=${a} AND status='POSTED' GROUP BY 1) e USING (mon)
          LEFT JOIN (SELECT to_char("createdAt",'YYYY-MM') mon, SUM("reportingAmount") costs FROM "SupplierBill" WHERE "agencyId"=${a} AND "costStatus"='CONFIRMED' AND "voidedAt" IS NULL GROUP BY 1) c USING (mon)
          ORDER BY 1`;
        const r = rows.map((x) => ({ month: x.mon, invoiced: n(x.invoiced), collected: n(x.collected), supplier_costs: n(x.supplier_costs), expenses: n(x.expenses) }));
        return { title: 'Revenue by month', columns: [{ key: 'month', label: 'Month' }, { key: 'invoiced', label: 'Revenue (invoiced)', type: 'money' }, { key: 'collected', label: 'Cash collected', type: 'money' }, { key: 'supplier_costs', label: 'Supplier costs', type: 'money' }, { key: 'expenses', label: 'Expenses', type: 'money' }], rows: r, totals: { month: 'Total', invoiced: n(r.reduce((s, x) => s.plus(x.invoiced), D(0))), collected: n(r.reduce((s, x) => s.plus(x.collected), D(0))), supplier_costs: n(r.reduce((s, x) => s.plus(x.supplier_costs), D(0))), expenses: n(r.reduce((s, x) => s.plus(x.expenses), D(0))) }, note: 'Revenue is invoiced value; cash collected is money actually received. They are reported separately.' };
      }
      case 'revenue-by-service':
      case 'profitability':
      case 'revenue-by-employee': {
        const rows = await this.prisma.$queryRaw<any[]>`
          SELECT b.id, b.reference, b.title, b."serviceType", b."assignedToId", b."lifecycleStatus", b."noSupplierCost", c."firstName" || ' ' || c."lastName" customer,
                 b."sellingPrice"*b."fxRate" selling, COALESCE(cr.credited,0) credited, sb.cost, COALESCE(sb.estimated,0) estimated, COALESCE(e.exp,0) expenses, COALESCE(inv.collected,0) collected
          FROM "Booking" b JOIN "Customer" c ON c.id=b."customerId"
          LEFT JOIN (SELECT "bookingId", SUM("reportingAmount") cost, SUM("reportingAmount") FILTER (WHERE "costStatus"='ESTIMATED') estimated FROM "SupplierBill" WHERE "costStatus"<>'VOID' AND "voidedAt" IS NULL GROUP BY 1) sb ON sb."bookingId"=b.id
          LEFT JOIN (SELECT "bookingId", SUM("reportingAmount") exp FROM "Expense" WHERE status='POSTED' GROUP BY 1) e ON e."bookingId"=b.id
          LEFT JOIN (SELECT "bookingId", SUM("amountPaid"*"fxRate") collected FROM "Invoice" WHERE status NOT IN ('DRAFT','VOID') GROUP BY 1) inv ON inv."bookingId"=b.id
          LEFT JOIN (SELECT "bookingId", SUM("amountCredited"*"fxRate") credited FROM "Invoice" WHERE status NOT IN ('DRAFT','VOID') GROUP BY 1) cr ON cr."bookingId"=b.id
          WHERE b."agencyId"=${a} AND b."lifecycleStatus" <> 'DRAFT' AND b."createdAt" BETWEEN ${from} AND ${to} ORDER BY b."createdAt" DESC`;
        const enriched = rows.map((r) => {
          const calculable = r.cost != null || r.noSupplierCost;
          const net = D(r.selling).minus(r.credited);
          const profit = calculable ? net.minus(D(r.cost)).minus(r.expenses) : null;
          return { ...r, net, profit, calculable };
        });
        if (key === 'profitability') {
          return {
            title: 'Booking profitability',
            columns: [{ key: 'reference', label: 'Booking' }, { key: 'customer', label: 'Customer' }, { key: 'service', label: 'Service' }, { key: 'selling', label: 'Selling price', type: 'money' }, { key: 'cost', label: 'Supplier cost', type: 'money' }, { key: 'expenses', label: 'Direct expenses', type: 'money' }, { key: 'profit', label: 'Gross profit', type: 'money' }, { key: 'margin', label: 'Margin %' }, { key: 'status', label: 'Profit status' }, { key: 'collected', label: 'Collected', type: 'money' }],
            rows: enriched.map((r) => ({ reference: r.reference, customer: r.customer, service: r.serviceType, selling: n(r.net), cost: r.cost != null ? n(r.cost) : '', expenses: n(r.expenses), profit: r.profit ? n(r.profit) : 'Not calculable', margin: r.profit && r.net.gt(0) ? r.profit.div(r.net).mul(100).toFixed(1) : '', status: !r.calculable ? 'Supplier cost missing' : D(r.estimated).gt(0) ? 'Estimated' : 'Expected', collected: n(r.collected) })),
            note: 'Bookings without a recorded supplier cost are shown as "Not calculable" rather than assuming a profit.',
          };
        }
        const groupKey = key === 'revenue-by-service' ? 'serviceType' : 'assignedToId';
        const names = key === 'revenue-by-employee' ? await users() : null;
        const groups = new Map<string, any>();
        for (const r of enriched) {
          const k = r[groupKey] ?? 'unassigned';
          const g = groups.get(k) ?? { group: names ? names.get(k) ?? 'Unassigned' : k, bookings: 0, revenue: D(0), profit: D(0), notCalculable: 0, collected: D(0) };
          g.bookings++; g.revenue = g.revenue.plus(r.net); g.collected = g.collected.plus(r.collected);
          if (r.profit) g.profit = g.profit.plus(r.profit); else g.notCalculable++;
          groups.set(k, g);
        }
        return {
          title: key === 'revenue-by-service' ? 'Revenue & profit by service' : 'Revenue by employee',
          columns: [{ key: 'group', label: key === 'revenue-by-service' ? 'Service' : 'Employee' }, { key: 'bookings', label: 'Bookings', type: 'number' }, { key: 'revenue', label: 'Revenue', type: 'money' }, { key: 'collected', label: 'Collected', type: 'money' }, { key: 'profit', label: 'Expected profit (calculable)', type: 'money' }, { key: 'notCalculable', label: 'Profit not calculable', type: 'number' }],
          rows: [...groups.values()].map((g) => ({ ...g, revenue: n(g.revenue), profit: n(g.profit), collected: n(g.collected) })),
        };
      }
      case 'collections': {
        const rows = await this.prisma.payment.findMany({ where: { agencyId: a, receivedAt: { gte: from, lte: to } }, include: { customer: true }, orderBy: { receivedAt: 'desc' } });
        const posted = rows.filter((r) => r.status === 'POSTED');
        return { title: 'Payments collected', columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'number', label: 'Receipt' }, { key: 'customer', label: 'Customer' }, { key: 'method', label: 'Method' }, { key: 'reference', label: 'Reference' }, { key: 'original', label: 'Amount (original)' }, { key: 'amount', label: 'Amount (reporting)', type: 'money' }, { key: 'status', label: 'Status' }], rows: rows.map((p) => ({ date: p.receivedAt, number: p.number, customer: `${p.customer.firstName} ${p.customer.lastName}`, method: p.method, reference: p.reference ?? '', original: `${p.currency} ${n(p.amount)}`, amount: n(p.reportingAmount), status: p.status })), totals: { number: 'Total posted', amount: n(posted.reduce((s, p) => s.plus(D(p.reportingAmount)), D(0))) } };
      }
      case 'receivables': {
        const rows = await this.prisma.invoice.findMany({ where: { agencyId: a, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } }, include: { customer: true, booking: true }, orderBy: { dueDate: 'asc' } });
        const now = Date.now();
        return { title: 'Outstanding customer balances', columns: [{ key: 'customer', label: 'Customer' }, { key: 'invoice', label: 'Invoice' }, { key: 'booking', label: 'Booking' }, { key: 'due', label: 'Due date', type: 'date' }, { key: 'days', label: 'Days overdue', type: 'number' }, { key: 'balance', label: 'Balance (original)' }, { key: 'reporting', label: 'Balance (reporting)', type: 'money' }], rows: rows.map((i) => ({ customer: `${i.customer.firstName} ${i.customer.lastName}`, invoice: i.number, booking: i.booking?.reference ?? '', due: i.dueDate, days: i.dueDate && i.dueDate.getTime() < now ? Math.floor((now - i.dueDate.getTime()) / 86_400_000) : 0, balance: `${i.currency} ${n(i.balance)}`, reporting: n(D(i.balance).mul(i.fxRate)) })), totals: { customer: 'Total', reporting: n(rows.reduce((s, i) => s.plus(D(i.balance).mul(i.fxRate)), D(0))) } };
      }
      case 'payables': {
        const rows = await this.prisma.supplierBill.findMany({ where: { agencyId: a, costStatus: 'CONFIRMED', voidedAt: null }, include: { supplier: true, booking: true }, orderBy: { dueDate: 'asc' } });
        const open = rows.filter((r) => D(r.amount).gt(r.amountPaid));
        return { title: 'Supplier payables', columns: [{ key: 'supplier', label: 'Supplier' }, { key: 'bill', label: 'Cost ref' }, { key: 'booking', label: 'Booking' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'total', label: 'Cost (original)' }, { key: 'paid', label: 'Paid (original)' }, { key: 'outstanding', label: 'Outstanding (reporting)', type: 'money' }], rows: open.map((b) => ({ supplier: b.supplier.name, bill: b.number, booking: b.booking?.reference ?? '', due: b.dueDate, total: `${b.currency} ${n(b.amount)}`, paid: `${b.currency} ${n(b.amountPaid)}`, outstanding: n(D(b.amount).minus(b.amountPaid).mul(b.fxRate)) })), totals: { supplier: 'Total', outstanding: n(open.reduce((s, b) => s.plus(D(b.amount).minus(b.amountPaid).mul(b.fxRate)), D(0))) } };
      }
      case 'expenses': {
        const rows = await this.prisma.$queryRaw<any[]>`SELECT category, COUNT(*)::int count, SUM("reportingAmount") total, COUNT(*) FILTER (WHERE "bookingId" IS NOT NULL)::int linked FROM "Expense" WHERE "agencyId"=${a} AND status='POSTED' AND "expenseDate" BETWEEN ${from} AND ${to} GROUP BY 1 ORDER BY 3 DESC`;
        return { title: 'Expenses by category', columns: [{ key: 'category', label: 'Category' }, { key: 'count', label: 'Entries', type: 'number' }, { key: 'linked', label: 'Linked to bookings', type: 'number' }, { key: 'total', label: 'Total', type: 'money' }], rows: rows.map((r) => ({ ...r, total: n(r.total) })), totals: { category: 'Total', total: n(rows.reduce((s, r) => s.plus(D(r.total)), D(0))) } };
      }
      case 'refunds': {
        const rows = await this.prisma.refund.findMany({ where: { agencyId: a, createdAt: { gte: from, lte: to } }, include: { payment: true, booking: true }, orderBy: { createdAt: 'desc' } });
        return { title: 'Refund history', columns: [{ key: 'date', label: 'Requested', type: 'date' }, { key: 'number', label: 'Refund' }, { key: 'payment', label: 'Original payment' }, { key: 'booking', label: 'Booking' }, { key: 'amount', label: 'Amount' }, { key: 'status', label: 'Status' }, { key: 'reason', label: 'Reason' }], rows: rows.map((r) => ({ date: r.createdAt, number: r.number, payment: r.payment.number, booking: r.booking?.reference ?? '', amount: `${r.currency} ${n(r.amount)}`, status: r.status, reason: r.reason })) };
      }
      case 'employee-activity': {
        const names = await users();
        const [tasksDone, tasksOpen, tasksOverdue, bookings, actions] = await Promise.all([
          this.prisma.task.groupBy({ by: ['assignedToId'], where: { agencyId: a, status: 'DONE', completedAt: { gte: from, lte: to } }, _count: true }),
          this.prisma.task.groupBy({ by: ['assignedToId'], where: { agencyId: a, status: { in: ['TODO', 'IN_PROGRESS', 'BLOCKED', 'AWAITING_APPROVAL'] } }, _count: true }),
          this.prisma.task.groupBy({ by: ['assignedToId'], where: { agencyId: a, status: { in: ['TODO', 'IN_PROGRESS', 'BLOCKED'] }, dueAt: { lt: new Date() } }, _count: true }),
          this.prisma.booking.groupBy({ by: ['assignedToId'], where: { agencyId: a, createdAt: { gte: from, lte: to } }, _count: true }),
          this.prisma.auditLog.groupBy({ by: ['actorId'], where: { agencyId: a, actorType: 'USER', createdAt: { gte: from, lte: to } }, _count: true }),
        ]);
        const g = (arr: any[], id: string, k = 'assignedToId') => arr.find((x) => x[k] === id)?._count ?? 0;
        return { title: 'Employee activity & workload', columns: [{ key: 'name', label: 'Employee' }, { key: 'bookings', label: 'Bookings handled', type: 'number' }, { key: 'done', label: 'Tasks completed', type: 'number' }, { key: 'open', label: 'Pending tasks', type: 'number' }, { key: 'overdue', label: 'Overdue tasks', type: 'number' }, { key: 'actions', label: 'Recorded actions', type: 'number' }], rows: [...names.entries()].map(([id, name]) => ({ name, bookings: g(bookings, id), done: g(tasksDone, id), open: g(tasksOpen, id), overdue: g(tasksOverdue, id), actions: g(actions, id, 'actorId') })) };
      }
      case 'overdue-tasks': {
        const names = await users();
        const rows = await this.prisma.task.findMany({ where: { agencyId: a, status: { in: ['TODO', 'IN_PROGRESS', 'BLOCKED'] }, dueAt: { lt: new Date() } }, include: { booking: true }, orderBy: { dueAt: 'asc' } });
        return { title: 'Overdue tasks', columns: [{ key: 'due', label: 'Due', type: 'date' }, { key: 'title', label: 'Task' }, { key: 'assignee', label: 'Assigned to' }, { key: 'priority', label: 'Priority' }, { key: 'booking', label: 'Booking' }, { key: 'days', label: 'Days overdue', type: 'number' }], rows: rows.map((t) => ({ due: t.dueAt, title: t.title, assignee: t.assignedToId ? names.get(t.assignedToId) ?? '' : 'Unassigned', priority: t.priority, booking: t.booking?.reference ?? '', days: Math.floor((Date.now() - t.dueAt!.getTime()) / 86_400_000) })) };
      }
    }
    throw new BadRequestException('Unknown report');
  }
}

@Module({ controllers: [ReportsController] })
export class ReportsModule {}
