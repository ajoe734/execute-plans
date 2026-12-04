import { createInstance } from "i18next";
import { describe, expect, it } from "vitest";
import en from "@/i18n/locales/en-US";
import zh from "@/i18n/locales/zh-TW";
import { formatExpressionReason } from "./expressionReason";

describe("formatExpressionReason", () => {
  it.each([
    ["zh-TW", ["現股做多", "個股期貨做多（槓桿）", "個股期貨放空", "平倉"], "其他下單方式："],
    ["en-US", ["Cash shares bought long", "Stock future bought long (leveraged)", "Stock future sold short", "Close position"], "Other order expression: "],
  ] as const)("localizes expressions and preserves unknown codes in %s", async (locale, labels, unknownPrefix) => {
    const i18n = createInstance();
    await i18n.init({
      lng: locale,
      fallbackLng: false,
      resources: { "zh-TW": { translation: zh }, "en-US": { translation: en } },
    });
    ["long_cash", "long_lever", "short_via_future", "close_leg"].forEach((code, index) => {
      expect(formatExpressionReason(code, i18n.t)).toBe(labels[index]);
      expect(formatExpressionReason(` ${code} `, i18n.t)).toBe(labels[index]);
    });
    for (const code of [undefined, null, "", "  "]) {
      expect(formatExpressionReason(code, i18n.t)).toBe("—");
    }
    // Unknown wire values stay identifiable, including object-property names.
    for (const code of ["future_expression_v2", "constructor", "__proto__"]) {
      expect(formatExpressionReason(` ${code} `, i18n.t)).toBe(`${unknownPrefix}${code}`);
    }
  });
});
