// FE-COCKPIT-TRADING-OVERVIEW-20261201 — capital overview for the trading scope (TWD).
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import type { CockpitLastGood, TradingCapital, TradingCapitalValue } from "@/lib/v5/management/cockpit";
import { canonicalCenterUrl } from "@/management/navigation/managementRouteManifest";
import { fmtMoney, fmtSignedMoney, fmtTaipei, toneClass } from "@/lib/v5/management/cockpit";

export interface TotalCapitalSnapshotProps {
  capital: TradingCapital | undefined;
  loading: boolean;
  failed: boolean;
  stale?: boolean;
  /** Section served from the BFF last-good cache. */
  lastGood?: CockpitLastGood;
  /** The overview will be read once more shortly (this section was cut). */
  rereadPending?: boolean;
  /** Why the read failed (error message), shown with the unavailable state. */
  reason?: string;
}

const KNOWN_REASONS = new Set(["no_current_session_valuation", "no_valued_ledger_sample", "currency_mismatch", "unavailable"]);

export const TotalCapitalSnapshot = ({ capital, loading, failed, stale, reason, lastGood, rereadPending }: TotalCapitalSnapshotProps) => {
  const { t } = useTranslation();
  const reasonText = (reason: string | null) =>
    reason && KNOWN_REASONS.has(reason) ? t(`mgmt.cockpit.capital.reason.${reason}`) : t("mgmt.cockpit.capital.reason.other");
  const cell = (label: string, v: TradingCapitalValue, signed = false) => {
    const text = signed ? fmtSignedMoney(v.value, capital?.currency ?? null) : fmtMoney(v.value, capital?.currency ?? null);
    return (
      <div className="flex justify-between gap-2 text-sm" key={label}>
        <span className="text-muted-foreground">{label}</span>
        {text !== null ? (
          <span className={`font-mono ${signed ? toneClass(v.value) : "text-foreground"}`}>{text}</span>
        ) : (
          <span className="text-xs text-status-warning">{t("mgmt.cockpit.capital.unavailable", { reason: reasonText(v.reason) })}</span>
        )}
      </div>
    );
  };
  return (
    <Card className="p-4" data-testid="cockpit-capital">
      <header className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">{t("mgmt.cockpit.totalCapital")}</h2>
        <Link to={canonicalCenterUrl("performance", "overview")} className="text-xs text-primary hover:underline">
          {t("mgmt.actions.openDetail")} →
        </Link>
      </header>
      {!capital ? (
        <p className="text-sm text-muted-foreground">
          {loading && !failed ? t("mgmt.cockpit.capital.loading") : [t("mgmt.cockpit.capital.failed"), reason].filter(Boolean).join(" — ")}
          {rereadPending && (
            <span className="mt-1 block text-xs text-muted-foreground" data-testid="capital-reread-note">{t("mgmt.cockpit.rereadNote")}</span>
          )}
        </p>
      ) : (
        <div className="space-y-1">
          {capital.unavailableReason != null && (
            <p className="text-xs text-status-warning" data-testid="cockpit-capital-unavailable">
              {t("mgmt.cockpit.capital.snapshotUnavailable", { reason: reasonText(capital.unavailableReason) })}
              {rereadPending && <span className="ml-1" data-testid="capital-reread-note">{t("mgmt.cockpit.rereadNote")}</span>}
            </p>
          )}
          {cell(t("mgmt.cockpit.capital.nav"), capital.nav)}
          {cell(t("mgmt.cockpit.capital.cash"), capital.cash)}
          {cell(t("mgmt.cockpit.capital.holdings"), capital.holdings)}
          {cell(t("mgmt.cockpit.capital.pnlToday"), capital.pnlToday, true)}
          {cell(t("mgmt.cockpit.capital.totalPnl"), capital.totalPnl, true)}
          {capital.personas.length > 0 && (
            <ul className="mt-2 space-y-0.5 border-t border-border pt-2 text-xs" data-testid="cockpit-capital-personas">
              {capital.personas.map((p) => (
                <li key={p.personaId} className="flex justify-between gap-2">
                  <span>{p.personaName ?? t("mgmt.cockpit.unnamedPersona")}</span>
                  <span className="font-mono text-muted-foreground">
                    {fmtMoney(p.nav, capital.currency) ?? t("mgmt.cockpit.unavailableValue")}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {capital.asOf && (
            <p className="pt-1 text-xs text-muted-foreground">{t("mgmt.cockpit.asOf", { time: fmtTaipei(capital.asOf) })}</p>
          )}
        </div>
      )}
      {lastGood && (
        <p className="mt-1 text-xs text-status-warning" data-testid="capital-last-good">
          {fmtTaipei(lastGood.lastKnownAt) ? t("mgmt.cockpit.lastGoodNote", { time: fmtTaipei(lastGood.lastKnownAt) }) : t("mgmt.cockpit.lastGoodNoteNoTime")}
        </p>
      )}
      {stale && <p className="mt-1 text-xs text-status-warning" data-testid="capital-stale">{t("mgmt.cockpit.staleNote")}</p>}
    </Card>
  );
};
