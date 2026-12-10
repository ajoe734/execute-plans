// FE-COCKPIT-TRADING-OVERVIEW-20261201 — competition ranking card.
// Rows arrive ranked by the backend; this component never sorts or re-ranks.
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import type { CockpitLastGood, CompetitionRow } from "@/lib/v5/management/cockpit";
import { canonicalCenterUrl } from "@/management/navigation/managementRouteManifest";
import { fmtPercent, fmtSignedMoney, fmtTaipei, toneClass } from "@/lib/v5/management/cockpit";

export interface TradingCompetitionProps {
  rows: CompetitionRow[] | undefined;
  loading: boolean;
  failed: boolean;
  stale?: boolean;
  /** Section served from the BFF last-good cache. */
  lastGood?: CockpitLastGood;
  /** The overview will be read once more shortly (this section was cut). */
  rereadPending?: boolean;
}

export const TradingCompetition = ({ rows, loading, failed, stale, lastGood, rereadPending }: TradingCompetitionProps) => {
  const { t } = useTranslation();
  const asOf = rows?.map((r) => r.asOf).filter((v): v is string => !!v).sort().pop() ?? null;
  return (
    <Card className="p-4" data-testid="cockpit-competition">
      <header className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">{t("mgmt.cockpit.competition.title")}</h2>
        <Link to={canonicalCenterUrl("rankings", "rolling")} className="text-xs text-primary hover:underline">
          {t("mgmt.actions.openDetail")} →
        </Link>
      </header>
      {rows === undefined ? (
        <p className="text-sm text-muted-foreground">
          {loading && !failed ? t("mgmt.cockpit.competition.loading") : t("mgmt.cockpit.competition.unavailable")}
          {rereadPending && (
            <span className="mt-1 block text-xs text-muted-foreground" data-testid="competition-reread-note">{t("mgmt.cockpit.rereadNote")}</span>
          )}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="cockpit-competition-empty">
          {t("mgmt.cockpit.competition.noRanking")}
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="pb-1 font-normal">{t("mgmt.cockpit.competition.rank")}</th>
              <th className="pb-1 font-normal">{t("mgmt.cockpit.competition.persona")}</th>
              <th className="pb-1 text-right font-normal">{t("mgmt.cockpit.competition.return")}</th>
              <th className="pb-1 text-right font-normal">{t("mgmt.cockpit.competition.pnl")}</th>
              <th className="pb-1 text-right font-normal">{t("mgmt.cockpit.competition.fills")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.personaId} data-testid="cockpit-competition-row">
                <td className="py-1 font-mono">#{row.rank}</td>
                <td className="py-1">
                  <Link to={row.href} className="text-primary hover:underline">{row.personaName}</Link>
                </td>
                <td className={`py-1 text-right font-mono ${toneClass(row.returnFraction)}`}>
                  {fmtPercent(row.returnFraction) ?? t("mgmt.cockpit.unavailableValue")}
                </td>
                <td className={`py-1 text-right font-mono ${toneClass(row.pnl)}`}>
                  {fmtSignedMoney(row.pnl, row.currency) ?? t("mgmt.cockpit.unavailableValue")}
                </td>
                <td className="py-1 text-right font-mono">
                  {row.fillCount === null ? t("mgmt.cockpit.unavailableValue") : row.fillCount}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {asOf && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("mgmt.cockpit.asOf", { time: fmtTaipei(asOf) })}
        </p>
      )}
      {lastGood && (
        <p className="mt-1 text-xs text-status-warning" data-testid="competition-last-good">
          {fmtTaipei(lastGood.lastKnownAt) ? t("mgmt.cockpit.lastGoodNote", { time: fmtTaipei(lastGood.lastKnownAt) }) : t("mgmt.cockpit.lastGoodNoteNoTime")}
        </p>
      )}
      {stale && <p className="mt-1 text-xs text-status-warning" data-testid="competition-stale">{t("mgmt.cockpit.staleNote")}</p>}
    </Card>
  );
};
