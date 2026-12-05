import { Global, Injectable, Logger, Module } from '@nestjs/common';
import type { Booking, CommunicationStatus, DocumentationStatus, IssueSeverity, PaymentStatus, Prisma, SupplierStatus } from '@prisma/client';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { computeFinancialSummary, FinancialSummary } from '../finance/summary';
import { isConfirmedStage } from '../bookings/workflows';
import { BookingSnapshot, deriveHealth, DetectedIssue, evaluateBookingRules, fm, priorityScore } from './rules';

export const SNAPSHOT_INCLUDE = {
  flight: true,
  segments: { orderBy: { sortOrder: 'asc' } },
  visa: true,
  checklist: { orderBy: { sortOrder: 'asc' } },
  tour: true,
  travellers: true,
  invoices: { include: { allocations: { include: { payment: { select: { fxRate: true, status: true, currency: true } } } }, creditNotes: true } },
  supplierBills: { include: { payments: true } },
  expenses: true,
  refunds: true,
  tasks: { where: { status: { notIn: ['DONE', 'CANCELLED'] } }, select: { id: true, title: true, dueAt: true, assignedToId: true, status: true } },
  communications: { select: { event: true, status: true, channel: true, queuedAt: true }, orderBy: { queuedAt: 'desc' } },
  documents: { where: { deletedAt: null }, select: { id: true, category: true, deletedAt: true } },
} satisfies Prisma.BookingInclude;

export type LoadedBooking = Prisma.BookingGetPayload<{ include: typeof SNAPSHOT_INCLUDE }>;

/**
 * Booking Intelligence Engine.
 * Re-derives each status dimension from source records, runs the explicit rule set,
 * and synchronises the persisted issue list (open → auto-resolved when the condition clears).
 */
@Injectable()
export class IntelligenceService {
  private log = new Logger('Intelligence');
  constructor(private prisma: PrismaService) {}

  async loadSnapshot(agencyId: string, bookingId: string): Promise<{ loaded: LoadedBooking; snapshot: BookingSnapshot; reportingCurrency: string } | null> {
    const loaded = await this.prisma.booking.findFirst({ where: { id: bookingId, agencyId }, include: SNAPSHOT_INCLUDE });
    if (!loaded) return null;
    const agency = await this.prisma.agency.findUniqueOrThrow({ where: { id: agencyId }, select: { reportingCurrency: true } });
    const deposits = await this.prisma.payment.findMany({
      where: { agencyId, bookingId, status: 'POSTED' },
      include: { allocations: { where: { reversedAt: null } } },
    });
    const finance = computeFinancialSummary(
      {
        booking: loaded,
        invoices: loaded.invoices,
        bills: loaded.supplierBills,
        expenses: loaded.expenses,
        refunds: loaded.refunds,
        unallocatedDeposits: deposits.map((p) => ({ ...p, allocated: p.allocations.reduce((a, x) => a.plus(D(x.amountFromPayment)), D(0)) })) as any,
      },
      agency.reportingCurrency,
    );
    const snapshot: BookingSnapshot = {
      booking: loaded,
      flight: loaded.flight,
      segments: loaded.segments,
      visa: loaded.visa,
      checklist: loaded.checklist,
      tour: loaded.tour,
      travellers: loaded.travellers,
      invoices: loaded.invoices,
      bills: loaded.supplierBills,
      refunds: loaded.refunds,
      expenses: loaded.expenses,
      openTasks: loaded.tasks,
      communications: loaded.communications,
      documents: loaded.documents,
      finance,
    };
    return { loaded, snapshot, reportingCurrency: agency.reportingCurrency };
  }

  /** Derive the separate status dimensions from the underlying records. */
  deriveStatuses(s: BookingSnapshot, now = new Date()) {
    const b = s.booking;
    const f = s.finance;
    const invs = s.invoices.filter((i) => i.status !== 'VOID' && i.status !== 'DRAFT');

    let paymentStatus: PaymentStatus;
    const refundedR = D(f.refundsPaid);
    const collected = D(f.collected);
    if (refundedR.gt(0) && refundedR.gte(D(f.cashReceived)) && D(f.cashReceived).gt(0)) paymentStatus = 'REFUNDED';
    else if (refundedR.gt(0)) paymentStatus = 'PARTIALLY_REFUNDED';
    else if (!invs.length) paymentStatus = D(f.unallocatedDeposits).gt(0) ? 'PARTIALLY_PAID' : 'NOT_INVOICED';
    else if (invs.some((i) => i.dueDate && i.dueDate < now && D(i.balance).gt(0))) paymentStatus = 'OVERDUE';
    else if (f.fullyCollected) paymentStatus = 'PAID';
    else if (collected.gt(0)) paymentStatus = 'PARTIALLY_PAID';
    else paymentStatus = 'UNPAID';

    let supplierStatus: SupplierStatus;
    const confirmedBills = s.bills.filter((x) => x.costStatus === 'CONFIRMED' && !x.voidedAt);
    if (b.noSupplierCost) supplierStatus = 'NOT_REQUIRED';
    else if (confirmedBills.length && D(f.supplierPayable).lte(0) && D(f.supplierCostEstimated).lte(0)) supplierStatus = 'PAID';
    else if (D(f.supplierPaid).gt(0)) supplierStatus = 'PARTIALLY_PAID';
    // "Confirmed" means the supplier confirmed the service — a recorded cost alone is not a confirmation.
    else if (isConfirmedStage(b.serviceType, b.serviceStatus) || s.flight?.confirmationStatus === 'CONFIRMED') supplierStatus = 'CONFIRMED';
    else supplierStatus = 'AWAITING_SUPPLIER';

    let documentationStatus: DocumentationStatus = 'NOT_REQUIRED';
    if (b.serviceType === 'VISA') {
      const req = s.checklist.filter((c) => c.required);
      const done = req.filter((c) => ['RECEIVED', 'VERIFIED', 'WAIVED'].includes(c.status));
      documentationStatus = !s.checklist.length ? 'MISSING' : done.length === req.length ? 'COMPLETE' : done.length === 0 ? 'MISSING' : 'INCOMPLETE';
    } else if (b.serviceType === 'FLIGHT' && s.flight?.ticketStatus === 'ISSUED') {
      documentationStatus = s.documents.some((d) => d.category === 'TICKET') ? 'COMPLETE' : 'INCOMPLETE';
    } else if (b.serviceType === 'TOUR' && isConfirmedStage('TOUR', b.serviceStatus)) {
      documentationStatus = s.tour?.documentsShared ? 'COMPLETE' : 'INCOMPLETE';
    }

    const latest = s.communications[0];
    const communicationStatus: CommunicationStatus = !latest
      ? 'NONE'
      : latest.status === 'FAILED' ? 'FAILED'
      : latest.status === 'DELIVERED' || latest.status === 'READ' ? 'DELIVERED'
      : latest.status === 'SENT' ? 'SENT' : 'PENDING';

    return { paymentStatus, supplierStatus, documentationStatus, communicationStatus };
  }

  /** Evaluate one booking: refresh statuses, sync issues, set health. */
  async evaluateBooking(agencyId: string, bookingId: string, now = new Date()): Promise<{ health: string; issues: DetectedIssue[]; finance: FinancialSummary } | null> {
    const data = await this.loadSnapshot(agencyId, bookingId);
    if (!data) return null;
    const { snapshot, loaded } = data;

    const statuses = this.deriveStatuses(snapshot, now);
    // Rules read the derived statuses, so apply them to the snapshot first.
    Object.assign(snapshot.booking, statuses);
    const detected = loaded.lifecycleStatus === 'CANCELLED' ? evaluateBookingRules(snapshot, now).filter((i) => i.category === 'REVENUE') : evaluateBookingRules(snapshot, now);

    await this.syncIssues(agencyId, detected.map((d) => ({ ...d, scopeKey: `B:${bookingId}`, bookingId, customerId: loaded.customerId, assignedToId: d.assignedToId ?? loaded.assignedToId })), `B:${bookingId}`, now);

    const open = await this.prisma.issue.findMany({ where: { agencyId, bookingId, status: { in: ['OPEN', 'IN_PROGRESS'] } }, select: { severity: true, blocking: true, dueAt: true, impactAmount: true } });
    const health = deriveHealth(open);
    const score = open.reduce((acc, i) => Math.max(acc, priorityScore(i, now)), 0);
    await this.prisma.booking.update({ where: { id: bookingId }, data: { ...statuses, healthState: health, healthScore: score, healthEvaluatedAt: now } });
    return { health, issues: detected, finance: snapshot.finance };
  }

  /**
   * Upsert detected issues for one scope and auto-resolve the scope's issues that no longer fire.
   * Snoozed issues stay snoozed until their snooze date.
   */
  async syncIssues(
    agencyId: string,
    detected: (DetectedIssue & { scopeKey: string; bookingId?: string | null; customerId?: string | null; quotationId?: string | null; enquiryId?: string | null })[],
    scopeKey: string,
    now = new Date(),
  ) {
    const fingerprints = new Set<string>();
    for (const d of detected) {
      const fingerprint = `${d.scopeKey}:${d.ruleKey}${d.subjectKey ? ':' + d.subjectKey : ''}`;
      fingerprints.add(fingerprint);
      const existing = await this.prisma.issue.findUnique({ where: { agencyId_fingerprint: { agencyId, fingerprint } } });
      const fields = {
        ruleKey: d.ruleKey, category: d.category, severity: d.severity, blocking: !!d.blocking, title: d.title, reason: d.reason,
        recommendedAction: d.recommendedAction, actionType: d.actionType ?? null, dueAt: d.dueAt ?? null,
        impactAmount: d.impactAmount != null ? D(d.impactAmount).toFixed(2) : null, invoiceId: d.invoiceId ?? null,
        bookingId: d.bookingId ?? null, customerId: d.customerId ?? null, quotationId: d.quotationId ?? null, enquiryId: d.enquiryId ?? null,
        lastDetectedAt: now,
      };
      if (!existing) {
        await this.prisma.issue.create({
          data: { agencyId, fingerprint, ...fields, assignedToId: d.assignedToId ?? null, detectedAt: now, events: { create: { type: 'DETECTED', note: d.reason } } },
        });
        continue;
      }
      const wasClosed = existing.status === 'RESOLVED' || existing.status === 'AUTO_RESOLVED';
      const snoozeOver = existing.status === 'SNOOZED' && (!existing.snoozedUntil || existing.snoozedUntil <= now);
      const events: Prisma.IssueEventCreateWithoutIssueInput[] = [];
      let status = existing.status;
      if (wasClosed || snoozeOver) {
        status = 'OPEN';
        events.push({ type: 'REOPENED', note: wasClosed ? 'Condition detected again' : 'Snooze period ended' });
      }
      if (existing.severity !== d.severity) events.push({ type: 'SEVERITY', note: `${existing.severity} → ${d.severity}` });
      await this.prisma.issue.update({
        where: { id: existing.id },
        data: {
          ...fields, status,
          assignedToId: existing.assignedToId ?? d.assignedToId ?? null,
          ...(wasClosed ? { resolvedAt: null, resolvedById: null, resolutionNotes: null, detectedAt: now } : {}),
          events: events.length ? { create: events } : undefined,
        },
      });
    }

    const stale = await this.prisma.issue.findMany({
      where: { agencyId, fingerprint: { startsWith: `${scopeKey}:` }, status: { in: ['OPEN', 'IN_PROGRESS', 'SNOOZED'] } },
    });
    for (const st of stale) {
      if (fingerprints.has(st.fingerprint)) continue;
      await this.prisma.issue.update({
        where: { id: st.id },
        data: {
          status: 'AUTO_RESOLVED', resolvedAt: now,
          resolutionNotes: st.resolutionNotes ?? 'The underlying condition was cleared by an update to the record.',
          events: { create: { type: 'AUTO_RESOLVED', note: 'Condition no longer detected' } },
        },
      });
    }
  }

  /** Agency-level rules that are not tied to one booking. */
  async evaluateAgencyRules(agencyId: string, now = new Date()) {
    const DAY = 86_400_000;
    const detected: Parameters<IntelligenceService['syncIssues']>[1] = [];

    const accepted = await this.prisma.quotation.findMany({
      where: { agencyId, status: 'ACCEPTED', bookings: { none: {} }, respondedAt: { lt: new Date(now.getTime() - DAY) } },
      include: { enquiry: { select: { assignedToId: true } } },
    });
    for (const q of accepted) {
      detected.push({
        scopeKey: 'A', ruleKey: 'QUOTATION_ACCEPTED_NO_BOOKING', subjectKey: q.id, category: 'REVENUE', severity: 'HIGH',
        title: `Quotation ${q.number} accepted — no booking created`,
        reason: `The customer accepted ${fm(q.currency, D(q.total).toFixed(2))} on ${q.respondedAt!.toISOString().slice(0, 10)} but no booking exists. Revenue may be lost.`,
        recommendedAction: 'Convert the quotation into a booking.', actionType: 'CONVERT_QUOTATION',
        quotationId: q.id, customerId: q.customerId, assignedToId: q.enquiry?.assignedToId ?? q.createdById,
        impactAmount: D(q.total).toFixed(2), dueAt: new Date(q.respondedAt!.getTime() + DAY),
      });
    }

    const stale = await this.prisma.quotation.findMany({
      where: { agencyId, status: 'SENT', sentAt: { lt: new Date(now.getTime() - 3 * DAY) } },
      include: { enquiry: { select: { assignedToId: true } } },
    });
    for (const q of stale) {
      const expired = q.validUntil && q.validUntil < now;
      detected.push({
        scopeKey: 'A', ruleKey: 'QUOTATION_AWAITING_RESPONSE', subjectKey: q.id, category: 'OPERATIONAL', severity: expired ? 'MEDIUM' : 'LOW',
        title: expired ? `Quotation ${q.number} expired without response` : `Quotation ${q.number} awaiting follow-up`,
        reason: `Sent ${q.sentAt!.toISOString().slice(0, 10)} with no response recorded.`,
        recommendedAction: expired ? 'Contact the customer, then re-quote or mark the quotation rejected.' : 'Follow up with the customer.',
        actionType: 'FOLLOW_UP_QUOTATION', quotationId: q.id, customerId: q.customerId,
        assignedToId: q.enquiry?.assignedToId ?? q.createdById, impactAmount: D(q.total).toFixed(2),
        dueAt: new Date(q.sentAt!.getTime() + 3 * DAY),
      });
    }

    const enquiries = await this.prisma.enquiry.findMany({
      where: { agencyId, stage: { notIn: ['CONVERTED', 'LOST'] }, followUpAt: { lt: now } },
    });
    for (const e of enquiries) {
      detected.push({
        scopeKey: 'A', ruleKey: 'ENQUIRY_FOLLOW_UP_DUE', subjectKey: e.id, category: 'OPERATIONAL', severity: 'LOW',
        title: `Follow up enquiry ${e.reference}`, reason: `${e.title} — follow-up was due ${e.followUpAt!.toISOString().slice(0, 10)}.`,
        recommendedAction: 'Contact the customer and update the enquiry stage.', actionType: 'OPEN_ENQUIRY',
        enquiryId: e.id, customerId: e.customerId, assignedToId: e.assignedToId, dueAt: e.followUpAt,
      });
    }

    const unallocated = await this.prisma.$queryRaw<{ id: string; number: string; customerId: string; amount: any; currency: string; fxRate: any; receivedAt: Date; allocated: any; recordedById: string | null }[]>`
      SELECT p.id, p.number, p."customerId", p.amount, p.currency, p."fxRate", p."receivedAt", p."recordedById",
             COALESCE(SUM(a."amountFromPayment") FILTER (WHERE a."reversedAt" IS NULL), 0) AS allocated
      FROM "Payment" p LEFT JOIN "PaymentAllocation" a ON a."paymentId" = p.id
      WHERE p."agencyId" = ${agencyId} AND p.status = 'POSTED' AND p."receivedAt" < ${new Date(now.getTime() - 2 * DAY)}
      GROUP BY p.id HAVING p.amount - COALESCE(SUM(a."amountFromPayment") FILTER (WHERE a."reversedAt" IS NULL), 0) > 0.009`;
    const refunded = new Map<string, any>();
    if (unallocated.length) {
      const rs = await this.prisma.refund.groupBy({ by: ['paymentId'], where: { agencyId, paymentId: { in: unallocated.map((u) => u.id) }, status: { not: 'REJECTED' } }, _sum: { amount: true } });
      rs.forEach((r) => refunded.set(r.paymentId, r._sum.amount));
    }
    for (const p of unallocated) {
      const free = D(p.amount).minus(D(p.allocated)).minus(D(refunded.get(p.id)));
      if (free.lte(0.009)) continue;
      detected.push({
        scopeKey: 'A', ruleKey: 'UNALLOCATED_PAYMENT', subjectKey: p.id, category: 'REVENUE', severity: 'LOW',
        title: `Payment ${p.number} not applied to an invoice`,
        reason: `${fm(p.currency, free.toFixed(2))} received ${p.receivedAt.toISOString().slice(0, 10)} is sitting as an unallocated deposit.`,
        recommendedAction: 'Allocate the payment to the customer\'s invoice(s).', actionType: 'ALLOCATE_PAYMENT',
        customerId: p.customerId, assignedToId: p.recordedById, impactAmount: free.mul(D(p.fxRate)).toFixed(2),
      });
    }

    await this.syncIssues(agencyId, detected, 'A', now);
  }

  /** Full sweep — time-based rules (deadlines, overdue) need periodic re-evaluation. */
  async sweepAgency(agencyId: string) {
    const bookings = await this.prisma.booking.findMany({
      where: { agencyId, OR: [{ lifecycleStatus: { in: ['ACTIVE', 'COMPLETED'] }, financialClosedAt: null }, { refunds: { some: { status: { in: ['PENDING', 'APPROVED'] } } } }] },
      select: { id: true },
    });
    for (const b of bookings) {
      try {
        await this.evaluateBooking(agencyId, b.id);
      } catch (e: any) {
        this.log.error(`Evaluation failed for booking ${b.id}: ${e.message}`);
      }
    }
    await this.evaluateAgencyRules(agencyId);
  }
}

/** Shared helper so services can fire evaluation without awaiting failures. */
export async function safeEvaluate(engine: IntelligenceService, agencyId: string, bookingId: string | null | undefined) {
  if (!bookingId) return;
  try {
    await engine.evaluateBooking(agencyId, bookingId);
  } catch (e) {
    new Logger('Intelligence').error(`evaluate ${bookingId} failed: ${(e as Error).message}`);
  }
}

export type BookingRow = Booking;
export type Severity = IssueSeverity;

@Global()
@Module({ providers: [IntelligenceService], exports: [IntelligenceService] })
export class IntelligenceCoreModule {}
