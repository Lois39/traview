import { Ban, CheckCircle2, Pencil, Truck, Undo2, Wallet } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { PaySupplierModal, SupplierCostModal } from '@/components/finance-dialogs';
import { post } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, METHOD_LABEL, money } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import {
  Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, DataTable, DetailList, EmptyState, ErrorState, IconButton, Loading, PageHeader, StatCard, cx, type Column,
} from '@/components/ui';
import { Amount, BookingLink, CorrectionNote, FINANCE_INVALIDATE, SupplierFormModal, supplierTypeLabel, useReportingCurrency } from './shared';

export default function SupplierDetailPage() {
  const { id } = useParams();
  const can = useCan();
  const rep = useReportingCurrency();
  const q = useApi<any>(`/suppliers/${id}`);
  const [editing, setEditing] = useState(false);
  const [costBill, setCostBill] = useState<any | null>(null);
  const [payBill, setPayBill] = useState<any | null>(null);
  const [voidBill, setVoidBill] = useState<any | null>(null);
  const [reversePay, setReversePay] = useState<any | null>(null);

  const voidAction = useAction((reason: string) => post(`/supplier-bills/${voidBill.id}/void`, { reason }), { success: 'Supplier cost voided — it stays on record', invalidate: FINANCE_INVALIDATE, onSuccess: () => setVoidBill(null) });
  const reverseAction = useAction((reason: string) => post(`/supplier-bills/payments/${reversePay.id}/reverse`, { reason }), { success: 'Supplier payment reversed — the original stays on record', invalidate: FINANCE_INVALIDATE, onSuccess: () => setReversePay(null) });

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data;
  const bills: any[] = s.bills ?? [];
  const payments: any[] = s.payments ?? [];
  const billNo = new Map(bills.map((b) => [b.id, b.number]));

  // Display-only totals in the reporting currency.
  const confirmed = bills.filter((b) => b.costStatus === 'CONFIRMED');
  const billed = confirmed.reduce((t, b) => t + Number(b.reportingAmount), 0);
  const paid = payments.filter((p) => p.status === 'POSTED').reduce((t, p) => t + Number(p.reportingAmount), 0);
  const payable = confirmed.reduce((t, b) => t + (Number(b.amount) - Number(b.amountPaid)) * Number(b.fxRate), 0);
  const estimated = bills.filter((b) => b.costStatus === 'ESTIMATED').reduce((t, b) => t + Number(b.reportingAmount), 0);

  const billCols: Column<any>[] = [
    {
      key: 'desc', header: 'Cost', cell: (b) => (
        <div className={cx(b.costStatus === 'VOID' && 'text-muted')}>
          <div className={cx('font-medium', b.costStatus === 'VOID' ? 'line-through' : 'text-ink')}>{b.description}</div>
          <div className="text-xs text-muted">{b.number}{b.supplierInvoiceNo ? ` · supplier inv. ${b.supplierInvoiceNo}` : ''}</div>
          {b.costStatus === 'VOID' && <CorrectionNote label="Void" reason={b.voidReason} at={b.voidedAt} />}
        </div>
      ),
    },
    { key: 'booking', header: 'Booking', hideOnMobile: true, cell: (b) => <BookingLink booking={b.booking} /> },
    {
      key: 'status', header: 'Cost status', cell: (b) => b.costStatus === 'ESTIMATED' ? <Badge tone="warn">Estimated</Badge> : b.costStatus === 'CONFIRMED' ? <Badge tone="ok">Confirmed</Badge> : <Badge>Void</Badge>,
    },
    { key: 'bill', header: 'Supplier bill', hideOnMobile: true, cell: (b) => b.costStatus === 'VOID' ? <span className="text-faint">—</span> : b.billReceivedAt ? <span title={`Received ${fmtDate(b.billReceivedAt)}`}><Badge tone="ok">Received</Badge></span> : <Badge tone="warn">Not received</Badge> },
    {
      key: 'due', header: 'Due', cell: (b) => {
        const outstanding = Number(b.amount) - Number(b.amountPaid);
        const late = b.costStatus === 'CONFIRMED' && outstanding > 0 && b.dueDate && new Date(b.dueDate) < new Date();
        return <span className={late ? 'font-medium text-bad' : 'text-body'}>{fmtDate(b.dueDate)}{late ? ' · overdue' : ''}</span>;
      },
    },
    { key: 'amount', header: 'Amount', align: 'right', cell: (b) => <Amount value={b.amount} currency={b.currency} reportingAmount={b.reportingAmount} strike={b.costStatus === 'VOID'} /> },
    { key: 'paid', header: 'Paid', align: 'right', hideOnMobile: true, cell: (b) => <span className="tabular text-body">{money(b.amountPaid, b.currency)}</span> },
    {
      key: 'outstanding', header: 'Outstanding', align: 'right', cell: (b) => {
        if (b.costStatus === 'VOID') return <span className="text-faint">—</span>;
        const o = Number(b.amount) - Number(b.amountPaid);
        return <span className={cx('tabular', b.costStatus === 'ESTIMATED' ? 'text-muted' : o > 0 ? 'font-medium text-warn' : 'text-ok')} title={b.costStatus === 'ESTIMATED' ? 'Estimated costs are not yet owed' : undefined}>{money(o, b.currency)}</span>;
      },
    },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (b) => {
        if (b.costStatus === 'VOID') return null;
        const o = Number(b.amount) - Number(b.amountPaid);
        return (
          <div className="flex justify-end gap-1">
            {can('finance.manage') && (b.costStatus === 'ESTIMATED'
              ? <Button size="sm" icon={<CheckCircle2 className="size-3.5" />} onClick={() => setCostBill(b)}>Confirm</Button>
              : <IconButton label={`Adjust ${b.number}`} onClick={() => setCostBill(b)}><Pencil className="size-4" /></IconButton>)}
            {can('finance.manage') && b.costStatus === 'CONFIRMED' && o > 0 && <Button size="sm" variant="primary" icon={<Wallet className="size-3.5" />} onClick={() => setPayBill({ ...b, supplier: { id: s.id, name: s.name } })}>Pay</Button>}
            {can('finance.approve') && Number(b.amountPaid) === 0 && <IconButton label={`Void ${b.number}`} onClick={() => setVoidBill(b)}><Ban className="size-4" /></IconButton>}
          </div>
        );
      },
    },
  ];

  const payCols: Column<any>[] = [
    { key: 'number', header: 'Payment', cell: (p) => <div><div className={cx('font-medium', p.status === 'REVERSED' ? 'text-muted line-through' : 'text-ink')}>{p.number}</div>{p.status === 'REVERSED' && <CorrectionNote label="Reversed" reason={p.reversalReason} at={p.reversedAt} />}</div> },
    { key: 'date', header: 'Paid', cell: (p) => fmtDate(p.paidAt) },
    { key: 'bill', header: 'For cost', cell: (p) => billNo.get(p.supplierBillId) ?? '—' },
    { key: 'method', header: 'Method', hideOnMobile: true, cell: (p) => <div className="text-sm">{METHOD_LABEL[p.method] ?? p.method}{p.reference && <div className="text-xs text-muted">{p.reference}</div>}</div> },
    { key: 'amount', header: 'Amount', align: 'right', cell: (p) => <Amount value={p.amount} currency={p.currency} reportingAmount={p.reportingAmount} strike={p.status === 'REVERSED'} className="font-medium" /> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (p) => p.status === 'POSTED' && can('finance.approve') && <IconButton label={`Reverse ${p.number}`} onClick={() => setReversePay(p)}><Undo2 className="size-4" /></IconButton> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader back={{ to: '/finance/suppliers', label: 'Suppliers' }}
        title={<span className="flex flex-wrap items-center gap-2">{s.name}{!s.isActive && <Badge>Inactive</Badge>}</span>}
        description={supplierTypeLabel(s.type)}
        actions={can('suppliers.manage') && <Button icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Edit supplier</Button>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Confirmed costs" value={money(billed, rep, { compact: true })} hint="Recorded and confirmed" />
        <StatCard label="Paid to supplier" tone="ok" value={money(paid, rep, { compact: true })} hint="Excludes reversed payments" />
        <StatCard label="Still to pay" tone={payable > 0 ? 'warn' : 'default'} value={money(payable, rep, { compact: true })} hint="Confirmed, unpaid" />
        <StatCard label="Estimated (not yet owed)" value={money(estimated, rep, { compact: true })} hint="Awaiting confirmation" />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Profile" />
          <CardBody>
            <DetailList cols={1} items={[
              { label: 'Contact person', value: s.contactName || '—' },
              { label: 'Email', value: s.email ? <a className="text-brand-700 hover:underline" href={`mailto:${s.email}`}>{s.email}</a> : '—' },
              { label: 'Phone', value: s.phone ? <a className="text-brand-700 hover:underline" href={`tel:${s.phone}`}>{s.phone}</a> : '—' },
              { label: 'Address', value: s.address || '—' },
              { label: 'Usual currency', value: s.currency || '—' },
              { label: 'Payment terms', value: s.paymentTermsDays != null ? `${s.paymentTermsDays} day${s.paymentTermsDays === 1 ? '' : 's'}` : '—' },
              { label: 'Bank details', value: s.bankDetails ? <span className="whitespace-pre-line">{s.bankDetails}</span> : '—' },
              { label: 'Notes', value: s.notes, hidden: !s.notes },
            ]} />
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Costs & bills" description="A cost can be estimated, then confirmed; the supplier's own bill may arrive separately; payment is recorded on its own. Voided costs stay listed." />
          <DataTable columns={billCols} rows={bills} rowKey={(b) => b.id}
            empty={<EmptyState icon={<Truck className="size-5" />} title="No costs recorded for this supplier" description="Record supplier costs from a booking's finance tab so profit can be calculated." />} />
        </Card>
      </div>

      <Card>
        <CardHeader title="Payments to this supplier" description="Reversed payments stay on record, struck through." />
        <DataTable columns={payCols} rows={payments} rowKey={(p) => p.id} empty={<EmptyState title="No payments made yet" />} />
      </Card>

      {editing && <SupplierFormModal open onClose={() => setEditing(false)} supplier={s} />}
      {costBill && <SupplierCostModal key={costBill.id} open onClose={() => setCostBill(null)} bill={costBill} />}
      {payBill && <PaySupplierModal open onClose={() => setPayBill(null)} bill={payBill} />}
      <ConfirmDialog open={!!voidBill} onClose={() => setVoidBill(null)} onConfirm={(r) => voidAction.mutate(r)} loading={voidAction.isPending} tone="danger" reason
        title={`Void ${voidBill?.number ?? ''}?`} confirmLabel="Void cost" reasonLabel="Why is this cost being voided?"
        description={voidBill && <>{voidBill.description} ({money(voidBill.amount, voidBill.currency)}) will no longer count as a cost or as money owed. It stays on record, marked void.</>} />
      <ConfirmDialog open={!!reversePay} onClose={() => setReversePay(null)} onConfirm={(r) => reverseAction.mutate(r)} loading={reverseAction.isPending} tone="danger" reason
        title={`Reverse ${reversePay?.number ?? ''}?`} confirmLabel="Reverse payment" reasonLabel="Why is this payment being reversed?"
        description={reversePay && <>Use this if {money(reversePay.amount, reversePay.currency)} was never actually paid or was recorded in error. The amount becomes owed to the supplier again; the original record is kept.</>} />
    </div>
  );
}
