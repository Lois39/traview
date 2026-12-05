import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Channel } from '@prisma/client';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { PdfService } from '../documents/pdf.service';
import { StorageService } from '../documents/storage.service';
import { QueueService } from '../jobs/queue.service';
import { emailProvider, smsProvider } from './providers';
import { DEFAULT_TEMPLATES, defaultChannels, render } from './templates';

export interface TriggerRefs {
  customerId?: string | null;
  bookingId?: string | null;
  invoiceId?: string | null;
  paymentId?: string | null;
  quotationId?: string | null;
  refundId?: string | null;
  actorId?: string | null;
  /** explicit staff action: send even if auto-sending is off for this event */
  manual?: boolean;
  channels?: Channel[];
  extraVars?: Record<string, string>;
}

const fmtMoney = (v: any, ccy: string) => `${ccy} ${D(v).toNumber().toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d?: Date | null) => (d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/**
 * Turns business events into customer communications. Messages are queued and sent
 * by a background worker, so a provider outage never blocks saving a booking.
 * Status progresses QUEUED → SENT (provider accepted) → DELIVERED only when the
 * provider confirms; we never claim a message was read without evidence.
 */
@Injectable()
export class NotifierService implements OnModuleInit {
  private log = new Logger('Notifier');

  constructor(private prisma: PrismaService, private queue: QueueService, private pdf: PdfService, private storage: StorageService) {}

  onModuleInit() {
    this.queue.register('communication.send', (p) => this.deliver(p.communicationId));
  }

  async trigger(agencyId: string, event: string, refs: TriggerRefs) {
    try {
      return await this.prepare(agencyId, event, refs);
    } catch (e: any) {
      if (refs.manual) throw e;
      this.log.warn(`Notification ${event} skipped: ${e.message}`);
      return [];
    }
  }

  private async prepare(agencyId: string, event: string, refs: TriggerRefs) {
    const agency = await this.prisma.agency.findUniqueOrThrow({ where: { id: agencyId } });
    const settings = agency.settings as any;
    const pref = defaultChannels(settings, event);
    if (!refs.manual && !pref.auto) return [];
    const channels: Channel[] = refs.channels ?? (['EMAIL', 'SMS'] as Channel[]).filter((c) => (pref as any)[c]);
    if (!channels.length) return [];

    const vars: Record<string, string> = {
      agency_name: agency.name, agency_phone: agency.phone ?? '', agency_email: agency.email ?? '',
      payment_instructions: settings?.invoice?.paymentInstructions ?? '',
    };
    const attachments: string[] = [];
    let customerId = refs.customerId ?? null;
    let bookingId = refs.bookingId ?? null;

    if (refs.bookingId) {
      const b = await this.prisma.booking.findFirst({ where: { id: refs.bookingId, agencyId }, include: { flight: true, visa: true, segments: { orderBy: { departureAt: 'asc' } }, tour: true, checklist: true, documents: { where: { deletedAt: null, category: 'TICKET' } } } });
      if (b) {
        customerId ??= b.customerId;
        const dep = b.segments[0]?.departureAt ?? b.tour?.departureDate ?? b.startDate;
        Object.assign(vars, {
          booking_ref: b.reference, booking_title: b.title, departure_date: fmtDate(dep), pnr: b.flight?.pnr ?? '',
          pnr_line: b.flight?.pnr ? ` Booking reference (PNR): ${b.flight.pnr}.` : '',
          destination: b.visa?.destinationCountry ?? b.tour?.destination ?? '',
          visa_decision: b.visa?.decision ? b.visa.decision.toLowerCase() : '',
          appointment_date: b.visa?.appointmentAt ? `${fmtDate(b.visa.appointmentAt)} ${b.visa.appointmentAt.toISOString().slice(11, 16)}` : '',
          appointment_location: b.visa?.appointmentLocation ?? '',
          missing_documents: b.checklist.filter((c) => c.required && !['RECEIVED', 'VERIFIED', 'WAIVED'].includes(c.status)).map((c) => `• ${c.name}`).join('\n'),
        });
        if (event === 'ticket.issued') attachments.push(...b.documents.map((d) => d.id));
      }
    }
    if (refs.invoiceId) {
      const inv = await this.prisma.invoice.findFirst({ where: { id: refs.invoiceId, agencyId } });
      if (inv) {
        customerId ??= inv.customerId;
        bookingId ??= inv.bookingId;
        Object.assign(vars, { invoice_number: inv.number, amount: fmtMoney(inv.total, inv.currency), balance: fmtMoney(inv.balance, inv.currency), due_date: fmtDate(inv.dueDate) });
        if (event === 'invoice.issued' && channels.includes('EMAIL')) attachments.push((await this.pdf.generateAndStore(agencyId, 'invoice', inv.id, refs.actorId)).doc.id);
      }
    }
    if (refs.paymentId) {
      const p = await this.prisma.payment.findFirst({ where: { id: refs.paymentId, agencyId } });
      if (p) {
        customerId ??= p.customerId;
        const bal = await this.prisma.invoice.aggregate({ where: { agencyId, customerId: p.customerId, status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, currency: p.currency }, _sum: { balance: true } });
        Object.assign(vars, { receipt_number: p.number, amount: fmtMoney(p.amount, p.currency), balance: fmtMoney(bal._sum.balance ?? 0, p.currency) });
        if (channels.includes('EMAIL')) attachments.push((await this.pdf.generateAndStore(agencyId, 'receipt', p.id, refs.actorId)).doc.id);
      }
    }
    if (refs.quotationId) {
      const q = await this.prisma.quotation.findFirst({ where: { id: refs.quotationId, agencyId } });
      if (q) {
        customerId ??= q.customerId;
        Object.assign(vars, { quotation_number: q.number, quotation_title: q.title ?? 'your trip', amount: fmtMoney(q.total, q.currency), valid_until: fmtDate(q.validUntil) });
        if (channels.includes('EMAIL')) attachments.push((await this.pdf.generateAndStore(agencyId, 'quotation', q.id, refs.actorId)).doc.id);
      }
    }
    if (refs.refundId) {
      const r = await this.prisma.refund.findFirst({ where: { id: refs.refundId, agencyId } });
      if (r) Object.assign(vars, { refund_number: r.number, amount: fmtMoney(r.amount, r.currency) });
    }
    if (!customerId) throw new BadRequestException('No customer to notify');
    const customer = await this.prisma.customer.findFirstOrThrow({ where: { id: customerId, agencyId } });
    vars.customer_name = customer.type === 'CORPORATE' && customer.companyName ? customer.companyName : customer.firstName;
    Object.assign(vars, refs.extraVars ?? {});

    const created = [];
    for (const channel of channels) {
      const recipient = channel === 'EMAIL' ? customer.email : customer.phone;
      const custom = await this.prisma.messageTemplate.findUnique({ where: { agencyId_event_channel: { agencyId, event, channel } } });
      const tpl = custom?.isActive ? custom : DEFAULT_TEMPLATES[event]?.[channel];
      if (!tpl) continue;
      const comm = await this.prisma.communication.create({
        data: {
          agencyId, customerId, bookingId, channel, event, recipient: recipient ?? '(missing)',
          subject: tpl.subject ? render(tpl.subject, vars) : null, body: render(tpl.body, vars), templateKey: `${event}:${channel}`,
          attachmentIds: channel === 'EMAIL' ? attachments : [], sentById: refs.actorId ?? null,
          status: recipient ? 'QUEUED' : 'FAILED', error: recipient ? null : `Customer has no ${channel === 'EMAIL' ? 'email address' : 'phone number'}`,
        },
      });
      if (recipient) await this.queue.enqueue('communication.send', { communicationId: comm.id }, { maxAttempts: 4 });
      created.push(comm);
    }
    return created;
  }

  /** Worker: send one queued communication through the configured provider. */
  async deliver(communicationId: string) {
    const c = await this.prisma.communication.findUnique({ where: { id: communicationId } });
    if (!c || c.status !== 'QUEUED') return;
    const agency = await this.prisma.agency.findUniqueOrThrow({ where: { id: c.agencyId }, select: { name: true, email: true } });
    try {
      let result;
      if (c.channel === 'EMAIL') {
        const docs = c.attachmentIds.length ? await this.prisma.document.findMany({ where: { id: { in: c.attachmentIds }, agencyId: c.agencyId } }) : [];
        const attachments = await Promise.all(docs.map(async (d) => ({ filename: d.name, content: await this.storage.get(d.storageKey), contentType: d.mimeType })));
        result = await emailProvider().send({ to: c.recipient, subject: c.subject ?? agency.name, text: c.body, fromName: agency.name, replyTo: agency.email ?? undefined, attachments });
      } else if (c.channel === 'SMS') {
        result = await smsProvider().send({ to: c.recipient, body: c.body });
      } else {
        throw new Error('WhatsApp is not yet enabled for this agency');
      }
      await this.prisma.communication.update({ where: { id: c.id }, data: { status: 'SENT', sentAt: new Date(), provider: result.provider, providerMessageId: result.messageId, attempts: { increment: 1 }, error: null } });
    } catch (e: any) {
      const attempts = c.attempts + 1;
      const final = attempts >= 4;
      await this.prisma.communication.update({ where: { id: c.id }, data: { attempts, error: String(e.message).slice(0, 500), ...(final ? { status: 'FAILED' } : {}) } });
      if (!final) throw e; // let the queue retry with backoff
      if (c.sentById) {
        await this.prisma.notification.create({ data: { agencyId: c.agencyId, userId: c.sentById, title: `${c.channel} to ${c.recipient} failed`, body: e.message, link: c.bookingId ? `/bookings/${c.bookingId}` : undefined } });
      }
    }
  }
}
