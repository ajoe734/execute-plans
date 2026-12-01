import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolveContextRequest } from "@/lib/bff-v1/agora/interaction";
import type {
  StrategyWorkshop,
  WorkshopCard,
  WorkshopCard as WorkshopCardSchema,
  WorkshopCompletenessSnapshot,
  WorkshopReadinessAssessment,
  WorkshopStreamEvent,
} from "@/lib/bff-v1/agora/workshops";

const authProviderState = vi.hoisted(() => ({
  tenantId: "tenant-1" as string | null,
}));

const writeAccessState = vi.hoisted(() => ({
  roles: ["operator"] as string[],
  loading: false,
  interactionAllowed: true,
  interactionDisabledReason: null as string | null,
  writeAllowed: true,
  writeDisabledReason: null as string | null,
}));

vi.mock("@/lib/bff-v1/agora/workshops", () => ({
  listWorkshops: vi.fn().mockResolvedValue([]),
  getWorkshop: vi.fn().mockResolvedValue(null),
  getWorkshopWithEtag: vi.fn(),
  createWorkshop: vi.fn(),
  getWorkshopCompleteness: vi.fn().mockResolvedValue(null),
  getWorkshopReadiness: vi.fn().mockResolvedValue(null),
  listWorkshopCards: vi.fn().mockResolvedValue([]),
  listWorkshopEvents: vi.fn().mockResolvedValue({
    items: [{ event_id: "evt-message-001", event_type: "message", workshop_id: "ws-abc" }],
  }),
  listWorkshopVersions: vi.fn().mockResolvedValue({
    data: { versions: [], selected_version_id: null, active_strategy_spec_registry_id: null },
  }),
  postWorkshopMessage: vi.fn().mockResolvedValue({
    event_id: "evt-message-001",
    sequence_no: 2,
  }),
  postWorkshopDecision: vi.fn().mockResolvedValue({
    event_id: "evt-decision-001",
    sequence_no: 3,
    decision: {
      question_id: "q-1",
      selected_option_id: "opt-1",
      selected_option_label: "近 60 個交易日",
      used_servant_default: false,
      answer_text: "近 60 個交易日",
    },
  }),
  createWorkshopVersion: vi.fn().mockResolvedValue({
    version: {
      workshop_version_id: "wsv-new",
      workshop_id: "ws-abc",
      strategy_id: "strat-1",
      strategy_spec_registry_id: "reg-2",
      parent_workshop_version_id: null,
      source_event_id: null,
      sequence_no: 2,
      document_sha256: "sha-2",
      created_by: "operator-001",
      created_at: "2026-11-27T00:00:00Z",
    },
  }),
  selectWorkshopVersion: vi.fn().mockResolvedValue({}),
  reconstructWorkshopStrategy: vi.fn().mockResolvedValue({
    data: { reconstruction_id: "reconstruction-default-001" },
    meta: {},
  }),
  openWorkshopStream: vi.fn().mockReturnValue(() => undefined),
}));

vi.mock("@/lib/bff-v1/agora/interaction", () => ({
  interaction: {
    resolveContext: vi.fn(),
    participants: vi.fn().mockResolvedValue({
      data: {
        included: [
          { persona_id: "per_quant", display_name: "Quant Architect", eligible: true, reasons: [], recommended: true, participant_snapshot: { persona_id: "per_quant", persona_version: "1", session_persona_id: "session-quant", display_name: "Quant Architect", provider_agent_id: "agent-quant", workspace_id: "workspace-quant", environment_ceiling: "paper", capability_snapshot: ["persona_opinion"], captured_at: "2026-07-17T00:00:00Z" } },
          { persona_id: "per_macro", display_name: "Macro Strategist", eligible: true, reasons: [], recommended: true, participant_snapshot: { persona_id: "per_macro", persona_version: "1", session_persona_id: "session-macro", display_name: "Macro Strategist", provider_agent_id: "agent-macro", workspace_id: "workspace-macro", environment_ceiling: "paper", capability_snapshot: ["persona_opinion"], captured_at: "2026-07-17T00:00:00Z" } },
          { persona_id: "per_risk", display_name: "Risk Officer", eligible: true, reasons: [], recommended: true, participant_snapshot: { persona_id: "per_risk", persona_version: "1", session_persona_id: "session-risk", display_name: "Risk Officer", provider_agent_id: "agent-risk", workspace_id: "workspace-risk", environment_ceiling: "paper", capability_snapshot: ["persona_opinion"], captured_at: "2026-07-17T00:00:00Z" } },
          { persona_id: "per_red", display_name: "Red Team", eligible: true, reasons: [], recommended: false, participant_snapshot: { persona_id: "per_red", persona_version: "1", session_persona_id: "session-red", display_name: "Red Team", provider_agent_id: "agent-red", workspace_id: "workspace-red", environment_ceiling: "paper", capability_snapshot: ["persona_opinion"], captured_at: "2026-07-17T00:00:00Z" } },
        ],
        excluded: [],
      },
    }),
    submit: vi.fn().mockResolvedValue({ data: { execution_authority: "none" } }),
  },
}));

vi.mock("@/lib/bff-v1/agora/dailyInteractions", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/bff-v1/agora/dailyInteractions")>();
  return {
    ...original,
    listDailyInteractions: vi.fn().mockResolvedValue([]),
    submitDailyInteraction: vi.fn().mockResolvedValue({ interaction_id: "int-1", workshop_id: "ws-abc", status: "queued" }),
  };
});

vi.mock("@/lib/bff-v1/agora/research", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/bff-v1/agora/research")>();
  return {
    ...original,
    listWorkshopResearchPlans: vi.fn().mockResolvedValue([]),
    getResearchPlan: vi.fn().mockResolvedValue(null),
    listResearchPlanRuns: vi.fn().mockResolvedValue([]),
    createWorkshopResearchPlan: vi.fn().mockResolvedValue({}),
  };
});

vi.mock("@/lib/bff-v1/headers", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/bff-v1/headers")>();
  return {
    ...original,
    getAuthProvider: () => ({
      getToken: () => null,
      getTenantId: () => authProviderState.tenantId,
    }),
  };
});

vi.mock("@/agora/useAgoraWriteAccess", () => ({
  useAgoraWriteAccess: () => ({
    actorId: "operator-001",
    agoraCapabilities: ["agora.workshop.v1"],
    capabilities: ["agora.workshop.v1"],
    roles: writeAccessState.roles,
    loading: writeAccessState.loading,
    interactionAllowed: writeAccessState.interactionAllowed,
    interactionDisabledReason: writeAccessState.interactionDisabledReason,
    writeAllowed: writeAccessState.writeAllowed,
    writeDisabledReason: writeAccessState.writeDisabledReason,
  }),
}));

vi.mock("@/agora/components/ConnectedGovernedProposalCard", () => ({
  ConnectedGovernedProposalCard: ({ proposalId }: { proposalId: string }) => (
    <div data-testid="connected-governed-proposal">{proposalId}</div>
  ),
}));

import { StrategyWorkshopPage } from "./StrategyWorkshopPage";
import { resolveSubmissionTenant } from "./submissionTenant";
import { pickerParticipants } from "@/agora/participantPicker";
import { setMockResolver } from "@/lib/bff-v1/client";
import * as workshopsModule from "@/lib/bff-v1/agora/workshops";
import * as researchModule from "@/lib/bff-v1/agora/research";
import { interaction } from "@/lib/bff-v1/agora/interaction";
import { listDailyInteractions, submitDailyInteraction } from "@/lib/bff-v1/agora/dailyInteractions";

const MOCK_WORKSHOP = {
  spec_version: "1.0",
  workshop_id: "ws-001",
  operator_id: "operator-001",
  status: "open",
  subject: {
    kind: "free_form",
    ref: "strategy-draft-001",
    title: "Momentum draft",
  },
  created_at: "2026-06-01T00:00:00Z",
  metadata: { evidence_cutoff: "2026-07-17T00:00:00Z" },
} satisfies StrategyWorkshop;

function resolvedContextFixture(body: ResolveContextRequest) {
  const workshopId = body.workshop_id ?? "ws-abc";
  const contextRefs = body.context_refs ?? [];
  const bindingRefs = contextRefs.map((ref) => ({
    kind: ref.type, id: ref.id, version: ref.version_id ?? null,
  }));
  const strategy = bindingRefs.find((ref) => ref.kind === "strategy" && ref.version);
  const resolvedAt = "2026-07-17T00:00:00Z";
  return Promise.resolve({
    data: {
      workshop_id: workshopId,
      context_refs: contextRefs,
      context_digest: "server-context-digest",
      environment: body.environment ?? "paper",
      verified: true,
      resolved_at: resolvedAt,
      context_binding: {
        binding_id: `binding-${workshopId}`,
        workshop_id: workshopId,
        tenant_id: "tenant-1",
        source_route: body.source_route ?? `/agora/strategy-workshop/${workshopId}`,
        focused_object: body.focused_object ?? { kind: "workshop", id: workshopId },
        context_refs: bindingRefs,
        strategy_ref: strategy ? { strategy_id: strategy.id, version_id: strategy.version } : null,
        decision_ref: bindingRefs.find((ref) => ref.kind === "decision_event")?.id ?? null,
        journal_ref: bindingRefs.find((ref) => ref.kind === "journal_entry")?.id ?? null,
        position_risk_snapshot_refs: [],
        evidence_cutoff: body.evidence_cutoff ?? resolvedAt,
        selected_persona_ids: body.selected_persona_ids ?? [],
        initial_mode: body.initial_mode ?? "ask",
        return_route: body.return_route ?? `/agora/strategy-workshop/${workshopId}`,
        advice_environment: body.environment ?? "paper",
        context_digest: "server-context-digest",
        resolved_at: resolvedAt,
      },
    },
  });
}

const TRADING_ROOM_READY: WorkshopReadinessAssessment = {
  spec_version: "1.0",
  assessment_id: "ready-001",
  assessed_at: "2026-07-04T00:00:00Z",
  assessment_version: 1,
  gates: [{ gate: "trading_room", state: "ready", requirements: [] }],
  highest_ready_gate: "trading_room",
  strategy_id: "strat-001",
  strategy_spec_registry_id: "reg-001",
  workshop_version_id: "wsv-001",
  workshop_id: "ws-abc",
};

const BLOCKED_READINESS: WorkshopReadinessAssessment = {
  ...TRADING_ROOM_READY,
  assessment_id: "ready-blocked-001",
  gates: [{ gate: "full_validation", state: "blocked", requirements: [] }],
  highest_ready_gate: "full_validation",
};

const MISSING_STRATEGY_ID_READINESS: WorkshopReadinessAssessment = {
  ...TRADING_ROOM_READY,
  assessment_id: "ready-missing-strategy",
  strategy_id: undefined,
};

const LIVE_COMPLETENESS_SNAPSHOT: WorkshopCompletenessSnapshot = {
  snapshot_id: "8f7dc9e4-108f-4067-8d05-9cad30c7e17a",
  workshop_id: "b888fb96-12b4-46e1-8def-ffe4f29b5ad7",
  strategy_version_id: "full003-postdeploy-1783268578-f4b6f0-v1",
  state_map_json: {
    data_pit: "confirmed",
    liquidity: "confirmed",
    entry_signal: "confirmed",
    universe_rule: "confirmed",
    position_sizing: "confirmed",
    risk_constraints: "confirmed",
    exit_invalidation: "confirmed",
  },
  blocking_items_json: [],
  next_question_json: {},
  created_at: "2026-07-05 16:22:58+00",
};

const LIVE_COMPLETENESS_CARD: WorkshopCard = {
  spec_version: "1.0",
  card_id: "card_completeness_8f7dc9e4-108f-4067-8d05-9cad30c7e17a",
  card_type: "completeness_update",
  workshop_id: LIVE_COMPLETENESS_SNAPSHOT.workshop_id,
  sequence_no: 2,
  status: "completed",
  title: "Strategy completeness updated",
  payload: {
    overall_grade: "complete",
    dimension_updates: Object.entries(LIVE_COMPLETENESS_SNAPSHOT.state_map_json).map(
      ([dimension, current_grade]) => ({ dimension, current_grade }),
    ),
    blockers: [],
    research_ready: true,
  },
  created_at: LIVE_COMPLETENESS_SNAPSHOT.created_at,
};

afterEach(cleanup);

describe("StrategyWorkshopPage", () => {
  it("uses the authoritative resolver tenant when the browser bridge has no tenant hint", () => {
    expect(resolveSubmissionTenant("tenant-1", null)).toBe("tenant-1");
    expect(resolveSubmissionTenant(" tenant-1 ", undefined)).toBe("tenant-1");
    expect(() => resolveSubmissionTenant("tenant-1", "tenant-other")).toThrow(
      "The resolver tenant binding does not match the authenticated tenant.",
    );
  });

  it("uses truthful eligibility-order pickers without inferring style or role from names", () => {
    const included = [
      { persona_id: "persona-z", display_name: "Red Team-ish Name", eligible: true, reasons: [], recommended: false },
      { persona_id: "persona-a", display_name: "Same Style-ish Name", eligible: true, reasons: [], recommended: false },
      { persona_id: "persona-b", display_name: "Risk Committee-ish Name", eligible: true, reasons: [], recommended: false },
    ];
    expect(pickerParticipants("eligible-one", included)).toEqual(["persona-z"]);
    expect(pickerParticipants("eligible-two", included)).toEqual(["persona-z", "persona-a"]);
    expect(pickerParticipants("eligible-three", included)).toEqual(["persona-z", "persona-a", "persona-b"]);
    expect(pickerParticipants("named", included, ["persona-b"])).toEqual(["persona-b"]);
    expect(pickerParticipants("named", included, ["missing-persona"])).toEqual([]);
    expect(pickerParticipants("eligible-two", included, ["persona-b"])).toEqual(["persona-z", "persona-a"]);
  });

  beforeEach(() => {
    authProviderState.tenantId = "tenant-1";
    vi.mocked(interaction.resolveContext).mockImplementation(resolvedContextFixture);
    vi.mocked(interaction.participants).mockResolvedValue({
      data: {
        included: [
          { persona_id: "per_quant", display_name: "Quant Architect", eligible: true, reasons: [], recommended: true, participant_snapshot: { persona_id: "per_quant", persona_version: "1", session_persona_id: "session-quant", display_name: "Quant Architect", provider_agent_id: "agent-quant", workspace_id: "workspace-quant", environment_ceiling: "paper", capability_snapshot: ["persona_opinion"], captured_at: "2026-07-17T00:00:00Z" } },
          { persona_id: "per_macro", display_name: "Macro Strategist", eligible: true, reasons: [], recommended: true, participant_snapshot: { persona_id: "per_macro", persona_version: "1", session_persona_id: "session-macro", display_name: "Macro Strategist", provider_agent_id: "agent-macro", workspace_id: "workspace-macro", environment_ceiling: "paper", capability_snapshot: ["persona_opinion"], captured_at: "2026-07-17T00:00:00Z" } },
          { persona_id: "per_risk", display_name: "Risk Officer", eligible: true, reasons: [], recommended: true, participant_snapshot: { persona_id: "per_risk", persona_version: "1", session_persona_id: "session-risk", display_name: "Risk Officer", provider_agent_id: "agent-risk", workspace_id: "workspace-risk", environment_ceiling: "paper", capability_snapshot: ["persona_opinion"], captured_at: "2026-07-17T00:00:00Z" } },
          { persona_id: "per_red", display_name: "Red Team", eligible: true, reasons: [], recommended: false, participant_snapshot: { persona_id: "per_red", persona_version: "1", session_persona_id: "session-red", display_name: "Red Team", provider_agent_id: "agent-red", workspace_id: "workspace-red", environment_ceiling: "paper", capability_snapshot: ["persona_opinion"], captured_at: "2026-07-17T00:00:00Z" } },
        ],
        excluded: [],
      },
    });
    vi.mocked(submitDailyInteraction).mockResolvedValue({ interaction_id: "int-1", workshop_id: "ws-abc", status: "queued" } as never);
    vi.mocked(workshopsModule.listWorkshops).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshop).mockRejectedValue(new Error("No workshop fixture"));
    vi.mocked(workshopsModule.getWorkshopWithEtag).mockResolvedValue({
      workshop: MOCK_WORKSHOP,
      etag: 'W/"workshop:ws-abc:v7"',
    });
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.listWorkshopEvents).mockResolvedValue({
      items: [{ event_id: "evt-message-001", event_type: "message", workshop_id: "ws-abc" }],
    } as never);
    vi.mocked(workshopsModule.listWorkshopVersions).mockResolvedValue({
      data: { versions: [], selected_version_id: null, active_strategy_spec_registry_id: null },
    } as never);
    vi.mocked(workshopsModule.postWorkshopMessage).mockResolvedValue({
      event_id: "evt-message-001",
      sequence_no: 2,
    });
    vi.mocked(workshopsModule.reconstructWorkshopStrategy).mockResolvedValue({
      data: { reconstruction_id: "reconstruction-default-001" },
      meta: {},
    } as never);
    vi.mocked(workshopsModule.openWorkshopStream).mockReturnValue(() => undefined);
    vi.mocked(listDailyInteractions).mockResolvedValue([]);
    writeAccessState.roles = ["operator"];
    writeAccessState.loading = false;
    writeAccessState.interactionAllowed = true;
    writeAccessState.interactionDisabledReason = null;
    writeAccessState.writeAllowed = true;
    writeAccessState.writeDisabledReason = null;
    vi.mocked(researchModule.listWorkshopResearchPlans).mockResolvedValue([]);
    vi.mocked(researchModule.getResearchPlan).mockResolvedValue(null);
    vi.mocked(researchModule.listResearchPlanRuns).mockResolvedValue([]);
    vi.mocked(researchModule.createWorkshopResearchPlan).mockResolvedValue({} as never);
  });

  it("submits with the authoritative tenant when the browser bridge has no tenant hint", async () => {
    authProviderState.tenantId = null;
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const input = await screen.findByTestId("servant-composer-input");
    fireEvent.change(input, { target: { value: "Evaluate this paper-only interaction" } });
    const submit = screen.getByTestId("servant-composer-submit");
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    await waitFor(() => expect(submitDailyInteraction).toHaveBeenCalledWith(expect.objectContaining({
      workshop_id: "ws-abc",
      human_request: expect.objectContaining({
        request_text: "Evaluate this paper-only interaction",
      }),
      context_snapshot: expect.objectContaining({
        tenant_id: "tenant-1",
      }),
    })));
  });

  afterEach(() => {
    setMockResolver(undefined);
    vi.clearAllMocks();
  });

  it("renders the list view when no workshopId is provided", () => {
    vi.mocked(workshopsModule.listWorkshops).mockReturnValue(new Promise(() => {}));
    render(<StrategyWorkshopPage />);
    expect(screen.getByTestId("strategy-workshop-page-list")).toBeDefined();
  });

  it("shows loading state while fetching workshops", () => {
    vi.mocked(workshopsModule.listWorkshops).mockReturnValue(new Promise(() => {}));
    render(<StrategyWorkshopPage />);
    expect(screen.getByTestId("workshop-list-loading")).toBeDefined();
  });

  it("shows empty state after workshops resolve to empty", async () => {
    vi.mocked(workshopsModule.listWorkshops).mockResolvedValue([]);
    render(<StrategyWorkshopPage />);
    await screen.findByTestId("workshop-list-empty");
  });

  it("renders Strategy Workshop list and session headers with dark theme tokens and zero bg-white or slate light classes", async () => {
    vi.mocked(workshopsModule.listWorkshops).mockResolvedValue([]);
    const listRender = render(<StrategyWorkshopPage />);
    const listHeader = await screen.findByTestId("workshop-list-header");
    expect(listHeader.className).toContain("bg-card");
    expect(listHeader.className).toContain("text-foreground");
    expect(listRender.container.innerHTML).not.toMatch(/\bbg-white\b|\bslate-\d+\b/);
    listRender.unmount();

    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    const sessionRender = render(<StrategyWorkshopPage workshopId="ws-abc" />);
    const sessionHeader = await screen.findByTestId("strategy-workshop-runtime-header");
    expect(sessionHeader.className).toContain("bg-card");
    expect(sessionHeader.className).toContain("text-foreground");
    expect(sessionHeader.className).not.toMatch(/\bbg-white\b|\bslate-\d+\b/);
  });

  it("creates a free-form workshop with the title as its durable initial message", async () => {
    const title = "Live trend-following strategy";
    vi.mocked(workshopsModule.createWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshops).mockResolvedValue([MOCK_WORKSHOP]);
    render(<StrategyWorkshopPage />);

    await screen.findByTestId("create-workshop-btn");
    fireEvent.click(screen.getByTestId("create-workshop-btn"));
    fireEvent.change(screen.getByTestId("create-workshop-title-input"), {
      target: { value: title },
    });
    fireEvent.click(screen.getByTestId("create-workshop-submit"));

    await waitFor(() => {
      expect(workshopsModule.createWorkshop).toHaveBeenCalledWith({
        initial_message: title,
        title,
      });
    });
  });

  it("shows workshop list items when workshops are returned", async () => {
    vi.mocked(workshopsModule.listWorkshops).mockResolvedValue([MOCK_WORKSHOP]);
    render(<StrategyWorkshopPage />);
    await screen.findByTestId("workshop-list");
    expect(screen.getByTestId("workshop-list")).toBeDefined();
    expect(screen.getByText("Momentum draft")).toBeDefined();
  });

  it("auto-selects the newest live workshop and renders the session runtime instead of a raw uuid list", async () => {
    const rawWorkshopId = "3f6d1a7e-91c9-4c25-90be-c7a3ef9776e6";
    vi.mocked(workshopsModule.listWorkshops).mockResolvedValue([
      {
        spec_version: "1.0",
        workshop_id: rawWorkshopId,
        operator_id: "operator-001",
        status: "open",
        subject: {
          kind: "free_form",
          ref: rawWorkshopId,
        },
        created_at: "2026-07-08T00:00:00Z",
        metadata: { updated_at: "2026-07-08T00:00:00Z" },
      } as StrategyWorkshop,
    ]);
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      spec_version: "1.0",
      workshop_id: rawWorkshopId,
      operator_id: "operator-001",
      status: "open",
      subject: {
        kind: "free_form",
        ref: rawWorkshopId,
        title: "Live Strategy Workshop",
      },
      created_at: "2026-07-08T00:00:00Z",
    } as StrategyWorkshop);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([
      {
        spec_version: "1.0",
        card_id: "card-001",
        card_type: "next_question",
        workshop_id: rawWorkshopId,
        sequence_no: 1,
        status: "action_required",
        title: "Define entry rule",
        payload: {},
        created_at: "2026-07-08T00:00:00Z",
      },
    ]);
    vi.mocked(workshopsModule.listWorkshopEvents).mockResolvedValue({
      items: [
        {
          spec_version: "1.0",
          event_id: "event-001",
          event_type: "workshop.message.accepted",
          aggregate_type: "strategy_workshop",
          aggregate_id: rawWorkshopId,
          sequence_no: 1,
          event_time: "2026-07-08T00:00:00Z",
          emitted_at: "2026-07-08T00:00:00Z",
          trace_id: "trace-001",
          idempotency_key: "idem-001",
          payload: {},
        },
      ],
    });

    render(<StrategyWorkshopPage />);

    await screen.findByTestId("selected-workshop-runtime");
    await waitFor(() => {
      expect(screen.getByTestId("strategy-workshop-runtime-header").getAttribute("aria-label")).toBe(
        "Live Strategy Workshop status",
      );
    });

    expect(workshopsModule.getWorkshop).toHaveBeenCalledWith(rawWorkshopId);
    expect(workshopsModule.listWorkshopCards).toHaveBeenCalledWith(rawWorkshopId);
    expect(workshopsModule.listWorkshopEvents).toHaveBeenCalledWith(rawWorkshopId);
    expect(screen.getByTestId("workshop-card-summary").textContent).toContain("Cards: 1");
    expect(screen.getByTestId("workshop-event-summary").textContent).toContain("Events: 1");
    expect(screen.getByTestId("strategy-workshop-runtime-header").textContent).not.toContain(
      "Live Strategy Workshop",
    );
    expect(screen.queryByText(rawWorkshopId)).toBeNull();
  });

  it("selects another workshop from the live list and loads that runtime", async () => {
    const older = { ...MOCK_WORKSHOP, workshop_id: "ws-old", created_at: "2026-06-01T00:00:00Z" };
    const newer = {
      ...MOCK_WORKSHOP,
      workshop_id: "ws-new",
      subject: { ...MOCK_WORKSHOP.subject, title: "Newest draft" },
      created_at: "2026-07-08T00:00:00Z",
    };
    vi.mocked(workshopsModule.listWorkshops).mockResolvedValue([older, newer]);
    vi.mocked(workshopsModule.getWorkshop).mockImplementation(async (workshopId) => ({
      ...MOCK_WORKSHOP,
      workshop_id: workshopId,
      subject: {
        ...MOCK_WORKSHOP.subject,
        title: workshopId === "ws-old" ? "Older draft" : "Newest draft",
      },
    }));

    render(<StrategyWorkshopPage />);

    await screen.findByText("Newest draft");
    fireEvent.click(screen.getByTestId("workshop-item-ws-old"));

    await waitFor(() => {
      expect(workshopsModule.getWorkshop).toHaveBeenCalledWith("ws-old");
      expect(screen.getByTestId("strategy-workshop-runtime-header").getAttribute("aria-label")).toBe(
        "Older draft status",
      );
    });
    expect(screen.queryByText("Older draft")).toBeNull();
  });

  it("renders the session view when workshopId is provided", () => {
    vi.mocked(workshopsModule.getWorkshop).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.listWorkshopCards).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.listWorkshopEvents).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    expect(screen.getByTestId("strategy-workshop-page-session")).toBeDefined();
  });

  it("renders the conversation and completeness rail in session view", () => {
    vi.mocked(workshopsModule.getWorkshop).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.listWorkshopCards).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.listWorkshopEvents).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    expect(screen.getByTestId("workshop-conversation")).toBeDefined();
    expect(screen.getByTestId("completeness-rail")).toBeDefined();
  });

  it("uses an explicit conversation/readiness selector and collapsible composer context", () => {
    vi.mocked(workshopsModule.getWorkshop).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.listWorkshopCards).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.listWorkshopEvents).mockReturnValue(new Promise(() => {}));

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const page = screen.getByTestId("strategy-workshop-page-session");
    const conversation = screen.getByTestId("workshop-conversation-pane");
    const readiness = screen.getByTestId("completeness-rail");
    const options = screen.getByTestId("workshop-composer-options");
    const optionsToggle = screen.getByTestId("workshop-composer-options-toggle");

    expect(page.getAttribute("data-mobile-workshop-pane")).toBe("conversation");
    expect(conversation.getAttribute("data-mobile-pane-hidden")).toBe("false");
    expect(readiness.getAttribute("data-mobile-pane-hidden")).toBe("true");
    expect(options.getAttribute("data-mobile-collapsed")).toBe("true");
    expect(optionsToggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(optionsToggle);
    expect(options.getAttribute("data-mobile-collapsed")).toBe("false");
    expect(optionsToggle.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Next question & readiness" }));
    expect(page.getAttribute("data-mobile-workshop-pane")).toBe("readiness");
    expect(conversation.getAttribute("data-mobile-pane-hidden")).toBe("true");
    expect(readiness.getAttribute("data-mobile-pane-hidden")).toBe("false");
  });

  it("keeps the hosted raw snapshot rail aligned without rendering legacy cards as Persona truth", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      ...MOCK_WORKSHOP,
      workshop_id: LIVE_COMPLETENESS_SNAPSHOT.workshop_id,
    });
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(LIVE_COMPLETENESS_SNAPSHOT);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([LIVE_COMPLETENESS_CARD]);

    render(<StrategyWorkshopPage workshopId={LIVE_COMPLETENESS_SNAPSHOT.workshop_id} />);

    expect((await screen.findByTestId("completeness-overall-grade")).textContent).toBe("完整");
    expect(screen.getByTestId("completeness-overall-grade")).toBeVisible();
    expect(screen.getByText("58%")).toBeDefined();
    expect(screen.getByTestId("completeness-progress-counts")).toHaveTextContent("已確認 7・部分 0・尚缺 5");
    expect(screen.queryByText("NaN%")).toBeNull();
    expect(screen.queryByTestId("completeness-grade")).toBeNull();
    expect(screen.queryByTestId("workshop-readiness")).toBeNull();
    expect(screen.queryByText("Strategy completeness updated")).toBeNull();
    expect(screen.getByTestId("daily-interactions-empty")).toBeDefined();
  });

  it("refreshes the raw snapshot and derived card together after completeness events", async () => {
    let handleEvent: ((event: WorkshopStreamEvent) => void) | undefined;
    vi.mocked(workshopsModule.openWorkshopStream).mockImplementation((_workshopId, onEvent) => {
      handleEvent = onEvent;
      return () => undefined;
    });
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(LIVE_COMPLETENESS_SNAPSHOT);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([LIVE_COMPLETENESS_CARD]);

    render(<StrategyWorkshopPage workshopId={LIVE_COMPLETENESS_SNAPSHOT.workshop_id} />);

    await waitFor(() => expect(handleEvent).toBeDefined());
    expect(workshopsModule.getWorkshopCompleteness).toHaveBeenCalledTimes(1);
    expect(workshopsModule.listWorkshopCards).toHaveBeenCalledTimes(1);

    act(() => {
      handleEvent?.({
        spec_version: "1.0",
        event_id: "event-completeness-updated-001",
        event_type: "workshop.completeness.updated",
        aggregate_type: "strategy_workshop",
        aggregate_id: LIVE_COMPLETENESS_SNAPSHOT.workshop_id,
        sequence_no: 1,
        event_time: "2026-07-13T12:38:05Z",
        emitted_at: "2026-07-13T12:38:05Z",
        trace_id: "trace-completeness-updated-001",
        idempotency_key: "idem-completeness-updated-001",
        payload: {},
      });
    });

    await waitFor(() => {
      expect(workshopsModule.getWorkshopCompleteness).toHaveBeenCalledTimes(2);
      expect(workshopsModule.listWorkshopCards).toHaveBeenCalledTimes(2);
    });
  });

  it("renders the servant composer in session view", () => {
    vi.mocked(workshopsModule.getWorkshop).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.listWorkshopCards).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.listWorkshopEvents).mockReturnValue(new Promise(() => {}));
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    expect(screen.getByTestId("servant-composer")).toBeDefined();
  });

  it("records the reconstruction response identity before reading canonical Strategy and Registry identities", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);
    vi.mocked(workshopsModule.listWorkshopVersions).mockResolvedValue({
      data: {
        versions: [{
          version: {
            workshop_version_id: "workshop-version-002",
            workshop_id: "ws-abc",
            strategy_id: "strategy-canonical-001",
            strategy_spec_registry_id: "registry-canonical-002",
            parent_workshop_version_id: null,
            source_event_id: null,
            sequence_no: 2,
            document_sha256: "sha256-canonical",
            created_by: "user-001",
            created_at: "2026-08-20T00:00:00Z",
          },
          strategy_spec: {
            entry: {
              registry_id: "registry-canonical-002",
              strategy_id: "strategy-canonical-001",
              version: "2",
              metadata: { strategy_spec: {} },
            },
          },
        }],
        selected_version_id: "workshop-version-002",
        active_strategy_spec_registry_id: "registry-canonical-002",
      },
      meta: {},
    } as never);
    vi.mocked(workshopsModule.reconstructWorkshopStrategy).mockResolvedValue({
      data: { reconstruction_id: "reconstruction-canonical-001" },
      meta: {},
    } as never);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "What evidence is missing?" },
    });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    await waitFor(() => {
      expect(interaction.resolveContext).toHaveBeenCalledWith(
        expect.objectContaining({
          workshop_id: "ws-abc",
          context_refs: expect.arrayContaining([
            { type: "workshop", id: "ws-abc" },
            { type: "persona", id: "per_quant" },
          ]),
        }),
        expect.objectContaining({ resolutionSessionId: expect.stringMatching(/^[A-Za-z0-9._:-]+$/) }),
      );
      expect(interaction.participants).toHaveBeenCalledWith(expect.objectContaining({ workshop_id: "ws-abc", mode: "ask" }));
      expect(submitDailyInteraction).toHaveBeenCalledWith(expect.objectContaining({
        workshop_id: "ws-abc",
        human_request: expect.objectContaining({ mode: "ask", request_text: "What evidence is missing?" }),
        context_snapshot: expect.objectContaining({ selected_persona_ids: ["per_quant", "per_macro", "per_risk"] }),
      }));
    });
    const resolutionSessions = vi.mocked(interaction.resolveContext).mock.calls
      .filter(([request]) => request.workshop_id === "ws-abc")
      .map(([, options]) => options?.resolutionSessionId);
    expect(resolutionSessions.length).toBeGreaterThanOrEqual(2);
    expect(new Set(resolutionSessions).size).toBe(1);
    expect(vi.mocked(workshopsModule.listWorkshopEvents).mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(workshopsModule.reconstructWorkshopStrategy).toHaveBeenCalledWith("ws-abc");
    expect(workshopsModule.getWorkshopWithEtag).toHaveBeenCalledWith("ws-abc");
    expect(workshopsModule.postWorkshopMessage).toHaveBeenCalledWith(
      "ws-abc",
      { content: "What evidence is missing?" },
      { ifMatch: 'W/"workshop:ws-abc:v7"' },
    );
    expect(await screen.findByTestId("workshop-reconstruction-state")).toHaveAttribute(
      "data-reconstruction-state",
      "completed",
    );
    expect(screen.getByTestId("workshop-reconstruction-state")).toHaveTextContent(
      "Strategy reconstruction result recorded",
    );
    expect(screen.getByTestId("workshop-reconstruction-state")).toHaveAttribute(
      "data-reconstruction-id",
      "reconstruction-canonical-001",
    );
    expect(screen.getByTestId("workshop-strategy-spec-identity")).toHaveTextContent(
      "StrategySpec strategy-canonical-001 · registry-canonical-002 · 2",
    );
  });

  it("fails the reconstruction UI state when the BFF result omits reconstruction_id", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.reconstructWorkshopStrategy).mockResolvedValue({
      data: {},
      meta: {},
    } as never);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "Reject an unidentified reconstruction result" },
    });
    const submit = screen.getByTestId("servant-composer-submit");
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    await waitFor(() => {
      expect(workshopsModule.reconstructWorkshopStrategy).toHaveBeenCalledWith("ws-abc");
      expect(screen.getByTestId("workshop-reconstruction-state")).toHaveAttribute(
        "data-reconstruction-state",
        "failed",
      );
    });
    expect(screen.getByTestId("workshop-reconstruction-state")).toHaveTextContent(
      "Strategy reconstruction unavailable",
    );
    expect(screen.getByTestId("workshop-reconstruction-state")).not.toHaveAttribute(
      "data-reconstruction-id",
    );
    await waitFor(() => {
      expect(submitDailyInteraction).toHaveBeenCalledWith(expect.objectContaining({
        workshop_id: "ws-abc",
        human_request: expect.objectContaining({
          request_text: "Reject an unidentified reconstruction result",
        }),
      }));
    });
  });

  it("does not issue a Workshop write when the current readback omits its ETag", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.getWorkshopWithEtag).mockRejectedValue(
      new Error("Authoritative Workshop readback omitted its current ETag precondition."),
    );

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "Do not send without a current precondition" },
    });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    expect(await screen.findByTestId("servant-composer-error")).toHaveTextContent(
      "Authoritative Workshop readback omitted its current ETag precondition.",
    );
    expect(workshopsModule.postWorkshopMessage).not.toHaveBeenCalled();
    expect(workshopsModule.reconstructWorkshopStrategy).not.toHaveBeenCalled();
    expect(submitDailyInteraction).not.toHaveBeenCalled();
  });

  it("keeps a stale Workshop precondition failure visible and does not continue the journey", async () => {
    const staleEtag = 'W/"workshop:ws-abc:v7"';
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.getWorkshopWithEtag).mockResolvedValue({
      workshop: MOCK_WORKSHOP,
      etag: staleEtag,
    });
    vi.mocked(workshopsModule.postWorkshopMessage).mockRejectedValue(
      new Error("HTTP 409: Workshop version is stale"),
    );

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "Preserve the server's stale-precondition result" },
    });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    expect(await screen.findByTestId("servant-composer-error")).toHaveTextContent(
      "HTTP 409: Workshop version is stale",
    );
    expect(workshopsModule.postWorkshopMessage).toHaveBeenCalledWith(
      "ws-abc",
      { content: "Preserve the server's stale-precondition result" },
      { ifMatch: staleEtag },
    );
    expect(workshopsModule.reconstructWorkshopStrategy).not.toHaveBeenCalled();
    expect(submitDailyInteraction).not.toHaveBeenCalled();
  });

  it("retries the canonical event projection until a delayed message receipt is durable", async () => {
    let messageSubmitted = false;
    let receiptReadbackCalls = 0;
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.getWorkshopWithEtag).mockResolvedValue({
      workshop: MOCK_WORKSHOP,
      etag: 'W/"workshop:ws-abc:v7"',
    });
    vi.mocked(workshopsModule.postWorkshopMessage).mockImplementation(async () => {
      messageSubmitted = true;
      return { event_id: "evt-message-delayed", sequence_no: 8 };
    });
    vi.mocked(workshopsModule.listWorkshopEvents).mockImplementation(async () => {
      if (!messageSubmitted) return { items: [] } as never;
      receiptReadbackCalls += 1;
      return receiptReadbackCalls === 1
        ? { items: [] } as never
        : {
          items: [{
            event_id: "evt-message-delayed",
            event_type: "message",
            workshop_id: "ws-abc",
          }],
        } as never;
    });

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    await waitFor(() => expect(workshopsModule.listWorkshopEvents).toHaveBeenCalledWith("ws-abc"));
    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "Wait for the delayed durable event projection" },
    });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    await waitFor(() => expect(workshopsModule.reconstructWorkshopStrategy).toHaveBeenCalledWith("ws-abc"));
    expect(receiptReadbackCalls).toBeGreaterThanOrEqual(2);
    await waitFor(() => expect(submitDailyInteraction).toHaveBeenCalledWith(expect.objectContaining({
      workshop_id: "ws-abc",
      human_request: expect.objectContaining({ request_text: "Wait for the delayed durable event projection" }),
    })));
  });

  it("times out without reconstruction when the accepted message event never reaches canonical readback", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.getWorkshopWithEtag).mockResolvedValue({
      workshop: MOCK_WORKSHOP,
      etag: 'W/"workshop:ws-abc:v7"',
    });
    vi.mocked(workshopsModule.postWorkshopMessage).mockResolvedValue({
      event_id: "evt-message-awaiting-readback",
      sequence_no: 8,
    });
    vi.mocked(workshopsModule.listWorkshopEvents).mockResolvedValue({ items: [] });

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "Do not reconstruct before durable event readback" },
    });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    await waitFor(() => expect(workshopsModule.postWorkshopMessage).toHaveBeenCalledWith(
      "ws-abc",
      { content: "Do not reconstruct before durable event readback" },
      { ifMatch: 'W/"workshop:ws-abc:v7"' },
    ));
    await waitFor(() => expect(screen.getByTestId("servant-composer-error")).toHaveTextContent(
      "Workshop message receipt was not found in the durable event readback before the finite deadline; reconstruction has not been started.",
    ), { timeout: 12_000 });
    expect(vi.mocked(workshopsModule.listWorkshopEvents).mock.calls.length).toBeGreaterThanOrEqual(5);
    expect(workshopsModule.reconstructWorkshopStrategy).not.toHaveBeenCalled();
    expect(submitDailyInteraction).not.toHaveBeenCalled();
  }, 15_000);

  it("does not reconstruct a previous Workshop when its receipt projection resolves after navigation", async () => {
    let messageSubmitted = false;
    const pendingReadbacks = new Map<string, (value: { items: WorkshopStreamEvent[] }) => void>();
    vi.mocked(workshopsModule.getWorkshop).mockImplementation(async (id) => ({
      ...MOCK_WORKSHOP,
      workshop_id: id,
    }));
    vi.mocked(workshopsModule.getWorkshopWithEtag).mockResolvedValue({
      workshop: MOCK_WORKSHOP,
      etag: 'W/"workshop:ws-abc:v7"',
    });
    vi.mocked(workshopsModule.postWorkshopMessage).mockImplementation(async () => {
      messageSubmitted = true;
      return { event_id: "evt-message-route-change", sequence_no: 8 };
    });
    vi.mocked(workshopsModule.listWorkshopEvents).mockImplementation((id) => {
      if (!messageSubmitted) return Promise.resolve({ items: [] } as never);
      return new Promise((resolve) => {
        pendingReadbacks.set(id, resolve as (value: { items: WorkshopStreamEvent[] }) => void);
      }) as never;
    });

    const { rerender } = render(<StrategyWorkshopPage workshopId="ws-abc" />);
    await waitFor(() => expect(workshopsModule.listWorkshopEvents).toHaveBeenCalledWith("ws-abc"));
    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "Do not reconstruct after changing Workshops" },
    });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));
    await waitFor(() => expect(pendingReadbacks.get("ws-abc")).toBeDefined());

    rerender(<StrategyWorkshopPage workshopId="ws-def" />);
    await act(async () => {
      pendingReadbacks.get("ws-abc")?.({
        items: [{
          spec_version: "1.0",
          event_id: "evt-message-route-change",
          event_type: "workshop.message.accepted",
          aggregate_type: "strategy_workshop",
          aggregate_id: "ws-abc",
          sequence_no: 8,
          event_time: "2026-07-08T00:00:00Z",
          emitted_at: "2026-07-08T00:00:00Z",
          trace_id: "trace-message-route-change",
          idempotency_key: "idem-message-route-change",
          payload: {},
        }],
      });
      await Promise.resolve();
    });

    await act(async () => {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 25));
    });
    expect(workshopsModule.reconstructWorkshopStrategy).not.toHaveBeenCalled();
    expect(submitDailyInteraction).not.toHaveBeenCalled();
  });

  it("keeps the composer available when a non-authoritative session rail read remains pending", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopCards).mockReturnValue(new Promise(() => {}));

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const input = await screen.findByTestId("servant-composer-input");
    await waitFor(() => expect(input).not.toBeDisabled());
    fireEvent.change(input, { target: { value: "Composer remains usable" } });
    expect(input).toHaveValue("Composer remains usable");
  });

  it("keeps a context-error draft editable and blocks click and Ctrl+Enter until an explicit retry resolves", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(interaction.resolveContext).mockRejectedValue(new Error("resolver temporarily unavailable"));

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const input = await screen.findByTestId("servant-composer-input");
    fireEvent.change(input, { target: { value: "Preserve this draft across context retry" } });
    const reason = await screen.findByTestId("servant-composer-submit-disabled-reason");
    await waitFor(() => expect(reason).toHaveAttribute("data-reason-code", "context_error"));
    expect(input).not.toBeDisabled();

    fireEvent.click(screen.getByTestId("servant-composer-submit"));
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(submitDailyInteraction).not.toHaveBeenCalled();

    vi.mocked(interaction.resolveContext).mockImplementation(resolvedContextFixture);
    fireEvent.click(screen.getByTestId("servant-composer-context-retry"));

    await waitFor(() => expect(screen.getByTestId("servant-composer-submit")).toBeEnabled());
    expect(input).toHaveValue("Preserve this draft across context retry");
    expect(interaction.resolveContext).toHaveBeenCalledTimes(2);
  });

  it("normalizes a PostgreSQL Workshop cutoff and recovers the exact hosted 422 on retry", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      ...MOCK_WORKSHOP,
      strategy_id: "strategy-a",
      active_strategy_spec_registry_id: "spec-v3",
      created_at: "2026-07-18 08:36:47+00",
      metadata: {},
    } as StrategyWorkshop);
    let rejectedPropose = false;
    vi.mocked(interaction.resolveContext).mockImplementation((body) => {
      if (body.initial_mode === "propose_action" && !rejectedPropose) {
        rejectedPropose = true;
        return Promise.reject(new Error(
          "VALIDATION_FAILED: REQUEST_VALIDATION_ERROR at body.evidence_cutoff",
        ));
      }
      return resolvedContextFixture(body);
    });

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const input = await screen.findByTestId("servant-composer-input");
    fireEvent.change(input, { target: { value: "Preserve the bounded measure draft" } });
    await waitFor(() => expect(interaction.resolveContext).toHaveBeenCalledWith(
      expect.objectContaining({ initial_mode: "ask" }),
      expect.objectContaining({ resolutionSessionId: expect.any(String) }),
    ));

    fireEvent.keyDown(screen.getByTestId("mode-selector"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /Propose \(Candidate Measure\)/i }));

    const reason = await screen.findByTestId("servant-composer-submit-disabled-reason");
    await waitFor(() => expect(reason).toHaveAttribute("data-reason-code", "context_error"));
    const failedRequest = vi.mocked(interaction.resolveContext).mock.calls
      .map(([request]) => request)
      .find((request) => request.initial_mode === "propose_action");
    expect(failedRequest).toEqual(expect.objectContaining({
      evidence_cutoff: "2026-07-18T08:36:47.000Z",
      initial_mode: "propose_action",
    }));
    expect(input).toHaveValue("Preserve the bounded measure draft");

    fireEvent.click(screen.getByTestId("servant-composer-context-retry"));

    await waitFor(() => expect(screen.getByTestId("servant-composer-submit")).toBeEnabled());
    expect(vi.mocked(interaction.resolveContext).mock.calls.filter(
      ([request]) => request.initial_mode === "propose_action",
    )).toHaveLength(2);
  });

  it("waits for current Propose eligibility before resolving the same ordered participant IDs", async () => {
    const sameParticipants = {
      data: {
        included: [{
          persona_id: "per_quant",
          display_name: "Quant Architect",
          eligible: true,
          reasons: [],
          recommended: true,
          participant_snapshot: {
            persona_id: "per_quant",
            persona_version: "1",
            session_persona_id: "session-quant",
            display_name: "Quant Architect",
            provider_agent_id: "agent-quant",
            workspace_id: "workspace-quant",
            environment_ceiling: "paper" as const,
            capability_snapshot: ["persona_opinion"],
            captured_at: "2026-07-17T00:00:00Z",
          },
        }],
        excluded: [],
      },
    };
    let resolveProposeEligibility!: (value: typeof sameParticipants) => void;
    const proposeEligibility = new Promise<typeof sameParticipants>((resolve) => {
      resolveProposeEligibility = resolve;
    });
    let eligibilityCall = 0;
    vi.mocked(interaction.participants).mockImplementation(() => {
      eligibilityCall += 1;
      return eligibilityCall === 1 ? Promise.resolve(sameParticipants) : proposeEligibility;
    });
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      ...MOCK_WORKSHOP,
      strategy_id: "strategy-a",
      active_strategy_spec_registry_id: "spec-v3",
    } as StrategyWorkshop);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const input = await screen.findByTestId("servant-composer-input");
    fireEvent.change(input, { target: { value: "Propose only after current eligibility" } });
    await waitFor(() => expect(interaction.resolveContext).toHaveBeenCalledWith(
      expect.objectContaining({ initial_mode: "ask", selected_persona_ids: ["per_quant"] }),
      expect.any(Object),
    ));

    fireEvent.keyDown(screen.getByTestId("mode-selector"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /Propose \(Candidate Measure\)/i }));
    await waitFor(() => expect(interaction.participants).toHaveBeenCalledTimes(2));

    expect(vi.mocked(interaction.resolveContext).mock.calls.some(
      ([request]) => request.initial_mode === "propose_action",
    )).toBe(false);
    await waitFor(() => expect(screen.getByTestId("servant-composer-submit-disabled-reason"))
      .toHaveAttribute("data-reason-code", "eligibility_loading"));

    await act(async () => resolveProposeEligibility(sameParticipants));

    await waitFor(() => expect(screen.getByTestId("servant-composer-submit")).toBeEnabled());
    expect(vi.mocked(interaction.resolveContext).mock.calls.filter(
      ([request]) => request.initial_mode === "propose_action",
    )).toHaveLength(1);
    expect(input).toHaveValue("Propose only after current eligibility");
  });

  it("ignores stale ask eligibility after Propose wins and submits the exact strategy version without losing the draft", async () => {
    let resolveAsk!: (value: Awaited<ReturnType<typeof interaction.participants>>) => void;
    let resolvePropose!: (value: Awaited<ReturnType<typeof interaction.participants>>) => void;
    const askPending = new Promise<Awaited<ReturnType<typeof interaction.participants>>>((resolve) => { resolveAsk = resolve; });
    const proposePending = new Promise<Awaited<ReturnType<typeof interaction.participants>>>((resolve) => { resolvePropose = resolve; });
    const eligibilityFor = (personaId: string) => ({
      data: {
        included: [{
          persona_id: personaId,
          display_name: personaId,
          eligible: true,
          reasons: [],
          recommended: false,
          participant_snapshot: {
            persona_id: personaId,
            persona_version: "1",
            session_persona_id: `session-${personaId}`,
            display_name: personaId,
            provider_agent_id: `agent-${personaId}`,
            workspace_id: `workspace-${personaId}`,
            environment_ceiling: "paper" as const,
            capability_snapshot: ["persona_opinion"],
            captured_at: "2026-07-17T00:00:00Z",
          },
        }],
        excluded: [],
      },
    });
    let eligibilityCall = 0;
    vi.mocked(interaction.participants).mockImplementation(() => {
      eligibilityCall += 1;
      if (eligibilityCall === 1) return askPending;
      if (eligibilityCall === 2) return proposePending;
      return Promise.resolve(eligibilityFor("per_propose"));
    });
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      ...MOCK_WORKSHOP,
      strategy_id: "strategy-a",
      active_strategy_spec_registry_id: "spec-v3",
    } as StrategyWorkshop);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const input = await screen.findByTestId("servant-composer-input");
    fireEvent.change(input, { target: { value: "Propose the bounded measure" } });
    await waitFor(() => expect(interaction.participants).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(screen.getByTestId("mode-selector"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /Propose \(Candidate Measure\)/i }));
    await waitFor(() => expect(interaction.participants).toHaveBeenCalledTimes(2));

    await act(async () => resolvePropose(eligibilityFor("per_propose")));
    await waitFor(() => expect(screen.getByTestId("servant-composer-submit")).toBeEnabled());
    await act(async () => resolveAsk(eligibilityFor("per_stale_ask")));

    expect(input).toHaveValue("Propose the bounded measure");
    expect(screen.queryByText("per_stale_ask")).not.toBeInTheDocument();
    expect(screen.getByText("per_propose")).toBeInTheDocument();
    expect(screen.getByTestId("servant-composer-submit")).toBeEnabled();
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    await waitFor(() => expect(submitDailyInteraction).toHaveBeenCalledWith(expect.objectContaining({
      human_request: expect.objectContaining({ mode: "propose_action", request_text: "Propose the bounded measure" }),
      context_snapshot: expect.objectContaining({
        strategy_ref: { strategy_id: "strategy-a", version_id: "spec-v3" },
        selected_persona_ids: ["per_propose"],
      }),
      participants: [expect.objectContaining({ persona_id: "per_propose" })],
    })));
  });

  it.each([
    ["ask", "ask"],
    ["challenge", "challenge"],
    ["compare", "consult"],
    ["propose_action", "propose_action"],
    ["reflect", "reflect"],
  ] as const)("submits a durable %s deep-link entry with authoritative context", async (mode, eligibilityMode) => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);
    render(<StrategyWorkshopPage
      entry={{
        mode,
        participantIds: ["per_quant"],
        picker: mode === "compare" ? "recommended" : "named",
        returnTo: "/management/personas/per_quant",
        source: { kind: "persona", id: "per_quant" },
        targetStrategy: mode === "propose_action" ? { id: "strategy-a", version: "spec-v3" } : undefined,
        environment: "research",
        evidenceCutoff: "2026-07-17T01:02:03Z",
      }}
      workshopId="ws-abc"
    />);

    const input = await screen.findByTestId("servant-composer-input");
    await waitFor(() => expect(input).not.toBeDisabled());
    fireEvent.change(input, { target: { value: `Run ${mode} from Persona Detail` } });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    await waitFor(() => expect(submitDailyInteraction).toHaveBeenCalledWith(expect.objectContaining({
      human_request: expect.objectContaining({ mode }),
      context_snapshot: expect.objectContaining({
        evidence_cutoff: "2026-07-17T01:02:03.000Z",
        return_route: "/management/personas/per_quant",
        selected_persona_ids: mode === "compare" ? ["per_quant", "per_macro"] : ["per_quant"],
      }),
    })));
    expect(interaction.participants).toHaveBeenCalledWith(expect.objectContaining({
      environment: "research",
      mode: eligibilityMode,
    }));
    if (mode === "propose_action") {
      expect(interaction.resolveContext).toHaveBeenCalledWith(
        expect.objectContaining({
          context_refs: expect.arrayContaining([{ type: "strategy", id: "strategy-a", version_id: "spec-v3" }]),
          environment: "research",
        }),
        expect.objectContaining({ resolutionSessionId: expect.any(String) }),
      );
    }
  });

  it("preserves a draft while gating pointer and keyboard submission until the canonical Workshop is loaded", async () => {
    let resolveWorkshop!: (workshop: StrategyWorkshop) => void;
    const workshopPending = new Promise<StrategyWorkshop>((resolve) => {
      resolveWorkshop = resolve;
    });
    vi.mocked(workshopsModule.getWorkshop).mockReturnValueOnce(workshopPending);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);

    render(<StrategyWorkshopPage entry={{ mode: "ask", participantIds: ["per_quant"], picker: "named" }} workshopId="ws-abc" />);

    const input = await screen.findByTestId("servant-composer-input");
    const submit = screen.getByTestId("servant-composer-submit");
    expect(input).not.toBeDisabled();
    expect(submit).toBeDisabled();
    expect(screen.getByTestId("servant-composer-submit-disabled-reason")).toHaveAttribute(
      "data-reason-code",
      "workshop_loading",
    );

    fireEvent.change(input, { target: { value: "Submit only after the Workshop is ready" } });

    fireEvent.click(submit);
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(interaction.resolveContext).not.toHaveBeenCalled();
    expect(submitDailyInteraction).not.toHaveBeenCalled();

    await act(async () => {
      resolveWorkshop(MOCK_WORKSHOP);
      await workshopPending;
    });
    await waitFor(() => expect(interaction.participants).toHaveBeenCalled());
    expect(input).toHaveValue("Submit only after the Workshop is ready");

    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });

    await waitFor(() => expect(submitDailyInteraction).toHaveBeenCalledWith(expect.objectContaining({
      workshop_id: "ws-abc",
      human_request: expect.objectContaining({ request_text: "Submit only after the Workshop is ready" }),
      context_snapshot: expect.objectContaining({ selected_persona_ids: ["per_quant"] }),
    })));
  });

  it("uses the live session's immutable strategy pointers for propose-action context", async () => {
    const liveSession = {
      ...MOCK_WORKSHOP,
      strategy_id: "strategy-stable-9",
      active_strategy_spec_registry_id: "strategy-registry-9",
      selected_version_id: "workshop-version-link-4",
    } as StrategyWorkshop;
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(liveSession);
    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "Propose a bounded candidate measure" },
    });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    await waitFor(() => expect(interaction.resolveContext).toHaveBeenCalledWith(
      expect.objectContaining({
        workshop_id: "ws-abc",
        context_refs: expect.arrayContaining([{
          type: "strategy",
          id: "strategy-stable-9",
          version_id: "strategy-registry-9",
        }]),
      }),
      expect.objectContaining({ resolutionSessionId: expect.any(String) }),
    ));
  });

  it("fails closed instead of treating a Registry version as a stable strategy id", async () => {
    const sessionWithoutStableStrategyId = {
      ...MOCK_WORKSHOP,
      active_strategy_spec_registry_id: "strategy-registry-only",
      selected_version_id: "workshop-version-link-only",
    } as StrategyWorkshop;
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(sessionWithoutStableStrategyId);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "Ask without inventing a strategy identity" },
    });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    await waitFor(() => expect(interaction.resolveContext).toHaveBeenCalled());
    const request = vi.mocked(interaction.resolveContext).mock.calls.at(-1)?.[0];
    expect(request?.context_refs).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "strategy" }),
    ]));
  });

  it("fails closed when a deep-linked Persona is no longer eligible", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);
    vi.mocked(interaction.participants).mockResolvedValueOnce({
      data: { included: [], excluded: [{ persona_id: "per_quant", display_name: "Quant", eligible: false, reasons: ["capability_missing"], recommended: false }] },
    });

    render(<StrategyWorkshopPage entry={{ mode: "ask", participantIds: ["per_quant"], picker: "named" }} workshopId="ws-abc" />);
    await waitFor(() => expect(screen.getByTestId("eligibility-explanation").textContent).toContain("0 canonical eligible"));
    expect(screen.getByTestId("servant-composer-submit")).toBeDisabled();
  });

  it("rejects an interaction response that claims execution authority", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);
    vi.mocked(submitDailyInteraction).mockRejectedValueOnce(new Error("The interaction response violated the no-execution authority boundary."));

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    fireEvent.change(await screen.findByTestId("servant-composer-input"), {
      target: { value: "Place this trade directly" },
    });
    fireEvent.click(screen.getByTestId("servant-composer-submit"));

    expect(await screen.findByTestId("servant-composer-error")).toHaveTextContent(
      "The interaction response violated the no-execution authority boundary.",
    );
    expect(vi.mocked(workshopsModule.listWorkshopCards).mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(vi.mocked(workshopsModule.listWorkshopEvents).mock.calls.length).toBeGreaterThanOrEqual(1);
    // The Workshop message and its reconstruction already reached durable readback
    // before the daily-interaction submission failed; the message receipt remains
    // truthfully "succeeded" while the separate Persona receipt records the failure.
    expect(screen.getByTestId("message-receipt-state")).toHaveAttribute("data-message-receipt", "succeeded");
    expect(screen.getByTestId("persona-receipt-state")).toHaveAttribute("data-persona-receipt", "failed");
    expect(screen.getByTestId("workshop-reconstruction-state")).toHaveAttribute("data-reconstruction-state", "completed");
    expect(screen.getByTestId("servant-composer-input")).toHaveValue("Place this trade directly");
  });

  it("enables Add to Trading Room only when the trading-room readiness gate passes and a route handler exists", async () => {
    const onAddToTradingRoom = vi.fn();
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(TRADING_ROOM_READY);

    render(<StrategyWorkshopPage onAddToTradingRoom={onAddToTradingRoom} workshopId="ws-abc" />);

    const button = await screen.findByTestId("add-to-trading-room-btn");
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByTestId("workshop-readiness-summary").textContent).toBe("Readiness: trading_room");
    expect(screen.getByTestId("readiness-gate-trading_room")).toHaveAttribute("data-readiness-state", "ready");
    expect(screen.queryByTestId("workshop-readiness")).toBeNull();
    fireEvent.click(button);

    expect(onAddToTradingRoom).toHaveBeenCalledTimes(1);
    expect(onAddToTradingRoom).toHaveBeenCalledWith({
      assessedAt: "2026-07-04T00:00:00Z",
      readinessAssessmentId: "ready-001",
      readinessGate: "trading_room",
      strategyId: "strat-001",
      strategyVersion: "reg-001",
      workshopId: "ws-abc",
      workshopVersionId: "wsv-001",
    });
  });

  it("keeps Add to Trading Room disabled when live readiness is blocked before trading_room", async () => {
    const onAddToTradingRoom = vi.fn();
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(BLOCKED_READINESS);

    render(<StrategyWorkshopPage onAddToTradingRoom={onAddToTradingRoom} workshopId="ws-abc" />);

    const button = await screen.findByTestId("add-to-trading-room-btn");
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByTestId("add-to-trading-room-reason").textContent).toContain("full_validation");
    fireEvent.click(button);
    expect(onAddToTradingRoom).not.toHaveBeenCalled();
  });

  it("keeps Add to Trading Room disabled when readiness lacks a strategy id", async () => {
    const onAddToTradingRoom = vi.fn();
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(MISSING_STRATEGY_ID_READINESS);

    render(<StrategyWorkshopPage onAddToTradingRoom={onAddToTradingRoom} workshopId="ws-abc" />);

    const button = await screen.findByTestId("add-to-trading-room-btn");
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByTestId("add-to-trading-room-reason").textContent).toContain("missing strategy id");
    fireEvent.click(button);
    expect(onAddToTradingRoom).not.toHaveBeenCalled();
  });

  it("keeps Add to Trading Room disabled when the route handler is missing", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(TRADING_ROOM_READY);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const button = await screen.findByTestId("add-to-trading-room-btn");
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
  });

  it("calls listWorkshops through the BFF module (not direct fetch)", () => {
    vi.mocked(workshopsModule.listWorkshops).mockReturnValue(new Promise(() => {}));
    render(<StrategyWorkshopPage />);
    expect(workshopsModule.listWorkshops).toHaveBeenCalled();
  });

  it("renders the Context Bar, Mode Selector, and Participant Picker in session view", () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      spec_version: "1.0",
      workshop_id: "ws-abc",
      operator_id: "operator-001",
      status: "open",
      subject: { kind: "strategy_spec", ref: "stg_001", title: "Quant Alpha" },
      created_at: "2026-06-01T00:00:00Z",
    } as unknown as StrategyWorkshop);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    expect(screen.getByTestId("context-bar")).toBeDefined();
    expect(screen.getByTestId("mode-selector")).toBeDefined();
    expect(screen.getByTestId("participant-picker")).toBeDefined();
    expect(screen.getByTestId("eligibility-explanation")).toBeDefined();
    expect(screen.getByLabelText("Interaction Mode")).toBe(screen.getByTestId("mode-selector"));
    expect(screen.getByLabelText("Participants")).toBe(screen.getByTestId("participant-picker"));
    expect(screen.getByLabelText("Persona interaction request")).toBe(screen.getByTestId("servant-composer-input"));
  });

  it("keeps the desktop composer compact with the optional tools behind one disclosure (FE-AGORA-SCROLL-OWNERS-20261201)", () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      spec_version: "1.0",
      workshop_id: "ws-abc",
      operator_id: "operator-001",
      status: "open",
      subject: { kind: "strategy_spec", ref: "stg_001", title: "Quant Alpha" },
      created_at: "2026-06-01T00:00:00Z",
    } as unknown as StrategyWorkshop);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    const composer = screen.getByTestId("servant-composer");
    const tools = screen.getByTestId("workshop-composer-tools");
    const toggle = screen.getByTestId("workshop-composer-tools-toggle");
    expect(composer.contains(tools)).toBe(true);
    for (const testId of [
      "workshop-composer-options",
      "context-bar",
      "mode-selector",
      "participant-picker",
      "research-plan-panel",
      "workshop-deliberative-meetings",
      "workshop-command-buttons",
    ]) {
      expect(tools.contains(screen.getByTestId(testId)), testId).toBe(true);
    }
    // The narrow options toggle still lives in the same group (unchanged below 900 px).
    expect(tools.contains(screen.getByTestId("workshop-composer-options-toggle"))).toBe(true);
    // Pinned parts stay outside the disclosure.
    expect(tools.contains(screen.getByTestId("servant-default-composer-badge"))).toBe(false);
    expect(tools.contains(screen.getByTestId("servant-composer-input"))).toBe(false);
    expect(tools.contains(screen.getByTestId("servant-composer-submit"))).toBe(false);
    expect(tools.contains(screen.getByTestId("servant-composer-submit-disabled-reason"))).toBe(false);

    expect(toggle.getAttribute("aria-controls")).toBe(tools.id);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(tools.getAttribute("data-desktop-collapsed")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(tools.getAttribute("data-desktop-collapsed")).toBe("false");
    fireEvent.click(toggle);
    expect(tools.getAttribute("data-desktop-collapsed")).toBe("true");

    // The sr-only label sits in a positioned input row and still names the textarea.
    const inputRow = screen.getByTestId("servant-composer-input-row");
    expect(inputRow.className).toContain("relative");
    expect(inputRow.querySelector("label.sr-only")).not.toBeNull();
    expect(screen.getByLabelText("Persona interaction request")).toBe(screen.getByTestId("servant-composer-input"));
  });

  it("keeps the live session renderable when a legacy workshop omits its subject", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      spec_version: "1.0",
      workshop_id: "ws-legacy",
      operator_id: "operator-001",
      status: "open",
      created_at: "2026-06-01T00:00:00Z",
    } as unknown as StrategyWorkshop);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);

    render(<StrategyWorkshopPage workshopId="ws-legacy" />);

    const contextBar = await screen.findByTestId("context-bar");
    expect(contextBar.textContent).toContain("Focused object: workshop:ws-legacy");
    expect(screen.getByTestId("strategy-workshop-page-session")).toBeDefined();
  });

  it("renders only the governed proposal explicitly linked by the route", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);

    render(<StrategyWorkshopPage governedProposalId="prop-pint-010" workshopId="ws-abc" />);

    expect(await screen.findByTestId("connected-governed-proposal")).toHaveTextContent("prop-pint-010");
  });

  it("renders provider degradation only from authoritative daily readback, with no simulator toggles", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      spec_version: "1.0",
      workshop_id: "ws-abc",
      operator_id: "operator-001",
      status: "open",
      subject: { kind: "strategy_spec", ref: "stg_001", title: "Quant Alpha" },
      created_at: "2026-06-01T00:00:00Z",
    } as unknown as StrategyWorkshop);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);

    vi.mocked(listDailyInteractions).mockResolvedValueOnce([{
      interaction_id: "degraded-1", workshop_id: "ws-abc", status: "degraded",
      human_request: { mode: "ask", request_text: "Question", submitted_at: "2026-07-17T00:00:00Z" },
      participants: [], provider_invocations: [], opinions: [], synthesis: null,
      missing_participant_ids: [], degraded_participant_ids: [], candidate_proposal_links: [], audit_refs: [],
    } as never]);
    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    expect(await screen.findByTestId("warning-degraded")).toBeDefined();
    expect(screen.queryByTestId("toggle-stale-btn")).toBeNull();
    expect(screen.queryByTestId("toggle-degraded-btn")).toBeNull();
    expect(screen.queryByTestId("toggle-denied-btn")).toBeNull();
  });

  it("does not present legacy workshop Persona cards as v1.9 provider truth", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      spec_version: "1.0",
      workshop_id: "ws-abc",
      operator_id: "operator-001",
      status: "open",
      subject: { kind: "strategy_spec", ref: "stg_001", title: "Quant Alpha" },
      created_at: "2026-06-01T00:00:00Z",
    } as unknown as StrategyWorkshop);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([
        {
          card_id: "card-opinion-1",
          card_type: "persona_opinion",
          workshop_id: "ws-abc",
          sequence_no: 1,
          status: "completed",
          title: "Opinion by Quant Architect",
          payload: {
            stance: "approve",
            confidence: 0.9,
            rationale: "The backtest Sharpe is high and meets criteria.",
            persona_id: "per_quant",
            persona_version: "1.2",
            uncertainty: "Data coverage lacks 2020 crash."
          },
          created_at: "2026-06-01T00:00:00Z",
        },
        {
          card_id: "card-debate-1",
          card_type: "debate",
          workshop_id: "ws-abc",
          sequence_no: 2,
          status: "informational",
          title: "Debate on Regime Shift",
          payload: {
            topic: "Regime Shift sensitivity",
            summary: "Quant vs Macro on Sharpe persistence",
            exchanges: [
              {
                speaker: "Quant Architect",
                stance: "approve",
                message: "Parameters are robust.",
              },
              {
                speaker: "Macro Strategist",
                stance: "challenge",
                message: "Interest rate cut could break regime assumptions.",
              }
            ]
          },
          created_at: "2026-06-01T00:00:00Z",
        }
      // `listWorkshopCards`'s mocked-module type resolves `WorkshopCard` from
      // `agora/workshops`, distinct from the `agora/types` `WorkshopCard`
      // imported above — cast through the schema's own type for this fixture.
      ] as unknown as WorkshopCardSchema[]);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);
    
    expect(await screen.findByTestId("daily-interactions-empty")).toBeDefined();
    expect(screen.queryByTestId("workshop-card-card-opinion-1")).toBeNull();
    expect(screen.queryByTestId("workshop-card-card-debate-1")).toBeNull();
  });

  it("proves no stale rail/gates/CTA/handoff when switching from A-ready to B-null/error", async () => {
    const onAddToTradingRoom = vi.fn();
    vi.mocked(workshopsModule.getWorkshop).mockImplementation(async (id) => ({
      ...MOCK_WORKSHOP,
      workshop_id: id,
    }));
    
    const cardA = {
      ...LIVE_COMPLETENESS_CARD,
      workshop_id: "ws-A",
    };
    vi.mocked(workshopsModule.listWorkshopCards).mockImplementation(async (id) => {
      if (id === "ws-A") return [cardA];
      return [];
    });
    
    // For A, return ready and complete
    const snapshotA = {
      ...LIVE_COMPLETENESS_SNAPSHOT,
      workshop_id: "ws-A",
    };
    const readinessA = {
      ...TRADING_ROOM_READY,
      workshop_id: "ws-A",
    };
    vi.mocked(workshopsModule.getWorkshopReadiness).mockImplementation(async (id) => {
      if (id === "ws-A") return readinessA;
      return null;
    });
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockImplementation(async (id) => {
      if (id === "ws-A") return snapshotA;
      return null;
    });

    const { rerender } = render(<StrategyWorkshopPage onAddToTradingRoom={onAddToTradingRoom} workshopId="ws-A" />);

    // Prove A's CTA is enabled and completeness exists
    const button = await screen.findByTestId("add-to-trading-room-btn");
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText("策略完整度尚未評估")).toBeNull();

    // Now switch to B
    rerender(<StrategyWorkshopPage onAddToTradingRoom={onAddToTradingRoom} workshopId="ws-B" />);

    // Prove B's CTA is disabled and completeness is cleared (shows empty state text)
    await waitFor(async () => {
      const bBtn = screen.getByTestId("add-to-trading-room-btn");
      expect((bBtn as HTMLButtonElement).disabled).toBe(true);
    });
    expect(await screen.findByText("策略完整度尚未評估")).toBeDefined();
  });

  it("does not crash when workshop subject is missing or omitted in BFF payload", async () => {
    const workshopWithNoSubject = {
      spec_version: "1.0" as const,
      workshop_id: "ws-no-subject",
      operator_id: "operator-001",
      status: "open" as const,
      created_at: "2026-06-01T00:00:00Z",
    } as unknown as StrategyWorkshop;

    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(workshopWithNoSubject);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.listWorkshopEvents).mockResolvedValue({ items: [] });

    render(<StrategyWorkshopPage workshopId="ws-no-subject" />);

    const header = await screen.findByTestId("strategy-workshop-runtime-header");
    expect(header).toBeDefined();
    const contextBar = screen.getByTestId("context-bar");
    expect(contextBar.textContent).toContain("Focused object: workshop:ws-no-subject");
  });

  it("performs exactly one canonical Workshop projection GET on session load", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.listWorkshopEvents).mockResolvedValue({ items: [] });

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    await screen.findByTestId("strategy-workshop-page-session");
    expect(workshopsModule.getWorkshop).toHaveBeenCalledTimes(1);
    expect(workshopsModule.getWorkshop).toHaveBeenCalledWith("ws-abc");
  });

  it("does not reconnect SSE stream on every event", async () => {
    let handleEvent: ((event: WorkshopStreamEvent) => void) | undefined;
    const teardown = vi.fn();
    vi.mocked(workshopsModule.openWorkshopStream).mockImplementation((_id, onEvent) => {
      handleEvent = onEvent;
      return teardown;
    });
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue(null);
    vi.mocked(workshopsModule.getWorkshopReadiness).mockResolvedValue(null);
    vi.mocked(workshopsModule.listWorkshopCards).mockResolvedValue([]);
    vi.mocked(workshopsModule.listWorkshopEvents).mockResolvedValue({ items: [] });

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    await waitFor(() => expect(handleEvent).toBeDefined());
    expect(workshopsModule.openWorkshopStream).toHaveBeenCalledTimes(1);

    // Simulate multiple incoming stream events
    act(() => {
      handleEvent?.({
        spec_version: "1.0",
        event_id: "evt-stream-1",
        event_type: "stream.heartbeat",
        aggregate_type: "strategy_workshop",
        aggregate_id: "ws-abc",
        sequence_no: 1,
        event_time: "2026-08-28T00:00:01Z",
        emitted_at: "2026-08-28T00:00:01Z",
        trace_id: "trace-stream-1",
        idempotency_key: "idem-stream-1",
        payload: {},
      });
    });
    act(() => {
      handleEvent?.({
        spec_version: "1.0",
        event_id: "evt-stream-2",
        event_type: "stream.heartbeat",
        aggregate_type: "strategy_workshop",
        aggregate_id: "ws-abc",
        sequence_no: 2,
        event_time: "2026-08-28T00:00:02Z",
        emitted_at: "2026-08-28T00:00:02Z",
        trace_id: "trace-stream-2",
        idempotency_key: "idem-stream-2",
        payload: {},
      });
    });

    // openWorkshopStream should still only have been called once and not torn down
    expect(workshopsModule.openWorkshopStream).toHaveBeenCalledTimes(1);
    expect(teardown).not.toHaveBeenCalled();
  });

  it("hydrates ResearchPlanPanel canonical identity on initial load and browser-equivalent remount while preserving durable synthesis and Research result display", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      ...MOCK_WORKSHOP,
      workshop_id: "ws-abc",
      strategy_id: "strategy-canonical-001",
      active_strategy_spec_registry_id: "registry-canonical-002",
    } as StrategyWorkshop);
    vi.mocked(workshopsModule.listWorkshopVersions).mockResolvedValue({
      data: {
        versions: [{
          version: {
            workshop_version_id: "workshop-version-002",
            workshop_id: "ws-abc",
            strategy_id: "strategy-canonical-001",
            strategy_spec_registry_id: "registry-canonical-002",
            parent_workshop_version_id: null,
            source_event_id: null,
            sequence_no: 2,
            document_sha256: "sha256-canonical",
            created_by: "user-001",
            created_at: "2026-08-20T00:00:00Z",
          },
          strategy_spec: {
            entry: {
              registry_id: "registry-canonical-002",
              strategy_id: "strategy-canonical-001",
              version: "2",
              metadata: { strategy_spec: {} },
            },
          },
        }],
        selected_version_id: "workshop-version-002",
        active_strategy_spec_registry_id: "registry-canonical-002",
      },
      meta: {},
    } as never);
    vi.mocked(listDailyInteractions).mockResolvedValue([{
      interaction_id: "int-durable-001",
      workshop_id: "ws-abc",
      status: "completed",
      human_request: {
        mode: "ask",
        request_text: "Assess the current regime",
        submitted_at: "2026-08-20T00:00:00Z",
      },
      participants: [{
        persona_id: "per_quant",
        persona_version: "1",
        session_persona_id: "session-quant",
        display_name: "Quant Architect",
        provider_agent_id: "agent-quant",
        workspace_id: "workspace-quant",
        environment_ceiling: "paper",
        capability_snapshot: ["persona_opinion"],
        captured_at: "2026-08-20T00:00:00Z",
      }],
      provider_invocations: [],
      opinions: [{
        opinion_id: "op-durable-001",
        participant: {
          persona_id: "per_quant",
          persona_version: "1",
          session_persona_id: "session-quant",
          display_name: "Quant Architect",
          provider_agent_id: "agent-quant",
          workspace_id: "workspace-quant",
          environment_ceiling: "paper",
          capability_snapshot: ["persona_opinion"],
          captured_at: "2026-08-20T00:00:00Z",
        },
        conclusion: "support",
        confidence: 0.85,
        rationale: "Durable opinion preserved across reload.",
        provider_invocation_id: "inv-001",
        recommended_measures: [],
      }],
      synthesis: {
        status: "completed",
        summary: "Durable synthesis preserved across reload.",
        disagreements: [],
      },
      missing_participant_ids: [],
      degraded_participant_ids: [],
      candidate_proposal_links: [],
      audit_refs: ["audit-durable-001"],
    } as never]);
    const existingPlan = {
      spec_version: "1.0" as const,
      plan_id: "plan-existing-001",
      workshop_id: "ws-abc",
      strategy_id: "strategy-canonical-001",
      strategy_spec_registry_id: "registry-canonical-002",
      status: "completed" as const,
      no_order_route_proof: "research_plan_no_order_route" as const,
      stages: [{ stage_id: "stg-1", stage_type: "rolling_oos", status: "completed", dependencies: [], required_capability: "research.rolling_oos", routing: { preferred_backend: "qlib", fallback_policy: "fail_closed" as const } }],
      created_at: "2026-08-20T00:00:00Z",
      updated_at: "2026-08-20T00:05:00Z",
    };
    vi.mocked(researchModule.listWorkshopResearchPlans).mockResolvedValue([existingPlan]);
    vi.mocked(researchModule.getResearchPlan).mockResolvedValue({
      plan: existingPlan,
      etag: 'W/"research-plan:plan-existing-001:v1"',
      allowedActions: [],
    });
    vi.mocked(researchModule.listResearchPlanRuns).mockResolvedValue([{
      spec_version: "1.0",
      run_id: "run-existing-001",
      plan_id: "plan-existing-001",
      stage_id: "stg-1",
      stage_type: "rolling_oos",
      execution_status: "succeeded",
      outcome: "pass",
      summary: { headline: "Saved rolling OOS passed." },
    } as never]);

    const firstMount = render(<StrategyWorkshopPage workshopId="ws-abc" />);

    await waitFor(() => {
      expect(workshopsModule.listWorkshopVersions).toHaveBeenCalledWith("ws-abc");
      expect(screen.getByTestId("research-plan-create")).toBeEnabled();
    });
    expect(screen.queryByTestId("research-plan-disabled-reason")).toBeNull();
    expect(await screen.findByTestId("interaction-synthesis-int-durable-001")).toHaveTextContent(
      "Durable synthesis preserved across reload.",
    );
    expect(await screen.findByTestId("research-plan-plan-existing-001")).toBeInTheDocument();
    expect(await screen.findByTestId("research-run-status")).toHaveTextContent("succeeded");
    expect(workshopsModule.postWorkshopMessage).not.toHaveBeenCalled();
    expect(workshopsModule.reconstructWorkshopStrategy).not.toHaveBeenCalled();

    // Browser-equivalent reload / remount without any local message or event
    firstMount.unmount();
    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    await waitFor(() => {
      expect(workshopsModule.listWorkshopVersions).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("research-plan-create")).toBeEnabled();
    });
    expect(screen.queryByTestId("research-plan-disabled-reason")).toBeNull();
    expect(await screen.findByTestId("interaction-synthesis-int-durable-001")).toHaveTextContent(
      "Durable synthesis preserved across reload.",
    );
    expect(await screen.findByTestId("research-plan-plan-existing-001")).toBeInTheDocument();
    expect(await screen.findByTestId("research-run-status")).toHaveTextContent("succeeded");

    fireEvent.click(screen.getByTestId("research-plan-create"));
    await waitFor(() => {
      expect(researchModule.createWorkshopResearchPlan).toHaveBeenCalledWith(
        "ws-abc",
        expect.objectContaining({
          spec_version: "1.0",
          strategy_id: "strategy-canonical-001",
          strategy_spec_registry_id: "registry-canonical-002",
        }),
      );
    });
    expect(workshopsModule.postWorkshopMessage).not.toHaveBeenCalled();
    expect(workshopsModule.reconstructWorkshopStrategy).not.toHaveBeenCalled();
    expect(submitDailyInteraction).not.toHaveBeenCalled();
  });

  it("preserves role and write-access guards on ResearchPlanPanel when canonical owner versions hydrate on load", async () => {
    writeAccessState.roles = ["viewer"];
    writeAccessState.writeAllowed = false;
    writeAccessState.writeDisabledReason = "Viewer role cannot create or modify Research Plans.";
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopVersions).mockResolvedValue({
      data: {
        versions: [{
          version: {
            workshop_version_id: "workshop-version-002",
            workshop_id: "ws-abc",
            strategy_id: "strategy-canonical-001",
            strategy_spec_registry_id: "registry-canonical-002",
            parent_workshop_version_id: null,
            source_event_id: null,
            sequence_no: 2,
            document_sha256: "sha256-canonical",
            created_by: "user-001",
            created_at: "2026-08-20T00:00:00Z",
          },
          strategy_spec: {
            entry: {
              registry_id: "registry-canonical-002",
              strategy_id: "strategy-canonical-001",
              version: "2",
              metadata: { strategy_spec: {} },
            },
          },
        }],
        selected_version_id: "workshop-version-002",
        active_strategy_spec_registry_id: "registry-canonical-002",
      },
      meta: {},
    } as never);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    await waitFor(() => expect(workshopsModule.listWorkshopVersions).toHaveBeenCalledWith("ws-abc"));
    expect(screen.getByTestId("research-plan-create")).toBeDisabled();
    expect(screen.getByTestId("research-plan-disabled-reason")).toHaveTextContent(
      "Viewer role cannot create or modify Research Plans.",
    );
    fireEvent.click(screen.getByTestId("research-plan-create"));
    expect(researchModule.createWorkshopResearchPlan).not.toHaveBeenCalled();
  });

  it("keeps ResearchPlanPanel disabled when owner versions fail or omit canonical identity despite visible labels or local events", async () => {
    let handleEvent: ((event: WorkshopStreamEvent) => void) | undefined;
    vi.mocked(workshopsModule.openWorkshopStream).mockImplementation((_id, onEvent) => {
      handleEvent = onEvent;
      return () => undefined;
    });
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue({
      ...MOCK_WORKSHOP,
      workshop_id: "ws-abc",
      strategy_id: "strategy-visible-label",
      active_strategy_spec_registry_id: "registry-visible-label",
      subject: {
        kind: "strategy_spec",
        ref: "strategy-visible-label",
        title: "Visible Strategy Label Only",
      },
      metadata: {
        strategy_id: "strategy-visible-label",
        strategy_version: "registry-visible-label",
        evidence_cutoff: "2026-07-17T00:00:00Z",
      },
    } as StrategyWorkshop);
    vi.mocked(workshopsModule.listWorkshopVersions).mockRejectedValueOnce(
      new Error("Owner versions read failed"),
    );

    const firstMount = render(<StrategyWorkshopPage workshopId="ws-abc" />);

    await waitFor(() => expect(workshopsModule.listWorkshopVersions).toHaveBeenCalledWith("ws-abc"));
    expect(screen.getByTestId("research-plan-create")).toBeDisabled();
    expect(screen.getByTestId("research-plan-disabled-reason")).toHaveTextContent(
      "Canonical StrategySpec identity is not yet available.",
    );

    act(() => {
      handleEvent?.({
        spec_version: "1.0",
        event_id: "evt-local-completeness",
        event_type: "workshop.completeness.updated",
        aggregate_type: "strategy_workshop",
        aggregate_id: "ws-abc",
        sequence_no: 2,
        event_time: "2026-08-28T00:00:01Z",
        emitted_at: "2026-08-28T00:00:01Z",
        trace_id: "trace-local-completeness",
        idempotency_key: "idem-local-completeness",
        payload: {},
      });
    });
    expect(screen.getByTestId("research-plan-create")).toBeDisabled();
    fireEvent.click(screen.getByTestId("research-plan-create"));
    expect(researchModule.createWorkshopResearchPlan).not.toHaveBeenCalled();

    firstMount.unmount();
    vi.mocked(workshopsModule.listWorkshopVersions).mockResolvedValueOnce({
      data: {
        versions: [{
          version: {
            workshop_version_id: "workshop-version-incomplete",
            workshop_id: "ws-abc",
            strategy_id: "strategy-visible-label",
            strategy_spec_registry_id: "",
            parent_workshop_version_id: null,
            source_event_id: null,
            sequence_no: 1,
            document_sha256: "sha256-incomplete",
            created_by: "user-001",
            created_at: "2026-08-20T00:00:00Z",
          },
          strategy_spec: {
            entry: {
              registry_id: "",
              strategy_id: "strategy-visible-label",
              version: "1",
              metadata: {},
            },
          },
        }],
        selected_version_id: "workshop-version-incomplete",
        active_strategy_spec_registry_id: null,
      },
      meta: {},
    } as never);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    await waitFor(() => expect(workshopsModule.listWorkshopVersions).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("research-plan-create")).toBeDisabled();
    expect(screen.getByTestId("research-plan-disabled-reason")).toHaveTextContent(
      "Canonical StrategySpec identity is not yet available.",
    );
    fireEvent.click(screen.getByTestId("research-plan-create"));
    expect(researchModule.createWorkshopResearchPlan).not.toHaveBeenCalled();
  });

  it("clears the previous StrategySpec identity on Workshop resource change and ignores delayed old Workshop responses", async () => {
    let resolveDelayedOldInitial!: (value: unknown) => void;
    let resolveDelayedOldRefresh!: (value: unknown) => void;
    let resolvePendingB!: (value: unknown) => void;
    let handleStreamEvent: ((event: WorkshopStreamEvent) => void) | undefined;
    vi.mocked(workshopsModule.openWorkshopStream).mockImplementation((_id, onEvent) => {
      handleStreamEvent = onEvent;
      return () => undefined;
    });
    vi.mocked(workshopsModule.getWorkshop).mockImplementation(async (id) => ({
      ...MOCK_WORKSHOP,
      workshop_id: id,
    }));

    const validEnvelopeFor = (workshopId: string, strategyId: string, registryId: string) => ({
      data: {
        versions: [{
          version: {
            workshop_version_id: `wsv-${workshopId}`,
            workshop_id: workshopId,
            strategy_id: strategyId,
            strategy_spec_registry_id: registryId,
            parent_workshop_version_id: null,
            source_event_id: null,
            sequence_no: 1,
            document_sha256: `sha-${workshopId}`,
            created_by: "user-001",
            created_at: "2026-08-20T00:00:00Z",
          },
          strategy_spec: {
            entry: {
              registry_id: registryId,
              strategy_id: strategyId,
              version: "1",
              metadata: { strategy_spec: {} },
            },
          },
        }],
        selected_version_id: `wsv-${workshopId}`,
        active_strategy_spec_registry_id: registryId,
      },
      meta: {},
    });

    let oldCallCount = 0;
    vi.mocked(workshopsModule.listWorkshopVersions).mockImplementation((id) => {
      if (id === "ws-A") {
        return Promise.resolve(validEnvelopeFor("ws-A", "strategy-A", "registry-A") as never);
      }
      if (id === "ws-B") {
        return new Promise((resolve) => {
          resolvePendingB = resolve;
        }) as never;
      }
      if (id === "ws-old") {
        oldCallCount += 1;
        return new Promise((resolve) => {
          if (oldCallCount === 1) {
            resolveDelayedOldInitial = resolve;
          } else {
            resolveDelayedOldRefresh = resolve;
          }
        }) as never;
      }
      return Promise.resolve({
        data: { versions: [], selected_version_id: null, active_strategy_spec_registry_id: null },
      } as never);
    });

    const { rerender } = render(<StrategyWorkshopPage workshopId="ws-A" />);
    await waitFor(() => expect(screen.getByTestId("research-plan-create")).toBeEnabled());

    // Switch from hydrated ws-A to pending ws-B: identity must clear immediately
    rerender(<StrategyWorkshopPage workshopId="ws-B" />);
    expect(screen.getByTestId("research-plan-create")).toBeDisabled();
    expect(screen.getByTestId("research-plan-disabled-reason")).toHaveTextContent(
      "Canonical StrategySpec identity is not yet available.",
    );
    await act(async () => {
      resolvePendingB({
        data: { versions: [], selected_version_id: null, active_strategy_spec_registry_id: null },
      });
    });
    expect(screen.getByTestId("research-plan-create")).toBeDisabled();

    // Switch to ws-old with delayed initial and refresh responses, then switch to ws-new before ws-old resolves
    rerender(<StrategyWorkshopPage workshopId="ws-old" />);
    await waitFor(() => expect(workshopsModule.listWorkshopVersions).toHaveBeenCalledWith("ws-old"));
    act(() => {
      handleStreamEvent?.({
        spec_version: "1.0",
        event_id: "evt-old-version",
        event_type: "workshop.version.created",
        aggregate_type: "strategy_workshop",
        aggregate_id: "ws-old",
        sequence_no: 3,
        event_time: "2026-08-28T00:00:03Z",
        emitted_at: "2026-08-28T00:00:03Z",
        trace_id: "trace-old-version",
        idempotency_key: "idem-old-version",
        payload: {},
      });
    });
    expect(oldCallCount).toBe(2);

    rerender(<StrategyWorkshopPage workshopId="ws-new" />);
    await waitFor(() => expect(workshopsModule.listWorkshopVersions).toHaveBeenCalledWith("ws-new"));

    await act(async () => {
      resolveDelayedOldInitial(validEnvelopeFor("ws-old", "strategy-old", "registry-old"));
      resolveDelayedOldRefresh(validEnvelopeFor("ws-old", "strategy-old", "registry-old"));
      await Promise.resolve();
    });

    expect(screen.getByTestId("research-plan-create")).toBeDisabled();
    expect(screen.getByTestId("research-plan-disabled-reason")).toHaveTextContent(
      "Canonical StrategySpec identity is not yet available.",
    );
    fireEvent.click(screen.getByTestId("research-plan-create"));
    expect(researchModule.createWorkshopResearchPlan).not.toHaveBeenCalled();
  });

  it("convenes a deliberative meeting with participants chosen from the eligible list including the user's own private servant and shows the meetings it convened", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(interaction.participants).mockResolvedValue({
      data: {
        included: [
          {
            persona_id: "persona-inst-1",
            display_name: "Institutional Momentum",
            eligible: true,
            reasons: [],
            recommended: true,
            participant_snapshot: {
              persona_id: "persona-inst-1",
              persona_version: "v1",
              session_persona_id: "session-inst-1",
              display_name: "Institutional Momentum",
              provider_agent_id: "agent-inst-1",
              workspace_id: "workspace-inst-1",
              environment_ceiling: "paper",
              capability_snapshot: ["persona_opinion"],
              captured_at: "2026-11-16T12:00:00Z",
            },
          },
          {
            persona_id: "persona-advisor-1",
            display_name: "Agora Macro Advisor",
            eligible: true,
            reasons: [],
            recommended: true,
            participant_snapshot: {
              persona_id: "persona-advisor-1",
              persona_version: "v2",
              session_persona_id: "session-advisor-1",
              display_name: "Agora Macro Advisor",
              provider_agent_id: "agent-advisor-1",
              workspace_id: "workspace-advisor-1",
              environment_ceiling: "paper",
              capability_snapshot: ["persona_opinion"],
              captured_at: "2026-11-16T12:00:00Z",
            },
          },
          {
            persona_id: "agora-servant-alice",
            display_name: "Alice Private Servant",
            eligible: true,
            reasons: [],
            recommended: true,
            participant_snapshot: {
              persona_id: "agora-servant-alice",
              persona_version: "v1",
              session_persona_id: "session-servant-alice",
              display_name: "Alice Private Servant",
              provider_agent_id: "agent-servant-alice",
              workspace_id: "workspace-servant-alice",
              environment_ceiling: "paper",
              capability_snapshot: ["persona_opinion"],
              captured_at: "2026-11-16T12:00:00Z",
            },
          },
          {
            persona_id: "persona-red-team",
            display_name: "Red Team Challenger",
            eligible: true,
            reasons: [],
            recommended: false,
            participant_snapshot: {
              persona_id: "persona-red-team",
              persona_version: "v1",
              session_persona_id: "session-red-team",
              display_name: "Red Team Challenger",
              provider_agent_id: "agent-red-team",
              workspace_id: "workspace-red-team",
              environment_ceiling: "paper",
              capability_snapshot: ["persona_opinion"],
              captured_at: "2026-11-16T12:00:00Z",
            },
          },
        ],
        excluded: [],
      },
    });

    const bffCalls: Array<{ method: string; path: string; body: unknown; headers: Record<string, string> }> = [];
    const ownerMeetings: Array<Record<string, unknown>> = [
      {
        session_id: "mtg-delib-existing",
        meeting_id: "mtg-delib-existing",
        request_id: "mtg-delib-existing",
        workshop_id: "ws-abc",
        meeting_type: "MT-1",
        consultation_type: "persona_meeting",
        session_class: "deliberative_meeting",
        status: "closed",
        outcome: "completed",
        agenda: "Weekly pool evolution review",
        participants: [
          { persona_id: "persona-inst-1", role: "chair", origin: "institutional" },
          { persona_id: "agora-servant-alice", role: "servant", origin: "private_servant", agora_user_id: "alice" },
        ],
        environment_ceiling: "paper",
        execution_authority: "none",
      },
    ];

    setMockResolver((method, path) => {
      if (method === "GET" && path === "/bff/agora/committee/meetings") {
        return (req) => {
          bffCalls.push({ method, path, body: req.body, headers: req.headers });
          return {
            kind: "json",
            status: 200,
            body: {
              status: "ok",
              reason: null,
              owner: "consultation",
              data: ownerMeetings,
              fallback_used: false,
              environment_ceiling: "paper",
              execution_authority: "none",
            },
          };
        };
      }
      if (method === "POST" && path === "/bff/agora/workshops/ws-abc/meetings") {
        return (req) => {
          bffCalls.push({ method, path, body: req.body, headers: req.headers });
          const reqBody = req.body as Record<string, unknown>;
          const created = {
            meeting_id: "mtg-convened-1",
            status: "convened",
            workshop_id: "ws-abc",
            meeting_type: reqBody.meeting_type,
            topic: reqBody.topic,
            convened_by: { kind: "agora_user", id: "alice" },
            subject_ref: reqBody.subject_ref ?? "strategy-draft-001",
            participants: reqBody.participants ?? ["persona-inst-1", "persona-advisor-1", "agora-servant-alice"],
            evidence_refs: ["workshop:ws-abc"],
            owner: "consultation",
            environment_ceiling: "paper",
            execution_authority: "none",
          };
          ownerMeetings.unshift({
            ...created,
            session_id: "mtg-convened-1",
            request_id: "mtg-convened-1",
            consultation_type: "persona_meeting",
            session_class: "deliberative_meeting",
            agenda: reqBody.topic,
          });
          return {
            kind: "json",
            status: 202,
            body: {
              meeting_id: "mtg-convened-1",
              status: "convened",
              data: created,
              environment_ceiling: "paper",
              execution_authority: "none",
            },
          };
        };
      }
      return undefined;
    });

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    // Previously convened meeting for this workshop is shown
    const existingRow = await screen.findByTestId("workshop-convened-meeting-mtg-delib-existing");
    expect(existingRow.textContent).toContain("MT-1");
    expect(existingRow.textContent).toContain("Weekly pool evolution review");
    expect(existingRow.textContent).toContain("agora-servant-alice (own private servant)");

    // Wait for eligible participants checkboxes including the user's own private servant
    const servantCheckbox = (await screen.findByTestId("workshop-meeting-participant-agora-servant-alice")) as HTMLInputElement;
    expect(servantCheckbox.checked).toBe(true);
    expect(screen.getByTestId("workshop-meeting-participant-label-agora-servant-alice").textContent).toContain(
      "Own Private Servant",
    );

    // Uncheck persona-red-team so only persona-inst-1, persona-advisor-1, and agora-servant-alice attend
    const redCheckbox = screen.getByTestId("workshop-meeting-participant-persona-red-team") as HTMLInputElement;
    expect(redCheckbox.checked).toBe(true);
    fireEvent.click(redCheckbox);
    expect(redCheckbox.checked).toBe(false);

    // Choose meeting type MT-3 and enter topic
    fireEvent.change(screen.getByTestId("workshop-meeting-type-select"), { target: { value: "MT-3" } });
    fireEvent.change(screen.getByTestId("workshop-meeting-topic-input"), {
      target: { value: "Discuss breakout entry filter with my private servant" },
    });

    const conveneBtn = screen.getByTestId("workshop-convene-meeting-btn");
    expect(conveneBtn).toBeEnabled();
    fireEvent.click(conveneBtn);

    const receipt = await screen.findByTestId("workshop-meeting-receipt");
    expect(receipt.textContent).toContain("mtg-convened-1");
    expect(receipt.textContent).toContain("MT-3");
    expect(receipt.textContent).toContain("convened");
    expect(receipt.textContent).toContain("execution_authority: none");

    const convenedRow = await screen.findByTestId("workshop-convened-meeting-mtg-convened-1");
    expect(convenedRow.textContent).toContain("Discuss breakout entry filter with my private servant");
    expect(convenedRow.textContent).toContain("persona-inst-1");
    expect(convenedRow.textContent).toContain("persona-advisor-1");
    expect(convenedRow.textContent).toContain("agora-servant-alice (own private servant)");

    const postCall = bffCalls.find((c) => c.method === "POST" && c.path === "/bff/agora/workshops/ws-abc/meetings");
    expect(postCall).toBeTruthy();
    expect(postCall?.headers["Idempotency-Key"]).toBeTruthy();
    expect(postCall?.body).toMatchObject({
      meeting_type: "MT-3",
      topic: "Discuss breakout entry filter with my private servant",
      participants: ["persona-inst-1", "persona-advisor-1", "agora-servant-alice"],
      include_private_servant: true,
    });
  });

  it.each([
    [
      "persona_user_mismatch",
      403,
      {
        detail: {
          error: {
            code: "FORBIDDEN",
            message: "Selected private servant belongs to another user",
            cause: "persona_user_mismatch",
            details: { reason: "persona_user_mismatch" },
          },
        },
      },
      "agora-servant-bob",
    ],
    [
      "servant_absent",
      409,
      {
        detail: {
          error: {
            code: "RESOURCE_CONFLICT",
            message: "Requested private servant is absent",
            cause: "servant_absent",
            details: { reason: "servant_absent" },
          },
        },
      },
      "agora-servant-missing",
    ],
    [
      "insufficient_participants",
      409,
      {
        status: "unavailable",
        owner: "consultation",
        reason: "insufficient_participants",
        fallback_used: false,
      },
      "",
    ],
    [
      "participant_budget_exceeded",
      422,
      {
        detail: {
          error: {
            code: "VALIDATION_FAILED",
            message: "Deliberative meeting exceeds M9 participant budget cap of 5",
            cause: "participant_budget_exceeded",
            details: { reason: "participant_budget_exceeded" },
          },
        },
      },
      "persona-inst-2,persona-inst-3,persona-inst-4",
    ],
  ])(
    "surfaces recorded BFF refusal (%s) when workshop meeting convening is rejected",
    async (expectedReason, statusCode, recordedBody, extraParticipantInput) => {
      vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);

      setMockResolver((method, path) => {
        if (method === "GET" && path === "/bff/agora/committee/meetings") {
          return () => ({
            kind: "json",
            status: 200,
            body: {
              status: "unavailable",
              reason: "no_persona_meetings",
              owner: "consultation",
              data: [],
              fallback_used: false,
            },
          });
        }
        if (method === "POST" && path === "/bff/agora/workshops/ws-abc/meetings") {
          return () => ({
            kind: "json",
            status: statusCode,
            body: recordedBody,
          });
        }
        return undefined;
      });

      render(<StrategyWorkshopPage workshopId="ws-abc" />);

      await screen.findByTestId("workshop-deliberative-meetings");
      fireEvent.change(screen.getByTestId("workshop-meeting-topic-input"), {
        target: { value: `Attempt convene (${expectedReason})` },
      });
      if (extraParticipantInput) {
        fireEvent.change(screen.getByTestId("workshop-meeting-custom-participant-input"), {
          target: { value: extraParticipantInput },
        });
      }
      fireEvent.click(screen.getByTestId("workshop-convene-meeting-btn"));

      const refusal = await screen.findByTestId("workshop-meeting-refusal");
      expect(refusal.textContent).toContain(expectedReason);
      expect(screen.getByTestId("workshop-meeting-refusal-reason").textContent).toBe(expectedReason);
      expect(screen.queryByTestId("workshop-meeting-receipt")).toBeNull();
      expect(screen.getByTestId("workshop-convened-meetings-empty")).toBeInTheDocument();
    },
  );

  it("creates a workshop from a multi-line zh-TW strategy description with derived title and triggers initial reconstruction", async () => {
    const longDescription =
      "我想針對台股上市半導體前 30 大標的，觀察法說會前 10 個交易日關鍵勝率分點的連續買超累積訊號。\n進場後預計持有至法說會後 T+1，若跌破 10 日均線則停損出場。";
    const createdWorkshop: StrategyWorkshop = {
      ...MOCK_WORKSHOP,
      workshop_id: "ws-v10-created",
      subject: {
        kind: "free_form",
        ref: "ws-v10-created",
        title: "我想針對台股上市半導體前 30 大標的，觀察法說會前 10 個交易日關鍵…",
      },
    };
    vi.mocked(workshopsModule.createWorkshop).mockResolvedValue(createdWorkshop);
    vi.mocked(workshopsModule.listWorkshops)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([createdWorkshop]);
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(createdWorkshop);

    render(<StrategyWorkshopPage />);

    await screen.findByTestId("create-workshop-btn");
    fireEvent.click(screen.getByTestId("create-workshop-btn"));

    expect(
      screen.getByText("請把您的完整策略想法直接貼進來，或從研究焦點開始與助理討論"),
    ).toBeInTheDocument();

    const descInput = screen.getByTestId("create-workshop-description-input");
    fireEvent.change(descInput, { target: { value: longDescription } });

    expect(screen.getByTestId("create-workshop-derived-title")).toHaveTextContent(
      "自動衍生策略名稱：我想針對台股上市半導體前 30 大標的，觀察法說會前 10 個交易日關鍵…",
    );

    fireEvent.click(screen.getByTestId("create-workshop-submit"));

    await waitFor(() => {
      expect(workshopsModule.createWorkshop).toHaveBeenCalledWith({
        initial_message: longDescription,
        title: "我想針對台股上市半導體前 30 大標的，觀察法說會前 10 個交易日關鍵…",
      });
    });

    await waitFor(() => {
      expect(workshopsModule.reconstructWorkshopStrategy).toHaveBeenCalledWith("ws-v10-created");
    });
  });

  it("allows the trader to send to their own servant with no eligible personas and when the optional Persona add-on is toggled off", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(interaction.participants).mockResolvedValue({
      data: { included: [], excluded: [] },
    });

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const input = await screen.findByTestId("servant-composer-input");
    fireEvent.change(input, { target: { value: "補充停損規則：跌破季線立即出場" } });

    const submit = screen.getByTestId("servant-composer-submit");
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    await waitFor(() => {
      expect(workshopsModule.postWorkshopMessage).toHaveBeenCalledWith(
        "ws-abc",
        { content: "補充停損規則：跌破季線立即出場" },
        { ifMatch: 'W/"workshop:ws-abc:v7"' },
      );
      expect(workshopsModule.reconstructWorkshopStrategy).toHaveBeenCalledWith("ws-abc");
    });
    expect(submitDailyInteraction).not.toHaveBeenCalled();
  });

  it("submits clickable high-value decision options through postWorkshopDecision and refreshes reconstruction", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.getWorkshopCompleteness).mockResolvedValue({
      snapshot_id: "snap-1",
      workshop_id: "ws-abc",
      strategy_version_id: "v1",
      is_branch_strategy: true,
      state_map_json: {},
      blocking_items_json: [],
      twelve_blocks: [
        { block_id: "market_scope", title_zh: "研究對象與市場範圍", state: "confirmed", note: "台股上市半導體" },
      ],
      next_decision: {
        question_id: "q-branch-window",
        question: "請選擇勝率分點的回溯評估天數",
        why_high_value: "影響分點評分穩定度",
        options: [
          { option_id: "opt-60d", label: "60 個交易日", summary: "反應季度動能" },
        ],
      },
      created_at: "2026-11-27T00:00:00Z",
    });

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const optionBtn = await screen.findByTestId("rail-decision-option-opt-60d");
    fireEvent.click(optionBtn);

    await waitFor(() => {
      expect(workshopsModule.postWorkshopDecision).toHaveBeenCalledWith(
        "ws-abc",
        {
          question_id: "q-branch-window",
          selected_option_id: "opt-60d",
        },
        expect.objectContaining({
          ifMatch: 'W/"workshop:ws-abc:v7"',
        }),
      );
      expect(workshopsModule.reconstructWorkshopStrategy).toHaveBeenCalledWith("ws-abc");
    });
  });

  it("shows zh-TW empty state for no_trader_meetings instead of a read failure", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);

    setMockResolver((method, path) => {
      if (method === "GET" && path === "/bff/agora/committee/meetings") {
        return () => ({
          kind: "json",
          status: 200,
          body: {
            status: "unavailable",
            reason: "no_trader_meetings",
            owner: "consultation",
            data: [],
            fallback_used: false,
          },
        });
      }
      return undefined;
    });

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    const emptyEl = await screen.findByTestId("workshop-convened-meetings-empty");
    expect(emptyEl).toHaveTextContent("目前尚無審議會議紀錄");
    expect(screen.queryByTestId("workshop-meetings-unavailable")).toBeNull();
  });

  it("wires version selection and VersionCompareCard and prevents Version Patch from submitting an empty patch", async () => {
    vi.mocked(workshopsModule.getWorkshop).mockResolvedValue(MOCK_WORKSHOP);
    vi.mocked(workshopsModule.listWorkshopVersions).mockResolvedValue({
      data: {
        versions: [
          {
            version: {
              workshop_version_id: "wsv-1",
              workshop_id: "ws-abc",
              strategy_id: "strat-1",
              strategy_spec_registry_id: "reg-1",
              parent_workshop_version_id: null,
              source_event_id: null,
              sequence_no: 1,
              document_sha256: "sha-1",
              created_by: "operator-001",
              created_at: "2026-11-27T00:00:00Z",
            },
            strategy_spec: {
              entry: {
                registry_id: "reg-1",
                strategy_id: "strat-1",
                version: "1",
                metadata: { strategy_spec: { stop_loss: "10d_ma" } },
              },
            },
          },
          {
            version: {
              workshop_version_id: "wsv-2",
              workshop_id: "ws-abc",
              strategy_id: "strat-1",
              strategy_spec_registry_id: "reg-2",
              parent_workshop_version_id: "wsv-1",
              source_event_id: null,
              sequence_no: 2,
              document_sha256: "sha-2",
              created_by: "operator-001",
              created_at: "2026-11-27T01:00:00Z",
            },
            strategy_spec: {
              entry: {
                registry_id: "reg-2",
                strategy_id: "strat-1",
                version: "2",
                metadata: { strategy_spec: { stop_loss: "20d_ma" } },
              },
            },
          },
        ],
        selected_version_id: "wsv-1",
        active_strategy_spec_registry_id: "reg-1",
      },
      meta: {},
    } as never);

    render(<StrategyWorkshopPage workshopId="ws-abc" />);

    expect(await screen.findByTestId("workshop-versions-panel")).toBeInTheDocument();
    expect(screen.getByTestId("workshop-version-compare-section")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("select-version-btn-wsv-2"));
    await waitFor(() => {
      expect(workshopsModule.selectWorkshopVersion).toHaveBeenCalledWith("ws-abc", 2);
    });

    // Clicking + Version Patch with empty composer input never calls createWorkshopVersion
    fireEvent.click(screen.getByTestId("cmd-version-btn"));
    expect(workshopsModule.createWorkshopVersion).not.toHaveBeenCalled();
    expect(await screen.findByTestId("servant-composer-error")).toHaveTextContent(
      "版本修補內容不可為空",
    );

    // Entering patch description submits a non-empty patch array
    fireEvent.change(screen.getByTestId("servant-composer-input"), {
      target: { value: "調整停損至 20 日均線" },
    });
    fireEvent.click(screen.getByTestId("cmd-version-btn"));
    await waitFor(() => {
      expect(workshopsModule.createWorkshopVersion).toHaveBeenCalledWith("ws-abc", {
        reason: "調整停損至 20 日均線",
        patch: [{ op: "replace", path: "/notes", value: "調整停損至 20 日均線" }],
      });
    });
  });
});
