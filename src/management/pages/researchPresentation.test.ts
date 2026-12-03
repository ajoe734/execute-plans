import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { normalizeMeetingAction } from "@/lib/bff-v1/meetings";
import {
  demandReasonText,
  describeMeetingResearchTicket,
  formatMeetingActionNextStep,
  isControllerActor,
  KNOWN_REASON_TOKENS,
  resolveMeetingWorkPresentation,
} from "./researchPresentation";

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
          ? "已停用（重複工單，無須執行）"
          : "Retired as duplicate; no execution required",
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
