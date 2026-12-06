// FE-RANKING-CENTER-TRADING-RANKS-20261201 — both Ranking Center tabs against hosted-shape fixtures.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import {
  adaptQuarterlyRankingFormula,
  adaptQuarterlyRankingRows,
  adaptRollingRankings,
} from "@/lib/bff-v1/management";
import { PersonaLeaguePage } from "./PersonaLeague";
import { QuarterlyRankingPage } from "./QuarterlyRanking";

const mocks = vi.hoisted(() => ({ useV5Live: vi.fn() }));
vi.mock("@/management/pages/v5/useV5Live", () => ({ useV5Live: mocks.useV5Live }));

const SNAPSHOT = "ranking-rolling-short-cycle-9f7d9f6913dcec2cbfb395f2";
const FORMULA_WIRE = {
  data: {
    id: "pm12-quarterly-ranking-formula",
    formula_id: "pm12-quarterly-ranking-formula",
    version: "pm12-return-on-capital-v2",
    weights: { pnl: 0.35, risk: 0.25, execution: 0.25, activity: 0.15 },
    version_history: [
      { version: "pm12-return-on-capital-v2", effective_at: "2026-11-12T00:00:00Z" },
      { version: "pm12-default-v1", effective_at: "2026-05-23T00:00:00Z" },
    ],
  },
};

const trader = (id: string, name: string, rank: number | null, pnl: number | null, extra: object = {}) => ({
  id, persona_id: id, name, state: "paper_owner", stage: "running", tier: "unknown", tier_label: "Unknown",
  overall_score: rank === null ? null : 80 - rank, formula_version: "pm12-return-on-capital-v2",
  period: "short_cycle", ranking_snapshot_id: SNAPSHOT, rank, eligible: rank !== null,
  metrics: {
    pnl, pnl_return: pnl === null ? null : pnl / 100000, total_trades: pnl === null ? 0 : 12,
    latest_telemetry_at: "2026-12-01T07:00:00Z",
  },
  components: { overall_score: 70, pnl_score: 61, risk_score: 77.5, execution_score: 80, activity_score: 5 },
  exclusion_codes: [], ...extra,
});
const retired = (i: number) => ({
  ...trader(`persona-strat-probe-${i}`, `Source15 probe ${i}`, null, null, {
    state: "retired", stage: "retired", eligible: false,
    exclusion_reason: "Inactive lifecycle state: retired; PnL, capital or matching performance period is unknown",
    exclusion_codes: ["unknown_pnl_return", "inactive_lifecycle"],
  }),
  metrics: { pnl: null, pnl_return: null, total_trades: 0, latest_telemetry_at: null },
});

const ROLLING_WEIGHTS = { pnl: 0.35, risk: 0.25, execution: 0.25, activity: 0.15 };

const rollingWire = (items: object[], groupExtra: Record<string, unknown> = {}) => ({
  data: {
    id: "management-persona-league-rankings", ranking_snapshot_id: SNAPSHOT,
    items: [{ id: "persona-league-overall", ranking_id: "persona-league-overall", criteria: "overall",
      formula_version: "pm12-return-on-capital-v2", weights: ROLLING_WEIGHTS, ranking_snapshot_id: SNAPSHOT, items, ...groupExtra }],
    summary: { persona_count: items.length },
  },
  meta: { surfaces: { persona_league_rankings: { snapshot_at: "2026-12-01T07:02:35Z" } } },
});

const SHIPPED = [
  trader("persona-ee7112a829d38b9135ac", "衡岳", 1, 843.08),
  trader("persona-6507750312870d03a241", "澄川", 2, 436.05),
  trader("persona-2448c7053e33ea48da47", "青禾", 3, 124.09),
  retired(1),
];
const HOSTED_UNRANKED = [
  ...Array.from({ length: 169 }, (_, i) => retired(i)),
  trader("persona-ee7112a829d38b9135ac", "衡岳", null, null, { exclusion_codes: ["unknown_fill_rate", "unknown_pnl_return", "missing_telemetry"] }),
  trader("persona-6507750312870d03a241", "澄川", null, null, { exclusion_codes: ["unknown_pnl_return"] }),
  trader("persona-2448c7053e33ea48da47", "青禾", null, null, { exclusion_codes: ["unknown_pnl_return"] }),
  trader("persona-release-probe", "Release Probe", null, null),
];

function mockBackend({ rolling, quarterly, proposals = [] }: { rolling: object; quarterly: object[]; proposals?: unknown }) {
  const rollingRows = adaptRollingRankings(rolling);
  const quarterlyRows = adaptQuarterlyRankingRows({ data: { items: quarterly.map((q) => ({ ...q, quarter: "2026-Q4" })) } });
  const formula = adaptQuarterlyRankingFormula(FORMULA_WIRE);
  mocks.useV5Live.mockImplementation((_l, _d, opts?: { cacheKey?: string }) => {
    const key = opts?.cacheKey ?? "";
    const data = key.includes("recommendations") ? proposals
      : key.includes("formula") ? formula
      : key.startsWith("oversight.personaLeague") ? rollingRows
      : quarterlyRows;
    return { data, loading: false, error: null, refresh: vi.fn() };
  });
}

const renderPage = (el: ReactElement) =>
  render(<I18nextProvider i18n={i18n}><MemoryRouter>{el}</MemoryRouter></I18nextProvider>);

const bodyRowTexts = (table: HTMLElement) =>
  within(table).getAllByRole("row").slice(1).map((r) => r.textContent ?? "");

describe("Ranking Center shows the trading personas' real ranks", () => {
  beforeEach(async () => {
    mocks.useV5Live.mockReset();
    await i18n.changeLanguage("en-US");
  });
  afterEach(cleanup);

  it("lists 衡岳, 澄川, 青禾 in backend rank order with the same ranks on both tabs and no retired name ranked", () => {
    mockBackend({ rolling: rollingWire(SHIPPED), quarterly: SHIPPED });

    const rolling = renderPage(<PersonaLeaguePage />);
    const rollingTable = screen.getAllByRole("table")[0];
    const rollingRows = bodyRowTexts(rollingTable);
    expect(rollingRows).toHaveLength(3);
    expect(rollingRows[0]).toMatch(/^#1.*衡岳.*0\.84%.*\$?843\.08.*12/);
    expect(rollingRows[1]).toMatch(/^#2.*澄川.*0\.44%.*436\.05/);
    expect(rollingRows[2]).toMatch(/^#3.*青禾.*0\.12%.*124\.09/);
    expect(rollingRows[0]).toContain("2026-12-01 15:00"); // Asia/Taipei
    expect(rollingRows.join(" ")).not.toContain("Source15");
    expect(rolling.container.textContent).not.toMatch(/30-Day Rolling|rolling-live|Multi-Factor v1\.2|100%/);
    // backend period / snapshot / formula, not invented
    expect(screen.getByText("Short cycle")).toBeInTheDocument();
    expect(screen.getByText(SNAPSHOT)).toBeInTheDocument();
    expect(screen.getAllByText("pm12-return-on-capital-v2").length).toBeGreaterThan(0);
    // the retired probe is under Unranked with a Chinese-mapped reason (en-US here), never a rank
    const unranked = screen.getByTestId("rolling-unranked");
    expect(within(unranked).getByText("Source15 probe 1")).toBeInTheDocument();
    expect(unranked.textContent).not.toMatch(/#\d/);
    expect(unranked.textContent).not.toMatch(/unknown_pnl_return|inactive_lifecycle|Inactive lifecycle state/);
    rolling.unmount();

    renderPage(<QuarterlyRankingPage />);
    const quarterlyRows = bodyRowTexts(screen.getAllByRole("table")[0]);
    expect(quarterlyRows).toHaveLength(3);
    expect(quarterlyRows[0]).toMatch(/^#1.*衡岳/);
    expect(quarterlyRows[1]).toMatch(/^#2.*澄川/);
    expect(quarterlyRows[2]).toMatch(/^#3.*青禾/);
    expect(quarterlyRows.join(" ")).not.toContain("Source15");
  });

  it("rolling tab renders formula_version and weights from the rankings fixture without a formula request; quarterly tab keeps the formula read with effective date", () => {
    mockBackend({ rolling: rollingWire(SHIPPED), quarterly: SHIPPED });

    // Rolling tab: formula_version + weights from rankings response, NO formula request, NO effective date, policy link present.
    mocks.useV5Live.mockClear();
    const rollingView = renderPage(<PersonaLeaguePage />);
    const calledKeys = mocks.useV5Live.mock.calls.map((c) => (c[2] as { cacheKey?: string } | undefined)?.cacheKey ?? "");
    expect(calledKeys.some((k) => k.includes("formula"))).toBe(false);
    const rollingCard = screen.getByTestId("ranking-formula-card");
    expect(within(rollingCard).getByText("pm12-return-on-capital-v2")).toBeInTheDocument();
    expect(rollingCard).toHaveTextContent("PnL");
    expect(rollingCard).toHaveTextContent("0.35");
    expect(rollingCard).toHaveTextContent("Risk");
    expect(rollingCard).toHaveTextContent("0.25");
    expect(rollingCard).toHaveTextContent("Activity");
    expect(rollingCard).toHaveTextContent("0.15");
    expect(rollingCard.textContent).not.toContain("2026-11-12");
    expect(rollingCard.textContent).not.toContain("Effective 2026");
    expect(within(rollingCard).getByRole("link", { name: "Governance Decisions → Policy" })).toHaveAttribute(
      "href", "/management/governance-decisions?tab=policy");
    rollingView.unmount();

    // Quarterly tab: unchanged from AC3 (formula version, effective date, weights card, formula & policy links).
    const quarterlyView = renderPage(<QuarterlyRankingPage />);
    const quarterlyCard = screen.getByTestId("ranking-formula-card");
    expect(within(quarterlyCard).getByText("pm12-return-on-capital-v2")).toBeInTheDocument();
    expect(quarterlyCard).toHaveTextContent("Effective 2026-11-12");
    expect(within(quarterlyCard).getByRole("link", { name: "Governance Decisions → Policy" })).toHaveAttribute(
      "href", "/management/governance-decisions?tab=policy");
    expect(within(quarterlyCard).getByRole("link", { name: "View formula" })).toHaveAttribute(
      "href", "/management/ranking/formulas/pm12-quarterly-ranking-formula");
    quarterlyView.unmount();
  });

  it("rolling tab renders 未提供 in zh-TW when rankings response omits formula_version and never falls back to another endpoint or hard-coded value", async () => {
    await i18n.changeLanguage("zh-TW");
    const noVersionItems = SHIPPED.map((r) => ({ ...r, formula_version: null }));
    const rollingRows = adaptRollingRankings(rollingWire(noVersionItems, { formula_version: null, weights: null }));
    mocks.useV5Live.mockImplementation((_l, _d, opts?: { cacheKey?: string }) => {
      const key = opts?.cacheKey ?? "";
      if (key.includes("formula")) throw new Error("rolling tab must not request quarterly-ranking/formula");
      return { data: key.includes("recommendations") ? [] : rollingRows, loading: false, error: null, refresh: vi.fn() };
    });

    renderPage(<PersonaLeaguePage />);
    const card = screen.getByTestId("ranking-formula-card");
    expect(within(card).getByText("未提供")).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/pm12-return-on-capital-v2|Multi-Factor v1\.2|起生效/);
    expect(within(card).getByRole("link", { name: "治理決策 → 政策" })).toHaveAttribute(
      "href", "/management/governance-decisions?tab=policy");
  });

  it("search after paging the unranked list shows the match instead of an empty page", () => {
    const rows = Array.from({ length: 21 }, (_, i) => trader(`persona-t${i}`, `Trader ${i}`, null, null));
    mockBackend({ rolling: rollingWire(rows), quarterly: rows });
    renderPage(<QuarterlyRankingPage />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.change(screen.getByPlaceholderText("Search persona name or ID..."), { target: { value: "Trader 20" } });
    const unranked = screen.getByTestId("quarterly-unranked");
    expect(within(unranked).getAllByRole("row")).toHaveLength(2);
    expect(unranked).toHaveTextContent("Trader 20");
  });

  it("translates the filter block and evaluation context on zh-TW", async () => {
    await i18n.changeLanguage("zh-TW");
    mockBackend({ rolling: rollingWire(SHIPPED), quarterly: SHIPPED });
    const view = renderPage(<QuarterlyRankingPage />);
    for (const en of ["Evaluation Context", "Search & Filters", "All Eligibility", "All Tiers", "Insufficient Data", "Search persona name or ID"]) {
      expect(view.container.textContent).not.toContain(en);
    }
    expect(screen.getByText("評估脈絡")).toBeInTheDocument();
    expect(screen.getByText("搜尋與篩選")).toBeInTheDocument();
  });

  it("zh-TW renders no English Tier / Performance Center labels on either tab", async () => {
    await i18n.changeLanguage("zh-TW");
    mockBackend({ rolling: rollingWire(SHIPPED), quarterly: SHIPPED });
    for (const page of [<PersonaLeaguePage key="r" />, <QuarterlyRankingPage key="q" />]) {
      const view = renderPage(page);
      expect(view.container.textContent).not.toMatch(/Performance Center|\bTier\b/);
      expect(view.container.textContent).toContain("績效中心");
      view.unmount();
    }
  });

  it("cold-route read budget: rolling returns to baseline 2 reads and quarterly stays at 3 (evidence for AC9)", () => {
    mockBackend({ rolling: rollingWire(SHIPPED), quarterly: SHIPPED });
    const keysFor = (el: ReactElement) => {
      mocks.useV5Live.mockClear();
      const view = renderPage(el);
      const keys = new Set(mocks.useV5Live.mock.calls.map((c) => (c[2] as { cacheKey?: string } | undefined)?.cacheKey ?? "?"));
      view.unmount();
      return [...keys].sort();
    };
    const rolling = keysFor(<PersonaLeaguePage />);
    const quarterly = keysFor(<QuarterlyRankingPage />);
    expect(rolling).toEqual(["oversight.personaLeague.rankings", "oversight.quarterlyRanking.recommendations"]);
    expect(rolling).toHaveLength(2); // baseline: rankings + recommendations (no formula read)
    expect(quarterly).toHaveLength(3); // rows (all pages on one useV5Live read) + formula + recommendations
  });

  it("2026-12-01 hosted shape: 173 rows, every rank null → no rank number and no 'nothing returned' claim", () => {
    mockBackend({ rolling: rollingWire(HOSTED_UNRANKED), quarterly: HOSTED_UNRANKED });
    expect(HOSTED_UNRANKED).toHaveLength(173);

    for (const [page, testId] of [[<PersonaLeaguePage key="r" />, "rolling-unranked"], [<QuarterlyRankingPage key="q" />, "quarterly-unranked"]] as const) {
      const view = renderPage(page);
      expect(screen.getAllByText("No persona has a rank yet").length).toBeGreaterThan(0);
      expect(view.container.textContent).toContain("The backend returned 173 personas, none of them ranked");
      expect(view.container.textContent).not.toMatch(/No Live Rows Loaded|returned no personas|Live data unavailable/);
      expect(view.container.textContent).not.toMatch(/#\d/);
      const unranked = screen.getByTestId(testId);
      expect(unranked).toHaveTextContent("173 personas have no rank");
      // paged (10 per page) and reasons are mapped text, never raw codes or the English backend sentence
      expect(within(unranked).getAllByRole("row")).toHaveLength(11);
      expect(view.container.textContent).not.toMatch(/unknown_|inactive_lifecycle|missing_telemetry|insufficient_data|Inactive lifecycle state/);
      view.unmount();
    }
  });

  it("maps reason codes with their numbers and partial period to plain text", () => {
    const rows = [trader("persona-x", "角色X", null, null, {
      exclusion_codes: ["insufficient_trades", "mystery_code"],
      exclusion_details: [{ code: "insufficient_trades", actual: 12, required: 200 }],
      partial_period: { start_at: "2026-11-20T00:00:00Z" },
    })];
    mockBackend({ rolling: rollingWire(rows), quarterly: rows });
    renderPage(<PersonaLeaguePage />);
    const unranked = screen.getByTestId("rolling-unranked");
    expect(unranked).toHaveTextContent("Not enough fills (12 / need 200)");
    expect(unranked).toHaveTextContent("Partial period (since 2026-11-20)");
    expect(unranked).toHaveTextContent("Other exclusion (no description from the backend)");
    expect(unranked.textContent).not.toContain("mystery_code");
  });

  it("renders quarterly hosted-shape partial_period_start_at / partial_period_date with Taipei date, no-start only when absent, and nothing when false", async () => {
    await i18n.changeLanguage("zh-TW");
    const rows = [
      trader("persona-hosted-both", "衡岳", 1, 843.08, {
        partial_period: true,
        partial_period_start_at: "2026-12-03T00:00:00Z",
        partial_period_date: "2026-12-03",
        metrics: {
          pnl: 843.08,
          pnl_return: 0.0084308,
          total_trades: 12,
          latest_telemetry_at: "2026-12-06T06:00:00Z",
          partial_period: true,
          partial_period_start_at: "2026-12-03T00:00:00Z",
          partial_period_date: "2026-12-03",
        },
      }),
      trader("persona-date-only", "澄川", 2, 436.05, {
        partial_period: true,
        partial_period_date: "2026-12-03",
      }),
      trader("persona-start-at-taipei", "青禾", 3, 124.09, {
        partial_period: true,
        partial_period_start_at: "2026-12-02T16:00:00Z",
        partial_period_date: "2026-12-02",
      }),
      trader("persona-no-start", "無起始日角色", 4, 50, {
        partial_period: true,
      }),
      trader("persona-full-period", "完整期間角色", 5, 10, {
        partial_period: false,
      }),
    ];
    mockBackend({ rolling: rollingWire(rows), quarterly: rows });

    renderPage(<QuarterlyRankingPage />);
    const quarterlyRows = bodyRowTexts(screen.getAllByRole("table")[0]);
    expect(quarterlyRows).toHaveLength(5);

    expect(quarterlyRows[0]).toContain("衡岳");
    expect(quarterlyRows[0]).toContain("部分期間（自 2026-12-03 起）");
    expect(quarterlyRows[0]).not.toContain("部分期間（起始日後端未提供）");

    expect(quarterlyRows[1]).toContain("澄川");
    expect(quarterlyRows[1]).toContain("部分期間（自 2026-12-03 起）");
    expect(quarterlyRows[1]).not.toContain("部分期間（起始日後端未提供）");

    expect(quarterlyRows[2]).toContain("青禾");
    expect(quarterlyRows[2]).toContain("部分期間（自 2026-12-03 起）");
    expect(quarterlyRows[2]).not.toContain("部分期間（起始日後端未提供）");

    expect(quarterlyRows[3]).toContain("無起始日角色");
    expect(quarterlyRows[3]).toContain("部分期間（起始日後端未提供）");
    expect(quarterlyRows[3]).not.toContain("部分期間（自 ");

    expect(quarterlyRows[4]).toContain("完整期間角色");
    expect(quarterlyRows[4]).not.toContain("部分期間（自 ");
    expect(quarterlyRows[4]).not.toContain("部分期間（起始日後端未提供）");
  });

  it("renders Chinese labels on zh-TW and says the recommendation column is empty in Chinese", async () => {
    await i18n.changeLanguage("zh-TW");
    mockBackend({ rolling: rollingWire(SHIPPED), quarterly: SHIPPED });
    const view = renderPage(<PersonaLeaguePage />);
    expect(screen.getByText("未排名")).toBeInTheDocument();
    expect(screen.getByTestId("rolling-proposal-empty")).toHaveTextContent("目前沒有任何排名建議");
    expect(view.container.textContent).toContain("尚未分級");
    expect(view.container.textContent).not.toMatch(/\bUnknown\b|unknown/);
    expect(view.container.textContent).toContain("NT$");
    expect(view.container.textContent).toContain("（台北）");
  });

  it("shows 無資料 with its reason for values the backend did not send, never an invented value", async () => {
    await i18n.changeLanguage("zh-TW");
    const bare = [{ persona_id: "persona-bare", name: "裸角色", rank: 1 }];
    mockBackend({ rolling: { data: { items: bare } }, quarterly: bare });
    renderPage(<PersonaLeaguePage />);
    expect(screen.getAllByText("無資料").length).toBeGreaterThanOrEqual(4);
    expect(screen.getAllByTitle(/後端未提供/).length).toBeGreaterThan(0);
  });
});

describe("adapters keep unranked rows unranked", () => {
  it("rolling adapter never assigns a position-based rank, keeps backend order, and captures formula_version + weights", () => {
    const rows = adaptRollingRankings(rollingWire([retired(1), trader("a", "A", 2, 10), trader("b", "B", 1, 20)]))!;
    expect(rows.map((r) => r.personaId)).toEqual(["persona-strat-probe-1", "a", "b"]);
    expect(rows.map((r) => Number.isFinite(r.currentRank))).toEqual([false, true, true]);
    expect(rows.meta).toMatchObject({
      period: "short_cycle",
      snapshotId: SNAPSHOT,
      formulaVersion: "pm12-return-on-capital-v2",
      weights: ROLLING_WEIGHTS,
      evidenceCoverage: null,
    });
    const bare = adaptRollingRankings({ data: { items: [{ persona_id: "p1", rank: 1 }] } })!;
    expect(bare.meta?.formulaVersion).toBeNull();
    expect(bare.meta?.weights).toBeNull();
  });

  it("quarterly adapter no longer uses index + 1 as a rank", () => {
    const rows = adaptQuarterlyRankingRows({ data: { items: [{ persona_id: "p1", rank: null }, { persona_id: "p2", rank: 4 }] } })!;
    expect(Number.isNaN(rows[0].currentRank)).toBe(true);
    expect(rows[1].currentRank).toBe(4);
  });

  it("quarterly adapter reads partial_period_start_at then partial_period_date while keeping existing aliases", () => {
    const rows = adaptQuarterlyRankingRows({
      data: {
        items: [
          {
            persona_id: "hosted-both",
            rank: 1,
            partial_period: true,
            partial_period_start_at: "2026-12-03T00:00:00Z",
            partial_period_date: "2026-12-02",
          },
          {
            persona_id: "date-fallback",
            rank: 2,
            partial_period: true,
            partial_period_start_at: "",
            partial_period_date: "2026-12-03",
          },
          {
            persona_id: "metrics-fallback",
            rank: 3,
            metrics: {
              partial_period: true,
              partial_period_start_at: "2026-12-03T00:00:00Z",
              partial_period_date: "2026-12-03",
            },
          },
          {
            persona_id: "legacy-flat",
            rank: 4,
            partial_period: true,
            partial_period_start: "2026-11-15T00:00:00Z",
          },
          {
            persona_id: "legacy-object",
            rank: 5,
            partial_period: { start_at: "2026-11-20T00:00:00Z" },
          },
          {
            persona_id: "no-start",
            rank: 6,
            partial_period: true,
          },
          {
            persona_id: "explicit-false",
            rank: 7,
            partial_period: false,
            partial_period_start_at: "2026-12-03T00:00:00Z",
          },
        ],
      },
    })!;
    expect(rows.map((r) => ({ id: r.personaId, partialPeriod: r.partialPeriod, partialPeriodStart: r.partialPeriodStart }))).toEqual([
      { id: "hosted-both", partialPeriod: true, partialPeriodStart: "2026-12-03T00:00:00Z" },
      { id: "date-fallback", partialPeriod: true, partialPeriodStart: "2026-12-03" },
      { id: "metrics-fallback", partialPeriod: true, partialPeriodStart: "2026-12-03T00:00:00Z" },
      { id: "legacy-flat", partialPeriod: true, partialPeriodStart: "2026-11-15T00:00:00Z" },
      { id: "legacy-object", partialPeriod: true, partialPeriodStart: "2026-11-20T00:00:00Z" },
      { id: "no-start", partialPeriod: true, partialPeriodStart: null },
      { id: "explicit-false", partialPeriod: false, partialPeriodStart: "2026-12-03T00:00:00Z" },
    ]);
  });

  it("formula adapter takes the effective date of the served version from the history", () => {
    expect(adaptQuarterlyRankingFormula(FORMULA_WIRE)).toMatchObject({
      version: "pm12-return-on-capital-v2", formulaId: "pm12-quarterly-ranking-formula", activeFrom: "2026-11-12T00:00:00Z",
    });
  });
});
