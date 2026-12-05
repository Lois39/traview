import type {
  Booking, Communication, Document, FlightDetails, FlightSegment, IssueCategory, IssueSeverity, Task, TourDetails,
  Traveller, VisaApplication, VisaChecklistItem,
} from '@prisma/client';
import { D } from '../../common/money';
import type { BillWithPayments, FinancialSummary, InvoiceWithAlloc } from '../finance/summary';
import { isConfirmedStage, stageDef } from '../bookings/workflows';

export interface BookingSnapshot {
  booking: Booking;
  flight: FlightDetails | null;
  segments: FlightSegment[];
  visa: VisaApplication | null;
  checklist: VisaChecklistItem[];
  tour: TourDetails | null;
  travellers: Traveller[];
  invoices: InvoiceWithAlloc[];
  bills: BillWithPayments[];
  refunds: { id: string; status: string; amount: any; fxRate: any; createdAt: Date; approvedAt: Date | null }[];
  expenses: { id: string; category: string; status: string }[];
  openTasks: Pick<Task, 'id' | 'title' | 'dueAt' | 'assignedToId' | 'status'>[];
  communications: Pick<Communication, 'event' | 'status' | 'channel' | 'queuedAt'>[];
  documents: Pick<Document, 'id' | 'category' | 'deletedAt'>[];
  finance: FinancialSummary;
}

export interface DetectedIssue {
  ruleKey: string;
  subjectKey?: string; // distinguishes multiple issues of one rule on one booking
  category: IssueCategory;
  severity: IssueSeverity;
  blocking?: boolean;
  title: string;
  reason: string;
  recommendedAction: string;
  actionType?: string;
  dueAt?: Date | null;
  impactAmount?: string | null; // reporting currency
  invoiceId?: string;
  assignedToId?: string | null;
}

export interface Rule {
  key: string;
  category: IssueCategory;
  description: string;
  evaluate(s: BookingSnapshot, now: Date): DetectedIssue | DetectedIssue[] | null;
}

const H = 3600_000;
const SYM: Record<string, string> = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' };
/** Human-readable money for issue explanations, e.g. ₦800,000.00 */
export const fm = (ccy: string, v: unknown) => `${SYM[ccy] ?? ccy + ' '}${Number(String(v)).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const DAY = 24 * H;
const hoursUntil = (d: Date | null | undefined, now: Date) => (d ? (d.getTime() - now.getTime()) / H : Infinity);
const fmtDate = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');
const isActive = (s: BookingSnapshot) => s.booking.lifecycleStatus === 'ACTIVE';
const isLive = (s: BookingSnapshot) => s.booking.lifecycleStatus === 'ACTIVE' || s.booking.lifecycleStatus === 'COMPLETED';

/** Departure / service start: earliest flight segment, tour departure, else booking start date. */
export function departureOf(s: BookingSnapshot): Date | null {
  if (s.segments.length) return s.segments.map((x) => x.departureAt).sort((a, b) => a.getTime() - b.getTime())[0];
  if (s.tour?.departureDate) return s.tour.departureDate;
  return s.booking.startDate;
}

const sentEvent = (s: BookingSnapshot, event: string) =>
  s.communications.some((c) => c.event === event && ['SENT', 'DELIVERED', 'READ', 'QUEUED'].includes(c.status));

// ─────────────────────────── Operational rules ───────────────────────────

const paidButUnconfirmed: Rule = {
  key: 'PAID_NOT_CONFIRMED',
  category: 'OPERATIONAL',
  description: 'Customer has paid but the flight reservation is still not confirmed',
  evaluate(s, now) {
    if (!isActive(s) || s.booking.serviceType !== 'FLIGHT' || !s.flight) return null;
    if (s.flight.confirmationStatus === 'CONFIRMED' || isConfirmedStage('FLIGHT', s.booking.serviceStatus)) return null;
    if (D(s.finance.collected).lte(0)) return null;
    const lastPayment = s.invoices.flatMap((i) => i.allocations).map((a) => a.createdAt).sort((a, b) => b.getTime() - a.getTime())[0];
    return {
      ruleKey: this.key, category: this.category, severity: 'CRITICAL',
      title: 'Customer paid but flight is unconfirmed',
      reason: `${fm(s.finance.currency, s.finance.collected)} has been collected but the reservation has not been confirmed with the supplier. Fares can change or seats can be released.`,
      recommendedAction: 'Confirm the reservation with the supplier and record the PNR.',
      actionType: 'CONFIRM_FLIGHT',
      dueAt: lastPayment ? new Date(lastPayment.getTime() + 4 * H) : now,
      impactAmount: s.finance.collected,
    };
  },
};

const departureTicketMissing: Rule = {
  key: 'DEPARTURE_TICKET_MISSING',
  category: 'OPERATIONAL',
  description: 'Departure is near and the ticket has not been issued',
  evaluate(s, now) {
    if (!isActive(s) || s.booking.serviceType !== 'FLIGHT' || !s.flight) return null;
    if (s.flight.ticketStatus === 'ISSUED') return null;
    const dep = departureOf(s);
    const h = hoursUntil(dep, now);
    if (h > 72 || h < -24) return null;
    return {
      ruleKey: this.key, category: this.category, severity: h <= 24 ? 'CRITICAL' : 'HIGH', blocking: h <= 24,
      title: h <= 24 ? 'Customer travels within 24 hours — no ticket' : 'Departure within 72 hours — ticket not issued',
      reason: `Departure is ${dep ? fmtDate(dep) : 'soon'} and the ticket has not been issued.`,
      recommendedAction: 'Issue the ticket, upload it and send it to the customer.',
      actionType: 'ISSUE_TICKET',
      dueAt: dep ? new Date(dep.getTime() - 12 * H) : now,
      impactAmount: s.finance.sellingPriceReporting,
    };
  },
};

const ticketingDeadline: Rule = {
  key: 'TICKETING_DEADLINE',
  category: 'OPERATIONAL',
  description: 'The airline ticketing time limit is approaching',
  evaluate(s, now) {
    if (!isActive(s) || !s.flight?.ticketingDeadline || s.flight.ticketStatus === 'ISSUED') return null;
    const h = hoursUntil(s.flight.ticketingDeadline, now);
    if (h > 48) return null;
    return {
      ruleKey: this.key, category: this.category, severity: h < 0 ? 'CRITICAL' : h <= 12 ? 'HIGH' : 'MEDIUM', blocking: h < 0,
      title: h < 0 ? 'Ticketing deadline has passed' : 'Ticketing deadline approaching',
      reason: `The reservation must be ticketed by ${fmtDate(s.flight.ticketingDeadline)} or it may be cancelled by the airline.`,
      recommendedAction: h < 0 ? 'Check with the supplier whether the reservation is still held, then re-book or issue.' : 'Collect payment if needed and issue the ticket before the time limit.',
      actionType: 'ISSUE_TICKET',
      dueAt: s.flight.ticketingDeadline,
      impactAmount: s.finance.sellingPriceReporting,
    };
  },
};

const flightMissingInfo: Rule = {
  key: 'MISSING_BOOKING_INFORMATION',
  category: 'OPERATIONAL',
  description: 'Booking is missing information needed to deliver the service',
  evaluate(s) {
    if (!isActive(s)) return null;
    const missing: string[] = [];
    if (s.booking.serviceType === 'FLIGHT') {
      if (!s.travellers.length) missing.push('passengers');
      if (!s.segments.length) missing.push('flight itinerary');
      if (isConfirmedStage('FLIGHT', s.booking.serviceStatus) && !s.flight?.pnr) missing.push('PNR');
      if (s.flight?.ticketStatus === 'ISSUED' && s.travellers.some((t) => !t.ticketNumber)) missing.push('ticket numbers');
      if (s.travellers.some((t) => !t.passportNumber) && s.segments.length) missing.push('passport numbers');
    }
    if (s.booking.serviceType === 'TOUR') {
      if (!s.travellers.length) missing.push('participants');
      if (!s.tour?.departureDate) missing.push('departure date');
    }
    if (s.booking.serviceType === 'VISA') {
      if (!s.visa?.submissionDeadline && !s.visa?.appointmentAt) missing.push('submission deadline or appointment date');
      if (!s.travellers.length) missing.push('applicant details');
    }
    if (D(s.booking.sellingPrice).lte(0)) missing.push('selling price');
    if (!missing.length) return null;
    return {
      ruleKey: this.key, category: this.category, severity: missing.includes('selling price') || missing.includes('PNR') ? 'MEDIUM' : 'LOW',
      title: 'Booking has missing information',
      reason: `Missing: ${missing.join(', ')}.`,
      recommendedAction: 'Complete the booking record.',
      actionType: 'EDIT_BOOKING',
    };
  },
};

const visaMissingDocs: Rule = {
  key: 'VISA_MISSING_DOCUMENTS',
  category: 'OPERATIONAL',
  description: 'Required visa documents have not been received',
  evaluate(s, now) {
    if (!isActive(s) || s.booking.serviceType !== 'VISA' || !s.visa) return null;
    if (['SUBMITTED', 'BIOMETRICS_DONE', 'DECISION_PENDING', 'DECIDED', 'CLOSED'].includes(s.booking.serviceStatus)) return null;
    const outstanding = s.checklist.filter((c) => c.required && !['RECEIVED', 'VERIFIED', 'WAIVED'].includes(c.status));
    if (!s.checklist.length) {
      return {
        ruleKey: this.key, category: this.category, severity: 'MEDIUM',
        title: 'Visa document checklist not set up',
        reason: 'No document checklist exists for this application, so missing documents cannot be tracked.',
        recommendedAction: 'Apply the checklist template for this destination and visa category.',
        actionType: 'OPEN_CHECKLIST',
      };
    }
    if (!outstanding.length) return null;
    const deadline = s.visa.submissionDeadline ?? s.visa.appointmentAt;
    const h = hoursUntil(deadline, now);
    const severity: IssueSeverity = h < 72 ? 'CRITICAL' : h < 7 * 24 ? 'HIGH' : 'MEDIUM';
    return {
      ruleKey: this.key, category: this.category, severity, blocking: h < 72,
      title: `${outstanding.length} required visa document${outstanding.length > 1 ? 's' : ''} missing`,
      reason: `Outstanding: ${outstanding.map((o) => o.name).join(', ')}.${deadline ? ` Deadline ${fmtDate(deadline)}.` : ''}`,
      recommendedAction: 'Request the outstanding documents from the customer and mark them received when collected.',
      actionType: 'REQUEST_DOCUMENTS',
      dueAt: deadline ? new Date(deadline.getTime() - 2 * DAY) : null,
    };
  },
};

const visaDeadline: Rule = {
  key: 'VISA_DEADLINE_APPROACHING',
  category: 'OPERATIONAL',
  description: 'Visa submission deadline approaching and application not submitted',
  evaluate(s, now) {
    if (!isActive(s) || s.booking.serviceType !== 'VISA' || !s.visa?.submissionDeadline || s.visa.submittedAt) return null;
    const h = hoursUntil(s.visa.submissionDeadline, now);
    if (h > 7 * 24) return null;
    return {
      ruleKey: this.key, category: this.category, severity: h < 0 ? 'CRITICAL' : h <= 72 ? 'HIGH' : 'MEDIUM', blocking: h < 0,
      title: h < 0 ? 'Visa submission deadline missed' : 'Visa submission deadline approaching',
      reason: `Submission deadline is ${fmtDate(s.visa.submissionDeadline)} and the application has not been submitted.`,
      recommendedAction: h < 0 ? 'Contact the customer and reschedule the submission.' : 'Complete preparation and submit the application.',
      actionType: 'ADVANCE_STAGE',
      dueAt: s.visa.submissionDeadline,
      impactAmount: s.finance.sellingPriceReporting,
    };
  },
};

const visaAppointment: Rule = {
  key: 'VISA_APPOINTMENT_SOON',
  category: 'OPERATIONAL',
  description: 'Visa appointment is soon and the customer has not been reminded',
  evaluate(s, now) {
    if (!isActive(s) || s.booking.serviceType !== 'VISA' || !s.visa?.appointmentAt || s.visa.biometricsAt) return null;
    const h = hoursUntil(s.visa.appointmentAt, now);
    if (h > 72 || h < 0) return null;
    if (sentEvent(s, 'appointment.reminder')) return null;
    return {
      ruleKey: this.key, category: this.category, severity: 'MEDIUM',
      title: 'Visa appointment within 3 days — customer not reminded',
      reason: `Appointment on ${fmtDate(s.visa.appointmentAt)}${s.visa.appointmentLocation ? ` at ${s.visa.appointmentLocation}` : ''}.`,
      recommendedAction: 'Send the customer an appointment reminder.',
      actionType: 'SEND_REMINDER',
      dueAt: new Date(s.visa.appointmentAt.getTime() - DAY),
    };
  },
};

const unassigned: Rule = {
  key: 'UNASSIGNED_BOOKING',
  category: 'OPERATIONAL',
  description: 'No accountable employee is assigned',
  evaluate(s) {
    if (!isActive(s) || s.booking.assignedToId) return null;
    return {
      ruleKey: this.key, category: this.category, severity: 'MEDIUM',
      title: 'Booking has no accountable employee',
      reason: 'Every active booking should have one employee responsible for it.',
      recommendedAction: 'Assign the booking to an employee.',
      actionType: 'ASSIGN_BOOKING',
    };
  },
};

const overdueTasks: Rule = {
  key: 'OVERDUE_TASKS',
  category: 'OPERATIONAL',
  description: 'Tasks on this booking are past their deadline',
  evaluate(s, now) {
    if (!isLive(s)) return null;
    const overdue = s.openTasks.filter((t) => t.dueAt && t.dueAt < now);
    if (!overdue.length) return null;
    return {
      ruleKey: this.key, category: this.category, severity: 'MEDIUM',
      title: `${overdue.length} overdue task${overdue.length > 1 ? 's' : ''}`,
      reason: overdue.map((t) => t.title).slice(0, 3).join('; '),
      recommendedAction: 'Complete or reschedule the overdue tasks.',
      actionType: 'OPEN_TASKS',
      dueAt: overdue[0].dueAt,
      assignedToId: overdue[0].assignedToId,
    };
  },
};

const customerNotUpdated: Rule = {
  key: 'CUSTOMER_NOT_UPDATED',
  category: 'OPERATIONAL',
  description: 'An important milestone happened but the customer was not informed',
  evaluate(s) {
    if (!isActive(s)) return null;
    const missing: string[] = [];
    if (s.flight?.ticketStatus === 'ISSUED' && !sentEvent(s, 'ticket.issued')) missing.push('ticket issued');
    else if (isConfirmedStage(s.booking.serviceType, s.booking.serviceStatus) && s.booking.serviceType !== 'VISA' && !sentEvent(s, 'booking.confirmed') && !sentEvent(s, 'ticket.issued')) missing.push('booking confirmed');
    if (s.visa?.submittedAt && !sentEvent(s, 'visa.submitted')) missing.push('visa submitted');
    if (s.visa && s.visa.decision !== 'PENDING' && !sentEvent(s, 'visa.decision')) missing.push('visa decision');
    const failed = s.communications.filter((c) => c.status === 'FAILED');
    if (failed.length && !missing.length) {
      return {
        ruleKey: this.key, subjectKey: 'failed', category: this.category, severity: 'MEDIUM',
        title: 'A customer message failed to send',
        reason: `${failed.length} message(s) failed delivery (${failed.map((f) => f.channel).join(', ')}).`,
        recommendedAction: 'Check the customer contact details and resend.',
        actionType: 'OPEN_COMMUNICATIONS',
      };
    }
    if (!missing.length) return null;
    return {
      ruleKey: this.key, category: this.category, severity: 'LOW',
      title: 'Customer has not received a required update',
      reason: `No customer notification recorded for: ${missing.join(', ')}.`,
      recommendedAction: 'Send the customer an update.',
      actionType: 'SEND_UPDATE',
    };
  },
};

const departureIncomplete: Rule = {
  key: 'DEPARTURE_INCOMPLETE_PREPARATION',
  category: 'OPERATIONAL',
  description: 'Departure is within 7 days and preparation is incomplete',
  evaluate(s, now) {
    if (!isActive(s) || s.booking.serviceType === 'VISA') return null;
    const dep = departureOf(s);
    const h = hoursUntil(dep, now);
    if (h > 7 * 24 || h < 0) return null;
    const gaps: string[] = [];
    if (D(s.finance.customerBalance).gt(0)) gaps.push(`customer balance ${fm(s.finance.currency, s.finance.customerBalance)}`);
    if (s.booking.supplierStatus === 'AWAITING_SUPPLIER') gaps.push('supplier not confirmed');
    if (s.booking.serviceType === 'TOUR' && !s.tour?.documentsShared) gaps.push('travel documents not shared');
    if (s.booking.serviceType === 'FLIGHT' && s.flight?.ticketStatus === 'ISSUED' && !s.documents.some((d) => d.category === 'TICKET' && !d.deletedAt)) gaps.push('ticket document not uploaded');
    if (!gaps.length) return null;
    return {
      ruleKey: this.key, category: this.category, severity: h <= 48 ? 'HIGH' : 'MEDIUM',
      title: 'Upcoming departure with incomplete preparation',
      reason: `Departure ${dep ? fmtDate(dep) : ''}: ${gaps.join('; ')}.`,
      recommendedAction: 'Resolve the outstanding items before departure.',
      actionType: 'OPEN_BOOKING',
      dueAt: dep ? new Date(dep.getTime() - DAY) : null,
      impactAmount: s.finance.customerBalance,
    };
  },
};

const tourSupplierUnconfirmed: Rule = {
  key: 'TOUR_SUPPLIER_UNCONFIRMED',
  category: 'OPERATIONAL',
  description: 'Tour departs within 14 days and the booking is not confirmed',
  evaluate(s, now) {
    if (!isActive(s) || s.booking.serviceType !== 'TOUR') return null;
    if (isConfirmedStage('TOUR', s.booking.serviceStatus)) return null;
    const h = hoursUntil(departureOf(s), now);
    if (h > 14 * 24 || h < 0) return null;
    return {
      ruleKey: this.key, category: this.category, severity: h <= 72 ? 'CRITICAL' : 'HIGH', blocking: h <= 72,
      title: 'Tour departs soon — participation not confirmed',
      reason: `The tour departs in ${Math.round(h / 24)} day(s) and participation has not been confirmed with the operator.`,
      recommendedAction: 'Confirm with the tour operator and update the booking.',
      actionType: 'ADVANCE_STAGE',
      dueAt: new Date(Date.now() + Math.min(h, 48) * H),
      impactAmount: s.finance.sellingPriceReporting,
    };
  },
};

// ─────────────────────────── Revenue protection rules ───────────────────────────

const completedNotInvoiced: Rule = {
  key: 'SERVICE_NOT_INVOICED',
  category: 'REVENUE',
  description: 'Service is confirmed or completed but has not been (fully) invoiced',
  evaluate(s) {
    if (!isLive(s) || s.finance.fullyInvoiced || D(s.booking.sellingPrice).lte(0)) return null;
    const completed = s.booking.lifecycleStatus === 'COMPLETED';
    const confirmed = isConfirmedStage(s.booking.serviceType, s.booking.serviceStatus);
    if (!completed && !confirmed) return null;
    return {
      ruleKey: this.key, category: this.category, severity: completed ? 'HIGH' : 'MEDIUM',
      title: completed ? 'Service completed but not invoiced' : 'Confirmed service not invoiced',
      reason: `${fm(s.finance.currency, s.finance.uninvoiced)} of the selling price has not been invoiced.`,
      recommendedAction: 'Generate an invoice for the uninvoiced amount.',
      actionType: 'CREATE_INVOICE',
      impactAmount: s.finance.uninvoiced,
    };
  },
};

const missingSupplierCost: Rule = {
  key: 'MISSING_SUPPLIER_COST',
  category: 'REVENUE',
  description: 'No supplier cost recorded, so profit is unknown',
  evaluate(s) {
    if (!isLive(s) || s.booking.noSupplierCost || s.finance.hasSupplierCost) return null;
    const confirmed = isConfirmedStage(s.booking.serviceType, s.booking.serviceStatus);
    return {
      ruleKey: this.key, category: this.category, severity: confirmed || s.booking.lifecycleStatus === 'COMPLETED' ? 'MEDIUM' : 'LOW',
      title: 'Supplier cost not recorded',
      reason: 'Without the supplier cost the agency cannot see whether this booking is profitable or what it owes the supplier.',
      recommendedAction: 'Record the supplier cost (or mark the service as having no supplier cost).',
      actionType: 'RECORD_SUPPLIER_COST',
    };
  },
};

const paymentOverdue: Rule = {
  key: 'CUSTOMER_PAYMENT_OVERDUE',
  category: 'REVENUE',
  description: 'Customer invoice past its due date',
  evaluate(s, now) {
    if (s.booking.lifecycleStatus === 'CANCELLED') return null;
    const dep = departureOf(s);
    return s.invoices
      .filter((i) => i.status !== 'VOID' && i.status !== 'DRAFT' && i.dueDate && i.dueDate < now && D(i.balance).gt(0))
      .map((i) => {
        const daysLate = Math.floor((now.getTime() - i.dueDate!.getTime()) / DAY);
        const travelSoon = hoursUntil(dep, now) < 7 * 24 && hoursUntil(dep, now) > -24;
        return {
          ruleKey: this.key, subjectKey: i.id, invoiceId: i.id, category: this.category,
          severity: (travelSoon || daysLate > 14 ? 'HIGH' : 'MEDIUM') as IssueSeverity,
          title: `Invoice ${i.number} overdue${daysLate > 0 ? ` by ${daysLate} day${daysLate > 1 ? 's' : ''}` : ''}`,
          reason: `${fm(i.currency, D(i.balance).toFixed(2))} outstanding since ${i.dueDate!.toISOString().slice(0, 10)}.${travelSoon ? ' The customer travels within 7 days.' : ''}`,
          recommendedAction: 'Send a payment reminder or record the payment if it has been received.',
          actionType: 'PAYMENT_REMINDER',
          dueAt: now,
          impactAmount: D(i.balance).mul(D(i.fxRate)).toFixed(2),
        };
      });
  },
};

const costExceedsExpected: Rule = {
  key: 'SUPPLIER_COST_EXCEEDS_EXPECTED',
  category: 'REVENUE',
  description: 'Supplier charges exceed the expected cost or the selling price',
  evaluate(s) {
    if (!isLive(s) || !s.finance.hasSupplierCost) return null;
    const cost = D(s.finance.supplierCostTotal).plus(s.finance.directExpenses);
    const selling = D(s.finance.sellingPriceReporting).minus(s.finance.credited);
    if (selling.gt(0) && cost.gt(selling)) {
      return {
        ruleKey: this.key, subjectKey: 'loss', category: this.category, severity: 'HIGH',
        title: 'Booking is making a loss',
        reason: `Costs (${fm(s.finance.currency, cost.toFixed(2))}) exceed the selling price (${fm(s.finance.currency, selling.toFixed(2))}).`,
        recommendedAction: 'Verify the supplier charges and selling price; raise an additional invoice or dispute the charge.',
        actionType: 'REVIEW_COSTS',
        impactAmount: cost.minus(selling).toFixed(2),
      };
    }
    const expected = D(s.booking.estimatedCost).mul(D(s.booking.fxRate));
    const supplier = D(s.finance.supplierCostTotal);
    if (expected.gt(0) && supplier.gt(expected.mul(1.05))) {
      return {
        ruleKey: this.key, category: this.category, severity: 'MEDIUM',
        title: 'Supplier charge exceeds expected cost',
        reason: `Recorded supplier cost ${fm(s.finance.currency, supplier.toFixed(2))} is ${supplier.minus(expected).div(expected).mul(100).toFixed(0)}% above the quoted cost of ${expected.toFixed(2)}.`,
        recommendedAction: 'Confirm the charge with the supplier and review the booking margin.',
        actionType: 'REVIEW_COSTS',
        impactAmount: supplier.minus(expected).toFixed(2),
      };
    }
    return null;
  },
};

const refundPending: Rule = {
  key: 'REFUND_PENDING',
  category: 'REVENUE',
  description: 'A refund is pending approval or payment',
  evaluate(s, now) {
    const pending = s.refunds.filter((r) => r.status === 'PENDING' || r.status === 'APPROVED');
    if (!pending.length) return null;
    const oldest = pending.map((r) => r.createdAt).sort((a, b) => a.getTime() - b.getTime())[0];
    const ageDays = (now.getTime() - oldest.getTime()) / DAY;
    return {
      ruleKey: this.key, category: this.category, severity: ageDays > 7 ? 'HIGH' : 'MEDIUM',
      title: `Refund ${pending.some((p) => p.status === 'PENDING') ? 'awaiting approval' : 'approved but not paid'}`,
      reason: `${pending.length} refund(s) totalling ${fm(s.finance.currency, s.finance.refundsPending)} are unresolved.`,
      recommendedAction: 'Approve or reject the refund, then record the refund payment.',
      actionType: 'OPEN_REFUNDS',
      dueAt: new Date(oldest.getTime() + 5 * DAY),
      impactAmount: s.finance.refundsPending,
    };
  },
};

const supplierPaymentDue: Rule = {
  key: 'SUPPLIER_PAYMENT_DUE',
  category: 'REVENUE',
  description: 'A supplier bill is due or overdue',
  evaluate(s, now) {
    return s.bills
      .filter((b) => b.costStatus === 'CONFIRMED' && !b.voidedAt && b.dueDate && D(b.amount).gt(b.amountPaid) && hoursUntil(b.dueDate, now) <= 72)
      .map((b) => {
        const overdue = b.dueDate! < now;
        return {
          ruleKey: this.key, subjectKey: b.id, category: this.category, severity: (overdue ? 'HIGH' : 'MEDIUM') as IssueSeverity,
          title: overdue ? `Supplier bill ${b.number} overdue` : `Supplier bill ${b.number} due soon`,
          reason: `${fm(b.currency, D(b.amount).minus(b.amountPaid).toFixed(2))} payable by ${b.dueDate!.toISOString().slice(0, 10)}.`,
          recommendedAction: 'Pay the supplier and record the payment.',
          actionType: 'PAY_SUPPLIER',
          dueAt: b.dueDate,
          impactAmount: D(b.amount).minus(b.amountPaid).mul(D(b.fxRate)).toFixed(2),
        };
      });
  },
};

const visaFeeUnrecorded: Rule = {
  key: 'UNRECORDED_EXPENSE',
  category: 'REVENUE',
  description: 'A visa application was submitted but no visa / embassy fee has been recorded',
  evaluate(s) {
    if (s.booking.serviceType !== 'VISA' || !s.visa?.submittedAt || s.booking.noSupplierCost) return null;
    if (s.bills.length || s.expenses.some((e) => e.status === 'POSTED')) return null;
    return {
      ruleKey: this.key, category: this.category, severity: 'MEDIUM',
      title: 'Visa fee not recorded',
      reason: 'The application has been submitted but no embassy/VFS fee or other expense has been recorded against it.',
      recommendedAction: 'Record the visa fee as a supplier cost or booking expense.',
      actionType: 'RECORD_EXPENSE',
    };
  },
};

const invoiceMismatch: Rule = {
  key: 'INVOICE_PAYMENT_MISMATCH',
  category: 'REVENUE',
  description: 'Invoice and recorded payments do not reconcile',
  evaluate(s) {
    const out: DetectedIssue[] = [];
    for (const i of s.invoices.filter((x) => x.status !== 'VOID')) {
      const allocated = i.allocations.filter((a) => !a.reversedAt).reduce((acc, a) => acc.plus(D(a.amountApplied)), D(0));
      const expectedBalance = D(i.total).minus(allocated).minus(i.amountCredited);
      if (!allocated.eq(D(i.amountPaid)) || !expectedBalance.eq(D(i.balance)) || expectedBalance.lt(0)) {
        out.push({
          ruleKey: this.key, subjectKey: i.id, invoiceId: i.id, category: this.category, severity: 'HIGH',
          title: `Invoice ${i.number} does not reconcile`,
          reason: expectedBalance.lt(0)
            ? `Payments exceed the invoice total by ${fm(i.currency, expectedBalance.abs().toFixed(2))} (overpayment).`
            : `Allocated payments (${allocated.toFixed(2)}) do not match the recorded amount paid (${D(i.amountPaid).toFixed(2)}).`,
          recommendedAction: expectedBalance.lt(0) ? 'Move the excess to a customer deposit or record a refund.' : 'Review the invoice allocations.',
          actionType: 'OPEN_INVOICE',
        });
      }
    }
    return out;
  },
};

export const BOOKING_RULES: Rule[] = [
  paidButUnconfirmed, departureTicketMissing, ticketingDeadline, flightMissingInfo, visaMissingDocs, visaDeadline,
  visaAppointment, unassigned, overdueTasks, customerNotUpdated, departureIncomplete, tourSupplierUnconfirmed,
  completedNotInvoiced, missingSupplierCost, paymentOverdue, costExceedsExpected, refundPending, supplierPaymentDue,
  visaFeeUnrecorded, invoiceMismatch,
];

export const RULE_CATALOGUE = BOOKING_RULES.map((r) => ({ key: r.key, category: r.category, description: r.description })).concat([
  { key: 'QUOTATION_ACCEPTED_NO_BOOKING', category: 'REVENUE', description: 'A quotation was accepted but no booking was created' },
  { key: 'QUOTATION_AWAITING_RESPONSE', category: 'OPERATIONAL', description: 'A sent quotation has had no response' },
  { key: 'ENQUIRY_FOLLOW_UP_DUE', category: 'OPERATIONAL', description: 'An enquiry follow-up date has passed' },
  { key: 'UNALLOCATED_PAYMENT', category: 'REVENUE', description: 'A customer payment has not been applied to an invoice' },
]);

export function evaluateBookingRules(s: BookingSnapshot, now = new Date()): DetectedIssue[] {
  const out: DetectedIssue[] = [];
  if (s.booking.lifecycleStatus === 'DRAFT') return out;
  for (const rule of BOOKING_RULES) {
    const r = rule.evaluate(s, now);
    if (!r) continue;
    out.push(...(Array.isArray(r) ? r : [r]));
  }
  // Closed bookings only keep revenue issues that still matter financially.
  if (s.booking.financialClosedAt) return out.filter((i) => i.ruleKey === 'REFUND_PENDING' || i.ruleKey === 'INVOICE_PAYMENT_MISMATCH');
  return out;
}

/**
 * Health is derived from explicit rules — never guessed:
 *  BLOCKED   any blocking issue (a critical dependency prevents progress)
 *  AT_RISK   any CRITICAL or HIGH issue
 *  ATTENTION any MEDIUM or LOW issue
 *  HEALTHY   no open issues
 */
export function deriveHealth(issues: Pick<DetectedIssue, 'severity' | 'blocking'>[]) {
  if (issues.some((i) => i.blocking)) return 'BLOCKED' as const;
  if (issues.some((i) => i.severity === 'CRITICAL' || i.severity === 'HIGH')) return 'AT_RISK' as const;
  if (issues.length) return 'ATTENTION' as const;
  return 'HEALTHY' as const;
}

export const SEVERITY_WEIGHT: Record<IssueSeverity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

/** Priority score for the worklist: severity first, then urgency, then money at stake. */
export function priorityScore(i: { severity: IssueSeverity; dueAt?: Date | null; impactAmount?: any; blocking?: boolean }, now = new Date()) {
  let score = SEVERITY_WEIGHT[i.severity] * 1000 + (i.blocking ? 500 : 0);
  if (i.dueAt) {
    const h = (i.dueAt.getTime() - now.getTime()) / H;
    score += h < 0 ? 300 : h < 24 ? 200 : h < 72 ? 100 : 0;
  }
  const amt = Number(i.impactAmount ?? 0);
  if (amt > 0) score += Math.min(150, Math.round(Math.log10(amt + 1) * 20));
  return score;
}

export { stageDef };
