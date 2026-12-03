import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { bffV1 } from "@/lib/bff-v1";
import { useLiveDetail } from "@/lib/bff-v1/useLiveDetail";
import type { AuditEvent, Skill } from "@/lib/bff-v1";
import { useT } from "@/platform/hooks";
import { ObjectDetailLayout, Section, Field } from "./ObjectDetailLayout";
import { AuditTimeline } from "@/platform/components/AuditTimeline";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { Card } from "@/components/ui/card";
import { CapabilityDetailEmptyState } from "@/management/components/CapabilityDetailEmptyState";
import { formatSkillStatus } from "./CapabilitiesLists";

const hasText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export const SkillDetail = () => {
  const { id } = useParams();
  const t = useT();
  const nav = useNavigate();
  const { data: skill, loading, isError, error } = useLiveDetail<Skill>(
    id,
    (entityId) => bffV1.skills.get(entityId),
    { kinds: ["skills"] },
  );
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  useEffect(() => {
    if (!id) return;
    bffV1.audit.list().then((a) => setAudit(a.filter((x) => x.target === id || x.action?.startsWith("skill.")))).catch(() => {});
  }, [id]);

  if (loading) return <div className="p-6 text-muted-foreground">{t("common.loading")}</div>;
  if (!skill) {
    if (isError) {
      return (
        <div className="p-6">
          <EmptyState
            icon={<AlertTriangle className="h-8 w-8 text-status-failed" />}
            title={t("detail.loadState.errorTitle", { entity: "Skill", defaultValue: "Could Not Load Skill" })}
            description={t("detail.loadState.errorDescription", {
              entity: "Skill",
              id: id ?? "",
              error: error ?? "unknown error",
              defaultValue: `Failed to load Skill detail for ID ${id ?? ""}: ${error ?? "unknown error"}`,
            })}
          />
        </div>
      );
    }
    return <CapabilityDetailEmptyState kind="skill" id={id} />;
  }

  const statusLabel = formatSkillStatus(skill.status ?? skill.state, t);

  return (
    <ObjectDetailLayout
      object={skill}
      subtitle={statusLabel}
      headerOmit={{
        state: true,
        risk: !hasText(skill.risk),
        owner: !hasText(skill.owner),
        updated: !hasText(skill.updatedAt),
      }}
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/management/capabilities/skills">
            {t("nav.skills", { defaultValue: "Skills" })}
          </Link>
        </Button>
      }
      tabs={[
        {
          value: "overview", label: t("section.overview"),
          content: (
            <>
              <Section title={t("table.description")}>
                <p className="text-sm leading-relaxed">{skill.description ?? "—"}</p>
              </Section>
              <Section title={t("section.metadata")}>
                <Field label={t("table.state")} value={statusLabel} />
                <Field
                  label={t("table.caller")}
                  value={skill.caller ? skill.caller : t("riskCenter.skill.dormant")}
                  mono
                />
              </Section>
            </>
          ),
        },
        { value: "sandbox", label: t("phase13.skill.tabs.sandbox"), content: (
          <Card className="p-4 space-y-3">
            <div>
              <div className="text-sm font-semibold">{t("phase13.skill.tabs.sandbox")}</div>
              <p className="text-xs text-muted-foreground mt-1">
                Open the dedicated Skill Sandbox input surface. Execution stays disabled until a governed skill-runner trace/readback endpoint exists.
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => nav(`/management/studios/skill-sandbox?id=${skill.id}`)}>
              <ExternalLink className="h-3.5 w-3.5 mr-1" />Open Sandbox Studio
            </Button>
          </Card>
        ) },
        { value: "audit", label: t("nav.audit"), content: <AuditTimeline entries={audit} /> },
      ]}
    />
  );
};
