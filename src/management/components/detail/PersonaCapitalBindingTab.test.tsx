import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { bffV1, type PersonaCapitalBinding } from "@/lib/bff-v1";
import { PersonaCapitalBindingTab } from "./PersonaCapitalBindingTab";

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}{location.search}</output>;
}

describe("PersonaCapitalBindingTab", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("queries CP-03 directly by persona_id, preserves bindings without strategies, and formats currency truthfully", async () => {
    const bindings: PersonaCapitalBinding[] = [
      {
        id: "bind-twd-no-strat",
        bindingId: "bind-twd-no-strat",
        binding_id: "bind-twd-no-strat",
        personaId: "persona-be19a1fac471247f2b2a",
        persona_id: "persona-be19a1fac471247f2b2a",
        capitalPoolId: "pool-persona-paper-298e138c136c9840b0e4",
        capital_pool_id: "pool-persona-paper-298e138c136c9840b0e4",
        capitalPoolName: "Paper Pool TWD",
        role: "paper_owner",
        allowedDeploymentScope: "paper",
        allowed_deployment_scope: "paper",
        status: "active",
        currency: "TWD",
        budget: 2_500_000,
      },
      {
        id: "bind-no-currency",
        bindingId: "bind-no-currency",
        binding_id: "bind-no-currency",
        personaId: "persona-be19a1fac471247f2b2a",
        persona_id: "persona-be19a1fac471247f2b2a",
        capitalPoolId: "pool-no-ccy",
        capital_pool_id: "pool-no-ccy",
        role: "advisor",
        allowedDeploymentScope: "none",
        allowed_deployment_scope: "none",
        status: "active",
        budget: 100_000,
      },
      {
        id: "bind-usdt",
        bindingId: "bind-usdt",
        binding_id: "bind-usdt",
        personaId: "persona-be19a1fac471247f2b2a",
        persona_id: "persona-be19a1fac471247f2b2a",
        capitalPoolId: "pool-usdt",
        capital_pool_id: "pool-usdt",
        role: "live_owner",
        allowedDeploymentScope: "live",
        allowed_deployment_scope: "live",
        status: "pending",
        currency: "USDT",
        budget: 50_000,
      },
    ];

    const listBindingsSpy = vi.spyOn(bffV1.capitalPools, "listBindings").mockResolvedValue(bindings);
    const poolsSpy = vi.spyOn(bffV1.capitalPools, "list");
    const stratSpy = vi.spyOn(bffV1.strategies, "listForPersona");

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/personas/persona-be19a1fac471247f2b2a"]}>
          <Routes>
            <Route
              path="/management/personas/:id"
              element={<PersonaCapitalBindingTab personaId="persona-be19a1fac471247f2b2a" />}
            />
            <Route path="/management/bindings/:id" element={<LocationDisplay />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(listBindingsSpy).toHaveBeenCalledWith({ persona_id: "persona-be19a1fac471247f2b2a" });
    });
    expect(poolsSpy).not.toHaveBeenCalled();
    expect(stratSpy).not.toHaveBeenCalled();

    expect(await screen.findByRole("link", { name: "bind-twd-no-strat" })).toHaveAttribute(
      "href",
      "/management/bindings/bind-twd-no-strat",
    );
    expect(screen.getByRole("link", { name: "Paper Pool TWD" })).toHaveAttribute(
      "href",
      "/management/capital/pool-persona-paper-298e138c136c9840b0e4",
    );
    expect(screen.getByRole("link", { name: "View all bindings" })).toHaveAttribute(
      "href",
      "/management/bindings?persona_id=persona-be19a1fac471247f2b2a",
    );
    expect(screen.getByText("NT$2,500,000")).toBeInTheDocument();
    expect(screen.getByText("100,000")).toBeInTheDocument();
    expect(screen.getByText("USDT 50,000")).toBeInTheDocument();
    expect(screen.queryByText(/\$2\.5M/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\$100,000/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "bind-twd-no-strat" }));
    expect(await screen.findByTestId("location")).toHaveTextContent("/management/bindings/bind-twd-no-strat");
  });

  it("renders No data when budget and currency are missing", async () => {
    vi.spyOn(bffV1.capitalPools, "listBindings").mockResolvedValue([
      {
        id: "bind-null-budget",
        bindingId: "bind-null-budget",
        binding_id: "bind-null-budget",
        personaId: "persona-x",
        persona_id: "persona-x",
        capitalPoolId: "pool-x",
        capital_pool_id: "pool-x",
        role: "paper_owner",
        allowedDeploymentScope: "paper",
        allowed_deployment_scope: "paper",
        status: "active",
        budget: null,
      },
    ]);

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <PersonaCapitalBindingTab personaId="persona-x" />
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(await screen.findByRole("link", { name: "bind-null-budget" })).toBeInTheDocument();
    expect(screen.getAllByText("No data").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/\$/i)).not.toBeInTheDocument();
  });

  it("renders Unavailable instead of No results found when CP-03 bindings read fails", async () => {
    vi.spyOn(bffV1.capitalPools, "listBindings").mockRejectedValue(new Error("bindings unavailable"));

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <PersonaCapitalBindingTab personaId="persona-be19a1fac471247f2b2a" />
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(await screen.findByText("Unavailable")).toBeInTheDocument();
    expect(screen.queryByText(/No results found/i)).not.toBeInTheDocument();
  });
});
