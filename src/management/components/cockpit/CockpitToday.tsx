// FE-COCKPIT-TRADING-OVERVIEW-20261201 — today's daily cycle + latest decision per trading persona.
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { CockpitTodayItem } from "@/lib/v5/management/cockpit";
import { tradeJourneyHref } from "@/management/navigation/tradeJourneyLinks";
import { fmtTaipei } from "@/lib/v5/management/cockpit";

/** Chinese sentence for the latest decision; unknown tokens fall back to a generic phrase, never a raw code. */
export function decisionText(t: TFunction, d: CockpitTodayItem["decision"]): string {
  const action = (d.action ?? "").toLowerCase();
  const status = (d.status ?? "").toLowerCase();
  if (!action && !status) return t("mgmt.cockpit.today.noDecision");
  const reason = (d.reason ?? "").toLowerCase();
  let reasonText: string | null = null;
  if (reason) {
    if (/single.?name|concentration|position.?limit/.test(reason)) reasonText = t("mgmt.cockpit.today.reason.singleName");
    else if (/cash|insufficient|buying.?power/.test(reason)) reasonText = t("mgmt.cockpit.today.reason.cash");
    else if (/market.?closed|session|outside/.test(reason)) reasonText = t("mgmt.cockpit.today.reason.session");
    else reasonText = t("mgmt.cockpit.today.reason.other");
  }
  if (action === "hold" || action === "no_action" || action === "none") return t("mgmt.cockpit.today.hold");
  const actionText = action === "buy" ? t("mgmt.cockpit.today.buy") : action === "sell" ? t("mgmt.cockpit.today.sell") : t("mgmt.cockpit.today.otherAction");
  const qty = d.quantity !== null ? t("mgmt.cockpit.today.shares", { count: d.quantity }) : "";
  if (/fill/.test(status)) return `${actionText}${qty} ${t("mgmt.cockpit.today.filled")}`;
  if (/reject|refus|block|denied/.test(status)) {
    return `${actionText}${qty} ${t("mgmt.cockpit.today.refused")}${reasonText ? `：${reasonText}` : ""}`;
  }
  if (/fail|error|cancel|expire/.test(status)) {
    return `${actionText}${qty} ${t("mgmt.cockpit.today.failed")}${reasonText ? `：${reasonText}` : ""}`;
  }
  if (/unavailable|missing/.test(status)) return t("mgmt.cockpit.today.noDecision");
  return `${actionText}${qty} ${t("mgmt.cockpit.today.pending")}${reasonText ? `：${reasonText}` : ""}`;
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
