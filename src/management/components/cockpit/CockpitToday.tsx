// FE-COCKPIT-TRADING-OVERVIEW-20261201 — today's daily cycle + latest decision per trading persona.
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { CockpitTodayItem } from "@/lib/v5/management/cockpit";
import { tradeJourneyHref } from "@/management/navigation/tradeJourneyLinks";
import { fmtTaipei } from "@/lib/v5/management/cockpit";

/**
 * Explicit backend reason codes (trade journey outcome.reason_code) -> label key.
 * Lifecycle codes describe the paper decision, not a refusal; only risk-gate codes may use risk wording.
 */
const LIFECYCLE_REASONS: Record<string, "pendingSettlement" | "expiredNoPrice" | "supersededByPublication" | "partiallyFilled"> = {
  pending_settlement: "pendingSettlement",
  expired_no_price: "expiredNoPrice",
  target_session_not_reconciled_by_expiry: "expiredNoPrice",
  superseded_by_publication: "supersededByPublication",
  partially_filled: "partiallyFilled",
};
const REASON_KEYS: Record<string, string> = {
  insufficient_cash: "cash",
  insufficient_buying_power: "cash",
  insufficient_initial_margin: "cash",
  insufficient_position: "position",
  sell_without_holdings: "position",
  reason_not_recorded: "notRecorded",
  broker_record_missing: "variance",
  broker_fill_mismatch: "variance",
  position_variance: "variance",
  cash_variance: "variance",
  reconciliation_check_failed: "variance",
  runtime_unhealthy_at_reconciliation: "deferred",
  broker_unavailable_at_reconciliation: "deferred",
  reconciliation_deferred_runtime_unhealthy: "deferred",
  reconciliation_deferred_broker_unavailable: "deferred",
};

function reasonLabel(t: TFunction, reason: string): string | null {
  if (!reason) return null;
  const key = REASON_KEYS[reason];
  if (key) return t(`mgmt.cockpit.today.reason.${key}`);
  if (/single.?name|concentration|position.?limit/.test(reason)) return t("mgmt.cockpit.today.reason.singleName");
  if (/market.?closed|outside.?session|session.?closed/.test(reason)) return t("mgmt.cockpit.today.reason.session");
  if (/risk.?gate|risk.?rule|risk.?limit/.test(reason)) return t("mgmt.cockpit.today.reason.riskRule");
  return t("mgmt.cockpit.today.reason.other");
}

/** Chinese sentence for the latest decision; unknown tokens fall back to a neutral phrase, never a raw code or risk wording. */
export function decisionText(t: TFunction, d: CockpitTodayItem["decision"]): string {
  const action = (d.action ?? "").toLowerCase();
  const status = (d.status ?? "").toLowerCase();
  if (!action && !status && d.quantity === null) return t("mgmt.cockpit.today.noDecision");
  const reason = (d.reason ?? "").toLowerCase();
  if (action === "hold" || action === "no_action" || action === "none") return t("mgmt.cockpit.today.hold");
  const actionText = action === "buy" ? t("mgmt.cockpit.today.buy") : action === "sell" ? t("mgmt.cockpit.today.sell") : null;
  const qty = d.quantity !== null ? t("mgmt.cockpit.today.shares", { count: d.quantity }) : "";
  // Null/unknown action never reads as an order: show quantity with an "action not provided" label.
  const head = actionText !== null ? `${actionText}${qty}` : `${t("mgmt.cockpit.today.actionMissing")}${qty ? `（${qty.trim()}）` : ""}`;
  const lifecycle = LIFECYCLE_REASONS[reason] ?? (status === "expired_no_price" ? "expiredNoPrice" : status === "superseded_by_publication" ? "supersededByPublication" : status === "pending_settlement" ? "pendingSettlement" : null);
  if (lifecycle) return `${head} ${t(`mgmt.cockpit.today.lifecycle.${lifecycle}`)}`;
  const reasonText = reasonLabel(t, reason);
  const tail = reasonText ? `：${reasonText}` : "";
  if (/fill/.test(status)) return `${head} ${t("mgmt.cockpit.today.filled")}`;
  if (/reject|refus|block|denied/.test(status)) return `${head} ${t("mgmt.cockpit.today.refused")}${tail}`;
  if (/fail|error|cancel|expire/.test(status)) return `${head} ${t("mgmt.cockpit.today.failed")}${tail}`;
  if (/unavailable|missing/.test(status)) return t("mgmt.cockpit.today.noDecision");
  return `${head} ${t("mgmt.cockpit.today.pending")}${tail}`;
}

const cycleTone: Record<string, string> = {
  completed: "bg-status-success/10 text-status-success border-status-success/30",
  running: "bg-status-warning/15 text-status-warning border-status-warning/30",
  failed: "bg-status-failed/10 text-status-failed border-status-failed/30",
};

export interface CockpitTodayProps {
  items: CockpitTodayItem[] | undefined;
  loading: boolean;
  /** Names the section when the backend did not finish it. */
  incomplete: boolean;
}

export const CockpitToday = ({ items, loading, incomplete }: CockpitTodayProps) => {
  const { t } = useTranslation();
  const location = useLocation();
  return (
    <Card className="p-4" data-testid="cockpit-today">
      <h2 className="mb-3 text-sm font-semibold text-foreground">{t("mgmt.cockpit.today.title")}</h2>
      {items === undefined ? (
        <p className="text-sm text-muted-foreground">
          {incomplete || !loading ? t("mgmt.cockpit.today.incomplete") : t("mgmt.cockpit.today.loading")}
        </p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("mgmt.cockpit.today.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => {
            const when = fmtTaipei(item.cycle.updatedAt);
            return (
              <li key={item.personaId} className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="cockpit-today-row">
                <span className="font-medium">{item.personaName ?? t("mgmt.cockpit.unnamedPersona")}</span>
                <span className="flex items-center gap-2">
                  <Badge variant="outline" className={cycleTone[item.cycle.status]}>
                    {t(`mgmt.cockpit.today.cycle.${item.cycle.status}`)}
                  </Badge>
                  <span className="text-xs text-muted-foreground">{when ?? t("mgmt.cockpit.today.noCycleTime")}</span>
                </span>
                <Link
                  className="basis-full text-xs text-primary hover:underline"
                  to={tradeJourneyHref(location, { personaId: item.personaId, journeyId: item.decision.journeyId ?? undefined }, t("mgmt.cockpit.title"))}
                >
                  {decisionText(t, item.decision)}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
};
