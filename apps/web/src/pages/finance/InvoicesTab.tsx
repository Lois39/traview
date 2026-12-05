import { FilePlus2, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCan } from '@/lib/auth';
import { fmtDate } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Badge, Button, Card, Checkbox, DataTable, EmptyState, ErrorState, Input, Pagination, Select, type Column } from '@/components/ui';
import { Amount, BookingLink, CustomerLink, INVOICE_STATUS_LABEL, InvoiceStatus, isOverdue, useDebounced } from './shared';

export function InvoicesTab({ onCreate }: { onCreate: () => void }) {
  const can = useCan();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [status, setStatus] = useState('');
  const [overdue, setOverdue] = useState(sp.get('overdue') === '1');
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  useEffect(() => setPage(1), [status, overdue, open, dq]);

  const list = useApi<any>('/invoices', { status: status || undefined, overdue: overdue ? 'true' : undefined, open: open ? 'true' : undefined, q: dq || undefined, page, pageSize: 25 }, { placeholderData: (p: any) => p });
  const filtered = !!(status || overdue || open || dq);

  const columns: Column<any>[] = [
    {
      key: 'number', header: 'Invoice', cell: (r) => (
        <div>
          <div className={r.status === 'VOID' ? 'font-medium text-muted line-through' : 'font-medium text-ink'}>{r.number}</div>
          {r.status === 'VOID' && r.voidReason && <div className="max-w-56 truncate text-xs text-muted" title={r.voidReason}>Void: {r.voidReason}</div>}
        </div>
      ),
    },
    { key: 'customer', header: 'Customer', cell: (r) => <CustomerLink customer={r.customer} /> },
    { key: 'booking', header: 'Booking', hideOnMobile: true, cell: (r) => <BookingLink booking={r.booking} /> },
    { key: 'issued', header: 'Issued', hideOnMobile: true, cell: (r) => <span className="text-body">{r.status === 'DRAFT' ? <span className="text-faint">Not issued</span> : fmtDate(r.issueDate)}</span> },
    { key: 'due', header: 'Due', cell: (r) => <span className={isOverdue(r) ? 'font-medium text-bad' : 'text-body'}>{fmtDate(r.dueDate)}</span> },
    { key: 'total', header: 'Total', align: 'right', cell: (r) => <Amount value={r.total} currency={r.currency} fxRate={r.fxRate} strike={r.status === 'VOID'} /> },
    { key: 'paid', header: 'Paid', align: 'right', hideOnMobile: true, cell: (r) => <Amount value={r.amountPaid} currency={r.currency} className="text-body" /> },
    { key: 'balance', header: 'Balance', align: 'right', cell: (r) => r.status === 'VOID' ? <span className="text-faint">—</span> : <Amount value={r.balance} currency={r.currency} fxRate={r.fxRate} className={Number(r.balance) > 0 ? 'font-medium text-ink' : 'text-muted'} /> },
    {
      key: 'status', header: 'Status', cell: (r) => (
        <div className="flex flex-wrap items-center gap-1">
          <InvoiceStatus status={r.status} />
          {isOverdue(r) && <Badge tone="bad">Overdue</Badge>}
        </div>
      ),
    },
  ];

  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input aria-label="Search invoices" className="pl-9" placeholder="Search invoice number or customer" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select aria-label="Status" className="w-40" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={Object.entries(INVOICE_STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
        <Checkbox label="Overdue only" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} className="pb-2" />
        <Checkbox label="Unpaid / part-paid" checked={open} onChange={(e) => setOpen(e.target.checked)} className="pb-2" />
        {can('finance.manage') && <Button variant="primary" className="ml-auto" icon={<FilePlus2 className="size-4" />} onClick={onCreate}>Create invoice</Button>}
      </div>
      {list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            columns={columns} rows={list.data?.items} rowKey={(r) => r.id} loading={list.isLoading}
            onRowClick={(r) => nav(`/finance/invoices/${r.id}`)}
            empty={filtered
              ? <EmptyState title="No invoices match these filters" description="Try clearing a filter or searching for something else." />
              : <EmptyState title="No invoices yet" description="Invoices record what a customer owes. Create one from a booking or here." action={can('finance.manage') && <Button variant="primary" onClick={onCreate}>Create invoice</Button>} />}
          />
          {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onChange={setPage} />}
        </>
      )}
    </Card>
  );
}
