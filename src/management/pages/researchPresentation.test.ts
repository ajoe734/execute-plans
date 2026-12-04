import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { demandReasonText, KNOWN_REASON_TOKENS } from "./researchPresentation";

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
