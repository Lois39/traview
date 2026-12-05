import { BadRequestException, Body, Controller, Get, Global, Module, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service';
import { Ctx, CurrentCtx, RequirePermissions } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { V, zOptId } from '../../common/zod';
import { QueueService } from '../jobs/queue.service';
import { NotifierService } from './notifier.service';
import { DEFAULT_TEMPLATES, EVENTS } from './templates';

const composeSchema = z.object({
  customerId: z.string().uuid(),
  bookingId: zOptId,
  channels: z.array(z.enum(['EMAIL', 'SMS'])).min(1),
  subject: z.string().max(200).optional(),
  body: z.string().min(1).max(5000),
  event: z.string().optional(), // send a predefined template instead of custom text
});

@Controller('communications')
export class CommunicationsController {
  constructor(private prisma: PrismaService, private notifier: NotifierService, private queue: QueueService, private audit: AuditService) {}

  @Get()
  @RequirePermissions('customers.view')
  list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    return this.prisma.communication.findMany({
      where: { agencyId: ctx.agencyId, customerId: q.customerId, bookingId: q.bookingId, channel: q.channel, status: q.status },
      orderBy: { queuedAt: 'desc' },
      take: 200,
    });
  }

  @Get('events')
  events() {
    return { events: EVENTS, defaults: DEFAULT_TEMPLATES };
  }

  @Post()
  @RequirePermissions('communications.send')
  async compose(@CurrentCtx() ctx: Ctx, @Body(V(composeSchema)) b: z.infer<typeof composeSchema>) {
    const event = b.event && b.event !== 'custom' ? b.event : 'custom';
    const comms = await this.notifier.trigger(ctx.agencyId, event, {
      customerId: b.customerId, bookingId: b.bookingId, actorId: ctx.userId, manual: true, channels: b.channels,
      extraVars: { subject: b.subject ?? '', body: b.body },
    });
    if (!comms.length) throw new BadRequestException('Nothing was sent — check the customer contact details and template');
    await this.audit.log(ctx, { action: 'communication.sent', entityType: 'Customer', entityId: b.customerId, summary: `Sent ${event} message via ${b.channels.join(' & ')}` });
    return comms;
  }

  /** Send a predefined event template now (e.g. "Send ticket", "Remind about documents"). */
  @Post('trigger/:event')
  @RequirePermissions('communications.send')
  async trigger(@CurrentCtx() ctx: Ctx, @Param('event') event: string, @Body() b: { bookingId?: string; invoiceId?: string; customerId?: string; channels?: ('EMAIL' | 'SMS')[] }) {
    if (!EVENTS.some((e) => e.event === event)) throw new NotFoundException('Unknown event');
    const comms = await this.notifier.trigger(ctx.agencyId, event, { ...b, actorId: ctx.userId, manual: true });
    await this.audit.log(ctx, { action: 'communication.sent', entityType: b.bookingId ? 'Booking' : 'Customer', entityId: b.bookingId ?? b.customerId, summary: `Sent "${event}" notification` });
    return comms;
  }

  @Post(':id/retry')
  @RequirePermissions('communications.send')
  async retry(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    const c = await this.prisma.communication.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!c) throw new NotFoundException();
    if (c.status !== 'FAILED') throw new BadRequestException('Only failed messages can be retried');
    const cust = c.customerId ? await this.prisma.customer.findUnique({ where: { id: c.customerId } }) : null;
    const recipient = (c.channel === 'EMAIL' ? cust?.email : cust?.phone) ?? c.recipient;
    await this.prisma.communication.update({ where: { id }, data: { status: 'QUEUED', attempts: 0, error: null, recipient } });
    await this.queue.enqueue('communication.send', { communicationId: id });
    return { ok: true };
  }

  @Get('templates')
  @RequirePermissions('settings.manage')
  async templates(@CurrentCtx() ctx: Ctx) {
    const custom = await this.prisma.messageTemplate.findMany({ where: { agencyId: ctx.agencyId } });
    return EVENTS.flatMap((e) =>
      (['EMAIL', 'SMS'] as const).filter((ch) => DEFAULT_TEMPLATES[e.event]?.[ch]).map((ch) => {
        const c = custom.find((x) => x.event === e.event && x.channel === ch);
        const d = DEFAULT_TEMPLATES[e.event]![ch]!;
        return { event: e.event, label: e.label, channel: ch, subject: c?.subject ?? d.subject ?? null, body: c?.body ?? d.body, customised: !!c, isActive: c?.isActive ?? true };
      }),
    );
  }

  @Put('templates')
  @RequirePermissions('settings.manage')
  async saveTemplate(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ event: z.string(), channel: z.enum(['EMAIL', 'SMS']), subject: z.string().max(200).nullish(), body: z.string().min(1).max(5000), reset: z.boolean().optional() }))) b: any) {
    if (b.reset) {
      await this.prisma.messageTemplate.deleteMany({ where: { agencyId: ctx.agencyId, event: b.event, channel: b.channel } });
    } else {
      await this.prisma.messageTemplate.upsert({
        where: { agencyId_event_channel: { agencyId: ctx.agencyId, event: b.event, channel: b.channel } },
        create: { agencyId: ctx.agencyId, event: b.event, channel: b.channel, subject: b.subject ?? null, body: b.body },
        update: { subject: b.subject ?? null, body: b.body },
      });
    }
    await this.audit.log(ctx, { action: 'settings.template_updated', entityType: 'MessageTemplate', summary: `${b.reset ? 'Reset' : 'Updated'} ${b.channel} template for ${b.event}` });
    return { ok: true };
  }
}

@Global()
@Module({ controllers: [CommunicationsController], providers: [NotifierService], exports: [NotifierService] })
export class CommunicationsModule {}
