// FE-COCKPIT-TENANT-READ-MODEL-20261209 — control room cards on the tenant read model overview: per-section built_at
// (更新於), last fill time (最後成交), failed section refresh with its reason, and the building state.
// Rows use the hosted shapes: 3 trading personas, 169 retired probes, capital with no_current_session_valuation.
import { cleanup, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { within } from "@testing-library/react";
import { act } from "@testing-library/react";
import { focusManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { adaptCockpitSnapshot, adaptTradingCapital } from "@/lib/bff-v1/management";
import { OneRingCockpitPage } from "@/management/pages/oversight/_core";

const mocks = vi.hoisted(() => ({ useV5Live: vi.fn() }));
vi.mock("@/management/pages/v5/useV5Live", () => ({ useV5Live: mocks.useV5Live }));

const TRADERS = [
  { id: "persona-ee7112a829d38b9135ac", name: "衡岳", pnl: 843.08, fills: 3 },
  { id: "persona-6507750312870d03a241", name: "澄川", pnl: 436.05, fills: 1 },
  { id: "persona-2448c7053e33ea48da47", name: "青禾", pnl: 124.09, fills: 3 },
];
const probes = Array.from({ length: 169 }, (_, i) => ({
  persona_id: `persona-probe-${i}`, persona_name: `release-probe-${i}`, rank: null, ranking_eligible: false,
}));
const rankings = [
  ...probes,
  ...TRADERS.map((t, i) => ({
    persona_id: t.id, persona_name: t.name, rank: i + 1, pnl: t.pnl, return: t.pnl / 100000,
    fill_count: t.fills, currency: "TWD", as_of: "2026-12-07T23:35:59Z", last_fill_at: i === 2 ? "2026-12-07T23:35:59Z" : "2026-12-03T23:36:20Z", ranking_eligible: true,
  })),
];
const incident = (id: string, extra: Record<string, unknown>) => ({
  id, severity: "medium", opened_at: "2026-11-20T00:00:00Z", persona_name: "澄川", ...extra,
});
const capitalBlock = {
  totalNav: 301403.22, totalCash: 256910.5, grossExposure: 44492.72, pnlToday: null, total_pnl: 1403.22,
  currency: "TWD", as_of: "2026-12-03T23:36:20Z", last_fill_at: "2026-12-03T23:36:20Z", unavailable_reasons: { pnlToday: "no_current_session_valuation" },
  persona_breakdown: TRADERS.map((t) => ({ persona_id: t.id, persona_name: t.name, nav: 100000 + t.pnl, pnl: t.pnl })),
};


// 2026-12-09T02:30:05Z is 2026-12-09 10:30 in Asia/Taipei.
const BUILT = "2026-12-09T02:30:05Z";
const BUILT_TPE = "2026-12-09 10:30";
type Name = "trading_pulse" | "today" | "attention" | "capital_snapshot";
const NAMES: Name[] = ["trading_pulse", "capital_snapshot", "today", "attention"];
const TEST_IDS: Record<Name, { card: string; id: string }> = {
  trading_pulse: { card: "cockpit-competition", id: "competition" },
  capital_snapshot: { card: "cockpit-capital", id: "capital" },
  today: { card: "cockpit-today", id: "today" },
  attention: { card: "cockpit-attention", id: "attention" },
};
const SURFACE_KEY: Record<Name, string> = { trading_pulse: "management_trading_pulse", capital_snapshot: "capital_snapshot", today: "today", attention: "attention" };

interface Opts {
  status?: string;
  /** Per-section built_at; a section missing from the map has none on its surface. */
  built?: Partial<Record<Name, string>>;
  failed?: Partial<Record<Name, { at: string; reason: string }>>;
  dropCapital?: boolean;
  noLastFill?: boolean;
  noReadModel?: boolean;
}

function overview(o: Opts = {}) {
  const surface = (n: Name) => ({
    status: o.failed?.[n] ? "degraded" : "ok",
    ...(o.built?.[n] ? { built_at: o.built[n] } : {}),
    ...(o.failed?.[n] ? { last_refresh_error: o.failed[n] } : {}),
  });
  const rows = o.noLastFill ? rankings.map((r) => { const { last_fill_at: _drop, ...rest } = r as Record<string, unknown>; return rest; }) : rankings;
  const { last_fill_at: _cap, ...capitalNoFill } = capitalBlock;
  return {
    data: {
      id: "management-cockpit", view: "overview", snapshot_at: BUILT,
      runtime_health: { overall_status: "ok" },
      system_health: { status: "ok", trading_runtimes_running: 0, trading_runtimes_total: 3, trading_runtimes_paused: 3, session_state: "outside_session", active_attention_count: 1, stale_attention_count: 1 },
      incomplete_sections: [],
      trading_pulse: { rankings: rows },
      today: { items: [{ persona_id: TRADERS[0].id, persona_name: "衡岳", daily_cycle: { status: "completed", updated_at: "2026-12-09T01:40:00Z" }, latest_decision: { action: "buy", quantity: 45, status: "filled" } }] },
      attention: { items: [incident("inc-1", { category: "drift" }), incident("inc-4", { category: "drift", stale: true, stale_reason: "component_currently_healthy" })] },
      ...(o.dropCapital ? {} : { portfolio_book_summary: o.noLastFill ? capitalNoFill : capitalBlock }),
    },
    meta: {
      view: "overview",
      ...(o.noReadModel ? {} : { read_model: { built_at: BUILT, age_seconds: 4, status: o.status ?? "current", refresh_after_seconds: 30, key: "tenant" } }),
      surfaces: { management_cockpit: { status: "ok" }, ...Object.fromEntries(NAMES.map((n) => [SURFACE_KEY[n], surface(n)])) },
    },
  };
}

function building() {
  const unavailable = { status: "unavailable", reason: "read_model_building" };
  return {
    data: {
      id: "management-cockpit", view: "overview", snapshot_at: null, runtime_health: { overall_status: "unknown" },
      incomplete_sections: ["trading_pulse", "today", "attention"],
      portfolio_book_summary: { currency: "TWD", unavailable_reasons: { capital_snapshot: "read_model_building" }, persona_breakdown: [] },
    },
    meta: {
      view: "overview", read_model: { built_at: null, age_seconds: null, status: "building", refresh_after_seconds: 30, key: "tenant" },
      surfaces: { management_cockpit: unavailable, management_trading_pulse: unavailable, today: unavailable, attention: unavailable, capital_snapshot: unavailable },
    },
  };
}

function renderCockpit(raw: unknown, lang = "zh-TW") {
  void i18n.changeLanguage(lang);
  mocks.useV5Live.mockImplementation((_l, _d, opts?: { cacheKey?: string }) => {
    const key = (opts?.cacheKey ?? "").replace("oversight.", "").replace("dataSources.cockpitSummary", "dataSources");
    const data: Record<string, unknown> = {
      cockpit: adaptCockpitSnapshot(raw),
      "portfolioBook.summary": adaptTradingCapital({ data: capitalBlock }),
      "quarterlyRanking.countdown": { view: "full", rows: [] },
      "quarterlyRanking.formula": { version: "pm12-return-on-capital-v2" },
    };
    return { data: data[key], loading: false, refreshing: false, error: null, refresh: vi.fn() };
  });
  return render(<I18nextProvider i18n={i18n}><MemoryRouter><OneRingCockpitPage /></MemoryRouter></I18nextProvider>);
}

describe("cockpit adapter read model markers", () => {
  it("maps meta.read_model, each surface built_at and a failed refresh", () => {
    const failed = { at: "2026-12-09T02:31:00Z", reason: "build_deadline_exceeded" };
    const snap = adaptCockpitSnapshot(overview({ built: { today: BUILT, trading_pulse: "2026-12-09T02:29:00Z" }, failed: { today: failed } }));
    expect(snap?.readModel).toEqual({ builtAt: BUILT, status: "current" });
    expect(snap?.sections?.today).toEqual({ builtAt: BUILT, refreshError: failed, degradation: { reasons: [], contributors: [] } });
    expect(snap?.sections?.trading_pulse).toEqual({ builtAt: "2026-12-09T02:29:00Z", refreshError: null });
    expect(snap?.sections).not.toHaveProperty("attention");
  });

  it("carries last_fill_at beside as_of and leaves it null when the BFF omits it", () => {
    const snap = adaptCockpitSnapshot(overview());
    expect(snap?.trading?.competition?.map((r) => [r.asOf, r.lastFillAt])).toEqual([
      ["2026-12-07T23:35:59Z", "2026-12-03T23:36:20Z"], ["2026-12-07T23:35:59Z", "2026-12-03T23:36:20Z"], ["2026-12-07T23:35:59Z", "2026-12-07T23:35:59Z"],
    ]);
    expect(snap?.capital?.lastFillAt).toBe("2026-12-03T23:36:20Z");
    const bare = adaptCockpitSnapshot(overview({ noLastFill: true, noReadModel: true }));
    expect(bare?.capital?.lastFillAt).toBeNull();
    expect(bare?.trading?.competition?.every((r) => r.lastFillAt === null)).toBe(true);
    expect(bare).not.toHaveProperty("readModel");
    expect(bare).not.toHaveProperty("sections");
  });

  it("has no last-good marker any more", () => {
    expect(adaptCockpitSnapshot(overview())).not.toHaveProperty("lastGood");
  });
});

describe("cockpit cards on the read model", () => {
  beforeEach(() => mocks.useV5Live.mockReset());

  it("current: every card shows 更新於 with the Taipei built time and no failure or building text", () => {
    renderCockpit(overview({ built: { trading_pulse: BUILT, capital_snapshot: BUILT, today: BUILT, attention: BUILT } }));
    for (const n of NAMES) {
      expect(screen.getByTestId(`${TEST_IDS[n].id}-updated`)).toHaveTextContent(`更新於 ${BUILT_TPE}（台北）`);
      expect(screen.queryByTestId(`${TEST_IDS[n].id}-refresh-failed`)).not.toBeInTheDocument();
    }
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    expect(screen.queryByText(/準備中/)).not.toBeInTheDocument();
    expect(screen.queryByText(/逾時/)).not.toBeInTheDocument();
  });

  it("en-US names the update time", () => {
    renderCockpit(overview({ built: { today: BUILT } }), "en-US");
    expect(screen.getByTestId("today-updated")).toHaveTextContent("Updated 2026-12-09 10:30 (Taipei)");
  });

  it("uses meta.read_model.built_at for a section whose surface has no built_at", () => {
    renderCockpit(overview({ built: { today: "2026-12-09T02:00:00Z" } }));
    expect(screen.getByTestId("today-updated")).toHaveTextContent("更新於 2026-12-09 10:00（台北）");
    for (const n of ["trading_pulse", "capital_snapshot", "attention"] as Name[]) {
      expect(screen.getByTestId(`${TEST_IDS[n].id}-updated`)).toHaveTextContent(`更新於 ${BUILT_TPE}（台北）`);
    }
  });

  it("refreshing: the stored values stay with their time and no notice appears", () => {
    renderCockpit(overview({ status: "refreshing", built: { trading_pulse: BUILT } }));
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    expect(screen.getByTestId("competition-updated")).toHaveTextContent(BUILT_TPE);
    expect(screen.queryByText(/準備中/)).not.toBeInTheDocument();
  });

  it("ranking and capital show 最後成交 as a second line and no longer label as_of as the data time", () => {
    renderCockpit(overview());
    // latest of the rows' last_fill_at; the as_of 2026-12-07T23:35:59Z is the valuation time, here also the latest fill of one row
    expect(screen.getByTestId("competition-last-fill")).toHaveTextContent("最後成交 2026-12-08 07:35（台北）");
    expect(screen.getByTestId("capital-last-fill")).toHaveTextContent("最後成交 2026-12-04 07:36（台北）");
    for (const id of ["cockpit-competition", "cockpit-capital"]) expect(screen.getByTestId(id)).not.toHaveTextContent("資料時間");
    expect(screen.queryByTestId("today-last-fill")).not.toBeInTheDocument();
    expect(screen.queryByTestId("attention-last-fill")).not.toBeInTheDocument();
  });

  it("a missing last_fill_at omits the line; a missing built_at and read_model leaves the page usable", () => {
    renderCockpit(overview({ noLastFill: true, noReadModel: true }));
    expect(screen.queryByTestId("competition-last-fill")).not.toBeInTheDocument();
    expect(screen.queryByTestId("capital-last-fill")).not.toBeInTheDocument();
    for (const n of NAMES) expect(screen.queryByTestId(`${TEST_IDS[n].id}-updated`)).not.toBeInTheDocument();
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    expect(screen.getByTestId("cockpit-capital")).toHaveTextContent("TWD 301,403.22");
    expect(screen.getAllByTestId("cockpit-today-row")).toHaveLength(1);
    expect(screen.getAllByTestId("cockpit-attention-row")).toHaveLength(1);
  });

  it.each([
    ["trading_pulse", "build_deadline_exceeded", "更新耗時過長"],
    ["capital_snapshot", "capital_read_error", "資金讀取失敗"],
    ["today", "dependency_unavailable", "資料來源暫時無法使用"],
    ["attention", "section_error", "更新時發生錯誤"],
  ] as Array<[Name, string, string]>)("%s: a failed refresh keeps the value and says why and how old it is", (name, reason, label) => {
    // built 3 hours before the test clock; the failure time is the BFF's
    const builtAt = new Date(Date.now() - 3 * 3_600_000).toISOString();
    renderCockpit(overview({ built: { [name]: builtAt }, failed: { [name]: { at: new Date().toISOString(), reason } } }));
    const { card, id } = TEST_IDS[name];
    const note = screen.getByTestId(`${id}-refresh-failed`);
    expect(note).toHaveTextContent(`最新一次更新失敗（${label}），顯示的是 3 小時前的資料。`);
    expect(note).not.toHaveTextContent(reason);
    expect(screen.getByTestId(`${id}-updated`)).toBeInTheDocument();
    expect(screen.getByTestId(card)).not.toHaveTextContent("逾時");
    // the other three cards are untouched
    for (const other of NAMES.filter((n) => n !== name)) expect(screen.queryByTestId(`${TEST_IDS[other].id}-refresh-failed`)).not.toBeInTheDocument();
  });

  it("en-US failed refresh uses the shared reason label", () => {
    const builtAt = new Date(Date.now() - 20 * 60_000).toISOString();
    renderCockpit(overview({ built: { today: builtAt }, failed: { today: { at: new Date().toISOString(), reason: "dependency_unavailable" } } }), "en-US");
    expect(screen.getByTestId("today-refresh-failed")).toHaveTextContent("The latest update failed (A data source was unavailable); the value shown was built 20 min ago.");
  });

  it("building: one page notice, cards wait quietly, no read timeout or re-read text", () => {
    renderCockpit(building());
    expect(screen.getAllByText("駕駛艙正在準備中，完成後會自動更新畫面。")).toHaveLength(1);
    for (const n of NAMES) {
      const card = screen.getByTestId(TEST_IDS[n].card);
      expect(card).not.toHaveTextContent(/逾時|稍後會再讀取|無法讀取|尚未完成讀取|true/);
      expect(screen.queryByTestId(`${TEST_IDS[n].id}-updated`)).not.toBeInTheDocument();
    }
  });

  it("the next read replaces the building notice", () => {
    const view = renderCockpit(building());
    expect(screen.queryByText(/駕駛艙正在準備中/)).toBeInTheDocument();
    view.unmount();
    renderCockpit(overview());
    expect(screen.queryByText(/駕駛艙正在準備中/)).not.toBeInTheDocument();
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
  });
});

describe("cockpit polling", () => {
  beforeEach(() => mocks.useV5Live.mockReset());

  it("only the overview read asks for a 30 s re-read; no timeout re-read note exists", () => {
    renderCockpit(overview());
    const options = mocks.useV5Live.mock.calls.map((c) => c[2] as { cacheKey?: string; refetchIntervalMs?: number });
    expect(options.filter((o) => o.refetchIntervalMs !== undefined)).toEqual([{ cacheKey: "oversight.cockpit", refetchIntervalMs: 30_000 }]);
    expect((i18n.getResourceBundle("zh-TW", "translation") as { mgmt: { cockpit: Record<string, unknown> } }).mgmt.cockpit).not.toHaveProperty("rereadNote");
  });
});

describe("useV5Live refetchIntervalMs", () => {
  type Hook = typeof import("@/management/pages/v5/useV5Live");
  const real = async () => await vi.importActual<Hook>("@/management/pages/v5/useV5Live");
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const mount = async (loader: () => Promise<{ n: number }>, cacheKey: string, interval?: number) => {
    const { useV5Live } = await real();
    const Probe = () => { const { data } = useV5Live(loader, [], { cacheKey, refetchIntervalMs: interval }); return <div data-testid="n">{data?.n ?? "none"}</div>; };
    return render(<Probe />);
  };
  beforeEach(async () => { vi.useFakeTimers(); (await real()).__resetV5LiveCacheForTests(); });
  afterEach(async () => { cleanup(); focusManager.setFocused(undefined); vi.useRealTimers(); (await real()).__resetV5LiveCacheForTests(); });

  it("reads again every interval while the document is visible", async () => {
    let n = 0;
    const loader = vi.fn(async () => ({ n: ++n }));
    await mount(loader, "interval.on", 30_000);
    await tick(0);
    expect(loader).toHaveBeenCalledTimes(1);
    await tick(29_999);
    expect(loader).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(loader).toHaveBeenCalledTimes(2);
    await tick(30_000);
    expect(loader).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("n")).toHaveTextContent("3");
  });

  it("does not read while the document is hidden", async () => {
    const loader = vi.fn(async () => ({ n: 1 }));
    await mount(loader, "interval.hidden", 30_000);
    await tick(0);
    focusManager.setFocused(false);
    await tick(90_000);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("keeps the default of no polling", async () => {
    const loader = vi.fn(async () => ({ n: 1 }));
    await mount(loader, "interval.off");
    await tick(0);
    await tick(300_000);
    expect(loader).toHaveBeenCalledTimes(1);
  });
});

describe("capital card without portfolio_book_summary", () => {
  beforeEach(() => mocks.useV5Live.mockReset());

  it("never shows the word true and says unavailable with a generic label", () => {
    renderCockpit(overview({ dropCapital: true }));
    const text = screen.getByTestId("cockpit-capital").textContent ?? "";
    expect(text).toContain("資金總覽暫時無法讀取，請稍後重試。");
    expect(text).toContain("資料不可用");
    expect(text).not.toMatch(/\btrue\b/);
  });

  it("uses the section's recorded reason when the surface names one", () => {
    renderCockpit(overview({ dropCapital: true, failed: { capital_snapshot: { at: BUILT, reason: "capital_read_error" } } }));
    const text = screen.getByTestId("cockpit-capital").textContent ?? "";
    expect(text).toContain("資金讀取失敗");
    expect(text).not.toMatch(/\btrue\b/);
  });

  it("en-US", () => {
    renderCockpit(overview({ dropCapital: true }), "en-US");
    expect(within(screen.getByTestId("cockpit-capital")).getByText(/data unavailable/)).toBeInTheDocument();
    expect(screen.getByTestId("cockpit-capital").textContent).not.toMatch(/\btrue\b/);
  });
});
