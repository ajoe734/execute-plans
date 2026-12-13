// AG-FE-TR-002 — focused tests for trading room BFF client header contract.
//
// Coverage:
//   * decideOnEvent forwards If-Match, Idempotency-Key, and X-Request-Id when provided
//   * decideOnEvent does NOT send headers when options are omitted
//   * decideOnEvent POSTs to the correct URL
//   * listDecisionEvents returns items + etag from response header
//   * Read-only methods (getTradingRoom, listDecisionEvents, getDecisionEvent) do NOT send mutation headers
//   * Error handling: non-2xx throws with message from error.message

import { describe, it, expect, vi, afterEach } from "vitest";
import {
  acceptTradingRoomWorkspaceProposal,
  acceptTradingRoomWorkspaceProposalWithMeta,
  acceptWidgetRevisionProposal,
  createTradingRoomWorkspaceProposal,
  createWidgetRevisionProposal,
  decideOnEvent,
  getProposalBaseWorkspaceEtag,
  getTradingRoomWorkspace,
  WORKSPACE_NONE_ETAG,
  getTradingRoomDeskWorkspaceWithMeta,
  getTradingRoomWorkspaceByStrategyWithMeta,
  getTradingRoomWorkspaceWithMeta,
  getTradingRoomWorkspaceProposal,
  listDecisionEvents,
  listTradingRoomWorkspaceVersions,
  patchTradingRoomWorkspaceLayout,
  rollbackTradingRoomWorkspaceVersion,
  getTradingRoom,
  queryTradingData,
  getDecisionEvent,
  getTradingRoomSystemSuggestions,
  getDecisionEventSystemSuggestions,
  isValidatedSystemSuggestion,
  filterValidatedSystemSuggestions,
  getTradingRoomShadowComparison,
  getTradingRoomDecisionLock,
  getTradingRoomPaperBook,
  getTraderImitationComparison,
  classifyShadowSettlementSource,
  isPaperProxySettlement,
  sanitizeShadowExecutionLabel,
  subscribeTradingRoomStream,
  type TradingRoomStreamMode,
} from "./tradingRoom";
import { getAgoraPerformanceAttribution } from "./performance";
import { BffError } from "../errors";
import { getAuthProvider, setAuthProvider } from "../headers";
import type { TradingRoomWidgetSpec } from "./tradingRoomTypes";

const BASE = "https://test.example";

function ok(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function bffErrorResponse(
  status: number,
  code: string,
  message: string,
): Response {
  return new Response(
    JSON.stringify({
      error: {
        code,
        message,
      },
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  setAuthProvider({ getToken: () => null, getTenantId: () => null });
});

// ── decideOnEvent — header forwarding ────────────────────────────────────────

describe("decideOnEvent — If-Match, Idempotency-Key, X-Request-Id", () => {
  it("forwards all three headers when provided", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok({ data: { decision_state: "approved_by_trader" } }),
      );
    globalThis.fetch = fetchMock;

    await decideOnEvent(
      "evt-001",
      { decision: "approve" },
      {
        ifMatch: '"evt-etag-v1"',
        idempotencyKey: "idem-decide-1",
        requestId: "req-decide-1",
      },
      BASE,
    );

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers["If-Match"]).toBe('"evt-etag-v1"');
    expect(headers["Idempotency-Key"]).toBe("idem-decide-1");
    expect(headers["X-Request-Id"]).toBe("req-decide-1");
  });

  it("sends X-Request-Id without If-Match when only requestId provided", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ data: {} }));
    globalThis.fetch = fetchMock;

    await decideOnEvent(
      "evt-002",
      { decision: "reject" },
      { idempotencyKey: "idem-2", requestId: "req-2" },
      BASE,
    );

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers["X-Request-Id"]).toBe("req-2");
    expect(headers["Idempotency-Key"]).toBe("idem-2");
    expect(headers["If-Match"]).toBeUndefined();
  });

  it("does NOT send mutation headers when options are omitted", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ data: {} }));
    globalThis.fetch = fetchMock;

    await decideOnEvent("evt-003", { decision: "defer" }, undefined, BASE);

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers["If-Match"]).toBeUndefined();
    expect(headers["Idempotency-Key"]).toBeUndefined();
    expect(headers["X-Request-Id"]).toBeUndefined();
  });

  it("POSTs to the correct decisions URL with encoded event ID", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ data: {} }));
    globalThis.fetch = fetchMock;

    await decideOnEvent(
      "evt/abc-001",
      { decision: "modify" },
      { requestId: "req-1" },
      BASE,
    );

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/decision-events/evt%2Fabc-001/decisions`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
  });

  it("sends Content-Type application/json", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ data: {} }));
    globalThis.fetch = fetchMock;

    await decideOnEvent(
      "evt-004",
      { decision: "approve" },
      { requestId: "req-4" },
      BASE,
    );

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers["Content-Type"]).toBe("application/json");
  });
});

// ── listDecisionEvents — ETag capture ────────────────────────────────────────

describe("listDecisionEvents — ETag in response", () => {
  const mockEvent = {
    spec_version: "1.0",
    decision_event_id: "evt-list-001",
    event_kind: "entry",
    origin: "strategy_signal",
    strategy_id: "strat-001",
    strategy_spec_registry_id: "reg-001",
    subject: { symbol: "TSLA" },
    state: "pending_review",
    triggered_at: "2026-06-22T10:00:00Z",
    confidence: { value: 0.7, basis: "model", calibration_state: "calibrated" },
    probability: { value: 0.6, target_outcome: "price_up", horizon: "5d" },
    expected_value: {
      horizon: "5d",
      unit: "pct_return",
      gross: 0.05,
      cost: 0.002,
      net: 0.048,
      downside: -0.01,
    },
    rationale: [],
    risk_notes: [],
    evidence_refs: [],
    invalidation: { conditions: [], current_state: "valid" },
    suggested_action: "enter",
    no_order_route_proof: "agora_decision_support_only",
  };

  it("returns items and etag from response header", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok({ items: [mockEvent] }, 200, { ETag: '"events-etag-v1"' }),
      );
    globalThis.fetch = fetchMock;

    const result = await listDecisionEvents(undefined, BASE);

    expect(result.items).toHaveLength(1);
    expect(result.items[0].decision_event_id).toBe("evt-list-001");
    expect(result.etag).toBe('"events-etag-v1"');
  });

  it("returns null etag when server omits ETag header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ items: [] }));
    globalThis.fetch = fetchMock;

    const result = await listDecisionEvents(undefined, BASE);

    expect(result.items).toHaveLength(0);
    expect(result.etag).toBeNull();
  });

  it("uses GET and sends no mutation headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ items: [] }));
    globalThis.fetch = fetchMock;

    await listDecisionEvents(undefined, BASE);

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("GET");
    expect(
      (init.headers as Record<string, string>)["If-Match"],
    ).toBeUndefined();
    expect(
      (init.headers as Record<string, string>)["Idempotency-Key"],
    ).toBeUndefined();
    expect(
      (init.headers as Record<string, string>)["X-Request-Id"],
    ).toBeUndefined();
  });

  it("appends event_kind filter to query string", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ items: [] }));
    globalThis.fetch = fetchMock;

    await listDecisionEvents({ event_kind: "entry" }, BASE);

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/decision-events?event_kind=entry`,
    );
  });
});

// ── Read-only methods — no mutation headers ──────────────────────────────────

describe("getTradingRoom — read-only, no mutation headers", () => {
  it("uses GET and sends no X-Request-Id, If-Match, or Idempotency-Key", async () => {
    const aggregate = {
      spec_version: "1.0",
      user_scope_ref: "scope-1",
      strategies: [],
      queue_summary: { entry: 0, add: 0, reduce: 0, exit: 0, review: 0 },
      risk_summary: { state: "normal" },
      snapshot_at: "2026-06-22T10:00:00Z",
      data_cutoff: "2026-06-22T09:55:00Z",
    };
    const fetchMock = vi.fn().mockResolvedValue(ok({ data: aggregate }));
    globalThis.fetch = fetchMock;

    await getTradingRoom(BASE);

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("GET");
    expect(
      (init.headers as Record<string, string>)["X-Request-Id"],
    ).toBeUndefined();
    expect(
      (init.headers as Record<string, string>)["If-Match"],
    ).toBeUndefined();
    expect(
      (init.headers as Record<string, string>)["Idempotency-Key"],
    ).toBeUndefined();
  });

  it("normalizes missing live aggregate sections to safe UI defaults", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        data: {
          strategies: [
            {
              id: "strategy-live-1",
              name: "Live Strategy",
            },
          ],
        },
      }),
    );
    globalThis.fetch = fetchMock;

    const aggregate = await getTradingRoom(BASE);

    expect(aggregate.queue_summary).toEqual({
      entry: 0,
      add: 0,
      reduce: 0,
      exit: 0,
      review: 0,
    });
    expect(aggregate.risk_summary).toEqual({
      state: "normal",
      summary: undefined,
      alerts: [],
    });
    expect(aggregate.strategies[0]).toMatchObject({
      strategy_id: "strategy-live-1",
      strategy_spec_registry_id: "strategy-live-1",
      title: "Live Strategy",
      readiness_state: "blocked",
      monitoring_state: "inactive",
      pending_event_counts: { entry: 0, add: 0, reduce: 0, exit: 0, review: 0 },
    });
  });
});

// ── Authorization forwarding — AG-DYNUI-LIVE-DEFAULT-001 auth-header fix ──────
//
// The BFF's trading-room routes are `require_read_role`/user-scoped and 401
// with AUTH_REQUIRED when no Bearer token is present; `credentials: "include"`
// alone does not satisfy that. Every exported call in this file must forward
// the auth provider's token/tenant, and must not send them when unauthenticated.

describe("Authorization header forwarding", () => {
  it("getTradingRoom sends Authorization and X-Tenant-Id when the auth provider has a token", async () => {
    setAuthProvider({
      getToken: () => "live-token-1",
      getTenantId: () => "tenant-dev",
    });
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        data: {
          strategies: [],
          queue_summary: { entry: 0, add: 0, reduce: 0, exit: 0, review: 0 },
          risk_summary: { state: "normal" },
        },
      }),
    );
    globalThis.fetch = fetchMock;

    await getTradingRoom(BASE);

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBe("Bearer live-token-1");
    expect(headers["X-Tenant-Id"]).toBe("tenant-dev");
  });

  it("getTradingRoom omits Authorization when the auth provider has no token", async () => {
    vi.stubEnv("VITE_BFF_MODE", "mock");
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        data: {
          strategies: [],
          queue_summary: { entry: 0, add: 0, reduce: 0, exit: 0, review: 0 },
          risk_summary: { state: "normal" },
        },
      }),
    );
    globalThis.fetch = fetchMock;

    await getTradingRoom(BASE);

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBeUndefined();
    expect(headers["X-Tenant-Id"]).toBeUndefined();
  });

  it("listDecisionEvents forwards Authorization", async () => {
    setAuthProvider({
      getToken: () => "live-token-2",
      getTenantId: () => null,
    });
    const fetchMock = vi.fn().mockResolvedValue(ok({ items: [] }));
    globalThis.fetch = fetchMock;

    await listDecisionEvents(undefined, BASE);

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBe("Bearer live-token-2");
  });

  it("listDecisionEvents ignores a public build bearer when browser auth storage is empty", async () => {
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_DEV_BEARER_TOKEN", "pantheon-dev-browser:viewer");
    const fetchMock = vi.fn().mockResolvedValue(ok({ items: [] }));
    globalThis.fetch = fetchMock;

    await listDecisionEvents(undefined, BASE);

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBeUndefined();
  });

  it("decideOnEvent forwards Authorization alongside If-Match/Idempotency-Key/X-Request-Id", async () => {
    setAuthProvider({
      getToken: () => "live-token-3",
      getTenantId: () => null,
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok({ data: { decision_state: "approved_by_trader" } }),
      );
    globalThis.fetch = fetchMock;

    await decideOnEvent(
      "evt-1",
      { decision: "approve" },
      {
        ifMatch: '"evt-etag-v1"',
        idempotencyKey: "idem-decide-1",
        requestId: "req-decide-1",
      },
      BASE,
    );

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBe("Bearer live-token-3");
    expect(headers["If-Match"]).toBe('"evt-etag-v1"');
    expect(headers["Idempotency-Key"]).toBe("idem-decide-1");
    expect(headers["X-Request-Id"]).toBe("req-decide-1");
  });

  it("createTradingRoomWorkspaceProposal forwards Authorization", async () => {
    setAuthProvider({
      getToken: () => "live-token-4",
      getTenantId: () => null,
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(ok({ data: { id: "proposal-1" } }));
    globalThis.fetch = fetchMock;

    await createTradingRoomWorkspaceProposal(
      "strat-001",
      { strategyVersion: "v1" },
      undefined,
      BASE,
    );

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBe("Bearer live-token-4");
  });

  it("getAuthProvider reflects the provider set via setAuthProvider", () => {
    setAuthProvider({
      getToken: () => "probe-token",
      getTenantId: () => "probe-tenant",
    });
    expect(getAuthProvider().getToken()).toBe("probe-token");
    expect(getAuthProvider().getTenantId()).toBe("probe-tenant");
  });
});

describe("getAgoraPerformanceAttribution (Agora owner route, not Management)", () => {
  it("reads strategy attribution through the BFF with auth headers and no mutation headers", async () => {
    setAuthProvider({
      getToken: () => "live-token-performance",
      getTenantId: () => "tenant-performance",
    });
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        data: {
          dimensions: ["strategy"],
          id: "perf-latest",
          items: [],
          period: "latest",
          summary: {
            basis: "live_telemetry",
            dimensions: ["strategy"],
            holding_count: 0,
            period: "latest",
            returned_row_count: 0,
            row_count: 0,
            runtime_count: 0,
            supported_dimensions: ["strategy"],
            telemetry_runtime_count: 0,
            total_trades: 0,
          },
        },
        meta: { policy: "read_only_performance_attribution" },
        page_info: { next_page_token: null, page_size: 25, total: 0 },
      }),
    );
    globalThis.fetch = fetchMock;

    const result = await getAgoraPerformanceAttribution({ pageSize: 25, period: "latest" });

    expect(String(fetchMock.mock.calls[0][0])).toMatch(
      /\/bff\/agora\/trading-room\/performance-attribution\/by-strategy\?period=latest&page_size=25$/,
    );
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("/bff/management/");
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBe("Bearer live-token-performance");
    expect(headers["X-Tenant-Id"]).toBe("tenant-performance");
    expect(headers["If-Match"]).toBeUndefined();
    expect(headers["Idempotency-Key"]).toBeUndefined();
    // The shared Agora read client sends a tracing X-Request-Id on every
    // request; reads still carry no mutation preconditions.
    expect(result.meta.policy).toBe("read_only_performance_attribution");
  });

  it("forwards page token and throws typed BffError for attribution errors", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(
          503,
          "BACKEND_UNAVAILABLE",
          "attribution source unavailable",
        ),
      );
    globalThis.fetch = fetchMock;

    await expect(
      getAgoraPerformanceAttribution({ pageSize: 10, pageToken: "cursor-2", period: "30d" }),
    ).rejects.toMatchObject({
      code: "BACKEND_UNAVAILABLE",
      message: "attribution source unavailable",
      status: 503,
    });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(
      /\/bff\/agora\/trading-room\/performance-attribution\/by-strategy\?period=30d&page_size=10&page_token=cursor-2$/,
    );
  });
});

describe("getDecisionEvent — returns null on 404", () => {
  it("returns null for 404", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("", { status: 404 }));
    globalThis.fetch = fetchMock;

    const result = await getDecisionEvent("missing-evt", BASE);

    expect(result).toBeNull();
  });
});

// ── v1.5 workspace proposal and workspace routes ────────────────────────────

const mockProposal = {
  strategyId: "strat-001",
  strategyVersion: "winner-branch-v4",
  proposalId: "proposal-001",
  generatedAt: "2026-06-29T00:00:00Z",
  status: "preview",
  views: [],
  rationale: "Generate a complete workspace.",
  dataAvailability: { status: "complete", sources: [] },
  warnings: [],
  personalizationApplied: { status: "applied", items: [] },
};

const mockWorkspace = {
  id: "workspace-001",
  userId: "user-001",
  strategyId: "strat-001",
  strategyVersion: "winner-branch-v4",
  dashboardVersion: 1,
  activeViewId: "overview",
  views: [],
  status: "active",
  generatedBy: "trading_servant",
  createdAt: "2026-06-29T00:00:00Z",
  updatedAt: "2026-06-29T00:00:00Z",
};

const mockWidget: TradingRoomWidgetSpec = {
  id: "widget-001",
  widgetType: "candidate_funnel",
  title: "Candidate Funnel",
  purpose: "Show candidate lifecycle distribution.",
  whyIncluded: "Required by the strategy overview.",
  dataSource: "agora.candidate.members",
  query: { filters: { strategy_id: "strat-001" }, limit: 50, window: "20d" },
  chartSpec: {
    spec_version: "1.0",
    kind: "bar",
    encodings: {
      x: { field: "status", type: "nominal" },
      y: { field: "count", type: "quantitative" },
    },
  },
  interactions: [{ kind: "request_widget_revision" }],
  placement: { x: 0, y: 0, width: 4, height: 3, minWidth: 2, minHeight: 2 },
  minSize: { width: 2, height: 2 },
  maxSize: { width: 12, height: 6 },
  sensitivity: "user_private",
};

const mockWidgetRevisionProposal = {
  id: "wrp-001",
  workspaceId: "workspace-001",
  viewId: "overview",
  widgetId: "widget-001",
  instruction: "改成表格",
  beforeSpec: mockWidget,
  proposedSpec: { ...mockWidget, title: "Candidate Funnel Table" },
  rationale: "Table is better for direct comparison.",
  warnings: [],
  dataAvailability: "complete",
  status: "preview",
};

describe("Trading Room workspace proposal routes", () => {
  it("creates a workspace proposal with strategyVersion and Idempotency-Key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ data: mockProposal }));
    globalThis.fetch = fetchMock;

    const result = await createTradingRoomWorkspaceProposal(
      "strat/001",
      { strategyVersion: "winner-branch-v4", tradingRoomReady: true },
      { idempotencyKey: "idem-proposal-1" },
      BASE,
    );

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/strategies/strat%2F001/trading-room/proposals`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(fetchMock.mock.calls[0][1].body).toBe(
      JSON.stringify({
        strategyVersion: "winner-branch-v4",
        tradingRoomReady: true,
      }),
    );
    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)[
        "Idempotency-Key"
      ],
    ).toBe("idem-proposal-1");
    expect(result.proposalId).toBe("proposal-001");
  });

  it("normalizes canonical BFF availability across proposal summaries, views, and widgets", async () => {
    const canonicalProposal = {
      ...mockProposal,
      dataAvailability: {
        status: "full",
        sources: [
          { dataSource: "agora.candidate.members", status: "missing" },
          { dataSource: "agora.decision.events", status: "partial" },
        ],
      },
      views: [
        {
          id: "overview",
          title: "Overview",
          purpose: "Decision overview",
          order: 0,
          layoutTemplate: "decision_grid",
          widgetCount: 2,
          dataAvailability: "missing",
          widgets: [
            { ...mockWidget, dataAvailability: "full" },
            { ...mockWidget, id: "widget-002", dataAvailability: "missing" },
          ],
        },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(ok({ data: canonicalProposal }));
    globalThis.fetch = fetchMock;

    const result = await createTradingRoomWorkspaceProposal(
      "strat-001",
      { strategyVersion: "winner-branch-v4", tradingRoomReady: true },
      undefined,
      BASE,
    );

    expect(result.dataAvailability.status).toBe("complete");
    expect(
      result.dataAvailability.sources.map((source) => source.status),
    ).toEqual(["unavailable", "partial"]);
    expect(result.views[0].dataAvailability).toBe("unavailable");
    expect(
      result.views[0].widgets.map((widget) => widget.dataAvailability),
    ).toEqual(["complete", "unavailable"]);
  });

  it("gets a workspace proposal and sends no mutation headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ data: mockProposal }));
    globalThis.fetch = fetchMock;

    const result = await getTradingRoomWorkspaceProposal(
      "strat-001",
      "proposal/001",
      BASE,
    );

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/strategies/strat-001/trading-room/proposals/proposal%2F001`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)[
        "Idempotency-Key"
      ],
    ).toBeUndefined();
    expect(result?.proposalId).toBe("proposal-001");
  });

  it("throws typed BffError when a workspace proposal is missing", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(404, "RESOURCE_NOT_FOUND", "proposal missing"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      getTradingRoomWorkspaceProposal("strat-001", "missing", BASE),
    ).rejects.toMatchObject({
      code: "RESOURCE_NOT_FOUND",
      status: 404,
    });
  });

  it("accepts a workspace proposal real BFF envelope and returns data.workspace", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok({
          data: {
            workspaceId: "workspace-001",
            workspace: mockWorkspace,
            version: { version: 1 },
          },
        }),
      );
    globalThis.fetch = fetchMock;

    const result = await acceptTradingRoomWorkspaceProposal(
      "strat-001",
      "proposal-001",
      { expectedStatus: "preview" },
      { idempotencyKey: "idem-accept-1" },
      BASE,
    );

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/strategies/strat-001/trading-room/proposals/proposal-001/accept`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(fetchMock.mock.calls[0][1].body).toBe(
      JSON.stringify({ expectedStatus: "preview" }),
    );
    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)[
        "Idempotency-Key"
      ],
    ).toBe("idem-accept-1");
    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)["If-Match"],
    ).toBe(WORKSPACE_NONE_ETAG);
    expect(result.id).toBe("workspace-001");
    expect(result.views).toEqual([]);
  });

  it("accepts a workspace proposal with ETag and version metadata", async () => {
    const version = {
      id: "version-001",
      dashboardVersion: 1,
      changeLog: { reason: "initial proposal" },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok(
          {
            data: {
              workspaceId: "workspace-001",
              workspace: mockWorkspace,
              version,
            },
          },
          200,
          { ETag: '"workspace-etag-v1"' },
        ),
      );
    globalThis.fetch = fetchMock;

    const result = await acceptTradingRoomWorkspaceProposalWithMeta(
      "strat-001",
      "proposal-001",
      { expectedStatus: "preview" },
      { idempotencyKey: "idem-accept-meta-1" },
      BASE,
    );

    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)["If-Match"],
    ).toBe('"tr-workspace:none"');
    expect(result.workspace.id).toBe("workspace-001");
    expect(result.etag).toBe('"workspace-etag-v1"');
    expect(result.version?.id).toBe("version-001");
  });

  it("forwards explicit workspace ETag as If-Match on replace and captures baseWorkspaceEtag from proposal meta", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        ok(
          {
            data: {
              proposalId: "proposal-replace-1",
              strategyId: "strat-001",
              strategyVersion: "v2",
              status: "preview",
              views: [],
              dataAvailability: { status: "complete", sources: [] },
            },
            meta: {
              generator: {
                acceptanceMode: "replace",
                baseWorkspaceEtag: '"tr-workspace:ws-001:v2:abcdef12"',
              },
            },
          },
          201,
        ),
      )
      .mockResolvedValueOnce(
        ok(
          {
            data: {
              workspaceId: "workspace-001",
              workspace: mockWorkspace,
            },
          },
          200,
          { ETag: '"tr-workspace:ws-001:v3:99998888"', "Idempotency-Replayed": "true" },
        ),
      );
    globalThis.fetch = fetchMock;

    const proposal = await createTradingRoomWorkspaceProposal(
      "strat-001",
      { strategyVersion: "v2" },
      { idempotencyKey: "idem-create-replace" },
      BASE,
    );
    const capturedEtag = getProposalBaseWorkspaceEtag(proposal);
    expect(capturedEtag).toBe('"tr-workspace:ws-001:v2:abcdef12"');

    const accepted = await acceptTradingRoomWorkspaceProposalWithMeta(
      "strat-001",
      proposal.proposalId,
      { expectedStatus: "preview" },
      { ifMatch: capturedEtag, idempotencyKey: "idem-accept-replace" },
      BASE,
    );
    expect(
      (fetchMock.mock.calls[1][1].headers as Record<string, string>)["If-Match"],
    ).toBe('"tr-workspace:ws-001:v2:abcdef12"');
    expect(
      (fetchMock.mock.calls[1][1].headers as Record<string, string>)["Idempotency-Key"],
    ).toBe("idem-accept-replace");
    expect(accepted.etag).toBe('"tr-workspace:ws-001:v3:99998888"');
  });

  it("propagates typed 428 precondition errors on accept", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      bffErrorResponse(428, "STATE_CONFLICT", "If-Match header is required"),
    );

    await expect(
      acceptTradingRoomWorkspaceProposalWithMeta(
        "strat-001",
        "proposal-001",
        { expectedStatus: "preview" },
        { idempotencyKey: "idem-accept-428" },
        BASE,
      ),
    ).rejects.toMatchObject({
      status: 428,
      code: "STATE_CONFLICT",
    });
  });

  it("fetches the accepted workspace by workspaceId when accept omits embedded workspace", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        ok({ data: { workspaceId: "workspace-001", version: { version: 1 } } }),
      )
      .mockResolvedValueOnce(ok({ data: mockWorkspace }));
    globalThis.fetch = fetchMock;

    const result = await acceptTradingRoomWorkspaceProposal(
      "strat-001",
      "proposal-001",
      { expectedStatus: "preview" },
      { idempotencyKey: "idem-accept-2" },
      BASE,
    );

    expect(result.id).toBe("workspace-001");
    expect(fetchMock.mock.calls[1][0]).toBe(
      `${BASE}/bff/agora/trading-room/workspaces/workspace-001`,
    );
  });

  it("gets an accepted workspace and throws typed BffError on 404", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok({ data: mockWorkspace }))
      .mockResolvedValueOnce(
        bffErrorResponse(404, "RESOURCE_NOT_FOUND", "workspace missing"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      getTradingRoomWorkspace("workspace/001", BASE),
    ).resolves.toMatchObject({ id: "workspace-001" });
    await expect(
      getTradingRoomWorkspace("missing", BASE),
    ).rejects.toMatchObject({
      code: "RESOURCE_NOT_FOUND",
      status: 404,
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/workspaces/workspace%2F001`,
    );
  });

  it("gets an accepted workspace with current ETag metadata", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok({ data: mockWorkspace }, 200, { ETag: '"workspace-etag-v1"' }),
      );
    globalThis.fetch = fetchMock;

    const result = await getTradingRoomWorkspaceWithMeta("workspace/001", BASE);

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/workspaces/workspace%2F001`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    expect(result.workspace.id).toBe("workspace-001");
    expect(result.etag).toBe('"workspace-etag-v1"');
  });

  it("looks up the scoped saved workspace with exact URL encoding, ETag and session", async () => {
    setAuthProvider({ getToken: () => "tok-1", getTenantId: () => "ten-1" });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok({ data: mockWorkspace }, 200, { ETag: '"ws-etag"' }),
      );
    globalThis.fetch = fetchMock;

    const result = await getTradingRoomWorkspaceByStrategyWithMeta(
      "strat/1",
      "v 1&x=2",
      BASE,
    );

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/strategies/strat%2F1/trading-room/workspace?strategy_version=v%201%26x%3D2`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    expect(fetchMock.mock.calls[0][1].credentials).toBe("include");
    expect(result.workspace.id).toBe("workspace-001");
    expect(result.etag).toBe('"ws-etag"');
  });

  it("reads the desk workspace from the strategy-less lookup with ETag and session (no strategy_id)", async () => {
    setAuthProvider({ getToken: () => "tok-1", getTenantId: () => "ten-1" });
    const deskWorkspace = {
      ...mockWorkspace,
      id: "trw_desk_0123456789abcdef",
      strategyId: "__desk__",
      strategyVersion: "desk-v1",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok(
          { data: deskWorkspace, meta: { etag: '"desk-etag"', workspace_id: deskWorkspace.id } },
          200,
          { ETag: '"desk-etag"' },
        ),
      );
    globalThis.fetch = fetchMock;

    const result = await getTradingRoomDeskWorkspaceWithMeta(BASE);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/bff/agora/trading-room/workspaces/lookup`);
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    expect(fetchMock.mock.calls[0][1].credentials).toBe("include");
    expect(result.workspace.id).toBe("trw_desk_0123456789abcdef");
    expect(result.workspace.strategyId).toBe("__desk__");
    expect(result.etag).toBe('"desk-etag"');
  });

  it.each([403, 503])("rejects the desk lookup with typed BffError on %s", async (status) => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(bffErrorResponse(status, "PERMISSION_DENIED", "x"));
    await expect(getTradingRoomDeskWorkspaceWithMeta(BASE)).rejects.toMatchObject({ status });
  });

  it.each([404, 403, 503])("rejects scoped lookup with typed BffError on %s", async (status) => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(bffErrorResponse(status, "RESOURCE_NOT_FOUND", "x"));
    await expect(
      getTradingRoomWorkspaceByStrategyWithMeta("s", "v", BASE),
    ).rejects.toMatchObject({ status });
  });

  it("normalizes canonical BFF availability in accepted workspaces", async () => {
    const canonicalWorkspace = {
      ...mockWorkspace,
      views: [
        {
          id: "overview",
          title: "Overview",
          purpose: "Decision overview",
          order: 0,
          layoutTemplate: "decision_grid",
          widgetCount: 1,
          dataAvailability: "missing",
          widgets: [{ ...mockWidget, dataAvailability: "full" }],
        },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(ok({ data: canonicalWorkspace }));
    globalThis.fetch = fetchMock;

    const result = await getTradingRoomWorkspaceWithMeta("workspace-001", BASE);

    expect(result.workspace.views[0].dataAvailability).toBe("unavailable");
    expect(result.workspace.views[0].widgets[0].dataAvailability).toBe(
      "complete",
    );
  });

  it("patches workspace layout with If-Match and Idempotency-Key", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok(
          {
            data: { ...mockWorkspace, dashboardVersion: 2 },
            meta: { version_id: "version-002" },
          },
          200,
          { ETag: '"workspace-etag-v2"' },
        ),
      );
    globalThis.fetch = fetchMock;

    const result = await patchTradingRoomWorkspaceLayout(
      "workspace/001",
      {
        operations: [
          {
            kind: "move_widget",
            widgetId: "widget-001",
            payload: { x: 1, y: 2 },
          },
          {
            kind: "resize_widget",
            widgetId: "widget-001",
            payload: { width: 4, height: 3 },
          },
        ],
      },
      { ifMatch: '"workspace-etag-v1"', idempotencyKey: "idem-layout-1" },
      BASE,
    );

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/workspaces/workspace%2F001/layout`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
    expect(fetchMock.mock.calls[0][1].body).toBe(
      JSON.stringify({
        operations: [
          {
            kind: "move_widget",
            widgetId: "widget-001",
            payload: { x: 1, y: 2 },
          },
          {
            kind: "resize_widget",
            widgetId: "widget-001",
            payload: { width: 4, height: 3 },
          },
        ],
      }),
    );
    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)[
        "If-Match"
      ],
    ).toBe('"workspace-etag-v1"');
    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)[
        "Idempotency-Key"
      ],
    ).toBe("idem-layout-1");
    expect(result.workspace.dashboardVersion).toBe(2);
    expect(result.etag).toBe('"workspace-etag-v2"');
    expect(result.versionId).toBe("version-002");
  });

  it("lists workspace versions and rolls back a version with ETag metadata", async () => {
    const versions = [
      {
        id: "version-001",
        dashboardVersion: 1,
        changeSummary: "initial",
        views: [
          {
            id: "overview",
            dataAvailability: "missing",
            widgets: [{ ...mockWidget, dataAvailability: "full" }],
          },
        ],
      },
      {
        id: "version-002",
        dashboardVersion: 2,
        changeSummary: "layout changed",
      },
    ];
    const rollbackVersion = { id: "version-003", dashboardVersion: 3 };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok({ data: versions }))
      .mockResolvedValueOnce(
        ok(
          {
            data: {
              workspace: {
                ...mockWorkspace,
                dashboardVersion: 3,
                generatedBy: "user_modified",
              },
              version: rollbackVersion,
              rollbackOfVersion: versions[0],
            },
            meta: { version_id: "version-003" },
          },
          200,
          { ETag: '"workspace-etag-v3"' },
        ),
      );
    globalThis.fetch = fetchMock;

    const listedVersions = await listTradingRoomWorkspaceVersions(
      "workspace-001",
      BASE,
    );
    expect(listedVersions).toHaveLength(2);
    expect(listedVersions[0].views[0].dataAvailability).toBe("unavailable");
    expect(listedVersions[0].views[0].widgets[0].dataAvailability).toBe(
      "complete",
    );
    const result = await rollbackTradingRoomWorkspaceVersion(
      "workspace-001",
      "version-001",
      { reason: "restore initial layout" },
      { ifMatch: '"workspace-etag-v2"', idempotencyKey: "idem-rollback-1" },
      BASE,
    );

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/workspaces/workspace-001/versions`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)[
        "If-Match"
      ],
    ).toBeUndefined();
    expect(fetchMock.mock.calls[1][0]).toBe(
      `${BASE}/bff/agora/trading-room/workspaces/workspace-001/versions/version-001/rollback`,
    );
    expect(fetchMock.mock.calls[1][1].method).toBe("POST");
    expect(fetchMock.mock.calls[1][1].body).toBe(
      JSON.stringify({ reason: "restore initial layout" }),
    );
    expect(
      (fetchMock.mock.calls[1][1].headers as Record<string, string>)[
        "If-Match"
      ],
    ).toBe('"workspace-etag-v2"');
    expect(
      (fetchMock.mock.calls[1][1].headers as Record<string, string>)[
        "Idempotency-Key"
      ],
    ).toBe("idem-rollback-1");
    expect(result.workspace.dashboardVersion).toBe(3);
    expect(result.version?.id).toBe("version-003");
    expect(result.etag).toBe('"workspace-etag-v3"');
  });

  it("creates a widget revision proposal with proposedSpec and Idempotency-Key", async () => {
    const canonicalRevisionProposal = {
      ...mockWidgetRevisionProposal,
      beforeSpec: {
        ...mockWidgetRevisionProposal.beforeSpec,
        dataAvailability: "full",
      },
      proposedSpec: {
        ...mockWidgetRevisionProposal.proposedSpec,
        dataAvailability: "partial",
      },
      dataAvailability: "missing",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok({ data: canonicalRevisionProposal }, 201, {
          ETag: '"revision-etag-v1"',
        }),
      );
    globalThis.fetch = fetchMock;

    const result = await createWidgetRevisionProposal(
      "workspace/001",
      "widget/001",
      {
        dataAvailability: "complete",
        instruction: "改成表格",
        proposedSpec: mockWidgetRevisionProposal.proposedSpec,
        rationale: "Table is better for direct comparison.",
        viewId: "overview",
        warnings: [],
      },
      { idempotencyKey: "idem-revision-create-1" },
      BASE,
    );

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/workspaces/workspace%2F001/widgets/widget%2F001/revision-proposals`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(fetchMock.mock.calls[0][1].body).toBe(
      JSON.stringify({
        dataAvailability: "complete",
        instruction: "改成表格",
        proposedSpec: mockWidgetRevisionProposal.proposedSpec,
        rationale: "Table is better for direct comparison.",
        viewId: "overview",
        warnings: [],
      }),
    );
    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)[
        "Idempotency-Key"
      ],
    ).toBe("idem-revision-create-1");
    expect(
      (fetchMock.mock.calls[0][1].headers as Record<string, string>)[
        "If-Match"
      ],
    ).toBeUndefined();
    expect(result.proposal.id).toBe("wrp-001");
    expect(result.proposal.dataAvailability).toBe("unavailable");
    expect(result.proposal.beforeSpec.dataAvailability).toBe("complete");
    expect(result.proposal.proposedSpec.dataAvailability).toBe("partial");
    expect(result.etag).toBe('"revision-etag-v1"');
  });

  it("accepts a widget revision proposal with If-Match and keep-copy action", async () => {
    const version = {
      id: "version-002",
      dashboardVersion: 2,
      changeLog: { sourceRevisionProposalId: "wrp-001" },
    };
    const acceptedProposal = {
      ...mockWidgetRevisionProposal,
      status: "accepted",
    };
    const fetchMock = vi.fn().mockResolvedValue(
      ok(
        {
          data: {
            appliedAction: "keep_original_add_modified_copy",
            copiedWidgetId: "widget-001-copy",
            proposal: acceptedProposal,
            version,
            workspace: { ...mockWorkspace, dashboardVersion: 2 },
          },
          meta: { version_id: "version-002" },
        },
        200,
        { ETag: '"workspace-etag-v2"' },
      ),
    );
    globalThis.fetch = fetchMock;

    const result = await acceptWidgetRevisionProposal(
      "wrp/001",
      {
        acceptanceAction: "keep_original_add_modified_copy",
        copyWidgetId: "widget-001-copy",
      },
      {
        ifMatch: '"workspace-etag-v1"',
        idempotencyKey: "idem-revision-accept-1",
      },
      BASE,
    );

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/widget-revision-proposals/wrp%2F001/accept`,
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(fetchMock.mock.calls[0][1].body).toBe(
      JSON.stringify({
        acceptanceAction: "keep_original_add_modified_copy",
        copyWidgetId: "widget-001-copy",
      }),
    );
    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers["If-Match"]).toBe('"workspace-etag-v1"');
    expect(headers["Idempotency-Key"]).toBe("idem-revision-accept-1");
    expect(result.workspace.dashboardVersion).toBe(2);
    expect(result.proposal.status).toBe("accepted");
    expect(result.appliedAction).toBe("keep_original_add_modified_copy");
    expect(result.copiedWidgetId).toBe("widget-001-copy");
    expect(result.etag).toBe('"workspace-etag-v2"');
  });

  it("preserves typed 403 widget revision creation failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(403, "TENANT_SCOPE_MISMATCH", "wrong tenant"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      createWidgetRevisionProposal(
        "workspace-001",
        "widget-001",
        {
          dataAvailability: "complete",
          instruction: "改成表格",
          proposedSpec: mockWidgetRevisionProposal.proposedSpec,
          rationale: "Table is better for direct comparison.",
          viewId: "overview",
          warnings: [],
        },
        { idempotencyKey: "idem-widget-403" },
        BASE,
      ),
    ).rejects.toMatchObject({
      code: "TENANT_SCOPE_MISMATCH",
      status: 403,
    });
  });

  it("preserves typed 404 widget revision creation failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(404, "RESOURCE_NOT_FOUND", "widget missing"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      createWidgetRevisionProposal(
        "workspace-001",
        "widget-missing",
        {
          dataAvailability: "complete",
          instruction: "改成表格",
          proposedSpec: mockWidgetRevisionProposal.proposedSpec,
          rationale: "Table is better for direct comparison.",
          viewId: "overview",
          warnings: [],
        },
        { idempotencyKey: "idem-widget-404" },
        BASE,
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_NOT_FOUND",
      status: 404,
    });
  });

  it("preserves typed 412 widget revision accept failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(412, "STATE_CONFLICT", "workspace etag stale"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      acceptWidgetRevisionProposal(
        "wrp-001",
        { acceptanceAction: "apply" },
        { ifMatch: '"workspace-etag-old"', idempotencyKey: "idem-widget-412" },
        BASE,
      ),
    ).rejects.toMatchObject({
      code: "STATE_CONFLICT",
      status: 412,
    });
  });

  it("preserves typed 422 widget revision validation failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(422, "VALIDATION_FAILED", "invalid widget spec"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      createWidgetRevisionProposal(
        "workspace-001",
        "widget-001",
        {
          dataAvailability: "complete",
          instruction: "改成表格",
          proposedSpec: mockWidgetRevisionProposal.proposedSpec,
          rationale: "Table is better for direct comparison.",
          viewId: "overview",
          warnings: [],
        },
        { idempotencyKey: "idem-widget-422" },
        BASE,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      status: 422,
    });
  });

  it("fails closed on malformed widget revision proposal envelopes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(ok({ data: { id: "wrp-001" } }, 201));
    globalThis.fetch = fetchMock;

    await expect(
      createWidgetRevisionProposal(
        "workspace-001",
        "widget-001",
        {
          dataAvailability: "complete",
          instruction: "改成表格",
          proposedSpec: mockWidgetRevisionProposal.proposedSpec,
          rationale: "Table is better for direct comparison.",
          viewId: "overview",
          warnings: [],
        },
        { idempotencyKey: "idem-widget-malformed" },
        BASE,
      ),
    ).rejects.toMatchObject({
      code: "BACKEND_UNAVAILABLE",
      status: 502,
    });
  });

  it("preserves typed 403 proposal creation failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(403, "TENANT_SCOPE_MISMATCH", "wrong tenant"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      createTradingRoomWorkspaceProposal(
        "strat-001",
        { strategyVersion: "winner-branch-v4" },
        { idempotencyKey: "idem-proposal-403" },
        BASE,
      ),
    ).rejects.toMatchObject({
      code: "TENANT_SCOPE_MISMATCH",
      status: 403,
    });
  });

  it("preserves typed 409 proposal read failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(409, "STATE_CONFLICT", "proposal state changed"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      getTradingRoomWorkspaceProposal("strat-001", "proposal-001", BASE),
    ).rejects.toMatchObject({
      code: "STATE_CONFLICT",
      status: 409,
    });
  });

  it("preserves typed 412 accept failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(412, "STATE_CONFLICT", "proposal stale"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      acceptTradingRoomWorkspaceProposal(
        "strat-001",
        "proposal-001",
        { expectedStatus: "preview" },
        { idempotencyKey: "idem-accept-412" },
        BASE,
      ),
    ).rejects.toMatchObject({
      code: "STATE_CONFLICT",
      status: 412,
    });
  });

  it("preserves typed 422 accept validation failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(422, "VALIDATION_FAILED", "proposal invalid"),
      );
    globalThis.fetch = fetchMock;

    await expect(
      acceptTradingRoomWorkspaceProposal(
        "strat-001",
        "proposal-001",
        { expectedStatus: "preview" },
        { idempotencyKey: "idem-accept-422" },
        BASE,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      status: 422,
    });
  });

  it("preserves typed 501 workspace load capability failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        bffErrorResponse(
          501,
          "CAPABILITY_MISSING",
          "workspace route not ready",
        ),
      );
    globalThis.fetch = fetchMock;

    await expect(
      getTradingRoomWorkspace("workspace-001", BASE),
    ).rejects.toMatchObject({
      code: "CAPABILITY_MISSING",
      status: 501,
    });
  });

  it("creates a typed fallback BffError when BFF omits an error envelope", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          new Response("capability route not implemented", { status: 501 }),
        ),
      );
    globalThis.fetch = fetchMock;

    await expect(
      getTradingRoomWorkspace("workspace-001", BASE),
    ).rejects.toBeInstanceOf(BffError);
    await expect(
      getTradingRoomWorkspace("workspace-001", BASE),
    ).rejects.toMatchObject({
      code: "CAPABILITY_MISSING",
      status: 501,
    });
  });
});

// ── Error handling ────────────────────────────────────────────────────────────

describe("error handling", () => {
  it("decideOnEvent throws on 412 with message from error envelope", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "etag mismatch" } }), {
          status: 412,
          headers: { "Content-Type": "application/json" },
        }),
      );
    globalThis.fetch = fetchMock;

    await expect(
      decideOnEvent(
        "evt-001",
        { decision: "approve" },
        {
          ifMatch: '"stale-etag"',
          idempotencyKey: "idem-1",
          requestId: "req-1",
        },
        BASE,
      ),
    ).rejects.toThrow("etag mismatch");
  });

  it("decideOnEvent throws on 409 (idempotency replay conflict)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ error: { message: "idempotency key conflict" } }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      );
    globalThis.fetch = fetchMock;

    await expect(
      decideOnEvent(
        "evt-002",
        { decision: "approve" },
        { idempotencyKey: "idem-dupe", requestId: "req-dupe" },
        BASE,
      ),
    ).rejects.toThrow("idempotency key conflict");
  });

  it("listDecisionEvents throws on non-2xx", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "unauthorized" } }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      );
    globalThis.fetch = fetchMock;

    await expect(listDecisionEvents(undefined, BASE)).rejects.toThrow(
      "unauthorized",
    );
  });
});


describe("governed decision receipts", () => {
  it("preserves intent_ref in both the decision response and reloaded event", async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(ok({ data: { decision: "approve", intent_ref: "intent-1" } }, 201))
      .mockResolvedValueOnce(ok({ data: { decision_event_id: "evt-001", intent_ref: "intent-1" } }));
    const receipt = await decideOnEvent("evt-001", { decision: "approve" },
      { ifMatch: '"v1"', idempotencyKey: "idem", requestId: "req" }, BASE);
    expect(receipt.intent_ref).toBe("intent-1");
    expect((await getDecisionEvent("evt-001", BASE))?.intent_ref).toBe("intent-1");
  });
});


it("retains per-event ETags on queue and detail reads", async () => {
  globalThis.fetch = vi.fn()
    .mockResolvedValueOnce(ok({ items: [{ decision_event_id: "evt-001", etag: '"event-v1"' }] }, 200, { ETag: '"page-v1"' }))
    .mockResolvedValueOnce(ok({ decision_event_id: "evt-001" }, 200, { ETag: '"event-v1"' }));
  const page = await listDecisionEvents(undefined, BASE);
  expect(page.etag).toBe('"page-v1"');
  expect(page.items[0].etag).toBe('"event-v1"');
  expect((await getDecisionEvent("evt-001", BASE))?.etag).toBe('"event-v1"');
});

describe("system suggestions & shadow comparison BFF client (FE-AGORA-SYSTEM-SUGGESTIONS-20261116)", () => {
  const VALIDATED_SUGGESTION = {
    suggestion_id: "sug:evt-ik-2330:fact:attr:attr-001:hyp-val-001",
    fact_id: "fact:attr:attr-001:hyp-val-001",
    fact_kind: "validated_attribution_finding",
    decision_event_id: "evt-ik-2330",
    servant_persona_id: "agora-servant-123",
    title: "Validated attribution finding (entry_timing)",
    suggestion: "Wait 15 minutes after open on high-IV semi days to reduce adverse entry timing by 18 bps",
    summary: "Wait 15 minutes after open on high-IV semi days to reduce adverse entry timing by 18 bps",
    hypothesis: "Wait 15 minutes after open on high-IV semi days to reduce adverse entry timing by 18 bps",
    component: "entry_timing",
    validation_status: "validated",
    source_owner: "attribution+research",
    relevance_score: 0.85,
    relevance_reasons: ["symbol_match", "strategy_match"],
    attribution_record_id: "attr-001",
    validation_result_id: "demand-val-001",
    links: {
      attribution_record: "/api/attribution/records/attr-001",
      validation_result: "/api/research/persona-demands?demand_id=demand-val-001",
    },
    evidence: {
      effect_bps: 18,
      p_value: 0.012,
      sample_size: 48,
      evidence_refs: [
        { ref_type: "source_record", ref_id: "attr-001", summary: "Attribution record attr-001" },
        { ref_type: "research_run", ref_id: "demand-val-001", summary: "Validation result demand-val-001" },
      ],
    },
    evidence_refs: [
      { ref_type: "source_record", ref_id: "attr-001", summary: "Attribution record attr-001" },
      { ref_type: "research_run", ref_id: "demand-val-001", summary: "Validation result demand-val-001" },
    ],
    advice_only: true,
    read_only: true,
    execution_authority: "none",
    environment_ceiling: "paper",
    no_order_route_proof: "agora_decision_support_only",
  };

  it("filters out unvalidated and luck_or_unsupported hypotheses on the client boundary", () => {
    const unvalidated = {
      ...VALIDATED_SUGGESTION,
      suggestion_id: "sug-unval",
      validation_status: "pending",
    };
    const luck = {
      ...VALIDATED_SUGGESTION,
      suggestion_id: "sug-luck",
      validation_status: "luck_or_unsupported",
    };
    const nestedLuck = {
      ...VALIDATED_SUGGESTION,
      suggestion_id: "sug-nested-luck",
      evidence: {
        ...VALIDATED_SUGGESTION.evidence,
        hypothesis_validation: { status: "luck_or_unsupported" },
      },
    };
    expect(isValidatedSystemSuggestion(VALIDATED_SUGGESTION)).toBe(true);
    expect(isValidatedSystemSuggestion(unvalidated)).toBe(false);
    expect(isValidatedSystemSuggestion(luck)).toBe(false);
    expect(isValidatedSystemSuggestion(nestedLuck)).toBe(false);

    const filtered = filterValidatedSystemSuggestions([
      VALIDATED_SUGGESTION,
      unvalidated,
      luck,
      nestedLuck,
    ]);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].suggestion_id).toBe(VALIDATED_SUGGESTION.suggestion_id);
  });

  it("fetches decision-event system suggestions via GET with no mutation headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        status: "ok",
        data: {
          decision_event_id: "evt-ik-2330",
          read_only: true,
          advice_only: true,
          execution_authority: "none",
          environment_ceiling: "paper",
          no_order_route_proof: "agora_decision_support_only",
          suggestions: [VALIDATED_SUGGESTION],
          items: [VALIDATED_SUGGESTION],
          count: 1,
        },
      }),
    );
    globalThis.fetch = fetchMock;

    const read = await getDecisionEventSystemSuggestions("evt-ik-2330", BASE);
    expect(read.state).toBe("ok");
    if (read.state === "ok") {
      expect(read.data.suggestions).toHaveLength(1);
      expect(read.data.suggestions[0].validation_result_id).toBe("demand-val-001");
      expect(read.data.suggestions[0].attribution_record_id).toBe("attr-001");
    }
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/decision-events/evt-ik-2330/system-suggestions`,
    );
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["If-Match"]).toBeUndefined();
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBeUndefined();
  });

  it("fetches query-filtered system suggestions and surfaces 503 owner outage as unavailable", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        ok({
          status: "ok",
          data: {
            suggestions: [],
            items: [],
            count: 0,
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            detail: {
              code: "DEPENDENCY_UNAVAILABLE",
              status: "unavailable",
              owner: "research",
              reason: "research_owner_http_503",
              fallback_used: false,
            },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        ),
      );
    globalThis.fetch = fetchMock;

    const emptyRead = await getTradingRoomSystemSuggestions(
      { symbol: "2330.TW", strategy_id: "strat-001", action: "entry" },
      BASE,
    );
    expect(emptyRead.state).toBe("empty");
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/system-suggestions?strategy_id=strat-001&symbol=2330.TW&action=entry`,
    );

    const unavailRead = await getTradingRoomSystemSuggestions(
      { symbol: "2330.TW" },
      BASE,
    );
    expect(unavailRead).toEqual({
      state: "unavailable",
      owner: "research",
      reason: "research_owner_http_503",
    });
  });

  it("fetches shadow comparisons and never classifies paper proxy as actual fill", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        status: "degraded",
        owner: "attribution+agora",
        data: {
          decision_id: "dec-1",
          account_id: "acct-alice-01",
          arms: [
            {
              arm: "trader",
              decision_detail: {
                available: true,
                decision: "enter",
                trading_room_verdict: "approve",
                execution_observation_kind: "pantheon_paper_proxy",
                execution_display_label: "交易員決策（紙上代理）",
                execution_verified: false,
              },
              settlement_source: "pantheon_paper_proxy",
              outcome: { pnl: -0.01 },
              settled_at: "2026-11-12T00:00:00Z",
              unavailable_reason: null,
            },
            {
              arm: "base_strategy",
              decision_detail: { available: true, strategy_id: "s1" },
              settlement_source: "market_data_replay",
              outcome: { pnl: 0.01 },
              settled_at: "2026-11-12T00:00:00Z",
              unavailable_reason: null,
            },
            {
              arm: "private_servant",
              decision_detail: {
                available: false,
                unavailable_reason: "no_servant_suggestion_on_decision_event",
              },
              settlement_source: null,
              outcome: null,
              settled_at: null,
              unavailable_reason: "no_suggestion",
            },
            {
              arm: "institutional_view",
              decision_detail: { available: true, suggested_action: "hold" },
              settlement_source: "market_data_replay",
              outcome: { pnl: 0.02 },
              settled_at: "2026-11-12T00:00:00Z",
              unavailable_reason: null,
            },
          ],
        },
        meta: {
          snapshot_at: "2026-11-12T01:00:00Z",
          sources: {
            attribution: "ok",
            agora: "agora_lock_not_found",
          },
        },
      }),
    );
    globalThis.fetch = fetchMock;

    const shadowRead = await getTradingRoomShadowComparison("dec-1", BASE);
    expect(shadowRead.state).toBe("ok");
    if (shadowRead.state === "ok") {
      expect(shadowRead.data.arms).toHaveLength(4);
      const traderArm = shadowRead.data.arms.find((a) => a.arm === "trader")!;
      expect(traderArm.settlement_source).toBe("pantheon_paper_proxy");
      expect(traderArm.settlement_source_kind).toBe("paper_proxy");
      expect(isPaperProxySettlement(traderArm.settlement_source, traderArm.decision_detail)).toBe(true);
      expect(shadowRead.degraded).toEqual({ agora: "agora_lock_not_found" });
    }
    expect(classifyShadowSettlementSource("pantheon_paper_proxy")).toBe("paper_proxy");
    expect(classifyShadowSettlementSource("paper_simulated")).toBe("paper_proxy");
    expect(classifyShadowSettlementSource("market_data_replay")).toBe("market_data_replay");
    expect(classifyShadowSettlementSource("actual_fill")).toBe("actual_fill");
    expect(
      classifyShadowSettlementSource("actual_fill", {
        execution_observation_kind: "pantheon_paper_proxy",
      }),
    ).toBe("paper_proxy");
    expect(sanitizeShadowExecutionLabel("實際成交", "paper_proxy")).toBe(
      "交易員決策（紙上代理）",
    );
  });

  it("reads decision lock and returns null on 404", async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        ok({ data: { decision_id: "evt-1", execution_observation_kind: "pantheon_paper_proxy" } }),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 404 }));

    const lock = await getTradingRoomDecisionLock("evt-1", BASE);
    expect(lock?.execution_observation_kind).toBe("pantheon_paper_proxy");
    expect(await getTradingRoomDecisionLock("evt-missing", BASE)).toBeNull();
  });
});

describe("getTradingRoomShadowComparison — Agora owner route", () => {
  it("reads the owner-scoped route, never the Management attribution route", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        status: "degraded",
        owner: "attribution+agora",
        empty: false,
        data: {
          decision_id: "hd-1",
          decision_event_id: "evt/1",
          comparison_state: "pending_settlement",
          account_id: "acct-1",
          arms: [
            { arm: "human_actual", decision_detail: { available: true, decision: "approve" }, settlement_source: null, outcome: null, settled_at: null, unavailable_reason: "shadow_not_settled_or_unknown" },
            { arm: "private_servant", decision_detail: { available: true, suggested_action: "hold" }, settlement_source: null, outcome: null, settled_at: null, unavailable_reason: "shadow_not_settled_or_unknown" },
            { arm: "base_strategy", decision_detail: { available: true, suggested_action: "buy" }, settlement_source: null, outcome: null, settled_at: null, unavailable_reason: "shadow_not_settled_or_unknown" },
            { arm: "committee_variant", decision_detail: { available: false, unavailable_reason: "committee_variant_arm_not_recorded" }, settlement_source: null, outcome: null, settled_at: null, unavailable_reason: "shadow_not_settled_or_unknown" },
          ],
        },
        meta: { sources: { attribution: "shadow_not_settled_or_unknown", agora: "ok" } },
      }),
    );
    globalThis.fetch = fetchMock;

    const read = await getTradingRoomShadowComparison("evt/1", BASE);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/decision-events/evt%2F1/shadow-comparison`,
    );
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("/bff/management/");
    expect(read.state).toBe("ok");
    if (read.state === "ok") {
      expect(read.data.arms.map((arm) => arm.arm)).toEqual([
        "human_actual", "private_servant", "base_strategy", "committee_variant",
      ]);
      expect(read.data.comparison_state).toBe("pending_settlement");
      expect(read.data.decision_event_id).toBe("evt/1");
      expect(read.data.trader_identity).toBeNull();
      expect(read.degraded).toEqual({ attribution: "shadow_not_settled_or_unknown" });
    }
  });

  it("maps the caller's own undecided event to a typed empty state", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      ok({ status: "empty", empty: true, owner: "agora", data: { decision_id: "evt-2", comparison_state: "no_decision_recorded", arms: [] } }),
    );
    const read = await getTradingRoomShadowComparison("evt-2", BASE);
    expect(read).toEqual({ state: "empty", reason: "no_decision_recorded" });
  });

  it("answers not_found for an unknown or foreign decision (identical 404)", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      bffErrorResponse(404, "RESOURCE_NOT_FOUND", "Decision not found"),
    );
    const read = await getTradingRoomShadowComparison("evt-foreign", BASE);
    expect(read.state).toBe("not_found");
  });
});

function sseResponse(frames: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
    },
  });
  return new Response(body, { status, headers: { "Content-Type": "text/event-stream" } });
}

describe("subscribeTradingRoomStream (SA AD-AG-06)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("subscribes to the authenticated stream and reports decision changes without reload", async () => {
    setAuthProvider({ getToken: () => "stream-token", getTenantId: () => "tenant-stream" });
    const fetchFn = vi.fn().mockResolvedValue(
      sseResponse([
        'id: e1\ndata: {"id":"e1","type":"trading_room.connected","data":{"status":"ready"}}\n\n',
        'id: e2\ndata: {"id":"e2","type":"trading_room.decision.recorded","data":{"decision_event_id":"evt-1"}}\n\n',
      ]),
    );
    const changes: unknown[] = [];
    const modes: TradingRoomStreamMode[] = [];
    const close = subscribeTradingRoomStream({
      baseUrl: BASE,
      fetchFn: fetchFn as unknown as typeof fetch,
      onChange: (event) => changes.push(event),
      onModeChange: (mode) => modes.push(mode),
    });
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    close();

    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(`${BASE}/bff/agora/trading-room/stream`);
    expect((init as RequestInit).credentials).toBe("include");
    expect(((init as RequestInit).headers as Record<string, string>).Authorization).toBe("Bearer stream-token");
    expect(changes[0]).toEqual({
      id: "e2",
      type: "trading_room.decision.recorded",
      data: { decision_event_id: "evt-1" },
    });
    expect(modes).toContain("live");
    expect(modes[modes.length - 1]).toBe("closed");
  });

  it("falls back to polling at once when the stream is rejected for auth (401)", async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn().mockResolvedValue(new Response("{}", { status: 401 }));
    const changes: unknown[] = [];
    const modes: TradingRoomStreamMode[] = [];
    const close = subscribeTradingRoomStream({
      baseUrl: BASE,
      fetchFn: fetchFn as unknown as typeof fetch,
      onChange: (event) => changes.push(event),
      onModeChange: (mode) => modes.push(mode),
    });
    for (let i = 0; i < 10 && !modes.includes("polling"); i += 1) {
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(modes).toContain("polling");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(changes).toEqual([null]);
    close();
  });

  it("falls back to bounded polling after repeated stream failures", async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn().mockResolvedValue(new Response("nope", { status: 503 }));
    const changes: unknown[] = [];
    const modes: TradingRoomStreamMode[] = [];
    const close = subscribeTradingRoomStream({
      baseUrl: BASE,
      fetchFn: fetchFn as unknown as typeof fetch,
      onChange: (event) => changes.push(event),
      onModeChange: (mode) => modes.push(mode),
      sseFailureThreshold: 1,
      pollIntervalMs: 1_000,
    });
    for (let i = 0; i < 10 && !modes.includes("polling"); i += 1) {
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(modes).toContain("polling");
    const callsAtFallback = fetchFn.mock.calls.length;
    // Polling is bounded: never faster than 5 s even when asked for 1 s.
    await vi.advanceTimersByTimeAsync(4_999);
    expect(changes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(changes).toEqual([null]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(changes).toEqual([null, null]);
    // The failed SSE connection is closed, not retried in parallel with polling.
    expect(fetchFn.mock.calls.length).toBe(callsAtFallback);
    close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(changes).toHaveLength(2);
  });
});

describe("getTradingRoomPaperBook & getTraderImitationComparison (FE-AGORA-SERVANT-CORE-20261127)", () => {
  it("reads the caller's paper fills and positions labelled pantheon_paper_proxy with no order route", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        status: "ok",
        environment: "paper",
        execution_observation_kind: "pantheon_paper_proxy",
        execution_display_label: "交易員決策（紙上代理）",
        actual_fill_claimed: false,
        execution_verified: false,
        is_real_fill: false,
        paper_book: {
          capital_pool_id: "pool-trader-001",
          runtime_binding_id: "rb-trader-001",
          runtime_id: "rt-trader-001",
          starting_capital: 10000000,
          currency: "TWD",
        },
        binding_telemetry: {
          available: true,
          status: "active",
          equity: 10045000,
          cash: 8995000,
          realized_pnl: 15000,
          unrealized_pnl: 30000,
          last_event_at: "2026-11-28T05:00:00Z",
        },
        fills: [
          {
            fill_id: "pfill-2330-01",
            symbol: "2330.TW",
            action: "enter",
            side: "Buy",
            fill_qty: 1000,
            fill_price: 1020,
            filled_at: "2026-11-28T01:30:00Z",
            fill_status: "filled",
            environment: "paper",
            execution_observation_kind: "pantheon_paper_proxy",
            execution_display_label: "交易員決策（紙上代理）",
            execution_verified: false,
            actual_fill_claimed: false,
            is_real_fill: false,
            no_order_route_proof: "agora_paper_book_readback_only",
          },
        ],
        positions: [
          {
            symbol: "2330.TW",
            side: "Buy",
            direction: "long",
            quantity: 1000,
            net_qty: 1000,
            avg_price: 1020,
            average_price: 1020,
            mark_price: 1050,
            market_value: 1050000,
            unrealized_pnl: 30000,
            realized_pnl: 0,
            fill_count: 1,
            last_filled_at: "2026-11-28T01:30:00Z",
            environment: "paper",
            execution_observation_kind: "pantheon_paper_proxy",
            execution_display_label: "交易員決策（紙上代理）",
            actual_fill_claimed: false,
            is_real_position: false,
          },
        ],
        total_fills: 1,
        total_positions: 1,
        no_order_route_proof: "agora_paper_book_readback_only",
      }),
    );
    globalThis.fetch = fetchMock;

    const book = await getTradingRoomPaperBook(undefined, BASE);
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/bff/agora/trading-room/paper-book`);
    expect(book).not.toBeNull();
    expect(book?.execution_observation_kind).toBe("pantheon_paper_proxy");
    expect(book?.actual_fill_claimed).toBe(false);
    expect(book?.no_order_route_proof).toBe("agora_paper_book_readback_only");
    expect(book?.fills[0].symbol).toBe("2330.TW");
    expect(book?.fills[0].is_real_fill).toBe(false);
    expect(book?.positions[0].net_qty).toBe(1000);
    expect(book?.positions[0].avg_price).toBe(1020);
  });

  it("reads the owner-scoped trader imitation comparison with 1,000-resample bootstrap intervals and luck label", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        status: "ok",
        owner: "agora",
        comparison_state: "ready",
        data: {
          comparison_state: "ready",
          status_label_zh: "已就緒（32 筆決策對照完成）",
          strategy_id: "strat-winner-v4",
          decision_count: 32,
          minimum_decisions_required: 30,
          remaining_decisions_needed: 0,
          training_approved: true,
          compared_decision_count: 32,
          settled_comparison_count: 30,
          agreement_rate: 0.78125,
          agreement_count: 25,
          disagreement_count: 7,
          agreement_interval: {
            sample_size: 32,
            resamples: 1000,
            confidence_level: 0.9,
            mean: 0.78125,
            ci_lower: 0.65625,
            ci_upper: 0.90625,
            contains_zero: false,
            is_luck: false,
            label: "significant",
            label_zh: "統計顯著",
          },
          agreement_label: "significant",
          agreement_label_zh: "統計顯著",
          outcome_gap: 0.0024,
          outcome_gap_interval: {
            sample_size: 30,
            resamples: 1000,
            confidence_level: 0.9,
            mean: 0.0024,
            ci_lower: -0.0041,
            ci_upper: 0.0089,
            contains_zero: true,
            is_luck: true,
            label: "luck",
            label_zh: "可能是運氣",
          },
          outcome_gap_label: "luck",
          outcome_gap_label_zh: "可能是運氣",
          finding_stated: false,
          differences: [
            {
              decision_event_id: "evt-diff-01",
              lock_id: "lock-01",
              symbol: "2454.TW",
              strategy_id: "strat-winner-v4",
              cutoff_at: "2026-11-27T05:30:00Z",
              human_action: "enter",
              trader_imitation_action: "no_trade",
              trader_imitation_confidence: 0.64,
              candidate_id: "cand-imit-v2",
              agreed: false,
              human_return_pct: 0.018,
              trader_imitation_return_pct: 0.0,
              outcome_gap_pct: -0.018,
            },
          ],
          decisions: [],
          candidate: {
            candidate_id: "cand-imit-v2",
            version_id: "v2",
            strategy_id: "strat-winner-v4",
            status: "processed",
            decision_count: 32,
          },
          candidate_count: 2,
          max_candidates_kept: 3,
          snapshot_at: "2026-11-28T05:00:00Z",
        },
      }),
    );
    globalThis.fetch = fetchMock;

    const cmp = await getTraderImitationComparison({ strategyId: "strat-winner-v4" }, BASE);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE}/bff/agora/trading-room/imitation-comparison?strategy_id=strat-winner-v4`,
    );
    expect(cmp.comparison_state).toBe("ready");
    expect(cmp.agreement_rate).toBe(0.78125);
    expect(cmp.agreement_interval.ci_lower).toBe(0.65625);
    expect(cmp.agreement_interval.ci_upper).toBe(0.90625);
    expect(cmp.outcome_gap_interval.contains_zero).toBe(true);
    expect(cmp.outcome_gap_interval.is_luck).toBe(true);
    expect(cmp.outcome_gap_label_zh).toBe("可能是運氣");
    expect(cmp.differences).toHaveLength(1);
    expect(cmp.differences[0].symbol).toBe("2454.TW");
  });
});


describe("queryTradingData — POST /bff/agora/trading-data/query", () => {
  const req = {
    tenant_id: "t1",
    user_id: "u1",
    widget_type: "signal_decision_queue",
    cutoff: "2026-12-07T00:00:00Z",
    params: { strategy_id: "s1" },
  };
  const beData = {
    widget_type: "signal_decision_queue",
    status: "ok",
    source: "agora.trading.events",
    as_of: "2026-12-07T00:00:00Z",
    cutoff: "2026-12-07T00:00:00Z",
    lineage: [{ source_name: "agora.trading.events", record_count: 1, point_in_time: "2026-12-07T00:00:00Z", query_hash: "h", pipeline_version: "v1" }],
    data: { events: [{ event_id: "e1" }], event_count: 1 },
    unavailable_reason: null,
  };

  it("posts only the BE-allowed request fields and parses the AgoraEnvelope", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ data: beData }));
    globalThis.fetch = fetchMock;
    const res = await queryTradingData(req, { baseUrl: BASE });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/bff\/agora\/trading-data\/query$/);
    expect(init.method).toBe("POST");
    expect(Object.keys(JSON.parse(init.body as string)).sort()).toEqual(
      ["cutoff", "params", "tenant_id", "user_id", "widget_type"],
    );
    expect(res).toMatchObject({ status: "ok", source: "agora.trading.events", data: { events: [{ event_id: "e1" }] } });
    expect(res.lineage[0].record_count).toBe(1);
  });

  it("preserves degraded status and unavailable_reason", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      ok({ data: { ...beData, status: "unavailable", data: {}, lineage: [], unavailable_reason: "TENANT_MISMATCH" } }),
    );
    expect(await queryTradingData(req, { baseUrl: BASE })).toMatchObject({
      status: "unavailable",
      unavailable_reason: "TENANT_MISMATCH",
    });
  });

  it("maps 401/403 to denied/FORBIDDEN, 422 to canonical details.reason, other HTTP errors to TRANSPORT_ERROR, bad bodies to INVALID_RESPONSE", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(ok({}, 403));
    expect(await queryTradingData(req, { baseUrl: BASE })).toMatchObject({
      status: "denied",
      unavailable_reason: "FORBIDDEN",
    });
    globalThis.fetch = vi.fn().mockResolvedValue(
      ok(
        {
          detail: {
            error: {
              code: "VALIDATION_FAILED",
              message: "source not allowed",
              details: { reason: "DATA_SOURCE_NOT_ALLOWED" },
            },
          },
        },
        422,
      ),
    );
    expect(await queryTradingData(req, { baseUrl: BASE })).toMatchObject({
      status: "unavailable",
      unavailable_reason: "DATA_SOURCE_NOT_ALLOWED",
    });
    globalThis.fetch = vi.fn().mockResolvedValue(ok({}, 500));
    expect((await queryTradingData(req, { baseUrl: BASE })).unavailable_reason).toBe("TRANSPORT_ERROR");
    globalThis.fetch = vi.fn().mockResolvedValue(ok({ data: { status: "weird" } }));
    expect((await queryTradingData(req, { baseUrl: BASE })).unavailable_reason).toBe("INVALID_RESPONSE");
  });

  it("propagates AbortError from the signal", async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new DOMException("x", "AbortError"));
    await expect(queryTradingData(req, { baseUrl: BASE, signal: new AbortController().signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("sends canonical Data V2 factor_series command and parses BE denied status (DATASET_NOT_ENTITLED)", async () => {
    const v2FactorReq = {
      request_version: "2.0" as const,
      widget_type: "factor_series",
      data_source_id: "agora.factor.series",
      registry_version: "widget_registry.v3",
      registry_checksum: "sha256:54c230d014705382632182bbec96571fa4165588c9cf82089a18941d46502e2f",
      cutoff: "2026-12-08T00:00:00Z",
      query: {
        rule_ref: "rule-momentum-1",
        rule_digest: "sha256:abc123",
        evaluator_semantics_version: "factor_rule_eval.v2" as const,
        dataset_ref: "tw_price_daily",
        instrument: "2330.TW",
        frequency: "1d" as const,
        window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
      },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        ok({
          data: {
            ...beData,
            widget_type: "factor_series",
            source: "agora.factor.series",
            data: {
              points: [
                { timestamp: "2026-11-02T05:30:00Z", value: null, validity_reason: "insufficient_history" },
                { timestamp: "2026-11-03T05:30:00Z", value: 1.25, validity_reason: null },
              ],
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        ok({
          data: {
            ...beData,
            widget_type: "factor_series",
            status: "denied",
            source: "agora.factor.series",
            data: {},
            lineage: [],
            unavailable_reason: "DATASET_NOT_ENTITLED",
          },
        }),
      );
    globalThis.fetch = fetchMock;

    const res = await queryTradingData(v2FactorReq, { baseUrl: BASE });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual(v2FactorReq);
    expect(res.status).toBe("ok");
    expect(res.data.points).toEqual([
      { timestamp: "2026-11-02T05:30:00Z", value: null, validity_reason: "insufficient_history" },
      { timestamp: "2026-11-03T05:30:00Z", value: 1.25, validity_reason: null },
    ]);

    const deniedRes = await queryTradingData(v2FactorReq, { baseUrl: BASE });
    expect(deniedRes).toMatchObject({
      widget_type: "factor_series",
      status: "denied",
      unavailable_reason: "DATASET_NOT_ENTITLED",
    });
  });

  it("preserves canonical details.reason from BE 412 workspace conflict envelopes", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      ok(
        {
          detail: {
            error: {
              code: "STATE_CONFLICT",
              i18nKey: "errors.STATE_CONFLICT",
              message: "workspace already exists",
              retryable: false,
              userActionable: true,
              correlationId: "corr-412-reason",
              details: {
                reason: "workspace_already_exists",
                current_etag: '"ws-v2"',
              },
            },
          },
        },
        412,
      ),
    );
    await expect(
      acceptTradingRoomWorkspaceProposalWithMeta(
        "strat-1",
        "prop-1",
        { expectedStatus: "preview" },
        { ifMatch: '"tr-workspace:none"', idempotencyKey: "idem-412-reason" },
        BASE,
      ),
    ).rejects.toMatchObject({
      status: 412,
      details: { reason: "workspace_already_exists", current_etag: '"ws-v2"' },
    });
  });
});
