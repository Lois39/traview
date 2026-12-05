import {
  Activity, ArrowRight, Ban, Check, ChevronDown, FilePlus2, FileText, Gavel, MoreHorizontal, Pencil, PlayCircle, RefreshCw, Send, StickyNote,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { IssueDrawer } from '@/components/IssueDrawer';
import { MemberSelect } from '@/components/pickers';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, ConfirmDialog, cx, EmptyState, ErrorState, Field, HEALTH, HealthBadge, Input, Loading, Menu, MenuItem, Modal,
  PageHeader, Select, SeverityBadge, StatusBadge, Tabs, Textarea,
} from '@/components/ui';
import { ApiError, patch, post } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, personName, relative, toDateInput, toDateTimeInput } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { FinanceTab, FinancialSummaryCard } from './detail-finance';
import { ServiceTab } from './detail-service';
import { ClosureTab, CommunicationsTab, DocumentsTab, OverviewTab, TasksTab, TimelineTab, TravellersTab } from './detail-tabs';
import {
  COMMS_LABEL, CurrencyRate, DecisionBadge, DOCS_LABEL, emptyItem, itemFromApi, ItemsEditor, itemsPayload, LIFECYCLE_LABEL, PAYMENT_LABEL, ServiceBadge, SUPPLIER_LABEL,
  useReportingCurrency, type ItemDraft, type StageDef,
} from './shared';

const INV = ['/bookings', '/issues', '/dashboard', '/tasks', '/communications', '/documents', '/trips', '/tour-packages'];
const OPEN_ISSUE = ['OPEN', 'IN_PROGRESS', 'SNOOZED'];
const SEV_ORDER: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

export default function BookingDetailPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const can = useCan();
  const { data: b, isLoading, error, refetch } = useApi<any>(`/bookings/${id}`);
  const tab = params.get('tab') ?? 'overview';
  const setTab = (t: string) => { const n = new URLSearchParams(params); t === 'overview' ? n.delete('tab') : n.set('tab', t); setParams(n, { replace: true }); };
  const [issueId, setIssueId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'edit' | 'note' | 'update' | 'cancel' | 'decision'>(null);

  const reassign = useAction((assignedToId: string | null) => patch(`/bookings/${id}`, { assignedToId }), { success: 'Booking reassigned', invalidate: INV });
  const activate = useAction(() => post(`/bookings/${id}/activate`, {}), { success: 'Booking activated — it is now being monitored', invalidate: INV });
  const cancel = useAction((reason: string) => post(`/bookings/${id}/cancel`, { reason }), { success: 'Booking cancelled', invalidate: INV, onSuccess: () => setDialog(null) });
  const evaluate = useAction(() => post(`/bookings/${id}/evaluate`, {}), { invalidate: INV, onSuccess: (r: any) => toast.success(`Re-checked: ${HEALTH[r?.health]?.label ?? 'done'}${r?.issues ? ` · ${r.issues.length} issue${r.issues.length === 1 ? '' : 's'} detected` : ''}`) });
  const confirmation = useAction(async () => {
    const w = window.open('', '_blank');
    try {
      const r = await post<{ document: any; url: string }>(`/documents/generate/confirmation/${id}`, {});
      if (w) w.location.href = r.url; else window.open(r.url, '_blank');
      return r;
    } catch (e) { w?.close(); throw e; }
  }, { success: 'Confirmation generated and saved to documents', invalidate: ['/bookings', '/documents'] });

  if (isLoading) return <Loading label="Loading booking…" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!b) return <EmptyState title="Booking not found" />;

  const manage = can('bookings.manage');
  const cancelled = b.lifecycleStatus === 'CANCELLED';
  const closed = !!b.financialClosedAt;
  const openIssues = b.issues.filter((i: any) => OPEN_ISSUE.includes(i.status)).sort((a: any, c: any) => SEV_ORDER[a.severity] - SEV_ORDER[c.severity]);
  const resolved = b.issues.filter((i: any) => !OPEN_ISSUE.includes(i.status));
  const health = HEALTH[b.healthState];
  const top = openIssues.filter((i: any) => i.status !== 'SNOOZED')[0];

  const tabs = [
    { value: 'overview', label: 'Overview' },
    { value: 'service', label: b.serviceType === 'FLIGHT' ? 'Flight details' : b.serviceType === 'VISA' ? 'Visa & documents' : b.serviceType === 'TOUR' ? 'Tour details' : 'Service details' },
    { value: 'travellers', label: 'Travellers', count: b.travellers.length },
    { value: 'finance', label: 'Finance', hidden: !can('finance.view') },
    { value: 'closure', label: 'Closure' },
    { value: 'documents', label: 'Documents', count: b.documents.length },
    { value: 'tasks', label: 'Tasks', count: b.tasks.filter((t: any) => !['DONE', 'CANCELLED'].includes(t.status)).length },
    { value: 'communications', label: 'Communications' },
    { value: 'timeline', label: 'Timeline' },
  ];
  const active = tabs.find((t) => t.value === tab && !t.hidden) ? tab : 'overview';

  return (
    <div>
      <PageHeader
        back={{ to: '/bookings', label: 'Bookings' }}
        title={<span className="flex flex-wrap items-center gap-2">{b.reference}<ServiceBadge type={b.serviceType} />{b.lifecycleStatus !== 'ACTIVE' && <StatusBadge status={b.lifecycleStatus} label={LIFECYCLE_LABEL[b.lifecycleStatus]} />}{closed && <Badge tone="neutral">Financially closed</Badge>}</span>}
        description={
          <div className="space-y-1">
            <div className="text-base text-body">{b.title}</div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <Link to={`/customers/${b.customerId}`} className="font-medium text-brand-700 hover:underline">{personName(b.customer)}</Link>
              {b.customer?.phone && <span className="text-muted">{b.customer.phone}</span>}
              {b.trip && <Link to={`/trips/${b.trip.id}`} className="text-brand-700 hover:underline">Trip {b.trip.reference} · {b.trip.name}</Link>}
            </div>
          </div>
        }
        actions={<>
          {b.lifecycleStatus === 'DRAFT' && manage && <Button variant="primary" icon={<PlayCircle className="size-4" />} loading={activate.isPending} onClick={() => activate.mutate(undefined)}>Activate booking</Button>}
          <Menu trigger={<Button icon={<MoreHorizontal className="size-4" />}>Actions<ChevronDown className="size-3.5" /></Button>}>
            {manage && !closed && <MenuItem icon={<Pencil className="size-4" />} onClick={() => setDialog('edit')} disabled={cancelled}>Edit booking</MenuItem>}
            {manage && <MenuItem icon={<StickyNote className="size-4" />} onClick={() => setDialog('note')}>Add note</MenuItem>}
            {can('documents.view') && <MenuItem icon={<FileText className="size-4" />} onClick={() => confirmation.mutate(undefined)} disabled={confirmation.isPending}>Generate confirmation / itinerary PDF</MenuItem>}
            {can('communications.send') && <MenuItem icon={<Send className="size-4" />} onClick={() => setDialog('update')} disabled={cancelled}>Send update to customer</MenuItem>}
            {b.serviceType === 'VISA' && manage && !cancelled && <MenuItem icon={<Gavel className="size-4" />} onClick={() => setDialog('decision')}>Record visa decision</MenuItem>}
            <MenuItem icon={<RefreshCw className="size-4" />} onClick={() => evaluate.mutate(undefined)}>Re-check health now</MenuItem>
            {b.lifecycleStatus === 'DRAFT' && manage && <MenuItem icon={<PlayCircle className="size-4" />} onClick={() => activate.mutate(undefined)}>Activate draft</MenuItem>}
            {can('bookings.cancel') && !cancelled && !closed && <MenuItem danger icon={<Ban className="size-4" />} onClick={() => setDialog('cancel')}>Cancel booking</MenuItem>}
          </Menu>
        </>}
      />

      {b.lifecycleStatus === 'DRAFT' && <Alert tone="info" className="mb-4" title="Draft booking">Drafts are not monitored for deadlines or payments. Activate it when the customer confirms.</Alert>}
      {cancelled && <Alert tone="warn" className="mb-4" title={`Cancelled ${fmtDate(b.cancelledAt)}`}>{b.cancellationReason}</Alert>}

      {/* Health + status dimensions */}
      <Card className="mb-4">
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <HealthBadge state={b.healthState} />
              <span className="text-sm text-body">{top ? <>{top.title}{openIssues.length > 1 ? <span className="text-muted"> and {openIssues.length - 1} more issue{openIssues.length > 2 ? 's' : ''}</span> : null}</> : health?.description}</span>
            </div>
            <p className="mt-1 text-xs text-muted">Health is derived from open issues on this booking{b.healthEvaluatedAt ? ` · checked ${relative(b.healthEvaluatedAt)}` : ''}.</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted">Assigned to</span>
            {manage && !cancelled ? (
              <div className="w-56"><MemberSelect value={b.assignedToId} onChange={(v) => reassign.mutate(v)} /></div>
            ) : <span className="text-sm font-medium text-ink">{b.users.find((u: any) => u.id === b.assignedToId) ? `${b.users.find((u: any) => u.id === b.assignedToId).firstName} ${b.users.find((u: any) => u.id === b.assignedToId).lastName}` : 'Unassigned'}</span>}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-3 lg:grid-cols-6">
          <Dim label="Booking" status={b.lifecycleStatus} text={LIFECYCLE_LABEL[b.lifecycleStatus]} />
          <Dim label="Service stage" text={b.workflow?.stages.find((s: StageDef) => s.key === b.serviceStatus)?.label ?? b.serviceStatus} tone={cancelled ? 'neutral' : 'brand'} />
          <Dim label="Payment" status={b.paymentStatus} text={PAYMENT_LABEL[b.paymentStatus]} />
          <Dim label="Supplier" status={b.supplierStatus} text={SUPPLIER_LABEL[b.supplierStatus]} />
          <Dim label="Documents" status={b.documentationStatus} text={DOCS_LABEL[b.documentationStatus]} />
          <Dim label="Customer updates" status={b.communicationStatus} text={COMMS_LABEL[b.communicationStatus]} />
        </dl>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <WorkflowCard b={b} onDecision={() => setDialog('decision')} onGoService={() => setTab('service')} />
          <div>
            <Tabs tabs={tabs} value={active} onChange={setTab} className="mb-4" />
            {active === 'overview' && <OverviewTab b={b} onTab={setTab} />}
            {active === 'service' && <ServiceTab b={b} />}
            {active === 'travellers' && <TravellersTab b={b} />}
            {active === 'finance' && <FinanceTab b={b} />}
            {active === 'closure' && <ClosureTab b={b} />}
            {active === 'documents' && <DocumentsTab b={b} />}
            {active === 'tasks' && <TasksTab b={b} />}
            {active === 'communications' && <CommunicationsTab b={b} />}
            {active === 'timeline' && <TimelineTab b={b} />}
          </div>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Issues" description={openIssues.length ? `${openIssues.length} open — highest severity first` : 'Nothing needs attention'} />
            {!openIssues.length ? (
              <div className="flex items-center gap-2 px-5 py-4 text-sm text-ok"><Check className="size-4" /> No open issues on this booking.</div>
            ) : (
              <ul className="divide-y divide-line">
                {openIssues.map((i: any) => <IssueRow key={i.id} i={i} users={b.users} onOpen={() => setIssueId(i.id)} />)}
              </ul>
            )}
            {resolved.length > 0 && (
              <details className="border-t border-line">
                <summary className="cursor-pointer px-5 py-2.5 text-xs font-medium text-muted hover:text-ink">Resolved history ({resolved.length})</summary>
                <ul className="divide-y divide-line">
                  {resolved.map((i: any) => (
                    <li key={i.id}>
                      <button type="button" className="block w-full px-5 py-2.5 text-left hover:bg-subtle" onClick={() => setIssueId(i.id)}>
                        <div className="text-sm text-muted line-through decoration-faint">{i.title}</div>
                        <div className="text-xs text-faint">{i.status === 'AUTO_RESOLVED' ? 'Resolved automatically' : 'Resolved'} {relative(i.resolvedAt ?? i.updatedAt)}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Card>
          {b.finance && active !== 'finance' && (
            <div>
              <FinancialSummaryCard f={b.finance} compact />
              <Button size="sm" variant="ghost" className="mt-1" icon={<ArrowRight className="size-4" />} onClick={() => setTab('finance')}>Open finance</Button>
            </div>
          )}
          <KeyDates b={b} />
        </div>
      </div>

      <IssueDrawer issueId={issueId} onClose={() => setIssueId(null)} />
      {dialog === 'edit' && <EditBookingModal b={b} onClose={() => setDialog(null)} />}
      {dialog === 'note' && <NoteModal bookingId={b.id} onClose={() => setDialog(null)} />}
      {dialog === 'update' && <SendUpdateModal b={b} onClose={() => setDialog(null)} />}
      {dialog === 'decision' && <VisaDecisionModal b={b} onClose={() => setDialog(null)} />}
      <ConfirmDialog open={dialog === 'cancel'} onClose={() => setDialog(null)} title={`Cancel ${b.reference}?`} tone="danger" confirmLabel="Cancel booking" reason reasonLabel="Reason for cancellation" loading={cancel.isPending}
        description="Open tasks are cancelled and the booking stops being monitored. Invoices, payments and supplier costs are not changed — handle refunds and credit notes in Finance." onConfirm={(r) => cancel.mutate(r)} />
    </div>
  );
}

function Dim({ label, status, text, tone }: { label: string; status?: string; text?: string; tone?: 'brand' | 'neutral' }) {
  return (
    <div className="bg-surface px-4 py-2.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1">{status ? <StatusBadge status={status} label={text} /> : <Badge tone={tone ?? 'brand'}>{text}</Badge>}</dd>
    </div>
  );
}

function IssueRow({ i, users, onOpen }: { i: any; users: any[]; onOpen: () => void }) {
  const u = users.find((x) => x.id === i.assignedToId);
  const overdue = i.dueAt && new Date(i.dueAt) < new Date();
  return (
    <li>
      <button type="button" onClick={onOpen} className="block w-full px-5 py-3 text-left hover:bg-subtle">
        <div className="flex flex-wrap items-center gap-1.5">
          <SeverityBadge severity={i.severity} />
          {i.blocking && <Badge tone="bad">Blocking</Badge>}
          {i.status === 'IN_PROGRESS' && <StatusBadge status="IN_PROGRESS" />}
          {i.status === 'SNOOZED' && <Badge>Snoozed</Badge>}
        </div>
        <div className="mt-1 text-sm font-medium text-ink">{i.title}</div>
        <div className="mt-0.5 text-xs text-muted">{i.reason}</div>
        <div className="mt-1.5 flex items-start gap-1.5 text-xs text-brand-700"><ArrowRight className="mt-0.5 size-3 shrink-0" />{i.recommendedAction}</div>
        <div className="mt-1 text-xs text-faint">{u ? `${u.firstName} ${u.lastName}` : 'Unassigned'}{i.dueAt && <span className={overdue ? 'text-bad' : ''}> · due {relative(i.dueAt)}</span>}</div>
      </button>
    </li>
  );
}

function KeyDates({ b }: { b: any }) {
  const rows: { label: string; at: string | null | undefined }[] = [
    { label: 'Departure / start', at: b.segments?.[0]?.departureAt ?? b.tour?.departureDate ?? b.startDate },
    { label: 'Ticketing deadline', at: b.flight?.ticketingDeadline },
    { label: 'Submission deadline', at: b.visa?.submissionDeadline },
    { label: 'Appointment', at: b.visa?.appointmentAt },
    { label: 'Key deadline', at: b.deadline && b.deadline !== b.flight?.ticketingDeadline && b.deadline !== b.visa?.submissionDeadline ? b.deadline : null },
    { label: 'Return / end', at: b.tour?.returnDate ?? b.endDate },
  ].filter((r) => r.at);
  if (!rows.length) return null;
  return (
    <Card>
      <CardHeader title="Key dates" />
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const past = new Date(r.at!) < new Date();
          return (
            <li key={r.label} className="flex items-center justify-between gap-2 px-5 py-2.5 text-sm">
              <span className="text-muted">{r.label}</span>
              <span className="text-right"><span className="text-ink">{fmtDateTime(r.at)}</span><span className={cx('block text-xs', past ? 'text-faint' : 'text-muted')}>{relative(r.at)}</span></span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

// ───────────────────────── Workflow ─────────────────────────

function WorkflowCard({ b, onDecision, onGoService }: { b: any; onDecision: () => void; onGoService: () => void }) {
  const can = useCan();
  const stages: StageDef[] = (b.workflow?.stages ?? []).filter((s: StageDef) => s.terminal !== 'cancelled');
  const cancelled = b.lifecycleStatus === 'CANCELLED';
  const idx = stages.findIndex((s) => s.key === b.serviceStatus);
  const next = idx >= 0 ? stages[idx + 1] : undefined;
  const editable = can('bookings.manage') && !cancelled && !b.financialClosedAt;
  const isVisa = b.serviceType === 'VISA';
  const decisionPending = isVisa && (b.visa?.decision ?? 'PENDING') === 'PENDING';

  const [target, setTarget] = useState<StageDef | null>(null);
  const [note, setNote] = useState('');
  const [force, setForce] = useState<{ stage: string; note: string; message: string } | null>(null);
  const [stageError, setStageError] = useState<string | null>(null);
  const move = useAction((v: { stage: string; note?: string; force?: boolean }) => post(`/bookings/${b.id}/stage`, v), {
    success: (r: any) => `Moved to ${r?.workflow?.stages?.find((s: StageDef) => s.key === r.serviceStatus)?.label ?? 'the new stage'}`,
    invalidate: INV,
    onSuccess: () => { setTarget(null); setForce(null); setNote(''); setStageError(null); },
    onError: (e: ApiError) => {
      if (e.code === 'DOCUMENTS_OUTSTANDING') { setForce({ stage: target?.key ?? '', note, message: e.message }); setTarget(null); return true; }
      setStageError(e.message); setTarget(null);
      return false;
    },
  });
  const openStage = (s: StageDef) => {
    if (isVisa && s.key === 'DECIDED' && decisionPending) { onDecision(); return; }
    setNote(''); setStageError(null); setTarget(s);
  };
  const needsService = stageError && /PNR|ticket|passenger|decision/i.test(stageError);

  return (
    <Card>
      <CardHeader title="Workflow" description={cancelled ? 'This booking was cancelled.' : stages[idx]?.description}
        actions={editable && <>
          {isVisa && decisionPending && idx >= stages.findIndex((s) => s.key === 'SUBMITTED') && <Button size="sm" icon={<Gavel className="size-4" />} onClick={onDecision}>Record decision</Button>}
          {next && <Button size="sm" variant="primary" icon={<ArrowRight className="size-4" />} onClick={() => openStage(next)}>{isVisa && next.key === 'DECIDED' && decisionPending ? 'Record decision' : `Move to “${next.label}”`}</Button>}
        </>} />
      <CardBody>
        <ol className="flex gap-1 overflow-x-auto pb-1 scroll-thin" aria-label="Workflow stages">
          {stages.map((s, i) => {
            const done = !cancelled && i < idx, current = !cancelled && i === idx;
            return (
              <li key={s.key} className="min-w-28 flex-1">
                <button type="button" disabled={!editable || current} onClick={() => openStage(s)} title={s.description} aria-current={current ? 'step' : undefined}
                  className={cx('group flex w-full flex-col items-start gap-1.5 rounded-lg px-2 py-2 text-left transition-colors', editable && !current && 'hover:bg-subtle', current && 'bg-brand-50 ring-1 ring-brand-200')}>
                  <span className="flex w-full items-center gap-1.5">
                    <span className={cx('flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                      done ? 'bg-brand-600 text-white' : current ? 'bg-brand-600 text-white ring-4 ring-brand-100' : 'bg-subtle text-muted')}>
                      {done ? <Check className="size-3.5" /> : i + 1}
                    </span>
                    <span className={cx('h-0.5 flex-1 rounded', i < stages.length - 1 ? (done ? 'bg-brand-500' : 'bg-line') : 'bg-transparent')} />
                  </span>
                  <span className={cx('text-xs leading-tight', current ? 'font-semibold text-brand-700' : done ? 'text-body' : 'text-muted')}>{s.label}</span>
                </button>
              </li>
            );
          })}
        </ol>
        {isVisa && b.visa && b.visa.decision !== 'PENDING' && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm"><DecisionBadge decision={b.visa.decision} /><span className="text-muted">recorded {fmtDate(b.visa.decisionAt)}{b.visa.decisionNotes ? ` — ${b.visa.decisionNotes}` : ''}</span></div>
        )}
        {stageError && (
          <Alert tone="bad" className="mt-3" title="The stage was not changed" action={needsService && <Button size="sm" onClick={onGoService}>Open service details</Button>}>{stageError}</Alert>
        )}
        {editable && <p className="mt-2 text-xs text-muted">Select any stage to move the booking there. Each step's rules (PNR, ticket numbers, documents) are checked before it changes.</p>}
      </CardBody>

      <Modal open={!!target} onClose={() => setTarget(null)} title={`Move to “${target?.label}”`} description={target?.description} size="sm"
        footer={<><Button onClick={() => setTarget(null)}>Cancel</Button><Button variant="primary" loading={move.isPending} onClick={() => move.mutate({ stage: target!.key, note: note.trim() || undefined })}>Move stage</Button></>}>
        <div className="space-y-3">
          {target?.notify && <Alert tone="info">Moving forward to this stage sends the customer an automatic update (if enabled in your settings).</Alert>}
          {target && idx >= 0 && stages.findIndex((s) => s.key === target.key) < idx && <Alert tone="warn">This moves the booking back to an earlier stage.</Alert>}
          <Field label="Note" hint="Optional — recorded on the timeline"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      </Modal>
      <Modal open={!!force} onClose={() => setForce(null)} title="Required documents are outstanding" size="sm"
        footer={<><Button onClick={() => setForce(null)}>Go back</Button><Button variant="danger" loading={move.isPending} onClick={() => move.mutate({ stage: force!.stage, note: force!.note || undefined, force: true })}>Submit anyway</Button></>}>
        <div className="space-y-3 text-sm">
          <p className="text-body">{force?.message}</p>
          <p className="text-muted">Only continue if the application has genuinely been submitted. This will be recorded on the timeline as “submitted with documents outstanding”.</p>
        </div>
      </Modal>
    </Card>
  );
}

function VisaDecisionModal({ b, onClose }: { b: any; onClose: () => void }) {
  const [decision, setDecision] = useState('');
  const [decisionAt, setAt] = useState(toDateInput(new Date()));
  const [notes, setNotes] = useState('');
  const save = useAction(() => post(`/bookings/${b.id}/visa/decision`, { decision, decisionAt: decisionAt || null, notes: notes.trim() || null }), { success: 'Decision recorded', invalidate: INV, onSuccess: onClose });
  return (
    <Modal open onClose={onClose} title="Record visa decision" description="Record exactly what the issuing authority communicated. Traview never predicts or implies an outcome." size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!decision} onClick={() => save.mutate(undefined)}>Record decision</Button></>}>
      <div className="space-y-3">
        <Field label="Outcome" required>
          <Select value={decision} onChange={(e) => setDecision(e.target.value)} placeholder="Select the outcome"
            options={[{ value: 'APPROVED', label: 'Approved — visa issued by the authority' }, { value: 'REFUSED', label: 'Refused by the authority' }, { value: 'WITHDRAWN', label: 'Withdrawn by the applicant' }]} />
        </Field>
        <Field label="Date of decision"><Input type="date" value={decisionAt} max={toDateInput(new Date())} onChange={(e) => setAt(e.target.value)} /></Field>
        <Field label="Notes" hint="e.g. visa validity, refusal grounds as stated in the letter"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <p className="text-xs text-muted">The customer is notified automatically if the “Visa decision” message is enabled.</p>
      </div>
    </Modal>
  );
}

// ───────────────────────── Edit / note / send update ─────────────────────────

function EditBookingModal({ b, onClose }: { b: any; onClose: () => void }) {
  const reporting = useReportingCurrency();
  const [title, setTitle] = useState(b.title ?? '');
  const [deadline, setDeadline] = useState(toDateTimeInput(b.deadline));
  const [startDate, setStart] = useState(toDateInput(b.startDate));
  const [endDate, setEnd] = useState(toDateInput(b.endDate));
  const [notes, setNotes] = useState(b.notes ?? '');
  const [cur, setCur] = useState({ currency: b.currency, fxRate: String(Number(b.fxRate)) });
  const [items, setItems] = useState<ItemDraft[]>(b.items.length ? b.items.map(itemFromApi) : [emptyItem()]);
  const [noSupplierCost, setNoSupplierCost] = useState(!!b.noSupplierCost);
  const [err, setErr] = useState<string | null>(null);
  const invoiced = (b.financeRecords?.invoices ?? []).some((i: any) => i.status !== 'VOID');
  const showDates = b.serviceType === 'OTHER';
  const save = useAction(() => patch(`/bookings/${b.id}`, {
    title: title.trim() || undefined, notes: notes.trim() || null, deadline: deadline ? new Date(deadline).toISOString() : null,
    ...(showDates ? { startDate: startDate || null, endDate: endDate || null } : {}),
    currency: cur.currency, fxRate: cur.currency === reporting ? 1 : Number(cur.fxRate), items: itemsPayload(items), noSupplierCost,
  }), { success: 'Booking updated', invalidate: INV, onSuccess: onClose, onError: (e) => { setErr(e.fieldErrors.length ? `${e.message}: ${e.fieldErrors.map((f) => `${f.path} — ${f.message}`).join('; ')}` : e.message); return true; } });
  const valid = (cur.currency === reporting || Number(cur.fxRate) > 0) && items.every((i) => !i.description.trim() || i.unitPrice !== '');
  return (
    <Modal open onClose={onClose} title={`Edit ${b.reference}`} size="xl"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!valid} onClick={() => { setErr(null); save.mutate(undefined); }}>Save changes</Button></>}>
      <div className="space-y-4">
        {err && <Alert tone="bad">{err}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Key deadline"><Input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></Field>
          {showDates && <Field label="Service start"><Input type="date" value={startDate} onChange={(e) => setStart(e.target.value)} /></Field>}
          {showDates && <Field label="Service end"><Input type="date" value={endDate} onChange={(e) => setEnd(e.target.value)} /></Field>}
        </div>
        <CurrencyRate currency={cur.currency} fxRate={cur.fxRate} onChange={setCur} disabled={invoiced} />
        {invoiced && <p className="text-xs text-muted">The currency can't change after invoicing.</p>}
        <div>
          <div className="mb-2 text-xs font-medium text-body">Selling items</div>
          <ItemsEditor items={items} onChange={setItems} currency={cur.currency} />
          {invoiced && <p className="mt-2 text-xs text-warn">Changing the selling price does not change invoices already issued — create an additional invoice or a credit note in Finance.</p>}
        </div>
        <Checkbox checked={noSupplierCost} onChange={(e) => setNoSupplierCost(e.target.checked)} label="This service has no supplier cost" description="Lets profit be calculated without a supplier cost." />
        <Field label="Internal notes"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function NoteModal({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const [note, setNote] = useState('');
  const save = useAction(() => post(`/bookings/${bookingId}/notes`, { note: note.trim() }), { success: 'Note added to the timeline', invalidate: ['/bookings'], onSuccess: onClose });
  return (
    <Modal open onClose={onClose} title="Add note" description="Visible to your team on the booking timeline." size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={<FilePlus2 className="size-4" />} loading={save.isPending} disabled={!note.trim()} onClick={() => save.mutate(undefined)}>Add note</Button></>}>
      <Textarea autoFocus rows={5} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Customer asked to change return date to 14 Jan — awaiting airline fare" />
    </Modal>
  );
}

const UPDATE_EVENTS: Record<string, { event: string; label: string }[]> = {
  FLIGHT: [{ event: 'booking.confirmed', label: 'Booking confirmed' }, { event: 'ticket.issued', label: 'Ticket issued (ticket attached)' }, { event: 'departure.approaching', label: 'Departure reminder' }],
  VISA: [{ event: 'documents.requested', label: 'Document checklist' }, { event: 'documents.missing', label: 'Outstanding documents reminder' }, { event: 'appointment.reminder', label: 'Appointment reminder' }, { event: 'visa.submitted', label: 'Application submitted' }, { event: 'visa.decision', label: 'Decision recorded' }],
  TOUR: [{ event: 'booking.confirmed', label: 'Participation confirmed' }, { event: 'departure.approaching', label: 'Departure reminder' }],
  OTHER: [{ event: 'booking.confirmed', label: 'Booking confirmed' }],
};

function SendUpdateModal({ b, onClose }: { b: any; onClose: () => void }) {
  const options = UPDATE_EVENTS[b.serviceType] ?? UPDATE_EVENTS.OTHER;
  const [event, setEvent] = useState(options[0].event);
  const [channels, setChannels] = useState<string[]>([b.customer?.email && 'EMAIL', b.customer?.phone && 'SMS'].filter(Boolean) as string[]);
  const send = useAction(() => post<any[]>(`/communications/trigger/${event}`, { bookingId: b.id, customerId: b.customerId, channels }), {
    invalidate: ['/bookings', '/communications'],
    onSuccess: (r) => { r?.length ? toast.success(`Update queued via ${r.map((c: any) => c.channel === 'EMAIL' ? 'email' : 'SMS').join(' & ')} — see Communications for delivery status`) : toast.warning('Nothing was sent — this message may be switched off in settings or the customer has no contact details'); onClose(); },
  });
  const toggle = (c: string, on: boolean) => setChannels(on ? [...channels, c] : channels.filter((x) => x !== c));
  return (
    <Modal open onClose={onClose} title="Send update to customer" description="Uses your agency's message templates, filled in with this booking's details." size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={<Send className="size-4" />} loading={send.isPending} disabled={!channels.length} onClick={() => send.mutate(undefined)}>Send</Button></>}>
      <div className="space-y-4">
        <Field label="Message"><Select value={event} onChange={(e) => setEvent(e.target.value)} options={options.map((o) => ({ value: o.event, label: o.label }))} /></Field>
        <div className="space-y-2">
          <Checkbox label="Email" description={b.customer?.email ?? 'No email on file'} disabled={!b.customer?.email} checked={channels.includes('EMAIL')} onChange={(e) => toggle('EMAIL', e.target.checked)} />
          <Checkbox label="SMS" description={b.customer?.phone ?? 'No phone on file'} disabled={!b.customer?.phone} checked={channels.includes('SMS')} onChange={(e) => toggle('SMS', e.target.checked)} />
        </div>
        <p className="flex items-start gap-1.5 text-xs text-muted"><Activity className="mt-0.5 size-3.5 shrink-0" />Messages are queued and sent by your email/SMS provider. Delivery status is shown honestly under Communications.</p>
      </div>
    </Modal>
  );
}

