import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { PersonaTradeJournalTab } from "./PersonaTradeJournalTab";
import { MemoryRouter, useLocation } from "react-router-dom";
import enUs from "@/i18n/locales/en-US";
import zhTw from "@/i18n/locales/zh-TW";
import { BffError } from "@/lib/bff-v1/errors";
import { setMockResolver } from "@/lib/bff-v1/client";

let activeLocale: "en-US" | "zh-TW" = "en-US";

function lookupKey(dict: Record<string, unknown>, key: string): string | undefined {
  let cursor: unknown = dict;
  for (const part of key.split(".")) {
    if (!cursor || typeof cursor !== "object" || !(part in (cursor as Record<string, unknown>))) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === "string" ? cursor : undefined;
}

function translateKey(key: string, params?: Record<string, unknown>): string {
  const dict = activeLocale === "zh-TW" ? zhTw : enUs;
  const raw = lookupKey(dict as unknown as Record<string, unknown>, key) ?? (typeof params?.defaultValue === "string" ? params.defaultValue : key);
  if (!params) return raw;
  return raw.replace(/\{\{(\w+)\}\}/g, (_, token: string) =>
    params[token] !== undefined && params[token] !== null ? String(params[token]) : `{{${token}}}`,
  );
}

const defaultWriteAccess = {
  actorId: "operator-001",
  agoraCapabilities: ["agora.workshop.v1"],
  capabilities: ["agora.workshop.v1"],
  roles: ["operator"],
  loading: false,
  interactionAllowed: true,
  interactionDisabledReason: null as string | null,
  writeAllowed: true,
  writeDisabledReason: null as string | null,
};

let currentWriteAccess = { ...defaultWriteAccess };

const mockToast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: mockToast,
}));

// Mock the BFF APIs
vi.mock("@/lib/bff-v1", () => ({
  bffV1: {
    detectMode: () => "mock",
  },
  lists: {
    personas: vi.fn().mockResolvedValue([]),
  },
  tradeJournal: {
    list: vi.fn().mockResolvedValue({ data: [], page_info: {}, meta: {} }),
    reflections: vi.fn().mockResolvedValue({ data: [] }),
    patterns: vi.fn().mockResolvedValue({ data: [] }),
    get: vi.fn(),
    retry: vi.fn(),
    submitLessonReview: vi.fn(),
    decideLesson: vi.fn(),
  },
  interaction: {
    resolveContext: vi.fn(),
    participants: vi.fn(),
    submit: vi.fn(),
  },
}));

vi.mock("@/lib/bff-v1/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1/client")>();
  return {
    ...actual,
    bffV1: {
      detectMode: () => "mock",
    },
  };
});

vi.mock("@/platform/hooks", () => ({
  useT: () => (key: string, params?: Record<string, unknown>) => translateKey(key, params),
}));

vi.mock("@/agora/useAgoraWriteAccess", () => ({
  useAgoraWriteAccess: () => currentWriteAccess,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => translateKey(key, params),
    i18n: {
      changeLanguage: () => Promise.resolve(),
    },
  }),
  initReactI18next: {
    type: "3rdParty",
    init: () => {},
  },
}));

// Mock useNavigate
const mockNavigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...original,
    useNavigate: () => mockNavigate,
  };
});

import { tradeJournal, interaction, lists } from "@/lib/bff-v1";

const mockListPersonas = lists.personas as ReturnType<typeof vi.fn>;
const mockListEpisodes = tradeJournal.list as ReturnType<typeof vi.fn>;
const mockListReflections = tradeJournal.reflections as ReturnType<typeof vi.fn>;
const mockGetEpisode = tradeJournal.get as ReturnType<typeof vi.fn>;
const mockRetryReflection = tradeJournal.retry as ReturnType<typeof vi.fn>;
const mockSubmitLessonReview = tradeJournal.submitLessonReview as ReturnType<typeof vi.fn>;
const mockDecideLesson = tradeJournal.decideLesson as ReturnType<typeof vi.fn>;
const mockResolveContext = interaction.resolveContext as ReturnType<typeof vi.fn>;
const mockParticipants = interaction.participants as ReturnType<typeof vi.fn>;
const mockSubmitInteraction = interaction.submit as ReturnType<typeof vi.fn>;

function journalContextFixture(input: {
  workshopId?: string;
  strategy?: { id: string; version: string };
  refs?: Array<{ kind: string; id: string; version?: string | null }>;
} = {}) {
  const workshopId = input.workshopId ?? "wksp-123";
  const refs = input.refs ?? [
    { kind: "journal_entry", id: "ep-1" },
    ...(input.strategy ? [{ kind: "strategy", id: input.strategy.id, version: input.strategy.version }] : []),
  ];
  return {
    data: {
      workshop_id: workshopId,
      context_refs: refs.map((ref) => ({ type: ref.kind, id: ref.id, version_id: ref.version ?? undefined })),
      context_digest: "server-digest",
      environment: "paper",
      verified: true,
      resolved_at: "2026-07-17T03:04:05Z",
      context_binding: {
        binding_id: `binding-${workshopId}`, workshop_id: workshopId, tenant_id: "tenant-1",
        source_route: "/management/personas/per_quant?tab=tradeJournal",
        focused_object: { kind: "journal_entry", id: "ep-1" }, context_refs: refs,
        strategy_ref: input.strategy ? { strategy_id: input.strategy.id, version_id: input.strategy.version } : null,
        decision_ref: null, journal_ref: "ep-1", position_risk_snapshot_refs: [],
        evidence_cutoff: "2026-07-17T03:04:05Z", selected_persona_ids: ["per_quant"],
        initial_mode: input.strategy ? "propose_action" : "challenge",
        return_route: "/management/personas/per_quant?tab=tradeJournal", advice_environment: "paper",
        context_digest: "server-digest", resolved_at: "2026-07-17T03:04:05Z",
      },
    },
  };
}

describe("PersonaTradeJournalTab Component Tests", () => {
  const mockEpisode = {
    trade_episode_id: "ep-1",
    persona_id: "per_quant",
    environment: "live",
    instrument_id: "AAPL",
    side: "long",
    status: "reflected",
    opened_at: "2026-07-12T12:00:00Z",
    filled_qty: 100,
    requested_qty: 100,
    vwap: 150.0,
    rejects: 0,
    realized_pnl: 500,
    mae: 0.1,
    mfe: 2.5,
    reflection_summary: "Strong execution under volatility.",
    coverage: {},
  };

  const mockPersonaList = [
    { persona_id: "per_quant", name: "Quant Architect" },
    { persona_id: "per_macro", name: "Macro Strategist" },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    activeLocale = "en-US";
    currentWriteAccess = { ...defaultWriteAccess };
    setMockResolver(undefined);
    mockListPersonas.mockResolvedValue(mockPersonaList);
    mockListEpisodes.mockResolvedValue({
      data: [mockEpisode],
      page_info: { has_more: false },
      meta: { coverage_state: "complete" },
    });
    mockListReflections.mockResolvedValue({
      data: [],
      page_info: { next_cursor: null },
      meta: { source: "persona_reflection" },
    });
    mockGetEpisode.mockResolvedValue({ data: mockEpisode });
  });

  it("passes the opaque owner cursor unchanged instead of calculating an offset", async () => {
    mockListEpisodes.mockResolvedValueOnce({
      data: [mockEpisode], page_info: { next_cursor: "opaque-owner-cursor==", has_more: true },
      meta: { coverage_state: "complete" },
    }).mockResolvedValueOnce({
      data: [{ ...mockEpisode, trade_episode_id: "ep-2", instrument_id: "QQQ" }],
      page_info: { next_cursor: null, has_more: false }, meta: { coverage_state: "complete" },
    });
    render(<MemoryRouter><PersonaTradeJournalTab personaId="per_quant" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Load More" }));
    await screen.findByText("QQQ");
    expect(screen.getByText("AAPL")).toBeInTheDocument();
    expect(mockListEpisodes).toHaveBeenLastCalledWith("per_quant", expect.objectContaining({ cursor: "opaque-owner-cursor==" }));
    expect(screen.queryByRole("button", { name: "Load More" })).not.toBeInTheDocument();
  });

  it("renders saved pattern reflection provenance without fabricated confidence or sample size", async () => {
    vi.mocked(tradeJournal.patterns).mockResolvedValueOnce({
      data: [{ reflection_id: "saved-pattern", trigger: "scheduled_pattern", review_state: "proposed",
        model: "test-model", attribution: "Saved owner attribution", mistakes: ["Saved mistake"],
        generated_at: "2026-10-05T00:00:00Z", facts_snapshot_ref: "facts://sha256/test",
        persona_id: "per_quant", trade_episode_id: "ep-1", reflection_version: 1,
        facts_snapshot_hash: "sha256:test", expected_vs_actual: {}, counterfactuals: [],
        what_worked: [], unknowns: [], followups: [], lesson_candidates: [],
        provider: "test-provider", prompt_version: "test-v1" }],
      meta: { source: "persona_reflection", coverage_state: "complete" },
    });
    render(<MemoryRouter><PersonaTradeJournalTab personaId="per_quant" /></MemoryRouter>);
    await screen.findByText("AAPL");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Patterns" }), { button: 0, ctrlKey: false });
    await screen.findByText("Saved owner attribution");
    expect(screen.getByText("saved-pattern")).toBeInTheDocument();
    expect(screen.getByText(/facts:\/\/sha256\/test/)).toBeInTheDocument();
    expect(screen.queryByText("Sample Size")).not.toBeInTheDocument();
    expect(screen.queryByText("Confidence")).not.toBeInTheDocument();
  });

  it("loads and renders trade episodes", async () => {
    render(
      <MemoryRouter>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("AAPL")).toBeDefined();
      expect(screen.getByText("LONG")).toBeDefined();
    });
    expect(screen.getByRole("link", { name: /Attribution/i })).toHaveAttribute(
      "href",
      "/management/performance?tab=attribution&dimension=persona&persona=per_quant",
    );
  });

  it("opens a typed Challenge from the selected journal episode without direct interaction submission", async () => {
    mockResolveContext.mockResolvedValue(journalContextFixture());
    mockParticipants.mockResolvedValue({
      data: {
        included: [
          {
            persona_id: "per_quant",
            display_name: "Quant Architect",
            eligible: true,
            reasons: [],
            recommended: true,
          },
        ],
        excluded: [],
      },
    });

    render(
      <MemoryRouter>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>
    );

    // Open detail sheet
    await waitFor(() => {
      const row = screen.getByText("AAPL");
      fireEvent.click(row);
    });

    const challengeButton = await screen.findByRole("button", { name: "Challenge Personas about trade ep-1" });
    expect(challengeButton).not.toBeDisabled();

    fireEvent.click(challengeButton);

    await waitFor(() => {
      expect(mockResolveContext).toHaveBeenCalledWith(expect.objectContaining({
        context_refs: [{ type: "journal_entry", id: "ep-1" }],
        environment: "paper",
        focused_object: { kind: "journal_entry", id: "ep-1" },
      }));
      expect(mockParticipants).toHaveBeenCalledWith({
        workshop_id: "wksp-123",
        mode: "challenge",
        environment: "paper",
      });
      expect(mockNavigate).toHaveBeenCalled();
    });
    expect(mockSubmitInteraction).not.toHaveBeenCalled();
    const destination = mockNavigate.mock.calls.at(-1)?.[0] as string;
    const parsed = new URL(destination, "https://example.test");
    expect(parsed.pathname).toBe("/agora/strategy-workshop/wksp-123");
    expect(parsed.searchParams.get("mode")).toBe("challenge");
    expect(parsed.searchParams.get("participants")).toBe("per_quant");
    expect(parsed.searchParams.get("source_kind")).toBe("journal_entry");
    expect(parsed.searchParams.get("source_id")).toBe("ep-1");
    expect(parsed.searchParams.get("advice_environment")).toBe("paper");
    expect(parsed.searchParams.get("evidence_cutoff")).toBe("2026-07-17T03:04:05Z");
  });

  it("carries a resolver-verified immutable strategy into Trade Journal Propose", async () => {
    const proposalEpisode = { ...mockEpisode, strategy_id: "strategy-a", artifact_version: "spec-v9" };
    mockListEpisodes.mockResolvedValue({
      data: [proposalEpisode], page_info: { has_more: false }, meta: { coverage_state: "complete" },
    });
    mockResolveContext.mockResolvedValue(journalContextFixture({ workshopId: "wksp-propose", strategy: { id: "strategy-a", version: "spec-v9" } }));
    mockParticipants.mockResolvedValue({
      data: {
        included: [{ persona_id: "per_quant", display_name: "Quant Architect", eligible: true, reasons: [], recommended: true }],
        excluded: [],
      },
    });

    render(<MemoryRouter><PersonaTradeJournalTab personaId="per_quant" /></MemoryRouter>);
    await waitFor(() => fireEvent.click(screen.getByText("AAPL")));
    fireEvent.click(await screen.findByRole("button", { name: "Propose Personas about trade ep-1" }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(mockResolveContext).toHaveBeenCalledWith(expect.objectContaining({
      context_refs: [
        { type: "journal_entry", id: "ep-1" },
        { type: "strategy", id: "strategy-a", version_id: "spec-v9" },
      ],
      environment: "paper",
    }));
    const parsed = new URL(mockNavigate.mock.calls.at(-1)?.[0] as string, "https://example.test");
    expect(parsed.searchParams.get("mode")).toBe("propose_action");
    expect(parsed.searchParams.get("target_strategy_id")).toBe("strategy-a");
    expect(parsed.searchParams.get("target_strategy_version")).toBe("spec-v9");
    expect(parsed.searchParams.get("evidence_cutoff")).toBe("2026-07-17T03:04:05Z");
  });

  it("fails closed when the resolver changes or ambiguously expands the journal strategy", async () => {
    const proposalEpisode = { ...mockEpisode, strategy_id: "strategy-a", artifact_version: "spec-v9" };
    mockListEpisodes.mockResolvedValue({
      data: [proposalEpisode], page_info: { has_more: false }, meta: { coverage_state: "complete" },
    });
    mockResolveContext.mockResolvedValue(journalContextFixture({
      workshopId: "wksp-tampered",
      strategy: { id: "strategy-b", version: "spec-v9" },
      refs: [
        { kind: "journal_entry", id: "ep-1" },
        { kind: "strategy", id: "strategy-b", version: "spec-v9" },
        { kind: "strategy", id: "strategy-a", version: "spec-v10" },
      ],
    }));

    render(<MemoryRouter><PersonaTradeJournalTab personaId="per_quant" /></MemoryRouter>);
    await waitFor(() => fireEvent.click(screen.getByText("AAPL")));
    fireEvent.click(await screen.findByRole("button", { name: "Propose Personas about trade ep-1" }));

    await waitFor(() => expect(mockResolveContext).toHaveBeenCalled());
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockParticipants).not.toHaveBeenCalled();
  });

  it("exposes all five actions and fails closed if the selected Persona is ineligible", async () => {
    mockResolveContext.mockResolvedValue({
      data: { workshop_id: "wksp-456", context_refs: [] },
    });
    mockParticipants.mockResolvedValue({
      data: {
        included: [],
        excluded: [
          {
            persona_id: "per_red",
            display_name: "Excluded Challenge Candidate",
            eligible: false,
            reasons: ["environment_ceiling_exceeded"],
            recommended: false,
          },
        ],
      },
    });

    render(
      <MemoryRouter>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>
    );

    // Open detail sheet
    await waitFor(() => {
      const row = screen.getByText("AAPL");
      fireEvent.click(row);
    });

    expect(screen.getByRole("button", { name: "Ask Personas about trade ep-1" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Challenge Personas about trade ep-1" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Compare Personas about trade ep-1" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Propose Personas about trade ep-1" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Reflect Personas about trade ep-1" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Challenge Personas about trade ep-1" }));
    await waitFor(() => expect(mockNavigate).not.toHaveBeenCalled());
    expect(mockSubmitInteraction).not.toHaveBeenCalled();
  });

  function reflectionFixture(candidates: Array<Record<string, unknown>>, reflectionReviewState = "proposed") {
    return {
      data: [
        {
          reflection_id: "r1",
          trade_episode_id: "ep-1",
          persona_id: "per_quant",
          reflection_version: 1,
          trigger: "scheduled_pattern",
          facts_snapshot_ref: "facts://sha256/test",
          facts_snapshot_hash: "sha256:test",
          expected_vs_actual: {},
          counterfactuals: [],
          attribution: "Owner attribution",
          mistakes: [],
          what_worked: [],
          unknowns: [],
          followups: [],
          lesson_candidates: candidates,
          model: "gpt-owner",
          provider: "owner",
          prompt_version: "v1",
          generated_at: "2026-12-03T17:48:49Z",
          review_state: reflectionReviewState,
        },
      ],
      page_info: { next_cursor: null },
      meta: { source: "persona_reflection" },
    };
  }

  it.each(["en-US", "zh-TW"] as const)(
    "gates sibling lesson controls by per-candidate owner state and renders persisted receipt (%s)",
    async (locale) => {
      activeLocale = locale;
      mockListReflections.mockResolvedValueOnce(
        reflectionFixture([
          {
            id: "lesson-1",
            lesson_candidate_id: "lesson-1",
            scope: "execution",
            proposed_change: "Inspect order timing",
            confidence: 0.8,
            review_state: "rejected",
            receipt: {
              operator_id: "test-operator",
              decided_at: "2026-12-03T17:48:49.638657Z",
              action: "reject",
              reason: "Operator reviewed the evidence",
              audit_receipt_id: "rcpt-audit-001",
            },
            memory_review: {
              status: "ok",
              source: "memory_trade_lessons",
              reason: null,
            },
          },
          {
            id: "lesson-2",
            lesson_candidate_id: "lesson-2",
            scope: "execution",
            proposed_change: "Keep entry filter strict",
            confidence: 0.75,
            review_state: "proposed",
            receipt: null,
            memory_review: {
              status: "ok",
              source: "memory_trade_lessons",
              reason: null,
            },
          },
        ], "proposed"),
      );

      render(
        <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections"]}>
          <PersonaTradeJournalTab personaId="per_quant" />
        </MemoryRouter>,
      );

      const handledCard = await screen.findByTestId("lesson-candidate-lesson-1");
      const pendingCard = screen.getByTestId("lesson-candidate-lesson-2");

      expect(within(handledCard).getByTestId("lesson-state-badge-lesson-1")).toHaveTextContent(
        locale === "zh-TW" ? "已駁回" : "Rejected",
      );
      expect(within(handledCard).queryByTestId("lesson-actions-lesson-1")).not.toBeInTheDocument();
      const receiptBox = within(handledCard).getByTestId("lesson-receipt-lesson-1");
      expect(receiptBox).toHaveTextContent("test-operator");
      expect(receiptBox).toHaveTextContent("Operator reviewed the evidence");
      expect(receiptBox).toHaveTextContent("rcpt-audit-001");

      expect(within(pendingCard).getByTestId("lesson-state-badge-lesson-2")).toHaveTextContent(
        locale === "zh-TW" ? "已提案" : "Proposed",
      );
      const pendingActions = within(pendingCard).getByTestId("lesson-actions-lesson-2");
      expect(within(pendingActions).getByRole("button", { name: locale === "zh-TW" ? "駁回" : "Reject" })).not.toBeDisabled();
      expect(within(pendingActions).getByRole("button", { name: locale === "zh-TW" ? "隔離" : "Quarantine" })).not.toBeDisabled();
      expect(within(pendingActions).getByRole("button", { name: locale === "zh-TW" ? "認可" : "Endorse" })).not.toBeDisabled();
    },
  );

  it("uses real receipt_id without undefined commandId, preserves sibling after decision, and returns to the exact lesson on refresh", async () => {
    activeLocale = "zh-TW";
    const before = reflectionFixture([
      {
        id: "lesson-1",
        lesson_candidate_id: "lesson-1",
        scope: "execution",
        proposed_change: "Inspect order timing",
        confidence: 0.8,
        review_state: "proposed",
        receipt: null,
        memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
      },
      {
        id: "lesson-2",
        lesson_candidate_id: "lesson-2",
        scope: "execution",
        proposed_change: "Keep stop-loss discipline",
        confidence: 0.85,
        review_state: "proposed",
        receipt: null,
        memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
      },
    ]);
    const after = reflectionFixture([
      {
        id: "lesson-1",
        lesson_candidate_id: "lesson-1",
        scope: "execution",
        proposed_change: "Inspect order timing",
        confidence: 0.8,
        review_state: "rejected",
        receipt: {
          operator_id: "operator-001",
          decided_at: "2026-12-03T18:10:00Z",
          action: "reject",
          reason: "已核對交易紀錄，不採納此條目",
          audit_receipt_id: "mem-rcpt-7788",
        },
        memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
      },
      {
        id: "lesson-2",
        lesson_candidate_id: "lesson-2",
        scope: "execution",
        proposed_change: "Keep stop-loss discipline",
        confidence: 0.85,
        review_state: "proposed",
        receipt: null,
        memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
      },
    ]);

    mockListReflections.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    mockDecideLesson.mockResolvedValueOnce({
      data: {
        receipt_id: "lesson-lesson-1",
        action: "lesson.decide",
        persona_id: "per_quant",
        resource_id: "lesson-1",
        status: "accepted",
        review_state: "rejected",
        receipt: {
          operator_id: "operator-001",
          decided_at: "2026-12-03T18:10:00Z",
          action: "reject",
          reason: "已核對交易紀錄，不採納此條目",
          audit_receipt_id: "mem-rcpt-7788",
        },
      },
      meta: {
        idempotent_replay: false,
        audit: { durable: true, record_ref: "memory:trade-lesson:lesson-1:rejected" },
      },
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );

    const card1 = await screen.findByTestId("lesson-candidate-lesson-1");
    fireEvent.click(within(card1).getByRole("button", { name: "駁回" }));

    const reasonInput = await screen.findByLabelText("可稽核決策理由：");
    fireEvent.change(reasonInput, { target: { value: "已核對交易紀錄，不採納此條目" } });
    fireEvent.click(screen.getByTestId("decide-confirm-button"));

    await waitFor(() => expect(mockDecideLesson).toHaveBeenCalledTimes(1));
    expect(mockDecideLesson).toHaveBeenCalledWith(
      "per_quant",
      "lesson-1",
      "已核對交易紀錄，不採納此條目",
      "rejected",
      expect.objectContaining({
        approvalDecisionId: undefined,
        deploymentPlanRef: undefined,
        idempotencyKey: expect.stringMatching(/^idem-decide-lesson-1-/),
      }),
    );

    expect(mockToast.success).toHaveBeenCalledWith(
      "主控端已確認教訓狀態：已駁回",
      expect.objectContaining({
        description: expect.stringContaining("lesson-lesson-1"),
      }),
    );
    const toastDesc = String(mockToast.success.mock.calls[0]?.[1]?.description ?? "");
    expect(toastDesc).toContain("mem-rcpt-7788");
    expect(toastDesc).toContain("memory:trade-lesson:lesson-1:rejected");
    expect(toastDesc).not.toContain("undefined");

    await waitFor(() => {
      expect(screen.getByTestId("lesson-state-badge-lesson-1")).toHaveTextContent("已駁回");
    });
    expect(screen.queryByTestId("lesson-actions-lesson-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("lesson-actions-lesson-2")).toBeInTheDocument();

    // Simulate full browser refresh returning to the exact lesson URL.
    unmount();
    mockListReflections.mockResolvedValueOnce(after);
    render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections&lesson=lesson-1"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );

    const refreshedCard1 = await screen.findByTestId("lesson-candidate-lesson-1");
    expect(refreshedCard1).toHaveAttribute("data-focused", "true");
    expect(within(refreshedCard1).getByTestId("lesson-state-badge-lesson-1")).toHaveTextContent("已駁回");
    expect(within(refreshedCard1).getByTestId("lesson-receipt-lesson-1")).toHaveTextContent("mem-rcpt-7788");
    expect(within(refreshedCard1).queryByTestId("lesson-actions-lesson-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("lesson-actions-lesson-2")).toBeInTheDocument();
  });

  it("does not claim an unverified decision when review_state is absent and avoids undefined commandId on retry", async () => {
    const pendingReflection = reflectionFixture([
      {
        id: "lesson-async",
        scope: "execution",
        proposed_change: "Async legacy command consumer",
        confidence: 0.7,
        review_state: "proposed",
        receipt: null,
        memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
      },
    ]);
    mockListReflections.mockResolvedValue(pendingReflection);
    mockDecideLesson.mockResolvedValueOnce({
      data: { status: "accepted", receipt_id: "rcpt-legacy-9" },
      meta: { idempotent_replay: false, audit: { record_ref: "legacy:audit:9" } },
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );

    const card = await screen.findByTestId("lesson-candidate-lesson-async");
    fireEvent.click(within(card).getByRole("button", { name: "Quarantine" }));
    fireEvent.change(await screen.findByLabelText("Auditable Reason:"), {
      target: { value: "Quarantine pending async audit" },
    });
    fireEvent.click(screen.getByTestId("decide-confirm-button"));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledTimes(1));
    const [title, opts] = mockToast.success.mock.calls[0];
    expect(String(title)).toBe("Decision command accepted; awaiting owner state confirmation");
    expect(String(title).toLowerCase()).not.toContain("quarantined");
    expect(String(opts?.description)).toContain("rcpt-legacy-9");
    expect(String(opts?.description)).toContain("legacy:audit:9");
    expect(String(opts?.description)).not.toContain("undefined");

    // Verify independent retry reflection command also uses real receipt_id without undefined.
    unmount();
    vi.clearAllMocks();
    const failedEpisode = { ...mockEpisode, status: "reflection_failed" };
    mockListEpisodes.mockResolvedValue({
      data: [failedEpisode],
      page_info: { next_cursor: null, has_more: false },
      meta: { coverage_state: "complete" },
    });
    mockGetEpisode.mockResolvedValue({ data: failedEpisode });
    mockRetryReflection.mockResolvedValueOnce({
      data: { status: "accepted", receipt_id: "retry-rcpt-42" },
      meta: { idempotent_replay: false, audit: { record_ref: "persona:retry:42" } },
    });

    render(<MemoryRouter><PersonaTradeJournalTab personaId="per_quant" /></MemoryRouter>);
    fireEvent.click(await screen.findByText("AAPL"));
    fireEvent.click(await screen.findByRole("button", { name: /Retry Reflection/i }));
    fireEvent.change(screen.getByPlaceholderText(/Provide a justification/i), {
      target: { value: "Joins settled" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit Command" }));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledTimes(1));
    expect(String(mockToast.success.mock.calls[0]?.[1]?.description)).toContain("retry-rcpt-42");
    expect(String(mockToast.success.mock.calls[0]?.[1]?.description)).not.toContain("undefined");
  });

  it("supports Governance review submission, Governance page link, and verified endorsement on return for sensitive paper candidates", async () => {
    activeLocale = "zh-TW";
    const beforeSubmit = reflectionFixture([
      {
        id: "orig-qinghe-1",
        lesson_candidate_id: "orig-qinghe-1",
        scope: "position sizing",
        proposed_change: "收緊模擬盤單筆部位上限",
        confidence: 0.82,
        reflection_version: "v1",
        target_env: "paper",
        review_state: "proposed",
        receipt: null,
        memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
        governance_review: {
          required: true,
          status: "not_requested",
          source: "governance_approvals",
          decision_id: null,
          decision_state: null,
          decision: null,
          endorsement_ready: false,
          reason: null,
        },
      },
      {
        id: "clean-paper-2",
        lesson_candidate_id: "clean-paper-2",
        scope: "notes",
        proposed_change: "一般紙上觀察筆記",
        confidence: 0.7,
        reflection_version: "v1",
        target_env: "paper",
        review_state: "proposed",
        receipt: null,
        memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
        governance_review: {
          required: false,
          status: "not_required",
          source: "governance_approvals",
          decision_id: null,
          endorsement_ready: true,
          reason: null,
        },
      },
    ]);

    const afterSubmit = reflectionFixture([
      {
        ...(beforeSubmit.data[0].lesson_candidates[0] as Record<string, unknown>),
        review_state: "pending_review",
        governance_review: {
          required: true,
          status: "pending",
          source: "governance_approvals",
          decision_id: "apv-tlc-0123456789abcdef",
          decision_state: "proposed",
          decision: null,
          endorsement_ready: false,
          reason: null,
        },
      },
      beforeSubmit.data[0].lesson_candidates[1] as Record<string, unknown>,
    ]);

    const afterGovernanceApproved = reflectionFixture([
      {
        ...(beforeSubmit.data[0].lesson_candidates[0] as Record<string, unknown>),
        review_state: "pending_review",
        governance_review: {
          required: true,
          status: "approved",
          source: "governance_approvals",
          decision_id: "apv-tlc-0123456789abcdef",
          decision_state: "decided",
          decision: "approved",
          endorsement_ready: true,
          reason: null,
        },
      },
      beforeSubmit.data[0].lesson_candidates[1] as Record<string, unknown>,
    ]);

    const afterEndorsed = reflectionFixture([
      {
        ...(beforeSubmit.data[0].lesson_candidates[0] as Record<string, unknown>),
        review_state: "endorsed",
        receipt: {
          operator_id: "operator-001",
          decided_at: "2026-12-03T19:00:00Z",
          action: "endorse",
          reason: "治理已核准，正式認可模擬盤教訓",
          audit_receipt_id: "apv-tlc-0123456789abcdef",
        },
        governance_review: {
          required: true,
          status: "approved",
          source: "governance_approvals",
          decision_id: "apv-tlc-0123456789abcdef",
          decision_state: "decided",
          decision: "approved",
          endorsement_ready: true,
          reason: null,
        },
      },
      beforeSubmit.data[0].lesson_candidates[1] as Record<string, unknown>,
    ]);

    mockListReflections.mockResolvedValueOnce(beforeSubmit).mockResolvedValueOnce(afterSubmit);
    mockSubmitLessonReview.mockResolvedValueOnce({
      data: {
        receipt_id: "lesson-orig-qinghe-1",
        action: "lesson.submit_review",
        persona_id: "per_quant",
        resource_id: "orig-qinghe-1",
        status: "accepted",
        review_state: "pending_review",
        receipt: null,
        governance_decision_id: "apv-tlc-0123456789abcdef",
        governance_decision: {
          required: true,
          status: "pending",
          decision_id: "apv-tlc-0123456789abcdef",
          endorsement_ready: false,
          reused: false,
        },
      },
      meta: {
        idempotent_replay: false,
        audit: {
          durable: true,
          record_ref: "memory:trade-lesson:orig-qinghe-1:pending_review",
          governance_decision_id: "apv-tlc-0123456789abcdef",
        },
      },
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );

    const sensitiveCard = await screen.findByTestId("lesson-candidate-orig-qinghe-1");
    const cleanCard = screen.getByTestId("lesson-candidate-clean-paper-2");

    // Sensitive paper candidate blocks Endorse until Governance approves, but exposes Submit for Governance review + independent Reject/Quarantine.
    expect(within(sensitiveCard).getByRole("button", { name: "認可" })).toBeDisabled();
    expect(within(sensitiveCard).getByRole("button", { name: "駁回" })).not.toBeDisabled();
    expect(within(sensitiveCard).getByRole("button", { name: "隔離" })).not.toBeDisabled();
    const submitGovBtn = within(sensitiveCard).getByRole("button", { name: "提交治理審查" });
    expect(submitGovBtn).not.toBeDisabled();

    // Ordinary nonsensitive paper sibling remains directly endorsable without Governance submission.
    expect(within(cleanCard).getByRole("button", { name: "認可" })).not.toBeDisabled();
    expect(within(cleanCard).queryByRole("button", { name: "提交治理審查" })).not.toBeInTheDocument();

    // Human submits Governance review in zh-TW.
    fireEvent.click(submitGovBtn);
    fireEvent.change(await screen.findByLabelText("可稽核送審理由："), {
      target: { value: "請治理團隊審核原紙上模擬盤候選教訓" },
    });
    fireEvent.click(screen.getByTestId("submit-review-confirm-button"));

    await waitFor(() => expect(mockSubmitLessonReview).toHaveBeenCalledTimes(1));
    expect(mockSubmitLessonReview).toHaveBeenCalledWith(
      "per_quant",
      "orig-qinghe-1",
      "請治理團隊審核原紙上模擬盤候選教訓",
      expect.objectContaining({ idempotencyKey: expect.stringMatching(/^idem-submit-orig-qinghe-1-/) }),
    );
    expect(String(mockToast.success.mock.calls[0]?.[1]?.description)).toContain("apv-tlc-0123456789abcdef");

    // Refreshed pending_review row links directly to the existing Governance page.
    const govLink = await screen.findByTestId("lesson-governance-link-orig-qinghe-1");
    expect(govLink).toHaveAttribute("href", "/management/governance/apv-tlc-0123456789abcdef");
    expect(within(screen.getByTestId("lesson-candidate-orig-qinghe-1")).getByRole("button", { name: "認可" })).toBeDisabled();

    // Return to the exact original lesson after Governance approval on refresh.
    unmount();
    mockListReflections.mockResolvedValueOnce(afterGovernanceApproved).mockResolvedValueOnce(afterEndorsed);
    mockDecideLesson.mockResolvedValueOnce({
      data: {
        receipt_id: "lesson-orig-qinghe-1",
        action: "lesson.decide",
        persona_id: "per_quant",
        resource_id: "orig-qinghe-1",
        status: "accepted",
        review_state: "endorsed",
        receipt: {
          operator_id: "operator-001",
          decided_at: "2026-12-03T19:00:00Z",
          action: "endorse",
          reason: "治理已核准，正式認可模擬盤教訓",
          audit_receipt_id: "apv-tlc-0123456789abcdef",
        },
        governance_decision_id: "apv-tlc-0123456789abcdef",
      },
      meta: {
        idempotent_replay: false,
        audit: {
          durable: true,
          record_ref: "memory:trade-lesson:orig-qinghe-1:endorsed",
          governance_decision_id: "apv-tlc-0123456789abcdef",
        },
      },
    });

    render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections&lesson=orig-qinghe-1"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );

    const readyCard = await screen.findByTestId("lesson-candidate-orig-qinghe-1");
    expect(readyCard).toHaveAttribute("data-focused", "true");
    const endorseBtn = within(readyCard).getByRole("button", { name: "認可" });
    expect(endorseBtn).not.toBeDisabled();

    fireEvent.click(endorseBtn);
    expect(await screen.findByTestId("decide-dialog-verified-governance")).toHaveTextContent("apv-tlc-0123456789abcdef");
    expect(screen.queryByLabelText(/部署計畫參照/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("可稽核決策理由："), {
      target: { value: "治理已核准，正式認可模擬盤教訓" },
    });
    fireEvent.click(screen.getByTestId("decide-confirm-button"));

    await waitFor(() => expect(mockDecideLesson).toHaveBeenCalledTimes(1));
    expect(mockDecideLesson).toHaveBeenCalledWith(
      "per_quant",
      "orig-qinghe-1",
      "治理已核准，正式認可模擬盤教訓",
      "endorsed",
      expect.objectContaining({
        approvalDecisionId: "apv-tlc-0123456789abcdef",
        deploymentPlanRef: undefined,
      }),
    );

    await waitFor(() => {
      expect(screen.getByTestId("lesson-state-badge-orig-qinghe-1")).toHaveTextContent("已認可");
    });
    expect(screen.queryByTestId("lesson-actions-orig-qinghe-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("lesson-receipt-orig-qinghe-1")).toHaveTextContent("apv-tlc-0123456789abcdef");
  });

  it("reuses the exact Idempotency-Key on retry after failure, translates owner errors, and warns on readback failure", async () => {
    const pendingReflection = reflectionFixture([
      {
        id: "lesson-retry-1",
        scope: "execution",
        proposed_change: "Retry safety test",
        confidence: 0.7,
        review_state: "proposed",
        receipt: null,
        memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
      },
    ]);
    mockListReflections.mockResolvedValueOnce(pendingReflection).mockRejectedValueOnce(new Error("Readback 503"));

    const unavailableErr = new BffError(503, {
      error: {
        code: "DEPENDENCY_UNAVAILABLE" as never,
        message: "Memory owner temporarily unreachable",
        i18nKey: "errors.DEPENDENCY_UNAVAILABLE",
        retryable: true,
        userActionable: false,
        correlationId: "corr-1",
      },
    });
    mockDecideLesson
      .mockRejectedValueOnce(unavailableErr)
      .mockResolvedValueOnce({
        data: {
          receipt_id: "lesson-lesson-retry-1",
          status: "accepted",
          review_state: "rejected",
          receipt: {
            operator_id: "operator-001",
            decided_at: "2026-12-03T19:10:00Z",
            action: "reject",
            reason: "Retried after outage",
            audit_receipt_id: "audit-retry-1",
          },
        },
        meta: {
          idempotent_replay: true,
          audit: { durable: true, record_ref: "memory:trade-lesson:lesson-retry-1:rejected" },
        },
      });

    render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );

    const card = await screen.findByTestId("lesson-candidate-lesson-retry-1");
    fireEvent.click(within(card).getByRole("button", { name: "Reject" }));
    fireEvent.change(await screen.findByLabelText("Auditable Reason:"), {
      target: { value: "Retried after outage" },
    });
    fireEvent.click(screen.getByTestId("decide-confirm-button"));

    const errBanner = await screen.findByTestId("decide-dialog-error");
    expect(errBanner).toHaveTextContent("Memory or Governance owner service is temporarily unavailable");

    // Clicking Submit again without changing inputs MUST reuse the exact same idempotencyKey.
    fireEvent.click(screen.getByTestId("decide-confirm-button"));
    await waitFor(() => expect(mockDecideLesson).toHaveBeenCalledTimes(2));
    const firstKey = mockDecideLesson.mock.calls[0]?.[4]?.idempotencyKey;
    const secondKey = mockDecideLesson.mock.calls[1]?.[4]?.idempotencyKey;
    expect(firstKey).toBeTruthy();
    expect(secondKey).toBe(firstKey);

    await waitFor(() => expect(mockToast.warning).toHaveBeenCalledTimes(1));
    expect(String(mockToast.warning.mock.calls[0]?.[0])).toContain("refreshing owner reflections failed");
    expect(String(mockToast.warning.mock.calls[0]?.[1]?.description)).toContain("lesson-lesson-retry-1");
    expect(String(mockToast.warning.mock.calls[0]?.[1]?.description)).toContain("Idempotent replay");
  });

  it("handles missing owner state, candidate not found, Memory owner unavailable, and Governance owner unavailable without inventing states", async () => {
    mockListReflections.mockResolvedValueOnce(
      reflectionFixture([
        {
          id: "c-unavail",
          scope: "execution",
          proposed_change: "Memory unavailable candidate",
          review_state: "unknown",
          receipt: null,
          memory_review: { status: "unavailable", source: "memory_trade_lessons", reason: "memory_owner_http_503" },
        },
        {
          id: "c-notfound",
          scope: "execution",
          proposed_change: "Unregistered candidate",
          review_state: "unknown",
          receipt: null,
          memory_review: { status: "unknown", source: "memory_trade_lessons", reason: "candidate_not_found" },
        },
        {
          id: "c-omitted",
          scope: "execution",
          proposed_change: "Legacy reflection snapshot without candidate state",
        },
        {
          id: "c-gov-unavail",
          scope: "position sizing",
          proposed_change: "Governance unavailable candidate",
          review_state: "proposed",
          receipt: null,
          memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
          governance_review: {
            required: true,
            status: "unavailable",
            source: "governance_approvals",
            decision_id: null,
            endorsement_ready: false,
            reason: "governance_owner_unavailable",
          },
        },
      ], "proposed"),
    );

    render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );

    const unavailCard = await screen.findByTestId("lesson-candidate-c-unavail");
    expect(within(unavailCard).getByTestId("lesson-owner-unavailable-c-unavail")).toHaveTextContent("memory_owner_http_503");
    expect(within(unavailCard).queryByTestId("lesson-actions-c-unavail")).not.toBeInTheDocument();

    const notFoundCard = screen.getByTestId("lesson-candidate-c-notfound");
    expect(within(notFoundCard).getByTestId("lesson-owner-missing-c-notfound")).toHaveTextContent("candidate_not_found");
    expect(within(notFoundCard).queryByTestId("lesson-actions-c-notfound")).not.toBeInTheDocument();

    const omittedCard = screen.getByTestId("lesson-candidate-c-omitted");
    expect(within(omittedCard).getByTestId("lesson-owner-missing-c-omitted")).toHaveTextContent("owner_state_missing");
    expect(within(omittedCard).queryByTestId("lesson-actions-c-omitted")).not.toBeInTheDocument();

    const govUnavailCard = screen.getByTestId("lesson-candidate-c-gov-unavail");
    expect(within(govUnavailCard).getByTestId("lesson-governance-review-c-gov-unavail")).toHaveTextContent("governance_owner_unavailable");
    expect(within(govUnavailCard).getByRole("button", { name: "Endorse" })).toBeDisabled();
    expect(within(govUnavailCard).getByRole("button", { name: "Reject" })).not.toBeDisabled();
    expect(within(govUnavailCard).getByRole("button", { name: "Quarantine" })).not.toBeDisabled();
  });

  it("preserves read-only viewer restrictions and write-disabled defaults without mutating", async () => {
    const sample = reflectionFixture([
      {
        id: "lesson-ro-1",
        scope: "position sizing",
        proposed_change: "Read-only verification candidate",
        review_state: "proposed",
        receipt: null,
        memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
        governance_review: {
          required: true,
          status: "pending",
          decision_id: "apv-tlc-readonly",
          endorsement_ready: false,
          reason: null,
        },
      },
    ]);
    mockListReflections.mockResolvedValue(sample);

    // 1. Read-only viewer: zero mutation controls rendered, Governance link still visible.
    currentWriteAccess = {
      ...defaultWriteAccess,
      roles: ["viewer"],
      writeAllowed: false,
      interactionAllowed: false,
    };
    const { unmount } = render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );
    await screen.findByTestId("lesson-candidate-lesson-ro-1");
    expect(screen.getByTestId("lesson-write-access-notice")).toHaveTextContent("Read-only session");
    expect(screen.queryByTestId("lesson-actions-lesson-ro-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("lesson-governance-link-lesson-ro-1")).toHaveAttribute(
      "href",
      "/management/governance/apv-tlc-readonly",
    );
    unmount();

    // 2. Operator with VITE_BFF_REAL_WRITES=false (writeAllowed=false): buttons disabled and fire zero commands.
    currentWriteAccess = {
      ...defaultWriteAccess,
      roles: ["operator"],
      writeAllowed: false,
    };
    render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );
    const card = await screen.findByTestId("lesson-candidate-lesson-ro-1");
    expect(screen.getByTestId("lesson-write-access-notice")).toHaveTextContent("Writes are disabled");
    const rejectBtn = within(card).getByRole("button", { name: "Reject" });
    expect(rejectBtn).toBeDisabled();
    fireEvent.click(rejectBtn);
    expect(mockDecideLesson).not.toHaveBeenCalled();
  });

  it("exercises the ordinary tradeJournal client entry point without browser-side action verb normalization", async () => {
    const actualMod = await vi.importActual<typeof import("@/lib/bff-v1/tradeJournal")>("@/lib/bff-v1/tradeJournal");
    const captured: Array<{ method: string; path: string; headers: Record<string, string>; body: unknown }> = [];

    setMockResolver((method, path) => async (req) => {
      captured.push({ method, path, headers: req.headers, body: req.body });
      if (method === "GET" && path.includes("/trade-reflections")) {
        return {
          kind: "json",
          status: 200,
          body: reflectionFixture([
            {
              id: "lesson-real-1",
              lesson_candidate_id: "lesson-real-1",
              review_state: "proposed",
              receipt: null,
              memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
            },
          ]),
        };
      }
      return {
        kind: "json",
        status: 202,
        body: {
          data: {
            receipt_id: "lesson-lesson-real-1",
            status: "accepted",
            review_state: path.includes(":submit-review") ? "pending_review" : "endorsed",
            governance_decision_id: "apv-tlc-client-1",
          },
          meta: { idempotent_replay: false, audit: { durable: true, record_ref: "memory:trade-lesson:lesson-real-1" } },
        },
      };
    });

    const refs = await actualMod.tradeJournal.reflections("per_quant");
    expect(refs.data[0].lesson_candidates[0].review_state).toBe("proposed");

    const submitRes = await actualMod.tradeJournal.submitLessonReview(
      "per_quant",
      "lesson-real-1",
      "提交治理審查測試",
      { idempotencyKey: "idem-fixed-submit-1" },
    );
    expect(submitRes.data.receipt_id).toBe("lesson-lesson-real-1");
    expect(submitRes.data.governance_decision_id).toBe("apv-tlc-client-1");

    // Options object: passes approval_decision_id only when supplied, preserves shipped "endorsed" verb for BFF normalization.
    await actualMod.tradeJournal.decideLesson(
      "per_quant",
      "lesson-real-1",
      "治理核准後認可",
      "endorsed",
      { approvalDecisionId: "apv-tlc-client-1", idempotencyKey: "idem-fixed-decide-1" },
    );

    // Backwards-compatible legacy 5th string arg (varianceAttribution) omits approval_decision_id and deployment_plan_ref.
    await actualMod.tradeJournal.decideLesson(
      "per_quant",
      "lesson-real-1",
      "Reject directly",
      "rejected",
      "timing",
    );

    expect(captured[1]).toMatchObject({
      method: "POST",
      path: "/bff/personas/per_quant/trade-lessons/lesson-real-1:submit-review",
      body: { reason: "提交治理審查測試" },
    });
    expect(captured[1].headers["Idempotency-Key"]).toBe("idem-fixed-submit-1");

    expect(captured[2]).toMatchObject({
      method: "POST",
      path: "/bff/personas/per_quant/trade-lessons/lesson-real-1:decide",
      body: {
        reason: "治理核准後認可",
        decision: "endorsed",
        approval_decision_id: "apv-tlc-client-1",
      },
    });
    expect(captured[2].body).not.toHaveProperty("deployment_plan_ref");
    expect(captured[2].headers["Idempotency-Key"]).toBe("idem-fixed-decide-1");

    expect(captured[3]).toMatchObject({
      method: "POST",
      path: "/bff/personas/per_quant/trade-lessons/lesson-real-1:decide",
      body: {
        reason: "Reject directly",
        decision: "rejected",
        variance_attribution: "timing",
      },
    });
    expect(captured[3].body).not.toHaveProperty("approval_decision_id");
  });

  it("shows deployment_plan_ref only for canary/live endorsement and translates governance denial codes in zh-TW", async () => {
    activeLocale = "zh-TW";
    mockListReflections.mockResolvedValueOnce(
      reflectionFixture([
        {
          id: "lesson-canary-1",
          lesson_candidate_id: "lesson-canary-1",
          scope: "risk_limit",
          proposed_change: "收緊金絲雀單日回撤上限",
          target_env: "canary",
          reflection_version: "v2",
          review_state: "pending_review",
          receipt: null,
          memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
          governance_review: {
            required: true,
            status: "approved",
            decision_id: "apv-tlc-canary-1",
            endorsement_ready: true,
            reason: null,
          },
        },
      ]),
    );
    mockDecideLesson.mockRejectedValueOnce(
      new BffError(403, {
        error: {
          code: "deployment_plan_required" as never,
          message: "Canary promotion requires verified deployment plan",
          i18nKey: "errors.deployment_plan_required",
          retryable: false,
          userActionable: true,
          correlationId: "corr-canary",
        },
      }),
    );

    render(
      <MemoryRouter initialEntries={["/management/personas/per_quant?tab=tradeJournal&journalTab=reflections"]}>
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );

    const card = await screen.findByTestId("lesson-candidate-lesson-canary-1");
    fireEvent.click(within(card).getByRole("button", { name: "認可" }));

    const planInput = await screen.findByLabelText("部署計畫參照（canary 環境必填）：");
    fireEvent.change(planInput, { target: { value: "plan-canary-009" } });
    fireEvent.change(screen.getByLabelText("可稽核決策理由："), {
      target: { value: "附帶已核准的部署計畫參照" },
    });
    fireEvent.click(screen.getByTestId("decide-confirm-button"));

    await waitFor(() => expect(mockDecideLesson).toHaveBeenCalledTimes(1));
    expect(mockDecideLesson).toHaveBeenCalledWith(
      "per_quant",
      "lesson-canary-1",
      "附帶已核准的部署計畫參照",
      "endorsed",
      expect.objectContaining({
        approvalDecisionId: "apv-tlc-canary-1",
        deploymentPlanRef: "plan-canary-009",
      }),
    );
    expect(await screen.findByTestId("decide-dialog-error")).toHaveTextContent(
      "晉升至 canary／live 環境必須提供已驗證的部署計畫參照",
    );
  });

  it("writes tab=tradeJournal alongside journalTab and lesson so browser reload restores the focused lesson", async () => {
    const LocationProbe = () => {
      const loc = useLocation();
      return <div data-testid="location-search">{loc.search}</div>;
    };

    const candidate = {
      id: "lesson-url-focus-1",
      lesson_candidate_id: "lesson-url-focus-1",
      scope: "routing_rules",
      proposed_change: "Preserve parent tradeJournal tab query on decision",
      confidence: 0.85,
      review_state: "proposed",
      receipt: null,
      memory_review: { status: "ok", source: "memory_trade_lessons", reason: null },
      governance_review: {
        required: false,
        status: "not_required",
        source: "governance_policy",
        endorsement_ready: true,
      },
    };
    mockListReflections.mockResolvedValue(reflectionFixture([candidate]));
    mockDecideLesson.mockResolvedValueOnce({
      data: {
        status: "accepted",
        receipt_id: "rcpt-url-focus-1",
        review_state: "endorsed",
        receipt: {
          operator_id: "operator-001",
          decided_at: "2026-12-03T10:00:00Z",
          action: "endorse",
          reason: "verified paper lesson",
          audit_receipt_id: "rcpt-url-focus-1",
        },
      },
      meta: { audit: { durable: true, record_ref: "memory:trade-lesson:lesson-url-focus-1:endorsed" } },
    });

    render(
      <MemoryRouter initialEntries={["/management/personas/per_quant"]}>
        <LocationProbe />
        <PersonaTradeJournalTab personaId="per_quant" />
      </MemoryRouter>,
    );

    await screen.findByText("AAPL");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Reflections" }), { button: 0, ctrlKey: false });
    const card = await screen.findByTestId("lesson-candidate-lesson-url-focus-1");
    expect(screen.getByTestId("location-search")).toHaveTextContent("tab=tradeJournal");
    expect(screen.getByTestId("location-search")).toHaveTextContent("journalTab=reflections");

    fireEvent.click(within(card).getByRole("button", { name: "Endorse" }));
    fireEvent.change(await screen.findByLabelText("Auditable Reason:"), {
      target: { value: "verified paper lesson" },
    });
    fireEvent.click(screen.getByTestId("decide-confirm-button"));

    await waitFor(() => expect(mockDecideLesson).toHaveBeenCalledTimes(1));
    const search = screen.getByTestId("location-search").textContent ?? "";
    const params = new URLSearchParams(search);
    expect(params.get("tab")).toBe("tradeJournal");
    expect(params.get("journalTab")).toBe("reflections");
    expect(params.get("lesson")).toBe("lesson-url-focus-1");
  });
});
