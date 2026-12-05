import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, ServiceType } from '@prisma/client';
import { AuditService, NumberingService } from '../../common/audit.service';
import { assertCan, can, Ctx } from '../../common/context';
import { D, r2 } from '../../common/money';
import { PrismaService, Tx } from '../../common/prisma.service';
import { NotifierService } from '../communications/notifier.service';
import { IntelligenceService } from '../intelligence/engine.service';
import { requireRate } from '../finance/receivables.service';
import { DEFAULT_VISA_CHECKLIST, stageDef, stageIndex, WORKFLOWS, workflowsWithLabels } from './workflows';

export interface ItemInput { description: string; quantity: number; unitPrice: number; estimatedUnitCost?: number | null; supplierId?: string | null }
export interface TravellerInput {
  id?: string; customerId?: string | null; type?: 'ADULT' | 'CHILD' | 'INFANT'; title?: string | null; firstName: string; lastName: string;
  dateOfBirth?: Date | null; passportNumber?: string | null; passportExpiry?: Date | null; nationality?: string | null; ticketNumber?: string | null; isLead?: boolean; notes?: string | null;
}
export interface SegmentInput { origin: string; destination: string; departureAt: Date; arrivalAt?: Date | null; airline?: string | null; flightNumber?: string | null }
export interface FlightInput {
  tripType?: 'ONE_WAY' | 'RETURN' | 'MULTI_CITY'; airline?: string | null; travelClass?: string | null; pnr?: string | null; supplierReference?: string | null;
  fareBasis?: string | null; baggage?: string | null; ticketingDeadline?: Date | null; changeNotes?: string | null; segments?: SegmentInput[];
}
export interface VisaInput {
  destinationCountry: string; visaCategory: string; purpose?: string | null; applicationRef?: string | null; intendedTravelDate?: Date | null;
  submissionDeadline?: Date | null; appointmentAt?: Date | null; appointmentLocation?: string | null;
}
export interface TourInput {
  packageId?: string | null; destination?: string | null; departureDate?: Date | null; returnDate?: Date | null; participants?: number;
  accommodation?: string | null; roomType?: string | null; activities?: string | null; specialRequests?: string | null; coordinatorId?: string | null;
}
export interface CreateBookingInput {
  customerId: string; serviceType: ServiceType; title?: string | null; assignedToId?: string | null; branchId?: string | null;
  currency?: string; fxRate?: number | null; tripId?: string | null; newTripName?: string | null; enquiryId?: string | null; quotationId?: string | null;
  startDate?: Date | null; endDate?: Date | null; deadline?: Date | null; notes?: string | null; noSupplierCost?: boolean; draft?: boolean;
  items?: ItemInput[]; travellers?: TravellerInput[]; flight?: FlightInput; visa?: VisaInput; tour?: TourInput;
}

const BOOKING_DETAIL_INCLUDE = {
  customer: true,
  trip: true,
  items: { orderBy: { sortOrder: 'asc' } },
  travellers: { orderBy: [{ isLead: 'desc' }, { lastName: 'asc' }] },
  flight: true,
  segments: { orderBy: { sortOrder: 'asc' } },
  visa: true,
  checklist: { orderBy: { sortOrder: 'asc' } },
  tour: { include: { package: true } },
  events: { orderBy: { createdAt: 'desc' }, take: 200 },
  issues: { orderBy: [{ status: 'asc' }, { severity: 'asc' }], include: { events: { orderBy: { createdAt: 'desc' }, take: 20 } } },
  tasks: { orderBy: [{ status: 'asc' }, { dueAt: 'asc' }] },
  documents: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } },
  communications: { orderBy: { queuedAt: 'desc' }, take: 100 },
  quotation: { select: { id: true, number: true } },
  enquiry: { select: { id: true, reference: true, source: true } },
} satisfies Prisma.BookingInclude;

@Injectable()
export class BookingsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private numbers: NumberingService,
    private engine: IntelligenceService,
    private notifier: NotifierService,
  ) {}

  private async settings(agencyId: string) {
    return ((await this.prisma.agency.findUniqueOrThrow({ where: { id: agencyId }, select: { settings: true } })).settings ?? {}) as any;
  }

  private event(tx: Tx | PrismaService, ctx: Ctx, bookingId: string, type: string, message: string, data?: any) {
    return tx.bookingEvent.create({ data: { agencyId: ctx.agencyId, bookingId, type, message, data, actorId: ctx.userId } });
  }

  async assertMember(ctx: Ctx, userId?: string | null) {
    if (!userId) return;
    const m = await this.prisma.membership.findFirst({ where: { agencyId: ctx.agencyId, userId, status: 'ACTIVE' } });
    if (!m) throw new BadRequestException('Assignee is not an active member of this agency');
  }

  async getRow(ctx: Ctx, id: string) {
    const b = await this.prisma.booking.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!b) throw new NotFoundException('Booking not found');
    if (!can(ctx, 'bookings.view_all') && b.assignedToId !== ctx.userId && b.createdById !== ctx.userId) throw new ForbiddenException('This booking is not assigned to you');
    return b;
  }

  private itemsData(items: ItemInput[], agencyId: string) {
    return items.map((i, idx) => ({
      agencyId, description: i.description, quantity: i.quantity, unitPrice: D(i.unitPrice).toFixed(2),
      estimatedUnitCost: i.estimatedUnitCost != null ? D(i.estimatedUnitCost).toFixed(2) : null, supplierId: i.supplierId ?? null, sortOrder: idx,
    }));
  }
  private totals(items: ItemInput[]) {
    return {
      sellingPrice: items.reduce((a, i) => a.plus(D(i.unitPrice).mul(i.quantity)), D(0)).toFixed(2),
      estimatedCost: items.reduce((a, i) => a.plus(D(i.estimatedUnitCost ?? 0).mul(i.quantity)), D(0)).toFixed(2),
    };
  }

  async create(ctx: Ctx, input: CreateBookingInput, tx?: Tx) {
    const customer = await (tx ?? this.prisma).customer.findFirst({ where: { id: input.customerId, agencyId: ctx.agencyId } });
    if (!customer) throw new NotFoundException('Customer not found');
    await this.assertMember(ctx, input.assignedToId);
    const settings = await this.settings(ctx.agencyId);
    const currency = (input.currency ?? ctx.reportingCurrency).toUpperCase();
    const fxRate = requireRate(currency, ctx.reportingCurrency, input.fxRate);
    let items = input.items ?? [];

    let pkg = null;
    if (input.serviceType === 'TOUR' && input.tour?.packageId) {
      pkg = await (tx ?? this.prisma).tourPackage.findFirst({ where: { id: input.tour.packageId, agencyId: ctx.agencyId } });
      if (!pkg) throw new NotFoundException('Tour package not found');
      const participants = input.tour.participants ?? Math.max(1, input.travellers?.length ?? 1);
      if (pkg.capacity) {
        const booked = await (tx ?? this.prisma).tourDetails.aggregate({ where: { packageId: pkg.id, booking: { lifecycleStatus: { in: ['ACTIVE', 'COMPLETED', 'DRAFT'] } } }, _sum: { participants: true } });
        const remaining = pkg.capacity - (booked._sum.participants ?? 0);
        if (participants > remaining) throw new BadRequestException(`Only ${remaining} place(s) left on ${pkg.name}`);
      }
      if (!items.length) items = [{ description: `${pkg.name} (${pkg.durationDays} days)`, quantity: participants, unitPrice: Number(pkg.pricePerPerson), estimatedUnitCost: pkg.costPerPerson ? Number(pkg.costPerPerson) : null, supplierId: pkg.supplierId }];
    }
    const t = this.totals(items);
    const wf = WORKFLOWS[input.serviceType];
    const segments = input.flight?.segments ?? [];
    const startDate = input.startDate ?? (segments.length ? segments.map((s) => s.departureAt).sort((a, b) => +a - +b)[0] : null) ?? input.tour?.departureDate ?? pkg?.startDate ?? input.visa?.intendedTravelDate ?? null;
    const title = input.title?.trim() || this.autoTitle(input, segments, pkg?.name);

    const run = async (db: Tx) => {
      let tripId = input.tripId ?? null;
      if (!tripId && input.newTripName) {
        const tref = await this.numbers.format(ctx.agencyId, 'trip', 'TRIP', db);
        tripId = (await db.trip.create({ data: { agencyId: ctx.agencyId, reference: tref, customerId: input.customerId, name: input.newTripName, startDate } })).id;
      } else if (tripId && !(await db.trip.findFirst({ where: { id: tripId, agencyId: ctx.agencyId, customerId: input.customerId } }))) {
        throw new BadRequestException('Trip not found for this customer');
      }
      const reference = await this.numbers.format(ctx.agencyId, 'booking', settings?.numbering?.booking || 'BK', db);
      let checklist: { name: string; required: boolean }[] = [];
      if (input.serviceType === 'VISA' && input.visa) {
        const tpl = await db.visaRequirementTemplate.findFirst({ where: { agencyId: ctx.agencyId, country: { equals: input.visa.destinationCountry, mode: 'insensitive' }, category: { equals: input.visa.visaCategory, mode: 'insensitive' } } });
        checklist = tpl ? (tpl.items as any[]) : DEFAULT_VISA_CHECKLIST;
      }
      const b = await db.booking.create({
        data: {
          agencyId: ctx.agencyId, reference, customerId: input.customerId, tripId, enquiryId: input.enquiryId ?? null, quotationId: input.quotationId ?? null,
          branchId: input.branchId ?? ctx.branchId, serviceType: input.serviceType, title, assignedToId: input.assignedToId ?? ctx.userId, currency,
          fxRate: D(fxRate).toFixed(8), sellingPrice: t.sellingPrice, estimatedCost: t.estimatedCost, noSupplierCost: !!input.noSupplierCost,
          startDate, endDate: input.endDate ?? input.tour?.returnDate ?? null, deadline: input.deadline ?? input.visa?.submissionDeadline ?? input.flight?.ticketingDeadline ?? null,
          notes: input.notes ?? null, lifecycleStatus: input.draft ? 'DRAFT' : 'ACTIVE', serviceStatus: wf.initial,
          documentationStatus: input.serviceType === 'VISA' ? 'MISSING' : 'NOT_REQUIRED', createdById: ctx.userId,
          items: { create: this.itemsData(items, ctx.agencyId) },
          travellers: { create: (input.travellers?.length ? input.travellers : [{ firstName: customer.firstName, lastName: customer.lastName, customerId: customer.id, passportNumber: customer.passportNumber, passportExpiry: customer.passportExpiry, nationality: customer.nationality, dateOfBirth: customer.dateOfBirth, isLead: true, title: customer.title }]).map((tr) => ({ ...this.travellerData(tr), agencyId: ctx.agencyId })) },
          ...(input.serviceType === 'FLIGHT' ? {
            flight: { create: { agencyId: ctx.agencyId, tripType: input.flight?.tripType ?? 'RETURN', airline: input.flight?.airline, travelClass: input.flight?.travelClass ?? 'ECONOMY', pnr: input.flight?.pnr, supplierReference: input.flight?.supplierReference, fareBasis: input.flight?.fareBasis, baggage: input.flight?.baggage, ticketingDeadline: input.flight?.ticketingDeadline } },
            segments: { create: segments.map((s, i) => ({ ...s, agencyId: ctx.agencyId, sortOrder: i, origin: s.origin.toUpperCase(), destination: s.destination.toUpperCase() })) },
          } : {}),
          ...(input.serviceType === 'VISA' && input.visa ? {
            visa: { create: { agencyId: ctx.agencyId, ...input.visa } },
            checklist: { create: checklist.map((c, i) => ({ agencyId: ctx.agencyId, name: c.name, required: c.required, sortOrder: i })) },
          } : {}),
          ...(input.serviceType === 'TOUR' ? {
            tour: { create: { agencyId: ctx.agencyId, packageId: pkg?.id ?? null, destination: input.tour?.destination ?? pkg?.destination ?? null, departureDate: input.tour?.departureDate ?? pkg?.startDate ?? null, returnDate: input.tour?.returnDate ?? pkg?.endDate ?? null, participants: input.tour?.participants ?? Math.max(1, input.travellers?.length ?? 1), accommodation: input.tour?.accommodation ?? pkg?.accommodation ?? null, roomType: input.tour?.roomType, activities: input.tour?.activities, specialRequests: input.tour?.specialRequests, coordinatorId: input.tour?.coordinatorId ?? pkg?.coordinatorId ?? null } },
          } : {}),
        },
      });
      if (input.enquiryId) await db.enquiry.updateMany({ where: { id: input.enquiryId, agencyId: ctx.agencyId }, data: { stage: 'CONVERTED', stageChangedAt: new Date(), tripId } });
      await this.event(db, ctx, b.id, 'CREATED', `Booking ${reference} created${input.quotationId ? ' from quotation' : ''}`);
      await this.audit.log(ctx, { action: 'booking.created', entityType: 'Booking', entityId: b.id, summary: `Created ${input.serviceType.toLowerCase()} booking ${reference} — ${title}` }, db);
      return b;
    };
    const booking = tx ? await run(tx) : await this.prisma.$transaction(run);
    if (!tx) await this.engine.evaluateBooking(ctx.agencyId, booking.id);
    return booking;
  }

  private autoTitle(input: CreateBookingInput, segments: SegmentInput[], pkgName?: string) {
    if (input.serviceType === 'FLIGHT' && segments.length) {
      const first = segments[0];
      const ret = input.flight?.tripType === 'RETURN' ? ' (return)' : '';
      return `Flight ${first.origin.toUpperCase()} → ${segments[input.flight?.tripType === 'RETURN' ? 0 : segments.length - 1].destination.toUpperCase()}${ret}`;
    }
    if (input.serviceType === 'VISA' && input.visa) return `${input.visa.destinationCountry} ${input.visa.visaCategory} visa`;
    if (input.serviceType === 'TOUR') return pkgName ?? `Tour${input.tour?.destination ? ` — ${input.tour.destination}` : ''}`;
    return 'Travel service';
  }

  private travellerData(t: TravellerInput) {
    return {
      customerId: t.customerId ?? null, type: t.type ?? 'ADULT', title: t.title ?? null, firstName: t.firstName, lastName: t.lastName,
      dateOfBirth: t.dateOfBirth ?? null, passportNumber: t.passportNumber?.toUpperCase() ?? null, passportExpiry: t.passportExpiry ?? null,
      nationality: t.nationality ?? null, ticketNumber: t.ticketNumber ?? null, isLead: !!t.isLead, notes: t.notes ?? null,
    };
  }

  // ───────────────────────── Queries ─────────────────────────

  async list(ctx: Ctx, q: any) {
    const page = Number(q.page ?? 1), pageSize = Math.min(Number(q.pageSize ?? 25), 200);
    const where: Prisma.BookingWhereInput = {
      agencyId: ctx.agencyId,
      serviceType: q.serviceType || undefined,
      lifecycleStatus: q.lifecycleStatus ? q.lifecycleStatus : q.includeClosed === 'true' ? undefined : { in: ['DRAFT', 'ACTIVE', 'COMPLETED'] },
      healthState: q.healthState || undefined,
      paymentStatus: q.paymentStatus || undefined,
      serviceStatus: q.serviceStatus || undefined,
      assignedToId: q.assignedToId === 'unassigned' ? null : q.assignedToId || undefined,
      customerId: q.customerId || undefined,
      branchId: q.branchId || undefined,
      tripId: q.tripId || undefined,
      ...(q.departureFrom || q.departureTo ? { startDate: { gte: q.departureFrom ? new Date(q.departureFrom) : undefined, lte: q.departureTo ? new Date(q.departureTo) : undefined } } : {}),
      ...(q.q ? { OR: [
        { reference: { contains: q.q, mode: 'insensitive' } }, { title: { contains: q.q, mode: 'insensitive' } },
        { flight: { pnr: { contains: q.q, mode: 'insensitive' } } },
        { customer: { OR: [{ firstName: { contains: q.q, mode: 'insensitive' } }, { lastName: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }] } },
        { travellers: { some: { OR: [{ lastName: { contains: q.q, mode: 'insensitive' } }, { ticketNumber: { contains: q.q } }] } } },
      ] } : {}),
      ...(!can(ctx, 'bookings.view_all') ? { AND: [{ OR: [{ assignedToId: ctx.userId }, { createdById: ctx.userId }] }] } : {}),
      ...(q.financialOpen === 'true' ? { financialClosedAt: null, lifecycleStatus: 'COMPLETED' } : {}),
    };
    const orderBy: Prisma.BookingOrderByWithRelationInput[] =
      q.sort === 'departure' ? [{ startDate: 'asc' }] : q.sort === 'health' ? [{ healthScore: 'desc' }, { startDate: 'asc' }] : [{ createdAt: 'desc' }];
    const [items, total] = await Promise.all([
      this.prisma.booking.findMany({
        where, orderBy, skip: (page - 1) * pageSize, take: pageSize,
        include: {
          customer: { select: { id: true, firstName: true, lastName: true, companyName: true, type: true, phone: true } },
          flight: { select: { pnr: true, airline: true, ticketStatus: true, confirmationStatus: true, ticketingDeadline: true } },
          segments: { orderBy: { sortOrder: 'asc' }, select: { origin: true, destination: true, departureAt: true } },
          visa: { select: { destinationCountry: true, visaCategory: true, submissionDeadline: true, appointmentAt: true, decision: true } },
          tour: { select: { destination: true, departureDate: true, participants: true, package: { select: { name: true } } } },
          _count: { select: { issues: { where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }, travellers: true } },
        },
      }),
      this.prisma.booking.count({ where }),
    ]);
    const memberIds = [...new Set(items.map((i) => i.assignedToId).filter(Boolean))] as string[];
    const users = memberIds.length ? await this.prisma.user.findMany({ where: { id: { in: memberIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
    return {
      items: items.map((i) => ({ ...i, assignedTo: users.find((u) => u.id === i.assignedToId) ?? null })),
      total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async detail(ctx: Ctx, id: string) {
    await this.getRow(ctx, id);
    const b = await this.prisma.booking.findFirstOrThrow({ where: { id, agencyId: ctx.agencyId }, include: BOOKING_DETAIL_INCLUDE });
    const settings = await this.settings(ctx.agencyId);
    const userIds = [...new Set([b.assignedToId, b.createdById, ...b.events.map((e) => e.actorId), ...b.tasks.map((t) => t.assignedToId), ...b.issues.map((i) => i.assignedToId)].filter(Boolean))] as string[];
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } });
    let finance = null;
    let financeRecords = null;
    if (can(ctx, 'finance.view')) {
      const snap = await this.engine.loadSnapshot(ctx.agencyId, id);
      finance = snap!.snapshot.finance;
      const [payments, bills, expenses, refunds, invoices] = await Promise.all([
        this.prisma.payment.findMany({ where: { agencyId: ctx.agencyId, OR: [{ bookingId: id }, { allocations: { some: { reversedAt: null, invoice: { bookingId: id } } } }] }, orderBy: { receivedAt: 'desc' } }),
        this.prisma.supplierBill.findMany({ where: { agencyId: ctx.agencyId, bookingId: id }, include: { supplier: { select: { id: true, name: true } }, payments: { orderBy: { paidAt: 'desc' } } }, orderBy: { createdAt: 'asc' } }),
        this.prisma.expense.findMany({ where: { agencyId: ctx.agencyId, bookingId: id }, orderBy: { expenseDate: 'desc' } }),
        this.prisma.refund.findMany({ where: { agencyId: ctx.agencyId, bookingId: id }, orderBy: { createdAt: 'desc' } }),
        this.prisma.invoice.findMany({ where: { agencyId: ctx.agencyId, bookingId: id }, orderBy: { createdAt: 'asc' } }),
      ]);
      financeRecords = { payments, bills, expenses, refunds, invoices };
    }
    const workflow = (workflowsWithLabels(settings) as any)[b.serviceType];
    return { ...b, users, finance, financeRecords, workflow, closure: await this.closureCheck(ctx, id) };
  }

  // ───────────────────────── Updates ─────────────────────────

  async update(ctx: Ctx, id: string, input: Partial<CreateBookingInput>) {
    const before = await this.getRow(ctx, id);
    if (before.financialClosedAt) throw new BadRequestException('This booking is financially closed');
    if (input.assignedToId !== undefined) await this.assertMember(ctx, input.assignedToId);
    const data: Prisma.BookingUpdateInput = {
      title: input.title ?? undefined, notes: input.notes, startDate: input.startDate, endDate: input.endDate, deadline: input.deadline,
      noSupplierCost: input.noSupplierCost, branch: input.branchId !== undefined ? (input.branchId ? { connect: { id: input.branchId } } : { disconnect: true }) : undefined,
    };
    if (input.currency || input.fxRate) {
      const currency = (input.currency ?? before.currency).toUpperCase();
      const invoiced = await this.prisma.invoice.count({ where: { bookingId: id, status: { not: 'VOID' } } });
      if (invoiced && currency !== before.currency) throw new BadRequestException('Currency cannot change after invoicing');
      data.currency = currency;
      data.fxRate = D(requireRate(currency, ctx.reportingCurrency, input.fxRate ?? (currency === before.currency ? Number(before.fxRate) : null))).toFixed(8);
    }
    await this.prisma.$transaction(async (tx) => {
      if (input.items) {
        const t = this.totals(input.items);
        await tx.bookingItem.deleteMany({ where: { bookingId: id } });
        await tx.bookingItem.createMany({ data: this.itemsData(input.items, ctx.agencyId).map((i) => ({ ...i, bookingId: id })) });
        Object.assign(data, t);
        if (!D(t.sellingPrice).eq(D(before.sellingPrice))) await this.event(tx, ctx, id, 'PRICE', `Selling price changed from ${before.currency} ${D(before.sellingPrice).toFixed(2)} to ${D(t.sellingPrice).toFixed(2)}`);
      }
      if (input.assignedToId !== undefined && input.assignedToId !== before.assignedToId) {
        data.assignedToId = input.assignedToId;
        await this.event(tx, ctx, id, 'ASSIGNED', `Booking reassigned`, { from: before.assignedToId, to: input.assignedToId });
        await tx.issue.updateMany({ where: { bookingId: id, status: { in: ['OPEN', 'IN_PROGRESS'] }, assignedToId: before.assignedToId }, data: { assignedToId: input.assignedToId } });
        if (input.assignedToId && input.assignedToId !== ctx.userId) await tx.notification.create({ data: { agencyId: ctx.agencyId, userId: input.assignedToId, title: `Booking ${before.reference} assigned to you`, body: before.title, link: `/bookings/${id}` } });
      }
      await tx.booking.update({ where: { id }, data });
      await this.audit.log(ctx, { action: 'booking.updated', entityType: 'Booking', entityId: id, summary: `Updated booking ${before.reference}`, changes: { fields: Object.keys(input) } }, tx);
    });
    await this.engine.evaluateBooking(ctx.agencyId, id);
    return this.detail(ctx, id);
  }

  async setTravellers(ctx: Ctx, id: string, travellers: TravellerInput[]) {
    const b = await this.getRow(ctx, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.traveller.deleteMany({ where: { bookingId: id } });
      await tx.traveller.createMany({ data: travellers.map((t) => ({ ...this.travellerData(t), agencyId: ctx.agencyId, bookingId: id })) });
      if (b.serviceType === 'TOUR') await tx.tourDetails.update({ where: { bookingId: id }, data: { participants: Math.max(1, travellers.length) } });
      await this.event(tx, ctx, id, 'TRAVELLERS', `Traveller list updated (${travellers.length})`);
      await this.audit.log(ctx, { action: 'booking.updated', entityType: 'Booking', entityId: id, summary: `Updated travellers on ${b.reference}` }, tx);
    });
    await this.engine.evaluateBooking(ctx.agencyId, id);
  }

  async updateFlight(ctx: Ctx, id: string, input: FlightInput & { ticketNumbers?: { travellerId: string; ticketNumber: string }[] }) {
    const b = await this.getRow(ctx, id);
    if (b.serviceType !== 'FLIGHT') throw new BadRequestException('Not a flight booking');
    await this.prisma.$transaction(async (tx) => {
      const { segments, ticketNumbers, ...details } = input;
      await tx.flightDetails.update({ where: { bookingId: id }, data: details });
      if (segments) {
        await tx.flightSegment.deleteMany({ where: { bookingId: id } });
        await tx.flightSegment.createMany({ data: segments.map((s, i) => ({ ...s, origin: s.origin.toUpperCase(), destination: s.destination.toUpperCase(), agencyId: ctx.agencyId, bookingId: id, sortOrder: i })) });
        const dep = segments.map((s) => s.departureAt).sort((a, c) => +a - +c)[0];
        if (dep) await tx.booking.update({ where: { id }, data: { startDate: dep } });
      }
      for (const tn of ticketNumbers ?? []) await tx.traveller.updateMany({ where: { id: tn.travellerId, bookingId: id }, data: { ticketNumber: tn.ticketNumber } });
      if (details.ticketingDeadline !== undefined) await tx.booking.update({ where: { id }, data: { deadline: details.ticketingDeadline } });
      const what = [details.pnr && `PNR ${details.pnr}`, segments && 'itinerary', ticketNumbers?.length && 'ticket numbers', details.changeNotes && 'change notes'].filter(Boolean).join(', ');
      await this.event(tx, ctx, id, 'FLIGHT', `Flight details updated${what ? `: ${what}` : ''}`);
      await this.audit.log(ctx, { action: 'booking.updated', entityType: 'Booking', entityId: id, summary: `Updated flight details on ${b.reference}`, changes: { fields: Object.keys(details) } }, tx);
    });
    await this.engine.evaluateBooking(ctx.agencyId, id);
  }

  async updateVisa(ctx: Ctx, id: string, input: Partial<VisaInput>) {
    const b = await this.getRow(ctx, id);
    if (b.serviceType !== 'VISA') throw new BadRequestException('Not a visa application');
    await this.prisma.$transaction(async (tx) => {
      await tx.visaApplication.update({ where: { bookingId: id }, data: input });
      if (input.submissionDeadline !== undefined) await tx.booking.update({ where: { id }, data: { deadline: input.submissionDeadline } });
      if (input.appointmentAt) await this.event(tx, ctx, id, 'VISA', `Appointment recorded for ${input.appointmentAt.toISOString().slice(0, 16).replace('T', ' ')}${input.appointmentLocation ? ` at ${input.appointmentLocation}` : ''}`);
      else await this.event(tx, ctx, id, 'VISA', 'Visa application details updated');
      await this.audit.log(ctx, { action: 'booking.updated', entityType: 'Booking', entityId: id, summary: `Updated visa details on ${b.reference}` }, tx);
    });
    await this.engine.evaluateBooking(ctx.agencyId, id);
  }

  async updateChecklistItem(ctx: Ctx, bookingId: string, itemId: string, input: { status?: any; notes?: string | null; required?: boolean; documentId?: string | null }) {
    const b = await this.getRow(ctx, bookingId);
    const item = await this.prisma.visaChecklistItem.findFirst({ where: { id: itemId, bookingId, agencyId: ctx.agencyId } });
    if (!item) throw new NotFoundException('Checklist item not found');
    await this.prisma.visaChecklistItem.update({ where: { id: itemId }, data: input });
    if (input.status && input.status !== item.status) await this.event(this.prisma, ctx, bookingId, 'DOCUMENT', `"${item.name}" marked ${String(input.status).toLowerCase()}`);
    await this.audit.log(ctx, { action: 'booking.updated', entityType: 'Booking', entityId: bookingId, summary: `Checklist "${item.name}" → ${input.status ?? item.status} on ${b.reference}` });
    await this.engine.evaluateBooking(ctx.agencyId, bookingId);
  }

  async addChecklistItems(ctx: Ctx, bookingId: string, items: { name: string; required: boolean }[], replace = false) {
    const b = await this.getRow(ctx, bookingId);
    if (b.serviceType !== 'VISA') throw new BadRequestException('Checklists apply to visa applications');
    const max = await this.prisma.visaChecklistItem.aggregate({ where: { bookingId }, _max: { sortOrder: true } });
    await this.prisma.$transaction(async (tx) => {
      if (replace) await tx.visaChecklistItem.deleteMany({ where: { bookingId, status: 'PENDING', documentId: null } });
      await tx.visaChecklistItem.createMany({ data: items.map((i, idx) => ({ agencyId: ctx.agencyId, bookingId, name: i.name, required: i.required, sortOrder: (max._max.sortOrder ?? 0) + idx + 1 })) });
    });
    await this.engine.evaluateBooking(ctx.agencyId, bookingId);
  }

  async applyChecklistTemplate(ctx: Ctx, bookingId: string) {
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, agencyId: ctx.agencyId }, include: { visa: true } });
    if (!b?.visa) throw new BadRequestException('Not a visa application');
    const tpl = await this.prisma.visaRequirementTemplate.findFirst({ where: { agencyId: ctx.agencyId, country: { equals: b.visa.destinationCountry, mode: 'insensitive' }, category: { equals: b.visa.visaCategory, mode: 'insensitive' } } });
    await this.addChecklistItems(ctx, bookingId, (tpl?.items as any[]) ?? DEFAULT_VISA_CHECKLIST, true);
  }

  async updateTour(ctx: Ctx, id: string, input: TourInput & { documentsShared?: boolean }) {
    const b = await this.getRow(ctx, id);
    if (b.serviceType !== 'TOUR') throw new BadRequestException('Not a tour booking');
    await this.prisma.$transaction(async (tx) => {
      await tx.tourDetails.update({ where: { bookingId: id }, data: input });
      if (input.departureDate !== undefined) await tx.booking.update({ where: { id }, data: { startDate: input.departureDate, endDate: input.returnDate ?? undefined } });
      await this.event(tx, ctx, id, 'TOUR', 'Tour details updated');
      await this.audit.log(ctx, { action: 'booking.updated', entityType: 'Booking', entityId: id, summary: `Updated tour details on ${b.reference}` }, tx);
    });
    await this.engine.evaluateBooking(ctx.agencyId, id);
  }

  /** Move a booking through its service workflow, enforcing each stage's business rules. */
  async changeStage(ctx: Ctx, id: string, stage: string, opts: { note?: string; force?: boolean }) {
    const b = await this.prisma.booking.findFirst({ where: { id, agencyId: ctx.agencyId }, include: { flight: true, travellers: true, checklist: true, visa: true } });
    if (!b) throw new NotFoundException('Booking not found');
    await this.getRow(ctx, id);
    if (b.lifecycleStatus === 'CANCELLED') throw new BadRequestException('Booking is cancelled');
    if (b.financialClosedAt) throw new BadRequestException('Booking is financially closed');
    const def = stageDef(b.serviceType, stage);
    if (!def) throw new BadRequestException('Unknown stage for this service');
    if (def.terminal === 'cancelled') throw new BadRequestException('Use cancel to cancel a booking');
    if (stage === b.serviceStatus) return this.detail(ctx, id);

    const data: Prisma.BookingUpdateInput = { serviceStatus: stage };
    const now = new Date();
    if (b.serviceType === 'FLIGHT') {
      const idx = stageIndex('FLIGHT', stage);
      if (idx >= stageIndex('FLIGHT', 'CONFIRMED') && !b.flight?.pnr) throw new BadRequestException('Record the PNR / booking reference before confirming');
      if (idx >= stageIndex('FLIGHT', 'TICKETED')) {
        if (!b.travellers.length) throw new BadRequestException('Add passengers before issuing tickets');
        const missing = b.travellers.filter((t) => !t.ticketNumber);
        if (missing.length) throw new BadRequestException(`Enter ticket numbers for: ${missing.map((t) => `${t.firstName} ${t.lastName}`).join(', ')}`);
      }
      data.flight = {
        update: {
          confirmationStatus: idx >= stageIndex('FLIGHT', 'CONFIRMED') ? 'CONFIRMED' : stage === 'ON_HOLD' ? 'ON_HOLD' : 'PENDING',
          confirmedAt: idx >= stageIndex('FLIGHT', 'CONFIRMED') ? b.flight?.confirmedAt ?? now : null,
          ticketStatus: idx >= stageIndex('FLIGHT', 'TICKETED') ? 'ISSUED' : 'NOT_ISSUED',
          issuedAt: idx >= stageIndex('FLIGHT', 'TICKETED') ? b.flight?.issuedAt ?? now : null,
        },
      };
    }
    if (b.serviceType === 'VISA') {
      const idx = stageIndex('VISA', stage);
      if (idx >= stageIndex('VISA', 'SUBMITTED') && !b.visa?.submittedAt) {
        const missing = b.checklist.filter((c) => c.required && !['RECEIVED', 'VERIFIED', 'WAIVED'].includes(c.status));
        if (missing.length && !opts.force) throw new BadRequestException({ message: `Required documents are still outstanding: ${missing.map((m) => m.name).join(', ')}`, code: 'DOCUMENTS_OUTSTANDING' });
        data.visa = { update: { submittedAt: now } };
      }
      if (stage === 'BIOMETRICS_DONE') data.visa = { update: { biometricsAt: b.visa?.biometricsAt ?? now, submittedAt: b.visa?.submittedAt ?? now } };
      if (idx >= stageIndex('VISA', 'DECIDED') && b.visa?.decision === 'PENDING') throw new BadRequestException('Record the visa decision first');
      if (stage === 'CLOSED' && !b.visa?.passportReturnedAt) data.visa = { update: { passportReturnedAt: now } };
    }
    if (b.serviceType === 'TOUR' && stageIndex('TOUR', stage) >= stageIndex('TOUR', 'DOCUMENTS_SHARED')) data.tour = { update: { documentsShared: true } };
    if (def.terminal === 'success') { data.lifecycleStatus = 'COMPLETED'; data.completedAt = now; }
    else if (b.lifecycleStatus === 'COMPLETED' || b.lifecycleStatus === 'DRAFT') { data.lifecycleStatus = 'ACTIVE'; data.completedAt = null; }

    const from = stageDef(b.serviceType, b.serviceStatus)?.label ?? b.serviceStatus;
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id }, data });
      await this.event(tx, ctx, id, 'STATUS', `${from} → ${def.label}${opts.note ? ` — ${opts.note}` : ''}${opts.force ? ' (submitted with documents outstanding)' : ''}`, { from: b.serviceStatus, to: stage });
      await this.audit.log(ctx, { action: 'booking.status_changed', entityType: 'Booking', entityId: id, summary: `${b.reference}: ${from} → ${def.label}`, changes: { serviceStatus: { from: b.serviceStatus, to: stage } } }, tx);
    });
    await this.engine.evaluateBooking(ctx.agencyId, id);
    if (def.notify && stageIndex(b.serviceType, stage) > stageIndex(b.serviceType, b.serviceStatus)) {
      await this.notifier.trigger(ctx.agencyId, def.notify, { bookingId: id, actorId: ctx.userId });
      await this.engine.evaluateBooking(ctx.agencyId, id);
    }
    return this.detail(ctx, id);
  }

  async recordVisaDecision(ctx: Ctx, id: string, input: { decision: 'APPROVED' | 'REFUSED' | 'WITHDRAWN'; decisionAt?: Date | null; notes?: string | null }) {
    const b = await this.getRow(ctx, id);
    if (b.serviceType !== 'VISA') throw new BadRequestException('Not a visa application');
    await this.prisma.$transaction(async (tx) => {
      await tx.visaApplication.update({ where: { bookingId: id }, data: { decision: input.decision, decisionAt: input.decisionAt ?? new Date(), decisionNotes: input.notes ?? null } });
      await tx.booking.update({ where: { id }, data: { serviceStatus: 'DECIDED' } });
      await this.event(tx, ctx, id, 'VISA', `Visa decision recorded: ${input.decision.toLowerCase()}`);
      await this.audit.log(ctx, { action: 'booking.status_changed', entityType: 'Booking', entityId: id, summary: `Visa decision on ${b.reference}: ${input.decision}` }, tx);
    });
    await this.engine.evaluateBooking(ctx.agencyId, id);
    await this.notifier.trigger(ctx.agencyId, 'visa.decision', { bookingId: id, actorId: ctx.userId });
    await this.engine.evaluateBooking(ctx.agencyId, id);
  }

  async activate(ctx: Ctx, id: string) {
    const b = await this.getRow(ctx, id);
    if (b.lifecycleStatus !== 'DRAFT') throw new BadRequestException('Only draft bookings can be activated');
    await this.prisma.booking.update({ where: { id }, data: { lifecycleStatus: 'ACTIVE' } });
    await this.event(this.prisma, ctx, id, 'STATUS', 'Booking activated');
    await this.engine.evaluateBooking(ctx.agencyId, id);
  }

  async cancel(ctx: Ctx, id: string, reason: string) {
    assertCan(ctx, 'bookings.cancel');
    const b = await this.getRow(ctx, id);
    if (b.lifecycleStatus === 'CANCELLED') throw new BadRequestException('Already cancelled');
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id }, data: { lifecycleStatus: 'CANCELLED', serviceStatus: 'CANCELLED', cancelledAt: new Date(), cancellationReason: reason } });
      if (b.serviceType === 'FLIGHT') await tx.flightDetails.update({ where: { bookingId: id }, data: { confirmationStatus: 'CANCELLED' } });
      await tx.task.updateMany({ where: { bookingId: id, status: { in: ['TODO', 'IN_PROGRESS', 'BLOCKED'] } }, data: { status: 'CANCELLED' } });
      await this.event(tx, ctx, id, 'STATUS', `Booking cancelled: ${reason}`);
      await this.audit.log(ctx, { action: 'booking.cancelled', entityType: 'Booking', entityId: id, summary: `Cancelled booking ${b.reference}: ${reason}` }, tx);
    });
    await this.engine.evaluateBooking(ctx.agencyId, id);
  }

  // ───────────────────────── Closure ─────────────────────────

  /** Requirements that must hold before a booking is fully completed and financially closed. */
  async closureCheck(ctx: Ctx, id: string) {
    const snap = await this.engine.loadSnapshot(ctx.agencyId, id);
    if (!snap) throw new NotFoundException('Booking not found');
    const { snapshot: s } = snap;
    const f = s.finance;
    const cancelled = s.booking.lifecycleStatus === 'CANCELLED';
    const openSerious = await this.prisma.issue.count({ where: { bookingId: id, agencyId: ctx.agencyId, status: { in: ['OPEN', 'IN_PROGRESS'] }, severity: { in: ['CRITICAL', 'HIGH'] } } });
    const checks = [
      { key: 'service_complete', label: 'Service completed', ok: s.booking.lifecycleStatus === 'COMPLETED' || cancelled, detail: cancelled ? 'Booking was cancelled' : `Current stage: ${stageDef(s.booking.serviceType, s.booking.serviceStatus)?.label}` },
      { key: 'fully_invoiced', label: 'Selling price fully invoiced', ok: cancelled || f.fullyInvoiced || D(f.sellingPriceReporting).lte(0), detail: `${f.currency} ${f.uninvoiced} not invoiced` },
      { key: 'fully_collected', label: 'Customer has paid in full', ok: D(f.invoiceOutstanding).lte(0.009) && (cancelled || f.fullyCollected), detail: `${f.currency} ${f.customerBalance} outstanding` },
      { key: 'supplier_cost_recorded', label: 'Supplier cost recorded', ok: s.booking.noSupplierCost || f.hasSupplierCost || cancelled, detail: 'No supplier cost recorded' },
      { key: 'costs_confirmed', label: 'All costs confirmed (no estimates)', ok: D(f.supplierCostEstimated).lte(0), detail: `${f.currency} ${f.supplierCostEstimated} still estimated` },
      { key: 'suppliers_paid', label: 'Suppliers paid', ok: D(f.supplierPayable).lte(0.009), detail: `${f.currency} ${f.supplierPayable} payable` },
      { key: 'no_pending_refunds', label: 'No pending refunds', ok: D(f.refundsPending).lte(0), detail: `${f.currency} ${f.refundsPending} pending` },
      { key: 'no_serious_issues', label: 'No critical or high issues open', ok: openSerious === 0, detail: `${openSerious} open` },
    ];
    return { closed: !!s.booking.financialClosedAt, closedAt: s.booking.financialClosedAt, override: s.booking.closureOverride, ready: checks.every((c) => c.ok), checks, finance: f };
  }

  async close(ctx: Ctx, id: string, overrideReason?: string) {
    assertCan(ctx, 'bookings.close');
    const b = await this.getRow(ctx, id);
    if (b.financialClosedAt) throw new BadRequestException('Booking is already closed');
    const check = await this.closureCheck(ctx, id);
    const failed = check.checks.filter((c) => !c.ok);
    if (failed.length) {
      if (!overrideReason) throw new BadRequestException({ message: 'Closure requirements are not met', code: 'CLOSURE_REQUIREMENTS', failed });
      if (!can(ctx, 'bookings.close_override')) throw new ForbiddenException('Only an authorised manager can override closure requirements');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.update({
        where: { id },
        data: {
          financialClosedAt: new Date(), financialClosedById: ctx.userId,
          closureOverride: failed.length ? { reason: overrideReason, by: ctx.userId, at: new Date().toISOString(), failed: failed.map((f) => f.key) } : undefined,
        },
      });
      await this.event(tx, ctx, id, 'CLOSED', failed.length ? `Financially closed with override: ${overrideReason} (unmet: ${failed.map((f) => f.label).join(', ')})` : 'Booking financially closed — all requirements met');
      await this.audit.log(ctx, { action: failed.length ? 'booking.closed_override' : 'booking.closed', entityType: 'Booking', entityId: id, summary: `Closed ${b.reference}${failed.length ? ` with override: ${overrideReason}` : ''}`, changes: failed.length ? { unmet: failed.map((f) => f.key) } : null }, tx);
    });
    await this.engine.evaluateBooking(ctx.agencyId, id);
    return this.closureCheck(ctx, id);
  }

  async reopen(ctx: Ctx, id: string, reason: string) {
    assertCan(ctx, 'bookings.close_override');
    const b = await this.getRow(ctx, id);
    if (!b.financialClosedAt) throw new BadRequestException('Booking is not closed');
    await this.prisma.booking.update({ where: { id }, data: { financialClosedAt: null, financialClosedById: null } });
    await this.event(this.prisma, ctx, id, 'REOPENED', `Financial closure reopened: ${reason}`);
    await this.audit.log(ctx, { action: 'booking.reopened', entityType: 'Booking', entityId: id, summary: `Reopened ${b.reference}: ${reason}` });
    await this.engine.evaluateBooking(ctx.agencyId, id);
  }

  async addNote(ctx: Ctx, id: string, note: string) {
    await this.getRow(ctx, id);
    await this.event(this.prisma, ctx, id, 'NOTE', note);
  }
}
