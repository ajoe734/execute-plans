// 2026-05-20 revamp §7.1 + design ruling §4.1 — EP5 Canary Readiness.
// Route: /management/readiness/ep5 (also reachable via /management/broker-live
// in M1 transitional IA — see App.tsx). Phase 1 ships full minimum fields;
// "Enable Canary"/"Enable Live" buttons are intentionally OMITTED.

import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { mgmt } from "@/lib/bff-v1";
import { ReadinessHeader } from "@/management/components/readiness/ReadinessHeader";
import { ReadinessChecklist } from "@/management/components/readiness/ReadinessChecklist";
import { EvidencePacketList } from "@/management/components/readiness/EvidencePacketList";
import { BlockersList } from "@/management/components/readiness/BlockersList";
import { useV5Live } from "@/management/pages/v5/useV5Live";

export const Ep5CanaryReadinessPage = () => {
  const { t } = useTranslation();
  const title = t("mgmt.readiness.ep5Title");
  const loadEp5 = useCallback(() => mgmt.readiness.ep5LiveOnly(), []);
  const { data: page, loading, refreshing, error, refresh } = useV5Live(loadEp5, [title], {
    cacheKey: `oversight.readiness.${title}`,
  });

  const refreshError = error ? (error instanceof Error ? error.message : String(error)) : null;
  const isStale = Boolean(page && refreshError);
  const hasExportPayload = Boolean(
    page && (page.packets.length > 0 || page.checklist.length > 0 || page.blockers.length > 0),
  );
  const canExport = hasExportPayload && !isStale;

  const handleRefresh = () => {
    refresh();
  };

  const handleExportPacket = () => {
    if (!page || !canExport) return;
    const payload = {
      schema: "pantheon.ep5-canary-readiness-packet.v1",
      exportedAt: new Date().toISOString(),
      header: page.header,
      checklist: page.checklist,
      packets: page.packets,
      blockers: page.blockers,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ep5-canary-readiness-packet-${page.header.environment || "canary"}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  if (!page) {
    return (
      <section className="p-6 space-y-4" aria-label={title}>
        <header>
          <h1 className="text-2xl font-semibold text-foreground">{title}</h1>
        </header>
        <Card
          role={!loading && refreshError ? "alert" : undefined}
          data-testid={!loading && refreshError ? "ep5-readiness-error" : undefined}
          className="p-4 space-y-3"
        >
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              {loading
                ? t("common.loading", { defaultValue: "Loading..." })
                : t("mgmt.readiness.liveUnavailableTitle", { defaultValue: "Live readiness data unavailable" })}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {loading
                ? t("mgmt.liveOnly.loadingBody", { defaultValue: "Waiting for live BFF data." })
                : t("mgmt.liveOnly.unavailableBody", { defaultValue: "This page does not render seed, demo, or non-production fallback data." })}
            </p>
            {!loading && refreshError ? (
              <p className="mt-1 text-mono text-xs text-muted-foreground">{refreshError}</p>
            ) : null}
          </div>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="ep5-refresh-readiness"
              onClick={handleRefresh}
              disabled={loading || refreshing}
              aria-busy={refreshing}
            >
              {t("mgmt.actions.refreshReadiness")}
            </Button>
          </div>
        </Card>
      </section>
    );
  }

  return (
    <section className="p-6 space-y-4" aria-label={title}>
      <ReadinessHeader model={page.header} />
      {isStale ? (
        <Card
          role="alert"
          data-testid="ep5-refresh-error"
          className="border-status-failed/40 bg-status-failed/5 p-4 space-y-1"
        >
          <div className="text-sm font-semibold text-foreground">
            {t("mgmt.readiness.refreshFailedStaleTitle")}
          </div>
          <p className="text-xs text-muted-foreground">
            {t("mgmt.readiness.refreshFailedStaleBody")}
          </p>
          <p className="text-mono text-xs text-muted-foreground">{refreshError}</p>
        </Card>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/management/evidence">{t("mgmt.actions.viewEvidence")}</Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link to="/management/human-inbox">{t("mgmt.actions.openHumanGate")}</Link>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="ep5-refresh-readiness"
          onClick={handleRefresh}
          disabled={loading || refreshing}
          aria-busy={refreshing}
        >
          {t("mgmt.actions.refreshReadiness")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="ep5-export-packet"
          onClick={handleExportPacket}
          disabled={!canExport}
          title={
            isStale
              ? t("mgmt.readiness.exportStaleReason")
              : !hasExportPayload
                ? t("mgmt.readiness.exportUnavailableReason")
                : undefined
          }
        >
          {t("mgmt.actions.exportPacket")}
        </Button>
        {/* Per design ruling §4.1: Enable Canary / Enable Live are NOT exposed. */}
      </div>
      <ReadinessChecklist items={page.checklist} />
      <EvidencePacketList packets={page.packets} />
      <BlockersList blockers={page.blockers} />
    </section>
  );
};
