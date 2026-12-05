import { ArrowRightLeft, CheckCircle2, Download, Lock, MoreHorizontal, Pencil, Plane, Printer, Send, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { MemberSelect } from '@/components/pickers';
import { Alert, Button, Card, CardBody, CardHeader, Checkbox, ConfirmDialog, ErrorState, Field, IconButton, Input, Loading, Menu, MenuItem, Metric, Modal, Money, PageHeader, StatusBadge, cx } from '@/components/ui';
import { post } from '@/lib/api';
import { useAuth, useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, personName, SERVICE_LABEL, STAGE_LABEL } from '@/lib/format';
import { useAction, useApi, useMembers } from '@/lib/hooks';
import { isExpiredDate, ITEM_DETAIL_LABELS, QUOTE_STATUS_LABEL } from './shared';

const INVALIDATE = ['/quotations', '/enquiries', '/customers', '/dashboard', '/issues', '/communications', '/bookings', '/trips'];

export default function QuotationDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const can = useCan();
  const agency = useAuth((s) => s.me?.agency);
  const { nameOf } = useMembers();
  const { data: q, isLoading, error, refetch } = useApi<any>(id ? `/quotations/${id}` : null);

  const [sendOpen, setSendOpen] = useState(false);
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const accept = useAction(() => post(`/quotations/${id}/accept`), { success: 'Marked as accepted', invalidate: INVALIDATE, onSuccess: () => setAcceptOpen(false) });
  const reject = useAction((reason: string) => post(`/quotations/${id}/reject`, { reason }), { success: 'Marked as rejected', invalidate: INVALIDATE, onSuccess: () => setRejectOpen(false) });

  if (isLoading) return <Loading label="Loading quotation…" />;
  if (error || !q) return <ErrorState error={error ?? new Error('Quotation not found')} onRetry={() => refetch()} />;

  const open = ['DRAFT', 'SENT'].includes(q.status);
  const manage = can('quotations.manage');
  const converted = q.bookings.length > 0;
  const canConvert = can('bookings.manage') && !converted && !['REJECTED', 'EXPIRED'].includes(q.status);
  const lapsed = isExpiredDate(q);
  const marginNum = Number(q.estimatedMargin);
  const marginPct = Number(q.total) > 0 ? (marginNum / Number(q.total)) * 100 : null;
  const hasCost = Number(q.estimatedCost) > 0;

  const downloadPdf = async () => {
    const w = window.open('', '_blank');
    setPdfBusy(true);
    try {
      const r = await post<{ url: string }>(`/documents/generate/quotation/${q.id}`);
      if (w) w.location.href = r.url; else window.open(r.url, '_blank');
    } catch (e) {
      w?.close();
      toast.error((e as Error).message);
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        back={{ to: q.enquiry ? `/enquiries/${q.enquiry.id}` : '/quotations', label: q.enquiry ? 'Back to enquiry' : 'Quotations' }}
        title={<span className="flex flex-wrap items-center gap-2">{q.title || `Quotation ${q.number}`} <StatusBadge status={q.status} label={QUOTE_STATUS_LABEL[q.status]} /></span>}
        description={<>{q.number} · <Link to={`/customers/${q.customer.id}`} className="hover:text-ink hover:underline">{personName(q.customer)}</Link> · <Money value={q.total} currency={q.currency} /></>}
        actions={<>
          {canConvert && <Button variant="primary" icon={<ArrowRightLeft className="size-4" />} onClick={() => setConvertOpen(true)}>Convert to booking</Button>}
          {manage && open && <Button variant={canConvert ? 'secondary' : 'primary'} icon={<Send className="size-4" />} onClick={() => setSendOpen(true)}>{q.status === 'SENT' ? 'Resend' : 'Send to customer'}</Button>}
          {can('documents.view') && <Button icon={<Download className="size-4" />} loading={pdfBusy} onClick={downloadPdf}>Download PDF</Button>}
          <Menu trigger={<IconButton label="More actions" className="border border-line-strong bg-surface"><MoreHorizontal className="size-4" /></IconButton>}>
            {manage && open && <MenuItem icon={<Pencil className="size-4" />} onClick={() => navigate(`/quotations/${q.id}/edit`)}>Edit</MenuItem>}
            {manage && open && <MenuItem icon={<CheckCircle2 className="size-4" />} onClick={() => setAcceptOpen(true)}>Mark accepted</MenuItem>}
            {manage && open && <MenuItem danger icon={<XCircle className="size-4" />} onClick={() => setRejectOpen(true)}>Mark rejected</MenuItem>}
            <MenuItem icon={<Printer className="size-4" />} onClick={() => window.print()}>Print</MenuItem>
          </Menu>
        </>}
      />

      <div className="space-y-3 print:hidden">
        {q.status === 'ACCEPTED' && !converted && <Alert tone="warn" className="mb-4" title="Accepted — no booking yet" action={canConvert && <Button size="sm" variant="primary" onClick={() => setConvertOpen(true)}>Convert now</Button>}>The customer accepted this quotation. Convert it to a booking so work and invoicing can start.</Alert>}
        {q.status === 'REJECTED' && <Alert tone="bad" className="mb-4" title="Rejected by customer">{q.rejectionReason ?? 'No reason recorded.'}</Alert>}
        {lapsed && <Alert tone="warn" className="mb-4" title="Validity period has passed">This quotation was valid until {fmtDate(q.validUntil)}. Confirm prices are still available before converting, or edit it with a new date.</Alert>}
      </div>

      <div className="grid gap-5 xl:grid-cols-[1fr_20rem]">
        {/* Customer-facing preview */}
        <Card className="overflow-hidden print:border-0 print:shadow-none">
          <div className="h-1.5" style={{ backgroundColor: agency?.brandColor || undefined }} aria-hidden />
          <div className="px-6 py-6 sm:px-10 sm:py-8">
            <div className="flex flex-wrap items-start justify-between gap-6">
              <div>
                <div className="text-lg font-semibold text-ink">{agency?.name}</div>
                <div className="mt-0.5 text-xs uppercase tracking-widest text-muted">Quotation</div>
              </div>
              <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-right text-sm">
                <dt className="text-muted">Number</dt><dd className="font-medium text-ink">{q.number}</dd>
                <dt className="text-muted">Date</dt><dd className="text-ink">{fmtDate(q.createdAt)}</dd>
                <dt className="text-muted">Valid until</dt><dd className={cx(lapsed ? 'text-bad' : 'text-ink')}>{fmtDate(q.validUntil)}</dd>
              </dl>
            </div>

            <div className="mt-8 grid gap-6 sm:grid-cols-2">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-muted">Prepared for</div>
                <div className="mt-1 text-sm font-medium text-ink">{personName(q.customer)}</div>
                {q.customer.type === 'CORPORATE' && <div className="text-sm text-body">Attn: {q.customer.firstName} {q.customer.lastName}</div>}
                {q.customer.email && <div className="text-sm text-body">{q.customer.email}</div>}
                {q.customer.phone && <div className="text-sm text-body">{q.customer.phone}</div>}
                {(q.customer.address || q.customer.city) && <div className="text-sm text-body">{[q.customer.address, q.customer.city].filter(Boolean).join(', ')}</div>}
              </div>
              {q.title && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted">For</div>
                  <div className="mt-1 text-sm text-ink">{q.title}</div>
                  {q.enquiry?.travelDate && <div className="text-sm text-body">Travel {fmtDate(q.enquiry.travelDate)}{q.enquiry.returnDate ? ` – ${fmtDate(q.enquiry.returnDate)}` : ''}</div>}
                </div>
              )}
            </div>

            <div className="mt-8 overflow-x-auto scroll-thin">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="border-b-2 border-ink/80 text-left text-xs font-semibold uppercase tracking-wide text-muted">
                    <th className="py-2 pr-3">Description</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Unit price</th>
                    <th className="py-2 pl-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {q.items.map((i: any) => {
                    const det = Object.entries(i.details ?? {}).filter(([k, v]) => k !== 'packageId' && v !== '' && v != null);
                    return (
                      <tr key={i.id} className="border-b border-line align-top">
                        <td className="py-3 pr-3">
                          <div className="font-medium text-ink">{i.description}</div>
                          <div className="text-xs text-muted">{SERVICE_LABEL[i.serviceType] ?? i.serviceType}{det.length ? ' · ' : ''}{det.map(([k, v]) => `${ITEM_DETAIL_LABELS[k] ?? k}: ${/Date$/.test(k) ? fmtDate(String(v)) : String(v)}`).join(' · ')}</div>
                        </td>
                        <td className="px-3 py-3 text-right tabular">{i.quantity}</td>
                        <td className="px-3 py-3 text-right"><Money value={i.unitPrice} currency={q.currency} /></td>
                        <td className="py-3 pl-3 text-right font-medium"><Money value={(Number(i.unitPrice) * i.quantity).toFixed(2)} currency={q.currency} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex justify-end">
              <div className="w-full max-w-xs">
                <Metric label="Subtotal" value={<Money value={q.subtotal} currency={q.currency} />} />
                {Number(q.discount) > 0 && <Metric label="Discount" value={<>−<Money value={q.discount} currency={q.currency} /></>} />}
                {Number(q.taxTotal) > 0 && <Metric label="Tax" value={<Money value={q.taxTotal} currency={q.currency} />} />}
                <div className="mt-1 flex items-baseline justify-between border-t-2 border-ink/80 pt-2">
                  <span className="text-sm font-semibold text-ink">Total</span>
                  <Money value={q.total} currency={q.currency} className="text-lg font-semibold text-ink" />
                </div>
              </div>
            </div>

            {(q.notes || q.terms) && (
              <div className="mt-8 grid gap-6 border-t border-line pt-6 sm:grid-cols-2">
                {q.notes && <div><div className="text-xs font-semibold uppercase tracking-wide text-muted">Notes</div><p className="mt-1 whitespace-pre-line text-sm text-body">{q.notes}</p></div>}
                {q.terms && <div><div className="text-xs font-semibold uppercase tracking-wide text-muted">Terms & conditions</div><p className="mt-1 whitespace-pre-line text-xs text-body">{q.terms}</p></div>}
              </div>
            )}
          </div>
        </Card>

        <aside className="space-y-5 print:hidden">
          <Card>
            <CardHeader title="Status" />
            <CardBody>
              <Metric label="Status" value={<StatusBadge status={q.status} label={QUOTE_STATUS_LABEL[q.status]} />} />
              <Metric label="Created" value={fmtDateTime(q.createdAt)} sub={q.createdById ? nameOf(q.createdById) : undefined} />
              <Metric label="Sent" value={q.sentAt ? fmtDateTime(q.sentAt) : 'Not sent yet'} tone={q.sentAt ? undefined : 'muted'} />
              {q.respondedAt && <Metric label={q.status === 'REJECTED' ? 'Rejected' : 'Accepted'} value={fmtDateTime(q.respondedAt)} />}
            </CardBody>
          </Card>

          {manage && (
            <Card className="border-dashed">
              <CardHeader title={<span className="inline-flex items-center gap-1.5"><Lock className="size-3.5" /> Estimated margin</span>} description="Internal — never shown to the customer" />
              <CardBody>
                <Metric label="Quoted total" value={<Money value={q.total} currency={q.currency} />} />
                <Metric label="Estimated cost" value={hasCost ? <Money value={q.estimatedCost} currency={q.currency} /> : 'Not entered'} tone={hasCost ? undefined : 'muted'} />
                <Metric label="Estimated margin" tone={!hasCost ? 'muted' : marginNum < 0 ? 'bad' : 'ok'}
                  value={hasCost ? <Money value={q.estimatedMargin} currency={q.currency} /> : 'Not calculable'}
                  sub={hasCost && marginPct !== null ? `${marginPct.toFixed(1)}%` : undefined} />
                {q.items.some((i: any) => i.unitCost == null) && hasCost && <p className="mt-2 text-xs text-warn">Some items have no estimated cost.</p>}
              </CardBody>
            </Card>
          )}

          {q.enquiry && (
            <Card>
              <CardHeader title="Enquiry" />
              <CardBody>
                <Link to={`/enquiries/${q.enquiry.id}`} className="text-sm font-medium text-brand-700 hover:underline">{q.enquiry.title}</Link>
                <div className="text-xs text-muted">{q.enquiry.reference} · {STAGE_LABEL[q.enquiry.stage] ?? q.enquiry.stage}</div>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader title="Bookings" />
            {converted ? (
              <ul className="divide-y divide-line">
                {q.bookings.map((b: any) => (
                  <li key={b.id}>
                    <Link to={`/bookings/${b.id}`} className="flex items-center gap-2 px-5 py-2.5 hover:bg-subtle/60">
                      <Plane className="size-4 shrink-0 text-faint" />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{b.title || b.reference}</span>
                      <span className="text-xs text-muted">{SERVICE_LABEL[b.serviceType]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <CardBody><p className="text-sm text-muted">Not converted yet.</p></CardBody>}
          </Card>
        </aside>
      </div>

      {sendOpen && <SendModal q={q} onClose={() => setSendOpen(false)} />}
      {convertOpen && <ConvertModal q={q} onClose={() => setConvertOpen(false)} />}
      <ConfirmDialog open={acceptOpen} onClose={() => setAcceptOpen(false)} loading={accept.isPending} title="Mark quotation as accepted?"
        description="Record that the customer accepted these prices. You can then convert it into a booking." confirmLabel="Mark accepted" onConfirm={() => accept.mutate(undefined)} />
      <ConfirmDialog open={rejectOpen} onClose={() => setRejectOpen(false)} loading={reject.isPending} title="Mark quotation as rejected?" tone="danger" reason
        reasonLabel="Why did the customer decline?" description="The linked enquiry will move to “Follow-up required”." confirmLabel="Mark rejected" onConfirm={(r) => reject.mutate(r)} />
    </div>
  );
}

function SendModal({ q, onClose }: { q: any; onClose: () => void }) {
  const [email, setEmail] = useState(!!q.customer.email);
  const [sms, setSms] = useState(false);
  const send = useAction(() => post<any>(`/quotations/${q.id}/send`, { channels: [...(email ? ['EMAIL'] : []), ...(sms ? ['SMS'] : [])] }), {
    success: (r) => (r?.communications?.length ? `Quotation queued for sending (${r.communications.length} message${r.communications.length === 1 ? '' : 's'})` : 'Marked as sent — no message was queued, check the customer contact details'),
    invalidate: INVALIDATE, onSuccess: onClose,
  });
  const none = !q.customer.email && !q.customer.phone;
  return (
    <Modal open onClose={onClose} title={`Send ${q.number}`} size="sm" description="The customer receives the quotation using your agency template."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={<Send className="size-4" />} loading={send.isPending} disabled={!email && !sms} onClick={() => send.mutate(undefined)}>Send</Button></>}>
      <div className="space-y-3">
        <Checkbox label="Email" description={q.customer.email ?? 'No email on file'} disabled={!q.customer.email} checked={email} onChange={(e) => setEmail(e.target.checked)} />
        <Checkbox label="SMS" description={q.customer.phone ?? 'No phone on file'} disabled={!q.customer.phone} checked={sms} onChange={(e) => setSms(e.target.checked)} />
        {none && <Alert tone="warn">This customer has no email or phone. <Link className="font-medium underline" to={`/customers/${q.customer.id}/edit`}>Add contact details</Link> first.</Alert>}
        <p className="text-xs text-muted">Delivery status appears on the customer's Communications tab exactly as the provider reports it.</p>
      </div>
    </Modal>
  );
}

function ConvertModal({ q, onClose }: { q: any; onClose: () => void }) {
  const navigate = useNavigate();
  const reporting = useAuth((s) => s.me?.agency?.reportingCurrency ?? 'NGN');
  const visaItem = q.items.find((i: any) => i.serviceType === 'VISA');
  const [assignedToId, setAssignee] = useState<string | null>(q.enquiry?.assignedToId ?? null);
  const [country, setCountry] = useState<string>(visaItem?.details?.country ?? q.enquiry?.destination ?? '');
  const [category, setCategory] = useState<string>(visaItem?.details?.category ?? 'Tourist');
  const [fxRate, setFxRate] = useState('');
  const foreign = q.currency !== reporting;
  const groups = [...new Set<string>(q.items.map((i: any) => i.serviceType))];

  const convert = useAction(
    () => post<any[]>(`/quotations/${q.id}/convert`, {
      assignedToId: assignedToId || null,
      ...(foreign ? { fxRate: Number(fxRate) } : {}),
      ...(visaItem ? { visa: { destinationCountry: country.trim(), visaCategory: category.trim() } } : {}),
    }),
    {
      success: (r) => `Created ${r.length} booking${r.length === 1 ? '' : 's'}: ${r.map((b) => b.reference).join(', ')}`,
      invalidate: INVALIDATE,
      onSuccess: (r) => {
        onClose();
        if (r.length > 1 && r[0]?.tripId) navigate(`/trips/${r[0].tripId}`);
        else if (r[0]) navigate(`/bookings/${r[0].id}`);
      },
    },
  );
  const invalid = (visaItem && (!country.trim() || !category.trim())) || (foreign && !(Number(fxRate) > 0));

  return (
    <Modal open onClose={onClose} title="Convert to booking" description={groups.length > 1 ? `This creates ${groups.length} bookings (${groups.map((g) => SERVICE_LABEL[g] ?? g).join(', ')}) grouped under one trip.` : 'This creates a booking with the quoted items and prices.'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={<ArrowRightLeft className="size-4" />} loading={convert.isPending} disabled={!!invalid} onClick={() => convert.mutate(undefined)}>Create booking{groups.length > 1 ? 's' : ''}</Button></>}>
      <div className="space-y-4">
        {q.status !== 'ACCEPTED' && <Alert tone="info">The quotation will be marked as accepted.</Alert>}
        <Field label="Assign booking to" hint="Defaults to the enquiry owner, or you"><MemberSelect value={assignedToId} onChange={setAssignee} placeholder="Default" /></Field>
        {visaItem && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Visa destination country" required><Input value={country} onChange={(e) => setCountry(e.target.value)} placeholder="e.g. United Kingdom" /></Field>
            <Field label="Visa category" required><Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Tourist" /></Field>
          </div>
        )}
        {foreign && (
          <Field label={`Exchange rate (1 ${q.currency} = ? ${reporting})`} required hint="The rate you will use for this booking — needed for reporting">
            <Input type="number" min={0} step="0.0001" value={fxRate} onChange={(e) => setFxRate(e.target.value)} placeholder="e.g. 1550" />
          </Field>
        )}
        <div className="rounded-lg bg-subtle px-3 py-2 text-sm">
          <Metric label="Booking value" value={<Money value={q.total} currency={q.currency} />} />
        </div>
      </div>
    </Modal>
  );
}
