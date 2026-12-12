import type { ChartSpecV1, ChartSpecV2_chart_node } from "@/lib/bff-v1/agora/types";
import type { TradingRoomChartSpec } from "@/lib/bff-v1/agora/tradingRoomTypes";
import type { ChartSpecKind } from "@/agora/widgets/registry";

export function chartSpecForKind(kind: ChartSpecKind): ChartSpecV1 {
  const encodingsByKind: Partial<Record<ChartSpecKind, ChartSpecV1["encodings"]>> = {
    bar: {
      x: { field: "label", type: "nominal" },
      y: { field: "value", type: "quantitative" },
    },
    gauge: {
      label: { field: "metric", type: "nominal" },
      value: { field: "value", type: "quantitative" },
    },
    heatmap: {
      row: { field: "branch_cluster", type: "nominal" },
      column: { field: "trade_date", type: "temporal" },
      value: { field: "net_flow", type: "quantitative" },
    },
    line: {
      x: { field: "trade_date", type: "temporal" },
      y: { field: "value", type: "quantitative" },
    },
    metric: {
      label: { field: "metric", type: "nominal" },
      value: { field: "value", type: "quantitative" },
    },
    network: {
      source: { field: "source", type: "nominal" },
      target: { field: "target", type: "nominal" },
      value: { field: "weight", type: "quantitative" },
    },
    sankey: {
      source: { field: "source", type: "nominal" },
      target: { field: "target", type: "nominal" },
      value: { field: "flow", type: "quantitative" },
    },
    scatter: {
      x: { field: "probability", type: "quantitative" },
      y: { field: "expected_value", type: "quantitative" },
      size: { field: "liquidity", type: "quantitative" },
      color: { field: "confidence", type: "quantitative" },
    },
    table: {
      label: { field: "label", type: "nominal" },
      value: { field: "value", type: "quantitative" },
    },
    timeline: {
      time: { field: "event_time", type: "temporal" },
      label: { field: "event_label", type: "nominal" },
    },
  };
  return {
    spec_version: "1.0",
    kind,
    encodings: encodingsByKind[kind] ?? {},
    transforms: [],
    tooltip_fields: [],
    thresholds: [],
    click_action: { kind: "request_widget_revision" },
    options: {},
  };
}

function summarizeChartV2Node(node: ChartSpecV2_chart_node): string {
  if (node.node_type === "leaf") {
    const channels = Object.entries(node.encodings ?? {})
      .map(([channel, encoding]) => `${channel}:${encoding.field}`)
      .join(" · ");
    return channels ? `${node.kind} · ${channels}` : node.kind;
  }
  if (node.node_type === "layer") {
    const kinds = node.children.map((child) =>
      child.node_type === "leaf" ? child.kind : child.node_type,
    );
    return kinds.length ? `layer(${kinds.join("+")})` : "layer";
  }
  if (node.node_type === "facet") {
    return `facet(${node.facet.field}) · ${summarizeChartV2Node(node.child)}`;
  }
  return `concat(${node.direction}, ${node.children.length})`;
}

export function chartSpecPrimaryKind(spec: TradingRoomChartSpec | undefined): ChartSpecKind | null {
  if (!spec) return null;
  if (spec.spec_version === "2.0" || spec.spec_version === "2.1") {
    return spec.chart.node_type === "leaf" ? spec.chart.kind : null;
  }
  return spec.kind;
}

export function chartSpecSummary(spec: TradingRoomChartSpec | undefined): string {
  if (!spec) return "";
  if (spec.spec_version === "2.0" || spec.spec_version === "2.1") {
    return summarizeChartV2Node(spec.chart);
  }
  const channels = Object.entries(spec.encodings ?? {})
    .map(([channel, encoding]) => `${channel}:${encoding.field}`)
    .join(" · ");
  return channels ? `${spec.kind} · ${channels}` : spec.kind;
}
