import i18n from "@/i18n";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { PersonaStrategyPoolPanel } from "./PersonaStrategyPoolPanel";
import type { PersonaManagementEnvelope, PersonaStrategyPoolView, PoolVersionRecord } from "@/lib/bff-v1/personas";

const CS = "sha256:" + "a".repeat(64);
const CS2 = "sha256:" + "b".repeat(64);
const ok = (source: string) => ({ status: "ok", source, reason: null });
const member = (ref: string, cs: string, stage: string, w: number, extra = {}) => ({
  artifact_ref: ref, checksum: cs, stage, risk_weight: w, baseline_ref: "approved-gate-baseline",
  joined_at: "2026-10-01T00:00:00Z", ...extra,
});
const v1 = { tenant_id: "t", persona_id: "p", pool_version: 1, digest: "d1", change_reason: "bootstrap",
  members: [member("artifact-momentum", CS, "active", 0.5), member("artifact-old", CS2, "active", 0.5)] };
const v2 = { tenant_id: "t", persona_id: "p", pool_version: 2, digest: "d2", change_reason: "reduce_risk",
  members: [member("artifact-momentum", CS, "active", 0.4),
    member("artifact-old", CS2, "removed", 0, { removed_at: "2026-11-01T00:00:00Z", removal_reason: "evolution_competition" })] };

const envelope = (over: Record<string, unknown> = {}, surfaces: Record<string, unknown> = {}): PersonaManagementEnvelope => ({
  data: {
    persona: { id: "p", lifecycle_state: "paper_running" },
    strategyPool: {
      current: v2, versions: [v1, v2],
      memberVirtualBooks: [
        { artifact_ref: "artifact-momentum", checksum: CS, stage: "active", risk_weight: 0.4,
          baseline_ref: "approved-gate-baseline", status: "ok", reason: null,
          book: { net_of_costs: { total_return: 0.0312, sharpe_ratio: 1.25, max_drawdown: 0.04, observation_count: 21, basis: "net" },
            baseline_comparison: { status: "compared", sharpe_delta: 0.2, drawdown_delta: -0.01 } } },
        { artifact_ref: "artifact-old", checksum: CS2, stage: "removed", risk_weight: 0,
          baseline_ref: "approved-gate-baseline", status: "unavailable", reason: "member_book_missing_incomplete_or_mismatched", book: null },
      ],
      health: { pool_version: 2, window_trading_days: 20,
        gross_utilisation: { status: "known", value: 0.4, reason: null },
        drawdown_utilisation: { status: "known", value: 0.2, reason: null },
        effective_bets: { status: "unknown", value: null, reason: "virtual_book_window_missing" },
        idle_day_share: { status: "known", value: 0, reason: null } },
      cycles: [{ packet_id: "cycle-current", status: "observing", updated_at: "2026-11-13T08:00:00Z",
        phase: "terminal", failure_reason: null, decisions: [{ kind: "no_action", status: "staged" }] }],
      openDemands: [{ demand_id: "dem-1", persona_id: "p", mandate: "Taiwan equities", short_measure: "health_inputs_unknown", status: "open" }],
      ...over,
    },
  },
  meta: { surfaces: {
    strategy_pool: ok("persona_owner"), strategy_pool_versions: ok("persona_owner"),
    member_virtual_books: { status: "unavailable", reason: "member_books_incomplete" },
    pool_health: ok("persona_cycle_owner"), autonomy_cycles: ok("persona_cycle_owner"), open_demands: ok("research_owner"),
    ...surfaces } as never },
});

// Owner shape recorded in the 2026-12-01 task brief. Only the two endpoint
// refusal dates were supplied; intermediate dates below fill that same range.
const refusalCodes = [
  "virtual_book_source_missing", "virtual_book_source_missing",
  "virtual_book_history_missing", "virtual_book_history_missing",
  "virtual_book_high_water_history_missing", "virtual_book_high_water_history_missing",
  "virtual_book_high_water_history_missing", "virtual_book_source_missing",
  "virtual_book_high_water_history_missing",
];
const refusalDays = ["17", "18", "19", "20", "21", "22", "23", "29", "30"];
const chengchuanPool = (): PersonaStrategyPoolView => {
  const first: PoolVersionRecord = {
    tenant_id: "t", persona_id: "persona-6507750312870d03a241", pool_version: 1,
    digest: CS, created_at: "2026-11-16T00:00:00Z", decision: null,
    change_reason: "first member derived from the persona's approved paper artifact (owner records)",
    members: [member("artifact-persona-paper-039ad01f8bcd2b4aa466", CS, "active", 1)],
  };
  const versions = [first, ...refusalCodes.map((code, i): PoolVersionRecord => ({
    ...first, pool_version: i + 2, created_at: `2026-11-${refusalDays[i]}T00:00:00Z`,
    change_reason: `paper pool reweight: refused; ${code}`,
    decision: { status: "refused", reasons: [code] },
  }))];
  const unknown = { status: "unknown", value: null, reason: "health_window_missing_or_invalid" };
  return {
    current: versions[9], versions, memberVirtualBooks: null, memberRules: null,
    health: { pool_version: 9, window_start: null, window_end: null,
      gross_utilisation: unknown, drawdown_utilisation: unknown, idle_day_share: unknown,
      effective_bets: unknown, demand_reasons: ["health_inputs_unknown"] },
    cycles: [], openDemands: [],
  };
};

describe("PersonaStrategyPoolPanel", () => {
  it.each(["zh-TW", "en-US"])("separates the hosted Chengchuan refusals from applied versions in %s", async (language) => {
    await i18n.changeLanguage(language);
    try {
      const pool = chengchuanPool();
      // Deliberately scramble the response order: dates and latest reason must
      // come from the records rather than the position in the owner's list.
      pool.versions = [...pool.versions!].reverse();
      const before = JSON.stringify(pool);
      const { container } = render(<PersonaStrategyPoolPanel management={envelope({ ...pool })} />);
      const t = i18n.getFixedT(language);
      expect(screen.getAllByTestId("pool-version")).toHaveLength(1);
      expect(screen.getByTestId("pool-version")).toHaveTextContent("v1");
      const summary = screen.getByTestId("pool-refused-summary");
      expect(screen.getAllByTestId("pool-refused-summary")).toHaveLength(1);
      expect(summary).toHaveTextContent(t("persona.pool.refusedSummary", {
        count: 9, first: "2026-11-17", last: "2026-11-30",
        reason: t("persona.pool.reasons.virtual_book_high_water_history_missing"),
      }));
      const disclosure = screen.getByTestId("pool-refused-attempts");
      expect(disclosure).not.toHaveAttribute("open");
      fireEvent.click(summary);
      expect(disclosure).toHaveAttribute("open");
      const attempts = within(screen.getByTestId("pool-refused-list")).getAllByRole("listitem");
      expect(attempts).toHaveLength(9);
      expect(attempts[0]).toHaveTextContent("2026-11-30");
      expect(attempts[8]).toHaveTextContent("2026-11-17");
      expect(screen.getByTestId("pool-refused-list")).toHaveTextContent(t("persona.pool.reasons.virtual_book_source_missing"));
      expect(screen.getByTestId("pool-refused-list")).toHaveTextContent(t("persona.pool.reasons.virtual_book_history_missing"));
      fireEvent.click(summary);
      expect(disclosure).not.toHaveAttribute("open");
      const health = within(screen.getByTestId("pool-health"));
      expect(health.getAllByText(t("persona.pool.measureUnknown"))).toHaveLength(4);
      expect(health.getAllByText(t("persona.pool.reasons.health_window_missing_or_invalid"))).toHaveLength(4);
      for (const code of [...refusalCodes, "health_inputs_unknown", "health_window_missing_or_invalid"]) {
        expect(container.textContent).not.toContain(code);
      }
      expect(JSON.stringify(pool)).toBe(before);
    } finally {
      cleanup();
      await i18n.changeLanguage("zh-TW");
    }
  });

  it("lists the newest applied version first, retaining legacy null and absent decisions", () => {
    const pool = chengchuanPool();
    const latest: PoolVersionRecord = { ...pool.versions![0], pool_version: 11, decision: { status: "applied" } };
    pool.versions!.push(latest, { ...latest, pool_version: 12, decision: undefined });
    render(<PersonaStrategyPoolPanel management={envelope({ ...pool })} />);
    const cards = screen.getAllByTestId("pool-version");
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveTextContent("v12");
    expect(cards[1]).toHaveTextContent("v11");
    expect(cards[2]).toHaveTextContent("v1");
  });

  it.each(["zh-TW", "en-US"])("explains health input reasons and preserves an unknown refusal code in %s", async (language) => {
    await i18n.changeLanguage(language);
    try {
      const pool = chengchuanPool();
      pool.versions = [{ ...pool.versions![9], decision: { status: "refused", reasons: ["future_pool_reason"] } }];
      pool.health!.effective_bets = { status: "unknown", value: null, reason: "health_inputs_unknown" };
      const { container } = render(<PersonaStrategyPoolPanel management={envelope({ ...pool })} />);
      const t = i18n.getFixedT(language);
      expect(screen.queryByTestId("pool-version")).toBeNull();
      expect(screen.getByTestId("pool-refused-summary")).toHaveTextContent(t("persona.pool.reasonOther", { code: "future_pool_reason" }));
      expect(screen.getByTestId("pool-health")).toHaveTextContent(t("persona.pool.reasons.health_inputs_unknown"));
      expect(container.textContent).not.toContain("health_inputs_unknown");
    } finally {
      cleanup();
      await i18n.changeLanguage("zh-TW");
    }
  });

  it("does not show a refusal disclosure for an applied-only pool", () => {
    render(<PersonaStrategyPoolPanel management={envelope()} />);
    expect(screen.queryByTestId("pool-refused-attempts")).toBeNull();
    expect(screen.getAllByTestId("pool-version")).toHaveLength(2);
  });

  it("shows members, stage, weight, book vs baseline, health, cycles and demands", () => {
    render(<PersonaStrategyPoolPanel management={envelope()} />);
    const row = screen.getByTestId("pool-member-artifact-momentum");
    expect(within(row).getByText("active")).toBeTruthy();
    expect(within(row).getByText("0.40")).toBeTruthy();
    expect(within(row).getByText("3.1%")).toBeTruthy();
    expect(within(row).getByText(/ΔSharpe 0.20/)).toBeTruthy();
    expect(within(screen.getByTestId("pool-health")).getByText("0.400")).toBeTruthy();
    expect(screen.getByText(/virtual_book_window_missing/)).toBeTruthy();
    expect(screen.getByTestId("pool-cycles").textContent).toContain("cycle-current");
    expect(screen.getByTestId("pool-demands").textContent).toContain("dem-1");
    expect(screen.getByTestId("pool-persona-state").textContent).toBe("運行中");
  });

  it("keeps a removed member visible in history and shows its book as unavailable, not zeros", () => {
    render(<PersonaStrategyPoolPanel management={envelope()} />);
    expect(screen.getByTestId("pool-removed-2-artifact-old").textContent).toContain("evolution_competition");
    const removed = screen.getByTestId("pool-member-book-unavailable-artifact-old");
    expect(removed.textContent).toContain("無法讀取");
    expect(screen.getByTestId("pool-books-unavailable")).toBeTruthy();
  });

  it("renders explicit unavailable sections with owner reasons and no rows", () => {
    const env = envelope(
      { current: null, versions: null, health: null, cycles: null, openDemands: null, memberVirtualBooks: null },
      { strategy_pool: { status: "unavailable", reason: "owner_http_503" },
        pool_health: { status: "unavailable", reason: "latest_cycle_observation_missing" },
        autonomy_cycles: { status: "unavailable", reason: "cycle_owner_store_missing" },
        open_demands: { status: "unavailable", reason: "demands_payload_invalid" },
        strategy_pool_versions: { status: "unavailable", reason: "owner_http_503" } },
    );
    render(<PersonaStrategyPoolPanel management={env} />);
    expect(screen.getByTestId("pool-current-unavailable").textContent).toContain("owner_http_503");
    expect(screen.getByTestId("pool-health-unavailable").textContent).toContain("latest_cycle_observation_missing");
    expect(screen.getByTestId("pool-cycles-unavailable")).toBeTruthy();
    expect(screen.getByTestId("pool-demands-unavailable")).toBeTruthy();
    expect(screen.queryByTestId("pool-member-artifact-momentum")).toBeNull();
    expect(screen.queryByTestId("pool-cycles")).toBeNull();
  });

  it("distinguishes empty lists from unavailable", () => {
    render(<PersonaStrategyPoolPanel management={envelope({ cycles: [], openDemands: [] })} />);
    expect(screen.getByTestId("pool-cycles-empty")).toBeTruthy();
    expect(screen.getByTestId("pool-demands-empty")).toBeTruthy();
  });

  it("is unavailable when the management read failed or lacks strategyPool", () => {
    const { unmount } = render(<PersonaStrategyPoolPanel management={null} managementUnavailable />);
    expect(screen.getByTestId("pool-unavailable-all")).toBeTruthy();
    unmount();
    render(<PersonaStrategyPoolPanel management={{ data: { persona: { id: "p" } } }} />);
    expect(screen.getByTestId("pool-unavailable-all")).toBeTruthy();
  });

  describe("member rules (FE-PERSONA-STRATEGY-VISIBILITY-20261119)", () => {
    const momentumRow = {
      artifact_ref: "artifact-momentum", checksum: CS, status: "ok", reason: null,
      strategy_id: "strategy-persona-06d4775a9b6a8f63b311", version: "1.0.0",
      strategy_logic: { kind: "close_to_close_momentum", positive_action: "BUY", non_positive_action: "SELL",
        lookback_parameter: "lookback_bars", threshold_parameter: "momentum_threshold" },
      parameters: { market: "TW", symbols: ["2330.TWSE"], bar_frequency: "1d", lookback_bars: 2,
        quantity_type: "SHARES", order_quantity: 1, momentum_threshold: 0.0 },
    };
    const unknownRow = {
      artifact_ref: "artifact-old", checksum: CS2, status: "ok", reason: null, strategy_id: "strategy-old",
      strategy_logic: { kind: "stat_arb_pairs_zscore" }, parameters: { window: 30, symbols: ["2330.TWSE", "2317.TWSE"] },
    };
    const renderIt = (env: PersonaManagementEnvelope) =>
      render(<MemoryRouter><PersonaStrategyPoolPanel management={env} /></MemoryRouter>);

    it("shows the momentum rule in plain language, symbols included, and links to the strategy page", () => {
      renderIt(envelope({ memberRules: [momentumRow, unknownRow] },
        { member_rules: { status: "ok", source: "registry_owner", reason: null } }));
      const text = screen.getByTestId("pool-member-rule-artifact-momentum").textContent ?? "";
      expect(text).toContain("2330.TWSE");
      expect(text).toContain("每根日K");
      expect(text).toContain("買進 1 股");
      expect(text).not.toContain("不送單回滾基準");
      expect(screen.getByTestId("pool-member-link-artifact-momentum").getAttribute("href"))
        .toBe("/management/strategies/strategy-persona-06d4775a9b6a8f63b311");
    });

    it("shows kind and every parameter for an unknown kind", () => {
      renderIt(envelope({ memberRules: [momentumRow, unknownRow] }));
      const text = screen.getByTestId("pool-member-rule-artifact-old").textContent ?? "";
      expect(text).toContain("stat_arb_pairs_zscore");
      expect(text).toContain("window");
      expect(text).toContain("30");
      expect(text).toContain("2317.TWSE");
    });

    it("shows 無法讀取 with the BFF reason for an unavailable row and for an absent row", () => {
      renderIt(envelope({ memberRules: [{ artifact_ref: "artifact-momentum", checksum: CS, status: "unavailable",
        reason: "registry_entry_checksum_mismatch" }] },
        { member_rules: { status: "ok", source: "registry_owner", reason: null } }));
      const bad = screen.getByTestId("pool-member-rule-unavailable-artifact-momentum");
      expect(bad.textContent).toContain("無法讀取");
      expect(bad.textContent).toContain("registry_entry_checksum_mismatch");
      expect(screen.getByTestId("pool-member-rule-unavailable-artifact-old").textContent).toContain("無法讀取");
      expect(screen.queryByTestId("pool-member-link-artifact-momentum")).toBeNull();
    });

    it("uses the member_rules surface reason when memberRules is null", () => {
      renderIt(envelope({ memberRules: null },
        { member_rules: { status: "unavailable", source: "registry_owner", reason: "registry_http_503" } }));
      expect(screen.getByTestId("pool-member-rule-unavailable-artifact-momentum").textContent).toContain("registry_http_503");
    });

    it("shows the observed pool version when it differs from the current version", () => {
      renderIt(envelope({}, {
        pool_health: { status: "ok", source: "persona_cycle_owner", observed_pool_version: 1 },
        member_virtual_books: { status: "ok", source: "persona_cycle_owner", observed_pool_version: 2 },
      }));
      expect(screen.getByTestId("observed-pool-version-pool_health").textContent).toContain("v1");
      expect(screen.queryByTestId("observed-pool-version-member_virtual_books")).toBeNull();
    });
  });

  it.each(["zh-TW", "en-US"])("shows a survivorship refusal without raw codes in %s", async (language) => {
    await i18n.changeLanguage(language);
    const { unmount } = render(<PersonaStrategyPoolPanel management={envelope({ openDemands: [{
      demand_id: "rd-796e24e24bf2055d3c42", persona_id: "persona-ee7112a829d38b9135ac",
      short_measure: "effective_bets", status: "open", tried_families: [],
      discovery: { template_search: { reason: "template_search_unavailable:survivorship_unattested:includes_delisted,includes_suspended" } },
    }] })} />);
    const t = i18n.getFixedT(language);
    const outcome = screen.getByTestId("pool-demand-outcome");
    expect(outcome).toHaveTextContent(t("research.demand.reasons.survivorship_unattested", {
      coverage: [t("research.demand.reasons.coverageDelisted"), t("research.demand.reasons.coverageSuspended")].join(t("research.demand.reasons.coverageJoin")),
    }));
    expect(outcome.textContent).not.toMatch(/template_search_unavailable|survivorship_unattested|includes_delisted|includes_suspended/);
    unmount();
    await i18n.changeLanguage("zh-TW");
  });

  it("shows what an open demand lacks, what was tried, expiry and the plain failed-search reason", () => {
    render(<PersonaStrategyPoolPanel management={envelope({ openDemands: [{
      demand_id: "rd-975bb89106f1c696a680", persona_id: "persona-ee7112a829d38b9135ac",
      mandate: "meeting_research_demand", short_measure: "effective_bets", tried_families: ["momentum"],
      created_at: "2026-11-25T05:00:00Z", expires_at: "2026-12-02T05:00:00Z", status: "open",
      discovery: { template_search: { reason: "template_search_unavailable:ValueError:mandate_universe_missing" }, last_run: { reason: "no_external_match" } },
    }] })} />);
    const row = screen.getByTestId("pool-demand-row");
    expect(row.textContent).toContain("缺少：足夠的獨立押注");
    expect(row.textContent).toContain("已嘗試：momentum");
    expect(row.textContent).toContain("到期");
    expect(screen.getByTestId("pool-demand-outcome").textContent).toContain("Persona 任務沒有可交易標的範圍");
    expect(row.textContent).not.toContain("ValueError");
  });
});
