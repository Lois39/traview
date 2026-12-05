import { Search, UserPlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { CURRENCIES, personName } from '@/lib/format';
import { useApi, useMembers } from '@/lib/hooks';
import { Alert, Button, cx, Field, Input, Modal, Select } from './ui';

export interface CustomerLite { id: string; firstName: string; lastName: string; companyName?: string | null; type?: string; email?: string | null; phone?: string | null }

/** Search-as-you-type customer picker with inline quick-create and duplicate detection. */
export function CustomerPicker({ value, onChange, invalid, allowCreate = true }: { value: CustomerLite | null; onChange: (c: CustomerLite | null) => void; invalid?: boolean; allowCreate?: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data, isFetching } = useApi<any>(open ? '/customers' : null, { q, pageSize: 8 });
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  if (value) {
    return (
      <div className="flex h-9 items-center justify-between gap-2 rounded-lg border border-line-strong bg-subtle px-3">
        <span className="truncate text-sm text-ink">{personName(value)} <span className="text-muted">{value.phone ?? value.email ?? ''}</span></span>
        <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => onChange(null)}>Change</button>
      </div>
    );
  }
  return (
    <div ref={ref} className="relative">
      <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
      <Input invalid={invalid} className="pl-9" placeholder="Search by name, phone, email or passport…" value={q} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} />
      {open && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-line bg-surface py-1 shadow-pop scroll-thin">
          {isFetching && !data && <div className="px-3 py-2 text-xs text-muted">Searching…</div>}
          {data?.items?.map((c: CustomerLite) => (
            <button key={c.id} type="button" className="block w-full px-3 py-2 text-left hover:bg-subtle" onClick={() => { onChange(c); setOpen(false); setQ(''); }}>
              <div className="text-sm text-ink">{personName(c)}</div>
              <div className="text-xs text-muted">{[c.phone, c.email].filter(Boolean).join(' · ')}</div>
            </button>
          ))}
          {data && !data.items?.length && <div className="px-3 py-2 text-xs text-muted">No matching customers</div>}
          {allowCreate && (
            <button type="button" className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-sm font-medium text-brand-700 hover:bg-subtle" onClick={() => { setCreating(true); setOpen(false); }}>
              <UserPlus className="size-4" /> New customer{q ? ` "${q}"` : ''}
            </button>
          )}
        </div>
      )}
      {creating && <QuickCustomerModal initialName={q} onClose={() => setCreating(false)} onCreated={(c) => { onChange(c); setCreating(false); }} />}
    </div>
  );
}

/** Minimal customer creation with duplicate detection. Full profile can be completed later. */
export function QuickCustomerModal({ initialName = '', onClose, onCreated }: { initialName?: string; onClose: () => void; onCreated: (c: CustomerLite) => void }) {
  const [first, ...rest] = initialName.trim().split(' ');
  const [f, setF] = useState({ firstName: first ?? '', lastName: rest.join(' '), phone: '', email: '', source: '' });
  const [dups, setDups] = useState<any[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (force = false) => {
    setSaving(true); setErr(null);
    try {
      const c = await post('/customers', { ...f, source: f.source || null, email: f.email || null, phone: f.phone || null, force });
      onCreated(c);
    } catch (e) {
      const ae = e as ApiError;
      if (ae.code === 'POSSIBLE_DUPLICATE') setDups(ae.body.duplicates);
      else setErr(ae.message);
    } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={onClose} title="New customer" size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button>{dups ? <Button variant="primary" loading={saving} onClick={() => submit(true)}>Create anyway</Button> : <Button variant="primary" loading={saving} disabled={!f.firstName || !f.lastName} onClick={() => submit()}>Create customer</Button>}</>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name" required><Input autoFocus value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></Field>
        <Field label="Last name" required><Input value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="0803 123 4567" /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="How did they find us?" className="col-span-2">
          <Select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder="Select source"
            options={['WHATSAPP', 'INSTAGRAM', 'FACEBOOK', 'PHONE', 'REFERRAL', 'WALK_IN', 'EMAIL', 'WEBSITE', 'OTHER'].map((s) => ({ value: s, label: s.replace('_', '-').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) }))} />
        </Field>
      </div>
      {err && <Alert tone="bad" className="mt-3">{err}</Alert>}
      {dups && (
        <Alert tone="warn" className="mt-3" title="This customer may already exist">
          <div className="mt-1 space-y-1.5">
            {dups.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2">
                <span>{d.name} — <span className="text-muted">{d.reasons.join(', ')}</span></span>
                <Button size="sm" onClick={() => onCreated({ id: d.id, firstName: d.name.split(' ')[0], lastName: d.name.split(' ').slice(1).join(' '), phone: d.phone, email: d.email })}>Use this</Button>
              </div>
            ))}
          </div>
        </Alert>
      )}
    </Modal>
  );
}

export function MemberSelect({ value, onChange, placeholder = 'Unassigned', className, allowEmpty = true }: { value: string | null | undefined; onChange: (v: string | null) => void; placeholder?: string; className?: string; allowEmpty?: boolean }) {
  const { members } = useMembers();
  return (
    <Select className={className} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} placeholder={allowEmpty ? placeholder : undefined}
      options={members.map((m) => ({ value: m.userId, label: `${m.name} · ${m.role}` }))} />
  );
}

/**
 * Currency + amount (+ exchange rate when not the reporting currency).
 * The rate must be entered explicitly — historical transactions are never silently converted.
 */
export function MoneyInput({ amount, currency, fxRate, onChange, currencies, label = 'Amount', required, disabledCurrency, error }: {
  amount: string; currency: string; fxRate?: string; onChange: (v: { amount: string; currency: string; fxRate: string }) => void;
  currencies?: string[]; label?: string; required?: boolean; disabledCurrency?: boolean; error?: string;
}) {
  const reporting = useAuth((s) => s.me?.agency?.reportingCurrency ?? 'NGN');
  const list = currencies ?? useAuth.getState().me?.agency?.supportedCurrencies ?? CURRENCIES;
  const foreign = currency !== reporting;
  const reportingValue = foreign && Number(amount) && Number(fxRate) ? (Number(amount) * Number(fxRate)).toLocaleString('en-NG', { maximumFractionDigits: 2 }) : null;
  return (
    <div className={cx('grid gap-3', foreign ? 'sm:grid-cols-[1fr_7rem_9rem]' : 'sm:grid-cols-[1fr_7rem]')}>
      <Field label={label} required={required} error={error}>
        <Input type="number" inputMode="decimal" step="0.01" min="0" value={amount} invalid={!!error} onChange={(e) => onChange({ amount: e.target.value, currency, fxRate: fxRate ?? '' })} />
      </Field>
      <Field label="Currency">
        <Select disabled={disabledCurrency} value={currency} onChange={(e) => onChange({ amount, currency: e.target.value, fxRate: e.target.value === reporting ? '1' : '' })} options={list.map((c) => ({ value: c, label: c }))} />
      </Field>
      {foreign && (
        <Field label={`Rate to ${reporting}`} required hint={reportingValue ? `≈ ${reporting} ${reportingValue}` : 'Rate you actually used'}>
          <Input type="number" step="0.0001" min="0" value={fxRate ?? ''} onChange={(e) => onChange({ amount, currency, fxRate: e.target.value })} placeholder="e.g. 1550" />
        </Field>
      )}
    </div>
  );
}

export function SupplierSelect({ value, onChange, placeholder = 'Select supplier' }: { value: string | null | undefined; onChange: (id: string | null) => void; placeholder?: string }) {
  const { data } = useApi<any[]>('/suppliers', undefined, { staleTime: 60_000 });
  return <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} placeholder={placeholder} options={(data ?? []).filter((s) => s.isActive).map((s) => ({ value: s.id, label: s.name }))} />;
}
