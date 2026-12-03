import { bffFetch } from "../client";

export type PaperHandoffAction = "enter" | "add" | "reduce" | "exit";

export interface PaperHandoffActionProposal {
  action: PaperHandoffAction;
  symbol: string;
  direction?: string;
  quantity: number;
  limit_price?: number;
}

export interface TradingIntentHandoff {
  handoff_id: string;
  requested_stage: string;
  state: string;
  [key: string]: unknown;
}

export interface TradingIntentDetail {
  status: string;
  lifecycle_state: string;
  allowedActions: { submit_handoff: boolean; withdraw: boolean };
  data: {
    intent_id: string;
    strategy_id?: string;
    strategy_spec_registry_id?: string;
    [key: string]: unknown;
  };
  handoffs: TradingIntentHandoff[];
}

/**
 * A paper fill reported by the paper execution owner for this intent.
 * Read-only evidence; never an actual broker fill and never an order action.
 */
export interface TradingIntentPaperFill {
  fill_id: string;
  symbol: string | null;
  side: string | null;
  quantity: number | null;
  price: number | null;
  filled_at: string | null;
  handoff_id: string | null;
}

export type TradingIntentProgressStep = "created" | "submitted" | "accepted" | "paper_running" | "paper_filled";

export interface TradingIntentProgress {
  /** Ordered steps with whether each has been reached. */
  steps: Array<{ step: TradingIntentProgressStep; reached: boolean }>;
  /** Terminal state that stops progress (withdrawn/rejected), if any. */
  terminal: "withdrawn" | "rejected" | null;
  paperFills: TradingIntentPaperFill[];
  /** True when the owner exposed a paper-fill field (even if empty). */
  paperFillsReported: boolean;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const PAPER_FILL_KEYS = ["paper_fills", "fills"] as const;
const PAPER_HANDOFF_ACTIONS = new Set<PaperHandoffAction>(["enter", "add", "reduce", "exit"]);
const PAPER_ACCEPTED_STATES = new Set(["accepted", "partially_filled", "filled"]);
const PAPER_ACTION_SIDE: Record<PaperHandoffAction, "buy" | "sell"> = {
  enter: "buy",
  add: "buy",
  reduce: "sell",
  exit: "sell",
};

export function isPaperHandoffAction(value: unknown): value is PaperHandoffAction {
  return typeof value === "string" && PAPER_HANDOFF_ACTIONS.has(value as PaperHandoffAction);
}

function paperFillsFrom(source: Record<string, unknown> | null, handoffId: string | null): {
  reported: boolean;
  fills: TradingIntentPaperFill[];
} {
  if (!source) return { reported: false, fills: [] };
  let reported = false;
  const fills: TradingIntentPaperFill[] = [];
  for (const key of PAPER_FILL_KEYS) {
    const value = source[key];
    if (!Array.isArray(value)) continue;
    reported = true;
    for (const item of value) {
      const row = record(item);
      const fillId = text(row?.fill_id) ?? text(row?.id);
      if (!row || !fillId) continue;
      // Only paper/simulated fills are shown here; anything claiming a live
      // broker fill is outside this read-only paper progress surface.
      const venue = (text(row.execution_venue) ?? text(row.settlement_source) ?? "paper").toLowerCase();
      if (venue.includes("live") || venue.includes("broker")) continue;
      fills.push({
        fill_id: fillId,
        symbol: text(row.symbol) ?? text(row.instrument),
        side: text(row.side),
        quantity: num(row.quantity) ?? num(row.qty),
        price: num(row.price) ?? num(row.fill_price),
        filled_at: text(row.filled_at) ?? text(row.occurred_at),
        handoff_id: text(row.handoff_id) ?? handoffId,
      });
    }
  }
  return { reported, fills };
}

function paperFillsFromExecutionResult(
  handoff: Record<string, unknown> | null,
  intentData: Record<string, unknown> | null,
  handoffId: string | null,
): {
  reported: boolean;
  fills: TradingIntentPaperFill[];
} {
  const paperExecution = record(handoff?.paper_execution);
  const result = record(paperExecution?.result);
  if (!paperExecution || !result) return { reported: false, fills: [] };

  const peEnv = text(paperExecution.environment)?.toLowerCase();
  const resultEnv = text(result.environment)?.toLowerCase();
  if ((peEnv && peEnv !== "paper") || (resultEnv && resultEnv !== "paper")) {
    return { reported: false, fills: [] };
  }
  const venue = (text(result.execution_venue) ?? text(result.settlement_source) ?? "paper").toLowerCase();
  if (venue.includes("live") || venue.includes("broker")) {
    return { reported: false, fills: [] };
  }

  const brokerOrderId = text(result.broker_order_id);
  const fillQty = num(result.fill_qty);
  const fillPrice = num(result.fill_price);
  const filledAt = text(result.filled_at);
  const hasFillMetadata =
    brokerOrderId !== null || fillQty !== null || fillPrice !== null || filledAt !== null;
  if (!hasFillMetadata) return { reported: false, fills: [] };

  if (fillQty !== null && fillQty <= 0) {
    return { reported: true, fills: [] };
  }
  const fillId = brokerOrderId ?? (handoffId ? `${handoffId}:paper_execution` : null);
  if (!fillId) return { reported: true, fills: [] };

  const order = record(paperExecution.order);
  const proposal = record(handoff?.action_proposal);
  const intentSubject = record(intentData?.subject);
  const proposalAction = text(proposal?.action);
  const derivedSide =
    proposalAction && isPaperHandoffAction(proposalAction) ? PAPER_ACTION_SIDE[proposalAction] : null;

  return {
    reported: true,
    fills: [
      {
        fill_id: fillId,
        symbol:
          text(result.symbol) ??
          text(order?.symbol) ??
          text(proposal?.symbol) ??
          text(intentSubject?.symbol),
        side: text(result.side) ?? text(order?.side) ?? derivedSide,
        quantity: fillQty,
        price: fillPrice,
        filled_at: filledAt,
        handoff_id: handoffId,
      },
    ],
  };
}

/**
 * Derive read-only governed-intent progress from the owner readback.
 * Paper fills are shown only when the owner reports them on the intent or
 * on a paper handoff; nothing here offers or implies an order action.
 */
export function tradingIntentProgress(detail: TradingIntentDetail): TradingIntentProgress {
  const lifecycle = detail.lifecycle_state;
  const handoffs = Array.isArray(detail.handoffs) ? detail.handoffs : [];
  const intentRecord = record(detail.data);
  const intentFills = paperFillsFrom(intentRecord, null);
  let reported = intentFills.reported;
  const fills = [...intentFills.fills];
  for (const handoff of handoffs) {
    const handoffRecord = record(handoff);
    const handoffId = handoff.handoff_id ?? null;
    const fromHandoff = paperFillsFrom(handoffRecord, handoffId);
    const fromResult = paperFillsFromExecutionResult(handoffRecord, intentRecord, handoffId);
    reported = reported || fromHandoff.reported || fromResult.reported;
    fills.push(...fromHandoff.fills, ...fromResult.fills);
  }
  const seen = new Set<string>();
  const paperFills = fills.filter((fill) => (seen.has(fill.fill_id) ? false : (seen.add(fill.fill_id), true)));
  const submitted = lifecycle !== "draft" || handoffs.some((h) => h.state !== "draft");
  const accepted = PAPER_ACCEPTED_STATES.has(lifecycle) || handoffs.some((h) => PAPER_ACCEPTED_STATES.has(h.state));
  const paperRunning =
    handoffs.some((h) => h.requested_stage === "paper" && PAPER_ACCEPTED_STATES.has(h.state)) || paperFills.length > 0;
  const terminal = lifecycle === "withdrawn" ? "withdrawn" : lifecycle === "rejected" ? "rejected" : null;
  return {
    steps: [
      { step: "created", reached: true },
      { step: "submitted", reached: submitted },
      { step: "accepted", reached: accepted },
      { step: "paper_running", reached: paperRunning },
      { step: "paper_filled", reached: paperFills.length > 0 },
    ],
    terminal,
    paperFills,
    paperFillsReported: reported,
  };
}

export type IntentStage = "shadow" | "paper";
export interface IntentMutationOptions {
  ifMatch: string;
  idempotencyKey: string;
  requestId: string;
}

const intentPath = (id: string) => `/bff/agora/trading-intents/${encodeURIComponent(id)}`;

export async function getTradingIntent(id: string): Promise<TradingIntentDetail> {
  const detail = await bffFetch<TradingIntentDetail>({ method: "GET", path: intentPath(id), mode: "live" });
  if (detail?.data?.intent_id !== id || typeof detail.lifecycle_state !== "string" ||
      typeof detail.allowedActions?.submit_handoff !== "boolean" ||
      typeof detail.allowedActions?.withdraw !== "boolean" || !Array.isArray(detail.handoffs)) {
    throw new Error("交易意圖讀回格式不完整，請重新整理。");
  }
  return detail;
}

function mutateIntent(id: string, action: "handoffs" | "withdraw", body: unknown, options: IntentMutationOptions) {
  if (!options.ifMatch || !options.idempotencyKey || !options.requestId) {
    throw new Error("交易意圖操作缺少必要的版本或請求識別。");
  }
  return bffFetch({
    method: "POST", path: `${intentPath(id)}/${action}`, mode: "live", body,
    headers: { "If-Match": options.ifMatch, "Idempotency-Key": options.idempotencyKey, "X-Request-Id": options.requestId },
  });
}

function buildPaperActionProposal(
  intent: TradingIntentDetail["data"],
  proposal?: PaperHandoffActionProposal,
): {
  action: PaperHandoffAction;
  symbol: string;
  direction: string;
  quantity: number;
  limit_price?: number;
  non_binding: true;
} {
  if (!proposal) {
    throw new Error("紙上測試申請必須包含交易提案（動作、標的與正股數）。");
  }
  const action = text(proposal.action);
  if (!action || !isPaperHandoffAction(action)) {
    throw new Error("紙上測試動作僅支援進場（enter）、加碼（add）、減碼（reduce）或出場（exit）。");
  }
  const intentSubject = record(intent.subject);
  const symbol = text(proposal.symbol) ?? text(intentSubject?.symbol);
  if (!symbol) {
    throw new Error("紙上測試申請缺少標的代碼。");
  }
  const subjectSymbol = text(intentSubject?.symbol);
  if (subjectSymbol && subjectSymbol !== symbol) {
    throw new Error("紙上測試標的代碼必須與交易意圖一致。");
  }
  const direction =
    text(proposal.direction) ??
    text(intent.direction) ??
    (action === "reduce" ? "reduce" : action === "exit" ? "exit" : "long");
  if (direction.toLowerCase() === "short") {
    throw new Error("紙上測試目前不支援放空方向（short）。");
  }
  if (typeof proposal.quantity !== "number" || !Number.isFinite(proposal.quantity) || proposal.quantity <= 0) {
    throw new Error("紙上測試股數必須為大於 0 的數字。");
  }
  let limitPrice: number | undefined;
  if (proposal.limit_price !== undefined && proposal.limit_price !== null) {
    if (
      typeof proposal.limit_price !== "number" ||
      !Number.isFinite(proposal.limit_price) ||
      proposal.limit_price <= 0
    ) {
      throw new Error("限價若填寫，必須為大於 0 的數字。");
    }
    limitPrice = proposal.limit_price;
  }
  return {
    action,
    symbol,
    direction,
    quantity: proposal.quantity,
    ...(limitPrice !== undefined ? { limit_price: limitPrice } : {}),
    non_binding: true,
  };
}

export function submitTradingIntentHandoff(
  intent: TradingIntentDetail["data"],
  stage: IntentStage,
  actorId: string,
  options: IntentMutationOptions,
  actionProposal?: PaperHandoffActionProposal,
) {
  const intentSubject = record(intent.subject);
  const strategyId = text(intent.strategy_id) ?? text(intentSubject?.strategy_ref);
  const strategySpecRegistryId = text(intent.strategy_spec_registry_id);
  if ((stage !== "shadow" && stage !== "paper") || !text(actorId) || !strategyId || !strategySpecRegistryId) {
    throw new Error("僅可申請 Shadow 或紙上測試，且必須有操作者與策略版本。");
  }
  const validatedProposal = stage === "paper" ? buildPaperActionProposal(intent, actionProposal) : undefined;
  return mutateIntent(intent.intent_id, "handoffs", {
    spec_version: "1.0",
    handoff_id: crypto.randomUUID(),
    intent_id: intent.intent_id,
    created_at: new Date().toISOString(),
    strategy_id: strategyId,
    strategy_spec_registry_id: strategySpecRegistryId,
    requested_by: { actor_type: "trader", actor_ref: actorId },
    requested_stage: stage,
    handoff_type: stage === "shadow" ? "shadow_start" : "paper_execution_request",
    state: "submitted",
    no_order_route_proof: "agora_request_only_no_order_route",
    ...(validatedProposal ? { action_proposal: validatedProposal } : {}),
  }, options);
}

export function withdrawTradingIntent(id: string, options: IntentMutationOptions) {
  return mutateIntent(id, "withdraw", undefined, options);
}
