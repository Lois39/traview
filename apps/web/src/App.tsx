import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { EmptyState, Loading } from './components/ui';
import { refreshSession } from './lib/api';
import { useAuth, useCan } from './lib/auth';

const AcceptInvitePage = lazy(() => import('./pages/auth/AcceptInvitePage'));
const ForgotPasswordPage = lazy(() => import('./pages/auth/ForgotPasswordPage'));
const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage'));
const ResetPasswordPage = lazy(() => import('./pages/auth/ResetPasswordPage'));
const VerifyEmailPage = lazy(() => import('./pages/auth/VerifyEmailPage'));
const OnboardingPage = lazy(() => import('./pages/onboarding/OnboardingPage'));
const ControlCentrePage = lazy(() => import('./pages/control-centre/ControlCentrePage'));
const CustomersPage = lazy(() => import('./pages/customers/CustomersPage'));
const CustomerDetailPage = lazy(() => import('./pages/customers/CustomerDetailPage'));
const CustomerFormPage = lazy(() => import('./pages/customers/CustomerFormPage'));
const EnquiriesPage = lazy(() => import('./pages/enquiries/EnquiriesPage'));
const EnquiryDetailPage = lazy(() => import('./pages/enquiries/EnquiryDetailPage'));
const QuotationsPage = lazy(() => import('./pages/quotations/QuotationsPage'));
const QuotationEditorPage = lazy(() => import('./pages/quotations/QuotationEditorPage'));
const QuotationDetailPage = lazy(() => import('./pages/quotations/QuotationDetailPage'));
const BookingsPage = lazy(() => import('./pages/bookings/BookingsPage'));
const NewBookingPage = lazy(() => import('./pages/bookings/NewBookingPage'));
const BookingDetailPage = lazy(() => import('./pages/bookings/BookingDetailPage'));
const FlightDeskPage = lazy(() => import('./pages/desks/FlightDeskPage'));
const VisaDeskPage = lazy(() => import('./pages/desks/VisaDeskPage'));
const ToursPage = lazy(() => import('./pages/desks/ToursPage'));
const TourPackagePage = lazy(() => import('./pages/desks/TourPackagePage'));
const TripPage = lazy(() => import('./pages/bookings/TripPage'));
const FinancePage = lazy(() => import('./pages/finance/FinancePage'));
const InvoiceDetailPage = lazy(() => import('./pages/finance/InvoiceDetailPage'));
const PaymentDetailPage = lazy(() => import('./pages/finance/PaymentDetailPage'));
const SupplierDetailPage = lazy(() => import('./pages/finance/SupplierDetailPage'));
const DocumentsPage = lazy(() => import('./pages/documents/DocumentsPage'));
const TasksPage = lazy(() => import('./pages/tasks/TasksPage'));
const TeamPage = lazy(() => import('./pages/team/TeamPage'));
const ReportsPage = lazy(() => import('./pages/reports/ReportsPage'));
const SettingsPage = lazy(() => import('./pages/settings/SettingsPage'));
const PlatformApp = lazy(() => import('./pages/platform/PlatformApp'));

/** Restore the session from the refresh cookie on first load. */
function useBootstrap() {
  const ready = useAuth((s) => s.ready);
  useEffect(() => {
    if (!ready) refreshSession().then((ok) => { if (!ok) useAuth.getState().setReady(); });
  }, [ready]);
  return ready;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const me = useAuth((s) => s.me);
  const location = useLocation();
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (!me.agency && me.user.platformRole) return <Navigate to="/platform" replace />;
  if (me.agency && !me.agency.onboardingCompleted && me.membership?.role.key === 'owner' && location.pathname !== '/onboarding') return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}

function RequirePlatform({ children }: { children: ReactNode }) {
  const me = useAuth((s) => s.me);
  if (!me) return <Navigate to="/login?next=/platform" replace />;
  if (!me.user.platformRole) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function Guard({ perm, children }: { perm: string; children: ReactNode }) {
  const can = useCan();
  if (!can(perm)) return <EmptyState title="You don't have access to this area" description="Ask your agency owner to update your role's permissions." />;
  return <>{children}</>;
}

function Home() {
  const can = useCan();
  return <Navigate to={can('dashboard.view') ? '/control-centre' : can('bookings.view') ? '/bookings' : '/tasks'} replace />;
}

export function App() {
  const ready = useBootstrap();
  if (!ready) return <div className="flex min-h-screen items-center justify-center"><Loading label="Loading Traview…" /></div>;
  return (
    <BrowserRouter>
      <Suspense fallback={<div className="flex min-h-[50vh] items-center justify-center"><Loading /></div>}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/accept-invite" element={<AcceptInvitePage />} />
        <Route path="/onboarding" element={<RequireAuth><OnboardingPage /></RequireAuth>} />
        <Route path="/platform/*" element={<RequirePlatform><PlatformApp /></RequirePlatform>} />

        <Route element={<RequireAuth><AppShell /></RequireAuth>}>
          <Route index element={<Home />} />
          <Route path="control-centre" element={<Guard perm="dashboard.view"><ControlCentrePage /></Guard>} />
          <Route path="customers" element={<Guard perm="customers.view"><CustomersPage /></Guard>} />
          <Route path="customers/new" element={<Guard perm="customers.manage"><CustomerFormPage /></Guard>} />
          <Route path="customers/:id" element={<Guard perm="customers.view"><CustomerDetailPage /></Guard>} />
          <Route path="customers/:id/edit" element={<Guard perm="customers.manage"><CustomerFormPage /></Guard>} />
          <Route path="enquiries" element={<Guard perm="enquiries.view"><EnquiriesPage /></Guard>} />
          <Route path="enquiries/:id" element={<Guard perm="enquiries.view"><EnquiryDetailPage /></Guard>} />
          <Route path="quotations" element={<Guard perm="quotations.view"><QuotationsPage /></Guard>} />
          <Route path="quotations/new" element={<Guard perm="quotations.manage"><QuotationEditorPage /></Guard>} />
          <Route path="quotations/:id" element={<Guard perm="quotations.view"><QuotationDetailPage /></Guard>} />
          <Route path="quotations/:id/edit" element={<Guard perm="quotations.manage"><QuotationEditorPage /></Guard>} />
          <Route path="bookings" element={<Guard perm="bookings.view"><BookingsPage /></Guard>} />
          <Route path="bookings/new" element={<Guard perm="bookings.manage"><NewBookingPage /></Guard>} />
          <Route path="bookings/:id" element={<Guard perm="bookings.view"><BookingDetailPage /></Guard>} />
          <Route path="trips/:id" element={<Guard perm="bookings.view"><TripPage /></Guard>} />
          <Route path="flights" element={<Guard perm="bookings.view"><FlightDeskPage /></Guard>} />
          <Route path="visas" element={<Guard perm="bookings.view"><VisaDeskPage /></Guard>} />
          <Route path="tours" element={<Guard perm="bookings.view"><ToursPage /></Guard>} />
          <Route path="tours/packages/:id" element={<Guard perm="bookings.view"><TourPackagePage /></Guard>} />
          <Route path="finance" element={<Guard perm="finance.view"><FinancePage /></Guard>} />
          <Route path="finance/:tab" element={<Guard perm="finance.view"><FinancePage /></Guard>} />
          <Route path="finance/invoices/:id" element={<Guard perm="finance.view"><InvoiceDetailPage /></Guard>} />
          <Route path="finance/payments/:id" element={<Guard perm="finance.view"><PaymentDetailPage /></Guard>} />
          <Route path="finance/suppliers/:id" element={<Guard perm="finance.view"><SupplierDetailPage /></Guard>} />
          <Route path="documents" element={<Guard perm="documents.view"><DocumentsPage /></Guard>} />
          <Route path="tasks" element={<TasksPage />} />
          <Route path="team" element={<Guard perm="team.view"><TeamPage /></Guard>} />
          <Route path="reports" element={<Guard perm="reports.view"><ReportsPage /></Guard>} />
          <Route path="reports/:key" element={<Guard perm="reports.view"><ReportsPage /></Guard>} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/:tab" element={<SettingsPage />} />
          <Route path="*" element={<EmptyState title="Page not found" description="The page you're looking for doesn't exist." />} />
        </Route>
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
