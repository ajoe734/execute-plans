import { bffFetch, detectMode, detectBaseUrl } from "./client";
import { buildHeaders } from "./headers";
import { bffSessionFetch } from "@/lib/auth/sessionExpiry";

export type JourneyReadState = "formal" | "partial" | "degraded" | "unavailable";
export type JourneyEnvironment = "paper" | "canary" | "live";

export interface JourneyMeta {
  snapshot_at: string;
  read_state: JourneyReadState;
  warnings?: string[];
  freshness: { materializer_revision: number; rebuild_status?: string; source_watermarks?: Record<string, string> };
}

export type JourneyFlags = Record<string, boolean>;
export type JourneyReconciliationClassification =
  | "accounting_variance"
  | "runtime_health"
  | "broker_unavailable"
  | "unverified_evidence";

export interface JourneyDiscrepancy {
  check: string;
  status?: string;
  expected?: unknown;
  actual?: unknown;
  difference?: number | null;
  delta?: number | null;
  broker_order_id?: string | null;
  [key: string]: unknown;
}

export type JourneyOutcomeKind = "normal" | "no_trade" | "rejected" | "reconciliation_deferred" | "variance" | "open";
/** Optional structured detail for `outcome.kind === "no_trade"` with `reason_code === "already_at_target"`. */
export interface JourneyAtTargetReasonDetail {
  target_notional?: number | null;
  existing_same_direction_exposure?: number | null;
  existing_same_direction_weight?: number | null;
  also_zero_caps?: string[] | null;
  requested_quantity?: number | null;
  [key: string]: unknown;
}
export interface JourneyOutcome {
  kind: JourneyOutcomeKind;
  reason_code?: string | null;
  /** Rejection: `{required, available, limit, holding_quantity, requested_quantity}` with units defined by reason_code (weights, multiples, shares or amounts). No-trade `already_at_target`: optional `JourneyAtTargetReasonDetail`. Reconciliation: per-check records. */
  reason_detail?: Record<string, unknown> | Array<Record<string, unknown>> | null;
  rejected_stage?: string | null;
  expression_reason_code?: string | null;
  submitted_to_broker?: boolean | null;
  order_status?: string | null;
  source_event_id?: string | null;
  missing_evidence?: string[] | null;
  classification?: JourneyReconciliationClassification | null;
  accounting_variance?: boolean | null;
  comparison_completed?: boolean | null;
  discrepancies?: JourneyDiscrepancy[] | null;
  unverified_reason_code?: string | null;
}

export interface JourneyStage {
  status?: string;
  updated_at?: string;
  owner?: string;
  block_reason?: string;
  reason_code?: string | null;
  reason_detail?: JourneyOutcome["reason_detail"];
  expression_reason_code?: string | null;
  submitted_to_broker?: boolean | null;
  order_status?: string | null;
  source_event_id?: string | null;
  missing_evidence?: string[] | null;
  classification?: JourneyReconciliationClassification | null;
  accounting_variance?: boolean | null;
  comparison_completed?: boolean | null;
  discrepancies?: JourneyDiscrepancy[] | null;
  unverified_reason_code?: string | null;
  [key: string]: unknown;
}
/** A link for the operator, never an action: governed actions stay on the actions route. */
export interface JourneyNextStep { action_needed: string; href: string }

/** Read-only submission resize explanation; quantities may be absent in source evidence. */
export interface JourneyQuantityAdjustment {
  requested_quantity: number | null;
  adjusted_quantity: number | null;
  reason_code: string;
}

export interface JourneyRow {
  journey_id: string;
  tenant_id?: string | null;
  environment: JourneyEnvironment;
  status: string;
  current_stage: string;
  severity: string;
  persona_id?: string | null;
  persona_name?: string | null;
  persona_is_probe?: boolean;
  strategy_id?: string | null;
  strategy_version?: string | null;
  artifact_id?: string | null;
  capital_pool_id?: string | null;
  runtime_id?: string | null;
  symbol?: string | null;
  side?: string | null;
  quantity?: number | null;
  price?: number | null;
  filled_quantity?: number | null;
  quantity_adjustment?: JourneyQuantityAdjustment | null;
  outcome?: JourneyOutcome | null;
  next_step?: JourneyNextStep | null;
  decision_id?: string | null;
  order_id?: string | null;
  broker_order_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  flags?: JourneyFlags;
  completeness?: { missing_stages?: string[]; [key: string]: unknown };
  read_state?: JourneyReadState;
  revision?: number;
}

export interface JourneyDetail extends JourneyRow {
  stages?: Record<string, JourneyStage>;
  stage_events?: Record<string, JourneyTimelineEvent>;
  diagnostics?: Array<Record<string, unknown>> | Record<string, unknown>;
  identifiers?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface JourneyListEnvelope {
  data: { items: JourneyRow[] };
  page_info: { total: number; page_size: number; next_page_token?: string | null };
  meta: JourneyMeta;
}

export interface JourneyTimelineEvent {
  event_id: string;
  source_event_id?: string | null;
  stage?: string;
  rejected_stage?: string | null;
  event_type?: string;
  stage_status?: string;
  status?: string;
  occurred_at?: string;
  recorded_at?: string;
  source?: string;
  reason_code?: string | null;
  reason_detail?: JourneyOutcome["reason_detail"];
  expression_reason_code?: string | null;
  submitted_to_broker?: boolean | null;
  order_status?: string | null;
  missing_evidence?: string[] | null;
  classification?: JourneyReconciliationClassification | null;
  accounting_variance?: boolean | null;
  comparison_completed?: boolean | null;
  discrepancies?: JourneyDiscrepancy[] | null;
  unverified_reason_code?: string | null;
  [key: string]: unknown;
}

export interface JourneyTimelineEnvelope extends Omit<JourneyListEnvelope, "data"> {
  data: { items: JourneyTimelineEvent[] };
}

export interface JourneyDetailEnvelope<T = JourneyDetail> { data: T; meta: JourneyMeta }
export interface JourneyResolveData { ambiguous: boolean; journey_ids: string[]; candidates?: Array<{ identifier_type: string; identifier: string; journey_ids: string[]; match_count: number }> }

export const listTradeJourneys = (query: Record<string, string | number | undefined>, signal?: AbortSignal) =>
  bffFetch<JourneyListEnvelope>({ method: "GET", path: "/bff/management/trade-journeys", query, signal });

export const getTradeJourney = (journeyId: string, query: Record<string, string | undefined>, signal?: AbortSignal) =>
  bffFetch<JourneyDetailEnvelope>({ method: "GET", path: `/bff/management/trade-journeys/${encodeURIComponent(journeyId)}`, query, signal });

export const getTradeJourneyTimeline = (journeyId: string, query: Record<string, string | number | undefined>, signal?: AbortSignal) =>
  bffFetch<JourneyTimelineEnvelope>({ method: "GET", path: `/bff/management/trade-journeys/${encodeURIComponent(journeyId)}/timeline`, query, signal });

export const getTradeJourneyEvidence = (journeyId: string, query: Record<string, string | undefined>, signal?: AbortSignal) =>
  bffFetch<JourneyDetailEnvelope<Record<string, unknown>>>({ method: "GET", path: `/bff/management/trade-journeys/${encodeURIComponent(journeyId)}/evidence`, query, signal });

export const resolveTradeJourney = (query: { q: string; tenant_id: string; environment: string }, signal?: AbortSignal) =>
  bffFetch<JourneyDetailEnvelope<JourneyResolveData>>({ method: "GET", path: "/bff/management/trade-journeys/resolve", query, signal });

export type JourneyLiveState = "connecting" | "live" | "stale";
export interface JourneyLiveSubscription { close(): void }

export const JOURNEY_EVENTS_POLL_MS = 15_000;

interface SseFrame { id?: string; event?: string; data?: string }

/** Minimal text/event-stream frame parser (id/event/data lines only). */
function parseSseFrames(text: string): SseFrame[] {
  return text.split(/\n\n+/).map(block => {
    const frame: SseFrame = {};
    for (const line of block.split("\n")) {
      const match = /^(id|event|data):\s?(.*)$/.exec(line);
      if (!match) continue;
      if (match[1] === "data") frame.data = frame.data === undefined ? match[2] : `${frame.data}\n${match[2]}`;
      else frame[match[1] as "id" | "event"] = match[2];
    }
    return frame;
  }).filter(frame => frame.id !== undefined || frame.event !== undefined || frame.data !== undefined);
}

export function subscribeTradeJourneys(
  query: { tenant_id: string; environment: string },
  handlers: { onInvalidate: () => void; onState: (state: JourneyLiveState) => void },
): JourneyLiveSubscription {
  // Mock mode has no live invalidation channel; report live so the seeded
  // dataset does not render a permanently-stale badge.
  const isMock = typeof detectMode === "function" ? detectMode() === "mock" : true;
  if (isMock) {
    handlers.onState("live");
    return { close() {} };
  }
  // The BFF cursor endpoint authenticates via the Authorization header, which
  // the browser EventSource API cannot send, and the server closes the stream
  // after one revision frame by design — so poll it with an authenticated
  // fetch instead of EventSource (which also skipped VITE_BFF_BASE_URL).
  let closed = false;
  let highestRevision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const params = new URLSearchParams(query);
  const poll = async () => {
    if (closed) return;
    try {
      const headers = buildHeaders({ method: "GET", extra: { Accept: "text/event-stream", ...(highestRevision ? { "Last-Event-ID": String(highestRevision) } : {}) } });
      const res = await bffSessionFetch(`${detectBaseUrl()}/bff/management/trade-journeys/events?${params}`, { headers, credentials: "include" });
      if (res.status === 401) {
        closed = true;
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let invalidate = false;
      for (const frame of parseSseFrames(await res.text())) {
        if (frame.event !== "journeys_changed" && frame.event !== "snapshot_refetch_required") continue;
        const payload = JSON.parse(frame.data || "{}") as { revision?: number; gap?: boolean; snapshot_refetch?: boolean };
        const revision = Number(payload.revision ?? frame.id);
        if (!Number.isFinite(revision) || revision <= highestRevision) continue;
        highestRevision = revision;
        if (payload.snapshot_refetch || payload.gap) invalidate = true;
      }
      if (closed) return;
      handlers.onState("live");
      if (invalidate) handlers.onInvalidate();
    } catch {
      if (!closed) handlers.onState("stale");
    }
    if (!closed) timer = setTimeout(poll, JOURNEY_EVENTS_POLL_MS);
  };
  handlers.onState("connecting");
  void poll();
  return { close: () => { closed = true; if (timer) clearTimeout(timer); } };
}
