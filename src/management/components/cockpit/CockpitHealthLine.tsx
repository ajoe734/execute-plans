// FE-COCKPIT-TRADING-OVERVIEW-20261201 — system health reduced to one line with links.
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { CockpitSystemHealth } from "@/lib/v5/management/cockpit";

export const CockpitHealthLine = ({ health }: { health: CockpitSystemHealth | null | undefined }) => {
  const { t } = useTranslation();
  const known = health && (health.status === "ok" || health.status === "degraded");
  const statusText = known ? t(`mgmt.cockpit.health.${health.status}`) : t("mgmt.cockpit.health.unavailable");
  const runtimes = health && health.running !== null && health.total !== null
    ? t("mgmt.cockpit.health.runtimes", { running: health.running, total: health.total })
    : null;
  const session = health?.sessionState === "in_session" ? t("mgmt.cockpit.health.inSession")
    : health?.sessionState === "outside_session" ? t("mgmt.cockpit.health.outsideSession") : null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground" data-testid="cockpit-health-line">
      <span className="font-medium text-foreground">{t("mgmt.cockpit.health.label")}：{statusText}</span>
      {runtimes && <span>{runtimes}</span>}
      {session && <span>{session}</span>}
      <Link to="/management/readiness/bff-ha" className="text-primary hover:underline">{t("mgmt.cockpit.health.linkHealth")}</Link>
      <Link to="/management/llm-provider-auth" className="text-primary hover:underline">{t("mgmt.cockpit.health.linkProvider")}</Link>
    </p>
  );
};
