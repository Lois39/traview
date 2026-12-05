import { CheckCircle2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { post } from '@/lib/api';
import { Alert, Button, Field } from '@/components/ui';
import { AuthLayout, FormError, PasswordInput, PasswordRules, passwordValid } from './AuthLayout';

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);

  const mismatch = confirm.length > 0 && confirm !== password;
  const valid = passwordValid(password) && password === confirm;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !valid) return;
    setBusy(true);
    setError(null);
    try {
      await post('/auth/reset-password', { token, password });
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <AuthLayout title="Reset link missing" footer={<Link to="/forgot-password" className="font-medium text-brand-700 hover:underline">Request a new link</Link>}>
        <Alert tone="warn">This page needs the link from your reset email. Open the link again or request a new one.</Alert>
      </AuthLayout>
    );
  }

  if (done) {
    return (
      <AuthLayout title="Password updated">
        <div className="flex gap-3 rounded-xl border border-line bg-surface p-4 shadow-card">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" />
          <p className="text-sm text-body">Your password has been changed and you’ve been signed out of other devices. Sign in with your new password.</p>
        </div>
        <Link to="/login" className="mt-5 block"><Button variant="primary" className="w-full">Go to sign in</Button></Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Choose a new password" description="Use a password you don’t use anywhere else." footer={<Link to="/login" className="font-medium text-brand-700 hover:underline">Back to sign in</Link>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError error={error} />
        <Field label="New password" htmlFor="rp-password">
          <PasswordInput id="rp-password" autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          <PasswordRules password={password} />
        </Field>
        <Field label="Confirm new password" htmlFor="rp-confirm" error={mismatch ? 'Passwords do not match' : undefined}>
          <PasswordInput id="rp-confirm" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!valid}>Update password</Button>
      </form>
    </AuthLayout>
  );
}
