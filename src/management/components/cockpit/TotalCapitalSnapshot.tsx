// FE-COCKPIT-TRADING-OVERVIEW-20261201 — capital overview for the trading scope (TWD).
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import type { CockpitSectionMeta, TradingCapital, TradingCapitalValue } from "@/lib/v5/management/cockpit";
import { canonicalCenterUrl } from "@/management/navigation/managementRouteManifest";
import { reasonCodeDisplay } from "@/lib/enumLabels";
import { SectionFreshness } from "./TradingCompetition";
import { fmtMoney, fmtSignedMoney, toneClass } from "@/lib/v5/management/cockpit";

export interface TotalCapitalSnapshotProps {
  capital: TradingCapital | undefined;
  loading: boolean;
  failed: boolean;
  stale?: boolean;
  /** Section surface built_at and latest refresh failure. */
  sectionMeta?: CockpitSectionMeta;
  /** meta.read_model.built_at, used when the section has no built_at of its own. */
  fallbackBuiltAt?: string | null;
  /** Why the read failed (error message), shown with the unavailable state. */
  reason?: string;
}

const KNOWN_REASONS = new Set(["no_current_session_valuation", "no_valued_ledger_sample", "currency_mismatch", "unavailable"]);

export const TotalCapitalSnapshot = ({ capital, loading, failed, stale, reason, sectionMeta, fallbackBuiltAt }: TotalCapitalSnapshotProps) => {
  const { t } = useTranslation();
  // Capital-specific codes keep their wording; any other code the shared reason labels know (for example
  // read_model_building) uses them; anything else is the generic unavailable label. Never the raw code.
  const reasonText = (reason: string | null) => {
    if (reason && KNOWN_REASONS.has(reason)) return t(`mgmt.cockpit.capital.reason.${reason}`);
    const shared = reason ? reasonCodeDisplay(reason, t) : null;
    return shared?.isKnown ? shared.text : t("mgmt.cockpit.capital.reason.other");
  };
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
        </p>
      ) : (
        <div className="space-y-1">
          {capital.unavailableReason != null && (
            <p className="text-xs text-status-warning" data-testid="cockpit-capital-unavailable">
              {t("mgmt.cockpit.capital.snapshotUnavailable", { reason: reasonText(capital.unavailableReason) })}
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
        </div>
      )}
      <SectionFreshness testId="capital" meta={sectionMeta} fallbackBuiltAt={fallbackBuiltAt} lastFillAt={capital?.lastFillAt} />
      {stale && <p className="mt-1 text-xs text-status-warning" data-testid="capital-stale">{t("mgmt.cockpit.staleNote")}</p>}
    </Card>
  );
};
