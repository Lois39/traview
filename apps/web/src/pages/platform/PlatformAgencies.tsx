import { Search } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { patch } from '@/lib/api';
import { fmtDate, fmtDateTime, money, relative, titleCase } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, DataTable, DetailList, EmptyState, ErrorState, Field, Input, Loading, Modal, PageHeader, Select, StatCard, StatusBadge, Textarea,
} from '@/components/ui';
import { AuditRow } from '../settings/AccountSections';

export const AGENCY_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'];
export const SUB_STATUSES = ['TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE', 'CANCELLED', 'EXPIRED'];
const SUB_LABEL: Record<string, string> = { TRIALING: 'Free trial', ACTIVE: 'Active', PAST_DUE: 'Payment due', GRACE: 'Grace period', CANCELLED: 'Cancelled', EXPIRED: 'Expired' };
const AGENCY_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'neutral'> = { ACTIVE: 'ok', PENDING: 'warn', SUSPENDED: 'bad', DEACTIVATED: 'neutral' };

export function AgencyStatusBadge({ status }: { status: string }) {
  return <Badge tone={AGENCY_TONE[status] ?? 'neutral'}>{titleCase(status)}</Badge>;
}

export function AgenciesList() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const list = useApi<any[]>('/platform/agencies', { q: search || undefined, status: status || undefined });

  return (
    <div>
      <PageHeader title="Agencies" description="Every agency on Traview, with plan, status and usage counts." />
      <Card>
        <form className="flex flex-wrap items-end gap-3 border-b border-line px-5 py-3" onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); }}>
          <Field label="Search" htmlFor="ag-q" className="min-w-56 flex-1">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
              <Input id="ag-q" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => setSearch(q.trim())} placeholder="Agency name or email" />
            </div>
          </Field>
          <Field label="Status" htmlFor="ag-status" className="w-44">
            <Select id="ag-status" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={AGENCY_STATUSES.map((s) => ({ value: s, label: titleCase(s) }))} />
          </Field>
          <Button type="submit">Search</Button>
        </form>
        {list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
          <DataTable loading={list.isLoading} rows={list.data} rowKey={(r) => r.id} onRowClick={(r) => navigate(`/platform/agencies/${r.id}`)}
            empty={<EmptyState title="No agencies match" description={search || status ? 'Try a different search or status.' : 'Agencies appear here when they register.'} />}
            columns={[
              { key: 'name', header: 'Agency', cell: (r) => <div><div className="font-medium text-ink">{r.name}</div><div className="text-xs text-muted">{r.email ?? '—'}{r.city ? ` · ${r.city}` : ''}</div></div> },
              { key: 'status', header: 'Status', cell: (r) => <div className="flex flex-col items-start gap-1"><AgencyStatusBadge status={r.status} />{!r.onboardingCompleted && <span className="text-[11px] text-muted">Setting up</span>}</div> },
              { key: 'plan', header: 'Plan', cell: (r) => r.subscription ? <div><div className="text-ink">{r.subscription.plan?.name}</div><StatusBadge status={r.subscription.status} label={SUB_LABEL[r.subscription.status]} /></div> : <span className="text-muted">None</span> },
              { key: 'members', header: 'Members', align: 'right', cell: (r) => r._count.memberships },
              { key: 'bookings', header: 'Bookings', align: 'right', cell: (r) => r._count.bookings, hideOnMobile: true },
              { key: 'customers', header: 'Customers', align: 'right', cell: (r) => r._count.customers, hideOnMobile: true },
              { key: 'activity', header: 'Last activity', cell: (r) => r.lastActivityAt ? <span title={fmtDateTime(r.lastActivityAt)}>{relative(r.lastActivityAt)}</span> : <span className="text-muted">No activity</span> },
              { key: 'created', header: 'Joined', cell: (r) => fmtDate(r.createdAt), hideOnMobile: true },
            ]} />
        )}
        {list.data && list.data.length > 0 && <div className="border-t border-line px-5 py-2.5 text-xs text-muted">{list.data.length} agenc{list.data.length === 1 ? 'y' : 'ies'}</div>}
      </Card>
    </div>
  );
}

export function AgencyDetail() {
  const { id } = useParams();
  const q = useApi<any>(`/platform/agencies/${id}`);
  const [statusOpen, setStatusOpen] = useState(false);
  const [subOpen, setSubOpen] = useState(false);

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const a = q.data;
  const sub = a.subscription;
  const now = Date.now();
  const activeGrants = (a.supportGrants ?? []).filter((g: any) => !g.revokedAt && new Date(g.expiresAt).getTime() > now);

  return (
    <div>
      <PageHeader title={a.name} back={{ to: '/platform/agencies', label: 'All agencies' }}
        description={<span className="flex flex-wrap items-center gap-2"><AgencyStatusBadge status={a.status} />{sub && <StatusBadge status={sub.status} label={SUB_LABEL[sub.status]} />}<span>Joined {fmtDate(a.createdAt)}</span></span>}
        actions={<>
          <Button onClick={() => setStatusOpen(true)}>Change status</Button>
          {sub && <Button variant="primary" onClick={() => setSubOpen(true)}>Adjust subscription</Button>}
        </>} />

      {activeGrants.length > 0 && (
        <Alert tone="warn" className="mb-4" title="Support access currently granted by this agency">
          {activeGrants.map((g: any) => `${g.reason} (until ${fmtDateTime(g.expiresAt)})`).join(' · ')}
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Members" value={a._count.memberships} />
        <StatCard label="Branches" value={a._count.branches} />
        <StatCard label="Bookings" value={a._count.bookings} hint="Count only" />
        <StatCard label="Customers" value={a._count.customers} hint="Count only" />
        <StatCard label="Storage used" value={`${a.storageMb} MB`} hint={sub?.plan?.limits?.storageMb ? `of ${Math.round(sub.plan.limits.storageMb / 1024)} GB` : undefined} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Agency profile" />
          <CardBody>
            <DetailList items={[
              { label: 'Email', value: a.email }, { label: 'Phone', value: a.phone }, { label: 'Address', value: [a.address, a.city].filter(Boolean).join(', ') || '—' },
              { label: 'Country', value: a.country }, { label: 'Registration number', value: a.registrationNumber }, { label: 'Reporting currency', value: a.reportingCurrency },
              { label: 'Onboarding', value: a.onboardingCompleted ? 'Completed' : 'Not finished' }, { label: 'Slug', value: <code className="text-xs">{a.slug}</code> },
            ]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Owners" />
          {!a.owners?.length ? <EmptyState title="No owners found" /> : (
            <ul className="divide-y divide-line">
              {a.owners.map((o: any) => (
                <li key={o.email} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                  <div><div className="text-sm font-medium text-ink">{o.firstName} {o.lastName}</div><div className="text-xs text-muted">{o.email}</div></div>
                  <span className="text-xs text-muted">{o.lastLoginAt ? `Last sign-in ${relative(o.lastLoginAt)}` : 'Never signed in'}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Subscription" />
        {!sub ? <EmptyState title="No subscription" /> : (
          <>
            <CardBody>
              <DetailList cols={3} items={[
                { label: 'Plan', value: `${sub.plan?.name} (${money(sub.interval === 'ANNUAL' ? sub.plan?.priceAnnual : sub.plan?.priceMonthly, sub.plan?.currency)} / ${sub.interval === 'ANNUAL' ? 'year' : 'month'})` },
                { label: 'Status', value: <StatusBadge status={sub.status} label={SUB_LABEL[sub.status]} /> },
                { label: 'Billing', value: titleCase(sub.interval) },
                { label: 'Trial ends', value: fmtDate(sub.trialEndsAt), hidden: !sub.trialEndsAt },
                { label: 'Current period ends', value: fmtDate(sub.currentPeriodEnd) },
                { label: 'Grace ends', value: fmtDate(sub.graceEndsAt), hidden: !sub.graceEndsAt },
                { label: 'Cancels at period end', value: sub.cancelAtPeriodEnd ? 'Yes' : 'No' },
                { label: 'Plan limits', value: `${sub.plan?.limits?.maxUsers ?? '∞'} users · ${sub.plan?.limits?.maxBranches ?? '∞'} branches` },
              ]} />
            </CardBody>
            <div className="border-t border-line">
              <div className="px-5 pt-3 text-xs font-semibold uppercase tracking-wide text-muted">Subscription payments</div>
              <DataTable rows={sub.payments} rowKey={(r: any) => r.id} empty={<EmptyState title="No subscription payments" />}
                columns={[
                  { key: 'date', header: 'Date', cell: (r: any) => fmtDateTime(r.paidAt ?? r.createdAt) },
                  { key: 'ref', header: 'Reference', cell: (r: any) => <span className="font-mono text-xs">{r.reference}</span> },
                  { key: 'interval', header: 'Interval', cell: (r: any) => titleCase(r.interval) },
                  { key: 'provider', header: 'Provider', cell: (r: any) => titleCase(r.provider), hideOnMobile: true },
                  { key: 'amount', header: 'Amount', align: 'right', cell: (r: any) => money(r.amount, r.currency) },
                  { key: 'status', header: 'Status', cell: (r: any) => <Badge tone={r.status === 'SUCCESS' ? 'ok' : r.status === 'FAILED' ? 'bad' : 'warn'}>{r.status === 'SUCCESS' ? 'Paid' : titleCase(r.status)}</Badge> },
                ]} />
            </div>
          </>
        )}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Platform-level activity" description="Account, subscription, support and administrator actions only." />
          {!a.audit?.length ? <EmptyState title="No platform activity yet" /> : <ul className="divide-y divide-line">{a.audit.map((r: any) => <AuditRow key={r.id} row={r} />)}</ul>}
        </Card>
        <Card>
          <CardHeader title="Support access grants" description="Granted by the agency owner" />
          {!a.supportGrants?.length ? <EmptyState title="No support access granted" description="Support staff cannot open this agency’s data." /> : (
            <ul className="divide-y divide-line">
              {a.supportGrants.map((g: any) => {
                const st = g.revokedAt ? 'Revoked' : new Date(g.expiresAt).getTime() < now ? 'Expired' : 'Active';
                return (
                  <li key={g.id} className="px-5 py-3">
                    <div className="flex items-center justify-between gap-2"><span className="text-sm text-ink">{g.reason}</span><Badge tone={st === 'Active' ? 'warn' : 'neutral'}>{st}</Badge></div>
                    <div className="mt-0.5 text-xs text-muted">Granted {fmtDateTime(g.createdAt)} · expires {fmtDateTime(g.expiresAt)}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <StatusModal open={statusOpen} onClose={() => setStatusOpen(false)} agency={a} />
      {sub && <SubscriptionModal open={subOpen} onClose={() => setSubOpen(false)} agency={a} />}
    </div>
  );
}

function StatusModal({ open, onClose, agency }: { open: boolean; onClose: () => void; agency: any }) {
  const [status, setStatus] = useState(agency.status);
  const [reason, setReason] = useState('');
  const save = useAction(() => patch(`/platform/agencies/${agency.id}/status`, { status, reason: reason.trim() }), {
    success: 'Agency status updated', invalidate: ['/platform'], onSuccess: () => { setReason(''); onClose(); },
  });
  return (
    <Modal open={open} onClose={onClose} title="Change agency status" size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant={status === 'SUSPENDED' || status === 'DEACTIVATED' ? 'danger' : 'primary'} loading={save.isPending} disabled={status === agency.status || reason.trim().length < 3} onClick={() => save.mutate(undefined)}>Update status</Button></>}>
      <div className="space-y-4">
        <Field label="New status" htmlFor="st-status"><Select id="st-status" value={status} onChange={(e) => setStatus(e.target.value)} options={AGENCY_STATUSES.map((s) => ({ value: s, label: titleCase(s) }))} /></Field>
        {(status === 'SUSPENDED' || status === 'DEACTIVATED') && status !== agency.status && <Alert tone="warn">Members of {agency.name} will lose access to the agency app.</Alert>}
        <Field label="Reason" required htmlFor="st-reason" hint="Recorded in the platform audit log"><Textarea id="st-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function SubscriptionModal({ open, onClose, agency }: { open: boolean; onClose: () => void; agency: any }) {
  const sub = agency.subscription;
  const plans = useApi<any[]>('/platform/plans');
  const [planId, setPlanId] = useState(sub.planId);
  const [status, setStatus] = useState(sub.status);
  const [extendDays, setExtendDays] = useState('');
  const [reason, setReason] = useState('');
  const ext = Number(extendDays);
  const extValid = !extendDays || (Number.isInteger(ext) && ext >= 1 && ext <= 365);
  const changed = planId !== sub.planId || status !== sub.status || (!!extendDays && extValid);
  const save = useAction(() => patch(`/platform/agencies/${agency.id}/subscription`, {
    reason: reason.trim(), ...(planId !== sub.planId ? { planId } : {}), ...(status !== sub.status ? { status } : {}), ...(extendDays ? { extendDays: ext } : {}),
  }), { success: 'Subscription updated', invalidate: ['/platform'], onSuccess: () => { setReason(''); setExtendDays(''); onClose(); } });

  return (
    <Modal open={open} onClose={onClose} title="Adjust subscription" description={agency.name}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!changed || !extValid || reason.trim().length < 3} onClick={() => save.mutate(undefined)}>Apply changes</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Plan" htmlFor="sb-plan">
            {plans.isLoading ? <Loading /> : <Select id="sb-plan" value={planId} onChange={(e) => setPlanId(e.target.value)} options={(plans.data ?? []).map((p) => ({ value: p.id, label: `${p.name}${p.isActive ? '' : ' (inactive)'}` }))} />}
          </Field>
          <Field label="Status" htmlFor="sb-status"><Select id="sb-status" value={status} onChange={(e) => setStatus(e.target.value)} options={SUB_STATUSES.map((s) => ({ value: s, label: SUB_LABEL[s] }))} /></Field>
        </div>
        <Field label="Extend current period by (days)" htmlFor="sb-ext" hint={`Currently ends ${fmtDate(sub.currentPeriodEnd)}. Leave blank to keep the date.`} error={!extValid ? 'Enter 1–365 days' : undefined}>
          <Input id="sb-ext" type="number" min={1} max={365} value={extendDays} onChange={(e) => setExtendDays(e.target.value)} className="max-w-40" />
        </Field>
        <Field label="Reason" required htmlFor="sb-reason" hint="Recorded in the platform audit log and visible to the agency"><Textarea id="sb-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Extended trial after onboarding call" /></Field>
      </div>
    </Modal>
  );
}
