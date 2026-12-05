import { Activity, PlaneTakeoff, Stamp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Avatar, Card, CardBody, CardHeader, cx, DataTable, EmptyState, HEALTH, HealthBadge, StatusBadge,
} from '@/components/ui';
import { fmtShort, money, relative, SERVICE_LABEL } from '@/lib/format';

export interface DashboardData {
  generatedAt: string;
  kpis: Record<string, number>;
  health: { state: string; count: number }[];
  issuesBySeverity: { severity: string; count: number }[];
  departures: { id: string; reference: string; title: string; serviceType: string; startDate: string; healthState: string; paymentStatus: string; serviceStatus: string; customer: { firstName: string; lastName: string } }[];
  visaDeadlines: { id: string; reference: string; title: string; deadline: string | null; healthState: string; documentationStatus: string; customer: { firstName: string; lastName: string } }[];
  financial: null | {
    currency: string; outstandingBalances: string; outstandingInvoices: number; paymentsDue: string; paymentsDueCount: number;
    supplierPaymentsDue: string; supplierPaymentsDueCount: number; collectedThisMonth: string; invoicedThisMonth: string; expensesThisMonth: string;
    revenueAtRisk: string; expectedProfitOpenBookings: string; profitCalculableBookings: number; profitNotCalculableBookings: number;
    trend: { month: string; invoiced: string; collected: string }[];
  };
  workload: { userId: string; name: string; role: string; openTasks: number; overdueTasks: number; activeBookings: number; openIssues: number }[];
  recentActivity: { id: string; action: string; summary: string; createdAt: string; entityType: string; actor: { firstName: string; lastName: string } | null }[];
}

const HEALTH_BAR: Record<string, string> = { HEALTHY: 'bg-ok', ATTENTION: 'bg-warn', AT_RISK: 'bg-risk', BLOCKED: 'bg-bad' };

export function HealthPanel({ health }: { health: DashboardData['health'] }) {
  const total = health.reduce((s, h) => s + h.count, 0);
  return (
    <Card>
      <CardHeader title="Booking health" description={`${total} active booking${total === 1 ? '' : 's'}`} />
      <CardBody className="space-y-3">
        {total > 0 && (
          <div className="flex h-2.5 overflow-hidden rounded-full bg-subtle" role="img" aria-label={health.map((h) => `${HEALTH[h.state]?.label}: ${h.count}`).join(', ')}>
            {health.filter((h) => h.count > 0).map((h) => (
              <div key={h.state} className={cx(HEALTH_BAR[h.state], 'border-r-2 border-surface last:border-r-0')} style={{ width: `${(h.count / total) * 100}%` }} />
            ))}
          </div>
        )}
        <ul className="divide-y divide-line">
          {health.map((h) => (
            <li key={h.state}>
              <Link to={`/bookings?healthState=${h.state}`} className="flex items-center justify-between gap-3 py-2 hover:text-ink">
                <span className="flex items-center gap-2">
                  <HealthBadge state={h.state} />
                  <span className="hidden text-xs text-muted xl:inline">{HEALTH[h.state]?.description}</span>
                </span>
                <span className={cx('text-sm font-semibold tabular', h.count && h.state !== 'HEALTHY' ? 'text-ink' : 'text-muted')}>{h.count}</span>
              </Link>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

export function DeparturesPanel({ rows }: { rows: DashboardData['departures'] }) {
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><PlaneTakeoff className="size-4 text-muted" />Upcoming departures</span>} description="Flights and tours in the next 14 days"
        actions={<Link to="/bookings?sort=departure" className="text-xs font-medium text-brand-700 hover:underline">View all</Link>} />
      {!rows.length ? <EmptyState title="No departures in the next 14 days" /> : (
        <ul className="divide-y divide-line">
          {rows.map((b) => (
            <li key={b.id}>
              <Link to={`/bookings/${b.id}`} className="flex items-start gap-3 px-5 py-2.5 hover:bg-subtle/60">
                <DateChip date={b.startDate} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-ink">{b.customer.firstName} {b.customer.lastName}</div>
                  <div className="truncate text-xs text-muted">{b.reference} · {b.title}</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <HealthBadge state={b.healthState} />
                  {b.paymentStatus !== 'PAID' && <StatusBadge status={b.paymentStatus} />}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function VisaPanel({ rows }: { rows: DashboardData['visaDeadlines'] }) {
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><Stamp className="size-4 text-muted" />Visa deadlines</span>} description="Not yet submitted, deadline within 14 days"
        actions={<Link to="/visas" className="text-xs font-medium text-brand-700 hover:underline">Visa desk</Link>} />
      {!rows.length ? <EmptyState title="No visa deadlines coming up" /> : (
        <ul className="divide-y divide-line">
          {rows.map((b) => (
            <li key={b.id}>
              <Link to={`/bookings/${b.id}`} className="flex items-start gap-3 px-5 py-2.5 hover:bg-subtle/60">
                <DateChip date={b.deadline} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-ink">{b.customer.firstName} {b.customer.lastName}</div>
                  <div className="truncate text-xs text-muted">{b.reference} · {b.title}</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <HealthBadge state={b.healthState} />
                  <StatusBadge status={b.documentationStatus} label={b.documentationStatus === 'COMPLETE' ? 'Docs complete' : b.documentationStatus === 'INCOMPLETE' ? 'Docs incomplete' : undefined} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function DateChip({ date }: { date: string | null }) {
  const past = date ? new Date(date).getTime() < Date.now() : false;
  const soon = date ? new Date(date).getTime() - Date.now() < 2 * 86_400_000 : false;
  return (
    <div className={cx('flex w-14 shrink-0 flex-col items-center rounded-lg border px-1 py-1 text-center', soon ? 'border-red-200 bg-bad-bg' : 'border-line bg-subtle/60')}>
      <span className={cx('text-xs font-semibold', soon ? 'text-bad' : 'text-ink')}>{fmtShort(date)}</span>
      <span className={cx('text-[10px] leading-tight', soon ? 'text-bad' : 'text-muted')}>{date ? (past ? 'passed' : relative(date).replace('in ', '')) : '—'}</span>
    </div>
  );
}

/** Validated categorical slots (dataviz reference palette, light). */
const SERIES = { invoiced: '#257de0', collected: '#f47230' };

export function RevenueTrend({ fin }: { fin: NonNullable<DashboardData['financial']> }) {
  const data = fin.trend.map((t) => {
    const [y, m] = t.month.split('-').map(Number);
    return { label: new Date(y, m - 1, 1).toLocaleString('en-GB', { month: 'short' }), invoiced: Number(t.invoiced), collected: Number(t.collected) };
  });
  const empty = data.every((d) => !d.invoiced && !d.collected);
  return (
    <Card>
      <CardHeader title="Revenue vs cash collected" description="Last 6 months, in reporting currency. Revenue is what you invoiced; cash collected is money actually received — they are not the same."
        actions={<Link to="/reports/revenue-by-period" className="text-xs font-medium text-brand-700 hover:underline">Full report</Link>} />
      <CardBody>
        {empty ? <EmptyState title="No invoices or payments in the last 6 months" description="Issue invoices and record payments to see the trend." /> : (
          <div className="h-64" role="img" aria-label={`Monthly revenue invoiced and cash collected: ${data.map((d) => `${d.label} invoiced ${money(d.invoiced, fin.currency)}, collected ${money(d.collected, fin.currency)}`).join('; ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="#e4e7ec" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#667085' }} />
                <YAxis tickLine={false} axisLine={false} width={56} tick={{ fontSize: 11, fill: '#667085' }} tickFormatter={(v: number) => money(v, fin.currency, { compact: true })} />
                <Tooltip cursor={{ fill: '#f1f3f6' }} formatter={(v) => money(Number(v), fin.currency)} contentStyle={{ borderRadius: 8, border: '1px solid #e4e7ec', fontSize: 12 }} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: '#344054' }} />
                <Bar dataKey="invoiced" name="Revenue (invoiced)" fill={SERIES.invoiced} radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="collected" name="Cash collected" fill={SERIES.collected} radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

export function WorkloadTable({ rows }: { rows: DashboardData['workload'] }) {
  const sorted = [...rows].sort((a, b) => b.overdueTasks - a.overdueTasks || b.openIssues - a.openIssues || b.openTasks - a.openTasks);
  const num = (n: number, warn?: boolean) => <span className={cx('tabular', n === 0 ? 'text-faint' : warn ? 'font-semibold text-bad' : 'text-ink')}>{n}</span>;
  return (
    <DataTable
      rows={sorted} rowKey={(r) => r.userId}
      empty={<EmptyState title="No active team members" />}
      columns={[
        { key: 'name', header: 'Employee', cell: (r) => <div className="flex items-center gap-2.5"><Avatar name={r.name} /><div className="min-w-0"><div className="truncate font-medium text-ink">{r.name}</div><div className="truncate text-xs text-muted">{r.role}</div></div></div> },
        { key: 'open', header: 'Open tasks', align: 'right', cell: (r) => num(r.openTasks) },
        { key: 'overdue', header: 'Overdue', align: 'right', cell: (r) => num(r.overdueTasks, true) },
        { key: 'bookings', header: 'Active bookings', align: 'right', cell: (r) => num(r.activeBookings) },
        { key: 'issues', header: 'Open issues', align: 'right', cell: (r) => num(r.openIssues) },
      ]}
    />
  );
}

export function ActivityFeed({ rows }: { rows: DashboardData['recentActivity'] }) {
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><Activity className="size-4 text-muted" />Recent staff activity</span>} />
      {!rows.length ? <EmptyState title="No activity yet" /> : (
        <ul className="max-h-[26rem] divide-y divide-line overflow-y-auto scroll-thin">
          {rows.map((r) => {
            const name = r.actor ? `${r.actor.firstName} ${r.actor.lastName}` : 'Team member';
            return (
              <li key={r.id} className="flex gap-3 px-5 py-2.5">
                <Avatar name={name} />
                <div className="min-w-0">
                  <div className="text-sm text-body"><span className="font-medium text-ink">{name}</span> · <span className="break-words">{r.summary}</span></div>
                  <div className="text-xs text-muted" title={new Date(r.createdAt).toLocaleString()}>{relative(r.createdAt)}</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export const SERVICE_OPTIONS = Object.entries(SERVICE_LABEL).map(([value, label]) => ({ value, label }));
