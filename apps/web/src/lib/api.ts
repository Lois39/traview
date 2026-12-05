import { useAuth } from './auth';

export class ApiError extends Error {
  status: number;
  body: any;
  constructor(status: number, body: any) {
    super(Array.isArray(body?.message) ? body.message.join(', ') : body?.message || `Request failed (${status})`);
    this.status = status;
    this.body = body;
  }
  /** Field-level validation errors from the API: { path, message }[] */
  get fieldErrors(): { path: string; message: string }[] {
    return this.body?.errors ?? [];
  }
  get code(): string | undefined {
    return this.body?.code;
  }
}

let refreshing: Promise<boolean> | null = null;

/** Exchange the httpOnly refresh cookie for a new access token (single-flight). */
export async function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (!res.ok) return false;
        const data = await res.json();
        useAuth.getState().setSession(data);
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => (refreshing = null), 0);
      }
    })();
  }
  return refreshing;
}

type Opts = { method?: string; body?: unknown; query?: Record<string, unknown>; raw?: boolean; signal?: AbortSignal };

function buildUrl(path: string, query?: Record<string, unknown>) {
  const url = `/api${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return url;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  const s = qs.toString();
  return s ? `${url}?${s}` : url;
}

/**
 * API client. Attaches the in-memory access token, transparently refreshes once on 401,
 * and throws ApiError with the server's message. Never reports success unless the server did.
 */
export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const doFetch = () => {
    const token = useAuth.getState().token;
    const isForm = opts.body instanceof FormData;
    return fetch(buildUrl(path, opts.query), {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      credentials: 'include',
      signal: opts.signal,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}) },
      body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
    });
  };
  let res: Response;
  try {
    res = await doFetch();
  } catch {
    throw new ApiError(0, { message: 'Network error — check your internet connection. Nothing was saved.' });
  }
  if (res.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    if (await refreshSession()) res = await doFetch();
    else useAuth.getState().clear();
  }
  if (opts.raw) {
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
    return res as unknown as T;
  }
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

export const get = <T = any>(path: string, query?: Record<string, unknown>) => api<T>(path, { query });
export const post = <T = any>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });
export const patch = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const put = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const del = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });

/** Download a CSV/binary endpoint as a file. */
export async function download(path: string, query: Record<string, unknown>, filename: string) {
  const res = await api<Response>(path, { query, raw: true });
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Open a stored document in a new tab via its short-lived signed URL. */
export async function openDocument(id: string) {
  const w = window.open('', '_blank');
  try {
    const { url } = await get<{ url: string }>(`/documents/${id}/url`);
    if (w) w.location.href = url;
    else window.open(url, '_blank');
  } catch (e) {
    w?.close();
    throw e;
  }
}

/** Unique key for idempotent financial submissions (prevents double-recording on retries). */
export const idempotencyKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
