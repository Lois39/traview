import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CustomerPicker, MemberSelect, type CustomerLite } from '@/components/pickers';
import { Alert, Badge, Button, ConfirmDialog, Field, Input, Modal, Select, Tabs, Textarea, type Tone } from '@/components/ui';
import { patch, post } from '@/lib/api';
import { useAuth, useCan } from '@/lib/auth';
import { CURRENCIES, SERVICE_LABEL, SOURCE_LABEL, STAGE_LABEL, toDateInput, toDateTimeInput } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';

export const STAGES = ['NEW', 'CONTACTED', 'REQUIREMENTS_COLLECTED', 'QUOTATION_IN_PREPARATION', 'QUOTATION_SENT', 'FOLLOW_UP_REQUIRED', 'CONVERTED', 'LOST'] as const;
export const OPEN_STAGES = STAGES.filter((s) => s !== 'CONVERTED' && s !== 'LOST');
export const STAGE_OPTIONS = STAGES.map((s) => ({ value: s, label: STAGE_LABEL[s] ?? s }));
export const SOURCE_OPTIONS = Object.entries(SOURCE_LABEL).map(([value, label]) => ({ value, label }));
export const SERVICE_OPTIONS = Object.entries(SERVICE_LABEL).map(([value, label]) => ({ value, label }));

export const STAGE_TONE: Record<string, Tone> = {
  NEW: 'info', CONTACTED: 'brand', REQUIREMENTS_COLLECTED: 'brand', QUOTATION_IN_PREPARATION: 'warn', QUOTATION_SENT: 'info',
  FOLLOW_UP_REQUIRED: 'risk', CONVERTED: 'ok', LOST: 'neutral',
};

const SOURCE_TONE: Record<string, Tone> = { WHATSAPP: 'ok', INSTAGRAM: 'risk', FACEBOOK: 'info', PHONE: 'brand', REFERRAL: 'warn', WALK_IN: 'neutral', EMAIL: 'info', WEBSITE: 'brand', OTHER: 'neutral' };

export function SourceBadge({ source }: { source: string }) {
  return <Badge tone={SOURCE_TONE[source] ?? 'neutral'}>{SOURCE_LABEL[source] ?? source}</Badge>;
}

export function StageBadge({ stage }: { stage: string }) {
  return <Badge tone={STAGE_TONE[stage] ?? 'neutral'} dot>{STAGE_LABEL[stage] ?? stage}</Badge>;
}

export const isFollowUpOverdue = (e: { followUpAt?: string | null; stage: string }) =>
  !!e.followUpAt && !['CONVERTED', 'LOST'].includes(e.stage) && new Date(e.followUpAt) < new Date();

/** Tabs shared by the enquiry pipeline and quotation list. */
export function SalesTabs({ value }: { value: 'enquiries' | 'quotations' }) {
  const navigate = useNavigate();
  const can = useCan();
  return (
    <Tabs className="mb-5" value={value} onChange={(v) => navigate(v === 'quotations' ? '/quotations' : '/enquiries')}
      tabs={[{ value: 'enquiries', label: 'Enquiry pipeline', hidden: !can('enquiries.view') }, { value: 'quotations', label: 'Quotations', hidden: !can('quotations.view') }]} />
  );
}

/** Stage change with mandatory reason when marking lost. */
export function useStageChange() {
  const [lost, setLost] = useState<{ id: string; title: string } | null>(null);
  const mutation = useAction(
    (v: { id: string; stage: string; lostReason?: string }) => patch(`/enquiries/${v.id}`, { stage: v.stage, ...(v.lostReason ? { lostReason: v.lostReason } : {}) }),
    { success: (r: any) => `Moved to ${STAGE_LABEL[r.stage] ?? r.stage}`, invalidate: ['/enquiries', '/customers', '/dashboard', '/issues'], onSuccess: () => setLost(null) },
  );
  const change = (e: { id: string; title: string; stage: string }, stage: string) => {
    if (stage === e.stage) return;
    if (stage === 'LOST') setLost({ id: e.id, title: e.title });
    else mutation.mutate({ id: e.id, stage });
  };
  const dialog = (
    <ConfirmDialog
      open={!!lost} onClose={() => setLost(null)} loading={mutation.isPending}
      title="Mark enquiry as lost" description={lost ? <>Why was <strong>{lost.title}</strong> lost? This helps you understand which channels and services convert.</> : null}
      reason reasonLabel="Reason (e.g. price too high, booked elsewhere, no response)" confirmLabel="Mark as lost" tone="danger"
      onConfirm={(reason) => lost && mutation.mutate({ id: lost.id, stage: 'LOST', lostReason: reason })}
    />
  );
  return { change, dialog, pending: mutation.isPending, pendingId: mutation.isPending ? mutation.variables?.id : undefined };
}

interface EnquiryForm {
  serviceType: string; source: string; title: string; requirements: string; destination: string; travelDate: string; returnDate: string;
  travellers: string; budgetAmount: string; budgetCurrency: string; assignedToId: string | null; followUpAt: string;
}

/** Create or edit an enquiry. */
export function EnquiryModal({ open, onClose, enquiry, customerId, onSaved }: { open: boolean; onClose: () => void; enquiry?: any; customerId?: string | null; onSaved?: (e: any) => void }) {
  const reporting = useAuth((s) => s.me?.agency?.reportingCurrency ?? 'NGN');
  const supported = useAuth((s) => s.me?.agency?.supportedCurrencies) ?? CURRENCIES;
  const editing = !!enquiry;
  const blank = (): EnquiryForm => ({
    serviceType: enquiry?.serviceType ?? 'FLIGHT', source: enquiry?.source ?? 'WHATSAPP', title: enquiry?.title ?? '', requirements: enquiry?.requirements ?? '',
    destination: enquiry?.destination ?? '', travelDate: toDateInput(enquiry?.travelDate), returnDate: toDateInput(enquiry?.returnDate),
    travellers: enquiry?.travellers ? String(enquiry.travellers) : '', budgetAmount: enquiry?.budgetAmount ? String(Number(enquiry.budgetAmount)) : '',
    budgetCurrency: enquiry?.budgetCurrency ?? reporting, assignedToId: enquiry?.assignedToId ?? null, followUpAt: toDateTimeInput(enquiry?.followUpAt),
  });
  const [f, setF] = useState<EnquiryForm>(blank);
  const [customer, setCustomer] = useState<CustomerLite | null>(null);
  const [touched, setTouched] = useState(false);
  const prefill = useApi<any>(open && !editing && customerId ? `/customers/${customerId}` : null);

  useEffect(() => { if (open) { setF(blank()); setTouched(false); if (!customerId) setCustomer(null); } }, [open, enquiry?.id]);
  useEffect(() => { if (prefill.data && open) setCustomer(prefill.data); }, [prefill.data, open]);

  const set = <K extends keyof EnquiryForm>(k: K, v: EnquiryForm[K]) => setF((p) => ({ ...p, [k]: v }));

  const save = useAction(
    () => {
      const body = {
        serviceType: f.serviceType, source: f.source, title: f.title.trim(), requirements: f.requirements.trim() || null, destination: f.destination.trim() || null,
        travelDate: f.travelDate || null, returnDate: f.returnDate || null, travellers: f.travellers ? Number(f.travellers) : null,
        budgetAmount: f.budgetAmount ? Number(f.budgetAmount) : null, budgetCurrency: f.budgetAmount ? f.budgetCurrency : null,
        assignedToId: f.assignedToId || null, followUpAt: f.followUpAt ? new Date(f.followUpAt).toISOString() : null,
      };
      return editing ? patch(`/enquiries/${enquiry.id}`, body) : post('/enquiries', { ...body, customerId: customer!.id, followUpAt: body.followUpAt ?? undefined });
    },
    { success: editing ? 'Enquiry updated' : (r: any) => `Enquiry ${r.reference} created`, invalidate: ['/enquiries', '/customers', '/dashboard'], onSuccess: (r) => { onSaved?.(r); onClose(); } },
  );

  const dateErr = f.travelDate && f.returnDate && f.returnDate < f.travelDate ? 'Return date is before the travel date' : undefined;
  const titleErr = touched && !f.title.trim() ? 'Give the enquiry a short title' : undefined;
  const custErr = touched && !editing && !customer;
  const submit = () => {
    setTouched(true);
    if (!f.title.trim() || (!editing && !customer) || dateErr) return;
    save.mutate(undefined);
  };
  const suggestTitle = () => {
    if (f.title || !f.destination) return;
    set('title', `${SERVICE_LABEL[f.serviceType] ?? ''} — ${f.destination}`.trim());
  };

  return (
    <Modal open={open} onClose={onClose} size="lg" title={editing ? `Edit enquiry ${enquiry.reference}` : 'New enquiry'}
      description={editing ? undefined : 'Log what the customer asked for. A follow-up is scheduled for tomorrow if you leave it empty.'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={submit}>{editing ? 'Save changes' : 'Create enquiry'}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {!editing && (
          <Field label="Customer" required className="sm:col-span-2" error={custErr ? 'Choose or create a customer' : undefined}>
            {prefill.isLoading && customerId ? <Input disabled value="Loading customer…" /> : <CustomerPicker value={customer} onChange={setCustomer} invalid={custErr} />}
          </Field>
        )}
        <Field label="Service" required><Select value={f.serviceType} onChange={(e) => set('serviceType', e.target.value)} options={SERVICE_OPTIONS} /></Field>
        <Field label="Channel / source" required><Select value={f.source} onChange={(e) => set('source', e.target.value)} options={SOURCE_OPTIONS} /></Field>
        <Field label="Destination"><Input value={f.destination} onChange={(e) => set('destination', e.target.value)} onBlur={suggestTitle} placeholder="e.g. London, Dubai, Canada" /></Field>
        <Field label="Title" required error={titleErr}><Input value={f.title} onChange={(e) => set('title', e.target.value)} invalid={!!titleErr} placeholder="e.g. Family trip to Dubai for Easter" /></Field>
        <Field label="Requirements" className="sm:col-span-2" hint="Dates flexibility, preferred airline, hotel class, visa type, special requests…">
          <Textarea rows={4} value={f.requirements} onChange={(e) => set('requirements', e.target.value)} />
        </Field>
        <Field label="Travel date"><Input type="date" value={f.travelDate} onChange={(e) => set('travelDate', e.target.value)} /></Field>
        <Field label="Return date" error={dateErr}><Input type="date" value={f.returnDate} min={f.travelDate || undefined} invalid={!!dateErr} onChange={(e) => set('returnDate', e.target.value)} /></Field>
        <Field label="Travellers"><Input type="number" min={1} step={1} value={f.travellers} onChange={(e) => set('travellers', e.target.value)} /></Field>
        <Field label="Budget">
          <div className="flex gap-2">
            <Input type="number" min={0} step="0.01" inputMode="decimal" value={f.budgetAmount} onChange={(e) => set('budgetAmount', e.target.value)} placeholder="Optional" />
            <Select className="w-24 shrink-0" aria-label="Budget currency" value={f.budgetCurrency} onChange={(e) => set('budgetCurrency', e.target.value)} options={supported.map((c) => ({ value: c, label: c }))} />
          </div>
        </Field>
        <Field label="Assigned to" hint={editing ? undefined : 'Defaults to you'}><MemberSelect value={f.assignedToId} onChange={(v) => set('assignedToId', v)} /></Field>
        <Field label="Next follow-up"><Input type="datetime-local" value={f.followUpAt} onChange={(e) => set('followUpAt', e.target.value)} /></Field>
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
      {editing && enquiry.stage === 'LOST' && enquiry.lostReason && <Alert tone="info" className="mt-4" title="Lost reason">{enquiry.lostReason}</Alert>}
    </Modal>
  );
}
