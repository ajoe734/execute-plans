// Risk Center — Spec Part 3 §18.5 Risk Center.
// Panels: Capital risk, Strategy risk, Persona risk, Runtime risk, Tool/MCP/Skill risk,
// open incidents, breach matrix, drill-downs into the offending object.
import { useEffect, useMemo, useState, Fragment } from "react";
import { PageBody, PageHeader } from "@/platform/components/PageHeader";
import { StatCard } from "@/platform/components/StatCard";
import { DataTable } from "@/platform/components/DataTable";
import { RiskBadge } from "@/platform/components/RiskBadge";
import { StatusBadge } from "@/platform/components/StatusBadge";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import {
  bffV1,
  extractDegradation,
  extractSurfaceMessage,
  lists,
  NON_TERMINAL_INCIDENT_STATUS_FILTER,
} from "@/lib/bff-v1";
import type {
  Strategy, Persona, CapitalPool, Runtime, Tool, McpServer, Skill,
  Alert, Incident, RiskLevel, ListEnvelope,
} from "@/lib/bff-v1";
import { useT } from "@/platform/hooks";
import { useNavigate } from "react-router-dom";
import { safeDateTime } from "@/lib/utils";
import { classifyCurrentFirstScope } from "@/management/pages/Lists";

const RISK_WEIGHT: Record<RiskLevel, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

// Live list rows may omit numeric fields; render "—" instead of NaN / crash.
const safeFixed = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "—");
const safePct = (n: number, d = 1) => (Number.isFinite(n) ? `${(n * 100).toFixed(d)}%` : "—");
const safeRound = (n: number) => (Number.isFinite(n) ? `${Math.round(n)}` : "—");

export const DRAWDOWN_BREACH_THRESHOLD = 0.1;

/**
 * Owner contract (`services/execution/lean_runtime/performance_telemetry.py` and
 * `services/control-plane/bff/incidents/service.py`):
 * `drawdown_pct` / `drawdown` is stored as a non-negative fractional ratio
 * `(peak - portfolio_value) / peak` in `[0.0, 1.0]` (e.g. `0.18` = 18% drawdown),
 * with incident thresholds at `0.05` (medium), `0.10` (high), and `0.15` (critical).
 */
export function isDrawdownBreach(
  input: number | { drawdown?: number | null } | null | undefined,
  threshold: number = DRAWDOWN_BREACH_THRESHOLD,
): boolean {
  const drawdown =
    typeof input === "object" && input !== null ? input.drawdown : input;
  return typeof drawdown === "number" && Number.isFinite(drawdown) && drawdown > threshold;
}

const isNonTerminalIncident = (i: Incident): boolean =>
  String(i.status) !== "resolved" && String(i.status) !== "closed";

type SliceStatus = "loading" | "ready" | "error";

/** A 200 read whose `meta.surfaces` reports the owner as unavailable/degraded. */
interface SurfaceState {
  level: "unavailable" | "degraded";
  reason?: string;
}

interface DomainSlice<T> {
  status: SliceStatus;
  items: T[];
  surface?: SurfaceState;
  meta?: unknown;
}

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** FE-RISK-RUNTIME-CAPABILITY-TABS-20261201 — a 200 list read can still say the
 *  owner source is missing; that is "unavailable", never "no results". */
function surfaceFromMeta(meta: unknown): SurfaceState | undefined {
  const degradation = extractDegradation(meta);
  if (!degradation.level) return undefined;
  let reason = extractSurfaceMessage(meta) ?? degradation.reason;
  if (!reason) {
    for (const surface of Object.values(asRecord(asRecord(meta)?.surfaces) ?? {})) {
      const rec = asRecord(surface);
      if ((rec?.status === "unavailable" || rec?.status === "degraded") && typeof rec.source === "string" && rec.source) {
        reason = `${rec.status} · source ${rec.source}`;
        break;
      }
    }
  }
  return { level: degradation.level, ...(reason ? { reason } : {}) };
}

const sliceUnavailable = (slice: DomainSlice<unknown>): boolean =>
  slice.status === "error" || slice.surface?.level === "unavailable";

/** Card / matrix status: a 200-but-unavailable read is shown like a failed read. */
const effectiveStatus = (slice: DomainSlice<unknown>): SliceStatus =>
  slice.status === "ready" && slice.surface?.level === "unavailable" ? "error" : slice.status;

const RUNTIME_SCOPE_TABS = ["current", "test", "retired"] as const;
type RuntimeScope = (typeof RUNTIME_SCOPE_TABS)[number];
const runtimeScope = (row: Runtime): RuntimeScope =>
  classifyCurrentFirstScope(row, RUNTIME_SCOPE_TABS) as RuntimeScope;

const KNOWN_PAUSE_REASONS = new Set([
  "market_input_stale",
  "market_input_missing",
  "operator_requested_pause",
  "risk_policy_missing",
]);

const nonEmpty = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

const runtimeDisplayName = (r: Runtime) =>
  nonEmpty(r.persona_display_name ?? r.personaDisplayName) ?? nonEmpty(r.strategy_display_name ?? r.strategyDisplayName);

interface DeniedTools {
  deny: string[];
  exec?: { security?: string; ask?: string };
}

function deniedToolsFromMeta(meta: unknown): DeniedTools | undefined {
  const raw = asRecord(asRecord(meta)?.denied_tools);
  if (!raw) return undefined;
  const deny = Array.isArray(raw.deny) ? raw.deny.filter((d): d is string => typeof d === "string" && Boolean(d)) : [];
  const exec = asRecord(raw.exec);
  return {
    deny,
    ...(exec ? { exec: { security: nonEmpty(exec.security), ask: nonEmpty(exec.ask) } } : {}),
  };
}

const initialSlice = <T,>(): DomainSlice<T> => ({
  status: "loading",
  items: [],
});

function combineSliceStatuses(statuses: readonly SliceStatus[]): SliceStatus {
  if (statuses.some((s) => s === "error")) return "error";
  if (statuses.some((s) => s === "loading")) return "loading";
  return "ready";
}

export const RiskCenter = () => {
  const t = useT();
  const navigate = useNavigate();
  const [strategiesSlice, setStrategiesSlice] = useState<DomainSlice<Strategy>>(initialSlice);
  const [includeHiddenStrategies, setIncludeHiddenStrategies] = useState(false);
  const [hiddenStrategyCounts, setHiddenStrategyCounts] = useState<{ retired?: number; testOrSynthetic?: number }>({});
  const [personasSlice, setPersonasSlice] = useState<DomainSlice<Persona>>(initialSlice);
  const [poolsSlice, setPoolsSlice] = useState<DomainSlice<CapitalPool>>(initialSlice);
  const [runtimesSlice, setRuntimesSlice] = useState<DomainSlice<Runtime>>(initialSlice);
  const [includeHiddenRuntimes, setIncludeHiddenRuntimes] = useState(false);
  const [toolsSlice, setToolsSlice] = useState<DomainSlice<Tool>>(initialSlice);
  const [mcpSlice, setMcpSlice] = useState<DomainSlice<McpServer>>(initialSlice);
  const [skillsSlice, setSkillsSlice] = useState<DomainSlice<Skill>>(initialSlice);
  const [alertsSlice, setAlertsSlice] = useState<DomainSlice<Alert>>(initialSlice);
  const [incidentsSlice, setIncidentsSlice] = useState<DomainSlice<Incident>>(initialSlice);

  useEffect(() => {
    let cancelled = false;

    const loadSlice = <T,>(
      loader: () => Promise<T[]>,
      setter: (slice: DomainSlice<T>) => void,
    ) => {
      setter(initialSlice());
      loader()
        .then((items) => {
          if (!cancelled) setter({ status: "ready", items });
        })
        .catch(() => {
          if (!cancelled) setter({ status: "error", items: [] });
        });
    };

    // Envelope reads keep `meta` so a 200 with an unavailable surface is not "no results".
    const loadEnvelope = <T,>(
      loader: () => Promise<ListEnvelope<T>>,
      setter: (slice: DomainSlice<T>) => void,
    ) => {
      setter(initialSlice());
      loader()
        .then((env) => {
          if (cancelled) return;
          const surface = surfaceFromMeta(env.meta);
          setter({ status: "ready", items: env.items, meta: env.meta, ...(surface ? { surface } : {}) });
        })
        .catch(() => {
          if (!cancelled) setter({ status: "error", items: [] });
        });
    };

    loadSlice(() => bffV1.personas.list(), setPersonasSlice);
    loadSlice(() => bffV1.capitalPools.list(), setPoolsSlice);
    loadEnvelope<Runtime>(() => lists.runtimeSummary(), setRuntimesSlice);
    loadEnvelope<Tool>(() => lists.tools() as Promise<ListEnvelope<Tool>>, setToolsSlice);
    loadEnvelope<McpServer>(() => lists.mcpServers() as Promise<ListEnvelope<McpServer>>, setMcpSlice);
    loadEnvelope<Skill>(() => lists.skills() as Promise<ListEnvelope<Skill>>, setSkillsSlice);
    loadSlice(() => bffV1.alerts.list(), setAlertsSlice);
    loadSlice(
      () => bffV1.incidents.list({ status: NON_TERMINAL_INCIDENT_STATUS_FILTER }),
      setIncidentsSlice,
    );

    return () => {
      cancelled = true;
    };
  }, []);

  // Strategies slice: retired-persona and test/synthetic/stub rows are hidden by default
  // (BFF-STRATEGY-SYNTHETIC-STUBS-20261120) so real trading strategies are not buried.
  useEffect(() => {
    let cancelled = false;
    setStrategiesSlice(initialSlice());
    bffV1.strategies
      .listNonDraft({ hideRetiredPersonas: !includeHiddenStrategies, includeTestPersonas: includeHiddenStrategies })
      .then((items) => {
        if (!cancelled) setStrategiesSlice({ status: "ready", items });
      })
      .catch(() => {
        if (!cancelled) setStrategiesSlice({ status: "error", items: [] });
      });
    if (!includeHiddenStrategies) {
      bffV1.strategies
        .nonDraftHiddenCounts({ hideRetiredPersonas: true, includeTestPersonas: false })
        .then((c) => {
          if (!cancelled) setHiddenStrategyCounts({ retired: c.retiredPersona, testOrSynthetic: c.testOrSynthetic });
        })
        .catch(() => {
          if (!cancelled) setHiddenStrategyCounts({});
        });
    }
    return () => {
      cancelled = true;
    };
  }, [includeHiddenStrategies]);

  const { visibleStrategies, hiddenStrategyCount } = useMemo(() => {
    if (includeHiddenStrategies) return { visibleStrategies: strategiesSlice.items, hiddenStrategyCount: 0 };
    const visible: Strategy[] = [];
    let localHidden = 0;
    for (const item of strategiesSlice.items) {
      if (item.is_synthetic_or_stub === true) localHidden += 1;
      else visible.push(item);
    }
    const metaHidden = (hiddenStrategyCounts.retired ?? 0) + (hiddenStrategyCounts.testOrSynthetic ?? 0);
    return { visibleStrategies: visible, hiddenStrategyCount: Math.max(metaHidden, localHidden) };
  }, [strategiesSlice.items, includeHiddenStrategies, hiddenStrategyCounts]);

  const { activePoolsSlice, archivedPoolsExcludedCount } = useMemo(() => {
    const activeItems: CapitalPool[] = [];
    let excludedCount = 0;
    for (const pool of poolsSlice.items) {
      if (pool.state === "retired") {
        excludedCount += 1;
      } else {
        activeItems.push(pool);
      }
    }
    return {
      activePoolsSlice: { status: poolsSlice.status, items: activeItems },
      archivedPoolsExcludedCount: excludedCount,
    };
  }, [poolsSlice]);

  // Runtimes: open on the current bindings; retired and test bindings sit behind
  // the same hidden-rows control the strategy tab uses. Warning counts always
  // use the current scope so release-probe failures never raise the card.
  const runtimeScopes = useMemo(() => {
    const current: Runtime[] = [];
    let retired = 0;
    let test = 0;
    for (const row of runtimesSlice.items) {
      const scope = runtimeScope(row);
      if (scope === "retired") retired += 1;
      else if (scope === "test") test += 1;
      else current.push(row);
    }
    return { current, retired, test, hidden: retired + test };
  }, [runtimesSlice.items]);
  const currentRuntimesSlice: DomainSlice<Runtime> = useMemo(
    () => ({ ...runtimesSlice, items: runtimeScopes.current }),
    [runtimesSlice, runtimeScopes],
  );
  // With hidden rows shown, current bindings stay on top, then test, then retired.
  const visibleRuntimes = useMemo(() => {
    if (!includeHiddenRuntimes) return runtimeScopes.current;
    const order: Record<RuntimeScope, number> = { current: 0, test: 1, retired: 2 };
    return [...runtimesSlice.items].sort((a, b) => order[runtimeScope(a)] - order[runtimeScope(b)]);
  }, [includeHiddenRuntimes, runtimesSlice.items, runtimeScopes]);
  const deniedTools = useMemo(() => deniedToolsFromMeta(toolsSlice.meta), [toolsSlice.meta]);

  const archivedPoolsNote =
    poolsSlice.status === "ready"
      ? t("riskCenter.archivedPoolsExcludedWithCount", { count: archivedPoolsExcludedCount })
      : t("riskCenter.archivedPoolsExcluded");

  const data = useMemo(
    () => ({
      strategies: visibleStrategies,
      personas: personasSlice.items,
      pools: activePoolsSlice.items,
      runtimes: runtimeScopes.current,
      tools: toolsSlice.items,
      mcp: mcpSlice.items,
      skills: skillsSlice.items,
      alerts: alertsSlice.items,
      incidents: incidentsSlice.items,
    }),
    [
      visibleStrategies,
      personasSlice.items,
      activePoolsSlice.items,
      runtimeScopes,
      toolsSlice.items,
      mcpSlice.items,
      skillsSlice.items,
      alertsSlice.items,
      incidentsSlice.items,
    ],
  );

  const objectCountsStatus = combineSliceStatuses([
    strategiesSlice.status,
    personasSlice.status,
    poolsSlice.status,
    effectiveStatus(toolsSlice),
    effectiveStatus(mcpSlice),
    effectiveStatus(skillsSlice),
  ]);

  const summary = useMemo(() => {
    const all = [
      ...data.strategies, ...data.personas, ...data.pools, ...data.tools, ...data.mcp, ...data.skills,
    ];
    const counts: Record<RiskLevel, number> = { info: 0, low: 0, medium: 0, high: 0, critical: 0 };
    all.forEach((o) => { counts[o.risk] = (counts[o.risk] ?? 0) + 1; });
    const utilBreaches = data.pools.filter((p) => p.allocated > 0 && p.utilized / p.allocated > 0.9).length;
    const drawdownBreaches = data.strategies.filter((s) => isDrawdownBreach(s.drawdown)).length;
    const runtimeWarnings = data.runtimes.filter((r) => r.status === "warning" || r.status === "failed").length;
    const openIncidents = data.incidents.filter(isNonTerminalIncident).length;
    return { counts, utilBreaches, drawdownBreaches, runtimeWarnings, openIncidents };
  }, [data]);

  const cardDisplay = (
    status: SliceStatus,
    value: number,
    readyTone: "default" | "warning" | "danger" | "success",
  ): { value: string | number; tone: "default" | "warning" | "danger" | "success" } => {
    if (status === "loading") {
      return { value: t("common.loading"), tone: "default" };
    }
    if (status === "error") {
      return { value: t("status.unavailable"), tone: "danger" };
    }
    return { value, tone: readyTone };
  };

  const openIncidentsCard = cardDisplay(
    incidentsSlice.status,
    summary.openIncidents,
    summary.openIncidents > 0 ? "danger" : "success",
  );
  const runtimeWarnCard = cardDisplay(
    effectiveStatus(runtimesSlice),
    summary.runtimeWarnings,
    summary.runtimeWarnings > 0 ? "warning" : "default",
  );
  const utilBreachCard = cardDisplay(
    poolsSlice.status,
    summary.utilBreaches,
    summary.utilBreaches > 0 ? "warning" : "default",
  );
  const ddBreachCard = cardDisplay(
    strategiesSlice.status,
    summary.drawdownBreaches,
    summary.drawdownBreaches > 0 ? "danger" : "default",
  );
  const criticalObjectsCard = cardDisplay(
    objectCountsStatus,
    summary.counts.critical,
    summary.counts.critical > 0 ? "danger" : "default",
  );
  const highObjectsCard = cardDisplay(
    objectCountsStatus,
    summary.counts.high,
    summary.counts.high > 0 ? "warning" : "default",
  );

  // "No results" only for an ok read with zero rows; a failed read or a 200 whose
  // surface is unavailable/degraded shows the unavailable state with the BFF reason.
  const tableEmptyForSlice = (slice: SliceStatus | DomainSlice<unknown>) => {
    const s: DomainSlice<unknown> = typeof slice === "string" ? { status: slice, items: [] } : slice;
    if (s.status === "error") return t("status.unavailable");
    if (s.surface) {
      return s.surface.reason
        ? t("riskCenter.surface.unavailableWithReason", { reason: s.surface.reason })
        : t("status.unavailable");
    }
    return t("empty.noResults");
  };

  const surfaceNotice = (slice: DomainSlice<unknown>, testId: string) =>
    slice.status === "ready" && slice.surface && slice.items.length > 0 ? (
      <div className="mb-2 text-xs text-status-failed" data-testid={testId}>
        {slice.surface.reason
          ? t("riskCenter.surface.noticeWithReason", { reason: slice.surface.reason })
          : t("status.unavailable")}
      </div>
    ) : null;

  const pauseReasonCell = (r: Runtime) => {
    if (String(r.status) !== "paused") return <span className="text-xs text-muted-foreground">—</span>;
    const code = nonEmpty(r.pause_reason_code);
    const known = code && KNOWN_PAUSE_REASONS.has(code);
    const label = known
      ? t(`riskCenter.runtime.pauseReason.${code}`)
      : t("riskCenter.runtime.pauseReason.generic");
    const pausedAt = nonEmpty(r.paused_at);
    const marketAsOf = nonEmpty(r.market_input_as_of);
    return (
      <div className="space-y-0.5" data-testid="risk-runtime-pause-reason">
        <div className="text-sm" title={code && !known ? code : undefined} data-pause-reason-code={code ?? ""}>
          {label}
        </div>
        {(pausedAt || marketAsOf) && (
          <div className="text-xs text-muted-foreground">
            {[
              pausedAt ? t("riskCenter.runtime.pausedAt", { time: safeDateTime(pausedAt) }) : null,
              marketAsOf ? t("riskCenter.runtime.marketInputAsOf", { time: safeDateTime(marketAsOf) }) : null,
            ].filter(Boolean).join(" · ")}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <PageHeader title={t("nav.riskCenter")} subtitle={t("riskCenter.subtitle")} />
      <PageBody>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
          <div data-testid="risk-card-incidents">
            <StatCard
              label={t("riskCenter.kpi.openIncidents")}
              value={openIncidentsCard.value}
              tone={openIncidentsCard.tone}
            />
          </div>
          <div data-testid="risk-card-degraded">
            <StatCard
              label={t("riskCenter.kpi.runtimeWarn")}
              value={runtimeWarnCard.value}
              tone={runtimeWarnCard.tone}
            />
          </div>
          <div data-testid="risk-card-utilization">
            <StatCard
              label={t("riskCenter.kpi.utilBreach")}
              value={utilBreachCard.value}
              tone={utilBreachCard.tone}
            />
          </div>
          <div data-testid="risk-card-drawdown">
            <StatCard
              label={t("riskCenter.kpi.ddBreach")}
              value={ddBreachCard.value}
              hint={t("riskCenter.draftsExcluded")}
              tone={ddBreachCard.tone}
            />
          </div>
          <div data-testid="risk-card-critical">
            <StatCard
              label={t("riskCenter.kpi.criticalObjects")}
              value={criticalObjectsCard.value}
              tone={criticalObjectsCard.tone}
            />
          </div>
          <div data-testid="risk-card-high">
            <StatCard
              label={t("riskCenter.kpi.highObjects")}
              value={highObjectsCard.value}
              tone={highObjectsCard.tone}
            />
          </div>
        </div>

        {/* Breach matrix */}
        <Card className="p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              {t("riskCenter.matrix.title")}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <div data-testid="risk-matrix-drafts-excluded">
                {t("riskCenter.draftsExcluded")}
              </div>
              <div data-testid="risk-matrix-archived-pools-excluded">
                {archivedPoolsNote}
              </div>
            </div>
          </div>
          <BreachMatrix
            strategiesSlice={{ status: strategiesSlice.status, items: visibleStrategies }}
            poolsSlice={activePoolsSlice}
            runtimesSlice={{ ...currentRuntimesSlice, status: effectiveStatus(runtimesSlice) }}
            toolsSlice={{ ...toolsSlice, status: effectiveStatus(toolsSlice) }}
          />
        </Card>

        <Tabs defaultValue="capital">
          <TabsList>
            <TabsTrigger value="capital">{t("riskCenter.tab.capital")}</TabsTrigger>
            <TabsTrigger value="strategy">{t("riskCenter.tab.strategy")}</TabsTrigger>
            <TabsTrigger value="persona">{t("riskCenter.tab.persona")}</TabsTrigger>
            <TabsTrigger value="runtime">{t("riskCenter.tab.runtime")}</TabsTrigger>
            <TabsTrigger value="capability">{t("riskCenter.tab.capability")}</TabsTrigger>
            <TabsTrigger value="incidents">{t("riskCenter.tab.incidents")}</TabsTrigger>
          </TabsList>

          <TabsContent value="capital" className="mt-4 space-y-2">
            <div className="text-xs text-muted-foreground" data-testid="risk-capital-archived-pools-excluded">
              {archivedPoolsNote}
            </div>
            <DataTable
              rows={data.pools}
              loading={poolsSlice.status === "loading"}
              empty={tableEmptyForSlice(poolsSlice.status)}
              onRowClick={(r) => navigate(`/management/governance-decisions?tab=capital&capital_id=${encodeURIComponent(r.id)}`)}
              columns={[
                { key: "name", header: t("table.name"), cell: (r) => <span className="font-medium">{r.name}</span> },
                { key: "alloc", header: t("section.holdings"), cell: (r) => <span className="text-mono text-xs">{safeFixed(r.allocated / 1_000_000, 1)}M {r.currency}</span> },
                { key: "util", header: t("table.utilization"), cell: (r) => {
                  const pct = (r.utilized / r.allocated) * 100;
                  return <span className={`text-mono text-xs ${pct > 90 ? "text-risk-critical" : pct > 75 ? "text-risk-high" : ""}`}>{safeRound(pct)}%</span>;
                }},
                { key: "budget", header: t("section.limits"), cell: (r) => <span className="text-mono text-xs">{safePct(r.riskBudget, 1)}</span> },
                { key: "risk", header: t("table.risk"), cell: (r) => <RiskBadge level={r.risk} /> },
              ]}
            />
          </TabsContent>

          <TabsContent value="strategy" className="mt-4 space-y-2">
            <div className="text-xs text-muted-foreground" data-testid="risk-strategies-drafts-excluded">
              {t("riskCenter.draftsExcluded")}
            </div>
            {strategiesSlice.status === "ready" && (includeHiddenStrategies || hiddenStrategyCount > 0) && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/20 p-3 text-sm"
                data-testid="risk-strategies-hidden-banner"
              >
                <span data-testid="risk-strategies-hidden-text">
                  {includeHiddenStrategies
                    ? t("riskCenter.showingHiddenStrategies")
                    : t("riskCenter.hiddenStrategiesWithCount", { count: hiddenStrategyCount })}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant={includeHiddenStrategies ? "default" : "outline"}
                  aria-pressed={includeHiddenStrategies}
                  data-testid="risk-strategies-toggle-hidden"
                  onClick={() => setIncludeHiddenStrategies((v) => !v)}
                >
                  {includeHiddenStrategies
                    ? t("riskCenter.hideHiddenStrategies")
                    : t("riskCenter.showHiddenStrategiesWithCount", { count: hiddenStrategyCount })}
                </Button>
              </div>
            )}
            <DataTable
              rows={[...data.strategies].sort((a, b) => RISK_WEIGHT[b.risk] - RISK_WEIGHT[a.risk])}
              loading={strategiesSlice.status === "loading"}
              empty={tableEmptyForSlice(strategiesSlice.status)}
              onRowClick={(r) => navigate(`/management/strategies/${r.id}`)}
              columns={[
                { key: "name", header: t("nav.strategies"), cell: (r) => <span className="font-medium">{r.name}</span> },
                { key: "state", header: t("table.state"), cell: (r) => <StatusBadge state={r.state} /> },
                { key: "dd", header: t("table.drawdown"), cell: (r) => <span className={`text-mono text-xs ${isDrawdownBreach(r.drawdown) ? "text-risk-critical" : ""}`}>{safePct(r.drawdown, 1)}</span> },
                { key: "sharpe", header: t("table.sharpe"), cell: (r) => <span className="text-mono text-xs">{safeFixed(r.sharpe, 2)}</span> },
                { key: "risk", header: t("table.risk"), cell: (r) => <RiskBadge level={r.risk} /> },
              ]}
            />
          </TabsContent>

          <TabsContent value="persona" className="mt-4">
            <DataTable
              rows={data.personas}
              loading={personasSlice.status === "loading"}
              empty={tableEmptyForSlice(personasSlice.status)}
              onRowClick={(r) => navigate(`/management/personas/${r.id}`)}
              columns={[
                { key: "name", header: t("nav.personas"), cell: (r) => <span className="font-medium">{r.name}</span> },
                { key: "arch", header: t("table.type"), cell: (r) => <span className="text-mono text-xs">{r.archetype}</span> },
                { key: "succ", header: t("table.winRate"), cell: (r) => <span className="text-mono text-xs">{safeRound(r.successRate * 100)}%</span> },
                { key: "routed", header: t("nav.strategies"), cell: (r) => r.routedStrategies },
                { key: "risk", header: t("table.risk"), cell: (r) => <RiskBadge level={r.risk} /> },
              ]}
            />
          </TabsContent>

          <TabsContent value="runtime" className="mt-4 space-y-2">
            {runtimesSlice.status === "ready" && (includeHiddenRuntimes || runtimeScopes.hidden > 0) && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/20 p-3 text-sm"
                data-testid="risk-runtimes-hidden-banner"
              >
                <span data-testid="risk-runtimes-hidden-text">
                  {includeHiddenRuntimes
                    ? t("riskCenter.runtime.showingHidden")
                    : t("riskCenter.runtime.hiddenWithCount", { retired: runtimeScopes.retired, test: runtimeScopes.test })}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant={includeHiddenRuntimes ? "default" : "outline"}
                  aria-pressed={includeHiddenRuntimes}
                  data-testid="risk-runtimes-toggle-hidden"
                  onClick={() => setIncludeHiddenRuntimes((v) => !v)}
                >
                  {includeHiddenRuntimes
                    ? t("riskCenter.runtime.hideHidden")
                    : t("riskCenter.runtime.showHiddenWithCount", { count: runtimeScopes.hidden })}
                </Button>
              </div>
            )}
            {surfaceNotice(runtimesSlice, "risk-runtimes-surface-notice")}
            <DataTable
              rows={visibleRuntimes}
              loading={runtimesSlice.status === "loading"}
              empty={tableEmptyForSlice(runtimesSlice)}
              onRowClick={(r) => {
                const personaId = nonEmpty(r.persona_id ?? r.personaId);
                navigate(personaId ? `/management/personas/${encodeURIComponent(personaId)}` : "/management/runtimes");
              }}
              columns={[
                { key: "name", header: t("riskCenter.runtime.col.name"), cell: (r) => {
                  const name = runtimeDisplayName(r);
                  const strategyName = nonEmpty(r.strategy_display_name ?? r.strategyDisplayName);
                  const scope = runtimeScope(r);
                  return (
                    <div className="space-y-0.5" data-testid="risk-runtime-name">
                      <div className="font-medium">
                        {name ?? t("riskCenter.runtime.unnamed")}
                        {scope !== "current" && (
                          <span className="ml-2 rounded border border-border px-1 text-[10px] uppercase text-muted-foreground">
                            {t(`riskCenter.runtime.scope.${scope}`)}
                          </span>
                        )}
                      </div>
                      {name && strategyName && strategyName !== name ? (
                        <div className="text-xs text-muted-foreground">{strategyName}</div>
                      ) : !name ? (
                        <div className="text-mono text-xs text-muted-foreground">{nonEmpty(r.runtime_id ?? r.runtimeId) ?? r.id}</div>
                      ) : null}
                    </div>
                  );
                }},
                { key: "env", header: t("table.env"), cell: (r) => <span className="text-mono text-xs uppercase">{r.env}</span> },
                { key: "status", header: t("table.state"), cell: (r) => {
                  const since = nonEmpty(r.paused_at) ?? nonEmpty(r.updatedAt);
                  return (
                    <div className="space-y-0.5">
                      <StatusBadge state={r.status} />
                      {since && (
                        <div className="text-xs text-muted-foreground" data-testid="risk-runtime-since">
                          {t("riskCenter.runtime.since", { time: safeDateTime(since) })}
                        </div>
                      )}
                    </div>
                  );
                }},
                { key: "pause", header: t("riskCenter.runtime.col.pauseReason"), cell: pauseReasonCell },
              ]}
            />
          </TabsContent>

          <TabsContent value="capability" className="mt-4 space-y-4">
            <Card className="p-3">
              <div className="text-xs uppercase tracking-wider text-muted-foreground mb-2">{t("nav.tools")}</div>
              {surfaceNotice(toolsSlice, "risk-tools-surface-notice")}
              <DataTable
                rows={[...data.tools].sort((a, b) => (RISK_WEIGHT[b.risk] ?? 0) - (RISK_WEIGHT[a.risk] ?? 0))}
                loading={toolsSlice.status === "loading"}
                empty={tableEmptyForSlice(toolsSlice)}
                onRowClick={(r) => navigate(`/management/tools/${r.id}`)}
                columns={[
                  { key: "name", header: t("table.name"), cell: (r) => (
                    <div className="space-y-0.5">
                      <div className="font-medium">{r.name}</div>
                      {nonEmpty(r.description) && <div className="text-xs text-muted-foreground">{r.description}</div>}
                    </div>
                  ) },
                  { key: "cat", header: t("table.type"), cell: (r) => (
                    <span className="text-xs">{t(`riskCenter.tool.category.${String(r.category)}`, { defaultValue: String(r.category ?? "—") })}</span>
                  ) },
                  { key: "side", header: t("riskCenter.tool.col.sideEffect"), cell: (r) => {
                    const side = nonEmpty(r.side_effect);
                    return <span className="text-xs">{side ? t(`riskCenter.tool.sideEffect.${side}`, { defaultValue: side }) : "—"}</span>;
                  } },
                  { key: "risk", header: t("table.risk"), cell: (r) => <RiskBadge level={r.risk} /> },
                  { key: "used", header: t("riskCenter.tool.col.usedBy"), cell: (r) =>
                    typeof r.usedBy === "number" && Number.isFinite(r.usedBy)
                      ? <span className="text-mono text-xs" data-testid="risk-tool-used-by">{r.usedBy}</span>
                      : <span className="text-xs text-muted-foreground" title={t("riskCenter.tool.usedByUnknown")}>—</span> },
                ]}
              />
              {toolsSlice.status === "ready" && deniedTools && (deniedTools.deny.length > 0 || deniedTools.exec) && (
                <div className="mt-3 rounded-md border border-border/70 bg-muted/20 p-3 text-sm" data-testid="risk-tools-denied">
                  <div className="mb-1 font-medium">{t("riskCenter.tool.deniedTitle")}</div>
                  <ul className="list-disc space-y-0.5 pl-5 text-xs">
                    {deniedTools.deny.map((tool) => (
                      <li key={tool} data-denied-tool={tool}>
                        {t(`riskCenter.tool.denied.${tool}`, { defaultValue: tool })}
                      </li>
                    ))}
                    {deniedTools.exec?.security === "deny" && (
                      <li data-denied-tool="exec-lock">{t("riskCenter.tool.execLocked")}</li>
                    )}
                  </ul>
                </div>
              )}
            </Card>
            <Card className="p-3">
              <div className="text-xs uppercase tracking-wider text-muted-foreground mb-2">{t("nav.mcp")}</div>
              {surfaceNotice(mcpSlice, "risk-mcp-surface-notice")}
              <DataTable
                rows={data.mcp}
                loading={mcpSlice.status === "loading"}
                empty={tableEmptyForSlice(mcpSlice)}
                onRowClick={(r) => navigate(`/management/mcp/${r.id}`)}
                columns={[
                  { key: "name", header: t("table.name"), cell: (r) => <span className="font-medium">{r.name}</span> },
                  { key: "health", header: t("table.status"), cell: (r) => <StatusBadge state={r.health} /> },
                  { key: "tc", header: t("nav.tools"), cell: (r) => r.toolCount },
                  { key: "risk", header: t("table.risk"), cell: (r) => <RiskBadge level={r.risk} /> },
                ]}
              />
            </Card>
            <Card className="p-3">
              <div className="text-xs uppercase tracking-wider text-muted-foreground mb-2">{t("nav.skills")}</div>
              {surfaceNotice(skillsSlice, "risk-skills-surface-notice")}
              <DataTable
                rows={data.skills}
                loading={skillsSlice.status === "loading"}
                empty={tableEmptyForSlice(skillsSlice)}
                onRowClick={(r) => navigate(`/management/skills/${r.id}`)}
                columns={[
                  { key: "name", header: t("table.name"), cell: (r) => (
                    <div className="space-y-0.5">
                      <div className="font-medium">{r.name}</div>
                      {nonEmpty(r.description) && <div className="text-xs text-muted-foreground">{r.description}</div>}
                    </div>
                  ) },
                  { key: "status", header: t("table.status"), cell: (r) => {
                    const status = String(r.status ?? r.state ?? "").toLowerCase();
                    if (status === "dormant") {
                      return <span className="text-xs text-muted-foreground" data-testid="risk-skill-dormant">{t("riskCenter.skill.dormant")}</span>;
                    }
                    const caller = nonEmpty(r.caller);
                    return (
                      <div className="space-y-0.5">
                        <span className="text-xs">{status === "active" ? t("riskCenter.skill.active") : status || "—"}</span>
                        {caller && <div className="text-mono text-[10px] text-muted-foreground break-all">{caller}</div>}
                      </div>
                    );
                  } },
                ]}
              />
            </Card>
          </TabsContent>

          <TabsContent value="incidents" className="mt-4 space-y-4">
            <DataTable
              rows={data.incidents.filter(isNonTerminalIncident)}
              loading={incidentsSlice.status === "loading"}
              empty={tableEmptyForSlice(incidentsSlice.status)}
              onRowClick={(r) => navigate(`/management/incidents/${r.id}`)}
              columns={[
                { key: "sev", header: t("table.severity"), cell: (r) => <RiskBadge level={r.severity} /> },
                { key: "title", header: t("table.title"), cell: (r) => <span className="font-medium">{r.title}</span> },
                { key: "status", header: t("table.status"), cell: (r) => <StatusBadge state={r.status === "resolved" ? "success" : r.status === "mitigating" ? "running" : "warning"} /> },
                { key: "opened", header: t("table.opened"), cell: (r) => <span className="text-mono text-xs text-muted-foreground">{safeDateTime(r.openedAt)}</span> },
              ]}
            />
            <DataTable
              rows={data.alerts.filter((a) => !a.acknowledged)}
              loading={alertsSlice.status === "loading"}
              empty={tableEmptyForSlice(alertsSlice.status)}
              onRowClick={() => navigate("/management/alerts")}
              columns={[
                { key: "sev", header: t("table.severity"), cell: (r) => <RiskBadge level={r.severity} /> },
                { key: "title", header: t("nav.alerts"), cell: (r) => <span>{r.title}</span> },
                { key: "src", header: t("table.source"), cell: (r) => <span className="text-mono text-xs">{r.source}</span> },
                { key: "opened", header: t("table.opened"), cell: (r) => <span className="text-mono text-xs text-muted-foreground">{safeDateTime(r.openedAt)}</span> },
                { key: "act", header: "", cell: () => <Button size="sm" variant="outline">{t("table_actions.open")}</Button> },
              ]}
            />
          </TabsContent>
        </Tabs>
      </PageBody>
    </>
  );
};

const BreachMatrix = ({
  strategiesSlice,
  poolsSlice,
  runtimesSlice,
  toolsSlice,
}: {
  strategiesSlice: DomainSlice<Strategy>;
  poolsSlice: DomainSlice<CapitalPool>;
  runtimesSlice: DomainSlice<Runtime>;
  toolsSlice: DomainSlice<Tool>;
}) => {
  const t = useT();
  const rows = [
    {
      key: "strategy",
      label: `${t("riskCenter.tab.strategy")} (${t("riskCenter.draftsExcluded")})`,
      status: strategiesSlice.status,
      counts: bucket(strategiesSlice.items.map((s) => s.risk)),
    },
    {
      key: "capital",
      label: `${t("riskCenter.tab.capital")} (${t("riskCenter.archivedPoolsExcluded")})`,
      status: poolsSlice.status,
      counts: bucket(poolsSlice.items.map((p) => p.risk)),
    },
    {
      key: "runtime",
      label: t("riskCenter.tab.runtime"),
      status: runtimesSlice.status,
      counts: bucket(
        runtimesSlice.items.map(
          (r) => (r.status === "failed" ? "critical" : r.status === "warning" ? "high" : "low") as RiskLevel,
        ),
      ),
    },
    {
      key: "tools",
      label: t("nav.tools"),
      status: toolsSlice.status,
      counts: bucket(toolsSlice.items.map((tl) => tl.risk)),
    },
  ];
  const cell = (status: SliceStatus, n: number, level: RiskLevel) => {
    if (status === "loading") {
      return <span className="text-mono text-xs text-muted-foreground">{t("common.loading")}</span>;
    }
    if (status === "error") {
      return <span className="text-mono text-xs text-status-failed">{t("status.unavailable")}</span>;
    }
    if (n === 0) return <span className="text-mono text-xs text-muted-foreground">—</span>;
    return <span className={`text-mono text-sm font-semibold ${level === "critical" ? "text-risk-critical" : level === "high" ? "text-risk-high" : level === "medium" ? "text-risk-medium" : "text-risk-low"}`}>{n}</span>;
  };
  return (
    <div className="grid grid-cols-5 gap-x-6 gap-y-2 text-sm">
      <div className="text-xs uppercase tracking-wider text-muted-foreground">{t("table.type")}</div>
      <div className="text-xs uppercase tracking-wider text-risk-low">{t("risk.low")}</div>
      <div className="text-xs uppercase tracking-wider text-risk-medium">{t("risk.medium")}</div>
      <div className="text-xs uppercase tracking-wider text-risk-high">{t("risk.high")}</div>
      <div className="text-xs uppercase tracking-wider text-risk-critical">{t("risk.critical")}</div>
      {rows.map((r) => (
        <div key={r.key} className="contents" data-testid={`breach-matrix-row-${r.key}`}>
          <div className="font-medium">{r.label}</div>
          <div>{cell(r.status, r.counts.low, "low")}</div>
          <div>{cell(r.status, r.counts.medium, "medium")}</div>
          <div>{cell(r.status, r.counts.high, "high")}</div>
          <div>{cell(r.status, r.counts.critical, "critical")}</div>
        </div>
      ))}
    </div>
  );
};

const bucket = (levels: RiskLevel[]) => {
  const acc = { low: 0, medium: 0, high: 0, critical: 0 };
  levels.forEach((l) => {
    if (l in acc) {
      acc[l as keyof typeof acc] += 1;
    }
  });
  return acc;
};

export default RiskCenter;
