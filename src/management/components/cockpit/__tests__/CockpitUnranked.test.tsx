// FE-COCKPIT-UNRANKED-TRADERS-20261210 — the competition card lists unranked traders with the reason.
// Rows are the hosted shapes of 2026-12-09 19:23Z (two ranked rows, 衡岳 unranked with fill_count 8) plus retired probes.
import { cleanup, render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import i18n from "@/i18n";
import { adaptCockpitSnapshot } from "@/lib/bff-v1/management";
import { TradingCompetition } from "@/management/components/cockpit/TradingCompetition";

const ranked = [
  { persona_id: "persona-2448c7053e33ea48da47", persona_name: "青禾", rank: 1, ranking_eligible: true, return: 0.01905277, pnl: 1905.277125, fill_count: 8, currency: "TWD", as_of: "2026-12-07T23:35:59Z", last_fill_at: "2026-12-07T23:35:59Z", runtime_id: "rt-a", runtime_binding_id: "rb-a" },
  { persona_id: "persona-6507750312870d03a241", persona_name: "澄川", rank: 2, ranking_eligible: true, return: -0.00588755, pnl: -588.7546875, fill_count: 6, currency: "TWD", as_of: "2026-12-07T23:35:59Z", last_fill_at: "2026-12-03T23:36:20Z", runtime_id: "rt-b", runtime_binding_id: "rb-b" },
];
const hengyue = {
  persona_id: "persona-ee7112a829d38b9135ac", persona_name: "衡岳｜0050 台股 Paper 學習 R2", runtime_id: "rt-3b65a843",
  runtime_binding_id: "rb-2a0ee9b30df6470685761d85511e188f", status: "active", rank: null, ranking_eligible: false, return: null, pnl: null,
  fill_count: 8, cash: 116455.284196, currency: "TWD", as_of: null, last_fill_at: "2026-12-03T23:36:20Z",
  performance_context: { source_status: "available", valuation_status: "unavailable", valuation_failure_reason: null, metric_reasons: { pnl: "not_observed", pnl_comparison: "comparison_scope_unverified" } },
};
const probes = Array.from({ length: 169 }, (_, i) => ({ persona_id: `persona-probe-${i}`, persona_name: `release-probe-${i}`, rank: null, ranking_eligible: false }));

const snapshot = (rankings: unknown[]) => adaptCockpitSnapshot({
  data: { id: "management-cockpit", view: "overview", incomplete_sections: [], trading_pulse: { rankings } },
  meta: { view: "overview", surfaces: {} },
});
const rowsOf = (rankings: unknown[]) => snapshot(rankings)?.trading?.competition ?? undefined;

function show(rankings: unknown[], lang: string) {
  void i18n.changeLanguage(lang);
  return render(
    <I18nextProvider i18n={i18n}><MemoryRouter>
      <TradingCompetition rows={rowsOf(rankings)} loading={false} failed={false} />
    </MemoryRouter></I18nextProvider>,
  );
}

afterEach(cleanup);

describe("unranked traders on the competition card", () => {
  it("adapter: ranked first in backend order, unranked after; probes hidden; nothing computed", () => {
    const rows = rowsOf([...probes, hengyue, ...ranked])!;
    expect(rows.map((r) => [r.personaName, r.rank])).toEqual([["青禾", 1], ["澄川", 2], ["衡岳｜0050 台股 Paper 學習 R2", null]]);
    const u = rows[2];
    expect([u.returnFraction, u.pnl, u.fillCount, u.asOf, u.lastFillAt]).toEqual([null, null, 8, null, "2026-12-03T23:36:20Z"]);
    expect(u.unrankedReason).toBe("valuation_unavailable");
  });

  it("zh-TW: 未排名 with the plain reason and the backend fill count", () => {
    show([...probes, hengyue, ...ranked], "zh-TW");
    const list = screen.getAllByTestId("cockpit-competition-row");
    expect(list).toHaveLength(3);
    expect(within(list[2]).getByText("未排名")).toBeInTheDocument();
    expect(within(list[2]).getByTestId("cockpit-competition-unranked-reason")).toHaveTextContent("尚無估值");
    expect(within(list[2]).getByText("8")).toBeInTheDocument();
    expect(within(list[2]).getAllByText("暫無數據")).toHaveLength(2);
    expect(screen.queryByText(/release-probe/)).not.toBeInTheDocument();
    expect(screen.queryByText(/valuation_unavailable|comparison_scope_unverified/)).not.toBeInTheDocument();
    expect(screen.getByTestId("competition-last-fill")).toHaveTextContent("2026-12-08 07:35");
  });

  it("en-US: Unranked with the reason", () => {
    show([hengyue, ...ranked], "en-US");
    const list = screen.getAllByTestId("cockpit-competition-row");
    expect(within(list[2]).getByText("Unranked")).toBeInTheDocument();
    expect(within(list[2]).getByTestId("cockpit-competition-unranked-reason")).toHaveTextContent("No valuation yet");
  });

  it("reason order: failure reason, source, valuation, pnl_comparison, then no reason", () => {
    const ctx = (c: Record<string, unknown>) => rowsOf([{ ...hengyue, performance_context: c }])![0].unrankedReason;
    expect(ctx({ valuation_status: "unavailable", valuation_failure_reason: "marks_unavailable", source_status: "stale" })).toBe("marks_unavailable");
    expect(ctx({ valuation_status: "last_valued_sample", valuation_failure_reason: "marks_unavailable", source_status: "stale" })).toBe("source_stale");
    expect(ctx({ source_status: "available", valuation_status: "binding_mismatch" })).toBe("valuation_binding_mismatch");
    expect(ctx({ source_status: "available", valuation_status: "last_valued_sample", metric_reasons: { pnl_comparison: "comparison_scope_unverified" } })).toBe("comparison_scope_unverified");
    expect(ctx({ source_status: "available", valuation_status: "last_valued_sample" })).toBe("no_reason_given");
  });

  it("every trader unranked: they are listed, not the no-ranking text", () => {
    show([hengyue], "zh-TW");
    expect(screen.getAllByTestId("cockpit-competition-row")).toHaveLength(1);
    expect(screen.queryByTestId("cockpit-competition-empty")).not.toBeInTheDocument();
  });

  it("only retired probes: the no-ranking text stays", () => {
    show(probes, "zh-TW");
    expect(screen.getByTestId("cockpit-competition-empty")).toBeInTheDocument();
  });

  it("an unrecognised backend reason is not shown raw", () => {
    show([{ ...hengyue, performance_context: { valuation_failure_reason: "weird_new_code_x" } }], "en-US");
    expect(screen.getByTestId("cockpit-competition-unranked-reason")).toHaveTextContent("a reason this page cannot name");
    expect(screen.queryByText(/weird_new_code_x/)).not.toBeInTheDocument();
  });
});
