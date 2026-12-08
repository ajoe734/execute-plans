// FE-COCKPIT-TRADING-OVERVIEW-20261201 — today's daily cycle + latest decision per trading persona.
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { CockpitLastGood, CockpitTodayItem } from "@/lib/v5/management/cockpit";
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
  single_name_limit: "singleName",
  risk_gate_rejected: "riskRule",
  reason_not_recorded: "notRecorded",
  broker_record_missing: "variance",
  broker_fill_mismatch: "variance",
  position_variance: "variance",
  cash_variance: "variance",
  reconciliation_check_failed: "variance",
  reconciliation_evidence_incomplete: "evidenceIncomplete",
  reconciliation_identity_unverified: "identityUnverified",
  reconciliation_failed: "reconciliationFailed",
  runtime_unhealthy_at_reconciliation: "deferred",
  broker_unavailable_at_reconciliation: "deferred",
  reconciliation_deferred_runtime_unhealthy: "deferred",
  reconciliation_deferred_broker_unavailable: "deferred",
};

/** Exact risk-gate refusal codes seen in the backend (execution expression policy / risk gate evidence). */
const LIFECYCLE_STATUS = new Set(["pendingSettlement", "expiredNoPrice", "supersededByPublication", "partiallyFilled"]);
/** Own-property-only lookup: backend codes are arbitrary strings (e.g. "constructor", "__proto__"). */
function own<T>(map: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}
function reasonLabel(t: TFunction, reason: string): string | null {
  if (!reason) return null;
  const key = own(REASON_KEYS, reason);
  // Arbitrary backend passthrough: unknown codes are neutral, never risk wording and never shown raw.
  return t(`mgmt.cockpit.today.reason.${key ?? "other"}`);
}

/**
 * Backend decision_status values (trade_journey TERMINAL_STATUSES + pulse states + paper lifecycle).
 * Each maps to an exact label key; anything else gets the neutral statusOther label.
 */
const STATUS_KEYS: Record<string, string> = {
  filled: "filled",
  completed: "completed",
  completed_with_variance: "completedWithVariance",
  no_order: "noOrder",
  unreconciled: "unreconciled",
  rejected: "refused",
  failed: "failed",
  cancelled: "cancelled",
  expired: "expired",
  partially_filled: "partiallyFilled",
  waiting_human: "waitingHuman",
  blocked: "blocked",
  executing: "statusExecuting",
  incomplete: "statusIncomplete",
  pending_settlement: "pendingSettlement",
  expired_no_price: "expiredNoPrice",
  superseded_by_publication: "supersededByPublication",
  open: "pending",
  available: "pending",
  running: "pending",
  in_progress: "pending",
};
const STATUS_WITH_REASON = new Set(["refused", "failed", "noOrder", "blocked", "unreconciled", "completedWithVariance", "pending"]);

/** Sentence for the latest decision from exact status/reason mappings; unknown tokens never show raw codes or risk wording. */
export function decisionText(t: TFunction, d: CockpitTodayItem["decision"]): string {
  const action = (d.action ?? "").toLowerCase();
  const status = (d.status ?? "").toLowerCase();
  if (!action && !status && d.quantity === null) return t("mgmt.cockpit.today.noDecision");
  const reason = (d.reason ?? "").toLowerCase();
  if (status === "unavailable" || status === "not_observed") return t(`mgmt.cockpit.today.${status === "unavailable" ? "noDecision" : "notObserved"}`);
  if (action === "hold" || action === "no_action" || action === "none") return t("mgmt.cockpit.today.hold");
  const actionText = action === "buy" ? t("mgmt.cockpit.today.buy") : action === "sell" ? t("mgmt.cockpit.today.sell") : null;
  const qty = d.quantity !== null ? t("mgmt.cockpit.today.shares", { count: d.quantity }) : "";
  // Null/unknown action never reads as an order: show quantity with an "action not provided" label.
  const head = actionText !== null ? `${actionText}${qty}` : `${t("mgmt.cockpit.today.actionMissing")}${qty ? `（${qty.trim()}）` : ""}`;
  const knownStatusKey = own(STATUS_KEYS, status);
  const lifecycle = own(LIFECYCLE_REASONS, reason) ?? (knownStatusKey && LIFECYCLE_STATUS.has(knownStatusKey) ? knownStatusKey : null);
  if (lifecycle) return `${head} ${t(`mgmt.cockpit.today.lifecycle.${lifecycle}`)}`;
  const statusKey = knownStatusKey ?? "statusOther";
  const reasonText = STATUS_WITH_REASON.has(statusKey) ? reasonLabel(t, reason) : null;
  const tail = reasonText ? `：${reasonText}` : "";
  const label = LIFECYCLE_STATUS.has(statusKey) ? t(`mgmt.cockpit.today.lifecycle.${statusKey}`) : t(`mgmt.cockpit.today.${statusKey}`);
  return `${head} ${label}${tail}`;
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
  /** Section served from the BFF last-good cache. */
  lastGood?: CockpitLastGood;
  /** The overview will be read once more shortly (this section was cut). */
  rereadPending?: boolean;
}

export const CockpitToday = ({ items, loading, incomplete, lastGood, rereadPending }: CockpitTodayProps) => {
  const { t } = useTranslation();
  const location = useLocation();
  return (
    <Card className="p-4" data-testid="cockpit-today">
      <h2 className="mb-3 text-sm font-semibold text-foreground">{t("mgmt.cockpit.today.title")}</h2>
      {items === undefined ? (
        <p className="text-sm text-muted-foreground">
          {incomplete || !loading ? t("mgmt.cockpit.today.incomplete") : t("mgmt.cockpit.today.loading")}
          {rereadPending && (
            <span className="mt-1 block text-xs text-muted-foreground" data-testid="today-reread-note">{t("mgmt.cockpit.rereadNote")}</span>
          )}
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
      {lastGood && (
        <p className="mt-1 text-xs text-status-warning" data-testid="today-last-good">
          {fmtTaipei(lastGood.lastKnownAt) ? t("mgmt.cockpit.lastGoodNote", { time: fmtTaipei(lastGood.lastKnownAt) }) : t("mgmt.cockpit.lastGoodNoteNoTime")}
        </p>
      )}
    </Card>
  );
};
