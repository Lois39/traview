import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Injectable, Logger, Module, NotFoundException, Param, Post, Req, UnauthorizedException } from '@nestjs/common';
import type { BillingInterval, Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service';
import { AllowLapsedSubscription, Ctx, CurrentCtx, Public, RequirePermissions } from '../../common/context';
import { decrypt, hmacSha512Hex, randomToken, safeEqualHex } from '../../common/crypto';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { V } from '../../common/zod';
import { config } from '../../config';
import { FinanceModule } from '../finance/finance.module';
import { ReceivablesService } from '../finance/receivables.service';

/** Minimal provider abstraction so other gateways can be added later. */
interface PaymentGateway {
  initialize(args: { email: string; amountMinor: number; currency: string; reference: string; callbackUrl: string; metadata: Record<string, unknown> }): Promise<{ authorizationUrl: string }>;
  verify(reference: string): Promise<{ status: 'success' | 'failed' | 'pending'; amountMinor: number; currency: string; paidAt?: Date; raw: any }>;
}

export class PaystackGateway implements PaymentGateway {
  constructor(private secret: string) {}
  private async call(path: string, init?: RequestInit) {
    const res = await fetch(`https://api.paystack.co${path}`, { ...init, headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/json' } });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || body.status === false) throw new BadRequestException(`Paystack: ${body?.message ?? res.statusText}`);
    return body.data;
  }
  async initialize(a: Parameters<PaymentGateway['initialize']>[0]) {
    const d = await this.call('/transaction/initialize', { method: 'POST', body: JSON.stringify({ email: a.email, amount: a.amountMinor, currency: a.currency, reference: a.reference, callback_url: a.callbackUrl, metadata: a.metadata }) });
    return { authorizationUrl: d.authorization_url };
  }
  async verify(reference: string) {
    const d = await this.call(`/transaction/verify/${encodeURIComponent(reference)}`);
    return { status: d.status === 'success' ? 'success' : d.status === 'failed' || d.status === 'abandoned' ? 'failed' : 'pending', amountMinor: d.amount, currency: d.currency, paidAt: d.paid_at ? new Date(d.paid_at) : undefined, raw: d } as const;
  }
}

@Injectable()
export class BillingService {
  private log = new Logger('Billing');
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  gateway(): PaymentGateway | null {
    return config().PAYSTACK_SECRET_KEY ? new PaystackGateway(config().PAYSTACK_SECRET_KEY!) : null;
  }

  async activate(paymentId: string, raw?: any) {
    const p = await this.prisma.subscriptionPayment.findUniqueOrThrow({ where: { id: paymentId }, include: { subscription: true } });
    if (p.status === 'SUCCESS') return; // idempotent
    const now = new Date();
    const s = p.subscription;
    const base = s.status === 'ACTIVE' && s.currentPeriodEnd && s.currentPeriodEnd > now && s.planId === p.planId ? s.currentPeriodEnd : now;
    const end = new Date(base);
    if (p.interval === 'ANNUAL') end.setFullYear(end.getFullYear() + 1);
    else end.setMonth(end.getMonth() + 1);
    await this.prisma.$transaction([
      this.prisma.subscriptionPayment.update({ where: { id: p.id }, data: { status: 'SUCCESS', paidAt: now, raw: raw ?? undefined } }),
      this.prisma.subscription.update({ where: { id: s.id }, data: { status: 'ACTIVE', planId: p.planId, interval: p.interval, currentPeriodStart: base, currentPeriodEnd: end, graceEndsAt: null, cancelAtPeriodEnd: false, trialEndsAt: null } }),
    ]);
    await this.audit.system(p.agencyId, { action: 'subscription.activated', entityType: 'Subscription', entityId: s.id, summary: `Subscription payment ${p.reference} confirmed; active until ${end.toISOString().slice(0, 10)}` });
  }

  /** Daily subscription lifecycle: trial end → past due → grace → expired (read-only). */
  async lifecycle() {
    const now = new Date();
    const GRACE_DAYS = 7;
    const due = await this.prisma.subscription.findMany({ where: { status: { in: ['TRIALING', 'ACTIVE'] }, currentPeriodEnd: { lt: now } } });
    for (const s of due) {
      const next = s.cancelAtPeriodEnd ? 'CANCELLED' : 'GRACE';
      await this.prisma.subscription.update({ where: { id: s.id }, data: { status: next, graceEndsAt: next === 'GRACE' ? new Date(now.getTime() + GRACE_DAYS * 86_400_000) : null, cancelledAt: next === 'CANCELLED' ? now : undefined } });
      await this.audit.system(s.agencyId, { action: 'subscription.status', entityType: 'Subscription', entityId: s.id, summary: `Subscription period ended → ${next}` });
    }
    const expired = await this.prisma.subscription.findMany({ where: { status: { in: ['GRACE', 'PAST_DUE'] }, graceEndsAt: { lt: now } } });
    for (const s of expired) {
      await this.prisma.subscription.update({ where: { id: s.id }, data: { status: 'EXPIRED' } });
      await this.audit.system(s.agencyId, { action: 'subscription.status', entityType: 'Subscription', entityId: s.id, summary: 'Grace period ended → EXPIRED (read-only)' });
    }
  }
}

@Controller('billing')
export class BillingController {
  constructor(private prisma: PrismaService, private billing: BillingService, private audit: AuditService) {}

  @Get()
  @AllowLapsedSubscription()
  async get(@CurrentCtx() ctx: Ctx) {
    const [subscription, plans, payments, usage] = await Promise.all([
      this.prisma.subscription.findUnique({ where: { agencyId: ctx.agencyId }, include: { plan: true } }),
      this.prisma.plan.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
      this.prisma.subscriptionPayment.findMany({ where: { agencyId: ctx.agencyId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      Promise.all([
        this.prisma.membership.count({ where: { agencyId: ctx.agencyId, status: { not: 'DEACTIVATED' } } }),
        this.prisma.branch.count({ where: { agencyId: ctx.agencyId } }),
        this.prisma.document.aggregate({ where: { agencyId: ctx.agencyId, deletedAt: null }, _sum: { size: true } }),
      ]),
    ]);
    return { subscription, plans, payments, usage: { users: usage[0], branches: usage[1], storageMb: Math.round((usage[2]._sum.size ?? 0) / 1048576) }, gateway: this.billing.gateway() ? 'paystack' : 'simulated' };
  }

  @Post('checkout')
  @AllowLapsedSubscription()
  @RequirePermissions('billing.manage')
  async checkout(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ planCode: z.string(), interval: z.enum(['MONTHLY', 'ANNUAL']) }))) b: { planCode: string; interval: BillingInterval }) {
    const plan = await this.prisma.plan.findUnique({ where: { code: b.planCode } });
    if (!plan?.isActive) throw new NotFoundException('Plan not found');
    const sub = await this.prisma.subscription.findUniqueOrThrow({ where: { agencyId: ctx.agencyId } });
    const amount = b.interval === 'ANNUAL' ? plan.priceAnnual : plan.priceMonthly;
    const reference = `TVSUB-${Date.now()}-${randomToken(4).replace(/[^A-Za-z0-9]/g, '')}`;
    const payment = await this.prisma.subscriptionPayment.create({ data: { agencyId: ctx.agencyId, subscriptionId: sub.id, planId: plan.id, interval: b.interval, amount, currency: plan.currency, provider: this.billing.gateway() ? 'paystack' : 'simulated', reference } });
    await this.audit.log(ctx, { action: 'subscription.checkout', entityType: 'Subscription', entityId: sub.id, summary: `Started checkout for ${plan.name} (${b.interval.toLowerCase()})` });
    const gw = this.billing.gateway();
    if (!gw) return { reference, simulated: true, amount: payment.amount, currency: plan.currency };
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    const init = await gw.initialize({ email: user.email, amountMinor: Math.round(Number(amount) * 100), currency: plan.currency, reference, callbackUrl: `${config().APP_URL}/settings/billing?reference=${reference}`, metadata: { kind: 'subscription', agencyId: ctx.agencyId, paymentId: payment.id } });
    return { reference, authorizationUrl: init.authorizationUrl };
  }

  /** Server-side verification — never trust a client-side "success" redirect alone. */
  @Post('verify')
  @AllowLapsedSubscription()
  @RequirePermissions('billing.manage')
  async verify(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ reference: z.string() }))) b: { reference: string }) {
    const p = await this.prisma.subscriptionPayment.findUnique({ where: { reference: b.reference } });
    if (!p || p.agencyId !== ctx.agencyId) throw new NotFoundException('Payment not found');
    if (p.status === 'SUCCESS') return { status: 'SUCCESS' };
    const gw = this.billing.gateway();
    if (!gw) {
      if (config().NODE_ENV === 'production') throw new BadRequestException('Payment gateway not configured');
      await this.billing.activate(p.id, { simulated: true });
      return { status: 'SUCCESS', simulated: true };
    }
    const v = await gw.verify(p.reference);
    if (v.status === 'success' && v.amountMinor >= Math.round(Number(p.amount) * 100) && v.currency === p.currency) {
      await this.billing.activate(p.id, v.raw);
      return { status: 'SUCCESS' };
    }
    if (v.status === 'failed') await this.prisma.subscriptionPayment.update({ where: { id: p.id }, data: { status: 'FAILED', failureReason: v.raw?.gateway_response } });
    return { status: v.status.toUpperCase() };
  }

  @Post('cancel')
  @AllowLapsedSubscription()
  @RequirePermissions('billing.manage')
  async cancel(@CurrentCtx() ctx: Ctx, @Body() b: { resume?: boolean }) {
    const s = await this.prisma.subscription.update({ where: { agencyId: ctx.agencyId }, data: { cancelAtPeriodEnd: !b?.resume } });
    await this.audit.log(ctx, { action: 'subscription.cancel', entityType: 'Subscription', entityId: s.id, summary: b?.resume ? 'Resumed subscription' : 'Subscription set to cancel at period end' });
    return s;
  }
}

/** Customers pay an agency invoice online; funds settle to the AGENCY's own Paystack account. */
@Controller('invoices')
export class InvoicePaymentLinkController {
  constructor(private prisma: PrismaService) {}

  @Post(':id/payment-link')
  @RequirePermissions('finance.manage')
  async link(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    const agency = await this.prisma.agency.findUniqueOrThrow({ where: { id: ctx.agencyId } });
    if (!agency.paymentProviderConfig) throw new BadRequestException('Connect your agency Paystack account in Settings → Payments first');
    const { secretKey } = JSON.parse(decrypt(agency.paymentProviderConfig));
    const inv = await this.prisma.invoice.findFirst({ where: { id, agencyId: ctx.agencyId }, include: { customer: true } });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status) || D(inv.balance).lte(0)) throw new BadRequestException('Invoice has no outstanding balance');
    if (!inv.customer.email) throw new BadRequestException('Customer needs an email address for online payment');
    const reference = `TVINV-${inv.number}-${randomToken(3).replace(/[^A-Za-z0-9]/g, '')}`;
    const init = await new PaystackGateway(secretKey).initialize({ email: inv.customer.email, amountMinor: Math.round(Number(inv.balance) * 100), currency: inv.currency, reference, callbackUrl: `${config().APP_URL}/paid`, metadata: { kind: 'invoice', agencyId: ctx.agencyId, invoiceId: inv.id } });
    return { url: init.authorizationUrl, reference };
  }
}

@Controller('webhooks')
export class WebhooksController {
  private log = new Logger('Webhooks');
  constructor(private prisma: PrismaService, private billing: BillingService, private receivables: ReceivablesService) {}

  private async once(provider: string, key: string, type: string, payload: any, fn: () => Promise<void>) {
    try {
      await this.prisma.webhookEvent.create({ data: { provider, eventKey: key, type, payload } });
    } catch {
      return; // duplicate delivery — already processed
    }
    try {
      await fn();
      await this.prisma.webhookEvent.update({ where: { provider_eventKey: { provider, eventKey: key } }, data: { processedAt: new Date() } });
    } catch (e: any) {
      this.log.error(`Webhook ${provider}/${key} failed: ${e.message}`);
      await this.prisma.webhookEvent.update({ where: { provider_eventKey: { provider, eventKey: key } }, data: { error: e.message } });
      throw e;
    }
  }

  /** Platform subscription payments. */
  @Public()
  @Post('paystack')
  @HttpCode(200)
  async paystack(@Req() req: Request & { rawBody?: Buffer }, @Headers('x-paystack-signature') sig: string) {
    const secret = config().PAYSTACK_SECRET_KEY;
    if (!secret || !req.rawBody || !safeEqualHex(hmacSha512Hex(secret, req.rawBody), sig)) throw new UnauthorizedException('Invalid signature');
    const evt = req.body;
    if (evt.event !== 'charge.success') return { ok: true };
    const reference = evt.data?.reference;
    await this.once('paystack', `${evt.event}:${reference}`, evt.event, evt, async () => {
      const p = await this.prisma.subscriptionPayment.findUnique({ where: { reference } });
      if (!p) return;
      const v = await this.billing.gateway()!.verify(reference);
      if (v.status === 'success' && v.amountMinor >= Math.round(Number(p.amount) * 100)) await this.billing.activate(p.id, v.raw);
    });
    return { ok: true };
  }

  /** Agency customer payments (signed with the agency's own key). */
  @Public()
  @Post('paystack/agency/:agencyId')
  @HttpCode(200)
  async agencyPaystack(@Param('agencyId') agencyId: string, @Req() req: Request & { rawBody?: Buffer }, @Headers('x-paystack-signature') sig: string) {
    const agency = await this.prisma.agency.findUnique({ where: { id: agencyId } });
    if (!agency?.paymentProviderConfig || !req.rawBody) throw new UnauthorizedException();
    const { secretKey } = JSON.parse(decrypt(agency.paymentProviderConfig));
    if (!safeEqualHex(hmacSha512Hex(secretKey, req.rawBody), sig)) throw new UnauthorizedException('Invalid signature');
    const evt = req.body;
    if (evt.event !== 'charge.success' || evt.data?.metadata?.kind !== 'invoice') return { ok: true };
    const reference = evt.data.reference;
    await this.once(`paystack:${agencyId}`, `${evt.event}:${reference}`, evt.event, evt, async () => {
      const v = await new PaystackGateway(secretKey).verify(reference);
      if (v.status !== 'success') return;
      const inv = await this.prisma.invoice.findFirst({ where: { id: evt.data.metadata.invoiceId, agencyId } });
      if (!inv) return;
      const reporting = agency.reportingCurrency;
      const ctx: Ctx = { userId: inv.createdById ?? '', agencyId, membershipId: '', roleKey: 'system', permissions: new Set(), branchId: null, reportingCurrency: reporting };
      const amount = v.amountMinor / 100;
      await this.receivables.recordPayment(ctx, {
        customerId: inv.customerId, bookingId: inv.bookingId, amount, currency: v.currency, fxRate: v.currency === reporting ? 1 : Number(inv.fxRate),
        method: 'CARD_ONLINE', reference, receivedAt: v.paidAt ?? new Date(), notes: 'Online payment via Paystack (verified by server)',
        idempotencyKey: `paystack:${reference}`, provider: 'paystack', providerRef: reference,
        allocations: [{ invoiceId: inv.id, amount: Math.min(amount, Number(inv.balance)) }], confirmPossibleDuplicate: true,
      });
    });
    return { ok: true };
  }
}

@Module({
  imports: [FinanceModule],
  controllers: [BillingController, WebhooksController, InvoicePaymentLinkController],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}

export type { Prisma };
