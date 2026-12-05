import { Building2, UserRound } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { post } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { Alert, Button, Field, Input, Loading } from '@/components/ui';
import { AuthLayout, FormError, PasswordInput, PasswordRules, passwordValid } from './AuthLayout';

interface Lookup { email: string; firstName: string | null; lastName: string | null; agencyName: string; roleName: string; existingAccount: boolean }

export default function AcceptInvitePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const me = useAuth((s) => s.me);
  const lookup = useApi<Lookup>(token ? '/auth/invitations/lookup' : null, { token }, { retry: false, staleTime: Infinity });
  const inv = lookup.data;
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (inv) { setFirstName(inv.firstName ?? ''); setLastName(inv.lastName ?? ''); }
  }, [inv]);

  const valid = inv ? (inv.existingAccount ? password.length > 0 : firstName.trim() && lastName.trim() && passwordValid(password)) : false;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !valid || !inv) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post('/auth/invitations/accept', {
        token, password, ...(inv.existingAccount ? {} : { firstName: firstName.trim(), lastName: lastName.trim() }),
      });
      useAuth.getState().setSession(res);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <AuthLayout title="Invitation link missing" footer={<Link to="/login" className="font-medium text-brand-700 hover:underline">Go to sign in</Link>}>
        <Alert tone="warn">Open the invitation link from your email again, or ask your agency to resend it.</Alert>
      </AuthLayout>
    );
  }
  if (lookup.isLoading) return <AuthLayout title="Checking your invitation…"><Loading /></AuthLayout>;
  if (lookup.error || !inv) {
    return (
      <AuthLayout title="Invitation unavailable" footer={<Link to="/login" className="font-medium text-brand-700 hover:underline">Go to sign in</Link>}>
        <Alert tone="bad">{(lookup.error as Error)?.message ?? 'This invitation is invalid or has expired'}. Ask the person who invited you to send a new invitation.</Alert>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={`Join ${inv.agencyName}`} description="You’ve been invited to collaborate on Traview.">
      <div className="mb-5 grid gap-2 rounded-xl border border-line bg-surface p-4 shadow-card sm:grid-cols-2">
        <div className="flex items-center gap-2.5"><Building2 className="size-4 text-faint" /><div><div className="text-xs text-muted">Agency</div><div className="text-sm font-medium text-ink">{inv.agencyName}</div></div></div>
        <div className="flex items-center gap-2.5"><UserRound className="size-4 text-faint" /><div><div className="text-xs text-muted">Your role</div><div className="text-sm font-medium text-ink">{inv.roleName}</div></div></div>
      </div>
      {me && me.user.email !== inv.email && (
        <Alert tone="warn" className="mb-4">You’re currently signed in as {me.user.email}. Accepting will switch you to {inv.email}.</Alert>
      )}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError error={error} />
        <Field label="Email address" htmlFor="ai-email"><Input id="ai-email" value={inv.email} disabled readOnly /></Field>
        {inv.existingAccount ? (
          <>
            <p className="text-sm text-muted">You already have a Traview account. Enter its password to join this agency.</p>
            <Field label="Password" htmlFor="ai-password">
              <PasswordInput id="ai-password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <p className="text-right text-xs"><Link to="/forgot-password" className="font-medium text-brand-700 hover:underline">Forgot your password?</Link></p>
          </>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="First name" required htmlFor="ai-first"><Input id="ai-first" autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} /></Field>
              <Field label="Last name" required htmlFor="ai-last"><Input id="ai-last" autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)} /></Field>
            </div>
            <Field label="Create a password" required htmlFor="ai-password">
              <PasswordInput id="ai-password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              <PasswordRules password={password} />
            </Field>
          </>
        )}
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!valid}>Accept invitation</Button>
      </form>
    </AuthLayout>
  );
}
