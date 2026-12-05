import { Check, CircleAlert, Plane, ShieldCheck, TrendingUp, Wallet } from 'lucide-react';
import { useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { useAuth, type Me } from '@/lib/auth';
import { Alert, cx, Input } from '@/components/ui';

const VALUES = [
  { icon: <ShieldCheck className="size-4" />, title: 'Bookings at risk, surfaced early', text: 'Deadlines, unpaid balances and missing documents flagged before they cost you.' },
  { icon: <Wallet className="size-4" />, title: 'Every naira accounted for', text: 'Invoices, payments, supplier costs and real profit per booking.' },
  { icon: <TrendingUp className="size-4" />, title: 'One place for the whole team', text: 'Flights, visas and tours with clear owners and next steps.' },
];

/** Split layout for every unauthenticated screen: brand panel left, form right. */
export function AuthLayout({ title, description, children, footer }: { title: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen bg-canvas">
      <aside className="relative hidden w-[44%] max-w-xl flex-col justify-between overflow-hidden bg-brand-800 px-10 py-10 text-white lg:flex">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full bg-brand-600/40 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-32 -left-16 size-96 rounded-full bg-brand-900/60 blur-3xl" />
        <Link to="/" className="relative flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-lg bg-white/15"><Plane className="size-4 -rotate-45" /></span>
          <span className="text-lg font-semibold tracking-tight">Traview</span>
        </Link>
        <div className="relative">
          <p className="text-2xl font-semibold leading-snug tracking-tight">
            Know exactly what is happening in your agency, what needs attention, which bookings are at risk and where your money is going.
          </p>
          <ul className="mt-8 space-y-5">
            {VALUES.map((v) => (
              <li key={v.title} className="flex gap-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-brand-100">{v.icon}</span>
                <span>
                  <span className="block text-sm font-medium">{v.title}</span>
                  <span className="block text-sm text-brand-100/80">{v.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-brand-100/70">Built for travel agencies in Nigeria and beyond.</p>
      </aside>

      <main className="flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <Link to="/" className="mb-8 flex items-center gap-2 lg:hidden">
            <span className="flex size-8 items-center justify-center rounded-lg bg-brand-600 text-white"><Plane className="size-4 -rotate-45" /></span>
            <span className="text-base font-semibold text-ink">Traview</span>
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          {description && <div className="mt-1.5 text-sm text-muted">{description}</div>}
          <div className="mt-6">{children}</div>
          {footer && <div className="mt-6 text-center text-sm text-muted">{footer}</div>}
        </div>
      </main>
    </div>
  );
}

/** Server error rendered inline above the form. */
export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof ApiError
    ? error.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : error.fieldErrors.length ? error.fieldErrors.map((f) => f.message).join('. ') : error.message
    : (error as Error)?.message ?? 'Something went wrong';
  return <Alert tone="bad" className="mb-4"><span className="flex items-start gap-2"><CircleAlert className="mt-0.5 size-4 shrink-0 text-bad" />{msg}</span></Alert>;
}

export const passwordChecks = (p: string) => [
  { ok: p.length >= 10, label: 'At least 10 characters' },
  { ok: /[A-Za-z]/.test(p), label: 'Includes a letter' },
  { ok: /[0-9]/.test(p), label: 'Includes a number' },
];
export const passwordValid = (p: string) => passwordChecks(p).every((c) => c.ok);

export function PasswordRules({ password }: { password: string }) {
  return (
    <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1" aria-label="Password requirements">
      {passwordChecks(password).map((c) => (
        <li key={c.label} className={cx('flex items-center gap-1 text-xs', c.ok ? 'text-ok' : 'text-muted')}>
          <Check className={cx('size-3.5', !c.ok && 'opacity-30')} /> {c.label}
        </li>
      ))}
    </ul>
  );
}

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={show ? 'text' : 'password'} className="pr-16" />
      <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2 top-1.5 rounded px-1.5 py-0.5 text-xs font-medium text-muted hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}

/** Only allow same-site relative redirects from ?next=. */
export function safeNext(next: string | null, fallback = '/') {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/login')) return fallback;
  return next;
}

/** Store the session and work out where to go next. */
export function startSession(res: { accessToken: string } & Partial<Me>, next: string | null) {
  useAuth.getState().setSession(res);
  if (!res.agency && res.user?.platformRole) return safeNext(next, '/platform');
  return safeNext(next, '/');
}

/** Dev-only links from the API point at APP_URL; reduce to a path so they work on any dev host. */
export function devPath(url?: string | null) {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

export function DevLink({ label, url }: { label: string; url?: string | null }) {
  const path = devPath(url);
  if (!import.meta.env.DEV || !path) return null;
  return (
    <Alert tone="info" className="mt-4" title="Development only">
      {label}: <Link to={path} className="break-all font-medium text-brand-700 underline">{path}</Link>
    </Alert>
  );
}
