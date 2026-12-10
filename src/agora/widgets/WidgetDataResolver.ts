/**
 * In-app WidgetDataResolver over TradingDataService.query_widget_data
 * (POST /bff/agora/trading-data/query). Replaces the legacy getWidgetData
 * switch: no client-side row synthesis, no fabricated defaults. Result states
 * follow SD_FREEZE_DATA_FACTOR §2.4 (D1/D4): BE ok→ok, degraded→stale,
 * unavailable+{DATA_MISSING,FILTERED_CUTOFF}→empty, FORBIDDEN/TENANT_MISMATCH→
 * denied, every other unavailable reason→unavailable.
 */
import { queryTradingData } from "@/lib/bff-v1/agora/tradingRoom";
import type {
  TradingDataQueryRequest,
  TradingDataQueryResponse,
} from "@/lib/bff-v1/agora/types";
import { loadWidgetRegistry } from "./registry";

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
  /** Record-pinned widget registry version (e.g. "widget_registry.v1" | "widget_registry.v2"). Never "latest". */
  registryVersion: string;
}

export type WidgetDataQuery = (
  request: TradingDataQueryRequest,
  options: { signal?: AbortSignal },
) => Promise<TradingDataQueryResponse>;

export interface WidgetDataRequest {
  widgetType: string;
  strategyId?: string | null;
  cutoff?: string | null;
  /**
   * Full widget query parameters forwarded verbatim to `POST /bff/agora/trading-data/query`
   * `params` (including `factor_series` params such as `rule_ref`, `rule_digest`,
   * `dataset_ref`, `instrument`, `frequency`, and `window`).
   */
  params?: Record<string, unknown>;
  /**
   * Optional widget `data_source_id` validated against the pinned Registry entry's
   * `allowed_data_sources` before issuing a BFF query (SD_FREEZE_DATA_FACTOR D1).
   */
  dataSource?: string | null;
}

export const LOADING_RESULT: WidgetDataResult = { state: "loading", rows: [] };

const ROW_COLLECTIONS = [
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

const SINGLE_RECORD_RISK_WIDGET_TYPES = new Set([
  "risk_metrics",
  "risk_invalidation_panel",
]);

function isRow(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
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

/**
 * Build the wire `params` payload for `POST /bff/agora/trading-data/query`.
 * Preserves all caller-supplied widget params verbatim. For `factor_series`
 * (whose BE schema uses `extra="forbid"`), does not inject `strategy_id`.
 */
export function buildWidgetQueryParams(req: WidgetDataRequest): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  if (req.params) {
    for (const [key, value] of Object.entries(req.params)) {
      if (value !== undefined) params[key] = value;
    }
  }
  if (
    req.strategyId &&
    req.widgetType !== "factor_series" &&
    params.strategy_id === undefined
  ) {
    params.strategy_id = req.strategyId;
  }
  return params;
}

/**
 * Pull rows from BE adapter payloads verbatim:
 * - array collections (events, candidates, evidence_refs, points, records, positions, risk_metrics, risk, metrics)
 * - funnel_stages ({stage: count})
 * - single-record risk payloads ({risk_metrics: {...}}, {risk: {...}}, or flat risk_metrics adapter dict)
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
    return Object.entries(funnel).map(([stage, count]) => ({ stage, count }));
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

export function mapWidgetResponse(response: TradingDataQueryResponse): WidgetDataResult {
  const reason = response.unavailable_reason ?? undefined;
  if (response.status === "unavailable") {
    if (reason === "TENANT_MISMATCH" || reason === "FORBIDDEN") return { state: "denied", rows: [], reason };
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

  cacheKey(scope: WidgetDataScope, req: WidgetDataRequest): string {
    return [
      scope.tenantId ?? "",
      scope.userId ?? "",
      scope.entitlementKey,
      scope.registryVersion,
      req.widgetType,
      req.dataSource ?? "",
      req.cutoff ?? "",
      serializeWidgetParams(buildWidgetQueryParams(req)),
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
    return this.cache.get(this.cacheKey(scope, req));
  }

  /** Drop all cached rows (tenant switch, logout, denied/entitlement loss). */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Resolve widget data. Rejects with AbortError when `signal` aborts so the
   * caller discards the result; aborted calls never populate the cache.
   */
  async resolve(
    scope: WidgetDataScope,
    req: WidgetDataRequest,
    signal?: AbortSignal,
  ): Promise<WidgetDataResult> {
    this.syncIdentity(scope);
    const key = this.cacheKey(scope, req);
    const idAtStart = this.identityKey;
    if (!scope.tenantId || !scope.userId) {
      this.clear();
      return { state: "denied", rows: [], reason: "FORBIDDEN" };
    }
    // Fail closed on unsupported or non-pinned registry versions (never resolve "latest").
    const loadedRegistry = loadWidgetRegistry(scope.registryVersion);
    if (!loadedRegistry.ok) {
      this.cache.delete(key);
      return { state: "unavailable", rows: [], reason: "REGISTRY_VERSION_UNSUPPORTED" };
    }
    // SD_FREEZE_DATA_FACTOR D1: validate data_source_id against the pinned Registry entry before querying.
    if (req.dataSource) {
      const entry = loadedRegistry.entriesByType.get(req.widgetType);
      if (entry) {
        if (entry.status !== "active") {
          this.cache.delete(key);
          return { state: "unavailable", rows: [], reason: "INACTIVE_WIDGET_TYPE" };
        }
        if (!entry.allowed_data_sources.includes(req.dataSource)) {
          this.cache.delete(key);
          return { state: "unavailable", rows: [], reason: "UNAPPROVED_DATA_SOURCE" };
        }
      }
    }
    let response: TradingDataQueryResponse;
    try {
      response = await this.query(
        {
          tenant_id: scope.tenantId,
          user_id: scope.userId,
          widget_type: req.widgetType,
          ...(req.cutoff ? { cutoff: req.cutoff } : {}),
          params: buildWidgetQueryParams(req),
        },
        { signal },
      );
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
