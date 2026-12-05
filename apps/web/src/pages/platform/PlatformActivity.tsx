import { LifeBuoy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtDateTime, relative } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Button, Card, CardBody, DataTable, EmptyState, ErrorState, Field, Input, Loading, PageHeader, Select } from '@/components/ui';
import { AuditRow } from '../settings/AccountSections';

export function PlatformAuditPage() {
  const [take, setTake] = useState(200);
  const [filter, setFilter] = useState('');
  const [actor, setActor] = useState('');
  const q = useApi<any[]>('/platform/audit', { take });
  const agencies = useApi<any[]>('/platform/agencies', undefined, { staleTime: 60_000 });
  const agencyName = useMemo(() => Object.fromEntries((agencies.data ?? []).map((a) => [a.id, a.name])), [agencies.data]);
  const rows = (q.data ?? []).filter((r) => (!actor || r.actorType === actor) && (!filter || `${r.summary} ${r.action} ${agencyName[r.agencyId] ?? ''}`.toLowerCase().includes(filter.toLowerCase())));

  return (
    <div>
      <PageHeader title="Platform audit log" description="Administrator actions, registrations, subscription changes and support access across all agencies." />
      <Card>
        <div className="grid gap-3 border-b border-line px-5 py-3 sm:grid-cols-[1fr_220px]">
          <Field label="Search" htmlFor="pa-q"><Input id="pa-q" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Agency, action or summary" /></Field>
          <Field label="Actor" htmlFor="pa-actor">
            <Select id="pa-actor" value={actor} onChange={(e) => setActor(e.target.value)} placeholder="Everyone"
              options={[{ value: 'PLATFORM_ADMIN', label: 'Platform administrators' }, { value: 'SYSTEM', label: 'Automatic (system)' }, { value: 'USER', label: 'Agency users' }]} />
          </Field>
        </div>
        {q.isLoading ? <Loading /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !rows.length ? (
          <EmptyState title="No matching activity" />
        ) : (
          <ul className="divide-y divide-line">{rows.map((r) => <AuditRow key={r.id} row={r} showAgency={r.agencyId ? agencyName[r.agencyId] ?? 'Agency' : 'Platform'} />)}</ul>
        )}
        {q.data && q.data.length >= take && take < 500 && (
          <div className="flex justify-center border-t border-line px-5 py-3"><Button size="sm" onClick={() => setTake(500)}>Load more (up to 500)</Button></div>
        )}
      </Card>
    </div>
  );
}

export function SupportGrantsPage() {
  const q = useApi<any[]>('/platform/support', undefined, { refetchInterval: 60_000 });
  return (
    <div>
      <PageHeader title="Support access" description="Active, time-limited access that agency owners have granted to Traview support. Only agencies can grant or revoke access." />
      <Card>
        {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
          <DataTable loading={q.isLoading} rows={q.data} rowKey={(r) => r.id}
            empty={<EmptyState icon={<LifeBuoy className="size-5" />} title="No active support access" description="When an agency grants access from Settings → Support access, it appears here until it expires or is revoked." />}
            columns={[
              { key: 'agency', header: 'Agency', cell: (r) => <Link to={`/platform/agencies/${r.agency?.id ?? r.agencyId}`} className="font-medium text-brand-700 hover:underline">{r.agency?.name ?? 'Agency'}</Link> },
              { key: 'reason', header: 'Reason', cell: (r) => r.reason },
              { key: 'granted', header: 'Granted', cell: (r) => fmtDateTime(r.createdAt), hideOnMobile: true },
              { key: 'expires', header: 'Expires', cell: (r) => <span title={fmtDateTime(r.expiresAt)}>{relative(r.expiresAt)}</span> },
            ]} />
        )}
        <CardBody className="border-t border-line text-xs text-muted">All support sessions are recorded in the agency’s own audit trail.</CardBody>
      </Card>
    </div>
  );
}
