// Phase 11.2 — Route Policies list (governance surface).
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader, PageBody } from "@/platform/components/PageHeader";
import { DataTable } from "@/platform/components/DataTable";
import { StatusBadge } from "@/platform/components/StatusBadge";
import { RiskBadge } from "@/platform/components/RiskBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { bffV1 } from "@/lib/bff-v1";
import type { RoutePolicy } from "@/lib/bff-v1";
import { useT } from "@/platform/hooks";
import { safeDateTime } from "@/lib/utils";

export const RoutePoliciesList = () => {
  const t = useT();
  const nav = useNavigate();
  const [rows, setRows] = useState<RoutePolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    bffV1.routePolicies
      .list()
      .then((items) => {
        if (!alive) return;
        setRows(items);
        setError(null);
      })
      .catch((err) => {
        if (!alive) return;
        setRows([]);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [reloadSeq]);

  return (
    <>
      <PageHeader title={t("governance.policies.title")} subtitle={t("governance.policies.subtitle")} />
      <PageBody>
        {error ? (
          <Card
            role="alert"
            data-testid="route-policies-error"
            className="border-status-failed/40 bg-status-failed/5 p-6 space-y-2"
          >
            <div className="text-sm font-semibold text-foreground">
              {t("governance.policies.loadErrorTitle")}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("governance.policies.loadErrorBody")}
            </p>
            <p className="text-mono text-xs text-muted-foreground">{error}</p>
            <div className="pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="route-policies-retry"
                onClick={() => setReloadSeq((n) => n + 1)}
              >
                {t("common.retry")}
              </Button>
            </div>
          </Card>
        ) : loading ? (
          <Card
            role="status"
            data-testid="route-policies-loading"
            className="p-8 text-center text-sm text-muted-foreground"
          >
            {t("common.loading")}
          </Card>
        ) : (
          <DataTable
            rows={rows}
            onRowClick={(r) => nav(`/management/governance/policies/${encodeURIComponent(r.id)}`)}
            empty={t("empty.noResults")}
            columns={[
              { key: "name", header: t("table.name"), cell: (r) => (
                <div>
                  <div className="font-medium">{r.name}</div>
                  <div className="text-mono text-[10px] text-muted-foreground">{r.id}</div>
                </div>
              ) },
              { key: "persona", header: t("nav.personas"), cell: (r) => (
                <span className="text-sm">{r.name ?? r.personaId}</span>
              ) },
              { key: "version", header: t("table.version"), cell: (r) => (
                <Badge variant="outline" className="text-mono text-[10px]">{r.version}</Badge>
              ) },
              { key: "rules", header: t("governance.policy.rules"), cell: (r) => (
                <span className="text-mono text-xs">{r.rules.length}</span>
              ) },
              { key: "state", header: t("table.state"), cell: (r) => <StatusBadge state={r.state} /> },
              { key: "risk", header: t("table.risk"), cell: (r) => <RiskBadge level={r.risk} /> },
              { key: "updated", header: t("table.updated"), cell: (r) => (
                <span className="text-xs text-muted-foreground">{safeDateTime(r.updatedAt, "date")}</span>
              ) },
            ]}
          />
        )}
      </PageBody>
    </>
  );
};
