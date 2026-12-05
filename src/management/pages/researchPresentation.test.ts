import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { normalizeMeetingAction } from "@/lib/bff-v1/meetings";
import {
  demandReasonText,
  describeMeetingResearchTicket,
  formatMeetingActionNextStep,
  formatMeetingTicketTiming,
  isControllerActor,
  KNOWN_REASON_TOKENS,
  resolveMeetingWorkPresentation,
} from "./researchPresentation";
import { formatMeetingActionWhen } from "./meetings/meetingDisplay";

const refusal = "template_search_unavailable:survivorship_unattested:includes_delisted,includes_suspended";
// Backend detail lists contain colons and can be cut mid-JSON at 2048 characters.
const detailed = refusal + ';delisted.reasons=["6 weekday(s) inside the window have no stored session (2026-02-16..): cannot be accounted for without the calendar dataset"];delisted.gaps=[{"session":"2026-02-16","reason":"missing:stored_session"}];suspended.reasons=["coverage: unconfirmed"];suspended.gaps=[]';

describe.each(["zh-TW", "en-US"])("shared template refusal explanations in %s", (language) => {
  const t = i18n.getFixedT(language);

  it("recognises all three refusal tokens and explains exactly the false coverage flags", () => {
    for (const token of ["survivorship_unattested", "market_evaluation_over_memory", "market_evaluation_over_limit"]) {
      expect(KNOWN_REASON_TOKENS).toContain(token);
    }
    for (const flags of ["includes_delisted,includes_suspended", "includes_suspended", "includes_delisted"]) {
      const result = demandReasonText(`template_search_unavailable:survivorship_unattested:${flags}`, t)!;
      expect(result.raw).toBeNull();
      for (const [flag, key] of [["includes_delisted", "coverageDelisted"], ["includes_suspended", "coverageSuspended"]]) {
        expect(result.text.includes(t(`research.demand.reasons.${key}`))).toBe(flags.includes(flag));
      }
      expect(result.text).not.toContain(t("research.demand.reasons.template_search_unavailable"));
      expect(result.text).toMatch(language === "en-US" ? /tried no template and spent no trial/ : /未嘗試任何範本，也未耗用試驗次數/);
    }
  });

  it("ignores colon-bearing detail lists, injected known tokens, ellipses and 2048-character truncation", () => {
    for (const code of [detailed, detailed + ";suspended.reasons=[" + "coverage: ".repeat(250),
      detailed + ';suspended.reasons=["template_integrity_mismatch:171:includes_delisted..."]']) {
      expect(demandReasonText(code.slice(0, 2048), t)).toEqual(demandReasonText(refusal, t));
    }
    const unknown = "template_search_unavailable:future_refusal;details=[\"survivorship_unattested:includes_suspended\"]";
    expect(demandReasonText(unknown, t)).toEqual({ text: t("research.demand.reasons.template_search_unavailable"), raw: unknown });
  });

  it("explains the real memory and size stops with and without the new failure prefix", () => {
    for (const prefix of ["", "template_search_unavailable:"]) {
      for (const memory of ["339406848+257949696:402653184", "unreadable+257949696:unreadable"]) {
        const reason = demandReasonText(`${prefix}market_evaluation_over_memory:${memory}`, t)!;
        expect(reason).toEqual({ text: t("research.demand.reasons.market_evaluation_over_memory"), raw: null });
        expect(reason.text).not.toMatch(/339406848|257949696|402653184|unreadable/);
      }
      const reason = demandReasonText(`${prefix}market_evaluation_over_limit:60x485:5200`, t)!;
      expect(reason).toEqual({ text: t("research.demand.reasons.market_evaluation_over_limit", { symbols: "60", days: "485", cap: "5200" }), raw: null });
      for (const value of ["60", "485", "5200"]) expect(reason.text).toContain(value);
    }
  });
});

describe.each(["zh-TW", "en-US"] as const)(
  "shared meeting work presentation and next-step helpers in %s (FE-MEETING-ACTION-ORIGINAL-REVIEW-READABILITY-20261203)",
  (language) => {
    const t = i18n.getFixedT(language);
    const isZh = language === "zh-TW";
    const chengchuanId = "persona-6507750312870d03a241";
    const chengchuanName = "澄川｜2317 台股 Paper 學習 R2";
    const personaNameMap = new Map([[chengchuanId, chengchuanName]]);
    const longRequirement =
      "One read-only research_note for artifact-persona-paper-039ad01f8bcd2b4aa466 covering the baseline lookup, pool version 6 health, and availability of evaluation matched to the registered strategy. Make no state changes.";

    it("resolves verified live research_note work kind and consultation-svc next-review wording matching Research list", () => {
      const cardAction = normalizeMeetingAction({
        ticket_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
        action_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
        source_action_id: "mtg-e585f6a827ede4d4-baseline-health-note",
        deliverable: longRequirement,
        state: "open",
        assignee: chengchuanId,
        assignee_kind: "persona",
        next_review: `Next MT-2 optimisation review for ${chengchuanId}`,
        live_owner_status: {
          status: "ok",
          ticket: {
            state: "submitted",
            revision: 1,
            required_actor: "consultation-svc",
            reviewed_at: null,
            evidence_refs: [
              { kind: "research_note", artifact_id: "note-action-e9828a0f33fb33dedea2861719268a51" },
            ],
          },
        },
      })!;
      const ownerTicket = normalizeMeetingAction({
        ticket_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
        action_id: "rt-action-ac71eba28b4007b1941a4c4adceab910",
        title: longRequirement,
        deliverable: longRequirement,
        state: "submitted",
        owner: chengchuanId,
        assignee_kind: "persona",
        required_actor: "consultation-svc",
        evidence_refs: [
          { kind: "research_note", artifact_id: "note-action-e9828a0f33fb33dedea2861719268a51" },
        ],
      })!;

      const listSummary = describeMeetingResearchTicket(ownerTicket, t, personaNameMap);
      const cardWork = resolveMeetingWorkPresentation(cardAction, cardAction, t, {
        personaNameMap,
        effectiveState: "submitted",
        effectiveEvidenceItems: cardAction.live_owner_status?.evidence_items,
      });
      const cardNext = formatMeetingActionNextStep(
        {
          state: "submitted",
          requiredActor: "consultation-svc",
          nextActorDisplay: "consultation-svc",
          ownerDisplay: chengchuanName,
          ownerKind: "persona",
          fallbackWhenNoRequiredActor: false,
        },
        t,
      );

      expect(isControllerActor("consultation-svc")).toBe(true);
      expect(isControllerActor("persona-pool-cycle")).toBe(true);
      expect(isControllerActor("chair-reviewer")).toBe(false);
      expect(cardWork.subject).toBeNull();
      expect(cardWork.primaryLabel).toBe(isZh ? "研究筆記" : "Research note");
      expect(cardWork.primaryLabel).toBe(listSummary.primaryLabel);
      expect(cardNext).toBe(
        isZh ? "下一步：等待下次會議審查驗收" : "Next: awaiting review at the next meeting",
      );
      expect(cardNext).toBe(listSummary.nextStepText);
      expect(cardNext).not.toContain("consultation-svc");
    });

    it("never infers work kind from free-prose word fragments and respects authored subjects, legacy copies, and anonymous redaction", () => {
      const openFreeProse = normalizeMeetingAction({
        ticket_id: "rt-free-prose",
        deliverable: longRequirement,
        title: `${longRequirement.slice(0, 80)}...`,
        state: "open",
        assignee: chengchuanId,
      })!;
      const openWork = resolveMeetingWorkPresentation(openFreeProse, openFreeProse, t, {
        personaNameMap,
      });
      expect(openWork.subject).toBeNull();
      expect(openWork.primaryLabel).toBe(isZh ? "會議研究工作" : "Meeting research work");

      const authoredAction = normalizeMeetingAction({
        ticket_id: "rt-authored",
        title: `Verify baseline for ${chengchuanId}`,
        deliverable: longRequirement,
        state: "submitted",
        evidence_refs: [{ kind: "research_note", artifact_id: "note-1" }],
      })!;
      const revealedWork = resolveMeetingWorkPresentation(authoredAction, authoredAction, t, {
        personaNameMap,
        isAnonymous: false,
      });
      expect(revealedWork.subject).toBe(`Verify baseline for ${chengchuanName}`);
      expect(revealedWork.primaryLabel).toBe(isZh ? "研究筆記" : "Research note");

      // Anonymous context must ignore personaNameMap and suppress unredacted persona IDs in subject.
      const anonymousWork = resolveMeetingWorkPresentation(authoredAction, authoredAction, t, {
        personaNameMap,
        isAnonymous: true,
      });
      expect(anonymousWork.subject).toBeNull();
      expect(anonymousWork.primaryLabel).toBe(isZh ? "研究筆記" : "Research note");
    });

    it("preserves legitimate named reviewers, terminal states, and absent required_actor semantics", () => {
      expect(
        formatMeetingActionNextStep(
          {
            state: "submitted",
            requiredActor: "chair-reviewer",
            nextActorDisplay: "chair-reviewer",
            ownerDisplay: chengchuanName,
            fallbackWhenNoRequiredActor: false,
          },
          t,
        ),
      ).toBe(
        isZh ? "下一步：等待 chair-reviewer 審查驗收" : "Next: awaiting review by chair-reviewer",
      );

      expect(
        formatMeetingActionNextStep(
          {
            state: "submitted",
            requiredActor: null,
            ownerDisplay: chengchuanName,
            fallbackWhenNoRequiredActor: false,
          },
          t,
        ),
      ).toBeNull();

      expect(
        formatMeetingActionNextStep(
          {
            state: "accepted",
            requiredActor: "consultation-svc",
            fallbackWhenNoRequiredActor: false,
          },
          t,
        ),
      ).toBeNull();

      expect(
        formatMeetingActionNextStep(
          {
            state: "superseded",
            requiredActor: null,
            fallbackWhenNoRequiredActor: false,
          },
          t,
        ),
      ).toBeNull();

      expect(
        formatMeetingActionNextStep(
          {
            state: "superseded",
            requiredActor: null,
            fallbackWhenNoRequiredActor: true,
          },
          t,
        ),
      ).toBe(
        isZh
          ? "已停用（重複工單），工作由原工單繼續"
          : "Retired as duplicate; work continues on the original ticket",
      );

      expect(
        formatMeetingActionNextStep(
          {
            state: "waiting_human_input",
            requiredActor: "operator",
            nextActorDisplay: isZh ? "人類負責人" : "Human owner",
            fallbackWhenNoRequiredActor: false,
          },
          t,
        ),
      ).toBe(
        isZh
          ? "下一步：等待 人類負責人 補充所需資訊"
          : "Next: waiting for input from Human owner",
      );
    });
  },
);

describe.each(["zh-TW", "en-US"] as const)(
  "meeting research ticket presentation for retired duplicate and terminal states in %s",
  (language) => {
    const t = i18n.getFixedT(language);
    const isZh = language === "zh-TW";
    const QINGHE_ID = "persona-2448c7053e33ea48da47";
    const QINGHE_NAME = "青禾｜2330 台股 Paper 學習 R2";
    const personaNames = new Map<string, string>([[QINGHE_ID, QINGHE_NAME]]);

    it("presents a closed/superseded duplicate ticket with stale overdue bit and absent required actor without warning or active responsibility", () => {
      const normalized = normalizeMeetingAction({
        ticket_id: "rt-dup-20261203-002",
        source_action_id: "act-dup-20261203-002",
        origin_meeting_id: "mtg-qinghe-20261203",
        title: "Verify 2330 intraday drawdown sensitivity",
        deliverable: "research_note",
        acceptance_criterion: "Submit backtest table with 2330 drawdown sensitivity",
        owner_id: QINGHE_ID,
        owner_kind: "persona",
        status: "closed",
        action_state: "superseded",
        revision: 1,
        due_at: "2026-12-01T00:00:00Z",
        overdue: true,
        // required_actor intentionally omitted to match retire_duplicate wire output
      });
      expect(normalized).not.toBeNull();
      expect(normalized?.state).toBe("superseded");
      expect(normalized?.required_actor).toBeNull();
      expect(normalized?.overdue).toBe(true);

      const summary = describeMeetingResearchTicket(normalized!, t, personaNames);
      expect(summary.stateLabel).toBe(isZh ? "已停用（重複工單）" : "Retired (duplicate ticket)");
      expect(summary.isTerminal).toBe(true);
      expect(summary.showOverdue).toBe(false);
      expect(summary.nextStepText).toBe(
        isZh
          ? "已停用（重複工單），工作由原工單繼續"
          : "Retired as duplicate; work continues on the original ticket",
      );
      expect(summary.nextStepText).not.toBe(t("research.tickets.next.unknown"));
      expect(summary.nextStepText).not.toMatch(/^(?:下一步：|Next:)/);
      expect(summary.nextStepText).not.toMatch(/已驗收|Accepted|已執行|Executed/);
      expect(summary.ownerText).toContain(QINGHE_NAME);
      expect(summary.authoredTitle).toBe("Verify 2330 intraday drawdown sensitivity");
      expect(summary.acceptanceCriterion).toBe("Submit backtest table with 2330 drawdown sensitivity");
      expect(summary.technicalFields).toEqual(
        expect.arrayContaining([
          { key: "ticket_id", value: "rt-dup-20261203-002" },
          { key: "source_action_id", value: "act-dup-20261203-002" },
          { key: "origin_meeting_id", value: "mtg-qinghe-20261203" },
          { key: "revision", value: "1" },
        ]),
      );

      // Even if a stale required_actor is present on a superseded ticket, it must never render active next responsibility.
      const withStaleActor = describeMeetingResearchTicket(
        { ...normalized!, required_actor: QINGHE_ID },
        t,
        personaNames,
      );
      expect(withStaleActor.isTerminal).toBe(true);
      expect(withStaleActor.showOverdue).toBe(false);
      expect(withStaleActor.nextStepText).toBe(summary.nextStepText);
      expect(withStaleActor.nextStepText).not.toContain(QINGHE_NAME);

      // Anonymous superseded ticket preserves identity redaction and terminal suppression.
      const anonSuperseded = describeMeetingResearchTicket(
        { ...normalized!, owner_id: "#1", owner_label: "#1", required_actor: null },
        t,
        personaNames,
      );
      expect(anonSuperseded.isTerminal).toBe(true);
      expect(anonSuperseded.showOverdue).toBe(false);
      expect(anonSuperseded.ownerText).toContain("#1");
      expect(anonSuperseded.ownerText).not.toContain(QINGHE_ID);
      expect(anonSuperseded.nextStepText).toBe(summary.nextStepText);
    });

    it("suppresses stale overdue on accepted terminal tickets while preserving returned, open, and generic closed handling", () => {
      const accepted = normalizeMeetingAction({
        ticket_id: "rt-acc-20261203-001",
        origin_meeting_id: "mtg-qinghe-20261203",
        deliverable: "research_note",
        owner_id: QINGHE_ID,
        owner_kind: "persona",
        status: "closed",
        action_state: "accepted",
        revision: 2,
        due_at: "2026-12-01T00:00:00Z",
        overdue: true,
        required_actor: null,
      })!;
      const acceptedSummary = describeMeetingResearchTicket(accepted, t, personaNames);
      expect(acceptedSummary.stateLabel).toBe(isZh ? "已驗收" : "Accepted");
      expect(acceptedSummary.isTerminal).toBe(true);
      expect(acceptedSummary.showOverdue).toBe(false);
      expect(acceptedSummary.nextStepText).toBe(
        isZh ? "已驗收，無待辦後續" : "Accepted; no further action needed",
      );

      const returned = normalizeMeetingAction({
        ticket_id: "rt-orig-20261203-001",
        origin_meeting_id: "mtg-qinghe-20261203",
        deliverable: "research_note",
        owner_id: QINGHE_ID,
        owner_kind: "persona",
        status: "open",
        action_state: "returned",
        revision: 2,
        due_at: "2026-12-01T00:00:00Z",
        overdue: true,
        required_actor: QINGHE_ID,
        review_reason: "Include 2330 slippage sensitivity",
      })!;
      const returnedSummary = describeMeetingResearchTicket(returned, t, personaNames);
      expect(returnedSummary.stateLabel).toBe(isZh ? "退回修正" : "Returned for correction");
      expect(returnedSummary.isTerminal).toBe(false);
      expect(returnedSummary.showOverdue).toBe(true);
      expect(returnedSummary.nextStepText).toBe(
        t("research.tickets.next.returned", { actor: QINGHE_NAME }),
      );
      expect(returnedSummary.reviewReason).toBe("Include 2330 slippage sensitivity");

      const activeOpen = normalizeMeetingAction({
        ticket_id: "rt-open-20261203-003",
        origin_meeting_id: "mtg-qinghe-20261203",
        deliverable: "research_note",
        owner_id: QINGHE_ID,
        owner_kind: "persona",
        status: "open",
        action_state: "open",
        revision: 0,
        due_at: "2026-12-01T00:00:00Z",
        overdue: true,
        required_actor: QINGHE_ID,
      })!;
      const openSummary = describeMeetingResearchTicket(activeOpen, t, personaNames);
      expect(openSummary.isTerminal).toBe(false);
      expect(openSummary.showOverdue).toBe(true);
      expect(openSummary.nextStepText).toBe(
        t("research.tickets.next.execute", { actor: QINGHE_NAME }),
      );

      // Generic status="closed" without explicit superseded state must never be misclassified as superseded.
      const genericClosed = normalizeMeetingAction({
        ticket_id: "rt-closed-unknown-004",
        origin_meeting_id: "mtg-qinghe-20261203",
        deliverable: "research_note",
        owner_id: QINGHE_ID,
        status: "closed",
        overdue: true,
      })!;
      expect(genericClosed.state).toBe("unknown");
      const closedSummary = describeMeetingResearchTicket(genericClosed, t, personaNames);
      expect(closedSummary.isTerminal).toBe(false);
      expect(closedSummary.nextStepText).toBe(t("research.tickets.next.unknown"));
    });
  },
);

describe.each(["zh-TW", "en-US"] as const)(
  "relative review week timing (after recorded week) across Research list and meeting formatter in %s (FE-MEETING-TICKET-RELATIVE-REVIEW-WEEK-20261204)",
  (language) => {
    const t = i18n.getFixedT(language);
    const isZh = language === "zh-TW";
    const QINGHE_ID = "persona-2448c7053e33ea48da47";
    const QINGHE_NAME = "青禾｜2330 台股 Paper 學習 R3";
    const personaNames = new Map<string, string>([[QINGHE_ID, QINGHE_NAME]]);

    it("localizes both authentic Qinghe returned W48 and open W49 relative-after-week timings identically on Research list and meeting formatter with AFTER vs DURING distinction", () => {
      const w48Criterion =
        "Submit a read-only note for artifact-persona-paper-06d4775a9b6a8f63b311. Compare coverage with the required pool-health window. Do not substitute backtest data for observed history or change trading state.";
      const w48ReturnReason =
        "Its observed-history section reports five observations, whereas the December 2 snapshot reports six. Amend the same ticket.";
      const w49Deliverable =
        "Amend the read-only research note on the original ticket for artifact-persona-paper-06d4775a9b6a8f63b311. Do not open a duplicate ticket.";
      const w49Criterion =
        "Cite each observation snapshot's source, version if available, and as-of time; reconcile five versus six or explain why reconciliation is not possible.";

      const w48Returned = normalizeMeetingAction({
        ticket_id: "rt-action-978778a2e816de5292558b64c31fb79e",
        action_id: "rt-action-978778a2e816de5292558b64c31fb79e",
        source_action_id: "mtg-dab680d691cfab61:pool-v8:baseline-health-research-note",
        origin_meeting_id: "mtg-dab680d691cfab61",
        owner: QINGHE_ID,
        assignee: QINGHE_ID,
        assignee_kind: "persona",
        required_actor: QINGHE_ID,
        status: "open",
        action_state: "returned",
        revision: 2,
        due_at: null,
        deliverable: "research_note",
        acceptance_criterion: w48Criterion,
        next_review: `Next MT-1 pool evolution review for ${QINGHE_ID} after the 2026-W48 review.`,
        review_decision: {
          decision: "return",
          reason: w48ReturnReason,
          review_source: "mtg-1c19d48e07b2e695",
        },
      })!;

      const w49Open = normalizeMeetingAction({
        ticket_id: "rt-action-5ee04f8ab2ab649d87a377035cdac83e",
        action_id: "rt-action-5ee04f8ab2ab649d87a377035cdac83e",
        source_action_id: "rt-action-978778a2e816de5292558b64c31fb79e",
        origin_meeting_id: "mtg-1c19d48e07b2e695",
        owner: QINGHE_ID,
        assignee: QINGHE_ID,
        assignee_kind: "persona",
        required_actor: QINGHE_ID,
        status: "open",
        action_state: "open",
        revision: 0,
        due_at: null,
        deliverable: w49Deliverable,
        acceptance_criterion: w49Criterion,
        next_review: `Next MT-1 pool evolution review for ${QINGHE_ID} after the 2026-W49 review.`,
      })!;

      for (const [ticket, week] of [
        [w48Returned, "2026-W48"],
        [w49Open, "2026-W49"],
      ] as const) {
        const expectedCore = isZh
          ? `於 ${week} 檢視後，${QINGHE_NAME} 的下一次池子演進會議檢視（尚未指定日期）`
          : `At ${QINGHE_NAME}’s next Pool Evolution Review after the ${week} review (date not specified)`;
        const expectedFull = isZh ? `下次檢視：${expectedCore}` : `Next review: ${expectedCore}`;

        const listSummary = describeMeetingResearchTicket(ticket, t, personaNames);
        const directList = formatMeetingTicketTiming(
          { due_at: ticket.due_at, next_review: ticket.next_review },
          t,
          personaNames,
        );
        const cardCore = formatMeetingActionWhen(ticket.next_review, undefined, t, personaNames);
        const cardFull = t("meetingsCenter.detail.followThrough.nextReviewAt", { when: cardCore });

        expect(cardCore).toBe(expectedCore);
        expect(directList).toBe(expectedFull);
        expect(listSummary.whenText).toBe(expectedFull);
        expect(listSummary.whenText).toBe(cardFull);
        expect(listSummary.whenText).toContain(week);
        expect(listSummary.whenText).not.toMatch(/\d{4}[-/]\d{2}[-/]\d{2}/);
        expect(listSummary.whenText).not.toContain(isZh ? "前完成" : "Due ");
        if (isZh) {
          expect(listSummary.whenText).toContain(`${week} 檢視後`);
          expect(listSummary.whenText).not.toContain("策略池演進");
          expect(listSummary.whenText).not.toMatch(
            /Next MT-1|pool evolution|review for|after the|\breview\./i,
          );
        } else {
          expect(listSummary.whenText).toContain(`after the ${week} review`);
          expect(listSummary.whenText).not.toContain("(pool evolution;");
        }

        // Contrast AFTER vs DURING (scheduled week review)
        const duringReview = formatMeetingTicketTiming(
          { due_at: null, next_review: `${week} MT-1 pool evolution review for ${QINGHE_ID}` },
          t,
          personaNames,
        );
        expect(duringReview).not.toBe(listSummary.whenText);
        if (isZh) {
          expect(duringReview).toBe(
            `下次檢視：${week} ${QINGHE_NAME} 的池子演進會議檢視（pool evolution）`,
          );
          expect(duringReview).not.toContain("檢視後");
        } else {
          expect(duringReview).toBe(
            `Next review: ${week} Pool Evolution Review for ${QINGHE_NAME} (pool evolution)`,
          );
          expect(duringReview).not.toContain("after the");
        }
      }

      // Preserve ticket state, criteria, chair-authored work text, return reason, and next actor
      const w48Summary = describeMeetingResearchTicket(w48Returned, t, personaNames);
      expect(w48Summary.stateLabel).toBe(isZh ? "退回修正" : "Returned for correction");
      expect(w48Summary.primaryLabel).toBe(isZh ? "研究筆記" : "Research note");
      expect(w48Summary.acceptanceCriterion).toBe(w48Criterion);
      expect(w48Summary.reviewReason).toBe(w48ReturnReason);
      expect(w48Summary.nextStepText).toBe(
        t("research.tickets.next.returned", { actor: QINGHE_NAME }),
      );

      const w49Summary = describeMeetingResearchTicket(w49Open, t, personaNames);
      expect(w49Summary.stateLabel).toBe(isZh ? "待處理" : "Open");
      expect(w49Summary.primaryLabel).toBe(isZh ? "會議研究工作" : "Meeting research work");
      expect(w49Summary.authoredDeliverable).toBe(w49Deliverable);
      expect(w49Summary.acceptanceCriterion).toBe(w49Criterion);
      expect(w49Summary.nextStepText).toBe(
        t("research.tickets.next.execute", { actor: QINGHE_NAME }),
      );
    });

    it("protects anonymous views, keeps unknown/external prose and distinct scopes intact, deduplicates canonical scopes including Chengchuan undated MT-2, and preserves dated, absent, and system-persona schedules", () => {
      // 1. Anonymous actors (#?, #1, and isAnonymous=true with a populated personaNameMap) never leak private names
      const anonQ = formatMeetingTicketTiming(
        { due_at: null, next_review: `Next MT-1 pool evolution review for #? after the 2026-W48 review.` },
        t,
        personaNames,
      );
      expect(anonQ).toBe(
        isZh
          ? "下次檢視：於 2026-W48 檢視後，匿名參與者 的下一次池子演進會議檢視（尚未指定日期）"
          : "Next review: At Anonymous participant’s next Pool Evolution Review after the 2026-W48 review (date not specified)",
      );
      expect(anonQ).not.toContain(QINGHE_NAME);
      expect(anonQ).not.toContain(QINGHE_ID);

      const anonSeat = formatMeetingTicketTiming(
        { due_at: null, next_review: `Next MT-1 pool evolution review for #1 after the 2026-W49 review.` },
        t,
        personaNames,
      );
      expect(anonSeat).toBe(
        isZh
          ? "下次檢視：於 2026-W49 檢視後，#1 的下一次池子演進會議檢視（尚未指定日期）"
          : "Next review: At #1’s next Pool Evolution Review after the 2026-W49 review (date not specified)",
      );

      const anonFlagged = formatMeetingTicketTiming(
        {
          due_at: null,
          next_review: `Next MT-1 pool evolution review for ${QINGHE_ID} after the 2026-W48 review.`,
        },
        t,
        personaNames,
        true,
      );
      expect(anonFlagged).toBe(anonQ);
      expect(anonFlagged).not.toContain(QINGHE_NAME);
      expect(anonFlagged).not.toContain(QINGHE_ID);

      // 2. Externally authored or unknown prose / non-canonical scopes / invalid periods stay verbatim (no guessed time)
      for (const externalProse of [
        "After the 2026-W48 review, wait for broker settlement confirmation.",
        "Next MT-1 pool evolution review for persona-outside-roster-999 after the 2026-W48 review.",
        "Next MT-9 pool evolution review for persona-outside-roster-999 after the 2026-W48 review.",
        "Next MT-1 custom fee audit review for persona-outside-roster-999 after the 2026-W48 review.",
        "Next MT-1 pool evolution review for persona-outside-roster-999 after the 2026-W99 review.",
        "W48-MT1",
      ]) {
        const expected = isZh ? `下次檢視：${externalProse}` : `Next review: ${externalProse}`;
        expect(formatMeetingTicketTiming({ due_at: null, next_review: externalProse }, t, personaNames)).toBe(
          expected,
        );
      }

      // Non-canonical scope with known persona still preserves the prose without inventing a structured translation
      const customScopeKnown = `Next MT-1 custom fee audit review for ${QINGHE_ID} after the 2026-W48 review.`;
      expect(
        formatMeetingActionWhen(customScopeKnown, undefined, t, personaNames),
      ).toBe(`Next MT-1 custom fee audit review for ${QINGHE_NAME} after the 2026-W48 review.`);

      // Distinct authored scope without after-period is preserved intact; distinct canonical scope is localized
      const distinctAuthoredUndated = `Next MT-2 custom fee audit review for ${QINGHE_ID}`;
      expect(
        formatMeetingTicketTiming({ due_at: null, next_review: distinctAuthoredUndated }, t, personaNames),
      ).toBe(
        isZh
          ? `下次檢視：於 ${QINGHE_NAME} 的下一次優化會議檢視（custom fee audit；尚未指定日期）`
          : `Next review: At ${QINGHE_NAME}’s next Optimisation Review (custom fee audit; date not specified)`,
      );
      expect(
        formatMeetingTicketTiming(
          { due_at: null, next_review: `Next MT-1 optimisation review for ${QINGHE_ID} after the 2026-W48 review.` },
          t,
          personaNames,
        ),
      ).toBe(
        isZh
          ? `下次檢視：於 2026-W48 檢視後，${QINGHE_NAME} 的下一次池子演進會議檢視（優化；尚未指定日期）`
          : `Next review: At ${QINGHE_NAME}’s next Pool Evolution Review after the 2026-W48 review (optimisation; date not specified)`,
      );

      // 3. Authentic Chengchuan Nov24 submitted ticket (undated MT-2 optimisation) renders meeting once without raw English scope
      const CHENGCHUAN_ID = "persona-6507750312870d03a241";
      const CHENGCHUAN_NAME = "澄川｜2317 台股 Paper 學習 R2";
      const chengchuanMap = new Map<string, string>([[CHENGCHUAN_ID, CHENGCHUAN_NAME]]);
      const chengchuanRaw = `Next MT-2 optimisation review for ${CHENGCHUAN_ID}`;
      const chengchuanCard = formatMeetingActionWhen(chengchuanRaw, undefined, t, chengchuanMap);
      const chengchuanList = formatMeetingTicketTiming(
        { due_at: null, next_review: chengchuanRaw },
        t,
        chengchuanMap,
      );
      const expectedChengchuanCard = isZh
        ? `於 ${CHENGCHUAN_NAME} 的下一次優化會議檢視（尚未指定日期）`
        : `At ${CHENGCHUAN_NAME}’s next Optimisation Review (date not specified)`;
      const expectedChengchuanList = isZh
        ? `下次檢視：${expectedChengchuanCard}`
        : `Next review: ${expectedChengchuanCard}`;
      expect(chengchuanCard).toBe(expectedChengchuanCard);
      expect(chengchuanList).toBe(expectedChengchuanList);
      if (isZh) {
        expect(chengchuanList).not.toMatch(/optimisation|optimization/i);
        expect(chengchuanCard).not.toMatch(/optimisation|optimization/i);
      }

      // 4. Prior dated, undated, absent, and system-persona schedules stay intact
      expect(
        formatMeetingTicketTiming(
          { due_at: "2026-12-01T00:00:00Z", next_review: `Next MT-1 pool evolution review for ${QINGHE_ID} after the 2026-W48 review.` },
          t,
          personaNames,
        ),
      ).toContain(isZh ? "前完成" : "Due ");

      expect(
        formatMeetingTicketTiming({ due_at: null, next_review: null }, t, personaNames),
      ).toBe(isZh ? "期限未記錄" : "Due date not recorded");

      expect(
        formatMeetingTicketTiming(
          { due_at: null, next_review: `Next MT-2 optimisation review for ${QINGHE_ID}` },
          t,
          personaNames,
        ),
      ).toBe(
        isZh
          ? `下次檢視：於 ${QINGHE_NAME} 的下一次優化會議檢視（尚未指定日期）`
          : `Next review: At ${QINGHE_NAME}’s next Optimisation Review (date not specified)`,
      );

      expect(
        formatMeetingTicketTiming(
          {
            due_at: null,
            next_review: "Next MT-2 optimisation review for persona-risk-officer after the 2026-W49 review.",
          },
          t,
          new Map(),
        ),
      ).toBe(
        isZh
          ? "下次檢視：於 2026-W49 檢視後，風控官 的下一次優化會議檢視（尚未指定日期）"
          : "Next review: At Risk Officer’s next Optimisation Review after the 2026-W49 review (date not specified)",
      );
    });
  },
);
