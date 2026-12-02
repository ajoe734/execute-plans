import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { bffV1 } from "@/lib/bff-v1";
import { useLiveDetail } from "@/lib/bff-v1/useLiveDetail";
import type { AuditEvent, Tool } from "@/lib/bff-v1";
import { useT } from "@/platform/hooks";
import { ObjectDetailLayout, Section, Field } from "./ObjectDetailLayout";
import { AuditTimeline } from "@/platform/components/AuditTimeline";
import { StatusBadge } from "@/platform/components/StatusBadge";
import { RiskBadge } from "@/platform/components/RiskBadge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertTriangle } from "lucide-react";
import { ToolSandboxPanel } from "@/management/components/detail/ToolSchemaPanel";
import { ActivityMonitor } from "@/management/components/detail/ActivityMonitor";
import { CapabilityDetailEmptyState } from "@/management/components/CapabilityDetailEmptyState";
import { formatToolCategory, formatToolSideEffect } from "./CapabilitiesLists";

const hasText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export const ToolDetail = () => {
  const { id } = useParams();
  const t = useT();
  const { data: tool, loading, isError, error } = useLiveDetail<Tool>(
    id,
    (entityId) => bffV1.tools.get(entityId),
    { kinds: ["tools"] },
  );
  const [audit, setAudit] = useState<AuditEvent[]>([]);

  useEffect(() => {
    if (!id) return;
    bffV1.audit.list().then((a) => setAudit(a.filter((x) => x.target === id || x.action?.startsWith("tool.")))).catch(() => {});
  }, [id]);

  if (loading) return <div className="p-6 text-muted-foreground">{t("common.loading")}</div>;
  if (!tool) {
    if (isError) {
      return (
        <div className="p-6">
          <EmptyState
            icon={<AlertTriangle className="h-8 w-8 text-status-failed" />}
            title={t("detail.loadState.errorTitle", { entity: "Tool", defaultValue: "Could Not Load Tool" })}
            description={t("detail.loadState.errorDescription", {
              entity: "Tool",
              id: id ?? "",
              error: error ?? "unknown error",
              defaultValue: `Failed to load Tool detail for ID ${id ?? ""}: ${error ?? "unknown error"}`,
            })}
          />
        </div>
      );
    }
    return <CapabilityDetailEmptyState kind="tool" id={id} />;
  }

  const rawStatus = (tool.status ?? tool.state)?.trim();
  const isDormant = rawStatus?.toLowerCase() === "dormant";
  const categoryLabel = formatToolCategory(tool.category, t);
  const sideEffectLabel = formatToolSideEffect(tool.side_effect, t);
  const subtitleParts = [categoryLabel, sideEffectLabel].filter((part) => part !== "—");
  const subtitle = subtitleParts.length > 0 ? subtitleParts.join(" · ") : undefined;

  const actions = (
    <Button size="sm" variant="outline" asChild>
      <Link to="/management/capabilities/tools">
        {t("nav.tools", { defaultValue: "Tools" })}
      </Link>
    </Button>
  );

  return (
    <ObjectDetailLayout
      object={tool}
      state={rawStatus}
      subtitle={subtitle}
      headerOmit={{
        state: !hasText(rawStatus) || isDormant,
        risk: !hasText(tool.risk),
        owner: true,
        updated: true,
      }}
      actions={actions}
      tabs={[
        {
          value: "overview",
          label: t("section.overview"),
          content: (
            <>
              <Section title={t("table.description")}>
                <p className="text-sm leading-relaxed">{tool.description?.trim() || "—"}</p>
              </Section>
              <Section title={t("section.metadata")}>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  <Field label={t("table.category")} value={categoryLabel} />
                  <Field label={t("riskCenter.tool.col.sideEffect")} value={sideEffectLabel} />
                  <Field label={t("table.risk")} value={hasText(tool.risk) ? <RiskBadge level={tool.risk} /> : "—"} />
                  <Field
                    label={t("table.state")}
                    value={
                      !hasText(rawStatus)
                        ? "—"
                        : isDormant
                          ? t("riskCenter.skill.dormant")
                          : <StatusBadge state={rawStatus} />
                    }
                  />
                  <Field
                    label={t("riskCenter.tool.col.usedBy")}
                    value={typeof tool.usedBy === "number" && Number.isFinite(tool.usedBy) ? tool.usedBy : "—"}
                    mono
                  />
                  <Field label={t("detail.field.toolId", { defaultValue: "Tool ID" })} value={tool.id} mono />
                </div>
              </Section>
            </>
          ),
        },
        { value: "sandbox", label: t("tool.tab.sandbox"), content: <ToolSandboxPanel tool={tool} /> },
        { value: "activity", label: t("tool.tab.activity"), content: <ActivityMonitor scope={tool.id} /> },
        { value: "audit", label: t("nav.audit"), content: <AuditTimeline entries={audit} /> },
      ]}
    />
  );
};
