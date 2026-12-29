import { fireEvent, render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { PortfolioExposurePage } from "./PortfolioExposure";
import type { ManagementPortfolioExposureMonitor } from "@/lib/bff-v1/management";

const mocks = vi.hoisted(() => ({
  useV5Live: vi.fn(),
}));

vi.mock("@/management/pages/v5/useV5Live", () => ({
  useV5Live: mocks.useV5Live,
}));

void i18n.changeLanguage("en-US");

function PoolDetailProbe() {
  const { id } = useParams();
  return <h1>{id}</h1>;
}

function renderPage(initialEntry = "/management/performance?tab=exposure") {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[initialEntry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/management/performance" element={<PortfolioExposurePage />} />
          <Route path="/management/capital/:id" element={<PoolDetailProbe />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

const monitor: ManagementPortfolioExposureMonitor = {
  summary: {
    exposureCount: 2,
    riskBudgetTotal: 100,
    currentExposureTotal: 92,
    availableBudgetTotal: 8,
    riskBudgetUtilization: 0.92,
    overBudgetCount: 1,
    nearLimitCount: 1,
    unknownExposureCount: 0,
    telemetryRuntimeCount: 2,
    totalPnl: -18000,
    latestTelemetryAt: "2026-07-11T00:00:00Z",
  },
  items: [
    {
      id: "portfolio-exposure-pool-alpha", capitalPoolId: "pool-alpha", name: "Alpha Pool",
      status: "active", currency: "USD", riskBudget: 60, currentExposure: 58,
      availableBudget: 2, riskBudgetUtilization: 0.967, riskState: "over_budget", pnl: -12000,
      runtimeIds: ["rt-1"], runtimeCount: 1, activeRuntimeCount: 1, paperRuntimeCount: 0,
      liveRuntimeCount: 1, telemetryAvailable: true,
    },
    {
      id: "portfolio-exposure-pool-beta", capitalPoolId: "pool-beta", name: "Beta Pool",
      status: "active", currency: "USD", riskBudget: 40, currentExposure: 34,
      availableBudget: 6, riskBudgetUtilization: 0.85, riskState: "near_limit", pnl: -6000,
      runtimeIds: [], runtimeCount: 0, activeRuntimeCount: 0, paperRuntimeCount: 0,
      liveRuntimeCount: 0, telemetryAvailable: false,
    },
  ],
  dataConfidence: "formal",
  sourceIssues: [],
};

function renderExposure(data: ManagementPortfolioExposureMonitor) {
  mocks.useV5Live.mockImplementation((_loader, _deps, { cacheKey }) => ({
    loading: false,
    refresh: vi.fn(),
    data: cacheKey.includes(".exposure.") ? data : undefined,
  }));
  renderPage();
}

describe("PortfolioExposurePage", () => {
  beforeEach(() => {
    mocks.useV5Live.mockReset();
  });

  it("renders the capital pool rollup without nan or undefined metrics", () => {
    renderExposure(monitor);

    expect(screen.getAllByTestId("exposure-pool-row")).toHaveLength(2);
    expect(screen.getByText("Formal attribution")).toBeInTheDocument();
    expect(screen.getByText("92.0%")).toBeInTheDocument();
    expect(screen.getByText("-$18,000")).toBeInTheDocument();
    expect(screen.queryByText(/nan/i)).not.toBeInTheDocument();
    expect(screen.queryByText("undefined")).not.toBeInTheDocument();
  });

  it("links each pool name by capitalPoolId and keeps the separate performance link", () => {
    renderExposure(monitor);
    const rows = screen.getAllByTestId("exposure-pool-row");
    monitor.items.forEach(({ name, capitalPoolId }, index) => {
      const row = within(rows[index]);
      expect(row.getByRole("link", { name })).toHaveAttribute("href", `/management/capital/${capitalPoolId}`);
      expect(row.getByRole("link", { name: "View holdings" })).toHaveAttribute(
        "href", `/management/performance?tab=overview&capital_pool_id=${capitalPoolId}`,
      );
    });
  });

  it("encodes a special pool ID as one segment and opens the matching detail route", async () => {
    const capitalPoolId = "台 /a?b#c%";
    renderExposure({ ...monitor, items: [{ ...monitor.items[0], capitalPoolId }] });
    const link = screen.getByRole("link", { name: "Alpha Pool" });
    expect(link).toHaveAttribute("href", "/management/capital/%E5%8F%B0%20%2Fa%3Fb%23c%25");
    fireEvent.click(link);
    expect(await screen.findByRole("heading", { name: capitalPoolId })).toBeInTheDocument();
  });

  it.each(["", "   ", ".", ".."])("keeps the name as text for unusable pool ID %j", (capitalPoolId) => {
    renderExposure({ ...monitor, items: [{ ...monitor.items[0], capitalPoolId }] });
    expect(screen.getByText("Alpha Pool")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Alpha Pool" })).not.toBeInTheDocument();
  });

  it("supports Tab and Enter on the rendered pool link in Chromium", async () => {
    renderExposure(monitor);
    // jsdom does not implement native Tab traversal or Enter activation.
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(screen.getByRole("table").outerHTML);
      await page.evaluate(() => {
        document.addEventListener("click", (event) => {
          event.preventDefault();
          document.title = (event.target as HTMLAnchorElement).getAttribute("href") ?? "";
        }, { once: true });
      });
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Alpha Pool");
      await page.keyboard.press("Enter");
      expect(await page.title()).toBe("/management/capital/pool-alpha");
    } finally {
      await browser.close();
    }
  });

  it("focuses and clears holdings independently of pool detail navigation", async () => {
    renderExposure(monitor);
    const beta = within(screen.getAllByTestId("exposure-pool-row")[1]);
    fireEvent.click(beta.getByRole("button", { name: "Focus pool" }));
    expect(await screen.findByText("Focused capital pool: pool-beta")).toBeInTheDocument();
    expect(beta.queryByRole("button", { name: "Focus pool" })).not.toBeInTheDocument();
    expect(beta.getByRole("link", { name: "Beta Pool" })).toHaveAttribute("href", "/management/capital/pool-beta");
    fireEvent.click(screen.getByRole("button", { name: "Show all pools" }));
    expect(await beta.findByRole("button", { name: "Focus pool" })).toBeInTheDocument();
    expect(screen.queryByTestId("exposure-focused-pool")).not.toBeInTheDocument();
  });

  it("keeps an empty result free of pool links", () => {
    renderExposure({ ...monitor, items: [] });
    expect(screen.getByText("No capital pools match the current filters.")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("uses explicit currency and the TW paper fallback for all exposure amounts", () => {
    renderExposure({
      ...monitor,
      items: [
        { ...monitor.items[0], currency: " twd ", pnl: -12000.25 },
        { ...monitor.items[1], currency: undefined, capitalPoolId: "pool_tw_paper", paperRuntimeCount: 1 },
      ],
    });

    for (const value of ["NT$100", "NT$92", "NT$8", "-NT$18,000"]) {
      expect(screen.getByText(value)).toBeInTheDocument();
    }
    const [alpha, beta] = screen.getAllByTestId("exposure-pool-row");
    for (const value of ["NT$60", "NT$58", "NT$2", "-NT$12,000.25"]) {
      expect(within(alpha).getByText(value)).toBeInTheDocument();
    }
    expect(within(beta).getByText("-NT$6,000")).toBeInTheDocument();
  });

  it("respects a paper pool's explicit currency without assigning it to mixed totals or unknown pools", () => {
    renderExposure({
      ...monitor,
      items: [
        { ...monitor.items[0], currency: undefined },
        { ...monitor.items[1], currency: "EUR", name: "TW Paper", paperRuntimeCount: 1 },
      ],
    });
    expect(screen.getByText("-€6,000")).toBeInTheDocument();
    expect(screen.getByText("-12,000")).toBeInTheDocument();
    expect(screen.getByText("-18,000")).toBeInTheDocument();
  });

  it.each([
    ["unknown exposures", { ...monitor, summary: { ...monitor.summary, unknownExposureCount: 1 } }],
    ["no pool budgets", { ...monitor, items: monitor.items.map((pool) => ({ ...pool, riskBudget: undefined })) }],
    ["no total budget", { ...monitor, summary: { ...monitor.summary, riskBudgetTotal: undefined } }],
  ] as const)("downgrades formal attribution for %s", (_reason, data) => {
    renderExposure(data);
    expect(screen.queryByText("Formal attribution")).not.toBeInTheDocument();
    expect(screen.getByText("Partial data")).toHaveClass("text-status-warning");
  });

  it("does not upgrade degraded source confidence when exposure is unknown", () => {
    renderExposure({ ...monitor, dataConfidence: "degraded", summary: { ...monitor.summary, unknownExposureCount: 2 } });
    expect(screen.getByText("Degraded data")).toHaveClass("text-status-failed");
  });

  it("toggles archived rows after current pools without changing the mixed-currency rollup", () => {
    renderExposure({
      ...monitor,
      items: [
        { ...monitor.items[0], name: "Hosted all12", status: "archived" },
        { ...monitor.items[1], status: "paper", currency: "TWD" },
      ],
    });
    expect(screen.queryByText("Hosted all12")).not.toBeInTheDocument();
    expect(screen.getByTestId("exposure-pool-row")).toHaveTextContent("Beta Pool");
    expect(screen.getByText("-18,000")).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Archived (1)" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    const rows = screen.getAllByTestId("exposure-pool-row");
    expect(rows[0]).toHaveTextContent("Beta Pool");
    expect(within(rows[1]).getByRole("link", { name: "Hosted all12" })).toHaveAttribute(
      "href", "/management/capital/pool-alpha",
    );
    expect(screen.getByText("-18,000")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Hide archived" }));
    expect(screen.queryByText("Hosted all12")).not.toBeInTheDocument();
  });

  it("explains an archive-only result and lets the user reveal all matching pools", () => {
    renderExposure({
      ...monitor,
      items: [{ ...monitor.items[0], status: "archived" }, { ...monitor.items[1], status: "retired" }],
    });
    expect(screen.queryByTestId("exposure-pool-row")).not.toBeInTheDocument();
    const message = screen.getByText("Archived capital pools excluded (2)");
    fireEvent.click(screen.getByRole("button", { name: "Archived (2)" }));
    expect(message).not.toBeInTheDocument();
    expect(screen.getAllByTestId("exposure-pool-row")).toHaveLength(2);
  });

  it("pins the actions header and both controls to the scroll viewport's right edge", () => {
    renderExposure(monitor);
    expect(screen.getByRole("columnheader", { name: "Actions" })).toHaveClass("sticky", "right-0");
    for (const row of screen.getAllByTestId("exposure-pool-row")) {
      const cell = within(row).getByRole("button", { name: "Focus pool" }).closest("td");
      expect(cell).toHaveClass("sticky", "right-0");
      expect(cell).toContainElement(within(row).getByRole("link", { name: "View holdings" }));
    }
  });

  it("shows the pool focus badge and links holdings back to overview when a pool is focused", () => {
    mocks.useV5Live
      .mockReturnValueOnce({ loading: false, refresh: vi.fn(), data: monitor })
      .mockReturnValueOnce({
        loading: false,
        refresh: vi.fn(),
        data: {
          items: [],
          incidents: [],
          surfaceStatus: "ok",
          coverage: {
            holdingCount: 0, sourceRowCount: 0, runtimeCount: 0, telemetryRuntimeCount: 0,
            staleRowCount: 0, missingBindingCount: 0, degradedSourceCount: 0, incidentCount: 0,
          },
        },
      });

    renderPage("/management/performance?tab=exposure&capital_pool_id=pool-alpha");

    expect(screen.getByText("Focused capital pool: pool-alpha")).toBeInTheDocument();
    expect(screen.getByText("Show all pools")).toBeInTheDocument();
    expect(screen.getAllByText("View holdings")[0]).toHaveAttribute(
      "href",
      expect.stringContaining("tab=overview"),
    );
  });

  it("renders an honest unavailable state instead of a false empty table", () => {
    mocks.useV5Live
      .mockReturnValueOnce({ loading: false, refresh: vi.fn(), data: undefined })
      .mockReturnValueOnce({ loading: false, refresh: vi.fn(), data: undefined });

    renderPage();

    expect(screen.getByText("Live data unavailable")).toBeInTheDocument();
    expect(screen.getByText("Exposure source is unavailable.")).toBeInTheDocument();
    expect(screen.queryByTestId("exposure-pool-row")).not.toBeInTheDocument();
  });

  it("renders focused pool holdings with instrument columns, em-dash fallbacks, and BFF market value for futures rows", () => {
    mocks.useV5Live
      .mockReturnValueOnce({ loading: false, refresh: vi.fn(), data: monitor })
      .mockReturnValueOnce({
        loading: false,
        refresh: vi.fn(),
        data: {
          items: [
            {
              holdingId: "rt-fut:ssf:QFF:202611",
              symbol: "2330.TWSE",
              instrumentId: "ssf:QFF:202611",
              instrumentKind: "stock_future",
              contractMonth: "202611",
              multiplier: 100,
              marginReserved: 92000,
              reasonCode: "short_via_future",
              currency: "TWD",
              quantity: 2,
              averagePrice: 2300,
              markPrice: 2250,
              marketValue: 450000,
              unrealizedPnl: -10000,
              deploymentStage: "paper",
              sourceStatus: "ok",
              telemetryStale: false,
              riskState: "paper_exposure",
              sourceIssues: [],
              capitalScope: { stage: "paper", scopeKind: "paper_ledger", scopeId: "ledger-fut" },
              links: {},
            },
            {
              holdingId: "rt-cash:2317.TWSE",
              symbol: "2317.TWSE",
              currency: "TWD",
              quantity: 1,
              marketValue: 235,
              unrealizedPnl: 5,
              deploymentStage: "paper",
              sourceStatus: "ok",
              telemetryStale: false,
              riskState: "paper_exposure",
              sourceIssues: [],
              capitalScope: { stage: "paper", scopeKind: "paper_ledger", scopeId: "ledger-cash" },
              links: {},
            },
          ],
          incidents: [],
          surfaceStatus: "ok",
          coverage: {
            holdingCount: 2,
            sourceRowCount: 2,
            runtimeCount: 2,
            telemetryRuntimeCount: 2,
            staleRowCount: 0,
            missingBindingCount: 0,
            degradedSourceCount: 0,
            incidentCount: 0,
          },
        },
      });

    renderPage("/management/performance?tab=exposure&capital_pool_id=pool-alpha");

    const rows = screen.getAllByTestId("exposure-holding-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("2330.TWSE");
    expect(rows[0]).toHaveTextContent("NT$450,000");
    expect(rows[0]).toHaveTextContent("-NT$10,000");
    expect(rows[0]).toHaveTextContent("Stock future");
    expect(rows[0]).toHaveTextContent("stock_future · ssf:QFF:202611");
    expect(rows[0]).toHaveTextContent("202611");
    expect(rows[0]).toHaveTextContent("100");
    expect(rows[0]).toHaveTextContent("NT$92,000");
    expect(rows[0]).toHaveTextContent("short_via_future");
    expect(rows[1]).toHaveTextContent("2317.TWSE");
    expect(rows[1]).toHaveTextContent("NT$235");
    expect(rows[1]).toHaveTextContent("—");
  });
});
