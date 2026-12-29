import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import i18n from "@/i18n";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import { DeploymentDetail } from "./DeploymentDetail";
import { DeploymentsList } from "./Lists";
import deploymentsFixture from "@/lib/bff-v1/__tests__/fixtures/hosted-20261020/deployments.json";

void i18n.changeLanguage("en-US");

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location">{loc.pathname}{loc.search}</output>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Deployments list & detail BFF contract alignment", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    liveStatus._reset();
  });

  it("navigates to /management/deployments/:plan_id instead of artifact_id when clicking a deployment list row", async () => {
    // Serve the captured first page once; follow-up page_token reads get a terminal empty page
    // (a real server never repeats the same token, and repeated tokens now fail closed).
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      return new URL(url, "http://localhost").searchParams.get("page_token")
        ? jsonResponse({ data: [], page_info: { next_page_token: null, total: 0 } })
        : jsonResponse(deploymentsFixture);
    });

    render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <MemoryRouter initialEntries={["/management/deployments"]}>
            <Routes>
              <Route path="/management/deployments" element={<DeploymentsList />} />
              <Route path="/management/deployments/:id" element={<LocationProbe />} />
            </Routes>
          </MemoryRouter>
        </TooltipProvider>
      </I18nextProvider>,
    );

    const rowOwner = (await screen.findAllByText("control-plane-bff"))[0];
    fireEvent.click(rowOwner);

    expect(await screen.findByTestId("location")).toHaveTextContent(
      "/management/deployments/plan-persona-paper-3623d82dbfb3d31f75d8",
    );
  });

  it("renders a not-found EmptyState when GET /bff/deployments/:id returns 404 instead of staying on loading", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/bff/deployments/")) {
        return jsonResponse({ detail: "Deployment not found" }, 404);
      }
      return jsonResponse({ data: [], items: [] }, 200);
    });

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/deployments/artifact-persona-paper-3623d82dbfb3d31f75d8"]}>
          <Routes>
            <Route path="/management/deployments/:id" element={<DeploymentDetail />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(await screen.findByText("Deployment Not Found")).toBeInTheDocument();
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
  });

  it("renders Could Not Load Deployment when GET /bff/deployments/:id returns 500 instead of not-found or loading", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/bff/deployments/")) {
        return jsonResponse({ detail: "Deployment service unavailable" }, 500);
      }
      return jsonResponse({ data: [], items: [] }, 200);
    });

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/deployments/dep-500"]}>
          <Routes>
            <Route path="/management/deployments/:id" element={<DeploymentDetail />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(await screen.findByText("Could Not Load Deployment")).toBeInTheDocument();
    expect(screen.getByText(/Failed to load Deployment detail for ID dep-500: HTTP 500/)).toBeInTheDocument();
    expect(screen.queryByText("Deployment Not Found")).not.toBeInTheDocument();
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
  });
});

describe("Deployment detail read-only inspection views", () => {
  const ok = { status: "ok" };
  const plan = {
    plan_id: "plan-dp-001",
    artifact_id: "artifact-abc123",
    artifact_version: "1.0.0",
    target_stage: "paper",
    stage_truth: { binding: { runtime_id: "runtime-042" } },
  };
  const diff = (surface: string, allowedActions = { canProceedToApproval: true, canEscalateDiff: false }) => ({
    plan_id: "plan-dp-001",
    previous_plan_id: "plan-dp-000",
    first_deployment: false,
    changes: [{ field_path: "parameters.max_drawdown", previous_value: "0.08", current_value: "0.10", risk_tier: "medium" }],
    change_summary: { total_changes: 1 },
    allowedActions,
    meta: { surfaces: { deployment_diff: { status: surface }, allowedActions: ok } },
  });
  const review = ({ stale = false, surface = "ok" } = {}) => ({
    rollback_id: "rollback-rb-001",
    target_plan_id: "plan-dp-000",
    trigger_reason: "max_drawdown breached",
    position_impact: [{ binding_id: "binding-003", position_impact_summary: null, position_data_stale: stale }],
    allowedActions: { canApproveRollback: true, canRejectRollback: true },
    meta: { surfaces: { rollback_review: { status: surface }, position_data: ok } },
  });

  beforeEach(() => {
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    liveStatus._reset();
  });

  function mount(responses: { diff?: Response; review?: unknown }, search = "") {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const { pathname } = new URL(String(input), "http://localhost");
      if (pathname === "/bff/deployments/plan-dp-001") return jsonResponse({ data: plan });
      if (pathname === "/api/v1/operator/deployment-diff/plan-dp-001") return responses.diff ?? jsonResponse(diff("ok"));
      if (pathname === "/api/v1/runtimes/runtime-042/rollbacks") return jsonResponse({ data: [{ id: "rollback-rb-001" }], meta: {} });
      if (pathname === "/api/v1/operator/rollback-review/rollback-rb-002") {
        return jsonResponse({ ...review(), rollback_id: "rollback-rb-002", trigger_reason: "second trigger", allowedActions: { canApproveRollback: false } });
      }
      if (pathname === "/api/v1/operator/rollback-review/rollback-rb-001") return jsonResponse(responses.review ?? review());
      return jsonResponse({ data: [], items: [] });
    });
    render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <MemoryRouter initialEntries={[`/management/deployments/plan-dp-001${search}`]}>
            <Link to="?rollback=rollback-rb-001">link-001</Link>
            <Link to="?rollback=rollback-rb-002">link-002</Link>
            <Routes>
              <Route path="/management/deployments/:id" element={<DeploymentDetail />} />
              <Route path="/management/approvals" element={<LocationProbe />} />
            </Routes>
          </MemoryRouter>
        </TooltipProvider>
      </I18nextProvider>,
    );
    return fetchSpy;
  }

  const openTab = async (name: string) => fireEvent.mouseDown(await screen.findByRole("tab", { name }), { button: 0 });
  const approvalCta = () => screen.findByRole("button", { name: "Go to approvals" });
  const writes = (spy: ReturnType<typeof mount>) =>
    spy.mock.calls.filter(([, init]) => (init?.method ?? "GET").toUpperCase() !== "GET");

  it("shows the version diff with backend allowedActions and only navigates to approvals", async () => {
    const spy = mount({});
    await openTab("Version diff");

    expect(await screen.findByText("parameters.max_drawdown")).toBeInTheDocument();
    expect(screen.getByText("canProceedToApproval").parentElement).toHaveTextContent(/Allowed$/);
    expect(screen.getByText("canEscalateDiff").parentElement).toHaveTextContent("Not allowed");
    expect(screen.queryByTestId("deployment-diff-degraded")).not.toBeInTheDocument();
    const cta = await approvalCta();
    expect(cta).toBeEnabled();
    fireEvent.click(cta);
    expect(await screen.findByTestId("location")).toHaveTextContent("/management/approvals");
    expect(writes(spy)).toHaveLength(0);
  });

  it("keeps the diff table with a warning and disables approval when the diff surface is degraded", async () => {
    mount({ diff: jsonResponse(diff("degraded")) });
    await openTab("Version diff");

    expect(await screen.findByTestId("deployment-diff-degraded")).toBeInTheDocument();
    expect(screen.getByText("parameters.max_drawdown")).toBeInTheDocument();
    expect(await approvalCta()).toBeDisabled();
  });

  it("replaces the diff table with a message when the diff surface is unavailable", async () => {
    mount({ diff: jsonResponse(diff("unavailable")) });
    await openTab("Version diff");

    expect(await screen.findByTestId("deployment-diff-unavailable")).toBeInTheDocument();
    expect(screen.queryByText("parameters.max_drawdown")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(await approvalCta()).toBeDisabled();
  });

  it("follows ?rollback= changes on the same deployment without keeping the previous review", async () => {
    const spy = mount({}, "?rollback=rollback-rb-001");
    expect(await screen.findByText("max_drawdown breached")).toBeInTheDocument();
    expect(await approvalCta()).toBeEnabled();
    await openTab("Overview");

    fireEvent.click(screen.getByText("link-002"));

    expect(screen.queryByText("max_drawdown breached")).not.toBeInTheDocument();
    expect(await screen.findByText("second trigger")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Rollback review" })).toHaveAttribute("aria-selected", "true");
    expect(await approvalCta()).toBeDisabled();
    expect(spy.mock.calls.some(([input]) => String(input).endsWith("/rollback-review/rollback-rb-002"))).toBe(true);
  });

  it("resyncs to the linked rollback when the same link is followed after a manual pick", async () => {
    mount({}, "?rollback=rollback-rb-001");
    expect(await screen.findByText("max_drawdown breached")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Rollback ID" }), { target: { value: "rollback-rb-002" } });
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(await screen.findByText("second trigger")).toBeInTheDocument();

    fireEvent.click(screen.getByText("link-001"));

    expect(await screen.findByText("max_drawdown breached")).toBeInTheDocument();
    expect(screen.queryByText("second trigger")).not.toBeInTheDocument();
  });

  it.each(["degraded", "unavailable"])("marks every position impact row when position_data is %s", async (surface) => {
    const row = (binding_id: string, position_impact_summary: string | null, position_data_stale: boolean) =>
      ({ binding_id, position_impact_summary, position_data_stale });
    mount({
      review: {
        ...review(),
        position_impact: [row("binding-001", "long 4% closes", false), row("binding-002", "position neutral", false), row("binding-003", null, true)],
        meta: { surfaces: { rollback_review: ok, position_data: { status: surface } } },
      },
    }, "?rollback=rollback-rb-001");

    const rowOf = async (id: string) => (await screen.findByText(id, { selector: "td span" })).closest("tr");
    expect(await rowOf("binding-001")).toHaveTextContent("May be out of date");
    expect(await rowOf("binding-002")).toHaveTextContent("May be out of date");
    expect(await rowOf("binding-003")).toHaveTextContent("Position data is stale; no current impact summary.");
    expect(await rowOf("binding-003")).toHaveTextContent("Stale");
    expect(await approvalCta()).toBeDisabled();
  });

  it("disables approval when the backend does not allow it", async () => {
    mount({ diff: jsonResponse(diff("ok", { canProceedToApproval: false, canEscalateDiff: true })) });
    await openTab("Version diff");

    expect(await approvalCta()).toBeDisabled();
  });

  it("shows a failed diff read as an error, not as an empty diff", async () => {
    mount({ diff: jsonResponse({ detail: "Deployment diff not found" }, 404) });
    await openTab("Version diff");

    expect(await screen.findByTestId("section-read-error")).toBeInTheDocument();
    expect(screen.queryByText("No changes reported.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Go to approvals" })).not.toBeInTheDocument();
  });

  it("loads a rollback review picked from the runtime's rollback records", async () => {
    const spy = mount({});
    await openTab("Rollback review");
    fireEvent.click(await screen.findByRole("button", { name: "rollback-rb-001" }));

    expect(await screen.findByText("max_drawdown breached")).toBeInTheDocument();
    expect(await approvalCta()).toBeEnabled();
    expect(screen.queryByTestId("rollback-review-stale-positions")).not.toBeInTheDocument();
    expect(writes(spy)).toHaveLength(0);
  });

  it("warns about stale positions and disables approval for a linked rollback id", async () => {
    mount({ review: review({ stale: true }) }, "?rollback=rollback-rb-001");

    expect(await screen.findByTestId("rollback-review-stale-positions")).toBeInTheDocument();
    expect(await approvalCta()).toBeDisabled();
  });

  it("warns and disables approval when the rollback review surface is unavailable", async () => {
    mount({ review: review({ surface: "unavailable" }) }, "?rollback=rollback-rb-001");

    expect(await screen.findByTestId("rollback-review-degraded")).toBeInTheDocument();
    expect(await approvalCta()).toBeDisabled();
  });
});
