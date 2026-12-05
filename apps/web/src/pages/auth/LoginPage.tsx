import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Alert, Button, Field, Input } from '@/components/ui';
import { AuthLayout, FormError, PasswordInput, safeNext, startSession } from './AuthLayout';

export default function LoginPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const me = useAuth((s) => s.me);
  const next = params.get('next');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (me) return <Navigate to={safeNext(next, !me.agency && me.user.platformRole ? '/platform' : '/')} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post('/auth/login', { email: email.trim(), password });
      navigate(startSession(res, next), { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Sign in to Traview"
      description="Welcome back. Pick up right where your team left off."
      footer={<>New to Traview? <Link to="/register" className="font-medium text-brand-700 hover:underline">Register your agency</Link></>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError error={error} />
        <Field label="Email address" htmlFor="login-email">
          <Input id="login-email" type="email" autoComplete="email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@agency.com" />
        </Field>
        <Field
          label={<span className="flex items-center justify-between"><span>Password</span><Link to="/forgot-password" className="font-medium text-brand-700 hover:underline">Forgot password?</Link></span>}
          htmlFor="login-password"
        >
          <PasswordInput id="login-password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!email.trim() || !password}>Sign in</Button>
      </form>
      {import.meta.env.DEV && (
        <Alert tone="info" className="mt-6" title="Demo accounts (development only)">
          <span className="block">Agency owner: <code>demo@traview.app</code> / <code>Demo@12345</code></span>
          <span className="block">Platform admin: <code>admin@traview.app</code> / <code>Admin@12345</code></span>
          <button type="button" className="mt-1 text-xs font-medium text-brand-700 hover:underline" onClick={() => { setEmail('demo@traview.app'); setPassword('Demo@12345'); }}>Fill owner credentials</button>
        </Alert>
      )}
    </AuthLayout>
  );
}
