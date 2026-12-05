import { AlertTriangle, ArrowRight, Banknote, CalendarClock, FilePlus2, HandCoins, Receipt, RotateCcw, Truck, Wallet } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useCan } from '@/lib/auth';
import { fmtDate, METHOD_LABEL, money, personName, relative } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorState, Loading, StatCard, StatusBadge, cx } from '@/components/ui';
import { Amount, BookingLink } from './shared';

const BUCKETS: Record<string, { label: string; color: string }> = {
  current: { label: 'Not yet due', color: 'bg-brand-500' },
  '1-30': { label: '1–30 days late', color: 'bg-amber-400' },
  '31-60': { label: '31–60 days late', color: 'bg-orange-500' },
  '61-90': { label: '61–90 days late', color: 'bg-red-500' },
  '90+': { label: '90+ days late', color: 'bg-red-800' },
};

export function OverviewTab({ onAction }: { onAction: (a: 'payment' | 'invoice' | 'expense' | 'cost') => void }) {
  const can = useCan();
  const nav = useNavigate();
  const ov = useApi<any>('/finance/overview');
  const recent = useApi<any>('/payments', { pageSize: 6 });
  const bills = useApi<any[]>('/supplier-bills', { open: 'true' });

  if (ov.isLoading) return <Loading />;
  if (ov.error) return <ErrorState error={ov.error} onRetry={() => ov.refetch()} />;
  const o = ov.data;
  const ccy = o.currency;
  const agingTotal = o.aging.reduce((s: number, a: any) => s + Number(a.amount), 0);
  const soon = Date.now() + 14 * 86_400_000;
  const dueBills = (bills.data ?? []).filter((b) => !b.dueDate || new Date(b.dueDate).getTime() <= soon).slice(0, 6);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Owed by customers" value={money(o.receivables, ccy, { compact: true })} hint="Invoiced, not yet collected" icon={<Receipt className="size-4" />} to="/finance/invoices" />
        <StatCard label="Overdue" tone={Number(o.overdueReceivables) > 0 ? 'bad' : 'default'} value={money(o.overdueReceivables, ccy, { compact: true })} hint="Past the due date" icon={<AlertTriangle className="size-4" />} to="/finance/invoices?overdue=1" />
        <StatCard label="Owed to suppliers" tone={Number(o.supplierPayables) > 0 ? 'warn' : 'default'} value={money(o.supplierPayables, ccy, { compact: true })} hint="Confirmed costs not yet paid" icon={<Truck className="size-4" />} to="/finance/suppliers" />
        <StatCard label="Cash collected this month" tone="ok" value={money(o.collectedThisMonth, ccy, { compact: true })} hint="Money actually received" icon={<Wallet className="size-4" />} to="/finance/payments" />
        <StatCard label="Expenses this month" value={money(o.expensesThisMonth, ccy, { compact: true })} hint="Posted, not reversed" icon={<Banknote className="size-4" />} to="/finance/expenses" />
        <StatCard label="Refunds pending" tone={o.pendingRefunds > 0 ? 'warn' : 'default'} value={o.pendingRefunds} hint="Awaiting approval or payout" icon={<RotateCcw className="size-4" />} to="/finance/refunds" />
      </div>

      <p className="text-xs text-muted">
        All totals are in {ccy}. Invoiced revenue is not the same as cash collected — an invoice only becomes cash when a payment is recorded and applied to it.
      </p>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Money owed by customers, by age" description="Open invoice balances grouped by how late they are" />
          <CardBody>
            {agingTotal <= 0 ? <EmptyState title="No outstanding invoices" description="Every issued invoice is fully paid." /> : (
              <>
                <div className="flex h-4 w-full overflow-hidden rounded-full bg-subtle" role="img" aria-label="Receivables aging breakdown">
                  {o.aging.map((a: any) => Number(a.amount) > 0 && (
                    <div key={a.bucket} className={BUCKETS[a.bucket].color} style={{ width: `${(Number(a.amount) / agingTotal) * 100}%` }} title={`${BUCKETS[a.bucket].label}: ${money(a.amount, ccy)}`} />
                  ))}
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {o.aging.map((a: any) => (
                    <div key={a.bucket}>
                      <dt className="flex items-center gap-1.5 text-xs text-muted"><span className={cx('size-2 rounded-full', BUCKETS[a.bucket].color)} />{BUCKETS[a.bucket].label}</dt>
                      <dd className={cx('mt-0.5 text-sm font-semibold tabular', a.bucket !== 'current' && Number(a.amount) > 0 ? 'text-bad' : 'text-ink')}>{money(a.amount, ccy)}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Quick actions" />
          <CardBody className="grid gap-2">
            {can('finance.manage') ? (
              <>
                <Button variant="primary" className="justify-start" icon={<HandCoins className="size-4" />} onClick={() => onAction('payment')}>Record customer payment</Button>
                <Button className="justify-start" icon={<FilePlus2 className="size-4" />} onClick={() => onAction('invoice')}>Create invoice</Button>
                <Button className="justify-start" icon={<Banknote className="size-4" />} onClick={() => onAction('expense')}>Record expense</Button>
                <Button className="justify-start" icon={<Truck className="size-4" />} onClick={() => onAction('cost')}>Record supplier cost</Button>
              </>
            ) : <p className="text-sm text-muted">You can view finance records. Ask an administrator for finance management access to record transactions.</p>}
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Recent customer payments" actions={<Link to="/finance/payments" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">All payments <ArrowRight className="size-3.5" /></Link>} />
          {recent.isLoading ? <Loading /> : recent.error ? <ErrorState error={recent.error} onRetry={() => recent.refetch()} /> : !recent.data?.items?.length ? (
            <EmptyState title="No payments recorded yet" description="Record money received from customers to see it here." />
          ) : (
            <ul className="divide-y divide-line">
              {recent.data.items.map((p: any) => (
                <li key={p.id}>
                  <button type="button" onClick={() => nav(`/finance/payments/${p.id}`)} className={cx('flex w-full items-center justify-between gap-3 px-5 py-3 text-left hover:bg-subtle/60', p.status === 'REVERSED' && 'opacity-60')}>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-ink">{personName(p.customer)}</div>
                      <div className="text-xs text-muted">{p.number} · {METHOD_LABEL[p.method] ?? p.method} · {fmtDate(p.receivedAt)}</div>
                    </div>
                    <div className="text-right">
                      <Amount value={p.amount} currency={p.currency} reportingAmount={p.reportingAmount} strike={p.status === 'REVERSED'} className="text-sm font-medium" />
                      {p.status === 'REVERSED' ? <div><Badge>Reversed</Badge></div> : Number(p.unallocated) > 0 && <div className="text-xs text-warn">{money(p.unallocated, p.currency)} not applied</div>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Supplier payments due soon" description="Confirmed costs due within 14 days, overdue, or with no due date" actions={<Link to="/finance/suppliers" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">All suppliers <ArrowRight className="size-3.5" /></Link>} />
          {bills.isLoading ? <Loading /> : bills.error ? <ErrorState error={bills.error} onRetry={() => bills.refetch()} /> : !dueBills.length ? (
            <EmptyState icon={<CalendarClock className="size-5" />} title="Nothing due soon" description="No unpaid supplier costs are due in the next two weeks." />
          ) : (
            <ul className="divide-y divide-line">
              {dueBills.map((b) => {
                const late = b.dueDate && new Date(b.dueDate) < new Date();
                return (
                  <li key={b.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <Link to={`/finance/suppliers/${b.supplierId}`} className="truncate text-sm font-medium text-ink hover:underline">{b.supplier?.name}</Link>
                      <div className="truncate text-xs text-muted">{b.number} · {b.description}{b.booking ? <> · <BookingLink booking={b.booking} /></> : null}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <Amount value={Number(b.amount) - Number(b.amountPaid)} currency={b.currency} fxRate={b.fxRate} className="text-sm font-medium" />
                      <div className={cx('text-xs', late ? 'text-bad' : 'text-muted')}>{b.dueDate ? (late ? `Overdue · due ${fmtDate(b.dueDate)}` : `Due ${relative(b.dueDate)}`) : 'No due date'}</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
      {o.pendingRefunds > 0 && (
        <Card><CardBody className="flex flex-wrap items-center justify-between gap-3"><div className="text-sm text-body"><StatusBadge status="PENDING" label={`${o.pendingRefunds} refund${o.pendingRefunds === 1 ? '' : 's'}`} /> awaiting approval or payout.</div><Link to="/finance/refunds"><Button size="sm">Review refunds</Button></Link></CardBody></Card>
      )}
    </div>
  );
}
