import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CreateInvoiceModal, ExpenseModal, RecordPaymentModal, SupplierCostModal } from '@/components/finance-dialogs';
import { useCan } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { EmptyState, PageHeader, Tabs } from '@/components/ui';
import { ExpensesTab } from './ExpensesTab';
import { InvoicesTab } from './InvoicesTab';
import { JournalTab } from './JournalTab';
import { OverviewTab } from './OverviewTab';
import { PaymentsTab } from './PaymentsTab';
import { RefundsTab } from './RefundsTab';
import { RevenueProtectionTab } from './RevenueProtectionTab';
import { SuppliersTab } from './SuppliersTab';

type Dialog = 'payment' | 'invoice' | 'expense' | 'cost' | null;

const DESCRIPTIONS: Record<string, string> = {
  overview: 'Money owed to you, money you owe, and cash actually collected.',
  invoices: 'What customers have been billed. Invoiced is not the same as collected.',
  payments: 'Money actually received from customers, and which invoices it was applied to.',
  suppliers: 'Supplier costs and payments. A recorded cost, a received bill and a payment are tracked separately.',
  expenses: 'Booking expenses and agency overheads.',
  refunds: 'Money returned to customers — always linked to the original payment and approved first.',
  'revenue-protection': 'Revenue the agency is at risk of losing, and bookings whose profit cannot yet be calculated.',
  journal: 'The append-only record of every money movement.',
};

export default function FinancePage() {
  const { tab = 'overview' } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const can = useCan();
  const [dialog, setDialog] = useState<Dialog>(null);

  // ?record=1 (e.g. from the command bar or a booking) opens Record payment directly.
  useEffect(() => {
    if (sp.get('record') === '1' && can('finance.manage')) {
      setDialog('payment');
      const next = new URLSearchParams(sp);
      next.delete('record');
      setSp(next, { replace: true });
    }
  }, [sp]);

  const refunds = useApi<any[]>('/refunds', { status: 'PENDING' });
  const issues = useApi<any[]>('/issues', { category: 'REVENUE' });

  const tabs = [
    { value: 'overview', label: 'Overview' },
    { value: 'invoices', label: 'Invoices' },
    { value: 'payments', label: 'Payments' },
    { value: 'suppliers', label: 'Suppliers' },
    { value: 'expenses', label: 'Expenses' },
    { value: 'refunds', label: 'Refunds', count: refunds.data?.length },
    { value: 'revenue-protection', label: 'Revenue protection', count: issues.data?.length },
    { value: 'journal', label: 'Books', hidden: !can('finance.approve') },
  ];
  const known = tabs.some((t) => t.value === tab && !t.hidden);
  const close = () => setDialog(null);

  return (
    <div>
      <PageHeader title="Finance" description={DESCRIPTIONS[tab] ?? DESCRIPTIONS.overview} />
      <Tabs className="mb-5" tabs={tabs} value={tab} onChange={(v) => nav(v === 'overview' ? '/finance' : `/finance/${v}`)} />

      {!known ? <EmptyState title="Section not found" description="Pick one of the finance tabs above." />
        : tab === 'overview' ? <OverviewTab onAction={setDialog} />
          : tab === 'invoices' ? <InvoicesTab onCreate={() => setDialog('invoice')} />
            : tab === 'payments' ? <PaymentsTab onRecord={() => setDialog('payment')} />
              : tab === 'suppliers' ? <SuppliersTab />
                : tab === 'expenses' ? <ExpensesTab onRecord={() => setDialog('expense')} />
                  : tab === 'refunds' ? <RefundsTab />
                    : tab === 'revenue-protection' ? <RevenueProtectionTab />
                      : <JournalTab />}

      {dialog === 'payment' && <RecordPaymentModal open onClose={close} />}
      {dialog === 'invoice' && <CreateInvoiceModal open onClose={close} onDone={(inv) => inv?.id && nav(`/finance/invoices/${inv.id}`)} />}
      {dialog === 'expense' && <ExpenseModal open onClose={close} />}
      {dialog === 'cost' && <SupplierCostModal open onClose={close} />}
    </div>
  );
}
