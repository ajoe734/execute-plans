/**
 * In-app WidgetDataResolver over TradingDataService.query_widget_data
 * (POST /bff/agora/trading-data/query). Replaces the legacy getWidgetData
 * switch: no client-side row synthesis, no fabricated defaults. Every result
 * carries an explicit status (ok | empty | stale | denied | unavailable).
 */
import {
  queryTradingData,
  type TradingDataQueryRequest,
  type TradingDataQueryResponse,
  type TradingDataQueryStatus,
} from "@/lib/bff-v1/agora/tradingRoom";

export type WidgetDataState = TradingDataQueryStatus | "loading";

export interface WidgetDataResult {
  state: WidgetDataState;
  rows: Record<string, unknown>[];
  asOf?: string;
  reason?: string;
}

export interface WidgetDataScope {
  tenantId: string | null;
  /** Entitlement scope (e.g. workspace / role grant); part of the cache key. */
  entitlementKey: string;
  registryVersion: string;
}

export type WidgetDataQuery = (
  request: TradingDataQueryRequest,
  options: { signal?: AbortSignal },
) => Promise<TradingDataQueryResponse>;

export interface WidgetDataRequest {
  widgetId: string;
  widgetType: string;
  dataSource: string;
  params?: Record<string, unknown>;
}

export const LOADING_RESULT: WidgetDataResult = { state: "loading", rows: [] };

function stableParams(params?: Record<string, unknown>): string {
  if (!params) return "";
  return JSON.stringify(
    Object.keys(params)
      .sort()
      .map((k) => [k, params[k]]),
  );
}

export class WidgetDataResolver {
  private readonly cache = new Map<string, WidgetDataResult>();
  private readonly query: WidgetDataQuery;

  constructor(query: WidgetDataQuery = queryTradingData) {
    this.query = query;
  }

  cacheKey(scope: WidgetDataScope, req: WidgetDataRequest): string {
    return [
      scope.tenantId ?? "",
      scope.entitlementKey,
      scope.registryVersion,
      req.widgetId,
      req.widgetType,
      req.dataSource,
      stableParams(req.params),
    ].join("\u0000");
  }

  peek(scope: WidgetDataScope, req: WidgetDataRequest): WidgetDataResult | undefined {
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
    const key = this.cacheKey(scope, req);
    let response: TradingDataQueryResponse;
    try {
      response = await this.query(
        {
          widget_id: req.widgetId,
          widget_type: req.widgetType,
          data_source: req.dataSource,
          registry_version: scope.registryVersion,
          ...(req.params ? { params: req.params } : {}),
        },
        { signal },
      );
    } catch (err) {
      if (signal?.aborted || (err as { name?: string })?.name === "AbortError") throw err;
      const result: WidgetDataResult = {
        state: "unavailable",
        rows: [],
        reason: err instanceof Error ? err.message : "QUERY_FAILED",
      };
      this.cache.delete(key);
      return result;
    }
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const result: WidgetDataResult = {
      state: response.status,
      rows: response.status === "denied" || response.status === "unavailable" ? [] : response.rows,
      asOf: response.as_of,
      reason: response.reason,
    };
    if (response.status === "denied") {
      // Access loss: purge every cached row for this process, not just this key.
      this.clear();
    } else if (response.status === "ok" || response.status === "empty" || response.status === "stale") {
      this.cache.set(key, result);
    } else {
      this.cache.delete(key);
    }
    return result;
  }
}

export const widgetDataResolver = new WidgetDataResolver();
