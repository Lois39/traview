import type {
  Booking, Expense, Invoice, PaymentAllocation, Payment, Refund, SupplierBill, SupplierPayment, CreditNote,
} from '@prisma/client';
import { D, Decimal, money, r2, sum, toReporting } from '../../common/money';

export type InvoiceWithAlloc = Invoice & {
  allocations: (PaymentAllocation & { payment: Pick<Payment, 'fxRate' | 'status' | 'currency'> })[];
  creditNotes: CreditNote[];
};
export type BillWithPayments = SupplierBill & { payments: SupplierPayment[] };

export interface FinanceInputs {
  booking: Pick<Booking, 'sellingPrice' | 'currency' | 'fxRate' | 'noSupplierCost' | 'lifecycleStatus' | 'estimatedCost'>;
  invoices: InvoiceWithAlloc[];
  bills: BillWithPayments[];
  expenses: Expense[];
  refunds: Refund[];
  unallocatedDeposits: Pick<Payment, 'amount' | 'fxRate' | 'status'>[] & { allocated?: Decimal }[];
}

export type ProfitStatus = 'NOT_CALCULABLE' | 'ESTIMATED' | 'EXPECTED' | 'REALISED';

export interface FinancialSummary {
  currency: string; // reporting currency figures
  bookingCurrency: string;
  sellingPrice: string; // booking currency
  sellingPriceReporting: string;
  invoiced: string;
  credited: string;
  uninvoiced: string;
  collected: string;
  cashReceived: string;
  customerBalance: string;
  invoiceOutstanding: string;
  overdueAmount: string;
  unallocatedDeposits: string;
  supplierCostConfirmed: string;
  supplierCostEstimated: string;
  supplierCostTotal: string;
  supplierPaid: string;
  supplierPayable: string;
  directExpenses: string;
  refundsPaid: string;
  refundsPending: string;
  expectedGrossProfit: string | null;
  expectedMarginPct: string | null;
  realisedProfit: string;
  profitStatus: ProfitStatus;
  profitNote: string;
  hasSupplierCost: boolean;
  fullyInvoiced: boolean;
  fullyCollected: boolean;
  suppliersFullyPaid: boolean;
}

const liveInvoices = (invs: InvoiceWithAlloc[]) => invs.filter((i) => i.status !== 'VOID' && i.status !== 'DRAFT');

/**
 * Booking financial summary — all aggregate figures in the agency reporting currency,
 * each transaction converted with the exchange rate recorded on that transaction
 * (never today's rate). Expected profit is null when it cannot honestly be calculated.
 */
export function computeFinancialSummary(inp: FinanceInputs, reportingCurrency: string, now = new Date()): FinancialSummary {
  const b = inp.booking;
  const sellingR = toReporting(b.sellingPrice, b.fxRate);
  const invs = liveInvoices(inp.invoices);

  const invoicedR = sum(invs, (i) => toReporting(i.total, i.fxRate));
  const creditedR = sum(invs, (i) => toReporting(i.amountCredited, i.fxRate));
  const collectedR = sum(invs, (i) => toReporting(i.amountPaid, i.fxRate));
  const outstandingR = sum(invs, (i) => toReporting(i.balance, i.fxRate));
  const overdueR = sum(
    invs.filter((i) => i.dueDate && i.dueDate < now && D(i.balance).gt(0)),
    (i) => toReporting(i.balance, i.fxRate),
  );
  // Actual cash applied to this booking's invoices, at each payment's own rate.
  const cashR = sum(invs, (i) =>
    sum(i.allocations.filter((a) => !a.reversedAt && a.payment.status === 'POSTED'), (a) => toReporting(a.amountFromPayment, a.payment.fxRate)),
  );
  const depositsR = sum(inp.unallocatedDeposits as any[], (p: any) => toReporting(D(p.amount).minus(D(p.allocated)), p.fxRate));

  const bills = inp.bills.filter((x) => x.costStatus !== 'VOID' && !x.voidedAt);
  const confirmedR = sum(bills.filter((x) => x.costStatus === 'CONFIRMED'), (x) => x.reportingAmount);
  const estimatedR = sum(bills.filter((x) => x.costStatus === 'ESTIMATED'), (x) => x.reportingAmount);
  const supplierPaidR = sum(bills, (x) => sum(x.payments.filter((p) => p.status === 'POSTED'), (p) => p.reportingAmount));
  const payableR = sum(bills.filter((x) => x.costStatus === 'CONFIRMED'), (x) => toReporting(D(x.amount).minus(x.amountPaid), x.fxRate));

  const expensesR = sum(inp.expenses.filter((e) => e.status === 'POSTED'), (e) => e.reportingAmount);
  const refundsPaidR = sum(inp.refunds.filter((r) => r.status === 'PAID'), (r) => toReporting(r.amount, r.fxRate));
  const refundsPendingR = sum(inp.refunds.filter((r) => r.status === 'PENDING' || r.status === 'APPROVED'), (r) => toReporting(r.amount, r.fxRate));

  const netSellingR = sellingR.minus(creditedR);
  const costR = confirmedR.plus(estimatedR);
  const hasSupplierCost = bills.length > 0;

  let profitStatus: ProfitStatus;
  let profitNote: string;
  let expected: Decimal | null = null;
  if (!hasSupplierCost && !b.noSupplierCost) {
    profitStatus = 'NOT_CALCULABLE';
    profitNote = 'Supplier cost has not been recorded, so profit cannot be calculated yet.';
  } else {
    expected = netSellingR.minus(costR).minus(expensesR);
    if (estimatedR.gt(0)) {
      profitStatus = 'ESTIMATED';
      profitNote = 'Some supplier costs are estimates. Profit will change once they are confirmed.';
    } else if (b.lifecycleStatus === 'COMPLETED' && outstandingR.lte(0) && payableR.lte(0)) {
      profitStatus = 'REALISED';
      profitNote = 'Service completed, customer fully paid and suppliers settled.';
    } else {
      profitStatus = 'EXPECTED';
      profitNote = 'Based on confirmed costs. Becomes realised once collected and suppliers are paid.';
    }
  }

  const customerBalance = Decimal.max(0, netSellingR.minus(collectedR));
  const uninvoiced = Decimal.max(0, sellingR.minus(invoicedR));

  return {
    currency: reportingCurrency,
    bookingCurrency: b.currency,
    sellingPrice: money(b.sellingPrice),
    sellingPriceReporting: money(sellingR),
    invoiced: money(invoicedR),
    credited: money(creditedR),
    uninvoiced: money(uninvoiced),
    collected: money(collectedR),
    cashReceived: money(cashR),
    customerBalance: money(customerBalance),
    invoiceOutstanding: money(outstandingR),
    overdueAmount: money(overdueR),
    unallocatedDeposits: money(depositsR),
    supplierCostConfirmed: money(confirmedR),
    supplierCostEstimated: money(estimatedR),
    supplierCostTotal: money(costR),
    supplierPaid: money(supplierPaidR),
    supplierPayable: money(payableR),
    directExpenses: money(expensesR),
    refundsPaid: money(refundsPaidR),
    refundsPending: money(refundsPendingR),
    expectedGrossProfit: expected ? money(expected) : null,
    expectedMarginPct: expected && netSellingR.gt(0) ? r2(expected.div(netSellingR).mul(100)).toFixed(1) : null,
    realisedProfit: money(cashR.minus(refundsPaidR).minus(supplierPaidR).minus(expensesR)),
    profitStatus,
    profitNote,
    hasSupplierCost,
    fullyInvoiced: sellingR.gt(0) && uninvoiced.lte(0.009),
    fullyCollected: sellingR.gt(0) && customerBalance.lte(0.009),
    suppliersFullyPaid: hasSupplierCost ? payableR.lte(0.009) && estimatedR.lte(0) : b.noSupplierCost,
  };
}
