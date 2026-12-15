import { cleanup, render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { adaptCockpitSnapshot } from "@/lib/bff-v1/management";
import { OneRingCockpitPage } from "@/management/pages/oversight/_core";

const mocks = vi.hoisted(() => ({ useV5Live: vi.fn() }));
vi.mock("@/management/pages/v5/useV5Live", () => ({ useV5Live: mocks.useV5Live }));

// Fields consumed by the overview cards from the 2026-12-15 08:16 UTC hosted capture.
// The three lists have the same trader order. The capital block had no degraded_reasons.
const built = "2026-12-15T08:16:18.225752Z";
const snapshot = "2026-12-15T08:16:16.103923Z";
const lastFill = "2026-12-07T23:35:59Z";
const traders = [
  { persona_id: "persona-ee7112a829d38b9135ac", persona_name: "衡岳｜0050 台股 Paper 學習 R2" },
  { persona_id: "persona-2448c7053e33ea48da47", persona_name: "青禾｜2330 台股 Paper 學習 R3" },
  { persona_id: "persona-6507750312870d03a241", persona_name: "澄川｜2317 台股 Paper 學習 R2" },
];
const balances = [
  { nav: 116455.284196, pnl: 16455.284196, return: 0.16455284, fill_count: 8, last_fill_at: "2026-12-03T23:36:20Z" },
  { nav: 101905.277125, pnl: 1905.277125, return: 0.01905277, fill_count: 8, last_fill_at: lastFill },
  { nav: 99411.245313, pnl: -588.754687, return: -0.00588755, fill_count: 6, last_fill_at: lastFill },
];
const capital = {
  totalNav: 317771.806634, totalCash: 317771.806634, grossExposure: 0, pnlToday: null, total_pnl: 17771.806634,
  currency: "TWD", as_of: lastFill, last_fill_at: lastFill, unavailable_reasons: { pnlToday: "no_current_session_valuation" },
  persona_breakdown: balances.map(({ nav, pnl }, i) => ({ ...traders[i], nav, cash: nav, gross_exposure: 0, pnl, pnl_today: null })),
};
const ok = { status: "ok", source: "bff_composed", snapshot_at: snapshot, built_at: built };
const today = { ...ok, source: "persona_cycle_owner" };
const degraded = { ...ok, status: "degraded", source: "portfolio_book_valuation" };
const cycles = [
  ["2026-12-14T10:04:46Z", "tool_record_unavailable:no_proposal_submitted", "0050.TW", "tj_10d98656-75e2-5bfc-9909-31ea153a06cc"],
  ["2026-12-14T10:02:36Z", "turn_input_budget_exceeded", "2330.TW", "tj_8b7d60ef-d581-5da9-9cd4-1cb6a3addf93"],
  ["2026-12-14T10:03:20Z", "turn_input_budget_exceeded", "2317.TW", "tj_cf12dc5a-eda3-5e6a-b11a-424819ef59ad"],
];
const incidents = [
  { id: "inc-drift-52d8db658a6f", opened_at: "2026-12-09T17:50:37Z", ...traders[0] },
  { id: "inc-drift-83e246a2b463", opened_at: "2026-12-14T14:41:32Z", ...traders[1] },
  { id: "inc-drift-456fd94e274d", opened_at: "2026-12-14T14:41:36Z", ...traders[2] },
  { id: "infra-bff-cc9b3fe6cf4375dbcd753607", opened_at: "2026-11-18T10:05:00Z", category: "infrastructure", severity: "high",
    component: "consultation", persona_name: null, stale: true, stale_reason: "component_currently_healthy" },
  { id: "inc-drift-9a834d505a73", opened_at: "2026-12-04T18:07:41Z", persona_name: "Agora Servant", stale: true, stale_reason: "binding_not_current_trading_binding" },
];

function overview(surfaces: Record<string, unknown> = {}, summary: Record<string, unknown> | undefined = capital) {
  return {
    data: {
      id: "management-cockpit", view: "overview", snapshot_at: built, incomplete_sections: [],
      system_health: { status: "ok", trading_runtimes_running: 3, trading_runtimes_total: 3, trading_runtimes_paused: 0,
        session_state: "outside_session", active_attention_count: 3, stale_attention_count: 2 },
      portfolio_book_summary: summary,
      trading_pulse: { rankings: balances.map((row, i) => ({
        ...traders[i], rank: i + 1, ranking_eligible: true, return: row.return, fill_count: row.fill_count,
        pnl: row.pnl, currency: "TWD", as_of: row.last_fill_at, last_fill_at: row.last_fill_at,
      })) },
      today: {
        meta: { surfaces: { today } },
        items: cycles.map(([updated_at, failure_reason, symbol, journey_id], i) => ({
          ...traders[i], runtime_status: "active", daily_cycle: { status: "failed", updated_at, failure_reason },
          latest_decision: { action: "hold", quantity: 1, status: "open", reason: "pending_settlement", symbol, journey_id, occurred_at: "2026-12-15T06:49:49.000000Z" },
        })),
      },
      attention: {
        meta: { surfaces: { attention: ok } },
        items: incidents.map((row) => ({ category: "drift", severity: "medium", stale: false, href: `/management/incidents/${row.id}`, ...row })),
      },
    },
    meta: {
      view: "overview", snapshot_at: built, read_model: { built_at: built, age_seconds: 4.273, status: "current", refresh_after_seconds: 25.727 },
      surfaces: { management_cockpit: { status: "ok" }, trading_pulse: ok, management_trading_pulse: ok, today, attention: ok, capital_snapshot: degraded, ...surfaces },
    },
  };
}

function show(raw: ReturnType<typeof overview>, lang = "zh-TW") {
  void i18n.changeLanguage(lang);
  const model = adaptCockpitSnapshot(raw);
  mocks.useV5Live.mockImplementation((_load, _deps, opts) => ({
    data: opts.cacheKey === "oversight.cockpit" ? model : undefined, loading: false, error: null, refresh: vi.fn(),
  }));
  render(<I18nextProvider i18n={i18n}><MemoryRouter><OneRingCockpitPage /></MemoryRouter></I18nextProvider>);
  return screen.getByTestId("cockpit-capital");
}

const pnlGap = {
  field: "pnlToday", reason: "no_current_session_valuation",
  members: [
    { ...traders[0], reason: "no_current_session_valuation" },
    { ...traders[1], reason: "missing_prior_session_valuation" },
  ],
};
const contributor = (surface: string, reason: string) => ({
  ...ok, status: "degraded", degraded_contributors: [{ surface, status: "degraded", reason }],
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  void i18n.changeLanguage("zh-TW");
});

describe("cockpit overview degradation", () => {
  it("retains the recorded 12/15 overview with one extra explanation on capital alone", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(built));
    const card = show(overview());
    expect(screen.getAllByTestId(/-degraded$/)).toHaveLength(1);
    const notice = "部分資料不完整，資料來源未提供原因。";
    expect(within(card).getByTestId("capital-degraded")).toHaveTextContent(notice);
    const updated = "更新於 2026-12-15 16:16（台北）";
    const filled = "最後成交 2026-12-08 07:35（台北）";
    expect(card.textContent).toBe([
      "資金總覽開啟詳情 →淨值（NAV）TWD 317,771.81現金TWD 317,771.81持股市值TWD 0",
      "今日損益無法計算（今日尚無估值）總損益+TWD 17,771.81",
      traders[0].persona_name, "TWD 116,455.28", traders[1].persona_name, "TWD 101,905.28", traders[2].persona_name, "TWD 99,411.25",
      updated, filled, notice,
    ].join(""));
    const ranking = screen.getAllByTestId("cockpit-competition-row");
    expect(ranking.map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent))).toEqual([
      ["#1", traders[0].persona_name, "+16.46%", "+TWD 16,455.28", "8"],
      ["#2", traders[1].persona_name, "+1.91%", "+TWD 1,905.28", "8"],
      ["#3", traders[2].persona_name, "-0.59%", "-TWD 588.75", "6"],
    ]);
    expect(screen.getByTestId("competition-last-fill")).toHaveTextContent(filled);
    expect(screen.getAllByTestId("cockpit-today-row").map((r) => r.textContent)).toEqual(
      ["18:04", "18:02", "18:03"].map((time, i) => `${traders[i].persona_name}失敗2026-12-14 ${time}持有，不動作`),
    );
    expect(screen.getAllByTestId("cockpit-attention-row").map((r) => r.textContent)).toEqual(
      traders.map((row, i) => `中 ${row.persona_name} 的執行狀態偏離預期（降級）已開啟 ${i ? "17 小時" : "5 天"}`),
    );
    expect(screen.getAllByTestId("cockpit-attention-stale-row")).toHaveLength(2);
    expect(screen.getAllByText(updated)).toHaveLength(4);
  });

  it.each([
    ["zh-TW", "not_a_trading_day", "今日休市"],
    ["zh-TW", "session_not_open", "尚未開盤"],
    ["en-US", "not_a_trading_day", "Market closed today"],
    ["en-US", "session_not_open", "Market hasn’t opened yet"],
  ])("renders %s %s as muted text", (lang, reason, label) => {
    const card = show(overview({ capital_snapshot: { ...degraded, status: "ok" } }, {
      ...capital, unavailable_reasons: { pnlToday: reason },
    }), lang);
    expect(within(card).getByText(label)).toHaveClass("text-muted-foreground");
    expect(card).not.toHaveTextContent(/無法計算|Cannot be computed|session_not_open|not_a_trading_day/);
    expect(screen.queryByTestId(/-degraded$/)).not.toBeInTheDocument();
  });

  it("recognises the snake case reason and value", () => {
    const { pnlToday, ...rest } = capital;
    const card = show(overview({ capital_snapshot: ok }, { ...rest, pnl_today: pnlToday, unavailable_reasons: { pnl_today: "session_not_open" } }));
    expect(within(card).getByText("尚未開盤")).toHaveClass("text-muted-foreground");
  });

  it("keeps a zero daily amount on the all-cash books", () => {
    const card = show(overview({ capital_snapshot: ok }, {
      ...capital, pnlToday: 0.0, unavailable_reasons: {}, persona_breakdown: capital.persona_breakdown.map((row) => ({ ...row, pnl_today: 0.0 })),
    }));
    expect(within(card).getByText("今日損益").parentElement).toHaveTextContent(/^今日損益TWD 0$/);
    expect(card).not.toHaveTextContent(/無法計算|資料不可用/);
  });

  it("names each trader's own gap in the cell and the field footer, retaining NAV and the other three causes", () => {
    const pulse = contributor("telemetry_summary", "dependency_unavailable");
    const card = show(overview({
      capital_snapshot: { ...degraded, degraded_reasons: [pnlGap] },
      trading_pulse: pulse, management_trading_pulse: pulse,
      today: contributor("persona_cycle_owner", "cycle_owner_unconfigured"),
      attention: contributor("incidents", "reason_not_reported"),
    }));
    expect(card).toHaveTextContent("淨值（NAV）TWD 317,771.81");
    expect(card).toHaveTextContent("總損益+TWD 17,771.81");
    expect(screen.queryByTestId("cockpit-capital-unavailable")).not.toBeInTheDocument();
    const members = `${traders[0].persona_name}（今日尚無估值） · ${traders[1].persona_name}（缺少前一交易日的估值）`;
    expect(within(card).getByText("今日損益").parentElement).toHaveTextContent(`無法計算（${members}）`);
    expect(screen.getAllByTestId(/-degraded$/)).toHaveLength(4);
    expect(within(card).getByTestId("capital-degraded")).toHaveTextContent(`今日損益 — ${members}`);
    expect(screen.getByTestId("competition-degraded")).toHaveTextContent("交易程式運作數據 — 資料來源暫時無法使用");
    expect(screen.getByTestId("today-degraded")).toHaveTextContent("交易員每日循環服務 — 尚未設定每日循環服務");
    expect(screen.getByTestId("attention-degraded")).toHaveTextContent("事件紀錄 — 資料來源未提供原因");
    expect(document.body.textContent).not.toMatch(/no_current_session_valuation|missing_prior_session_valuation|persona-ee7112|telemetry_summary|reason_not_reported/);
  });

  it("shows all fields and contributors in one line per card, using field reasons when members are empty", () => {
    const gap = { field: "totalCash", reason: "currency_mismatch", members: [] };
    const card = show(overview({
      capital_snapshot: { ...degraded, degraded_reasons: [gap, { ...pnlGap, field: "pnl_today" }] },
      today: { ...today, status: "degraded", degraded_contributors: [
        { surface: "persona_cycle_owner", status: "unavailable", reason: "cycle_owner_unavailable" },
        { surface: "operator_scope", status: "degraded", reason: "operator_scope_unverified" },
      ] },
      attention: { status: "degraded" },
    }, { ...capital, totalCash: null, unavailable_reasons: { ...capital.unavailable_reasons, totalCash: "currency_mismatch" } }), "en-US");
    const footer = within(card).getByTestId("capital-degraded");
    expect(footer).toHaveTextContent("Cash — currencies differ");
    expect(footer).toHaveTextContent(`PnL today — ${traders[0].persona_name} (no valuation yet today)`);
    expect(within(card).getByText("PnL today").parentElement).toHaveTextContent(`${traders[1].persona_name} (no valuation for the previous trading day)`);
    const causes = screen.getByTestId("today-degraded");
    expect(causes).toHaveTextContent("Trader daily cycle service — Cycle owner service unavailable");
    expect(causes).toHaveTextContent("Operator access scope — operator access scope could not be verified");
    expect(screen.getByTestId("attention-degraded")).toHaveTextContent("The source gave no reason.");
  });

  it("does not show unknown codes, even in member and failed-refresh reasons", () => {
    const unknown = "unreleased_reason_xyz";
    const card = show(overview({
      capital_snapshot: { ...degraded, degraded_reasons: [
        { ...pnlGap, members: [{ ...traders[0], reason: unknown }] },
        { field: "unreleased_field_xyz", reason: unknown, members: [] },
      ] },
      today: { ...contributor("unreleased_source_xyz", unknown), last_refresh_error: { at: built, reason: unknown } },
    }));
    expect(within(card).getByText("今日損益").parentElement).toHaveTextContent(`${traders[0].persona_name}（資料不可用）`);
    expect(screen.getByTestId("today-degraded")).toHaveTextContent("其他資料來源 — 資料不可用");
    expect(screen.getByTestId("today-refresh-failed")).toHaveTextContent("資料不可用");
    expect(document.body.textContent).not.toContain("unreleased_");
  });

  it("keeps a missing price separate from a trader whose telemetry is unavailable", () => {
    const gap = {
      field: "total_pnl", reason: "marks_unavailable",
      members: [{ ...traders[1], reason: "marks_unavailable" }, { ...traders[2], reason: "telemetry_unavailable" }],
    };
    const card = show(overview({ capital_snapshot: { ...degraded, degraded_reasons: [gap, pnlGap] } }, {
      ...capital, total_pnl: null, unavailable_reasons: { ...capital.unavailable_reasons, total_pnl: gap.reason },
    }));
    const footer = within(card).getByTestId("capital-degraded");
    expect(footer).toHaveTextContent(`總損益 — ${traders[1].persona_name}（無市場價格）`);
    expect(footer).toHaveTextContent(`${traders[2].persona_name}（無法取得交易程式的運作數據）`);
    expect(within(card).getByText("今日損益").parentElement).not.toHaveTextContent(traders[2].persona_name);
  });

  it("ignores causes on ok surfaces, including an older degraded section copy", () => {
    const raw = overview({
      capital_snapshot: { ...ok, degraded_reasons: [pnlGap] },
      today: { ...contributor("operator_scope", "operator_scope_unverified"), status: "ok" },
    });
    raw.data.today.meta.surfaces.today = contributor("persona_cycle_owner", "cycle_owner_unconfigured");
    const card = show(raw);
    expect(within(card).getByText("今日損益").parentElement).toHaveTextContent("無法計算（今日尚無估值）");
    expect(screen.queryByTestId(/-degraded$/)).not.toBeInTheDocument();
  });

  it.each([{ status: "unavailable" }, { status: "error" }, { status: "degraded", reason: "capital_read_error" }])(
    "retains the whole-card warning for %o", (surface) => {
      const card = show(overview({ capital_snapshot: { ...degraded, ...surface } }));
      expect(within(card).getByTestId("cockpit-capital-unavailable")).toHaveTextContent("資金總覽暫時無法計算");
    },
  );

  it("keeps the cause when capital data and timestamps are absent", () => {
    const raw = overview({ capital_snapshot: { status: "degraded", degraded_reasons: [pnlGap] } });
    raw.data.portfolio_book_summary = undefined;
    const card = show(raw);
    expect(within(card).getByTestId("capital-degraded")).toHaveTextContent(traders[1].persona_name);
    expect(within(card).queryByTestId("capital-updated")).not.toBeInTheDocument();
  });

  it("keeps matching cockpit translation keys", () => {
    const keys = (lang: string) => {
      const flatten = (value: Record<string, unknown>): string[] => Object.entries(value).flatMap(([key, item]) =>
        typeof item === "string" ? [key] : flatten(item as Record<string, unknown>).map((sub) => `${key}.${sub}`));
      return flatten(i18n.getResource(lang, "translation", "mgmt.cockpit")).sort();
    };
    expect(keys("en-US")).toEqual(keys("zh-TW"));
  });
});
