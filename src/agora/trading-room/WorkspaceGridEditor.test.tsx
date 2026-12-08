import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TradingRoomWorkspace } from "@/lib/bff-v1/agora/tradingRoomTypes";
import type { TradingDecisionEvent } from "@/lib/bff-v1/agora/tradingRoom";
import { patchTradingRoomWorkspaceLayout, rollbackTradingRoomWorkspaceVersion } from "@/lib/bff-v1/agora/tradingRoom";
import { PLUGIN_CATALOG } from "@/agora/plugins/catalog";
import { setAuthProvider } from "@/lib/bff-v1/headers";
import {
  extractWidgetQueryParams,
  resolveRecordPinnedRegistryVersion,
  WorkspaceGridEditor,
} from "./WorkspaceGridEditor";

setAuthProvider({ getToken: () => null, getTenantId: () => "t1", getUserId: () => "u1" });

vi.mock("@/lib/bff-v1/agora/tradingRoom", () => ({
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
    default: ({ children }: { children: React.ReactNode }) =>
      ReactModule.createElement("div", { "data-testid": "mock-grid-layout" }, children),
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

  it("forwards full widget query params and record-pinned registryVersion to queryTradingData", async () => {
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
      tenant_id: "t1",
      user_id: "u1",
      widget_type: "candidate_ranking_table",
      cutoff: "2026-12-08T00:00:00Z",
      params: {
        strategy_id: "strat-1",
        sector: "semiconductor",
        min_score: 0.7,
        limit: 50,
        window: "30d",
        sort: { score: "desc" },
      },
    });
  });

  it("extracts factor_series params cleanly and resolves record-pinned registryVersion without defaulting to latest", () => {
    const baseWidget = dummyWorkspace.views[0].widgets[0];
    const factorWidget = {
      ...baseWidget,
      widgetType: "factor_series",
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
      dependency_pins: { registry: { version: "widget_registry.v2" } },
    } as typeof baseWidget;

    expect(extractWidgetQueryParams(factorWidget)).toEqual({
      rule_ref: "rule-mom-1",
      rule_digest: "sha256:abc",
      dataset_ref: "tw_price_daily",
      instrument: "2330.TW",
      frequency: "1d",
      window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
    });
    expect(resolveRecordPinnedRegistryVersion(factorWidget, dummyWorkspace)).toBe("widget_registry.v2");
    expect(resolveRecordPinnedRegistryVersion(baseWidget, dummyWorkspace)).toBe("widget_registry.v1");
  });

  it("displays zh-TW localized reason when pinned registry version is unsupported without querying BFF", async () => {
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
    const stateNode = await screen.findByTestId("workspace-widget-widget-bad-pin-data-state");
    expect(stateNode.getAttribute("data-state")).toBe("unavailable");
    expect(stateNode.textContent).toContain("註冊表版本不受支援");
    expect(stateNode.textContent).not.toContain("REGISTRY_VERSION_UNSUPPORTED");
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

  describe("plugin widgets", () => {
    const e = PLUGIN_CATALOG.plugins[1];
    const pin = { plugin_id: e.plugin_id, plugin_version: e.plugin_version, artifact_digest: e.artifact_digest, host_api_version: e.host_api_version };
    const pluginWorkspace = (over: Record<string, unknown> = {}): TradingRoomWorkspace => ({
      ...dummyWorkspace,
      views: [
        {
          ...dummyWorkspace.views[0],
          widgets: [
            {
              ...dummyWorkspace.views[0].widgets[0],
              id: "widget-plugin",
              widgetType: "candidate_funnel",
              dataSource: "agora.candidate.members",
              registry_version: "widget_registry.v2",
              render_mode: "plugin",
              plugin: pin,
              chartSpec: { spec_version: "1.0", kind: "bar", encodings: { x: { field: "stage", type: "nominal" }, y: { field: "count", type: "quantitative" } } },
              ...over,
            } as unknown as TradingRoomWorkspace["views"][number]["widgets"][number],
          ],
        },
      ],
    });

    it("renders a plugin widget with exactly one BFF query and one data-state banner", async () => {
      const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
      vi.mocked(queryTradingData).mockClear();
      render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={pluginWorkspace()} />);
      await screen.findByTestId("plugin-widget-host");
      await waitFor(() => expect(screen.getByTestId("plugin-widget-host").getAttribute("data-plugin-state")).toBe("ready"));
      expect(screen.getAllByTestId("plugin-widget-host")).toHaveLength(1);
      // The card must not render its own banner/query on top of the host's.
      expect(screen.queryByTestId("workspace-widget-widget-plugin-data-state")).toBeNull();
      expect(vi.mocked(queryTradingData).mock.calls.length).toBe(1);
    });

    it("never queries the BFF for a plugin widget whose dataAvailability is unavailable", async () => {
      const { queryTradingData } = await import("@/lib/bff-v1/agora/tradingRoom");
      vi.mocked(queryTradingData).mockClear();
      render(<WorkspaceGridEditor initialEtag="etag-123" initialWorkspace={pluginWorkspace({ dataAvailability: "unavailable" })} />);
      expect((await screen.findByTestId("plugin-widget-data-unavailable")).textContent).toBeTruthy();
      expect(queryTradingData).not.toHaveBeenCalled();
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
