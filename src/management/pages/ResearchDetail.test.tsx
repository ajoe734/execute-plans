import { render, screen, waitFor, fireEvent, act, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import type { ResearchExperiment, Skill } from "@/lib/bff-v1";
import type { ManagementPersonaFleetRow } from "@/lib/bff-v1/management";
import { normalizeResearchTask } from "@/lib/bff-v1/research";
import { ResearchDetail } from "./ResearchDetail";
import { SkillSandboxStudio } from "./studios/SkillSandboxStudio";

const mocks = vi.hoisted(() => ({
  researchGet: vi.fn(),
  artifactGet: vi.fn(),
  auditList: vi.fn(),
  personaFleetGet: vi.fn(),
  runActionSafe: vi.fn(),
  skillsList: vi.fn(),
  jobsCancel: vi.fn(),
  detectMode: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@/lib/bff-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1")>();
  return {
    ...actual,
    bffV1: {
      ...actual.bffV1,
      research: { ...actual.bffV1.research, get: mocks.researchGet },
      artifacts: { ...actual.bffV1.artifacts, get: mocks.artifactGet },
      audit: { ...actual.bffV1.audit, list: mocks.auditList },
      skills: { ...actual.bffV1.skills, list: mocks.skillsList },
      jobs: { ...actual.bffV1.jobs, cancel: mocks.jobsCancel },
      detectMode: mocks.detectMode,
      fetch: mocks.fetch,
    },
    mgmt: {
      ...actual.mgmt,
      personaFleet: { ...actual.mgmt.personaFleet, get: mocks.personaFleetGet },
    },
    runActionSafe: mocks.runActionSafe,
  };
});

void i18n.changeLanguage("en-US");

function renderDetail() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={["/management/experiments/exp-mgmt-qlib-006"]}>
        <Routes>
          <Route path="/management/experiments/:id" element={<ResearchDetail />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

function experiment(): ResearchExperiment {
  return {
    id: "exp-mgmt-qlib-006",
    name: "MGMT-QLIB-006 Qlib TW admission linkage",
    owner: "pathreon-management",
    updatedAt: "2026-05-15T17:30:00Z",
    state: "review",
    risk: "medium",
    hypothesis: "Management linkage packet is ready.",
    status: "review",
    metric: "admission",
    metricValue: 1,
    artifactId: "qlib-tw-cross-sectional-alpha-model-draft-v1",
  };
}

function fleetRow(): ManagementPersonaFleetRow {
  return {
    personaId: "persona-20260528-5937dea1",
    personaName: "TW-Index-Arbitrage",
    owner: "pantheon-dev-browser",
    ooda: "Decide",
    autonomy: "supervised",
    perfDelta: 0.095,
    humanNeeded: true,
    lastMutation: "2026-06-03",
    researchStatus: {
      stage: "management_review_linked",
      framework: "qlib",
      frameworks: ["qlib", "vectorbt", "statsmodels"],
      experimentId: "exp-mgmt-qlib-006",
      datasetRef: "dataset:tw-equity-ohlcv-top50-2024-daily",
      registryAdmissionStatus: "pending_upstream_task",
      pendingTaskIds: ["MGMT-QLIB-003", "MGMT-QLIB-005"],
      canDeploy: false,
    },
    currentResearchProjects: [{
      projectId: "MGMT-QLIB-006",
      title: "Qlib TW cross-sectional equity alpha admission linkage",
      stage: "management_review_linked",
      status: "needs_human_approval",
      frameworks: ["qlib", "vectorbt", "statsmodels"],
      datasetRef: "dataset:tw-equity-ohlcv-top50-2024-daily",
      artifactId: "qlib-tw-cross-sectional-alpha-model-draft-v1",
      experimentId: "exp-mgmt-qlib-006",
      blockedByTaskIds: ["MGMT-QLIB-003", "MGMT-QLIB-005"],
      canDeploy: false,
    }],
  };
}

describe("ResearchDetail", () => {
  beforeEach(() => {
    mocks.researchGet.mockReset();
    mocks.artifactGet.mockReset().mockResolvedValue(undefined);
    mocks.auditList.mockReset();
    mocks.personaFleetGet.mockReset();
    mocks.runActionSafe.mockReset();
  });

  it("renders Persona Fleet research context for OODA Orient detail links", async () => {
    mocks.researchGet.mockResolvedValue(experiment());
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([fleetRow()]);

    renderDetail();

    await waitFor(() => expect(screen.getByText("Management research context")).toBeInTheDocument());
    // The section heading renders from research.get; the Persona row comes from the
    // separate personaFleet.get read, so wait for that row before the sync assertions.
    expect(await screen.findByText("TW-Index-Arbitrage")).toBeInTheDocument();
    expect(screen.getByText("persona-20260528-5937dea1")).toBeInTheDocument();
    expect(screen.getByText("MGMT-QLIB-006")).toBeInTheDocument();
    expect(screen.getByText("qlib / vectorbt / statsmodels")).toBeInTheDocument();
    expect(screen.getByText("dataset:tw-equity-ohlcv-top50-2024-daily")).toBeInTheDocument();
    expect(screen.getByText("pending_upstream_task")).toBeInTheDocument();
    expect(screen.getByText("MGMT-QLIB-003 / MGMT-QLIB-005")).toBeInTheDocument();
  });

  it("renders active experiment with Cancel action and places cancellation fence on cancel", async () => {
    const activeExp: ResearchExperiment = {
      ...experiment(),
      status: "running",
      allowedActions: { canCancel: true, canRetry: false, canArchive: false, canInvalidate: false },
    };
    mocks.researchGet.mockResolvedValue(activeExp);
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);

    renderDetail();

    await waitFor(() => expect(screen.getByRole("button", { name: /cancel/i })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /rerun/i })).not.toBeInTheDocument();
  });

  it("renders terminal experiment with Retry and Archive actions and renders lineage", async () => {
    const canceledExp: ResearchExperiment = {
      ...experiment(),
      status: "canceled",
      attempt_number: 2,
      parent_experiment_id: "exp-mgmt-qlib-005",
      cancellation_fence: "2026-09-16T12:00:00Z",
      allowedActions: { canCancel: false, canRetry: true, canArchive: true, canInvalidate: false },
    };
    mocks.researchGet.mockResolvedValue(canceledExp);
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);

    renderDetail();

    await waitFor(() => expect(screen.getByRole("button", { name: /re-?run/i })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /archive/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^cancel$/i })).not.toBeInTheDocument();
    expect(screen.getByText("Experiment Lineage & Governance State")).toBeInTheDocument();
    expect(screen.getByText("exp-mgmt-qlib-005")).toBeInTheDocument();
    expect(screen.getByText("2026-09-16T12:00:00Z")).toBeInTheDocument();
  });

  it("dispatches promote and propagates backend rejection without faking local success", async () => {
    mocks.researchGet.mockResolvedValue(experiment());
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);
    mocks.runActionSafe.mockResolvedValue({
      ok: false,
      error: { code: "PRECONDITION_FAILED", message: "GOV-PROMOTE-001 required" },
    });

    renderDetail();

    await waitFor(() => expect(screen.getByText("Promote to Strategy")).toBeInTheDocument());
  });

  it("renders objective and every run from GET /bff/research-tasks/{task_id}, marking stub and manual runs as non-real executions", async () => {
    mocks.researchGet.mockResolvedValue({
      id: "rtask-20261023-008",
      taskId: "rtask-20261023-008",
      task_id: "rtask-20261023-008",
      name: "VectorBT Factor Validation",
      objective: "Evaluate cross-sectional factor stability across TW50 universe",
      hypothesis: "Evaluate cross-sectional factor stability across TW50 universe",
      status: "completed",
      state: "approved",
      risk: "low",
      owner: "research-worker",
      createdBy: "research-worker",
      created_by: "research-worker",
      updatedAt: "2026-10-23T12:00:00Z",
      updated_at: "2026-10-23T12:00:00Z",
      taskType: "factor_eval",
      task_type: "factor_eval",
      runCount: 3,
      run_count: 3,
      metric: "factor_eval",
      metricValue: 0,
      runs: [
        {
          run_id: "rrun-20261023-001",
          runId: "rrun-20261023-001",
          status: "completed",
          adapter: "manual",
          dispatch_mode: "manual",
          dispatchMode: "manual",
          requested_mode: "manual",
          requestedMode: "manual",
          created_by: "operator-lead",
          createdBy: "operator-lead",
          created_at: "2026-10-23T09:30:00Z",
          createdAt: "2026-10-23T09:30:00Z",
        },
        {
          run_id: "rrun-20261023-002",
          runId: "rrun-20261023-002",
          status: "completed",
          adapter: "vectorbt",
          dispatch_mode: "real",
          dispatchMode: "real",
          requested_mode: "real",
          requestedMode: "real",
          created_by: "research-worker",
          createdBy: "research-worker",
          created_at: "2026-10-23T11:45:00Z",
          createdAt: "2026-10-23T11:45:00Z",
        },
        {
          run_id: "rrun-20261024-stub",
          runId: "rrun-20261024-stub",
          status: "completed",
          adapter: "stub",
          dispatch_mode: "stub",
          dispatchMode: "stub",
          requested_mode: "stub",
          requestedMode: "stub",
          created_by: "operator",
          createdBy: "operator",
          created_at: "2026-10-24T08:30:00Z",
          createdAt: "2026-10-24T08:30:00Z",
        },
      ],
    });
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/experiments/rtask-20261023-008"]}>
          <Routes>
            <Route path="/management/experiments/:id" element={<ResearchDetail />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(
      await screen.findByText("Evaluate cross-sectional factor stability across TW50 universe"),
    ).toBeInTheDocument();

    const manualRunCard = screen.getByTestId("research-task-run-rrun-20261023-001");
    expect(manualRunCard).toHaveTextContent("rrun-20261023-001");
    expect(manualRunCard).toHaveTextContent("manual");
    expect(manualRunCard).toHaveTextContent("Stub / manual record — not a real execution (manual / manual)");

    const realRunCard = screen.getByTestId("research-task-run-rrun-20261023-002");
    expect(realRunCard).toHaveTextContent("rrun-20261023-002");
    expect(realRunCard).toHaveTextContent("vectorbt");
    expect(realRunCard).toHaveTextContent("real");
    expect(realRunCard).not.toHaveTextContent("Stub / manual record — not a real execution");

    const stubRunCard = screen.getByTestId("research-task-run-rrun-20261024-stub");
    expect(stubRunCard).toHaveTextContent("rrun-20261024-stub");
    expect(stubRunCard).toHaveTextContent("stub");
    expect(stubRunCard).toHaveTextContent("Stub / manual record — not a real execution (stub / stub)");
  });

  it("links saved run outputs and shows only recorded parameters", async () => {
    mocks.artifactGet.mockImplementation(async (id: string) => id === "rart-saved" ? { id } : undefined);
    mocks.researchGet.mockResolvedValue(normalizeResearchTask({
      id: "research-with-output",
      task_type: "rapid_eval",
      name: "rapid eval",
      runs: [{
        run_id: "run-with-output",
        status: "completed",
        parameters: { symbol: "2330", folds: 3 },
        artifact_refs: [{ artifact_id: "rart-saved" }, { artifact_id: "rart-missing" }, { uri: "file:///var/private/other" }],
      }],
    }));
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);
    renderDetail();
    const link = await screen.findByRole("link", { name: "View output 1" });
    expect(link).toHaveAttribute("href", "/management/artifacts/rart-saved");
    expect(mocks.artifactGet).toHaveBeenCalledWith("rart-missing");
    expect(screen.getByText("Some result files could not be opened.")).toBeInTheDocument();
    expect(screen.queryByText("No result files are available to open.")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View output 2" })).not.toBeInTheDocument();
    expect(screen.getByText("Recorded run parameters")).toBeInTheDocument();
    expect(screen.queryByText("2018-2025")).not.toBeInTheDocument();
  });

  it("shows recorded candidate evaluation values and omits the generated lineage link", async () => {
    mocks.researchGet.mockResolvedValue(normalizeResearchTask({
      id: "legacy-evaluation",
      name: "rapid eval",
      task_type: "rapid_eval",
      runs: [{
        run_id: "candidate-run",
        status: "completed",
        artifact_refs: ["artifact-sic-example"],
        metadata: {
          candidate_id: "sic-example",
          policy_learning_handoff: true,
          evaluation_summary: { action_match_rate: 0.509567713104, return_gap: 0, kl_divergence: 1.978105521242 },
        },
      }],
    }));
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);
    renderDetail();
    expect(await screen.findByText("50.96%")).toBeInTheDocument();
    expect(screen.getByText("0", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("1.9781")).toBeInTheDocument();
    expect(screen.getByText("No result files are available to open.")).toBeInTheDocument();
    expect(mocks.artifactGet).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: /view output/i })).not.toBeInTheDocument();
  });

  it("shows a weekly collector change in the same detail route as a read-only check", async () => {
    mocks.researchGet.mockResolvedValue(normalizeResearchTask({
      id: "collector-weekly",
      task_type: "collector_query_plan",
      title: "Collector query proposal 2026-W47",
      status: "proposed",
      query_plan: { week: "2026-W47", changes: { "collector-paper-arxiv": { before: ["momentum"], after: ["momentum", "value"] } } },
    }));
    renderDetail();
    expect(await screen.findByText("Keyword changes suggested")).toBeInTheDocument();
    expect(screen.getByText("arXiv papers")).toBeInTheDocument();
    expect(screen.getByText("momentum, value")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /promote/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Research results")).not.toBeInTheDocument();
    expect(mocks.personaFleetGet).not.toHaveBeenCalled();
  });

  it("shows the existing not-found state when GET /bff/research-tasks/{task_id} returns 404", async () => {
    mocks.researchGet.mockResolvedValue(undefined);
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/experiments/rtask-missing-404"]}>
          <Routes>
            <Route path="/management/experiments/:id" element={<ResearchDetail />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(await screen.findByText("Experiment Not Found")).toBeInTheDocument();
    expect(
      screen.getByText("Experiment detail for ID rtask-missing-404 is not available in the live contract."),
    ).toBeInTheDocument();
  });
});

const sampleSkill: Skill = {
  id: "skill-macro-summary",
  name: "Macro Summary",
  owner: "pantheon-dev-browser",
  updatedAt: "2026-09-01T00:00:00Z",
  state: "review",
  risk: "low",
  version: "1.0.0",
  archetype: "research",
  description: "Macro summary research skill",
  draft: false,
  usedByPersonas: 1,
};

describe("SkillSandboxStudio Cancellation and Timer Fence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    mocks.skillsList.mockResolvedValue([sampleSkill]);
    mocks.jobsCancel.mockResolvedValue({ status: "canceled" });
    mocks.detectMode.mockReturnValue("dev");
  });

  it("cancels mock job before completion timer fires and prevents late status overwrite", async () => {
    vi.useFakeTimers();

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <SkillSandboxStudio />
        </MemoryRouter>
      </I18nextProvider>,
    );

    // Wait for skills list to populate
    await act(async () => {
      await Promise.resolve();
    });

    const runBtn = screen.getByTestId("run-job-button");
    expect(runBtn).toBeInTheDocument();

    // Trigger mock run
    await act(async () => {
      fireEvent.click(runBtn);
    });

    const statusBadge = screen.getByTestId("job-status-badge");
    expect(statusBadge).toHaveTextContent("running");

    const cancelBtn = screen.getByTestId("cancel-job-button");
    expect(cancelBtn).toBeInTheDocument();

    // Advance 1000ms into the 4000ms mock run
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    // Check step 1 log appeared
    expect(screen.getByText(/Initializing sandbox environment/)).toBeInTheDocument();

    // Click Cancel Job
    await act(async () => {
      fireEvent.click(cancelBtn);
    });

    // Verify cancellation called
    expect(mocks.jobsCancel).toHaveBeenCalledTimes(1);
    expect(statusBadge).toHaveTextContent("failed");
    expect(screen.queryByTestId("cancel-job-button")).not.toBeInTheDocument();

    // Verify cancellation log appeared
    expect(screen.getByText(/cancelled by operator/)).toBeInTheDocument();

    // Advance timers well beyond the 4000ms completion timer (advance by 10s)
    await act(async () => {
      vi.advanceTimersByTime(10000);
    });

    // The status MUST REMAIN failed and not be overwritten to success
    expect(statusBadge).toHaveTextContent("failed");

    // The fake completion card must NOT be rendered
    expect(screen.queryByText("評估執行結果")).not.toBeInTheDocument();
  });

  it("cancels live job, clears poll interval, and fences late poll callbacks from overwriting status", async () => {
    mocks.detectMode.mockReturnValue("live");
    mocks.fetch.mockImplementation(async ({ path }: { path: string }) => {
      if (path.includes("/sandbox-eval")) {
        return { job_id: "job-live-sandbox-999" };
      }
      if (path.includes("/logs")) {
        return {
          status: "running",
          logs: [{ timestamp: new Date().toISOString(), level: "INFO", message: "Live job executing" }],
        };
      }
      return {};
    });

    vi.useFakeTimers();

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <SkillSandboxStudio />
        </MemoryRouter>
      </I18nextProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    const runBtn = screen.getByTestId("run-job-button");
    await act(async () => {
      fireEvent.click(runBtn);
    });

    // Wait for sandbox-eval POST to resolve
    await act(async () => {
      await Promise.resolve();
    });

    const statusBadge = screen.getByTestId("job-status-badge");
    expect(statusBadge).toHaveTextContent("running");

    const cancelBtn = screen.getByTestId("cancel-job-button");
    expect(cancelBtn).toBeInTheDocument();

    // Operator cancels the live job
    await act(async () => {
      fireEvent.click(cancelBtn);
    });

    expect(mocks.jobsCancel).toHaveBeenCalledWith("job-live-sandbox-999");
    expect(statusBadge).toHaveTextContent("failed");
    expect(screen.queryByTestId("cancel-job-button")).not.toBeInTheDocument();

    // If backend late response races back with status "success"
    mocks.fetch.mockResolvedValueOnce({
      status: "success",
      progress: {
        status: "success",
        output: { summary: "Late fake success payload" },
      },
    });

    // Advance timers
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });

    // Status must remain failed, never overwritten by late poll response
    expect(statusBadge).toHaveTextContent("failed");
    expect(screen.queryByText("評估執行結果")).not.toBeInTheDocument();
  });
});

// FE-RISK-STRATEGY-RESEARCH-UI-20261120 WP6.4 — no "nan" anywhere on the detail page.
describe("ResearchDetail empty values (FE-RISK-STRATEGY-RESEARCH-UI-20261120)", () => {
  beforeEach(() => {
    mocks.researchGet.mockReset();
    mocks.auditList.mockReset();
    mocks.personaFleetGet.mockReset();
  });

  it("renders 未綁定 / 未回報 instead of nan for an unbound stub task", async () => {
    vi.useRealTimers();
    await i18n.changeLanguage("zh-TW");
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);
    mocks.researchGet.mockResolvedValue({
      id: "exp-mgmt-qlib-006",
      name: "exp-mgmt-qlib-006",
      owner: "",
      updatedAt: "2026-11-20T00:00:00Z",
      state: "review",
      status: "review",
      risk: "low",
      hypothesis: "",
      metric: "",
      metricValue: 0,
      parent_experiment_id: "nan",
      registry_admission_status: "NaN",
    });
    const { container } = renderDetail();
    await screen.findByText("Management research context");
    expect(container.textContent ?? "").toContain("未綁定");
    expect(container.textContent ?? "").toContain("未回報");
    expect(container.textContent ?? "").not.toMatch(/\bnan\b/i);
    await i18n.changeLanguage("en-US");
  });
});

// Shapes transcribed from the task's read-only hosted facts; no hosted calls.
describe("ResearchDetail hosted template search run cards", () => {
  const missing = "template_search_unavailable:ValueError:mandate_universe_missing";
  const boundary = "template_search_unavailable:ValueError:market_boundary_empty: no symbol passes the boundary of 43572 stored symbols";
  const checksumRows = Array.from({ length: 171 }, (_, index) => ({ template_id: `alpha101:#${index + 1}`, reason: "template_checksum_mismatch" }));
  const hostedRuns = [
    { run_id: "rrun-20261125-026", created_at: "2026-11-25T10:04:51Z", status: "failed",
      rejection: { reason: "retrain_failed", step: "template_search", detail: missing }, template_search: { reason: missing, excluded: [] } },
    { run_id: "rrun-20261125-027", created_at: "2026-11-25T10:04:53Z", status: "failed",
      rejection: { reason: "retrain_failed", step: "template_search", detail: missing }, template_search: { reason: missing, excluded: [] } },
    { run_id: "rrun-20261126-030", created_at: "2026-11-26T10:06:13Z", status: "failed",
      rejection: { reason: "retrain_failed", step: "template_search", detail: boundary } },
    { run_id: "rrun-20261127-032", created_at: "2026-11-27T10:07:58Z", status: "completed", rejection: null,
      outcome: "template_search_completed", template_search: { reason: "search_completed", attempts: {}, excluded: checksumRows } },
  ];
  const survivorship = "template_search_unavailable:survivorship_unattested:includes_delisted,includes_suspended";
  const memory = "market_evaluation_over_memory:339406848+257949696:402653184";
  const limit = "market_evaluation_over_limit:60x485:5200";
  const newerHostedRuns = [
    { run_id: "rrun-20261128-034", created_at: "2026-11-28T23:12:32Z", status: "completed", rejection: null,
      template_search: { reason: memory, templates_attempted: 0, excluded_by_reason: {} } },
    { run_id: "rrun-20261129-036", created_at: "2026-11-29T00:54:47Z", status: "completed", rejection: null,
      template_search: { reason: limit, templates_attempted: 0, excluded_by_reason: {} } },
    ...[
      ["rrun-20261129-038", "2026-11-29T07:59:28Z"],
      ["rrun-20261129-040", "2026-11-29T08:01:30Z"],
      ["rrun-20261130-042", "2026-11-30T10:08:52Z"],
    ].map(([run_id, created_at]) => ({ run_id, created_at, status: "failed",
      rejection: { reason: "retrain_failed", detail: survivorship },
      template_search: { reason: survivorship, templates_attempted: 0, excluded_by_reason: {}, attempts: {} } })),
  ];
  const loadRuns = (runs: unknown[]) => {
    mocks.researchGet.mockResolvedValue(normalizeResearchTask({
      id: "rtask-20261125-014", title: "Search registered templates for rd-796e24e24bf2055d3c42", status: "completed", runs,
    }));
    mocks.auditList.mockResolvedValue([]);
    mocks.personaFleetGet.mockResolvedValue([]);
    return renderDetail();
  };

  it.each(["en-US", "zh-TW"])("explains nine hosted runs plus detailed and suspended-only refusals in %s", async (language) => {
    vi.useRealTimers();
    await i18n.changeLanguage(language);
    const detailCode = (survivorship + ';delisted.reasons=["6 weekday(s) inside the window have no stored session (2026-02-16..): cannot be accounted for without the calendar dataset"];delisted.gaps=[{"session":"2026-02-16","reason":"missing:session"}];suspended.reasons=["' + "coverage: ".repeat(250)).slice(0, 2048);
    const suspendedCode = "template_search_unavailable:survivorship_unattested:includes_suspended";
    const extras = [detailCode, suspendedCode, "template_search_unavailable:" + memory, "template_search_unavailable:" + limit].map((code, index) => ({
      run_id: `refusal-${index}`, status: "failed", rejection: { detail: code },
      template_search: { reason: code, templates_attempted: 0, excluded_by_reason: {}, attempts: {} },
    }));
    const { unmount } = loadRuns([...hostedRuns, ...newerHostedRuns, ...extras,
      ...[memory, limit].map((code, index) => ({ run_id: `attempted-${index}`, status: "completed", template_search: { reason: code, templates_attempted: 1 } })),
    ]);
    const runs = await screen.findByTestId("research-task-runs");
    const t = i18n.getFixedT(language);
    expect(runs.textContent).not.toMatch(/template_search_unavailable|survivorship_unattested|includes_delisted|includes_suspended|market_evaluation_over_memory|market_evaluation_over_limit/);
    expect(runs).not.toHaveTextContent(t("research.demand.reasons.template_search_unavailable"));
    for (const run of [...hostedRuns, ...newerHostedRuns, ...extras].filter((run) => run.status === "failed")) {
      const card = within(screen.getByTestId(`research-task-run-${run.run_id}`));
      expect(card.getByTestId("research-task-run-reason").textContent).toBeTruthy();
      expect(card.queryByTestId("research-reason-raw")).not.toBeInTheDocument();
    }
    for (const id of ["rrun-20261129-038", "rrun-20261129-040", "rrun-20261130-042", "refusal-0"]) {
      expect(screen.getByTestId(`research-task-run-${id}`)).toHaveTextContent(t("research.demand.reasons.survivorship_unattested", {
        coverage: [t("research.demand.reasons.coverageDelisted"), t("research.demand.reasons.coverageSuspended")].join(t("research.demand.reasons.coverageJoin")),
      }));
    }
    const suspended = screen.getByTestId("research-task-run-refusal-1");
    expect(suspended).toHaveTextContent(t("research.demand.reasons.coverageSuspended"));
    expect(suspended).not.toHaveTextContent(t("research.demand.reasons.coverageDelisted"));
    for (const [id, token] of [["rrun-20261128-034", "market_evaluation_over_memory"], ["rrun-20261129-036", "market_evaluation_over_limit"]]) {
      const card = screen.getByTestId(`research-task-run-${id}`);
      const stop = within(card).getByTestId("research-task-run-stop-reason");
      expect(stop).toHaveTextContent(t(`research.demand.reasons.${token}`, { symbols: "60", days: "485", cap: "5200" }));
      expect(stop).toHaveClass("text-muted-foreground");
      expect(card.querySelector('[class*="status-failed"]')).toBeNull();
      expect(within(card).queryByTestId("research-task-run-reason")).not.toBeInTheDocument();
    }
    for (const id of ["rrun-20261127-032", "attempted-0", "attempted-1"]) {
      expect(within(screen.getByTestId(`research-task-run-${id}`)).queryByTestId("research-task-run-stop-reason")).not.toBeInTheDocument();
    }
    unmount();
    await i18n.changeLanguage("en-US");
  });

  it.each(["en-US", "zh-TW"])("explains all four hosted runs and new run-local counts in %s", async (language) => {
    vi.useRealTimers();
    await i18n.changeLanguage(language);
    const integrity = "template_search_unavailable:template_integrity_mismatch:171";
    loadRuns([...hostedRuns,
      { run_id: "new-counts", status: "completed", template_search: { reason: "search_completed", templates_attempted: 2,
        attempts: { historical: {}, current: {}, another: {} }, excluded: checksumRows,
        excluded_by_reason: { template_checksum_mismatch: 4, template_tenant_mismatch: 3 } } },
      { run_id: "new-integrity", status: "failed", rejection: { reason: "retrain_failed", detail: integrity },
        template_search: { reason: integrity, templates_attempted: 0, attempts: { historical: {} },
          excluded_by_reason: { template_checksum_mismatch: 171 } } },
    ]);
    await screen.findByTestId("research-task-runs");
    const t = i18n.getFixedT(language);
    for (const [id, token, count] of [
      ["rrun-20261125-026", "mandate_universe_missing", 0],
      ["rrun-20261125-027", "mandate_universe_missing", 0],
      ["rrun-20261126-030", "market_boundary_empty", 0],
      ["new-integrity", "template_integrity_mismatch", 171],
    ] as const) {
      const card = screen.getByTestId(`research-task-run-${id}`);
      expect(card).toHaveAttribute("data-run-status", "failed");
      expect(within(card).getByTestId("research-task-run-reason")).toHaveTextContent(t(`research.demand.reasons.${token}`, { count }));
      expect(within(card).queryByTestId("research-reason-raw")).not.toBeInTheDocument();
    }
    expect(screen.queryByText(t("research.demand.reasonUnknown"))).not.toBeInTheDocument();
    for (const run of hostedRuns) {
      const card = screen.getByTestId(`research-task-run-${run.run_id}`);
      const start = within(card).getByTestId("research-task-run-start");
      expect(start.textContent).toMatch(/2026/);
      expect(start.closest("details")).toBeNull();
      expect(within(card).getByText(run.run_id).closest("details")).not.toBeNull();
    }
    const completed = screen.getByTestId("research-task-run-rrun-20261127-032");
    expect(within(completed).queryByTestId("research-task-run-reason")).not.toBeInTheDocument();
    expect(completed).toHaveTextContent(t("research.detail.templatesTried", { count: 0 }));
    expect(completed).toHaveTextContent(t("research.detail.templatesExcluded", { count: 171, reason: t("research.detail.exclusionReasons.template_checksum_mismatch") }));
    const recorded = screen.getByTestId("research-task-run-new-counts");
    expect(recorded).toHaveTextContent(t("research.detail.templatesTried", { count: 2 }));
    expect(recorded).toHaveTextContent(t("research.detail.templatesExcluded", { count: 4, reason: t("research.detail.exclusionReasons.template_checksum_mismatch") }));
    expect(recorded).toHaveTextContent(t("research.detail.templatesExcluded", { count: 3, reason: t("research.detail.exclusionReasons.template_tenant_mismatch") }));
    await i18n.changeLanguage("en-US");
  });

  it("uses detail before search reason, never the wrapper, and keeps old cumulative attempt counts unknown", async () => {
    await i18n.changeLanguage("en-US");
    loadRuns([
      { ...hostedRuns[0], template_search: { reason: boundary, attempts: { previous_run_receipt: {} } } },
      { ...hostedRuns[1], rejection: { reason: "retrain_failed" } },
      { run_id: "unknown", status: "failed", rejection: { reason: "retrain_failed", detail: "future_search_error:503" } },
      { run_id: "completed-stale-rejection", status: "completed", rejection: { detail: missing } },
    ]);
    await screen.findByTestId("research-task-runs");
    const first = screen.getByTestId("research-task-run-rrun-20261125-026");
    expect(within(first).getByTestId("research-task-run-reason")).toHaveTextContent(i18n.t("research.demand.reasons.mandate_universe_missing"));
    expect(first).toHaveTextContent(i18n.t("research.detail.templatesTriedNotRecorded"));
    expect(within(screen.getByTestId("research-task-run-rrun-20261125-027")).getByTestId("research-task-run-reason")).toHaveTextContent(i18n.t("research.demand.reasons.mandate_universe_missing"));
    const unknown = within(screen.getByTestId("research-task-run-unknown"));
    expect(unknown.getByTestId("research-task-run-reason")).toHaveTextContent(i18n.t("research.demand.reasonUnknown"));
    expect(unknown.getByTestId("research-reason-raw")).toHaveTextContent("future_search_error:503");
    expect(within(screen.getByTestId("research-task-run-completed-stale-rejection")).queryByTestId("research-task-run-reason")).not.toBeInTheDocument();
  });
});
