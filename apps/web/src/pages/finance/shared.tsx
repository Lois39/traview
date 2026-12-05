/**
 * Helpers shared by the finance screens (finance tabs + detail pages).
 * Page-specific; generic primitives live in @/components/ui.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { patch, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { CURRENCIES, METHOD_LABEL, money, personName, toDateInput } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { Alert, Badge, Button, Checkbox, Field, Input, Modal, Select, StatusBadge, Textarea, cx } from '@/components/ui';

export const FINANCE_INVALIDATE = ['/bookings', '/invoices', '/payments', '/finance', '/dashboard', '/issues', '/customers', '/supplier-bills', '/suppliers', '/expenses', '/refunds', '/documents', '/reports'];

export const METHOD_OPTIONS = Object.entries(METHOD_LABEL).map(([value, label]) => ({ value, label }));
export const MANUAL_METHOD_OPTIONS = METHOD_OPTIONS.filter((m) => m.value !== 'CARD_ONLINE');

export function useReportingCurrency() {
  return useAuth((s) => s.me?.agency?.reportingCurrency ?? 'NGN');
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Amount in its original currency, with the reporting-currency equivalent underneath
 * when the currency is foreign. Equivalent is display-only.
 */
export function Amount({ value, currency, fxRate, reportingAmount, className, strike, inline }: {
  value: string | number | null | undefined; currency: string; fxRate?: string | number | null; reportingAmount?: string | number | null; className?: string; strike?: boolean; inline?: boolean;
}) {
  const rep = useReportingCurrency();
  const foreign = currency !== rep;
  const equiv = reportingAmount ?? (fxRate != null && value != null && value !== '' ? Number(value) * Number(fxRate) : null);
  return (
    <span className={cx('tabular whitespace-nowrap', strike && 'line-through decoration-faint', className)}>
      {money(value, currency)}
      {foreign && equiv != null && (
        <span className={cx('text-xs font-normal text-muted', inline ? 'ml-1' : 'block')} title={fxRate ? `Rate used: 1 ${currency} = ${Number(fxRate).toLocaleString()} ${rep}` : undefined}>
          ≈ {money(equiv, rep)}
        </span>
      )}
    </span>
  );
}

export const INVOICE_STATUS_LABEL: Record<string, string> = { DRAFT: 'Draft', ISSUED: 'Issued', PARTIALLY_PAID: 'Partly paid', PAID: 'Paid', VOID: 'Void' };
export function InvoiceStatus({ status }: { status: string }) {
  return <StatusBadge status={status} label={INVOICE_STATUS_LABEL[status]} />;
}

export const isOverdue = (inv: { dueDate?: string | null; status: string; balance: string }) =>
  !!inv.dueDate && ['ISSUED', 'PARTIALLY_PAID'].includes(inv.status) && Number(inv.balance) > 0 && new Date(inv.dueDate) < new Date();

export function CustomerLink({ customer }: { customer?: any }) {
  if (!customer) return <span className="text-faint">—</span>;
  return <Link to={`/customers/${customer.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-brand-700 hover:underline">{personName(customer)}</Link>;
}

export function BookingLink({ booking, showTitle }: { booking?: { id: string; reference: string; title?: string } | null; showTitle?: boolean }) {
  if (!booking) return <span className="text-faint">—</span>;
  return (
    <Link to={`/bookings/${booking.id}`} onClick={(e) => e.stopPropagation()} className="text-brand-700 hover:underline">
      {booking.reference}{showTitle && booking.title ? <span className="text-muted"> · {booking.title}</span> : null}
    </Link>
  );
}

/** A reversed / voided record: struck-through with its recorded reason. */
export function CorrectionNote({ label, reason, at }: { label: string; reason?: string | null; at?: string | null }) {
  return (
    <span className="mt-0.5 block text-xs text-muted">
      <Badge tone="neutral" className="mr-1">{label}</Badge>
      {reason ? <>“{reason}”</> : null}
      {at ? <> · {new Date(at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}</> : null}
    </span>
  );
}

/** Generate a branded PDF and open it. Opens the tab first to avoid pop-up blockers. */
export async function generateAndOpen(kind: 'invoice' | 'receipt' | 'quotation' | 'confirmation', id: string) {
  const w = window.open('', '_blank');
  try {
    const { url } = await post<{ url: string }>(`/documents/generate/${kind}/${id}`);
    if (w) w.location.href = url;
    else window.open(url, '_blank');
  } catch (e) {
    w?.close();
    toast.error((e as Error).message);
  }
}

export function PermissionNote({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted">{children}</p>;
}

// ───────────────────────── Supplier form ─────────────────────────

export const SUPPLIER_TYPES = [
  { value: 'AIRLINE', label: 'Airline' }, { value: 'CONSOLIDATOR', label: 'Consolidator' }, { value: 'HOTEL', label: 'Hotel' },
  { value: 'TOUR_OPERATOR', label: 'Tour operator / DMC' }, { value: 'VISA_SERVICE', label: 'Visa service' }, { value: 'TRANSPORT', label: 'Transport' },
  { value: 'INSURANCE', label: 'Insurance' }, { value: 'OTHER', label: 'Other' },
];
export const supplierTypeLabel = (t?: string | null) => SUPPLIER_TYPES.find((s) => s.value === t)?.label ?? (t ? t : '—');

export function SupplierFormModal({ open, onClose, supplier, onDone }: { open: boolean; onClose: () => void; supplier?: any; onDone?: (s: any) => void }) {
  const blank = { name: '', type: 'OTHER', contactName: '', email: '', phone: '', address: '', bankDetails: '', currency: '', paymentTermsDays: '', notes: '', isActive: true };
  const [f, setF] = useState(blank);
  useEffect(() => {
    if (!open) return;
    setF(supplier ? {
      name: supplier.name ?? '', type: supplier.type ?? 'OTHER', contactName: supplier.contactName ?? '', email: supplier.email ?? '', phone: supplier.phone ?? '',
      address: supplier.address ?? '', bankDetails: supplier.bankDetails ?? '', currency: supplier.currency ?? '',
      paymentTermsDays: supplier.paymentTermsDays != null ? String(supplier.paymentTermsDays) : '', notes: supplier.notes ?? '', isActive: supplier.isActive ?? true,
    } : blank);
  }, [open, supplier?.id]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useAction(
    () => {
      const body = {
        name: f.name.trim(), type: f.type, contactName: f.contactName || null, email: f.email || null, phone: f.phone || null, address: f.address || null,
        bankDetails: f.bankDetails || null, currency: f.currency || null, paymentTermsDays: f.paymentTermsDays === '' ? null : Number(f.paymentTermsDays), notes: f.notes || null, isActive: f.isActive,
      };
      return supplier ? patch(`/suppliers/${supplier.id}`, body) : post('/suppliers', body);
    },
    { success: supplier ? 'Supplier updated' : 'Supplier added', invalidate: ['/suppliers', '/supplier-bills'], onSuccess: (r) => { onDone?.(r); onClose(); } },
  );
  const emailBad = !!f.email && !/^\S+@\S+\.\S+$/.test(f.email);
  const termsBad = f.paymentTermsDays !== '' && !(Number(f.paymentTermsDays) >= 0 && Number(f.paymentTermsDays) <= 365 && Number.isInteger(Number(f.paymentTermsDays)));
  return (
    <Modal open={open} onClose={onClose} title={supplier ? `Edit ${supplier.name}` : 'Add supplier'} description="Airlines, consolidators, hotels, DMCs and other providers you pay." size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!f.name.trim() || emailBad || termsBad} onClick={() => save.mutate(undefined)}>{supplier ? 'Save changes' : 'Add supplier'}</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Supplier name" required><Input autoFocus value={f.name} onChange={set('name')} placeholder="e.g. Lagoon Air Consolidators" /></Field>
          <Field label="Type"><Select value={f.type} onChange={set('type')} options={SUPPLIER_TYPES} /></Field>
          <Field label="Contact person"><Input value={f.contactName} onChange={set('contactName')} /></Field>
          <Field label="Email" error={emailBad ? 'Enter a valid email address' : undefined}><Input type="email" value={f.email} invalid={emailBad} onChange={set('email')} /></Field>
          <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
          <Field label="Usual billing currency"><Select value={f.currency} onChange={set('currency')} placeholder="Not set" options={CURRENCIES.map((c) => ({ value: c, label: c }))} /></Field>
          <Field label="Payment terms (days)" hint="Used to set a due date on new confirmed costs" error={termsBad ? 'Enter 0–365 days' : undefined}>
            <Input type="number" min={0} max={365} step={1} value={f.paymentTermsDays} invalid={termsBad} onChange={set('paymentTermsDays')} placeholder="e.g. 7" />
          </Field>
        </div>
        <Field label="Address"><Input value={f.address} onChange={set('address')} /></Field>
        <Field label="Bank details" hint="Account name, number and bank — shown to staff when paying this supplier"><Textarea rows={2} value={f.bankDetails} onChange={set('bankDetails')} /></Field>
        <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={set('notes')} /></Field>
        {supplier && <Checkbox checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} label="Active" description="Inactive suppliers stay on record but are hidden from new cost entry." />}
      </div>
    </Modal>
  );
}

// ───────────────────────── Refund payout ─────────────────────────

export function PayRefundModal({ refund, onClose }: { refund: any | null; onClose: () => void }) {
  const [f, setF] = useState({ method: 'BANK_TRANSFER', reference: '', paidAt: toDateInput(new Date()) });
  useEffect(() => { if (refund) setF({ method: 'BANK_TRANSFER', reference: '', paidAt: toDateInput(new Date()) }); }, [refund?.id]);
  const pay = useAction(
    () => post(`/refunds/${refund.id}/pay`, { method: f.method, reference: f.reference || null, paidAt: f.paidAt ? new Date(f.paidAt).toISOString() : null }),
    { success: 'Refund marked as paid', invalidate: FINANCE_INVALIDATE, onSuccess: onClose },
  );
  if (!refund) return null;
  return (
    <Modal open onClose={onClose} title={`Mark refund ${refund.number} as paid`} description={`Record that ${money(refund.amount, refund.currency)} has left the agency's account to the customer.`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={pay.isPending} onClick={() => pay.mutate(undefined)}>Mark as paid</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Paid via" required><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={MANUAL_METHOD_OPTIONS} /></Field>
          <Field label="Date paid"><Input type="date" value={f.paidAt} max={toDateInput(new Date())} onChange={(e) => setF({ ...f, paidAt: e.target.value })} /></Field>
        </div>
        <Field label="Bank / transfer reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Alert tone="info">This reduces cash in the books. It cannot be edited afterwards.</Alert>
      </div>
    </Modal>
  );
}
