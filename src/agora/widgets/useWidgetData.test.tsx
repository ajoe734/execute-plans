import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AGORA_WIDGET_CONTRACT_HASHES } from "./registry";
import { FACTOR_EVALUATOR_SEMANTICS_VERSION, WidgetDataResolver } from "./WidgetDataResolver";
import { useWidgetData } from "./useWidgetData";

const V2_CHECKSUM = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV2}` as const;
const V3_CHECKSUM = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV3}` as const;

vi.mock("@/lib/auth/AuthProvider", () => ({
  useAuth: () => ({
    bffSession: { identity: { tenantId: "t1", userId: "u1", roles: ["viewer"], capabilities: [] } },
  }),
}));
vi.mock("@/lib/bff-v1/headers", () => ({
  getAuthProvider: () => ({ getTenantId: () => null }),
}));

describe("useWidgetData", () => {
  it("uses bffSession identity (dev cookie session), sends canonical Data V2, and shares one entitlementKey across widget types", async () => {
    const query = vi.fn(async (wireReq?: { widget_type?: string }) => ({
      widget_type: wireReq?.widget_type ?? "candidate_ranking_table",
      status: "ok" as const,
      source: "agora.candidate.members",
      as_of: "2026-12-08T00:00:00Z",
      cutoff: "2026-12-08T00:00:00Z",
      lineage: [],
      data:
        wireReq?.widget_type === "evidence_trace"
          ? { evidence_refs: [{ ref_id: "ev-1" }] }
          : { candidates: [{ candidate_id: "c1" }] },
      unavailable_reason: null,
    }));
    const resolver = new WidgetDataResolver(query as never);
    const base = { registryVersion: "widget_registry.v2", registryChecksum: V2_CHECKSUM, resolver };
    const a = renderHook(() => useWidgetData({ ...base, widgetType: "candidate_ranking_table" }));
    const b = renderHook(() => useWidgetData({ ...base, widgetType: "evidence_trace" }));
    await waitFor(() => expect(a.result.current.state).toBe("ok"));
    await waitFor(() => expect(b.result.current.state).toBe("ok"));
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toEqual({
      request_version: "2.0",
      widget_type: "candidate_ranking_table",
      data_source_id: "agora.candidate.members",
      query: {},
      registry_version: "widget_registry.v2",
      registry_checksum: V2_CHECKSUM,
    });
    a.rerender();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("forwards Data V2 factor_series query under v3, avoids redundant refetch on equal inline params, and refetches on param change", async () => {
    const query = vi.fn(async (_req?: unknown) => ({
      widget_type: "factor_series",
      status: "ok" as const,
      source: "agora.factor.series",
      as_of: "2026-12-08T00:00:00Z",
      cutoff: "2026-12-08T00:00:00Z",
      lineage: [],
      data: { points: [{ timestamp: "2026-11-03T05:30:00Z", value: 1.5, validity_reason: null }] },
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
          dataSource: "agora.factor.series",
          strategyId: "strat-1",
          registryVersion: "widget_registry.v3",
          registryChecksum: V3_CHECKSUM,
          params: { ...initialParams, rule_digest: digest },
          resolver,
        }),
      { initialProps: { digest: "sha256:v1" } },
    );

    await waitFor(() => expect(result.current.state).toBe("ok"));
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toEqual({
      request_version: "2.0",
      widget_type: "factor_series",
      data_source_id: "agora.factor.series",
      query: {
        ...initialParams,
        evaluator_semantics_version: FACTOR_EVALUATOR_SEMANTICS_VERSION,
      },
      registry_version: "widget_registry.v3",
      registry_checksum: V3_CHECKSUM,
    });

    // Re-rendering with a fresh object holding identical param values does not re-query.
    rerender({ digest: "sha256:v1" });
    expect(query).toHaveBeenCalledTimes(1);

    // Changing rule_digest triggers a new query with the updated digest.
    rerender({ digest: "sha256:v2" });
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    expect(query.mock.calls[1][0]).toMatchObject({
      request_version: "2.0",
      widget_type: "factor_series",
      data_source_id: "agora.factor.series",
      query: {
        ...initialParams,
        rule_digest: "sha256:v2",
        evaluator_semantics_version: FACTOR_EVALUATOR_SEMANTICS_VERSION,
      },
    });
  });

  it("fails closed without querying BFF when widgetType is missing from pinned Registry and maps DATASET_NOT_ENTITLED to denied", async () => {
    const query = vi.fn(async () => ({
      widget_type: "factor_series",
      status: "denied" as const,
      source: "agora.factor.series",
      as_of: "2026-12-08T00:00:00Z",
      cutoff: "2026-12-08T00:00:00Z",
      lineage: [],
      data: {},
      unavailable_reason: "DATASET_NOT_ENTITLED",
    }));
    const resolver = new WidgetDataResolver(query as never);

    // factor_series is absent from v2 -> fails closed with zero BFF calls.
    const missing = renderHook(() =>
      useWidgetData({
        widgetType: "factor_series",
        dataSource: "agora.factor.series",
        registryVersion: "widget_registry.v2",
        resolver,
      }),
    );
    await waitFor(() => expect(missing.result.current.state).toBe("unavailable"));
    expect(missing.result.current.reason).toBe("UNKNOWN_WIDGET_TYPE");
    expect(query).not.toHaveBeenCalled();

    // Under v3, DATASET_NOT_ENTITLED maps cleanly to denied (not unavailable).
    const denied = renderHook(() =>
      useWidgetData({
        widgetType: "factor_series",
        dataSource: "agora.factor.series",
        registryVersion: "widget_registry.v3",
        registryChecksum: V3_CHECKSUM,
        params: {
          rule_ref: "rule-1",
          rule_digest: "sha256:v1",
          dataset_ref: "tw_price_daily",
          instrument: "2330.TW",
          frequency: "1d",
          window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
        },
        resolver,
      }),
    );
    await waitFor(() => expect(denied.result.current.state).toBe("denied"));
    expect(denied.result.current.reason).toBe("DATASET_NOT_ENTITLED");
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("distinguishes omitted params from explicit null in both directions", async () => {
    const query = vi.fn(async () => ({
      widget_type: "candidate_ranking_table",
      status: "ok" as const,
      source: "agora.candidate.members",
      as_of: "2026-12-08T00:00:00Z",
      cutoff: "2026-12-08T00:00:00Z",
      lineage: [],
      data: { candidates: [{ candidate_id: "c1" }] },
      unavailable_reason: null,
    }));
    const resolver = new WidgetDataResolver(query as never);
    const { result, rerender } = renderHook(
      ({ params }: { params?: Record<string, unknown> | null }) =>
        useWidgetData({
          widgetType: "candidate_ranking_table",
          registryVersion: "widget_registry.v2",
          registryChecksum: V2_CHECKSUM,
          params: params as never,
          resolver,
        }),
      { initialProps: {} as { params?: Record<string, unknown> | null } },
    );
    await waitFor(() => expect(result.current.state).toBe("ok"));
    rerender({ params: null });
    await waitFor(() => expect(result.current.reason).toBe("INVALID_REQUEST"));
    expect(result.current.rows).toEqual([]);
    rerender({});
    await waitFor(() => expect(result.current.state).toBe("ok"));
    expect(query).toHaveBeenCalledTimes(2); // null never reached transport; omitted refetched once
  });
});
