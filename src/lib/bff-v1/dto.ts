import type { ErrorCode as V4ErrorCode } from "../v4/errorCodes";
import type { ActionDescriptor } from "@/lib/v3/availableActions";
import type { ActionDescriptor as ActionDescriptorV4 } from "@/lib/v4/actionDescriptor";
import type {
  StrategyLifecycleStatus,
  StrategyReviewStatus,
  StrategyDeploymentStatus,
  PersonaStatus as LegacyPersonaStatus,
} from "@/lib/v3/status";

// ---------- Section 2: Envelopes ----------

export interface ListEnvelope<T> {
  items: T[];
  cursor: { next?: string; prev?: string };
  pageSize: number;
  estimatedTotal?: number;
  totalCountExact: boolean;
  meta?: unknown;
}

/** Shared Management envelope state used by console and data-source reads. */
export interface ManagementSurfaceState {
  status: string;
  source?: string;
  message?: string;
  [key: string]: unknown;
}

/**
 * Canonical metadata shape for Management list/detail envelopes.
 *
 * This lives in the lower-level DTO module so domain clients can share the
 * contract without importing one another and recreating a type-only cycle.
 */
export interface ManagementListMeta {
  status?: string;
  source?: string;
  snapshot_at?: string;
  snapshotAt?: string;
  surfaces?: Record<string, ManagementSurfaceState>;
  [key: string]: unknown;
}

/** C.2 / Section 2.2 — `data` is REQUIRED. Use CommandResponse<null> when no payload. */
export interface CommandResponse<T> {
  ok: true;
  data: T;
  auditEventId?: string;
  correlationId: string;
  idempotencyKey?: string;
  replayed?: boolean;
  lockVersion?: number;
  message?: string;
}

export interface BulkActionResponse<T> {
  ok: boolean;
  partial: boolean;
  summary: { requested: number; succeeded: number; failed: number };
  results: Array<{ id: string; ok: boolean; data?: T; error?: BffErrorPayload }>;
}

// ---------- Section 3: Errors (re-exported from errors.ts for convenience) ----------

/** v1 ErrorCode union — now identical to v4 ERROR_CODES superset (H2 closed). */
export type ErrorCode = V4ErrorCode;

export interface ErrorDetails {
  field?: string;
  reason?: string;
  requires_confirm_token?: boolean;
  requires_approval?: boolean;
  requires_two_man?: boolean;
  approvalId?: string;
  jobId?: string;
  retryAfterMs?: number;
  [k: string]: unknown;
}

export interface BffErrorPayload {
  code: ErrorCode;
  i18nKey: string;
  message: string;
  retryable: boolean;
  userActionable: boolean;
  correlationId: string;
  cause?: string;
  details?: ErrorDetails;
}

export interface BffErrorEnvelope {
  error: BffErrorPayload;
}

// ---------- Section: Action command (A1 — named ActionCommandStatus) ----------

/** Planner Response §A1 (2026-05-07) — canonical named enum.
 * OpenAPI: components.schemas.ActionCommandStatus. */
export const ACTION_COMMAND_STATUSES = ["accepted", "queued", "completed"] as const;
export type ActionCommandStatus = (typeof ACTION_COMMAND_STATUSES)[number];

export function isActionCommandStatus(v: unknown): v is ActionCommandStatus {
  return typeof v === "string" && (ACTION_COMMAND_STATUSES as readonly string[]).includes(v);
}

export interface ActionCommandResponseData {
  actionId: string;
  status: ActionCommandStatus;
  /** Present iff status='accepted' AND requires human approval gate. */
  approvalId?: string;
  /** Present iff status='queued'. */
  jobId?: string;
}

// ---------- Section 9: Capability / Redaction ----------
// Planner Stage 2 Audit (2026-05-08) §1 — three-layer EvidenceKind:
//   - CanonicalEvidenceKind (19): backend BFF v1 SHOULD emit only these.
//   - LegacyEvidenceKindAlias (3): snapshot / rebalance / experiment — FE accepts
//     for legacy seed / v0-mock / old audit entries; backend should NOT emit.
//   - EvidenceKind = union of the two (22 accepted at FE).

export type CanonicalEvidenceKind =
  // Pack D-B planner canonical 15
  | "alert"
  | "incident"
  | "job"
  | "audit"
  | "metric"
  | "strategy"
  | "persona"
  | "deployment"
  | "runtime"
  | "policy"
  | "approval"
  | "artifact"
  | "signal"
  | "journal"
  | "postmortem"
  // v5 closed-loop additions (4) — accepted into canonical per planner §1.2
  | "loop_run"
  | "sentinel_finding"
  | "intervention"
  | "ask_session";

export type LegacyEvidenceKindAlias = "snapshot" | "rebalance" | "experiment";

export type EvidenceKind = CanonicalEvidenceKind | LegacyEvidenceKindAlias;

export const CANONICAL_EVIDENCE_KINDS: readonly CanonicalEvidenceKind[] = [
  "alert", "incident", "job", "audit", "metric", "strategy", "persona",
  "deployment", "runtime", "policy", "approval", "artifact", "signal",
  "journal", "postmortem",
  "loop_run", "sentinel_finding", "intervention", "ask_session",
] as const;

export const LEGACY_EVIDENCE_KIND_ALIASES: readonly LegacyEvidenceKindAlias[] = [
  "snapshot", "rebalance", "experiment",
] as const;

export function isLegacyEvidenceKind(kind: EvidenceKind): kind is LegacyEvidenceKindAlias {
  return (LEGACY_EVIDENCE_KIND_ALIASES as readonly string[]).includes(kind);
}

export function isCanonicalEvidenceKind(kind: EvidenceKind): kind is CanonicalEvidenceKind {
  return (CANONICAL_EVIDENCE_KINDS as readonly string[]).includes(kind);
}

/** Planner §1.5 — capability gate per evidence kind (canonical 19 + 3 legacy aliases). */
export const EVIDENCE_CAPABILITY_MAP: Readonly<Record<EvidenceKind, string>> = {
  // canonical 19
  alert: "risk.alert.read",
  incident: "risk.incident.read",
  job: "job.read",
  audit: "audit.read",
  metric: "metric.read",
  strategy: "strategy.view",
  persona: "persona.view",
  deployment: "deployment.read",
  runtime: "runtime.read",
  policy: "policy.read",
  approval: "approval.read",
  artifact: "artifact.read",
  signal: "agora.signal.read",
  journal: "agora.journal.read",
  postmortem: "postmortem.read",
  loop_run: "loop.read",
  sentinel_finding: "sentinel.read",
  intervention: "intervention.read",
  ask_session: "agora.ask",
  // legacy aliases (FE-only acceptance)
  snapshot: "artifact.read",       // legacy alias — backend should emit `artifact`
  rebalance: "rebalance.read",     // legacy alias
  experiment: "research.read",     // legacy alias
};

/** Planner Stage 2 Audit §2.3 — backend canonical reason codes. */
export type RedactionReasonCode =
  | "INSUFFICIENT_CAPABILITY"
  | "TENANT_SCOPE_MISMATCH"
  | "POLICY_REDACTED";

/** Planner Stage 2 Audit §2.3 — backend-facing canonical RedactedEvidenceRef. */
export interface CanonicalRedactedEvidenceRef {
  id: string;
  kind: EvidenceKind;
  redacted: true;
  redactionReasonCode: RedactionReasonCode;
  requiredCapability?: string;
}

/** FE-facing RedactedEvidenceRef.
 *  `redactionReasonCode` + `requiredCapability` are backend canonical (planner §2.3).
 *  `reason` + `capabilityRequired` are FE legacy aliases for richer UI text and
 *  backward compatibility; normalize via `normalizeRedactedEvidenceRef()`.
 */
export interface RedactedEvidenceRef {
  kind: EvidenceKind;
  id: string;
  redacted: true;
  /** FE legacy alias — see normalizer mapping in §2.4. */
  reason?: "PERMISSION_DENIED" | "CAPABILITY_MISSING" | "TENANT_SCOPE_MISMATCH";
  /** Backend canonical reason code. */
  redactionReasonCode?: RedactionReasonCode;
  /** FE legacy alias for `requiredCapability`. */
  capabilityRequired?: string;
  /** Backend canonical capability requirement. */
  requiredCapability?: string;
}

/** Planner Stage 2 Audit §2.5 — normalize FE alias fields to backend canonical. */
export function normalizeRedactedEvidenceRef(input: RedactedEvidenceRef): CanonicalRedactedEvidenceRef {
  const code: RedactionReasonCode =
    input.redactionReasonCode ??
    (input.reason === "TENANT_SCOPE_MISMATCH"
      ? "TENANT_SCOPE_MISMATCH"
      : "INSUFFICIENT_CAPABILITY");
  return {
    id: input.id,
    kind: input.kind,
    redacted: true,
    redactionReasonCode: code,
    requiredCapability: input.requiredCapability ?? input.capabilityRequired,
  };
}

// ---------- Section 5: Status enums (canonical) ----------

export type StrategyStatus =
  | "draft" | "sandbox" | "active" | "probation" | "restricted" | "suspended" | "retired" | "archived";

export type CapitalPoolStatus =
  | "draft" | "active" | "frozen" | "rebalancing" | "restricted" | "retired";

export type PersonaStatus =
  | "draft" | "testing" | "approved" | "active" | "deprecated" | "retired";

export type RebalanceStatus =
  | "draft" | "metrics_freezing" | "metrics_frozen" | "ranking_calculated"
  | "simulation_ready" | "under_review" | "approved" | "scheduled"
  | "applied" | "rolled_back" | "cancelled";

export type DeploymentStatus =
  | "draft" | "submitted" | "under_review" | "approved" | "scheduled"
  | "deploying" | "deployed" | "failed" | "rolled_back" | "cancelled";

export type EvolutionProgramStatus =
  | "draft" | "active" | "paused" | "stopped" | "under_review" | "completed" | "retired";

export type JobStatus = "queued" | "running" | "review" | "concluded" | "failed";

export type IncidentStatus = "open" | "mitigating" | "resolved";

export type ApprovalStatus =
  | "queued" | "running" | "waiting_for_approval" | "completed" | "failed" | "cancelled" | "retrying";

// ---------- Section 7: v5 Closed-Loop ----------

export type LoopStageStatus =
  | "pending" | "running" | "succeeded" | "failed" | "skipped" | "blocked";

export type LoopStatus =
  | "queued" | "running" | "succeeded" | "failed" | "cancelled" | "awaiting_intervention";

export type SentinelHealth = "healthy" | "watch" | "degraded" | "critical";

// ---------- Section 10: Domain Contracts ----------

export type RiskLevel = "info" | "low" | "medium" | "high" | "critical";
export const RISK_LEVELS: readonly RiskLevel[] = ["info", "low", "medium", "high", "critical"] as const;
export type LifecycleState = "draft" | "review" | "approved" | "deployed" | "paused" | "retired";
export type RunState = "pending" | "running" | "success" | "warning" | "failed" | "paused" | "active";

export interface BaseObject {
  id: string;
  name: string;
  owner: string;
  updatedAt: string;
  state: LifecycleState;
  risk: RiskLevel;
  labelKey?: string;
  availableActions?: string[];
  actionDescriptors?: ActionDescriptor[];
  actionDescriptorsV4?: ActionDescriptorV4[];
  lockVersion?: number;
  lifecycleStatus?: StrategyLifecycleStatus | LegacyPersonaStatus | string;
  reviewStatus?: StrategyReviewStatus | string;
  deploymentStatus?: StrategyDeploymentStatus | string;
}

export type StrategyOperationalStatus =
  | "running"
  | "idle"
  | "retired"
  | "unbound"
  | "unknown";

export interface StrategyPersonaState {
  personaId: string;
  state: string;
}

export interface StrategyAdjustableControl {
  parameter_key: string;
  value_type?: string;
  current_value?: unknown;
  allowed_range?: {
    min?: number;
    max?: number;
  };
  step?: number;
}

export interface StrategyRuleLogic {
  kind?: string;
  lookback_parameter?: string;
  threshold_parameter?: string;
  positive_action?: string;
  non_positive_action?: string;
  [key: string]: unknown;
}

export interface StrategyRule {
  registryId: string;
  version?: string | null;
  role: "trading" | "rollback_baseline" | "pool_envelope" | "pool_member" | (string & {});
  strategyLogic?: StrategyRuleLogic | null;
  parameters?: Record<string, unknown> | null;
  adjustableControls?: StrategyAdjustableControl[];
  immutableParameters?: string[];
  /** pool_envelope only (BFF-PERSONA-STRATEGY-VISIBILITY-20261119). */
  combinationRule?: string | null;
  riskLimits?: Record<string, unknown> | null;
  members?: StrategyRuleMember[] | null;
}

export interface StrategyRuleMember {
  registryId: string;
  riskWeight?: number | null;
  strategyLogic?: StrategyRuleLogic | null;
  parameters?: Record<string, unknown> | null;
  adjustableControls?: StrategyAdjustableControl[];
}

/** Allowlisted read-only spec projection from GET /bff/strategies/{id} (data.spec). */
export interface StrategySpecDetail {
  spec_version_id?: string | null;
  spec_version?: string | null;
  title?: string | null;
  hypothesis?: string | null;
  objective?: string | null;
  market_scope?: {
    symbols?: string[];
    asset_classes?: string[];
    venues?: string[];
    markets?: string[];
    universe?: string[] | string;
    frequency?: string;
    alpha?: string;
  } | null;
  execution_profile?: {
    signal_schema_version?: string;
    quantity_type?: string;
    rebalance_cadence?: string;
    execution_mode_hint?: string;
    mode?: string;
    capital_pool_id?: string;
  } | null;
  evaluation_plan?: {
    metrics?: string[];
    candidate_gate?: string;
    paper_gate?: string;
    live_gate?: string;
    benchmark?: string;
  } | null;
  metadata?: {
    market?: string;
    execution_context?: string;
    traits?: { instruments?: string[] | string; time_horizon?: string };
  } | null;
}

export interface Strategy extends BaseObject {
  spec?: StrategySpecDetail | null;
  alpha: string;
  capitalPoolId: string;
  personaIds: string[];
  personaStates?: StrategyPersonaState[];
  operationalStatus?: StrategyOperationalStatus;
  symbols?: string[];
  rules?: StrategyRule[] | null;
  /** BFF-STRATEGY-SYNTHETIC-STUBS-20261120: stub/synthetic rows carry no real rule set. */
  is_synthetic_or_stub?: boolean | null;
  stub_reason?: string | null;
  /** persona_id → display name, resolved by the BFF (never derived on the client). */
  persona_display_names?: Record<string, string> | null;
  pnl?: number | null;
  pnl30d: number | null;
  sharpe: number | null;
  drawdown: number | null;
  totalTrades?: number | null;
  total_trades?: number | null;
  metricsAsOf?: string | null;
  metrics_as_of?: string | null;
  metricsResolution?: "fresh" | "missing" | "ambiguous" | "unavailable" | string | null;
  metrics_resolution?: "fresh" | "missing" | "ambiguous" | "unavailable" | string | null;
  metricsPersonaId?: string | null;
  /** BFF-STRATEGY-METRICS-RUNTIME-20261125: recorded reason a metric is null (e.g. `no_fills`). */
  metricsReason?: string | null;
  metrics_reason?: string | null;
  /**
   * BFF-STRATEGY-METRICS-RUNTIME-20261125: runtime state read from the
   * RuntimeBinding owner. Absent on older BFFs; `unknown` when the read failed.
   */
  runtimeStatus?: "running" | "paused_market_input" | "paused_operator" | "none" | "unknown" | string | null;
  runtime_status?: "running" | "paused_market_input" | "paused_operator" | "none" | "unknown" | string | null;
  runtimeStatusReason?: string | null;
  runtime_status_reason?: string | null;
}

export type PaperRiskTier = "low" | "medium" | "high";
export const PAPER_RISK_TIERS: readonly PaperRiskTier[] = ["low", "medium", "high"] as const;

export type PersonaRiskPolicyChangeStatus =
  | "effective"
  | "pending_approval"
  | "unavailable"
  | "failed"
  | (string & {});

export interface PersonaRiskPolicyChange {
  requestedRisk: PaperRiskTier | null;
  effectiveRisk: PaperRiskTier | null;
  status: PersonaRiskPolicyChangeStatus;
  policyVersion?: string | null;
  approvalId?: string | null;
  reason?: string | null;
}

export interface PersonaPaperRuntime {
  runtimeId: string;
  runtimeBindingId: string;
  /** Runtime-manager binding status, e.g. "active" or "paused". */
  status: string;
  pauseReason?: string | null;
  pausedAt?: string | null;
  pausedBy?: string | null;
  pauseExpiresAt?: string | null;
  pausePolicy?: string | null;
}

export interface Persona extends BaseObject {
  archetype: string;
  routedStrategies: number;
  /**
   * BFF-PERSONA-ARTIFACT-LIST-SCOPE-20261125: `null` when no win rate was
   * recorded (the BFF no longer fills in 0.0). Render "no data", never 0%.
   */
  successRate: number | null;
  /** BFF-PERSONA-ARTIFACT-LIST-SCOPE-20261125 list scope; absent on older BFFs. */
  listScope?: "current" | "test" | "retired" | "research" | string | null;
  lifecycleStatus?: PersonaStatus | "research_only" | "consultable" | "paper_owner" | "live_owner" | "frozen" | string;
  capitalMode?: "paper" | "canary" | "live" | string | null;
  deploymentStage?: "research" | "paper" | "canary" | "live" | string | null;
  paperLedgerId?: string | null;
  runtimeBindingId?: string | null;
  runtimeId?: string | null;
  deploymentPlanId?: string | null;
  riskPolicyChange?: PersonaRiskPolicyChange | null;
  /**
   * PAPER-PAUSE-SURVIVES-REPLACE-20261201: GET /bff/personas/{id} reports the
   * current paper binding and its pause from one runtime-manager read. `null`
   * means no usable paper runtime; `paperRuntimeUnavailableReason` says why.
   * Absent on older BFFs.
   */
  paperRuntime?: PersonaPaperRuntime | null;
  paperRuntimeUnavailableReason?: string | null;
  mandate?: string;
  strategyFamily?: string;
  traits?: {
    instruments?: string;
    risk_appetite?: string;
    decision_style?: string;
    time_horizon?: string;
    hard_rules?: string;
    persona_voice?: string;
  };
}

export interface CapitalPool extends BaseObject {
  currency: "USD" | "USDT" | "TWD" | string;
  allocated: number;
  utilized: number;
  riskBudget: number;
  /** Read-adapter presence, not a policy verdict or business approval. */
  reportedFields?: { currency: boolean; allocated: boolean; utilized?: boolean; riskBudget: boolean; risk?: boolean };
  poolId?: string;
  pool_id?: string;
  status?: CapitalPoolStatus | string;
  riskPolicyRef?: string;
  risk_policy_ref?: string;
  bindings?: Array<Record<string, unknown>>;
  bindingCount?: number;
  summary?: string;
}

export type CapitalBindingRole = "advisor" | "paper_owner" | "live_owner" | (string & {});
export type CapitalBindingScope = "none" | "paper" | "canary" | "live" | (string & {});
export type CapitalBindingStatus = "pending" | "active" | "suspended" | "revoked" | "expired" | (string & {});

export interface CapitalBindingFilters {
  personaId?: string;
  persona_id?: string;
  capitalPoolId?: string;
  capital_pool_id?: string;
  role?: string;
  validity?: string;
}

export interface PersonaCapitalBindingPersonaRef {
  id: string;
  name?: string;
  archetype?: string;
  status?: string;
  lifecycleStatus?: string;
  owner?: string;
  [key: string]: unknown;
}

export interface PersonaCapitalBinding {
  id: string;
  bindingId: string;
  binding_id: string;
  personaId: string;
  persona_id: string;
  personaName?: string;
  capitalPoolId: string;
  capital_pool_id: string;
  capitalPoolName?: string;
  capitalSleeveId?: string;
  capital_sleeve_id?: string;
  role: CapitalBindingRole;
  allowedDeploymentScope: CapitalBindingScope;
  allowed_deployment_scope: CapitalBindingScope;
  status: CapitalBindingStatus;
  validity?: string;
  currency?: string;
  budget?: number | null;
  mandate?: string;
  effectiveFrom?: string;
  effective_from?: string;
  effectiveTo?: string;
  effective_to?: string;
  approvalDecisionId?: string;
  approval_decision_id?: string;
  createdAt?: string;
  created_at?: string;
  updatedAt?: string;
  updated_at?: string;
  createdBy?: string;
  created_by?: string;
  persona?: PersonaCapitalBindingPersonaRef;
  metadata?: Record<string, unknown>;
}

export interface RankingFormulaComponent {
  key: string;
  label?: string;
  weight?: number;
}

export interface RankingFormulaVersionHistoryEntry {
  id?: string;
  version?: string;
  formula_version?: string;
  effective_at?: string;
  change_type?: string;
  description?: string;
  governance_evidence_refs?: string[];
}

export interface RankingFormulaChangeControl {
  version_policy?: string;
  requires_governance_evidence?: boolean;
  governance_evidence_refs?: string[];
  authority?: string;
}

export interface RankingFormula extends BaseObject {
  /** Legacy fields: the live BFF does not currently return these. */
  expression?: string;
  appliedTo?: number;
  formula_id?: string;
  version?: string;
  formula_version?: string;
  weights?: Record<string, number>;
  score_field?: string;
  components?: RankingFormulaComponent[];
  basis?: string;
  policy?: string;
  governance_evidence_refs?: string[];
  version_history?: RankingFormulaVersionHistoryEntry[];
  change_control?: RankingFormulaChangeControl;
}

export interface RebalanceLine {
  strategyId: string;
  strategyName: string;
  currentWeight: number;
  proposedWeight: number;
  delta: number;
}

export interface Rebalance extends BaseObject {
  quarter: string;
  targetPoolId: string;
  proposedDelta: number;
  lines?: RebalanceLine[];
  expectedSharpe?: number;
  expectedDrawdown?: number;
  notes?: string;
}

export interface Deployment extends BaseObject {
  target: "research" | "paper" | "live";
  artifactId: string;
  version: string;
  previousVersion?: string;
  strategyId?: string;
  strategy_id?: string | null;
  strategyDisplayName?: string | null;
  strategy_display_name?: string | null;
  strategyNameMissing?: boolean;
  strategy_name_missing?: boolean;
  personaId?: string | null;
  persona_id?: string | null;
  personaDisplayName?: string | null;
  persona_display_name?: string | null;
  personaNameMissing?: boolean;
  persona_name_missing?: boolean;
  sponsorPersonaId?: string | null;
  sponsor_persona_id?: string | null;
  sponsorPersonaDisplayName?: string | null;
  sponsor_persona_display_name?: string | null;
  sponsorPersonaNameMissing?: boolean;
  sponsor_persona_name_missing?: boolean;
  promotedAt?: string;
  rollbackAvailable?: boolean;
}

export interface Runtime {
  id: string;
  name: string;
  kind: "executor" | "mcp" | "scheduler" | "ingest";
  env: "research" | "paper" | "live";
  status: RunState;
  cpu: number;
  memory: number;
  latencyP95Ms: number;
  uptimePct: number;
  region: string;
  updatedAt: string;
  runtimeId?: string;
  runtime_id?: string;
  runtimeBindingId?: string;
  runtime_binding_id?: string;
  personaId?: string;
  persona_id?: string;
  personaDisplayName?: string;
  persona_display_name?: string;
  personaNameMissing?: boolean;
  persona_name_missing?: boolean;
  strategyId?: string;
  strategy_id?: string;
  strategyDisplayName?: string;
  strategy_display_name?: string;
  strategyNameMissing?: boolean;
  strategy_name_missing?: boolean;
  artifactId?: string;
  artifact_id?: string;
  planId?: string;
  plan_id?: string;
  /** GET /bff/runtimes per-binding scope (BFF-RISK-RUNTIME-CAPABILITY-20261201). */
  list_scope?: "current" | "test" | "retired" | "unknown" | string;
  listScope?: string;
  /** view=summary only: session_admission of a paused binding. */
  pause_reason_code?: string | null;
  paused_at?: string | null;
  market_input_as_of?: string | null;
}

export const EVOLUTION_QUALIFICATION_CRITERIA = [
  "real_threshold_signal",
  "real_target",
  "persistent_breach",
  "fresh_evidence",
  "executable_action",
  "no_open_duplicate",
] as const;

export type EvolutionQualificationCriterionId = (typeof EVOLUTION_QUALIFICATION_CRITERIA)[number];

export interface EvolutionQualificationCriterionRow {
  criterion: EvolutionQualificationCriterionId | (string & {});
  result: "passed" | "failed" | "not_evaluated" | (string & {});
  observed: unknown;
  threshold: unknown;
  reason?: string | null;
}

export interface EvolutionProgramQualification {
  policy_version?: string | null;
  policyVersion?: string | null;
  evaluated_at?: string | null;
  evaluatedAt?: string | null;
  decision_id?: string | null;
  decisionId?: string | null;
  target_id?: string | null;
  targetId?: string | null;
  metric_name?: string | null;
  metricName?: string | null;
  qualified?: boolean;
  first_failing_criterion?: string | null;
  failure_reason?: string | null;
  criteria: EvolutionQualificationCriterionRow[];
}

export interface EvolutionQualificationDecisionItem {
  decision_id: string;
  sweep_id?: string | null;
  tenant_id?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  metric_name?: string | null;
  qualified: boolean;
  first_failing_criterion?: string | null;
  failure_reason?: string | null;
  policy_version?: string | null;
  evaluated_at?: string | null;
  program_id?: string | null;
  criteria: EvolutionQualificationCriterionRow[];
}

export interface EvolutionMemberBaseline {
  persona_id: string;
  persona_name: string | null;
  artifact_ref: string;
  stage: string | null;
  risk_weight: number | null;
  pool_version: number | null;
  /** `approved`, `no_approved_baseline`, `unavailable` (or an unknown owner status, passed through). */
  status: string;
  /** Owner reason code passed through verbatim; never hard coded by the FE. */
  reason: string | null;
}

export interface EvolutionMemberBaselinesSurface {
  status: string;
  reason: string | null;
  approved: number | null;
  not_approved: number | null;
  unavailable: number | null;
}

export interface EvolutionQualificationReport {
  tenant_id?: string | null;
  sweep_id?: string | null;
  policy_version: string | null;
  evaluated_at: string | null;
  evaluated: number;
  qualified: number;
  drafted?: number;
  counts_by_first_failing_criterion: Record<string, number>;
  failure_reason?: string | null;
  items: EvolutionQualificationDecisionItem[];
  /** Absent when the BFF predates BFF-EVO-JOURNAL-POOL-VERSIONS (not the same as an empty list). */
  member_baselines?: EvolutionMemberBaseline[] | null;
  member_baselines_surface?: EvolutionMemberBaselinesSurface | null;
  total: number;
  limit: number;
  offset: number;
}

export interface EvolutionProgramReview {
  approval_id?: string | null;
  approvalId?: string | null;
  approval_revision?: number | null;
  approvalRevision?: number | null;
  submitted_by?: string | null;
  submittedBy?: string | null;
  submitted_at?: string | null;
  submittedAt?: string | null;
}

export interface EvolutionProgramRejection {
  reason?: string | null;
  rejected_by?: string | null;
  rejectedBy?: string | null;
  rejected_at?: string | null;
  rejectedAt?: string | null;
}

export interface EvolutionProgramRunLink {
  run_id: string;
  decision_id?: string | null;
  status: string;
  downstream_status?: string | null;
  detail?: Record<string, unknown> | string | null;
  linked_at?: string | null;
}

export interface EvolutionProgram extends BaseObject {
  program_id?: string;
  programId?: string;
  discovery?: Record<string, unknown>;
  generation: number;
  population: number;
  bestFitness: number;
  parentAlpha: string;
  progress: number;
  revision?: number;
  status?: EvolutionProgramStatus | string;
  origin?: "manual" | "auto_qualified" | "automatic" | (string & {});
  /** Recorded classification (optional; absent means the BFF gave none). */
  subject_class?: string;
  record_class?: string;
  classification?: string;
  data_scope?: string;
  origin_class?: string;
  is_test?: boolean;
  originKind?: "automatic" | "manual";
  source_decision_ids?: string[];
  sourceDecisionIds?: string[];
  run_ids?: string[];
  runIds?: string[];
  run_links?: EvolutionProgramRunLink[];
  runLinks?: EvolutionProgramRunLink[];
  qualification?: EvolutionProgramQualification | null;
  review?: EvolutionProgramReview | null;
  approval?: Record<string, unknown> | null;
  rejection?: EvolutionProgramRejection | null;
  allowedActions?: string[];
  allowed_actions?: string[];
  created_at?: string;
  createdAt?: string;
  updated_at?: string;
  created_by?: string;
  createdBy?: string;
  updated_by?: string;
  updatedBy?: string;
  is_frozen?: boolean;
  isFrozen?: boolean;
  freeze_records?: Array<{
    generation_id?: string;
    frozen_at?: string;
    frozen_by?: string;
    unfrozen_at?: string;
    unfrozen_by?: string;
    reason?: string;
  }>;
  constraints?: Array<{
    id: string;
    name?: string;
    scope?: string;
    operator?: string;
    value?: unknown;
    penalty_weight?: number;
    enabled?: boolean;
    created_at?: string;
    expression?: string;
  }>;
  fitness_formulas?: Array<{
    id: string;
    name?: string;
    expression: string;
    metrics: string[];
    applied_scope?: string;
    created_at?: string;
  }>;
  mutation_rules?: Array<{
    id: string;
    name?: string;
    scope: string;
    expression: string;
    rate?: number;
    rateBps?: number;
    risk?: string;
    enabled?: boolean;
    created_at?: string;
  }>;
  promotions?: Array<{
    promotion_id?: string;
    id?: string;
    stage?: string;
    target?: "paper" | "live" | string;
    candidate_id?: string;
    candidateId?: string;
    run_id?: string;
    runId?: string;
    artifact_id?: string;
    artifact_version?: string;
    artifact_digest?: string;
    approval_id?: string;
    promoted_at?: string;
    promotedAt?: string;
    promoted_by?: string;
    promotedBy?: string;
    delta_sharpe?: number;
    deltaSharpe?: number;
    delta_drawdown?: number;
    deltaDrawdown?: number;
  }>;
  action_receipts?: Array<Record<string, unknown>>;
}

export interface ResearchTaskLatestRun {
  runId: string;
  run_id?: string;
  adapter: string;
  dispatchMode: string;
  dispatch_mode?: string;
  status: string;
  requestedMode?: string;
  requested_mode?: string;
  createdAt?: string;
  created_at?: string;
}

export interface ResearchTaskRunEvent {
  eventId?: string;
  event_id?: string | null;
  eventType?: string;
  event_type?: string | null;
  actorId?: string;
  actor_id?: string | null;
  createdAt?: string;
  created_at?: string | null;
  details?: Record<string, unknown>;
}

export interface ResearchTaskRun {
  id: string;
  runId: string;
  run_id?: string;
  taskId?: string;
  task_id?: string;
  adapter: string;
  dispatchMode: string;
  dispatch_mode?: string;
  requestedMode?: string;
  requested_mode?: string;
  status: string;
  createdBy?: string;
  created_by?: string | null;
  createdAt?: string;
  created_at?: string | null;
  parameters?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  inputRefs?: Record<string, unknown>;
  input_refs?: Record<string, unknown>;
  artifactRefs?: string[];
  artifact_refs?: string[];
  proposalRefs?: string[];
  proposal_refs?: string[];
  registryWritebacks?: Record<string, unknown>;
  registry_writebacks?: Record<string, unknown>;
  productionActivation?: Record<string, unknown>;
  production_activation?: Record<string, unknown>;
  rejection?: unknown;
  template_search?: {
    reason?: string | null;
    attempts?: Record<string, unknown>;
    templates_attempted?: number;
    excluded?: Array<{ template_id?: string; reason?: string }>;
    excluded_by_reason?: Record<string, number>;
  } | null;
  events?: ResearchTaskRunEvent[];
}

export interface ResearchExperimentAllowedActions {
  canCancel?: boolean;
  canRetry?: boolean;
  canArchive?: boolean;
  canInvalidate?: boolean;
  canPromote?: boolean;
}

export interface ResearchExperiment extends BaseObject {
  experiment_id?: string;
  experimentId?: string;
  ticket_id?: string;
  ticketId?: string;
  experiment_name?: string;
  experimentName?: string;
  hypothesis: string;
  status: "queued" | "running" | "review" | "concluded" | "completed" | "failed" | "canceled" | "cancelled" | "archived" | "invalidated" | string;
  stage?: string;
  attempt_number?: number;
  attemptNumber?: number;
  parent_experiment_id?: string | null;
  parentExperimentId?: string | null;
  root_experiment_id?: string | null;
  rootExperimentId?: string | null;
  cancellation_fence?: string | null;
  cancellationFence?: string | null;
  cancellation_reason?: string | null;
  cancellationReason?: string | null;
  canceled_by?: string | null;
  canceledBy?: string | null;
  is_archived?: boolean;
  isArchived?: boolean;
  archived_at?: string | null;
  archivedAt?: string | null;
  archived_by?: string | null;
  archivedBy?: string | null;
  invalidated_reason?: string | null;
  invalidatedReason?: string | null;
  metric: string;
  metricValue: number;
  artifactId?: string;
  strategy_selector?: Record<string, unknown>;
  parameter_set?: Record<string, unknown>;
  run_config?: Record<string, unknown>;
  launch_context?: Record<string, unknown>;
  progress?: {
    percent?: number | null;
    phase?: string | null;
    message?: string | null;
  };
  allowedActions?: ResearchExperimentAllowedActions;
  action_receipts?: Array<Record<string, unknown>>;
}

export interface ResearchTaskDisplaySummary {
  symbol?: string | null;
  dataset_ref?: string | null;
  subject_ref?: string | null;
  [key: string]: unknown;
}

export interface CollectorQueryPlan {
  week?: string;
  changes: Record<string, { before: string[]; after: string[] }>;
}

/** BFF-RESEARCH-DEMAND-READ-20261125: one open persona demand from the Research owner. */
export interface ResearchDemand {
  demand_id: string;
  persona_id: string | null;
  persona_display_name: string | null;
  short_measure: string | null;
  tried_families: string[];
  missing_datasets: string[];
  mandate: string | null;
  created_at: string | null;
  expires_at: string | null;
  status: string | null;
  evidence_ref: string | null;
  last_template_search_reason: string | null;
  last_discovery_reason: string | null;
}

/** Template-search task join: the demand it searched for and what was recorded. */
export interface ResearchTaskDemandRef {
  demand_id: string;
  persona_id: string | null;
  attempt_count: number | null;
  last_reason_code: string | null;
  short_measure: string | null;
  status: string | null;
}

export type ResearchDemandsSurface =
  | { state: "ok"; demands: ResearchDemand[] }
  | { state: "unavailable"; reason: string | null };

export interface ResearchTask extends ResearchExperiment {
  demand?: ResearchTaskDemandRef | null;
  persona_ids?: string[];
  non_real_reason?: string | null;
  taskId: string;
  task_id?: string;
  title?: string | null;
  objective?: string | null;
  status: string;
  taskType?: string | null;
  task_type?: string | null;
  createdBy: string;
  created_by?: string | null;
  createdAt?: string;
  created_at?: string | null;
  updated_at?: string | null;
  sourceRefs: string[];
  source_refs?: string[];
  runCount: number;
  run_count?: number;
  latestRun: ResearchTaskLatestRun | null;
  latest_run?: ResearchTaskLatestRun | null;
  /** BFF-STRATEGY-SYNTHETIC-STUBS-20261120: stub/manual runs are not real executions. */
  is_non_real?: boolean | null;
  name_is_fallback_id?: boolean | null;
  display_summary?: ResearchTaskDisplaySummary | string | null;
  query_plan?: CollectorQueryPlan;
  constraints?: Record<string, unknown>;
  idempotencyKey?: string | null;
  idempotency_key?: string | null;
  runs?: ResearchTaskRun[];
}

export type ArtifactSourceKind = "registry" | "research_run_output" | (string & {});

export interface ArtifactLineageVersion {
  id?: string;
  version?: string;
  hash?: string;
  checksum?: string;
  created_at?: string;
  updated_at?: string;
  [key: string]: unknown;
}

export interface ArtifactLineage {
  lineage_id?: string | null;
  version_count?: number;
  versions?: ArtifactLineageVersion[];
  source_run_ids?: string[];
  source_strategy_spec_id?: string | null;
  [key: string]: unknown;
}

export interface ArtifactStorageRef {
  backend?: string;
  path?: string;
  uri?: string;
  [key: string]: unknown;
}

export interface ArtifactEvaluationSummary {
  sharpe?: number | null;
  max_drawdown?: number | null;
  risk_level?: RiskLevel | (string & {}) | null;
  [key: string]: unknown;
}

export interface ArtifactSavedOutput {
  run_id?: string | null;
  task_id?: string | null;
  receipt_id?: string | null;
  checksum?: string | null;
  storage_ref?: string | ArtifactStorageRef | null;
  provenance?: Record<string, unknown> | null;
  run_status?: string | null;
  completed_at?: string | null;
  artifact_family?: string | null;
  stage_type?: string | null;
  tenant_id?: string | null;
  [key: string]: unknown;
}

export interface ArtifactResearchLinkage {
  run_id?: string | null;
  task_id?: string | null;
  stage_id?: string | null;
  [key: string]: unknown;
}

export interface ArtifactAllowedActions {
  canCompare?: boolean;
  canDownload?: boolean;
  canRetire?: boolean;
  canRollback?: boolean;
  [key: string]: unknown;
}

export interface Artifact extends BaseObject {
  kind: string;
  version: string | null;
  sourceExperimentId?: string;
  sizeMb?: number | null;
  format?: string | null;
  hash: string;
  source_kind?: ArtifactSourceKind;
  sourceKind?: ArtifactSourceKind;
  /**
   * BFF-PERSONA-ARTIFACT-LIST-SCOPE-20261125: `current` / `test` / `retired` /
   * `unbound` for Registry rows, `research` for research run outputs, and
   * `unknown` when the persona directory could not be read. Absent on older BFFs.
   */
  list_scope?: "current" | "test" | "retired" | "unbound" | "research" | "unknown" | string | null;
  registry_id?: string | null;
  artifact_id?: string | null;
  artifact_type?: string | null;
  strategy_id?: string | null;
  strategyId?: string | null;
  strategy_display_name?: string | null;
  strategyDisplayName?: string | null;
  strategy_name_missing?: boolean;
  strategyNameMissing?: boolean;
  persona_id?: string | null;
  personaId?: string | null;
  persona_display_name?: string | null;
  personaDisplayName?: string | null;
  persona_name_missing?: boolean;
  personaNameMissing?: boolean;
  artifact_state?: string | null;
  status?: string | null;
  checksum?: string | null;
  producer_run_id?: string | null;
  approver?: string | null;
  approved_at?: string | null;
  approval_decision_id?: string | null;
  author?: string | null;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  owner_tenant?: string | null;
  lineage?: ArtifactLineage | null;
  storage_ref?: ArtifactStorageRef | string | null;
  evaluation_summary?: ArtifactEvaluationSummary | null;
  metadata?: Record<string, unknown> | null;
  saved_output?: ArtifactSavedOutput | null;
  research_linkage?: ArtifactResearchLinkage | null;
  allowedActions?: ArtifactAllowedActions | null;
  compare_unavailable_reason?: string | null;
}

export interface JobAllowedActions {
  canCancel?: boolean;
  canRetry?: boolean;
  canArchive?: boolean;
  canPromote?: boolean;
}

export interface Job {
  id: string;
  job_id?: string;
  jobId?: string;
  native_id?: string;
  nativeId?: string;
  kind: string;
  source?: string;
  job_type?: string;
  jobType?: string;
  status: RunState | "queued" | "dispatched" | "running" | "active" | "completed" | "succeeded" | "failed" | "canceled" | "cancelled" | "timeout" | "retrying" | string;
  attempt_number?: number;
  attemptNumber?: number;
  parent_run_id?: string | null;
  parentRunId?: string | null;
  root_run_id?: string | null;
  rootRunId?: string | null;
  cancellation_fence?: string | null;
  cancellationFence?: string | null;
  created_at?: string;
  createdAt?: string;
  updated_at?: string;
  updatedAt?: string;
  startedAt: string;
  started_at?: string;
  completed_at?: string | null;
  completedAt?: string | null;
  durationMs?: number;
  owner: string;
  progress?: unknown;
  detail?: Record<string, unknown>;
  logs?: unknown[] | null;
  allowedActions?: JobAllowedActions;
}

export interface JobActionReceiptData {
  command_id?: string;
  receipt_id?: string;
  status: string;
  entity_type: "Job";
  entity_id: string;
  dispatch_path?: string;
  authoritative_readback?: Record<string, unknown>;
  cancellation_fence?: string;
  previous_job_id?: string;
  new_job_id?: string;
  [key: string]: unknown;
}

export interface ExperimentActionReceiptData {
  command_id?: string;
  receipt_id?: string;
  status: string;
  entity_type: "Experiment";
  entity_id: string;
  dispatch_path?: string;
  authoritative_readback?: Record<string, unknown>;
  cancellation_fence?: string;
  previous_experiment_id?: string;
  new_experiment_id?: string;
  [key: string]: unknown;
}

export interface Alert {
  id: string;
  severity: RiskLevel;
  title: string;
  source: string;
  openedAt: string;
  acknowledged: boolean;
  description?: string;
  relatedTarget?: string;
  metric?: string;
  threshold?: string;
  observed?: string;
  suggestedAction?: string;
}

export interface IncidentTimelineEntry {
  ts: string;
  timestamp?: string;
  actor: string;
  actor_ref?: string | null;
  note: string;
  entry_id?: string | null;
  incident_id?: string | null;
  entry_type?: string | null;
  source_ref?: string | null;
  evidence_ref?: string | null;
  summary_key?: string | null;
  summary_params?: Record<string, unknown> | null;
  summary?: string | null;
}

export interface Incident {
  id: string;
  severity: RiskLevel;
  title: string;
  title_display?: string | null;
  titleDisplay?: string | null;
  status: "open" | "mitigating" | "resolved";
  openedAt: string;
  description?: string;
  summary?: string | null;
  summary_key?: string | null;
  summaryKey?: string | null;
  summary_params?: Record<string, unknown> | null;
  summaryParams?: Record<string, unknown> | null;
  evidence_summary?: string | null;
  evidenceSummary?: string | null;
  evidence_refs?: string[];
  evidenceRefs?: string[];
  kind?: string | null;
  metric?: string | null;
  observed?: unknown;
  threshold?: unknown;
  comparator?: string | null;
  occurrence_count?: number | null;
  occurrenceCount?: number | null;
  first_seen_at?: string | null;
  firstSeenAt?: string | null;
  last_seen_at?: string | null;
  lastSeenAt?: string | null;
  persona_id?: string | null;
  personaId?: string | null;
  persona_display_name?: string | null;
  personaDisplayName?: string | null;
  persona_name_missing?: boolean;
  personaNameMissing?: boolean;
  strategy_id?: string | null;
  strategyId?: string | null;
  strategy_display_name?: string | null;
  strategyDisplayName?: string | null;
  strategy_name_missing?: boolean;
  strategyNameMissing?: boolean;
  binding_id?: string | null;
  bindingId?: string | null;
  affected?: string[];
  commander?: string;
  timeline?: IncidentTimelineEntry[];
  evidence_timeline?: IncidentTimelineEntry[];
}

export interface ApprovalStage {
  name: string;
  state: "pending" | "approved" | "rejected" | "skipped";
  slaHours: number;
  startedAt?: string;
  decidedBy?: string;
  decidedAt?: string;
  memo?: string;
  escalated?: boolean;
  escalateTo?: string;
}

export interface ApprovalRequest {
  id: string;
  kind: string;
  subject: string;
  requester: string;
  state: "pending" | "approved" | "rejected" | "revoked" | "superseded" | "unknown";
  /** Owner (Governance) version observed at read time; sent as expected_version on votes. */
  version?: number;
  riskLevel: RiskLevel;
  createdAt: string;
  decider?: string;
  decidedAt?: string;
  expiresAt?: string;
  personaId?: string;
  capitalPoolId?: string;
  rationale?: string;
  diffSummary?: string;
  requiresStages?: string[];
  stages?: ApprovalStage[];
  targetId?: string;
  targetVersion?: string;
  targetConflict?: boolean;
  decisionContext?: { governanceChain?: { targetId?: string; targetVersion?: string } };
}

export interface AuditEvent {
  id: string;
  actor: string;
  action: string;
  target?: string;
  ts: string;
  entryId?: string; entry_id?: string; targetId?: string; target_id?: string; targetType?: string; target_type?: string; actionType?: string; action_type?: string; timestamp?: string; targetConflict?: boolean; idConflict?: boolean;
  memo?: string;
  before?: string;
  after?: string;
  outcome?: "ok" | "rejected";
  correlationId?: string;
  idempotencyKey?: string;
}

export interface SearchResult {
  id: string;
  type: string;
  name: string;
  state: string;
  owner: string;
  risk: RiskLevel;
  updatedAt: string;
}

export interface Tool extends BaseObject {
  category: string;
  version?: string;
  inputs?: number;
  description: string;
  usedBy: number;
  /** Code catalog (BFF-RISK-RUNTIME-CAPABILITY-20261201): e.g. read_only. */
  side_effect?: string;
  /** Code catalog status: e.g. "active". */
  status?: string;
}

export interface McpServer extends BaseObject {
  endpoint: string;
  region: string;
  toolCount: number;
  envAllowed: ("research" | "paper" | "live")[];
  health: RunState;
}

export interface McpTool extends BaseObject {
  serverId: string;
  description: string;
  scope: "read" | "write" | "destructive";
  envGrants: ("research" | "paper" | "live")[];
  callsLast24h: number;
}

export interface Skill extends BaseObject {
  version?: string;
  archetype?: string;
  description: string;
  draft?: boolean;
  publishedAt?: string;
  evalScore?: number;
  usedByPersonas?: number;
  /** Code catalog: "active" when a live service calls the skill, else "dormant". */
  status?: string;
  caller?: string | null;
}

export interface Channel extends BaseObject {
  kind: "slack" | "email" | "webhook" | "chat";
  destination: string;
  subscribers: number;
  filters?: string;
}

export type RouteTargetKind = "tool" | "mcp" | "skill";

export interface RoutePolicyRule {
  id: string;
  intent: string;
  targetKind: RouteTargetKind;
  targetId: string;
  envScope: ("research" | "paper" | "live")[];
  priority: number;
  guard?: string;
}

export interface RoutePolicy extends BaseObject {
  personaId: string;
  version: string;
  rules: RoutePolicyRule[];
  publishedAt?: string;
}

export interface PolicyVersion {
  id: string;
  policyId: string;
  version: string;
  rules: RoutePolicyRule[];
  author: string;
  createdAt: string;
  note?: string;
}

export type PermissionInstance = "persona-tool" | "persona-mcp" | "persona-skill" | "persona-lifecycle";
export type PermissionGrant = "none" | "read" | "use" | "manage";

export interface PermissionCell {
  rowId: string;
  colId: string;
  grant: PermissionGrant;
  envScope?: ("research" | "paper" | "live")[];
  updatedBy?: string;
  updatedAt?: string;
}

export interface PermissionMatrix {
  instance: PermissionInstance;
  rows: { id: string; label: string }[];
  cols: { id: string; label: string; risk?: RiskLevel }[];
  cells: PermissionCell[];
}

export interface ConsultRule {
  id: string;
  name: string;
  fromPersonaId: string;
  toPersonaId: string;
  trigger: string;
  mode: "advisory" | "blocking" | "ack";
  envScope: ("research" | "paper" | "live")[];
  enabled: boolean;
  owner: string;
  updatedAt: string;
}

export interface MemoryUpdate {
  id: string;
  personaId: string;
  kind: "fact" | "preference" | "skill_pref" | "redaction";
  source: "operator" | "signal_feedback" | "decision_log" | "evaluation";
  proposedBy: string;
  proposedAt: string;
  state: "queued" | "approved" | "rejected" | "merged" | "conflict";
  before?: string;
  after: string;
  conflictWith?: string;
}

/** Retrain run outcome recorded by the owning run (BFF_API_CONTRACT.md, "retrain run outcome"). */
export type EvolutionRunOutcome = "candidate_created" | "no_candidate" | "evaluation_rejected";

/** Evaluation metrics of one side of a retrain run; any key may be missing or null. */
export interface EvolutionRunMetrics {
  sharpe_ratio?: number | null;
  sharpe_defined?: boolean | null;
  total_return?: number | null;
  max_drawdown?: number | null;
  [key: string]: unknown;
}

export interface EvolutionRun {
  id: string;
  run_id?: string;
  runId?: string;
  programId: string;
  program_id?: string;
  decisionId?: string | null;
  decision_id?: string | null;
  generation: number;
  startedAt: string;
  started_at?: string;
  linkedAt?: string;
  linked_at?: string;
  finishedAt?: string;
  status: RunState | "queued" | "completed" | "unknown" | (string & {});
  downstreamStatus?: string | null;
  downstream_status?: string | null;
  detail?: Record<string, unknown> | string | null;
  source?: string | null;
  /** Structured retrain result; null when the run recorded none. Never parsed from `detail`. */
  outcome?: EvolutionRunOutcome | (string & {}) | null;
  outcome_reason?: string | null;
  candidate_artifact_id?: string | null;
  baseline_metrics?: EvolutionRunMetrics | null;
  candidate_metrics?: EvolutionRunMetrics | null;
  session_id?: string | null;
  bestFitness: number;
  candidates: number;
}

export interface EvolutionCandidate {
  id: string;
  runId: string;
  fitness: number;
  parents: string[];
  mutationsApplied: string[];
  state: "scored" | "promoted" | "discarded";
}

export interface FitnessFormula extends BaseObject {
  expression: string;
  metrics: string[];
  appliedTo: number;
}

export interface MutationRule extends BaseObject {
  scope: "param" | "structure" | "feature";
  expression: string;
  rateBps: number;
  enabled: boolean;
}

export interface AllocationSimulation {
  id: string;
  rebalanceId: string;
  weights: { strategyId: string; weight: number }[];
  expectedSharpe: number;
  expectedDrawdown: number;
  capacityUsed: number;
  createdAt: string;
}

export interface PolicyViolation {
  id: string;
  subjectKind: "Persona" | "Strategy";
  subjectId: string;
  policyId: string;
  policyName: string;
  severity: RiskLevel;
  ts: string;
  state: "open" | "acknowledged" | "resolved";
  description: string;
  resolvedBy?: string;
}

export interface EvaluationRun {
  id: string;
  subjectKind: "Persona" | "Skill" | "Strategy";
  subjectId: string;
  suite: string;
  score: number;
  pass: boolean;
  ranAt: string;
  trend: number[];
}

export interface ObjectVersion {
  id: string;
  subjectKind: "Persona" | "Strategy" | "Skill" | "RoutePolicy" | "Artifact";
  subjectId: string;
  version: string;
  author: string;
  createdAt: string;
  note?: string;
  spec: Record<string, unknown>;
}

export interface FeatureSet {
  id: string;
  strategyId: string;
  name: string;
  upstreamDataset: string;
  freshnessMin: number;
  missingPct: number;
  owner: string;
}

export interface StrategyPaperFill {
  trade_session: string | null;
  booked_at: string | null;
  side: string | null;
  symbol: string | null;
  instrument_id: string | null;
  instrument_kind: string | null;
  contract_month: string | null;
  quantity: number | null;
  price: number | null;
  multiplier: number | null;
  notional: number | null;
  fee: number | null;
  tax: number | null;
  cost_recorded: boolean;
  journey_id: string | null;
}

export interface StrategyEquityPoint {
  session: string;
  equity: number | null;
  pnl: number | null;
  return_on_initial_cash: number | null;
  null_reason: string | null;
}

export interface StrategyPaperResults {
  data: {
    strategy_id: string;
    status: "ok" | "partial" | "unavailable" | "empty";
    reason: string | null;
    account: {
      initial_cash: number | null;
      cash: number | null;
      realized_pnl: number | null;
      total_costs: number | null;
      fill_count: number | null;
      currency: string | null;
    } | null;
    fills: StrategyPaperFill[] | null;
    fills_total: number | null;
    fills_truncated: boolean | null;
    costs: {
      fee_total: number;
      securities_tax_total: number;
      futures_tax_total: number;
      other_tax_total: number;
      cost_total: number;
      fills_without_cost_count: number;
      avg_fee_bps: number | null;
      matches_ledger: boolean | null;
      history_fill_count: number;
      ledger_total_costs: number | null;
      ledger_fill_count: number | null;
    } | null;
    slippage: { status: "not_modeled"; value_bps: null; reason: string };
    equity: {
      series: StrategyEquityPoint[];
      series_start: string | null;
      series_start_reason: string;
      excluded_row_count: number;
      invalid_row_count: number;
      valued_row_count: number;
      unvalued_row_count: number;
    } | null;
  };
  meta: {
    surfaces: Record<string, { status: string; source: string; reason?: string }>;
    [key: string]: unknown;
  };
}

export interface Watcher {
  id: string;
  subjectKind: "Strategy" | "Persona" | "CapitalPool";
  subjectId: string;
  user: string;
  since: string;
}

export interface DecisionJournalEntry {
  id: string;
  subjectKind: string;
  subjectId: string;
  title: string;
  decidedAt: string;
  decidedBy: string;
  outcome?: "pending" | "good" | "neutral" | "bad";
}

export interface AllocationLimit {
  id: string;
  poolId: string;
  scope: "strategy" | "sector";
  scopeRef: string;
  cap: number;
  updatedBy: string;
  updatedAt: string;
}

export interface PoolFreeze {
  id: string;
  poolId: string;
  reason: string;
  frozenBy: string;
  frozenAt: string;
  active: boolean;
}

export interface WorkflowStep {
  id: string;
  label: string;
  status: "pending" | "in_progress" | "complete" | "blocked" | "skipped";
  actor?: string;
  ts?: string;
  note?: string;
}

export interface DeploymentStage {
  id: string;
  deploymentId: string;
  env: "research" | "paper" | "canary" | "live";
  status: "pending" | "in_progress" | "complete" | "blocked";
  promotedAt?: string;
  health?: "ok" | "warn" | "down";
}

export interface McpSecret {
  id: string;
  serverId: string;
  name: string;
  lastRotatedAt: string;
  rotatedBy: string;
}

export interface PromotionRecord {
  id: string;
  programId: string;
  candidateId: string;
  target: "paper" | "live";
  promotedAt: string;
  promotedBy: string;
  deltaSharpe: number;
  deltaDrawdown: number;
  runId?: string;
  artifactId?: string;
}

export interface MetricFreeze {
  id: string;
  rebalanceId: string;
  metric: string;
  frozen: boolean;
  frozenAt?: string;
  frozenBy?: string;
}

export interface RebalanceOverride {
  id: string;
  rebalanceId: string;
  strategyId: string;
  delta: number;
  reason: string;
  state: "draft" | "review" | "approved";
  proposedBy: string;
  proposedAt: string;
}

// ---------- Alpha Factory Replication Read (/bff/alpha-factory) ----------

export type AlphaFactoryLaneId = "discovered" | "scaffolded" | "replicated";

export interface AlphaFactoryCard {
  id: string;
  admission_id: string | null;
  tenant_id: string | null;
  lane: AlphaFactoryLaneId;
  strategy_id: string | null;
  strategy_spec_id: string | null;
  spec_version: string | null;
  checksum: string | null;
  approval_decision_id: string | null;
  approver: string | null;
  approved_at: string | null;
  requested_by: string | null;
  review_ref: string | null;
  mode: string | null;
  created_at: string | null;
  status: string | null;
  admission_status: string | null;
  queue_status: string | null;
  enqueued_at: string | null;
  enqueued_by: string | null;
  attempt_count: number | null;
  max_attempts: number | null;
  experiment_task_id: string | null;
  experiment_run_ids: string[] | null;
  authority_task_id: string | null;
  authority_run_ids: string[] | null;
  last_revalidation_at: string | null;
  last_error: string | null;
  replay_count?: number | null;
  last_replayed_at?: string | null;
  revalidation_count?: number | null;
  strategy_state?: string | null;
  sharpe?: number | null;
  risk?: RiskLevel | null;
  /** Raw discovery pass-through (metrics / lineage / attribution / hypothesis_card); read via normalizeDiscovery. */
  discovery?: Record<string, unknown>;
}

export interface AlphaFactoryLane {
  id: AlphaFactoryLaneId;
  label?: string;
  reason?: string | null;
  items: AlphaFactoryCard[];
}

export interface AlphaFactoryPageInfo {
  page: number;
  page_size: number;
  total: number;
  next_page_token: string | null;
}

export interface AlphaFactoryMeta extends ManagementListMeta {
  snapshot_at?: string;
  surfaces?: {
    alpha_factory?: ManagementSurfaceState;
    alpha_factory_strategy_state?: ManagementSurfaceState;
    [key: string]: ManagementSurfaceState | undefined;
  };
  filters?: {
    lane?: AlphaFactoryLaneId | null;
  };
  discovered?: {
    reason?: string | null;
  };
}

export interface AlphaFactoryData {
  id: string;
  snapshotAt: string | null;
  snapshot_at: string | null;
  reason: string | null;
  discovered_reason: string | null;
  lanes: AlphaFactoryLane[];
  discovered: AlphaFactoryCard[];
  scaffolded: AlphaFactoryCard[];
  replicated: AlphaFactoryCard[];
  items: AlphaFactoryCard[];
  /** Raw alpha-template evaluation rows; read via normalizeTemplateEvaluations. */
  templates?: unknown[];
}

export interface AlphaFactoryEnvelope {
  data: AlphaFactoryData;
  items: AlphaFactoryCard[];
  page_info: AlphaFactoryPageInfo;
  meta: AlphaFactoryMeta;
}

