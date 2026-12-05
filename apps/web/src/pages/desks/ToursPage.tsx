import { CalendarDays, MapPin, Pencil, Plus, TreePalm, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, DataTable, EmptyState, ErrorState, HealthBadge, IconButton, Loading, Money, PageHeader, Pagination, Select, Tabs } from '@/components/ui';
import { useCan } from '@/lib/auth';
import { fmtDate, personName } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { NewBookingMenu, PaymentBadge, StageBadge } from '../bookings/shared';
import { PACKAGE_STATUS, PackageFormModal, PackageStatusBadge } from './PackageFormModal';

export function CapacityBar({ booked, capacity }: { booked: number; capacity: number | null }) {
  if (capacity == null) return <div className="text-xs text-muted">{booked} booked · no capacity limit</div>;
  const pct = Math.min(100, (booked / Math.max(1, capacity)) * 100);
  const left = capacity - booked;
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-subtle" role="progressbar" aria-valuemin={0} aria-valuemax={capacity} aria-valuenow={booked} aria-label="Places booked">
        <div className={`h-full rounded-full ${left <= 0 ? 'bg-bad' : pct >= 80 ? 'bg-warn' : 'bg-brand-500'}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-xs"><span className="text-muted">{booked} of {capacity} booked</span><span className={left <= 0 ? 'font-medium text-bad' : left < 5 ? 'font-medium text-warn' : 'text-muted'}>{left <= 0 ? 'Full' : `${left} place${left === 1 ? '' : 's'} left`}</span></div>
    </div>
  );
}

export default function ToursPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const can = useCan();
  const tab = params.get('tab') === 'bookings' ? 'bookings' : 'packages';
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<any | 'new' | null>(null);
  const [page, setPage] = useState(1);
  const packages = useApi<any[]>(tab === 'packages' ? '/tour-packages' : null, { status: status || undefined });
  const bookings = useApi<any>(tab === 'bookings' ? '/bookings' : null, { serviceType: 'TOUR', sort: 'departure', page, pageSize: 25 });

  return (
    <div>
      <PageHeader title="Tours" description="Group packages with capacity, plus every tour booking."
        actions={<>
          {can('tours.manage') && <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>New package</Button>}
          <NewBookingMenu />
        </>} />
      <Tabs className="mb-4" value={tab} onChange={(v) => setParams(v === 'packages' ? {} : { tab: v }, { replace: true })} tabs={[{ value: 'packages', label: 'Packages' }, { value: 'bookings', label: 'Tour bookings' }]} />

      {tab === 'packages' ? (
        <>
          <div className="mb-3 flex justify-end">
            <Select aria-label="Package status" className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={Object.entries(PACKAGE_STATUS).map(([value, s]) => ({ value, label: s.label }))} />
          </div>
          {packages.error ? <Card><ErrorState error={packages.error} onRetry={() => packages.refetch()} /></Card> : packages.isLoading ? <Loading /> : !packages.data?.length ? (
            <Card><EmptyState icon={<TreePalm className="size-5" />} title={status ? 'No packages with this status' : 'No tour packages yet'} description="Packages let you sell group tours with a fixed price, dates and capacity."
              action={can('tours.manage') && !status && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>Create a package</Button>} /></Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {packages.data.map((p) => (
                <div key={p.id} className="relative flex flex-col rounded-xl border border-line bg-surface p-4 shadow-card transition-colors hover:border-brand-300">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-muted">{p.code}</div>
                      <Link to={`/tours/packages/${p.id}`} className="block truncate text-base font-semibold text-ink after:absolute after:inset-0 hover:text-brand-700">{p.name}</Link>
                    </div>
                    <div className="relative z-10 flex items-center gap-1">
                      <PackageStatusBadge status={p.status} />
                      {can('tours.manage') && <IconButton label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil className="size-4" /></IconButton>}
                    </div>
                  </div>
                  <div className="mt-2 space-y-1 text-sm text-body">
                    <div className="flex items-center gap-1.5"><MapPin className="size-3.5 text-faint" />{p.destination}</div>
                    <div className="flex items-center gap-1.5"><CalendarDays className="size-3.5 text-faint" />{p.startDate ? `${fmtDate(p.startDate)} – ${fmtDate(p.endDate)}` : 'Flexible dates'} · {p.durationDays} days</div>
                    <div className="flex items-center gap-1.5"><Users className="size-3.5 text-faint" />{p.bookingsCount} booking{p.bookingsCount === 1 ? '' : 's'}</div>
                  </div>
                  <div className="mt-3 text-lg font-semibold text-ink"><Money value={p.pricePerPerson} currency={p.currency} /> <span className="text-xs font-normal text-muted">per person</span></div>
                  <div className="mt-auto pt-3"><CapacityBar booked={p.participantsBooked} capacity={p.capacity} /></div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <Card>
          {bookings.error ? <ErrorState error={bookings.error} onRetry={() => bookings.refetch()} /> : (
            <>
              <DataTable rows={bookings.data?.items} loading={bookings.isLoading} rowKey={(b: any) => b.id} onRowClick={(b: any) => navigate(`/bookings/${b.id}`)}
                empty={<EmptyState icon={<TreePalm className="size-5" />} title="No tour bookings yet" description="Book customers onto a package or create a custom tour." action={<NewBookingMenu />} />}
                columns={[
                  { key: 'ref', header: 'Booking', cell: (b: any) => <div><div className="font-medium text-ink">{b.reference}</div><div className="max-w-56 truncate text-xs text-muted">{b.tour?.package?.name ?? b.title}</div></div> },
                  { key: 'cust', header: 'Customer', cell: (b: any) => personName(b.customer) },
                  { key: 'dest', header: 'Destination', hideOnMobile: true, cell: (b: any) => b.tour?.destination ?? '—' },
                  { key: 'dep', header: 'Departure', cell: (b: any) => <span className="whitespace-nowrap">{fmtDate(b.tour?.departureDate ?? b.startDate)}</span> },
                  { key: 'pax', header: 'Participants', align: 'center', cell: (b: any) => b.tour?.participants ?? b._count?.travellers },
                  { key: 'stage', header: 'Stage', cell: (b: any) => <StageBadge type="TOUR" stageKey={b.serviceStatus} /> },
                  { key: 'pay', header: 'Payment', cell: (b: any) => <PaymentBadge status={b.paymentStatus} /> },
                  { key: 'health', header: 'Health', cell: (b: any) => <HealthBadge state={b.healthState} /> },
                ]} />
              {bookings.data && bookings.data.total > 0 && <Pagination page={bookings.data.page} pages={bookings.data.pages} total={bookings.data.total} onChange={setPage} />}
            </>
          )}
        </Card>
      )}

      {editing && <PackageFormModal pkg={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={(p) => editing === 'new' && p?.id && navigate(`/tours/packages/${p.id}`)} />}
    </div>
  );
}
