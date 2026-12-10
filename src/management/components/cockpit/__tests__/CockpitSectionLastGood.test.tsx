// FE-COCKPIT-SECTION-LAST-GOOD-20261207 — control room cards on an overview whose sections the BFF served from its
// last complete value (meta.last_good_sections + surface staleness served_from cache / last_known_at).
// Rows use the hosted shapes: 3 trading personas, 169 retired probes, capital with no_current_session_valuation.
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
    fill_count: t.fills, currency: "TWD", as_of: "2026-11-30T05:30:00Z", ranking_eligible: true,
  })),
];
const incident = (id: string, extra: Record<string, unknown>) => ({
  id, severity: "medium", opened_at: "2026-11-20T00:00:00Z", persona_name: "澄川", ...extra,
});
const capitalBlock = {
  totalNav: 301403.22, totalCash: 256910.5, grossExposure: 44492.72, pnlToday: null, total_pnl: 1403.22,
  currency: "TWD", as_of: "2026-11-30T05:30:00Z", unavailable_reasons: { pnlToday: "no_current_session_valuation" },
  persona_breakdown: TRADERS.map((t) => ({ persona_id: t.id, persona_name: t.name, nav: 100000 + t.pnl, pnl: t.pnl })),
};

// 2026-12-07T19:41:07Z is 2026-12-08 03:41 in Asia/Taipei.
const LAST_KNOWN = "2026-12-07T19:41:07Z";
const cached = (extra: Record<string, unknown> = {}) => ({ status: "degraded", staleness: { served_from: "cache", last_known_at: LAST_KNOWN }, ...extra });

function overview(lastGood: string[]) {
  const has = (n: string) => lastGood.includes(n);
  return {
    data: {
      id: "management-cockpit", view: "overview", snapshot_at: "2026-12-07T19:45:00Z",
      runtime_health: { overall_status: "ok" },
      system_health: { status: "ok", trading_runtimes_running: 0, trading_runtimes_total: 3, trading_runtimes_paused: 3, session_state: "outside_session", active_attention_count: 1, stale_attention_count: 1 },
      incomplete_sections: [],
      trading_pulse: { rankings, meta: { surfaces: { management_trading_pulse: has("trading_pulse") ? cached() : { status: "ok" } } } },
      today: {
        items: [{ persona_id: TRADERS[0].id, persona_name: "衡岳", daily_cycle: { status: "completed", updated_at: "2026-12-07T05:40:00Z" }, latest_decision: { action: "buy", quantity: 45, status: "filled" } }],
        meta: { surfaces: { today: has("today") ? cached() : { status: "ok" } } },
      },
      attention: {
        items: [incident("inc-1", { category: "drift" }), incident("inc-4", { category: "drift", stale: true, stale_reason: "component_currently_healthy" })],
        meta: { surfaces: { attention: has("attention") ? cached() : { status: "ok" } } },
      },
      portfolio_book_summary: capitalBlock,
    },
    meta: {
      view: "overview", last_good_sections: lastGood,
      surfaces: { management_cockpit: { status: "ok" }, capital_snapshot: has("capital_snapshot") ? cached() : { status: "ok" } },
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
    return { data: data[key], loading: false, error: null, refresh: vi.fn() };
  });
  return render(<I18nextProvider i18n={i18n}><MemoryRouter><OneRingCockpitPage /></MemoryRouter></I18nextProvider>);
}

const NOTE = "顯示 2026-12-08 03:41 的資料（最新一次讀取逾時）。";
const CARDS: Array<[string, string, string]> = [
  ["trading_pulse", "cockpit-competition", "competition-last-good"],
  ["capital_snapshot", "cockpit-capital", "capital-last-good"],
  ["today", "cockpit-today", "today-last-good"],
  ["attention", "cockpit-attention", "attention-last-good"],
];

describe("cockpit adapter last-good markers", () => {
  it("maps each listed section with its last_known_at and changes no other field", () => {
    const raw = overview(["trading_pulse", "today", "attention", "capital_snapshot"]);
    const snap = adaptCockpitSnapshot(raw);
    // the same body with only the list removed: every other mapped field must be identical
    const unlisted = JSON.parse(JSON.stringify(raw));
    delete unlisted.meta.last_good_sections;
    const fresh = adaptCockpitSnapshot(unlisted);
    expect(snap?.lastGood).toEqual({
      trading_pulse: { lastKnownAt: LAST_KNOWN }, today: { lastKnownAt: LAST_KNOWN },
      attention: { lastKnownAt: LAST_KNOWN }, capital_snapshot: { lastKnownAt: LAST_KNOWN },
    });
    const { lastGood: _a, ...rest } = snap!;
    expect(rest).toEqual(fresh);
  });

  it("is absent without the markers (older BFF) and for sections not listed", () => {
    const raw = overview([]);
    delete (raw.meta as Record<string, unknown>).last_good_sections;
    expect(adaptCockpitSnapshot(raw)).not.toHaveProperty("lastGood");
    expect(adaptCockpitSnapshot(overview([]))).not.toHaveProperty("lastGood");
    expect(adaptCockpitSnapshot(overview(["today"]))?.lastGood).toEqual({ today: { lastKnownAt: LAST_KNOWN } });
  });

  it("keeps a listed section with a null time when its staleness is missing", () => {
    const raw = overview(["attention"]);
    delete (raw.data.attention.meta.surfaces as Record<string, unknown>).attention;
    expect(adaptCockpitSnapshot(raw)?.lastGood).toEqual({ attention: { lastKnownAt: null } });
  });
});

describe("control room cards served from cache", () => {
  beforeEach(() => mocks.useV5Live.mockReset());

  it.each(CARDS)("%s card renders its values with the data time note and no failed text", (section, cardId, noteId) => {
    renderCockpit(overview([section]));
    expect(screen.getByTestId(noteId)).toHaveTextContent(NOTE);
    const card = screen.getByTestId(cardId);
    expect(card).not.toHaveTextContent("尚未完成讀取");
    expect(card).not.toHaveTextContent("無法讀取");
    // the other three cards are fresh and show no note
    for (const [, , other] of CARDS) if (other !== noteId) expect(screen.queryByTestId(other)).not.toBeInTheDocument();
  });

  it("shows values beside the note on all four cards at once", () => {
    renderCockpit(overview(["trading_pulse", "today", "attention", "capital_snapshot"]));
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    expect(screen.getByTestId("cockpit-capital")).toHaveTextContent("TWD 301,403.22");
    expect(screen.getAllByTestId("cockpit-today-row")).toHaveLength(1);
    expect(screen.getAllByTestId("cockpit-attention-row")).toHaveLength(1);
    for (const [, , noteId] of CARDS) expect(screen.getByTestId(noteId)).toHaveTextContent(NOTE);
    expect(screen.getByTestId("cockpit-health-line")).toHaveTextContent("系統健康：正常");
  });

  it("names the Asia/Taipei data time in en-US", () => {
    renderCockpit(overview(["today"]), "en-US");
    expect(screen.getByTestId("today-last-good")).toHaveTextContent("Showing data from 2026-12-08 03:41 (Asia/Taipei); the latest read timed out.");
  });

  it("a fresh response shows no last-good note", () => {
    renderCockpit(overview([]));
    for (const [, , noteId] of CARDS) expect(screen.queryByTestId(noteId)).not.toBeInTheDocument();
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
  });

  it("a response without the markers renders as before", () => {
    const raw = overview([]);
    delete (raw.meta as Record<string, unknown>).last_good_sections;
    renderCockpit(raw);
    for (const [, , noteId] of CARDS) expect(screen.queryByTestId(noteId)).not.toBeInTheDocument();
    expect(screen.getByTestId("cockpit-today")).toHaveTextContent("買進 45 股 已成交");
  });
});
