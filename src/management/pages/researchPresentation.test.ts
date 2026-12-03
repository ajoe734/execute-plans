import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { normalizeMeetingAction } from "@/lib/bff-v1/meetings";
import {
  demandReasonText,
  describeMeetingResearchTicket,
  KNOWN_REASON_TOKENS,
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
