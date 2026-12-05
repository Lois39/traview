import { Briefcase, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Badge, Button, Card, Checkbox, DataTable, EmptyState, ErrorState, HEALTH, HealthBadge, Input, PageHeader, Pagination, Select, type Column } from '@/components/ui';
import { fmtDate, personName, SERVICE_LABEL } from '@/lib/format';
import { useApi, useMembers } from '@/lib/hooks';
import { departureOf, NewBookingMenu, PAYMENT_LABEL, PaymentBadge, routeOf, ServiceBadge, StageBadge } from './shared';

const FILTER_KEYS = ['q', 'serviceType', 'healthState', 'paymentStatus', 'assignedToId', 'departureFrom', 'departureTo', 'includeClosed', 'sort'];

export default function BookingsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { members } = useMembers();
  const get = (k: string) => params.get(k) ?? '';
  const q = get('q');
  const page = Number(params.get('page') ?? 1) || 1;

  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    if (text === q) return;
    const t = setTimeout(() => update({ q: text.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const query = {
    q: q || undefined, serviceType: get('serviceType') || undefined, healthState: get('healthState') || undefined, paymentStatus: get('paymentStatus') || undefined,
    assignedToId: get('assignedToId') || undefined, departureFrom: get('departureFrom') || undefined,
    departureTo: get('departureTo') ? `${get('departureTo')}T23:59:59` : undefined, includeClosed: get('includeClosed') === 'true' ? 'true' : undefined,
    sort: get('sort') || undefined, page, pageSize: 25,
  };
  const { data, isLoading, error, refetch, isFetching } = useApi<any>('/bookings', query);
  const filtered = FILTER_KEYS.some((k) => k !== 'sort' && params.get(k));

  const columns: Column<any>[] = [
    {
      key: 'ref', header: 'Booking',
      cell: (b) => (
        <div className="min-w-0 max-w-72">
          <Link to={`/bookings/${b.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:text-brand-700 hover:underline">{b.reference}</Link>
          {b.lifecycleStatus === 'DRAFT' && <Badge className="ml-1.5">Draft</Badge>}
          {b.lifecycleStatus === 'CANCELLED' && <Badge className="ml-1.5">Cancelled</Badge>}
          <div className="truncate text-xs text-muted" title={b.title}>{b.title}{b.serviceType === 'FLIGHT' && routeOf(b.segments) && !b.title.includes('→') ? ` · ${routeOf(b.segments)}` : ''}</div>
        </div>
      ),
    },
    { key: 'customer', header: 'Customer', cell: (b) => <span className="text-body">{personName(b.customer)}</span> },
    { key: 'service', header: 'Service', cell: (b) => <ServiceBadge type={b.serviceType} /> },
    { key: 'stage', header: 'Stage', cell: (b) => <StageBadge type={b.serviceType} stageKey={b.serviceStatus} /> },
    { key: 'dep', header: 'Departure', hideOnMobile: true, cell: (b) => <span className="tabular whitespace-nowrap">{fmtDate(departureOf(b))}</span> },
    { key: 'pay', header: 'Payment', cell: (b) => <PaymentBadge status={b.paymentStatus} /> },
    { key: 'health', header: 'Health', cell: (b) => <HealthBadge state={b.healthState} /> },
    { key: 'issues', header: 'Issues', align: 'center', cell: (b) => b._count?.issues ? <Badge tone="warn">{b._count.issues}</Badge> : <span className="text-faint">0</span> },
    { key: 'assignee', header: 'Assigned to', hideOnMobile: true, cell: (b) => b.assignedTo ? `${b.assignedTo.firstName} ${b.assignedTo.lastName}` : <span className="text-faint">Unassigned</span> },
  ];

  return (
    <div>
      <PageHeader title="Bookings" description="Every flight, visa, tour and other service — each with its own workflow, payment, supplier and document status." actions={<NewBookingMenu />} />
      <Card>
        <div className="space-y-3 border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-56 flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
              <Input aria-label="Search bookings" className="pl-9" placeholder="Search reference, title, PNR, customer, traveller or ticket number…" value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            <Select aria-label="Sort" className="w-auto" value={get('sort')} onChange={(e) => update({ sort: e.target.value || null })}
              options={[{ value: '', label: 'Newest first' }, { value: 'departure', label: 'Departure date' }, { value: 'health', label: 'Most at risk first' }]} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            <Select aria-label="Service type" value={get('serviceType')} onChange={(e) => update({ serviceType: e.target.value || null })} placeholder="All services"
              options={Object.entries(SERVICE_LABEL).map(([value, label]) => ({ value, label }))} />
            <Select aria-label="Health" value={get('healthState')} onChange={(e) => update({ healthState: e.target.value || null })} placeholder="Any health"
              options={Object.entries(HEALTH).map(([value, h]) => ({ value, label: h.label }))} />
            <Select aria-label="Payment status" value={get('paymentStatus')} onChange={(e) => update({ paymentStatus: e.target.value || null })} placeholder="Any payment status"
              options={Object.entries(PAYMENT_LABEL).map(([value, label]) => ({ value, label }))} />
            <Select aria-label="Assigned to" value={get('assignedToId')} onChange={(e) => update({ assignedToId: e.target.value || null })} placeholder="Anyone">
              <option value="unassigned">Unassigned</option>
              {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
            </Select>
            <label className="flex items-center gap-1.5 text-xs text-muted">From<Input type="date" aria-label="Departure from" value={get('departureFrom')} onChange={(e) => update({ departureFrom: e.target.value || null })} /></label>
            <label className="flex items-center gap-1.5 text-xs text-muted">To<Input type="date" aria-label="Departure to" value={get('departureTo')} onChange={(e) => update({ departureTo: e.target.value || null })} /></label>
            <div className="flex items-center justify-between gap-2">
              <Checkbox label="Include cancelled" checked={get('includeClosed') === 'true'} onChange={(e) => update({ includeClosed: e.target.checked ? 'true' : null })} />
              {filtered && <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => { setText(''); setParams(get('sort') ? { sort: get('sort') } : {}, { replace: true }); }}>Clear</Button>}
            </div>
          </div>
        </div>
        {error ? <ErrorState error={error} onRetry={() => refetch()} /> : (
          <>
            <div className={isFetching && !isLoading ? 'opacity-70 transition-opacity' : undefined}>
              <DataTable columns={columns} rows={data?.items} rowKey={(b) => b.id} loading={isLoading} onRowClick={(b) => navigate(`/bookings/${b.id}`)}
                empty={filtered ? (
                  <EmptyState icon={<Search className="size-5" />} title="No bookings match your filters" description="Try another search or clear the filters." action={<Button size="sm" onClick={() => { setText(''); setParams({}, { replace: true }); }}>Clear filters</Button>} />
                ) : (
                  <EmptyState icon={<Briefcase className="size-5" />} title="No bookings yet" description="Create a booking from an accepted quotation, or start one directly for a customer." action={<NewBookingMenu />} />
                )} />
            </div>
            {data && data.total > 0 && <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(p) => update({ page: String(p) })} />}
          </>
        )}
      </Card>
    </div>
  );
}
