import { ArrowLeft, Building2, Gauge, History, Layers, LifeBuoy, LogOut, Plane, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Avatar, Button, cx, EmptyState } from '@/components/ui';
import { PlatformOverview } from './PlatformOverview';
import { AgenciesList, AgencyDetail } from './PlatformAgencies';
import { PlansPage } from './PlatformPlans';
import { PlatformAuditPage, SupportGrantsPage } from './PlatformActivity';

const NAV: { to: string; label: string; icon: ReactNode }[] = [
  { to: 'overview', label: 'Overview', icon: <Gauge className="size-4" /> },
  { to: 'agencies', label: 'Agencies', icon: <Building2 className="size-4" /> },
  { to: 'plans', label: 'Plans', icon: <Layers className="size-4" /> },
  { to: 'audit', label: 'Audit log', icon: <History className="size-4" /> },
  { to: 'support', label: 'Support access', icon: <LifeBuoy className="size-4" /> },
];

/** Separate administration area for the company operating Traview. */
export default function PlatformApp() {
  const me = useAuth((s) => s.me)!;
  const clear = useAuth((s) => s.clear);
  const navigate = useNavigate();
  const name = `${me.user.firstName} ${me.user.lastName}`;
  const signOut = async () => { await post('/auth/logout', {}).catch(() => null); clear(); navigate('/login'); };

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-20 border-b border-brand-900 bg-brand-900 text-white">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-3 px-4 sm:px-6">
          <Link to="/platform/overview" className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-white/15"><Plane className="size-4 -rotate-45" /></span>
            <span className="text-sm font-semibold">Traview Platform</span>
          </Link>
          <span className="hidden items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-brand-100 sm:inline-flex"><ShieldCheck className="size-3" /> {me.user.platformRole?.replace(/_/g, ' ').toLowerCase()}</span>
          <div className="ml-auto flex items-center gap-2">
            {me.agency && (
              <Link to="/" className="hidden items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-100 hover:bg-white/10 sm:inline-flex">
                <ArrowLeft className="size-3.5" /> Back to {me.agency.name}
              </Link>
            )}
            <span className="hidden items-center gap-2 md:flex"><Avatar name={name} className="bg-white/20 text-white" /><span className="text-xs">{name}</span></span>
            <Button size="sm" variant="ghost" className="text-white hover:bg-white/10" icon={<LogOut className="size-4" />} onClick={signOut}>Sign out</Button>
          </div>
        </div>
        <nav aria-label="Platform" className="mx-auto flex max-w-[1400px] gap-1 overflow-x-auto px-3 scroll-thin sm:px-5">
          {NAV.map((n) => (
            <NavLink key={n.to} to={`/platform/${n.to}`}
              className={({ isActive }) => cx('-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium', isActive ? 'border-white text-white' : 'border-transparent text-brand-100/80 hover:text-white')}>
              {n.icon}{n.label}
            </NavLink>
          ))}
          {me.agency && <Link to="/" className="flex items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-sm font-medium text-brand-100/80 hover:text-white sm:hidden"><ArrowLeft className="size-4" />Agency app</Link>}
        </nav>
      </header>
      <div className="border-b border-line bg-info-bg">
        <p className="mx-auto max-w-[1400px] px-4 py-2 text-xs text-info sm:px-6">
          <ShieldCheck className="mr-1 inline size-3.5 align-[-2px]" />
          Privacy by design: platform administrators see account, subscription and usage information only. Agencies’ customers, documents and financial records are never visible here.
        </p>
      </div>
      <main className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6">
        <Routes>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<PlatformOverview />} />
          <Route path="agencies" element={<AgenciesList />} />
          <Route path="agencies/:id" element={<AgencyDetail />} />
          <Route path="plans" element={<PlansPage />} />
          <Route path="audit" element={<PlatformAuditPage />} />
          <Route path="support" element={<SupportGrantsPage />} />
          <Route path="*" element={<EmptyState title="Page not found" action={<Link to="/platform/overview"><Button>Go to overview</Button></Link>} />} />
        </Routes>
      </main>
    </div>
  );
}
