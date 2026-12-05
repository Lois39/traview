import { CalendarClock, Columns3, List, MessageSquarePlus, Plane, Search, Users } from 'lucide-react';
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MemberSelect } from '@/components/pickers';
import { Avatar, Button, Card, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, Segmented, Select, cx, type Column } from '@/components/ui';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, personName, relative, SERVICE_LABEL, SOURCE_LABEL, STAGE_LABEL } from '@/lib/format';
import { useApi, useMembers } from '@/lib/hooks';
import { EnquiryModal, isFollowUpOverdue, SalesTabs, SERVICE_OPTIONS, SOURCE_OPTIONS, SourceBadge, STAGE_OPTIONS, StageBadge, STAGES, STAGE_TONE, useStageChange } from './shared';

const STAGE_ACCENT: Record<string, string> = {
  info: 'bg-info', brand: 'bg-brand-500', warn: 'bg-warn', risk: 'bg-risk', ok: 'bg-ok', neutral: 'bg-line-strong', bad: 'bg-bad',
};

export default function EnquiriesPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const can = useCan();
  const { nameOf } = useMembers();

  const view = params.get('view') === 'list' ? 'list' : 'board';
  const source = params.get('source') ?? '';
  const serviceType = params.get('serviceType') ?? '';
  const assignedToId = params.get('assignedToId') ?? '';
  const q = params.get('q') ?? '';
  const stage = params.get('stage') ?? '';
  const [text, setText] = useState(q);

  const setParam = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    setParams(n, { replace: true });
  };

  useEffect(() => {
    if (text === q) return;
    const t = setTimeout(() => setParam({ q: text.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // ?new=1&customerId= opens the create modal (e.g. from a customer profile).
  const createOpen = params.get('new') === '1';
  const prefillCustomerId = params.get('customerId');
  const closeCreate = () => setParam({ new: null, customerId: null });

  const { data, isLoading, error, refetch } = useApi<any>('/enquiries', { pageSize: 500, source: source || undefined, serviceType: serviceType || undefined, assignedToId: assignedToId || undefined, q: q || undefined, stage: stage || undefined });
  const items: any[] = data?.items ?? [];
  const truncated = data && data.total > items.length;
  const { change, dialog, pendingId } = useStageChange();
  const canManage = can('enquiries.manage');

  const byStage = useMemo(() => {
    const m: Record<string, any[]> = Object.fromEntries(STAGES.map((s) => [s, []]));
    for (const e of items) (m[e.stage] ??= []).push(e);
    // Overdue follow-ups first, then soonest follow-up, then newest.
    for (const s of STAGES) m[s].sort((a, b) => Number(isFollowUpOverdue(b)) - Number(isFollowUpOverdue(a)) || (a.followUpAt ? +new Date(a.followUpAt) : Infinity) - (b.followUpAt ? +new Date(b.followUpAt) : Infinity));
    return m;
  }, [items]);

  const filtered = !!(source || serviceType || assignedToId || q || stage);

  return (
    <div>
      <PageHeader
        title="Sales"
        description="Track every enquiry from first message to confirmed booking."
        actions={canManage && <Button variant="primary" icon={<MessageSquarePlus className="size-4" />} onClick={() => setParam({ new: '1', customerId: null })}>New enquiry</Button>}
      />
      <SalesTabs value="enquiries" />

      {!isLoading && !error && <ChannelStats items={items} />}

      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="relative min-w-52 flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
            <Input aria-label="Search enquiries" className="pl-9" placeholder="Search title, reference or customer…" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <Select aria-label="Filter by source" className="w-full sm:w-40" value={source} onChange={(e) => setParam({ source: e.target.value || null })} placeholder="All channels" options={SOURCE_OPTIONS} />
          <Select aria-label="Filter by service" className="w-full sm:w-36" value={serviceType} onChange={(e) => setParam({ serviceType: e.target.value || null })} placeholder="All services" options={SERVICE_OPTIONS} />
          <div className="w-full sm:w-48"><MemberSelect value={assignedToId} onChange={(v) => setParam({ assignedToId: v })} placeholder="Anyone" /></div>
          {filtered && <Button size="sm" variant="ghost" onClick={() => { setText(''); setParam({ source: null, serviceType: null, assignedToId: null, q: null, stage: null }); }}>Clear</Button>}
          <div className="ml-auto">
            <Segmented value={view} onChange={(v) => setParam({ view: v === 'list' ? 'list' : null })}
              options={[{ value: 'board', label: <span className="inline-flex items-center gap-1"><Columns3 className="size-3.5" /> Board</span> }, { value: 'list', label: <span className="inline-flex items-center gap-1"><List className="size-3.5" /> List</span> }]} />
          </div>
        </div>
      </Card>

      {truncated && <p className="mb-3 text-xs text-warn">Showing the {items.length} most recent of {data.total} enquiries. Use the filters to narrow down.</p>}

      {error ? (
        <Card><ErrorState error={error} onRetry={() => refetch()} /></Card>
      ) : isLoading ? (
        <Card><Loading label="Loading pipeline…" /></Card>
      ) : !items.length ? (
        <Card>
          {filtered
            ? <EmptyState icon={<Search className="size-5" />} title="No enquiries match your filters" description="Try another channel, service or team member." />
            : <EmptyState icon={<MessageSquarePlus className="size-5" />} title="No enquiries yet" description="Log enquiries from WhatsApp, Instagram, calls and walk-ins so nothing slips through."
                action={canManage && <Button variant="primary" onClick={() => setParam({ new: '1' })}>New enquiry</Button>} />}
        </Card>
      ) : view === 'board' ? (
        <Board byStage={byStage} canManage={canManage} onMove={change} pendingId={pendingId} nameOf={nameOf} />
      ) : (
        <ListView items={items} canManage={canManage} onMove={change} nameOf={nameOf} onOpen={(e) => navigate(`/enquiries/${e.id}`)} />
      )}

      {dialog}
      {canManage && <EnquiryModal open={createOpen} onClose={closeCreate} customerId={prefillCustomerId} onSaved={(e) => navigate(`/enquiries/${e.id}`)} />}
    </div>
  );
}

function ChannelStats({ items }: { items: any[] }) {
  const stats = useMemo(() => {
    const m = new Map<string, { total: number; converted: number; open: number }>();
    for (const e of items) {
      const s = m.get(e.source) ?? { total: 0, converted: 0, open: 0 };
      s.total++;
      if (e.stage === 'CONVERTED') s.converted++;
      else if (e.stage !== 'LOST') s.open++;
      m.set(e.source, s);
    }
    return [...m.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [items]);
  if (!items.length) return null;
  const total = items.length;
  const converted = items.filter((e) => e.stage === 'CONVERTED').length;
  const closed = items.filter((e) => e.stage === 'CONVERTED' || e.stage === 'LOST').length;
  const overdue = items.filter(isFollowUpOverdue).length;
  return (
    <div className="mb-4 grid gap-3 lg:grid-cols-[repeat(3,minmax(0,10rem))_1fr]">
      <Stat label="Open enquiries" value={total - closed} />
      <Stat label="Conversion rate" value={closed ? `${Math.round((converted / closed) * 100)}%` : '—'} hint={`${converted} of ${closed} decided`} />
      <Stat label="Overdue follow-ups" value={overdue} tone={overdue ? 'text-bad' : undefined} />
      <div className="rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
        <div className="mb-2 text-xs font-medium text-muted">By channel · enquiries / converted</div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {stats.map(([src, s]) => (
            <div key={src} className="min-w-0">
              <div className="text-xs text-muted">{SOURCE_LABEL[src] ?? src}</div>
              <div className="text-sm font-semibold tabular text-ink">
                {s.total} <span className="font-normal text-muted">/ {s.converted}</span>
                <span className="ml-1 text-xs font-normal text-muted">({Math.round((s.converted / s.total) * 100)}%)</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={cx('mt-1 text-lg font-semibold tabular', tone ?? 'text-ink')}>{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </div>
  );
}

type MoveFn = (e: { id: string; title: string; stage: string }, stage: string) => void;

function Board({ byStage, canManage, onMove, pendingId, nameOf }: { byStage: Record<string, any[]>; canManage: boolean; onMove: MoveFn; pendingId?: string; nameOf: (id?: string | null) => string }) {
  const [dragging, setDragging] = useState<any | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const onDrop = (stage: string) => (ev: DragEvent) => {
    ev.preventDefault();
    setOver(null);
    if (dragging) onMove(dragging, stage);
    setDragging(null);
  };
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-3 scroll-thin sm:mx-0 sm:px-0">
      <div className="flex gap-3" style={{ minWidth: `${STAGES.length * 17.5}rem` }}>
        {STAGES.map((stage) => {
          const list = byStage[stage] ?? [];
          return (
            <section key={stage} aria-label={STAGE_LABEL[stage]}
              className={cx('flex shrink-0 flex-col rounded-xl border bg-subtle/60 transition-colors', over === stage ? 'border-brand-400 bg-brand-50/50' : 'border-line')}
              style={{ width: '17rem' }}
              onDragOver={canManage ? (ev) => { ev.preventDefault(); setOver(stage); } : undefined}
              onDragLeave={canManage ? () => setOver((o) => (o === stage ? null : o)) : undefined}
              onDrop={canManage ? onDrop(stage) : undefined}>
              <header className="flex items-center justify-between gap-2 px-3 pb-2 pt-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className={cx('size-2 shrink-0 rounded-full', STAGE_ACCENT[STAGE_TONE[stage]] ?? 'bg-line-strong')} />
                  <h3 className="truncate text-xs font-semibold uppercase tracking-wide text-body">{STAGE_LABEL[stage]}</h3>
                </div>
                <span className="rounded-full bg-surface px-2 text-xs font-medium tabular text-muted ring-1 ring-line">{list.length}</span>
              </header>
              <div className="flex max-h-[calc(100vh-22rem)] min-h-24 flex-col gap-2 overflow-y-auto px-2 pb-2 scroll-thin">
                {list.map((e) => (
                  <EnquiryCard key={e.id} e={e} canManage={canManage} onMove={onMove} pending={pendingId === e.id} nameOf={nameOf}
                    onDragStart={() => setDragging(e)} onDragEnd={() => { setDragging(null); setOver(null); }} />
                ))}
                {!list.length && <div className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-faint">No enquiries</div>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function EnquiryCard({ e, canManage, onMove, pending, nameOf, onDragStart, onDragEnd }: {
  e: any; canManage: boolean; onMove: MoveFn; pending: boolean; nameOf: (id?: string | null) => string; onDragStart: () => void; onDragEnd: () => void;
}) {
  const overdue = isFollowUpOverdue(e);
  return (
    <article draggable={canManage} onDragStart={onDragStart} onDragEnd={onDragEnd}
      className={cx('rounded-lg border bg-surface p-3 shadow-card transition-opacity', overdue ? 'border-red-200' : 'border-line', pending && 'opacity-50', canManage && 'cursor-grab active:cursor-grabbing')}>
      <div className="flex items-start justify-between gap-2">
        <Link to={`/enquiries/${e.id}`} className="min-w-0 text-sm font-medium leading-snug text-ink hover:text-brand-700 hover:underline">{e.title}</Link>
        <SourceBadge source={e.source} />
      </div>
      <div className="mt-1 truncate text-xs text-muted">
        <Link to={`/customers/${e.customer?.id}`} className="hover:text-ink hover:underline">{personName(e.customer)}</Link> · {e.reference}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-body">
        <span className="inline-flex items-center gap-1"><Plane className="size-3 text-faint" />{SERVICE_LABEL[e.serviceType] ?? e.serviceType}{e.destination ? ` · ${e.destination}` : ''}</span>
        {e.travelDate && <span>{fmtDate(e.travelDate)}</span>}
        {e.travellers && <span className="inline-flex items-center gap-1"><Users className="size-3 text-faint" />{e.travellers}</span>}
      </div>
      {e.stage !== 'CONVERTED' && e.stage !== 'LOST' && e.followUpAt && (
        <div className={cx('mt-2 inline-flex items-center gap-1 text-xs', overdue ? 'font-medium text-bad' : 'text-muted')} title={fmtDateTime(e.followUpAt)}>
          <CalendarClock className="size-3" /> {overdue ? 'Follow-up overdue' : 'Follow up'} {relative(e.followUpAt)}
        </div>
      )}
      {e.stage === 'LOST' && e.lostReason && <div className="mt-2 line-clamp-2 text-xs text-muted">Lost: {e.lostReason}</div>}
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line pt-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted"><Avatar name={nameOf(e.assignedToId)} className="size-5 text-[10px]" /><span className="truncate">{nameOf(e.assignedToId)}</span></span>
        {canManage && (
          <select aria-label={`Move ${e.title} to stage`} value={e.stage} disabled={pending} onChange={(ev) => onMove(e, ev.target.value)}
            className="h-7 max-w-[8.5rem] rounded-md border border-line bg-surface px-1.5 text-xs text-body focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100">
            {STAGE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
      </div>
    </article>
  );
}

function ListView({ items, canManage, onMove, nameOf, onOpen }: { items: any[]; canManage: boolean; onMove: MoveFn; nameOf: (id?: string | null) => string; onOpen: (e: any) => void }) {
  const columns: Column<any>[] = [
    { key: 't', header: 'Enquiry', cell: (e) => <div><Link to={`/enquiries/${e.id}`} onClick={(ev) => ev.stopPropagation()} className="font-medium text-ink hover:text-brand-700 hover:underline">{e.title}</Link><div className="text-xs text-muted">{e.reference} · {SERVICE_LABEL[e.serviceType]}{e.destination ? ` · ${e.destination}` : ''}</div></div> },
    { key: 'c', header: 'Customer', cell: (e) => <Link to={`/customers/${e.customer?.id}`} onClick={(ev) => ev.stopPropagation()} className="hover:underline">{personName(e.customer)}</Link> },
    { key: 's', header: 'Channel', hideOnMobile: true, cell: (e) => <SourceBadge source={e.source} /> },
    { key: 'd', header: 'Travel', hideOnMobile: true, cell: (e) => fmtDate(e.travelDate) },
    { key: 'a', header: 'Assigned', hideOnMobile: true, cell: (e) => nameOf(e.assignedToId) },
    { key: 'f', header: 'Follow-up', cell: (e) => e.followUpAt && !['CONVERTED', 'LOST'].includes(e.stage) ? <span className={isFollowUpOverdue(e) ? 'font-medium text-bad' : 'text-muted'} title={fmtDateTime(e.followUpAt)}>{relative(e.followUpAt)}</span> : <span className="text-faint">—</span> },
    {
      key: 'stage', header: 'Stage',
      cell: (e) => canManage ? (
        <div onClick={(ev) => ev.stopPropagation()}>
          <Select aria-label="Stage" className="h-8 w-48 text-xs" value={e.stage} onChange={(ev) => onMove(e, ev.target.value)} options={STAGE_OPTIONS} />
        </div>
      ) : <StageBadge stage={e.stage} />,
    },
  ];
  return <Card><DataTable columns={columns} rows={items} rowKey={(e) => e.id} onRowClick={onOpen} /></Card>;
}
