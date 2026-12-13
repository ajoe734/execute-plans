import type { ChartSpecV1, ChartSpecV2 } from "@/lib/bff-v1/agora/types";
import type { AnyWidgetRegistryEntry, WidgetRendererAdapter } from "../registry";

export type ChartDataRow = Record<string, unknown>;
export type ChartInteraction = NonNullable<ChartSpecV1["click_action"]>;
export type RenderableChartSpec = ChartSpecV1 | ChartSpecV2;

/**
 * Exact compatible locked Vega package tuple verified under strict Caddy CSP
 * (no `unsafe-eval`) with `vega-interpreter` AST execution (SD_FREEZE_VEGA_LITE §2.2).
 */
export const VEGA_DEPENDENCY_PINS = {
  vega_lite: "6.5.0",
  vega: "6.4.0",
  vega_interpreter: "2.3.2",
} as const;

export type VegaSelectionKind = "point" | "interval";

export interface ChartSelectionEvent {
  type: "selection.changed" | "selection.cleared";
  sourceWidgetId: string;
  groupId: string;
  selectionId: string;
  selectionType: VegaSelectionKind;
  revision: number;
  fields: string[];
  value: Record<string, unknown> | null;
}

export interface ChartAdapterProps {
  spec: RenderableChartSpec;
  rows: ChartDataRow[];
  height: number;
  widgetId?: string;
  widgetType?: string;
  dataSource?: string;
  registryEntry?: AnyWidgetRegistryEntry;
  registryVersion?: string;
  language?: string;
  timezone?: string;
  externalSelection?: ChartSelectionEvent | null;
  onSelectionChange?: (event: ChartSelectionEvent) => void;
  onRenderError?: (code: string, detail: string) => void;
}

export interface ResolvedChartAdapter {
  ok: true;
  adapter: Exclude<WidgetRendererAdapter, "recharts" | "plugin">;
  registryEntry?: AnyWidgetRegistryEntry;
}

export interface RejectedChartAdapter {
  ok: false;
  state: "compatibility_unavailable";
  code: string;
  message: string;
}

export type ChartAdapterResolution = ResolvedChartAdapter | RejectedChartAdapter;
