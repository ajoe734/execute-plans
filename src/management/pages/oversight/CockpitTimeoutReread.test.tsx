// FE-COCKPIT-TIMEOUT-REREAD-ONCE-20261208 — one automatic overview re-read ~8 s after a response with a cut section.
// Rows use the hosted shapes (3 trading personas, 169 retired probes, capital with no_current_session_valuation);
// responses go through the real adapter.
import { act, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import enUS from "@/i18n/locales/en-US";
import zhTW from "@/i18n/locales/zh-TW";
import { adaptCockpitSnapshot, adaptTradingCapital } from "@/lib/bff-v1/management";
import { COCKPIT_TIMEOUT_REREAD_MS, OneRingCockpitPage } from "./_core";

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
const LAST_KNOWN = "2026-12-08T04:31:07Z"; // 12:31 Asia/Taipei
const cached = { status: "degraded", staleness: { served_from: "cache", last_known_at: LAST_KNOWN } };
const SECTIONS = ["trading_pulse", "today", "attention", "capital_snapshot"] as const;
type Section = (typeof SECTIONS)[number];

/** Overview answer: `cut` sections are listed incomplete (capital: unavailable read_timeout); `fromCache` are served from last good. */
function overview(cut: Section[], fromCache: Section[] = []) {
  const has = (n: Section) => !cut.includes(n);
  const cache = (n: Section) => fromCache.includes(n);
  return {
    data: {
      id: "management-cockpit", view: "overview", snapshot_at: "2026-12-08T04:31:00Z",
      runtime_health: { overall_status: "ok" },
      system_health: { status: "ok", trading_runtimes_running: 0, trading_runtimes_total: 3, trading_runtimes_paused: 3, session_state: "outside_session", active_attention_count: 1, stale_attention_count: 0 },
      incomplete_sections: cut.filter((n) => n !== "capital_snapshot"),
      ...(has("trading_pulse") ? { trading_pulse: { rankings, meta: { surfaces: { management_trading_pulse: cache("trading_pulse") ? cached : { status: "ok" } } } } } : {}),
      ...(has("today") ? { today: {
        items: [{ persona_id: TRADERS[0].id, persona_name: "衡岳", daily_cycle: { status: "completed", updated_at: "2026-12-08T01:40:00Z" }, latest_decision: { action: "buy", quantity: 45, status: "filled" } }],
        meta: { surfaces: { today: cache("today") ? cached : { status: "ok" } } },
      } } : {}),
      ...(has("attention") ? { attention: {
        items: [incident("inc-1", { category: "drift" })],
        meta: { surfaces: { attention: cache("attention") ? cached : { status: "ok" } } },
      } } : {}),
      portfolio_book_summary: has("capital_snapshot")
        ? capitalBlock
        : { currency: "TWD", unavailable_reasons: { capital_snapshot: "read_timeout" }, persona_breakdown: [] },
    },
    meta: {
      view: "overview", last_good_sections: fromCache,
      surfaces: {
        management_cockpit: { status: "ok" },
        capital_snapshot: has("capital_snapshot")
          ? (cache("capital_snapshot") ? cached : { status: "ok" })
          : { status: "unavailable", reason: "read_timeout" },
      },
    },
  };
}

const refresh = vi.fn();
let responses: unknown[] = [];
let index = 0;
let refreshing = false;
const adapted = new Map<number, unknown>();

function Harness() {
  return <I18nextProvider i18n={i18n}><MemoryRouter><OneRingCockpitPage /></MemoryRouter></I18nextProvider>;
}
function setup(list: unknown[], lang = "zh-TW") {
  responses = list; index = 0; refreshing = false; adapted.clear();
  void i18n.changeLanguage(lang);
  refresh.mockReset();
  // a re-read moves to the next prepared response; the page re-renders because its pending note clears
  refresh.mockImplementation(async () => { index = Math.min(index + 1, responses.length - 1); });
  mocks.useV5Live.mockImplementation((_l, _d, opts?: { cacheKey?: string }) => {
    const key = (opts?.cacheKey ?? "").replace("oversight.", "");
    if (key === "cockpit") {
      if (!adapted.has(index)) adapted.set(index, adaptCockpitSnapshot(responses[index]));
      return { data: adapted.get(index), loading: false, refreshing, error: null, refresh };
    }
    const data: Record<string, unknown> = {
      "portfolioBook.summary": adaptTradingCapital({ data: capitalBlock }),
      "quarterlyRanking.countdown": { view: "full", rows: [] },
      "quarterlyRanking.formula": { version: "pm12-return-on-capital-v2" },
    };
    return { data: data[key], loading: false, refreshing: false, error: null, refresh: vi.fn() };
  });
  return render(<Harness />);
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const NOTE_IDS = ["competition-reread-note", "capital-reread-note", "today-reread-note", "attention-reread-note"];
const CUT_ALL: Section[] = [...SECTIONS];

describe("cockpit timeout re-read once", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); mocks.useV5Live.mockReset(); });

  it("uses an 8 s constant", () => {
    expect(COCKPIT_TIMEOUT_REREAD_MS).toBe(8000);
  });

  it("a cut first response leads to one re-read at the constant; cards then show cached values with the data time", async () => {
    setup([overview(CUT_ALL), overview([], [...SECTIONS])]);
    // while pending: existing incomplete messages plus the short note, on every cut card
    expect(screen.getByTestId("cockpit-today")).toHaveTextContent("尚未完成讀取");
    for (const id of NOTE_IDS) expect(screen.getByTestId(id)).toHaveTextContent("稍後會再讀取一次");
    await advance(COCKPIT_TIMEOUT_REREAD_MS - 1);
    expect(refresh).not.toHaveBeenCalled();
    await advance(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    // re-read answered from cache
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    expect(screen.getByTestId("cockpit-capital")).toHaveTextContent("TWD 301,403.22");
    for (const id of ["competition-last-good", "capital-last-good", "today-last-good", "attention-last-good"]) {
      expect(screen.getByTestId(id)).toHaveTextContent("顯示 2026-12-08 12:31 的資料（最新一次讀取逾時）。");
    }
    for (const id of NOTE_IDS) expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    await advance(120_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("no cut section means no re-read", async () => {
    setup([overview([])]);
    await advance(120_000);
    expect(refresh).not.toHaveBeenCalled();
    for (const id of NOTE_IDS) expect(screen.queryByTestId(id)).not.toBeInTheDocument();
  });

  it("a response without the overview marker (older BFF) schedules no re-read", async () => {
    const older = overview(["today"]);
    delete (older.data as Record<string, unknown>).view;
    delete (older.meta as Record<string, unknown>).view;
    Object.assign(older.data, { operator_home: { cards: [{ card_id: "health", label: "Health", status: "ok" }] } });
    setup([older]);
    await advance(120_000);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a second cut response leads to no third read and keeps the incomplete message without the note", async () => {
    setup([overview(CUT_ALL), overview(CUT_ALL)]);
    await advance(COCKPIT_TIMEOUT_REREAD_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(300_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("cockpit-today")).toHaveTextContent("尚未完成讀取");
    expect(screen.getByTestId("cockpit-attention")).toHaveTextContent("尚未完成讀取");
    for (const id of NOTE_IDS) expect(screen.queryByTestId(id)).not.toBeInTheDocument();
  });

  it("unmount before the timer fires means no read", async () => {
    const view = setup([overview(CUT_ALL), overview([], [...SECTIONS])]);
    await advance(COCKPIT_TIMEOUT_REREAD_MS - 1000);
    view.unmount();
    await advance(60_000);
    expect(refresh).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("another refresh (manual or v5 event) before the timer cancels the scheduled re-read", async () => {
    const view = setup([overview(CUT_ALL), overview([], [...SECTIONS])]);
    await advance(3000);
    refreshing = true; // the hook reports its own refetch in flight
    view.rerender(<Harness />);
    refreshing = false;
    view.rerender(<Harness />);
    await advance(60_000);
    expect(refresh).not.toHaveBeenCalled();
    for (const id of NOTE_IDS) expect(screen.queryByTestId(id)).not.toBeInTheDocument();
  });

  it("a section present in the first response and cut in the re-read keeps its first value", async () => {
    // first: only today is cut; the re-read cuts all four, three of which had values
    setup([overview(["today"]), overview(CUT_ALL)]);
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    await advance(COCKPIT_TIMEOUT_REREAD_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    expect(screen.getByTestId("cockpit-capital")).toHaveTextContent("TWD 301,403.22");
    expect(screen.getByTestId("cockpit-capital")).not.toHaveTextContent("無法讀取");
    expect(screen.getByTestId("cockpit-attention")).toHaveTextContent("澄川");
    expect(screen.getByTestId("cockpit-attention")).not.toHaveTextContent("尚未完成讀取");
    // today was cut in both responses: it stays incomplete
    expect(screen.getByTestId("cockpit-today")).toHaveTextContent("尚未完成讀取");
    await advance(60_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a section that fails in the re-read without being listed incomplete keeps its first value", async () => {
    // first: only today is cut; the re-read drops competition and attention and errors capital, with incomplete_sections empty
    const failed = overview([]) as { data: Record<string, unknown>; meta: { surfaces: Record<string, unknown> } };
    delete failed.data.trading_pulse;
    delete failed.data.attention;
    failed.data.portfolio_book_summary = { currency: "TWD", unavailable_reasons: { capital_snapshot: "capital_read_error" }, persona_breakdown: [] };
    failed.meta.surfaces.capital_snapshot = { status: "unavailable", reason: "capital_read_error" };
    setup([overview(["today"]), failed]);
    await advance(COCKPIT_TIMEOUT_REREAD_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    expect(screen.getByTestId("cockpit-capital")).toHaveTextContent("TWD 301,403.22");
    expect(screen.getByTestId("cockpit-capital")).not.toHaveTextContent("無法讀取");
    expect(screen.getByTestId("cockpit-attention")).toHaveTextContent("澄川");
    // today answered in the re-read and is replaced by the new value
    expect(screen.getByTestId("cockpit-today")).not.toHaveTextContent("尚未完成讀取");
  });

  it("has zh-TW and en-US labels for the note", async () => {
    const pick = (o: unknown) => (o as { mgmt: { cockpit: { rereadNote?: string } } }).mgmt.cockpit.rereadNote;
    expect(pick((zhTW as { default?: unknown }).default ?? zhTW)).toBeTruthy();
    expect(pick((enUS as { default?: unknown }).default ?? enUS)).toBeTruthy();
    setup([overview(CUT_ALL)], "en-US");
    expect(screen.getByTestId("today-reread-note")).toHaveTextContent("Reading again shortly.");
  });
});
