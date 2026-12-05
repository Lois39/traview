/**
 * Shared financial dialogs used by bookings, customers and the finance module.
 * All submissions are idempotent and only report success once the server confirms.
 */
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, get, idempotencyKey, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { METHOD_LABEL, money, personName, toDateInput } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { CustomerLite, CustomerPicker, MoneyInput, SupplierSelect } from './pickers';
import { Alert, Button, Checkbox, Field, IconButton, Input, Modal, Select, Textarea } from './ui';

const METHODS = Object.entries(METHOD_LABEL).filter(([k]) => k !== 'CARD_ONLINE').map(([value, label]) => ({ value, label }));
const INVALIDATE = ['/bookings', '/invoices', '/payments', '/finance', '/dashboard', '/issues', '/customers', '/supplier-bills', '/suppliers', '/expenses', '/refunds'];
const reportingCcy = () => useAuth.getState().me?.agency?.reportingCurrency ?? 'NGN';

// ───────────────────────── Record customer payment ─────────────────────────

export function RecordPaymentModal({ open, onClose, customer, bookingId, invoiceId, defaultCurrency, onDone }: {
  open: boolean; onClose: () => void; customer?: CustomerLite | null; bookingId?: string | null; invoiceId?: string | null; defaultCurrency?: string; onDone?: (payment: any) => void;
}) {
  const [cust, setCust] = useState<CustomerLite | null>(customer ?? null);
  const [m, setM] = useState({ amount: '', currency: defaultCurrency ?? reportingCcy(), fxRate: '1' });
  const [f, setF] = useState({ method: 'BANK_TRANSFER', reference: '', receivedAt: toDateInput(new Date()), receivingAccount: '', notes: '' });
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [key, setKey] = useState(idempotencyKey());
  const [dup, setDup] = useState<string | null>(null);
  useEffect(() => { if (open) { setKey(idempotencyKey()); setDup(null); setCust(customer ?? null); setAlloc({}); } }, [open]);

  const invoices = useApi<any>(open && cust ? '/invoices' : null, { customerId: cust?.id, open: 'true', pageSize: 50 });
  const openInvoices = (invoices.data?.items ?? []).filter((i: any) => i.currency === m.currency);
  // Pre-fill allocation: the target invoice (or the booking's invoices) oldest first.
  useEffect(() => {
    if (!openInvoices.length || !m.amount) return;
    let remaining = Number(m.amount);
    const ordered = [...openInvoices].sort((a: any, b: any) => Number(b.id === invoiceId) - Number(a.id === invoiceId) || Number(b.bookingId === bookingId) - Number(a.bookingId === bookingId));
    const next: Record<string, string> = {};
    for (const inv of ordered) {
      if (remaining <= 0) break;
      if (invoiceId && inv.id !== invoiceId && bookingId && inv.bookingId !== bookingId) continue;
      const take = Math.min(remaining, Number(inv.balance));
      if (take > 0) { next[inv.id] = take.toFixed(2); remaining -= take; }
    }
    setAlloc(next);
  }, [m.amount, m.currency, invoices.data]);

  const allocated = Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0);
  const unallocated = (Number(m.amount) || 0) - allocated;
  const save = useAction(
    (confirm: boolean) => post('/payments', {
      customerId: cust!.id, bookingId: bookingId ?? null, amount: Number(m.amount), currency: m.currency, fxRate: m.currency === reportingCcy() ? 1 : Number(m.fxRate),
      method: f.method, reference: f.reference || null, receivedAt: new Date(f.receivedAt).toISOString(), receivingAccount: f.receivingAccount || null, notes: f.notes || null,
      idempotencyKey: key, autoAllocate: false, confirmPossibleDuplicate: confirm,
      allocations: Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([invoiceId, v]) => ({ invoiceId, amount: Number(v) })),
    }),
    {
      success: (r: any) => r.duplicate ? 'This payment was already recorded' : `Payment ${r.payment.number} recorded`, invalidate: INVALIDATE,
      onSuccess: (r: any) => { onDone?.(r.payment); onClose(); },
      onError: (e) => { if (e.code === 'POSSIBLE_DUPLICATE') { setDup(e.message); return true; } },
    },
  );
  const valid = cust && Number(m.amount) > 0 && unallocated >= -0.001 && (m.currency === reportingCcy() || Number(m.fxRate) > 0);

  return (
    <Modal open={open} onClose={onClose} title="Record customer payment" description="Money received into the agency's own account. A receipt is generated automatically." size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!valid} onClick={() => save.mutate(!!dup)}>{dup ? 'Yes, record it' : 'Record payment'}</Button></>}>
      <div className="space-y-4">
        <Field label="Customer" required>{customer ? <div className="text-sm font-medium text-ink">{personName(customer)}</div> : <CustomerPicker value={cust} onChange={setCust} allowCreate={false} />}</Field>
        <MoneyInput amount={m.amount} currency={m.currency} fxRate={m.fxRate} onChange={setM} label="Amount received" required />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Method" required><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={METHODS} /></Field>
          <Field label="Date received" required><Input type="date" value={f.receivedAt} max={toDateInput(new Date())} onChange={(e) => setF({ ...f, receivedAt: e.target.value })} /></Field>
          <Field label="Bank / POS reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="e.g. GTB/TRF/558812" /></Field>
        </div>
        <Field label="Receiving account" hint="Optional — which agency account received the money"><Input value={f.receivingAccount} onChange={(e) => setF({ ...f, receivingAccount: e.target.value })} placeholder="GTBank 0123456789" /></Field>
        {cust && (
          <div>
            <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted"><span>Apply to invoices ({m.currency})</span><span>Unallocated: {money(unallocated, m.currency)}</span></div>
            {!openInvoices.length ? <p className="rounded-lg bg-subtle px-3 py-2 text-xs text-muted">No open {m.currency} invoices — the payment will be held as a customer deposit and can be applied later.</p> : (
              <div className="divide-y divide-line rounded-lg border border-line">
                {openInvoices.map((inv: any) => (
                  <div key={inv.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0 text-sm"><div className="font-medium text-ink">{inv.number}</div><div className="text-xs text-muted">{inv.booking?.reference ?? 'No booking'} · balance {money(inv.balance, inv.currency)}</div></div>
                    <Input className="w-36 text-right" type="number" step="0.01" min="0" max={inv.balance} value={alloc[inv.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [inv.id]: e.target.value })} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {unallocated < -0.001 && <Alert tone="bad">Allocations exceed the amount received.</Alert>}
        {dup && <Alert tone="warn" title="Possible duplicate payment">{dup}</Alert>}
      </div>
    </Modal>
  );
}

// ───────────────────────── Invoice ─────────────────────────

interface Line { description: string; quantity: string; unitPrice: string; taxRate: string }

export function CreateInvoiceModal({ open, onClose, customer, booking, onDone }: {
  open: boolean; onClose: () => void; customer?: CustomerLite | null; booking?: { id: string; currency: string; fxRate: string; reference: string; title: string; uninvoiced?: string } | null; onDone?: (inv: any) => void;
}) {
  const [mode, setMode] = useState<'booking' | 'custom'>(booking ? 'booking' : 'custom');
  const [pct, setPct] = useState('');
  const [cust, setCust] = useState<CustomerLite | null>(customer ?? null);
  const [currency, setCurrency] = useState(booking?.currency ?? reportingCcy());
  const [fxRate, setFxRate] = useState(booking?.fxRate ?? '1');
  const [due, setDue] = useState('');
  const [notes, setNotes] = useState('');
  const [issue, setIssue] = useState(true);
  const [lines, setLines] = useState<Line[]>([{ description: '', quantity: '1', unitPrice: '', taxRate: '0' }]);
  useEffect(() => { if (open) { setMode(booking ? 'booking' : 'custom'); setCust(customer ?? null); } }, [open]);
  const total = lines.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitPrice || 0) * (1 + Number(l.taxRate || 0) / 100), 0);

  const save = useAction(
    () => mode === 'booking'
      ? post(`/invoices/from-booking/${booking!.id}`, { percentage: pct ? Number(pct) : undefined, dueDate: due || null, issue })
      : post('/invoices', {
        customerId: cust!.id, bookingId: booking?.id ?? null, currency, fxRate: currency === reportingCcy() ? 1 : Number(fxRate), dueDate: due || null, notes: notes || null, issue,
        lines: lines.filter((l) => l.description && Number(l.unitPrice) >= 0).map((l) => ({ description: l.description, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), taxRate: Number(l.taxRate) })),
      }),
    { success: (r: any) => `Invoice ${r.number} ${r.status === 'DRAFT' ? 'saved as draft' : 'issued'}`, invalidate: INVALIDATE, onSuccess: (r) => { onDone?.(r); onClose(); } },
  );

  return (
    <Modal open={open} onClose={onClose} title="Create invoice" size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={mode === 'custom' && (!cust || total <= 0)} onClick={() => save.mutate(undefined)}>{issue ? 'Create & issue' : 'Save draft'}</Button></>}>
      <div className="space-y-4">
        {booking && (
          <div className="flex gap-2">
            <Button size="sm" variant={mode === 'booking' ? 'subtle' : 'ghost'} onClick={() => setMode('booking')}>From booking</Button>
            <Button size="sm" variant={mode === 'custom' ? 'subtle' : 'ghost'} onClick={() => setMode('custom')}>Custom lines</Button>
          </div>
        )}
        {mode === 'booking' && booking ? (
          <>
            <Alert tone="info">Invoices the uninvoiced part of <strong>{booking.reference}</strong>{booking.uninvoiced ? ` (${money(booking.uninvoiced, reportingCcy())} reporting value)` : ''} using the booking's items and currency ({booking.currency}).</Alert>
            <Field label="Deposit percentage" hint="Leave empty to invoice the full remaining amount"><Input type="number" min="1" max="99" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="e.g. 50" /></Field>
          </>
        ) : (
          <>
            {!customer && <Field label="Customer" required><CustomerPicker value={cust} onChange={setCust} allowCreate={false} /></Field>}
            <MoneyInput label="Currency" amount={total.toFixed(2)} currency={currency} fxRate={fxRate} disabledCurrency={!!booking} onChange={(v) => { setCurrency(v.currency); setFxRate(v.fxRate); }} />
            <div className="space-y-2">
              <div className="grid grid-cols-[1fr_4rem_7rem_4rem_2rem] gap-2 text-xs font-medium text-muted"><span>Description</span><span>Qty</span><span>Unit price</span><span>Tax %</span><span /></div>
              {lines.map((l, i) => (
                <div key={i} className="grid grid-cols-[1fr_4rem_7rem_4rem_2rem] gap-2">
                  <Input value={l.description} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} placeholder="Service description" />
                  <Input type="number" min="1" value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x))} />
                  <Input type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, unitPrice: e.target.value } : x))} />
                  <Input type="number" min="0" max="100" value={l.taxRate} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, taxRate: e.target.value } : x))} />
                  <IconButton label="Remove line" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="size-4" /></IconButton>
                </div>
              ))}
              <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setLines([...lines, { description: '', quantity: '1', unitPrice: '', taxRate: '0' }])}>Add line</Button>
              <div className="text-right text-sm font-semibold text-ink">Total {money(total, currency)}</div>
            </div>
            <Field label="Notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Due date" hint="Defaults to your invoice settings"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          <div className="pt-6"><Checkbox checked={issue} onChange={(e) => setIssue(e.target.checked)} label="Issue now" description="Issued invoices are posted to the ledger and emailed if enabled" /></div>
        </div>
      </div>
    </Modal>
  );
}

// ───────────────────────── Supplier cost ─────────────────────────

export function SupplierCostModal({ open, onClose, bookingId, defaultCurrency, bill, onDone }: {
  open: boolean; onClose: () => void; bookingId?: string | null; defaultCurrency?: string; bill?: any; onDone?: () => void;
}) {
  const editing = !!bill;
  const [supplierId, setSupplierId] = useState<string | null>(bill?.supplierId ?? null);
  const [m, setM] = useState({ amount: bill ? String(bill.amount) : '', currency: bill?.currency ?? defaultCurrency ?? reportingCcy(), fxRate: bill ? String(bill.fxRate) : '1' });
  const [f, setF] = useState({ description: bill?.description ?? '', costStatus: bill?.costStatus === 'ESTIMATED' ? 'ESTIMATED' : 'CONFIRMED', supplierInvoiceNo: bill?.supplierInvoiceNo ?? '', billReceived: !!bill?.billReceivedAt, dueDate: toDateInput(bill?.dueDate), notes: '', reason: '' });
  const save = useAction(
    () => editing
      ? post(`/supplier-bills/${bill.id}/confirm`, { amount: Number(m.amount), fxRate: m.currency === reportingCcy() ? 1 : Number(m.fxRate), reason: f.reason || undefined, dueDate: f.dueDate || null, supplierInvoiceNo: f.supplierInvoiceNo || null, billReceivedAt: f.billReceived ? bill.billReceivedAt ?? new Date().toISOString() : null })
      : post('/supplier-bills', { supplierId, bookingId: bookingId ?? null, description: f.description, currency: m.currency, amount: Number(m.amount), fxRate: m.currency === reportingCcy() ? 1 : Number(m.fxRate), costStatus: f.costStatus, supplierInvoiceNo: f.supplierInvoiceNo || null, billReceivedAt: f.billReceived ? new Date().toISOString() : null, dueDate: f.dueDate || null, notes: f.notes || null }),
    { success: editing ? 'Supplier cost updated' : 'Supplier cost recorded', invalidate: INVALIDATE, onSuccess: () => { onDone?.(); onClose(); } },
  );
  const needsReason = editing && bill.costStatus === 'CONFIRMED' && (Number(m.amount) !== Number(bill.amount));
  return (
    <Modal open={open} onClose={onClose} title={editing ? (bill.costStatus === 'ESTIMATED' ? 'Confirm supplier cost' : 'Adjust supplier cost') : 'Record supplier cost'}
      description="Recording a cost, receiving the supplier's bill and paying the supplier are tracked separately." size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={(!editing && (!supplierId || !f.description)) || !(Number(m.amount) > 0) || (needsReason && f.reason.length < 3)} onClick={() => save.mutate(undefined)}>{editing ? 'Save' : 'Record cost'}</Button></>}>
      <div className="space-y-4">
        {!editing && <Field label="Supplier" required><SupplierSelect value={supplierId} onChange={setSupplierId} /></Field>}
        {!editing && <Field label="Description" required><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="e.g. BA LOS-LHR-LOS net fare + taxes" /></Field>}
        <MoneyInput amount={m.amount} currency={m.currency} fxRate={m.fxRate} disabledCurrency={editing} onChange={setM} label="Cost amount" required />
        {!editing && (
          <Field label="Cost status">
            <Select value={f.costStatus} onChange={(e) => setF({ ...f, costStatus: e.target.value })} options={[{ value: 'CONFIRMED', label: 'Confirmed — the supplier has confirmed this amount' }, { value: 'ESTIMATED', label: 'Estimated — not yet confirmed (profit stays "estimated")' }]} />
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Supplier invoice number"><Input value={f.supplierInvoiceNo} onChange={(e) => setF({ ...f, supplierInvoiceNo: e.target.value })} /></Field>
          <Field label="Payment due date"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        </div>
        <Checkbox checked={f.billReceived} onChange={(e) => setF({ ...f, billReceived: e.target.checked })} label="Supplier's bill / invoice received" />
        {needsReason && <Field label="Reason for adjustment" required hint="The original amount is preserved in the ledger"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>}
      </div>
    </Modal>
  );
}

export function PaySupplierModal({ open, onClose, bill, onDone }: { open: boolean; onClose: () => void; bill: any; onDone?: () => void }) {
  const outstanding = bill ? Number(bill.amount) - Number(bill.amountPaid) : 0;
  const [m, setM] = useState({ amount: outstanding.toFixed(2), currency: bill?.currency ?? 'NGN', fxRate: String(bill?.fxRate ?? 1) });
  const [f, setF] = useState({ method: 'BANK_TRANSFER', reference: '', paidAt: toDateInput(new Date()), notes: '' });
  const [key] = useState(idempotencyKey());
  useEffect(() => { if (bill) setM({ amount: (Number(bill.amount) - Number(bill.amountPaid)).toFixed(2), currency: bill.currency, fxRate: String(bill.fxRate) }); }, [bill?.id]);
  const save = useAction(
    () => post(`/supplier-bills/${bill.id}/payments`, { amount: Number(m.amount), fxRate: m.currency === reportingCcy() ? 1 : Number(m.fxRate), method: f.method, reference: f.reference || null, paidAt: new Date(f.paidAt).toISOString(), notes: f.notes || null, idempotencyKey: key }),
    { success: 'Supplier payment recorded', invalidate: INVALIDATE, onSuccess: () => { onDone?.(); onClose(); } },
  );
  if (!bill) return null;
  return (
    <Modal open={open} onClose={onClose} title={`Pay supplier — ${bill.supplier?.name ?? ''}`} description={`${bill.number}: ${bill.description} · outstanding ${money(outstanding, bill.currency)}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!(Number(m.amount) > 0) || Number(m.amount) > outstanding + 0.001} onClick={() => save.mutate(undefined)}>Record payment</Button></>}>
      <div className="space-y-4">
        <MoneyInput amount={m.amount} currency={m.currency} fxRate={m.fxRate} disabledCurrency onChange={setM} label="Amount paid" required />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Method"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={METHODS} /></Field>
          <Field label="Date paid"><Input type="date" value={f.paidAt} onChange={(e) => setF({ ...f, paidAt: e.target.value })} /></Field>
          <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        </div>
      </div>
    </Modal>
  );
}

// ───────────────────────── Expense ─────────────────────────

export const EXPENSE_CATEGORIES = ['Visa / embassy fees', 'Bank charges', 'Courier & logistics', 'Airport services', 'Travel insurance', 'Commission paid', 'Office & rent', 'Salaries', 'Marketing', 'Utilities & internet', 'Transport', 'Other'];

export function ExpenseModal({ open, onClose, bookingId, defaultCurrency, onDone }: { open: boolean; onClose: () => void; bookingId?: string | null; defaultCurrency?: string; onDone?: () => void }) {
  const [m, setM] = useState({ amount: '', currency: defaultCurrency ?? reportingCcy(), fxRate: '1' });
  const [f, setF] = useState({ category: bookingId ? 'Visa / embassy fees' : 'Office & rent', description: '', expenseDate: toDateInput(new Date()), method: 'BANK_TRANSFER', reference: '', supplierId: null as string | null });
  const save = useAction(
    () => post('/expenses', { ...f, bookingId: bookingId ?? null, currency: m.currency, amount: Number(m.amount), fxRate: m.currency === reportingCcy() ? 1 : Number(m.fxRate), expenseDate: new Date(f.expenseDate).toISOString(), reference: f.reference || null }),
    { success: 'Expense recorded', invalidate: INVALIDATE, onSuccess: () => { onDone?.(); onClose(); } },
  );
  return (
    <Modal open={open} onClose={onClose} title={bookingId ? 'Record booking expense' : 'Record expense'} description={bookingId ? 'Direct costs on this booking reduce its profit.' : 'Operational expenses of the agency.'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!f.description || !(Number(m.amount) > 0)} onClick={() => save.mutate(undefined)}>Record expense</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category" required><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }))} /></Field>
          <Field label="Date" required><Input type="date" value={f.expenseDate} onChange={(e) => setF({ ...f, expenseDate: e.target.value })} /></Field>
        </div>
        <Field label="Description" required><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <MoneyInput amount={m.amount} currency={m.currency} fxRate={m.fxRate} onChange={setM} required />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Paid via"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={METHODS} /></Field>
          <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        </div>
      </div>
    </Modal>
  );
}

// ───────────────────────── Refund request ─────────────────────────

export function RefundRequestModal({ open, onClose, customerId, bookingId, paymentId, onDone }: { open: boolean; onClose: () => void; customerId: string; bookingId?: string | null; paymentId?: string; onDone?: () => void }) {
  const payments = useApi<any>(open ? '/payments' : null, { customerId, status: 'POSTED', pageSize: 50 });
  const [pid, setPid] = useState(paymentId ?? '');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const chosen = useMemo(() => payments.data?.items?.find((p: any) => p.id === pid), [pid, payments.data]);
  const save = useAction(() => post('/refunds', { paymentId: pid, amount: Number(amount), reason, bookingId: bookingId ?? null }), { success: 'Refund requested — awaiting approval', invalidate: INVALIDATE, onSuccess: () => { onDone?.(); onClose(); } });
  return (
    <Modal open={open} onClose={onClose} title="Request refund" description="Refunds must reference the original payment and require approval before payment."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!pid || !(Number(amount) > 0) || reason.length < 3} onClick={() => save.mutate(undefined)}>Request refund</Button></>}>
      <div className="space-y-4">
        <Field label="Original payment" required>
          <Select value={pid} onChange={(e) => setPid(e.target.value)} placeholder="Select payment" options={(payments.data?.items ?? []).map((p: any) => ({ value: p.id, label: `${p.number} · ${money(p.amount, p.currency)} · ${METHOD_LABEL[p.method]}` }))} />
        </Field>
        <Field label={`Refund amount${chosen ? ` (${chosen.currency})` : ''}`} required><Input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Reason" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Flight cancelled by airline; fare refunded less penalty" /></Field>
      </div>
    </Modal>
  );
}

/** Small helper to load a payment for allocation screens. */
export const loadPayment = (id: string) => get(`/payments/${id}`);
export type { ApiError };
