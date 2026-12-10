import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";
import "@/i18n";
import GridLayout, { type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";

import type {
  PersonalizationEvent,
} from "@/lib/bff-v1/agora/types";
import type {
  TradingRoomDashboardVersion,
  TradingRoomWidgetSpec,
  TradingRoomWorkspace,
  WorkspaceLayoutOperation,
} from "@/lib/bff-v1/agora/tradingRoomTypes";
import {
  getTradingRoomWorkspaceWithMeta,
  listTradingRoomWorkspaceVersions,
  patchTradingRoomWorkspaceLayout,
  rollbackTradingRoomWorkspaceVersion,
  type TradingRoomWorkspaceResult,
  type TradingDecisionEvent,
  type TradingRoomRiskSummary,
  type TradingRoomStrategyEntry,
  type TradingRoomStreamMode,
} from "@/lib/bff-v1/agora/tradingRoom";
import {
  listLibraryInstallations,
  type LibraryInstallation,
  type LibraryWorkspaceApplyResult,
} from "@/lib/bff-v1/agora/library";
import {
  CHART_SPEC_KINDS,
  getActiveWidgetTypes,
  getWidgetRegistryEntry,
  isChartSpecKind,
  WIDGET_REGISTRY_VERSION,
  type ChartSpecKind,
  type WidgetRegistryEntry,
} from "@/agora/widgets/registry";
import ChartSpecRenderer, { type ChartSelectionEvent } from "@/agora/widgets/ChartSpecRenderer";
import { SelectionSyncCoordinator } from "@/agora/widgets/adapters/selectionSync";
import type { PluginInteractionEvent } from "@/agora/plugins/hostApi";
import type { PluginPin } from "@/agora/plugins/PluginRuntime";
import { useWidgetData } from "@/agora/widgets/useWidgetData";
import { FACTOR_EVALUATOR_SEMANTICS_VERSION } from "@/agora/widgets/WidgetDataResolver";
import { DecisionQueueWidget, isDecisionQueueWidget } from "@/agora/widgets/DecisionQueueWidget";
import { PositionActionQueueWidget, isPositionActionQueueWidget } from "@/agora/widgets/PositionActionQueueWidget";

/** strategyId the BFF gives the trader's default desk workspace (no strategy). */
export const DESK_WORKSPACE_STRATEGY_ID = "__desk__";
import {
  formatSensitivityLabel,
  resolveRecordRegistryPin,
  safeWarningText,
  validateTradingRoomWidgetSpec,
} from "./workspaceValidation";
import { chartSpecForKind, chartSpecPrimaryKind, chartSpecSummary } from "./workspaceChartSpec";
import WorkspaceWidgetRevisionDrawer from "./WorkspaceWidgetRevisionDrawer";
import {
  LibraryBrowserPanel,
  LibraryInstallBindingDialog,
  LibrarySavePublishDialog,
  type LibraryApplyMode,
  type LibraryBrowserTab,
} from "@/agora/library";
import {
  agoraCopy,
  libraryCopy,
  pluginBlockCopy,
  widgetDataReasonCopy,
  widgetDataStateCopy,
} from "@/agora/i18n";
import { useIsNarrowViewport } from "@/agora/responsive";

const GRID_COLS = 12;
/** Used only until the container has a measurable width (e.g. no layout engine). */
const DEFAULT_GRID_WIDTH = 1320;
/** 12 columns of at least 48 px plus the 12 px gaps and outer padding. */
const MIN_GRID_WIDTH = 12 * 48 + 13 * 12;
const ROW_HEIGHT = 74;
const COLORS = {
  accent: "#e8b750",
  border: "#2a2e38",
  borderStrong: "#3a4254",
  danger: "#ff6b6b",
  good: "#56d98b",
  muted: "#8c96a6",
  panel: "#171b22",
  panelElevated: "#1e2330",
  panelInset: "#11151d",
  text: "#f0ece4",
  textSoft: "#c4ccda",
  warning: "#f0b84d",
};

type SaveState = "idle" | "saving" | "error";

export interface WorkspaceGridEditorProps {
  initialEtag?: string | null;
  initialWorkspace: TradingRoomWorkspace;
  onWorkspaceChange?: (result: TradingRoomWorkspaceResult) => void;
  strategy?: TradingRoomStrategyEntry;
  workspaceEvents?: TradingDecisionEvent[];
  riskSummary?: TradingRoomRiskSummary;
  dataCutoff?: string;
  onBackToWorkshop?: () => void;
  onSwitchStrategy?: () => void;
  /** Open directly in edit mode (e.g. from 先調整版面 on the proposal preview). */
  initialEditMode?: boolean;
  /** Live decision-queue transport state (SSE or bounded polling). */
  streamMode?: TradingRoomStreamMode;
  /** When the decision queue last changed. */
  queueUpdatedAt?: string | null;
  onSelectDecisionEvent?: (decisionEventId: string) => void;
  /** Aggregate position summaries shown by the position_action_queue widget. */
  positionSummaries?: unknown[];
}

function newUUID(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Grid width follows its container. Placements are saved in grid columns, so a
 * width change only rescales the columns and never produces a layout edit.
 */
function useContainerGridWidth() {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(DEFAULT_GRID_WIDTH);
  useLayoutEffect(() => {
    if (!node) return;
    const measure = () => {
      if (node.clientWidth > 0) setWidth(Math.max(MIN_GRID_WIDTH, node.clientWidth));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, width] as const;
}

function cloneWorkspace(workspace: TradingRoomWorkspace): TradingRoomWorkspace {
  return JSON.parse(JSON.stringify(workspace)) as TradingRoomWorkspace;
}

function sortedViews(workspace: TradingRoomWorkspace) {
  return [...workspace.views].sort((a, b) => a.order - b.order);
}

function layoutFromWidgets(widgets: TradingRoomWidgetSpec[]): Layout[] {
  return widgets.map((widget) => {
    const placement = widget.placement;
    return {
      i: widget.id,
      x: placement.x,
      y: placement.y,
      w: placement.width,
      h: placement.height,
      minW: placement.minWidth ?? widget.minSize.width,
      minH: placement.minHeight ?? widget.minSize.height,
      maxW: placement.maxWidth ?? widget.maxSize.width,
      maxH: placement.maxHeight ?? widget.maxSize.height,
    };
  });
}

function maxViewY(widgets: TradingRoomWidgetSpec[]): number {
  return widgets.reduce(
    (max, widget) => Math.max(max, widget.placement.y + widget.placement.height),
    0,
  );
}

function updateWorkspaceWidget(
  workspace: TradingRoomWorkspace,
  widgetId: string,
  updater: (widget: TradingRoomWidgetSpec) => TradingRoomWidgetSpec,
): TradingRoomWorkspace {
  return {
    ...workspace,
    views: workspace.views.map((view) => ({
      ...view,
      widgets: view.widgets.map((widget) => (widget.id === widgetId ? updater(widget) : widget)),
    })),
  };
}

function updateWorkspaceView(
  workspace: TradingRoomWorkspace,
  viewId: string,
  updater: (widgets: TradingRoomWidgetSpec[]) => TradingRoomWidgetSpec[],
): TradingRoomWorkspace {
  return {
    ...workspace,
    views: workspace.views.map((view) => {
      if (view.id !== viewId) return view;
      const widgets = updater(view.widgets);
      return { ...view, widgetCount: widgets.length, widgets };
    }),
  };
}

function makePersonalizationEvent(
  event: Omit<PersonalizationEvent, "event_id" | "occurred_at" | "operator_id" | "source" | "spec_version">,
): PersonalizationEvent {
  return {
    spec_version: "1.0",
    event_id: newUUID(),
    occurred_at: new Date().toISOString(),
    operator_id: "trading-room",
    source: "operator_action",
    ...event,
  };
}

function affectedWidgets(operations: WorkspaceLayoutOperation[]): string[] {
  return operations.flatMap((operation) => operation.widgetId ? [operation.widgetId] : []);
}

function mutationErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  return fallback;
}

function AddWidgetLibrary({
  onAdd,
  onBrowseLibrary,
  onClose,
}: {
  onAdd: (entry: WidgetRegistryEntry) => void;
  onBrowseLibrary?: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const entries = getActiveWidgetTypes()
    .map((widgetType) => getWidgetRegistryEntry(widgetType))
    .filter((entry): entry is WidgetRegistryEntry => Boolean(entry));
  const grouped = entries.reduce<Record<string, WidgetRegistryEntry[]>>((acc, entry) => {
    const category = entry.category || "General";
    acc[category] = [...(acc[category] || []), entry];
    return acc;
  }, {});

  return (
    <DialogPrimitive.Root
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      open
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          style={{ background: "rgba(6, 8, 14, 0.36)", inset: 0, position: "fixed", zIndex: 19 }}
        />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          data-testid="workspace-add-widget-library"
          onCloseAutoFocus={(event) => {
            const previousFocus = previousFocusRef.current;
            if (previousFocus?.isConnected) {
              event.preventDefault();
              previousFocus.focus();
            }
          }}
          onOpenAutoFocus={() => {
            previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          style={{
            background: COLORS.panelElevated,
            border: `1px solid ${COLORS.borderStrong}`,
            borderRadius: 8,
            boxShadow: "0 18px 42px rgba(0, 0, 0, 0.42)",
            display: "flex",
            flexDirection: "column",
            maxHeight: 520,
            overflow: "auto",
            padding: 12,
            position: "fixed",
            right: 16,
            top: 116,
            width: 360,
            zIndex: 20,
          }}
        >
          <header style={{ alignItems: "center", display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
            <DialogPrimitive.Title asChild>
              <strong style={{ color: COLORS.text, fontSize: 13 }}>{t("agora.tradingRoom.editor.addWidget")}</strong>
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <button aria-label={t("agora.tradingRoom.editor.closeLibrary")} style={plainButtonStyle} type="button">
                ×
              </button>
            </DialogPrimitive.Close>
          </header>

          {onBrowseLibrary ? (
            <button
              data-testid="workspace-add-open-library"
              onClick={onBrowseLibrary}
              style={{ ...secondaryButtonStyle, marginBottom: 8, width: "100%" }}
              type="button"
            >
              {libraryCopy(i18n.language, "browseLibraryFromAddDialog")}
            </button>
          ) : null}

          {Object.entries(grouped).map(([category, categoryEntries]) => (
            <section key={category} style={{ marginTop: 10 }}>
              <div style={{ color: COLORS.muted, fontSize: 11, fontWeight: 800, textTransform: "uppercase" }}>
                {category}
              </div>
              <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
                {categoryEntries.map((entry) => (
                  <button
                    data-testid={`workspace-add-widget-${entry.widget_type}`}
                    key={entry.widget_type}
                    onClick={() => onAdd(entry)}
                    style={{
                      background: COLORS.panel,
                      border: `1px solid ${COLORS.border}`,
                      borderRadius: 6,
                      color: COLORS.textSoft,
                      cursor: "pointer",
                      fontSize: 12,
                      padding: "8px 10px",
                      textAlign: "left",
                    }}
                    type="button"
                  >
                    <span style={{ color: COLORS.text, display: "block", fontWeight: 700 }}>{entry.display_name}</span>
                    <span>{entry.description}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

type PinnedRegistryCarrier = {
  registry_version?: string;
  registryVersion?: string;
  dependency_pins?: {
    registry?: {
      version?: string;
    };
  };
};

type PluginPinCarrier = {
  render_mode?: string;
  renderMode?: string;
  plugin?: PluginPin | null;
};

/**
 * Maps a canonical plugin interaction (`{event_version, kind, params}`) to a real Workspace action.
 * Only `filter_workspace` is wired, and only against a `filter_workspace` interaction the widget itself declares
 * (its group_id is taken from that declaration, never from the plugin). Returns the selection to publish, or null
 * when the event is not an actionable, declared interaction.
 */
export function pluginInteractionToSelection(
  widget: Pick<TradingRoomWidgetSpec, "id" | "interactions">,
  event: PluginInteractionEvent,
): ChartSelectionEvent | null {
  if (event?.event_version !== "1.0" || event.kind !== "filter_workspace") return null;
  const declared = (widget.interactions ?? []).find((it) => (it as { kind?: string }).kind === "filter_workspace") as
    | { args?: { group_id?: unknown } }
    | undefined;
  const groupId = declared?.args?.group_id;
  if (typeof groupId !== "string" || !groupId) return null;
  const { fields, values } = event.params ?? {};
  if (
    !Array.isArray(fields) ||
    fields.length < 1 ||
    fields.length > 4 ||
    !fields.every((f): f is string => typeof f === "string" && f.length > 0)
  ) {
    return null;
  }
  const vals = Array.isArray(values) ? values : [];
  if (vals.length > 200) return null;
  const cleared = vals.length === 0;
  return {
    type: cleared ? "selection.cleared" : "selection.changed",
    sourceWidgetId: widget.id,
    groupId,
    selectionId: `plugin:${widget.id}`,
    selectionType: "point",
    revision: 0,
    fields: fields as string[],
    value: cleared ? null : Object.fromEntries((fields as string[]).map((f) => [f, vals])),
  };
}

/** WidgetSpec 2.1 plugin pin carried on the record; absent for every non-plugin widget. */
export function resolveWidgetPluginPin(
  widget: TradingRoomWidgetSpec,
): { renderMode: "plugin"; plugin: PluginPin | null } | null {
  const record = widget as TradingRoomWidgetSpec & PluginPinCarrier;
  if ((record.render_mode ?? record.renderMode) !== "plugin") return null;
  return { renderMode: "plugin", plugin: record.plugin ?? null };
}

/**
 * Resolve the record-pinned widget registry version for a widget/workspace.
 * Preserves explicit pins (`widget_registry.v2`, `widget_registry.v1`, etc.)
 * and falls back to `WIDGET_REGISTRY_VERSION` only for legacy v1 records with
 * no explicit pin. Never resolves `"latest"`.
 */
export function resolveRecordPinnedRegistryVersion(
  widget: TradingRoomWidgetSpec,
  workspace?: TradingRoomWorkspace | null,
): string {
  const widgetRecord = widget as TradingRoomWidgetSpec & PinnedRegistryCarrier;
  const workspaceRecord = (workspace ?? null) as (TradingRoomWorkspace & PinnedRegistryCarrier) | null;
  const candidate =
    widgetRecord.registry_version ??
    widgetRecord.registryVersion ??
    widgetRecord.dependency_pins?.registry?.version ??
    workspaceRecord?.registry_version ??
    workspaceRecord?.registryVersion;
  if (typeof candidate === "string" && candidate.trim().length > 0) {
    return candidate.trim();
  }
  return WIDGET_REGISTRY_VERSION;
}

const FACTOR_SERIES_PARAM_KEYS = [
  "rule_ref",
  "rule_digest",
  "evaluator_semantics_version",
  "dataset_ref",
  "instrument",
  "frequency",
  "window",
] as const;

/**
 * Extract canonical Data V2 query params from a widget spec for
 * `POST /bff/agora/trading-data/query`.
 * - For `factor_series` (`agora.factor.series`): keeps only the closed
 *   `FactorSeriesQueryV2` fields and sets `evaluator_semantics_version` to
 *   `"factor_rule_eval.v2"` when omitted.
 * - For ordinary sources: emits closed `TradingSourceQueryV2` (`strategy_id`, `limit`).
 */
export function extractWidgetQueryParams(widget: TradingRoomWidgetSpec): Record<string, unknown> {
  const rawQuery = widget.query as TradingRoomWidgetSpec["query"] & Record<string, unknown>;
  const merged: Record<string, unknown> = {};
  if (rawQuery?.filters && typeof rawQuery.filters === "object" && !Array.isArray(rawQuery.filters)) {
    for (const [key, value] of Object.entries(rawQuery.filters)) {
      if (value !== undefined) merged[key] = value;
    }
  }
  if (rawQuery?.params && typeof rawQuery.params === "object" && !Array.isArray(rawQuery.params)) {
    for (const [key, value] of Object.entries(rawQuery.params)) {
      if (value !== undefined) merged[key] = value;
    }
  }
  if (widget.widgetType === "factor_series" || widget.dataSource === "agora.factor.series") {
    const factorParams: Record<string, unknown> = {};
    for (const key of FACTOR_SERIES_PARAM_KEYS) {
      const candidate = rawQuery?.[key] !== undefined ? rawQuery[key] : merged[key];
      if (candidate !== undefined) factorParams[key] = candidate;
    }
    if (
      typeof factorParams.evaluator_semantics_version !== "string" ||
      factorParams.evaluator_semantics_version.trim().length === 0
    ) {
      factorParams.evaluator_semantics_version = FACTOR_EVALUATOR_SEMANTICS_VERSION;
    }
    return factorParams;
  }

  const ordinaryParams: Record<string, unknown> = {};
  const strategyIdCandidate =
    typeof rawQuery?.strategy_id === "string" && rawQuery.strategy_id.trim().length > 0
      ? rawQuery.strategy_id.trim()
      : typeof merged.strategy_id === "string" && merged.strategy_id.trim().length > 0
        ? merged.strategy_id.trim()
        : undefined;
  if (strategyIdCandidate !== undefined) {
    ordinaryParams.strategy_id = strategyIdCandidate;
  }
  const limitCandidate = rawQuery?.limit !== undefined ? rawQuery.limit : merged.limit;
  if (
    typeof limitCandidate === "number" &&
    Number.isInteger(limitCandidate) &&
    limitCandidate >= 1 &&
    limitCandidate <= 10_000
  ) {
    ordinaryParams.limit = limitCandidate;
  }
  return ordinaryParams;
}

function WorkspaceWidgetCard({
  editMode,
  selected = false,
  onSelect,
  streamMode,
  queueUpdatedAt,
  onSelectDecisionEvent,
  menuOpen,
  onChangeChart,
  onDuplicate,
  onMenuToggle,
  onRemove,
  onRequestRevision,
  onSaveToLibrary,
  revokedInstallation,
  onManageRevoked,
  widget,
  workspace,
  workspaceEtag = null,
  workspaceEvents = [],
  positionSummaries,
  strategyId,
  dataCutoff,
  onSelectionEvent,
  activeGroupSelections,
}: {
  strategyId?: string | null;
  dataCutoff?: string | null;
  editMode: boolean;
  menuOpen: boolean;
  onChangeChart: (kind: ChartSpecKind) => void;
  onDuplicate: () => void;
  onMenuToggle: () => void;
  onRemove: () => void;
  onRequestRevision: () => void;
  onSaveToLibrary?: () => void;
  revokedInstallation?: LibraryInstallation | null;
  onManageRevoked?: (installation: LibraryInstallation) => void;
  widget: TradingRoomWidgetSpec;
  workspace?: TradingRoomWorkspace;
  /** Workspace ETag: the BE status context revision. Absent => plugins fail closed. */
  workspaceEtag?: string | null;
  workspaceEvents?: TradingDecisionEvent[];
  positionSummaries?: unknown[];
  selected?: boolean;
  onSelect?: () => void;
  streamMode?: TradingRoomStreamMode;
  queueUpdatedAt?: string | null;
  onSelectDecisionEvent?: (decisionEventId: string) => void;
  onSelectionEvent?: (event: ChartSelectionEvent) => void;
  activeGroupSelections?: Readonly<Record<string, ChartSelectionEvent>>;
}) {
  const { t, i18n } = useTranslation();
  // Resolve the record's pinned (registryVersion, registryChecksum) BEFORE validation
  // via the single canonical WidgetSpec + Registry validator.
  const pinnedResolution = resolveRecordRegistryPin(widget, workspace);
  const validation = validateTradingRoomWidgetSpec(widget, workspace);
  const pinnedRegistryVersion = pinnedResolution.version;
  const pinnedRegistryChecksum = pinnedResolution.ok ? pinnedResolution.checksum : null;
  const entry = validation.entry;
  const chartKinds: ChartSpecKind[] = entry?.allowed_chart_kinds
    ? (entry.allowed_chart_kinds as readonly string[]).filter(isChartSpecKind)
    : [...CHART_SPEC_KINDS];
  const widgetParams = extractWidgetQueryParams(widget);
  const pluginMode = resolveWidgetPluginPin(widget);
  const isPlugin = pluginMode?.renderMode === "plugin";
  const resolvedRendererAdapter = widget.renderer_adapter ?? widget.rendererAdapter;
  const currentChartKind = chartSpecPrimaryKind(widget.chartSpec);
  const refreshToken = workspaceEvents.map((ev) => `${ev.decision_event_id}:${ev.state}`).join("|");
  // Plugin widgets own their single resolver query inside PluginWidgetHost; the card must not issue a second one.
  const resolved = useWidgetData({
    widgetType: widget.widgetType,
    strategyId,
    cutoff: dataCutoff,
    params: widgetParams,
    dataSource: widget.dataSource,
    registryVersion: pinnedRegistryVersion,
    registryChecksum: pinnedRegistryChecksum,
    refreshToken,
    enabled:
      validation.ok &&
      !revokedInstallation &&
      !isPlugin &&
      !isDecisionQueueWidget(widget.widgetType) &&
      !isPositionActionQueueWidget(widget.widgetType) &&
      widget.dataAvailability !== "unavailable",
  });
  const reasonDetail = widgetDataReasonCopy(i18n.language, resolved.reason);
  const resolvedAvailability =
    widget.dataAvailability === "unavailable" || (!isPlugin && (resolved.state === "denied" || resolved.state === "unavailable"))
      ? "unavailable"
      : !isPlugin && resolved.state === "loading"
        ? "partial"
        : widget.dataAvailability;

  return (
    <section
      aria-label={t("agora.tradingRoom.editor.selectWidget", { title: agoraCopy(t, undefined, widget.title) })}
      data-selected={selected ? "true" : "false"}
      data-testid={`workspace-widget-${widget.id}`}
      onClick={(event) => {
        onSelect?.();
        if (editMode) return;
        const target = event.target;
        if (target instanceof HTMLElement && target.closest("button")) return;
        onRequestRevision();
      }}
      onFocus={() => onSelect?.()}
      // The grid's drag handling swallows the click that follows a mouse press
      // in edit mode, so selection (the 交代僕人 target) is taken on press.
      onMouseDownCapture={() => onSelect?.()}
      onKeyDown={(event) => {
        if (editMode) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onRequestRevision();
        }
      }}
      role={editMode ? undefined : "button"}
      style={{
        background: COLORS.panel,
        border: `1px solid ${selected ? COLORS.accent : COLORS.border}`,
        borderRadius: 8,
        boxShadow: selected ? "0 0 0 1px rgba(232, 183, 80, 0.45)" : undefined,
        cursor: editMode ? "default" : "pointer",
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
      }}
      tabIndex={editMode ? undefined : 0}
    >
      <header
        className="workspace-widget-drag-handle"
        style={{
          alignItems: "center",
          borderBottom: `1px solid ${COLORS.border}`,
          cursor: editMode ? "grab" : "default",
          display: "flex",
          gap: 10,
          justifyContent: "space-between",
          minHeight: 42,
          padding: "8px 10px",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <h3 style={{ color: COLORS.text, fontSize: 13, fontWeight: 800, margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {agoraCopy(t, undefined, widget.title)}
          </h3>
          <div style={{ color: COLORS.muted, fontSize: 11 }}>
            {validation.title} · {formatSensitivityLabel(widget.sensitivity)}
          </div>
        </div>
        <div
          onMouseDown={(event) => event.stopPropagation()}
          style={{ alignItems: "center", display: "flex", gap: 6, position: "relative" }}
        >
          <span
            style={{
              background: validation.ok ? "rgba(86, 217, 139, 0.13)" : "rgba(255, 107, 107, 0.13)",
              border: `1px solid ${validation.ok ? "rgba(86, 217, 139, 0.42)" : "rgba(255, 107, 107, 0.42)"}`,
              borderRadius: 999,
              color: validation.ok ? COLORS.good : COLORS.danger,
              fontSize: 10,
              fontWeight: 800,
              padding: "3px 7px",
            }}
          >
            {validation.ok ? t("agora.tradingRoom.editor.validated") : t("agora.tradingRoom.editor.needsReview")}
          </span>
          {editMode ? (
            <button
              aria-label={t("agora.tradingRoom.editor.widgetMenu", { title: agoraCopy(t, undefined, widget.title) })}
              data-testid={`workspace-widget-menu-${widget.id}`}
              onClick={onMenuToggle}
              style={plainButtonStyle}
              type="button"
            >
              ⋮
            </button>
          ) : null}
          {menuOpen ? (
            <div
              data-testid={`workspace-widget-menu-panel-${widget.id}`}
              style={{
                background: COLORS.panelElevated,
                border: `1px solid ${COLORS.borderStrong}`,
                borderRadius: 8,
                boxShadow: "0 18px 42px rgba(0, 0, 0, 0.42)",
                display: "grid",
                gap: 4,
                padding: 8,
                position: "absolute",
                right: 0,
                top: 28,
                width: 220,
                zIndex: 15,
              }}
            >
              <button onClick={onRequestRevision} style={menuButtonStyle} type="button">{t("agora.tradingRoom.editor.askServant")}</button>
              {onSaveToLibrary ? (
                <button
                  data-testid={`workspace-widget-save-library-${widget.id}`}
                  onClick={onSaveToLibrary}
                  style={menuButtonStyle}
                  type="button"
                >
                  {libraryCopy(i18n.language, "saveWidgetAction")}
                </button>
              ) : null}
              <button onClick={onDuplicate} style={menuButtonStyle} type="button">{t("agora.tradingRoom.editor.duplicateWidget")}</button>
              <button onClick={onRemove} style={dangerMenuButtonStyle} type="button">{t("agora.tradingRoom.editor.removeWidget")}</button>
              <div style={{ borderTop: `1px solid ${COLORS.border}`, marginTop: 4, paddingTop: 6 }}>
                <div style={{ color: COLORS.muted, fontSize: 11, fontWeight: 800, marginBottom: 4 }}>
                  {t("agora.tradingRoom.editor.changeChart")}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {chartKinds.map((kind) => (
                    <button
                      data-testid={`workspace-change-chart-${widget.id}-${kind}`}
                      key={kind}
                      onClick={() => onChangeChart(kind)}
                      style={{
                        ...chipButtonStyle,
                        background: currentChartKind === kind ? "rgba(232, 183, 80, 0.14)" : COLORS.panel,
                        color: currentChartKind === kind ? COLORS.accent : COLORS.textSoft,
                      }}
                      type="button"
                    >
                      {kind}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </header>
      <div style={{ color: COLORS.muted, display: "flex", flexWrap: "wrap", gap: 6, fontSize: 10, padding: "4px 10px", borderBottom: `1px dotted ${COLORS.border}` }}>
        <span style={{ color: COLORS.textSoft }}>{agoraCopy(t, undefined, widget.purpose)}</span>
        <span>·</span>
        <span>{widget.dataSource}</span>
        <span>·</span>
        <span>{chartSpecSummary(widget.chartSpec)}</span>
      </div>
      <div style={{ minHeight: 0, flex: 1, padding: "0 10px 10px" }}>
        {revokedInstallation ? (
          <div
            data-testid={`workspace-widget-revoked-blocked-${widget.id}`}
            role="alert"
            style={{
              background: "rgba(255, 107, 107, 0.12)",
              border: `1px solid ${COLORS.danger}`,
              borderRadius: 6,
              color: COLORS.danger,
              display: "grid",
              gap: 6,
              fontSize: 12,
              marginTop: 8,
              padding: 10,
            }}
          >
            <strong>{pluginBlockCopy(i18n.language, "revoked")}</strong>
            <div style={{ color: COLORS.textSoft, fontSize: 11 }}>
              {libraryCopy(i18n.language, "revokedBannerBody")}
            </div>
            {onManageRevoked ? (
              <div>
                <button
                  data-testid={`workspace-widget-revoked-replace-${widget.id}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onManageRevoked(revokedInstallation);
                  }}
                  style={secondaryButtonStyle}
                  type="button"
                >
                  {revokedInstallation.updateAvailable
                    ? libraryCopy(i18n.language, "chooseReplacementAction")
                    : libraryCopy(i18n.language, "uninstallAction")}
                </button>
              </div>
            ) : null}
          </div>
        ) : validation.ok && isPositionActionQueueWidget(widget.widgetType) ? (
          <PositionActionQueueWidget
            key={strategyId ?? DESK_WORKSPACE_STRATEGY_ID}
            positionSummaries={positionSummaries}
            strategyId={strategyId && strategyId !== DESK_WORKSPACE_STRATEGY_ID ? strategyId : undefined}
          />
        ) : validation.ok && isDecisionQueueWidget(widget.widgetType) ? (
          <DecisionQueueWidget
            events={workspaceEvents}
            onSelectEvent={onSelectDecisionEvent}
            streamMode={streamMode}
            updatedAt={queueUpdatedAt}
          />
        ) : validation.ok ? (
          <>
            {!isPlugin && resolved.state !== "ok" ? (
              <div
                data-testid={`workspace-widget-${widget.id}-data-state`}
                data-state={resolved.state}
                style={{ color: resolved.state === "denied" ? COLORS.danger : COLORS.muted, fontSize: 11, padding: "2px 0" }}
              >
                {widgetDataStateCopy(i18n.language, resolved.state)}
                {resolved.state === "stale" && resolved.asOf ? ` · ${resolved.asOf}` : ""}
                {resolved.state === "unavailable" && reasonDetail ? ` · ${reasonDetail}` : ""}
              </div>
            ) : null}
          <ChartSpecRenderer
            data={resolvedAvailability === "unavailable" ? [] : resolved.rows}
            externalSelection={
              activeGroupSelections
                ? Object.values(activeGroupSelections).find((ev) => ev.sourceWidgetId !== widget.id) ?? null
                : null
            }
            height={170}
            language={i18n.language}
            onSelectionChange={(event) => {
              onSelectionEvent?.({ ...event, sourceWidgetId: widget.id });
            }}
            registryChecksum={pinnedRegistryChecksum}
            registryVersion={pinnedRegistryVersion}
            rendererAdapter={resolvedRendererAdapter}
            spec={widget.chartSpec}
            widgetId={widget.id}
            widgetType={widget.widgetType}
            dataSource={widget.dataSource}
            dataAvailability={resolvedAvailability}
            refreshToken={refreshToken}
            renderMode={pluginMode?.renderMode}
            plugin={pluginMode?.plugin}
            pluginRuntimeContext={
              workspace && workspaceEtag ? { kind: "workspace", id: workspace.id, revision: workspaceEtag } : null
            }
            onPluginInteraction={(event) => {
              const selection = pluginInteractionToSelection(widget, event);
              if (selection) onSelectionEvent?.(selection);
            }}
            strategyId={strategyId}
            cutoff={dataCutoff}
            params={widgetParams}
          />
          </>
        ) : (
          <div
            data-testid={`workspace-widget-${widget.id}-validation`}
            data-validation-code={validation.code ?? ""}
            data-validation-state={validation.state ?? "invalid"}
            style={{ color: COLORS.danger, fontSize: 12 }}
          >
            {widgetDataReasonCopy(i18n.language, validation.code) ?? validation.messages.join(" ")}
          </div>
        )}
      </div>
    </section>
  );
}

function pendingEventTotal(strategy: TradingRoomStrategyEntry): number {
  return (
    (strategy.pending_event_counts?.entry ?? 0) +
    (strategy.pending_event_counts?.add ?? 0) +
    (strategy.pending_event_counts?.reduce ?? 0) +
    (strategy.pending_event_counts?.exit ?? 0) +
    (strategy.pending_event_counts?.review ?? 0)
  );
}

export function WorkspaceGridEditor({
  initialEtag,
  initialWorkspace,
  onWorkspaceChange,
  strategy,
  workspaceEvents = [],
  riskSummary,
  dataCutoff,
  onBackToWorkshop,
  onSwitchStrategy,
  initialEditMode = false,
  streamMode,
  queueUpdatedAt,
  onSelectDecisionEvent,
  positionSummaries,
}: WorkspaceGridEditorProps) {
  const { t, i18n } = useTranslation();
  const isNarrowViewport = useIsNarrowViewport();
  const [gridContainerRef, gridWidth] = useContainerGridWidth();
  const isDeskWorkspace = initialWorkspace.strategyId === DESK_WORKSPACE_STRATEGY_ID;
  const [baseWorkspace, setBaseWorkspace] = useState(() => cloneWorkspace(initialWorkspace));
  const [draftWorkspace, setDraftWorkspace] = useState(() => cloneWorkspace(initialWorkspace));
  const [currentEtag, setCurrentEtag] = useState<string | null>(initialEtag ?? null);
  const [activeViewId, setActiveViewId] = useState(initialWorkspace.activeViewId || initialWorkspace.views[0]?.id || "");
  const [editMode, setEditMode] = useState(initialEditMode);
  const [selectedWidgetId, setSelectedWidgetId] = useState<string | null>(null);
  const [pendingOps, setPendingOps] = useState<WorkspaceLayoutOperation[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [menuWidgetId, setMenuWidgetId] = useState<string | null>(null);
  const [showAddLibrary, setShowAddLibrary] = useState(false);
  const [libraryBrowserOpen, setLibraryBrowserOpen] = useState(false);
  const [libraryBrowserTab, setLibraryBrowserTab] = useState<LibraryBrowserTab>("all");
  const [librarySaveDialog, setLibrarySaveDialog] = useState<{
    open: boolean;
    mode: "save_widget" | "save_template";
    widget?: TradingRoomWidgetSpec | null;
  }>({ open: false, mode: "save_template" });
  const [libraryLifecycleDialog, setLibraryLifecycleDialog] = useState<{
    open: boolean;
    mode: LibraryApplyMode;
    installation?: LibraryInstallation | null;
    targetReleaseId?: string | null;
  }>({ open: false, mode: "upgrade" });
  const [installations, setInstallations] = useState<LibraryInstallation[]>([]);
  const [installationsRevision, setInstallationsRevision] = useState(0);
  const [events, setEvents] = useState<PersonalizationEvent[]>([]);
  const [versions, setVersions] = useState<TradingRoomDashboardVersion[]>([]);
  const [versionError, setVersionError] = useState<string | null>(null);
  const [revisionTarget, setRevisionTarget] = useState<{ viewId: string; widgetId: string } | null>(null);
  const selectionCoordinatorRef = useRef<SelectionSyncCoordinator | null>(null);
  if (!selectionCoordinatorRef.current) {
    selectionCoordinatorRef.current = new SelectionSyncCoordinator();
  }
  const [activeGroupSelections, setActiveGroupSelections] = useState<Record<string, ChartSelectionEvent>>({});

  useEffect(() => {
    const coordinator = selectionCoordinatorRef.current;
    return () => {
      coordinator?.clear();
    };
  }, []);

  useEffect(() => {
    setBaseWorkspace(cloneWorkspace(initialWorkspace));
    setDraftWorkspace(cloneWorkspace(initialWorkspace));
    setCurrentEtag(initialEtag ?? null);
    setActiveViewId(initialWorkspace.activeViewId || initialWorkspace.views[0]?.id || "");
    setEditMode(initialEditMode);
    setSelectedWidgetId(null);
    setPendingOps([]);
    setSaveState("idle");
    setError(null);
    setEvents([]);
    setRevisionTarget(null);
  }, [initialEtag, initialWorkspace]);

  useEffect(() => {
    let cancelled = false;
    listTradingRoomWorkspaceVersions(initialWorkspace.id)
      .then((items) => {
        if (cancelled) return;
        setVersions(items);
        setVersionError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setVersionError(mutationErrorMessage(err, t("agora.tradingRoom.editor.updateFailed")));
      });
    return () => {
      cancelled = true;
    };
  }, [initialWorkspace.id, baseWorkspace.dashboardVersion]);

  useEffect(() => {
    let cancelled = false;
    if (typeof listLibraryInstallations !== "function") return;
    void listLibraryInstallations()
      .then((rows) => {
        if (cancelled) return;
        setInstallations(
          rows.filter(
            (ins) =>
              ins.workspaceId === draftWorkspace.id &&
              (ins.status === "active" || ins.status === "revoked_blocked"),
          ),
        );
      })
      .catch(() => {
        // Optional read-only Library installation status; never blocks Workspace editing.
      });
    return () => {
      cancelled = true;
    };
  }, [draftWorkspace.id, baseWorkspace.dashboardVersion, installationsRevision]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onGlobalApply = (event: Event) => {
      const detail = (event as CustomEvent<LibraryWorkspaceApplyResult>).detail;
      if (!detail?.workspace || detail.workspace.id !== draftWorkspace.id) return;
      setBaseWorkspace(cloneWorkspace(detail.workspace));
      setDraftWorkspace(cloneWorkspace(detail.workspace));
      setCurrentEtag(detail.etag);
      setPendingOps([]);
      setEditMode(false);
      setSaveState("idle");
      setError(null);
      setInstallationsRevision((prev) => prev + 1);
      onWorkspaceChange?.(detail);
    };
    window.addEventListener("agora:workspace-library-applied", onGlobalApply);
    return () => {
      window.removeEventListener("agora:workspace-library-applied", onGlobalApply);
    };
  }, [draftWorkspace.id, onWorkspaceChange]);

  const views = useMemo(() => sortedViews(draftWorkspace), [draftWorkspace]);
  const activeView = views.find((view) => view.id === activeViewId) ?? views[0];
  const visibleWidgets = activeView?.widgets.filter((widget) => widget.visible !== false) ?? [];
  const removedWidgets = activeView?.widgets.filter((widget) => widget.visible === false) ?? [];
  const dirty = pendingOps.length > 0;
  const selectedWidget = visibleWidgets.find((widget) => widget.id === selectedWidgetId) ?? null;
  const revisionView = revisionTarget
    ? draftWorkspace.views.find((view) => view.id === revisionTarget.viewId) ?? null
    : null;
  const revisionWidget = revisionTarget && revisionView
    ? revisionView.widgets.find((widget) => widget.id === revisionTarget.widgetId) ?? null
    : null;

  function recordEvent(event: PersonalizationEvent) {
    setEvents((prev) => [event, ...prev].slice(0, 8));
  }

  function queueOperation(operation: WorkspaceLayoutOperation, event: PersonalizationEvent) {
    setPendingOps((prev) => [...prev, operation]);
    recordEvent(event);
    setError(null);
    setSaveState("idle");
  }

  function handleLayoutChange(layout: Layout[]) {
    if (!editMode || !activeView) return;
    const widgetById = new Map(activeView.widgets.map((widget) => [widget.id, widget]));
    const operations: WorkspaceLayoutOperation[] = [];
    let changed = false;

    for (const item of layout) {
      const widget = widgetById.get(item.i);
      if (!widget) continue;
      const placement = widget.placement;
      const moved = placement.x !== item.x || placement.y !== item.y;
      const resized = placement.width !== item.w || placement.height !== item.h;
      if (moved) {
        operations.push({ kind: "move_widget", widgetId: widget.id, payload: { x: item.x, y: item.y } });
      }
      if (resized) {
        operations.push({ kind: "resize_widget", widgetId: widget.id, payload: { width: item.w, height: item.h } });
      }
      if (moved || resized) changed = true;
    }
    if (!changed) return;

    setDraftWorkspace((workspace) =>
      updateWorkspaceView(workspace, activeView.id, (widgets) =>
        widgets.map((widget) => {
          const item = layout.find((entry) => entry.i === widget.id);
          if (!item) return widget;
          return {
            ...widget,
            placement: {
              ...widget.placement,
              height: item.h,
              width: item.w,
              x: item.x,
              y: item.y,
            },
          };
        }),
      ),
    );
    setPendingOps((prev) => [...prev, ...operations]);
    recordEvent(makePersonalizationEvent({
      after_state: { operations, view_id: activeView.id },
      before_state: { widgets: affectedWidgets(operations), view_id: activeView.id },
      event_type: "widget_reordered",
      memory_writeback_eligible: false,
      target: { target_id: draftWorkspace.id, target_type: "dashboard_recipe" },
    }));
  }

  function handleRemove(widget: TradingRoomWidgetSpec) {
    setDraftWorkspace((workspace) =>
      updateWorkspaceWidget(workspace, widget.id, (current) => ({ ...current, visible: false })),
    );
    setMenuWidgetId(null);
    queueOperation(
      { kind: "remove_widget", widgetId: widget.id, payload: {} },
      makePersonalizationEvent({
        after_state: { view_id: activeView?.id, visible: false },
        before_state: { view_id: activeView?.id, visible: widget.visible !== false },
        event_type: "widget_removed",
        memory_writeback_eligible: true,
        target: { target_id: widget.id, target_type: "widget" },
      }),
    );
  }

  function handleRestore(widget: TradingRoomWidgetSpec) {
    setDraftWorkspace((workspace) =>
      updateWorkspaceWidget(workspace, widget.id, (current) => ({ ...current, visible: true })),
    );
    queueOperation(
      { kind: "add_registered_widget", payload: { widgetId: widget.id } },
      makePersonalizationEvent({
        after_state: { view_id: activeView?.id, visible: true },
        before_state: { view_id: activeView?.id, visible: false },
        event_type: "widget_added",
        memory_writeback_eligible: true,
        metadata: { action: "restore_widget" },
        target: { target_id: widget.id, target_type: "widget" },
      }),
    );
  }

  function handleChangeChart(widget: TradingRoomWidgetSpec, kind: ChartSpecKind) {
    setDraftWorkspace((workspace) =>
      updateWorkspaceWidget(workspace, widget.id, (current) => ({
        ...current,
        chartSpec: chartSpecForKind(kind),
      })),
    );
    setMenuWidgetId(null);
    queueOperation(
      { kind: "replace_chart_spec", widgetId: widget.id, payload: { chartSpec: chartSpecForKind(kind) } },
      makePersonalizationEvent({
        after_state: { chart_kind: kind, view_id: activeView?.id },
        before_state: { chart_kind: chartSpecPrimaryKind(widget.chartSpec), view_id: activeView?.id },
        event_type: "dashboard_recipe_changed",
        memory_writeback_eligible: true,
        metadata: { action: "replace_chart_spec" },
        target: { target_id: widget.id, target_type: "widget" },
      }),
    );
  }

  function addWidgetSpec(widgetSpec: TradingRoomWidgetSpec, action: string) {
    if (!activeView) return;
    setDraftWorkspace((workspace) =>
      updateWorkspaceView(workspace, activeView.id, (widgets) => [...widgets, widgetSpec]),
    );
    setShowAddLibrary(false);
    setMenuWidgetId(null);
    queueOperation(
      { kind: "add_registered_widget", payload: { viewId: activeView.id, widgetSpec } },
      makePersonalizationEvent({
        after_state: { view_id: activeView.id, widget_id: widgetSpec.id, widget_type: widgetSpec.widgetType },
        before_state: { view_id: activeView.id, widget_count: activeView.widgets.length },
        event_type: "widget_added",
        memory_writeback_eligible: true,
        metadata: { action },
        target: { target_id: draftWorkspace.id, target_type: "dashboard_recipe" },
      }),
    );
  }

  function handleDuplicate(widget: TradingRoomWidgetSpec) {
    if (!activeView) return;
    const nextY = maxViewY(activeView.widgets);
    addWidgetSpec(
      {
        ...cloneWorkspace({ ...draftWorkspace, views: [{ ...activeView, widgets: [widget] }] }).views[0].widgets[0],
        id: `${widget.id}_copy_${Date.now().toString(36)}`,
        placement: { ...widget.placement, y: nextY },
        title: `${widget.title} copy`,
        visible: true,
      },
      "duplicate_widget",
    );
  }

  function handleAddFromLibrary(entry: WidgetRegistryEntry) {
    if (!activeView) return;
    const chartKind = entry.allowed_chart_kinds[0] ?? "table";
    const dataSource = entry.allowed_data_sources[0] ?? "agora.strategy.summary";
    const nextY = maxViewY(activeView.widgets);
    const interactionKind = entry.allowed_interactions.includes("request_widget_revision")
      ? "request_widget_revision"
      : entry.allowed_interactions[0];
    const widgetSpec: TradingRoomWidgetSpec = {
      id: `${entry.widget_type}_${Date.now().toString(36)}`,
      widgetType: entry.widget_type,
      title: entry.display_name,
      purpose: entry.description,
      whyIncluded: "Added from the controlled Agora widget library.",
      dataSource,
      query: { filters: { strategy_id: draftWorkspace.strategyId }, limit: 250, sort: {}, window: "20d" },
      chartSpec: chartSpecForKind(chartKind),
      interactions: interactionKind ? [{ kind: interactionKind }] : [],
      placement: {
        x: 0,
        y: nextY,
        width: 4,
        height: 3,
        minWidth: 2,
        minHeight: 2,
        maxWidth: 12,
        maxHeight: 8,
      },
      minSize: { width: 2, height: 2 },
      maxSize: { width: 12, height: 8 },
      sensitivity: entry.sensitivity,
      visible: true,
    };
    addWidgetSpec(widgetSpec, "add_from_library");
  }

  async function handleSave() {
    if (!dirty) return;
    if (!currentEtag) {
      setError(t("agora.tradingRoom.editor.etagRequiredSave"));
      setSaveState("error");
      return;
    }
    setSaveState("saving");
    setError(null);
    try {
      const result = await patchTradingRoomWorkspaceLayout(
        draftWorkspace.id,
        { operations: pendingOps },
        { ifMatch: currentEtag, idempotencyKey: newUUID() },
      );
      setBaseWorkspace(cloneWorkspace(result.workspace));
      setDraftWorkspace(cloneWorkspace(result.workspace));
      setCurrentEtag(result.etag);
      setPendingOps([]);
      setEditMode(false);
      setSaveState("idle");
      onWorkspaceChange?.(result);
    } catch (err) {
      setError(mutationErrorMessage(err, t("agora.tradingRoom.editor.updateFailed")));
      setSaveState("error");
    }
  }

  function handleDiscard() {
    setDraftWorkspace(cloneWorkspace(baseWorkspace));
    setPendingOps([]);
    setError(null);
    setSaveState("idle");
    setMenuWidgetId(null);
    setShowAddLibrary(false);
  }

  async function handleRollback(version: TradingRoomDashboardVersion) {
    if (!currentEtag) {
      setError(t("agora.tradingRoom.editor.etagRequiredRollback"));
      return;
    }
    setSaveState("saving");
    setError(null);
    try {
      const result = await rollbackTradingRoomWorkspaceVersion(
        draftWorkspace.id,
        version.id,
        { reason: `rollback to dashboard version ${version.dashboardVersion}` },
        { ifMatch: currentEtag, idempotencyKey: newUUID() },
      );
      setBaseWorkspace(cloneWorkspace(result.workspace));
      setDraftWorkspace(cloneWorkspace(result.workspace));
      setCurrentEtag(result.etag);
      setPendingOps([]);
      setEditMode(false);
      setSaveState("idle");
      onWorkspaceChange?.(result);
    } catch (err) {
      setError(mutationErrorMessage(err, t("agora.tradingRoom.editor.updateFailed")));
      setSaveState("error");
    }
  }

  function handleRevisionAccepted(result: TradingRoomWorkspaceResult) {
    setBaseWorkspace(cloneWorkspace(result.workspace));
    setDraftWorkspace(cloneWorkspace(result.workspace));
    setCurrentEtag(result.etag);
    setPendingOps([]);
    setEditMode(false);
    setSaveState("idle");
    setError(null);
    setRevisionTarget(null);
    onWorkspaceChange?.(result);
  }

  function handleLibraryWorkspaceApplied(result: LibraryWorkspaceApplyResult) {
    setBaseWorkspace(cloneWorkspace(result.workspace));
    setDraftWorkspace(cloneWorkspace(result.workspace));
    setCurrentEtag(result.etag);
    setPendingOps([]);
    setEditMode(false);
    setSaveState("idle");
    setError(null);
    setInstallationsRevision((prev) => prev + 1);
    onWorkspaceChange?.(result);
  }

  async function handleRefreshWorkspaceFromServer() {
    if (typeof getTradingRoomWorkspaceWithMeta !== "function") return;
    try {
      const fresh = await getTradingRoomWorkspaceWithMeta(draftWorkspace.id);
      setBaseWorkspace(cloneWorkspace(fresh.workspace));
      setDraftWorkspace(cloneWorkspace(fresh.workspace));
      setCurrentEtag(fresh.etag);
      setPendingOps([]);
      setInstallationsRevision((prev) => prev + 1);
      onWorkspaceChange?.(fresh);
    } catch {
      // Keep current state if refresh fails.
    }
  }

  const revokedByWidgetId = useMemo(() => {
    const map = new Map<string, LibraryInstallation>();
    for (const ins of installations) {
      if (ins.status !== "revoked_blocked") continue;
      for (const wid of ins.installedWidgetIds ?? []) {
        map.set(wid, ins);
      }
    }
    return map;
  }, [installations]);

  function handleWidgetSelectionChange(event: ChartSelectionEvent) {
    const coordinator = selectionCoordinatorRef.current;
    const published = coordinator?.publish({
      sourceWidgetId: event.sourceWidgetId,
      groupId: event.groupId,
      selectionId: event.selectionId,
      selectionType: event.selectionType,
      fields: event.fields,
      value: event.value,
    });
    if (!published) return;
    setActiveGroupSelections((prev) => ({
      ...prev,
      [published.groupId]: published,
    }));
  }

  function renderWidgetCard(widget: TradingRoomWidgetSpec, viewId: string, stacked = false) {
    return (
      <div
        data-testid={`workspace-grid-cell-${widget.id}`}
        key={widget.id}
        style={stacked ? { minHeight: 260, width: "100%" } : undefined}
      >
        <WorkspaceWidgetCard
          activeGroupSelections={activeGroupSelections}
          editMode={editMode}
          onSelect={() => setSelectedWidgetId(widget.id)}
          onSelectDecisionEvent={onSelectDecisionEvent}
          onSelectionEvent={handleWidgetSelectionChange}
          queueUpdatedAt={queueUpdatedAt}
          selected={selectedWidgetId === widget.id}
          streamMode={streamMode}
          menuOpen={menuWidgetId === widget.id}
          onChangeChart={(kind) => handleChangeChart(widget, kind)}
          onDuplicate={() => handleDuplicate(widget)}
          onMenuToggle={() => setMenuWidgetId((current) => current === widget.id ? null : widget.id)}
          onRemove={() => handleRemove(widget)}
          onRequestRevision={() => {
            setMenuWidgetId(null);
            setRevisionTarget({ viewId, widgetId: widget.id });
          }}
          onSaveToLibrary={() => {
            setMenuWidgetId(null);
            setLibrarySaveDialog({ open: true, mode: "save_widget", widget });
          }}
          revokedInstallation={revokedByWidgetId.get(widget.id) ?? null}
          onManageRevoked={(ins) => {
            setLibraryLifecycleDialog({
              open: true,
              mode: ins.updateAvailable ? "upgrade" : "uninstall",
              installation: ins,
              targetReleaseId: ins.updateAvailable?.newerReleaseId ?? null,
            });
          }}
          widget={widget}
          workspace={draftWorkspace}
          workspaceEtag={currentEtag}
          workspaceEvents={workspaceEvents}
          positionSummaries={positionSummaries}
          strategyId={draftWorkspace.strategyId}
          dataCutoff={dataCutoff}
        />
      </div>
    );
  }

  const selectedWidgetRow = selectedWidget ? (
    <div
      data-testid="workspace-selected-widget"
      style={{ alignItems: "center", color: COLORS.textSoft, display: "flex", flexWrap: isNarrowViewport ? "wrap" : "nowrap", fontSize: 12, gap: 8, minWidth: 0 }}
    >
      <span style={isNarrowViewport ? undefined : { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {t("agora.tradingRoom.editor.askServantSelected", { title: agoraCopy(t, undefined, selectedWidget.title) })}
      </span>
      <button
        data-testid="workspace-selected-save-widget"
        onClick={() =>
          setLibrarySaveDialog({ open: true, mode: "save_widget", widget: selectedWidget })
        }
        style={isNarrowViewport ? chipButtonStyle : { ...chipButtonStyle, flexShrink: 0, whiteSpace: "nowrap" }}
        type="button"
      >
        {libraryCopy(i18n.language, "saveWidgetAction")}
      </button>
    </div>
  ) : null;

  if (!activeView) {
    return (
      <div data-testid="trading-room-workspace-empty" style={{ color: COLORS.muted, fontSize: 13, padding: 16 }}>
        {t("agora.tradingRoom.editor.noViews")}
      </div>
    );
  }

  return (
    <section
      className="agora-workspace-grid agora-grid-flow"
      data-testid="trading-room-workspace-shell"
      style={{ background: COLORS.panelInset, color: COLORS.text, display: "flex", flex: 1, flexDirection: "column", minHeight: 0, overflow: "hidden" }}
    >
      <header
        data-testid="workspace-control-strip"
        style={{
          background: COLORS.panel,
          borderBottom: `1px solid ${COLORS.border}`,
          padding: "12px 16px",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <div>
              <div style={{ color: COLORS.accent, fontSize: 11, fontWeight: 900, textTransform: "uppercase" }}>
                {t("agora.tradingRoom.editor.workspaceEyebrow")}
              </div>
              <h2 style={{ color: COLORS.text, fontSize: 18, fontWeight: 900, margin: 0 }}>
                {isDeskWorkspace
                  ? t("agora.tradingRoom.mobile.tradingRoom")
                  : draftWorkspace.strategyId}
              </h2>
            </div>
            {isDeskWorkspace ? null : (
              <span style={{ background: COLORS.panelElevated, border: `1px solid ${COLORS.borderStrong}`, borderRadius: 999, color: COLORS.textSoft, fontSize: 11, fontWeight: 700, padding: "3px 8px" }}>
                v{draftWorkspace.strategyVersion}
              </span>
            )}
            <span
              data-testid="workspace-dashboard-version"
              style={{ background: "rgba(232, 183, 80, 0.14)", border: "1px solid rgba(232, 183, 80, 0.42)", borderRadius: 999, color: COLORS.accent, fontSize: 11, fontWeight: 800, padding: "3px 8px" }}
            >
              {t("agora.tradingRoom.editor.dashboardVersion", { version: draftWorkspace.dashboardVersion })}
            </span>
            <span style={{ background: COLORS.panelElevated, border: `1px solid ${COLORS.borderStrong}`, borderRadius: 999, color: COLORS.good, fontSize: 11, fontWeight: 700, padding: "3px 8px" }}>
              {draftWorkspace.status}
            </span>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            {isDeskWorkspace ? null : (
              <button
                data-testid="workspace-switch-strategy"
                onClick={onSwitchStrategy}
                style={secondaryButtonStyle}
                type="button"
              >
                {t("agora.tradingRoom.editor.switchStrategy")}
              </button>
            )}
            <button
              data-testid="workspace-back-to-workshop"
              onClick={onBackToWorkshop}
              style={secondaryButtonStyle}
              type="button"
            >
              {t("agora.tradingRoom.editor.openWorkshop")}
            </button>
            <button
              data-testid="workspace-header-ask-servant"
              onClick={() => {
                if (selectedWidget) {
                  setError(null);
                  setRevisionTarget({ viewId: activeView.id, widgetId: selectedWidget.id });
                } else if (visibleWidgets.length === 0) {
                  setError(t("agora.tradingRoom.editor.askServantNoWidgets"));
                } else {
                  setError(t("agora.tradingRoom.editor.askServantPick"));
                }
              }}
              style={secondaryButtonStyle}
              title={selectedWidget
                ? t("agora.tradingRoom.editor.askServantSelected", { title: agoraCopy(t, undefined, selectedWidget.title) })
                : t("agora.tradingRoom.editor.askServantPick")}
              type="button"
            >
              {t("agora.tradingRoom.editor.askServantHeader")}
            </button>
            <button
              data-testid="workspace-open-library"
              onClick={() => {
                setLibraryBrowserTab("all");
                setLibraryBrowserOpen(true);
              }}
              style={secondaryButtonStyle}
              type="button"
            >
              {libraryCopy(i18n.language, "openLibraryFromWorkspace")}
            </button>
            <button
              data-testid="workspace-save-template"
              onClick={() => setLibrarySaveDialog({ open: true, mode: "save_template" })}
              style={secondaryButtonStyle}
              type="button"
            >
              {libraryCopy(i18n.language, "saveCurrentWorkspace")}
            </button>
            <button
              data-testid="workspace-header-version-history"
              onClick={() => {
                const el = document.querySelector('[data-testid="workspace-version-history"]');
                if (el) el.scrollIntoView({ behavior: "smooth" });
              }}
              style={secondaryButtonStyle}
              type="button"
            >
              {t("agora.tradingRoom.editor.versionHistory")}
            </button>
            <button
              data-testid="workspace-edit-mode-toggle"
              onClick={() => {
                if (editMode && dirty) {
                  handleDiscard();
                }
                setEditMode((prev) => !prev);
              }}
              style={editMode ? primaryButtonStyle : secondaryButtonStyle}
              type="button"
            >
              {editMode ? t("agora.tradingRoom.editor.exitEditMode") : t("agora.tradingRoom.editor.enterEditMode")}
            </button>
          </div>
        </div>

        {strategy ? (
          <div
            data-testid="workspace-strategy-telemetry"
            style={{
              alignItems: "center",
              background: COLORS.panelInset,
              border: `1px solid ${COLORS.border}`,
              borderRadius: 8,
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
              padding: "8px 12px",
            }}
          >
            <div style={{ color: COLORS.text, fontSize: 12, fontWeight: 800 }}>
              {agoraCopy(t, undefined, strategy.title)}
            </div>
            <div style={{ color: COLORS.textSoft, fontSize: 11 }}>
              {t("agora.tradingRoom.editor.strategyState")}: <strong style={{ color: strategy.readiness_state === "ready" ? COLORS.good : COLORS.warning }}>{strategy.readiness_state}</strong>
            </div>
            <div style={{ color: COLORS.textSoft, fontSize: 11 }}>
              {t("agora.tradingRoom.editor.pendingDecisions")}: <strong style={{ color: pendingEventTotal(strategy) > 0 ? COLORS.accent : COLORS.muted }}>{pendingEventTotal(strategy)}</strong>
            </div>
            {riskSummary ? (
              <div style={{ color: COLORS.textSoft, fontSize: 11 }}>
                {t("agora.tradingRoom.editor.riskState")}: <strong>{t(`agora.tradingRoom.riskStates.${riskSummary.state}`, { defaultValue: riskSummary.state })}</strong>
                {riskSummary.summary ? <> · {riskSummary.summary}</> : null}
              </div>
            ) : null}
            {dataCutoff ? (
              <div style={{ color: COLORS.muted, fontSize: 11, marginLeft: "auto" }}>
                {t("agora.tradingRoom.editor.dataCutoff")}: {dataCutoff}
              </div>
            ) : null}
          </div>
        ) : null}

        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <nav aria-label={t("agora.tradingRoom.editor.viewTabs")} data-testid="workspace-view-tabs" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {views.map((view) => {
              const active = view.id === activeView.id;
              return (
                <button
                  aria-pressed={active}
                  data-testid={`workspace-view-tab-${view.id}`}
                  key={view.id}
                  onClick={() => {
                    setActiveViewId(view.id);
                    setSelectedWidgetId(null);
                  }}
                  style={{
                    background: active ? COLORS.panelElevated : "transparent",
                    border: `1px solid ${active ? COLORS.borderStrong : "transparent"}`,
                    borderRadius: 6,
                    color: active ? COLORS.accent : COLORS.textSoft,
                    cursor: "pointer",
                    fontSize: 12,
                    fontWeight: active ? 800 : 600,
                    padding: "6px 12px",
                  }}
                  type="button"
                >
                  {agoraCopy(t, undefined, view.title)} ({view.widgetCount})
                </button>
              );
            })}
          </nav>
          {/* Desktop keeps this slot at a fixed height whether or not a widget is
              selected: selection happens on mouse down, and anything that moves
              the grid then swallows the click that follows. */}
          {isNarrowViewport ? null : (
            <div data-testid="workspace-selected-widget-slot" style={{ display: "flex", flex: "1 1 0", height: 28, justifyContent: "flex-end", minWidth: 260, overflow: "hidden" }}>
              {selectedWidgetRow}
            </div>
          )}
        </div>

        {isNarrowViewport ? selectedWidgetRow : null}

        {installations.length > 0 ? (
          <div
            data-testid="workspace-library-installations-strip"
            style={{
              background: COLORS.panelInset,
              border: `1px solid ${installations.some((i) => i.status === "revoked_blocked") ? COLORS.danger : COLORS.border}`,
              borderRadius: 8,
              display: "grid",
              gap: 6,
              padding: "8px 12px",
            }}
          >
            {installations.some((i) => i.status === "revoked_blocked") ? (
              <div data-testid="workspace-revoked-plugin-banner" role="alert" style={{ color: COLORS.danger, fontSize: 12 }}>
                <strong>{libraryCopy(i18n.language, "revokedBannerTitle")}</strong>{" "}
                <span style={{ color: COLORS.textSoft }}>{libraryCopy(i18n.language, "revokedBannerBody")}</span>
              </div>
            ) : null}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              {installations.map((ins) => (
                <div
                  data-testid={`workspace-installed-pin-${ins.installationId}`}
                  key={ins.installationId}
                  style={{
                    alignItems: "center",
                    background: COLORS.panel,
                    border: `1px solid ${ins.status === "revoked_blocked" ? COLORS.danger : COLORS.borderStrong}`,
                    borderRadius: 6,
                    display: "inline-flex",
                    flexWrap: "wrap",
                    fontSize: 11,
                    gap: 6,
                    padding: "4px 8px",
                  }}
                >
                  <span style={{ color: COLORS.text, fontWeight: 700 }}>
                    {libraryCopy(i18n.language, "pinnedVersionLabel", {
                      version: ins.pinnedReleaseVersion ?? "1.0.0",
                    })}
                  </span>
                  {ins.updateAvailable ? (
                    <button
                      data-testid={`workspace-install-upgrade-${ins.installationId}`}
                      onClick={() =>
                        setLibraryLifecycleDialog({
                          open: true,
                          mode: "upgrade",
                          installation: ins,
                          targetReleaseId: ins.updateAvailable?.newerReleaseId ?? null,
                        })
                      }
                      style={chipButtonStyle}
                      type="button"
                    >
                      {libraryCopy(i18n.language, "updateAvailableBadge", {
                        version: ins.updateAvailable.newerReleaseVersion,
                      })}
                    </button>
                  ) : null}
                  {ins.status === "active" && ins.previousInstallationId ? (
                    <button
                      data-testid={`workspace-install-rollback-${ins.installationId}`}
                      onClick={() =>
                        setLibraryLifecycleDialog({
                          open: true,
                          mode: "rollback",
                          installation: ins,
                        })
                      }
                      style={chipButtonStyle}
                      type="button"
                    >
                      {libraryCopy(i18n.language, "rollbackAction")}
                    </button>
                  ) : null}
                  <button
                    data-testid={`workspace-install-uninstall-${ins.installationId}`}
                    onClick={() =>
                      setLibraryLifecycleDialog({
                        open: true,
                        mode: "uninstall",
                        installation: ins,
                      })
                    }
                    style={chipButtonStyle}
                    type="button"
                  >
                    {libraryCopy(i18n.language, "uninstallAction")}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {error ? (
          <div data-testid="workspace-error" style={{ color: COLORS.danger, fontSize: 12 }}>
            {error}
          </div>
        ) : null}

        {editMode ? (
          <div
            data-testid={dirty ? "workspace-unsaved-bar" : "workspace-edit-toolbar"}
            style={{
              alignItems: "center",
              background: COLORS.panelElevated,
              border: `1px solid ${COLORS.borderStrong}`,
              borderRadius: 8,
              display: "flex",
              flexWrap: "wrap",
              gap: 10,
              justifyContent: "space-between",
              padding: "8px 12px",
            }}
          >
            <div style={{ color: COLORS.textSoft, fontSize: 12 }}>
              {dirty ? t("agora.tradingRoom.editor.unsavedOps", { count: pendingOps.length }) : t("agora.tradingRoom.editor.editActive")}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <button data-testid="workspace-add-widget-button" onClick={() => setShowAddLibrary((prev) => !prev)} style={secondaryButtonStyle} type="button">
                {t("agora.tradingRoom.editor.addWidget")}
              </button>
              <button data-testid="workspace-save-layout" disabled={!dirty || saveState === "saving"} onClick={handleSave} style={primaryButtonStyle} type="button">
                {saveState === "saving" ? t("agora.tradingRoom.editor.saving") : t("agora.tradingRoom.editor.saveNewVersion")}
              </button>
              <button data-testid="workspace-discard-layout" disabled={!dirty || saveState === "saving"} onClick={handleDiscard} style={secondaryButtonStyle} type="button">
                {t("agora.tradingRoom.editor.discard")}
              </button>
            </div>
          </div>
        ) : null}

        {isNarrowViewport ? (
          <div
            data-testid="workspace-narrow-layout-notice"
            style={{ color: COLORS.textSoft, fontSize: 12, lineHeight: 1.5 }}
          >
            {t("agora.tradingRoom.editor.narrowNotice")}
          </div>
        ) : null}

        {showAddLibrary ? (
          <AddWidgetLibrary
            onAdd={handleAddFromLibrary}
            onBrowseLibrary={() => {
              setShowAddLibrary(false);
              setLibraryBrowserTab("all");
              setLibraryBrowserOpen(true);
            }}
            onClose={() => setShowAddLibrary(false)}
          />
        ) : null}
      </header>

      <div className="agora-grid-flow" data-testid={`workspace-active-view-${activeView.id}`} style={{ flex: 1, minHeight: 0, overflow: "auto", padding: 16 }}>
        <div style={{ color: COLORS.textSoft, fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>
          <strong style={{ color: COLORS.text }}>{agoraCopy(t, undefined, activeView.title)}</strong> · {agoraCopy(t, undefined, activeView.purpose)}
          {activeView.warnings?.length ? (
            <div style={{ color: COLORS.warning, marginTop: 4 }}>
              {activeView.warnings.map((warning, index) => (
                <span key={`${activeView.id}-warning-${index}`}>{safeWarningText(warning)}</span>
              ))}
            </div>
          ) : null}
        </div>

        {editMode && removedWidgets.length ? (
          <section data-testid="workspace-restore-library" style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 8, marginBottom: 12, padding: 10 }}>
            <strong style={{ color: COLORS.text, fontSize: 12 }}>{t("agora.tradingRoom.editor.restorableWidgets")}</strong>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
              {removedWidgets.map((widget) => (
                <button
                  data-testid={`workspace-restore-widget-${widget.id}`}
                  key={widget.id}
                  onClick={() => handleRestore(widget)}
                  style={secondaryButtonStyle}
                  type="button"
                >
                  {t("agora.tradingRoom.editor.restoreWidget", { title: agoraCopy(t, undefined, widget.title) })}
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {isNarrowViewport ? (
          <div data-testid="workspace-grid-stacked" style={{ display: "grid", gap: 12 }}>
            {visibleWidgets.map((widget) => renderWidgetCard(widget, activeView.id, true))}
          </div>
        ) : (
          <div data-testid="workspace-grid-drop-surface" ref={gridContainerRef} style={{ minWidth: 0, width: "100%" }}>
            <GridLayout
              className="layout"
              cols={GRID_COLS}
              data-testid="workspace-grid-layout"
              isDraggable={editMode}
              isResizable={editMode}
              layout={layoutFromWidgets(visibleWidgets)}
              margin={[12, 12]}
              onLayoutChange={handleLayoutChange}
              rowHeight={ROW_HEIGHT}
              width={gridWidth}
            >
              {visibleWidgets.map((widget) => renderWidgetCard(widget, activeView.id, false))}
            </GridLayout>
          </div>
        )}

        <section
          data-testid="workspace-version-history"
          style={{
            background: COLORS.panel,
            border: `1px solid ${COLORS.border}`,
            borderRadius: 8,
            marginTop: 20,
            padding: 14,
          }}
        >
          <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
            <div>
              <strong style={{ color: COLORS.text, fontSize: 13 }}>{t("agora.tradingRoom.editor.versionHistory")}</strong>
              <div style={{ color: COLORS.muted, fontSize: 11 }}>
                {t("agora.tradingRoom.editor.versionHistoryHint")}
              </div>
            </div>
            <span style={{ color: COLORS.textSoft, fontSize: 11 }}>{t("agora.tradingRoom.editor.versionCount", { count: versions.length })}</span>
          </div>

          {versionError ? (
            <div data-testid="workspace-version-error" style={{ color: COLORS.danger, fontSize: 12 }}>
              {versionError}
            </div>
          ) : null}

          <div style={{ display: "grid", gap: 8 }}>
            {versions.map((version) => {
              const isCurrent = version.dashboardVersion === draftWorkspace.dashboardVersion;
              return (
                <div
                  data-testid={`workspace-version-${version.id}`}
                  key={version.id}
                  style={{
                    background: isCurrent ? "rgba(232, 183, 80, 0.08)" : COLORS.panelElevated,
                    border: `1px solid ${isCurrent ? "rgba(232, 183, 80, 0.42)" : COLORS.borderStrong}`,
                    borderRadius: 6,
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 10,
                    justifyContent: "space-between",
                    padding: "8px 12px",
                  }}
                >
                  <div>
                    <div style={{ color: COLORS.text, fontSize: 12, fontWeight: 700 }}>
                      v{version.dashboardVersion} · {version.changeSummary || t("agora.tradingRoom.editor.versionFallbackSummary")}
                    </div>
                    <div style={{ color: COLORS.muted, fontSize: 11 }}>
                      {t("agora.tradingRoom.editor.versionBy", {
                        time: version.createdAt,
                        actor: version.generatedBy === "trading_servant"
                          ? t("agora.tradingRoom.editor.actorServant")
                          : version.generatedBy === "user_modified"
                          ? t("agora.tradingRoom.editor.actorUser")
                          : t("agora.tradingRoom.editor.actorOther", { actor: version.generatedBy }),
                      })}
                    </div>
                  </div>
                  <div style={{ alignItems: "center", display: "flex", gap: 6 }}>
                    {isCurrent ? (
                      <span style={{ color: COLORS.accent, fontSize: 11, fontWeight: 800 }}>{t("agora.tradingRoom.editor.currentVersion")}</span>
                    ) : (
                      <button
                        data-testid={`workspace-rollback-${version.id}`}
                        disabled={saveState === "saving"}
                        onClick={() => handleRollback(version)}
                        style={secondaryButtonStyle}
                        type="button"
                      >
                        {t("agora.tradingRoom.editor.rollback")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {events.length ? (
          <section
            data-testid="workspace-personalization-stream"
            style={{
              background: COLORS.panel,
              border: `1px solid ${COLORS.border}`,
              borderRadius: 8,
              marginTop: 16,
              padding: 14,
            }}
          >
            <strong style={{ color: COLORS.text, fontSize: 13 }}>{t("agora.tradingRoom.editor.personalizationTelemetry")}</strong>
            <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
              {events.map((event) => (
                <div
                  key={event.event_id}
                  style={{ color: COLORS.textSoft, fontSize: 11 }}
                >
                  {event.occurred_at} · {event.event_type} · {event.target.target_type}:{event.target.target_id}
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>

      <WorkspaceWidgetRevisionDrawer
        currentEtag={currentEtag}
        disabledReason={dirty ? t("agora.tradingRoom.editor.saveLayoutBeforeRevision") : null}
        onClose={() => setRevisionTarget(null)}
        onRevisionAccepted={handleRevisionAccepted}
        open={Boolean(revisionTarget)}
        view={revisionView}
        widget={revisionWidget}
        workspace={draftWorkspace}
      />

      {libraryBrowserOpen ? (
        <div
          aria-label={libraryCopy(i18n.language, "drawerTitle")}
          aria-modal="true"
          data-testid="workspace-library-modal"
          role="dialog"
          style={{
            alignItems: "center",
            background: "rgba(6, 8, 14, 0.65)",
            display: "flex",
            inset: 0,
            justifyContent: "center",
            padding: 16,
            position: "fixed",
            zIndex: 55,
          }}
        >
          <div
            style={{
              background: COLORS.panelElevated,
              border: `1px solid ${COLORS.borderStrong}`,
              borderRadius: 10,
              maxHeight: "90vh",
              maxWidth: 780,
              overflowY: "auto",
              padding: 16,
              width: "100%",
            }}
          >
            <LibraryBrowserPanel
              initialTab={libraryBrowserTab}
              onClose={() => setLibraryBrowserOpen(false)}
              onRefreshWorkspace={handleRefreshWorkspaceFromServer}
              onWorkspaceApplied={handleLibraryWorkspaceApplied}
              targetViewId={activeView.id}
              workspace={draftWorkspace}
              workspaceEtag={currentEtag}
            />
          </div>
        </div>
      ) : null}

      <LibrarySavePublishDialog
        mode={librarySaveDialog.mode}
        onClose={() => setLibrarySaveDialog((prev) => ({ ...prev, open: false }))}
        onSaved={() => {
          setLibrarySaveDialog((prev) => ({ ...prev, open: false }));
          setInstallationsRevision((prev) => prev + 1);
        }}
        open={librarySaveDialog.open}
        widget={librarySaveDialog.widget}
        workspace={draftWorkspace}
      />

      <LibraryInstallBindingDialog
        installation={libraryLifecycleDialog.installation}
        mode={libraryLifecycleDialog.mode}
        onApplied={(result) => {
          handleLibraryWorkspaceApplied(result);
          setLibraryLifecycleDialog((prev) => ({ ...prev, open: false }));
        }}
        onClose={() => setLibraryLifecycleDialog((prev) => ({ ...prev, open: false }))}
        onRefreshWorkspace={handleRefreshWorkspaceFromServer}
        open={libraryLifecycleDialog.open}
        targetReleaseId={libraryLifecycleDialog.targetReleaseId}
        targetViewId={activeView.id}
        workspace={draftWorkspace}
        workspaceEtag={currentEtag}
      />
    </section>
  );
}

const primaryButtonStyle: React.CSSProperties = {
  background: COLORS.accent,
  border: `1px solid ${COLORS.accent}`,
  borderRadius: 6,
  color: "#17120a",
  cursor: "pointer",
  fontSize: 12,
  fontWeight: 800,
  padding: "6px 10px",
};

const secondaryButtonStyle: React.CSSProperties = {
  background: "transparent",
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 6,
  color: COLORS.textSoft,
  cursor: "pointer",
  fontSize: 12,
  fontWeight: 700,
  padding: "6px 10px",
};

const plainButtonStyle: React.CSSProperties = {
  background: "transparent",
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 6,
  color: COLORS.textSoft,
  cursor: "pointer",
  fontSize: 13,
  fontWeight: 800,
  height: 28,
  lineHeight: 1,
  minWidth: 28,
};

const menuButtonStyle: React.CSSProperties = {
  background: "transparent",
  border: "none",
  borderRadius: 4,
  color: COLORS.textSoft,
  cursor: "pointer",
  fontSize: 12,
  padding: "6px 8px",
  textAlign: "left",
};

const dangerMenuButtonStyle: React.CSSProperties = {
  ...menuButtonStyle,
  color: COLORS.danger,
};

const chipButtonStyle: React.CSSProperties = {
  background: COLORS.panel,
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 999,
  color: COLORS.textSoft,
  cursor: "pointer",
  fontSize: 11,
  fontWeight: 700,
  padding: "4px 8px",
};

export default WorkspaceGridEditor;
