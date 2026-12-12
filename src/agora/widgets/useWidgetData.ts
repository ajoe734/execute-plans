import { useEffect, useState } from "react";

import { useAuth } from "@/lib/auth/AuthProvider";
import { getAuthProvider } from "@/lib/bff-v1/headers";

import {
  LOADING_RESULT,
  serializeWidgetParams,
  widgetDataResolver,
  type WidgetDataRequest,
  type WidgetDataResolver,
  type WidgetDataResult,
} from "./WidgetDataResolver";

export interface UseWidgetDataOptions extends WidgetDataRequest {
  registryVersion: string;
  /** Optional record-pinned registry checksum (`sha256:<64-hex>`). */
  registryChecksum?: string | null;
  /** Bumped by callers when upstream data changes (e.g. new decision events). */
  refreshToken?: unknown;
  enabled?: boolean;
  resolver?: WidgetDataResolver;
}

export function useWidgetData(opts: UseWidgetDataOptions): WidgetDataResult {
  const {
    widgetType,
    strategyId,
    cutoff,
    params,
    dataSource,
    registryVersion,
    registryChecksum,
    refreshToken,
    enabled = true,
  } = opts;
  const resolver = opts.resolver ?? widgetDataResolver;
  // Omitted params (defaults apply) must not share a key with explicit null (rejected).
  const paramsKey = params === undefined ? "omitted" : serializeWidgetParams(params);
  const { bffSession } = useAuth();
  // Prefer the BFF session identity (works for dev cookie sessions where the
  // auth provider is cleared); fall back to the provider for bearer flows.
  const identity = bffSession?.identity;
  const provider = identity ? null : getAuthProvider();
  const tenantId = identity?.tenantId ?? provider?.getTenantId() ?? null;
  const userId = identity?.userId ?? provider?.getUserId?.() ?? null;
  // Session-level entitlement key: identical for every widget in a session so
  // the shared resolver cache is not cleared between widget types.
  const entitlementKey = identity
    ? `roles:${[...identity.roles].sort().join(",")}|caps:${[...identity.capabilities].sort().join(",")}`
    : "session:unknown";
  const [result, setResult] = useState<WidgetDataResult>(LOADING_RESULT);

  useEffect(() => {
    if (!enabled) {
      // Never leave a disabled widget in a perpetual loading state.
      setResult({ state: "unavailable", rows: [], reason: "DISABLED" });
      return;
    }
    const controller = new AbortController();
    const scope = {
      tenantId,
      userId,
      entitlementKey,
      registryVersion,
      registryChecksum,
    };
    const req: WidgetDataRequest = {
      widgetType,
      strategyId,
      cutoff,
      params,
      dataSource,
    };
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
    // paramsKey tracks deep params changes without re-running on inline object identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    resolver,
    enabled,
    widgetType,
    strategyId,
    cutoff,
    paramsKey,
    dataSource,
    tenantId,
    userId,
    entitlementKey,
    registryVersion,
    registryChecksum,
    refreshToken,
  ]);

  return result;
}
