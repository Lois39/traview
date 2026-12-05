import { ChevronDown, ChevronUp, Copy, Lock, Plus, Save, Send, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { CustomerPicker, type CustomerLite } from '@/components/pickers';
import { Alert, Button, Card, CardBody, CardHeader, ErrorState, Field, IconButton, Input, Loading, Metric, Money, PageHeader, Select, Textarea, cx } from '@/components/ui';
import { patch, post } from '@/lib/api';
import { useAuth, useCan } from '@/lib/auth';
import { CURRENCIES, fmtDate, SERVICE_LABEL, STAGE_LABEL, toDateInput } from '@/lib/format';
import { useApi, useInvalidate } from '@/lib/hooks';
import { fromMinor, toMinor } from './shared';

interface Item {
  key: string;
  serviceType: 'FLIGHT' | 'VISA' | 'TOUR' | 'OTHER';
  description: string; quantity: string; unitPrice: string; unitCost: string;
  details: Record<string, string>;
  showDetails: boolean;
}

const newKey = () => Math.random().toString(36).slice(2);
const blankItem = (serviceType: Item['serviceType'] = 'FLIGHT', quantity = '1'): Item => ({ key: newKey(), serviceType, description: '', quantity, unitPrice: '', unitCost: '', details: {}, showDetails: serviceType !== 'OTHER' });
const SERVICE_OPTIONS = Object.entries(SERVICE_LABEL).map(([value, label]) => ({ value, label }));
const CLASSES = ['Economy', 'Premium economy', 'Business', 'First'];
const VISA_TYPES = ['Tourist', 'Business', 'Student', 'Work', 'Transit', 'Family visit', 'Medical', 'Hajj / Umrah'];

export default function QuotationEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const customerId = params.get('customerId');
  const enquiryId = params.get('enquiryId');
  const existing = useApi<any>(id ? `/quotations/${id}` : null);
  const customer = useApi<any>(!id && customerId ? `/customers/${customerId}` : null);
  const enquiry = useApi<any>(!id && enquiryId ? `/enquiries/${enquiryId}` : null);

  const loading = existing.isLoading || customer.isLoading || enquiry.isLoading;
  const error = existing.error || customer.error || enquiry.error;
  if (loading) return <Loading label="Loading quotation…" />;
  if (error) return <ErrorState error={error} onRetry={() => { existing.refetch(); customer.refetch(); enquiry.refetch(); }} />;

  if (existing.data && !['DRAFT', 'SENT'].includes(existing.data.status)) {
    return (
      <div>
        <PageHeader back={{ to: `/quotations/${id}`, label: 'Back to quotation' }} title={`Quotation ${existing.data.number}`} />
        <Alert tone="warn" title="This quotation can no longer be edited">
          It has been {existing.data.status.toLowerCase()}. Create a new quotation if the customer needs revised prices.
        </Alert>
      </div>
    );
  }
  return <Editor key={existing.data?.id ?? 'new'} quotation={existing.data} initialCustomer={existing.data?.customer ?? customer.data ?? enquiry.data?.customer ?? null} enquiry={existing.data?.enquiry ?? enquiry.data ?? null} />;
}

function Editor({ quotation, initialCustomer, enquiry }: { quotation?: any; initialCustomer: CustomerLite | null; enquiry: any }) {
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const can = useCan();
  const agency = useAuth((s) => s.me?.agency);
  const currencies = agency?.supportedCurrencies?.length ? agency.supportedCurrencies : CURRENCIES;
  const editing = !!quotation;
  const showInternal = can('quotations.manage');

  const [customer, setCustomer] = useState<CustomerLite | null>(initialCustomer);
  const [enquiryId, setEnquiryId] = useState<string>(quotation?.enquiryId ?? enquiry?.id ?? '');
  const [title, setTitle] = useState<string>(quotation?.title ?? enquiry?.title ?? '');
  const [currency, setCurrency] = useState<string>(quotation?.currency ?? enquiry?.budgetCurrency ?? agency?.reportingCurrency ?? 'NGN');
  const [validUntil, setValidUntil] = useState<string>(toDateInput(quotation?.validUntil));
  const [discount, setDiscount] = useState<string>(quotation ? String(Number(quotation.discount) || '') : '');
  const [tax, setTax] = useState<string>(quotation ? String(Number(quotation.taxTotal) || '') : '');
  const [notes, setNotes] = useState<string>(quotation?.notes ?? '');
  const [terms, setTerms] = useState<string>(quotation?.terms ?? '');
  const travellers = enquiry?.travellers ? String(enquiry.travellers) : '1';
  const [items, setItems] = useState<Item[]>(() =>
    quotation?.items?.length
      ? quotation.items.map((i: any) => ({
          key: i.id, serviceType: i.serviceType, description: i.description, quantity: String(i.quantity), unitPrice: String(Number(i.unitPrice)),
          unitCost: i.unitCost != null ? String(Number(i.unitCost)) : '', details: Object.fromEntries(Object.entries(i.details ?? {}).map(([k, v]) => [k, String(v ?? '')])),
          showDetails: Object.keys(i.details ?? {}).length > 0,
        }))
      : [blankItem((enquiry?.serviceType as Item['serviceType']) ?? 'FLIGHT', travellers)],
  );
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState<'draft' | 'send' | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const enquiries = useApi<any>(customer && !editing ? '/enquiries' : null, { customerId: customer?.id, pageSize: 100 });
  const packages = useApi<any[]>(items.some((i) => i.serviceType === 'TOUR') ? '/tour-packages' : null, undefined, { staleTime: 60_000 });

  const updateItem = (key: string, patchItem: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patchItem } : i)));
  const setDetail = (key: string, k: string, v: string) => setItems((list) => list.map((i) => (i.key === key ? { ...i, details: { ...i.details, [k]: v } } : i)));
  const move = (idx: number, dir: -1 | 1) => setItems((list) => { const n = [...list]; const j = idx + dir; if (j < 0 || j >= n.length) return n; [n[idx], n[j]] = [n[j], n[idx]]; return n; });

  const choosePackage = (key: string, pkgId: string) => {
    const pkg = packages.data?.find((p) => p.id === pkgId);
    setItems((list) => list.map((i) => {
      if (i.key !== key) return i;
      if (!pkg) return { ...i, details: { ...i.details, packageId: '', packageName: '' } };
      return {
        ...i, description: i.description || `${pkg.name}${pkg.durationDays ? ` (${pkg.durationDays} days)` : ''}`,
        unitPrice: String(Number(pkg.pricePerPerson)), unitCost: pkg.costPerPerson != null ? String(Number(pkg.costPerPerson)) : i.unitCost,
        details: { ...i.details, packageId: pkg.id, packageName: pkg.name },
      };
    }));
    if (pkg && pkg.currency !== currency) toast.warning(`${pkg.name} is priced in ${pkg.currency}. Convert the price to ${currency} or change the quotation currency.`);
  };

  // Live totals in minor units (kobo) — the server recomputes and is the source of truth.
  const totals = useMemo(() => {
    let subtotal = 0, cost = 0, missingCost = false;
    for (const i of items) {
      const qty = Math.max(0, Math.floor(Number(i.quantity) || 0));
      subtotal += toMinor(i.unitPrice) * qty;
      if (i.unitCost === '') missingCost = true;
      cost += toMinor(i.unitCost) * qty;
    }
    const total = subtotal - toMinor(discount) + toMinor(tax);
    const margin = total - cost;
    return { subtotal, cost, total, margin, missingCost, marginPct: total > 0 ? (margin / total) * 100 : null };
  }, [items, discount, tax]);

  const itemErrors = (i: Item) => ({
    description: !i.description.trim() ? 'Required' : undefined,
    quantity: !(Number(i.quantity) >= 1 && Number.isInteger(Number(i.quantity))) ? 'Whole number ≥ 1' : undefined,
    unitPrice: i.unitPrice === '' || Number(i.unitPrice) < 0 ? 'Required' : undefined,
  });
  const invalid = !customer || !items.length || items.some((i) => Object.values(itemErrors(i)).some(Boolean)) || totals.total < 0;

  const save = async (andSend: boolean) => {
    setTouched(true);
    if (invalid) { toast.error(totals.total < 0 ? 'The discount is larger than the subtotal' : 'Please complete the highlighted fields'); return; }
    setSaving(andSend ? 'send' : 'draft'); setServerError(null);
    const body = {
      customerId: customer!.id, enquiryId: enquiryId || null, currency, validUntil: validUntil || null, title: title.trim() || null,
      notes: notes.trim() || null, terms: terms.trim() || null, discount: Number(discount || 0), taxTotal: Number(tax || 0),
      items: items.map((i) => ({
        serviceType: i.serviceType, description: i.description.trim(), quantity: Number(i.quantity), unitPrice: Number(i.unitPrice),
        unitCost: i.unitCost === '' ? null : Number(i.unitCost),
        details: Object.fromEntries(Object.entries(i.details).filter(([, v]) => v !== '' && v != null)),
      })),
    };
    try {
      const saved = editing ? await patch<any>(`/quotations/${quotation.id}`, body) : await post<any>('/quotations', body);
      invalidate('/quotations', '/enquiries', '/customers', '/dashboard', '/issues');
      if (andSend) {
        try {
          await post(`/quotations/${saved.id}/send`, { channels: ['EMAIL'] });
          invalidate('/quotations', '/enquiries', '/customers', '/communications');
          toast.success(`Quotation ${saved.number} saved and queued for sending`);
        } catch (e) {
          toast.error(`Saved, but not sent: ${(e as Error).message}`);
        }
      } else {
        toast.success(editing ? 'Quotation updated' : `Draft ${saved.number} saved`);
      }
      navigate(`/quotations/${saved.id}`);
    } catch (e) {
      setServerError((e as Error).message);
    } finally {
      setSaving(null);
    }
  };

  const openEnquiries = (enquiries.data?.items ?? []).filter((e: any) => !['CONVERTED', 'LOST'].includes(e.stage) || e.id === enquiryId);
  const back = editing ? `/quotations/${quotation.id}` : enquiry ? `/enquiries/${enquiry.id}` : '/quotations';

  return (
    <div>
      <PageHeader
        back={{ to: back, label: editing ? 'Back to quotation' : enquiry ? 'Back to enquiry' : 'Quotations' }}
        title={editing ? `Edit quotation ${quotation.number}` : 'New quotation'}
        description={editing && quotation.status === 'SENT' ? 'This quotation was already sent. Send it again after saving so the customer has the latest prices.' : 'Prices the customer will see. Internal costs are never shown on the customer document.'}
        actions={<>
          <Button onClick={() => navigate(back)}>Cancel</Button>
          <Button icon={<Save className="size-4" />} loading={saving === 'draft'} disabled={!!saving} onClick={() => save(false)}>{editing ? 'Save' : 'Save draft'}</Button>
          <Button variant="primary" icon={<Send className="size-4" />} loading={saving === 'send'} disabled={!!saving || !can('quotations.manage')} onClick={() => save(true)}>Save & send</Button>
        </>}
      />

      {serverError && <Alert tone="bad" className="mb-4" title="Could not save">{serverError}</Alert>}

      <div className="grid gap-5 xl:grid-cols-[1fr_21rem]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Customer & details" />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <Field label="Customer" required error={touched && !customer ? 'Choose a customer' : undefined}>
                {editing ? <Input disabled value={`${customer?.firstName ?? ''} ${customer?.lastName ?? ''}`} /> : <CustomerPicker value={customer} onChange={(c) => { setCustomer(c); if (c?.id !== customer?.id) setEnquiryId(''); }} invalid={touched && !customer} />}
              </Field>
              <Field label="Linked enquiry" hint={editing ? 'The enquiry link cannot be changed after creation' : 'Moves the enquiry to "Quotation in preparation"'}>
                {editing ? (
                  <Input disabled value={enquiry ? `${enquiry.reference} · ${enquiry.title}` : 'None'} />
                ) : (
                  <Select value={enquiryId} disabled={!customer} onChange={(e) => setEnquiryId(e.target.value)} placeholder={customer ? 'No enquiry' : 'Choose a customer first'}
                    options={[
                      ...(enquiry && !openEnquiries.some((e: any) => e.id === enquiry.id) && enquiry.customerId === customer?.id ? [enquiry] : []),
                      ...openEnquiries,
                    ].map((e: any) => ({ value: e.id, label: `${e.reference} · ${e.title} (${STAGE_LABEL[e.stage] ?? e.stage})` }))} />
                )}
              </Field>
              <Field label="Title" className="sm:col-span-2" hint="Shown at the top of the quotation">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Dubai family holiday, 12–18 April" />
              </Field>
              <Field label="Currency"><Select value={currency} onChange={(e) => setCurrency(e.target.value)} options={currencies.map((c) => ({ value: c, label: c }))} /></Field>
              <Field label="Valid until" hint={validUntil ? undefined : 'Defaults to your agency validity period'}>
                <Input type="date" value={validUntil} min={toDateInput(new Date())} onChange={(e) => setValidUntil(e.target.value)} />
              </Field>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Line items" description={showInternal ? 'Unit cost is your estimated supplier cost — internal only.' : undefined}
              actions={<Button size="sm" icon={<Plus className="size-4" />} onClick={() => setItems((l) => [...l, blankItem(l[l.length - 1]?.serviceType ?? 'FLIGHT', travellers)])}>Add item</Button>} />
            <div className="divide-y divide-line">
              {items.map((i, idx) => {
                const errs = touched ? itemErrors(i) : {} as ReturnType<typeof itemErrors>;
                const amount = toMinor(i.unitPrice) * Math.max(0, Math.floor(Number(i.quantity) || 0));
                return (
                  <div key={i.key} className="px-5 py-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted">Item {idx + 1}</span>
                      <div className="flex items-center gap-0.5">
                        <IconButton label="Move up" disabled={idx === 0} onClick={() => move(idx, -1)} className="disabled:opacity-30"><ChevronUp className="size-4" /></IconButton>
                        <IconButton label="Move down" disabled={idx === items.length - 1} onClick={() => move(idx, 1)} className="disabled:opacity-30"><ChevronDown className="size-4" /></IconButton>
                        <IconButton label="Duplicate item" onClick={() => setItems((l) => [...l.slice(0, idx + 1), { ...i, key: newKey(), details: { ...i.details } }, ...l.slice(idx + 1)])}><Copy className="size-4" /></IconButton>
                        <IconButton label="Remove item" disabled={items.length === 1} onClick={() => setItems((l) => l.filter((x) => x.key !== i.key))} className="hover:text-bad disabled:opacity-30"><Trash2 className="size-4" /></IconButton>
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
                      <Field label="Service"><Select value={i.serviceType} onChange={(e) => updateItem(i.key, { serviceType: e.target.value as Item['serviceType'], details: {}, showDetails: e.target.value !== 'OTHER' })} options={SERVICE_OPTIONS} /></Field>
                      <Field label="Description" required error={errs.description}><Input value={i.description} invalid={!!errs.description} onChange={(e) => updateItem(i.key, { description: e.target.value })} placeholder={i.serviceType === 'FLIGHT' ? 'e.g. Return ticket Lagos – London (economy)' : i.serviceType === 'VISA' ? 'e.g. UK standard visitor visa processing' : 'Describe the service'} /></Field>
                    </div>
                    <div className={cx('mt-3 grid gap-3', showInternal ? 'grid-cols-2 sm:grid-cols-[6rem_1fr_1fr_1fr]' : 'grid-cols-2 sm:grid-cols-[6rem_1fr_1fr]')}>
                      <Field label="Qty" error={errs.quantity}><Input type="number" min={1} step={1} value={i.quantity} invalid={!!errs.quantity} onChange={(e) => updateItem(i.key, { quantity: e.target.value })} /></Field>
                      <Field label={`Unit price (${currency})`} required error={errs.unitPrice}><Input type="number" min={0} step="0.01" inputMode="decimal" value={i.unitPrice} invalid={!!errs.unitPrice} onChange={(e) => updateItem(i.key, { unitPrice: e.target.value })} /></Field>
                      {showInternal && (
                        <Field label={<span className="inline-flex items-center gap-1"><Lock className="size-3" /> Est. unit cost</span>} hint="Internal">
                          <Input type="number" min={0} step="0.01" inputMode="decimal" value={i.unitCost} onChange={(e) => updateItem(i.key, { unitCost: e.target.value })} placeholder="Optional" />
                        </Field>
                      )}
                      <Field label="Amount"><div className="flex h-9 items-center justify-end rounded-lg bg-subtle px-3 text-sm font-medium tabular text-ink"><Money value={fromMinor(amount)} currency={currency} /></div></Field>
                    </div>

                    {i.serviceType !== 'OTHER' && (
                      <button type="button" className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline" aria-expanded={i.showDetails} onClick={() => updateItem(i.key, { showDetails: !i.showDetails })}>
                        {i.showDetails ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />} {SERVICE_LABEL[i.serviceType]} details
                      </button>
                    )}
                    {i.showDetails && i.serviceType === 'FLIGHT' && (
                      <div className="mt-3 grid gap-3 rounded-lg bg-subtle/60 p-3 sm:grid-cols-2 lg:grid-cols-3">
                        <Field label="Route"><Input value={i.details.route ?? ''} onChange={(e) => setDetail(i.key, 'route', e.target.value)} placeholder="LOS → LHR → LOS" /></Field>
                        <Field label="Airline"><Input value={i.details.airline ?? ''} onChange={(e) => setDetail(i.key, 'airline', e.target.value)} placeholder="e.g. British Airways" /></Field>
                        <Field label="Class"><Select value={i.details.class ?? ''} onChange={(e) => setDetail(i.key, 'class', e.target.value)} placeholder="—" options={CLASSES.map((c) => ({ value: c, label: c }))} /></Field>
                        <Field label="Departure date"><Input type="date" value={i.details.departureDate ?? ''} onChange={(e) => setDetail(i.key, 'departureDate', e.target.value)} /></Field>
                        <Field label="Return date"><Input type="date" value={i.details.returnDate ?? ''} min={i.details.departureDate || undefined} onChange={(e) => setDetail(i.key, 'returnDate', e.target.value)} /></Field>
                      </div>
                    )}
                    {i.showDetails && i.serviceType === 'VISA' && (
                      <div className="mt-3 grid gap-3 rounded-lg bg-subtle/60 p-3 sm:grid-cols-2">
                        <Field label="Destination country"><Input value={i.details.country ?? ''} onChange={(e) => setDetail(i.key, 'country', e.target.value)} placeholder={enquiry?.destination ?? 'e.g. United Kingdom'} /></Field>
                        <Field label="Visa type"><Select value={i.details.category ?? ''} onChange={(e) => setDetail(i.key, 'category', e.target.value)} placeholder="—" options={VISA_TYPES.map((c) => ({ value: c, label: c }))} /></Field>
                      </div>
                    )}
                    {i.showDetails && i.serviceType === 'TOUR' && (
                      <div className="mt-3 rounded-lg bg-subtle/60 p-3">
                        <Field label="Tour package" hint={packages.isLoading ? 'Loading packages…' : 'Choosing a package fills in its price and cost per person'}>
                          <Select value={i.details.packageId ?? ''} onChange={(e) => choosePackage(i.key, e.target.value)} placeholder="Custom tour (no package)"
                            options={(packages.data ?? []).filter((p) => p.status !== 'ARCHIVED' || p.id === i.details.packageId).map((p) => ({
                              value: p.id, label: `${p.name}${p.startDate ? ` · ${fmtDate(p.startDate)}` : ''} · ${p.currency} ${Number(p.pricePerPerson).toLocaleString('en-NG')}${p.placesLeft != null ? ` · ${p.placesLeft} places left` : ''}`,
                            }))} />
                        </Field>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>

          <Card>
            <CardHeader title="Notes & terms" />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <Field label="Notes to customer"><Textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Inclusions, exclusions, flight times…" /></Field>
              <Field label="Terms & conditions" hint={editing ? undefined : 'Leave empty to use your agency default terms'}><Textarea rows={5} value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="Prices subject to availability at the time of booking…" /></Field>
            </CardBody>
          </Card>
        </div>

        <aside className="space-y-5 xl:sticky xl:top-4 xl:self-start">
          <Card>
            <CardHeader title="Totals" />
            <CardBody>
              <Metric label="Subtotal" value={<Money value={fromMinor(totals.subtotal)} currency={currency} />} />
              <div className="flex items-center justify-between gap-3 py-1.5">
                <label htmlFor="q-discount" className="text-sm text-muted">Discount</label>
                <Input id="q-discount" type="number" min={0} step="0.01" className="h-8 w-36 text-right" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0.00" invalid={totals.total < 0} />
              </div>
              <div className="flex items-center justify-between gap-3 py-1.5">
                <label htmlFor="q-tax" className="text-sm text-muted">Tax / VAT</label>
                <Input id="q-tax" type="number" min={0} step="0.01" className="h-8 w-36 text-right" value={tax} onChange={(e) => setTax(e.target.value)} placeholder="0.00" />
              </div>
              <div className="mt-2 flex items-baseline justify-between border-t border-line pt-3">
                <span className="text-sm font-semibold text-ink">Total</span>
                <Money value={fromMinor(totals.total)} currency={currency} className={cx('text-lg font-semibold', totals.total < 0 ? 'text-bad' : 'text-ink')} />
              </div>
              {totals.total < 0 && <p className="mt-1 text-xs text-bad">Discount is larger than the subtotal.</p>}
            </CardBody>
          </Card>

          {showInternal && (
            <Card className="border-dashed">
              <CardHeader title={<span className="inline-flex items-center gap-1.5"><Lock className="size-3.5" /> Estimated margin</span>} description="Internal — not shown to the customer" />
              <CardBody>
                <Metric label="Estimated cost" value={<Money value={fromMinor(totals.cost)} currency={currency} />} />
                <Metric label="Estimated margin" tone={totals.margin < 0 ? 'bad' : totals.margin > 0 ? 'ok' : 'muted'}
                  value={<Money value={fromMinor(totals.margin)} currency={currency} />}
                  sub={totals.marginPct !== null ? `${totals.marginPct.toFixed(1)}% of total` : undefined} />
                {totals.missingCost && <p className="mt-2 text-xs text-warn">Some items have no estimated cost, so the margin is overstated.</p>}
                {totals.margin < 0 && <p className="mt-2 text-xs text-bad">This quotation is priced below estimated cost.</p>}
              </CardBody>
            </Card>
          )}

          {enquiry && (
            <Card>
              <CardHeader title="From enquiry" actions={<Link to={`/enquiries/${enquiry.id}`} className="text-xs font-medium text-brand-700 hover:underline">Open</Link>} />
              <CardBody className="space-y-1 text-sm">
                <div className="font-medium text-ink">{enquiry.title}</div>
                <div className="text-xs text-muted">{[enquiry.destination, enquiry.travelDate && fmtDate(enquiry.travelDate), enquiry.travellers && `${enquiry.travellers} traveller(s)`].filter(Boolean).join(' · ')}</div>
                {enquiry.budgetAmount && <div className="text-xs text-muted">Budget: <Money value={enquiry.budgetAmount} currency={enquiry.budgetCurrency ?? currency} /></div>}
                {enquiry.requirements && <p className="whitespace-pre-line pt-1 text-xs text-body">{enquiry.requirements}</p>}
              </CardBody>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
