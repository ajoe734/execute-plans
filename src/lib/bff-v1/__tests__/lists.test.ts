import React from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { render, renderHook, act, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  lists,
  listAlerts,
  useLiveListV1,
  asListEnvelope,
  normalizeLiveListResponse,
  normalizeAlertListResponse,
  normalizeIncidentListResponse,
  normalizeRuntimeListResponse,
  adaptRuntimeSummaryRow,
  type ListEnvelope,
} from "@/lib/bff-v1";
import { TopBar } from "@/platform/components/TopBar";
import { markRoutePrimaryReady, resetRoutePrimaryReadyForTests } from "@/platform/routePrimaryReady";
import { mockMe } from "@/lib/v4/session/me";
import i18n from "@/i18n";

vi.mock("@/lib/auth/AuthProvider", () => ({
  useAuth: () => ({ signOut: vi.fn() }),
}));
import { realtime } from "@/lib/bff-v1";
import { makeBffError } from "@/lib/bff-v1/errors";
import { liveStatus } from "@/lib/bff-v1/liveStatus";

afterEach(() => {
  vi.unstubAllEnvs();
  liveStatus._reset();
});

describe("VI-1 lists facade", () => {
  it("wraps legacy reader into ListEnvelope shape", async () => {
    const env = await lists.strategies();
    expect(env.totalCountExact).toBe(true);
    expect(env.cursor).toEqual({});
    expect(env.pageSize).toBe(env.items.length);
    expect(env.items.length).toBeGreaterThan(0);
    expect(env.items[0]).toHaveProperty("id");
  });

  it("asListEnvelope handles empty arrays", async () => {
    const loader = asListEnvelope(async () => [] as Array<{ id: string }>);
    const env = await loader();
    expect(env.items).toEqual([]);
    expect(env.estimatedTotal).toBe(0);
  });

  it("normalizes live BFF data/page_info payloads into ListEnvelope shape", () => {
    const env = normalizeLiveListResponse<{ id: string }>(
      {
        data: [{ id: "a" }],
        page_info: { next_page_token: "n1", total: 7 },
      },
      "entityRegistry",
    );

    expect(env.items).toEqual([{ id: "a" }]);
    expect(env.cursor.next).toBe("n1");
    expect(env.pageSize).toBe(1);
    expect(env.estimatedTotal).toBe(7);
    expect(env.totalCountExact).toBe(true);
  });

  it("normalizes live BFF items/count payloads into ListEnvelope shape", () => {
    const env = normalizeLiveListResponse<{ id: string }>(
      { items: [], count: 0 },
      "governanceQueue",
    );

    expect(env.items).toEqual([]);
    expect(env.pageSize).toBe(0);
    expect(env.estimatedTotal).toBe(0);
  });

  it("normalizes operator alert payloads and preserves surface metadata", () => {
    const env = normalizeLiveListResponse<{ alert_id: string }>(
      {
        alerts: [{ alert_id: "al_1" }],
        meta: { surfaces: { alerts: { status: "degraded", source: "local_snapshot" } } },
      },
      "realtimeFeed",
    );

    expect(env.items).toEqual([{ alert_id: "al_1" }]);
    expect(env.meta).toEqual({ surfaces: { alerts: { status: "degraded", source: "local_snapshot" } } });
  });

  it("normalizes alert timestamp aliases into openedAt", () => {
    const env = normalizeAlertListResponse({
      alerts: [{
        alert_id: "al_1",
        severity: "high",
        message: "Paper drawdown breach",
        source_kind: "incident",
        created_at: "2026-06-30T19:54:38Z",
        acknowledged: false,
      }],
    });

    expect(env.items[0]).toMatchObject({
      id: "al_1",
      title: "Paper drawdown breach",
      source: "incident",
      openedAt: "2026-06-30T19:54:38Z",
      acknowledged: false,
    });
  });

  it("normalizes incident arrays and timestamp aliases into openedAt", () => {
    const env = normalizeIncidentListResponse({
      incidents: [{
        incident_id: "inc-1",
        severity: "critical",
        status: "open",
        summary: "Canary breach",
        detected_at: "2026-07-01T08:10:00Z",
        events: [{ created_at: "2026-07-01T08:11:00Z", user: "sentinel", message: "triaged" }],
      }],
    });

    expect(env.items[0]).toMatchObject({
      id: "inc-1",
      title: "Canary breach",
      openedAt: "2026-07-01T08:10:00Z",
      timeline: [{ ts: "2026-07-01T08:11:00Z", actor: "sentinel", note: "triaged" }],
    });
  });

  it("keys runtime summary rows by binding and keeps list_scope and the pause reason (FE-RISK-RUNTIME-CAPABILITY-TABS-20261201)", () => {
    const row = adaptRuntimeSummaryRow({
      id: "paused", binding_id: "paused", runtime_id: "rt-3252fa75", persona_id: "persona-chengchuan",
      persona_display_name: "澄川｜2317 台股 Paper 學習 R2", status: "paused", list_scope: "current",
      pause_reason_code: "market_input_stale", paused_at: "2026-12-01T05:30:19Z", market_input_as_of: "2026-11-30T00:00:00Z",
    }, 0);
    expect(row).toMatchObject({
      id: "paused",
      runtimeId: "rt-3252fa75",
      personaDisplayName: "澄川｜2317 台股 Paper 學習 R2",
      list_scope: "current",
      pause_reason_code: "market_input_stale",
      paused_at: "2026-12-01T05:30:19Z",
      market_input_as_of: "2026-11-30T00:00:00Z",
    });
    expect(adaptRuntimeSummaryRow(null, 0)).toBeUndefined();
  });

  it("normalizes live runtime binding rows without inventing telemetry zeros", () => {
    const env = normalizeRuntimeListResponse({
      items: [{
        id: "rb-1",
        runtime_binding_id: "rb-1",
        runtime_id: "rt-persona-tw",
        runtime_kind: "paper",
        execution_mode: "paper",
        status: "active",
        metadata: { persona_id: "persona-tw" },
      }],
    });

    expect(env.items[0]).toMatchObject({
      id: "rt-persona-tw",
      name: "rt-persona-tw",
      runtimeId: "rt-persona-tw",
      runtimeBindingId: "rb-1",
      personaId: "persona-tw",
      kind: "paper",
      env: "paper",
      status: "active",
    });
    expect(Number.isNaN(env.items[0].cpu)).toBe(true);
    expect(Number.isNaN(env.items[0].memory)).toBe(true);
    expect(Number.isNaN(env.items[0].latencyP95Ms)).toBe(true);
    expect(Number.isNaN(env.items[0].uptimePct)).toBe(true);
  });

  it("requests GET /bff/strategies with exclude_state, state, page_size, and page_token and preserves state_counts and next_page_token", async () => {
    vi.stubEnv("MODE", "development");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });

    const realApprovedRow = {
      id: "strategy-persona-b9f9e2e4d44cdd44d160",
      name: "Pantheon Dev Paper Release 42345302114 Attempt 1",
      state: "approved",
      risk: "low",
      alpha: "",
      capitalPoolId: "pool-persona-paper-b9f9e2e4d44cdd44d160",
      personaIds: ["persona-22582e56e0ad8a4f0ca7"],
      personaStates: [{ personaId: "persona-22582e56e0ad8a4f0ca7", state: "paper_running" }],
      operationalStatus: "running",
      symbols: ["2330.TW"],
    };

    const fetchUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchUrls.push(url);
      return new Response(
        JSON.stringify({
          data: [realApprovedRow],
          items: [realApprovedRow],
          meta: {
            state_counts: {
              draft: 3217,
              review: 1,
              approved: 140,
              paper_running: 0,
              canary_running: 0,
              live_running: 0,
              deployed: 0,
              paused: 0,
              retired: 1556,
            },
            operational_counts: {
              running: 5,
              idle: 0,
              retired: 134,
              unbound: 2,
              unknown: 0,
            },
            hidden_retired_persona_count: 134,
          },
          page_info: { page_size: 20, total: 7, next_page_token: null },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const env = await lists.strategies({
      exclude_state: "draft",
      hide_retired_personas: true,
      page_size: 20,
      page_token: "20",
    });
    expect(fetchUrls).toEqual([
      "/bff/strategies?exclude_state=draft&hide_retired_personas=true&page_size=20&page_token=20",
    ]);
    expect(env.items).toHaveLength(1);
    expect(env.items[0]).toMatchObject({
      id: "strategy-persona-b9f9e2e4d44cdd44d160",
      name: "Pantheon Dev Paper Release 42345302114 Attempt 1",
      state: "approved",
      risk: "low",
      capitalPoolId: "pool-persona-paper-b9f9e2e4d44cdd44d160",
      operationalStatus: "running",
      personaStates: [{ personaId: "persona-22582e56e0ad8a4f0ca7", state: "paper_running" }],
      symbols: ["2330.TW"],
    });
    expect(env.estimatedTotal).toBe(7);
    expect(env.cursor.next).toBeUndefined();
    expect(env.meta).toMatchObject({
      state_counts: {
        draft: 3217,
        review: 1,
        approved: 140,
        retired: 1556,
      },
      hidden_retired_persona_count: 134,
      page_info: { page_size: 20, total: 7, next_page_token: null },
    });
  });

  it("forwards page_size and page_token for lists.jobs and lists.incidents, surfaces page_info.total, and keeps the unparameterised request unchanged", async () => {
    vi.stubEnv("MODE", "development");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });

    const fetchUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchUrls.push(url);
      const isJobs = url.startsWith("/bff/jobs");
      return new Response(
        JSON.stringify({
          items: [isJobs ? { id: "job-1", kind: "backtest", status: "running", owner: "o", startedAt: "2026-11-06T00:00:00Z" } : { id: "inc-1", title: "t", severity: "high", status: "open", openedAt: "2026-11-06T00:00:00Z" }],
          page_info: { page_size: 20, total: isJobs ? 1521 : 2644, next_page_token: "20" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const jobs = await lists.jobs({ page_size: 20, page_token: "20" });
    const incidents = await lists.incidents({ page_size: 20, page_token: "40" });
    await lists.jobs();
    await lists.incidents();
    expect(fetchUrls).toEqual([
      "/bff/jobs?page_size=20&page_token=20",
      "/bff/incidents?page_size=20&page_token=40",
      "/bff/jobs",
      "/bff/incidents",
    ]);
    expect(jobs.estimatedTotal).toBe(1521);
    expect(jobs.cursor.next).toBe("20");
    expect(incidents.estimatedTotal).toBe(2644);
    expect(incidents.cursor.next).toBe("20");
  });

  it("loads all pages for lists.personas, lists.capitalPools, lists.runtimes, and lists.deployments via shared pagination helper", async () => {
    vi.stubEnv("MODE", "development");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "/bff/personas?page_size=200") {
        return new Response(
          JSON.stringify({
            data: [{ id: "persona-p1", name: "Persona Page 1" }],
            page_info: { page_size: 200, total: 2, next_page_token: "200" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/bff/personas?page_size=200&page_token=200") {
        return new Response(
          JSON.stringify({
            data: [{ id: "persona-c6ef44745087d11cc138", name: "Retired Provisioning Persona" }],
            page_info: { page_size: 200, total: 2, next_page_token: null },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/bff/deployments?page_size=200") {
        return new Response(
          JSON.stringify({
            data: [{ plan_id: "plan-p1", target_stage: "paper", artifact_version: "1", status: "active" }],
            page_info: { page_size: 200, total: 2, next_page_token: "200" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/bff/deployments?page_size=200&page_token=200") {
        return new Response(
          JSON.stringify({
            data: [
              {
                plan_id: "plan-persona-paper-298e138c136c9840b0e4",
                target_stage: "paper",
                artifact_version: "1",
                status: "active",
              },
            ],
            page_info: { page_size: 200, total: 2, next_page_token: null },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const personasEnv = await lists.personas();
    expect(personasEnv.items.map((p) => (p as { id: string }).id)).toEqual([
      "persona-p1",
      "persona-c6ef44745087d11cc138",
    ]);
    expect(personasEnv.cursor).toEqual({});

    const deploymentsEnv = await lists.deployments();
    expect(deploymentsEnv.items.map((d) => (d as { id: string }).id)).toEqual([
      "plan-p1",
      "plan-persona-paper-298e138c136c9840b0e4",
    ]);
    expect(deploymentsEnv.cursor).toEqual({});
  });

  it("keeps the BFF runtime, metric-reason, list-scope and null win-rate fields through the real strategy, persona and artifact loaders (FE-REGISTRY-LISTS-CURRENT-FIRST-20261125)", async () => {
    vi.stubEnv("MODE", "development");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });

    const noFills = {
      id: "strategy-persona-039ad01f8bcd2b4aa466",
      name: "澄川｜2330 台股 Paper 學習 R2",
      state: "approved",
      risk: "low",
      pnl: null,
      pnl30d: null,
      sharpe: null,
      drawdown: null,
      totalTrades: 0,
      metricsAsOf: null,
      metricsResolution: "missing",
      metricsReason: "no_fills",
      runtimeStatus: "running",
      runtimeStatusReason: null,
      personaIds: ["persona-6507750312870d03a241"],
      persona_display_names: { "persona-6507750312870d03a241": "澄川｜2330 台股 Paper 學習 R2" },
    };
    const live = { id: "persona-ee7112a829d38b9135ac", name: "衡岳｜2330 台股 Paper 學習 R2", state: "approved", risk: "low", archetype: "momentum", routedStrategies: 1, successRate: null, listScope: "current" };
    const test = { id: "persona-clone-1", name: "Pantheon Dev Paper Baseline 3", state: "failed", risk: "low", archetype: "momentum", routedStrategies: 1, successRate: null, listScope: "test" };
    const bundle = { id: "artifact-persona-paper-8088", name: "strategy-persona-8088", kind: "execution_bundle", version: "1.0.0", state: "approved", risk: "low", hash: "sha256:" + "a".repeat(64), owner: "pantheon-dev-paper-provisioner", updatedAt: "2026-11-06T09:02:23Z", source_kind: "registry", list_scope: "test" };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = (items: unknown[], meta: Record<string, unknown> = {}) =>
        new Response(JSON.stringify({ data: items, items, meta, page_info: { page_size: 200, total: items.length, next_page_token: null } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      if (url.startsWith("/bff/strategies")) {
        return body([noFills], { state_counts: { draft: 7421 }, visible_state_counts: { draft: 4205, approved: 14, retired: 2 } });
      }
      if (url.startsWith("/bff/personas")) return body([live, test]);
      if (url.startsWith("/bff/artifacts")) return body([bundle], { persona_directory_status: "ok" });
      throw new Error(`Unexpected URL ${url}`);
    });

    const strategies = await lists.strategies({ page_size: 20 });
    expect(strategies.items[0]).toMatchObject({
      pnl: null,
      metricsReason: "no_fills",
      runtimeStatus: "running",
      runtimeStatusReason: null,
      totalTrades: 0,
    });
    expect((strategies.meta as { visible_state_counts?: unknown }).visible_state_counts).toEqual({ draft: 4205, approved: 14, retired: 2 });

    const personas = await lists.personas();
    expect(personas.items.map((p) => (p as { listScope?: string }).listScope)).toEqual(["current", "test"]);
    // A recorded-nothing win rate stays null; the loader never turns it into 0.
    expect(personas.items.every((p) => (p as { successRate: unknown }).successRate === null)).toBe(true);

    const artifacts = await lists.artifacts();
    expect(artifacts.items[0]).toMatchObject({ list_scope: "test", source_kind: "registry", kind: "execution_bundle" });
  });

  it("rejects with BACKEND_UNAVAILABLE and returns no partial rows when lists.personas encounters a repeated next_page_token cycle", async () => {
    vi.stubEnv("MODE", "development");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });

    const fetchUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchUrls.push(url);
      if (url === "/bff/personas?page_size=200") {
        return new Response(
          JSON.stringify({
            data: [{ id: "persona-p1", name: "Persona Page 1" }],
            page_info: { page_size: 200, total: 2, next_page_token: "200" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/bff/personas?page_size=200&page_token=200") {
        return new Response(
          JSON.stringify({
            data: [{ id: "persona-c6ef44745087d11cc138", name: "Persona Page 2" }],
            page_info: { page_size: 200, total: 2, next_page_token: "200" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    await expect(lists.personas()).rejects.toMatchObject({
      code: "BACKEND_UNAVAILABLE",
      message: expect.stringContaining('repeated next_page_token="200"'),
    });
    expect(fetchUrls).toEqual([
      "/bff/personas?page_size=200",
      "/bff/personas?page_size=200&page_token=200",
    ]);
    expect(liveStatus.get().lastError).toContain('repeated next_page_token="200"');
  });
});

describe("VI-1 useLiveListV1", () => {
  it("loads items + exposes envelope fields", async () => {
    const env: ListEnvelope<{ id: string; name: string }> = {
      items: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
      cursor: { next: "x" }, pageSize: 2, estimatedTotal: 2, totalCountExact: true,
    };
    const loader = vi.fn().mockResolvedValue(env);
    const { result } = renderHook(() => useLiveListV1(loader, ["X"], { auto: false }));
    await waitFor(() => expect(result.current.items.length).toBe(2));
    expect(result.current.pageSize).toBe(2);
    expect(result.current.totalCountExact).toBe(true);
    expect(result.current.pending).toBe(0);
  });

  it("auto:false bumps pending; refresh applies", async () => {
    let n = 0;
    const loader = vi.fn().mockImplementation(async () =>
      ({ items: [{ id: `${n++}` }], cursor: {}, pageSize: 1, totalCountExact: true } as ListEnvelope<{ id: string }>),
    );
    const { result } = renderHook(() => useLiveListV1(loader, ["Strategy"], { auto: false }));
    await waitFor(() => expect(result.current.items.length).toBe(1));
    act(() => { realtime.emit("data", { kind: "Strategy" }); });
    await waitFor(() => expect(result.current.pending).toBe(1));
    act(() => { result.current.refresh(); });
    await waitFor(() => expect(result.current.pending).toBe(0));
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("ignores unrelated kinds", async () => {
    const loader = vi.fn().mockResolvedValue({
      items: [], cursor: {}, pageSize: 0, totalCountExact: true,
    } as ListEnvelope<unknown>);
    const { result } = renderHook(() => useLiveListV1(loader, ["Persona"], { auto: false }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => { realtime.emit("data", { kind: "Strategy" }); });
    expect(result.current.pending).toBe(0);
  });

  it("marks strict live list transport failures as typed errors", async () => {
    vi.stubEnv("MODE", "development");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "https://bff.example.test" });

    const loader = vi.fn().mockRejectedValue(makeBffError({
      code: "BACKEND_UNAVAILABLE",
      message: "Injected strict list failure",
    }));
    const { result } = renderHook(() => useLiveListV1(loader, ["Strategy"], { auto: false }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.meta).toMatchObject({
      degradation: {
        strictFallbackBlocked: true,
        reason: "Injected strict list failure",
      },
    });
    expect(liveStatus.get().effective).toBe("mock");
    expect(liveStatus.get().lastError).toContain("strict:");
  });

  it("reloads when reloadKey changes and exposes cursor on the hook result", async () => {
    const loader = vi.fn()
      .mockResolvedValueOnce({
        items: [{ id: "strategy-persona-59b2143dcecf205acbf1" }],
        cursor: { next: "20" },
        pageSize: 1,
        estimatedTotal: 134,
        totalCountExact: true,
        meta: { state_counts: { approved: 133, review: 1, draft: 4764, retired: 2 } },
      })
      .mockResolvedValueOnce({
        items: [{ id: "strategy-persona-59b2143dcecf205acbf1-page2" }],
        cursor: {},
        pageSize: 1,
        estimatedTotal: 134,
        totalCountExact: true,
        meta: { state_counts: { approved: 133, review: 1, draft: 4764, retired: 2 } },
      });

    const { result, rerender } = renderHook(
      ({ reloadKey }) => useLiveListV1(loader, ["Strategy"], { auto: false, reloadKey }),
      { initialProps: { reloadKey: "strategies:default:" } },
    );

    await waitFor(() => expect(result.current.items).toEqual([{ id: "strategy-persona-59b2143dcecf205acbf1" }]));
    expect(result.current.cursor?.next).toBe("20");
    expect(result.current.estimatedTotal).toBe(134);

    rerender({ reloadKey: "strategies:default:20" });
    await waitFor(() => expect(result.current.items).toEqual([{ id: "strategy-persona-59b2143dcecf205acbf1-page2" }]));
    expect(result.current.cursor?.next).toBeUndefined();
    expect(loader).toHaveBeenCalledTimes(2);
  });

  describe("alerts timeout_fallback vs bff_composed handling (FE-ALERTS-NOT-EMPTY-20261107)", () => {
    const buildTimeoutFallbackPayload = (reason: string = "read_timeout") => ({
      alerts: [],
      summary: {
        total_active: 0,
        highest_severity: null,
        by_severity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
        by_category: { incident: 0, runtime: 0, risk: 0, governance: 0 },
      },
      meta: {
        snapshot_at: "2026-11-07T00:00:00Z",
        acknowledgement_supported: true,
        surfaces: {
          alerts: {
            status: "degraded",
            source: "timeout_fallback",
            message: "Alert aggregation timed out under concurrent read fanout; degraded empty response returned.",
            reason,
          },
        },
      },
    });

    const realAlertRow = {
      alert_id: "alert-incident-inc-001",
      severity: "critical",
      category: "incident",
      raised_at: "2026-04-18T06:05:00Z",
      summary: "Active incident: Unexpected drawdown in persona-alpha.",
      target_ref: {
        surface_id: "PKT-002",
        label: "Open incident response",
        href: "/management/incidents/inc-001",
        target_id: "inc-001",
      },
    };

    it("keeps lists.alerts resolving with meta on timeout_fallback so TopBar classifyListSource marks alerts degraded without triggering global fallback", async () => {
      await i18n.changeLanguage("en-US");
      vi.useFakeTimers();
      vi.stubGlobal("requestIdleCallback", undefined);
      vi.stubGlobal("cancelIdleCallback", undefined);
      resetRoutePrimaryReadyForTests();
      vi.stubEnv("MODE", "development");
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("VITE_BFF_MODE", "live");
      vi.stubEnv("VITE_BFF_FALLBACK", "strict");
      liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const path = url.split("?")[0];
        if (path.endsWith("/bff/management/shell-summary")) {
          return new Response(
            JSON.stringify({
              data: {
                counts: { pending_approvals: 2, open_alerts: 0, running_jobs: 1 },
                session: { operator_id: "op-1", roles: ["admin"] },
                transport: { bff_status: "ok", service: "operator-bff", api_version: "1.0" },
              },
              meta: {
                snapshot_at: "2026-11-07T00:00:00Z",
                surfaces: { shell_summary: { status: "unavailable", source: "bff_composed" } },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (path.endsWith("/bff/approvals")) {
          return new Response(
            JSON.stringify({
              items: [{ id: "a1", state: "pending" }],
              meta: { surfaces: { approvals: { status: "ok", source: "bff_composed" } } },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (path.endsWith("/bff/alerts")) {
          return new Response(JSON.stringify(buildTimeoutFallbackPayload("read_timeout")), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (path.endsWith("/bff/me")) {
          return new Response(JSON.stringify(mockMe()), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (path.endsWith("/health")) {
          return new Response(JSON.stringify({ status: "ok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({}), { status: 404 });
      });

      const env = await lists.alerts();
      expect(env.items).toEqual([]);
      expect(env.meta).toMatchObject({
        acknowledgement_supported: true,
        surfaces: {
          alerts: {
            status: "degraded",
            source: "timeout_fallback",
            reason: "read_timeout",
          },
        },
      });

      const topBarRender = render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ["/management"] },
          React.createElement(TopBar),
        ),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      act(() => {
        markRoutePrimaryReady("/management");
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });

      const badge = screen.getByText("SNAPSHOT DATA");
      expect(badge).toBeInTheDocument();
      expect(badge).toHaveAttribute("title", expect.stringContaining("alerts"));
      expect(liveStatus.get().effective).toBe("live");
      expect(liveStatus.get().lastError).toBeUndefined();

      topBarRender.unmount();
      resetRoutePrimaryReadyForTests();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it("rejects listAlerts outside strictLiveRead for timeout_fallback across read_timeout, read_saturated, and read_error without switching liveStatus to fallback", async () => {
      vi.stubEnv("MODE", "development");
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("VITE_BFF_MODE", "live");
      vi.stubEnv("VITE_BFF_FALLBACK", "strict");
      liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });

      for (const reason of ["read_timeout", "read_saturated", "read_error"]) {
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
          new Response(JSON.stringify(buildTimeoutFallbackPayload(reason)), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );

        await expect(listAlerts()).rejects.toThrow(
          /Alert aggregation timed out under concurrent read fanout; degraded empty response returned\./,
        );
        expect(liveStatus.get().effective).toBe("live");
        expect(liveStatus.get().lastError).toBeUndefined();
      }
    });

    it("resolves healthy empty bff_composed payloads as [] and preserves real alert rows when a contributing surface is degraded", async () => {
      vi.stubEnv("MODE", "development");
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("VITE_BFF_MODE", "live");
      vi.stubEnv("VITE_BFF_FALLBACK", "strict");
      liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });

      const healthyEmptyPayload = {
        alerts: [],
        summary: {
          total_active: 0,
          highest_severity: null,
          by_severity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
          by_category: { incident: 0, runtime: 0, risk: 0, governance: 0 },
        },
        meta: {
          snapshot_at: "2026-11-07T00:00:00Z",
          acknowledgement_supported: true,
          surfaces: {
            alerts: { status: "ok", source: "bff_composed" },
          },
        },
      };

      const degradedContributingPayload = {
        alerts: [realAlertRow],
        summary: {
          total_active: 1,
          highest_severity: "critical",
          by_severity: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
          by_category: { incident: 1, runtime: 0, risk: 0, governance: 0 },
        },
        meta: {
          snapshot_at: "2026-11-07T00:00:00Z",
          acknowledgement_supported: true,
          surfaces: {
            alerts: {
              status: "degraded",
              source: "bff_composed",
              message: "Operator alert feed is available, but one or more contributing surfaces are degraded.",
            },
            telemetry_summary: {
              status: "degraded",
              source: "service_store",
              message: "Telemetry summary missing for one or more runtimes.",
            },
          },
        },
      };

      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response(JSON.stringify(healthyEmptyPayload), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify(degradedContributingPayload), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );

      await expect(listAlerts()).resolves.toEqual([]);

      const rows = await listAlerts();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: "alert-incident-inc-001",
        title: "Active incident: Unexpected drawdown in persona-alpha.",
        severity: "critical",
        source: "incident",
        openedAt: "2026-04-18T06:05:00Z",
        relatedTarget: "inc-001",
        acknowledged: false,
      });
      expect(liveStatus.get().effective).toBe("live");
    });
  });
});
