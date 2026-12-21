import type {
  ChartSpecV1,
  ChartSpecV2,
  ChartSpecV2_1,
  ChartSpecV2_chart_node,
  ChartSpecV2_interaction,
  ChartSpecV2_leaf,
  WidgetRegistryV2,
  WidgetRegistryV2_entry,
  WidgetRegistryV3,
  WidgetRegistryV3_entry,
  WidgetRegistryV4,
  WidgetRegistryV4_entry,
  WidgetRegistryV5,
  WidgetRegistryV5_entry,
  WidgetSpecV2,
  WidgetSpecV2_1,
  WidgetSpecV2_2,
  interaction as ChartSpecV1Interaction,
} from "@/lib/bff-v1/agora/types";
import type { TradingRoomWidgetSpec } from "@/lib/bff-v1/agora/tradingRoomTypes";
import contractSnapshot from "@/lib/bff-v1/agora/contract-snapshot.json";

import { VEGA_DEPENDENCY_PINS, type ChartAdapterResolution } from "./adapters/types";
import registryReleaseManifestSource from "./registry.release.json";
import widgetRegistryV1Source from "./widget_registry.v1.json";
import widgetRegistryV2Source from "./widget_registry.v2.json";
import widgetRegistryV3Source from "./widget_registry.v3.json";
import widgetRegistryV4Source from "./widget_registry.v4.json";
import widgetRegistryV5Source from "./widget_registry.v5.json";

export const WIDGET_REGISTRY_V1_VERSION = "widget_registry.v1" as const;
export const WIDGET_REGISTRY_V2_VERSION = "widget_registry.v2" as const;
export const WIDGET_REGISTRY_V3_VERSION = "widget_registry.v3" as const;
export const WIDGET_REGISTRY_V4_VERSION = "widget_registry.v4" as const;
export const WIDGET_REGISTRY_V5_VERSION = "widget_registry.v5" as const;
/**
 * Preserved v1 constant for existing WidgetSpec 2.0 callers.
 * New WidgetSpec 2.1 records should pin DEFAULT_WIDGET_REGISTRY_VERSION_FOR_NEW_RECORDS
 * explicitly; consumers never resolve "latest".
 */
export const WIDGET_REGISTRY_VERSION = WIDGET_REGISTRY_V1_VERSION;
export const DEFAULT_WIDGET_REGISTRY_VERSION_FOR_NEW_RECORDS = WIDGET_REGISTRY_V2_VERSION;
export const SUPPORTED_WIDGET_REGISTRY_VERSIONS = [
  WIDGET_REGISTRY_V1_VERSION,
  WIDGET_REGISTRY_V2_VERSION,
  WIDGET_REGISTRY_V3_VERSION,
  WIDGET_REGISTRY_V4_VERSION,
  WIDGET_REGISTRY_V5_VERSION,
] as const;
export const SUPPORTED_WIDGET_SPEC_VERSIONS = ["2.0", "2.1", "2.2"] as const;
export const SUPPORTED_CHART_SPEC_VERSIONS = ["1.0", "2.0", "2.1"] as const;
export const WIDGET_REGISTRY_ENTRY_COUNT = 42 as const;
export const WIDGET_REGISTRY_V2_ENTRY_COUNT = 42 as const;
export const WIDGET_REGISTRY_V3_ENTRY_COUNT = 43 as const;
export const WIDGET_REGISTRY_V4_ENTRY_COUNT = 43 as const;
export const WIDGET_REGISTRY_V5_ENTRY_COUNT = 43 as const;

export const MAX_CHART_DEPTH = 4 as const;
export const MAX_CHART_LEAVES = 8 as const;
export const MAX_WIDGET_SPEC_BYTES = 128 * 1024;

export interface WidgetRegistryReleaseEntry {
  registry_version: WidgetRegistryVersion;
  file: string;
  sha256: `sha256:${string}`;
  state: "active" | "deprecated" | "revoked";
  created_at: string;
}

export interface WidgetRegistryReleaseManifest {
  releases: WidgetRegistryReleaseEntry[];
}

export const WIDGET_REGISTRY_RELEASE_MANIFEST =
  registryReleaseManifestSource as WidgetRegistryReleaseManifest;

function stripSha256Prefix(value: string): string {
  return value.startsWith("sha256:") ? value.slice("sha256:".length) : value;
}

export const AGORA_WIDGET_CONTRACT_HASHES = {
  widgetRegistryV1: stripSha256Prefix(
    contractSnapshot.widget_registry.releases["widget_registry.v1"].sha256,
  ),
  widgetRegistryV2: stripSha256Prefix(
    contractSnapshot.widget_registry.releases["widget_registry.v2"].sha256,
  ),
  widgetRegistryV3: stripSha256Prefix(
    contractSnapshot.widget_registry.releases["widget_registry.v3"].sha256,
  ),
  widgetRegistryV4: stripSha256Prefix(
    contractSnapshot.widget_registry.releases["widget_registry.v4"].sha256,
  ),
  widgetRegistryV5: stripSha256Prefix(
    contractSnapshot.widget_registry.releases["widget_registry.v5"].sha256,
  ),
  registryReleaseManifest: stripSha256Prefix(
    contractSnapshot.widget_registry.release_manifest.sha256,
  ),
  widgetSpecV2: contractSnapshot.files["specs/agora/v2/widget_spec_v2.schema.json"],
  widgetSpecV2_1: contractSnapshot.files["specs/agora/v3_1/widget_spec_v2_1.schema.json"],
  widgetSpecV2_2: contractSnapshot.files["specs/agora/v3_1/widget_spec_v2_2.schema.json"],
  chartSpecV1: contractSnapshot.files["specs/agora/v2/chart_spec_v1.schema.json"],
  chartSpecV2: contractSnapshot.files["specs/agora/v3_1/chart_spec_v2.schema.json"],
  chartSpecV2_1: contractSnapshot.files["specs/agora/v3_1/chart_spec_v2_1.schema.json"],
  widgetRegistryV2Schema:
    contractSnapshot.files["specs/agora/v3_1/widget_registry_v2.schema.json"],
  widgetRegistryV3Schema:
    contractSnapshot.files["specs/agora/v3_1/widget_registry_v3.schema.json"],
  widgetRegistryV4Schema:
    contractSnapshot.files["specs/agora/v3_1/widget_registry_v4.schema.json"],
  widgetRegistryV5Schema:
    contractSnapshot.files["specs/agora/v3_1/widget_registry_v5.schema.json"],
  dataV2Schema: contractSnapshot.files["specs/agora/v3_1/data_v2.schema.json"],
  pluginV1Schema: contractSnapshot.files["specs/agora/v3_1/plugin_v1.schema.json"],
  agoraLibraryV1_1Schema:
    contractSnapshot.files["specs/agora/v3_1/agora_library_v1_1.schema.json"],
  dashboardRecipeV2: contractSnapshot.files["specs/agora/v2/dashboard_recipe_v2.schema.json"],
} as const;

export const CHART_SPEC_KINDS = [
  "metric",
  "table",
  "line",
  "area",
  "bar",
  "stacked_bar",
  "heatmap",
  "scatter",
  "network",
  "timeline",
  "sankey",
  "candlestick",
  "gauge",
] as const;

export const CHART_ENCODING_CHANNELS = [
  "x",
  "y",
  "color",
  "size",
  "shape",
  "opacity",
  "row",
  "column",
  "label",
  "source",
  "target",
  "value",
  "open",
  "high",
  "low",
  "close",
  "volume",
  "time",
] as const;

export const CHART_TRANSFORM_TYPES = [
  "filter",
  "sort",
  "top_k",
  "aggregate",
  "window",
  "rolling_mean",
  "rolling_sum",
  "percent_change",
  "rank",
  "percentile",
  "normalize",
  "winsorize",
  "zscore",
  "bucket",
  "time_bucket",
  "join_by_key",
] as const;

export const WIDGET_INTERACTION_KINDS = [
  "open_candidate",
  "open_strategy",
  "open_position",
  "open_evidence",
  "open_research_run",
  "open_shadow_record",
  "filter_workspace",
  "cross_highlight",
  "add_to_monitoring",
  "remove_from_monitoring",
  "park_candidate",
  "request_more_research",
  "send_to_shadow",
  "request_widget_revision",
  "create_journal_note",
] as const;

export const BLOCKED_INTERACTION_KINDS = [
  "place_order",
  "submit_order",
  "enable_live",
  "bind_capital",
  "change_capital_binding",
  "runtime_binding",
  "write_runtime_binding",
  "invoke_broker",
  "open_management_route",
] as const;

export const WIDGET_RENDERER_ADAPTERS = [
  "echarts",
  "recharts",
  "builtin",
  "vega_lite",
  "plugin",
] as const;

export const CHART_SPEC_V2_OPTIONS_KEYS = [
  "stacked",
  "legend",
  "palette_ref",
  "number_format_ref",
] as const;

export type WidgetRegistryVersion = (typeof SUPPORTED_WIDGET_REGISTRY_VERSIONS)[number];
export type ChartSpecKind = (typeof CHART_SPEC_KINDS)[number];
export type ChartEncodingChannel = (typeof CHART_ENCODING_CHANNELS)[number];
export type ChartTransformType = (typeof CHART_TRANSFORM_TYPES)[number];
export type WidgetInteractionKind = (typeof WIDGET_INTERACTION_KINDS)[number];
export type WidgetRendererMode = "builtin" | "chart_spec" | "plugin";
export type WidgetRendererAdapter = (typeof WIDGET_RENDERER_ADAPTERS)[number];
export type WidgetSensitivity = WidgetSpecV2["sensitivity"];

export interface WidgetRegistryEntry {
  widget_type: string;
  display_name: string;
  description: string;
  category: string;
  renderer: "builtin" | "chart_spec";
  allowed_chart_kinds: ChartSpecKind[];
  allowed_data_sources: string[];
  required_fields: string[];
  optional_fields: string[];
  allowed_transforms: ChartTransformType[];
  allowed_interactions: WidgetInteractionKind[];
  sensitivity: WidgetSensitivity;
  phase: string;
  status: "active" | "inactive" | "deprecated";
}

export interface WidgetRegistry {
  registry_version: typeof WIDGET_REGISTRY_V1_VERSION;
  schema_version: string;
  created_at: string;
  entries: WidgetRegistryEntry[];
}

export type AnyWidgetRegistry =
  | WidgetRegistry
  | WidgetRegistryV2
  | WidgetRegistryV3
  | WidgetRegistryV4
  | WidgetRegistryV5;
export type AnyWidgetRegistryEntry =
  | WidgetRegistryEntry
  | WidgetRegistryV2_entry
  | WidgetRegistryV3_entry
  | WidgetRegistryV4_entry
  | WidgetRegistryV5_entry;

export type WidgetValidationErrorCode =
  | "INVALID_SPEC_VERSION"
  | "INVALID_REGISTRY_VERSION"
  | "SPEC_VERSION_UNSUPPORTED"
  | "REGISTRY_VERSION_UNSUPPORTED"
  | "REGISTRY_CHECKSUM_MALFORMED"
  | "REGISTRY_CHECKSUM_MISMATCH"
  | "PIN_MISMATCH"
  | "WIDGET_SIZE_EXCEEDED"
  | "UNKNOWN_WIDGET_TYPE"
  | "INACTIVE_WIDGET_TYPE"
  | "RENDERER_MISMATCH"
  | "ADAPTER_NOT_ALLOWED"
  | "PLUGIN_CHART_SPEC_NOT_DECLARED"
  | "PLUGIN_DIGEST_MISMATCH"
  | "CHART_VERSION_MISMATCH"
  | "SCHEMA_REQUIRED"
  | "SCHEMA_ADDITIONAL_PROPERTY"
  | "CHART_DEPTH_EXCEEDED"
  | "CHART_LEAF_LIMIT_EXCEEDED"
  | "CHART_NODE_ID_DUPLICATE"
  | "CHART_FORBIDDEN_EXPRESSION"
  | "FIELD_NOT_REGISTERED"
  | "COMPOSITION_NOT_ALLOWED"
  | "SELECTION_NOT_ALLOWED"
  | "UNAPPROVED_DATA_SOURCE"
  | "UNAPPROVED_CHART_KIND"
  | "UNAPPROVED_TRANSFORM"
  | "UNAPPROVED_INTERACTION"
  | "SENSITIVITY_DOWNGRADE";

export interface WidgetRegistryValidationFailure {
  code: WidgetValidationErrorCode;
  message: string;
  state?: "compatibility_unavailable";
  path?: string;
}

export type WidgetRegistryValidationResult =
  | {
      ok: true;
      entry: AnyWidgetRegistryEntry;
      registry_version: WidgetRegistryVersion;
      registry_checksum: `sha256:${string}`;
    }
  | ({ ok: false } & WidgetRegistryValidationFailure);

export interface WidgetRegistryLoadSuccess {
  ok: true;
  version: WidgetRegistryVersion;
  checksum: `sha256:${string}`;
  registry: AnyWidgetRegistry;
  entriesByType: ReadonlyMap<string, AnyWidgetRegistryEntry>;
}

export interface WidgetRegistryLoadFailure {
  ok: false;
  state: "compatibility_unavailable";
  code: "REGISTRY_VERSION_UNSUPPORTED";
  requested_version: string;
  supported_versions: readonly WidgetRegistryVersion[];
  message: string;
}

export type WidgetRegistryLoadResult =
  | WidgetRegistryLoadSuccess
  | WidgetRegistryLoadFailure;

export const WIDGET_REGISTRY = widgetRegistryV1Source as WidgetRegistry;
export const WIDGET_REGISTRY_ENTRIES = WIDGET_REGISTRY.entries;

export const WIDGET_REGISTRY_V2 = widgetRegistryV2Source as WidgetRegistryV2;
export const WIDGET_REGISTRY_V2_ENTRIES = WIDGET_REGISTRY_V2.entries;

export const WIDGET_REGISTRY_V3 = widgetRegistryV3Source as WidgetRegistryV3;
export const WIDGET_REGISTRY_V3_ENTRIES = WIDGET_REGISTRY_V3.entries;

export const WIDGET_REGISTRY_V4 = widgetRegistryV4Source as WidgetRegistryV4;
export const WIDGET_REGISTRY_V4_ENTRIES = WIDGET_REGISTRY_V4.entries;

export const WIDGET_REGISTRY_V5 = widgetRegistryV5Source as WidgetRegistryV5;
export const WIDGET_REGISTRY_V5_ENTRIES = WIDGET_REGISTRY_V5.entries;

const entryByWidgetTypeV1 = new Map<string, WidgetRegistryEntry>(
  WIDGET_REGISTRY_ENTRIES.map((entry) => [entry.widget_type, entry]),
);
const entryByWidgetTypeV2 = new Map<string, WidgetRegistryV2_entry>(
  WIDGET_REGISTRY_V2_ENTRIES.map((entry) => [entry.widget_type, entry]),
);
const entryByWidgetTypeV3 = new Map<string, WidgetRegistryV3_entry>(
  WIDGET_REGISTRY_V3_ENTRIES.map((entry) => [entry.widget_type, entry]),
);
const entryByWidgetTypeV4 = new Map<string, WidgetRegistryV4_entry>(
  WIDGET_REGISTRY_V4_ENTRIES.map((entry) => [entry.widget_type, entry]),
);
const entryByWidgetTypeV5 = new Map<string, WidgetRegistryV5_entry>(
  WIDGET_REGISTRY_V5_ENTRIES.map((entry) => [entry.widget_type, entry]),
);

const releaseChecksumByVersion = new Map<string, `sha256:${string}`>(
  WIDGET_REGISTRY_RELEASE_MANIFEST.releases.map((release) => [
    release.registry_version,
    release.sha256,
  ]),
);

const pinnedRegistries: Record<
  WidgetRegistryVersion,
  {
    registry: AnyWidgetRegistry;
    entriesByType: ReadonlyMap<string, AnyWidgetRegistryEntry>;
    checksum: `sha256:${string}`;
  }
> = {
  "widget_registry.v1": {
    registry: WIDGET_REGISTRY,
    entriesByType: entryByWidgetTypeV1,
    checksum: (releaseChecksumByVersion.get(WIDGET_REGISTRY_V1_VERSION) ??
      contractSnapshot.widget_registry.releases["widget_registry.v1"].sha256) as `sha256:${string}`,
  },
  "widget_registry.v2": {
    registry: WIDGET_REGISTRY_V2,
    entriesByType: entryByWidgetTypeV2,
    checksum: (releaseChecksumByVersion.get(WIDGET_REGISTRY_V2_VERSION) ??
      contractSnapshot.widget_registry.releases["widget_registry.v2"].sha256) as `sha256:${string}`,
  },
  "widget_registry.v3": {
    registry: WIDGET_REGISTRY_V3,
    entriesByType: entryByWidgetTypeV3,
    checksum: (releaseChecksumByVersion.get(WIDGET_REGISTRY_V3_VERSION) ??
      contractSnapshot.widget_registry.releases["widget_registry.v3"].sha256) as `sha256:${string}`,
  },
  "widget_registry.v4": {
    registry: WIDGET_REGISTRY_V4,
    entriesByType: entryByWidgetTypeV4,
    checksum: (releaseChecksumByVersion.get(WIDGET_REGISTRY_V4_VERSION) ??
      contractSnapshot.widget_registry.releases["widget_registry.v4"].sha256) as `sha256:${string}`,
  },
  "widget_registry.v5": {
    registry: WIDGET_REGISTRY_V5,
    entriesByType: entryByWidgetTypeV5,
    checksum: (releaseChecksumByVersion.get(WIDGET_REGISTRY_V5_VERSION) ??
      contractSnapshot.widget_registry.releases["widget_registry.v5"].sha256) as `sha256:${string}`,
  },
};

const chartKindSet = new Set<string>(CHART_SPEC_KINDS);
const encodingSet = new Set<string>(CHART_ENCODING_CHANNELS);
const transformSet = new Set<string>(CHART_TRANSFORM_TYPES);
const interactionSet = new Set<string>(WIDGET_INTERACTION_KINDS);
const blockedInteractionSet = new Set<string>(BLOCKED_INTERACTION_KINDS);
const rendererAdapterSet = new Set<string>(WIDGET_RENDERER_ADAPTERS);
const chartV2TopLevelKeys = new Set<string>([
  "spec_version",
  "chart",
  "interactions",
  "selections",
]);
const chartV2LeafKeys = new Set<string>([
  "node_type",
  "node_id",
  "kind",
  "encodings",
  "transforms",
  "tooltip_fields",
  "thresholds",
  "options",
]);
const chartV2OptionsKeys = new Set<string>(CHART_SPEC_V2_OPTIONS_KEYS);
const chartV2PaletteRefs = new Set<string>(["default", "diverging", "sequential"]);
const chartV2NumberFormatRefs = new Set<string>(["int", "pct", "price", "compact"]);
const chartV2FieldEncodingKeys = new Set<string>([
  "field",
  "type",
  "aggregate",
  "scale",
  "format",
  "title",
]);
const chartV2FieldEncodingTypes = new Set<string>([
  "quantitative",
  "temporal",
  "nominal",
  "ordinal",
]);
const chartV2SelectionResolveSet = new Set<string>(["global", "union", "intersect"]);
const NODE_ID_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const SHA256_PIN_PATTERN = /^sha256:[a-f0-9]{64}$/;
// Factor rules use raw hex. Registry and plugin releases use prefixed digests.
const FACTOR_RULE_DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const FORBIDDEN_RAW_KEYS = new Set<string>([
  "$schema",
  "vega",
  "vega_lite",
  "vconcat",
  "hconcat",
  "mark",
  "encoding",
  "expr",
  "signal",
  "callback",
  "formatter",
  "html",
  "dangerouslySetInnerHTML",
  "broker",
  "broker_account_id",
  "live_order",
  "capital_binding",
  "runtime_binding",
  "execution_grant",
  "mfa_token",
  "order_id",
]);
const FORBIDDEN_EXPRESSION_PATTERN =
  /(datum\.|event\.|javascript:|data:text\/html|<\s*script|<\s*iframe|eval\s*\(|new\s+Function|function\s*\(|=>|https?:\/\/)/iu;

const OPEN_INTERACTION_KINDS = new Set<string>([
  "open_candidate",
  "open_strategy",
  "open_position",
  "open_evidence",
  "open_research_run",
  "open_shadow_record",
]);
const CANDIDATE_ACTION_INTERACTION_KINDS = new Set<string>([
  "request_more_research",
  "send_to_shadow",
  "park_candidate",
  "add_to_monitoring",
  "remove_from_monitoring",
]);

const sensitivityRank: Record<WidgetSensitivity, number> = {
  public_market: 0,
  user_private: 1,
  broker_sensitive: 2,
  restricted: 3,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isSupportedWidgetRegistryVersion(
  version: unknown,
): version is WidgetRegistryVersion {
  return SUPPORTED_WIDGET_REGISTRY_VERSIONS.some((supported) => version === supported);
}

/**
 * Load an exact pinned widget registry release. Never resolves "latest" and
 * never silently falls back to another version.
 */
export function loadWidgetRegistry(version: string): WidgetRegistryLoadResult {
  if (!isSupportedWidgetRegistryVersion(version)) {
    return {
      ok: false,
      state: "compatibility_unavailable",
      code: "REGISTRY_VERSION_UNSUPPORTED",
      requested_version: String(version),
      supported_versions: SUPPORTED_WIDGET_REGISTRY_VERSIONS,
      message: `Unsupported widget registry version "${String(version)}". Supported pinned releases: ${SUPPORTED_WIDGET_REGISTRY_VERSIONS.join(", ")}.`,
    };
  }
  const release = pinnedRegistries[version];
  return {
    ok: true,
    version,
    checksum: release.checksum,
    registry: release.registry,
    entriesByType: release.entriesByType,
  };
}

export interface WidgetRegistryPinFailure {
  ok: false;
  state?: "compatibility_unavailable";
  code:
    | "REGISTRY_VERSION_UNSUPPORTED"
    | "REGISTRY_CHECKSUM_MALFORMED"
    | "REGISTRY_CHECKSUM_MISMATCH";
  requested_version: string;
  requested_checksum: string;
  expected_checksum?: `sha256:${string}`;
  supported_versions?: readonly WidgetRegistryVersion[];
  message: string;
}

export type WidgetRegistryPinResult = WidgetRegistryLoadSuccess | WidgetRegistryPinFailure;

/**
 * Resolve a `(registry_version, registry_checksum)` pin against the retained
 * immutable release manifest. Requires a canonical `sha256:<64-hex>`
 * digest matching the exact released bytes; never resolves "latest" or accepts
 * unprefixed raw hex digests.
 */
export function resolveWidgetRegistryPin(
  version: unknown,
  checksum: unknown,
): WidgetRegistryPinResult {
  const versionStr = typeof version === "string" ? version : String(version ?? "");
  const checksumStr = typeof checksum === "string" ? checksum : String(checksum ?? "");
  if (typeof version !== "string" || !isSupportedWidgetRegistryVersion(version)) {
    return {
      ok: false,
      state: "compatibility_unavailable",
      code: "REGISTRY_VERSION_UNSUPPORTED",
      requested_version: versionStr,
      requested_checksum: checksumStr,
      supported_versions: SUPPORTED_WIDGET_REGISTRY_VERSIONS,
      message: `Unsupported widget registry version "${versionStr}". Supported pinned releases: ${SUPPORTED_WIDGET_REGISTRY_VERSIONS.join(", ")}.`,
    };
  }
  if (typeof checksum !== "string" || !SHA256_PIN_PATTERN.test(checksum)) {
    return {
      ok: false,
      code: "REGISTRY_CHECKSUM_MALFORMED",
      requested_version: version,
      requested_checksum: checksumStr,
      message: `registry_checksum "${checksumStr}" must match ^sha256:[a-f0-9]{64}$.`,
    };
  }
  const release = pinnedRegistries[version];
  if (checksum !== release.checksum) {
    return {
      ok: false,
      code: "REGISTRY_CHECKSUM_MISMATCH",
      requested_version: version,
      requested_checksum: checksum,
      expected_checksum: release.checksum,
      message: `registry_checksum "${checksum}" does not match pinned ${version} (${release.checksum}).`,
    };
  }
  return {
    ok: true,
    version,
    checksum: release.checksum,
    registry: release.registry,
    entriesByType: release.entriesByType,
  };
}

export function getWidgetRegistryEntryForVersion(
  widgetType: string,
  registryVersion: string,
):
  | { ok: true; entry: AnyWidgetRegistryEntry | undefined; checksum: `sha256:${string}` }
  | WidgetRegistryLoadFailure {
  const loaded = loadWidgetRegistry(registryVersion);
  if (!loaded.ok) {
    return loaded as WidgetRegistryLoadFailure;
  }
  const okLoaded = loaded as WidgetRegistryLoadSuccess;
  return {
    ok: true,
    entry: okLoaded.entriesByType.get(widgetType),
    checksum: okLoaded.checksum,
  };
}

export function getWidgetRegistryEntryForPin(
  widgetType: string,
  registryVersion: unknown,
  registryChecksum: unknown,
):
  | {
      ok: true;
      version: WidgetRegistryVersion;
      checksum: `sha256:${string}`;
      entry: AnyWidgetRegistryEntry | undefined;
    }
  | WidgetRegistryPinFailure {
  const resolved = resolveWidgetRegistryPin(registryVersion, registryChecksum);
  if (!resolved.ok) {
    return resolved as WidgetRegistryPinFailure;
  }
  const okResolved = resolved as WidgetRegistryLoadSuccess;
  return {
    ok: true,
    version: okResolved.version,
    checksum: okResolved.checksum,
    entry: okResolved.entriesByType.get(widgetType),
  };
}

export function getWidgetRegistryEntry(widgetType: string): WidgetRegistryEntry | undefined;
export function getWidgetRegistryEntry(
  widgetType: string,
  registryVersion: typeof WIDGET_REGISTRY_V1_VERSION,
): WidgetRegistryEntry | undefined;
export function getWidgetRegistryEntry(
  widgetType: string,
  registryVersion: typeof WIDGET_REGISTRY_V2_VERSION,
): WidgetRegistryV2_entry | undefined;
export function getWidgetRegistryEntry(
  widgetType: string,
  registryVersion: typeof WIDGET_REGISTRY_V3_VERSION,
): WidgetRegistryV3_entry | undefined;
export function getWidgetRegistryEntry(
  widgetType: string,
  registryVersion: typeof WIDGET_REGISTRY_V4_VERSION,
): WidgetRegistryV4_entry | undefined;
export function getWidgetRegistryEntry(
  widgetType: string,
  registryVersion: typeof WIDGET_REGISTRY_V5_VERSION,
): WidgetRegistryV5_entry | undefined;
export function getWidgetRegistryEntry(
  widgetType: string,
  registryVersion?: WidgetRegistryVersion,
): AnyWidgetRegistryEntry | undefined;
export function getWidgetRegistryEntry(
  widgetType: string,
  registryVersion: WidgetRegistryVersion = WIDGET_REGISTRY_V1_VERSION,
): AnyWidgetRegistryEntry | undefined {
  return pinnedRegistries[registryVersion].entriesByType.get(widgetType);
}

export function getActiveWidgetTypes(
  registryVersion: WidgetRegistryVersion = WIDGET_REGISTRY_V1_VERSION,
): string[] {
  return pinnedRegistries[registryVersion].registry.entries
    .filter((entry) => entry.status === "active")
    .map((entry) => entry.widget_type);
}

export function isActiveWidgetType(
  widgetType: string,
  registryVersion: WidgetRegistryVersion = WIDGET_REGISTRY_V1_VERSION,
): boolean {
  return getWidgetRegistryEntry(widgetType, registryVersion)?.status === "active";
}

export function isChartSpecKind(value: unknown): value is ChartSpecKind {
  return typeof value === "string" && chartKindSet.has(value);
}

export function isChartEncodingChannel(value: unknown): value is ChartEncodingChannel {
  return typeof value === "string" && encodingSet.has(value);
}

export function isChartTransformType(value: unknown): value is ChartTransformType {
  return typeof value === "string" && transformSet.has(value);
}

export function isWidgetInteractionKind(value: unknown): value is WidgetInteractionKind {
  return typeof value === "string" && interactionSet.has(value);
}

export function isBlockedInteractionKind(value: unknown): boolean {
  return typeof value === "string" && blockedInteractionSet.has(value);
}

export function isWidgetRendererAdapter(value: unknown): value is WidgetRendererAdapter {
  return typeof value === "string" && rendererAdapterSet.has(value);
}

/**
 * Default renderer adapter by chart kind after Agora Recharts retirement (SD_FREEZE_VEGA_LITE §2.3).
 * Metric/line/area/bar route to ECharts; table/stacked_bar/timeline stay on builtin renderers.
 * Explicit `vega_lite` or composed ChartSpec 2.0 specs are dispatched separately after capability checks.
 */
export function chartRendererForKind(kind: ChartSpecKind): "builtin" | "echarts" {
  if (kind === "table" || kind === "stacked_bar" || kind === "timeline") {
    return "builtin";
  }
  return "echarts";
}

// ── Bounded legacy v1 payload -> params decoder (SD_FREEZE §3 Step 2) ────────

export interface LegacyWidgetInteractionRecord {
  kind: WidgetInteractionKind;
  params?: Record<string, unknown>;
  payload?: Record<string, unknown>;
}

/**
 * Bounded read-only decoder mapping legacy FE saved click_action/interaction
 * `payload` into canonical ChartSpecV1 `params`. Writes never produce `payload`.
 */
export function legacyClickActionToParams(
  action: LegacyWidgetInteractionRecord,
): ChartSpecV1Interaction {
  const canonicalParams = isPlainObject(action.params)
    ? action.params
    : isPlainObject(action.payload)
      ? action.payload
      : undefined;
  return canonicalParams
    ? { kind: action.kind, params: { ...canonicalParams } }
    : { kind: action.kind };
}

export type LegacyChartSpecV1DecodeResult =
  | { ok: true; spec: ChartSpecV1; migratedLegacyPayload: boolean }
  | ({ ok: false } & WidgetRegistryValidationFailure);

/**
 * Decode a saved ChartSpec 1.0 record (including legacy FE records that stored
 * `click_action.payload`) into canonical `ChartSpecV1`. Never downgrades
 * unsupported `spec_version` values.
 */
export function decodeLegacyChartSpecV1(raw: unknown): LegacyChartSpecV1DecodeResult {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      code: "UNAPPROVED_CHART_KIND",
      message: "ChartSpec must be a JSON object.",
    };
  }
  if (raw.spec_version !== "1.0") {
    return {
      ok: false,
      state: "compatibility_unavailable",
      code: "SPEC_VERSION_UNSUPPORTED",
      message: `ChartSpec 1.0 decoder received unsupported spec_version "${String(raw.spec_version)}". Supported ChartSpec versions: ${SUPPORTED_CHART_SPEC_VERSIONS.join(", ")}.`,
    };
  }
  let migratedLegacyPayload = false;
  let normalizedClickAction: ChartSpecV1Interaction | undefined;
  if (raw.click_action !== undefined && raw.click_action !== null) {
    if (!isPlainObject(raw.click_action) || typeof raw.click_action.kind !== "string") {
      return {
        ok: false,
        code: "UNAPPROVED_INTERACTION",
        message: "ChartSpec click_action must be an object with a valid kind.",
      };
    }
    if (
      !isWidgetInteractionKind(raw.click_action.kind) ||
      isBlockedInteractionKind(raw.click_action.kind)
    ) {
      return {
        ok: false,
        code: "UNAPPROVED_INTERACTION",
        message: `Interaction is not in the ChartSpec v1 allowlist: ${String(raw.click_action.kind)}`,
      };
    }
    if ("payload" in raw.click_action && raw.click_action.payload !== undefined) {
      migratedLegacyPayload = true;
    }
    normalizedClickAction = legacyClickActionToParams(
      raw.click_action as unknown as LegacyWidgetInteractionRecord,
    );
  }

  const candidate: ChartSpecV1 = {
    ...(raw as unknown as ChartSpecV1),
    ...(normalizedClickAction ? { click_action: normalizedClickAction } : {}),
  };
  if (!normalizedClickAction) {
    delete candidate.click_action;
  }
  const failure = validateChartSpecV1Grammar(candidate);
  if (failure) {
    return { ok: false, ...failure };
  }
  return { ok: true, spec: candidate, migratedLegacyPayload };
}

// ── Explicit v1 -> 2.0 migration preview (SD_FREEZE §3 Step 4) ───────────────

export interface ChartSpecV1ToV2MigrationPreview {
  source_spec_version: "1.0";
  target_spec_version: "2.0";
  preview: ChartSpecV2;
  unsupported_fields: string[];
  can_save: boolean;
}

function mapV1InteractionToV2(
  action: ChartSpecV1Interaction,
  unsupported: string[],
): ChartSpecV2_interaction {
  const params = isPlainObject(action.params) ? action.params : undefined;
  const kind = action.kind;

  if (OPEN_INTERACTION_KINDS.has(kind)) {
    const rawId =
      params?.id ??
      params?.candidate_id ??
      params?.strategy_id ??
      params?.position_id ??
      params?.evidence_id ??
      params?.research_run_id ??
      params?.shadow_record_id;
    const knownKeys = new Set([
      "id",
      "candidate_id",
      "strategy_id",
      "position_id",
      "evidence_id",
      "research_run_id",
      "shadow_record_id",
    ]);
    for (const key of Object.keys(params ?? {})) {
      if (!knownKeys.has(key)) {
        unsupported.push(`click_action.params.${key}`);
      }
    }
    return typeof rawId === "string" && rawId.length > 0
      ? ({ kind, args: { id: rawId } } as ChartSpecV2_interaction)
      : ({ kind } as ChartSpecV2_interaction);
  }

  if (kind === "filter_workspace") {
    if (!params) return { kind };
    const allowedKeys = new Set(["group_id", "fields", "values"]);
    for (const key of Object.keys(params)) {
      if (!allowedKeys.has(key)) unsupported.push(`click_action.params.${key}`);
    }
    if (
      typeof params.group_id === "string" &&
      NODE_ID_PATTERN.test(params.group_id) &&
      Array.isArray(params.fields) &&
      params.fields.length >= 1 &&
      params.fields.length <= 4 &&
      params.fields.every((f) => typeof f === "string" && f.length > 0)
    ) {
      const values = Array.isArray(params.values)
        ? params.values.filter(
            (v): v is string | number => typeof v === "string" || typeof v === "number",
          )
        : undefined;
      return {
        kind,
        args: {
          group_id: params.group_id,
          fields: [...params.fields],
          ...(values ? { values } : {}),
        },
      };
    }
    unsupported.push("click_action.params");
    return { kind };
  }

  if (kind === "cross_highlight") {
    if (!params) return { kind };
    const allowedKeys = new Set(["group_id", "keys"]);
    for (const key of Object.keys(params)) {
      if (!allowedKeys.has(key)) unsupported.push(`click_action.params.${key}`);
    }
    if (typeof params.group_id === "string" && NODE_ID_PATTERN.test(params.group_id)) {
      const keys = Array.isArray(params.keys)
        ? params.keys.filter((k): k is string => typeof k === "string")
        : undefined;
      return {
        kind,
        args: {
          group_id: params.group_id,
          ...(keys ? { keys } : {}),
        },
      };
    }
    unsupported.push("click_action.params");
    return { kind };
  }

  if (CANDIDATE_ACTION_INTERACTION_KINDS.has(kind)) {
    if (!params) return { kind } as ChartSpecV2_interaction;
    const allowedKeys = new Set(["candidate_id", "instrument"]);
    for (const key of Object.keys(params)) {
      if (!allowedKeys.has(key)) unsupported.push(`click_action.params.${key}`);
    }
    const args: { candidate_id?: string; instrument?: string } = {};
    if (typeof params.candidate_id === "string") args.candidate_id = params.candidate_id;
    if (typeof params.instrument === "string") args.instrument = params.instrument;
    return Object.keys(args).length > 0
      ? ({ kind, args } as ChartSpecV2_interaction)
      : ({ kind } as ChartSpecV2_interaction);
  }

  if (kind === "request_widget_revision") {
    if (!params) return { kind };
    for (const key of Object.keys(params)) {
      if (key !== "note") unsupported.push(`click_action.params.${key}`);
    }
    return typeof params.note === "string" && params.note.length <= 500
      ? { kind, args: { note: params.note } }
      : { kind };
  }

  if (kind === "create_journal_note") {
    if (!params) return { kind };
    for (const key of Object.keys(params)) {
      if (key !== "ref_id") unsupported.push(`click_action.params.${key}`);
    }
    return typeof params.ref_id === "string"
      ? { kind, args: { ref_id: params.ref_id } }
      : { kind };
  }

  unsupported.push(`click_action.kind:${String(kind)}`);
  return { kind } as ChartSpecV2_interaction;
}

/**
 * Explicit preview-only migration from ChartSpec 1.0 to ChartSpec 2.0.
 * Originals are never mutated; unsupported v1 fields (e.g. non-closed options)
 * are listed in `unsupported_fields` and set `can_save: false`.
 */
export function previewMigrateChartSpecV1ToV2(
  v1: ChartSpecV1,
): ChartSpecV1ToV2MigrationPreview {
  const unsupported: string[] = [];
  const leafOptions: NonNullable<ChartSpecV2_leaf["options"]> = {};

  if (isPlainObject(v1.options)) {
    for (const [key, value] of Object.entries(v1.options)) {
      if (!chartV2OptionsKeys.has(key)) {
        unsupported.push(`options.${key}`);
        continue;
      }
      if (key === "stacked" && typeof value === "boolean") {
        leafOptions.stacked = value;
      } else if (key === "legend" && typeof value === "boolean") {
        leafOptions.legend = value;
      } else if (
        key === "palette_ref" &&
        typeof value === "string" &&
        chartV2PaletteRefs.has(value)
      ) {
        leafOptions.palette_ref = value as NonNullable<
          ChartSpecV2_leaf["options"]
        >["palette_ref"];
      } else if (
        key === "number_format_ref" &&
        typeof value === "string" &&
        chartV2NumberFormatRefs.has(value)
      ) {
        leafOptions.number_format_ref = value as NonNullable<
          ChartSpecV2_leaf["options"]
        >["number_format_ref"];
      } else {
        unsupported.push(`options.${key}`);
      }
    }
  }

  const leaf: ChartSpecV2_leaf = {
    node_type: "leaf",
    node_id: "root",
    kind: v1.kind,
    encodings: { ...v1.encodings },
    ...(v1.transforms ? { transforms: v1.transforms.map((t) => ({ ...t })) } : {}),
    ...(v1.tooltip_fields ? { tooltip_fields: [...v1.tooltip_fields] } : {}),
    ...(v1.thresholds ? { thresholds: v1.thresholds.map((t) => ({ ...t })) } : {}),
    ...(Object.keys(leafOptions).length > 0 ? { options: leafOptions } : {}),
  };

  const interactions = v1.click_action
    ? [mapV1InteractionToV2(v1.click_action, unsupported)]
    : undefined;

  const preview: ChartSpecV2 = {
    spec_version: "2.0",
    chart: leaf,
    ...(interactions ? { interactions } : {}),
  };

  return {
    source_spec_version: "1.0",
    target_spec_version: "2.0",
    preview,
    unsupported_fields: unsupported,
    can_save: unsupported.length === 0,
  };
}

// ── Forbidden content & closed ChartSpec interaction checks ──────────────

function scanForbiddenContent(
  value: unknown,
  pathPrefix: string,
): WidgetRegistryValidationFailure | null {
  if (typeof value === "string") {
    if (FORBIDDEN_EXPRESSION_PATTERN.test(value)) {
      return {
        code: "CHART_FORBIDDEN_EXPRESSION",
        path: pathPrefix,
        message: `Forbidden expression, HTML, or URL detected at ${pathPrefix}.`,
      };
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = scanForbiddenContent(value[i], `${pathPrefix}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const [key, entry] of Object.entries(value)) {
      const keyPath = pathPrefix ? `${pathPrefix}.${key}` : key;
      if (FORBIDDEN_RAW_KEYS.has(key)) {
        return {
          code: "CHART_FORBIDDEN_EXPRESSION",
          path: keyPath,
          message: `Forbidden raw key "${key}" detected at ${keyPath}.`,
        };
      }
      const hit = scanForbiddenContent(entry, keyPath);
      if (hit) return hit;
    }
  }
  return null;
}

function validateChartSpecV2Interaction(
  version: "2.0" | "2.1",
  raw: unknown,
  pathPrefix: string,
): WidgetRegistryValidationFailure | null {
  if (!isPlainObject(raw)) {
    return {
      code: "UNAPPROVED_INTERACTION",
      path: pathPrefix,
      message: `Interaction at ${pathPrefix} must be an object.`,
    };
  }
  const field = version === "2.1" ? "params" : "args";
  for (const key of Object.keys(raw)) {
    if (key !== "kind" && key !== field) {
      return {
        code: "SCHEMA_ADDITIONAL_PROPERTY",
        path: `${pathPrefix}.${key}`,
        message: `ChartSpec ${version} interaction does not permit property "${key}" (only "kind" and "${field}" are allowed).`,
      };
    }
  }
  const kind = raw.kind;
  if (!isWidgetInteractionKind(kind) || isBlockedInteractionKind(kind)) {
    return {
      code: "UNAPPROVED_INTERACTION",
      path: `${pathPrefix}.kind`,
      message: `Interaction is not in the ChartSpec ${version} allowlist: ${String(kind)}`,
    };
  }
  const args = raw[field];
  if (args === undefined) {
    return null;
  }
  if (!isPlainObject(args)) {
    return {
      code: "UNAPPROVED_INTERACTION",
      path: `${pathPrefix}.${field}`,
      message: `Interaction ${field} at ${pathPrefix}.${field} must be an object.`,
    };
  }
  const checkClosedKeys = (allowed: string[]) => {
    const set = new Set(allowed);
    for (const k of Object.keys(args)) {
      if (!set.has(k)) {
        return {
          code: "SCHEMA_ADDITIONAL_PROPERTY" as const,
          path: `${pathPrefix}.${field}.${k}`,
          message: `Interaction "${kind}" does not permit arg "${k}".`,
        };
      }
    }
    return null;
  };

  if (OPEN_INTERACTION_KINDS.has(kind)) {
    const extra = checkClosedKeys(["id"]);
    if (extra) return extra;
    if (typeof args.id !== "string" || args.id.length === 0) {
      return {
        code: "SCHEMA_REQUIRED",
        path: `${pathPrefix}.${field}.id`,
        message: `Interaction "${kind}" requires non-empty string ${field}.id.`,
      };
    }
  } else if (kind === "filter_workspace") {
    const extra = checkClosedKeys(["group_id", "fields", "values"]);
    if (extra) return extra;
    if (typeof args.group_id !== "string" || !NODE_ID_PATTERN.test(args.group_id)) {
      return {
        code: "SCHEMA_REQUIRED",
        path: `${pathPrefix}.${field}.group_id`,
        message: "filter_workspace requires a valid group_id.",
      };
    }
    if (
      !Array.isArray(args.fields) ||
      args.fields.length < 1 ||
      args.fields.length > 4 ||
      !args.fields.every((f) => typeof f === "string" && f.length > 0)
    ) {
      return {
        code: "SCHEMA_REQUIRED",
        path: `${pathPrefix}.${field}.fields`,
        message: "filter_workspace requires 1..4 non-empty string fields.",
      };
    }
    if (
      args.values !== undefined &&
      (!Array.isArray(args.values) ||
        args.values.length > 200 ||
        !args.values.every((v) => typeof v === "string" || typeof v === "number"))
    ) {
      return {
        code: "UNAPPROVED_INTERACTION",
        path: `${pathPrefix}.${field}.values`,
        message: "filter_workspace values must be at most 200 strings or numbers.",
      };
    }
  } else if (kind === "cross_highlight") {
    const extra = checkClosedKeys(["group_id", "keys"]);
    if (extra) return extra;
    if (typeof args.group_id !== "string" || !NODE_ID_PATTERN.test(args.group_id)) {
      return {
        code: "SCHEMA_REQUIRED",
        path: `${pathPrefix}.${field}.group_id`,
        message: "cross_highlight requires a valid group_id.",
      };
    }
    if (
      args.keys !== undefined &&
      (!Array.isArray(args.keys) ||
        args.keys.length > 200 ||
        !args.keys.every((k) => typeof k === "string"))
    ) {
      return {
        code: "UNAPPROVED_INTERACTION",
        path: `${pathPrefix}.${field}.keys`,
        message: "cross_highlight keys must be at most 200 strings.",
      };
    }
  } else if (CANDIDATE_ACTION_INTERACTION_KINDS.has(kind)) {
    const extra = checkClosedKeys(["candidate_id", "instrument"]);
    if (extra) return extra;
  } else if (kind === "request_widget_revision") {
    const extra = checkClosedKeys(["note"]);
    if (extra) return extra;
    if (args.note !== undefined && (typeof args.note !== "string" || args.note.length > 500)) {
      return {
        code: "UNAPPROVED_INTERACTION",
        path: `${pathPrefix}.${field}.note`,
        message: "request_widget_revision note must be a string <= 500 chars.",
      };
    }
  } else if (kind === "create_journal_note") {
    const extra = checkClosedKeys(["ref_id"]);
    if (extra) return extra;
  }

  return scanForbiddenContent(args, `${pathPrefix}.${field}`);
}

// ── ChartSpec Grammar Validators ──────────────────────────────────

export function validateChartSpecV1Grammar(
  chartSpec: ChartSpecV1,
): WidgetRegistryValidationFailure | null {
  if (chartSpec.spec_version !== "1.0") {
    return {
      state: "compatibility_unavailable",
      code: "SPEC_VERSION_UNSUPPORTED",
      message: `Unsupported ChartSpec version "${String(chartSpec.spec_version)}". Supported ChartSpec versions: ${SUPPORTED_CHART_SPEC_VERSIONS.join(", ")}.`,
    };
  }
  if (!isChartSpecKind(chartSpec.kind)) {
    return {
      code: "UNAPPROVED_CHART_KIND",
      message: `Chart kind is not in the ChartSpec v1 allowlist: ${String(chartSpec.kind)}`,
    };
  }
  for (const channel of Object.keys(chartSpec.encodings ?? {})) {
    if (!isChartEncodingChannel(channel)) {
      return {
        code: "UNAPPROVED_CHART_KIND",
        message: `Encoding channel is not in the ChartSpec v1 allowlist: ${channel}`,
      };
    }
  }
  for (const transform of chartSpec.transforms ?? []) {
    if (!isChartTransformType(transform.type)) {
      return {
        code: "UNAPPROVED_TRANSFORM",
        message: `Transform is not in the ChartSpec v1 allowlist: ${String(transform.type)}`,
      };
    }
  }
  if (chartSpec.click_action) {
    if ("payload" in (chartSpec.click_action as unknown as Record<string, unknown>)) {
      return {
        code: "SCHEMA_ADDITIONAL_PROPERTY",
        path: "click_action.payload",
        message:
          'ChartSpecV1 click_action must use canonical "params" (decode legacy "payload" via legacyClickActionToParams on read).',
      };
    }
    if (
      !isWidgetInteractionKind(chartSpec.click_action.kind) ||
      isBlockedInteractionKind(chartSpec.click_action.kind)
    ) {
      return {
        code: "UNAPPROVED_INTERACTION",
        message: `Interaction is not in the ChartSpec v1 allowlist: ${String(chartSpec.click_action.kind)}`,
      };
    }
  }
  return null;
}

export function validateChartSpecV2Grammar(
  chartSpec: ChartSpecV2 | ChartSpecV2_1,
  entry?: AnyWidgetRegistryEntry,
): WidgetRegistryValidationFailure | null {
  if (!isPlainObject(chartSpec)) {
    return {
      code: "UNAPPROVED_CHART_KIND",
      message: "ChartSpec must be an object.",
    };
  }
  const version = chartSpec.spec_version;
  if (version !== "2.0" && version !== "2.1") {
    return {
      state: "compatibility_unavailable",
      code: "SPEC_VERSION_UNSUPPORTED",
      message: `Unsupported ChartSpec version "${String(chartSpec.spec_version)}". Supported ChartSpec versions: ${SUPPORTED_CHART_SPEC_VERSIONS.join(", ")}.`,
    };
  }
  for (const key of Object.keys(chartSpec)) {
    if (!chartV2TopLevelKeys.has(key)) {
      return {
        code: "SCHEMA_ADDITIONAL_PROPERTY",
        path: key,
        message: `ChartSpec ${version} does not permit unknown top-level property "${key}".`,
      };
    }
  }
  if (!isPlainObject(chartSpec.chart)) {
    return {
      code: "SCHEMA_REQUIRED",
      path: "chart",
      message: "ChartSpec requires a chart node.",
    };
  }

  const seenNodeIds = new Set<string>();
  const encodedFields = new Set<string>();
  let leafCount = 0;

  const isV2Entry = (
    candidate: AnyWidgetRegistryEntry | undefined,
  ): candidate is Extract<AnyWidgetRegistryEntry, { allowed_composition: unknown }> =>
    Boolean(candidate && "allowed_composition" in candidate);

  const allowedFields = entry
    ? new Set<string>([...entry.required_fields, ...entry.optional_fields])
    : null;
  const allowedChartKinds = entry ? new Set<string>(entry.allowed_chart_kinds) : null;
  const allowedTransforms = entry ? new Set<string>(entry.allowed_transforms) : null;
  const allowedInteractions = entry ? new Set<string>(entry.allowed_interactions) : null;

  function visitNode(
    node: unknown,
    depth: number,
    pathPrefix: string,
  ): WidgetRegistryValidationFailure | null {
    if (depth > MAX_CHART_DEPTH) {
      return {
        code: "CHART_DEPTH_EXCEEDED",
        path: pathPrefix,
        message: `ChartSpec ${version} composition depth exceeds maximum ${MAX_CHART_DEPTH}.`,
      };
    }
    if (!isPlainObject(node)) {
      return {
        code: "SCHEMA_REQUIRED",
        path: pathPrefix,
        message: `Chart node at ${pathPrefix} must be an object.`,
      };
    }
    const nodeType = node.node_type;
    const nodeId = node.node_id;
    if (typeof nodeId !== "string" || !NODE_ID_PATTERN.test(nodeId)) {
      return {
        code: "SCHEMA_REQUIRED",
        path: `${pathPrefix}.node_id`,
        message: `Chart node_id "${String(nodeId)}" must match ^[a-z][a-z0-9_]{0,31}$.`,
      };
    }
    if (seenNodeIds.has(nodeId)) {
      return {
        code: "CHART_NODE_ID_DUPLICATE",
        path: `${pathPrefix}.node_id`,
        message: `Duplicate ChartSpec ${version} node_id "${nodeId}".`,
      };
    }
    seenNodeIds.add(nodeId);

    if (nodeType === "leaf") {
      leafCount += 1;
      if (leafCount > MAX_CHART_LEAVES) {
        return {
          code: "CHART_LEAF_LIMIT_EXCEEDED",
          path: pathPrefix,
          message: `ChartSpec ${version} leaf count exceeds maximum ${MAX_CHART_LEAVES}.`,
        };
      }
      for (const key of Object.keys(node)) {
        if (!chartV2LeafKeys.has(key)) {
          return {
            code: "SCHEMA_ADDITIONAL_PROPERTY",
            path: `${pathPrefix}.${key}`,
            message: `ChartSpec ${version} leaf does not permit property "${key}".`,
          };
        }
      }
      if (!isChartSpecKind(node.kind)) {
        return {
          code: "UNAPPROVED_CHART_KIND",
          path: `${pathPrefix}.kind`,
          message: `Chart kind is not in the ChartSpec ${version} allowlist: ${String(node.kind)}`,
        };
      }
      if (allowedChartKinds && allowedChartKinds.size > 0 && !allowedChartKinds.has(node.kind)) {
        return {
          code: "UNAPPROVED_CHART_KIND",
          path: `${pathPrefix}.kind`,
          message: `Chart kind "${node.kind}" is not allowed for ${entry?.widget_type}.`,
        };
      }
      if (!isPlainObject(node.encodings)) {
        return {
          code: "SCHEMA_REQUIRED",
          path: `${pathPrefix}.encodings`,
          message: `Leaf "${nodeId}" requires an encodings object.`,
        };
      }
      for (const [channel, enc] of Object.entries(node.encodings)) {
        if (!isChartEncodingChannel(channel)) {
          return {
            code: "UNAPPROVED_CHART_KIND",
            path: `${pathPrefix}.encodings.${channel}`,
            message: `Encoding channel is not in the ChartSpec ${version} allowlist: ${channel}`,
          };
        }
        if (!isPlainObject(enc)) {
          return {
            code: "SCHEMA_REQUIRED",
            path: `${pathPrefix}.encodings.${channel}`,
            message: `Encoding "${channel}" must be an object.`,
          };
        }
        for (const encKey of Object.keys(enc)) {
          if (!chartV2FieldEncodingKeys.has(encKey)) {
            return {
              code: "SCHEMA_ADDITIONAL_PROPERTY",
              path: `${pathPrefix}.encodings.${channel}.${encKey}`,
              message: `Encoding "${channel}" does not permit property "${encKey}".`,
            };
          }
        }
        if (typeof enc.field !== "string" || enc.field.length === 0) {
          return {
            code: "SCHEMA_REQUIRED",
            path: `${pathPrefix}.encodings.${channel}.field`,
            message: `Encoding "${channel}" requires a non-empty field name.`,
          };
        }
        if (typeof enc.type !== "string" || !chartV2FieldEncodingTypes.has(enc.type)) {
          return {
            code: "SCHEMA_REQUIRED",
            path: `${pathPrefix}.encodings.${channel}.type`,
            message: `Encoding "${channel}" has invalid type "${String(enc.type)}".`,
          };
        }
        const forbiddenField = scanForbiddenContent(
          enc,
          `${pathPrefix}.encodings.${channel}`,
        );
        if (forbiddenField) return forbiddenField;
        encodedFields.add(enc.field);
        if (allowedFields && allowedFields.size > 0 && !allowedFields.has(enc.field)) {
          return {
            code: "FIELD_NOT_REGISTERED",
            path: `${pathPrefix}.encodings.${channel}.field`,
            message: `Field "${enc.field}" is not registered on ${entry?.widget_type}.`,
          };
        }
      }

      if (node.transforms !== undefined) {
        if (!Array.isArray(node.transforms)) {
          return {
            code: "UNAPPROVED_TRANSFORM",
            path: `${pathPrefix}.transforms`,
            message: "transforms must be an array.",
          };
        }
        for (let i = 0; i < node.transforms.length; i += 1) {
          const t = node.transforms[i];
          if (!isPlainObject(t)) {
            return {
              code: "UNAPPROVED_TRANSFORM",
              path: `${pathPrefix}.transforms[${i}]`,
              message: "Transform must be an object.",
            };
          }
          for (const tk of Object.keys(t)) {
            if (tk !== "type" && tk !== "params") {
              return {
                code: "SCHEMA_ADDITIONAL_PROPERTY",
                path: `${pathPrefix}.transforms[${i}].${tk}`,
                message: `Transform does not permit property "${tk}".`,
              };
            }
          }
          if (!isChartTransformType(t.type)) {
            return {
              code: "UNAPPROVED_TRANSFORM",
              path: `${pathPrefix}.transforms[${i}].type`,
              message: `Transform is not in the ChartSpec ${version} allowlist: ${String(t.type)}`,
            };
          }
          if (allowedTransforms && !allowedTransforms.has(t.type)) {
            return {
              code: "UNAPPROVED_TRANSFORM",
              path: `${pathPrefix}.transforms[${i}].type`,
              message: `Transform "${t.type}" is not allowed for ${entry?.widget_type}.`,
            };
          }
          const forbiddenTransform = scanForbiddenContent(
            t,
            `${pathPrefix}.transforms[${i}]`,
          );
          if (forbiddenTransform) return forbiddenTransform;
        }
      }

      if (node.options !== undefined) {
        if (!isPlainObject(node.options)) {
          return {
            code: "SCHEMA_ADDITIONAL_PROPERTY",
            path: `${pathPrefix}.options`,
            message: "options must be an object.",
          };
        }
        for (const [optKey, optVal] of Object.entries(node.options)) {
          if (!chartV2OptionsKeys.has(optKey)) {
            return {
              code: "SCHEMA_ADDITIONAL_PROPERTY",
              path: `${pathPrefix}.options.${optKey}`,
              message: `ChartSpec ${version} options does not permit key "${optKey}".`,
            };
          }
          if (
            (optKey === "stacked" || optKey === "legend") &&
            typeof optVal !== "boolean"
          ) {
            return {
              code: "SCHEMA_ADDITIONAL_PROPERTY",
              path: `${pathPrefix}.options.${optKey}`,
              message: `ChartSpec ${version} options.${optKey} must be boolean.`,
            };
          }
          if (
            optKey === "palette_ref" &&
            (typeof optVal !== "string" || !chartV2PaletteRefs.has(optVal))
          ) {
            return {
              code: "SCHEMA_ADDITIONAL_PROPERTY",
              path: `${pathPrefix}.options.palette_ref`,
              message: `Invalid palette_ref "${String(optVal)}".`,
            };
          }
          if (
            optKey === "number_format_ref" &&
            (typeof optVal !== "string" || !chartV2NumberFormatRefs.has(optVal))
          ) {
            return {
              code: "SCHEMA_ADDITIONAL_PROPERTY",
              path: `${pathPrefix}.options.number_format_ref`,
              message: `Invalid number_format_ref "${String(optVal)}".`,
            };
          }
        }
      }

      if (node.tooltip_fields !== undefined) {
        const forbiddenTooltip = scanForbiddenContent(
          node.tooltip_fields,
          `${pathPrefix}.tooltip_fields`,
        );
        if (forbiddenTooltip) return forbiddenTooltip;
      }
      if (node.thresholds !== undefined) {
        const forbiddenThresholds = scanForbiddenContent(
          node.thresholds,
          `${pathPrefix}.thresholds`,
        );
        if (forbiddenThresholds) return forbiddenThresholds;
      }
      return null;
    }

    if (nodeType === "layer") {
      if (entry && (!isV2Entry(entry) || !entry.allowed_composition.layer)) {
        return {
          code: "COMPOSITION_NOT_ALLOWED",
          path: pathPrefix,
          message: `Layer composition is not allowed for ${entry.widget_type}.`,
        };
      }
      for (const key of Object.keys(node)) {
        if (key !== "node_type" && key !== "node_id" && key !== "children") {
          return {
            code: "SCHEMA_ADDITIONAL_PROPERTY",
            path: `${pathPrefix}.${key}`,
            message: `Layer node does not permit property "${key}".`,
          };
        }
      }
      if (!Array.isArray(node.children) || node.children.length < 1 || node.children.length > 8) {
        return {
          code: "SCHEMA_REQUIRED",
          path: `${pathPrefix}.children`,
          message: "Layer node requires 1..8 children.",
        };
      }
      for (let i = 0; i < node.children.length; i += 1) {
        const childFailure = visitNode(
          node.children[i],
          depth + 1,
          `${pathPrefix}.children[${i}]`,
        );
        if (childFailure) return childFailure;
      }
      return null;
    }

    if (nodeType === "facet") {
      if (entry && (!isV2Entry(entry) || !entry.allowed_composition.facet)) {
        return {
          code: "COMPOSITION_NOT_ALLOWED",
          path: pathPrefix,
          message: `Facet composition is not allowed for ${entry.widget_type}.`,
        };
      }
      for (const key of Object.keys(node)) {
        if (key !== "node_type" && key !== "node_id" && key !== "facet" && key !== "child") {
          return {
            code: "SCHEMA_ADDITIONAL_PROPERTY",
            path: `${pathPrefix}.${key}`,
            message: `Facet node does not permit property "${key}".`,
          };
        }
      }
      if (
        !isPlainObject(node.facet) ||
        typeof node.facet.field !== "string" ||
        node.facet.field.length === 0 ||
        typeof node.facet.type !== "string" ||
        !chartV2FieldEncodingTypes.has(node.facet.type)
      ) {
        return {
          code: "SCHEMA_REQUIRED",
          path: `${pathPrefix}.facet`,
          message: "Facet node requires { field, type }.",
        };
      }
      for (const fk of Object.keys(node.facet)) {
        if (fk !== "field" && fk !== "type") {
          return {
            code: "SCHEMA_ADDITIONAL_PROPERTY",
            path: `${pathPrefix}.facet.${fk}`,
            message: `Facet spec does not permit property "${fk}".`,
          };
        }
      }
      const forbiddenFacet = scanForbiddenContent(node.facet, `${pathPrefix}.facet`);
      if (forbiddenFacet) return forbiddenFacet;
      encodedFields.add(node.facet.field);
      if (allowedFields && allowedFields.size > 0 && !allowedFields.has(node.facet.field)) {
        return {
          code: "FIELD_NOT_REGISTERED",
          path: `${pathPrefix}.facet.field`,
          message: `Facet field "${node.facet.field}" is not registered on ${entry?.widget_type}.`,
        };
      }
      return visitNode(node.child, depth + 1, `${pathPrefix}.child`);
    }

    if (nodeType === "concat") {
      if (entry && (!isV2Entry(entry) || !entry.allowed_composition.concat)) {
        return {
          code: "COMPOSITION_NOT_ALLOWED",
          path: pathPrefix,
          message: `Concat composition is not allowed for ${entry.widget_type}.`,
        };
      }
      for (const key of Object.keys(node)) {
        if (
          key !== "node_type" &&
          key !== "node_id" &&
          key !== "direction" &&
          key !== "children"
        ) {
          return {
            code: "SCHEMA_ADDITIONAL_PROPERTY",
            path: `${pathPrefix}.${key}`,
            message: `Concat node does not permit property "${key}".`,
          };
        }
      }
      if (node.direction !== "horizontal" && node.direction !== "vertical") {
        return {
          code: "SCHEMA_REQUIRED",
          path: `${pathPrefix}.direction`,
          message: 'Concat node direction must be "horizontal" or "vertical".',
        };
      }
      if (!Array.isArray(node.children) || node.children.length < 2 || node.children.length > 8) {
        return {
          code: "SCHEMA_REQUIRED",
          path: `${pathPrefix}.children`,
          message: "Concat node requires 2..8 children.",
        };
      }
      for (let i = 0; i < node.children.length; i += 1) {
        const childFailure = visitNode(
          node.children[i],
          depth + 1,
          `${pathPrefix}.children[${i}]`,
        );
        if (childFailure) return childFailure;
      }
      return null;
    }

    return {
      code: "UNAPPROVED_CHART_KIND",
      path: `${pathPrefix}.node_type`,
      message: `Unsupported ChartSpec ${version} node_type "${String(nodeType)}".`,
    };
  }

  const treeFailure = visitNode(chartSpec.chart, 1, "chart");
  if (treeFailure) return treeFailure;

  if (chartSpec.selections !== undefined) {
    if (!Array.isArray(chartSpec.selections) || chartSpec.selections.length > 8) {
      return {
        code: "SELECTION_NOT_ALLOWED",
        path: "selections",
        message: "selections must be an array of at most 8 definitions.",
      };
    }
    const allowedSelections = isV2Entry(entry) ? entry.allowed_selections : [];
    for (let i = 0; i < chartSpec.selections.length; i += 1) {
      const sel = chartSpec.selections[i];
      if (!isPlainObject(sel)) {
        return {
          code: "SELECTION_NOT_ALLOWED",
          path: `selections[${i}]`,
          message: "Selection must be an object.",
        };
      }
      for (const sk of Object.keys(sel)) {
        if (
          sk !== "selection_id" &&
          sk !== "type" &&
          sk !== "fields" &&
          sk !== "encodings" &&
          sk !== "resolve" &&
          sk !== "group_id"
        ) {
          return {
            code: "SCHEMA_ADDITIONAL_PROPERTY",
            path: `selections[${i}].${sk}`,
            message: `Selection does not permit property "${sk}".`,
          };
        }
      }
      if (
        typeof sel.selection_id !== "string" ||
        !NODE_ID_PATTERN.test(sel.selection_id) ||
        (sel.type !== "point" && sel.type !== "interval") ||
        typeof sel.resolve !== "string" ||
        !chartV2SelectionResolveSet.has(sel.resolve) ||
        typeof sel.group_id !== "string" ||
        !NODE_ID_PATTERN.test(sel.group_id) ||
        !Array.isArray(sel.fields) ||
        sel.fields.length < 1 ||
        sel.fields.length > 4 ||
        !sel.fields.every((f) => typeof f === "string" && f.length > 0)
      ) {
        return {
          code: "SELECTION_NOT_ALLOWED",
          path: `selections[${i}]`,
          message: `Selection at selections[${i}] failed schema checks.`,
        };
      }
      for (const field of sel.fields) {
        if (!encodedFields.has(field)) {
          return {
            code: "SELECTION_NOT_ALLOWED",
            path: `selections[${i}].fields`,
            message: `Selection field "${field}" is not encoded by any leaf node.`,
          };
        }
      }
      if (entry) {
        const permitted = allowedSelections.some(
          (allowed) =>
            allowed.type === sel.type &&
            allowed.resolve.includes(sel.resolve as "global" | "union" | "intersect") &&
            sel.fields.every((f) => allowed.fields.includes(f)),
        );
        if (!permitted) {
          return {
            code: "SELECTION_NOT_ALLOWED",
            path: `selections[${i}]`,
            message: `Selection "${sel.selection_id}" is not allowed for ${entry.widget_type}.`,
          };
        }
      }
    }
  }

  if (chartSpec.interactions !== undefined) {
    if (!Array.isArray(chartSpec.interactions) || chartSpec.interactions.length > 16) {
      return {
        code: "UNAPPROVED_INTERACTION",
        path: "interactions",
        message: "ChartSpec interactions must be an array of at most 16 items.",
      };
    }
    for (let i = 0; i < chartSpec.interactions.length; i += 1) {
      const itFailure = validateChartSpecV2Interaction(
        version,
        chartSpec.interactions[i],
        `interactions[${i}]`,
      );
      if (itFailure) return itFailure;
      const kind = chartSpec.interactions[i].kind;
      if (allowedInteractions && !allowedInteractions.has(kind)) {
        return {
          code: "UNAPPROVED_INTERACTION",
          path: `interactions[${i}].kind`,
          message: `Interaction "${kind}" is not allowed for ${entry?.widget_type}.`,
        };
      }
    }
  }

  return null;
}

export type RenderableChartSpec = ChartSpecV1 | ChartSpecV2 | ChartSpecV2_1;

export function validateChartSpecGrammar(
  chartSpec: RenderableChartSpec,
): WidgetRegistryValidationFailure | null {
  if (!isPlainObject(chartSpec)) {
    return {
      code: "UNAPPROVED_CHART_KIND",
      message: "ChartSpec must be an object.",
    };
  }
  const version = chartSpec.spec_version;
  if (version === "1.0") {
    return validateChartSpecV1Grammar(chartSpec);
  }
  if (version === "2.0" || version === "2.1") {
    return validateChartSpecV2Grammar(chartSpec);
  }
  return {
    state: "compatibility_unavailable",
    code: "SPEC_VERSION_UNSUPPORTED",
    message: `Unsupported ChartSpec version "${String(version)}". Supported ChartSpec versions: ${SUPPORTED_CHART_SPEC_VERSIONS.join(", ")}.`,
  };
}

// ── WidgetSpec Validators ─────────────────────────────────────────

export function validateWidgetSpecV2_1AgainstRegistry(
  widget: WidgetSpecV2_1,
): WidgetRegistryValidationResult {
  if (!isPlainObject(widget)) {
    return {
      ok: false,
      code: "SCHEMA_REQUIRED",
      message: "WidgetSpec 2.1 must be an object.",
    };
  }
  if (widget.spec_version !== "2.1") {
    return {
      ok: false,
      state: "compatibility_unavailable",
      code: "SPEC_VERSION_UNSUPPORTED",
      message: `Unsupported WidgetSpec version "${String(widget.spec_version)}". Supported WidgetSpec versions: ${SUPPORTED_WIDGET_SPEC_VERSIONS.join(", ")}.`,
    };
  }
  return validatePinnedWidgetSpec(widget);
}

/** ChartSpec 2.1 never infers Vega from composition or changes engines on failure. */
export function resolvePinnedChartAdapter(
  entry: AnyWidgetRegistryEntry,
  chart: ChartSpecV2_1,
  requested?: WidgetRendererAdapter,
): ChartAdapterResolution {
  const adapter = requested ?? (entry.renderer === "builtin" ? "builtin" : "echarts");
  if (entry.status !== "active" || entry.renderer === "plugin" ||
      adapter === "plugin" || adapter === "recharts" ||
      !("allowed_renderer_adapters" in entry) || !entry.allowed_renderer_adapters.includes(adapter) ||
      (chart.chart?.node_type !== "leaf" && adapter !== "vega_lite")) {
    return {
      ok: false,
      state: "compatibility_unavailable",
      code: "ADAPTER_NOT_ALLOWED",
      message: "ChartSpec 2.1 requires an allowed adapter and explicit Vega-Lite for compositions.",
    };
  }
  return { ok: true, adapter, registryEntry: entry };
}

// Workspace has its own envelope. Check its original fields before granting any
// capability, without manufacturing a generated WidgetSpec or changing versions.
type PinnedWidgetInput = Pick<
  WidgetSpecV2_2,
  "widget_type" | "data_source_id" | "registry_version" | "registry_checksum" | "sensitivity"
> & {
  spec_version: WidgetSpecV2_1["spec_version"] | WidgetSpecV2_2["spec_version"];
  render_mode?: WidgetSpecV2_2["render_mode"];
  renderer_adapter?: WidgetSpecV2_1["renderer_adapter"];
  chart_spec?: RenderableChartSpec;
  query: WidgetSpecV2_2["query"] | TradingRoomWidgetSpec["query"];
  interactions: TradingRoomWidgetSpec["interactions"];
  plugin?: TradingRoomWidgetSpec["plugin"];
  dependency_pins: TradingRoomWidgetSpec["dependency_pins"];
};

export function validatePinnedWidgetSpec(
  widget: PinnedWidgetInput,
  record: unknown = widget,
): WidgetRegistryValidationResult {
  if (widget.spec_version !== "2.1" && widget.spec_version !== "2.2") {
    return { ok: false, state: "compatibility_unavailable", code: "SPEC_VERSION_UNSUPPORTED",
      message: "Expected a pinned WidgetSpec 2.1 or 2.2." };
  }
  const current = widget.spec_version === "2.2";
  const chartVersion = current ? "2.1" : "2.0";
  const byteSize = new TextEncoder().encode(JSON.stringify(record)).length;
  if (byteSize > MAX_WIDGET_SPEC_BYTES) {
    return {
      ok: false,
      code: "WIDGET_SIZE_EXCEEDED",
      message: `WidgetSpec ${widget.spec_version} serialized size (${byteSize} bytes) exceeds maximum ${MAX_WIDGET_SPEC_BYTES} bytes.`,
    };
  }

  const loadedResult = loadWidgetRegistry(widget.registry_version);
  if (!loadedResult.ok) {
    const failure = loadedResult as WidgetRegistryLoadFailure;
    return {
      ok: false,
      state: failure.state,
      code: failure.code,
      message: failure.message,
    };
  }
  const loaded = loadedResult as WidgetRegistryLoadSuccess;
  if (!SHA256_PIN_PATTERN.test(widget.registry_checksum)) {
    return {
      ok: false,
      code: "SCHEMA_REQUIRED",
      path: "registry_checksum",
      message: "A sha256:<64-hex> registry_checksum is required.",
    };
  }
  if (widget.registry_checksum !== loaded.checksum) {
    return {
      ok: false,
      code: "REGISTRY_CHECKSUM_MISMATCH",
      path: "registry_checksum",
      message: `registry_checksum "${widget.registry_checksum}" does not match pinned ${loaded.version} (${loaded.checksum}).`,
    };
  }
  if (
    !widget.dependency_pins?.registry ||
    widget.dependency_pins.registry.version !== widget.registry_version ||
    widget.dependency_pins.registry.checksum !== widget.registry_checksum
  ) {
    return {
      ok: false,
      code: "PIN_MISMATCH",
      path: "dependency_pins.registry",
      message: "dependency_pins.registry must equal registry_version and registry_checksum.",
    };
  }

  const forbiddenQuery = scanForbiddenContent(widget.query, "query");
  if (forbiddenQuery) return { ok: false, ...forbiddenQuery };
  if (widget.plugin !== undefined) {
    const forbiddenPlugin = scanForbiddenContent(widget.plugin, "plugin");
    if (forbiddenPlugin) return { ok: false, ...forbiddenPlugin };
  }

  const entry = loaded.entriesByType.get(widget.widget_type);
  if (!entry) {
    return {
      ok: false,
      code: "UNKNOWN_WIDGET_TYPE",
      path: "widget_type",
      message: `Widget type is not registered in ${loaded.version}: ${widget.widget_type}`,
    };
  }
  if (entry.status !== "active") {
    return {
      ok: false,
      code: "INACTIVE_WIDGET_TYPE",
      path: "widget_type",
      message: `Widget type is not active: ${widget.widget_type}`,
    };
  }
  if (widget.render_mode !== entry.renderer) {
    return {
      ok: false,
      code: "RENDERER_MISMATCH",
      path: "render_mode",
      message: `render_mode "${widget.render_mode}" does not match registry entry renderer "${entry.renderer}".`,
    };
  }
  if (!entry.allowed_data_sources.includes(widget.data_source_id)) {
    return {
      ok: false,
      code: "UNAPPROVED_DATA_SOURCE",
      path: "data_source_id",
      message: `Data source is not allowed for ${widget.widget_type}: ${widget.data_source_id}`,
    };
  }
  if (sensitivityRank[widget.sensitivity] < sensitivityRank[entry.sensitivity]) {
    return {
      ok: false,
      code: "SENSITIVITY_DOWNGRADE",
      path: "sensitivity",
      message: `Widget sensitivity ${widget.sensitivity} is less restrictive than registry sensitivity ${entry.sensitivity}.`,
    };
  }

  if (current) {
    const query: unknown = widget.query;
    if (!isPlainObject(query) ||
        (query.limit !== undefined && (typeof query.limit !== "number" ||
          !Number.isInteger(query.limit) || query.limit < 1 || query.limit > 10_000))) {
      return { ok: false, code: "SCHEMA_REQUIRED", path: "query",
        message: "WidgetSpec 2.2 requires a Data V2 query with a limit of at most 10,000 rows." };
    }
    if (widget.data_source_id === "agora.factor.series" &&
        (typeof query.rule_digest !== "string" || !FACTOR_RULE_DIGEST_PATTERN.test(query.rule_digest) ||
          query.evaluator_semantics_version !== "factor_rule_eval.v2")) {
      return { ok: false, code: "PIN_MISMATCH", path: "query",
        message: "Factor queries require an exact rule digest and evaluator version." };
    }
    const pins = widget.dependency_pins;
    if (Object.keys(pins).some((key) => !["registry", "vega", "plugin"].includes(key)) ||
        Object.keys(pins.registry).length !== 2 ||
        (pins.plugin !== undefined && (!isPlainObject(pins.plugin) || Object.keys(pins.plugin).length !== 4))) {
      return { ok: false, code: "PIN_MISMATCH", path: "dependency_pins",
        message: "Dependency pins must only contain published identity fields." };
    }
    const vega = pins.vega;
    const usesVega = widget.renderer_adapter === "vega_lite";
    const exactVega = vega && vega.vega_lite === VEGA_DEPENDENCY_PINS.vega_lite &&
      vega.vega === VEGA_DEPENDENCY_PINS.vega &&
      vega.vega_interpreter === VEGA_DEPENDENCY_PINS.vega_interpreter &&
      Object.keys(vega).length === 3;
    if (usesVega ? !exactVega : vega !== undefined) {
      return {
        ok: false, code: "PIN_MISMATCH", path: "dependency_pins.vega",
        message: "Vega pins must match the selected adapter and the locked runtime.",
      };
    }
    if (widget.render_mode !== "plugin" && pins.plugin !== undefined) {
      return { ok: false, code: "PIN_MISMATCH", path: "dependency_pins.plugin",
        message: "Only plugin widgets may pin a plugin." };
    }
    if (!Array.isArray(widget.interactions) || widget.interactions.length > 16) {
      return { ok: false, code: "UNAPPROVED_INTERACTION", path: "interactions",
        message: "Widget interactions must be an array of at most 16 items." };
    }
    if (widget.render_mode === "plugin" && widget.renderer_adapter !== undefined) {
      return { ok: false, code: "ADAPTER_NOT_ALLOWED", path: "renderer_adapter",
        message: "Plugin widgets use the reviewed plugin host." };
    }
  }

  if (widget.renderer_adapter !== undefined) {
    const allowedAdapters =
      "allowed_renderer_adapters" in entry ? entry.allowed_renderer_adapters : [];
    if (
      !isWidgetRendererAdapter(widget.renderer_adapter) ||
      !allowedAdapters.includes(widget.renderer_adapter)
    ) {
      return {
        ok: false,
        code: "ADAPTER_NOT_ALLOWED",
        path: "renderer_adapter",
        message: `Renderer adapter "${String(widget.renderer_adapter)}" is not allowed for ${widget.widget_type} under ${loaded.version}.`,
      };
    }
  }

  if (widget.render_mode === "chart_spec") {
    if (widget.plugin !== undefined) {
      return {
        ok: false,
        code: "RENDERER_MISMATCH",
        path: "plugin",
        message: 'plugin is forbidden when render_mode is "chart_spec".',
      };
    }
    if (!widget.chart_spec) {
      return {
        ok: false,
        code: "SCHEMA_REQUIRED",
        path: "chart_spec",
        message: 'chart_spec is required when render_mode is "chart_spec".',
      };
    }
  } else if (widget.render_mode === "plugin") {
    const descriptor = "plugin" in entry ? entry.plugin : undefined;
    if (!descriptor) {
      return {
        ok: false,
        code: "RENDERER_MISMATCH",
        path: "plugin",
        message: `Registry entry ${widget.widget_type} does not declare a plugin descriptor.`,
      };
    }
    if (!widget.plugin) {
      return {
        ok: false,
        code: "SCHEMA_REQUIRED",
        path: "plugin",
        message: 'plugin pin is required when render_mode is "plugin".',
      };
    }
    if (
      !widget.plugin.plugin_id ||
      !SEMVER_PATTERN.test(widget.plugin.plugin_version) ||
      !SHA256_PIN_PATTERN.test(widget.plugin.artifact_digest) ||
      !widget.plugin.host_api_version ||
      !isPlainObject(widget.plugin.config) ||
      (current && descriptor.config_schema.additionalProperties === false &&
        Object.keys(widget.plugin.config).length > 0)
    ) {
      return {
        ok: false,
        code: "SCHEMA_REQUIRED",
        path: "plugin",
        message:
          "plugin must include plugin_id, semver plugin_version, sha256 artifact_digest, host_api_version, and config object.",
      };
    }
    // Same rule as the BFF: the pin must be exactly one approved release of the descriptor.
    // A descriptor without approved_versions approves only its own top-level pin.
    const releaseDescriptor: NonNullable<WidgetRegistryV4_entry["plugin"] | WidgetRegistryV5_entry["plugin"]> =
      descriptor;
    const approvedReleases = [descriptor, ...(releaseDescriptor.approved_versions ?? [])];
    const release = approvedReleases.find(
      (candidate) => candidate.plugin_version === widget.plugin?.plugin_version,
    );
    if (widget.plugin.artifact_digest !== (release ?? descriptor).artifact_digest) {
      return {
        ok: false,
        code: "PLUGIN_DIGEST_MISMATCH",
        path: "plugin.artifact_digest",
        message: `Plugin artifact_digest "${widget.plugin.artifact_digest}" does not match registry descriptor "${(release ?? descriptor).artifact_digest}".`,
      };
    }
    if (
      widget.plugin.plugin_id !== descriptor.plugin_id ||
      !release ||
      widget.plugin.host_api_version !== release.host_api_version
    ) {
      return {
        ok: false,
        code: "PIN_MISMATCH",
        path: "plugin",
        message: "plugin identity does not match registry descriptor.",
      };
    }
    const depPlugin = widget.dependency_pins.plugin;
    if (
      !depPlugin ||
      depPlugin.plugin_id !== widget.plugin.plugin_id ||
      depPlugin.plugin_version !== widget.plugin.plugin_version ||
      depPlugin.artifact_digest !== widget.plugin.artifact_digest ||
      depPlugin.host_api_version !== widget.plugin.host_api_version
    ) {
      return {
        ok: false,
        code: "PIN_MISMATCH",
        path: "dependency_pins.plugin",
        message: "dependency_pins.plugin must match plugin pin fields.",
      };
    }
    if (widget.chart_spec !== undefined && !descriptor.accepts_chart_spec) {
      return {
        ok: false, code: "PLUGIN_CHART_SPEC_NOT_DECLARED", path: "chart_spec",
        message: `Plugin ${widget.widget_type} does not declare accepts_chart_spec=true.`,
      };
    }
  } else if (widget.plugin !== undefined) {
    return {
      ok: false, code: "RENDERER_MISMATCH", path: "plugin",
      message: 'plugin is forbidden when render_mode is "builtin".',
    };
  }
  if (widget.chart_spec !== undefined && widget.chart_spec?.spec_version !== chartVersion) {
    return {
      ok: false,
      code: "CHART_VERSION_MISMATCH",
      path: "chart_spec.spec_version",
      message: `WidgetSpec ${widget.spec_version} requires ChartSpec ${chartVersion}.`,
    };
  }
  if (widget.chart_spec && widget.chart_spec.spec_version !== "1.0") {
    if (widget.chart_spec.spec_version === "2.1" && widget.render_mode !== "plugin") {
      const adapter = resolvePinnedChartAdapter(entry, widget.chart_spec, widget.renderer_adapter);
      if (adapter.ok === false) {
        return { ...adapter, code: "ADAPTER_NOT_ALLOWED", path: "renderer_adapter" };
      }
    }
    const chartFailure = validateChartSpecV2Grammar(widget.chart_spec, entry);
    if (chartFailure) return { ok: false, ...chartFailure };
  }

  const allowedInteractions = new Set<string>(entry.allowed_interactions);
  for (let i = 0; i < (widget.interactions ?? []).length; i += 1) {
    const interaction = widget.interactions[i];
    const itFailure = validateChartSpecV2Interaction(
      chartVersion,
      interaction,
      `interactions[${i}]`,
    );
    if (itFailure) return { ok: false, ...itFailure };
    const kind = interaction.kind;
    if (!allowedInteractions.has(kind)) {
      return {
        ok: false,
        code: "UNAPPROVED_INTERACTION",
        path: `interactions[${i}].kind`,
        message: `Interaction ${kind} is not allowed for ${widget.widget_type}.`,
      };
    }
  }

  return {
    ok: true,
    entry,
    registry_version: loaded.version,
    registry_checksum: loaded.checksum,
  };
}

export function validateWidgetSpecAgainstRegistry(
  widget: WidgetSpecV2 | WidgetSpecV2_1 | WidgetSpecV2_2,
): WidgetRegistryValidationResult {
  const version = widget?.spec_version;
  if (version === "2.1" || version === "2.2") {
    return validatePinnedWidgetSpec(widget);
  }
  if (version !== "2.0") {
    return {
      ok: false,
      state: "compatibility_unavailable",
      code: "SPEC_VERSION_UNSUPPORTED",
      message: `Unsupported WidgetSpec version "${String(version)}". Supported WidgetSpec versions: ${SUPPORTED_WIDGET_SPEC_VERSIONS.join(", ")}.`,
    };
  }

  const v2Widget = widget;
  const loadedResult = loadWidgetRegistry(v2Widget.registry_version);
  if (!loadedResult.ok) {
    const failure = loadedResult as WidgetRegistryLoadFailure;
    return {
      ok: false,
      state: failure.state,
      code: failure.code,
      message: failure.message,
    };
  }
  const loaded = loadedResult as WidgetRegistryLoadSuccess;

  const entry = loaded.entriesByType.get(v2Widget.widget_type);
  if (!entry) {
    return {
      ok: false,
      code: "UNKNOWN_WIDGET_TYPE",
      message: `Widget type is not registered: ${v2Widget.widget_type}`,
    };
  }
  if (entry.status !== "active") {
    return {
      ok: false,
      code: "INACTIVE_WIDGET_TYPE",
      message: `Widget type is not active: ${v2Widget.widget_type}`,
    };
  }
  if (!entry.allowed_data_sources.includes(v2Widget.data_source_id)) {
    return {
      ok: false,
      code: "UNAPPROVED_DATA_SOURCE",
      message: `Data source is not allowed for ${v2Widget.widget_type}: ${v2Widget.data_source_id}`,
    };
  }

  const grammarFailure = validateChartSpecV1Grammar(v2Widget.chart_spec);
  if (grammarFailure) {
    return { ok: false, ...grammarFailure };
  }
  if (!entry.allowed_chart_kinds.includes(v2Widget.chart_spec.kind)) {
    return {
      ok: false,
      code: "UNAPPROVED_CHART_KIND",
      message: `Chart kind ${v2Widget.chart_spec.kind} is not allowed for ${v2Widget.widget_type}.`,
    };
  }
  for (const transform of v2Widget.chart_spec.transforms ?? []) {
    if (!entry.allowed_transforms.includes(transform.type)) {
      return {
        ok: false,
        code: "UNAPPROVED_TRANSFORM",
        message: `Transform ${transform.type} is not allowed for ${v2Widget.widget_type}.`,
      };
    }
  }

  const interactions = [...(v2Widget.interactions ?? []), v2Widget.chart_spec.click_action].filter(
    Boolean,
  );
  for (const interaction of interactions) {
    const kind = interaction?.kind;
    if (
      !isWidgetInteractionKind(kind) ||
      isBlockedInteractionKind(kind) ||
      !entry.allowed_interactions.includes(kind)
    ) {
      return {
        ok: false,
        code: "UNAPPROVED_INTERACTION",
        message: `Interaction ${String(kind)} is not allowed for ${v2Widget.widget_type}.`,
      };
    }
  }

  if (sensitivityRank[v2Widget.sensitivity] < sensitivityRank[entry.sensitivity]) {
    return {
      ok: false,
      code: "SENSITIVITY_DOWNGRADE",
      message: `Widget sensitivity ${v2Widget.sensitivity} is less restrictive than registry sensitivity ${entry.sensitivity}.`,
    };
  }

  return {
    ok: true,
    entry,
    registry_version: loaded.version,
    registry_checksum: loaded.checksum,
  };
}

export function isChartSpecV2Leaf(node: ChartSpecV2_chart_node): node is ChartSpecV2_leaf {
  return node.node_type === "leaf";
}
