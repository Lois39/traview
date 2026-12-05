import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, get } from './api';

/** GET with react-query. key = [path, query]. */
export function useApi<T = any>(path: string | null, query?: Record<string, unknown>, opts?: Partial<UseQueryOptions<T>>) {
  return useQuery<T>({
    queryKey: [path, query ?? {}],
    queryFn: () => get<T>(path!, query),
    enabled: !!path && (opts?.enabled ?? true),
    ...opts,
  } as UseQueryOptions<T>);
}

/**
 * Mutation that toasts the server's error, optionally a success message,
 * and invalidates the given query path prefixes on success.
 */
export function useAction<TVars = any, TRes = any>(
  fn: (v: TVars) => Promise<TRes>,
  opts: { success?: string | ((r: TRes) => string); invalidate?: string[]; onSuccess?: (r: TRes, v: TVars) => void; onError?: (e: ApiError) => boolean | void } = {},
) {
  const qc = useQueryClient();
  return useMutation<TRes, ApiError, TVars>({
    mutationFn: fn,
    onSuccess: (r, v) => {
      if (opts.success) toast.success(typeof opts.success === 'function' ? opts.success(r) : opts.success);
      for (const p of opts.invalidate ?? []) qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && (q.queryKey[0] as string).startsWith(p) });
      opts.onSuccess?.(r, v);
    },
    onError: (e) => {
      if (opts.onError?.(e) === true) return;
      toast.error(e.message);
    },
  });
}

/** Invalidate everything under the given path prefixes. */
export function useInvalidate() {
  const qc = useQueryClient();
  return (...prefixes: string[]) =>
    qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && prefixes.some((p) => (q.queryKey[0] as string).startsWith(p)) });
}

export interface Member { userId: string; name: string; role: string; firstName: string; lastName: string; status: string }

/** Active agency members, for assignee pickers. */
export function useMembers() {
  const q = useApi<any>('/team/members', undefined, { staleTime: 60_000 });
  const members: Member[] = (q.data?.members ?? [])
    .filter((m: any) => m.status === 'ACTIVE')
    .map((m: any) => ({ userId: m.user.id, name: `${m.user.firstName} ${m.user.lastName}`, firstName: m.user.firstName, lastName: m.user.lastName, role: m.role.name, status: m.status }));
  return { members, isLoading: q.isLoading, nameOf: (id?: string | null) => members.find((m) => m.userId === id)?.name ?? (id ? 'Former member' : 'Unassigned') };
}
