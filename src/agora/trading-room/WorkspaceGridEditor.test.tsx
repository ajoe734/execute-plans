import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TradingRoomWorkspace } from "@/lib/bff-v1/agora/tradingRoomTypes";
import type { TradingDecisionEvent } from "@/lib/bff-v1/agora/tradingRoom";
import { patchTradingRoomWorkspaceLayout, rollbackTradingRoomWorkspaceVersion } from "@/lib/bff-v1/agora/tradingRoom";
import { makeVegaWidgetSpec } from "@/agora/library/fixtures/libraryContractFixtures";
import { chartSpecPrimaryKind, chartSpecSummary } from "./workspaceChartSpec";
import { PLUGIN_CATALOG } from "@/agora/plugins/catalog";
import { AGORA_WIDGET_CONTRACT_HASHES } from "@/agora/widgets/registry";
import { FACTOR_EVALUATOR_SEMANTICS_VERSION } from "@/agora/widgets/WidgetDataResolver";
import { setAuthProvider } from "@/lib/bff-v1/headers";
import {
  extractWidgetQueryParams,
  resolveRecordPinnedRegistryVersion,
  WorkspaceGridEditor,
} from "./WorkspaceGridEditor";
import { validateTradingRoomWidgetSpec } from "./workspaceValidation";

const V2_CHECKSUM = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV2}` as const;
const V3_CHECKSUM = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV3}` as const;

setAuthProvider({ getToken: () => null, getTenantId: () => "t1", getUserId: () => "u1" });

vi.mock("@/lib/bff-v1/agora/tradingRoom", () => ({
  getTradingRoomPaperBook: vi.fn().mockResolvedValue(null),
  queryTradingData: vi.fn().mockResolvedValue({ widget_type: "x", status: "unavailable", source: "s", as_of: "", cutoff: "", lineage: [], data: {}, unavailable_reason: "DATA_MISSING" }),
  listTradingRoomWorkspaceVersions: vi.fn().mockResolvedValue([
    {
      id: "ver-1",
      userId: "user-1",
      strategyId: "strat-1",
      strategyVersion: "v1.0",
      dashboardVersion: 1,
      generatedBy: "trading_servant",
      previousVersionId: null,
      changeSummary: "Initial version",
      views: [],
      createdAt: "2026-07-14T02:00:00Z",
      status: "active",
      changeLog: {
        changedAt: "2026-07-14T02:00:00Z",
        changedBy: "trading_servant",
        reason: "Initial baseline",
        affectedViews: ["strategy_overview"],
        affectedWidgets: ["widget-1"],
        effectEvaluation: "baseline",
        rollbackAvailable: false,
      },
    },
    {
      id: "ver-0",
      userId: "user-1",
      strategyId: "strat-1",
      strategyVersion: "v1.0",
      dashboardVersion: 0,
      generatedBy: "trading_servant",
      previousVersionId: null,
      changeSummary: "Seed layout",
      views: [],
      createdAt: "2026-07-13T02:00:00Z",
      status: "superseded",
      changeLog: {
        changedAt: "2026-07-13T02:00:00Z",
        changedBy: "trading_servant",
        reason: "Seed layout",
        affectedViews: ["strategy_overview"],
        affectedWidgets: ["widget-1"],
        effectEvaluation: "seed",
        rollbackAvailable: true,
      },
    },
  ]),
  patchTradingRoomWorkspaceLayout: vi.fn().mockImplementation((id, body, options) => {
    return Promise.resolve({
      etag: "new-etag-456",
      workspace: {
        id,
        userId: "user-1",
        strategyId: "strat-1",
        strategyVersion: "v1.0",
        dashboardVersion: 2,
        activeViewId: "strategy_overview",
        status: "active",
        generatedBy: "user_modified",
        createdAt: "2026-07-14T02:00:00Z",
        updatedAt: "2026-07-14T02:30:00Z",
        views: [
          {
            id: "strategy_overview",
            title: "Strategy overview",
            purpose: "overview test",
            order: 1,
            layoutTemplate: "grid",
            widgetCount: 2,
            dataAvailability: "complete",
            widgets: [
              {
                id: "widget-1",
                widgetType: "strategy_status_summary",
                title: "Strategy Status",
                purpose: "status purpose",
                whyIncluded: "why status",
                dataSource: "agora.strategy.summary",
                dataAvailability: "complete",
                query: { filters: {} },
                chartSpec: {
                  spec_version: "1.0",
                  kind: "metric",
                  encodings: {
                    y: { field: "value", type: "quantitative" },
                    label: { field: "label", type: "nominal" },
                  },
                },
                interactions: [],
                placement: { x: 0, y: 0, width: 4, height: 3, minWidth: 2, minHeight: 2 },
                minSize: { width: 2, height: 2 },
                maxSize: { width: 12, height: 8 },
                sensitivity: "user_private",
                visible: true,
              },
            ],
          },
        ],
      },
    });
  }),
  rollbackTradingRoomWorkspaceVersion: vi.fn().mockImplementation((id, versionId) => {
    return Promise.resolve({
      etag: "rollback-etag-789",
      workspace: {
        id,
        userId: "user-1",
        strategyId: "strat-1",
        strategyVersion: "v1.0",
        dashboardVersion: 0,
        activeViewId: "strategy_overview",
        status: "active",
        generatedBy: "trading_servant",
        createdAt: "2026-07-14T02:00:00Z",
        updatedAt: "2026-07-14T02:40:00Z",
        views: [],
      },
    });
  }),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams()],
}));

vi.mock("react-grid-layout", async () => {
  const ReactModule = await import("react");
  return {
    default: ({ children, width }: { children: React.ReactNode; width?: number }) =>
      ReactModule.createElement("div", { "data-grid-width": width, "data-testid": "mock-grid-layout" }, children),
  };
});
vi.mock("react-grid-layout/css/styles.css", () => ({}));
vi.mock("react-resizable/css/styles.css", () => ({}));

vi.mock("echarts-for-react", async () => {
  const ReactModule = await import("react");
  return {
    default: () => ReactModule.createElement("div", { "data-testid": "mock-echarts" }),
  };
});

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

const dummyWorkspace: TradingRoomWorkspace = {
  id: "ws-test-123",
  userId: "user-1",
  strategyId: "strat-1",
  strategyVersion: "v1.0",
  dashboardVersion: 1,
  activeViewId: "strategy_overview",
  status: "active",
  generatedBy: "trading_servant",
  createdAt: "2026-07-14T02:00:00Z",
  updatedAt: "2026-07-14T02:00:00Z",
  views: [
    {
      id: "strategy_overview",
      title: "Strategy overview",
      purpose: "overview test",
      order: 1,
      layoutTemplate: "grid",
      widgetCount: 1,
      dataAvailability: "complete",
      widgets: [
        {
          id: "widget-1",
          widgetType: "strategy_status_summary",
          title: "Strategy Status",
          purpose: "status purpose",
          whyIncluded: "why status",
          dataSource: "agora.strategy.summary",
          dataAvailability: "complete",
          query: { filters: {} },
          chartSpec: {
            spec_version: "1.0",
            kind: "metric",
            encodings: {
              y: { field: "value", type: "quantitative" },
              label: { field: "label", type: "nominal" },
            },
          },
          interactions: [{ kind: "request_widget_revision" }],
          placement: { x: 0, y: 0, width: 4, height: 3, minWidth: 2, minHeight: 2 },
          minSize: { width: 2, height: 2 },
          maxSize: { width: 12, height: 8 },
          sensitivity: "user_private",
          visible: true,
        },
      ],
    },
  ],
};

const mockEvents: TradingDecisionEvent[] = [
  {
    spec_version: "1.0",
    decision_event_id: "evt-001",
    event_kind: "entry",
    origin: "strategy_signal",
    strategy_id: "strat-1",
    strategy_spec_registry_id: "reg-1",
    candidate_ref: "cand-apple",
    subject: { symbol: "AAPL" },
    state: "triggered",
    triggered_at: "2026-07-14T02:05:00Z",
    confidence: { value: 0.92, basis: "model", calibration_state: "calibrated" },
    probability: { target_outcome: "upside", horizon: "20d", value: 0.75 },
    expected_value: { horizon: "20d", unit: "pct_return", gross: 0.08, cost: 0.01, net: 0.07, downside: -0.03 },
    rationale: [],
    risk_notes: [],
    evidence_refs: [],
    invalidation: { conditions: [], current_state: "valid" },
    suggested_action: "enter",
    no_order_route_proof: "agora_decision_support_only",
  },
];

describe("WorkspaceGridEditor component", () => {
  function setViewportWidth(width: number) {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width, writable: true });
    act(() => window.dispatchEvent(new Event("resize")));
  }

  beforeEach(() => {
    setViewportWidth(1280);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders views and control strip with correct reactive states", () => {
    render(
      <WorkspaceGridEditor
        dataCutoff="2026-07-14T02:10:00Z"
        initialEtag="etag-123"
        initialWorkspace={dummyWorkspace}
        riskSummary={{
          state: "normal",
          summary: "Within risk budget",
          alerts: [],
        }}
        strategy={{
          strategy_id: "strat-1",
          strategy_spec_registry_id: "strat-1-registry",
          title: "Winner Branch Test",
          readiness_state: "ready",
          monitoring_state: "monitoring",
          pending_event_counts: { add: 0, entry: 1, exit: 0, reduce: 0, review: 0 },
        }}
      />,
    );

    expect(screen.getByText("Winner Branch Test")).toBeTruthy();
    expect(screen.getByText("ready")).toBeTruthy();
    expect(screen.getByText("資料截止: 2026-07-14T02:10:00Z")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();
  });

  it("renders honest empty state notice when there is no chart data", () => {
    render(
      <WorkspaceGridEditor
        initialEtag="etag-123"
        initialWorkspace={dummyWorkspace}
      />,
    );

    expect(screen.getByTestId("chart-render-notice")).toBeTruthy();
    expect(screen.getByTestId("chart-render-notice").textContent).toContain("AWAITING TELEMETRY");
  });

  it("shows an explicit denied state and never fabricates rows when the data query is denied", async () => {
    const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
    vi.mocked(queryTradingData).mockResolvedValueOnce({ widget_type: "x", status: "unavailable", source: "s", as_of: "", cutoff: "", lineage: [], data: {}, unavailable_reason: "FORBIDDEN" });
    const widget = dummyWorkspace.views[0].widgets[0];
    render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={dummyWorkspace} />);
    await waitFor(() =>
      expect(screen.getByTestId(`workspace-widget-${widget.id}-data-state`).getAttribute("data-state")).toBe("denied"),
    );
    expect(screen.getByTestId("chart-render-notice")).toBeTruthy();
  });

  it("wires events data to widgets correctly", () => {
    const workspaceWithQueue: TradingRoomWorkspace = {
      ...dummyWorkspace,
      views: [
        {
          ...dummyWorkspace.views[0],
          widgets: [
            {
              id: "widget-queue",
              widgetType: "signal_decision_queue",
              title: "Decision Queue",
              purpose: "purpose",
              whyIncluded: "why",
              dataSource: "agora.trading.events",
              dataAvailability: "complete",
              query: { filters: {} },
              chartSpec: {
                spec_version: "1.0",
                kind: "table",
                encodings: {
                  x: { field: "event_id", type: "nominal" },
                  y: { field: "instrument", type: "nominal" },
                  color: { field: "status", type: "nominal" },
                },
              },
              interactions: [],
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

    render(
      <WorkspaceGridEditor
        initialEtag="etag-123"
        initialWorkspace={workspaceWithQueue}
        workspaceEvents={mockEvents}
      />,
    );

    // V11 View A decision queue: entry, add, reduce and exit lanes render
    // together inside the generated view, fed by the live event list.
    const queue = screen.getByTestId("decision-queue-widget");
    expect(queue).toBeTruthy();
    for (const lane of ["entry", "add", "reduce", "exit"]) {
      expect(screen.getByTestId(`decision-queue-lane-${lane}`)).toBeTruthy();
    }
    expect(screen.getByTestId("decision-queue-lane-entry-count").textContent).toBe("1");
    expect(screen.getByTestId("decision-queue-lane-exit-count").textContent).toBe("0");
    const item = screen.getByTestId("decision-queue-item-evt-001");
    expect(item.textContent).toContain("AAPL");
    expect(item.textContent).toContain("已觸發");
    expect(screen.getByTestId("decision-queue-lane-entry").contains(item)).toBe(true);
    for (const button of Array.from(queue.querySelectorAll("button"))) {
      expect(button.textContent ?? "").not.toMatch(/下單|送單|order/i);
    }
  });

  it("re-renders the in-view decision queue when the live event feed changes", () => {
    const queueWorkspace: TradingRoomWorkspace = {
      ...dummyWorkspace,
      views: [{
        ...dummyWorkspace.views[0],
        widgets: [{
          ...dummyWorkspace.views[0].widgets[0],
          id: "widget-queue",
          widgetType: "signal_decision_queue",
          dataSource: "agora.trading.events",
          dataAvailability: "complete",
          chartSpec: {
            spec_version: "1.0",
            kind: "table",
            encodings: {
              x: { field: "event_id", type: "nominal" },
              y: { field: "instrument", type: "nominal" },
              color: { field: "status", type: "nominal" },
            },
          },
        }],
      }],
    };
    const { rerender } = render(
      <WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={queueWorkspace} streamMode="live" workspaceEvents={[]} />,
    );
    expect(screen.getByTestId("decision-queue-widget").getAttribute("data-stream-mode")).toBe("live");
    expect(screen.getByTestId("decision-queue-lane-entry-count").textContent).toBe("0");
    rerender(
      <WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={queueWorkspace} streamMode="live" workspaceEvents={mockEvents} />,
    );
    expect(screen.getByTestId("decision-queue-lane-entry-count").textContent).toBe("1");
    expect(screen.getByTestId("decision-queue-item-evt-001")).toBeTruthy();
  });

  it("renders the position_action_queue widget natively in the desk grid, passes validation, and shows the desk title", async () => {
    setViewportWidth(1280);
    render(<WorkspaceGridEditor initialEtag='"desk-etag-1"' initialWorkspace={DESK_WORKSPACE} positionSummaries={[]} />);

    const widget = DESK_WORKSPACE.views[0].widgets[0];
    expect(validateTradingRoomWidgetSpec(widget, DESK_WORKSPACE).ok).toBe(true);
    const card = screen.getByTestId("workspace-widget-desk_position_action_queue");
    expect(within(card).getByTestId("position-action-queue-widget")).toBeTruthy();
    expect(within(card).getByTestId("paper-book-no-order-action")).toBeTruthy();
    // Native renderer: no chart renderer, no data resolver query for this widget.
    expect(within(card).queryByTestId("chart-render-notice")).toBeNull();
    const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
    expect(queryTradingData).not.toHaveBeenCalled();
    // Desk workspace has no strategy: no raw "__desk__" id, no version chip, no switch-strategy button.
    expect(screen.queryByText("__desk__")).toBeNull();
    expect(screen.getByRole("heading", { name: "交易操盤室" })).toBeTruthy();
    expect(screen.queryByTestId("workspace-switch-strategy")).toBeNull();
  });

  it("hides then restores the holdings widget on the desk workspace using the lookup ETag as If-Match", async () => {
    setViewportWidth(1280);
    render(<WorkspaceGridEditor initialEtag='"desk-etag-1"' initialWorkspace={DESK_WORKSPACE} positionSummaries={[]} />);

    fireEvent.click(screen.getByTestId("workspace-edit-mode-toggle"));
    fireEvent.click(screen.getByTestId("workspace-widget-menu-desk_position_action_queue"));
    fireEvent.click(within(screen.getByTestId("workspace-widget-menu-panel-desk_position_action_queue")).getByText("移除 Widget"));
    expect(screen.queryByTestId("workspace-widget-desk_position_action_queue")).toBeNull();
    fireEvent.click(screen.getByTestId("workspace-restore-widget-desk_position_action_queue"));
    expect(screen.getByTestId("workspace-widget-desk_position_action_queue")).toBeTruthy();

    fireEvent.click(screen.getByTestId("workspace-save-layout"));
    await waitFor(() => {
      expect(patchTradingRoomWorkspaceLayout).toHaveBeenCalledWith(
        "trw_desk_0123456789abcdef",
        {
          operations: [
            { kind: "remove_widget", widgetId: "desk_position_action_queue", payload: {} },
            { kind: "add_registered_widget", payload: { widgetId: "desk_position_action_queue" } },
          ],
        },
        expect.objectContaining({ ifMatch: '"desk-etag-1"' }),
      );
    });
  });

  it("sizes the grid from its container and follows resizes without queuing a layout edit", () => {
    setViewportWidth(1280);
    let containerWidth = 1250;
    const observers: Array<() => void> = [];
    const clientWidth = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => containerWidth);
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { observers.push(callback); }
      observe() {}
      disconnect() {}
    });
    try {
      render(<WorkspaceGridEditor initialEditMode initialEtag='"desk-etag-1"' initialWorkspace={DESK_WORKSPACE} positionSummaries={[]} />);
      const grid = () => screen.getByTestId("mock-grid-layout").getAttribute("data-grid-width");
      // Wider than the page would be the 1320 px the grid used to be fixed to.
      expect(grid()).toBe("1250");
      containerWidth = 853;
      act(() => observers.forEach((notify) => notify()));
      expect(grid()).toBe("853");
      // Never narrower than 12 usable columns.
      containerWidth = 400;
      act(() => observers.forEach((notify) => notify()));
      expect(grid()).toBe(String(12 * 48 + 13 * 12));
      expect(screen.getByTestId("workspace-grid-drop-surface").style.minWidth).toBe("0");
      expect(screen.queryByTestId("workspace-unsaved-bar")).toBeNull();
      expect(patchTradingRoomWorkspaceLayout).not.toHaveBeenCalled();
    } finally {
      clientWidth.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("selecting a widget fills a reserved slot and does not change the structure above the grid", () => {
    setViewportWidth(1280);
    render(<WorkspaceGridEditor initialEditMode initialEtag='"desk-etag-1"' initialWorkspace={DESK_WORKSPACE} positionSummaries={[]} />);
    const slot = screen.getByTestId("workspace-selected-widget-slot");
    const parentChildren = Array.from(slot.parentElement!.parentElement!.children);
    expect(slot.style.height).toBe("28px");
    expect(screen.queryByTestId("workspace-selected-widget")).toBeNull();
    fireEvent.mouseDown(screen.getByTestId("workspace-widget-menu-desk_position_action_queue"));
    expect(within(slot).getByTestId("workspace-selected-widget")).toBeTruthy();
    expect(screen.getByTestId("workspace-selected-widget-slot")).toBe(slot);
    expect(Array.from(slot.parentElement!.parentElement!.children)).toEqual(parentChildren);
  });

  it("below 900px selection keeps its own row and no reserved slot is added", () => {
    setViewportWidth(500);
    render(<WorkspaceGridEditor initialEditMode initialEtag='"desk-etag-1"' initialWorkspace={DESK_WORKSPACE} positionSummaries={[]} />);
    expect(screen.queryByTestId("workspace-selected-widget-slot")).toBeNull();
    fireEvent.mouseDown(screen.getByTestId("workspace-widget-desk_position_action_queue"));
    expect(screen.getByTestId("workspace-selected-widget")).toBeTruthy();
  });

  it("keeps the holdings widget reachable in the stacked layout below 900px", () => {
    setViewportWidth(800);
    render(<WorkspaceGridEditor initialEtag='"desk-etag-1"' initialWorkspace={DESK_WORKSPACE} positionSummaries={[]} />);

    expect(screen.getByTestId("workspace-grid-stacked")).toBeTruthy();
    expect(within(screen.getByTestId("workspace-grid-stacked")).getByTestId("position-action-queue-widget")).toBeTruthy();
  });

  it("does not render a hidden holdings widget (visible=false) but lists it for restore in edit mode", () => {
    setViewportWidth(1280);
    const hidden = {
      ...DESK_WORKSPACE,
      views: [{ ...DESK_WORKSPACE.views[0], widgets: [{ ...DESK_WORKSPACE.views[0].widgets[0], visible: false }] }],
    } as TradingRoomWorkspace;
    render(<WorkspaceGridEditor initialEtag='"desk-etag-2"' initialWorkspace={hidden} initialEditMode positionSummaries={[]} />);
    expect(screen.queryByTestId("workspace-widget-desk_position_action_queue")).toBeNull();
    expect(screen.getByTestId("workspace-restore-widget-desk_position_action_queue")).toBeTruthy();
  });

  it("projects widgets as ordered stacked cards below 900px without changing desktop coordinates", () => {
    setViewportWidth(800);
    render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={dummyWorkspace} />);

    expect(screen.getByTestId("workspace-grid-stacked")).toBeTruthy();
    expect(screen.queryByTestId("mock-grid-layout")).toBeNull();
  });

  it("keeps the draggable grid at and above the 900px breakpoint", () => {
    setViewportWidth(1280);
    render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={dummyWorkspace} />);

    expect(screen.getByTestId("mock-grid-layout")).toBeTruthy();
    expect(screen.queryByTestId("workspace-stacked-view")).toBeNull();
  });

  it("asks the trader to pick a widget when the header ask-servant button has no selection", () => {
    render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={dummyWorkspace} />);
    fireEvent.click(screen.getByTestId("workspace-header-ask-servant"));

    expect(screen.getByTestId("workspace-error").textContent).toBe(
      "請先點選要交代僕人修改的元件，再按「交代僕人」。",
    );
    expect(screen.queryByTestId("workspace-widget-revision-drawer")).toBeNull();
  });

  it("opens the revision drawer for the selected widget from the header ask-servant button", async () => {
    render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={dummyWorkspace} />);
    fireEvent.click(screen.getByTestId("workspace-edit-mode-toggle"));
    fireEvent.click(screen.getByTestId("workspace-widget-widget-1"));
    expect(screen.getByTestId("workspace-selected-widget").textContent).toContain("Strategy Status");
    expect(screen.queryByTestId("workspace-widget-revision-drawer")).toBeNull();
    fireEvent.click(screen.getByTestId("workspace-edit-mode-toggle"));

    fireEvent.click(screen.getByTestId("workspace-header-ask-servant"));

    expect(await screen.findByTestId("workspace-widget-revision-drawer")).toBeTruthy();
    expect(screen.getByText("交代僕人修改 Widget")).toBeTruthy();
    expect(screen.getByTestId("workspace-widget-revision-drawer").textContent).toContain("widget-1");
  });

  it("opens directly in edit mode with zh-TW edit, version and rollback labels", () => {
    render(<WorkspaceGridEditor initialEditMode initialEtag="etag-123" initialWorkspace={dummyWorkspace} />);

    expect(screen.getByTestId("workspace-edit-mode-toggle").textContent).toBe("完成調整");
    expect(screen.getByTestId("workspace-edit-toolbar")).toBeTruthy();
    expect(screen.getByTestId("workspace-header-version-history").textContent).toBe("版本紀錄");
    expect(screen.getByTestId("workspace-header-ask-servant").textContent).toBe("交代僕人");
  });

  it("opens the widget library dialog in edit mode and adds a registered widget", async () => {
    render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={dummyWorkspace} />);
    fireEvent.click(screen.getByTestId("workspace-edit-mode-toggle"));

    const addBtn = screen.getByTestId("workspace-add-widget-button");
    fireEvent.click(addBtn);

    const library = await screen.findByTestId("workspace-add-widget-library");
    expect(library).toBeTruthy();

    const addRegimeProb = screen.getByTestId("workspace-add-widget-regime_probability");
    fireEvent.click(addRegimeProb);

    expect(screen.getByTestId("workspace-save-layout")).toBeTruthy();
    expect((screen.getByTestId("workspace-save-layout") as HTMLButtonElement).disabled).toBe(false);
  });

  it("saves modified layout as new version calling patchTradingRoomWorkspaceLayout", async () => {
    const onWorkspaceChange = vi.fn();
    render(
      <WorkspaceGridEditor
        initialEtag="etag-123"
        initialWorkspace={dummyWorkspace}
        onWorkspaceChange={onWorkspaceChange}
      />,
    );

    fireEvent.click(screen.getByTestId("workspace-edit-mode-toggle"));
    fireEvent.click(screen.getByTestId("workspace-add-widget-button"));
    const addRegimeProb = await screen.findByTestId("workspace-add-widget-regime_probability");
    fireEvent.click(addRegimeProb);

    const saveBtn = screen.getByTestId("workspace-save-layout");
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(patchTradingRoomWorkspaceLayout).toHaveBeenCalledWith(
        "ws-test-123",
        expect.objectContaining({ operations: expect.any(Array) }),
        expect.objectContaining({ ifMatch: "etag-123" }),
      );
    });

    expect(onWorkspaceChange).toHaveBeenCalled();
  });

  it("handles rollback calling rollbackTradingRoomWorkspaceVersion", async () => {
    const onWorkspaceChange = vi.fn();
    render(
      <WorkspaceGridEditor
        initialEtag="etag-123"
        initialWorkspace={dummyWorkspace}
        onWorkspaceChange={onWorkspaceChange}
      />,
    );

    const rollbackBtn = await screen.findByTestId("workspace-rollback-ver-0");
    fireEvent.click(rollbackBtn);

    await waitFor(() => {
      expect(rollbackTradingRoomWorkspaceVersion).toHaveBeenCalledWith(
        "ws-test-123",
        "ver-0",
        expect.objectContaining({ reason: "rollback to dashboard version 0" }),
        expect.objectContaining({ ifMatch: "etag-123" }),
      );
    });

    expect(onWorkspaceChange).toHaveBeenCalled();
  });

  it("forwards canonical Data V2 query and record-pinned registryVersion/checksum to queryTradingData", async () => {
    const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
    vi.mocked(queryTradingData).mockClear();
    vi.mocked(queryTradingData).mockResolvedValueOnce({
      widget_type: "candidate_ranking_table",
      status: "ok",
      source: "agora.candidate.members",
      as_of: "2026-12-08T00:00:00Z",
      cutoff: "2026-12-08T00:00:00Z",
      lineage: [],
      data: { candidates: [{ candidate_id: "cand-1", score: 0.91 }] },
      unavailable_reason: null,
    });

    const pinnedWorkspace: TradingRoomWorkspace = {
      ...dummyWorkspace,
      views: [
        {
          ...dummyWorkspace.views[0],
          widgets: [
            {
              ...dummyWorkspace.views[0].widgets[0],
              id: "widget-pinned-v2",
              widgetType: "candidate_ranking_table",
              dataSource: "agora.candidate.members",
              chartSpec: {
                spec_version: "1.0",
                kind: "table",
                encodings: {
                  x: { field: "candidate_id", type: "nominal" },
                  y: { field: "score", type: "quantitative" },
                },
              },
              query: {
                filters: { strategy_id: "strat-1", sector: "semiconductor", min_score: 0.7 },
                limit: 50,
                window: "30d",
                sort: { score: "desc" },
              },
              registry_version: "widget_registry.v2",
            } as TradingRoomWorkspace["views"][number]["widgets"][number],
          ],
        },
      ],
    };

    render(
      <WorkspaceGridEditor
        dataCutoff="2026-12-08T00:00:00Z"
        initialEtag="etag-123"
        initialWorkspace={pinnedWorkspace}
      />,
    );

    await waitFor(() => expect(queryTradingData).toHaveBeenCalledTimes(1));
    expect(vi.mocked(queryTradingData).mock.calls[0][0]).toEqual({
      request_version: "2.0",
      widget_type: "candidate_ranking_table",
      data_source_id: "agora.candidate.members",
      query: {
        strategy_id: "strat-1",
        limit: 50,
      },
      registry_version: "widget_registry.v2",
      registry_checksum: V2_CHECKSUM,
      cutoff: "2026-12-08T00:00:00Z",
    });
  });

  it("extracts factor_series Data V2 params with evaluator_semantics_version and resolves record-pinned registryVersion", () => {
    const baseWidget = dummyWorkspace.views[0].widgets[0];
    const factorWidget = {
      ...baseWidget,
      widgetType: "factor_series",
      dataSource: "agora.factor.series",
      query: {
        filters: {
          strategy_id: "strat-1",
          rule_ref: "rule-mom-1",
          rule_digest: "sha256:abc",
          dataset_ref: "tw_price_daily",
          instrument: "2330.TW",
          frequency: "1d",
          window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
        },
        limit: 250,
        sort: { ts: "asc" as const },
      },
      dependency_pins: { registry: { version: "widget_registry.v3" } },
    } as typeof baseWidget;

    expect(extractWidgetQueryParams(factorWidget)).toEqual({
      rule_ref: "rule-mom-1",
      rule_digest: "sha256:abc",
      evaluator_semantics_version: FACTOR_EVALUATOR_SEMANTICS_VERSION,
      dataset_ref: "tw_price_daily",
      instrument: "2330.TW",
      frequency: "1d",
      window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
    });
    expect(resolveRecordPinnedRegistryVersion(factorWidget, dummyWorkspace)).toBe("widget_registry.v3");
    expect(resolveRecordPinnedRegistryVersion(baseWidget, dummyWorkspace)).toBe("widget_registry.v1");
  });

  it("fails closed at validation with zh-TW localized reason when pinned registry version is unsupported without querying BFF (FE-1.3)", async () => {
    const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
    vi.mocked(queryTradingData).mockClear();

    const unsupportedPinWorkspace: TradingRoomWorkspace = {
      ...dummyWorkspace,
      views: [
        {
          ...dummyWorkspace.views[0],
          widgets: [
            {
              ...dummyWorkspace.views[0].widgets[0],
              id: "widget-bad-pin",
              registry_version: "latest",
            } as TradingRoomWorkspace["views"][number]["widgets"][number],
          ],
        },
      ],
    };

    render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={unsupportedPinWorkspace} />);
    const validationNode = await screen.findByTestId("workspace-widget-widget-bad-pin-validation");
    expect(validationNode.getAttribute("data-validation-code")).toBe("REGISTRY_VERSION_UNSUPPORTED");
    expect(validationNode.textContent).toContain("註冊表版本不受支援");
    expect(validationNode.textContent).not.toContain("REGISTRY_VERSION_UNSUPPORTED");
    expect(queryTradingData).not.toHaveBeenCalled();
  });
});

describe("resolveWidgetPluginPin", () => {
  it("returns the pin only for render_mode=plugin records", async () => {
    const { resolveWidgetPluginPin } = await import("./WorkspaceGridEditor");
    const pin = { plugin_id: "p", plugin_version: "1.0.0", artifact_digest: `sha256:${"a".repeat(64)}`, host_api_version: "1.0.0" };
    expect(resolveWidgetPluginPin({ widgetType: "x" } as never)).toBeNull();
    expect(resolveWidgetPluginPin({ render_mode: "chart_spec", plugin: pin } as never)).toBeNull();
    expect(resolveWidgetPluginPin({ render_mode: "plugin", plugin: pin } as never)).toEqual({ renderMode: "plugin", plugin: pin });
    expect(resolveWidgetPluginPin({ render_mode: "plugin" } as never)).toEqual({ renderMode: "plugin", plugin: null });
  });

  describe("FE-1 & FE-2 direction-contract and plugin-authority probes", () => {
    const e = PLUGIN_CATALOG.plugins[1];
    const pin = {
      plugin_id: e.plugin_id,
      plugin_version: e.plugin_version,
      artifact_digest: e.artifact_digest,
      host_api_version: e.host_api_version,
    };

    it("rejects candidate_funnel with unapproved plugin config as RENDERER_MISMATCH without mounting plugin or querying BFF (FE-2.1)", async () => {
      const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
      vi.mocked(queryTradingData).mockClear();

      const unapprovedPluginWidget = {
        ...dummyWorkspace.views[0].widgets[0],
        id: "widget-unapproved-plugin",
        widgetType: "candidate_funnel",
        dataSource: "agora.candidate.members",
        registry_version: "widget_registry.v2",
        registry_checksum: V2_CHECKSUM,
        render_mode: "plugin" as const,
        plugin: pin,
        chartSpec: {
          spec_version: "1.0" as const,
          kind: "bar" as const,
          encodings: {
            x: { field: "status", type: "nominal" as const },
            y: { field: "count", type: "quantitative" as const },
          },
        },
      };

      expect(validateTradingRoomWidgetSpec(unapprovedPluginWidget)).toMatchObject({
        ok: false,
        code: "RENDERER_MISMATCH",
      });
      // Stray plugin config on render_mode="chart_spec" is also rejected with RENDERER_MISMATCH.
      expect(
        validateTradingRoomWidgetSpec({
          ...unapprovedPluginWidget,
          render_mode: "chart_spec",
        }),
      ).toMatchObject({
        ok: false,
        code: "RENDERER_MISMATCH",
      });

      const pluginWorkspace: TradingRoomWorkspace = {
        ...dummyWorkspace,
        views: [{ ...dummyWorkspace.views[0], widgets: [unapprovedPluginWidget] }],
      };
      render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={pluginWorkspace} />);
      const validationNode = await screen.findByTestId("workspace-widget-widget-unapproved-plugin-validation");
      expect(validationNode.getAttribute("data-validation-code")).toBe("RENDERER_MISMATCH");
      expect(screen.queryByTestId("plugin-widget-host")).toBeNull();
      expect(queryTradingData).not.toHaveBeenCalled();
    });

    it("admits factor_series pinned to widget_registry.v3, sends Data V2, and reaches renderer while rejecting v2 pin (FE-1.1)", async () => {
      const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
      vi.mocked(queryTradingData).mockClear();
      vi.mocked(queryTradingData).mockResolvedValueOnce({
        widget_type: "factor_series",
        status: "ok",
        source: "agora.factor.series",
        as_of: "2026-12-08T00:00:00Z",
        cutoff: "2026-12-08T00:00:00Z",
        lineage: [],
        data: {
          points: [
            { timestamp: "2026-11-02T05:30:00Z", value: null, validity_reason: "insufficient_history" },
            { timestamp: "2026-11-03T05:30:00Z", value: 1.42, validity_reason: null },
          ],
        },
        unavailable_reason: null,
      });

      const factorWidget = {
        ...dummyWorkspace.views[0].widgets[0],
        id: "widget-factor-v3",
        widgetType: "factor_series",
        title: "Momentum Factor",
        dataSource: "agora.factor.series",
        registry_version: "widget_registry.v3",
        registry_checksum: V3_CHECKSUM,
        chartSpec: {
          spec_version: "2.0" as const,
          chart: {
            node_type: "leaf" as const,
            node_id: "root",
            kind: "line" as const,
            encodings: {
              x: { field: "timestamp", type: "temporal" as const },
              y: { field: "value", type: "quantitative" as const },
            },
          },
        },
        query: {
          filters: {
            rule_ref: "rule-mom-1",
            rule_digest: "sha256:aaa111",
            dataset_ref: "tw_price_daily",
            instrument: "2330.TW",
            frequency: "1d",
            window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
          },
        },
        interactions: [],
        sensitivity: "user_private" as const,
      };

      expect(validateTradingRoomWidgetSpec(factorWidget)).toMatchObject({
        ok: true,
        registryVersion: "widget_registry.v3",
        registryChecksum: V3_CHECKSUM,
      });
      // Same factor_series pinned to v2 MUST fail closed as UNKNOWN_WIDGET_TYPE.
      expect(
        validateTradingRoomWidgetSpec({
          ...factorWidget,
          registry_version: "widget_registry.v2",
          registry_checksum: V2_CHECKSUM,
        }),
      ).toMatchObject({
        ok: false,
        code: "UNKNOWN_WIDGET_TYPE",
      });

      const factorWorkspace: TradingRoomWorkspace = {
        ...dummyWorkspace,
        views: [{ ...dummyWorkspace.views[0], widgets: [factorWidget] }],
      };
      render(
        <WorkspaceGridEditor
          dataCutoff="2026-12-08T00:00:00Z"
          initialEtag="etag-123"
          initialWorkspace={factorWorkspace}
        />,
      );

      await waitFor(() => expect(queryTradingData).toHaveBeenCalledTimes(1));
      expect(vi.mocked(queryTradingData).mock.calls[0][0]).toEqual({
        request_version: "2.0",
        widget_type: "factor_series",
        data_source_id: "agora.factor.series",
        query: {
          rule_ref: "rule-mom-1",
          rule_digest: "sha256:aaa111",
          evaluator_semantics_version: FACTOR_EVALUATOR_SEMANTICS_VERSION,
          dataset_ref: "tw_price_daily",
          instrument: "2330.TW",
          frequency: "1d",
          window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
        },
        registry_version: "widget_registry.v3",
        registry_checksum: V3_CHECKSUM,
        cutoff: "2026-12-08T00:00:00Z",
      });
      expect(await screen.findByTestId("chart-renderer-echarts")).toBeTruthy();
      expect(screen.queryByTestId("workspace-widget-widget-factor-v3-validation")).toBeNull();
    });

    it("rejects bad 2.2 records before data access without inheriting missing pins", async () => {
      const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
      vi.mocked(queryTradingData).mockClear();
      const widget = makeVegaWidgetSpec();
      const context = { ...dummyWorkspace, registryVersion: "widget_registry.v3", registryChecksum: V3_CHECKSUM };
      const pins = widget.dependency_pins;
      expect(chartSpecPrimaryKind(widget.chartSpec)).toBeNull();
      expect(chartSpecSummary(widget.chartSpec)).toBe("layer(line+area)");
      const invalid = [
        { specVersion: "2.1" },
        { specVersion: "9.9", spec_version: "9.9" },
        { registryVersion: "widget_registry.v4" },
        { registryChecksum: undefined, registry_checksum: undefined },
        { registryVersion: undefined, registry_version: undefined },
        { dependencyPins: undefined, dependency_pins: undefined },
        { dependencyPins: { registry: pins.registry } },
        { dependency_pins: { ...pins, vega: { ...pins.vega, vega: "latest" } } },
        { rendererAdapter: "echarts" },
        { chartSpec: { ...widget.chartSpec, spec_version: "2.0" } },
        { chartSpec: { ...widget.chartSpec, spec_version: "2.9" } },
      ].map((patch, n) => JSON.parse(JSON.stringify({ ...widget, ...patch, id: "invalid-" + n })));
      for (const record of invalid) {
        expect(validateTradingRoomWidgetSpec(record, context).ok).toBe(false);
      }
      render(<WorkspaceGridEditor initialEtag="etag" initialWorkspace={{
        ...context, views: [{ ...context.views[0], widgets: invalid }],
      }} />);
      expect(screen.getAllByTestId(/workspace-widget-invalid-.*-validation/)).toHaveLength(invalid.length);
      expect(queryTradingData).not.toHaveBeenCalled();
    });

    it("admits Registry-approved Vega layer composition without top-level .kind and reaches VegaLiteChartAdapter (FE-1.2)", async () => {
      const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
      vi.mocked(queryTradingData).mockClear();
      vi.mocked(queryTradingData).mockResolvedValueOnce({
        widget_type: "branch_flow_price_overlay",
        status: "ok",
        source: "winner_branch.branch_flow_daily",
        as_of: "2026-12-08T00:00:00Z",
        cutoff: "2026-12-08T00:00:00Z",
        lineage: [],
        data: {
          records: [
            { trade_date: "2026-12-06T00:00:00Z", close: 100, cumulative_net_value: 15 },
            { trade_date: "2026-12-07T00:00:00Z", close: 104, cumulative_net_value: 28 },
          ],
        },
        unavailable_reason: null,
      });

      const vegaLayerWidget = {
        ...dummyWorkspace.views[0].widgets[0],
        id: "widget-vega-layer",
        widgetType: "branch_flow_price_overlay",
        title: "Branch Flow Price Overlay",
        dataSource: "winner_branch.branch_flow_daily",
        registry_version: "widget_registry.v2",
        registry_checksum: V2_CHECKSUM,
        renderer_adapter: "vega_lite" as const,
        chartSpec: {
          spec_version: "2.0" as const,
          chart: {
            node_type: "layer" as const,
            node_id: "root",
            children: [
              {
                node_type: "leaf" as const,
                node_id: "price_line",
                kind: "line" as const,
                encodings: {
                  x: { field: "trade_date", type: "temporal" as const },
                  y: { field: "close", type: "quantitative" as const },
                },
              },
              {
                node_type: "leaf" as const,
                node_id: "flow_area",
                kind: "area" as const,
                encodings: {
                  x: { field: "trade_date", type: "temporal" as const },
                  y: { field: "cumulative_net_value", type: "quantitative" as const },
                },
              },
            ],
          },
        },
        interactions: [],
        sensitivity: "user_private" as const,
      };

      expect(validateTradingRoomWidgetSpec(vegaLayerWidget)).toMatchObject({
        ok: true,
        registryVersion: "widget_registry.v2",
      });
      // Unapproved layer composition on candidate_funnel must fail closed with COMPOSITION_NOT_ALLOWED.
      expect(
        validateTradingRoomWidgetSpec({
          ...vegaLayerWidget,
          widgetType: "candidate_funnel",
          dataSource: "agora.candidate.members",
          renderer_adapter: undefined,
        }),
      ).toMatchObject({
        ok: false,
        code: "COMPOSITION_NOT_ALLOWED",
      });

      const vegaWorkspace: TradingRoomWorkspace = {
        ...dummyWorkspace,
        views: [{ ...dummyWorkspace.views[0], widgets: [vegaLayerWidget] }],
      };
      render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={vegaWorkspace} />);

      await waitFor(() => expect(queryTradingData).toHaveBeenCalledTimes(1));
      await waitFor(
        () => {
          expect(screen.getByTestId("chart-renderer-vega-lite")).toBeTruthy();
        },
        { timeout: 10000 },
      );
      expect(screen.queryByTestId("workspace-widget-widget-vega-layer-validation")).toBeNull();
    });

    it("fails closed on registry checksum mismatch and maps DATASET_NOT_ENTITLED to denied state in card (FE-1.3 / FE-2.4)", async () => {
      const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
      vi.mocked(queryTradingData).mockClear();

      const badChecksumWidget = {
        ...dummyWorkspace.views[0].widgets[0],
        id: "widget-bad-checksum",
        registry_version: "widget_registry.v3",
        registry_checksum: `sha256:${"0".repeat(64)}`,
      };
      render(
        <WorkspaceGridEditor
          initialEtag="etag-123"
          initialWorkspace={{
            ...dummyWorkspace,
            views: [{ ...dummyWorkspace.views[0], widgets: [badChecksumWidget] }],
          }}
        />,
      );
      const valNode = await screen.findByTestId("workspace-widget-widget-bad-checksum-validation");
      expect(valNode.getAttribute("data-validation-code")).toBe("REGISTRY_CHECKSUM_MISMATCH");
      expect(queryTradingData).not.toHaveBeenCalled();

      cleanup();
      vi.mocked(queryTradingData).mockResolvedValueOnce({
        widget_type: "factor_series",
        status: "denied",
        source: "agora.factor.series",
        as_of: "2026-12-08T00:00:00Z",
        cutoff: "2026-12-08T00:00:00Z",
        lineage: [],
        data: {},
        unavailable_reason: "DATASET_NOT_ENTITLED",
      });
      const entitledFactorWorkspace: TradingRoomWorkspace = {
        ...dummyWorkspace,
        views: [
          {
            ...dummyWorkspace.views[0],
            widgets: [
              {
                ...dummyWorkspace.views[0].widgets[0],
                id: "widget-factor-denied",
                widgetType: "factor_series",
                dataSource: "agora.factor.series",
                registry_version: "widget_registry.v3",
                registry_checksum: V3_CHECKSUM,
                chartSpec: {
                  spec_version: "1.0",
                  kind: "line",
                  encodings: {
                    x: { field: "timestamp", type: "temporal" },
                    y: { field: "value", type: "quantitative" },
                  },
                },
                interactions: [],
              },
            ],
          },
        ],
      };
      render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={entitledFactorWorkspace} />);
      await waitFor(() =>
        expect(
          screen.getByTestId("workspace-widget-widget-factor-denied-data-state").getAttribute("data-state"),
        ).toBe("denied"),
      );
    });
  });

  describe("Library toolbar and save/browse integration (WP-8 FE)", () => {
    it("opens the Library modal from the workspace header and opens Save Workspace Template dialog", async () => {
      render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={dummyWorkspace} />);
      fireEvent.click(screen.getByTestId("workspace-open-library"));
      expect(await screen.findByTestId("workspace-library-modal")).toBeTruthy();
      fireEvent.click(screen.getByTestId("library-browser-close-btn"));
      expect(screen.queryByTestId("workspace-library-modal")).toBeNull();

      fireEvent.click(screen.getByTestId("workspace-save-template"));
      expect(await screen.findByTestId("library-save-publish-dialog")).toBeTruthy();
      fireEvent.click(screen.getByTestId("library-save-publish-close"));
      expect(screen.queryByTestId("library-save-publish-dialog")).toBeNull();
    });
  });
});

describe("pluginInteractionToSelection (plugin interaction -> Workspace action)", () => {
  const declared = { id: "w-plug", interactions: [{ kind: "filter_workspace", args: { group_id: "grp1", fields: ["stage"] } }] } as never;
  const ev = (over: Record<string, unknown> = {}) =>
    ({ event_version: "1.0", kind: "filter_workspace", params: { fields: ["stage"], values: ["screened"] }, ...over }) as never;

  it("maps a canonical filter_workspace event to a selection in the widget's declared group", async () => {
    const { pluginInteractionToSelection } = await import("./WorkspaceGridEditor");
    expect(pluginInteractionToSelection(declared, ev())).toEqual({
      type: "selection.changed",
      sourceWidgetId: "w-plug",
      groupId: "grp1",
      selectionId: "plugin:w-plug",
      selectionType: "point",
      revision: 0,
      fields: ["stage"],
      value: { stage: ["screened"] },
    });
    expect(pluginInteractionToSelection(declared, ev({ params: { fields: ["stage"], values: [] } }))).toMatchObject({
      type: "selection.cleared",
      value: null,
    });
  });

  it("ignores retired {type,payload}, wrong versions, undeclared interactions, plugin-chosen groups and bad params", async () => {
    const { pluginInteractionToSelection } = await import("./WorkspaceGridEditor");
    expect(pluginInteractionToSelection(declared, { type: "filter_workspace", payload: { stage: "x" } } as never)).toBeNull();
    expect(pluginInteractionToSelection(declared, ev({ event_version: "0.9" }))).toBeNull();
    expect(pluginInteractionToSelection(declared, ev({ kind: "send_to_shadow" }))).toBeNull();
    expect(pluginInteractionToSelection({ id: "w", interactions: [] } as never, ev())).toBeNull();
    expect(pluginInteractionToSelection(declared, ev({ params: { group_id: "evil", fields: [], values: ["a"] } }))).toBeNull();
    expect(pluginInteractionToSelection(declared, ev({ params: { fields: ["a", "b", "c", "d", "e"], values: ["a"] } }))).toBeNull();
    const out = pluginInteractionToSelection(declared, ev({ params: { group_id: "evil", fields: ["stage"], values: ["a"] } }));
    expect(out?.groupId).toBe("grp1");
  });
});
