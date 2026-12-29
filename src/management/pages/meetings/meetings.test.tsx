import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import "@/i18n";
import i18n from "@/i18n";

vi.mock("tsx/esm/api", () => ({
  tsImport: async () => import("@/management/navigation/managementRouteManifest"),
}));

import { setMockResolver, type MockHandler } from "@/lib/bff-v1/client";
import { makeBffError } from "@/lib/bff-v1/errors";
import { bffV1, managementConsoleReads } from "@/lib/bff-v1";
import { adaptHumanInboxList } from "@/lib/bff-v1/management";
import { resetSharedQueryClientForTests } from "@/lib/bff-v1/queryKeys";
import {
  CANONICAL_CENTERS,
  MANAGEMENT_SIDEBAR_GROUPS,
} from "@/management/navigation/managementRouteManifest";
import {
  BASELINE_ROUTES,
  ENTITY_LIST_ENDPOINTS,
} from "../../../../scripts/lib/management-routes.mjs";
import { MeetingsCenterPage } from "./MeetingsCenterPage";
import { MeetingDetailPage } from "./MeetingDetailPage";
import {
  canAccessMeetingTicketRoute,
  formatMeetingWaitDeadline,
  formatMeetingWaitQuestion,
  isFailedMeeting,
  isWaitingForEvidenceMeeting,
  knownMeetingRound,
  resolveMeetingWaitAssignee,
  resolveMeetingWaitNavigation,
  summarizeHiddenFailedMeetings,
} from "./meetingDisplay";
import { ConsultRulesPage } from "../governance/ConsultRulesPage";
import { HumanInboxPage } from "../oversight/_core";

void i18n.changeLanguage("en-US");

const access = vi.hoisted(() => ({
  value: {
    loading: false,
    interactionAllowed: true,
    interactionDisabledReason: null,
    writeAllowed: true,
    writeDisabledReason: null,
  } as {
    loading: boolean;
    interactionAllowed: boolean;
    interactionDisabledReason: string | null;
    writeAllowed: boolean;
    writeDisabledReason: string | null;
    roles?: string[];
  },
}));

vi.mock("@/agora/useAgoraWriteAccess", () => ({
  useAgoraWriteAccess: () => access.value,
}));

type RouteSpec = { method: string; path: string; handler: MockHandler };
let routes: RouteSpec[] = [];
let calls: Array<{
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
}> = [];

const json = (body: unknown, status = 200) => ({ kind: "json" as const, status, body });

function on(method: string, path: string, handler: MockHandler | unknown) {
  routes.push({
    method,
    path,
    handler: typeof handler === "function" ? (handler as MockHandler) : () => json(handler),
  });
}

// Recorded BFF responses mirroring BFF-MEETINGS-VIEWS-R2-20261116 shapes
const recordedListResponse = {
  status: "ok",
  owner: "consultation",
  reason: null,
  empty: false,
  fallback_used: false,
  data: {
    id: "management-meetings",
    status: "ok",
    source: "consultation",
    empty: false,
    items: [
      {
        id: "mtg-001",
        meeting_id: "mtg-001",
        meeting_type: "MT-1",
        topic: "Weekly pool evolution review #1",
        status: "open",
        outcome: "IN_PROGRESS",
        chair_persona_id: "persona-alpha",
        participants: [
          { persona_id: "persona-alpha", role: "chair", origin: "institutional" },
          { persona_id: "persona-risk-officer", role: "risk", origin: "institutional" },
          { persona_id: "advisor-macro-1", role: "participant", origin: "agora_advisor" },
        ],
        participant_count: 3,
        has_agora_participants: true,
        has_private_servant: false,
        round: 2,
        created_at: "2026-11-16T10:00:00Z",
        closed_at: null,
        href: "/management/meetings/mtg-001",
      },
      {
        id: "mtg-002",
        meeting_id: "mtg-002",
        meeting_type: "MT-4",
        topic: "Performance attribution review for trader-alice",
        status: "closed",
        outcome: "REVIEW",
        chair_persona_id: "persona-beta",
        participants: [
          { persona_id: "persona-beta", role: "chair", origin: "institutional" },
          {
            persona_id: "servant-alice",
            role: "participant",
            origin: "private_servant",
            servant: true,
            agora_user_id: "trader-alice",
          },
        ],
        participant_count: 2,
        has_agora_participants: true,
        has_private_servant: true,
        round: 2,
        created_at: "2026-11-16T08:00:00Z",
        closed_at: "2026-11-16T08:10:00Z",
        href: "/management/meetings/mtg-002",
      },
    ],
    summary: {
      total_items: 2,
      returned_items: 2,
      open_count: 1,
      closed_count: 1,
      review_count: 1,
    },
  },
};

const recordedProposalsResponse = {
  status: "ok",
  owner: "consultation",
  reason: null,
  empty: false,
  fallback_used: false,
  data: {
    id: "management-meeting-proposals",
    status: "ok",
    source: "consultation",
    empty: false,
    items: [
      {
        id: "prop-001",
        proposal_id: "prop-001",
        meeting_id: "mtg-001",
        meeting_href: "/management/meetings/mtg-001",
        kind: "research_demand",
        sponsor_persona_id: "persona-alpha",
        downstream: {
          target: "research_demand",
          id: "rd-101",
          status: "pending",
          href: "/management/experiments",
        },
      },
      {
        id: "prop-002",
        proposal_id: "prop-002",
        meeting_id: "mtg-002",
        meeting_href: "/management/meetings/mtg-002",
        kind: "governance_approval",
        sponsor_persona_id: "persona-beta",
        downstream: {
          target: "governance_approval",
          id: "apv-202",
          status: "pending_operator",
          href: "/management/approvals?id=apv-202",
        },
      },
    ],
  },
};

const recordedCatalogueResponse = {
  status: "ok",
  owner: "consultation",
  reason: null,
  empty: false,
  fallback_used: false,
  data: {
    id: "management-meeting-catalogue",
    status: "ok",
    source: "consultation",
    types: [
      {
        meeting_type: "MT-1",
        enabled: true,
        cadence: "weekly",
        roster_rule: {
          chair: "owning_persona",
          participants: ["owning_persona", "peer_different_style", "persona-risk-officer"],
          min_trading_personas: 1,
          requires_risk: true,
          requires_red_team: false,
          allow_agora_advisor: true,
          allow_owning_user_servant: true,
          allow_subject_trader_servant: false,
          description: "owner + 1 peer trading persona of a different style (rotating) + risk persona",
        },
        budget: { max_participants: 5, max_rounds: 2, weekly_limit: 3 },
      },
      {
        meeting_type: "MT-4",
        enabled: true,
        cadence: "event_attribution",
        roster_rule: {
          chair: "closest_institutional_persona",
          participants: [
            "subject_persona_or_trader_servant",
            "counter_party_persona",
            "peers_same_strategy_family",
            "persona-risk-officer",
            "persona-red-team",
          ],
          min_trading_personas: 1,
          requires_risk: true,
          requires_red_team: true,
          red_team_assigned_case: "luck_or_small_sample_or_confounder",
          allow_agora_advisor: true,
          allow_owning_user_servant: true,
          allow_subject_trader_servant: true,
          description:
            "subject (persona or trader's own servant) + party that decided the other way + peers of same strategy family + risk persona + red-team persona",
        },
        budget: { max_participants: 5, max_rounds: 2, weekly_limit: 3 },
      },
    ],
    schedule: [
      {
        persona_id: "persona-alpha",
        meeting_type: "MT-1",
        last_run_at: "2026-11-09T10:00:00Z",
        next_due_at: "2026-11-16T10:00:00Z",
        weekly_count: 1,
        weekly_limit: 3,
      },
    ],
    refusals: [
      {
        persona_id: "persona-alpha",
        meeting_type: "MT-3",
        reason: "insufficient_participants",
        at: "2026-11-16T09:00:00Z",
      },
    ],
  },
};

const recordedDetailResponse = {
  status: "ok",
  owner: "consultation",
  reason: null,
  fallback_used: false,
  data: {
    id: "mtg-001",
    meeting_id: "mtg-001",
    meeting_type: "MT-4",
    topic: "Performance attribution review for trader-alice",
    status: "closed",
    outcome: "PROPOSALS_ISSUED",
    chair_persona_id: "persona-alpha",
    convened_by: { kind: "agora_user", id: "trader-alice", agora_user_id: "trader-alice" },
    subject_ref: { kind: "trader", id: "trader-alice", account_id: "acct-alice-01" },
    attribution_record_id: "attr-001",
    attribution_record: {
      record_id: "attr-001",
      subject_kind: "trader",
      subject_id: "trader-alice",
      agora_user_id: "trader-alice",
      account_id: "acct-alice-01",
      broker_ids: ["brk-ib-01"],
      direction: "outstanding",
      decomposition: {
        selection: 0.04,
        entry_timing: 0.02,
        sizing: 0.01,
        exit: 0.01,
        costs: -0.002,
      },
      sample_size: 18,
      luck_interval: [0.01, 0.06],
    },
    participants: [
      { persona_id: "persona-alpha", role: "chair", origin: "institutional" },
      { persona_id: "persona-red-team", role: "red_team", origin: "institutional" },
      {
        persona_id: "servant-alice",
        role: "participant",
        origin: "private_servant",
        servant: true,
        agora_user_id: "trader-alice",
        account_id: "acct-alice-01",
        broker_ids: ["brk-ib-01"],
      },
    ],
    agenda: ["Review outlier attribution attr-001", "Formulate testable causal hypothesis"],
    case_file_items: [
      {
        item_id: "cf-shared-1",
        kind: "pool_health",
        relevance_scope: "committee",
        source_owner: "evaluation",
        excerpt: "Shared pool Sharpe 1.62 over 20d window",
      },
      {
        item_id: "cf-private-leak-1",
        kind: "memory",
        relevance_scope: "persona_private",
        memory_layer: "persona_private",
        source_owner: "memory",
        excerpt: "NEVER_SHOW_PRIVATE_MEMORY_EXCERPT_001",
      },
      {
        item_id: "cf-agora-lock-1",
        kind: "agora_decision_lock",
        relevance_scope: "committee",
        source_owner: "agora",
        agora_user_id: "trader-alice",
        account_id: "acct-alice-01",
        broker_ids: ["brk-ib-01"],
        raw_text: "Trader Alice entered early stop-loss on high VIX day",
        excerpt: "Decision lock dl-99",
      },
    ],
    private_items_withheld: 2,
    pre_read: {
      interpretations: [
        {
          persona_id: "persona-alpha",
          relevance_scope: "committee",
          text: "Committee-visible interpretation of drawdown control.",
          private_memory: "NEVER_SHOW_PRIVATE_FIELD_002",
        },
        {
          persona_id: "persona-secret",
          relevance_scope: "persona_private",
          text: "NEVER_SHOW_PRIVATE_INTERPRETATION_003",
        },
      ],
    },
    rounds: [
      {
        round: 1,
        positions: [
          {
            label: "participant:chair:momentum",
            persona_id: "persona-alpha",
            revealed_persona_id: "persona-alpha",
            role: "chair",
            style: "momentum",
            stance: "support_hypothesis",
            confidence: 0.82,
            citations: ["cf-shared-1", "cf-agora-lock-1"],
            changed: false,
            private_memory: "NEVER_SHOW_PRIVATE_ROUND_004",
          },
          {
            label: "participant:red_team:contrarian",
            persona_id: "persona-red-team",
            revealed_persona_id: "persona-red-team",
            role: "red_team",
            style: "contrarian",
            stance: "argue_small_sample",
            confidence: 0.65,
            citations: ["cf-shared-1"],
            changed: false,
          },
        ],
      },
      {
        round: 2,
        positions: [
          {
            label: "participant:chair:momentum",
            persona_id: "persona-alpha",
            revealed_persona_id: "persona-alpha",
            role: "chair",
            style: "momentum",
            stance: "support_with_regime_control",
            confidence: 0.88,
            citations: ["cf-shared-1", "cf-agora-lock-1"],
            changed: true,
          },
          {
            label: "participant:red_team:contrarian",
            persona_id: "persona-red-team",
            revealed_persona_id: "persona-red-team",
            role: "red_team",
            style: "contrarian",
            stance: "dissent_recorded",
            confidence: 0.6,
            citations: ["cf-shared-1"],
            changed: false,
          },
        ],
      },
    ],
    label_reveal: {
      "participant:chair:momentum": "persona-alpha",
      "participant:red_team:contrarian": "persona-red-team",
    },
    anonymised_labels_revealed: true,
    synthesis: {
      proposals: [
        {
          proposal_id: "prop-001",
          meeting_id: "mtg-001",
          kind: "research_demand",
          sponsor_persona_id: "persona-alpha",
          downstream: {
            target: "research_demand",
            id: "rd-101",
            status: "pending",
            href: "/management/experiments",
          },
        },
      ],
      tally: { support: 0.88, dissent: 0.6, binding: false },
      dissent_memo_id: "memo-dissent-001",
      outcome: "PROPOSALS_ISSUED",
    },
    proposals: [
      {
        proposal_id: "prop-001",
        meeting_id: "mtg-001",
        kind: "research_demand",
        sponsor_persona_id: "persona-alpha",
        downstream: {
          target: "research_demand",
          id: "rd-101",
          status: "pending",
          href: "/management/experiments",
        },
      },
    ],
    writebacks: [
      {
        persona_id: "persona-alpha",
        entry_id: "pmem-wb-001",
        content: "NEVER_SHOW_WRITEBACK_PRIVATE_TEXT_005",
      },
      {
        persona_id: "persona-red-team",
        entry_id: "pmem-wb-002",
      },
    ],
    usage: { participants: 3, rounds: 2, calls: 10 },
    created_at: "2026-11-16T10:00:00Z",
    closed_at: "2026-11-16T10:05:00Z",
  },
};

beforeEach(() => {
  routes = [];
  calls = [];
  access.value = {
    loading: false,
    interactionAllowed: true,
    interactionDisabledReason: null,
    writeAllowed: true,
    writeDisabledReason: null,
  };
  setMockResolver((method, path) => {
    const hit = routes.find((r) => r.method === method && r.path === path);
    if (!hit) return undefined;
    return async (req) => {
      calls.push({
        method,
        path,
        query: req.query,
        body: req.body,
        headers: req.headers,
      });
      return hit.handler(req);
    };
  });
});

afterEach(() => {
  cleanup();
  setMockResolver(undefined);
  vi.restoreAllMocks();
});

function renderCenter(initialUrl = "/management/meetings") {
  return render(
    <MemoryRouter initialEntries={[initialUrl]}>
      <Routes>
        <Route path="/management/meetings" element={<MeetingsCenterPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderDetail(initialUrl = "/management/meetings/mtg-001") {
  return render(
    <MemoryRouter initialEntries={[initialUrl]}>
      <Routes>
        <Route path="/management/meetings/:id" element={<MeetingDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Meetings route manifest and acceptance crawl inventory (AC1 & AC6)", () => {
  it("registers /management/meetings in groups.researchAndEvolution with the four tabs of design 11.3 and in the crawl baseline", () => {
    const group = MANAGEMENT_SIDEBAR_GROUPS.find((g) => g.labelKey === "groups.researchAndEvolution");
    expect(group).toBeDefined();
    const meetingsItem = group!.items.find((i) => i.id === "meetings");
    expect(meetingsItem).toBeDefined();
    expect(meetingsItem!.to).toBe("/management/meetings");

    expect(CANONICAL_CENTERS.meetings.path).toBe("/management/meetings");
    expect(CANONICAL_CENTERS.meetings.tabs.map((t) => t.id)).toEqual([
      "upcoming",
      "history",
      "proposals",
      "rules",
    ]);

    expect(BASELINE_ROUTES.some((r: { path: string; kind: string }) => r.path === "/management/meetings" && r.kind === "nav")).toBe(true);
    expect(BASELINE_ROUTES.some((r: { path: string; entity?: string }) => r.path === "/management/meetings/mtg_001" && r.entity === "meetings")).toBe(true);
    expect(ENTITY_LIST_ENDPOINTS.meetings).toBe("/bff/management/meetings");
  });
});

describe("MeetingsCenterPage (AC1, AC5, AC6, AC7)", () => {
  it("renders all four tabs reading only the BFF meetings routes", async () => {
    on("GET", "/bff/management/meetings", recordedListResponse);
    on("GET", "/bff/management/meetings/proposals", recordedProposalsResponse);
    on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);

    const { unmount } = renderCenter("/management/meetings?tab=upcoming");

    // Upcoming tab shows open meeting mtg-001
    expect(await screen.findByTestId("meeting-row-mtg-001")).toBeInTheDocument();
    expect(screen.getByText("Weekly pool evolution review #1")).toBeInTheDocument();
    unmount();

    // History tab shows closed meeting mtg-002 with REVIEW outcome wording and no raw REVIEW code
    // (Operator decision 2026-12-02, FE-MEETINGS-CARD-NO-RAW-CODE-OR-ID-20261202).
    const { unmount: unmountHistory } = renderCenter("/management/meetings?tab=history");
    expect(await screen.findByTestId("meeting-history-row-mtg-002")).toBeInTheDocument();
    const reviewOutcomeBadge = screen.getByTestId("meeting-outcome-mtg-002");
    expect(reviewOutcomeBadge).toHaveTextContent(
      "Chair conclusion unreadable; awaiting operator disposition",
    );
    expect(reviewOutcomeBadge).toHaveAttribute("data-review-state", "awaiting_disposition");
    expect(reviewOutcomeBadge).not.toHaveTextContent("REVIEW");
    unmountHistory();

    // Proposals tab shows proposals and live downstream links
    const { unmount: unmountProposals } = renderCenter("/management/meetings?tab=proposals");
    expect(await screen.findByTestId("meeting-proposal-row-prop-001")).toBeInTheDocument();
    expect(screen.getByTestId("proposal-downstream-link-prop-001")).toHaveAttribute(
      "href",
      "/management/experiments",
    );
    expect(screen.getByTestId("proposal-downstream-link-prop-002")).toHaveAttribute(
      "href",
      "/management/approvals?id=apv-202",
    );
    unmountProposals();

    // Rules & Budget tab (reachable via ?tab=rules and ?tab=budget) shows types, schedule, and refusals
    const { unmount: unmountRules } = renderCenter("/management/meetings?tab=budget");
    expect(await screen.findByTestId("meetings-catalogue-view")).toBeInTheDocument();
    expect(screen.getByTestId("catalogue-type-MT-1")).toHaveTextContent(
      "owner + 1 peer trading persona of a different style (rotating) + risk persona",
    );
    expect(screen.getByTestId("catalogue-type-MT-4")).toHaveTextContent(
      "subject (persona or trader's own servant) + party that decided the other way + peers of same strategy family + risk persona + red-team persona",
    );
    expect(screen.getByTestId("catalogue-schedule-persona-alpha-MT-1")).toHaveTextContent(
      "2026-11-16T10:00:00Z",
    );
    expect(screen.getByTestId("catalogue-refusal-MT-3-0")).toHaveTextContent(
      "insufficient_participants",
    );
    unmountRules();

    // Verify only BFF meetings routes were read
    for (const call of calls) {
      expect(call.path.startsWith("/bff/management/meetings")).toBe(true);
    }
  });

  it("renders explicit empty states and explicit unavailable states with recorded reason", async () => {
    // 1. Explicit empty states
    on("GET", "/bff/management/meetings", { status: "ok", owner: "consultation", data: { items: [] } });
    on("GET", "/bff/management/meetings/proposals", { status: "ok", owner: "consultation", data: { items: [] } });
    on("GET", "/bff/management/meetings/catalogue", {
      status: "ok",
      owner: "consultation",
      data: { types: [], schedule: [], refusals: [] },
    });

    const { unmount } = renderCenter("/management/meetings?tab=upcoming");
    expect(await screen.findByTestId("meetings-upcoming-empty")).toBeInTheDocument();
    unmount();

    // 2. Explicit unavailable states
    routes = [];
    on("GET", "/bff/management/meetings", {
      status: "unavailable",
      owner: "consultation",
      reason: "consultation_owner_unavailable",
      data: { status: "unavailable", reason: "consultation_owner_unavailable", items: [] },
    });
    on("GET", "/bff/management/meetings/proposals", {
      status: "unavailable",
      owner: "consultation",
      reason: "consultation_owner_unavailable",
      data: { status: "unavailable", reason: "consultation_owner_unavailable", items: [] },
    });
    on("GET", "/bff/management/meetings/catalogue", {
      status: "unavailable",
      owner: "consultation",
      reason: "consultation_owner_unavailable",
      data: { status: "unavailable", reason: "consultation_owner_unavailable", types: [], schedule: [], refusals: [] },
    });

    renderCenter("/management/meetings?tab=upcoming");
    const unavailable = await screen.findByTestId("meetings-unavailable");
    expect(unavailable).toHaveTextContent("consultation_owner_unavailable");
  });

  it("write-gates the convene action and sends an Idempotency-Key when enabled", async () => {
    on("GET", "/bff/management/meetings", recordedListResponse);
    on("GET", "/bff/management/meetings/proposals", recordedProposalsResponse);
    on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);
    on("POST", "/bff/management/meetings", {
      status: "ok",
      meeting_id: "mtg-conv-001",
      data: {
        meeting_id: "mtg-conv-001",
        status: "convened",
        meeting_type: "MT-3",
        topic: "Evaluate volatility breakout candidates",
      },
    });

    // 1. Write-gated when disabled
    access.value = {
      loading: false,
      interactionAllowed: false,
      interactionDisabledReason: "Interaction writes are disabled by deployment policy.",
      writeAllowed: false,
      writeDisabledReason: "Writes are disabled.",
    };
    const { unmount } = renderCenter();
    await screen.findByTestId("meeting-row-mtg-001");
    expect(screen.getByTestId("convene-meeting-submit")).toBeDisabled();
    expect(screen.getByTestId("meetings-write-disabled")).toHaveTextContent(
      "Interaction writes are disabled by deployment policy.",
    );
    unmount();

    // 2. Enabled write sends POST with Idempotency-Key
    access.value = {
      loading: false,
      interactionAllowed: true,
      interactionDisabledReason: null,
      writeAllowed: true,
      writeDisabledReason: null,
    };
    renderCenter();
    await screen.findByTestId("meeting-row-mtg-001");

    fireEvent.change(screen.getByTestId("convene-meeting-type"), { target: { value: "MT-3" } });
    fireEvent.change(screen.getByTestId("convene-meeting-topic"), {
      target: { value: "Evaluate volatility breakout candidates" },
    });
    fireEvent.change(screen.getByTestId("convene-meeting-participants"), {
      target: { value: "persona-alpha, persona-red-team" },
    });
    fireEvent.click(screen.getByTestId("convene-meeting-submit"));

    const receipt = await screen.findByTestId("convene-meeting-receipt");
    expect(receipt).toHaveTextContent("mtg-conv-001");

    const postCall = calls.find((c) => c.method === "POST" && c.path === "/bff/management/meetings");
    expect(postCall).toBeDefined();
    expect(postCall!.headers["Idempotency-Key"]).toBeTruthy();
    expect(postCall!.body).toEqual({
      meeting_type: "MT-3",
      topic: "Evaluate volatility breakout candidates",
      participants: ["persona-alpha", "persona-red-team"],
    });
  });

  describe("convene retry idempotency", () => {
    const enable = () => {
      access.value = {
        loading: false,
        interactionAllowed: true,
        interactionDisabledReason: null,
        writeAllowed: true,
        writeDisabledReason: null,
      };
    };
    const postKeys = () =>
      calls
        .filter((c) => c.method === "POST" && c.path === "/bff/management/meetings")
        .map((c) => c.headers["Idempotency-Key"]);
    const setup = async (handler: MockHandler) => {
      on("GET", "/bff/management/meetings", recordedListResponse);
      on("GET", "/bff/management/meetings/proposals", recordedProposalsResponse);
      on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);
      on("POST", "/bff/management/meetings", handler);
      enable();
      renderCenter();
      await screen.findByTestId("meeting-row-mtg-001");
    };
    const fill = (topic: string) =>
      fireEvent.change(screen.getByTestId("convene-meeting-topic"), { target: { value: topic } });
    const submit = () => fireEvent.click(screen.getByTestId("convene-meeting-submit"));
    const okBody = {
      status: "ok",
      meeting_id: "mtg-conv-002",
      data: { meeting_id: "mtg-conv-002", status: "convened" },
    };

    it("reuses the key on retry of the same form, mints a new key for a changed topic and after success", async () => {
      let n = 0;
      await setup(() => {
        n += 1;
        if (n <= 2) {
          return {
            kind: "error",
            error: makeBffError({ code: "UNKNOWN_ERROR", message: "boom", cause: "some_failure" }),
          };
        }
        return json(okBody);
      });
      fill("Topic A");
      submit();
      await screen.findByTestId("convene-meeting-error");
      await waitFor(() => expect(screen.getByTestId("convene-meeting-submit")).not.toBeDisabled());
      submit();
      await waitFor(() => expect(postKeys()).toHaveLength(2));
      await waitFor(() => expect(screen.getByTestId("convene-meeting-submit")).not.toBeDisabled());
      expect(postKeys()[1]).toBe(postKeys()[0]);

      fill("Topic B");
      submit();
      await screen.findByTestId("convene-meeting-receipt");
      expect(postKeys()).toHaveLength(3);
      expect(postKeys()[2]).not.toBe(postKeys()[0]);

      fill("Topic B");
      submit();
      await waitFor(() => expect(postKeys()).toHaveLength(4));
      expect(postKeys()[3]).not.toBe(postKeys()[2]);
    });

    it("shows outcome-unknown text on owner_write_outcome_unknown and keeps the form", async () => {
      await setup(() => ({
        kind: "error",
        error: makeBffError({
          code: "UNKNOWN_ERROR",
          message: "timeout",
          details: { reason: "owner_write_outcome_unknown" },
        }),
      }));
      fill("Topic A");
      submit();
      const err = await screen.findByTestId("convene-meeting-error");
      expect(err).toHaveTextContent(/may already have been convened/);
      expect(err).not.toHaveTextContent("owner_write_outcome_unknown");
      expect(screen.getByTestId("convene-meeting-topic")).toHaveValue("Topic A");
    });
  });
});

describe("MeetingDetailPage (AC2, AC6, AC7)", () => {
  it("renders header, MT-4 attribution, agenda, case-file items, pre-read, rounds with anonymised labels and operator reveal, synthesis, dissent, proposals with downstream links, writeback IDs, and usage while never showing private memory text", async () => {
    on("GET", "/bff/management/meetings/mtg-001", recordedDetailResponse);

    renderDetail("/management/meetings/mtg-001");

    expect(await screen.findByTestId("meeting-detail-header")).not.toHaveTextContent("mtg-001");
    expect(screen.getByTestId("meeting-detail-header")).toHaveTextContent(
      "Performance attribution review for trader-alice",
    );
    expect(screen.getByTestId("servant-flag-servant-alice")).toHaveTextContent("Private assistant");

    // MT-4 attribution record above rounds
    expect(screen.getByTestId("meeting-detail-attribution")).toHaveTextContent("attr-001");
    expect(screen.getByTestId("meeting-detail-attribution")).toHaveTextContent("trader-alice");
    expect(screen.getByTestId("meeting-detail-attribution")).toHaveTextContent("selection=0.04");

    // Agenda
    expect(screen.getByTestId("meeting-detail-agenda")).toHaveTextContent(
      "Review outlier attribution attr-001",
    );

    // Case-file items
    expect(screen.getByTestId("case-file-item-cf-shared-1")).toHaveTextContent(
      "Shared pool Sharpe 1.62 over 20d window",
    );
    expect(screen.getByTestId("case-file-item-cf-agora-lock-1")).toHaveTextContent(
      "Trader Alice entered early stop-loss on high VIX day",
    );

    // Pre-read interpretations
    expect(screen.getByTestId("pre-read-item-persona-alpha")).toHaveTextContent(
      "Committee-visible interpretation of drawdown control.",
    );

    // Round 1 & Round 2 with anonymised labels + operator-only reveal
    const round1 = screen.getByTestId("meeting-round-1");
    expect(round1).toHaveTextContent("Initial positions");
    expect(round1).toHaveTextContent("Chair");
    expect(round1).not.toHaveTextContent(/kept position|changed position/i);
    expect(screen.queryByTestId("meeting-label-reveal")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("meeting-label-reveal-toggle"));
    expect(screen.getByTestId("meeting-round-2")).toHaveTextContent(
      "support_with_regime_control",
    );
    expect(screen.getByTestId("meeting-label-reveal")).toHaveTextContent(
      "participant:chair:momentum → persona-alpha",
    );
    expect(screen.getByTestId("round-2-revealed-participant:chair:momentum")).toHaveTextContent(
      "persona-alpha",
    );

    // Synthesis & dissent
    expect(screen.getByTestId("meeting-detail-synthesis")).toHaveTextContent("Proposals issued");
    expect(screen.getByTestId("meeting-synthesis-tally")).toHaveTextContent("Support score 0.88");
    expect(screen.getByTestId("meeting-dissent-memo")).toHaveTextContent("memo-dissent-001");

    // Proposals with live downstream link
    expect(screen.getByTestId("proposal-downstream-link-prop-001")).toHaveAttribute(
      "href",
      "/management/experiments",
    );

    // Memory writeback IDs only
    expect(screen.getByTestId("writeback-persona-alpha-pmem-wb-001")).toHaveTextContent(
      "pmem-wb-001",
    );
    expect(screen.getByTestId("writeback-persona-red-team-pmem-wb-002")).toHaveTextContent(
      "pmem-wb-002",
    );

    // Usage
    expect(screen.getByTestId("meeting-detail-usage")).toHaveTextContent("3 participants");
    expect(screen.getByTestId("meeting-detail-usage")).toHaveTextContent("2 recorded rounds");
    expect(screen.getByTestId("meeting-detail-usage")).toHaveTextContent("10 calls");

    // Never shows private memory text anywhere
    const pageText = document.body.textContent ?? "";
    expect(pageText).not.toContain("NEVER_SHOW_PRIVATE_MEMORY_EXCERPT_001");
    expect(pageText).not.toContain("NEVER_SHOW_PRIVATE_FIELD_002");
    expect(pageText).not.toContain("NEVER_SHOW_PRIVATE_INTERPRETATION_003");
    expect(pageText).not.toContain("NEVER_SHOW_PRIVATE_ROUND_004");
    expect(pageText).not.toContain("NEVER_SHOW_WRITEBACK_PRIVATE_TEXT_005");
  });

  it("reads a legacy no-proposal meeting in order and opens the matching citation without inferring evidence or assent", async () => {
    await i18n.changeLanguage("zh-TW");
    const topic = "Pool evolution review for persona-unresolved (2026-W47)";
    const label = "role:risk_reviewer|style:risk_governance#2";
    const position = {
      role: "risk_reviewer",
      label,
      persona_display_name: "Hidden identity",
      stance: "request_more_research",
      changed: false,
      citations: ["artifact-review"],
    };
    on("GET", "/bff/management/meetings/mtg-legacy", {
      status: "ok",
      data: {
        meeting_id: "mtg-legacy",
        meeting_type: "MT-1",
        status: "closed",
        outcome: "completed_no_proposal",
        topic,
        topic_summary: { kind: "pool_evolution_review", subject_persona_id: "persona-unresolved", period: "2026-W47" },
        agenda: [topic],
        rounds: [
          { round: 2, positions: [{ ...position, accepted: ["baseline_case_facts", "Previous risk constraint"], disputed: ["Available sample size", "cf-private"] }] },
          { round: 1, positions: [position] },
        ],
        anonymised_labels_revealed: false,
        case_file_items: [
          { item_id: "legacy-reference", source_id: "artifact-review", kind: "evidence_ref", excerpt: `Evidence artifact-review for ${topic}` },
          { item_id: "cf-private", kind: "memory", relevance_scope: "persona_private", excerpt: "PRIVATE" },
        ],
        synthesis: {
          summary: "The referenced review was unavailable to participants.",
          tally: { by_stance: { request_more_research: 1 }, voting: false, binding: false },
          dissent_memo_id: "ordinary-memo-reference",
        },
      },
    });
    renderDetail("/management/meetings/mtg-legacy");

    const header = await screen.findByTestId("meeting-detail-header");
    expect(within(header).getByRole("heading", { level: 1 })).toHaveTextContent("策略池演進檢討（2026-W47）");
    expect(header).toHaveTextContent("已結束，未提出提案");
    expect(header).toHaveTextContent("紀錄僅附引用，未收錄來源內容");
    expect(header).not.toHaveTextContent("ordinary-memo-reference");
    expect(screen.getByTestId("meeting-synthesis-tally")).toHaveTextContent("建議補充研究 1");
    expect(screen.queryByTestId("meeting-detail-agenda")).not.toBeInTheDocument();
    expect(screen.queryByTestId("meeting-label-reveal-toggle")).not.toBeInTheDocument();

    const rounds = screen.getByTestId("meeting-detail-rounds");
    expect(within(rounds).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "第 1 輪 · 各自提出初步立場",
      "第 2 輪 · 回應前一輪意見",
    ]);
    expect(rounds).not.toHaveTextContent(/Hidden identity|risk_governance|baseline_case_facts|cf-private/);
    expect(screen.getByTestId("meeting-round-1")).not.toHaveTextContent("維持立場");
    const secondRound = screen.getByTestId("meeting-round-2");
    expect(secondRound).toHaveTextContent("風險審查");
    expect(secondRound).toHaveTextContent("維持立場");
    expect(secondRound).toHaveTextContent("Previous risk constraint");
    expect(secondRound).toHaveTextContent("Available sample size");

    const source = screen.getByTestId("case-file-item-legacy-reference");
    expect(source.closest("details")).not.toHaveAttribute("open");
    const citation = within(secondRound).getByRole("link", { name: "卷宗第 1 項" });
    expect(citation).toHaveAttribute("href", `#${source.id}`);
    fireEvent.click(citation);
    expect(source.closest("details")).toHaveAttribute("open");
    expect(source).toHaveTextContent("紀錄僅附引用，未收錄來源內容");
    expect(source).not.toHaveTextContent(topic);
    await i18n.changeLanguage("en-US");
  });

  it("renders honest not-found on 404 for unknown meeting id and explicit unavailable when owner fails", async () => {
    on("GET", "/bff/management/meetings/mtg-unknown-999", () => ({
      kind: "error",
      error: makeBffError({
        code: "RESOURCE_NOT_FOUND",
        message: "Meeting not found",
        cause: "meeting_not_found",
      }),
    }));
    on("GET", "/bff/management/meetings/mtg-offline", {
      status: "unavailable",
      owner: "consultation",
      reason: "consultation_owner_unavailable",
      data: { status: "unavailable", reason: "consultation_owner_unavailable", meeting: null },
    });

    const { unmount } = renderDetail("/management/meetings/mtg-unknown-999");
    const notFound = await screen.findByTestId("meeting-detail-not-found");
    expect(notFound.textContent).toMatch(/not found|找不到/i);
    expect(notFound.textContent).toContain("mtg-unknown-999");
    unmount();

    renderDetail("/management/meetings/mtg-offline");
    const unavailable = await screen.findByTestId("meeting-detail-unavailable");
    expect(unavailable.textContent).toContain("consultation_owner_unavailable");
    expect(unavailable.textContent).toMatch(/Consultation owner service is unavailable|會診主控服務暫時無法使用/);
  });

  it("renders localized labels and plain-language reasons with secondary code for refused / insufficient_participants meetings", async () => {
    on("GET", "/bff/management/meetings/mtg-492d824b116f9ace", {
      status: 200,
      data: {
        meeting_id: "mtg-492d824b116f9ace",
        meeting_type: "MT-3",
        topic: "Strategy ideation",
        status: "refused",
        outcome: "insufficient_participants",
        participants: [],
        rounds: [],
        proposals: [],
        writebacks: [],
      },
    });

    renderDetail("/management/meetings/mtg-492d824b116f9ace");
    const header = await screen.findByTestId("meeting-detail-header");
    expect(header.textContent).toMatch(/Refused|已拒絕召開/);
    expect(header.textContent).toMatch(/Insufficient eligible participants to convene meeting|合格參與人數不足，無法召開會議/);
    expect(header).not.toHaveTextContent("insufficient_participants");
  });

  it("renders BFF persona and strategy display names, secondary raw IDs, and name_missing flags on MeetingsCenterPage and MeetingDetailPage without resolving names client-side (AC1/AC4)", async () => {
    await i18n.changeLanguage("en-US");
    routes = [];
    on("GET", "/bff/management/meetings", {
      status: "ok",
      owner: "consultation",
      data: {
        items: [
          {
            meeting_id: "mtg-display-01",
            meeting_type: "MT-1",
            topic: "Weekly review with display names",
            status: "open",
            outcome: "IN_PROGRESS",
            chair_persona_id: "persona-alpha",
            chair_persona_display_name: "Alpha Macro Strategist",
            chair_persona_name_missing: false,
            strategy_id: "strategy-alpha-2330",
            strategy_display_name: "Alpha 2330 Core",
            strategy_name_missing: false,
            participants: [
              {
                persona_id: "persona-alpha",
                persona_display_name: "Alpha Macro Strategist",
                persona_name_missing: false,
                role: "chair",
              },
              {
                persona_id: "persona-orphan-01",
                persona_display_name: null,
                persona_name_missing: true,
                role: "risk",
              },
            ],
            participant_count: 2,
          },
        ],
        summary: { total_items: 1, open_count: 1, closed_count: 0, review_count: 0 },
      },
    });
    on("GET", "/bff/management/meetings/proposals", {
      status: "ok",
      owner: "consultation",
      data: {
        items: [
          {
            proposal_id: "prop-display-01",
            meeting_id: "mtg-display-01",
            kind: "research_demand",
            sponsor_persona_id: "persona-alpha",
            sponsor_persona_display_name: "Alpha Macro Strategist",
            sponsor_persona_name_missing: false,
            strategy_id: "strategy-orphan-prop",
            strategy_display_name: null,
            strategy_name_missing: true,
            downstream: { target: "research_demand", id: "rd-101", status: "pending" },
          },
        ],
      },
    });
    on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);
    on("GET", "/bff/management/meetings/mtg-display-01", {
      status: "ok",
      owner: "consultation",
      data: {
        meeting_id: "mtg-display-01",
        meeting_type: "MT-1",
        topic: "Weekly review with display names",
        status: "open",
        chair_persona_id: "persona-alpha",
        chair_persona_display_name: "Alpha Macro Strategist",
        chair_persona_name_missing: false,
        strategy_id: "strategy-alpha-2330",
        strategy_display_name: "Alpha 2330 Core",
        strategy_name_missing: false,
        participants: [
          {
            persona_id: "persona-alpha",
            persona_display_name: "Alpha Macro Strategist",
            persona_name_missing: false,
            role: "chair",
          },
          {
            persona_id: "persona-orphan-01",
            persona_display_name: null,
            persona_name_missing: true,
            role: "risk",
          },
        ],
        pre_read: {
          interpretations: [
            {
              persona_id: "persona-alpha",
              persona_display_name: "Alpha Macro Strategist",
              persona_name_missing: false,
              relevance_scope: "committee",
              text: "Shared committee interpretation",
            },
          ],
        },
        rounds: [],
        proposals: [
          {
            proposal_id: "prop-display-01",
            meeting_id: "mtg-display-01",
            kind: "research_demand",
            sponsor_persona_id: "persona-orphan-01",
            sponsor_persona_display_name: null,
            sponsor_persona_name_missing: true,
            downstream: { target: "research_demand", id: "rd-101", status: "pending" },
          },
        ],
        writebacks: [
          {
            persona_id: "persona-alpha",
            persona_display_name: "Alpha Macro Strategist",
            persona_name_missing: false,
            entry_id: "wb-display-01",
          },
        ],
      },
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/management/meetings"]}>
        <Routes>
          <Route path="/management/meetings" element={<MeetingsCenterPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByTestId("meeting-chair-mtg-display-01-primary"),
    ).toHaveTextContent("Alpha Macro Strategist");
    // Operator decision 2026-12-02 (FE-MEETINGS-CARD-NO-RAW-CODE-OR-ID-20261202):
    // Named personas on Meeting Center cards omit the parenthesized raw persona id,
    // while strategy subjects and the detail page keep their secondary ids unchanged.
    expect(screen.queryByTestId("meeting-chair-mtg-display-01-id")).not.toBeInTheDocument();
    expect(screen.getByTestId("meeting-row-mtg-display-01")).not.toHaveTextContent("persona-alpha");
    expect(
      screen.getByTestId("meeting-strategy-mtg-display-01-primary"),
    ).toHaveTextContent("Alpha 2330 Core");
    expect(screen.getByTestId("meeting-strategy-mtg-display-01-id")).toHaveTextContent(
      "(strategy-alpha-2330)",
    );
    expect(
      screen.getByTestId("meeting-row-mtg-display-01-participant-persona-orphan-01-primary"),
    ).toHaveTextContent("persona-orphan-01");
    expect(
      screen.getByTestId(
        "meeting-row-mtg-display-01-participant-persona-orphan-01-name-missing",
      ),
    ).toHaveTextContent("Name missing");
    unmount();

    renderDetail("/management/meetings/mtg-display-01");
    expect(
      await screen.findByTestId("meeting-detail-chair-primary"),
    ).toHaveTextContent("Alpha Macro Strategist");
    // Operator decision 2026-12-02 08:3xZ (FE-MEETING-DETAIL-NO-PERSONA-ID-20261202):
    // Named personas on MeetingDetailPage also omit parenthesized raw persona IDs,
    // while strategy IDs and missing-name persona fallbacks remain unchanged.
    expect(screen.queryByTestId("meeting-detail-chair-id")).not.toBeInTheDocument();
    expect(screen.getByTestId("meeting-detail-strategy-id")).toHaveTextContent(
      "(strategy-alpha-2330)",
    );
    expect(
      screen.getByTestId("participant-persona-orphan-01-name-missing"),
    ).toHaveTextContent("Name missing");
    expect(
      screen.getByTestId("detail-proposal-sponsor-prop-display-01-name-missing"),
    ).toHaveTextContent("Name missing");
    expect(
      screen.getByTestId("writeback-persona-persona-alpha-wb-display-01-primary"),
    ).toHaveTextContent("Alpha Macro Strategist");
    expect(
      screen.queryByTestId("writeback-persona-persona-alpha-wb-display-01-id"),
    ).not.toBeInTheDocument();
  });
});

describe("ConsultRulesPage (AC3 & AC7)", () => {
  it("separates gate panels from deliberative meetings and links to the meetings rules tab", async () => {
    vi.spyOn(managementConsoleReads, "consultRules").mockResolvedValue({
      items: [
        {
          id: "rule-1",
          name: "Risk gate before paper trial",
          fromPersonaId: "persona-alpha",
          toPersonaId: "persona-risk-officer",
          mode: "blocking",
          envScope: ["paper"],
          trigger: "decision.type == trial_admission",
          enabled: true,
          owner: "risk-team",
          updatedAt: "2026-11-15T00:00:00Z",
        },
      ],
      degradation: { kind: "complete" },
    } as unknown as Awaited<ReturnType<typeof managementConsoleReads.consultRules>>);
    vi.spyOn(bffV1.personas, "list").mockResolvedValue([]);
    on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);

    render(
      <MemoryRouter initialEntries={["/management/governance/consult"]}>
        <Routes>
          <Route path="/management/governance/consult" element={<ConsultRulesPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId("consult-gate-panels-section")).toBeInTheDocument();
    expect(screen.getByTestId("consult-deliberative-meetings-section")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("consult-deliberative-type-MT-1")).toBeInTheDocument();
      expect(screen.getByTestId("consult-deliberative-type-MT-4")).toBeInTheDocument();
    });
    expect(screen.getByTestId("consult-deliberative-type-MT-1")).toHaveTextContent(
      "owner + 1 peer trading persona of a different style (rotating) + risk persona",
    );
    expect(screen.getByTestId("consult-deliberative-type-MT-4")).toHaveTextContent(
      "subject (persona or trader's own servant) + party that decided the other way + peers of same strategy family + risk persona + red-team persona",
    );
    expect(screen.getByTestId("consult-link-meetings-rules")).toHaveAttribute(
      "href",
      "/management/meetings?tab=rules",
    );
    expect(screen.getByTestId("consult-section-link-meetings-rules")).toHaveAttribute(
      "href",
      "/management/meetings?tab=rules",
    );
  });

  it("renders governed participant and requirement fields honestly when structured roster_rule omits description and preserves navigation and unavailable states on both catalogue pages (FE-MEETING-ROSTER-CATALOGUE-20261121)", async () => {
    vi.spyOn(managementConsoleReads, "consultRules").mockResolvedValue({
      items: [],
      degradation: { kind: "complete" },
    } as unknown as Awaited<ReturnType<typeof managementConsoleReads.consultRules>>);
    vi.spyOn(bffV1.personas, "list").mockResolvedValue([]);
    on("GET", "/bff/management/meetings", recordedListResponse);
    on("GET", "/bff/management/meetings/proposals", recordedProposalsResponse);
    on("GET", "/bff/management/meetings/catalogue", {
      status: "ok",
      owner: "consultation",
      data: {
        types: [
          {
            meeting_type: "MT-1",
            enabled: true,
            cadence: "weekly",
            roster_rule: {
              chair: "owning_persona",
              participants: ["owning_persona", "peer_different_style", "persona-risk-officer"],
              min_trading_personas: 1,
              requires_risk: true,
              requires_red_team: false,
            },
            budget: { max_participants: 5, max_rounds: 2, weekly_limit: 3 },
          },
          {
            meeting_type: "MT-4",
            enabled: false,
            cadence: "weekly_and_event",
            roster_rule: {},
            budget: { max_participants: 5, max_rounds: 2, weekly_limit: 3 },
          },
        ],
        schedule: recordedCatalogueResponse.data.schedule,
        refusals: recordedCatalogueResponse.data.refusals,
      },
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/management/governance/consult"]}>
        <Routes>
          <Route path="/management/governance/consult" element={<ConsultRulesPage />} />
          <Route path="/management/meetings" element={<MeetingsCenterPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const consultMt1 = await screen.findByTestId("consult-deliberative-type-MT-1");
    expect(consultMt1).toHaveTextContent(
      "Roster Rule: chair: owning_persona · participants: owning_persona + peer_different_style + persona-risk-officer · min_trading_personas=1 · requires_risk",
    );
    expect(screen.getByTestId("consult-deliberative-type-MT-4")).toHaveTextContent("Roster Rule: —");

    // Navigate from ConsultRulesPage to MeetingsCenterPage Rules & Budget tab
    fireEvent.click(screen.getByTestId("consult-link-meetings-rules"));
    expect(await screen.findByTestId("meetings-catalogue-view")).toBeInTheDocument();
    expect(screen.getByTestId("catalogue-type-MT-1")).toHaveTextContent(
      "Roster: chair: owning_persona · participants: owning_persona + peer_different_style + persona-risk-officer · min_trading_personas=1 · requires_risk",
    );
    expect(screen.getByTestId("catalogue-type-MT-4")).toHaveTextContent("Roster: —");
    unmount();

    // Unavailable catalogue state on both routes
    routes = [];
    on("GET", "/bff/management/meetings", recordedListResponse);
    on("GET", "/bff/management/meetings/proposals", recordedProposalsResponse);
    on("GET", "/bff/management/meetings/catalogue", {
      status: "unavailable",
      owner: "consultation",
      reason: "consultation_owner_unavailable",
      data: { status: "unavailable", reason: "consultation_owner_unavailable", types: [], schedule: [], refusals: [] },
    });

    const { unmount: unmountUnavailConsult } = render(
      <MemoryRouter initialEntries={["/management/governance/consult"]}>
        <Routes>
          <Route path="/management/governance/consult" element={<ConsultRulesPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId("consult-deliberative-unavailable")).toHaveTextContent(
      "consultation_owner_unavailable",
    );
    unmountUnavailConsult();

    renderCenter("/management/meetings?tab=rules");
    expect(await screen.findByTestId("meetings-catalogue-unavailable")).toHaveTextContent(
      "consultation_owner_unavailable",
    );
  });
});

// FE-RISK-STRATEGY-RESEARCH-UI-20261120 WP6.3 — dead_letter Round 0 meeting (BFF contract shape).
describe("MeetingsCenterPage failed meetings (FE-RISK-STRATEGY-RESEARCH-UI-20261120)", () => {
  const deadLetterList = (includeFailed: boolean) => ({
    status: "ok",
    owner: "consultation",
    reason: null,
    empty: false,
    fallback_used: false,
    data: {
      id: "management-meetings",
      status: "ok",
      source: "consultation",
      empty: false,
      items: [
        {
          id: "mtg-real-1",
          meeting_id: "mtg-real-1",
          meeting_type: "MT-1",
          topic: "池子演進檢討",
          topic_summary: {
            kind: "pool_evolution_review",
            subject_persona_id: "persona-alpha",
            period: "2026-Q3",
            lesson_count: 4,
          },
          status: "open",
          execution_state: { status: "convened", attempt_count: 1, max_attempts: 3, last_error: null, updated_at: "2026-11-20T10:00:00Z" },
          chair_persona_id: "persona-alpha",
          chair_persona_display_name: "青禾",
          persona_display_name: "青禾",
          participants: [],
          round: 2,
          created_at: "2026-11-20T10:00:00Z",
          href: "/management/meetings/mtg-real-1",
        },
        ...(includeFailed
          ? [
              {
                id: "mtg-dead-1",
                meeting_id: "mtg-dead-1",
                meeting_type: "MT-2",
                topic: "優化會議",
                topic_summary: {
                  kind: "optimisation_review",
                  subject_persona_id: "persona-beta",
                  period: "2026-Q3",
                  lesson_count: 2,
                },
                status: "convened",
                effective_status: "execution_failed",
                execution_state: {
                  status: "dead_letter",
                  attempt_count: 3,
                  max_attempts: 3,
                  last_error: "provider_unavailable",
                  updated_at: "2026-11-20T09:05:00Z",
                },
                chair_persona_id: "persona-beta",
                chair_persona_display_name: "墨竹",
                participants: [],
                round: 0,
                created_at: "2026-11-20T09:00:00Z",
                href: "/management/meetings/mtg-dead-1",
              },
            ]
          : []),
      ],
      summary: { dead_letter_count: 3 },
    },
  });

  function mountRoutes() {
    on("GET", "/bff/management/meetings", (req: { query?: Record<string, string> }) =>
      json(deadLetterList(req.query?.include_failed === "true")),
    );
    on("GET", "/bff/management/meetings/proposals", { status: "ok", owner: "consultation", data: { items: [] } });
    on("GET", "/bff/management/meetings/catalogue", { status: "ok", owner: "consultation", data: {} });
  }

  it("titles cards by type + chair + topic, localizes the authority badge and hides failed meetings by default", async () => {
    await i18n.changeLanguage("zh-TW");
    mountRoutes();
    renderCenter("/management/meetings?tab=upcoming");
    expect(await screen.findByTestId("meeting-row-mtg-real-1")).toBeInTheDocument();
    expect(screen.getByTestId("meeting-title-mtg-real-1")).toHaveTextContent("池子演進會議 · 青禾");
    expect(screen.getByTestId("meeting-topic-mtg-real-1")).toHaveTextContent("策略池演進檢討（青禾 · 2026-Q3 · 4 則教訓）");
    expect(screen.getByTestId("meetings-authority-badge")).not.toHaveTextContent("execution_authority");
    expect(screen.queryByTestId("meeting-row-mtg-dead-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("meetings-failed-text")).toHaveTextContent("3");
    await i18n.changeLanguage("en-US");
  });

  it("include_failed toggle shows 執行失敗 with the localized last_error instead of Round 0", async () => {
    await i18n.changeLanguage("zh-TW");
    mountRoutes();
    renderCenter("/management/meetings?tab=upcoming&include_failed=true");
    const row = await screen.findByTestId("meeting-row-mtg-dead-1");
    expect(screen.getByTestId("meeting-execution-failed-mtg-dead-1")).toHaveTextContent("執行失敗");
    expect(screen.getByTestId("meeting-last-error-mtg-dead-1")).toBeInTheDocument();
    expect(row.textContent ?? "").not.toMatch(/Round:\s*0/);
    expect(calls.some((c) => c.path === "/bff/management/meetings" && c.query?.include_failed === "true")).toBe(true);
    await i18n.changeLanguage("en-US");
  });
});

describe("MeetingDetailPage review disposition (FE-MEETING-REVIEW-DISPOSITION-20261121)", () => {
  const makeLegacyMt1ReviewMeeting = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    status: "ok",
    owner: "consultation",
    data: {
      id: "mtg-2c016da5651a0dc4",
      meeting_id: "mtg-2c016da5651a0dc4",
      meeting_type: "MT-1",
      topic: "Weekly pool evolution review for 澄川",
      status: "closed",
      outcome: "REVIEW",
      chair_persona_id: "persona-2448c7053e33ea48da47",
      chair_persona_display_name: "澄川",
      chair_persona_name_missing: false,
      participants: [
        {
          persona_id: "persona-2448c7053e33ea48da47",
          persona_display_name: "澄川",
          role: "chair",
          origin: "institutional",
        },
        {
          persona_id: "persona-risk-officer",
          persona_display_name: "風控官",
          role: "risk",
          origin: "institutional",
        },
      ],
      case_file_items: [
        {
          item_id: "facts:pool:persona-2448c7053e33ea48da47:v1",
          kind: "pool_health",
          relevance_scope: "committee",
          source_owner: "evaluation",
          excerpt: "Shared pool momentum member 2317 allocation & turnover summary",
        },
      ],
      rounds: [
        {
          round: 1,
          positions: [
            {
              label: "participant:chair:momentum",
              stance: "request_more_research",
              rationale: "Need more chip-flow evidence before changing pool weights.",
              citations: ["facts:pool:persona-2448c7053e33ea48da47:v1"],
            },
            {
              label: "participant:risk:guardian",
              stance: "request_more_research",
              rationale: "Hold pool composition until next week's regime evidence is complete.",
              citations: ["facts:pool:persona-2448c7053e33ea48da47:v1"],
            },
          ],
        },
        {
          round: 2,
          positions: [
            {
              label: "participant:chair:momentum",
              stance: "request_more_research",
              rationale: "Second round confirms no reweight proposal is warranted today.",
              citations: ["facts:pool:persona-2448c7053e33ea48da47:v1"],
            },
            {
              label: "participant:risk:guardian",
              stance: "request_more_research",
              rationale: "Agree to close without proposal and revisit after fresh research.",
              citations: ["facts:pool:persona-2448c7053e33ea48da47:v1"],
            },
          ],
        },
      ],
      anonymised_labels_revealed: true,
      synthesis: {
        proposals: [],
        outcome: "REVIEW",
        unreadable_reason: null,
        summary: "Synthesis empty or unreadable; recorded as REVIEW with no proposal.",
      },
      proposals: [],
      writebacks: [],
      operator_review: null,
      created_at: "2026-11-20T17:38:10Z",
      closed_at: "2026-11-20T17:40:52Z",
      ...overrides,
    },
  });

  it("navigates from MeetingsCenterPage history to the legacy MT-1 REVIEW meeting, explains the missing legacy reason alongside the 2-round transcript and case-file citations in zh-TW and en-US, and makes no automatic writes on load", async () => {
    on("GET", "/bff/management/meetings", {
      status: "ok",
      owner: "consultation",
      data: {
        items: [
          {
            id: "mtg-2c016da5651a0dc4",
            meeting_id: "mtg-2c016da5651a0dc4",
            meeting_type: "MT-1",
            topic: "Weekly pool evolution review for 澄川",
            status: "closed",
            outcome: "REVIEW",
            chair_persona_id: "persona-2448c7053e33ea48da47",
            chair_persona_display_name: "澄川",
            participants: [
              {
                persona_id: "persona-2448c7053e33ea48da47",
                persona_display_name: "澄川",
                role: "chair",
              },
            ],
            round: 2,
            closed_at: "2026-11-20T17:40:52Z",
            href: "/management/meetings/mtg-2c016da5651a0dc4",
          },
        ],
      },
    });
    on("GET", "/bff/management/meetings/proposals", { status: "ok", owner: "consultation", data: { items: [] } });
    on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);
    on("GET", "/bff/management/meetings/mtg-2c016da5651a0dc4", makeLegacyMt1ReviewMeeting());

    await i18n.changeLanguage("zh-TW");
    const { unmount } = render(
      <MemoryRouter initialEntries={["/management/meetings?tab=history"]}>
        <Routes>
          <Route path="/management/meetings" element={<MeetingsCenterPage />} />
          <Route path="/management/meetings/:id" element={<MeetingDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const historyLink = await screen.findByTestId("meeting-link-mtg-2c016da5651a0dc4");
    fireEvent.click(historyLink);

    const reviewCard = await screen.findByTestId("meeting-detail-review-disposition");
    expect(reviewCard).toHaveTextContent("會議綜合結論人工審核與處置");
    expect(screen.getByTestId("meeting-review-blocking-reason")).toHaveTextContent(
      "會議綜合結論為待人工審查（REVIEW，零提案），需操作員審核處置",
    );
    expect(screen.getByTestId("meeting-review-cause")).toHaveTextContent(
      "未記錄詳細舊版原因（舊紀錄未保存具體原因代碼）",
    );
    expect(screen.getByTestId("meeting-review-cause-explanation")).toHaveTextContent(
      "此筆舊版會議紀錄未保存細部機器原因代碼（cause: unknown）",
    );
    expect(screen.getByTestId("meeting-detail-header")).toHaveTextContent("已記錄 2 輪");
    expect(within(reviewCard).getByRole("link", { name: "討論過程" })).toHaveAttribute("href", "#meeting-discussion");
    expect(screen.getByTestId("meeting-detail-rounds")).toHaveTextContent(
      "Need more chip-flow evidence before changing pool weights.",
    );
    expect(reviewCard).not.toHaveTextContent("Need more chip-flow evidence before changing pool weights.");
    expect(screen.getByTestId("meeting-detail-case-file")).toHaveTextContent(
      "facts:pool:persona-2448c7053e33ea48da47:v1",
    );
    expect(screen.getByTestId("meeting-review-consequence")).toHaveTextContent(
      "closed_no_proposal",
    );
    expect(screen.getByTestId("meeting-review-convene-followup-link")).toHaveAttribute(
      "href",
      "/management/meetings?tab=upcoming&type=MT-1&persona_id=persona-2448c7053e33ea48da47&source_meeting_id=mtg-2c016da5651a0dc4",
    );
    // Zero automatic writes on load
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
    unmount();

    await i18n.changeLanguage("en-US");
    renderDetail("/management/meetings/mtg-2c016da5651a0dc4");
    expect(await screen.findByTestId("meeting-review-blocking-reason")).toHaveTextContent(
      "Meeting synthesis ended in REVIEW with no proposal and requires operator review disposition",
    );
    expect(screen.getByTestId("meeting-review-cause")).toHaveTextContent(
      "No detailed legacy reason recorded (specific cause was not stored on this legacy record)",
    );
    expect(screen.getByTestId("meeting-review-consequence")).toHaveTextContent(
      "Submitting records an operator review with disposition closed_no_proposal via the meeting review API",
    );
  });

  it("renders fresh specific cause, handles write failure truthfully, saves review with no proposal, prevents accidental resubmits, persists across refresh, and keeps follow-up convene separate", async () => {
    await i18n.changeLanguage("en-US");
    let currentMeeting = makeLegacyMt1ReviewMeeting({
      unreadable_reason: "model_output_missing",
      synthesis_unreadable_reason: "model_output_missing",
      synthesis: {
        proposals: [],
        outcome: "REVIEW",
        unreadable_reason: "model_output_missing",
        summary: "Synthesis empty or unreadable; recorded as REVIEW with no proposal.",
      },
    });
    let shouldFailReview = true;

    on("GET", "/bff/management/meetings/mtg-2c016da5651a0dc4", () => json(currentMeeting));
    on("POST", "/bff/management/meetings/mtg-2c016da5651a0dc4/review", (req) => {
      if (shouldFailReview) {
        return {
          kind: "error" as const,
          error: makeBffError({
            code: "BACKEND_UNAVAILABLE",
            message: "Consultation owner rejected review request: consultation_owner_unavailable",
            cause: "consultation_owner_unavailable",
          }),
        };
      }
      const body = req.body as { note: string };
      const reviewedData = {
        ...(currentMeeting.data as Record<string, unknown>),
        operator_review: {
          status: "reviewed",
          disposition: "closed_no_proposal",
          note: body.note,
          reviewed_by: "op-reviewer-1",
          reviewed_at: "2026-11-21T14:40:00Z",
          cause: "model_output_missing",
        },
      };
      currentMeeting = {
        ...currentMeeting,
        data: reviewedData,
      };
      return json(currentMeeting);
    });
    on("POST", "/bff/management/meetings", {
      status: "ok",
      meeting_id: "mtg-followup-777",
      data: {
        meeting_id: "mtg-followup-777",
        status: "convened",
        meeting_type: "MT-1",
      },
    });

    const { unmount } = renderDetail("/management/meetings/mtg-2c016da5651a0dc4");

    // 1. Fresh specific cause rendered
    expect(await screen.findByTestId("meeting-review-cause")).toHaveTextContent(
      "Model did not return a parseable synthesis output",
    );
    expect(screen.getByTestId("meeting-review-explanation")).toHaveTextContent(
      "model_output_missing",
    );

    // 2. Separate follow-up convene button works only when explicitly clicked and does not close review
    fireEvent.click(screen.getByTestId("meeting-review-convene-followup-button"));
    expect(await screen.findByTestId("meeting-review-followup-receipt")).toHaveTextContent(
      "mtg-followup-777",
    );
    const convenePost = calls.find(
      (c) => c.method === "POST" && c.path === "/bff/management/meetings",
    );
    expect(convenePost).toBeDefined();
    expect(convenePost!.body).toMatchObject({
      meeting_type: "MT-1",
      participants: ["persona-2448c7053e33ea48da47", "persona-risk-officer"],
      evidence_refs: ["facts:pool:persona-2448c7053e33ea48da47:v1"],
    });
    expect(screen.getByTestId("meeting-review-form")).toBeInTheDocument();

    // 2b. Supplementary-plane CJK/emoji Unicode code-point boundary: 2001 rejected before network, 2000 accepted
    const supplementary2001 = "𠮷".repeat(1001) + "🧪".repeat(1000);
    fireEvent.change(screen.getByTestId("meeting-review-note-input"), {
      target: { value: supplementary2001 },
    });
    expect(screen.getByTestId("meeting-review-submit")).toBeDisabled();
    fireEvent.submit(screen.getByTestId("meeting-review-form"));
    expect(await screen.findByTestId("meeting-review-error")).toHaveTextContent(
      "review_note_too_long",
    );
    expect(
      calls.filter(
        (c) => c.method === "POST" && c.path === "/bff/management/meetings/mtg-2c016da5651a0dc4/review",
      ),
    ).toHaveLength(0);

    // 3. First review submission with 2000 supplementary-plane CJK/emoji characters (4000 UTF-16 units) reaches network and reports failure truthfully
    const noteText = "𠮷".repeat(1000) + "🧪".repeat(1000);
    fireEvent.change(screen.getByTestId("meeting-review-note-input"), {
      target: { value: noteText },
    });
    expect(screen.getByTestId("meeting-review-submit")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("meeting-review-submit"));

    const errBanner = await screen.findByTestId("meeting-review-error");
    expect(errBanner).toHaveTextContent("Consultation owner service is unavailable");
    expect(errBanner).toHaveTextContent("consultation_owner_unavailable");
    expect(screen.getByTestId("meeting-review-note-input")).toHaveValue(noteText);

    // 4. Retry succeeds; form disappears (preventing accidental resubmits), recorded disposition shown, REVIEW outcome & 0 proposals intact
    shouldFailReview = false;
    fireEvent.click(screen.getByTestId("meeting-review-submit"));

    const recorded = await screen.findByTestId("meeting-review-recorded");
    expect(screen.getByTestId("meeting-review-status-badge")).toHaveTextContent(
      "Reviewed · Closed with No Proposal",
    );
    expect(recorded).toHaveTextContent("Reviewed and closed with no proposal");
    expect(recorded).toHaveTextContent("closed_no_proposal");
    expect(screen.getByTestId("meeting-review-recorded-by")).toHaveTextContent("op-reviewer-1");
    expect(screen.getByTestId("meeting-review-recorded-at")).toHaveTextContent(
      "2026-11-21T14:40:00Z",
    );
    expect(screen.getByTestId("meeting-review-recorded-note")).toHaveTextContent(noteText);
    expect(screen.queryByTestId("meeting-review-submit")).not.toBeInTheDocument();
    // FE-MEETING-REVIEW-OUTCOME-LABEL-20261201: the synthesis heading now shows the recorded
    // disposition with its time (and the REVIEW code) instead of the generic reviewed badge text.
    expect(screen.getByTestId("meeting-detail-synthesis")).toHaveTextContent(
      "Reviewed and closed with no proposal (2026-11-21T14:40:00Z)",
    );
    expect(screen.getByTestId("meeting-detail-outcome-code")).toHaveTextContent("REVIEW");
    expect(screen.getByTestId("meeting-detail-proposals")).toHaveTextContent(
      "No proposals issued in this meeting.",
    );

    const reviewPosts = calls.filter(
      (c) => c.method === "POST" && c.path === "/bff/management/meetings/mtg-2c016da5651a0dc4/review",
    );
    expect(reviewPosts).toHaveLength(2);
    expect(reviewPosts[0].headers["Idempotency-Key"]).toBeTruthy();
    // Retry with identical note reuses the same Idempotency-Key
    expect(reviewPosts[1].headers["Idempotency-Key"]).toBe(
      reviewPosts[0].headers["Idempotency-Key"],
    );

    // 5. Re-entry / refetch across unmount & remount shows persisted note, reviewer, and time
    unmount();
    renderDetail("/management/meetings/mtg-2c016da5651a0dc4");
    expect(await screen.findByTestId("meeting-review-recorded-note")).toHaveTextContent(noteText);
    expect(screen.getByTestId("meeting-review-recorded-by")).toHaveTextContent("op-reviewer-1");
    expect(screen.getByTestId("meeting-review-recorded-at")).toHaveTextContent(
      "2026-11-21T14:40:00Z",
    );
    expect(screen.queryByTestId("meeting-review-form")).not.toBeInTheDocument();
  });

  it("allows a read-only user to inspect the meeting review explanation, transcript, case-file facts, and evidence without write controls", async () => {
    access.value = {
      loading: false,
      interactionAllowed: false,
      interactionDisabledReason: "Read-only viewer role",
      writeAllowed: false,
      writeDisabledReason: "Read-only viewer role",
    };
    on(
      "GET",
      "/bff/management/meetings/mtg-2c016da5651a0dc4",
      makeLegacyMt1ReviewMeeting({
        anonymised_labels_revealed: false,
        case_file_items: [],
        rounds: [],
      }),
    );

    renderDetail("/management/meetings/mtg-2c016da5651a0dc4");

    expect(await screen.findByTestId("meeting-detail-review-disposition")).toBeInTheDocument();
    expect(screen.getByTestId("meeting-review-read-only")).toHaveTextContent(/Read-only view|唯讀檢視模式/);
    expect(screen.getByTestId("meeting-detail-case-file")).toHaveTextContent("No shared case-file items are recorded.");
    expect(screen.getByTestId("meeting-detail-rounds")).toHaveTextContent("No discussion rounds are recorded");
    expect(screen.queryByTestId("meeting-label-reveal-toggle")).not.toBeInTheDocument();
    expect(screen.queryByTestId("meeting-review-form")).not.toBeInTheDocument();
    expect(screen.queryByTestId("meeting-review-submit")).not.toBeInTheDocument();
    expect(screen.queryByTestId("meeting-review-convene-followup-button")).not.toBeInTheDocument();
  });

  it("refreshes the provider-owned HumanInboxPage pending queue across inbox -> meeting review -> back to inbox navigation lifecycle", async () => {
    await i18n.changeLanguage("en-US");
    const appQueryClient = new QueryClient();
    let meetingReviewed = false;
    let inboxListFetches = 0;
    let currentMeeting = makeLegacyMt1ReviewMeeting();

    vi.spyOn(bffV1.mgmt.humanInbox, "list").mockImplementation(async () => {
      inboxListFetches += 1;
      return adaptHumanInboxList({
        data: {
          items: meetingReviewed
            ? []
            : [
                {
                  id: "meeting_review:mtg-2c016da5651a0dc4",
                  item_id: "mtg-2c016da5651a0dc4",
                  inbox_id: "meeting_review:mtg-2c016da5651a0dc4",
                  kind: "meeting_review",
                  inbox_type: "meeting",
                  source_type: "meeting",
                  source_id: "mtg-2c016da5651a0dc4",
                  meeting_id: "mtg-2c016da5651a0dc4",
                  meeting_type: "MT-1",
                  persona_id: "persona-2448c7053e33ea48da47",
                  persona_display_name: "澄川",
                  title: "Meeting synthesis requires operator review (MT-1)",
                  summary:
                    "Meeting mtg-2c016da5651a0dc4 (MT-1) ended with REVIEW synthesis and requires operator attention.",
                  status: "pending",
                  action_state: "pending",
                  outcome: "REVIEW",
                  reason: "synthesis_review_required",
                  blocking_reasons: ["synthesis_review_required"],
                  evidence_refs: ["facts:pool:persona-2448c7053e33ea48da47:v1"],
                  required_role: "operator",
                  can_decide: true,
                  can_proceed: false,
                  href: "/management/meetings/mtg-2c016da5651a0dc4",
                  links: {
                    manageHref: "/management/meetings/mtg-2c016da5651a0dc4",
                  },
                },
              ],
          summary: { total: meetingReviewed ? 0 : 1 },
        },
      })!;
    });

    on("GET", "/bff/management/meetings/mtg-2c016da5651a0dc4", () => json(currentMeeting));
    on("POST", "/bff/management/meetings/mtg-2c016da5651a0dc4/review", (req) => {
      const body = req.body as { note: string };
      meetingReviewed = true;
      currentMeeting = {
        ...currentMeeting,
        data: {
          ...(currentMeeting.data as Record<string, unknown>),
          operator_review: {
            status: "reviewed",
            disposition: "closed_no_proposal",
            note: body.note,
            reviewed_by: "op-reviewer-1",
            reviewed_at: "2026-11-21T15:15:00Z",
            cause: "unknown",
          },
        },
      };
      return json(currentMeeting);
    });

    render(
      <QueryClientProvider client={appQueryClient}>
        <MemoryRouter initialEntries={["/management/human-inbox"]}>
          <Routes>
            <Route path="/management/human-inbox" element={<HumanInboxPage />} />
            <Route path="/management/meetings/:id" element={<MeetingDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // 1. Pending item loads into provider-owned QueryClient cache on HumanInboxPage
    const inboxCard = await screen.findByTestId("inbox-card-meeting_review:mtg-2c016da5651a0dc4");
    expect(inboxCard).toBeInTheDocument();
    expect(inboxListFetches).toBe(1);

    // 2. Navigate from inbox card to MeetingDetailPage (unmounting HumanInboxPage & its V5 event listener)
    const openMeetingLink = inboxCard.querySelector(
      'a[href="/management/meetings/mtg-2c016da5651a0dc4"]',
    );
    expect(openMeetingLink).not.toBeNull();
    fireEvent.click(openMeetingLink!);

    expect(await screen.findByTestId("meeting-detail-review-disposition")).toBeInTheDocument();

    // 3. Submit review on MeetingDetailPage
    fireEvent.change(screen.getByTestId("meeting-review-note-input"), {
      target: { value: "Reviewed transcript; closing with no proposal." },
    });
    fireEvent.click(screen.getByTestId("meeting-review-submit"));
    expect(await screen.findByTestId("meeting-review-recorded")).toBeInTheDocument();

    // 4. Navigate back to HumanInboxPage under the same QueryClientProvider within the 60s staleTime window
    fireEvent.click(screen.getByTestId("meeting-detail-back-to-inbox"));

    await waitFor(() => expect(inboxListFetches).toBe(2));
    await waitFor(() =>
      expect(
        screen.queryByTestId("inbox-card-meeting_review:mtg-2c016da5651a0dc4"),
      ).not.toBeInTheDocument(),
    );
  });

  it("refreshes the standalone fallback HumanInboxPage pending queue across inbox -> meeting review -> back to inbox navigation lifecycle when QueryClientProvider is absent (FE-MEETING-REVIEW-HOOK-ORDER-20261121)", async () => {
    await i18n.changeLanguage("en-US");
    resetSharedQueryClientForTests();
    let meetingReviewed = false;
    let inboxListFetches = 0;
    let currentMeeting = makeLegacyMt1ReviewMeeting();

    vi.spyOn(bffV1.mgmt.humanInbox, "list").mockImplementation(async () => {
      inboxListFetches += 1;
      return adaptHumanInboxList({
        data: {
          items: meetingReviewed
            ? []
            : [
                {
                  id: "meeting_review:mtg-2c016da5651a0dc4",
                  item_id: "mtg-2c016da5651a0dc4",
                  inbox_id: "meeting_review:mtg-2c016da5651a0dc4",
                  kind: "meeting_review",
                  inbox_type: "meeting",
                  source_type: "meeting",
                  source_id: "mtg-2c016da5651a0dc4",
                  meeting_id: "mtg-2c016da5651a0dc4",
                  meeting_type: "MT-1",
                  persona_id: "persona-2448c7053e33ea48da47",
                  persona_display_name: "澄川",
                  title: "Meeting synthesis requires operator review (MT-1)",
                  summary:
                    "Meeting mtg-2c016da5651a0dc4 (MT-1) ended with REVIEW synthesis and requires operator attention.",
                  status: "pending",
                  action_state: "pending",
                  outcome: "REVIEW",
                  reason: "synthesis_review_required",
                  blocking_reasons: ["synthesis_review_required"],
                  evidence_refs: ["facts:pool:persona-2448c7053e33ea48da47:v1"],
                  required_role: "operator",
                  can_decide: true,
                  can_proceed: false,
                  href: "/management/meetings/mtg-2c016da5651a0dc4",
                  links: {
                    manageHref: "/management/meetings/mtg-2c016da5651a0dc4",
                  },
                },
              ],
          summary: { total: meetingReviewed ? 0 : 1 },
        },
      })!;
    });

    on("GET", "/bff/management/meetings/mtg-2c016da5651a0dc4", () => json(currentMeeting));
    on("POST", "/bff/management/meetings/mtg-2c016da5651a0dc4/review", (req) => {
      const body = req.body as { note: string };
      meetingReviewed = true;
      currentMeeting = {
        ...currentMeeting,
        data: {
          ...(currentMeeting.data as Record<string, unknown>),
          operator_review: {
            status: "reviewed",
            disposition: "closed_no_proposal",
            note: body.note,
            reviewed_by: "op-reviewer-standalone",
            reviewed_at: "2026-11-21T16:15:00Z",
            cause: "unknown",
          },
        },
      };
      return json(currentMeeting);
    });

    render(
      <MemoryRouter initialEntries={["/management/human-inbox"]}>
        <Routes>
          <Route path="/management/human-inbox" element={<HumanInboxPage />} />
          <Route path="/management/meetings/:id" element={<MeetingDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const inboxCard = await screen.findByTestId("inbox-card-meeting_review:mtg-2c016da5651a0dc4");
    expect(inboxCard).toBeInTheDocument();
    expect(inboxListFetches).toBe(1);

    const openMeetingLink = inboxCard.querySelector(
      'a[href="/management/meetings/mtg-2c016da5651a0dc4"]',
    );
    expect(openMeetingLink).not.toBeNull();
    fireEvent.click(openMeetingLink!);

    expect(await screen.findByTestId("meeting-detail-review-disposition")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("meeting-review-note-input"), {
      target: { value: "Standalone fallback review disposition." },
    });
    fireEvent.click(screen.getByTestId("meeting-review-submit"));
    expect(await screen.findByTestId("meeting-review-recorded")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("meeting-detail-back-to-inbox"));

    await waitFor(() => expect(inboxListFetches).toBe(2));
    await waitFor(() =>
      expect(
        screen.queryByTestId("inbox-card-meeting_review:mtg-2c016da5651a0dc4"),
      ).not.toBeInTheDocument(),
    );
  });

  it("renders prior decisions first, adopted actions with live owner status separate from frozen meeting state, navigable evidence links, dispatch_pending receipts, chair retain_pool decision vs round stance unchanged, and anonymized participant capability limits in en-US and zh-TW (FE-MEETING-ACTION-FOLLOWTHROUGH-20261123)", async () => {
    const makeFollowThroughMeeting = (overrides: Record<string, unknown> = {}) => ({
      status: "ok",
      owner: "consultation",
      data: {
        id: "mtg-w48-follow",
        meeting_id: "mtg-w48-follow",
        meeting_type: "MT-1",
        topic: "Weekly pool evolution review W48",
        status: "closed",
        outcome: "ACTIONS_ADOPTED",
        decision_kind: "adopt_actions",
        chair_persona_id: "persona-alpha",
        chair_persona_display_name: "澄川",
        anonymised_labels_revealed: false,
        label_reveal: {
          "#1": "persona-alpha",
          "#2": "advisor-ext-1",
        },
        participants: [
          {
            persona_id: "persona-alpha",
            persona_display_name: "SECRET_CHAIR_IDENTITY",
            role: "chair",
            origin: "institutional",
          },
          {
            persona_id: "advisor-ext-1",
            persona_display_name: "SECRET_ADVISOR_IDENTITY",
            role: "advisor",
            origin: "agora_advisor",
          },
        ],
        action_read: {
          status: "ok",
          owner: "research",
          reason: null,
          pages: 1,
        },
        prior_actions: [
          {
            ticket_id: "tkt-prior-returned",
            title: "Validate chip concentration threshold",
            owner_kind: "persona",
            owner_id: "persona-alpha",
            owner_display_name: "澄川",
            deliverable: "experiment_spec",
            acceptance_criterion: "60d Sharpe > 1.25",
            due_meeting_type: "MT-1",
            status: "submitted",
            live_owner_status: "returned",
            executed: true,
            evidence_refs: [
              { kind: "research_artifact", artifact_id: "artifact-chip-v1" },
            ],
            evidence_notes: [
              {
                note_id: "note-chip-1",
                title: "Initial backtest run",
                body: "Out-of-sample Sharpe reached 1.19; turnover filter needed.",
                source_refs: ["artifact-chip-v1"],
              },
            ],
            revision: 2,
          },
        ],
        prior_action_reviews: [
          {
            ticket_id: "tkt-prior-returned",
            decision: "returned",
            reason: "Sharpe below 1.25 acceptance criterion; add liquidity tier filter.",
          },
        ],
        adopted_actions: [
          {
            ticket_id: "tkt-adopt-human",
            title: "Confirm exchange fee schedule update",
            owner_kind: "human",
            owner_id: "operator",
            deliverable: "external_action",
            acceptance_criterion: "Attach updated fee schedule",
            status: "open",
            live_owner_status: "submitted",
            human_requirement: "Requires operator sign-off on exchange fee schedule.",
            evidence_refs: [{ kind: "research_note", artifact_id: "note-fee-2026" }],
            revision: 2,
          },
          {
            ticket_id: null,
            title: "Queued factor stress test",
            owner_kind: "persona",
            owner_id: "persona-alpha",
            deliverable: "experiment_spec",
            acceptance_criterion: "Max drawdown < 8%",
            status: "dispatch_pending",
            dispatch_error: "research_ticket_writer_busy",
          },
        ],
        participant_action_capabilities: [
          {
            label: "#1",
            role: "chair",
            persona_id: "persona-alpha",
            persona_display_name: "SECRET_CHAIR_IDENTITY",
            status: "allowed",
            reason: "eligible",
            can_receive_persona_action: true,
            allowed_deliverables: ["experiment_spec", "risk_check_report"],
            denial_reasons: {},
          },
          {
            label: "#2",
            role: "advisor",
            persona_id: "advisor-ext-1",
            persona_display_name: "SECRET_ADVISOR_IDENTITY",
            status: "restricted_data",
            reason: "confidential_account_scope",
            can_receive_persona_action: false,
            allowed_deliverables: [],
            denial_reasons: { experiment_spec: "confidential_account_scope" },
          },
        ],
        rounds: [
          {
            round: 1,
            positions: [
              {
                label: "#1",
                role: "chair",
                stance: "propose_filtered_experiment",
                changed: false,
              },
            ],
          },
          {
            round: 2,
            positions: [
              {
                label: "#1",
                role: "chair",
                stance: "propose_filtered_experiment",
                changed: false,
              },
            ],
          },
        ],
        synthesis: {
          outcome: "ACTIONS_ADOPTED",
          proposals: [],
        },
        proposals: [],
        writebacks: [],
        ...overrides,
      },
    });

    on("GET", "/bff/management/meetings/mtg-w48-follow", () => json(makeFollowThroughMeeting()));

    await i18n.changeLanguage("en-US");
    const { unmount } = renderDetail("/management/meetings/mtg-w48-follow?action=tkt-adopt-human");

    const priorSection = await screen.findByTestId("meeting-prior-actions");
    const roundsSection = screen.getByTestId("meeting-detail-rounds");
    const adoptedSection = screen.getByTestId("meeting-adopted-actions");

    // 1. Previous decisions appear first, then adopted actions, both above discussion rounds
    expect(
      priorSection.compareDocumentPosition(adoptedSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      adoptedSection.compareDocumentPosition(roundsSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // 2. Back to Human Inbox link is rendered when ?action= is present
    expect(screen.getByTestId("meeting-detail-back-to-inbox")).toHaveAttribute(
      "href",
      "/management/human-inbox",
    );

    // 3. Prior action shows returned review reason, navigable artifact link, and evidence note body
    expect(priorSection).toHaveTextContent("Validate chip concentration threshold");
    expect(within(priorSection).getByTestId("meeting-action-owner")).toHaveTextContent("Chair");
    expect(within(priorSection).getByTestId("meeting-action-owner")).not.toHaveTextContent("澄川");
    expect(priorSection).toHaveTextContent(
      "Sharpe below 1.25 acceptance criterion; add liquidity tier filter.",
    );
    expect(priorSection).toHaveTextContent(
      "Out-of-sample Sharpe reached 1.19; turnover filter needed.",
    );
    const artifactLink = within(priorSection).getByRole("link", {
      name: "artifact-chip-v1",
    });
    expect(artifactLink).toHaveAttribute("href", "/management/artifacts/artifact-chip-v1");

    // 4. Adopted actions show frozen meeting state ("Open") separate from live owner status ("Submitted (awaiting chair review)"),
    // navigable evidence note link, and honest dispatch_pending receipt without fake ticket link
    expect(adoptedSection).toHaveTextContent("Confirm exchange fee schedule update");
    expect(adoptedSection).toHaveTextContent("Requires operator sign-off on exchange fee schedule.");
    const humanActionRow = within(adoptedSection).getByTestId("meeting-action-tkt-adopt-human");
    expect(within(humanActionRow).getByTestId("meeting-action-owner")).toHaveTextContent("Human owner");
    expect(
      within(humanActionRow).getByTestId("meeting-action-live-status"),
    ).toHaveTextContent("Submitted, not yet accepted");
    expect(within(humanActionRow).getByTestId("meeting-action-evidence")).toHaveTextContent(
      "note-fee-2026",
    );
    expect(within(humanActionRow).queryByRole("link", { name: "note-fee-2026" })).toBeNull();
    expect(adoptedSection).toHaveTextContent("Queued factor stress test");
    expect(adoptedSection).toHaveTextContent("research_ticket_writer_busy");

    // 5. Anonymized participant capability limits show plain status without leaking SECRET_ADVISOR_IDENTITY
    const capSection = screen.getByTestId("meeting-capabilities");
    expect(capSection).toHaveTextContent("#1");
    expect(capSection).toHaveTextContent("#2");
    expect(capSection).toHaveTextContent(
      "Restricted data — required dataset is not accessible for this deliverable",
    );
    expect(capSection).not.toHaveTextContent("SECRET_ADVISOR_IDENTITY");
    expect(capSection).not.toHaveTextContent("SECRET_CHAIR_IDENTITY");
    unmount();

    // 6. zh-TW check for chair retain_pool decision vs round participant stance unchanged, and prior_actions unavailable
    routes = [];
    on("GET", "/bff/management/meetings/mtg-w48-retain", () =>
      json(
        makeFollowThroughMeeting({
          id: "mtg-w48-retain",
          meeting_id: "mtg-w48-retain",
          outcome: "RETAIN_POOL",
          decision_kind: "retain_pool",
          no_action_reason: "Pool Sharpe and turnover remain within target band.",
          prior_actions: [],
          prior_action_reviews: [],
          action_read: {
            status: "unavailable",
            owner: "research",
            reason: "prior_action_owner_unavailable",
          },
          adopted_actions: [],
        }),
      ),
    );

    await i18n.changeLanguage("zh-TW");
    const { unmount: unmountZh } = renderDetail("/management/meetings/mtg-w48-retain");

    expect(await screen.findByTestId("meeting-prior-actions-unavailable")).toBeInTheDocument();
    expect(screen.queryByTestId("meeting-prior-actions-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("meeting-retain-pool-decision")).toHaveTextContent(
      "主席決議維持目前策略池配置：Pool Sharpe and turnover remain within target band.",
    );
    expect(screen.getByTestId("meeting-round-2")).toHaveTextContent("維持立場");
    unmountZh();
    await i18n.changeLanguage("en-US");
  });

  it("lists persona review panels (session_class gate_panel) in history and type filter with zh-TW title, date/time, and conclusion in words, and renders reviewers, memo summary, and case-file view on detail while keeping private text withheld (FE-MGMT-MEETINGS-GATE-PANELS-20261126)", async () => {
    const panelId = "consult-envelope-publication-02695a7e4b41ea27d7db1138405bff6a-r2";
    const failedPanelId = "consult-envelope-publication-02695a7e4b41ea27d7db1138405bff6a";
    const gatePanelListRow = {
      id: panelId,
      meeting_id: panelId,
      session_id: panelId,
      request_id: panelId,
      session_class: "gate_panel",
      consultation_type: "persona_panel",
      meeting_type: "gate_panel",
      title:
        "青禾 pool v6 envelope publication: 青禾 request_more_research, Risk Officer request_more_research -> operator_decision",
      topic: "Risk review of paper envelope publication of pool v6 (live membership changed)",
      status: "published",
      effective_status: "published",
      outcome: "operator_decision",
      subject_persona_id: "persona-2448c7053e33ea48da47",
      subject_persona_display_name: "青禾",
      gated_decision: {
        type: "envelope_publication",
        id: "envelope-publication-02695a7e4b41ea27d7db1138405bff6a",
        target_version: "6",
      },
      conclusion: {
        gate_decision: "operator_decision",
        operator_decision_required: true,
        vetoed_by: null,
        reasons: ["persona-risk-officer: risk did not support (request_more_research)"],
        reviewers: [
          {
            persona_id: "persona-2448c7053e33ea48da47",
            persona_display_name: "青禾",
            role: "primary_reviewer",
            recommendation: "request_more_research",
          },
          {
            persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
            recommendation: "request_more_research",
          },
        ],
        status: "ok",
        reason: null,
      },
      participants: [
        {
          persona_id: "persona-2448c7053e33ea48da47",
          persona_display_name: "青禾",
          role: "primary_reviewer",
          origin: "institutional",
        },
        {
          persona_id: "persona-risk-officer",
          persona_display_name: "Risk Officer",
          role: "risk_reviewer",
          origin: "institutional",
        },
      ],
      participant_count: 2,
      round: 1,
      created_at: "2026-11-24T08:00:00Z",
      completed_at: "2026-11-24T08:04:00Z",
      closed_at: "2026-11-24T08:04:00Z",
      href: `/management/meetings/${panelId}`,
    };

    const failedGatePanelRow = {
      id: failedPanelId,
      meeting_id: failedPanelId,
      session_id: failedPanelId,
      request_id: failedPanelId,
      session_class: "gate_panel",
      consultation_type: "persona_panel",
      meeting_type: "gate_panel",
      title: "persona-2448c7053e33ea48da47 pool v6 envelope publication: pending",
      topic: "Risk review of paper envelope publication of pool v6 (live membership changed)",
      status: "failed",
      effective_status: "failed",
      outcome: null,
      subject_persona_id: "persona-2448c7053e33ea48da47",
      subject_persona_display_name: "persona-2448c7053e33ea48da47",
      subject_persona_name_missing: true,
      gated_decision: {
        type: "envelope_publication",
        id: "envelope-publication-02695a7e4b41ea27d7db1138405bff6a",
        target_version: 6,
      },
      conclusion: {
        gate_decision: null,
        operator_decision_required: null,
        vetoed_by: null,
        reasons: [],
        reviewers: [
          {
            persona_id: "persona-2448c7053e33ea48da47",
            persona_display_name: "persona-2448c7053e33ea48da47",
            persona_name_missing: true,
            role: "primary_reviewer",
            recommendation: null,
          },
          {
            persona_id: "persona-risk-officer",
            persona_display_name: "persona-risk-officer",
            persona_name_missing: true,
            role: "risk_reviewer",
            recommendation: null,
          },
        ],
        status: "pending",
        reason: "no_panel_transcript",
      },
      participants: [],
      created_at: "2026-11-23T08:00:00Z",
      completed_at: null,
      closed_at: null,
      href: `/management/meetings/${failedPanelId}`,
    };

    const gatePanelDetail = {
      status: "ok",
      owner: "consultation",
      data: {
        ...gatePanelListRow,
        rounds: [
          {
            round: 1,
            mode: "independent",
            positions: [
              {
                label: "primary_reviewer",
                persona_id: "persona-2448c7053e33ea48da47",
                persona_display_name: "青禾",
                role: "primary_reviewer",
                style: "independent_gate_panel",
                stance: "request_more_research",
                citations: ["cf-pool-v6", "cf-withheld-private"],
                changed: false,
                private_memory: "NEVER_LEAK_GATE_ROUND_PRIVATE_01",
              },
              {
                label: "risk_reviewer",
                persona_id: "persona-risk-officer",
                persona_display_name: "Risk Officer",
                role: "risk_reviewer",
                style: "independent_gate_panel",
                stance: "request_more_research",
                citations: ["cf-pool-v6"],
                changed: false,
              },
            ],
          },
        ],
        positions: [
          {
            label: "primary_reviewer",
            persona_id: "persona-2448c7053e33ea48da47",
            persona_display_name: "青禾",
            role: "primary_reviewer",
            style: "independent_gate_panel",
            stance: "request_more_research",
            citations: ["cf-pool-v6", "cf-withheld-private"],
            changed: false,
            private_memory: "NEVER_LEAK_GATE_POS_PRIVATE_02",
          },
          {
            label: "risk_reviewer",
            persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
            style: "independent_gate_panel",
            stance: "request_more_research",
            citations: ["cf-pool-v6"],
            changed: false,
          },
        ],
        memo: {
          memo_id: "mem-868b462cd4fe32838ccf",
          request_id: panelId,
          memo_type: "committee_summary",
          author_type: "committee",
          author_ref: `consult-panel:${panelId}`,
          summary:
            "兩位審查委員皆建議補充流動性與滑價研究後再發布策略池 v6，需操作者決定。",
          recommendation: "request_more_research",
          status: "published",
          private_text: "NEVER_LEAK_GATE_MEMO_PRIVATE_03",
        },
        memos: [
          {
            memo_id: "mem-868b462cd4fe32838ccf",
            request_id: panelId,
            memo_type: "committee_summary",
            author_type: "committee",
            author_ref: `consult-panel:${panelId}`,
            summary:
              "兩位審查委員皆建議補充流動性與滑價研究後再發布策略池 v6，需操作者決定。",
            recommendation: "request_more_research",
            status: "published",
            private_text: "NEVER_LEAK_GATE_MEMO_PRIVATE_03",
          },
        ],
        case_file_view: {
          status: "ok",
          reason: null,
          case_file: {
            case_file_id: "cf-envelope-2448-v6",
            digest: "sha256:02695a7e",
            decision_type: "envelope_publication",
            persona_id: "persona-2448c7053e33ea48da47",
            composed_at: "2026-11-24T08:00:00Z",
            private_items_withheld: 1,
            groups: {
              pool_membership: {
                status: "ok",
                reason: null,
                truncated: false,
                unavailable: [],
                items: [
                  {
                    item_id: "cf-pool-v6",
                    kind: "pool_envelope",
                    source_owner: "strategy_pool",
                    source_id: "pool-2448-v6",
                    retrieval_mode: "direct",
                    excerpt: "Pool v6 membership adds 2454.TW with 15% weight cap.",
                  },
                  {
                    item_id: "cf-withheld-private",
                    kind: "memory",
                    relevance_scope: "persona_private",
                    excerpt: "NEVER_LEAK_GATE_CASE_FILE_PRIVATE_04",
                  },
                ],
              },
            },
          },
          contributions: [
            {
              persona_id: "persona-2448c7053e33ea48da47",
              event_id: "evt-panel-1",
              role: "primary_reviewer",
              recommendation: "request_more_research",
              claims: [
                {
                  claim: "需補充 2454.TW 近 20 日滑價與換手率驗證。",
                  cited_item_ids: ["cf-pool-v6"],
                  unresolved_item_ids: [],
                },
              ],
            },
            {
              persona_id: "persona-risk-officer",
              event_id: "evt-panel-2",
              role: "risk_reviewer",
              recommendation: "request_more_research",
              claims: [
                {
                  claim: "建議於補充壓力測試後再行發布策略池 v6。",
                  cited_item_ids: ["cf-pool-v6"],
                  unresolved_item_ids: [],
                },
              ],
            },
          ],
          rejected_contributions: [],
        },
      },
    };

    on("GET", "/bff/management/meetings", {
      status: "ok",
      owner: "consultation",
      data: {
        items: [
          gatePanelListRow,
          failedGatePanelRow,
          ...recordedListResponse.data.items,
        ],
        summary: {
          total_items: 4,
          returned_items: 4,
          open_count: 1,
          closed_count: 3,
          review_count: 1,
          gate_panel_count: 2,
        },
      },
    });
    on("GET", "/bff/management/meetings/proposals", recordedProposalsResponse);
    on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);
    on("GET", `/bff/management/meetings/${panelId}`, gatePanelDetail);

    await i18n.changeLanguage("zh-TW");
    const { unmount } = render(
      <MemoryRouter initialEntries={["/management/meetings?tab=history"]}>
        <Routes>
          <Route path="/management/meetings" element={<MeetingsCenterPage />} />
          <Route path="/management/meetings/:id" element={<MeetingDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // 1. Type filter includes gate_panel next to the six deliberative types MT-1..MT-6
    const typeFilterGroup = await screen.findByTestId("meetings-type-filter");
    for (const typeId of ["MT-1", "MT-2", "MT-3", "MT-4", "MT-5", "MT-6", "gate_panel"]) {
      expect(within(typeFilterGroup).getByTestId(`meetings-type-filter-${typeId}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId("meetings-type-filter-gate_panel")).toHaveTextContent(
      "Persona 審查會議",
    );

    // 2. History tab lists the gate panel row alongside closed deliberative meetings
    const panelRow = await screen.findByTestId(`meeting-history-row-${panelId}`);
    expect(panelRow).toHaveAttribute("data-session-class", "gate_panel");
    expect(screen.getByTestId(`meeting-title-${panelId}`)).toHaveTextContent(
      "青禾 · 策略池 v6 發布審查（第 2 次重試）",
    );
    expect(screen.getByTestId(`meeting-datetime-${panelId}`)).toHaveTextContent(
      "2026-11-24 08:04 UTC",
    );
    expect(screen.getByTestId(`meeting-conclusion-${panelId}`)).toHaveTextContent(
      "各審查者建議：青禾（主審（發起 Persona））：建議補充研究、風控官（風險審查）：建議補充研究 · 結論：需操作者決定",
    );

    // Failed / missing-name gate panel never shows raw persona id or raw consult id as the only name
    expect(screen.getByTestId(`meeting-title-${failedPanelId}`)).toHaveTextContent(
      "受審 Persona（persona-2448c7053e33ea48da47） · 策略池 v6 發布審查",
    );
    expect(screen.getByTestId(`meeting-conclusion-${failedPanelId}`)).toHaveTextContent(
      "各審查者建議：未完成審查（未產生對話紀錄） · 結論：審查未完成（需操作者決定）",
    );

    // 3. Clicking the gate_panel type filter filters out MT-4 and sends ?type=gate_panel
    fireEvent.click(screen.getByTestId("meetings-type-filter-gate_panel"));
    await waitFor(() => {
      expect(screen.queryByTestId("meeting-history-row-mtg-002")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId(`meeting-history-row-${panelId}`)).toBeInTheDocument();
    expect(
      calls.some(
        (c) => c.method === "GET" && c.path === "/bff/management/meetings" && c.query.type === "gate_panel",
      ),
    ).toBe(true);

    // 4. Navigate to the gate panel detail page
    fireEvent.click(screen.getByTestId(`meeting-link-${panelId}`));

    const detailHeader = await screen.findByTestId("meeting-detail-header");
    expect(within(detailHeader).getByRole("heading", { level: 1 })).toHaveTextContent(
      "青禾 · 策略池 v6 發布審查（第 2 次重試）",
    );
    expect(screen.getByTestId("meeting-detail-gate-conclusion")).toHaveTextContent(
      "各審查者建議：青禾（主審（發起 Persona））：建議補充研究、風控官（風險審查）：建議補充研究 · 結論：需操作者決定",
    );

    // Reviewers with role, recommendation, and claims
    const reviewersCard = screen.getByTestId("meeting-detail-reviewers");
    expect(
      within(reviewersCard).getByTestId("gate-panel-reviewer-name-persona-2448c7053e33ea48da47"),
    ).toHaveTextContent("青禾");
    expect(
      within(reviewersCard).getByTestId("gate-panel-reviewer-role-persona-2448c7053e33ea48da47"),
    ).toHaveTextContent("主審（發起 Persona）");
    expect(
      within(reviewersCard).getByTestId(
        "gate-panel-reviewer-recommendation-persona-2448c7053e33ea48da47",
      ),
    ).toHaveTextContent("建議補充研究");
    expect(
      within(reviewersCard).getByTestId("gate-panel-reviewer-name-persona-risk-officer"),
    ).toHaveTextContent("風控官");
    expect(
      within(reviewersCard).getByTestId("gate-panel-reviewer-role-persona-risk-officer"),
    ).toHaveTextContent("風險審查");
    expect(
      within(reviewersCard).getByTestId("gate-panel-reviewer-recommendation-persona-risk-officer"),
    ).toHaveTextContent("建議補充研究");
    expect(reviewersCard).toHaveTextContent("需補充 2454.TW 近 20 日滑價與換手率驗證。");

    // Memo summary
    const memoCard = screen.getByTestId("meeting-detail-memo");
    expect(within(memoCard).getByTestId("meeting-memo-id")).toHaveTextContent(
      "mem-868b462cd4fe32838ccf",
    );
    expect(within(memoCard).getByTestId("meeting-memo-summary")).toHaveTextContent(
      "兩位審查委員皆建議補充流動性與滑價研究後再發布策略池 v6，需操作者決定。",
    );

    // Case-file view rendered and open by default
    const caseFileView = screen.getByTestId("meeting-case-file-view");
    expect(caseFileView).toHaveTextContent("cf-envelope-2448-v6");
    expect(caseFileView).toHaveTextContent(
      "Pool v6 membership adds 2454.TW with 15% weight cap.",
    );

    // Private text stays withheld everywhere
    const fullText = document.body.textContent ?? "";
    expect(fullText).not.toContain("NEVER_LEAK_GATE_ROUND_PRIVATE_01");
    expect(fullText).not.toContain("NEVER_LEAK_GATE_POS_PRIVATE_02");
    expect(fullText).not.toContain("NEVER_LEAK_GATE_MEMO_PRIVATE_03");
    expect(fullText).not.toContain("NEVER_LEAK_GATE_CASE_FILE_PRIVATE_04");
    expect(fullText).not.toContain("cf-withheld-private");

    unmount();
    await i18n.changeLanguage("en-US");
  });
});

describe("Meeting REVIEW outcome wording (FE-MEETING-REVIEW-OUTCOME-LABEL-20261201)", () => {
  // Hosted shapes from GET /bff/management/meetings/<id> read 2026-12-01.
  const hostedMt2ReviewRow: Record<string, unknown> = {
    id: "mtg-c7bc36c4e4522551",
    meeting_id: "mtg-c7bc36c4e4522551",
    meeting_type: "MT-2",
    status: "closed",
    outcome: "REVIEW",
    synthesis_unreadable_reason: "model_output_missing",
    operator_review: null,
    proposals: [],
    chair_persona_id: "persona-2448c7053e33ea48da47",
    participants: [{ persona_id: "persona-2448c7053e33ea48da47", role: "chair" }],
    closed_at: "2026-12-01T07:20:00Z",
    href: "/management/meetings/mtg-c7bc36c4e4522551",
  };
  const hostedMt1ReviewRow: Record<string, unknown> = {
    id: "mtg-2c016da5651a0dc4",
    meeting_id: "mtg-2c016da5651a0dc4",
    meeting_type: "MT-1",
    topic: "Weekly pool evolution review for 澄川",
    status: "closed",
    outcome: "REVIEW",
    operator_review: null,
    chair_persona_id: "persona-2448c7053e33ea48da47",
    chair_persona_display_name: "澄川",
    participants: [{ persona_id: "persona-2448c7053e33ea48da47", persona_display_name: "澄川", role: "chair" }],
    round: 2,
    closed_at: "2026-11-20T17:40:52Z",
    href: "/management/meetings/mtg-2c016da5651a0dc4",
  };
  const recordedDisposition = {
    status: "reviewed",
    disposition: "closed_no_proposal",
    note: "Read the 2-round transcript; closing without a proposal.",
    reviewed_by: "op-reviewer-1",
    reviewed_at: "2026-11-21T14:40:00Z",
    cause: "unknown",
  };
  const detailOf = (row: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    status: "ok",
    owner: "consultation",
    data: {
      ...row,
      case_file_items: [],
      rounds: [],
      synthesis: { proposals: [], outcome: "REVIEW", unreadable_reason: row.synthesis_unreadable_reason ?? null },
      proposals: [],
      writebacks: [],
      created_at: "2026-11-20T17:38:10Z",
      ...extra,
    },
  });
  const forbiddenRoutedWording = [
    "Routed to governance review",
    "已轉交治理審查",
    "已送交審查",
    "需送交治理審查",
    "Requires governance review",
  ];
  const expectNoRoutedWording = (el: HTMLElement) => {
    for (const text of forbiddenRoutedWording) expect(el).not.toHaveTextContent(text);
  };
  const registerList = (items: Array<Record<string, unknown>>) => {
    on("GET", "/bff/management/meetings", { status: "ok", owner: "consultation", data: { items } });
    on("GET", "/bff/management/meetings/proposals", { status: "ok", owner: "consultation", data: { items: [] } });
    on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);
  };

  it("labels hosted REVIEW rows as an unreadable chair conclusion awaiting operator disposition on every meetings tab in zh-TW and en-US", async () => {
    registerList([hostedMt2ReviewRow, hostedMt1ReviewRow]);
    for (const [lang, waiting] of [
      ["zh-TW", "結論無法讀取，待操作員處置"],
      ["en-US", "Chair conclusion unreadable; awaiting operator disposition"],
    ] as const) {
      await i18n.changeLanguage(lang);
      for (const tab of ["upcoming", "history", "proposals", "rules"]) {
        resetSharedQueryClientForTests();
        const { unmount } = renderCenter(`/management/meetings?tab=${tab}`);
        const page = await screen.findByTestId("meetings-center-page");
        if (tab === "history") {
          for (const id of ["mtg-c7bc36c4e4522551", "mtg-2c016da5651a0dc4"]) {
            const badge = await screen.findByTestId(`meeting-outcome-${id}`);
            expect(badge).toHaveTextContent(waiting);
            expect(badge).not.toHaveTextContent("REVIEW");
            expect(badge).toHaveAttribute("data-review-state", "awaiting_disposition");
          }
        } else {
          await waitFor(() => expect(calls.some((c) => c.path === "/bff/management/meetings")).toBe(true));
        }
        expectNoRoutedWording(page);
        unmount();
      }
    }
    await i18n.changeLanguage("en-US");
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("labels the hosted REVIEW detail pages with the waiting label and the REVIEW code", async () => {
    on("GET", "/bff/management/meetings/mtg-c7bc36c4e4522551", detailOf(hostedMt2ReviewRow));
    on("GET", "/bff/management/meetings/mtg-2c016da5651a0dc4", detailOf(hostedMt1ReviewRow));
    for (const [lang, waiting] of [
      ["zh-TW", "結論無法讀取，待操作員處置"],
      ["en-US", "Chair conclusion unreadable; awaiting operator disposition"],
    ] as const) {
      await i18n.changeLanguage(lang);
      for (const id of ["mtg-c7bc36c4e4522551", "mtg-2c016da5651a0dc4"]) {
        resetSharedQueryClientForTests();
        const { unmount, container } = renderDetail(`/management/meetings/${id}`);
        const heading = await screen.findByTestId("meeting-detail-outcome");
        expect(heading).toHaveTextContent(waiting);
        expect(screen.getByTestId("meeting-detail-outcome-code")).toHaveTextContent("REVIEW");
        expect(screen.queryByTestId("meeting-review-recorded")).not.toBeInTheDocument();
        expectNoRoutedWording(container);
        unmount();
      }
    }
    await i18n.changeLanguage("en-US");
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("shows the recorded closed_no_proposal disposition with its time instead of the waiting label on list and detail", async () => {
    const disposedRow = { ...hostedMt1ReviewRow, operator_review: recordedDisposition };
    registerList([disposedRow]);
    on("GET", "/bff/management/meetings/mtg-2c016da5651a0dc4", detailOf(disposedRow));
    for (const [lang, disposed, waiting] of [
      ["zh-TW", "審畢無提案（2026-11-21T14:40:00Z）", "結論無法讀取，待操作員處置"],
      ["en-US", "Reviewed and closed with no proposal (2026-11-21T14:40:00Z)", "Chair conclusion unreadable; awaiting operator disposition"],
    ] as const) {
      await i18n.changeLanguage(lang);
      resetSharedQueryClientForTests();
      const list = renderCenter("/management/meetings?tab=history");
      const badge = await screen.findByTestId("meeting-outcome-mtg-2c016da5651a0dc4");
      expect(badge).toHaveTextContent(disposed);
      expect(badge).not.toHaveTextContent(waiting);
      expect(badge).toHaveAttribute("data-review-state", "disposed");
      expect(badge).not.toHaveTextContent("REVIEW");
      expectNoRoutedWording(list.container);
      list.unmount();

      resetSharedQueryClientForTests();
      const detail = renderDetail("/management/meetings/mtg-2c016da5651a0dc4");
      const heading = await screen.findByTestId("meeting-detail-outcome");
      expect(heading).toHaveTextContent(disposed);
      expect(heading).not.toHaveTextContent(waiting);
      expect(screen.getByTestId("meeting-review-recorded-disposition")).toHaveTextContent("closed_no_proposal");
      expect(screen.getByTestId("meeting-review-recorded-at")).toHaveTextContent("2026-11-21T14:40:00Z");
      expectNoRoutedWording(detail.container);
      detail.unmount();
    }
    await i18n.changeLanguage("en-US");
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });
});

describe("Meeting Center readable cards and structured conclusion (FE-MEETINGS-CENTER-CARD-READABLE-20261202)", () => {
  // Recorded hosted shapes from GET /bff/management/meetings?page_size=100 (2026-12-01)
  // augmented with the BFF-MEETING-LIST-CONCLUSION-20261202 contract fields (conclusion + topic_summary.has_note).
  const recordedQingheMt2Row = {
    execution_state: {
      status: "completed",
      attempt_count: 1,
      max_attempts: 3,
      last_error: null,
      updated_at: "2026-11-30T16:59:40.395935+00:00",
    },
    effective_status: "closed",
    id: "mtg-b6daec0bc86b1651",
    meeting_id: "mtg-b6daec0bc86b1651",
    meeting_type: "MT-2",
    topic:
      "Optimisation review for persona-2448c7053e33ea48da47: lessons:4 (operator re-run after #8096 re-ask fix; prior mtg-4aa14e1dff8715bf dead-lettered)",
    status: "closed",
    outcome: "completed_no_proposal",
    synthesis_unreadable_reason: null,
    unreadable_reason: null,
    operator_review: null,
    chair_persona_id: "persona-2448c7053e33ea48da47",
    chair_persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
    convened_by: {
      id: "pantheon-dev-admin-test",
      kind: "operator",
    },
    participants: [
      {
        persona_id: "persona-2448c7053e33ea48da47",
        role: "chair",
        origin: "institutional",
        style: "daily_learning_paper_momentum",
        persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
      },
      {
        persona_id: "persona-risk-officer",
        role: "risk_reviewer",
        origin: "institutional",
        style: "risk_governance",
        persona_display_name: "Risk Officer",
      },
    ],
    participant_count: 2,
    round: 2,
    created_at: "2026-11-30T16:53:38Z",
    closed_at: "2026-11-30T16:59:39Z",
    has_agora_participants: false,
    has_private_servant: false,
    topic_summary: {
      kind: "optimisation_review",
      subject_persona_id: "persona-2448c7053e33ea48da47",
      period: null,
      lesson_count: 4,
      has_note: true,
    },
    conclusion: {
      proposal_count: 0,
      adopted_action_count: 0,
      rejected_action_count: 1,
      has_dissent_memo: true,
      convened_by_kind: "operator",
    },
    href: "/management/meetings/mtg-b6daec0bc86b1651",
  };

  const recordedChengchuanMt2Row = {
    execution_state: {
      status: "completed",
      attempt_count: 1,
      max_attempts: 3,
      last_error: null,
      updated_at: "2026-11-30T10:16:08.833365+00:00",
    },
    effective_status: "closed",
    id: "mtg-c7bc36c4e4522551",
    meeting_id: "mtg-c7bc36c4e4522551",
    meeting_type: "MT-2",
    topic: "Optimisation review for persona-6507750312870d03a241: lessons:5",
    status: "closed",
    outcome: "REVIEW",
    synthesis_unreadable_reason: "model_output_missing",
    unreadable_reason: "model_output_missing",
    operator_review: null,
    chair_persona_id: "persona-6507750312870d03a241",
    chair_persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
    convened_by: {
      id: "persona-6507750312870d03a241",
      kind: "persona",
    },
    participants: [
      {
        persona_id: "persona-6507750312870d03a241",
        role: "chair",
        origin: "institutional",
        style: "daily_learning_paper_momentum",
        persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
      },
      {
        persona_id: "persona-risk-officer",
        role: "risk_reviewer",
        origin: "institutional",
        style: "risk_governance",
        persona_display_name: "Risk Officer",
      },
    ],
    participant_count: 2,
    round: 2,
    created_at: "2026-11-30T10:09:43Z",
    closed_at: "2026-11-30T10:16:08Z",
    has_agora_participants: false,
    has_private_servant: false,
    topic_summary: {
      kind: "optimisation_review",
      subject_persona_id: "persona-6507750312870d03a241",
      period: null,
      lesson_count: 5,
      has_note: false,
    },
    conclusion: {
      proposal_count: 0,
      adopted_action_count: 0,
      rejected_action_count: 1,
      has_dissent_memo: true,
      convened_by_kind: "persona",
    },
    href: "/management/meetings/mtg-c7bc36c4e4522551",
  };

  const recordedRefusedBudgetRow = {
    execution_state: null,
    effective_status: "refused",
    id: "mtg-15084bd7f0216a88",
    meeting_id: "mtg-15084bd7f0216a88",
    meeting_type: "MT-1",
    topic: "Pool evolution review for persona-2448c7053e33ea48da47 (2026-W47)",
    status: "refused",
    outcome: "weekly_persona_budget_exceeded",
    operator_review: null,
    chair_persona_id: "persona-2448c7053e33ea48da47",
    chair_persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
    convened_by: {
      id: "pantheon-dev-admin-test",
      kind: "operator",
    },
    participants: [],
    participant_count: 0,
    round: 0,
    created_at: "2026-11-20T17:35:03Z",
    closed_at: "2026-11-20T17:35:03Z",
    topic_summary: {
      kind: "pool_evolution_review",
      subject_persona_id: "persona-2448c7053e33ea48da47",
      period: "2026-W47",
      lesson_count: null,
      has_note: false,
    },
    conclusion: null,
    href: "/management/meetings/mtg-15084bd7f0216a88",
  };

  const recordedRefusedParticipantsRow = {
    execution_state: null,
    effective_status: "refused",
    id: "mtg-fd08f490b178e756",
    meeting_id: "mtg-fd08f490b178e756",
    meeting_type: "MT-3",
    topic: "Strategy ideation (2026-W48)",
    status: "refused",
    outcome: "insufficient_participants",
    operator_review: null,
    chair_persona_id: "persona-2448c7053e33ea48da47",
    chair_persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
    convened_by: {
      id: "persona-2448c7053e33ea48da47",
      kind: "persona",
    },
    participants: [],
    participant_count: 0,
    round: 0,
    created_at: "2026-11-23T10:02:47Z",
    closed_at: "2026-11-23T10:02:47Z",
    topic_summary: null,
    conclusion: null,
    href: "/management/meetings/mtg-fd08f490b178e756",
  };

  const recordedRefusedMissingSubjectRow = {
    execution_state: null,
    effective_status: "refused",
    id: "mtg-c6fa375e0e5f7f88",
    meeting_id: "mtg-c6fa375e0e5f7f88",
    meeting_type: "MT-1",
    topic: "Pool evolution review for persona-ee7112a829d38b9135ac (2026-W47)",
    status: "refused",
    outcome: "subject_persona_not_found",
    operator_review: null,
    chair_persona_id: "persona-ee7112a829d38b9135ac",
    chair_persona_display_name: "衡岳｜0050 台股 Paper 學習 R2",
    convened_by: {
      id: "pantheon-dev-admin-test",
      kind: "operator",
    },
    participants: [],
    participant_count: 0,
    round: 0,
    created_at: "2026-11-20T17:34:21Z",
    closed_at: "2026-11-20T17:34:21Z",
    topic_summary: {
      kind: "pool_evolution_review",
      subject_persona_id: "persona-ee7112a829d38b9135ac",
      period: "2026-W47",
      lesson_count: null,
      has_note: false,
    },
    conclusion: null,
    href: "/management/meetings/mtg-c6fa375e0e5f7f88",
  };

  const registerListAndCatalogue = (items: Array<Record<string, unknown>>) => {
    on("GET", "/bff/management/meetings", { status: "ok", owner: "consultation", data: { items } });
    on("GET", "/bff/management/meetings/proposals", { status: "ok", owner: "consultation", data: { items: [] } });
    on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);
  };

  it("renders recorded W49 MT-2 cards (mtg-b6daec0bc86b1651 and mtg-c7bc36c4e4522551) and refused rows in words with conclusions, formatted times, deduplicated chair, and no raw codes or hard-coded English in both zh-TW and en-US", async () => {
    registerListAndCatalogue([
      recordedQingheMt2Row,
      recordedChengchuanMt2Row,
      recordedRefusedBudgetRow,
      recordedRefusedParticipantsRow,
      recordedRefusedMissingSubjectRow,
    ]);

    for (const lang of ["zh-TW", "en-US"] as const) {
      await i18n.changeLanguage(lang);
      resetSharedQueryClientForTests();
      const { unmount } = renderCenter("/management/meetings?tab=history");

      // 1. 青禾 W49 MT-2 (completed_no_proposal, operator-convened, has_note: true)
      const qingheCard = await screen.findByTestId("meeting-history-row-mtg-b6daec0bc86b1651");
      expect(within(qingheCard).getByTestId("meeting-title-mtg-b6daec0bc86b1651")).toHaveTextContent(
        lang === "zh-TW"
          ? "優化會議 · 青禾｜2330 台股 Paper 學習 R3"
          : "Optimisation Review · 青禾｜2330 台股 Paper 學習 R3",
      );
      expect(within(qingheCard).getByTestId("meeting-outcome-mtg-b6daec0bc86b1651")).toHaveTextContent(
        lang === "zh-TW" ? "已結束，未提出提案" : "Completed without a proposal",
      );
      expect(qingheCard).not.toHaveTextContent("completed_no_proposal");
      expect(qingheCard).not.toHaveTextContent("MT-2");
      expect(qingheCard).not.toHaveTextContent("2026-11-30T16:59:39Z");
      expect(within(qingheCard).getByTestId("meeting-datetime-mtg-b6daec0bc86b1651")).toHaveTextContent(
        "2026-11-30 16:59 UTC",
      );
      expect(within(qingheCard).getByTestId("meeting-topic-mtg-b6daec0bc86b1651")).toHaveTextContent(
        lang === "zh-TW"
          ? "優化檢討（青禾｜2330 台股 Paper 學習 R3 · 4 則教訓 · 附備註）"
          : "Optimisation review (青禾｜2330 台股 Paper 學習 R3 · 4 lessons · with note)",
      );
      expect(qingheCard).not.toHaveTextContent("Optimisation review for");
      expect(qingheCard).not.toHaveTextContent("lessons:4");
      expect(qingheCard).not.toHaveTextContent("#8096");
      expect(qingheCard).not.toHaveTextContent("mtg-4aa14e1dff8715bf");
      expect(within(qingheCard).getByTestId("meeting-conclusion-mtg-b6daec0bc86b1651")).toHaveTextContent(
        lang === "zh-TW"
          ? "結論：0 件提案 · 1 項交辦或審查未生效 · 已記錄異議備忘"
          : "Conclusion: 0 proposals · 1 assignment or review did not take effect · dissent recorded",
      );
      expect(within(qingheCard).getByTestId("meeting-operator-convened-mtg-b6daec0bc86b1651")).toHaveTextContent(
        lang === "zh-TW" ? "操作員召開" : "Operator convened",
      );
      // Chair appears once; other participants shows only Risk Officer with role
      const qingheOthers = within(qingheCard).getByTestId("meeting-other-participants-mtg-b6daec0bc86b1651");
      expect(qingheOthers).not.toHaveTextContent("青禾｜2330 台股 Paper 學習 R3");
      expect(qingheOthers).toHaveTextContent(lang === "zh-TW" ? "風控官" : "Risk Officer");
      expect(
        within(qingheOthers).getByTestId("meeting-row-mtg-b6daec0bc86b1651-participant-persona-risk-officer-role"),
      ).toHaveTextContent(lang === "zh-TW" ? "（風險審查）" : "(Risk reviewer)");
      if (lang === "zh-TW") {
        expect(qingheCard).toHaveTextContent("主席:");
        expect(qingheCard).toHaveTextContent("輪次:");
        expect(qingheCard).toHaveTextContent("出席者:");
        expect(qingheCard).not.toHaveTextContent(/\b(?:Chair|Round|Participants|Risk Officer|Private Servant)\b/);
      } else {
        expect(qingheCard).toHaveTextContent("Chair:");
        expect(qingheCard).toHaveTextContent("Round:");
        expect(qingheCard).toHaveTextContent("Participants:");
      }

      // 2. 澄川 W49 MT-2 (REVIEW wording without raw REVIEW code chip, persona-convened so no operator badge)
      const chengchuanCard = screen.getByTestId("meeting-history-row-mtg-c7bc36c4e4522551");
      const chengchuanOutcome = within(chengchuanCard).getByTestId("meeting-outcome-mtg-c7bc36c4e4522551");
      expect(chengchuanOutcome).toHaveTextContent(
        lang === "zh-TW"
          ? "結論無法讀取，待操作員處置"
          : "Chair conclusion unreadable; awaiting operator disposition",
      );
      expect(chengchuanOutcome).not.toHaveTextContent("REVIEW");
      expect(within(chengchuanCard).queryByTestId("meeting-operator-convened-mtg-c7bc36c4e4522551")).toBeNull();
      expect(within(chengchuanCard).getByTestId("meeting-datetime-mtg-c7bc36c4e4522551")).toHaveTextContent(
        "2026-11-30 10:16 UTC",
      );
      expect(chengchuanCard).not.toHaveTextContent("2026-11-30T10:16:08Z");
      expect(chengchuanCard).not.toHaveTextContent("MT-2");
      expect(within(chengchuanCard).getByTestId("meeting-conclusion-mtg-c7bc36c4e4522551")).toHaveTextContent(
        lang === "zh-TW"
          ? "結論：0 件提案 · 1 項交辦或審查未生效 · 已記錄異議備忘"
          : "Conclusion: 0 proposals · 1 assignment or review did not take effect · dissent recorded",
      );
      const chengchuanOthers = within(chengchuanCard).getByTestId("meeting-other-participants-mtg-c7bc36c4e4522551");
      expect(chengchuanOthers).not.toHaveTextContent("澄川｜2317 台股 Paper 學習 R2");
      expect(chengchuanOthers).toHaveTextContent(lang === "zh-TW" ? "風控官" : "Risk Officer");

      // 3. Refused rows: translated refusal outcomes, no raw codes, no invented conclusion when conclusion is null
      const refusedBudgetCard = screen.getByTestId("meeting-history-row-mtg-15084bd7f0216a88");
      expect(within(refusedBudgetCard).getByTestId("meeting-outcome-mtg-15084bd7f0216a88")).toHaveTextContent(
        lang === "zh-TW" ? "已達本週 Persona 會議次數上限" : "Weekly persona meeting budget exceeded",
      );
      expect(refusedBudgetCard).not.toHaveTextContent("weekly_persona_budget_exceeded");
      expect(refusedBudgetCard).not.toHaveTextContent("MT-1");
      expect(within(refusedBudgetCard).queryByTestId("meeting-conclusion-mtg-15084bd7f0216a88")).toBeNull();
      expect(within(refusedBudgetCard).getByTestId("meeting-operator-convened-mtg-15084bd7f0216a88")).toBeInTheDocument();

      const refusedParticipantsCard = screen.getByTestId("meeting-history-row-mtg-fd08f490b178e756");
      expect(within(refusedParticipantsCard).getByTestId("meeting-outcome-mtg-fd08f490b178e756")).toHaveTextContent(
        lang === "zh-TW"
          ? "合格參與人數不足，無法召開會議"
          : "Insufficient eligible participants to convene meeting",
      );
      expect(refusedParticipantsCard).not.toHaveTextContent("insufficient_participants");
      expect(refusedParticipantsCard).not.toHaveTextContent("MT-3");
      expect(within(refusedParticipantsCard).queryByTestId("meeting-conclusion-mtg-fd08f490b178e756")).toBeNull();
      expect(within(refusedParticipantsCard).queryByTestId("meeting-operator-convened-mtg-fd08f490b178e756")).toBeNull();

      const refusedSubjectCard = screen.getByTestId("meeting-history-row-mtg-c6fa375e0e5f7f88");
      expect(within(refusedSubjectCard).getByTestId("meeting-outcome-mtg-c6fa375e0e5f7f88")).toHaveTextContent(
        lang === "zh-TW" ? "找不到受審或目標 Persona" : "Subject persona not found",
      );
      expect(refusedSubjectCard).not.toHaveTextContent("subject_persona_not_found");
      expect(within(refusedSubjectCard).queryByTestId("meeting-conclusion-mtg-c6fa375e0e5f7f88")).toBeNull();

      if (lang === "zh-TW") {
        expect(refusedBudgetCard).not.toHaveTextContent(/\b(?:Chair|Round|Participants|last|next due)\b/);
      }
      unmount();
    }

    await i18n.changeLanguage("en-US");
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("uses the shared outcome helper for every non-REVIEW outcome and falls back to generic wording plus code for unknown outcomes on both list and detail", async () => {
    const outcomeCases = [
      {
        id: "mtg-out-proposals",
        outcome: "proposals_issued",
        zh: "已提出提案",
        en: "Proposals issued",
        conclusion: { proposal_count: 2, adopted_action_count: 1, rejected_action_count: 0, has_dissent_memo: false, convened_by_kind: "persona" },
      },
      {
        id: "mtg-out-no-hyp",
        outcome: "no_testable_hypothesis",
        zh: "未形成可驗證的假設",
        en: "No testable hypothesis",
        conclusion: { proposal_count: 0, adopted_action_count: 0, rejected_action_count: 0, has_dissent_memo: false, convened_by_kind: null },
      },
      {
        id: "mtg-out-actions",
        outcome: "actions_adopted",
        zh: "主席已採納工作",
        en: "Tasks adopted by the chair",
        conclusion: null,
      },
      {
        id: "mtg-out-retain",
        outcome: "retain_pool",
        zh: "主席決議：維持目前策略池",
        en: "Chair decision: retain current strategy pool",
        conclusion: null,
      },
    ];
    const unknownRow = {
      id: "mtg-out-unknown",
      meeting_id: "mtg-out-unknown",
      meeting_type: "MT-1",
      topic: "Weekly review",
      status: "closed",
      outcome: "future_unmapped_outcome",
      chair_persona_id: "persona-alpha",
      chair_persona_display_name: "青禾",
      participants: [{ persona_id: "persona-alpha", role: "chair", persona_display_name: "青禾" }],
      round: 2,
      closed_at: "2026-12-01T08:00:00Z",
      conclusion: null,
    };

    registerListAndCatalogue([
      ...outcomeCases.map((c) => ({
        id: c.id,
        meeting_id: c.id,
        meeting_type: "MT-1",
        topic: "Weekly review",
        status: "closed",
        outcome: c.outcome,
        chair_persona_id: "persona-alpha",
        chair_persona_display_name: "青禾",
        participants: [{ persona_id: "persona-alpha", role: "chair", persona_display_name: "青禾" }],
        round: 2,
        closed_at: "2026-12-01T08:00:00Z",
        conclusion: c.conclusion,
      })),
      unknownRow,
    ]);
    on("GET", "/bff/management/meetings/mtg-out-unknown", {
      status: "ok",
      owner: "consultation",
      data: {
        ...unknownRow,
        case_file_items: [],
        rounds: [],
        proposals: [],
        writebacks: [],
        synthesis: { proposals: [], outcome: "future_unmapped_outcome" },
      },
    });

    for (const lang of ["zh-TW", "en-US"] as const) {
      await i18n.changeLanguage(lang);
      resetSharedQueryClientForTests();
      const { unmount } = renderCenter("/management/meetings?tab=history");

      for (const c of outcomeCases) {
        const badge = await screen.findByTestId(`meeting-outcome-${c.id}`);
        expect(badge).toHaveTextContent(lang === "zh-TW" ? c.zh : c.en);
        expect(badge).not.toHaveTextContent(c.outcome);
      }

      // Adopted actions + proposals conclusion formatting & empty synthesis conclusion formatting
      expect(screen.getByTestId("meeting-conclusion-mtg-out-proposals")).toHaveTextContent(
        lang === "zh-TW"
          ? "結論：2 件提案 · 採納 1 項工作"
          : "Conclusion: 2 proposals · 1 action adopted",
      );
      expect(screen.getByTestId("meeting-conclusion-mtg-out-no-hyp")).toHaveTextContent(
        lang === "zh-TW"
          ? "結論：0 件提案 · 採納 0 項工作"
          : "Conclusion: 0 proposals · 0 actions adopted",
      );

      // Unknown outcome shows generic phrase followed by code on list
      const unknownBadge = screen.getByTestId("meeting-outcome-mtg-out-unknown");
      expect(unknownBadge).toHaveTextContent(lang === "zh-TW" ? "未分類會議結果" : "Other meeting outcome");
      expect(unknownBadge).toHaveTextContent("future_unmapped_outcome");
      unmount();

      // Unknown outcome shows generic phrase followed by code on detail via the same helper
      resetSharedQueryClientForTests();
      const detail = renderDetail("/management/meetings/mtg-out-unknown");
      const heading = await screen.findByTestId("meeting-detail-outcome");
      expect(heading).toHaveTextContent(lang === "zh-TW" ? "未分類會議結果" : "Other meeting outcome");
      expect(screen.getByTestId("meeting-detail-outcome-code")).toHaveTextContent("future_unmapped_outcome");
      detail.unmount();
    }

    await i18n.changeLanguage("en-US");
  });

  it("hides raw topics containing internal ids from list cards when topic_summary is null and keeps the raw topic only on the detail page", async () => {
    const nullSummaryNotedRow = {
      ...recordedQingheMt2Row,
      id: "mtg-null-summary-note",
      meeting_id: "mtg-null-summary-note",
      topic_summary: null,
    };
    registerListAndCatalogue([nullSummaryNotedRow, recordedQingheMt2Row]);
    on("GET", "/bff/management/meetings/mtg-b6daec0bc86b1651", {
      status: "ok",
      owner: "consultation",
      data: {
        ...recordedQingheMt2Row,
        case_file_items: [],
        rounds: [],
        proposals: [],
        writebacks: [],
        synthesis: {
          proposals: [],
          actions: [],
          rejected_actions: [{ title: "Rejected" }],
          dissent_memo_id: "mem-886f4bff7c8ea0257c1c",
          outcome: "completed_no_proposal",
        },
      },
    });

    await i18n.changeLanguage("zh-TW");
    const { unmount } = renderCenter("/management/meetings?tab=history");
    const nullSummaryCard = await screen.findByTestId("meeting-history-row-mtg-null-summary-note");
    expect(within(nullSummaryCard).queryByTestId("meeting-topic-mtg-null-summary-note")).toBeNull();
    expect(nullSummaryCard).not.toHaveTextContent("Optimisation review for");
    expect(nullSummaryCard).not.toHaveTextContent("mtg-4aa14e1dff8715bf");
    unmount();

    // Detail page shows localized heading and preserves full raw topic with operator note in Record details
    const detail = renderDetail("/management/meetings/mtg-b6daec0bc86b1651");
    const header = await screen.findByTestId("meeting-detail-header");
    expect(within(header).getByRole("heading", { level: 1 })).toHaveTextContent(
      "優化檢討（青禾｜2330 台股 Paper 學習 R3 · 4 則教訓 · 附備註）",
    );
    expect(screen.getByTestId("meeting-detail-raw-topic")).toHaveTextContent(
      "Optimisation review for persona-2448c7053e33ea48da47: lessons:4 (operator re-run after #8096 re-ask fix; prior mtg-4aa14e1dff8715bf dead-lettered)",
    );
    detail.unmount();
    await i18n.changeLanguage("en-US");
  });

  it("localizes the Rules & Budget tab labels in zh-TW without hard-coded English last:/next due: text", async () => {
    registerListAndCatalogue([recordedQingheMt2Row]);

    await i18n.changeLanguage("zh-TW");
    const { unmount } = renderCenter("/management/meetings?tab=rules");
    const rulesView = await screen.findByTestId("meetings-catalogue-view");
    expect(rulesView).toHaveTextContent("討論型會議類型與 M9 預算上限");
    expect(rulesView).toHaveTextContent("排程與各 Persona 召開頻率");
    expect(rulesView).toHaveTextContent("已記錄的召開與額度拒絕");
    const scheduleRow = screen.getByTestId("catalogue-schedule-persona-alpha-MT-1");
    expect(scheduleRow).toHaveTextContent("上次召開:");
    expect(scheduleRow).toHaveTextContent("下次預定:");
    expect(scheduleRow).toHaveTextContent("本週：1/3");
    expect(scheduleRow).not.toHaveTextContent(/\blast:\b|next due:|weekly:/i);
    expect(screen.getByTestId("catalogue-type-MT-1")).toHaveTextContent("出席規則:");
    expect(screen.getByTestId("catalogue-type-MT-1")).toHaveTextContent("週期:");
    expect(screen.getByTestId("catalogue-type-MT-1")).not.toHaveTextContent(/\b(?:Cadence|Roster|max_participants|max_rounds|weekly_limit)\b/);
    unmount();

    await i18n.changeLanguage("en-US");
    const enView = renderCenter("/management/meetings?tab=rules");
    const enScheduleRow = await screen.findByTestId("catalogue-schedule-persona-alpha-MT-1");
    expect(enScheduleRow).toHaveTextContent("Last run:");
    expect(enScheduleRow).toHaveTextContent("Next due:");
    expect(enScheduleRow).toHaveTextContent("Weekly: 1/3");
    enView.unmount();
  });
});

describe("Meeting Center cards show no raw outcome code or persona id (FE-MEETINGS-CARD-NO-RAW-CODE-OR-ID-20261202)", () => {
  // Recorded hosted shapes observed on /management/meetings?tab=history (FE 7761fc619, 2026-12-02).
  const recordedReviewCardRow = {
    id: "mtg-c7bc36c4e4522551",
    meeting_id: "mtg-c7bc36c4e4522551",
    meeting_type: "MT-2",
    topic: "Optimisation review for persona-6507750312870d03a241: lessons:5",
    status: "closed",
    outcome: "REVIEW",
    synthesis_unreadable_reason: "model_output_missing",
    operator_review: null,
    chair_persona_id: "persona-6507750312870d03a241",
    chair_persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
    chair_persona_name_missing: false,
    participants: [
      {
        persona_id: "persona-6507750312870d03a241",
        persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
        persona_name_missing: false,
        role: "chair",
        origin: "institutional",
      },
      {
        persona_id: "persona-risk-officer",
        persona_display_name: "Risk Officer",
        persona_name_missing: false,
        role: "risk_reviewer",
        origin: "institutional",
      },
    ],
    participant_count: 2,
    round: 2,
    created_at: "2026-11-30T10:09:43Z",
    closed_at: "2026-11-30T10:16:08Z",
    topic_summary: {
      kind: "optimisation_review",
      subject_persona_id: "persona-6507750312870d03a241",
      period: null,
      lesson_count: 5,
      has_note: false,
    },
    conclusion: {
      proposal_count: 0,
      adopted_action_count: 0,
      rejected_action_count: 1,
      has_dissent_memo: true,
      convened_by_kind: "persona",
    },
    href: "/management/meetings/mtg-c7bc36c4e4522551",
  };

  const recordedQingheCardRow = {
    id: "mtg-b6daec0bc86b1651",
    meeting_id: "mtg-b6daec0bc86b1651",
    meeting_type: "MT-2",
    topic: "Optimisation review for persona-2448c7053e33ea48da47: lessons:4",
    status: "closed",
    outcome: "completed_no_proposal",
    operator_review: null,
    chair_persona_id: "persona-2448c7053e33ea48da47",
    chair_persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
    chair_persona_name_missing: false,
    participants: [
      {
        persona_id: "persona-2448c7053e33ea48da47",
        persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
        persona_name_missing: false,
        role: "chair",
        origin: "institutional",
      },
      {
        persona_id: "persona-risk-officer",
        persona_display_name: "Risk Officer",
        persona_name_missing: false,
        role: "risk_reviewer",
        origin: "institutional",
      },
    ],
    participant_count: 2,
    round: 2,
    created_at: "2026-11-30T16:53:38Z",
    closed_at: "2026-11-30T16:59:39Z",
    topic_summary: {
      kind: "optimisation_review",
      subject_persona_id: "persona-2448c7053e33ea48da47",
      period: null,
      lesson_count: 4,
      has_note: true,
    },
    conclusion: {
      proposal_count: 0,
      adopted_action_count: 0,
      rejected_action_count: 1,
      has_dissent_memo: true,
      convened_by_kind: "operator",
    },
    href: "/management/meetings/mtg-b6daec0bc86b1651",
  };

  const recordedDisposedReviewRow = {
    ...recordedReviewCardRow,
    id: "mtg-2c016da5651a0dc4",
    meeting_id: "mtg-2c016da5651a0dc4",
    meeting_type: "MT-1",
    topic_summary: {
      kind: "pool_evolution_review",
      subject_persona_id: "persona-6507750312870d03a241",
      period: "2026-W47",
      lesson_count: null,
      has_note: false,
    },
    operator_review: {
      status: "reviewed",
      disposition: "closed_no_proposal",
      note: "Closed with no proposal after reading rounds.",
      reviewed_by: "op-reviewer-1",
      reviewed_at: "2026-11-21T14:40:00Z",
      cause: "unknown",
    },
    href: "/management/meetings/mtg-2c016da5651a0dc4",
  };

  const unknownOutcomeRow = {
    ...recordedQingheCardRow,
    id: "mtg-unknown-outcome-01",
    meeting_id: "mtg-unknown-outcome-01",
    outcome: "future_unmapped_outcome",
    href: "/management/meetings/mtg-unknown-outcome-01",
  };

  it("renders recorded REVIEW, disposed REVIEW, known non-REVIEW, and unknown outcome cards with no raw REVIEW code and no persona- id in zh-TW and en-US", async () => {
    on("GET", "/bff/management/meetings", {
      status: "ok",
      owner: "consultation",
      data: {
        items: [
          recordedReviewCardRow,
          recordedQingheCardRow,
          recordedDisposedReviewRow,
          unknownOutcomeRow,
        ],
      },
    });
    on("GET", "/bff/management/meetings/proposals", { status: "ok", owner: "consultation", data: { items: [] } });
    on("GET", "/bff/management/meetings/catalogue", recordedCatalogueResponse);

    for (const lang of ["zh-TW", "en-US"] as const) {
      await i18n.changeLanguage(lang);
      resetSharedQueryClientForTests();
      const { unmount } = renderCenter("/management/meetings?tab=history");

      // 1. Waiting REVIEW card (澄川 + 風控官)
      const reviewCard = await screen.findByTestId("meeting-history-row-mtg-c7bc36c4e4522551");
      const reviewOutcome = within(reviewCard).getByTestId("meeting-outcome-mtg-c7bc36c4e4522551");
      expect(reviewOutcome).toHaveTextContent(
        lang === "zh-TW"
          ? "結論無法讀取，待操作員處置"
          : "Chair conclusion unreadable; awaiting operator disposition",
      );
      expect(reviewOutcome).toHaveAttribute("data-review-state", "awaiting_disposition");
      expect(reviewOutcome.textContent).not.toContain("REVIEW");
      expect(reviewCard.textContent).not.toContain("REVIEW");
      expect(reviewCard.textContent).not.toMatch(/persona-/i);
      expect(
        within(reviewCard).getByTestId("meeting-chair-mtg-c7bc36c4e4522551-primary"),
      ).toHaveTextContent("澄川｜2317 台股 Paper 學習 R2");
      expect(within(reviewCard).queryByTestId("meeting-chair-mtg-c7bc36c4e4522551-id")).toBeNull();
      expect(
        within(reviewCard).getByTestId(
          "meeting-row-mtg-c7bc36c4e4522551-participant-persona-risk-officer-primary",
        ),
      ).toHaveTextContent(lang === "zh-TW" ? "風控官" : "Risk Officer");
      expect(
        within(reviewCard).queryByTestId(
          "meeting-row-mtg-c7bc36c4e4522551-participant-persona-risk-officer-id",
        ),
      ).toBeNull();

      // 2. Disposed REVIEW card shows only disposed wording, no REVIEW code, no persona- id
      const disposedCard = screen.getByTestId("meeting-history-row-mtg-2c016da5651a0dc4");
      const disposedOutcome = within(disposedCard).getByTestId("meeting-outcome-mtg-2c016da5651a0dc4");
      expect(disposedOutcome).toHaveTextContent(
        lang === "zh-TW"
          ? "審畢無提案（2026-11-21T14:40:00Z）"
          : "Reviewed and closed with no proposal (2026-11-21T14:40:00Z)",
      );
      expect(disposedOutcome).toHaveAttribute("data-review-state", "disposed");
      expect(disposedCard.textContent).not.toContain("REVIEW");
      expect(disposedCard.textContent).not.toMatch(/persona-/i);

      // 3. Known non-REVIEW card (青禾 + 風控官): no raw outcome code and no persona- id
      const qingheCard = screen.getByTestId("meeting-history-row-mtg-b6daec0bc86b1651");
      expect(within(qingheCard).getByTestId("meeting-outcome-mtg-b6daec0bc86b1651")).toHaveTextContent(
        lang === "zh-TW" ? "已結束，未提出提案" : "Completed without a proposal",
      );
      expect(qingheCard.textContent).not.toContain("completed_no_proposal");
      expect(qingheCard.textContent).not.toMatch(/persona-/i);
      expect(
        within(qingheCard).getByTestId("meeting-chair-mtg-b6daec0bc86b1651-primary"),
      ).toHaveTextContent("青禾｜2330 台股 Paper 學習 R3");
      expect(
        within(qingheCard).getByTestId(
          "meeting-row-mtg-b6daec0bc86b1651-participant-persona-risk-officer-primary",
        ),
      ).toHaveTextContent(lang === "zh-TW" ? "風控官" : "Risk Officer");

      // 4. Unknown outcome keeps generic phrase followed by raw code, still no persona- id
      const unknownCard = screen.getByTestId("meeting-history-row-mtg-unknown-outcome-01");
      const unknownBadge = within(unknownCard).getByTestId("meeting-outcome-mtg-unknown-outcome-01");
      expect(unknownBadge).toHaveTextContent(lang === "zh-TW" ? "未分類會議結果" : "Other meeting outcome");
      expect(unknownBadge).toHaveTextContent("future_unmapped_outcome");
      expect(unknownCard.textContent).not.toMatch(/persona-/i);

      unmount();
    }

    await i18n.changeLanguage("en-US");
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("hides persona ids across all four Meeting Center tabs while keeping missing-name fallbacks, strategy ids, and MeetingDetailPage unchanged", async () => {
    const upcomingWithStrategyAndMissing = {
      id: "mtg-open-mixed-01",
      meeting_id: "mtg-open-mixed-01",
      meeting_type: "MT-1",
      topic: "Weekly pool evolution review",
      status: "open",
      outcome: "IN_PROGRESS",
      chair_persona_id: "persona-2448c7053e33ea48da47",
      chair_persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
      chair_persona_name_missing: false,
      strategy_id: "strategy-2330-core",
      strategy_display_name: "2330 Core Momentum",
      strategy_name_missing: false,
      participants: [
        {
          persona_id: "persona-2448c7053e33ea48da47",
          persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
          persona_name_missing: false,
          role: "chair",
        },
        {
          persona_id: "persona-risk-officer",
          persona_display_name: "Risk Officer",
          persona_name_missing: false,
          role: "risk_reviewer",
        },
        {
          persona_id: "persona-unnamed-99",
          persona_display_name: null,
          persona_name_missing: true,
          role: "participant",
        },
      ],
      participant_count: 3,
      round: 1,
      created_at: "2026-12-01T10:00:00Z",
      href: "/management/meetings/mtg-open-mixed-01",
    };

    on("GET", "/bff/management/meetings", {
      status: "ok",
      owner: "consultation",
      data: {
        items: [upcomingWithStrategyAndMissing, recordedReviewCardRow],
      },
    });
    on("GET", "/bff/management/meetings/proposals", {
      status: "ok",
      owner: "consultation",
      data: {
        items: [
          {
            proposal_id: "prop-named-01",
            meeting_id: "mtg-open-mixed-01",
            kind: "research_demand",
            sponsor_persona_id: "persona-2448c7053e33ea48da47",
            sponsor_persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
            sponsor_persona_name_missing: false,
            strategy_id: "strategy-2330-core",
            strategy_display_name: "2330 Core Momentum",
            strategy_name_missing: false,
            downstream: { target: "research_demand", id: "rd-201", status: "pending" },
          },
          {
            proposal_id: "prop-unnamed-02",
            meeting_id: "mtg-open-mixed-01",
            kind: "research_demand",
            sponsor_persona_id: "persona-unnamed-99",
            sponsor_persona_display_name: null,
            sponsor_persona_name_missing: true,
            downstream: { target: "research_demand", id: "rd-202", status: "pending" },
          },
        ],
      },
    });
    on("GET", "/bff/management/meetings/catalogue", {
      status: "ok",
      owner: "consultation",
      data: {
        types: recordedCatalogueResponse.data.types,
        schedule: [
          {
            persona_id: "persona-2448c7053e33ea48da47",
            persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
            persona_name_missing: false,
            meeting_type: "MT-1",
            last_run_at: "2026-11-26T10:09:00Z",
            next_due_at: "2026-12-03T10:09:00Z",
            weekly_count: 1,
            weekly_limit: 3,
          },
          {
            persona_id: "persona-unnamed-99",
            persona_display_name: null,
            persona_name_missing: true,
            meeting_type: "MT-2",
            last_run_at: null,
            next_due_at: null,
            weekly_count: 0,
            weekly_limit: 3,
          },
        ],
        refusals: [
          {
            persona_id: "persona-6507750312870d03a241",
            persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
            persona_name_missing: false,
            meeting_type: "MT-3",
            reason: "insufficient_participants",
            at: "2026-11-23T10:02:00Z",
          },
          {
            persona_id: "persona-unnamed-99",
            persona_display_name: null,
            persona_name_missing: true,
            meeting_type: "MT-1",
            reason: "weekly_persona_budget_exceeded",
            at: "2026-11-24T10:02:00Z",
          },
        ],
      },
    });
    on("GET", "/bff/management/meetings/mtg-c7bc36c4e4522551", {
      status: "ok",
      owner: "consultation",
      data: {
        ...recordedReviewCardRow,
        case_file_items: [],
        rounds: [],
        proposals: [],
        writebacks: [],
        synthesis: { proposals: [], outcome: "REVIEW", unreadable_reason: "model_output_missing" },
      },
    });

    for (const lang of ["zh-TW", "en-US"] as const) {
      await i18n.changeLanguage(lang);
      const missingLabel = lang === "zh-TW" ? "名稱未登記" : "Name missing";

      // 1. Upcoming tab: named chair & risk officer omit persona ids; strategy keeps id; unnamed keeps fallback
      resetSharedQueryClientForTests();
      const upcoming = renderCenter("/management/meetings?tab=upcoming");
      const openCard = await screen.findByTestId("meeting-row-mtg-open-mixed-01");
      expect(within(openCard).getByTestId("meeting-chair-mtg-open-mixed-01-primary")).toHaveTextContent(
        "青禾｜2330 台股 Paper 學習 R3",
      );
      expect(within(openCard).queryByTestId("meeting-chair-mtg-open-mixed-01-id")).toBeNull();
      expect(openCard.textContent).not.toContain("persona-2448c7053e33ea48da47");
      expect(openCard.textContent).not.toContain("persona-risk-officer");
      expect(within(openCard).getByTestId("meeting-strategy-mtg-open-mixed-01-primary")).toHaveTextContent(
        "2330 Core Momentum",
      );
      expect(within(openCard).getByTestId("meeting-strategy-mtg-open-mixed-01-id")).toHaveTextContent(
        "(strategy-2330-core)",
      );
      expect(
        within(openCard).getByTestId(
          "meeting-row-mtg-open-mixed-01-participant-persona-unnamed-99-primary",
        ),
      ).toHaveTextContent("persona-unnamed-99");
      expect(
        within(openCard).getByTestId(
          "meeting-row-mtg-open-mixed-01-participant-persona-unnamed-99-name-missing",
        ),
      ).toHaveTextContent(missingLabel);
      upcoming.unmount();

      // 2. Proposals tab: named sponsor omits persona id; strategy keeps id; unnamed sponsor keeps fallback
      resetSharedQueryClientForTests();
      const proposals = renderCenter("/management/meetings?tab=proposals");
      const namedProp = await screen.findByTestId("meeting-proposal-row-prop-named-01");
      expect(within(namedProp).getByTestId("proposal-sponsor-prop-named-01-primary")).toHaveTextContent(
        "青禾｜2330 台股 Paper 學習 R3",
      );
      expect(within(namedProp).queryByTestId("proposal-sponsor-prop-named-01-id")).toBeNull();
      expect(namedProp.textContent).not.toMatch(/persona-/i);
      expect(within(namedProp).getByTestId("proposal-strategy-prop-named-01-id")).toHaveTextContent(
        "(strategy-2330-core)",
      );

      const unnamedProp = screen.getByTestId("meeting-proposal-row-prop-unnamed-02");
      expect(within(unnamedProp).getByTestId("proposal-sponsor-prop-unnamed-02-primary")).toHaveTextContent(
        "persona-unnamed-99",
      );
      expect(
        within(unnamedProp).getByTestId("proposal-sponsor-prop-unnamed-02-name-missing"),
      ).toHaveTextContent(missingLabel);
      proposals.unmount();

      // 3. Rules tab: named schedule & refusal rows omit persona ids (kept in data-testid); unnamed rows keep fallback
      resetSharedQueryClientForTests();
      const rules = renderCenter("/management/meetings?tab=rules");
      const namedSchedule = await screen.findByTestId(
        "catalogue-schedule-persona-2448c7053e33ea48da47-MT-1",
      );
      expect(
        within(namedSchedule).getByTestId(
          "catalogue-schedule-persona-persona-2448c7053e33ea48da47-MT-1-primary",
        ),
      ).toHaveTextContent("青禾｜2330 台股 Paper 學習 R3");
      expect(namedSchedule.textContent).not.toMatch(/persona-/i);

      const unnamedSchedule = screen.getByTestId("catalogue-schedule-persona-unnamed-99-MT-2");
      expect(
        within(unnamedSchedule).getByTestId("catalogue-schedule-persona-persona-unnamed-99-MT-2-primary"),
      ).toHaveTextContent("persona-unnamed-99");
      expect(
        within(unnamedSchedule).getByTestId(
          "catalogue-schedule-persona-persona-unnamed-99-MT-2-name-missing",
        ),
      ).toHaveTextContent(missingLabel);

      const namedRefusal = screen.getByTestId("catalogue-refusal-MT-3-0");
      expect(
        within(namedRefusal).getByTestId("catalogue-refusal-persona-MT-3-0-primary"),
      ).toHaveTextContent("澄川｜2317 台股 Paper 學習 R2");
      expect(namedRefusal.textContent).not.toMatch(/persona-/i);

      const unnamedRefusal = screen.getByTestId("catalogue-refusal-MT-1-1");
      expect(
        within(unnamedRefusal).getByTestId("catalogue-refusal-persona-MT-1-1-primary"),
      ).toHaveTextContent("persona-unnamed-99");
      expect(
        within(unnamedRefusal).getByTestId("catalogue-refusal-persona-MT-1-1-name-missing"),
      ).toHaveTextContent(missingLabel);
      rules.unmount();

      // 4. MeetingDetailPage keeps REVIEW outcome code unchanged while hiding named persona IDs
      // (Operator decision 2026-12-02 08:3xZ, FE-MEETING-DETAIL-NO-PERSONA-ID-20261202)
      resetSharedQueryClientForTests();
      const detail = renderDetail("/management/meetings/mtg-c7bc36c4e4522551");
      expect(await screen.findByTestId("meeting-detail-outcome-code")).toHaveTextContent("REVIEW");
      expect(screen.getByTestId("meeting-detail-chair-primary")).toHaveTextContent(
        "澄川｜2317 台股 Paper 學習 R2",
      );
      expect(screen.queryByTestId("meeting-detail-chair-id")).toBeNull();
      detail.unmount();
    }

    await i18n.changeLanguage("en-US");
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });
});

describe("FE-MEETING-DETAIL-NO-PERSONA-ID-20261202: MeetingDetailPage persona names", () => {
  // Exact recorded BFF detail payloads from hosted dev (2026-12-02):
  // ~/claude-evidence/meetings-center-20261201/mtg-c7bc_detail_2086a3aa7.json
  // ~/claude-evidence/meetings-center-20261201/mtg-b6da_detail_2086a3aa7.json
  const recordedMtgC7bcDetail = {
    status: "closed",
    source: "consultation",
    id: "mtg-c7bc36c4e4522551",
    meeting_id: "mtg-c7bc36c4e4522551",
    meeting_type: "MT-2",
    topic: "Optimisation review for persona-6507750312870d03a241: lessons:5",
    topic_summary: {
      kind: "optimisation_review",
      subject_persona_id: "persona-6507750312870d03a241",
      period: null,
      lesson_count: 5,
      has_note: false,
    },
    conclusion: {
      proposal_count: 0,
      adopted_action_count: 0,
      rejected_action_count: 1,
      has_dissent_memo: true,
      convened_by_kind: "persona",
    },
    execution_state: {
      status: "completed",
      attempt_count: 1,
      max_attempts: 3,
      last_error: null,
      updated_at: "2026-11-30T10:16:08.833365+00:00",
    },
    effective_status: "closed",
    outcome: "REVIEW",
    synthesis_unreadable_reason: "model_output_missing",
    unreadable_reason: "model_output_missing",
    operator_review: null,
    evidence_refs: [
      "facts:strategy_pool:persona-6507750312870d03a241@10",
      "facts:registry_entry:artifact-persona-paper-039ad01f8bcd2b4aa466",
      "facts:member_virtual_book:artifact-persona-paper-039ad01f8bcd2b4aa466",
      "meeting_action:rt-action-ac71eba28b4007b1941a4c4adceab910",
      "pmem-eff5e8a9-5bf9-5463-b032-b047640b977c",
    ],
    chair_persona_id: "persona-6507750312870d03a241",
    chair_persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
    convened_by: {
      id: "persona-6507750312870d03a241",
      kind: "persona",
    },
    subject_ref: "persona:persona-6507750312870d03a241",
    participants: [
      {
        persona_id: "persona-6507750312870d03a241",
        role: "chair",
        origin: "institutional",
        style: "daily_learning_paper_momentum",
        trading: true,
        can_sponsor: true,
        servant: false,
        persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
      },
      {
        persona_id: "persona-risk-officer",
        role: "risk_reviewer",
        origin: "institutional",
        style: "risk_governance",
        trading: false,
        can_sponsor: false,
        servant: false,
        persona_display_name: "Risk Officer",
      },
    ],
    agenda: [
      "Review previous work against its acceptance criterion (including pending owner pages)",
      "Optimisation review for persona-6507750312870d03a241: lessons:5",
    ],
    case_file_items: [
      {
        excerpt:
          '{"pool_version":10,"members":[{"artifact_ref":"artifact-persona-paper-039ad01f8bcd2b4aa466","stage":"active","risk_weight":1.0}],"pool_health":{"status":"unavailable","unavailable_reason":"health_inputs_unknown; virtual_book_high_water_history_missing; health_window_missing_or_invalid"},"change_reason":"paper pool reweight: refused; virtual_book_high_water_history_missing"}',
        group: "facts",
        item_id: "facts:strategy_pool:persona-6507750312870d03a241@10",
        kind: "strategy_pool",
        source_id: "persona-6507750312870d03a241@10",
        source_owner: "persona",
      },
      {
        excerpt:
          '{"strategy_id":"strategy-persona-039ad01f8bcd2b4aa466","strategy_family":"close_to_close_momentum","approved_scope":"paper","artifact_state":"approved"}',
        group: "facts",
        item_id: "facts:registry_entry:artifact-persona-paper-039ad01f8bcd2b4aa466",
        kind: "registry_entry",
        source_id: "artifact-persona-paper-039ad01f8bcd2b4aa466",
        source_owner: "registry",
      },
      {
        excerpt:
          '{"admitted_at":null,"aggregation":"equal_notional_per_underlying","artifact_id":"artifact-persona-paper-039ad01f8bcd2b4aa466","baseline":{"baseline_key":"tenant-dev/persona-6507750312870d03a241/artifact-persona-paper-039ad01f8bcd2b4aa466/sha256:f2fd6496","reason":"backtest_run_missing","status":"no_approve"}}',
        group: "facts",
        item_id: "facts:member_virtual_book:artifact-persona-paper-039ad01f8bcd2b4aa466",
        kind: "member_virtual_book",
        source_id: "artifact-persona-paper-039ad01f8bcd2b4aa466",
        source_owner: "telemetry",
      },
      {
        excerpt:
          '{"state": "open", "owner": "persona-6507750312870d03a241", "deliverable": "One read-only research_note for artifact-persona-paper-039ad01f8bcd2b4aa466 covering the baseline lookup, pool version 6 health, and availability of evaluation matched to the registered strategy. Make no state changes."}',
        item_id: "meeting_action:rt-action-ac71eba28b4007b1941a4c4adceab910",
        relevance_scope: "committee",
        source_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
        source_owner: "research",
      },
    ],
    private_items_withheld: 0,
    rounds: [
      {
        round: 1,
        positions: [
          {
            accepted: [],
            changed: false,
            citations: [
              "facts:strategy_pool:persona-6507750312870d03a241@10",
              "facts:registry_entry:artifact-persona-paper-039ad01f8bcd2b4aa466",
              "facts:member_virtual_book:artifact-persona-paper-039ad01f8bcd2b4aa466",
              "meeting_action:rt-action-ac71eba28b4007b1941a4c4adceab910",
              "pmem-eff5e8a9-5bf9-5463-b032-b047640b977c",
            ],
            confidence: 0.82,
            disputed: [],
            label: "request_more_research",
            persona_id: "persona-6507750312870d03a241",
            revealed_persona_id: "persona-6507750312870d03a241",
            persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
            role: "chair",
            stance:
              "Unchanged position: do not recommend any optimisation or signal tuning. Pool health is unavailable.",
            summary:
              "My position is unchanged: the paper pool for persona-6507750312870d03a241 cannot be declared healthy and no signal tuning should be recommended. The prior read-only research_note action rt-action-ac71eba28b4007b1941a4c4adceab910 remains open with no submitted evidence.",
          },
          {
            accepted: [],
            changed: false,
            citations: [
              "facts:strategy_pool:persona-6507750312870d03a241@10",
              "facts:registry_entry:artifact-persona-paper-039ad01f8bcd2b4aa466",
            ],
            confidence: 0.82,
            disputed: [],
            label: "hold_pending_research",
            persona_id: "persona-risk-officer",
            revealed_persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
            stance:
              "Keep the recorded paper weight (1.0) and parameters for artifact-persona-paper-039ad01f8bcd2b4aa466 unchanged.",
            summary:
              "Pool health is unavailable so no optimization or reweight is justified.",
          },
        ],
      },
      {
        round: 2,
        positions: [
          {
            accepted: ["Keep the recorded paper weight (1.0) and parameters unchanged pending research."],
            changed: false,
            citations: ["facts:strategy_pool:persona-6507750312870d03a241@10"],
            confidence: 0.82,
            disputed: [],
            label: "role:chair|style:daily_learning_paper_momentum#1",
            persona_id: "persona-6507750312870d03a241",
            revealed_persona_id: "persona-6507750312870d03a241",
            persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
            role: "chair",
            stance: "Unchanged. Recommend request_more_research.",
            summary:
              "Position unchanged: do not recommend any optimisation or signal tuning for artifact-persona-paper-039ad01f8bcd2b4aa466.",
          },
          {
            accepted: ["Chair (round 1): do not recommend any optimisation or signal tuning."],
            changed: false,
            citations: ["facts:strategy_pool:persona-6507750312870d03a241@10"],
            confidence: 0.84,
            disputed: [],
            label: "role:risk_reviewer|style:risk_governance#2",
            persona_id: "persona-risk-officer",
            revealed_persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
            stance:
              "Keep the recorded paper weight (1.0) and parameters for artifact-persona-paper-039ad01f8bcd2b4aa466 unchanged.",
            summary:
              "Risk position unchanged: hold the recorded paper weight (1.0) and parameters for artifact-persona-paper-039ad01f8bcd2b4aa466.",
          },
        ],
      },
    ],
    label_reveal: {
      request_more_research: "persona-6507750312870d03a241",
      hold_pending_research: "persona-risk-officer",
      "role:chair|style:daily_learning_paper_momentum#1": "persona-6507750312870d03a241",
      "role:risk_reviewer|style:risk_governance#2": "persona-risk-officer",
    },
    anonymised_labels_revealed: true,
    synthesis: {
      action_reviews: [],
      actions: [],
      dissent_memo_id: "mem-1be2bb410d49c8a82126",
      no_action_reason:
        "The prior read-only diagnostic action rt-action-ac71eba28b4007b1941a4c4adceab910 is already open and unsubmitted on its original ticket.",
      outcome: "REVIEW",
      proposals: [],
      summary:
        "Synthesis empty or unreadable (model_output_missing); recorded as REVIEW with no proposal.",
      tally: {
        binding: false,
        by_stance: {
          "Keep the recorded paper weight (1.0) and parameters for artifact-persona-paper-039ad01f8bcd2b4aa466 unchanged.": 1,
        },
      },
      unreadable_reason: "model_output_missing",
      cause: "model_output_missing",
    },
    prior_actions: [
      {
        acceptance_criterion:
          "Record the exact baseline key and digest, as-of telemetry and registry record references, and replay result.",
        action_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
        assignee: "persona-6507750312870d03a241",
        assignee_kind: "persona",
        deliverable:
          "One read-only research_note for artifact-persona-paper-039ad01f8bcd2b4aa466 covering the baseline lookup, pool version 6 health, and availability of evaluation matched to the registered strategy. Make no state changes.",
        downstream: {
          href: "/api/v1/research/tickets/rt-action-ac71eba28b4007b1941a4c4adceab910",
          id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
          target: "research_tickets",
        },
        due_at: null,
        evidence_available: false,
        evidence_refs: [],
        meeting_id: "mtg-e585f6a827ede4d4",
        next_review: "Next MT-2 optimisation review for persona-6507750312870d03a241",
        overdue: false,
        owner: "persona-6507750312870d03a241",
        required_actor: "persona-6507750312870d03a241",
        revision: 0,
        state: "open",
        ticket_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
        live_owner_status: {
          status: "ok",
          ticket: {
            action_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
            ticket_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
            owner: "persona-6507750312870d03a241",
            assignee: "persona-6507750312870d03a241",
            assignee_kind: "persona",
            next_review: "Next MT-2 optimisation review for persona-6507750312870d03a241",
            state: "open",
            required_actor: "persona-6507750312870d03a241",
          },
        },
      },
    ],
    participant_capabilities: [
      {
        allowed_deliverables: ["research_note"],
        can_be_assigned: true,
        can_receive_persona_action: true,
        denial_reasons: [],
        persona_id: "persona-6507750312870d03a241",
        reason: "owner_access_and_daily_workflow_verified",
        status: "allowed",
      },
      {
        allowed_deliverables: [],
        can_be_assigned: false,
        can_receive_persona_action: false,
        denial_reasons: ["persona_not_enrolled_for_daily_execution"],
        persona_id: "persona-risk-officer",
        reason: "persona_not_enrolled_for_daily_execution",
        status: "advisory_only",
      },
    ],
    action_read: { status: "ok", pages: {} },
    proposals: [],
    writebacks: [
      {
        entry_id: "pmem-2491fd0a-6be2-5496-bc07-4c04c13bf44e",
        persona_id: "persona-6507750312870d03a241",
      },
      {
        entry_id: "pmem-1533c7f4-2895-55f3-b90a-b42a9fefebb1",
        persona_id: "persona-risk-officer",
      },
    ],
    usage: { calls: 5, participants: 2, rounds: 2 },
    created_at: "2026-11-30T10:09:43Z",
    closed_at: "2026-11-30T10:16:08Z",
  };

  const recordedMtgB6daDetail = {
    status: "closed",
    source: "consultation",
    id: "mtg-b6daec0bc86b1651",
    meeting_id: "mtg-b6daec0bc86b1651",
    meeting_type: "MT-2",
    topic:
      "Optimisation review for persona-2448c7053e33ea48da47: lessons:4 (operator re-run after #8096 re-ask fix; prior mtg-4aa14e1dff8715bf dead-lettered)",
    topic_summary: {
      kind: "optimisation_review",
      subject_persona_id: "persona-2448c7053e33ea48da47",
      period: null,
      lesson_count: 4,
      has_note: true,
    },
    conclusion: {
      proposal_count: 0,
      adopted_action_count: 0,
      rejected_action_count: 1,
      has_dissent_memo: true,
      convened_by_kind: "operator",
    },
    execution_state: {
      status: "completed",
      attempt_count: 1,
      max_attempts: 3,
      last_error: null,
      updated_at: "2026-11-30T16:59:40.395935+00:00",
    },
    effective_status: "closed",
    outcome: "completed_no_proposal",
    synthesis_unreadable_reason: null,
    unreadable_reason: null,
    operator_review: null,
    chair_persona_id: "persona-2448c7053e33ea48da47",
    chair_persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
    convened_by: {
      id: "pantheon-dev-admin-test",
      kind: "operator",
    },
    participants: [
      {
        persona_id: "persona-2448c7053e33ea48da47",
        role: "chair",
        origin: "institutional",
        style: "daily_learning_paper_momentum",
        persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
      },
      {
        persona_id: "persona-risk-officer",
        role: "risk_reviewer",
        origin: "institutional",
        style: "risk_governance",
        persona_display_name: "Risk Officer",
      },
    ],
    agenda: [
      "Review previous work against its acceptance criterion (including pending owner pages)",
      "Optimisation review for persona-2448c7053e33ea48da47: lessons:4 (operator re-run after #8096 re-ask fix; prior mtg-4aa14e1dff8715bf dead-lettered)",
    ],
    case_file_items: [
      {
        excerpt:
          '{"pool_version":11,"members":[{"artifact_ref":"artifact-persona-paper-06d4775a9b6a8f63b311","stage":"active","risk_weight":1.0}]}',
        group: "facts",
        item_id: "facts:strategy_pool:persona-2448c7053e33ea48da47@11",
        kind: "strategy_pool",
        source_id: "persona-2448c7053e33ea48da47@11",
        source_owner: "persona",
      },
      {
        excerpt:
          '{"ref":"facts:strategy_pool:persona-2448c7053e33ea48da47@11","status":"unavailable"}',
        group: "facts",
        item_id: "facts:registry_entry:facts:strategy_pool:persona-2448c7053e33ea48da47@11",
        kind: "registry_entry",
        source_id: "facts:strategy_pool:persona-2448c7053e33ea48da47@11",
        source_owner: "registry",
        status: "unavailable",
        unavailable_reason:
          "http_404:Registry entry not found: facts:strategy_pool:persona-2448c7053e33ea48da47@11",
      },
    ],
    private_items_withheld: 0,
    rounds: [
      {
        round: 1,
        positions: [
          {
            accepted: [],
            changed: false,
            citations: ["facts:strategy_pool:persona-2448c7053e33ea48da47@11"],
            confidence: 0.72,
            disputed: [],
            label: "request_more_research",
            persona_id: "persona-2448c7053e33ea48da47",
            revealed_persona_id: "persona-2448c7053e33ea48da47",
            persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
            role: "chair",
            stance: "request_more_research: Defer all reweighting, parameter changes, and scope expansion.",
            summary:
              "The MT-2 optimisation review for the single-member MT-2 paper pool cannot proceed to any reweight.",
          },
          {
            accepted: [],
            changed: false,
            citations: ["facts:strategy_pool:persona-2448c7053e33ea48da47@11"],
            confidence: 0.82,
            disputed: [],
            label: "request_more_research",
            persona_id: "persona-risk-officer",
            revealed_persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
            stance:
              "Keep the recorded paper weight (1.0) and parameters for artifact-persona-paper-06d4775a9b6a8f63b311 unchanged and approve no optimisation or reweight.",
            summary:
              "Risk review recommends no optimisation or reweight for persona-2448c7053e33ea48da47: pool health is unavailable, the strategy_pool registry entry and member artifact/virtual-book all return 404, and no evaluation evidence is retrievable.",
          },
        ],
      },
      {
        round: 2,
        positions: [
          {
            accepted: ["risk_reviewer: keep recorded paper weight (1.0) and parameters unchanged"],
            changed: false,
            citations: ["facts:strategy_pool:persona-2448c7053e33ea48da47@11"],
            confidence: 0.74,
            disputed: [],
            label: "role:chair|style:daily_learning_paper_momentum#1",
            persona_id: "persona-2448c7053e33ea48da47",
            revealed_persona_id: "persona-2448c7053e33ea48da47",
            persona_display_name: "青禾｜2330 台股 Paper 學習 R3",
            role: "chair",
            stance:
              "request_more_research: Defer all reweighting for artifact-persona-paper-06d4775a9b6a8f63b311.",
            summary: "Round-2 chair position unchanged: defer all reweighting.",
          },
          {
            accepted: ["I accept the chair's round-1 position."],
            changed: false,
            citations: ["facts:strategy_pool:persona-2448c7053e33ea48da47@11"],
            confidence: 0.82,
            disputed: [],
            label: "role:risk_reviewer|style:risk_governance#2",
            persona_id: "persona-risk-officer",
            revealed_persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
            stance:
              "Keep the recorded paper weight (1.0) and parameters for artifact-persona-paper-06d4775a9b6a8f63b311 unchanged.",
            summary:
              "I maintain: keep the recorded paper weight (1.0) and parameters for artifact-persona-paper-06d4775a9b6a8f63b311 unchanged.",
          },
        ],
      },
    ],
    label_reveal: {
      request_more_research: "persona-risk-officer",
      "role:chair|style:daily_learning_paper_momentum#1": "persona-2448c7053e33ea48da47",
      "role:risk_reviewer|style:risk_governance#2": "persona-risk-officer",
    },
    anonymised_labels_revealed: true,
    synthesis: {
      action_reviews: [],
      actions: [],
      dissent_memo_id: "mem-886f4bff7c8ea0257c1c",
      no_action_reason:
        "MT-2 optimisation review of the single-member MT-2 paper pool (artifact-persona-paper-06d4775a9b6a8f63b311, recorded weight 1.0) cannot proceed.",
      outcome: "completed_no_proposal",
      proposals: [],
      summary:
        "MT-2 optimisation review of the single-member MT-2 paper pool (artifact-persona-paper-06d4775a9b6a8f63b311, recorded weight 1.0) cannot proceed.",
      tally: {
        binding: false,
        by_stance: {
          "Keep the recorded paper weight (1.0) and parameters for artifact-persona-paper-06d4775a9b6a8f63b311 unchanged.": 1,
        },
      },
    },
    prior_actions: [],
    participant_capabilities: [
      {
        allowed_deliverables: ["research_note"],
        can_be_assigned: true,
        can_receive_persona_action: true,
        denial_reasons: [],
        persona_id: "persona-2448c7053e33ea48da47",
        reason: "owner_access_and_daily_workflow_verified",
        status: "allowed",
      },
      {
        allowed_deliverables: [],
        can_be_assigned: false,
        can_receive_persona_action: false,
        denial_reasons: ["persona_not_enrolled_for_daily_execution"],
        persona_id: "persona-risk-officer",
        reason: "persona_not_enrolled_for_daily_execution",
        status: "advisory_only",
      },
    ],
    action_read: { status: "unavailable", reason: "stable_series_unavailable", pages: {} },
    proposals: [],
    writebacks: [
      {
        entry_id: "pmem-802c1227-225f-58b3-a968-669c5fc63757",
        persona_id: "persona-2448c7053e33ea48da47",
      },
      {
        entry_id: "pmem-063c86cc-1283-5d88-9382-e3bc979f56da",
        persona_id: "persona-risk-officer",
      },
    ],
    usage: { calls: 5, participants: 2, rounds: 2 },
    created_at: "2026-11-30T16:53:38Z",
    closed_at: "2026-11-30T16:59:39Z",
  };

  /**
   * Collect visible text outside the three raw disclosures (技術明細／原始值,
   * 來源細節, 原始議題).
   */
  function visibleTextOutsideRawDisclosures(root: HTMLElement): string {
    const clone = root.cloneNode(true) as HTMLElement;
    const rawSelectors = [
      '[data-testid="meeting-action-technical"]',
      '[data-testid^="meeting-capability-technical-"]',
      '[data-testid^="case-file-source-details-"]',
      '[data-testid="meeting-detail-raw-topic"]',
    ];
    for (const sel of rawSelectors) {
      clone.querySelectorAll(sel).forEach((el) => el.remove());
    }
    return clone.textContent ?? "";
  }

  const BARE_PERSONA_ID_PATTERN = /(?:^|[^a-z0-9_-])persona-[a-z0-9-]+/gi;

  it("renders recorded mtg-c7bc36c4e4522551 and mtg-b6daec0bc86b1651 in zh-TW and en-US with every disclosure open and zero named persona ids outside the three raw disclosures", async () => {
    const snapshotC7bc = JSON.stringify(recordedMtgC7bcDetail);
    const snapshotB6da = JSON.stringify(recordedMtgB6daDetail);

    on("GET", "/bff/management/meetings/mtg-c7bc36c4e4522551", {
      status: "ok",
      owner: "consultation",
      data: recordedMtgC7bcDetail,
    });
    on("GET", "/bff/management/meetings/mtg-b6daec0bc86b1651", {
      status: "ok",
      owner: "consultation",
      data: recordedMtgB6daDetail,
    });

    for (const lang of ["zh-TW", "en-US"] as const) {
      await i18n.changeLanguage(lang);
      const riskLabel = lang === "zh-TW" ? "風控官" : "Risk Officer";
      const operatorLabel = lang === "zh-TW" ? "操作員" : "Operator";

      // 1. Recorded mtg-c7bc36c4e4522551 (persona-convened, REVIEW, prior action with next_review)
      resetSharedQueryClientForTests();
      const c7bc = renderDetail("/management/meetings/mtg-c7bc36c4e4522551");
      await screen.findByTestId("meeting-detail-page");
      fireEvent.click(screen.getByTestId("meeting-label-reveal-toggle"));
      c7bc.container.querySelectorAll("details").forEach((d) => {
        d.open = true;
      });

      // Default view: REVIEW code unchanged, next_review and position prose use persona display names
      expect(screen.getByTestId("meeting-detail-outcome-code")).toHaveTextContent("REVIEW");
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(
        "澄川｜2317 台股 Paper 學習 R2",
      );
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(
        "澄川｜2317 台股 Paper 學習 R2",
      );
      expect(
        screen.getByTestId("meeting-action-rt-action-ac71eba28b4007b1941a4c4adceab910"),
      ).toHaveTextContent(
        lang === "zh-TW"
          ? "下次檢視：於 澄川｜2317 台股 Paper 學習 R2 的下一次優化會議檢視（尚未指定日期）"
          : "Next review: At 澄川｜2317 台股 Paper 學習 R2’s next Optimisation Review (date not specified)",
      );
      expect(screen.getByTestId("meeting-round-1")).toHaveTextContent(
        "the paper pool for 澄川｜2317 台股 Paper 學習 R2 cannot be declared healthy",
      );
      expect(screen.getByTestId("meeting-capability-1")).toHaveTextContent(riskLabel);
      // Artifact & strategy IDs unchanged
      expect(c7bc.container).toHaveTextContent("artifact-persona-paper-039ad01f8bcd2b4aa466");
      expect(c7bc.container).toHaveTextContent("strategy-persona-039ad01f8bcd2b4aa466");

      // Operator speaker reveal uses persona display names
      const revealC7bc = screen.getByTestId("meeting-label-reveal");
      expect(within(revealC7bc).getByTestId("label-reveal-request_more_research")).toHaveTextContent(
        "request_more_research → 澄川｜2317 台股 Paper 學習 R2",
      );
      expect(within(revealC7bc).getByTestId("label-reveal-hold_pending_research")).toHaveTextContent(
        `hold_pending_research → ${riskLabel}`,
      );
      expect(
        within(revealC7bc).getByTestId(
          "label-reveal-role:chair|style:daily_learning_paper_momentum#1",
        ),
      ).toHaveTextContent("role:chair|style:daily_learning_paper_momentum#1 → 澄川｜2317 台股 Paper 學習 R2");
      expect(
        within(revealC7bc).getByTestId("label-reveal-role:risk_reviewer|style:risk_governance#2"),
      ).toHaveTextContent(`role:risk_reviewer|style:risk_governance#2 → ${riskLabel}`);

      // Record details: chair, convened-by, participants, writebacks show names only
      expect(screen.getByTestId("meeting-detail-chair-primary")).toHaveTextContent(
        "澄川｜2317 台股 Paper 學習 R2",
      );
      expect(screen.queryByTestId("meeting-detail-chair-id")).toBeNull();
      expect(screen.getByTestId("meeting-detail-convened-by")).toHaveTextContent(
        "澄川｜2317 台股 Paper 學習 R2",
      );
      expect(screen.getByTestId("meeting-detail-convened-by")).not.toHaveTextContent("persona:");
      expect(
        screen.getByTestId("participant-persona-6507750312870d03a241-primary"),
      ).toHaveTextContent("澄川｜2317 台股 Paper 學習 R2");
      expect(screen.queryByTestId("participant-persona-6507750312870d03a241-id")).toBeNull();
      expect(screen.getByTestId("participant-persona-risk-officer-primary")).toHaveTextContent(
        riskLabel,
      );
      expect(screen.queryByTestId("participant-persona-risk-officer-id")).toBeNull();
      expect(
        screen.getByTestId(
          "writeback-persona-persona-6507750312870d03a241-pmem-2491fd0a-6be2-5496-bc07-4c04c13bf44e-primary",
        ),
      ).toHaveTextContent("澄川｜2317 台股 Paper 學習 R2");
      expect(
        screen.getByTestId(
          "writeback-persona-persona-risk-officer-pmem-1533c7f4-2895-55f3-b90a-b42a9fefebb1-primary",
        ),
      ).toHaveTextContent(riskLabel);

      // Case-file excerpts substitute named roster personas outside source details
      // while preserving raw stored values inside source details and leaving artifact IDs unchanged
      const virtualBookItem = screen.getByTestId(
        "case-file-item-facts:member_virtual_book:artifact-persona-paper-039ad01f8bcd2b4aa466",
      );
      expect(virtualBookItem.querySelector(":scope > p")).toHaveTextContent(
        "tenant-dev/澄川｜2317 台股 Paper 學習 R2/artifact-persona-paper-039ad01f8bcd2b4aa466/sha256:f2fd6496",
      );
      expect(
        screen.getByTestId(
          "case-file-source-details-facts:member_virtual_book:artifact-persona-paper-039ad01f8bcd2b4aa466",
        ),
      ).toHaveTextContent(
        "tenant-dev/persona-6507750312870d03a241/artifact-persona-paper-039ad01f8bcd2b4aa466/sha256:f2fd6496",
      );
      const actionCaseItem = screen.getByTestId(
        "case-file-item-meeting_action:rt-action-ac71eba28b4007b1941a4c4adceab910",
      );
      expect(actionCaseItem.querySelector(":scope > p")).toHaveTextContent(
        '"owner": "澄川｜2317 台股 Paper 學習 R2"',
      );
      expect(
        screen.getByTestId(
          "case-file-source-details-meeting_action:rt-action-ac71eba28b4007b1941a4c4adceab910",
        ),
      ).toHaveTextContent('"owner": "persona-6507750312870d03a241"');

      // The three raw disclosures keep their exact stored values
      expect(screen.getByTestId("meeting-action-technical")).toHaveTextContent(
        "owner_id: persona-6507750312870d03a241",
      );
      expect(screen.getByTestId("meeting-action-technical")).toHaveTextContent(
        "next_review: Next MT-2 optimisation review for persona-6507750312870d03a241",
      );
      expect(screen.getByTestId("meeting-capability-technical-0")).toHaveTextContent(
        "persona-6507750312870d03a241",
      );
      expect(screen.getByTestId("meeting-capability-technical-1")).toHaveTextContent(
        "persona-risk-officer",
      );
      expect(
        screen.getByTestId("case-file-source-details-facts:strategy_pool:persona-6507750312870d03a241@10"),
      ).toHaveTextContent("facts:strategy_pool:persona-6507750312870d03a241@10");
      expect(screen.getByTestId("meeting-detail-raw-topic")).toHaveTextContent(
        "Optimisation review for persona-6507750312870d03a241: lessons:5",
      );

      // Outside the three raw disclosures ONLY: zero bare persona- IDs of named personas
      const c7bcVisible = visibleTextOutsideRawDisclosures(c7bc.container);
      expect(c7bcVisible.match(BARE_PERSONA_ID_PATTERN) ?? []).toEqual([]);
      c7bc.unmount();

      // 2. Recorded mtg-b6daec0bc86b1651 (operator-convened, risk review prose with persona id)
      resetSharedQueryClientForTests();
      const b6da = renderDetail("/management/meetings/mtg-b6daec0bc86b1651");
      await screen.findByTestId("meeting-detail-page");
      fireEvent.click(screen.getByTestId("meeting-label-reveal-toggle"));
      b6da.container.querySelectorAll("details").forEach((d) => {
        d.open = true;
      });

      expect(screen.getByTestId("meeting-round-1")).toHaveTextContent(
        "Risk review recommends no optimisation or reweight for 青禾｜2330 台股 Paper 學習 R3: pool health is unavailable",
      );
      expect(screen.getByTestId("meeting-detail-convened-by-operator")).toHaveTextContent(
        operatorLabel,
      );
      expect(screen.getByTestId("meeting-detail-convened-by")).not.toHaveTextContent("operator:");
      expect(screen.getByTestId("meeting-detail-convened-by")).not.toHaveTextContent(
        "pantheon-dev-admin-test",
      );
      expect(screen.getByTestId("meeting-detail-chair-primary")).toHaveTextContent(
        "青禾｜2330 台股 Paper 學習 R3",
      );
      expect(screen.queryByTestId("meeting-detail-chair-id")).toBeNull();
      expect(
        screen.getByTestId("label-reveal-role:chair|style:daily_learning_paper_momentum#1"),
      ).toHaveTextContent("role:chair|style:daily_learning_paper_momentum#1 → 青禾｜2330 台股 Paper 學習 R3");
      expect(screen.getByTestId("label-reveal-request_more_research")).toHaveTextContent(
        `request_more_research → ${riskLabel}`,
      );
      expect(
        screen.getByTestId(
          "writeback-persona-persona-2448c7053e33ea48da47-pmem-802c1227-225f-58b3-a968-669c5fc63757-primary",
        ),
      ).toHaveTextContent("青禾｜2330 台股 Paper 學習 R3");

      // Raw disclosures preserved verbatim
      expect(screen.getByTestId("meeting-capability-technical-0")).toHaveTextContent(
        "persona-2448c7053e33ea48da47",
      );
      expect(
        screen.getByTestId("case-file-source-details-facts:strategy_pool:persona-2448c7053e33ea48da47@11"),
      ).toHaveTextContent("facts:strategy_pool:persona-2448c7053e33ea48da47@11");
      expect(screen.getByTestId("meeting-detail-raw-topic")).toHaveTextContent(
        "Optimisation review for persona-2448c7053e33ea48da47: lessons:4 (operator re-run after #8096 re-ask fix; prior mtg-4aa14e1dff8715bf dead-lettered)",
      );

      const b6daVisible = visibleTextOutsideRawDisclosures(b6da.container);
      expect(b6daVisible.match(BARE_PERSONA_ID_PATTERN) ?? []).toEqual([]);
      b6da.unmount();
    }

    // Stored BFF payloads were never mutated and zero non-GET requests were issued
    expect(JSON.stringify(recordedMtgC7bcDetail)).toBe(snapshotC7bc);
    expect(JSON.stringify(recordedMtgB6daDetail)).toBe(snapshotB6da);
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
    await i18n.changeLanguage("en-US");
  });

  it("keeps outside-roster persona ids as written, preserves missing-name fallbacks, and leaves strategy ids unchanged on detail page", async () => {
    on("GET", "/bff/management/meetings/mtg-detail-edge-cases", {
      status: "ok",
      owner: "consultation",
      data: {
        id: "mtg-detail-edge-cases",
        meeting_id: "mtg-detail-edge-cases",
        meeting_type: "MT-2",
        topic: "Optimisation review for persona-6507750312870d03a241",
        status: "closed",
        outcome: "proposals_issued",
        chair_persona_id: "persona-6507750312870d03a241",
        chair_persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
        chair_persona_name_missing: false,
        strategy_id: "strategy-persona-039ad01f8bcd2b4aa466",
        strategy_display_name: "2317 Momentum Core",
        strategy_name_missing: false,
        convened_by: { kind: "persona", id: "persona-unnamed-99" },
        participants: [
          {
            persona_id: "persona-6507750312870d03a241",
            persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
            persona_name_missing: false,
            role: "chair",
          },
          {
            persona_id: "persona-unnamed-99",
            persona_display_name: null,
            persona_name_missing: true,
            role: "participant",
          },
        ],
        pre_read: {
          interpretations: [
            {
              persona_id: "persona-6507750312870d03a241",
              persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
              persona_name_missing: false,
              text: "Pre-read note for persona-6507750312870d03a241 comparing with persona-outside-roster-777.",
            },
          ],
        },
        rounds: [
          {
            round: 1,
            positions: [
              {
                label: "chair#1",
                role: "chair",
                persona_id: "persona-6507750312870d03a241",
                revealed_persona_id: "persona-6507750312870d03a241",
                persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
                stance: "Support for persona-6507750312870d03a241",
                rationale:
                  "Roster member persona-6507750312870d03a241 checked; external persona-outside-roster-777 and unnamed persona-unnamed-99 stay as written.",
              },
            ],
          },
        ],
        label_reveal: {
          "chair#1": "persona-6507750312870d03a241",
          "part#2": "persona-unnamed-99",
        },
        anonymised_labels_revealed: true,
        synthesis: {
          outcome: "proposals_issued",
          summary:
            "Summary for persona-6507750312870d03a241; outside persona-outside-roster-777 untouched; artifact-persona-paper-039ad01f8bcd2b4aa466 preserved.",
          proposals: [
            {
              proposal_id: "prop-edge-1",
              kind: "research_demand",
              sponsor_persona_id: "persona-6507750312870d03a241",
              sponsor_persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
              sponsor_persona_name_missing: false,
              strategy_id: "strategy-persona-039ad01f8bcd2b4aa466",
              strategy_display_name: "2317 Momentum Core",
              strategy_name_missing: false,
              downstream: { target: "research_demand", id: "rd-99", status: "pending" },
            },
          ],
        },
        proposals: [
          {
            proposal_id: "prop-edge-1",
            kind: "research_demand",
            sponsor_persona_id: "persona-6507750312870d03a241",
            sponsor_persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
            sponsor_persona_name_missing: false,
            strategy_id: "strategy-persona-039ad01f8bcd2b4aa466",
            strategy_display_name: "2317 Momentum Core",
            strategy_name_missing: false,
            downstream: { target: "research_demand", id: "rd-99", status: "pending" },
          },
        ],
        case_file_items: [
          {
            item_id: "facts:edge-case-excerpt",
            source_id: "edge-case-excerpt",
            kind: "member_virtual_book",
            source_owner: "telemetry",
            excerpt:
              '{"owner":"persona-6507750312870d03a241","external":"persona-outside-roster-777","artifact":"artifact-persona-paper-039ad01f8bcd2b4aa466"}',
          },
        ],
        writebacks: [],
      },
    });

    for (const lang of ["zh-TW", "en-US"] as const) {
      await i18n.changeLanguage(lang);
      const missingLabel = lang === "zh-TW" ? "名稱未登記" : "Name missing";
      resetSharedQueryClientForTests();
      const view = renderDetail("/management/meetings/mtg-detail-edge-cases");
      await screen.findByTestId("meeting-detail-page");
      fireEvent.click(screen.getByTestId("meeting-label-reveal-toggle"));
      view.container.querySelectorAll("details").forEach((d) => {
        d.open = true;
      });

      // Synthesis & rationale replace roster persona id, preserve outside-roster id and artifact id
      expect(screen.getByTestId("meeting-detail-synthesis")).toHaveTextContent(
        "Summary for 澄川｜2317 台股 Paper 學習 R2; outside persona-outside-roster-777 untouched; artifact-persona-paper-039ad01f8bcd2b4aa466 preserved.",
      );
      expect(screen.getByTestId("meeting-round-1")).toHaveTextContent(
        "Roster member 澄川｜2317 台股 Paper 學習 R2 checked; external persona-outside-roster-777 and unnamed persona-unnamed-99 stay as written.",
      );

      // Case-file excerpt substitutes named roster persona while keeping outside-roster id and artifact id unchanged, and preserves raw excerpt inside source details
      const edgeCaseItem = screen.getByTestId("case-file-item-facts:edge-case-excerpt");
      expect(edgeCaseItem.querySelector(":scope > p")).toHaveTextContent(
        '{"owner":"澄川｜2317 台股 Paper 學習 R2","external":"persona-outside-roster-777","artifact":"artifact-persona-paper-039ad01f8bcd2b4aa466"}',
      );
      expect(
        screen.getByTestId("case-file-source-details-facts:edge-case-excerpt"),
      ).toHaveTextContent(
        '{"owner":"persona-6507750312870d03a241","external":"persona-outside-roster-777","artifact":"artifact-persona-paper-039ad01f8bcd2b4aa466"}',
      );

      // Pre-read & proposal sponsor hide named persona secondary id; strategy keeps secondary id
      expect(screen.getByTestId("pre-read-persona-persona-6507750312870d03a241-primary")).toHaveTextContent(
        "澄川｜2317 台股 Paper 學習 R2",
      );
      expect(screen.queryByTestId("pre-read-persona-persona-6507750312870d03a241-id")).toBeNull();
      expect(screen.getByTestId("pre-read-item-persona-6507750312870d03a241")).toHaveTextContent(
        "Pre-read note for 澄川｜2317 台股 Paper 學習 R2 comparing with persona-outside-roster-777.",
      );
      expect(screen.getByTestId("detail-proposal-sponsor-prop-edge-1-primary")).toHaveTextContent(
        "澄川｜2317 台股 Paper 學習 R2",
      );
      expect(screen.queryByTestId("detail-proposal-sponsor-prop-edge-1-id")).toBeNull();
      expect(screen.getByTestId("detail-proposal-strategy-prop-edge-1-id")).toHaveTextContent(
        "(strategy-persona-039ad01f8bcd2b4aa466)",
      );
      expect(screen.getByTestId("meeting-detail-strategy-id")).toHaveTextContent(
        "(strategy-persona-039ad01f8bcd2b4aa466)",
      );

      // Unnamed persona keeps id + name-missing badge in convened-by, participants, and speaker reveal
      expect(screen.getByTestId("meeting-detail-convened-by-primary")).toHaveTextContent(
        "persona-unnamed-99",
      );
      expect(screen.getByTestId("meeting-detail-convened-by-name-missing")).toHaveTextContent(
        missingLabel,
      );
      expect(screen.getByTestId("participant-persona-unnamed-99-primary")).toHaveTextContent(
        "persona-unnamed-99",
      );
      expect(screen.getByTestId("participant-persona-unnamed-99-name-missing")).toHaveTextContent(
        missingLabel,
      );
      expect(screen.getByTestId("label-reveal-persona-part#2-primary")).toHaveTextContent(
        "persona-unnamed-99",
      );
      expect(screen.getByTestId("label-reveal-persona-part#2-name-missing")).toHaveTextContent(
        missingLabel,
      );

      view.unmount();
    }

    await i18n.changeLanguage("en-US");
  });
});


describe("meeting historical record readability R2", () => {
  // Bounded projections of the three original November 30 shapes observed on
  // Root 47248920073. These are historical fixtures, not current owner reads.
  const evidenceIds = [
    "ko-evi-04275e27f59d0886-15f6d52a7ec6",
    "ko-evi-7cc5f89d925599f2-8a53b61dd533",
    "ko-evi-1217cd1c8ccc7274-94a73ebc0814",
  ];
  const originals = [
    { id: "mtg-4aa14e1dff8715bf", status: "in_round", effective: "execution_failed", execution: "dead_letter", rounds: [1], unavailable: false },
    { id: "mtg-b6daec0bc86b1651", status: "closed", effective: "closed", execution: "completed", rounds: [1, 2], unavailable: true },
    { id: "mtg-c7bc36c4e4522551", status: "closed", effective: "closed", execution: "completed", rounds: [1, 2], unavailable: false },
  ];
  function originalMeeting(record: typeof originals[number]) {
    return {
      meeting_id: record.id, meeting_type: "MT-2", status: record.status,
      effective_status: record.effective, execution_state: { status: record.execution },
      current_round: null, // No precise failure-round projection in the original.
      topic: "Historical optimisation review", chair_persona_id: "persona-qinghe",
      chair_persona_display_name: "青禾", anonymised_labels_revealed: false,
      participants: [{ persona_id: "persona-qinghe", role: "chair" }, { persona_id: "persona-risk-officer", role: "risk_reviewer" }],
      outcome: record.status === "closed" ? "completed_no_proposal" : null,
      case_file_items: evidenceIds.map((id, index) => ({
        item_id: `original-source-${index}`, source_id: id, source_owner: "knowledge",
        kind: record.unavailable ? "registry_entry" : "search_excerpt",
        ...(record.unavailable ? { status: "unavailable", unavailable_reason: `http_404:Registry entry not found: evidence:search_excerpt:${id}` } : {}),
        excerpt: record.unavailable ? id : "Controlled research evidence for the deployed owner chain. run_token=archived",
        citations: ["https://example.org/original-research"],
      })),
      rounds: record.rounds.map((round) => ({ round, positions: [
        { label: "chair", role: "chair", rationale: "Original saved chair position", citations: [evidenceIds[0]] },
        { label: "risk", role: "risk_reviewer", rationale: "Original saved risk position", citations: [evidenceIds[1]] },
      ] })),
    };
  }

  afterEach(async () => { await i18n.changeLanguage("en-US"); });

  it.each(["en-US", "zh-TW"])("keeps failed filters/count, badges and closed/REVIEW cards truthful in %s", async (locale) => {
    await i18n.changeLanguage(locale);
    on("GET", "/bff/management/meetings", (req) => json({ status: "ok", data: {
      items: [
        ...originals.filter((r) => req.query.include_failed === "true" || r.effective !== "execution_failed").map(originalMeeting),
        { ...originalMeeting(originals[2]), meeting_id: "mtg-review", outcome: "REVIEW" },
      ], summary: { dead_letter_count: 1 },
    } }));
    on("GET", "/bff/management/meetings/proposals", { status: "ok", data: { items: [] } });
    on("GET", "/bff/management/meetings/catalogue", { status: "ok", data: {} });
    renderCenter("/management/meetings?tab=history");
    const message = await screen.findByTestId("meetings-failed-text");
    expect(message).toHaveTextContent(i18n.t("meetingsCenter.hiddenFailedWithCount", { count: 1 }));
    expect(message).not.toHaveTextContent(/未開成|did not convene/);
    expect(screen.queryByTestId(`meeting-execution-failed-${originals[0].id}`)).not.toBeInTheDocument();
    for (const id of [originals[1].id, originals[2].id, "mtg-review"]) {
      expect(screen.getByTestId(`meeting-link-${id}`)).toBeInTheDocument();
    }
    // Missing list round remains unknown, even on a closed record.
    expect(screen.getByTestId(`meeting-history-row-${originals[1].id}`)).toHaveTextContent(i18n.t("meetingsCenter.detail.roundUnknown"));
    fireEvent.click(screen.getByTestId("meetings-toggle-failed"));
    await waitFor(() => expect(message).toHaveTextContent(i18n.t("meetingsCenter.showingFailed")));
    fireEvent.mouseDown(screen.getByTestId("meetings-tab-upcoming"), { button: 0, ctrlKey: false });
    expect(await screen.findByTestId(`meeting-execution-failed-${originals[0].id}`)).toHaveTextContent(i18n.t("meetingsCenter.executionFailed"));
    expect(message).not.toHaveTextContent(/未開成|did not convene/);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    expect(new Set(calls.map((c) => c.path))).toEqual(new Set([
      "/bff/management/meetings", "/bff/management/meetings/proposals", "/bff/management/meetings/catalogue",
    ]));
  });

  for (const locale of ["en-US", "zh-TW"]) {
    for (const record of originals) {
      it.each([false, true])(`reads original ${record.id} in ${locale} with viewer=%s, preserving historical sources and one GET`, async (viewer) => {
        await i18n.changeLanguage(locale);
        access.value.writeAllowed = !viewer;
        access.value.interactionAllowed = !viewer;
        on("GET", `/bff/management/meetings/${record.id}`, { status: "ok", data: originalMeeting(record) });
        renderDetail(`/management/meetings/${record.id}`);
        const header = await screen.findByTestId("meeting-detail-header");
        expect(header).not.toHaveTextContent(/未開成|did not convene/);
        if (record.execution === "dead_letter") expect(header).toHaveTextContent(i18n.t("meetingsCenter.executionFailed"));
        for (const round of record.rounds) {
          const discussion = screen.getByTestId(`meeting-round-${round}`);
          expect(discussion).toHaveTextContent("Original saved chair position");
          expect(discussion).toHaveTextContent("Original saved risk position");
        }
        fireEvent.click(within(screen.getByTestId("meeting-round-1")).getAllByRole("link")[0]);
        const item = screen.getByTestId("case-file-item-original-source-0");
        expect(item.closest("details")).toHaveAttribute("open");
        const diagnostics = within(item).getByTestId("case-file-source-details-original-source-0");
        expect(diagnostics).not.toHaveAttribute("open");
        if (record.unavailable) {
          expect(item).toHaveTextContent(i18n.t("meetingsCenter.detail.caseUnavailable"));
          expect(diagnostics).toHaveTextContent("http_404:Registry entry not found");
          expect(Array.from(item.children).filter((c) => c.tagName !== "DETAILS").map((c) => c.textContent).join(" ")).not.toMatch(/http_404|Registry entry|ko-evi/);
          expect(screen.queryByTestId("meeting-historical-search-source")).not.toBeInTheDocument();
        } else {
          expect(screen.getAllByTestId("meeting-historical-search-source")).toHaveLength(3);
          expect(item).toHaveTextContent(i18n.t("meetingsCenter.detail.historicalSearchExcerpt"));
          expect(item).toHaveTextContent(i18n.t("meetingsCenter.detail.currentSourceVerificationUnrecorded"));
          expect(item).toHaveTextContent("Controlled research evidence for the deployed owner chain. run_token=archived");
        }
        fireEvent.click(within(diagnostics).getByText(i18n.t("meetingsCenter.detail.referenceDetails")));
        expect(within(diagnostics).getByRole("link")).toHaveAttribute("href", "https://example.org/original-research");
        expect(item).not.toHaveTextContent(/測試資料|test data|ineligible/i);
        expect(screen.queryByTestId("meeting-label-reveal-toggle")).not.toBeInTheDocument();
        expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", `/bff/management/meetings/${record.id}`]]);
      });
    }
  }

  it("does not classify a legitimate same-phrase source as test data or infer a failure round", async () => {
    const record = originalMeeting(originals[2]);
    record.meeting_id = "mtg-legitimate-same-phrase";
    record.case_file_items = record.case_file_items.map((item) => ({ ...item, source_id: "ordinary-source" }));
    on("GET", `/bff/management/meetings/${record.meeting_id}`, { status: "ok", data: record });
    renderDetail(`/management/meetings/${record.meeting_id}`);
    const item = await screen.findByTestId("case-file-item-original-source-0");
    expect(item).toHaveTextContent("Controlled research evidence for the deployed owner chain.");
    expect(item).toHaveTextContent(i18n.t("meetingsCenter.detail.historicalSearchExcerpt"));
    expect(item).not.toHaveTextContent(/test data|測試資料|ineligible/i);
  });

  it.each([0, 5, undefined, null, -1, "unknown"])("preserves known round %s and leaves unknown numbers unknown", async (round) => {
    const expected = typeof round === "number" && round >= 0 ? round : null;
    expect(knownMeetingRound(round)).toBe(expected);
    const id = "mtg-round-boundary";
    on("GET", `/bff/management/meetings/${id}`, { status: "ok", data: {
      ...originalMeeting(originals[0]), meeting_id: id,
      rounds: [{ round, positions: [{ label: "chair", role: "chair", rationale: "Saved discussion remains readable" }] }],
    } });
    renderDetail(`/management/meetings/${id}`);
    const discussion = await screen.findByTestId("meeting-detail-rounds");
    expect(discussion).toHaveTextContent("Saved discussion remains readable");
    const heading = within(discussion).getByRole("heading", { level: 3 });
    expect(heading).toHaveTextContent(expected === null
      ? i18n.t("meetingsCenter.detail.roundUnknown")
      : i18n.t("meetingsCenter.detail.roundLabel", { round: expected }));
    if (expected === null || expected === 0) expect(heading).not.toHaveTextContent(i18n.t("meetingsCenter.detail.evidenceRound"));
  });

  const closedDeadLetterMt1 = {
    ...originalMeeting(originals[2]),
    meeting_id: "mtg-ce73f5966e7f23be",
    meeting_type: "MT-1",
    status: "closed",
    effective_status: "closed",
    execution_state: { status: "dead_letter" },
    round: 2,
    closed_at: "2026-11-22T13:39:47Z",
    outcome: "proposals_issued",
    conclusion: {
      proposal_count: 1,
      adopted_action_count: 0,
      rejected_action_count: 0,
      has_dissent_memo: true,
      convened_by_kind: "persona" as const,
    },
    proposals: [
      {
        proposal_id: "prop-ce73-1",
        kind: "pool_adjustment",
        sponsor_persona_id: "persona-qinghe",
        downstream: { status: "pending_review" },
      },
    ],
    synthesis: {
      outcome: "proposals_issued",
      dissent_memo_id: "memo-dissent-ce73",
      proposals: [
        {
          proposal_id: "prop-ce73-1",
          kind: "pool_adjustment",
          sponsor_persona_id: "persona-qinghe",
          downstream: { status: "pending_review" },
        },
      ],
    },
  };

  it.each(["en-US", "zh-TW"])(
    "counts actual locally hidden failed rows when server dead_letter_count is 0 across unfiltered (2), MT-2 (1), and MT-6 (0) while keeping closed raw dead_letter in history in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const allItems = [
        originalMeeting(originals[0]), // MT-2 active execution_failed (Qinghe)
        {
          ...originalMeeting(originals[0]),
          meeting_id: "mtg-7087ea03a30a391a",
          meeting_type: "MT-1",
          status: "convened",
          effective_status: "execution_failed",
          execution_state: { status: "dead_letter" },
        },
        closedDeadLetterMt1, // MT-1 closed + effective_status=closed + raw execution_state=dead_letter
        originalMeeting(originals[1]), // MT-2 closed
        originalMeeting(originals[2]), // MT-2 closed
      ];
      on("GET", "/bff/management/meetings", (req) => {
        const type = (req.query.type ?? "").trim();
        const filtered = type
          ? allItems.filter((item) => item.meeting_type === type)
          : allItems;
        return json({
          status: "ok",
          data: {
            items: filtered,
            next_cursor: null,
            summary: { dead_letter_count: 0 },
          },
        });
      });
      on("GET", "/bff/management/meetings/proposals", { status: "ok", data: { items: [] } });
      on("GET", "/bff/management/meetings/catalogue", { status: "ok", data: {} });

      // Default History view: closed + raw dead_letter meeting stays visible with real conclusion, banner counts 2 (not 3).
      renderCenter("/management/meetings?tab=history");
      const bannerText = await screen.findByTestId("meetings-failed-text");
      const toggle = screen.getByTestId("meetings-toggle-failed");
      expect(bannerText).toHaveTextContent(i18n.t("meetingsCenter.hiddenFailedWithCount", { count: 2 }));
      expect(toggle).toHaveTextContent(i18n.t("meetingsCenter.showFailedWithCount", { count: 2 }));
      expect(bannerText).not.toHaveTextContent(/未開成|did not convene/);
      const historyRow = screen.getByTestId("meeting-history-row-mtg-ce73f5966e7f23be");
      expect(historyRow).not.toHaveAttribute("data-execution-failed");
      expect(screen.queryByTestId("meeting-execution-failed-mtg-ce73f5966e7f23be")).not.toBeInTheDocument();
      expect(screen.getByTestId("meeting-outcome-mtg-ce73f5966e7f23be")).toHaveTextContent(
        i18n.t("meetingsCenter.detail.outcomes.proposals_issued"),
      );
      expect(screen.getByTestId("meeting-conclusion-mtg-ce73f5966e7f23be")).toHaveTextContent(
        i18n.t("meetingsCenter.conclusion.dissentRecorded"),
      );
      expect(screen.queryByTestId(`meeting-execution-failed-${originals[0].id}`)).not.toBeInTheDocument();
      expect(screen.queryByTestId("meeting-execution-failed-mtg-7087ea03a30a391a")).not.toBeInTheDocument();

      // Toggling include_failed keeps the closed + raw dead_letter meeting in History and never moves it to Upcoming.
      fireEvent.click(toggle);
      await waitFor(() =>
        expect(screen.getByTestId("meetings-failed-text")).toHaveTextContent(
          i18n.t("meetingsCenter.showingFailed"),
        ),
      );
      expect(screen.getByTestId("meeting-history-row-mtg-ce73f5966e7f23be")).toBeInTheDocument();
      fireEvent.mouseDown(screen.getByTestId("meetings-tab-upcoming"), { button: 0, ctrlKey: false });
      expect(await screen.findByTestId(`meeting-execution-failed-${originals[0].id}`)).toHaveTextContent(
        i18n.t("meetingsCenter.executionFailed"),
      );
      expect(screen.getByTestId("meeting-execution-failed-mtg-7087ea03a30a391a")).toHaveTextContent(
        i18n.t("meetingsCenter.executionFailed"),
      );
      expect(screen.queryByTestId("meeting-row-mtg-ce73f5966e7f23be")).not.toBeInTheDocument();
      expect(screen.queryByTestId("meeting-execution-failed-mtg-ce73f5966e7f23be")).not.toBeInTheDocument();

      // Hide failed again and switch to type=MT-2: hidden failed count is 1.
      fireEvent.click(screen.getByTestId("meetings-toggle-failed"));
      fireEvent.click(screen.getByTestId("meetings-type-filter-MT-2"));
      await waitFor(() =>
        expect(screen.getByTestId("meetings-failed-text")).toHaveTextContent(
          i18n.t("meetingsCenter.hiddenFailedWithCount", { count: 1 }),
        ),
      );
      expect(screen.getByTestId("meetings-toggle-failed")).toHaveTextContent(
        i18n.t("meetingsCenter.showFailedWithCount", { count: 1 }),
      );

      // Reveal failed rows under type=MT-2: only Qinghe appears with neutral execution-failed badge.
      fireEvent.click(screen.getByTestId("meetings-toggle-failed"));
      await waitFor(() =>
        expect(screen.getByTestId("meetings-failed-text")).toHaveTextContent(
          i18n.t("meetingsCenter.showingFailed"),
        ),
      );
      expect(await screen.findByTestId(`meeting-execution-failed-${originals[0].id}`)).toHaveTextContent(
        i18n.t("meetingsCenter.executionFailed"),
      );
      expect(screen.queryByTestId("meeting-execution-failed-mtg-7087ea03a30a391a")).not.toBeInTheDocument();

      // Hide again and switch to MT-6 (zero matching failed rows): banner disappears rather than saying 0.
      fireEvent.click(screen.getByTestId("meetings-toggle-failed"));
      fireEvent.click(screen.getByTestId("meetings-type-filter-MT-6"));
      await waitFor(() => expect(screen.queryByTestId("meetings-failed-banner")).not.toBeInTheDocument());

      // Never issues a separate status=upcoming fetch or any write.
      expect(calls.every((c) => c.method === "GET")).toBe(true);
      expect(calls.filter((c) => c.path === "/bff/management/meetings").every((c) => !c.query.status)).toBe(true);
    },
  );

  for (const locale of ["en-US", "zh-TW"]) {
    it.each([false, true])(
      `keeps closed raw dead_letter meeting mtg-ce73f5966e7f23be truthful in ${locale} detail (viewer=%s) with one GET`,
      async (viewer) => {
        await i18n.changeLanguage(locale);
        access.value.writeAllowed = !viewer;
        access.value.interactionAllowed = !viewer;
        on("GET", "/bff/management/meetings/mtg-ce73f5966e7f23be", {
          status: "ok",
          data: closedDeadLetterMt1,
        });
        renderDetail("/management/meetings/mtg-ce73f5966e7f23be");
        const header = await screen.findByTestId("meeting-detail-header");
        expect(header).not.toHaveTextContent(i18n.t("meetingsCenter.executionFailed"));
        expect(header).not.toHaveTextContent(/未開成|did not convene/);
        expect(screen.getByTestId("meeting-detail-outcome")).toHaveTextContent(
          i18n.t("meetingsCenter.detail.outcomes.proposals_issued"),
        );
        expect(screen.getByTestId("meeting-round-1")).toHaveTextContent("Original saved chair position");
        expect(screen.getByTestId("meeting-round-2")).toHaveTextContent("Original saved risk position");
        expect(screen.getByTestId("detail-proposal-prop-ce73-1")).toBeInTheDocument();
        // Background workflow state remains readable inside the existing collapsed Record details disclosure.
        const execState = screen.getByTestId("meeting-detail-execution-state");
        expect(execState.closest("details")).not.toHaveAttribute("open");
        expect(execState).toHaveTextContent("dead_letter");
        expect(screen.getByTestId("meeting-dissent-memo")).toHaveTextContent("memo-dissent-ce73");
        expect(calls.map((c) => [c.method, c.path])).toEqual([
          ["GET", "/bff/management/meetings/mtg-ce73f5966e7f23be"],
        ]);
      },
    );
  }

  it.each(["en-US", "zh-TW"])(
    "respects Consultation effective_status/stored terminal, legacy fallback, empty lists, owner-excluded counts and pagination in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const failedMt2 = originalMeeting(originals[0]);
      const failedMt1 = {
        ...failedMt2,
        meeting_id: "mtg-7087ea03a30a391a",
        meeting_type: "MT-1",
        status: "convened",
      };
      const closedMt2 = originalMeeting(originals[1]);

      // Unified Consultation effective_status / stored terminal helper coverage:
      expect(isFailedMeeting(failedMt2)).toBe(true);
      expect(isFailedMeeting(failedMt1)).toBe(true);
      expect(isFailedMeeting(closedDeadLetterMt1)).toBe(false);
      // Legacy responses missing effective_status: active dead_letter stays failed; terminal statuses stay non-failed.
      expect(isFailedMeeting({ meeting_type: "MT-2", status: "in_round", execution_state: { status: "dead_letter" } })).toBe(true);
      expect(isFailedMeeting({ meeting_type: "MT-2", status: "convened", execution_state: "dead_letter" })).toBe(true);
      expect(isFailedMeeting({ meeting_type: "MT-2", execution_state: { status: "dead_letter" } })).toBe(true);
      for (const terminal of ["closed", "completed", "refused", "cancelled", "canceled"]) {
        expect(isFailedMeeting({ meeting_type: "MT-1", status: terminal, execution_state: { status: "dead_letter" } })).toBe(false);
      }
      // Redriven / non-failed effective_status overrides stale raw execution_state; gate_panel stays excluded.
      expect(
        isFailedMeeting({
          meeting_type: "MT-2",
          status: "in_round",
          effective_status: "in_round",
          execution_state: { status: "dead_letter" },
        }),
      ).toBe(false);
      expect(
        isFailedMeeting({
          status: "open",
          effective_status: "execution_failed",
          execution_state: { status: "dead_letter" },
          session_class: "gate_panel",
          meeting_type: "gate_panel",
        }),
      ).toBe(false);

      // Pure helper coverage for mixed closed+dead_letter, owner-excluded vs client-filtered, pagination, empty list & gate_panel.
      expect(
        summarizeHiddenFailedMeetings({
          items: [failedMt2, failedMt1, closedDeadLetterMt1, closedMt2],
          next_cursor: null,
          summary: { dead_letter_count: 0 },
        }),
      ).toEqual({ count: 2, isPartial: false, ownerExcludedCount: 0, clientFilteredCount: 2 });
      expect(
        summarizeHiddenFailedMeetings(
          {
            items: [failedMt2, failedMt1, closedDeadLetterMt1, closedMt2],
            next_cursor: null,
            summary: { dead_letter_count: 0 },
          },
          "MT-2",
        ),
      ).toEqual({ count: 1, isPartial: false, ownerExcludedCount: 0, clientFilteredCount: 1 });
      expect(
        summarizeHiddenFailedMeetings(
          { items: [closedDeadLetterMt1], next_cursor: "50", summary: { dead_letter_count: 0 } },
        ),
      ).toEqual({ count: 0, isPartial: false, ownerExcludedCount: 0, clientFilteredCount: 0 });
      expect(
        summarizeHiddenFailedMeetings({ items: [], next_cursor: null, summary: { dead_letter_count: 2 } }),
      ).toEqual({ count: 2, isPartial: false, ownerExcludedCount: 2, clientFilteredCount: 0 });
      expect(
        summarizeHiddenFailedMeetings({ items: [], next_cursor: null, summary: { dead_letter_count: 0 } }),
      ).toEqual({ count: 0, isPartial: false, ownerExcludedCount: 0, clientFilteredCount: 0 });
      expect(
        summarizeHiddenFailedMeetings({ items: [], next_cursor: null }),
      ).toEqual({ count: 0, isPartial: false, ownerExcludedCount: 0, clientFilteredCount: 0 });
      expect(
        summarizeHiddenFailedMeetings({ items: [failedMt2], next_cursor: null, summary: { dead_letter_count: 2 } }),
      ).toEqual({ count: 3, isPartial: false, ownerExcludedCount: 2, clientFilteredCount: 1 });
      expect(
        summarizeHiddenFailedMeetings({ items: [failedMt2, failedMt1], next_cursor: "50", summary: { dead_letter_count: 0 } }),
      ).toEqual({ count: 2, isPartial: true, ownerExcludedCount: 0, clientFilteredCount: 2 });
      expect(
        summarizeHiddenFailedMeetings({ items: [closedMt2], next_cursor: "50", summary: { dead_letter_count: 3 } }),
      ).toEqual({ count: 3, isPartial: false, ownerExcludedCount: 3, clientFilteredCount: 0 });
      expect(
        summarizeHiddenFailedMeetings({ items: [closedMt2], next_cursor: "50", summary: { dead_letter_count: 0 } }),
      ).toEqual({ count: 0, isPartial: false, ownerExcludedCount: 0, clientFilteredCount: 0 });
      expect(
        summarizeHiddenFailedMeetings({ items: [failedMt2], next_cursor: null, summary: { dead_letter_count: 2 } }, "gate_panel"),
      ).toEqual({ count: 0, isPartial: false, ownerExcludedCount: 0, clientFilteredCount: 0 });

      // Component: empty list with dead_letter_count=0 renders no hidden-failed banner.
      on("GET", "/bff/management/meetings", { status: "ok", data: { items: [], next_cursor: null, summary: { dead_letter_count: 0 } } });
      on("GET", "/bff/management/meetings/proposals", { status: "ok", data: { items: [] } });
      on("GET", "/bff/management/meetings/catalogue", { status: "ok", data: {} });
      renderCenter("/management/meetings?tab=upcoming");
      await screen.findByTestId("meetings-upcoming-empty");
      expect(screen.queryByTestId("meetings-failed-banner")).not.toBeInTheDocument();
      cleanup();

      // Component: paginated response with locally hidden rows uses lower-bound copy instead of claiming a complete total.
      routes = [];
      on("GET", "/bff/management/meetings", {
        status: "ok",
        data: { items: [failedMt2, failedMt1, closedDeadLetterMt1, closedMt2], next_cursor: "cursor-page-2", summary: { dead_letter_count: 0 } },
      });
      on("GET", "/bff/management/meetings/proposals", { status: "ok", data: { items: [] } });
      on("GET", "/bff/management/meetings/catalogue", { status: "ok", data: {} });
      renderCenter("/management/meetings?tab=upcoming");
      const partialText = await screen.findByTestId("meetings-failed-text");
      expect(partialText).toHaveTextContent(i18n.t("meetingsCenter.hiddenFailedAtLeastWithCount", { count: 2 }));
      expect(screen.getByTestId("meetings-toggle-failed")).toHaveTextContent(
        i18n.t("meetingsCenter.showFailedAtLeastWithCount", { count: 2 }),
      );
      expect(partialText).not.toHaveTextContent(/未開成|did not convene/);
    },
  );
});

describe("closed meeting in-round assignments", () => {
  const id = "rt-action-during-round";
  const path = "/bff/management/meetings/mtg-round";
  const receipt = {
    action_id: "chair-round-2", ticket_id: id, meeting_id: "mtg-round",
    title: "Verify fee estimates", deliverable: "Compare fee schedules",
    acceptance_criterion: "Include the reference rates.",
    owner_id: "persona-analyst", owner_kind: "persona", owner_display_name: "Test Analyst",
    state: "open", revision: 0, required_actor: "persona-analyst",
    live_owner_status: { status: "ok", state: "open", required_actor: "persona-analyst", revision: 0 },
    ticket_href: "/management/meetings/mtg-round",
  };
  const detail = {
    meeting_id: "mtg-round", meeting_type: "MT-1", status: "closed",
    outcome: "completed_no_proposal", anonymised_labels_revealed: true,
    wait_state: { ticket_id: id, status: "timed_out", resumed_once: true },
    prior_actions: [], actions: [], in_round_actions: [receipt],
    synthesis: { actions: [], no_action_reason: "Evidence deadline elapsed.", summary: "Keep existing limits." },
  };
  afterAll(async () => { await i18n.changeLanguage("en-US"); });

  it.each(["zh-TW", "en-US"])("keeps a timed-out meeting's open ticket and original conclusion in %s", async locale => {
    await i18n.changeLanguage(locale);
    const zh = locale === "zh-TW";
    access.value.roles = ["operator"];
    const resolve = vi.fn(() => () => json({ status: "ok", data: detail }));
    setMockResolver(resolve);
    renderDetail(`/management/meetings/mtg-round?action=${id}`);
    const card = await screen.findByTestId(`meeting-action-${id}`);
    expect(card).toHaveClass("border-primary");
    expect(screen.queryByTestId("meeting-detail-wait-state")).toBeNull();
    expect(screen.queryByTestId("meeting-adopted-actions-empty")).toBeNull();
    expect(screen.getByTestId("meeting-detail-synthesis")).toHaveTextContent("Keep existing limits.");
    const section = screen.getByTestId("meeting-adopted-actions");
    expect(section).toHaveTextContent(zh ? "散會時未另行採納工作。" : "No additional tasks were adopted at close.");
    expect(section).toHaveTextContent("Evidence deadline elapsed.");
    expect(within(card).getByTestId("meeting-action-source")).toHaveTextContent(zh ? "會中交辦" : "Assigned during the meeting");
    expect(within(card).getByTestId("meeting-action-owner")).toHaveTextContent("Test Analyst");
    expect(card).toHaveTextContent(receipt.deliverable);
    expect(card).toHaveTextContent(receipt.acceptance_criterion);
    expect(within(card).getByTestId("meeting-action-live-status")).toHaveTextContent(zh ? "待處理" : "Open");
    expect(within(card).getByTestId("meeting-action-current")).toHaveTextContent(zh ? "第 0 版" : "Revision 0");
    expect(within(card).getByTestId("meeting-action-next")).toHaveTextContent("Test Analyst");
    const link = within(section).getByRole("link");
    expect(link).toHaveAttribute("href", `/management/human-inbox/meeting_action%3A${id}`);
    link.focus();
    expect(link).toHaveFocus();
    expect(resolve.mock.calls).toEqual([["GET", path]]);
  });

  it("shows the original and closing tasks once each, with only the matching row focused", async () => {
    access.value.roles = ["operator"];
    on("GET", path, { status: "ok", data: {
      ...detail, synthesis: { outcome: "actions_adopted" },
      in_round_actions: [receipt, { ...receipt, action_id: "duplicate" }],
      actions: [{ ticket_id: "rt-closing", state: "open" }, { ticket_id: id }],
    } });
    renderDetail("/management/meetings/mtg-round?action=rt-closing");
    const section = await screen.findByTestId("meeting-adopted-actions");
    const original = within(section).getByTestId(`meeting-action-${id}`);
    const closing = within(section).getByTestId("meeting-action-rt-closing");
    expect(original).toHaveTextContent("Assigned during the meeting and adopted at close");
    expect(original).not.toHaveClass("border-primary");
    expect(closing).toHaveClass("border-primary");
    expect(closing).toHaveTextContent("Adopted at close");
    expect(within(section).getAllByRole("link")).toHaveLength(2);
    expect(section).not.toHaveTextContent("No additional tasks");
  });

  it.each([false, true])("masks the ticket for a viewer even with expanded details (revealed=%s)", async revealed => {
    access.value.roles = ["viewer"];
    on("GET", path, { status: "ok", data: {
      ...detail, anonymised_labels_revealed: revealed,
      in_round_actions: [{ ...receipt, title: "Check estimates from persona-analyst" }],
    } });
    renderDetail("/management/meetings/mtg-round");
    const card = await screen.findByTestId(`meeting-action-${id}`);
    for (const el of card.querySelectorAll("details")) el.open = true;
    expect(card).toHaveTextContent("Anonymous participant");
    expect(card).not.toHaveTextContent(/Test Analyst|persona-analyst/);
    expect(card).toHaveTextContent(receipt.deliverable);
    expect(within(card).queryByRole("link")).toBeNull();
  });
});

describe("waiting_for_evidence display and safe original ticket navigation (FE-MEETING-WAIT-EVIDENCE-20261229)", () => {
  const originalWaitTicket = "rt-action-w48-carryover";
  const deadlineIso = "2026-12-30T13:30:00Z";
  const longQuestion = `Please verify slippage across 2330.TW and 2454.TW with exact fee decomposition before resuming. ${"LONGTOKEN".repeat(45)} ${"additional context ".repeat(25)}`;

  const expectedLocalDate = (locale: string, iso: string) =>
    formatMeetingWaitDeadline(iso, locale);

  const waitMeetingListItem = {
    id: "mtg-wait-r2",
    meeting_id: "mtg-wait-r2",
    meeting_type: "MT-1",
    topic: "Pool evolution review",
    status: "waiting_for_evidence",
    effective_status: "waiting_for_evidence",
    outcome: "IN_PROGRESS",
    round: 2,
    chair_persona_id: "persona-hengyue",
    chair_persona_display_name: "衡岳",
    participants: [
      { persona_id: "persona-hengyue", persona_display_name: "衡岳", role: "chair", origin: "institutional" },
      { persona_id: "persona-risk-officer", role: "risk", origin: "institutional" },
    ],
    participant_count: 2,
    created_at: "2026-12-29T02:00:00Z",
    closed_at: null,
    href: "/management/meetings/mtg-wait-r2",
    wait_state: {
      ticket_id: originalWaitTicket,
      assignee: "persona-hengyue",
      question: longQuestion,
      deadline_at: deadlineIso,
    },
  };

  beforeEach(() => {
    access.value.loading = false;
    access.value.roles = ["operator"];
    access.value.writeAllowed = true;
    access.value.interactionAllowed = true;
  });

  afterEach(() => {
    access.value.loading = false;
    access.value.roles = undefined;
    access.value.writeAllowed = true;
    access.value.interactionAllowed = true;
    void i18n.changeLanguage("en-US");
  });

  it.each(["zh-TW", "en-US"])(
    "renders readable assignee, local deadline, question, and safe ticket link on list card in %s with no extra requests",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const localDeadline = expectedLocalDate(locale, deadlineIso);
      expect(localDeadline.state).toBe("ok");

      const legacyWaitItem = {
        ...waitMeetingListItem,
        meeting_id: "mtg-wait-legacy",
        id: "mtg-wait-legacy",
        href: "/management/meetings/mtg-wait-legacy",
        wait_state: undefined,
      };
      const missingAssigneeItem = {
        ...waitMeetingListItem,
        meeting_id: "mtg-wait-no-assignee",
        id: "mtg-wait-no-assignee",
        href: "/management/meetings/mtg-wait-no-assignee",
        wait_state: {
          ...waitMeetingListItem.wait_state,
          assignee: null,
        },
      };
      const failedRound2Item = {
        ...waitMeetingListItem,
        meeting_id: "mtg-wait-failed-r2",
        id: "mtg-wait-failed-r2",
        href: "/management/meetings/mtg-wait-failed-r2",
        effective_status: "execution_failed",
        execution_state: { status: "dead_letter", last_error: "transport_timeout" },
      };
      const staleClosedItem = {
        ...waitMeetingListItem,
        meeting_id: "mtg-wait-closed",
        id: "mtg-wait-closed",
        href: "/management/meetings/mtg-wait-closed",
        status: "closed",
        effective_status: "closed",
        outcome: "completed_no_proposal",
        closed_at: "2026-12-29T03:00:00Z",
      };

      on("GET", "/bff/management/meetings", {
        status: "ok",
        data: {
          items: [
            waitMeetingListItem,
            legacyWaitItem,
            missingAssigneeItem,
            failedRound2Item,
            staleClosedItem,
          ],
          next_cursor: null,
          summary: { dead_letter_count: 0 },
        },
      });
      on("GET", "/bff/management/meetings/proposals", { status: "ok", data: { items: [] } });
      on("GET", "/bff/management/meetings/catalogue", { status: "ok", data: {} });

      renderCenter("/management/meetings?tab=upcoming&include_failed=true");
      const waitCard = await screen.findByTestId("meeting-wait-state-mtg-wait-r2");
      expect(waitCard).toHaveTextContent(
        locale === "zh-TW" ? "第 2 輪，等待補件" : "Round 2, waiting for evidence",
      );
      expect(waitCard).not.toHaveTextContent("彙整與結案");
      expect(waitCard).not.toHaveTextContent("before synthesis can resume");
      expect(waitCard).not.toHaveTextContent("等候補件後繼續");
      expect(screen.getByTestId("meeting-wait-assignee-mtg-wait-r2")).toHaveTextContent("衡岳");
      expect(screen.getByTestId("meeting-wait-assignee-mtg-wait-r2")).not.toHaveTextContent("persona-hengyue");
      const deadlineNode = screen.getByTestId("meeting-wait-deadline-mtg-wait-r2");
      expect(deadlineNode.querySelector("time")).toHaveAttribute("dateTime", deadlineIso);
      if (localDeadline.state === "ok") {
        expect(deadlineNode).toHaveTextContent(localDeadline.text);
      }
      expect(screen.getByTestId("meeting-wait-question-mtg-wait-r2")).toHaveTextContent("Please verify slippage across 2330.TW");
      expect(screen.getByTestId("meeting-wait-question-mtg-wait-r2")).toHaveClass("break-words");
      expect(screen.getByTestId("meeting-wait-ticket-link-mtg-wait-r2")).toHaveAttribute(
        "href",
        `/management/human-inbox/meeting_action%3A${originalWaitTicket}`,
      );
      expect(waitCard).not.toHaveTextContent("waiting_for_evidence");
      expect(waitCard).not.toHaveTextContent(originalWaitTicket);

      // Missing assignee renders "not provided" instead of guessing "unassigned"
      const missingAssigneeEl = screen.getByTestId("meeting-wait-assignee-mtg-wait-no-assignee");
      expect(missingAssigneeEl).toHaveTextContent(
        locale === "zh-TW" ? "未提供" : "Not provided",
      );
      expect(missingAssigneeEl).not.toHaveTextContent(
        locale === "zh-TW" ? "未指派" : "Unassigned",
      );

      // Legacy BFF without wait_state renders honest unavailable message without guessing
      expect(screen.getByTestId("meeting-wait-unavailable-mtg-wait-legacy")).toHaveTextContent(
        i18n.t("meetingsCenter.waitEvidence.detailsUnavailableCard"),
      );

      // Round-2 dead_letter failure takes precedence over waiting_for_evidence
      expect(screen.getByTestId("meeting-execution-failed-mtg-wait-failed-r2")).toHaveTextContent(
        i18n.t("meetingsCenter.executionFailed"),
      );
      expect(screen.queryByTestId("meeting-wait-state-mtg-wait-failed-r2")).not.toBeInTheDocument();

      // Closed meeting with stale wait_state never displays waiting UI
      expect(screen.queryByTestId("meeting-wait-state-mtg-wait-closed")).not.toBeInTheDocument();

      // Zero extra fetches (no /api/v1/research/tickets or /personas reads)
      expect(calls.some((c) => c.path.includes("/research/tickets"))).toBe(false);
      expect(calls.some((c) => c.path.includes("/personas"))).toBe(false);
    },
  );

  it.each(["zh-TW", "en-US"])(
    "renders cross-meeting carryover ticket relation, origin link, in-page anchor, and technical details on detail page in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const localDeadline = expectedLocalDate(locale, deadlineIso);

      on("GET", "/bff/management/meetings/mtg-wait-r2", {
        status: "ok",
        data: {
          ...waitMeetingListItem,
          anonymised_labels_revealed: true,
          case_file_items: [],
          rounds: [],
          proposals: [],
          writebacks: [],
          prior_actions: [
            {
              action_id: originalWaitTicket,
              ticket_id: originalWaitTicket,
              meeting_id: "mtg-prev-w48",
              owner: "persona-hengyue",
              owner_display_name: "衡岳",
              owner_kind: "persona",
              deliverable: "research_note",
              state: "open",
            },
          ],
          adopted_actions: [],
        },
      });
      on("GET", "/bff/management/meetings/mtg-closed-next", {
        status: "ok",
        data: {
          meeting_id: "mtg-closed-next",
          meeting_type: "MT-1",
          status: "closed",
          effective_status: "closed",
          outcome: "completed_no_proposal",
          closed_at: "2026-12-29T04:00:00Z",
          participants: [],
          case_file_items: [],
          rounds: [],
          proposals: [],
          writebacks: [],
          wait_state: waitMeetingListItem.wait_state,
        },
      });

      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={["/management/meetings/mtg-wait-r2"]}>
            <Routes>
              <Route path="/management/meetings/:id" element={<MeetingDetailPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );

      const waitCard = await screen.findByTestId("meeting-detail-wait-state");
      const relationEl = screen.getByTestId("meeting-detail-wait-relation");
      expect(relationEl).toHaveTextContent(
        i18n.t("meetingsCenter.waitEvidence.relationPriorMeeting"),
      );
      expect(relationEl).toHaveTextContent(
        locale === "zh-TW"
          ? "收到合格補件或期限到了，會議會繼續"
          : "qualifying evidence is submitted or the deadline is reached",
      );
      expect(relationEl).not.toHaveTextContent("彙整與結案");
      expect(relationEl).not.toHaveTextContent("before synthesis can resume");
      expect(relationEl).not.toHaveTextContent(/synthesis/i);
      expect(screen.getByTestId("meeting-detail-wait-assignee")).toHaveTextContent("衡岳");
      expect(screen.getByTestId("meeting-detail-wait-assignee")).not.toHaveTextContent("persona-hengyue");
      if (localDeadline.state === "ok") {
        expect(screen.getByTestId("meeting-detail-wait-deadline")).toHaveTextContent(localDeadline.text);
      }
      expect(screen.getByTestId("meeting-detail-wait-question")).toHaveTextContent("LONGTOKEN");
      expect(screen.getByTestId("meeting-detail-wait-ticket-link")).toHaveAttribute(
        "href",
        `/management/human-inbox/meeting_action%3A${originalWaitTicket}`,
      );
      const originLink = screen.getByTestId("meeting-detail-wait-origin-meeting-link");
      expect(originLink).toHaveAttribute(
        "href",
        `/management/meetings/mtg-prev-w48?action=${originalWaitTicket}`,
      );
      expect(originLink.getAttribute("href")).not.toContain("/mtg-wait-r2");
      expect(screen.getByTestId("meeting-detail-wait-jump-action")).toHaveAttribute(
        "href",
        `#meeting-action-${originalWaitTicket}`,
      );
      expect(screen.getByTestId("meeting-action-blocking-wait")).toHaveTextContent(
        i18n.t("meetingsCenter.waitEvidence.blockingThisMeetingBadge"),
      );
      // Technical details collapsed by default yet auditable
      const techDetails = screen.getByTestId("meeting-detail-wait-technical");
      expect(techDetails).not.toHaveAttribute("open");
      expect(techDetails).toHaveTextContent(originalWaitTicket);
      expect(waitCard).toBeInTheDocument();
      // Zero extra fetches
      expect(calls.map((c) => [c.method, c.path])).toEqual([
        ["GET", "/bff/management/meetings/mtg-wait-r2"],
      ]);
    },
  );

  it.each(["zh-TW", "en-US"])(
    "states both resume paths without promising closure or guessing origin/cause across remaining detail relation variants in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const resumeFragment =
        locale === "zh-TW"
          ? "收到合格補件或期限到了，會議會繼續"
          : "qualifying evidence is submitted or the deadline is reached";

      // 1. current_meeting (matched in adopted_actions)
      on("GET", "/bff/management/meetings/mtg-wait-current", {
        status: "ok",
        data: {
          ...waitMeetingListItem,
          meeting_id: "mtg-wait-current",
          id: "mtg-wait-current",
          case_file_items: [],
          rounds: [],
          proposals: [],
          writebacks: [],
          prior_actions: [],
          adopted_actions: [
            {
              action_id: originalWaitTicket,
              ticket_id: originalWaitTicket,
              meeting_id: "mtg-wait-current",
              owner: "persona-hengyue",
              owner_display_name: "衡岳",
              owner_kind: "persona",
              deliverable: "research_note",
              state: "open",
            },
          ],
        },
      });
      renderDetail("/management/meetings/mtg-wait-current");
      const currentRelation = await screen.findByTestId("meeting-detail-wait-relation");
      expect(currentRelation).toHaveTextContent(
        i18n.t("meetingsCenter.waitEvidence.relationCurrentMeeting"),
      );
      expect(currentRelation).toHaveTextContent(resumeFragment);
      expect(currentRelation).not.toHaveTextContent("彙整與結案");
      expect(currentRelation).not.toHaveTextContent("before synthesis can resume");
      expect(currentRelation).not.toHaveTextContent(/synthesis/i);
      cleanup();

      // 2. unknown_origin (ticket present, not matched in prior/adopted actions) + missing assignee
      on("GET", "/bff/management/meetings/mtg-wait-unknown", {
        status: "ok",
        data: {
          ...waitMeetingListItem,
          meeting_id: "mtg-wait-unknown",
          id: "mtg-wait-unknown",
          case_file_items: [],
          rounds: [],
          proposals: [],
          writebacks: [],
          prior_actions: [],
          adopted_actions: [],
          wait_state: {
            ticket_id: "rt-origin-unknown",
            assignee: null,
            question: "Verify borrow rate series.",
            deadline_at: deadlineIso,
          },
        },
      });
      renderDetail("/management/meetings/mtg-wait-unknown");
      const unknownRelation = await screen.findByTestId("meeting-detail-wait-relation");
      expect(unknownRelation).toHaveTextContent(
        i18n.t("meetingsCenter.waitEvidence.relationUnknownOrigin"),
      );
      expect(unknownRelation).toHaveTextContent(resumeFragment);
      expect(unknownRelation).not.toHaveTextContent("可能承接");
      expect(unknownRelation).not.toHaveTextContent("from this or an earlier");
      expect(unknownRelation).not.toHaveTextContent("彙整與結案");
      expect(unknownRelation).not.toHaveTextContent("before synthesis can resume");
      expect(unknownRelation).not.toHaveTextContent(/synthesis/i);
      const detailMissingAssignee = screen.getByTestId("meeting-detail-wait-assignee");
      expect(detailMissingAssignee).toHaveTextContent(
        locale === "zh-TW" ? "未提供" : "Not provided",
      );
      expect(detailMissingAssignee).not.toHaveTextContent(
        locale === "zh-TW" ? "未指派" : "Unassigned",
      );
      cleanup();

      // 3. legacy / no wait_state detail
      on("GET", "/bff/management/meetings/mtg-wait-legacy-detail", {
        status: "ok",
        data: {
          ...waitMeetingListItem,
          meeting_id: "mtg-wait-legacy-detail",
          id: "mtg-wait-legacy-detail",
          case_file_items: [],
          rounds: [],
          proposals: [],
          writebacks: [],
          wait_state: undefined,
        },
      });
      renderDetail("/management/meetings/mtg-wait-legacy-detail");
      const noTicketRelation = await screen.findByTestId("meeting-detail-wait-relation");
      expect(noTicketRelation).toHaveTextContent(
        i18n.t("meetingsCenter.waitEvidence.relationNoTicket"),
      );
      expect(noTicketRelation).toHaveTextContent(resumeFragment);
      expect(noTicketRelation).not.toHaveTextContent("彙整與結案");
      expect(noTicketRelation).not.toHaveTextContent("before synthesis can resume");
      expect(noTicketRelation).not.toHaveTextContent(/synthesis/i);
      const unavailableEl = screen.getByTestId("meeting-detail-wait-unavailable");
      expect(unavailableEl).toHaveTextContent(
        i18n.t("meetingsCenter.waitEvidence.detailsUnavailableDetail"),
      );
      expect(unavailableEl).not.toHaveTextContent("可能為舊版");
      expect(unavailableEl).not.toHaveTextContent("legacy response or access restriction");
    },
  );

  it.each(["zh-TW", "en-US"])(
    "masks identities, suppresses ticket links and hides technical details for restricted viewers in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      access.value.roles = ["viewer"];
      access.value.writeAllowed = false;
      access.value.interactionAllowed = false;

      on("GET", "/bff/management/meetings", {
        status: "ok",
        data: { items: [waitMeetingListItem], next_cursor: null },
      });
      on("GET", "/bff/management/meetings/proposals", { status: "ok", data: { items: [] } });
      on("GET", "/bff/management/meetings/catalogue", { status: "ok", data: {} });
      renderCenter("/management/meetings?tab=upcoming");
      await screen.findByTestId("meeting-wait-state-mtg-wait-r2");
      expect(screen.queryByTestId("meeting-wait-ticket-link-mtg-wait-r2")).not.toBeInTheDocument();
      expect(screen.getByTestId("meeting-wait-ticket-restricted-mtg-wait-r2")).toHaveTextContent(
        i18n.t("meetingsCenter.waitEvidence.ticketRestricted"),
      );
      cleanup();

      on("GET", "/bff/management/meetings/mtg-wait-masked", {
        status: "ok",
        data: {
          ...waitMeetingListItem,
          meeting_id: "mtg-wait-masked",
          anonymised_labels_revealed: false,
          prior_actions: { status: "forbidden", reason: "permission_denied" },
          case_file_items: [],
          rounds: [],
          proposals: [],
          writebacks: [],
        },
      });
      renderDetail("/management/meetings/mtg-wait-masked");
      await screen.findByTestId("meeting-detail-wait-state");
      expect(screen.getByTestId("meeting-detail-wait-assignee")).toHaveTextContent(
        i18n.t("meetingsCenter.detail.followThrough.anonymousParticipant"),
      );
      expect(screen.getByTestId("meeting-detail-wait-assignee")).not.toHaveTextContent("衡岳");
      expect(screen.queryByTestId("meeting-detail-wait-ticket-link")).not.toBeInTheDocument();
      expect(screen.queryByTestId("meeting-detail-wait-origin-meeting-link")).not.toBeInTheDocument();
      expect(screen.queryByTestId("meeting-detail-wait-technical")).not.toBeInTheDocument();
      expect(screen.getByTestId("meeting-detail-wait-ticket-restricted")).toBeInTheDocument();
    },
  );

  it("handles unreadable dates, technical English defaults, unresolvable assignees, raw enums, and unsafe ticket IDs", async () => {
    await i18n.changeLanguage("zh-TW");
    const t = i18n.t.bind(i18n);

    // Invalid dates must never render "Invalid Date"
    for (const bad of ["not-a-date", "2026-02-31T10:00:00Z", "2026-13-01T10:00:00Z", "12345"]) {
      expect(formatMeetingWaitDeadline(bad, "zh-TW")).toEqual({ state: "invalid", raw: bad });
    }
    expect(formatMeetingWaitDeadline(null, "zh-TW")).toEqual({ state: "missing" });
    expect(formatMeetingWaitDeadline("2026-12-30", "zh-TW").state).toBe("ok");

    // Technical English default boilerplate & raw enums
    expect(formatMeetingWaitQuestion("Await submitted research return for rt-action-123", undefined, t)).toEqual({
      text: "等候原研究單回傳研究結果與佐證。",
      replaced: true,
    });
    expect(formatMeetingWaitQuestion("research_note", undefined, t)).toEqual({
      text: "研究筆記",
      replaced: true,
    });
    expect(formatMeetingWaitQuestion("unknown_raw_enum_token", undefined, t)).toEqual({
      text: "補件說明未提供",
      replaced: true,
    });

    // Assignee resolution fallbacks (never expose raw IDs or enums)
    expect(resolveMeetingWaitAssignee("persona-risk-officer", undefined, t)).toEqual({
      text: "風控官",
      state: "resolved",
    });
    expect(resolveMeetingWaitAssignee("operator", undefined, t)).toEqual({
      text: "操作員",
      state: "resolved",
    });
    expect(resolveMeetingWaitAssignee("unassigned", undefined, t)).toEqual({
      text: "未指派",
      state: "unresolved",
    });
    expect(resolveMeetingWaitAssignee("persona-unknown-9999", undefined, t)).toEqual({
      text: "負責人（名稱未登記）",
      state: "unresolved",
    });
    expect(
      resolveMeetingWaitAssignee(
        "persona-alpha",
        {
          meeting_id: "mtg-1",
          meeting_type: "MT-1",
          status: "waiting_for_evidence",
          chair_persona_id: "persona-alpha",
          chair_persona_name_missing: true,
          participants: [],
        },
        t,
      ),
    ).toEqual({
      text: "主席",
      state: "resolved",
    });

    // Unsafe ticket_id and non-self-loop navigation
    expect(
      resolveMeetingWaitNavigation(
        { ticket_id: "../evil-ticket", assignee: null, question: null, deadline_at: null },
        { meeting_id: "mtg-1", meeting_type: "MT-1", status: "waiting_for_evidence", participants: [] },
        { canAccessTicketRoute: true },
      ),
    ).toMatchObject({
      linkState: "invalid",
      ticketHref: null,
      originMeetingHref: null,
    });

    // Unmatched ticket must not invent a self-loop meeting link
    expect(
      resolveMeetingWaitNavigation(
        { ticket_id: "rt-new-r2", assignee: null, question: null, deadline_at: null },
        { meeting_id: "mtg-curr", meeting_type: "MT-1", status: "waiting_for_evidence", participants: [] },
        { canAccessTicketRoute: true },
      ),
    ).toEqual({
      ticketId: "rt-new-r2",
      linkState: "available",
      ticketHref: "/management/human-inbox/meeting_action%3Art-new-r2",
      relation: "unknown_origin",
      originMeetingId: null,
      originMeetingHref: null,
      matchedActionId: null,
      inPageActionAnchor: null,
    });

    // isWaitingForEvidenceMeeting rejects non-waiting / failed / terminal / gate_panel
    expect(isWaitingForEvidenceMeeting({ meeting_type: "MT-1", status: "waiting_for_evidence", effective_status: "execution_failed" })).toBe(false);
    expect(isWaitingForEvidenceMeeting({ meeting_type: "MT-1", status: "waiting_for_evidence", execution_state: { status: "dead_letter" } })).toBe(false);
    expect(isWaitingForEvidenceMeeting({ meeting_type: "gate_panel", status: "waiting_for_evidence" })).toBe(false);
    expect(isWaitingForEvidenceMeeting({ meeting_type: "MT-1", status: "in_round" })).toBe(false);
    expect(isWaitingForEvidenceMeeting({ meeting_type: "MT-1", status: "waiting_for_evidence", effective_status: "waiting_for_evidence" })).toBe(true);

    // Detail page renders bad date and boilerplate cleanly without "Invalid Date" or raw default text
    on("GET", "/bff/management/meetings/mtg-wait-edge", {
      status: "ok",
      data: {
        meeting_id: "mtg-wait-edge",
        meeting_type: "MT-1",
        status: "waiting_for_evidence",
        effective_status: "waiting_for_evidence",
        round: 2,
        participants: [],
        case_file_items: [],
        rounds: [],
        proposals: [],
        writebacks: [],
        wait_state: {
          ticket_id: "rt-action-edge",
          assignee: "persona-unknown-9999",
          question: "Await submitted research return for rt-action-edge",
          deadline_at: "2026-02-31T10:00:00Z",
        },
      },
    });
    renderDetail("/management/meetings/mtg-wait-edge");
    await screen.findByTestId("meeting-detail-wait-state");
    expect(screen.getByTestId("meeting-detail-wait-assignee")).toHaveTextContent("負責人（名稱未登記）");
    expect(screen.getByTestId("meeting-detail-wait-question")).toHaveTextContent("等候原研究單回傳研究結果與佐證。");
    expect(screen.getByTestId("meeting-detail-wait-question")).not.toHaveTextContent("Await submitted research return");
    const deadlineEl = screen.getByTestId("meeting-detail-wait-deadline");
    expect(deadlineEl).toHaveTextContent("期限格式無法解析");
    expect(deadlineEl).not.toHaveTextContent("Invalid Date");
    expect(deadlineEl.querySelector("time")).toBeNull();
  });

  it("clears wait UI when route transitions from a waiting meeting to a failed meeting", async () => {
    await i18n.changeLanguage("zh-TW");
    on("GET", "/bff/management/meetings/mtg-a", {
      status: "ok",
      data: waitMeetingListItem,
    });
    on("GET", "/bff/management/meetings/mtg-b", {
      status: "ok",
      data: {
        ...waitMeetingListItem,
        meeting_id: "mtg-b",
        effective_status: "execution_failed",
        execution_state: { status: "dead_letter", last_error: "transport_timeout" },
      },
    });

    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/management/meetings/mtg-a"]}>
          <Link to="/management/meetings/mtg-b" data-testid="switch-to-failed">
            switch
          </Link>
          <Routes>
            <Route path="/management/meetings/:id" element={<MeetingDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByTestId("meeting-detail-wait-state");

    // In-place route transition within the same mounted MeetingDetailPage
    fireEvent.click(screen.getByTestId("switch-to-failed"));
    const header = await screen.findByTestId("meeting-detail-header");
    expect(header).toHaveTextContent("執行失敗");
    expect(container.querySelector('[data-testid="meeting-detail-wait-state"]')).toBeNull();
  });

  it.each(["zh-TW", "en-US"])(
    "neutralizes unresolved participant/meeting/ticket IDs in wait_state.question while keeping visible names in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const t = i18n.t.bind(i18n);
      const participantPlaceholder = i18n.t("meetingsCenter.waitEvidence.unresolvedParticipant");
      const meetingPlaceholder = i18n.t("meetingsCenter.waitEvidence.unresolvedMeetingRef");
      const ticketPlaceholder = i18n.t("meetingsCenter.waitEvidence.unresolvedTicketRef");
      const riskOfficerLabel = locale === "zh-TW" ? "風控官" : "Risk Officer";
      const anonLabel = i18n.t("meetingsCenter.detail.followThrough.anonymousParticipant");
      const mixedQuestion = "請 persona-external-42 與 persona-hengyue 確認手續費。";

      const meetingWithHengyue = {
        ...waitMeetingListItem,
        wait_state: {
          ...waitMeetingListItem.wait_state,
          question: mixedQuestion,
        },
      };

      // Unit-level checks: mixed known + unknown, system persona, embedded mtg-/rt- IDs, masked viewer
      expect(formatMeetingWaitQuestion(mixedQuestion, meetingWithHengyue, t)).toEqual({
        text: `請 ${participantPlaceholder} 與 衡岳 確認手續費。`,
        replaced: true,
      });
      expect(
        formatMeetingWaitQuestion(
          "請 persona-risk-officer 檢視 mtg-prev-01 的 rt-action-99。",
          meetingWithHengyue,
          t,
        ),
      ).toEqual({
        text: `請 ${riskOfficerLabel} 檢視 ${meetingPlaceholder} 的 ${ticketPlaceholder}。`,
        replaced: true,
      });
      expect(
        formatMeetingWaitQuestion(
          mixedQuestion,
          { ...meetingWithHengyue, anonymised_labels_revealed: false } as unknown as typeof meetingWithHengyue,
          t,
        ),
      ).toEqual({
        text: `請 ${anonLabel} 與 ${anonLabel} 確認手續費。`,
        replaced: true,
      });

      // Rendered MeetingsCenterPage list card
      on("GET", "/bff/management/meetings", {
        status: "ok",
        data: { items: [meetingWithHengyue], next_cursor: null },
      });
      on("GET", "/bff/management/meetings/proposals", { status: "ok", data: { items: [] } });
      on("GET", "/bff/management/meetings/catalogue", { status: "ok", data: {} });
      renderCenter("/management/meetings?tab=upcoming");
      const listQuestion = await screen.findByTestId("meeting-wait-question-mtg-wait-r2");
      expect(listQuestion).toHaveTextContent(`請 ${participantPlaceholder} 與 衡岳 確認手續費。`);
      expect(listQuestion).not.toHaveTextContent("persona-external-42");
      expect(listQuestion).not.toHaveTextContent("persona-hengyue");
      cleanup();

      // Rendered MeetingDetailPage
      on("GET", "/bff/management/meetings/mtg-wait-r2", {
        status: "ok",
        data: {
          ...meetingWithHengyue,
          anonymised_labels_revealed: true,
          case_file_items: [],
          rounds: [],
          proposals: [],
          writebacks: [],
          prior_actions: [],
          adopted_actions: [],
        },
      });
      renderDetail("/management/meetings/mtg-wait-r2");
      const detailQuestion = await screen.findByTestId("meeting-detail-wait-question");
      expect(detailQuestion).toHaveTextContent(`請 ${participantPlaceholder} 與 衡岳 確認手續費。`);
      expect(detailQuestion).not.toHaveTextContent("persona-external-42");
      expect(detailQuestion).not.toHaveTextContent("persona-hengyue");
    },
  );

  it.each(["zh-TW", "en-US"])(
    "keeps wait card and prior_actions ticket links consistent and permission-gated against self-looping ticket_href in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const carryoverTicketId = "rt-action-carryover";
      const canonicalTicketHref = `/management/human-inbox/meeting_action%3A${carryoverTicketId}`;
      const openActionTicketLabel =
        locale === "zh-TW" ? "開啟原始工單" : "Open the original ticket";
      const detailPayload = {
        ...waitMeetingListItem,
        wait_state: {
          ticket_id: carryoverTicketId,
          assignee: "persona-hengyue",
          question: "Confirm slippage decomposition.",
          deadline_at: deadlineIso,
        },
        anonymised_labels_revealed: true,
        case_file_items: [],
        rounds: [],
        proposals: [],
        writebacks: [],
        prior_actions: [
          {
            action_id: carryoverTicketId,
            ticket_id: carryoverTicketId,
            meeting_id: "mtg-prev",
            owner: "persona-hengyue",
            owner_display_name: "衡岳",
            owner_kind: "persona",
            deliverable: "research_note",
            state: "open",
            ticket_href: "/management/meetings/mtg-wait-r2",
          },
        ],
        adopted_actions: [],
      };

      // Operator: BOTH wait card and prior_actions row link to canonical ticket route (never /management/meetings/mtg-wait-r2)
      on("GET", "/bff/management/meetings/mtg-wait-r2", {
        status: "ok",
        data: detailPayload,
      });
      renderDetail("/management/meetings/mtg-wait-r2");
      const waitTicketLink = await screen.findByTestId("meeting-detail-wait-ticket-link");
      expect(waitTicketLink).toHaveAttribute("href", canonicalTicketHref);
      const priorRow = screen.getByTestId(`meeting-action-${carryoverTicketId}`);
      const actionTicketLink = within(priorRow).getByRole("link", { name: openActionTicketLabel });
      expect(actionTicketLink).toHaveAttribute("href", canonicalTicketHref);
      expect(actionTicketLink.getAttribute("href")).not.toContain("/management/meetings/mtg-wait-r2");
      cleanup();

      // Restricted viewer with anonymised_labels_revealed=false even when prior_actions returns state=ok items
      access.value.roles = ["viewer"];
      access.value.writeAllowed = false;
      access.value.interactionAllowed = false;
      on("GET", "/bff/management/meetings/mtg-wait-r2", {
        status: "ok",
        data: {
          ...detailPayload,
          anonymised_labels_revealed: false,
        },
      });
      renderDetail("/management/meetings/mtg-wait-r2");
      await screen.findByTestId("meeting-detail-wait-state");
      expect(screen.queryByTestId("meeting-detail-wait-ticket-link")).not.toBeInTheDocument();
      expect(screen.getByTestId("meeting-detail-wait-ticket-restricted")).toBeInTheDocument();
      const maskedPriorRow = screen.getByTestId(`meeting-action-${carryoverTicketId}`);
      expect(
        within(maskedPriorRow).queryByRole("link", { name: openActionTicketLabel }),
      ).not.toBeInTheDocument();
      expect(maskedPriorRow.querySelector('a[href*="/management/human-inbox/"]')).toBeNull();
      expect(maskedPriorRow.querySelector('a[href*="/management/meetings/mtg-wait-r2"]')).toBeNull();
    },
  );

  it("canAccessMeetingTicketRoute fails closed for loading, missing, empty, or non-operator roles", () => {
    expect(canAccessMeetingTicketRoute({ loading: true, roles: [] })).toBe(false);
    expect(canAccessMeetingTicketRoute({ loading: true, roles: ["operator"] })).toBe(false);
    expect(canAccessMeetingTicketRoute({ loading: false, roles: [] })).toBe(false);
    expect(canAccessMeetingTicketRoute({ loading: false, roles: undefined })).toBe(false);
    expect(canAccessMeetingTicketRoute({ loading: false, roles: null })).toBe(false);
    expect(canAccessMeetingTicketRoute({ loading: false, roles: ["", "   "] })).toBe(false);
    expect(canAccessMeetingTicketRoute({ loading: false, roles: ["viewer"] })).toBe(false);
    expect(
      canAccessMeetingTicketRoute({
        loading: false,
        roles: ["operator"],
        anonymisedLabelsRevealed: false,
      }),
    ).toBe(false);
    expect(
      canAccessMeetingTicketRoute({
        loading: false,
        roles: ["operator"],
        priorActionsState: "forbidden",
      }),
    ).toBe(false);
    expect(canAccessMeetingTicketRoute({ loading: false, roles: ["operator"] })).toBe(true);
    expect(canAccessMeetingTicketRoute({ loading: false, roles: ["ops"] })).toBe(true);
  });

  it.each(["zh-TW", "en-US"])(
    "hides ticket links while /bff/me is delayed, empty, or failed and settles cleanly for viewer vs operator in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const carryoverTicketId = "rt-action-carryover";
      const canonicalTicketHref = `/management/human-inbox/meeting_action%3A${carryoverTicketId}`;
      const listItem = {
        ...waitMeetingListItem,
        wait_state: {
          ...waitMeetingListItem.wait_state,
          ticket_id: carryoverTicketId,
        },
      };
      const detailPayload = {
        ...listItem,
        anonymised_labels_revealed: true,
        case_file_items: [],
        rounds: [],
        proposals: [],
        writebacks: [],
        prior_actions: [
          {
            action_id: carryoverTicketId,
            ticket_id: carryoverTicketId,
            meeting_id: "mtg-prev",
            owner: "persona-hengyue",
            owner_display_name: "衡岳",
            owner_kind: "persona",
            deliverable: "research_note",
            state: "open",
          },
        ],
        adopted_actions: [],
      };

      on("GET", "/bff/management/meetings", {
        status: "ok",
        data: { items: [listItem], next_cursor: null },
      });
      on("GET", "/bff/management/meetings/proposals", { status: "ok", data: { items: [] } });
      on("GET", "/bff/management/meetings/catalogue", { status: "ok", data: {} });
      on("GET", "/bff/management/meetings/mtg-wait-r2", {
        status: "ok",
        data: detailPayload,
      });

      // 1. Delayed /bff/me -> viewer on MeetingsCenterPage
      access.value.loading = true;
      access.value.roles = [];
      access.value.writeAllowed = false;
      access.value.interactionAllowed = false;
      const centerView = renderCenter("/management/meetings?tab=upcoming");
      await screen.findByTestId("meeting-wait-state-mtg-wait-r2");
      expect(screen.queryByTestId("meeting-wait-ticket-link-mtg-wait-r2")).not.toBeInTheDocument();
      expect(screen.queryByTestId("meeting-wait-ticket-restricted-mtg-wait-r2")).not.toBeInTheDocument();

      access.value.loading = false;
      access.value.roles = ["viewer"];
      centerView.rerender(
        <MemoryRouter initialEntries={["/management/meetings?tab=upcoming"]}>
          <Routes>
            <Route path="/management/meetings" element={<MeetingsCenterPage />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.queryByTestId("meeting-wait-ticket-link-mtg-wait-r2")).not.toBeInTheDocument();
      expect(screen.getByTestId("meeting-wait-ticket-restricted-mtg-wait-r2")).toBeInTheDocument();
      cleanup();

      // 2. Delayed /bff/me -> operator on MeetingsCenterPage
      access.value.loading = true;
      access.value.roles = [];
      const centerOp = renderCenter("/management/meetings?tab=upcoming");
      await screen.findByTestId("meeting-wait-state-mtg-wait-r2");
      expect(screen.queryByTestId("meeting-wait-ticket-link-mtg-wait-r2")).not.toBeInTheDocument();

      access.value.loading = false;
      access.value.roles = ["operator"];
      access.value.writeAllowed = true;
      access.value.interactionAllowed = true;
      centerOp.rerender(
        <MemoryRouter initialEntries={["/management/meetings?tab=upcoming"]}>
          <Routes>
            <Route path="/management/meetings" element={<MeetingsCenterPage />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByTestId("meeting-wait-ticket-link-mtg-wait-r2")).toHaveAttribute(
        "href",
        canonicalTicketHref,
      );
      cleanup();

      // 3. Delayed /bff/me -> viewer on MeetingDetailPage (hides wait link, origin link, and action row link)
      access.value.loading = true;
      access.value.roles = [];
      access.value.writeAllowed = false;
      access.value.interactionAllowed = false;
      const detailView = renderDetail("/management/meetings/mtg-wait-r2");
      await screen.findByTestId("meeting-detail-wait-state");
      expect(screen.queryByTestId("meeting-detail-wait-ticket-link")).not.toBeInTheDocument();
      expect(screen.queryByTestId("meeting-detail-wait-origin-meeting-link")).not.toBeInTheDocument();
      expect(screen.queryByTestId("meeting-detail-wait-ticket-restricted")).not.toBeInTheDocument();
      expect(
        screen.getByTestId(`meeting-action-${carryoverTicketId}`).querySelector('a[href*="/management/human-inbox/"]'),
      ).toBeNull();

      access.value.loading = false;
      access.value.roles = ["viewer"];
      detailView.rerender(
        <MemoryRouter initialEntries={["/management/meetings/mtg-wait-r2"]}>
          <Routes>
            <Route path="/management/meetings/:id" element={<MeetingDetailPage />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.queryByTestId("meeting-detail-wait-ticket-link")).not.toBeInTheDocument();
      expect(screen.queryByTestId("meeting-detail-wait-origin-meeting-link")).not.toBeInTheDocument();
      expect(screen.getByTestId("meeting-detail-wait-ticket-restricted")).toBeInTheDocument();
      expect(
        screen.getByTestId(`meeting-action-${carryoverTicketId}`).querySelector('a[href*="/management/human-inbox/"]'),
      ).toBeNull();
      cleanup();

      // 4. Missing/empty roles after /bff/me error/empty response fail closed on both list & detail
      for (const failedRoles of [[], undefined] as Array<string[] | undefined>) {
        access.value.loading = false;
        access.value.roles = failedRoles;
        renderCenter("/management/meetings?tab=upcoming");
        await screen.findByTestId("meeting-wait-state-mtg-wait-r2");
        expect(screen.queryByTestId("meeting-wait-ticket-link-mtg-wait-r2")).not.toBeInTheDocument();
        expect(screen.getByTestId("meeting-wait-ticket-restricted-mtg-wait-r2")).toBeInTheDocument();
        cleanup();

        renderDetail("/management/meetings/mtg-wait-r2");
        await screen.findByTestId("meeting-detail-wait-state");
        expect(screen.queryByTestId("meeting-detail-wait-ticket-link")).not.toBeInTheDocument();
        expect(screen.queryByTestId("meeting-detail-wait-origin-meeting-link")).not.toBeInTheDocument();
        expect(screen.getByTestId("meeting-detail-wait-ticket-restricted")).toBeInTheDocument();
        expect(
          screen.getByTestId(`meeting-action-${carryoverTicketId}`).querySelector('a[href*="/management/human-inbox/"]'),
        ).toBeNull();
        cleanup();
      }
    },
  );

  it.each(["zh-TW", "en-US"])(
    "ignores spoofed meeting hrefs and avoids dead links for invalid or missing meeting IDs in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      on("GET", "/bff/management/meetings", {
        status: "ok",
        data: {
          items: [
            {
              ...waitMeetingListItem,
              meeting_id: "mtg-second",
              id: "mtg-second",
              href: "/management/meetings/mtg-unrelated",
            },
            {
              meeting_id: "mtg-panel-spoof",
              id: "mtg-panel-spoof",
              session_class: "gate_panel",
              meeting_type: "gate_panel",
              status: "open",
              topic: "Gate panel spoof check",
              href: "/management/meetings/mtg-unrelated",
            },
            {
              meeting_id: "../bad-id",
              id: "../bad-id",
              meeting_type: "MT-1",
              status: "waiting_for_evidence",
              effective_status: "waiting_for_evidence",
              chair_persona_display_name: "衡岳",
              href: "/management/meetings/mtg-unrelated",
            },
            {
              meeting_id: "",
              id: "",
              meeting_type: "MT-1",
              status: "open",
              chair_persona_display_name: "青禾",
              href: "/management/meetings/mtg-unrelated",
            },
          ],
          next_cursor: null,
        },
      });
      on("GET", "/bff/management/meetings/proposals", { status: "ok", data: { items: [] } });
      on("GET", "/bff/management/meetings/catalogue", { status: "ok", data: {} });

      renderCenter("/management/meetings?tab=upcoming");
      const secondTitle = await screen.findByTestId("meeting-title-mtg-second");
      expect(within(secondTitle).getByRole("link")).toHaveAttribute(
        "href",
        "/management/meetings/mtg-second",
      );
      expect(screen.getByTestId("meeting-link-mtg-second")).toHaveAttribute(
        "href",
        "/management/meetings/mtg-second",
      );

      const panelTitle = screen.getByTestId("meeting-title-mtg-panel-spoof");
      expect(within(panelTitle).getByRole("link")).toHaveAttribute(
        "href",
        "/management/meetings/mtg-panel-spoof",
      );
      expect(screen.getByTestId("meeting-link-mtg-panel-spoof")).toHaveAttribute(
        "href",
        "/management/meetings/mtg-panel-spoof",
      );

      const invalidTitle = screen.getByTestId("meeting-title-../bad-id");
      expect(invalidTitle.querySelector("a")).toBeNull();
      expect(screen.queryByTestId("meeting-link-../bad-id")).not.toBeInTheDocument();

      const emptyTitle = screen.getByTestId("meeting-title-");
      expect(emptyTitle.querySelector("a")).toBeNull();
      expect(screen.queryByTestId("meeting-link-")).not.toBeInTheDocument();

      expect(document.querySelector('a[href="/management/meetings/mtg-unrelated"]')).toBeNull();
      expect(document.querySelector('a[href="/management/meetings"]')).toBeNull();
    },
  );
});
