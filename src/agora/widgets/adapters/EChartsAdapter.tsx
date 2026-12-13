import React, { useMemo } from "react";
import type { EChartsOption } from "echarts";
import ReactECharts from "echarts-for-react";

import type { ChartSpecV1 } from "@/lib/bff-v1/agora/types";
import type { ChartSpecKind } from "../registry";
import type { ChartDataRow } from "./types";

export interface EChartsAdapterProps {
  rows: ChartDataRow[];
  spec: ChartSpecV1;
  height: number;
  widgetType?: string;
}

const THEME_ACCENT = "#e8b750";
const THEME_AREA_FILL = "rgba(232, 183, 80, 0.14)";
const THEME_GRID = "#2a2e38";
const THEME_MUTED = "#8c96a6";
const THEME_SURFACE = "#171b22";
const THEME_TEXT = "#f0ece4";
const SERIES_PALETTE = ["#e8b750", "#56d98b", "#60a5fa", "#f472b6", "#c084fc", "#fb923c"];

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

/**
 * Parse a finite number while preserving explicit null/undefined/NaN gaps as `null`.
 * Finite `0` is preserved verbatim and never converted to `null`.
 */
export function nullableNumberFrom(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function numberFrom(value: unknown): number {
  return nullableNumberFrom(value) ?? 0;
}

function textFrom(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function formatMetricValue(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value)
      ? value.toLocaleString()
      : value.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
  return textFrom(value) || "-";
}

function chartTitle(spec: ChartSpecV1): string {
  const label = firstField(spec, ["label", "y", "value", "x"]);
  return label || spec.kind;
}

function baseCartesianAxes(categories: string[]): Pick<EChartsOption, "grid" | "xAxis" | "yAxis" | "tooltip"> {
  return {
    grid: { top: 16, right: 16, bottom: 28, left: 48, containLabel: true },
    xAxis: {
      type: "category",
      data: categories,
      axisLine: { lineStyle: { color: THEME_GRID } },
      axisLabel: { color: THEME_MUTED, fontSize: 11 },
    },
    yAxis: {
      type: "value",
      splitLine: { lineStyle: { color: THEME_GRID, type: "dashed" } },
      axisLabel: { color: THEME_MUTED, fontSize: 11 },
    },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      backgroundColor: THEME_SURFACE,
      borderColor: THEME_GRID,
      textStyle: { color: THEME_TEXT, fontSize: 12 },
    },
  };
}

export function buildEChartsOption(kind: ChartSpecKind, spec: ChartSpecV1, rows: ChartDataRow[]): EChartsOption {
  const xField = firstField(spec, ["x", "time", "label"], "x");
  const yField = firstField(spec, ["y", "value"], "y");
  const colorField = firstField(spec, ["color"], undefined);
  const valueField = firstField(spec, ["value", "size", "y"], "value");
  const sourceField = firstField(spec, ["source"], "source");
  const targetField = firstField(spec, ["target"], "target");

  if (kind === "line" || kind === "area" || kind === "bar" || kind === "stacked_bar") {
    const xKey = firstField(spec, ["x", "time", "label"], "label") ?? "label";
    const yKey = firstField(spec, ["y", "value"], "value") ?? "value";
    const isStacked = kind === "stacked_bar" || Boolean(spec.options?.stacked);
    const categories = colorField
      ? Array.from(new Set(rows.map((row) => textFrom(valueFrom(row, xKey)))))
      : rows.map((row) => textFrom(valueFrom(row, xKey)));

    if (colorField) {
      const seriesGroups = new Map<string, Map<string, number | null>>();
      for (const row of rows) {
        const group = textFrom(valueFrom(row, colorField)) || "series";
        const cat = textFrom(valueFrom(row, xKey));
        if (!seriesGroups.has(group)) {
          seriesGroups.set(group, new Map());
        }
        seriesGroups.get(group)!.set(cat, nullableNumberFrom(valueFrom(row, yKey)));
      }
      const seriesNames = [...seriesGroups.keys()];
      return {
        ...baseCartesianAxes(categories),
        legend:
          spec.options?.legend === false
            ? { show: false }
            : { show: seriesNames.length > 1, textStyle: { color: THEME_MUTED, fontSize: 11 } },
        series: seriesNames.map((name, idx) => {
          const groupMap = seriesGroups.get(name)!;
          const color = SERIES_PALETTE[idx % SERIES_PALETTE.length];
          const data = categories.map((cat) => (groupMap.has(cat) ? groupMap.get(cat)! : null));
          if (kind === "bar" || kind === "stacked_bar") {
            return {
              name,
              type: "bar" as const,
              stack: isStacked ? "total" : undefined,
              itemStyle: { color },
              data,
            };
          }
          return {
            name,
            type: "line" as const,
            smooth: false,
            showSymbol: false,
            connectNulls: false,
            stack: isStacked ? "total" : undefined,
            lineStyle: { color, width: 2 },
            itemStyle: { color },
            areaStyle: kind === "area" ? { opacity: 0.16, color } : undefined,
            data,
          };
        }),
      };
    }

    const data = rows.map((row) => nullableNumberFrom(valueFrom(row, yKey)));
    if (kind === "bar" || kind === "stacked_bar") {
      return {
        ...baseCartesianAxes(categories),
        series: [
          {
            name: yKey,
            type: "bar",
            stack: isStacked ? "total" : undefined,
            itemStyle: { color: THEME_ACCENT },
            data,
          },
        ],
      };
    }
    return {
      ...baseCartesianAxes(categories),
      series: [
        {
          name: yKey,
          type: "line",
          smooth: false,
          showSymbol: false,
          connectNulls: false,
          lineStyle: { color: THEME_ACCENT, width: 2 },
          itemStyle: { color: THEME_ACCENT },
          areaStyle: kind === "area" ? { color: THEME_AREA_FILL } : undefined,
          data,
        },
      ],
    };
  }

  if (kind === "metric") {
    const metricValField = firstField(spec, ["value", "y", "x"]);
    const metricLabelField = firstField(spec, ["label", "x"]);
    const firstRow = rows[0];
    const label = formatMetricValue(valueFrom(firstRow, metricLabelField) || chartTitle(spec));
    const numeric = nullableNumberFrom(valueFrom(firstRow, metricValField));
    return {
      tooltip: { show: false },
      title: {
        text: formatMetricValue(valueFrom(firstRow, metricValField)),
        subtext: label,
        left: "center",
        top: "middle",
        textStyle: { color: THEME_TEXT, fontSize: 28, fontWeight: 700 },
        subtextStyle: { color: THEME_MUTED, fontSize: 12 },
      },
      series: numeric !== null
        ? [
            {
              type: "gauge",
              radius: "88%",
              startAngle: 200,
              endAngle: -20,
              min: 0,
              max: Math.max(Math.abs(numeric), 1),
              progress: { show: true, width: 4, itemStyle: { color: THEME_ACCENT } },
              axisLine: { lineStyle: { width: 4, color: [[1, THEME_GRID]] } },
              pointer: { show: false },
              axisTick: { show: false },
              splitLine: { show: false },
              axisLabel: { show: false },
              detail: { show: false },
              title: { show: false },
              data: [{ value: Math.max(numeric, 0) }],
            },
          ]
        : [],
    };
  }

  if (kind === "network" || kind === "sankey") {
    const nodes = new Map<string, { name: string }>();
    const links = rows
      .map((row) => {
        const source = textFrom(valueFrom(row, sourceField));
        const target = textFrom(valueFrom(row, targetField));
        if (source) nodes.set(source, { name: source });
        if (target) nodes.set(target, { name: target });
        return { source, target, value: numberFrom(valueFrom(row, valueField)) || 1 };
      })
      .filter((link) => link.source && link.target);
    return {
      tooltip: { renderMode: "richText" },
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
      tooltip: { trigger: "axis", renderMode: "richText" },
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
      tooltip: { renderMode: "richText" },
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
    tooltip: { trigger: "item", renderMode: "richText" },
    series: [
      {
        type: "scatter",
        symbolSize: sizeField
          ? (d: number[]) => Math.max(8, (d[2] / maxSizeValue) * 40)
          : 8,
        data: rows
          .map((row) => {
            const xVal = nullableNumberFrom(valueFrom(row, xField));
            const yVal = nullableNumberFrom(valueFrom(row, yField));
            if (xVal === null || yVal === null) return null;
            const base: number[] = [xVal, yVal];
            if (sizeField) base.push(numberFrom(valueFrom(row, sizeField)));
            return base;
          })
          .filter((entry): entry is number[] => entry !== null),
      },
    ],
  } as EChartsOption;
}

export function EChartsAdapter({ rows, spec, height, widgetType }: EChartsAdapterProps) {
  const option = useMemo(() => buildEChartsOption(spec.kind, spec, rows), [rows, spec]);
  const ariaLabel = `${widgetType || chartTitle(spec)} (${spec.kind}, ${rows.length} rows)`;

  if (spec.kind === "metric") {
    const valueField = firstField(spec, ["value", "y", "x"]);
    const labelField = firstField(spec, ["label", "x"]);
    const firstRow = rows[0];
    const displayLabel = formatMetricValue(valueFrom(firstRow, labelField) || chartTitle(spec));
    const displayValue = formatMetricValue(valueFrom(firstRow, valueField));
    return (
      <div
        aria-label={ariaLabel}
        className="relative flex h-full min-h-[140px] flex-col justify-center gap-2"
        data-chart-kind="metric"
        data-testid="chart-renderer-echarts"
        role="img"
      >
        <div className="text-xs font-medium uppercase tracking-wide text-[#8c96a6]">
          {displayLabel}
        </div>
        <div className="text-4xl font-semibold text-[#f0ece4]">{displayValue}</div>
        <div aria-hidden="true" style={{ height: 0, overflow: "hidden", width: 0 }}>
          <ReactECharts lazyUpdate notMerge option={option} style={{ height: 1, width: 1 }} />
        </div>
      </div>
    );
  }

  return (
    <div
      aria-label={ariaLabel}
      data-chart-kind={spec.kind}
      data-testid="chart-renderer-echarts"
      role="img"
    >
      <ReactECharts lazyUpdate notMerge option={option} style={{ height }} />
    </div>
  );
}

export default EChartsAdapter;
