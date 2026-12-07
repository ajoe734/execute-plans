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
  const { widgetId, widgetType, dataSource, entitlementKey, registryVersion, refreshToken, enabled = true } = opts;
  const resolver = opts.resolver ?? widgetDataResolver;
  const paramsKey = JSON.stringify(opts.params ?? null);
  const [result, setResult] = useState<WidgetDataResult>(LOADING_RESULT);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const scope = { tenantId: getAuthProvider().getTenantId(), entitlementKey, registryVersion };
    const req = { widgetId, widgetType, dataSource, params: opts.params };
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
  }, [resolver, enabled, widgetId, widgetType, dataSource, entitlementKey, registryVersion, refreshToken, paramsKey]);

  return result;
}
