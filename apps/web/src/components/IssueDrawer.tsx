import { ArrowRight, CheckCircle2, Clock, ListPlus, PauseCircle, PlayCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { patch, post } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, money, relative } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { MemberSelect } from './pickers';
import { Alert, Badge, Button, DetailList, Drawer, Field, Input, Loading, SectionTitle, SeverityBadge, StatusBadge, Textarea } from './ui';

/** Where the "recommended action" button should take the user. */
export function issueActionLink(i: { actionType?: string | null; bookingId?: string | null; quotationId?: string | null; enquiryId?: string | null; invoiceId?: string | null; customerId?: string | null }) {
  const b = i.bookingId ? `/bookings/${i.bookingId}` : null;
  switch (i.actionType) {
    case 'CONVERT_QUOTATION': case 'FOLLOW_UP_QUOTATION': return i.quotationId ? `/quotations/${i.quotationId}` : null;
    case 'OPEN_ENQUIRY': return i.enquiryId ? `/enquiries/${i.enquiryId}` : null;
    case 'ALLOCATE_PAYMENT': return i.customerId ? `/customers/${i.customerId}?tab=payments` : '/finance/payments';
    case 'OPEN_INVOICE': case 'PAYMENT_REMINDER': return b ? `${b}?tab=finance` : i.invoiceId ? `/finance/invoices/${i.invoiceId}` : null;
    case 'CREATE_INVOICE': case 'RECORD_SUPPLIER_COST': case 'REVIEW_COSTS': case 'PAY_SUPPLIER': case 'RECORD_EXPENSE': case 'OPEN_REFUNDS': return b ? `${b}?tab=finance` : null;
    case 'REQUEST_DOCUMENTS': case 'OPEN_CHECKLIST': return b ? `${b}?tab=service` : null;
    case 'OPEN_TASKS': return b ? `${b}?tab=tasks` : '/tasks';
    case 'SEND_UPDATE': case 'SEND_REMINDER': case 'OPEN_COMMUNICATIONS': return b ? `${b}?tab=communications` : null;
    default: return b;
  }
}

/** Issue detail with resolution tracking: assign, start, snooze, resolve (with notes), create task. */
export function IssueDrawer({ issueId, onClose }: { issueId: string | null; onClose: () => void }) {
  const can = useCan();
  const { data: i, isLoading } = useApi<any>(issueId ? `/issues/${issueId}` : null);
  const [note, setNote] = useState('');
  const [snooze, setSnooze] = useState('');
  const inv = ['/issues', '/dashboard', '/bookings', '/tasks'];
  const update = useAction((body: any) => patch(`/issues/${issueId}`, body), { success: 'Issue updated', invalidate: inv, onSuccess: () => setNote('') });
  const toTask = useAction(() => post(`/issues/${issueId}/task`, {}), { success: 'Task created and linked to the issue', invalidate: inv });
  const manage = can('issues.manage');
  const link = i ? issueActionLink(i) : null;
  const users = i?.users ?? {};
  const closed = i && ['RESOLVED', 'AUTO_RESOLVED'].includes(i.status);

  return (
    <Drawer open={!!issueId} onClose={onClose} title={i?.title ?? 'Issue'}>
      {isLoading || !i ? <Loading /> : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={i.severity} />
            {i.blocking && <Badge tone="bad">Blocking</Badge>}
            <Badge tone={i.category === 'REVENUE' ? 'brand' : 'info'}>{i.category === 'REVENUE' ? 'Revenue protection' : 'Operational'}</Badge>
            <StatusBadge status={i.status} />
          </div>
          <div>
            <SectionTitle>Why this was flagged</SectionTitle>
            <p className="text-sm text-body">{i.reason}</p>
          </div>
          <Alert tone="info" title="Recommended action" action={link && <Link to={link}><Button size="sm" variant="primary" icon={<ArrowRight className="size-4" />}>Take action</Button></Link>}>{i.recommendedAction}</Alert>
          <DetailList items={[
            { label: 'Related booking', value: i.booking ? <Link className="text-brand-700 hover:underline" to={`/bookings/${i.booking.id}`}>{i.booking.reference} · {i.booking.title}</Link> : '—' },
            { label: 'Due', value: i.dueAt ? `${fmtDateTime(i.dueAt)} (${relative(i.dueAt)})` : '—' },
            { label: 'Money at stake', value: i.impactAmount ? money(i.impactAmount) : '—' },
            { label: 'Detected', value: relative(i.detectedAt) },
          ]} />

          {manage && !closed && (
            <div className="space-y-3 rounded-xl border border-line p-4">
              <Field label="Responsible employee">
                <MemberSelect value={i.assignedToId} onChange={(v) => update.mutate({ assignedToId: v })} />
              </Field>
              <Field label="Note / how it was resolved"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Called supplier, PNR confirmed" /></Field>
              <div className="flex flex-wrap gap-2">
                {i.status !== 'IN_PROGRESS' && <Button size="sm" icon={<PlayCircle className="size-4" />} onClick={() => update.mutate({ status: 'IN_PROGRESS', note: note || undefined })}>Start working</Button>}
                <Button size="sm" variant="primary" icon={<CheckCircle2 className="size-4" />} disabled={note.trim().length < 3} onClick={() => update.mutate({ status: 'RESOLVED', note })}>Mark resolved</Button>
                <Button size="sm" icon={<ListPlus className="size-4" />} loading={toTask.isPending} onClick={() => toTask.mutate(undefined)}>Create task</Button>
                {note && <Button size="sm" variant="ghost" onClick={() => update.mutate({ note })}>Add note</Button>}
              </div>
              <div className="flex items-end gap-2">
                <Field label="Snooze until" className="flex-1"><Input type="datetime-local" value={snooze} onChange={(e) => setSnooze(e.target.value)} /></Field>
                <Button size="sm" icon={<PauseCircle className="size-4" />} disabled={!snooze} onClick={() => update.mutate({ status: 'SNOOZED', snoozedUntil: new Date(snooze).toISOString(), note: note || 'Snoozed' })}>Snooze</Button>
              </div>
              <p className="text-xs text-muted">Issues are re-checked against the booking. If the underlying condition still exists after you resolve it, it will reopen automatically.</p>
            </div>
          )}
          {closed && <Alert tone="ok" title={i.status === 'AUTO_RESOLVED' ? 'Resolved automatically' : `Resolved by ${users[i.resolvedById] ? `${users[i.resolvedById].firstName} ${users[i.resolvedById].lastName}` : 'a team member'}`}>{i.resolutionNotes}</Alert>}

          <div>
            <SectionTitle>History</SectionTitle>
            <ol className="space-y-3 border-l border-line pl-4">
              {i.events.map((e: any) => (
                <li key={e.id} className="relative">
                  <span className="absolute -left-[21px] top-1 flex size-2.5 rounded-full bg-brand-400 ring-4 ring-surface" />
                  <div className="text-sm text-ink">{e.note ?? e.type}</div>
                  <div className="flex items-center gap-1 text-xs text-muted"><Clock className="size-3" />{fmtDateTime(e.createdAt)}{e.actorId && users[e.actorId] ? ` · ${users[e.actorId].firstName} ${users[e.actorId].lastName}` : e.actorId ? '' : ' · System'}</div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </Drawer>
  );
}
