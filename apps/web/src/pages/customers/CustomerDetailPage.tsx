import {
  Archive, ArchiveRestore, CalendarClock, CreditCard, FilePlus2, FileText, Mail, MessageSquare, MoreHorizontal, Pencil, Phone, Plane, Plus,
  RefreshCcw, RotateCcw, Send, StickyNote, Upload, UserRound,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { UploadDocumentModal, DocumentList } from '@/components/documents';
import { RecordPaymentModal, RefundRequestModal } from '@/components/finance-dialogs';
import { IssueDrawer } from '@/components/IssueDrawer';
import {
  Alert, Avatar, Badge, Button, Card, CardBody, CardHeader, Checkbox, ConfirmDialog, DataTable, DetailList, EmptyState, ErrorState, Field, HealthBadge,
  IconButton, Input, Loading, Menu, MenuItem, Modal, Money, PageHeader, Select, SeverityBadge, StatCard, StatusBadge, Tabs, Textarea, cx, type Column,
} from '@/components/ui';
import { post } from '@/lib/api';
import { useAuth, useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, METHOD_LABEL, personName, relative, SERVICE_LABEL, sentence, SOURCE_LABEL, STAGE_LABEL } from '@/lib/format';
import { useAction, useApi, useMembers } from '@/lib/hooks';

const TAB_KEYS = ['overview', 'personal', 'bookings', 'documents', 'payments', 'communications', 'notes', 'activity'] as const;
type TabKey = (typeof TAB_KEYS)[number];

const INTERACTION_TYPES = [
  { value: 'NOTE', label: 'Note' }, { value: 'CALL', label: 'Phone call' }, { value: 'MEETING', label: 'Meeting' },
  { value: 'WHATSAPP', label: 'WhatsApp' }, { value: 'EMAIL', label: 'Email' }, { value: 'SMS', label: 'SMS' },
];
const interactionLabel = (t: string) => INTERACTION_TYPES.find((i) => i.value === t)?.label ?? sentence(t);

const SEVERITY_ORDER: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

export default function CustomerDetailPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const can = useCan();
  const reporting = useAuth((s) => s.me?.agency?.reportingCurrency ?? 'NGN');
  const { nameOf } = useMembers();
  const { data: c, isLoading, error, refetch } = useApi<any>(id ? `/customers/${id}` : null);

  const tabParam = params.get('tab') as TabKey | null;
  const tab: TabKey = tabParam && (TAB_KEYS as readonly string[]).includes(tabParam) ? tabParam : 'overview';
  const setTab = (t: string) => { const n = new URLSearchParams(params); if (t === 'overview') n.delete('tab'); else n.set('tab', t); setParams(n, { replace: true }); };

  const [payOpen, setPayOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [msgOpen, setMsgOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [issueId, setIssueId] = useState<string | null>(null);

  const archive = useAction((archived: boolean) => post(`/customers/${id}/archive`, { archived }), {
    success: (_r) => (c?.archivedAt ? 'Customer restored' : 'Customer archived'), invalidate: ['/customers'], onSuccess: () => setArchiveOpen(false),
  });

  if (isLoading) return <Loading label="Loading customer profile…" />;
  if (error || !c) return <ErrorState error={error ?? new Error('Customer not found')} onRetry={() => refetch()} />;

  const name = personName(c);
  const showMoney = c.summary?.outstanding !== undefined;
  const customerLite = { id: c.id, firstName: c.firstName, lastName: c.lastName, companyName: c.companyName, type: c.type, email: c.email, phone: c.phone };

  const tabs = [
    { value: 'overview', label: 'Overview' },
    { value: 'personal', label: 'Personal information' },
    { value: 'bookings', label: 'Bookings & services', count: c.bookings.length },
    { value: 'documents', label: 'Documents', count: c.documents.length, hidden: !can('documents.view') },
    { value: 'payments', label: 'Payments', count: c.invoices.length + c.payments.length, hidden: !showMoney },
    { value: 'communications', label: 'Communications', count: c.communications.length },
    { value: 'notes', label: 'Notes & interactions', count: c.interactions.length },
    { value: 'activity', label: 'Tasks & activity', count: c.tasks.filter((t: any) => t.status !== 'DONE').length },
  ];

  return (
    <div>
      <PageHeader
        back={{ to: '/customers', label: 'Customers' }}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {c.title ? `${c.title} ` : ''}{name}
            {c.type === 'CORPORATE' && <Badge tone="info">Corporate</Badge>}
            {c.archivedAt && <Badge>Archived</Badge>}
          </span>
        }
        description={
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {c.type === 'CORPORATE' && <span className="inline-flex items-center gap-1"><UserRound className="size-3.5" /> {c.firstName} {c.lastName}</span>}
              {c.phone && <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 hover:text-ink"><Phone className="size-3.5" /> {c.phone}</a>}
              {c.email && <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1 break-all hover:text-ink"><Mail className="size-3.5" /> {c.email}</a>}
              <span className="inline-flex items-center gap-1.5"><Avatar name={nameOf(c.assignedToId)} className="size-5 text-[10px]" /> {c.assignedToId ? nameOf(c.assignedToId) : 'Not assigned'}</span>
            </div>
            {(c.tags?.length > 0 || c.source) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {c.source && <Badge>{SOURCE_LABEL[c.source] ?? c.source}</Badge>}
                {c.tags?.map((t: string) => <Badge key={t} tone="brand">{t}</Badge>)}
              </div>
            )}
          </div>
        }
        actions={<>
          {can('customers.manage') && <Button icon={<Pencil className="size-4" />} onClick={() => navigate(`/customers/${c.id}/edit`)}>Edit</Button>}
          {can('communications.send') && <Button icon={<Send className="size-4" />} onClick={() => setMsgOpen(true)}>Send message</Button>}
          {can('finance.manage') && <Button icon={<CreditCard className="size-4" />} onClick={() => setPayOpen(true)}>Record payment</Button>}
          {can('bookings.manage') && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => navigate(`/bookings/new?customerId=${c.id}`)}>New booking</Button>}
          <Menu trigger={<IconButton label="More actions" className="border border-line-strong bg-surface"><MoreHorizontal className="size-4" /></IconButton>}>
            {can('enquiries.manage') && <MenuItem icon={<MessageSquare className="size-4" />} onClick={() => navigate(`/enquiries?new=1&customerId=${c.id}`)}>New enquiry</MenuItem>}
            {can('quotations.manage') && <MenuItem icon={<FilePlus2 className="size-4" />} onClick={() => navigate(`/quotations/new?customerId=${c.id}`)}>New quotation</MenuItem>}
            {can('documents.manage') && <MenuItem icon={<Upload className="size-4" />} onClick={() => setUploadOpen(true)}>Upload document</MenuItem>}
            {can('finance.manage') && <MenuItem icon={<RotateCcw className="size-4" />} onClick={() => setRefundOpen(true)}>Request refund</MenuItem>}
            {can('customers.manage') && (
              <MenuItem danger={!c.archivedAt} icon={c.archivedAt ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />} onClick={() => setArchiveOpen(true)}>
                {c.archivedAt ? 'Restore customer' : 'Archive customer'}
              </MenuItem>
            )}
          </Menu>
        </>}
      />

      {c.archivedAt && <Alert tone="warn" className="mb-4" title="This customer is archived">Archived {fmtDate(c.archivedAt)}. They are hidden from searches and pickers but their history is kept.</Alert>}

      <div className={cx('mb-5 grid gap-3', showMoney ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2')}>
        <StatCard label="Bookings" value={c.summary.bookings} hint={c.trips.length ? `${c.trips.length} trip${c.trips.length === 1 ? '' : 's'}` : undefined} onClick={() => setTab('bookings')} />
        <StatCard label="Active bookings" value={c.summary.activeBookings} tone={c.summary.activeBookings ? 'info' : 'default'} onClick={() => setTab('bookings')} />
        {showMoney && <StatCard label="Outstanding balance" value={<Money value={c.summary.outstanding} currency={reporting} />} tone={Number(c.summary.outstanding) > 0 ? 'bad' : 'default'} hint="Unpaid on issued invoices" onClick={() => setTab('payments')} />}
        {showMoney && <StatCard label="Lifetime paid" value={<Money value={c.summary.lifetimePaid} currency={reporting} />} tone="ok" hint={`${c.payments.filter((p: any) => p.status === 'POSTED').length} payments`} onClick={() => setTab('payments')} />}
      </div>

      <Tabs tabs={tabs} value={tab} onChange={setTab} className="mb-5" />

      {tab === 'overview' && <OverviewTab c={c} onIssue={setIssueId} onTab={setTab} />}
      {tab === 'personal' && <PersonalTab c={c} />}
      {tab === 'bookings' && <BookingsTab c={c} />}
      {tab === 'documents' && (
        <Card>
          <CardHeader title="Documents" description="Passports, visas, tickets and generated invoices or receipts for this customer."
            actions={can('documents.manage') && <Button size="sm" icon={<Upload className="size-4" />} onClick={() => setUploadOpen(true)}>Upload</Button>} />
          <CardBody><DocumentList docs={c.documents} emptyText="No documents yet — upload a passport data page or other travel document." /></CardBody>
        </Card>
      )}
      {tab === 'payments' && showMoney && <PaymentsTab c={c} onPay={() => setPayOpen(true)} onRefund={() => setRefundOpen(true)} />}
      {tab === 'communications' && <CommunicationsTab c={c} onCompose={() => setMsgOpen(true)} />}
      {tab === 'notes' && <NotesTab c={c} />}
      {tab === 'activity' && <ActivityTab c={c} />}

      {can('finance.manage') && <RecordPaymentModal open={payOpen} onClose={() => setPayOpen(false)} customer={customerLite} />}
      {can('finance.manage') && <RefundRequestModal open={refundOpen} onClose={() => setRefundOpen(false)} customerId={c.id} />}
      {can('documents.manage') && <UploadDocumentModal open={uploadOpen} onClose={() => setUploadOpen(false)} customerId={c.id} defaultCategory="PASSPORT" />}
      {msgOpen && <ComposeModal customer={c} onClose={() => setMsgOpen(false)} />}
      <ConfirmDialog
        open={archiveOpen} onClose={() => setArchiveOpen(false)} loading={archive.isPending}
        title={c.archivedAt ? 'Restore this customer?' : 'Archive this customer?'}
        description={c.archivedAt ? 'They will appear in searches and pickers again.' : 'They will be hidden from searches and pickers. Bookings, invoices and history are kept and you can restore them at any time.'}
        confirmLabel={c.archivedAt ? 'Restore' : 'Archive'} tone={c.archivedAt ? 'primary' : 'danger'}
        onConfirm={() => archive.mutate(!c.archivedAt)}
      />
      <IssueDrawer issueId={issueId} onClose={() => setIssueId(null)} />
    </div>
  );
}

// ───────────────────────── Overview ─────────────────────────

function OverviewTab({ c, onIssue, onTab }: { c: any; onIssue: (id: string) => void; onTab: (t: string) => void }) {
  const { nameOf } = useMembers();
  const issues = [...c.issues].sort((a: any, b: any) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const upcoming = c.bookings
    .filter((b: any) => b.startDate && new Date(b.startDate) >= today && !['CANCELLED', 'CLOSED', 'COMPLETED'].includes(b.lifecycleStatus))
    .sort((a: any, b: any) => +new Date(a.startDate) - +new Date(b.startDate));
  const openEnquiries = c.enquiries.filter((e: any) => !['CONVERTED', 'LOST'].includes(e.stage));

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        <Card>
          <CardHeader title="Open issues" description="Things that need action for this customer, most urgent first." />
          {issues.length ? (
            <ul className="divide-y divide-line">
              {issues.map((i: any) => (
                <li key={i.id}>
                  <button type="button" onClick={() => onIssue(i.id)} className="flex w-full items-start gap-3 px-5 py-3 text-left hover:bg-subtle/60">
                    <SeverityBadge severity={i.severity} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-ink">{i.title}</div>
                      <div className="mt-0.5 text-xs text-muted">{i.reason}</div>
                      {i.recommendedAction && <div className="mt-1 text-xs font-medium text-brand-700">→ {i.recommendedAction}</div>}
                    </div>
                    {i.dueAt && <span className="shrink-0 text-xs text-muted">{relative(i.dueAt)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : <CardBody><p className="text-sm text-muted">No open issues. Everything for this customer is on track.</p></CardBody>}
        </Card>

        <Card>
          <CardHeader title="Recent bookings" actions={c.bookings.length > 5 && <Button size="sm" variant="ghost" onClick={() => onTab('bookings')}>View all</Button>} />
          <BookingRows bookings={c.bookings.slice(0, 5)} customerId={c.id} />
        </Card>

        {openEnquiries.length > 0 && (
          <Card>
            <CardHeader title="Open enquiries" />
            <ul className="divide-y divide-line">
              {openEnquiries.slice(0, 5).map((e: any) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                  <Link to={`/enquiries/${e.id}`} className="min-w-0 text-sm font-medium text-ink hover:text-brand-700 hover:underline">{e.title}</Link>
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <Badge>{STAGE_LABEL[e.stage] ?? e.stage}</Badge>
                    {e.followUpAt && <span className={new Date(e.followUpAt) < new Date() ? 'font-medium text-bad' : ''}>Follow up {relative(e.followUpAt)}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <div className="space-y-5">
        <Card>
          <CardHeader title="Upcoming travel" />
          {upcoming.length ? (
            <ul className="divide-y divide-line">
              {upcoming.slice(0, 6).map((b: any) => (
                <li key={b.id} className="flex items-start gap-3 px-5 py-3">
                  <div className="flex size-10 shrink-0 flex-col items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                    <span className="text-[10px] font-semibold uppercase leading-none">{new Date(b.startDate).toLocaleString('en-GB', { month: 'short' })}</span>
                    <span className="text-sm font-bold leading-tight">{new Date(b.startDate).getDate()}</span>
                  </div>
                  <div className="min-w-0">
                    <Link to={`/bookings/${b.id}`} className="block truncate text-sm font-medium text-ink hover:text-brand-700 hover:underline">{b.title || b.reference}</Link>
                    <div className="text-xs text-muted">{SERVICE_LABEL[b.serviceType] ?? b.serviceType} · {relative(b.startDate)}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : <CardBody><p className="text-sm text-muted">No upcoming trips.</p></CardBody>}
        </Card>

        <Card>
          <CardHeader title="Recent interactions" actions={<Button size="sm" variant="ghost" onClick={() => onTab('notes')}>{c.interactions.length ? 'View all' : 'Add note'}</Button>} />
          {c.interactions.length ? (
            <ul className="divide-y divide-line">
              {c.interactions.slice(0, 5).map((i: any) => (
                <li key={i.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-muted">
                    <Badge>{interactionLabel(i.type)}</Badge>
                    <span title={fmtDateTime(i.createdAt)}>{relative(i.createdAt)}</span>
                  </div>
                  <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-body">{i.body}</p>
                  <div className="mt-0.5 text-xs text-faint">{nameOf(i.createdById)}</div>
                </li>
              ))}
            </ul>
          ) : <CardBody><p className="text-sm text-muted">No calls, meetings or notes recorded yet.</p></CardBody>}
        </Card>

        {c.notes && (
          <Card>
            <CardHeader title="Profile notes" />
            <CardBody><p className="whitespace-pre-line text-sm text-body">{c.notes}</p></CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}

function BookingRows({ bookings, customerId }: { bookings: any[]; customerId: string }) {
  const navigate = useNavigate();
  const can = useCan();
  const columns: Column<any>[] = [
    { key: 'ref', header: 'Booking', cell: (b) => <div><Link to={`/bookings/${b.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:text-brand-700 hover:underline">{b.title || b.reference}</Link><div className="text-xs text-muted">{b.reference} · {SERVICE_LABEL[b.serviceType] ?? b.serviceType}</div></div> },
    { key: 'date', header: 'Travel date', hideOnMobile: true, cell: (b) => <span className="text-sm">{fmtDate(b.startDate)}</span> },
    { key: 'status', header: 'Status', cell: (b) => <div className="flex flex-wrap gap-1"><StatusBadge status={b.lifecycleStatus} /><span className="text-xs text-muted">{sentence(b.serviceStatus)}</span></div> },
    { key: 'pay', header: 'Payment', hideOnMobile: true, cell: (b) => <StatusBadge status={b.paymentStatus} /> },
    { key: 'health', header: 'Health', cell: (b) => <HealthBadge state={b.healthState} /> },
    { key: 'price', header: 'Price', align: 'right', cell: (b) => <Money value={b.sellingPrice} currency={b.currency} /> },
  ];
  return (
    <DataTable columns={columns} rows={bookings} rowKey={(b) => b.id} onRowClick={(b) => navigate(`/bookings/${b.id}`)}
      empty={<EmptyState icon={<Plane className="size-5" />} title="No bookings yet" description="Create a booking directly, or start with an enquiry and quotation."
        action={can('bookings.manage') && <Button size="sm" variant="primary" onClick={() => navigate(`/bookings/new?customerId=${customerId}`)}>New booking</Button>} />} />
  );
}

// ───────────────────────── Personal ─────────────────────────

function PersonalTab({ c }: { c: any }) {
  const { nameOf } = useMembers();
  const expiry = c.passportExpiry ? new Date(c.passportExpiry) : null;
  const expiringSoon = expiry && expiry < new Date(Date.now() + 182 * 86_400_000);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader title="Personal details" />
        <CardBody>
          <DetailList items={[
            { label: 'Customer type', value: c.type === 'CORPORATE' ? 'Corporate client' : 'Individual' },
            { label: 'Company', value: c.companyName, hidden: !c.companyName },
            { label: 'Title', value: c.title },
            { label: 'Full name', value: `${c.firstName} ${c.lastName}` },
            { label: 'Date of birth', value: c.dateOfBirth ? fmtDate(c.dateOfBirth) : null },
            { label: 'Gender', value: c.gender ? sentence(c.gender) : null },
            { label: 'Nationality', value: c.nationality },
          ]} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Contact" />
        <CardBody>
          <DetailList items={[
            { label: 'Email', value: c.email ? <a className="text-brand-700 hover:underline" href={`mailto:${c.email}`}>{c.email}</a> : null },
            { label: 'Phone', value: c.phone ? <a className="text-brand-700 hover:underline" href={`tel:${c.phone}`}>{c.phone}</a> : null },
            { label: 'Alternative phone', value: c.altPhone },
            { label: 'City', value: c.city },
            { label: 'Address', value: c.address },
          ]} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Travel documents" />
        <CardBody>
          <DetailList items={[
            { label: 'Passport number', value: c.passportNumber ? <span className="font-mono tracking-wide">{c.passportNumber}</span> : null },
            { label: 'Passport expiry', value: expiry ? <span className={expiringSoon ? 'font-medium text-bad' : ''}>{fmtDate(expiry)}{expiringSoon ? (expiry < new Date() ? ' · expired' : ' · expires within 6 months') : ''}</span> : null },
            { label: 'Issuing country', value: c.passportCountry },
          ]} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Emergency contact & relationship" />
        <CardBody>
          <DetailList items={[
            { label: 'Emergency contact', value: c.emergencyContactName },
            { label: 'Emergency phone', value: c.emergencyContactPhone },
            { label: 'Source', value: c.source ? SOURCE_LABEL[c.source] ?? c.source : null },
            { label: 'Assigned to', value: nameOf(c.assignedToId) },
            { label: 'Customer since', value: fmtDate(c.createdAt) },
            { label: 'Last updated', value: fmtDateTime(c.updatedAt) },
            { label: 'Tags', value: c.tags?.length ? <span className="flex flex-wrap gap-1">{c.tags.map((t: string) => <Badge key={t} tone="brand">{t}</Badge>)}</span> : null },
          ]} />
          {c.notes && <><div className="mt-4 text-xs text-muted">Notes</div><p className="mt-0.5 whitespace-pre-line text-sm text-ink">{c.notes}</p></>}
        </CardBody>
      </Card>
    </div>
  );
}

// ───────────────────────── Bookings & services ─────────────────────────

function BookingsTab({ c }: { c: any }) {
  const navigate = useNavigate();
  const can = useCan();
  const tripName = (id: string | null) => c.trips.find((t: any) => t.id === id);
  const qColumns: Column<any>[] = [
    { key: 'n', header: 'Quotation', cell: (q) => <div><Link to={`/quotations/${q.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:text-brand-700 hover:underline">{q.title || q.number}</Link><div className="text-xs text-muted">{q.number}</div></div> },
    { key: 'd', header: 'Created', hideOnMobile: true, cell: (q) => fmtDate(q.createdAt) },
    { key: 's', header: 'Status', cell: (q) => <StatusBadge status={q.status} /> },
    { key: 't', header: 'Total', align: 'right', cell: (q) => <Money value={q.total} currency={q.currency} /> },
  ];
  const eColumns: Column<any>[] = [
    { key: 'n', header: 'Enquiry', cell: (e) => <div><Link to={`/enquiries/${e.id}`} onClick={(ev) => ev.stopPropagation()} className="font-medium text-ink hover:text-brand-700 hover:underline">{e.title}</Link><div className="text-xs text-muted">{e.reference} · {SERVICE_LABEL[e.serviceType]} · {SOURCE_LABEL[e.source] ?? e.source}</div></div> },
    { key: 'dest', header: 'Destination', hideOnMobile: true, cell: (e) => e.destination ?? <span className="text-faint">—</span> },
    { key: 'travel', header: 'Travel date', hideOnMobile: true, cell: (e) => fmtDate(e.travelDate) },
    { key: 's', header: 'Stage', cell: (e) => <StatusBadge status={e.stage} label={STAGE_LABEL[e.stage]} /> },
  ];
  const bookingsWithTrip = c.bookings.map((b: any) => ({ ...b, customerId: c.id, title: b.title || undefined, _trip: tripName(b.tripId) }));
  return (
    <div className="space-y-5">
      {c.trips.length > 0 && (
        <Card>
          <CardHeader title="Trips" description="Multi-service journeys grouping several bookings." />
          <ul className="divide-y divide-line">
            {c.trips.map((t: any) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                <div>
                  <Link to={`/trips/${t.id}`} className="text-sm font-medium text-ink hover:text-brand-700 hover:underline">{t.name}</Link>
                  <div className="text-xs text-muted">{t.reference}{t.destination ? ` · ${t.destination}` : ''}</div>
                </div>
                <div className="text-xs text-muted">{t.startDate ? fmtDate(t.startDate) : 'Dates not set'} · {c.bookings.filter((b: any) => b.tripId === t.id).length} bookings</div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <CardHeader title="Bookings" actions={can('bookings.manage') && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => navigate(`/bookings/new?customerId=${c.id}`)}>New booking</Button>} />
        <BookingRows bookings={bookingsWithTrip} customerId={c.id} />
      </Card>
      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader title="Quotations" actions={can('quotations.manage') && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => navigate(`/quotations/new?customerId=${c.id}`)}>New quotation</Button>} />
          <DataTable columns={qColumns} rows={c.quotations} rowKey={(q) => q.id} onRowClick={(q) => navigate(`/quotations/${q.id}`)}
            empty={<EmptyState icon={<FileText className="size-5" />} title="No quotations" description="Prepare a quotation to send prices to this customer." />} />
        </Card>
        <Card>
          <CardHeader title="Enquiries" actions={can('enquiries.manage') && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => navigate(`/enquiries?new=1&customerId=${c.id}`)}>New enquiry</Button>} />
          <DataTable columns={eColumns} rows={c.enquiries} rowKey={(e) => e.id} onRowClick={(e) => navigate(`/enquiries/${e.id}`)}
            empty={<EmptyState icon={<MessageSquare className="size-5" />} title="No enquiries" description="Log a new enquiry when the customer asks about travel." />} />
        </Card>
      </div>
    </div>
  );
}

// ───────────────────────── Payments ─────────────────────────

function PaymentsTab({ c, onPay, onRefund }: { c: any; onPay: () => void; onRefund: () => void }) {
  const navigate = useNavigate();
  const can = useCan();
  const bookingRef = (id: string | null) => c.bookings.find((b: any) => b.id === id)?.reference;
  const iColumns: Column<any>[] = [
    { key: 'n', header: 'Invoice', cell: (i) => <div><Link to={`/finance/invoices/${i.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:text-brand-700 hover:underline">{i.number}</Link>{i.bookingId && <div className="text-xs text-muted">{bookingRef(i.bookingId) ?? 'Booking'}</div>}</div> },
    { key: 'due', header: 'Due', hideOnMobile: true, cell: (i) => <span className={['ISSUED', 'PARTIALLY_PAID'].includes(i.status) && i.dueDate && new Date(i.dueDate) < new Date() ? 'font-medium text-bad' : ''}>{fmtDate(i.dueDate)}</span> },
    { key: 's', header: 'Status', cell: (i) => <StatusBadge status={i.status} /> },
    { key: 't', header: 'Total', align: 'right', cell: (i) => <Money value={i.total} currency={i.currency} /> },
    { key: 'b', header: 'Balance', align: 'right', cell: (i) => <Money value={i.balance} currency={i.currency} className={Number(i.balance) > 0 && ['ISSUED', 'PARTIALLY_PAID'].includes(i.status) ? 'font-medium text-bad' : 'text-muted'} /> },
  ];
  const pColumns: Column<any>[] = [
    { key: 'n', header: 'Receipt', cell: (p) => <div><Link to={`/finance/payments/${p.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:text-brand-700 hover:underline">{p.number}</Link>{p.reference && <div className="text-xs text-muted">Ref: {p.reference}</div>}</div> },
    { key: 'd', header: 'Received', cell: (p) => fmtDate(p.receivedAt) },
    { key: 'm', header: 'Method', hideOnMobile: true, cell: (p) => METHOD_LABEL[p.method] ?? sentence(p.method) },
    { key: 's', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
    { key: 'a', header: 'Amount', align: 'right', cell: (p) => <Money value={p.amount} currency={p.currency} className={p.status === 'REVERSED' ? 'line-through text-muted' : 'font-medium'} /> },
  ];
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Invoices" description="Open the invoice to issue, send a payment link or void it." />
        <DataTable columns={iColumns} rows={c.invoices} rowKey={(i) => i.id} onRowClick={(i) => navigate(`/finance/invoices/${i.id}`)}
          empty={<EmptyState icon={<FileText className="size-5" />} title="No invoices" description="Invoices are raised from a booking." />} />
      </Card>
      <Card>
        <CardHeader title="Payments received"
          actions={can('finance.manage') && <>
            <Button size="sm" icon={<RotateCcw className="size-4" />} onClick={onRefund}>Request refund</Button>
            <Button size="sm" variant="primary" icon={<CreditCard className="size-4" />} onClick={onPay}>Record payment</Button>
          </>} />
        <DataTable columns={pColumns} rows={c.payments} rowKey={(p) => p.id} onRowClick={(p) => navigate(`/finance/payments/${p.id}`)}
          empty={<EmptyState icon={<CreditCard className="size-5" />} title="No payments recorded" description="Record a bank transfer, cash or POS payment when the customer pays." />} />
      </Card>
    </div>
  );
}

// ───────────────────────── Communications ─────────────────────────

function CommunicationsTab({ c, onCompose }: { c: any; onCompose: () => void }) {
  const can = useCan();
  const [retrying, setRetrying] = useState<string | null>(null);
  const retry = useAction((id: string) => post(`/communications/${id}/retry`), {
    success: 'Message queued to send again', invalidate: ['/customers', '/communications'], onSuccess: () => setRetrying(null),
    onError: () => { setRetrying(null); },
  });
  const statusTime = (m: any) => m.readAt ?? m.deliveredAt ?? m.sentAt ?? m.queuedAt;
  return (
    <Card>
      <CardHeader title="Communication history" description="Emails and SMS sent to this customer. Status is exactly what the provider reported."
        actions={can('communications.send') && <Button size="sm" variant="primary" icon={<Send className="size-4" />} onClick={onCompose}>Send message</Button>} />
      {c.communications.length ? (
        <ul className="divide-y divide-line">
          {c.communications.map((m: any) => (
            <li key={m.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-start">
              <div className="flex shrink-0 items-center gap-2 sm:w-40">
                <span className={cx('flex size-8 items-center justify-center rounded-full', m.channel === 'EMAIL' ? 'bg-info-bg text-info' : 'bg-brand-50 text-brand-700')}>
                  {m.channel === 'EMAIL' ? <Mail className="size-4" /> : <MessageSquare className="size-4" />}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-ink">{m.channel === 'EMAIL' ? 'Email' : m.channel === 'SMS' ? 'SMS' : sentence(m.channel)}</div>
                  <div className="truncate text-xs text-muted" title={m.recipient}>{m.recipient}</div>
                </div>
              </div>
              <div className="min-w-0 flex-1">
                {m.subject && <div className="truncate text-sm font-medium text-ink">{m.subject}</div>}
                <p className="line-clamp-2 text-sm text-body">{m.body}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  {m.event && <Badge>{m.event === 'custom' ? 'Custom message' : m.event}</Badge>}
                  <span title={fmtDateTime(statusTime(m))}>{fmtDateTime(m.queuedAt)}</span>
                  {m.attempts > 1 && <span>{m.attempts} attempts</span>}
                </div>
                {m.status === 'FAILED' && m.error && <div className="mt-1 text-xs text-bad">Failed: {m.error}</div>}
              </div>
              <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end">
                <StatusBadge status={m.status} />
                {m.status === 'FAILED' && can('communications.send') && (
                  <Button size="sm" variant="ghost" icon={<RefreshCcw className="size-3.5" />} loading={retry.isPending && retrying === m.id}
                    onClick={() => { setRetrying(m.id); retry.mutate(m.id); }}>Retry</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<Mail className="size-5" />} title="No messages yet" description="Automatic updates (invoices, receipts, tickets) and messages you send will appear here."
          action={can('communications.send') && <Button size="sm" onClick={onCompose}>Send a message</Button>} />
      )}
    </Card>
  );
}

function ComposeModal({ customer, onClose }: { customer: any; onClose: () => void }) {
  const [channels, setChannels] = useState<{ EMAIL: boolean; SMS: boolean }>({ EMAIL: !!customer.email, SMS: !customer.email && !!customer.phone });
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [bookingId, setBookingId] = useState('');
  const send = useAction(
    () => post<any[]>('/communications', {
      customerId: customer.id, bookingId: bookingId || null, channels: (Object.keys(channels) as ('EMAIL' | 'SMS')[]).filter((k) => channels[k]),
      subject: channels.EMAIL ? subject.trim() || undefined : undefined, body: body.trim(),
    }),
    { success: (r) => `${r.length} message${r.length === 1 ? '' : 's'} queued — status will update when the provider confirms`, invalidate: ['/customers', '/communications'], onSuccess: onClose },
  );
  const selected = channels.EMAIL || channels.SMS;
  const smsLen = body.length;
  return (
    <Modal open onClose={onClose} title={`Message ${personName(customer)}`} description="Sent from your agency's email and SMS settings."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={<Send className="size-4" />} loading={send.isPending} disabled={!selected || !body.trim() || (channels.EMAIL && !subject.trim())} onClick={() => send.mutate(undefined)}>Send</Button></>}>
      <div className="space-y-4">
        <Field label="Send by">
          <div className="flex flex-wrap gap-4">
            <Checkbox label="Email" description={customer.email ?? 'No email on file'} disabled={!customer.email} checked={channels.EMAIL} onChange={(e) => setChannels({ ...channels, EMAIL: e.target.checked })} />
            <Checkbox label="SMS" description={customer.phone ?? 'No phone on file'} disabled={!customer.phone} checked={channels.SMS} onChange={(e) => setChannels({ ...channels, SMS: e.target.checked })} />
          </div>
        </Field>
        {!customer.email && !customer.phone && <Alert tone="warn">This customer has no email or phone number. Edit the profile to add contact details.</Alert>}
        {customer.bookings.length > 0 && (
          <Field label="About booking" hint="Optional — links the message to the booking timeline">
            <Select value={bookingId} onChange={(e) => setBookingId(e.target.value)} placeholder="Not about a specific booking"
              options={customer.bookings.map((b: any) => ({ value: b.id, label: `${b.reference}${b.title ? ` · ${b.title}` : ''}` }))} />
          </Field>
        )}
        {channels.EMAIL && <Field label="Email subject" required><Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} /></Field>}
        <Field label="Message" required hint={channels.SMS ? `${smsLen} characters${smsLen > 160 ? ` · ${Math.ceil(smsLen / 153)} SMS parts` : ''}` : undefined}>
          <Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} />
        </Field>
      </div>
    </Modal>
  );
}

// ───────────────────────── Notes & interactions ─────────────────────────

function NotesTab({ c }: { c: any }) {
  const can = useCan();
  const { nameOf } = useMembers();
  const [type, setType] = useState('NOTE');
  const [body, setBody] = useState('');
  const add = useAction(() => post(`/customers/${c.id}/interactions`, { type, body: body.trim() }), {
    success: 'Saved to the customer timeline', invalidate: ['/customers'], onSuccess: () => { setBody(''); setType('NOTE'); },
  });
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      {can('customers.manage') && (
        <Card className="lg:order-2 lg:self-start">
          <CardHeader title="Record an interaction" />
          <CardBody>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (body.trim()) add.mutate(undefined); }}>
              <Field label="Type"><Select value={type} onChange={(e) => setType(e.target.value)} options={INTERACTION_TYPES} /></Field>
              <Field label="Details" required><Textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What was discussed or agreed?" maxLength={5000} /></Field>
              <Button type="submit" variant="primary" className="w-full" icon={<StickyNote className="size-4" />} loading={add.isPending} disabled={!body.trim()}>Save</Button>
            </form>
          </CardBody>
        </Card>
      )}
      <Card className={can('customers.manage') ? 'lg:col-span-2' : 'lg:col-span-3'}>
        <CardHeader title="Timeline" description="Calls, meetings, WhatsApp chats and notes about this customer." />
        {c.interactions.length ? (
          <ol className="divide-y divide-line">
            {c.interactions.map((i: any) => (
              <li key={i.id} className="flex gap-3 px-5 py-3">
                <Avatar name={nameOf(i.createdById)} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="font-medium text-ink">{nameOf(i.createdById)}</span>
                    <Badge>{interactionLabel(i.type)}</Badge>
                    <span title={fmtDateTime(i.createdAt)}>{relative(i.createdAt)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm text-body">{i.body}</p>
                </div>
              </li>
            ))}
          </ol>
        ) : <EmptyState icon={<StickyNote className="size-5" />} title="No interactions yet" description="Record calls, meetings and WhatsApp conversations so the whole team has context." />}
      </Card>
    </div>
  );
}

// ───────────────────────── Tasks & activity ─────────────────────────

function ActivityTab({ c }: { c: any }) {
  const { nameOf } = useMembers();
  const tasks = useMemo(() => c.tasks, [c.tasks]);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader title="Tasks" description="Follow-ups for this customer and their bookings." actions={<Link to="/tasks" className="text-xs font-medium text-brand-700 hover:underline">All tasks</Link>} />
        {tasks.length ? (
          <ul className="divide-y divide-line">
            {tasks.map((t: any) => {
              const overdue = t.status !== 'DONE' && t.status !== 'CANCELLED' && t.dueAt && new Date(t.dueAt) < new Date();
              return (
                <li key={t.id} className="flex items-start justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <div className={cx('text-sm font-medium', t.status === 'DONE' ? 'text-muted line-through' : 'text-ink')}>{t.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <span>{nameOf(t.assignedToId)}</span>
                      {t.dueAt && <span className={cx('inline-flex items-center gap-1', overdue && 'font-medium text-bad')}><CalendarClock className="size-3" /> {overdue ? 'Overdue · ' : ''}{fmtDateTime(t.dueAt)}</span>}
                      {t.bookingId && <Link to={`/bookings/${t.bookingId}`} className="text-brand-700 hover:underline">{c.bookings.find((b: any) => b.id === t.bookingId)?.reference ?? 'Booking'}</Link>}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <StatusBadge status={t.status} />
                    {t.priority && t.priority !== 'MEDIUM' && <span className="text-xs text-muted">{sentence(t.priority)} priority</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <EmptyState title="No tasks" description="Tasks created for this customer or their bookings will show here." />}
      </Card>
      <Card>
        <CardHeader title="Activity log" description="Changes to this customer profile." />
        {c.activity.length ? (
          <ol className="divide-y divide-line">
            {c.activity.map((a: any) => (
              <li key={a.id} className="px-5 py-3">
                <div className="text-sm text-ink">{a.summary}</div>
                <div className="mt-0.5 text-xs text-muted">{a.actorType === 'SYSTEM' ? 'System' : nameOf(a.actorId)} · <span title={fmtDateTime(a.createdAt)}>{relative(a.createdAt)}</span></div>
              </li>
            ))}
          </ol>
        ) : <EmptyState title="No activity recorded" description="Edits, archiving and messages sent will be logged here." />}
      </Card>
    </div>
  );
}
