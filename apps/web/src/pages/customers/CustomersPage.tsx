import { Plus, Search, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MemberSelect } from '@/components/pickers';
import { Badge, Button, Card, Checkbox, DataTable, EmptyState, ErrorState, Input, Money, PageHeader, Pagination, type Column } from '@/components/ui';
import { useAuth, useCan } from '@/lib/auth';
import { personName, relative, fmtDateTime } from '@/lib/format';
import { useApi, useMembers } from '@/lib/hooks';

export default function CustomersPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const can = useCan();
  const { nameOf } = useMembers();
  const reporting = useAuth((s) => s.me?.agency?.reportingCurrency ?? 'NGN');

  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1) || 1;
  const assignedToId = params.get('assignedToId') ?? '';
  const archived = params.get('archived') === 'true';

  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  // Debounce the search box into the URL.
  useEffect(() => {
    if (text === q) return;
    const t = setTimeout(() => update({ q: text.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const { data, isLoading, error, refetch, isFetching } = useApi<any>('/customers', { q, page, pageSize: 25, assignedToId: assignedToId || undefined, archived: archived ? 'true' : undefined });
  const filtered = !!(q || assignedToId || archived);

  const columns: Column<any>[] = [
    {
      key: 'name', header: 'Customer',
      cell: (c) => (
        <div className="min-w-0">
          <Link to={`/customers/${c.id}`} className="font-medium text-ink hover:text-brand-700 hover:underline" onClick={(e) => e.stopPropagation()}>
            {personName(c)}
          </Link>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {c.type === 'CORPORATE' ? <span>Corporate{c.companyName ? ` · ${c.firstName} ${c.lastName}` : ''}</span> : c.companyName ? <span>{c.companyName}</span> : null}
            {c.archivedAt && <Badge>Archived</Badge>}
            {c.tags?.slice(0, 2).map((t: string) => <Badge key={t} tone="brand">{t}</Badge>)}
          </div>
        </div>
      ),
    },
    { key: 'phone', header: 'Phone', cell: (c) => c.phone ? <span className="tabular">{c.phone}</span> : <span className="text-faint">—</span> },
    { key: 'email', header: 'Email', hideOnMobile: true, cell: (c) => c.email ? <span className="break-all">{c.email}</span> : <span className="text-faint">—</span> },
    { key: 'assigned', header: 'Assigned to', hideOnMobile: true, cell: (c) => <span className={c.assignedToId ? 'text-body' : 'text-faint'}>{nameOf(c.assignedToId)}</span> },
    { key: 'bookings', header: 'Bookings', align: 'right', cell: (c) => <span className="tabular">{c._count?.bookings ?? 0}</span> },
    ...(data?.items?.some((c: any) => c.outstanding !== null && c.outstanding !== undefined)
      ? [{ key: 'outstanding', header: 'Outstanding', align: 'right' as const, cell: (c: any) => c.outstanding === null ? <span className="text-faint">—</span> : <Money value={c.outstanding} currency={reporting} className={Number(c.outstanding) > 0 ? 'font-medium text-bad' : 'text-muted'} /> }]
      : []),
    { key: 'updated', header: 'Last updated', hideOnMobile: true, align: 'right', cell: (c) => <span className="text-xs text-muted" title={fmtDateTime(c.updatedAt)}>{relative(c.updatedAt)}</span> },
  ];

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Every traveller and corporate client, with their bookings, payments and history in one profile."
        actions={can('customers.manage') && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => navigate('/customers/new')}>New customer</Button>}
      />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
            <Input aria-label="Search customers" className="pl-9" placeholder="Search name, phone, email or passport number…" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <div className="w-full sm:w-56">
            <MemberSelect value={assignedToId} onChange={(v) => update({ assignedToId: v })} placeholder="Anyone assigned" />
          </div>
          <Checkbox label="Show archived" checked={archived} onChange={(e) => update({ archived: e.target.checked ? 'true' : null })} />
        </div>
        {error ? (
          <ErrorState error={error} onRetry={() => refetch()} />
        ) : (
          <>
            <div className={isFetching && !isLoading ? 'opacity-70 transition-opacity' : undefined}>
              <DataTable
                columns={columns}
                rows={data?.items}
                rowKey={(c) => c.id}
                loading={isLoading}
                onRowClick={(c) => navigate(`/customers/${c.id}`)}
                empty={filtered ? (
                  <EmptyState icon={<Search className="size-5" />} title="No customers match your filters" description="Try a different name, phone number or email, or clear the filters." action={<Button size="sm" onClick={() => { setText(''); setParams({}, { replace: true }); }}>Clear filters</Button>} />
                ) : (
                  <EmptyState icon={<Users className="size-5" />} title="No customers yet" description="Add your first customer to start recording enquiries, quotations and bookings."
                    action={can('customers.manage') && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => navigate('/customers/new')}>New customer</Button>} />
                )}
              />
            </div>
            {data && data.total > 0 && <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(p) => update({ page: String(p) })} />}
          </>
        )}
      </Card>
    </div>
  );
}
