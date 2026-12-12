/**
 * In-app WidgetDataResolver over TradingDataService.query_widget_data_v2
 * (POST /bff/agora/trading-data/query). Sends canonical Data V2 commands
 * (`request_version: "2.0"`, `data_source_id`, closed `query`, pinned
 * `registry_version` + `registry_checksum`, and Factor `evaluator_semantics_version`).
 * Fails closed on missing Registry entry, unsupported/mismatched Registry pins,
 * and unapproved data sources. Result states follow SD_FREEZE_DATA_FACTOR §2.4:
 * BE ok→ok, degraded→stale, denied or {FORBIDDEN,TENANT_MISMATCH,DATASET_NOT_ENTITLED}→denied,
 * unavailable+{DATA_MISSING,FILTERED_CUTOFF}→empty, every other unavailable reason→unavailable.
 */
import { queryTradingData } from "@/lib/bff-v1/agora/tradingRoom";
import type {
  TradingDataQueryRequestV2,
  TradingDataQueryResponseV2,
} from "@/lib/bff-v1/agora/tradingRoomTypes";
import {
  loadWidgetRegistry,
  resolveWidgetRegistryPin,
  type WidgetRegistryLoadFailure,
  type WidgetRegistryLoadSuccess,
  type WidgetRegistryPinFailure,
} from "./registry";

export const DATA_V2_REQUEST_VERSION = "2.0" as const;
export const FACTOR_EVALUATOR_SEMANTICS_VERSION = "factor_rule_eval.v2" as const;

export type WidgetDataState = "ok" | "empty" | "stale" | "denied" | "unavailable" | "loading";

export interface WidgetDataResult {
  state: WidgetDataState;
  rows: Record<string, unknown>[];
  asOf?: string;
  reason?: string;
}

export interface WidgetDataScope {
  tenantId: string | null;
  userId: string | null;
  /** Entitlement scope (e.g. workspace / role grant); part of the cache key. */
  entitlementKey: string;
  /** Record-pinned widget registry version (e.g. "widget_registry.v1" | "widget_registry.v2" | "widget_registry.v3"). Never "latest". */
  registryVersion: string;
  /** Optional record-pinned registry checksum (`sha256:<64-hex>`). Verified when provided; resolved from pinned manifest otherwise. */
  registryChecksum?: string | null;
}

export type WidgetDataQuery = (
  request: TradingDataQueryRequestV2,
  options: { signal?: AbortSignal },
) => Promise<TradingDataQueryResponseV2>;

export interface WidgetDataRequest {
  widgetType: string;
  strategyId?: string | null;
  cutoff?: string | null;
  /**
   * Widget query parameters shaped into canonical Data V2 `query`
   * (`TradingSourceQueryV2` or `FactorSeriesQueryV2`).
   */
  params?: Record<string, unknown>;
  /**
   * Widget `data_source_id` validated against the pinned Registry entry's
   * `allowed_data_sources` and sent verbatim on the Data V2 wire request.
   */
  dataSource?: string | null;
}

export const LOADING_RESULT: WidgetDataResult = { state: "loading", rows: [] };

const ROW_COLLECTIONS = [
  "funnel",
  "events",
  "candidates",
  "evidence_refs",
  "points",
  "records",
  "positions",
  "risk_metrics",
  "risk",
  "metrics",
] as const;

const FACTOR_QUERY_KEYS = [
  "rule_ref",
  "rule_digest",
  "evaluator_semantics_version",
  "dataset_ref",
  "instrument",
  "frequency",
  "window",
] as const;

const SINGLE_RECORD_RISK_WIDGET_TYPES = new Set([
  "risk_metrics",
  "risk_invalidation_panel",
]);

function isRow(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function resolveScopeRegistry(
  scope: WidgetDataScope,
): WidgetRegistryLoadSuccess | WidgetRegistryPinFailure {
  if (typeof scope.registryChecksum === "string" && scope.registryChecksum.trim().length > 0) {
    return resolveWidgetRegistryPin(scope.registryVersion, scope.registryChecksum.trim());
  }
  const loaded = loadWidgetRegistry(scope.registryVersion);
  if (!loaded.ok) {
    const failure = loaded as WidgetRegistryLoadFailure;
    return {
      ok: false,
      state: failure.state,
      code: failure.code,
      requested_version: failure.requested_version,
      requested_checksum: "",
      supported_versions: failure.supported_versions,
      message: failure.message,
    };
  }
  return loaded as WidgetRegistryLoadSuccess;
}

/** Deterministic sorted-key JSON serialization for cache keys and React dependency arrays. */
export function serializeWidgetParams(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(serializeWidgetParams).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${serializeWidgetParams(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export const INVALID_REQUEST_REASON = "INVALID_REQUEST" as const;

/** Typed rejection raised when a caller-supplied query violates the closed Data V2 contract. */
export class InvalidWidgetQueryError extends Error {
  readonly code = INVALID_REQUEST_REASON;
  constructor(detail: string) {
    super(`${INVALID_REQUEST_REASON}: ${detail}`);
    this.name = "InvalidWidgetQueryError";
  }
}

const ORDINARY_QUERY_KEYS = new Set(["strategy_id", "limit"]);
const FACTOR_QUERY_KEY_SET: ReadonlySet<string> = new Set(FACTOR_QUERY_KEYS);

function isNonBlankString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/**
 * Build the closed canonical Data V2 `query` payload for `POST /bff/agora/trading-data/query`.
 * Never strips, coerces or defaults caller-supplied values: any unsupported key or invalid
 * value throws `InvalidWidgetQueryError` (INVALID_REQUEST). Only omitted (`undefined`) values
 * permitted by the contract are defaulted:
 * - `agora.factor.series` / `factor_series`: `FactorSeriesQueryV2`; omitted
 *   `evaluator_semantics_version` defaults to `"factor_rule_eval.v2"`; never injects `strategy_id`.
 * - ordinary sources: `TradingSourceQueryV2` (`strategy_id`, `limit`); omitted `strategy_id`
 *   falls back to the request-level `strategyId`.
 */
export function buildWidgetQueryParams(
  req: WidgetDataRequest,
  dataSourceId?: string,
): Record<string, unknown> {
  const isFactor =
    dataSourceId === "agora.factor.series" || req.widgetType === "factor_series";
  const rawParams = req.params === undefined ? {} : req.params;
  if (!isRow(rawParams)) throw new InvalidWidgetQueryError("params must be an object");
  const allowed = isFactor ? FACTOR_QUERY_KEY_SET : ORDINARY_QUERY_KEYS;
  // Validate the original own keys (incl. JSON-parsed "__proto__") before copying anything.
  for (const key of Object.keys(rawParams)) {
    if (rawParams[key] !== undefined && !allowed.has(key)) {
      throw new InvalidWidgetQueryError(`unsupported query field ${key}`);
    }
  }
  const raw: Record<string, unknown> = {};
  for (const key of Object.keys(rawParams)) {
    if (rawParams[key] !== undefined) raw[key] = rawParams[key];
  }
  if (req.cutoff != null && !isNonBlankString(req.cutoff)) {
    throw new InvalidWidgetQueryError("cutoff must be a non-blank string");
  }

  if (isFactor) {
    const query: Record<string, unknown> = { ...raw };
    if (query.evaluator_semantics_version === undefined) {
      query.evaluator_semantics_version = FACTOR_EVALUATOR_SEMANTICS_VERSION;
    } else if (!isNonBlankString(query.evaluator_semantics_version)) {
      throw new InvalidWidgetQueryError("evaluator_semantics_version must be a non-blank string");
    }
    return query;
  }

  const query: Record<string, unknown> = {};
  if (raw.strategy_id !== undefined) {
    if (!isNonBlankString(raw.strategy_id)) {
      throw new InvalidWidgetQueryError("strategy_id must be a non-blank string");
    }
    query.strategy_id = raw.strategy_id;
  } else if (req.strategyId != null) {
    if (!isNonBlankString(req.strategyId)) {
      throw new InvalidWidgetQueryError("strategyId must be a non-blank string");
    }
    query.strategy_id = req.strategyId;
  }
  if (raw.limit !== undefined) {
    if (
      typeof raw.limit !== "number" ||
      !Number.isInteger(raw.limit) ||
      raw.limit < 1 ||
      raw.limit > 10_000
    ) {
      throw new InvalidWidgetQueryError("limit must be an integer between 1 and 10000");
    }
    query.limit = raw.limit;
  }
  return query;
}

/**
 * Pull rows from BE adapter payloads verbatim:
 * - canonical array collections (`funnel`, `events`, `candidates`, `evidence_refs`, `points`, `records`, `positions`, `risk_metrics`, `risk`, `metrics`)
 * - fallback `funnel_stages` map -> `{ status, count }` aligned to Registry `candidate_funnel` `required_fields`
 * - single-record risk payloads (`{ risk_metrics: {...} }`, `{ risk: {...} }`, or flat `risk_metrics` dict)
 */
export function rowsFromWidgetData(
  data: Record<string, unknown>,
  widgetType?: string,
): Record<string, unknown>[] | null {
  for (const key of ROW_COLLECTIONS) {
    const v = data[key];
    if (Array.isArray(v)) return v.filter(isRow);
  }
  const funnel = data.funnel_stages;
  if (isRow(funnel)) {
    return Object.entries(funnel).map(([status, count]) => ({ status, count }));
  }
  if (isRow(data.risk_metrics)) {
    return Object.keys(data.risk_metrics).length > 0 ? [data.risk_metrics] : [];
  }
  if (isRow(data.risk)) {
    return Object.keys(data.risk).length > 0 ? [data.risk] : [];
  }
  if (widgetType && SINGLE_RECORD_RISK_WIDGET_TYPES.has(widgetType) && isRow(data)) {
    return Object.keys(data).length > 0 ? [data] : [];
  }
  return null;
}

export function mapWidgetResponse(response: TradingDataQueryResponseV2): WidgetDataResult {
  const reason = response.unavailable_reason ?? undefined;
  if (response.status === "denied") {
    return { state: "denied", rows: [], reason: reason ?? "FORBIDDEN" };
  }
  if (response.status === "unavailable") {
    if (
      reason === "TENANT_MISMATCH" ||
      reason === "FORBIDDEN" ||
      reason === "DATASET_NOT_ENTITLED"
    ) {
      return { state: "denied", rows: [], reason };
    }
    if (reason === "DATA_MISSING" || reason === "FILTERED_CUTOFF") {
      return { state: "empty", rows: [], asOf: response.as_of || undefined, reason };
    }
    return { state: "unavailable", rows: [], reason: reason ?? "SOURCE_UNAVAILABLE" };
  }
  const rows = rowsFromWidgetData(response.data, response.widget_type);
  if (!rows) return { state: "unavailable", rows: [], reason: "INVALID_RESPONSE" };
  const asOf = response.as_of || undefined;
  if (response.status === "degraded") return { state: "stale", rows, asOf, reason: reason ?? "STALE_DATA" };
  // ok with no rows does not prove a wired source (SD §1 gap 3): report empty.
  if (rows.length === 0) return { state: "empty", rows, asOf, reason: "DATA_MISSING" };
  return { state: "ok", rows, asOf };
}

export class WidgetDataResolver {
  private readonly cache = new Map<string, WidgetDataResult>();
  private readonly query: WidgetDataQuery;
  private identityKey: string | null = null;

  constructor(query: WidgetDataQuery = queryTradingData) {
    this.query = query;
  }

  private resolveEffectiveDataSource(scope: WidgetDataScope, req: WidgetDataRequest): string {
    if (req.dataSource != null) {
      if (typeof req.dataSource !== "string" || req.dataSource.length === 0 || req.dataSource !== req.dataSource.trim()) {
        throw new InvalidWidgetQueryError("dataSource must be an exact non-blank string");
      }
      return req.dataSource;
    }
    const loaded = resolveScopeRegistry(scope);
    if (!loaded.ok) return "";
    const okLoaded = loaded as WidgetRegistryLoadSuccess;
    const entry = okLoaded.entriesByType.get(req.widgetType);
    return entry?.allowed_data_sources[0] ?? "";
  }

  cacheKey(scope: WidgetDataScope, req: WidgetDataRequest): string {
    const loaded = resolveScopeRegistry(scope);
    const effectiveChecksum = loaded.ok
      ? (loaded as WidgetRegistryLoadSuccess).checksum
      : (scope.registryChecksum ?? "");
    const effectiveDataSource = this.resolveEffectiveDataSource(scope, req);
    return [
      scope.tenantId ?? "",
      scope.userId ?? "",
      scope.entitlementKey,
      scope.registryVersion,
      effectiveChecksum,
      req.widgetType,
      effectiveDataSource,
      req.cutoff ?? "",
      serializeWidgetParams(buildWidgetQueryParams(req, effectiveDataSource)),
    ].join("\u0000");
  }

  /** Clear everything when identity/entitlement changes from the last-seen scope. */
  private syncIdentity(scope: WidgetDataScope): void {
    const id = [scope.tenantId ?? "", scope.userId ?? "", scope.entitlementKey].join("\u0000");
    if (this.identityKey !== null && this.identityKey !== id) this.cache.clear();
    this.identityKey = id;
  }

  peek(scope: WidgetDataScope, req: WidgetDataRequest): WidgetDataResult | undefined {
    this.syncIdentity(scope);
    try {
      return this.cache.get(this.cacheKey(scope, req));
    } catch (err) {
      if (err instanceof InvalidWidgetQueryError) return undefined;
      throw err;
    }
  }

  /** Drop all cached rows (tenant switch, logout, denied/entitlement loss). */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Resolve widget data via canonical Data V2. Rejects with AbortError when `signal`
   * aborts so the caller discards the result; aborted calls never populate the cache.
   */
  async resolve(
    scope: WidgetDataScope,
    req: WidgetDataRequest,
    signal?: AbortSignal,
  ): Promise<WidgetDataResult> {
    this.syncIdentity(scope);
    let key: string;
    try {
      key = this.cacheKey(scope, req);
    } catch (err) {
      // Invalid query: reject before any cache lookup or transport; never alias a valid entry.
      if (err instanceof InvalidWidgetQueryError) {
        return { state: "unavailable", rows: [], reason: err.code };
      }
      throw err;
    }
    const idAtStart = this.identityKey;
    if (!scope.tenantId || !scope.userId) {
      this.clear();
      return { state: "denied", rows: [], reason: "FORBIDDEN" };
    }
    // Fail closed on unsupported/non-pinned registry version or checksum mismatch.
    const loadedRegistryResult = resolveScopeRegistry(scope);
    if (!loadedRegistryResult.ok) {
      const failure = loadedRegistryResult as WidgetRegistryPinFailure;
      this.cache.delete(key);
      return { state: "unavailable", rows: [], reason: failure.code };
    }
    const loadedRegistry = loadedRegistryResult as WidgetRegistryLoadSuccess;
    // Fail closed on missing or inactive Registry entry (never issue unverified queries).
    const entry = loadedRegistry.entriesByType.get(req.widgetType);
    if (!entry) {
      this.cache.delete(key);
      return { state: "unavailable", rows: [], reason: "UNKNOWN_WIDGET_TYPE" };
    }
    if (entry.status !== "active") {
      this.cache.delete(key);
      return { state: "unavailable", rows: [], reason: "INACTIVE_WIDGET_TYPE" };
    }
    // Preserve explicit data_source_id verbatim (e.g. agora.candidate.members vs agora.candidate.score_components).
    // (already validated by cacheKey above; never trimmed or defaulted when explicit)
    const explicitDataSource = req.dataSource ?? null;
    const dataSourceId = explicitDataSource ?? entry.allowed_data_sources[0] ?? "";
    if (!dataSourceId || !entry.allowed_data_sources.includes(dataSourceId)) {
      this.cache.delete(key);
      return { state: "unavailable", rows: [], reason: "UNAPPROVED_DATA_SOURCE" };
    }

    const queryPayload = buildWidgetQueryParams(req, dataSourceId);
    const wireRequest: TradingDataQueryRequestV2 = {
      request_version: DATA_V2_REQUEST_VERSION,
      widget_type: req.widgetType,
      data_source_id: dataSourceId,
      query: queryPayload as TradingDataQueryRequestV2["query"],
      registry_version: loadedRegistry.version,
      registry_checksum: loadedRegistry.checksum,
      ...(req.cutoff ? { cutoff: req.cutoff } : {}),
    };

    let response: TradingDataQueryResponseV2;
    try {
      response = await this.query(wireRequest, { signal });
    } catch (err) {
      if (signal?.aborted || (err as { name?: string })?.name === "AbortError") throw err;
      this.cache.delete(key);
      return { state: "unavailable", rows: [], reason: "TRANSPORT_ERROR" };
    }
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const result = mapWidgetResponse(response);
    // Identity changed while in flight: never let a stale response touch the cache.
    if (this.identityKey !== idAtStart) return result;
    if (result.state === "denied") {
      // Access loss: purge every cached row, never serve prior data.
      this.clear();
    } else if (result.state === "unavailable") {
      this.cache.delete(key);
    } else {
      this.cache.set(key, result);
    }
    return result;
  }
}

export const widgetDataResolver = new WidgetDataResolver();
