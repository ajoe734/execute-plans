import type { TFunction } from "i18next";

// Holdings reason_code records the expression policy's order choice, rather
// than the persona's decision rationale. Keep that wire field unchanged.
export function formatExpressionReason(code: string | null | undefined, t: TFunction): string {
  const value = code?.trim();
  if (!value) return "—";
  switch (value) {
    case "long_cash": return t("mgmt.portfolio.expressionLongCash");
    case "long_lever": return t("mgmt.portfolio.expressionLongLever");
    case "short_via_future": return t("mgmt.portfolio.expressionShortViaFuture");
    case "close_leg": return t("mgmt.portfolio.expressionCloseLeg");
    default: return t("mgmt.portfolio.expressionUnknown", { code: value });
  }
}
