import { Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuditService, diff } from '../../common/audit.service';
import { Ctx, CurrentCtx, RequirePermissions, can } from '../../common/context';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { paged, V, zOptDate, zOptId, zOptStr } from '../../common/zod';

const zSource = z.enum(['WHATSAPP', 'INSTAGRAM', 'FACEBOOK', 'PHONE', 'REFERRAL', 'WALK_IN', 'EMAIL', 'WEBSITE', 'OTHER']);
export const customerSchema = z.object({
  type: z.enum(['INDIVIDUAL', 'CORPORATE']).default('INDIVIDUAL'),
  title: zOptStr, firstName: z.string().trim().min(1).max(100), lastName: z.string().trim().min(1).max(100), companyName: zOptStr,
  email: z.preprocess((v) => (v === '' ? null : v), z.string().trim().toLowerCase().email().nullish()),
  phone: zOptStr, altPhone: zOptStr, nationality: zOptStr, dateOfBirth: zOptDate, gender: zOptStr,
  passportNumber: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.toUpperCase().replace(/\s/g, '') : v), z.string().max(30).nullish()),
  passportExpiry: zOptDate, passportCountry: zOptStr, address: zOptStr, city: zOptStr,
  emergencyContactName: zOptStr, emergencyContactPhone: zOptStr, source: zSource.nullish(), tags: z.array(z.string()).optional(),
  notes: zOptStr, assignedToId: zOptId,
});
export type CustomerInput = z.infer<typeof customerSchema>;

const phoneKey = (p?: string | null) => (p ? p.replace(/\D/g, '').slice(-10) : null);

@Injectable()
export class CustomersService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  /** Potential duplicates: same email, phone (last 10 digits), passport, or name + date of birth. */
  async findDuplicates(ctx: Ctx, input: Partial<CustomerInput>, excludeId?: string) {
    const or: Prisma.CustomerWhereInput[] = [];
    if (input.email) or.push({ email: { equals: input.email, mode: 'insensitive' } });
    const pk = phoneKey(input.phone);
    if (pk && pk.length >= 7) or.push({ phone: { endsWith: pk.slice(-7) } });
    if (input.passportNumber) or.push({ passportNumber: input.passportNumber });
    if (input.firstName && input.lastName) or.push({ firstName: { equals: input.firstName, mode: 'insensitive' }, lastName: { equals: input.lastName, mode: 'insensitive' } });
    if (!or.length) return [];
    const candidates = await this.prisma.customer.findMany({ where: { agencyId: ctx.agencyId, archivedAt: null, id: excludeId ? { not: excludeId } : undefined, OR: or }, take: 10 });
    return candidates
      .map((c) => {
        const reasons: string[] = [];
        if (input.email && c.email?.toLowerCase() === input.email.toLowerCase()) reasons.push('same email');
        if (pk && phoneKey(c.phone) === pk) reasons.push('same phone number');
        if (input.passportNumber && c.passportNumber === input.passportNumber) reasons.push('same passport number');
        const sameName = c.firstName.toLowerCase() === input.firstName?.toLowerCase() && c.lastName.toLowerCase() === input.lastName?.toLowerCase();
        if (sameName) reasons.push(input.dateOfBirth && c.dateOfBirth && c.dateOfBirth.toDateString() === new Date(input.dateOfBirth).toDateString() ? 'same name and date of birth' : 'same name');
        const strong = reasons.some((r) => r !== 'same name');
        return { id: c.id, name: `${c.firstName} ${c.lastName}`, email: c.email, phone: c.phone, reasons, strong };
      })
      .filter((c) => c.reasons.length)
      .sort((a, b) => Number(b.strong) - Number(a.strong));
  }

  async create(ctx: Ctx, input: CustomerInput, force = false) {
    if (!force) {
      const dups = (await this.findDuplicates(ctx, input)).filter((d) => d.strong);
      if (dups.length) throw new ConflictException({ message: 'This customer may already exist', code: 'POSSIBLE_DUPLICATE', duplicates: dups });
    }
    const c = await this.prisma.customer.create({ data: { ...input, tags: input.tags ?? [], agencyId: ctx.agencyId, createdById: ctx.userId, assignedToId: input.assignedToId ?? ctx.userId } });
    await this.audit.log(ctx, { action: 'customer.created', entityType: 'Customer', entityId: c.id, summary: `Created customer ${c.firstName} ${c.lastName}` });
    return c;
  }

  async update(ctx: Ctx, id: string, input: Partial<CustomerInput>) {
    const before = await this.prisma.customer.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!before) throw new NotFoundException('Customer not found');
    const c = await this.prisma.customer.update({ where: { id }, data: input });
    const changes = diff(before, input as any);
    for (const k of ['passportNumber', 'dateOfBirth']) if (changes[k]) changes[k] = { from: '[redacted]', to: '[redacted]' };
    await this.audit.log(ctx, { action: 'customer.updated', entityType: 'Customer', entityId: id, summary: `Updated customer ${c.firstName} ${c.lastName}`, changes });
    return c;
  }

  async list(ctx: Ctx, q: { q?: string; assignedToId?: string; page: number; pageSize: number; archived?: boolean; withBalance?: boolean }) {
    const where: Prisma.CustomerWhereInput = {
      agencyId: ctx.agencyId, archivedAt: q.archived ? { not: null } : null, assignedToId: q.assignedToId,
      ...(q.q ? {
        OR: [
          { firstName: { contains: q.q, mode: 'insensitive' } }, { lastName: { contains: q.q, mode: 'insensitive' } },
          { companyName: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } },
          { phone: { contains: q.q.replace(/\s/g, '') } }, { passportNumber: { contains: q.q.toUpperCase() } },
        ],
      } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.customer.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { _count: { select: { bookings: true } } } }),
      this.prisma.customer.count({ where }),
    ]);
    const ids = items.map((i) => i.id);
    const balances = ids.length ? await this.prisma.invoice.groupBy({ by: ['customerId'], where: { agencyId: ctx.agencyId, customerId: { in: ids }, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } }, _sum: { balance: true } }) : [];
    const showMoney = can(ctx, 'finance.view');
    return paged(items.map((c) => ({ ...c, passportNumber: c.passportNumber ? `••••${c.passportNumber.slice(-3)}` : null, outstanding: showMoney ? D(balances.find((b) => b.customerId === c.id)?._sum.balance).toFixed(2) : null })), total, q.page, q.pageSize);
  }

  /** One profile that connects everything about the customer. */
  async profile(ctx: Ctx, id: string) {
    const c = await this.prisma.customer.findFirst({
      where: { id, agencyId: ctx.agencyId },
      include: {
        interactions: { orderBy: { createdAt: 'desc' }, take: 100 },
        enquiries: { orderBy: { createdAt: 'desc' } },
        quotations: { orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, total: true, currency: true, createdAt: true, title: true } },
        trips: { orderBy: { createdAt: 'desc' } },
        bookings: { orderBy: { createdAt: 'desc' }, select: { id: true, reference: true, title: true, serviceType: true, lifecycleStatus: true, serviceStatus: true, paymentStatus: true, healthState: true, startDate: true, sellingPrice: true, currency: true, tripId: true } },
        documents: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } },
      },
    });
    if (!c) throw new NotFoundException('Customer not found');
    const showMoney = can(ctx, 'finance.view');
    const [invoices, payments, communications, tasks, activity, issues] = await Promise.all([
      showMoney ? this.prisma.invoice.findMany({ where: { agencyId: ctx.agencyId, customerId: id }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, total: true, balance: true, currency: true, dueDate: true, bookingId: true } }) : [],
      showMoney ? this.prisma.payment.findMany({ where: { agencyId: ctx.agencyId, customerId: id }, orderBy: { receivedAt: 'desc' }, select: { id: true, number: true, amount: true, currency: true, method: true, receivedAt: true, status: true, reference: true } }) : [],
      this.prisma.communication.findMany({ where: { agencyId: ctx.agencyId, customerId: id }, orderBy: { queuedAt: 'desc' }, take: 100 }),
      this.prisma.task.findMany({ where: { agencyId: ctx.agencyId, OR: [{ customerId: id }, { booking: { customerId: id } }] }, orderBy: [{ status: 'asc' }, { dueAt: 'asc' }], take: 100 }),
      this.prisma.auditLog.findMany({ where: { agencyId: ctx.agencyId, entityType: 'Customer', entityId: id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.issue.findMany({ where: { agencyId: ctx.agencyId, customerId: id, status: { in: ['OPEN', 'IN_PROGRESS'] } }, orderBy: { severity: 'asc' } }),
    ]);
    const outstanding = invoices.filter((i) => ['ISSUED', 'PARTIALLY_PAID'].includes(i.status)).reduce((a, i) => a.plus(D(i.balance)), D(0));
    const lifetime = payments.filter((p) => p.status === 'POSTED').reduce((a, p) => a.plus(D(p.amount)), D(0));
    return {
      ...c, invoices, payments, communications, tasks, activity, issues,
      summary: showMoney ? { outstanding: outstanding.toFixed(2), lifetimePaid: lifetime.toFixed(2), bookings: c.bookings.length, activeBookings: c.bookings.filter((b) => b.lifecycleStatus === 'ACTIVE').length } : { bookings: c.bookings.length, activeBookings: c.bookings.filter((b) => b.lifecycleStatus === 'ACTIVE').length },
    };
  }

  async addInteraction(ctx: Ctx, customerId: string, type: string, body: string) {
    const c = await this.prisma.customer.findFirst({ where: { id: customerId, agencyId: ctx.agencyId } });
    if (!c) throw new NotFoundException('Customer not found');
    return this.prisma.customerInteraction.create({ data: { agencyId: ctx.agencyId, customerId, type, body, createdById: ctx.userId } });
  }

  async archive(ctx: Ctx, id: string, archived: boolean) {
    const c = await this.prisma.customer.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!c) throw new NotFoundException('Customer not found');
    await this.prisma.customer.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await this.audit.log(ctx, { action: archived ? 'customer.archived' : 'customer.restored', entityType: 'Customer', entityId: id, summary: `${archived ? 'Archived' : 'Restored'} ${c.firstName} ${c.lastName}` });
  }
}

@Controller('customers')
export class CustomersController {
  constructor(private svc: CustomersService) {}

  @Get()
  @RequirePermissions('customers.view')
  list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    return this.svc.list(ctx, { q: q.q, assignedToId: q.assignedToId, page: Number(q.page ?? 1), pageSize: Math.min(Number(q.pageSize ?? 25), 200), archived: q.archived === 'true' });
  }

  @Post('check-duplicates')
  @RequirePermissions('customers.view')
  check(@CurrentCtx() ctx: Ctx, @Body() b: any) {
    return this.svc.findDuplicates(ctx, b, b.excludeId);
  }

  @Post()
  @RequirePermissions('customers.manage')
  create(@CurrentCtx() ctx: Ctx, @Body(V(customerSchema.extend({ force: z.boolean().optional() }))) b: any) {
    const { force, ...input } = b;
    return this.svc.create(ctx, input, force);
  }

  @Get(':id')
  @RequirePermissions('customers.view')
  get(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.svc.profile(ctx, id);
  }

  @Patch(':id')
  @RequirePermissions('customers.manage')
  update(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(customerSchema.partial())) b: any) {
    return this.svc.update(ctx, id, b);
  }

  @Post(':id/archive')
  @RequirePermissions('customers.manage')
  archive(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body() b: { archived?: boolean }) {
    return this.svc.archive(ctx, id, b?.archived !== false);
  }

  @Post(':id/interactions')
  @RequirePermissions('customers.manage')
  interaction(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ type: z.enum(['NOTE', 'CALL', 'MEETING', 'WHATSAPP', 'EMAIL', 'SMS']).default('NOTE'), body: z.string().min(1).max(5000) }))) b: any) {
    return this.svc.addInteraction(ctx, id, b.type, b.body);
  }
}
