import { MailCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { post } from '@/lib/api';
import { Button, Field, Input } from '@/components/ui';
import { AuthLayout, DevLink, FormError } from './AuthLayout';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<{ devResetLink?: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post<{ ok: boolean; devResetLink?: string }>('/auth/forgot-password', { email: email.trim() });
      setDone(res ?? {});
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AuthLayout title="Check your email" footer={<Link to="/login" className="font-medium text-brand-700 hover:underline">Back to sign in</Link>}>
        <div className="flex gap-3 rounded-xl border border-line bg-surface p-4 shadow-card">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-brand-600" />
          <p className="text-sm text-body">
            If an account exists for <span className="font-medium text-ink">{email.trim()}</span>, we’ve sent a link to reset your password. The link expires in 1 hour.
          </p>
        </div>
        <DevLink label="Reset link" url={done.devResetLink} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Reset your password"
      description="Enter the email you use for Traview and we’ll send you a reset link."
      footer={<Link to="/login" className="font-medium text-brand-700 hover:underline">Back to sign in</Link>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError error={error} />
        <Field label="Email address" htmlFor="fp-email">
          <Input id="fp-email" type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@agency.com" />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!/^\S+@\S+\.\S+$/.test(email.trim())}>Send reset link</Button>
      </form>
    </AuthLayout>
  );
}
