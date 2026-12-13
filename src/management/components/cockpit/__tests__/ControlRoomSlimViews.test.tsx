// FE-CONTROL-ROOM-SLIM-VIEWS-20261204 — the control room on the BFF countdown/overview views, and on an older BFF.
// Fixtures use the hosted row shapes (3 trading personas, 169 retired probes) and the view markers documented in
// BFF_API_CONTRACT.md of BFF-CONTROL-ROOM-SLIM-VIEWS-20261204 (meta.view = data.view).
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import {
  adaptCockpitSnapshot,
  adaptQuarterlyCountdownRead,
  adaptTradingCapital,
} from "@/lib/bff-v1/management";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import { paths } from "@/lib/bff-v1/paths";
import { __resetV5LiveCacheForTests } from "@/management/pages/v5/useV5Live";
import type { TradingCapital } from "@/lib/v5/management/cockpit";
import { OneRingCockpitPage } from "@/management/pages/oversight/_core";
import { QuarterlyRankingCountdown } from "../QuarterlyRankingCountdown";
import { TotalCapitalSnapshot } from "../TotalCapitalSnapshot";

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
  id, severity: "medium", opened_at: "2026-11-20T00:00:00Z", persona_name: "澄川",
  what_happened: "drift:runtime_state observed=degraded", ...extra,
});
const retained = {
  snapshot_at: "2026-12-01T06:44:00Z",
  system_health: {
    status: "ok", trading_runtimes_running: 0, trading_runtimes_total: 3, trading_runtimes_paused: 3,
    session_state: "outside_session", active_attention_count: 3, stale_attention_count: 2,
  },
  incomplete_sections: [] as string[],
  trading_pulse: { rankings },
  today: {
    items: TRADERS.map((t) => ({
      persona_id: t.id, persona_name: t.name, daily_cycle: { status: "completed" },
      latest_decision: { action: "hold", status: "available" },
    })),
    meta: { surfaces: { today: { status: "ok" } } },
  },
  attention: {
    items: [incident("inc-1", { category: "drift" }), incident("inc-4", { category: "drift", stale: true, stale_reason: "component_currently_healthy" })],
  },
};
const capitalBlock = {
  totalNav: 301403.22, totalCash: 256910.5, grossExposure: 44492.72, pnlToday: null, total_pnl: 1403.22,
  currency: "TWD", as_of: "2026-11-30T05:30:00Z", unavailable_reasons: { pnlToday: "no_current_session_valuation" },
  persona_breakdown: TRADERS.map((t) => ({ persona_id: t.id, persona_name: t.name, nav: 100000 + t.pnl, cash: 85000, gross_exposure: 15000, pnl: t.pnl, pnl_today: null })),
};

// Full (default) cockpit body: what an older BFF answers, with or without a ?view query.
const fullCockpit = {
  data: { id: "management-cockpit", ...retained, runtime_health: { overall_status: "ok" }, operator_home: { cards: [{ card_id: "health", label: "Health", status: "ok" }] } },
  meta: { surfaces: { management_cockpit: { status: "ok" } } },
};
// Overview body: no operator_home, no human_inbox/alerts/anomalies, sections reported as not_requested.
const overviewCockpit = (capital: Record<string, unknown> | null = capitalBlock, capitalSurface: Record<string, unknown> = { status: "ok" }) => ({
  data: {
    id: "management-cockpit", view: "overview", ...retained, runtime_health: { overall_status: "ok" },
    ...(capital ? { portfolio_book_summary: capital } : {}),
  },
  meta: {
    view: "overview", not_requested_sections: ["human_inbox", "alerts", "anomalies", "operator_home"],
    surfaces: { management_cockpit: { status: "ok" }, capital_snapshot: capitalSurface, operator_home: { status: "not_requested", source: "view_selection" } },
  },
});
const countdownBody = {
  data: {
    view: "countdown", quarter: "2026-Q4", formula_version: "pm12-return-on-capital-v2", eligible_count: 2, disqualified_count: 1, total_count: 3,
    items: TRADERS.map((t, i) => ({ persona_id: t.id, quarter: "2026-Q4", eligible: i < 2 })),
  },
  meta: { view: "countdown" },
};
// Default ranking list an older BFF answers to /quarterly-ranking (the view query is ignored there).
const fullRanking = {
  items: TRADERS.map((t, i) => ({ personaId: t.id, quarter: "2026-Q4", eligibility: i < 2 ? "eligible" : "disqualified", evidenceRefs: [] })),
};
const formulaBody = { data: { version: "pm12-return-on-capital-v2", weights: {} } };
const summaryBody = {
  data: {
    id: "management-data-sources-summary", items: [], summary: { total_items: 39, returned_items: 39, degraded_items: 22, observed_at: "2026-11-20T08:14:00Z", status: "ok", source: "v2" },
    status: "ok", source: "v2",
  },
  page_info: { next_page_token: null, total: 39, page_size: 200, returned: 39, has_more: false },
  meta: { view: "summary", status: "ok" },
};

describe("view paths and marker detection (adapter)", () => {
  it("names the two view paths", () => {
    expect(paths.mgmtCockpitOverview()).toMatch(/\/management\/cockpit\?view=overview$/);
    expect(paths.mgmtQuarterlyRankingCountdown()).toMatch(/\/management\/quarterly-ranking\?view=countdown$/);
  });

  it("accepts a marked overview without operator_home and carries the capital block", () => {
    const snap = adaptCockpitSnapshot(overviewCockpit());
    expect(snap?.view).toBe("overview");
    expect(snap?.cards).toEqual([]);
    expect(snap?.trading?.competition?.map((r) => r.personaName)).toEqual(["衡岳", "澄川", "青禾"]);
    expect(snap?.trading?.incompleteSections).toEqual([]);
    expect(snap?.capital).toEqual(adaptTradingCapital({ data: capitalBlock }));
  });

  it("keeps requiring operator_home on an unmarked cockpit and marks it full", () => {
    expect(adaptCockpitSnapshot(fullCockpit)?.view).toBe("full");
    expect(adaptCockpitSnapshot({ data: { ...fullCockpit.data, operator_home: undefined } })).toBeNull();
  });

  it("rejects a half-marked overview and a wrong view name", () => {
    const body = overviewCockpit();
    expect(adaptCockpitSnapshot({ ...body, meta: { ...body.meta, view: undefined } })).toBeNull();
    expect(adaptCockpitSnapshot({ ...body, meta: { ...body.meta, view: "countdown" } })).toBeNull();
  });

  it("overview capital failure is a named unavailable state with null scalars, never zeros", () => {
    const failed = { ...capitalBlock, totalNav: null, totalCash: null, grossExposure: null, pnlToday: null, total_pnl: null, persona_breakdown: [], unavailable_reasons: { capital_snapshot: "capital_read_timeout" } };
    const snap = adaptCockpitSnapshot(overviewCockpit(failed, { status: "unavailable", reason: "capital_read_timeout" }));
    expect(snap?.capital?.unavailableReason).toBe("capital_read_timeout");
    expect(snap?.capital?.nav.value).toBeNull();
    expect(snap?.capital?.personas).toEqual([]);
  });

  it("reads the marked countdown counts, quarter and formula_version; unmarked becomes default rows", () => {
    expect(adaptQuarterlyCountdownRead(countdownBody)).toEqual({
      view: "countdown", quarter: "2026-Q4", formulaVersion: "pm12-return-on-capital-v2", eligibleCount: 2, disqualifiedCount: 1, totalCount: 3,
    });
    const full = adaptQuarterlyCountdownRead(fullRanking);
    expect(full?.view).toBe("full");
    expect(full && "rows" in full ? full.rows.length : 0).toBe(3);
    expect(adaptQuarterlyCountdownRead({ ...countdownBody, meta: {} })).toBeNull();
    expect(adaptQuarterlyCountdownRead({ data: { view: "countdown", quarter: "2026-Q4" }, meta: { view: "countdown" } })).toBeNull();
  });
});

describe("cards from the slim views", () => {
  beforeEach(() => void i18n.changeLanguage("en-US"));
  afterEach(cleanup);

  it("capital card renders from the overview block", () => {
    const capital = adaptCockpitSnapshot(overviewCockpit())?.capital as TradingCapital;
    render(<I18nextProvider i18n={i18n}><MemoryRouter><TotalCapitalSnapshot capital={capital} loading={false} failed={false} /></MemoryRouter></I18nextProvider>);
    const card = screen.getByTestId("cockpit-capital");
    expect(card).toHaveTextContent("TWD 301,403.22");
    expect(card).toHaveTextContent("TWD 256,910.5");
    expect(card).toHaveTextContent("+TWD 1,403.22");
    expect(within(screen.getByTestId("cockpit-capital-personas")).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByTestId("cockpit-capital-unavailable")).not.toBeInTheDocument();
  });

  it("capital card names the unavailable reason and shows no zeros", () => {
    const capital: TradingCapital = { ...(adaptTradingCapital({ data: { ...capitalBlock, totalNav: null, totalCash: null, grossExposure: null, total_pnl: null, persona_breakdown: [] } }) as TradingCapital), unavailableReason: "capital_read_timeout" };
    render(<I18nextProvider i18n={i18n}><MemoryRouter><TotalCapitalSnapshot capital={capital} loading={false} failed={false} /></MemoryRouter></I18nextProvider>);
    expect(screen.getByTestId("cockpit-capital-unavailable")).toBeInTheDocument();
    expect(screen.getByTestId("cockpit-capital")).not.toHaveTextContent(/TWD 0\b/);
  });

  it("countdown card renders from the countdown view in zh-TW", () => {
    void i18n.changeLanguage("zh-TW");
    const read = adaptQuarterlyCountdownRead(countdownBody);
    expect(read?.view).toBe("countdown");
    render(<I18nextProvider i18n={i18n}><MemoryRouter>
      <QuarterlyRankingCountdown snap={{ quarter: "2026-Q4", cutoffDate: "2026-12-31", daysRemaining: 20, eligiblePersonas: 2, disqualifiedPersonas: 1, pendingEvidenceGaps: 0, formulaVersion: "pm12-return-on-capital-v2" }} />
    </MemoryRouter></I18nextProvider>);
    const q = screen.getByTestId("cockpit-quarterly");
    expect(q).toHaveTextContent("pm12-return-on-capital-v2");
    expect(within(within(q).getByText("合格").parentElement as HTMLElement).getByText("2")).toBeInTheDocument();
  });
});

describe("control room page requests (real loaders, path-routed fetch)", () => {
  let urls: string[];
  function serve(routes: Record<string, unknown | (() => Response)>) {
    urls = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      urls.push(url);
      const hit = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => url.includes(k));
      if (!hit) return new Response(JSON.stringify({ error: "unrouted" }), { status: 404, headers: { "content-type": "application/json" } });
      const v = routes[hit];
      if (typeof v === "function") return (v as () => Response)();
      return new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    });
  }
  const mount = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><I18nextProvider i18n={i18n}><MemoryRouter><OneRingCockpitPage /></MemoryRouter></I18nextProvider></QueryClientProvider>);
  };

  beforeEach(() => {
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
    void i18n.changeLanguage("en-US");
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    liveStatus._reset();
    __resetV5LiveCacheForTests();
  });

  const hit = (re: RegExp) => urls.filter((u) => re.test(u));

  it("marked responses: no request to portfolio-book, formula or the full ranking; same card values", async () => {
    serve({
      "/management/cockpit?view=overview": overviewCockpit(),
      "/management/quarterly-ranking?view=countdown": countdownBody,
      "/management/data-sources/summary": summaryBody,
    });
    mount();
    await waitFor(() => expect(screen.getByTestId("cockpit-quarterly")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId("cockpit-capital")).toHaveTextContent("TWD 301,403.22"));
    const q = screen.getByTestId("cockpit-quarterly");
    expect(q).toHaveTextContent("pm12-return-on-capital-v2");
    expect(within(within(q).getByText("Eligible").parentElement as HTMLElement).getByText("2")).toBeInTheDocument();
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    expect(screen.getAllByTestId("cockpit-today-row")).toHaveLength(3);
    expect(screen.getAllByTestId("cockpit-attention-row")).toHaveLength(1);
    expect(screen.getByTestId("cockpit-attention-stale")).toBeInTheDocument();
    expect(hit(/portfolio-book/)).toEqual([]);
    expect(hit(/quarterly-ranking\/formula/)).toEqual([]);
    expect(hit(/quarterly-ranking(?!\?view=countdown)/)).toEqual([]);
    expect(hit(/management\/cockpit(?!\?view=overview)/)).toEqual([]);
    expect(hit(/management\/cockpit\?view=overview/)).toHaveLength(1);
    expect(hit(/quarterly-ranking\?view=countdown/)).toHaveLength(1);
    // sections the overview does not compute are not shown as failed
    expect(document.body.textContent).not.toMatch(/did not finish loading/);
  });

  it("rollback-tab case: unmarked responses (older BFF) fall back once and show the same values", async () => {
    // An older BFF ignores ?view: the cockpit and ranking bodies are the full default ones.
    serve({
      "/management/cockpit": fullCockpit,
      "/management/portfolio-book": { data: capitalBlock },
      "/management/quarterly-ranking/formula": formulaBody,
      "/management/quarterly-ranking": fullRanking,
      "/management/data-sources/summary": summaryBody,
    });
    mount();
    await waitFor(() => expect(screen.getByTestId("cockpit-capital")).toHaveTextContent("TWD 301,403.22"));
    await waitFor(() => expect(screen.getByTestId("cockpit-quarterly")).toHaveTextContent("pm12-return-on-capital-v2"));
    const q = screen.getByTestId("cockpit-quarterly");
    expect(within(within(q).getByText("Eligible").parentElement as HTMLElement).getByText("2")).toBeInTheDocument();
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(3);
    expect(hit(/portfolio-book/)).toHaveLength(1);
    expect(hit(/quarterly-ranking\/formula/)).toHaveLength(1);
    expect(hit(/management\/cockpit/)).toHaveLength(1);
    expect(hit(/quarterly-ranking(?!\/formula)/)).toHaveLength(1);
  });

  it("any other failure is a named unavailable state, not an empty healthy card and not a fallback read", async () => {
    serve({
      "/management/cockpit?view=overview": () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } }),
      "/management/quarterly-ranking?view=countdown": () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } }),
      "/management/data-sources/summary": summaryBody,
    });
    mount();
    await waitFor(() => expect(screen.queryByTestId("cockpit-quarterly")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId("cockpit-capital")).toHaveTextContent(/unavailable/i));
    await waitFor(() => expect(document.body.textContent).toMatch(/quarterly ranking is unavailable right now. Try again shortly. — \S/i));
    expect(screen.getByTestId("cockpit-capital").textContent).toMatch(/unavailable right now. Try again shortly. — \S/i);
    expect(screen.queryByTestId("cockpit-live-aggregate")).not.toBeInTheDocument();
    expect(hit(/portfolio-book/)).toEqual([]);
    expect(hit(/quarterly-ranking\/formula/)).toEqual([]);
  });
});
