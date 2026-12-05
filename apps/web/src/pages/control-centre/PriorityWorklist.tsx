import { AlertOctagon, ArrowRight, CheckCircle2, Clock, Coins, ShieldAlert, UserX } from 'lucide-react';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { IssueDrawer, issueActionLink } from '@/components/IssueDrawer';
import {
  Badge, Button, Card, Checkbox, cx, EmptyState, ErrorState, Loading, Segmented, Select, SeverityBadge, StatusBadge,
} from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { money, relative } from '@/lib/format';
import { useApi } from '@/lib/hooks';

export interface IssueRow {
  id: string;
  ruleKey: string;
  category: 'OPERATIONAL' | 'REVENUE';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  blocking: boolean;
  title: string;
  reason: string;
  recommendedAction: string;
  actionType: string | null;
  bookingId: string | null;
  customerId: string | null;
  quotationId: string | null;
  enquiryId: string | null;
  invoiceId: string | null;
  assignedToId: string | null;
  dueAt: string | null;
  impactAmount: string | null;
  status: string;
  detectedAt: string;
  resolvedAt: string | null;
  booking: null | { id: string; reference: string; title: string; serviceType: string; healthState: string; customer: { id: string; firstName: string; lastName: string } | null };
  assignee: null | { id: string; firstName: string; lastName: string };
  priority: number;
  overdue: boolean;
}

type Quick = 'all' | 'urgent' | 'revenue' | 'operational' | 'mine' | 'unassigned';
type Sort = 'priority' | 'due' | 'money';

const SEVERITY_ORDER = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
const GROUP_LABEL: Record<string, { label: string; hint: string; stripe: string }> = {
  CRITICAL: { label: 'Critical', hint: 'Act now — customers or money directly affected', stripe: 'bg-bad' },
  HIGH: { label: 'High', hint: 'Deal with today', stripe: 'bg-risk' },
  MEDIUM: { label: 'Medium', hint: 'Plan this week', stripe: 'bg-warn' },
  LOW: { label: 'Low', hint: 'Housekeeping', stripe: 'bg-line-strong' },
};

/** Short verb for the recommended-action button, by the engine's action type. */
const ACTION_LABEL: Record<string, string> = {
  CONVERT_QUOTATION: 'Convert quotation', FOLLOW_UP_QUOTATION: 'Follow up', OPEN_ENQUIRY: 'Open enquiry', ALLOCATE_PAYMENT: 'Allocate payment',
  OPEN_INVOICE: 'Open invoice', PAYMENT_REMINDER: 'Chase payment', CREATE_INVOICE: 'Create invoice', RECORD_SUPPLIER_COST: 'Record cost',
  REVIEW_COSTS: 'Review costs', PAY_SUPPLIER: 'Pay supplier', RECORD_EXPENSE: 'Record expense', OPEN_REFUNDS: 'Review refund',
  REQUEST_DOCUMENTS: 'Request documents', OPEN_CHECKLIST: 'Open checklist', OPEN_TASKS: 'Open tasks', SEND_UPDATE: 'Send update',
  SEND_REMINDER: 'Send reminder', OPEN_COMMUNICATIONS: 'Open messages', ISSUE_TICKET: 'Issue ticket',
};

export function PriorityWorklist({ filters }: { filters: Record<string, string | undefined> }) {
  const me = useAuth((s) => s.me);
  const ccy = me?.agency?.reportingCurrency ?? 'NGN';
  const [quick, setQuick] = useState<Quick>('all');
  const [sort, setSort] = useState<Sort>('priority');
  const [showResolved, setShowResolved] = useState(false);
  const [limit, setLimit] = useState(20);
  const [openId, setOpenId] = useState<string | null>(null);

  const q = useApi<IssueRow[]>('/issues', { ...filters, status: showResolved ? 'closed' : undefined });
  const all = q.data ?? [];

  const counts = useMemo(() => ({
    all: all.length,
    urgent: all.filter((i) => i.severity === 'CRITICAL' || i.severity === 'HIGH').length,
    revenue: all.filter((i) => i.category === 'REVENUE').length,
    operational: all.filter((i) => i.category === 'OPERATIONAL').length,
    mine: all.filter((i) => i.assignedToId === me?.user.id).length,
    unassigned: all.filter((i) => !i.assignedToId).length,
  }), [all, me?.user.id]);

  const rows = useMemo(() => {
    const f = all.filter((i) => {
      switch (quick) {
        case 'urgent': return i.severity === 'CRITICAL' || i.severity === 'HIGH';
        case 'revenue': return i.category === 'REVENUE';
        case 'operational': return i.category === 'OPERATIONAL';
        case 'mine': return i.assignedToId === me?.user.id;
        case 'unassigned': return !i.assignedToId;
        default: return true;
      }
    });
    if (showResolved) return [...f].sort((a, b) => (b.resolvedAt ?? '').localeCompare(a.resolvedAt ?? ''));
    if (sort === 'due') return [...f].sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'));
    if (sort === 'money') return [...f].sort((a, b) => Number(b.impactAmount ?? 0) - Number(a.impactAmount ?? 0));
    return f; // API already returns rows sorted by priority score
  }, [all, quick, sort, showResolved, me?.user.id]);

  const visible = rows.slice(0, limit);
  const grouped = sort === 'priority' && !showResolved;
  const atStake = rows.reduce((s, i) => s + Number(i.impactAmount ?? 0), 0);
  const anyMoney = rows.some((i) => i.impactAmount != null);

  const quickOpts: { value: Quick; label: string }[] = [
    { value: 'all', label: `All${counts.all ? ` · ${counts.all}` : ''}` },
    { value: 'urgent', label: `Critical & high${counts.urgent ? ` · ${counts.urgent}` : ''}` },
    { value: 'revenue', label: 'Revenue protection' },
    { value: 'operational', label: 'Operational' },
    { value: 'mine', label: 'Assigned to me' },
    { value: 'unassigned', label: `Unassigned${counts.unassigned ? ` · ${counts.unassigned}` : ''}` },
  ];

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              <ShieldAlert className="size-4.5 text-brand-600" />
              {showResolved ? 'Recently resolved' : 'Priority worklist'}
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              {showResolved
                ? 'Issues your team closed, newest first.'
                : 'What needs attention, ordered by urgency and money at stake. Click an item to assign, resolve or snooze it.'}
            </p>
          </div>
          {!showResolved && anyMoney && atStake > 0 && (
            <div className="text-right">
              <div className="text-xs text-muted">Money at stake</div>
              <div className="text-base font-semibold tabular text-ink">{money(atStake, ccy, { compact: true })}</div>
            </div>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="max-w-full overflow-x-auto scroll-thin">
            <Segmented options={quickOpts} value={quick} onChange={(v) => { setQuick(v as Quick); setLimit(20); }} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {!showResolved && (
              <label className="flex items-center gap-2 text-xs text-muted">
                Sort
                <Select aria-label="Sort worklist" className="h-8 w-36 text-xs" value={sort} onChange={(e) => setSort(e.target.value as Sort)}
                  options={[{ value: 'priority', label: 'Priority' }, { value: 'due', label: 'Due soonest' }, { value: 'money', label: 'Money at stake' }]} />
              </label>
            )}
            <Checkbox label={<span className="text-xs">Show resolved</span>} checked={showResolved} onChange={(e) => { setShowResolved(e.target.checked); setLimit(20); }} />
          </div>
        </div>
      </div>

      {q.isLoading ? <Loading label="Checking your agency…" /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !rows.length ? (
        showResolved ? (
          <EmptyState title="No recently resolved issues" description="Resolved and automatically cleared issues will appear here." icon={<CheckCircle2 className="size-5" />} />
        ) : quick === 'all' ? (
          <EmptyState title="All clear" description="No open issues match these filters. Traview keeps checking bookings, payments and deadlines — anything that needs attention will appear here." icon={<CheckCircle2 className="size-5 text-ok" />} />
        ) : (
          <EmptyState title="Nothing in this view" description="Try another quick filter." action={<Button size="sm" onClick={() => setQuick('all')}>Show all issues</Button>} />
        )
      ) : (
        <div>
          {grouped
            ? SEVERITY_ORDER.map((sev) => {
              const items = visible.filter((i) => i.severity === sev);
              if (!items.length) return null;
              const total = rows.filter((i) => i.severity === sev).length;
              return (
                <section key={sev} aria-label={`${GROUP_LABEL[sev].label} issues`}>
                  <div className="flex items-center justify-between gap-2 border-b border-line bg-subtle/60 px-5 py-1.5">
                    <span className="flex items-center gap-2 text-xs font-semibold text-body">
                      <span className={cx('size-2 rounded-full', GROUP_LABEL[sev].stripe)} />
                      {GROUP_LABEL[sev].label} <span className="font-normal text-muted">· {total}</span>
                    </span>
                    <span className="hidden text-xs text-muted sm:inline">{GROUP_LABEL[sev].hint}</span>
                  </div>
                  <ul>{items.map((i) => <IssueItem key={i.id} issue={i} ccy={ccy} onOpen={() => setOpenId(i.id)} />)}</ul>
                </section>
              );
            })
            : <ul>{visible.map((i) => <IssueItem key={i.id} issue={i} ccy={ccy} resolved={showResolved} onOpen={() => setOpenId(i.id)} />)}</ul>}
          {rows.length > limit && (
            <div className="border-t border-line px-5 py-3 text-center">
              <Button size="sm" variant="ghost" onClick={() => setLimit((l) => l + 30)}>Show more ({rows.length - limit} remaining)</Button>
            </div>
          )}
        </div>
      )}
      <IssueDrawer issueId={openId} onClose={() => setOpenId(null)} />
    </Card>
  );
}

function IssueItem({ issue: i, ccy, onOpen, resolved }: { issue: IssueRow; ccy: string; onOpen: () => void; resolved?: boolean }) {
  const link = issueActionLink(i);
  const stripe = GROUP_LABEL[i.severity]?.stripe ?? 'bg-line-strong';
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } };
  const customer = i.booking?.customer ? `${i.booking.customer.firstName} ${i.booking.customer.lastName}` : null;
  return (
    <li
      role="button" tabIndex={0} onClick={onOpen} onKeyDown={onKey}
      className="group relative flex cursor-pointer flex-col gap-3 border-b border-line px-5 py-3.5 last:border-0 hover:bg-subtle/50 focus-visible:bg-subtle/50 sm:flex-row sm:items-center"
    >
      <span aria-hidden className={cx('absolute inset-y-0 left-0 w-1', stripe, resolved && 'opacity-40')} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <SeverityBadge severity={i.severity} />
          {i.blocking && <Badge tone="bad"><AlertOctagon className="size-3" />Blocking</Badge>}
          {i.category === 'REVENUE' && <Badge tone="brand"><Coins className="size-3" />Revenue</Badge>}
          {i.status === 'IN_PROGRESS' && <StatusBadge status="IN_PROGRESS" label="In progress" />}
          {resolved && <StatusBadge status={i.status} label={i.status === 'AUTO_RESOLVED' ? 'Cleared automatically' : 'Resolved'} />}
          <span className="min-w-0 truncate text-sm font-medium text-ink">{i.title}</span>
        </div>
        <p className="mt-1 line-clamp-1 text-xs text-muted" title={i.reason}>{i.reason}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {i.booking && (
            <Link to={`/bookings/${i.booking.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-brand-700 hover:underline">
              {i.booking.reference}
            </Link>
          )}
          {customer && <span className="text-body">{customer}</span>}
          {i.assignee
            ? <span className="text-muted">Owner: <span className="text-body">{i.assignee.firstName} {i.assignee.lastName}</span></span>
            : !resolved && <Badge tone="warn"><UserX className="size-3" />Unassigned</Badge>}
          {resolved
            ? <span className="text-muted">Resolved {relative(i.resolvedAt)}</span>
            : i.dueAt && (
              <span className={cx('inline-flex items-center gap-1', i.overdue ? 'font-medium text-bad' : 'text-muted')}>
                <Clock className="size-3" />{i.overdue ? `Overdue · due ${relative(i.dueAt)}` : `Due ${relative(i.dueAt)}`}
              </span>
            )}
          {i.impactAmount != null && Number(i.impactAmount) > 0 && (
            <span className="font-medium tabular text-ink">{money(i.impactAmount, ccy)} at stake</span>
          )}
        </div>
      </div>
      {!resolved && (
        <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end">
          {link ? (
            <Link to={link} onClick={(e) => e.stopPropagation()} title={i.recommendedAction}>
              <Button size="sm" variant={i.severity === 'CRITICAL' ? 'primary' : 'secondary'} icon={<ArrowRight className="size-3.5" />}>
                {ACTION_LABEL[i.actionType ?? ''] ?? 'Take action'}
              </Button>
            </Link>
          ) : (
            <Button size="sm" onClick={(e) => { e.stopPropagation(); onOpen(); }}>Review</Button>
          )}
          <span className="hidden max-w-56 truncate text-right text-xs text-muted lg:block" title={i.recommendedAction}>{i.recommendedAction}</span>
        </div>
      )}
    </li>
  );
}
