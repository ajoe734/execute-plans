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
import {
  asRecord,
  liveDetailFrom,
  liveItemsFrom,
  paths,
  recordString,
  strictLiveRead,
  type RoutePolicy,
  type UnknownRecord,
} from "@/lib/bff-v1";
import { useT } from "@/platform/hooks";
import { safeDateTime } from "@/lib/utils";

const UNAVAILABLE_STATUSES = new Set(["unavailable", "error", "failed"]);

function getRoutePoliciesUnavailableReason(raw: unknown): string | null {
  const root = asRecord(raw);
  if (!root) return null;
  const meta = asRecord(root.meta);
  const data = asRecord(root.data);
  const summary = asRecord(data?.summary);
  const surfaces = asRecord(meta?.surfaces);
  const surface = asRecord(surfaces?.route_policies) ?? asRecord(surfaces?.routePolicies);
  const degradation = asRecord(meta?.degradation);

  const surfaceStatus = recordString(surface, "status")?.toLowerCase() ?? "";
  const metaStatus = recordString(meta, "status")?.toLowerCase() ?? "";
  const summaryStatus = recordString(summary, "status")?.toLowerCase() ?? "";

  const surfaceSource = recordString(surface, "source")?.toLowerCase() ?? "";
  const metaSource = recordString(meta, "source")?.toLowerCase() ?? "";
  const summarySource = recordString(summary, "source")?.toLowerCase() ?? "";

  const hasUnavailableStatus =
    UNAVAILABLE_STATUSES.has(surfaceStatus) ||
    UNAVAILABLE_STATUSES.has(metaStatus) ||
    UNAVAILABLE_STATUSES.has(summaryStatus);

  const hasMissingSource =
    (surfaceSource === "missing" && surfaceStatus !== "ok") ||
    (metaSource === "missing" && metaStatus !== "ok") ||
    (summarySource === "missing" && summaryStatus !== "ok");

  if (!hasUnavailableStatus && !hasMissingSource) {
    return null;
  }

  return (
    recordString(surface, "message", "reason") ??
    recordString(degradation, "reason", "message") ??
    recordString(meta, "reason", "message") ??
    recordString(summary, "message", "reason") ??
    (surfaceStatus || metaStatus || summaryStatus || "unavailable")
  );
}

const routePolicyIdentifier = (policy: UnknownRecord | undefined): string | undefined => {
  const direct = recordString(policy, "id", "policy_id", "policyId");
  if (direct) return direct;
  const personaId = recordString(policy, "personaId", "persona_id");
  const version = recordString(policy, "version", "policy_version", "policyVersion");
  return personaId ? `persona:${personaId}:${version ?? "current"}` : undefined;
};

function synthesizePersonaRoutePolicy(persona: UnknownRecord, stored?: UnknownRecord): UnknownRecord {
  const personaId =
    recordString(stored, "personaId", "persona_id") ??
    recordString(persona, "id", "persona_id", "personaId") ??
    "";
  const version = recordString(stored, "version", "policy_version", "policyVersion") ?? "v1";
  const policy: UnknownRecord = {
    personaId,
    version,
    rules: Array.isArray(stored?.rules) ? stored.rules : [],
    consult_policy:
      stored?.consult_policy ?? stored?.consultPolicy ?? persona.consult_policy ?? persona.consultPolicy ?? null,
    name: recordString(stored, "name", "title") ?? recordString(persona, "name", "title", "label") ?? personaId,
    owner:
      recordString(stored, "owner", "owner_id") ??
      recordString(persona, "owner", "owner_id", "ownerId") ??
      "pantheon-bff",
    state:
      recordString(stored, "state", "status") ??
      recordString(persona, "state", "status", "lifecycle_state") ??
      "approved",
    risk:
      recordString(stored, "risk", "risk_level") ??
      recordString(persona, "risk", "risk_level", "riskLevel") ??
      "low",
    updatedAt:
      recordString(stored, "updatedAt", "updated_at") ??
      recordString(persona, "updatedAt", "updated_at") ??
      "",
    ...stored,
  };
  policy.personaId = personaId;
  policy.version = version;
  if (!Array.isArray(policy.rules)) policy.rules = [];
  policy.id = routePolicyIdentifier(policy) ?? `persona:${personaId}:${version}`;
  return policy;
}

async function loadRoutePoliciesWithSourceStatus(): Promise<{ rows: RoutePolicy[]; error: string | null }> {
  try {
    const rawEnvelope = await strictLiveRead<unknown>(
      "routePolicies.list",
      { method: "GET", path: paths.routePolicies(), query: { page_size: 200 } },
      (body) => body,
    );
    const unavailableReason = getRoutePoliciesUnavailableReason(rawEnvelope);
    if (unavailableReason) {
      return { rows: [], error: unavailableReason };
    }
    const storedItems = liveItemsFrom<UnknownRecord>(rawEnvelope);
    const personas = await strictLiveRead<UnknownRecord[]>(
      "routePolicies.list",
      { method: "GET", path: paths.personas() },
      liveItemsFrom<UnknownRecord>,
    );
    const personaById = new Map(personas.map((p) => [recordString(p, "id", "persona_id", "personaId") ?? "", p]));
    const covered = new Set<string>();
    const policies = storedItems.map((item) => {
      const pid = recordString(item, "personaId", "persona_id") ?? "";
      if (pid) covered.add(pid);
      return synthesizePersonaRoutePolicy(personaById.get(pid) ?? {}, item);
    });
    for (const [pid, persona] of personaById) {
      if (pid && !covered.has(pid)) policies.push(synthesizePersonaRoutePolicy(persona));
    }
    return { rows: policies as unknown as RoutePolicy[], error: null };
  } catch (err) {
    if ((err as { status?: number })?.status !== 404 && !(err instanceof Error && /404/.test(err.message))) {
      throw err;
    }
    const personas = await strictLiveRead<UnknownRecord[]>(
      "routePolicies.list",
      { method: "GET", path: paths.personas() },
      liveItemsFrom<UnknownRecord>,
    );
    const personaIds = Array.from(
      new Set(
        personas
          .map((persona) => recordString(persona, "id", "persona_id", "personaId"))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const batches = await Promise.all(
      personaIds.map((personaId) =>
        strictLiveRead<UnknownRecord[]>(
          "routePolicies.list",
          { method: "GET", path: paths.personaRoutePolicy(personaId) },
          (body) => {
            const detail = asRecord(liveDetailFrom<UnknownRecord>(body));
            return detail ? [synthesizePersonaRoutePolicy({ id: personaId }, detail)] : [];
          },
        ),
      ),
    );
    return { rows: batches.flat() as unknown as RoutePolicy[], error: null };
  }
}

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
    loadRoutePoliciesWithSourceStatus()
      .then((result) => {
        if (!alive) return;
        if (result.error) {
          setRows([]);
          setError(result.error);
        } else {
          setRows(result.rows);
          setError(null);
        }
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
