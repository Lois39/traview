/**
 * Booking-specific helpers shared by the bookings pages and the service desks.
 * Status dimensions are always shown separately — never collapsed into one status.
 */
import { BadgeCheck, ChevronDown, FileText, Plane, Plus, Stamp, Trash2, TreePalm } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { SupplierSelect } from '@/components/pickers';
import { Badge, Button, Checkbox, IconButton, Input, Menu, MenuItem, Select, StatusBadge, type Tone } from '@/components/ui';
import { useAuth, useCan } from '@/lib/auth';
import { CURRENCIES, money, SERVICE_LABEL } from '@/lib/format';
import { useApi } from '@/lib/hooks';

export type ServiceType = 'FLIGHT' | 'VISA' | 'TOUR' | 'OTHER';
export const SERVICE_TYPES: ServiceType[] = ['FLIGHT', 'VISA', 'TOUR', 'OTHER'];

export interface StageDef { key: string; label: string; description: string; terminal?: 'success' | 'cancelled'; confirmed?: boolean; notify?: string }
export interface WorkflowDef { serviceType: ServiceType; initial: string; stages: StageDef[] }

const SERVICE_ICON: Record<string, ReactNode> = {
  FLIGHT: <Plane className="size-3" />, VISA: <Stamp className="size-3" />, TOUR: <TreePalm className="size-3" />, OTHER: <BadgeCheck className="size-3" />,
};
const SERVICE_TONE: Record<string, Tone> = { FLIGHT: 'info', VISA: 'brand', TOUR: 'ok', OTHER: 'neutral' };

export function ServiceBadge({ type }: { type: string }) {
  return <Badge tone={SERVICE_TONE[type] ?? 'neutral'}>{SERVICE_ICON[type]}{SERVICE_LABEL[type] ?? type}</Badge>;
}

/** Agency-labelled workflows (stage keys stay stable; labels may be customised in settings). */
export function useWorkflows() {
  const q = useApi<Record<string, WorkflowDef>>('/bookings/workflows', undefined, { staleTime: 5 * 60_000 });
  const stage = (type: string, key: string): StageDef | undefined => q.data?.[type]?.stages.find((s) => s.key === key);
  return { workflows: q.data, stage, stageLabel: (type: string, key: string) => stage(type, key)?.label ?? key.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) };
}

export function StageBadge({ type, stageKey }: { type: string; stageKey: string }) {
  const { stage, stageLabel } = useWorkflows();
  const s = stage(type, stageKey);
  const tone: Tone = s?.terminal === 'cancelled' ? 'neutral' : s?.terminal === 'success' ? 'ok' : s?.confirmed ? 'info' : 'warn';
  return <span title={s?.description}><Badge tone={tone}>{stageLabel(type, stageKey)}</Badge></span>;
}

// ── Labels for the separate status dimensions ──
export const LIFECYCLE_LABEL: Record<string, string> = { DRAFT: 'Draft', ACTIVE: 'Active', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };
export const PAYMENT_LABEL: Record<string, string> = {
  NOT_INVOICED: 'Not invoiced', UNPAID: 'Unpaid', PARTIALLY_PAID: 'Part paid', PAID: 'Paid', OVERDUE: 'Overdue', REFUNDED: 'Refunded', PARTIALLY_REFUNDED: 'Part refunded',
};
export const SUPPLIER_LABEL: Record<string, string> = { NOT_REQUIRED: 'Not required', AWAITING_SUPPLIER: 'Awaiting supplier', CONFIRMED: 'Confirmed', PARTIALLY_PAID: 'Part paid', PAID: 'Supplier paid' };
export const DOCS_LABEL: Record<string, string> = { NOT_REQUIRED: 'Not required', MISSING: 'Missing', INCOMPLETE: 'Incomplete', COMPLETE: 'Complete' };
export const COMMS_LABEL: Record<string, string> = { NONE: 'Nothing sent', PENDING: 'Queued', SENT: 'Sent', DELIVERED: 'Delivered', FAILED: 'Failed' };
export const TICKET_LABEL: Record<string, string> = { NOT_ISSUED: 'Not issued', ISSUED: 'Issued', VOIDED: 'Voided', REFUNDED: 'Refunded' };
export const CONFIRMATION_LABEL: Record<string, string> = { PENDING: 'Pending', ON_HOLD: 'On hold', CONFIRMED: 'Confirmed', CANCELLED: 'Cancelled' };
export const VISA_DECISION: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: 'Awaiting decision', tone: 'neutral' }, APPROVED: { label: 'Approved by authority', tone: 'ok' },
  REFUSED: { label: 'Refused by authority', tone: 'bad' }, WITHDRAWN: { label: 'Withdrawn', tone: 'neutral' },
};
export const CHECKLIST_STATUS = ['PENDING', 'REQUESTED', 'RECEIVED', 'VERIFIED', 'REJECTED', 'WAIVED'];
export const CHECKLIST_LABEL: Record<string, string> = { PENDING: 'Pending', REQUESTED: 'Requested', RECEIVED: 'Received', VERIFIED: 'Verified', REJECTED: 'Rejected', WAIVED: 'Waived' };

export const PaymentBadge = ({ status }: { status: string }) => <StatusBadge status={status} label={PAYMENT_LABEL[status]} />;

export function DecisionBadge({ decision }: { decision: string }) {
  const d = VISA_DECISION[decision] ?? { label: decision, tone: 'neutral' as Tone };
  return <span title="Outcomes are decided by the issuing authority"><Badge tone={d.tone}>{d.label}</Badge></span>;
}

/** "LOS → LHR → LOS" from ordered segments. */
export function routeOf(segments: { origin: string; destination: string }[] | undefined | null) {
  if (!segments?.length) return null;
  const pts = [segments[0].origin];
  for (const s of segments) {
    if (pts[pts.length - 1] !== s.origin) pts.push(s.origin);
    pts.push(s.destination);
  }
  return pts.join(' → ');
}

/** Departure / service start for list rows. */
export function departureOf(b: any): string | null {
  return b.segments?.[0]?.departureAt ?? b.tour?.departureDate ?? b.startDate ?? b.visa?.intendedTravelDate ?? null;
}

/** "New booking" menu (flight / visa / tour / other). */
export function NewBookingMenu({ query = '', label = 'New booking', variant = 'primary' }: { query?: string; label?: string; variant?: 'primary' | 'secondary' }) {
  const navigate = useNavigate();
  const can = useCan();
  if (!can('bookings.manage')) return null;
  const go = (t: string) => navigate(`/bookings/new?type=${t}${query ? `&${query}` : ''}`);
  return (
    <Menu trigger={<Button variant={variant} icon={<Plus className="size-4" />}>{label}<ChevronDown className="size-3.5" /></Button>}>
      <MenuItem icon={<Plane className="size-4 text-faint" />} onClick={() => go('FLIGHT')}>Flight booking</MenuItem>
      <MenuItem icon={<Stamp className="size-4 text-faint" />} onClick={() => go('VISA')}>Visa application</MenuItem>
      <MenuItem icon={<TreePalm className="size-4 text-faint" />} onClick={() => go('TOUR')}>Tour booking</MenuItem>
      <MenuItem icon={<FileText className="size-4 text-faint" />} onClick={() => go('OTHER')}>Other service</MenuItem>
    </Menu>
  );
}

export function useReportingCurrency() {
  return useAuth((s) => s.me?.agency?.reportingCurrency ?? 'NGN');
}
export function useCurrencies() {
  return useAuth((s) => s.me?.agency?.supportedCurrencies) ?? CURRENCIES;
}

// ───────────────────────── Selling items editor ─────────────────────────

export interface ItemDraft { description: string; quantity: string; unitPrice: string; estimatedUnitCost: string; supplierId: string | null }
export const emptyItem = (): ItemDraft => ({ description: '', quantity: '1', unitPrice: '', estimatedUnitCost: '', supplierId: null });
export const itemFromApi = (i: any): ItemDraft => ({ description: i.description, quantity: String(i.quantity), unitPrice: String(i.unitPrice), estimatedUnitCost: i.estimatedUnitCost != null ? String(i.estimatedUnitCost) : '', supplierId: i.supplierId ?? null });
export const itemsPayload = (items: ItemDraft[]) =>
  items.filter((i) => i.description.trim()).map((i) => ({
    description: i.description.trim(), quantity: Math.max(1, Math.round(Number(i.quantity) || 1)), unitPrice: Number(i.unitPrice) || 0,
    estimatedUnitCost: i.estimatedUnitCost === '' ? null : Number(i.estimatedUnitCost), supplierId: i.supplierId || null,
  }));
/** Display-only total for form feedback (the server computes the real figure). */
export const itemsTotal = (items: ItemDraft[], field: 'unitPrice' | 'estimatedUnitCost') =>
  items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i[field]) || 0), 0);

export function ItemsEditor({ items, onChange, currency, showCost = true }: { items: ItemDraft[]; onChange: (v: ItemDraft[]) => void; currency: string; showCost?: boolean }) {
  const set = (idx: number, patch: Partial<ItemDraft>) => onChange(items.map((x, j) => (j === idx ? { ...x, ...patch } : x)));
  const sell = itemsTotal(items, 'unitPrice');
  const cost = itemsTotal(items, 'estimatedUnitCost');
  return (
    <div className="space-y-3">
      {items.map((it, i) => (
        <div key={i} className="rounded-lg border border-line p-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_5rem_8rem]">
            <label className="block"><span className="mb-1 block text-xs text-muted">Description</span>
              <Input value={it.description} onChange={(e) => set(i, { description: e.target.value })} placeholder="e.g. Return economy fare LOS–LHR" /></label>
            <label className="block"><span className="mb-1 block text-xs text-muted">Qty</span>
              <Input type="number" min="1" step="1" value={it.quantity} onChange={(e) => set(i, { quantity: e.target.value })} /></label>
            <label className="block"><span className="mb-1 block text-xs text-muted">Unit price ({currency})</span>
              <Input type="number" min="0" step="0.01" inputMode="decimal" value={it.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value })} /></label>
          </div>
          {showCost && (
            <div className="mt-2 grid items-end gap-2 sm:grid-cols-[8rem_1fr_2rem]">
              <label className="block"><span className="mb-1 block text-xs text-muted">Est. unit cost</span>
                <Input type="number" min="0" step="0.01" inputMode="decimal" value={it.estimatedUnitCost} onChange={(e) => set(i, { estimatedUnitCost: e.target.value })} placeholder="Optional" /></label>
              <label className="block"><span className="mb-1 block text-xs text-muted">Supplier</span>
                <SupplierSelect value={it.supplierId} onChange={(v) => set(i, { supplierId: v })} placeholder="Not specified" /></label>
              <IconButton label="Remove item" disabled={items.length === 1} onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 className="size-4" /></IconButton>
            </div>
          )}
          {!showCost && items.length > 1 && <div className="mt-2 text-right"><Button size="sm" variant="ghost" onClick={() => onChange(items.filter((_, j) => j !== i))}>Remove</Button></div>}
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => onChange([...items, emptyItem()])}>Add item</Button>
        <div className="text-right text-sm">
          <div className="font-semibold text-ink">Selling price {money(sell, currency)}</div>
          {showCost && cost > 0 && <div className="text-xs text-muted">Estimated cost {money(cost, currency)} — an estimate only; actual supplier costs are recorded in Finance</div>}
        </div>
      </div>
    </div>
  );
}

/** Currency + required FX rate when the booking currency differs from the reporting currency. */
export function CurrencyRate({ currency, fxRate, onChange, disabled }: { currency: string; fxRate: string; onChange: (v: { currency: string; fxRate: string }) => void; disabled?: boolean }) {
  const reporting = useReportingCurrency();
  const list = useCurrencies();
  const foreign = currency !== reporting;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block"><span className="mb-1.5 block text-xs font-medium text-body">Booking currency</span>
        <Select disabled={disabled} value={currency} onChange={(e) => onChange({ currency: e.target.value, fxRate: e.target.value === reporting ? '1' : '' })} options={list.map((c) => ({ value: c, label: c }))} /></label>
      {foreign && (
        <label className="block"><span className="mb-1.5 block text-xs font-medium text-body">Rate to {reporting} <span className="text-bad">*</span></span>
          <Input type="number" min="0" step="0.0001" value={fxRate} invalid={!(Number(fxRate) > 0)} onChange={(e) => onChange({ currency, fxRate: e.target.value })} placeholder="e.g. 1550" />
          <span className="mt-1 block text-xs text-muted">The rate you actually used — it is never silently replaced.</span></label>
      )}
    </div>
  );
}

// ───────────────────────── Travellers editor ─────────────────────────

export interface TravellerDraft {
  id?: string; customerId?: string | null; type: 'ADULT' | 'CHILD' | 'INFANT'; title: string; firstName: string; lastName: string; dateOfBirth: string;
  passportNumber: string; passportExpiry: string; nationality: string; ticketNumber: string; isLead: boolean;
}
export const emptyTraveller = (): TravellerDraft => ({ type: 'ADULT', title: '', firstName: '', lastName: '', dateOfBirth: '', passportNumber: '', passportExpiry: '', nationality: '', ticketNumber: '', isLead: false });
const d10 = (v: any) => (v ? String(v).slice(0, 10) : '');
export const travellerFromApi = (t: any): TravellerDraft => ({
  id: t.id, customerId: t.customerId ?? null, type: t.type ?? 'ADULT', title: t.title ?? '', firstName: t.firstName ?? '', lastName: t.lastName ?? '',
  dateOfBirth: d10(t.dateOfBirth), passportNumber: t.passportNumber ?? '', passportExpiry: d10(t.passportExpiry), nationality: t.nationality ?? '', ticketNumber: t.ticketNumber ?? '', isLead: !!t.isLead,
});
export const travellersPayload = (list: TravellerDraft[]) =>
  list.filter((t) => t.firstName.trim() && t.lastName.trim()).map((t) => ({
    customerId: t.customerId || null, type: t.type, title: t.title || null, firstName: t.firstName.trim(), lastName: t.lastName.trim(),
    dateOfBirth: t.dateOfBirth || null, passportNumber: t.passportNumber.trim() || null, passportExpiry: t.passportExpiry || null,
    nationality: t.nationality.trim() || null, ticketNumber: t.ticketNumber.trim() || null, isLead: t.isLead,
  }));

export function TravellersEditor({ list, onChange, noun = 'Passenger', showTicket = false }: { list: TravellerDraft[]; onChange: (v: TravellerDraft[]) => void; noun?: string; showTicket?: boolean }) {
  const set = (idx: number, patch: Partial<TravellerDraft>) => onChange(list.map((x, j) => (j === idx ? { ...x, ...patch } : patch.isLead ? { ...x, isLead: false } : x)));
  return (
    <div className="space-y-3">
      {list.map((t, i) => (
        <fieldset key={i} className="rounded-lg border border-line p-3">
          <legend className="px-1 text-xs font-medium text-muted">{noun} {i + 1}{t.isLead ? ' · lead' : ''}</legend>
          <div className="grid gap-2 sm:grid-cols-[6rem_1fr_1fr_7rem]">
            <label className="block"><span className="mb-1 block text-xs text-muted">Title</span>
              <Select value={t.title} onChange={(e) => set(i, { title: e.target.value })} placeholder="—" options={['Mr', 'Mrs', 'Ms', 'Miss', 'Dr', 'Chief', 'Master'].map((v) => ({ value: v, label: v }))} /></label>
            <label className="block"><span className="mb-1 block text-xs text-muted">First name *</span>
              <Input value={t.firstName} invalid={!t.firstName.trim()} onChange={(e) => set(i, { firstName: e.target.value })} /></label>
            <label className="block"><span className="mb-1 block text-xs text-muted">Last name *</span>
              <Input value={t.lastName} invalid={!t.lastName.trim()} onChange={(e) => set(i, { lastName: e.target.value })} /></label>
            <label className="block"><span className="mb-1 block text-xs text-muted">Type</span>
              <Select value={t.type} onChange={(e) => set(i, { type: e.target.value as TravellerDraft['type'] })} options={[{ value: 'ADULT', label: 'Adult' }, { value: 'CHILD', label: 'Child' }, { value: 'INFANT', label: 'Infant' }]} /></label>
          </div>
          <div className={`mt-2 grid gap-2 ${showTicket ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
            <label className="block"><span className="mb-1 block text-xs text-muted">Passport no.</span>
              <Input value={t.passportNumber} onChange={(e) => set(i, { passportNumber: e.target.value.toUpperCase() })} /></label>
            <label className="block"><span className="mb-1 block text-xs text-muted">Passport expiry</span>
              <Input type="date" value={t.passportExpiry} onChange={(e) => set(i, { passportExpiry: e.target.value })} /></label>
            <label className="block"><span className="mb-1 block text-xs text-muted">Date of birth</span>
              <Input type="date" value={t.dateOfBirth} onChange={(e) => set(i, { dateOfBirth: e.target.value })} /></label>
            <label className="block"><span className="mb-1 block text-xs text-muted">Nationality</span>
              <Input value={t.nationality} onChange={(e) => set(i, { nationality: e.target.value })} placeholder="Nigerian" /></label>
            {showTicket && (
              <label className="block"><span className="mb-1 block text-xs text-muted">Ticket no.</span>
                <Input value={t.ticketNumber} onChange={(e) => set(i, { ticketNumber: e.target.value })} /></label>
            )}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <Checkbox label={`Lead ${noun.toLowerCase()}`} checked={t.isLead} onChange={(e) => set(i, { isLead: e.target.checked })} />
            <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} disabled={list.length === 1} onClick={() => onChange(list.filter((_, j) => j !== i))}>Remove</Button>
          </div>
        </fieldset>
      ))}
      <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => onChange([...list, emptyTraveller()])}>Add {noun.toLowerCase()}</Button>
    </div>
  );
}

// ───────────────────────── Flight segments editor ─────────────────────────

export interface SegmentDraft { origin: string; destination: string; departureAt: string; arrivalAt: string; airline: string; flightNumber: string }
export const emptySegment = (): SegmentDraft => ({ origin: '', destination: '', departureAt: '', arrivalAt: '', airline: '', flightNumber: '' });
export const segmentsPayload = (list: SegmentDraft[]) =>
  list.filter((s) => s.origin.trim() && s.destination.trim() && s.departureAt).map((s) => ({
    origin: s.origin.trim().toUpperCase(), destination: s.destination.trim().toUpperCase(), departureAt: new Date(s.departureAt).toISOString(),
    arrivalAt: s.arrivalAt ? new Date(s.arrivalAt).toISOString() : null, airline: s.airline.trim() || null, flightNumber: s.flightNumber.trim() || null,
  }));
/** A partially filled segment row (would be silently dropped otherwise). */
export const incompleteSegment = (s: SegmentDraft) => {
  const any = s.origin || s.destination || s.departureAt || s.flightNumber || s.airline || s.arrivalAt;
  return !!any && !(s.origin.trim().length >= 2 && s.destination.trim().length >= 2 && s.departureAt);
};

export function SegmentsEditor({ list, onChange }: { list: SegmentDraft[]; onChange: (v: SegmentDraft[]) => void }) {
  const set = (idx: number, patch: Partial<SegmentDraft>) => onChange(list.map((x, j) => (j === idx ? { ...x, ...patch } : x)));
  return (
    <div className="space-y-2">
      {list.map((s, i) => (
        <div key={i} className="rounded-lg border border-line p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted">
            <span>Segment {i + 1}</span>
            <IconButton label="Remove segment" onClick={() => onChange(list.filter((_, j) => j !== i))}><Trash2 className="size-4" /></IconButton>
          </div>
          <div className="grid gap-2 sm:grid-cols-6">
            <label className="block"><span className="mb-1 block text-xs text-muted">From (IATA)</span>
              <Input value={s.origin} maxLength={4} invalid={incompleteSegment(s) && s.origin.trim().length < 2} onChange={(e) => set(i, { origin: e.target.value.toUpperCase() })} placeholder="LOS" /></label>
            <label className="block"><span className="mb-1 block text-xs text-muted">To (IATA)</span>
              <Input value={s.destination} maxLength={4} invalid={incompleteSegment(s) && s.destination.trim().length < 2} onChange={(e) => set(i, { destination: e.target.value.toUpperCase() })} placeholder="LHR" /></label>
            <label className="block sm:col-span-2"><span className="mb-1 block text-xs text-muted">Departure (local)</span>
              <Input type="datetime-local" value={s.departureAt} invalid={incompleteSegment(s) && !s.departureAt} onChange={(e) => set(i, { departureAt: e.target.value })} /></label>
            <label className="block sm:col-span-2"><span className="mb-1 block text-xs text-muted">Arrival (local)</span>
              <Input type="datetime-local" value={s.arrivalAt} onChange={(e) => set(i, { arrivalAt: e.target.value })} /></label>
            <label className="block sm:col-span-3"><span className="mb-1 block text-xs text-muted">Airline</span>
              <Input value={s.airline} onChange={(e) => set(i, { airline: e.target.value })} placeholder="e.g. BA" /></label>
            <label className="block sm:col-span-3"><span className="mb-1 block text-xs text-muted">Flight number</span>
              <Input value={s.flightNumber} onChange={(e) => set(i, { flightNumber: e.target.value.toUpperCase() })} placeholder="BA 74" /></label>
          </div>
        </div>
      ))}
      <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => {
        const last = list[list.length - 1];
        onChange([...list, { ...emptySegment(), origin: last?.destination ?? '', destination: list.length === 1 ? list[0].origin : '' }]);
      }}>Add segment</Button>
    </div>
  );
}

/** Field-level server errors → map by path. */
export function errorMap(errs: { path: string; message: string }[]) {
  const m: Record<string, string> = {};
  for (const e of errs) if (!m[e.path]) m[e.path] = e.message;
  return m;
}

/** Debounce a fast-changing value (search boxes). */
export function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}
