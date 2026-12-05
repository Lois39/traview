import { BarChart3, Download, FileBarChart, Info } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Alert, Button, Card, CardBody, CardHeader, cx, EmptyState, ErrorState, Field, Input, Loading, Money, PageHeader, Select } from '@/components/ui';
import { download } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, SOURCE_LABEL, toDateInput } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { ReportChart, hasChart } from './ReportChart';

interface ReportMeta { key: string; title: string; group: 'Operational' | 'Financial' | 'Team' }
export interface ReportColumn { key: string; label: string; type?: 'money' | 'number' | 'date' | 'text' }
export interface ReportData { title: string; columns: ReportColumn[]; rows: Record<string, any>[]; totals?: Record<string, any>; note?: string; currency: string; from: string; to: string }

const GROUPS: ReportMeta['group'][] = ['Operational', 'Financial', 'Team'];
const DESCRIPTIONS: Record<string, string> = {
  'bookings-by-service': 'How many flights, visas, tours and other services you sold, and how they ended.',
  'bookings-by-status': 'Where every active booking sits in its workflow right now.',
  'upcoming-departures': 'Customers travelling soon, with payment and health status.',
  'visa-progress': 'Applications being prepared, awaiting decision, approved or refused.',
  'enquiry-conversion': 'Which channels bring enquiries that turn into bookings.',
  'revenue-by-period': 'Monthly invoiced revenue against cash actually collected and costs.',
  'revenue-by-service': 'Revenue and calculable profit per service type.',
  collections: 'Every payment received in the period.',
  receivables: 'What customers still owe, oldest first.',
  payables: 'What you still owe suppliers.',
  expenses: 'Business expenses grouped by category.',
  profitability: 'Profit per booking — only where supplier costs are recorded.',
  refunds: 'Refunds requested, approved and paid.',
  'revenue-by-employee': 'Revenue handled by each member of staff.',
  'employee-activity': 'What each employee did and what is still on their plate.',
  'overdue-tasks': 'Tasks past their due date, and who owns them.',
};
/** Reports that are point-in-time snapshots and ignore the date range. */
const SNAPSHOT = new Set(['bookings-by-status', 'upcoming-departures', 'receivables', 'payables', 'overdue-tasks']);

const PRESETS = [
  { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: 'ytd', label: 'This year' }, { value: '365', label: 'Last 12 months' }, { value: 'custom', label: 'Custom' },
];
function presetRange(p: string) {
  const now = new Date();
  if (p === 'ytd') return { from: toDateInput(new Date(now.getFullYear(), 0, 1)), to: toDateInput(now) };
  const days = Number(p) || 365;
  return { from: toDateInput(new Date(now.getTime() - days * 86_400_000)), to: toDateInput(now) };
}

export default function ReportsPage() {
  const { key } = useParams();
  const navigate = useNavigate();
  const list = useApi<ReportMeta[]>('/reports', undefined, { staleTime: 300_000 });
  const reports = list.data ?? [];
  const selected = reports.find((r) => r.key === key);

  return (
    <div>
      <PageHeader title="Reports" description="Operational, financial and team reports. All money is shown in your reporting currency; export any report to CSV." />
      {list.isLoading ? <Loading /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <div className="grid gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <nav aria-label="Reports" className="lg:sticky lg:top-4 lg:self-start">
            {/* Mobile: compact selector */}
            <div className="lg:hidden">
              <Select aria-label="Choose a report" value={key ?? ''} onChange={(e) => navigate(e.target.value ? `/reports/${e.target.value}` : '/reports')} placeholder="Choose a report…">
                {GROUPS.map((g) => {
                  const items = reports.filter((r) => r.group === g);
                  return items.length ? <optgroup key={g} label={g}>{items.map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}</optgroup> : null;
                })}
              </Select>
            </div>
            <Card className="hidden overflow-hidden lg:block">
              {GROUPS.map((g) => {
                const items = reports.filter((r) => r.group === g);
                if (!items.length) return null;
                return (
                  <div key={g} className="border-b border-line py-2 last:border-0">
                    <div className="px-4 pb-1 pt-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{g}</div>
                    <ul>
                      {items.map((r) => (
                        <li key={r.key}>
                          <Link to={`/reports/${r.key}`} aria-current={r.key === key ? 'page' : undefined}
                            className={cx('block border-l-2 px-4 py-1.5 text-sm', r.key === key ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-transparent text-body hover:bg-subtle hover:text-ink')}>
                            {r.title}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
              {!reports.some((r) => r.group === 'Financial') && (
                <p className="border-t border-line px-4 py-3 text-xs text-muted">Financial reports need the “financial reports” permission.</p>
              )}
            </Card>
          </nav>

          <div className="min-w-0">
            {key && !selected ? (
              <Card><EmptyState title="Report not available" description="This report doesn't exist or your role doesn't have access to it." action={<Link to="/reports"><Button size="sm">All reports</Button></Link>} /></Card>
            ) : selected ? (
              <ReportView key={selected.key} meta={selected} />
            ) : (
              <ReportIndex reports={reports} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ReportIndex({ reports }: { reports: ReportMeta[] }) {
  return (
    <div className="space-y-5">
      {GROUPS.map((g) => {
        const items = reports.filter((r) => r.group === g);
        if (!items.length) return null;
        return (
          <section key={g}>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{g}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((r) => (
                <Link key={r.key} to={`/reports/${r.key}`} className="group rounded-xl border border-line bg-surface p-4 shadow-card transition-colors hover:border-brand-300">
                  <div className="flex items-center gap-2 text-sm font-medium text-ink">
                    {hasChart(r.key) ? <BarChart3 className="size-4 text-brand-600" /> : <FileBarChart className="size-4 text-muted" />}{r.title}
                  </div>
                  <p className="mt-1 text-xs text-muted">{DESCRIPTIONS[r.key]}</p>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ReportView({ meta }: { meta: ReportMeta }) {
  const reporting = useAuth((s) => s.me?.agency?.reportingCurrency ?? 'NGN');
  const [preset, setPreset] = useState('365');
  const [range, setRange] = useState(presetRange('365'));
  const [exporting, setExporting] = useState(false);
  const snapshot = SNAPSHOT.has(meta.key);
  const query = snapshot ? {} : { from: range.from || undefined, to: range.to || undefined };
  const q = useApi<ReportData>(`/reports/${meta.key}`, query);
  const r = q.data;
  const ccy = r?.currency ?? reporting;

  const onPreset = (p: string) => { setPreset(p); if (p !== 'custom') setRange(presetRange(p)); };
  const exportCsv = async () => {
    setExporting(true);
    try {
      await download(`/reports/${meta.key}`, { ...query, format: 'csv' }, `${meta.key}-${toDateInput(new Date())}.csv`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setExporting(false); }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <div className="text-xs font-medium text-muted">{meta.group} report</div>
            <h2 className="text-base font-semibold text-ink">{r?.title ?? meta.title}</h2>
            <p className="mt-0.5 text-xs text-muted">{DESCRIPTIONS[meta.key]}</p>
          </div>
          <Button icon={<Download className="size-4" />} loading={exporting} disabled={!r?.rows.length} onClick={exportCsv}>Export CSV</Button>
        </div>
        <div className="flex flex-wrap items-end gap-3 border-t border-line px-5 py-3">
          {snapshot ? (
            <p className="flex items-center gap-1.5 text-xs text-muted"><Info className="size-3.5" />This report shows the current position, so it is not filtered by date.</p>
          ) : (
            <>
              <Field label="Period" htmlFor="rp-preset" className="w-44">
                <Select id="rp-preset" value={preset} onChange={(e) => onPreset(e.target.value)} options={PRESETS} />
              </Field>
              <Field label="From" htmlFor="rp-from">
                <Input id="rp-from" type="date" value={range.from} max={range.to || undefined} onChange={(e) => { setPreset('custom'); setRange({ ...range, from: e.target.value }); }} />
              </Field>
              <Field label="To" htmlFor="rp-to">
                <Input id="rp-to" type="date" value={range.to} min={range.from || undefined} onChange={(e) => { setPreset('custom'); setRange({ ...range, to: e.target.value }); }} />
              </Field>
              {r && <span className="pb-2 text-xs text-muted">{fmtDate(r.from)} – {fmtDate(r.to)}</span>}
            </>
          )}
        </div>
      </Card>

      {q.isLoading ? <Card><Loading label="Running report…" /></Card> : q.error ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : r && (
        <>
          {r.note && <Alert tone="info">{r.note}</Alert>}
          {hasChart(meta.key) && r.rows.length > 0 && (
            <Card>
              <CardHeader title="Chart" description={meta.key === 'revenue-by-period' ? 'Revenue is invoiced value; cash collected is money actually received.' : undefined} />
              <CardBody><ReportChart reportKey={meta.key} rows={r.rows} currency={ccy} /></CardBody>
            </Card>
          )}
          <Card className="overflow-hidden">
            <CardHeader title="Data" description={`${r.rows.length} row${r.rows.length === 1 ? '' : 's'}`} />
            <ReportTable report={r} currency={ccy} />
          </Card>
        </>
      )}
    </div>
  );
}

const isNumeric = (v: unknown) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const LABELS: Record<string, string> = { ...SOURCE_LABEL, FLIGHT: 'Flight', VISA: 'Visa', TOUR: 'Tour', OTHER: 'Other', AT_RISK: 'At risk', ATTENTION: 'Needs attention' };

function formatCell(v: any, c: ReportColumn, ccy: string): React.ReactNode {
  if (v === null || v === undefined || v === '') return <span className="text-faint">—</span>;
  switch (c.type) {
    case 'money':
      // Some money columns carry an explanatory string (e.g. "Not calculable") — show it as-is, never as zero.
      return isNumeric(v) ? <MoneyCell value={v} ccy={ccy} /> : <span className="text-xs italic text-muted">{String(v)}</span>;
    case 'date': return fmtDate(v);
    case 'number': return isNumeric(v) ? Number(v).toLocaleString('en-NG') : String(v);
    default:
      if (typeof v === 'string' && /^[A-Z][A-Z_]+$/.test(v)) return LABELS[v] ?? v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');
      return String(v);
  }
}

function MoneyCell({ value, ccy }: { value: any; ccy: string }) {
  return <Money value={value} currency={ccy} className={cx(Number(value) < 0 && 'text-bad')} />;
}

function ReportTable({ report: r, currency }: { report: ReportData; currency: string }) {
  if (!r.rows.length) return <EmptyState title="No data for this period" description="Try a wider date range." />;
  const right = (c: ReportColumn) => c.type === 'money' || c.type === 'number' || c.key === 'rate' || c.key === 'margin';
  return (
    <div className="overflow-x-auto scroll-thin">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-line bg-subtle/60 text-left text-xs font-medium text-muted">
            {r.columns.map((c) => <th key={c.key} scope="col" className={cx('whitespace-nowrap px-4 py-2.5 font-medium', right(c) && 'text-right')}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {r.rows.map((row, i) => (
            <tr key={i} className="border-b border-line last:border-0 hover:bg-subtle/40">
              {r.columns.map((c) => <td key={c.key} className={cx('px-4 py-2.5 align-middle', right(c) && 'text-right tabular')}>{formatCell(row[c.key], c, currency)}</td>)}
            </tr>
          ))}
        </tbody>
        {r.totals && (
          <tfoot>
            <tr className="border-t-2 border-line-strong bg-subtle/60 font-semibold text-ink">
              {r.columns.map((c) => <td key={c.key} className={cx('px-4 py-2.5', right(c) && 'text-right tabular')}>{r.totals![c.key] !== undefined ? formatCell(r.totals![c.key], c, currency) : ''}</td>)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
