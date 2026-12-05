import { Check, Minus, Pencil, Plus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, DataTable, DetailList, EmptyState, ErrorState, HealthBadge, Loading, Money, PageHeader, StatCard } from '@/components/ui';
import { useCan } from '@/lib/auth';
import { fmtDate, personName } from '@/lib/format';
import { useApi, useMembers } from '@/lib/hooks';
import { PaymentBadge, StageBadge } from '../bookings/shared';
import { PackageFormModal, PackageStatusBadge } from './PackageFormModal';
import { CapacityBar } from './ToursPage';

export default function TourPackagePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const can = useCan();
  const { nameOf } = useMembers();
  const { data: p, isLoading, error, refetch } = useApi<any>(`/tour-packages/${id}`);
  const suppliers = useApi<any[]>(p?.supplierId && can('finance.view') ? '/suppliers' : null, undefined, { staleTime: 60_000 });
  const [editing, setEditing] = useState(false);
  const [showCancelled, setShowCancelled] = useState(false);
  if (isLoading) return <Loading label="Loading package…" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!p) return <EmptyState title="Package not found" />;

  const links: any[] = p.bookings ?? [];
  const liveLinks = links.filter((t) => t.booking.lifecycleStatus !== 'CANCELLED');
  const manifest = (showCancelled ? links : liveLinks).flatMap((t) => (t.booking.travellers.length ? t.booking.travellers : [null]).map((tr: any, i: number) => ({ key: `${t.bookingId}-${tr?.id ?? i}`, tr, booking: t.booking })));
  const itinerary: any[] = Array.isArray(p.itinerary) ? p.itinerary : [];
  const full = p.placesLeft != null && p.placesLeft <= 0;
  const canBook = can('bookings.manage') && p.status === 'PUBLISHED' && !full;
  const supplierName = suppliers.data?.find((s) => s.id === p.supplierId)?.name;

  return (
    <div>
      <PageHeader back={{ to: '/tours', label: 'Tours' }} title={<span className="flex flex-wrap items-center gap-2">{p.name}<PackageStatusBadge status={p.status} /></span>}
        description={`${p.code} · ${p.destination} · ${p.durationDays} days`}
        actions={<>
          {can('tours.manage') && <Button icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Edit package</Button>}
          {can('bookings.manage') && <Button variant="primary" icon={<Plus className="size-4" />} disabled={!canBook} title={!canBook ? (full ? 'Package is full' : 'Only packages open for booking can be booked') : undefined}
            onClick={() => navigate(`/bookings/new?type=TOUR&packageId=${p.id}`)}>Add booking</Button>}
        </>} />

      {full && <Alert tone="warn" className="mb-4" title="This package is full">All {p.capacity} places are booked. Increase capacity to accept more participants.</Alert>}
      {p.status !== 'PUBLISHED' && !full && <Alert tone="info" className="mb-4">This package is {p.status === 'DRAFT' ? 'a draft' : p.status.toLowerCase()} — set it to “Open for booking” to add bookings.</Alert>}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Price per person" value={<Money value={p.pricePerPerson} currency={p.currency} />} hint={can('finance.view') && p.costPerPerson != null ? <>Est. cost <Money value={p.costPerPerson} currency={p.currency} /> pp</> : undefined} />
        <StatCard label="Participants booked" value={p.participantsBooked} hint={`${liveLinks.length} booking${liveLinks.length === 1 ? '' : 's'}`} icon={<Users className="size-4" />} />
        <StatCard label="Places left" value={p.placesLeft ?? 'Unlimited'} tone={p.placesLeft != null && p.placesLeft <= 0 ? 'bad' : p.placesLeft != null && p.placesLeft < 5 ? 'warn' : 'default'} hint={p.capacity != null ? `of ${p.capacity}` : undefined} />
        {can('finance.view') && <StatCard label="Revenue booked" value={<Money value={p.bookedRevenue} currency={p.currency} />} hint="Selling price of active bookings" />}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="Details" />
            <CardBody className="space-y-4">
              {p.description && <p className="text-sm text-body">{p.description}</p>}
              <DetailList items={[
                { label: 'Dates', value: p.startDate ? `${fmtDate(p.startDate)} – ${fmtDate(p.endDate)}` : 'Flexible' },
                { label: 'Duration', value: `${p.durationDays} days` },
                { label: 'Accommodation', value: p.accommodation },
                { label: 'Coordinator', value: p.coordinatorId ? nameOf(p.coordinatorId) : '—' },
                { label: 'Main supplier', value: supplierName ? <Link className="text-brand-700 hover:underline" to={`/finance/suppliers/${p.supplierId}`}>{supplierName}</Link> : p.supplierId ? 'Recorded' : '—' },
              ]} />
              <CapacityBar booked={p.participantsBooked} capacity={p.capacity} />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Participant manifest" description="Everyone booked on this package, across all bookings" actions={links.length !== liveLinks.length && <Checkbox label="Show cancelled" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />} />
            <DataTable rows={manifest} rowKey={(r) => r.key} onRowClick={(r) => navigate(`/bookings/${r.booking.id}`)}
              empty={<EmptyState icon={<Users className="size-5" />} title="No participants yet" description="Bookings on this package and their participants will appear here." />}
              columns={[
                { key: 'n', header: 'Participant', cell: (r) => r.tr ? <div><span className="text-ink">{r.tr.title ? `${r.tr.title} ` : ''}{r.tr.firstName} {r.tr.lastName}</span>{r.tr.isLead && <Badge className="ml-1.5">Lead</Badge>}{r.tr.type !== 'ADULT' && <span className="ml-1.5 text-xs text-muted">{r.tr.type.toLowerCase()}</span>}</div> : <span className="text-faint">Names not recorded</span> },
                { key: 'pp', header: 'Passport', hideOnMobile: true, cell: (r) => r.tr?.passportNumber ? <span className="font-mono text-xs">{r.tr.passportNumber}{r.tr.passportExpiry ? <span className="ml-1 text-muted">exp {fmtDate(r.tr.passportExpiry)}</span> : null}</span> : <span className="text-faint">—</span> },
                { key: 'b', header: 'Booking', cell: (r) => <div><div className="text-ink">{r.booking.reference}</div><div className="text-xs text-muted">{personName(r.booking.customer)}</div></div> },
                { key: 's', header: 'Stage', cell: (r) => r.booking.lifecycleStatus === 'CANCELLED' ? <Badge>Cancelled</Badge> : <StageBadge type="TOUR" stageKey={r.booking.serviceStatus} /> },
                { key: 'pay', header: 'Payment', cell: (r) => <PaymentBadge status={r.booking.paymentStatus} /> },
                { key: 'h', header: 'Health', hideOnMobile: true, cell: (r) => <HealthBadge state={r.booking.healthState} /> },
              ]} />
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Itinerary" />
            <CardBody>
              {!itinerary.length ? <p className="text-sm text-muted">No itinerary yet.</p> : (
                <ol className="space-y-3">{itinerary.map((d) => (
                  <li key={d.day} className="flex gap-3"><span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{d.day}</span>
                    <div><div className="text-sm font-medium text-ink">{d.title}</div>{d.description && <div className="text-xs text-muted">{d.description}</div>}</div></li>
                ))}</ol>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="What's included" />
            <CardBody className="space-y-3">
              {!p.inclusions?.length && !p.exclusions?.length && <p className="text-sm text-muted">Not specified.</p>}
              {p.inclusions?.length > 0 && <ul className="space-y-1">{p.inclusions.map((x: string) => <li key={x} className="flex gap-2 text-sm text-body"><Check className="mt-0.5 size-4 shrink-0 text-ok" />{x}</li>)}</ul>}
              {p.exclusions?.length > 0 && <div><div className="mb-1 text-xs font-medium text-muted">Not included</div><ul className="space-y-1">{p.exclusions.map((x: string) => <li key={x} className="flex gap-2 text-sm text-muted"><Minus className="mt-0.5 size-4 shrink-0" />{x}</li>)}</ul></div>}
            </CardBody>
          </Card>
        </div>
      </div>
      {editing && <PackageFormModal pkg={p} onClose={() => setEditing(false)} />}
    </div>
  );
}
