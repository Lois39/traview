import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { IssueDrawer } from '@/components/IssueDrawer';
import { useCan } from '@/lib/auth';
import { money, relative, SERVICE_LABEL } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Avatar, Badge, Card, CardHeader, DataTable, EmptyState, ErrorState, Segmented, SeverityBadge, StatCard, StatusBadge, type Column } from '@/components/ui';
import { BookingLink, useReportingCurrency } from './shared';

export function RevenueProtectionTab() {
  const can = useCan();
  const rep = useReportingCurrency();
  const [status, setStatus] = useState('');
  const issues = useApi<any[]>('/issues', { category: 'REVENUE', status: status || undefined }, { placeholderData: (p: any) => p });
  const showProfit = can('reports.financial');
  const profit = useApi<any>(showProfit ? '/reports/profitability' : null);
  const [openId, setOpenId] = useState<string | null>(null);

  const rows = issues.data ?? [];
  const active = rows.filter((i) => !['RESOLVED', 'AUTO_RESOLVED'].includes(i.status));
  const atStake = active.reduce((s, i) => s + (Number(i.impactAmount) || 0), 0);
  const notCalc = (profit.data?.rows ?? []).filter((r: any) => r.profit === 'Not calculable');

  const columns: Column<any>[] = [
    { key: 'sev', header: 'Severity', cell: (i) => <SeverityBadge severity={i.severity} /> },
    {
      key: 'title', header: 'Issue', cell: (i) => (
        <div className="max-w-md">
          <div className="font-medium text-ink">{i.title}</div>
          <div className="text-xs text-muted">{i.reason}</div>
        </div>
      ),
    },
    { key: 'impact', header: 'Money at stake', align: 'right', cell: (i) => i.impactAmount ? <span className="font-medium tabular text-ink">{money(i.impactAmount, rep)}</span> : <span className="text-faint">—</span> },
    { key: 'booking', header: 'Booking', hideOnMobile: true, cell: (i) => <BookingLink booking={i.booking} /> },
    {
      key: 'assignee', header: 'Owner', hideOnMobile: true, cell: (i) => i.assignee
        ? <span className="flex items-center gap-2"><Avatar name={`${i.assignee.firstName} ${i.assignee.lastName}`} className="size-6" /><span className="text-sm">{i.assignee.firstName}</span></span>
        : <span className="text-xs text-faint">Unassigned</span>,
    },
    {
      key: 'status', header: 'Status', cell: (i) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge status={i.status} />
          {i.overdue && <Badge tone="bad">Overdue</Badge>}
          {i.dueAt && !i.overdue && <span className="text-xs text-muted">due {relative(i.dueAt)}</span>}
        </div>
      ),
    },
  ];

  const profitCols: Column<any>[] = [
    { key: 'ref', header: 'Booking', cell: (r) => <Link className="font-medium text-brand-700 hover:underline" to={`/bookings?q=${encodeURIComponent(r.reference)}`}>{r.reference}</Link> },
    { key: 'customer', header: 'Customer', cell: (r) => r.customer },
    { key: 'service', header: 'Service', hideOnMobile: true, cell: (r) => SERVICE_LABEL[r.service] ?? r.service },
    { key: 'selling', header: 'Selling price', align: 'right', cell: (r) => <span className="tabular">{money(r.selling, rep)}</span> },
    { key: 'collected', header: 'Collected', align: 'right', hideOnMobile: true, cell: (r) => <span className="tabular">{money(r.collected, rep)}</span> },
    { key: 'why', header: 'Why profit is unknown', cell: (r) => <Badge tone="warn">{r.status || 'Supplier cost missing'}</Badge> },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Money at stake" tone={atStake > 0 ? 'risk' : 'ok'} value={money(atStake, rep, { compact: true })} hint="Across unresolved revenue issues" icon={<ShieldAlert className="size-4" />} />
        <StatCard label="Unresolved issues" value={active.length} hint={`${active.filter((i) => i.overdue).length} overdue`} />
        {showProfit && <StatCard label="Profit not calculable" tone={notCalc.length ? 'warn' : 'ok'} value={profit.isLoading ? '…' : notCalc.length} hint="Bookings missing cost information" />}
      </div>

      <Card>
        <CardHeader title="Revenue protection" description="Money the agency could lose: accepted quotes with no booking, services not invoiced, unpaid balances near departure, unconfirmed costs. Click an issue to work on it."
          actions={<Segmented value={status} onChange={setStatus} options={[{ value: '', label: 'Open' }, { value: 'snoozed', label: 'Snoozed' }, { value: 'closed', label: 'Resolved' }]} />} />
        {issues.error ? <ErrorState error={issues.error} onRetry={() => issues.refetch()} /> : (
          <DataTable columns={columns} rows={rows} rowKey={(i) => i.id} loading={issues.isLoading} onRowClick={(i) => setOpenId(i.id)}
            empty={<EmptyState icon={<ShieldCheck className="size-5" />} title={status ? 'Nothing here' : 'No revenue at risk right now'} description={status ? undefined : 'Traview checks bookings, quotations and invoices continuously and will flag anything that could cost the agency money.'} />} />
        )}
      </Card>

      {showProfit && (
        <Card>
          <CardHeader title="Bookings with profit not calculable" description="Profit is only shown when every supplier cost is recorded. Record or confirm the missing costs to see real margins." />
          {profit.error ? <ErrorState error={profit.error} onRetry={() => profit.refetch()} /> : (
            <DataTable columns={profitCols} rows={notCalc} rowKey={(r) => r.reference} loading={profit.isLoading} empty={<EmptyState icon={<ShieldCheck className="size-5" />} title="Profit can be calculated for every booking" />} />
          )}
        </Card>
      )}

      <IssueDrawer issueId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
