import { Plane, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Badge, Card, DataTable, EmptyState, ErrorState, HealthBadge, Input, PageHeader, Pagination, Segmented, StatusBadge, Tabs, type Column } from '@/components/ui';
import { fmtDateTime, personName, relative } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { departureOf, NewBookingMenu, PaymentBadge, routeOf, StageBadge, TICKET_LABEL, useDebounced } from '../bookings/shared';

const DAY = 86_400_000;

export default function FlightDeskPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = params.get('tab') ?? 'upcoming';
  const days = params.get('days') === '30' ? 30 : 14;
  const page = Number(params.get('page') ?? 1) || 1;
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const set = (patch: Record<string, string | null>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k); if (!('page' in patch)) n.delete('page'); setParams(n, { replace: true }); };

  // Stable window per render cycle (minute resolution keeps the query key steady).
  const now = useMemo(() => new Date(Math.floor(Date.now() / 60_000) * 60_000), []);
  const base = { serviceType: 'FLIGHT', sort: 'departure', q: q.trim() || undefined };
  const upcoming = useApi<any>('/bookings', { ...base, departureFrom: now.toISOString(), departureTo: new Date(now.getTime() + days * DAY).toISOString(), pageSize: 100 });
  const pending = useApi<any>('/bookings', { ...base, serviceStatus: 'PENDING_RESERVATION', pageSize: 100 });
  const onHold = useApi<any>('/bookings', { ...base, serviceStatus: 'ON_HOLD', pageSize: 100 });
  const confirmed = useApi<any>('/bookings', { ...base, serviceStatus: 'CONFIRMED', pageSize: 100 });
  const all = useApi<any>(tab === 'all' ? '/bookings' : null, { ...base, page, pageSize: 25 });

  const awaitingConfirmation = useMemo(() => [...(pending.data?.items ?? []), ...(onHold.data?.items ?? [])].sort((a, b) => (departureOf(a) ?? '9').localeCompare(departureOf(b) ?? '9')), [pending.data, onHold.data]);
  const awaitingTicketing = useMemo(() => (confirmed.data?.items ?? []).filter((b: any) => b.flight?.ticketStatus !== 'ISSUED'), [confirmed.data]);

  const current = tab === 'upcoming' ? upcoming : tab === 'confirmation' ? (pending.isLoading ? pending : onHold) : tab === 'ticketing' ? confirmed : all;
  const rows = tab === 'upcoming' ? upcoming.data?.items : tab === 'confirmation' ? awaitingConfirmation : tab === 'ticketing' ? awaitingTicketing : all.data?.items;
  const loading = tab === 'confirmation' ? pending.isLoading || onHold.isLoading : current.isLoading;

  const columns: Column<any>[] = [
    {
      key: 'dep', header: 'Departure', cell: (b) => {
        const d = departureOf(b);
        const soon = d && new Date(d).getTime() - Date.now() < 2 * DAY && new Date(d).getTime() > Date.now();
        return <div className="whitespace-nowrap"><div className={soon ? 'font-medium text-risk' : 'text-ink'}>{fmtDateTime(d)}</div><div className="text-xs text-muted">{d ? relative(d) : 'No date'}</div></div>;
      },
    },
    { key: 'route', header: 'Route', cell: (b) => <div><div className="font-medium text-ink">{routeOf(b.segments) ?? <span className="text-faint">No segments</span>}</div><div className="text-xs text-muted">{b.reference}</div></div> },
    { key: 'pnr', header: 'PNR', cell: (b) => b.flight?.pnr ? <span className="font-mono text-ink">{b.flight.pnr}</span> : <Badge tone="warn">None</Badge> },
    { key: 'airline', header: 'Airline', hideOnMobile: true, cell: (b) => b.flight?.airline ?? <span className="text-faint">—</span> },
    { key: 'pax', header: 'Pax', align: 'center', cell: (b) => <span className="tabular">{b._count?.travellers ?? 0}</span> },
    { key: 'customer', header: 'Customer', cell: (b) => personName(b.customer) },
    ...(tab === 'ticketing' ? [{
      key: 'deadline', header: 'Ticketing deadline', cell: (b: any) => {
        const d = b.flight?.ticketingDeadline ?? b.deadline;
        if (!d) return <span className="text-faint">Not set</span>;
        const late = new Date(d) < new Date(), soon = new Date(d).getTime() - Date.now() < DAY;
        return <div className="whitespace-nowrap"><div className={late ? 'font-medium text-bad' : soon ? 'font-medium text-risk' : 'text-ink'}>{fmtDateTime(d)}</div><div className="text-xs text-muted">{late ? 'Passed ' : ''}{relative(d)}</div></div>;
      },
    }] : [{ key: 'stage', header: 'Stage', cell: (b: any) => <StageBadge type="FLIGHT" stageKey={b.serviceStatus} /> }]),
    { key: 'pay', header: 'Payment', cell: (b) => <PaymentBadge status={b.paymentStatus} /> },
    { key: 'ticket', header: 'Ticket', cell: (b) => <StatusBadge status={b.flight?.ticketStatus === 'ISSUED' ? 'ISSUED' : 'PENDING'} label={TICKET_LABEL[b.flight?.ticketStatus ?? 'NOT_ISSUED']} /> },
    { key: 'health', header: 'Health', cell: (b) => <HealthBadge state={b.healthState} /> },
  ];

  const err = tab === 'confirmation' ? pending.error ?? onHold.error : current.error;
  const empty: Record<string, { title: string; description: string }> = {
    upcoming: { title: `No departures in the next ${days} days`, description: 'Flights departing soon will appear here, earliest first.' },
    confirmation: { title: 'Nothing awaiting confirmation', description: 'Every flight booking has a confirmed reservation.' },
    ticketing: { title: 'No confirmed flights awaiting tickets', description: 'Confirmed reservations without issued tickets appear here with their ticketing deadline.' },
    all: { title: 'No flight bookings', description: 'Create a flight booking to start tracking reservations and tickets.' },
  };

  return (
    <div>
      <PageHeader title="Flight desk" description="Reservations, confirmations and ticketing for every flight booking — earliest departure first." actions={<NewBookingMenu />} />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-2">
          <Tabs className="flex-1 border-b-0" value={tab} onChange={(v) => set({ tab: v === 'upcoming' ? null : v })} tabs={[
            { value: 'upcoming', label: 'Upcoming departures', count: upcoming.data?.total },
            { value: 'confirmation', label: 'Awaiting confirmation', count: awaitingConfirmation.length },
            { value: 'ticketing', label: 'Awaiting ticketing', count: awaitingTicketing.length },
            { value: 'all', label: 'All flights' },
          ]} />
        </div>
        <div className="flex flex-wrap items-center gap-3 border-y border-line px-4 py-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
            <Input aria-label="Search flights" className="pl-9" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search PNR, reference, customer, passenger or ticket number…" />
          </div>
          {tab === 'upcoming' && <Segmented value={String(days)} onChange={(v) => set({ days: v === '14' ? null : v })} options={[{ value: '14', label: 'Next 14 days' }, { value: '30', label: 'Next 30 days' }]} />}
        </div>
        {err ? <ErrorState error={err} onRetry={() => current.refetch()} /> : (
          <>
            <DataTable columns={columns} rows={rows} rowKey={(b) => b.id} loading={loading} onRowClick={(b) => navigate(`/bookings/${b.id}`)}
              empty={<EmptyState icon={<Plane className="size-5" />} title={empty[tab]?.title ?? 'Nothing here'} description={empty[tab]?.description} />} />
            {tab === 'all' && all.data && all.data.total > 0 && <Pagination page={all.data.page} pages={all.data.pages} total={all.data.total} onChange={(p) => set({ page: String(p) })} />}
          </>
        )}
      </Card>
    </div>
  );
}
