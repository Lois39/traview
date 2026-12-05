import { CalendarClock, MapPin, Search, Stamp } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Badge, Card, CardHeader, Checkbox, cx, DataTable, EmptyState, ErrorState, HealthBadge, Input, Loading, PageHeader, Segmented, StatusBadge } from '@/components/ui';
import { fmtDateTime, personName, relative } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { DecisionBadge, DOCS_LABEL, NewBookingMenu, StageBadge, useDebounced } from '../bookings/shared';

const COLUMNS = [
  { key: 'collect', title: 'Collecting documents', stages: ['CONSULTATION', 'DOCUMENT_COLLECTION'] },
  { key: 'prepare', title: 'Review & preparation', stages: ['DOCUMENT_REVIEW', 'PREPARATION'] },
  { key: 'submitted', title: 'Submitted · awaiting decision', stages: ['SUBMITTED', 'BIOMETRICS_DONE', 'DECISION_PENDING'] },
  { key: 'decided', title: 'Decided / closed', stages: ['DECIDED', 'CLOSED', 'CANCELLED'] },
];
const DAY = 86_400_000;

function DateChip({ icon, label, at }: { icon: React.ReactNode; label: string; at: string | null | undefined }) {
  if (!at) return null;
  const ms = new Date(at).getTime() - Date.now();
  const tone = ms < 0 ? 'text-faint' : ms < 3 * DAY ? 'font-medium text-risk' : 'text-muted';
  return <div className={cx('flex items-center gap-1 text-xs', tone)} title={fmtDateTime(at)}>{icon}{label} {relative(at)}</div>;
}

export default function VisaDeskPage() {
  const navigate = useNavigate();
  const [view, setView] = useState<'pipeline' | 'list'>('pipeline');
  const [text, setText] = useState('');
  const [includeClosed, setIncludeClosed] = useState(false);
  const q = useDebounced(text.trim());
  const { data, isLoading, error, refetch } = useApi<any>('/bookings', { serviceType: 'VISA', sort: 'departure', pageSize: 200, q: q || undefined, includeClosed: includeClosed ? 'true' : undefined });
  const items: any[] = data?.items ?? [];

  const grouped = useMemo(() => Object.fromEntries(COLUMNS.map((c) => [c.key, items.filter((b) => c.stages.includes(b.serviceStatus))])), [items]);
  const upcoming = useMemo(() => {
    const now = Date.now();
    return items.flatMap((b) => [
      b.visa?.submissionDeadline && !['SUBMITTED', 'BIOMETRICS_DONE', 'DECISION_PENDING', 'DECIDED', 'CLOSED', 'CANCELLED'].includes(b.serviceStatus) ? { b, kind: 'Submission deadline', at: b.visa.submissionDeadline } : null,
      b.visa?.appointmentAt && b.lifecycleStatus !== 'CANCELLED' ? { b, kind: 'Appointment', at: b.visa.appointmentAt } : null,
    ]).filter((x): x is { b: any; kind: string; at: string } => !!x && new Date(x.at).getTime() > now - DAY && new Date(x.at).getTime() < now + 21 * DAY)
      .sort((a, c) => a.at.localeCompare(c.at));
  }, [items]);

  return (
    <div>
      <PageHeader title="Visa desk" actions={<NewBookingMenu />}
        description="Applications by stage, with deadlines, appointments and document status. Outcomes are decided by the issuing authority — Traview only tracks the process." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
          <Input aria-label="Search applications" className="pl-9" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search applicant, reference or destination…" />
        </div>
        <Checkbox label="Include cancelled" checked={includeClosed} onChange={(e) => setIncludeClosed(e.target.checked)} />
        <Segmented value={view} onChange={(v) => setView(v as 'pipeline' | 'list')} options={[{ value: 'pipeline', label: 'Pipeline' }, { value: 'list', label: 'List' }]} />
      </div>

      {error ? <Card><ErrorState error={error} onRetry={() => refetch()} /></Card> : isLoading ? <Loading /> : !items.length ? (
        <Card><EmptyState icon={<Stamp className="size-5" />} title={q ? 'No applications match your search' : 'No visa applications yet'} description={q ? 'Try a different name or reference.' : 'Create a visa application to track documents, deadlines and the appointment.'} action={!q && <NewBookingMenu />} /></Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0">
            {view === 'pipeline' ? (
              <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
                {COLUMNS.map((c) => (
                  <section key={c.key} className="rounded-xl bg-subtle/70 p-2" aria-label={c.title}>
                    <h2 className="flex items-center justify-between px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{c.title}<span className="rounded-full bg-surface px-2 text-xs">{grouped[c.key].length}</span></h2>
                    <div className="space-y-2">
                      {grouped[c.key].map((b: any) => <VisaCard key={b.id} b={b} />)}
                      {!grouped[c.key].length && <p className="px-2 py-4 text-center text-xs text-faint">None</p>}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <Card>
                <DataTable rows={items} rowKey={(b: any) => b.id} onRowClick={(b: any) => navigate(`/bookings/${b.id}`)} columns={[
                  { key: 'ref', header: 'Application', cell: (b: any) => <div><div className="font-medium text-ink">{personName(b.customer)}</div><div className="text-xs text-muted">{b.reference}</div></div> },
                  { key: 'dest', header: 'Destination', cell: (b: any) => <div>{b.visa?.destinationCountry}<div className="text-xs text-muted">{b.visa?.visaCategory}</div></div> },
                  { key: 'stage', header: 'Stage', cell: (b: any) => <StageBadge type="VISA" stageKey={b.serviceStatus} /> },
                  { key: 'docs', header: 'Documents', cell: (b: any) => <StatusBadge status={b.documentationStatus} label={DOCS_LABEL[b.documentationStatus]} /> },
                  { key: 'deadline', header: 'Submission deadline', hideOnMobile: true, cell: (b: any) => b.visa?.submissionDeadline ? <span className="whitespace-nowrap">{fmtDateTime(b.visa.submissionDeadline)}</span> : <span className="text-faint">—</span> },
                  { key: 'appt', header: 'Appointment', hideOnMobile: true, cell: (b: any) => b.visa?.appointmentAt ? <span className="whitespace-nowrap">{fmtDateTime(b.visa.appointmentAt)}</span> : <span className="text-faint">—</span> },
                  { key: 'decision', header: 'Decision', cell: (b: any) => <DecisionBadge decision={b.visa?.decision ?? 'PENDING'} /> },
                  { key: 'health', header: 'Health', cell: (b: any) => <HealthBadge state={b.healthState} /> },
                ]} />
              </Card>
            )}
          </div>
          <div className="space-y-4">
            <Card>
              <CardHeader title="Next 3 weeks" description="Submission deadlines and appointments" />
              {!upcoming.length ? <p className="px-5 py-4 text-sm text-muted">No deadlines or appointments coming up.</p> : (
                <ul className="divide-y divide-line">
                  {upcoming.map((u, i) => {
                    const soon = new Date(u.at).getTime() - Date.now() < 3 * DAY;
                    return (
                      <li key={`${u.b.id}-${i}`}>
                        <Link to={`/bookings/${u.b.id}`} className="block px-5 py-2.5 hover:bg-subtle">
                          <div className="flex items-center justify-between gap-2 text-xs"><span className={soon ? 'font-medium text-risk' : 'text-muted'}>{u.kind}</span><span className={soon ? 'font-medium text-risk' : 'text-muted'}>{relative(u.at)}</span></div>
                          <div className="text-sm text-ink">{personName(u.b.customer)} · {u.b.visa?.destinationCountry}</div>
                          <div className="text-xs text-muted">{fmtDateTime(u.at)}</div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
            <Alert tone="info">Visa outcomes are decided solely by the issuing authority. Never promise or imply approval to a customer.</Alert>
          </div>
        </div>
      )}
    </div>
  );
}

function VisaCard({ b }: { b: any }) {
  const v = b.visa ?? {};
  const decided = v.decision && v.decision !== 'PENDING';
  return (
    <Link to={`/bookings/${b.id}`} className={cx('block rounded-lg border border-line bg-surface p-3 shadow-card transition-colors hover:border-brand-300', b.lifecycleStatus === 'CANCELLED' && 'opacity-60')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-ink">{personName(b.customer)}</div>
          <div className="truncate text-xs text-muted">{v.destinationCountry} · {v.visaCategory}</div>
        </div>
        <HealthBadge state={b.healthState} />
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <StageBadge type="VISA" stageKey={b.serviceStatus} />
        {b.documentationStatus !== 'NOT_REQUIRED' && <StatusBadge status={b.documentationStatus} label={`Docs: ${DOCS_LABEL[b.documentationStatus]?.toLowerCase()}`} />}
        {decided && <DecisionBadge decision={v.decision} />}
        {b._count?.issues > 0 && <Badge tone="warn">{b._count.issues} issue{b._count.issues === 1 ? '' : 's'}</Badge>}
      </div>
      <div className="mt-2 space-y-0.5">
        {!decided && !['SUBMITTED', 'BIOMETRICS_DONE', 'DECISION_PENDING'].includes(b.serviceStatus) && <DateChip icon={<CalendarClock className="size-3" />} label="Submit" at={v.submissionDeadline} />}
        {!decided && <DateChip icon={<MapPin className="size-3" />} label="Appointment" at={v.appointmentAt} />}
      </div>
      <div className="mt-1.5 text-xs text-faint">{b.reference}{b.assignedTo ? ` · ${b.assignedTo.firstName}` : ''}</div>
    </Link>
  );
}
