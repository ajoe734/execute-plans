import { describe, expect, it, vi } from "vitest";

import type { TradingDataQueryResponseV2 } from "@/lib/bff-v1/agora/tradingRoomTypes";

import { AGORA_WIDGET_CONTRACT_HASHES } from "./registry";
import {
  FACTOR_EVALUATOR_SEMANTICS_VERSION,
  WidgetDataResolver,
  mapWidgetResponse,
  type WidgetDataQuery,
  type WidgetDataScope,
} from "./WidgetDataResolver";

const V2_CHECKSUM = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV2}` as const;
const V3_CHECKSUM = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV3}` as const;

const scope: WidgetDataScope = {
  tenantId: "t1",
  userId: "u1",
  entitlementKey: "e1",
  registryVersion: "widget_registry.v2",
};
const scopeV3: WidgetDataScope = {
  ...scope,
  registryVersion: "widget_registry.v3",
  registryChecksum: V3_CHECKSUM,
};
const req = {
  widgetType: "candidate_ranking_table",
  strategyId: "s1",
  cutoff: "2026-12-07T00:00:00Z",
};

function resp(over: Partial<TradingDataQueryResponseV2> = {}): TradingDataQueryResponseV2 {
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
const ok = (over?: Partial<TradingDataQueryResponseV2>): WidgetDataQuery =>
  vi.fn(async () => resp(over));

describe("WidgetDataResolver", () => {
  it("sends canonical Data V2 wire request with pins and passes rows verbatim without fabricated defaults (FE-1.5)", async () => {
    const q = ok();
    const out = await new WidgetDataResolver(q).resolve(scope, {
      ...req,
      params: { limit: 25 },
    });
    expect(q).toHaveBeenCalledWith(
      {
        request_version: "2.0",
        widget_type: "candidate_ranking_table",
        data_source_id: "agora.candidate.members",
        query: { strategy_id: "s1", limit: 25 },
        registry_version: "widget_registry.v2",
        registry_checksum: V2_CHECKSUM,
        cutoff: req.cutoff,
      },
      { signal: undefined },
    );
    expect(out).toMatchObject({ state: "ok", rows: [{ candidate_id: "c1" }] });
    expect(JSON.stringify(out)).not.toMatch(/cand_default|pos_default|0\.85/);
  });

  it("rejects invalid ordinary and Factor queries with INVALID_REQUEST before cache lookup or transport", async () => {
    const q = ok();
    const resolver = new WidgetDataResolver(q);
    // Prime a valid cache entry that a silently rewritten query would alias.
    await resolver.resolve(scope, { ...req, params: { limit: 25 } });
    await resolver.resolve(scope, req);
    expect(q).toHaveBeenCalledTimes(2);
    const bad: Record<string, unknown>[] = [
      { filters: { status: "x" } },
      { limit: 25, unsupported_extra: "x" },
      { limit: -1 },
      { limit: 0 },
      { limit: 1.5 },
      { limit: "25" },
      { limit: null },
      { limit: 10_001 },
      { strategy_id: "  " },
      { strategy_id: 7 },
    ];
    for (const params of bad) {
      expect(resolver.peek(scope, { ...req, params })).toBeUndefined();
      expect(await resolver.resolve(scope, { ...req, params })).toEqual({
        state: "unavailable",
        rows: [],
        reason: "INVALID_REQUEST",
      });
    }
    expect(q).toHaveBeenCalledTimes(2);
  });

  it("rejects unknown Factor fields and non-string or blank evaluator versions without defaulting", async () => {
    const q = ok({ widget_type: "factor_series", source: "agora.factor.series" });
    const resolver = new WidgetDataResolver(q);
    const factorReq = { widgetType: "factor_series", dataSource: "agora.factor.series", cutoff: req.cutoff };
    const base = { rule_ref: "r1", rule_digest: "sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd", dataset_ref: "ds", instrument: "2330.TW", frequency: "1d", window: { start: "2026-01-01", end: "2026-02-01" } };
    await resolver.resolve(scopeV3, { ...factorReq, params: base });
    expect(q).toHaveBeenCalledTimes(1);
    expect((q as ReturnType<typeof vi.fn>).mock.calls[0][0].query.evaluator_semantics_version).toBe(
      FACTOR_EVALUATOR_SEMANTICS_VERSION,
    );
    for (const extra of [
      { unknown_field: 1 },
      { strategy_id: "s1" },
      { evaluator_semantics_version: "" },
      { evaluator_semantics_version: "   " },
      { evaluator_semantics_version: 2 },
      { evaluator_semantics_version: null },
    ]) {
      const r = { ...factorReq, params: { ...base, ...extra } };
      expect(resolver.peek(scopeV3, r)).toBeUndefined();
      expect(await resolver.resolve(scopeV3, r)).toMatchObject({ state: "unavailable", reason: "INVALID_REQUEST" });
    }
    expect(q).toHaveBeenCalledTimes(1);
  });

  it("rejects own __proto__ field, null params, blank strategyId and empty cutoff without aliasing primed entries", async () => {
    const q = ok({ widget_type: "factor_series", source: "agora.factor.series" });
    const resolver = new WidgetDataResolver(q);
    const factorReq = { widgetType: "factor_series", dataSource: "agora.factor.series", cutoff: req.cutoff };
    const base = { rule_ref: "r1", rule_digest: "sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd", dataset_ref: "ds", instrument: "2330.TW", frequency: "1d", window: { start: "2026-01-01", end: "2026-02-01" } };
    await resolver.resolve(scopeV3, { ...factorReq, params: base });
    expect(resolver.peek(scopeV3, { ...factorReq, params: base })).toBeDefined();
    const withProto = JSON.parse(`{"rule_ref":"r1","rule_digest":"sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","dataset_ref":"ds","instrument":"2330.TW","frequency":"1d","window":"20d","__proto__":{"x":1}}`);
    expect(Object.keys(withProto)).toContain("__proto__");
    const badFactor = { ...factorReq, params: withProto };
    expect(resolver.peek(scopeV3, badFactor)).toBeUndefined();
    expect(await resolver.resolve(scopeV3, badFactor)).toMatchObject({ state: "unavailable", reason: "INVALID_REQUEST" });
    expect(q).toHaveBeenCalledTimes(1);

    const q2 = ok();
    const r2 = new WidgetDataResolver(q2);
    await r2.resolve(scope, req);
    expect(r2.peek(scope, req)).toBeDefined();
    const badReqs = [
      { ...req, params: null as unknown as Record<string, unknown> },
      { ...req, strategyId: "" },
      { ...req, strategyId: "  " },
      { ...req, cutoff: "" },
      { ...req, cutoff: "  " },
    ];
    for (const r of badReqs) {
      expect(r2.peek(scope, r)).toBeUndefined();
      expect(await r2.resolve(scope, r)).toMatchObject({ state: "unavailable", reason: "INVALID_REQUEST" });
    }
    expect(q2).toHaveBeenCalledTimes(1);
  });

  it("preserves explicit cutoff and omitted defaults for valid ordinary requests (query identity)", async () => {
    const q = ok();
    await new WidgetDataResolver(q).resolve(scope, { widgetType: req.widgetType, strategyId: "s1" });
    expect((q as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({ query: { strategy_id: "s1" } });
    expect((q as ReturnType<typeof vi.fn>).mock.calls[0][0]).not.toHaveProperty("cutoff");
    expect((q as ReturnType<typeof vi.fn>).mock.calls[0][0].query).not.toHaveProperty("limit");
  });

  it("maps BE status/reason per SD D4 including DATASET_NOT_ENTITLED -> denied (FE-2.4)", () => {
    expect(mapWidgetResponse(resp({ status: "degraded", unavailable_reason: "STALE_DATA" })).state).toBe("stale");
    expect(mapWidgetResponse(resp({ status: "unavailable", data: {}, unavailable_reason: "DATA_MISSING" })).state).toBe("empty");
    expect(mapWidgetResponse(resp({ status: "unavailable", data: {}, unavailable_reason: "FILTERED_CUTOFF" })).state).toBe("empty");
    expect(mapWidgetResponse(resp({ status: "unavailable", data: {}, unavailable_reason: "TENANT_MISMATCH" })).state).toBe("denied");
    expect(
      mapWidgetResponse(resp({ status: "denied", data: {}, unavailable_reason: "DATASET_NOT_ENTITLED" })),
    ).toEqual({
      state: "denied",
      rows: [],
      reason: "DATASET_NOT_ENTITLED",
    });
    expect(
      mapWidgetResponse(resp({ status: "unavailable", data: {}, unavailable_reason: "DATASET_NOT_ENTITLED" })),
    ).toEqual({
      state: "denied",
      rows: [],
      reason: "DATASET_NOT_ENTITLED",
    });
    expect(mapWidgetResponse(resp({ status: "unavailable", data: {}, unavailable_reason: "UNWIRED_WIDGET_TYPE" }))).toMatchObject({
      state: "unavailable",
      reason: "UNWIRED_WIDGET_TYPE",
    });
    expect(mapWidgetResponse(resp({ data: { candidates: [] } })).state).toBe("empty");
    expect(mapWidgetResponse(resp({ data: { weird: 1 } }))).toMatchObject({ state: "unavailable", reason: "INVALID_RESPONSE" });
  });

  it("aligns funnel rows to canonical Registry {status, count} schema and passes events/evidence/points verbatim (FE-2.5)", () => {
    expect(mapWidgetResponse(resp({ data: { events: [{ event_id: "e1" }], event_count: 1 } })).rows).toEqual([{ event_id: "e1" }]);
    // Canonical BE P0 funnel payload (`data.funnel` with `{status, count}`).
    expect(
      mapWidgetResponse(
        resp({
          widget_type: "candidate_funnel",
          data: {
            funnel: [
              { status: "discovered", count: 2 },
              { status: "shortlisted", count: 1 },
            ],
            funnel_stages: { discovered: 2, shortlisted: 1 },
            total_candidates: 3,
          },
        }),
      ).rows,
    ).toEqual([
      { status: "discovered", count: 2 },
      { status: "shortlisted", count: 1 },
    ]);
    // Fallback `funnel_stages` map also produces `{status, count}` (not `{stage, count}`).
    expect(
      mapWidgetResponse(
        resp({
          widget_type: "candidate_funnel",
          data: { funnel_stages: { discovered: 2 }, total_candidates: 2 },
        }),
      ).rows,
    ).toEqual([{ status: "discovered", count: 2 }]);
    expect(mapWidgetResponse(resp({ data: { evidence_refs: [{ id: "x" }] } })).rows).toEqual([{ id: "x" }]);
    expect(mapWidgetResponse(resp({ data: { points: [{ t: 1, v: 0 }] } })).rows).toEqual([{ t: 1, v: 0 }]);
  });

  it("isolates cache by tenant, user, entitlement, registry version, data_source_id, strategy and cutoff", async () => {
    const r = new WidgetDataResolver(ok());
    await r.resolve(scope, req);
    expect(r.peek(scope, req)).toBeDefined();
    expect(r.peek(scope, { ...req, cutoff: "x" })).toBeUndefined();
    expect(r.peek(scope, { ...req, strategyId: "s2" })).toBeUndefined();
    expect(r.peek({ ...scope, registryVersion: "widget_registry.v1" }, req)).toBeUndefined();
    expect(r.peek(scope, { ...req, dataSource: "agora.candidate.score_components" })).toBeUndefined();
  });

  it("preserves distinct data_source_id (agora.candidate.members vs agora.candidate.score_components) on wire and in cache (FE-2.3)", async () => {
    const q: WidgetDataQuery = vi.fn(async (wireReq) =>
      resp({
        source: wireReq.data_source_id,
        data:
          wireReq.data_source_id === "agora.candidate.score_components"
            ? { candidates: [{ candidate_id: "c1", components: [{ component_id: "mom", contribution: 80 }] }] }
            : { candidates: [{ candidate_id: "c1", rank: 1, effective_score: 80 }] },
      }),
    );
    const r = new WidgetDataResolver(q);

    const members = await r.resolve(scope, {
      ...req,
      dataSource: "agora.candidate.members",
    });
    const scores = await r.resolve(scope, {
      ...req,
      dataSource: "agora.candidate.score_components",
    });

    expect(q).toHaveBeenCalledTimes(2);
    expect(vi.mocked(q).mock.calls[0][0]).toMatchObject({
      request_version: "2.0",
      widget_type: "candidate_ranking_table",
      data_source_id: "agora.candidate.members",
    });
    expect(vi.mocked(q).mock.calls[1][0]).toMatchObject({
      request_version: "2.0",
      widget_type: "candidate_ranking_table",
      data_source_id: "agora.candidate.score_components",
    });
    expect(members.rows).toEqual([{ candidate_id: "c1", rank: 1, effective_score: 80 }]);
    expect(scores.rows).toEqual([
      { candidate_id: "c1", components: [{ component_id: "mom", contribution: 80 }] },
    ]);
    expect(r.peek(scope, { ...req, dataSource: "agora.candidate.members" })?.rows).toEqual(members.rows);
    expect(r.peek(scope, { ...req, dataSource: "agora.candidate.score_components" })?.rows).toEqual(scores.rows);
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

  it("clears the whole cache on TENANT_MISMATCH / FORBIDDEN / DATASET_NOT_ENTITLED (FE-2.4)", async () => {
    for (const [status, reason] of [
      ["unavailable", "TENANT_MISMATCH"],
      ["denied", "DATASET_NOT_ENTITLED"],
    ] as const) {
      let deny = false;
      const r = new WidgetDataResolver(async () =>
        deny ? resp({ status, data: {}, unavailable_reason: reason }) : resp(),
      );
      await r.resolve(scope, req);
      await r.resolve(scope, { ...req, widgetType: "evidence_trace" });
      deny = true;
      expect(await r.resolve(scope, req)).toMatchObject({ state: "denied", rows: [], reason });
      expect(r.peek(scope, { ...req, widgetType: "evidence_trace" })).toBeUndefined();
    }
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

  it("sends canonical Data V2 factor_series query under v3 with evaluator_semantics_version and without strategy_id (FE-1.5)", async () => {
    const q = ok({
      widget_type: "factor_series",
      source: "agora.factor.series",
      data: {
        points: [
          { timestamp: "2026-11-02T05:30:00Z", value: null, validity_reason: "insufficient_history" },
          { timestamp: "2026-11-03T05:30:00Z", value: 101.5, validity_reason: null },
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
    const out = await r.resolve(scopeV3, {
      widgetType: "factor_series",
      dataSource: "agora.factor.series",
      strategyId: "s1",
      cutoff: "2026-12-07T00:00:00Z",
      params: factorParams,
    });
    expect(q).toHaveBeenCalledWith(
      {
        request_version: "2.0",
        widget_type: "factor_series",
        data_source_id: "agora.factor.series",
        query: {
          ...factorParams,
          evaluator_semantics_version: FACTOR_EVALUATOR_SEMANTICS_VERSION,
        },
        registry_version: "widget_registry.v3",
        registry_checksum: V3_CHECKSUM,
        cutoff: "2026-12-07T00:00:00Z",
      },
      { signal: undefined },
    );
    expect(out).toMatchObject({
      state: "ok",
      rows: [
        { timestamp: "2026-11-02T05:30:00Z", value: null, validity_reason: "insufficient_history" },
        { timestamp: "2026-11-03T05:30:00Z", value: 101.5, validity_reason: null },
      ],
    });
    // Cache isolates by factor params (e.g. rule_digest) and is invariant to key order.
    expect(
      r.peek(scopeV3, {
        widgetType: "factor_series",
        dataSource: "agora.factor.series",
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
      r.peek(scopeV3, {
        widgetType: "factor_series",
        dataSource: "agora.factor.series",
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

  it("fails closed on missing Registry entry, unsupported pin, checksum mismatch, and unapproved dataSource without querying BFF (FE-2.2)", async () => {
    const q = ok();
    const r = new WidgetDataResolver(q);

    // Unsupported / 'latest' registry version
    expect(await r.resolve({ ...scope, registryVersion: "latest" }, req)).toMatchObject({
      state: "unavailable",
      rows: [],
      reason: "REGISTRY_VERSION_UNSUPPORTED",
    });

    // Checksum mismatch
    expect(
      await r.resolve(
        { ...scope, registryVersion: "widget_registry.v3", registryChecksum: `sha256:${"0".repeat(64)}` },
        req,
      ),
    ).toMatchObject({
      state: "unavailable",
      rows: [],
      reason: "REGISTRY_CHECKSUM_MISMATCH",
    });

    // Missing Registry entry: factor_series is NOT in widget_registry.v2 (fail-closed!)
    expect(
      await r.resolve(scope, {
        widgetType: "factor_series",
        dataSource: "agora.factor.series",
      }),
    ).toMatchObject({
      state: "unavailable",
      rows: [],
      reason: "UNKNOWN_WIDGET_TYPE",
    });

    // Missing Registry entry even when dataSource is omitted (fail-closed!)
    expect(
      await r.resolve(scope, {
        widgetType: "not_in_registry_widget",
      }),
    ).toMatchObject({
      state: "unavailable",
      rows: [],
      reason: "UNKNOWN_WIDGET_TYPE",
    });

    // Unapproved data_source_id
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

  it("rejects malformed explicit dataSource without aliasing a primed omitted-source entry", async () => {
    const q = ok({ widget_type: "candidate_ranking_table", source: "agora.candidate.members" });
    const resolver = new WidgetDataResolver(q);
    const base = { widgetType: "candidate_ranking_table", cutoff: req.cutoff };
    await resolver.resolve(scopeV3, base);
    expect(resolver.peek(scopeV3, base)).toBeDefined();
    expect(q).toHaveBeenCalledTimes(1);
    for (const dataSource of ["", "   ", " agora.candidate.members ", 5 as unknown as string]) {
      const r = { ...base, dataSource };
      expect(resolver.peek(scopeV3, r)).toBeUndefined();
      expect(await resolver.resolve(scopeV3, r)).toMatchObject({ state: "unavailable", reason: "INVALID_REQUEST" });
    }
    expect(q).toHaveBeenCalledTimes(1);
    await resolver.resolve(scopeV3, { ...base, dataSource: null });
    expect(q).toHaveBeenCalledTimes(2); // null = omitted: valid, sent with registry default source
    expect((q as unknown as ReturnType<typeof vi.fn>).mock.calls[1][0].data_source_id).toBe("agora.candidate.members");
  });
});
