import type {
  AgoraDataV2_FactorSeriesQueryV2,
  AgoraDataV2_TradingSourceQueryV2,
  AgoraDataV2_WidgetDataQueryRequestV2,
  ChartSpecV1,
  ChartSpecV2,
  ChartSpecV2_1,
  ChartSpecV2_interaction,
  WidgetDataQueryRequest,
  WidgetDataQueryResponse,
  WidgetSpecV2,
  WidgetSpecV2_1,
  WidgetSpecV2_2,
} from "./types";

export type {
  AgoraDataV2_FactorSeriesQueryV2,
  AgoraDataV2_TradingSourceQueryV2,
  AgoraDataV2_WidgetDataQueryRequestV2,
  ChartSpecV1,
  ChartSpecV2,
  ChartSpecV2_1,
  WidgetSpecV2,
  WidgetSpecV2_1,
  WidgetSpecV2_2,
};

export type TradingDataQueryStatusV2 = "ok" | "degraded" | "unavailable" | "denied";

export interface TradingDataQueryResponseV2 extends Omit<WidgetDataQueryResponse, "status"> {
  status: TradingDataQueryStatusV2;
}

export type TradingDataQueryRequestV2 = AgoraDataV2_WidgetDataQueryRequestV2;
export type TradingDataQueryInput = TradingDataQueryRequestV2 | WidgetDataQueryRequest;

export type DataAvailabilityStatus = "complete" | "partial" | "unavailable";

export type ChartSpecKind = ChartSpecV1["kind"];
export type ChartEncoding = ChartSpecV1["encodings"][string];
export type ChartEncodingType = ChartEncoding["type"];
export type ChartTransformType = NonNullable<ChartSpecV1["transforms"]>[number]["type"];
export type WidgetInteraction = NonNullable<ChartSpecV1["click_action"]>;
export type WidgetInteractionKind = WidgetInteraction["kind"];
export type TradingRoomChartSpec =
  | ChartSpecV1
  | ((ChartSpecV2 | ChartSpecV2_1) & { encodings?: Record<string, ChartEncoding> });
export type TradingRoomWidgetInteraction =
  | WidgetInteraction
  | (ChartSpecV2_interaction & { params?: Record<string, unknown> });

export interface TradingRoomRegistryPin {
  version?: string;
  checksum?: string;
}

export interface TradingRoomWidgetPluginPin {
  plugin_id: string;
  plugin_version: string;
  artifact_digest: string;
  host_api_version: string;
  config?: Record<string, unknown>;
}

export interface WidgetPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  maxWidth?: number;
  maxHeight?: number;
}

export interface WidgetSize {
  width: number;
  height: number;
}

export interface TradingRoomDependencyPins {
  registry?: TradingRoomRegistryPin;
  plugin?: WidgetSpecV2_2["dependency_pins"]["plugin"];
  vega?: WidgetSpecV2_2["dependency_pins"]["vega"];
}

export interface TradingRoomWidgetSpec {
  id: string;
  widgetType: string;
  title: string;
  purpose: string;
  whyIncluded: string;
  dataSource: string;
  dataAvailability?: DataAvailabilityStatus;
  specVersion?: "2.0" | "2.1" | "2.2";
  spec_version?: "2.0" | "2.1" | "2.2";
  registryVersion?: string;
  registry_version?: string;
  registryChecksum?: string;
  registry_checksum?: string;
  dependencyPins?: TradingRoomDependencyPins;
  dependency_pins?: TradingRoomDependencyPins;
  renderMode?: "builtin" | "chart_spec" | "plugin";
  render_mode?: "builtin" | "chart_spec" | "plugin";
  rendererAdapter?: "echarts" | "recharts" | "builtin" | "vega_lite";
  renderer_adapter?: "echarts" | "recharts" | "builtin" | "vega_lite";
  plugin?: TradingRoomWidgetPluginPin | null;
  query: {
    filters?: Record<string, unknown>;
    params?: Record<string, unknown>;
    sort?: Record<string, "asc" | "desc">;
    limit?: number;
    window?: string;
    strategy_id?: string;
    rule_ref?: string;
    rule_digest?: string;
    evaluator_semantics_version?: string;
    dataset_ref?: string;
    instrument?: string;
    frequency?: string;
  };
  chartSpec?: TradingRoomChartSpec;
  interactions: TradingRoomWidgetInteraction[];
  placement: WidgetPlacement;
  minSize: WidgetSize;
  maxSize: WidgetSize;
  sensitivity: "public_market" | "user_private" | "broker_sensitive" | "restricted";
  visible?: boolean;
}

export interface TradingRoomViewSpec {
  id: string;
  title: string;
  purpose: string;
  order: number;
  layoutTemplate: string;
  thumbnailRef?: string;
  widgetCount: number;
  rationale?: string;
  dataAvailability?: DataAvailabilityStatus;
  warnings?: string[];
  widgets: TradingRoomWidgetSpec[];
}

export interface DataAvailabilitySummary {
  status: DataAvailabilityStatus;
  sources: Array<{
    dataSource: string;
    status: DataAvailabilityStatus;
    reason?: string;
  }>;
}

export interface PersonalizationSummary {
  status: "applied" | "not_applied";
  items: Array<{
    key: string;
    value: unknown;
  }>;
}

export interface TradingRoomWorkspaceProposal {
  strategyId: string;
  strategyVersion: string;
  proposalId: string;
  generatedAt: string;
  status: "generating" | "preview" | "accepted" | "cancelled" | "superseded";
  registryVersion?: string;
  registry_version?: string;
  registryChecksum?: string;
  registry_checksum?: string;
  views: TradingRoomViewSpec[];
  rationale: string;
  dataAvailability: DataAvailabilitySummary;
  warnings: string[];
  personalizationApplied: PersonalizationSummary;
}

export interface TradingRoomWorkspace {
  id: string;
  userId: string;
  strategyId: string;
  strategyVersion: string;
  dashboardVersion: number;
  activeViewId: string;
  registryVersion?: string;
  registry_version?: string;
  registryChecksum?: string;
  registry_checksum?: string;
  views: TradingRoomViewSpec[];
  status: "generating" | "preview" | "editing" | "active" | "stale" | "archived";
  generatedBy: "trading_servant" | "user_modified" | "learned_personalization";
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceLayoutOperation {
  kind:
    | "move_widget"
    | "resize_widget"
    | "remove_widget"
    | "add_registered_widget"
    | "replace_chart_spec"
    | "update_widget_query";
  widgetId?: string;
  payload: Record<string, unknown>;
}

export interface WidgetRevisionProposal {
  id: string;
  workspaceId: string;
  viewId: string;
  widgetId: string;
  instruction: string;
  beforeSpec: TradingRoomWidgetSpec;
  proposedSpec: TradingRoomWidgetSpec;
  rationale: string;
  warnings: string[];
  dataAvailability: DataAvailabilityStatus;
  status: "preview" | "accepted" | "rejected" | "superseded";
}

export interface WorkspaceChangeLogEntry {
  changedAt: string;
  changedBy: string;
  reason: string;
  affectedViews: string[];
  affectedWidgets: string[];
  effectEvaluation: string;
  rollbackAvailable: boolean;
  sourceRevisionProposalId?: string | null;
  rollbackOfVersionId?: string | null;
}

export interface TradingRoomDashboardVersion {
  id: string;
  userId: string;
  strategyId: string;
  strategyVersion: string;
  dashboardVersion: number;
  generatedBy: "trading_servant" | "user_modified" | "learned_personalization";
  previousVersionId: string | null;
  changeSummary: string;
  views: TradingRoomViewSpec[];
  createdAt: string;
  status: "active" | "superseded" | "rolled_back" | "archived";
  changeLog: WorkspaceChangeLogEntry;
}
