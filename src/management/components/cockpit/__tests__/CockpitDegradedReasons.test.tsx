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
  // Keep the wire vocabulary independent of the UI allowlists and locale files.
  const sources = [
    "runtime_bindings", "telemetry_summaries", "paper_runtime_monitoring_sessions",
    "paper_live_drift_reports", "trading_pulse_row_health", "today", "attention",
  ];
  const contributorReasons = [
    ["runtime_bindings", "source_unavailable"],
    ["telemetry_summaries", "served_from_local_snapshot"],
    ["runtime_bindings", "tenant_scope_unverified"],
    ["runtime_bindings", "persona_directory_unavailable"],
    ["runtime_bindings", "runtime_bindings_unavailable"],
    ["trading_pulse_row_health", "binding_identity_unverified"],
    ["telemetry_summaries", "telemetry_summary_missing"],
    ["paper_runtime_monitoring_sessions", "monitoring_session_missing"],
    ["paper_runtime_monitoring_sessions", "monitoring_session_ended"],
    ["paper_live_drift_reports", "drift_report_missing"],
    ["today", "cycle_owner_unavailable"],
    ["today", "cycle_owner_unconfigured"],
    ["attention", "operator_scope_unverified"],
    ["runtime_bindings", "reason_not_reported"],
  ];
  const capitalReasons = [
    ["pnlToday", "not_a_trading_day"],
    ["pnlToday", "session_not_open"],
    ["pnlToday", "no_current_session_valuation"],
    ["pnlToday", "missing_prior_session_valuation"],
    ["pnlToday", "missing_session_valuation_series"],
    ["totalNav", "missing_portfolio_value"],
    ["totalCash", "stale_ledger_cash"],
    ["totalCash", "missing_ledger_cash"],
    ["total_pnl", "missing_pnl"],
    ["total_pnl", "missing_initial_cash"],
    ["total_pnl", "realized_pnl_unavailable"],
    ["totalCash", "ledger_book_unavailable"],
    ["total_pnl", "ledger_book_realized_pnl_unavailable"],
    ["totalNav", "telemetry_unavailable"],
    ["totalNav", "binding_mismatch"],
    ["totalNav", "source_unavailable"],
    ["currency", "missing_currency"],
    ["totalNav", "mixed_currency_without_fx"],
    ["grossExposure", "ambiguous_position_currency"],
    ["currency", "currency_unverified"],
    ["totalNav", "no_admitted_trading_runtimes"],
    ["leverage", "nonpositive_total_nav"],
  ];

  it.each(["zh-TW", "en-US"])("names every cockpit source and cause in %s", (lang) => {
    const t = i18n.getFixedT(lang);
    const labels = i18n.getResource(lang, "translation", "mgmt.cockpit.degraded.source");
    expect(Object.keys(labels).sort()).toEqual([...sources, "other"].sort());
    expect(new Set(Object.values(labels)).size).toBe(sources.length + 1);
    const checkReason = (id: string, code: string) => {
      const text = screen.getByTestId(id).textContent!.split(" — ")[1];
      expect(text, code).not.toContain(t("mgmt.cockpit.capital.reason.other"));
      expect(text, code).not.toMatch(/_|mgmt\.|enumLabels\.|strategy\./);
      expect(text, code).toMatch(lang === "zh-TW" ? /[\u4e00-\u9fff]/ : /[a-z]/i);
    };
    for (const [surface, reason] of contributorReasons) {
      const section = contributor(surface, reason);
      const standalone = surface === "today" || surface === "attention";
      const id = `${standalone ? surface : "competition"}-degraded`;
      show(overview(standalone ? { [surface]: section } : { trading_pulse: section, management_trading_pulse: section }), lang);
      expect(labels[surface]).not.toBe(surface);
      expect(labels[surface]).not.toMatch(/_/);
      expect(labels[surface]).toMatch(lang === "zh-TW" ? /[\u4e00-\u9fff]/ : /[a-z]/i);
      expect(screen.getByTestId(id)).toHaveTextContent(`${labels[surface]} —`);
      checkReason(id, reason);
      if (reason === "reason_not_reported") {
        expect(screen.getByTestId(id)).toHaveTextContent(
          `${labels[surface]} — ${lang === "zh-TW" ? "資料來源未提供原因" : "the source gave no reason"}`,
        );
      }
      cleanup();
    }
    for (const [field, reason] of capitalReasons) {
      const gap = { field, reason, members: [] };
      show(overview({ capital_snapshot: { ...degraded, degraded_reasons: [gap] } }, {
        ...capital, [field]: null, unavailable_reasons: { ...capital.unavailable_reasons, [field]: reason },
      }), lang);
      checkReason("capital-degraded", reason);
      cleanup();
    }
  });

  it("keeps unknown source and member codes out of the competition card", () => {
    const pulse = { ...ok, status: "degraded", degraded_contributors: [
      { surface: "unreleased_source_xyz", status: "degraded", reason: "unreleased_reason_xyz", members: [] },
      { surface: "telemetry_summaries", status: "degraded", reason: "source_unavailable",
        members: [{ ...traders[0], reason: "unreleased_reason_xyz" }] },
    ] };
    show(overview({ trading_pulse: pulse, management_trading_pulse: pulse }), "en-US");
    expect(screen.getByTestId("competition-degraded").textContent).toBe(
      `Some data is incomplete. Another data source — data unavailable · Trading program activity summaries — ${traders[0].persona_name} (data unavailable)`,
    );
  });

  it.each(["zh-TW", "en-US"])("names traders once per cause per card in %s", (lang) => {
    const missing = { ...traders[0], reason: "monitoring_session_missing" };
    const ended = { ...traders[1], reason: "monitoring_session_ended" };
    const drift = { ...traders[0], reason: "drift_report_missing" };
    const monitoring = {
      surface: "paper_runtime_monitoring_sessions", status: "degraded", reason: "source_unavailable",
      members: [missing, missing, ended],
    };
    const pulse = { ...ok, status: "degraded", degraded_contributors: [
      monitoring,
      { ...monitoring, surface: "trading_pulse_row_health", members: [ended, drift] },
    ] };
    show(overview({
      trading_pulse: pulse, management_trading_pulse: pulse,
      today: { ...today, status: "degraded", degraded_contributors: [{ ...monitoring, surface: "today", members: [ended] }] },
    }), lang);
    const zh = lang === "zh-TW";
    const first = zh ? `${missing.persona_name}（找不到模擬交易監控紀錄）` : `${missing.persona_name} (no paper trading monitoring session was found)`;
    const second = zh ? `${ended.persona_name}（模擬交易監控已結束）` : `${ended.persona_name} (the paper trading monitoring session has ended)`;
    const third = zh ? `${drift.persona_name}（缺少模擬與實盤交易的差異報告）` : `${drift.persona_name} (the report comparing paper and live trading is missing)`;
    expect(screen.getByTestId("competition-degraded").textContent).toBe(zh
      ? `部分資料不完整。模擬交易監控紀錄 — ${first} · ${second} · 個別交易員的資料狀態 — ${third}`
      : `Some data is incomplete. Paper trading monitoring sessions — ${first} · ${second} · Data quality for each trader — ${third}`);
    expect(screen.getByTestId("today-degraded")).toHaveTextContent(second);
  });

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
    const pulse = contributor("telemetry_summaries", "source_unavailable");
    const card = show(overview({
      capital_snapshot: { ...degraded, degraded_reasons: [pnlGap] },
      trading_pulse: pulse, management_trading_pulse: pulse,
      today: contributor("today", "cycle_owner_unconfigured"),
      attention: contributor("attention", "reason_not_reported"),
    }));
    expect(card).toHaveTextContent("淨值（NAV）TWD 317,771.81");
    expect(card).toHaveTextContent("總損益+TWD 17,771.81");
    expect(screen.queryByTestId("cockpit-capital-unavailable")).not.toBeInTheDocument();
    const members = `${traders[0].persona_name}（今日尚無估值） · ${traders[1].persona_name}（缺少前一交易日的估值）`;
    expect(within(card).getByText("今日損益").parentElement).toHaveTextContent(`無法計算（${members}）`);
    expect(screen.getAllByTestId(/-degraded$/)).toHaveLength(4);
    expect(within(card).getByTestId("capital-degraded")).toHaveTextContent(`今日損益 — ${members}`);
    expect(screen.getByTestId("competition-degraded")).toHaveTextContent("交易程式運作數據 — 資料來源暫時無法使用");
    expect(screen.getByTestId("today-degraded")).toHaveTextContent("今日循環 — 尚未設定每日循環服務");
    expect(screen.getByTestId("attention-degraded")).toHaveTextContent("待處理事項 — 資料來源未提供原因");
    expect(document.body.textContent).not.toMatch(/no_current_session_valuation|missing_prior_session_valuation|persona-ee7112|telemetry_summar|source_unavailable|reason_not_reported/);
  });

  it("shows all fields and contributors in one line per card, using field reasons when members are empty", () => {
    const gap = { field: "totalCash", reason: "currency_mismatch", members: [] };
    const card = show(overview({
      capital_snapshot: { ...degraded, degraded_reasons: [gap, { ...pnlGap, field: "pnl_today" }] },
      today: { ...today, status: "degraded", degraded_contributors: [
        { surface: "today", status: "unavailable", reason: "cycle_owner_unavailable" },
        { surface: "runtime_bindings", status: "degraded", reason: "operator_scope_unverified" },
      ] },
      attention: { status: "degraded" },
    }, { ...capital, totalCash: null, unavailable_reasons: { ...capital.unavailable_reasons, totalCash: "currency_mismatch" } }), "en-US");
    const footer = within(card).getByTestId("capital-degraded");
    expect(footer).toHaveTextContent("Cash — currencies differ");
    expect(footer).toHaveTextContent(`PnL today — ${traders[0].persona_name} (no valuation yet today)`);
    expect(within(card).getByText("PnL today").parentElement).toHaveTextContent(`${traders[1].persona_name} (no valuation for the previous trading day)`);
    const causes = screen.getByTestId("today-degraded");
    expect(causes).toHaveTextContent("Today's cycle — Cycle owner service unavailable");
    expect(causes).toHaveTextContent("Trader and trading program assignments — operator access scope could not be verified");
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
      today: { ...contributor("runtime_bindings", "operator_scope_unverified"), status: "ok" },
    });
    raw.data.today.meta.surfaces.today = contributor("today", "cycle_owner_unconfigured");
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
