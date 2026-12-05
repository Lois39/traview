import { Check, Copy, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { patch, post } from '@/lib/api';
import { money, toDateInput } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { Alert, Button, Field, IconButton, Input, Modal, Textarea } from '@/components/ui';
import { FINANCE_INVALIDATE } from './shared';

interface Line { description: string; quantity: string; unitPrice: string; taxRate: string }

/** Edit a draft invoice. Issued invoices are corrected with credit notes, never edited. */
export function EditDraftInvoiceModal({ invoice, open, onClose }: { invoice: any; open: boolean; onClose: () => void }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [f, setF] = useState({ dueDate: '', notes: '', terms: '', discount: '' });
  useEffect(() => {
    if (!open) return;
    setLines(invoice.lines.map((l: any) => ({ description: l.description, quantity: String(Number(l.quantity)), unitPrice: String(Number(l.unitPrice)), taxRate: String(Number(l.taxRate ?? 0)) })));
    setF({ dueDate: toDateInput(invoice.dueDate), notes: invoice.notes ?? '', terms: invoice.terms ?? '', discount: Number(invoice.discount) ? String(Number(invoice.discount)) : '' });
  }, [open, invoice.id]);
  const setLine = (i: number, k: keyof Line, v: string) => setLines(lines.map((l, idx) => (idx === i ? { ...l, [k]: v } : l)));
  // Preview only — the server computes the authoritative totals.
  const sub = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0);
  const tax = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * ((Number(l.taxRate) || 0) / 100), 0);
  const total = sub + tax - (Number(f.discount) || 0);
  const valid = lines.length > 0 && lines.every((l) => l.description.trim() && Number(l.quantity) > 0 && Number(l.unitPrice) >= 0 && l.unitPrice !== '') && total >= 0;
  const save = useAction(
    () => patch(`/invoices/${invoice.id}`, {
      dueDate: f.dueDate || null, notes: f.notes || null, terms: f.terms || null, discount: Number(f.discount) || 0,
      lines: lines.map((l) => ({ description: l.description.trim(), quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), taxRate: Number(l.taxRate) || 0 })),
    }),
    { success: 'Draft invoice updated', invalidate: FINANCE_INVALIDATE, onSuccess: onClose },
  );
  return (
    <Modal open={open} onClose={onClose} title={`Edit draft ${invoice.number}`} description="Drafts can be changed freely until issued." size="xl"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!valid} onClick={() => save.mutate(undefined)}>Save draft</Button></>}>
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="hidden grid-cols-[1fr_80px_140px_80px_32px] gap-2 text-xs font-medium text-muted sm:grid"><span>Description</span><span>Qty</span><span>Unit price ({invoice.currency})</span><span>Tax %</span><span /></div>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border border-line p-2 sm:grid-cols-[1fr_80px_140px_80px_32px] sm:border-0 sm:p-0">
              <Input aria-label="Description" className="col-span-2 sm:col-span-1" value={l.description} onChange={(e) => setLine(i, 'description', e.target.value)} placeholder="Description" />
              <Input aria-label="Quantity" type="number" min="0" step="1" value={l.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} />
              <Input aria-label="Unit price" type="number" min="0" step="0.01" className="text-right" value={l.unitPrice} onChange={(e) => setLine(i, 'unitPrice', e.target.value)} />
              <Input aria-label="Tax rate" type="number" min="0" max="100" step="0.01" value={l.taxRate} onChange={(e) => setLine(i, 'taxRate', e.target.value)} />
              <IconButton label="Remove line" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, idx) => idx !== i))}><Trash2 className="size-4" /></IconButton>
            </div>
          ))}
          <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setLines([...lines, { description: '', quantity: '1', unitPrice: '', taxRate: '0' }])}>Add line</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={`Discount (${invoice.currency})`}><Input type="number" min="0" step="0.01" value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} /></Field>
          <Field label="Due date"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
          <div className="rounded-lg bg-subtle px-3 py-2 text-sm">
            <div className="text-xs text-muted">Estimated total</div>
            <div className={total < 0 ? 'font-semibold text-bad' : 'font-semibold text-ink tabular'}>{money(total, invoice.currency)}</div>
          </div>
        </div>
        <Field label="Notes to customer"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <Field label="Terms"><Textarea rows={2} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></Field>
        {total < 0 && <Alert tone="bad">Discount cannot exceed the invoice amount.</Alert>}
      </div>
    </Modal>
  );
}

export function CreditNoteModal({ invoice, open, onClose }: { invoice: any; open: boolean; onClose: () => void }) {
  const max = Number(invoice.total) - Number(invoice.amountCredited);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) { setAmount(''); setReason(''); } }, [open]);
  const save = useAction(() => post(`/invoices/${invoice.id}/credit-notes`, { amount: Number(amount), reason: reason.trim() }), { success: (r: any) => `Credit note ${r?.number ?? ''} issued`, invalidate: FINANCE_INVALIDATE, onSuccess: onClose });
  const tooMuch = Number(amount) > max + 0.001;
  return (
    <Modal open={open} onClose={onClose} title={`Credit note on ${invoice.number}`} size="sm"
      description="Reduces what the customer owes without changing the original invoice. Both stay on record."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!(Number(amount) > 0) || tooMuch || reason.trim().length < 3} onClick={() => save.mutate(undefined)}>Issue credit note</Button></>}>
      <div className="space-y-4">
        <Field label={`Amount (${invoice.currency})`} required hint={`Up to ${money(max, invoice.currency)}`} error={tooMuch ? `Cannot exceed ${money(max, invoice.currency)}` : undefined}>
          <Input autoFocus type="number" min="0" step="0.01" max={max} invalid={tooMuch} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Reason" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Hotel downgraded at customer's request" /></Field>
      </div>
    </Modal>
  );
}

/** Creates a Paystack checkout link for the outstanding balance. */
export function PaymentLinkModal({ invoice, open, onClose }: { invoice: any; open: boolean; onClose: () => void }) {
  const [state, setState] = useState<{ url?: string; error?: string }>({});
  const [copied, setCopied] = useState(false);
  const create = useAction(() => post<{ url: string; reference: string }>(`/invoices/${invoice.id}/payment-link`), {
    onSuccess: (r) => setState({ url: r.url }),
    onError: (e) => { setState({ error: e.message }); return true; },
  });
  const started = useRef(false); // guards against double creation (StrictMode / re-render)
  useEffect(() => {
    if (!open) { started.current = false; return; }
    if (started.current) return;
    started.current = true;
    setState({}); setCopied(false); create.mutate(undefined);
  }, [open]);
  const notConnected = state.error && /paystack|settings/i.test(state.error);
  const copy = async () => {
    if (!state.url) return;
    try { await navigator.clipboard.writeText(state.url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard unavailable — user can select the text */ }
  };
  return (
    <Modal open={open} onClose={onClose} title="Online payment link" description={`Customer pays the outstanding ${money(invoice.balance, invoice.currency)} by card or transfer through your agency's Paystack account.`}
      footer={<Button onClick={onClose}>Close</Button>}>
      {create.isPending ? <div className="py-6 text-center text-sm text-muted">Creating link…</div>
        : state.error ? (
          <Alert tone={notConnected ? 'warn' : 'bad'} title={notConnected ? 'Paystack is not connected' : 'Could not create the link'}
            action={notConnected ? <Link to="/settings/payments"><Button size="sm">Open payment settings</Button></Link> : <Button size="sm" onClick={() => create.mutate(undefined)}>Try again</Button>}>
            {state.error}
          </Alert>
        ) : state.url ? (
          <div className="space-y-3">
            <Field label="Payment link">
              <div className="flex gap-2">
                <Input readOnly value={state.url} onFocus={(e) => e.currentTarget.select()} />
                <Button icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
              </div>
            </Field>
            <a href={state.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">Open checkout page <ExternalLink className="size-3.5" /></a>
            <p className="text-xs text-muted">When the customer pays, the payment is recorded and applied to this invoice automatically once Paystack confirms it. Until then the invoice stays unpaid.</p>
          </div>
        ) : null}
    </Modal>
  );
}
