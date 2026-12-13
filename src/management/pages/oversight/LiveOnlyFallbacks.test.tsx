import { render, screen, within } from "@testing-library/react";
import { adaptCockpitSummaryRead } from "@/lib/bff-v1/managementDataSources";
import type { ReactElement } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { OneRingCockpitPage, TradingPulsePage } from "./_core";
import { Ep5CanaryReadinessPage } from "./Ep5CanaryReadiness";
import { PersonaIntentTracesPage } from "./PersonaIntentTraces";
import { PersonaLeaguePage } from "./PersonaLeague";
import { TotalCapitalSnapshot } from "@/management/components/cockpit/TotalCapitalSnapshot";
import { PersonaLeagueSnapshot } from "@/management/components/cockpit/PersonaLeagueSnapshot";
import { PortfolioBookPage } from "./PortfolioBook";
import { QuarterlyRankingPage } from "./QuarterlyRanking";

const mocks = vi.hoisted(() => ({
  useV5Live: vi.fn(),
}));

vi.mock("@/management/pages/v5/useV5Live", () => ({
  useV5Live: mocks.useV5Live,
}));

vi.mock("@/management/components/openclaw/OpenClawLlmAuthPanel", () => ({
  OpenClawLlmAuthPanel: () => null,
}));

void i18n.changeLanguage("en-US");

function renderPage(element: ReactElement) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        {element}
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe("live-only management page fallbacks", () => {
  beforeEach(() => {
    mocks.useV5Live.mockReset();
    mocks.useV5Live.mockReturnValue({ data: undefined, loading: false, refresh: vi.fn() });
  });

  it("does not render the local Trading Pulse seed model when live data is unavailable", () => {
    renderPage(<TradingPulsePage />);

    expect(screen.getByText("Live data unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Live Trading Pulse data is unavailable.")).not.toBeInTheDocument();
  });

  it("renders the actual cockpit aggregate as one health line without invented Loops", () => {
    mocks.useV5Live.mockReturnValueOnce({ loading: false, data: {
      snapshotAt: "2026-09-13T07:36:00Z", status: "degraded", message: "Telemetry is unavailable.",
      health: { status: "ok", headline: "Control plane healthy", message: "Owners responding." },
      cards: [{ id: "runtime", label: "Runtime", status: "ok", summary: "No active runtime bindings." }],
      trading: {
        systemHealth: { status: "degraded", running: 0, total: 3, paused: 3, sessionState: "in_session", activeAttention: 1, staleAttention: 0 },
        today: null, attention: null, incompleteSections: [],
      },
    } });
    renderPage(<OneRingCockpitPage />);
    expect(screen.getByTestId("cockpit-health-line")).toHaveTextContent("System health：Needs attention");
    expect(screen.getByTestId("cockpit-health-line")).toHaveTextContent("Trading runtimes 0 / 3");
    expect(screen.getByTestId("cockpit-live-aggregate")).toBeInTheDocument();
    expect(screen.queryByText("Live data unavailable")).not.toBeInTheDocument();
    // Repeated Alerts/Incidents/Health cards and the Loops/OODA placeholder are gone.
    expect(screen.queryByText("No active runtime bindings.")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cockpit-projection-unavailable")).not.toBeInTheDocument();
  });

  it("keeps the cockpit unavailable when no aggregate was returned", () => {
    renderPage(<OneRingCockpitPage />);
    expect(screen.getByText("Live data unavailable")).toBeInTheDocument();
    expect(screen.queryByTestId("cockpit-live-aggregate")).not.toBeInTheDocument();
  });

  it("does not render seeded readiness checklist rows", () => {
    renderPage(<Ep5CanaryReadinessPage />);

    expect(screen.getByText("Live readiness data unavailable")).toBeInTheDocument();
    expect(screen.queryByText("EP4 governed paper proof present")).not.toBeInTheDocument();
    expect(screen.queryByText("Kill-switch demo present")).not.toBeInTheDocument();
  });

  it("does not render deterministic Persona Intent traces", () => {
    renderPage(<PersonaIntentTracesPage />);

    expect(screen.queryByText("Rebalance momentum sleeve toward higher beta names.")).not.toBeInTheDocument();
    expect(screen.queryByText("trace-001")).not.toBeInTheDocument();
  });

  it("does not render seeded Persona League rows", () => {
    renderPage(<PersonaLeaguePage />);

    expect(screen.queryByText("Alpha Trader")).not.toBeInTheDocument();
    expect(screen.queryByText("Risk Guard")).not.toBeInTheDocument();
  });

  it("does not render seeded Portfolio Book rows", () => {
    renderPage(<PortfolioBookPage />);

    expect(screen.getByText("Live data unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Alpha US Equity")).not.toBeInTheDocument();
    expect(screen.queryByText("BTCUSD")).not.toBeInTheDocument();
  });

  it("does not render seeded Quarterly Ranking rows", () => {
    renderPage(<QuarterlyRankingPage />);

    expect(screen.queryByText("Alpha Trader")).not.toBeInTheDocument();
    expect(screen.queryByText("Risk Guard")).not.toBeInTheDocument();
  });

  it("does not render raw NaN values on the Quarterly Ranking empty state", () => {
    const { container } = renderPage(<QuarterlyRankingPage />);

    expect(container.textContent).not.toContain("NaN");
  });

  it("renders saved owner recommendation and rationale instead of fabricated no_change or legacy row action", () => {
    const rankingRows = [
      {
        persona_id: "persona-projection-test",
        score: 69.25,
        eligibility: "eligible",
      },
      {
        persona_id: "persona-counterexample-test",
        score: 68.0,
        eligibility: "eligible",
        recommendation: "promote_to_canary_candidate",
        recommendedAction: "promote_to_canary_candidate",
      },
    ];
    const savedRecommendations = [
      {
        persona_id: "persona-projection-test",
        action_id: "promote_to_canary_candidate",
        rationale: "Saved provider rationale for existing read-only report",
        ranking_snapshot_id: "ranking-projection-test",
        evaluator_run_id: "evaluator-projection-test",
        human_review_state: {
          status: "advisory_report",
          decision_status: "not_applicable",
          owner_decision: null,
        },
      },
      {
        persona_id: "persona-counterexample-test",
        action_id: "request_more_evidence",
        rationale: "Saved owner rationale overriding legacy row action",
        ranking_snapshot_id: "ranking-counterexample-test",
        evaluator_run_id: "evaluator-counterexample-test",
        human_review_state: {
          status: "advisory_report",
          decision_status: "not_applicable",
          owner_decision: null,
        },
      },
    ];
    mocks.useV5Live.mockImplementation((_loader, _deps, opts?: { cacheKey?: string }) => ({
      data: opts?.cacheKey?.includes("recommendations")
        ? savedRecommendations
        : opts?.cacheKey?.includes("formula")
          ? undefined
          : rankingRows,
      loading: false,
      refresh: vi.fn(),
    }));

    const quarterly = renderPage(<QuarterlyRankingPage />);
    expect(screen.getByText("Promote to canary candidate")).toBeInTheDocument();
    expect(screen.getByText("Saved provider rationale for existing read-only report")).toBeInTheDocument();
    expect(screen.getByText("evaluator-projection-test · ranking-projection-test")).toBeInTheDocument();
    expect(screen.getByText("request_more_evidence")).toBeInTheDocument();
    expect(screen.getByText("Saved owner rationale overriding legacy row action")).toBeInTheDocument();
    expect(screen.queryByText("No change")).not.toBeInTheDocument();
    quarterly.unmount();

    renderPage(<PersonaLeaguePage />);
    expect(screen.getByText("Promote to canary candidate")).toBeInTheDocument();
    expect(screen.getByText("Saved provider rationale for existing read-only report")).toBeInTheDocument();
    expect(screen.getByText("evaluator-projection-test · ranking-projection-test")).toBeInTheDocument();
    expect(screen.getByText("request_more_evidence")).toBeInTheDocument();
    expect(screen.getByText("Saved owner rationale overriding legacy row action")).toBeInTheDocument();
    expect(screen.queryByText("No change")).not.toBeInTheDocument();
  });

  it("does not fabricate no_change or legacy ranking actions on Quarterly Ranking or Persona League when saved owner recommendations are unavailable", () => {
    const rankingRows = [
      {
        persona_id: "persona-projection-test",
        score: 69.25,
        eligibility: "eligible",
        recommendation: "no_change",
        recommendedAction: "no_change",
      },
      {
        persona_id: "persona-legacy-promote",
        score: 71.0,
        eligibility: "eligible",
        recommendation: "promote_to_canary_candidate",
        recommendedAction: "promote_to_canary_candidate",
      },
    ];
    mocks.useV5Live.mockImplementation((_loader, _deps, opts?: { cacheKey?: string }) => ({
      data: opts?.cacheKey?.includes("recommendations") || opts?.cacheKey?.includes("formula")
        ? undefined
        : rankingRows,
      loading: false,
      refresh: vi.fn(),
    }));

    const quarterly = renderPage(<QuarterlyRankingPage />);
    expect(screen.getByText("persona-projection-test")).toBeInTheDocument();
    expect(screen.queryByText("No change")).not.toBeInTheDocument();
    expect(screen.queryByText("Promote to canary candidate")).not.toBeInTheDocument();
    quarterly.unmount();

    renderPage(<PersonaLeaguePage />);
    expect(screen.getByText("persona-projection-test")).toBeInTheDocument();
    expect(screen.queryByText("No change")).not.toBeInTheDocument();
    expect(screen.queryByText("Promote to canary candidate")).not.toBeInTheDocument();
  });

  it("capital card states a reason for an unavailable value and never renders it as zero", () => {
    const v = (value: number | null, reason: string | null = null) => ({ value, reason });
    renderPage(<TotalCapitalSnapshot loading={false} failed={false} capital={{
      nav: v(301403.22), cash: v(256910.5), holdings: v(44492.72),
      pnlToday: v(null, "no_current_session_valuation"), totalPnl: v(1403.22),
      currency: "TWD", asOf: "2026-11-30T05:30:00Z", lastFillAt: "2026-11-30T05:30:00Z", personas: [],
    }} />);
    expect(screen.getByText("TWD 301,403.22")).toBeInTheDocument();
    expect(screen.getByText("+TWD 1,403.22")).toBeInTheDocument();
    expect(screen.getByText("Cannot be computed (no valuation yet today)")).toBeInTheDocument();
    expect(screen.queryByText(/TWD 0\b/)).not.toBeInTheDocument();
    expect(screen.getByText("Last fill 2026-11-30 13:30 (Taipei)")).toBeInTheDocument();
    expect(screen.queryByText(/As of/)).not.toBeInTheDocument();
  });

  it("shows inventory personas as unranked with working links and no synthetic rank", () => {
    renderPage(<PersonaLeagueSnapshot rows={[]} inventory={[{
      personaId: "persona-contract-a", personaName: "Contract Persona A",
      eligible: false, exclusionReason: "insufficient telemetry",
      manageHref: "/management/personas/persona-contract-a",
    }]} />);
    const link = screen.getByRole("link", { name: "Contract Persona A" });
    expect(link).toHaveAttribute("href", "/management/personas/persona-contract-a");
    expect(screen.getByTestId("persona-league-unranked")).toHaveTextContent("No ranked rows returned");
    expect(screen.queryByText(/#\d/)).not.toBeInTheDocument();
  });

  it("shows ranked rows with links and does not claim a global bottom-3 from a truncated slice", () => {
    const mk = (n: number) => ({
      personaId: `p${n}`, personaName: `Persona ${n}`, currentRank: n, tier: "A", eligible: n !== 2,
      links: { manageHref: `/management/personas/p${n}` },
    }) as never;
    const inventory = Array.from({ length: 5 }, (_, i) => ({
      personaId: `p${i + 1}`, personaName: `Persona ${i + 1}`, manageHref: `/management/personas/p${i + 1}`,
    }));
    renderPage(<PersonaLeagueSnapshot rows={[mk(1), mk(2), mk(3)]} inventory={inventory.map((r) => ({ ...r, ownerTotal: 5 }))} />);
    expect(screen.getByRole("link", { name: "#1 Persona 1" })).toHaveAttribute("href", "/management/personas/p1");
    expect(screen.getByText("A · not eligible")).toBeInTheDocument();
    expect(screen.getByTestId("persona-league-bottom-incomplete")).toHaveTextContent("3 of 5");
    expect(screen.queryByTestId("persona-league-unranked")).not.toBeInTheDocument();
  });

  describe("global bottom-3 coverage", () => {
    const mk = (n: number) => ({
      personaId: `p${n}`, personaName: `Persona ${n}`, currentRank: n, tier: "A",
      links: { manageHref: `/management/personas/p${n}` },
    }) as never;
    const ranked = (n: number) => Array.from({ length: n }, (_, i) => mk(i + 1));
    const inv = (n: number, ownerTotal?: number) => Array.from({ length: n }, (_, i) => ({
      personaId: `p${i + 1}`, personaName: `Persona ${i + 1}`, manageHref: `/management/personas/p${i + 1}`, ownerTotal,
    }));

    it("20 ranked / 20 inventory / owner total 94 => bottom unavailable, top ranks stay visible", () => {
      renderPage(<PersonaLeagueSnapshot rows={ranked(20)} inventory={inv(20, 94)} />);
      expect(screen.getByTestId("persona-league-bottom-incomplete")).toHaveTextContent("20 of 94");
      expect(screen.getByRole("link", { name: "#1 Persona 1" })).toBeInTheDocument();
    });

    it("complete 94 ranked of owner total 94 => bottom available", () => {
      renderPage(<PersonaLeagueSnapshot rows={ranked(94)} inventory={inv(20, 94)} />);
      expect(screen.queryByTestId("persona-league-bottom-incomplete")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "#94 Persona 94" })).toBeInTheDocument();
    });

    it("unknown owner total => bottom unavailable", () => {
      renderPage(<PersonaLeagueSnapshot rows={ranked(20)} inventory={inv(20)} />);
      expect(screen.getByTestId("persona-league-bottom-incomplete")).toHaveTextContent("population unknown");
    });
  });

  describe("cockpit child load semantics", () => {
    type St = { data?: unknown; loading?: boolean; error?: unknown };
    const cockpit = { snapshotAt: "2026-10-23T00:00:00Z", status: "ok", health: { status: "ok", headline: "Cockpit ok" }, cards: [] };
    const keys = ["portfolioBook.summary", "quarterlyRanking.countdown", "quarterlyRanking.formula", "dataSources"];
    let states: Record<string, St>;
    const apply = (next: Record<string, St>) => {
      states = { ...states, ...next };
    };
    const rerenderWith = (view: ReturnType<typeof renderPage>, next: Record<string, St>) => {
      apply(next);
      view.rerender(
        <I18nextProvider i18n={i18n}><MemoryRouter><OneRingCockpitPage /></MemoryRouter></I18nextProvider>,
      );
    };
    beforeEach(() => {
      states = Object.fromEntries(keys.map((k) => [k, { loading: true }]));
      mocks.useV5Live.mockImplementation((_l, _d, opts?: { cacheKey?: string }) => {
        const key = (opts?.cacheKey ?? "").replace("oversight.", "").replace("dataSources.cockpitSummary", "dataSources");
        const st = key === "cockpit" ? (states.cockpit ?? { data: cockpit, loading: false }) : states[key] ?? {};
        return { data: st.data, loading: st.loading ?? false, error: st.error ?? null, refresh: vi.fn() };
      });
    });
    // older-BFF shape of the countdown read (FE-CONTROL-ROOM-SLIM-VIEWS-20261204): default rows + separate formula read
    const full = (rows: unknown[]) => ({ view: "full", rows });
    const qrow = (i: number, eligibility: string) => ({
      personaId: `q${i}`, quarter: "2026-Q4", eligibility, evidenceRefs: ["e"],
    });

    it("quarterly: formula before rows is not 0/0/0, then error, then rows", () => {
      apply({ "quarterlyRanking.formula": { data: { version: "9.9.9" } }, "quarterlyRanking.countdown": { loading: true } });
      const view = renderPage(<OneRingCockpitPage />);
      expect(screen.getByText("Loading the quarterly ranking.")).toBeInTheDocument();
      expect(screen.queryByText("Not eligible")).not.toBeInTheDocument();
      rerenderWith(view, { "quarterlyRanking.countdown": { loading: false, error: new Error("boom") } });
      expect(screen.getByText(/quarterly ranking is unavailable/)).toBeInTheDocument();
      rerenderWith(view, { "quarterlyRanking.countdown": { data: full([qrow(0, "eligible"), qrow(1, "disqualified"), qrow(2, "insufficient_data")]) } });
      const row = screen.getByText("Not eligible").parentElement as HTMLElement;
      expect(within(row).getByText("2")).toBeInTheDocument();
      // page-one-only footnote is gone
      expect(screen.queryByTestId("quarterly-loaded-scope")).not.toBeInTheDocument();
    });

    it("quarterly: a successful empty list is a genuine zero", () => {
      apply({ "quarterlyRanking.countdown": { data: full([]) }, "quarterlyRanking.formula": { data: { version: "1" } } });
      renderPage(<OneRingCockpitPage />);
      const row = screen.getByText("Not eligible").parentElement as HTMLElement;
      expect(within(row).getByText("0")).toBeInTheDocument();
    });

    it("capital: pending, error, then TWD facts with a stated reason for the missing value", () => {
      const view = renderPage(<OneRingCockpitPage />);
      expect(screen.getByText("Loading the capital overview.")).toBeInTheDocument();
      rerenderWith(view, { "portfolioBook.summary": { loading: false, error: new Error("x") } });
      expect(screen.getByText(/capital overview is unavailable/)).toBeInTheDocument();
      const v = (value: number | null, reason: string | null = null) => ({ value, reason });
      rerenderWith(view, { "portfolioBook.summary": { data: {
        nav: v(301403.22), cash: v(256910.5), holdings: v(44492.72), pnlToday: v(null, "no_current_session_valuation"),
        totalPnl: v(1403.22), currency: "TWD", asOf: null, personas: [],
      } } });
      expect(screen.getByText("TWD 301,403.22")).toBeInTheDocument();
      expect(screen.getByText(/no valuation yet today/)).toBeInTheDocument();
    });

    it("competition: pending shows no claim, settles with backend order, empty says why, incomplete says unavailable", () => {
      apply({ cockpit: { loading: true } });
      const view = renderPage(<OneRingCockpitPage />);
      expect(screen.getByText("Loading the competition ranking.")).toBeInTheDocument();
      const row = (rank: number, name: string, pnl: number) => ({
        personaId: `p${rank}`, personaName: name, rank, returnFraction: pnl / 100000, pnl, fillCount: 1,
        currency: "TWD", asOf: "2026-11-30T05:30:00Z", href: `/management/personas/p${rank}`,
      });
      const withTrading = (competition: unknown, incompleteSections: string[] = []) => ({
        data: { ...cockpit, trading: { systemHealth: null, today: null, attention: null, competition, incompleteSections } },
        loading: false,
      });
      rerenderWith(view, { cockpit: withTrading([row(1, "衡岳", 843.08), row(2, "澄川", 436.05), row(3, "青禾", 124.09)]) });
      const names = screen.getAllByTestId("cockpit-competition-row").map((r) => r.textContent ?? "");
      expect(names[0]).toContain("衡岳");
      expect(names[2]).toContain("青禾");
      expect(screen.getByText("+0.84%")).toBeInTheDocument();
      rerenderWith(view, { cockpit: withTrading([]) });
      expect(screen.getByTestId("cockpit-competition-empty")).toHaveTextContent("No trader can be ranked yet");
      rerenderWith(view, { cockpit: withTrading(null, ["trading_pulse"]) });
      expect(screen.queryByTestId("cockpit-competition-empty")).not.toBeInTheDocument();
      expect(screen.getByTestId("cockpit-competition")).toHaveTextContent(/unavailable/i);
    });

    it("aggregate: retained competition rows + refetch error is visibly stale", () => {
      const rows = [{
        personaId: "p1", personaName: "衡岳", rank: 1, returnFraction: 0.01, pnl: 1000, fillCount: 1,
        currency: "TWD", asOf: "2026-11-30T05:30:00Z", href: "/management/personas/p1",
      }];
      apply({ cockpit: {
        data: { ...cockpit, trading: { systemHealth: null, today: null, attention: null, competition: rows, incompleteSections: [] } },
        loading: false, error: new Error("refetch"),
      } });
      renderPage(<OneRingCockpitPage />);
      expect(screen.getByTestId("competition-stale")).toHaveTextContent("may be stale");
      expect(screen.getByTestId("cockpit-aggregate-stale")).toHaveTextContent("may be stale");
    });

    it("data sources: registry totals, and a registry older than one day says so", () => {
      const view = renderPage(<OneRingCockpitPage />);
      expect(screen.getByText("Loading the data-source registry.")).toBeInTheDocument();
      const item = (health: string) => ({ id: "s", name: "s", status: health, observed_at: "2026-11-20T08:14:00Z", freshness: null, reason: null });
      rerenderWith(view, { dataSources: { data: adaptCockpitSummaryRead({ data: { items: [item("healthy"), item("degraded"), item("degraded")], summary: { total_items: 3, degraded_items: 2, observed_at: "2026-11-20T08:14:00Z", status: "ok" } } }) } });
      const card = screen.getByTestId("cockpit-data-sources");
      expect(card).toHaveTextContent("3");
      expect(screen.getByTestId("data-sources-registry-old")).toHaveTextContent(/last updated/);
      expect(card).toHaveTextContent("2026-11-20 16:14");
    });

    it("retained data + error is visibly marked stale for each child", () => {
      apply({
        "quarterlyRanking.countdown": { data: full([qrow(0, "eligible")]), error: new Error("refetch") },
        "quarterlyRanking.formula": { data: { version: "1" } },
        dataSources: { data: adaptCockpitSummaryRead({ data: { items: [{ id: "s", name: "s", status: "healthy", observed_at: new Date().toISOString(), freshness: null, reason: null }], summary: { total_items: 1, degraded_items: 0, observed_at: new Date().toISOString(), status: "ok" } } }), error: new Error("refetch") },
        "portfolioBook.summary": { data: {
          nav: { value: 1, reason: null }, cash: { value: 1, reason: null }, holdings: { value: 0, reason: null },
          pnlToday: { value: 0, reason: null }, totalPnl: { value: 0, reason: null }, currency: "TWD", asOf: null, personas: [],
        }, error: new Error("refetch") },
      });
      renderPage(<OneRingCockpitPage />);
      for (const id of ["quarterly-stale", "data-sources-stale", "capital-stale"]) {
        expect(screen.getByTestId(id)).toHaveTextContent("may be stale");
      }
    });
  });
});
