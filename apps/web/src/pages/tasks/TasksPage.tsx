import { isToday } from 'date-fns';
import { Ban, Briefcase, CheckCircle2, Circle, Clock, MoreHorizontal, Pencil, PlayCircle, Plus, RotateCcw, User, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MemberSelect } from '@/components/pickers';
import {
  Badge, Button, Card, ConfirmDialog, cx, EmptyState, ErrorState, Field, IconButton, Loading, Menu, MenuItem, Modal, PageHeader, Segmented, Select, StatusBadge, Textarea, type Tone,
} from '@/components/ui';
import { patch } from '@/lib/api';
import { useAuth, useCan } from '@/lib/auth';
import { fmtDateTime, relative } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { PRIORITY_OPTIONS, TaskFormModal, type Task } from './TaskFormModal';

const PRIORITY_TONE: Record<string, Tone> = { URGENT: 'bad', HIGH: 'risk', MEDIUM: 'warn', LOW: 'neutral' };
const STATUS_LABEL: Record<string, string> = { TODO: 'To do', IN_PROGRESS: 'In progress', BLOCKED: 'Blocked', AWAITING_APPROVAL: 'Awaiting approval', DONE: 'Done', CANCELLED: 'Cancelled' };
const PRIORITY_RANK: Record<string, number> = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

type StatusFilter = 'open' | 'overdue' | 'done';

export default function TasksPage() {
  const can = useCan();
  const myId = useAuth((s) => s.me?.user.id);
  const canManage = can('tasks.manage');
  const canViewAll = can('tasks.view_all');
  const [params, setParams] = useSearchParams();

  const scope = canViewAll && params.get('scope') === 'all' ? 'all' : 'mine';
  const status = (['open', 'overdue', 'done'].includes(params.get('status') ?? '') ? params.get('status') : 'open') as StatusFilter;
  const priority = params.get('priority') ?? '';
  const assignee = params.get('assignedToId') ?? '';
  const creating = params.get('new') === '1';

  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  const [editing, setEditing] = useState<Task | null>(null);
  const [completing, setCompleting] = useState<Task | null>(null);
  const [blocking, setBlocking] = useState<Task | null>(null);
  const [cancelling, setCancelling] = useState<Task | null>(null);

  const q = useApi<Task[]>('/tasks', {
    scope,
    status: status === 'done' ? 'DONE' : 'open',
    overdue: status === 'overdue' ? 'true' : undefined,
    priority: priority || undefined,
    assignedToId: scope === 'all' && assignee ? assignee : undefined,
  });

  const update = useAction(
    ({ id, body }: { id: string; body: Record<string, unknown> }) => patch(`/tasks/${id}`, body),
    { success: 'Task updated', invalidate: ['/tasks', '/dashboard', '/bookings', '/customers', '/issues'] },
  );
  const act = (t: Task, body: Record<string, unknown>, after?: () => void) => update.mutate({ id: t.id, body }, { onSuccess: after });

  const groups = useMemo(() => {
    const tasks = q.data ?? [];
    if (status === 'done') {
      return [{ key: 'done', label: 'Completed', tone: 'ok' as Tone, items: [...tasks].sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')) }];
    }
    const byPrio = (a: Task, b: Task) => (a.dueAt ?? '').localeCompare(b.dueAt ?? '') || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    const overdue = tasks.filter((t) => t.overdue).sort(byPrio);
    const today = tasks.filter((t) => !t.overdue && t.dueAt && isToday(new Date(t.dueAt))).sort(byPrio);
    const upcoming = tasks.filter((t) => !t.overdue && t.dueAt && !isToday(new Date(t.dueAt))).sort(byPrio);
    const none = tasks.filter((t) => !t.dueAt).sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
    return [
      { key: 'overdue', label: 'Overdue', tone: 'bad' as Tone, items: overdue },
      { key: 'today', label: 'Due today', tone: 'warn' as Tone, items: today },
      { key: 'upcoming', label: 'Upcoming', tone: 'info' as Tone, items: upcoming },
      { key: 'none', label: 'No due date', tone: 'neutral' as Tone, items: none },
    ].filter((g) => g.items.length);
  }, [q.data, status]);

  const total = q.data?.length ?? 0;
  const overdueCount = (q.data ?? []).filter((t) => t.overdue).length;

  return (
    <div>
      <PageHeader
        title="Tasks & work"
        description={scope === 'mine' ? 'Work assigned to you. Keep it moving and record what you did when you finish.' : 'All open work across the agency.'}
        actions={canManage && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => set('new', '1')}>New task</Button>}
      />

      <Card className="mb-4 flex flex-wrap items-end gap-3 px-4 py-3">
        {canViewAll && (
          <Field label="Showing">
            <Segmented value={scope} onChange={(v) => set('scope', v === 'all' ? 'all' : null)} options={[{ value: 'mine', label: 'My tasks' }, { value: 'all', label: 'All tasks' }]} />
          </Field>
        )}
        <Field label="Status">
          <Segmented value={status} onChange={(v) => set('status', v === 'open' ? null : v)}
            options={[{ value: 'open', label: 'Open' }, { value: 'overdue', label: `Overdue${status !== 'overdue' && overdueCount ? ` · ${overdueCount}` : ''}` }, { value: 'done', label: 'Done' }]} />
        </Field>
        <Field label="Priority" htmlFor="flt-priority" className="w-36">
          <Select id="flt-priority" value={priority} onChange={(e) => set('priority', e.target.value || null)} placeholder="Any priority" options={PRIORITY_OPTIONS} />
        </Field>
        {scope === 'all' && (
          <Field label="Assignee" className="w-56">
            <MemberSelect value={assignee || null} onChange={(v) => set('assignedToId', v)} placeholder="Everyone" />
          </Field>
        )}
        <div className="ml-auto self-center text-xs text-muted">{q.isSuccess && `${total} task${total === 1 ? '' : 's'}`}</div>
      </Card>

      {q.isLoading ? <Loading /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !groups.length ? (
        <Card>
          <EmptyState
            icon={<CheckCircle2 className="size-5" />}
            title={status === 'done' ? 'No completed tasks yet' : status === 'overdue' ? 'Nothing overdue' : scope === 'mine' ? 'You have no open tasks' : 'No open tasks'}
            description={status === 'open' && canManage ? 'Create a task to assign follow-ups, document requests or supplier calls to your team.' : status === 'overdue' ? 'Every open task is on schedule.' : undefined}
            action={status === 'open' && canManage ? <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => set('new', '1')}>New task</Button> : undefined}
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <section key={g.key} aria-label={g.label}>
              <div className="mb-2 flex items-center gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">{g.label}</h2>
                <Badge tone={g.tone}>{g.items.length}</Badge>
              </div>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-line">
                  {g.items.map((t) => {
                    const mine = t.assignedToId === myId;
                    const editable = mine || canManage;
                    return (
                      <TaskRow key={t.id} task={t} showAssignee={scope === 'all' || !mine} editable={editable} busy={update.isPending && update.variables?.id === t.id}
                        onStart={() => act(t, { status: 'IN_PROGRESS' })}
                        onDone={() => setCompleting(t)}
                        onBlock={() => setBlocking(t)}
                        onReopen={() => act(t, { status: 'TODO' })}
                        onEdit={() => setEditing(t)}
                        onCancel={() => setCancelling(t)}
                      />
                    );
                  })}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}

      <TaskFormModal open={creating || !!editing} task={editing} canAssign={canManage}
        onClose={() => { setEditing(null); if (creating) set('new', null); }} />
      <CompleteModal task={completing} loading={update.isPending} onClose={() => setCompleting(null)}
        onConfirm={(notes) => completing && act(completing, { status: 'DONE', completionNotes: notes || null }, () => setCompleting(null))} />
      <ConfirmDialog open={!!blocking} onClose={() => setBlocking(null)} title="Mark task as blocked" reason reasonLabel="What is blocking it?" confirmLabel="Mark blocked" loading={update.isPending}
        description="Blocked tasks stay open and visible to your manager."
        onConfirm={(reason) => blocking && act(blocking, { status: 'BLOCKED', description: [blocking.description, `Blocked: ${reason}`].filter(Boolean).join('\n') }, () => setBlocking(null))} />
      <ConfirmDialog open={!!cancelling} onClose={() => setCancelling(null)} title="Cancel this task?" tone="danger" confirmLabel="Cancel task" loading={update.isPending}
        description={`"${cancelling?.title}" will be removed from the open list. This is recorded in the audit trail.`}
        onConfirm={() => cancelling && act(cancelling, { status: 'CANCELLED' }, () => setCancelling(null))} />
    </div>
  );
}

function TaskRow({ task: t, showAssignee, editable, busy, onStart, onDone, onBlock, onReopen, onEdit, onCancel }: {
  task: Task; showAssignee: boolean; editable: boolean; busy: boolean;
  onStart: () => void; onDone: () => void; onBlock: () => void; onReopen: () => void; onEdit: () => void; onCancel: () => void;
}) {
  const done = t.status === 'DONE' || t.status === 'CANCELLED';
  return (
    <li className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <button
        type="button" disabled={!editable || done || busy} onClick={onDone}
        aria-label={done ? 'Completed' : `Mark "${t.title}" as done`} title={done ? 'Completed' : 'Mark as done'}
        className={cx('mt-0.5 shrink-0 rounded-full', done ? 'text-ok' : 'text-faint hover:text-ok disabled:hover:text-faint')}
      >
        {done ? <CheckCircle2 className="size-5" /> : <Circle className="size-5" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cx('text-sm font-medium', done ? 'text-muted line-through decoration-line-strong' : 'text-ink')}>{t.title}</span>
          {t.priority !== 'MEDIUM' && !done && <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority === 'URGENT' ? 'Urgent' : t.priority === 'HIGH' ? 'High' : 'Low'}</Badge>}
          {t.status !== 'TODO' && t.status !== 'DONE' && <StatusBadge status={t.status} label={STATUS_LABEL[t.status]} />}
          {t.issueId && <Badge tone="brand">From Control Centre</Badge>}
        </div>
        {t.description && <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs text-muted">{t.description}</p>}
        {t.completionNotes && <p className="mt-1 text-xs text-body"><span className="font-medium">Outcome:</span> {t.completionNotes}</p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {done ? (
            <span className="text-muted">Completed {relative(t.completedAt)}</span>
          ) : t.dueAt && (
            <span className={cx('inline-flex items-center gap-1', t.overdue ? 'font-medium text-bad' : 'text-muted')} title={fmtDateTime(t.dueAt)}>
              <Clock className="size-3" />{t.overdue ? `Overdue · was due ${relative(t.dueAt)}` : `Due ${fmtDateTime(t.dueAt)}`}
            </span>
          )}
          {t.booking && (
            <Link to={`/bookings/${t.booking.id}`} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">
              <Briefcase className="size-3" />{t.booking.reference}<span className="font-normal text-muted">· {t.booking.title}</span>
            </Link>
          )}
          {t.customer && (
            <Link to={`/customers/${t.customer.id}`} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">
              <User className="size-3" />{t.customer.firstName} {t.customer.lastName}
            </Link>
          )}
          {showAssignee && (
            t.assignee
              ? <span className="text-muted">Assigned to <span className="text-body">{t.assignee.firstName} {t.assignee.lastName}</span></span>
              : <Badge tone="warn">Unassigned</Badge>
          )}
          {t.creator && t.creator.id !== t.assignee?.id && <span className="hidden text-faint sm:inline">Set by {t.creator.firstName}</span>}
        </div>
      </div>
      {editable && (
        <div className="flex shrink-0 items-center gap-1">
          {!done && (t.status === 'TODO' || t.status === 'BLOCKED') && (
            <Button size="sm" variant="ghost" className="hidden sm:inline-flex" icon={<PlayCircle className="size-4" />} disabled={busy} onClick={onStart}>Start</Button>
          )}
          {!done && <Button size="sm" className="hidden sm:inline-flex" icon={<CheckCircle2 className="size-4" />} disabled={busy} onClick={onDone}>Done</Button>}
          <Menu trigger={<IconButton label="More actions"><MoreHorizontal className="size-4" /></IconButton>}>
            {!done && (t.status === 'TODO' || t.status === 'BLOCKED') && <MenuItem icon={<PlayCircle className="size-4" />} onClick={onStart}>Start working</MenuItem>}
            {!done && <MenuItem icon={<CheckCircle2 className="size-4" />} onClick={onDone}>Mark done…</MenuItem>}
            {!done && t.status !== 'BLOCKED' && <MenuItem icon={<Ban className="size-4" />} onClick={onBlock}>Mark blocked…</MenuItem>}
            {done && <MenuItem icon={<RotateCcw className="size-4" />} onClick={onReopen}>Reopen</MenuItem>}
            <MenuItem icon={<Pencil className="size-4" />} onClick={onEdit}>Edit</MenuItem>
            {!done && <MenuItem danger icon={<XCircle className="size-4" />} onClick={onCancel}>Cancel task</MenuItem>}
          </Menu>
        </div>
      )}
    </li>
  );
}

function CompleteModal({ task, onClose, onConfirm, loading }: { task: Task | null; onClose: () => void; onConfirm: (notes: string) => void; loading: boolean }) {
  const [notes, setNotes] = useState('');
  const [lastId, setLastId] = useState<string | null>(null);
  if (task && task.id !== lastId) { setLastId(task.id); setNotes(''); }
  return (
    <Modal open={!!task} onClose={onClose} title="Complete task" description={task?.title} size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={loading} icon={<CheckCircle2 className="size-4" />} onClick={() => onConfirm(notes.trim())}>Mark done</Button></>}>
      <Field label="What was done?" hint={task?.issueId ? 'This note is also added to the linked Control Centre issue.' : 'Optional, but helps your team see the outcome.'} htmlFor="completion-notes">
        <Textarea id="completion-notes" autoFocus rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Customer sent passport copy on WhatsApp, uploaded to booking" />
      </Field>
    </Modal>
  );
}
