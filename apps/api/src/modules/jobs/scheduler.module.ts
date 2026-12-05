import { Injectable, Logger, Module, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { config } from '../../config';
import { PrismaService } from '../../common/prisma.service';
import { BillingModule, BillingService } from '../billing/billing.module';
import { NotifierService } from '../communications/notifier.service';
import { IntelligenceService } from '../intelligence/engine.service';
import { QueueService } from './queue.service';

/**
 * Periodic work. Cron ticks only enqueue jobs (guarded by a Postgres advisory lock so
 * multiple API instances don't double-run); the queue worker does the actual work with retries.
 */
@Injectable()
export class SchedulerService implements OnModuleInit {
  private log = new Logger('Scheduler');
  constructor(private prisma: PrismaService, private queue: QueueService, private engine: IntelligenceService, private notifier: NotifierService, private billing: BillingService) {}

  private get enabled() {
    return process.env.NODE_ENV !== 'test' && !config().DISABLE_SCHEDULER;
  }

  onModuleInit() {
    this.queue.register('intelligence.sweep', (p) => this.engine.sweepAgency(p.agencyId));
    this.queue.register('reminders.run', (p) => this.reminders(p.agencyId));
    this.queue.register('billing.lifecycle', () => this.billing.lifecycle());
  }

  /** Time-based rules (deadlines, departures, overdue invoices) need regular re-evaluation. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async sweep() {
    if (!this.enabled) return;
    await this.queue.withLeaderLock(7001, async () => {
      const agencies = await this.prisma.agency.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
      const slot = Math.floor(Date.now() / 600_000);
      for (const a of agencies) await this.queue.enqueue('intelligence.sweep', { agencyId: a.id }, { dedupeKey: `sweep:${a.id}:${slot}`, maxAttempts: 2 });
    });
  }

  @Cron('0 8 * * *', { timeZone: 'Africa/Lagos' })
  async dailyReminders() {
    if (!this.enabled) return;
    await this.queue.withLeaderLock(7002, async () => {
      const agencies = await this.prisma.agency.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
      const day = new Date().toISOString().slice(0, 10);
      for (const a of agencies) await this.queue.enqueue('reminders.run', { agencyId: a.id }, { dedupeKey: `reminders:${a.id}:${day}` });
    });
  }

  @Cron(CronExpression.EVERY_HOUR)
  async billingLifecycle() {
    if (!this.enabled) return;
    await this.queue.withLeaderLock(7003, async () => {
      await this.queue.enqueue('billing.lifecycle', {}, { dedupeKey: `billing:${new Date().toISOString().slice(0, 13)}` });
    });
  }

  /** Customer reminders: overdue payments, departures and visa appointments. Each is sent once per window. */
  async reminders(agencyId: string) {
    const agency = await this.prisma.agency.findUniqueOrThrow({ where: { id: agencyId } });
    const s = agency.settings as any;
    const now = new Date();
    const everyDays = s?.reminders?.paymentReminderDays ?? 3;
    const overdue = await this.prisma.invoice.findMany({ where: { agencyId, status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, dueDate: { lt: now }, balance: { gt: 0 } } });
    for (const inv of overdue) {
      const recent = await this.prisma.communication.findFirst({ where: { agencyId, event: 'payment.overdue', customerId: inv.customerId, queuedAt: { gt: new Date(now.getTime() - everyDays * 86_400_000) }, body: { contains: inv.number } } });
      if (!recent) await this.notifier.trigger(agencyId, 'payment.overdue', { invoiceId: inv.id });
    }
    const hours = s?.reminders?.departureHours ?? 48;
    const departing = await this.prisma.booking.findMany({ where: { agencyId, lifecycleStatus: 'ACTIVE', serviceType: { in: ['FLIGHT', 'TOUR'] }, startDate: { gt: now, lte: new Date(now.getTime() + hours * 3600_000) } } });
    for (const b of departing) {
      const sent = await this.prisma.communication.findFirst({ where: { agencyId, bookingId: b.id, event: 'departure.approaching' } });
      if (!sent) await this.notifier.trigger(agencyId, 'departure.approaching', { bookingId: b.id });
    }
    const appointments = await this.prisma.visaApplication.findMany({ where: { agencyId, appointmentAt: { gt: now, lte: new Date(now.getTime() + 72 * 3600_000) }, biometricsAt: null } });
    for (const v of appointments) {
      const sent = await this.prisma.communication.findFirst({ where: { agencyId, bookingId: v.bookingId, event: 'appointment.reminder' } });
      if (!sent) await this.notifier.trigger(agencyId, 'appointment.reminder', { bookingId: v.bookingId });
    }
    this.log.log(`Reminders for ${agency.name}: ${overdue.length} overdue, ${departing.length} departures, ${appointments.length} appointments`);
  }
}

@Module({ imports: [BillingModule], providers: [SchedulerService] })
export class SchedulerModule {}
