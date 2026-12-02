// FE-COCKPIT-TRADING-OVERVIEW-20261201 — data-source card reading the registry
// (GET /bff/management/data-sources), not the first Persona Fleet page.
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Database } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { CockpitDataSourceSummary } from "@/lib/v5/management/cockpit";
import { ageText, fmtTaipei } from "@/lib/v5/management/cockpit";

const ONE_DAY_MS = 86_400_000;

export interface DataSourceHealthSnapshotProps {
  summary: CockpitDataSourceSummary | undefined;
  loading: boolean;
  failed: boolean;
  stale?: boolean;
  now?: number;
}

export function DataSourceHealthSnapshot({ summary, loading, failed, stale, now = Date.now() }: DataSourceHealthSnapshotProps) {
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
        <p className="text-sm text-muted-foreground">
          {loading && !failed ? t("mgmt.cockpit.dataSources.loading") : t("mgmt.cockpit.dataSources.unavailable")}
        </p>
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
