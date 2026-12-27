import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { bffV1, formatBindingBudget } from "@/lib/bff-v1";
import type { PersonaCapitalBinding } from "@/lib/bff-v1";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/platform/components/DataTable";
import { Section } from "@/management/pages/ObjectDetailLayout";
import { useT } from "@/platform/hooks";
import { tradeJourneyHref } from "@/management/navigation/tradeJourneyLinks";

export const PersonaCapitalBindingTab = ({ personaId }: { personaId: string }) => {
  const t = useT();
  const nav = useNavigate();
  const location = useLocation();
  const [rows, setRows] = useState<PersonaCapitalBinding[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    setRows([]);
    setLoadState("loading");
    bffV1.capitalPools
      .listBindings({ persona_id: personaId })
      .then((bindings) => {
        if (cancelled) return;
        setRows(bindings);
        setLoadState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setRows([]);
        setLoadState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [personaId]);

  const noData = t("common.noData");

  return (
    <Section title={t("phase13.persona.tabs.capitalBinding")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{t("phase13.persona.capital.hint")}</p>
        <div className="flex items-center gap-2">
          <Link
            to={`/management/bindings?persona_id=${encodeURIComponent(personaId)}`}
            className="text-xs text-primary hover:underline"
          >
            {t("capitalPool.bindings.viewAll")}
          </Link>
          <Button asChild size="sm" variant="outline">
            <Link aria-label={`${personaId} trade journeys`} to={tradeJourneyHref(location, { personaId }, `Persona ${personaId}`)}>
              {t("nav.tradeJourneys", { defaultValue: "Trade Journeys" })}
            </Link>
          </Button>
        </div>
      </div>
      <DataTable
        rows={rows}
        loading={loadState === "loading"}
        loadingText={t("common.loading")}
        onRowClick={(r) => nav(`/management/bindings/${encodeURIComponent(r.id)}`)}
        columns={[
          {
            key: "bindingId",
            header: t("capitalPool.bindings.fields.bindingId"),
            cell: (r) => (
              <Link
                to={`/management/bindings/${encodeURIComponent(r.id)}`}
                onClick={(e) => e.stopPropagation()}
                className="text-mono text-xs text-primary hover:underline"
              >
                {r.id}
              </Link>
            ),
          },
          {
            key: "capitalPool",
            header: t("capitalPool.bindings.fields.capitalPool"),
            cell: (r) => r.capitalPoolId ? (
              <div>
                <Link
                  to={`/management/capital/${encodeURIComponent(r.capitalPoolId)}`}
                  onClick={(e) => e.stopPropagation()}
                  className="font-medium text-primary hover:underline"
                >
                  {r.capitalPoolName ?? r.capitalPoolId}
                </Link>
                {r.capitalPoolName && r.capitalPoolName !== r.capitalPoolId && (
                  <div className="text-mono text-xs text-muted-foreground">{r.capitalPoolId}</div>
                )}
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">{noData}</span>
            ),
          },
          {
            key: "role",
            header: t("capitalPool.bindings.fields.role"),
            cell: (r) => <Badge variant="outline" className="text-xs">{r.role || noData}</Badge>,
          },
          {
            key: "scope",
            header: t("capitalPool.bindings.fields.allowedScope"),
            cell: (r) => <span className="text-mono text-xs">{r.allowedDeploymentScope || noData}</span>,
          },
          {
            key: "status",
            header: t("capitalPool.bindings.fields.status"),
            cell: (r) => <Badge variant="secondary" className="text-xs uppercase">{r.status || noData}</Badge>,
          },
          {
            key: "currency",
            header: t("capitalPool.bindings.fields.currency"),
            cell: (r) => <span className="text-mono text-xs">{r.currency || noData}</span>,
          },
          {
            key: "budget",
            header: t("capitalPool.bindings.fields.budget"),
            cell: (r) => (
              <span className="text-mono text-xs">
                {formatBindingBudget(r.budget, r.currency, noData)}
              </span>
            ),
          },
        ]}
        empty={loadState === "error" ? t("status.unavailable") : t("empty.noResults")}
      />
    </Section>
  );
};
