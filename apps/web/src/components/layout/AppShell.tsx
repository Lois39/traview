import {
  Bell, BarChart3, Briefcase, CheckSquare, FileText, Gauge, LogOut, Map, Menu as MenuIcon, Plane, Plus, Search,
  Settings, ShieldCheck, Stamp, Users, UsersRound, Wallet, X, MessageSquareQuote, CalendarRange,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { post } from '@/lib/api';
import { useAuth, useCan } from '@/lib/auth';
import { fmtDate, relative } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { Alert, Avatar, Button, cx, Menu, MenuItem } from '../ui';

interface NavItem { to: string; label: string; icon: ReactNode; perm?: string; end?: boolean }
const NAV: { section?: string; items: NavItem[] }[] = [
  { items: [{ to: '/control-centre', label: 'Control Centre', icon: <Gauge className="size-4" />, perm: 'dashboard.view' }] },
  {
    section: 'Sales',
    items: [
      { to: '/customers', label: 'Customers', icon: <Users className="size-4" />, perm: 'customers.view' },
      { to: '/enquiries', label: 'Enquiries & Quotations', icon: <MessageSquareQuote className="size-4" />, perm: 'enquiries.view' },
    ],
  },
  {
    section: 'Operations',
    items: [
      { to: '/bookings', label: 'Bookings & Services', icon: <Briefcase className="size-4" />, perm: 'bookings.view' },
      { to: '/flights', label: 'Flight Desk', icon: <Plane className="size-4" />, perm: 'bookings.view' },
      { to: '/visas', label: 'Visa Desk', icon: <Stamp className="size-4" />, perm: 'bookings.view' },
      { to: '/tours', label: 'Tours & Packages', icon: <Map className="size-4" />, perm: 'bookings.view' },
      { to: '/tasks', label: 'Tasks & Work', icon: <CheckSquare className="size-4" /> },
    ],
  },
  {
    section: 'Business',
    items: [
      { to: '/finance', label: 'Finance', icon: <Wallet className="size-4" />, perm: 'finance.view' },
      { to: '/documents', label: 'Documents', icon: <FileText className="size-4" />, perm: 'documents.view' },
      { to: '/reports', label: 'Reports', icon: <BarChart3 className="size-4" />, perm: 'reports.view' },
      { to: '/team', label: 'Team', icon: <UsersRound className="size-4" />, perm: 'team.view' },
      { to: '/settings', label: 'Settings', icon: <Settings className="size-4" /> },
    ],
  },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const can = useCan();
  const me = useAuth((s) => s.me);
  return (
    <div className="flex h-full flex-col">
      <Link to="/control-centre" className="flex items-center gap-2.5 px-5 py-4" onClick={onNavigate}>
        <span className="flex size-8 items-center justify-center rounded-lg bg-brand-600 text-white"><Plane className="size-4 -rotate-45" /></span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-ink">Traview</span>
          <span className="block truncate text-xs text-muted">{me?.agency?.name}</span>
        </span>
      </Link>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4 scroll-thin">
        {NAV.map((group, i) => {
          const items = group.items.filter((it) => !it.perm || can(it.perm));
          if (!items.length) return null;
          return (
            <div key={i}>
              {group.section && <div className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-faint">{group.section}</div>}
              {items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.end} onClick={onNavigate}
                  className={({ isActive }) => cx('flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors', isActive ? 'bg-brand-50 text-brand-700' : 'text-body hover:bg-subtle hover:text-ink')}>
                  {it.icon}{it.label}
                </NavLink>
              ))}
            </div>
          );
        })}
      </nav>
      {me?.user.platformRole && (
        <Link to="/platform" className="mx-3 mb-3 flex items-center gap-2 rounded-lg border border-line px-2.5 py-2 text-xs font-medium text-muted hover:text-ink"><ShieldCheck className="size-4" /> Platform admin</Link>
      )}
    </div>
  );
}

function Notifications() {
  const navigate = useNavigate();
  const { data } = useApi<any>('/notifications', undefined, { refetchInterval: 60_000 });
  const markRead = useAction(() => post('/notifications/read', {}), { invalidate: ['/notifications'] });
  return (
    <Menu trigger={
      <button type="button" aria-label="Notifications" className="relative inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-ink">
        <Bell className="size-4" />
        {data?.unread > 0 && <span className="absolute right-1.5 top-1.5 flex size-4 items-center justify-center rounded-full bg-bad text-[10px] font-semibold text-white">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
    }>
      <div className="w-80 max-w-[90vw]">
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <span className="text-sm font-semibold text-ink">Notifications</span>
          {data?.unread > 0 && <button className="text-xs text-brand-700 hover:underline" onClick={() => markRead.mutate(undefined)}>Mark all read</button>}
        </div>
        <div className="max-h-96 overflow-y-auto scroll-thin">
          {!data?.items?.length && <div className="px-3 py-6 text-center text-sm text-muted">You're all caught up</div>}
          {data?.items?.map((n: any) => (
            <MenuItem key={n.id} onClick={() => n.link && navigate(n.link)}>
              <span className="block min-w-0">
                <span className={cx('block text-sm', n.readAt ? 'text-body' : 'font-medium text-ink')}>{n.title}</span>
                {n.body && <span className="block truncate text-xs text-muted">{n.body}</span>}
                <span className="block text-xs text-faint">{relative(n.createdAt)}</span>
              </span>
            </MenuItem>
          ))}
        </div>
      </div>
    </Menu>
  );
}

function QuickCreate() {
  const navigate = useNavigate();
  const can = useCan();
  return (
    <Menu trigger={<Button variant="primary" size="sm" icon={<Plus className="size-4" />}><span className="hidden sm:inline">New</span></Button>}>
      {can('enquiries.manage') && <MenuItem onClick={() => navigate('/enquiries?new=1')}>Enquiry</MenuItem>}
      {can('customers.manage') && <MenuItem onClick={() => navigate('/customers/new')}>Customer</MenuItem>}
      {can('quotations.manage') && <MenuItem onClick={() => navigate('/quotations/new')}>Quotation</MenuItem>}
      {can('bookings.manage') && <MenuItem onClick={() => navigate('/bookings/new?type=FLIGHT')}>Flight booking</MenuItem>}
      {can('bookings.manage') && <MenuItem onClick={() => navigate('/bookings/new?type=VISA')}>Visa application</MenuItem>}
      {can('bookings.manage') && <MenuItem onClick={() => navigate('/bookings/new?type=TOUR')}>Tour booking</MenuItem>}
      {can('finance.manage') && <MenuItem onClick={() => navigate('/finance/payments?record=1')}>Record payment</MenuItem>}
      {can('tasks.manage') && <MenuItem onClick={() => navigate('/tasks?new=1')}>Task</MenuItem>}
    </Menu>
  );
}

function GlobalSearch() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <form className="relative hidden w-full max-w-md md:block" onSubmit={(e) => { e.preventDefault(); if (q.trim()) navigate(`/bookings?q=${encodeURIComponent(q.trim())}`); }}>
      <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-faint" />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bookings, PNRs, customers…"
        className="h-9 w-full rounded-lg border border-line bg-subtle pl-9 pr-3 text-sm placeholder:text-faint focus:border-brand-500 focus:bg-surface focus:outline-none" />
    </form>
  );
}

function UserMenu() {
  const me = useAuth((s) => s.me)!;
  const clear = useAuth((s) => s.clear);
  const navigate = useNavigate();
  const name = `${me.user.firstName} ${me.user.lastName}`;
  return (
    <Menu trigger={
      <button type="button" className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-subtle">
        <Avatar name={name} />
        <span className="hidden text-left lg:block"><span className="block text-xs font-medium text-ink">{name}</span><span className="block text-[11px] text-muted">{me.membership?.role.name}</span></span>
      </button>
    }>
      <div className="border-b border-line px-3 py-2 text-xs text-muted">{me.user.email}</div>
      <MenuItem onClick={() => navigate('/settings/account')}>My account</MenuItem>
      <MenuItem icon={<LogOut className="size-4" />} onClick={async () => { await post('/auth/logout', {}).catch(() => null); clear(); navigate('/login'); }}>Sign out</MenuItem>
    </Menu>
  );
}

/** Account-level banners: unverified email, trial, grace period, lapsed subscription. */
function Banners() {
  const me = useAuth((s) => s.me);
  const can = useCan();
  const [sent, setSent] = useState(false);
  const resend = useAction(() => post('/auth/resend-verification', {}), { success: 'Verification email sent', onSuccess: () => setSent(true) });
  const sub = me?.agency?.subscription;
  return (
    <div className="space-y-2 empty:hidden">
      {me && !me.user.emailVerified && (
        <Alert tone="warn" title="Please verify your email address" action={!sent && <Button size="sm" loading={resend.isPending} onClick={() => resend.mutate(undefined)}>Resend link</Button>}>
          We sent a verification link to {me.user.email}.
        </Alert>
      )}
      {sub?.status === 'TRIALING' && sub.trialEndsAt && (
        <Alert tone="info" title={`Free trial — ends ${fmtDate(sub.trialEndsAt)}`} action={can('billing.manage') && <Link to="/settings/billing"><Button size="sm">Choose a plan</Button></Link>}>
          You're on the {sub.plan.name} plan trial.
        </Alert>
      )}
      {(sub?.status === 'GRACE' || sub?.status === 'PAST_DUE') && (
        <Alert tone="warn" title="Your subscription payment is due" action={can('billing.manage') && <Link to="/settings/billing"><Button size="sm" variant="primary">Renew now</Button></Link>}>
          The account becomes read-only after {fmtDate(sub.graceEndsAt)}.
        </Alert>
      )}
      {(sub?.status === 'EXPIRED' || sub?.status === 'CANCELLED') && (
        <Alert tone="bad" title="Subscription lapsed — the account is read-only" action={can('billing.manage') && <Link to="/settings/billing"><Button size="sm" variant="primary">Renew subscription</Button></Link>}>
          Your data is safe. Renew to continue recording bookings and payments.
        </Alert>
      )}
    </div>
  );
}

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-line bg-surface lg:block"><Sidebar /></aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-ink/30 lg:hidden" onClick={() => setMobileOpen(false)}>
          <aside className="h-full w-64 bg-surface shadow-pop" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-end p-2"><button aria-label="Close menu" className="p-2" onClick={() => setMobileOpen(false)}><X className="size-5" /></button></div>
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}
      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur sm:px-6">
          <button aria-label="Open menu" className="-ml-1 rounded-lg p-1.5 text-muted hover:bg-subtle lg:hidden" onClick={() => setMobileOpen(true)}><MenuIcon className="size-5" /></button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-1.5">
            <QuickCreate />
            <Link to="/tasks" aria-label="My tasks" className="hidden size-9 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-ink sm:inline-flex"><CalendarRange className="size-4" /></Link>
            <Notifications />
            <UserMenu />
          </div>
        </header>
        <main key={location.pathname.split('/')[1]} className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6">
          <div className="mb-4 empty:hidden"><Banners /></div>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
