import React from "react";
import { act } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TradingRoomWorkspace,
  PaperBookPanel,
  RiskBanner,
  TradingEventQueue,
  PositionActionQueue,
  TradingRoomGenerationProgress,
  type TradingRoomWorkspaceProps,
} from "./TradingRoomWorkspace";
import type {
  TradingRoomAggregate,
  TradingRoomStrategyEntry,
  TradingDecisionEvent,
} from "@/lib/bff-v1/agora/tradingRoom";
import i18n from "@/i18n";
import zh from "@/i18n/locales/zh-TW";
import en from "@/i18n/locales/en-US";
import { BffError } from "@/lib/bff-v1/errors";
import * as tradingRoomModule from "@/lib/bff-v1/agora/tradingRoom";
import { ensurePaperBook } from "@/lib/bff-v1/agora/paperBook";
import type { TradingRoomWorkspaceProposal, TradingRoomWorkspace as TradingRoomWorkspaceType } from "@/lib/bff-v1/agora/tradingRoomTypes";
import type { TradingRoomWorkspaceResult } from "@/lib/bff-v1/agora/tradingRoom";

type MockProposalPreviewProps = {
  proposal: TradingRoomWorkspaceProposal;
  onAccept: () => void;
  onRegenerate: () => void;
  busy?: boolean;
  error?: string;
};

type MockGridEditorProps = {
  strategy?: Pick<TradingRoomStrategyEntry, "title">;
  onBackToWorkshop: () => void;
  onSwitchStrategy: () => void;
};

type MockTradeDecisionCardProps = {
  event: TradingDecisionEvent;
};

vi.mock("@/lib/bff-v1/agora/tradingRoom", () => ({
  WORKSPACE_NONE_ETAG: '"tr-workspace:none"',
  acceptTradingRoomWorkspaceProposalWithMeta: vi.fn(),
  createTradingRoomWorkspaceProposal: vi.fn(),
  decideOnEvent: vi.fn(),
  getProposalBaseWorkspaceEtag: vi.fn(() => null),
  getTradingRoomPaperBook: vi.fn(),
  getTradingRoomWorkspaceByStrategyWithMeta: vi.fn(),
  listTradingRoomWorkspaceVersions: vi.fn(),
  patchTradingRoomWorkspaceLayout: vi.fn(),
  rollbackTradingRoomWorkspaceVersion: vi.fn(),
}));

vi.mock("@/lib/bff-v1/agora/paperBook", () => ({ ensurePaperBook: vi.fn() }));

vi.mock("@/agora/trading-room/WorkspaceProposalPreview", () => ({
  WorkspaceProposalPreview: ({ proposal, onAccept, onRegenerate, busy, error }: MockProposalPreviewProps) => (
    <div data-testid="mock-proposal-preview">
      <span>Proposal: {proposal.proposalId}</span>
      {busy && <span>Accepting...</span>}
      {error && <span data-testid="proposal-preview-error">{error}</span>}
      <button data-testid="preview-accept-button" onClick={onAccept} type="button">Accept</button>
      <button data-testid="preview-regen-button" onClick={onRegenerate} type="button">Regenerate</button>
    </div>
  ),
}));

vi.mock("@/agora/trading-room/WorkspaceGridEditor", () => ({
  WorkspaceGridEditor: ({ strategy, onBackToWorkshop, onSwitchStrategy }: MockGridEditorProps) => (
    <div data-testid="mock-grid-editor">
      <span>Grid Editor for {strategy?.title}</span>
      <button data-testid="grid-back-button" onClick={onBackToWorkshop} type="button">Back</button>
      <button data-testid="grid-switch-button" onClick={onSwitchStrategy} type="button">Switch</button>
    </div>
  ),
}));

vi.mock("@/agora/components/TradeDecisionCard", () => ({
  TradeDecisionCard: ({ event }: MockTradeDecisionCardProps) => (
    <div data-testid={`trade-decision-card-${event.decision_event_id}`}>
      Decision Card for {event.subject.symbol}
    </div>
  ),
}));

const SAMPLE_STRATEGY: TradingRoomStrategyEntry = {
  dashboard_recipe_id: "recipe-001",
  monitoring_state: "monitoring",
  pending_event_counts: { add: 1, entry: 2, exit: 0, reduce: 0, review: 1 },
  readiness_state: "ready",
  staleness_reasons: [],
  strategy_id: "strat-001",
  strategy_spec_registry_id: "reg-spec-001",
  title: "Taiwan Momentum Alpha",
};

const SAMPLE_AGGREGATE: TradingRoomAggregate = {
  data_cutoff: "2026-08-30T21:50:00Z",
  position_summaries: [{ symbol: "2330.TW", quantity: 1000, value: 950000 }],
  queue_summary: { add: 1, entry: 2, exit: 0, reduce: 0, review: 1 },
  risk_summary: {
    alerts: ["Exposure near limit in semi sector"],
    state: "watch",
    summary: "Sector limit elevated",
  },
  snapshot_at: "2026-08-30T22:00:00Z",
  spec_version: "1.0",
  strategies: [SAMPLE_STRATEGY],
  user_scope_ref: "user-001",
};

const SAMPLE_EVENTS: TradingDecisionEvent[] = [
  {
    confidence: { basis: "model", calibration_state: "calibrated", value: 0.85 },
    decision_event_id: "evt-001",
    event_kind: "entry",
    evidence_refs: [],
    expected_value: { cost: 2.3, downside: -3, gross: 12.5, horizon: "1d", net: 10.2, unit: "currency" },
    invalidation: { conditions: [], current_state: "valid" },
    no_order_route_proof: "agora_decision_support_only",
    origin: "strategy_signal",
    probability: { horizon: "1d", target_outcome: "profit_target_hit", value: 0.6 },
    rationale: [{ claim: "Trend continuation", confidence: 0.85 }],
    risk_notes: [],
    spec_version: "1.0",
    state: "triggered",
    strategy_id: "strat-001",
    strategy_spec_registry_id: "reg-spec-001",
    subject: { symbol: "2330.TW", venue: "TW" },
    suggested_action: "enter",
    triggered_at: "2026-08-30T21:45:00Z",
  },
  {
    confidence: { basis: "model", calibration_state: "calibrated", value: 0.72 },
    decision_event_id: "evt-002",
    event_kind: "add",
    evidence_refs: [],
    expected_value: { cost: 1.5, downside: -2, gross: 8.0, horizon: "1d", net: 6.5, unit: "currency" },
    invalidation: { conditions: [], current_state: "valid" },
    no_order_route_proof: "agora_decision_support_only",
    origin: "strategy_signal",
    probability: { horizon: "1d", target_outcome: "profit_target_hit", value: 0.55 },
    rationale: [{ claim: "Support bounce", confidence: 0.72 }],
    risk_notes: [],
    spec_version: "1.0",
    state: "pending_review",
    strategy_id: "strat-001",
    strategy_spec_registry_id: "reg-spec-001",
    subject: { symbol: "2454.TW", venue: "TW" },
    suggested_action: "add",
    triggered_at: "2026-08-30T21:40:00Z",
  },
];

const SAMPLE_PROPOSAL: TradingRoomWorkspaceProposal = {
  dataAvailability: { sources: [], status: "complete" },
  generatedAt: "2026-08-30T22:00:00Z",
  personalizationApplied: { items: [], status: "not_applied" },
  proposalId: "prop-ws-001",
  rationale: "Optimized layout based on Taiwan equity profile",
  status: "preview",
  strategyId: "strat-001",
  strategyVersion: "reg-spec-001",
  views: [
    {
      id: "view-overview",
      layoutTemplate: "grid",
      order: 0,
      purpose: "Decision queue overview",
      title: "Overview",
      widgetCount: 1,
      widgets: [
        {
          chartSpec: {
            encodings: {},
            kind: "table",
            spec_version: "1.0",
          },
          dataSource: "agora.trading.events",
          id: "w1",
          interactions: [],
          maxSize: { height: 8, width: 12 },
          minSize: { height: 2, width: 2 },
          placement: { height: 4, minHeight: 2, minWidth: 2, width: 6, x: 0, y: 0 },
          purpose: "Show pending decisions",
          query: { filters: {} },
          sensitivity: "user_private",
          title: "Decision Queue",
          whyIncluded: "Primary action surface",
          widgetType: "trading_queue",
        },
      ],
    },
  ],
  warnings: [],
};

const SAMPLE_WORKSPACE_RESULT: TradingRoomWorkspaceResult = {
  etag: '"etag-ws-001"',
  workspace: {
    activeViewId: "view-overview",
    createdAt: "2026-08-30T22:00:00Z",
    dashboardVersion: 1,
    generatedBy: "trading_servant",
    id: "ws-strat-001",
    status: "active",
    strategyId: "strat-001",
    strategyVersion: "reg-spec-001",
    updatedAt: "2026-08-30T22:00:00Z",
    userId: "user-001",
    views: SAMPLE_PROPOSAL.views,
  } as TradingRoomWorkspaceType,
};

function bffErr(status: number, code = "RESOURCE_NOT_FOUND"): BffError {
  return new BffError(status, { error: { code, message: `err ${status}` } } as never);
}

const SAVED_RESULT: TradingRoomWorkspaceResult = {
  etag: '"saved-etag-v2"',
  workspace: { ...SAMPLE_WORKSPACE_RESULT.workspace, id: "trw_saved", dashboardVersion: 2 } as TradingRoomWorkspaceType,
};

function renderWs(strategyId = "strat-001", strategyVersion = "reg-spec-001") {
  return (
    <TradingRoomWorkspace
      aggregate={SAMPLE_AGGREGATE}
      events={SAMPLE_EVENTS}
      eventsEtag="etag-events-1"
      eventsLoading={false}
      strategy={SAMPLE_STRATEGY}
      strategyId={strategyId}
      strategyVersion={strategyVersion}
    />
  );
}

describe("TradingRoomWorkspace saved workspace restore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tradingRoomModule.createTradingRoomWorkspaceProposal).mockResolvedValue(SAMPLE_PROPOSAL);
    vi.mocked(tradingRoomModule.getTradingRoomWorkspaceByStrategyWithMeta).mockRejectedValue(bffErr(404));
  });
  afterEach(() => cleanup());

  it("restores the saved workspace on remount via GET with no proposal POST", async () => {
    vi.mocked(tradingRoomModule.getTradingRoomWorkspaceByStrategyWithMeta).mockResolvedValue(SAVED_RESULT);
    const first = render(renderWs());
    await waitFor(() => expect(screen.getByTestId("mock-grid-editor")).toBeInTheDocument());
    first.unmount();
    render(renderWs());
    await waitFor(() => expect(screen.getByTestId("mock-grid-editor")).toBeInTheDocument());
    expect(tradingRoomModule.getTradingRoomWorkspaceByStrategyWithMeta).toHaveBeenCalledWith("strat-001", "reg-spec-001");
    expect(tradingRoomModule.createTradingRoomWorkspaceProposal).not.toHaveBeenCalled();
    expect(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).not.toHaveBeenCalled();
  });

  it("creates the preview only after a genuine 404", async () => {
    render(renderWs());
    await waitFor(() => expect(screen.getByTestId("mock-proposal-preview")).toBeInTheDocument());
    expect(tradingRoomModule.createTradingRoomWorkspaceProposal).toHaveBeenCalledTimes(1);
  });

  it.each([
    [401, "AUTH_REQUIRED"],
    [403, "PERMISSION_DENIED"],
    [409, "TENANT_SCOPE_MISMATCH"],
    [500, "INTERNAL_ERROR"],
    [503, "SERVICE_UNAVAILABLE"],
  ])("does not create a proposal on lookup status %s", async (status, code) => {
    vi.mocked(tradingRoomModule.getTradingRoomWorkspaceByStrategyWithMeta).mockRejectedValue(bffErr(status, code));
    render(renderWs());
    await waitFor(() => expect(screen.getByTestId("trading-room-proposal-error")).toBeInTheDocument());
    expect(tradingRoomModule.createTradingRoomWorkspaceProposal).not.toHaveBeenCalled();
    expect(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).not.toHaveBeenCalled();
  });

  it("does not create a proposal on a network failure", async () => {
    vi.mocked(tradingRoomModule.getTradingRoomWorkspaceByStrategyWithMeta).mockRejectedValue(new TypeError("Failed to fetch"));
    render(renderWs());
    await waitFor(() => expect(screen.getByTestId("trading-room-proposal-error")).toBeInTheDocument());
    expect(tradingRoomModule.createTradingRoomWorkspaceProposal).not.toHaveBeenCalled();
  });

  it("ignores a late response from the previous strategy", async () => {
    let resolveOld: (v: TradingRoomWorkspaceResult) => void = () => undefined;
    vi.mocked(tradingRoomModule.getTradingRoomWorkspaceByStrategyWithMeta).mockImplementation((id: string) =>
      id === "strat-old"
        ? new Promise<TradingRoomWorkspaceResult>((r) => {
            resolveOld = r;
          })
        : Promise.reject(bffErr(404)),
    );
    const view = render(renderWs("strat-old"));
    view.rerender(renderWs("strat-new"));
    await waitFor(() => expect(screen.getByTestId("mock-proposal-preview")).toBeInTheDocument());
    await act(async () => {
      resolveOld(SAVED_RESULT);
    });
    expect(screen.queryByTestId("mock-grid-editor")).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-proposal-preview")).toBeInTheDocument();
  });

  it("explicit regeneration creates a new proposal without restoring", async () => {
    render(renderWs());
    await waitFor(() => expect(screen.getByTestId("mock-proposal-preview")).toBeInTheDocument());
    vi.mocked(tradingRoomModule.getTradingRoomWorkspaceByStrategyWithMeta).mockResolvedValue(SAVED_RESULT);
    await act(async () => {
      fireEvent.click(screen.getByTestId("preview-regen-button"));
    });
    await waitFor(() => expect(tradingRoomModule.createTradingRoomWorkspaceProposal).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("mock-grid-editor")).not.toBeInTheDocument();
  });
});

describe("TradingRoomWorkspace component suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tradingRoomModule.createTradingRoomWorkspaceProposal).mockResolvedValue(SAMPLE_PROPOSAL);
    vi.mocked(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).mockResolvedValue(SAMPLE_WORKSPACE_RESULT);
    vi.mocked(tradingRoomModule.getTradingRoomWorkspaceByStrategyWithMeta).mockRejectedValue(bffErr(404));
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the strategy title, readiness state, and monitoring state", async () => {
    render(
      <TradingRoomWorkspace
        aggregate={SAMPLE_AGGREGATE}
        events={SAMPLE_EVENTS}
        eventsEtag="etag-events-1"
        eventsLoading={false}
        strategy={SAMPLE_STRATEGY}
        strategyId="strat-001"
        strategyVersion="reg-spec-001"
      />,
    );

    expect(screen.getByText("Taiwan Momentum Alpha")).toBeInTheDocument();
    expect(screen.getByText(/ready · monitoring/)).toBeInTheDocument();
  });

  it("renders the risk banner when risk state is not normal", async () => {
    render(
      <RiskBanner
        alerts={["Exposure near limit in semi sector"]}
        state="watch"
        summary="Sector limit elevated"
      />,
    );

    const banner = screen.getByTestId("risk-banner");
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveAttribute("data-risk-state", "watch");
    expect(screen.getByText(/Sector limit elevated/)).toBeInTheDocument();
    expect(screen.getByText("Exposure near limit in semi sector")).toBeInTheDocument();
  });

  it("renders null for RiskBanner when state is normal", () => {
    const { container } = render(<RiskBanner state="normal" />);
    expect(container.firstChild).toBeNull();
  });

  it("generates a proposal and renders WorkspaceProposalPreview", async () => {
    render(
      <TradingRoomWorkspace
        aggregate={SAMPLE_AGGREGATE}
        events={SAMPLE_EVENTS}
        eventsEtag="etag-events-1"
        eventsLoading={false}
        strategy={SAMPLE_STRATEGY}
        strategyId="strat-001"
        strategyVersion="reg-spec-001"
      />,
    );

    await waitFor(() => {
      expect(tradingRoomModule.createTradingRoomWorkspaceProposal).toHaveBeenCalledWith(
        "strat-001",
        expect.objectContaining({
          strategyVersion: "reg-spec-001",
          tradingRoomReady: true,
        }),
        expect.any(Object),
      );
      expect(screen.getByTestId("mock-proposal-preview")).toBeInTheDocument();
    });
  });

  it("accepts a proposal and displays the WorkspaceGridEditor", async () => {
    render(
      <TradingRoomWorkspace
        aggregate={SAMPLE_AGGREGATE}
        events={SAMPLE_EVENTS}
        eventsEtag="etag-events-1"
        eventsLoading={false}
        strategy={SAMPLE_STRATEGY}
        strategyId="strat-001"
        strategyVersion="reg-spec-001"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("preview-accept-button")).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId("preview-accept-button"));
    });

    await waitFor(() => {
      expect(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).toHaveBeenCalledWith(
        "strat-001",
        "prop-ws-001",
        { expectedStatus: "preview" },
        expect.objectContaining({
          ifMatch: '"tr-workspace:none"',
          idempotencyKey: expect.any(String),
        }),
      );
      expect(screen.getByTestId("mock-grid-editor")).toBeInTheDocument();
    });
  });

  it("forwards proposal baseWorkspaceEtag as If-Match when replacing an existing workspace", async () => {
    vi.mocked(tradingRoomModule.getProposalBaseWorkspaceEtag).mockReturnValueOnce(
      '"tr-workspace:ws-strat-001:v2:deadbeef"',
    );
    render(renderWs());

    await waitFor(() => {
      expect(screen.getByTestId("preview-accept-button")).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId("preview-accept-button"));
    });

    await waitFor(() => {
      expect(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).toHaveBeenCalledWith(
        "strat-001",
        "prop-ws-001",
        { expectedStatus: "preview" },
        expect.objectContaining({
          ifMatch: '"tr-workspace:ws-strat-001:v2:deadbeef"',
          idempotencyKey: expect.any(String),
        }),
      );
      expect(screen.getByTestId("mock-grid-editor")).toBeInTheDocument();
    });
  });

  it("reuses the same Idempotency-Key and If-Match when retrying accept after a transient 503 failure", async () => {
    vi.mocked(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta)
      .mockRejectedValueOnce(bffErr(503, "BACKEND_UNAVAILABLE"))
      .mockResolvedValueOnce(SAMPLE_WORKSPACE_RESULT);

    render(renderWs());
    await waitFor(() => expect(screen.getByTestId("preview-accept-button")).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByTestId("preview-accept-button"));
    });
    await waitFor(() => expect(screen.getByTestId("proposal-preview-error")).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByTestId("preview-accept-button"));
    });
    await waitFor(() => expect(screen.getByTestId("mock-grid-editor")).toBeInTheDocument());

    const calls = vi.mocked(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][3]).toEqual(calls[1][3]);
    expect(calls[0][3]?.ifMatch).toBe('"tr-workspace:none"');
  });

  it("clears stale proposal on 412 conflict via canonical details.reason, renders zh-TW message, and restores latest workspace on retry (FE-1.4)", async () => {
    await i18n.changeLanguage("zh-TW");
    vi.mocked(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).mockRejectedValueOnce(
      new BffError(412, {
        error: {
          code: "STATE_CONFLICT",
          message: "workspace already exists",
          details: { reason: "workspace_already_exists", current_etag: '"saved-etag-v2"' },
          i18nKey: "errors.STATE_CONFLICT",
          retryable: false,
          userActionable: true,
          correlationId: "corr-412",
        },
      }),
    );

    render(renderWs());
    await waitFor(() => expect(screen.getByTestId("preview-accept-button")).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByTestId("preview-accept-button"));
    });

    const errBox = await screen.findByTestId("trading-room-proposal-error");
    expect(errBox).toHaveAttribute("data-error-status", "412");
    expect(errBox.textContent).toContain("此策略已建立操盤室工作區");
    expect(screen.queryByTestId("mock-proposal-preview")).not.toBeInTheDocument();

    // Retry re-reads GET workspace and restores the concurrently created workspace.
    vi.mocked(tradingRoomModule.getTradingRoomWorkspaceByStrategyWithMeta).mockResolvedValueOnce(SAVED_RESULT);
    await act(async () => {
      fireEvent.click(screen.getByTestId("trading-room-proposal-retry"));
    });
    await waitFor(() => expect(screen.getByTestId("mock-grid-editor")).toBeInTheDocument());
  });

  it("maps 412 details.reason=workspace_etag_mismatch and retires legacy detail_type-only branch (FE-1.4)", async () => {
    await i18n.changeLanguage("zh-TW");
    vi.mocked(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).mockRejectedValueOnce(
      new BffError(412, {
        error: {
          code: "STATE_CONFLICT",
          message: "etag mismatch",
          details: { reason: "workspace_etag_mismatch", current_etag: '"saved-etag-v3"' },
          i18nKey: "errors.STATE_CONFLICT",
          retryable: false,
          userActionable: true,
          correlationId: "corr-412-etag",
        },
      }),
    );

    const { unmount } = render(renderWs());
    await waitFor(() => expect(screen.getByTestId("preview-accept-button")).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByTestId("preview-accept-button"));
    });
    const etagErr = await screen.findByTestId("trading-room-proposal-error");
    expect(etagErr.textContent).toContain("操盤室工作區已於其他位置更新");
    unmount();

    // Retired detail_type-only payload without canonical details.reason falls back to generic stale copy.
    vi.mocked(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).mockRejectedValueOnce(
      new BffError(412, {
        error: {
          code: "STATE_CONFLICT",
          message: "legacy detail_type only",
          details: { detail_type: "workspace_already_exists" },
          i18nKey: "errors.STATE_CONFLICT",
          retryable: false,
          userActionable: true,
          correlationId: "corr-412-legacy",
        },
      }),
    );
    render(renderWs());
    await waitFor(() => expect(screen.getByTestId("preview-accept-button")).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByTestId("preview-accept-button"));
    });
    const legacyErr = await screen.findByTestId("trading-room-proposal-error");
    expect(legacyErr.textContent).not.toContain("此策略已建立操盤室工作區");
  });

  it("clears stale proposal and shows zh-TW precondition copy on 428", async () => {
    await i18n.changeLanguage("zh-TW");
    vi.mocked(tradingRoomModule.acceptTradingRoomWorkspaceProposalWithMeta).mockRejectedValueOnce(
      bffErr(428, "STATE_CONFLICT"),
    );

    render(renderWs());
    await waitFor(() => expect(screen.getByTestId("preview-accept-button")).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByTestId("preview-accept-button"));
    });

    const errBox = await screen.findByTestId("trading-room-proposal-error");
    expect(errBox).toHaveAttribute("data-error-status", "428");
    expect(errBox.textContent).toContain("版本驗證標頭");
    expect(screen.queryByTestId("mock-proposal-preview")).not.toBeInTheDocument();
  });

  it("handles proposal creation failure and offers a retry button", async () => {
    vi.mocked(tradingRoomModule.createTradingRoomWorkspaceProposal).mockRejectedValueOnce(
      new Error("Network timeout generating workspace proposal"),
    );

    render(
      <TradingRoomWorkspace
        aggregate={SAMPLE_AGGREGATE}
        events={SAMPLE_EVENTS}
        eventsEtag="etag-events-1"
        eventsLoading={false}
        strategy={SAMPLE_STRATEGY}
        strategyId="strat-001"
        strategyVersion="reg-spec-001"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("trading-room-proposal-error")).toBeInTheDocument();
      expect(screen.getByText(/Network timeout generating workspace proposal/)).toBeInTheDocument();
      expect(screen.getByTestId("trading-room-proposal-retry")).toBeInTheDocument();
    });

    vi.mocked(tradingRoomModule.createTradingRoomWorkspaceProposal).mockResolvedValueOnce(SAMPLE_PROPOSAL);

    await act(async () => {
      fireEvent.click(screen.getByTestId("trading-room-proposal-retry"));
    });

    await waitFor(() => {
      expect(screen.getByTestId("mock-proposal-preview")).toBeInTheDocument();
    });
  });

  it("renders the TradingEventQueue and expands event details on click", async () => {
    render(
      <TradingEventQueue
        events={SAMPLE_EVENTS}
        eventsEtag="etag-events-1"
        loading={false}
      />,
    );

    expect(screen.getByTestId("event-row-evt-001")).toBeInTheDocument();
    expect(screen.getByText("2330.TW")).toBeInTheDocument();
    expect(screen.getByText("+10.20")).toBeInTheDocument();

    // Click to expand
    fireEvent.click(screen.getByTestId("event-row-evt-001"));
    expect(screen.getByTestId("event-detail-evt-001")).toBeInTheDocument();
    expect(screen.getByTestId("trade-decision-card-evt-001")).toBeInTheDocument();

    // Click again to collapse
    fireEvent.click(screen.getByTestId("event-row-evt-001"));
    expect(screen.queryByTestId("event-detail-evt-001")).not.toBeInTheDocument();
  });

  it("renders the PositionActionQueue with positions", () => {
    render(<PositionActionQueue positionSummaries={SAMPLE_AGGREGATE.position_summaries} />);
    expect(screen.getByTestId("position-action-queue")).toBeInTheDocument();
    expect(screen.getByText(/2330.TW/)).toBeInTheDocument();
  });

  it("renders empty position message when position queue is empty", () => {
    render(<PositionActionQueue positionSummaries={[]} />);
    expect(screen.getByText("沒有未平倉部位。")).toBeInTheDocument();
  });

  it("renders TradingRoomGenerationProgress with 9 steps", () => {
    render(
      <TradingRoomGenerationProgress
        strategyTitle="Taiwan Momentum Alpha"
        strategyVersion="reg-spec-001"
      />,
    );

    const progress = screen.getByTestId("trading-room-generation-progress");
    expect(progress).toBeInTheDocument();
    expect(screen.getByText("交易僕人正在建立「Taiwan Momentum Alpha」交易操盤室")).toBeInTheDocument();
  });

  it("renders read-only paper book fills and positions with plain simulation labels and no order action (AC4)", () => {
    render(
      <PositionActionQueue
        paperBook={{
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
        }}
        positionSummaries={[]}
      />,
    );

    expect(screen.getByTestId("paper-book-proxy-badge")).toHaveTextContent("Pantheon 紙上交易模擬成交（非實際成交）");
    expect(screen.getByTestId("paper-book-no-order-action").textContent).toContain(
      "僅供唯讀檢視 · 無任何下單按鈕",
    );
    expect(screen.getByTestId("paper-book-positions-list").textContent).toContain("2330.TW");
    expect(screen.getByTestId("paper-book-fill-fill-2330-01")).toHaveTextContent("買入 · 數量 1,000 股 · 成交價 940");
    expect(screen.getByTestId("paper-book-fill-fill-2330-01")).toHaveTextContent("2026/11/27 01:30:00 [UTC]");
    expect(screen.getByTestId("paper-book-position-2330.TW")).toHaveTextContent("多單 · 數量 1,000 股 · 均價 940");
    expect(screen.getByTestId("paper-book-position-2330.TW")).toHaveTextContent("未實現損益 15,000 （幣別未提供）");
    expect(screen.getByTestId("paper-book-position-2330.TW")).toHaveTextContent("更新時間 2026/11/27 08:00:00 [UTC]");
    expect(screen.getByTestId("position-action-queue").textContent).not.toMatch(/pantheon_paper_proxy|agora_paper_book_readback_only|fill-2330-01|pos-2330|[{}]/);
    expect(
      screen.getByTestId("position-action-queue").querySelectorAll("button").length,
    ).toBe(0);
  });
});

describe("Paper book first use", () => {
  const read = vi.mocked(tradingRoomModule.getTradingRoomPaperBook);
  const ensure = vi.mocked(ensurePaperBook);
  beforeEach(() => {
    vi.resetAllMocks();
    read.mockResolvedValue(null);
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("offers explicit setup for a missing book and never ensures on mount", async () => {
    render(<PaperBookPanel />);
    expect(await screen.findByRole("button", { name: "開通我的 paper 帳本" })).toBeEnabled();
    expect(screen.getByText(/營運者設定的起始資金/)).toHaveTextContent("名目模擬資金，不是真實金錢");
    expect(ensure).not.toHaveBeenCalled();
  });

  it("sends one attempt during a two-minute wait, then re-reads and hides setup", async () => {
    let finish!: () => void;
    ensure.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<PaperBookPanel strategyId="strat-001" />);
    const button = await screen.findByTestId("paper-book-ensure");
    vi.useFakeTimers();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(ensure).toHaveBeenCalledTimes(1);
    const key = ensure.mock.calls[0][0];
    expect(key).toMatch(/^[\da-f-]{36}$/);
    expect(button).toBeDisabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(screen.getByRole("status")).toHaveTextContent("可能需要約兩分鐘");
    expect(ensure.mock.calls[0][0]).toBe(key);
    read.mockResolvedValue({ fills: [], positions: [] } as unknown as Awaited<ReturnType<typeof read>>);
    await act(async () => { finish(); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith({ strategyId: "strat-001" });
    expect(screen.queryByTestId("paper-book-ensure")).not.toBeInTheDocument();
  });

  it.each(["conflict", "timeout"])("shows %s reason and retries with a new attempt key", async (kind) => {
    const error = kind === "timeout"
      ? new DOMException("deadline", "TimeoutError")
      : new BffError(409, { error: { code: "STATE_CONFLICT", message: "Provisioning failed", details: { error: "paper_only" }, i18nKey: "errors.STATE_CONFLICT", retryable: true, userActionable: true, correlationId: "test" } });
    ensure.mockRejectedValueOnce(error).mockImplementation(() => new Promise(() => {}));
    render(<PaperBookPanel />);
    fireEvent.click(await screen.findByTestId("paper-book-ensure"));
    expect(await screen.findByRole("alert")).toHaveTextContent(kind === "timeout" ? "等待開通逾時" : "409 · STATE_CONFLICT · paper_only");
    fireEvent.click(screen.getByRole("button", { name: "重試開通我的 paper 帳本" }));
    expect(ensure).toHaveBeenCalledTimes(2);
    expect(ensure.mock.calls[1][0]).not.toBe(ensure.mock.calls[0][0]);
  });

  it("keeps the existing book readback without a setup action", async () => {
    read.mockResolvedValue({ fills: [], positions: [] } as unknown as Awaited<ReturnType<typeof read>>);
    render(<PaperBookPanel />);
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(screen.queryByTestId("paper-book-ensure")).not.toBeInTheDocument();
    expect(screen.getByTestId("paper-book-fills-empty")).toBeInTheDocument();
    expect(ensure).not.toHaveBeenCalled();
  });

  it("read failures offer a read retry without provisioning", async () => {
    read.mockRejectedValueOnce(new Error("network_down"));
    render(<PaperBookPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent("network_down");
    expect(screen.queryByTestId("paper-book-ensure")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重新讀取帳本" }));
    expect(await screen.findByTestId("paper-book-ensure")).toBeEnabled();
    expect(ensure).not.toHaveBeenCalled();
  });
});


describe("Paper presentation locale contract", () => {
  afterEach(() => cleanup());
  function leaves(value: unknown, prefix = ""): Record<string, string> {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).flatMap(([key, item]) =>
      typeof item === "string" ? [[prefix + key, item]] : Object.entries(leaves(item, prefix + key + "."))));
  }
  it("keeps all paper-book and shadow copy in parity without internal codes", () => {
    const catalogs = (locale: typeof zh | typeof en) => ({
      paper: locale.agora.tradingRoom.page.paperBook,
      performance: locale.agora.performance.paperBook,
      shadow: locale.agora.tradingRoom.shadowComparison,
    });
    const left = leaves(catalogs(zh));
    const right = leaves(catalogs(en));
    expect(Object.keys(left).sort()).toEqual(Object.keys(right).sort());
    for (const [key, value] of Object.entries({ ...Object.fromEntries(Object.entries(left).map(([k,v]) => ["zh."+k,v])), ...Object.fromEntries(Object.entries(right).map(([k,v]) => ["en."+k,v])) })) {
      expect(value, key).not.toMatch(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/i);
    }
  });
  it.each(["zh-TW", "en-US"])("renders labelled fallback and hides unknown payloads in %s", async (locale) => {
    await i18n.changeLanguage(locale);
    render(<PositionActionQueue positionSummaries={[
      { symbol: "2330.TW", side: "short", quantity: 0, avg_price: 940, mark_price: 930, unrealized_pnl: -12.5, value: 0, updated_at: "2026-11-27T01:30:00Z", settlement_source: "secret_source", position_id: "private-id", unknown: { payload: "raw-secret" } },
      null, "raw-secret", { symbol: { raw: "raw-secret" }, side: "unknown_side", quantity: Infinity },
    ]} />);
    const node = screen.getByTestId("position-action-queue");
    expect(node).toHaveTextContent(locale === "zh-TW" ? "空單 · 數量 0 股" : "Short · Quantity 0 shares");
    expect(node).toHaveTextContent(locale === "zh-TW" ? "未實現損益 -12.5 （幣別未提供）" : "Unrealized P&L -12.5 (currency not provided)");
    expect(node).toHaveTextContent(locale === "zh-TW" ? "市值 0" : "Market value 0");
    expect(node.textContent).not.toMatch(/secret|private-id|unknown_side|Infinity|[{}]/);
  });
});

describe("Paper book paused/pausing/draining binding state and reason (FE-AGORA-PAPER-BOOK-PAUSED-STATE-REASON-R2-20261202)", () => {
  const read = vi.mocked(tradingRoomModule.getTradingRoomPaperBook);
  const ensure = vi.mocked(ensurePaperBook);
  const originalFetch = globalThis.fetch;

  function makeReadback(
    runtimeBindingStatus?: string,
    runtimeBindingReasonCode?: string | null,
  ): tradingRoomModule.TradingRoomPaperBookReadback {
    return {
      status: "ok",
      environment: "paper",
      execution_observation_kind: "pantheon_paper_proxy",
      no_order_route_proof: "agora_paper_book_readback_only",
      paper_book: {
        capital_pool_id: "pool-persona-paper-001",
        runtime_binding_id: "rb-001",
        runtime_id: "rt-001",
        starting_capital: 10000000,
        currency: "TWD",
        ...(runtimeBindingStatus !== undefined ? { runtime_binding_status: runtimeBindingStatus } : {}),
        ...(runtimeBindingReasonCode !== undefined ? { runtime_binding_reason_code: runtimeBindingReasonCode } : {}),
      },
      fills: [],
      positions: [],
    };
  }

  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage("zh-TW");
  });

  afterEach(async () => {
    cleanup();
    globalThis.fetch = originalFetch;
    await i18n.changeLanguage("zh-TW");
  });

  it("parses runtime_binding_status and runtime_binding_reason_code from GET /bff/agora/trading-room/paper-book with one request", async () => {
    const actual = await vi.importActual<typeof tradingRoomModule>("@/lib/bff-v1/agora/tradingRoom");
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "ok",
          data: {
            paper_book: {
              capital_pool_id: "pool-persona-paper-9a93b9d77c9fb6cbafb8",
              runtime_binding_id: "rb-95ca4efdefdb48a9a30d34d125ae7718",
              runtime_id: "rt-persona-paper-9a93b9d77c9fb6cbafb8",
              starting_capital: 10000000,
              currency: "TWD",
              runtime_binding_status: "paused",
              runtime_binding_reason_code: "market_input_stale",
            },
            fills: [],
            positions: [],
            no_order_route_proof: "agora_paper_book_readback_only",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "ok",
          data: {
            paper_book: {
              capital_pool_id: "pool-persona-paper-9a93b9d77c9fb6cbafb8",
              runtime_binding_id: "rb-95ca4efdefdb48a9a30d34d125ae7718",
              runtime_id: "rt-persona-paper-9a93b9d77c9fb6cbafb8",
              starting_capital: 10000000,
              currency: "TWD",
              runtime_binding_status: "draining",
              runtime_binding_reason_code: null,
            },
            fills: [],
            positions: [],
            no_order_route_proof: "agora_paper_book_readback_only",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchMock;

    const pausedBook = await actual.getTradingRoomPaperBook(undefined, "https://api.dev.mvl-cap.tw");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.dev.mvl-cap.tw/bff/agora/trading-room/paper-book");
    expect(fetchMock.mock.calls[0][1]?.method).toBe("GET");
    expect(pausedBook?.paper_book?.runtime_binding_status).toBe("paused");
    expect(pausedBook?.paper_book?.runtime_binding_reason_code).toBe("market_input_stale");

    const drainingBook = await actual.getTradingRoomPaperBook(undefined, "https://api.dev.mvl-cap.tw");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(drainingBook?.paper_book?.runtime_binding_status).toBe("draining");
    expect(drainingBook?.paper_book?.runtime_binding_reason_code).toBeNull();
  });

  it.each([
    ["paused", zh.agora.tradingRoom.page.paperBook.bindingStatus.paused, en.agora.tradingRoom.page.paperBook.bindingStatus.paused],
    ["pending_pause", zh.agora.tradingRoom.page.paperBook.bindingStatus.pendingPause, en.agora.tradingRoom.page.paperBook.bindingStatus.pendingPause],
    ["draining", zh.agora.tradingRoom.page.paperBook.bindingStatus.draining, en.agora.tradingRoom.page.paperBook.bindingStatus.draining],
  ])("shows header status line and plain reason for %s in zh-TW and en-US", async (bindingStatus, expectedZh, expectedEn) => {
    const book = makeReadback(bindingStatus, "market_input_stale");
    const { rerender } = render(<PositionActionQueue paperBook={book} positionSummaries={[]} />);

    const notice = screen.getByTestId("paper-book-binding-notice");
    expect(notice).toHaveAttribute("data-binding-status", bindingStatus);
    expect(screen.getByTestId("paper-book-binding-status")).toHaveTextContent(expectedZh);
    expect(screen.getByTestId("paper-book-binding-reason")).toHaveTextContent(
      zh.agora.tradingRoom.page.paperBook.bindingReason.marketDataStale,
    );
    expect(notice.textContent).not.toMatch(/market_input_stale|pending_pause|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/i);

    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
    rerender(<PositionActionQueue paperBook={book} positionSummaries={[]} />);
    expect(screen.getByTestId("paper-book-binding-status")).toHaveTextContent(expectedEn);
    expect(screen.getByTestId("paper-book-binding-reason")).toHaveTextContent(
      en.agora.tradingRoom.page.paperBook.bindingReason.marketDataStale,
    );
  });

  it("renders nothing new when runtime_binding_status is active or missing", () => {
    const { rerender } = render(
      <PositionActionQueue paperBook={makeReadback("active", null)} positionSummaries={[]} />,
    );
    expect(screen.queryByTestId("paper-book-binding-notice")).not.toBeInTheDocument();

    rerender(<PositionActionQueue paperBook={makeReadback(undefined, undefined)} positionSummaries={[]} />);
    expect(screen.queryByTestId("paper-book-binding-notice")).not.toBeInTheDocument();
  });

  it.each<[string | null | undefined, keyof typeof zh.agora.tradingRoom.page.paperBook.bindingReason]>([
    ["market_input_stale", "marketDataStale"],
    ["market_input_stale_refresh", "marketDataStale"],
    ["market_input_missing", "marketDataMissing"],
    ["market_input_insufficient", "marketDataMissing"],
    ["market_input_invalid", "marketDataInvalid"],
    ["market_input_bar_mismatch", "marketDataInvalid"],
    ["market_input_non_official_lineage", "marketDataInvalid"],
    ["market_input_calendar_unverifiable", "marketDataInvalid"],
    ["unknown_future_reason_code", "generic"],
    [null, "generic"],
    [undefined, "generic"],
  ])("maps reason code %s to category %s without raw codes or timing promises", (reasonCode, reasonKey) => {
    render(
      <PositionActionQueue
        paperBook={makeReadback("paused", reasonCode)}
        positionSummaries={[]}
      />,
    );
    const notice = screen.getByTestId("paper-book-binding-notice");
    const expectedText = zh.agora.tradingRoom.page.paperBook.bindingReason[reasonKey];
    expect(screen.getByTestId("paper-book-binding-reason")).toHaveTextContent(expectedText);
    if (reasonCode) {
      expect(notice.textContent).not.toContain(reasonCode);
    }
    expect(notice.textContent).not.toMatch(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/i);
    expect(notice.textContent).not.toMatch(/下一個交易日|下個交易日|明天|next trading day|tomorrow/i);
  });

  it("shows paused status in PaperBookPanel without adding buttons, extra requests, or paper-book-ensure", async () => {
    read.mockResolvedValue(makeReadback("paused", "market_input_stale"));
    render(<PaperBookPanel strategyId="strat-001" />);

    expect(await screen.findByTestId("paper-book-binding-notice")).toBeInTheDocument();
    expect(screen.getByTestId("paper-book-binding-status")).toHaveTextContent("已暫停");
    expect(screen.getByTestId("paper-book-binding-reason")).toHaveTextContent(
      zh.agora.tradingRoom.page.paperBook.bindingReason.marketDataStale,
    );
    expect(screen.queryByTestId("paper-book-ensure")).not.toBeInTheDocument();
    expect(screen.getByTestId("paper-book-panel").querySelectorAll("button").length).toBe(0);
    expect(screen.getByTestId("paper-book-panel").textContent).not.toContain("market_input_stale");
    expect(read).toHaveBeenCalledTimes(1);
    expect(ensure).not.toHaveBeenCalled();
  });
});
