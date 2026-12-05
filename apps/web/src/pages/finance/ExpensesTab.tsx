import { Banknote, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { EXPENSE_CATEGORIES } from '@/components/finance-dialogs';
import { post } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, METHOD_LABEL, money } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, ErrorState, Field, IconButton, Input, Select, cx, type Column } from '@/components/ui';
import { Amount, BookingLink, CorrectionNote, FINANCE_INVALIDATE, useReportingCurrency } from './shared';

export function ExpensesTab({ onRecord }: { onRecord: () => void }) {
  const can = useCan();
  const rep = useReportingCurrency();
  const [f, setF] = useState({ category: '', from: '', to: '' });
  const list = useApi<any[]>('/expenses', {
    category: f.category || undefined,
    from: f.from ? new Date(`${f.from}T00:00:00`).toISOString() : undefined, to: f.to ? new Date(`${f.to}T23:59:59`).toISOString() : undefined,
  }, { placeholderData: (p: any) => p });
  const [reversing, setReversing] = useState<any | null>(null);
  const reverse = useAction((reason: string) => post(`/expenses/${reversing.id}/reverse`, { reason }), { success: 'Expense reversed — the original stays on record', invalidate: FINANCE_INVALIDATE, onSuccess: () => setReversing(null) });

  const posted = (list.data ?? []).filter((e) => e.status === 'POSTED');
  const total = posted.reduce((s, e) => s + Number(e.reportingAmount), 0);

  const columns: Column<any>[] = [
    { key: 'date', header: 'Date', cell: (e) => fmtDate(e.expenseDate) },
    {
      key: 'desc', header: 'Expense', cell: (e) => (
        <div className={cx(e.status === 'REVERSED' && 'text-muted')}>
          <div className={cx('font-medium', e.status === 'REVERSED' ? 'line-through' : 'text-ink')}>{e.description}</div>
          <div className="text-xs text-muted">{e.number}{e.method ? ` · ${METHOD_LABEL[e.method] ?? e.method}` : ''}{e.reference ? ` · ${e.reference}` : ''}</div>
          {e.status === 'REVERSED' && <CorrectionNote label="Reversed" reason={e.reversalReason} at={e.reversedAt} />}
        </div>
      ),
    },
    { key: 'category', header: 'Category', cell: (e) => <Badge>{e.category}</Badge> },
    { key: 'booking', header: 'Booking', hideOnMobile: true, cell: (e) => e.booking ? <BookingLink booking={e.booking} /> : <span className="text-xs text-muted">Agency overhead</span> },
    { key: 'amount', header: 'Amount', align: 'right', cell: (e) => <Amount value={e.amount} currency={e.currency} reportingAmount={e.reportingAmount} strike={e.status === 'REVERSED'} className="font-medium" /> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right',
      cell: (e) => e.status === 'POSTED' && can('finance.approve') && <IconButton label={`Reverse expense ${e.number}`} onClick={() => setReversing(e)}><Undo2 className="size-4" /></IconButton>,
    },
  ];

  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3">
        <Field label="Category"><Select className="w-52" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="All categories" options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }))} /></Field>
        <Field label="From"><Input type="date" className="w-40" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="To"><Input type="date" className="w-40" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        <div className="pb-2 text-sm text-muted">Total shown: <span className="font-semibold text-ink tabular">{money(total, rep)}</span> <span className="text-xs">(excludes reversed)</span></div>
        {can('finance.manage') && <Button variant="primary" className="ml-auto" icon={<Banknote className="size-4" />} onClick={onRecord}>Record expense</Button>}
      </div>
      {list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <DataTable columns={columns} rows={list.data} rowKey={(e) => e.id} loading={list.isLoading}
          empty={<EmptyState title={f.category || f.from || f.to ? 'No expenses match these filters' : 'No expenses recorded'} description="Booking expenses reduce that booking's profit; overheads are agency costs." action={can('finance.manage') && <Button variant="primary" onClick={onRecord}>Record expense</Button>} />} />
      )}
      <ConfirmDialog open={!!reversing} onClose={() => setReversing(null)} onConfirm={(r) => reverse.mutate(r)} loading={reverse.isPending} tone="danger" reason
        title={`Reverse expense ${reversing?.number ?? ''}`} confirmLabel="Reverse expense" reasonLabel="Why is this expense being reversed?"
        description={reversing && <>This cancels the effect of <strong>{money(reversing.amount, reversing.currency)}</strong> ({reversing.description}). The original record is kept and shown as reversed — nothing is deleted.</>} />
    </Card>
  );
}
