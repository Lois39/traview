import { create } from 'zustand';

export interface Me {
  user: { id: string; email: string; firstName: string; lastName: string; phone?: string | null; emailVerified: boolean; platformRole: string | null };
  agency: null | {
    id: string; name: string; slug: string; logoKey: string | null; brandColor: string; reportingCurrency: string; supportedCurrencies: string[];
    timezone: string; onboardingCompleted: boolean; status: string; country: string;
    subscription: null | { status: string; interval: string; trialEndsAt: string | null; currentPeriodEnd: string | null; graceEndsAt: string | null; cancelAtPeriodEnd: boolean; plan: { code: string; name: string } };
  };
  membership: null | { id: string; role: { id: string; key: string; name: string }; branchId: string | null };
  permissions: string[];
  agencies: { id: string; name: string }[];
}

interface AuthState {
  token: string | null;
  me: Me | null;
  ready: boolean;
  setSession: (s: { accessToken: string } & Partial<Me>) => void;
  setMe: (me: Me) => void;
  setReady: () => void;
  clear: () => void;
}

/** Access token is kept in memory only; the refresh token lives in an httpOnly cookie. */
export const useAuth = create<AuthState>((set) => ({
  token: null,
  me: null,
  ready: false,
  setSession: ({ accessToken, ...me }) =>
    set({ token: accessToken, me: me.user ? (me as Me) : null, ready: true }),
  setMe: (me) => set({ me }),
  setReady: () => set({ ready: true }),
  clear: () => set({ token: null, me: null, ready: true }),
}));

export function useMe() {
  return useAuth((s) => s.me);
}

/** Permission check, e.g. can('finance.view'). */
export function useCan() {
  const perms = useAuth((s) => s.me?.permissions);
  return (p: string) => !!perms?.includes(p);
}

export function currency() {
  return useAuth.getState().me?.agency?.reportingCurrency ?? 'NGN';
}
