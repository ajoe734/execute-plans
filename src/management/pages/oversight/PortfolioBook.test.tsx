import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { adaptPortfolioHoldingsMonitor } from "@/lib/bff-v1/management";
import { PortfolioBookPage } from "./PortfolioBook";
import type { PortfolioHoldingMonitorRow, PortfolioIncident } from "@/lib/v5/management/portfolio";

const mocks = vi.hoisted(() => ({
  useV5Live: vi.fn(),
}));

vi.mock("@/management/pages/v5/useV5Live", () => ({
  useV5Live: mocks.useV5Live,
}));

void i18n.changeLanguage("en-US");

function renderPage(initialEntry = "/management/portfolio-book") {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/management/portfolio-book" element={<PortfolioBookPage />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

const scopeKinds = ["paper_ledger", "canary_sleeve", "live_capital_pool", "unclassified"] as const;

const items: PortfolioHoldingMonitorRow[] = Array.from({ length: 14 }, (_, index) => ({
  holdingId: `holding-${index}`,
  runtimeId: `runtime-${index}`,
  symbol: `SYM${index}`,
  deploymentStage: ["paper", "canary", "live", "unknown"][index % 4],
  sourceStatus: "degraded",
  telemetryStale: false,
  riskState: index < 10 ? "missing_binding" : "degraded_source",
  sourceIssues: [{ code: index < 10 ? "MISSING_PERSONA_BINDING" : "MISSING_TELEMETRY", message: "Authoritative source is missing" }],
  capitalScope: {
    stage: "unknown",
    scopeKind: scopeKinds[index % 4],
    scopeId: index % 4 === 3 ? undefined : `scope-${index}`,
  },
  links: {},
}));

const incidents: PortfolioIncident[] = items.map((row) => ({
  id: `incident-${row.holdingId}`,
  holdingId: row.holdingId,
  severity: "high",
  message: "Authoritative source is missing",
  riskState: row.riskState,
  sourceStatus: row.sourceStatus,
  sourceIssues: row.sourceIssues,
  links: { human_review: `/management/human-inbox?target_id=${row.holdingId}` },
}));

const coverage = {
  holdingCount: 14, sourceRowCount: 4, runtimeCount: 14, telemetryRuntimeCount: 4,
  staleRowCount: 0, missingBindingCount: 10, degradedSourceCount: 14, incidentCount: 14,
};

describe("PortfolioBookPage monitor", () => {
  beforeEach(() => {
    mocks.useV5Live.mockReset();
  });

  it("renders all incidents and distinct capital scope labels without an optimistic confidence claim", () => {
    mocks.useV5Live.mockReturnValue({
      loading: false,
      refresh: vi.fn(),
      data: { items, incidents, surfaceStatus: "degraded", coverage },
    });
    renderPage("/management/portfolio-book?deployment_stage=paper");

    expect(screen.getAllByTestId("portfolio-incident")).toHaveLength(14);
    expect(screen.getAllByTestId("portfolio-holding")).toHaveLength(14);
    expect(screen.getAllByText(/Paper ledger/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Canary sleeve/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Live capital pool/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Unknown capital scope").length).toBeGreaterThan(0);
    expect(screen.queryByText(/formal attribution|covered/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Stage")).toHaveValue("paper");
  });

  it.each([
    ["empty", "ok", "No holdings match the current filters."],
    ["partial", "partial", "No holdings match the current filters."],
    ["stale", "stale", "No holdings match the current filters."],
    ["unavailable", "unavailable", "Portfolio holdings source is unavailable."],
  ])("renders the %s monitor state independently", (_name, surfaceStatus, emptyMessage) => {
    mocks.useV5Live.mockReturnValue({
      loading: false,
      refresh: vi.fn(),
      data: {
        items: [], incidents: [], surfaceStatus,
        surfaceMessage: `${surfaceStatus} source`,
        coverage: { ...coverage, holdingCount: 0, incidentCount: 0, degradedSourceCount: 0, missingBindingCount: 0 },
      },
    });
    renderPage();

    const words = surfaceStatus === "ok" ? "OK" : surfaceStatus[0].toUpperCase() + surfaceStatus.slice(1);
    expect(screen.getByText(`Source: ${words}`)).toBeInTheDocument();
    expect(screen.getByText(`${surfaceStatus} source`)).toBeInTheDocument();
    expect(screen.getByText(emptyMessage)).toBeInTheDocument();
    expect(screen.queryByTestId("portfolio-holding")).not.toBeInTheDocument();
  });

  it("formats explicit holding currencies in their native unit, labels null currency as 幣別未提供 without claiming USD, and keeps unavailable money as —", () => {
    const monitor = adaptPortfolioHoldingsMonitor({
      data: {
        summary: {
          holding_count: 3,
          incident_count: 0,
          source_coverage: {
            source_row_count: 3,
            runtime_count: 3,
            telemetry_runtime_count: 3,
            stale_row_count: 0,
            missing_binding_count: 0,
            degraded_source_count: 0,
          },
        },
        items: [
          {
            id: "rt-eb295fe2:2330.TW",
            holding_id: "rt-eb295fe2:2330.TW",
            capital_pool_id: "hosted-all12-h12-01a11-20261023-9aeb-pool",
            broker_id: "",
            runtime_id: "rt-eb295fe2",
            persona_id: "persona-strat-hosted-all12-h12-01a11-20261023-9aeb-src-e018ff6d0eb8",
            symbol: "2330.TW",
            side: "short",
            quantity: -2.0,
            mark_price: 2385.0,
            market_value: -4770.0,
            unrealized_pnl: null,
            currency: null,
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: { stage: "paper", scope_kind: "paper_ledger", scope_id: null },
            links: {},
          },
          {
            id: "rt-twd:2330.TW",
            holding_id: "rt-twd:2330.TW",
            runtime_id: "rt-twd",
            symbol: "2330.TW",
            quantity: -2.0,
            market_value: -4770.0,
            unrealized_pnl: -120.0,
            currency: "TWD",
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: { stage: "paper", scope_kind: "paper_ledger", scope_id: null },
            links: {},
          },
          {
            id: "rt-usd:AAPL",
            holding_id: "rt-usd:AAPL",
            runtime_id: "rt-usd",
            symbol: "AAPL",
            quantity: 10.0,
            market_value: 1926.0,
            unrealized_pnl: null,
            currency: "USD",
            deployment_stage: "live",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "live_exposure",
            source_issues: [],
            capital_scope: { stage: "live", scope_kind: "live_capital_pool", scope_id: "pool-us" },
            links: {},
          },
        ],
      },
      meta: {
        incidents: [],
        surfaces: { portfolio_book_holdings: { status: "ok" } },
      },
    });

    mocks.useV5Live.mockReturnValue({
      loading: false,
      refresh: vi.fn(),
      data: monitor,
    });
    renderPage();

    const rows = screen.getAllByTestId("portfolio-holding");
    expect(rows).toHaveLength(3);

    const nullCurrencyCells = within(rows[0]).getAllByRole("cell");
    expect(nullCurrencyCells[1]).toHaveTextContent("-2");
    expect(nullCurrencyCells[1]).toHaveTextContent("Short position");
    expect(nullCurrencyCells[2]).toHaveTextContent("—");
    expect(nullCurrencyCells[3]).toHaveTextContent("2,385");
    expect(nullCurrencyCells[3].textContent).not.toMatch(/\$|USD|TWD|NT\$|幣別未提供/);
    expect(nullCurrencyCells[4]).toHaveTextContent("-4,770 (幣別未提供)");
    expect(nullCurrencyCells[4].textContent).not.toMatch(/\$|USD|TWD|NT\$/);
    expect(nullCurrencyCells[5]).toHaveTextContent("—");

    const twdCells = within(rows[1]).getAllByRole("cell");
    expect(twdCells[1]).toHaveTextContent("-2");
    expect(twdCells[1]).toHaveTextContent("Short position");
    expect(twdCells[4]).toHaveTextContent("-NT$4,770");
    expect(twdCells[5]).toHaveTextContent("-NT$120");

    const usdCells = within(rows[2]).getAllByRole("cell");
    expect(usdCells[1]).toHaveTextContent("10");
    expect(usdCells[4]).toHaveTextContent("$1,926");
    expect(usdCells[5]).toHaveTextContent("—");
  });

  it("renders signed quantity, stale/unavailable market value reasons, consistent source confidence, and accessible null unrealized_pnl text in en-US and zh-TW for the real 2026-11-05 BFF rows", async () => {
    const monitor = adaptPortfolioHoldingsMonitor({
      data: {
        summary: {
          holding_count: 4,
          incident_count: 0,
          source_coverage: {
            source_row_count: 4,
            runtime_count: 4,
            telemetry_runtime_count: 4,
            stale_row_count: 1,
            missing_binding_count: 0,
            degraded_source_count: 0,
          },
        },
        items: [
          {
            id: "rt-482f3e28:2317.TWSE",
            symbol: "2317.TWSE",
            side: "short",
            quantity: -1,
            average_price: null,
            mark_price: null,
            market_value: null,
            notional: null,
            unrealized_pnl: null,
            realized_pnl: null,
            total_pnl: 0,
            currency: null,
            source_status: "ok",
            source_issues: [],
            telemetry_available: true,
            telemetry_stale: true,
            mark_status: "stale",
            last_mark_at: "2026-10-29T00:00:00Z",
          },
          {
            id: "rt-c98e4223:2317.TWSE",
            symbol: "2317.TWSE",
            side: "short",
            quantity: -2,
            average_price: null,
            mark_price: 240,
            market_value: -480,
            notional: 480,
            unrealized_pnl: null,
            total_pnl: 0,
            currency: null,
            source_status: "ok",
            source_issues: [],
            telemetry_stale: false,
            mark_status: "available",
            last_mark_at: "2026-11-04T00:00:00Z",
          },
          {
            id: "rt-unavail:2330.TWSE",
            symbol: "2330.TWSE",
            side: "long",
            quantity: null,
            average_price: 900,
            mark_price: null,
            market_value: null,
            notional: null,
            unrealized_pnl: 350,
            currency: "TWD",
            source_status: "unavailable",
            source_issues: [{ code: "MISSING_MARK", message: "Mark unavailable" }],
            telemetry_stale: false,
            mark_status: "unavailable",
            last_mark_at: null,
          },
          {
            id: "rt-telstale:0050.TWSE",
            symbol: "0050.TWSE",
            side: "long",
            quantity: 1,
            average_price: null,
            mark_price: 190,
            market_value: 190,
            notional: 190,
            unrealized_pnl: null,
            currency: "TWD",
            source_status: "ok",
            source_issues: [],
            telemetry_stale: true,
            mark_status: "available",
            last_mark_at: "2026-11-04T00:00:00Z",
          },
        ],
      },
      meta: {
        incidents: [],
        surfaces: { portfolio_book_holdings: { status: "partial" } },
      },
    });

    mocks.useV5Live.mockReturnValue({
      loading: false,
      refresh: vi.fn(),
      data: monitor,
    });

    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
    const view = renderPage();

    expect(screen.getByRole("columnheader", { name: "Quantity" })).toBeInTheDocument();
    const scroller = view.container.querySelector('[data-management-table-scrollbar="native"]');
    expect(scroller).toBeInTheDocument();
    const table = scroller?.querySelector("table");
    expect(table).toHaveClass("min-w-[1520px]");
    const headerCells = within(table as HTMLElement).getAllByRole("columnheader");
    expect(headerCells).toHaveLength(16);
    expect(headerCells.map((th) => th.textContent)).toEqual([
      "Holding",
      "Quantity",
      "Avg entry",
      "Last close",
      "Market value",
      "Unrealized PnL",
      "Instrument kind",
      "Contract month",
      "Multiplier",
      "Margin reserved",
      "Order expression",
      "Stage / capital scope",
      "Runtime / broker",
      "Source confidence",
      "Risk",
      "Actions",
    ]);
    for (const th of headerCells) {
      expect(th).toHaveClass("whitespace-nowrap");
    }
    const rows = screen.getAllByTestId("portfolio-holding");
    expect(rows).toHaveLength(4);

    // Row 0: real stale row rt-482f3e28:2317.TWSE
    const staleCells = within(rows[0]).getAllByRole("cell");
    expect(staleCells[1]).toHaveTextContent("-1");
    expect(staleCells[1]).toHaveTextContent("Short position");
    expect(staleCells[2]).toHaveTextContent("—");
    expect(within(staleCells[2]).getByLabelText("Source reports no average cost")).toBeInTheDocument();
    // FE-PORTFOLIO-MARK-STATE-LABEL-20261201: the dated out-of-date wording
    // moved into the mark price cell; market value keeps a non-numeric reason.
    expect(staleCells[3]).toHaveTextContent("Price stale (last mark 2026-10-29)");
    expect(staleCells[4]).toHaveTextContent("Price stale");
    expect(staleCells[4]).not.toHaveTextContent("last mark");
    expect(staleCells[4]).not.toHaveTextContent("—");
    expect(staleCells[5]).toHaveTextContent("—");
    expect(within(staleCells[5]).getByLabelText("Source reports no average cost")).toBeInTheDocument();
    expect(staleCells[6]).toHaveTextContent("—");
    expect(staleCells[7]).toHaveTextContent("—");
    expect(staleCells[8]).toHaveTextContent("—");
    expect(staleCells[9]).toHaveTextContent("—");
    expect(staleCells[10]).toHaveTextContent("—");
    // FE-PORTFOLIO-MARK-STATE-LABEL-20261201: the badge shows the BFF
    // source_status as sent (ok); the stale quote no longer rewrites it to
    // "stale". telemetry_stale is true here, so the telemetry line stays.
    expect(within(staleCells[13]).getByText("OK")).toHaveClass("text-status-success");
    expect(staleCells[13]).toHaveTextContent("Stale telemetry");
    expect(staleCells[13]).not.toHaveTextContent("No reported source issue");

    // Row 1: real healthy row rt-c98e4223:2317.TWSE
    const healthyCells = within(rows[1]).getAllByRole("cell");
    expect(healthyCells[1]).toHaveTextContent("-2");
    expect(healthyCells[1]).toHaveTextContent("Short position");
    expect(healthyCells[2]).toHaveTextContent("—");
    expect(within(healthyCells[2]).getByLabelText("Source reports no average cost")).toBeInTheDocument();
    expect(healthyCells[3]).toHaveTextContent("240");
    expect(healthyCells[3]).toHaveTextContent("As of 2026-11-04");
    expect(healthyCells[4]).toHaveTextContent("-480 (幣別未提供)");
    expect(healthyCells[5]).toHaveTextContent("—");
    expect(within(healthyCells[5]).getByLabelText("Source reports no average cost")).toBeInTheDocument();
    expect(healthyCells[6]).toHaveTextContent("—");
    expect(healthyCells[7]).toHaveTextContent("—");
    expect(healthyCells[8]).toHaveTextContent("—");
    expect(healthyCells[9]).toHaveTextContent("—");
    expect(healthyCells[10]).toHaveTextContent("—");
    expect(within(healthyCells[13]).getByText("OK")).toHaveClass("text-status-success");
    expect(healthyCells[13]).toHaveTextContent("No reported source issue");

    // Row 2: unavailable mark and missing quantity
    const unavailCells = within(rows[2]).getAllByRole("cell");
    expect(unavailCells[1]).toHaveTextContent("—");
    expect(unavailCells[1]).not.toHaveTextContent("0");
    expect(unavailCells[2]).toHaveTextContent("NT$900");
    expect(unavailCells[3]).toHaveTextContent("—");
    expect(unavailCells[4]).toHaveTextContent("No price available");
    expect(unavailCells[4]).not.toHaveTextContent("—");
    expect(unavailCells[5]).toHaveTextContent("NT$350");

    // Row 3: telemetry_stale true with mark_status available
    const telStaleCells = within(rows[3]).getAllByRole("cell");
    expect(telStaleCells[1]).toHaveTextContent("1");
    expect(telStaleCells[3]).toHaveTextContent("NT$190");
    expect(telStaleCells[3]).toHaveTextContent("As of 2026-11-04");
    expect(telStaleCells[4]).toHaveTextContent("NT$190");
    // FE-PORTFOLIO-MARK-STATE-LABEL-20261201: badge keeps BFF source_status ok;
    // telemetry_stale true still prints the Stale telemetry line.
    expect(within(telStaleCells[13]).getByText("OK")).toHaveClass("text-status-success");
    expect(telStaleCells[13]).toHaveTextContent("Stale telemetry");
    expect(telStaleCells[13]).not.toHaveTextContent("No reported source issue");

    // Verify zh-TW localization of all new user-visible text
    await act(async () => {
      await i18n.changeLanguage("zh-TW");
    });
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/portfolio-book"]}>
          <Routes>
            <Route path="/management/portfolio-book" element={<PortfolioBookPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(screen.getByRole("columnheader", { name: "數量" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "進場均價" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "最新收盤價" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "商品種類" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "契約月" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "乘數" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "保留保證金" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "下單方式" })).toBeInTheDocument();
    const zhRows = screen.getAllByTestId("portfolio-holding");
    const zhStaleCells = within(zhRows[0]).getAllByRole("cell");
    expect(zhStaleCells[1]).toHaveTextContent("-1");
    expect(zhStaleCells[1]).toHaveTextContent("空頭部位");
    expect(within(zhStaleCells[2]).getByLabelText("來源未提供平均成本")).toBeInTheDocument();
    expect(zhStaleCells[3]).toHaveTextContent("報價過期（最後報價 2026-10-29）");
    expect(zhStaleCells[4]).toHaveTextContent("報價過期");
    expect(zhStaleCells[4]).not.toHaveTextContent("最後報價");
    expect(within(zhStaleCells[5]).getByLabelText("來源未提供平均成本")).toBeInTheDocument();
    expect(zhStaleCells[6]).toHaveTextContent("—");
    expect(zhStaleCells[7]).toHaveTextContent("—");
    expect(zhStaleCells[8]).toHaveTextContent("—");
    expect(zhStaleCells[9]).toHaveTextContent("—");
    expect(zhStaleCells[10]).toHaveTextContent("—");
    expect(zhStaleCells[13]).toHaveTextContent("Telemetry 過期");
    expect(zhStaleCells[13]).not.toHaveTextContent("無回報來源問題");

    const zhHealthyCells = within(zhRows[1]).getAllByRole("cell");
    expect(zhHealthyCells[3]).toHaveTextContent("240");
    expect(zhHealthyCells[3]).toHaveTextContent("截至 2026-11-04");
    expect(zhHealthyCells[13]).toHaveTextContent("無回報來源問題");

    const zhUnavailCells = within(zhRows[2]).getAllByRole("cell");
    expect(zhUnavailCells[4]).toHaveTextContent("無可用報價");

    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
  });

  it("renders both 2026-11-06 BFF holding shapes with 2-decimal fractional prices/money, cost-based PnL %, non-zero realized PnL line, and plain-number null-currency prices in en-US and zh-TW", async () => {
    const preTelemetryItems = [
      {
        id: "rt-535a82a3:2330.TWSE",
        holding_id: "rt-535a82a3:2330.TWSE",
        runtime_id: "rt-535a82a3",
        broker_id: "",
        symbol: "2330.TWSE",
        side: "short",
        quantity: -5,
        average_price: null,
        mark_price: 2240,
        market_value: -11200,
        unrealized_pnl: null,
        realized_pnl: null,
        currency: null,
        mark_status: "available",
        last_mark_at: "2026-11-05T00:00:00Z",
        deployment_stage: "paper",
        source_status: "ok",
        telemetry_stale: false,
        risk_state: "paper_exposure",
        source_issues: [],
        capital_scope: { stage: "paper", scope_kind: "paper_ledger", scope_id: null },
        links: {},
      },
      {
        id: "rt-8b0d8649:0050.TWSE",
        holding_id: "rt-8b0d8649:0050.TWSE",
        runtime_id: "rt-8b0d8649",
        broker_id: "",
        symbol: "0050.TWSE",
        side: "short",
        quantity: -5,
        average_price: null,
        mark_price: 97.15,
        market_value: -485.75,
        unrealized_pnl: null,
        realized_pnl: null,
        currency: null,
        mark_status: "available",
        last_mark_at: "2026-11-05T00:00:00Z",
        deployment_stage: "paper",
        source_status: "ok",
        telemetry_stale: false,
        risk_state: "paper_exposure",
        source_issues: [],
        capital_scope: { stage: "paper", scope_kind: "paper_ledger", scope_id: null },
        links: {},
      },
      {
        id: "rt-c98e4223:2317.TWSE",
        holding_id: "rt-c98e4223:2317.TWSE",
        runtime_id: "rt-c98e4223",
        broker_id: "",
        symbol: "2317.TWSE",
        side: "short",
        quantity: -3,
        average_price: null,
        mark_price: 235,
        market_value: -705,
        unrealized_pnl: null,
        realized_pnl: null,
        currency: null,
        mark_status: "available",
        last_mark_at: "2026-11-05T00:00:00Z",
        deployment_stage: "paper",
        source_status: "ok",
        telemetry_stale: false,
        risk_state: "paper_exposure",
        source_issues: [],
        capital_scope: { stage: "paper", scope_kind: "paper_ledger", scope_id: null },
        links: {},
      },
      {
        id: "rt-342d76ff:2330.TW",
        holding_id: "rt-342d76ff:2330.TW",
        runtime_id: "rt-342d76ff",
        broker_id: "",
        symbol: "2330.TW",
        side: "short",
        quantity: -1,
        average_price: null,
        mark_price: 2240,
        market_value: -2240,
        unrealized_pnl: null,
        realized_pnl: null,
        currency: null,
        mark_status: "available",
        last_mark_at: "2026-11-05T00:00:00Z",
        deployment_stage: "paper",
        source_status: "ok",
        telemetry_stale: false,
        risk_state: "paper_exposure",
        source_issues: [],
        capital_scope: { stage: "paper", scope_kind: "paper_ledger", scope_id: null },
        links: {},
      },
    ];

    const preMonitor = adaptPortfolioHoldingsMonitor({
      data: {
        summary: { holding_count: 4, incident_count: 0, source_coverage: {} },
        items: preTelemetryItems,
      },
      meta: { incidents: [], surfaces: { portfolio_book_holdings: { status: "ok" } } },
    });

    mocks.useV5Live.mockReturnValue({
      loading: false,
      refresh: vi.fn(),
      data: preMonitor,
    });

    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
    const view = renderPage();

    const preRows = screen.getAllByTestId("portfolio-holding");
    expect(preRows).toHaveLength(4);

    // Shape 1 (null currency, null average_price/unrealized_pnl/realized_pnl):
    // prices render as plain numbers, market value keeps (幣別未提供) and fractional cents (.75)
    const pre0 = within(preRows[0]).getAllByRole("cell");
    expect(pre0[1]).toHaveTextContent("-5");
    expect(pre0[1]).toHaveTextContent("Short position");
    expect(within(pre0[2]).getByLabelText("Source reports no average cost")).toBeInTheDocument();
    expect(pre0[3]).toHaveTextContent("2,240");
    expect(pre0[3]).toHaveTextContent("As of 2026-11-05");
    expect(pre0[3].textContent).not.toMatch(/\$|USD|TWD|NT\$|幣別未提供/);
    expect(pre0[4]).toHaveTextContent("-11,200 (幣別未提供)");
    expect(within(pre0[5]).getByLabelText("Source reports no average cost")).toBeInTheDocument();

    const pre1 = within(preRows[1]).getAllByRole("cell");
    expect(pre1[1]).toHaveTextContent("-5");
    expect(pre1[3]).toHaveTextContent("97.15");
    expect(pre1[3]).toHaveTextContent("As of 2026-11-05");
    expect(pre1[3].textContent).not.toMatch(/\$|USD|TWD|NT\$|幣別未提供/);
    expect(pre1[4]).toHaveTextContent("-485.75 (幣別未提供)");
    expect(pre1[5]).toHaveTextContent("—");

    const pre2 = within(preRows[2]).getAllByRole("cell");
    expect(pre2[1]).toHaveTextContent("-3");
    expect(pre2[3]).toHaveTextContent("235");
    expect(pre2[3]).toHaveTextContent("As of 2026-11-05");
    expect(pre2[4]).toHaveTextContent("-705 (幣別未提供)");

    const pre3 = within(preRows[3]).getAllByRole("cell");
    expect(pre3[1]).toHaveTextContent("-1");
    expect(pre3[3]).toHaveTextContent("2,240");
    expect(pre3[3]).toHaveTextContent("As of 2026-11-05");
    expect(pre3[4]).toHaveTextContent("-2,240 (幣別未提供)");

    // Shape 2 (after TELEMETRY-POSITION-COST-CURRENCY-20261106)
    const postTelemetryItems = [
      {
        ...preTelemetryItems[0],
        currency: "TWD",
        broker_id: "shioaji_paper",
        average_price: 2299,
        unrealized_pnl: 295,
        realized_pnl: 0,
        pnl_pct: 99.99, // ignored; cost-based percent is computed from unrealized_pnl / (|qty| * average_price)
      },
      {
        ...preTelemetryItems[1],
        currency: "TWD",
        broker_id: "shioaji_paper",
        average_price: 101.33,
        unrealized_pnl: 20.9,
        realized_pnl: 0,
      },
      {
        ...preTelemetryItems[2],
        currency: "TWD",
        broker_id: "shioaji_paper",
        average_price: 240.166667,
        unrealized_pnl: 15.5,
        realized_pnl: -5.5,
      },
      {
        ...preTelemetryItems[3],
        currency: "TWD",
        broker_id: "shioaji_paper",
        average_price: 2240,
        unrealized_pnl: 0,
        realized_pnl: 0,
      },
    ];

    const postMonitor = adaptPortfolioHoldingsMonitor({
      data: {
        summary: { holding_count: 4, incident_count: 0, source_coverage: {} },
        items: postTelemetryItems,
      },
      meta: { incidents: [], surfaces: { portfolio_book_holdings: { status: "ok" } } },
    });

    mocks.useV5Live.mockReturnValue({
      loading: false,
      refresh: vi.fn(),
      data: postMonitor,
    });
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/portfolio-book"]}>
          <Routes>
            <Route path="/management/portfolio-book" element={<PortfolioBookPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    const postRows = screen.getAllByTestId("portfolio-holding");
    expect(postRows).toHaveLength(4);

    // 2330.TWSE: avg 2299 -> NT$2,299; mark 2240 -> NT$2,240; mv -NT$11,200; uPnL 295 -> NT$295 (+2.57%); realized 0 hidden
    const post0 = within(postRows[0]).getAllByRole("cell");
    expect(post0[2]).toHaveTextContent("NT$2,299");
    expect(post0[3]).toHaveTextContent("NT$2,240");
    expect(post0[3]).toHaveTextContent("As of 2026-11-05");
    expect(post0[4]).toHaveTextContent("-NT$11,200");
    expect(post0[5]).toHaveTextContent("NT$295 (+2.57%)");
    expect(post0[5]).not.toHaveTextContent("99.99%");
    expect(post0[5]).not.toHaveTextContent("Realized");
    expect(post0[6]).toHaveTextContent("—");
    expect(post0[7]).toHaveTextContent("—");
    expect(post0[8]).toHaveTextContent("—");
    expect(post0[9]).toHaveTextContent("—");
    expect(post0[10]).toHaveTextContent("—");
    expect(post0[12]).toHaveTextContent("shioaji_paper");

    // 0050.TWSE: avg 101.33 -> NT$101.33; mark 97.15 -> NT$97.15; mv -NT$485.75; uPnL 20.9 -> NT$20.90 (+4.13%)
    const post1 = within(postRows[1]).getAllByRole("cell");
    expect(post1[2]).toHaveTextContent("NT$101.33");
    expect(post1[3]).toHaveTextContent("NT$97.15");
    expect(post1[4]).toHaveTextContent("-NT$485.75");
    expect(post1[5]).toHaveTextContent("NT$20.90 (+4.13%)");
    expect(post1[5]).not.toHaveTextContent("Realized");

    // 2317.TWSE: avg 240.166667 -> NT$240.17; mark 235 -> NT$235; mv -NT$705; uPnL 15.5 -> NT$15.50 (+2.15%); realized -5.5 -> Realized -NT$5.50
    const post2 = within(postRows[2]).getAllByRole("cell");
    expect(post2[2]).toHaveTextContent("NT$240.17");
    expect(post2[3]).toHaveTextContent("NT$235");
    expect(post2[4]).toHaveTextContent("-NT$705");
    expect(post2[5]).toHaveTextContent("NT$15.50 (+2.15%)");
    expect(post2[5]).toHaveTextContent("Realized -NT$5.50");

    // 2330.TW: avg 2240 -> NT$2,240; mark 2240 -> NT$2,240; mv -NT$2,240; uPnL 0 -> NT$0 (0.00%); realized 0 hidden
    const post3 = within(postRows[3]).getAllByRole("cell");
    expect(post3[2]).toHaveTextContent("NT$2,240");
    expect(post3[3]).toHaveTextContent("NT$2,240");
    expect(post3[4]).toHaveTextContent("-NT$2,240");
    expect(post3[5]).toHaveTextContent("NT$0 (0.00%)");
    expect(post3[5]).not.toHaveTextContent("Realized");

    // Switch to zh-TW and verify headers, 截至 YYYY-MM-DD, and 已實現 line
    await act(async () => {
      await i18n.changeLanguage("zh-TW");
    });
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/portfolio-book"]}>
          <Routes>
            <Route path="/management/portfolio-book" element={<PortfolioBookPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    const zhPostRows = screen.getAllByTestId("portfolio-holding");
    const zhPost0 = within(zhPostRows[0]).getAllByRole("cell");
    expect(zhPost0[3]).toHaveTextContent("NT$2,240");
    expect(zhPost0[3]).toHaveTextContent("截至 2026-11-05");
    const zhPost2 = within(zhPostRows[2]).getAllByRole("cell");
    expect(zhPost2[5]).toHaveTextContent("NT$15.50 (+2.15%)");
    expect(zhPost2[5]).toHaveTextContent("已實現 -NT$5.50");

    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
  });

  it("shows a loading state while the first holdings response is pending and never renders zero coverage cards or a Source: unavailable badge", () => {
    mocks.useV5Live.mockReturnValue({
      data: undefined,
      loading: true,
      refreshing: false,
      error: null,
      refresh: vi.fn(),
    });
    renderPage();

    expect(screen.getByTestId("portfolio-book-loading")).toBeInTheDocument();
    expect(screen.getByText("Loading portfolio holdings…")).toBeInTheDocument();
    expect(screen.getByText("Waiting for live BFF holdings and source coverage data.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();

    expect(screen.queryByTestId("portfolio-book-coverage")).not.toBeInTheDocument();
    expect(screen.queryByText(/Source:\s*unavailable/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Holdings")).not.toBeInTheDocument();
    expect(screen.queryByText("Source rows")).not.toBeInTheDocument();
    expect(screen.queryByText("Telemetry runtimes")).not.toBeInTheDocument();
    expect(screen.queryByText("Missing bindings")).not.toBeInTheDocument();
    expect(screen.queryByText("0/0")).not.toBeInTheDocument();
    expect(screen.queryByText("Portfolio holdings source is unavailable.")).not.toBeInTheDocument();
  });

  it("shows an error state with retry when the holdings request fails and does not render zero coverage cards", () => {
    const refresh = vi.fn();
    mocks.useV5Live.mockReturnValue({
      data: undefined,
      loading: false,
      refreshing: false,
      error: new Error("Holdings request timed out after 18s"),
      refresh,
    });
    renderPage();

    const errorCard = screen.getByTestId("portfolio-book-error");
    expect(errorCard).toBeInTheDocument();
    expect(within(errorCard).getByText("Live data unavailable")).toBeInTheDocument();
    expect(within(errorCard).getByText(/Holdings request timed out after 18s/)).toBeInTheDocument();

    expect(screen.queryByTestId("portfolio-book-coverage")).not.toBeInTheDocument();
    expect(screen.queryByText(/Source:\s*unavailable/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Holdings")).not.toBeInTheDocument();
    expect(screen.queryByText("Source rows")).not.toBeInTheDocument();
    expect(screen.queryByText("Telemetry runtimes")).not.toBeInTheDocument();
    expect(screen.queryByText("0/0")).not.toBeInTheDocument();

    fireEvent.click(within(errorCard).getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("renders BFF summary coverage values and meta.surfaces.portfolio_book_holdings.status when data loads", () => {
    const monitor = adaptPortfolioHoldingsMonitor({
      data: {
        summary: {
          holding_count: 14,
          incident_count: 3,
          source_coverage: {
            source_row_count: 11,
            runtime_count: 9,
            telemetry_runtime_count: 7,
            stale_row_count: 2,
            missing_binding_count: 4,
            degraded_source_count: 5,
          },
        },
        items: [],
      },
      meta: {
        incidents: [],
        surfaces: {
          portfolio_book_holdings: {
            status: "partial",
            message: "2 runtimes have delayed telemetry",
          },
        },
      },
    });

    mocks.useV5Live.mockReturnValue({
      data: monitor,
      loading: false,
      refreshing: false,
      error: null,
      refresh: vi.fn(),
    });
    renderPage();

    const coverageCard = screen.getByTestId("portfolio-book-coverage");
    expect(within(coverageCard).getByText("Source: Partial")).toBeInTheDocument();
    expect(within(coverageCard).getByText("2 runtimes have delayed telemetry")).toBeInTheDocument();
    expect(within(coverageCard).getByText("Holdings").parentElement).toHaveTextContent("14");
    expect(within(coverageCard).getByText("Source rows").parentElement).toHaveTextContent("11");
    expect(within(coverageCard).getByText("Telemetry runtimes").parentElement).toHaveTextContent("7/9");
    expect(within(coverageCard).getByText("Incidents").parentElement).toHaveTextContent("3");
    expect(within(coverageCard).getByText("Missing bindings").parentElement).toHaveTextContent("4");
    expect(within(coverageCard).getByText("Degraded sources").parentElement).toHaveTextContent("5");
    expect(within(coverageCard).getByText("Stale rows").parentElement).toHaveTextContent("2");
  });

  it("keeps last loaded values visible with a refreshing indicator during manual or background refresh instead of resetting to zeros", () => {
    const refresh = vi.fn();
    const loadedMonitor = { items, incidents, surfaceStatus: "degraded", coverage };
    mocks.useV5Live.mockReturnValue({
      data: loadedMonitor,
      loading: false,
      refreshing: false,
      error: null,
      refresh,
    });

    const view = renderPage();
    expect(screen.getAllByTestId("portfolio-holding")).toHaveLength(14);
    expect(within(screen.getByTestId("portfolio-book-coverage")).getByText("Source: Degraded")).toBeInTheDocument();
    expect(screen.queryByTestId("portfolio-book-refreshing")).not.toBeInTheDocument();

    // Background or manual refresh where useV5Live sets refreshing=true with previous data retained
    mocks.useV5Live.mockReturnValue({
      data: loadedMonitor,
      loading: false,
      refreshing: true,
      error: null,
      refresh,
    });
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/portfolio-book"]}>
          <Routes>
            <Route path="/management/portfolio-book" element={<PortfolioBookPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    expect(screen.getByTestId("portfolio-book-refreshing")).toHaveTextContent(
      "Refreshing live holdings; showing last loaded values.",
    );
    const coverageCard = screen.getByTestId("portfolio-book-coverage");
    expect(within(coverageCard).getByText("Source: Degraded")).toBeInTheDocument();
    expect(within(coverageCard).getByText("Holdings").parentElement).toHaveTextContent("14");
    expect(within(coverageCard).getByText("Telemetry runtimes").parentElement).toHaveTextContent("4/14");
    expect(within(coverageCard).getByText("Missing bindings").parentElement).toHaveTextContent("10");
    expect(screen.getAllByTestId("portfolio-holding")).toHaveLength(14);
    expect(screen.queryByText(/Source:\s*unavailable/i)).not.toBeInTheDocument();

    // Also retains last loaded values if loading=true while data is temporarily undefined during refresh
    mocks.useV5Live.mockReturnValue({
      data: undefined,
      loading: true,
      refreshing: false,
      error: null,
      refresh,
    });
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/portfolio-book"]}>
          <Routes>
            <Route path="/management/portfolio-book" element={<PortfolioBookPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    expect(screen.getByTestId("portfolio-book-refreshing")).toBeInTheDocument();
    expect(within(screen.getByTestId("portfolio-book-coverage")).getByText("Holdings").parentElement).toHaveTextContent("14");
    expect(screen.getAllByTestId("portfolio-holding")).toHaveLength(14);
    expect(screen.queryByText(/Source:\s*unavailable/i)).not.toBeInTheDocument();
  });

  it("renders instrument kind, contract month, multiplier, margin reserved, and reason code columns and uses BFF market value and unrealized PnL for futures rows with multiplier 100 without recomputing from quantity times price", async () => {
    const monitor = adaptPortfolioHoldingsMonitor({
      data: {
        summary: {
          holding_count: 3,
          incident_count: 0,
          source_coverage: {
            source_row_count: 3,
            runtime_count: 3,
            telemetry_runtime_count: 3,
            stale_row_count: 0,
            missing_binding_count: 0,
            degraded_source_count: 0,
          },
        },
        items: [
          {
            id: "rt-fut:ssf:QFF:202611",
            holding_id: "rt-fut:ssf:QFF:202611",
            runtime_id: "rt-fut",
            persona_id: "persona-fut",
            capital_pool_id: "pool-fut",
            broker_id: "shioaji_paper",
            symbol: "2330.TWSE",
            instrument_id: "ssf:QFF:202611",
            instrument_kind: "stock_future",
            contract_month: "202611",
            multiplier: 100,
            margin_reserved: 92000,
            reason_code: "short_via_future",
            side: "long",
            currency: "TWD",
            quantity: 2,
            average_price: 2300,
            mark_price: 2250,
            market_value: 450000,
            unrealized_pnl: -10000,
            realized_pnl: 0,
            mark_status: "available",
            last_mark_at: "2026-11-07T06:00:00Z",
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: {
              stage: "paper",
              scope_kind: "paper_ledger",
              scope_id: "ledger-fut",
            },
            links: {},
          },
          {
            id: "rt-cash:eq:2330",
            holding_id: "rt-cash:eq:2330",
            runtime_id: "rt-cash",
            persona_id: "persona-cash",
            capital_pool_id: "pool-cash",
            broker_id: "shioaji_paper",
            symbol: "2330.TWSE",
            instrument_id: "eq:2330",
            kind: "cash_share",
            contract_month: null,
            multiplier: 1,
            margin_reserved: null,
            reason_code: "long_cash",
            side: "long",
            currency: "TWD",
            quantity: 5,
            average_price: 2299,
            mark_price: 2240,
            market_value: 11200,
            unrealized_pnl: -295,
            realized_pnl: 0,
            mark_status: "available",
            last_mark_at: "2026-11-07T06:00:00Z",
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: {
              stage: "paper",
              scope_kind: "paper_ledger",
              scope_id: "ledger-cash",
            },
            links: {},
          },
          {
            id: "rt-legacy:2317.TWSE",
            holding_id: "rt-legacy:2317.TWSE",
            runtime_id: "rt-legacy",
            persona_id: "persona-legacy",
            capital_pool_id: "pool-legacy",
            broker_id: "shioaji_paper",
            symbol: "2317.TWSE",
            side: "short",
            currency: "TWD",
            quantity: -3,
            average_price: 240,
            mark_price: 235,
            market_value: -705,
            unrealized_pnl: 15,
            realized_pnl: 0,
            mark_status: "available",
            last_mark_at: "2026-11-07T06:00:00Z",
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: {
              stage: "paper",
              scope_kind: "paper_ledger",
              scope_id: "ledger-legacy",
            },
            links: {},
          },
        ],
      },
      meta: {
        incidents: [],
        surfaces: { portfolio_book_holdings: { status: "ok" } },
      },
    });

    mocks.useV5Live.mockReturnValue({
      data: monitor,
      loading: false,
      refreshing: false,
      error: null,
      refresh: vi.fn(),
    });

    const view = renderPage();
    const rows = screen.getAllByTestId("portfolio-holding");
    expect(rows).toHaveLength(3);

    // Row 0: futures row with multiplier 100
    // BFF market_value is 450,000 (not quantity * mark_price = 4,500)
    // BFF unrealized_pnl is -10,000 (not quantity * (mark - avg) = -100)
    const futCells = within(rows[0]).getAllByRole("cell");
    expect(futCells[0]).toHaveTextContent("2330.TWSE");
    expect(futCells[1]).toHaveTextContent("2");
    expect(futCells[2]).toHaveTextContent("NT$2,300");
    expect(futCells[3]).toHaveTextContent("NT$2,250");
    expect(futCells[4]).toHaveTextContent("NT$450,000");
    expect(futCells[4]).not.toHaveTextContent("NT$4,500");
    expect(futCells[5]).toHaveTextContent("-NT$10,000 (-2.17%)");
    expect(futCells[5]).not.toHaveTextContent("-NT$100");
    expect(futCells[6]).toHaveTextContent("Stock future");
    expect(futCells[6]).toHaveTextContent("stock_future · ssf:QFF:202611");
    expect(futCells[7]).toHaveTextContent("202611");
    expect(futCells[8]).toHaveTextContent("100");
    expect(futCells[9]).toHaveTextContent("NT$92,000");
    expect(futCells[10]).toHaveTextContent("Stock future sold short");
    expect(screen.getByRole("columnheader", { name: "Order expression" })).toBeInTheDocument();

    // Row 1: cash share row with instrument metadata
    const cashCells = within(rows[1]).getAllByRole("cell");
    expect(cashCells[4]).toHaveTextContent("NT$11,200");
    expect(cashCells[5]).toHaveTextContent("-NT$295 (-2.57%)");
    expect(cashCells[6]).toHaveTextContent("Cash share");
    expect(cashCells[6]).toHaveTextContent("cash_share · eq:2330");
    expect(cashCells[7]).toHaveTextContent("—");
    expect(cashCells[8]).toHaveTextContent("1");
    expect(cashCells[9]).toHaveTextContent("—");
    expect(cashCells[10]).toHaveTextContent("Cash shares bought long");

    // Row 2: pre-BFF cash share row with absent instrument fields
    const legacyCells = within(rows[2]).getAllByRole("cell");
    expect(legacyCells[1]).toHaveTextContent("-3");
    expect(legacyCells[1]).toHaveTextContent("Short position");
    expect(legacyCells[4]).toHaveTextContent("-NT$705");
    expect(legacyCells[5]).toHaveTextContent("NT$15 (+2.08%)");
    expect(legacyCells[6]).toHaveTextContent("—");
    expect(legacyCells[7]).toHaveTextContent("—");
    expect(legacyCells[8]).toHaveTextContent("—");
    expect(legacyCells[9]).toHaveTextContent("—");
    expect(legacyCells[10]).toHaveTextContent("—");

    // Switch to zh-TW and verify localized labels
    await act(async () => {
      await i18n.changeLanguage("zh-TW");
    });
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/portfolio-book"]}>
          <Routes>
            <Route path="/management/portfolio-book" element={<PortfolioBookPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    const zhRows = screen.getAllByTestId("portfolio-holding");
    const zhFutCells = within(zhRows[0]).getAllByRole("cell");
    expect(zhFutCells[4]).toHaveTextContent("NT$450,000");
    expect(zhFutCells[6]).toHaveTextContent("股票期貨");
    expect(zhFutCells[6]).toHaveTextContent("stock_future · ssf:QFF:202611");
    expect(zhFutCells[7]).toHaveTextContent("202611");
    expect(zhFutCells[8]).toHaveTextContent("100");
    expect(zhFutCells[9]).toHaveTextContent("NT$92,000");
    expect(zhFutCells[10]).toHaveTextContent("個股期貨放空");
    expect(screen.getByRole("columnheader", { name: "下單方式" })).toBeInTheDocument();

    const zhCashCells = within(zhRows[1]).getAllByRole("cell");
    expect(zhCashCells[6]).toHaveTextContent("現股");
    expect(zhCashCells[6]).toHaveTextContent("cash_share · eq:2330");
    expect(zhCashCells[10]).toHaveTextContent("現股做多");

    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
  });

  it("renders entry price 97.10 and mark-unavailable explanation on unrealized PnL for the real 2026-11-10 0050 stock future row and uses no-average-cost only when average_price is null", async () => {
    const monitor = adaptPortfolioHoldingsMonitor({
      data: {
        summary: {
          holding_count: 3,
          incident_count: 0,
          source_coverage: {
            source_row_count: 3,
            runtime_count: 2,
            telemetry_runtime_count: 2,
            stale_row_count: 1,
            missing_binding_count: 0,
            degraded_source_count: 0,
          },
        },
        items: [
          {
            id: "rt-srf:ssf:SRF:202611",
            holding_id: "rt-srf:ssf:SRF:202611",
            runtime_id: "rt-srf",
            symbol: "0050.TWSE",
            instrument_id: "ssf:SRF:202611",
            instrument_kind: "stock_future",
            contract_month: "202611",
            multiplier: 1000,
            margin_reserved: 17400,
            side: "long",
            quantity: 2,
            average_price: 97.1,
            mark_price: null,
            market_value: null,
            unrealized_pnl: null,
            realized_pnl: 0,
            currency: "TWD",
            mark_status: "unavailable",
            last_mark_at: null,
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: {
              stage: "paper",
              scope_kind: "paper_ledger",
              scope_id: "ledger-srf",
            },
            links: {},
          },
          {
            id: "rt-stale-with-cost:2330.TWSE",
            holding_id: "rt-stale-with-cost:2330.TWSE",
            runtime_id: "rt-srf",
            symbol: "2330.TWSE",
            side: "long",
            quantity: 1,
            average_price: 1020.5,
            mark_price: null,
            market_value: null,
            unrealized_pnl: null,
            realized_pnl: 0,
            currency: "TWD",
            mark_status: "stale",
            last_mark_at: "2026-11-08T00:00:00Z",
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: true,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: {
              stage: "paper",
              scope_kind: "paper_ledger",
              scope_id: "ledger-srf",
            },
            links: {},
          },
          {
            id: "rt-no-cost:2317.TWSE",
            holding_id: "rt-no-cost:2317.TWSE",
            runtime_id: "rt-no-cost",
            symbol: "2317.TWSE",
            side: "short",
            quantity: -1,
            average_price: null,
            mark_price: null,
            market_value: null,
            unrealized_pnl: null,
            realized_pnl: null,
            currency: "TWD",
            mark_status: "unavailable",
            last_mark_at: null,
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: {
              stage: "paper",
              scope_kind: "paper_ledger",
              scope_id: null,
            },
            links: {},
          },
        ],
      },
      meta: {
        incidents: [],
        surfaces: { portfolio_book_holdings: { status: "partial" } },
      },
    });

    mocks.useV5Live.mockReturnValue({
      data: monitor,
      loading: false,
      refreshing: false,
      error: null,
      refresh: vi.fn(),
    });

    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
    const view = renderPage();

    const rows = screen.getAllByTestId("portfolio-holding");
    expect(rows).toHaveLength(3);

    // Row 0: real 2026-11-10 stock future row (average_price 97.1, mark_status unavailable, unrealized_pnl null)
    const srfCells = within(rows[0]).getAllByRole("cell");
    expect(srfCells[2]).toHaveTextContent("NT$97.10");
    expect(within(srfCells[2]).queryByLabelText("Source reports no average cost")).not.toBeInTheDocument();
    expect(srfCells[4]).toHaveTextContent("No price available");
    expect(srfCells[5]).toHaveTextContent("—");
    expect(within(srfCells[5]).getByLabelText("No price available")).toBeInTheDocument();
    expect(within(srfCells[5]).queryByLabelText("Source reports no average cost")).not.toBeInTheDocument();

    // Row 1: average_price present (1020.5), mark_status stale, unrealized_pnl null
    const staleCostCells = within(rows[1]).getAllByRole("cell");
    expect(staleCostCells[2]).toHaveTextContent("NT$1,020.50");
    expect(within(staleCostCells[5]).getByLabelText("No price available")).toBeInTheDocument();
    expect(within(staleCostCells[5]).queryByLabelText("Source reports no average cost")).not.toBeInTheDocument();

    // Row 2: average_price is null -> both Avg entry and Unrealized PnL explain no average cost
    const noCostCells = within(rows[2]).getAllByRole("cell");
    expect(within(noCostCells[2]).getByLabelText("Source reports no average cost")).toBeInTheDocument();
    expect(within(noCostCells[5]).getByLabelText("Source reports no average cost")).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("zh-TW");
    });
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/portfolio-book"]}>
          <Routes>
            <Route path="/management/portfolio-book" element={<PortfolioBookPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    const zhRows = screen.getAllByTestId("portfolio-holding");
    const zhSrfCells = within(zhRows[0]).getAllByRole("cell");
    expect(zhSrfCells[2]).toHaveTextContent("NT$97.10");
    expect(within(zhSrfCells[2]).queryByLabelText("來源未提供平均成本")).not.toBeInTheDocument();
    expect(within(zhSrfCells[5]).getByLabelText("無可用報價")).toBeInTheDocument();
    expect(within(zhSrfCells[5]).queryByLabelText("來源未提供平均成本")).not.toBeInTheDocument();

    const zhNoCostCells = within(zhRows[2]).getAllByRole("cell");
    expect(within(zhNoCostCells[2]).getByLabelText("來源未提供平均成本")).toBeInTheDocument();
    expect(within(zhNoCostCells[5]).getByLabelText("來源未提供平均成本")).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
  });
});

// FE-PORTFOLIO-MARK-STATE-LABEL-20261201 — the three Paper rows recorded from
// hosted dev GET /bff/management/portfolio-book/holdings on 2026-12-01 06:50Z
// (BFF 974ba2921), verbatim. The 13:30 Asia/Taipei valuation failed with
// missing_market_marks; the runtime telemetry summaries recorded at 05:35Z
// carry last_known_mark_price 227.5 / 2280.0 / 96.9 as of 2026-11-30.
const HOSTED_HOLDINGS_20261201_ITEMS: Array<Record<string, unknown>> = [
    {
      "id": "rt-3252fa75:2317.TWSE",
      "holding_id": "rt-3252fa75:2317.TWSE",
      "capital_pool_id": "pool-persona-paper-039ad01f8bcd2b4aa466",
      "broker_id": "shioaji_paper",
      "broker_account_ref": "shioaji_paper",
      "runtime_id": "rt-3252fa75",
      "strategy_id": "strategy-persona-039ad01f8bcd2b4aa466",
      "persona_id": "persona-6507750312870d03a241",
      "symbol": "2317.TWSE",
      "instrument_id": "eq:2317",
      "instrument_kind": "cash_share",
      "contract_month": null,
      "multiplier": 1.0,
      "margin_reserved": null,
      "asset_class": "equity",
      "side": "long",
      "quantity": 45.0,
      "average_price": 217.5,
      "mark_price": null,
      "market_value": null,
      "notional": null,
      "weight_pct": null,
      "unrealized_pnl": null,
      "realized_pnl": -13.947188,
      "total_pnl": 436.05281249999825,
      "pnl_pct": null,
      "exposure_pct": null,
      "currency": "TWD",
      "deployment_stage": "paper",
      "source_status": "ok",
      "source_row_count": 1,
      "source_issues": [],
      "telemetry_available": true,
      "telemetry_stale": true,
      "risk_state": "paper_exposure",
      "capital_scope": {
        "stage": "paper",
        "scope_kind": "paper_ledger",
        "scope_id": null
      },
      "last_mark_at": "2026-11-30T00:00:00Z",
      "mark_source_ref": "source-ingest://snapshots/mss-1c7a7e3c08623fbb5d43ff46",
      "mark_status": "unavailable",
      "reason_code": "long_cash",
      "decision_id": "dec-rb-a2cb762c5aeb42ebbcf8f2e6894a1bc4-0279d62d7b1d7abc9ec9dc15",
      "links": {
        "runtime": "/bff/runtimes/rt-3252fa75",
        "capital_pool": "/bff/capital-pools/pool-persona-paper-039ad01f8bcd2b4aa466",
        "persona_fleet": "/management/persona-fleet?persona_id=persona-6507750312870d03a241",
        "performance_attribution": "/management/performance-attribution?persona_id=persona-6507750312870d03a241&runtime_id=rt-3252fa75",
        "human_review": "/management/human-inbox?persona_id=persona-6507750312870d03a241&runtime_id=rt-3252fa75&target_type=portfolio_holding&target_id=rt-3252fa75%3A2317.TWSE"
      }
    },
    {
      "id": "rt-ad81501b:2330.TWSE",
      "holding_id": "rt-ad81501b:2330.TWSE",
      "capital_pool_id": "pool-persona-paper-06d4775a9b6a8f63b311",
      "broker_id": "shioaji_paper",
      "broker_account_ref": "shioaji_paper",
      "runtime_id": "rt-ad81501b",
      "strategy_id": "strategy-persona-06d4775a9b6a8f63b311",
      "persona_id": "persona-2448c7053e33ea48da47",
      "symbol": "2330.TWSE",
      "instrument_id": "eq:2330",
      "instrument_kind": "cash_share",
      "contract_month": null,
      "multiplier": 1.0,
      "margin_reserved": null,
      "asset_class": "equity",
      "side": "long",
      "quantity": 6.0,
      "average_price": 2225.0,
      "mark_price": null,
      "market_value": null,
      "notional": null,
      "weight_pct": null,
      "unrealized_pnl": null,
      "realized_pnl": -205.914625,
      "total_pnl": 124.08537500000966,
      "pnl_pct": null,
      "exposure_pct": null,
      "currency": "TWD",
      "deployment_stage": "paper",
      "source_status": "ok",
      "source_row_count": 1,
      "source_issues": [],
      "telemetry_available": true,
      "telemetry_stale": true,
      "risk_state": "paper_exposure",
      "capital_scope": {
        "stage": "paper",
        "scope_kind": "paper_ledger",
        "scope_id": null
      },
      "last_mark_at": "2026-11-30T00:00:00Z",
      "mark_source_ref": "source-ingest://snapshots/mss-8aed75bb71a6163272c773e5",
      "mark_status": "unavailable",
      "reason_code": "long_cash",
      "decision_id": "dec-rb-eb74118dd3ca4b169496b1c239087512-81dde1272972327a5f9ad0ba",
      "links": {
        "runtime": "/bff/runtimes/rt-ad81501b",
        "capital_pool": "/bff/capital-pools/pool-persona-paper-06d4775a9b6a8f63b311",
        "persona_fleet": "/management/persona-fleet?persona_id=persona-2448c7053e33ea48da47",
        "performance_attribution": "/management/performance-attribution?persona_id=persona-2448c7053e33ea48da47&runtime_id=rt-ad81501b",
        "human_review": "/management/human-inbox?persona_id=persona-2448c7053e33ea48da47&runtime_id=rt-ad81501b&target_type=portfolio_holding&target_id=rt-ad81501b%3A2330.TWSE"
      }
    },
    {
      "id": "rt-3b65a843:0050.TWSE",
      "holding_id": "rt-3b65a843:0050.TWSE",
      "capital_pool_id": "pool-persona-paper-a81b4fd15944698341aa",
      "broker_id": "shioaji_paper",
      "broker_account_ref": "shioaji_paper",
      "runtime_id": "rt-3b65a843",
      "strategy_id": "strategy-persona-a81b4fd15944698341aa",
      "persona_id": "persona-ee7112a829d38b9135ac",
      "symbol": "0050.TWSE",
      "instrument_id": "eq:0050",
      "instrument_kind": "cash_share",
      "contract_month": null,
      "multiplier": 1.0,
      "margin_reserved": null,
      "asset_class": "equity",
      "side": "long",
      "quantity": 215.0,
      "average_price": 92.8,
      "mark_price": null,
      "market_value": null,
      "notional": null,
      "weight_pct": null,
      "unrealized_pnl": null,
      "realized_pnl": -38.420291,
      "total_pnl": 843.0797087499814,
      "pnl_pct": null,
      "exposure_pct": null,
      "currency": "TWD",
      "deployment_stage": "paper",
      "source_status": "ok",
      "source_row_count": 1,
      "source_issues": [],
      "telemetry_available": true,
      "telemetry_stale": true,
      "risk_state": "paper_exposure",
      "capital_scope": {
        "stage": "paper",
        "scope_kind": "paper_ledger",
        "scope_id": null
      },
      "last_mark_at": "2026-11-30T00:00:00Z",
      "mark_source_ref": "source-ingest://snapshots/mss-6c4d752c0f64bbe4560bcae0",
      "mark_status": "unavailable",
      "reason_code": "long_cash",
      "decision_id": "dec-rb-2b0df30559154a93902c209b0318d95c-9d17dba79fd300fa0a35ac89",
      "links": {
        "runtime": "/bff/runtimes/rt-3b65a843",
        "capital_pool": "/bff/capital-pools/pool-persona-paper-a81b4fd15944698341aa",
        "persona_fleet": "/management/persona-fleet?persona_id=persona-ee7112a829d38b9135ac",
        "performance_attribution": "/management/performance-attribution?persona_id=persona-ee7112a829d38b9135ac&runtime_id=rt-3b65a843",
        "human_review": "/management/human-inbox?persona_id=persona-ee7112a829d38b9135ac&runtime_id=rt-3b65a843&target_type=portfolio_holding&target_id=rt-3b65a843%3A0050.TWSE"
      }
    }
  ];
const HOSTED_HOLDINGS_20261201_SUMMARY = {
  holding_count: 3,
  incident_count: 0,
  source_coverage: {
    source_row_count: 3,
    runtime_count: 4,
    telemetry_runtime_count: 4,
    stale_row_count: 3,
    missing_binding_count: 0,
    degraded_source_count: 0,
  },
};
// Values the runtime telemetry summaries recorded for each position row.
const HOSTED_LAST_KNOWN_20261201: Record<string, { price: number; reason: string }> = {
  "rt-3252fa75:2317.TWSE": { price: 227.5, reason: "missing_market_marks" },
  "rt-ad81501b:2330.TWSE": { price: 2280.0, reason: "missing_market_marks" },
  "rt-3b65a843:0050.TWSE": { price: 96.9, reason: "missing_market_marks" },
};
// Post BFF-PM12-HOLDING-MARK-STATE-20261201 shape: telemetry_stale reflects
// telemetry only, and the two new fields carry the quote state.
const hostedRowsWithMarkState = () =>
  HOSTED_HOLDINGS_20261201_ITEMS.map((item) => ({
    ...item,
    telemetry_stale: false,
    mark_unavailable_reason: HOSTED_LAST_KNOWN_20261201[item.holding_id as string].reason,
    last_known_mark_price: HOSTED_LAST_KNOWN_20261201[item.holding_id as string].price,
  }));

function renderHostedMonitor(rawItems: Array<Record<string, unknown>>) {
  const monitor = adaptPortfolioHoldingsMonitor({
    data: { summary: HOSTED_HOLDINGS_20261201_SUMMARY, items: rawItems },
    meta: { incidents: [], surfaces: { portfolio_book_holdings: { status: "ok" } } },
  });
  mocks.useV5Live.mockReturnValue({ loading: false, refresh: vi.fn(), data: monitor });
  return { monitor, view: renderPage() };
}

const RAW_REASON_CODE =
  /missing_market_marks|stale_or_future_market_marks|invalid_market_mark|marks_unavailable|invalid_ledger|open_book_missing_fill_as_of|invalid_cash_ledger|futures_position_missing_entry_price|flat_book_missing_fill_as_of|invalid_drawdown_series/;

describe("PortfolioBookPage quote state vs telemetry state (FE-PORTFOLIO-MARK-STATE-LABEL-20261201)", () => {
  beforeEach(() => {
    mocks.useV5Live.mockReset();
  });

  it("renders the three recorded hosted rows with an ok badge, no Telemetry stale line, the last quote, and the reason sentence in en-US and zh-TW", async () => {
    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
    const { monitor, view } = renderHostedMonitor(hostedRowsWithMarkState());
    expect(monitor.items.map((row) => [row.markUnavailableReason, row.lastKnownMarkPrice])).toEqual([
      ["missing_market_marks", 227.5],
      ["missing_market_marks", 2280],
      ["missing_market_marks", 96.9],
    ]);

    const expectedQuotes = [
      ["2317.TWSE", "NT$227.50"],
      ["2330.TWSE", "NT$2280"],
      ["0050.TWSE", "NT$96.90"],
    ] as const;
    let rows = screen.getAllByTestId("portfolio-holding");
    expect(rows).toHaveLength(3);
    rows.forEach((row, index) => {
      const cells = within(row).getAllByRole("cell");
      expect(cells[0]).toHaveTextContent(expectedQuotes[index][0]);
      // Mark price cell: out-of-date wording with the last quote date, the last
      // known quote, and the plain reason sentence.
      expect(cells[3]).toHaveTextContent("Price stale (last mark 2026-11-30)");
      expect(cells[3]).toHaveTextContent(`Last quote ${expectedQuotes[index][1]}`);
      expect(cells[3]).toHaveTextContent(
        "The latest official close is not in yet; valuation resumes when it arrives.",
      );
      // Market value and unrealized PnL stay empty; nothing derived from the last quote.
      expect(cells[4]).toHaveTextContent("No price available");
      expect(cells[4]).not.toHaveTextContent("NT$");
      // Unrealized PnL is empty (labelled), only the BFF realized PnL line remains.
      expect(within(cells[5]).getByLabelText("No price available")).toHaveTextContent("—");
      expect(cells[5]).toHaveTextContent("Realized");
      // Source confidence: BFF source_status ok as sent, no telemetry line.
      expect(within(cells[13]).getByText("OK")).toHaveClass("text-status-success");
      expect(within(cells[13]).queryByText("Stale")).not.toBeInTheDocument();
      expect(cells[13]).not.toHaveTextContent("Stale telemetry");
      expect(cells[13]).toHaveTextContent("No reported source issue");
      expect(row.textContent).not.toMatch(RAW_REASON_CODE);
    });

    await act(async () => {
      await i18n.changeLanguage("zh-TW");
    });
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/portfolio-book"]}>
          <Routes>
            <Route path="/management/portfolio-book" element={<PortfolioBookPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );
    rows = screen.getAllByTestId("portfolio-holding");
    rows.forEach((row, index) => {
      const cells = within(row).getAllByRole("cell");
      expect(cells[3]).toHaveTextContent("報價過期（最後報價 2026-11-30）");
      expect(cells[3]).toHaveTextContent(`最後報價 ${expectedQuotes[index][1]}`);
      expect(cells[3]).toHaveTextContent("最新一筆官方收盤價還沒進來，收到後會自動恢復估值。");
      expect(cells[4]).toHaveTextContent("無可用報價");
      expect(within(cells[13]).getByText("正常")).toBeInTheDocument();
      expect(cells[13]).not.toHaveTextContent("Telemetry 過期");
      expect(cells[13]).toHaveTextContent("無回報來源問題");
      expect(row.textContent).not.toMatch(RAW_REASON_CODE);
    });

    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
  });

  it("renders the recorded hosted rows as the current BFF sends them (new fields absent): ok badge kept, telemetry line follows telemetry_stale, no last quote line", async () => {
    await act(async () => {
      await i18n.changeLanguage("zh-TW");
    });
    const { monitor } = renderHostedMonitor(HOSTED_HOLDINGS_20261201_ITEMS);
    expect(monitor.items.map((row) => [row.markUnavailableReason, row.lastKnownMarkPrice])).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);
    const rows = screen.getAllByTestId("portfolio-holding");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const cells = within(row).getAllByRole("cell");
      expect(cells[3]).toHaveTextContent("報價過期（最後報價 2026-11-30）");
      expect(cells[3]).not.toHaveTextContent("NT$");
      expect(cells[4]).toHaveTextContent("無可用報價");
      // The recorded BFF still sends telemetry_stale true, so the line follows it,
      // but the badge is no longer rewritten from ok to stale.
      expect(within(cells[13]).getByText("正常")).toBeInTheDocument();
      expect(within(cells[13]).queryByText("Stale")).not.toBeInTheDocument();
      expect(cells[13]).toHaveTextContent("Telemetry 過期");
    }
    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
  });

  it("still shows Telemetry 過期 for a recorded row whose telemetry is really stale with a STALE_TELEMETRY issue", async () => {
    await act(async () => {
      await i18n.changeLanguage("zh-TW");
    });
    const [first] = hostedRowsWithMarkState();
    renderHostedMonitor([
      {
        ...first,
        telemetry_stale: true,
        source_status: "stale",
        source_issues: [{ code: "STALE_TELEMETRY", message: "Telemetry heartbeat is older than the freshness window" }],
      },
    ]);
    const cells = within(screen.getByTestId("portfolio-holding")).getAllByRole("cell");
    expect(within(cells[13]).getByText("資料過期")).toBeInTheDocument();
    expect(cells[13]).toHaveTextContent("Telemetry 過期");
    expect(cells[13]).toHaveTextContent("遙測過期");
    expect(cells[3]).toHaveTextContent("最後報價 NT$227.50");
    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
  });

  it.each([
    ["missing_market_marks", "The latest official close is not in yet; valuation resumes when it arrives.", "最新一筆官方收盤價還沒進來，收到後會自動恢復估值。"],
    ["stale_or_future_market_marks", "The latest official close is not in yet; valuation resumes when it arrives.", "最新一筆官方收盤價還沒進來，收到後會自動恢復估值。"],
    ["marks_unavailable", "No usable quote is available yet; valuation resumes when a new quote arrives.", "目前沒有可用來估值的報價，收到新報價後會恢復估值。"],
    ["invalid_market_mark", "The quote data was rejected, so the position cannot be valued for now.", "報價資料未通過檢查而被拒用，所以暫時無法估值。"],
    ["open_book_missing_fill_as_of", "The ledger is incomplete, so this position cannot be valued.", "帳本資料不完整，所以無法為這個部位估值。"],
    ["invalid_cash_ledger", "The ledger is incomplete, so this position cannot be valued.", "帳本資料不完整，所以無法為這個部位估值。"],
    ["futures_position_missing_entry_price", "The ledger is incomplete, so this position cannot be valued.", "帳本資料不完整，所以無法為這個部位估值。"],
    ["flat_book_missing_fill_as_of", "The ledger is incomplete, so this position cannot be valued.", "帳本資料不完整，所以無法為這個部位估值。"],
    ["invalid_drawdown_series", "The ledger is incomplete, so this position cannot be valued.", "帳本資料不完整，所以無法為這個部位估值。"],
    ["invalid_ledger", "The ledger is incomplete, so this position cannot be valued.", "帳本資料不完整，所以無法為這個部位估值。"],
    ["corporate_action_quote_pending", "After a split or stock dividend the adjusted quote has not arrived yet; valuation resumes when it does.", "股票分割或配股後，調整後的報價還沒進來，收到後會自動恢復估值。"],
  ])("explains valuation code %s in plain en-US and zh-TW without the raw code", async (code, en, zh) => {
    const [first] = hostedRowsWithMarkState();
    for (const [locale, sentence] of [["en-US", en], ["zh-TW", zh]] as const) {
      await act(async () => {
        await i18n.changeLanguage(locale);
      });
      const { view } = renderHostedMonitor([{ ...first, mark_unavailable_reason: code }]);
      const row = screen.getByTestId("portfolio-holding");
      expect(within(row).getAllByRole("cell")[3]).toHaveTextContent(sentence);
      expect(row.textContent).not.toContain(code);
      view.unmount();
    }
    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
  });

  it("shows a generic sentence followed by the code for an unknown valuation code", async () => {
    const [first] = hostedRowsWithMarkState();
    for (const [locale, sentence] of [
      ["en-US", "Valuation is unavailable for now (reason code: brand_new_failure)"],
      ["zh-TW", "暫時無法估值（原因代碼：brand_new_failure）"],
    ] as const) {
      await act(async () => {
        await i18n.changeLanguage(locale);
      });
      const { view } = renderHostedMonitor([{ ...first, mark_unavailable_reason: "brand_new_failure" }]);
      expect(within(screen.getByTestId("portfolio-holding")).getAllByRole("cell")[3]).toHaveTextContent(sentence);
      view.unmount();
    }
    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
  });

  it("ignores the last quote and reason when the mark is available", async () => {
    const [first] = hostedRowsWithMarkState();
    renderHostedMonitor([
      {
        ...first,
        mark_status: "available",
        mark_price: 230,
        market_value: 10350,
        unrealized_pnl: 562.5,
        last_mark_at: "2026-12-01T00:00:00Z",
      },
    ]);
    const cells = within(screen.getByTestId("portfolio-holding")).getAllByRole("cell");
    expect(cells[3]).toHaveTextContent("NT$230");
    expect(cells[3]).toHaveTextContent("As of 2026-12-01");
    expect(cells[3]).not.toHaveTextContent("Last quote");
    expect(cells[3]).not.toHaveTextContent("official close");
    expect(cells[4]).toHaveTextContent("NT$10,350");
  });
});

describe("PortfolioBookPage order expressions", () => {
  it.each([
    ["zh-TW", "下單方式", "現股做多"],
    ["en-US", "Order expression", "Cash shares bought long"],
  ])("translates all three recorded hosted Paper holdings in %s", async (locale, heading, expression) => {
    await act(async () => { await i18n.changeLanguage(locale); });
    renderHostedMonitor(HOSTED_HOLDINGS_20261201_ITEMS);
    expect(screen.getByRole("columnheader", { name: heading })).toBeInTheDocument();
    const rows = screen.getAllByTestId("portfolio-holding");
    expect(rows).toHaveLength(3);
    rows.forEach((row, index) => {
      const cells = within(row).getAllByRole("cell");
      expect(cells[0]).toHaveTextContent(["2317.TWSE", "2330.TWSE", "0050.TWSE"][index]);
      expect(cells[10]).toHaveTextContent(expression);
      expect(row).not.toHaveTextContent("long_cash");
    });
    await act(async () => { await i18n.changeLanguage("en-US"); });
  });
});

// FE-PORTFOLIO-POSITIONS-UNAVAILABLE-20261203 — the RECORDED hosted
// GET /bff/management/portfolio-book/holdings response read 2026-12-03T08:33:54Z
// (three placeholder rows + three incidents), embedded verbatim. This is the
// legacy wire: it has MISSING_HOLDING_ROW and no positions_status / reason.
// The telemetry summaries recorded at 08:33:46Z (read-only,
// pantheon-telemetry-1 runtime_summaries.json) carry the real reason per
// runtime; the "new BFF fields" variant is the same recorded response with the
// POSITIONS_UNAVAILABLE issue/row fields the BFF sibling task emits, filled
// from those recorded telemetry values.
const RECORDED_WITHHELD_20261203T0833Z: any = {
 "data": {
  "summary": {
   "holding_count": 3,
   "incident_count": 3,
   "source_coverage": {
    "source_row_count": 0,
    "runtime_count": 4,
    "telemetry_runtime_count": 4,
    "stale_row_count": 0,
    "missing_binding_count": 0,
    "degraded_source_count": 3
   },
   "source_row_count": 0,
   "stale_row_count": 0,
   "runtime_count": 4,
   "telemetry_runtime_count": 4,
   "degraded_source_count": 3,
   "missing_binding_count": 0
  },
  "items": [
   {
    "id": "rt-3252fa75:artifact-persona-pool-039ad01f8bcd2b4aa466-v12",
    "holding_id": "rt-3252fa75:artifact-persona-pool-039ad01f8bcd2b4aa466-v12",
    "capital_pool_id": "pool-persona-paper-039ad01f8bcd2b4aa466",
    "broker_id": "",
    "broker_account_ref": "",
    "runtime_id": "rt-3252fa75",
    "strategy_id": "strategy-persona-039ad01f8bcd2b4aa466",
    "persona_id": "persona-6507750312870d03a241",
    "symbol": "",
    "instrument_id": null,
    "instrument_kind": null,
    "contract_month": null,
    "multiplier": 1,
    "margin_reserved": null,
    "asset_class": "other",
    "side": "unknown",
    "quantity": null,
    "average_price": null,
    "mark_price": null,
    "market_value": null,
    "notional": null,
    "weight_pct": null,
    "unrealized_pnl": null,
    "realized_pnl": null,
    "total_pnl": null,
    "pnl_pct": null,
    "exposure_pct": null,
    "currency": null,
    "deployment_stage": "paper",
    "source_status": "degraded",
    "source_row_count": 0,
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "MISSING_HOLDING_ROW",
      "message": "Telemetry for runtime rt-3252fa75 did not include a holding or position row."
     }
    ],
    "telemetry_available": true,
    "telemetry_stale": false,
    "risk_state": "degraded_source",
    "capital_scope": {
     "stage": "paper",
     "scope_kind": "paper_ledger",
     "scope_id": null
    },
    "last_mark_at": null,
    "mark_source_ref": null,
    "mark_status": "unavailable",
    "mark_unavailable_reason": null,
    "last_known_mark_price": null,
    "reason_code": null,
    "decision_id": null,
    "links": {
     "runtime": "/bff/runtimes/rt-3252fa75",
     "capital_pool": "/bff/capital-pools/pool-persona-paper-039ad01f8bcd2b4aa466",
     "persona_fleet": "/management/persona-fleet?persona_id=persona-6507750312870d03a241",
     "performance_attribution": "/management/performance-attribution?persona_id=persona-6507750312870d03a241&runtime_id=rt-3252fa75",
     "human_review": "/management/human-inbox?persona_id=persona-6507750312870d03a241&runtime_id=rt-3252fa75&target_type=portfolio_holding&target_id=rt-3252fa75%3Aartifact-persona-pool-039ad01f8bcd2b4aa466-v12"
    }
   },
   {
    "id": "rt-ad81501b:artifact-persona-pool-06d4775a9b6a8f63b311-v13",
    "holding_id": "rt-ad81501b:artifact-persona-pool-06d4775a9b6a8f63b311-v13",
    "capital_pool_id": "pool-persona-paper-06d4775a9b6a8f63b311",
    "broker_id": "",
    "broker_account_ref": "",
    "runtime_id": "rt-ad81501b",
    "strategy_id": "strategy-persona-06d4775a9b6a8f63b311",
    "persona_id": "persona-2448c7053e33ea48da47",
    "symbol": "",
    "instrument_id": null,
    "instrument_kind": null,
    "contract_month": null,
    "multiplier": 1,
    "margin_reserved": null,
    "asset_class": "other",
    "side": "unknown",
    "quantity": null,
    "average_price": null,
    "mark_price": null,
    "market_value": null,
    "notional": null,
    "weight_pct": null,
    "unrealized_pnl": null,
    "realized_pnl": null,
    "total_pnl": null,
    "pnl_pct": null,
    "exposure_pct": null,
    "currency": null,
    "deployment_stage": "paper",
    "source_status": "degraded",
    "source_row_count": 0,
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "MISSING_HOLDING_ROW",
      "message": "Telemetry for runtime rt-ad81501b did not include a holding or position row."
     }
    ],
    "telemetry_available": true,
    "telemetry_stale": false,
    "risk_state": "degraded_source",
    "capital_scope": {
     "stage": "paper",
     "scope_kind": "paper_ledger",
     "scope_id": null
    },
    "last_mark_at": null,
    "mark_source_ref": null,
    "mark_status": "unavailable",
    "mark_unavailable_reason": null,
    "last_known_mark_price": null,
    "reason_code": null,
    "decision_id": null,
    "links": {
     "runtime": "/bff/runtimes/rt-ad81501b",
     "capital_pool": "/bff/capital-pools/pool-persona-paper-06d4775a9b6a8f63b311",
     "persona_fleet": "/management/persona-fleet?persona_id=persona-2448c7053e33ea48da47",
     "performance_attribution": "/management/performance-attribution?persona_id=persona-2448c7053e33ea48da47&runtime_id=rt-ad81501b",
     "human_review": "/management/human-inbox?persona_id=persona-2448c7053e33ea48da47&runtime_id=rt-ad81501b&target_type=portfolio_holding&target_id=rt-ad81501b%3Aartifact-persona-pool-06d4775a9b6a8f63b311-v13"
    }
   },
   {
    "id": "rt-3b65a843:artifact-persona-pool-a81b4fd15944698341aa-v12",
    "holding_id": "rt-3b65a843:artifact-persona-pool-a81b4fd15944698341aa-v12",
    "capital_pool_id": "pool-persona-paper-a81b4fd15944698341aa",
    "broker_id": "",
    "broker_account_ref": "",
    "runtime_id": "rt-3b65a843",
    "strategy_id": "strategy-persona-a81b4fd15944698341aa",
    "persona_id": "persona-ee7112a829d38b9135ac",
    "symbol": "",
    "instrument_id": null,
    "instrument_kind": null,
    "contract_month": null,
    "multiplier": 1,
    "margin_reserved": null,
    "asset_class": "other",
    "side": "unknown",
    "quantity": null,
    "average_price": null,
    "mark_price": null,
    "market_value": null,
    "notional": null,
    "weight_pct": null,
    "unrealized_pnl": null,
    "realized_pnl": null,
    "total_pnl": null,
    "pnl_pct": null,
    "exposure_pct": null,
    "currency": null,
    "deployment_stage": "paper",
    "source_status": "degraded",
    "source_row_count": 0,
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "MISSING_HOLDING_ROW",
      "message": "Telemetry for runtime rt-3b65a843 did not include a holding or position row."
     }
    ],
    "telemetry_available": true,
    "telemetry_stale": false,
    "risk_state": "degraded_source",
    "capital_scope": {
     "stage": "paper",
     "scope_kind": "paper_ledger",
     "scope_id": null
    },
    "last_mark_at": null,
    "mark_source_ref": null,
    "mark_status": "unavailable",
    "mark_unavailable_reason": null,
    "last_known_mark_price": null,
    "reason_code": null,
    "decision_id": null,
    "links": {
     "runtime": "/bff/runtimes/rt-3b65a843",
     "capital_pool": "/bff/capital-pools/pool-persona-paper-a81b4fd15944698341aa",
     "persona_fleet": "/management/persona-fleet?persona_id=persona-ee7112a829d38b9135ac",
     "performance_attribution": "/management/performance-attribution?persona_id=persona-ee7112a829d38b9135ac&runtime_id=rt-3b65a843",
     "human_review": "/management/human-inbox?persona_id=persona-ee7112a829d38b9135ac&runtime_id=rt-3b65a843&target_type=portfolio_holding&target_id=rt-3b65a843%3Aartifact-persona-pool-a81b4fd15944698341aa-v12"
    }
   }
  ]
 },
 "page_info": {
  "next_page_token": null,
  "total": 3
 },
 "meta": {
  "snapshot_at": "2026-12-03T08:33:54Z",
  "surfaces": {
   "portfolio_book_holdings": {
    "status": "ok",
    "source": "bff_composed",
    "snapshot_at": "2026-12-03T08:33:54Z"
   },
   "runtime_bindings": {
    "status": "ok",
    "source": "service",
    "snapshot_at": "2026-12-03T08:33:54Z"
   },
   "telemetry_summaries": {
    "status": "ok",
    "source": "service",
    "snapshot_at": "2026-12-03T08:33:54Z"
   }
  },
  "total": 3,
  "incidents": [
   {
    "id": "portfolio-risk-degraded_source-rt-3252fa75:artifact-persona-pool-039ad01f8bcd2b4aa466-v12",
    "kind": "degraded_source",
    "status": "open",
    "severity": "high",
    "message": "Telemetry for runtime rt-3252fa75 did not include a holding or position row.",
    "risk_state": "degraded_source",
    "source_status": "degraded",
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "MISSING_HOLDING_ROW",
      "message": "Telemetry for runtime rt-3252fa75 did not include a holding or position row."
     }
    ],
    "identity": {
     "portfolio_id": "rt-3252fa75:artifact-persona-pool-039ad01f8bcd2b4aa466-v12"
    },
    "links": {
     "human_review": "/management/human-inbox?target_type=portfolio_holding&target_id=rt-3252fa75%3Aartifact-persona-pool-039ad01f8bcd2b4aa466-v12"
    }
   },
   {
    "id": "portfolio-risk-degraded_source-rt-ad81501b:artifact-persona-pool-06d4775a9b6a8f63b311-v13",
    "kind": "degraded_source",
    "status": "open",
    "severity": "high",
    "message": "Telemetry for runtime rt-ad81501b did not include a holding or position row.",
    "risk_state": "degraded_source",
    "source_status": "degraded",
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "MISSING_HOLDING_ROW",
      "message": "Telemetry for runtime rt-ad81501b did not include a holding or position row."
     }
    ],
    "identity": {
     "portfolio_id": "rt-ad81501b:artifact-persona-pool-06d4775a9b6a8f63b311-v13"
    },
    "links": {
     "human_review": "/management/human-inbox?target_type=portfolio_holding&target_id=rt-ad81501b%3Aartifact-persona-pool-06d4775a9b6a8f63b311-v13"
    }
   },
   {
    "id": "portfolio-risk-degraded_source-rt-3b65a843:artifact-persona-pool-a81b4fd15944698341aa-v12",
    "kind": "degraded_source",
    "status": "open",
    "severity": "high",
    "message": "Telemetry for runtime rt-3b65a843 did not include a holding or position row.",
    "risk_state": "degraded_source",
    "source_status": "degraded",
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "MISSING_HOLDING_ROW",
      "message": "Telemetry for runtime rt-3b65a843 did not include a holding or position row."
     }
    ],
    "identity": {
     "portfolio_id": "rt-3b65a843:artifact-persona-pool-a81b4fd15944698341aa-v12"
    },
    "links": {
     "human_review": "/management/human-inbox?target_type=portfolio_holding&target_id=rt-3b65a843%3Aartifact-persona-pool-a81b4fd15944698341aa-v12"
    }
   }
  ],
  "filters": {},
  "composition_sources": [
   "GET /api/v1/telemetry/{runtime_id}/summary"
  ]
 }
};

const RECORDED_TELEMETRY_POSITIONS_20261203T0833Z: Record<string, { positions_status: string; positions_unavailable_reason: string }> = {
 "rt-3252fa75": {
  "positions_status": "unavailable",
  "positions_unavailable_reason": "paper_account_fill_costs_missing"
 },
 "rt-ad81501b": {
  "positions_status": "unavailable",
  "positions_unavailable_reason": "paper_account_fill_costs_missing"
 },
 "rt-3b65a843": {
  "positions_status": "unavailable",
  "positions_unavailable_reason": "paper_account_futures_recovery_requires_settlement_history"
 }
};

const REBUILD_EN = "older fills lack required data";
const REBUILD_ZH = "紙上帳本重建未完成";
const LEGACY_ROW_EN = "Positions are unavailable for now";
const LEGACY_ROW_ZH = "持倉暫時無法取得";

function withheldPayload(withNewFields: boolean) {
  const recorded = structuredClone(RECORDED_WITHHELD_20261203T0833Z);
  const upgradeIssues = (issues: any[], runtimeId: string) => issues.map((issue) => {
    if (!withNewFields || issue.code !== "MISSING_HOLDING_ROW") return issue;
    const reason = RECORDED_TELEMETRY_POSITIONS_20261203T0833Z[runtimeId].positions_unavailable_reason;
    return { source_name: issue.source_name, code: "POSITIONS_UNAVAILABLE", message: `Positions unavailable: ${reason}`, reason, detail: reason };
  });
  recorded.data.items = recorded.data.items.map((item: any) => ({
    ...item,
    source_issues: upgradeIssues(item.source_issues, item.runtime_id),
    ...(withNewFields ? RECORDED_TELEMETRY_POSITIONS_20261203T0833Z[item.runtime_id] : {}),
  }));
  recorded.meta.incidents = recorded.meta.incidents.map((incident: any) => {
    const runtimeId = incident.identity.portfolio_id.split(":")[0];
    return { ...incident, source_issues: upgradeIssues(incident.source_issues, runtimeId) };
  });
  const monitor = adaptPortfolioHoldingsMonitor(recorded);
  mocks.useV5Live.mockReturnValue({ loading: false, refresh: vi.fn(), data: monitor });
  return monitor;
}

const WITHHELD_RUNTIMES = ["rt-3252fa75", "rt-ad81501b", "rt-3b65a843"];

describe("PortfolioBookPage withheld positions (FE-PORTFOLIO-POSITIONS-UNAVAILABLE-20261203)", () => {
  beforeEach(() => mocks.useV5Live.mockReset());
  afterEach(async () => { await act(async () => { await i18n.changeLanguage("en-US"); }); });

  it.each([true, false])("keeps the structured reason through row mapping with new BFF fields=%s", (withNewFields) => {
    const monitor = withheldPayload(withNewFields);
    expect(monitor?.items.map((row) => row.runtimeId)).toEqual(WITHHELD_RUNTIMES);
    monitor?.items.forEach((row) => {
      expect(row.positionsUnavailableReason).toBe(
        withNewFields ? RECORDED_TELEMETRY_POSITIONS_20261203T0833Z[row.runtimeId].positions_unavailable_reason : undefined,
      );
    });
  });

  it.each([
    ["en-US", true], ["zh-TW", true], ["en-US", false], ["zh-TW", false],
  ])("explains each recorded placeholder row and incident in words: %s, new BFF fields=%s", async (locale, withNewFields) => {
    await act(async () => { await i18n.changeLanguage(locale as string); });
    withheldPayload(withNewFields as boolean);
    const { container } = renderPage();
    const en = locale === "en-US";
    const rowSentence = withNewFields ? (en ? REBUILD_EN : REBUILD_ZH) : (en ? LEGACY_ROW_EN : LEGACY_ROW_ZH);
    const withheldPrefix = en ? "Positions of runtime" : "執行環境";

    const rows = screen.getAllByTestId("portfolio-positions-withheld");
    expect(rows).toHaveLength(3);
    rows.forEach((row, index) => {
      expect(row).toHaveTextContent(WITHHELD_RUNTIMES[index]);
      expect(row).toHaveTextContent(withheldPrefix);
      expect(row).toHaveTextContent(rowSentence);
      expect(row).not.toHaveTextContent("無可用報價");
      expect(row).not.toHaveTextContent("NT$");
      expect(within(row).getAllByRole("cell")).toHaveLength(1);
    });
    expect(screen.queryAllByTestId("portfolio-holding")).toHaveLength(0);

    const incidents = screen.getAllByTestId("portfolio-incident");
    expect(incidents).toHaveLength(3);
    incidents.forEach((card) => {
      if (withNewFields) {
        expect(card).toHaveTextContent(en ? "Positions for this runtime are withheld" : "此執行環境的持倉暫不顯示");
        expect(card).toHaveTextContent(en ? REBUILD_EN : REBUILD_ZH);
        expect(card).toHaveTextContent(en ? "Positions withheld" : "持倉暫不顯示");
      } else {
        expect(card).toHaveTextContent(en ? "The source has no holding row for this runtime." : "來源沒有此執行環境的持倉列。");
        expect(card).toHaveTextContent(en ? "Holding row missing" : "缺少持倉列");
      }
      expect(card).toHaveTextContent(en ? "High" : "高");
      expect(card).toHaveTextContent(en ? "Degraded" : "降級");
    });

    const text = container.textContent ?? "";
    expect(text).not.toMatch(/MISSING_HOLDING_ROW|POSITIONS_UNAVAILABLE|paper_account_|fill_costs_missing|did not include a holding/);
    expect(text).not.toMatch(/Source: ok|來源狀態：正常/);
    expect(text).toContain(en ? "Source: Degraded" : "來源狀態：降級");
  });

  it.each([
    [
      "paper_account_history_deadline",
      "Fill history read did not finish (timed out, exceeded a read limit, or was unavailable)",
      "成交歷史讀取未完成（讀取逾時、超過上限或暫時無法讀取）",
    ],
    ["paper_account_fill_account_mismatch", "Account identity mismatch", "帳戶身分不一致"],
    ["paper_account_fill_event_gap", "have not been projected yet", "尚未投影"],
    ["paper_account_position_row_limit", "This account holds more positions than can be shown here", "此帳戶的持倉筆數超過可顯示上限"],
    ["paper_ledger_load_error", "Official paper ledger cannot be read right now", "目前無法讀取正式紙上帳本"],
    ["paper_ledger_book_unsaved", "Official paper ledger cannot be read right now", "目前無法讀取正式紙上帳本"],
    ["paper_account_invented_unmapped_reason", "Positions are unavailable for now", "持倉暫時無法取得"],
    ["paper_ledger_invented_unmapped_reason", "Positions are unavailable for now", "持倉暫時無法取得"],
  ])("maps structured reason %s to its group in both locales on a recorded placeholder row", async (reason, enText, zhText) => {
    for (const [locale, expected] of [["en-US", enText], ["zh-TW", zhText]]) {
      await act(async () => { await i18n.changeLanguage(locale); });
      const recorded = structuredClone(RECORDED_WITHHELD_20261203T0833Z);
      recorded.data.items = recorded.data.items.map((item: any) => ({
        ...item, positions_status: "unavailable", positions_unavailable_reason: reason,
        source_issues: [{ code: "POSITIONS_UNAVAILABLE", message: "x", reason, detail: reason }],
      }));
      recorded.meta.incidents = recorded.meta.incidents.map((incident: any) => ({
        ...incident, source_issues: [{ code: "POSITIONS_UNAVAILABLE", message: "x", reason, detail: reason }],
      }));
      mocks.useV5Live.mockReturnValue({ loading: false, refresh: vi.fn(), data: adaptPortfolioHoldingsMonitor(recorded) });
      const { unmount, container } = renderPage();
      screen.getAllByTestId("portfolio-positions-withheld").forEach((row) => expect(row).toHaveTextContent(expected));
      screen.getAllByTestId("portfolio-incident").forEach((card) => expect(card).toHaveTextContent(expected));
      expect(container.textContent).not.toMatch(/paper_account_|paper_ledger_|POSITIONS_UNAVAILABLE/);
      unmount();
    }
  });
});

// Recorded hosted GET /bff/management/portfolio-book/holdings response from
// 2026-12-10T08:27:12Z (1 real 2330.TW holding + 3 placeholder rows + 3
// incidents with paper_account_history_page_timeout), embedded verbatim from
// claude-evidence/portfolio-positions-unavailable-20261203/hit-20261210T0827Z/holdings.json.
const RECORDED_WITHHELD_20261210T0827Z = {
 "data": {
  "summary": {
   "holding_count": 1,
   "positions_unavailable_runtime_count": 3,
   "incident_count": 3,
   "source_coverage": {
    "source_row_count": 1,
    "runtime_count": 4,
    "telemetry_runtime_count": 4,
    "stale_row_count": 0,
    "missing_binding_count": 0,
    "degraded_source_count": 3
   },
   "source_row_count": 1,
   "stale_row_count": 0,
   "runtime_count": 4,
   "telemetry_runtime_count": 4,
   "degraded_source_count": 3,
   "missing_binding_count": 0
  },
  "items": [
   {
    "id": "rt-3252fa75:artifact-persona-pool-039ad01f8bcd2b4aa466-v12",
    "holding_id": "rt-3252fa75:artifact-persona-pool-039ad01f8bcd2b4aa466-v12",
    "capital_pool_id": "pool-persona-paper-039ad01f8bcd2b4aa466",
    "broker_id": "",
    "broker_account_ref": "",
    "runtime_id": "rt-3252fa75",
    "strategy_id": "strategy-persona-039ad01f8bcd2b4aa466",
    "persona_id": "persona-6507750312870d03a241",
    "symbol": "",
    "instrument_id": null,
    "instrument_kind": null,
    "contract_month": null,
    "multiplier": 1,
    "margin_reserved": null,
    "asset_class": "other",
    "side": "unknown",
    "quantity": null,
    "average_price": null,
    "mark_price": null,
    "market_value": null,
    "notional": null,
    "weight_pct": null,
    "unrealized_pnl": null,
    "realized_pnl": null,
    "total_pnl": null,
    "pnl_pct": null,
    "exposure_pct": null,
    "currency": null,
    "deployment_stage": "paper",
    "positions_status": "unavailable",
    "positions_unavailable_reason": "paper_account_history_page_timeout",
    "source_status": "degraded",
    "source_row_count": 0,
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "POSITIONS_UNAVAILABLE",
      "reason": "paper_account_history_page_timeout",
      "detail": "paper_account_history_page_timeout",
      "message": "Positions for runtime rt-3252fa75 are unavailable."
     }
    ],
    "telemetry_available": true,
    "telemetry_stale": false,
    "risk_state": "degraded_source",
    "capital_scope": {
     "stage": "paper",
     "scope_kind": "paper_ledger",
     "scope_id": null
    },
    "last_mark_at": null,
    "mark_source_ref": null,
    "mark_status": "unavailable",
    "mark_unavailable_reason": null,
    "last_known_mark_price": null,
    "reason_code": null,
    "decision_id": null,
    "links": {
     "runtime": "/bff/runtimes/rt-3252fa75",
     "capital_pool": "/bff/capital-pools/pool-persona-paper-039ad01f8bcd2b4aa466",
     "persona_fleet": "/management/persona-fleet?persona_id=persona-6507750312870d03a241",
     "performance_attribution": "/management/performance-attribution?persona_id=persona-6507750312870d03a241&runtime_id=rt-3252fa75",
     "human_review": "/management/human-inbox?persona_id=persona-6507750312870d03a241&runtime_id=rt-3252fa75&target_type=portfolio_holding&target_id=rt-3252fa75%3Aartifact-persona-pool-039ad01f8bcd2b4aa466-v12"
    }
   },
   {
    "id": "rt-ad81501b:artifact-persona-pool-06d4775a9b6a8f63b311-v13",
    "holding_id": "rt-ad81501b:artifact-persona-pool-06d4775a9b6a8f63b311-v13",
    "capital_pool_id": "pool-persona-paper-06d4775a9b6a8f63b311",
    "broker_id": "",
    "broker_account_ref": "",
    "runtime_id": "rt-ad81501b",
    "strategy_id": "strategy-persona-06d4775a9b6a8f63b311",
    "persona_id": "persona-2448c7053e33ea48da47",
    "symbol": "",
    "instrument_id": null,
    "instrument_kind": null,
    "contract_month": null,
    "multiplier": 1,
    "margin_reserved": null,
    "asset_class": "other",
    "side": "unknown",
    "quantity": null,
    "average_price": null,
    "mark_price": null,
    "market_value": null,
    "notional": null,
    "weight_pct": null,
    "unrealized_pnl": null,
    "realized_pnl": null,
    "total_pnl": null,
    "pnl_pct": null,
    "exposure_pct": null,
    "currency": null,
    "deployment_stage": "paper",
    "positions_status": "unavailable",
    "positions_unavailable_reason": "paper_account_history_page_timeout",
    "source_status": "degraded",
    "source_row_count": 0,
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "POSITIONS_UNAVAILABLE",
      "reason": "paper_account_history_page_timeout",
      "detail": "paper_account_history_page_timeout",
      "message": "Positions for runtime rt-ad81501b are unavailable."
     }
    ],
    "telemetry_available": true,
    "telemetry_stale": false,
    "risk_state": "degraded_source",
    "capital_scope": {
     "stage": "paper",
     "scope_kind": "paper_ledger",
     "scope_id": null
    },
    "last_mark_at": null,
    "mark_source_ref": null,
    "mark_status": "unavailable",
    "mark_unavailable_reason": null,
    "last_known_mark_price": null,
    "reason_code": null,
    "decision_id": null,
    "links": {
     "runtime": "/bff/runtimes/rt-ad81501b",
     "capital_pool": "/bff/capital-pools/pool-persona-paper-06d4775a9b6a8f63b311",
     "persona_fleet": "/management/persona-fleet?persona_id=persona-2448c7053e33ea48da47",
     "performance_attribution": "/management/performance-attribution?persona_id=persona-2448c7053e33ea48da47&runtime_id=rt-ad81501b",
     "human_review": "/management/human-inbox?persona_id=persona-2448c7053e33ea48da47&runtime_id=rt-ad81501b&target_type=portfolio_holding&target_id=rt-ad81501b%3Aartifact-persona-pool-06d4775a9b6a8f63b311-v13"
    }
   },
   {
    "id": "rt-persona-paper-9a93b9d77c9fb6cbafb8:2330.TW",
    "holding_id": "rt-persona-paper-9a93b9d77c9fb6cbafb8:2330.TW",
    "capital_pool_id": "pool-persona-paper-9a93b9d77c9fb6cbafb8",
    "broker_id": "shioaji_paper",
    "broker_account_ref": "shioaji_paper",
    "runtime_id": "rt-persona-paper-9a93b9d77c9fb6cbafb8",
    "strategy_id": "strategy-persona-9a93b9d77c9fb6cbafb8",
    "persona_id": "agora-servant-799a3ce8c021b91cbb54",
    "symbol": "2330.TW",
    "instrument_id": "eq:2330",
    "instrument_kind": "cash_share",
    "contract_month": null,
    "multiplier": 1,
    "margin_reserved": null,
    "asset_class": "equity",
    "side": "long",
    "quantity": 10,
    "average_price": 2140,
    "mark_price": 2110,
    "market_value": 21100,
    "notional": 21100,
    "weight_pct": null,
    "unrealized_pnl": -300,
    "realized_pnl": -30.495,
    "total_pnl": -330.49499999918044,
    "pnl_pct": -1.4218,
    "exposure_pct": null,
    "currency": "TWD",
    "deployment_stage": "paper",
    "positions_status": null,
    "positions_unavailable_reason": null,
    "source_status": "ok",
    "source_row_count": 1,
    "source_issues": [],
    "telemetry_available": true,
    "telemetry_stale": false,
    "risk_state": "paper_exposure",
    "capital_scope": {
     "stage": "paper",
     "scope_kind": "paper_ledger",
     "scope_id": null
    },
    "last_mark_at": "2026-12-10T00:00:00Z",
    "mark_source_ref": "source-ingest://snapshots/mss-438f7f50a8fb80703293cc72",
    "mark_status": "available",
    "mark_unavailable_reason": null,
    "last_known_mark_price": null,
    "reason_code": null,
    "decision_id": "agora-intent:hof-t8-ac5-20261204-d813fa",
    "links": {
     "runtime": "/bff/runtimes/rt-persona-paper-9a93b9d77c9fb6cbafb8",
     "capital_pool": "/bff/capital-pools/pool-persona-paper-9a93b9d77c9fb6cbafb8",
     "persona_fleet": "/management/persona-fleet?persona_id=agora-servant-799a3ce8c021b91cbb54",
     "performance_attribution": "/management/performance-attribution?persona_id=agora-servant-799a3ce8c021b91cbb54&runtime_id=rt-persona-paper-9a93b9d77c9fb6cbafb8",
     "human_review": "/management/human-inbox?persona_id=agora-servant-799a3ce8c021b91cbb54&runtime_id=rt-persona-paper-9a93b9d77c9fb6cbafb8&target_type=portfolio_holding&target_id=rt-persona-paper-9a93b9d77c9fb6cbafb8%3A2330.TW"
    }
   },
   {
    "id": "rt-3b65a843:artifact-persona-pool-a81b4fd15944698341aa-v17",
    "holding_id": "rt-3b65a843:artifact-persona-pool-a81b4fd15944698341aa-v17",
    "capital_pool_id": "pool-persona-paper-a81b4fd15944698341aa",
    "broker_id": "",
    "broker_account_ref": "",
    "runtime_id": "rt-3b65a843",
    "strategy_id": "strategy-persona-a81b4fd15944698341aa",
    "persona_id": "persona-ee7112a829d38b9135ac",
    "symbol": "",
    "instrument_id": null,
    "instrument_kind": null,
    "contract_month": null,
    "multiplier": 1,
    "margin_reserved": null,
    "asset_class": "other",
    "side": "unknown",
    "quantity": null,
    "average_price": null,
    "mark_price": null,
    "market_value": null,
    "notional": null,
    "weight_pct": null,
    "unrealized_pnl": null,
    "realized_pnl": null,
    "total_pnl": null,
    "pnl_pct": null,
    "exposure_pct": null,
    "currency": null,
    "deployment_stage": "paper",
    "positions_status": "unavailable",
    "positions_unavailable_reason": "paper_account_history_page_timeout",
    "source_status": "degraded",
    "source_row_count": 0,
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "POSITIONS_UNAVAILABLE",
      "reason": "paper_account_history_page_timeout",
      "detail": "paper_account_history_page_timeout",
      "message": "Positions for runtime rt-3b65a843 are unavailable."
     }
    ],
    "telemetry_available": true,
    "telemetry_stale": false,
    "risk_state": "degraded_source",
    "capital_scope": {
     "stage": "paper",
     "scope_kind": "paper_ledger",
     "scope_id": null
    },
    "last_mark_at": null,
    "mark_source_ref": null,
    "mark_status": "unavailable",
    "mark_unavailable_reason": null,
    "last_known_mark_price": null,
    "reason_code": null,
    "decision_id": null,
    "links": {
     "runtime": "/bff/runtimes/rt-3b65a843",
     "capital_pool": "/bff/capital-pools/pool-persona-paper-a81b4fd15944698341aa",
     "persona_fleet": "/management/persona-fleet?persona_id=persona-ee7112a829d38b9135ac",
     "performance_attribution": "/management/performance-attribution?persona_id=persona-ee7112a829d38b9135ac&runtime_id=rt-3b65a843",
     "human_review": "/management/human-inbox?persona_id=persona-ee7112a829d38b9135ac&runtime_id=rt-3b65a843&target_type=portfolio_holding&target_id=rt-3b65a843%3Aartifact-persona-pool-a81b4fd15944698341aa-v17"
    }
   }
  ]
 },
 "page_info": {
  "next_page_token": null,
  "total": 1
 },
 "meta": {
  "snapshot_at": "2026-12-10T08:27:12Z",
  "surfaces": {
   "portfolio_book_holdings": {
    "status": "degraded",
    "source": "bff_composed",
    "snapshot_at": "2026-12-10T08:27:12Z"
   },
   "runtime_bindings": {
    "status": "ok",
    "source": "service",
    "snapshot_at": "2026-12-10T08:27:12Z"
   },
   "telemetry_summaries": {
    "status": "ok",
    "source": "service",
    "snapshot_at": "2026-12-10T08:27:12Z"
   }
  },
  "total": 1,
  "incidents": [
   {
    "id": "portfolio-risk-degraded_source-rt-3252fa75:artifact-persona-pool-039ad01f8bcd2b4aa466-v12",
    "kind": "degraded_source",
    "status": "open",
    "severity": "high",
    "message": "Positions for runtime rt-3252fa75 are unavailable.",
    "risk_state": "degraded_source",
    "source_status": "degraded",
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "POSITIONS_UNAVAILABLE",
      "reason": "paper_account_history_page_timeout",
      "detail": "paper_account_history_page_timeout",
      "message": "Positions for runtime rt-3252fa75 are unavailable."
     }
    ],
    "identity": {
     "portfolio_id": "rt-3252fa75:artifact-persona-pool-039ad01f8bcd2b4aa466-v12"
    },
    "links": {
     "human_review": "/management/human-inbox?target_type=portfolio_holding&target_id=rt-3252fa75%3Aartifact-persona-pool-039ad01f8bcd2b4aa466-v12"
    }
   },
   {
    "id": "portfolio-risk-degraded_source-rt-ad81501b:artifact-persona-pool-06d4775a9b6a8f63b311-v13",
    "kind": "degraded_source",
    "status": "open",
    "severity": "high",
    "message": "Positions for runtime rt-ad81501b are unavailable.",
    "risk_state": "degraded_source",
    "source_status": "degraded",
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "POSITIONS_UNAVAILABLE",
      "reason": "paper_account_history_page_timeout",
      "detail": "paper_account_history_page_timeout",
      "message": "Positions for runtime rt-ad81501b are unavailable."
     }
    ],
    "identity": {
     "portfolio_id": "rt-ad81501b:artifact-persona-pool-06d4775a9b6a8f63b311-v13"
    },
    "links": {
     "human_review": "/management/human-inbox?target_type=portfolio_holding&target_id=rt-ad81501b%3Aartifact-persona-pool-06d4775a9b6a8f63b311-v13"
    }
   },
   {
    "id": "portfolio-risk-degraded_source-rt-3b65a843:artifact-persona-pool-a81b4fd15944698341aa-v17",
    "kind": "degraded_source",
    "status": "open",
    "severity": "high",
    "message": "Positions for runtime rt-3b65a843 are unavailable.",
    "risk_state": "degraded_source",
    "source_status": "degraded",
    "source_issues": [
     {
      "source_name": "portfolio_holdings",
      "code": "POSITIONS_UNAVAILABLE",
      "reason": "paper_account_history_page_timeout",
      "detail": "paper_account_history_page_timeout",
      "message": "Positions for runtime rt-3b65a843 are unavailable."
     }
    ],
    "identity": {
     "portfolio_id": "rt-3b65a843:artifact-persona-pool-a81b4fd15944698341aa-v17"
    },
    "links": {
     "human_review": "/management/human-inbox?target_type=portfolio_holding&target_id=rt-3b65a843%3Aartifact-persona-pool-a81b4fd15944698341aa-v17"
    }
   }
  ],
  "filters": {},
  "composition_sources": [
   "GET /api/v1/telemetry/{runtime_id}/summary"
  ]
 }
};

describe("PortfolioBookPage recorded hosted timeout response (FE-PORTFOLIO-POSITIONS-REASON-FIX-20261210)", () => {
  beforeEach(() => mocks.useV5Live.mockReset());
  afterEach(async () => { await act(async () => { await i18n.changeLanguage("en-US"); }); });

  it.each([
    [
      "en-US",
      "Fill history read did not finish (timed out, exceeded a read limit, or was unavailable)",
      "older fills lack required data",
    ],
    [
      "zh-TW",
      "成交歷史讀取未完成（讀取逾時、超過上限或暫時無法讀取）",
      "舊成交缺少必要資料",
    ],
  ])(
    "renders the reading sentence in the three incident cards and three placeholder rows for the 2026-12-10 hosted response (%s)",
    async (locale, readingSentence, wrongRebuildSentence) => {
      await act(async () => { await i18n.changeLanguage(locale); });
      const monitor = adaptPortfolioHoldingsMonitor(structuredClone(RECORDED_WITHHELD_20261210T0827Z));
      mocks.useV5Live.mockReturnValue({ loading: false, refresh: vi.fn(), data: monitor });
      const { container } = renderPage();

      const holdings = screen.getAllByTestId("portfolio-holding");
      expect(holdings).toHaveLength(1);
      expect(holdings[0]).toHaveTextContent("2330.TW");

      const rows = screen.getAllByTestId("portfolio-positions-withheld");
      expect(rows).toHaveLength(3);
      rows.forEach((row, index) => {
        expect(row).toHaveTextContent(WITHHELD_RUNTIMES[index]);
        expect(row).toHaveTextContent(readingSentence);
        expect(row).not.toHaveTextContent(wrongRebuildSentence);
        expect(row).not.toHaveTextContent(/still loading|仍在載入/i);
      });

      const incidents = screen.getAllByTestId("portfolio-incident");
      expect(incidents).toHaveLength(3);
      incidents.forEach((card) => {
        expect(card).toHaveTextContent(readingSentence);
        expect(card).not.toHaveTextContent(wrongRebuildSentence);
        expect(card).not.toHaveTextContent(/still loading|仍在載入/i);
      });

      expect(container.textContent).not.toMatch(/paper_account_|paper_ledger_|POSITIONS_UNAVAILABLE/);
    },
  );
});

const LEDGER_BOOK_REASONS = [
  ["ledger_book_missing", "No official paper ledger is available for this account, so positions are not shown.", "這個帳戶沒有可讀的正式帳本，所以不顯示持倉。"],
  ["ledger_book_superseded", "A newer strategy version has taken over this account; its positions are shown on the current version's row.", "這個帳戶已由較新的策略版本接手，持倉顯示在目前版本那一列。"],
  ["ledger_book_awaiting_after_binding_switch", "This account just switched to a new strategy version; positions appear once its first ledger arrives.", "剛換成新的策略版本，正在等新版本的第一份帳本，收到後會自動顯示。"],
  ["ledger_book_pending_after_binding_switch", "The new strategy version is reporting but its ledger has not arrived yet, so positions are withheld.", "新的策略版本已開始回報，但帳本還沒送到，所以暫不顯示持倉。"],
] as const;
const ADJUSTED_QUOTE_PENDING = {
  "en-US": "After a split or stock dividend the adjusted quote has not arrived yet; valuation resumes when it does.",
  "zh-TW": "股票分割或配股後，調整後的報價還沒進來，收到後會自動恢復估值。",
} as const;

// The 2026-12-10 hosted response with only its reason text replaced: the row
// field, the matching source issue and the matching incident.
function recordedWithReason(code: string) {
  return JSON.parse(
    JSON.stringify(RECORDED_WITHHELD_20261210T0827Z).replaceAll("paper_account_history_page_timeout", code),
  );
}

describe("PortfolioBookPage ledger book reasons (FE-PORTFOLIO-LEDGER-BOOK-REASONS-20261222)", () => {
  beforeEach(() => mocks.useV5Live.mockReset());
  afterEach(async () => { await act(async () => { await i18n.changeLanguage("en-US"); }); });

  it.each(
    LEDGER_BOOK_REASONS.flatMap(([code, en, zh]) => [
      [code, "en-US", en] as const,
      [code, "zh-TW", zh] as const,
    ]),
  )("explains %s in the recorded placeholder rows and incident cards (%s)", async (code, locale, sentence) => {
    await act(async () => { await i18n.changeLanguage(locale); });
    const monitor = adaptPortfolioHoldingsMonitor(recordedWithReason(code));
    expect(monitor.items.filter((row) => row.positionsUnavailableReason === code)).toHaveLength(3);
    mocks.useV5Live.mockReturnValue({ loading: false, refresh: vi.fn(), data: monitor });
    const { container } = renderPage();

    const rows = screen.getAllByTestId("portfolio-positions-withheld");
    expect(rows).toHaveLength(3);
    rows.forEach((row, index) => {
      expect(row).toHaveTextContent(WITHHELD_RUNTIMES[index]);
      expect(row).toHaveTextContent(sentence);
    });
    const incidents = screen.getAllByTestId("portfolio-incident");
    expect(incidents).toHaveLength(3);
    incidents.forEach((card) => expect(card).toHaveTextContent(sentence));
    expect(screen.getAllByTestId("portfolio-holding")).toHaveLength(1);
    expect(container.textContent).not.toMatch(/ledger_book_/);
  });

  // The recorded 2026-12-10 holding has a usable quote, and the BFF never sends
  // a valuation reason on such a row. The recorded 2026-12-01 hosted rows are
  // the ones with an unavailable quote, so only their reason is replaced here.
  it.each(["en-US", "zh-TW"] as const)(
    "explains corporate_action_quote_pending next to the last known quote and derives no value from it (%s)",
    async (locale) => {
      await act(async () => { await i18n.changeLanguage(locale); });
      renderHostedMonitor(
        hostedRowsWithMarkState().map((item) => ({ ...item, mark_unavailable_reason: "corporate_action_quote_pending" })),
      );
      const quotes = ["NT$227.50", "NT$2280", "NT$96.90"];
      const rows = screen.getAllByTestId("portfolio-holding");
      expect(rows).toHaveLength(3);
      rows.forEach((row, index) => {
        const cells = within(row).getAllByRole("cell");
        expect(cells[3]).toHaveTextContent(quotes[index]);
        expect(cells[3]).toHaveTextContent(ADJUSTED_QUOTE_PENDING[locale]);
        const noPrice = locale === "en-US" ? "No price available" : "無可用報價";
        expect(cells[4].textContent).toBe(noPrice);
        expect(within(cells[5]).getByLabelText(noPrice)).toHaveTextContent("—");
        expect(row).not.toHaveTextContent("corporate_action_quote_pending");
      });
    },
  );
});
