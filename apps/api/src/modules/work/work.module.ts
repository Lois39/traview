import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service';
import { can, Ctx, CurrentCtx, RequirePermissions } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { V, zOptDate, zOptId, zOptStr, zStr } from '../../common/zod';
import { IntelligenceService, safeEvaluate } from '../intelligence/engine.service';

const taskSchema = z.object({
  title: zStr, description: zOptStr, assignedToId: zOptId, priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'), dueAt: zOptDate,
  customerId: zOptId, bookingId: zOptId, enquiryId: zOptId, supplierId: zOptId,
});

@Controller('tasks')
export class TasksController {
  constructor(private prisma: PrismaService, private audit: AuditService, private engine: IntelligenceService) {}

  @Get()
  async list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    const now = new Date();
    const mine = q.scope === 'mine' || !can(ctx, 'tasks.view_all');
    const where: Prisma.TaskWhereInput = {
      agencyId: ctx.agencyId,
      assignedToId: mine ? ctx.userId : q.assignedToId === 'unassigned' ? null : q.assignedToId || undefined,
      status: q.status === 'open' || !q.status ? { in: ['TODO', 'IN_PROGRESS', 'BLOCKED', 'AWAITING_APPROVAL'] } : q.status === 'all' ? undefined : q.status,
      bookingId: q.bookingId || undefined, customerId: q.customerId || undefined, priority: q.priority || undefined,
      ...(q.overdue === 'true' ? { dueAt: { lt: now } } : {}),
    };
    const tasks = await this.prisma.task.findMany({ where, orderBy: [{ dueAt: 'asc' }, { priority: 'desc' }], take: 500, include: { booking: { select: { id: true, reference: true, title: true } } } });
    const ids = [...new Set(tasks.flatMap((t) => [t.assignedToId, t.createdById]).filter(Boolean))] as string[];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } });
    const customers = await this.prisma.customer.findMany({ where: { id: { in: tasks.map((t) => t.customerId).filter(Boolean) as string[] } }, select: { id: true, firstName: true, lastName: true } });
    return tasks.map((t) => ({ ...t, assignee: users.find((u) => u.id === t.assignedToId) ?? null, creator: users.find((u) => u.id === t.createdById) ?? null, customer: customers.find((c) => c.id === t.customerId) ?? null, overdue: !!t.dueAt && t.dueAt < now && !['DONE', 'CANCELLED'].includes(t.status) }));
  }

  @Post()
  @RequirePermissions('tasks.manage')
  async create(@CurrentCtx() ctx: Ctx, @Body(V(taskSchema)) b: z.infer<typeof taskSchema>) {
    if (b.bookingId && !(await this.prisma.booking.findFirst({ where: { id: b.bookingId, agencyId: ctx.agencyId } }))) throw new NotFoundException('Booking not found');
    if (b.customerId && !(await this.prisma.customer.findFirst({ where: { id: b.customerId, agencyId: ctx.agencyId } }))) throw new NotFoundException('Customer not found');
    if (b.assignedToId && !(await this.prisma.membership.findFirst({ where: { agencyId: ctx.agencyId, userId: b.assignedToId, status: 'ACTIVE' } }))) throw new BadRequestException('Assignee is not an active member');
    const t = await this.prisma.task.create({ data: { ...b, agencyId: ctx.agencyId, createdById: ctx.userId, assignedToId: b.assignedToId ?? ctx.userId } });
    if (t.assignedToId && t.assignedToId !== ctx.userId) await this.prisma.notification.create({ data: { agencyId: ctx.agencyId, userId: t.assignedToId, title: `New task: ${t.title}`, body: t.dueAt ? `Due ${t.dueAt.toISOString().slice(0, 16).replace('T', ' ')}` : undefined, link: '/tasks' } });
    await this.audit.log(ctx, { action: 'task.created', entityType: 'Task', entityId: t.id, summary: `Created task "${t.title}"` });
    await safeEvaluate(this.engine, ctx.agencyId, t.bookingId);
    return t;
  }

  @Patch(':id')
  async update(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(taskSchema.partial().extend({ status: z.enum(['TODO', 'IN_PROGRESS', 'BLOCKED', 'AWAITING_APPROVAL', 'DONE', 'CANCELLED']).optional(), completionNotes: zOptStr }))) b: any) {
    const t = await this.prisma.task.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!t) throw new NotFoundException('Task not found');
    // Assignees can update their own tasks; changing other people's work requires tasks.manage.
    if (t.assignedToId !== ctx.userId && !can(ctx, 'tasks.manage')) throw new BadRequestException('You can only update tasks assigned to you');
    const done = b.status === 'DONE' && t.status !== 'DONE';
    const u = await this.prisma.task.update({ where: { id }, data: { ...b, ...(done ? { completedAt: new Date() } : b.status && b.status !== 'DONE' ? { completedAt: null } : {}) } });
    if (b.assignedToId && b.assignedToId !== t.assignedToId && b.assignedToId !== ctx.userId) await this.prisma.notification.create({ data: { agencyId: ctx.agencyId, userId: b.assignedToId, title: `Task assigned: ${u.title}`, link: '/tasks' } });
    await this.audit.log(ctx, { action: done ? 'task.completed' : 'task.updated', entityType: 'Task', entityId: id, summary: `${done ? 'Completed' : 'Updated'} task "${t.title}"${b.completionNotes ? `: ${b.completionNotes}` : ''}` });
    if (done && t.issueId) await this.prisma.issueEvent.create({ data: { issueId: t.issueId, type: 'NOTE', note: `Task completed: ${t.title}${b.completionNotes ? ` — ${b.completionNotes}` : ''}`, actorId: ctx.userId } });
    await safeEvaluate(this.engine, ctx.agencyId, t.bookingId);
    return u;
  }
}

@Controller('notifications')
export class NotificationsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  async list(@CurrentCtx() ctx: Ctx) {
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({ where: { agencyId: ctx.agencyId, userId: ctx.userId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.notification.count({ where: { agencyId: ctx.agencyId, userId: ctx.userId, readAt: null } }),
    ]);
    return { items, unread };
  }

  @Post('read')
  async read(@CurrentCtx() ctx: Ctx, @Body() b: { ids?: string[] }) {
    await this.prisma.notification.updateMany({ where: { agencyId: ctx.agencyId, userId: ctx.userId, readAt: null, ...(b?.ids?.length ? { id: { in: b.ids } } : {}) }, data: { readAt: new Date() } });
    return { ok: true };
  }
}

@Controller('audit')
export class AuditController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('audit.view')
  async list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    const take = Math.min(Number(q.take ?? 100), 500);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        agencyId: ctx.agencyId, actorId: q.actorId || undefined, entityType: q.entityType || undefined, entityId: q.entityId || undefined,
        ...(q.action ? { action: { startsWith: q.action } } : {}),
        ...(q.from || q.to ? { createdAt: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } } : {}),
      },
      orderBy: { createdAt: 'desc' }, take, skip: Number(q.skip ?? 0),
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorId).filter(Boolean))] as string[] } }, select: { id: true, firstName: true, lastName: true } });
    return rows.map((r) => ({ ...r, actor: users.find((u) => u.id === r.actorId) ?? null }));
  }
}

@Module({ controllers: [TasksController, NotificationsController, AuditController] })
export class WorkModule {}
