import { BadRequestException, Body, Controller, Delete, Get, Module, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService, NumberingService } from '../../common/audit.service';
import { Ctx, CurrentCtx, RequirePermissions } from '../../common/context';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { V, zCurrency, zDate, zId, zMoney, zOptDate, zOptId, zOptStr, zRate, zStr } from '../../common/zod';
import { IntelligenceService } from '../intelligence/engine.service';
import { BookingsService } from './bookings.service';
import { workflowsWithLabels } from './workflows';

const zItem = z.object({ description: zStr, quantity: z.coerce.number().int().positive().default(1), unitPrice: zMoney, estimatedUnitCost: zMoney.nullish(), supplierId: zOptId });
export const zTraveller = z.object({
  id: z.string().optional(), customerId: zOptId, type: z.enum(['ADULT', 'CHILD', 'INFANT']).optional(), title: zOptStr,
  firstName: z.string().trim().min(1).max(100), lastName: z.string().trim().min(1).max(100), dateOfBirth: zOptDate,
  passportNumber: zOptStr, passportExpiry: zOptDate, nationality: zOptStr, ticketNumber: zOptStr, isLead: z.boolean().optional(), notes: zOptStr,
});
const zSegment = z.object({ origin: z.string().trim().min(2).max(10), destination: z.string().trim().min(2).max(10), departureAt: zDate, arrivalAt: zOptDate, airline: zOptStr, flightNumber: zOptStr });
const zFlight = z.object({
  tripType: z.enum(['ONE_WAY', 'RETURN', 'MULTI_CITY']).optional(), airline: zOptStr, travelClass: zOptStr, pnr: zOptStr, supplierReference: zOptStr,
  fareBasis: zOptStr, baggage: zOptStr, ticketingDeadline: zOptDate, changeNotes: zOptStr, segments: z.array(zSegment).optional(),
});
const zVisa = z.object({
  destinationCountry: zStr, visaCategory: zStr, purpose: zOptStr, applicationRef: zOptStr, intendedTravelDate: zOptDate,
  submissionDeadline: zOptDate, appointmentAt: zOptDate, appointmentLocation: zOptStr,
});
const zTour = z.object({
  packageId: zOptId, destination: zOptStr, departureDate: zOptDate, returnDate: zOptDate, participants: z.coerce.number().int().positive().optional(),
  accommodation: zOptStr, roomType: zOptStr, activities: zOptStr, specialRequests: zOptStr, coordinatorId: zOptId,
});
export const createBookingSchema = z.object({
  customerId: zId, serviceType: z.enum(['FLIGHT', 'VISA', 'TOUR', 'OTHER']), title: zOptStr, assignedToId: zOptId, branchId: zOptId,
  currency: zCurrency.optional(), fxRate: zRate.nullish(), tripId: zOptId, newTripName: zOptStr, enquiryId: zOptId, quotationId: zOptId,
  startDate: zOptDate, endDate: zOptDate, deadline: zOptDate, notes: zOptStr, noSupplierCost: z.boolean().optional(), draft: z.boolean().optional(),
  items: z.array(zItem).optional(), travellers: z.array(zTraveller).optional(), flight: zFlight.optional(), visa: zVisa.optional(), tour: zTour.optional(),
}).superRefine((v, ctx) => {
  if (v.serviceType === 'VISA' && !v.visa) ctx.addIssue({ code: 'custom', path: ['visa'], message: 'Visa details are required' });
});

@Controller('bookings')
export class BookingsController {
  constructor(private svc: BookingsService, private prisma: PrismaService, private engine: IntelligenceService) {}

  @Get()
  @RequirePermissions('bookings.view')
  list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    return this.svc.list(ctx, q);
  }

  @Get('workflows')
  async workflows(@CurrentCtx() ctx: Ctx) {
    const a = await this.prisma.agency.findUniqueOrThrow({ where: { id: ctx.agencyId }, select: { settings: true } });
    return workflowsWithLabels(a.settings);
  }

  @Post()
  @RequirePermissions('bookings.manage')
  create(@CurrentCtx() ctx: Ctx, @Body(V(createBookingSchema)) b: any) {
    return this.svc.create(ctx, b);
  }

  @Get(':id')
  @RequirePermissions('bookings.view')
  get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.detail(ctx, id);
  }

  @Patch(':id')
  @RequirePermissions('bookings.manage')
  update(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({
    title: zOptStr, assignedToId: zOptId, branchId: zOptId, currency: zCurrency.optional(), fxRate: zRate.nullish(), startDate: zOptDate, endDate: zOptDate,
    deadline: zOptDate, notes: zOptStr, noSupplierCost: z.boolean().optional(), items: z.array(zItem).optional(),
  }))) b: any) {
    return this.svc.update(ctx, id, b);
  }

  @Put(':id/travellers')
  @RequirePermissions('bookings.manage')
  travellers(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ travellers: z.array(zTraveller) }))) b: any) {
    return this.svc.setTravellers(ctx, id, b.travellers);
  }

  @Patch(':id/flight')
  @RequirePermissions('bookings.manage')
  flight(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(zFlight.extend({ ticketNumbers: z.array(z.object({ travellerId: z.string(), ticketNumber: z.string().min(3) })).optional() }))) b: any) {
    return this.svc.updateFlight(ctx, id, b);
  }

  @Patch(':id/visa')
  @RequirePermissions('bookings.manage')
  visa(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(zVisa.partial())) b: any) {
    return this.svc.updateVisa(ctx, id, b);
  }

  @Post(':id/visa/decision')
  @RequirePermissions('bookings.manage')
  decision(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ decision: z.enum(['APPROVED', 'REFUSED', 'WITHDRAWN']), decisionAt: zOptDate, notes: zOptStr }))) b: any) {
    return this.svc.recordVisaDecision(ctx, id, b);
  }

  @Post(':id/checklist')
  @RequirePermissions('bookings.manage')
  addChecklist(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ items: z.array(z.object({ name: zStr, required: z.boolean().default(true) })).min(1) }))) b: any) {
    return this.svc.addChecklistItems(ctx, id, b.items);
  }

  @Post(':id/checklist/apply-template')
  @RequirePermissions('bookings.manage')
  applyTemplate(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.applyChecklistTemplate(ctx, id);
  }

  @Patch(':id/checklist/:itemId')
  @RequirePermissions('bookings.manage')
  checklist(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Param('itemId') itemId: string, @Body(V(z.object({ status: z.enum(['PENDING', 'REQUESTED', 'RECEIVED', 'VERIFIED', 'REJECTED', 'WAIVED']).optional(), notes: zOptStr, required: z.boolean().optional() }))) b: any) {
    return this.svc.updateChecklistItem(ctx, id, itemId, b);
  }

  @Patch(':id/tour')
  @RequirePermissions('bookings.manage')
  tour(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(zTour.extend({ documentsShared: z.boolean().optional() }))) b: any) {
    return this.svc.updateTour(ctx, id, b);
  }

  @Post(':id/stage')
  @RequirePermissions('bookings.manage')
  stage(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ stage: z.string(), note: z.string().max(1000).optional(), force: z.boolean().optional() }))) b: any) {
    return this.svc.changeStage(ctx, id, b.stage, b);
  }

  @Post(':id/activate')
  @RequirePermissions('bookings.manage')
  activate(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.activate(ctx, id);
  }

  @Post(':id/cancel')
  @RequirePermissions('bookings.cancel')
  cancel(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ reason: z.string().min(3) }))) b: any) {
    return this.svc.cancel(ctx, id, b.reason);
  }

  @Get(':id/closure-check')
  @RequirePermissions('bookings.view')
  closureCheck(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.closureCheck(ctx, id);
  }

  @Post(':id/close')
  @RequirePermissions('bookings.close')
  close(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ overrideReason: z.string().min(5).optional() }))) b: any) {
    return this.svc.close(ctx, id, b.overrideReason);
  }

  @Post(':id/reopen')
  @RequirePermissions('bookings.close_override')
  reopen(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ reason: z.string().min(3) }))) b: any) {
    return this.svc.reopen(ctx, id, b.reason);
  }

  @Post(':id/notes')
  @RequirePermissions('bookings.manage')
  note(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ note: z.string().min(1).max(5000) }))) b: any) {
    return this.svc.addNote(ctx, id, b.note);
  }

  @Post(':id/evaluate')
  @RequirePermissions('bookings.view')
  async evaluate(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    await this.svc.getRow(ctx, id);
    return this.engine.evaluateBooking(ctx.agencyId, id);
  }
}

@Controller('trips')
export class TripsController {
  constructor(private prisma: PrismaService, private numbers: NumberingService) {}

  @Get()
  @RequirePermissions('bookings.view')
  list(@CurrentCtx() ctx: Ctx, @Query('customerId') customerId?: string) {
    return this.prisma.trip.findMany({ where: { agencyId: ctx.agencyId, customerId }, include: { customer: { select: { id: true, firstName: true, lastName: true } }, _count: { select: { bookings: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  @Post()
  @RequirePermissions('bookings.manage')
  async create(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ customerId: zId, name: zStr, destination: zOptStr, startDate: zOptDate, endDate: zOptDate, notes: zOptStr }))) b: any) {
    if (!(await this.prisma.customer.findFirst({ where: { id: b.customerId, agencyId: ctx.agencyId } }))) throw new NotFoundException('Customer not found');
    const reference = await this.numbers.format(ctx.agencyId, 'trip', 'TRIP');
    return this.prisma.trip.create({ data: { ...b, agencyId: ctx.agencyId, reference } });
  }

  @Get(':id')
  @RequirePermissions('bookings.view')
  async get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    const t = await this.prisma.trip.findFirst({
      where: { id, agencyId: ctx.agencyId },
      include: { customer: true, bookings: { select: { id: true, reference: true, title: true, serviceType: true, serviceStatus: true, lifecycleStatus: true, healthState: true, paymentStatus: true, sellingPrice: true, currency: true, startDate: true } } },
    });
    if (!t) throw new NotFoundException('Trip not found');
    return t;
  }

  @Post(':id/bookings/:bookingId')
  @RequirePermissions('bookings.manage')
  async link(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Param('bookingId') bookingId: string) {
    const t = await this.prisma.trip.findFirst({ where: { id, agencyId: ctx.agencyId } });
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, agencyId: ctx.agencyId } });
    if (!t || !b) throw new NotFoundException();
    if (b.customerId !== t.customerId) throw new BadRequestException('Booking belongs to a different customer');
    return this.prisma.booking.update({ where: { id: bookingId }, data: { tripId: id } });
  }
}

const packageSchema = z.object({
  code: z.string().trim().min(2).max(30), name: zStr, description: zOptStr, destination: zStr, durationDays: z.coerce.number().int().positive(),
  startDate: zOptDate, endDate: zOptDate, capacity: z.coerce.number().int().positive().nullish(), currency: zCurrency, pricePerPerson: zMoney,
  costPerPerson: zMoney.nullish(), accommodation: zOptStr, inclusions: z.array(z.string()).default([]), exclusions: z.array(z.string()).default([]),
  itinerary: z.array(z.object({ day: z.coerce.number().int(), title: z.string(), description: z.string().optional() })).default([]),
  status: z.enum(['DRAFT', 'PUBLISHED', 'CLOSED', 'COMPLETED']).optional(), coordinatorId: zOptId, supplierId: zOptId,
});

@Controller('tour-packages')
export class TourPackagesController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  @Get()
  @RequirePermissions('bookings.view')
  async list(@CurrentCtx() ctx: Ctx, @Query('status') status?: string) {
    const pkgs = await this.prisma.tourPackage.findMany({ where: { agencyId: ctx.agencyId, status: (status as any) || undefined }, orderBy: [{ startDate: 'asc' }, { name: 'asc' }] });
    const booked = await this.prisma.tourDetails.groupBy({ by: ['packageId'], where: { agencyId: ctx.agencyId, booking: { lifecycleStatus: { in: ['ACTIVE', 'COMPLETED', 'DRAFT'] } } }, _sum: { participants: true }, _count: true });
    return pkgs.map((p) => {
      const b = booked.find((x) => x.packageId === p.id);
      return { ...p, participantsBooked: b?._sum.participants ?? 0, bookingsCount: b?._count ?? 0, placesLeft: p.capacity != null ? p.capacity - (b?._sum.participants ?? 0) : null };
    });
  }

  @Get(':id')
  @RequirePermissions('bookings.view')
  async get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    const p = await this.prisma.tourPackage.findFirst({
      where: { id, agencyId: ctx.agencyId },
      include: { bookings: { include: { booking: { select: { id: true, reference: true, title: true, lifecycleStatus: true, serviceStatus: true, paymentStatus: true, healthState: true, sellingPrice: true, currency: true, customer: { select: { id: true, firstName: true, lastName: true } }, travellers: true } } } } },
    });
    if (!p) throw new NotFoundException('Package not found');
    const participants = p.bookings.filter((b) => b.booking.lifecycleStatus !== 'CANCELLED').reduce((a, b) => a + b.participants, 0);
    const revenue = p.bookings.filter((b) => b.booking.lifecycleStatus !== 'CANCELLED').reduce((a, b) => a.plus(D(b.booking.sellingPrice)), D(0));
    return { ...p, participantsBooked: participants, placesLeft: p.capacity != null ? p.capacity - participants : null, bookedRevenue: revenue.toFixed(2) };
  }

  @Post()
  @RequirePermissions('tours.manage')
  async create(@CurrentCtx() ctx: Ctx, @Body(V(packageSchema)) b: any) {
    const p = await this.prisma.tourPackage.create({ data: { ...b, agencyId: ctx.agencyId, code: b.code.toUpperCase() } });
    await this.audit.log(ctx, { action: 'tour_package.created', entityType: 'TourPackage', entityId: p.id, summary: `Created tour package ${p.name}` });
    return p;
  }

  @Patch(':id')
  @RequirePermissions('tours.manage')
  async update(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(packageSchema.partial())) b: any) {
    const p = await this.prisma.tourPackage.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!p) throw new NotFoundException('Package not found');
    const u = await this.prisma.tourPackage.update({ where: { id }, data: b });
    await this.audit.log(ctx, { action: 'tour_package.updated', entityType: 'TourPackage', entityId: id, summary: `Updated tour package ${u.name}` });
    return u;
  }
}

@Controller('visa-templates')
export class VisaTemplatesController {
  constructor(private prisma: PrismaService) {}

  @Get()
  list(@CurrentCtx() ctx: Ctx) {
    return this.prisma.visaRequirementTemplate.findMany({ where: { agencyId: ctx.agencyId }, orderBy: [{ country: 'asc' }, { category: 'asc' }] });
  }

  @Put()
  @RequirePermissions('settings.manage')
  upsert(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ country: zStr, category: zStr, notes: zOptStr, items: z.array(z.object({ name: zStr, required: z.boolean() })).min(1) }))) b: any) {
    return this.prisma.visaRequirementTemplate.upsert({
      where: { agencyId_country_category: { agencyId: ctx.agencyId, country: b.country, category: b.category } },
      create: { ...b, agencyId: ctx.agencyId }, update: { items: b.items, notes: b.notes },
    });
  }

  @Delete(':id')
  @RequirePermissions('settings.manage')
  async remove(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    await this.prisma.visaRequirementTemplate.deleteMany({ where: { id, agencyId: ctx.agencyId } });
  }
}

@Module({
  controllers: [BookingsController, TripsController, TourPackagesController, VisaTemplatesController],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
