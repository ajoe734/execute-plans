import React, { useMemo } from "react";
import type { EChartsOption } from "echarts";
import ReactECharts from "echarts-for-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { ChartSpecV1, ChartSpecV2 } from "@/lib/bff-v1/agora/types";

import {
  chartRendererForKind,
  isChartSpecV2Leaf,
  isWidgetInteractionKind,
  type ChartSpecKind,
  validateChartSpecGrammar,
} from "./registry";

export type ChartDataRow = Record<string, unknown>;
export type ChartInteraction = NonNullable<ChartSpecV1["click_action"]>;
export type RenderableChartSpec = ChartSpecV1 | ChartSpecV2;

export interface ChartSpecRendererProps {
  spec: RenderableChartSpec;
  data?: ChartDataRow[];
  height?: number;
  onInteraction?: (interaction: ChartInteraction) => void;
  widgetType?: string;
  dataSource?: string;
  dataAvailability?: string;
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
  if (spec.spec_version === "2.0") {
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

function chartTitle(spec: ChartSpecV1): string {
  const label = firstField(spec, ["label", "y", "value", "x"]);
  return label || spec.kind;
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
  let statusColor = "#8c96a6";
  let icon = "⚡";
  let detailedDescription = message;

  if (widgetType === "strategy_status_summary" || widgetType === "research_progress") {
    statusLabel = "AWAITING TELEMETRY";
    statusColor = "#8c96a6";
    icon = "✓";
    detailedDescription = "No status summary or progress logs have been synchronized.";
  } else if (widgetType === "candidate_funnel" || widgetType === "candidate_ranking_table") {
    statusLabel = "NO CANDIDATES";
    statusColor = "#8c96a6";
    icon = "🔍";
    detailedDescription = "Awaiting candidate monitoring telemetry from BFF.";
  } else if (widgetType?.includes("branch") || widgetType?.includes("winner") || widgetType === "confidence_decomposition") {
    statusLabel = "AWAITING DISCLOSURES";
    statusColor = "#8c96a6";
    icon = "📊";
    detailedDescription = "Winner branch scoring and relationship indicators are not available.";
  } else if (widgetType?.includes("migration") || widgetType?.includes("network")) {
    statusLabel = "MIGRATIONS UNAVAILABLE";
    statusColor = "#8c96a6";
    icon = "🔗";
    detailedDescription = "No capital migration metrics or network topology data are active.";
  } else if (widgetType?.includes("event") || widgetType === "catalyst_timeline") {
    statusLabel = "TIMELINE UNAVAILABLE";
    statusColor = "#8c96a6";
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
    statusColor = "#8c96a6";
    icon = "💼";
    detailedDescription = "No active positions, sizing events, or decision queues have been loaded.";
  } else if (widgetType === "evidence_trace" || widgetType === "evidence_references" || widgetType?.includes("evidence")) {
    statusLabel = "EVIDENCE UNAVAILABLE";
    statusColor = "#8c96a6";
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

function MetricRenderer({ rows, spec }: { rows: ChartDataRow[]; spec: ChartSpecV1 }) {
  const valueField = firstField(spec, ["value", "y", "x"]);
  const labelField = firstField(spec, ["label", "x"]);
  const firstRow = rows[0];
  return (
    <div className="flex h-full min-h-[140px] flex-col justify-center gap-2" data-testid="chart-renderer-recharts">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{formatValue(valueFrom(firstRow, labelField) || chartTitle(spec))}</div>
      <div className="text-4xl font-semibold text-slate-900">{formatValue(valueFrom(firstRow, valueField))}</div>
    </div>
  );
}

function RechartsRenderer({ rows, spec, height }: { rows: ChartDataRow[]; spec: ChartSpecV1; height: number }) {
  if (spec.kind === "metric") {
    return <MetricRenderer rows={rows} spec={spec} />;
  }

  const xField = firstField(spec, ["x", "time", "label"], "label") ?? "label";
  const yField = firstField(spec, ["y", "value"], "value") ?? "value";
  const color = "#e8b750";
  const common = (
    <>
      <CartesianGrid stroke="#2a2e38" strokeDasharray="3 3" />
      <XAxis dataKey={xField} tick={{ fill: "#8c96a6", fontSize: 11 }} />
      <YAxis tick={{ fill: "#8c96a6", fontSize: 11 }} />
      <Tooltip contentStyle={{ background: "#171b22", borderColor: "#2a2e38", color: "#f0ece4" }} />
    </>
  );

  return (
    <div data-testid="chart-renderer-recharts" style={{ height }}>
      <ResponsiveContainer height="100%" width="100%">
        {spec.kind === "area" ? (
          <AreaChart data={rows}>
            {common}
            <Area dataKey={yField} fill="rgba(232, 183, 80, 0.12)" stroke={color} type="monotone" />
          </AreaChart>
        ) : spec.kind === "bar" ? (
          <BarChart data={rows}>
            {common}
            <Bar dataKey={yField} fill={color} />
          </BarChart>
        ) : (
          <LineChart data={rows}>
            {common}
            <Line dataKey={yField} dot={false} stroke={color} strokeWidth={2} type="monotone" />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

function echartOptionFor(kind: ChartSpecKind, spec: ChartSpecV1, rows: ChartDataRow[]): EChartsOption {
  const xField = firstField(spec, ["x", "time", "label"], "x");
  const yField = firstField(spec, ["y", "value"], "y");
  const valueField = firstField(spec, ["value", "size", "y"], "value");
  const sourceField = firstField(spec, ["source"], "source");
  const targetField = firstField(spec, ["target"], "target");

  if (kind === "network" || kind === "sankey") {
    const nodes = new Map<string, { name: string }>();
    const links = rows.map((row) => {
      const source = textFrom(valueFrom(row, sourceField));
      const target = textFrom(valueFrom(row, targetField));
      if (source) nodes.set(source, { name: source });
      if (target) nodes.set(target, { name: target });
      return { source, target, value: numberFrom(valueFrom(row, valueField)) || 1 };
    }).filter((link) => link.source && link.target);
    return {
      tooltip: {},
      series: [
        kind === "sankey"
          ? { type: "sankey", data: [...nodes.values()], links }
          : { type: "graph", layout: "force", roam: false, data: [...nodes.values()], links },
      ],
    };
  }

  if (kind === "candlestick") {
    const open = firstField(spec, ["open"], "open");
    const high = firstField(spec, ["high"], "high");
    const low = firstField(spec, ["low"], "low");
    const close = firstField(spec, ["close"], "close");
    return {
      xAxis: { type: "category", data: rows.map((row) => textFrom(valueFrom(row, xField))) },
      yAxis: { scale: true },
      tooltip: { trigger: "axis" },
      series: [
        {
          type: "candlestick",
          data: rows.map((row) => [
            numberFrom(valueFrom(row, open)),
            numberFrom(valueFrom(row, close)),
            numberFrom(valueFrom(row, low)),
            numberFrom(valueFrom(row, high)),
          ]),
        },
      ],
    };
  }

  if (kind === "gauge") {
    return {
      series: [
        {
          type: "gauge",
          progress: { show: true },
          data: [{ value: numberFrom(valueFrom(rows[0], valueField)), name: chartTitle(spec) }],
        },
      ],
    };
  }

  if (kind === "heatmap") {
    return {
      xAxis: { type: "category" },
      yAxis: { type: "category" },
      visualMap: { min: 0, max: Math.max(...rows.map((row) => numberFrom(valueFrom(row, valueField))), 1) },
      tooltip: {},
      series: [
        {
          type: "heatmap",
          data: rows.map((row) => [
            textFrom(valueFrom(row, xField)),
            textFrom(valueFrom(row, yField)),
            numberFrom(valueFrom(row, valueField)),
          ]),
        },
      ],
    };
  }

  const sizeField = firstField(spec, ["size"], undefined);
  const maxSizeValue = sizeField
    ? Math.max(...rows.map((row) => numberFrom(valueFrom(row, sizeField))), 1)
    : 1;
  return {
    xAxis: { type: "value" },
    yAxis: { type: "value" },
    tooltip: { trigger: "item" },
    series: [
      {
        type: "scatter",
        symbolSize: sizeField
          ? (d: number[]) => Math.max(8, (d[2] / maxSizeValue) * 40)
          : 8,
        data: rows.map((row) => {
          const base: number[] = [numberFrom(valueFrom(row, xField)), numberFrom(valueFrom(row, yField))];
          if (sizeField) base.push(numberFrom(valueFrom(row, sizeField)));
          return base;
        }),
      },
    ],
  } as EChartsOption;
}

function EChartsRenderer({ rows, spec, height }: { rows: ChartDataRow[]; spec: ChartSpecV1; height: number }) {
  const option = useMemo(() => echartOptionFor(spec.kind, spec, rows), [rows, spec]);
  return (
    <div data-testid="chart-renderer-echarts">
      <ReactECharts lazyUpdate notMerge option={option} style={{ height }} />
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
}: {
  code: string;
  message: string;
  dataSource?: string;
}) {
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
        {message}
      </div>
      {dataSource && (
        <div style={{ fontSize: 9, color: "#8c96a6", marginTop: 6 }}>
          Source: {dataSource}
        </div>
      )}
    </div>
  );
}

function projectSingleLeafV2ToRenderSpec(spec: ChartSpecV2): ChartSpecV1 | null {
  if (!isChartSpecV2Leaf(spec.chart)) {
    return null;
  }
  const primaryInteraction = spec.interactions?.[0];
  const clickAction: ChartInteraction | undefined = primaryInteraction
    ? {
        kind: primaryInteraction.kind,
        ...(primaryInteraction.args ? { params: { ...primaryInteraction.args } } : {}),
      }
    : undefined;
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
  widgetType,
  dataSource,
  dataAvailability,
}: ChartSpecRendererProps) {
  const grammarFailure = validateChartSpecGrammar(spec);
  if (grammarFailure?.state === "compatibility_unavailable") {
    return (
      <CompatibilityUnavailableNotice
        code={grammarFailure.code}
        dataSource={dataSource}
        message={grammarFailure.message}
      />
    );
  }

  const validationMessage = validateChartSpecForRendering(spec);
  if (validationMessage) {
    return <ChartNotice message={validationMessage} dataSource={dataSource} />;
  }

  let renderSpec: ChartSpecV1;
  if (spec.spec_version === "2.0") {
    const projected = projectSingleLeafV2ToRenderSpec(spec);
    if (!projected) {
      return (
        <CompatibilityUnavailableNotice
          code="RENDERER_ADAPTER_UNAVAILABLE"
          dataSource={dataSource}
          message={`ChartSpec 2.0 "${spec.chart.node_type}" composition requires a pinned Vega-Lite renderer adapter and cannot be silently downgraded.`}
        />
      );
    }
    renderSpec = projected;
  } else {
    renderSpec = spec;
  }

  const isUnavailable = dataAvailability === "unavailable" || (dataAvailability === "partial" && data && data.length === 0);
  const rows = asRows(data);
  const renderer = chartRendererForKind(renderSpec.kind);

  return (
    <ChartFrame interaction={renderSpec.click_action} onInteraction={onInteraction}>
      {isUnavailable || rows.length === 0 ? (
        <ChartNotice
          message="No chart data is available for this WidgetSpec."
          widgetType={widgetType}
          dataSource={dataSource}
        />
      ) : renderer === "recharts" ? (
        <RechartsRenderer height={height} rows={rows} spec={renderSpec} />
      ) : renderer === "echarts" ? (
        <EChartsRenderer height={height} rows={rows} spec={renderSpec} />
      ) : (
        <BuiltinChartRenderer rows={rows} spec={renderSpec} />
      )}
    </ChartFrame>
  );
}

export default ChartSpecRenderer;
