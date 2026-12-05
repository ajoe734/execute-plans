// BFF Contract v1 — Persona Trade Journal client.
import { paths } from "./paths";
import { bffFetch } from "./client";

export interface TradeEpisodeProjection {
  trade_episode_id: string;
  persona_id: string;
  environment: string;
  strategy_id: string;
  artifact_id: string;
  artifact_version?: string;
  runtime_binding_id?: string;
  capital_pool_id?: string;
  instrument_id: string;
  side: "long" | "short";
  status: string;
  opened_at: string;
  closed_at?: string;
  entry_actor?: string;
  exit_actor?: string;
  exit_reason?: string;
  requested_qty: number;
  filled_qty: number;
  remaining_qty: number;
  vwap: number;
  fees: number;
  slippage: number;
  rejects: number;
  realized_pnl: number;
  unrealized_pnl: number;
  return: number;
  mae: number;
  mfe: number;
  holding_duration?: number;
  benchmark_delta?: number;
  thesis?: string;
  expected_catalyst?: string;
  invalidation_conditions?: string;
  time_horizon?: string;
  confidence?: number;
  source_confidence?: string;
  reflection_summary?: string;
  coverage: Record<string, { state: string; missing_refs: string[]; as_of: string; source_system: string }>;
  timeline?: Array<{
    event_id: string;
    event_type: string;
    occurred_at: string;
    actor?: string;
    details: Record<string, unknown>;
  }>;
}

export type TradeLessonReviewState =
  | "proposed"
  | "pending_review"
  | "endorsed"
  | "rejected"
  | "quarantined"
  | "expired"
  | "merged"
  | "unknown"
  | string;

export type TradeLessonDecision = "endorsed" | "rejected" | "quarantined";

export interface TradeLessonDecisionReceipt {
  operator_id?: string | null;
  decided_at?: string | null;
  action?: string | null;
  reason?: string | null;
  audit_receipt_id?: string | null;
}

export interface TradeLessonMemoryReview {
  status: "ok" | "unknown" | "unavailable" | string;
  source?: string | null;
  reason?: string | null;
}

export type TradeLessonGovernanceReviewStatus =
  | "not_requested"
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "revoked"
  | "superseded"
  | "conditional"
  | "unauthorized_actor"
  | "not_required"
  | "unconfigured"
  | "unauthorized"
  | "unavailable"
  | "unknown"
  | string;

export interface TradeLessonGovernanceReview {
  required?: boolean | null;
  status: TradeLessonGovernanceReviewStatus;
  source?: string | null;
  decision_id?: string | null;
  decision_state?: string | null;
  decision?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  target_version?: string | null;
  risk_level?: string | null;
  actor_id?: string | null;
  actor_role?: string | null;
  created_at?: string | null;
  decided_at?: string | null;
  expires_at?: string | null;
  version?: number | null;
  endorsement_ready?: boolean | null;
  reused?: boolean | null;
  reason?: string | null;
}

export interface TradeLessonCandidate {
  id: string;
  lesson_candidate_id?: string;
  scope?: string;
  proposed_change?: string;
  supporting_episode_ids?: string[];
  confidence?: number;
  expiry?: string;
  reflection_version?: string | number | null;
  target_env?: string | null;
  review_state?: TradeLessonReviewState | null;
  receipt?: TradeLessonDecisionReceipt | null;
  memory_review?: TradeLessonMemoryReview | null;
  governance_review?: TradeLessonGovernanceReview | null;
}

export function canonicalLessonCandidateId(
  candidate: Pick<TradeLessonCandidate, "id" | "lesson_candidate_id">,
): string {
  const canonical = typeof candidate.lesson_candidate_id === "string" ? candidate.lesson_candidate_id.trim() : "";
  return canonical || candidate.id;
}

export function createTradeJournalIdempotencyKey(
  prefix: "retry" | "submit" | "decide",
  resourceId: string,
): string {
  const randomSuffix =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 11);
  return `idem-${prefix}-${resourceId}-${randomSuffix}`;
}

export interface PersonaTradeReflection {
  reflection_id: string;
  trade_episode_id: string;
  persona_id: string;
  reflection_version: number;
  trigger: "fill_review" | "episode_closed" | "scheduled_pattern" | "manual_retry";
  facts_snapshot_ref: string;
  facts_snapshot_hash: string;
  expected_vs_actual: {
    thesis?: string;
    entry_quality?: string;
    exit_quality?: string;
    sizing?: string;
    timing?: string;
    risk_adherence?: string;
  };
  counterfactuals: Array<{
    action: string;
    impact: string;
    assumption: string;
  }>;
  attribution: string;
  mistakes: string[];
  what_worked: string[];
  unknowns: string[];
  followups: string[];
  lesson_candidates: TradeLessonCandidate[];
  model: string;
  provider: string;
  prompt_version: string;
  generated_at: string;
  review_state: string;
}

// Pattern reviews are persisted Persona reflection artifacts, not a second
// independently generated projection with invented confidence/sample counts.
export type TradePattern = PersonaTradeReflection;

export interface CommandReceipt {
  status: "accepted" | string;
  receipt_id?: string;
  commandId?: string;
  action?: string;
  persona_id?: string;
  resource_id?: string;
  review_state?: TradeLessonReviewState | null;
  receipt?: TradeLessonDecisionReceipt | null;
  governance_decision_id?: string | null;
  governance_decision?: TradeLessonGovernanceReview | null;
}

export interface CommandAuditMeta {
  durable?: boolean;
  record_ref?: string;
  governance_decision_id?: string | null;
}

export interface TradeJournalResponse {
  data: TradeEpisodeProjection[];
  page_info: { next_cursor: string | null; has_more?: boolean };
  meta: { coverage_state: string; source: string; count: number };
}

export interface TradeJournalDetailResponse {
  data: TradeEpisodeProjection;
  meta: { source: string; source_confidence: string };
}

export interface TradeReflectionsResponse {
  data: PersonaTradeReflection[];
  page_info: { next_cursor: number | null };
  meta: { source: string };
}

export interface TradePatternsResponse {
  data: TradePattern[];
  meta: { source: string; coverage_state: string };
}

export interface CommandResponse {
  data: CommandReceipt;
  meta?: {
    idempotent_replay?: boolean;
    audit?: CommandAuditMeta;
  };
}

export interface TradeLessonCommandOptions {
  idempotencyKey?: string;
}

export interface DecideLessonOptions extends TradeLessonCommandOptions {
  varianceAttribution?: string;
  approvalDecisionId?: string;
  deploymentPlanRef?: string;
}

export const tradeJournal = {
  list: (personaId: string, query?: Record<string, string | number | undefined>): Promise<TradeJournalResponse> => {
    return bffFetch<TradeJournalResponse>({
      method: "GET",
      path: paths.tradeJournal(personaId, query),
    });
  },

  get: (personaId: string, episodeId: string, environment?: string): Promise<TradeJournalDetailResponse> => {
    return bffFetch<TradeJournalDetailResponse>({
      method: "GET",
      path: paths.tradeJournalDetail(personaId, episodeId, environment),
    });
  },

  reflections: (personaId: string, query?: Record<string, string | number | undefined>): Promise<TradeReflectionsResponse> => {
    return bffFetch<TradeReflectionsResponse>({
      method: "GET",
      path: paths.tradeReflections(personaId, query),
    });
  },

  patterns: (personaId: string, environment?: string): Promise<TradePatternsResponse> => {
    return bffFetch<TradePatternsResponse>({
      method: "GET",
      path: paths.tradePatterns(personaId, environment),
    });
  },

  retry: (
    personaId: string,
    episodeId: string,
    reason: string,
    options?: TradeLessonCommandOptions,
  ): Promise<CommandResponse> => {
    return bffFetch<CommandResponse>({
      method: "POST",
      path: paths.tradeJournalReflectionRetry(personaId, episodeId),
      body: { reason },
      idempotencyKey: options?.idempotencyKey ?? createTradeJournalIdempotencyKey("retry", episodeId),
    });
  },

  submitLessonReview: (
    personaId: string,
    lessonId: string,
    reason: string,
    options?: TradeLessonCommandOptions,
  ): Promise<CommandResponse> => {
    return bffFetch<CommandResponse>({
      method: "POST",
      path: paths.tradeLessonSubmitReview(personaId, lessonId),
      body: { reason },
      idempotencyKey: options?.idempotencyKey ?? createTradeJournalIdempotencyKey("submit", lessonId),
    });
  },

  decideLesson: (
    personaId: string,
    lessonId: string,
    reason: string,
    decision: TradeLessonDecision,
    varianceAttributionOrOptions?: string | DecideLessonOptions,
  ): Promise<CommandResponse> => {
    const opts: DecideLessonOptions =
      typeof varianceAttributionOrOptions === "string"
        ? { varianceAttribution: varianceAttributionOrOptions }
        : (varianceAttributionOrOptions ?? {});
    const body: Record<string, string> = { reason, decision };
    const varianceAttribution = opts.varianceAttribution?.trim();
    if (varianceAttribution) body.variance_attribution = varianceAttribution;
    const approvalDecisionId = opts.approvalDecisionId?.trim();
    if (approvalDecisionId) body.approval_decision_id = approvalDecisionId;
    const deploymentPlanRef = opts.deploymentPlanRef?.trim();
    if (deploymentPlanRef) body.deployment_plan_ref = deploymentPlanRef;
    return bffFetch<CommandResponse>({
      method: "POST",
      path: paths.tradeLessonDecide(personaId, lessonId),
      body,
      idempotencyKey: opts.idempotencyKey ?? createTradeJournalIdempotencyKey("decide", lessonId),
    });
  },
};
