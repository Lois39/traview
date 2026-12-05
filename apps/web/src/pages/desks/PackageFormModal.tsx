/** Create / edit a tour package (tours.manage). */
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { MemberSelect, SupplierSelect } from '@/components/pickers';
import { Alert, Badge, Button, Card, Field, IconButton, Input, Modal, Select, Textarea } from '@/components/ui';
import { ApiError, patch, post } from '@/lib/api';
import { toDateInput } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { errorMap, useCurrencies, useReportingCurrency } from '../bookings/shared';

export const PACKAGE_STATUS: Record<string, { label: string; tone: 'neutral' | 'ok' | 'warn' | 'info' }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' }, PUBLISHED: { label: 'Open for booking', tone: 'ok' }, CLOSED: { label: 'Closed to bookings', tone: 'warn' }, COMPLETED: { label: 'Completed', tone: 'info' },
};
export const PackageStatusBadge = ({ status }: { status: string }) => <Badge tone={PACKAGE_STATUS[status]?.tone ?? 'neutral'}>{PACKAGE_STATUS[status]?.label ?? status}</Badge>;

interface Day { day: number; title: string; description: string }

function ListEditor({ label, values, onChange, placeholder }: { label: string; values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState('');
  const add = () => { const v = draft.trim(); if (v) { onChange([...values, v]); setDraft(''); } };
  return (
    <Field label={label}>
      <div className="space-y-1.5">
        {values.map((v, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input value={v} aria-label={`${label} ${i + 1}`} onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))} />
            <IconButton label="Remove" onClick={() => onChange(values.filter((_, j) => j !== i))}><Trash2 className="size-4" /></IconButton>
          </div>
        ))}
        <div className="flex items-center gap-2">
          <Input value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <IconButton label={`Add to ${label}`} onClick={add}><Plus className="size-4" /></IconButton>
        </div>
      </div>
    </Field>
  );
}

export function PackageFormModal({ pkg, onClose, onSaved }: { pkg?: any; onClose: () => void; onSaved?: (p: any) => void }) {
  const reporting = useReportingCurrency();
  const currencies = useCurrencies();
  const editing = !!pkg;
  const [f, setF] = useState({
    code: pkg?.code ?? '', name: pkg?.name ?? '', description: pkg?.description ?? '', destination: pkg?.destination ?? '', durationDays: String(pkg?.durationDays ?? ''),
    startDate: toDateInput(pkg?.startDate), endDate: toDateInput(pkg?.endDate), capacity: pkg?.capacity != null ? String(pkg.capacity) : '', currency: pkg?.currency ?? reporting,
    pricePerPerson: pkg ? String(pkg.pricePerPerson) : '', costPerPerson: pkg?.costPerPerson != null ? String(pkg.costPerPerson) : '', accommodation: pkg?.accommodation ?? '',
    status: pkg?.status ?? 'DRAFT', coordinatorId: pkg?.coordinatorId ?? null as string | null, supplierId: pkg?.supplierId ?? null as string | null,
  });
  const [inclusions, setInc] = useState<string[]>(pkg?.inclusions ?? []);
  const [exclusions, setExc] = useState<string[]>(pkg?.exclusions ?? []);
  const [days, setDays] = useState<Day[]>((Array.isArray(pkg?.itinerary) ? pkg.itinerary : []).map((d: any) => ({ day: d.day, title: d.title ?? '', description: d.description ?? '' })));
  const [fe, setFe] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: any) => setF({ ...f, [k]: v });

  const body = () => ({
    code: f.code.trim(), name: f.name.trim(), description: f.description.trim() || null, destination: f.destination.trim(), durationDays: Number(f.durationDays),
    startDate: f.startDate || null, endDate: f.endDate || null, capacity: f.capacity ? Number(f.capacity) : null, currency: f.currency,
    pricePerPerson: Number(f.pricePerPerson), costPerPerson: f.costPerPerson === '' ? null : Number(f.costPerPerson), accommodation: f.accommodation.trim() || null,
    inclusions: inclusions.map((x) => x.trim()).filter(Boolean), exclusions: exclusions.map((x) => x.trim()).filter(Boolean),
    itinerary: days.filter((d) => d.title.trim()).map((d, i) => ({ day: i + 1, title: d.title.trim(), ...(d.description.trim() ? { description: d.description.trim() } : {}) })),
    status: f.status, coordinatorId: f.coordinatorId || null, supplierId: f.supplierId || null,
  });
  const save = useAction(() => (editing ? patch(`/tour-packages/${pkg.id}`, body()) : post('/tour-packages', body())), {
    success: editing ? 'Package updated' : 'Package created', invalidate: ['/tour-packages', '/bookings'],
    onSuccess: (p) => { onSaved?.(p); onClose(); },
    onError: (e: ApiError) => { setFe(errorMap(e.fieldErrors)); setErr(e.status === 409 || /unique/i.test(e.message) ? 'A package with this code already exists.' : e.message); return true; },
  });
  const datesBad = f.startDate && f.endDate && f.endDate < f.startDate;
  const valid = f.code.trim().length >= 2 && f.name.trim() && f.destination.trim() && Number(f.durationDays) > 0 && f.pricePerPerson !== '' && Number(f.pricePerPerson) >= 0 && !datesBad && (!f.capacity || Number(f.capacity) > 0);
  const move = (i: number, d: -1 | 1) => { const n = [...days]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; setDays(n); };

  return (
    <Modal open onClose={onClose} title={editing ? `Edit ${pkg.name}` : 'New tour package'} size="xl"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!valid} onClick={() => { setErr(null); setFe({}); save.mutate(undefined); }}>{editing ? 'Save package' : 'Create package'}</Button></>}>
      <div className="space-y-5">
        {err && <Alert tone="bad">{err}</Alert>}
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Code" required error={fe.code} hint="Short unique code"><Input value={f.code} onChange={(e) => set('code', e.target.value.toUpperCase())} placeholder="DXB-EASTER" maxLength={30} /></Field>
          <Field label="Name" required error={fe.name} className="sm:col-span-2"><Input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Dubai Family Getaway" /></Field>
          <Field label="Status"><Select value={f.status} onChange={(e) => set('status', e.target.value)} options={Object.entries(PACKAGE_STATUS).map(([value, s]) => ({ value, label: s.label }))} /></Field>
          <Field label="Destination" required error={fe.destination} className="sm:col-span-2"><Input value={f.destination} onChange={(e) => set('destination', e.target.value)} placeholder="Dubai, UAE" /></Field>
          <Field label="Duration (days)" required error={fe.durationDays}><Input type="number" min="1" value={f.durationDays} onChange={(e) => set('durationDays', e.target.value)} /></Field>
          <Field label="Capacity" hint="Leave empty for unlimited" error={fe.capacity}><Input type="number" min="1" value={f.capacity} onChange={(e) => set('capacity', e.target.value)} /></Field>
          <Field label="Start date"><Input type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field>
          <Field label="End date" error={datesBad ? 'End date is before the start date' : undefined}><Input type="date" value={f.endDate} invalid={!!datesBad} onChange={(e) => set('endDate', e.target.value)} /></Field>
          <Field label="Accommodation" className="sm:col-span-2"><Input value={f.accommodation} onChange={(e) => set('accommodation', e.target.value)} placeholder="e.g. Rove Downtown (4★), breakfast" /></Field>
          <Field label="Currency"><Select value={f.currency} onChange={(e) => set('currency', e.target.value)} options={currencies.map((c) => ({ value: c, label: c }))} /></Field>
          <Field label="Price per person" required error={fe.pricePerPerson}><Input type="number" min="0" step="0.01" value={f.pricePerPerson} onChange={(e) => set('pricePerPerson', e.target.value)} /></Field>
          <Field label="Cost per person" hint="Estimated — used to prefill booking costs"><Input type="number" min="0" step="0.01" value={f.costPerPerson} onChange={(e) => set('costPerPerson', e.target.value)} /></Field>
          <Field label="Coordinator"><MemberSelect value={f.coordinatorId} onChange={(v) => set('coordinatorId', v)} placeholder="No coordinator" /></Field>
          <Field label="Main supplier" className="sm:col-span-2"><SupplierSelect value={f.supplierId} onChange={(v) => set('supplierId', v)} placeholder="No supplier" /></Field>
          <Field label="Description" className="sm:col-span-4"><Textarea rows={2} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <ListEditor label="Inclusions" values={inclusions} onChange={setInc} placeholder="e.g. Airport transfers" />
          <ListEditor label="Exclusions" values={exclusions} onChange={setExc} placeholder="e.g. Visa fees" />
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between"><span className="text-xs font-medium text-body">Itinerary</span>
            <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setDays([...days, { day: days.length + 1, title: '', description: '' }])}>Add day</Button></div>
          {!days.length ? <p className="rounded-lg bg-subtle px-3 py-2 text-xs text-muted">No itinerary yet — add a day for each part of the tour.</p> : (
            <div className="space-y-2">
              {days.map((d, i) => (
                <Card key={i} className="p-3">
                  <div className="flex items-start gap-3">
                    <span className="mt-1.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{i + 1}</span>
                    <div className="grid flex-1 gap-2">
                      <Input aria-label={`Day ${i + 1} title`} value={d.title} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} placeholder="Day title, e.g. Desert safari" />
                      <Textarea aria-label={`Day ${i + 1} description`} rows={2} value={d.description} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} placeholder="Optional details" />
                    </div>
                    <div className="flex flex-col">
                      <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-4" /></IconButton>
                      <IconButton label="Move down" disabled={i === days.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-4" /></IconButton>
                      <IconButton label="Remove day" onClick={() => setDays(days.filter((_, j) => j !== i))}><Trash2 className="size-4" /></IconButton>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
