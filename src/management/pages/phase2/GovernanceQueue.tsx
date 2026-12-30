import { bffV1 } from "@/lib/bff-v1";
// Governance Queue — Spec Part 3 §9.6.
// Phase 17 — adds batch approve/reject + per-row stage progress preview.
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import i18n from "@/i18n";
import { PageBody, PageHeader } from "@/platform/components/PageHeader";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/platform/components/DataTable";
import { RiskBadge } from "@/platform/components/RiskBadge";
import { StatusBadge } from "@/platform/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { bffWrites } from "@/lib/bff-v1/writes";
import { commandBatchReceiptDescription } from "@/lib/bff-v1/commandReceipt";
import type { ApprovalRequest } from "@/lib/bff-v1";
import { useT } from "@/platform/hooks";
import { SlaCountdown } from "@/platform/components/SlaCountdown";
import { HighRiskConfirm } from "@/platform/components/HighRiskConfirm";
import { toast } from "sonner";
import { BffError } from "@/lib/bff-v1/errors";
import { safeDateTime } from "@/lib/utils";
import { sectionReadFailure, type SectionReadState } from "@/lib/bff-v1/permissionState";
import { sectionReadFallback } from "@/platform/components/NoPermissionState";

export const GovernanceQueuePage = () => {
  const t = useT();
  const isZh = i18n.language === "zh-TW";
  const nav = useNavigate();
  const [rows, setRows] = useState<ApprovalRequest[]>([]);
  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchDecision, setBatchDecision] = useState<"approve" | "reject" | null>(null);

  const [listRead, setListRead] = useState<SectionReadState>({ status: "idle" });
  // A typed no-permission 403 renders a no-permission queue; other failures an error.
  const reload = () => bffV1.approvals.list().then(
    (next) => { setRows(next); setListRead({ status: "ok" }); },
    (err) => { setListRead(sectionReadFailure(err)); throw err; },
  );
  useEffect(() => { reload().catch(() => {}); }, []);

  const filtered = useMemo(
    () => filter === "all" ? rows : rows.filter((r) => r.state === "pending"),
    [rows, filter],
  );

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const selectedIds = useMemo(
    () => Array.from(selected).filter((id) => filtered.some((r) => r.id === id && r.state === "pending")),
    [selected, filtered],
  );

  type BatchItem = { id: string; version?: number };
  const submitBatch = async (decision: "approve" | "reject", memo: string, items: BatchItem[]) => {
    // Sequential per-item votes. `items` is the immutable attempt: each id carries the version
    // displayed when the user chose it, so a retry of an item whose outcome is unknown
    // (non-409 failure) re-sends the same decision/memo/version (=> same Idempotency-Key).
    const results: Awaited<ReturnType<typeof bffWrites.decideApproval>>[] = [];
    const failed: BatchItem[] = [];
    const failures: string[] = [];
    const conflicts: string[] = [];
    for (const item of items) {
      try {
        results.push(await bffWrites.decideApproval(item.id, decision, memo, { expectedVersion: item.version }));
      } catch (err) {
        if (err instanceof BffError && err.status === 409) {
          conflicts.push(item.id);
        } else {
          failed.push(item);
          failures.push(`${item.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    setSelected(new Set(failed.map((i) => i.id)));
    const fresh = await reload().then(() => true, () => false);
    if (results.length > 0) {
      toast.success(t("governance.batch.submitted", { defaultValue: "{{n}} vote(s) submitted; final state follows the owner", n: results.length }), {
        description: commandBatchReceiptDescription(results),
      });
    }
    if (conflicts.length > 0) {
      toast.error(t("governance.conflict", { defaultValue: "Approval changed on the owner; review the refreshed state and decide again." }), { description: conflicts.join("\n") });
    }
    if (!fresh) {
      toast.warning(t("governance.readbackFailed", { defaultValue: "Vote submitted, but the owner state could not be read back. Reload to confirm." }));
    }
    if (failed.length > 0) {
      toast.error(t("toast.failed", { defaultValue: "Action failed" }), {
        description: failures.join("\n"),
        action: { label: t("actions.retry", { defaultValue: "Retry" }), onClick: () => void submitBatch(decision, memo, failed) },
      });
    }
  };

  return (
    <>
      <PageHeader
        title={t("nav.governance")}
        subtitle={t("governance.queueSubtitle")}
        actions={
          <div className="flex items-center gap-2">
            {selectedIds.length > 0 && (
              <>
                <span className="text-xs text-muted-foreground">
                  {t("governance.batch.selected", { defaultValue: "{{n}} selected", n: selectedIds.length })}
                </span>
                <Button size="sm" onClick={() => setBatchDecision("approve")}>
                  {t("governance.batch.approve", { defaultValue: "Batch approve" })}
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setBatchDecision("reject")}>
                  {t("governance.batch.reject", { defaultValue: "Batch reject" })}
                </Button>
              </>
            )}
            <div className="flex gap-1">
              <Button size="sm" variant={filter === "pending" ? "default" : "outline"} onClick={() => setFilter("pending")}>{t("filter.pending")}</Button>
              <Button size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>{t("filter.all")}</Button>
            </div>
          </div>
        }
      />
      <PageBody>
        <p className="text-sm text-muted-foreground">
          {isZh ? "此佇列與" : "This queue and the "}
          <Link to="/management/approvals" className="font-medium text-primary underline underline-offset-4">
            {isZh ? "主要審批收件匣" : "primary approval inbox"}
          </Link>
          {isZh ? "都從 " : " both read from "}
          <code>/bff/approvals</code>{isZh ? " 讀取。" : "."}
        </p>
        {sectionReadFallback(listRead) ?? <Card>
          <DataTable
            rows={filtered}
            onRowClick={(r) => nav(`/management/governance/${r.id}`)}
            columns={[
              {
                key: "sel",
                header: "",
                minWidth: 40,
                cell: (r) => (
                  <div onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      checked={selected.has(r.id)}
                      disabled={r.state !== "pending"}
                      onCheckedChange={() => toggle(r.id)}
                      aria-label={`select ${r.id}`}
                    />
                  </div>
                ),
              },
              { key: "kind", minWidth: 100, header: t("table.kind"), cell: (r) => <span className="text-mono text-xs break-all">{r.kind}</span> },
              { key: "subject", minWidth: 200, header: t("table.subject"), cell: (r) => <div className="font-medium [overflow-wrap:anywhere]">{r.subject}</div> },
              { key: "req", minWidth: 120, header: t("table.requester"), cell: (r) => <span className="text-mono text-xs break-all">{r.requester}</span> },
              { key: "risk", minWidth: 80, header: t("table.risk"), cell: (r) => <RiskBadge level={r.riskLevel} /> },
              { key: "state", minWidth: 100, header: t("table.state"), cell: (r) => <StatusBadge state={r.state} /> },
              { key: "stages", minWidth: 180, header: t("section.approvalStages"), cell: (r) => {
                const list = r.stages ?? (r.requiresStages ?? []).map((n) => ({ name: n, state: "pending" as const, slaHours: 0 }));
                return (
                  <div className="flex flex-wrap gap-1">
                    {list.map((s, i) => (
                      <span
                        key={`${s.name}-${i}`}
                        className={
                          "text-mono text-[10px] px-1.5 py-0.5 rounded border " +
                          (s.state === "approved" ? "bg-status-success/15 text-status-success border-status-success/40"
                            : s.state === "rejected" ? "bg-status-error/15 text-status-error border-status-error/40"
                            : s.state === "pending" ? "bg-muted text-foreground border-border"
                            : "bg-muted text-muted-foreground border-border")
                        }
                      >
                        {s.name}
                      </span>
                    ))}
                  </div>
                );
              }},
              { key: "sla", minWidth: 120, header: t("approval.sla.label", { defaultValue: "SLA" }), cell: (r) => {
                const cur = r.stages?.find((s) => s.state === "pending");
                if (!cur) return <span className="text-mono text-xs text-muted-foreground">—</span>;
                return <SlaCountdown startedAt={cur.startedAt} slaHours={cur.slaHours} escalated={cur.escalated} />;
              }},
              { key: "created", minWidth: 140, header: t("table.created"), cell: (r) => <span className="text-mono text-xs text-muted-foreground">{safeDateTime(r.createdAt)}</span> },
            ]}
          />
        </Card>}

        <HighRiskConfirm
          open={batchDecision !== null}
          onOpenChange={(o) => !o && setBatchDecision(null)}
          operation={batchDecision ? `governance.batch.${batchDecision}` : undefined}
          target={{ type: "Approval", id: "batch", name: `${selectedIds.length} request(s)` }}
          currentState="pending"
          risk={selectedIds.some((id) => rows.find((r) => r.id === id)?.riskLevel === "critical") ? "critical" : "high"}
          destructive={batchDecision === "reject"}
          onConfirm={(memo) => batchDecision
            ? submitBatch(batchDecision, memo, selectedIds.map((id) => ({ id, version: rows.find((r) => r.id === id)?.version })))
            : undefined}
        />
      </PageBody>
    </>
  );
};
