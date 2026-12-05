/** Booking detail tabs: overview, travellers, closure, documents, tasks, communications, timeline. */
import { CheckCircle2, Circle, Clock, Lock, MessageSquare, Plus, RotateCcw, Send, ShieldAlert, Unlock, Upload, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DocumentList, UploadDocumentModal } from '@/components/documents';
import { MemberSelect } from '@/components/pickers';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, ConfirmDialog, cx, DetailList, EmptyState, Field, Input, Modal, Money, Select, StatusBadge, Textarea } from '@/components/ui';
import { ApiError, patch, post, put } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, personName, relative, SERVICE_LABEL } from '@/lib/format';
import { useAction, useMembers } from '@/lib/hooks';
import { departureOf, routeOf, travellerFromApi, travellersPayload, TravellersEditor, type TravellerDraft } from './shared';

const INV = ['/bookings', '/issues', '/dashboard', '/tasks', '/communications', '/tour-packages'];

export function userName(users: any[] | undefined, id?: string | null) {
  if (!id) return 'System';
  const u = users?.find((x) => x.id === id);
  return u ? `${u.firstName} ${u.lastName}` : 'Former member';
}

const NOUN: Record<string, string> = { FLIGHT: 'Passenger', VISA: 'Applicant', TOUR: 'Participant', OTHER: 'Traveller' };

// ───────────────────────── Overview ─────────────────────────

export function OverviewTab({ b, onTab }: { b: any; onTab: (t: string) => void }) {
  const can = useCan();
  const showCost = can('finance.view');
  const total = b.items.reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Key facts" />
        <CardBody>
          <DetailList cols={3} items={[
            { label: 'Service', value: SERVICE_LABEL[b.serviceType] },
            { label: 'Customer', value: <Link className="text-brand-700 hover:underline" to={`/customers/${b.customerId}`}>{personName(b.customer)}</Link> },
            { label: 'Contact', value: [b.customer?.phone, b.customer?.email].filter(Boolean).join(' · ') || '—' },
            { label: 'Trip', value: b.trip ? <Link className="text-brand-700 hover:underline" to={`/trips/${b.trip.id}`}>{b.trip.reference} · {b.trip.name}</Link> : '—' },
            { label: b.serviceType === 'VISA' ? 'Intended travel' : 'Departure / start', value: fmtDateTime(departureOf(b)) },
            { label: 'Return / end', value: fmtDate(b.endDate), hidden: !b.endDate },
            { label: 'Route', value: routeOf(b.segments), hidden: b.serviceType !== 'FLIGHT' },
            { label: 'PNR', value: b.flight?.pnr ? <span className="font-mono">{b.flight.pnr}</span> : 'Not yet recorded', hidden: b.serviceType !== 'FLIGHT' },
            { label: 'Destination', value: b.visa ? `${b.visa.destinationCountry} — ${b.visa.visaCategory}` : b.tour?.destination, hidden: !b.visa && !b.tour },
            { label: 'Key deadline', value: b.deadline ? <span className={new Date(b.deadline) < new Date() ? 'font-medium text-bad' : ''}>{fmtDateTime(b.deadline)} ({relative(b.deadline)})</span> : '—' },
            { label: 'Created', value: `${fmtDate(b.createdAt)} by ${userName(b.users, b.createdById)}` },
            { label: 'From quotation', value: b.quotation ? <Link className="text-brand-700 hover:underline" to={`/quotations/${b.quotation.id}`}>{b.quotation.number}</Link> : '—', hidden: !b.quotation },
            { label: 'From enquiry', value: b.enquiry ? <Link className="text-brand-700 hover:underline" to={`/enquiries/${b.enquiry.id}`}>{b.enquiry.reference}</Link> : '—', hidden: !b.enquiry },
            { label: 'Cancellation reason', value: b.cancellationReason, hidden: !b.cancellationReason },
          ]} />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Items & selling price" description={b.currency !== (b.finance?.currency ?? b.currency) ? `Booking currency ${b.currency} at ${Number(b.fxRate)} to reporting currency` : undefined} />
        {!b.items.length ? <CardBody><p className="text-sm text-muted">No selling items yet. Use “Edit booking” to add what the customer is paying for.</p></CardBody> : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[480px] text-sm">
              <thead><tr className="border-b border-line bg-subtle/60 text-left text-xs text-muted"><th className="px-4 py-2 font-medium">Description</th><th className="px-4 py-2 text-right font-medium">Qty</th><th className="px-4 py-2 text-right font-medium">Unit price</th>{showCost && <th className="px-4 py-2 text-right font-medium">Est. unit cost</th>}<th className="px-4 py-2 text-right font-medium">Amount</th></tr></thead>
              <tbody>
                {b.items.map((i: any) => (
                  <tr key={i.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-2.5 text-ink">{i.description}</td>
                    <td className="px-4 py-2.5 text-right tabular">{i.quantity}</td>
                    <td className="px-4 py-2.5 text-right"><Money value={i.unitPrice} currency={b.currency} /></td>
                    {showCost && <td className="px-4 py-2.5 text-right">{i.estimatedUnitCost != null ? <Money value={i.estimatedUnitCost} currency={b.currency} muted /> : <span className="text-faint">—</span>}</td>}
                    <td className="px-4 py-2.5 text-right"><Money value={Number(i.unitPrice) * i.quantity} currency={b.currency} /></td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="border-t border-line-strong"><td colSpan={showCost ? 4 : 3} className="px-4 py-2.5 text-right font-medium text-ink">Selling price</td><td className="px-4 py-2.5 text-right font-semibold"><Money value={b.sellingPrice ?? total} currency={b.currency} /></td></tr></tfoot>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={`${NOUN[b.serviceType]}s (${b.travellers.length})`} actions={<Button size="sm" variant="ghost" onClick={() => onTab('travellers')}>Manage</Button>} />
          <ul className="divide-y divide-line">
            {b.travellers.map((t: any) => (
              <li key={t.id} className="flex items-center justify-between gap-2 px-5 py-2.5 text-sm">
                <span className="text-ink">{t.title ? `${t.title} ` : ''}{t.firstName} {t.lastName} {t.isLead && <Badge className="ml-1">Lead</Badge>}</span>
                <span className="text-xs text-muted">{[t.type !== 'ADULT' && t.type?.toLowerCase(), t.passportNumber && `Passport ${t.passportNumber}`, t.ticketNumber && `Ticket ${t.ticketNumber}`].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
            {!b.travellers.length && <li className="px-5 py-4 text-sm text-muted">No travellers recorded.</li>}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Recent activity" actions={<Button size="sm" variant="ghost" onClick={() => onTab('timeline')}>Full timeline</Button>} />
          <CardBody>
            {b.notes && <div className="mb-3 whitespace-pre-wrap rounded-lg bg-warn-bg/60 px-3 py-2 text-sm text-body"><span className="text-xs font-medium text-warn">Notes · </span>{b.notes}</div>}
            <EventList events={b.events.slice(0, 5)} users={b.users} />
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

// ───────────────────────── Travellers ─────────────────────────

export function TravellersTab({ b }: { b: any }) {
  const can = useCan();
  const manage = can('bookings.manage') && b.lifecycleStatus !== 'CANCELLED';
  const init = () => b.travellers.map(travellerFromApi) as TravellerDraft[];
  const [list, setList] = useState<TravellerDraft[]>(init);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { setList(init()); setDirty(false); }, [b.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const invalid = list.some((t) => !t.firstName.trim() || !t.lastName.trim()) || !list.length;
  const save = useAction(() => put(`/bookings/${b.id}/travellers`, { travellers: travellersPayload(list) }), { success: 'Traveller list saved', invalidate: INV, onSuccess: () => setDirty(false) });
  const noun = NOUN[b.serviceType];
  return (
    <Card>
      <CardHeader title={`${noun}s`} description={b.serviceType === 'TOUR' ? 'The participant count follows this list and counts against package capacity.' : b.serviceType === 'FLIGHT' ? 'Names must match passports exactly. Ticket numbers can also be entered here.' : undefined} />
      <CardBody>
        {manage ? (
          <>
            <TravellersEditor list={list} onChange={(v) => { setList(v); setDirty(true); }} noun={noun} showTicket={b.serviceType === 'FLIGHT'} />
            <div className="mt-4 flex justify-end gap-2">
              <Button disabled={!dirty} onClick={() => { setList(init()); setDirty(false); }}>Discard</Button>
              <Button variant="primary" loading={save.isPending} disabled={!dirty || invalid} onClick={() => save.mutate(undefined)}>Save {noun.toLowerCase()}s</Button>
            </div>
          </>
        ) : (
          <DetailList cols={1} items={b.travellers.map((t: any) => ({ label: t.isLead ? 'Lead' : t.type?.toLowerCase(), value: `${t.firstName} ${t.lastName}${t.passportNumber ? ` · ${t.passportNumber}` : ''}` }))} />
        )}
      </CardBody>
    </Card>
  );
}

// ───────────────────────── Closure ─────────────────────────

export function ClosureTab({ b }: { b: any }) {
  const can = useCan();
  const { nameOf } = useMembers();
  const c = b.closure;
  const [dialog, setDialog] = useState<null | 'close' | 'override' | 'reopen'>(null);
  const close = useAction((overrideReason?: string) => post(`/bookings/${b.id}/close`, overrideReason ? { overrideReason } : {}), {
    success: 'Booking financially closed', invalidate: INV, onSuccess: () => setDialog(null),
    onError: (e: ApiError) => { if (e.code === 'CLOSURE_REQUIREMENTS' && can('bookings.close_override')) { setDialog('override'); return true; } },
  });
  const reopen = useAction((reason: string) => post(`/bookings/${b.id}/reopen`, { reason }), { success: 'Booking reopened', invalidate: INV, onSuccess: () => setDialog(null) });
  if (!c) return null;
  const unmet = c.checks.filter((x: any) => !x.ok);
  const ov = c.override as null | { reason: string; by: string; at: string; failed: string[] };

  return (
    <div className="space-y-4">
      {c.closed ? (
        <Alert tone="ok" title={`Financially closed ${fmtDateTime(c.closedAt)}`} action={can('bookings.close_override') && <Button size="sm" icon={<Unlock className="size-4" />} onClick={() => setDialog('reopen')}>Reopen</Button>}>
          No further financial changes can be made unless it is reopened by an authorised manager.
        </Alert>
      ) : c.ready ? (
        <Alert tone="ok" title="Ready to close" action={can('bookings.close') && <Button size="sm" variant="primary" icon={<Lock className="size-4" />} onClick={() => setDialog('close')}>Close booking</Button>}>All closure requirements are met.</Alert>
      ) : (
        <Alert tone="warn" title={`${unmet.length} requirement${unmet.length === 1 ? '' : 's'} not met`}
          action={can('bookings.close') && can('bookings.close_override') ? <Button size="sm" icon={<ShieldAlert className="size-4" />} onClick={() => setDialog('override')}>Close with override</Button> : undefined}>
          A booking can be closed when the service is complete, the customer has paid, costs are confirmed and suppliers are paid.
          {can('bookings.close') && !can('bookings.close_override') && ' Only an authorised manager can close it with requirements unmet.'}
        </Alert>
      )}
      <Card>
        <CardHeader title="Closure checklist" />
        <ul className="divide-y divide-line">
          {c.checks.map((x: any) => (
            <li key={x.key} className="flex items-start gap-3 px-5 py-3">
              {x.ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" aria-label="Met" /> : <XCircle className="mt-0.5 size-5 shrink-0 text-bad" aria-label="Not met" />}
              <div><div className="text-sm font-medium text-ink">{x.label}</div>{!x.ok && <div className="text-xs text-muted">{x.detail}</div>}</div>
            </li>
          ))}
        </ul>
      </Card>
      {ov && (
        <Card>
          <CardHeader title="Closure override record" description="Recorded in the audit trail" />
          <CardBody>
            <DetailList items={[
              { label: 'Overridden by', value: nameOf(ov.by) },
              { label: 'When', value: fmtDateTime(ov.at) },
              { label: 'Reason', value: ov.reason },
              { label: 'Unmet requirements', value: ov.failed?.map((k) => c.checks.find((x: any) => x.key === k)?.label ?? k).join(', ') },
            ]} />
          </CardBody>
        </Card>
      )}
      <ConfirmDialog open={dialog === 'close'} onClose={() => setDialog(null)} title="Close this booking?" confirmLabel="Close booking" loading={close.isPending}
        description="Closing locks the booking's finances. It can only be reopened by an authorised manager." onConfirm={() => close.mutate(undefined)} />
      <OverrideDialog open={dialog === 'override'} unmet={unmet} loading={close.isPending} onClose={() => setDialog(null)} onConfirm={(r) => close.mutate(r)} />
      <ConfirmDialog open={dialog === 'reopen'} onClose={() => setDialog(null)} title="Reopen financial closure" reason reasonLabel="Why is it being reopened?" confirmLabel="Reopen" loading={reopen.isPending} onConfirm={(r) => reopen.mutate(r)} />
    </div>
  );
}

function OverrideDialog({ open, onClose, onConfirm, unmet, loading }: { open: boolean; onClose: () => void; onConfirm: (r: string) => void; unmet: any[]; loading?: boolean }) {
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) setReason(''); }, [open]);
  return (
    <Modal open={open} onClose={onClose} title="Close with override" description="You are closing this booking although some requirements are not met. Your name and reason are recorded."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" loading={loading} disabled={reason.trim().length < 5} onClick={() => onConfirm(reason.trim())}>Override and close</Button></>}>
      <div className="space-y-3">
        <ul className="space-y-1.5 rounded-lg bg-bad-bg px-3 py-2 text-sm">
          {unmet.map((x) => <li key={x.key} className="flex gap-2"><XCircle className="mt-0.5 size-4 shrink-0 text-bad" /><span><span className="font-medium text-ink">{x.label}</span> <span className="text-muted">— {x.detail}</span></span></li>)}
        </ul>
        <Field label="Reason for override" required hint="At least 5 characters"><Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer balance written off as agreed with MD" /></Field>
      </div>
    </Modal>
  );
}

// ───────────────────────── Documents ─────────────────────────

export function DocumentsTab({ b }: { b: any }) {
  const can = useCan();
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardHeader title="Documents" description="Private to your agency. Tickets, visas, vouchers, receipts and supporting documents." actions={can('documents.manage') && <Button size="sm" icon={<Upload className="size-4" />} onClick={() => setOpen(true)}>Upload</Button>} />
      <CardBody><DocumentList docs={b.documents} emptyText="No documents on this booking yet." /></CardBody>
      <UploadDocumentModal open={open} onClose={() => setOpen(false)} bookingId={b.id} customerId={b.customerId} defaultCategory={b.serviceType === 'FLIGHT' ? 'TICKET' : b.serviceType === 'VISA' ? 'VISA' : 'ITINERARY'} />
    </Card>
  );
}

// ───────────────────────── Tasks ─────────────────────────

const PRIORITY_TONE: Record<string, 'neutral' | 'info' | 'warn' | 'bad'> = { LOW: 'neutral', MEDIUM: 'info', HIGH: 'warn', URGENT: 'bad' };

export function TasksTab({ b }: { b: any }) {
  const can = useCan();
  const [f, setF] = useState({ title: '', dueAt: '', priority: 'MEDIUM', assignedToId: b.assignedToId as string | null });
  const [showDone, setShowDone] = useState(false);
  const add = useAction(() => post('/tasks', { title: f.title.trim(), dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : null, priority: f.priority, assignedToId: f.assignedToId, bookingId: b.id, customerId: b.customerId }),
    { success: 'Task added', invalidate: INV, onSuccess: () => setF({ ...f, title: '', dueAt: '' }) });
  const done = useAction((id: string) => patch(`/tasks/${id}`, { status: 'DONE' }), { success: 'Task completed', invalidate: INV });
  const reopen = useAction((id: string) => patch(`/tasks/${id}`, { status: 'TODO' }), { success: 'Task reopened', invalidate: INV });
  const open = b.tasks.filter((t: any) => !['DONE', 'CANCELLED'].includes(t.status));
  const closed = b.tasks.filter((t: any) => ['DONE', 'CANCELLED'].includes(t.status));
  const list = showDone ? [...open, ...closed] : open;
  return (
    <Card>
      <CardHeader title="Tasks" description={`${open.length} open`} actions={closed.length > 0 && <Checkbox label={`Show completed (${closed.length})`} checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />} />
      {can('tasks.manage') && b.lifecycleStatus !== 'CANCELLED' && (
        <form className="grid gap-2 border-b border-line px-5 py-3 sm:grid-cols-[1fr_11rem_8rem_12rem_auto]" onSubmit={(e) => { e.preventDefault(); if (f.title.trim()) add.mutate(undefined); }}>
          <Input aria-label="Task" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Add a task, e.g. Call customer to confirm names" />
          <Input aria-label="Due" type="datetime-local" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} />
          <Select aria-label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} options={['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((p) => ({ value: p, label: p.charAt(0) + p.slice(1).toLowerCase() }))} />
          <MemberSelect value={f.assignedToId} onChange={(v) => setF({ ...f, assignedToId: v })} placeholder="Assign to me" />
          <Button type="submit" variant="primary" icon={<Plus className="size-4" />} loading={add.isPending} disabled={!f.title.trim()}>Add</Button>
        </form>
      )}
      {!list.length ? <EmptyState title="No open tasks" description="Tasks created here are linked to this booking and appear in the assignee's task list." /> : (
        <ul className="divide-y divide-line">
          {list.map((t: any) => {
            const isDone = t.status === 'DONE';
            const overdue = t.dueAt && new Date(t.dueAt) < new Date() && !['DONE', 'CANCELLED'].includes(t.status);
            return (
              <li key={t.id} className="flex items-start gap-3 px-5 py-3">
                <button type="button" aria-label={isDone ? 'Reopen task' : 'Mark task done'} disabled={t.status === 'CANCELLED'} className="mt-0.5 text-muted hover:text-ok disabled:opacity-40"
                  onClick={() => (isDone ? reopen.mutate(t.id) : done.mutate(t.id))}>
                  {isDone ? <CheckCircle2 className="size-5 text-ok" /> : <Circle className="size-5" />}
                </button>
                <div className="min-w-0 flex-1">
                  <div className={cx('text-sm', isDone || t.status === 'CANCELLED' ? 'text-muted line-through' : 'text-ink')}>{t.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority.toLowerCase()}</Badge>
                    {t.status !== 'TODO' && <StatusBadge status={t.status} />}
                    <span>{userName(b.users, t.assignedToId) === 'System' ? 'Unassigned' : userName(b.users, t.assignedToId)}</span>
                    {t.dueAt && <span className={overdue ? 'font-medium text-bad' : ''}>· due {fmtDateTime(t.dueAt)}{overdue ? ' (overdue)' : ''}</span>}
                    {t.issueId && <span>· from an issue</span>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// ───────────────────────── Communications ─────────────────────────

export function CommunicationsTab({ b }: { b: any }) {
  const can = useCan();
  const { nameOf } = useMembers();
  const [compose, setCompose] = useState(false);
  const retry = useAction((id: string) => post(`/communications/${id}/retry`, {}), { success: 'Message queued again', invalidate: INV });
  return (
    <Card>
      <CardHeader title="Customer communications" description="Statuses are reported by the email/SMS provider. “Sent” means handed to the provider — not that the customer has read it."
        actions={can('communications.send') && <Button size="sm" variant="primary" icon={<MessageSquare className="size-4" />} onClick={() => setCompose(true)}>New message</Button>} />
      {!b.communications.length ? <EmptyState title="No messages yet" description="Automatic updates (confirmations, tickets, reminders) and messages you send appear here." /> : (
        <ul className="divide-y divide-line">
          {b.communications.map((c: any) => (
            <li key={c.id} className="px-5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone="neutral">{c.channel === 'EMAIL' ? 'Email' : c.channel === 'SMS' ? 'SMS' : 'WhatsApp'}</Badge>
                  <span className="font-medium text-ink">{c.subject || (c.event && c.event !== 'custom' ? c.event.replace('.', ' ') : 'Message')}</span>
                  <span className="text-xs text-muted">to {c.recipient}</span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={c.status} />
                  {c.status === 'FAILED' && can('communications.send') && <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} loading={retry.isPending && retry.variables === c.id} onClick={() => retry.mutate(c.id)}>Retry</Button>}
                </div>
              </div>
              <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-xs text-muted">{c.body}</p>
              <div className="mt-1 text-xs text-faint">
                Queued {fmtDateTime(c.queuedAt)}{c.sentAt ? ` · sent ${fmtDateTime(c.sentAt)}` : ''}{c.deliveredAt ? ` · delivered ${fmtDateTime(c.deliveredAt)}` : ''}{c.status === 'READ' && c.readAt ? ` · read ${fmtDateTime(c.readAt)}` : ''}
                {c.sentById ? ` · by ${b.users?.find((u: any) => u.id === c.sentById) ? userName(b.users, c.sentById) : nameOf(c.sentById)}` : ' · automatic'}
              </div>
              {c.error && <p className="mt-1 text-xs text-bad">Failed: {c.error}</p>}
            </li>
          ))}
        </ul>
      )}
      {compose && <ComposeModal b={b} onClose={() => setCompose(false)} />}
    </Card>
  );
}

function ComposeModal({ b, onClose }: { b: any; onClose: () => void }) {
  const hasEmail = !!b.customer?.email, hasPhone = !!b.customer?.phone;
  const [channels, setChannels] = useState<string[]>(hasEmail ? ['EMAIL'] : hasPhone ? ['SMS'] : []);
  const [subject, setSubject] = useState(`Update on your booking ${b.reference}`);
  const [body, setBody] = useState('');
  const send = useAction(() => post('/communications', { customerId: b.customerId, bookingId: b.id, channels, subject: channels.includes('EMAIL') ? subject : undefined, body }), {
    success: (r: any[]) => `Message queued (${r.length}) — delivery status will update here`, invalidate: INV, onSuccess: onClose,
  });
  const toggle = (c: string, on: boolean) => setChannels(on ? [...channels, c] : channels.filter((x) => x !== c));
  return (
    <Modal open onClose={onClose} title={`Message ${personName(b.customer)}`} size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={<Send className="size-4" />} loading={send.isPending} disabled={!channels.length || !body.trim()} onClick={() => send.mutate(undefined)}>Send</Button></>}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-4">
          <Checkbox label="Email" description={b.customer?.email ?? 'No email on file'} disabled={!hasEmail} checked={channels.includes('EMAIL')} onChange={(e) => toggle('EMAIL', e.target.checked)} />
          <Checkbox label="SMS" description={b.customer?.phone ?? 'No phone on file'} disabled={!hasPhone} checked={channels.includes('SMS')} onChange={(e) => toggle('SMS', e.target.checked)} />
        </div>
        {!hasEmail && !hasPhone && <Alert tone="warn">This customer has no email or phone number. Add contact details to their profile first.</Alert>}
        {channels.includes('EMAIL') && <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>}
        <Field label="Message" required hint={channels.includes('SMS') ? `${body.length} characters — long SMS messages are split into several parts` : undefined}>
          <Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write your message…" />
        </Field>
      </div>
    </Modal>
  );
}

// ───────────────────────── Timeline ─────────────────────────

const EVENT_TONE: Record<string, string> = { STATUS: 'bg-brand-500', PAYMENT: 'bg-ok', COST: 'bg-warn', CLOSED: 'bg-ink', REOPENED: 'bg-risk', NOTE: 'bg-info', DOCUMENT: 'bg-faint' };

export function EventList({ events, users }: { events: any[]; users: any[] }) {
  if (!events.length) return <p className="text-sm text-muted">No activity yet.</p>;
  return (
    <ol className="space-y-3 border-l border-line pl-4">
      {events.map((e) => (
        <li key={e.id} className="relative">
          <span className={cx('absolute -left-[21px] top-1.5 flex size-2.5 rounded-full ring-4 ring-surface', EVENT_TONE[e.type] ?? 'bg-line-strong')} />
          <div className={cx('text-sm', e.type === 'NOTE' ? 'whitespace-pre-wrap rounded-lg bg-subtle px-3 py-2 text-body' : 'text-ink')}>{e.message}</div>
          <div className="mt-0.5 flex items-center gap-1 text-xs text-muted"><Clock className="size-3" />{fmtDateTime(e.createdAt)} · {e.actorId ? userName(users, e.actorId) : 'System'}</div>
        </li>
      ))}
    </ol>
  );
}

export function TimelineTab({ b }: { b: any }) {
  const [type, setType] = useState('');
  const types = [...new Set(b.events.map((e: any) => e.type))] as string[];
  const events = type ? b.events.filter((e: any) => e.type === type) : b.events;
  return (
    <Card>
      <CardHeader title="Timeline" description="Every change to this booking, who made it and when"
        actions={types.length > 1 && <Select aria-label="Filter events" className="w-40" value={type} onChange={(e) => setType(e.target.value)} placeholder="All events" options={types.map((t) => ({ value: t, label: t.charAt(0) + t.slice(1).toLowerCase() }))} />} />
      <CardBody><EventList events={events} users={b.users} /></CardBody>
    </Card>
  );
}
