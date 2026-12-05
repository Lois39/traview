import { FileCheck2, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { del, put } from '@/lib/api';
import { SERVICE_LABEL } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { Badge, Button, Card, CardBody, CardHeader, Checkbox, ConfirmDialog, EmptyState, ErrorState, Field, IconButton, Input, Loading, Modal, Tabs, Textarea } from '@/components/ui';
import { SaveFooter, WithAgency } from './AgencySections';

// ───────────────────────── Workflow settings ─────────────────────────

export function WorkflowSection() {
  return <WithAgency>{(a) => <WorkflowForm key={a.updatedAt} agency={a} />}</WithAgency>;
}

function WorkflowForm({ agency }: { agency: any }) {
  const workflows: Record<string, { stages: { key: string; label: string; description: string; terminal?: string }[] }> = agency.workflows ?? {};
  const types = Object.keys(workflows);
  const savedLabels = agency.settings?.workflowLabels ?? {};
  const initialLabels: Record<string, Record<string, string>> = Object.fromEntries(types.map((t) => [t, Object.fromEntries(workflows[t].stages.map((s) => [s.key, savedLabels?.[t]?.[s.key] ?? '']))]));
  const initialRem = { departureHours: String(agency.settings?.reminders?.departureHours ?? 48), paymentReminderDays: String(agency.settings?.reminders?.paymentReminderDays ?? 3) };
  const [labels, setLabels] = useState(initialLabels);
  const [rem, setRem] = useState(initialRem);
  const [tab, setTab] = useState(types[0] ?? 'FLIGHT');
  const labelsDirty = JSON.stringify(labels) !== JSON.stringify(initialLabels);
  const remDirty = JSON.stringify(rem) !== JSON.stringify(initialRem);

  const saveLabels = useAction(() => put('/agency/settings', {
    workflowLabels: Object.fromEntries(types.map((t) => [t, Object.fromEntries(Object.entries(labels[t]).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]))])),
  }), { success: 'Stage names saved', invalidate: ['/agency', '/bookings'] });
  const saveRem = useAction(() => {
    const d = Number(rem.departureHours), p = Number(rem.paymentReminderDays);
    if (!Number.isInteger(d) || d < 1 || d > 240) throw new Error('Departure reminder must be between 1 and 240 hours');
    if (!Number.isInteger(p) || p < 1 || p > 30) throw new Error('Overdue reminder interval must be between 1 and 30 days');
    return put('/agency/settings', { reminders: { departureHours: d, paymentReminderDays: p } });
  }, { success: 'Reminder settings saved', invalidate: ['/agency'] });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Stage names" description="Rename workflow stages to match how your team talks. The underlying stages, rules and alerts stay the same." />
        <Tabs className="px-3" value={tab} onChange={setTab} tabs={types.map((t) => ({ value: t, label: SERVICE_LABEL[t] ?? t }))} />
        <CardBody className="space-y-3">
          {(workflows[tab]?.stages ?? []).map((s, i) => (
            <div key={s.key} className="grid items-center gap-2 sm:grid-cols-[28px_1fr_1fr]">
              <span className="hidden size-6 items-center justify-center rounded-full bg-subtle text-xs font-medium text-muted sm:flex">{i + 1}</span>
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">{s.label} {s.terminal && <Badge className="ml-1">{s.terminal === 'success' ? 'Final' : 'Cancelled'}</Badge>}</div>
                <div className="text-xs text-muted">{s.description}</div>
              </div>
              <Input aria-label={`Custom name for ${s.label}`} placeholder={s.label} maxLength={60} value={labels[tab]?.[s.key] ?? ''}
                onChange={(e) => setLabels({ ...labels, [tab]: { ...labels[tab], [s.key]: e.target.value } })} />
            </div>
          ))}
          <p className="text-xs text-muted">Leave a field blank to use the standard name.</p>
        </CardBody>
        <SaveFooter dirty={labelsDirty} loading={saveLabels.isPending} onSave={() => saveLabels.mutate(undefined)} onReset={() => setLabels(initialLabels)} label="Save stage names" />
      </Card>
      <Card>
        <CardHeader title="Reminders" description="When Traview reminds customers and flags work for your team." />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <Field label="Departure reminder (hours before departure)" htmlFor="rem-dep" hint="Customers with flights and tours departing within this window get a reminder.">
            <Input id="rem-dep" type="number" min={1} max={240} value={rem.departureHours} onChange={(e) => setRem({ ...rem, departureHours: e.target.value })} />
          </Field>
          <Field label="Overdue payment reminders (every N days)" htmlFor="rem-pay" hint="How often customers with overdue invoices are reminded to pay.">
            <Input id="rem-pay" type="number" min={1} max={30} value={rem.paymentReminderDays} onChange={(e) => setRem({ ...rem, paymentReminderDays: e.target.value })} />
          </Field>
        </CardBody>
        <SaveFooter dirty={remDirty} loading={saveRem.isPending} onSave={() => saveRem.mutate(undefined)} onReset={() => setRem(initialRem)} label="Save reminders" />
      </Card>
    </div>
  );
}

// ───────────────────────── Visa checklist templates ─────────────────────────

interface VisaTemplate { id: string; country: string; category: string; notes?: string | null; items: { name: string; required: boolean }[] }

const STARTER_ITEMS = [
  { name: 'International passport (valid 6+ months)', required: true },
  { name: 'Passport photographs', required: true },
  { name: 'Completed application form', required: true },
  { name: 'Bank statements (last 6 months)', required: true },
  { name: 'Employment / business letter', required: true },
  { name: 'Travel insurance', required: false },
];

export function VisaTemplatesSection() {
  const q = useApi<VisaTemplate[]>('/visa-templates');
  const [editing, setEditing] = useState<VisaTemplate | 'new' | null>(null);
  const [removing, setRemoving] = useState<VisaTemplate | null>(null);
  const remove = useAction((id: string) => del(`/visa-templates/${id}`), { success: 'Template deleted', invalidate: ['/visa-templates'], onSuccess: () => setRemoving(null) });

  return (
    <Card>
      <CardHeader title="Visa checklist templates" description="Standard document lists per destination and visa type. Apply them to visa applications to request documents in one step."
        actions={<Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>New template</Button>} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? (
        <EmptyState icon={<FileCheck2 className="size-5" />} title="No checklist templates yet" description="Create one for each destination you handle often, e.g. United Kingdom — Visitor."
          action={<Button variant="primary" onClick={() => setEditing('new')}>Create a template</Button>} />
      ) : (
        <ul className="divide-y divide-line">
          {q.data.map((t) => (
            <li key={t.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
              <div className="min-w-0">
                <div className="font-medium text-ink">{t.country} <span className="font-normal text-muted">· {t.category}</span></div>
                <div className="mt-0.5 text-xs text-muted">{t.items.length} documents · {t.items.filter((i) => i.required).length} required</div>
                {t.notes && <div className="mt-1 text-xs text-body">{t.notes}</div>}
              </div>
              <div className="flex gap-1">
                <IconButton label="Edit template" onClick={() => setEditing(t)}><Pencil className="size-4" /></IconButton>
                <IconButton label="Delete template" className="hover:text-bad" onClick={() => setRemoving(t)}><Trash2 className="size-4" /></IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <VisaTemplateModal template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} tone="danger" confirmLabel="Delete" loading={remove.isPending}
        title="Delete this template?" description={removing ? `${removing.country} · ${removing.category}. Checklists already applied to bookings are not affected.` : undefined}
        onConfirm={() => removing && remove.mutate(removing.id)} />
    </Card>
  );
}

function VisaTemplateModal({ template, onClose }: { template: VisaTemplate | null; onClose: () => void }) {
  const [country, setCountry] = useState(template?.country ?? '');
  const [category, setCategory] = useState(template?.category ?? '');
  const [notes, setNotes] = useState(template?.notes ?? '');
  const [items, setItems] = useState(template?.items?.length ? template.items : STARTER_ITEMS);
  const valid = country.trim() && category.trim() && items.some((i) => i.name.trim());
  const save = useAction(() => put('/visa-templates', {
    country: country.trim(), category: category.trim(), notes: notes.trim() || undefined, items: items.filter((i) => i.name.trim()).map((i) => ({ name: i.name.trim(), required: i.required })),
  }), { success: 'Template saved', invalidate: ['/visa-templates'], onSuccess: onClose });

  return (
    <Modal open onClose={onClose} size="lg" title={template ? 'Edit checklist template' : 'New checklist template'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!valid} onClick={() => save.mutate(undefined)}>Save template</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Destination country" required htmlFor="vt-country"><Input id="vt-country" autoFocus={!template} disabled={!!template} value={country} onChange={(e) => setCountry(e.target.value)} placeholder="e.g. United Kingdom" /></Field>
          <Field label="Visa category" required htmlFor="vt-cat"><Input id="vt-cat" disabled={!!template} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Standard Visitor" /></Field>
        </div>
        {template && <p className="-mt-2 text-xs text-muted">To change the country or category, create a new template.</p>}
        <Field label="Notes" htmlFor="vt-notes"><Textarea id="vt-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Processing times, embassy notes…" /></Field>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-body">Documents</span>
            <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setItems([...items, { name: '', required: true }])}>Add document</Button>
          </div>
          <div className="space-y-2">
            {items.map((it, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input aria-label={`Document ${i + 1}`} value={it.name} onChange={(e) => setItems(items.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)))} placeholder="Document name" />
                <Checkbox label="Required" checked={it.required} onChange={(e) => setItems(items.map((x, idx) => (idx === i ? { ...x, required: e.target.checked } : x)))} className="shrink-0" />
                <IconButton label="Remove document" className="hover:text-bad" onClick={() => setItems(items.filter((_, idx) => idx !== i))}><Trash2 className="size-4" /></IconButton>
              </div>
            ))}
            {!items.length && <p className="text-sm text-muted">Add at least one document.</p>}
          </div>
        </div>
      </div>
    </Modal>
  );
}
