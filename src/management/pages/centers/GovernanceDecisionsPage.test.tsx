import { fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import i18n from "@/i18n";
import { GovernanceDecisionsPage } from "./GovernanceDecisionsPage";
import type { HumanInboxItem } from "@/lib/v5/management/humanInbox";
import { deriveGovernanceDecisionState } from "./governanceDecisionState";

const mocks = vi.hoisted(() => ({
  useV5Live: vi.fn(),
  useLiveListV1: vi.fn(),
}));

vi.mock("@/management/pages/v5/useV5Live", () => ({
  useV5Live: mocks.useV5Live,
}));

vi.mock("@/lib/bff-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1")>();
  return {
    ...actual,
    useLiveListV1: mocks.useLiveListV1,
  };
});

void i18n.changeLanguage("en-US");

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location">{loc.pathname}{loc.search}</output>;
}

function renderPage(initialEntry: string) {
  return render(
    <I18nextProvider i18n={i18n}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route
              path="/management/governance-decisions"
              element={(
                <>
                  <GovernanceDecisionsPage />
                  <LocationProbe />
                </>
              )}
            />
            <Route path="/management/capital/:id" element={<LocationProbe />} />
            <Route path="/management/rankings" element={<LocationProbe />} />
            <Route path="/management/human-inbox/:id" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </I18nextProvider>,
  );
}

const inboxItemBase: HumanInboxItem = {
  id: "ranking_recommendation:persona-canary-alpha",
  kind: "ranking_recommendation",
  title: "Increase canary allocation — Canary Alpha",
  summary: "Rolling league score crossed the canary_to_live threshold.",
  requiredRole: "risk_owner",
  consequenceIfApproved: "", consequenceIfRejected: "", consequenceIfIgnored: "",
  canDecide: true, canProceed: true,
  status: "review",
  detailHref: "/management/human-inbox/ranking_recommendation%3Apersona-canary-alpha",
  links: { manageHref: "/management/human-inbox/ranking_recommendation%3Apersona-canary-alpha" },
};

// FE-GOV-DECISIONS-DROP-RECS-20261201: the recommendations tab was removed
// (operator decision 2026-12-01). Its queue/no-mutation/empty-state tests are
// replaced by tab-set and redirect tests; the no-mutation and honest-empty
// guarantees still apply to the capital queue and are asserted below.
describe("Governance Decisions — tabs and retired recommendations links", () => {
  beforeEach(() => {
    mocks.useV5Live.mockReset();
    mocks.useLiveListV1.mockReset();
    mocks.useLiveListV1.mockReturnValue({ items: [], pending: 0, refresh: vi.fn(), meta: {} });
    mocks.useV5Live.mockReturnValue({ data: [], loading: false, refresh: vi.fn() });
  });

  it("renders only the capital and policy tabs, with capital as the default", () => {
    renderPage("/management/governance-decisions");

    expect(screen.getByRole("heading", { name: "Governance Decisions" })).toBeInTheDocument();
    expect(screen.getByText("Capital proposals and ranking policy.")).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Capital", "Policy"]);
    expect(screen.getByRole("tab", { name: "Capital" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Capital & access decisions")).toBeInTheDocument();
    expect(screen.queryByText(/Recommendations/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open Rankings Center/ })).not.toBeInTheDocument();
  });

  it("redirects ?tab=recommendations to the Rankings Center quarterly tab and keeps the persona filter", () => {
    renderPage("/management/governance-decisions?tab=recommendations&persona=persona-6507750312870d03a241");

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/management/rankings?tab=quarterly&persona=persona-6507750312870d03a241",
    );
    expect(screen.queryByRole("heading", { name: "Governance Decisions" })).not.toBeInTheDocument();
  });

  it("redirects ?tab=recommendations&item=<id> to that approval's Human Inbox detail", () => {
    renderPage("/management/governance-decisions?tab=recommendations&item=dec-q4-persona-6507750312870d03a241");

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/management/human-inbox/approval%3Adec-q4-persona-6507750312870d03a241",
    );
  });
});

describe("Governance Decisions — capital queue", () => {
  beforeEach(() => {
    mocks.useV5Live.mockReset();
    mocks.useLiveListV1.mockReset();
    mocks.useLiveListV1.mockReturnValue({ items: [], pending: 0, refresh: vi.fn(), meta: {} });
  });

  it("keeps broker disconnect and sentinel containment items visible after the legacy route redirect", () => {
    const containmentItems: HumanInboxItem[] = [
      {
        ...inboxItemBase,
        id: "broker_disconnect:kraken",
        kind: "broker_disconnect",
        title: "Kraken disconnected",
      },
      {
        ...inboxItemBase,
        id: "sentinel:drawdown",
        kind: "sentinel",
        title: "Drawdown sentinel fired",
      },
    ];
    mocks.useV5Live.mockReturnValue({ data: containmentItems, loading: false, refresh: vi.fn() });

    renderPage("/management/governance-decisions?tab=capital");

    expect(screen.getByText("Kraken disconnected")).toBeInTheDocument();
    expect(screen.getByText("Drawdown sentinel fired")).toBeInTheDocument();
  });

  it("never renders a mutating control on the capital queue and shows an honest empty state", () => {
    mocks.useV5Live.mockReturnValue({ data: [], loading: false, refresh: vi.fn() });

    renderPage("/management/governance-decisions?tab=capital");

    expect(
      screen.queryByRole("button", { name: /approve|reject|apply|promote|increase|rebalance/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/cannot approve, reject, or apply anything itself/i)).toBeInTheDocument();
    expect(screen.getByText("No active governance decisions in this queue.")).toBeInTheDocument();
  });

  it("renders formal, paper, and archived capital pool scopes with counts, auto-switches on capital_id focus, and opens /management/capital/:id on row click", () => {
    mocks.useV5Live.mockReturnValue({ data: [], loading: false, refresh: vi.fn() });
    const paperPool = {
      id: "hosted-all12-h12-claude-20261027-4923-pool",
      poolId: "hosted-all12-h12-claude-20261027-4923-pool",
      name: "persona-strat-hosted-all12-h12-claude-20261027-4923-src-106b4057d07a paper pool",
      owner: "tenant-dev",
      status: "active",
      state: undefined,
      risk: undefined,
      currency: "TWD",
      allocated: 0,
      utilized: 0,
      riskBudget: 0,
      updatedAt: "2026-11-01T08:41:17Z",
      capitalScope: "paper",
      reportedFields: {
        currency: true,
        allocated: false,
        utilized: false,
        riskBudget: false,
        risk: false,
      },
    };
    const archivedPool = {
      ...paperPool,
      id: "hosted-all12-archived-pool",
      poolId: "hosted-all12-archived-pool",
      name: "persona-strat-hosted-all12-archived paper pool",
      status: "archived",
      state: "retired" as const,
    };

    mocks.useLiveListV1.mockImplementation((_loader: unknown, liveKinds?: string[]) => {
      if (liveKinds?.includes("CapitalPool")) {
        return {
          items: [paperPool, archivedPool],
          pending: 0,
          refresh: vi.fn(),
          meta: {},
        };
      }
      return { items: [], pending: 0, refresh: vi.fn(), meta: {} };
    });

    renderPage(
      "/management/governance-decisions?tab=capital&capital_id=hosted-all12-h12-claude-20261027-4923-pool",
    );

    expect(screen.getByRole("button", { name: "Formal (0)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Paper (1)" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Archived (1)" })).toHaveAttribute("aria-pressed", "false");

    const rowText = screen.getByText(
      "persona-strat-hosted-all12-h12-claude-20261027-4923-src-106b4057d07a paper pool",
    );
    expect(rowText).toBeInTheDocument();

    fireEvent.click(rowText);
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/management/capital/hosted-all12-h12-claude-20261027-4923-pool",
    );
  });
});

describe("deriveGovernanceDecisionState", () => {
  it("derives blocked from canProceed/blockingReasons regardless of status", () => {
    expect(deriveGovernanceDecisionState({ status: "review", canProceed: false, blockingReasons: ["missing evidence"] }))
      .toBe("blocked");
  });

  it("maps known BFF status strings onto the governance vocabulary", () => {
    expect(deriveGovernanceDecisionState({ status: "approved", canProceed: true })).toBe("approval");
    expect(deriveGovernanceDecisionState({ status: "rejected", canProceed: true })).toBe("rejection");
    expect(deriveGovernanceDecisionState({ status: "expired", canProceed: true })).toBe("expiry");
    expect(deriveGovernanceDecisionState({ status: "deployed", canProceed: true })).toBe("applied");
    expect(deriveGovernanceDecisionState({ status: "superseded", canProceed: true })).toBe("superseded");
  });

  it("never invents a state the item did not report — unrecognized status falls back to review, not applied", () => {
    expect(deriveGovernanceDecisionState({ status: "some_future_bff_status", canProceed: true })).toBe("review");
  });
});
