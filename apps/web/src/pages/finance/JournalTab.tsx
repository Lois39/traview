import { BookLock } from 'lucide-react';
import { Fragment, useState } from 'react';
import { fmtDate, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Alert, Badge, Card, CardHeader, EmptyState, ErrorState, Loading, Select, cx } from '@/components/ui';
import { useReportingCurrency } from './shared';

/**
 * Plain-language view of the append-only ledger. `natural` = +1 when the account grows
 * with money coming in/owed to the agency (assets, costs); -1 for amounts the agency owes or has earned.
 */
const ACCOUNTS: Record<string, { label: string; help: string; natural: 1 | -1 }> = {
  CASH_AND_BANK: { label: 'Cash & bank', help: 'Money held in agency accounts', natural: 1 },
  ACCOUNTS_RECEIVABLE: { label: 'Owed by customers', help: 'Invoiced but not yet paid', natural: 1 },
  CUSTOMER_DEPOSITS: { label: 'Customer deposits held', help: 'Received but not yet applied to an invoice', natural: -1 },
  SALES_REVENUE: { label: 'Sales (invoiced revenue)', help: 'Total invoiced, less credit notes', natural: -1 },
  SALES_REFUNDS: { label: 'Refunds to customers', help: 'Invoiced money paid back', natural: 1 },
  ACCOUNTS_PAYABLE: { label: 'Owed to suppliers', help: 'Confirmed costs not yet paid', natural: -1 },
  COST_OF_SALES: { label: 'Booking costs', help: 'Supplier costs and expenses on bookings', natural: 1 },
  OPERATING_EXPENSES: { label: 'Operating expenses', help: 'Overheads not tied to a booking', natural: 1 },
  FX_GAIN_LOSS: { label: 'Exchange-rate differences', help: 'Gain (negative) or loss from rate changes', natural: 1 },
};
const SOURCE_LABEL: Record<string, string> = {
  INVOICE: 'Invoice', PAYMENT: 'Customer payment', ALLOCATION: 'Payment applied', CREDIT_NOTE: 'Credit note', REFUND: 'Refund',
  SUPPLIER_BILL: 'Supplier cost', SUPPLIER_PAYMENT: 'Supplier payment', EXPENSE: 'Expense',
};

export function JournalTab() {
  const rep = useReportingCurrency();
  const [source, setSource] = useState('');
  const j = useApi<any>('/finance/journal', { take: 200, sourceType: source || undefined }, { placeholderData: (p: any) => p });
  if (j.isLoading) return <Loading />;
  if (j.error) return <ErrorState error={j.error} onRetry={() => j.refetch()} />;
  const trial: any[] = j.data.trialBalance ?? [];
  const entries: any[] = j.data.entries ?? [];
  const byId = new Map(entries.map((e) => [e.id, e]));

  return (
    <div className="space-y-5">
      <Alert tone="info" title="The books are append-only">
        Every money movement is recorded here automatically and is never edited or deleted. Corrections — reversals, credit notes, voids — are added as new
        entries that cancel the original, so the full history always remains visible. Amounts are in {rep}; each line keeps its original currency and rate.
      </Alert>

      <Card>
        <CardHeader title="Account balances" description="Running totals for each part of the business since the agency started using Traview" />
        {!trial.length ? <EmptyState title="Nothing recorded yet" /> : (
          <div className="divide-y divide-line">
            {Object.keys(ACCOUNTS).filter((k) => trial.some((t) => t.account === k)).concat(trial.map((t) => t.account).filter((a) => !ACCOUNTS[a])).map((k) => {
              const t = trial.find((x) => x.account === k);
              const meta = ACCOUNTS[k] ?? { label: k, help: '', natural: 1 as const };
              const v = Number(t.balance) * meta.natural;
              return (
                <div key={k} className="flex items-center justify-between gap-4 px-5 py-3">
                  <div className="min-w-0"><div className="text-sm font-medium text-ink">{meta.label}</div><div className="text-xs text-muted">{meta.help}</div></div>
                  <div className={cx('text-sm font-semibold tabular', v < 0 ? 'text-bad' : 'text-ink')}>{money(v, rep)}</div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Recent entries" description="Latest 200 movements, newest first"
          actions={<Select aria-label="Filter by source" className="w-48" value={source} onChange={(e) => setSource(e.target.value)} placeholder="All sources" options={Object.entries(SOURCE_LABEL).map(([value, label]) => ({ value, label }))} />} />
        {!entries.length ? <EmptyState icon={<BookLock className="size-5" />} title="No entries" /> : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="border-b border-line bg-subtle/60 text-left text-xs text-muted"><th className="px-4 py-2.5 font-medium">#</th><th className="px-4 py-2.5 font-medium">Date</th><th className="px-4 py-2.5 font-medium">What happened</th><th className="px-4 py-2.5 font-medium">Effect</th><th className="px-4 py-2.5 text-right font-medium">Amount</th></tr></thead>
              <tbody>
                {entries.map((e) => {
                  const amount = e.lines.reduce((s: number, l: any) => s + Number(l.debit), 0);
                  const isReversal = !!e.reversalOfId;
                  return (
                    <Fragment key={e.id}>
                      <tr className={cx('border-b border-line align-top last:border-0', isReversal && 'bg-subtle/40')}>
                        <td className="px-4 py-3 text-xs text-muted tabular">{e.entryNo}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-body">{fmtDate(e.entryDate)}</td>
                        <td className="px-4 py-3">
                          <div className="text-ink">{e.description}</div>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            <Badge>{SOURCE_LABEL[e.sourceType] ?? e.sourceType}</Badge>
                            {isReversal && <Badge tone="warn">Reversal{byId.get(e.reversalOfId) ? ` of #${byId.get(e.reversalOfId).entryNo}` : ''}</Badge>}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-body">
                          {e.lines.map((l: any) => {
                            const meta = ACCOUNTS[l.account];
                            const signed = (Number(l.debit) - Number(l.credit)) * (meta?.natural ?? 1);
                            return <div key={l.id}>{meta?.label ?? l.account} <span className={signed >= 0 ? 'text-ok' : 'text-bad'}>{signed >= 0 ? '↑' : '↓'} {money(Math.abs(signed), rep)}</span>{l.currency !== rep && Number(l.originalAmount) > 0 && <span className="text-muted"> ({money(l.originalAmount, l.currency)} @ {Number(l.fxRate).toLocaleString()})</span>}</div>;
                          })}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular">{money(amount, rep)}</td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
