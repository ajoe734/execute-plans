import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WidgetDataResolver, mapWidgetResponse, rowsFromWidgetData } from "@/agora/widgets/WidgetDataResolver";
import { loadWidgetRegistry } from "@/agora/widgets/registry";
import { extractWidgetQueryParams } from "@/agora/trading-room/WorkspaceGridEditor";
import { tradingRoomErrorMessage } from "@/agora/pages/trading-room/TradingRoomWorkspace";
import { workspaceAcceptConflictCopy } from "@/agora/i18n";
import { BffError, normalizeBffErrorEnvelope } from "@/lib/bff-v1/errors";
import { setAuthProvider } from "@/lib/bff-v1/headers";

const scope = { tenantId: "audit-tenant", userId: "audit-user", entitlementKey: "audit-entitlement", registryVersion: "widget_registry.v2" };
const requests: Array<Record<string, unknown>> = [];
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  requests.length = 0;
  setAuthProvider({ getToken: () => null, getTenantId: () => scope.tenantId, getUserId: () => scope.userId });
  fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push(body);
    return new Response(JSON.stringify({ data: {
      widget_type: body.widget_type,
      status: "ok", source: "agora.candidate.members", as_of: "2026-12-08T00:00:00Z",
      cutoff: "2026-12-08T00:00:00Z", lineage: [],
      data: { candidates: [{ candidate_id: "candidate-a", instrument: "2330", effective_score: 90 }] },
      unavailable_reason: null,
    } }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("audit positive controls through actual Registry, resolver and HTTP client modules", () => {
  it("uses the real current Registry and can fetch the admitted candidate member source", async () => {
    const loaded = loadWidgetRegistry(scope.registryVersion);
    expect(loaded.ok).toBe(true);
    const resolver = new WidgetDataResolver();
    const out = await resolver.resolve(scope, { widgetType: "candidate_ranking_table", dataSource: "agora.candidate.members", strategyId: "strategy-a", params: { limit: 10 } });
    expect(out.state).toBe("ok");
    expect(out.rows[0]).toMatchObject({ candidate_id: "candidate-a", effective_score: 90 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/bff/agora/trading-data/query");
  });

  it("rejects an unsupported Registry version before HTTP transport", async () => {
    const out = await new WidgetDataResolver().resolve({ ...scope, registryVersion: "latest" }, { widgetType: "candidate_ranking_table", dataSource: "agora.candidate.members" });
    expect(out).toMatchObject({ state: "unavailable", reason: "REGISTRY_VERSION_UNSUPPORTED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a source not in the existing Registry entry", async () => {
    const out = await new WidgetDataResolver().resolve(scope, { widgetType: "candidate_ranking_table", dataSource: "agora.not.allowed" });
    expect(out).toMatchObject({ state: "unavailable", reason: "UNAPPROVED_DATA_SOURCE" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("positive control: a changed limit really changes the captured HTTP body", async () => {
    const resolver = new WidgetDataResolver();
    for (const limit of [10, 20]) await resolver.resolve(scope, { widgetType: "candidate_ranking_table", dataSource: "agora.candidate.members", strategyId: "strategy-a", params: { limit } });
    expect(requests).toHaveLength(2);
    expect(requests[0]).not.toEqual(requests[1]);
  });

  it("positive control: the current six known Factor fields are retained", () => {
    const params = { rule_ref: "r", rule_digest: "d", dataset_ref: "ds", instrument: "2330", frequency: "1d", window: 30 };
    expect(extractWidgetQueryParams({ widgetType: "factor_series", query: { params } } as never)).toEqual(params);
  });

  it("positive control: an ordinary query preserves its supported limit", () => {
    expect(extractWidgetQueryParams({ widgetType: "candidate_ranking_table", query: { limit: 10 } } as never)).toEqual({ limit: 10 });
  });

  it("positive control: the existing test-fixture detail_type shape selects specific copy", () => {
    const normalized = normalizeBffErrorEnvelope({ error: {
      code: "PRECONDITION_FAILED", i18nKey: "errors.PRECONDITION_FAILED", message: "conflict", retryable: false, userActionable: true,
      details: { detail_type: "workspace_already_exists" },
    } }, 412, "audit-fixture");
    expect(tradingRoomErrorMessage(new BffError(412, normalized!), "fallback", ((key: string) => key) as never, "zh-TW")).toBe(workspaceAcceptConflictCopy("zh-TW", "workspace_already_exists"));
  });

  it("positive control: rows already containing the registered funnel fields retain them", () => {
    expect(rowsFromWidgetData({ records: [{ status: "shortlisted", count: 1 }] }, "candidate_funnel")).toEqual([{ status: "shortlisted", count: 1 }]);
  });

  it("positive control: the existing general authorization-denial reason maps to denied", () => {
    const out = mapWidgetResponse({ widget_type: "factor_series", status: "unavailable", source: "agora.factor.series", as_of: "", cutoff: "", lineage: [], data: {}, unavailable_reason: "FORBIDDEN" });
    expect(out).toMatchObject({ state: "denied", rows: [] });
  });
});

describe("audit contract requirements not covered by the passing project suite", () => {
  it("preserves distinct approved source identities in actual HTTP requests", async () => {
    const loaded = loadWidgetRegistry(scope.registryVersion);
    if (!loaded.ok) throw new Error("positive Registry setup failed");
    const entry = loaded.entriesByType.get("candidate_ranking_table");
    expect(entry?.allowed_data_sources).toEqual(["agora.candidate.members", "agora.candidate.score_components"]);
    const resolver = new WidgetDataResolver();
    for (const dataSource of entry!.allowed_data_sources) {
      await resolver.resolve(scope, { widgetType: "candidate_ranking_table", dataSource, strategyId: "strategy-a", params: { limit: 10 } });
    }
    expect(requests).toHaveLength(2);
    // The source operation must survive transport; cache-key differences cannot select it in BE.
    expect(requests[0]).not.toEqual(requests[1]);
  });

  it("blocks a widget missing from the actual pinned Registry before HTTP transport", async () => {
    const loaded = loadWidgetRegistry(scope.registryVersion);
    if (!loaded.ok) throw new Error("positive Registry setup failed");
    expect(loaded.entriesByType.has("audit_missing_widget")).toBe(false);
    await new WidgetDataResolver().resolve(scope, { widgetType: "audit_missing_widget", dataSource: "agora.factor.series", params: { rule_ref: "rule-a" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves the required Factor evaluator semantics pin", () => {
    const params = { rule_ref: "r", rule_digest: "d", dataset_ref: "ds", instrument: "2330", frequency: "1d", window: 30, evaluator_semantics_version: "factor_rule_eval.v2" };
    const output = extractWidgetQueryParams({ widgetType: "factor_series", query: { params } } as never);
    expect(output).toHaveProperty("evaluator_semantics_version", "factor_rule_eval.v2");
  });

  it("rejects or preserves an unsupported Factor query field rather than silently changing the query", () => {
    let output: Record<string, unknown>;
    try {
      output = extractWidgetQueryParams({ widgetType: "factor_series", query: { params: { rule_ref: "r", unknown_filter: "must-not-disappear" } } } as never);
    } catch {
      return; // Explicit local rejection is acceptable; forwarded fields may also be rejected by BE.
    }
    expect(output).toHaveProperty("unknown_filter", "must-not-disappear");
  });

  it("maps a real BFF details.reason conflict through the real normalizer to the specific copy", () => {
    const canonicalEnvelope = { detail: { error: {
      code: "PRECONDITION_FAILED", i18nKey: "errors.PRECONDITION_FAILED",
      message: "A workspace already exists for this strategy; refresh and review before replacing it.",
      retryable: false, userActionable: true,
      details: { reason: "workspace_already_exists", current_etag: '"workspace-v2"' },
    } } };
    const normalized = normalizeBffErrorEnvelope(canonicalEnvelope, 412, "audit-correlation");
    expect(normalized).not.toBeNull();
    const error = new BffError(412, normalized!);
    expect(error.details?.reason).toBe("workspace_already_exists");
    const actual = tradingRoomErrorMessage(error, "fallback", ((key: string) => key) as never, "zh-TW");
    expect(actual).toBe(workspaceAcceptConflictCopy("zh-TW", "workspace_already_exists"));
  });

  it("emits funnel rows with all required fields of its actual Registry entry", () => {
    const loaded = loadWidgetRegistry(scope.registryVersion);
    if (!loaded.ok) throw new Error("positive Registry setup failed");
    const fields = loaded.entriesByType.get("candidate_funnel")!.required_fields;
    const rows = rowsFromWidgetData({ funnel_stages: { shortlisted: 1 } }, "candidate_funnel")!;
    expect(rows).toHaveLength(1);
    for (const field of fields) expect(rows[0]).toHaveProperty(field);
  });

  it("maps dataset entitlement loss to denied", () => {
    const out = mapWidgetResponse({ widget_type: "factor_series", status: "unavailable", source: "agora.factor.series", as_of: "", cutoff: "", lineage: [], data: {}, unavailable_reason: "DATASET_NOT_ENTITLED" });
    expect(out).toMatchObject({ state: "denied", rows: [] });
  });
});
