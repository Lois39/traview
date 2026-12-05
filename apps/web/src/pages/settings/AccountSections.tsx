import { Check, ChevronDown, CreditCard, History, LogOut, MailWarning } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtDateTime, money, relative, titleCase } from '@/lib/format';
import { useAction, useApi, useInvalidate, useMembers } from '@/lib/hooks';
import {
  Alert, Avatar, Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, cx, DataTable, DetailList, EmptyState, ErrorState, Field, Input, Loading, Segmented, Select, StatusBadge,
} from '@/components/ui';
import { devPath, PasswordInput, PasswordRules, passwordValid } from '../auth/AuthLayout';
import { refreshMe } from './shared';

// ───────────────────────── Billing & subscription ─────────────────────────

const SUB_LABEL: Record<string, string> = { TRIALING: 'Free trial', ACTIVE: 'Active', PAST_DUE: 'Payment due', GRACE: 'Grace period', CANCELLED: 'Cancelled', EXPIRED: 'Expired' };

function UsageMeter({ label, used, max, unit = '' }: { label: string; used: number; max: number | null | undefined; unit?: string }) {
  const pct = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
  const tone = !max ? 'bg-brand-500' : pct >= 100 ? 'bg-bad' : pct >= 80 ? 'bg-warn' : 'bg-brand-500';
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-muted">{label}</span>
        <span className="tabular font-medium text-ink">{used.toLocaleString()}{unit} <span className="font-normal text-muted">/ {max ? `${max.toLocaleString()}${unit}` : 'Unlimited'}</span></span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-subtle" role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={max ?? undefined}>
        <div className={cx('h-full rounded-full', tone)} style={{ width: max ? `${Math.max(pct, used > 0 ? 3 : 0)}%` : '0%' }} />
      </div>
    </div>
  );
}

export function BillingSection() {
  const q = useApi<any>('/billing');
  const [params, setParams] = useSearchParams();
  const invalidate = useInvalidate();
  const [interval, setBillingInterval] = useState<'MONTHLY' | 'ANNUAL'>('MONTHLY');
  const [buying, setBuying] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const verified = useRef<string | null>(null);

  const afterChange = async () => {
    await invalidate('/billing', '/agency');
    await refreshMe().catch(() => null);
  };

  const verify = async (reference: string) => {
    setVerifying(true);
    try {
      const v = await post('/billing/verify', { reference });
      if (v.status === 'SUCCESS') toast.success(v.simulated ? 'Subscription activated (simulated payment — development only)' : 'Payment confirmed — your subscription is active');
      else if (v.status === 'PENDING') toast.info('Your payment is still being processed. We’ll update your subscription once Paystack confirms it.');
      else toast.error('The payment was not successful. No changes were made to your subscription.');
      await afterChange();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setVerifying(false);
    }
  };

  // Returning from Paystack: verify server-side, never trust the redirect alone.
  const reference = params.get('reference') ?? params.get('trxref');
  useEffect(() => {
    if (!reference || verified.current === reference) return;
    verified.current = reference;
    verify(reference).finally(() => {
      const next = new URLSearchParams(params);
      next.delete('reference'); next.delete('trxref');
      setParams(next, { replace: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference]);

  const checkout = async (planCode: string) => {
    if (buying) return;
    setBuying(planCode);
    try {
      const res = await post('/billing/checkout', { planCode, interval });
      if (res.authorizationUrl) {
        window.location.href = res.authorizationUrl;
        return;
      }
      await verify(res.reference);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBuying(null);
    }
  };

  const cancel = useAction((resume: boolean) => post('/billing/cancel', { resume }), {
    success: (r: any) => (r.cancelAtPeriodEnd ? 'Your subscription will end at the close of the current period' : 'Your subscription will renew as normal'),
    onSuccess: () => { setConfirmCancel(false); afterChange(); },
  });

  if (q.isLoading) return <Card><Loading /></Card>;
  if (q.error) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const { subscription: sub, plans = [], payments = [], usage, gateway } = q.data ?? {};
  const limits = sub?.plan?.limits ?? {};
  const lapsed = sub && ['EXPIRED', 'CANCELLED', 'GRACE', 'PAST_DUE'].includes(sub.status);
  const planName = (id: string) => plans.find((p: any) => p.id === id)?.name ?? (sub?.plan?.id === id ? sub.plan.name : '—');

  return (
    <div className="space-y-4">
      {verifying && <Alert tone="info" title="Confirming your payment…">Please wait while we verify the payment with the provider.</Alert>}
      {lapsed && (
        <Alert tone={sub.status === 'EXPIRED' || sub.status === 'CANCELLED' ? 'bad' : 'warn'} title={sub.status === 'EXPIRED' || sub.status === 'CANCELLED' ? 'Your account is read-only' : 'Your subscription payment is due'}>
          {sub.status === 'GRACE' || sub.status === 'PAST_DUE' ? `Renew before ${fmtDate(sub.graceEndsAt)} to avoid interruption.` : 'Your data is safe. Choose a plan below to continue recording bookings and payments.'}
        </Alert>
      )}
      {gateway === 'simulated' && import.meta.env.DEV && <Alert tone="info" title="Development mode">No payment gateway is configured, so checkout is simulated and activates immediately.</Alert>}

      <Card>
        <CardHeader title="Current subscription" actions={sub && <StatusBadge status={sub.status} label={SUB_LABEL[sub.status]} />} />
        {!sub ? <EmptyState title="No subscription" description="Choose a plan below to get started." /> : (
          <CardBody className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <div>
                <div className="text-lg font-semibold text-ink">{sub.plan?.name}</div>
                <div className="text-sm text-muted">{sub.status === 'TRIALING' ? 'Free trial' : `${titleCase(sub.interval)} billing · ${money(sub.interval === 'ANNUAL' ? sub.plan?.priceAnnual : sub.plan?.priceMonthly, sub.plan?.currency)}`}</div>
              </div>
              <DetailList items={[
                { label: 'Trial ends', value: fmtDate(sub.trialEndsAt), hidden: sub.status !== 'TRIALING' },
                { label: sub.cancelAtPeriodEnd ? 'Access ends' : 'Renews on', value: fmtDate(sub.currentPeriodEnd), hidden: sub.status === 'TRIALING' || !sub.currentPeriodEnd },
                { label: 'Current period started', value: fmtDate(sub.currentPeriodStart), hidden: !sub.currentPeriodStart },
                { label: 'Grace period ends', value: fmtDate(sub.graceEndsAt), hidden: !sub.graceEndsAt },
              ]} />
              {sub.cancelAtPeriodEnd && sub.status === 'ACTIVE' && (
                <Alert tone="warn" title="Cancellation scheduled" action={<Button size="sm" loading={cancel.isPending} onClick={() => cancel.mutate(true)}>Keep subscription</Button>}>
                  Your subscription won’t renew after {fmtDate(sub.currentPeriodEnd)}.
                </Alert>
              )}
              {sub.status === 'ACTIVE' && !sub.cancelAtPeriodEnd && (
                <Button variant="ghost" size="sm" className="text-bad" onClick={() => setConfirmCancel(true)}>Cancel subscription</Button>
              )}
            </div>
            <div className="space-y-4">
              <UsageMeter label="Team members" used={usage?.users ?? 0} max={limits.maxUsers} />
              <UsageMeter label="Branches" used={usage?.branches ?? 0} max={limits.maxBranches} />
              <UsageMeter label="Document storage" used={usage?.storageMb ?? 0} max={limits.storageMb} unit=" MB" />
            </div>
          </CardBody>
        )}
      </Card>

      <Card>
        <CardHeader title="Plans" description="Prices are in Naira and include all core features." actions={
          <Segmented value={interval} onChange={(v) => setBillingInterval(v as 'MONTHLY' | 'ANNUAL')} options={[{ value: 'MONTHLY', label: 'Monthly' }, { value: 'ANNUAL', label: 'Annual · 2 months free' }]} />
        } />
        <CardBody className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {plans.map((p: any) => {
            const price = interval === 'ANNUAL' ? p.priceAnnual : p.priceMonthly;
            const isCurrent = sub?.plan?.code === p.code;
            const isActiveSame = isCurrent && sub?.status === 'ACTIVE' && sub?.interval === interval;
            const label = isActiveSame ? 'Renew / extend' : isCurrent && sub?.status !== 'TRIALING' ? (sub?.status === 'ACTIVE' ? `Switch to ${interval === 'ANNUAL' ? 'annual' : 'monthly'}` : 'Renew') : `Choose ${p.name}`;
            return (
              <div key={p.id} className={cx('flex flex-col rounded-xl border p-4', isCurrent ? 'border-brand-400 ring-1 ring-brand-200' : 'border-line')}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{p.name}</span>
                  {isCurrent && <Badge tone="brand">Current</Badge>}
                </div>
                {p.description && <p className="mt-0.5 text-xs text-muted">{p.description}</p>}
                <div className="mt-3 text-xl font-semibold tabular text-ink">{money(price, p.currency)}<span className="text-xs font-normal text-muted"> / {interval === 'ANNUAL' ? 'year' : 'month'}</span></div>
                <ul className="mt-3 flex-1 space-y-1.5">
                  <li className="text-xs text-body">{p.limits?.maxUsers ? `Up to ${p.limits.maxUsers} users` : 'Unlimited users'}</li>
                  <li className="text-xs text-body">{p.limits?.maxBranches ? `${p.limits.maxBranches} branch${p.limits.maxBranches > 1 ? 'es' : ''}` : 'Unlimited branches'}</li>
                  <li className="text-xs text-body">{p.limits?.storageMb ? `${Math.round(p.limits.storageMb / 1024)} GB document storage` : 'Unlimited storage'}</li>
                  {(p.features ?? []).map((f: string) => <li key={f} className="flex gap-1.5 text-xs text-body"><Check className="mt-0.5 size-3 shrink-0 text-ok" />{f}</li>)}
                </ul>
                <Button className="mt-4 w-full" variant={isCurrent ? 'secondary' : 'primary'} icon={<CreditCard className="size-4" />} loading={buying === p.code} disabled={!!buying || verifying} onClick={() => checkout(p.code)}>{label}</Button>
              </div>
            );
          })}
        </CardBody>
        <CardBody className="border-t border-line text-xs text-muted">
          Payments are processed securely by Paystack. Your subscription is only updated after the payment is confirmed by the provider.
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Payment history" />
        <DataTable rows={payments} rowKey={(r: any) => r.id}
          empty={<EmptyState icon={<History className="size-5" />} title="No subscription payments yet" />}
          columns={[
            { key: 'date', header: 'Date', cell: (r: any) => fmtDateTime(r.paidAt ?? r.createdAt) },
            { key: 'ref', header: 'Reference', cell: (r: any) => <span className="font-mono text-xs">{r.reference}</span>, hideOnMobile: true },
            { key: 'plan', header: 'Plan', cell: (r: any) => `${planName(r.planId)} · ${titleCase(r.interval)}` },
            { key: 'amount', header: 'Amount', align: 'right', cell: (r: any) => money(r.amount, r.currency) },
            { key: 'status', header: 'Status', cell: (r: any) => <Badge tone={r.status === 'SUCCESS' ? 'ok' : r.status === 'FAILED' ? 'bad' : 'warn'}>{r.status === 'SUCCESS' ? 'Paid' : titleCase(r.status)}</Badge> },
            { key: 'act', header: '', align: 'right', cell: (r: any) => r.status === 'PENDING' ? <Button size="sm" variant="ghost" disabled={verifying} onClick={() => verify(r.reference)}>Check status</Button> : r.failureReason ? <span className="text-xs text-muted">{r.failureReason}</span> : null },
          ]} />
      </Card>

      <ConfirmDialog open={confirmCancel} onClose={() => setConfirmCancel(false)} tone="danger" confirmLabel="Cancel at period end" loading={cancel.isPending}
        title="Cancel your subscription?" description={`You’ll keep full access until ${fmtDate(sub?.currentPeriodEnd)}. After that the account becomes read-only — your data stays safe and you can renew any time.`}
        onConfirm={() => cancel.mutate(false)} />
    </div>
  );
}

// ───────────────────────── Audit trail ─────────────────────────

const ACTION_GROUPS = [
  { value: 'auth', label: 'Sign-ins & passwords' }, { value: 'booking', label: 'Bookings' }, { value: 'enquiry', label: 'Enquiries' }, { value: 'quotation', label: 'Quotations' },
  { value: 'invoice', label: 'Invoices' }, { value: 'payment', label: 'Payments' }, { value: 'refund', label: 'Refunds' }, { value: 'supplier', label: 'Suppliers' }, { value: 'expense', label: 'Expenses' },
  { value: 'customer', label: 'Customers' }, { value: 'document', label: 'Documents' }, { value: 'communication', label: 'Communications' }, { value: 'task', label: 'Tasks' },
  { value: 'employee', label: 'Team members' }, { value: 'permissions', label: 'Roles & permissions' }, { value: 'settings', label: 'Settings' },
  { value: 'subscription', label: 'Subscription' }, { value: 'support_access', label: 'Support access' }, { value: 'platform', label: 'Platform administration' },
];
const PAGE = 50;

export function AuditSection() {
  const { members } = useMembers();
  const [f, setF] = useState({ action: '', actorId: '', entityType: '', from: '', to: '' });
  const [page, setPage] = useState(0);
  const query = {
    take: PAGE + 1, skip: page * PAGE, action: f.action || undefined, actorId: f.actorId || undefined, entityType: f.entityType.trim() || undefined,
    from: f.from ? new Date(`${f.from}T00:00:00`).toISOString() : undefined, to: f.to ? new Date(`${f.to}T23:59:59`).toISOString() : undefined,
  };
  const q = useApi<any[]>('/audit', query);
  const rows = (q.data ?? []).slice(0, PAGE);
  const hasMore = (q.data?.length ?? 0) > PAGE;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setF({ ...f, [k]: e.target.value }); setPage(0); };
  const filtered = Object.values(f).some(Boolean);

  return (
    <Card>
      <CardHeader title="Audit trail" description="A permanent record of who did what and when. Entries cannot be edited or deleted." />
      <div className="grid gap-3 border-b border-line px-5 py-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Activity" htmlFor="au-action"><Select id="au-action" value={f.action} onChange={set('action')} placeholder="All activity" options={ACTION_GROUPS} /></Field>
        <Field label="Person" htmlFor="au-actor"><Select id="au-actor" value={f.actorId} onChange={set('actorId')} placeholder="Everyone" options={members.map((m) => ({ value: m.userId, label: m.name }))} /></Field>
        <Field label="Record type" htmlFor="au-entity"><Input id="au-entity" value={f.entityType} onChange={set('entityType')} placeholder="e.g. Booking, Invoice" /></Field>
        <Field label="From" htmlFor="au-from"><Input id="au-from" type="date" value={f.from} onChange={set('from')} /></Field>
        <Field label="To" htmlFor="au-to"><Input id="au-to" type="date" value={f.to} onChange={set('to')} /></Field>
      </div>
      {filtered && <div className="flex justify-end px-5 pt-2"><Button size="sm" variant="ghost" onClick={() => { setF({ action: '', actorId: '', entityType: '', from: '', to: '' }); setPage(0); }}>Clear filters</Button></div>}
      {q.isLoading ? <Loading /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !rows.length ? (
        <EmptyState title="No activity found" description={filtered ? 'Try widening the filters.' : 'Actions taken in your agency will appear here.'} />
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => <AuditRow key={r.id} row={r} />)}
        </ul>
      )}
      {(page > 0 || hasMore) && (
        <div className="flex items-center justify-between border-t border-line px-5 py-2.5 text-xs text-muted">
          <span>Page {page + 1}</span>
          <div className="flex gap-2">
            <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Button>
            <Button size="sm" disabled={!hasMore} onClick={() => setPage(page + 1)}>Older</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function actorName(r: any) {
  if (r.actor) return `${r.actor.firstName} ${r.actor.lastName}`;
  if (r.actorType === 'SYSTEM') return 'Traview (automatic)';
  if (r.actorType === 'PLATFORM_ADMIN') return 'Traview platform admin';
  return 'Unknown user';
}

export function AuditRow({ row: r, showAgency }: { row: any; showAgency?: string }) {
  const hasChanges = r.changes && typeof r.changes === 'object' && Object.keys(r.changes).length > 0;
  return (
    <li className="px-5 py-3">
      <details className="group">
        <summary className={cx('flex list-none flex-wrap items-start gap-3 [&::-webkit-details-marker]:hidden', hasChanges ? 'cursor-pointer' : 'cursor-default')} onClick={(e) => !hasChanges && e.preventDefault()}>
          <Avatar name={actorName(r)} className="mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="text-sm text-ink">{r.summary ?? r.action}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              <span className="font-medium text-body">{actorName(r)}</span>
              <span title={fmtDateTime(r.createdAt)}>{fmtDateTime(r.createdAt)} · {relative(r.createdAt)}</span>
              <code className="rounded bg-subtle px-1.5 py-px text-[11px]">{r.action}</code>
              {r.entityType && <span>{r.entityType}</span>}
              {showAgency && <span>· {showAgency}</span>}
              {r.ip && <span className="hidden sm:inline">· IP {r.ip}</span>}
            </div>
          </div>
          {hasChanges && <span className="flex items-center gap-1 text-xs font-medium text-brand-700">Details <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" /></span>}
        </summary>
        {hasChanges && <pre className="mt-2 ml-10 max-h-72 overflow-auto rounded-lg bg-subtle p-3 text-xs text-body scroll-thin">{JSON.stringify(r.changes, null, 2)}</pre>}
      </details>
    </li>
  );
}

// ───────────────────────── My account ─────────────────────────

function ProfileForm() {
  const me = useAuth((s) => s.me)!;
  const [f, setF] = useState({ firstName: me.user.firstName, lastName: me.user.lastName, phone: me.user.phone ?? '' });
  const save = useAction(() => post('/auth/profile', { ...f, phone: f.phone || null }), {
    success: 'Profile updated',
    onSuccess: (r: any) => useAuth.getState().setMe(r),
  });
  return (
    <Card>
      <CardHeader title="Your details" />
      <CardBody className="max-w-md space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="First name" required><Input value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></Field>
          <Field label="Last name" required><Input value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></Field>
        </div>
        <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Button variant="primary" loading={save.isPending} disabled={!f.firstName.trim() || !f.lastName.trim()} onClick={() => save.mutate(undefined)}>Save details</Button>
      </CardBody>
    </Card>
  );
}

export function AccountSection() {
  const me = useAuth((s) => s.me)!;
  const navigate = useNavigate();
  const clear = useAuth((s) => s.clear);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [sent, setSent] = useState<string | null | false>(false);
  const change = useAction(() => post('/auth/change-password', { currentPassword: pw.currentPassword, newPassword: pw.newPassword }), {
    success: 'Password changed', onSuccess: () => setPw({ currentPassword: '', newPassword: '', confirm: '' }),
  });
  const resend = useAction(() => post('/auth/resend-verification', {}), { success: 'Verification email sent', onSuccess: (r: any) => setSent(r?.devVerificationLink ?? null) });
  const valid = pw.currentPassword && passwordValid(pw.newPassword) && pw.newPassword === pw.confirm;
  const signOut = async () => { await post('/auth/logout', {}).catch(() => null); clear(); navigate('/login'); };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Profile" actions={<Button size="sm" variant="ghost" icon={<LogOut className="size-4" />} onClick={signOut}>Sign out</Button>} />
        <CardBody className="space-y-4">
          <div className="flex items-center gap-3">
            <Avatar name={`${me.user.firstName} ${me.user.lastName}`} className="size-11 text-sm" />
            <div>
              <div className="font-semibold text-ink">{me.user.firstName} {me.user.lastName}</div>
              <div className="text-sm text-muted">{me.membership?.role.name}{me.agency && ` · ${me.agency.name}`}</div>
            </div>
          </div>
          <DetailList items={[
            { label: 'Email', value: <span className="flex flex-wrap items-center gap-2">{me.user.email} {me.user.emailVerified ? <Badge tone="ok">Verified</Badge> : <Badge tone="warn">Not verified</Badge>}</span> },
            { label: 'Phone', value: me.user.phone || '—' },
            { label: 'Role', value: me.membership?.role.name },
            { label: 'Agency', value: me.agency?.name },
          ]} />
          {!me.user.emailVerified && (
            <Alert tone="warn" title={<span className="flex items-center gap-1.5"><MailWarning className="size-4" /> Verify your email address</span>}
              action={sent === false && <Button size="sm" loading={resend.isPending} onClick={() => resend.mutate(undefined)}>Resend link</Button>}>
              {sent === false ? `We sent a link to ${me.user.email}.` : 'A new verification link is on its way.'}
              {import.meta.env.DEV && sent && <span className="mt-1 block break-all text-xs">Dev link: <a className="text-brand-700 underline" href={devPath(sent) ?? sent}>{devPath(sent)}</a></span>}
            </Alert>
          )}
        </CardBody>
      </Card>
      <ProfileForm />

      <Card>
        <CardHeader title="Change password" description="You’ll stay signed in on this device." />
        <CardBody className="max-w-md space-y-4">
          <Field label="Current password" htmlFor="cp-current"><PasswordInput id="cp-current" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
          <Field label="New password" htmlFor="cp-new">
            <PasswordInput id="cp-new" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
            <PasswordRules password={pw.newPassword} />
          </Field>
          <Field label="Confirm new password" htmlFor="cp-confirm" error={pw.confirm && pw.confirm !== pw.newPassword ? 'Passwords do not match' : undefined}>
            <PasswordInput id="cp-confirm" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
          </Field>
          <Button variant="primary" loading={change.isPending} disabled={!valid} onClick={() => change.mutate(undefined)}>Update password</Button>
        </CardBody>
      </Card>
    </div>
  );
}
