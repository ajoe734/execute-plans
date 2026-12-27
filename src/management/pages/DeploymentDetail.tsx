import { useEffect, useState } from "react";
import { sectionReadFailure, type SectionReadState } from "@/lib/bff-v1/permissionState";
import { sectionReadBadge, sectionReadFallback } from "@/platform/components/NoPermissionState";
import { safeDateTime, safePercent } from "@/lib/utils";
import { useLocation, useParams, useNavigate } from "react-router-dom";
import { tradeJourneyHref } from "@/management/navigation/tradeJourneyLinks";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Rocket, Undo2, TrendingDown, CalendarClock, Inbox, AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { PageBody, PageHeader } from "@/platform/components/PageHeader";
import { bffV1, runActionSafe } from "@/lib/bff-v1";
import { useLiveDetail } from "@/lib/bff-v1/useLiveDetail";
import { useT } from "@/platform/hooks";
import type { ApprovalRequest, AuditEvent, Deployment, Runtime } from "@/lib/bff-v1";
import { ObjectDetailLayout, Section, Field } from "./ObjectDetailLayout";
import { StatCard } from "@/platform/components/StatCard";
import { HighRiskConfirm } from "@/platform/components/HighRiskConfirm";
import { DataTable } from "@/platform/components/DataTable";
import { AuditTimeline } from "@/platform/components/AuditTimeline";
import { StatusBadge } from "@/platform/components/StatusBadge";
import { RiskBadge } from "@/platform/components/RiskBadge";
import { DeploymentStagesPanel } from "@/management/components/detail/DeploymentStagesPanel";
import { extractDegradation, extractSurfaceMessage } from "@/lib/bff-v1/degradation";
import type { DeploymentDiff, RollbackReview } from "@/lib/bff-v1/deployments";

const targetTone = (t: Deployment["target"]) =>
  t === "live" ? "danger" : t === "paper" ? "warning" : "default";

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const display = (value: unknown): string =>
  value === null || value === undefined || value === "" ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);

const deploymentRuntimeId = (d: Deployment): string | undefined => {
  const raw = d as unknown as Record<string, unknown>;
  const id = asObject(asObject(raw.stage_truth)?.binding)?.runtime_id
    ?? asObject(asObject(raw.metadata)?.runtime_lifecycle)?.runtime_id;
  return typeof id === "string" && id ? id : undefined;
};

/** One read keyed by id; a changed id never shows the previous id's answer. */
function useInspectionRead<T>(id: string | undefined, read: (id: string) => Promise<T>) {
  const [result, setResult] = useState<{ id?: string; data?: T; state: SectionReadState }>({ state: { status: "idle" } });
  useEffect(() => {
    if (!id) return;
    let active = true;
    setResult({ id, state: { status: "idle" } });
    read(id).then(
      (data) => { if (active) setResult({ id, data, state: { status: "ok" } }); },
      (err) => { if (active) setResult({ id, state: sectionReadFailure(err) }); },
    );
    return () => { active = false; };
  }, [id, read]);
  return result.id === id ? result : { state: { status: "idle" } as SectionReadState, data: undefined };
}

const readDiff = (planId: string) => bffV1.deployments.diff(planId);
const readRollbackReview = (rollbackId: string) => bffV1.deployments.rollbackReview(rollbackId);
const readRollbackIds = (runtimeId: string) => bffV1.deployments.runtimeRollbackIds(runtimeId);

const Warning = ({ testId, children }: { testId: string; children: React.ReactNode }) => (
  <div role="alert" data-testid={testId} className="flex items-start gap-2 rounded border border-status-failed/40 bg-status-failed/5 p-3 text-sm">
    <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-status-failed" aria-hidden />
    <div>{children}</div>
  </div>
);

/** Approval is blocked unless meta.surfaces is present and reports no degraded/unavailable surface. */
const surfaceHealth = (meta: unknown) => {
  const hasSurfaces = Object.keys(asObject(asObject(meta)?.surfaces) ?? {}).length > 0;
  return { blocked: !hasSurfaces || extractDegradation(meta).degraded, message: extractSurfaceMessage(meta) };
};

/** Backend allowedActions as received, plus a navigation-only CTA to the approvals queue. */
const AuthorityPanel = ({ actions, approvalAction, blocked }: { actions?: Record<string, unknown>; approvalAction: string; blocked: boolean }) => {
  const t = useT();
  const navigate = useNavigate();
  return (
    <Section title={t("deployment.inspection.allowedActions")}>
      {Object.keys(actions ?? {}).length === 0
        ? <div className="text-sm text-muted-foreground">{t("deployment.inspection.noAllowedActions")}</div>
        : (
          <ul className="space-y-1 text-sm">
            {Object.entries(actions ?? {}).map(([name, value]) => (
              <li key={name} className="flex justify-between gap-4">
                <span className="text-mono text-xs">{name}</span>
                <span>{value === true ? t("deployment.inspection.allowed") : t("deployment.inspection.notAllowed")}</span>
              </li>
            ))}
          </ul>
        )}
      <Button size="sm" disabled={blocked || actions?.[approvalAction] !== true} onClick={() => navigate("/management/approvals")}>
        {t("deployment.inspection.openApprovals")}
      </Button>
      <div className="text-xs text-muted-foreground">{t("deployment.inspection.readOnly")}</div>
    </Section>
  );
};

const DeploymentDiffView = ({ planId }: { planId: string }) => {
  const t = useT();
  const { data, state } = useInspectionRead<DeploymentDiff>(planId, readDiff);
  const fallback = sectionReadFallback(state);
  if (fallback) return fallback;
  if (!data) return <div className="text-sm text-muted-foreground">{t("common.loading")}</div>;
  const health = surfaceHealth(data.meta);
  const changes = data.changes ?? [];
  // PKT-007: an unavailable diff surface replaces the diff with a message.
  const unavailable = asObject(asObject(data.meta?.surfaces)?.deployment_diff)?.status === "unavailable";
  return (
    <div className="space-y-4">
      {health.blocked && (
        <Warning testId="deployment-diff-degraded">
          {t("deployment.inspection.degraded")}{health.message ? ` ${health.message}` : ""}
        </Warning>
      )}
      <Section title={t("deployment.diff.title")}>
        {unavailable ? <div className="text-sm" data-testid="deployment-diff-unavailable">{t("deployment.diff.unavailable")}</div> : <>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          <Field label={t("deployment.diff.previousPlan")} value={display(data.previous_plan_id)} mono />
          <Field label={t("deployment.diff.totalChanges")} value={display(data.change_summary?.total_changes)} />
        </div>
        {data.first_deployment && <div className="text-sm">{t("deployment.diff.firstDeployment")}</div>}
        <DataTable rows={changes.map((change, index) => ({ ...change, id: `${index}-${change.field_path}` }))} columns={[
          { key: "field", header: t("deployment.diff.field"), cell: (c) => <span className="text-mono text-xs">{display(c.field_path)}</span> },
          { key: "previous", header: t("deployment.diff.previousValue"), cell: (c) => <span className="text-mono text-xs break-all">{display(c.previous_value)}</span> },
          { key: "current", header: t("deployment.diff.currentValue"), cell: (c) => <span className="text-mono text-xs break-all">{display(c.current_value)}</span> },
          { key: "category", header: t("deployment.diff.category"), cell: (c) => display(c.change_category) },
          { key: "risk", header: t("table.risk"), cell: (c) => display(c.risk_tier) },
          { key: "reason", header: t("deployment.diff.reason"), cell: (c) => <span className="text-xs">{display(c.change_reason)}</span> },
        ]} empty={health.blocked ? t("deployment.diff.changesUnknown") : t("deployment.diff.noChanges")} />
        </>}
      </Section>
      <AuthorityPanel actions={data.allowedActions} approvalAction="canProceedToApproval" blocked={health.blocked} />
    </div>
  );
};

const RollbackReviewDetails = ({ rollbackId }: { rollbackId: string }) => {
  const t = useT();
  const { data, state } = useInspectionRead<RollbackReview>(rollbackId, readRollbackReview);
  const fallback = sectionReadFallback(state);
  if (fallback) return fallback;
  if (!data) return <div className="text-sm text-muted-foreground">{t("common.loading")}</div>;
  const health = surfaceHealth(data.meta);
  const impact = data.position_impact ?? [];
  const positionSurface = asObject(asObject(data.meta?.surfaces)?.position_data)?.status;
  const positionsDegraded = positionSurface === "degraded" || positionSurface === "unavailable";
  const stalePositions = positionsDegraded || impact.some((row) => row.position_data_stale === true);
  // PKT-008: a row without a current summary shows the stale-data message instead.
  const rowStale = (row: Record<string, unknown>) =>
    row.position_data_stale === true || (positionsDegraded && !row.position_impact_summary);
  return (
    <div className="space-y-4">
      {health.blocked && (
        <Warning testId="rollback-review-degraded">
          {t("deployment.inspection.degraded")}{health.message ? ` ${health.message}` : ""}
        </Warning>
      )}
      {stalePositions && <Warning testId="rollback-review-stale-positions">{t("deployment.rollbackReview.stalePositions")}</Warning>}
      <Section title={t("deployment.rollbackReview.title")}>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          <Field label={t("deployment.rollbackReview.rollbackId")} value={data.rollback_id} mono />
          <Field label={t("deployment.rollbackReview.targetPlan")} value={display(data.target_plan_id)} mono />
          <Field label={t("table.target")} value={display(data.target_stage)} />
          <Field label={t("deployment.rollbackReview.requestedBy")} value={display(data.requested_by)} />
          <Field label={t("deployment.rollbackReview.requestedAt")} value={data.requested_at ? safeDateTime(data.requested_at) : "—"} />
          <Field label={t("deployment.rollbackReview.scope")} value={display(data.rollback_scope)} />
        </div>
        <Field label={t("deployment.rollbackReview.triggerReason")} value={display(data.trigger_reason)} />
        <Field label={t("deployment.rollbackReview.evidence")} value={<span className="break-all">{display(data.trigger_evidence)}</span>} mono />
        <Field label={t("deployment.rollbackReview.affectedBindings")} value={
          (data.affected_bindings ?? []).map((row) => display(row.binding_id)).join(", ") || "—"
        } mono />
      </Section>
      <Section title={t("deployment.rollbackReview.positionImpact")}>
        <DataTable rows={impact.map((row, index) => ({ ...row, id: `${index}` }))} columns={[
          { key: "target", header: t("deployment.rollbackReview.positionTarget"), cell: (r: Record<string, unknown>) => <span className="text-mono text-xs">{display(r.binding_id ?? r.instrument_id)}</span> },
          { key: "summary", header: t("deployment.rollbackReview.impact"), cell: (r: Record<string, unknown>) => <span className="text-xs">{rowStale(r) ? t("deployment.rollbackReview.staleSummary") : display(r.position_impact_summary)}</span> },
          { key: "stale", header: t("deployment.rollbackReview.freshness"), cell: (r: Record<string, unknown>) => rowStale(r) ? t("deployment.rollbackReview.stale") : positionsDegraded ? t("deployment.rollbackReview.unverified") : "—" },
        ]} empty={t("empty.none")} />
      </Section>
      <AuthorityPanel actions={data.allowedActions} approvalAction="canApproveRollback" blocked={health.blocked || stalePositions} />
    </div>
  );
};

const RollbackReviewView = ({ runtimeId, initialRollbackId }: { runtimeId?: string; initialRollbackId: string }) => {
  const t = useT();
  const { data: rollbackIds, state } = useInspectionRead<string[]>(runtimeId, readRollbackIds);
  const [draft, setDraft] = useState(initialRollbackId);
  const [selected, setSelected] = useState(initialRollbackId);
  return (
    <div className="space-y-4">
      <Section title={t("deployment.rollbackReview.select")}>
        {sectionReadFallback(state)}
        {rollbackIds && rollbackIds.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {rollbackIds.map((rollbackId) => (
              <Button key={rollbackId} size="sm" variant={rollbackId === selected ? "default" : "outline"} onClick={() => { setDraft(rollbackId); setSelected(rollbackId); }}>
                {rollbackId}
              </Button>
            ))}
          </div>
        )}
        {(!runtimeId || rollbackIds?.length === 0) && (
          <div className="text-sm text-muted-foreground">{t("deployment.rollbackReview.noRecords")}</div>
        )}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSelected(draft.trim()); }}>
          <Input aria-label={t("deployment.rollbackReview.rollbackId")} placeholder={t("deployment.rollbackReview.rollbackId")} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <Button type="submit" size="sm" variant="outline" disabled={!draft.trim()}>{t("deployment.rollbackReview.view")}</Button>
        </form>
      </Section>
      {selected && <RollbackReviewDetails rollbackId={selected} />}
    </div>
  );
};

export const DeploymentDetail = () => {
  const { id } = useParams();
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: d, setData: setD, loading, isError, error } = useLiveDetail<Deployment>(
    id,
    (entityId) => bffV1.deployments.get(entityId),
    { kinds: ["deployments"] },
  );
  const [runtimes, setRuntimes] = useState<Runtime[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [approvalsRead, setApprovalsRead] = useState<SectionReadState>({ status: "idle" });
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [rollbackOpen, setRollbackOpen] = useState(false);
  const [reduceOpen, setReduceOpen] = useState(false);
  const [newPct, setNewPct] = useState(50);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleAt, setScheduleAt] = useState<string>(() => new Date(Date.now() + 86400_000).toISOString().slice(0, 16));

  useEffect(() => {
    if (!id) return;
    bffV1.runtimes.list().then(setRuntimes).catch(() => {});
    bffV1.audit.list().then((a) => setAudit(a.filter((x) => x.target === id || x.action?.startsWith("deployment.")))).catch(() => {});
  }, [id]);
  // Approvals belong to a loaded deployment: a not-found id issues no approvals
  // read. A typed no-permission 403 renders a no-permission section.
  const loadedId = d ? id : undefined;
  useEffect(() => {
    if (!loadedId) return;
    let active = true;
    setApprovalsRead({ status: "idle" });
    bffV1.approvals.list().then((rows) => { if (active) { setApprovals(rows); setApprovalsRead({ status: "ok" }); } },
      (err) => { if (active) { setApprovals([]); setApprovalsRead(sectionReadFailure(err)); } });
    return () => { active = false; };
  }, [loadedId]);
  if (loading) return <div className="p-6 text-muted-foreground">{t("common.loading")}</div>;
  if (!d) {
    return (
      <>
        <PageHeader title={t("nav.deployments", { defaultValue: "Deployments" })} />
        <PageBody>
          <EmptyState
            icon={isError ? <AlertTriangle className="h-8 w-8 text-status-failed" /> : <Inbox className="h-8 w-8 text-muted-foreground" />}
            title={
              isError
                ? t("detail.loadState.errorTitle", { entity: "Deployment", defaultValue: "Could Not Load Deployment" })
                : t("deployment.detail.notFoundTitle", { defaultValue: "Deployment Not Found" })
            }
            description={
              isError
                ? t("detail.loadState.errorDescription", {
                  entity: "Deployment",
                  id: id ?? "",
                  error: error ?? "unknown error",
                  defaultValue: `Failed to load Deployment detail for ID ${id ?? ""}: ${error ?? "unknown error"}`,
                })
                : t("deployment.detail.notFoundDescription", { id: id ?? "", defaultValue: `Deployment detail for ID ${id} is not available in the live contract.` })
            }
            cta={{ label: t("actions.back", { defaultValue: "Back to Deployments" }), onClick: () => navigate("/management/deployments") }}
          />
        </PageBody>
      </>
    );
  }

  const isLive = d.target === "live";
  const linkedRollbackId = new URLSearchParams(location.search).get("rollback")?.trim() ?? "";

  return (
    <>
      <ObjectDetailLayout
        // Each navigation remounts, so tab and selected rollback follow the URL.
        key={`${d.id}:${location.key}`}
        object={d}
        defaultTab={linkedRollbackId ? "rollbackReview" : undefined}
        subtitle={`${(d.target ?? "").toUpperCase()} · ${d.version ?? ""}`}
        actions={
          <>
            {!isLive && (
              <Button size="sm" onClick={() => setPromoteOpen(true)}>
                <Rocket className="h-4 w-4 mr-1" />{t("actions.promoteLive")}
              </Button>
            )}
            {isLive && (
              <Button size="sm" variant="outline" onClick={() => setReduceOpen(true)}>
                <TrendingDown className="h-4 w-4 mr-1" />{t("deployment.reduceAllocation.action")}
              </Button>
            )}
            {!isLive && (
              <Button size="sm" variant="outline" onClick={() => setScheduleOpen(true)}>
                <CalendarClock className="h-4 w-4 mr-1" />{t("deployment.schedule.action")}
              </Button>
            )}
            {d.rollbackAvailable && (
              <Button size="sm" variant="outline" onClick={() => setRollbackOpen(true)}>
                <Undo2 className="h-4 w-4 mr-1" />{t("actions.rollback")}
              </Button>
            )}
          </>
        }
        tabs={[
          {
            value: "overview", label: t("section.overview"),
            content: (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <StatCard label={t("table.target")} value={(d.target ?? "—").toUpperCase()} tone={targetTone(d.target)} />
                  <StatCard label={t("table.version")} value={d.version} />
                  <StatCard label="Previous" value={d.previousVersion ?? "—"} />
                  <StatCard label="Promoted" value={d.promotedAt ? safeDateTime(d.promotedAt) : "—"} />
                </div>
                <Section title={t("detail.section.linkedObjects")}>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <Field label="Strategy" value={
                      d.strategyId
                        ? <button className="text-accent hover:underline text-mono" onClick={() => navigate(`/management/strategies/${d.strategyId}`)}>{d.strategyId}</button>
                        : "—"
                    } />
                    <Field label="Artifact" value={
                      <button className="text-accent hover:underline text-mono" onClick={() => navigate(`/management/artifacts/${d.artifactId}`)}>{d.artifactId}</button>
                    } />
                    <Field label={t("table.owner")} value={d.owner} mono />
                    <Field label={t("nav.tradeJourneys", { defaultValue: "Trade Journeys" })} value={
                      d.strategyId
                        ? <button aria-label={`${d.id} trade journeys`} className="text-accent hover:underline text-mono" onClick={() => navigate(tradeJourneyHref(location, { strategyId: d.strategyId }, `Deployment ${d.id}`))}>{t("detail.tradeJourneys.viewTradeJourneys", { defaultValue: "View Trade Journeys" })}</button>
                        : "—"
                    } />
                  </div>
                </Section>
              </>
            ),
          },
          { value: "stages", label: t("deployment.tab.stages"), content: <DeploymentStagesPanel deployment={d} /> },
          { value: "diff", label: t("deployment.tab.diff"), content: <DeploymentDiffView planId={d.id} /> },
          { value: "rollbackReview", label: t("deployment.tab.rollbackReview"), content: <RollbackReviewView runtimeId={deploymentRuntimeId(d)} initialRollbackId={linkedRollbackId} /> },
          { value: "runtime", label: t("nav.runtimes"), content: (() => {
            const filtered = runtimes.filter((r) => r.env === d.target && r.kind === "executor");
            return (
              <DataTable rows={filtered} columns={[
                { key: "name", header: t("table.name"), cell: (r) => <div className="font-medium text-mono text-xs">{r.name}</div> },
                { key: "status", header: t("table.status"), cell: (r) => <StatusBadge state={r.status} /> },
                { key: "cpu", header: "CPU", cell: (r) => <span className="text-mono text-xs">{safePercent(r.cpu, 0)}</span> },
                { key: "mem", header: "MEM", cell: (r) => <span className="text-mono text-xs">{safePercent(r.memory, 0)}</span> },
                { key: "p95", header: "p95", cell: (r) => <span className="text-mono text-xs">{typeof r.latencyP95Ms === "number" ? `${r.latencyP95Ms}ms` : "—"}</span> },
                { key: "uptime", header: "Uptime", cell: (r) => <span className="text-mono text-xs">{typeof r.uptimePct === "number" ? `${r.uptimePct}%` : "—"}</span> },
              ]} empty={t("empty.noResults")} />
            );
          })() },
          { value: "approvals", label: t("nav.approvals"), badge: sectionReadBadge(approvalsRead), content: sectionReadFallback(approvalsRead) ?? (() => {
            // Live approval rows may omit subject/kind; guard so a real payload
            // doesn't crash the deployment detail page.
            const filtered = approvals.filter(
              (a) => (a.subject ?? "").includes(d.version ?? "") || (a.kind ?? "").includes("deploy"),
            );
            return (
              <DataTable rows={filtered} columns={[
                { key: "kind", header: t("table.kind"), cell: (r) => <span className="text-mono text-xs">{r.kind}</span> },
                { key: "subject", header: t("table.subject"), cell: (r) => <div className="font-medium">{r.subject}</div> },
                { key: "risk", header: t("table.risk"), cell: (r) => <RiskBadge level={r.riskLevel} /> },
                { key: "state", header: t("table.state"), cell: (r) => <StatusBadge state={r.state} /> },
              ]} empty={t("empty.none")} />
            );
          })() },
          { value: "audit", label: t("nav.audit"), content: <AuditTimeline entries={audit} /> },
        ]}
      />

      <HighRiskConfirm
        open={promoteOpen}
        onOpenChange={setPromoteOpen}
        title={`Promote to Live — ${d.name}`}
        description={t("detail.confirm.promoteLive")}
        confirmToken="PROMOTE"
        destructive
        onConfirm={async (memo) => {
          await runActionSafe({ kind: "Deployment", id: d.id, action: "promote_live", newState: "deployed", memo }, { successTitle: "Promotion request submitted" });
        }}
      />
      <HighRiskConfirm
        open={rollbackOpen}
        onOpenChange={setRollbackOpen}
        title={`Rollback — ${d.name}`}
        description={`Rolls back to version ${d.previousVersion ?? "previous"}. Live orders will continue to flow through the previous artifact.`}
        confirmToken="ROLLBACK"
        destructive
        onConfirm={async (memo) => {
          await runActionSafe({ kind: "Deployment", id: d.id, action: "rollback", memo }, { successTitle: "Rollback executed" });
        }}
      />

      <Dialog open={reduceOpen} onOpenChange={setReduceOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deployment.reduceAllocation.title", { name: d.name })}</DialogTitle>
            <DialogDescription>{t("deployment.reduceAllocation.desc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">{t("deployment.reduceAllocation.current")}</span>
              <span className="text-mono">{((d as Deployment & { allocationPct?: number }).allocationPct ?? 100)}%</span>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{t("deployment.reduceAllocation.target")}</span>
                <span className="text-mono font-semibold">{newPct}%</span>
              </div>
              <Slider value={[newPct]} onValueChange={(v) => setNewPct(v[0])} min={0} max={100} step={5} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReduceOpen(false)}>{t("actions.cancel")}</Button>
            <Button onClick={async () => {
              const receipt = await runActionSafe({
                kind: "Deployment",
                id: d.id,
                action: "reduce_allocation",
                memo: `manual reduce -> ${newPct}%`,
              }, {
                successTitle: t("deployment.reduceAllocation.queued", { pct: newPct }),
              });
              if (!receipt.ok) return;
              setReduceOpen(false);
              const fresh = await bffV1.deployments.get(d.id);
              if (fresh) setD(fresh);
            }}>{t("actions.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deployment.schedule.title", { name: d.name })}</DialogTitle>
            <DialogDescription>{t("deployment.schedule.desc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <label className="text-xs text-muted-foreground">{t("deployment.schedule.when")}</label>
            <Input type="datetime-local" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setScheduleOpen(false)}>{t("actions.cancel")}</Button>
            <Button onClick={async () => {
              const when = new Date(scheduleAt).toISOString();
              const receipt = await runActionSafe({
                kind: "Deployment",
                id: d.id,
                action: "schedule",
                memo: `scheduled for ${when}`,
              }, {
                successTitle: t("deployment.schedule.toast", { when: safeDateTime(scheduleAt) }),
              });
              if (!receipt.ok) return;
              setScheduleOpen(false);
            }}>{t("actions.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
