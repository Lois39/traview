import { HandCoins, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCan } from '@/lib/auth';
import { fmtDate, METHOD_LABEL, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Field, Input, Pagination, Select, cx, type Column } from '@/components/ui';
import { Amount, CustomerLink, METHOD_OPTIONS, useDebounced } from './shared';

export function PaymentsTab({ onRecord }: { onRecord: () => void }) {
  const can = useCan();
  const nav = useNavigate();
  const [f, setF] = useState({ method: '', status: '', from: '', to: '', q: '' });
  const [page, setPage] = useState(1);
  const dq = useDebounced(f.q);
  useEffect(() => setPage(1), [f.method, f.status, f.from, f.to, dq]);
  const list = useApi<any>('/payments', {
    method: f.method || undefined, status: f.status || undefined, q: dq || undefined, page, pageSize: 25,
    from: f.from ? new Date(`${f.from}T00:00:00`).toISOString() : undefined, to: f.to ? new Date(`${f.to}T23:59:59`).toISOString() : undefined,
  }, { placeholderData: (p: any) => p });
  const filtered = !!(f.method || f.status || f.from || f.to || dq);

  const columns: Column<any>[] = [
    {
      key: 'number', header: 'Receipt', cell: (r) => (
        <div>
          <div className={cx('font-medium', r.status === 'REVERSED' ? 'text-muted line-through' : 'text-ink')}>{r.number}</div>
          {r.reference && <div className="max-w-44 truncate text-xs text-muted">{r.reference}</div>}
        </div>
      ),
    },
    { key: 'customer', header: 'Customer', cell: (r) => <CustomerLink customer={r.customer} /> },
    { key: 'date', header: 'Received', cell: (r) => fmtDate(r.receivedAt) },
    { key: 'method', header: 'Method', hideOnMobile: true, cell: (r) => METHOD_LABEL[r.method] ?? r.method },
    { key: 'applied', header: 'Applied to', hideOnMobile: true, cell: (r) => r.allocations?.length ? <span className="text-xs text-body">{r.allocations.map((a: any) => a.invoice.number).join(', ')}</span> : <span className="text-xs text-faint">Not applied</span> },
    { key: 'amount', header: 'Amount', align: 'right', cell: (r) => <Amount value={r.amount} currency={r.currency} reportingAmount={r.reportingAmount} strike={r.status === 'REVERSED'} className="font-medium" /> },
    {
      key: 'unallocated', header: 'Unallocated', align: 'right', cell: (r) => r.status === 'REVERSED' ? <span className="text-faint">—</span>
        : Number(r.unallocated) > 0 ? <span className="font-medium text-warn tabular">{money(r.unallocated, r.currency)}</span> : <span className="text-muted tabular">{money(0, r.currency)}</span>,
    },
    { key: 'status', header: 'Status', cell: (r) => r.status === 'REVERSED' ? <span title={r.reversalReason ?? undefined}><Badge>Reversed</Badge></span> : <Badge tone="ok">Received</Badge> },
  ];

  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3">
        <Field label="Search" className="min-w-52 flex-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input className="pl-9" placeholder="Receipt number or bank reference" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          </div>
        </Field>
        <Field label="Method"><Select className="w-40" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} placeholder="All methods" options={METHOD_OPTIONS} /></Field>
        <Field label="Status"><Select className="w-36" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} placeholder="All" options={[{ value: 'POSTED', label: 'Received' }, { value: 'REVERSED', label: 'Reversed' }]} /></Field>
        <Field label="From"><Input type="date" className="w-40" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="To"><Input type="date" className="w-40" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        {can('finance.manage') && <Button variant="primary" className="ml-auto" icon={<HandCoins className="size-4" />} onClick={onRecord}>Record payment</Button>}
      </div>
      {list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            columns={columns} rows={list.data?.items} rowKey={(r) => r.id} loading={list.isLoading}
            onRowClick={(r) => nav(`/finance/payments/${r.id}`)}
            empty={filtered
              ? <EmptyState title="No payments match these filters" />
              : <EmptyState title="No payments recorded yet" description="Record money received from customers — by transfer, cash or POS." action={can('finance.manage') && <Button variant="primary" onClick={onRecord}>Record payment</Button>} />}
          />
          {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onChange={setPage} />}
        </>
      )}
    </Card>
  );
}
