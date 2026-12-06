import { useEffect, useState } from 'react';
import { QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { forumApi, forumErrorInfo } from '@/lib/forumApi';

/** Every admin query lives under this key so one invalidate refreshes the section. */
export const ADMIN_KEY = 'forum-admin';

const NO_RETRY = [400, 401, 403, 404, 409, 422, 429, 503];

/** The Super Admin shell has no query provider, so the section brings its own. */
export const createAdminQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        retry: (count, error) => count < 1 && !NO_RETRY.includes(error?.response?.status),
      },
    },
  });

export function useDebounced(value, delay = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}

/** Cursor-paged admin list -> { items, ...query }. */
export function useAdminList(name, fetchPage, params) {
  const query = useInfiniteQuery({
    queryKey: [ADMIN_KEY, name, params],
    queryFn: ({ pageParam }) => fetchPage({ ...params, cursor: pageParam }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.next_cursor || undefined,
  });
  const items = query.data ? query.data.pages.flatMap((p) => p?.items || []) : [];
  return { ...query, items };
}

export const useAdminStats = (range) =>
  useQuery({ queryKey: [ADMIN_KEY, 'stats', range], queryFn: () => forumApi.admin.stats(range) });

export const useAdminSettings = () =>
  useQuery({ queryKey: [ADMIN_KEY, 'settings'], queryFn: () => forumApi.admin.settings() });

/** Mutation that refreshes every admin query and toasts the outcome. */
export function useAdminAction(fn, { success } = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data, vars) => {
      client.invalidateQueries({ queryKey: [ADMIN_KEY] });
      const text = typeof success === 'function' ? success(data, vars) : success;
      if (text) toast.success(text);
    },
    onError: (error) => toast.error(forumErrorInfo(error).message),
  });
}

export const STATUS_TONES = {
  published: 'bg-buy-muted text-buy-muted-foreground',
  active: 'bg-buy-muted text-buy-muted-foreground',
  pending: 'bg-hold-muted text-hold-muted-foreground',
  suspended: 'bg-hold-muted text-hold-muted-foreground',
  removed: 'bg-sell-muted text-sell-muted-foreground',
  deleted: 'bg-surface-2 text-subtle',
  draft: 'bg-surface-2 text-subtle',
};
