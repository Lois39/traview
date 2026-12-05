import { CheckCircle2, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Loading } from '@/components/ui';
import { AuthLayout } from './AuthLayout';

export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const me = useAuth((s) => s.me);
  const [state, setState] = useState<'pending' | 'ok' | 'error'>(token ? 'pending' : 'error');
  const [message, setMessage] = useState(token ? '' : 'This verification link is incomplete. Open the link from your email again.');
  const started = useRef(false);

  useEffect(() => {
    // Tokens are single-use: guard against StrictMode's double effect run.
    if (!token || started.current) return;
    started.current = true;
    post('/auth/verify-email', { token })
      .then(async () => {
        setState('ok');
        if (useAuth.getState().me) {
          const fresh = await get('/auth/me').catch(() => null);
          if (fresh?.user) useAuth.getState().setMe(fresh);
        }
      })
      .catch((e) => { setState('error'); setMessage(e?.message ?? 'This verification link is invalid or has expired'); });
  }, [token]);

  const appLink = me ? '/' : '/login';

  return (
    <AuthLayout title={state === 'ok' ? 'Email verified' : state === 'error' ? 'We couldn’t verify your email' : 'Verifying your email…'}>
      {state === 'pending' && <Loading label="Confirming your email address…" />}
      {state === 'ok' && (
        <>
          <div className="flex gap-3 rounded-xl border border-line bg-surface p-4 shadow-card">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" />
            <p className="text-sm text-body">Thanks — your email address is confirmed.</p>
          </div>
          <Link to={appLink} className="mt-5 block"><Button variant="primary" className="w-full">{me ? 'Continue to Traview' : 'Sign in'}</Button></Link>
        </>
      )}
      {state === 'error' && (
        <>
          <div className="flex gap-3 rounded-xl border border-line bg-surface p-4 shadow-card">
            <XCircle className="mt-0.5 size-5 shrink-0 text-bad" />
            <p className="text-sm text-body">{message} {me ? 'You can request a new link from the banner inside the app.' : 'Sign in to request a new verification link.'}</p>
          </div>
          <Link to={appLink} className="mt-5 block"><Button className="w-full">{me ? 'Back to Traview' : 'Sign in'}</Button></Link>
        </>
      )}
    </AuthLayout>
  );
}
