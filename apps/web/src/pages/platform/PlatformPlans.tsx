import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { patch, post } from '@/lib/api';
import { money } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { Badge, Button, Card, Checkbox, DataTable, EmptyState, ErrorState, Field, IconButton, Input, Modal, PageHeader, Select, Textarea } from '@/components/ui';

export function PlansPage() {
  const q = useApi<any[]>('/platform/plans');
  const [editing, setEditing] = useState<any | 'new' | null>(null);
  const limit = (v: number | null | undefined, unit = '') => (v == null ? 'Unlimited' : `${v.toLocaleString()}${unit}`);

  return (
    <div>
      <PageHeader title="Plans" description="Subscription plans offered to agencies. Inactive plans are hidden from new checkouts but existing subscribers keep them."
        actions={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>New plan</Button>} />
      <Card>
        {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
          <DataTable loading={q.isLoading} rows={q.data} rowKey={(r) => r.id} onRowClick={(r) => setEditing(r)}
            empty={<EmptyState title="No plans yet" action={<Button variant="primary" onClick={() => setEditing('new')}>Create a plan</Button>} />}
            columns={[
              { key: 'name', header: 'Plan', cell: (r) => <div><div className="font-medium text-ink">{r.name} <span className="font-mono text-xs font-normal text-muted">{r.code}</span></div>{r.description && <div className="text-xs text-muted">{r.description}</div>}</div> },
              { key: 'monthly', header: 'Monthly', align: 'right', cell: (r) => money(r.priceMonthly, r.currency) },
              { key: 'annual', header: 'Annual', align: 'right', cell: (r) => money(r.priceAnnual, r.currency) },
              { key: 'limits', header: 'Limits', cell: (r) => <span className="text-xs text-body">{limit(r.limits?.maxUsers)} users · {limit(r.limits?.maxBranches)} branches · {limit(r.limits?.storageMb, ' MB')}</span>, hideOnMobile: true },
              { key: 'subs', header: 'Subscribers', align: 'right', cell: (r) => r._count?.subscriptions ?? 0 },
              { key: 'active', header: 'Status', cell: (r) => r.isActive ? <Badge tone="ok">Active</Badge> : <Badge>Inactive</Badge> },
              { key: 'edit', header: '', align: 'right', cell: (r) => <IconButton label={`Edit ${r.name}`} onClick={(e) => { e.stopPropagation(); setEditing(r); }}><Pencil className="size-4" /></IconButton> },
            ]} />
        )}
      </Card>
      {editing && <PlanModal plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

const numOrEmpty = (v: number | null | undefined) => (v == null ? '' : String(v));

function PlanModal({ plan, onClose }: { plan: any | null; onClose: () => void }) {
  const [f, setF] = useState({
    code: plan?.code ?? '', name: plan?.name ?? '', description: plan?.description ?? '', currency: plan?.currency ?? 'NGN',
    priceMonthly: plan ? String(Number(plan.priceMonthly)) : '', priceAnnual: plan ? String(Number(plan.priceAnnual)) : '',
    maxUsers: numOrEmpty(plan?.limits?.maxUsers), maxBranches: numOrEmpty(plan?.limits?.maxBranches), storageMb: numOrEmpty(plan?.limits?.storageMb),
    features: (plan?.features ?? []).join('\n'), isActive: plan?.isActive ?? true, sortOrder: String(plan?.sortOrder ?? 0),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const intOrNull = (v: string) => (v.trim() === '' ? null : Math.trunc(Number(v)));
  const priceOk = (v: string) => v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
  const limitOk = (v: string) => v.trim() === '' || (Number.isInteger(Number(v)) && Number(v) >= 0);
  const valid = f.name.trim().length >= 2 && (plan || /^[a-z0-9_-]{2,30}$/.test(f.code.trim())) && priceOk(f.priceMonthly) && priceOk(f.priceAnnual)
    && limitOk(f.maxUsers) && limitOk(f.maxBranches) && limitOk(f.storageMb);

  const save = useAction(() => {
    const body = {
      name: f.name.trim(), description: f.description.trim() || null, currency: f.currency,
      priceMonthly: Number(f.priceMonthly), priceAnnual: Number(f.priceAnnual),
      limits: { maxUsers: intOrNull(f.maxUsers), maxBranches: intOrNull(f.maxBranches), storageMb: intOrNull(f.storageMb) },
      features: f.features.split('\n').map((s: string) => s.trim()).filter(Boolean), isActive: f.isActive, sortOrder: Number(f.sortOrder) || 0,
    };
    return plan ? patch(`/platform/plans/${plan.id}`, body) : post('/platform/plans', { ...body, code: f.code.trim() });
  }, { success: plan ? 'Plan updated' : 'Plan created', invalidate: ['/platform'], onSuccess: onClose });

  return (
    <Modal open onClose={onClose} size="lg" title={plan ? `Edit ${plan.name}` : 'New plan'}
      description={plan ? 'Price changes apply to the next renewal. Existing payments are not changed.' : undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!valid} onClick={() => save.mutate(undefined)}>{plan ? 'Save plan' : 'Create plan'}</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" required htmlFor="pl-name"><Input id="pl-name" value={f.name} onChange={set('name')} /></Field>
          <Field label="Code" required htmlFor="pl-code" hint={plan ? 'Codes cannot be changed' : 'Lowercase letters, numbers, - or _'}><Input id="pl-code" className="font-mono" disabled={!!plan} value={f.code} onChange={set('code')} placeholder="e.g. growth" /></Field>
        </div>
        <Field label="Description" htmlFor="pl-desc"><Input id="pl-desc" value={f.description} onChange={set('description')} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Currency" htmlFor="pl-ccy"><Select id="pl-ccy" value={f.currency} onChange={set('currency')} options={['NGN', 'USD', 'GBP', 'EUR'].map((c) => ({ value: c, label: c }))} /></Field>
          <Field label="Monthly price" required htmlFor="pl-m"><Input id="pl-m" type="number" min={0} step="0.01" value={f.priceMonthly} onChange={set('priceMonthly')} /></Field>
          <Field label="Annual price" required htmlFor="pl-a"><Input id="pl-a" type="number" min={0} step="0.01" value={f.priceAnnual} onChange={set('priceAnnual')} /></Field>
        </div>
        <fieldset>
          <legend className="mb-2 text-xs font-medium text-body">Limits <span className="font-normal text-muted">— leave blank for unlimited</span></legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Max users" htmlFor="pl-u"><Input id="pl-u" type="number" min={0} value={f.maxUsers} onChange={set('maxUsers')} placeholder="Unlimited" /></Field>
            <Field label="Max branches" htmlFor="pl-b"><Input id="pl-b" type="number" min={0} value={f.maxBranches} onChange={set('maxBranches')} placeholder="Unlimited" /></Field>
            <Field label="Storage (MB)" htmlFor="pl-s"><Input id="pl-s" type="number" min={0} value={f.storageMb} onChange={set('storageMb')} placeholder="Unlimited" /></Field>
          </div>
        </fieldset>
        <Field label="Features" htmlFor="pl-f" hint="One per line — shown on the plan card"><Textarea id="pl-f" rows={5} value={f.features} onChange={set('features')} /></Field>
        <div className="flex flex-wrap items-end gap-6">
          <Field label="Display order" htmlFor="pl-o" className="w-32"><Input id="pl-o" type="number" value={f.sortOrder} onChange={set('sortOrder')} /></Field>
          <Checkbox label="Available for new subscriptions" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} className="pb-2" />
        </div>
      </div>
    </Modal>
  );
}
