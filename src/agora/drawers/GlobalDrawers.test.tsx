import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import "@/i18n";
import i18n from "@/i18n";
import {
  LayoutAdjustmentGlobalDrawer,
  ServantSessionTasksSection,
} from "./GlobalDrawers";
import { TradingRoomPage } from "@/agora/pages/trading-room/TradingRoomPage";
import { WorkspaceGridEditor } from "@/agora/trading-room/WorkspaceGridEditor";
import { WorkspaceProposalPreview } from "@/agora/trading-room/WorkspaceProposalPreview";
import type {
  TradingRoomAggregate,
  TradingRoomStrategyEntry,
} from "@/lib/bff-v1/agora/tradingRoom";
import type {
  TradingRoomWorkspace,
  TradingRoomWorkspaceProposal,
} from "@/lib/bff-v1/agora/tradingRoomTypes";

const tradingRoomMocks = vi.hoisted(() => ({
  getTradingRoom: vi.fn(),
  getTradingRoomPaperBook: vi.fn(),
  getTradingRoomDeskWorkspaceWithMeta: vi.fn(),
  getTradingRoomWorkspaceByStrategyWithMeta: vi.fn(),
  listDecisionEvents: vi.fn(),
  listTradingRoomWorkspaceVersions: vi.fn(),
  createWidgetRevisionProposal: vi.fn(),
  acceptWidgetRevisionProposal: vi.fn(),
  queryTradingData: vi.fn(),
  subscribeTradingRoomStream: vi.fn(),
  patchTradingRoomWorkspaceLayout: vi.fn(),
  rollbackTradingRoomWorkspaceVersion: vi.fn(),
  getTradingRoomWorkspaceWithMeta: vi.fn(),
}));

vi.mock("@/lib/bff-v1/agora/tradingRoom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1/agora/tradingRoom")>();
  return {
    ...actual,
    getTradingRoom: (...args: unknown[]) => tradingRoomMocks.getTradingRoom(...args),
    getTradingRoomPaperBook: (...args: unknown[]) =>
      tradingRoomMocks.getTradingRoomPaperBook(...args),
    getTradingRoomDeskWorkspaceWithMeta: (...args: unknown[]) =>
      tradingRoomMocks.getTradingRoomDeskWorkspaceWithMeta(...args),
    getTradingRoomWorkspaceByStrategyWithMeta: (...args: unknown[]) =>
      tradingRoomMocks.getTradingRoomWorkspaceByStrategyWithMeta(...args),
    listDecisionEvents: (...args: unknown[]) => tradingRoomMocks.listDecisionEvents(...args),
    listTradingRoomWorkspaceVersions: (...args: unknown[]) =>
      tradingRoomMocks.listTradingRoomWorkspaceVersions(...args),
    createWidgetRevisionProposal: (...args: unknown[]) =>
      tradingRoomMocks.createWidgetRevisionProposal(...args),
    acceptWidgetRevisionProposal: (...args: unknown[]) =>
      tradingRoomMocks.acceptWidgetRevisionProposal(...args),
    queryTradingData: (...args: unknown[]) => tradingRoomMocks.queryTradingData(...args),
    subscribeTradingRoomStream: (...args: unknown[]) =>
      tradingRoomMocks.subscribeTradingRoomStream(...args),
    patchTradingRoomWorkspaceLayout: (...args: unknown[]) =>
      tradingRoomMocks.patchTradingRoomWorkspaceLayout(...args),
    rollbackTradingRoomWorkspaceVersion: (...args: unknown[]) =>
      tradingRoomMocks.rollbackTradingRoomWorkspaceVersion(...args),
    getTradingRoomWorkspaceWithMeta: (...args: unknown[]) =>
      tradingRoomMocks.getTradingRoomWorkspaceWithMeta(...args),
  };
});

const operationalReadinessMocks = vi.hoisted(() => ({
  getAgoraOperationalReadiness: vi.fn(),
}));

vi.mock("@/lib/bff-v1/agora/operationalReadiness", () => ({
  getAgoraOperationalReadiness: (...args: unknown[]) =>
    operationalReadinessMocks.getAgoraOperationalReadiness(...args),
}));

const libraryMocks = vi.hoisted(() => ({
  listLibraryInstallations: vi.fn(),
}));

vi.mock("@/lib/bff-v1/agora/library", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1/agora/library")>();
  return {
    ...actual,
    listLibraryInstallations: (...args: unknown[]) =>
      libraryMocks.listLibraryInstallations(...args),
  };
});

const servantMocks = vi.hoisted(() => ({
  listServantTraderReports: vi.fn(),
  createServantTraderReport: vi.fn(),
  getServantSession: vi.fn(),
  getServantSessionStream: vi.fn(),
  sendServantSessionMessage: vi.fn(),
  terminateServantSession: vi.fn(),
}));

vi.mock("@/lib/bff-v1/agora/servant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1/agora/servant")>();
  return {
    ...actual,
    listServantTraderReports: (...args: unknown[]) =>
      servantMocks.listServantTraderReports(...args),
    createServantTraderReport: (...args: unknown[]) =>
      servantMocks.createServantTraderReport(...args),
    getServantSession: (...args: unknown[]) => servantMocks.getServantSession(...args),
    getServantSessionStream: (...args: unknown[]) =>
      servantMocks.getServantSessionStream(...args),
    sendServantSessionMessage: (...args: unknown[]) =>
      servantMocks.sendServantSessionMessage(...args),
    terminateServantSession: (...args: unknown[]) =>
      servantMocks.terminateServantSession(...args),
  };
});

vi.mock("react-grid-layout", async () => {
  const ReactModule = await import("react");
  const MockGridLayout = ({
    children,
    cols: _cols,
    draggableHandle: _draggableHandle,
    isDraggable,
    isResizable,
    layout: _layout,
    margin: _margin,
    onLayoutChange: _onLayoutChange,
    rowHeight: _rowHeight,
    width: _width,
    ...rest
  }: {
    children: React.ReactNode;
    cols?: number;
    draggableHandle?: string;
    isDraggable?: boolean;
    isResizable?: boolean;
    layout?: unknown;
    margin?: unknown;
    onLayoutChange?: unknown;
    rowHeight?: number;
    width?: number;
    [key: string]: unknown;
  }) =>
    ReactModule.createElement(
      "div",
      {
        "data-draggable": String(Boolean(isDraggable)),
        "data-resizable": String(Boolean(isResizable)),
        "data-testid": "mock-workspace-grid-layout",
        ...rest,
      },
      children,
    );
  MockGridLayout.displayName = "MockGridLayout";
  return { default: MockGridLayout };
});

vi.mock("react-grid-layout/css/styles.css", () => ({}));
vi.mock("react-resizable/css/styles.css", () => ({}));

vi.mock("@/agora/widgets/ChartSpecRenderer", () => ({
  default: ({ spec }: { spec: { kind: string } }) => (
    <div data-testid="mock-chart-spec-renderer">{spec.kind}</div>
  ),
}));

/** Real zero-strategy TradingRoomAggregate matching hosted dev admintest. */
const ZERO_STRATEGY_AGGREGATE: TradingRoomAggregate = {
  spec_version: "1.0",
  user_scope_ref: "tenant-dev:admintest",
  strategies: [],
  queue_summary: { entry: 0, add: 0, reduce: 0, exit: 0, review: 0 },
  risk_summary: { state: "normal", summary: "無風險警示", alerts: [] },
  position_summaries: [
    {
      position_id: "pos-2330",
      symbol: "2330.TW",
      quantity: 1000,
      avg_cost: 980,
      market_value: 1015000,
    },
  ],
  snapshot_at: "2026-12-09T13:31:00Z",
  data_cutoff: "2026-12-09T13:30:00Z",
};

const REAL_STRATEGY_ENTRY: TradingRoomStrategyEntry = {
  strategy_id: "strat-winner-v4",
  strategy_spec_registry_id: "reg-winner-v4",
  title: "贏家分點波段策略",
  readiness_state: "ready",
  monitoring_state: "monitoring",
  pending_event_counts: { entry: 1, add: 0, reduce: 0, exit: 0, review: 0 },
  dashboard_recipe_id: "recipe-winner-v4",
};

const REAL_STRATEGY_AGGREGATE: TradingRoomAggregate = {
  spec_version: "1.0",
  user_scope_ref: "tenant-dev:admintest",
  strategies: [REAL_STRATEGY_ENTRY],
  queue_summary: { entry: 1, add: 0, reduce: 0, exit: 0, review: 0 },
  risk_summary: { state: "normal", summary: "運作正常", alerts: [] },
  position_summaries: [],
  snapshot_at: "2026-12-09T13:31:00Z",
  data_cutoff: "2026-12-09T13:30:00Z",
};

/**
 * Recorded BFF shape: GET /bff/agora/trading-room/workspaces/lookup without
 * strategy_id (BFF-AGORA-DESK-WORKSPACE-HOLDINGS-20261209, built by
 * _build_default_desk_workspace on merged dev).
 */
const DESK_WORKSPACE = {
  "id": "trw_desk_0123456789abcdef",
  "userId": "u1",
  "strategyId": "__desk__",
  "strategyVersion": "desk-v1",
  "dashboardVersion": 1,
  "activeViewId": "desk_overview",
  "views": [
    {
      "id": "desk_overview",
      "title": "交易桌面",
      "purpose": "尚無策略時檢視持倉與部位動作隊列。",
      "order": 1,
      "layoutTemplate": "desk_default_grid",
      "rationale": "Default trader desk view surfacing current holdings and position actions.",
      "dataAvailability": "partial",
      "warnings": [
        "Position data is scoped to the current trader and remains decision-support only."
      ],
      "viewKind": "desk_overview",
      "titleKey": "agora.tradingRoom.views.desk_overview.title",
      "purposeKey": "agora.tradingRoom.views.desk_overview.purpose",
      "rationaleKey": "agora.tradingRoom.views.desk_overview.rationale",
      "warningCodes": [
        "desk_overview.warning.1"
      ],
      "widgetCount": 1,
      "widgets": [
        {
          "id": "desk_position_action_queue",
          "widgetType": "position_action_queue",
          "title": "部位動作隊列",
          "purpose": "持倉待裁示與風險事件",
          "whyIncluded": "將持倉動作呈現為工作區內可移動與可隱藏的元件。",
          "dataSource": "agora.positions.summary",
          "query": {
            "filters": {},
            "sort": {},
            "limit": 500,
            "window": "20d"
          },
          "chartSpec": {
            "spec_version": "1.0",
            "kind": "table",
            "encodings": {},
            "transforms": [],
            "tooltip_fields": [],
            "thresholds": [],
            "click_action": {
              "kind": "request_widget_revision"
            },
            "options": {}
          },
          "interactions": [
            {
              "kind": "open_position"
            },
            {
              "kind": "send_to_shadow"
            },
            {
              "kind": "create_journal_note"
            },
            {
              "kind": "request_widget_revision"
            }
          ],
          "placement": {
            "x": 0,
            "y": 0,
            "width": 12,
            "height": 6,
            "minWidth": 3,
            "minHeight": 2,
            "maxWidth": 12,
            "maxHeight": 8
          },
          "minSize": {
            "width": 3,
            "height": 2
          },
          "maxSize": {
            "width": 12,
            "height": 8
          },
          "sensitivity": "broker_sensitive",
          "visible": true,
          "dataAvailability": "partial",
          "titleKey": "agora.tradingRoom.widgets.desk_position_action_queue.title",
          "purposeKey": "agora.tradingRoom.widgets.desk_position_action_queue.purpose",
          "whyIncludedKey": "agora.tradingRoom.widgets.desk_position_action_queue.whyIncluded"
        }
      ]
    }
  ],
  "status": "active",
  "generatedBy": "trading_servant",
  "createdAt": "2026-01-01T00:00:00Z",
  "updatedAt": "2026-01-01T00:00:00Z"
} as unknown as TradingRoomWorkspace;

const REAL_WORKSPACE: TradingRoomWorkspace = {
  id: "ws-tr-winner-v4",
  userId: "admintest",
  strategyId: "strat-winner-v4",
  strategyVersion: "reg-winner-v4",
  dashboardVersion: 2,
  activeViewId: "view-overview",
  status: "active",
  generatedBy: "trading_servant",
  createdAt: "2026-12-09T10:00:00Z",
  updatedAt: "2026-12-09T12:00:00Z",
  views: [
    {
      id: "view-overview",
      title: "策略總覽",
      purpose: "掌握策略狀態與籌碼分點",
      order: 0,
      layoutTemplate: "overview-grid",
      widgetCount: 1,
      dataAvailability: "complete",
      widgets: [
        {
          id: "widget-status-summary",
          widgetType: "strategy_status_summary",
          title: "策略狀態摘要",
          purpose: "顯示策略監控狀態與訊號概況",
          whyIncluded: "操盤室核心狀態摘要元件",
          dataSource: "agora.strategy.summary",
          dataAvailability: "complete",
          query: { filters: { strategy_id: "strat-winner-v4" }, limit: 50 },
          chartSpec: {
            spec_version: "1.0",
            kind: "metric",
            encodings: {
              label: { field: "strategy_id", type: "nominal" },
              y: { field: "status", type: "nominal" },
            },
          },
          interactions: [{ kind: "open_strategy" }],
          placement: { x: 0, y: 0, width: 6, height: 4, minWidth: 2, minHeight: 2 },
          minSize: { width: 2, height: 2 },
          maxSize: { width: 12, height: 8 },
          sensitivity: "user_private",
          visible: true,
        },
      ],
    },
  ],
};

const REAL_PROPOSAL: TradingRoomWorkspaceProposal = {
  strategyId: "strat-winner-v4",
  strategyVersion: "reg-winner-v4",
  proposalId: "prop-winner-v4-01",
  generatedAt: "2026-12-09T13:00:00Z",
  status: "preview",
  views: REAL_WORKSPACE.views,
  rationale: "依策略特性配置籌碼與狀態總覽工作區。",
  dataAvailability: {
    status: "complete",
    sources: [{ dataSource: "agora.strategy.summary", status: "complete" }],
  },
  warnings: [],
  personalizationApplied: {
    status: "applied",
    items: [{ key: "density", value: "compact" }],
  },
};

beforeEach(async () => {
  await i18n.changeLanguage("zh-TW");
  vi.clearAllMocks();
  tradingRoomMocks.getTradingRoom.mockResolvedValue(ZERO_STRATEGY_AGGREGATE);
  tradingRoomMocks.getTradingRoomPaperBook.mockResolvedValue(null);
  tradingRoomMocks.getTradingRoomDeskWorkspaceWithMeta.mockResolvedValue({
    workspace: DESK_WORKSPACE,
    etag: '"desk-etag-1"',
  });
  tradingRoomMocks.listDecisionEvents.mockResolvedValue({ items: [], etag: '"ev-1"' });
  tradingRoomMocks.listTradingRoomWorkspaceVersions.mockResolvedValue([]);
  tradingRoomMocks.subscribeTradingRoomStream.mockReturnValue(() => undefined);
  tradingRoomMocks.queryTradingData.mockResolvedValue({
    widget_type: "strategy_status_summary",
    status: "ok",
    source: "agora.strategy.summary",
    as_of: "2026-12-09T13:30:00Z",
    cutoff: "2026-12-09T13:30:00Z",
    lineage: [],
    data: { rows: [] },
  });
  operationalReadinessMocks.getAgoraOperationalReadiness.mockResolvedValue({
    status: "not_configured",
    snapshot_at: "2026-12-09T13:30:00Z",
    capability: "agora.operational_readiness.v1",
    source: {
      snapshot_id: null,
      source_instance_id: null,
      source_timestamp: null,
      age_seconds: null,
      sla_seconds: 86400,
      freshness: "not_configured",
      desired_state: "disabled",
      observed_state: "not_configured",
      last_failure: null,
    },
    signal_producer: {
      status: "not_configured",
      producer_id: "paper-signal-producer",
      active_binding: null,
      consumed_snapshot_id: null,
      last_success_at: null,
      enqueued: 0,
      reason: "no_workshop_strategies",
    },
    surfaces: {
      signals: { status: "not_configured", count: 0, reason: "no_workshop_strategies", freshness: "not_configured" },
      decision_events: { status: "not_configured", count: 0, reason: "no_workshop_strategies", freshness: "not_configured" },
      candidates: { status: "not_configured", count: 0, reason: "no_workshop_strategies", freshness: "not_configured" },
    },
    deployment: null,
  });
  libraryMocks.listLibraryInstallations.mockResolvedValue([]);
  servantMocks.listServantTraderReports.mockResolvedValue({ items: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("LayoutAdjustmentGlobalDrawer (FE-AGORA-LAYOUT-DRAWER-DEAD-BTNS-20261209)", () => {
  it("disables all three action buttons with visible zh-TW reasons when trading room has zero strategies (admintest hosted shape)", async () => {
    // This case covers a desk workspace with nothing to act on (no views).
    tradingRoomMocks.getTradingRoomDeskWorkspaceWithMeta.mockResolvedValue({
      workspace: { ...DESK_WORKSPACE, views: [] },
      etag: '"desk-etag-0"',
    });
    render(
      <MemoryRouter initialEntries={["/agora/trading-room"]}>
        <div style={{ display: "flex" }}>
          <TradingRoomPage />
          <LayoutAdjustmentGlobalDrawer
            isNarrowViewport={false}
            isTradingRoom={true}
            onClose={vi.fn()}
            onNavigateToTradingRoom={vi.fn()}
            selectedWidget={null}
            strategyId={null}
          />
        </div>
      </MemoryRouter>,
    );

    // Trading room renders default empty entry (no workspace grid)
    await screen.findByTestId("trading-room-default-entry");
    expect(screen.queryByTestId("trading-room-workspace-shell")).toBeNull();
    await screen.findByTestId("layout-drawer-workspace-empty");

    const widgetRevisionBtn = screen.getByTestId(
      "layout-drawer-open-widget-revision",
    ) as HTMLButtonElement;
    const layoutProposalBtn = screen.getByTestId(
      "layout-drawer-open-layout-proposal",
    ) as HTMLButtonElement;
    const toggleEditModeBtn = screen.getByTestId(
      "layout-drawer-toggle-edit-mode",
    ) as HTMLButtonElement;

    expect(widgetRevisionBtn.disabled).toBe(true);
    expect(layoutProposalBtn.disabled).toBe(true);
    expect(toggleEditModeBtn.disabled).toBe(true);

    const widgetRevisionReason = screen.getByTestId(
      "layout-drawer-open-widget-revision-reason",
    );
    const layoutProposalReason = screen.getByTestId(
      "layout-drawer-open-layout-proposal-reason",
    );
    const toggleEditModeReason = screen.getByTestId(
      "layout-drawer-toggle-edit-mode-reason",
    );

    expect(widgetRevisionBtn.getAttribute("aria-describedby")).toBe(
      "layout-drawer-open-widget-revision-reason",
    );
    expect(layoutProposalBtn.getAttribute("aria-describedby")).toBe(
      "layout-drawer-open-layout-proposal-reason",
    );
    expect(toggleEditModeBtn.getAttribute("aria-describedby")).toBe(
      "layout-drawer-toggle-edit-mode-reason",
    );

    // Zero strategies now resolves to the trader's desk workspace; here it has no
    // views, so the reasons say the loaded workspace has nothing to act on
    // (previously: "go to the workshop" because no workspace existed at all).
    expect(widgetRevisionReason.textContent).toContain("目前工作區尚無可修改的元件");
    expect(layoutProposalReason.textContent).toContain("未提供整體版面調整提案入口");
    expect(toggleEditModeReason.textContent).toContain("請先在交易操盤室開啟策略工作區畫布");

    // No extra BFF call is triggered by disabled controls
    expect(tradingRoomMocks.getTradingRoomWorkspaceByStrategyWithMeta).not.toHaveBeenCalled();
    expect(tradingRoomMocks.getTradingRoomDeskWorkspaceWithMeta).toHaveBeenCalled();
  });

  it("lists the desk workspace widgets when no strategy exists and its edit-mode button toggles the desk grid", async () => {
    render(
      <MemoryRouter initialEntries={["/agora/trading-room"]}>
        <div style={{ display: "flex" }}>
          <TradingRoomPage />
          <LayoutAdjustmentGlobalDrawer
            isNarrowViewport={false}
            isTradingRoom={true}
            onClose={vi.fn()}
            onNavigateToTradingRoom={vi.fn()}
            selectedWidget={null}
            strategyId={null}
          />
        </div>
      </MemoryRouter>,
    );

    await screen.findByTestId("workspace-widget-desk_position_action_queue");
    const list = await screen.findByTestId("layout-drawer-widget-list");
    expect(list.textContent).toContain("部位動作隊列");
    expect(tradingRoomMocks.getTradingRoomWorkspaceByStrategyWithMeta).not.toHaveBeenCalled();

    const toggle = screen.getByTestId("layout-drawer-toggle-edit-mode") as HTMLButtonElement;
    await waitFor(() => expect(toggle.disabled).toBe(false));
    expect(screen.queryByTestId("workspace-edit-toolbar")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId("workspace-edit-toolbar")).toBeDefined();
    fireEvent.click(toggle);
    expect(screen.queryByTestId("workspace-edit-toolbar")).toBeNull();
  });

  it("enables only buttons whose target action exists with a rendered strategy workspace and produces visible results on click", async () => {
    tradingRoomMocks.getTradingRoom.mockResolvedValue(REAL_STRATEGY_AGGREGATE);
    tradingRoomMocks.getTradingRoomWorkspaceByStrategyWithMeta.mockResolvedValue({
      workspace: REAL_WORKSPACE,
      etag: '"ws-etag-2"',
    });

    render(
      <div style={{ display: "flex" }}>
        <WorkspaceGridEditor
          initialEtag='"ws-etag-2"'
          initialWorkspace={REAL_WORKSPACE}
          strategy={REAL_STRATEGY_ENTRY}
        />
        <LayoutAdjustmentGlobalDrawer
          isNarrowViewport={false}
          isTradingRoom={true}
          onClose={vi.fn()}
          onNavigateToTradingRoom={vi.fn()}
          selectedWidget={null}
          strategyId={REAL_WORKSPACE.strategyId}
        />
      </div>,
    );

    await screen.findByTestId("trading-room-workspace-shell");
    await screen.findByTestId("layout-drawer-widget-list");

    const widgetRevisionBtn = screen.getByTestId(
      "layout-drawer-open-widget-revision",
    ) as HTMLButtonElement;
    const layoutProposalBtn = screen.getByTestId(
      "layout-drawer-open-layout-proposal",
    ) as HTMLButtonElement;
    const toggleEditModeBtn = screen.getByTestId(
      "layout-drawer-toggle-edit-mode",
    ) as HTMLButtonElement;

    // Widget revision & edit mode targets exist on WorkspaceGridEditor -> enabled
    expect(widgetRevisionBtn.disabled).toBe(false);
    expect(toggleEditModeBtn.disabled).toBe(false);
    // Layout proposal trigger is absent on WorkspaceGridEditor -> disabled with zh-TW reason
    expect(layoutProposalBtn.disabled).toBe(true);
    expect(
      screen.getByTestId("layout-drawer-open-layout-proposal-reason").textContent,
    ).toContain("未提供整體版面調整提案入口");

    // Clicking toggle edit mode visibly toggles WorkspaceGridEditor edit mode
    expect(screen.queryByTestId("workspace-edit-toolbar")).toBeNull();
    fireEvent.click(toggleEditModeBtn);
    expect(screen.getByTestId("workspace-edit-toolbar")).toBeDefined();
    expect(screen.getByTestId("workspace-edit-mode-toggle").textContent).toBe("完成調整");
    fireEvent.click(toggleEditModeBtn);
    expect(screen.queryByTestId("workspace-edit-toolbar")).toBeNull();

    // Clicking open widget revision visibly opens WorkspaceWidgetRevisionDrawer
    fireEvent.click(widgetRevisionBtn);
    const revisionDrawer = await screen.findByTestId("workspace-widget-revision-drawer");
    expect(revisionDrawer.textContent).toContain("交代僕人修改 Widget");
    expect(revisionDrawer.textContent).toContain("策略狀態摘要");
  });

  it("delegates widget revision to the selected WorkspaceGridEditor widget when selected on canvas", async () => {
    tradingRoomMocks.getTradingRoom.mockResolvedValue(REAL_STRATEGY_AGGREGATE);
    tradingRoomMocks.getTradingRoomWorkspaceByStrategyWithMeta.mockResolvedValue({
      workspace: REAL_WORKSPACE,
      etag: '"ws-etag-2"',
    });

    render(
      <div style={{ display: "flex" }}>
        <WorkspaceGridEditor
          initialEtag='"ws-etag-2"'
          initialWorkspace={REAL_WORKSPACE}
          strategy={REAL_STRATEGY_ENTRY}
        />
        <LayoutAdjustmentGlobalDrawer
          isNarrowViewport={false}
          isTradingRoom={true}
          onClose={vi.fn()}
          onNavigateToTradingRoom={vi.fn()}
          selectedWidget="widget-status-summary"
          strategyId={REAL_WORKSPACE.strategyId}
        />
      </div>,
    );

    await screen.findByTestId("trading-room-workspace-shell");
    await screen.findByTestId("layout-drawer-widget-list");

    // Select the widget in WorkspaceGridEditor via mouseDownCapture (does not open drawer yet)
    fireEvent.mouseDown(screen.getByTestId("workspace-widget-widget-status-summary"));
    await screen.findByTestId("workspace-selected-widget");
    expect(screen.queryByTestId("workspace-widget-revision-drawer")).toBeNull();

    fireEvent.click(screen.getByTestId("layout-drawer-open-widget-revision"));
    const revisionDrawer = await screen.findByTestId("workspace-widget-revision-drawer");
    expect(revisionDrawer.textContent).toContain("交代僕人修改 Widget");
    expect(revisionDrawer.textContent).toContain("策略狀態摘要");
  });

  it("enables layout-drawer-open-layout-proposal when its target action exists and visibly opens the layout proposal panel on click", async () => {
    tradingRoomMocks.getTradingRoom.mockResolvedValue(REAL_STRATEGY_AGGREGATE);
    tradingRoomMocks.getTradingRoomWorkspaceByStrategyWithMeta.mockResolvedValue({
      workspace: REAL_WORKSPACE,
      etag: '"ws-etag-2"',
    });

    function WorkspaceWithProposalHost() {
      const [proposalOpen, setProposalOpen] = useState(false);
      return (
        <div>
          <button
            data-testid="workspace-layout-proposal-open"
            onClick={() => setProposalOpen(true)}
            type="button"
          >
            開啟版面提案
          </button>
          {proposalOpen ? (
            <WorkspaceProposalPreview onAccept={vi.fn()} proposal={REAL_PROPOSAL} />
          ) : null}
          <LayoutAdjustmentGlobalDrawer
            isNarrowViewport={false}
            isTradingRoom={true}
            onClose={vi.fn()}
            onNavigateToTradingRoom={vi.fn()}
            selectedWidget={null}
            strategyId={REAL_WORKSPACE.strategyId}
          />
        </div>
      );
    }

    render(<WorkspaceWithProposalHost />);

    await screen.findByTestId("layout-drawer-widget-list");
    const layoutProposalBtn = screen.getByTestId(
      "layout-drawer-open-layout-proposal",
    ) as HTMLButtonElement;
    expect(layoutProposalBtn.disabled).toBe(false);
    expect(screen.queryByTestId("layout-drawer-open-layout-proposal-reason")).toBeNull();
    expect(screen.queryByTestId("workspace-proposal-preview")).toBeNull();

    fireEvent.click(layoutProposalBtn);

    const proposalPanel = await screen.findByTestId("workspace-proposal-preview");
    expect(proposalPanel.textContent).toContain("reg-winner-v4 - 操盤室提案");
  });

  it("shows a visible zh-TW message instead of failing silently when any target is removed after render before click", async () => {
    tradingRoomMocks.getTradingRoomDeskWorkspaceWithMeta.mockResolvedValue({
      workspace: { ...DESK_WORKSPACE, views: [] },
      etag: '"desk-etag-0"',
    });
    const cases = [
      {
        targetTestId: "workspace-header-ask-servant",
        buttonTestId: "layout-drawer-open-widget-revision",
        expectedSnippet: "找不到元件修改提案入口",
      },
      {
        targetTestId: "workspace-layout-proposal-open",
        buttonTestId: "layout-drawer-open-layout-proposal",
        expectedSnippet: "找不到整體版面調整提案入口",
      },
      {
        targetTestId: "workspace-edit-mode-toggle",
        buttonTestId: "layout-drawer-toggle-edit-mode",
        expectedSnippet: "找不到畫布編輯模式切換控制項",
      },
    ] as const;

    for (const testCase of cases) {
      const targetSpy = vi.fn();
      const view = render(
        <div>
          <button data-testid={testCase.targetTestId} onClick={targetSpy} type="button">
            Target
          </button>
          <LayoutAdjustmentGlobalDrawer
            isNarrowViewport={false}
            isTradingRoom={true}
            onClose={vi.fn()}
            onNavigateToTradingRoom={vi.fn()}
            selectedWidget={null}
            strategyId={null}
          />
        </div>,
      );

      await screen.findByTestId("layout-drawer-workspace-empty");
      const actionBtn = screen.getByTestId(testCase.buttonTestId) as HTMLButtonElement;
      expect(actionBtn.disabled).toBe(false);

      // Remove DOM target synchronously after render, then click before observer settles
      screen.getByTestId(testCase.targetTestId).remove();
      fireEvent.click(actionBtn);

      expect(targetSpy).not.toHaveBeenCalled();
      const feedback = screen.getByTestId("layout-drawer-action-feedback");
      expect(feedback.getAttribute("role")).toBe("alert");
      expect(feedback.textContent).toContain(testCase.expectedSnippet);
      await waitFor(() => {
        expect((screen.getByTestId(testCase.buttonTestId) as HTMLButtonElement).disabled).toBe(
          true,
        );
      });

      view.unmount();
    }
  });

  it("keeps the existing disabled reason and switch button on non-trading-room pages", () => {
    const onNavigateToTradingRoom = vi.fn();
    render(
      <LayoutAdjustmentGlobalDrawer
        isNarrowViewport={false}
        isTradingRoom={false}
        onClose={vi.fn()}
        onNavigateToTradingRoom={onNavigateToTradingRoom}
        selectedWidget={null}
        strategyId={null}
      />,
    );

    const disabledNotice = screen.getByTestId("layout-drawer-disabled-reason");
    expect(disabledNotice.textContent).toContain("版面調整僅適用於「交易操盤室」頁面");
    expect(
      (screen.getByTestId("layout-drawer-open-widget-revision") as HTMLButtonElement).disabled,
    ).toBe(true);

    const switchBtn = screen.getByTestId("layout-drawer-switch-trading-room");
    fireEvent.click(switchBtn);
    expect(onNavigateToTradingRoom).toHaveBeenCalledTimes(1);
    expect(tradingRoomMocks.getTradingRoom).not.toHaveBeenCalled();
  });

  it("surfaces a visible error when quick report request in ServantSessionTasksSection fails instead of failing silently", async () => {
    servantMocks.createServantTraderReport.mockRejectedValueOnce(
      new Error("report_backend_timeout"),
    );

    render(
      <ServantSessionTasksSection
        commandDisabledReason={null}
        commandSubmitting={false}
        onSubmitCommand={vi.fn()}
        tasks={[]}
      />,
    );

    fireEvent.click(screen.getByTestId("servant-drawer-request-report"));

    const errorBanner = await screen.findByTestId("servant-drawer-report-error");
    expect(errorBanner.getAttribute("role")).toBe("alert");
    expect(errorBanner.textContent).toContain("report_backend_timeout");
  });
});
