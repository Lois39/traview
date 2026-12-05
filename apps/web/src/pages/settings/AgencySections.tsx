import { Building2, Copy, KeyRound, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { del, patch, post, put } from '@/lib/api';
import { fmtDateTime, relative } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, DataTable, EmptyState, ErrorState, Field, IconButton, Input, Loading, Modal, Select, Textarea, ConfirmDialog,
} from '@/components/ui';
import { COUNTRIES, CURRENCY_LABEL, LogoUploader, NG_STATES, NUMBERING_FIELDS, refreshMe, TIMEZONES, useAgency } from './shared';

const SUPPORTED = ['NGN', 'USD', 'GBP', 'EUR'];

/** Renders children with the loaded agency record, handling loading/error states. */
export function WithAgency({ children }: { children: (agency: any) => ReactNode }) {
  const q = useAgency();
  if (q.isLoading) return <Card><Loading /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  return <>{children(q.data)}</>;
}

export function SaveFooter({ dirty, loading, onSave, onReset, label = 'Save changes' }: { dirty: boolean; loading?: boolean; onSave: () => void; onReset?: () => void; label?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
      {dirty && <span className="mr-auto text-xs text-warn">Unsaved changes</span>}
      {onReset && <Button variant="ghost" disabled={!dirty || loading} onClick={onReset}>Discard</Button>}
      <Button variant="primary" loading={loading} disabled={!dirty} onClick={onSave}>{label}</Button>
    </div>
  );
}

// ───────────────────────── Business profile ─────────────────────────

export function ProfileSection() {
  return <WithAgency>{(a) => <ProfileForm key={a.updatedAt} agency={a} />}</WithAgency>;
}

function ProfileForm({ agency }: { agency: any }) {
  const initial = {
    name: agency.name ?? '', email: agency.email ?? '', phone: agency.phone ?? '', website: agency.website ?? '', address: agency.address ?? '', city: agency.city ?? '',
    state: agency.state ?? '', country: agency.country ?? 'NG', registrationNumber: agency.registrationNumber ?? '', brandColor: agency.brandColor ?? '#0f766e',
  };
  const [f, setF] = useState(initial);
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = useAction(() => {
    if (f.name.trim().length < 2) throw new Error('Enter your agency name');
    if (!/^#[0-9a-fA-F]{6}$/.test(f.brandColor)) throw new Error('Brand colour must be a hex value like #0f766e');
    const opt = (v: string) => v.trim() || null; // null clears the field
    return patch('/agency', {
      name: f.name.trim(), email: f.email.trim() || null, phone: opt(f.phone), website: opt(f.website), address: opt(f.address), city: opt(f.city), state: opt(f.state),
      country: f.country, registrationNumber: opt(f.registrationNumber), brandColor: f.brandColor,
    });
  }, { success: 'Business profile saved', invalidate: ['/agency'], onSuccess: () => refreshMe().catch(() => null) });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Logo" description="Appears on invoices, receipts, quotations and booking confirmations." />
        <CardBody><LogoUploader /></CardBody>
      </Card>
      <Card>
        <CardHeader title="Business details" description="How your agency appears to customers on documents and messages." />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <Field label="Agency name" required htmlFor="p-name" className="sm:col-span-2"><Input id="p-name" value={f.name} onChange={set('name')} /></Field>
          <Field label="Business email" htmlFor="p-email"><Input id="p-email" type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="Business phone" htmlFor="p-phone"><Input id="p-phone" type="tel" value={f.phone} onChange={set('phone')} /></Field>
          <Field label="Website" htmlFor="p-web"><Input id="p-web" value={f.website} onChange={set('website')} placeholder="youragency.com" /></Field>
          <Field label="Registration number (CAC)" htmlFor="p-reg"><Input id="p-reg" value={f.registrationNumber} onChange={set('registrationNumber')} /></Field>
          <Field label="Address" htmlFor="p-addr" className="sm:col-span-2"><Input id="p-addr" value={f.address} onChange={set('address')} /></Field>
          <Field label="City" htmlFor="p-city"><Input id="p-city" value={f.city} onChange={set('city')} /></Field>
          <Field label="State" htmlFor="p-state">
            {f.country === 'NG'
              ? <Select id="p-state" value={f.state} onChange={set('state')} placeholder="Select state" options={NG_STATES.includes(f.state) || !f.state ? NG_STATES.map((s) => ({ value: s, label: s })) : [{ value: f.state, label: f.state }, ...NG_STATES.map((s) => ({ value: s, label: s }))]} />
              : <Input id="p-state" value={f.state} onChange={set('state')} />}
          </Field>
          <Field label="Country" htmlFor="p-country"><Select id="p-country" value={f.country} onChange={set('country')} options={COUNTRIES.some((c) => c.value === f.country) ? COUNTRIES : [{ value: f.country, label: f.country }, ...COUNTRIES]} /></Field>
          <Field label="Brand colour" htmlFor="p-color">
            <div className="flex items-center gap-2">
              <input type="color" aria-label="Pick brand colour" value={/^#[0-9a-fA-F]{6}$/.test(f.brandColor) ? f.brandColor : '#0f766e'} onChange={set('brandColor')} className="h-9 w-12 cursor-pointer rounded-lg border border-line-strong bg-surface p-1" />
              <Input id="p-color" value={f.brandColor} onChange={set('brandColor')} className="max-w-32 font-mono" />
            </div>
          </Field>
        </CardBody>
        <SaveFooter dirty={dirty} loading={save.isPending} onSave={() => save.mutate(undefined)} onReset={() => setF(initial)} />
      </Card>
    </div>
  );
}

// ───────────────────────── Currencies & region ─────────────────────────

export function RegionSection() {
  return <WithAgency>{(a) => <RegionForm key={a.updatedAt} agency={a} />}</WithAgency>;
}

function RegionForm({ agency }: { agency: any }) {
  const initial = { reportingCurrency: agency.reportingCurrency ?? 'NGN', supportedCurrencies: (agency.supportedCurrencies ?? SUPPORTED) as string[], timezone: agency.timezone ?? 'Africa/Lagos' };
  const [f, setF] = useState(initial);
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  const save = useAction(() => patch('/agency', {
    reportingCurrency: f.reportingCurrency, supportedCurrencies: Array.from(new Set([f.reportingCurrency, ...f.supportedCurrencies])), timezone: f.timezone,
  }), { success: 'Currency and region saved', invalidate: ['/agency'], onSuccess: () => refreshMe().catch(() => null) });
  const allCcy = Array.from(new Set([...SUPPORTED, ...initial.supportedCurrencies]));

  return (
    <Card>
      <CardHeader title="Currencies & region" description="Reporting currency, currencies you sell in, and your local time zone." />
      <CardBody className="space-y-5">
        <Field label="Reporting currency" htmlFor="rg-ccy" hint="Profit, balances and reports are calculated in this currency. It is locked once financial transactions have been recorded.">
          <Select id="rg-ccy" className="max-w-sm" value={f.reportingCurrency} onChange={(e) => setF({ ...f, reportingCurrency: e.target.value, supportedCurrencies: Array.from(new Set([e.target.value, ...f.supportedCurrencies])) })} options={allCcy.map((c) => ({ value: c, label: CURRENCY_LABEL[c] ?? c }))} />
        </Field>
        <fieldset>
          <legend className="text-xs font-medium text-body">Currencies you sell in</legend>
          <p className="mb-2 text-xs text-muted">Used for quotations, invoices, payments and supplier costs. Each foreign-currency transaction records its own exchange rate.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {allCcy.map((c) => (
              <Checkbox key={c} label={CURRENCY_LABEL[c] ?? c} checked={f.supportedCurrencies.includes(c)} disabled={c === f.reportingCurrency}
                description={c === f.reportingCurrency ? 'Reporting currency' : undefined}
                onChange={(e) => setF({ ...f, supportedCurrencies: e.target.checked ? [...f.supportedCurrencies, c] : f.supportedCurrencies.filter((x) => x !== c) })} />
            ))}
          </div>
        </fieldset>
        <Field label="Time zone" htmlFor="rg-tz" hint="Deadlines, reminders and reports use this time zone.">
          <Select id="rg-tz" className="max-w-sm" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} options={TIMEZONES.some((t) => t.value === f.timezone) ? TIMEZONES : [...TIMEZONES, { value: f.timezone, label: f.timezone }]} />
        </Field>
      </CardBody>
      <SaveFooter dirty={dirty} loading={save.isPending} onSave={() => save.mutate(undefined)} onReset={() => setF(initial)} />
    </Card>
  );
}

// ───────────────────────── Invoices & numbering ─────────────────────────

interface BankAccount { bank: string; accountName: string; accountNumber: string; currency: string }

export function InvoicesSection() {
  return <WithAgency>{(a) => <InvoicesForm key={a.updatedAt} agency={a} />}</WithAgency>;
}

function InvoicesForm({ agency }: { agency: any }) {
  const s = agency.settings ?? {};
  const initial = {
    numbering: Object.fromEntries(NUMBERING_FIELDS.map((n) => [n.key, s.numbering?.[n.key] ?? n.example])) as Record<string, string>,
    dueDays: String(s.invoice?.dueDays ?? 7),
    paymentInstructions: s.invoice?.paymentInstructions ?? '',
    terms: s.invoice?.terms ?? '',
    bankAccounts: (s.invoice?.bankAccounts ?? []) as BankAccount[],
    validityDays: String(s.quotation?.validityDays ?? 3),
    quotationTerms: s.quotation?.terms ?? '',
  };
  const [f, setF] = useState(initial);
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  const ccys: string[] = agency.supportedCurrencies?.length ? agency.supportedCurrencies : SUPPORTED;

  const save = useAction(() => {
    const bad = f.bankAccounts.find((b) => !b.bank.trim() || !b.accountName.trim() || !b.accountNumber.trim());
    if (bad) throw new Error('Complete or remove each bank account row');
    if (NUMBERING_FIELDS.some((n) => !f.numbering[n.key]?.trim())) throw new Error('Every document type needs a prefix');
    return put('/agency/settings', {
      numbering: Object.fromEntries(Object.entries(f.numbering).map(([k, v]) => [k, v.trim().toUpperCase()])),
      invoice: { dueDays: Number(f.dueDays) || 0, paymentInstructions: f.paymentInstructions.trim() || null, terms: f.terms.trim() || null, bankAccounts: f.bankAccounts.map((b) => ({ bank: b.bank.trim(), accountName: b.accountName.trim(), accountNumber: b.accountNumber.trim(), currency: b.currency })) },
      quotation: { validityDays: Math.max(1, Number(f.validityDays) || 1), terms: f.quotationTerms.trim() || null },
    });
  }, { success: 'Invoice settings saved', invalidate: ['/agency'] });

  const setBank = (i: number, patchB: Partial<BankAccount>) => setF({ ...f, bankAccounts: f.bankAccounts.map((b, idx) => (idx === i ? { ...b, ...patchB } : b)) });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Document numbering" description="Prefixes for automatically numbered documents, e.g. INV-000123. Existing numbers are not changed." />
        <CardBody className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {NUMBERING_FIELDS.map((n) => (
            <Field key={n.key} label={n.label} htmlFor={`num-${n.key}`}>
              <Input id={`num-${n.key}`} maxLength={8} className="font-mono uppercase" value={f.numbering[n.key] ?? ''} onChange={(e) => setF({ ...f, numbering: { ...f.numbering, [n.key]: e.target.value } })} />
            </Field>
          ))}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Invoices" description="Defaults applied to new invoices." />
        <CardBody className="space-y-4">
          <Field label="Payment due (days after issue)" htmlFor="inv-due" className="max-w-56"><Input id="inv-due" type="number" min={0} max={120} value={f.dueDays} onChange={(e) => setF({ ...f, dueDays: e.target.value })} /></Field>
          <Field label="Payment instructions" htmlFor="inv-pay" hint="Printed on invoices and included in payment reminders as {{payment_instructions}}."><Textarea id="inv-pay" rows={4} value={f.paymentInstructions} onChange={(e) => setF({ ...f, paymentInstructions: e.target.value })} /></Field>
          <Field label="Invoice terms" htmlFor="inv-terms"><Textarea id="inv-terms" rows={3} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></Field>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Bank accounts" description="Accounts customers can pay into, shown on invoices."
          actions={<Button size="sm" icon={<Plus className="size-4" />} onClick={() => setF({ ...f, bankAccounts: [...f.bankAccounts, { bank: '', accountName: agency.name ?? '', accountNumber: '', currency: agency.reportingCurrency ?? 'NGN' }] })}>Add account</Button>} />
        <CardBody>
          {!f.bankAccounts.length ? (
            <EmptyState icon={<Building2 className="size-5" />} title="No bank accounts yet" description="Add the accounts customers should transfer to. They will appear on every invoice." />
          ) : (
            <div className="space-y-3">
              {f.bankAccounts.map((b, i) => (
                <div key={i} className="grid items-end gap-3 rounded-lg border border-line p-3 sm:grid-cols-[1fr_1fr_1fr_110px_auto]">
                  <Field label="Bank" htmlFor={`ba-bank-${i}`}><Input id={`ba-bank-${i}`} value={b.bank} onChange={(e) => setBank(i, { bank: e.target.value })} placeholder="e.g. GTBank" /></Field>
                  <Field label="Account name" htmlFor={`ba-name-${i}`}><Input id={`ba-name-${i}`} value={b.accountName} onChange={(e) => setBank(i, { accountName: e.target.value })} /></Field>
                  <Field label="Account number" htmlFor={`ba-num-${i}`}><Input id={`ba-num-${i}`} inputMode="numeric" value={b.accountNumber} onChange={(e) => setBank(i, { accountNumber: e.target.value })} /></Field>
                  <Field label="Currency" htmlFor={`ba-ccy-${i}`}><Select id={`ba-ccy-${i}`} value={b.currency} onChange={(e) => setBank(i, { currency: e.target.value })} options={Array.from(new Set([...ccys, b.currency])).map((c) => ({ value: c, label: c }))} /></Field>
                  <IconButton label="Remove account" onClick={() => setF({ ...f, bankAccounts: f.bankAccounts.filter((_, idx) => idx !== i) })} className="mb-0.5 hover:text-bad"><Trash2 className="size-4" /></IconButton>
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Quotations" description="Defaults applied to new quotations." />
        <CardBody className="space-y-4">
          <Field label="Valid for (days)" htmlFor="q-valid" className="max-w-56" hint="Fares change quickly — keep this short."><Input id="q-valid" type="number" min={1} max={60} value={f.validityDays} onChange={(e) => setF({ ...f, validityDays: e.target.value })} /></Field>
          <Field label="Quotation terms" htmlFor="q-terms"><Textarea id="q-terms" rows={3} value={f.quotationTerms} onChange={(e) => setF({ ...f, quotationTerms: e.target.value })} /></Field>
        </CardBody>
        <SaveFooter dirty={dirty} loading={save.isPending} onSave={() => save.mutate(undefined)} onReset={() => setF(initial)} />
      </Card>
    </div>
  );
}

// ───────────────────────── Branches ─────────────────────────

export function BranchesSection() {
  const q = useApi<any[]>('/agency/branches');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', city: '', address: '' });
  const add = useAction(() => post('/agency/branches', { name: f.name.trim(), city: f.city.trim() || undefined, address: f.address.trim() || undefined }), {
    success: 'Branch added', invalidate: ['/agency'], onSuccess: () => { setOpen(false); setF({ name: '', city: '', address: '' }); },
  });
  return (
    <Card>
      <CardHeader title="Branches" description="Offices your team works from. Bookings, members and reports can be filtered by branch."
        actions={<Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>Add branch</Button>} />
      {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <DataTable loading={q.isLoading} rows={q.data} rowKey={(r) => r.id}
          empty={<EmptyState title="No branches yet" description="Add your first office location." />}
          columns={[
            { key: 'name', header: 'Branch', cell: (r) => <span className="font-medium text-ink">{r.name}</span> },
            { key: 'city', header: 'City', cell: (r) => r.city ?? '—' },
            { key: 'address', header: 'Address', cell: (r) => r.address ?? '—', hideOnMobile: true },
            { key: 'def', header: '', align: 'right', cell: (r) => r.isDefault ? <Badge tone="brand">Default</Badge> : null },
          ]} />
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Add branch" size="sm"
        footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={add.isPending} disabled={!f.name.trim()} onClick={() => add.mutate(undefined)}>Add branch</Button></>}>
        <div className="space-y-4">
          <Field label="Branch name" required htmlFor="br-name"><Input id="br-name" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Abuja Office" /></Field>
          <Field label="City" htmlFor="br-city"><Input id="br-city" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
          <Field label="Address" htmlFor="br-addr"><Input id="br-addr" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <p className="text-xs text-muted">The number of branches depends on your plan.</p>
        </div>
      </Modal>
    </Card>
  );
}

// ───────────────────────── Payments ─────────────────────────

export function PaymentsSection() {
  return <WithAgency>{(a) => <PaymentsForm agency={a} />}</WithAgency>;
}

function PaymentsForm({ agency }: { agency: any }) {
  const [key, setKey] = useState('');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const connected = !!agency.paymentProviderConnected;
  const webhookUrl = `${window.location.origin}/api/webhooks/paystack/agency/${agency.id}`;
  const save = useAction((secretKey: string | null) => put('/agency/payment-provider', { provider: 'paystack', secretKey }), {
    success: (r: any) => (r.connected ? 'Paystack account connected' : 'Paystack account disconnected'), invalidate: ['/agency'],
    onSuccess: () => { setKey(''); setConfirmDisconnect(false); },
  });
  const keyOk = /^sk_(test|live)_/.test(key.trim());
  const copy = async () => {
    try { await navigator.clipboard.writeText(webhookUrl); toast.success('Webhook URL copied'); } catch { toast.error('Could not copy — select and copy it manually'); }
  };

  return (
    <div className="space-y-4">
      <Alert tone="info" title="Customer payments go straight to your agency">
        When you connect your own Paystack account, customers can pay invoices online by card or bank transfer. Funds settle directly into your agency’s Paystack account — Traview never holds your money. Every online payment is verified with Paystack before it is recorded against the invoice.
      </Alert>
      <Card>
        <CardHeader title="Paystack" description="Online invoice payments"
          actions={connected ? <Badge tone="ok" dot>Connected</Badge> : <Badge>Not connected</Badge>} />
        <CardBody className="space-y-4">
          <Field label={connected ? 'Replace secret key' : 'Paystack secret key'} htmlFor="ps-key" hint="Find it in Paystack Dashboard → Settings → API Keys & Webhooks. It is stored encrypted and never shown again.">
            <div className="flex flex-wrap gap-2">
              <Input id="ps-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk_live_…" className="max-w-md font-mono" invalid={!!key && !keyOk} />
              <Button variant="primary" icon={<KeyRound className="size-4" />} loading={save.isPending && !!key} disabled={!keyOk} onClick={() => save.mutate(key.trim())}>{connected ? 'Update key' : 'Connect Paystack'}</Button>
            </div>
            {key && !keyOk && <p className="text-xs text-bad">Enter a Paystack secret key starting with sk_test_ or sk_live_</p>}
          </Field>
          <Field label="Webhook URL" hint="Add this URL in Paystack → Settings → API Keys & Webhooks so payments are recorded automatically.">
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 break-all rounded-lg bg-subtle px-3 py-2 text-xs text-ink">{webhookUrl}</code>
              <Button size="sm" icon={<Copy className="size-4" />} onClick={copy}>Copy</Button>
            </div>
          </Field>
          {connected && (
            <div className="flex justify-end border-t border-line pt-4">
              <Button variant="ghost" className="text-bad" onClick={() => setConfirmDisconnect(true)}>Disconnect Paystack</Button>
            </div>
          )}
        </CardBody>
      </Card>
      <ConfirmDialog open={confirmDisconnect} onClose={() => setConfirmDisconnect(false)} tone="danger" confirmLabel="Disconnect" loading={save.isPending}
        title="Disconnect Paystack?" description="Customers will no longer be able to pay invoices online. Existing payments are not affected."
        onConfirm={() => save.mutate(null)} />
    </div>
  );
}

// ───────────────────────── Support access ─────────────────────────

export function SupportSection() {
  const q = useApi<any[]>('/agency/support-access');
  const [reason, setReason] = useState('');
  const [hours, setHours] = useState('24');
  const [revoke, setRevoke] = useState<string | null>(null);
  const grant = useAction(() => post('/agency/support-access', { reason: reason.trim(), hours: Number(hours) }), {
    success: 'Support access granted', invalidate: ['/agency/support-access'], onSuccess: () => setReason(''),
  });
  const doRevoke = useAction((id: string) => del(`/agency/support-access/${id}`), { success: 'Support access revoked', invalidate: ['/agency/support-access'], onSuccess: () => setRevoke(null) });
  const now = Date.now();
  const statusOf = (g: any) => (g.revokedAt ? 'REVOKED' : new Date(g.expiresAt).getTime() < now ? 'EXPIRED' : 'ACTIVE');

  return (
    <div className="space-y-4">
      <Alert tone="info" title="You control support access">
        Traview staff cannot open your agency’s data unless you grant time-limited access here. Every grant and revocation is recorded in your audit trail.
      </Alert>
      <Card>
        <CardHeader title="Grant support access" description="For example, when you’ve asked our support team to investigate a problem." />
        <CardBody className="grid gap-4 sm:grid-cols-[1fr_180px_auto] sm:items-end">
          <Field label="Reason" required htmlFor="sa-reason" hint="At least 5 characters"><Input id="sa-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Investigating invoice PDF issue, ticket #1234" /></Field>
          <Field label="Duration" htmlFor="sa-hours">
            <Select id="sa-hours" value={hours} onChange={(e) => setHours(e.target.value)} options={[{ value: '1', label: '1 hour' }, { value: '4', label: '4 hours' }, { value: '24', label: '24 hours' }, { value: '48', label: '48 hours' }, { value: '72', label: '72 hours (max)' }]} />
          </Field>
          <Button variant="primary" icon={<ShieldCheck className="size-4" />} loading={grant.isPending} disabled={reason.trim().length < 5} onClick={() => grant.mutate(undefined)}>Grant access</Button>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Access history" />
        {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
          <DataTable loading={q.isLoading} rows={q.data} rowKey={(r) => r.id}
            empty={<EmptyState title="No support access granted" description="Nobody from Traview has access to your agency." />}
            columns={[
              { key: 'reason', header: 'Reason', cell: (r) => <span className="text-ink">{r.reason}</span> },
              { key: 'granted', header: 'Granted', cell: (r) => fmtDateTime(r.createdAt), hideOnMobile: true },
              { key: 'expires', header: 'Expires', cell: (r) => <span title={fmtDateTime(r.expiresAt)}>{statusOf(r) === 'ACTIVE' ? relative(r.expiresAt) : fmtDateTime(r.expiresAt)}</span> },
              { key: 'status', header: 'Status', cell: (r) => { const s = statusOf(r); return <Badge tone={s === 'ACTIVE' ? 'warn' : 'neutral'}>{s === 'ACTIVE' ? 'Active' : s === 'EXPIRED' ? 'Expired' : 'Revoked'}</Badge>; } },
              { key: 'act', header: '', align: 'right', cell: (r) => statusOf(r) === 'ACTIVE' ? <Button size="sm" variant="ghost" className="text-bad" onClick={() => setRevoke(r.id)}>Revoke</Button> : null },
            ]} />
        )}
      </Card>
      <ConfirmDialog open={!!revoke} onClose={() => setRevoke(null)} tone="danger" confirmLabel="Revoke access" loading={doRevoke.isPending}
        title="Revoke support access?" description="Traview support will lose access immediately." onConfirm={() => revoke && doRevoke.mutate(revoke)} />
    </div>
  );
}

