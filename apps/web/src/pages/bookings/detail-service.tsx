/** Service-specific details: flight, visa, tour (and a note for "other"). */
import { CalendarClock, Download, ExternalLink, ListPlus, Plus, RefreshCw, Send, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { UploadDocumentModal } from '@/components/documents';
import { MemberSelect } from '@/components/pickers';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, ConfirmDialog, DetailList, EmptyState, Field, IconButton, Input, Modal, Money, Select, StatusBadge, Textarea } from '@/components/ui';
import { openDocument, patch, post } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, relative, toDateInput, toDateTimeInput } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import {
  CHECKLIST_LABEL, CHECKLIST_STATUS, CONFIRMATION_LABEL, DecisionBadge, emptySegment, incompleteSegment, segmentsPayload, SegmentsEditor, TICKET_LABEL, type SegmentDraft,
} from './shared';

const INV = ['/bookings', '/issues', '/dashboard', '/communications', '/documents'];
const iso = (v: string) => (v ? new Date(v).toISOString() : null);

export function ServiceTab({ b }: { b: any }) {
  if (b.serviceType === 'FLIGHT') return <FlightDetails b={b} />;
  if (b.serviceType === 'VISA') return <VisaDetails b={b} />;
  if (b.serviceType === 'TOUR') return <TourDetails b={b} />;
  return (
    <Card><CardBody>
      <EmptyState title="No service-specific details" description="Other services are tracked through their items, notes, documents and tasks. Use the workflow above to record progress." />
    </CardBody></Card>
  );
}

// ───────────────────────── Flight ─────────────────────────

function FlightDetails({ b }: { b: any }) {
  const can = useCan();
  const manage = can('bookings.manage') && !b.financialClosedAt && b.lifecycleStatus !== 'CANCELLED';
  const fl = b.flight ?? {};
  const init = () => ({
    tripType: fl.tripType ?? 'RETURN', airline: fl.airline ?? '', travelClass: fl.travelClass ?? 'ECONOMY', pnr: fl.pnr ?? '', supplierReference: fl.supplierReference ?? '',
    fareBasis: fl.fareBasis ?? '', baggage: fl.baggage ?? '', ticketingDeadline: toDateTimeInput(fl.ticketingDeadline), changeNotes: fl.changeNotes ?? '',
  });
  const initSegs = (): SegmentDraft[] => b.segments.map((s: any) => ({ origin: s.origin, destination: s.destination, departureAt: toDateTimeInput(s.departureAt), arrivalAt: toDateTimeInput(s.arrivalAt), airline: s.airline ?? '', flightNumber: s.flightNumber ?? '' }));
  const initTickets = () => Object.fromEntries(b.travellers.map((t: any) => [t.id, t.ticketNumber ?? '']));
  const [f, setF] = useState(init);
  const [segs, setSegs] = useState<SegmentDraft[]>(initSegs);
  const [tickets, setTickets] = useState<Record<string, string>>(initTickets);
  useEffect(() => { setF(init()); setSegs(initSegs()); setTickets(initTickets()); }, [b.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const badTicket = Object.values(tickets).some((t) => t.trim() && t.trim().length < 3);
  const save = useAction(() => patch(`/bookings/${b.id}/flight`, {
    tripType: f.tripType, airline: f.airline || null, travelClass: f.travelClass || null, pnr: f.pnr.trim() || null, supplierReference: f.supplierReference || null,
    fareBasis: f.fareBasis || null, baggage: f.baggage || null, ticketingDeadline: iso(f.ticketingDeadline), changeNotes: f.changeNotes || null,
    segments: segmentsPayload(segs),
    ticketNumbers: Object.entries(tickets).filter(([id, t]) => t.trim().length >= 3 && t.trim() !== (b.travellers.find((x: any) => x.id === id)?.ticketNumber ?? '')).map(([travellerId, t]) => ({ travellerId, ticketNumber: t.trim() })),
  }), { success: 'Flight details saved', invalidate: INV });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Reservation" description="The PNR is required before the booking can be confirmed; ticket numbers for every passenger before it is ticketed."
          actions={<><Badge tone={fl.confirmationStatus === 'CONFIRMED' ? 'ok' : fl.confirmationStatus === 'CANCELLED' ? 'neutral' : 'warn'}>Reservation: {CONFIRMATION_LABEL[fl.confirmationStatus] ?? '—'}</Badge><Badge tone={fl.ticketStatus === 'ISSUED' ? 'ok' : 'neutral'}>Ticket: {TICKET_LABEL[fl.ticketStatus] ?? '—'}</Badge></>} />
        <CardBody>
          <fieldset disabled={!manage} className="grid gap-3 sm:grid-cols-3">
            <Field label="PNR / booking reference"><Input value={f.pnr} onChange={(e) => setF({ ...f, pnr: e.target.value.toUpperCase() })} className="font-mono" /></Field>
            <Field label="Airline"><Input value={f.airline} onChange={(e) => setF({ ...f, airline: e.target.value })} /></Field>
            <Field label="Trip type"><Select value={f.tripType} onChange={(e) => setF({ ...f, tripType: e.target.value })} options={[{ value: 'RETURN', label: 'Return' }, { value: 'ONE_WAY', label: 'One way' }, { value: 'MULTI_CITY', label: 'Multi-city' }]} /></Field>
            <Field label="Class"><Select value={f.travelClass} onChange={(e) => setF({ ...f, travelClass: e.target.value })} options={[{ value: 'ECONOMY', label: 'Economy' }, { value: 'PREMIUM_ECONOMY', label: 'Premium economy' }, { value: 'BUSINESS', label: 'Business' }, { value: 'FIRST', label: 'First' }]} /></Field>
            <Field label="Baggage"><Input value={f.baggage} onChange={(e) => setF({ ...f, baggage: e.target.value })} /></Field>
            <Field label="Ticketing deadline" hint={fl.ticketingDeadline ? relative(fl.ticketingDeadline) : undefined}><Input type="datetime-local" value={f.ticketingDeadline} onChange={(e) => setF({ ...f, ticketingDeadline: e.target.value })} /></Field>
            <Field label="Supplier reference"><Input value={f.supplierReference} onChange={(e) => setF({ ...f, supplierReference: e.target.value })} /></Field>
            <Field label="Fare basis"><Input value={f.fareBasis} onChange={(e) => setF({ ...f, fareBasis: e.target.value })} /></Field>
            <Field label="Change notes" className="sm:col-span-3"><Textarea rows={2} value={f.changeNotes} onChange={(e) => setF({ ...f, changeNotes: e.target.value })} placeholder="Date changes, reissues, airline notices…" /></Field>
          </fieldset>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Itinerary" description="Changing segments updates the booking's departure date." />
        <CardBody>
          {manage ? <SegmentsEditor list={segs} onChange={setSegs} /> : !b.segments.length ? <p className="text-sm text-muted">No segments recorded.</p> : (
            <ul className="divide-y divide-line">{b.segments.map((s: any) => <li key={s.id} className="py-2 text-sm"><span className="font-medium text-ink">{s.origin} → {s.destination}</span> · {fmtDateTime(s.departureAt)}{s.flightNumber ? ` · ${s.flightNumber}` : ''}</li>)}</ul>
          )}
          {!segs.length && manage && <Button className="mt-2" size="sm" onClick={() => setSegs([emptySegment()])}>Add first segment</Button>}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Ticket numbers" description="One per passenger. Edit the passenger list in the Travellers tab." />
        <CardBody>
          {!b.travellers.length ? <p className="text-sm text-muted">No passengers yet.</p> : (
            <div className="space-y-2">
              {b.travellers.map((t: any) => (
                <div key={t.id} className="grid items-center gap-2 sm:grid-cols-[1fr_16rem]">
                  <div className="text-sm text-ink">{t.title ? `${t.title} ` : ''}{t.firstName} {t.lastName}{t.isLead && <Badge className="ml-1.5">Lead</Badge>} <span className="text-xs text-muted">{t.type?.toLowerCase()}</span></div>
                  <Input aria-label={`Ticket number for ${t.firstName} ${t.lastName}`} disabled={!manage} className="font-mono" value={tickets[t.id] ?? ''} invalid={!!tickets[t.id]?.trim() && tickets[t.id].trim().length < 3}
                    onChange={(e) => setTickets({ ...tickets, [t.id]: e.target.value })} placeholder="e.g. 125-2345678901" />
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
      {manage && (
        <div className="flex justify-end gap-2">
          <Button onClick={() => { setF(init()); setSegs(initSegs()); setTickets(initTickets()); }}>Discard changes</Button>
          <Button variant="primary" loading={save.isPending} disabled={segs.some(incompleteSegment) || badTicket} onClick={() => save.mutate(undefined)}>Save flight details</Button>
        </div>
      )}
    </div>
  );
}

// ───────────────────────── Visa ─────────────────────────

function VisaDetails({ b }: { b: any }) {
  const can = useCan();
  const manage = can('bookings.manage') && !b.financialClosedAt && b.lifecycleStatus !== 'CANCELLED';
  const v = b.visa ?? {};
  const init = () => ({
    destinationCountry: v.destinationCountry ?? '', visaCategory: v.visaCategory ?? '', purpose: v.purpose ?? '', applicationRef: v.applicationRef ?? '',
    intendedTravelDate: toDateInput(v.intendedTravelDate), submissionDeadline: toDateTimeInput(v.submissionDeadline), appointmentAt: toDateTimeInput(v.appointmentAt), appointmentLocation: v.appointmentLocation ?? '',
  });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [b.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const [upload, setUpload] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  const [applyTpl, setApplyTpl] = useState(false);
  const save = useAction(() => patch(`/bookings/${b.id}/visa`, {
    destinationCountry: f.destinationCountry.trim(), visaCategory: f.visaCategory.trim(), purpose: f.purpose || null, applicationRef: f.applicationRef || null,
    intendedTravelDate: f.intendedTravelDate || null, submissionDeadline: iso(f.submissionDeadline), appointmentAt: iso(f.appointmentAt), appointmentLocation: f.appointmentLocation || null,
  }), { success: 'Application details saved', invalidate: INV });
  const setItem = useAction((x: { id: string; body: any }) => patch(`/bookings/${b.id}/checklist/${x.id}`, x.body), { success: 'Checklist updated', invalidate: INV });
  const template = useAction(() => post(`/bookings/${b.id}/checklist/apply-template`, {}), { success: 'Checklist template applied', invalidate: INV, onSuccess: () => setApplyTpl(false) });
  const request = useAction(() => post('/communications/trigger/documents.missing', { bookingId: b.id }), {
    invalidate: INV,
    onSuccess: (r: any[]) => (r?.length ? toast.success(`Document request queued (${r.map((c) => c.channel).join(' & ')}) — delivery status appears under Communications`) : toast.warning('Nothing was sent — check the customer has an email or phone number and the template is enabled')),
  });

  const docsById = Object.fromEntries((b.documents ?? []).map((d: any) => [d.id, d]));
  const required = b.checklist.filter((c: any) => c.required);
  const done = required.filter((c: any) => ['RECEIVED', 'VERIFIED', 'WAIVED'].includes(c.status)).length;

  return (
    <div className="space-y-4">
      <Alert tone="info">Traview tracks the application process only. It does not assess or predict eligibility — the outcome is decided solely by the issuing authority.</Alert>
      <Card>
        <CardHeader title="Application" actions={<DecisionBadge decision={v.decision ?? 'PENDING'} />} />
        <CardBody className="space-y-4">
          <fieldset disabled={!manage} className="grid gap-3 sm:grid-cols-3">
            <Field label="Destination country" required><Input value={f.destinationCountry} onChange={(e) => setF({ ...f, destinationCountry: e.target.value })} /></Field>
            <Field label="Visa category" required><Input value={f.visaCategory} onChange={(e) => setF({ ...f, visaCategory: e.target.value })} /></Field>
            <Field label="Purpose"><Input value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} /></Field>
            <Field label="Application reference"><Input value={f.applicationRef} onChange={(e) => setF({ ...f, applicationRef: e.target.value })} placeholder="e.g. GWF0123456" /></Field>
            <Field label="Intended travel date"><Input type="date" value={f.intendedTravelDate} onChange={(e) => setF({ ...f, intendedTravelDate: e.target.value })} /></Field>
            <Field label="Submission deadline" hint={v.submissionDeadline ? relative(v.submissionDeadline) : undefined}><Input type="datetime-local" value={f.submissionDeadline} onChange={(e) => setF({ ...f, submissionDeadline: e.target.value })} /></Field>
            <Field label="Appointment" hint={v.appointmentAt ? relative(v.appointmentAt) : undefined}><Input type="datetime-local" value={f.appointmentAt} onChange={(e) => setF({ ...f, appointmentAt: e.target.value })} /></Field>
            <Field label="Appointment location" className="sm:col-span-2"><Input value={f.appointmentLocation} onChange={(e) => setF({ ...f, appointmentLocation: e.target.value })} /></Field>
          </fieldset>
          <DetailList cols={3} items={[
            { label: 'Submitted', value: fmtDateTime(v.submittedAt) },
            { label: 'Biometrics / appointment attended', value: fmtDateTime(v.biometricsAt) },
            { label: 'Decision recorded', value: v.decisionAt ? `${fmtDate(v.decisionAt)}${v.decisionNotes ? ` — ${v.decisionNotes}` : ''}` : '—' },
            { label: 'Passport returned', value: fmtDate(v.passportReturnedAt) },
          ]} />
          {manage && (
            <div className="flex justify-end gap-2">
              <Button onClick={() => setF(init())}>Discard</Button>
              <Button variant="primary" loading={save.isPending} disabled={!f.destinationCountry.trim() || !f.visaCategory.trim()} onClick={() => save.mutate(undefined)}>Save application details</Button>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Document checklist" description={required.length ? `${done} of ${required.length} required documents received, verified or waived` : 'No required documents'}
          actions={manage && <>
            {can('communications.send') && <Button size="sm" icon={<Send className="size-4" />} loading={request.isPending} onClick={() => request.mutate(undefined)}>Send document request</Button>}
            <Button size="sm" icon={<RefreshCw className="size-4" />} onClick={() => setApplyTpl(true)}>Apply template</Button>
            <Button size="sm" icon={<ListPlus className="size-4" />} onClick={() => setAdding(true)}>Add item</Button>
          </>} />
        {required.length > 0 && <div className="h-1.5 bg-subtle"><div className="h-full bg-brand-500 transition-all" style={{ width: `${(done / required.length) * 100}%` }} /></div>}
        {!b.checklist.length ? <EmptyState title="No checklist yet" description="Apply your agency template for this country and category, or add items manually." /> : (
          <ul className="divide-y divide-line">
            {b.checklist.map((c: any) => {
              const doc = c.documentId ? docsById[c.documentId] : null;
              return (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-ink">{c.name} {c.required ? <span className="text-xs text-bad">required</span> : <span className="text-xs text-muted">optional</span>}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <StatusBadge status={c.status} label={CHECKLIST_LABEL[c.status]} />
                      {c.documentId && (
                        <button type="button" className="inline-flex items-center gap-1 text-brand-700 hover:underline" onClick={() => openDocument(c.documentId).catch((e) => toast.error(e.message))}>
                          <Download className="size-3" />{doc?.name ?? 'Open document'}
                        </button>
                      )}
                      {c.notes && <span>· {c.notes}</span>}
                    </div>
                  </div>
                  {manage && (
                    <div className="flex items-center gap-2">
                      <Select aria-label={`Status of ${c.name}`} className="w-36" value={c.status} onChange={(e) => setItem.mutate({ id: c.id, body: { status: e.target.value } })}
                        options={CHECKLIST_STATUS.map((s) => ({ value: s, label: CHECKLIST_LABEL[s] }))} />
                      <IconButton label={`Upload ${c.name}`} onClick={() => setUpload(c)}><Upload className="size-4" /></IconButton>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {upload && <UploadDocumentModal open onClose={() => setUpload(null)} title={`Upload: ${upload.name}`} bookingId={b.id} customerId={b.customerId} checklistItemId={upload.id} replacesId={upload.documentId ?? null}
        defaultCategory={/passport/i.test(upload.name) ? 'PASSPORT' : /insurance/i.test(upload.name) ? 'INSURANCE' : /itinerary|flight/i.test(upload.name) ? 'ITINERARY' : /hotel/i.test(upload.name) ? 'HOTEL' : 'SUPPORTING'} />}
      {adding && <AddChecklistModal bookingId={b.id} onClose={() => setAdding(false)} />}
      <ConfirmDialog open={applyTpl} onClose={() => setApplyTpl(false)} title="Apply checklist template?" confirmLabel="Apply template" loading={template.isPending} onConfirm={() => template.mutate(undefined)}
        description={`Adds the documents from your agency template for ${v.destinationCountry} — ${v.visaCategory} (or the standard checklist if none exists). Pending items without an uploaded document are replaced; anything already requested, received or uploaded is kept.`} />
    </div>
  );
}

function AddChecklistModal({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [required, setRequired] = useState(true);
  const add = useAction(() => post(`/bookings/${bookingId}/checklist`, { items: [{ name: name.trim(), required }] }), { success: 'Checklist item added', invalidate: INV, onSuccess: onClose });
  return (
    <Modal open onClose={onClose} title="Add checklist item" size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={add.isPending} disabled={!name.trim()} onClick={() => add.mutate(undefined)}>Add item</Button></>}>
      <div className="space-y-3">
        <Field label="Document" required><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Letter of invitation" /></Field>
        <Checkbox checked={required} onChange={(e) => setRequired(e.target.checked)} label="Required for submission" />
      </div>
    </Modal>
  );
}

// ───────────────────────── Tour ─────────────────────────

function TourDetails({ b }: { b: any }) {
  const can = useCan();
  const manage = can('bookings.manage') && !b.financialClosedAt && b.lifecycleStatus !== 'CANCELLED';
  const t = b.tour ?? {};
  const pkg = t.package;
  const init = () => ({
    destination: t.destination ?? '', departureDate: toDateInput(t.departureDate), returnDate: toDateInput(t.returnDate), accommodation: t.accommodation ?? '',
    roomType: t.roomType ?? '', activities: t.activities ?? '', specialRequests: t.specialRequests ?? '', coordinatorId: t.coordinatorId ?? null as string | null,
  });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [b.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useAction((body: any) => patch(`/bookings/${b.id}/tour`, body), { success: 'Tour details saved', invalidate: [...INV, '/tour-packages'] });
  const itinerary: any[] = Array.isArray(pkg?.itinerary) ? pkg.itinerary : [];

  return (
    <div className="space-y-4">
      {pkg && (
        <Card>
          <CardHeader title={pkg.name} description={`${pkg.code} · ${pkg.destination} · ${pkg.durationDays} days`} actions={<Link to={`/tours/packages/${pkg.id}`}><Button size="sm" icon={<ExternalLink className="size-4" />}>Open package</Button></Link>} />
          <CardBody className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3">
              <DetailList items={[
                { label: 'Package dates', value: pkg.startDate ? `${fmtDate(pkg.startDate)} – ${fmtDate(pkg.endDate)}` : 'Flexible' },
                { label: 'Price per person', value: <Money value={pkg.pricePerPerson} currency={pkg.currency} /> },
                { label: 'Accommodation', value: pkg.accommodation },
              ]} />
              {pkg.inclusions?.length > 0 && <div><div className="text-xs text-muted">Included</div><ul className="mt-1 list-disc pl-5 text-sm">{pkg.inclusions.map((x: string) => <li key={x}>{x}</li>)}</ul></div>}
              {pkg.exclusions?.length > 0 && <div><div className="text-xs text-muted">Not included</div><ul className="mt-1 list-disc pl-5 text-sm text-muted">{pkg.exclusions.map((x: string) => <li key={x}>{x}</li>)}</ul></div>}
            </div>
            <div>
              <div className="mb-1 text-xs text-muted">Itinerary</div>
              {!itinerary.length ? <p className="text-sm text-muted">No itinerary on this package.</p> : (
                <ol className="space-y-2">{itinerary.map((d) => (
                  <li key={d.day} className="flex gap-3"><span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{d.day}</span>
                    <div><div className="text-sm font-medium text-ink">{d.title}</div>{d.description && <div className="text-xs text-muted">{d.description}</div>}</div></li>
                ))}</ol>
              )}
            </div>
          </CardBody>
        </Card>
      )}
      <Card>
        <CardHeader title="This booking" actions={<Badge tone="neutral">{t.participants ?? b.travellers.length} participant{(t.participants ?? 0) === 1 ? '' : 's'}</Badge>} />
        <CardBody className="space-y-4">
          <Checkbox disabled={!manage || save.isPending} checked={!!t.documentsShared} onChange={(e) => save.mutate({ documentsShared: e.target.checked })}
            label="Travel documents shared with the customer" description="Vouchers, itinerary and joining instructions have been sent." />
          <fieldset disabled={!manage} className="grid gap-3 sm:grid-cols-3">
            <Field label="Destination"><Input value={f.destination} onChange={(e) => setF({ ...f, destination: e.target.value })} /></Field>
            <Field label="Departure date"><Input type="date" value={f.departureDate} onChange={(e) => setF({ ...f, departureDate: e.target.value })} /></Field>
            <Field label="Return date"><Input type="date" value={f.returnDate} onChange={(e) => setF({ ...f, returnDate: e.target.value })} /></Field>
            <Field label="Accommodation"><Input value={f.accommodation} onChange={(e) => setF({ ...f, accommodation: e.target.value })} /></Field>
            <Field label="Room type"><Input value={f.roomType} onChange={(e) => setF({ ...f, roomType: e.target.value })} /></Field>
            <Field label="Coordinator"><MemberSelect value={f.coordinatorId} onChange={(v) => setF({ ...f, coordinatorId: v })} placeholder="No coordinator" /></Field>
            <Field label="Activities" className="sm:col-span-3"><Textarea rows={2} value={f.activities} onChange={(e) => setF({ ...f, activities: e.target.value })} /></Field>
            <Field label="Special requests" className="sm:col-span-3"><Textarea rows={2} value={f.specialRequests} onChange={(e) => setF({ ...f, specialRequests: e.target.value })} /></Field>
          </fieldset>
          <p className="flex items-center gap-1.5 text-xs text-muted"><CalendarClock className="size-3.5" />Participants follow the traveller list — edit them in the Travellers tab.</p>
          {manage && (
            <div className="flex justify-end gap-2">
              <Button onClick={() => setF(init())}>Discard</Button>
              <Button variant="primary" loading={save.isPending} onClick={() => save.mutate({
                destination: f.destination || null, departureDate: f.departureDate || null, returnDate: f.returnDate || null, accommodation: f.accommodation || null,
                roomType: f.roomType || null, activities: f.activities || null, specialRequests: f.specialRequests || null, coordinatorId: f.coordinatorId || null,
              })}>Save tour details</Button>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
