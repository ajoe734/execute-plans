import type {
  ChartSpecV1,
  ChartSpecV2,
  WidgetSpecV2,
  WidgetSpecV2_1,
} from "./types";

export type { ChartSpecV1, ChartSpecV2, WidgetSpecV2, WidgetSpecV2_1 };

export type DataAvailabilityStatus = "complete" | "partial" | "unavailable";

export type ChartSpecKind = ChartSpecV1["kind"];
export type ChartEncoding = ChartSpecV1["encodings"][string];
export type ChartEncodingType = ChartEncoding["type"];
export type ChartTransformType = NonNullable<ChartSpecV1["transforms"]>[number]["type"];
export type WidgetInteraction = NonNullable<ChartSpecV1["click_action"]>;
export type WidgetInteractionKind = WidgetInteraction["kind"];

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

export interface TradingRoomWidgetSpec {
  id: string;
  widgetType: string;
  title: string;
  purpose: string;
  whyIncluded: string;
  dataSource: string;
  dataAvailability?: DataAvailabilityStatus;
  query: {
    filters: Record<string, unknown>;
    sort?: Record<string, "asc" | "desc">;
    limit?: number;
    window?: string;
  };
  chartSpec: ChartSpecV1;
  interactions: WidgetInteraction[];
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
