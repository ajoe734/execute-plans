// FE-COCKPIT-TRADING-OVERVIEW-20261201 — competition ranking card.
// Rows arrive ranked by the backend; this component never sorts or re-ranks.
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import type { CockpitSectionMeta, CompetitionRow } from "@/lib/v5/management/cockpit";
import { canonicalCenterUrl } from "@/management/navigation/managementRouteManifest";
import { reasonCodeDisplay, type TranslateFn } from "@/lib/enumLabels";
import { ageText, cockpitReasonText, degradationText, fmtPercent, fmtSignedMoney, fmtTaipei, toneClass } from "@/lib/v5/management/cockpit";

// FE-COCKPIT-TENANT-READ-MODEL-20261209 — per-card "updated at" line, plain failed-refresh note and optional last-fill line,
// shared by the four overview cards.
export interface SectionFreshnessProps {
  /** Prefix of the data-testid values: `${testId}-updated`, `-refresh-failed`, `-last-fill`. */
  testId: string;
  meta?: CockpitSectionMeta;
  /** meta.read_model.built_at, used when the section surface carries no built_at. */
  fallbackBuiltAt?: string | null;
  /** Latest fill time; the line is omitted when absent. */
  lastFillAt?: string | null;
}

/** Minute-resolution age for the first hour, then the shared hour/day text. */
function sinceText(value: string, lang: string, now: number): string | null {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return null;
  const zh = lang.toLowerCase().startsWith("zh");
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return zh ? "不到 1 分鐘" : "under 1 minute";
  if (minutes < 60) return zh ? `${minutes} 分鐘` : `${minutes} min`;
  return ageText(value, lang, now);
}

export const SectionFreshness = ({ testId, meta, fallbackBuiltAt, lastFillAt }: SectionFreshnessProps) => {
  const { t, i18n } = useTranslation();
  const builtAt = meta?.builtAt ?? fallbackBuiltAt ?? null;
  const updated = fmtTaipei(builtAt);
  const lastFill = fmtTaipei(lastFillAt);
  const failure = meta?.refreshError ?? null;
  const since = failure && builtAt ? sinceText(builtAt, i18n.language, Date.now()) : null;
  return (
    <>
      {updated && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid={`${testId}-updated`}>{t("mgmt.cockpit.updatedAt", { time: updated })}</p>
      )}
      {lastFill && (
        <p className="text-xs text-muted-foreground" data-testid={`${testId}-last-fill`}>{t("mgmt.cockpit.lastFill", { time: lastFill })}</p>
      )}
      {meta?.degradation && (
        <p className="mt-1 text-xs text-status-warning" data-testid={`${testId}-degraded`}>
          {degradationText(meta.degradation, t)}
        </p>
      )}
      {failure && (
        <p className="mt-1 text-xs text-status-warning" data-testid={`${testId}-refresh-failed`}>
          {since
            ? t("mgmt.cockpit.refreshFailed", { reason: cockpitReasonText(failure.reason, t), age: since })
            : t("mgmt.cockpit.refreshFailedNoAge", { reason: cockpitReasonText(failure.reason, t) })}
        </p>
      )}
    </>
  );
};

export interface TradingCompetitionProps {
  rows: CompetitionRow[] | undefined;
  loading: boolean;
  failed: boolean;
  stale?: boolean;
  /** Section surface built_at and latest refresh failure. */
  sectionMeta?: CockpitSectionMeta;
  /** meta.read_model.built_at, used when the section has no built_at of its own. */
  fallbackBuiltAt?: string | null;
}

/** Plain-words reason for an unranked row; a code this page cannot name is not shown raw. */
function unrankedText(code: string | null | undefined, t: TranslateFn): string {
  const shown = reasonCodeDisplay(code, t);
  return shown.isKnown ? shown.text : t("mgmt.cockpit.competition.reasonUnrecognised");
}

export const TradingCompetition = ({ rows, loading, failed, stale, sectionMeta, fallbackBuiltAt }: TradingCompetitionProps) => {
  const { t } = useTranslation();
  const lastFillAt = rows?.map((r) => r.lastFillAt).filter((v): v is string => !!v).sort().pop() ?? null;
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
                <td className="py-1 font-mono">{row.rank === null ? t("mgmt.cockpit.competition.unranked") : `#${row.rank}`}</td>
                <td className="py-1">
                  <Link to={row.href} className="text-primary hover:underline">{row.personaName}</Link>
                  {row.rank === null && (
                    <p className="text-xs text-muted-foreground" data-testid="cockpit-competition-unranked-reason">{unrankedText(row.unrankedReason, t)}</p>
                  )}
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
      <SectionFreshness testId="competition" meta={sectionMeta} fallbackBuiltAt={fallbackBuiltAt} lastFillAt={lastFillAt} />
      {stale && <p className="mt-1 text-xs text-status-warning" data-testid="competition-stale">{t("mgmt.cockpit.staleNote")}</p>}
    </Card>
  );
};
