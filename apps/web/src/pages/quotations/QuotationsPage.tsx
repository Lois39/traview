import { FilePlus2, FileText, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, DataTable, EmptyState, ErrorState, Input, Money, PageHeader, Pagination, Segmented, StatusBadge, type Column } from '@/components/ui';
import { useCan } from '@/lib/auth';
import { fmtDate, personName, relative } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { SalesTabs } from '../enquiries/shared';
import { isExpiredDate, QUOTE_STATUS_LABEL, QUOTE_STATUSES } from './shared';

export default function QuotationsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const can = useCan();
  const status = params.get('status') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1) || 1;
  const [text, setText] = useState(q);

  const setParam = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    if (!('page' in patch)) n.delete('page');
    setParams(n, { replace: true });
  };
  useEffect(() => {
    if (text === q) return;
    const t = setTimeout(() => setParam({ q: text.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const { data, isLoading, error, refetch } = useApi<any>('/quotations', { status: status || undefined, q: q || undefined, page, pageSize: 25 });

  const columns: Column<any>[] = [
    {
      key: 'n', header: 'Quotation',
      cell: (r) => <div><Link to={`/quotations/${r.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:text-brand-700 hover:underline">{r.title || r.number}</Link><div className="text-xs text-muted">{r.number} · created {relative(r.createdAt)}</div></div>,
    },
    { key: 'c', header: 'Customer', cell: (r) => <Link to={`/customers/${r.customer?.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{personName(r.customer)}</Link> },
    { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} label={QUOTE_STATUS_LABEL[r.status]} /> },
    { key: 't', header: 'Total', align: 'right', cell: (r) => <Money value={r.total} currency={r.currency} className="font-medium" /> },
    { key: 'v', header: 'Valid until', hideOnMobile: true, cell: (r) => <span className={isExpiredDate(r) ? 'font-medium text-bad' : ''}>{fmtDate(r.validUntil)}{isExpiredDate(r) ? ' · lapsed' : ''}</span> },
    {
      key: 'b', header: 'Bookings', hideOnMobile: true,
      cell: (r) => r.bookings?.length
        ? <div className="flex flex-wrap gap-1">{r.bookings.map((b: any) => <Link key={b.id} to={`/bookings/${b.id}`} onClick={(e) => e.stopPropagation()} className="text-xs font-medium text-brand-700 hover:underline">{b.reference}</Link>)}</div>
        : <span className="text-faint">—</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Sales"
        description="Quotations sent to customers and their outcome."
        actions={can('quotations.manage') && <Button variant="primary" icon={<FilePlus2 className="size-4" />} onClick={() => navigate('/quotations/new')}>New quotation</Button>}
      />
      <SalesTabs value="quotations" />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <div className="relative min-w-52 flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
            <Input aria-label="Search quotations" className="pl-9" placeholder="Search number or title…" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <div className="max-w-full overflow-x-auto">
            <Segmented value={status} onChange={(v) => setParam({ status: v || null })}
              options={[{ value: '', label: 'All' }, ...QUOTE_STATUSES.map((s) => ({ value: s, label: QUOTE_STATUS_LABEL[s] }))]} />
          </div>
        </div>
        {error ? <ErrorState error={error} onRetry={() => refetch()} /> : (
          <>
            <DataTable columns={columns} rows={data?.items} loading={isLoading} rowKey={(r) => r.id} onRowClick={(r) => navigate(`/quotations/${r.id}`)}
              empty={status || q
                ? <EmptyState icon={<Search className="size-5" />} title="No quotations match" description="Try another status or search term." />
                : <EmptyState icon={<FileText className="size-5" />} title="No quotations yet" description="Create a quotation from an enquiry, or start one directly for a customer."
                    action={can('quotations.manage') && <Button variant="primary" onClick={() => navigate('/quotations/new')}>New quotation</Button>} />} />
            {data && data.total > 0 && <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(p) => setParam({ page: String(p) })} />}
          </>
        )}
      </Card>
    </div>
  );
}
