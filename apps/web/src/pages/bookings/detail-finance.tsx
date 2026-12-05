/**
 * Booking finance tab — the single most important financial view of a booking.
 * Every figure comes from the server's FinancialSummary; profit is never invented.
 */
import { Check, CircleDollarSign, Plus, Receipt, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CreateInvoiceModal, ExpenseModal, PaySupplierModal, RecordPaymentModal, RefundRequestModal, SupplierCostModal } from '@/components/finance-dialogs';
import { Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, DataTable, Divider, EmptyState, Field, Input, Metric, Modal, Money, Select, StatusBadge, type Tone } from '@/components/ui';
import { post } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, METHOD_LABEL, toDateInput } from '@/lib/format';
import { useAction } from '@/lib/hooks';

const INV = ['/bookings', '/invoices', '/payments', '/refunds', '/finance', '/dashboard', '/issues', '/customers', '/supplier-bills'];

const PROFIT: Record<string, { label: string; tone: Tone }> = {
  NOT_CALCULABLE: { label: 'Not calculable', tone: 'neutral' }, ESTIMATED: { label: 'Estimated', tone: 'warn' }, EXPECTED: { label: 'Expected', tone: 'info' }, REALISED: { label: 'Realised', tone: 'ok' },
};

export function ProfitBadge({ status }: { status: string }) {
  const p = PROFIT[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Badge tone={p.tone}>{p.label}</Badge>;
}

/** Summary card exactly as specified: selling → collected → balance → costs → expected profit. */
export function FinancialSummaryCard({ f, compact }: { f: any; compact?: boolean }) {
  const ccy = f.currency;
  const calculable = f.expectedGrossProfit !== null && f.expectedGrossProfit !== undefined;
  const profitNeg = calculable && Number(f.expectedGrossProfit) < 0;
  return (
    <Card>
      <CardHeader title="Financial summary" description={f.bookingCurrency !== ccy ? `Figures in ${ccy} (reporting currency), each converted at the rate recorded on the transaction.` : undefined} actions={<ProfitBadge status={f.profitStatus} />} />
      <CardBody>
        <Metric label="Customer selling price" value={<Money value={f.sellingPriceReporting} currency={ccy} />} sub={f.bookingCurrency !== ccy ? <Money value={f.sellingPrice} currency={f.bookingCurrency} /> : undefined} />
        <Metric label="Amount collected" value={<Money value={f.collected} currency={ccy} />} tone={Number(f.collected) > 0 ? 'ok' : 'muted'} />
        <Metric label="Customer balance" value={<Money value={f.customerBalance} currency={ccy} />} tone={Number(f.customerBalance) > 0 ? 'bad' : 'muted'} sub={Number(f.overdueAmount) > 0 ? <span className="text-bad">overdue <Money value={f.overdueAmount} currency={ccy} /></span> : undefined} />
        <Divider className="my-2" />
        <Metric label="Supplier cost" value={<Money value={f.supplierCostTotal} currency={ccy} />}
          sub={<><Money value={f.supplierCostConfirmed} currency={ccy} /> confirmed · <Money value={f.supplierCostEstimated} currency={ccy} className={Number(f.supplierCostEstimated) > 0 ? 'text-warn' : ''} /> estimated</>} />
        <Metric label="Other direct expenses" value={<Money value={f.directExpenses} currency={ccy} />} />
        <Divider className="my-2" />
        <div className="py-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium text-ink">Expected gross profit</span>
            {calculable ? (
              <span className={`text-right text-lg font-semibold tabular ${profitNeg ? 'text-bad' : 'text-ink'}`}>
                <Money value={f.expectedGrossProfit} currency={ccy} />
                {f.expectedMarginPct !== null && <span className="ml-1.5 text-xs font-normal text-muted">{f.expectedMarginPct}% margin</span>}
              </span>
            ) : <span className="text-right text-base font-semibold text-warn">Not yet calculable</span>}
          </div>
          <p className={`mt-1 text-xs ${calculable ? 'text-muted' : 'text-warn'}`}>{f.profitNote}</p>
        </div>
        {!compact && (
          <>
            <Divider className="my-2" />
            <div className="grid gap-x-6 sm:grid-cols-2">
              <div>
                <Metric label="Invoiced" value={<Money value={f.invoiced} currency={ccy} />} />
                <Metric label="Not yet invoiced" value={<Money value={f.uninvoiced} currency={ccy} />} tone={Number(f.uninvoiced) > 0 ? 'warn' : 'muted'} />
                {Number(f.credited) > 0 && <Metric label="Credit notes" value={<Money value={f.credited} currency={ccy} />} />}
                {Number(f.unallocatedDeposits) > 0 && <Metric label="Unapplied customer deposits" value={<Money value={f.unallocatedDeposits} currency={ccy} />} />}
              </div>
              <div>
                <Metric label="Paid to suppliers" value={<Money value={f.supplierPaid} currency={ccy} />} />
                <Metric label="Still payable to suppliers" value={<Money value={f.supplierPayable} currency={ccy} />} tone={Number(f.supplierPayable) > 0 ? 'warn' : 'muted'} />
                <Metric label="Refunds paid / pending" value={<><Money value={f.refundsPaid} currency={ccy} /> / <Money value={f.refundsPending} currency={ccy} /></>} />
              </div>
            </div>
            <div className="mt-2 rounded-lg bg-subtle px-3 py-2">
              <Metric label={<span>Realised profit <span className="text-xs">(cash basis — money in minus money out so far)</span></span>} value={<Money value={f.realisedProfit} currency={ccy} />} />
              <p className="text-xs text-muted">This is cash movement to date, not the expected profit. It changes as customers pay and suppliers are paid.</p>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

export function FinanceTab({ b }: { b: any }) {
  const can = useCan();
  const manage = can('finance.manage');
  const approve = can('finance.approve');
  const f = b.finance;
  const r = b.financeRecords ?? { invoices: [], payments: [], bills: [], expenses: [], refunds: [] };
  const [modal, setModal] = useState<null | 'invoice' | 'payment' | 'cost' | 'expense' | 'refund'>(null);
  const [confirmBill, setConfirmBill] = useState<any>(null);
  const [payBill, setPayBill] = useState<any>(null);
  const [rejecting, setRejecting] = useState<any>(null);
  const [paying, setPaying] = useState<any>(null);
  const approveRefund = useAction((id: string) => post(`/refunds/${id}/approve`, {}), { success: 'Refund approved', invalidate: INV });
  const rejectRefund = useAction((v: { id: string; note: string }) => post(`/refunds/${v.id}/reject`, { note: v.note }), { success: 'Refund rejected', invalidate: INV, onSuccess: () => setRejecting(null) });
  const closed = !!b.financialClosedAt;
  const customer = b.customer;
  const reportingCcy = f?.currency ?? 'NGN';

  if (!f) return <EmptyState title="Financial figures are not available" description="You don't have permission to view finance for this booking." />;

  return (
    <div className="space-y-4">
      {closed && <Alert tone="info" title="This booking is financially closed">New financial records can't be added until a manager reopens it from the Closure tab.</Alert>}
      <div className="grid gap-4 xl:grid-cols-5">
        <div className="xl:col-span-3"><FinancialSummaryCard f={f} /></div>
        <div className="space-y-4 xl:col-span-2">
          {manage && !closed && (
            <Card>
              <CardHeader title="Record" />
              <CardBody className="flex flex-wrap gap-2">
                <Button icon={<Receipt className="size-4" />} onClick={() => setModal('invoice')} disabled={b.lifecycleStatus === 'CANCELLED'}>Create invoice</Button>
                <Button icon={<CircleDollarSign className="size-4" />} onClick={() => setModal('payment')}>Record payment</Button>
                <Button icon={<Plus className="size-4" />} onClick={() => setModal('cost')}>Record supplier cost</Button>
                <Button icon={<Plus className="size-4" />} onClick={() => setModal('expense')}>Record expense</Button>
                <Button icon={<Undo2 className="size-4" />} onClick={() => setModal('refund')} disabled={!r.payments.length}>Request refund</Button>
              </CardBody>
            </Card>
          )}
          {!f.hasSupplierCost && !b.noSupplierCost && (
            <Alert tone="warn" title="No supplier cost recorded">Record the supplier cost (estimated or confirmed) so profit can be calculated. If this service has no supplier cost, mark it under Edit booking.</Alert>
          )}
          {b.noSupplierCost && <Alert tone="info">This booking is marked as having no supplier cost.</Alert>}
        </div>
      </div>

      <Card>
        <CardHeader title="Invoices" description="What the customer has been billed" />
        <DataTable rows={r.invoices} rowKey={(i: any) => i.id}
          empty={<EmptyState title="No invoices yet" description={Number(f.uninvoiced) > 0 ? 'Invoice the customer for this booking, in full or as a deposit.' : undefined} action={manage && !closed && <Button size="sm" variant="primary" onClick={() => setModal('invoice')}>Create invoice</Button>} />}
          columns={[
            { key: 'n', header: 'Invoice', cell: (i: any) => <Link className="font-medium text-brand-700 hover:underline" to={`/finance/invoices/${i.id}`}>{i.number}</Link> },
            { key: 's', header: 'Status', cell: (i: any) => <StatusBadge status={i.status} /> },
            { key: 'd', header: 'Issued', hideOnMobile: true, cell: (i: any) => fmtDate(i.issuedAt ?? i.issueDate) },
            { key: 'due', header: 'Due', cell: (i: any) => <span className={i.dueDate && new Date(i.dueDate) < new Date() && Number(i.balance) > 0 ? 'font-medium text-bad' : ''}>{fmtDate(i.dueDate)}</span> },
            { key: 't', header: 'Total', align: 'right', cell: (i: any) => <Money value={i.total} currency={i.currency} /> },
            { key: 'p', header: 'Paid', align: 'right', cell: (i: any) => <Money value={i.amountPaid} currency={i.currency} muted /> },
            { key: 'b', header: 'Balance', align: 'right', cell: (i: any) => <Money value={i.balance} currency={i.currency} className={Number(i.balance) > 0 && i.status !== 'VOID' ? 'font-medium text-bad' : 'text-muted'} /> },
          ]} />
      </Card>

      <Card>
        <CardHeader title="Customer payments" description="Money received from the customer for this booking" />
        <DataTable rows={r.payments} rowKey={(p: any) => p.id}
          empty={<EmptyState title="No payments recorded" action={manage && <Button size="sm" onClick={() => setModal('payment')}>Record payment</Button>} />}
          columns={[
            { key: 'n', header: 'Receipt', cell: (p: any) => <Link className="font-medium text-brand-700 hover:underline" to={`/finance/payments/${p.id}`}>{p.number}</Link> },
            { key: 'd', header: 'Received', cell: (p: any) => fmtDate(p.receivedAt) },
            { key: 'm', header: 'Method', hideOnMobile: true, cell: (p: any) => <span>{METHOD_LABEL[p.method] ?? p.method}{p.reference ? <span className="block text-xs text-muted">{p.reference}</span> : null}</span> },
            { key: 's', header: 'Status', cell: (p: any) => <StatusBadge status={p.status} /> },
            { key: 'a', header: 'Amount', align: 'right', cell: (p: any) => <Money value={p.amount} currency={p.currency} className={p.status === 'REVERSED' ? 'text-muted line-through' : ''} /> },
          ]} />
      </Card>

      <Card>
        <CardHeader title="Supplier costs" description="Recording a cost, receiving the bill, and paying the supplier are tracked separately" actions={manage && !closed && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setModal('cost')}>Record cost</Button>} />
        <DataTable rows={r.bills} rowKey={(x: any) => x.id}
          empty={<EmptyState title="No supplier costs recorded" description="Until a supplier cost is recorded, profit cannot be calculated." />}
          columns={[
            { key: 'd', header: 'Cost', cell: (x: any) => <div><Link className="font-medium text-ink hover:text-brand-700 hover:underline" to={`/finance/suppliers/${x.supplierId}`}>{x.supplier?.name ?? 'Supplier'}</Link><div className="text-xs text-muted">{x.number} · {x.description}</div></div> },
            { key: 's', header: 'Cost status', cell: (x: any) => x.voidedAt || x.costStatus === 'VOID' ? <StatusBadge status="VOID" /> : <Badge tone={x.costStatus === 'ESTIMATED' ? 'warn' : 'ok'}>{x.costStatus === 'ESTIMATED' ? 'Estimated' : 'Confirmed'}</Badge> },
            { key: 'bill', header: 'Bill', hideOnMobile: true, cell: (x: any) => x.billReceivedAt ? <span className="text-xs">Received {fmtDate(x.billReceivedAt)}{x.supplierInvoiceNo ? <span className="block text-muted">{x.supplierInvoiceNo}</span> : null}</span> : <span className="text-xs text-faint">Not received</span> },
            { key: 'a', header: 'Amount', align: 'right', cell: (x: any) => <Money value={x.amount} currency={x.currency} /> },
            {
              key: 'p', header: 'Paid / outstanding', align: 'right', cell: (x: any) => {
                const out = Number(x.amount) - Number(x.amountPaid);
                return <div><Money value={x.amountPaid} currency={x.currency} muted /><div className={`text-xs ${out > 0.009 ? 'font-medium text-warn' : 'text-ok'}`}>{out > 0.009 ? <>{<Money value={out} currency={x.currency} />} due{x.dueDate ? ` ${fmtDate(x.dueDate)}` : ''}</> : 'Paid in full'}</div></div>;
              },
            },
            {
              key: 'act', header: '', align: 'right', cell: (x: any) => manage && !closed && !x.voidedAt && x.costStatus !== 'VOID' ? (
                <div className="flex justify-end gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => setConfirmBill(x)}>{x.costStatus === 'ESTIMATED' ? 'Confirm' : 'Adjust'}</Button>
                  {x.costStatus === 'CONFIRMED' && Number(x.amount) - Number(x.amountPaid) > 0.009 && <Button size="sm" variant="subtle" onClick={() => setPayBill(x)}>Pay</Button>}
                </div>
              ) : null,
            },
          ]} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Direct expenses" description="Other costs on this booking (embassy fees, courier…)" actions={manage && !closed && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setModal('expense')}>Add</Button>} />
          <DataTable rows={r.expenses} rowKey={(x: any) => x.id} empty={<EmptyState title="No direct expenses" />}
            columns={[
              { key: 'd', header: 'Expense', cell: (x: any) => <div><div className="text-ink">{x.description}</div><div className="text-xs text-muted">{x.category} · {fmtDate(x.expenseDate)}</div></div> },
              { key: 's', header: 'Status', cell: (x: any) => <StatusBadge status={x.status} /> },
              { key: 'a', header: 'Amount', align: 'right', cell: (x: any) => <Money value={x.amount} currency={x.currency} className={x.status === 'REVERSED' ? 'text-muted line-through' : ''} /> },
            ]} />
        </Card>
        <Card>
          <CardHeader title="Refunds" description="Refunds need approval before they are paid" />
          <DataTable rows={r.refunds} rowKey={(x: any) => x.id} empty={<EmptyState title="No refunds" />}
            columns={[
              { key: 'n', header: 'Refund', cell: (x: any) => <div><div className="font-medium text-ink">{x.number}</div><div className="max-w-56 truncate text-xs text-muted" title={x.reason}>{x.reason}</div></div> },
              { key: 's', header: 'Status', cell: (x: any) => <StatusBadge status={x.status} /> },
              { key: 'a', header: 'Amount', align: 'right', cell: (x: any) => <Money value={x.amount} currency={x.currency} /> },
              {
                key: 'act', header: '', align: 'right', cell: (x: any) => (
                  <div className="flex justify-end gap-1">
                    {x.status === 'PENDING' && approve && <>
                      <Button size="sm" variant="subtle" icon={<Check className="size-3.5" />} loading={approveRefund.isPending && approveRefund.variables === x.id} onClick={() => approveRefund.mutate(x.id)}>Approve</Button>
                      <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setRejecting(x)}>Reject</Button>
                    </>}
                    {x.status === 'APPROVED' && manage && <Button size="sm" variant="subtle" onClick={() => setPaying(x)}>Mark paid</Button>}
                  </div>
                ),
              },
            ]} />
        </Card>
      </div>

      <CreateInvoiceModal open={modal === 'invoice'} onClose={() => setModal(null)} customer={customer}
        booking={{ id: b.id, currency: b.currency, fxRate: String(b.fxRate), reference: b.reference, title: b.title, uninvoiced: f.uninvoiced }} />
      <RecordPaymentModal open={modal === 'payment'} onClose={() => setModal(null)} customer={customer} bookingId={b.id} defaultCurrency={b.currency} />
      <SupplierCostModal open={modal === 'cost'} onClose={() => setModal(null)} bookingId={b.id} defaultCurrency={b.currency} />
      <ExpenseModal open={modal === 'expense'} onClose={() => setModal(null)} bookingId={b.id} defaultCurrency={reportingCcy} />
      <RefundRequestModal open={modal === 'refund'} onClose={() => setModal(null)} customerId={b.customerId} bookingId={b.id} />
      {confirmBill && <SupplierCostModal key={confirmBill.id} open onClose={() => setConfirmBill(null)} bill={confirmBill} />}
      {payBill && <PaySupplierModal key={payBill.id} open onClose={() => setPayBill(null)} bill={payBill} />}
      <ConfirmDialog open={!!rejecting} onClose={() => setRejecting(null)} title={`Reject refund ${rejecting?.number ?? ''}`} reason reasonLabel="Why is it rejected?" tone="danger" confirmLabel="Reject refund"
        loading={rejectRefund.isPending} onConfirm={(note) => rejectRefund.mutate({ id: rejecting.id, note })} />
      {paying && <PayRefundModal refund={paying} onClose={() => setPaying(null)} />}
    </div>
  );
}

function PayRefundModal({ refund, onClose }: { refund: any; onClose: () => void }) {
  const [f, setF] = useState({ method: 'BANK_TRANSFER', reference: '', paidAt: toDateInput(new Date()) });
  const pay = useAction(() => post(`/refunds/${refund.id}/pay`, { method: f.method, reference: f.reference || null, paidAt: new Date(f.paidAt).toISOString() }), { success: 'Refund recorded as paid', invalidate: INV, onSuccess: onClose });
  return (
    <Modal open onClose={onClose} title={`Record refund ${refund.number} as paid`} description={<>Only record this once the money has actually left the agency's account: <Money value={refund.amount} currency={refund.currency} /></>}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={pay.isPending} onClick={() => pay.mutate(undefined)}>Record as paid</Button></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Method"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={Object.entries(METHOD_LABEL).filter(([k]) => k !== 'CARD_ONLINE').map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="Date paid"><Input type="date" value={f.paidAt} max={toDateInput(new Date())} onChange={(e) => setF({ ...f, paidAt: e.target.value })} /></Field>
        <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
