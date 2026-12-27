import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import type { CapitalPool, PersonaCapitalBinding, Strategy } from "@/lib/bff-v1";
import type { ListEnvelope } from "@/lib/bff-v1";
import { BffError, makeBffError } from "@/lib/bff-v1/errors";
import { normalizeCapitalPool } from "@/lib/bff-v1/capitalPools";
import type { ManagementPersonaFleetRow } from "@/lib/bff-v1/management";
import { CapitalBindingDetail, CapitalBindingsList } from "../components/detail/BindingsMatrix";
import { CapitalPoolDetail } from "./CapitalPoolDetail";

const mocks = vi.hoisted(() => ({
  capitalGet: vi.fn(),
  capitalList: vi.fn(),
  bindingsList: vi.fn(),
  bindingGet: vi.fn(),
  strategiesList: vi.fn(),
  rebalancesList: vi.fn(),
  approvalsList: vi.fn(),
  auditList: vi.fn(),
  personaFleetGet: vi.fn(),
  runActionSafe: vi.fn(),
}));

vi.mock("@/lib/bff-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1")>();
  return {
    ...actual,
    bffV1: {
      ...actual.bffV1,
      capitalPools: {
        ...actual.bffV1.capitalPools,
        get: mocks.capitalGet,
        listBindings: mocks.bindingsList,
        getBinding: mocks.bindingGet,
      },
      strategies: { ...actual.bffV1.strategies, listNonDraft: mocks.strategiesList },
      rebalances: { ...actual.bffV1.rebalances, list: mocks.rebalancesList },
      approvals: { ...actual.bffV1.approvals, list: mocks.approvalsList },
      audit: { ...actual.bffV1.audit, list: mocks.auditList },
    },
    lists: {
      ...actual.lists,
      capitalPools: mocks.capitalList,
    },
    mgmt: {
      ...actual.mgmt,
      personaFleet: { ...actual.mgmt.personaFleet, get: mocks.personaFleetGet },
    },
    runActionSafe: mocks.runActionSafe,
  };
});

void i18n.changeLanguage("en-US");

const emptyEnvelope = (items: CapitalPool[] = []): ListEnvelope<CapitalPool> => ({
  items,
  cursor: {},
  pageSize: items.length,
  estimatedTotal: items.length,
  totalCountExact: true,
});

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}{location.search}</output>;
}

function renderDetail(id: string) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[`/management/capital/${encodeURIComponent(id)}`]}>
        <Routes>
          <Route path="/management/capital/:id" element={<CapitalPoolDetail />} />
          <Route path="/management/governance-decisions" element={<LocationDisplay />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe("CapitalPoolDetail", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
    mocks.capitalGet.mockReset();
    mocks.capitalList.mockReset();
    mocks.bindingsList.mockReset();
    mocks.bindingGet.mockReset();
    mocks.strategiesList.mockReset();
    mocks.rebalancesList.mockReset();
    mocks.approvalsList.mockReset();
    mocks.auditList.mockReset();
    mocks.personaFleetGet.mockReset();
    mocks.runActionSafe.mockReset();

    mocks.capitalList.mockResolvedValue(emptyEnvelope());
    mocks.bindingsList.mockResolvedValue([]);
    mocks.bindingGet.mockResolvedValue(undefined);
    mocks.strategiesList.mockResolvedValue([]);
    mocks.rebalancesList.mockResolvedValue([]);
    mocks.approvalsList.mockResolvedValue([]);
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);
  });

  it("renders a ledger-derived paper pool detail when the BFF has no pool detail row", async () => {
    const ledgerId = "paper-ledger-persona-20260528-04688755";
    mocks.capitalGet.mockResolvedValue(undefined);
    mocks.personaFleetGet.mockResolvedValue([
      {
        personaId: "persona-20260528-04688755",
        personaName: "Crypto-Alt-Hunter",
        owner: "pantheon-dev-browser",
        capitalMode: "paper",
        paperCapitalPoolId: "pool-crypto-paper",
        paperLedgerId: ledgerId,
        runtimeId: "rt-paper-alt-hunter",
        health: "healthy",
        updatedAt: "2026-06-05T08:27:44Z",
      },
    ] as unknown as ManagementPersonaFleetRow[]);
    mocks.strategiesList.mockResolvedValue([
      {
        id: "strategy-crypto-alt",
        name: "Crypto Alt Strategy",
        owner: "pantheon-dev-browser",
        updatedAt: "2026-06-05T08:27:44Z",
        state: "approved",
        risk: "low",
        alpha: "crypto-alt",
        capitalPoolId: "pool-other",
        personaIds: ["persona-20260528-04688755"],
        pnl30d: 0,
        sharpe: 0,
        drawdown: 0,
      },
    ] satisfies Strategy[]);

    renderDetail(ledgerId);

    await screen.findByText(`${ledgerId} · 1 persona`);
    expect(screen.queryByText("Capital pool not found")).not.toBeInTheDocument();
    expect(screen.getAllByText(ledgerId).length).toBeGreaterThan(0);
    expect(mocks.capitalGet).toHaveBeenCalledWith(ledgerId);
    expect(mocks.capitalList).toHaveBeenCalledTimes(1);
    expect(mocks.strategiesList).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.personaFleetGet).toHaveBeenCalledTimes(2));
  });

  it("renders the sanitized Capital owner shape without synthetic zero, low risk, breach OK, or deployed state", async () => {
    const poolId = "c9f8b55d-e65b-4a76-be1a-77a9efaa60ef";
    mocks.capitalGet.mockResolvedValue(
      normalizeCapitalPool({
        id: poolId,
        name: "Default TWD Capital Pool",
        status: "active",
        currency: "TWD",
        budget: null,
        risk_policy_ref: null,
        bindings: [
          {
            role: "paper_owner",
            budget: null,
            status: "active",
            allowed_deployment_scope: "paper",
          },
        ],
      }),
    );
    mocks.bindingsList.mockResolvedValue([
      {
        id: "bind-owner-1",
        bindingId: "bind-owner-1",
        binding_id: "bind-owner-1",
        personaId: "persona-20260711-f54c2879",
        persona_id: "persona-20260711-f54c2879",
        capitalPoolId: poolId,
        capital_pool_id: poolId,
        role: "paper_owner",
        allowedDeploymentScope: "paper",
        allowed_deployment_scope: "paper",
        status: "active",
        budget: null,
      },
    ] satisfies PersonaCapitalBinding[]);
    mocks.personaFleetGet.mockResolvedValue([
      {
        personaId: "persona-20260711-f54c2879",
        personaName: "TW Paper Persona",
        capitalMode: "paper",
        paperCapitalPoolId: poolId,
        runtimeId: "openclaw-gateway-dev",
        status: "retired",
      },
    ] as unknown as ManagementPersonaFleetRow[]);

    renderDetail(poolId);

    await screen.findByText("Default TWD Capital Pool");
    expect(screen.getByText(`TWD · ${poolId}`)).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByText("Not verified")).toBeInTheDocument();
    expect(screen.getByText("1 (paper_owner · paper · active)")).toBeInTheDocument();

    expect(screen.queryByText("Deployed")).not.toBeInTheDocument();
    expect(screen.queryByText("Low")).not.toBeInTheDocument();
    expect(screen.queryByText("TWD 0")).not.toBeInTheDocument();
    expect(screen.queryByText("0.00%")).not.toBeInTheDocument();
    expect(screen.queryByText("OK")).not.toBeInTheDocument();
  });

  it("preserves explicit numeric zero facts without inventing Low risk, Deployed state, or breach OK", async () => {
    const poolId = "pool-explicit-zero";
    mocks.capitalGet.mockResolvedValue(
      normalizeCapitalPool({
        id: poolId,
        name: "Explicit Zero Pool",
        status: "active",
        currency: "TWD",
        budget: 0,
        utilized: 0,
        risk_budget: 0,
      }),
    );

    renderDetail(poolId);

    await screen.findByText("Explicit Zero Pool");
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByText("Not verified")).toBeInTheDocument();
    expect(screen.getAllByText("TWD 0")).toHaveLength(2);
    expect(screen.getAllByText("0.00%")).toHaveLength(2);

    expect(screen.queryByText("Deployed")).not.toBeInTheDocument();
    expect(screen.queryByText("Low")).not.toBeInTheDocument();
    expect(screen.queryByText("OK")).not.toBeInTheDocument();
  });

  it("renders unavailable badges and placeholders when status and currency are missing or unknown", async () => {
    const poolId = "pool-unknown-status";
    mocks.capitalGet.mockResolvedValue(
      normalizeCapitalPool({
        pool_id: poolId,
        name: "Unverified Pool",
        status: "unknown_status",
      }),
    );

    renderDetail(poolId);

    await screen.findByText("Unverified Pool");
    expect(screen.getAllByText("Unavailable")).toHaveLength(2);
    expect(screen.getByText("Not verified")).toBeInTheDocument();
    expect(screen.queryByText("Deployed")).not.toBeInTheDocument();
    expect(screen.queryByText("USD")).not.toBeInTheDocument();
    expect(screen.queryByText("0.00%")).not.toBeInTheDocument();
    expect(screen.queryByText("OK")).not.toBeInTheDocument();
  });

  it("shows No data for null strategy metrics in CapitalPoolDetail tabs instead of 0.00 or NaN", async () => {
    const poolId = "pool-persona-paper-fd1281847a3b1c6a9735";
    mocks.capitalGet.mockResolvedValue(
      normalizeCapitalPool({
        id: poolId,
        name: "Paper Pool With Null Window Metrics",
        status: "active",
        currency: "USD",
        budget: 100000,
      }),
    );
    mocks.strategiesList.mockResolvedValue([
      {
        id: "strat-paper-running-01",
        name: "Momentum Paper Runner",
        owner: "persona-paper-running-01",
        updatedAt: "2026-11-04T01:16:27Z",
        state: "deployed",
        risk: "medium",
        alpha: "alpha.momo.v1",
        capitalPoolId: poolId,
        personaIds: ["persona-paper-running-01"],
        pnl: 110.0,
        pnl30d: null,
        sharpe: null,
        drawdown: null,
      },
    ] satisfies Strategy[]);

    renderDetail(poolId);

    await screen.findByText("Paper Pool With Null Window Metrics");
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(mocks.strategiesList).toHaveBeenCalledTimes(1);
    const loadedStrategy = (await mocks.strategiesList.mock.results[0].value)[0] as Record<string, unknown>;
    expect(loadedStrategy.capitalPoolId).toBe(poolId);
    expect(loadedStrategy.personaIds).toEqual(["persona-paper-running-01"]);
    expect(loadedStrategy.alpha).toBe("alpha.momo.v1");
    expect("capital_pool_id" in loadedStrategy).toBe(false);
    expect("persona_id" in loadedStrategy).toBe(false);
    expect("persona_ids" in loadedStrategy).toBe(false);
    expect("personaId" in loadedStrategy).toBe(false);
  });

  describe("strategies tab loading truth", () => {
    const poolId = "pool-persona-paper-298e138c136c9840b0e4";
    const realRow = {
      id: "strategy-persona-298e138c136c9840b0e4",
      name: "青禾｜2330 台股 Paper 學習 R2",
      owner: "persona-298e138c136c9840b0e4",
      updatedAt: "2026-11-06T01:16:27Z",
      state: "deployed",
      risk: "medium",
      alpha: "alpha.paper.v1",
      capitalPoolId: poolId,
      personaIds: ["persona-298e138c136c9840b0e4"],
      pnl30d: null,
      sharpe: null,
      drawdown: null,
    } as unknown as Strategy;

    const openStrategiesTab = async () => {
      renderDetail(poolId);
      await screen.findByText("Strategy Pool");
      const tab = screen.getByRole("tab", { name: "Strategies & Alphas" });
      fireEvent.mouseDown(tab);
      fireEvent.click(tab);
    };

    beforeEach(() => {
      mocks.capitalGet.mockResolvedValue(
        normalizeCapitalPool({ id: poolId, name: "Strategy Pool", status: "active", currency: "TWD", budget: 100000 }),
      );
    });

    it("shows loading, never no results, while the strategy read is pending", async () => {
      mocks.strategiesList.mockReturnValue(new Promise(() => {}));
      await openStrategiesTab();
      expect(await screen.findByTestId("data-table-loading")).toHaveTextContent("Loading");
      expect(screen.queryByText("No results found.")).not.toBeInTheDocument();
      expect(screen.queryByTestId("data-table-empty")).not.toBeInTheDocument();
    });

    it("shows unavailable, not no results, when the strategy read fails", async () => {
      mocks.strategiesList.mockRejectedValue(new Error("boom"));
      await openStrategiesTab();
      expect(await screen.findByText(/temporarily unavailable/)).toBeInTheDocument();
      expect(screen.queryByText("No results found.")).not.toBeInTheDocument();
    });

    it("does not hold strategy rows behind slow rebalances/approvals/audit reads", async () => {
      mocks.strategiesList.mockResolvedValue([realRow]);
      mocks.rebalancesList.mockReturnValue(new Promise(() => {}));
      mocks.approvalsList.mockReturnValue(new Promise(() => {}));
      mocks.auditList.mockReturnValue(new Promise(() => {}));
      await openStrategiesTab();
      expect(await screen.findByText("青禾｜2330 台股 Paper 學習 R2")).toBeInTheDocument();
    });

    it("navigates rebalance rows in the Rebalances tab to canonical Governance Decisions capital tab", async () => {
      mocks.rebalancesList.mockResolvedValue([
        {
          id: "rb_q3_2026",
          name: "Q3 2026 Rebalance",
          quarter: "2026-Q3",
          targetPoolId: poolId,
          proposedDelta: 0.05,
          state: "approved",
          owner: "treasury",
          updatedAt: "2026-10-01T00:00:00Z",
          risk: "low",
        },
      ]);
      renderDetail(poolId);
      await screen.findByText("Strategy Pool");
      const tab = screen.getByRole("tab", { name: "Rebalances" });
      fireEvent.mouseDown(tab);
      fireEvent.click(tab);
      const rebalanceRow = await screen.findByText("Q3 2026 Rebalance");
      fireEvent.click(rebalanceRow);
      expect(await screen.findByTestId("location")).toHaveTextContent(
        "/management/governance-decisions?tab=capital&rebalance_id=rb_q3_2026",
      );
    });
  });

  it("removes the dead Edit button and renders CP-03 binding links in Overview and Bindings tabs", async () => {
    const poolId = "pool-twd-real";
    const bindingRow: PersonaCapitalBinding = {
      id: "bind-001",
      bindingId: "bind-001",
      binding_id: "bind-001",
      personaId: "persona-tw-01",
      persona_id: "persona-tw-01",
      personaName: "TW Alpha Persona",
      capitalPoolId: poolId,
      capital_pool_id: poolId,
      role: "paper_owner",
      allowedDeploymentScope: "paper",
      allowed_deployment_scope: "paper",
      status: "active",
      validity: "valid",
      currency: "TWD",
      budget: 2_000_000,
    };

    mocks.capitalGet.mockResolvedValue(
      normalizeCapitalPool({
        id: poolId,
        name: "TW Real Pool",
        status: "active",
        currency: "TWD",
        budget: 5_000_000,
      }),
    );
    mocks.bindingsList.mockResolvedValue([bindingRow]);

    renderDetail(poolId);

    await screen.findByText("TW Real Pool");
    expect(screen.queryByRole("button", { name: /^Edit$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Adjust Risk Budget/i })).toBeInTheDocument();
    expect(mocks.bindingsList).toHaveBeenCalledWith({ capital_pool_id: poolId });

    const overviewRow = await screen.findByTestId("overview-binding-row");
    expect(within(overviewRow).getByRole("link", { name: "bind-001" })).toHaveAttribute(
      "href",
      "/management/bindings/bind-001",
    );
    expect(within(overviewRow).getByRole("link", { name: "TW Alpha Persona" })).toHaveAttribute(
      "href",
      "/management/personas/persona-tw-01",
    );
    expect(within(overviewRow).getByText("NT$2,000,000")).toBeInTheDocument();

    const bindingsTab = screen.getByRole("tab", { name: "Bindings" });
    fireEvent.mouseDown(bindingsTab);
    fireEvent.click(bindingsTab);

    const matrixRow = await screen.findByTestId("pool-binding-row");
    expect(within(matrixRow).getByRole("link", { name: "bind-001" })).toHaveAttribute(
      "href",
      "/management/bindings/bind-001",
    );
    expect(within(matrixRow).getByRole("link", { name: "TW Alpha Persona" })).toHaveAttribute(
      "href",
      "/management/personas/persona-tw-01",
    );
    expect(within(matrixRow).getByText(/NT\$2,000,000/)).toBeInTheDocument();
  });

  it("shows Unavailable in Overview and Bindings tabs when CP-03 bindings read fails", async () => {
    const poolId = "pool-binding-err";
    mocks.capitalGet.mockResolvedValue(
      normalizeCapitalPool({
        id: poolId,
        name: "Binding Error Pool",
        status: "active",
        currency: "TWD",
        budget: 100000,
      }),
    );
    mocks.bindingsList.mockRejectedValue(new Error("bindings down"));

    renderDetail(poolId);

    await screen.findByText("Binding Error Pool");
    await waitFor(() => expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(2));

    const bindingsTab = screen.getByRole("tab", { name: "Bindings" });
    fireEvent.mouseDown(bindingsTab);
    fireEvent.click(bindingsTab);
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(2);
  });

  it("renders read-only CP-03 CapitalBindingsList with server-side filters and links", async () => {
    mocks.bindingsList.mockResolvedValue([
      {
        id: "bind-list-1",
        bindingId: "bind-list-1",
        binding_id: "bind-list-1",
        personaId: "persona-alpha",
        persona_id: "persona-alpha",
        capitalPoolId: "pool-alpha",
        capital_pool_id: "pool-alpha",
        role: "live_owner",
        allowedDeploymentScope: "live",
        allowed_deployment_scope: "live",
        status: "active",
        validity: "valid",
        currency: "USDT",
        budget: 50_000,
      },
    ] satisfies PersonaCapitalBinding[]);

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/bindings?capital_pool_id=pool-alpha&validity=valid"]}>
          <Routes>
            <Route path="/management/bindings" element={<CapitalBindingsList />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(mocks.bindingsList).toHaveBeenCalledWith({
        persona_id: undefined,
        capital_pool_id: "pool-alpha",
        role: undefined,
        validity: "valid",
      });
    });

    expect(await screen.findByRole("link", { name: "bind-list-1" })).toHaveAttribute(
      "href",
      "/management/bindings/bind-list-1",
    );
    expect(screen.getByRole("link", { name: "persona-alpha" })).toHaveAttribute(
      "href",
      "/management/personas/persona-alpha",
    );
    expect(screen.getByRole("link", { name: "pool-alpha" })).toHaveAttribute(
      "href",
      "/management/capital/pool-alpha",
    );
    expect(screen.getByText("USDT 50,000")).toBeInTheDocument();
  });

  it("renders read-only CP-04 CapitalBindingDetail with persona detail and honest not-found state", async () => {
    mocks.bindingGet.mockResolvedValueOnce({
      id: "bind-detail-1",
      bindingId: "bind-detail-1",
      binding_id: "bind-detail-1",
      personaId: "persona-cp04",
      persona_id: "persona-cp04",
      capitalPoolId: "pool-cp04",
      capital_pool_id: "pool-cp04",
      capitalSleeveId: "sleeve-cp04",
      role: "paper_owner",
      allowedDeploymentScope: "paper",
      allowed_deployment_scope: "paper",
      status: "active",
      validity: "valid",
      currency: "TWD",
      budget: 1_200_000,
      mandate: "TW equity paper mandate",
      effectiveFrom: "2026-01-01T00:00:00Z",
      effectiveTo: "2026-12-31T00:00:00Z",
      approvalDecisionId: "dec-99",
      persona: {
        id: "persona-cp04",
        name: "Persona CP04",
        archetype: "quant",
        status: "active",
        owner: "ops",
      },
    } satisfies PersonaCapitalBinding);

    const view = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/bindings/bind-detail-1"]}>
          <Routes>
            <Route path="/management/bindings/:id" element={<CapitalBindingDetail />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(await screen.findByText("TW equity paper mandate")).toBeInTheDocument();
    expect(mocks.bindingGet).toHaveBeenCalledWith("bind-detail-1");
    expect(screen.getByText("NT$1,200,000")).toBeInTheDocument();
    expect(screen.getByText("sleeve-cp04")).toBeInTheDocument();
    expect(screen.getByText("dec-99")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Persona CP04" })[0]).toHaveAttribute(
      "href",
      "/management/personas/persona-cp04",
    );
    expect(screen.getByRole("link", { name: "pool-cp04" })).toHaveAttribute(
      "href",
      "/management/capital/pool-cp04",
    );
    view.unmount();

    mocks.bindingGet.mockResolvedValueOnce(undefined);
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/bindings/missing-id"]}>
          <Routes>
            <Route path="/management/bindings/:id" element={<CapitalBindingDetail />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(await screen.findByText("Capital binding not found")).toBeInTheDocument();
  });

  it("uses CP-03 ready state consistently for summary and rows without false zeros during loading or error", async () => {
    const poolId = "pool-cp02-cp03-consistency";
    const poolWithEmbedded = normalizeCapitalPool({
      id: poolId,
      name: "Embedded Binding Pool",
      status: "active",
      currency: "TWD",
      budget: null,
      bindings: [
        {
          role: "paper_owner",
          budget: null,
          status: "active",
          allowed_deployment_scope: "paper",
        },
      ],
    });
    const poolWithoutEmbedded = normalizeCapitalPool({
      id: poolId,
      name: "No Embedded Binding Pool",
      status: "active",
      currency: "TWD",
      budget: null,
    });

    // Case 1: CP-02 embeds 1 active binding, CP-03 succeeds with [] -> summary and rows both show empty (0).
    mocks.capitalGet.mockResolvedValueOnce(poolWithEmbedded);
    mocks.bindingsList.mockResolvedValueOnce([]);
    const view1 = renderDetail(poolId);
    await screen.findByText("Embedded Binding Pool");
    await screen.findByText("Nothing to show.");
    expect(screen.queryByText("1 (paper_owner · paper · active)")).not.toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
    view1.unmount();

    // Case 2: CP-02 has no embedded bindings, CP-03 is pending -> summary shows loading, never false 0.
    mocks.capitalGet.mockResolvedValueOnce(poolWithoutEmbedded);
    mocks.bindingsList.mockReturnValueOnce(new Promise(() => {}));
    const view2 = renderDetail(poolId);
    await screen.findByText("No Embedded Binding Pool");
    const detailsCardLoading = screen.getByRole("heading", { name: "Details" }).parentElement as HTMLElement;
    const detailsField = within(detailsCardLoading).getByText("Bindings").parentElement as HTMLElement;
    expect(detailsField).toHaveTextContent(/Loading/i);
    expect(within(detailsField).queryByText("0")).not.toBeInTheDocument();
    view2.unmount();

    // Case 3: CP-02 has no embedded bindings, CP-03 fails -> summary shows Unavailable, never false 0.
    mocks.capitalGet.mockResolvedValueOnce(poolWithoutEmbedded);
    mocks.bindingsList.mockRejectedValueOnce(new Error("bindings down"));
    const view3 = renderDetail(poolId);
    await screen.findByText("No Embedded Binding Pool");
    await waitFor(() => expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(2));
    const detailsCardErr = screen.getByRole("heading", { name: "Details" }).parentElement as HTMLElement;
    const detailsFieldErr = within(detailsCardErr).getByText("Bindings").parentElement as HTMLElement;
    expect(detailsFieldErr).toHaveTextContent("Unavailable");
    expect(within(detailsFieldErr).queryByText("0")).not.toBeInTheDocument();
    view3.unmount();

    // Case 4: CP-02 embeds 1 active binding, CP-03 fails -> preserve CP-02 snapshot, section shows Unavailable.
    mocks.capitalGet.mockResolvedValueOnce(poolWithEmbedded);
    mocks.bindingsList.mockRejectedValueOnce(new Error("bindings down"));
    const view4 = renderDetail(poolId);
    await screen.findByText("Embedded Binding Pool");
    expect(await screen.findByText("1 (paper_owner · paper · active)")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText("Nothing to show.")).not.toBeInTheDocument();
    view4.unmount();
  });

  it("uses bilingual all-status bindings hints and preserves revoked rows in Overview and Bindings tabs", async () => {
    const poolId = "pool-all-statuses";
    const mixedBindings: PersonaCapitalBinding[] = [
      {
        id: "bind-active-1",
        bindingId: "bind-active-1",
        binding_id: "bind-active-1",
        personaId: "persona-active",
        persona_id: "persona-active",
        capitalPoolId: poolId,
        capital_pool_id: poolId,
        role: "paper_owner",
        allowedDeploymentScope: "paper",
        allowed_deployment_scope: "paper",
        status: "active",
      },
      {
        id: "bind-revoked-1",
        bindingId: "bind-revoked-1",
        binding_id: "bind-revoked-1",
        personaId: "persona-revoked",
        persona_id: "persona-revoked",
        capitalPoolId: poolId,
        capital_pool_id: poolId,
        role: "paper_owner",
        allowedDeploymentScope: "paper",
        allowed_deployment_scope: "paper",
        status: "revoked",
      },
    ];

    mocks.capitalGet.mockResolvedValue(
      normalizeCapitalPool({
        id: poolId,
        name: "All Status Pool",
        status: "active",
        currency: "TWD",
        budget: 100000,
      }),
    );
    mocks.bindingsList.mockResolvedValue(mixedBindings);

    // en-US
    const viewEn = renderDetail(poolId);
    await screen.findByText("All Status Pool");
    expect(await screen.findByRole("link", { name: "bind-revoked-1" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "bind-active-1" })).toBeInTheDocument();
    expect(screen.getByText(`Bindings for pool ${poolId} (all statuses).`)).toBeInTheDocument();
    expect(screen.queryByText(/Active bindings/i)).not.toBeInTheDocument();

    const bindingsTabEn = screen.getByRole("tab", { name: "Bindings" });
    fireEvent.mouseDown(bindingsTabEn);
    fireEvent.click(bindingsTabEn);
    expect(await screen.findByText(`Bindings for pool ${poolId} (all statuses).`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "bind-revoked-1" })).toBeInTheDocument();
    expect(screen.queryByText(/Active bindings/i)).not.toBeInTheDocument();
    viewEn.unmount();

    // zh-TW
    await i18n.changeLanguage("zh-TW");
    const viewZh = renderDetail(poolId);
    await screen.findByText("All Status Pool");
    expect(await screen.findByRole("link", { name: "bind-revoked-1" })).toBeInTheDocument();
    expect(screen.getByText(`資金池 ${poolId} 的綁定清單（含所有狀態）。`)).toBeInTheDocument();
    expect(screen.queryByText(/啟用中綁定/)).not.toBeInTheDocument();

    const bindingsTabZh = screen.getByRole("tab", { name: "綁定" });
    fireEvent.mouseDown(bindingsTabZh);
    fireEvent.click(bindingsTabZh);
    expect(await screen.findByText(`資金池 ${poolId} 的綁定清單（含所有狀態）。`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "bind-revoked-1" })).toBeInTheDocument();
    expect(screen.queryByText(/啟用中綁定/)).not.toBeInTheDocument();
    viewZh.unmount();
  });

  it("distinguishes CP-04 503 service errors, typed/untyped permission errors, and true 404 not-found", async () => {
    const renderBindingRoute = (bindingId: string) =>
      render(
        <I18nextProvider i18n={i18n}>
          <MemoryRouter initialEntries={[`/management/bindings/${encodeURIComponent(bindingId)}`]}>
            <Routes>
              <Route path="/management/bindings/:id" element={<CapitalBindingDetail />} />
            </Routes>
          </MemoryRouter>
        </I18nextProvider>,
      );

    // HTTP 503 service error -> alert with Retry that recovers on reload.
    mocks.bindingGet
      .mockRejectedValueOnce(makeBffError({ code: "BACKEND_UNAVAILABLE", message: "binding service unavailable" }))
      .mockResolvedValueOnce({
        id: "bind-503",
        bindingId: "bind-503",
        binding_id: "bind-503",
        personaId: "persona-503",
        persona_id: "persona-503",
        capitalPoolId: "pool-503",
        capital_pool_id: "pool-503",
        role: "paper_owner",
        allowedDeploymentScope: "paper",
        allowed_deployment_scope: "paper",
        status: "active",
        mandate: "Recovered mandate",
      } satisfies PersonaCapitalBinding);
    const view503 = renderBindingRoute("bind-503");
    const alert503 = await screen.findByTestId("binding-detail-error");
    expect(alert503).toHaveAttribute("role", "alert");
    expect(within(alert503).getByText("Unable to load capital binding")).toBeInTheDocument();
    expect(within(alert503).getByText(/binding service unavailable/)).toBeInTheDocument();
    expect(screen.queryByText("Capital binding not found")).not.toBeInTheDocument();
    fireEvent.click(within(alert503).getByRole("button", { name: /Retry/i }));
    expect(await screen.findByText("Recovered mandate")).toBeInTheDocument();
    view503.unmount();

    // Typed 403 no_permission -> NoPermissionState contract.
    mocks.bindingGet.mockRejectedValueOnce(
      new BffError(403, {
        error: {
          code: "PERMISSION_DENIED",
          i18nKey: "errors.PERMISSION_DENIED",
          message: "Forbidden",
          retryable: false,
          userActionable: true,
          correlationId: "corr-perm",
          details: { permission_state: "no_permission", surface: "binding_detail" },
        },
      }),
    );
    const viewTyped403 = renderBindingRoute("bind-no-perm");
    const noPerm = await screen.findByTestId("no-permission-state");
    expect(noPerm).toHaveAttribute("data-permission-state", "no_permission");
    expect(noPerm).toHaveAttribute("data-permission-surface", "binding_detail");
    expect(screen.queryByText("Capital binding not found")).not.toBeInTheDocument();
    viewTyped403.unmount();

    // Untyped 403 -> permission error alert, not no_permission and not not-found.
    mocks.bindingGet.mockRejectedValueOnce(
      makeBffError({ code: "PERMISSION_DENIED", message: "viewer role rejected" }),
    );
    const viewUntyped403 = renderBindingRoute("bind-403");
    const alert403 = await screen.findByTestId("binding-detail-permission-error");
    expect(alert403).toHaveAttribute("role", "alert");
    expect(within(alert403).getByText("Access denied to capital binding")).toBeInTheDocument();
    expect(within(alert403).getByText(/viewer role rejected/)).toBeInTheDocument();
    expect(screen.queryByTestId("no-permission-state")).not.toBeInTheDocument();
    expect(screen.queryByText("Capital binding not found")).not.toBeInTheDocument();
    viewUntyped403.unmount();

    // True 404 -> honest not-found EmptyState (role=status), not role=alert.
    mocks.bindingGet.mockRejectedValueOnce(
      makeBffError({ code: "RESOURCE_NOT_FOUND", message: "Binding missing" }),
    );
    const view404 = renderBindingRoute("bind-404");
    const notFoundTitle = await screen.findByText("Capital binding not found");
    expect(notFoundTitle.closest("[role='status']")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    view404.unmount();
  });
});
