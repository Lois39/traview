import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ApiError, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Field, Input } from '@/components/ui';
import { AuthLayout, FormError, PasswordInput, PasswordRules, passwordValid } from './AuthLayout';

type Form = { agencyName: string; firstName: string; lastName: string; email: string; phone: string; password: string };
const EMPTY: Form = { agencyName: '', firstName: '', lastName: '', email: '', phone: '', password: '' };

export default function RegisterPage() {
  const navigate = useNavigate();
  const me = useAuth((s) => s.me);
  const [f, setF] = useState<Form>(EMPTY);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);

  if (me) return <Navigate to="/" replace />;

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const emailOk = /^\S+@\S+\.\S+$/.test(f.email.trim());
  const valid = f.agencyName.trim().length >= 2 && f.firstName.trim() && f.lastName.trim() && emailOk && passwordValid(f.password);
  const fieldErr = (path: string) => (error instanceof ApiError ? error.fieldErrors.find((e) => e.path === path)?.message : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (busy || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post('/auth/register', {
        agencyName: f.agencyName.trim(), firstName: f.firstName.trim(), lastName: f.lastName.trim(), email: f.email.trim(), phone: f.phone.trim() || undefined, password: f.password,
      });
      useAuth.getState().setSession(res);
      navigate('/onboarding', { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Register your agency"
      description="Start your 14-day free trial. No card required."
      footer={<>Already have an account? <Link to="/login" className="font-medium text-brand-700 hover:underline">Sign in</Link></>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError error={error} />
        <Field label="Agency name" required htmlFor="r-agency" error={fieldErr('agencyName') ?? (touched && f.agencyName.trim().length < 2 ? 'Enter your agency’s name' : undefined)}>
          <Input id="r-agency" autoFocus autoComplete="organization" value={f.agencyName} onChange={set('agencyName')} placeholder="e.g. Skyline Travels & Tours" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name" required htmlFor="r-first" error={touched && !f.firstName.trim() ? 'Required' : undefined}>
            <Input id="r-first" autoComplete="given-name" value={f.firstName} onChange={set('firstName')} />
          </Field>
          <Field label="Last name" required htmlFor="r-last" error={touched && !f.lastName.trim() ? 'Required' : undefined}>
            <Input id="r-last" autoComplete="family-name" value={f.lastName} onChange={set('lastName')} />
          </Field>
        </div>
        <Field label="Work email" required htmlFor="r-email" error={fieldErr('email') ?? (touched && !emailOk ? 'Enter a valid email address' : undefined)}>
          <Input id="r-email" type="email" autoComplete="email" value={f.email} onChange={set('email')} placeholder="you@agency.com" />
        </Field>
        <Field label="Phone number" htmlFor="r-phone" hint="Optional">
          <Input id="r-phone" type="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} placeholder="+234 …" />
        </Field>
        <Field label="Password" required htmlFor="r-password" error={fieldErr('password')}>
          <PasswordInput id="r-password" autoComplete="new-password" value={f.password} onChange={set('password')} aria-describedby="r-password-rules" />
          <div id="r-password-rules"><PasswordRules password={f.password} /></div>
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={touched && !valid}>Create agency account</Button>
        <p className="text-center text-xs text-muted">You’ll be the owner of this agency and can invite your team next.</p>
      </form>
    </AuthLayout>
  );
}
