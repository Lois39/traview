import { Check, FilePlus2, Mail, Pencil, Phone, Plane } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Alert, Badge, Button, Card, CardBody, CardHeader, DetailList, EmptyState, ErrorState, Loading, Money, PageHeader, Select, StatusBadge, cx } from '@/components/ui';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, personName, relative, SERVICE_LABEL, STAGE_LABEL } from '@/lib/format';
import { useApi, useMembers } from '@/lib/hooks';
import { EnquiryModal, isFollowUpOverdue, OPEN_STAGES, SourceBadge, STAGE_OPTIONS, StageBadge, useStageChange } from './shared';

export default function EnquiryDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const can = useCan();
  const { nameOf } = useMembers();
  const { data: e, isLoading, error, refetch } = useApi<any>(id ? `/enquiries/${id}` : null);
  const { change, dialog, pending } = useStageChange();
  const [editOpen, setEditOpen] = useState(false);

  if (isLoading) return <Loading label="Loading enquiry…" />;
  if (error || !e) return <ErrorState error={error ?? new Error('Enquiry not found')} onRetry={() => refetch()} />;

  const canManage = can('enquiries.manage');
  const closed = e.stage === 'CONVERTED' || e.stage === 'LOST';
  const overdue = isFollowUpOverdue(e);
  const quoteUrl = `/quotations/new?enquiryId=${e.id}&customerId=${e.customerId}`;
  const stageIdx = (OPEN_STAGES as readonly string[]).indexOf(e.stage);

  return (
    <div>
      <PageHeader
        back={{ to: '/enquiries', label: 'Enquiry pipeline' }}
        title={<span className="flex flex-wrap items-center gap-2">{e.title} <StageBadge stage={e.stage} /></span>}
        description={<span className="flex flex-wrap items-center gap-2">{e.reference} · <SourceBadge source={e.source} /> · {SERVICE_LABEL[e.serviceType] ?? e.serviceType} · created {relative(e.createdAt)}</span>}
        actions={<>
          {canManage && <Button icon={<Pencil className="size-4" />} onClick={() => setEditOpen(true)}>Edit</Button>}
          {can('quotations.manage') && !closed && <Button variant="primary" icon={<FilePlus2 className="size-4" />} onClick={() => navigate(quoteUrl)}>Create quotation</Button>}
        </>}
      />

      {/* Stage progress */}
      <Card className="mb-5">
        <CardBody className="flex flex-col gap-4 lg:flex-row lg:items-center">
          <ol className="flex flex-1 flex-wrap items-center gap-y-2" aria-label="Pipeline progress">
            {OPEN_STAGES.map((s, i) => {
              const done = e.stage === 'CONVERTED' || (stageIdx >= 0 && i < stageIdx);
              const current = s === e.stage;
              return (
                <li key={s} className="flex items-center">
                  <span className={cx('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
                    current ? 'bg-brand-600 text-white' : done ? 'bg-brand-50 text-brand-700' : 'bg-subtle text-muted')} aria-current={current ? 'step' : undefined}>
                    {done && <Check className="size-3" />}{STAGE_LABEL[s]}
                  </span>
                  {i < OPEN_STAGES.length - 1 && <span className="mx-1 h-px w-3 bg-line-strong" />}
                </li>
              );
            })}
          </ol>
          {canManage && (
            <div className="flex items-center gap-2">
              <label htmlFor="enq-stage" className="text-xs font-medium text-muted">Move to</label>
              <Select id="enq-stage" className="w-56" value={e.stage} disabled={pending} onChange={(ev) => change(e, ev.target.value)} options={STAGE_OPTIONS} />
            </div>
          )}
        </CardBody>
      </Card>

      {e.stage === 'LOST' && <Alert tone="warn" className="mb-5" title="Marked as lost">{e.lostReason ?? 'No reason recorded.'}</Alert>}
      {e.stage === 'CONVERTED' && <Alert tone="ok" className="mb-5" title="Converted to booking">This enquiry became {e.bookings.length} booking{e.bookings.length === 1 ? '' : 's'}.{e.tripId && <> <Link className="font-medium underline" to={`/trips/${e.tripId}`}>View trip</Link></>}</Alert>}
      {overdue && <Alert tone="bad" className="mb-5" title="Follow-up overdue">The follow-up was due {relative(e.followUpAt)} ({fmtDateTime(e.followUpAt)}). Contact the customer and update the stage or next follow-up date.</Alert>}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="Enquiry details" />
            <CardBody>
              <DetailList items={[
                { label: 'Service', value: SERVICE_LABEL[e.serviceType] ?? e.serviceType },
                { label: 'Destination', value: e.destination },
                { label: 'Travel date', value: e.travelDate ? fmtDate(e.travelDate) : null },
                { label: 'Return date', value: e.returnDate ? fmtDate(e.returnDate) : null },
                { label: 'Travellers', value: e.travellers },
                { label: 'Budget', value: e.budgetAmount ? <Money value={e.budgetAmount} currency={e.budgetCurrency ?? 'NGN'} /> : null },
                { label: 'Assigned to', value: nameOf(e.assignedToId) },
                { label: 'Next follow-up', value: e.followUpAt && !closed ? <span className={overdue ? 'font-medium text-bad' : ''}>{fmtDateTime(e.followUpAt)} ({relative(e.followUpAt)})</span> : null },
                { label: 'In this stage since', value: fmtDateTime(e.stageChangedAt) },
                { label: 'Created', value: fmtDateTime(e.createdAt) },
              ]} />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Requirements" />
            <CardBody>
              {e.requirements ? <p className="whitespace-pre-line text-sm text-body">{e.requirements}</p>
                : <p className="text-sm text-muted">No requirements recorded yet.{canManage && <> <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setEditOpen(true)}>Add requirements</button></>}</p>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Quotations" description="Prices prepared for this enquiry."
              actions={can('quotations.manage') && !closed && <Button size="sm" icon={<FilePlus2 className="size-4" />} onClick={() => navigate(quoteUrl)}>Create quotation</Button>} />
            {e.quotations.length ? (
              <ul className="divide-y divide-line">
                {e.quotations.map((q: any) => (
                  <li key={q.id}>
                    <Link to={`/quotations/${q.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-subtle/60">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-ink">{q.title || q.number}</div>
                        <div className="text-xs text-muted">{q.number} · {q.items?.length ?? 0} item{q.items?.length === 1 ? '' : 's'}{q.validUntil ? ` · valid until ${fmtDate(q.validUntil)}` : ''}</div>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusBadge status={q.status} />
                        <Money value={q.total} currency={q.currency} className="font-medium" />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={<FilePlus2 className="size-5" />} title="No quotation yet" description="Once you have the requirements, prepare a quotation to send to the customer."
                action={can('quotations.manage') && !closed && <Button size="sm" variant="primary" onClick={() => navigate(quoteUrl)}>Create quotation</Button>} />
            )}
          </Card>

          <Card>
            <CardHeader title="Bookings from this enquiry" />
            {e.bookings.length ? (
              <ul className="divide-y divide-line">
                {e.bookings.map((b: any) => (
                  <li key={b.id}>
                    <Link to={`/bookings/${b.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-subtle/60">
                      <span className="flex min-w-0 items-center gap-2"><Plane className="size-4 shrink-0 text-faint" /><span className="truncate text-sm font-medium text-ink">{b.title || b.reference}</span></span>
                      <span className="text-xs text-muted">{b.reference} · {SERVICE_LABEL[b.serviceType]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <CardBody><p className="text-sm text-muted">No bookings yet. Convert an accepted quotation to create them.</p></CardBody>}
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Customer" actions={<Link to={`/customers/${e.customer.id}`} className="text-xs font-medium text-brand-700 hover:underline">Open profile</Link>} />
            <CardBody className="space-y-2 text-sm">
              <div className="font-medium text-ink">{personName(e.customer)}</div>
              {e.customer.phone && <a href={`tel:${e.customer.phone}`} className="flex items-center gap-2 text-body hover:text-ink"><Phone className="size-4 text-faint" /> {e.customer.phone}</a>}
              {e.customer.email && <a href={`mailto:${e.customer.email}`} className="flex items-center gap-2 break-all text-body hover:text-ink"><Mail className="size-4 text-faint" /> {e.customer.email}</a>}
              {e.customer.tags?.length > 0 && <div className="flex flex-wrap gap-1 pt-1">{e.customer.tags.map((t: string) => <Badge key={t} tone="brand">{t}</Badge>)}</div>}
            </CardBody>
          </Card>
        </div>
      </div>

      {dialog}
      {canManage && <EnquiryModal open={editOpen} onClose={() => setEditOpen(false)} enquiry={e} />}
    </div>
  );
}
