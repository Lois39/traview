import {
  Bell, Building2, CreditCard, FileCheck2, FileText, Globe2, History, LifeBuoy, Mail, MapPin, UserRound, Wallet, Workflow,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Navigate, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth, useCan } from '@/lib/auth';
import { cx, EmptyState, PageHeader, Select } from '@/components/ui';
import { BranchesSection, InvoicesSection, PaymentsSection, ProfileSection, RegionSection, SupportSection } from './AgencySections';
import { NotificationsSection, TemplatesSection } from './CommsSections';
import { VisaTemplatesSection, WorkflowSection } from './OpsSections';
import { AccountSection, AuditSection, BillingSection } from './AccountSections';

interface Section { key: string; label: string; icon: ReactNode; perm?: string; group: string; render: () => ReactNode }

const SECTIONS: Section[] = [
  { key: 'profile', group: 'Agency', label: 'Business profile', icon: <Building2 className="size-4" />, perm: 'settings.manage', render: () => <ProfileSection /> },
  { key: 'region', group: 'Agency', label: 'Currencies & region', icon: <Globe2 className="size-4" />, perm: 'settings.manage', render: () => <RegionSection /> },
  { key: 'invoices', group: 'Agency', label: 'Invoices & numbering', icon: <FileText className="size-4" />, perm: 'settings.manage', render: () => <InvoicesSection /> },
  { key: 'branches', group: 'Agency', label: 'Branches', icon: <MapPin className="size-4" />, perm: 'settings.manage', render: () => <BranchesSection /> },
  { key: 'templates', group: 'Communication', label: 'Message templates', icon: <Mail className="size-4" />, perm: 'settings.manage', render: () => <TemplatesSection /> },
  { key: 'notifications', group: 'Communication', label: 'Notification preferences', icon: <Bell className="size-4" />, perm: 'settings.manage', render: () => <NotificationsSection /> },
  { key: 'workflow', group: 'Operations', label: 'Workflow settings', icon: <Workflow className="size-4" />, perm: 'settings.manage', render: () => <WorkflowSection /> },
  { key: 'visa', group: 'Operations', label: 'Visa checklist templates', icon: <FileCheck2 className="size-4" />, perm: 'settings.manage', render: () => <VisaTemplatesSection /> },
  { key: 'payments', group: 'Money', label: 'Payments', icon: <Wallet className="size-4" />, perm: 'settings.manage', render: () => <PaymentsSection /> },
  { key: 'billing', group: 'Money', label: 'Billing & subscription', icon: <CreditCard className="size-4" />, perm: 'billing.manage', render: () => <BillingSection /> },
  { key: 'support', group: 'Security', label: 'Support access', icon: <LifeBuoy className="size-4" />, perm: 'settings.manage', render: () => <SupportSection /> },
  { key: 'audit', group: 'Security', label: 'Audit trail', icon: <History className="size-4" />, perm: 'audit.view', render: () => <AuditSection /> },
  { key: 'account', group: 'Personal', label: 'My account', icon: <UserRound className="size-4" />, render: () => <AccountSection /> },
];

export default function SettingsPage() {
  const { tab } = useParams();
  const can = useCan();
  const location = useLocation();
  const navigate = useNavigate();
  const sub = useAuth((s) => s.me?.agency?.subscription);
  const visible = SECTIONS.filter((s) => !s.perm || can(s.perm));
  const lapsed = sub && ['EXPIRED', 'CANCELLED', 'GRACE', 'PAST_DUE'].includes(sub.status);

  if (!tab) {
    const first = lapsed && can('billing.manage') ? 'billing' : visible[0]?.key ?? 'account';
    return <Navigate to={`/settings/${first}${location.search}`} replace />;
  }
  const active = SECTIONS.find((s) => s.key === tab);
  const allowed = active && (!active.perm || can(active.perm));
  const groups = Array.from(new Set(visible.map((s) => s.group)));

  return (
    <div>
      <PageHeader title="Settings" description="Configure your agency, how Traview communicates with customers, and your subscription." />
      <div className="grid gap-5 lg:grid-cols-[230px_1fr]">
        {/* Mobile: compact select */}
        <div className="lg:hidden">
          <label htmlFor="settings-section" className="sr-only">Settings section</label>
          <Select id="settings-section" value={active?.key ?? ''} onChange={(e) => navigate(`/settings/${e.target.value}`)}>
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {visible.filter((s) => s.group === g).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </optgroup>
            ))}
          </Select>
        </div>
        <nav aria-label="Settings sections" className="hidden lg:block">
          <div className="sticky top-20 space-y-4">
            {groups.map((g) => (
              <div key={g}>
                <div className="mb-1 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-faint">{g}</div>
                {visible.filter((s) => s.group === g).map((s) => (
                  <NavLink key={s.key} to={`/settings/${s.key}`}
                    className={({ isActive }) => cx('flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors', isActive ? 'bg-brand-50 text-brand-700' : 'text-body hover:bg-subtle hover:text-ink')}>
                    {s.icon}{s.label}
                  </NavLink>
                ))}
              </div>
            ))}
          </div>
        </nav>
        <section className="min-w-0" aria-label={active?.label}>
          {!active ? (
            <EmptyState title="Settings page not found" description="Choose a section from the menu." />
          ) : !allowed ? (
            <EmptyState title="You don’t have access to this section" description="Ask your agency owner to update your role’s permissions." />
          ) : active.render()}
        </section>
      </div>
    </div>
  );
}
