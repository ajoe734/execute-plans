import { useEffect, useState } from "react";
import { sectionReadFailure, type SectionReadState } from "@/lib/bff-v1/permissionState";
import { sectionReadBadge, sectionReadFallback } from "@/platform/components/NoPermissionState";
import { useParams, useNavigate, Link } from "react-router-dom";
import { safePercent, safeRatio } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { bffV1, formatBindingBudget, runActionSafe, mgmt } from "@/lib/bff-v1";
import { useLiveDetail } from "@/lib/bff-v1/useLiveDetail";
import { capitalPoolWithFleetFallback, getPersonaIdsForPoolId } from "./capitalPoolsFleetFallback";
import { useT } from "@/platform/hooks";
import type { ApprovalRequest, AuditEvent, CapitalPool, PersonaCapitalBinding, Rebalance, Strategy } from "@/lib/bff-v1";
import type { ManagementPersonaFleetRow } from "@/lib/bff-v1/management";
import { Inbox, ShieldAlert } from "lucide-react";
import { ObjectDetailLayout, Section, Field } from "./ObjectDetailLayout";
import { PageBody, PageHeader } from "@/platform/components/PageHeader";
import { AuditTimeline } from "@/platform/components/AuditTimeline";
import { DataTable } from "@/platform/components/DataTable";
import { StatusBadge } from "@/platform/components/StatusBadge";
import { RiskBadge } from "@/platform/components/RiskBadge";
import { StatCard } from "@/platform/components/StatCard";
import { HighRiskConfirm } from "@/platform/components/HighRiskConfirm";
import { LineageGraph, type LineageNode, type LineageEdge } from "@/platform/components/LineageGraph";
import { MandatePanel } from "../components/detail/MandatePanel";
import { RiskBudgetPanel } from "../components/detail/RiskBudgetPanel";
import { BindingsMatrix } from "../components/detail/BindingsMatrix";
import { AllocationLimitsManager } from "../components/detail/AllocationLimitsManager";
import { FreezeUnfreezePanel } from "../components/detail/FreezeUnfreezePanel";
import { AllocationSimulationPanel } from "../components/detail/AllocationSimulationPanel";
import { lifecycleOf } from "@/lib/v4/strategyTripleDerive";
import { findMetric } from "@/lib/v4/metricRegistry";
import { Badge } from "@/components/ui/badge";

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const hasNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export const CapitalPoolDetail = () => {
  const { id } = useParams();
  const t = useT();
  const navigate = useNavigate();
  const { data: c, loading, isError, error } = useLiveDetail<CapitalPool>(
    id,
    async (entityId) => {
      let pool: CapitalPool | undefined;
      let detailError: unknown;
      try {
        pool = await bffV1.capitalPools.get(entityId);
      } catch (err) {
        detailError = err;
      }
      pool ??= await capitalPoolWithFleetFallback(entityId);
      if (!pool && detailError) {
        throw detailError;
      }
      return pool;
    },
    { kinds: ["capitalPools"] },
  );
  const [strats, setStrats] = useState<Strategy[]>([]);
  const [stratsStatus, setStratsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [poolBindings, setPoolBindings] = useState<PersonaCapitalBinding[]>([]);
  const [poolBindingsStatus, setPoolBindingsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [rebalances, setRebalances] = useState<Rebalance[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [approvalsRead, setApprovalsRead] = useState<SectionReadState>({ status: "idle" });
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!c) {
      setStrats([]);
      setStratsStatus("loading");
      return;
    }
    const pool = c;
    setStrats([]);
    setStratsStatus("loading");

    const poolIds = new Set(
      [id, pool.id, pool.poolId, pool.pool_id].filter((value): value is string => Boolean(value)),
    );
    const rawPool = pool as unknown as Record<string, unknown>;
    const isPaper =
      rawPool.capitalMode === "paper" ||
      rawPool.capital_mode === "paper" ||
      rawPool.capitalScope === "paper" ||
      rawPool.capital_scope === "paper" ||
      (id || "").startsWith("paper-ledger-") ||
      (id || "").startsWith("pool-crypto-paper");

    // Strategy rows own their loading/error state so a slow or failed
    // unrelated read never produces a false "no results".
    bffV1.strategies
      .listNonDraft()
      .then(async (allStrategies) => {
        if (cancelled) return;
        const direct = allStrategies.filter((s) => poolIds.has(s.capitalPoolId));
        if (!isPaper) {
          setStrats(direct);
          setStratsStatus("ready");
          return;
        }
        if (direct.length > 0) {
          // Show directly bound rows now; fleet-derived rows are merged after.
          setStrats(direct);
          setStratsStatus("ready");
        }
        const fleetRows = await mgmt.personaFleet.get().catch(() => [] as unknown[]);
        if (cancelled) return;
        const boundPersonaIds = getPersonaIdsForPoolId(id || "", fleetRows as unknown as ManagementPersonaFleetRow[]);
        setStrats(
          allStrategies.filter((s) => poolIds.has(s.capitalPoolId) || s.personaIds.some((pId) => boundPersonaIds.has(pId))),
        );
        setStratsStatus("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setStrats([]);
        setStratsStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [c, id]);

  useEffect(() => {
    let cancelled = false;
    if (!c) {
      setPoolBindings([]);
      setPoolBindingsStatus("loading");
      return;
    }
    setPoolBindings([]);
    setPoolBindingsStatus("loading");
    bffV1.capitalPools
      .listBindings({ capital_pool_id: c.id })
      .then((rows) => {
        if (cancelled) return;
        setPoolBindings(rows);
        setPoolBindingsStatus("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setPoolBindings([]);
        setPoolBindingsStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [c]);

  useEffect(() => {
    let cancelled = false;

    async function loadRelated(pool: CapitalPool) {
      setRebalances([]);
      setApprovals([]);
      setApprovalsRead({ status: "idle" });
      setAudit([]);

      const poolIds = new Set(
        [id, pool.id, pool.poolId, pool.pool_id].filter((value): value is string => Boolean(value)),
      );
      const mentionsPool = (value?: string) => Boolean(value && Array.from(poolIds).some((poolId) => value.includes(poolId)));

      const [allRebalances, allApprovals, allAudit] = await Promise.all([
        bffV1.rebalances.list().catch((): Rebalance[] => []),
        // A typed no-permission 403 renders a no-permission governance section.
        bffV1.approvals.list().then(
          (rows) => ({ rows, read: { status: "ok" } as SectionReadState }),
          (err) => ({ rows: [] as ApprovalRequest[], read: sectionReadFailure(err) }),
        ),
        bffV1.audit.list().catch((): AuditEvent[] => []),
      ]);
      if (cancelled) return;

      setRebalances(allRebalances.filter((r) => poolIds.has(r.targetPoolId)));
      setApprovalsRead(allApprovals.read);
      setApprovals(allApprovals.rows.filter((a) => mentionsPool(a.subject) || (a.kind ?? "").includes("capital")));
      setAudit(allAudit.filter((x) => poolIds.has(x.target) || x.action?.startsWith("capital.") || x.action?.startsWith("rebalance.")));
    }

    if (c) {
      void loadRelated(c);
    } else {
      setRebalances([]);
      setApprovals([]);
      setAudit([]);
    }
    return () => {
      cancelled = true;
    };
  }, [c, id]);

  if (loading) return <div className="p-6 text-muted-foreground">{t("common.loading")}</div>;
  if (!c) {
    const description = isError && error
      ? t("phase13.capital.detail.notFoundWithError", { id, error })
      : t("phase13.capital.detail.notFoundDescription", { id: id ?? "" });
    return (
      <>
        <PageHeader title={t("nav.capitalPools")} />
        <PageBody>
          <EmptyState
            icon={<Inbox className="h-8 w-8" />}
            title={t("phase13.capital.detail.notFoundTitle")}
            description={description}
            cta={{ label: t("phase13.capital.detail.backToList"), onClick: () => navigate("/management/governance-decisions?tab=capital") }}
          />
        </PageBody>
      </>
    );
  }
  const hasCurrency = c.reportedFields?.currency !== false && Boolean(c.currency);
  const currency = hasCurrency ? c.currency : undefined;
  const hasAllocated = c.reportedFields?.allocated !== false && Number.isFinite(c.allocated);
  const hasUtilized = c.reportedFields?.utilized !== false && Number.isFinite(c.utilized);
  const hasRiskBudget = c.reportedFields?.riskBudget !== false && Number.isFinite(c.riskBudget);
  const hasRisk = c.reportedFields?.risk !== false && Boolean(c.risk);
  const allocated = hasAllocated ? num(c.allocated) : 0;
  const utilized = hasUtilized ? num(c.utilized) : 0;
  const riskBudget = hasRiskBudget ? num(c.riskBudget) : 0;
  const hasUtilization = hasAllocated && hasUtilized && (allocated > 0 || utilized === 0);
  const utilizationPct = hasUtilization ? (allocated > 0 ? safeRatio(utilized, allocated) * 100 : 0) : undefined;
  const fmtAmount = (amount: number) => (currency ? `${currency} ${amount.toLocaleString()}` : amount.toLocaleString());
  const embeddedBindingLabels = (c.bindings ?? [])
    .map((b) => [b.role ?? b.persona_id ?? b.personaId, b.allowed_deployment_scope ?? b.scope, b.status].filter(Boolean).join(" · "))
    .filter(Boolean);
  const embeddedBindingCount =
    typeof c.bindingCount === "number" ? c.bindingCount : Array.isArray(c.bindings) ? c.bindings.length : 0;
  const hasEmbeddedBindings =
    (Array.isArray(c.bindings) && c.bindings.length > 0) ||
    (typeof c.bindingCount === "number" && c.bindingCount > 0);

  let bindingsValue: string;
  if (poolBindingsStatus === "ready") {
    const liveBindingLabels = poolBindings
      .map((b) => [b.role || b.personaId, b.allowedDeploymentScope, b.status].filter(Boolean).join(" · "))
      .filter(Boolean);
    bindingsValue = liveBindingLabels.length
      ? `${poolBindings.length.toLocaleString()} (${liveBindingLabels.join(", ")})`
      : poolBindings.length.toLocaleString();
  } else if (hasEmbeddedBindings) {
    bindingsValue = embeddedBindingLabels.length
      ? `${embeddedBindingCount.toLocaleString()} (${embeddedBindingLabels.join(", ")})`
      : embeddedBindingCount.toLocaleString();
  } else if (poolBindingsStatus === "error") {
    bindingsValue = t("status.unavailable");
  } else {
    bindingsValue = t("common.loading");
  }
  const riskPolicyRef = c.riskPolicyRef ?? c.risk_policy_ref;
  const poolStatus = c.status?.trim().toLowerCase();
  const headerState = c.state ?? (poolStatus === "active" ? "active" : undefined);
  const headerRisk = hasRisk ? c.risk : undefined;
  const firstRebalance = rebalances[0];

  // Lineage: pool ↔ rebalance ↔ strategy
  const lineageNodes: LineageNode[] = [
    { id: c.id, label: c.name, type: "CapitalPool", state: headerState, risk: headerRisk, highlight: true },
    ...rebalances.map((r) => ({ id: r.id, label: r.name, type: "Rebalance", state: r.state, risk: r.risk })),
    ...strats.map((s) => ({ id: s.id, label: s.name, type: "Strategy", state: lifecycleOf(s), risk: s.risk })),
  ];
  const lineageEdges: LineageEdge[] = [
    ...rebalances.map((r) => ({ from: c.id, to: r.id, label: "rebalance" })),
    ...strats.map((s) => ({ from: c.id, to: s.id, label: "binds" })),
  ];

  return (
    <>
      <ObjectDetailLayout
        object={c}
        state={headerState}
        risk={headerRisk}
        subtitle={currency ? `${currency} · ${c.id}` : c.id}
        actions={
          <Button size="sm" onClick={() => setConfirmOpen(true)}>
            <ShieldAlert className="h-4 w-4 mr-1" />Adjust Risk Budget
          </Button>
        }
        tabs={[
          {
            value: "overview", label: t("section.overview"),
            content: (() => {
              const utilMetric = findMetric("capital_utilization_pct");
              return (
                <>
                  <div className="grid grid-cols-3 gap-4">
                    <StatCard label={t("section.holdings")} value={hasAllocated ? fmtAmount(allocated) : "—"} />
                    <StatCard
                      label={utilMetric ? `Capital utilization (%)` : t("table.utilization")}
                      value={utilizationPct !== undefined ? `${utilizationPct.toFixed(utilMetric?.precision ?? 2)}%` : "—"}
                      hint={hasUtilized ? fmtAmount(utilized) : undefined}
                    />
                    <StatCard label={t("section.limits")} value={hasRiskBudget ? safePercent(riskBudget, 2) : "—"} tone={hasRiskBudget ? "warning" : "default"} />
                  </div>
                  <Section title={t("section.details")}>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <Field label={t("nav.capitalPools")} value={c.id} mono />
                      <Field label={t("phase13.capital.detail.riskPolicy")} value={riskPolicyRef ?? "—"} mono />
                      <Field label={t("phase13.capital.detail.bindings")} value={bindingsValue} mono />
                      <Field label={t("common.owner")} value={c.owner} mono />
                    </div>
                  </Section>
                  <Section title={t("phase13.capital.detail.bindings")}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">
                        {t("capitalPool.bindings.hint", { pool: c.id })}
                      </span>
                      <Link
                        to={`/management/bindings?capital_pool_id=${encodeURIComponent(c.id)}`}
                        className="text-xs text-primary hover:underline"
                      >
                        {t("capitalPool.bindings.viewAll")}
                      </Link>
                    </div>
                    {poolBindingsStatus === "loading" && (
                      <div className="text-xs text-muted-foreground py-2">{t("common.loading")}</div>
                    )}
                    {poolBindingsStatus === "error" && (
                      <div className="text-xs text-muted-foreground py-2">{t("status.unavailable")}</div>
                    )}
                    {poolBindingsStatus === "ready" && poolBindings.length === 0 && (
                      <div className="text-xs text-muted-foreground py-2">{t("empty.none")}</div>
                    )}
                    {poolBindingsStatus === "ready" && poolBindings.length > 0 && (
                      <div className="space-y-1.5">
                        {poolBindings.map((b) => (
                          <div
                            key={b.id}
                            data-testid="overview-binding-row"
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                to={`/management/bindings/${encodeURIComponent(b.id)}`}
                                className="text-mono font-medium text-primary hover:underline"
                              >
                                {b.id}
                              </Link>
                              {b.personaId && (
                                <Link
                                  to={`/management/personas/${encodeURIComponent(b.personaId)}`}
                                  className="text-primary hover:underline"
                                >
                                  {b.personaName ?? b.personaId}
                                </Link>
                              )}
                              {b.role && <Badge variant="outline" className="text-[10px]">{b.role}</Badge>}
                              {b.allowedDeploymentScope && (
                                <Badge variant="outline" className="text-[10px] uppercase">{b.allowedDeploymentScope}</Badge>
                              )}
                              {b.status && <Badge variant="secondary" className="text-[10px] uppercase">{b.status}</Badge>}
                            </div>
                            <span className="text-mono text-muted-foreground">
                              {formatBindingBudget(b.budget, b.currency ?? currency, t("common.noData"))}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </Section>
                  <Section title={t("detail.section.breachAssessment")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">{t("phase21.ownerFacts.unverified")}</Badge>
                    </div>
                  </Section>
                </>
              );
            })(),
          },
          {
            value: "strategies", label: t("nav.strategies"),
            content: stratsStatus === "error" ? (
              <EmptyState
                icon={<Inbox className="h-8 w-8" />}
                title={t("common.listUnavailableTitle", { label: t("nav.strategies") })}
                description={t("common.listUnavailableDesc")}
              />
            ) : (
              <DataTable
                loading={stratsStatus === "loading"}
                loadingText={t("common.loading")}
                rows={strats}
                onRowClick={(r) => navigate(`/management/strategies/${r.id}`)}
                columns={[
                  { key: "name", header: t("nav.strategies"), cell: (r) => <div className="font-medium">{r.name}</div> },
                  { key: "state", header: t("table.state"), cell: (r) => <StatusBadge state={r.state} /> },
                  { key: "risk", header: t("table.risk"), cell: (r) => <RiskBadge level={r.risk} /> },
                  {
                    key: "pnl",
                    header: "PnL 30d",
                    cell: (r) => {
                      if (!hasNumber(r.pnl30d)) {
                        return <span className="text-mono text-xs text-muted-foreground">{t("common.noData")}</span>;
                      }
                      const toneClass =
                        r.pnl30d === 0 ? "text-foreground" : r.pnl30d > 0 ? "text-status-success" : "text-status-failed";
                      return <span className={`text-mono text-xs ${toneClass}`}>{(r.pnl30d * 100).toFixed(2)}%</span>;
                    },
                  },
                ]}
                empty={t("empty.noResults")}
              />
            ),
          },
          { value: "mandate", label: t("phase13.capital.tabs.mandate"), content: <MandatePanel pool={c} /> },
          { value: "riskBudget", label: t("phase13.capital.tabs.riskBudget"), content: <RiskBudgetPanel pool={c} /> },
          {
            value: "bindings",
            label: t("phase13.capital.tabs.bindings"),
            content: (
              <BindingsMatrix
                poolId={c.id}
                poolCurrency={currency}
                bindings={poolBindings}
                bindingsStatus={poolBindingsStatus}
              />
            ),
          },
          { value: "limits", label: t("phase13.capital.tabs.limits"), content: <AllocationLimitsManager poolId={c.id} /> },
          { value: "freeze", label: t("phase13.capital.tabs.freeze"), content: <FreezeUnfreezePanel poolId={c.id} /> },

          // ── v3 §13 — Performance ──
          {
            value: "performance", label: t("section.performance", { defaultValue: "Performance" }),
            content: (() => {
              const noData = t("common.noData");
              const pnl30dValues = strats.map((s) => s.pnl30d).filter(hasNumber);
              const sharpeValues = strats.map((s) => s.sharpe).filter(hasNumber);
              const drawdownValues = strats.map((s) => s.drawdown).filter(hasNumber);
              const totalPnl30d = pnl30dValues.length > 0 ? pnl30dValues.reduce((a, v) => a + v, 0) : null;
              const avgSharpe = sharpeValues.length > 0 ? sharpeValues.reduce((a, v) => a + v, 0) / sharpeValues.length : null;
              const worstDrawdown = drawdownValues.length > 0 ? Math.min(...drawdownValues) : null;
              return (
                <Section title={t("section.performance", { defaultValue: "Performance" })}>
                  <div className="grid grid-cols-3 gap-4">
                    <StatCard
                      label="PnL 30d"
                      value={totalPnl30d !== null ? `${(totalPnl30d * 100).toFixed(2)}%` : noData}
                      tone={totalPnl30d === null || totalPnl30d === 0 ? "default" : totalPnl30d > 0 ? "success" : "danger"}
                    />
                    <StatCard
                      label={t("table.sharpe")}
                      value={avgSharpe !== null ? avgSharpe.toFixed(2) : noData}
                      tone="default"
                    />
                    <StatCard
                      label={t("table.drawdown")}
                      value={worstDrawdown !== null ? `${(worstDrawdown * 100).toFixed(2)}%` : noData}
                      tone={worstDrawdown === null || worstDrawdown === 0 ? "default" : "warning"}
                    />
                  </div>
                </Section>
              );
            })(),
          },

          // ── v3 §13 — Ranking Inputs ──
          {
            value: "rankingInputs", label: t("capital.rankingInputs", { defaultValue: "Ranking Inputs" }),
            content: (
              <DataTable
                rows={strats.map((s) => ({ id: s.id, name: s.name, sharpe: s.sharpe, dd: s.drawdown, pnl: s.pnl30d }))}
                columns={[
                  { key: "name", header: t("table.name"), cell: (r) => <div className="font-medium">{r.name}</div> },
                  {
                    key: "sharpe",
                    header: t("table.sharpe"),
                    cell: (r) => (
                      <span className={`text-mono text-xs ${hasNumber(r.sharpe) ? "text-foreground" : "text-muted-foreground"}`}>
                        {hasNumber(r.sharpe) ? r.sharpe.toFixed(2) : t("common.noData")}
                      </span>
                    ),
                  },
                  {
                    key: "dd",
                    header: t("table.drawdown"),
                    cell: (r) => (
                      <span className={`text-mono text-xs ${hasNumber(r.dd) ? "text-foreground" : "text-muted-foreground"}`}>
                        {hasNumber(r.dd) ? `${(r.dd * 100).toFixed(2)}%` : t("common.noData")}
                      </span>
                    ),
                  },
                  {
                    key: "pnl",
                    header: "PnL 30d",
                    cell: (r) => (
                      <span className={`text-mono text-xs ${hasNumber(r.pnl) ? "text-foreground" : "text-muted-foreground"}`}>
                        {hasNumber(r.pnl) ? `${(r.pnl * 100).toFixed(2)}%` : t("common.noData")}
                      </span>
                    ),
                  },
                ]}
                empty={t("empty.noResults")}
              />
            ),
          },
          {
            value: "simulation", label: t("phase13.capital.tabs.simulation"),
            content: firstRebalance ? <AllocationSimulationPanel rebalance={firstRebalance} /> : <Section><div className="text-sm text-muted-foreground">{t("empty.none")}</div></Section>,
          },
          {
            value: "lineage", label: t("phase13.capital.tabs.lineage"),
            content: (
              <Section title={t("phase13.capital.tabs.lineage")}>
                <p className="text-xs text-muted-foreground mb-2">{t("phase13.capital.lineage.hint")}</p>
                <LineageGraph nodes={lineageNodes} edges={lineageEdges} onSelect={(n) => navigate(`/management/${n.type === "Rebalance" ? "rebalance" : n.type === "Strategy" ? "strategies" : "capital"}/${encodeURIComponent(n.id)}`)} />
              </Section>
            ),
          },
          {
            value: "risk", label: "Risk",
            content: (
              <Section>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <Field label="VaR" value="—" mono />
                  <Field label={t("section.limits")} value={hasRiskBudget ? safePercent(riskBudget, 2) : "—"} mono />
                  <Field label={t("table.capacity")} value={utilizationPct !== undefined ? `${Math.max(0, 100 - utilizationPct).toFixed(1)}%` : "—"} mono />
                  <Field label={t("table.value")} value={currency ?? "—"} mono />
                </div>
              </Section>
            ),
          },
          { value: "rebalance", label: t("nav.rebalance"), content: (
            <DataTable rows={rebalances} onRowClick={(r) => navigate(`/management/governance-decisions?tab=capital&rebalance_id=${encodeURIComponent(r.id)}`)} columns={[
              { key: "name", header: t("table.name"), cell: (r) => <div className="font-medium">{r.name}</div> },
              { key: "q", header: "Quarter", cell: (r) => <span className="text-mono text-xs">{r.quarter}</span> },
              { key: "delta", header: "Δ", cell: (r) => <span className="text-mono text-xs">{(r.proposedDelta * 100).toFixed(1)}%</span> },
              { key: "state", header: t("table.state"), cell: (r) => <StatusBadge state={r.state} /> },
            ]} empty={t("empty.none")} />
          ) },
          {
            value: "governance", label: t("phase13.capital.tabs.governance"), badge: sectionReadBadge(approvalsRead),
            content: sectionReadFallback(approvalsRead) ?? (
              <DataTable rows={approvals} onRowClick={(row) => navigate(`/management/governance/${row.id}`)} columns={[
                { key: "kind", header: t("table.kind"), cell: (row) => <span className="text-mono text-xs">{row.kind}</span> },
                { key: "subject", header: t("table.subject"), cell: (row) => <div className="font-medium">{row.subject}</div> },
                { key: "risk", header: t("table.risk"), cell: (row) => <RiskBadge level={row.riskLevel} /> },
                { key: "state", header: t("table.state"), cell: (row) => <StatusBadge state={row.state} /> },
              ]} empty={t("empty.none")} />
            ),
          },
          { value: "audit", label: t("nav.audit"), content: <AuditTimeline entries={audit} /> },
        ]}
      />

      <HighRiskConfirm
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Adjust Risk Budget — ${c.name}`}
        description={t("detail.confirm.changeRiskBudget")}
        actionId="capital_pool.set_risk_budget"
        confirmEntity={{ type: "pool", id: c.id }}
        target={{ type: "CapitalPool", id: c.id, name: c.name }}
        risk="high"
        destructive
        onConfirm={async (memo, token) => {
          await runActionSafe({ kind: "CapitalPool", id: c.id, action: "adjust_budget", memo }, {
            confirmToken: token,
            successTitle: t("toast.actionQueued"),
          });
        }}
      />
    </>
  );
};
