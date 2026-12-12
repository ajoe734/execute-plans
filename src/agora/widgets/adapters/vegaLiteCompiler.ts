import type { TopLevelSpec } from "vega-lite";
import type {
  ChartSpecV2,
  ChartSpecV2_1,
  ChartSpecV2_chart_node,
  ChartSpecV2_leaf,
  ChartSpecV2_selection,
  WidgetRegistryV2_entry,
} from "@/lib/bff-v1/agora/types";
import {
  MAX_CHART_DEPTH,
  MAX_CHART_LEAVES,
  validateChartSpecGrammar,
  type AnyWidgetRegistryEntry,
  type ChartSpecKind,
  type RenderableChartSpec,
} from "../registry";
import type { ChartDataRow, VegaSelectionKind } from "./types";
import { isValidGovernedUtcTimestamp } from "./vegaLiteSecurity";

export const HOST_DATASET_NAME = "agora_host_rows" as const;
export const MAX_VEGA_ROWS = 10_000 as const;
export const MAX_VEGA_INPUT_BYTES = 16 * 1024 * 1024;
export const MAX_VEGA_FACET_CELLS = 64 as const;
export const MAX_VEGA_PROJECTED_MARKS = 80_000 as const;
export const MAX_VEGA_FILTER_IN_MEMBERS = 200 as const;

export const SUPPORTED_VEGA_KINDS = new Set<ChartSpecKind>([
  "line",
  "area",
  "bar",
  "stacked_bar",
  "heatmap",
  "scatter",
  "candlestick",
  "timeline",
]);

export const UNSUPPORTED_VEGA_KINDS = new Set<ChartSpecKind>([
  "network",
  "sankey",
  "gauge",
  "metric",
  "table",
]);

export const SUPPORTED_VEGA_TRANSFORMS = new Set<string>(["filter", "sort", "top_k"]);

const ALLOWED_ENCODING_KEYS = new Set<string>([
  "field",
  "type",
  "aggregate",
  "scale",
  "format",
  "title",
]);

const ALLOWED_FILTER_OPS = new Set<string>(["eq", "lt", "lte", "gt", "gte", "between", "in"]);
const SAFE_FORMAT_PATTERN = /^[a-zA-Z0-9.,%$+\-#~^<>=\s/:_-]{0,40}$/;
const FORBIDDEN_VEGA_KEYS = new Set<string>([
  "$schema",
  "url",
  "datasets",
  "values",
  "href",
  "image",
  "expr",
  "signal",
  "callback",
  "formatter",
  "html",
  "dangerouslySetInnerHTML",
  "timeUnit",
  "bin",
  "sort",
]);
const FORBIDDEN_VEGA_STRING_PATTERN =
  /(<\s*script|<\s*iframe|<\s*object|<\s*embed|javascript:|data:text\/html|eval\s*\(|new\s+Function|function\s*\(|=>|datum\.|event\.)/iu;

const PALETTE_SCHEMES: Record<string, string[]> = {
  default: ["#e8b750", "#56d98b", "#60a5fa", "#f472b6", "#c084fc", "#fb923c"],
  diverging: ["#ff6b6b", "#f0b84d", "#56d98b"],
  sequential: ["#334155", "#60a5fa", "#e8b750"],
};

const NUMBER_FORMAT_REFS: Record<string, string> = {
  int: ",.0f",
  pct: ".2%",
  price: ",.2f",
  compact: "~s",
};

export type VegaCompileErrorCode =
  | "UNSUPPORTED_VEGA_KIND"
  | "UNSUPPORTED_VEGA_TRANSFORM"
  | "VEGA_DATA_LIMIT_EXCEEDED"
  | "VEGA_EXPANSION_LIMIT_EXCEEDED"
  | "VEGA_COMPATIBILITY_UNAVAILABLE"
  | "VEGA_INVALID_TIMESTAMP"
  | "VEGA_FORBIDDEN_INPUT"
  | "INVALID_VEGA_SPEC";

export interface VegaCompileFailure {
  ok: false;
  code: VegaCompileErrorCode;
  message: string;
}

export interface CompiledSelectionBinding {
  selectionId: string;
  groupId: string;
  paramName: string;
  storeName: string;
  tupleFieldsSignal: string;
  type: VegaSelectionKind;
  fields: string[];
  encodings?: ("x" | "y")[];
  resolve: "global" | "union" | "intersect";
}

export interface VegaCompileSuccess {
  ok: true;
  vegaLiteSpec: TopLevelSpec;
  preparedRows: ChartDataRow[];
  allowedTooltipFields: ReadonlySet<string>;
  temporalFields: ReadonlySet<string>;
  selections: CompiledSelectionBinding[];
  stats: {
    rowCount: number;
    leafCount: number;
    maxDepth: number;
    facetCells: number;
    projectedMarks: number;
  };
}

export type VegaCompileResult = VegaCompileSuccess | VegaCompileFailure;

export interface CompileToVegaLiteOptions {
  spec: RenderableChartSpec;
  rows: ChartDataRow[];
  width?: number;
  height?: number;
  registryEntry?: AnyWidgetRegistryEntry;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isFiniteScalar(value: unknown): value is string | number | boolean {
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string" || typeof value === "boolean";
}

function fail(code: VegaCompileErrorCode, message: string): VegaCompileFailure {
  return { ok: false, code, message };
}

function scanForbiddenVegaInput(value: unknown, path: string): VegaCompileFailure | null {
  if (typeof value === "string") {
    if (FORBIDDEN_VEGA_STRING_PATTERN.test(value)) {
      return fail("VEGA_FORBIDDEN_INPUT", `Forbidden expression or script token at ${path}.`);
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = scanForbiddenVegaInput(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (isPlainRecord(value)) {
    for (const [key, entry] of Object.entries(value)) {
      const keyPath = path ? `${path}.${key}` : key;
      if (FORBIDDEN_VEGA_KEYS.has(key)) {
        return fail("VEGA_FORBIDDEN_INPUT", `Forbidden raw Vega/executable key "${key}" at ${keyPath}.`);
      }
      const hit = scanForbiddenVegaInput(entry, keyPath);
      if (hit) return hit;
    }
  }
  return null;
}

function isV2Entry(entry: AnyWidgetRegistryEntry | undefined): entry is WidgetRegistryV2_entry {
  return Boolean(entry && "allowed_renderer_adapters" in entry);
}

function normalizeSpecToV2(spec: RenderableChartSpec): ChartSpecV2 | ChartSpecV2_1 {
  if (spec.spec_version !== "1.0") {
    return spec;
  }
  const v1 = spec;
  return {
    spec_version: "2.0",
    chart: {
      node_type: "leaf",
      node_id: "root",
      kind: v1.kind,
      encodings: v1.encodings,
      ...(v1.transforms ? { transforms: v1.transforms } : {}),
      ...(v1.tooltip_fields ? { tooltip_fields: v1.tooltip_fields } : {}),
      ...(v1.thresholds ? { thresholds: v1.thresholds } : {}),
      ...(v1.options ? { options: v1.options as ChartSpecV2_leaf["options"] } : {}),
    },
  };
}

/**
 * Compare two scalar values with deterministic nulls-last semantics
 * (SD_FREEZE_VEGA_LITE §3.2): null/undefined/NaN always sort after finite
 * values regardless of `asc` or `desc` direction; equal keys preserve source order.
 */
export function compareScalarNullsLast(
  a: unknown,
  b: unknown,
  order: "asc" | "desc",
): number {
  const aNull =
    a === null || a === undefined || (typeof a === "number" && !Number.isFinite(a));
  const bNull =
    b === null || b === undefined || (typeof b === "number" && !Number.isFinite(b));
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;

  const dir = order === "asc" ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") {
    if (a < b) return -1 * dir;
    if (a > b) return 1 * dir;
    return 0;
  }
  const sa = String(a);
  const sb = String(b);
  if (sa < sb) return -1 * dir;
  if (sa > sb) return 1 * dir;
  return 0;
}

type ValidatedFilterTransform = {
  type: "filter";
  field: string;
  op: "eq" | "lt" | "lte" | "gt" | "gte" | "between" | "in";
  value: string | number | boolean | [number, number] | Array<string | number | boolean>;
};

type ValidatedSortTransform = {
  type: "sort";
  field: string;
  order: "asc" | "desc";
};

type ValidatedTopKTransform = {
  type: "top_k";
  field: string;
  order: "asc" | "desc";
  k: number;
};

type ValidatedPresentationTransform =
  | ValidatedFilterTransform
  | ValidatedSortTransform
  | ValidatedTopKTransform;

function validateLeafTransforms(
  leaf: ChartSpecV2_leaf,
  allowedFields: ReadonlySet<string> | null,
): { ok: true; transforms: ValidatedPresentationTransform[] } | VegaCompileFailure {
  const result: ValidatedPresentationTransform[] = [];
  for (const raw of leaf.transforms ?? []) {
    if (!SUPPORTED_VEGA_TRANSFORMS.has(raw.type)) {
      return fail(
        "UNSUPPORTED_VEGA_TRANSFORM",
        `Transform "${raw.type}" is not permitted in the Vega-Lite presentation subset; precompute governed fields on the server.`,
      );
    }
    const params = isPlainRecord(raw.params) ? raw.params : null;
    if (!params) {
      return fail("INVALID_VEGA_SPEC", `Transform "${raw.type}" requires a closed params object.`);
    }

    if (raw.type === "filter") {
      const keys = Object.keys(params);
      if (keys.some((k) => k !== "field" && k !== "op" && k !== "value")) {
        return fail("INVALID_VEGA_SPEC", 'filter transform only permits { field, op, value }.');
      }
      const { field, op, value } = params;
      if (typeof field !== "string" || field.length === 0) {
        return fail("INVALID_VEGA_SPEC", "filter transform requires a non-empty field name.");
      }
      if (allowedFields && allowedFields.size > 0 && !allowedFields.has(field)) {
        return fail("INVALID_VEGA_SPEC", `filter field "${field}" is not registered.`);
      }
      if (typeof op !== "string" || !ALLOWED_FILTER_OPS.has(op)) {
        return fail("INVALID_VEGA_SPEC", `filter op "${String(op)}" is not allowed.`);
      }
      if (op === "between") {
        if (
          !Array.isArray(value) ||
          value.length !== 2 ||
          typeof value[0] !== "number" ||
          typeof value[1] !== "number" ||
          !Number.isFinite(value[0]) ||
          !Number.isFinite(value[1]) ||
          value[0] > value[1]
        ) {
          return fail(
            "INVALID_VEGA_SPEC",
            "filter between requires two ordered finite numeric bounds [min, max].",
          );
        }
        result.push({ type: "filter", field, op: "between", value: [value[0], value[1]] });
      } else if (op === "in") {
        if (
          !Array.isArray(value) ||
          value.length === 0 ||
          value.length > MAX_VEGA_FILTER_IN_MEMBERS ||
          !value.every(isFiniteScalar)
        ) {
          return fail(
            "INVALID_VEGA_SPEC",
            `filter in requires 1..${MAX_VEGA_FILTER_IN_MEMBERS} finite scalar values.`,
          );
        }
        const firstType = typeof value[0];
        if (!value.every((entry) => typeof entry === firstType)) {
          return fail("INVALID_VEGA_SPEC", "filter in requires homogeneous scalar member types.");
        }
        result.push({
          type: "filter",
          field,
          op: "in",
          value: [...value] as Array<string | number | boolean>,
        });
      } else {
        if (!isFiniteScalar(value)) {
          return fail("INVALID_VEGA_SPEC", `filter "${op}" requires a finite scalar value.`);
        }
        if ((op === "lt" || op === "lte" || op === "gt" || op === "gte") && typeof value === "boolean") {
          return fail("INVALID_VEGA_SPEC", `filter "${op}" does not permit boolean comparisons.`);
        }
        result.push({
          type: "filter",
          field,
          op: op as "eq" | "lt" | "lte" | "gt" | "gte",
          value,
        });
      }
      continue;
    }

    if (raw.type === "sort") {
      const keys = Object.keys(params);
      if (keys.some((k) => k !== "field" && k !== "order")) {
        return fail("INVALID_VEGA_SPEC", 'sort transform only permits { field, order }.');
      }
      const { field, order } = params;
      if (typeof field !== "string" || field.length === 0) {
        return fail("INVALID_VEGA_SPEC", "sort transform requires a non-empty field name.");
      }
      if (allowedFields && allowedFields.size > 0 && !allowedFields.has(field)) {
        return fail("INVALID_VEGA_SPEC", `sort field "${field}" is not registered.`);
      }
      if (order !== "asc" && order !== "desc") {
        return fail("INVALID_VEGA_SPEC", 'sort transform requires order "asc" or "desc".');
      }
      result.push({ type: "sort", field, order });
      continue;
    }

    if (raw.type === "top_k") {
      const keys = Object.keys(params);
      if (keys.some((k) => k !== "field" && k !== "order" && k !== "k")) {
        return fail("INVALID_VEGA_SPEC", 'top_k transform only permits { field, order, k }.');
      }
      const { field, order, k } = params;
      if (typeof field !== "string" || field.length === 0) {
        return fail("INVALID_VEGA_SPEC", "top_k transform requires a non-empty field name.");
      }
      if (allowedFields && allowedFields.size > 0 && !allowedFields.has(field)) {
        return fail("INVALID_VEGA_SPEC", `top_k field "${field}" is not registered.`);
      }
      if (order !== "asc" && order !== "desc") {
        return fail("INVALID_VEGA_SPEC", 'top_k transform requires order "asc" or "desc".');
      }
      if (typeof k !== "number" || !Number.isInteger(k) || k < 1 || k > MAX_VEGA_ROWS) {
        return fail("INVALID_VEGA_SPEC", `top_k requires integer k between 1 and ${MAX_VEGA_ROWS}.`);
      }
      result.push({ type: "top_k", field, order, k });
    }
  }
  return { ok: true, transforms: result };
}

function matchesFilter(row: ChartDataRow, t: ValidatedFilterTransform): boolean {
  const val = row[t.field];
  if (val === null || val === undefined || (typeof val === "number" && !Number.isFinite(val))) {
    return false;
  }
  switch (t.op) {
    case "eq":
      return val === t.value;
    case "lt":
      return typeof val === typeof t.value && (val as number | string) < (t.value as number | string);
    case "lte":
      return typeof val === typeof t.value && (val as number | string) <= (t.value as number | string);
    case "gt":
      return typeof val === typeof t.value && (val as number | string) > (t.value as number | string);
    case "gte":
      return typeof val === typeof t.value && (val as number | string) >= (t.value as number | string);
    case "between": {
      const [lo, hi] = t.value as [number, number];
      return typeof val === "number" && val >= lo && val <= hi;
    }
    case "in":
      return (t.value as Array<string | number | boolean>).includes(val as string | number | boolean);
  }
}

/**
 * Evaluate closed presentation-only transforms (`filter`, `sort`, `top_k`) with
 * exact nulls-last stable ordering without mutating source rows.
 */
export function applyPresentationTransforms(
  rows: readonly ChartDataRow[],
  transforms: readonly ValidatedPresentationTransform[],
): ChartDataRow[] {
  let working = rows.map((row, idx) => ({ row, idx }));
  for (const t of transforms) {
    if (t.type === "filter") {
      working = working.filter((item) => matchesFilter(item.row, t));
    } else if (t.type === "sort") {
      working.sort((a, b) => {
        const cmp = compareScalarNullsLast(a.row[t.field], b.row[t.field], t.order);
        return cmp !== 0 ? cmp : a.idx - b.idx;
      });
    } else if (t.type === "top_k") {
      working.sort((a, b) => {
        const cmp = compareScalarNullsLast(a.row[t.field], b.row[t.field], t.order);
        return cmp !== 0 ? cmp : a.idx - b.idx;
      });
      working = working.slice(0, t.k);
    }
  }
  return working.map((item) => ({ ...item.row }));
}

function filterToVegaPredicate(t: ValidatedFilterTransform): Record<string, unknown> {
  switch (t.op) {
    case "eq":
      return { field: t.field, equal: t.value };
    case "lt":
      return { field: t.field, lt: t.value };
    case "lte":
      return { field: t.field, lte: t.value };
    case "gt":
      return { field: t.field, gt: t.value };
    case "gte":
      return { field: t.field, gte: t.value };
    case "between":
      return { field: t.field, range: t.value };
    case "in":
      return { field: t.field, oneOf: t.value };
  }
}

function buildEncodingChannel(
  channel: string,
  enc: ChartSpecV2_leaf["encodings"][string],
  options: ChartSpecV2_leaf["options"] | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    field: enc.field,
    type: enc.type,
  };
  if (enc.title) {
    out.title = enc.title;
  }
  if (enc.type === "temporal") {
    out.scale = { type: "utc" };
  } else if (enc.scale && enc.type === "quantitative") {
    out.scale = { type: enc.scale };
  }
  if (channel === "color" && options?.palette_ref && PALETTE_SCHEMES[options.palette_ref]) {
    out.scale = {
      ...(isPlainRecord(out.scale) ? out.scale : {}),
      range: PALETTE_SCHEMES[options.palette_ref],
    };
  }
  const axisFormat =
    enc.format ?? (options?.number_format_ref ? NUMBER_FORMAT_REFS[options.number_format_ref] : undefined);
  if (axisFormat && (channel === "x" || channel === "y")) {
    out.axis = { format: axisFormat };
  }
  if (channel === "color" && options?.legend === false) {
    out.legend = null;
  }
  return out;
}

function parseGovernedUtcToEpochMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00Z` : trimmed;
    const parsed = Date.parse(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Fast bounded byte-size estimator over rows without allocating a multi-MB JSON string. */
function estimateRowsBytes(rows: readonly ChartDataRow[], limit: number): number {
  let bytes = 2;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    bytes += 2;
    for (const key in row) {
      if (!Object.prototype.hasOwnProperty.call(row, key)) continue;
      bytes += key.length + 4;
      const val = row[key];
      if (typeof val === "string") {
        bytes += val.length + 2;
      } else if (typeof val === "number") {
        bytes += 16;
      } else if (typeof val === "boolean" || val === null || val === undefined) {
        bytes += 5;
      } else {
        bytes += JSON.stringify(val).length;
      }
      if (bytes > limit) return bytes;
    }
  }
  return bytes;
}

/**
 * Compile a canonical ChartSpec (1.0 / 2.0 / 2.1) into a disposable, CSP-safe
 * Vega-Lite 6.x specification backed exclusively by the single host dataset
 * `agora_host_rows` (SD_FREEZE_VEGA_LITE §§3–5).
 */
export function compileChartSpecToVegaLite(options: CompileToVegaLiteOptions): VegaCompileResult {
  const { spec, rows, width, height, registryEntry } = options;

  // 1. Validate canonical grammar first.
  const grammarFailure = validateChartSpecGrammar(spec);
  if (grammarFailure) {
    if (grammarFailure.state === "compatibility_unavailable") {
      return fail("VEGA_COMPATIBILITY_UNAVAILABLE", grammarFailure.message);
    }
    return fail("INVALID_VEGA_SPEC", grammarFailure.message);
  }

  // 2. Enforce pinned Registry Vega-Lite capability when entry is supplied.
  if (registryEntry) {
    if (isV2Entry(registryEntry)) {
      if (!registryEntry.allowed_renderer_adapters.includes("vega_lite")) {
        return fail(
          "VEGA_COMPATIBILITY_UNAVAILABLE",
          `Widget "${registryEntry.widget_type}" does not permit renderer_adapter "vega_lite".`,
        );
      }
    }
  }

  // 3. Enforce generic 10,000-row cap (no silent truncation) and serialized byte cap.
  if (rows.length > MAX_VEGA_ROWS) {
    return fail(
      "VEGA_DATA_LIMIT_EXCEEDED",
      `Row count (${rows.length}) exceeds the ${MAX_VEGA_ROWS}-row chart limit.`,
    );
  }

  let inputBytes = 0;
  try {
    inputBytes = estimateRowsBytes(rows, MAX_VEGA_INPUT_BYTES);
  } catch {
    return fail("INVALID_VEGA_SPEC", "Chart data rows could not be serialized.");
  }
  if (inputBytes > MAX_VEGA_INPUT_BYTES) {
    return fail(
      "VEGA_DATA_LIMIT_EXCEEDED",
      `Serialized data size (${inputBytes} bytes) exceeds maximum ${MAX_VEGA_INPUT_BYTES} bytes.`,
    );
  }

  // 4. Reject raw Vega/executable/forbidden keys anywhere in the input spec.
  const forbiddenHit = scanForbiddenVegaInput(spec, "spec");
  if (forbiddenHit) {
    return forbiddenHit;
  }

  const v2Spec = normalizeSpecToV2(spec);
  const allowedFields = registryEntry
    ? new Set<string>([...registryEntry.required_fields, ...registryEntry.optional_fields])
    : null;
  const allowedChartKinds = registryEntry
    ? new Set<string>(registryEntry.allowed_chart_kinds)
    : null;

  const allowedTooltipFields = new Set<string>();
  const temporalFields = new Set<string>();
  const leafTransformsMap = new Map<string, ValidatedPresentationTransform[]>();
  const leafOrderFields = new Map<string, { sortOrderField?: string; topKField?: string; k?: number }>();

  let leafCount = 0;
  let maxDepth = 0;
  let maxFacetCells = 1;
  let projectedMarks = 0;

  // 5. Pre-flight validation + expansion counting before building any Vega-Lite graph.
  function inspectNode(
    node: ChartSpecV2_chart_node,
    depth: number,
    facetMultiplier: number,
  ): VegaCompileFailure | null {
    maxDepth = Math.max(maxDepth, depth);
    if (depth > MAX_CHART_DEPTH) {
      return fail("INVALID_VEGA_SPEC", `Chart composition depth exceeds ${MAX_CHART_DEPTH}.`);
    }

    if (node.node_type === "leaf") {
      leafCount += 1;
      if (leafCount > MAX_CHART_LEAVES) {
        return fail("INVALID_VEGA_SPEC", `Chart leaf count exceeds ${MAX_CHART_LEAVES}.`);
      }
      if (UNSUPPORTED_VEGA_KINDS.has(node.kind) || !SUPPORTED_VEGA_KINDS.has(node.kind)) {
        return fail(
          "UNSUPPORTED_VEGA_KIND",
          `Chart kind "${node.kind}" is not supported by the Vega-Lite adapter.`,
        );
      }
      if (allowedChartKinds && allowedChartKinds.size > 0 && !allowedChartKinds.has(node.kind)) {
        return fail(
          "INVALID_VEGA_SPEC",
          `Chart kind "${node.kind}" is not permitted for ${registryEntry?.widget_type}.`,
        );
      }

      // Validate closed encodings.
      for (const [channel, enc] of Object.entries(node.encodings ?? {})) {
        for (const key of Object.keys(enc)) {
          if (!ALLOWED_ENCODING_KEYS.has(key)) {
            return fail(
              "INVALID_VEGA_SPEC",
              `Encoding "${channel}" contains unsupported property "${key}".`,
            );
          }
        }
        if (enc.aggregate !== undefined) {
          return fail(
            "UNSUPPORTED_VEGA_TRANSFORM",
            `Encoding-level aggregate "${String(enc.aggregate)}" is not allowed in the Vega-Lite presentation subset.`,
          );
        }
        if (enc.format !== undefined && (typeof enc.format !== "string" || !SAFE_FORMAT_PATTERN.test(enc.format))) {
          return fail("INVALID_VEGA_SPEC", `Encoding "${channel}" format string failed safety validation.`);
        }
        if (allowedFields && allowedFields.size > 0 && !allowedFields.has(enc.field)) {
          return fail("INVALID_VEGA_SPEC", `Field "${enc.field}" is not registered.`);
        }
        if (enc.type === "temporal") {
          temporalFields.add(enc.field);
        }
        allowedTooltipFields.add(enc.field);
      }

      if (node.tooltip_fields) {
        for (const tf of node.tooltip_fields) {
          if (allowedFields && allowedFields.size > 0 && !allowedFields.has(tf)) {
            return fail("INVALID_VEGA_SPEC", `Tooltip field "${tf}" is not registered.`);
          }
          allowedTooltipFields.add(tf);
        }
      }

      // Kind-specific structural validation.
      if (node.kind === "timeline") {
        const timeEnc = node.encodings.time;
        const xEnc = node.encodings.x;
        if (timeEnc && xEnc && timeEnc.field !== xEnc.field) {
          return fail(
            "INVALID_VEGA_SPEC",
            "Timeline leaf cannot declare conflicting time and x temporal bindings.",
          );
        }
        const activeTime = timeEnc ?? xEnc;
        if (!activeTime || activeTime.type !== "temporal") {
          return fail(
            "INVALID_VEGA_SPEC",
            "Timeline leaf requires one explicit temporal field on time or x.",
          );
        }
        if ("x2" in (node.encodings as Record<string, unknown>)) {
          return fail("INVALID_VEGA_SPEC", "Unspecified interval-span timeline form is rejected.");
        }
      }

      if (node.kind === "candlestick") {
        const timeEnc = node.encodings.time ?? node.encodings.x;
        const openEnc = node.encodings.open;
        const highEnc = node.encodings.high;
        const lowEnc = node.encodings.low;
        const closeEnc = node.encodings.close;
        if (!timeEnc || !openEnc || !highEnc || !lowEnc || !closeEnc) {
          return fail(
            "INVALID_VEGA_SPEC",
            "Candlestick leaf requires time/x, open, high, low, and close encodings.",
          );
        }
      }

      // Validate closed presentation transforms.
      const transformRes = validateLeafTransforms(node, allowedFields);
      if (transformRes.ok === false) {
        return transformRes as VegaCompileFailure;
      }
      leafTransformsMap.set(
        node.node_id,
        (transformRes as { ok: true; transforms: ValidatedPresentationTransform[] }).transforms,
      );

      // Count projected mark expansion (candlestick emits separate rule + body marks).
      const marksPerRow = node.kind === "candlestick" ? 2 : 1;
      projectedMarks += rows.length * marksPerRow * facetMultiplier;
      if (projectedMarks > MAX_VEGA_PROJECTED_MARKS) {
        return fail(
          "VEGA_EXPANSION_LIMIT_EXCEEDED",
          `Projected mark expansion (${projectedMarks}) exceeds limit ${MAX_VEGA_PROJECTED_MARKS}.`,
        );
      }

      return null;
    }

    if (node.node_type === "layer") {
      if (registryEntry && isV2Entry(registryEntry) && !registryEntry.allowed_composition.layer) {
        return fail("VEGA_COMPATIBILITY_UNAVAILABLE", "Layer composition is not allowed by the pinned Registry entry.");
      }
      for (const child of node.children) {
        const err = inspectNode(child, depth + 1, facetMultiplier);
        if (err) return err;
      }
      return null;
    }

    if (node.node_type === "facet") {
      if (registryEntry && isV2Entry(registryEntry) && !registryEntry.allowed_composition.facet) {
        return fail("VEGA_COMPATIBILITY_UNAVAILABLE", "Facet composition is not allowed by the pinned Registry entry.");
      }
      if (allowedFields && allowedFields.size > 0 && !allowedFields.has(node.facet.field)) {
        return fail("INVALID_VEGA_SPEC", `Facet field "${node.facet.field}" is not registered.`);
      }
      if (node.facet.type === "temporal") {
        temporalFields.add(node.facet.field);
      }
      allowedTooltipFields.add(node.facet.field);

      const distinctValues = new Set<string>();
      for (const row of rows) {
        const val = row[node.facet.field];
        distinctValues.add(val === null || val === undefined ? "__null__" : String(val));
      }
      const cellCount = Math.max(distinctValues.size, 1);
      const nextMultiplier = facetMultiplier * cellCount;
      maxFacetCells = Math.max(maxFacetCells, nextMultiplier);
      if (nextMultiplier > MAX_VEGA_FACET_CELLS) {
        return fail(
          "VEGA_EXPANSION_LIMIT_EXCEEDED",
          `Facet expansion (${nextMultiplier} cells) exceeds maximum ${MAX_VEGA_FACET_CELLS} cells.`,
        );
      }
      return inspectNode(node.child, depth + 1, nextMultiplier);
    }

    if (node.node_type === "concat") {
      if (registryEntry && isV2Entry(registryEntry) && !registryEntry.allowed_composition.concat) {
        return fail("VEGA_COMPATIBILITY_UNAVAILABLE", "Concat composition is not allowed by the pinned Registry entry.");
      }
      for (const child of node.children) {
        const err = inspectNode(child, depth + 1, facetMultiplier);
        if (err) return err;
      }
      return null;
    }

    return fail("INVALID_VEGA_SPEC", "Unsupported ChartSpec node type.");
  }

  const inspectionFailure = inspectNode(v2Spec.chart, 1, 1);
  if (inspectionFailure) {
    return inspectionFailure;
  }

  // 6 & 7. Validate governed UTC timestamps, normalize temporal fields to UTC epoch ms
  //    on a defensive copy (never mutating caller rows; preserves finite zero and null gaps),
  //    and pre-compute deterministic sort/top_k rank columns.
  const temporalFieldList = [...temporalFields];
  const preparedRows: ChartDataRow[] = new Array(rows.length);
  for (let i = 0; i < rows.length; i += 1) {
    const copy: ChartDataRow = { ...rows[i] };
    for (let j = 0; j < temporalFieldList.length; j += 1) {
      const field = temporalFieldList[j];
      const rawVal = copy[field];
      if (!isValidGovernedUtcTimestamp(rawVal)) {
        return fail(
          "VEGA_INVALID_TIMESTAMP",
          `Temporal field "${field}" contains a zone-less or invalid timestamp value.`,
        );
      }
      if (rawVal !== null && rawVal !== undefined) {
        copy[field] = parseGovernedUtcToEpochMs(rawVal);
      }
    }
    preparedRows[i] = copy;
  }
  for (const [nodeId, transforms] of leafTransformsMap.entries()) {
    const hasOrderTransform = transforms.some((t) => t.type === "sort" || t.type === "top_k");
    if (!hasOrderTransform) continue;

    // Evaluate filter + sort/top_k over indexed references to compute exact nulls-last rank.
    let working = preparedRows.map((row, idx) => ({ row, idx }));
    let kLimit: number | undefined;
    for (const t of transforms) {
      if (t.type === "filter") {
        working = working.filter((item) => matchesFilter(item.row, t));
      } else if (t.type === "sort") {
        working.sort((a, b) => {
          const cmp = compareScalarNullsLast(a.row[t.field], b.row[t.field], t.order);
          return cmp !== 0 ? cmp : a.idx - b.idx;
        });
      } else if (t.type === "top_k") {
        working.sort((a, b) => {
          const cmp = compareScalarNullsLast(a.row[t.field], b.row[t.field], t.order);
          return cmp !== 0 ? cmp : a.idx - b.idx;
        });
        kLimit = t.k;
      }
    }

    const orderField = `__agora_order_${nodeId}`;
    const rankMap = new Map<number, number>();
    working.forEach((item, rankIdx) => {
      rankMap.set(item.idx, rankIdx + 1);
    });
    preparedRows.forEach((row, idx) => {
      row[orderField] = rankMap.get(idx) ?? null;
    });
    leafOrderFields.set(nodeId, {
      sortOrderField: orderField,
      ...(kLimit !== undefined ? { topKField: orderField, k: kLimit } : {}),
    });
  }

  // 8. Build selection bindings (compiler-generated verified param/store names).
  const selectionBindings: CompiledSelectionBinding[] = (v2Spec.selections ?? []).map(
    (sel: ChartSpecV2_selection) => {
      const paramName = `sel_${sel.selection_id}`;
      return {
        selectionId: sel.selection_id,
        groupId: sel.group_id,
        paramName,
        storeName: `${paramName}_store`,
        tupleFieldsSignal: `${paramName}_tuple_fields`,
        type: sel.type,
        fields: [...sel.fields],
        encodings: sel.encodings ? [...sel.encodings] : undefined,
        resolve: sel.resolve,
      };
    },
  );

  // Attach each selection param to the first leaf that encodes its field(s)
  // so multi-view compositions (layer/concat) have one unambiguous selection owner.
  const attachedSelections = new Set<string>();

  function selectionParamsForLeaf(leaf: ChartSpecV2_leaf): Array<Record<string, unknown>> {
    const encodedFieldSet = new Set(Object.values(leaf.encodings ?? {}).map((e) => e.field));
    const params: Array<Record<string, unknown>> = [];
    for (const binding of selectionBindings) {
      if (attachedSelections.has(binding.selectionId)) continue;
      if (!binding.fields.every((f) => encodedFieldSet.has(f))) continue;
      attachedSelections.add(binding.selectionId);
      const selectSpec: Record<string, unknown> = {
        type: binding.type,
        resolve: binding.resolve,
      };
      if (binding.type === "interval") {
        if (binding.encodings && binding.encodings.length > 0) {
          selectSpec.encodings = binding.encodings;
        } else {
          selectSpec.encodings = ["x"];
        }
      } else {
        selectSpec.fields = binding.fields;
      }
      params.push({
        name: binding.paramName,
        select: selectSpec,
      });
    }
    return params;
  }

  function buildLeafTransformsForVl(nodeId: string): Array<Record<string, unknown>> {
    const transforms = leafTransformsMap.get(nodeId) ?? [];
    const vlTransforms: Array<Record<string, unknown>> = [];
    for (const t of transforms) {
      if (t.type === "filter") {
        vlTransforms.push({ filter: filterToVegaPredicate(t) });
      }
    }
    const orderInfo = leafOrderFields.get(nodeId);
    if (orderInfo?.topKField && orderInfo.k !== undefined) {
      vlTransforms.push({
        filter: { field: orderInfo.topKField, range: [1, orderInfo.k] },
      });
    }
    return vlTransforms;
  }

  function compileLeaf(
    leaf: ChartSpecV2_leaf,
    leafWidth: number,
    leafHeight: number,
  ): Record<string, unknown> {
    const vlTransforms = buildLeafTransformsForVl(leaf.node_id);
    const params = selectionParamsForLeaf(leaf);
    const orderInfo = leafOrderFields.get(leaf.node_id);

    if (leaf.kind === "candlestick") {
      const timeEnc = leaf.encodings.time ?? leaf.encodings.x;
      const openEnc = leaf.encodings.open;
      const highEnc = leaf.encodings.high;
      const lowEnc = leaf.encodings.low;
      const closeEnc = leaf.encodings.close;
      const xBase = buildEncodingChannel("x", timeEnc, leaf.options);
      const yScale = { zero: false };
      return {
        width: leafWidth,
        height: leafHeight,
        ...(vlTransforms.length > 0 ? { transform: vlTransforms } : {}),
        layer: [
          {
            ...(params.length > 0 ? { params } : {}),
            mark: { type: "rule", color: "#9aa5b8" },
            encoding: {
              x: xBase,
              y: { field: lowEnc.field, type: "quantitative", scale: yScale, title: closeEnc.title ?? "Price" },
              y2: { field: highEnc.field },
            },
          },
          {
            mark: { type: "bar", size: 6, color: "#e8b750", tooltip: { content: "data" } },
            encoding: {
              x: xBase,
              y: { field: openEnc.field, type: "quantitative", scale: yScale, stack: null },
              y2: { field: closeEnc.field },
            },
          },
        ],
      };
    }

    if (leaf.kind === "timeline") {
      const timeEnc = leaf.encodings.time ?? leaf.encodings.x;
      const encoding: Record<string, unknown> = {
        x: buildEncodingChannel("x", timeEnc, leaf.options),
      };
      if (leaf.encodings.y) {
        encoding.y = buildEncodingChannel("y", leaf.encodings.y, leaf.options);
      }
      if (leaf.encodings.color) {
        encoding.color = buildEncodingChannel("color", leaf.encodings.color, leaf.options);
      }
      return {
        width: leafWidth,
        height: leafHeight,
        ...(vlTransforms.length > 0 ? { transform: vlTransforms } : {}),
        ...(params.length > 0 ? { params } : {}),
        mark: { type: "tick", color: "#e8b750", thickness: 2, size: 14, tooltip: { content: "data" } },
        encoding,
      };
    }

    const markByKind: Record<string, Record<string, unknown>> = {
      line: { type: "line", color: "#e8b750", strokeWidth: 2, tooltip: { content: "data" } },
      area: { type: "area", color: "#e8b750", opacity: 0.22, line: { color: "#e8b750", strokeWidth: 2 }, tooltip: { content: "data" } },
      bar: { type: "bar", color: "#e8b750", tooltip: { content: "data" } },
      stacked_bar: { type: "bar", color: "#e8b750", tooltip: { content: "data" } },
      heatmap: { type: "rect", tooltip: { content: "data" } },
      scatter: { type: "point", filled: true, color: "#e8b750", tooltip: { content: "data" } },
    };

    const encoding: Record<string, unknown> = {};
    for (const [channel, enc] of Object.entries(leaf.encodings ?? {})) {
      if (channel === "time") {
        encoding.x = buildEncodingChannel("x", enc, leaf.options);
      } else if (channel === "value") {
        encoding.y = buildEncodingChannel("y", enc, leaf.options);
      } else if (
        channel === "x" ||
        channel === "y" ||
        channel === "color" ||
        channel === "size" ||
        channel === "shape" ||
        channel === "opacity"
      ) {
        encoding[channel] = buildEncodingChannel(channel, enc, leaf.options);
      }
    }

    // Apply stacking only when explicitly requested via stacked_bar or closed options.stacked;
    // otherwise disable Vega-Lite's implicit bar/area stack transform (SD_FREEZE_VEGA_LITE §3.1).
    if ((leaf.kind === "stacked_bar" || leaf.options?.stacked === true) && isPlainRecord(encoding.y)) {
      encoding.y = { ...encoding.y, stack: "zero" };
    } else if ((leaf.kind === "bar" || leaf.kind === "area") && isPlainRecord(encoding.y)) {
      encoding.y = { ...encoding.y, stack: null };
    }

    // Preserve nulls-last deterministic sort order when sort/top_k is present.
    if (orderInfo?.sortOrderField) {
      if (isPlainRecord(encoding.x) && (encoding.x.type === "nominal" || encoding.x.type === "ordinal")) {
        encoding.x = { ...encoding.x, sort: { field: orderInfo.sortOrderField, order: "ascending" } };
      } else if (leaf.kind === "line" || leaf.kind === "area") {
        encoding.order = { field: orderInfo.sortOrderField, type: "quantitative" };
      }
    }

    return {
      width: leafWidth,
      height: leafHeight,
      ...(vlTransforms.length > 0 ? { transform: vlTransforms } : {}),
      ...(params.length > 0 ? { params } : {}),
      mark: markByKind[leaf.kind],
      encoding,
    };
  }

  const totalWidth = Math.max(160, Math.round(width ?? 520));
  const totalHeight = Math.max(120, Math.round(height ?? 260));

  function compileNode(
    node: ChartSpecV2_chart_node,
    availWidth: number,
    availHeight: number,
  ): Record<string, unknown> {
    if (node.node_type === "leaf") {
      return compileLeaf(node, availWidth, availHeight);
    }
    if (node.node_type === "layer") {
      return {
        width: availWidth,
        height: availHeight,
        layer: node.children.map((child) => compileNode(child, availWidth, availHeight)),
      };
    }
    if (node.node_type === "facet") {
      const subHeight = Math.max(80, Math.round(availHeight / 2));
      return {
        facet: {
          field: node.facet.field,
          type: node.facet.type,
        },
        spec: compileNode(node.child, Math.max(120, Math.round(availWidth / 2)), subHeight),
      };
    }
    // concat
    const count = Math.max(node.children.length, 1);
    if (node.direction === "horizontal") {
      const childW = Math.max(120, Math.floor((availWidth - (count - 1) * 16) / count));
      return {
        hconcat: node.children.map((child) => compileNode(child, childW, availHeight)),
      };
    }
    const childH = Math.max(80, Math.floor((availHeight - (count - 1) * 18) / count));
    return {
      vconcat: node.children.map((child) => compileNode(child, availWidth, childH)),
    };
  }

  const compiledRoot = compileNode(v2Spec.chart, totalWidth, totalHeight);
  const supportsFitAutosize =
    v2Spec.chart.node_type === "leaf" || v2Spec.chart.node_type === "layer";
  const vegaLiteSpec = {
    $schema: "https://vega.github.io/schema/vega-lite/v6.json",
    background: "transparent",
    ...(supportsFitAutosize ? { autosize: { type: "fit", contains: "padding" } } : {}),
    config: {
      axis: {
        domainColor: "#2a2e38",
        gridColor: "#2a2e38",
        gridDash: [3, 3],
        labelColor: "#8c96a6",
        tickColor: "#2a2e38",
        titleColor: "#c4ccda",
        labelFontSize: 11,
      },
      legend: {
        labelColor: "#c4ccda",
        titleColor: "#8c96a6",
      },
      view: {
        stroke: "transparent",
      },
    },
    data: { name: HOST_DATASET_NAME },
    ...compiledRoot,
  } as unknown as TopLevelSpec;

  return {
    ok: true,
    vegaLiteSpec,
    preparedRows,
    allowedTooltipFields,
    temporalFields,
    selections: selectionBindings,
    stats: {
      rowCount: rows.length,
      leafCount,
      maxDepth,
      facetCells: maxFacetCells,
      projectedMarks,
    },
  };
}
