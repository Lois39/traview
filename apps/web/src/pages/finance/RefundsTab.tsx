import { Check, Wallet, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { post } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, METHOD_LABEL } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { Button, Card, CardHeader, ConfirmDialog, DataTable, EmptyState, ErrorState, Segmented, StatusBadge, type Column } from '@/components/ui';
import { Amount, BookingLink, FINANCE_INVALIDATE, PayRefundModal } from './shared';

const STATUS_OPTS = [
  { value: '', label: 'All' }, { value: 'PENDING', label: 'Awaiting approval' }, { value: 'APPROVED', label: 'Approved — to pay' }, { value: 'PAID', label: 'Paid' }, { value: 'REJECTED', label: 'Rejected' },
];
const STATUS_LABEL: Record<string, string> = { PENDING: 'Awaiting approval', APPROVED: 'Approved', PAID: 'Paid', REJECTED: 'Rejected' };

export function RefundsTab() {
  const can = useCan();
  const [status, setStatus] = useState('');
  const list = useApi<any[]>('/refunds', { status: status || undefined }, { placeholderData: (p: any) => p });
  const [approving, setApproving] = useState<any | null>(null);
  const [rejecting, setRejecting] = useState<any | null>(null);
  const [paying, setPaying] = useState<any | null>(null);
  const approve = useAction(() => post(`/refunds/${approving.id}/approve`, {}), { success: 'Refund approved — it can now be paid out', invalidate: FINANCE_INVALIDATE, onSuccess: () => setApproving(null) });
  const reject = useAction((note: string) => post(`/refunds/${rejecting.id}/reject`, { note }), { success: 'Refund rejected', invalidate: FINANCE_INVALIDATE, onSuccess: () => setRejecting(null) });

  const columns: Column<any>[] = [
    { key: 'number', header: 'Refund', cell: (r) => <div><div className="font-medium text-ink">{r.number}</div><div className="text-xs text-muted">Requested {fmtDate(r.createdAt)}</div></div> },
    { key: 'payment', header: 'Original payment', cell: (r) => r.payment ? <Link className="text-brand-700 hover:underline" to={`/finance/payments/${r.payment.id}`}>{r.payment.number}</Link> : '—' },
    { key: 'booking', header: 'Booking', hideOnMobile: true, cell: (r) => <BookingLink booking={r.booking} /> },
    { key: 'amount', header: 'Amount', align: 'right', cell: (r) => <Amount value={r.amount} currency={r.currency} fxRate={r.fxRate} className="font-medium" /> },
    {
      key: 'reason', header: 'Reason', cell: (r) => (
        <div className="max-w-xs text-xs">
          <div className="text-body">{r.reason}</div>
          {r.status === 'REJECTED' && r.rejectedReason && <div className="mt-0.5 text-bad">Rejected: {r.rejectedReason}</div>}
          {r.status === 'PAID' && <div className="mt-0.5 text-muted">Paid {fmtDate(r.paidAt)}{r.method ? ` via ${METHOD_LABEL[r.method] ?? r.method}` : ''}{r.reference ? ` · ${r.reference}` : ''}</div>}
        </div>
      ),
    },
    { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} label={STATUS_LABEL[r.status]} /> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => (
        <div className="flex justify-end gap-1.5">
          {r.status === 'PENDING' && can('finance.approve') && <>
            <Button size="sm" icon={<Check className="size-3.5" />} onClick={() => setApproving(r)}>Approve</Button>
            <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setRejecting(r)}>Reject</Button>
          </>}
          {r.status === 'APPROVED' && can('finance.manage') && <Button size="sm" variant="primary" icon={<Wallet className="size-3.5" />} onClick={() => setPaying(r)}>Mark paid</Button>}
        </div>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader title="Refunds" description="Every refund references the original payment. Requests need approval before money is paid back." actions={<div className="max-w-full overflow-x-auto scroll-thin"><Segmented options={STATUS_OPTS} value={status} onChange={setStatus} /></div>} />
      {list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <DataTable columns={columns} rows={list.data} rowKey={(r) => r.id} loading={list.isLoading}
          empty={<EmptyState title={status ? 'No refunds with this status' : 'No refunds yet'} description="Refunds are requested from a payment's page or from a booking." />} />
      )}
      <ConfirmDialog open={!!approving} onClose={() => setApproving(null)} onConfirm={() => approve.mutate(undefined)} loading={approve.isPending}
        title={`Approve refund ${approving?.number ?? ''}`} confirmLabel="Approve refund"
        description={approving && <>Approve returning <Amount inline value={approving.amount} currency={approving.currency} fxRate={approving.fxRate} className="font-semibold" /> to the customer? It will then be ready to pay out.</>} />
      <ConfirmDialog open={!!rejecting} onClose={() => setRejecting(null)} onConfirm={(n) => reject.mutate(n)} loading={reject.isPending} tone="danger" reason reasonLabel="Reason for rejecting"
        title={`Reject refund ${rejecting?.number ?? ''}`} confirmLabel="Reject refund" description="The request stays on record as rejected." />
      <PayRefundModal refund={paying} onClose={() => setPaying(null)} />
    </Card>
  );
}
