import { Check, Plane } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, patch, post, put } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Alert, Badge, Button, Card, CardBody, Checkbox, cx, ErrorState, Field, Input, Loading, Segmented, Select, Textarea } from '@/components/ui';
import { COUNTRIES, CURRENCY_LABEL, LogoUploader, NG_STATES, NUMBERING_FIELDS, refreshMe, TIMEZONES, useAgency } from '../settings/shared';
import { devPath } from '../auth/AuthLayout';

const STEPS = [
  { key: 'profile', label: 'Business profile', optional: false },
  { key: 'region', label: 'Currency & region', optional: false },
  { key: 'branding', label: 'Branding & documents', optional: true },
  { key: 'plan', label: 'Plan', optional: true },
  { key: 'team', label: 'Invite team', optional: true },
] as const;

const SUPPORTED = ['NGN', 'USD', 'GBP', 'EUR'];

export default function OnboardingPage() {
  const navigate = useNavigate();
  const me = useAuth((s) => s.me);
  const agencyQ = useAgency();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);

  // Step state
  const [profile, setProfile] = useState({ name: '', email: '', phone: '', address: '', city: '', state: '', country: 'NG', registrationNumber: '' });
  const [region, setRegion] = useState({ reportingCurrency: 'NGN', supportedCurrencies: SUPPORTED, timezone: 'Africa/Lagos' });
  const [brand, setBrand] = useState({ brandColor: '#0f766e', paymentInstructions: '', terms: '', dueDays: '7', numbering: {} as Record<string, string> });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const a = agencyQ.data;
    if (!a || loaded) return;
    setProfile({ name: a.name ?? '', email: a.email ?? '', phone: a.phone ?? '', address: a.address ?? '', city: a.city ?? '', state: a.state ?? '', country: a.country ?? 'NG', registrationNumber: a.registrationNumber ?? '' });
    setRegion({ reportingCurrency: a.reportingCurrency ?? 'NGN', supportedCurrencies: a.supportedCurrencies?.length ? a.supportedCurrencies : SUPPORTED, timezone: a.timezone ?? 'Africa/Lagos' });
    setBrand({
      brandColor: a.brandColor ?? '#0f766e',
      paymentInstructions: a.settings?.invoice?.paymentInstructions ?? '',
      terms: a.settings?.invoice?.terms ?? '',
      dueDays: String(a.settings?.invoice?.dueDays ?? 7),
      numbering: { ...(a.settings?.numbering ?? {}) },
    });
    setLoaded(true);
  }, [agencyQ.data, loaded]);

  if (agencyQ.isLoading) return <Frame><Loading label="Loading your agency…" /></Frame>;
  if (agencyQ.error) return <Frame><ErrorState error={agencyQ.error} onRetry={() => agencyQ.refetch()} /></Frame>;

  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      setStep((s) => Math.min(s + 1, STEPS.length - 1));
      window.scrollTo({ top: 0 });
    } catch (e) {
      toast.error(e instanceof ApiError && e.fieldErrors.length ? e.fieldErrors.map((f) => `${f.path}: ${f.message}`).join('; ') : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = () => run(async () => {
    if (profile.name.trim().length < 2) throw new Error('Enter your agency name');
    await patch('/agency', {
      name: profile.name.trim(), email: profile.email.trim() || null, phone: profile.phone.trim() || undefined, address: profile.address.trim() || undefined,
      city: profile.city.trim() || undefined, state: profile.state.trim() || undefined, country: profile.country, registrationNumber: profile.registrationNumber.trim() || undefined,
    });
    await refreshMe();
  });

  const saveRegion = () => run(async () => {
    const supported = Array.from(new Set([region.reportingCurrency, ...region.supportedCurrencies]));
    await patch('/agency', { reportingCurrency: region.reportingCurrency, supportedCurrencies: supported, timezone: region.timezone });
    await refreshMe();
  });

  const saveBranding = () => run(async () => {
    if (!/^#[0-9a-fA-F]{6}$/.test(brand.brandColor)) throw new Error('Brand colour must be a hex value like #0f766e');
    const numbering = Object.fromEntries(Object.entries(brand.numbering).filter(([, v]) => v?.trim()).map(([k, v]) => [k, v.trim().toUpperCase()]));
    await patch('/agency', { brandColor: brand.brandColor });
    await put('/agency/settings', {
      invoice: { dueDays: Number(brand.dueDays) || 0, paymentInstructions: brand.paymentInstructions.trim() || null, terms: brand.terms.trim() || null },
      numbering,
    });
    await refreshMe();
  });

  const finish = async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      await patch('/agency', { onboardingCompleted: true });
      await refreshMe();
      toast.success('Your agency is ready');
      navigate('/control-centre', { replace: true });
    } catch (e) {
      toast.error((e as Error).message);
      setFinishing(false);
    }
  };

  const next = () => setStep((s) => Math.min(s + 1, STEPS.length - 1));
  const back = () => setStep((s) => Math.max(s - 1, 0));
  const current = STEPS[step];

  return (
    <Frame agencyName={me?.agency?.name}>
      <Progress step={step} onJump={(i) => i < step && setStep(i)} />
      <Card className="mt-6">
        <CardBody className="space-y-5 py-6">
          <div>
            <div className="text-xs font-medium text-muted">Step {step + 1} of {STEPS.length}{current.optional && ' · optional'}</div>
            <h2 className="mt-0.5 text-lg font-semibold text-ink">{current.label}</h2>
          </div>

          {current.key === 'profile' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Agency name" required htmlFor="ob-name" className="sm:col-span-2"><Input id="ob-name" value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></Field>
              <Field label="Business email" htmlFor="ob-email" hint="Shown on invoices and customer emails"><Input id="ob-email" type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} /></Field>
              <Field label="Business phone" htmlFor="ob-phone"><Input id="ob-phone" type="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} placeholder="+234 …" /></Field>
              <Field label="Address" htmlFor="ob-address" className="sm:col-span-2"><Input id="ob-address" value={profile.address} onChange={(e) => setProfile({ ...profile, address: e.target.value })} /></Field>
              <Field label="City" htmlFor="ob-city"><Input id="ob-city" value={profile.city} onChange={(e) => setProfile({ ...profile, city: e.target.value })} /></Field>
              <Field label="State" htmlFor="ob-state">
                {profile.country === 'NG'
                  ? <Select id="ob-state" value={profile.state} onChange={(e) => setProfile({ ...profile, state: e.target.value })} placeholder="Select state" options={NG_STATES.map((s) => ({ value: s, label: s }))} />
                  : <Input id="ob-state" value={profile.state} onChange={(e) => setProfile({ ...profile, state: e.target.value })} />}
              </Field>
              <Field label="Country" htmlFor="ob-country"><Select id="ob-country" value={profile.country} onChange={(e) => setProfile({ ...profile, country: e.target.value })} options={COUNTRIES} /></Field>
              <Field label="Registration number (CAC)" htmlFor="ob-reg" hint="Optional — e.g. RC 1234567"><Input id="ob-reg" value={profile.registrationNumber} onChange={(e) => setProfile({ ...profile, registrationNumber: e.target.value })} /></Field>
            </div>
          )}

          {current.key === 'region' && (
            <div className="space-y-5">
              <Field label="Reporting currency" htmlFor="ob-ccy" hint="All profit and financial reports are shown in this currency. It cannot be changed once you record financial transactions.">
                <Select id="ob-ccy" value={region.reportingCurrency} onChange={(e) => setRegion({ ...region, reportingCurrency: e.target.value, supportedCurrencies: Array.from(new Set([e.target.value, ...region.supportedCurrencies])) })} options={SUPPORTED.map((c) => ({ value: c, label: CURRENCY_LABEL[c] ?? c }))} />
              </Field>
              <fieldset>
                <legend className="text-xs font-medium text-body">Currencies you sell in</legend>
                <p className="mb-2 text-xs text-muted">You can quote and invoice in these. Foreign amounts are converted using the rate you enter on each transaction.</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {SUPPORTED.map((c) => (
                    <Checkbox key={c} label={CURRENCY_LABEL[c] ?? c} checked={region.supportedCurrencies.includes(c)} disabled={c === region.reportingCurrency}
                      description={c === region.reportingCurrency ? 'Reporting currency' : undefined}
                      onChange={(e) => setRegion({ ...region, supportedCurrencies: e.target.checked ? [...region.supportedCurrencies, c] : region.supportedCurrencies.filter((x) => x !== c) })} />
                  ))}
                </div>
              </fieldset>
              <Field label="Time zone" htmlFor="ob-tz" hint="Used for reminders, deadlines and reports">
                <Select id="ob-tz" value={region.timezone} onChange={(e) => setRegion({ ...region, timezone: e.target.value })} options={TIMEZONES.some((t) => t.value === region.timezone) ? TIMEZONES : [...TIMEZONES, { value: region.timezone, label: region.timezone }]} />
              </Field>
            </div>
          )}

          {current.key === 'branding' && (
            <div className="space-y-5">
              <Field label="Logo"><LogoUploader /></Field>
              <Field label="Brand colour" htmlFor="ob-color" hint="Used as the accent on your documents">
                <div className="flex items-center gap-2">
                  <input type="color" aria-label="Pick brand colour" value={/^#[0-9a-fA-F]{6}$/.test(brand.brandColor) ? brand.brandColor : '#0f766e'} onChange={(e) => setBrand({ ...brand, brandColor: e.target.value })} className="h-9 w-12 cursor-pointer rounded-lg border border-line-strong bg-surface p-1" />
                  <Input id="ob-color" value={brand.brandColor} onChange={(e) => setBrand({ ...brand, brandColor: e.target.value })} className="max-w-32 font-mono" />
                </div>
              </Field>
              <Field label="Payment instructions on invoices" htmlFor="ob-pay" hint="Bank name, account name and number customers should pay into">
                <Textarea id="ob-pay" rows={4} value={brand.paymentInstructions} onChange={(e) => setBrand({ ...brand, paymentInstructions: e.target.value })} />
              </Field>
              <Field label="Invoice terms" htmlFor="ob-terms" hint="Optional — e.g. fares are not guaranteed until tickets are issued">
                <Textarea id="ob-terms" rows={3} value={brand.terms} onChange={(e) => setBrand({ ...brand, terms: e.target.value })} />
              </Field>
              <Field label="Invoice due in (days)" htmlFor="ob-due" className="max-w-48">
                <Input id="ob-due" type="number" min={0} max={120} value={brand.dueDays} onChange={(e) => setBrand({ ...brand, dueDays: e.target.value })} />
              </Field>
              <div>
                <div className="text-xs font-medium text-body">Document number prefixes</div>
                <p className="mb-2 text-xs text-muted">Up to 8 characters, e.g. INV-000123.</p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {NUMBERING_FIELDS.map((n) => (
                    <Field key={n.key} label={n.label} htmlFor={`ob-num-${n.key}`}>
                      <Input id={`ob-num-${n.key}`} maxLength={8} value={brand.numbering[n.key] ?? ''} placeholder={n.example} onChange={(e) => setBrand({ ...brand, numbering: { ...brand.numbering, [n.key]: e.target.value } })} className="font-mono uppercase" />
                    </Field>
                  ))}
                </div>
              </div>
            </div>
          )}

          {current.key === 'plan' && <PlanStep onDone={next} finishFirst={async () => { await patch('/agency', { onboardingCompleted: true }); await refreshMe(); }} />}
          {current.key === 'team' && <TeamStep />}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-5">
            <Button variant="ghost" onClick={back} disabled={step === 0 || busy}>Back</Button>
            <div className="flex flex-wrap gap-2">
              {current.optional && current.key !== 'team' && current.key !== 'plan' && <Button variant="ghost" onClick={next} disabled={busy}>Skip for now</Button>}
              {current.key === 'profile' && <Button variant="primary" loading={busy} onClick={saveProfile}>Save and continue</Button>}
              {current.key === 'region' && <Button variant="primary" loading={busy} onClick={saveRegion}>Save and continue</Button>}
              {current.key === 'branding' && <Button variant="primary" loading={busy} onClick={saveBranding}>Save and continue</Button>}
              {current.key === 'plan' && <Button variant="primary" onClick={next}>Continue with trial</Button>}
              {current.key === 'team' && <Button variant="primary" loading={finishing} onClick={finish}>Finish setup</Button>}
            </div>
          </div>
        </CardBody>
      </Card>
    </Frame>
  );
}

function Frame({ children, agencyName }: { children: ReactNode; agencyName?: string }) {
  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-2.5 px-4">
          <span className="flex size-8 items-center justify-center rounded-lg bg-brand-600 text-white"><Plane className="size-4 -rotate-45" /></span>
          <span className="text-sm font-semibold text-ink">Traview</span>
          {agencyName && <span className="truncate text-sm text-muted">· Setting up {agencyName}</span>}
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-xl font-semibold tracking-tight text-ink">Let’s set up your agency</h1>
        <p className="mt-1 text-sm text-muted">A few details so your invoices, reminders and reports are right from day one. You can change all of this later in Settings.</p>
        <div className="mt-6">{children}</div>
      </main>
    </div>
  );
}

function Progress({ step, onJump }: { step: number; onJump: (i: number) => void }) {
  return (
    <ol className="flex items-center gap-1 sm:gap-2" aria-label="Setup progress">
      {STEPS.map((s, i) => {
        const done = i < step;
        const active = i === step;
        return (
          <li key={s.key} className="flex min-w-0 flex-1 items-center gap-2">
            <button type="button" onClick={() => onJump(i)} disabled={!done} aria-current={active ? 'step' : undefined}
              className={cx('flex min-w-0 items-center gap-2 text-left', done && 'cursor-pointer')}>
              <span className={cx('flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                done ? 'bg-brand-600 text-white' : active ? 'bg-brand-50 text-brand-700 ring-2 ring-brand-600' : 'bg-subtle text-muted')}>
                {done ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className={cx('hidden truncate text-xs font-medium md:block', active ? 'text-ink' : 'text-muted')}>{s.label}</span>
            </button>
            {i < STEPS.length - 1 && <span className={cx('h-px flex-1', done ? 'bg-brand-600' : 'bg-line')} />}
          </li>
        );
      })}
    </ol>
  );
}

function PlanStep({ onDone, finishFirst }: { onDone: () => void; finishFirst: () => Promise<void> }) {
  const billing = useApi<any>('/billing');
  const [interval, setBillingInterval] = useState<'MONTHLY' | 'ANNUAL'>('MONTHLY');
  const [buying, setBuying] = useState<string | null>(null);
  if (billing.isLoading) return <Loading />;
  if (billing.error) return <ErrorState error={billing.error} onRetry={() => billing.refetch()} />;
  const sub = billing.data?.subscription;
  const plans: any[] = billing.data?.plans ?? [];

  const subscribe = async (code: string) => {
    if (buying) return;
    setBuying(code);
    try {
      const res = await post('/billing/checkout', { planCode: code, interval });
      if (res.authorizationUrl) {
        // Paystack returns to Settings → Billing, so finish onboarding before leaving.
        await finishFirst();
        window.location.href = res.authorizationUrl;
        return;
      }
      const v = await post('/billing/verify', { reference: res.reference });
      if (v.status === 'SUCCESS') {
        toast.success(v.simulated ? 'Subscription activated (simulated payment — development only)' : 'Subscription activated');
        await refreshMe();
        onDone();
      } else toast.error(`Payment status: ${String(v.status).toLowerCase()}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBuying(null);
    }
  };

  return (
    <div className="space-y-4">
      {sub?.status === 'TRIALING' && (
        <Alert tone="info" title={`You’re on a free trial of ${sub.plan?.name} until ${fmtDate(sub.trialEndsAt)}`}>
          Everything is unlocked during the trial. Choosing a plan now is optional — you can subscribe any time from Settings → Billing.
        </Alert>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted">Billing period</span>
        <Segmented value={interval} onChange={(v) => setBillingInterval(v as 'MONTHLY' | 'ANNUAL')} options={[{ value: 'MONTHLY', label: 'Monthly' }, { value: 'ANNUAL', label: 'Annual (2 months free)' }]} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {plans.map((p) => {
          const price = interval === 'ANNUAL' ? p.priceAnnual : p.priceMonthly;
          const currentPlan = sub?.plan?.code === p.code;
          return (
            <div key={p.id} className={cx('rounded-xl border p-4', currentPlan ? 'border-brand-300 bg-brand-50/40' : 'border-line')}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-ink">{p.name}</span>
                {currentPlan && <Badge tone="brand">Trial plan</Badge>}
              </div>
              {p.description && <p className="mt-0.5 text-xs text-muted">{p.description}</p>}
              <div className="mt-2 text-lg font-semibold tabular text-ink">{Number(price) > 0 ? money(price, p.currency) : 'Contact us'}<span className="text-xs font-normal text-muted">{Number(price) > 0 && (interval === 'ANNUAL' ? ' / year' : ' / month')}</span></div>
              <ul className="mt-2 space-y-1">
                {(p.features ?? []).slice(0, 4).map((f: string) => <li key={f} className="flex gap-1.5 text-xs text-body"><Check className="mt-0.5 size-3 shrink-0 text-ok" />{f}</li>)}
                <li className="text-xs text-muted">{p.limits?.maxUsers ? `Up to ${p.limits.maxUsers} users` : 'Unlimited users'} · {p.limits?.maxBranches ? `${p.limits.maxBranches} branch${p.limits.maxBranches > 1 ? 'es' : ''}` : 'Unlimited branches'}</li>
              </ul>
              {Number(price) > 0 && <Button size="sm" className="mt-3 w-full" loading={buying === p.code} disabled={!!buying} onClick={() => subscribe(p.code)}>Subscribe now</Button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TeamStep() {
  const roles = useApi<any>('/team/roles');
  const [f, setF] = useState({ email: '', firstName: '', lastName: '', roleId: '' });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ id: string; email: string; role: string; devInviteLink?: string }[]>([]);
  const options = (roles.data?.roles ?? []).filter((r: any) => r.key !== 'owner').map((r: any) => ({ value: r.id, label: r.name }));

  const invite = async () => {
    if (busy) return;
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return toast.error('Enter a valid email address');
    if (!f.roleId) return toast.error('Choose a role');
    setBusy(true);
    try {
      const res = await post('/team/invitations', { email: f.email.trim(), firstName: f.firstName.trim() || undefined, lastName: f.lastName.trim() || undefined, roleId: f.roleId });
      setSent((s) => [...s, { id: res.id, email: res.email, role: options.find((o: any) => o.value === f.roleId)?.label ?? '', devInviteLink: res.devInviteLink }]);
      setF({ email: '', firstName: '', lastName: '', roleId: f.roleId });
      toast.success(`Invitation sent to ${res.email}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (roles.isLoading) return <Loading />;
  if (roles.error) return <ErrorState error={roles.error} onRetry={() => roles.refetch()} />;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Invite the people who handle bookings, visas and payments. Each person gets an email to create their account. You can skip this and invite them later from Team.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Email address" required htmlFor="inv-email" className="sm:col-span-2"><Input id="inv-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="colleague@agency.com" /></Field>
        <Field label="First name" htmlFor="inv-first"><Input id="inv-first" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></Field>
        <Field label="Last name" htmlFor="inv-last"><Input id="inv-last" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></Field>
        <Field label="Role" required htmlFor="inv-role"><Select id="inv-role" value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })} placeholder="Select a role" options={options} /></Field>
        <div className="flex items-end"><Button loading={busy} onClick={invite} className="w-full sm:w-auto">Send invitation</Button></div>
      </div>
      {sent.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {sent.map((s) => (
            <li key={s.id} className="px-3 py-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-ink">{s.email}</span>
                <span className="flex items-center gap-2"><Badge tone="info">{s.role}</Badge><Badge tone="ok">Invited</Badge></span>
              </div>
              {import.meta.env.DEV && s.devInviteLink && <div className="mt-1 break-all text-xs text-muted">Dev invite link: <span className="font-mono">{devPath(s.devInviteLink)}</span></div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

