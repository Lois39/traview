import { Pencil, Plus, Search, Truck } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PaySupplierModal } from '@/components/finance-dialogs';
import { useCan } from '@/lib/auth';
import { fmtDate, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Badge, Button, Card, CardHeader, DataTable, EmptyState, ErrorState, IconButton, Input, cx, type Column } from '@/components/ui';
import { Amount, BookingLink, SupplierFormModal, supplierTypeLabel, useDebounced, useReportingCurrency } from './shared';

export function SuppliersTab() {
  const can = useCan();
  const nav = useNavigate();
  const rep = useReportingCurrency();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const list = useApi<any[]>('/suppliers', { q: dq || undefined }, { placeholderData: (p: any) => p });
  const bills = useApi<any[]>('/supplier-bills', { open: 'true' });
  const [edit, setEdit] = useState<any | null | undefined>(undefined); // undefined = closed, null = new
  const [pay, setPay] = useState<any | null>(null);

  const columns: Column<any>[] = [
    {
      key: 'name', header: 'Supplier', cell: (r) => (
        <div className={cx(!r.isActive && 'opacity-60')}>
          <div className="font-medium text-ink">{r.name} {!r.isActive && <Badge className="ml-1">Inactive</Badge>}</div>
          {r.paymentTermsDays != null && <div className="text-xs text-muted">Pays within {r.paymentTermsDays} day{r.paymentTermsDays === 1 ? '' : 's'}{r.currency ? ` · bills in ${r.currency}` : ''}</div>}
        </div>
      ),
    },
    { key: 'type', header: 'Type', cell: (r) => supplierTypeLabel(r.type) },
    { key: 'contact', header: 'Contact', hideOnMobile: true, cell: (r) => <div className="text-xs text-body">{r.contactName && <div>{r.contactName}</div>}{r.email && <div className="text-muted">{r.email}</div>}{r.phone && <div className="text-muted">{r.phone}</div>}{!r.contactName && !r.email && !r.phone && <span className="text-faint">—</span>}</div> },
    { key: 'billed', header: `Total confirmed costs (${rep})`, align: 'right', hideOnMobile: true, cell: (r) => <span className="tabular text-body">{money(r.totalBilled, rep)}</span> },
    { key: 'payable', header: `Still to pay (${rep})`, align: 'right', cell: (r) => <span className={cx('tabular', Number(r.payable) > 0 ? 'font-medium text-warn' : 'text-muted')}>{money(r.payable, rep)}</span> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => can('suppliers.manage') && <IconButton label={`Edit ${r.name}`} onClick={(e) => { e.stopPropagation(); setEdit(r); }}><Pencil className="size-4" /></IconButton> },
  ];

  const billColumns: Column<any>[] = [
    { key: 'supplier', header: 'Supplier', cell: (b) => <Link className="font-medium text-ink hover:underline" to={`/finance/suppliers/${b.supplierId}`}>{b.supplier?.name}</Link> },
    { key: 'desc', header: 'Cost', cell: (b) => <div><div className="text-ink">{b.description}</div><div className="text-xs text-muted">{b.number}{b.supplierInvoiceNo ? ` · supplier inv. ${b.supplierInvoiceNo}` : ''}</div></div> },
    { key: 'booking', header: 'Booking', hideOnMobile: true, cell: (b) => <BookingLink booking={b.booking} /> },
    { key: 'bill', header: 'Supplier bill', hideOnMobile: true, cell: (b) => b.billReceivedAt ? <Badge tone="ok">Received</Badge> : <Badge tone="warn">Not received</Badge> },
    { key: 'due', header: 'Due', cell: (b) => { const late = b.dueDate && new Date(b.dueDate) < new Date(); return <span className={late ? 'font-medium text-bad' : 'text-body'}>{b.dueDate ? fmtDate(b.dueDate) : 'No due date'}{late ? ' · overdue' : ''}</span>; } },
    { key: 'outstanding', header: 'Outstanding', align: 'right', cell: (b) => <Amount value={Number(b.amount) - Number(b.amountPaid)} currency={b.currency} fxRate={b.fxRate} className="font-medium" /> },
    { key: 'pay', header: <span className="sr-only">Pay</span>, align: 'right', cell: (b) => can('finance.manage') && <Button size="sm" onClick={(e) => { e.stopPropagation(); setPay(b); }}>Pay</Button> },
  ];

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Suppliers" description="Who you buy services from. Amounts show confirmed costs only — estimates are not counted as owed." actions={can('suppliers.manage') && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEdit(null)}>Add supplier</Button>} />
        <div className="border-b border-line px-4 py-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input aria-label="Search suppliers" className="pl-9" placeholder="Search suppliers" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
          <DataTable columns={columns} rows={list.data} rowKey={(r) => r.id} loading={list.isLoading} onRowClick={(r) => nav(`/finance/suppliers/${r.id}`)}
            empty={<EmptyState icon={<Truck className="size-5" />} title={dq ? 'No suppliers match your search' : 'No suppliers yet'} description={dq ? undefined : 'Add the airlines, consolidators, hotels and DMCs you pay so costs can be tracked per booking.'} action={!dq && can('suppliers.manage') && <Button variant="primary" onClick={() => setEdit(null)}>Add supplier</Button>} />} />
        )}
      </Card>

      <Card>
        <CardHeader title="Unpaid supplier costs" description="Confirmed costs with money still to pay. Recording a cost, receiving the supplier's bill and paying it are tracked separately." />
        {bills.error ? <ErrorState error={bills.error} onRetry={() => bills.refetch()} /> : (
          <DataTable columns={billColumns} rows={bills.data} rowKey={(b) => b.id} loading={bills.isLoading} empty={<EmptyState title="All confirmed supplier costs are paid" />} />
        )}
      </Card>

      {edit !== undefined && <SupplierFormModal open onClose={() => setEdit(undefined)} supplier={edit ?? undefined} />}
      {pay && <PaySupplierModal open onClose={() => setPay(null)} bill={pay} />}
    </div>
  );
}
