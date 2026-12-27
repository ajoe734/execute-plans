import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import type { StrategyPaperResults } from "@/lib/bff-v1";
import { paper0050 } from "./__fixtures__/strategyPaperResults";
import { StrategyPerformanceTab } from "./StrategyPerformanceTab";

function mount(response: StrategyPaperResults) {
  return render(<StrategyPerformanceTab load={async () => response} />);
}

describe("daily account equity", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("zh-TW");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const width = this.classList.contains("recharts-responsive-container") ? 960 : 36;
      return {
        x: 0, y: 0, left: 0, top: 0, bottom: 256, right: width, width, height: 256, toJSON: () => ({}),
      };
    });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("plots the flat return, then only the last session per week and month including a single point", async () => {
    const { container } = mount(paper0050);
    expect(screen.getByRole("status")).toHaveTextContent("正在讀取");
    await screen.findByText("16.46%");
    expect(container).toHaveTextContent(/自 2026-12-03 起.*較早的權益無法比較/);
    expect(container).toHaveTextContent("報酬率持平");
    expect(container).toHaveTextContent("未設定比較基準");
    expect(container).not.toHaveTextContent("尚無資料");
    const dots = () => Array.from(container.querySelectorAll(".recharts-line-dot"));
    await waitFor(() => {
      expect(container.querySelectorAll(".recharts-line")).toHaveLength(1);
      expect(dots()).toHaveLength(9);
    });
    expect(new Set(dots().map(dot => dot.getAttribute("cy"))).size).toBe(1);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "週" }));
    expect(dots()).toHaveLength(3);
    for (const date of ["12-04", "12-11", "12-15"]) expect(screen.getByText(date)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "月" }));
    expect(dots()).toHaveLength(1);
    expect(screen.getByText("12-15")).toBeInTheDocument();
  });

  it("draws available equity even when the history read failed", async () => {
    const response: StrategyPaperResults = structuredClone(paper0050);
    Object.assign(response.data, { status: "partial", fills: null, costs: null, reason: "paper_account_history_unavailable" });
    mount(response);
    await screen.findByText("16.46%");
    expect(screen.getByRole("img")).toBeVisible();
  });

  it("keeps an unvalued final session as a gap instead of substituting an earlier row", async () => {
    const response: StrategyPaperResults = structuredClone(paper0050);
    const equity = response.data.equity;
    Object.assign(equity.series[equity.series.length - 1], { equity: null, pnl: null, return_on_initial_cash: null, null_reason: "no_known_owner_valuation" });
    equity.valued_row_count--;
    equity.unvalued_row_count++;
    const { container } = mount(response);
    await screen.findByText(/有 1 個交易日缺少報酬率/);
    await waitFor(() => {
      expect(container.querySelectorAll(".recharts-line-dot")).toHaveLength(8);
    });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "月" }));
    expect(container).toHaveTextContent("帳戶缺少可用的權益估值");
    expect(screen.queryByRole("img")).toBeNull();
    expect(container).not.toHaveTextContent("16.46%");
  });

  it("distinguishes empty, unavailable and no account", async () => {
    const response: StrategyPaperResults = structuredClone(paper0050);
    Object.assign(response.data.equity, { series: [], valued_row_count: 0 });
    mount(response);
    await screen.findByText("模擬帳戶還沒有每日權益紀錄。");
    cleanup();
    Object.assign(response.data, { status: "partial", equity: null });
    response.meta.surfaces.paper_equity_series = {
      status: "unavailable", source: "telemetry_runtime_summaries", reason: "pool_risk_snapshots_missing",
    };
    mount(response);
    await screen.findByText(/暫時無法顯示。帳戶摘要缺少每日權益紀錄/);
    cleanup();
    Object.assign(response.data, { status: "empty", reason: "no_admitted_binding" });
    mount(response);
    await screen.findByText("此策略沒有模擬交易帳戶。");
  });

  it("distinguishes an unvalued series from an empty account", async () => {
    const response: StrategyPaperResults = structuredClone(paper0050);
    const equity = response.data.equity;
    for (const row of equity.series) {
      Object.assign(row, { equity: null, pnl: null, return_on_initial_cash: null, null_reason: "no_known_owner_valuation" });
    }
    equity.valued_row_count = 0;
    equity.unvalued_row_count = equity.series.length;
    response.data.status = "partial";
    response.meta.surfaces.paper_equity_series = {
      status: "unavailable", source: "telemetry_runtime_summaries", reason: "no_known_owner_valuation",
    };
    mount(response);
    await screen.findByText(/暫時無法顯示。帳戶缺少可用的權益估值/);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("states a failed read in English without substituting a benchmark", async () => {
    await i18n.changeLanguage("en-US");
    render(<StrategyPerformanceTab load={async () => { throw new Error("503"); }} />);
    await screen.findByText(/Unavailable. Paper trading records could not be read/);
    expect(screen.getByText(/No benchmark configured/)).toBeVisible();
  });
});
