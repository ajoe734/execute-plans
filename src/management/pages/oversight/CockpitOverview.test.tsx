// FE-COCKPIT-TRADING-OVERVIEW-20261201 — the cockpit rendered from hosted-shape payloads
// (3 trading personas + 169 retired probes) run through the real adapters.
import { render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import {
  adaptCockpitSnapshot,
  adaptTradingCapital,
  summarizeCockpitDataSources,
} from "@/lib/bff-v1/management";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import { adaptDataSourceV2OrLegacy } from "@/lib/bff-v1/managementConsoleReads";
import { adaptCockpitSummaryRead } from "@/lib/bff-v1/managementDataSources";
import { OneRingCockpitPage } from "./_core";

const mocks = vi.hoisted(() => ({ useV5Live: vi.fn() }));
vi.mock("@/management/pages/v5/useV5Live", () => ({ useV5Live: mocks.useV5Live }));

const TRADERS = [
  { id: "persona-ee7112a829d38b9135ac", name: "衡岳", pnl: 843.08, fills: 3, rt: "rt-3b65a843" },
  { id: "persona-6507750312870d03a241", name: "澄川", pnl: 436.05, fills: 1, rt: "rt-3252fa75" },
  { id: "persona-2448c7053e33ea48da47", name: "青禾", pnl: 124.09, fills: 3, rt: "rt-ad81501b" },
];
const probes = Array.from({ length: 169 }, (_, i) => ({
  persona_id: `persona-probe-${i}`, persona_name: `release-probe-${i}`, rank: null, eligible: false,
}));

// Cockpit trading_pulse.rankings exactly as the backend ships them: probes unranked, rank order authoritative.
const pulseRankings = [
  ...probes.map((p) => ({ ...p, ranking_eligible: false })),
  ...TRADERS.map((t, i) => ({
    persona_id: t.id, persona_name: t.name, rank: i + 1, pnl: t.pnl, return: t.pnl / 100000,
    fill_count: t.fills, currency: "TWD", as_of: "2026-11-30T05:30:00Z", ranking_eligible: true,
  })),
];

const portfolioRaw = {
  data: {
    totalNav: 301403.22, totalCash: 256910.5, grossExposure: 44492.72, leverage: 0.147619,
    unrealizedPnl: 1403.22, pnlToday: null, total_pnl: 1403.22, currency: "TWD",
    as_of: "2026-11-30T05:30:00Z", last_fill_at: "2026-11-30T05:30:00Z", unavailable_reasons: { pnlToday: "no_current_session_valuation" },
    persona_breakdown: TRADERS.map((t) => ({ persona_id: t.id, persona_name: t.name, nav: 100000 + t.pnl, pnl: t.pnl })),
  },
};

const incident = (id: string, extra: Record<string, unknown>) => ({
  id, severity: "medium", opened_at: "2026-11-20T00:00:00Z", persona_name: "澄川",
  what_happened: "English internal prose drift:runtime_state observed=degraded", ...extra,
});
const cockpitRaw = {
  data: {
    id: "management-cockpit", snapshot_at: "2026-12-01T06:44:00Z",
    runtime_health: { overall_status: "ok" }, operator_home: { cards: [{ card_id: "health", label: "Health", status: "ok" }] },
    system_health: {
      status: "ok", trading_runtimes_running: 0, trading_runtimes_total: 3, trading_runtimes_paused: 3,
      session_state: "outside_session", active_attention_count: 3, stale_attention_count: 2,
    },
    incomplete_sections: [],
    trading_pulse: { rankings: pulseRankings },
    today: {
      items: [
        { persona_id: TRADERS[0].id, persona_name: "衡岳", daily_cycle: { status: "completed", updated_at: "2026-11-30T05:40:00Z" },
          latest_decision: { action: "buy", quantity: 45, status: "filled", journey_id: "j1" } },
        { persona_id: TRADERS[1].id, persona_name: "澄川", daily_cycle: { status: "failed", failure_reason: "boom" },
          latest_decision: { action: "buy", quantity: 452, status: "failed", reason: "insufficient_cash" } },
        { persona_id: TRADERS[2].id, persona_name: "青禾", daily_cycle: { status: "unobserved" },
          latest_decision: { action: "hold", status: "available" } },
      ],
      meta: { surfaces: { today: { status: "ok" } } },
    },
    attention: {
      items: [
        incident("inc-1", { category: "drift", persona_name: "澄川" }),
        incident("inc-2", { category: "drift", persona_name: "青禾" }),
        incident("inc-3", { category: "infrastructure", persona_name: null }),
        incident("inc-4", { category: "drift", stale: true, stale_reason: "binding_not_current_trading_binding" }),
        incident("inc-5", { category: "infrastructure", stale: true, stale_reason: "component_currently_healthy" }),
      ],
    },
    // old-shape fields must not leak onto the page
    alerts: { items: [{ title: "Alerts duplicate card" }] },
  },
  meta: { surfaces: { management_cockpit: { status: "ok" } } },
};

const sourceItem = (health: string) => ({ schema_version: "management_data_source.v2", source_instance_id: "s", definition: {}, instance: {}, observed: { health_state: health, observed_at: "2026-11-20T08:14:00Z" } });
const sourcesRaw = { items: [...Array.from({ length: 17 }, () => sourceItem("healthy")), ...Array.from({ length: 22 }, () => sourceItem("degraded"))] };

// GET /bff/management/data-sources/summary in the shape recorded by BFF-COCKPIT-HOSTED-SCALE-ROUTES-20261201 (39 hosted sources).
const summaryBody = {
  data: {
    id: "management-data-sources-summary",
    items: sourcesRaw.items.map((_, i) => ({
      id: `src-${i}`, name: `source-${i}`, status: i < 17 ? "healthy" : "degraded",
      observed_at: "2026-11-20T08:14:00Z", freshness: i < 17 ? "fresh" : "stale", reason: i < 17 ? null : "upstream_timeout",
    })),
    summary: { total_items: 39, returned_items: 39, degraded_items: 22, observed_at: "2026-11-20T08:14:00Z", status: "ok", source: "v2" },
    status: "ok", source: "v2",
  },
  page_info: { next_page_token: null, total: 39, page_size: 200, returned: 39, has_more: false },
  meta: { view: "summary", status: "ok" },
};

const quarterlyRows = TRADERS.map((t, i) => ({ personaId: t.id, quarter: "2026-Q4", eligibility: i < 2 ? "eligible" : "disqualified", evidenceRefs: [] }));

function renderCockpit(lang: string, raw: unknown = cockpitRaw) {
  void i18n.changeLanguage(lang);
  mocks.useV5Live.mockImplementation((_l, _d, opts?: { cacheKey?: string }) => {
    const key = (opts?.cacheKey ?? "").replace("oversight.", "").replace("dataSources.cockpitSummary", "dataSources");
    const data: Record<string, unknown> = {
      cockpit: adaptCockpitSnapshot(raw),
      "portfolioBook.summary": adaptTradingCapital(portfolioRaw),
      // older-BFF shape of the countdown read: default rows, formula read separately
      "quarterlyRanking.countdown": { view: "full", rows: quarterlyRows },
      "quarterlyRanking.formula": { version: "pm12-return-on-capital-v2" },
      dataSources: adaptCockpitSummaryRead(summaryBody),
    };
    return { data: data[key], loading: false, error: null, refresh: vi.fn() };
  });
  return render(<I18nextProvider i18n={i18n}><MemoryRouter><OneRingCockpitPage /></MemoryRouter></I18nextProvider>);
}

describe("cockpit from hosted-shape payloads", () => {
  beforeEach(() => mocks.useV5Live.mockReset());

  it("issues exactly five hooks (was seven; countdown replaces list) and the real loaders request none of the dropped routes", async () => {
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    renderCockpit("zh-TW");
    const keys = new Set(mocks.useV5Live.mock.calls.map((c) => c[2]?.cacheKey));
    expect(keys).toEqual(new Set([
      "oversight.cockpit", "oversight.portfolioBook.summary",
      "oversight.quarterlyRanking.countdown", "oversight.quarterlyRanking.formula", "oversight.dataSources.cockpitSummary",
    ]));
    const loaders = new Map<string, (signal: AbortSignal) => Promise<unknown>>();
    for (const c of mocks.useV5Live.mock.calls) loaders.set(c[2]?.cacheKey, c[0]);
    for (const load of loaders.values()) await Promise.resolve(load(new AbortController().signal)).catch(() => undefined);
    const urls = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(urls.length).toBeGreaterThanOrEqual(5);
    expect(urls.some((u) => /persona-league|persona-fleet/.test(u))).toBe(false);
    expect(urls.some((u) => /management\/cockpit/.test(u))).toBe(true);
    expect(urls.some((u) => /management\/data-sources\/summary/.test(u))).toBe(true);
    // the control room never reads the full registry list
    expect(urls.some((u) => /management\/data-sources(\?|$)/.test(u))).toBe(false);
    fetchSpy.mockRestore();
  });

  it("competition shows the backend order for the three traders and no retired probe", () => {
    renderCockpit("zh-TW");
    const rows = screen.getAllByTestId("cockpit-competition-row");
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => within(r).getAllByRole("link")[0].textContent)).toEqual(["衡岳", "澄川", "青禾"]);
    expect(rows[0]).toHaveTextContent("#1");
    expect(rows[0]).toHaveTextContent("+0.84%");
    expect(rows[0]).toHaveTextContent("+TWD 843.08");
    expect(rows[1]).toHaveTextContent("+TWD 436.05");
    expect(document.body.textContent).not.toContain("release-probe");
  });

  it("capital shows TWD values, per-trader lines and the reason for the unavailable today value", () => {
    renderCockpit("zh-TW");
    const card = screen.getByTestId("cockpit-capital");
    expect(card).toHaveTextContent("TWD 301,403.22");
    expect(card).toHaveTextContent("TWD 256,910.5");
    expect(card).toHaveTextContent("TWD 44,492.72");
    expect(card).toHaveTextContent("+TWD 1,403.22");
    expect(card).toHaveTextContent("無法計算（今日尚無估值）");
    // as_of is the valuation time and is no longer labelled as the data time; the last fill is its own line
    expect(screen.getByTestId("capital-last-fill")).toHaveTextContent("最後成交 2026-11-30 13:30（台北）");
    expect(card).not.toHaveTextContent("資料時間");
    expect(within(screen.getByTestId("cockpit-capital-personas")).getAllByRole("listitem")).toHaveLength(3);
  });

  it("today row reads decisions in Chinese and links to the trade journey", () => {
    renderCockpit("zh-TW");
    const rows = screen.getAllByTestId("cockpit-today-row");
    expect(rows[0]).toHaveTextContent("買進 45 股 已成交");
    expect(rows[1]).toHaveTextContent("買進 452 股 執行失敗：現金不足");
    expect(rows[1]).not.toHaveTextContent("處理中");
    expect(rows[2]).toHaveTextContent("持有，不動作");
    expect(within(rows[0]).getByRole("link").getAttribute("href")).toContain("/management/trade-journeys");
  });

  it("attention lists each item once with persona and Chinese text, stale items apart, no English prose", () => {
    renderCockpit("zh-TW");
    expect(screen.getAllByTestId("cockpit-attention-row")).toHaveLength(3);
    expect(screen.getAllByTestId("cockpit-attention-stale-row")).toHaveLength(2);
    const card = screen.getByTestId("cockpit-attention");
    expect(card).toHaveTextContent("澄川 的執行狀態偏離預期");
    expect(within(screen.getByTestId("cockpit-attention-stale")).getByText(/該元件目前讀取為正常/)).toBeInTheDocument();
    expect(card).not.toHaveTextContent("observed=degraded");
    expect(card).not.toHaveTextContent("drift:runtime_state");
    expect(document.body.textContent).not.toContain("Alerts duplicate card");
  });

  it("attention shows unavailable text, not all-clear, when the BFF incident read failed (empty items, unavailable surface)", () => {
    const raw = JSON.parse(JSON.stringify(cockpitRaw));
    raw.data.attention = { items: [], meta: { surfaces: { attention: { status: "unavailable", source: "bff_composed" } } } };
    raw.data.incomplete_sections = [];
    renderCockpit("zh-TW", raw);
    const card = screen.getByTestId("cockpit-attention");
    expect(card).not.toHaveTextContent("目前沒有需要你處理的事");
    expect(card).toHaveTextContent("待處理事項區段尚未完成讀取");
  });

  it("health is one line; LLM auth panel, Loops/OODA line and page-one footnotes are gone", () => {
    renderCockpit("zh-TW");
    const line = screen.getByTestId("cockpit-health-line");
    expect(line).toHaveTextContent("系統健康：正常");
    expect(line).toHaveTextContent("休市中");
    expect(within(line).getByRole("link", { name: "LLM 供應商授權" })).toHaveAttribute("href", "/management/llm-provider-auth");
    expect(screen.queryByTestId("cockpit-projection-unavailable")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/current returned page|已載入項目/);
  });

  it("quarterly counts eligible vs not eligible; data sources read the registry and flag an old one", () => {
    renderCockpit("zh-TW");
    const q = screen.getByTestId("cockpit-quarterly");
    const eligibleRow = within(q).getByText("合格").parentElement as HTMLElement;
    expect(within(eligibleRow).getByText("2")).toBeInTheDocument();
    const notRow = within(q).getByText("未達資格").parentElement as HTMLElement;
    expect(within(notRow).getByText("1")).toBeInTheDocument();
    const ds = screen.getByTestId("cockpit-data-sources");
    expect(ds).toHaveTextContent("39");
    expect(ds).toHaveTextContent("22");
    expect(screen.getByTestId("data-sources-registry-old")).toHaveTextContent("沒有更新");
    expect(summarizeCockpitDataSources(sourcesRaw.items.map((r, i) => adaptDataSourceV2OrLegacy(r, i)))).toMatchObject({ total: 39, degraded: 22 });
  });

  it("section order top to bottom: competition, capital, today, attention, quarterly, data sources", () => {
    renderCockpit("zh-TW");
    const order = ["cockpit-competition", "cockpit-capital", "cockpit-today", "cockpit-attention", "cockpit-quarterly", "cockpit-data-sources"]
      .map((id) => screen.getByTestId(id));
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("renders the en-US equivalents", () => {
    renderCockpit("en-US");
    expect(screen.getByText("Trader competition")).toBeInTheDocument();
    expect(screen.getByTestId("cockpit-today")).toHaveTextContent("Buy 45 shares filled");
    expect(screen.getByTestId("cockpit-attention")).toHaveTextContent("What needs you");
  });
});
