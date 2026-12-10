import { describe, expect, it, vi } from "vitest";

import type { TradingDataQueryResponse } from "@/lib/bff-v1/agora/types";

import { WidgetDataResolver, mapWidgetResponse, type WidgetDataQuery, type WidgetDataScope } from "./WidgetDataResolver";

const scope: WidgetDataScope = { tenantId: "t1", userId: "u1", entitlementKey: "e1", registryVersion: "widget_registry.v2" };
const req = { widgetType: "candidate_ranking_table", strategyId: "s1", cutoff: "2026-12-07T00:00:00Z" };

function resp(over: Partial<TradingDataQueryResponse> = {}): TradingDataQueryResponse {
  return {
    widget_type: "candidate_ranking_table",
    status: "ok",
    source: "agora.candidate.members",
    as_of: "2026-12-07T00:00:00Z",
    cutoff: "2026-12-07T00:00:00Z",
    lineage: [],
    data: { candidates: [{ candidate_id: "c1" }], total: 1 },
    unavailable_reason: null,
    ...over,
  };
}
const ok = (over?: Partial<TradingDataQueryResponse>): WidgetDataQuery => vi.fn(async () => resp(over));

describe("WidgetDataResolver", () => {
  it("sends the BE wire request and passes rows verbatim without fabricated defaults", async () => {
    const q = ok();
    const out = await new WidgetDataResolver(q).resolve(scope, req);
    expect(q).toHaveBeenCalledWith(
      { tenant_id: "t1", user_id: "u1", widget_type: "candidate_ranking_table", cutoff: req.cutoff, params: { strategy_id: "s1" } },
      { signal: undefined },
    );
    expect(out).toMatchObject({ state: "ok", rows: [{ candidate_id: "c1" }] });
    expect(JSON.stringify(out)).not.toMatch(/cand_default|pos_default|0\.85/);
  });

  it("maps BE status/reason per SD D4", () => {
    expect(mapWidgetResponse(resp({ status: "degraded", unavailable_reason: "STALE_DATA" })).state).toBe("stale");
    expect(mapWidgetResponse(resp({ status: "unavailable", data: {}, unavailable_reason: "DATA_MISSING" })).state).toBe("empty");
    expect(mapWidgetResponse(resp({ status: "unavailable", data: {}, unavailable_reason: "FILTERED_CUTOFF" })).state).toBe("empty");
    expect(mapWidgetResponse(resp({ status: "unavailable", data: {}, unavailable_reason: "TENANT_MISMATCH" })).state).toBe("denied");
    expect(mapWidgetResponse(resp({ status: "unavailable", data: {}, unavailable_reason: "UNWIRED_WIDGET_TYPE" }))).toMatchObject({
      state: "unavailable",
      reason: "UNWIRED_WIDGET_TYPE",
    });
    expect(mapWidgetResponse(resp({ data: { candidates: [] } })).state).toBe("empty");
    expect(mapWidgetResponse(resp({ data: { weird: 1 } }))).toMatchObject({ state: "unavailable", reason: "INVALID_RESPONSE" });
  });

  it("adapter payloads reach the renderer as rows (events/funnel/evidence/points)", () => {
    expect(mapWidgetResponse(resp({ data: { events: [{ event_id: "e1" }], event_count: 1 } })).rows).toEqual([{ event_id: "e1" }]);
    expect(mapWidgetResponse(resp({ data: { funnel_stages: { discovered: 2 }, total_candidates: 2 } })).rows).toEqual([
      { stage: "discovered", count: 2 },
    ]);
    expect(mapWidgetResponse(resp({ data: { evidence_refs: [{ id: "x" }] } })).rows).toEqual([{ id: "x" }]);
    expect(mapWidgetResponse(resp({ data: { points: [{ t: 1, v: 0 }] } })).rows).toEqual([{ t: 1, v: 0 }]);
  });

  it("isolates cache by tenant, user, entitlement, registry version, strategy and cutoff", async () => {
    const r = new WidgetDataResolver(ok());
    await r.resolve(scope, req);
    expect(r.peek(scope, req)).toBeDefined();
    expect(r.peek(scope, { ...req, cutoff: "x" })).toBeUndefined();
    expect(r.peek(scope, { ...req, strategyId: "s2" })).toBeUndefined();
    expect(r.peek({ ...scope, registryVersion: "v1" }, req)).toBeUndefined();
  });

  it("clears the whole cache on identity or entitlement change", async () => {
    for (const next of [{ tenantId: "t2" }, { userId: "u2" }, { entitlementKey: "e2" }]) {
      const r = new WidgetDataResolver(ok());
      await r.resolve(scope, req);
      expect(r.peek({ ...scope, ...next }, req)).toBeUndefined();
      expect(r.peek(scope, req)).toBeUndefined(); // purged, not just missed
    }
  });

  it("keeps cache across >=2 widget types under one session-level scope", async () => {
    const q = ok();
    const r = new WidgetDataResolver(q);
    await r.resolve(scope, req);
    await r.resolve(scope, { ...req, widgetType: "evidence_trace" });
    expect(r.peek(scope, req)).toBeDefined();
    expect(r.peek(scope, { ...req, widgetType: "evidence_trace" })).toBeDefined();
    expect(q).toHaveBeenCalledTimes(2);
  });

  it("does not let a late response from a prior identity repopulate the cache", async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    const r = new WidgetDataResolver(async () => {
      await gate;
      return resp();
    });
    const inflight = r.resolve(scope, req);
    r.peek({ ...scope, tenantId: "t2" }, req); // identity switch clears cache
    release();
    await inflight;
    expect(r.peek(scope, req)).toBeUndefined();
  });

  it("clears the whole cache on TENANT_MISMATCH / FORBIDDEN", async () => {
    let reason: string | null = null;
    const r = new WidgetDataResolver(async () =>
      reason ? resp({ status: "unavailable", data: {}, unavailable_reason: reason }) : resp(),
    );
    await r.resolve(scope, req);
    await r.resolve(scope, { ...req, widgetType: "evidence_trace" });
    reason = "TENANT_MISMATCH";
    expect(await r.resolve(scope, req)).toMatchObject({ state: "denied", rows: [] });
    expect(r.peek(scope, { ...req, widgetType: "evidence_trace" })).toBeUndefined();
  });

  it("denies without querying when identity is missing", async () => {
    const q = ok();
    const out = await new WidgetDataResolver(q).resolve({ ...scope, userId: null }, req);
    expect(out.state).toBe("denied");
    expect(q).not.toHaveBeenCalled();
  });

  it("rejects on abort and does not cache", async () => {
    const c = new AbortController();
    const q: WidgetDataQuery = (_r, o) =>
      new Promise((_res, rej) => o.signal?.addEventListener("abort", () => rej(new DOMException("x", "AbortError"))));
    const r = new WidgetDataResolver(q);
    const p = r.resolve(scope, req, c.signal);
    c.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(r.peek(scope, req)).toBeUndefined();
  });

  it("maps thrown transport failure to unavailable with empty rows", async () => {
    const r = new WidgetDataResolver(async () => { throw new Error("boom"); });
    expect(await r.resolve(scope, req)).toMatchObject({ state: "unavailable", rows: [], reason: "TRANSPORT_ERROR" });
  });

  it("forwards full widget params including factor_series params without injecting strategy_id", async () => {
    const q = ok({
      widget_type: "factor_series",
      source: "agora.factor.series",
      data: {
        points: [
          { timestamp: "2026-11-02T05:30:00Z", value: null },
          { timestamp: "2026-11-03T05:30:00Z", value: 101.5 },
        ],
      },
    });
    const factorParams = {
      rule_ref: "rule-1",
      rule_digest: "sha256:aaa111",
      dataset_ref: "tw_price_daily",
      instrument: "2330.TW",
      frequency: "1d",
      window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
    };
    const r = new WidgetDataResolver(q);
    const out = await r.resolve(scope, {
      widgetType: "factor_series",
      strategyId: "s1",
      cutoff: "2026-12-07T00:00:00Z",
      params: factorParams,
    });
    expect(q).toHaveBeenCalledWith(
      {
        tenant_id: "t1",
        user_id: "u1",
        widget_type: "factor_series",
        cutoff: "2026-12-07T00:00:00Z",
        params: factorParams,
      },
      { signal: undefined },
    );
    expect(out).toMatchObject({
      state: "ok",
      rows: [
        { timestamp: "2026-11-02T05:30:00Z", value: null },
        { timestamp: "2026-11-03T05:30:00Z", value: 101.5 },
      ],
    });
    // Cache isolates by factor params (e.g. rule_digest) and is invariant to key order.
    expect(
      r.peek(scope, {
        widgetType: "factor_series",
        strategyId: "s1",
        cutoff: "2026-12-07T00:00:00Z",
        params: {
          window: { end: "2026-12-01T00:00:00Z", start: "2026-11-01T00:00:00Z" },
          frequency: "1d",
          instrument: "2330.TW",
          dataset_ref: "tw_price_daily",
          rule_digest: "sha256:aaa111",
          rule_ref: "rule-1",
        },
      }),
    ).toBeDefined();
    expect(
      r.peek(scope, {
        widgetType: "factor_series",
        strategyId: "s1",
        cutoff: "2026-12-07T00:00:00Z",
        params: { ...factorParams, rule_digest: "sha256:bbb222" },
      }),
    ).toBeUndefined();
  });

  it("extracts positions and risk rows (array, nested object, and flat risk_metrics payload)", () => {
    expect(
      mapWidgetResponse(
        resp({
          widget_type: "account_positions",
          source: "agora.trading_data.account_positions",
          data: { positions: [{ symbol: "2330.TW", quantity: 1000 }], position_count: 1 },
        }),
      ),
    ).toMatchObject({ state: "ok", rows: [{ symbol: "2330.TW", quantity: 1000 }] });

    expect(
      mapWidgetResponse(
        resp({
          widget_type: "risk_metrics",
          source: "agora.trading_data.risk_metrics",
          data: { max_drawdown: 0.04, risk_score: 0.12, risk_passed: true },
        }),
      ),
    ).toMatchObject({
      state: "ok",
      rows: [{ max_drawdown: 0.04, risk_score: 0.12, risk_passed: true }],
    });

    expect(
      mapWidgetResponse(
        resp({
          widget_type: "risk_invalidation_panel",
          data: { risk: [{ rule: "max_dd", state: "ok" }] },
        }),
      ),
    ).toMatchObject({ state: "ok", rows: [{ rule: "max_dd", state: "ok" }] });

    expect(
      mapWidgetResponse(
        resp({
          widget_type: "risk_invalidation_panel",
          data: { risk_metrics: { var_95: 0.02 } },
        }),
      ),
    ).toMatchObject({ state: "ok", rows: [{ var_95: 0.02 }] });
  });

  it("fails closed on unsupported or 'latest' registryVersion and unapproved dataSource without querying BFF", async () => {
    const q = ok();
    const r = new WidgetDataResolver(q);

    expect(await r.resolve({ ...scope, registryVersion: "latest" }, req)).toMatchObject({
      state: "unavailable",
      rows: [],
      reason: "REGISTRY_VERSION_UNSUPPORTED",
    });
    expect(
      await r.resolve(scope, {
        ...req,
        widgetType: "candidate_ranking_table",
        dataSource: "unapproved.evil.source",
      }),
    ).toMatchObject({
      state: "unavailable",
      rows: [],
      reason: "UNAPPROVED_DATA_SOURCE",
    });
    expect(q).not.toHaveBeenCalled();

    // Approved data_source_id from the pinned registry proceeds normally.
    const approved = await r.resolve(scope, {
      ...req,
      widgetType: "candidate_ranking_table",
      dataSource: "agora.candidate.members",
    });
    expect(approved.state).toBe("ok");
    expect(q).toHaveBeenCalledTimes(1);
  });
});
