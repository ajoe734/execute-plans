import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import i18n from "@/i18n";
import type {
  AdjustmentSuggestion,
  PerformanceProjectionEnvelope,
  SuggestionActionEnvelope,
} from "@/lib/bff-v1/agora/performance";
import type {
  TradingRoomAggregate,
  TradingRoomPerformanceAttributionResponse,
} from "@/lib/bff-v1/agora/tradingRoom";
import { healthClass, StrategyPerformancePage } from "./StrategyPerformancePage";

const tradingRoomMocks = vi.hoisted(() => ({
  getTradingRoom: vi.fn(),
  listDecisionEvents: vi.fn(),
  getTradingRoomShadowComparison: vi.fn(),
  getTraderImitationComparison: vi.fn(),
  getTradingRoomPaperBook: vi.fn(),
}));

const servantReportMocks = vi.hoisted(() => ({
  listServantTraderReports: vi.fn(),
  createServantTraderReport: vi.fn(),
}));

const performanceMocks = vi.hoisted(() => ({
  getStrategyPerformance: vi.fn(),
  actOnPerformanceSuggestion: vi.fn(),
  getAgoraPerformanceAttribution: vi.fn(),
}));

const accessMocks = vi.hoisted(() => ({
  useAgoraWriteAccess: vi.fn(),
}));

const zhPerformance = i18n.getFixedT("zh-TW", undefined, "agora.performance");

vi.mock("@/lib/bff-v1/agora/tradingRoom", () => ({
  getTradingRoom: tradingRoomMocks.getTradingRoom,
  listDecisionEvents: tradingRoomMocks.listDecisionEvents,
  getTradingRoomShadowComparison: tradingRoomMocks.getTradingRoomShadowComparison,
  getTraderImitationComparison: tradingRoomMocks.getTraderImitationComparison,
  getTradingRoomPaperBook: tradingRoomMocks.getTradingRoomPaperBook,
}));

vi.mock("@/lib/bff-v1/agora/servant", () => ({
  listServantTraderReports: servantReportMocks.listServantTraderReports,
  createServantTraderReport: servantReportMocks.createServantTraderReport,
}));

vi.mock("@/lib/bff-v1/agora/performance", () => ({
  getStrategyPerformance: performanceMocks.getStrategyPerformance,
  actOnPerformanceSuggestion: performanceMocks.actOnPerformanceSuggestion,
  getAgoraPerformanceAttribution: performanceMocks.getAgoraPerformanceAttribution,
}));

vi.mock("@/agora/useAgoraWriteAccess", () => ({
  useAgoraWriteAccess: accessMocks.useAgoraWriteAccess,
}));

const baseAggregate: TradingRoomAggregate = {
  data_cutoff: "2026-07-22T10:00:00Z",
  queue_summary: { add: 0, entry: 1, exit: 0, reduce: 0, review: 1 },
  risk_summary: { alerts: [], state: "normal" },
  snapshot_at: "2026-07-22T10:05:00Z",
  spec_version: "1.0",
  strategies: [
    {
      monitoring_state: "monitoring",
      pending_event_counts: { add: 0, entry: 1, exit: 0, reduce: 0, review: 0 },
      readiness_state: "ready",
      strategy_id: "strat-alpha",
      strategy_spec_registry_id: "reg-alpha",
      title: "Breakout Alpha",
    },
  ],
  user_scope_ref: "tenant:test",
};

function attributionResponse(
  overrides: Partial<TradingRoomPerformanceAttributionResponse> = {},
): TradingRoomPerformanceAttributionResponse {
  return {
    data: {
      dimensions: ["strategy"],
      id: "perf-latest",
      items: [
        {
          dimension: "strategy",
          dimension_key: "strat-alpha",
          holding_count: 1,
          id: "row-alpha",
          label: "Breakout Alpha",
          metrics: {
            holding_count: 1,
            latest_telemetry_at: "2026-07-22T10:04:00Z",
            runtime_count: 3,
            telemetry_runtime_count: 2,
            total_pnl: 1250,
            total_trades: 17,
            worst_drawdown: -0.042,
          },
          period: "latest",
          pnl_contribution_pct: 0.63,
          rank: 1,
          runtime_count: 3,
          source_refs: { strategy_ids: ["strat-alpha"] },
        },
      ],
      period: "latest",
      summary: {
        average_fill_rate: 0.98,
        average_slippage_bps: 1.2,
        basis: "live_telemetry",
        dimensions: ["strategy"],
        holding_count: 1,
        latest_telemetry_at: "2026-07-22T10:04:00Z",
        period: "latest",
        returned_row_count: 1,
        row_count: 1,
        runtime_count: 3,
        supported_dimensions: ["strategy"],
        telemetry_runtime_count: 2,
        total_exposure: 50000,
        total_notional: 75000,
        total_pnl: 1250,
        total_trades: 17,
        worst_drawdown: -0.042,
      },
    },
    meta: {
      composition_sources: ["portfolio_book", "runtime_telemetry"],
      policy: "read_only_performance_attribution",
      snapshot_at: "2026-07-22T10:04:00Z",
      surfaces: {
        portfolio_book: { status: "healthy" },
        runtime_telemetry: { status: "healthy" },
      },
    },
    page_info: { next_page_token: null, page_size: 50, total: 1 },
    ...overrides,
  };
}

function suggestion(overrides: Partial<AdjustmentSuggestion> = {}): AdjustmentSuggestion {
  return {
    suggestion_id: "suggestion-1",
    strategy_id: "strat-alpha",
    period: "latest",
    status: "proposed",
    version: 1,
    title: "Persisted threshold review",
    rationale: "BFF-authored rationale",
    expected_effect: { drawdown_delta: -0.01 },
    expected_risk: { turnover_delta: 0.02 },
    provenance: {
      source_id: "servant-run-1",
      source_type: "servant_analysis",
      produced_at: "2026-07-22T10:00:00Z",
      source_version: "v4",
      evidence_refs: ["sensitive://evidence-must-not-render"],
    },
    as_of: "2026-07-22T10:00:00Z",
    updated_at: null,
    no_order_route_proof: "agora_suggestion_state_only",
    ...overrides,
  };
}

function performanceEnvelope(): PerformanceProjectionEnvelope {
  const available = {
    status: "available" as const,
    as_of: "2026-07-22T10:00:00Z",
    source_ids: ["truth-projector"],
    reason: null,
  };
  return {
    data: {
      strategy_id: "strat-alpha",
      period: "latest",
      environment: "paper",
      availability: "available",
      freshness: {
        status: "available",
        snapshot_at: "2026-07-22T10:05:00Z",
        as_of: "2026-07-22T10:00:00Z",
        source_watermarks: { truth_projector: "2026-07-22T10:00:00Z" },
        projection_revision: 3,
        projection_generation: 9,
        unavailable_sources: [],
      },
      compliance: {
        availability: available,
        metrics: [{
          metric_id: "compliance-rate",
          label: "Policy compliance",
          value: 92,
          unit: "%",
          calculation_id: "calc-1",
          source_id: "compliance-projector",
          as_of: "2026-07-22T10:00:00Z",
          evidence_refs: ["sensitive://compliance-evidence"],
        }],
      },
      interventions: {
        availability: available,
        aggregate: { total: 1, by_status: { recorded: 1 } },
        items: [{
          intervention_id: "intervention-1",
          kind: "manual_override",
          status: "recorded",
          occurred_at: "2026-07-22T09:00:00Z",
          source_id: "intervention-ledger",
          evidence_refs: ["sensitive://intervention-evidence"],
        }],
      },
      execution_history: {
        availability: available,
        items: [{
          journey_id: "journey-1",
          status: "reconciled",
          occurred_at: "2026-07-22T08:00:00Z",
          updated_at: "2026-07-22T09:00:00Z",
          decision_ids: ["decision-1"],
          order_ids: ["order-1"],
          fill_ids: ["fill-1"],
          reconciliation_ids: ["reconciliation-1"],
          evidence_refs: ["sensitive://journey-evidence"],
          source_id: "canonical_trade_journey_projector",
        }],
      },
      warnings: {
        availability: available,
        items: [{
          warning_id: "warning-1",
          code: "THRESHOLD_BREACH",
          severity: "warning",
          occurred_at: "2026-07-22T09:30:00Z",
          source_id: "warning-projector",
          evidence_refs: ["sensitive://warning-evidence"],
          message: "BFF-authored threshold warning",
          details: { private_payload: "not rendered" },
        }],
      },
      adjustment_suggestions: { availability: available, items: [suggestion()] },
      no_order_route_proof: "agora_performance_read_only",
    },
    meta: { capability: "agora.performance.truth.v1" },
  };
}

function actionEnvelope(): SuggestionActionEnvelope {
  const readback = suggestion({
    status: "applied",
    version: 2,
    updated_at: "2026-07-22T10:06:00Z",
  });
  return {
    data: {
      receipt_id: "receipt-1",
      audit_event_id: "audit-1",
      suggestion_id: readback.suggestion_id,
      strategy_id: readback.strategy_id,
      action: "apply",
      previous_status: "proposed",
      status: "applied",
      previous_version: 1,
      version: 2,
      actor_id: "operator-1",
      reason: null,
      recorded_at: "2026-07-22T10:06:00Z",
      authoritative_readback: readback,
      idempotent_replay: false,
      execution_authority: "none",
      no_order_route_proof: "agora_suggestion_state_only",
    },
    meta: { authoritative_store: "agora_performance_sqlite" },
  };
}

function arrangeLoaded(
  aggregate: TradingRoomAggregate = baseAggregate,
  attribution: TradingRoomPerformanceAttributionResponse = attributionResponse(),
  detail: PerformanceProjectionEnvelope = performanceEnvelope(),
): void {
  tradingRoomMocks.getTradingRoom.mockResolvedValue(aggregate);
  performanceMocks.getAgoraPerformanceAttribution.mockResolvedValue(attribution);
  performanceMocks.getStrategyPerformance.mockResolvedValue(detail);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("crypto", { randomUUID: () => "00000000-0000-4000-8000-000000000001" });
  tradingRoomMocks.listDecisionEvents.mockResolvedValue({ items: [], etag: null });
  tradingRoomMocks.getTradingRoomShadowComparison.mockResolvedValue({ state: "not_found", reason: "decision_not_found" });
  accessMocks.useAgoraWriteAccess.mockReturnValue({
    actorId: "operator-1",
    agoraCapabilities: ["agora.performance.truth.v1"],
    capabilities: [],
    roles: ["operator"],
    loading: false,
    interactionAllowed: true,
    interactionDisabledReason: null,
    writeAllowed: true,
    writeDisabledReason: null,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("StrategyPerformancePage", () => {
  it("renders live attribution plus authoritative details and never exposes evidence refs", async () => {
    arrangeLoaded();
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    expect(await screen.findByRole("heading", { name: "策略執行與績效" })).toBeDefined();
    expect((await screen.findAllByText("Breakout Alpha")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("$1,250").length).toBeGreaterThan(0);
    expect(await screen.findByText("Policy compliance")).toBeDefined();
    expect(screen.getAllByText("BFF-authored threshold warning").length).toBeGreaterThan(0);
    expect(screen.getByText(/servant_analysis\/servant-run-1@v4/)).toBeDefined();
    expect(screen.queryByText(/sensitive:\/\//)).toBeNull();
    expect(screen.queryByText(/台積電|聯電|預估年化報酬|表現穩定/)).toBeNull();
    expect(performanceMocks.getStrategyPerformance).toHaveBeenCalledWith("strat-alpha", { period: "latest" });
  });

  it("keeps Trading Room strategies visible when attribution is missing", async () => {
    arrangeLoaded({
      ...baseAggregate,
      strategies: [
        ...baseAggregate.strategies,
        {
          monitoring_state: "shadow",
          pending_event_counts: { add: 0, entry: 0, exit: 0, reduce: 0, review: 0 },
          readiness_state: "conditional",
          strategy_id: "strat-beta",
          strategy_spec_registry_id: "reg-beta",
          title: "Carry Beta",
        },
      ],
    });
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    expect(await screen.findAllByText("Carry Beta")).toBeDefined();
    expect(screen.getAllByText("缺少歸因資料").length).toBeGreaterThan(0);
  });

  it("places the explained Unassigned bucket after named strategies", async () => {
    const attribution = attributionResponse();
    attribution.data.items = [
      {
        dimension: "strategy",
        dimension_key: "unassigned",
        holding_count: 0,
        id: "row-unassigned",
        label: "Unassigned",
        metrics: { runtime_count: 0, telemetry_runtime_count: 0, holding_count: 0, total_pnl: 0, total_trades: 6841 },
        period: "latest",
        rank: 1,
        runtime_count: 0,
      },
      { ...attribution.data.items[0], rank: 2 },
    ];
    arrangeLoaded(baseAggregate, attribution);
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    const named = await screen.findAllByText("Breakout Alpha");
    const unassigned = screen.getAllByText("Unassigned");
    expect(named[0].compareDocumentPosition(unassigned[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("performance-row-attribution-row-unassigned-description").textContent).toContain("無法連結至具名交易操盤室策略");
  });

  it("distinguishes measured zero from fields the attribution BFF did not report", async () => {
    const attribution = attributionResponse();
    attribution.data.items[0].metrics = {
      ...attribution.data.items[0].metrics,
      total_pnl: 0,
      total_trades: undefined as unknown as number,
    };
    arrangeLoaded(baseAggregate, attribution);
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    await screen.findAllByText("Breakout Alpha");
    expect(screen.getAllByTitle("已量測：零").some((node) => node.textContent === "$0")).toBe(true);
    expect(screen.getAllByTitle("BFF 未回報量測值").some((node) => node.textContent === "未回報")).toBe(true);
  });

  it("shows the strict aggregate BFF error state without fallback rows", async () => {
    tradingRoomMocks.getTradingRoom.mockRejectedValue(new Error("AUTH_REQUIRED"));
    performanceMocks.getAgoraPerformanceAttribution.mockResolvedValue(attributionResponse());
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    expect(await screen.findByText("無法取得即時績效資料。")).toBeDefined();
    expect(screen.getByText("AUTH_REQUIRED")).toBeDefined();
    expect(screen.queryByText("Breakout Alpha")).toBeNull();
  });

  it("shows a strict detail error without inventing strategy details", async () => {
    arrangeLoaded();
    performanceMocks.getStrategyPerformance.mockRejectedValue(new Error("BACKEND_UNAVAILABLE"));
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    expect(await screen.findAllByText(/BACKEND_UNAVAILABLE/)).toHaveLength(2);
    expect(screen.getAllByText("Breakout Alpha").length).toBeGreaterThan(0);
    expect(screen.queryByText("Policy compliance")).toBeNull();
    expect(screen.queryByText("Persisted threshold review")).toBeNull();
  });

  it.each([
    ["不可用", (detail: PerformanceProjectionEnvelope) => {
      detail.data.availability = "unavailable";
      detail.data.freshness.status = "unavailable";
      detail.data.compliance.metrics = [];
      detail.data.interventions.items = [];
      detail.data.execution_history.items = [];
      detail.data.warnings.items = [];
      detail.data.adjustment_suggestions.items = [];
    }],
    [zhPerformance("states.partial"), (detail: PerformanceProjectionEnvelope) => {
      detail.data.availability = "partial";
      detail.data.compliance.availability.status = "unavailable";
      detail.data.compliance.availability.reason = "source unavailable";
    }],
    ["已過期", (detail: PerformanceProjectionEnvelope) => {
      detail.data.warnings.availability.reason = "stale watermark from BFF";
    }],
    ["無資料", (detail: PerformanceProjectionEnvelope) => {
      detail.data.compliance.metrics = [];
      detail.data.interventions.items = [];
      detail.data.execution_history.items = [];
      detail.data.warnings.items = [];
      detail.data.adjustment_suggestions.items = [];
    }],
  ])("renders the BFF-derived %s projection state", async (label, mutate) => {
    const detail = performanceEnvelope();
    mutate(detail);
    arrangeLoaded(baseAggregate, attributionResponse(), detail);
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    await waitFor(() => expect(screen.getByTestId("performance-projection-state").textContent).toContain(label));
  });

  it("changes periods and requests both attribution and authoritative detail for the new period", async () => {
    arrangeLoaded();
    const { container } = render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);
    await screen.findByText("Policy compliance");

    const select = container.querySelector("select");
    expect(select).toBeDefined();
    fireEvent.change(select!, { target: { value: "7d" } });
    await waitFor(() => {
      expect(performanceMocks.getAgoraPerformanceAttribution).toHaveBeenCalledWith({ pageSize: 50, period: "7d" });
      expect(performanceMocks.getStrategyPerformance).toHaveBeenCalledWith("strat-alpha", { period: "7d" });
    });
  });

  it("renders only BFF-authored intervention and canonical execution history", async () => {
    arrangeLoaded();
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);
    await screen.findByText("Policy compliance");

    fireEvent.click(screen.getByRole("button", { name: "干預追蹤" }));
    expect(screen.getByText("manual_override")).toBeDefined();
    expect(screen.getByText(/權威干預總數：1/)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "執行歷史" }));
    expect(screen.getByText("journey-1")).toBeDefined();
    expect(screen.getByText(/決策 1 · 訂單 1 · 成交 1 · 對帳 1/)).toBeDefined();
    expect(screen.getByText("canonical_trade_journey_projector")).toBeDefined();
    expect(screen.queryByText("order-1")).toBeNull();
  });

  it("shows the rule-versus-human comparison side by side for a linked intervention (V6 §15.5)", async () => {
    const detail = performanceEnvelope();
    detail.data.interventions.items = [{
      intervention_id: "intervention-1",
      kind: "manual_override",
      status: "recorded",
      occurred_at: "2026-07-22T09:00:00Z",
      source_id: "intervention-ledger",
      evidence_refs: ["evt-linked"],
    }];
    arrangeLoaded(baseAggregate, attributionResponse(), detail);
    tradingRoomMocks.listDecisionEvents.mockResolvedValue({
      items: [{
        decision_event_id: "evt-linked", strategy_id: "strat-alpha", event_kind: "reduce", state: "decided",
        subject: { symbol: "2330.TW" }, suggested_action: "reduce", triggered_at: "2026-07-22T08:00:00Z",
      }],
      etag: null,
    });
    tradingRoomMocks.getTradingRoomShadowComparison.mockResolvedValue({
      state: "ok",
      data: {
        decision_id: "hd-1", decision_event_id: "evt-linked", comparison_state: "settled",
        execution_authority: "none", no_order_route_proof: "agora_decision_support_only",
        arms: [
          { arm: "human_actual", decision_detail: { available: true, decision: "defer", rationale: "財報前先觀望" }, settlement_source: "pantheon_paper_proxy", settlement_source_kind: "paper_proxy", outcome: { pnl: 0.012 }, settled_at: "2026-07-23T00:00:00Z", unavailable_reason: null },
          { arm: "base_strategy", decision_detail: { available: true, suggested_action: "reduce" }, settlement_source: "market_data_replay", settlement_source_kind: "market_data_replay", outcome: { pnl: -0.008 }, settled_at: "2026-07-23T00:00:00Z", unavailable_reason: null },
        ],
      },
    });
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);
    await screen.findByText("Policy compliance");

    fireEvent.click(screen.getByRole("button", { name: "干預追蹤" }));
    await screen.findByTestId("rule-vs-human-intervention-1");
    expect(screen.getByText("照規則 vs 人工干預")).toBeDefined();
    await waitFor(() => expect(screen.getByTestId("rule-vs-human-intervention-1-reason").textContent).toContain("財報前先觀望"));
    expect(screen.getByTestId("rule-vs-human-intervention-1-rule").textContent).toContain("reduce");
    expect(screen.getByTestId("rule-vs-human-intervention-1-human").textContent).toContain("延後觀察");
    expect(screen.getByTestId("rule-vs-human-intervention-1-result").textContent).toContain("pnl: +1.20%");
    expect(screen.getByTestId("rule-vs-human-intervention-1-shadow").textContent).toContain("pnl: -0.80%");
    expect(tradingRoomMocks.getTradingRoomShadowComparison).toHaveBeenCalledWith("evt-linked");
    // The shadow comparison section reads decisions through the Agora owner route client.
    expect(screen.getByTestId("performance-shadow-section")).toBeDefined();
  });

  it("reads missing rule-versus-human values in zh-TW and never guesses a decision link", async () => {
    arrangeLoaded();
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);
    await screen.findByText("Policy compliance");

    fireEvent.click(screen.getByRole("button", { name: "干預追蹤" }));
    const rule = await screen.findByTestId("rule-vs-human-intervention-1-rule");
    expect(rule.textContent).toContain("未回報");
    expect(screen.getByTestId("rule-vs-human-intervention-1-reason").textContent).toContain("未回報");
    expect(screen.getByTestId("rule-vs-human-intervention-1-result").textContent).toContain("未回報");
    expect(screen.getByTestId("rule-vs-human-intervention-1-shadow").textContent).toContain("未回報");
    expect(screen.getByTestId("rule-vs-human-intervention-1-unlinked").textContent).toContain("未連結裁示事件");
    expect(tradingRoomMocks.getTradingRoomShadowComparison).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/not reported/i);
    expect(screen.getByTestId("performance-shadow-empty").textContent).toContain("沒有可比較的裁示事件");
  });

  it("keeps one explicit narrow pane active with keyboard-addressable controls", async () => {
    arrangeLoaded();
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);
    await screen.findByText("Policy compliance");

    const decisionPane = screen.getByTestId("performance-decision-pane");
    const outcomePane = screen.getByTestId("performance-outcome-pane");
    const strategyPane = screen.getByTestId("performance-strategy-pane");
    expect(decisionPane.getAttribute("data-mobile-pane-hidden")).toBe("false");
    expect(screen.getByTestId("performance-mobile-priority").textContent).toContain("Breakout Alpha");
    expect(screen.getByRole("combobox", { name: "期間" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "所選結果" }));
    expect(decisionPane.getAttribute("data-mobile-pane-hidden")).toBe("true");
    expect(outcomePane.getAttribute("data-mobile-pane-hidden")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "策略" }));
    expect(outcomePane.getAttribute("data-mobile-pane-hidden")).toBe("true");
    expect(strategyPane.getAttribute("data-mobile-pane-hidden")).toBe("false");
  });

  it("shows success only from receipt readback and replaces suggestion state", async () => {
    arrangeLoaded();
    performanceMocks.actOnPerformanceSuggestion.mockResolvedValue(actionEnvelope());
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);
    await screen.findByText("Persisted threshold review");

    fireEvent.click(screen.getByRole("button", { name: "套用" }));
    await waitFor(() => expect(performanceMocks.actOnPerformanceSuggestion).toHaveBeenCalledWith(expect.objectContaining({
      strategyId: "strat-alpha",
      suggestionId: "suggestion-1",
      action: "apply",
      expectedVersion: 1,
      idempotencyKey: "agperf-00000000-0000-4000-8000-000000000001",
    })));
    expect(await screen.findByTestId("performance-receipt-receipt-1")).toHaveTextContent("Receipt receipt-1 · audit audit-1");
    expect(screen.getByText("已套用")).toBeDefined();
    expect(screen.queryByRole("button", { name: "套用" })).toBeNull();
  });

  it("keeps authoritative suggestion state unchanged and communicates typed action failure", async () => {
    arrangeLoaded();
    performanceMocks.actOnPerformanceSuggestion.mockRejectedValue(new Error("STATE_CONFLICT: stale version"));
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);
    await screen.findByText("Persisted threshold review");

    fireEvent.click(screen.getByRole("button", { name: "駁回" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("STATE_CONFLICT: stale version");
    expect(screen.getByText("提議中")).toBeDefined();
    expect(screen.queryByTestId(/performance-receipt-/)).toBeNull();
  });

  it("disables suggestion writes for a viewer even when a generic write gate is open", async () => {
    accessMocks.useAgoraWriteAccess.mockReturnValue({
      actorId: "viewer-1",
      agoraCapabilities: ["agora.performance.truth.v1"],
      capabilities: [],
      roles: ["viewer"],
      loading: false,
      interactionAllowed: false,
      interactionDisabledReason: "role",
      writeAllowed: true,
      writeDisabledReason: null,
    });
    arrangeLoaded();
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);
    await screen.findByText("Persisted threshold review");

    expect(screen.getByText(/需要 operator、reviewer、approver 或 admin/)).toBeDefined();
    expect(screen.getByRole("button", { name: "套用" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "駁回" })).toBeDisabled();
  });

  it("renders a terminal status returned by a fresh projection after reload", async () => {
    const detail = performanceEnvelope();
    detail.data.adjustment_suggestions.items = [suggestion({ status: "applied", version: 2 })];
    arrangeLoaded(baseAggregate, attributionResponse(), detail);
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    expect(await screen.findByText("已套用")).toBeDefined();
    expect(screen.queryByRole("button", { name: "套用" })).toBeNull();
    expect(performanceMocks.actOnPerformanceSuggestion).not.toHaveBeenCalled();
  });

  it("shows the zh-TW empty state when the trader has no workshop strategy and hides internal source names", async () => {
    const emptyAggregate: TradingRoomAggregate = {
      ...baseAggregate,
      strategies: [],
    };
    const emptyAttribution = attributionResponse({
      data: {
        ...attributionResponse().data,
        items: [],
      },
      meta: {
        composition_sources: ["strategy_directory", "telemetry", "trade_journeys"],
        policy: "read_only_performance_attribution",
        snapshot_at: "2026-11-26T15:00:00Z",
        surfaces: {
          strategy_directory: { status: "empty_fresh", reason: "no_workshop_strategies" },
          telemetry: { status: "empty_fresh", reason: "no_workshop_strategies" },
          trade_journeys: { status: "empty_fresh", reason: "no_workshop_strategies" },
        },
      },
    });
    arrangeLoaded(emptyAggregate, emptyAttribution, performanceEnvelope());
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    expect(await screen.findByText("你還沒有工坊策略")).toBeDefined();
    expect(screen.getByText("策略執行與績效會顯示你在策略工坊完成並加入的策略。")).toBeDefined();
    const workshopLink = screen.getByTestId("strategy-performance-open-workshop");
    expect(workshopLink).toHaveTextContent("前往策略工坊");
    expect(workshopLink.getAttribute("href")).toBe("/agora/strategy-workshop");
    expect(screen.getByTestId("strategy-performance-page")).toBeDefined();
    const bodyText = screen.getByTestId("strategy-performance-page").textContent ?? "";
    expect(bodyText).not.toContain("strategy_directory");
    expect(bodyText).not.toContain("telemetry");
    expect(bodyText).not.toContain("trade_journeys");
    expect(bodyText).not.toContain("read_only_performance_attribution");
  });

  it("never renders internal snake_case source or policy identifiers even when strategies are present", async () => {
    const populatedAttribution = attributionResponse({
      meta: {
        composition_sources: ["strategy_directory", "telemetry", "trade_journeys"],
        policy: "read_only_performance_attribution",
        snapshot_at: "2026-11-26T15:00:00Z",
        surfaces: {
          strategy_directory: { status: "available" },
          telemetry: { status: "available" },
          trade_journeys: { status: "available" },
        },
      },
    });
    arrangeLoaded(baseAggregate, populatedAttribution, performanceEnvelope());
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    await screen.findByText("Policy compliance");
    const bodyText = screen.getByTestId("strategy-performance-page").textContent ?? "";
    expect(bodyText).not.toContain("strategy_directory");
    expect(bodyText).not.toContain("telemetry");
    expect(bodyText).not.toContain("trade_journeys");
    expect(bodyText).not.toContain("read_only_performance_attribution");
  });

  it("shows a timeout message with a retry button after 10 s when the performance request stays pending", async () => {
    vi.useFakeTimers();
    try {
      tradingRoomMocks.getTradingRoom.mockReturnValue(new Promise(() => {}));
      performanceMocks.getAgoraPerformanceAttribution.mockReturnValue(new Promise(() => {}));

      render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);
      expect(screen.getByTestId("strategy-performance-page")).toBeDefined();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      vi.useRealTimers();

      expect(await screen.findByText("載入績效資料逾時（超過 10 秒），請重試。")).toBeDefined();
      expect(screen.getByTestId("strategy-performance-retry")).toHaveTextContent("重試");
      expect(screen.getByTestId("strategy-performance-page")).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders 「僕人模仿您」 with 1,000-resample bootstrap intervals and luck label 「可能是運氣」, report history with on-demand request, and read-only paper book (AC4, AC5, AC6)", async () => {
    arrangeLoaded(baseAggregate, attributionResponse(), performanceEnvelope());
    tradingRoomMocks.getTraderImitationComparison.mockResolvedValue({
      agora_user_id: "admintest",
      strategy_id: "strat-alpha",
      title_zh_tw: "僕人模仿您",
      as_of: "2026-11-27T08:00:00Z",
      settlement_source: "pantheon_paper_proxy",
      execution_authority: "none",
      sample_size: 10,
      agreement_rate: {
        point_estimate: 0.7,
        ci_lower: 0.4,
        ci_upper: 0.9,
        confidence_level: 0.95,
        resamples: 1000,
        sample_size: 10,
        contains_zero: false,
        luck_label_zh_tw: null,
        status: "ready",
      },
      outcome_gap_vs_trader: {
        point_estimate: 0.012,
        ci_lower: -0.008,
        ci_upper: 0.031,
        confidence_level: 0.95,
        resamples: 1000,
        sample_size: 10,
        contains_zero: true,
        luck_label_zh_tw: "可能是運氣",
        status: "ready",
      },
      differences: [
        {
          decision_id: "dec-im-001",
          symbol: "2330.TW",
          trader_choice: "approve",
          servant_choice: "modify",
          rule_choice: "approve",
          outcome_gap: 0.015,
          settled_at: "2026-11-27T06:00:00Z",
        },
      ],
    });

    servantReportMocks.listServantTraderReports.mockResolvedValue({
      items: [
        {
          report_id: "rep-weekly-001",
          report_kind: "scheduled_weekly",
          agora_user_id: "admintest",
          persona_id: "persona-1",
          strategy_id: "strat-alpha",
          title: "每週交易員執行與偏離報告",
          generated_at: "2026-11-27T07:00:00Z",
          period_start: "2026-11-20T00:00:00Z",
          period_end: "2026-11-27T07:00:00Z",
          narrative: "本週共執行 17 筆模擬交易，僕人模仿一致率 70%，結果差距區間跨零屬可能是運氣。",
          citations: [
            {
              fact_id: "fact-01",
              owner: "performance_attribution",
              source: "agora_performance",
              as_of: "2026-11-27T07:00:00Z",
              statement: "累積模擬損益 +$1,250（共 17 筆成交）",
            },
          ],
          suggested_next_steps: [
            {
              suggestion_id: "sug-01",
              label: "維持五日均量過濾規則並觀察下一週樣本",
            },
          ],
          execution_authority: "none",
        },
      ],
      total: 1,
      quota: {
        daily_limit: 5,
        used_today: 1,
        remaining_today: 4,
      },
    });

    servantReportMocks.createServantTraderReport.mockResolvedValue({
      report_id: "rep-ondemand-002",
      report_kind: "on_demand",
      agora_user_id: "admintest",
      persona_id: "persona-1",
      strategy_id: "strat-alpha",
      title: "即時申請交易員重點報告",
      generated_at: "2026-11-27T08:15:00Z",
      period_start: "2026-11-20T00:00:00Z",
      period_end: "2026-11-27T08:15:00Z",
      narrative: "即時整理完成：最新模擬部位 2330.TW 持有 1,000 股，未實現損益 +$15,000。",
      citations: [
        {
          fact_id: "fact-02",
          owner: "paper_execution_book",
          source: "pantheon_paper_proxy",
          as_of: "2026-11-27T08:15:00Z",
          statement: "2330.TW 模擬部位 1,000 股（均價 940）",
        },
      ],
      suggested_next_steps: [
        {
          suggestion_id: "sug-02",
          label: "檢視停利條件是否需於策略工坊微調",
        },
      ],
      execution_authority: "none",
    });

    tradingRoomMocks.getTradingRoomPaperBook.mockResolvedValue({
      agora_user_id: "admintest",
      as_of: "2026-11-27T08:00:00Z",
      settlement_source: "pantheon_paper_proxy",
      execution_authority: "none",
      no_order_route_proof: "agora_paper_book_readback_only",
      summary: {
        open_position_count: 1,
        fill_count: 1,
        realized_pnl: 0,
        unrealized_pnl: 15000,
      },
      positions: [
        {
          position_id: "pos-2330",
          symbol: "2330.TW",
          side: "long",
          quantity: 1000,
          avg_entry_price: 940,
          mark_price: 955,
          unrealized_pnl: 15000,
          settlement_source: "pantheon_paper_proxy",
        },
      ],
      fills: [
        {
          fill_id: "fill-2330-01",
          symbol: "2330.TW",
          side: "buy",
          quantity: 1000,
          price: 940,
          filled_at: "2026-11-27T01:30:00Z",
          settlement_source: "pantheon_paper_proxy",
        },
      ],
    });

    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    const imitationSection = await screen.findByTestId("performance-servant-imitation-section");
    expect(imitationSection.textContent).toContain("僕人模仿您");
    const luckLabel = await screen.findByTestId("imitation-outcome-gap-luck-label");
    expect(luckLabel.textContent).toBe("可能是運氣");
    const gapInterval = screen.getByTestId("imitation-outcome-gap-interval");
    expect(gapInterval.textContent).toContain("[-0.80%, 3.10%]");
    expect(gapInterval.textContent).toContain("1000 次重抽樣");
    expect(screen.getByTestId("imitation-diff-row-dec-im-001").textContent).toContain("2330.TW");

    const reportsSection = await screen.findByTestId("performance-trader-reports-section");
    expect(reportsSection.textContent).toContain("交易員定期與即時報告歷史");
    expect(screen.getByTestId("trader-report-narrative").textContent).toContain(
      "本週共執行 17 筆模擬交易",
    );
    expect(screen.getByTestId("trader-report-fact-fact-01").textContent).toContain(
      "performance_attribution · agora_performance",
    );

    fireEvent.click(screen.getByTestId("request-trader-report-btn"));

    await waitFor(() => {
      expect(servantReportMocks.createServantTraderReport).toHaveBeenCalledWith({
        report_kind: "on_demand",
        strategy_id: "strat-alpha",
      });
      expect(screen.getByTestId("trader-report-narrative").textContent).toContain(
        "即時整理完成：最新模擬部位 2330.TW 持有 1,000 股",
      );
    });

    const paperBookSection = await screen.findByTestId("performance-paper-book-section");
    expect(paperBookSection.textContent).toContain("模擬帳本成交與部位（唯讀 · 無下單動作）");
    expect(paperBookSection.textContent).toContain("2330.TW");
    expect(paperBookSection).toHaveTextContent("Pantheon 紙上交易模擬成交（非實際成交）");
    expect(paperBookSection).toHaveTextContent("無任何下單按鈕");
    expect(paperBookSection).toHaveTextContent("多單 · 數量 1,000 股");
    expect(paperBookSection).toHaveTextContent("買入 · 數量 1,000 股");
    expect(paperBookSection).toHaveTextContent("未實現損益 15,000 （幣別未提供）");
    expect(paperBookSection.textContent).not.toMatch(/pantheon_paper_proxy|agora_paper_book_readback_only|fill-2330-01|pos-2330|[{}]/);

  });

  it("renders source health badges with explicit status colors and never turns non-success statuses green", async () => {
    const attribution = attributionResponse({
      meta: {
        composition_sources: ["src_declared"],
        policy: "read_only_performance_attribution",
        snapshot_at: "2026-07-22T10:04:00Z",
        surfaces: {
          src_ok: { status: "ok" },
          src_healthy: { status: "Healthy" },
          src_available: { status: "  AVAILABLE  " },
          src_unhealthy: { status: "unhealthy" },
          src_unavailable: { status: "unavailable" },
          src_error: { status: "error" },
          src_missing: { status: "missing" },
          src_degraded: { status: "degraded" },
          src_partial: { status: "partial" },
          src_stale: { status: "stale" },
          src_empty: { status: "" },
          src_whitespace: { status: "   " },
          src_unset: {},
          src_unknown: { status: "custom_unknown" },
        },
      },
    });
    arrangeLoaded(baseAggregate, attribution, performanceEnvelope());
    render(<MemoryRouter><StrategyPerformancePage /></MemoryRouter>);

    await screen.findByText("Policy compliance");
    const footer = screen.getByTestId("performance-source-health");
    const badgeClassFor = (label: string): string => {
      const matches = Array.from(footer.querySelectorAll("span")).filter(
        (el) => el.textContent === label,
      );
      expect(matches).toHaveLength(1);
      const badge = matches[0].parentElement;
      expect(badge).not.toBeNull();
      return badge!.className;
    };

    const successClass = "border-emerald-400/30 bg-emerald-400/10 text-emerald-200";
    const errorClass = "border-rose-400/35 bg-rose-400/10 text-rose-200";
    const warningClass = "border-amber-400/35 bg-amber-400/10 text-amber-200";
    const neutralClass = "border-[#2a2e38] bg-[#1e2330] text-[#c5cad2]";

    for (const label of ["src ok", "src healthy", "src available", "src declared"]) {
      expect(badgeClassFor(label)).toContain(successClass);
    }

    for (const label of ["src unhealthy", "src unavailable", "src error", "src missing"]) {
      const cls = badgeClassFor(label);
      expect(cls).toContain(errorClass);
      expect(cls).not.toContain("emerald");
    }

    for (const label of ["src degraded", "src partial", "src stale"]) {
      const cls = badgeClassFor(label);
      expect(cls).toContain(warningClass);
      expect(cls).not.toContain("emerald");
    }

    for (const label of ["src empty", "src whitespace", "src unset", "src unknown"]) {
      const cls = badgeClassFor(label);
      expect(cls).toContain(neutralClass);
      expect(cls).not.toContain("emerald");
    }
  });
});

describe("healthClass", () => {
  const successClass = "border-emerald-400/30 bg-emerald-400/10 text-emerald-200";
  const errorClass = "border-rose-400/35 bg-rose-400/10 text-rose-200";
  const warningClass = "border-amber-400/35 bg-amber-400/10 text-amber-200";
  const neutralClass = "border-[#2a2e38] bg-[#1e2330] text-[#c5cad2]";

  it.each(["ok", "healthy", "available", "declared", " OK ", "Healthy", "  Available  ", "DECLARED"])(
    "maps success status %j to emerald classes",
    (status) => {
      expect(healthClass(status)).toBe(successClass);
    },
  );

  it.each(["unhealthy", "unavailable", "error", "missing", " UNHEALTHY ", "Unavailable", "ERROR", " Missing "])(
    "maps error status %j to rose classes and never emerald",
    (status) => {
      const cls = healthClass(status);
      expect(cls).toBe(errorClass);
      expect(cls).not.toContain("emerald");
    },
  );

  it.each(["degraded", "partial", "stale", " Degraded ", "PARTIAL", "STALE"])(
    "maps warning status %j to amber classes and never emerald",
    (status) => {
      const cls = healthClass(status);
      expect(cls).toBe(warningClass);
      expect(cls).not.toContain("emerald");
    },
  );

  it.each(["", "   ", null, undefined])(
    "maps empty or nullish status %j to neutral classes and never emerald",
    (status) => {
      const cls = healthClass(status);
      expect(cls).toBe(neutralClass);
      expect(cls).not.toContain("emerald");
    },
  );

  it.each([
    "unknown",
    "empty_fresh",
    "unverified",
    "not_healthy",
    "source_unavailable",
    "partially_healthy",
    "super_available",
    "toString",
    "constructor",
  ])("maps unknown or substring-trap status %j to neutral classes and never emerald", (status) => {
    const cls = healthClass(status);
    expect(cls).toBe(neutralClass);
    expect(cls).not.toContain("emerald");
  });
});
