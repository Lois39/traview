import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import type { Prisma, ServiceType } from '@prisma/client';
import { z } from 'zod';
import { AuditService, NumberingService } from '../../common/audit.service';
import { Ctx, CurrentCtx, RequirePermissions } from '../../common/context';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { paged, V, zCurrency, zId, zMoney, zOptDate, zOptId, zOptStr, zStr } from '../../common/zod';
import { BookingsService } from '../bookings/bookings.service';
import { NotifierService } from '../communications/notifier.service';
import { IntelligenceService } from '../intelligence/engine.service';

const zService = z.enum(['FLIGHT', 'VISA', 'TOUR', 'OTHER']);
const zSource = z.enum(['WHATSAPP', 'INSTAGRAM', 'FACEBOOK', 'PHONE', 'REFERRAL', 'WALK_IN', 'EMAIL', 'WEBSITE', 'OTHER']);
const zStage = z.enum(['NEW', 'CONTACTED', 'REQUIREMENTS_COLLECTED', 'QUOTATION_IN_PREPARATION', 'QUOTATION_SENT', 'FOLLOW_UP_REQUIRED', 'CONVERTED', 'LOST']);

const enquirySchema = z.object({
  customerId: zId, serviceType: zService, source: zSource.default('OTHER'), title: zStr, requirements: zOptStr, destination: zOptStr,
  travelDate: zOptDate, returnDate: zOptDate, travellers: z.coerce.number().int().positive().nullish(), budgetAmount: zMoney.nullish(), budgetCurrency: zCurrency.nullish(),
  assignedToId: zOptId, followUpAt: zOptDate,
});

const zQItem = z.object({
  serviceType: zService, description: zStr, quantity: z.coerce.number().int().positive().default(1), unitPrice: zMoney, unitCost: zMoney.nullish(),
  supplierId: zOptId, details: z.record(z.any()).optional(),
});
const quotationSchema = z.object({
  customerId: zId, enquiryId: zOptId, currency: zCurrency, validUntil: zOptDate, title: zOptStr, notes: zOptStr, terms: zOptStr,
  discount: zMoney.optional(), taxTotal: zMoney.optional(), items: z.array(zQItem).min(1),
});

@Injectable()
export class SalesService {
  constructor(
    private prisma: PrismaService, private audit: AuditService, private numbers: NumberingService,
    private bookings: BookingsService, private notifier: NotifierService, private engine: IntelligenceService,
  ) {}

  // ───────────── Enquiries ─────────────
  async listEnquiries(ctx: Ctx, q: any) {
    const page = Number(q.page ?? 1), pageSize = Math.min(Number(q.pageSize ?? 50), 500);
    const where: Prisma.EnquiryWhereInput = {
      agencyId: ctx.agencyId, stage: q.stage || (q.open === 'true' ? { notIn: ['CONVERTED', 'LOST'] } : undefined), source: q.source || undefined,
      serviceType: q.serviceType || undefined, assignedToId: q.assignedToId || undefined, customerId: q.customerId || undefined,
      ...(q.from || q.to ? { createdAt: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { reference: { contains: q.q, mode: 'insensitive' } }, { customer: { OR: [{ firstName: { contains: q.q, mode: 'insensitive' } }, { lastName: { contains: q.q, mode: 'insensitive' } }] } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.enquiry.findMany({ where, include: { customer: { select: { id: true, firstName: true, lastName: true, phone: true } }, quotations: { select: { id: true, number: true, status: true, total: true, currency: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.enquiry.count({ where }),
    ]);
    return paged(items, total, page, pageSize);
  }

  async createEnquiry(ctx: Ctx, input: z.infer<typeof enquirySchema>) {
    if (!(await this.prisma.customer.findFirst({ where: { id: input.customerId, agencyId: ctx.agencyId } }))) throw new NotFoundException('Customer not found');
    await this.bookings.assertMember(ctx, input.assignedToId);
    const reference = await this.numbers.format(ctx.agencyId, 'enquiry', 'ENQ');
    const e = await this.prisma.enquiry.create({ data: { ...input, budgetAmount: input.budgetAmount != null ? D(input.budgetAmount).toFixed(2) : null, agencyId: ctx.agencyId, reference, assignedToId: input.assignedToId ?? ctx.userId, createdById: ctx.userId, followUpAt: input.followUpAt ?? new Date(Date.now() + 86_400_000) } });
    await this.audit.log(ctx, { action: 'enquiry.created', entityType: 'Enquiry', entityId: e.id, summary: `New ${input.serviceType.toLowerCase()} enquiry ${reference} via ${input.source.toLowerCase()}` });
    return e;
  }

  async updateEnquiry(ctx: Ctx, id: string, input: Partial<z.infer<typeof enquirySchema>> & { stage?: z.infer<typeof zStage>; lostReason?: string | null }) {
    const e = await this.prisma.enquiry.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!e) throw new NotFoundException('Enquiry not found');
    if (input.stage === 'LOST' && !input.lostReason && !e.lostReason) throw new BadRequestException('Give a reason when marking an enquiry lost');
    if (input.assignedToId) await this.bookings.assertMember(ctx, input.assignedToId);
    const u = await this.prisma.enquiry.update({
      where: { id },
      data: { ...input, budgetAmount: input.budgetAmount === undefined ? undefined : input.budgetAmount === null ? null : D(input.budgetAmount).toFixed(2), ...(input.stage && input.stage !== e.stage ? { stageChangedAt: new Date() } : {}) },
    });
    if (input.stage && input.stage !== e.stage) await this.audit.log(ctx, { action: 'enquiry.stage_changed', entityType: 'Enquiry', entityId: id, summary: `${e.reference}: ${e.stage} → ${input.stage}${input.lostReason ? ` (${input.lostReason})` : ''}` });
    await this.engine.evaluateAgencyRules(ctx.agencyId);
    return u;
  }

  async getEnquiry(ctx: Ctx, id: string) {
    const e = await this.prisma.enquiry.findFirst({ where: { id, agencyId: ctx.agencyId }, include: { customer: true, quotations: { include: { items: true } }, bookings: { select: { id: true, reference: true, title: true, serviceType: true } } } });
    if (!e) throw new NotFoundException('Enquiry not found');
    return e;
  }

  // ───────────── Quotations ─────────────
  private computeTotals(items: z.infer<typeof zQItem>[], discount = 0, tax = 0) {
    const subtotal = items.reduce((a, i) => a.plus(D(i.unitPrice).mul(i.quantity)), D(0));
    const cost = items.reduce((a, i) => a.plus(D(i.unitCost ?? 0).mul(i.quantity)), D(0));
    return { subtotal: subtotal.toFixed(2), discount: D(discount).toFixed(2), taxTotal: D(tax).toFixed(2), total: subtotal.minus(discount).plus(tax).toFixed(2), estimatedCost: cost.toFixed(2) };
  }

  async createQuotation(ctx: Ctx, input: z.infer<typeof quotationSchema>) {
    if (!(await this.prisma.customer.findFirst({ where: { id: input.customerId, agencyId: ctx.agencyId } }))) throw new NotFoundException('Customer not found');
    if (input.enquiryId && !(await this.prisma.enquiry.findFirst({ where: { id: input.enquiryId, agencyId: ctx.agencyId, customerId: input.customerId } }))) throw new BadRequestException('Enquiry not found for this customer');
    const settings = ((await this.prisma.agency.findUniqueOrThrow({ where: { id: ctx.agencyId }, select: { settings: true } })).settings ?? {}) as any;
    const number = await this.numbers.format(ctx.agencyId, 'quotation', settings?.numbering?.quotation || 'QT');
    const q = await this.prisma.quotation.create({
      data: {
        agencyId: ctx.agencyId, number, customerId: input.customerId, enquiryId: input.enquiryId ?? null, currency: input.currency,
        validUntil: input.validUntil ?? new Date(Date.now() + (settings?.quotation?.validityDays ?? 3) * 86_400_000), title: input.title, notes: input.notes,
        terms: input.terms ?? settings?.quotation?.terms ?? null, createdById: ctx.userId, ...this.computeTotals(input.items, input.discount, input.taxTotal),
        items: { create: input.items.map((i, idx) => ({ ...i, unitPrice: D(i.unitPrice).toFixed(2), unitCost: i.unitCost != null ? D(i.unitCost).toFixed(2) : null, details: i.details ?? {}, sortOrder: idx })) },
      },
      include: { items: true },
    });
    if (input.enquiryId) await this.prisma.enquiry.update({ where: { id: input.enquiryId }, data: { stage: 'QUOTATION_IN_PREPARATION', stageChangedAt: new Date() } });
    await this.audit.log(ctx, { action: 'quotation.created', entityType: 'Quotation', entityId: q.id, summary: `Created quotation ${number} (${input.currency} ${q.total})` });
    return q;
  }

  async updateQuotation(ctx: Ctx, id: string, input: Partial<z.infer<typeof quotationSchema>>) {
    const q = await this.getQuotationRow(ctx, id);
    if (!['DRAFT', 'SENT'].includes(q.status)) throw new BadRequestException('Only draft or sent quotations can be edited');
    await this.prisma.$transaction(async (tx) => {
      const data: Prisma.QuotationUpdateInput = { validUntil: input.validUntil, title: input.title, notes: input.notes, terms: input.terms, currency: input.currency };
      if (input.items) {
        await tx.quotationItem.deleteMany({ where: { quotationId: id } });
        Object.assign(data, this.computeTotals(input.items, input.discount ?? Number(q.discount), input.taxTotal ?? Number(q.taxTotal)), {
          items: { create: input.items.map((i, idx) => ({ ...i, unitPrice: D(i.unitPrice).toFixed(2), unitCost: i.unitCost != null ? D(i.unitCost).toFixed(2) : null, details: i.details ?? {}, sortOrder: idx })) },
        });
      }
      await tx.quotation.update({ where: { id }, data });
    });
    await this.audit.log(ctx, { action: 'quotation.updated', entityType: 'Quotation', entityId: id, summary: `Updated quotation ${q.number}` });
    return this.getQuotation(ctx, id);
  }

  private async getQuotationRow(ctx: Ctx, id: string) {
    const q = await this.prisma.quotation.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!q) throw new NotFoundException('Quotation not found');
    return q;
  }

  async getQuotation(ctx: Ctx, id: string) {
    const q = await this.prisma.quotation.findFirst({ where: { id, agencyId: ctx.agencyId }, include: { items: { orderBy: { sortOrder: 'asc' } }, customer: true, enquiry: true, bookings: { select: { id: true, reference: true, title: true, serviceType: true } } } });
    if (!q) throw new NotFoundException('Quotation not found');
    const margin = D(q.total).minus(q.estimatedCost);
    return { ...q, estimatedMargin: margin.toFixed(2) };
  }

  async listQuotations(ctx: Ctx, q: any) {
    const page = Number(q.page ?? 1), pageSize = Math.min(Number(q.pageSize ?? 25), 200);
    const where: Prisma.QuotationWhereInput = { agencyId: ctx.agencyId, status: q.status || undefined, customerId: q.customerId || undefined, enquiryId: q.enquiryId || undefined, ...(q.q ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { title: { contains: q.q, mode: 'insensitive' } }] } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.quotation.findMany({ where, include: { customer: { select: { id: true, firstName: true, lastName: true } }, bookings: { select: { id: true, reference: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.quotation.count({ where }),
    ]);
    return paged(items, total, page, pageSize);
  }

  async sendQuotation(ctx: Ctx, id: string, channels?: ('EMAIL' | 'SMS')[]) {
    const q = await this.getQuotationRow(ctx, id);
    if (!['DRAFT', 'SENT'].includes(q.status)) throw new BadRequestException('Quotation is no longer open');
    await this.prisma.quotation.update({ where: { id }, data: { status: 'SENT', sentAt: new Date() } });
    if (q.enquiryId) await this.prisma.enquiry.update({ where: { id: q.enquiryId }, data: { stage: 'QUOTATION_SENT', stageChangedAt: new Date(), followUpAt: new Date(Date.now() + 2 * 86_400_000) } });
    const comms = await this.notifier.trigger(ctx.agencyId, 'quotation.sent', { quotationId: id, actorId: ctx.userId, manual: true, channels: channels ?? ['EMAIL'] });
    await this.audit.log(ctx, { action: 'quotation.sent', entityType: 'Quotation', entityId: id, summary: `Sent quotation ${q.number} to customer` });
    return { ok: true, communications: comms };
  }

  async respond(ctx: Ctx, id: string, accepted: boolean, reason?: string) {
    const q = await this.getQuotationRow(ctx, id);
    if (!['SENT', 'DRAFT'].includes(q.status)) throw new BadRequestException('Quotation has already been answered');
    await this.prisma.quotation.update({ where: { id }, data: { status: accepted ? 'ACCEPTED' : 'REJECTED', respondedAt: new Date(), rejectionReason: accepted ? null : reason ?? null } });
    if (q.enquiryId && !accepted) await this.prisma.enquiry.update({ where: { id: q.enquiryId }, data: { stage: 'FOLLOW_UP_REQUIRED', stageChangedAt: new Date() } });
    await this.audit.log(ctx, { action: accepted ? 'quotation.accepted' : 'quotation.rejected', entityType: 'Quotation', entityId: id, summary: `Customer ${accepted ? 'accepted' : 'rejected'} quotation ${q.number}${reason ? `: ${reason}` : ''}` });
    await this.engine.evaluateAgencyRules(ctx.agencyId);
  }

  /** Convert an accepted quotation into bookings — one per service type, grouped under a trip. */
  async convert(ctx: Ctx, id: string, input: { assignedToId?: string | null; fxRate?: number | null; visa?: any; flight?: any; tour?: any }) {
    const q = await this.prisma.quotation.findFirst({ where: { id, agencyId: ctx.agencyId }, include: { items: { orderBy: { sortOrder: 'asc' } }, bookings: true, enquiry: true, customer: true } });
    if (!q) throw new NotFoundException('Quotation not found');
    if (q.bookings.length) throw new BadRequestException('This quotation has already been converted');
    if (q.status === 'REJECTED' || q.status === 'EXPIRED') throw new BadRequestException(`Quotation is ${q.status.toLowerCase()}`);
    const groups = new Map<ServiceType, typeof q.items>();
    for (const i of q.items) groups.set(i.serviceType, [...(groups.get(i.serviceType) ?? []), i]);
    // Discount is shared proportionally so booking prices add up to the accepted total.
    const factor = D(q.subtotal).gt(0) ? D(q.total).div(q.subtotal) : D(1);

    const created = await this.prisma.$transaction(async (tx) => {
      if (q.status !== 'ACCEPTED') await tx.quotation.update({ where: { id }, data: { status: 'ACCEPTED', respondedAt: new Date() } });
      let tripId: string | null = q.tripId ?? q.enquiry?.tripId ?? null;
      if (!tripId && groups.size > 1) {
        const tref = await this.numbers.format(ctx.agencyId, 'trip', 'TRIP', tx);
        tripId = (await tx.trip.create({ data: { agencyId: ctx.agencyId, reference: tref, customerId: q.customerId, name: q.title ?? `Trip for ${q.customer.firstName} ${q.customer.lastName}`, startDate: q.enquiry?.travelDate ?? null, destination: q.enquiry?.destination ?? null } })).id;
      }
      const out = [];
      for (const [serviceType, items] of groups) {
        const det = (items[0].details ?? {}) as any;
        const b = await this.bookings.create(ctx, {
          customerId: q.customerId, serviceType, assignedToId: input.assignedToId ?? q.enquiry?.assignedToId ?? ctx.userId, currency: q.currency, fxRate: input.fxRate,
          tripId, enquiryId: q.enquiryId, quotationId: q.id, startDate: q.enquiry?.travelDate ?? null, endDate: q.enquiry?.returnDate ?? null,
          title: groups.size === 1 ? q.title : null,
          items: items.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: Number(D(i.unitPrice).mul(factor).toDecimalPlaces(2)), estimatedUnitCost: i.unitCost ? Number(i.unitCost) : null, supplierId: i.supplierId })),
          flight: serviceType === 'FLIGHT' ? { airline: det.airline, travelClass: det.class, ...(input.flight ?? {}) } : undefined,
          visa: serviceType === 'VISA' ? { destinationCountry: input.visa?.destinationCountry ?? det.country ?? q.enquiry?.destination ?? 'Unspecified', visaCategory: input.visa?.visaCategory ?? det.category ?? 'Tourist', intendedTravelDate: q.enquiry?.travelDate ?? null, ...(input.visa ?? {}) } : undefined,
          tour: serviceType === 'TOUR' ? { packageId: det.packageId ?? null, destination: q.enquiry?.destination, departureDate: q.enquiry?.travelDate, returnDate: q.enquiry?.returnDate, participants: items[0].quantity, ...(input.tour ?? {}) } : undefined,
        }, tx);
        out.push(b);
      }
      if (q.enquiryId) await tx.enquiry.update({ where: { id: q.enquiryId }, data: { stage: 'CONVERTED', stageChangedAt: new Date(), tripId } });
      await this.audit.log(ctx, { action: 'quotation.converted', entityType: 'Quotation', entityId: id, summary: `Converted quotation ${q.number} into ${out.length} booking(s): ${out.map((b) => b.reference).join(', ')}` }, tx);
      return out;
    });
    for (const b of created) await this.engine.evaluateBooking(ctx.agencyId, b.id);
    await this.engine.evaluateAgencyRules(ctx.agencyId);
    return created;
  }
}

@Controller('enquiries')
export class EnquiriesController {
  constructor(private svc: SalesService) {}

  @Get()
  @RequirePermissions('enquiries.view')
  list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    return this.svc.listEnquiries(ctx, q);
  }
  @Get(':id')
  @RequirePermissions('enquiries.view')
  get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.getEnquiry(ctx, id);
  }
  @Post()
  @RequirePermissions('enquiries.manage')
  create(@CurrentCtx() ctx: Ctx, @Body(V(enquirySchema)) b: any) {
    return this.svc.createEnquiry(ctx, b);
  }
  @Patch(':id')
  @RequirePermissions('enquiries.manage')
  update(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(enquirySchema.partial().extend({ stage: zStage.optional(), lostReason: zOptStr }))) b: any) {
    return this.svc.updateEnquiry(ctx, id, b);
  }
}

@Controller('quotations')
export class QuotationsController {
  constructor(private svc: SalesService) {}

  @Get()
  @RequirePermissions('quotations.view')
  list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    return this.svc.listQuotations(ctx, q);
  }
  @Get(':id')
  @RequirePermissions('quotations.view')
  get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.getQuotation(ctx, id);
  }
  @Post()
  @RequirePermissions('quotations.manage')
  create(@CurrentCtx() ctx: Ctx, @Body(V(quotationSchema)) b: any) {
    return this.svc.createQuotation(ctx, b);
  }
  @Patch(':id')
  @RequirePermissions('quotations.manage')
  update(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(quotationSchema.partial())) b: any) {
    return this.svc.updateQuotation(ctx, id, b);
  }
  @Post(':id/send')
  @RequirePermissions('quotations.manage')
  send(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body() b: { channels?: ('EMAIL' | 'SMS')[] }) {
    return this.svc.sendQuotation(ctx, id, b?.channels);
  }
  @Post(':id/accept')
  @RequirePermissions('quotations.manage')
  accept(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.respond(ctx, id, true);
  }
  @Post(':id/reject')
  @RequirePermissions('quotations.manage')
  reject(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body() b: { reason?: string }) {
    return this.svc.respond(ctx, id, false, b?.reason);
  }
  @Post(':id/convert')
  @RequirePermissions('bookings.manage')
  convert(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body() b: any) {
    return this.svc.convert(ctx, id, b ?? {});
  }
}
