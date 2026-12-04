// FE-COCKPIT-DATA-SOURCE-SUMMARY-20261201 — data-source card reading the compact summary
// (GET /bff/management/data-sources/summary; full list only as a one-time 404 fallback).
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Database } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { CockpitDataSourceSummary } from "@/lib/v5/management/cockpit";
import type { CockpitDataSourceItem } from "@/lib/bff-v1/managementDataSources";
import { ageText, fmtTaipei } from "@/lib/v5/management/cockpit";

const ONE_DAY_MS = 86_400_000;
const MAX_ROWS = 8;
const BAD_STATUS = /degrad|error|fail|stale|down|blocked|unavailable/i;

// Unhealthy sources first so the rows that need attention are never cut off by the row cap.
const orderItems = (items: CockpitDataSourceItem[]) =>
  [...items].sort((a, b) => Number(BAD_STATUS.test(b.status)) - Number(BAD_STATUS.test(a.status)));

export interface DataSourceHealthSnapshotProps {
  summary: (CockpitDataSourceSummary & { items?: CockpitDataSourceItem[] }) | undefined;
  loading: boolean;
  failed: boolean;
  /** Named reason shown with the unavailable state. */
  reason?: string;
  stale?: boolean;
  now?: number;
}

export function DataSourceHealthSnapshot({ summary, loading, failed, reason, stale, now = Date.now() }: DataSourceHealthSnapshotProps) {
  const { t, i18n } = useTranslation();
  const observedMs = summary?.observedAt ? Date.parse(summary.observedAt) : NaN;
  const old = !Number.isFinite(observedMs) || now - observedMs > ONE_DAY_MS;
  return (
    <Card className="p-4" data-testid="cockpit-data-sources">
      <header className="mb-3 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Database className="h-4 w-4 text-muted-foreground" />
          {t("mgmt.dataSources.cockpitTitle")}
        </h3>
        <Link to="/management/data-sources" className="text-xs text-primary hover:underline">{t("mgmt.actions.openDetail")} →</Link>
      </header>
      {!summary ? (
        <div className="text-sm text-muted-foreground" data-testid={loading && !failed ? undefined : "data-sources-unavailable"}>
          <p>{loading && !failed ? t("mgmt.cockpit.dataSources.loading") : t("mgmt.cockpit.dataSources.unavailable")}</p>
          {!(loading && !failed) && reason && (
            <p className="mt-1 text-xs" data-testid="data-sources-unavailable-reason">{t("mgmt.cockpit.dataSources.unavailableReason", { reason })}</p>
          )}
        </div>
      ) : (
        <div className="space-y-1 text-xs">
          <div className="flex justify-between"><span className="text-muted-foreground">{t("mgmt.dataSources.total")}</span><span className="font-mono">{summary.total}</span></div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">{t("mgmt.dataSources.degraded")}</span>
            <span className={`font-mono ${summary.degraded > 0 ? "text-status-warning" : "text-status-success"}`}>{summary.degraded}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">{t("mgmt.cockpit.dataSources.observedAt")}</span>
            <span className="font-mono">{fmtTaipei(summary.observedAt) ?? t("mgmt.cockpit.unavailableValue")}</span>
          </div>
          {summary.items && summary.items.length > 0 && (
            <ul className="space-y-1 pt-2" data-testid="data-sources-rows">
              {orderItems(summary.items).slice(0, MAX_ROWS).map((it, i) => (
                <li key={`${it.id}-${i}`} className="rounded border border-border/60 px-2 py-1" data-testid="data-sources-row">
                  <div className="flex justify-between gap-2">
                    <span className="truncate font-medium text-foreground">{it.name}</span>
                    <span className={`font-mono ${BAD_STATUS.test(it.status) ? "text-status-warning" : "text-status-success"}`}>{it.status}</span>
                  </div>
                  <div className="flex justify-between gap-2 text-muted-foreground">
                    <span>{it.observedAt ? fmtTaipei(it.observedAt) : t("mgmt.cockpit.unavailableValue")}</span>
                    <span>{t("mgmt.cockpit.dataSources.freshness")}: {it.freshness ?? t("mgmt.cockpit.unavailableValue")}</span>
                  </div>
                  {it.reason && <div className="text-status-warning">{t("mgmt.cockpit.dataSources.reason")}: {it.reason}</div>}
                </li>
              ))}
              {summary.items.length > MAX_ROWS && (
                <li className="text-muted-foreground" data-testid="data-sources-more">{t("mgmt.cockpit.dataSources.more", { count: summary.items.length - MAX_ROWS })}</li>
              )}
            </ul>
          )}
          {old && (
            <p className="pt-1 text-status-warning" data-testid="data-sources-registry-old">
              {summary.observedAt
                ? t("mgmt.cockpit.dataSources.registryOld", { age: ageText(summary.observedAt, i18n.language, now) })
                : t("mgmt.cockpit.dataSources.registryNoTime")}
            </p>
          )}
        </div>
      )}
      {stale && <p className="mt-1 text-xs text-status-warning" data-testid="data-sources-stale">{t("mgmt.cockpit.staleNote")}</p>}
    </Card>
  );
}
