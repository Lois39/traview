import { Ban, FileDown, FileMinus2, HandCoins, Link2, MoreHorizontal, Pencil, Send, Stamp, Unlink } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { RecordPaymentModal } from '@/components/finance-dialogs';
import { del, post } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, METHOD_LABEL, money, personName } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, DetailList, Divider, EmptyState, ErrorState, IconButton, Loading, Menu, MenuItem, Metric, PageHeader, cx,
} from '@/components/ui';
import { CreditNoteModal, EditDraftInvoiceModal, PaymentLinkModal } from './InvoiceDialogs';
import { Amount, BookingLink, CorrectionNote, CustomerLink, FINANCE_INVALIDATE, generateAndOpen, InvoiceStatus, isOverdue, useReportingCurrency } from './shared';

type Dialog = 'edit' | 'issue' | 'pay' | 'credit' | 'void' | 'link' | null;

export default function InvoiceDetailPage() {
  const { id } = useParams();
  const can = useCan();
  const rep = useReportingCurrency();
  const q = useApi<any>(`/invoices/${id}`);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [unalloc, setUnalloc] = useState<any | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const close = () => setDialog(null);

  const issue = useAction(() => post(`/invoices/${id}/issue`), { success: 'Invoice issued — it now counts as revenue', invalidate: FINANCE_INVALIDATE, onSuccess: close });
  const voidInv = useAction((reason: string) => post(`/invoices/${id}/void`, { reason }), { success: 'Invoice voided — it stays on record', invalidate: FINANCE_INVALIDATE, onSuccess: close });
  const removeAlloc = useAction((allocId: string) => del(`/payments/allocations/${allocId}`), { success: 'Payment removed from this invoice — the money is now unallocated on the payment', invalidate: FINANCE_INVALIDATE, onSuccess: () => setUnalloc(null) });
  const send = useAction(() => post<any[]>(`/communications/trigger/invoice.issued`, { invoiceId: id, customerId: q.data?.customerId, bookingId: q.data?.bookingId ?? undefined }), {
    invalidate: ['/communications'],
    onSuccess: (r) => {
      const list = Array.isArray(r) ? r : [];
      if (!list.length) toast.warning('No message was created — check the customer has an email or phone number and the invoice template is enabled.');
      else toast.success(`Invoice notification ${list.map((c) => `${(c.channel ?? '').toLowerCase()} ${String(c.status ?? '').toLowerCase()}`.trim()).join(', ')}`);
    },
  });

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const inv = q.data;
  const isVoid = inv.status === 'VOID';
  const isDraft = inv.status === 'DRAFT';
  const open = ['ISSUED', 'PARTIALLY_PAID'].includes(inv.status) && Number(inv.balance) > 0;
  const overdue = isOverdue(inv);
  const foreign = inv.currency !== rep;
  const activeAllocs = inv.allocations.filter((a: any) => !a.reversedAt);
  const canCredit = can('finance.approve') && !isDraft && !isVoid && Number(inv.total) - Number(inv.amountCredited) > 0;
  const canVoid = can('finance.approve') && !isVoid;

  const pdf = async () => { setPdfBusy(true); await generateAndOpen('invoice', inv.id); setPdfBusy(false); };

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ to: '/finance/invoices', label: 'Invoices' }}
        title={<span className="flex flex-wrap items-center gap-2"><span className={cx(isVoid && 'text-muted line-through')}>{inv.number}</span><InvoiceStatus status={inv.status} />{overdue && <Badge tone="bad">Overdue</Badge>}</span>}
        description={<span className="flex flex-wrap items-center gap-x-2 gap-y-1"><CustomerLink customer={inv.customer} />{inv.booking && <><span className="text-faint">·</span><BookingLink booking={inv.booking} showTitle /></>}</span>}
        actions={<>
          {isDraft && can('finance.manage') && <>
            <Button icon={<Pencil className="size-4" />} onClick={() => setDialog('edit')}>Edit draft</Button>
            <Button variant="primary" icon={<Stamp className="size-4" />} onClick={() => setDialog('issue')}>Issue invoice</Button>
          </>}
          {open && can('finance.manage') && <Button variant="primary" icon={<HandCoins className="size-4" />} onClick={() => setDialog('pay')}>Record payment</Button>}
          {!isDraft && can('documents.view') && <Button icon={<FileDown className="size-4" />} loading={pdfBusy} onClick={pdf}>Download PDF</Button>}
          {(open && can('finance.manage') || !isDraft && !isVoid && can('communications.send') || canCredit || canVoid) && (
            <Menu trigger={<IconButton label="More actions" className="border border-line-strong bg-surface"><MoreHorizontal className="size-4" /></IconButton>}>
              {open && can('finance.manage') && <MenuItem icon={<Link2 className="size-4" />} onClick={() => setDialog('link')}>Create online payment link</MenuItem>}
              {!isDraft && !isVoid && can('communications.send') && <MenuItem icon={<Send className="size-4" />} disabled={send.isPending} onClick={() => send.mutate(undefined)}>Send to customer</MenuItem>}
              {canCredit && <MenuItem icon={<FileMinus2 className="size-4" />} onClick={() => setDialog('credit')}>Issue credit note</MenuItem>}
              {canVoid && <MenuItem danger icon={<Ban className="size-4" />} onClick={() => setDialog('void')}>Void invoice</MenuItem>}
            </Menu>
          )}
        </>}
      />

      {isVoid && <Alert tone="bad" title={`Voided ${fmtDateTime(inv.voidedAt)}`}>{inv.voidReason ? <>Reason: “{inv.voidReason}”. </> : null}The invoice is kept for the record but no longer counts as revenue or money owed.</Alert>}
      {isDraft && <Alert tone="info" title="Draft — not yet issued">Drafts don't count as revenue and the customer can't pay them. Issue it when the amounts are final; after that, corrections are made with credit notes.</Alert>}
      {overdue && <Alert tone="warn" title="Payment overdue">{money(inv.balance, inv.currency)} was due on {fmtDate(inv.dueDate)}.</Alert>}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="Invoice details" />
            <CardBody>
              <DetailList cols={3} items={[
                { label: 'Customer', value: <><div>{personName(inv.customer)}</div><div className="text-xs text-muted">{inv.customer.email ?? 'No email'}{inv.customer.phone ? ` · ${inv.customer.phone}` : ''}</div></> },
                { label: 'Issue date', value: isDraft ? 'Not issued' : fmtDate(inv.issueDate) },
                { label: 'Due date', value: <span className={overdue ? 'font-medium text-bad' : undefined}>{fmtDate(inv.dueDate)}</span> },
                { label: 'Currency', value: inv.currency },
                { label: 'Exchange rate', value: `1 ${inv.currency} = ${Number(inv.fxRate).toLocaleString()} ${rep}`, hidden: !foreign },
                { label: 'Booking', value: <BookingLink booking={inv.booking} showTitle /> },
              ]} />
              {(inv.notes || inv.terms) && <Divider />}
              {inv.notes && <div className="text-sm"><div className="text-xs text-muted">Notes</div><p className="mt-0.5 whitespace-pre-line text-body">{inv.notes}</p></div>}
              {inv.terms && <div className="mt-3 text-sm"><div className="text-xs text-muted">Terms</div><p className="mt-0.5 whitespace-pre-line text-body">{inv.terms}</p></div>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Items" />
            <div className="overflow-x-auto scroll-thin">
              <table className="w-full min-w-[560px] text-sm">
                <thead><tr className="border-b border-line bg-subtle/60 text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Description</th><th className="px-4 py-2.5 text-right font-medium">Qty</th><th className="px-4 py-2.5 text-right font-medium">Unit price</th><th className="px-4 py-2.5 text-right font-medium">Tax</th><th className="px-4 py-2.5 text-right font-medium">Amount</th>
                </tr></thead>
                <tbody>
                  {inv.lines.map((l: any) => (
                    <tr key={l.id} className="border-b border-line last:border-0">
                      <td className="px-4 py-3 text-ink">{l.description}</td>
                      <td className="px-4 py-3 text-right tabular">{Number(l.quantity)}</td>
                      <td className="px-4 py-3 text-right tabular">{money(l.unitPrice, inv.currency)}</td>
                      <td className="px-4 py-3 text-right tabular text-muted">{Number(l.taxRate) ? `${Number(l.taxRate)}%` : '—'}</td>
                      <td className="px-4 py-3 text-right font-medium tabular">{money(l.amount, inv.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader title="Payments applied" description="Customer money applied to this invoice. Removing one returns the money to the payment as unallocated — nothing is deleted." />
            {!inv.allocations.length ? (
              <EmptyState title="No payments applied yet" description={open ? 'Record a payment, or apply an existing customer deposit from its payment page.' : undefined}
                action={open && can('finance.manage') && <Button variant="primary" onClick={() => setDialog('pay')}>Record payment</Button>} />
            ) : (
              <ul className="divide-y divide-line">
                {inv.allocations.map((a: any) => {
                  const removed = !!a.reversedAt || a.payment.status === 'REVERSED';
                  return (
                    <li key={a.id} className={cx('flex flex-wrap items-center justify-between gap-3 px-5 py-3', removed && 'bg-subtle/40')}>
                      <div className="min-w-0">
                        <Link to={`/finance/payments/${a.payment.id}`} className={cx('text-sm font-medium hover:underline', removed ? 'text-muted line-through' : 'text-brand-700')}>{a.payment.number}</Link>
                        <div className="text-xs text-muted">{METHOD_LABEL[a.payment.method] ?? a.payment.method} · received {fmtDate(a.payment.receivedAt)}{a.payment.reference ? ` · ${a.payment.reference}` : ''}</div>
                        {a.payment.currency !== inv.currency && <div className="text-xs text-muted">Paid in {a.payment.currency}: {money(a.amountFromPayment, a.payment.currency)} at {Number(a.rate).toLocaleString()}</div>}
                        {removed && <CorrectionNote label={a.payment.status === 'REVERSED' ? 'Payment reversed' : 'Removed from invoice'} at={a.reversedAt} />}
                      </div>
                      <div className="flex items-center gap-2">
                        <Amount value={a.amountApplied} currency={inv.currency} strike={removed} className="text-sm font-medium" />
                        {!removed && can('finance.manage') && <IconButton label={`Remove ${a.payment.number} from this invoice`} onClick={() => setUnalloc(a)}><Unlink className="size-4" /></IconButton>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {inv.creditNotes.length > 0 && (
            <Card>
              <CardHeader title="Credit notes" description="Reductions to what the customer owes. The original invoice amount is unchanged." />
              <ul className="divide-y divide-line">
                {inv.creditNotes.map((c: any) => (
                  <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
                    <div className="min-w-0"><div className="text-sm font-medium text-ink">{c.number}</div><div className="text-xs text-muted">{fmtDateTime(c.createdAt)} · “{c.reason}”</div></div>
                    <Amount value={-Number(c.amount)} currency={c.currency} className="text-sm font-medium text-bad" />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Summary" />
            <CardBody>
              <Metric label="Subtotal" value={money(inv.subtotal, inv.currency)} />
              {Number(inv.taxTotal) > 0 && <Metric label="Tax" value={money(inv.taxTotal, inv.currency)} />}
              {Number(inv.discount) > 0 && <Metric label="Discount" value={money(-Number(inv.discount), inv.currency)} />}
              <div className="border-t border-line pt-1.5">
                <Metric label={<span className="font-medium text-ink">Invoice total</span>} value={<span className={cx('text-base', isVoid && 'line-through text-muted')}>{money(inv.total, inv.currency)}</span>} sub={foreign ? `≈ ${money(Number(inv.total) * Number(inv.fxRate), rep)}` : undefined} />
              </div>
              <Metric label="Paid" tone="ok" value={money(inv.amountPaid, inv.currency)} />
              {Number(inv.amountCredited) > 0 && <Metric label="Credited" value={money(-Number(inv.amountCredited), inv.currency)} />}
              <div className="mt-1 border-t border-line pt-1.5">
                <Metric label={<span className="font-medium text-ink">Balance due</span>} tone={isVoid ? 'muted' : Number(inv.balance) > 0 ? (overdue ? 'bad' : 'warn') : 'ok'}
                  value={<span className="text-base">{isVoid ? '—' : money(inv.balance, inv.currency)}</span>} sub={foreign && !isVoid && Number(inv.balance) > 0 ? `≈ ${money(Number(inv.balance) * Number(inv.fxRate), rep)}` : undefined} />
              </div>
              <p className="mt-3 text-xs text-muted">Invoiced is revenue; only payments applied above are cash collected.</p>
            </CardBody>
          </Card>
          {activeAllocs.length > 0 && isVoid === false && canVoid && (
            <p className="px-1 text-xs text-muted">To void this invoice, first remove the payments applied to it.</p>
          )}
        </div>
      </div>

      {dialog === 'edit' && <EditDraftInvoiceModal invoice={inv} open onClose={close} />}
      {dialog === 'credit' && <CreditNoteModal invoice={inv} open onClose={close} />}
      {dialog === 'link' && <PaymentLinkModal invoice={inv} open onClose={close} />}
      {dialog === 'pay' && <RecordPaymentModal open onClose={close} customer={inv.customer} invoiceId={inv.id} bookingId={inv.bookingId} defaultCurrency={inv.currency} />}
      <ConfirmDialog open={dialog === 'issue'} onClose={close} onConfirm={() => issue.mutate(undefined)} loading={issue.isPending} confirmLabel="Issue invoice"
        title={`Issue ${inv.number}?`} description={<>The invoice for <strong>{money(inv.total, inv.currency)}</strong> becomes final: it counts as revenue and as money the customer owes. Amounts can then only be reduced with a credit note.</>} />
      <ConfirmDialog open={dialog === 'void'} onClose={close} onConfirm={(r) => voidInv.mutate(r)} loading={voidInv.isPending} tone="danger" reason reasonLabel="Why is this invoice being voided?"
        title={`Void ${inv.number}?`} confirmLabel="Void invoice"
        description={activeAllocs.length
          ? <Alert tone="warn">Payments are applied to this invoice. Remove them first, otherwise voiding will be refused.</Alert>
          : <>The invoice stays on record, marked void, and stops counting as revenue or money owed. This cannot be undone — issue a new invoice if needed.</>} />
      <ConfirmDialog open={!!unalloc} onClose={() => setUnalloc(null)} onConfirm={() => removeAlloc.mutate(unalloc.id)} loading={removeAlloc.isPending} tone="danger" confirmLabel="Remove from invoice"
        title="Remove payment from this invoice?"
        description={unalloc && <>{money(unalloc.amountApplied, inv.currency)} from {unalloc.payment.number} will no longer count against this invoice. The money stays recorded on the payment as unallocated and can be applied elsewhere.</>} />
    </div>
  );
}
