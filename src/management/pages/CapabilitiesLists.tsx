import { ObjectListPage } from "./ObjectListPage";
import { lists } from "@/lib/bff-v1";
import { useT } from "@/platform/hooks";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/platform/components/StatusBadge";
import { RiskBadge } from "@/platform/components/RiskBadge";
import type { Tool, McpServer, Skill, Channel, ListEnvelope } from "@/lib/bff-v1";
import { Inbox } from "lucide-react";

// See Lists.tsx for why this re-assertion is needed: `lists.*` loaders
// resolve generic T to `unknown` inside lists.ts when adaptItem is itself
// generic; the runtime shape is the concrete entity, so we assert it here
// rather than editing the shared, out-of-scope lists.ts file.
const asEntityLoader = <T,>(loader: () => Promise<ListEnvelope<unknown>>): (() => Promise<ListEnvelope<T>>) =>
  loader as unknown as () => Promise<ListEnvelope<T>>;

const capabilityCreateDisabled = {
  kind: "disabled" as const,
  reasonI18nKey: "capabilities.actions.disabledReason",
};

const capabilityEmptyState = (title: string, description: string) => ({
  title,
  description,
  icon: <Inbox className="h-8 w-8" />,
});

const envBadge = (env: string) => {
  if (env === "live") return "bg-env-live-bg text-status-success border-status-success/30";
  if (env === "paper") return "bg-env-paper-bg text-status-warning border-status-warning/30";
  return "bg-env-research-bg text-status-running border-status-running/30";
};

const scopeTone = (s: string) => {
  if (s === "destructive") return "text-status-failed";
  if (s === "write") return "text-status-warning";
  return "text-status-success";
};

const TOOL_CATEGORY_KEYS: Readonly<Record<string, string>> = {
  brokered_persona_tool: "riskCenter.tool.category.brokered_persona_tool",
  gateway_builtin: "riskCenter.tool.category.gateway_builtin",
};

const TOOL_SIDE_EFFECT_KEYS: Readonly<Record<string, string>> = {
  read_only: "riskCenter.tool.sideEffect.read_only",
  records_proposal_never_applied: "riskCenter.tool.sideEffect.records_proposal_never_applied",
};

const SKILL_STATUS_KEYS: Readonly<Record<string, string>> = {
  active: "riskCenter.skill.active",
  dormant: "riskCenter.skill.dormant",
};

type TranslateFn = ReturnType<typeof useT>;

export function formatToolCategory(category: string | undefined, t: TranslateFn): string {
  const raw = typeof category === "string" ? category.trim() : "";
  if (!raw) return "—";
  if (Object.prototype.hasOwnProperty.call(TOOL_CATEGORY_KEYS, raw)) {
    return t(TOOL_CATEGORY_KEYS[raw], { defaultValue: raw });
  }
  return raw;
}

export function formatToolSideEffect(sideEffect: string | undefined, t: TranslateFn): string {
  const raw = typeof sideEffect === "string" ? sideEffect.trim() : "";
  if (!raw) return "—";
  if (Object.prototype.hasOwnProperty.call(TOOL_SIDE_EFFECT_KEYS, raw)) {
    return t(TOOL_SIDE_EFFECT_KEYS[raw], { defaultValue: raw });
  }
  return raw;
}

export function formatSkillStatus(status: string | undefined, t: TranslateFn): string {
  const raw = typeof status === "string" ? status.trim() : "";
  if (!raw) return "—";
  const key = raw.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SKILL_STATUS_KEYS, key)) {
    return t(SKILL_STATUS_KEYS[key], { defaultValue: raw });
  }
  return raw;
}

const renderObjectNameCell = <T extends { id?: string; name?: string }>(r: T) => (
  <div>
    <div className="font-medium">{r.name}</div>
    {r.id && r.name && r.id !== r.name && (
      <div className="font-mono text-xs text-muted-foreground" data-testid="object-secondary-id">
        {r.id}
      </div>
    )}
  </div>
);

export const ToolsList = () => {
  const t = useT();
  return (
    <ObjectListPage<Tool>
      title={t("nav.tools")}
      loader={asEntityLoader<Tool>(lists.tools)}
      basePath="/management/tools" liveKinds={["Tool"]}
      createBehavior={capabilityCreateDisabled}
      emptyState={capabilityEmptyState(
        t("capabilities.tools.emptyTitle", { defaultValue: "Live tool registry is empty" }),
        t("capabilities.tools.emptyDescription", {
          defaultValue:
            "The BFF returned an empty tools registry. Create, import, publish, and retire actions stay disabled until a governed capability command returns a command id or audit receipt.",
        }),
      )}
      columns={[
        { key: "name", header: t("common.name"), cell: renderObjectNameCell },
        {
          key: "status",
          header: t("common.state"),
          cell: (r) => {
            const rawStatus = (r.status ?? r.state)?.trim();
            if (rawStatus?.toLowerCase() === "dormant") {
              return <span className="text-xs text-muted-foreground">{t("riskCenter.skill.dormant")}</span>;
            }
            return <StatusBadge state={rawStatus} />;
          },
        },
        { key: "risk", header: t("common.risk"), cell: (r) => <RiskBadge level={r.risk} /> },
        {
          key: "cat",
          header: t("table.category"),
          cell: (r) => <span className="text-xs tracking-wide text-muted-foreground">{formatToolCategory(r.category, t)}</span>,
        },
        {
          key: "side",
          header: t("riskCenter.tool.col.sideEffect"),
          cell: (r) => <span className="text-xs text-muted-foreground">{formatToolSideEffect(r.side_effect, t)}</span>,
        },
        {
          key: "desc",
          header: t("table.description"),
          cell: (r) => <span className="text-xs text-muted-foreground">{r.description?.trim() || "—"}</span>,
        },
        {
          key: "used",
          header: t("riskCenter.tool.col.usedBy"),
          cell: (r) =>
            typeof r.usedBy === "number" && Number.isFinite(r.usedBy)
              ? <span className="text-mono text-xs">{r.usedBy}</span>
              : <span className="text-xs text-muted-foreground" title={t("riskCenter.tool.usedByUnknown")}>—</span>,
        },
      ]}
    />
  );
};

export const McpServersList = () => {
  const t = useT();
  return (
    <ObjectListPage<McpServer>
      title={t("nav.mcp")}
      loader={asEntityLoader<McpServer>(lists.mcpServers)}
      basePath="/management/mcp" liveKinds={["McpServer","McpSecret"]}
      createBehavior={capabilityCreateDisabled}
      emptyState={capabilityEmptyState(
        t("capabilities.mcp.emptyTitle", { defaultValue: "Live MCP registry is empty" }),
        t("capabilities.mcp.emptyDescription", {
          defaultValue:
            "No MCP servers are registered by the live BFF. Import, env-grant, live-grant, and retire actions stay disabled until the command contract is available.",
        }),
      )}
      extraColumns={[
        { key: "ep", header: t("table.endpoint"), cell: (r) => <span className="text-mono text-xs text-muted-foreground">{r.endpoint}</span> },
        { key: "rg", header: t("table.region"), cell: (r) => <span className="text-mono text-xs">{r.region}</span> },
        { key: "tc", header: t("table.tools"), cell: (r) => <span className="text-mono text-xs">{r.toolCount}</span> },
        { key: "envs", header: t("table.envs"), cell: (r) => (
          <div className="flex gap-1">
            {(r.envAllowed ?? []).map((e) => (
              <Badge key={e} variant="outline" className={`text-[10px] uppercase ${envBadge(e)}`}>{e}</Badge>
            ))}
          </div>
        )},
      ]}
    />
  );
};

export const SkillsList = () => {
  const t = useT();
  return (
    <ObjectListPage<Skill>
      title={t("nav.skills")}
      loader={asEntityLoader<Skill>(lists.skills)}
      basePath="/management/skills" liveKinds={["Skill"]}
      createBehavior={capabilityCreateDisabled}
      emptyState={capabilityEmptyState(
        t("capabilities.skills.emptyTitle", { defaultValue: "Live skill registry is empty" }),
        t("capabilities.skills.emptyDescription", {
          defaultValue:
            "The BFF returned no production skills. Create, publish, sandbox-run, and retire actions stay disabled until a governed skill runner or command receipt is exposed.",
        }),
      )}
      columns={[
        { key: "name", header: t("common.name"), cell: renderObjectNameCell },
        {
          key: "status",
          header: t("common.state"),
          cell: (r) => <span className="text-xs">{formatSkillStatus(r.status ?? r.state, t)}</span>,
        },
        {
          key: "desc",
          header: t("table.description"),
          cell: (r) => <span className="text-xs text-muted-foreground">{r.description?.trim() || "—"}</span>,
        },
        {
          key: "caller",
          header: t("table.caller"),
          cell: (r) => <span className="text-mono text-xs">{r.caller?.trim() || "—"}</span>,
        },
      ]}
    />
  );
};

export const ChannelsList = () => {
  const t = useT();
  return (
    <ObjectListPage<Channel>
      title={t("nav.channels")}
      loader={asEntityLoader<Channel>(lists.channels)}
      basePath="/management/channels" liveKinds={["Channel"]}
      extraColumns={[
        { key: "kind", header: t("table.kind"), cell: (r) => <span className="text-xs tracking-wide">{r.kind}</span> },
        { key: "dst", header: t("table.destination"), cell: (r) => <span className="text-mono text-xs text-muted-foreground">{r.destination}</span> },
        { key: "subs", header: t("table.subscribers"), cell: (r) => <span className="text-mono text-xs">{r.subscribers}</span> },
        { key: "f", header: t("table.filters"), cell: (r) => <code className="text-mono text-xs bg-muted px-1.5 py-0.5 rounded">{r.filters ?? "—"}</code> },
      ]}
    />
  );
};

export { envBadge, scopeTone };
