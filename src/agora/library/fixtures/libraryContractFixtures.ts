/**
 * Test-only canonical contract fixtures and in-process contract test double for Agora Library journeys.
 * NEVER imported by production runtime code (SD_FREEZE_LIBRARY_PERSISTENCE §5.2).
 *
 * NOTE: This module is strictly a unit/component contract test double; hosted/real BFF
 * Library E2E proofs live in `e2e/agora-shell-hosted.spec.ts` against real BFF routes.
 */

import pluginCatalogJson from "../../../../docs/contracts/agora/widget-plugin-catalog.v1.json";
import { VEGA_DEPENDENCY_PINS } from "@/agora/widgets/adapters/types";
import { FACTOR_EVALUATOR_SEMANTICS_VERSION } from "@/agora/widgets/WidgetDataResolver";
import {
  loadWidgetRegistry,
  WIDGET_REGISTRY_V1_VERSION,
  WIDGET_REGISTRY_V2_VERSION,
  WIDGET_REGISTRY_V3_VERSION,
  type WidgetRegistryLoadSuccess,
  type WidgetRegistryVersion,
} from "@/agora/widgets/registry";
import {
  LIBRARY_PACKAGE_SCHEMA,
  type LibraryAccessGrant,
  type LibraryAsset,
  type LibraryCollectionEntry,
  type LibraryDependencyLockV1,
  type LibraryInstallation,
  type LibraryPortablePackageV1,
  type LibraryRelease,
  type LibrarySearchItem,
} from "@/lib/bff-v1/agora/library";
import type {
  TradingRoomWidgetSpec,
  TradingRoomWorkspace,
} from "@/lib/bff-v1/agora/tradingRoomTypes";
import type {
  AgoraDataV2_FactorSeriesQueryV2,
  ChartSpecV2,
  ChartSpecV2_1,
  WidgetSpecV2_2,
} from "@/lib/bff-v1/agora/types";

function requireLiveRegistryChecksum(version: WidgetRegistryVersion): `sha256:${string}` {
  const loaded = loadWidgetRegistry(version);
  if (!loaded.ok) {
    throw new Error(`Failed to resolve live pinned registry ${version}`);
  }
  return (loaded as WidgetRegistryLoadSuccess).checksum;
}

const PLUGIN_100 = pluginCatalogJson.plugins.find(
  (p) => p.plugin_id === "candidate-funnel-bars" && p.plugin_version === "1.0.0",
)!;
const PLUGIN_110 = pluginCatalogJson.plugins.find(
  (p) => p.plugin_id === "candidate-funnel-bars" && p.plugin_version === "1.1.0",
)!;

export const PINNED_REGISTRY_V1_VERSION = WIDGET_REGISTRY_V1_VERSION;
export const PINNED_REGISTRY_V2_VERSION = WIDGET_REGISTRY_V2_VERSION;
export const PINNED_REGISTRY_V3_VERSION = WIDGET_REGISTRY_V3_VERSION;

/** Live pinned Registry checksums derived from `registry.release.json` (never stale hard-coded copies). */
export const PINNED_REGISTRY_V1_CHECKSUM = requireLiveRegistryChecksum(WIDGET_REGISTRY_V1_VERSION);
export const PINNED_REGISTRY_V2_CHECKSUM = requireLiveRegistryChecksum(WIDGET_REGISTRY_V2_VERSION);
export const PINNED_REGISTRY_V3_CHECKSUM = requireLiveRegistryChecksum(WIDGET_REGISTRY_V3_VERSION);

export const DEFAULT_LIBRARY_REGISTRY_VERSION = PINNED_REGISTRY_V3_VERSION;
export const DEFAULT_LIBRARY_REGISTRY_CHECKSUM = PINNED_REGISTRY_V3_CHECKSUM;

export const VEGA_RUNTIME_BUILD_MANIFEST_REF = `vega-lite@${VEGA_DEPENDENCY_PINS.vega_lite}+vega@${VEGA_DEPENDENCY_PINS.vega}+vega-interpreter@${VEGA_DEPENDENCY_PINS.vega_interpreter}`;

export const FACTOR_MOMENTUM_RULE_REF = "factor_momentum_20d";
export const FACTOR_MOMENTUM_RULE_VERSION = "1.0.0";
export const FACTOR_MOMENTUM_RULE_DIGEST = `sha256:${"7".repeat(64)}`;
export const FACTOR_DEFAULT_DATASET_REF = "tw_price_daily";

export const CANONICAL_PLUGIN_DATA_SOURCE = "agora.candidate.members" as const;
export const CANONICAL_VEGA_DATA_SOURCE = "winner_branch.branch_flow_daily" as const;
export const CANONICAL_FACTOR_DATA_SOURCE = "agora.factor.series" as const;
export const CANONICAL_ECHARTS_DATA_SOURCE = "winner_branch.branch_flow_daily" as const;

export type LibraryFixtureRegistryVersion =
  | typeof WIDGET_REGISTRY_V2_VERSION
  | typeof WIDGET_REGISTRY_V3_VERSION;

export function checksumForRegistryVersion(
  registryVersion: LibraryFixtureRegistryVersion = DEFAULT_LIBRARY_REGISTRY_VERSION,
): `sha256:${string}` {
  return registryVersion === WIDGET_REGISTRY_V2_VERSION
    ? PINNED_REGISTRY_V2_CHECKSUM
    : PINNED_REGISTRY_V3_CHECKSUM;
}

/** Canonical ChartSpec 2.1 layered Vega-Lite composition (price line + cumulative branch flow area + global interval brush). */
export function makeCanonicalVegaChartSpecV2_1(): ChartSpecV2_1 {
  return {
    spec_version: "2.1",
    chart: {
      node_type: "layer",
      node_id: "branch_flow_price_layer",
      children: [
        {
          node_type: "leaf",
          node_id: "price_close_line",
          kind: "line",
          encodings: {
            x: { field: "trade_date", type: "temporal" },
            y: { field: "close", type: "quantitative" },
          },
          tooltip_fields: ["trade_date", "close"],
        },
        {
          node_type: "leaf",
          node_id: "flow_cumulative_area",
          kind: "area",
          encodings: {
            x: { field: "trade_date", type: "temporal" },
            y: { field: "cumulative_net_value", type: "quantitative" },
          },
          tooltip_fields: ["trade_date", "cumulative_net_value"],
        },
      ],
    },
    selections: [
      {
        selection_id: "trade_date_brush",
        type: "interval",
        fields: ["trade_date"],
        encodings: ["x"],
        resolve: "global",
        group_id: "desk_sync",
      },
    ],
    interactions: [{ kind: "request_widget_revision" }],
  };
}

/** Runtime ChartSpec 2.0 layered Vega-Lite composition compatible with WorkspaceGridEditor / VegaLiteChartAdapter. */
export function makeVegaChartSpecV2(): ChartSpecV2 {
  const canonical = makeCanonicalVegaChartSpecV2_1();
  return {
    spec_version: "2.0",
    chart: canonical.chart,
    selections: canonical.selections,
    interactions: canonical.interactions,
  };
}

/** Canonical WidgetSpec 2.2 carrying ChartSpec 2.1 Vega-Lite layered composition and live Registry + Vega pins. */
export function makeCanonicalVegaWidgetSpecV2_2(
  id = "w-vega-flow",
  options: {
    registryVersion?: LibraryFixtureRegistryVersion;
    strategyId?: string;
  } = {},
): WidgetSpecV2_2 {
  const registryVersion = options.registryVersion ?? DEFAULT_LIBRARY_REGISTRY_VERSION;
  const registryChecksum = checksumForRegistryVersion(registryVersion);
  return {
    spec_version: "2.2",
    widget_id: id,
    widget_type: "branch_flow_price_overlay",
    title: "Branch Flow & Price Vega Overlay",
    description: "Canonical Vega-Lite layered price and cumulative branch flow composition",
    why_this_widget: "Correlates cumulative winner-branch accumulation against close price",
    data_source_id: CANONICAL_VEGA_DATA_SOURCE,
    query: { strategy_id: options.strategyId ?? "strat-momentum-tw", limit: 200 },
    registry_version: registryVersion,
    registry_checksum: registryChecksum,
    render_mode: "chart_spec",
    renderer_adapter: "vega_lite",
    chart_spec: makeCanonicalVegaChartSpecV2_1(),
    dependency_pins: {
      registry: {
        version: registryVersion,
        checksum: registryChecksum,
      },
      vega: { ...VEGA_DEPENDENCY_PINS },
    },
    interactions: [{ kind: "request_widget_revision" }],
    sensitivity: "user_private",
    can_export: true,
    layout_constraints: { min_w: 3, min_h: 2, max_w: 12, max_h: 8 },
    version: 1,
    created_at: "2026-12-08T00:00:00Z",
  };
}

/** Workspace TradingRoomWidgetSpec for canonical Vega-Lite layered composition with explicit renderer_adapter and live Registry pin. */
export function makeVegaWidgetSpec(
  id = "w-vega-flow",
  options: {
    registryVersion?: LibraryFixtureRegistryVersion;
    strategyId?: string;
  } = {},
): TradingRoomWidgetSpec {
  const registryVersion = options.registryVersion ?? DEFAULT_LIBRARY_REGISTRY_VERSION;
  const registryChecksum = checksumForRegistryVersion(registryVersion);
  const strategyId = options.strategyId ?? "strat-momentum-tw";
  return {
    id,
    widgetType: "branch_flow_price_overlay",
    title: "Branch Flow & Price Vega Overlay",
    purpose: "Canonical Vega-Lite layered price and cumulative branch flow composition",
    whyIncluded: "Tracks winner-branch accumulation against close price",
    dataSource: CANONICAL_VEGA_DATA_SOURCE,
    specVersion: "2.2",
    spec_version: "2.2",
    registryVersion,
    registry_version: registryVersion,
    registryChecksum,
    registry_checksum: registryChecksum,
    dependencyPins: {
      registry: { version: registryVersion, checksum: registryChecksum },
    },
    dependency_pins: {
      registry: { version: registryVersion, checksum: registryChecksum },
    },
    renderMode: "chart_spec",
    render_mode: "chart_spec",
    rendererAdapter: "vega_lite",
    renderer_adapter: "vega_lite",
    query: {
      filters: { strategy_id: strategyId },
      strategy_id: strategyId,
      limit: 200,
    },
    chartSpec: makeVegaChartSpecV2(),
    interactions: [{ kind: "request_widget_revision" }],
    placement: { x: 0, y: 0, width: 6, height: 4, minWidth: 3, minHeight: 2, maxWidth: 12, maxHeight: 8 },
    minSize: { width: 3, height: 2 },
    maxSize: { width: 12, height: 8 },
    sensitivity: "user_private",
    visible: true,
  };
}

/** Canonical WidgetSpec 2.2 carrying ChartSpec 2.1 ECharts heatmap spec with live Registry pin. */
export function makeCanonicalEChartsWidgetSpecV2_2(
  id = "w-echarts-heatmap",
  options: {
    registryVersion?: LibraryFixtureRegistryVersion;
    strategyId?: string;
  } = {},
): WidgetSpecV2_2 {
  const registryVersion = options.registryVersion ?? DEFAULT_LIBRARY_REGISTRY_VERSION;
  const registryChecksum = checksumForRegistryVersion(registryVersion);
  return {
    spec_version: "2.2",
    widget_id: id,
    widget_type: "branch_accumulation_heatmap",
    title: "Branch Accumulation ECharts Heatmap",
    description: "Canonical ECharts branch accumulation matrix",
    why_this_widget: "Highlights multi-day branch accumulation intensity",
    data_source_id: CANONICAL_ECHARTS_DATA_SOURCE,
    query: { strategy_id: options.strategyId ?? "strat-momentum-tw", limit: 200 },
    registry_version: registryVersion,
    registry_checksum: registryChecksum,
    render_mode: "chart_spec",
    renderer_adapter: "echarts",
    chart_spec: {
      spec_version: "2.1",
      chart: {
        node_type: "leaf",
        node_id: "branch_heat_leaf",
        kind: "heatmap",
        encodings: {
          row: { field: "branch_id", type: "nominal" },
          column: { field: "trade_date", type: "temporal" },
          value: { field: "net_value", type: "quantitative" },
        },
        tooltip_fields: ["branch_id", "trade_date", "net_value"],
      },
      interactions: [{ kind: "request_widget_revision" }],
    },
    dependency_pins: {
      registry: { version: registryVersion, checksum: registryChecksum },
    },
    interactions: [{ kind: "request_widget_revision" }],
    sensitivity: "user_private",
    can_export: true,
    layout_constraints: { min_w: 3, min_h: 2, max_w: 12, max_h: 8 },
    version: 1,
    created_at: "2026-12-08T00:00:00Z",
  };
}

/** Workspace TradingRoomWidgetSpec for canonical ECharts heatmap widget pinned to live Registry. */
export function makeEChartsWidgetSpec(
  id = "w-echarts-heatmap",
  options: {
    registryVersion?: LibraryFixtureRegistryVersion;
    strategyId?: string;
  } = {},
): TradingRoomWidgetSpec {
  const registryVersion = options.registryVersion ?? DEFAULT_LIBRARY_REGISTRY_VERSION;
  const registryChecksum = checksumForRegistryVersion(registryVersion);
  const strategyId = options.strategyId ?? "strat-momentum-tw";
  return {
    id,
    widgetType: "branch_accumulation_heatmap",
    title: "Branch Accumulation ECharts Heatmap",
    purpose: "Canonical ECharts branch accumulation matrix",
    whyIncluded: "Highlights multi-day branch accumulation intensity",
    dataSource: CANONICAL_ECHARTS_DATA_SOURCE,
    specVersion: "2.2",
    spec_version: "2.2",
    registryVersion,
    registry_version: registryVersion,
    registryChecksum,
    registry_checksum: registryChecksum,
    dependencyPins: {
      registry: { version: registryVersion, checksum: registryChecksum },
    },
    dependency_pins: {
      registry: { version: registryVersion, checksum: registryChecksum },
    },
    renderMode: "chart_spec",
    render_mode: "chart_spec",
    rendererAdapter: "echarts",
    renderer_adapter: "echarts",
    query: {
      filters: { strategy_id: strategyId },
      strategy_id: strategyId,
      limit: 200,
    },
    chartSpec: {
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "branch_heat_leaf",
        kind: "heatmap",
        encodings: {
          row: { field: "branch_id", type: "nominal" },
          column: { field: "trade_date", type: "temporal" },
          value: { field: "net_value", type: "quantitative" },
        },
        tooltip_fields: ["branch_id", "trade_date", "net_value"],
      },
      interactions: [{ kind: "request_widget_revision" }],
    },
    interactions: [{ kind: "request_widget_revision" }],
    placement: { x: 0, y: 0, width: 6, height: 3, minWidth: 3, minHeight: 2, maxWidth: 12, maxHeight: 8 },
    minSize: { width: 3, height: 2 },
    maxSize: { width: 12, height: 8 },
    sensitivity: "user_private",
    visible: true,
  };
}

/** Canonical Data V2 FactorSeriesQueryV2 payload (`factor_rule_eval.v2`). */
export function makeCanonicalFactorQueryV2(
  options: {
    ruleRef?: string;
    ruleDigest?: string;
    datasetRef?: string;
    instrument?: string;
    frequency?: AgoraDataV2_FactorSeriesQueryV2["frequency"];
  } = {},
): AgoraDataV2_FactorSeriesQueryV2 {
  return {
    rule_ref: options.ruleRef ?? FACTOR_MOMENTUM_RULE_REF,
    rule_digest: options.ruleDigest ?? FACTOR_MOMENTUM_RULE_DIGEST,
    evaluator_semantics_version: FACTOR_EVALUATOR_SEMANTICS_VERSION,
    dataset_ref: options.datasetRef ?? FACTOR_DEFAULT_DATASET_REF,
    instrument: options.instrument ?? "2330.TW",
    frequency: options.frequency ?? "1d",
    window: {
      start: "2026-11-01T00:00:00Z",
      end: "2026-12-08T00:00:00Z",
    },
  };
}

/** Canonical WidgetSpec 2.2 carrying ChartSpec 2.1 Factor series (`widget_registry.v3` + `agora.factor.series`). */
export function makeCanonicalFactorWidgetSpecV2_2(
  id = "w-factor-mom",
  options: {
    rendererAdapter?: "vega_lite" | "echarts";
    instrument?: string;
    ruleRef?: string;
  } = {},
): WidgetSpecV2_2 {
  const adapter = options.rendererAdapter ?? "vega_lite";
  return {
    spec_version: "2.2",
    widget_id: id,
    widget_type: "factor_series",
    title: "20D Momentum Factor Series",
    description: "Governed PIT read-only factor time series (nulls preserved)",
    why_this_widget: "Tracks governed momentum factor progression without coercing warmup nulls",
    data_source_id: CANONICAL_FACTOR_DATA_SOURCE,
    query: makeCanonicalFactorQueryV2({
      instrument: options.instrument,
      ruleRef: options.ruleRef,
    }),
    registry_version: PINNED_REGISTRY_V3_VERSION,
    registry_checksum: PINNED_REGISTRY_V3_CHECKSUM,
    render_mode: "chart_spec",
    renderer_adapter: adapter,
    chart_spec: {
      spec_version: "2.1",
      chart: {
        node_type: "leaf",
        node_id: "factor_series_line",
        kind: "line",
        encodings: {
          x: { field: "timestamp", type: "temporal" },
          y: { field: "value", type: "quantitative" },
        },
        tooltip_fields: ["timestamp", "value"],
      },
      interactions: [{ kind: "request_widget_revision" }],
    },
    dependency_pins: {
      registry: {
        version: PINNED_REGISTRY_V3_VERSION,
        checksum: PINNED_REGISTRY_V3_CHECKSUM,
      },
      ...(adapter === "vega_lite" ? { vega: { ...VEGA_DEPENDENCY_PINS } } : {}),
    },
    interactions: [{ kind: "request_widget_revision" }],
    sensitivity: "user_private",
    can_export: true,
    layout_constraints: { min_w: 3, min_h: 2, max_w: 12, max_h: 8 },
    version: 1,
    created_at: "2026-12-08T00:00:00Z",
  };
}

/** Workspace TradingRoomWidgetSpec for canonical `factor_series` widget pinned to `widget_registry.v3`. */
export function makeFactorWidgetSpec(
  id = "w-factor-mom",
  options: {
    rendererAdapter?: "vega_lite" | "echarts";
    instrument?: string;
    ruleRef?: string;
  } = {},
): TradingRoomWidgetSpec {
  const adapter = options.rendererAdapter ?? "vega_lite";
  const factorQuery = makeCanonicalFactorQueryV2({
    instrument: options.instrument,
    ruleRef: options.ruleRef,
  });
  return {
    id,
    widgetType: "factor_series",
    title: "20D Momentum Factor Series",
    purpose: "Governed PIT read-only factor time series (nulls preserved)",
    whyIncluded: "Tracks governed momentum factor progression",
    dataSource: CANONICAL_FACTOR_DATA_SOURCE,
    specVersion: "2.2",
    spec_version: "2.2",
    registryVersion: PINNED_REGISTRY_V3_VERSION,
    registry_version: PINNED_REGISTRY_V3_VERSION,
    registryChecksum: PINNED_REGISTRY_V3_CHECKSUM,
    registry_checksum: PINNED_REGISTRY_V3_CHECKSUM,
    dependencyPins: {
      registry: {
        version: PINNED_REGISTRY_V3_VERSION,
        checksum: PINNED_REGISTRY_V3_CHECKSUM,
      },
    },
    dependency_pins: {
      registry: {
        version: PINNED_REGISTRY_V3_VERSION,
        checksum: PINNED_REGISTRY_V3_CHECKSUM,
      },
    },
    renderMode: "chart_spec",
    render_mode: "chart_spec",
    rendererAdapter: adapter,
    renderer_adapter: adapter,
    query: {
      filters: {},
      rule_ref: factorQuery.rule_ref,
      rule_digest: factorQuery.rule_digest,
      evaluator_semantics_version: factorQuery.evaluator_semantics_version,
      dataset_ref: factorQuery.dataset_ref,
      instrument: factorQuery.instrument,
      frequency: factorQuery.frequency,
      params: {
        window: factorQuery.window,
      },
    },
    chartSpec: {
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "factor_series_line",
        kind: "line",
        encodings: {
          x: { field: "timestamp", type: "temporal" },
          y: { field: "value", type: "quantitative" },
        },
        tooltip_fields: ["timestamp", "value"],
      },
      interactions: [{ kind: "request_widget_revision" }],
    },
    interactions: [{ kind: "request_widget_revision" }],
    placement: { x: 0, y: 4, width: 6, height: 4, minWidth: 3, minHeight: 2, maxWidth: 12, maxHeight: 8 },
    minSize: { width: 3, height: 2 },
    maxSize: { width: 12, height: 8 },
    sensitivity: "user_private",
    visible: true,
  };
}

/** Canonical WidgetSpec 2.2 for D1-reviewed plugin pinned to Registry-approved `agora.candidate.members`. */
export function makeCanonicalPluginWidgetSpecV2_2(
  version: "1.0.0" | "1.1.0" = "1.0.0",
  id = "w-plugin-funnel",
  options: {
    registryVersion?: LibraryFixtureRegistryVersion;
    strategyId?: string;
  } = {},
): WidgetSpecV2_2 {
  const entry = version === "1.1.0" ? PLUGIN_110 : PLUGIN_100;
  const registryVersion = options.registryVersion ?? DEFAULT_LIBRARY_REGISTRY_VERSION;
  const registryChecksum = checksumForRegistryVersion(registryVersion);
  return {
    spec_version: "2.2",
    widget_id: id,
    widget_type: entry.widget_type,
    title: `Candidate Funnel Plugin v${version}`,
    description: "Reviewed D1 candidate funnel visualization over agora.candidate.members",
    why_this_widget: "Tracks candidate conversion stages from Registry-approved candidate members",
    data_source_id: CANONICAL_PLUGIN_DATA_SOURCE,
    query: { strategy_id: options.strategyId ?? "strat-momentum-tw", limit: 100 },
    registry_version: registryVersion,
    registry_checksum: registryChecksum,
    render_mode: "plugin",
    plugin: {
      plugin_id: entry.plugin_id,
      plugin_version: entry.plugin_version,
      artifact_digest: entry.artifact_digest,
      host_api_version: entry.host_api_version,
      config: {},
    },
    dependency_pins: {
      registry: { version: registryVersion, checksum: registryChecksum },
      plugin: {
        plugin_id: entry.plugin_id,
        plugin_version: entry.plugin_version,
        artifact_digest: entry.artifact_digest,
        host_api_version: entry.host_api_version,
      },
    },
    interactions: [
      { kind: "filter_workspace", params: { group_id: "desk_sync", fields: ["status"] } },
      { kind: "request_widget_revision" },
    ],
    sensitivity: "user_private",
    can_export: true,
    layout_constraints: { min_w: 2, min_h: 2, max_w: 12, max_h: 8 },
    version: 1,
    created_at: "2026-12-08T00:00:00Z",
  };
}

/** Workspace TradingRoomWidgetSpec for D1-reviewed plugin using real Registry source `agora.candidate.members`. */
export function makeReviewedPluginWidgetSpec(
  version: "1.0.0" | "1.1.0" = "1.0.0",
  id = "w-plugin-funnel",
  options: {
    registryVersion?: LibraryFixtureRegistryVersion;
    strategyId?: string;
  } = {},
): TradingRoomWidgetSpec & {
  render_mode: "plugin";
  plugin: {
    plugin_id: string;
    plugin_version: string;
    artifact_digest: string;
    host_api_version: string;
    config: Record<string, unknown>;
  };
} {
  const entry = version === "1.1.0" ? PLUGIN_110 : PLUGIN_100;
  const registryVersion = options.registryVersion ?? DEFAULT_LIBRARY_REGISTRY_VERSION;
  const registryChecksum = checksumForRegistryVersion(registryVersion);
  const strategyId = options.strategyId ?? "strat-momentum-tw";
  const pluginPin = {
    plugin_id: entry.plugin_id,
    plugin_version: entry.plugin_version,
    artifact_digest: entry.artifact_digest,
    host_api_version: entry.host_api_version,
  };
  return {
    id,
    widgetType: entry.widget_type,
    title: `Candidate Funnel Plugin v${version}`,
    purpose: "Reviewed D1 candidate funnel visualization",
    whyIncluded: "Tracks candidate conversion stages via agora.candidate.members",
    dataSource: CANONICAL_PLUGIN_DATA_SOURCE,
    specVersion: "2.2",
    spec_version: "2.2",
    registryVersion,
    registry_version: registryVersion,
    registryChecksum,
    registry_checksum: registryChecksum,
    dependencyPins: {
      registry: { version: registryVersion, checksum: registryChecksum },
      plugin: pluginPin,
    },
    dependency_pins: {
      registry: { version: registryVersion, checksum: registryChecksum },
      plugin: pluginPin,
    },
    query: { filters: { strategy_id: strategyId }, strategy_id: strategyId, limit: 100 },
    chartSpec: {
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "candidate_funnel_leaf",
        kind: "bar",
        encodings: {
          x: { field: "status", type: "nominal" },
          y: { field: "count", type: "quantitative" },
        },
        tooltip_fields: ["status", "count"],
      },
      interactions: [{ kind: "request_widget_revision" }],
    },
    interactions: [
      { kind: "filter_workspace", params: { group_id: "desk_sync", fields: ["status"] } },
      { kind: "request_widget_revision" },
    ],
    placement: { x: 6, y: 0, width: 6, height: 4, minWidth: 2, minHeight: 2, maxWidth: 12, maxHeight: 8 },
    minSize: { width: 2, height: 2 },
    maxSize: { width: 12, height: 8 },
    sensitivity: "user_private",
    visible: true,
    renderMode: "plugin",
    render_mode: "plugin",
    plugin: {
      ...pluginPin,
      config: {},
    },
  };
}

export function makeBaseWorkspace(
  id = "ws-recipient-b",
  userId = "user-b",
  dashboardVersion = 1,
  options: {
    strategyId?: string;
    strategyVersion?: string;
    registryVersion?: LibraryFixtureRegistryVersion;
  } = {},
): TradingRoomWorkspace {
  const strategyId = options.strategyId ?? "strat-momentum-tw";
  const strategyVersion = options.strategyVersion ?? "v2";
  const registryVersion = options.registryVersion ?? DEFAULT_LIBRARY_REGISTRY_VERSION;
  const registryChecksum = checksumForRegistryVersion(registryVersion);
  return {
    id,
    userId,
    strategyId,
    strategyVersion,
    dashboardVersion,
    activeViewId: "view-main",
    registryVersion,
    registry_version: registryVersion,
    registryChecksum,
    registry_checksum: registryChecksum,
    status: "active",
    generatedBy: "trading_servant",
    createdAt: "2026-12-08T00:00:00Z",
    updatedAt: "2026-12-08T00:00:00Z",
    views: [
      {
        id: "view-main",
        title: "Main Desk",
        purpose: "Primary trading desk view",
        order: 0,
        layoutTemplate: "grid-12",
        widgetCount: 1,
        widgets: [
          {
            ...makeEChartsWidgetSpec("w-existing-keep", {
              registryVersion,
              strategyId,
            }),
            title: "Existing Unrelated Widget",
            purpose: "Must be preserved across install/uninstall",
            whyIncluded: "Baseline",
          },
        ],
      },
    ],
  };
}

export function makeVegaDependencyLock(
  registryVersion: LibraryFixtureRegistryVersion = DEFAULT_LIBRARY_REGISTRY_VERSION,
): LibraryDependencyLockV1 {
  const isV2 = registryVersion === WIDGET_REGISTRY_V2_VERSION;
  return {
    lock_schema_version: "1.0",
    registry: {
      registry_version: registryVersion,
      registry_checksum: checksumForRegistryVersion(registryVersion),
    },
    widget_definitions: [
      {
        widget_type: "branch_flow_price_overlay",
        renderer_mode: "vega_lite",
        chart_spec_version: isV2 ? "2.0" : "2.1",
      },
    ],
    content: {
      canonical_schema_id: isV2
        ? "https://pantheon/agora/widget_spec/v2_1"
        : "https://pantheon/agora/widget_spec/v2_2",
      revision_id: isV2 ? "librev_vega_v2_01" : "librev_vega_01",
      content_sha256: isV2 ? "2".repeat(64) : "a".repeat(64),
    },
    vega_runtime: {
      chart_spec_version: isV2 ? "2.0" : "2.1",
      adapter_contract_version: "1.0.0",
      release_build_manifest_ref: VEGA_RUNTIME_BUILD_MANIFEST_REF,
    },
    data_requirements: [
      {
        data_source_id: CANONICAL_VEGA_DATA_SOURCE,
        required_fields: ["trade_date", "close", "cumulative_net_value"],
      },
    ],
    constituent_widgets: [
      {
        widget_slot_id: isV2 ? "w-vega-v2-pin" : "w-vega-flow",
        content_sha256: isV2 ? "2".repeat(64) : "a".repeat(64),
      },
    ],
  };
}

export function makeEChartsDependencyLock(
  registryVersion: LibraryFixtureRegistryVersion = DEFAULT_LIBRARY_REGISTRY_VERSION,
): LibraryDependencyLockV1 {
  const isV2 = registryVersion === WIDGET_REGISTRY_V2_VERSION;
  return {
    lock_schema_version: "1.0",
    registry: {
      registry_version: registryVersion,
      registry_checksum: checksumForRegistryVersion(registryVersion),
    },
    widget_definitions: [
      {
        widget_type: "branch_accumulation_heatmap",
        renderer_mode: "echarts",
        chart_spec_version: isV2 ? "2.0" : "2.1",
      },
    ],
    content: {
      canonical_schema_id: isV2
        ? "https://pantheon/agora/widget_spec/v2_1"
        : "https://pantheon/agora/widget_spec/v2_2",
      revision_id: "librev_echarts_01",
      content_sha256: "8".repeat(64),
    },
    data_requirements: [
      {
        data_source_id: CANONICAL_ECHARTS_DATA_SOURCE,
        required_fields: ["branch_id", "trade_date", "net_value"],
      },
    ],
    constituent_widgets: [{ widget_slot_id: "w-echarts-heatmap", content_sha256: "8".repeat(64) }],
  };
}

export function makeFactorDependencyLock(): LibraryDependencyLockV1 {
  return {
    lock_schema_version: "1.0",
    registry: {
      registry_version: PINNED_REGISTRY_V3_VERSION,
      registry_checksum: PINNED_REGISTRY_V3_CHECKSUM,
    },
    widget_definitions: [
      {
        widget_type: "factor_series",
        renderer_mode: "vega_lite",
        chart_spec_version: "2.1",
      },
    ],
    content: {
      canonical_schema_id: "https://pantheon/agora/widget_spec/v2_2",
      revision_id: "librev_factor_01",
      content_sha256: "9".repeat(64),
    },
    vega_runtime: {
      chart_spec_version: "2.1",
      adapter_contract_version: "1.0.0",
      release_build_manifest_ref: VEGA_RUNTIME_BUILD_MANIFEST_REF,
    },
    factor_rules: [
      {
        rule_ref: FACTOR_MOMENTUM_RULE_REF,
        rule_version: FACTOR_MOMENTUM_RULE_VERSION,
        rule_digest: FACTOR_MOMENTUM_RULE_DIGEST,
        evaluator_semantics_version: FACTOR_EVALUATOR_SEMANTICS_VERSION,
      },
    ],
    data_requirements: [
      {
        data_source_id: CANONICAL_FACTOR_DATA_SOURCE,
        required_fields: ["timestamp", "value"],
      },
    ],
    constituent_widgets: [{ widget_slot_id: "w-factor-mom", content_sha256: "9".repeat(64) }],
  };
}

export function makePluginDependencyLock(
  version: "1.0.0" | "1.1.0" = "1.0.0",
  registryVersion: LibraryFixtureRegistryVersion = DEFAULT_LIBRARY_REGISTRY_VERSION,
): LibraryDependencyLockV1 {
  const entry = version === "1.1.0" ? PLUGIN_110 : PLUGIN_100;
  const isV2 = registryVersion === WIDGET_REGISTRY_V2_VERSION;
  return {
    lock_schema_version: "1.0",
    registry: {
      registry_version: registryVersion,
      registry_checksum: checksumForRegistryVersion(registryVersion),
    },
    widget_definitions: [
      {
        widget_type: entry.widget_type,
        renderer_mode: "plugin",
        chart_spec_version: isV2 ? "2.0" : "2.1",
      },
    ],
    content: {
      canonical_schema_id: isV2
        ? "https://pantheon/agora/widget_spec/v2_1"
        : "https://pantheon/agora/widget_spec/v2_2",
      revision_id: version === "1.1.0" ? "librev_plugin_02" : "librev_plugin_01",
      content_sha256: version === "1.1.0" ? "b".repeat(64) : "c".repeat(64),
    },
    plugins: [
      {
        widget_type: entry.widget_type,
        plugin_id: entry.plugin_id,
        plugin_version: entry.plugin_version,
        artifact_digest: entry.artifact_digest,
        host_api_version: entry.host_api_version,
      },
    ],
    data_requirements: [
      {
        data_source_id: CANONICAL_PLUGIN_DATA_SOURCE,
        required_fields: ["status", "count"],
      },
    ],
    constituent_widgets: [{ widget_slot_id: "w-plugin-funnel", content_sha256: "c".repeat(64) }],
  };
}

export function makeTemplateDependencyLock(
  registryVersion: LibraryFixtureRegistryVersion = DEFAULT_LIBRARY_REGISTRY_VERSION,
): LibraryDependencyLockV1 {
  const isV2 = registryVersion === WIDGET_REGISTRY_V2_VERSION;
  return {
    lock_schema_version: "1.0",
    registry: {
      registry_version: registryVersion,
      registry_checksum: checksumForRegistryVersion(registryVersion),
    },
    widget_definitions: [
      {
        widget_type: "branch_flow_price_overlay",
        renderer_mode: "vega_lite",
        chart_spec_version: isV2 ? "2.0" : "2.1",
      },
      {
        widget_type: PLUGIN_100.widget_type,
        renderer_mode: "plugin",
        chart_spec_version: isV2 ? "2.0" : "2.1",
      },
    ],
    content: {
      canonical_schema_id: "https://pantheon/agora/trading_room_workspace/v1_7",
      revision_id: "librev_tpl_01",
      content_sha256: "d".repeat(64),
    },
    vega_runtime: {
      chart_spec_version: isV2 ? "2.0" : "2.1",
      adapter_contract_version: "1.0.0",
      release_build_manifest_ref: VEGA_RUNTIME_BUILD_MANIFEST_REF,
    },
    plugins: [
      {
        widget_type: PLUGIN_100.widget_type,
        plugin_id: PLUGIN_100.plugin_id,
        plugin_version: PLUGIN_100.plugin_version,
        artifact_digest: PLUGIN_100.artifact_digest,
        host_api_version: PLUGIN_100.host_api_version,
      },
    ],
    data_requirements: [
      {
        data_source_id: CANONICAL_VEGA_DATA_SOURCE,
        required_fields: ["trade_date", "close", "cumulative_net_value"],
      },
      {
        data_source_id: CANONICAL_PLUGIN_DATA_SOURCE,
        required_fields: ["status", "count"],
      },
    ],
    constituent_widgets: [
      { widget_slot_id: "tpl-w-vega", content_sha256: "a".repeat(64) },
      { widget_slot_id: "tpl-w-optional", content_sha256: "c".repeat(64), optional: true },
    ],
  };
}

export function makeValidPortablePackage(): LibraryPortablePackageV1 {
  return {
    package_schema: LIBRARY_PACKAGE_SCHEMA,
    asset_kind: "widget",
    title: "Imported Branch Flow & Price Vega Overlay",
    description: "Portable sanitized Vega-Lite ChartSpec 2.1 / WidgetSpec 2.2 package",
    categories: ["flow"],
    tags: ["vega", "imported"],
    canonical_schema_id: "https://pantheon/agora/widget_spec/v2_2",
    payload: makeCanonicalVegaWidgetSpecV2_2("w-imported-vega") as unknown as Record<string, unknown>,
    content_sha256: "e".repeat(64),
    dependency_lock: makeVegaDependencyLock(),
    parameter_slots: [],
    sensitivity: "user_private",
    can_export: true,
    origin_release_id: "librel_external_01",
    package_sha256: "f".repeat(64),
  };
}

/**
 * In-process contract test double enforcing Doc 06 §§5-10 & R2 BFF contracts:
 *  - Multi-account visibility & 404-masked cross-account denial (user-a vs user-b vs user-c)
 *  - Entitlement enforcement across real Registry sources (`winner_branch.branch_flow_daily`,
 *    `agora.candidate.members`, `agora.factor.series`)
 *  - Non-default strategy lenses (`strat-momentum-tw`, `strat-factor-neutral`, etc.)
 *  - Unlist-at-apply rejection (409 `library_release_unlisted`)
 *  - Pinned preservation across newer releases + read-time `updateAvailable` diff
 *  - Old `widget_registry.v2` pin compatibility alongside `widget_registry.v3`
 *  - Revoked-plugin blocking (`status='revoked_blocked'`) + BE `/bff/agora/widget-runtime/status`
 *  - Data V2 `/bff/agora/trading-data/query` with Factor null preservation & entitlement denial
 *  - Transient 503 failure injection, exact `Idempotency-Key` replay, 409 payload mismatch
 *  - 412 Workspace & Asset ETag CAS mismatch injection
 */
export class LibraryJourneyTestHarness {
  currentUser = "user-a";
  entitledSourcesByUser: Record<string, Set<string>> = {
    "user-a": new Set([
      CANONICAL_VEGA_DATA_SOURCE,
      CANONICAL_PLUGIN_DATA_SOURCE,
      CANONICAL_FACTOR_DATA_SOURCE,
      "market.ohlcv",
      "agora.strategy.summary",
    ]),
    "user-b": new Set([
      CANONICAL_VEGA_DATA_SOURCE,
      CANONICAL_PLUGIN_DATA_SOURCE,
      CANONICAL_FACTOR_DATA_SOURCE,
      "market.ohlcv",
      "agora.strategy.summary",
    ]),
    "user-c": new Set([CANONICAL_VEGA_DATA_SOURCE]),
  };

  assets = new Map<string, LibraryAsset>();
  assetPayloads = new Map<string, Record<string, unknown>>();
  releases = new Map<string, LibraryRelease>();
  grants = new Map<string, LibraryAccessGrant>();
  collections = new Map<string, LibraryCollectionEntry>();
  installations = new Map<string, LibraryInstallation>();
  previews = new Map<string, Record<string, unknown>>();
  workspaces = new Map<string, { workspace: TradingRoomWorkspace; etag: string }>();
  workspaceVersions = new Map<string, TradingRoomWorkspace[]>();
  appliedIdemKeys = new Map<
    string,
    { payloadHash: string; status: number; body: unknown; etag: string }
  >();
  seenApplyIdemKeys: string[] = [];

  failNextApplyWith503 = false;
  failNextApplyWith412 = false;
  failNextPluginStatusWith503 = false;
  pluginStatusWindowMs = 120_000;
  pluginStatusDecisionOverride:
    | "allow"
    | "allow_deprecated"
    | "blocked_revoked"
    | "blocked_incompatible"
    | "unavailable"
    | null = null;
  pluginStatusNowIso = "2026-12-08T10:00:00Z";

  private seq = 1;

  constructor() {
    this.registerWorkspace(
      makeBaseWorkspace("ws-recipient-b", "user-b", 1, {
        strategyId: "strat-momentum-tw",
        strategyVersion: "v2",
      }),
    );
    this.registerWorkspace(
      makeBaseWorkspace("ws-factor-neutral-b", "user-b", 1, {
        strategyId: "strat-factor-neutral",
        strategyVersion: "v3",
      }),
    );
  }

  registerWorkspace(ws: TradingRoomWorkspace): { workspace: TradingRoomWorkspace; etag: string } {
    const etag = `"tr-workspace:${ws.id}:v${ws.dashboardVersion}"`;
    const rec = { workspace: ws, etag };
    this.workspaces.set(ws.id, rec);
    this.workspaceVersions.set(ws.id, [JSON.parse(JSON.stringify(ws))]);
    return rec;
  }

  private nextId(prefix: string): string {
    const num = String(this.seq++).padStart(12, "0");
    return `${prefix}_${num}`;
  }

  seedPublishedPluginAsset(
    registryVersion: LibraryFixtureRegistryVersion = DEFAULT_LIBRARY_REGISTRY_VERSION,
  ): { asset: LibraryAsset; release100: LibraryRelease } {
    const assetId = "liba_plugin000001";
    const relId = "librel_plugin000100";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId,
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Candidate Funnel Plugin",
      listingSummary: "Reviewed D1 candidate funnel bars plugin over agora.candidate.members",
      categories: ["candidates"],
      tags: ["plugin", "funnel"],
      contentSha256: "c".repeat(64),
      dependencyLock: makePluginDependencyLock("1.0.0", registryVersion),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      parameterSlots: [{ name: "symbol", label: "Symbol", defaultValue: "2330.TW" }],
    };
    const asset: LibraryAsset = {
      assetId,
      assetKind: "widget",
      visibility: "tenant_published",
      status: "active",
      title: "Candidate Funnel Plugin",
      description: "Reviewed D1 candidate funnel bars plugin over agora.candidate.members",
      categories: ["candidates"],
      tags: ["plugin", "funnel"],
      latestReleaseId: relId,
      latestReleaseNumber: 1,
      sensitivity: "user_private",
      canExport: true,
      originType: "authored",
      attributionVerified: true,
      publisherUserId: "user-a",
      createdAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      etag: '"lib-asset:plugin:v1"',
      currentDraftRevisionId: "librev_plugin_01",
      releases: [rel],
    };
    this.assets.set(assetId, asset);
    this.releases.set(relId, rel);
    return { asset, release100: rel };
  }

  publishPluginV110(
    registryVersion: LibraryFixtureRegistryVersion = DEFAULT_LIBRARY_REGISTRY_VERSION,
  ): LibraryRelease {
    const asset = this.assets.get("liba_plugin000001")!;
    const relId = "librel_plugin000110";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId: asset.assetId,
      releaseNumber: 2,
      releaseVersion: "1.1.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Candidate Funnel Plugin",
      listingSummary: "Reviewed D1 candidate funnel bars plugin v1.1.0",
      categories: ["candidates"],
      tags: ["plugin", "funnel"],
      contentSha256: "b".repeat(64),
      dependencyLock: makePluginDependencyLock("1.1.0", registryVersion),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T02:00:00Z",
      updatedAt: "2026-12-08T02:00:00Z",
    };
    this.releases.set(relId, rel);
    asset.releases.push(rel);
    asset.latestReleaseId = relId;
    asset.latestReleaseNumber = 2;
    return rel;
  }

  seedPublishedVegaAsset(
    registryVersion: LibraryFixtureRegistryVersion = DEFAULT_LIBRARY_REGISTRY_VERSION,
  ): { asset: LibraryAsset; release: LibraryRelease } {
    const isV2 = registryVersion === WIDGET_REGISTRY_V2_VERSION;
    const assetId = isV2 ? "liba_vega_v2_0001" : "liba_vega00000001";
    const relId = isV2 ? "librel_vega_v2_0100" : "librel_vega00000100";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId,
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: isV2 ? "Legacy V2 Pinned Vega Overlay" : "Branch Flow & Price Vega Overlay",
      listingSummary: isV2
        ? "Existing widget_registry.v2 pinned Vega-Lite layered overlay"
        : "Canonical Vega-Lite ChartSpec 2.1 layered price + branch flow",
      categories: ["flow"],
      tags: isV2 ? ["vega", "v2-pin"] : ["vega", "flow"],
      contentSha256: isV2 ? "2".repeat(64) : "a".repeat(64),
      dependencyLock: makeVegaDependencyLock(registryVersion),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      parameterSlots: [{ name: "symbol", label: "Symbol", defaultValue: "2330.TW" }],
    };
    const asset: LibraryAsset = {
      assetId,
      assetKind: "widget",
      visibility: "tenant_published",
      status: "active",
      title: rel.listingTitle,
      description: rel.listingSummary ?? "",
      categories: ["flow"],
      tags: rel.tags ?? [],
      latestReleaseId: relId,
      latestReleaseNumber: 1,
      sensitivity: "user_private",
      canExport: true,
      originType: "authored",
      attributionVerified: true,
      publisherUserId: "user-a",
      createdAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      etag: `"lib-asset:${assetId}:v1"`,
      currentDraftRevisionId: isV2 ? "librev_vega_v2_01" : "librev_vega_01",
      releases: [rel],
    };
    this.assets.set(assetId, asset);
    this.releases.set(relId, rel);
    return { asset, release: rel };
  }

  seedPublishedFactorAsset(): { asset: LibraryAsset; release: LibraryRelease } {
    const assetId = "liba_factor000001";
    const relId = "librel_factor000100";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId,
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "20D Momentum Factor Series",
      listingSummary: "Governed PIT factor time series via agora.factor.series",
      categories: ["factors"],
      tags: ["factor", "momentum"],
      contentSha256: "9".repeat(64),
      dependencyLock: makeFactorDependencyLock(),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      parameterSlots: [{ name: "instrument", label: "Instrument", defaultValue: "2330.TW" }],
    };
    const asset: LibraryAsset = {
      assetId,
      assetKind: "widget",
      visibility: "tenant_published",
      status: "active",
      title: "20D Momentum Factor Series",
      description: "Governed PIT factor time series via agora.factor.series",
      categories: ["factors"],
      tags: ["factor", "momentum"],
      latestReleaseId: relId,
      latestReleaseNumber: 1,
      sensitivity: "user_private",
      canExport: true,
      originType: "authored",
      attributionVerified: true,
      publisherUserId: "user-a",
      createdAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      etag: '"lib-asset:factor:v1"',
      currentDraftRevisionId: "librev_factor_01",
      releases: [rel],
    };
    this.assets.set(assetId, asset);
    this.releases.set(relId, rel);
    return { asset, release: rel };
  }

  seedPublishedEChartsAsset(): { asset: LibraryAsset; release: LibraryRelease } {
    const assetId = "liba_echarts00001";
    const relId = "librel_echarts00100";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId,
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Branch Accumulation ECharts Heatmap",
      listingSummary: "Canonical ECharts branch accumulation intensity heatmap",
      categories: ["flow"],
      tags: ["echarts", "heatmap"],
      contentSha256: "8".repeat(64),
      dependencyLock: makeEChartsDependencyLock(),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      parameterSlots: [{ name: "symbol", label: "Symbol", defaultValue: "2330.TW" }],
    };
    const asset: LibraryAsset = {
      assetId,
      assetKind: "widget",
      visibility: "tenant_published",
      status: "active",
      title: "Branch Accumulation ECharts Heatmap",
      description: "Canonical ECharts branch accumulation intensity heatmap",
      categories: ["flow"],
      tags: ["echarts", "heatmap"],
      latestReleaseId: relId,
      latestReleaseNumber: 1,
      sensitivity: "user_private",
      canExport: true,
      originType: "authored",
      attributionVerified: true,
      publisherUserId: "user-a",
      createdAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      etag: '"lib-asset:echarts:v1"',
      currentDraftRevisionId: "librev_echarts_01",
      releases: [rel],
    };
    this.assets.set(assetId, asset);
    this.releases.set(relId, rel);
    return { asset, release: rel };
  }

  seedPublishedTemplateAsset(
    registryVersion: LibraryFixtureRegistryVersion = DEFAULT_LIBRARY_REGISTRY_VERSION,
  ): { asset: LibraryAsset; release: LibraryRelease } {
    const assetId = "liba_tmpl00000001";
    const relId = "librel_tmpl00000100";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId,
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Alpha Desk Workspace Template",
      listingSummary: "Multi-widget Vega + Plugin desk template",
      categories: ["workspace"],
      tags: ["template", "desk"],
      contentSha256: "d".repeat(64),
      dependencyLock: makeTemplateDependencyLock(registryVersion),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      parameterSlots: [{ name: "symbol", label: "Target Symbol", defaultValue: "2330.TW" }],
    };
    const asset: LibraryAsset = {
      assetId,
      assetKind: "workspace_template",
      visibility: "tenant_published",
      status: "active",
      title: "Alpha Desk Workspace Template",
      description: "Multi-widget Vega + Plugin desk template",
      categories: ["workspace"],
      tags: ["template", "desk"],
      latestReleaseId: relId,
      latestReleaseNumber: 1,
      sensitivity: "user_private",
      canExport: true,
      originType: "authored",
      attributionVerified: true,
      publisherUserId: "user-a",
      createdAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      etag: '"lib-asset:tmpl:v1"',
      currentDraftRevisionId: "librev_tpl_01",
      releases: [rel],
    };
    this.assets.set(assetId, asset);
    this.releases.set(relId, rel);
    return { asset, release: rel };
  }

  private canReadAsset(asset: LibraryAsset): boolean {
    if (asset.publisherUserId === this.currentUser) return true;
    if (asset.visibility === "tenant_published") {
      return asset.releases.some((r) => r.publicationState === "published" || r.publicationState === "deprecated");
    }
    if (asset.visibility === "shared") {
      return [...this.grants.values()].some(
        (g) => g.assetId === asset.assetId && !g.revokedAt && g.principalId === this.currentUser,
      );
    }
    return false;
  }

  private json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });
  }

  private err(status: number, code: string, detailType: string, message: string, retryable = false): Response {
    return this.json(
      { error: { code, message, retryable, details: { detail_type: detailType } } },
      status,
    );
  }

  private dependencyLockForDraft(asset: LibraryAsset): LibraryDependencyLockV1 {
    if (asset.assetKind === "workspace_template") return makeTemplateDependencyLock();
    const payload = this.assetPayloads.get(asset.assetId);
    const widgetType = String(payload?.widgetType ?? payload?.widget_type ?? "");
    const renderMode = String(payload?.render_mode ?? payload?.renderMode ?? "");
    const rendererAdapter = String(payload?.renderer_adapter ?? payload?.rendererAdapter ?? "");
    const registryVersion =
      String(payload?.registry_version ?? payload?.registryVersion ?? "") === WIDGET_REGISTRY_V2_VERSION
        ? WIDGET_REGISTRY_V2_VERSION
        : WIDGET_REGISTRY_V3_VERSION;
    if (renderMode === "plugin" || widgetType === "candidate_funnel") {
      return makePluginDependencyLock("1.0.0", registryVersion);
    }
    if (widgetType === "factor_series") {
      return makeFactorDependencyLock();
    }
    if (rendererAdapter === "echarts" || widgetType === "branch_accumulation_heatmap") {
      return makeEChartsDependencyLock(registryVersion);
    }
    return makeVegaDependencyLock(registryVersion);
  }

  private widgetForRelease(rel: LibraryRelease, strategyId: string): TradingRoomWidgetSpec {
    const widgetId = `installed-${rel.releaseId}`;
    const registryVersion =
      rel.dependencyLock.registry.registry_version === WIDGET_REGISTRY_V2_VERSION
        ? WIDGET_REGISTRY_V2_VERSION
        : WIDGET_REGISTRY_V3_VERSION;
    if (rel.dependencyLock.plugins && rel.dependencyLock.plugins.length > 0) {
      return makeReviewedPluginWidgetSpec(
        rel.releaseVersion === "1.1.0" ? "1.1.0" : "1.0.0",
        widgetId,
        { registryVersion, strategyId },
      );
    }
    if ((rel.dependencyLock.factor_rules ?? []).length > 0) {
      return makeFactorWidgetSpec(widgetId);
    }
    const firstDef = rel.dependencyLock.widget_definitions?.[0];
    if (firstDef?.renderer_mode === "echarts") {
      return makeEChartsWidgetSpec(widgetId, { registryVersion, strategyId });
    }
    return makeVegaWidgetSpec(widgetId, { registryVersion, strategyId });
  }

  private withUpdateAvailable(ins: LibraryInstallation): LibraryInstallation {
    const rel = this.releases.get(ins.releaseId);
    const asset = this.assets.get(ins.assetId);
    if (!rel || !asset) return ins;
    const newer = asset.releases
      .filter((r) => r.releaseNumber > rel.releaseNumber && r.publicationState === "published")
      .sort((a, b) => b.releaseNumber - a.releaseNumber)[0];
    return {
      ...ins,
      updateAvailable: newer
        ? {
            newerReleaseId: newer.releaseId,
            newerReleaseVersion: newer.releaseVersion,
            compatibilityClass: newer.compatibilityClass,
            dataDelta: { added: [], removed: [] },
            rendererDelta: { added: [], removed: [] },
            factorRuleDelta: { added: [], removed: [] },
          }
        : null,
    };
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl, "https://bff.test");
    const method = (init?.method ?? "GET").toUpperCase();
    const path = url.pathname;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : {};

    // Data V2 query endpoint (POST /bff/agora/trading-data/query)
    if (method === "POST" && path === "/bff/agora/trading-data/query") {
      const dataSourceId = String(body.data_source_id ?? "");
      const widgetType = String(body.widget_type ?? "");
      const entitled = this.entitledSourcesByUser[this.currentUser] ?? new Set<string>();
      if (!entitled.has(dataSourceId)) {
        return this.json({
          data: {
            widget_type: widgetType,
            status: "denied",
            unavailable_reason: "DATASET_NOT_ENTITLED",
            as_of: "2026-12-08T10:00:00Z",
            data: {},
          },
        });
      }
      if (dataSourceId === CANONICAL_FACTOR_DATA_SOURCE) {
        return this.json({
          data: {
            widget_type: widgetType,
            status: "ok",
            as_of: "2026-12-08T10:00:00Z",
            data: {
              rule_ref: body.query?.rule_ref ?? FACTOR_MOMENTUM_RULE_REF,
              rule_version: FACTOR_MOMENTUM_RULE_VERSION,
              rule_digest: body.query?.rule_digest ?? FACTOR_MOMENTUM_RULE_DIGEST,
              evaluator_semantics_version: FACTOR_EVALUATOR_SEMANTICS_VERSION,
              missing_value_policy: "null",
              points: [
                { timestamp: "2026-12-04T05:30:00Z", value: null, validity_reason: "insufficient_history" },
                { timestamp: "2026-12-05T05:30:00Z", value: 0, validity_reason: null },
                { timestamp: "2026-12-08T05:30:00Z", value: 1.42, validity_reason: null },
              ],
            },
          },
        });
      }
      if (dataSourceId === CANONICAL_PLUGIN_DATA_SOURCE) {
        return this.json({
          data: {
            widget_type: widgetType,
            status: "ok",
            as_of: "2026-12-08T10:00:00Z",
            data: {
              funnel: [
                { status: "screened", stage: "screened", count: 42 },
                { status: "shortlisted", stage: "shortlisted", count: 14 },
                { status: "monitoring", stage: "monitoring", count: 5 },
              ],
            },
          },
        });
      }
      return this.json({
        data: {
          widget_type: widgetType,
          status: "ok",
          as_of: "2026-12-08T10:00:00Z",
          data: {
            points: [
              { trade_date: "2026-12-05T00:00:00Z", close: 1020, cumulative_net_value: 18500, branch_id: "9268", net_value: 4200 },
              { trade_date: "2026-12-08T00:00:00Z", close: 1045, cumulative_net_value: 24900, branch_id: "9268", net_value: 6400 },
            ],
          },
        },
      });
    }

    // Plugin runtime status endpoint (GET /bff/agora/widget-runtime/status)
    if (method === "GET" && path === "/bff/agora/widget-runtime/status") {
      if (this.failNextPluginStatusWith503) {
        this.failNextPluginStatusWith503 = false;
        return this.err(503, "BACKEND_UNAVAILABLE", "runtime_status_unavailable", "Status unavailable", true);
      }
      const contextRevision = url.searchParams.get("context_revision") ?? "";
      const widgetIds = url.searchParams.getAll("widget_ids");
      const checkedMs = Date.parse(this.pluginStatusNowIso);
      const validUntil = new Date(checkedMs + this.pluginStatusWindowMs).toISOString();
      const items = widgetIds.map((wid) => {
        const ins = [...this.installations.values()].find((i) =>
          (i.installedWidgetIds ?? []).includes(wid),
        );
        const rel = ins ? this.releases.get(ins.releaseId) : undefined;
        const pluginLock = rel?.dependencyLock.plugins?.[0] ?? {
          plugin_id: PLUGIN_100.plugin_id,
          plugin_version: PLUGIN_100.plugin_version,
          artifact_digest: PLUGIN_100.artifact_digest,
          host_api_version: PLUGIN_100.host_api_version,
        };
        const isRevoked = rel?.publicationState === "revoked" || ins?.status === "revoked_blocked";
        const decision =
          this.pluginStatusDecisionOverride ?? (isRevoked ? "blocked_revoked" : "allow");
        return {
          widget_id: wid,
          plugin_id: pluginLock.plugin_id,
          plugin_version: pluginLock.plugin_version,
          artifact_digest: pluginLock.artifact_digest,
          host_api_version: pluginLock.host_api_version,
          decision,
          reason_code: decision === "blocked_revoked" ? "LIBRARY_RELEASE_REVOKED" : null,
        };
      });
      return this.json({
        data: {
          status_version: "1.0",
          mode: "full",
          context_revision: contextRevision,
          request_hash: `sha256:${"3".repeat(64)}`,
          status_revision: `sha256:${String(this.seq++).padStart(64, "0")}`,
          checked_at: this.pluginStatusNowIso,
          valid_until: validUntil,
          items,
        },
      });
    }

    // Workspace read by strategy lens
    const wsByStrategyMatch = path.match(/^\/bff\/agora\/strategies\/([^/]+)\/trading-room\/workspace$/);
    if (method === "GET" && wsByStrategyMatch) {
      const stratId = decodeURIComponent(wsByStrategyMatch[1]);
      const rec = [...this.workspaces.values()].find((w) => w.workspace.strategyId === stratId);
      if (!rec) return this.err(404, "RESOURCE_NOT_FOUND", "workspace_not_found", "Workspace not found");
      return this.json({ data: { workspace: rec.workspace } }, 200, { ETag: rec.etag });
    }

    // Workspace read by id (for refresh)
    const wsMatch = path.match(/^\/bff\/agora\/trading-room\/workspaces\/([^/]+)$/);
    if (method === "GET" && wsMatch) {
      const rec = this.workspaces.get(decodeURIComponent(wsMatch[1]));
      if (!rec) return this.err(404, "RESOURCE_NOT_FOUND", "workspace_not_found", "Workspace not found");
      return this.json({ data: { workspace: rec.workspace } }, 200, { ETag: rec.etag });
    }

    // Search
    if (method === "GET" && path === "/bff/agora/library/search") {
      const scope = url.searchParams.get("scope") ?? "all";
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const kind = url.searchParams.get("kind");
      const tag = url.searchParams.get("tag");
      const renderer = url.searchParams.get("renderer");
      const dataSource = url.searchParams.get("data_source");
      const items: LibrarySearchItem[] = [];
      for (const asset of this.assets.values()) {
        if (!this.canReadAsset(asset)) continue;
        if (scope === "mine" && asset.publisherUserId !== this.currentUser) continue;
        if (scope === "tenant" && asset.visibility !== "tenant_published") continue;
        if (scope === "shared" && asset.visibility !== "shared") continue;
        if (kind && asset.assetKind !== kind) continue;
        if (tag && !asset.tags.includes(tag)) continue;
        const latestRel = asset.latestReleaseId ? this.releases.get(asset.latestReleaseId) : undefined;
        if (
          latestRel &&
          (latestRel.publicationState === "unlisted" || latestRel.publicationState === "revoked") &&
          asset.publisherUserId !== this.currentUser
        ) {
          continue;
        }
        if (renderer) {
          const modes = (latestRel?.dependencyLock.widget_definitions ?? []).map((w) => w.renderer_mode);
          if (!modes.includes(renderer)) continue;
        }
        if (dataSource) {
          const sources = (latestRel?.dependencyLock.data_requirements ?? []).map((d) => d.data_source_id);
          if (!sources.includes(dataSource)) continue;
        }
        if (q && !`${asset.title} ${asset.description} ${asset.tags.join(" ")}`.toLowerCase().includes(q)) {
          continue;
        }
        items.push({
          assetId: asset.assetId,
          releaseId: latestRel?.releaseId ?? null,
          title: asset.title,
          summary: asset.description,
          assetKind: asset.assetKind,
          visibility: asset.visibility,
          categories: asset.categories,
          tags: asset.tags,
          sensitivity: asset.sensitivity,
          compatibilityStatus: latestRel?.publicationState === "deprecated" ? "deprecated" : "compatible",
          releaseVersion: latestRel?.releaseVersion ?? null,
        });
      }
      return this.json({ data: { items, total: items.length, nextCursor: null } });
    }

    // Create asset
    if (method === "POST" && path === "/bff/agora/library/assets") {
      const assetId = this.nextId("liba");
      const asset: LibraryAsset = {
        assetId,
        assetKind: body.assetKind,
        visibility: "private",
        status: "draft",
        title: body.title,
        description: body.description ?? "",
        categories: body.categories ?? [],
        tags: body.tags ?? [],
        latestReleaseId: null,
        latestReleaseNumber: 0,
        sensitivity: body.sensitivity ?? "user_private",
        canExport: Boolean(body.canExport),
        originType: "authored",
        originRef: body.originRef ?? null,
        attributionVerified: true,
        publisherUserId: this.currentUser,
        createdAt: "2026-12-08T01:00:00Z",
        updatedAt: "2026-12-08T01:00:00Z",
        etag: `"lib-asset:${assetId}:v1"`,
        currentDraftRevisionId: this.nextId("librev"),
        releases: [],
      };
      this.assets.set(assetId, asset);
      if (body.payload && typeof body.payload === "object") {
        this.assetPayloads.set(assetId, body.payload as Record<string, unknown>);
      }
      return this.json({ data: { asset } }, 201, { ETag: asset.etag });
    }

    // Get / Patch / Delete asset
    const assetMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)$/);
    if (assetMatch) {
      const asset = this.assets.get(decodeURIComponent(assetMatch[1]));
      if (!asset || !this.canReadAsset(asset)) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
      }
      if (method === "GET") {
        return this.json({ data: { asset } }, 200, { ETag: asset.etag });
      }
      if (method === "PATCH") {
        if (asset.publisherUserId !== this.currentUser) {
          return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
        }
        if (headers["If-Match"] !== asset.etag) {
          return this.err(412, "STATE_CONFLICT", "library_asset_etag_mismatch", "Asset changed concurrently", true);
        }
        if (typeof body.title === "string") asset.title = body.title;
        if (typeof body.description === "string") asset.description = body.description;
        asset.etag = `"lib-asset:${asset.assetId}:v${this.seq++}"`;
        return this.json({ data: { asset } }, 200, { ETag: asset.etag });
      }
      if (method === "DELETE") {
        if (asset.publisherUserId !== this.currentUser) {
          return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
        }
        this.assets.delete(asset.assetId);
        return this.json({ data: { assetId: asset.assetId, result: "deleted" } });
      }
    }

    // Publish preview
    const pubPrevMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)\/publish-preview$/);
    if (method === "POST" && pubPrevMatch) {
      const asset = this.assets.get(decodeURIComponent(pubPrevMatch[1]));
      if (!asset || asset.publisherUserId !== this.currentUser) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
      }
      return this.json({
        data: {
          assetId: asset.assetId,
          sanitizedPayload: {},
          redactedFields: ["$.query.filters.account_id"],
          audienceSummary: { visibility: body.targetVisibility, tenantId: "tenant-dev" },
          sanitizationRequired: true,
          previewDigest: "1".repeat(64),
          confirmationToken: "2026-12-08T23:59:59Z.validtoken",
          expiresAt: "2026-12-08T23:59:59Z",
        },
      });
    }

    // Publish release
    const pubRelMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)\/releases$/);
    if (method === "POST" && pubRelMatch) {
      const asset = this.assets.get(decodeURIComponent(pubRelMatch[1]));
      if (!asset || asset.publisherUserId !== this.currentUser) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
      }
      if (headers["If-Match"] && headers["If-Match"] !== asset.etag) {
        return this.err(412, "STATE_CONFLICT", "library_asset_etag_mismatch", "Asset changed concurrently", true);
      }
      const relId = this.nextId("librel");
      const relNum = asset.latestReleaseNumber + 1;
      const depLock = this.dependencyLockForDraft(asset);
      const rel: LibraryRelease = {
        releaseId: relId,
        assetId: asset.assetId,
        releaseNumber: relNum,
        releaseVersion: body.releaseVersion,
        compatibilityClass: body.compatibilityClass ?? "minor",
        publicationState: "published",
        visibility: body.targetVisibility,
        listingTitle: body.listingTitle ?? asset.title,
        listingSummary: body.listingSummary ?? asset.description,
        categories: body.categories ?? asset.categories,
        tags: body.tags ?? asset.tags,
        contentSha256: depLock.content.content_sha256 ?? "a".repeat(64),
        dependencyLock: depLock,
        publisherUserId: this.currentUser,
        publishedAt: "2026-12-08T02:00:00Z",
        updatedAt: "2026-12-08T02:00:00Z",
      };
      this.releases.set(relId, rel);
      asset.releases.push(rel);
      asset.latestReleaseId = relId;
      asset.latestReleaseNumber = relNum;
      asset.visibility = body.targetVisibility;
      asset.status = "active";
      asset.etag = `"lib-asset:${asset.assetId}:v${relNum + 1}"`;
      return this.json({ data: { release: rel } }, 201, { ETag: asset.etag });
    }

    // Grants
    const grantPutMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)\/grants$/);
    if (method === "PUT" && grantPutMatch) {
      const asset = this.assets.get(decodeURIComponent(grantPutMatch[1]));
      if (!asset || asset.publisherUserId !== this.currentUser) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
      }
      const grant: LibraryAccessGrant = {
        grantId: this.nextId("libgr"),
        assetId: asset.assetId,
        principalType: body.principalType,
        principalId: body.principalId,
        permission: body.permission,
        createdAt: "2026-12-08T02:00:00Z",
        revokedAt: null,
      };
      this.grants.set(grant.grantId, grant);
      return this.json({ data: { grant } }, 200, { ETag: asset.etag });
    }

    const grantDelMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)\/grants\/([^/]+)$/);
    if (method === "DELETE" && grantDelMatch) {
      const grant = this.grants.get(decodeURIComponent(grantDelMatch[2]));
      if (!grant) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "grant not found");
      grant.revokedAt = "2026-12-08T02:05:00Z";
      return this.json({ data: { grant } });
    }

    // Release get & lifecycle (unlist/deprecate/revoke)
    const relGetMatch = path.match(/^\/bff\/agora\/library\/releases\/([^/]+)$/);
    if (method === "GET" && relGetMatch) {
      const rel = this.releases.get(decodeURIComponent(relGetMatch[1]));
      const asset = rel ? this.assets.get(rel.assetId) : undefined;
      if (!rel || !asset || !this.canReadAsset(asset)) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "release not found");
      }
      return this.json({ data: { release: rel } });
    }

    const relLifecycleMatch = path.match(/^\/bff\/agora\/library\/releases\/([^/]+)\/(unlist|deprecate|revoke)$/);
    if (method === "POST" && relLifecycleMatch) {
      const rel = this.releases.get(decodeURIComponent(relLifecycleMatch[1]));
      if (!rel) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "release not found");
      const action = relLifecycleMatch[2];
      if (action === "unlist") rel.publicationState = "unlisted";
      if (action === "deprecate") rel.publicationState = "deprecated";
      if (action === "revoke") {
        rel.publicationState = "revoked";
        for (const ins of this.installations.values()) {
          if (ins.releaseId === rel.releaseId && ins.status === "active") {
            ins.status = "revoked_blocked";
          }
        }
      }
      return this.json({ data: { release: rel } });
    }

    // Collections
    if (path === "/bff/agora/library/collections") {
      if (method === "GET") {
        return this.json({ data: { entries: [...this.collections.values()] } });
      }
      if (method === "POST") {
        const asset = this.assets.get(body.assetId);
        if (!asset || !this.canReadAsset(asset)) {
          return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "asset not found");
        }
        const entry: LibraryCollectionEntry = {
          entryId: this.nextId("libcol"),
          assetId: asset.assetId,
          pinnedReleaseId: body.releaseId ?? asset.latestReleaseId ?? null,
          folderName: body.folderName ?? "default",
          personalTags: body.personalTags ?? [],
          followUpdates: Boolean(body.followUpdates),
          accessStatus: "available",
          title: asset.title,
          createdAt: "2026-12-08T02:00:00Z",
          updatedAt: "2026-12-08T02:00:00Z",
          updateAvailable: null,
        };
        this.collections.set(entry.entryId, entry);
        return this.json({ data: { entry } }, 201);
      }
    }

    const colItemMatch = path.match(/^\/bff\/agora\/library\/collections\/([^/]+)$/);
    if (colItemMatch) {
      const id = decodeURIComponent(colItemMatch[1]);
      const entry = this.collections.get(id);
      if (!entry) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "collection not found");
      if (method === "PATCH") {
        if (body.folderName !== undefined) entry.folderName = body.folderName;
        if (body.personalTags !== undefined) entry.personalTags = body.personalTags;
        if (body.followUpdates !== undefined) entry.followUpdates = body.followUpdates;
        return this.json({ data: { entry } });
      }
      if (method === "DELETE") {
        this.collections.delete(id);
        return this.json({ data: { entryId: id, removed: true } });
      }
    }

    // Export
    const expAssetMatch = path.match(/^\/bff\/agora\/library\/(assets|releases)\/([^/]+)\/export$/);
    if (method === "POST" && expAssetMatch) {
      const targetId = decodeURIComponent(expAssetMatch[2]);
      const asset =
        expAssetMatch[1] === "releases"
          ? this.assets.get(this.releases.get(targetId)?.assetId ?? "")
          : this.assets.get(targetId);
      if (!asset || !this.canReadAsset(asset)) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "asset not found");
      }
      if (asset.sensitivity === "restricted") {
        return this.err(403, "PERMISSION_DENIED", "library_export_forbidden_by_sensitivity", "Restricted widget cannot be exported");
      }
      const pkg = makeValidPortablePackage();
      pkg.title = asset.title;
      return this.json({ data: { package: pkg, redactedFields: ["$.query.filters.account_id"], assetId: asset.assetId } });
    }

    // Import
    if (method === "POST" && path === "/bff/agora/library/import") {
      if (body.package_schema !== LIBRARY_PACKAGE_SCHEMA) {
        return this.err(422, "VALIDATION_FAILED", "library_import_schema_invalid", "Invalid package schema");
      }
      const raw = JSON.stringify(body);
      if (raw.includes("<script") || raw.includes("javascript:") || raw.includes("place_order")) {
        return this.err(422, "VALIDATION_FAILED", "library_import_forbidden_content", "Forbidden content detected");
      }
      if (body.package_sha256 === "bad_digest") {
        return this.err(422, "VALIDATION_FAILED", "library_import_digest_mismatch", "Digest mismatch");
      }
      const assetId = this.nextId("liba");
      const asset: LibraryAsset = {
        assetId,
        assetKind: body.asset_kind ?? "widget",
        visibility: "private",
        status: "draft",
        title: body.title ?? "Imported Draft",
        description: body.description ?? "",
        categories: body.categories ?? [],
        tags: body.tags ?? [],
        latestReleaseId: null,
        latestReleaseNumber: 0,
        sensitivity: body.sensitivity ?? "user_private",
        canExport: false,
        originType: "imported",
        originRef: body.origin_release_id ?? null,
        attributionVerified: false,
        publisherUserId: this.currentUser,
        createdAt: "2026-12-08T03:00:00Z",
        updatedAt: "2026-12-08T03:00:00Z",
        etag: `"lib-asset:${assetId}:v1"`,
        currentDraftRevisionId: this.nextId("librev"),
        importReport: { missingDependencies: [], unavailableSources: [] },
        releases: [],
      };
      this.assets.set(assetId, asset);
      return this.json({ data: { asset } }, 201, { ETag: asset.etag });
    }

    // Installations preview
    if (method === "POST" && path === "/bff/agora/library/installations/preview") {
      const rel = this.releases.get(body.releaseId);
      const asset = rel ? this.assets.get(rel.assetId) : undefined;
      if (!rel || !asset || !this.canReadAsset(asset)) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "release not found");
      }
      if (rel.publicationState === "unlisted") {
        return this.err(409, "STATE_CONFLICT", "library_release_unlisted", "Release was unlisted");
      }
      if (rel.publicationState === "revoked") {
        return this.err(409, "STATE_CONFLICT", "library_release_revoked", "Release was revoked");
      }
      const wsRec = this.workspaces.get(body.workspaceId);
      if (!wsRec) return this.err(404, "RESOURCE_NOT_FOUND", "workspace_not_found", "workspace not found");
      const entitled = this.entitledSourcesByUser[this.currentUser] ?? new Set<string>();
      const deselected = new Set<string>(body.deselectedOptionalWidgetIds ?? []);
      const missing: Array<{ widgetId: string; reason: string; dataSource?: string }> = [];
      const reqs = rel.dependencyLock.data_requirements ?? [];
      const constituents = rel.dependencyLock.constituent_widgets ?? [];
      reqs.forEach((req, idx) => {
        const wid = constituents[idx]?.widget_slot_id ?? `slot-${idx}`;
        if (!entitled.has(req.data_source_id) && !deselected.has(wid)) {
          missing.push({
            widgetId: wid,
            reason: "library_source_entitlement_missing",
            dataSource: req.data_source_id,
          });
        }
      });
      const canActivate = missing.length === 0;
      let savedDraftAssetId: string | null = null;
      if (!canActivate && body.saveUnavailableDraft) {
        savedDraftAssetId = this.nextId("liba");
      }
      const previewId = this.nextId("libprev");
      this.previews.set(previewId, {
        previewId,
        kind: "install",
        releaseId: rel.releaseId,
        workspaceId: wsRec.workspace.id,
        deselected: [...deselected],
        canActivate,
      });
      return this.json(
        {
          data: {
            previewId,
            releaseId: rel.releaseId,
            canActivate,
            missingDependencies: missing,
            baseWorkspaceEtag: wsRec.etag,
            acceptanceMode: "replace",
            recipientBindings: {
              slots: body.parameterBindings ?? {},
              resolvedSources: reqs.map((r) => r.data_source_id),
            },
            sourceKind: "library_install",
            savedDraftAssetId,
          },
        },
        201,
      );
    }

    // Installations apply
    if (method === "POST" && path === "/bff/agora/library/installations/apply") {
      const idemKey = headers["Idempotency-Key"] ?? "";
      const payloadHash = JSON.stringify({ path, body });
      this.seenApplyIdemKeys.push(idemKey);
      if (this.failNextApplyWith503) {
        this.failNextApplyWith503 = false;
        return this.err(503, "BACKEND_UNAVAILABLE", "library_persistence_retryable", "Transient error", true);
      }
      if (idemKey && this.appliedIdemKeys.has(idemKey)) {
        const cached = this.appliedIdemKeys.get(idemKey)!;
        if (cached.payloadHash !== payloadHash) {
          return this.err(
            409,
            "STATE_CONFLICT",
            "idempotency_payload_mismatch",
            "Idempotency-Key already used with a different payload",
          );
        }
        return this.json(cached.body, cached.status, { ETag: cached.etag, "Idempotency-Replayed": "true" });
      }
      const prev = this.previews.get(body.previewId);
      if (!prev) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "preview not found");
      const rel = this.releases.get(String(prev.releaseId))!;
      if (rel.publicationState === "unlisted") {
        return this.err(409, "STATE_CONFLICT", "library_release_unlisted", "Release unlisted after preview");
      }
      if (rel.publicationState === "revoked") {
        return this.err(409, "STATE_CONFLICT", "library_release_revoked", "Release revoked after preview");
      }
      const wsRec = this.workspaces.get(String(prev.workspaceId))!;
      if (this.failNextApplyWith412 || headers["If-Match"] !== wsRec.etag) {
        this.failNextApplyWith412 = false;
        return this.err(412, "STATE_CONFLICT", "workspace_etag_mismatch", "Workspace changed concurrently", true);
      }
      const nextWs: TradingRoomWorkspace = JSON.parse(JSON.stringify(wsRec.workspace));
      nextWs.dashboardVersion += 1;
      const newWidget = this.widgetForRelease(rel, nextWs.strategyId);
      nextWs.views[0].widgets.push(newWidget);
      nextWs.views[0].widgetCount = nextWs.views[0].widgets.length;
      const nextEtag = `"tr-workspace:${nextWs.id}:v${nextWs.dashboardVersion}"`;
      this.workspaces.set(nextWs.id, { workspace: nextWs, etag: nextEtag });
      this.workspaceVersions.get(nextWs.id)!.push(JSON.parse(JSON.stringify(nextWs)));

      const deselected = prev.deselected as string[];
      if (deselected.length > 0) {
        const draftAssetId = this.nextId("liba");
        const payload = {
          data: {
            installation: null,
            installationId: null,
            workspace: nextWs,
            version: { id: `trdv_${nextWs.id}_v${nextWs.dashboardVersion}`, dashboardVersion: nextWs.dashboardVersion },
            mode: "copied",
            draftAssetId,
          },
        };
        if (idemKey) {
          this.appliedIdemKeys.set(idemKey, { payloadHash, status: 200, body: payload, etag: nextEtag });
        }
        return this.json(payload, 200, { ETag: nextEtag });
      }

      const insId = this.nextId("libins");
      const ins: LibraryInstallation = {
        installationId: insId,
        assetId: rel.assetId,
        releaseId: rel.releaseId,
        assetKind: this.assets.get(rel.assetId)?.assetKind,
        workspaceId: nextWs.id,
        workspaceVersionId: `trdv_${nextWs.id}_v${nextWs.dashboardVersion}`,
        pinnedReleaseNumber: rel.releaseNumber,
        pinnedReleaseVersion: rel.releaseVersion,
        dependencyLock: rel.dependencyLock,
        installedViewIds: [],
        installedWidgetIds: [newWidget.id],
        status: "active",
        previousInstallationId: null,
        sourceProposalId: String(prev.previewId),
      };
      this.installations.set(insId, ins);
      const payload = {
        data: {
          installation: this.withUpdateAvailable(ins),
          installationId: insId,
          workspace: nextWs,
          version: { id: ins.workspaceVersionId, dashboardVersion: nextWs.dashboardVersion },
        },
      };
      if (idemKey) {
        this.appliedIdemKeys.set(idemKey, { payloadHash, status: 200, body: payload, etag: nextEtag });
      }
      return this.json(payload, 200, { ETag: nextEtag });
    }

    // List installations (optional workspace_id filter)
    if (method === "GET" && path === "/bff/agora/library/installations") {
      const workspaceIdFilter = url.searchParams.get("workspace_id");
      const rows = [...this.installations.values()]
        .filter((i) => !workspaceIdFilter || i.workspaceId === workspaceIdFilter)
        .map((i) => this.withUpdateAvailable(i));
      return this.json({ data: { installations: rows } });
    }

    // Lifecycle previews (upgrade / rollback / uninstall)
    const lcPrevMatch = path.match(/^\/bff\/agora\/library\/installations\/([^/]+)\/(upgrade|rollback|uninstall)-preview$/);
    if (method === "POST" && lcPrevMatch) {
      const ins = this.installations.get(decodeURIComponent(lcPrevMatch[1]));
      const kind = lcPrevMatch[2] as "upgrade" | "rollback" | "uninstall";
      if (!ins) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "installation not found");
      const wsRec = this.workspaces.get(ins.workspaceId ?? "")!;
      const previewId = this.nextId("libprev");
      const targetRelId = body.targetReleaseId ?? this.withUpdateAvailable(ins).updateAvailable?.newerReleaseId ?? ins.releaseId;
      this.previews.set(previewId, {
        previewId,
        kind,
        installationId: ins.installationId,
        releaseId: targetRelId,
        workspaceId: wsRec.workspace.id,
      });
      const detail =
        kind === "upgrade"
          ? { fromVersion: ins.pinnedReleaseVersion, toVersion: this.releases.get(targetRelId)?.releaseVersion }
          : kind === "rollback"
            ? { toVersion: this.installations.get(ins.previousInstallationId ?? "")?.pinnedReleaseVersion }
            : { removesWidgets: ins.installedWidgetIds ?? [], removesViews: ins.installedViewIds ?? [] };
      return this.json(
        {
          data: {
            previewId,
            installationId: ins.installationId,
            kind,
            baseWorkspaceEtag: wsRec.etag,
            canActivate: true,
            ...detail,
          },
        },
        201,
      );
    }

    // Lifecycle apply (upgrade / rollback / uninstall)
    const lcApplyMatch = path.match(/^\/bff\/agora\/library\/installations\/([^/]+)\/(upgrade|rollback|uninstall)-apply$/);
    if (method === "POST" && lcApplyMatch) {
      const ins = this.installations.get(decodeURIComponent(lcApplyMatch[1]));
      const kind = lcApplyMatch[2] as "upgrade" | "rollback" | "uninstall";
      const prev = this.previews.get(body.previewId);
      if (!ins || !prev) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "preview not found");
      const wsRec = this.workspaces.get(ins.workspaceId ?? "")!;
      if (headers["If-Match"] !== wsRec.etag) {
        return this.err(412, "STATE_CONFLICT", "workspace_etag_mismatch", "Workspace changed concurrently", true);
      }
      const nextWs: TradingRoomWorkspace = JSON.parse(JSON.stringify(wsRec.workspace));
      nextWs.dashboardVersion += 1;

      let resultIns: LibraryInstallation;
      if (kind === "uninstall") {
        const removeSet = new Set(ins.installedWidgetIds ?? []);
        nextWs.views[0].widgets = nextWs.views[0].widgets.filter((w) => !removeSet.has(w.id));
        nextWs.views[0].widgetCount = nextWs.views[0].widgets.length;
        ins.status = "uninstalled";
        resultIns = ins;
      } else if (kind === "upgrade") {
        const targetRel = this.releases.get(String(prev.releaseId))!;
        const removeSet = new Set(ins.installedWidgetIds ?? []);
        nextWs.views[0].widgets = nextWs.views[0].widgets.filter((w) => !removeSet.has(w.id));
        const upgradedWidget = this.widgetForRelease(targetRel, nextWs.strategyId);
        nextWs.views[0].widgets.push(upgradedWidget);
        nextWs.views[0].widgetCount = nextWs.views[0].widgets.length;
        ins.status = "upgraded";
        const newInsId = this.nextId("libins");
        resultIns = {
          ...ins,
          installationId: newInsId,
          releaseId: targetRel.releaseId,
          pinnedReleaseNumber: targetRel.releaseNumber,
          pinnedReleaseVersion: targetRel.releaseVersion,
          dependencyLock: targetRel.dependencyLock,
          installedWidgetIds: [upgradedWidget.id],
          status: "active",
          previousInstallationId: ins.installationId,
        };
        this.installations.set(newInsId, resultIns);
      } else {
        const oldIns = this.installations.get(ins.previousInstallationId ?? "")!;
        const oldRel = this.releases.get(oldIns.releaseId)!;
        if (oldRel.publicationState === "revoked") {
          return this.err(409, "STATE_CONFLICT", "library_release_revoked", "Rollback target release was revoked");
        }
        const removeSet = new Set(ins.installedWidgetIds ?? []);
        nextWs.views[0].widgets = nextWs.views[0].widgets.filter((w) => !removeSet.has(w.id));
        const restoredWidget = this.widgetForRelease(oldRel, nextWs.strategyId);
        restoredWidget.id = oldIns.installedWidgetIds?.[0] ?? restoredWidget.id;
        nextWs.views[0].widgets.push(restoredWidget);
        nextWs.views[0].widgetCount = nextWs.views[0].widgets.length;
        ins.status = "rolled_back";
        oldIns.status = "active";
        resultIns = oldIns;
      }

      const nextEtag = `"tr-workspace:${nextWs.id}:v${nextWs.dashboardVersion}"`;
      this.workspaces.set(nextWs.id, { workspace: nextWs, etag: nextEtag });
      return this.json(
        {
          data: {
            installation: this.withUpdateAvailable(resultIns),
            installationId: resultIns.installationId,
            workspace: nextWs,
            version: { id: `trdv_${nextWs.id}_v${nextWs.dashboardVersion}`, dashboardVersion: nextWs.dashboardVersion },
          },
        },
        200,
        { ETag: nextEtag },
      );
    }

    return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", `Unhandled mock route ${method} ${path}`);
  };
}
