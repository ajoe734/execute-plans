import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import hostedShape from "../../../../docs/deployment/evidence/FE-MEETING-ACTION-READABILITY-20261130/w48-redacted.json";
import {
  normalizeMeetingAction,
  projectMeetingActionIdentity,
  type MeetingDetail,
  normalizePriorActions,
  resolveMeetingActionEvidenceHref,
  validateMeetingActionResponse,
} from "@/lib/bff-v1/meetings";
import { adaptHumanInboxList } from "@/lib/bff-v1/management";
import type { HumanInboxMeetingAction } from "@/lib/v5/management/humanInbox";

const mocks = vi.hoisted(() => ({
  submit: vi.fn(),
  getTicket: vi.fn(),
}));
vi.mock("@/lib/bff-v1/meetings", async (orig) => ({
  ...(await orig<typeof import("@/lib/bff-v1/meetings")>()),
  submitMeetingActionResponse: mocks.submit,
  getMeetingActionTicket: mocks.getTicket,
}));

import {
  AdoptedActionsSection,
  MeetingActionRow,
  MeetingActionResponseCard,
  ParticipantCapabilities,
  PriorActionsSection,
} from "./MeetingActionCards";
import {
  buildMeetingPersonaNameMap,
  canAccessMeetingTicketRoute,
  formatMeetingActionWhen,
} from "./meetingDisplay";
import { describeMeetingResearchTicket } from "../researchPresentation";
import { MeetingResearchTicketsSection } from "../Lists";

const work = (over: Partial<HumanInboxMeetingAction> = {}): HumanInboxMeetingAction => ({
  ticketId: "rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  meetingId: "mtg-001",
  deliverable: "Licensed observations",
  requestedMaterial: "Licensed observations",
  acceptanceCriterion: "Readable owner artifact",
  missingInput: "Need licensed observations",
  reason: "Need licensed observations",
  responseAction: "submit",
  nextTransition: "submit",
  revision: 3,
  canRespond: true,
  ...over,
});

function wrap(ui: React.ReactElement) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>{ui}</MemoryRouter>
    </I18nextProvider>,
  );
}

describe("meeting action follow-through", () => {
  beforeEach(async () => {
    mocks.submit.mockReset();
    mocks.getTicket.mockReset();
    mocks.getTicket.mockResolvedValue({ state: "unavailable", reason: "not_mocked" });
    await i18n.changeLanguage("en-US");
  });
  afterEach(cleanup);

  it.each(["degraded", "partial", "unknown"])("does not claim an empty history for %s reads", (status) => {
    const read = normalizePriorActions([], { status, reason: "research_owner_timeout" });
    wrap(<PriorActionsSection read={read} />);
    expect(screen.getByTestId("meeting-prior-actions-degraded")).toHaveTextContent("research_owner_timeout");
    expect(screen.queryByTestId("meeting-prior-actions-empty")).toBeNull();
  });

  it("keeps empty partial pages and conflicting source statuses incomplete", () => {
    const read = normalizePriorActions([], { status: "ok" }, { status: "partial", has_more: true });
    wrap(<PriorActionsSection read={read} />);
    expect(screen.getByTestId("meeting-prior-actions-degraded")).toBeInTheDocument();
    expect(screen.getByTestId("meeting-prior-actions-has-more")).toBeInTheDocument();
    expect(screen.queryByTestId("meeting-prior-actions-empty")).toBeNull();
  });

  it.each(["/management/artifacts/artifact-shared", "https://evidence.example.test/result"])(
    "uses the same evidence authority in meeting and inbox for %s", (href) => {
      const refs = [{ kind: "research_artifact", artifact_id: href }];
      const meeting = normalizeMeetingAction({ ticket_id: "tkt-shared", evidence_refs: refs })!;
      const inbox = adaptHumanInboxList({ items: [{ kind: "meeting_action", id: "meeting_action:tkt-shared", ticket_id: "tkt-shared", evidence_refs: refs }] })!;
      expect(meeting.evidence_items?.[0].href).toBe(href);
      expect(inbox[0].meetingAction?.evidenceRefs?.[0].href).toBe(href);
    },
  );

  it("normalizes canonical M/R/B action fields: waiting_for_input, typed evidence_refs, nested downstream, live_owner_status, and dispatch_pending without ticket_id", () => {
    const submitted = normalizeMeetingAction({
      ticket_id: "rt-action-1",
      action_id: "rt-action-1",
      action_state: "waiting_for_input",
      owner: "persona-alpha",
      meeting_action: {
        meeting_id: "mtg-001",
        assignee_kind: "persona",
        deliverable: "Licensed observations",
        acceptance_criterion: "Readable owner artifact",
        due_at: "2026-11-22T00:00:00Z",
        next_review: "W48-MT1",
      },
      evidence_refs: [
        { kind: "research_artifact", artifact_id: "artifact-real", checksum: "c1" },
        { kind: "research_note", artifact_id: "note-action-1", checksum: "c2" },
      ],
      review_decision: { decision: "return", reason: "Missing observation dates" },
      input_request: { reason: "Need licensed observations", human_actor_id: "op-inbox" },
      live_owner_status: { status: "ok", action_state: "submitted" },
      downstream: {
        target: "research_tickets",
        id: "rt-action-1",
        href: "/api/v1/research/tickets/rt-action-1",
      },
      revision: 3,
    })!;
    expect(submitted.state).toBe("waiting_for_input");
    expect(submitted.executed).toBe(true);
    expect(submitted.owner_label).toBe("persona-alpha");
    expect(submitted.deliverable).toBe("Licensed observations");
    expect(submitted.acceptance_criterion).toBe("Readable owner artifact");
    expect(submitted.review_reason).toBe("Missing observation dates");
    expect(submitted.missing_input).toBe("Need licensed observations");
    expect(submitted.live_owner_status?.state).toBe("submitted");
    expect(submitted.ticket_api_href).toBe("/api/v1/research/tickets/rt-action-1");
    expect(submitted.evidence_items).toEqual([
      {
        id: "artifact-real",
        kind: "research_artifact",
        checksum: "c1",
        href: "/management/artifacts/artifact-real",
      },
      {
        id: "note-action-1",
        kind: "research_note",
        checksum: "c2",
        href: null,
      },
    ]);

    const pending = normalizeMeetingAction({
      source_action_id: "chair-action-2",
      assignee: "operator",
      assignee_kind: "human",
      deliverable: "External license doc",
      acceptance_criterion: "Signed PDF",
      state: "dispatch_pending",
      dispatch_error: "research_owner_http_503",
    })!;
    expect(pending.action_id).toBe("chair-action-2");
    expect(pending.ticket_id).toBeNull();
    expect(pending.ticket_href).toBeNull();
    expect(pending.state).toBe("dispatch_pending");
    expect(pending.dispatch_error).toBe("research_owner_http_503");
    expect(pending.executed).toBe(false);
    expect(normalizeMeetingAction({})).toBeNull();
  });

  it("keeps unavailable, forbidden, partial/degraded, and empty prior actions distinct even when prior_actions is an empty array", () => {
    expect(
      normalizePriorActions([], { status: "unavailable", reason: "research_owner_unavailable" }),
    ).toEqual({
      state: "unavailable",
      reason: "research_owner_unavailable",
    });
    expect(
      normalizePriorActions([], undefined, {
        status: "unavailable",
        reason: "research_owner_http_503",
        pages: {},
      }),
    ).toEqual({
      state: "unavailable",
      reason: "research_owner_http_503",
    });
    expect(
      normalizePriorActions([], { status: "denied", reason: "research_owner_http_403" }),
    ).toEqual({
      state: "forbidden",
      reason: "research_owner_http_403",
    });
    expect(
      normalizePriorActions([], {
        status: "not_recorded",
        reason: "meeting_actions_not_recorded",
      }),
    ).toEqual({
      state: "ok",
      items: [],
    });
    expect(normalizePriorActions({ status: "unavailable", reason: "owner_down" })).toEqual({
      state: "unavailable",
      reason: "owner_down",
    });
    expect(normalizePriorActions({ status: "forbidden" })?.state).toBe("forbidden");
    expect(normalizePriorActions([])).toEqual({ state: "ok", items: [] });
    expect(normalizePriorActions(undefined)).toBeUndefined();
  });

  it("never shows 'none' when prior actions are unavailable", () => {
    wrap(<PriorActionsSection read={{ state: "unavailable", reason: "x" }} />);
    expect(screen.getByTestId("meeting-prior-actions-unavailable")).toBeInTheDocument();
    expect(screen.queryByTestId("meeting-prior-actions-empty")).toBeNull();
  });

  it("renders owner, deliverable, typed evidence navigation links, review reason, live owner status, and dispatch_pending without fake ticket link", () => {
    const a = normalizeMeetingAction({
      ticket_id: "rt-9",
      state: "submitted",
      assignee_label: "Alice",
      deliverable: "Fee report",
      due_at: "2026-11-30T00:00:00Z",
      evidence_refs: [
        { kind: "research_artifact", artifact_id: "artifact-fee-1", checksum: "sha1" },
        { kind: "research_note", artifact_id: "note-action-fee-1", checksum: "sha2" },
      ],
      review_decision: { decision: "return", reason: "Needs sources" },
      live_owner_status: { status: "ok", action_state: "accepted" },
    })!;
    const pending = normalizeMeetingAction({
      source_action_id: "chair-pending-1",
      assignee: "operator",
      deliverable: "Pending dispatch work",
      state: "dispatch_pending",
      dispatch_error: "research_owner_http_503",
    })!;
    wrap(<PriorActionsSection read={{ state: "ok", items: [a, pending] }} />);
    expect(screen.getAllByTestId("meeting-action-owner")[0]).toHaveTextContent("Alice");
    expect(screen.getAllByTestId("meeting-action-state")[0]).toHaveTextContent("Accepted");
    expect(screen.getAllByTestId("meeting-action-result")[0]).toHaveTextContent(
      /accepted by the reviewer/i,
    );
    expect(screen.getAllByTestId("meeting-action-result")[1]).toHaveTextContent(/dispatch pending/i);
    const links = screen.getByTestId("meeting-action-evidence").querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/management/artifacts/artifact-fee-1");
    expect(screen.getByTestId("meeting-action-evidence")).toHaveTextContent("note-action-fee-1");
    expect(screen.getByText("Needs sources")).toBeInTheDocument();
    expect(screen.getByTestId("meeting-action-live-status")).toHaveTextContent("Accepted");
    expect(screen.getAllByTestId("meeting-action-state")[0]).toContainElement(
      screen.getByTestId("meeting-action-live-status"),
    );
    expect(screen.queryByText("Live ticket status")).toBeNull();
    expect(screen.getAllByTestId("meeting-action-technical")[0]).toHaveTextContent("state: submitted");
    expect(screen.getAllByTestId("meeting-action-technical")[0]).toHaveTextContent("live_state: accepted");
    expect(screen.getByTestId("meeting-action-dispatch-error")).toHaveTextContent(
      /research_owner_http_503/,
    );
    expect(
      screen.getByTestId("meeting-action-chair-pending-1").querySelector("a"),
    ).toBeNull();
  });

  it.each(["unavailable", "forbidden", undefined])("keeps in-round history separate from %s live progress", status => {
    const receipt = normalizeMeetingAction({
      ticket_id: "rt-round", state: "submitted", required_actor: "operator", revision: 2,
      live_owner_status: status ? { status, state: "accepted", revision: 3 } : undefined,
    })!;
    const meeting = { ...hostedShape.operator, in_round_actions: [receipt] } as unknown as MeetingDetail;
    wrap(<AdoptedActionsSection meeting={meeting} actions={[]} decisionKind="retain_pool"
      noActionReason="Pool meets target" canAccessTicketRoute />);
    expect(screen.getByTestId("meeting-retain-pool-decision")).toHaveTextContent("Pool meets target");
    expect(screen.getByTestId("meeting-action-at-meeting")).toHaveTextContent("Revision 2 · Submitted");
    expect(screen.getByTestId("meeting-action-current")).toHaveTextContent("cannot be confirmed");
    expect(screen.getByTestId("meeting-action-state")).toHaveTextContent("Status unavailable");
    expect(screen.queryByTestId("meeting-action-next")).toBeNull();
    expect(screen.queryByTestId("meeting-action-result")).toBeNull();
    expect(mocks.getTicket).not.toHaveBeenCalled();
  });

  it("shows the chair's reason when no task was adopted and distinguishes a decision to retain the pool in en-US and zh-TW", async () => {
    wrap(<AdoptedActionsSection actions={[]} noActionReason="Pool retained" />);
    expect(screen.getByTestId("meeting-adopted-actions-empty")).toHaveTextContent("Pool retained");
    cleanup();
    wrap(
      <AdoptedActionsSection
        actions={[]}
        decisionKind="retain_pool"
        noActionReason="Current pool Sharpe meets target"
      />,
    );
    expect(screen.getByTestId("meeting-retain-pool-decision")).toHaveTextContent(
      "Chair decision to retain current strategy pool: Current pool Sharpe meets target",
    );
    cleanup();
    await i18n.changeLanguage("zh-TW");
    wrap(<AdoptedActionsSection actions={[]} />);
    expect(screen.getByTestId("meeting-adopted-actions-empty")).toHaveTextContent("沒有記錄採納的工作");
  });

  it("translates real capability status rows (restricted_data, advisory_only, owner_unavailable, allowed) without leaking persona ids in anonymised rounds", async () => {
    const items = [
      {
        label: "P1",
        persona_id: "persona-secret-1",
        persona_display_name: "Alpha Secret",
        status: "restricted_data",
        reason: "deliverable_data_not_accessible",
        can_receive_persona_action: false,
        limits: [],
      },
      {
        label: "P2",
        persona_id: "persona-secret-2",
        status: "advisory_only",
        reason: "persona_not_enrolled_for_daily_execution",
        can_receive_persona_action: false,
        limits: [],
      },
      {
        label: "P3",
        persona_id: "persona-secret-3",
        status: "owner_unavailable",
        reason: "capability_owner_unavailable",
        can_receive_persona_action: false,
        limits: [],
      },
      {
        label: "P4",
        persona_id: "persona-secret-4",
        status: "allowed",
        reason: "owner_access_and_daily_workflow_verified",
        can_receive_persona_action: true,
        allowed_deliverables: ["research_note"],
        limits: [],
      },
    ];
    wrap(<ParticipantCapabilities items={items} revealed={false} />);
    const capSection = screen.getByTestId("meeting-capabilities");
    expect(capSection).not.toHaveTextContent("persona-secret-1");
    expect(capSection).not.toHaveTextContent("Alpha Secret");
    expect(capSection).not.toHaveTextContent("No limits recorded");
    expect(capSection).toHaveTextContent(/Restricted data/);
    expect(capSection).toHaveTextContent(/Advisory only/);
    expect(capSection).toHaveTextContent(/Capability owner unavailable/);
    expect(capSection).toHaveTextContent(/Can execute assigned research in the daily cycle/);
    expect(capSection).toHaveTextContent(/research_note/);
    cleanup();
    wrap(<ParticipantCapabilities items={items} revealed />);
    expect(screen.getByTestId("meeting-capabilities")).toHaveTextContent("persona-secret-1");
    expect(screen.getByTestId("meeting-capabilities")).toHaveTextContent("Alpha Secret");
  });

  for (const locale of ["en-US", "zh-TW"]) {
    it(`renders the redacted hosted owner, source requirements and relative review in ${locale}`, async () => {
      await i18n.changeLanguage(locale);
      const meeting = hostedShape.operator as unknown as MeetingDetail;
      const action = normalizeMeetingAction(hostedShape.ticket)!;
      const chair = locale === "zh-TW" ? "主席" : "Chair";
      wrap(
        <ul>
          <MeetingActionRow
            action={action}
            meeting={meeting}
            canAccessTicketRoute={canAccessMeetingTicketRoute({ roles: ["operator"], loading: false })}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(chair);
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(chair);
      const requirement = screen.getByTestId("meeting-action-criterion");
      expect(requirement.querySelectorAll("li")).toHaveLength(7);
      expect(requirement.querySelector("details p")).toHaveTextContent(action.acceptance_criterion!);
      expect(requirement).toHaveTextContent("without imputation");
      expect(requirement).toHaveTextContent("not the evidence requirement");
      expect(requirement).toHaveTextContent("Do not change trading state or run a new backtest.");
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(locale === "zh-TW" ? "尚未執行" : "Not executed yet");
      expect(screen.getByTestId(`meeting-action-${action.action_id}`)).toHaveTextContent(locale === "zh-TW" ? "尚未指定日期" : "date not specified");
      expect(screen.getByRole("link")).toHaveAttribute("href", `/management/human-inbox/${encodeURIComponent(`meeting_action:${action.ticket_id}`)}`);
      cleanup();
      // Same original work order and role in Inbox, with the existing denial of writes.
      wrap(<MeetingActionResponseCard work={work({ owner: action.owner_id!, assigneeKind: "persona",
        deliverable: action.deliverable!, requestedMaterial: action.deliverable!, acceptanceCriterion: action.acceptance_criterion!,
        nextReview: action.next_review!, requiredActor: action.required_actor!, canRespond: false, responseAction: undefined })}
        meeting={meeting} initialContinuation={action} />);
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(chair);
      expect(screen.queryByTestId("inbox-meeting-action-form")).toBeNull();
    });
  }

  it("prefers an authorized returned name and preserves distinct same-role participants", () => {
    const meeting = structuredClone(hostedShape.operator) as unknown as MeetingDetail;
    meeting.participants.push({ persona_id: "persona-second-chair", role: "chair" });
    meeting.label_reveal = { ...meeting.label_reveal, "second-chair": "persona-second-chair" };
    meeting.rounds[0].positions.push({ label: "second-chair", role: "chair" });
    const first = normalizeMeetingAction(hostedShape.ticket)!;
    const second = normalizeMeetingAction({ ...hostedShape.ticket, ticket_id: "second", assignee: "persona-second-chair" })!;
    wrap(<ul><MeetingActionRow action={first} meeting={meeting} /><MeetingActionRow action={second} meeting={meeting} /></ul>);
    expect(screen.getAllByTestId("meeting-action-owner").map((el) => el.textContent)).toEqual(["Chair 1", "Chair 2"]);
    cleanup();
    wrap(<ul><MeetingActionRow action={{ ...first, owner_label: "Authorized chair name" }} meeting={meeting} /></ul>);
    expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent("Authorized chair name");
  });

  it("keeps owner and next actor anonymous even in expanded technical details and canonical Inbox continuation", () => {
    const meeting = hostedShape.viewer as unknown as MeetingDetail;
    const action = normalizeMeetingAction({ ...hostedShape.ticket, owner_display_name: "SECRET_NAME" })!;
    const { container } = wrap(<MeetingActionResponseCard work={work({ canRespond: false })}
      meeting={meeting} initialContinuation={action} />);
    for (const el of container.querySelectorAll("details")) el.open = true;
    expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent("Anonymous participant");
    expect(container).not.toHaveTextContent("SECRET_NAME");
    expect(container).not.toHaveTextContent("persona-redacted-chair");
  });

  for (const locale of ["en-US", "zh-TW"]) {
    it(`shows only current inbox work and the latest human submission with meeting context in ${locale}`, async () => {
      await i18n.changeLanguage(locale);
      const zh = locale === "zh-TW";
      const meeting = hostedShape.operator as unknown as MeetingDetail;
      const assignment = work({
        meetingId: meeting.meeting_id, state: "open", revision: 0,
        owner: "operator", assignee: "operator", assigneeKind: "human", requiredActor: "operator",
        humanRequirement: "Supply licensed excerpt",
      });
      const receipt = normalizeMeetingAction({
        meeting_id: meeting.meeting_id, ticket_id: assignment.ticketId,
        assignee: "operator", assignee_kind: "human", human_requirement: assignment.humanRequirement,
        action_state: "submitted", revision: 1, required_actor: "consultation-svc",
      })!;
      const expectCurrent = (revision: number, state: string, next: string) => {
        const card = screen.getByTestId("inbox-meeting-action-card");
        expect(screen.queryByTestId("meeting-action-timeline")).toBeNull();
        expect(card).not.toHaveTextContent(/開會當時|At the meeting|原單目前狀態無法確認|Current original ticket state cannot be confirmed/);
        expect(within(card).getByText(zh ? `第 ${revision} 版` : `Revision ${revision}`)).toBeVisible();
        expect(within(card).getByText(state)).toBeVisible();
        expect(within(card).getByText(next)).toBeVisible();
        expect(within(card).getByText("Supply licensed excerpt")).toBeVisible();
        expect(screen.getByTestId("meeting-action-next").textContent).toBe(next);
        expect(within(card).getAllByRole("link")).toHaveLength(1);
        expect(screen.getByTestId("inbox-meeting-action-meeting-link")).toHaveAttribute(
          "href", `/management/meetings/${meeting.meeting_id}?action=${assignment.ticketId}`,
        );
      };
      const expectSubmitted = () => expectCurrent(1,
        zh ? "已提交，尚未驗收" : "Submitted, not yet accepted",
        zh ? "下一步：等待下次會議審查驗收" : "Next: awaiting review at the next meeting",
      );

      mocks.submit.mockResolvedValueOnce({ state: "ok", action: receipt, replayed: false });
      wrap(<MeetingActionResponseCard meeting={meeting} work={assignment} />);
      expectCurrent(0, zh ? "待處理" : "Open",
        zh ? "下一步：由 人類負責人 執行並提交佐證" : "Next: pending execution and evidence submission by Human owner");
      expect(mocks.getTicket).not.toHaveBeenCalled();
      const form = screen.getByTestId("inbox-meeting-action-form");
      fireEvent.change(form.querySelector("input")!, { target: { value: "Excerpt" } });
      fireEvent.change(form.querySelector("textarea")!, { target: { value: "Licensed observations" } });
      fireEvent.click(screen.getByTestId("inbox-meeting-action-submit"));
      await screen.findByTestId("inbox-meeting-action-saved");
      // The normal GET failed. The PATCH receipt is current, never a meeting snapshot.
      expectSubmitted();
      expect(screen.queryByTestId("inbox-meeting-action-missing")).toBeNull();
      expect(screen.queryByTestId("inbox-meeting-action-form")).toBeNull();
      expect(mocks.submit).toHaveBeenCalledTimes(1);
      expect(mocks.submit.mock.calls[0][0]).toMatchObject({ ticketId: assignment.ticketId, revision: 0 });
      cleanup();
      wrap(<MeetingActionResponseCard meeting={meeting} initialContinuation={receipt}
        work={{ ...assignment, canRespond: false, state: "submitted", revision: 1, requiredActor: "consultation-svc" }} />);
      expectSubmitted();
      expect(mocks.getTicket).toHaveBeenCalledTimes(1);
    });

    it(`keeps Persona ownership while a human supplies input and returns to the same Persona in ${locale}`, async () => {
      await i18n.changeLanguage(locale);
      const meeting = hostedShape.operator as unknown as MeetingDetail;
      const pid = hostedShape.ticket.assignee;
      const continuation = normalizeMeetingAction({ ticket_id: work().ticketId, meeting_id: meeting.meeting_id,
        assignee: pid, assignee_kind: "persona", action_state: "in_progress", revision: 4, required_actor: pid })!;
      const receipt = normalizeMeetingAction({ ticket_id: work().ticketId, action_state: "in_progress" });
      mocks.submit.mockResolvedValue({ state: "ok", action: receipt, replayed: false });
      mocks.getTicket.mockResolvedValue({ state: "ok", data: continuation });
      wrap(<MeetingActionResponseCard meeting={meeting} work={work({ meetingId: meeting.meeting_id, owner: pid, assignee: pid,
        assigneeKind: "persona", state: "waiting_for_input", responseAction: "provide_input",
        requiredActor: "operator", resumesWith: pid, humanRequirement: "Only the account holder can supply licensed observations" })} />);
      const chair = locale === "zh-TW" ? "主席" : "Chair";
      expect(screen.queryByTestId("meeting-action-timeline")).toBeNull();
      expect(screen.getByText(locale === "zh-TW" ? "第 3 版" : "Revision 3")).toBeVisible();
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(chair);
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(locale === "zh-TW" ? "人類負責人" : "Human owner");
      expect(screen.getByTestId("inbox-meeting-action-resumes")).toHaveTextContent(chair);
      const form = screen.getByTestId("inbox-meeting-action-form");
      fireEvent.change(form.querySelector("input")!, { target: { value: "Licensed observations" } });
      fireEvent.change(form.querySelector("textarea")!, { target: { value: "Account holder supplied scoped inputs" } });
      fireEvent.click(screen.getByTestId("inbox-meeting-action-submit"));
      await waitFor(() => expect(screen.getByTestId("inbox-meeting-action-saved")).toBeInTheDocument());
      expect(screen.getByRole("heading", { name: locale === "zh-TW" ? "會議工作" : "Meeting work order" })).toBeInTheDocument();
      expect(screen.queryByTestId("inbox-meeting-action-form")).toBeNull();
      expect(mocks.submit.mock.calls[0][0]).toMatchObject({ ticketId: work().ticketId, transition: "provide_input", revision: 3 });
      expect(screen.getByTestId("inbox-meeting-action-next-actor")).toHaveTextContent(chair);
      expect(screen.queryByTestId("meeting-action-timeline")).toBeNull();
      expect(screen.getByText(locale === "zh-TW" ? "第 4 版" : "Revision 4")).toBeVisible();
      expect(screen.getByText(locale === "zh-TW" ? "進行中" : "In progress")).toBeVisible();
      expect(screen.getByTestId("meeting-action-next")).toContainElement(screen.getByTestId("inbox-meeting-action-next-actor"));
      expect(mocks.getTicket).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(chair);
    });
  }

  it("validates fields before any write", async () => {
    expect(
      validateMeetingActionResponse({
        ticketId: "t",
        transition: "submit",
        evidenceNote: { title: "", body: "" },
      }),
    ).toBe("note_required");
    expect(
      validateMeetingActionResponse({
        ticketId: "t",
        transition: "nope",
        evidenceNote: { title: "a", body: "b" },
      }),
    ).toBe("transition");
    wrap(<MeetingActionResponseCard work={work()} meetingHref="/management/meetings/mtg-001" />);
    fireEvent.click(screen.getByTestId("inbox-meeting-action-submit"));
    expect(await screen.findByTestId("inbox-meeting-action-error")).toBeInTheDocument();
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(screen.getByTestId("inbox-meeting-action-meeting-link")).toHaveAttribute(
      "href",
      "/management/meetings/mtg-001",
    );
  });

  it("keeps typed text on failure, retries with the same idempotency key, then reads canonical ticket GET with evidence_notes body", async () => {
    const ticketId = "rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    mocks.submit
      .mockResolvedValueOnce({ state: "unavailable", reason: "timeout" })
      .mockResolvedValueOnce({
        state: "ok",
        action: normalizeMeetingAction({
          ticket_id: ticketId,
          action_state: "submitted",
          revision: 4,
          required_actor: "chair-reviewer",
        }),
        replayed: false,
      });
    mocks.getTicket.mockResolvedValueOnce({
      state: "ok",
      data: normalizeMeetingAction({
        ticket_id: ticketId,
        action_state: "submitted",
        revision: 4,
        required_actor: "chair-reviewer",
        evidence_refs: [{ kind: "research_note", artifact_id: "note-action-owner-issued" }],
        evidence_notes: [
          {
            note_id: "note-action-owner-issued",
            title: "Fees",
            body: "Attached schedule from canonical GET readback",
            source_refs: [],
          },
        ],
      })!,
    });
    const onSaved = vi.fn();
    wrap(<MeetingActionResponseCard work={work()} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Evidence title"), { target: { value: "Fees" } });
    fireEvent.change(screen.getByLabelText("Details"), {
      target: { value: "Attached schedule" },
    });
    fireEvent.click(screen.getByTestId("inbox-meeting-action-submit"));
    expect(await screen.findByTestId("inbox-meeting-action-error")).toHaveTextContent(/timeout/);
    expect(screen.getByLabelText("Details")).toHaveValue("Attached schedule");
    fireEvent.click(screen.getByTestId("inbox-meeting-action-submit"));
    await waitFor(() =>
      expect(screen.getByTestId("inbox-meeting-action-saved")).toBeInTheDocument(),
    );
    expect(mocks.submit).toHaveBeenCalledTimes(2);
    expect(mocks.submit.mock.calls[0][1]).toBe(mocks.submit.mock.calls[1][1]);
    expect(mocks.submit.mock.calls[1][0]).toMatchObject({
      ticketId,
      transition: "submit",
      revision: 3,
    });
    expect(mocks.getTicket).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("inbox-meeting-action-continuation")).toHaveTextContent(ticketId);
    expect(screen.getByTestId("inbox-meeting-action-notes")).toHaveTextContent(
      "Attached schedule from canonical GET readback",
    );
    expect(screen.getByText("Attached schedule from canonical GET readback")).toBeVisible();
    expect(screen.getByTestId("inbox-meeting-action-next-actor")).toHaveTextContent(
      "chair-reviewer",
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("consumes verbatim BFF _human_input_ticket_items fields (response_action, can_respond, resumes_with, human_requirement, requested_material) for both Persona provide_input and direct human submit", async () => {
    mocks.submit.mockResolvedValue({ state: "ok", action: null, replayed: false });
    const verbatimBffPayload = {
      data: {
        id: "human_inbox",
        items: [
          {
            id: "meeting_action:rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            inbox_id: "meeting_action:rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            item_id: "rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            kind: "meeting_action",
            inboxType: "meeting",
            inbox_type: "meeting",
            source_type: "meeting",
            source_dataset: "research_tickets",
            source_id: "rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            action_id: "rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            ticket_id: "rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            meeting_id: "mtg-001",
            title: "Supply scoped research result",
            summary: "Include observation dates",
            reason: "Include observation dates",
            human_requirement: "Only the account holder can supply licensed observations",
            requested_material: "Licensed observations",
            acceptance_criterion: "Readable owner artifact",
            owner: "op-inbox",
            assignee: "op-inbox",
            assignee_kind: "human",
            response_action: "submit",
            can_respond: true,
            resumes_with: "chair-reviewer",
            reviewer_id: "chair-reviewer",
            review_decision: { decision: "return", reason: "Include observation dates" },
            evidence_refs: [{ kind: "research_artifact", artifact_id: "old-result" }],
            required_actor: "op-inbox",
            input_request: {},
            status: "returned",
            action_state: "pending",
            owner_status: "in_progress",
            revision: 5,
            due_at: "2026-11-22T00:00:00Z",
            next_review: "W48-MT1",
            overdue: true,
            created_at: "2026-11-21T01:00:00Z",
            updated_at: "2026-11-23T01:00:00Z",
            priority: "medium",
            risk_level: "medium",
            can_decide: false,
            can_proceed: false,
            href: "/management/meetings/mtg-001?action=rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            route: "/management/meetings/mtg-001?action=rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            detail_href:
              "/management/meetings/mtg-001?action=rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            links: {
              meeting:
                "/management/meetings/mtg-001?action=rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              manageHref:
                "/management/meetings/mtg-001?action=rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              primaryObjectHref:
                "/management/meetings/mtg-001?action=rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              ticket: "/api/v1/research/tickets/rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            },
          },
        ],
      },
    };
    const adapted = adaptHumanInboxList(verbatimBffPayload)!;
    expect(adapted).toHaveLength(1);
    const ma = adapted[0].meetingAction!;
    expect(ma.responseAction).toBe("submit");
    expect(ma.canRespond).toBe(true);
    expect(ma.resumesWith).toBe("chair-reviewer");
    expect(ma.humanRequirement).toBe(
      "Only the account holder can supply licensed observations",
    );
    expect(ma.reason).toBe("Include observation dates");
    expect(ma.requestedMaterial).toBe("Licensed observations");
    expect(ma.revision).toBe(5);

    wrap(<MeetingActionResponseCard work={ma} />);
    expect(screen.getByTestId("inbox-meeting-action-missing")).toHaveTextContent(
      "Include observation dates",
    );
    expect(screen.getByTestId("inbox-meeting-action-human-requirement")).toHaveTextContent(
      "Only the account holder can supply licensed observations",
    );
    expect(screen.getByTestId("inbox-meeting-action-deliverable")).toHaveTextContent(
      "Licensed observations",
    );
    expect(screen.getByTestId("inbox-meeting-action-resumes")).toHaveTextContent("chair-reviewer");
    expect(
      screen.getByTestId("inbox-meeting-action-evidence").querySelector("a"),
    ).toHaveAttribute("href", "/management/artifacts/old-result");
    fireEvent.change(screen.getByLabelText("Evidence title"), {
      target: { value: "Corrected observations" },
    });
    fireEvent.change(screen.getByLabelText("Details"), {
      target: { value: "Added 2026-11-22 observation dates" },
    });
    fireEvent.click(screen.getByTestId("inbox-meeting-action-submit"));
    await waitFor(() => expect(mocks.submit).toHaveBeenCalled());
    expect(mocks.submit.mock.calls[0][0]).toMatchObject({
      ticketId: "rt-action-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      transition: "submit",
      revision: 5,
    });
  });

  for (const locale of ["en-US", "zh-TW"]) {
    it.each(["submit", "provide_input"])(`keeps a denied %s response neutral in ${locale}`, async (transition) => {
      await i18n.changeLanguage(locale);
      wrap(<MeetingActionResponseCard work={work({ canRespond: false, responseAction: transition })} />);
      expect(screen.getByTestId("inbox-meeting-action-view-only")).toBeInTheDocument();
      expect(screen.queryByTestId("inbox-meeting-action-form")).toBeNull();
      expect(screen.getByRole("heading", { name: locale === "zh-TW" ? "會議工作" : "Meeting work order" })).toBeInTheDocument();
    });
  }

  it("keeps the heading neutral when no permitted response transition is available", () => {
    wrap(<MeetingActionResponseCard work={work({ responseAction: "accept" })} />);
    expect(screen.getByRole("heading", { name: "Meeting work order" })).toBeInTheDocument();
    expect(screen.queryByTestId("inbox-meeting-action-form")).toBeNull();
  });

  it("returns no link for note- ids while keeping artifact, meeting, and evidence targets and rendering note title or id as text", () => {
    expect(resolveMeetingActionEvidenceHref("research_note", "note-action-1")).toBeNull();
    expect(resolveMeetingActionEvidenceHref(null, "note-fee-2026", "note-fee-2026")).toBeNull();
    expect(
      resolveMeetingActionEvidenceHref("research_artifact", "artifact-persona-paper-a81b4fd15944698341aa"),
    ).toBe("/management/artifacts/artifact-persona-paper-a81b4fd15944698341aa");
    expect(resolveMeetingActionEvidenceHref(null, "rart-20260615-001")).toBe(
      "/management/artifacts/rart-20260615-001",
    );
    expect(resolveMeetingActionEvidenceHref("meeting", "mtg-6edaff7d0ff76275")).toBe(
      "/management/meetings/mtg-6edaff7d0ff76275",
    );
    expect(
      resolveMeetingActionEvidenceHref(
        null,
        "mtg-6edaff7d0ff76275",
        "/management/meetings/mtg-6edaff7d0ff76275",
      ),
    ).toBe("/management/meetings/mtg-6edaff7d0ff76275");
    expect(resolveMeetingActionEvidenceHref(null, "evi-1217cd1c8ccc7274")).toBe(
      "/management/evidence?ref_id=evi-1217cd1c8ccc7274",
    );
    expect(resolveMeetingActionEvidenceHref(null, "evref-rart-20260615-002")).toBe(
      "/management/evidence?ref_id=evref-rart-20260615-002",
    );

    const action = normalizeMeetingAction({
      ticket_id: "rt-action-mixed-targets",
      state: "submitted",
      assignee_label: "澄川",
      deliverable: "Cross-target evidence check",
      evidence_refs: [
        { kind: "research_note", artifact_id: "note-fee-2026" },
        { kind: "research_artifact", artifact_id: "artifact-persona-paper-a81b4fd15944698341aa" },
        { kind: "meeting", artifact_id: "mtg-6edaff7d0ff76275" },
        { kind: "evidence_item", artifact_id: "evi-1217cd1c8ccc7274" },
      ],
      evidence_notes: [
        {
          note_id: "note-fee-2026",
          title: "Exchange fee schedule review note",
          body: "Verified tiered maker/taker schedule for 2026.",
          source_refs: ["artifact-persona-paper-a81b4fd15944698341aa"],
        },
      ],
    })!;

    wrap(<PriorActionsSection read={{ state: "ok", items: [action] }} />);
    const evidenceList = screen.getByTestId("meeting-action-evidence");
    expect(evidenceList).toHaveTextContent("note-fee-2026");
    expect(screen.queryByRole("link", { name: "note-fee-2026" })).toBeNull();
    expect(screen.getByTestId("meeting-action-evidence-notes")).toHaveTextContent(
      "Exchange fee schedule review note",
    );
    expect(
      screen.getByRole("link", { name: "artifact-persona-paper-a81b4fd15944698341aa" }),
    ).toHaveAttribute("href", "/management/artifacts/artifact-persona-paper-a81b4fd15944698341aa");
    expect(screen.getByRole("link", { name: "mtg-6edaff7d0ff76275" })).toHaveAttribute(
      "href",
      "/management/meetings/mtg-6edaff7d0ff76275",
    );
    expect(screen.getByRole("link", { name: "evi-1217cd1c8ccc7274" })).toHaveAttribute(
      "href",
      "/management/evidence?ref_id=evi-1217cd1c8ccc7274",
    );
  });

  for (const locale of ["zh-TW", "en-US"] as const) {
    it(`replaces roster persona ids in action cards and capabilities when a name map is passed while keeping technical details raw and Human Gate reuse unchanged (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const riskLabel = locale === "zh-TW" ? "風控官" : "Risk Officer";
      const meeting = {
        id: "mtg-c7bc36c4e4522551",
        meeting_id: "mtg-c7bc36c4e4522551",
        meeting_type: "MT-2",
        status: "closed",
        outcome: "REVIEW",
        anonymised_labels_revealed: true,
        chair_persona_id: "persona-6507750312870d03a241",
        chair_persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
        participants: [
          {
            persona_id: "persona-6507750312870d03a241",
            persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
            role: "chair",
          },
          {
            persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
          },
        ],
        rounds: [],
        case_file_items: [],
        proposals: [],
        writebacks: [],
      } as unknown as MeetingDetail;
      const personaNameMap = buildMeetingPersonaNameMap(meeting, i18n.t.bind(i18n));

      const recordedAction = normalizeMeetingAction({
        action_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
        ticket_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
        owner: "persona-6507750312870d03a241",
        assignee: "persona-6507750312870d03a241",
        assignee_kind: "persona",
        required_actor: "persona-6507750312870d03a241",
        deliverable:
          "Read-only research_note for persona-6507750312870d03a241 on artifact-persona-paper-039ad01f8bcd2b4aa466 (peer persona-outside-roster-999 excluded).",
        acceptance_criterion:
          "Verify baseline for persona-6507750312870d03a241 and persona-risk-officer.",
        next_review: "Next MT-2 optimisation review for persona-6507750312870d03a241",
        state: "open",
        revision: 0,
      })!;

      const capabilities = [
        {
          label: "role:chair|style:daily_learning_paper_momentum#1",
          persona_id: "persona-6507750312870d03a241",
          persona_display_name: "澄川｜2317 台股 Paper 學習 R2",
          status: "allowed",
          reason: "owner_access_and_daily_workflow_verified",
          can_receive_persona_action: true,
          allowed_deliverables: ["research_note"],
          limits: [],
        },
        {
          label: "role:risk_reviewer|style:risk_governance#2",
          persona_id: "persona-risk-officer",
          persona_display_name: "Risk Officer",
          status: "advisory_only",
          reason: "persona_not_enrolled_for_daily_execution",
          can_receive_persona_action: false,
          allowed_deliverables: [],
          limits: [],
        },
      ];

      const { container } = wrap(
        <div>
          <PriorActionsSection
            meeting={meeting}
            read={{ state: "ok", items: [recordedAction] }}
            personaNameMap={personaNameMap}
          />
          <AdoptedActionsSection
            meeting={meeting}
            actions={[]}
            noActionReason="Deferred for persona-6507750312870d03a241 while waiting on persona-outside-roster-999."
            personaNameMap={personaNameMap}
          />
          <ParticipantCapabilities
            meeting={meeting}
            items={capabilities}
            revealed
            personaNameMap={personaNameMap}
          />
        </div>,
      );

      for (const el of container.querySelectorAll("details")) el.open = true;

      const actionCard = screen.getByTestId("meeting-action-rt-action-ac71eba28b4007b1941a4c4adceab910");
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(
        "澄川｜2317 台股 Paper 學習 R2",
      );
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(
        "澄川｜2317 台股 Paper 學習 R2",
      );
      expect(actionCard).toHaveTextContent(
        locale === "zh-TW"
          ? "下次檢視：於 澄川｜2317 台股 Paper 學習 R2 的下一次優化會議檢視（尚未指定日期）"
          : "Next review: At 澄川｜2317 台股 Paper 學習 R2’s next Optimisation Review (date not specified)",
      );
      expect(actionCard).toHaveTextContent("artifact-persona-paper-039ad01f8bcd2b4aa466");
      expect(actionCard).toHaveTextContent("persona-outside-roster-999");
      expect(screen.getByTestId("meeting-action-criterion")).toHaveTextContent(
        `Verify baseline for 澄川｜2317 台股 Paper 學習 R2 and ${riskLabel}.`,
      );
      expect(screen.getByTestId("meeting-adopted-actions-empty")).toHaveTextContent(
        "Deferred for 澄川｜2317 台股 Paper 學習 R2 while waiting on persona-outside-roster-999.",
      );
      expect(screen.getByTestId("meeting-capability-1")).toHaveTextContent(riskLabel);

      // Technical details raw disclosures retain stored persona IDs verbatim
      const techAction = screen.getByTestId("meeting-action-technical");
      expect(techAction).toHaveTextContent("owner_id: persona-6507750312870d03a241");
      expect(techAction).toHaveTextContent(
        "next_review: Next MT-2 optimisation review for persona-6507750312870d03a241",
      );
      expect(screen.getByTestId("meeting-capability-technical-0")).toHaveTextContent(
        "persona-6507750312870d03a241",
      );
      expect(screen.getByTestId("meeting-capability-technical-1")).toHaveTextContent(
        "persona-risk-officer",
      );

      // Without a name map (Human Gate detail reuse), prose stays verbatim
      cleanup();
      wrap(
        <MeetingActionResponseCard
          work={work({
            deliverable: "Read-only research_note for persona-6507750312870d03a241",
            requestedMaterial: "Read-only research_note for persona-6507750312870d03a241",
            acceptanceCriterion: "Check persona-6507750312870d03a241 baseline.",
          })}
        />,
      );
      expect(screen.getByTestId("inbox-meeting-action-deliverable")).toHaveTextContent(
        "Read-only research_note for persona-6507750312870d03a241",
      );
      expect(screen.getByTestId("inbox-meeting-action-criterion")).toHaveTextContent(
        "Check persona-6507750312870d03a241 baseline.",
      );
    });
  }

  for (const locale of ["zh-TW", "en-US"] as const) {
    it(`preserves pre-task Human Gate / no-map formatting with meeting, actor identity, and period-less next_review in ${locale}`, async () => {
      await i18n.changeLanguage(locale);
      const humanGateMeeting = {
        meeting_id: "mtg-human-gate-regression",
        meeting_type: "MT-2",
        status: "closed",
        anonymised_labels_revealed: true,
        chair_persona_id: "persona-alpha",
        chair_persona_display_name: "Alpha",
        participants: [
          {
            persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
          },
        ],
        rounds: [],
      } as unknown as MeetingDetail;
      const chairRoleLabel = locale === "zh-TW" ? "主席" : "Chair";

      // Matches HumanGateDetail.tsx supplying meeting to MeetingActionResponseCard without personaNameMap.
      wrap(
        <MeetingActionResponseCard
          meeting={humanGateMeeting}
          work={work({
            owner: "persona-risk-officer",
            assignee: "persona-risk-officer",
            ownerDisplayName: "Risk Officer",
            assigneeKind: "persona",
            requiredActor: "persona-alpha",
            resumesWith: "persona-risk-officer",
            nextReview: "Next MT-2 optimisation review for persona-alpha",
            deliverable: "Read-only research_note for persona-alpha",
            requestedMaterial: "Read-only research_note for persona-alpha",
            acceptanceCriterion: "Check persona-alpha baseline.",
          })}
        />,
      );

      const card = screen.getByTestId("inbox-meeting-action-card");
      // Actor label and participant-resolved resumes actor keep pre-task literal "Risk Officer" (no zh-TW system normalization).
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent("Risk Officer");
      expect(screen.getByTestId("inbox-meeting-action-resumes")).toHaveTextContent("Risk Officer");
      expect(card).not.toHaveTextContent("風控官");
      // Chair-only actor without a participant row keeps pre-task role fallback (no chair_persona_display_name fallback).
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(chairRoleLabel);
      expect(screen.getByTestId("meeting-action-next")).not.toHaveTextContent("Alpha");
      // Period-less next_review stays verbatim without a personaNameMap.
      expect(card).toHaveTextContent("Next MT-2 optimisation review for persona-alpha");
      expect(card).not.toHaveTextContent("尚未指定日期");
      expect(card).not.toHaveTextContent("date not specified");
      // Prose stays verbatim.
      expect(screen.getByTestId("inbox-meeting-action-deliverable")).toHaveTextContent(
        "Read-only research_note for persona-alpha",
      );
      expect(screen.getByTestId("inbox-meeting-action-criterion")).toHaveTextContent(
        "Check persona-alpha baseline.",
      );

      // Participant-resolved owner (no ownerDisplayName) and period-terminated next_review also retain pre-task behavior.
      cleanup();
      wrap(
        <MeetingActionResponseCard
          meeting={humanGateMeeting}
          work={work({
            owner: "persona-risk-officer",
            assignee: "persona-risk-officer",
            assigneeKind: "persona",
            requiredActor: "persona-alpha",
            nextReview: "Next MT-2 optimisation review for persona-alpha.",
          })}
        />,
      );
      const secondCard = screen.getByTestId("inbox-meeting-action-card");
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent("Risk Officer");
      expect(secondCard).not.toHaveTextContent("風控官");
      expect(secondCard).toHaveTextContent(
        locale === "zh-TW"
          ? "下次檢視：於 主席 的下一次優化會議檢視（optimisation；尚未指定日期）"
          : "Next review: At Chair’s next Optimisation Review (optimisation; date not specified)",
      );
      expect(secondCard).not.toHaveTextContent("Alpha");

      // Opted-in meeting-detail caller on an unrevealed meeting still hides raw persona IDs in period-less next_review.
      cleanup();
      const unrevealedMeeting = {
        ...humanGateMeeting,
        anonymised_labels_revealed: false,
      } as unknown as MeetingDetail;
      const unrevealedAction = normalizeMeetingAction({
        ticket_id: "rt-action-unrevealed",
        owner: "persona-alpha",
        assignee_kind: "persona",
        deliverable: "research_note",
        next_review: "Next MT-2 optimisation review for persona-alpha",
        state: "open",
      })!;
      wrap(
        <ul>
          <MeetingActionRow
            action={unrevealedAction}
            meeting={unrevealedMeeting}
            personaNameMap={buildMeetingPersonaNameMap(unrevealedMeeting, i18n.t.bind(i18n))}
          />
        </ul>,
      );
      const unrevealedCard = screen.getByTestId("meeting-action-rt-action-unrevealed");
      expect(unrevealedCard).not.toHaveTextContent("persona-alpha");
      expect(unrevealedCard).not.toHaveTextContent("Alpha");
      expect(unrevealedCard).toHaveTextContent(
        locale === "zh-TW" ? "匿名參與者" : "Anonymous participant",
      );
    });
  }

  for (const locale of ["zh-TW", "en-US"] as const) {
    it(`preserves outside-roster and unresolved persona ids in revealed opted-in period-less next_review while keeping named-roster localization and unrevealed protection (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const t = i18n.t.bind(i18n);
      const revealedMeeting = {
        meeting_id: "mtg-next-review-external-id",
        meeting_type: "MT-2",
        status: "closed",
        anonymised_labels_revealed: true,
        chair_persona_id: "persona-alpha",
        chair_persona_display_name: "Alpha",
        participants: [],
        rounds: [],
      } as unknown as MeetingDetail;
      const personaNameMap = buildMeetingPersonaNameMap(revealedMeeting, t);

      // Outside-roster ID in period-less and period-terminated next_review stays as written
      const periodLessExternal = formatMeetingActionWhen(
        "Next MT-2 optimisation review for persona-outside-roster-777",
        revealedMeeting,
        t,
        personaNameMap,
      );
      expect(periodLessExternal).toBe(
        "Next MT-2 optimisation review for persona-outside-roster-777",
      );
      expect(periodLessExternal).not.toContain("Persona participant");
      expect(periodLessExternal).not.toContain("Persona 參與者");

      const periodExternal = formatMeetingActionWhen(
        "Next MT-2 optimisation review for persona-outside-roster-777.",
        revealedMeeting,
        t,
        personaNameMap,
      );
      expect(periodExternal).toBe(
        "Next MT-2 optimisation review for persona-outside-roster-777.",
      );

      // Named roster persona still localizes cleanly
      const namedRoster = formatMeetingActionWhen(
        "Next MT-2 optimisation review for persona-alpha",
        revealedMeeting,
        t,
        personaNameMap,
      );
      expect(namedRoster).toBe(
        locale === "zh-TW"
          ? "於 Alpha 的下一次優化會議檢視（尚未指定日期）"
          : "At Alpha’s next Optimisation Review (date not specified)",
      );

      // Unresolved / unnamed roster persona preserves its ID instead of generic role substitution
      const unnamedRosterMeeting = {
        ...revealedMeeting,
        participants: [
          {
            persona_id: "persona-unnamed-99",
            persona_display_name: null,
            persona_name_missing: true,
            role: "participant",
          },
        ],
      } as unknown as MeetingDetail;
      const unnamedNameMap = buildMeetingPersonaNameMap(unnamedRosterMeeting, t);
      const unresolvedRoster = formatMeetingActionWhen(
        "Next MT-2 optimisation review for persona-unnamed-99",
        unnamedRosterMeeting,
        t,
        unnamedNameMap,
      );
      expect(unresolvedRoster).toBe("Next MT-2 optimisation review for persona-unnamed-99");
      expect(unresolvedRoster).not.toContain("Persona participant");
      expect(unresolvedRoster).not.toContain("Persona 參與者");

      // Rendered MeetingActionRow keeps outside-roster ID in period-less next_review verbatim
      const externalAction = normalizeMeetingAction({
        ticket_id: "rt-action-external-next-review",
        owner: "persona-alpha",
        assignee_kind: "persona",
        deliverable: "research_note",
        next_review: "Next MT-2 optimisation review for persona-outside-roster-777",
        state: "open",
      })!;
      wrap(
        <ul>
          <MeetingActionRow
            action={externalAction}
            meeting={revealedMeeting}
            personaNameMap={personaNameMap}
          />
        </ul>,
      );
      const row = screen.getByTestId("meeting-action-rt-action-external-next-review");
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent("Alpha");
      expect(row).toHaveTextContent(
        locale === "zh-TW"
          ? "下次檢視：Next MT-2 optimisation review for persona-outside-roster-777"
          : "Next review: Next MT-2 optimisation review for persona-outside-roster-777",
      );
      expect(row).not.toHaveTextContent("Persona participant");
      expect(row).not.toHaveTextContent("Persona 參與者");

      // Unrevealed meeting still protects against leaking any persona ID in period-less next_review
      const unrevealedMeeting = {
        ...revealedMeeting,
        anonymised_labels_revealed: false,
      } as unknown as MeetingDetail;
      const unrevealedExternal = formatMeetingActionWhen(
        "Next MT-2 optimisation review for persona-outside-roster-777",
        unrevealedMeeting,
        t,
        buildMeetingPersonaNameMap(unrevealedMeeting, t),
      );
      expect(unrevealedExternal).not.toContain("persona-outside-roster-777");
      expect(unrevealedExternal).toContain(
        locale === "zh-TW" ? "匿名參與者" : "Anonymous participant",
      );
    });
  }

  for (const locale of ["zh-TW", "en-US"] as const) {
    it(`drives primary state, result, next step, and technical snapshot from live accepted revision 4 for operator and anonymous viewer (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const t = i18n.t.bind(i18n);
      const ticketId = "rt-action-16f4b51de06f6629684a6ab4402dbc5a";
      const chairId = "persona-ee7112a829d38b9135ac";
      const chairName = "恆岳｜2330 台股 Paper 學習 R1";
      const operatorMeeting = {
        ...structuredClone(hostedShape.operator),
        meeting_id: "mtg-34ee6bcfe9cf8d22",
        chair_persona_id: chairId,
        chair_persona_display_name: chairName,
        label_reveal: { "role:chair|style:quality": chairId },
        participants: [
          { persona_id: chairId, persona_display_name: chairName, role: "chair" },
          { persona_id: "persona-risk-officer", persona_display_name: "Risk Officer", role: "risk_reviewer" },
        ],
      } as unknown as MeetingDetail;
      const personaNameMap = buildMeetingPersonaNameMap(operatorMeeting, t);

      const rawOperatorAction = {
        action_id: ticketId,
        ticket_id: ticketId,
        meeting_id: "mtg-34ee6bcfe9cf8d22",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        acceptance_criterion: "Verify baseline key and pool health without changing trading state.",
        next_review: `Next MT-1 pool evolution review for ${chairId}.`,
        state: "open",
        required_actor: chairId,
        overdue: true,
        revision: 0,
        evidence_refs: [],
        evidence_available: false,
        live_owner_status: {
          status: "ok",
          ticket: {
            action_id: ticketId,
            ticket_id: ticketId,
            state: "accepted",
            revision: 4,
            required_actor: null,
            overdue: false,
            evidence_refs: [
              {
                kind: "research_note",
                artifact_id: "note-action-rev4-accepted",
                checksum: "80cde747e5b5beafaf37d76089ce3688e18130462385d7276e9686e07648e083",
              },
            ],
            review_decision: {
              decision: "accept",
              review_source: "mtg-10c3352ec89c3bfd",
              reviewed_at: "2026-12-02T22:56:44Z",
              reviewed_by: "consultation-svc",
              submission_revision: 3,
            },
          },
        },
      };
      const snapshotBefore = structuredClone(rawOperatorAction);
      const operatorAction = normalizeMeetingAction(rawOperatorAction)!;

      const { container: opContainer } = wrap(
        <AdoptedActionsSection
          meeting={operatorMeeting}
          actions={[operatorAction]}
          personaNameMap={personaNameMap}
          canAccessTicketRoute={canAccessMeetingTicketRoute({ roles: ["operator"], loading: false })}
        />,
      );
      for (const el of opContainer.querySelectorAll("details")) el.open = true;

      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(
        locale === "zh-TW" ? "已驗收" : "Accepted",
      );
      expect(screen.getByTestId("meeting-action-state")).toContainElement(
        screen.getByTestId("meeting-action-live-status"),
      );
      expect(
        screen.queryByText(locale === "zh-TW" ? "即時工單狀態" : "Live ticket status"),
      ).toBeNull();
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(
        locale === "zh-TW" ? "審查者已驗收" : "Accepted by the reviewer",
      );
      expect(screen.queryByTestId("meeting-action-next")).toBeNull();
      expect(screen.queryByTestId("meeting-action-overdue")).toBeNull();
      expect(screen.queryByTestId("meeting-action-evidence-unavailable")).toBeNull();
      expect(screen.getByTestId("meeting-action-evidence")).toHaveTextContent(
        "note-action-rev4-accepted",
      );
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(chairName);
      const opTech = screen.getByTestId("meeting-action-technical");
      expect(opTech).toHaveTextContent("state: open");
      expect(opTech).toHaveTextContent("revision: 0");
      expect(opTech).toHaveTextContent("live_state: accepted");
      expect(opTech).toHaveTextContent("live_revision: 4");
      expect(screen.getByRole("link")).toHaveAttribute(
        "href",
        `/management/human-inbox/${encodeURIComponent(`meeting_action:${ticketId}`)}`,
      );
      expect(rawOperatorAction).toEqual(snapshotBefore);

      // Anonymous unrevealed viewer sees the same accepted primary review with no pending next step
      // and zero leaked identity or direct Research ticket href.
      cleanup();
      const viewerMeeting = {
        ...structuredClone(hostedShape.viewer),
        meeting_id: "mtg-34ee6bcfe9cf8d22",
        anonymised_labels_revealed: false,
        label_reveal: {},
      } as unknown as MeetingDetail;
      const viewerAction = normalizeMeetingAction({
        ...rawOperatorAction,
        owner: null,
        assignee: null,
        owner_id: null,
        owner_label: "#?",
        required_actor: "#?",
        next_review: "Next MT-1 pool evolution review for #?.",
      })!;

      const { container: viewerContainer } = wrap(
        <AdoptedActionsSection
          meeting={viewerMeeting}
          actions={[viewerAction]}
          personaNameMap={buildMeetingPersonaNameMap(viewerMeeting, t)}
        />,
      );
      for (const el of viewerContainer.querySelectorAll("details")) el.open = true;

      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(
        locale === "zh-TW" ? "已驗收" : "Accepted",
      );
      expect(screen.getByTestId("meeting-action-state")).toContainElement(
        screen.getByTestId("meeting-action-live-status"),
      );
      expect(
        screen.queryByText(locale === "zh-TW" ? "即時工單狀態" : "Live ticket status"),
      ).toBeNull();
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(
        locale === "zh-TW" ? "審查者已驗收" : "Accepted by the reviewer",
      );
      expect(screen.queryByTestId("meeting-action-next")).toBeNull();
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(
        locale === "zh-TW" ? "匿名參與者" : "Anonymous participant",
      );
      expect(viewerContainer).not.toHaveTextContent(chairId);
      expect(viewerContainer).not.toHaveTextContent(chairName);
      expect(viewerContainer.querySelector('a[href*="/api/v1/research/tickets/"]')).toBeNull();
      expect(viewerContainer.querySelector('a[href*="/management/human-inbox/"]')).toBeNull();
      expect(
        screen.queryByRole("link", {
          name: locale === "zh-TW" ? "開啟原始工單" : "Open the original ticket",
        }),
      ).toBeNull();
      const viewerTech = screen.getByTestId("meeting-action-technical");
      expect(viewerTech).toHaveTextContent("state: open");
      expect(viewerTech).toHaveTextContent("revision: 0");
      expect(viewerTech).toHaveTextContent("live_state: accepted");
      expect(viewerTech).toHaveTextContent("live_revision: 4");
    });

    it(`renders live submitted awaiting review and live returned status + reason on frozen open snapshots (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const t = i18n.t.bind(i18n);
      const chairId = "persona-ee7112a829d38b9135ac";
      const chairName = "恆岳｜2330 台股 Paper 學習 R1";
      const meeting = {
        ...structuredClone(hostedShape.operator),
        meeting_id: "mtg-34ee6bcfe9cf8d22",
        chair_persona_id: chairId,
        chair_persona_display_name: chairName,
        participants: [{ persona_id: chairId, persona_display_name: chairName, role: "chair" }],
      } as unknown as MeetingDetail;
      const personaNameMap = buildMeetingPersonaNameMap(meeting, t);

      // 1. Live submitted with live reviewer actor
      const liveSubmitted = normalizeMeetingAction({
        ticket_id: "rt-action-live-submitted",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        state: "open",
        required_actor: chairId,
        revision: 0,
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "submitted",
            revision: 3,
            required_actor: "chair-reviewer",
          },
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow action={liveSubmitted} meeting={meeting} personaNameMap={personaNameMap} />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(
        locale === "zh-TW" ? "已提交，尚未驗收" : "Submitted, not yet accepted",
      );
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(
        locale === "zh-TW"
          ? "已提交，等待審查（尚未驗收）"
          : "Submitted; awaiting review (not accepted yet)",
      );
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent("chair-reviewer");
      expect(screen.getByTestId("meeting-action-state")).toContainElement(
        screen.getByTestId("meeting-action-live-status"),
      );
      expect(
        screen.queryByText(locale === "zh-TW" ? "即時工單狀態" : "Live ticket status"),
      ).toBeNull();
      expect(screen.getByTestId("meeting-action-technical")).toHaveTextContent("state: open");

      // 2. Live submitted with required_actor: null does not carry stale frozen assignee forward
      cleanup();
      const liveSubmittedNoNext = normalizeMeetingAction({
        ticket_id: "rt-action-live-submitted-null-actor",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        state: "open",
        required_actor: chairId,
        revision: 0,
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "submitted",
            revision: 3,
            required_actor: null,
          },
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow
            action={liveSubmittedNoNext}
            meeting={meeting}
            personaNameMap={personaNameMap}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(
        locale === "zh-TW"
          ? "已提交，等待審查（尚未驗收）"
          : "Submitted; awaiting review (not accepted yet)",
      );
      expect(screen.queryByTestId("meeting-action-next")).toBeNull();

      // 3. Live returned shows returning status, live review reason, and live required actor
      cleanup();
      const liveReturned = normalizeMeetingAction({
        ticket_id: "rt-action-live-returned",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        state: "open",
        required_actor: "operator",
        revision: 0,
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "returned",
            revision: 2,
            required_actor: chairId,
            review_decision: {
              decision: "return",
              reason: `Missing observation dates for ${chairId}`,
            },
          },
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow action={liveReturned} meeting={meeting} personaNameMap={personaNameMap} />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(
        locale === "zh-TW" ? "退回修正" : "Returned for correction",
      );
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(
        locale === "zh-TW" ? "審查者已退回" : "Returned by the reviewer",
      );
      expect(screen.getByTestId("meeting-action-review-reason")).toHaveTextContent(
        `Missing observation dates for ${chairName}`,
      );
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(chairName);
      expect(screen.getByTestId("meeting-action-state")).toContainElement(
        screen.getByTestId("meeting-action-live-status"),
      );
      expect(
        screen.queryByText(locale === "zh-TW" ? "即時工單狀態" : "Live ticket status"),
      ).toBeNull();
      expect(screen.getByTestId("meeting-action-technical")).toHaveTextContent("state: open");
    });

    it(`never presents denied, unavailable, missing, unknown, or dispatch_pending live reads as acceptance and preserves historic snapshots and Human Gate view (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const meeting = hostedShape.operator as unknown as MeetingDetail;
      const openText = locale === "zh-TW" ? "待處理" : "Open";
      const notExecutedText = locale === "zh-TW" ? "尚未執行" : "Not executed yet";
      const acceptedText = locale === "zh-TW" ? "已驗收" : "Accepted";

      // 1. Denied live read with stray accepted state must stay open/not executed and show forbidden row
      const deniedAction = normalizeMeetingAction({
        ...hostedShape.ticket,
        ticket_id: "rt-action-live-denied",
        live_owner_status: {
          status: "denied",
          action_state: "accepted",
          reason: "research_owner_http_403",
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow action={deniedAction} meeting={meeting} />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(openText);
      expect(screen.getByTestId("meeting-action-state")).not.toHaveTextContent(acceptedText);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(notExecutedText);
      expect(screen.getByTestId("meeting-action-next")).toBeInTheDocument();
      expect(screen.getByTestId("meeting-action-live-status")).toHaveTextContent(
        locale === "zh-TW" ? "無權限讀取即時工單狀態" : "Live ticket status permission denied",
      );
      expect(screen.getByTestId("meeting-action-state")).not.toContainElement(
        screen.getByTestId("meeting-action-live-status"),
      );
      expect(
        screen.getByText(locale === "zh-TW" ? "即時工單狀態" : "Live ticket status"),
      ).toBeInTheDocument();

      // 2. Unavailable live read with stray accepted ticket must stay open/not executed and show unavailable row
      cleanup();
      const unavailableAction = normalizeMeetingAction({
        ...hostedShape.ticket,
        ticket_id: "rt-action-live-unavailable",
        live_owner_status: {
          status: "unavailable",
          reason: "research_owner_http_503",
          ticket: { state: "accepted", revision: 4, required_actor: null },
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow action={unavailableAction} meeting={meeting} />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(openText);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(notExecutedText);
      expect(screen.getByTestId("meeting-action-next")).toBeInTheDocument();
      expect(screen.getByTestId("meeting-action-live-status")).toHaveTextContent(
        "research_owner_http_503",
      );

      // 3. Missing/unknown live lifecycle values preserve frozen snapshot behavior
      for (const liveOwnerStatus of [
        null,
        { status: "ok" },
        { status: "ok", action_state: "unknown" },
        { status: "not_recorded", action_state: "accepted" },
      ]) {
        cleanup();
        const fallbackAction = normalizeMeetingAction({
          ...hostedShape.ticket,
          ticket_id: "rt-action-live-fallback",
          live_owner_status: liveOwnerStatus,
        })!;
        wrap(
          <ul>
            <MeetingActionRow action={fallbackAction} meeting={meeting} />
          </ul>,
        );
        expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(openText);
        expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(notExecutedText);
        expect(screen.getByTestId("meeting-action-next")).toBeInTheDocument();
        expect(screen.getByTestId("meeting-action-rt-action-live-fallback")).not.toHaveTextContent(
          acceptedText,
        );
      }

      // 4. dispatch_pending without a real ticket ignores stray live status
      cleanup();
      const pendingAction = normalizeMeetingAction({
        source_action_id: "chair-pending-stray-live",
        assignee: "operator",
        deliverable: "External filing",
        state: "dispatch_pending",
        dispatch_error: "research_owner_http_503",
        live_owner_status: { status: "ok", action_state: "accepted" },
      })!;
      wrap(
        <ul>
          <MeetingActionRow action={pendingAction} meeting={meeting} />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(
        locale === "zh-TW" ? "待分派工單" : "Dispatch pending",
      );
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(
        locale === "zh-TW" ? "工單分派待完成" : "Ticket dispatch pending",
      );

      // 5. Historic snapshot (no adopted actions) and shared Human Gate card remain intact
      cleanup();
      const historicalMeeting = hostedShape.historical as unknown as MeetingDetail;
      wrap(<AdoptedActionsSection meeting={historicalMeeting} actions={[]} />);
      expect(screen.getByTestId("meeting-adopted-actions-empty")).toBeInTheDocument();

      cleanup();
      wrap(
        <MeetingActionResponseCard
          meeting={meeting}
          work={work({
            state: "open",
            canRespond: false,
            responseAction: undefined,
            requiredActor: hostedShape.ticket.assignee,
            owner: hostedShape.ticket.assignee,
            assigneeKind: "persona",
          })}
        />,
      );
      expect(screen.getByTestId("inbox-meeting-action-state")).toHaveTextContent(openText);
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(openText);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(notExecutedText);
      expect(screen.queryByTestId("inbox-meeting-action-form")).toBeNull();
    });

    it(`keeps live ok required_actor authoritative when state is unchanged and preserves explicit snapshot executed provenance under invalid live reads (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const t = i18n.t.bind(i18n);
      const chairId = "persona-ee7112a829d38b9135ac";
      const chairName = "恆岳｜2330 台股 Paper 學習 R1";
      const meeting = {
        ...structuredClone(hostedShape.operator),
        meeting_id: "mtg-34ee6bcfe9cf8d22",
        chair_persona_id: chairId,
        chair_persona_display_name: chairName,
        participants: [{ persona_id: chairId, persona_display_name: chairName, role: "chair" }],
      } as unknown as MeetingDetail;
      const personaNameMap = buildMeetingPersonaNameMap(meeting, t);
      const submittedBadge = locale === "zh-TW" ? "已提交，尚未驗收" : "Submitted, not yet accepted";
      const submittedResult =
        locale === "zh-TW"
          ? "已提交，等待審查（尚未驗收）"
          : "Submitted; awaiting review (not accepted yet)";
      const inProgressBadge = locale === "zh-TW" ? "進行中" : "In progress";
      const executedResult = locale === "zh-TW" ? "已執行" : "Executed";
      const notExecutedResult = locale === "zh-TW" ? "尚未執行" : "Not executed yet";
      const acceptedBadge = locale === "zh-TW" ? "已驗收" : "Accepted";
      const acceptedResult = locale === "zh-TW" ? "審查者已驗收" : "Accepted by the reviewer";

      // 1a. Same lifecycle state with live required_actor: null clears frozen required_actor
      const sameStateNullActor = normalizeMeetingAction({
        ticket_id: "rt-action-same-state-null-actor",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        state: "submitted",
        revision: 3,
        required_actor: "old-reviewer",
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "submitted",
            revision: 4,
            required_actor: null,
          },
        },
      })!;
      const { container: sameStateContainer } = wrap(
        <ul>
          <MeetingActionRow
            action={sameStateNullActor}
            meeting={meeting}
            personaNameMap={personaNameMap}
          />
        </ul>,
      );
      for (const el of sameStateContainer.querySelectorAll("details")) el.open = true;
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(submittedBadge);
      expect(screen.getByTestId("meeting-action-state")).toContainElement(
        screen.getByTestId("meeting-action-live-status"),
      );
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(submittedResult);
      expect(screen.queryByTestId("meeting-action-next")).toBeNull();
      const sameStateTech = screen.getByTestId("meeting-action-technical");
      expect(sameStateTech).toHaveTextContent("required_actor: old-reviewer");
      expect(sameStateTech).toHaveTextContent("revision: 3");
      expect(sameStateTech).toHaveTextContent("live_state: submitted");
      expect(sameStateTech).toHaveTextContent("live_revision: 4");

      // 1b. Same lifecycle state with updated live required_actor supersedes frozen required_actor
      cleanup();
      const sameStateUpdatedActor = normalizeMeetingAction({
        ticket_id: "rt-action-same-state-new-actor",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        state: "submitted",
        revision: 3,
        required_actor: "old-reviewer",
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "submitted",
            revision: 4,
            required_actor: "new-reviewer",
          },
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow
            action={sameStateUpdatedActor}
            meeting={meeting}
            personaNameMap={personaNameMap}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent("new-reviewer");
      expect(screen.getByTestId("meeting-action-next")).not.toHaveTextContent("old-reviewer");

      // 1c. Unrevealed viewer preserves live required_actor: null (no fabricated "#?" next step)
      //     and still redacts a live persona required_actor without leaking identity
      cleanup();
      const viewerMeeting = {
        ...structuredClone(hostedShape.viewer),
        meeting_id: "mtg-34ee6bcfe9cf8d22",
        anonymised_labels_revealed: false,
        label_reveal: {},
      } as unknown as MeetingDetail;
      const viewerSameStateNull = projectMeetingActionIdentity(
        normalizeMeetingAction({
          ticket_id: "rt-action-viewer-same-state-null",
          owner: chairId,
          assignee: chairId,
          assignee_kind: "persona",
          deliverable: "research_note",
          state: "submitted",
          revision: 3,
          required_actor: chairId,
          live_owner_status: {
            status: "ok",
            ticket: {
              state: "submitted",
              revision: 4,
              required_actor: null,
            },
          },
        })!,
        viewerMeeting,
      );
      expect(viewerSameStateNull.live_owner_status?.required_actor).toBeNull();
      const { container: viewerNullContainer } = wrap(
        <ul>
          <MeetingActionRow
            action={viewerSameStateNull}
            meeting={viewerMeeting}
            personaNameMap={buildMeetingPersonaNameMap(viewerMeeting, t)}
          />
        </ul>,
      );
      expect(screen.queryByTestId("meeting-action-next")).toBeNull();
      expect(viewerNullContainer).not.toHaveTextContent(chairId);
      expect(viewerNullContainer).not.toHaveTextContent(chairName);

      cleanup();
      const viewerLivePersona = projectMeetingActionIdentity(
        normalizeMeetingAction({
          ticket_id: "rt-action-viewer-live-persona",
          owner: chairId,
          assignee: chairId,
          assignee_kind: "persona",
          deliverable: "research_note",
          state: "open",
          revision: 0,
          required_actor: "operator",
          live_owner_status: {
            status: "ok",
            ticket: {
              state: "returned",
              revision: 2,
              required_actor: chairId,
            },
          },
        })!,
        viewerMeeting,
      );
      const { container: viewerLivePersonaContainer } = wrap(
        <ul>
          <MeetingActionRow
            action={viewerLivePersona}
            meeting={viewerMeeting}
            personaNameMap={buildMeetingPersonaNameMap(viewerMeeting, t)}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(
        locale === "zh-TW" ? "匿名參與者" : "Anonymous participant",
      );
      expect(viewerLivePersonaContainer).not.toHaveTextContent(chairId);
      expect(viewerLivePersonaContainer).not.toHaveTextContent(chairName);

      // 2a. Explicit snapshot executed: true is preserved when live owner read is unavailable with stray accepted ticket
      cleanup();
      const explicitExecutedUnavailable = normalizeMeetingAction({
        ticket_id: "rt-action-explicit-executed-503",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        state: "in_progress",
        executed: true,
        revision: 1,
        required_actor: chairId,
        live_owner_status: {
          status: "unavailable",
          reason: "research_owner_http_503",
          ticket: { state: "accepted", revision: 4, required_actor: null },
        },
      })!;
      expect(explicitExecutedUnavailable.executed).toBe(true);
      wrap(
        <ul>
          <MeetingActionRow
            action={explicitExecutedUnavailable}
            meeting={meeting}
            personaNameMap={personaNameMap}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(inProgressBadge);
      expect(screen.getByTestId("meeting-action-state")).not.toHaveTextContent(acceptedBadge);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(executedResult);
      expect(screen.getByTestId("meeting-action-live-status")).toHaveTextContent(
        "research_owner_http_503",
      );
      expect(screen.getByTestId("meeting-action-state")).not.toContainElement(
        screen.getByTestId("meeting-action-live-status"),
      );

      // 2b. Explicit snapshot executed: true is also preserved when live owner read is denied with stray accepted state
      cleanup();
      const explicitExecutedDenied = normalizeMeetingAction({
        ticket_id: "rt-action-explicit-executed-403",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        state: "in_progress",
        executed: true,
        revision: 1,
        required_actor: chairId,
        live_owner_status: {
          status: "denied",
          reason: "research_owner_http_403",
          action_state: "accepted",
        },
      })!;
      expect(explicitExecutedDenied.executed).toBe(true);
      wrap(
        <ul>
          <MeetingActionRow
            action={explicitExecutedDenied}
            meeting={meeting}
            personaNameMap={personaNameMap}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(inProgressBadge);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(executedResult);
      expect(screen.getByTestId("meeting-action-live-status")).toHaveTextContent(
        locale === "zh-TW" ? "無權限讀取即時工單狀態" : "Live ticket status permission denied",
      );

      // 2c. Without explicit snapshot executed, unavailable/denied stray accepted live data never infers executed: true
      cleanup();
      const inferredSuppressed = normalizeMeetingAction({
        ticket_id: "rt-action-inferred-suppressed-503",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        state: "in_progress",
        revision: 1,
        required_actor: chairId,
        live_owner_status: {
          status: "unavailable",
          reason: "research_owner_http_503",
          ticket: { state: "accepted", revision: 4, required_actor: null },
        },
      })!;
      expect(inferredSuppressed.executed).toBe(false);
      wrap(
        <ul>
          <MeetingActionRow
            action={inferredSuppressed}
            meeting={meeting}
            personaNameMap={personaNameMap}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(inProgressBadge);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(notExecutedResult);
      expect(screen.getByTestId("meeting-action-live-status")).toHaveTextContent(
        "research_owner_http_503",
      );

      // 2d. Explicit snapshot executed: false retains precedence in normalization while valid ok live accepted still drives primary card
      cleanup();
      const explicitFalseWithLiveOk = normalizeMeetingAction({
        ticket_id: "rt-action-explicit-false-live-ok",
        owner: chairId,
        assignee: chairId,
        assignee_kind: "persona",
        deliverable: "research_note",
        state: "open",
        executed: false,
        revision: 0,
        required_actor: chairId,
        live_owner_status: {
          status: "ok",
          ticket: { state: "accepted", revision: 4, required_actor: null },
        },
      })!;
      expect(explicitFalseWithLiveOk.executed).toBe(false);
      wrap(
        <ul>
          <MeetingActionRow
            action={explicitFalseWithLiveOk}
            meeting={meeting}
            personaNameMap={personaNameMap}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(acceptedBadge);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(acceptedResult);
      expect(screen.queryByTestId("meeting-action-next")).toBeNull();
    });

    it(`projects live superseded revision 1 with absent required_actor on frozen open card for operator and anonymous viewer without active next step, overdue badge, or acceptance/execution claim while preserving original Qinghe ticket status (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const t = i18n.t.bind(i18n);
      const qingheId = "persona-2448c7053e33ea48da47";
      const qingheName = "青禾｜成長策略 Persona";
      const dupTicketId = "rt-action-qinghe-dup-rev1";
      const origTicketId = "rt-action-qinghe-orig-returned";
      const supersededBadge = locale === "zh-TW" ? "已停用（重複工單）" : "Retired (duplicate ticket)";
      const supersededResult =
        locale === "zh-TW"
          ? "已停用（重複工單，無須執行）"
          : "Retired as duplicate; no execution required";
      const acceptedBadge = locale === "zh-TW" ? "已驗收" : "Accepted";
      const acceptedResult = locale === "zh-TW" ? "審查者已驗收" : "Accepted by the reviewer";
      const executedResult = locale === "zh-TW" ? "已執行" : "Executed";
      const notExecutedResult = locale === "zh-TW" ? "尚未執行" : "Not executed yet";
      const returnedBadge = locale === "zh-TW" ? "退回修正" : "Returned for correction";
      const returnedResult = locale === "zh-TW" ? "審查者已退回" : "Returned by the reviewer";

      const operatorMeeting = {
        ...structuredClone(hostedShape.operator),
        meeting_id: "mtg-qinghe-dup-origin",
        chair_persona_id: qingheId,
        chair_persona_display_name: qingheName,
        label_reveal: { "role:chair|style:growth": qingheId },
        participants: [
          { persona_id: qingheId, persona_display_name: qingheName, role: "chair" },
          { persona_id: "persona-risk-officer", persona_display_name: "Risk Officer", role: "risk_reviewer" },
        ],
      } as unknown as MeetingDetail;
      const personaNameMap = buildMeetingPersonaNameMap(operatorMeeting, t);

      // Frozen open duplicate card (revision 0, overdue: true) with live ok superseded revision 1 and absent required_actor
      const rawDuplicateAction = {
        action_id: dupTicketId,
        ticket_id: dupTicketId,
        source_action_id: origTicketId,
        meeting_id: "mtg-qinghe-dup-origin",
        owner: qingheId,
        assignee: qingheId,
        assignee_kind: "persona",
        deliverable: "research_note",
        acceptance_criterion: "Original frozen acceptance criterion stays auditable.",
        next_review: `Next MT-1 pool evolution review for ${qingheId}.`,
        state: "open",
        required_actor: qingheId,
        overdue: true,
        revision: 0,
        evidence_refs: [],
        live_owner_status: {
          status: "ok",
          ticket: {
            action_id: dupTicketId,
            ticket_id: dupTicketId,
            status: "closed",
            action_state: "superseded",
            state: "superseded",
            revision: 1,
          },
        },
      };
      // Independent original Qinghe returned ticket rendered alongside stays returned
      const rawOriginalReturnedAction = {
        action_id: origTicketId,
        ticket_id: origTicketId,
        meeting_id: "mtg-qinghe-original",
        owner: qingheId,
        assignee: qingheId,
        assignee_kind: "persona",
        deliverable: "research_note",
        acceptance_criterion: "Complete original returned research task.",
        state: "open",
        required_actor: qingheId,
        revision: 0,
        live_owner_status: {
          status: "ok",
          ticket: {
            action_id: origTicketId,
            ticket_id: origTicketId,
            state: "returned",
            revision: 2,
            required_actor: qingheId,
            review_decision: {
              decision: "return",
              reason: "Original returned ticket still needs correction.",
            },
          },
        },
      };

      const snapshotBefore = structuredClone(rawDuplicateAction);
      const duplicateAction = normalizeMeetingAction(rawDuplicateAction)!;
      const originalReturnedAction = normalizeMeetingAction(rawOriginalReturnedAction)!;

      const { container: opContainer } = wrap(
        <AdoptedActionsSection
          meeting={operatorMeeting}
          actions={[duplicateAction, originalReturnedAction]}
          personaNameMap={personaNameMap}
          canAccessTicketRoute={canAccessMeetingTicketRoute({ roles: ["operator"], loading: false })}
        />,
      );
      for (const el of opContainer.querySelectorAll("details")) el.open = true;

      const dupCard = screen.getByTestId(`meeting-action-${dupTicketId}`);
      expect(within(dupCard).getByTestId("meeting-action-state")).toHaveTextContent(supersededBadge);
      expect(within(dupCard).getByTestId("meeting-action-state")).toContainElement(
        within(dupCard).getByTestId("meeting-action-live-status"),
      );
      expect(
        within(dupCard).queryByText(locale === "zh-TW" ? "即時工單狀態" : "Live ticket status"),
      ).toBeNull();
      expect(within(dupCard).getByTestId("meeting-action-result")).toHaveTextContent(supersededResult);
      expect(within(dupCard).getByTestId("meeting-action-result")).not.toHaveTextContent(acceptedResult);
      expect(within(dupCard).getByTestId("meeting-action-result")).not.toHaveTextContent(executedResult);
      expect(within(dupCard).getByTestId("meeting-action-result")).not.toHaveTextContent(notExecutedResult);
      expect(dupCard).not.toHaveTextContent(acceptedBadge);
      expect(within(dupCard).queryByTestId("meeting-action-next")).toBeNull();
      expect(within(dupCard).queryByTestId("meeting-action-overdue")).toBeNull();
      expect(within(dupCard).getByTestId("meeting-action-owner")).toHaveTextContent(qingheName);
      expect(within(dupCard).getByTestId("meeting-action-criterion")).toHaveTextContent(
        "Original frozen acceptance criterion stays auditable.",
      );
      const dupTech = within(dupCard).getByTestId("meeting-action-technical");
      expect(dupTech).toHaveTextContent("state: open");
      expect(dupTech).toHaveTextContent("revision: 0");
      expect(dupTech).toHaveTextContent(`source_action_id: ${origTicketId}`);
      expect(dupTech).toHaveTextContent("live_state: superseded");
      expect(dupTech).toHaveTextContent("live_revision: 1");
      expect(within(dupCard).getByRole("link")).toHaveAttribute(
        "href",
        `/management/human-inbox/${encodeURIComponent(`meeting_action:${dupTicketId}`)}`,
      );
      expect(rawDuplicateAction).toEqual(snapshotBefore);

      // Original Qinghe returned card remains independent and unaffected
      const origCard = screen.getByTestId(`meeting-action-${origTicketId}`);
      expect(within(origCard).getByTestId("meeting-action-state")).toHaveTextContent(returnedBadge);
      expect(within(origCard).getByTestId("meeting-action-result")).toHaveTextContent(returnedResult);
      expect(within(origCard).getByTestId("meeting-action-next")).toHaveTextContent(qingheName);
      expect(origCard).not.toHaveTextContent(supersededBadge);

      // Anonymous unrevealed viewer sees the same superseded state with zero leaked identity or fabricated links
      cleanup();
      const viewerMeeting = {
        ...structuredClone(hostedShape.viewer),
        meeting_id: "mtg-qinghe-dup-origin",
        anonymised_labels_revealed: false,
        label_reveal: {},
      } as unknown as MeetingDetail;
      const viewerDuplicate = normalizeMeetingAction({
        ...rawDuplicateAction,
        owner: null,
        assignee: null,
        owner_id: null,
        owner_label: "#?",
        required_actor: "#?",
        next_review: "Next MT-1 pool evolution review for #?.",
      })!;

      const { container: viewerContainer } = wrap(
        <AdoptedActionsSection
          meeting={viewerMeeting}
          actions={[viewerDuplicate]}
          personaNameMap={buildMeetingPersonaNameMap(viewerMeeting, t)}
        />,
      );
      for (const el of viewerContainer.querySelectorAll("details")) el.open = true;

      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(supersededBadge);
      expect(screen.getByTestId("meeting-action-state")).toContainElement(
        screen.getByTestId("meeting-action-live-status"),
      );
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(supersededResult);
      expect(screen.queryByTestId("meeting-action-next")).toBeNull();
      expect(screen.queryByTestId("meeting-action-overdue")).toBeNull();
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(
        locale === "zh-TW" ? "匿名參與者" : "Anonymous participant",
      );
      expect(viewerContainer).not.toHaveTextContent(qingheId);
      expect(viewerContainer).not.toHaveTextContent(qingheName);
      expect(viewerContainer.querySelector('a[href*="/api/v1/research/tickets/"]')).toBeNull();
      expect(viewerContainer.querySelector('a[href*="/management/human-inbox/"]')).toBeNull();
      expect(
        screen.queryByRole("link", {
          name: locale === "zh-TW" ? "開啟原始工單" : "Open the original ticket",
        }),
      ).toBeNull();
      const viewerTech = screen.getByTestId("meeting-action-technical");
      expect(viewerTech).toHaveTextContent("state: open");
      expect(viewerTech).toHaveTextContent("revision: 0");
      expect(viewerTech).toHaveTextContent("live_state: superseded");
      expect(viewerTech).toHaveTextContent("live_revision: 1");
    });

    it(`handles direct closed/superseded Research ticket detail in shared MeetingActionRow and Human Gate card, and never infers superseded when live is denied, unavailable, or dispatch_pending (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const meeting = hostedShape.operator as unknown as MeetingDetail;
      const supersededBadge = locale === "zh-TW" ? "已停用（重複工單）" : "Retired (duplicate ticket)";
      const supersededResult =
        locale === "zh-TW"
          ? "已停用（重複工單，無須執行）"
          : "Retired as duplicate; no execution required";
      const openBadge = locale === "zh-TW" ? "待處理" : "Open";
      const notExecutedResult = locale === "zh-TW" ? "尚未執行" : "Not executed yet";

      // 1. Direct closed/superseded Research ticket detail rendered via MeetingActionResponseCard (shared Human Gate card)
      const directTicket = normalizeMeetingAction({
        ticket_id: "rt-action-direct-superseded",
        status: "closed",
        action_state: "superseded",
        revision: 1,
        required_actor: null,
        overdue: true,
        owner: hostedShape.ticket.assignee,
        meeting_action: {
          meeting_id: "mtg-qinghe-dup-origin",
          assignee_kind: "persona",
          deliverable: "research_note",
          acceptance_criterion: "Auditable direct superseded ticket criterion.",
          source_action_id: "rt-action-qinghe-orig-returned",
        },
      })!;
      expect(directTicket.state).toBe("superseded");
      expect(directTicket.executed).toBe(false);

      const { container: directCardContainer } = wrap(
        <MeetingActionResponseCard
          meeting={meeting}
          work={work({
            ticketId: directTicket.ticket_id!,
            meetingId: directTicket.origin_meeting_id!,
            owner: directTicket.owner_id!,
            assignee: directTicket.owner_id!,
            assigneeKind: "persona",
            deliverable: directTicket.deliverable!,
            requestedMaterial: directTicket.deliverable!,
            acceptanceCriterion: directTicket.acceptance_criterion!,
            state: directTicket.state,
            revision: directTicket.revision ?? 1,
            overdue: true,
            canRespond: true,
            responseAction: "provide_input",
            resumesWith: "chair-reviewer",
            requiredActor: undefined,
            reason: undefined,
            missingInput: undefined,
            humanRequirement: undefined,
          })}
        />,
      );
      for (const el of directCardContainer.querySelectorAll("details")) el.open = true;

      expect(screen.getByTestId("inbox-meeting-action-state")).toHaveTextContent(supersededBadge);
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(supersededBadge);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(supersededResult);
      expect(screen.queryByTestId("inbox-meeting-action-overdue")).toBeNull();
      expect(screen.queryByTestId("meeting-action-overdue")).toBeNull();
      expect(screen.queryByTestId("meeting-action-next")).toBeNull();
      expect(screen.queryByTestId("inbox-meeting-action-resumes")).toBeNull();
      expect(screen.queryByTestId("inbox-meeting-action-form")).toBeNull();
      expect(screen.queryByTestId("inbox-meeting-action-submit")).toBeNull();
      expect(screen.getByTestId("inbox-meeting-action-ticket-id")).toHaveTextContent(
        "rt-action-direct-superseded",
      );
      expect(screen.getByTestId("meeting-action-technical")).toHaveTextContent("state: superseded");
      expect(screen.getByTestId("meeting-action-technical")).toHaveTextContent("revision: 1");

      // 2. Denied live read with stray superseded payload must NOT infer superseded
      cleanup();
      const deniedSuperseded = normalizeMeetingAction({
        ...hostedShape.ticket,
        ticket_id: "rt-action-denied-superseded",
        live_owner_status: {
          status: "denied",
          reason: "research_owner_http_403",
          action_state: "superseded",
          revision: 1,
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow action={deniedSuperseded} meeting={meeting} />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(openBadge);
      expect(screen.getByTestId("meeting-action-state")).not.toHaveTextContent(supersededBadge);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(notExecutedResult);
      expect(screen.getByTestId("meeting-action-next")).toBeInTheDocument();
      expect(screen.getByTestId("meeting-action-live-status")).toHaveTextContent(
        locale === "zh-TW" ? "無權限讀取即時工單狀態" : "Live ticket status permission denied",
      );
      expect(screen.getByTestId("meeting-action-state")).not.toContainElement(
        screen.getByTestId("meeting-action-live-status"),
      );

      // 3. Unavailable live read with stray superseded ticket must NOT infer superseded
      cleanup();
      const unavailableSuperseded = normalizeMeetingAction({
        ...hostedShape.ticket,
        ticket_id: "rt-action-unavailable-superseded",
        live_owner_status: {
          status: "unavailable",
          reason: "research_owner_http_503",
          ticket: { state: "superseded", revision: 1, required_actor: null },
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow action={unavailableSuperseded} meeting={meeting} />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(openBadge);
      expect(screen.getByTestId("meeting-action-state")).not.toHaveTextContent(supersededBadge);
      expect(screen.getByTestId("meeting-action-result")).toHaveTextContent(notExecutedResult);
      expect(screen.getByTestId("meeting-action-next")).toBeInTheDocument();
      expect(screen.getByTestId("meeting-action-live-status")).toHaveTextContent(
        "research_owner_http_503",
      );

      // 4. dispatch_pending without a real ticket ignores stray ok/superseded live status
      cleanup();
      const pendingSuperseded = normalizeMeetingAction({
        source_action_id: "chair-pending-stray-superseded",
        assignee: "operator",
        deliverable: "External filing",
        state: "dispatch_pending",
        dispatch_error: "research_owner_http_503",
        live_owner_status: { status: "ok", action_state: "superseded", revision: 1 },
      })!;
      wrap(
        <ul>
          <MeetingActionRow action={pendingSuperseded} meeting={meeting} />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(
        locale === "zh-TW" ? "待分派工單" : "Dispatch pending",
      );
      expect(screen.getByTestId("meeting-action-state")).not.toHaveTextContent(supersededBadge);
    });

    it(`aligns the original submitted Chengchuan meeting card and inbox card with Research list work kind and next-review wording without duplicating the long requirement (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const t = i18n.t.bind(i18n);
      const isZh = locale === "zh-TW";
      const ticketId = "rt-action-ac71eba28b4007b1941a4c4adceab910";
      const chengchuanId = "persona-6507750312870d03a241";
      const chengchuanName = "澄川｜2317 台股 Paper 學習 R2";
      const longRequirement =
        "One read-only research_note for artifact-persona-paper-039ad01f8bcd2b4aa466 covering the baseline lookup, pool version 6 health, and availability of evaluation matched to the registered strategy. Make no state changes.";
      const criterion =
        "Record the exact baseline key and digest, as-of telemetry and registry record references, and replay result.";
      const expectedPrimary = isZh ? "研究筆記" : "Research note";
      const expectedNext = isZh
        ? "下一步：等待下次會議審查驗收"
        : "Next: awaiting review at the next meeting";
      const expectedState = isZh ? "已提交，尚未驗收" : "Submitted, not yet accepted";
      const expectedResult = isZh
        ? "已提交，等待審查（尚未驗收）"
        : "Submitted; awaiting review (not accepted yet)";
      const acceptedLabel = isZh ? "已驗收" : "Accepted";

      const operatorMeeting = {
        ...structuredClone(hostedShape.operator),
        meeting_id: "mtg-e585f6a827ede4d4",
        chair_persona_id: chengchuanId,
        chair_persona_display_name: chengchuanName,
        anonymised_labels_revealed: true,
        label_reveal: { "role:chair|style:daily_learning_paper_momentum#1": chengchuanId },
        participants: [
          { persona_id: chengchuanId, persona_display_name: chengchuanName, role: "chair" },
          {
            persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
          },
        ],
      } as unknown as MeetingDetail;
      const personaNameMap = buildMeetingPersonaNameMap(operatorMeeting, t);

      // Exact redacted operator DTO shape from original-submitted-meeting-card-wire.json
      const rawCardDto = {
        ticket_id: ticketId,
        action_id: ticketId,
        source_action_id: "mtg-e585f6a827ede4d4-baseline-health-note",
        deliverable: longRequirement,
        acceptance_criterion: criterion,
        state: "open",
        assignee: chengchuanId,
        assignee_kind: "persona",
        next_review: `Next MT-2 optimisation review for ${chengchuanId}`,
        revision: 0,
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "submitted",
            revision: 1,
            required_actor: "consultation-svc",
            reviewed_at: null,
            evidence_refs: [
              {
                kind: "research_note",
                artifact_id: "note-action-e9828a0f33fb33dedea2861719268a51",
              },
            ],
          },
        },
      };
      const rawOwnerDto = {
        ticket_id: ticketId,
        action_id: ticketId,
        origin_meeting_id: "mtg-e585f6a827ede4d4",
        state: "submitted",
        owner: chengchuanId,
        assignee_kind: "persona",
        required_actor: "consultation-svc",
        title: longRequirement,
        deliverable: longRequirement,
        acceptance_criterion: criterion,
        next_review: `Next MT-2 optimisation review for ${chengchuanId}`,
        revision: 1,
        evidence_refs: [
          {
            kind: "research_note",
            artifact_id: "note-action-e9828a0f33fb33dedea2861719268a51",
          },
        ],
      };

      const cardSnapshot = structuredClone(rawCardDto);
      const cardAction = normalizeMeetingAction(rawCardDto)!;
      const ownerAction = normalizeMeetingAction(rawOwnerDto)!;
      const researchSummary = describeMeetingResearchTicket(ownerAction, t, personaNameMap);

      expect(researchSummary.primaryLabel).toBe(expectedPrimary);
      expect(researchSummary.nextStepText).toBe(expectedNext);

      const countOccurrences = (haystack: string, needle: string) =>
        haystack.split(needle).length - 1;

      // 1. AdoptedActionsSection & PriorActionsSection render the same work kind, single requirement, and localized next review
      for (const mode of ["adopted", "prior"] as const) {
        cleanup();
        const { container } = wrap(
          mode === "adopted" ? (
            <AdoptedActionsSection
              meeting={operatorMeeting}
              actions={[cardAction]}
              personaNameMap={personaNameMap}
              canAccessTicketRoute={canAccessMeetingTicketRoute({ roles: ["operator"], loading: false })}
            />
          ) : (
            <PriorActionsSection
              meeting={operatorMeeting}
              read={{ state: "ok", items: [cardAction] }}
              personaNameMap={personaNameMap}
              canAccessTicketRoute={canAccessMeetingTicketRoute({ roles: ["operator"], loading: false })}
            />
          ),
        );

        const row = screen.getByTestId(`meeting-action-${ticketId}`);
        const heading = within(row).getByTestId("meeting-action-heading");
        expect(within(row).getByTestId("meeting-action-primary-label")).toHaveTextContent(
          expectedPrimary,
        );
        expect(within(row).queryByTestId("meeting-action-subject")).toBeNull();
        expect(heading.textContent).not.toContain(longRequirement);
        expect(within(row).getByTestId("meeting-action-deliverable")).toHaveTextContent(
          longRequirement,
        );
        // Collapsed visible text outside technical <details> must show the 200-char requirement exactly once.
        const clone = row.cloneNode(true) as HTMLElement;
        clone.querySelectorAll("details").forEach((el) => el.remove());
        expect(countOccurrences(clone.textContent ?? "", longRequirement)).toBe(1);
        expect(clone.textContent ?? "").not.toContain("consultation-svc");

        expect(within(row).getByTestId("meeting-action-state")).toHaveTextContent(expectedState);
        expect(within(row).getByTestId("meeting-action-state")).not.toHaveTextContent(
          acceptedLabel,
        );
        expect(within(row).getByTestId("meeting-action-result")).toHaveTextContent(expectedResult);
        expect(within(row).getByTestId("meeting-action-owner")).toHaveTextContent(chengchuanName);
        expect(within(row).getByTestId("meeting-action-next")).toHaveTextContent(expectedNext);
        expect(within(row).getByTestId("meeting-action-next").textContent).toBe(
          researchSummary.nextStepText,
        );
        expect(within(row).getByTestId("meeting-action-criterion")).toHaveTextContent(criterion);
        expect(within(row).getByTestId("meeting-action-evidence")).toHaveTextContent(
          "note-action-e9828a0f33fb33dedea2861719268a51",
        );
        expect(within(row).getByRole("link")).toHaveAttribute(
          "href",
          `/management/human-inbox/${encodeURIComponent(`meeting_action:${ticketId}`)}`,
        );

        // Authorized technical details keep audited frozen snapshot + live provenance including consultation-svc.
        for (const el of container.querySelectorAll("details")) el.open = true;
        const tech = within(row).getByTestId("meeting-action-technical");
        expect(tech).toHaveTextContent("state: open");
        expect(tech).toHaveTextContent("live_state: submitted");
        expect(tech).toHaveTextContent("live_revision: 1");
        expect(tech).toHaveTextContent("live_required_actor: consultation-svc");
      }

      // 2. Shared Human Gate / Inbox card (both direct canonical ticket continuation and work-only DTO)
      cleanup();
      const { container: inboxContainer } = wrap(
        <MeetingActionResponseCard
          meeting={operatorMeeting}
          initialContinuation={ownerAction}
          work={work({
            ticketId,
            meetingId: "mtg-e585f6a827ede4d4",
            title: longRequirement,
            deliverable: longRequirement,
            requestedMaterial: longRequirement,
            acceptanceCriterion: criterion,
            owner: chengchuanId,
            assignee: chengchuanId,
            ownerDisplayName: chengchuanName,
            assigneeKind: "persona",
            state: "submitted",
            requiredActor: "consultation-svc",
            revision: 1,
            canRespond: false,
            responseAction: undefined,
            reason: undefined,
            missingInput: undefined,
            humanRequirement: undefined,
            evidenceRefs: [
              {
                kind: "research_note",
                artifactId: "note-action-e9828a0f33fb33dedea2861719268a51",
              },
            ],
          })}
        />,
      );
      const inboxRow = screen.getByTestId(`meeting-action-${ticketId}`);
      expect(within(inboxRow).getByTestId("meeting-action-primary-label")).toHaveTextContent(
        expectedPrimary,
      );
      expect(within(inboxRow).getByTestId("inbox-meeting-action-deliverable")).toHaveTextContent(
        longRequirement,
      );
      const inboxRowVisible = inboxRow.cloneNode(true) as HTMLElement;
      inboxRowVisible.querySelectorAll("details").forEach((el) => el.remove());
      expect(countOccurrences(inboxRowVisible.textContent ?? "", longRequirement)).toBe(1);
      expect(within(inboxRow).getByTestId("meeting-action-next").textContent).toBe(expectedNext);
      expect(screen.getByTestId("inbox-meeting-action-next-actor").textContent).toBe(expectedNext);
      const inboxVisible = inboxContainer.cloneNode(true) as HTMLElement;
      inboxVisible.querySelectorAll("details").forEach((el) => el.remove());
      expect(inboxVisible.textContent ?? "").not.toContain("consultation-svc");

      // Work-only MeetingActionResponseCard without initialContinuation also derives research_note from work.evidenceRefs
      cleanup();
      wrap(
        <MeetingActionResponseCard
          meeting={operatorMeeting}
          work={work({
            ticketId,
            meetingId: "mtg-e585f6a827ede4d4",
            title: longRequirement,
            deliverable: longRequirement,
            requestedMaterial: longRequirement,
            acceptanceCriterion: criterion,
            owner: chengchuanId,
            assignee: chengchuanId,
            ownerDisplayName: chengchuanName,
            assigneeKind: "persona",
            state: "submitted",
            requiredActor: "consultation-svc",
            revision: 1,
            canRespond: false,
            responseAction: undefined,
            reason: undefined,
            missingInput: undefined,
            humanRequirement: undefined,
            evidenceRefs: [
              {
                kind: "research_note",
                artifactId: "note-action-e9828a0f33fb33dedea2861719268a51",
              },
            ],
          })}
        />,
      );
      expect(screen.getByTestId("meeting-action-primary-label")).toHaveTextContent(expectedPrimary);
      expect(screen.getByTestId("meeting-action-next").textContent).toBe(expectedNext);
      expect(screen.queryByTestId("meeting-action-evidence")).toBeNull();
      expect(screen.getByTestId("inbox-meeting-action-evidence")).toHaveTextContent(
        "note-action-e9828a0f33fb33dedea2861719268a51",
      );

      expect(rawCardDto).toEqual(cardSnapshot);
    });

    it(`preserves anonymous redaction, distinct subjects, legacy copies, free-form word-fragment guards, legitimate named reviewers, and denied/unavailable live guards (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const t = i18n.t.bind(i18n);
      const isZh = locale === "zh-TW";
      const chengchuanId = "persona-6507750312870d03a241";
      const chengchuanName = "澄川｜2317 台股 Paper 學習 R2";
      const riskLabel = isZh ? "風控官" : "Risk Officer";
      const noteLabel = isZh ? "研究筆記" : "Research note";
      const genericLabel = isZh ? "會議研究工作" : "Meeting research work";
      const waitingNextMeeting = isZh
        ? "下一步：等待下次會議審查驗收"
        : "Next: awaiting review at the next meeting";
      const longRequirement =
        "One read-only research_note for artifact-persona-paper-039ad01f8bcd2b4aa466 covering the baseline lookup, pool version 6 health, and availability of evaluation matched to the registered strategy. Make no state changes.";

      const operatorMeeting = {
        ...structuredClone(hostedShape.operator),
        meeting_id: "mtg-e585f6a827ede4d4",
        chair_persona_id: chengchuanId,
        chair_persona_display_name: chengchuanName,
        anonymised_labels_revealed: true,
        participants: [
          { persona_id: chengchuanId, persona_display_name: chengchuanName, role: "chair" },
          {
            persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
          },
        ],
      } as unknown as MeetingDetail;
      const operatorMap = buildMeetingPersonaNameMap(operatorMeeting, t);

      // 1. Anonymous viewer: even if a non-empty personaNameMap is supplied, redaction is never undone,
      //    shareable research_note and next-meeting review wording still display, and consultation-svc is hidden.
      const viewerMeeting = {
        ...structuredClone(hostedShape.viewer),
        meeting_id: "mtg-e585f6a827ede4d4",
        anonymised_labels_revealed: false,
        label_reveal: {},
      } as unknown as MeetingDetail;
      const viewerSubmitted = normalizeMeetingAction({
        ticket_id: "rt-action-viewer-submitted",
        title: `Check ${chengchuanId} pool health`,
        deliverable: longRequirement,
        state: "open",
        owner: null,
        assignee: null,
        owner_id: null,
        owner_label: "#?",
        assignee_kind: "persona",
        required_actor: "#?",
        next_review: "Next MT-2 optimisation review for #?",
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "submitted",
            revision: 1,
            required_actor: "consultation-svc",
            evidence_refs: [{ kind: "research_note", artifact_id: "note-anon-1" }],
          },
        },
      })!;
      const { container: viewerContainer } = wrap(
        <AdoptedActionsSection
          meeting={viewerMeeting}
          actions={[viewerSubmitted]}
          personaNameMap={operatorMap}
        />,
      );
      expect(screen.getByTestId("meeting-action-primary-label")).toHaveTextContent(noteLabel);
      expect(screen.queryByTestId("meeting-action-subject")).toBeNull();
      expect(screen.getByTestId("meeting-action-owner")).toHaveTextContent(
        isZh ? "匿名參與者" : "Anonymous participant",
      );
      expect(screen.getByTestId("meeting-action-next").textContent).toBe(waitingNextMeeting);
      expect(viewerContainer.textContent ?? "").not.toContain("consultation-svc");
      for (const el of viewerContainer.querySelectorAll("details")) el.open = true;
      expect(viewerContainer.textContent ?? "").not.toContain(chengchuanName);
      expect(screen.getByTestId("meeting-action-technical").textContent ?? "").not.toContain(
        "live_required_actor",
      );

      // 2. Distinct authored short subject + free-form unknown task + return feedback
      cleanup();
      const distinctAuthored = normalizeMeetingAction({
        ticket_id: "rt-action-authored-returned",
        title: "Verify broker settlement holiday calendar",
        deliverable: "Confirm holiday cut-off schedule with clearing ops",
        state: "open",
        owner: chengchuanId,
        assignee_kind: "persona",
        required_actor: chengchuanId,
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "returned",
            revision: 2,
            required_actor: chengchuanId,
            review_decision: {
              decision: "return",
              reason: "Include clearing cutoff timezone proof.",
            },
          },
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow
            action={distinctAuthored}
            meeting={operatorMeeting}
            personaNameMap={operatorMap}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-subject")).toHaveTextContent(
        "Verify broker settlement holiday calendar",
      );
      expect(screen.getByTestId("meeting-action-primary-label")).toHaveTextContent(genericLabel);
      expect(screen.getByTestId("meeting-action-deliverable")).toHaveTextContent(
        "Confirm holiday cut-off schedule with clearing ops",
      );
      expect(screen.getByTestId("meeting-action-review-reason")).toHaveTextContent(
        "Include clearing cutoff timezone proof.",
      );
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(
        isZh
          ? `下一步：由 ${chengchuanName} 依退回理由修正並重新提交`
          : `Next: revision and resubmission needed from ${chengchuanName}`,
      );

      // 3. Free-form open task mentioning "research_note" inside prose without verified evidence
      //    and legacy truncated title must NOT infer "Research note" or repeat the prose.
      cleanup();
      const openWordFragment = normalizeMeetingAction({
        ticket_id: "rt-action-word-fragment",
        title: `${longRequirement.slice(0, 90)}...`,
        deliverable: longRequirement,
        state: "open",
        owner: chengchuanId,
        assignee_kind: "persona",
        required_actor: chengchuanId,
      })!;
      wrap(
        <ul>
          <MeetingActionRow
            action={openWordFragment}
            meeting={operatorMeeting}
            personaNameMap={operatorMap}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-primary-label")).toHaveTextContent(genericLabel);
      expect(screen.getByTestId("meeting-action-primary-label")).not.toHaveTextContent(noteLabel);
      expect(screen.queryByTestId("meeting-action-subject")).toBeNull();
      expect(screen.getByTestId("meeting-action-deliverable")).toHaveTextContent(longRequirement);

      // 4. Legitimate named reviewer on submitted keeps that reviewer (does not collapse to generic next meeting)
      cleanup();
      const namedReviewerSubmitted = normalizeMeetingAction({
        ticket_id: "rt-action-named-reviewer",
        deliverable: longRequirement,
        state: "open",
        owner: chengchuanId,
        assignee_kind: "persona",
        required_actor: chengchuanId,
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "submitted",
            revision: 1,
            required_actor: "persona-risk-officer",
            evidence_refs: [{ kind: "research_note", artifact_id: "note-risk-1" }],
          },
        },
      })!;
      wrap(
        <ul>
          <MeetingActionRow
            action={namedReviewerSubmitted}
            meeting={operatorMeeting}
            personaNameMap={operatorMap}
          />
        </ul>,
      );
      expect(screen.getByTestId("meeting-action-primary-label")).toHaveTextContent(noteLabel);
      expect(screen.getByTestId("meeting-action-next").textContent).toBe(
        isZh
          ? `下一步：等待 ${riskLabel} 審查驗收`
          : `Next: awaiting review by ${riskLabel}`,
      );

      // 5. Denied (403) and unavailable (503) stray submitted/research_note/consultation-svc live payloads
      //    must NOT infer Research note or waiting-for-next-meeting wording.
      for (const badLive of [
        {
          status: "denied",
          reason: "research_owner_http_403",
          ticket: {
            state: "submitted",
            revision: 1,
            required_actor: "consultation-svc",
            evidence_refs: [{ kind: "research_note", artifact_id: "note-denied-1" }],
          },
        },
        {
          status: "unavailable",
          reason: "research_owner_http_503",
          ticket: {
            state: "submitted",
            revision: 1,
            required_actor: "consultation-svc",
            evidence_refs: [{ kind: "research_note", artifact_id: "note-unavail-1" }],
          },
        },
      ]) {
        cleanup();
        const guardedAction = normalizeMeetingAction({
          ticket_id: `rt-action-guarded-${badLive.status}`,
          deliverable: longRequirement,
          state: "open",
          owner: chengchuanId,
          assignee_kind: "persona",
          required_actor: chengchuanId,
          live_owner_status: badLive,
        })!;
        wrap(
          <ul>
            <MeetingActionRow
              action={guardedAction}
              meeting={operatorMeeting}
              personaNameMap={operatorMap}
            />
          </ul>,
        );
        expect(screen.getByTestId("meeting-action-primary-label")).toHaveTextContent(genericLabel);
        expect(screen.getByTestId("meeting-action-primary-label")).not.toHaveTextContent(noteLabel);
        expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(chengchuanName);
        expect(screen.getByTestId("meeting-action-next")).not.toHaveTextContent(waitingNextMeeting);
        expect(screen.getByTestId("meeting-action-next").textContent).not.toContain(
          "consultation-svc",
        );
      }
    });

    it(`aligns original Qinghe returned W48 and open W49 relative-after-week review timing between original meeting cards and Research list in ${locale} (FE-MEETING-TICKET-RELATIVE-REVIEW-WEEK-20261204)`, async () => {
      await i18n.changeLanguage(locale);
      const t = i18n.t.bind(i18n);
      const isZh = locale === "zh-TW";
      const qingheId = "persona-2448c7053e33ea48da47";
      const qingheName = "青禾｜2330 台股 Paper 學習 R3";
      const w48TicketId = "rt-action-978778a2e816de5292558b64c31fb79e";
      const w49TicketId = "rt-action-5ee04f8ab2ab649d87a377035cdac83e";
      const w48Criterion =
        "Submit a read-only note for artifact-persona-paper-06d4775a9b6a8f63b311. Compare coverage with the required pool-health window. Do not substitute backtest data for observed history or change trading state.";
      const w48ReturnReason =
        "Its observed-history section reports five observations, whereas the December 2 snapshot reports six. Amend the same ticket.";
      const w49Deliverable =
        "Amend the read-only research note on the original ticket for artifact-persona-paper-06d4775a9b6a8f63b311. Do not open a duplicate ticket.";
      const w49Criterion =
        "Cite each observation snapshot's source, version if available, and as-of time; reconcile five versus six or explain why reconciliation is not possible.";

      const operatorMeeting = {
        ...structuredClone(hostedShape.operator),
        meeting_id: "mtg-dab680d691cfab61",
        meeting_type: "MT-1",
        chair_persona_id: qingheId,
        chair_persona_display_name: qingheName,
        anonymised_labels_revealed: true,
        label_reveal: { "role:chair|style:daily_learning_paper_momentum#1": qingheId },
        participants: [
          { persona_id: qingheId, persona_display_name: qingheName, role: "chair" },
          {
            persona_id: "persona-risk-officer",
            persona_display_name: "Risk Officer",
            role: "risk_reviewer",
          },
        ],
      } as unknown as MeetingDetail;
      const personaNameMap = buildMeetingPersonaNameMap(operatorMeeting, t);

      const rawW48Card = {
        ticket_id: w48TicketId,
        action_id: w48TicketId,
        source_action_id: "mtg-dab680d691cfab61:pool-v8:baseline-health-research-note",
        origin_meeting_id: "mtg-dab680d691cfab61",
        deliverable: "research_note",
        acceptance_criterion: w48Criterion,
        state: "open",
        owner: qingheId,
        assignee: qingheId,
        assignee_kind: "persona",
        required_actor: qingheId,
        due_at: null,
        next_review: `Next MT-1 pool evolution review for ${qingheId} after the 2026-W48 review.`,
        revision: 0,
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "returned",
            revision: 2,
            required_actor: qingheId,
            review_decision: {
              decision: "return",
              reason: w48ReturnReason,
              review_source: "mtg-1c19d48e07b2e695",
            },
            evidence_refs: [
              { kind: "research_note", artifact_id: "note-action-ad644ba5841d1d375347c42864cc1125" },
            ],
          },
        },
      };
      const rawW49Card = {
        ticket_id: w49TicketId,
        action_id: w49TicketId,
        source_action_id: w48TicketId,
        origin_meeting_id: "mtg-1c19d48e07b2e695",
        deliverable: w49Deliverable,
        acceptance_criterion: w49Criterion,
        state: "open",
        owner: qingheId,
        assignee: qingheId,
        assignee_kind: "persona",
        required_actor: qingheId,
        due_at: null,
        next_review: `Next MT-1 pool evolution review for ${qingheId} after the 2026-W49 review.`,
        revision: 0,
      };
      const w48Snapshot = structuredClone(rawW48Card);
      const w49Snapshot = structuredClone(rawW49Card);

      const w48Action = normalizeMeetingAction(rawW48Card)!;
      const w49Action = normalizeMeetingAction(rawW49Card)!;
      const w48OwnerTicket = normalizeMeetingAction({
        ...rawW48Card,
        action_state: "returned",
        revision: 2,
        review_decision: rawW48Card.live_owner_status.ticket.review_decision,
        evidence_refs: rawW48Card.live_owner_status.ticket.evidence_refs,
      })!;

      const w48ListSummary = describeMeetingResearchTicket(w48OwnerTicket, t, personaNameMap);
      const w49ListSummary = describeMeetingResearchTicket(w49Action, t, personaNameMap);

      const dueLabel = isZh ? "期限／檢視" : "Due / review";
      const readDueValue = (row: HTMLElement) => {
        const dt = within(row).getByText(dueLabel);
        return dt.nextElementSibling?.textContent?.trim() ?? "";
      };

      // 1. Original W48 returned card & W49 open follow-up card match Research list exact timing text
      wrap(
        <AdoptedActionsSection
          meeting={operatorMeeting}
          actions={[w48Action, w49Action]}
          personaNameMap={personaNameMap}
          canAccessTicketRoute={canAccessMeetingTicketRoute({ roles: ["operator"], loading: false })}
        />,
      );

      const w48Row = screen.getByTestId(`meeting-action-${w48TicketId}`);
      const expectedW48 = isZh
        ? `下次檢視：於 2026-W48 檢視後，${qingheName} 的下一次池子演進會議檢視（尚未指定日期）`
        : `Next review: At ${qingheName}’s next Pool Evolution Review after the 2026-W48 review (date not specified)`;
      expect(readDueValue(w48Row)).toBe(expectedW48);
      expect(readDueValue(w48Row)).toBe(w48ListSummary.whenText);
      expect(within(w48Row).getByTestId("meeting-action-state")).toHaveTextContent(
        isZh ? "退回修正" : "Returned for correction",
      );
      expect(within(w48Row).getByTestId("meeting-action-criterion")).toHaveTextContent(w48Criterion);
      expect(within(w48Row).getByTestId("meeting-action-review-reason")).toHaveTextContent(
        w48ReturnReason,
      );
      expect(within(w48Row).getByTestId("meeting-action-next")).toHaveTextContent(qingheName);
      expect(within(w48Row).getByRole("link")).toHaveAttribute(
        "href",
        `/management/human-inbox/${encodeURIComponent(`meeting_action:${w48TicketId}`)}`,
      );
      if (isZh) {
        expect(readDueValue(w48Row)).not.toContain("策略池演進");
        expect(readDueValue(w48Row)).not.toMatch(
          /Next MT-1|pool evolution|review for|after the|\breview\./i,
        );
      } else {
        expect(readDueValue(w48Row)).not.toContain("(pool evolution;");
      }

      const w49Row = screen.getByTestId(`meeting-action-${w49TicketId}`);
      const expectedW49 = isZh
        ? `下次檢視：於 2026-W49 檢視後，${qingheName} 的下一次池子演進會議檢視（尚未指定日期）`
        : `Next review: At ${qingheName}’s next Pool Evolution Review after the 2026-W49 review (date not specified)`;
      expect(readDueValue(w49Row)).toBe(expectedW49);
      expect(readDueValue(w49Row)).toBe(w49ListSummary.whenText);
      expect(within(w49Row).getByTestId("meeting-action-state")).toHaveTextContent(
        isZh ? "待處理" : "Open",
      );
      expect(within(w49Row).getByTestId("meeting-action-deliverable")).toHaveTextContent(
        w49Deliverable,
      );
      expect(within(w49Row).getByTestId("meeting-action-criterion")).toHaveTextContent(w49Criterion);
      expect(within(w49Row).getByTestId("meeting-action-next")).toHaveTextContent(qingheName);
      expect(within(w49Row).getByRole("link")).toHaveAttribute(
        "href",
        `/management/human-inbox/${encodeURIComponent(`meeting_action:${w49TicketId}`)}`,
      );
      if (isZh) {
        expect(readDueValue(w49Row)).not.toContain("策略池演進");
        expect(readDueValue(w49Row)).not.toMatch(
          /Next MT-1|pool evolution|review for|after the|\breview\./i,
        );
      } else {
        expect(readDueValue(w49Row)).not.toContain("(pool evolution;");
      }

      // 1b. Originating Research list DOM rows match the meeting cards verbatim and preserve original meeting links
      cleanup();
      const chengchuanId = "persona-6507750312870d03a241";
      const chengchuanName = "澄川｜2317 台股 Paper 學習 R2";
      const chengchuanTicketId = "rt-action-ac71eba28b4007b1941a4c4adceab910";
      const chengchuanAction = normalizeMeetingAction({
        ticket_id: chengchuanTicketId,
        action_id: chengchuanTicketId,
        origin_meeting_id: "mtg-e585f6a827ede4d4",
        owner: chengchuanId,
        assignee: chengchuanId,
        assignee_kind: "persona",
        required_actor: "persona-pool-cycle",
        status: "submitted",
        action_state: "submitted",
        due_at: null,
        deliverable: "research_note",
        next_review: `Next MT-2 optimisation review for ${chengchuanId}`,
      })!;
      const combinedPersonaNames = new Map<string, string>([
        ...personaNameMap.entries(),
        [chengchuanId, chengchuanName],
      ]);
      const expectedChengchuan = isZh
        ? `下次檢視：於 ${chengchuanName} 的下一次優化會議檢視（尚未指定日期）`
        : `Next review: At ${chengchuanName}’s next Optimisation Review (date not specified)`;
      wrap(
        <MeetingResearchTicketsSection
          read={{ state: "ok", tickets: [w48OwnerTicket, w49Action, chengchuanAction] }}
          personaNames={combinedPersonaNames}
        />,
      );
      const listRows = screen.getAllByTestId("research-ticket-row");
      expect(listRows).toHaveLength(3);
      expect(within(listRows[0]).getByTestId("research-ticket-when").textContent?.trim()).toBe(
        expectedW48,
      );
      expect(within(listRows[0]).getByTestId("research-ticket-state")).toHaveTextContent(
        isZh ? "退回修正" : "Returned for correction",
      );
      expect(within(listRows[0]).getByTestId("research-ticket-next")).toHaveTextContent(qingheName);
      expect(
        within(listRows[0]).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" }),
      ).toHaveAttribute("href", `/management/meetings/mtg-dab680d691cfab61?action=${w48TicketId}`);

      expect(within(listRows[1]).getByTestId("research-ticket-when").textContent?.trim()).toBe(
        expectedW49,
      );
      expect(within(listRows[1]).getByTestId("research-ticket-state")).toHaveTextContent(
        isZh ? "待處理" : "Open",
      );
      expect(within(listRows[1]).getByTestId("research-ticket-next")).toHaveTextContent(qingheName);
      expect(
        within(listRows[1]).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" }),
      ).toHaveAttribute("href", `/management/meetings/mtg-1c19d48e07b2e695?action=${w49TicketId}`);

      expect(within(listRows[2]).getByTestId("research-ticket-when").textContent?.trim()).toBe(
        expectedChengchuan,
      );
      if (isZh) {
        expect(within(listRows[2]).getByTestId("research-ticket-when").textContent).not.toMatch(
          /optimisation|optimization/i,
        );
      }
      expect(
        within(listRows[2]).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" }),
      ).toHaveAttribute("href", `/management/meetings/mtg-e585f6a827ede4d4?action=${chengchuanTicketId}`);

      // Chengchuan original meeting card matches Research list verbatim
      cleanup();
      wrap(
        <AdoptedActionsSection
          meeting={operatorMeeting}
          actions={[chengchuanAction]}
          personaNameMap={combinedPersonaNames}
        />,
      );
      const chengchuanCardRow = screen.getByTestId(`meeting-action-${chengchuanTicketId}`);
      expect(readDueValue(chengchuanCardRow)).toBe(expectedChengchuan);
      if (isZh) {
        expect(readDueValue(chengchuanCardRow)).not.toMatch(/optimisation|optimization/i);
      }

      // 2. Unrevealed / anonymous viewer card never performs private-name lookup or leaks Qinghe
      cleanup();
      const viewerMeeting = {
        ...structuredClone(hostedShape.viewer),
        meeting_id: "mtg-dab680d691cfab61",
        anonymised_labels_revealed: false,
        label_reveal: {},
      } as unknown as MeetingDetail;
      const anonW48 = normalizeMeetingAction({
        ...rawW48Card,
        owner: null,
        assignee: null,
        owner_id: null,
        owner_label: "#?",
        required_actor: "#?",
        next_review: "Next MT-1 pool evolution review for #? after the 2026-W48 review.",
      })!;
      const { container: viewerContainer } = wrap(
        <AdoptedActionsSection
          meeting={viewerMeeting}
          actions={[anonW48]}
          personaNameMap={personaNameMap}
        />,
      );
      const viewerRow = screen.getByTestId(`meeting-action-${w48TicketId}`);
      expect(readDueValue(viewerRow)).toBe(
        isZh
          ? "下次檢視：於 2026-W48 檢視後，匿名參與者 的下一次池子演進會議檢視（尚未指定日期）"
          : "Next review: At Anonymous participant’s next Pool Evolution Review after the 2026-W48 review (date not specified)",
      );
      for (const el of viewerContainer.querySelectorAll("details")) el.open = true;
      expect(viewerContainer.textContent ?? "").not.toContain(qingheName);
      expect(viewerContainer.textContent ?? "").not.toContain(qingheId);

      // 3. No-map caller (Human Gate reuse) keeps role fallback without private-name lookup and preserves period-less verbatim
      cleanup();
      const chairOnlyMeeting = {
        meeting_id: "mtg-no-map-after-week",
        meeting_type: "MT-1",
        status: "closed",
        anonymised_labels_revealed: true,
        chair_persona_id: qingheId,
        chair_persona_display_name: qingheName,
        participants: [],
        rounds: [],
      } as unknown as MeetingDetail;
      wrap(
        <MeetingActionResponseCard
          meeting={chairOnlyMeeting}
          work={work({
            ticketId: w48TicketId,
            meetingId: "mtg-no-map-after-week",
            owner: qingheId,
            assignee: qingheId,
            assigneeKind: "persona",
            requiredActor: qingheId,
            nextReview: `Next MT-1 pool evolution review for ${qingheId} after the 2026-W48 review.`,
          })}
        />,
      );
      const noMapRow = screen.getByTestId(`meeting-action-${w48TicketId}`);
      expect(readDueValue(noMapRow)).toBe(
        isZh
          ? "下次檢視：於 2026-W48 檢視後，主席 的下一次池子演進會議檢視（尚未指定日期）"
          : "Next review: At Chair’s next Pool Evolution Review after the 2026-W48 review (date not specified)",
      );
      expect(noMapRow.textContent ?? "").not.toContain(qingheName);

      // Period-less after-week string on no-map caller remains verbatim (preserving no-map contract)
      expect(
        formatMeetingActionWhen(
          `Next MT-1 pool evolution review for ${qingheId} after the 2026-W48 review`,
          chairOnlyMeeting,
          t,
        ),
      ).toBe(`Next MT-1 pool evolution review for ${qingheId} after the 2026-W48 review`);

      expect(rawW48Card).toEqual(w48Snapshot);
      expect(rawW49Card).toEqual(w49Snapshot);
    });
  }
});


describe("original chair review readback", () => {
  afterEach(cleanup);
  const tid = "rt-action-2062525f1f69efb40a3dee02571203bc";
  const origin = "mtg-9857b34f04dac356", reviewing = "mtg-59471efd53feb455";
  const ref = {
    action_id: tid, origin_meeting_id: origin, reviewing_meeting_id: reviewing,
    reviewing_meeting_href: `/management/meetings/${reviewing}?action=${tid}`,
    submitted_revision: 1, reason: "invalid_review_criterion_or_evidence", detail: "criterion_changed",
    reviewed_at: "2026-12-02T10:15:59Z",
  };
  const raw = (over: Record<string, unknown> = {}) => ({
    ticket_id: tid, meeting_id: origin, assignee: "persona-chengchuan", assignee_kind: "persona",
    owner_display_name: "澄川", deliverable: "research_note", state: "open", revision: 0,
    required_actor: "consultation-svc", last_failed_chair_review: ref,
    live_owner_status: { status: "ok", ticket: { state: "submitted", revision: 1,
      required_actor: "consultation-svc", submitted_at: "2026-12-02T10:08:49Z",
      evidence_refs: [{ kind: "research_note", artifact_id: "note-chengchuan" }] } },
    ...over,
  });
  for (const locale of ["zh-TW", "en-US"]) {
    const zh = locale === "zh-TW";
    it(`explains same-revision review on issuing and reviewing cards with exact links (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      for (const mid of [origin, reviewing]) {
        const action = normalizeMeetingAction(raw(mid === reviewing ? { state: "submitted", revision: 1 } : {}))!;
        wrap(<MeetingActionRow action={action} meeting={{ meeting_id: mid,
          prior_action_review_failures: [ref] } as unknown as MeetingDetail} />);
        expect(screen.getByTestId("meeting-action-state")).toHaveTextContent(zh ? "已提交，尚未驗收" : "Submitted, not yet accepted");
        expect(screen.getByTestId("meeting-action-failed-review")).toHaveTextContent(zh ? "驗收依據與原條件不符" : "acceptance criterion differed from the original");
        expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(zh ? "由主席依原驗收條件重新審查" : "chair must re-review against the original acceptance criterion");
        expect(within(screen.getByTestId("meeting-action-failed-review")).getByRole("link")).toHaveAttribute("href", ref.reviewing_meeting_href);
        expect(screen.getByTestId("meeting-action-failed-review")).toHaveTextContent(reviewing);
        expect(screen.getByTestId("meeting-action-failed-review")).toHaveTextContent(new Date(ref.reviewed_at).toLocaleString());
        expect(screen.getByTestId("meeting-action-at-meeting")).toHaveTextContent(mid === origin ? zh ? "第 0 版 · 尚未執行" : "Revision 0 · Not executed yet" : zh ? "第 1 版" : "Revision 1");
        expect(screen.getByTestId("meeting-action-current")).toHaveTextContent(zh ? "第 1 版" : "Revision 1");
        expect(screen.getByTestId("meeting-action-current")).toHaveTextContent("2026");
        expect(screen.getByTestId("meeting-action-next")).not.toHaveTextContent(zh ? "重新提交" : "resubmission");
        cleanup();
      }
    });
    it(`keeps historical rev-0 separate from first submission, missing time and unavailable current state (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const action = normalizeMeetingAction(raw({ ticket_id: "rt-action-ac71eba28b4007b1941a4c4adceab910", last_failed_chair_review: null }))!;
      wrap(<MeetingActionRow action={action} meeting={{ meeting_id: "mtg-c7bc36c4e4522551" } as MeetingDetail} />);
      expect(screen.getByTestId("meeting-action-at-meeting")).toHaveTextContent(zh ? "開會當時第 0 版 · 尚未執行" : "At the meetingRevision 0 · Not executed yet");
      expect(screen.getByTestId("meeting-action-current")).toHaveTextContent(zh ? "目前第 1 版" : "CurrentlyRevision 1");
      expect(screen.getByTestId("meeting-action-next")).toHaveTextContent(zh ? "等待下次會議審查驗收" : "awaiting review at the next meeting");
      expect(screen.queryByTestId("meeting-action-failed-review")).toBeNull();
      cleanup();
      wrap(<MeetingActionRow action={normalizeMeetingAction(raw({ last_failed_chair_review: null,
        live_owner_status: { status: "ok", state: "submitted", revision: 1, required_actor: "consultation-svc" } }))!} meeting={{ meeting_id: origin } as MeetingDetail} />);
      expect(screen.getByTestId("meeting-action-current")).toHaveTextContent(zh ? "提交時間無法確認" : "Submission time cannot be confirmed");
      cleanup();
      wrap(<MeetingActionRow action={normalizeMeetingAction(raw({ live_owner_status: { status: "unavailable" } }))!} meeting={{ meeting_id: origin } as MeetingDetail} />);
      expect(screen.getByTestId("meeting-action-current")).toHaveTextContent(zh ? "原單目前狀態無法確認" : "Current original ticket state cannot be confirmed");
      expect(screen.queryByTestId("meeting-action-failed-review")).toBeNull();
    });
    it(`retains legacy, anonymous, nonmatching and effective-disposition wording (${locale})`, async () => {
      await i18n.changeLanguage(locale);
      const cases = [
        { last_failed_chair_review: undefined },
        { last_failed_chair_review: { ...ref, submitted_revision: 0 } },
        { last_failed_chair_review: { ...ref, action_id: "other-ticket" } },
        { last_failed_chair_review: { ...ref, origin_meeting_id: "other-origin" } },
        { owner_label: "#1", owner_id: "#1" },
        { live_owner_status: { status: "denied", state: "submitted", revision: 1 } },
        ...["returned", "accepted", "superseded"].map((state) => ({ live_owner_status: { status: "ok", state, revision: 1, required_actor: "persona-chengchuan", review_decision: { decision: state, reason: "Effective Research disposition" } } })),
      ];
      for (const over of cases) {
        wrap(<MeetingActionRow action={normalizeMeetingAction(raw(over))!} meeting={{ meeting_id: origin } as MeetingDetail} />);
        expect(screen.queryByTestId("meeting-action-failed-review")).toBeNull();
        expect(screen.getByTestId("meeting-action-state")).not.toHaveTextContent("invalid_review");
        cleanup();
      }
      for (const detail of [null, "incomplete_evidence_set"]) {
        wrap(<MeetingActionRow action={normalizeMeetingAction(raw({ last_failed_chair_review: { ...ref, detail, reviewed_at: null } }))!} meeting={{ meeting_id: origin } as MeetingDetail} />);
        expect(screen.getByTestId("meeting-action-failed-review")).toHaveTextContent(detail ? zh ? "佐證不完整" : "evidence set was incomplete" : zh ? "詳細原因未記錄" : "detailed reason was not recorded");
        expect(screen.getByTestId("meeting-action-failed-review")).toHaveTextContent(zh ? "審查時間無法確認" : "review time cannot be confirmed");
        cleanup();
      }
    });
  }
});

describe("meeting wait-for-evidence action row link and anchor (FE-MEETING-WAIT-EVIDENCE-20261229)", () => {
  afterEach(cleanup);

  it("sets stable anchor id, shows blocking badge only during active matching wait, and blocks unsafe ticket_href", async () => {
    await i18n.changeLanguage("zh-TW");
    const action = normalizeMeetingAction({
      ticket_id: "rt-wait-001",
      meeting_id: "mtg-prev",
      owner_display_name: "衡岳",
      owner_kind: "persona",
      deliverable: "research_note",
      state: "open",
      ticket_href: "javascript:alert(1)",
    })!;

    // Unsafe ticket_href replaced with safe deterministic route during normalization
    expect(action.ticket_href).toBe("/management/human-inbox/meeting_action%3Art-wait-001");

    // Matching active wait shows blocking badge and anchor id
    wrap(
      <MeetingActionRow
        action={action}
        meeting={{
          meeting_id: "mtg-curr",
          meeting_type: "MT-1",
          status: "waiting_for_evidence",
          effective_status: "waiting_for_evidence",
          wait_state: {
            ticket_id: "rt-wait-001",
            assignee: "persona-hengyue",
            question: "Need slippage data",
            deadline_at: "2026-12-30T13:30:00Z",
          },
          participants: [],
          rounds: [],
        } as unknown as MeetingDetail}
      />,
    );
    const row = screen.getByTestId("meeting-action-rt-wait-001");
    expect(row).toHaveAttribute("id", "meeting-action-rt-wait-001");
    expect(screen.getByTestId("meeting-action-blocking-wait")).toHaveTextContent("本會議等待中");
    cleanup();

    // Failed meeting suppresses blocking badge
    wrap(
      <MeetingActionRow
        action={{ ...action, ticket_href: "https://evil.example/bad" }}
        canAccessTicketRoute={canAccessMeetingTicketRoute({ roles: ["operator"], loading: false })}
        meeting={{
          meeting_id: "mtg-curr",
          meeting_type: "MT-1",
          status: "waiting_for_evidence",
          effective_status: "execution_failed",
          execution_state: { status: "dead_letter" },
          wait_state: {
            ticket_id: "rt-wait-001",
            assignee: "persona-hengyue",
            question: "Need slippage data",
            deadline_at: "2026-12-30T13:30:00Z",
          },
          participants: [],
          rounds: [],
        } as unknown as MeetingDetail}
      />,
    );
    expect(screen.queryByTestId("meeting-action-blocking-wait")).not.toBeInTheDocument();
    const safeLink = screen.getByRole("link", { name: "開啟原始工單" });
    expect(safeLink).toHaveAttribute(
      "href",
      "/management/human-inbox/meeting_action%3Art-wait-001",
    );
    expect(safeLink.getAttribute("href")).not.toContain("evil.example");
  });

  it.each(["zh-TW", "en-US"])(
    "ignores arbitrary /management/ ticket_href, blocks unsafe ticket_id, and shares permission gating in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const openTicketName = locale === "zh-TW" ? "開啟原始工單" : "Open the original ticket";
      const carryover = normalizeMeetingAction({
        ticket_id: "rt-action-carryover",
        action_id: "rt-action-carryover",
        meeting_id: "mtg-prev",
        owner_display_name: "衡岳",
        owner_kind: "persona",
        deliverable: "research_note",
        state: "open",
        ticket_href: "/management/meetings/mtg-wait-r2",
      })!;

      expect(carryover.ticket_href).toBe(
        "/management/human-inbox/meeting_action%3Art-action-carryover",
      );

      // Even if a caller passes a mutated /management/meetings/... ticket_href,
      // MeetingActionRow always builds the canonical validated ticket route when permitted.
      wrap(
        <MeetingActionRow
          action={{ ...carryover, ticket_href: "/management/meetings/mtg-wait-r2" }}
          canAccessTicketRoute={canAccessMeetingTicketRoute({ roles: ["operator"], loading: false })}
          meeting={{
            meeting_id: "mtg-wait-r2",
            meeting_type: "MT-1",
            status: "waiting_for_evidence",
            effective_status: "waiting_for_evidence",
            anonymised_labels_revealed: true,
            participants: [],
            rounds: [],
          } as unknown as MeetingDetail}
        />,
      );
      const link = screen.getByRole("link", { name: openTicketName });
      expect(link).toHaveAttribute(
        "href",
        "/management/human-inbox/meeting_action%3Art-action-carryover",
      );
      expect(link.getAttribute("href")).not.toContain("/management/meetings/mtg-wait-r2");
      cleanup();

      // Unsafe ticket_id with /management/ ticket_href renders no link
      wrap(
        <MeetingActionRow
          action={{
            ...carryover,
            action_id: "../evil",
            ticket_id: "../evil",
            ticket_href: "/management/meetings/mtg-wait-r2",
          }}
        />,
      );
      expect(screen.queryByRole("link", { name: openTicketName })).not.toBeInTheDocument();
      cleanup();

      // canAccessTicketRoute=false hides original ticket link
      wrap(
        <MeetingActionRow
          action={carryover}
          canAccessTicketRoute={false}
          meeting={{
            meeting_id: "mtg-wait-r2",
            meeting_type: "MT-1",
            status: "waiting_for_evidence",
            anonymised_labels_revealed: true,
            participants: [],
            rounds: [],
          } as unknown as MeetingDetail}
        />,
      );
      expect(screen.queryByRole("link", { name: openTicketName })).not.toBeInTheDocument();
      cleanup();

      // anonymised_labels_revealed=false hides original ticket link
      wrap(
        <MeetingActionRow
          action={carryover}
          meeting={{
            meeting_id: "mtg-wait-r2",
            meeting_type: "MT-1",
            status: "waiting_for_evidence",
            anonymised_labels_revealed: false,
            participants: [],
            rounds: [],
          } as unknown as MeetingDetail}
        />,
      );
      expect(screen.queryByRole("link", { name: openTicketName })).not.toBeInTheDocument();
    },
  );

  it.each(["zh-TW", "en-US"])(
    "fails closed when canAccessTicketRoute is omitted, loading, empty, missing, or viewer in %s",
    async (locale) => {
      await i18n.changeLanguage(locale);
      const openTicketName = locale === "zh-TW" ? "開啟原始工單" : "Open the original ticket";
      const carryover = normalizeMeetingAction({
        ticket_id: "rt-action-carryover",
        action_id: "rt-action-carryover",
        meeting_id: "mtg-prev",
        owner_display_name: "衡岳",
        owner_kind: "persona",
        deliverable: "research_note",
        state: "open",
      })!;
      const meeting = {
        meeting_id: "mtg-wait-r2",
        meeting_type: "MT-1",
        status: "waiting_for_evidence",
        effective_status: "waiting_for_evidence",
        anonymised_labels_revealed: true,
        participants: [],
        rounds: [],
      } as unknown as MeetingDetail;

      // Omitting canAccessTicketRoute defaults to false on Row, Prior, and Adopted
      wrap(
        <div>
          <MeetingActionRow action={carryover} meeting={meeting} />
          <PriorActionsSection read={{ state: "ok", items: [carryover] }} meeting={meeting} />
          <AdoptedActionsSection actions={[carryover]} meeting={meeting} />
        </div>,
      );
      expect(screen.queryByRole("link", { name: openTicketName })).not.toBeInTheDocument();
      cleanup();

      // Loading / missing / empty / viewer role cases all deny
      for (const opts of [
        { loading: true, roles: [] as string[] },
        { loading: true, roles: ["operator"] },
        { loading: false, roles: [] as string[] },
        { loading: false, roles: undefined },
        { loading: false, roles: ["viewer"] },
      ]) {
        wrap(
          <MeetingActionRow
            action={carryover}
            meeting={meeting}
            canAccessTicketRoute={canAccessMeetingTicketRoute(opts)}
          />,
        );
        expect(screen.queryByRole("link", { name: openTicketName })).not.toBeInTheDocument();
        cleanup();
      }

      // Confirmed operator shows the canonical link
      wrap(
        <MeetingActionRow
          action={carryover}
          meeting={meeting}
          canAccessTicketRoute={canAccessMeetingTicketRoute({ loading: false, roles: ["operator"] })}
        />,
      );
      expect(screen.getByRole("link", { name: openTicketName })).toHaveAttribute(
        "href",
        "/management/human-inbox/meeting_action%3Art-action-carryover",
      );
    },
  );
});
