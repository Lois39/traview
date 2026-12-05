import { Briefcase, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { CustomerPicker, MemberSelect, type CustomerLite } from '@/components/pickers';
import { Button, Field, Input, Modal, Segmented, Select, Textarea } from '@/components/ui';
import { patch, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { personName, toDateTimeInput } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';

export interface Task {
  id: string;
  title: string;
  description: string | null;
  assignedToId: string | null;
  createdById: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  status: 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'AWAITING_APPROVAL' | 'DONE' | 'CANCELLED';
  dueAt: string | null;
  completedAt: string | null;
  completionNotes: string | null;
  customerId: string | null;
  bookingId: string | null;
  enquiryId: string | null;
  issueId: string | null;
  createdAt: string;
  booking: { id: string; reference: string; title: string } | null;
  assignee: { id: string; firstName: string; lastName: string } | null;
  creator: { id: string; firstName: string; lastName: string } | null;
  customer: { id: string; firstName: string; lastName: string } | null;
  overdue: boolean;
}

export const PRIORITY_OPTIONS = [
  { value: 'LOW', label: 'Low' }, { value: 'MEDIUM', label: 'Medium' }, { value: 'HIGH', label: 'High' }, { value: 'URGENT', label: 'Urgent' },
];

type BookingLite = { id: string; reference: string; title: string };
type LinkKind = 'none' | 'booking' | 'customer';

/** Create a new task, or edit an existing one when `task` is given. */
export function TaskFormModal({ open, onClose, task, canAssign }: { open: boolean; onClose: () => void; task?: Task | null; canAssign: boolean }) {
  const myId = useAuth((s) => s.me?.user.id);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignedToId, setAssignedToId] = useState<string | null>(null);
  const [priority, setPriority] = useState('MEDIUM');
  const [dueAt, setDueAt] = useState('');
  const [kind, setKind] = useState<LinkKind>('none');
  const [booking, setBooking] = useState<BookingLite | null>(null);
  const [customer, setCustomer] = useState<CustomerLite | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(task?.title ?? '');
    setDescription(task?.description ?? '');
    setAssignedToId(task ? task.assignedToId : myId ?? null);
    setPriority(task?.priority ?? 'MEDIUM');
    setDueAt(task?.dueAt ? toDateTimeInput(task.dueAt) : '');
    setBooking(task?.booking ?? null);
    setCustomer(task?.customer ? { ...task.customer } : null);
    setKind(task?.booking ? 'booking' : task?.customer ? 'customer' : 'none');
    setTouched(false);
  }, [open, task, myId]);

  const save = useAction(
    (body: Record<string, unknown>) => (task ? patch(`/tasks/${task.id}`, body) : post('/tasks', body)),
    { success: task ? 'Task updated' : 'Task created', invalidate: ['/tasks', '/dashboard', '/bookings', '/customers'], onSuccess: onClose },
  );

  const submit = () => {
    setTouched(true);
    if (!title.trim()) return;
    save.mutate({
      title: title.trim(),
      description: description.trim() || null,
      ...(canAssign ? { assignedToId } : {}),
      priority,
      dueAt: dueAt ? new Date(dueAt).toISOString() : null,
      bookingId: kind === 'booking' ? booking?.id ?? null : null,
      customerId: kind === 'customer' ? customer?.id ?? null : kind === 'booking' ? undefined : null,
    });
  };

  return (
    <Modal open={open} onClose={onClose} title={task ? 'Edit task' : 'New task'} description={task ? undefined : 'Assign a piece of work with a clear deadline.'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={submit}>{task ? 'Save changes' : 'Create task'}</Button></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Task" required htmlFor="task-title" error={touched && !title.trim() ? 'Describe what needs to be done' : undefined}>
          <Input id="task-title" autoFocus value={title} invalid={touched && !title.trim()} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Call Mrs Bello about passport copies" maxLength={500} />
        </Field>
        <Field label="Details" htmlFor="task-desc">
          <Textarea id="task-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Anything the assignee needs to know" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Assigned to" hint={canAssign ? undefined : 'Only managers can reassign tasks'}>
            {canAssign ? <MemberSelect value={assignedToId} onChange={setAssignedToId} placeholder="Me (default)" /> : <Input disabled value={task?.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : 'Me'} />}
          </Field>
          <Field label="Priority" htmlFor="task-priority">
            <Select id="task-priority" value={priority} onChange={(e) => setPriority(e.target.value)} options={PRIORITY_OPTIONS} />
          </Field>
          <Field label="Due" htmlFor="task-due" className="sm:col-span-2">
            <Input id="task-due" type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
          </Field>
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium text-body">Related to</div>
          <Segmented value={kind} onChange={(v) => setKind(v as LinkKind)} options={[{ value: 'none', label: 'Nothing' }, { value: 'booking', label: 'A booking' }, { value: 'customer', label: 'A customer' }]} />
          {kind === 'booking' && <BookingSearch value={booking} onChange={setBooking} />}
          {kind === 'customer' && <CustomerPicker value={customer} onChange={setCustomer} allowCreate={false} />}
        </div>
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}

function BookingSearch({ value, onChange }: { value: BookingLite | null; onChange: (b: BookingLite | null) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data, isFetching } = useApi<{ items: (BookingLite & { customer?: CustomerLite })[] }>(open ? '/bookings' : null, { q, pageSize: 8 });
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  if (value) {
    return (
      <div className="flex h-9 items-center justify-between gap-2 rounded-lg border border-line-strong bg-subtle px-3">
        <span className="flex min-w-0 items-center gap-2 truncate text-sm text-ink"><Briefcase className="size-4 shrink-0 text-muted" />{value.reference} <span className="truncate text-muted">{value.title}</span></span>
        <button type="button" aria-label="Remove booking link" className="text-muted hover:text-ink" onClick={() => onChange(null)}><X className="size-4" /></button>
      </div>
    );
  }
  return (
    <div ref={ref} className="relative">
      <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
      <Input aria-label="Search bookings" className="pl-9" placeholder="Search by booking reference, customer or title…" value={q} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} />
      {open && (
        <div className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-line bg-surface py-1 shadow-pop scroll-thin">
          {isFetching && !data && <div className="px-3 py-2 text-xs text-muted">Searching…</div>}
          {data?.items.map((b) => (
            <button key={b.id} type="button" className="block w-full px-3 py-2 text-left hover:bg-subtle" onClick={() => { onChange({ id: b.id, reference: b.reference, title: b.title }); setOpen(false); setQ(''); }}>
              <div className="text-sm text-ink">{b.reference} · {b.title}</div>
              {b.customer && <div className="text-xs text-muted">{personName(b.customer)}</div>}
            </button>
          ))}
          {data && !data.items.length && <div className="px-3 py-2 text-xs text-muted">No matching bookings</div>}
        </div>
      )}
    </div>
  );
}
