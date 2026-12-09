// Pack E E2/E3 — small hook: load async data + refresh on v5 events.
// onV5Event is owned by src/lib/bff-v1/v5.ts, the live V5 API owner
// (ACG-03-014/015); backed by TanStack Query with scoped query keys.

import { useEffect, useCallback, useRef } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { onV5Event } from "@/lib/bff-v1";
import { getSharedQueryClient, queryKeys, resetSharedQueryClientForTests } from "@/lib/bff-v1/queryKeys";

export interface UseV5LiveOptions {
  cacheKey?: string;
  staleMs?: number;
  /** Re-read on this interval while the document is visible; unset (every other page) means no polling. */
  refetchIntervalMs?: number;
}

export const DEFAULT_CACHE_STALE_MS = 60_000;

function useClient(): QueryClient {
  try {
    return useQueryClient();
  } catch {
    return getSharedQueryClient();
  }
}

export function __resetV5LiveCacheForTests(): void {
  resetSharedQueryClientForTests();
}

export function useV5Live<T>(
  loader: (signal?: AbortSignal) => Promise<T>,
  deps: unknown[] = [],
  opts: UseV5LiveOptions = {},
): {
  data: T | undefined;
  loading: boolean;
  refreshing: boolean;
  error: unknown | null;
  refresh: () => void;
} {
  const queryClient = useClient();
  const cacheKey = opts.cacheKey;
  const staleMs = opts.staleMs ?? DEFAULT_CACHE_STALE_MS;

  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const queryKey = queryKeys.resource(
    cacheKey || "v5.live.anonymous",
    deps,
  );

  const query = useQuery<T>(
    {
      queryKey,
      queryFn: async ({ signal }) => {
        return await loaderRef.current(signal);
      },
      staleTime: staleMs,
      retry: false,
      refetchOnWindowFocus: false,
      ...(opts.refetchIntervalMs ? { refetchInterval: opts.refetchIntervalMs, refetchIntervalInBackground: false } : {}),
      structuralSharing: false,
    },
    queryClient,
  );

  const refresh = useCallback(async (force: unknown = false) => {
    await queryClient.cancelQueries({ queryKey });
    if (force === true) {
      await queryClient.invalidateQueries({ queryKey });
    } else {
      await query.refetch();
    }
  }, [query, queryClient, queryKey]);

  useEffect(() => {
    const off = onV5Event(() => {
      void queryClient.invalidateQueries({ queryKey });
    });
    return () => {
      off();
    };
  }, [queryClient, queryKey]);

  const hasData = query.data !== undefined;
  const loading = !hasData && (query.isLoading || query.isFetching);
  const refreshing = hasData && query.isFetching;
  return {
    data: query.data,
    loading,
    refreshing,
    error: query.error ?? null,
    refresh,
  };
}
