/**
 * In-app WidgetDataResolver over TradingDataService.query_widget_data
 * (POST /bff/agora/trading-data/query). Replaces the legacy getWidgetData
 * switch: no client-side row synthesis, no fabricated defaults. Result states
 * follow SD_FREEZE_DATA_FACTOR §2.4 (D4): BE ok→ok, degraded→stale,
 * unavailable+{DATA_MISSING,FILTERED_CUTOFF}→empty, FORBIDDEN/TENANT_MISMATCH→
 * denied, every other unavailable reason→unavailable.
 */
import {
  queryTradingData,
  type TradingDataQueryRequest,
  type TradingDataQueryResponse,
} from "@/lib/bff-v1/agora/tradingRoom";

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
}

export const LOADING_RESULT: WidgetDataResult = { state: "loading", rows: [] };

const ROW_COLLECTIONS = ["events", "candidates", "evidence_refs", "points", "records"] as const;

function isRow(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

/** Pull rows from BE adapter payloads verbatim; funnel_stages is {stage:count}. */
export function rowsFromWidgetData(data: Record<string, unknown>): Record<string, unknown>[] | null {
  for (const key of ROW_COLLECTIONS) {
    const v = data[key];
    if (Array.isArray(v)) return v.filter(isRow);
  }
  const funnel = data.funnel_stages;
  if (isRow(funnel)) {
    return Object.entries(funnel).map(([stage, count]) => ({ stage, count }));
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
  const rows = rowsFromWidgetData(response.data);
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
      req.strategyId ?? "",
      req.cutoff ?? "",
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
    let response: TradingDataQueryResponse;
    try {
      response = await this.query(
        {
          tenant_id: scope.tenantId,
          user_id: scope.userId,
          widget_type: req.widgetType,
          ...(req.cutoff ? { cutoff: req.cutoff } : {}),
          params: req.strategyId ? { strategy_id: req.strategyId } : {},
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
