import { AlertTriangle, ExternalLink, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { MemberSelect } from '@/components/pickers';
import { Alert, Badge, Button, Card, CardBody, CardHeader, ErrorState, Field, Input, Loading, PageHeader, Segmented, Select, Textarea } from '@/components/ui';
import { ApiError, patch, post } from '@/lib/api';
import { personName, SOURCE_LABEL, toDateInput } from '@/lib/format';
import { useApi, useInvalidate } from '@/lib/hooks';

interface FormState {
  type: 'INDIVIDUAL' | 'CORPORATE';
  title: string; firstName: string; lastName: string; companyName: string; dateOfBirth: string; gender: string; nationality: string;
  email: string; phone: string; altPhone: string; address: string; city: string;
  passportNumber: string; passportExpiry: string; passportCountry: string;
  emergencyContactName: string; emergencyContactPhone: string;
  source: string; tags: string[]; notes: string; assignedToId: string | null;
}

interface Duplicate { id: string; name: string; email: string | null; phone: string | null; reasons: string[]; strong: boolean }

const EMPTY: FormState = {
  type: 'INDIVIDUAL', title: '', firstName: '', lastName: '', companyName: '', dateOfBirth: '', gender: '', nationality: 'Nigerian',
  email: '', phone: '', altPhone: '', address: '', city: '', passportNumber: '', passportExpiry: '', passportCountry: '',
  emergencyContactName: '', emergencyContactPhone: '', source: '', tags: [], notes: '', assignedToId: null,
};

const TITLES = ['Mr', 'Mrs', 'Ms', 'Miss', 'Dr', 'Prof', 'Chief', 'Engr', 'Alhaji', 'Alhaja', 'Pastor', 'Rev'];
const GENDERS = [{ value: 'MALE', label: 'Male' }, { value: 'FEMALE', label: 'Female' }, { value: 'OTHER', label: 'Other / prefer not to say' }];
const SOURCES = Object.entries(SOURCE_LABEL).map(([value, label]) => ({ value, label }));

const normPassport = (s: string) => s.toUpperCase().replace(/\s/g, '');
const emailOk = (s: string) => !s || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

function fromCustomer(c: any): FormState {
  return {
    type: c.type ?? 'INDIVIDUAL', title: c.title ?? '', firstName: c.firstName ?? '', lastName: c.lastName ?? '', companyName: c.companyName ?? '',
    dateOfBirth: toDateInput(c.dateOfBirth), gender: c.gender ?? '', nationality: c.nationality ?? '',
    email: c.email ?? '', phone: c.phone ?? '', altPhone: c.altPhone ?? '', address: c.address ?? '', city: c.city ?? '',
    passportNumber: c.passportNumber ?? '', passportExpiry: toDateInput(c.passportExpiry), passportCountry: c.passportCountry ?? '',
    emergencyContactName: c.emergencyContactName ?? '', emergencyContactPhone: c.emergencyContactPhone ?? '',
    source: c.source ?? '', tags: c.tags ?? [], notes: c.notes ?? '', assignedToId: c.assignedToId ?? null,
  };
}

function toPayload(f: FormState) {
  const n = (s: string) => (s.trim() === '' ? null : s.trim());
  return {
    type: f.type, title: n(f.title), firstName: f.firstName.trim(), lastName: f.lastName.trim(),
    companyName: f.type === 'CORPORATE' ? n(f.companyName) : n(f.companyName),
    dateOfBirth: n(f.dateOfBirth), gender: n(f.gender), nationality: n(f.nationality),
    email: n(f.email)?.toLowerCase() ?? null, phone: n(f.phone), altPhone: n(f.altPhone), address: n(f.address), city: n(f.city),
    passportNumber: f.passportNumber.trim() ? normPassport(f.passportNumber) : null, passportExpiry: n(f.passportExpiry), passportCountry: n(f.passportCountry),
    emergencyContactName: n(f.emergencyContactName), emergencyContactPhone: n(f.emergencyContactPhone),
    source: f.source || null, tags: f.tags, notes: n(f.notes), assignedToId: f.assignedToId || null,
  };
}

export default function CustomerFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const { data: existing, isLoading, error, refetch } = useApi<any>(editing ? `/customers/${id}` : null);
  if (editing && isLoading) return <Loading />;
  if (editing && error) return <ErrorState error={error} onRetry={() => refetch()} />;
  return <CustomerForm key={existing?.id ?? 'new'} id={id} initial={existing ? fromCustomer(existing) : EMPTY} />;
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <CardBody><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div></CardBody>
    </Card>
  );
}

function CustomerForm({ id, initial }: { id?: string; initial: FormState }) {
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const [f, setF] = useState<FormState>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [liveDups, setLiveDups] = useState<Duplicate[]>([]);
  const [blockingDups, setBlockingDups] = useState<Duplicate[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [tagText, setTagText] = useState('');
  const blockRef = useRef<HTMLDivElement>(null);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    if (errors[k as string]) setErrors((e) => { const n = { ...e }; delete n[k as string]; return n; });
    setBlockingDups(null);
  };

  // Live duplicate detection — debounced as the identifying fields change.
  const dupKey = useMemo(() => JSON.stringify({
    email: emailOk(f.email) ? f.email.trim().toLowerCase() : '', phone: f.phone.replace(/\D/g, '').length >= 7 ? f.phone.trim() : '',
    passportNumber: normPassport(f.passportNumber), firstName: f.firstName.trim(), lastName: f.lastName.trim(), dateOfBirth: f.dateOfBirth,
  }), [f.email, f.phone, f.passportNumber, f.firstName, f.lastName, f.dateOfBirth]);

  useEffect(() => {
    const body = JSON.parse(dupKey);
    const hasAny = body.email || body.phone || body.passportNumber || (body.firstName && body.lastName);
    if (!hasAny) { setLiveDups([]); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      setChecking(true);
      try {
        const res = await post<Duplicate[]>('/customers/check-duplicates', {
          email: body.email || undefined, phone: body.phone || undefined, passportNumber: body.passportNumber || undefined,
          firstName: body.firstName || undefined, lastName: body.lastName || undefined, dateOfBirth: body.dateOfBirth || undefined, excludeId: id,
        });
        if (!cancelled) setLiveDups(res ?? []);
      } catch {
        // Duplicate hints are advisory; the server re-checks on save.
      } finally {
        if (!cancelled) setChecking(false);
      }
    }, 500);
    return () => { cancelled = true; clearTimeout(t); };
  }, [dupKey, id]);

  const validate = () => {
    const e: Record<string, string> = {};
    if (!f.firstName.trim()) e.firstName = 'First name is required';
    if (!f.lastName.trim()) e.lastName = 'Last name is required';
    if (f.type === 'CORPORATE' && !f.companyName.trim()) e.companyName = 'Company name is required for corporate customers';
    if (!emailOk(f.email)) e.email = 'Enter a valid email address';
    if (f.passportNumber && normPassport(f.passportNumber).length > 30) e.passportNumber = 'Passport number is too long';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (force = false) => {
    if (!validate()) { toast.error('Please fix the highlighted fields'); return; }
    setSaving(true); setServerError(null);
    try {
      const body = toPayload(f);
      const saved = id ? await patch<any>(`/customers/${id}`, body) : await post<any>('/customers', { ...body, force });
      invalidate('/customers', '/dashboard');
      toast.success(id ? 'Customer profile updated' : `${personName(saved)} added`);
      navigate(`/customers/${saved.id}`);
    } catch (err) {
      const ae = err as ApiError;
      if (ae.code === 'POSSIBLE_DUPLICATE') {
        setBlockingDups(ae.body?.duplicates ?? []);
        setTimeout(() => blockRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
      } else if (ae.fieldErrors?.length) {
        setErrors(Object.fromEntries(ae.fieldErrors.map((fe) => [fe.path.split('.')[0], fe.message])));
        setServerError(ae.message);
      } else {
        setServerError(ae.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const onSubmit = (e: FormEvent) => { e.preventDefault(); submit(false); };

  const addTag = () => {
    const t = tagText.trim().replace(/,$/, '');
    if (t && !f.tags.includes(t)) set('tags', [...f.tags, t]);
    setTagText('');
  };
  const onTagKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
    else if (e.key === 'Backspace' && !tagText && f.tags.length) set('tags', f.tags.slice(0, -1));
  };

  const inp = (k: keyof FormState) => ({
    id: `cf-${k}`, value: f[k] as string, invalid: !!errors[k], onChange: (e: { target: { value: string } }) => set(k, e.target.value as never),
  });

  const cancelTo = id ? `/customers/${id}` : '/customers';

  return (
    <form onSubmit={onSubmit} noValidate>
      <PageHeader
        back={{ to: cancelTo, label: id ? 'Back to profile' : 'Customers' }}
        title={id ? `Edit ${personName(initial) || 'customer'}` : 'New customer'}
        description={id ? 'Update the customer profile. Changes are recorded in the activity log.' : 'Only the name is required — you can complete the rest of the profile later.'}
        actions={<>
          <Button onClick={() => navigate(cancelTo)}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>{id ? 'Save changes' : 'Create customer'}</Button>
        </>}
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_20rem]">
        <div className="space-y-5">
          {serverError && <Alert tone="bad" title="Could not save">{serverError}</Alert>}

          {blockingDups && (
            <div ref={blockRef}>
              <Alert tone="warn" title="This customer may already exist"
                action={<Button size="sm" variant="primary" loading={saving} onClick={() => submit(true)}>Create anyway</Button>}>
                <p className="mb-2">We found customers with the same details. Open an existing profile instead of creating a duplicate, or create a new one if this is a different person.</p>
                <DupList dups={blockingDups} />
              </Alert>
            </div>
          )}

          <Section title="Personal details">
            <Field label="Customer type" className="sm:col-span-2 lg:col-span-3">
              <Segmented value={f.type} onChange={(v) => set('type', v as FormState['type'])} options={[{ value: 'INDIVIDUAL', label: 'Individual' }, { value: 'CORPORATE', label: 'Corporate client' }]} />
            </Field>
            {f.type === 'CORPORATE' && (
              <Field label="Company name" required error={errors.companyName} htmlFor="cf-companyName" className="sm:col-span-2 lg:col-span-3">
                <Input {...inp('companyName')} placeholder="e.g. Dangote Group" />
              </Field>
            )}
            <Field label="Title" htmlFor="cf-title">
              <Select {...inp('title')} placeholder="—" options={TITLES.map((t) => ({ value: t, label: t }))} />
            </Field>
            <Field label={f.type === 'CORPORATE' ? 'Contact first name' : 'First name'} required error={errors.firstName} htmlFor="cf-firstName">
              <Input {...inp('firstName')} autoFocus={!id} autoComplete="off" />
            </Field>
            <Field label={f.type === 'CORPORATE' ? 'Contact last name' : 'Last name'} required error={errors.lastName} htmlFor="cf-lastName">
              <Input {...inp('lastName')} autoComplete="off" />
            </Field>
            {f.type === 'INDIVIDUAL' && (
              <Field label="Company / employer" htmlFor="cf-companyName" hint="Optional">
                <Input {...inp('companyName')} />
              </Field>
            )}
            <Field label="Date of birth" htmlFor="cf-dateOfBirth"><Input type="date" {...inp('dateOfBirth')} max={toDateInput(new Date())} /></Field>
            <Field label="Gender" htmlFor="cf-gender"><Select {...inp('gender')} placeholder="—" options={GENDERS} /></Field>
            <Field label="Nationality" htmlFor="cf-nationality"><Input {...inp('nationality')} placeholder="e.g. Nigerian" /></Field>
          </Section>

          <Section title="Contact">
            <Field label="Email" error={errors.email} htmlFor="cf-email"><Input type="email" {...inp('email')} autoComplete="off" placeholder="name@example.com" /></Field>
            <Field label="Phone" htmlFor="cf-phone" hint="Used for SMS updates"><Input type="tel" {...inp('phone')} placeholder="0803 123 4567" /></Field>
            <Field label="Alternative phone" htmlFor="cf-altPhone"><Input type="tel" {...inp('altPhone')} /></Field>
            <Field label="Address" htmlFor="cf-address" className="sm:col-span-2"><Input {...inp('address')} /></Field>
            <Field label="City" htmlFor="cf-city"><Input {...inp('city')} placeholder="e.g. Lagos" /></Field>
          </Section>

          <Section title="Travel documents" description="Stored securely and masked in lists. Only shown in full on the customer profile.">
            <Field label="Passport number" error={errors.passportNumber} htmlFor="cf-passportNumber">
              <Input {...inp('passportNumber')} onChange={(e) => set('passportNumber', e.target.value.toUpperCase())} autoComplete="off" placeholder="e.g. A01234567" />
            </Field>
            <Field label="Passport expiry" htmlFor="cf-passportExpiry"
              hint={f.passportExpiry && new Date(f.passportExpiry) < new Date(Date.now() + 182 * 86_400_000) ? <span className="text-warn">Expires within 6 months — many countries will refuse entry</span> : undefined}>
              <Input type="date" {...inp('passportExpiry')} />
            </Field>
            <Field label="Issuing country" htmlFor="cf-passportCountry"><Input {...inp('passportCountry')} placeholder="e.g. Nigeria" /></Field>
          </Section>

          <Section title="Emergency contact">
            <Field label="Name" htmlFor="cf-emergencyContactName"><Input {...inp('emergencyContactName')} /></Field>
            <Field label="Phone" htmlFor="cf-emergencyContactPhone"><Input type="tel" {...inp('emergencyContactPhone')} /></Field>
          </Section>

          <Section title="Relationship">
            <Field label="How did they find us?" htmlFor="cf-source"><Select {...inp('source')} placeholder="Select source" options={SOURCES} /></Field>
            <Field label="Assigned to" hint="Defaults to you when left empty">
              <MemberSelect value={f.assignedToId} onChange={(v) => set('assignedToId', v)} />
            </Field>
            <Field label="Tags" hint="Press Enter to add, e.g. VIP, Corporate, Hajj" htmlFor="cf-tags" className="sm:col-span-2 lg:col-span-3">
              <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2 py-1 shadow-card focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
                {f.tags.map((t) => (
                  <span key={t} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
                    {t}
                    <button type="button" aria-label={`Remove tag ${t}`} className="hover:text-ink" onClick={() => set('tags', f.tags.filter((x) => x !== t))}><X className="size-3" /></button>
                  </span>
                ))}
                <input id="cf-tags" className="h-7 min-w-32 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-faint" value={tagText}
                  onChange={(e) => setTagText(e.target.value)} onKeyDown={onTagKey} onBlur={addTag} placeholder={f.tags.length ? '' : 'Add a tag…'} />
              </div>
            </Field>
            <Field label="Notes" htmlFor="cf-notes" className="sm:col-span-2 lg:col-span-3">
              <Textarea {...inp('notes')} rows={4} placeholder="Preferences, special requirements, important context…" />
            </Field>
          </Section>

          <div className="flex justify-end gap-2 pb-4">
            <Button onClick={() => navigate(cancelTo)}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving}>{id ? 'Save changes' : 'Create customer'}</Button>
          </div>
        </div>

        <aside className="xl:sticky xl:top-4 xl:self-start">
          <Card>
            <CardHeader title="Possible duplicates" description="Checked as you type email, phone, passport and name." actions={checking ? <span className="text-xs text-muted">Checking…</span> : undefined} />
            <CardBody>
              {liveDups.length ? (
                <>
                  <div className="mb-3 flex items-start gap-2 text-sm text-warn"><AlertTriangle className="mt-0.5 size-4 shrink-0" /> {liveDups.length} existing customer{liveDups.length === 1 ? '' : 's'} with similar details.</div>
                  <DupList dups={liveDups} />
                </>
              ) : (
                <p className="text-sm text-muted">No matching customers found.</p>
              )}
            </CardBody>
          </Card>
        </aside>
      </div>
    </form>
  );
}

function DupList({ dups }: { dups: Duplicate[] }) {
  if (!dups.length) return null;
  return (
    <ul className="space-y-2">
      {dups.map((d) => (
        <li key={d.id} className="rounded-lg border border-line bg-surface px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <Link to={`/customers/${d.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
              {d.name} <ExternalLink className="size-3" />
            </Link>
            {d.strong ? <Badge tone="warn">Likely match</Badge> : <Badge>Same name</Badge>}
          </div>
          <div className="text-xs text-muted">{[d.phone, d.email].filter(Boolean).join(' · ') || 'No contact details'}</div>
          <div className="mt-0.5 text-xs text-body">{d.reasons.join(', ')}</div>
        </li>
      ))}
    </ul>
  );
}
