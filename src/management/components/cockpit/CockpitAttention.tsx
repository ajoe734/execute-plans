// FE-COCKPIT-TRADING-OVERVIEW-20261201 — one deduplicated list of what needs the operator.
// Text is composed here in Chinese from structured fields; backend English prose is never shown.
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { CockpitAttentionItem, CockpitLastGood } from "@/lib/v5/management/cockpit";
import { ageText, fmtTaipei } from "@/lib/v5/management/cockpit";

const SEVERITIES = new Set(["critical", "high", "medium", "low"]);

function itemText(t: TFunction, item: CockpitAttentionItem): string {
  const who = item.personaName ?? t("mgmt.cockpit.attention.noPersona");
  switch (item.category) {
    case "drift": return t("mgmt.cockpit.attention.drift", { persona: who });
    case "infrastructure": return t("mgmt.cockpit.attention.infrastructure");
    case "runtime": return t("mgmt.cockpit.attention.runtime");
    case "kill_switch": return t("mgmt.cockpit.attention.killSwitch");
    default: return t("mgmt.cockpit.attention.incident", { persona: who });
  }
}

const STALE_REASONS = new Set(["binding_not_current_trading_binding", "component_currently_healthy"]);

export interface CockpitAttentionProps {
  active: CockpitAttentionItem[] | undefined;
  stale: CockpitAttentionItem[];
  loading: boolean;
  incomplete: boolean;
  /** Section served from the BFF last-good cache. */
  lastGood?: CockpitLastGood;
  /** The overview will be read once more shortly (this section was cut). */
  rereadPending?: boolean;
}

const Row = ({ item, now }: { item: CockpitAttentionItem; now: number }) => {
  const { t, i18n } = useTranslation();
  const age = ageText(item.openedAt, i18n.language, now);
  const sev = SEVERITIES.has(item.severity) ? item.severity : "medium";
  const body = (
    <>
      <Badge variant="outline">{t(`mgmt.cockpit.attention.severity.${sev}`)}</Badge>{" "}
      <span>{itemText(t, item)}</span>
      {age && <span className="ml-2 text-xs text-muted-foreground">{t("mgmt.cockpit.attention.age", { age })}</span>}
    </>
  );
  return (
    <li className="text-sm" data-testid={item.stale ? "cockpit-attention-stale-row" : "cockpit-attention-row"}>
      {item.href ? <Link to={item.href} className="hover:underline">{body}</Link> : body}
      {item.stale && (
        <div className="text-xs text-muted-foreground">
          {t("mgmt.cockpit.attention.staleReason", {
            reason: item.staleReason && STALE_REASONS.has(item.staleReason)
              ? t(`mgmt.cockpit.attention.stale.${item.staleReason}`)
              : t("mgmt.cockpit.attention.stale.other"),
          })}
        </div>
      )}
    </li>
  );
};

export const CockpitAttention = ({ active, stale, loading, incomplete, lastGood, rereadPending }: CockpitAttentionProps) => {
  const { t } = useTranslation();
  const now = Date.now();
  return (
    <Card className="p-4" data-testid="cockpit-attention">
      <h2 className="mb-3 text-sm font-semibold text-foreground">{t("mgmt.cockpit.attention.title")}</h2>
      {active === undefined ? (
        <p className="text-sm text-muted-foreground">
          {incomplete || !loading ? t("mgmt.cockpit.attention.incomplete") : t("mgmt.cockpit.attention.loading")}
          {rereadPending && (
            <span className="mt-1 block text-xs text-muted-foreground" data-testid="attention-reread-note">{t("mgmt.cockpit.rereadNote")}</span>
          )}
        </p>
      ) : (
        <>
          {active.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("mgmt.cockpit.attention.none")}</p>
          ) : (
            <ul className="space-y-2">{active.map((i) => <Row key={i.id} item={i} now={now} />)}</ul>
          )}
          {stale.length > 0 && (
            <div className="mt-3 border-t border-border pt-2" data-testid="cockpit-attention-stale">
              <h3 className="mb-1 text-xs font-semibold text-muted-foreground">
                {t("mgmt.cockpit.attention.staleTitle", { count: stale.length })}
              </h3>
              <ul className="space-y-2">{stale.map((i) => <Row key={i.id} item={i} now={now} />)}</ul>
            </div>
          )}
        </>
      )}
      {lastGood && (
        <p className="mt-1 text-xs text-status-warning" data-testid="attention-last-good">
          {fmtTaipei(lastGood.lastKnownAt) ? t("mgmt.cockpit.lastGoodNote", { time: fmtTaipei(lastGood.lastKnownAt) }) : t("mgmt.cockpit.lastGoodNoteNoTime")}
        </p>
      )}
    </Card>
  );
};
