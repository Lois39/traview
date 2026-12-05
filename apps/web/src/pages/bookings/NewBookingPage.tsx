import { Info, Plane, Stamp, TreePalm, FileText } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CustomerPicker, MemberSelect, type CustomerLite } from '@/components/pickers';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, cx, Field, Input, Loading, PageHeader, Select, Textarea } from '@/components/ui';
import { ApiError, post } from '@/lib/api';
import { useAuth, useCan } from '@/lib/auth';
import { fmtDate, money, personName, SERVICE_LABEL } from '@/lib/format';
import { useApi, useInvalidate } from '@/lib/hooks';
import {
  CurrencyRate, emptyItem, emptySegment, emptyTraveller, errorMap, incompleteSegment, ItemsEditor, itemsPayload, segmentsPayload, SegmentsEditor,
  SERVICE_TYPES, travellersPayload, TravellersEditor, useReportingCurrency, type ItemDraft, type SegmentDraft, type ServiceType, type TravellerDraft,
} from './shared';

const TYPE_META: Record<ServiceType, { icon: ReactNode; hint: string; noun: string }> = {
  FLIGHT: { icon: <Plane className="size-5" />, hint: 'Reservations, PNR, tickets', noun: 'Passenger' },
  VISA: { icon: <Stamp className="size-5" />, hint: 'Applications & documents', noun: 'Applicant' },
  TOUR: { icon: <TreePalm className="size-5" />, hint: 'Packages & custom tours', noun: 'Participant' },
  OTHER: { icon: <FileText className="size-5" />, hint: 'Hotels, insurance, transfers…', noun: 'Traveller' },
};

export default function NewBookingPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const can = useCan();
  const me = useAuth((s) => s.me);
  const reporting = useReportingCurrency();

  const initialType = (SERVICE_TYPES as string[]).includes(params.get('type') ?? '') ? (params.get('type') as ServiceType) : 'FLIGHT';
  const [type, setType] = useState<ServiceType>(initialType);
  const [customer, setCustomer] = useState<CustomerLite | null>(null);
  const [assignedToId, setAssigned] = useState<string | null>(me?.user.id ?? null);
  const [cur, setCur] = useState({ currency: reporting, fxRate: '1' });
  const [tripMode, setTripMode] = useState<'none' | 'existing' | 'new'>(params.get('tripId') ? 'existing' : 'none');
  const [tripId, setTripId] = useState(params.get('tripId') ?? '');
  const [newTripName, setNewTripName] = useState('');
  const [title, setTitle] = useState('');
  const [items, setItems] = useState<ItemDraft[]>([emptyItem()]);
  const [noSupplierCost, setNoSupplierCost] = useState(false);
  const [notes, setNotes] = useState('');
  const [deadline, setDeadline] = useState('');
  const [travellers, setTravellers] = useState<TravellerDraft[]>([]);
  const [travellersTouched, setTravellersTouched] = useState(false);

  const [flight, setFlight] = useState({ tripType: 'RETURN', airline: '', travelClass: 'ECONOMY', pnr: '', baggage: '', ticketingDeadline: '' });
  const [segments, setSegments] = useState<SegmentDraft[]>([emptySegment()]);
  const [visa, setVisa] = useState({ destinationCountry: '', visaCategory: '', purpose: '', intendedTravelDate: '', submissionDeadline: '', appointmentAt: '', appointmentLocation: '' });
  const [tour, setTour] = useState({ packageId: params.get('packageId') ?? '', destination: '', departureDate: '', returnDate: '', roomType: '', accommodation: '', activities: '', specialRequests: '' });
  const [pkgLine, setPkgLine] = useState(false);

  const [saving, setSaving] = useState<null | 'draft' | 'active'>(null);
  const [err, setErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  // ── Prefill customer from ?customerId ──
  const prefillId = params.get('customerId');
  const prefill = useApi<any>(prefillId && !customer ? `/customers/${prefillId}` : null);
  useEffect(() => { if (prefill.data && !customer) setCustomer(prefill.data); }, [prefill.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Full profile of the chosen customer → default lead traveller.
  const full = useApi<any>(customer ? `/customers/${customer.id}` : null, undefined, { staleTime: 60_000 });
  useEffect(() => {
    if (!customer || travellersTouched) return;
    const c = full.data?.id === customer.id ? full.data : customer;
    setTravellers([{
      ...emptyTraveller(), customerId: customer.id, isLead: true, title: c.title ?? '', firstName: c.firstName ?? '', lastName: c.lastName ?? '',
      passportNumber: c.passportNumber ?? '', passportExpiry: c.passportExpiry ? String(c.passportExpiry).slice(0, 10) : '',
      dateOfBirth: c.dateOfBirth ? String(c.dateOfBirth).slice(0, 10) : '', nationality: c.nationality ?? '',
    }]);
  }, [customer?.id, full.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!customer) { setTravellers([]); setTravellersTouched(false); if (tripMode === 'existing' && !params.get('tripId')) setTripId(''); } }, [customer]); // eslint-disable-line react-hooks/exhaustive-deps

  const trips = useApi<any[]>(customer ? '/trips' : null, { customerId: customer?.id });
  const packages = useApi<any[]>(type === 'TOUR' ? '/tour-packages' : null);
  const templates = useApi<any[]>(type === 'VISA' ? '/visa-templates' : null, undefined, { staleTime: 60_000 });
  const pkg = useMemo(() => packages.data?.find((p) => p.id === tour.packageId) ?? null, [packages.data, tour.packageId]);
  const template = templates.data?.find((t) => t.country.toLowerCase() === visa.destinationCountry.trim().toLowerCase() && t.category.toLowerCase() === visa.visaCategory.trim().toLowerCase());

  // Choosing a package prefills price, currency and dates.
  useEffect(() => {
    if (!pkg) return;
    setTour((t) => ({ ...t, destination: pkg.destination ?? '', departureDate: pkg.startDate ? pkg.startDate.slice(0, 10) : '', returnDate: pkg.endDate ? pkg.endDate.slice(0, 10) : '', accommodation: t.accommodation || pkg.accommodation || '' }));
    setCur({ currency: pkg.currency, fxRate: pkg.currency === reporting ? '1' : '' });
    setItems([{ description: `${pkg.name} (${pkg.durationDays} days)`, quantity: String(Math.max(1, travellers.length)), unitPrice: String(pkg.pricePerPerson), estimatedUnitCost: pkg.costPerPerson != null ? String(pkg.costPerPerson) : '', supplierId: pkg.supplierId ?? null }]);
    setPkgLine(true);
  }, [pkg?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep the package line quantity in step with the participant count.
  useEffect(() => {
    if (!pkgLine || !pkg) return;
    setItems((list) => list.map((it, i) => (i === 0 ? { ...it, quantity: String(Math.max(1, travellers.length)) } : it)));
  }, [travellers.length, pkgLine]); // eslint-disable-line react-hooks/exhaustive-deps

  const setTrav = (v: TravellerDraft[]) => { setTravellers(v); setTravellersTouched(true); };
  const participants = Math.max(1, travellersPayload(travellers).length);
  const overCapacity = pkg && pkg.placesLeft != null && participants > pkg.placesLeft;

  // ── Client-side checks (server validation is authoritative) ──
  const problems: string[] = [];
  if (!customer) problems.push('Choose the customer');
  if (cur.currency !== reporting && !(Number(cur.fxRate) > 0)) problems.push(`Enter the exchange rate from ${cur.currency} to ${reporting}`);
  if (tripMode === 'existing' && !tripId) problems.push('Choose the trip, or pick "No trip"');
  if (tripMode === 'new' && !newTripName.trim()) problems.push('Name the new trip');
  if (travellers.some((t) => !t.firstName.trim() || !t.lastName.trim())) problems.push('Every traveller needs a first and last name');
  if (type === 'FLIGHT' && segments.some(incompleteSegment)) problems.push('Complete each flight segment (from, to and departure) or remove it');
  if (type === 'VISA' && (!visa.destinationCountry.trim() || !visa.visaCategory.trim())) problems.push('Enter the destination country and visa category');
  if (type === 'TOUR' && overCapacity) problems.push(`Only ${pkg.placesLeft} place(s) left on ${pkg.name}`);
  if (items.some((i) => i.description.trim() && !(Number(i.unitPrice) >= 0 && i.unitPrice !== ''))) problems.push('Enter a unit price for each item');

  const iso = (v: string) => (v ? new Date(v).toISOString() : null);
  const submit = async (draft: boolean) => {
    setShowErrors(true);
    if (problems.length) return;
    setSaving(draft ? 'draft' : 'active'); setErr(null);
    const body: any = {
      customerId: customer!.id, serviceType: type, title: title.trim() || null, assignedToId, currency: cur.currency,
      fxRate: cur.currency === reporting ? 1 : Number(cur.fxRate), tripId: tripMode === 'existing' ? tripId : null, newTripName: tripMode === 'new' ? newTripName.trim() : null,
      deadline: iso(deadline), notes: notes.trim() || null, noSupplierCost, draft, items: itemsPayload(items),
      travellers: travellersPayload(travellers),
    };
    if (!body.travellers.length) delete body.travellers;
    if (type === 'FLIGHT') {
      body.flight = { tripType: flight.tripType, airline: flight.airline || null, travelClass: flight.travelClass || null, pnr: flight.pnr.trim() || null, baggage: flight.baggage || null, ticketingDeadline: iso(flight.ticketingDeadline), segments: segmentsPayload(segments) };
    }
    if (type === 'VISA') {
      body.visa = {
        destinationCountry: visa.destinationCountry.trim(), visaCategory: visa.visaCategory.trim(), purpose: visa.purpose || null,
        intendedTravelDate: visa.intendedTravelDate || null, submissionDeadline: iso(visa.submissionDeadline), appointmentAt: iso(visa.appointmentAt), appointmentLocation: visa.appointmentLocation || null,
      };
    }
    if (type === 'TOUR') {
      body.tour = {
        packageId: tour.packageId || null, destination: tour.destination || null, departureDate: tour.departureDate || null, returnDate: tour.returnDate || null,
        participants, roomType: tour.roomType || null, accommodation: tour.accommodation || null, activities: tour.activities || null, specialRequests: tour.specialRequests || null,
      };
    }
    try {
      const b = await post('/bookings', body);
      invalidate('/bookings', '/trips', '/tour-packages', '/customers', '/dashboard', '/issues', '/enquiries');
      navigate(`/bookings/${b.id}`, { replace: true });
    } catch (e) {
      const ae = e as ApiError;
      setErr({ message: ae.message, fields: errorMap(ae.fieldErrors ?? []) });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally { setSaving(null); }
  };

  const fe = err?.fields ?? {};
  const noun = TYPE_META[type].noun;
  if (prefillId && prefill.isLoading) return <Loading />;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={`New ${SERVICE_LABEL[type].toLowerCase()} booking`} description="One booking per service. Related services for the same journey can be grouped in a trip." back={{ to: '/bookings', label: 'Bookings' }} />

      {err && (
        <Alert tone="bad" title="The booking was not created" className="mb-4">
          {err.message}
          {Object.keys(fe).length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{Object.entries(fe).map(([p, m]) => <li key={p}><span className="font-medium">{p}</span>: {m}</li>)}</ul>}
        </Alert>
      )}
      {showErrors && problems.length > 0 && (
        <Alert tone="warn" title="Please complete the following" className="mb-4"><ul className="list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="Service" />
            <CardBody>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Service type">
                {SERVICE_TYPES.map((t) => (
                  <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}
                    className={cx('flex flex-col items-start gap-1 rounded-xl border px-3 py-3 text-left transition-colors', type === t ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-100' : 'border-line hover:border-line-strong')}>
                    <span className={type === t ? 'text-brand-700' : 'text-muted'}>{TYPE_META[t].icon}</span>
                    <span className="text-sm font-medium text-ink">{SERVICE_LABEL[t]}</span>
                    <span className="text-xs text-muted">{TYPE_META[t].hint}</span>
                  </button>
                ))}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Customer & ownership" />
            <CardBody className="space-y-4">
              <Field label="Customer" required error={fe.customerId ?? (showErrors && !customer ? 'Choose the customer' : undefined)}>
                <CustomerPicker value={customer} onChange={setCustomer} invalid={showErrors && !customer} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Assigned employee" hint="Responsible for this booking's issues and tasks" error={fe.assignedToId}>
                  <MemberSelect value={assignedToId} onChange={setAssigned} />
                </Field>
                <Field label="Title" hint="Leave empty to generate one from the details" error={fe.title}>
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={type === 'FLIGHT' ? 'e.g. Flight LOS → LHR (return)' : type === 'VISA' ? 'e.g. UK visitor visa' : ''} />
                </Field>
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium text-body">Trip</div>
                <div className="flex flex-wrap gap-2">
                  {(['none', 'existing', 'new'] as const).map((m) => (
                    <Button key={m} size="sm" variant={tripMode === m ? 'subtle' : 'ghost'} disabled={m === 'existing' && !customer} onClick={() => setTripMode(m)}>
                      {m === 'none' ? 'No trip' : m === 'existing' ? 'Add to existing trip' : 'Start a new trip'}
                    </Button>
                  ))}
                </div>
                {tripMode === 'existing' && (
                  <div className="mt-2">
                    {!customer ? <p className="text-xs text-muted">Choose the customer first.</p> : trips.isLoading ? <p className="text-xs text-muted">Loading trips…</p> : !trips.data?.length ? (
                      <p className="text-xs text-muted">{personName(customer)} has no trips yet — start a new one instead.</p>
                    ) : (
                      <Select value={tripId} onChange={(e) => setTripId(e.target.value)} placeholder="Select trip" invalid={showErrors && !tripId}
                        options={trips.data.map((t) => ({ value: t.id, label: `${t.reference} · ${t.name}${t.startDate ? ` · ${fmtDate(t.startDate)}` : ''} (${t._count?.bookings ?? 0} booking${t._count?.bookings === 1 ? '' : 's'})` }))} />
                    )}
                  </div>
                )}
                {tripMode === 'new' && (
                  <Input className="mt-2" value={newTripName} invalid={showErrors && !newTripName.trim()} onChange={(e) => setNewTripName(e.target.value)} placeholder="e.g. Adeyemi family — London summer 2027" />
                )}
                <p className="mt-1.5 text-xs text-muted">A trip groups the flight, visa, hotel and tour bookings of one journey.</p>
              </div>
            </CardBody>
          </Card>

          {type === 'FLIGHT' && (
            <Card>
              <CardHeader title="Flight details" description="PNR can be added later — it is required before the booking can be confirmed." />
              <CardBody className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Trip type"><Select value={flight.tripType} onChange={(e) => setFlight({ ...flight, tripType: e.target.value })} options={[{ value: 'RETURN', label: 'Return' }, { value: 'ONE_WAY', label: 'One way' }, { value: 'MULTI_CITY', label: 'Multi-city' }]} /></Field>
                  <Field label="Airline"><Input value={flight.airline} onChange={(e) => setFlight({ ...flight, airline: e.target.value })} placeholder="e.g. British Airways" /></Field>
                  <Field label="Class"><Select value={flight.travelClass} onChange={(e) => setFlight({ ...flight, travelClass: e.target.value })} options={[{ value: 'ECONOMY', label: 'Economy' }, { value: 'PREMIUM_ECONOMY', label: 'Premium economy' }, { value: 'BUSINESS', label: 'Business' }, { value: 'FIRST', label: 'First' }]} /></Field>
                  <Field label="PNR / booking reference" error={fe['flight.pnr']}><Input value={flight.pnr} onChange={(e) => setFlight({ ...flight, pnr: e.target.value.toUpperCase() })} placeholder="Optional" /></Field>
                  <Field label="Baggage"><Input value={flight.baggage} onChange={(e) => setFlight({ ...flight, baggage: e.target.value })} placeholder="e.g. 2 × 23kg" /></Field>
                  <Field label="Ticketing deadline" hint="From the airline / consolidator"><Input type="datetime-local" value={flight.ticketingDeadline} onChange={(e) => setFlight({ ...flight, ticketingDeadline: e.target.value })} /></Field>
                </div>
                <div>
                  <div className="mb-2 text-xs font-medium text-body">Itinerary</div>
                  <SegmentsEditor list={segments} onChange={setSegments} />
                </div>
              </CardBody>
            </Card>
          )}

          {type === 'VISA' && (
            <Card>
              <CardHeader title="Visa application" description="Traview tracks the application process. It does not assess eligibility — outcomes are decided by the issuing authority." />
              <CardBody className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Destination country" required error={fe['visa.destinationCountry']}>
                    <Input list="visa-countries" value={visa.destinationCountry} invalid={showErrors && !visa.destinationCountry.trim()} onChange={(e) => setVisa({ ...visa, destinationCountry: e.target.value })} placeholder="e.g. United Kingdom" />
                  </Field>
                  <Field label="Visa category" required error={fe['visa.visaCategory']}>
                    <Input list="visa-categories" value={visa.visaCategory} invalid={showErrors && !visa.visaCategory.trim()} onChange={(e) => setVisa({ ...visa, visaCategory: e.target.value })} placeholder="e.g. Standard Visitor" />
                  </Field>
                  <datalist id="visa-countries">{[...new Set((templates.data ?? []).map((t) => t.country))].map((c) => <option key={c} value={c} />)}</datalist>
                  <datalist id="visa-categories">{(templates.data ?? []).filter((t) => !visa.destinationCountry || t.country.toLowerCase() === visa.destinationCountry.toLowerCase()).map((t) => <option key={t.id} value={t.category} />)}</datalist>
                  <Field label="Purpose of travel"><Input value={visa.purpose} onChange={(e) => setVisa({ ...visa, purpose: e.target.value })} placeholder="e.g. Tourism, business, study" /></Field>
                  <Field label="Intended travel date"><Input type="date" value={visa.intendedTravelDate} onChange={(e) => setVisa({ ...visa, intendedTravelDate: e.target.value })} /></Field>
                  <Field label="Submission deadline"><Input type="datetime-local" value={visa.submissionDeadline} onChange={(e) => setVisa({ ...visa, submissionDeadline: e.target.value })} /></Field>
                  <Field label="Appointment date"><Input type="datetime-local" value={visa.appointmentAt} onChange={(e) => setVisa({ ...visa, appointmentAt: e.target.value })} /></Field>
                  <Field label="Appointment location" className="sm:col-span-2"><Input value={visa.appointmentLocation} onChange={(e) => setVisa({ ...visa, appointmentLocation: e.target.value })} placeholder="e.g. VFS Global, Ikoyi Lagos" /></Field>
                </div>
                <Alert tone="info" title="Document checklist">
                  {visa.destinationCountry && visa.visaCategory
                    ? template ? `Your agency's template for ${template.country} — ${template.category} will be applied (${(template.items as any[]).length} documents).` : 'No agency template matches this country and category, so the standard visa checklist will be applied. You can edit it after creating the application.'
                    : 'The checklist is applied automatically from your agency templates once you enter the country and category.'}
                </Alert>
              </CardBody>
            </Card>
          )}

          {type === 'TOUR' && (
            <Card>
              <CardHeader title="Tour details" />
              <CardBody className="space-y-4">
                <Field label="Tour package" hint="Choose a package, or leave empty for a custom tour">
                  {packages.isLoading ? <p className="text-xs text-muted">Loading packages…</p> : (
                    <Select value={tour.packageId} onChange={(e) => { setTour({ ...tour, packageId: e.target.value }); if (!e.target.value) setPkgLine(false); }} placeholder="Custom tour (no package)"
                      options={(packages.data ?? []).filter((p) => p.status === 'PUBLISHED' || p.id === tour.packageId).map((p) => ({
                        value: p.id, label: `${p.name} · ${p.startDate ? fmtDate(p.startDate) : `${p.durationDays} days`} · ${money(p.pricePerPerson, p.currency)} pp${p.placesLeft != null ? ` · ${p.placesLeft} place${p.placesLeft === 1 ? '' : 's'} left` : ''}`,
                      }))} />
                  )}
                </Field>
                {pkg && (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg bg-subtle px-3 py-2 text-xs text-body">
                    <Badge tone="brand">{pkg.code}</Badge> {pkg.destination} · {pkg.durationDays} days · {money(pkg.pricePerPerson, pkg.currency)} per person
                    {pkg.placesLeft != null && <Badge tone={pkg.placesLeft <= 0 ? 'bad' : pkg.placesLeft < 5 ? 'warn' : 'ok'}>{pkg.placesLeft} of {pkg.capacity} places left</Badge>}
                  </div>
                )}
                {overCapacity && <Alert tone="bad">Only {pkg.placesLeft} place(s) left on this package — you have {participants} participants.</Alert>}
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Destination"><Input value={tour.destination} disabled={!!pkg} onChange={(e) => setTour({ ...tour, destination: e.target.value })} placeholder="e.g. Zanzibar" /></Field>
                  <Field label="Departure date"><Input type="date" value={tour.departureDate} onChange={(e) => setTour({ ...tour, departureDate: e.target.value })} /></Field>
                  <Field label="Return date"><Input type="date" value={tour.returnDate} onChange={(e) => setTour({ ...tour, returnDate: e.target.value })} /></Field>
                  <Field label="Accommodation"><Input value={tour.accommodation} onChange={(e) => setTour({ ...tour, accommodation: e.target.value })} /></Field>
                  <Field label="Room type"><Input value={tour.roomType} onChange={(e) => setTour({ ...tour, roomType: e.target.value })} placeholder="e.g. 1 double + 1 twin" /></Field>
                  <Field label="Participants" hint="From the participant list"><Input value={String(participants)} disabled /></Field>
                </div>
                <Field label="Activities"><Textarea rows={2} value={tour.activities} onChange={(e) => setTour({ ...tour, activities: e.target.value })} /></Field>
                <Field label="Special requests"><Textarea rows={2} value={tour.specialRequests} onChange={(e) => setTour({ ...tour, specialRequests: e.target.value })} placeholder="Dietary needs, accessibility, celebrations…" /></Field>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader title={`${noun}s`} description={customer ? `The lead ${noun.toLowerCase()} defaults to the customer. Add everyone travelling.` : 'Choose the customer first — they become the lead by default.'} />
            <CardBody>
              {travellers.length ? <TravellersEditor list={travellers} onChange={setTrav} noun={noun} /> : (
                <div className="flex flex-col items-start gap-2 text-sm text-muted">
                  <span>No {noun.toLowerCase()}s yet. If you leave this empty the customer is added as the lead {noun.toLowerCase()}.</span>
                  <Button size="sm" onClick={() => setTrav([{ ...emptyTraveller(), isLead: true }])}>Add {noun.toLowerCase()}</Button>
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="What the customer pays" description={type === 'TOUR' && pkg ? 'Prefilled from the package — adjust if you agreed a different price.' : 'Selling items make up the customer price. Estimated costs help you plan; real supplier costs are recorded in Finance.'} />
            <CardBody className="space-y-4">
              <CurrencyRate currency={cur.currency} fxRate={cur.fxRate} onChange={setCur} />
              {fe.fxRate && <p className="text-xs text-bad">{fe.fxRate}</p>}
              <ItemsEditor items={items} onChange={(v) => { setItems(v); }} currency={cur.currency} showCost={can('finance.view') || can('bookings.manage')} />
              <Checkbox checked={noSupplierCost} onChange={(e) => setNoSupplierCost(e.target.checked)} label="This service has no supplier cost"
                description="For example consultancy or service fees only. Otherwise profit stays “not yet calculable” until a supplier cost is recorded." />
            </CardBody>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="lg:sticky lg:top-4">
            <CardHeader title="Finish" />
            <CardBody className="space-y-4">
              <Field label="Key deadline" hint={type === 'FLIGHT' ? 'Defaults to the ticketing deadline' : type === 'VISA' ? 'Defaults to the submission deadline' : 'The date this must be done by'}>
                <Input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
              </Field>
              <Field label="Internal notes"><Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Visible to your team only" /></Field>
              <div className="rounded-lg bg-subtle px-3 py-2 text-xs text-muted">
                <Info className="mb-1 size-3.5" />
                <strong className="text-body">Create booking</strong> makes it active — it is monitored for deadlines, payments and supplier confirmation immediately.
                <strong className="text-body"> Save as draft</strong> keeps it out of monitoring until you activate it.
              </div>
              <div className="flex flex-col gap-2">
                <Button variant="primary" loading={saving === 'active'} disabled={!!saving} onClick={() => submit(false)}>Create booking</Button>
                <Button loading={saving === 'draft'} disabled={!!saving} onClick={() => submit(true)}>Save as draft</Button>
                <Button variant="ghost" disabled={!!saving} onClick={() => navigate(-1)}>Cancel</Button>
              </div>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
