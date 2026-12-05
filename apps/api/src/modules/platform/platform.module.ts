import { Body, Controller, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service';
import { CurrentPlatform, PlatformCtx, PlatformOnly } from '../../common/context';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { V } from '../../common/zod';

/**
 * Platform administration for the company operating the SaaS.
 * Deliberately exposes only account, subscription and usage metadata —
 * never an agency's customers, documents or financial records.
 */
const planSchema = z.object({
  code: z.string().min(2).max(30), name: z.string().min(2), description: z.string().nullish(), currency: z.string().length(3).default('NGN'),
  priceMonthly: z.coerce.number().nonnegative(), priceAnnual: z.coerce.number().nonnegative(),
  limits: z.object({ maxUsers: z.number().int().nullable(), maxBranches: z.number().int().nullable(), storageMb: z.number().int().nullable() }).partial(),
  features: z.array(z.string()).default([]), isActive: z.boolean().default(true), sortOrder: z.coerce.number().int().default(0),
});

@PlatformOnly()
@Controller('platform')
export class PlatformController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  @Get('overview')
  async overview() {
    const [agencies, subs, users, bookings, plans, signups] = await Promise.all([
      this.prisma.agency.groupBy({ by: ['status'], _count: true }),
      this.prisma.subscription.findMany({ include: { plan: true } }),
      this.prisma.membership.count({ where: { status: 'ACTIVE' } }),
      this.prisma.booking.count(),
      this.prisma.plan.findMany(),
      this.prisma.$queryRaw<{ m: string; n: bigint }[]>`SELECT to_char(date_trunc('month',"createdAt"),'YYYY-MM') m, COUNT(*) n FROM "Agency" WHERE "createdAt" > now() - interval '12 months' GROUP BY 1 ORDER BY 1`,
    ]);
    const mrr = subs.filter((s) => s.status === 'ACTIVE').reduce((a, s) => a.plus(s.interval === 'ANNUAL' ? D(s.plan.priceAnnual).div(12) : D(s.plan.priceMonthly)), D(0));
    return {
      agenciesByStatus: agencies.map((a) => ({ status: a.status, count: a._count })),
      subscriptionsByStatus: ['TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE', 'CANCELLED', 'EXPIRED'].map((s) => ({ status: s, count: subs.filter((x) => x.status === s).length })),
      subscriptionsByPlan: plans.map((p) => ({ plan: p.name, count: subs.filter((s) => s.planId === p.id && ['ACTIVE', 'TRIALING'].includes(s.status)).length })),
      activeUsers: users, totalBookings: bookings, mrr: mrr.toFixed(2), currency: 'NGN',
      signups: signups.map((s) => ({ month: s.m, count: Number(s.n) })),
    };
  }

  @Get('agencies')
  async agencies(@Query('q') q?: string, @Query('status') status?: string) {
    const rows = await this.prisma.agency.findMany({
      where: { status: (status as any) || undefined, ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] } : {}) },
      select: { id: true, name: true, slug: true, email: true, phone: true, city: true, country: true, status: true, createdAt: true, onboardingCompleted: true, subscription: { include: { plan: { select: { name: true, code: true } } } }, _count: { select: { memberships: true, bookings: true, customers: true } } },
      orderBy: { createdAt: 'desc' }, take: 500,
    });
    const last = await this.prisma.auditLog.groupBy({ by: ['agencyId'], where: { actorType: 'USER', agencyId: { in: rows.map((r) => r.id) } }, _max: { createdAt: true } });
    return rows.map((r) => ({ ...r, lastActivityAt: last.find((l) => l.agencyId === r.id)?._max.createdAt ?? null }));
  }

  @Get('agencies/:id')
  async agency(@Param('id') id: string) {
    const a = await this.prisma.agency.findUnique({
      where: { id },
      select: { id: true, name: true, slug: true, email: true, phone: true, address: true, city: true, country: true, registrationNumber: true, status: true, createdAt: true, reportingCurrency: true, onboardingCompleted: true, subscription: { include: { plan: true, payments: { orderBy: { createdAt: 'desc' }, take: 20 } } }, supportGrants: { orderBy: { createdAt: 'desc' }, take: 10 }, _count: { select: { memberships: true, bookings: true, customers: true, branches: true } } },
    });
    if (!a) throw new NotFoundException('Agency not found');
    const [owners, platformAudit, storage] = await Promise.all([
      this.prisma.membership.findMany({ where: { agencyId: id, role: { key: 'owner' } }, select: { user: { select: { firstName: true, lastName: true, email: true, lastLoginAt: true } } } }),
      this.prisma.auditLog.findMany({ where: { agencyId: id, OR: [{ actorType: { in: ['PLATFORM_ADMIN', 'SYSTEM'] } }, { action: { startsWith: 'subscription' } }, { action: { startsWith: 'support_access' } }] }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.document.aggregate({ where: { agencyId: id, deletedAt: null }, _sum: { size: true } }),
    ]);
    return { ...a, owners: owners.map((o) => o.user), audit: platformAudit, storageMb: Math.round((storage._sum.size ?? 0) / 1048576) };
  }

  @Patch('agencies/:id/status')
  async setStatus(@CurrentPlatform() p: PlatformCtx, @Param('id') id: string, @Body(V(z.object({ status: z.enum(['PENDING', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']), reason: z.string().min(3) }))) b: any) {
    const a = await this.prisma.agency.update({ where: { id }, data: { status: b.status } });
    await this.audit.platform(p.userId, { agencyId: id, action: 'platform.agency_status', entityType: 'Agency', entityId: id, summary: `Agency ${a.name} → ${b.status}: ${b.reason}`, ip: p.ip });
    return a;
  }

  @Patch('agencies/:id/subscription')
  async setSubscription(@CurrentPlatform() p: PlatformCtx, @Param('id') id: string, @Body(V(z.object({ planId: z.string().uuid().optional(), status: z.enum(['TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE', 'CANCELLED', 'EXPIRED']).optional(), extendDays: z.coerce.number().int().min(1).max(365).optional(), reason: z.string().min(3) }))) b: any) {
    const s = await this.prisma.subscription.findUniqueOrThrow({ where: { agencyId: id } });
    const end = b.extendDays ? new Date(Math.max(Date.now(), s.currentPeriodEnd?.getTime() ?? 0) + b.extendDays * 86_400_000) : undefined;
    const u = await this.prisma.subscription.update({ where: { agencyId: id }, data: { planId: b.planId, status: b.status, currentPeriodEnd: end, ...(b.status === 'TRIALING' && end ? { trialEndsAt: end } : {}) } });
    await this.audit.platform(p.userId, { agencyId: id, action: 'platform.subscription_changed', entityType: 'Subscription', entityId: s.id, summary: `Subscription changed (${[b.planId && 'plan', b.status && `status ${b.status}`, b.extendDays && `+${b.extendDays} days`].filter(Boolean).join(', ')}): ${b.reason}`, ip: p.ip });
    return u;
  }

  @Get('plans')
  plans() {
    return this.prisma.plan.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { subscriptions: true } } } });
  }

  @Post('plans')
  async createPlan(@CurrentPlatform() p: PlatformCtx, @Body(V(planSchema)) b: any) {
    const plan = await this.prisma.plan.create({ data: b });
    await this.audit.platform(p.userId, { action: 'platform.plan_created', entityType: 'Plan', entityId: plan.id, summary: `Created plan ${plan.name}` });
    return plan;
  }

  @Patch('plans/:id')
  async updatePlan(@CurrentPlatform() p: PlatformCtx, @Param('id') id: string, @Body(V(planSchema.partial())) b: any) {
    const plan = await this.prisma.plan.update({ where: { id }, data: b });
    await this.audit.platform(p.userId, { action: 'platform.plan_updated', entityType: 'Plan', entityId: id, summary: `Updated plan ${plan.name}` });
    return plan;
  }

  @Get('audit')
  async auditLog(@Query('take') take?: string) {
    return this.prisma.auditLog.findMany({ where: { OR: [{ actorType: 'PLATFORM_ADMIN' }, { agencyId: null }, { action: { in: ['agency.registered', 'subscription.activated', 'subscription.status', 'support_access.granted', 'support_access.revoked'] } }] }, orderBy: { createdAt: 'desc' }, take: Math.min(Number(take ?? 200), 500) });
  }

  @Get('support')
  support() {
    return this.prisma.supportAccessGrant.findMany({ where: { revokedAt: null, expiresAt: { gt: new Date() } }, include: { agency: { select: { id: true, name: true } } }, orderBy: { expiresAt: 'asc' } });
  }
}


@Module({ controllers: [PlatformController] })
export class PlatformModule {}
