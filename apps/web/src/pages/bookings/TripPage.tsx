import { Luggage } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Badge, Card, CardBody, CardHeader, DetailList, EmptyState, ErrorState, HealthBadge, Loading, Money, PageHeader } from '@/components/ui';
import { fmtDate, personName } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { NewBookingMenu, PaymentBadge, ServiceBadge, StageBadge } from './shared';

export default function TripPage() {
  const { id } = useParams();
  const { data: t, isLoading, error, refetch } = useApi<any>(`/trips/${id}`);
  if (isLoading) return <Loading label="Loading trip…" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!t) return <EmptyState title="Trip not found" />;

  const bookings = [...(t.bookings ?? [])].sort((a: any, c: any) => (a.startDate ?? '9').localeCompare(c.startDate ?? '9'));
  const live = bookings.filter((b: any) => b.lifecycleStatus !== 'CANCELLED');
  // Display-only per-currency totals (never mixed across currencies).
  const totals = live.reduce((acc: Record<string, number>, b: any) => ({ ...acc, [b.currency]: (acc[b.currency] ?? 0) + Number(b.sellingPrice) }), {});
  const query = `customerId=${t.customerId}&tripId=${t.id}`;

  return (
    <div>
      <PageHeader back={{ to: `/customers/${t.customerId}`, label: personName(t.customer) }}
        title={<span className="flex flex-wrap items-center gap-2">{t.name}<Badge tone="brand">{t.reference}</Badge></span>}
        description="A trip groups every service booked for one journey."
        actions={<NewBookingMenu query={query} label="Add booking to trip" />} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Trip" />
          <CardBody>
            <DetailList items={[
              { label: 'Customer', value: <Link to={`/customers/${t.customerId}`} className="text-brand-700 hover:underline">{personName(t.customer)}</Link> },
              { label: 'Contact', value: [t.customer?.phone, t.customer?.email].filter(Boolean).join(' · ') || '—' },
              { label: 'Destination', value: t.destination },
              { label: 'Dates', value: t.startDate ? `${fmtDate(t.startDate)}${t.endDate ? ` – ${fmtDate(t.endDate)}` : ''}` : '—' },
              { label: 'Notes', value: t.notes, hidden: !t.notes },
            ]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Combined selling price" description={live.length !== bookings.length ? 'Excludes cancelled bookings' : `${live.length} booking${live.length === 1 ? '' : 's'}`} />
          <CardBody className="space-y-1.5">
            {!Object.keys(totals).length ? <p className="text-sm text-muted">No active bookings.</p> : Object.entries(totals).map(([ccy, v]) => (
              <div key={ccy} className="flex items-baseline justify-between"><span className="text-sm text-muted">{ccy}</span><Money value={v as number} currency={ccy} className="text-lg font-semibold text-ink" /></div>
            ))}
            {Object.keys(totals).length > 1 && <p className="text-xs text-muted">Shown per currency — amounts in different currencies are not added together.</p>}
          </CardBody>
        </Card>
      </div>

      <h2 className="mb-3 mt-6 text-sm font-semibold text-ink">Bookings in this trip</h2>
      {!bookings.length ? (
        <Card><EmptyState icon={<Luggage className="size-5" />} title="No bookings in this trip yet" description="Add the flight, visa, tour or other services for this journey." action={<NewBookingMenu query={query} label="Add booking" />} /></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {bookings.map((b: any) => (
            <Link key={b.id} to={`/bookings/${b.id}`} className={`block rounded-xl border border-line bg-surface p-4 shadow-card transition-colors hover:border-brand-300 ${b.lifecycleStatus === 'CANCELLED' ? 'opacity-60' : ''}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-muted">{b.reference}</div>
                  <div className="truncate text-sm font-semibold text-ink" title={b.title}>{b.title}</div>
                </div>
                <ServiceBadge type={b.serviceType} />
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <HealthBadge state={b.healthState} />
                <StageBadge type={b.serviceType} stageKey={b.serviceStatus} />
                <PaymentBadge status={b.paymentStatus} />
                {b.lifecycleStatus === 'CANCELLED' && <Badge>Cancelled</Badge>}
                {b.lifecycleStatus === 'DRAFT' && <Badge>Draft</Badge>}
              </div>
              <div className="mt-3 flex items-baseline justify-between text-sm">
                <span className="text-muted">{fmtDate(b.startDate)}</span>
                <Money value={b.sellingPrice} currency={b.currency} className="font-medium text-ink" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
