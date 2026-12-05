import {
  AlertTriangle, Banknote, Briefcase, CheckCircle2, CalendarClock, ClipboardX, FileQuestion, FileWarning, Hourglass, Inbox, MessageSquareQuote,
  PiggyBank, PlaneTakeoff, RefreshCw, Stamp, TrendingUp, Truck, Wallet, X,
} from 'lucide-react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MemberSelect } from '@/components/pickers';
import {
  Button, Card, CardHeader, cx, ErrorState, Field, Input, Loading, PageHeader, Select, StatCard,
} from '@/components/ui';
import { post } from '@/lib/api';
import { useAuth, useCan } from '@/lib/auth';
import { money, relative } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import {
  ActivityFeed, type DashboardData, DeparturesPanel, HealthPanel, RevenueTrend, SERVICE_OPTIONS, VisaPanel, WorkloadTable,
} from './panels';
import { PriorityWorklist } from './PriorityWorklist';

const FILTER_KEYS = ['assignedToId', 'serviceType', 'branchId', 'from', 'to'] as const;

export default function ControlCentrePage() {
  const can = useCan();
  const me = useAuth((s) => s.me);
  const [params, setParams] = useSearchParams();

  const raw = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ''])) as Record<(typeof FILTER_KEYS)[number], string>;
  const setFilter = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const activeFilters = FILTER_KEYS.filter((k) => raw[k]).length;

  /** Query sent to /dashboard and /issues; `to` is inclusive of the whole day. */
  const query = useMemo(() => ({
    assignedToId: raw.assignedToId || undefined,
    serviceType: raw.serviceType || undefined,
    branchId: raw.branchId || undefined,
    from: raw.from ? new Date(`${raw.from}T00:00:00`).toISOString() : undefined,
    to: raw.to ? new Date(`${raw.to}T23:59:59`).toISOString() : undefined,
  }), [raw.assignedToId, raw.serviceType, raw.branchId, raw.from, raw.to]);

  const dash = useApi<DashboardData>('/dashboard', query, { refetchInterval: 120_000 });
  const branches = useApi<{ id: string; name: string }[]>('/agency/branches', undefined, { staleTime: 300_000 });
  const refresh = useAction(() => post('/issues/refresh'), { success: 'Checks re-run across all bookings', invalidate: ['/issues', '/dashboard'] });

  const d = dash.data;
  const k = d?.kpis;
  const fin = d?.financial;
  const ccy = fin?.currency ?? me?.agency?.reportingCurrency ?? 'NGN';
  const urgent = (d?.issuesBySeverity ?? []).filter((s) => s.severity === 'CRITICAL' || s.severity === 'HIGH').reduce((s, x) => s + x.count, 0);
  const firstName = me?.user.firstName;

  return (
    <div>
      <PageHeader
        title="Control Centre"
        description={
          <span>
            {firstName ? `Good ${greeting()}, ${firstName}. ` : ''}What is happening in your agency, what needs attention, and where your money is.
            {d && <span className="ml-1 text-faint">Updated {relative(d.generatedAt)}.</span>}
          </span>
        }
        actions={<Button icon={<RefreshCw className={cx('size-4', refresh.isPending && 'animate-spin')} />} disabled={refresh.isPending} onClick={() => refresh.mutate(undefined)}>Re-run checks</Button>}
      />

      {/* Filter bar */}
      <Card className="mb-5 px-4 py-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-[repeat(5,minmax(0,1fr))_auto] xl:items-end">
          <Field label="Employee">
            <MemberSelect value={raw.assignedToId || null} onChange={(v) => setFilter('assignedToId', v)} placeholder="All employees" />
          </Field>
          <Field label="Service type">
            <Select aria-label="Service type" value={raw.serviceType} onChange={(e) => setFilter('serviceType', e.target.value)} placeholder="All services" options={SERVICE_OPTIONS} />
          </Field>
          <Field label="Branch">
            <Select aria-label="Branch" value={raw.branchId} onChange={(e) => setFilter('branchId', e.target.value)} placeholder="All branches"
              options={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))} />
          </Field>
          <Field label="Created from">
            <Input type="date" aria-label="From date" value={raw.from} max={raw.to || undefined} onChange={(e) => setFilter('from', e.target.value)} />
          </Field>
          <Field label="Created to">
            <Input type="date" aria-label="To date" value={raw.to} min={raw.from || undefined} onChange={(e) => setFilter('to', e.target.value)} />
          </Field>
          <div className="flex items-end">
            <Button variant="ghost" icon={<X className="size-4" />} disabled={!activeFilters} onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              Clear{activeFilters ? ` (${activeFilters})` : ''}
            </Button>
          </div>
        </div>
      </Card>

      {dash.isLoading ? <Loading label="Building your Control Centre…" /> : dash.error ? <ErrorState error={dash.error} onRetry={() => dash.refetch()} /> : d && k && (
        <div className="space-y-5">
          {/* Headline: the one-line answer to "is anything on fire?" */}
          <Headline urgent={urgent} overdueTasks={k.overdueTasks} revenueAtRisk={fin?.revenueAtRisk} ccy={ccy} blocked={d.health.find((h) => h.state === 'BLOCKED')?.count ?? 0} />

          {/* Operational KPIs */}
          <section aria-label="Operations at a glance">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <StatCard label="Active bookings" value={k.activeBookings} icon={<Briefcase className="size-4" />} to="/bookings" hint={`${k.completedBookings} completed`} />
              <StatCard label="New enquiries" value={k.newEnquiries} icon={<Inbox className="size-4" />} to="/enquiries?stage=NEW" tone={k.newEnquiries ? 'info' : 'default'} hint="Not yet contacted" />
              <StatCard label="Quotes awaiting reply" value={k.quotationsAwaiting} icon={<MessageSquareQuote className="size-4" />} to="/quotations?status=SENT" hint="Sent to customers" />
              <StatCard label="Awaiting confirmation" value={k.awaitingConfirmation} icon={<Hourglass className="size-4" />} to="/bookings" tone={k.awaitingConfirmation ? 'warn' : 'default'} hint="Reservations not yet confirmed" />
              <StatCard label="Upcoming departures" value={k.upcomingDepartures} icon={<PlaneTakeoff className="size-4" />} to="/bookings?sort=departure" hint="Next 14 days" />
              <StatCard label="Visa deadlines" value={k.visaDeadlines} icon={<Stamp className="size-4" />} to="/visas" tone={k.visaDeadlines ? 'warn' : 'default'} hint="Unsubmitted, due in 14 days" />
              <StatCard label="Overdue tasks" value={k.overdueTasks} icon={<ClipboardX className="size-4" />} to="/tasks?status=overdue" tone={k.overdueTasks ? 'bad' : 'ok'} hint={`${k.openTasks} open in total`} />
              <StatCard label="Missing information" value={k.missingInformation} icon={<FileQuestion className="size-4" />} to="/bookings?healthState=ATTENTION" tone={k.missingInformation ? 'warn' : 'ok'} hint="Bookings with gaps" />
              <StatCard label="Incomplete financial records" value={k.incompleteFinancialRecords} icon={<FileWarning className="size-4" />} to={can('finance.view') ? '/finance' : '/bookings'} tone={k.incompleteFinancialRecords ? 'risk' : 'ok'} hint="Costs, invoices or payments missing" />
              <StatCard label="Urgent issues" value={urgent} icon={<AlertTriangle className="size-4" />} tone={urgent ? 'bad' : 'ok'} hint="Critical & high priority"
                onClick={() => document.getElementById('worklist')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
            </div>
          </section>

          {/* Financial KPIs (finance.view only) */}
          {fin && (
            <section aria-label="Money at a glance">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">Money</h2>
                <span className="text-xs text-muted">All figures in {ccy}</span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                <StatCard label="Owed by customers" value={money(fin.outstandingBalances, ccy, { compact: true })} icon={<Wallet className="size-4" />} to="/finance/invoices" hint={`${fin.outstandingInvoices} unpaid invoice${fin.outstandingInvoices === 1 ? '' : 's'}`} />
                <StatCard label="Customer payments due (7d)" value={money(fin.paymentsDue, ccy, { compact: true })} icon={<CalendarClock className="size-4" />} to="/finance/invoices" tone={fin.paymentsDueCount ? 'warn' : 'default'} hint={`${fin.paymentsDueCount} invoice${fin.paymentsDueCount === 1 ? '' : 's'} due or overdue`} />
                <StatCard label="Supplier payments due (7d)" value={money(fin.supplierPaymentsDue, ccy, { compact: true })} icon={<Truck className="size-4" />} to="/finance/suppliers" tone={fin.supplierPaymentsDueCount ? 'warn' : 'default'} hint={`${fin.supplierPaymentsDueCount} confirmed cost${fin.supplierPaymentsDueCount === 1 ? '' : 's'}`} />
                <StatCard label="Cash collected this month" value={money(fin.collectedThisMonth, ccy, { compact: true })} icon={<Banknote className="size-4" />} to="/finance/payments" tone="ok" hint={`Invoiced ${money(fin.invoicedThisMonth, ccy, { compact: true })}`} />
                <StatCard label="Revenue at risk" value={money(fin.revenueAtRisk, ccy, { compact: true })} icon={<TrendingUp className="size-4" />} tone={Number(fin.revenueAtRisk) > 0 ? 'risk' : 'ok'} hint="From open revenue issues"
                  onClick={() => document.getElementById('worklist')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
                <StatCard label="Expected profit, open bookings" value={money(fin.expectedProfitOpenBookings, ccy, { compact: true })} icon={<PiggyBank className="size-4" />} to="/reports/profitability"
                  hint={fin.profitNotCalculableBookings ? `${fin.profitNotCalculableBookings} booking${fin.profitNotCalculableBookings === 1 ? '' : 's'} not calculable` : `Across ${fin.profitCalculableBookings} bookings`}
                  tone={fin.profitNotCalculableBookings ? 'warn' : 'default'} />
              </div>
              {fin.profitNotCalculableBookings > 0 && (
                <p className="mt-2 text-xs text-muted">
                  Expected profit covers {fin.profitCalculableBookings} booking{fin.profitCalculableBookings === 1 ? '' : 's'} with recorded supplier costs. {fin.profitNotCalculableBookings} more {fin.profitNotCalculableBookings === 1 ? 'has' : 'have'} no supplier cost yet, so their profit is not calculated rather than guessed.
                </p>
              )}
            </section>
          )}

          {/* Main grid: worklist + context */}
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="space-y-5 lg:col-span-2">
              <div id="worklist" className="scroll-mt-4">
                <PriorityWorklist filters={query} />
              </div>
              {fin && <RevenueTrend fin={fin} />}
              <Card>
                <CardHeader title="Team workload" description="Open work per employee. Overdue tasks are highlighted."
                  actions={can('team.view') ? <Link to="/team?tab=workload" className="text-xs font-medium text-brand-700 hover:underline">Team</Link> : undefined} />
                <WorkloadTable rows={d.workload} />
              </Card>
            </div>
            <div className="space-y-5">
              <HealthPanel health={d.health} />
              <DeparturesPanel rows={d.departures} />
              <VisaPanel rows={d.visaDeadlines} />
              <ActivityFeed rows={d.recentActivity} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}

function Headline({ urgent, overdueTasks, revenueAtRisk, ccy, blocked }: { urgent: number; overdueTasks: number; revenueAtRisk?: string; ccy: string; blocked: number }) {
  const risk = Number(revenueAtRisk ?? 0);
  const calm = !urgent && !overdueTasks && !blocked && risk <= 0;
  const parts: string[] = [];
  if (urgent) parts.push(`${urgent} urgent issue${urgent === 1 ? '' : 's'}`);
  if (blocked) parts.push(`${blocked} blocked booking${blocked === 1 ? '' : 's'}`);
  if (overdueTasks) parts.push(`${overdueTasks} overdue task${overdueTasks === 1 ? '' : 's'}`);
  if (risk > 0) parts.push(`${money(risk, ccy, { compact: true })} revenue at risk`);
  return (
    <div className={cx('flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-3.5', calm ? 'border-green-200 bg-ok-bg' : 'border-orange-200 bg-risk-bg')}>
      <div className="flex min-w-0 items-center gap-3">
        <span className={cx('flex size-9 shrink-0 items-center justify-center rounded-full', calm ? 'bg-green-100 text-ok' : 'bg-orange-100 text-risk')}>
          {calm ? <CheckCircle2 className="size-4.5" /> : <AlertTriangle className="size-4.5" />}
        </span>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink">{calm ? 'Everything is on track' : `Needs attention: ${parts.join(' · ')}`}</div>
          <div className="text-xs text-body">{calm ? 'No urgent issues, overdue tasks or blocked bookings right now.' : 'Start with the priority worklist below — the most urgent items are at the top.'}</div>
        </div>
      </div>
      {!calm && (
        <Button size="sm" variant="secondary" onClick={() => document.getElementById('worklist')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Go to worklist</Button>
      )}
    </div>
  );
}
