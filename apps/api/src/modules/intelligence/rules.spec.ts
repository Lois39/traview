import { computeFinancialSummary } from '../finance/summary';
import { BookingSnapshot, deriveHealth, evaluateBookingRules, priorityScore } from './rules';

const NOW = new Date('2026-06-01T10:00:00Z');
const H = 3600_000;

function booking(over: Partial<any> = {}): any {
  return {
    id: 'b1', agencyId: 'a1', reference: 'BK-1', customerId: 'c1', serviceType: 'FLIGHT', title: 'Flight', assignedToId: 'u1', currency: 'NGN', fxRate: '1',
    sellingPrice: '1200000', estimatedCost: '1040000', noSupplierCost: false, startDate: null, lifecycleStatus: 'ACTIVE', serviceStatus: 'PENDING_RESERVATION',
    supplierStatus: 'AWAITING_SUPPLIER', financialClosedAt: null, ...over,
  };
}
function invoice(over: Partial<any> = {}): any {
  return { id: 'i1', number: 'INV-1', status: 'ISSUED', currency: 'NGN', fxRate: '1', total: '1200000', amountPaid: '0', amountCredited: '0', balance: '1200000', dueDate: new Date(NOW.getTime() + 5 * 24 * H), allocations: [], creditNotes: [], ...over };
}
function alloc(amount: string): any {
  return { id: 'al', amountApplied: amount, amountFromPayment: amount, reversedAt: null, createdAt: new Date(NOW.getTime() - H), payment: { fxRate: '1', status: 'POSTED', currency: 'NGN' } };
}
function bill(amount: string, over: Partial<any> = {}): any {
  return { id: 'sb1', number: 'BILL-1', costStatus: 'CONFIRMED', voidedAt: null, currency: 'NGN', amount, fxRate: '1', reportingAmount: amount, amountPaid: '0', dueDate: null, payments: [], ...over };
}

function snap(over: Partial<BookingSnapshot> & { booking?: any } = {}): BookingSnapshot {
  const b = over.booking ?? booking();
  const invoices = over.invoices ?? [];
  const bills = over.bills ?? [];
  const expenses = (over.expenses as any) ?? [];
  const refunds = (over.refunds as any) ?? [];
  return {
    booking: b, flight: { confirmationStatus: 'PENDING', ticketStatus: 'NOT_ISSUED', pnr: null, ticketingDeadline: null } as any, segments: [], visa: null, checklist: [], tour: null,
    travellers: [{ firstName: 'A', lastName: 'B', passportNumber: 'X1', ticketNumber: null } as any], openTasks: [], communications: [], documents: [],
    ...over, invoices, bills, expenses, refunds,
    finance: computeFinancialSummary({ booking: b, invoices, bills, expenses, refunds, unallocatedDeposits: [] as any }, 'NGN', NOW),
  } as BookingSnapshot;
}

describe('financial summary', () => {
  it('computes the spec example: selling 1.2m, collected 800k, supplier 1.05m, expenses 20k → profit 130k', () => {
    const s = snap({
      invoices: [invoice({ amountPaid: '800000', balance: '400000', allocations: [alloc('800000')] })],
      bills: [bill('1050000')],
      expenses: [{ status: 'POSTED', reportingAmount: '20000' }] as any,
    });
    expect(s.finance.collected).toBe('800000.00');
    expect(s.finance.customerBalance).toBe('400000.00');
    expect(s.finance.supplierCostTotal).toBe('1050000.00');
    expect(s.finance.expectedGrossProfit).toBe('130000.00');
    expect(s.finance.profitStatus).toBe('EXPECTED');
  });

  it('refuses to show a profit when the supplier cost is missing', () => {
    const s = snap({ invoices: [invoice()] });
    expect(s.finance.expectedGrossProfit).toBeNull();
    expect(s.finance.profitStatus).toBe('NOT_CALCULABLE');
  });

  it('marks profit as estimated while any cost is an estimate', () => {
    const s = snap({ bills: [bill('1000000', { costStatus: 'ESTIMATED' })] });
    expect(s.finance.profitStatus).toBe('ESTIMATED');
  });

  it('converts foreign-currency records with their own recorded rate', () => {
    const b = booking({ currency: 'USD', fxRate: '1500', sellingPrice: '1000' });
    const s = snap({ booking: b, bills: [bill('800', { currency: 'USD', fxRate: '1450', reportingAmount: '1160000' })] });
    expect(s.finance.sellingPriceReporting).toBe('1500000.00');
    expect(s.finance.expectedGrossProfit).toBe('340000.00');
  });

  it('distinguishes revenue (invoiced) from cash collected', () => {
    const s = snap({ invoices: [invoice()] });
    expect(s.finance.invoiced).toBe('1200000.00');
    expect(s.finance.collected).toBe('0.00');
    expect(s.finance.fullyCollected).toBe(false);
  });
});

describe('booking rules', () => {
  const keys = (s: BookingSnapshot) => evaluateBookingRules(s, NOW).map((i) => i.ruleKey);

  it('flags CRITICAL when the customer paid but the flight is unconfirmed', () => {
    const s = snap({ invoices: [invoice({ amountPaid: '800000', balance: '400000', allocations: [alloc('800000')] })], bills: [bill('1050000')] });
    const issue = evaluateBookingRules(s, NOW).find((i) => i.ruleKey === 'PAID_NOT_CONFIRMED');
    expect(issue?.severity).toBe('CRITICAL');
  });

  it('clears the issue once the reservation is confirmed', () => {
    const s = snap({ booking: booking({ serviceStatus: 'CONFIRMED' }), invoices: [invoice({ amountPaid: '800000', balance: '400000', allocations: [alloc('800000')] })], bills: [bill('1050000')] });
    s.flight = { ...s.flight!, confirmationStatus: 'CONFIRMED', pnr: 'ABC123' } as any;
    expect(keys(s)).not.toContain('PAID_NOT_CONFIRMED');
  });

  it('blocks a booking whose customer travels within 24h without a ticket', () => {
    const s = snap({ segments: [{ departureAt: new Date(NOW.getTime() + 10 * H) } as any] });
    const issue = evaluateBookingRules(s, NOW).find((i) => i.ruleKey === 'DEPARTURE_TICKET_MISSING');
    expect(issue?.blocking).toBe(true);
    expect(deriveHealth(evaluateBookingRules(s, NOW))).toBe('BLOCKED');
  });

  it('detects missing supplier cost and overdue payment as revenue issues', () => {
    const s = snap({ invoices: [invoice({ dueDate: new Date(NOW.getTime() - 3 * 24 * H) })] });
    expect(keys(s)).toEqual(expect.arrayContaining(['MISSING_SUPPLIER_COST', 'CUSTOMER_PAYMENT_OVERDUE']));
  });

  it('flags a completed service that was never invoiced', () => {
    const s = snap({ booking: booking({ lifecycleStatus: 'COMPLETED', serviceStatus: 'TRAVELLED' }), bills: [bill('1000000')] });
    expect(evaluateBookingRules(s, NOW).find((i) => i.ruleKey === 'SERVICE_NOT_INVOICED')?.severity).toBe('HIGH');
  });

  it('flags a loss-making booking', () => {
    const s = snap({ bills: [bill('1300000')] });
    expect(evaluateBookingRules(s, NOW).find((i) => i.ruleKey === 'SUPPLIER_COST_EXCEEDS_EXPECTED')?.title).toMatch(/loss/);
  });

  it('flags visa documents missing with deadline-based severity', () => {
    const s = snap({
      booking: booking({ serviceType: 'VISA', serviceStatus: 'DOCUMENT_COLLECTION' }),
      visa: { submissionDeadline: new Date(NOW.getTime() + 48 * H), submittedAt: null, decision: 'PENDING' } as any,
      checklist: [{ name: 'Passport', required: true, status: 'RECEIVED' }, { name: 'Bank statement', required: true, status: 'PENDING' }] as any,
    });
    const issue = evaluateBookingRules(s, NOW).find((i) => i.ruleKey === 'VISA_MISSING_DOCUMENTS');
    expect(issue?.severity).toBe('CRITICAL');
    expect(issue?.reason).toContain('Bank statement');
  });

  it('a healthy, fully settled booking has no issues', () => {
    const s = snap({
      booking: booking({ serviceStatus: 'TICKETED', supplierStatus: 'PAID', startDate: new Date(NOW.getTime() + 30 * 24 * H) }),
      invoices: [invoice({ amountPaid: '1200000', balance: '0', status: 'PAID', allocations: [alloc('1200000')] })],
      bills: [bill('1050000', { amountPaid: '1050000' })],
      communications: [{ event: 'ticket.issued', status: 'SENT' } as any],
    });
    s.flight = { confirmationStatus: 'CONFIRMED', ticketStatus: 'ISSUED', pnr: 'X', ticketingDeadline: null } as any;
    s.travellers = [{ firstName: 'A', lastName: 'B', passportNumber: 'P', ticketNumber: '123' } as any];
    s.segments = [{ departureAt: new Date(NOW.getTime() + 30 * 24 * H) } as any];
    expect(evaluateBookingRules(s, NOW)).toEqual([]);
    expect(deriveHealth([])).toBe('HEALTHY');
  });

  it('ranks critical, overdue, high-value issues first', () => {
    const a = priorityScore({ severity: 'CRITICAL', dueAt: new Date(NOW.getTime() - H), impactAmount: '800000' }, NOW);
    const b = priorityScore({ severity: 'MEDIUM', dueAt: null, impactAmount: '5000000' }, NOW);
    expect(a).toBeGreaterThan(b);
  });
});
