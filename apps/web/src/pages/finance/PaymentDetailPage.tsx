import { FileDown, RotateCcw, Undo2, Unlink } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { RefundRequestModal } from '@/components/finance-dialogs';
import { del, post } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, METHOD_LABEL, money, personName } from '@/lib/format';
import { useAction, useApi, useMembers } from '@/lib/hooks';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, DetailList, EmptyState, ErrorState, IconButton, Input, Loading, Metric, PageHeader, StatusBadge, cx,
} from '@/components/ui';
import { Amount, CorrectionNote, CustomerLink, FINANCE_INVALIDATE, generateAndOpen, useReportingCurrency } from './shared';

const REFUND_LABEL: Record<string, string> = { PENDING: 'Awaiting approval', APPROVED: 'Approved', PAID: 'Paid', REJECTED: 'Rejected' };

export default function PaymentDetailPage() {
  const { id } = useParams();
  const can = useCan();
  const rep = useReportingCurrency();
  const { nameOf } = useMembers();
  const q = useApi<any>(`/payments/${id}`);
  const p = q.data;
  const [reverseOpen, setReverseOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [unalloc, setUnalloc] = useState<any | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  const reverse = useAction((reason: string) => post(`/payments/${id}/reverse`, { reason }), { success: 'Payment reversed — the original record is kept', invalidate: FINANCE_INVALIDATE, onSuccess: () => setReverseOpen(false) });
  const removeAlloc = useAction((allocId: string) => del(`/payments/allocations/${allocId}`), { success: 'Allocation removed — the money is unallocated again', invalidate: FINANCE_INVALIDATE, onSuccess: () => setUnalloc(null) });

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const reversed = p.status === 'REVERSED';
  const foreign = p.currency !== rep;
  const activeRefunds = p.refunds.filter((r: any) => r.status !== 'REJECTED');
  const blockingRefunds = p.refunds.filter((r: any) => ['APPROVED', 'PAID'].includes(r.status));
  const activeAllocs = p.allocations.filter((a: any) => !a.reversedAt);

  const receipt = async () => { setPdfBusy(true); await generateAndOpen('receipt', p.id); setPdfBusy(false); };

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ to: '/finance/payments', label: 'Payments' }}
        title={<span className="flex flex-wrap items-center gap-2"><span className={cx(reversed && 'text-muted line-through')}>{p.number}</span>{reversed ? <Badge>Reversed</Badge> : <Badge tone="ok">Received</Badge>}</span>}
        description={<span className="flex flex-wrap items-center gap-x-2"><span>Payment from</span><CustomerLink customer={p.customer} /></span>}
        actions={<>
          {!reversed && can('documents.view') && <Button icon={<FileDown className="size-4" />} loading={pdfBusy} onClick={receipt}>Download receipt</Button>}
          {!reversed && can('finance.manage') && <Button icon={<RotateCcw className="size-4" />} onClick={() => setRefundOpen(true)}>Request refund</Button>}
          {!reversed && can('finance.approve') && <Button variant="danger" icon={<Undo2 className="size-4" />} onClick={() => setReverseOpen(true)}>Reverse payment</Button>}
        </>}
      />

      {reversed && (
        <Alert tone="bad" title={`Reversed ${fmtDateTime(p.reversedAt)}${p.reversedById ? ` by ${nameOf(p.reversedById)}` : ''}`}>
          {p.reversalReason ? <>Reason: “{p.reversalReason}”. </> : null}This payment no longer counts as cash received. It is kept on record for the audit trail.
        </Alert>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="Payment details" />
            <CardBody>
              <DetailList cols={3} items={[
                { label: 'Amount received', value: <Amount value={p.amount} currency={p.currency} reportingAmount={p.reportingAmount} strike={reversed} className="text-base font-semibold" /> },
                { label: 'Exchange rate', value: `1 ${p.currency} = ${Number(p.fxRate).toLocaleString()} ${rep}`, hidden: !foreign },
                { label: `Value in ${rep}`, value: money(p.reportingAmount, rep), hidden: !foreign },
                { label: 'Method', value: METHOD_LABEL[p.method] ?? p.method },
                { label: 'Bank / POS reference', value: p.reference || '—' },
                { label: 'Date received', value: fmtDate(p.receivedAt) },
                { label: 'Receiving account', value: p.receivingAccount || '—' },
                { label: 'Recorded by', value: p.provider ? `Online (${p.provider})` : nameOf(p.recordedById) },
                { label: 'Recorded on', value: fmtDateTime(p.createdAt) },
                { label: 'Customer', value: personName(p.customer) },
                { label: 'Provider reference', value: p.providerRef, hidden: !p.providerRef },
                { label: 'Notes', value: p.notes, hidden: !p.notes },
              ]} />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Applied to invoices" description="Which invoices this money paid. Removing an allocation keeps the history." />
            {!p.allocations.length ? <EmptyState title="Not applied to any invoice" description={reversed ? undefined : 'This money is held as a customer deposit until applied to an invoice below.'} /> : (
              <ul className="divide-y divide-line">
                {p.allocations.map((a: any) => {
                  const removed = !!a.reversedAt;
                  return (
                    <li key={a.id} className={cx('flex flex-wrap items-center justify-between gap-3 px-5 py-3', removed && 'bg-subtle/40')}>
                      <div className="min-w-0">
                        <Link to={`/finance/invoices/${a.invoice.id}`} className={cx('text-sm font-medium hover:underline', removed ? 'text-muted line-through' : 'text-brand-700')}>{a.invoice.number}</Link>
                        <div className="text-xs text-muted">Applied {fmtDate(a.createdAt)}{a.invoice.currency !== p.currency ? ` · invoice in ${a.invoice.currency}: ${money(a.amountApplied, a.invoice.currency)}` : ''}</div>
                        {removed && <CorrectionNote label={reversed ? 'Released by reversal' : 'Removed'} at={a.reversedAt} />}
                      </div>
                      <div className="flex items-center gap-2">
                        <Amount value={a.amountFromPayment} currency={p.currency} strike={removed} className="text-sm font-medium" />
                        {!removed && !reversed && can('finance.manage') && <IconButton label={`Remove from ${a.invoice.number}`} onClick={() => setUnalloc(a)}><Unlink className="size-4" /></IconButton>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {!reversed && can('finance.manage') && Number(p.unallocated) > 0 && <AllocatePanel payment={p} />}

          {p.refunds.length > 0 && (
            <Card>
              <CardHeader title="Refunds against this payment" actions={<Link to="/finance/refunds" className="text-xs font-medium text-brand-700 hover:underline">All refunds</Link>} />
              <ul className="divide-y divide-line">
                {p.refunds.map((r: any) => (
                  <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-ink">{r.number}</div>
                      <div className="text-xs text-muted">“{r.reason}” · requested {fmtDate(r.createdAt)}</div>
                      {r.status === 'REJECTED' && r.rejectedReason && <div className="text-xs text-bad">Rejected: {r.rejectedReason}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Amount value={r.amount} currency={r.currency} className={cx('text-sm font-medium', r.status === 'REJECTED' && 'line-through text-muted')} />
                      <StatusBadge status={r.status} label={REFUND_LABEL[r.status]} />
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Where the money went" />
            <CardBody>
              <Metric label="Received" value={money(p.amount, p.currency)} />
              <Metric label="Applied to invoices" tone="ok" value={money(p.allocated, p.currency)} />
              {activeRefunds.length > 0 && <Metric label="Refunds (requested/paid)" value={money(-activeRefunds.reduce((s: number, r: any) => s + Number(r.amount), 0), p.currency)} />}
              <div className="mt-1 border-t border-line pt-1.5">
                <Metric label={<span className="font-medium text-ink">Unallocated</span>} tone={reversed ? 'muted' : Number(p.unallocated) > 0 ? 'warn' : undefined} value={<span className="text-base">{reversed ? '—' : money(p.unallocated, p.currency)}</span>} />
              </div>
              {!reversed && Number(p.unallocated) > 0 && <p className="mt-2 text-xs text-muted">Unallocated money is a customer deposit — it's cash in the bank, but not yet paying any invoice.</p>}
            </CardBody>
          </Card>
        </div>
      </div>

      {refundOpen && <RefundRequestModal open onClose={() => setRefundOpen(false)} customerId={p.customerId} bookingId={p.bookingId} paymentId={p.id} />}
      <ConfirmDialog open={reverseOpen} onClose={() => setReverseOpen(false)} onConfirm={(r) => reverse.mutate(r)} loading={reverse.isPending} tone="danger" reason
        reasonLabel="Why is this payment being reversed?" confirmLabel="Reverse payment" title={`Reverse ${p.number}?`}
        description={
          <div className="space-y-2">
            <p>Use this only if the money was <strong>never actually received</strong> or was recorded by mistake (e.g. a bounced transfer). To give money back to a customer, request a refund instead.</p>
            <ul className="list-disc space-y-0.5 pl-5 text-sm">
              <li>{money(p.amount, p.currency)} will stop counting as cash collected.</li>
              {activeAllocs.length > 0 && <li>It will be removed from {activeAllocs.map((a: any) => a.invoice.number).join(', ')}, which will show as unpaid again.</li>}
              <li>The original record is kept and shown as reversed.</li>
            </ul>
            {blockingRefunds.length > 0 && <Alert tone="bad">This payment has approved or paid refunds and cannot be reversed.</Alert>}
          </div>
        } />
      <ConfirmDialog open={!!unalloc} onClose={() => setUnalloc(null)} onConfirm={() => removeAlloc.mutate(unalloc.id)} loading={removeAlloc.isPending} tone="danger" confirmLabel="Remove allocation"
        title="Remove allocation?" description={unalloc && <>{money(unalloc.amountFromPayment, p.currency)} will no longer be applied to {unalloc.invoice.number}. The invoice balance goes back up and the money becomes unallocated on this payment.</>} />
    </div>
  );
}

/** Apply unallocated money to the customer's open invoices in the same currency. */
function AllocatePanel({ payment }: { payment: any }) {
  const invoices = useApi<any>('/invoices', { customerId: payment.customerId, open: 'true', pageSize: 100 });
  const list = useMemo(() => (invoices.data?.items ?? []).filter((i: any) => i.currency === payment.currency), [invoices.data, payment.currency]);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  useEffect(() => setAlloc({}), [payment.unallocated]);
  const free = Number(payment.unallocated);
  const total = Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0);
  const over = total > free + 0.001;
  const lineOver = list.some((i: any) => Number(alloc[i.id] || 0) > Number(i.balance) + 0.001);
  const save = useAction(
    () => post(`/payments/${payment.id}/allocate`, { allocations: Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([invoiceId, v]) => ({ invoiceId, amount: Number(v) })) }),
    { success: 'Payment applied to invoices', invalidate: FINANCE_INVALIDATE, onSuccess: () => setAlloc({}) },
  );
  const fill = () => {
    let left = free;
    const next: Record<string, string> = {};
    for (const i of [...list].sort((a: any, b: any) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'))) {
      if (left <= 0) break;
      const take = Math.min(left, Number(i.balance));
      if (take > 0) { next[i.id] = take.toFixed(2); left -= take; }
    }
    setAlloc(next);
  };

  return (
    <Card>
      <CardHeader title="Allocate to invoices" description={`${money(free, payment.currency)} available. Only this customer's open ${payment.currency} invoices are shown.`}
        actions={list.length > 0 && <Button size="sm" variant="ghost" onClick={fill}>Fill oldest first</Button>} />
      {invoices.isLoading ? <Loading /> : invoices.error ? <ErrorState error={invoices.error} onRetry={() => invoices.refetch()} /> : !list.length ? (
        <EmptyState title={`No open ${payment.currency} invoices for this customer`} description="The money stays as a deposit. It will be applied automatically when a new invoice is issued for the same booking." />
      ) : (
        <>
          <ul className="divide-y divide-line">
            {list.map((i: any) => {
              const bad = Number(alloc[i.id] || 0) > Number(i.balance) + 0.001;
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <Link to={`/finance/invoices/${i.id}`} className="text-sm font-medium text-brand-700 hover:underline">{i.number}</Link>
                    <div className="text-xs text-muted">{i.booking?.reference ?? 'No booking'} · due {fmtDate(i.dueDate)} · balance {money(i.balance, i.currency)}</div>
                  </div>
                  <div>
                    <label className="sr-only" htmlFor={`alloc-${i.id}`}>Amount to apply to {i.number}</label>
                    <Input id={`alloc-${i.id}`} className="w-40 text-right" type="number" min="0" step="0.01" max={i.balance} placeholder="0.00" invalid={bad}
                      value={alloc[i.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })} />
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
            <div className={cx('text-sm', over ? 'text-bad' : 'text-muted')}>
              Applying {money(total, payment.currency)} of {money(free, payment.currency)}{over ? ' — more than is available' : ''}{lineOver ? ' — an amount exceeds the invoice balance' : ''}
            </div>
            <Button variant="primary" loading={save.isPending} disabled={!(total > 0) || over || lineOver} onClick={() => save.mutate(undefined)}>Apply payment</Button>
          </div>
        </>
      )}
    </Card>
  );
}
