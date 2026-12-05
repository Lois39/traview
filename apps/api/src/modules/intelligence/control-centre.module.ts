import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service';
import { can, Ctx, CurrentCtx, RequirePermissions } from '../../common/context';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { V, zOptDate, zOptId } from '../../common/zod';
import { IntelligenceService } from './engine.service';
import { priorityScore, RULE_CATALOGUE } from './rules';

const DAY = 86_400_000;

async function userMap(prisma: PrismaService, ids: (string | null | undefined)[]) {
  const uniq = [...new Set(ids.filter(Boolean))] as string[];
  if (!uniq.length) return new Map<string, { id: string; firstName: string; lastName: string }>();
  const users = await prisma.user.findMany({ where: { id: { in: uniq } }, select: { id: true, firstName: true, lastName: true } });
  return new Map(users.map((u) => [u.id, u]));
}

@Controller('issues')
export class IssuesController {
  constructor(private prisma: PrismaService, private engine: IntelligenceService, private audit: AuditService) {}

  /** The priority worklist: open issues ordered by urgency and business impact. */
  @Get()
  @RequirePermissions('dashboard.view')
  async list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    const where: Prisma.IssueWhereInput = {
      agencyId: ctx.agencyId,
      status: q.status === 'closed' ? { in: ['RESOLVED', 'AUTO_RESOLVED'] } : q.status === 'snoozed' ? 'SNOOZED' : q.status === 'all' ? undefined : { in: ['OPEN', 'IN_PROGRESS'] },
      severity: q.severity || undefined, category: q.category || undefined, bookingId: q.bookingId || undefined, customerId: q.customerId || undefined,
      ruleKey: q.ruleKey || undefined,
      assignedToId: q.assignedToId === 'unassigned' ? null : q.assignedToId === 'me' ? ctx.userId : q.assignedToId || undefined,
      ...(q.serviceType || q.branchId ? { booking: { serviceType: q.serviceType || undefined, branchId: q.branchId || undefined } } : {}),
      ...(q.from || q.to ? { detectedAt: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } } : {}),
    };
    if (!can(ctx, 'bookings.view_all')) where.AND = [{ OR: [{ assignedToId: ctx.userId }, { booking: { assignedToId: ctx.userId } }] }];
    const rows = await this.prisma.issue.findMany({
      where, take: Math.min(Number(q.take ?? 200), 500), orderBy: [{ detectedAt: 'desc' }],
      include: { booking: { select: { id: true, reference: true, title: true, serviceType: true, healthState: true, startDate: true, customer: { select: { id: true, firstName: true, lastName: true } } } } },
    });
    const users = await userMap(this.prisma, rows.map((r) => r.assignedToId));
    const now = new Date();
    const showMoney = can(ctx, 'finance.view');
    return rows
      .map((r) => ({ ...r, impactAmount: showMoney ? r.impactAmount : null, assignee: r.assignedToId ? users.get(r.assignedToId) ?? null : null, priority: priorityScore(r, now), overdue: !!r.dueAt && r.dueAt < now }))
      .sort((a, b) => b.priority - a.priority);
  }

  @Get('rules')
  rules() {
    return RULE_CATALOGUE;
  }

  @Get(':id')
  @RequirePermissions('dashboard.view')
  async get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    const i = await this.prisma.issue.findFirst({ where: { id, agencyId: ctx.agencyId }, include: { events: { orderBy: { createdAt: 'desc' } }, booking: { select: { id: true, reference: true, title: true } } } });
    if (!i) throw new NotFoundException('Issue not found');
    const users = await userMap(this.prisma, [i.assignedToId, i.resolvedById, ...i.events.map((e) => e.actorId)]);
    return { ...i, users: Object.fromEntries(users) };
  }

  /** Assign, start, snooze or resolve an issue. Every change is recorded on the issue history. */
  @Patch(':id')
  @RequirePermissions('issues.manage')
  async update(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({
    assignedToId: zOptId, status: z.enum(['OPEN', 'IN_PROGRESS', 'SNOOZED', 'RESOLVED']).optional(), snoozedUntil: zOptDate, note: z.string().max(2000).optional(), dueAt: zOptDate,
  }))) b: any) {
    const i = await this.prisma.issue.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!i) throw new NotFoundException('Issue not found');
    if (b.status === 'RESOLVED' && !b.note) throw new BadRequestException('Record how the issue was resolved');
    if (b.status === 'SNOOZED' && !b.snoozedUntil) throw new BadRequestException('Choose until when to snooze');
    if (b.assignedToId) {
      const m = await this.prisma.membership.findFirst({ where: { agencyId: ctx.agencyId, userId: b.assignedToId, status: 'ACTIVE' } });
      if (!m) throw new BadRequestException('Assignee is not an active member');
    }
    const events: Prisma.IssueEventCreateWithoutIssueInput[] = [];
    if (b.assignedToId !== undefined && b.assignedToId !== i.assignedToId) events.push({ type: 'ASSIGNED', note: b.assignedToId ? `Assigned` : 'Unassigned', actorId: ctx.userId });
    if (b.status && b.status !== i.status) events.push({ type: 'STATUS', note: `${i.status} → ${b.status}${b.note ? `: ${b.note}` : ''}`, actorId: ctx.userId });
    else if (b.note) events.push({ type: 'NOTE', note: b.note, actorId: ctx.userId });
    await this.prisma.issue.update({
      where: { id },
      data: {
        assignedToId: b.assignedToId, status: b.status, dueAt: b.dueAt,
        snoozedUntil: b.status === 'SNOOZED' ? b.snoozedUntil : b.status ? null : undefined,
        ...(b.status === 'RESOLVED' ? { resolvedAt: new Date(), resolvedById: ctx.userId, resolutionNotes: b.note } : {}),
        events: events.length ? { create: events } : undefined,
      },
    });
    if (b.assignedToId && b.assignedToId !== ctx.userId && b.assignedToId !== i.assignedToId) {
      await this.prisma.notification.create({ data: { agencyId: ctx.agencyId, userId: b.assignedToId, title: `Issue assigned: ${i.title}`, body: i.recommendedAction, link: i.bookingId ? `/bookings/${i.bookingId}` : '/control-centre' } });
    }
    await this.audit.log(ctx, { action: 'issue.updated', entityType: 'Issue', entityId: id, summary: `${i.title}: ${events.map((e) => e.note).join('; ')}` });
    // A manually resolved issue is re-checked immediately; if the condition still holds it reopens.
    if (b.status === 'RESOLVED' && i.bookingId) await this.engine.evaluateBooking(ctx.agencyId, i.bookingId);
    return this.get(ctx, id);
  }

  @Post(':id/task')
  @RequirePermissions('tasks.manage')
  async toTask(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body() b: { assignedToId?: string; dueAt?: string }) {
    const i = await this.prisma.issue.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!i) throw new NotFoundException('Issue not found');
    const task = await this.prisma.task.create({
      data: {
        agencyId: ctx.agencyId, title: i.recommendedAction, description: `${i.title}\n${i.reason}`, assignedToId: b.assignedToId ?? i.assignedToId ?? ctx.userId,
        createdById: ctx.userId, priority: i.severity === 'CRITICAL' ? 'URGENT' : i.severity === 'HIGH' ? 'HIGH' : i.severity === 'MEDIUM' ? 'MEDIUM' : 'LOW',
        dueAt: b.dueAt ? new Date(b.dueAt) : i.dueAt ?? new Date(Date.now() + DAY), bookingId: i.bookingId, customerId: i.customerId, enquiryId: i.enquiryId, issueId: i.id,
      },
    });
    await this.prisma.issue.update({ where: { id }, data: { status: 'IN_PROGRESS', events: { create: { type: 'NOTE', note: `Task created: ${task.title}`, actorId: ctx.userId } } } });
    return task;
  }

  @Post('refresh')
  @RequirePermissions('dashboard.view')
  async refresh(@CurrentCtx() ctx: Ctx) {
    await this.engine.sweepAgency(ctx.agencyId);
    return { ok: true };
  }
}

@Controller('dashboard')
export class DashboardController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('dashboard.view')
  async get(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    const a = ctx.agencyId;
    const now = new Date();
    const in7 = new Date(now.getTime() + 7 * DAY);
    const in14 = new Date(now.getTime() + 14 * DAY);
    const scope: Prisma.BookingWhereInput = {
      agencyId: a, serviceType: q.serviceType || undefined, assignedToId: q.assignedToId || undefined, branchId: q.branchId || undefined,
      ...(q.from || q.to ? { createdAt: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } } : {}),
    };
    const active: Prisma.BookingWhereInput = { ...scope, lifecycleStatus: 'ACTIVE' };
    const showMoney = can(ctx, 'finance.view');

    const [
      activeBookings, newEnquiries, quotationsAwaiting, awaitingConfirmation, health, departures, visaDeadlines,
      openTasks, overdueTasks, issueCounts, completedBookings, cancelledBookings, totalCustomers,
    ] = await Promise.all([
      this.prisma.booking.count({ where: active }),
      this.prisma.enquiry.count({ where: { agencyId: a, stage: 'NEW', assignedToId: q.assignedToId || undefined, serviceType: q.serviceType || undefined } }),
      this.prisma.quotation.count({ where: { agencyId: a, status: 'SENT' } }),
      this.prisma.booking.count({ where: { ...active, serviceStatus: { in: ['PENDING_RESERVATION', 'ON_HOLD', 'PENDING_CONFIRMATION'] } } }),
      this.prisma.booking.groupBy({ by: ['healthState'], where: active, _count: true }),
      this.prisma.booking.findMany({
        where: { ...active, startDate: { gte: new Date(now.getTime() - DAY), lte: in14 }, serviceType: q.serviceType ? q.serviceType : { in: ['FLIGHT', 'TOUR'] } },
        orderBy: { startDate: 'asc' }, take: 15,
        select: { id: true, reference: true, title: true, serviceType: true, startDate: true, healthState: true, paymentStatus: true, serviceStatus: true, customer: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.booking.findMany({
        where: { ...active, serviceType: 'VISA', visa: { submittedAt: null, submissionDeadline: { lte: in14 } } },
        orderBy: { deadline: 'asc' }, take: 10,
        select: { id: true, reference: true, title: true, deadline: true, healthState: true, documentationStatus: true, customer: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.task.count({ where: { agencyId: a, status: { in: ['TODO', 'IN_PROGRESS', 'BLOCKED', 'AWAITING_APPROVAL'] }, assignedToId: q.assignedToId || undefined } }),
      this.prisma.task.count({ where: { agencyId: a, status: { in: ['TODO', 'IN_PROGRESS', 'BLOCKED'] }, dueAt: { lt: now }, assignedToId: q.assignedToId || undefined } }),
      this.prisma.issue.groupBy({ by: ['ruleKey', 'severity'], where: { agencyId: a, status: { in: ['OPEN', 'IN_PROGRESS'] }, ...(q.serviceType || q.assignedToId || q.branchId ? { booking: scope } : {}) }, _count: true, _sum: { impactAmount: true } }),
      this.prisma.booking.count({ where: { ...scope, lifecycleStatus: 'COMPLETED' } }),
      this.prisma.booking.count({ where: { ...scope, lifecycleStatus: 'CANCELLED' } }),
      this.prisma.customer.count({ where: { agencyId: a, archivedAt: null } }),
    ]);

    const countRules = (...keys: string[]) => issueCounts.filter((i) => keys.includes(i.ruleKey)).reduce((s, i) => s + i._count, 0);
    const bySeverity = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((s) => ({ severity: s, count: issueCounts.filter((i) => i.severity === s).reduce((x, i) => x + i._count, 0) }));

    let financial = null;
    if (showMoney) {
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);
      const [outstanding, paymentsDue, supplierDue, collectedMonth, invoicedMonth, expensesMonth, trend, collTrend, atRisk, expProfit] = await Promise.all([
        this.prisma.$queryRaw<{ v: any; n: bigint }[]>`SELECT COALESCE(SUM(balance*"fxRate"),0) v, COUNT(*) n FROM "Invoice" WHERE "agencyId"=${a} AND status IN ('ISSUED','PARTIALLY_PAID')`,
        this.prisma.$queryRaw<{ v: any; n: bigint }[]>`SELECT COALESCE(SUM(balance*"fxRate"),0) v, COUNT(*) n FROM "Invoice" WHERE "agencyId"=${a} AND status IN ('ISSUED','PARTIALLY_PAID') AND "dueDate" <= ${in7}`,
        this.prisma.$queryRaw<{ v: any; n: bigint }[]>`SELECT COALESCE(SUM((amount-"amountPaid")*"fxRate"),0) v, COUNT(*) n FROM "SupplierBill" WHERE "agencyId"=${a} AND "costStatus"='CONFIRMED' AND "voidedAt" IS NULL AND amount > "amountPaid" AND "dueDate" <= ${in7}`,
        this.prisma.$queryRaw<{ v: any }[]>`SELECT COALESCE(SUM("reportingAmount"),0) v FROM "Payment" WHERE "agencyId"=${a} AND status='POSTED' AND "receivedAt" >= ${monthStart}`,
        this.prisma.$queryRaw<{ v: any }[]>`SELECT COALESCE(SUM(total*"fxRate"),0) v FROM "Invoice" WHERE "agencyId"=${a} AND status NOT IN ('DRAFT','VOID') AND "issueDate" >= ${monthStart}`,
        this.prisma.$queryRaw<{ v: any }[]>`SELECT COALESCE(SUM("reportingAmount"),0) v FROM "Expense" WHERE "agencyId"=${a} AND status='POSTED' AND "expenseDate" >= ${monthStart}`,
        this.prisma.$queryRaw<{ m: string; v: any }[]>`SELECT to_char(date_trunc('month',"issueDate"),'YYYY-MM') m, SUM(total*"fxRate") v FROM "Invoice" WHERE "agencyId"=${a} AND status NOT IN ('DRAFT','VOID') AND "issueDate" >= ${sixMonthsAgo} GROUP BY 1`,
        this.prisma.$queryRaw<{ m: string; v: any }[]>`SELECT to_char(date_trunc('month',"receivedAt"),'YYYY-MM') m, SUM("reportingAmount") v FROM "Payment" WHERE "agencyId"=${a} AND status='POSTED' AND "receivedAt" >= ${sixMonthsAgo} GROUP BY 1`,
        this.prisma.$queryRaw<{ v: any }[]>`SELECT COALESCE(SUM("impactAmount"),0) v FROM "Issue" WHERE "agencyId"=${a} AND category='REVENUE' AND status IN ('OPEN','IN_PROGRESS')`,
        this.prisma.$queryRaw<{ v: any; calc: bigint; notcalc: bigint }[]>`
          SELECT COALESCE(SUM(b."sellingPrice"*b."fxRate" - COALESCE(c.cost,0) - COALESCE(e.exp,0)) FILTER (WHERE c.cost IS NOT NULL OR b."noSupplierCost"),0) v,
                 COUNT(*) FILTER (WHERE c.cost IS NOT NULL OR b."noSupplierCost") calc, COUNT(*) FILTER (WHERE c.cost IS NULL AND NOT b."noSupplierCost") notcalc
          FROM "Booking" b
          LEFT JOIN (SELECT "bookingId", SUM("reportingAmount") cost FROM "SupplierBill" WHERE "costStatus" <> 'VOID' AND "voidedAt" IS NULL GROUP BY 1) c ON c."bookingId"=b.id
          LEFT JOIN (SELECT "bookingId", SUM("reportingAmount") exp FROM "Expense" WHERE status='POSTED' GROUP BY 1) e ON e."bookingId"=b.id
          WHERE b."agencyId"=${a} AND b."lifecycleStatus" IN ('ACTIVE','COMPLETED') AND b."financialClosedAt" IS NULL`,
      ]);
      const months = Array.from({ length: 6 }, (_, i) => {
        const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      });
      financial = {
        currency: ctx.reportingCurrency,
        outstandingBalances: D(outstanding[0].v).toFixed(2), outstandingInvoices: Number(outstanding[0].n),
        paymentsDue: D(paymentsDue[0].v).toFixed(2), paymentsDueCount: Number(paymentsDue[0].n),
        supplierPaymentsDue: D(supplierDue[0].v).toFixed(2), supplierPaymentsDueCount: Number(supplierDue[0].n),
        collectedThisMonth: D(collectedMonth[0].v).toFixed(2), invoicedThisMonth: D(invoicedMonth[0].v).toFixed(2), expensesThisMonth: D(expensesMonth[0].v).toFixed(2),
        revenueAtRisk: D(atRisk[0].v).toFixed(2),
        expectedProfitOpenBookings: D(expProfit[0].v).toFixed(2), profitCalculableBookings: Number(expProfit[0].calc), profitNotCalculableBookings: Number(expProfit[0].notcalc),
        trend: months.map((m) => ({ month: m, invoiced: D(trend.find((t) => t.m === m)?.v).toFixed(2), collected: D(collTrend.find((t) => t.m === m)?.v).toFixed(2) })),
      };
    }

    // Employee workload
    const members = await this.prisma.membership.findMany({ where: { agencyId: a, status: 'ACTIVE' }, include: { user: { select: { id: true, firstName: true, lastName: true } }, role: { select: { name: true } } } });
    const [taskLoad, overdueLoad, bookingLoad, issueLoad] = await Promise.all([
      this.prisma.task.groupBy({ by: ['assignedToId'], where: { agencyId: a, status: { in: ['TODO', 'IN_PROGRESS', 'BLOCKED', 'AWAITING_APPROVAL'] } }, _count: true }),
      this.prisma.task.groupBy({ by: ['assignedToId'], where: { agencyId: a, status: { in: ['TODO', 'IN_PROGRESS', 'BLOCKED'] }, dueAt: { lt: now } }, _count: true }),
      this.prisma.booking.groupBy({ by: ['assignedToId'], where: { agencyId: a, lifecycleStatus: 'ACTIVE' }, _count: true }),
      this.prisma.issue.groupBy({ by: ['assignedToId'], where: { agencyId: a, status: { in: ['OPEN', 'IN_PROGRESS'] } }, _count: true }),
    ]);
    const pick = (arr: { assignedToId: string | null; _count: number }[], id: string) => arr.find((x) => x.assignedToId === id)?._count ?? 0;
    const workload = members.map((m) => ({
      userId: m.userId, name: `${m.user.firstName} ${m.user.lastName}`, role: m.role.name,
      openTasks: pick(taskLoad, m.userId), overdueTasks: pick(overdueLoad, m.userId), activeBookings: pick(bookingLoad, m.userId), openIssues: pick(issueLoad, m.userId),
    }));

    const recentActivity = await this.prisma.auditLog.findMany({ where: { agencyId: a, actorType: 'USER' }, orderBy: { createdAt: 'desc' }, take: 12 });
    const actors = await userMap(this.prisma, recentActivity.map((r) => r.actorId));

    return {
      generatedAt: now,
      kpis: {
        totalCustomers, activeBookings, completedBookings, cancelledBookings, newEnquiries, quotationsAwaiting, awaitingConfirmation,
        upcomingDepartures: departures.length, visaDeadlines: visaDeadlines.length, openTasks, overdueTasks,
        missingInformation: countRules('MISSING_BOOKING_INFORMATION'),
        incompleteFinancialRecords: countRules('MISSING_SUPPLIER_COST', 'SERVICE_NOT_INVOICED', 'UNRECORDED_EXPENSE', 'INVOICE_PAYMENT_MISMATCH', 'UNALLOCATED_PAYMENT'),
        criticalIssues: bySeverity[0].count + bySeverity[1].count,
      },
      health: ['HEALTHY', 'ATTENTION', 'AT_RISK', 'BLOCKED'].map((h) => ({ state: h, count: health.find((x) => x.healthState === h)?._count ?? 0 })),
      issuesBySeverity: bySeverity,
      departures, visaDeadlines, financial, workload,
      recentActivity: recentActivity.map((r) => ({ ...r, actor: r.actorId ? actors.get(r.actorId) ?? null : null })),
    };
  }
}

@Module({ controllers: [IssuesController, DashboardController] })
export class ControlCentreModule {}
