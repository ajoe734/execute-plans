/**
 * FE-INT-GATE-D05 / F18 - Perf and stability soft-fail budgets.
 *
 * Coverage:
 *   1. Cockpit load budget plus 30s SSE-driven DOM rerender proxy.
 *   2. Entity registry first-page load budget and DataTable density stability.
 *   3. Incident list load budget.
 *   4. LineageGraph warns when the graph exceeds 500 nodes.
 *
 * Budgets are soft by default so this spec can enter CI without blocking the
 * gate while baselines settle. Set FE_INT_GATE_PERF_STRICT=1 to turn budget
 * overruns into hard failures.
 */

import { expect, test, type Page, type Route, type TestInfo } from "@playwright/test";
import {
  installContainedLoopbackAuth,
  installContainedLoopbackAuthAuthority,
} from "./helpers/auth";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const DEFAULT_FRONTEND_BASE_URL = "http://127.0.0.1:5173";

const COCKPIT_PATH = "/management/cockpit";
const ENTITY_LIST_PATH = "/management/strategies";
const INCIDENTS_PATH = "/management/incidents";
const LINEAGE_PATH = "/management/lineage?root=strategy-f18-wide";

const STRICT_BUDGETS = process.env.FE_INT_GATE_PERF_STRICT === "1";
const SSE_WINDOW_MS = Number(process.env.FE_INT_GATE_SSE_WINDOW_MS ?? "30000");
const SSE_EVENT_INTERVAL_MS = Number(process.env.FE_INT_GATE_SSE_EVENT_INTERVAL_MS ?? "1000");

const BUDGETS = {
  cockpitLoadMs: 4_000,
  entityFirstPageLoadMs: 4_000,
  incidentListLoadMs: 4_000,
  sseMutationBatchesPer30s: 180,
} as const;

const CRASH_TEXT =
  /application error|cannot read properties|undefined is not|uncaught|traceback|typeerror|referenceerror/i;
const SERVING_MOCK_BANNER =
  /serving[-\s]?mock|mock data|seed fallback|資料來源：seed/i;

type JsonRecord = Record<string, unknown>;

type RouteCounters = {
  incidents: number;
  cockpit: number;
  controlRoom: number;
  lineage: number;
  loopRuns: number;
  me: number;
  personaHealth: number;
  personaRankings: number;
  sentinelFindings: number;
  strategies: number;
  strategyHealth: number;
  interventions: number;
};

type BudgetResult = {
  id: string;
  label: string;
  actual: number;
  max: number;
  unit: string;
};

type MutationCounterSnapshot = {
  batches: number;
  records: number;
};

type OpenSseResponse = {
  req: IncomingMessage;
  res: ServerResponse;
  timer?: ReturnType<typeof setInterval>;
};

class SsePerfHarness {
  private server: Server;
  private openResponses: OpenSseResponse[] = [];
  private sequence = 0;

  readonly requests: string[] = [];
  baseUrl = "";

  constructor() {
    this.server = createServer((req, res) => this.handle(req, res));
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, "127.0.0.1", resolve);
    });
    const address = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${address.port}`;
  }

  async stop(): Promise<void> {
    for (const entry of this.openResponses) {
      if (entry.timer) clearInterval(entry.timer);
      if (!entry.res.writableEnded) entry.res.end();
    }
    this.openResponses = [];
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.server.closeAllConnections?.();
        resolve();
      }, 2_000);
      this.server.close((error) => {
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve();
      });
    });
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? "/", this.baseUrl || "http://127.0.0.1");
    if (url.pathname === "/bff/events/stream") {
      this.handleSse(req, res);
      return;
    }

    res.writeHead(404, {
      "Content-Type": "application/json",
      ...sseCorsHeaders(req),
    });
    res.end(JSON.stringify({ error: { code: "RESOURCE_NOT_FOUND" } }));
  }

  private handleSse(req: IncomingMessage, res: ServerResponse): void {
    this.requests.push(req.url ?? "/bff/events/stream");
    res.writeHead(200, {
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream",
      "X-Accel-Buffering": "no",
      ...sseCorsHeaders(req),
    });

    const entry: OpenSseResponse = { req, res };
    this.openResponses.push(entry);
    req.on("close", () => {
      if (entry.timer) clearInterval(entry.timer);
      this.openResponses = this.openResponses.filter((candidate) => candidate !== entry);
    });

    res.write(sseBlock(this.nextEvent("system", "system.connected")));
    entry.timer = setInterval(() => {
      if (res.writableEnded) return;
      res.write(
        sseBlock(
          this.nextEvent("sentinel", "sentinel.finding.status_changed", {
            findingId: "finding-f18-001",
            status: "open",
          }),
        ),
      );
    }, SSE_EVENT_INTERVAL_MS);
  }

  private nextEvent(
    channel: string,
    type: string,
    payload: JsonRecord = {},
  ): JsonRecord {
    this.sequence += 1;
    return {
      schemaVersion: 1,
      id: `evt-f18-${this.sequence}`,
      channel,
      type,
      occurredAt: nowIso(),
      correlationId: `corr-f18-${this.sequence}`,
      payload,
    };
  }

  /**
   * Fulfill browser SSE requests without crossing the fixture's protocol
   * boundary. Playwright cannot continue an external HTTPS request to this
   * local HTTP harness, so the route adapter returns the same typed frames
   * directly while preserving request accounting and reconnect behaviour.
   */
  fixtureBody(requestUrl: string): string {
    this.requests.push(requestUrl);
    return [
      sseBlock(this.nextEvent("system", "system.connected")),
      sseBlock(
        this.nextEvent("sentinel", "sentinel.finding.status_changed", {
          findingId: "finding-f18-001",
          status: "open",
        }),
      ),
    ].join("");
  }
}

function sseCorsHeaders(req: IncomingMessage): Record<string, string> {
  return {
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Origin": req.headers.origin ?? "*",
  };
}

function sseBlock(event: JsonRecord): string {
  const id = String(event.id);
  const type = String(event.type);
  return [`id: ${id}`, `event: ${type}`, `data: ${JSON.stringify(event)}`, "", ""].join(
    "\n",
  );
}

function frontendUrl(path = "/"): string {
  const base =
    process.env.FRONTEND_BASE_URL ||
    process.env.PLAYWRIGHT_BASE_URL ||
    process.env.PANTHEON_FE_BASE_URL ||
    DEFAULT_FRONTEND_BASE_URL;
  return `${base.replace(/\/$/, "")}${path}`;
}

function nowIso(): string {
  return "2026-05-13T14:00:00Z";
}

function envelope(data: JsonRecord): JsonRecord {
  return {
    data,
    meta: {
      route: "GET /bff/me",
      contract: "FE-INT-GATE-D05",
      snapshot_at: nowIso(),
    },
  };
}

function corsHeaders(route: Route): Record<string, string> {
  return {
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Headers":
      "authorization,content-type,idempotency-key,x-correlation-id,x-locale,x-request-id,x-tenant-id",
    "Access-Control-Allow-Origin": route.request().headers()["origin"] ?? "*",
  };
}

async function fulfillJson(
  route: Route,
  body: JsonRecord,
  status = 200,
): Promise<void> {
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: corsHeaders(route),
    body: JSON.stringify(body),
  });
}

function routeCounters(): RouteCounters {
  return {
    incidents: 0,
    cockpit: 0,
    controlRoom: 0,
    lineage: 0,
    loopRuns: 0,
    me: 0,
    personaHealth: 0,
    personaRankings: 0,
    sentinelFindings: 0,
    strategies: 0,
    strategyHealth: 0,
    interventions: 0,
  };
}

const ME_RESPONSE = envelope({
  tenant: {
    id: "tenant-fe-gate",
    default_id: "tenant-fe-gate",
    allowed_ids: ["tenant-fe-gate"],
    scope: "tenant",
  },
  tenant_id: "tenant-fe-gate",
  environment: {
    name: "frontend-integration-gate",
    deployment_stage: "paper",
    auth_mode: "stub",
    timezone: "UTC",
    strict_auth: false,
  },
  user: {
    id: "op-fe-gate",
    operator_id: "op-fe-gate",
    display_name: "FE Gate Operator",
    roles: ["operator", "reviewer", "approver"],
    capabilities: ["runtime.read", "sentinel.read", "intervention.read"],
    mfa_verified: true,
  },
  currentUser: {
    id: "op-fe-gate",
    operator_id: "op-fe-gate",
    display_name: "FE Gate Operator",
    roles: ["operator", "reviewer", "approver"],
    capabilities: ["runtime.read", "sentinel.read", "intervention.read"],
    mfa_verified: true,
  },
  current_user: {
    id: "op-fe-gate",
    operator_id: "op-fe-gate",
    display_name: "FE Gate Operator",
    roles: ["operator", "reviewer", "approver"],
    capabilities: ["runtime.read", "sentinel.read", "intervention.read"],
    mfa_verified: true,
  },
  roles: ["operator", "reviewer", "approver"],
  capabilities: ["runtime.read", "sentinel.read", "intervention.read"],
  session: {
    id: "session-fe-gate-d05",
    authenticated: true,
    fresh: true,
    mfa_verified: true,
    session_kind: "stub",
    auth_mode: "stub",
    checked_at: nowIso(),
  },
  feature_flags: {
    sessionAuthMe: true,
  },
});

const LOOP_RUNS = Array.from({ length: 9 }, (_, index) => {
  const kind = (["research", "execution", "optimization"] as const)[index % 3];
  return {
    id: `loop-f18-${index + 1}`,
    loop_run_id: `loop-f18-${index + 1}`,
    title: `F18 ${kind} loop ${index + 1}`,
    subject_name: `F18 ${kind} loop ${index + 1}`,
    loop_kind: kind,
    status: index === 1 ? "blocked" : "running",
    runtime_id: `runtime-f18-${index + 1}`,
    binding_id: `binding-f18-${index + 1}`,
    started_at: "2026-05-13T13:00:00Z",
    updated_at: nowIso(),
    stages: [
      {
        id: `loop-f18-${index + 1}-stage-1`,
        name: "Monitor",
        status: index === 1 ? "blocked" : "running",
      },
    ],
  };
});

const SENTINEL_FINDINGS = Array.from({ length: 120 }, (_, index) => {
  const severity = index % 9 === 0 ? "critical" : index % 3 === 0 ? "warning" : "watch";
  return {
    id: `finding-f18-${String(index + 1).padStart(3, "0")}`,
    finding_id: `finding-f18-${String(index + 1).padStart(3, "0")}`,
    title: `F18 Sentinel Finding ${String(index + 1).padStart(3, "0")}`,
    summary: `Synthetic F18 stability finding ${index + 1}`,
    status: index % 7 === 0 ? "mitigating" : "open",
    severity,
    confidence: severity === "critical" ? 0.93 : severity === "warning" ? 0.78 : 0.58,
    source: "runtime",
    detected_at: "2026-05-13T13:30:00Z",
    updated_at: nowIso(),
    strategy_ids: [`strategy-f18-${(index % 6) + 1}`],
    persona_ids: [`persona-f18-${(index % 5) + 1}`],
    recommended_action_ids: index % 4 === 0 ? ["reduce_allocation"] : ["draft_plan"],
  };
});

const INTERVENTIONS = Array.from({ length: 12 }, (_, index) => ({
  id: `intervention-f18-${index + 1}`,
  intervention_id: `intervention-f18-${index + 1}`,
  kind: index % 3 === 0 ? "risk_breach" : "hiq_sentinel",
  target_type: "strategy",
  target_id: `strategy-f18-${(index % 6) + 1}`,
  title: `F18 Intervention ${index + 1}`,
  status: "pending",
  severity: index % 3 === 0 ? "critical" : "warning",
  description: `F18 pending intervention ${index + 1}`,
  triggered_at: "2026-05-13T13:45:00Z",
  updated_at: nowIso(),
}));

const CONTROL_ROOM_RESPONSE = {
  loops: {
    items: LOOP_RUNS,
    meta: { snapshot_at: nowIso(), surfaces: { loop_runs: { status: "ok" } } },
  },
  sentinel: {
    items: SENTINEL_FINDINGS.slice(0, 20),
    meta: { snapshot_at: nowIso(), surfaces: { sentinel_findings: { status: "ok" } } },
  },
  interventions: {
    items: INTERVENTIONS,
    meta: { snapshot_at: nowIso(), surfaces: { interventions: { status: "ok" } } },
  },
  meta: {
    snapshot_at: nowIso(),
    surfaces: { control_room: { status: "ok", source: "fe-int-gate-d05" } },
  },
};

const COCKPIT_RESPONSE = {
  id: "management-cockpit",
  snapshot_at: nowIso(),
  runtime_health: {
    overall_status: "degraded",
    headline: "F18 owner cockpit snapshot",
    message: "Synthetic performance fixture, not hosted business evidence.",
  },
  operator_home: {
    cards: ["Runtime", "Alerts", "Human inbox", "Trading pulse", "Research"].map((label, index) => ({
      card_id: `f18-owner-${index + 1}`,
      label: `F18 ${label}`,
      status: index === 0 ? "degraded" : "unknown",
      summary: `F18 owner summary ${index + 1}`,
    })),
  },
  // BFF-COCKPIT-TRADING-OVERVIEW sections (FE-COCKPIT-TRADING-OVERVIEW-20261201).
  system_health: {
    status: "degraded", trading_runtimes_running: 0, trading_runtimes_total: 3, trading_runtimes_paused: 3,
    session_state: "in_session", active_attention_count: 1, stale_attention_count: 0,
  },
  incomplete_sections: [],
  trading_pulse: {
    rankings: [
      { persona_id: "f18-persona-1", persona_name: "F18 Persona 1", rank: 1, return: 0.0084, pnl: 843.08, fill_count: 3, currency: "TWD", as_of: nowIso() },
    ],
  },
  today: { items: [], meta: { surfaces: { today: { status: "ok" } } } },
  attention: { items: [] },
};

const QUARTERLY_FORMULA_RESPONSE = {
  formulaId: "quarterly-f18",
  version: "1.0.0",
  activeFrom: "2026-04-01",
  weights: {
    pnl: 0.25,
    sharpe: 0.2,
    drawdownControl: 0.15,
    executionQuality: 0.15,
    riskCompliance: 0.15,
    improvement: 0.05,
    humanInterventionPenalty: 0.05,
  },
  hardPenalties: {
    riskPolicyViolation: 5,
    unresolvedCriticalIncident: 10,
    missingEvidence: 3,
    capitalBreach: 15,
  },
  minDataRequirements: { minTradingDays: 45, minPaperDays: 10, minCanaryDays: 10, minTrades: 200 },
};

const PORTFOLIO_SUMMARY_RESPONSE = {
  totalNav: 1_250_000,
  totalCash: 120_000,
  grossExposure: 870_000,
  leverage: 1.18,
  unrealizedPnl: 42_000,
  pnlToday: 7_500,
  activeCapitalPools: 3,
  highestRiskPoolId: "pool-f18-ops",
};

const PERSONA_LEAGUE_RESPONSE = [
  {
    personaId: "persona-f18-1",
    personaName: "F18 Persona 1",
    currentRank: 1,
    previousRank: 2,
    rankDelta: 1,
    tier: "S",
    score: 97,
    links: { manageHref: "/management/personas/persona-f18-1" },
  },
  {
    personaId: "persona-f18-2",
    personaName: "F18 Persona 2",
    currentRank: 2,
    previousRank: 1,
    rankDelta: -1,
    tier: "A",
    score: 91,
    links: { manageHref: "/management/personas/persona-f18-2" },
  },
];

// Current owner shape: data.items are ranking GROUPS (one per criteria), each
// carrying nested owner-ranked items. Ranks are owner-supplied, never derived
// from inventory order.
const PERSONA_LEAGUE_RANKINGS_RESPONSE = {
  items: [
    {
      ranking_id: "persona-league-overall",
      criteria: "overall",
      items: PERSONA_LEAGUE_RESPONSE,
    },
  ],
};

const PERSONA_FLEET_RESPONSE = [
  {
    personaId: "persona-f18-1",
    personaName: "F18 Persona 1",
    lifecycleState: "active",
    productionReadiness: "production",
    dataProviderKeys: ["ibkr"],
    dataSources: [
      {
        providerKey: "ibkr",
        readStatus: "healthy",
        credentialStatus: "present",
        ingestionMode: "live",
        orderSideEffects: false,
      },
    ],
  },
];

const PERSONA_HEALTH_RESPONSE = {
  items: Array.from({ length: 10 }, (_, index) => ({
    id: `persona-f18-${index + 1}`,
    persona_id: `persona-f18-${index + 1}`,
    name: `F18 Persona ${index + 1}`,
    mode: index % 3 === 0 ? "live" : "paper",
    status: index % 4 === 0 ? "degraded" : "healthy",
    score: index % 4 === 0 ? 49 : 91,
    routed_strategies: 2 + index,
    open_findings: index % 4 === 0 ? 1 : 0,
    updated_at: nowIso(),
  })),
  meta: { snapshot_at: nowIso() },
};

const STRATEGY_HEALTH_RESPONSE = {
  items: Array.from({ length: 10 }, (_, index) => ({
    id: `strategy-f18-${index + 1}`,
    strategy_id: `strategy-f18-${index + 1}`,
    name: `F18 Strategy Health ${index + 1}`,
    status: index % 5 === 0 ? "critical" : "healthy",
    score: index % 5 === 0 ? 22 : 88,
    pnl_30d: 0.03,
    drawdown: -0.02,
    open_findings: index % 5 === 0 ? 2 : 0,
    updated_at: nowIso(),
  })),
  meta: { snapshot_at: nowIso() },
};

const WIDE_LINEAGE_STRATEGY = {
  id: "strategy-f18-wide",
  name: "F18 Wide Lineage Strategy",
  state: "deployed",
  risk: "medium",
  owner: "perf-gate",
  updatedAt: nowIso(),
  alpha: "mom-f18-wide",
  pnl30d: 0.034,
  sharpe: 1.42,
  drawdown: -0.031,
  capitalPoolId: "pool-f18-wide",
  personaIds: Array.from({ length: 502 }, (_, index) => `persona-f18-wide-${index + 1}`),
};

const STRATEGIES_RESPONSE = {
  items: [
    WIDE_LINEAGE_STRATEGY,
    ...Array.from({ length: 49 }, (_, index) => ({
      id: `strategy-f18-${index + 1}`,
      name: `F18 Strategy ${String(index + 1).padStart(3, "0")}`,
      state: index % 6 === 0 ? "review" : "deployed",
      risk: index % 5 === 0 ? "high" : "low",
      owner: `owner-${index % 4}`,
      updatedAt: nowIso(),
      alpha: `alpha-f18-${index + 1}`,
      pnl30d: (index % 2 === 0 ? 1 : -1) * (0.01 + index / 1000),
      sharpe: 1.1 + index / 100,
      drawdown: -0.01 * (index % 5),
      capitalPoolId: `pool-f18-${index % 3}`,
      personaIds: [`persona-f18-${index % 5}`],
    })),
  ],
  cursor: {},
  pageSize: 50,
  estimatedTotal: 50,
  totalCountExact: true,
  meta: { snapshot_at: nowIso(), surfaces: { strategies: { status: "ok" } } },
};

const WIDE_LINEAGE_NODES = [
  {
    id: WIDE_LINEAGE_STRATEGY.id,
    label: WIDE_LINEAGE_STRATEGY.name,
    type: "Strategy",
    state: WIDE_LINEAGE_STRATEGY.state,
    risk: WIDE_LINEAGE_STRATEGY.risk,
    highlight: true,
  },
  ...WIDE_LINEAGE_STRATEGY.personaIds.map((id, index) => ({
    id,
    label: `F18 Wide Persona ${index + 1}`,
    type: "Persona",
    state: "active",
    risk: index % 7 === 0 ? "medium" : "low",
  })),
  {
    id: "pool-f18-wide",
    label: "F18 Wide Capital Pool",
    type: "CapitalPool",
    state: "active",
    risk: "medium",
  },
  {
    id: "artifact-f18-wide",
    label: "F18 Wide Artifact",
    type: "Artifact",
    state: "approved",
    risk: "low",
  },
  {
    id: "experiment-f18-wide",
    label: "F18 Wide Experiment",
    type: "Experiment",
    state: "complete",
    risk: "low",
  },
];

const WIDE_LINEAGE_RESPONSE = {
  data: {
    nodes: WIDE_LINEAGE_NODES,
    edges: [
      ...WIDE_LINEAGE_STRATEGY.personaIds.map((id) => ({
        from: WIDE_LINEAGE_STRATEGY.id,
        to: id,
        label: "routes",
      })),
      { from: "artifact-f18-wide", to: WIDE_LINEAGE_STRATEGY.id, label: "scaffolds" },
      { from: WIDE_LINEAGE_STRATEGY.id, to: "pool-f18-wide", label: "allocates" },
      { from: "experiment-f18-wide", to: "artifact-f18-wide", label: "promotes" },
    ],
  },
  meta: {
    snapshot_at: nowIso(),
    surfaces: { lineage: { status: "ok", source: "fe-int-gate-d05" } },
  },
};

const TOPBAR_APPROVALS_RESPONSE = {
  items: [],
  cursor: {},
  pageSize: 0,
  estimatedTotal: 0,
  totalCountExact: true,
  meta: { snapshot_at: nowIso(), surfaces: { approvals: { status: "ok", source: "live" } } },
};

const TOPBAR_ALERTS_RESPONSE = {
  items: [],
  cursor: {},
  pageSize: 0,
  totalCountExact: false,
  meta: { snapshot_at: nowIso(), surfaces: { alerts: { status: "ok", source: "live" } } },
};

const TOPBAR_JOBS_RESPONSE = {
  items: [],
  cursor: {},
  pageSize: 0,
  estimatedTotal: 0,
  totalCountExact: true,
  meta: { snapshot_at: nowIso(), surfaces: { jobs: { status: "ok", source: "live" } } },
};

const TOPBAR_SHELL_SUMMARY_RESPONSE = {
  data: {
    counts: {
      pending_approvals: 0,
      open_alerts: 0,
      running_jobs: 0,
    },
    session: {
      operator_id: "op-fe-gate",
      authenticated: true,
      mfa_verified: true,
    },
    transport: {
      bff_status: "ok",
      service: "fe-int-gate-d05",
    },
  },
  meta: {
    snapshot_at: nowIso(),
    surfaces: {
      shell_summary: { status: "ok", source: "fe-int-gate-d05" },
    },
  },
};

const ASSISTANT_PROVIDER_READY = {
  provider: "codex_cli",
  provider_name: "Codex CLI",
  runtime: "openclaw_gateway_cli_mount",
  ready: true,
  status: "ready",
  auth_status: "ready",
  live_auth: true,
  mount_mode: "service_user",
  checked_at: nowIso(),
  usage: {
    status: "captured",
    source: "provider_snapshot",
    remaining: 42,
    remaining_percent: 84,
    limit: 50,
    used: 8,
    unit: "requests",
    reset_at: nowIso(),
  },
};

const ASSISTANT_ADAPTER_READY = {
  provider: "openclaw",
  provider_name: "OpenClaw Runtime",
  runtime: "openclaw_gateway_agent_cli",
  ready: true,
  status: "ready",
  auth_status: "ready",
  mount_mode: "rw",
  checked_at: nowIso(),
};

const ASSISTANT_PROVIDERS_RESPONSE = {
  status: "ok",
  data: [
    ASSISTANT_ADAPTER_READY,
    ASSISTANT_PROVIDER_READY,
  ],
  meta: { auth_probe: false, snapshot_at: nowIso() },
};

const ASSISTANT_PROVIDER_USAGE_RESPONSE = {
  status: "ok",
  data: {
    providers: [
      {
        ...ASSISTANT_PROVIDER_READY,
        calls: 8,
        success_count: 8,
        failed_count: 0,
        prompt_bytes: 2048,
        input_tokens: 1000,
        output_tokens: 420,
        total_tokens: 1420,
        last_used_at: nowIso(),
        last_status: "completed",
        quota: ASSISTANT_PROVIDER_READY.usage,
        observed_usage: {
          source: "management_ai_bff_audit",
          coverage: "bff_observed_management_ai_only",
          coverage_label: "BFF observed",
          stale: false,
          calls: 8,
          total_tokens: 1420,
          last_observed_at: nowIso(),
        },
        models: [
          {
            model: "gpt-5-codex",
            calls: 8,
            success_count: 8,
            failed_count: 0,
            total_tokens: 1420,
            last_used_at: nowIso(),
            last_status: "completed",
          },
        ],
      },
    ],
    totals: {
      providers: 1,
      live_auth_count: 1,
      calls: 8,
      success_count: 8,
      failed_count: 0,
      total_tokens: 1420,
    },
    quota: { truth_policy: "provider_snapshot_only" },
  },
  meta: { auth_probe: false, snapshot_at: nowIso() },
};

const ASSISTANT_MODE_RESPONSE = {
  data: {
    product_default_mode: "kernel_debug",
    kernel_enabled: true,
    control_mode: {
      state: "inactive",
      active: false,
      configured: true,
      mode: "kernel_debug",
      command_classes: ["code_search", "file_slice"],
    },
  },
};

async function installPerfRoutes(page: Page, counters: RouteCounters): Promise<void> {
  await installContainedLoopbackAuth(page);
  await page.route(/\/bff\/me(?:\?.*)?$/, async (route) => {
    counters.me += 1;
    await fulfillJson(route, ME_RESPONSE);
  });
  await page.route(/\/health(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, { status: "ok", checked_at: nowIso() });
  });
  await page.route(/\/bff\/v5\/control-room(?:\?.*)?$/, async (route) => {
    counters.controlRoom += 1;
    await fulfillJson(route, CONTROL_ROOM_RESPONSE);
  });
  await page.route(/\/bff\/management\/cockpit(?:\?.*)?$/, async (route) => {
    counters.cockpit += 1;
    await fulfillJson(route, { data: COCKPIT_RESPONSE, meta: {
      snapshot_at: nowIso(), surfaces: { management_cockpit: { status: "degraded" } },
    } });
  });
  await page.route(/\/bff\/management\/portfolio-book(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, { data: PORTFOLIO_SUMMARY_RESPONSE, meta: { snapshot_at: nowIso() } });
  });
  await page.route(/\/bff\/management\/persona-league(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, { data: PERSONA_LEAGUE_RESPONSE, meta: { snapshot_at: nowIso() } });
  });
  await page.route(/\/bff\/management\/persona-league\/rankings(?:\?.*)?$/, async (route) => {
    counters.personaRankings += 1;
    await fulfillJson(route, { data: PERSONA_LEAGUE_RANKINGS_RESPONSE, meta: { snapshot_at: nowIso() } });
  });
  await page.route(/\/bff\/management\/quarterly-ranking(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, { data: [], meta: { snapshot_at: nowIso(), surfaces: { quarterly_ranking: { status: "ok" } } } });
  });
  await page.route(/\/bff\/management\/quarterly-ranking\/formula(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, { data: QUARTERLY_FORMULA_RESPONSE, meta: { snapshot_at: nowIso() } });
  });
  await page.route(/\/bff\/management\/data-sources(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, { data: { items: [] }, meta: { snapshot_at: nowIso() } });
  });
  await page.route(/\/bff\/management\/data-sources\/summary(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, {
      data: {
        items: [],
        summary: { total_items: 0, degraded_items: 0, observed_at: nowIso(), status: "ok" },
      },
      meta: { snapshot_at: nowIso() },
    });
  });
  await page.route(/\/bff\/management\/persona-fleet(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, { data: PERSONA_FLEET_RESPONSE, meta: { snapshot_at: nowIso() } });
  });
  await page.route(/\/bff\/v5\/loop-runs(?:\?.*)?$/, async (route) => {
    counters.loopRuns += 1;
    await fulfillJson(route, { items: LOOP_RUNS, meta: { snapshot_at: nowIso() } });
  });
  await page.route(/\/bff\/v5\/execution\/persona-health(?:\?.*)?$/, async (route) => {
    counters.personaHealth += 1;
    await fulfillJson(route, PERSONA_HEALTH_RESPONSE);
  });
  await page.route(/\/bff\/v5\/execution\/strategy-health(?:\?.*)?$/, async (route) => {
    counters.strategyHealth += 1;
    await fulfillJson(route, STRATEGY_HEALTH_RESPONSE);
  });
  await page.route(/\/bff\/v5\/sentinel\/findings(?:\?.*)?$/, async (route) => {
    counters.sentinelFindings += 1;
    await fulfillJson(route, {
      items: SENTINEL_FINDINGS,
      meta: { snapshot_at: nowIso(), surfaces: { sentinel_findings: { status: "ok" } } },
    });
  });
  await page.route(/\/bff\/v5\/interventions(?:\?.*)?$/, async (route) => {
    counters.interventions += 1;
    await fulfillJson(route, {
      items: INTERVENTIONS,
      meta: { snapshot_at: nowIso(), surfaces: { interventions: { status: "ok" } } },
    });
  });
  await page.route(/\/bff\/incidents(?:\?.*)?$/, async (route) => {
    counters.incidents += 1;
    await fulfillJson(route, {
      items: [{ id: "incident-f18", title: "F18 Incident routing drift", severity: "high",
        status: "investigating", openedAt: nowIso(), description: "Pending incident investigation" }],
      total: 1, totalIsExact: true,
    });
  });
  await page.route(/\/bff\/strategies(?:\?.*)?$/, async (route) => {
    counters.strategies += 1;
    await fulfillJson(route, STRATEGIES_RESPONSE);
  });
  await page.route(/\/bff\/lineage(?:\?.*)?$/, async (route) => {
    counters.lineage += 1;
    await fulfillJson(route, WIDE_LINEAGE_RESPONSE);
  });
  await page.route(/\/bff\/approvals(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, TOPBAR_APPROVALS_RESPONSE);
  });
  await page.route(/\/bff\/alerts(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, TOPBAR_ALERTS_RESPONSE);
  });
  await page.route(/\/bff\/jobs(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, TOPBAR_JOBS_RESPONSE);
  });
  await page.route(/\/bff\/management\/shell-summary(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, TOPBAR_SHELL_SUMMARY_RESPONSE);
  });
  await page.route(/\/bff\/assistant\/providers\/usage-summary(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, ASSISTANT_PROVIDER_USAGE_RESPONSE);
  });
  await page.route(/\/bff\/assistant\/providers(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, ASSISTANT_PROVIDERS_RESPONSE);
  });
  await page.route(/\/bff\/assistant\/mode(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, ASSISTANT_MODE_RESPONSE);
  });
  await page.route(/\/bff\/search(?:\?.*)?$/, async (route) => {
    await fulfillJson(route, {
      items: [],
      meta: { snapshot_at: nowIso(), surfaces: { search: { status: "ok" } } },
    });
  });
  await installContainedLoopbackAuthAuthority(page);
}

async function installEventSourceRedirect(page: Page, harness: SsePerfHarness): Promise<void> {
  // The live connector uses native EventSource for cookie sessions and
  // fetch-based SSE when a bearer token is present. Keep both transports on
  // the local harness; otherwise the latter would hit the configured external
  // BFF and trip strict fallback in an otherwise contained fixture.
  await page.route(/\/bff\/events\/stream(?:\?.*)?$/, async (route) => {
    const request = route.request();
    await route.fulfill({
      status: 200,
      headers: {
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "Content-Type": "text/event-stream",
        "X-Accel-Buffering": "no",
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Origin": request.headers().origin ?? "*",
      },
      body: harness.fixtureBody(request.url()),
    });
  });
  await page.addInitScript(
    ({ redirectedBaseUrl }) => {
      const NativeEventSource = window.EventSource;
      if (!NativeEventSource) return;
      class RedirectedEventSource extends NativeEventSource {
        constructor(url: string | URL, eventSourceInitDict?: EventSourceInit) {
          let nextUrl = String(url);
          try {
            const parsed = new URL(nextUrl, window.location.href);
            if (parsed.pathname === "/bff/events/stream") {
              nextUrl = new URL(`${parsed.pathname}${parsed.search}`, redirectedBaseUrl).toString();
            }
          } catch {
            // Keep the original URL if parsing fails.
          }
          super(nextUrl, eventSourceInitDict);
        }
      }
      Object.defineProperties(RedirectedEventSource, {
        CONNECTING: { value: NativeEventSource.CONNECTING },
        OPEN: { value: NativeEventSource.OPEN },
        CLOSED: { value: NativeEventSource.CLOSED },
      });
      window.EventSource = RedirectedEventSource as typeof EventSource;
    },
    { redirectedBaseUrl: harness.baseUrl },
  );
}

async function installStrictFallbackRuntime(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.sessionStorage.setItem("pantheon.integration.fallback", "strict");
  });
}

function collectPageFailures(page: Page): string[] {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" && CRASH_TEXT.test(text)) {
      failures.push(text);
    }
  });
  return failures;
}

async function bodyText(page: Page): Promise<string> {
  return page.locator("body").innerText({ timeout: 10_000 });
}

async function gotoAndWaitForText(
  page: Page,
  path: string,
  patterns: RegExp[],
  label: string,
): Promise<number> {
  const startedAt = Date.now();
  await page.goto(frontendUrl(path), { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.locator("#root").waitFor({ state: "attached", timeout: 15_000 });
  await expect
    .poll(
      async () => {
        const text = await bodyText(page);
        return patterns.some((pattern) => pattern.test(text));
      },
      { message: `${label} should render expected fixture text`, timeout: 20_000 },
    )
    .toBe(true);
  return Date.now() - startedAt;
}

async function startMutationCounter(page: Page): Promise<void> {
  await page.evaluate(() => {
    const root = document.querySelector("#root") ?? document.body;
    const state = {
      batches: 0,
      records: 0,
      observer: undefined as MutationObserver | undefined,
    };
    state.observer = new MutationObserver((mutations) => {
      state.batches += 1;
      state.records += mutations.length;
    });
    state.observer.observe(root, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
      attributeFilter: ["aria-busy", "class", "data-state", "style"],
    });
    (window as unknown as { __f18MutationCounter?: typeof state }).__f18MutationCounter = state;
  });
}

async function stopMutationCounter(page: Page): Promise<MutationCounterSnapshot> {
  return page.evaluate(() => {
    const state = (window as unknown as {
      __f18MutationCounter?: MutationCounterSnapshot & { observer?: MutationObserver };
    }).__f18MutationCounter;
    state?.observer?.disconnect();
    return {
      batches: state?.batches ?? 0,
      records: state?.records ?? 0,
    };
  });
}

async function dataTableRowStyleHeights(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("table tbody tr"))
      .slice(0, 10)
      .map((row) => (row as HTMLElement).style.height),
  );
}

function recordBudget(testInfo: TestInfo, result: BudgetResult): void {
  const passed = result.actual <= result.max;
  const description = `${result.id} ${result.label}: ${Math.round(result.actual)}${result.unit} <= ${result.max}${result.unit}`;
  testInfo.annotations.push({
    type: passed ? "perf-budget-pass" : "perf-budget-soft-fail",
    description,
  });
  if (!passed) {
    console.warn(`[FE-INT-GATE-D05] soft budget overrun: ${description}`);
  }
  if (STRICT_BUDGETS) {
    expect(result.actual, description).toBeLessThanOrEqual(result.max);
  }
}

function annotateSoftGap(testInfo: TestInfo, description: string): void {
  testInfo.annotations.push({ type: "perf-budget-soft-gap", description });
  console.warn(`[FE-INT-GATE-D05] ${description}`);
}

test.describe("F18 perf and stability soft-fail budgets", () => {
  test.describe.configure({ timeout: Math.max(75_000, SSE_WINDOW_MS + 45_000) });

  test("keeps Cockpit load and SSE rerender proxy within soft budgets", async ({
    page,
  }, testInfo) => {
    const harness = new SsePerfHarness();
    await harness.start();
    try {
      await installStrictFallbackRuntime(page);
      const counters = routeCounters();
      const failures = collectPageFailures(page);
      await installPerfRoutes(page, counters);
      // AGC-04 uses fetch-based SSE when the loopback fixture has a bearer
      // token. Register the redirect after the deny-by-default BFF route so
      // both EventSource and fetch transports stay contained in the harness.
      await installEventSourceRedirect(page, harness);

      const loadMs = await gotoAndWaitForText(
        page,
        COCKPIT_PATH,
        [/系統健康|System health/],
        "Cockpit",
      );
      // The repeated operator_home cards and the Loops/OODA placeholder are gone;
      // system health is one line.
      await expect(page.getByTestId("cockpit-live-aggregate")).toBeVisible();
      await expect(page.getByTestId("cockpit-health-line")).toBeVisible();
      await expect(page.getByTestId("cockpit-competition")).toBeVisible();
      await expect(page.getByTestId("cockpit-projection-unavailable")).toHaveCount(0);
      recordBudget(testInfo, {
        id: "cockpit_load",
        label: "Cockpit load",
        actual: loadMs,
        max: BUDGETS.cockpitLoadMs,
        unit: "ms",
      });

      expect(await bodyText(page)).not.toMatch(SERVING_MOCK_BANNER);
      expect(failures, "Cockpit should not emit console/page errors").toEqual([]);
      // The cockpit no longer reads persona-league rankings; the competition rows ride the cockpit aggregate.
      expect(counters.personaRankings, "Cockpit must not read persona-league rankings").toBe(0);
      await expect(page.getByTestId("cockpit-competition-row")).toHaveCount(1);
      await expect(page.getByText("F18 Persona 1").first()).toBeVisible();

      await startMutationCounter(page);
      await page.waitForTimeout(SSE_WINDOW_MS);
      const mutations = await stopMutationCounter(page);
      const normalizedMutationBudget =
        BUDGETS.sseMutationBatchesPer30s * (SSE_WINDOW_MS / 30_000);
      recordBudget(testInfo, {
        id: "sse_rerender_proxy",
        label: `SSE DOM mutation batches over ${Math.round(SSE_WINDOW_MS / 1000)}s`,
        actual: mutations.batches,
        max: normalizedMutationBudget,
        unit: " batches",
      });
      testInfo.annotations.push({
        type: "sse-mutation-records",
        description: `records=${mutations.records}; requests=${harness.requests.length}; cockpit_reads=${counters.cockpit}; sentinel_reads=${counters.sentinelFindings}`,
      });
      if (harness.requests.length === 0) {
        annotateSoftGap(
          testInfo,
          "No browser EventSource request reached the local SSE harness; frontend under test is likely not built in live BFF mode.",
        );
      }
    } finally {
      await harness.stop();
    }
  });

  test("keeps entity registry first page budget and DataTable density stable", async ({
    page,
  }, testInfo) => {
    const counters = routeCounters();
    const failures = collectPageFailures(page);
    await installPerfRoutes(page, counters);

    const loadMs = await gotoAndWaitForText(
      page,
      ENTITY_LIST_PATH,
      [/F18 Wide Lineage Strategy/i, /F18 Strategy 001/i],
      "Strategy entity list",
    );
    recordBudget(testInfo, {
      id: "entity_first_page_load",
      label: "Entity list first page load",
      actual: loadMs,
      max: BUDGETS.entityFirstPageLoadMs,
      unit: "ms",
    });

    const rows = page.locator("table tbody tr");
    await expect(rows.first(), "DataTable should render at least one body row").toBeVisible();
    await expect
      .poll(() => rows.count(), { message: "strategy list should render fixture rows", timeout: 5_000 })
      .toBeGreaterThan(10);

    const before = await dataTableRowStyleHeights(page);
    expect(before.length, "DataTable row height sample should not be empty").toBeGreaterThan(0);
    expect(
      before.every((height) => height === "48px"),
      `comfortable density row heights should remain 48px; got ${before.join(", ")}`,
    ).toBe(true);

    await rows.first().hover();
    await page.waitForTimeout(100);
    const after = await dataTableRowStyleHeights(page);
    expect(after).toEqual(before);
    expect(failures, "entity list should not emit console/page errors").toEqual([]);
    testInfo.annotations.push({
      type: "fixture-route-reads",
      description: `strategies=${counters.strategies}`,
    });
  });

  test("keeps incident list load within soft budget", async ({ page }, testInfo) => {
    const counters = routeCounters();
    const failures = collectPageFailures(page);
    await installPerfRoutes(page, counters);
    const loadMs = await gotoAndWaitForText(
      page, INCIDENTS_PATH, [/F18 Incident routing drift/], "Incident list",
    );
    recordBudget(testInfo, {
      id: "incident_list_load", label: "Incident list load", actual: loadMs,
      max: BUDGETS.incidentListLoadMs, unit: "ms",
    });
    await expect(page.getByRole("row").filter({ hasText: "F18 Incident routing drift" })).toBeVisible();
    expect(counters.incidents).toBeGreaterThan(0);
    expect(await bodyText(page)).not.toMatch(CRASH_TEXT);
    expect(failures, "Incident list should not emit console/page errors").toEqual([]);
  });

  test("warns when LineageGraph receives more than 500 nodes", async ({ page }) => {
    const counters = routeCounters();
    const failures = collectPageFailures(page);
    await installPerfRoutes(page, counters);

    await gotoAndWaitForText(
      page,
      LINEAGE_PATH,
      [/strategy-f18-wide/i, /血緣圖共 506 個節點（超過 500），需改用伺服器端分群摘要檢視。/],
      "Lineage graph",
    );

    const configuredLocale = await page.evaluate(
      () => window.localStorage.getItem("pantheon.locale") || "zh-TW",
    );
    const expectedWarning =
      configuredLocale === "en-US"
        ? "This lineage has 506 nodes (more than 500). Use the server-side clustered summary view instead."
        : "血緣圖共 506 個節點（超過 500），需改用伺服器端分群摘要檢視。";

    await expect(
      page.getByText(expectedWarning, { exact: true }),
    ).toBeVisible();
    expect(failures, "Lineage graph should not emit console/page errors").toEqual([]);
    expect(counters.lineage, "Lineage graph fixture should read the canonical lineage route").toBeGreaterThan(0);
  });
});
