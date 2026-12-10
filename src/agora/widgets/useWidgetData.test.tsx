import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WidgetDataResolver } from "./WidgetDataResolver";
import { useWidgetData } from "./useWidgetData";

vi.mock("@/lib/auth/AuthProvider", () => ({
  useAuth: () => ({
    bffSession: { identity: { tenantId: "t1", userId: "u1", roles: ["viewer"], capabilities: [] } },
  }),
}));
vi.mock("@/lib/bff-v1/headers", () => ({
  getAuthProvider: () => ({ getTenantId: () => null }),
}));

describe("useWidgetData", () => {
  it("uses bffSession identity (dev cookie session) and shares one entitlementKey across widget types", async () => {
    const query = vi.fn(async (_req?: unknown) => ({
      widget_type: "x", status: "ok", source: "s", as_of: "", cutoff: "", lineage: [], data: { rows: [{ a: 1 }] },
    }));
    const resolver = new WidgetDataResolver(query as never);
    const base = { registryVersion: "widget_registry.v2", resolver };
    const a = renderHook(() => useWidgetData({ ...base, widgetType: "a" }));
    const b = renderHook(() => useWidgetData({ ...base, widgetType: "b" }));
    await waitFor(() => expect(a.result.current.state).not.toBe("loading"));
    await waitFor(() => expect(b.result.current.state).not.toBe("loading"));
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toMatchObject({ tenant_id: "t1", user_id: "u1" });
    a.rerender();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("forwards full factor_series params, avoids redundant refetch on equal inline params, and refetches on param change", async () => {
    const query = vi.fn(async (_req?: unknown) => ({
      widget_type: "factor_series",
      status: "ok",
      source: "agora.factor.series",
      as_of: "2026-12-08T00:00:00Z",
      cutoff: "2026-12-08T00:00:00Z",
      lineage: [],
      data: { points: [{ timestamp: "2026-11-03T05:30:00Z", value: 1.5 }] },
      unavailable_reason: null,
    }));
    const resolver = new WidgetDataResolver(query as never);
    const initialParams = {
      rule_ref: "rule-1",
      rule_digest: "sha256:v1",
      dataset_ref: "tw_price_daily",
      instrument: "2330.TW",
      frequency: "1d",
      window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
    };
    const { result, rerender } = renderHook(
      ({ digest }: { digest: string }) =>
        useWidgetData({
          widgetType: "factor_series",
          strategyId: "strat-1",
          registryVersion: "widget_registry.v2",
          params: { ...initialParams, rule_digest: digest },
          resolver,
        }),
      { initialProps: { digest: "sha256:v1" } },
    );

    await waitFor(() => expect(result.current.state).toBe("ok"));
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toEqual({
      tenant_id: "t1",
      user_id: "u1",
      widget_type: "factor_series",
      params: initialParams,
    });

    // Re-rendering with a fresh object holding identical param values does not re-query.
    rerender({ digest: "sha256:v1" });
    expect(query).toHaveBeenCalledTimes(1);

    // Changing rule_digest triggers a new query with the updated digest.
    rerender({ digest: "sha256:v2" });
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    expect(query.mock.calls[1][0]).toMatchObject({
      widget_type: "factor_series",
      params: { ...initialParams, rule_digest: "sha256:v2" },
    });
  });
});
