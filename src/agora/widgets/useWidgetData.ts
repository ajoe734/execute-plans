import { useEffect, useState } from "react";

import { getAuthProvider } from "@/lib/bff-v1/headers";

import {
  LOADING_RESULT,
  widgetDataResolver,
  type WidgetDataRequest,
  type WidgetDataResolver,
  type WidgetDataResult,
} from "./WidgetDataResolver";

export interface UseWidgetDataOptions extends WidgetDataRequest {
  entitlementKey: string;
  registryVersion: string;
  /** Bumped by callers when upstream data changes (e.g. new decision events). */
  refreshToken?: unknown;
  enabled?: boolean;
  resolver?: WidgetDataResolver;
}

export function useWidgetData(opts: UseWidgetDataOptions): WidgetDataResult {
  const { widgetType, strategyId, cutoff, entitlementKey, registryVersion, refreshToken, enabled = true } = opts;
  const resolver = opts.resolver ?? widgetDataResolver;
  const [result, setResult] = useState<WidgetDataResult>(LOADING_RESULT);

  useEffect(() => {
    if (!enabled) {
      // Never leave a disabled widget in a perpetual loading state.
      setResult({ state: "unavailable", rows: [], reason: "DISABLED" });
      return;
    }
    const controller = new AbortController();
    const auth = getAuthProvider();
    const scope = {
      tenantId: auth.getTenantId(),
      userId: auth.getUserId?.() ?? null,
      entitlementKey,
      registryVersion,
    };
    const req = { widgetType, strategyId, cutoff };
    const cached = resolver.peek(scope, req);
    setResult(cached ?? LOADING_RESULT);
    resolver
      .resolve(scope, req, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setResult(next);
      })
      .catch(() => {
        /* aborted: discard */
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolver, enabled, widgetType, strategyId, cutoff, entitlementKey, registryVersion, refreshToken]);

  return result;
}
