import React, { Suspense } from "react";

import type {
  ChartSpecV1,
  ChartSpecV2,
  ChartSpecV2_1,
  WidgetRegistryV2_entry,
  WidgetRegistryV3_entry,
  WidgetRegistryV4_entry,
} from "@/lib/bff-v1/agora/types";
import type { PluginInteractionEvent } from "@/agora/plugins/hostApi";
import type { PluginPin } from "@/agora/plugins/PluginRuntime";
import type { RuntimeStatusContext } from "@/agora/plugins/revocationPolling";
import { vegaWidgetCopy, vegaWidgetErrorToCopyKey } from "@/agora/i18n";

import {
  chartRendererForKind,
  getWidgetRegistryEntry,
  getWidgetRegistryEntryForPin,
  getWidgetRegistryEntryForVersion,
  isChartSpecV2Leaf,
  isWidgetInteractionKind,
  validateChartSpecGrammar,
  WIDGET_REGISTRY_V2_VERSION,
  type AnyWidgetRegistryEntry,
  type RenderableChartSpec,
  validateChartSpecV2Grammar,
  type WidgetRendererAdapter,
} from "./registry";
import type {
  ChartAdapterResolution,
  ChartDataRow,
  ChartInteraction,
  ChartSelectionEvent,
} from "./adapters/types";

export type { ChartDataRow, ChartInteraction, ChartSelectionEvent, RenderableChartSpec };

const LazyEChartsAdapter = React.lazy(() => import("./adapters/EChartsAdapter"));
const LazyPluginWidgetHost = React.lazy(() => import("@/agora/plugins/PluginWidgetHost"));
const LazyVegaLiteChartAdapter = React.lazy(() => import("./adapters/VegaLiteChartAdapter"));

export interface ChartSpecRendererProps {
  spec: RenderableChartSpec;
  data?: ChartDataRow[];
  height?: number;
  onInteraction?: (interaction: ChartInteraction) => void;
  widgetId?: string;
  widgetType?: string;
  dataSource?: string;
  dataAvailability?: string;
  rendererAdapter?: WidgetRendererAdapter;
  registryVersion?: string;
  registryChecksum?: string | null;
  language?: string;
  timezone?: string;
  externalSelection?: ChartSelectionEvent | null;
  onSelectionChange?: (event: ChartSelectionEvent) => void;
  /** WidgetSpec 2.1 render_mode; "plugin" delegates to the pinned, D1-reviewed PluginWidgetHost. */
  renderMode?: "builtin" | "chart_spec" | "plugin";
  plugin?: PluginPin | null;
  /** Plugin data scope, forwarded verbatim to WidgetDataResolver (the host fetches; `data` is ignored). */
  strategyId?: string | null;
  cutoff?: string | null;
  params?: Record<string, unknown>;
  /** Workspace (or proposal) context the authorized BE plugin runtime status is queried with. */
  pluginRuntimeContext?: RuntimeStatusContext | null;
  onPluginInteraction?: (event: PluginInteractionEvent) => void;
  refreshToken?: unknown;
}

const UNSAFE_KEY_PATTERN = /(callback|dangerouslySetInnerHTML|eval|formatter|function|html|iframe|on[A-Z]|script)/u;
const UNSAFE_STRING_PATTERN = /(<\s*script|<\s*iframe|<\s*object|<\s*embed|javascript:|data:text\/html|eval\s*\(|new\s+Function|function\s*\(|=>)/iu;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasUnsafeRenderableValue(value: unknown): boolean {
  if (typeof value === "string") {
    return UNSAFE_STRING_PATTERN.test(value);
  }
  if (Array.isArray(value)) {
    return value.some((entry) => hasUnsafeRenderableValue(entry));
  }
  if (isPlainRecord(value)) {
    return Object.entries(value).some(([key, entry]) => UNSAFE_KEY_PATTERN.test(key) || hasUnsafeRenderableValue(entry));
  }
  return false;
}

export function validateChartSpecForRendering(spec: RenderableChartSpec): string | null {
  const grammarFailure = validateChartSpecGrammar(spec);
  if (grammarFailure) {
    return grammarFailure.message;
  }
  if (spec.spec_version !== "1.0") {
    if (
      hasUnsafeRenderableValue(spec.chart) ||
      hasUnsafeRenderableValue(spec.interactions) ||
      hasUnsafeRenderableValue(spec.selections)
    ) {
      return "ChartSpec contains renderer-unsafe callback, HTML, script, or executable code markers.";
    }
    return null;
  }
  if (hasUnsafeRenderableValue(spec.options) || hasUnsafeRenderableValue(spec.transforms) || hasUnsafeRenderableValue(spec.click_action)) {
    return "ChartSpec contains renderer-unsafe callback, HTML, script, or executable code markers.";
  }
  return null;
}

function isV2RegistryEntry(
  entry: AnyWidgetRegistryEntry | undefined,
): entry is WidgetRegistryV2_entry | WidgetRegistryV3_entry | WidgetRegistryV4_entry {
  return Boolean(entry && "allowed_renderer_adapters" in entry);
}

/**
 * Resolve the permitted runtime renderer adapter against the pinned Registry entry.
 * Recharts is retired from Agora dispatch; unsupported or disallowed adapters fail
 * closed with `compatibility_unavailable` and never silently fall back (SD_FREEZE_VEGA_LITE §2.1 & §2.3).
 */
export function resolveChartRendererAdapter(params: {
  spec: RenderableChartSpec;
  widgetType?: string;
  registryVersion?: string;
  registryChecksum?: string | null;
  rendererAdapter?: WidgetRendererAdapter;
}): ChartAdapterResolution {
  const { spec, widgetType, registryVersion, registryChecksum, rendererAdapter } = params;

  if (rendererAdapter === "recharts") {
    return {
      ok: false,
      state: "compatibility_unavailable",
      code: "RENDERER_ADAPTER_RETIRED",
      message: "Recharts renderer adapter has been retired from Agora; use ECharts or Vega-Lite.",
    };
  }

  if (rendererAdapter === "plugin") {
    return {
      ok: false,
      state: "compatibility_unavailable",
      code: "RENDERER_ADAPTER_UNAVAILABLE",
      message: 'The plugin renderer adapter requires render_mode "plugin" and cannot render as a chart.',
    };
  }

  if (spec.spec_version === "2.1" &&
      (!widgetType || !registryVersion || !registryChecksum || registryChecksum !== registryChecksum.trim())) {
    return {
      ok: false, state: "compatibility_unavailable", code: "PIN_MISMATCH",
      message: "ChartSpec 2.1 requires a widget type and exact registry version and checksum.",
    };
  }

  let registryEntry: AnyWidgetRegistryEntry | undefined;
  if (registryVersion) {
    if (typeof registryChecksum === "string" && registryChecksum.trim().length > 0) {
      const pinned = getWidgetRegistryEntryForPin(
        widgetType ?? "",
        registryVersion,
        registryChecksum.trim(),
      );
      if (!pinned.ok) {
        const pinFailure = pinned as { ok: false; code: string; message: string };
        return {
          ok: false,
          state: "compatibility_unavailable",
          code: pinFailure.code,
          message: pinFailure.message,
        };
      }
      registryEntry = pinned.entry;
    } else {
      const loaded = getWidgetRegistryEntryForVersion(widgetType ?? "", registryVersion);
      if (!loaded.ok) {
        const loadFailure = loaded as { ok: false; message: string };
        return {
          ok: false,
          state: "compatibility_unavailable",
          code: "REGISTRY_VERSION_UNSUPPORTED",
          message: loadFailure.message,
        };
      }
      registryEntry = (loaded as { ok: true; entry: AnyWidgetRegistryEntry | undefined }).entry;
    }
    if (widgetType && !registryEntry) {
      return {
        ok: false,
        state: "compatibility_unavailable",
        code: "UNKNOWN_WIDGET_TYPE",
        message: `Widget type "${widgetType}" is not registered in pinned registry "${registryVersion}".`,
      };
    }
  } else if (widgetType && (spec.spec_version === "2.0" || rendererAdapter === "vega_lite")) {
    registryEntry = getWidgetRegistryEntry(widgetType, WIDGET_REGISTRY_V2_VERSION);
  }

  const isComposedV2 = spec.spec_version !== "1.0" && !isChartSpecV2Leaf(spec.chart);
  if (spec.spec_version === "2.1") {
    const failure = validateChartSpecV2Grammar(spec, registryEntry);
    if (failure) return { ...failure, ok: false, state: "compatibility_unavailable" };
    const selected = rendererAdapter ?? (registryEntry?.renderer === "builtin" ? "builtin" : "echarts");
    if (!isV2RegistryEntry(registryEntry) || registryEntry.renderer === "plugin" ||
        !registryEntry.allowed_renderer_adapters.includes(selected) ||
        (isComposedV2 && selected !== "vega_lite")) {
      return {
        ok: false, state: "compatibility_unavailable", code: "ADAPTER_NOT_ALLOWED",
        message: "ChartSpec 2.1 requires an allowed adapter and explicit Vega-Lite for compositions.",
      };
    }
    return { ok: true, adapter: selected, registryEntry };
  }
  const requestsVega = rendererAdapter === "vega_lite" || isComposedV2;

  if (requestsVega) {
    if (isComposedV2 && rendererAdapter && rendererAdapter !== "vega_lite") {
      return {
        ok: false,
        state: "compatibility_unavailable",
        code: "RENDERER_ADAPTER_UNAVAILABLE",
        message: `ChartSpec 2.0 "${spec.chart.node_type}" composition requires a pinned Vega-Lite renderer adapter and cannot be silently downgraded.`,
      };
    }
    if (isV2RegistryEntry(registryEntry)) {
      if (!registryEntry.allowed_renderer_adapters.includes("vega_lite")) {
        return {
          ok: false,
          state: "compatibility_unavailable",
          code: isComposedV2 ? "RENDERER_ADAPTER_UNAVAILABLE" : "ADAPTER_NOT_ALLOWED",
          message: isComposedV2
            ? `ChartSpec 2.0 "${spec.chart.node_type}" composition requires a pinned Vega-Lite renderer adapter, which is not permitted for "${registryEntry.widget_type}".`
            : `Renderer adapter "vega_lite" is not permitted for "${registryEntry.widget_type}" in the pinned widget registry.`,
        };
      }
      if (isComposedV2) {
        const nodeType = spec.chart.node_type;
        if (
          (nodeType === "layer" && !registryEntry.allowed_composition.layer) ||
          (nodeType === "facet" && !registryEntry.allowed_composition.facet) ||
          (nodeType === "concat" && !registryEntry.allowed_composition.concat)
        ) {
          return {
            ok: false,
            state: "compatibility_unavailable",
            code: "RENDERER_ADAPTER_UNAVAILABLE",
            message: `ChartSpec 2.0 "${nodeType}" composition is not permitted for "${registryEntry.widget_type}" in the pinned widget registry.`,
          };
        }
      }
    }
    return { ok: true, adapter: "vega_lite", registryEntry };
  }

  if (rendererAdapter === "echarts" || rendererAdapter === "builtin") {
    if (isV2RegistryEntry(registryEntry) && !registryEntry.allowed_renderer_adapters.includes(rendererAdapter)) {
      return {
        ok: false,
        state: "compatibility_unavailable",
        code: "ADAPTER_NOT_ALLOWED",
        message: `Renderer adapter "${rendererAdapter}" is not permitted for "${registryEntry.widget_type}" in the pinned widget registry.`,
      };
    }
    return { ok: true, adapter: rendererAdapter, registryEntry };
  }

  const leafKind = spec.spec_version === "2.0"
    ? (isChartSpecV2Leaf(spec.chart) ? spec.chart.kind : "line")
    : spec.kind;
  return {
    ok: true,
    adapter: chartRendererForKind(leafKind),
    registryEntry,
  };
}

function asRows(data: ChartDataRow[] | undefined): ChartDataRow[] {
  return Array.isArray(data) ? data.filter(isPlainRecord) : [];
}

function fieldFor(spec: ChartSpecV1, channel: string, fallback?: string): string | undefined {
  const encoding = spec.encodings[channel];
  return encoding?.field || fallback;
}

function firstField(spec: ChartSpecV1, channels: string[], fallback?: string): string | undefined {
  for (const channel of channels) {
    const field = fieldFor(spec, channel);
    if (field) return field;
  }
  return fallback;
}

function valueFrom(row: ChartDataRow | undefined, field: string | undefined): unknown {
  if (!row || !field) return undefined;
  return row[field];
}

function numberFrom(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function textFrom(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function formatValue(value: unknown): string {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
  return textFrom(value) || "-";
}

function ChartFrame({
  children,
  interaction,
  onInteraction,
}: {
  children: React.ReactNode;
  interaction?: ChartInteraction;
  onInteraction?: (interaction: ChartInteraction) => void;
}) {
  const clickable = Boolean(interaction && onInteraction && isWidgetInteractionKind(interaction.kind));
  return (
    <div
      className="h-full min-h-[180px] rounded-md border border-slate-800 bg-[#171b22] p-3 text-[#f0ece4]"
      data-testid="chart-spec-renderer"
      onClick={clickable ? () => onInteraction?.(interaction as ChartInteraction) : undefined}
      onKeyDown={
        clickable
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onInteraction?.(interaction as ChartInteraction);
              }
            }
          : undefined
      }
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      style={{
        background: "#1e2330",
        border: "1px solid #2a2e38",
        color: "#f0ece4",
        position: "relative",
      }}
    >
      {children}
    </div>
  );
}

function ChartNotice({
  message,
  widgetType,
  dataSource,
}: {
  message: string;
  widgetType?: string;
  dataSource?: string;
}) {
  let statusLabel = "DATA UNAVAILABLE";
  const statusColor = "#8c96a6";
  let icon = "⚡";
  let detailedDescription = message;

  if (widgetType === "strategy_status_summary" || widgetType === "research_progress") {
    statusLabel = "AWAITING TELEMETRY";
    icon = "✓";
    detailedDescription = "No status summary or progress logs have been synchronized.";
  } else if (widgetType === "candidate_funnel" || widgetType === "candidate_ranking_table") {
    statusLabel = "NO CANDIDATES";
    icon = "🔍";
    detailedDescription = "Awaiting candidate monitoring telemetry from BFF.";
  } else if (widgetType?.includes("branch") || widgetType?.includes("winner") || widgetType === "confidence_decomposition") {
    statusLabel = "AWAITING DISCLOSURES";
    icon = "📊";
    detailedDescription = "Winner branch scoring and relationship indicators are not available.";
  } else if (widgetType?.includes("migration") || widgetType?.includes("network")) {
    statusLabel = "MIGRATIONS UNAVAILABLE";
    icon = "🔗";
    detailedDescription = "No capital migration metrics or network topology data are active.";
  } else if (widgetType?.includes("event") || widgetType === "catalyst_timeline") {
    statusLabel = "TIMELINE UNAVAILABLE";
    icon = "📅";
    detailedDescription = "No event lead times or catalyst timelines have been synchronized.";
  } else if (
    widgetType === "position_action_queue" ||
    widgetType === "expected_value_distribution" ||
    widgetType?.includes("positions") ||
    widgetType?.startsWith("position") ||
    widgetType === "signal_decision_queue" ||
    widgetType === "shadow_scoreboard"
  ) {
    statusLabel = "NO ACTIVE POSITIONS";
    icon = "💼";
    detailedDescription = "No active positions, sizing events, or decision queues have been loaded.";
  } else if (widgetType === "evidence_trace" || widgetType === "evidence_references" || widgetType?.includes("evidence")) {
    statusLabel = "EVIDENCE UNAVAILABLE";
    icon = "🛡️";
    detailedDescription = "No validation evidence, backtest reports, or OOS indices have been synchronized.";
  }

  return (
    <div
      data-testid="chart-render-notice"
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        height: "100%",
        minHeight: 120,
        background: "#121620",
        border: "1px solid #2a2e38",
        borderRadius: 6,
        padding: 12,
        textAlign: "center",
        color: "#f0ece4",
      }}
    >
      <div style={{ fontSize: 20, marginBottom: 6 }}>{icon}</div>
      <div
        style={{
          fontSize: 10,
          fontWeight: 800,
          color: statusColor,
          letterSpacing: "0.08em",
          marginBottom: 4,
        }}
      >
        {statusLabel}
      </div>
      <div style={{ fontSize: 11, color: "#c4ccda", maxWidth: 260, lineHeight: 1.4 }}>
        {detailedDescription}
      </div>
      {dataSource && (
        <div style={{ fontSize: 9, color: "#8c96a6", marginTop: 6 }}>
          Source: {dataSource}
        </div>
      )}
    </div>
  );
}

function TableRenderer({ rows, spec }: { rows: ChartDataRow[]; spec: ChartSpecV1 }) {
  const fields = Object.values(spec.encodings)
    .map((encoding) => encoding.field)
    .filter((field, index, all): field is string => Boolean(field) && all.indexOf(field) === index);
  const columns = fields.length ? fields : Object.keys(rows[0] ?? {}).slice(0, 8);
  return (
    <div className="overflow-auto" data-testid="chart-renderer-builtin">
      <table className="w-full border-collapse text-left text-sm" style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead>
          <tr style={{ borderBottom: "1px solid #2a2e38" }}>
            {columns.map((column) => (
              <th className="px-2 py-1 font-semibold text-[#8c96a6]" key={column} style={{ padding: "6px 8px" }}>
                {column.toUpperCase()}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 25).map((row, rowIndex) => (
            <tr key={rowIndex} style={{ borderBottom: "1px solid #2a2e38" }}>
              {columns.map((column) => (
                <td className="px-2 py-1 text-[#f0ece4]" key={column} style={{ padding: "6px 8px" }}>
                  {formatValue(row[column])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TimelineRenderer({ rows, spec }: { rows: ChartDataRow[]; spec: ChartSpecV1 }) {
  const timeField = firstField(spec, ["time", "x"], "time");
  const labelField = firstField(spec, ["label", "y"], "label");
  return (
    <ol className="space-y-2" data-testid="chart-renderer-builtin" style={{ margin: 0, padding: 0, listStyle: "none" }}>
      {rows.slice(0, 25).map((row, index) => (
        <li className="rounded border border-[#2a2e38] bg-[#121620] px-3 py-2" key={index} style={{ marginBottom: 6 }}>
          <div className="text-xs text-[#8c96a6]">{formatValue(valueFrom(row, timeField))}</div>
          <div className="text-sm font-medium text-[#f0ece4]" style={{ marginTop: 2 }}>{formatValue(valueFrom(row, labelField))}</div>
        </li>
      ))}
    </ol>
  );
}

function StackedBarFallback({ rows, spec }: { rows: ChartDataRow[]; spec: ChartSpecV1 }) {
  const labelField = firstField(spec, ["x", "label"], "label");
  const valueField = firstField(spec, ["value", "y"], "value");
  const max = Math.max(...rows.map((row) => numberFrom(valueFrom(row, valueField))), 1);
  return (
    <div className="space-y-2" data-testid="chart-renderer-builtin">
      {rows.slice(0, 20).map((row, index) => {
        const value = numberFrom(valueFrom(row, valueField));
        return (
          <div className="grid grid-cols-[minmax(96px,1fr)_3fr_auto] items-center gap-2 text-sm" key={index} style={{ display: "grid", gridTemplateColumns: "100px 1fr 50px", gap: 8, alignItems: "center", marginBottom: 4 }}>
            <span className="truncate text-[#8c96a6]">{formatValue(valueFrom(row, labelField))}</span>
            <span className="h-2 rounded bg-[#2a2e38]" style={{ height: 8, background: "#2a2e38", borderRadius: 4, display: "block" }}>
              <span className="block h-2 rounded bg-[#e8b750]" style={{ height: 8, background: "#e8b750", borderRadius: 4, display: "block", width: `${Math.max((value / max) * 100, 2)}%` }} />
            </span>
            <span className="tabular-nums text-[#f0ece4]" style={{ textAlign: "right" }}>{formatValue(value)}</span>
          </div>
        );
      })}
    </div>
  );
}

function BuiltinChartRenderer({ rows, spec }: { rows: ChartDataRow[]; spec: ChartSpecV1 }) {
  if (spec.kind === "timeline") {
    return <TimelineRenderer rows={rows} spec={spec} />;
  }
  if (spec.kind === "stacked_bar") {
    return <StackedBarFallback rows={rows} spec={spec} />;
  }
  return <TableRenderer rows={rows} spec={spec} />;
}

function CompatibilityUnavailableNotice({
  code,
  message,
  dataSource,
  language,
}: {
  code: string;
  message: string;
  dataSource?: string;
  language?: string;
}) {
  const localizedSummary = vegaWidgetCopy(language, vegaWidgetErrorToCopyKey(code));
  return (
    <div
      data-compatibility-code={code}
      data-compatibility-state="compatibility_unavailable"
      data-testid="chart-compatibility-unavailable"
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        height: "100%",
        minHeight: 120,
        background: "#121620",
        border: "1px solid #3a2e22",
        borderRadius: 6,
        padding: 12,
        textAlign: "center",
        color: "#f0ece4",
      }}
    >
      <div
        style={{
          fontSize: 10,
          fontWeight: 800,
          color: "#e8b750",
          letterSpacing: "0.08em",
          marginBottom: 4,
        }}
      >
        COMPATIBILITY UNAVAILABLE
      </div>
      <div style={{ fontSize: 11, color: "#c4ccda", maxWidth: 280, lineHeight: 1.4 }}>
        {message || localizedSummary}
      </div>
      {message && localizedSummary !== message ? (
        <div style={{ fontSize: 10, color: "#8c96a6", maxWidth: 280, marginTop: 4 }}>
          {localizedSummary}
        </div>
      ) : null}
      {dataSource && (
        <div style={{ fontSize: 9, color: "#8c96a6", marginTop: 6 }}>
          Source: {dataSource}
        </div>
      )}
    </div>
  );
}

function AdapterLoadingFallback({ height }: { height: number }) {
  return (
    <div
      data-testid="chart-adapter-loading"
      style={{
        alignItems: "center",
        color: "#8c96a6",
        display: "flex",
        fontSize: 11,
        height,
        justifyContent: "center",
        minHeight: 120,
      }}
    >
      Loading chart engine…
    </div>
  );
}

class ChartAdapterErrorBoundary extends React.Component<
  { children: React.ReactNode; language?: string; resetKey: string },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; language?: string; resetKey: string }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="chart-adapter-error-boundary"
          role="alert"
          style={{
            alignItems: "center",
            background: "#121620",
            border: "1px solid #3a2430",
            borderRadius: 6,
            color: "#c4ccda",
            display: "flex",
            flexDirection: "column",
            fontSize: 12,
            height: "100%",
            justifyContent: "center",
            minHeight: 120,
            padding: 12,
            textAlign: "center",
          }}
        >
          {vegaWidgetCopy(this.props.language, "renderFailed")}
        </div>
      );
    }
    return this.props.children;
  }
}

function primaryInteractionForSpec(spec: RenderableChartSpec): ChartInteraction | undefined {
  if (spec.spec_version === "2.1") return spec.interactions?.[0];
  if (spec.spec_version === "2.0") {
    const primary = spec.interactions?.[0];
    if (!primary) return undefined;
    return {
      kind: primary.kind,
      ...(primary.args ? { params: { ...primary.args } } : {}),
    };
  }
  return spec.click_action;
}

// ECharts and builtin take a disposable flat leaf. Never persist this view.
function projectSingleLeafV2ToRenderSpec(spec: ChartSpecV2 | ChartSpecV2_1): ChartSpecV1 | null {
  if (!isChartSpecV2Leaf(spec.chart)) {
    return null;
  }
  const clickAction = primaryInteractionForSpec(spec);
  return {
    spec_version: "1.0",
    kind: spec.chart.kind,
    encodings: spec.chart.encodings,
    ...(spec.chart.transforms ? { transforms: spec.chart.transforms } : {}),
    ...(spec.chart.tooltip_fields ? { tooltip_fields: spec.chart.tooltip_fields } : {}),
    ...(spec.chart.thresholds ? { thresholds: spec.chart.thresholds } : {}),
    ...(clickAction ? { click_action: clickAction } : {}),
    ...(spec.chart.options ? { options: { ...spec.chart.options } } : {}),
  };
}

export function ChartSpecRenderer({
  spec,
  data,
  height = 260,
  onInteraction,
  widgetId,
  widgetType,
  dataSource,
  dataAvailability,
  rendererAdapter,
  registryVersion,
  registryChecksum,
  language,
  timezone = "UTC",
  externalSelection,
  onSelectionChange,
  renderMode,
  plugin,
  strategyId,
  cutoff,
  params,
  onPluginInteraction,
  pluginRuntimeContext,
  refreshToken,
}: ChartSpecRendererProps) {
  if (renderMode === "plugin") {
    // Plugin errors are isolated per widget; an unpinned/unsupported plugin fails closed inside the host.
    return (
      <ChartAdapterErrorBoundary language={language} resetKey={`${widgetId ?? ""}:plugin:${plugin?.plugin_id ?? ""}@${plugin?.plugin_version ?? ""}`}>
        <Suspense fallback={<AdapterLoadingFallback height={height} />}>
          <LazyPluginWidgetHost
            cutoff={cutoff}
            dataSource={dataSource}
            height={height}
            dataAvailability={dataAvailability}
            onInteraction={onPluginInteraction}
            refreshToken={refreshToken}
            params={params}
            pin={plugin}
            registryVersion={registryVersion ?? WIDGET_REGISTRY_V2_VERSION}
            strategyId={strategyId}
            widgetType={widgetType ?? ""}
            widgetId={widgetId ?? ""}
            runtimeContext={pluginRuntimeContext ?? null}
          />
        </Suspense>
      </ChartAdapterErrorBoundary>
    );
  }
  const grammarFailure = validateChartSpecGrammar(spec);
  if (grammarFailure?.state === "compatibility_unavailable") {
    return (
      <CompatibilityUnavailableNotice
        code={grammarFailure.code}
        dataSource={dataSource}
        language={language}
        message={grammarFailure.message}
      />
    );
  }

  const validationMessage = validateChartSpecForRendering(spec);
  if (validationMessage) {
    return <ChartNotice message={validationMessage} dataSource={dataSource} />;
  }

  const resolution = resolveChartRendererAdapter({
    spec,
    widgetType,
    registryVersion,
    registryChecksum,
    rendererAdapter,
  });
  if (!resolution.ok) {
    const rejected = resolution as { ok: false; code: string; message: string };
    return (
      <CompatibilityUnavailableNotice
        code={rejected.code}
        dataSource={dataSource}
        language={language}
        message={rejected.message}
      />
    );
  }
  const resolved = resolution as {
    ok: true;
    adapter: "builtin" | "echarts" | "vega_lite";
    registryEntry?: AnyWidgetRegistryEntry;
  };

  const isUnavailable =
    dataAvailability === "unavailable" ||
    (dataAvailability === "partial" && data && data.length === 0);
  const rows = asRows(data);
  const interaction = primaryInteractionForSpec(spec);

  if (isUnavailable || rows.length === 0) {
    return (
      <ChartFrame interaction={interaction} onInteraction={onInteraction}>
        <ChartNotice
          message="No chart data is available for this WidgetSpec."
          widgetType={widgetType}
          dataSource={dataSource}
        />
      </ChartFrame>
    );
  }

  if (resolved.adapter === "vega_lite") {
    const boundaryKey = `${widgetId ?? ""}:${spec.spec_version}:${rows.length}`;
    return (
      <ChartFrame interaction={interaction} onInteraction={onInteraction}>
        <ChartAdapterErrorBoundary language={language} resetKey={boundaryKey}>
          <Suspense fallback={<AdapterLoadingFallback height={height} />}>
            <LazyVegaLiteChartAdapter
              dataSource={dataSource}
              externalSelection={externalSelection}
              height={height}
              language={language}
              onSelectionChange={onSelectionChange}
              registryEntry={resolved.registryEntry}
              registryVersion={registryVersion}
              rows={rows}
              spec={spec}
              timezone={timezone}
              widgetId={widgetId}
              widgetType={widgetType}
            />
          </Suspense>
        </ChartAdapterErrorBoundary>
      </ChartFrame>
    );
  }

  const renderSpec =
    spec.spec_version === "1.0" ? spec : projectSingleLeafV2ToRenderSpec(spec);
  if (!renderSpec) {
    return (
      <CompatibilityUnavailableNotice
        code="RENDERER_ADAPTER_UNAVAILABLE"
        dataSource={dataSource}
        language={language}
        message="Composed ChartSpec requires Vega-Lite adapter."
      />
    );
  }

  if (resolved.adapter === "echarts") {
    const boundaryKey = `${widgetId ?? ""}:${renderSpec.kind}:${rows.length}`;
    return (
      <ChartFrame interaction={interaction} onInteraction={onInteraction}>
        <ChartAdapterErrorBoundary language={language} resetKey={boundaryKey}>
          <Suspense fallback={<AdapterLoadingFallback height={height} />}>
            <LazyEChartsAdapter
              height={height}
              rows={rows}
              spec={renderSpec}
              widgetType={widgetType}
            />
          </Suspense>
        </ChartAdapterErrorBoundary>
      </ChartFrame>
    );
  }

  return (
    <ChartFrame interaction={interaction} onInteraction={onInteraction}>
      <BuiltinChartRenderer rows={rows} spec={renderSpec} />
    </ChartFrame>
  );
}

export default ChartSpecRenderer;
