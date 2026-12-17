import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import type { StrategyPaperResults } from "@/lib/bff-v1";
import { paper0050, paper2317, paper2330 } from "./__fixtures__/strategyPaperResults";
import { StrategyCostsTab } from "./StrategyCostsTab";

function mount(response: StrategyPaperResults) {
  return render(<MemoryRouter><StrategyCostsTab load={async () => response} /></MemoryRouter>);
}

describe("recorded paper costs", () => {
  beforeEach(async () => { await i18n.changeLanguage("zh-TW"); });
  afterEach(cleanup);

  it("uses full-precision route totals, Taipei bookings, contract months and exact journey links", async () => {
    const { container } = mount(paper0050);
    expect(screen.getByRole("status")).toHaveTextContent("正在讀取");
    const table = await screen.findByRole("table");
    expect(screen.getByText("成交明細 · 8 筆")).toBeVisible();
    for (const value of ["122.43", "37.13", "159.57", "20.96", "16.17", "1.44"]) {
      expect(screen.getByText(value, { selector: "dd" })).toBeVisible();
    }
    expect(container).toHaveTextContent("paper 未模擬滑價，以參考價成交");
    expect(container).not.toHaveTextContent(/Funding|Borrow|0 bps|尚無資料|—|cash_share|ssf:|stock_future/);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(8);
    paper0050.data.fills.forEach((fill, i) => {
      const cells = within(rows[i]).getAllByRole("cell").map(cell => cell.textContent);
      expect(cells[0]).toBe(fill.trade_session);
      expect(cells.slice(2, 8)).toEqual([
        fill.contract_month ? "0050 股票期貨 2026-11" : "0050 股票", fill.side === "BUY" ? "買進" : "賣出",
        String(fill.quantity), String(fill.price), fill.fee.toFixed(2), fill.tax.toFixed(2),
      ]);
      expect(within(rows[i]).getByRole("link").getAttribute("href")).toContain(`/trade-journeys/${fill.journey_id}?`);
    });
    expect(rows[0]).toHaveTextContent("2026-12-04 07:36:20");
  });

  it.each([[paper2330, "89.72"], [paper2317, "57.75"]] as const)("preserves four missing costs for $data.strategy_id", async (response, total) => {
    mount(response);
    await screen.findByText(total);
    expect(screen.getByText(/有 4 筆成交未記錄成本/)).toBeVisible();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(response.data.fills_total);
    expect(screen.getAllByText("未記錄")).toHaveLength(8);
    for (const row of rows.slice(-4)) {
      expect(within(row).getAllByRole("cell").slice(6, 8).map(cell => cell.textContent)).toEqual(["未記錄", "未記錄"]);
    }
  });

  it("names both ledger totals and counts in English", async () => {
    await i18n.changeLanguage("en-US");
    const response: StrategyPaperResults = structuredClone(paper0050);
    Object.assign(response.data.costs, { matches_ledger: false, ledger_total_costs: 200, ledger_fill_count: 9 });
    mount(response);
    expect(await screen.findByRole("alert")).toHaveTextContent("Costs do not match the ledger. Fill history 159.57 (8 fills), ledger 200.00 (9 fills)");
    expect(screen.getAllByText(/Stock future/)).toHaveLength(4);
    expect(screen.getByText(/Fills execute at the reference price/)).toBeVisible();
  });

  it("distinguishes empty history, no account and refused history", async () => {
    const response: StrategyPaperResults = structuredClone(paper0050);
    Object.assign(response.data, { fills: [], fills_total: 0 });
    mount(response);
    await screen.findByText("模擬帳戶還沒有成交紀錄。");
    cleanup();
    Object.assign(response.data, { status: "empty", costs: null, equity: null, reason: "not_paper_binding" });
    mount(response);
    await screen.findByText("此策略沒有模擬交易帳戶。");
    cleanup();
    Object.assign(response.data, { status: "partial", fills: null, reason: "paper_account_history_unavailable" });
    response.meta.surfaces.paper_account_history = {
      status: "unavailable", source: "telemetry_paper_account_history", reason: "paper_account_history_page_limit",
    };
    mount(response);
    await screen.findByText(/暫時無法顯示。成交紀錄超過可讀取的頁數/);
  });

  it("still shows costs without a runtime summary", async () => {
    const response: StrategyPaperResults = structuredClone(paper0050);
    Object.assign(response.data, { status: "partial", account: null, equity: null });
    response.data.costs.matches_ledger = null;
    response.meta.surfaces.paper_runtime_summary = {
      status: "unavailable", source: "telemetry_runtime_summaries", reason: "runtime_summary_not_current",
    };
    mount(response);
    await screen.findByText(/無法核對帳本。帳戶摘要尚未更新/);
    expect(screen.getAllByRole("link")).toHaveLength(8);
  });
});
