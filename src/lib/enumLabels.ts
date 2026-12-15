export type EnumCategory =
  | "status"
  | "outcome"
  | "action"
  | "risk"
  | "reason"
  | "lineageEdge"
  | "lineageNodeType";

export type EnumTone =
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "neutral"
  | "accent"
  | "paused"
  | "pending"
  | "running";

export type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

export interface ResolvedEnumLabel {
  label: string;
  code: string;
  tone: EnumTone;
  badgeClass: string;
  isKnown: boolean;
}

export interface ReasonCodeDisplay {
  text: string;
  code?: string;
  tone: EnumTone;
  badgeClass: string;
  isKnown: boolean;
}

export const BFF_JOB_STATUS_VALUES = [
  "pending",
  "queued",
  "dispatched",
  "running",
  "completed",
  "succeeded",
  "success",
  "warning",
  "failed",
  "error",
  "canceled",
  "cancelled",
  "timeout",
  "timed_out",
  "retrying",
  "accepted",
  "skipped",
  "blocked",
  "awaiting_intervention",
  "paused",
  "stopped",
  "idle",
] as const;

export const BFF_INCIDENT_STATUS_VALUES = [
  "open",
  "mitigating",
  "investigating",
  "acknowledged",
  "resolved",
  "closed",
] as const;

export const BFF_DEPLOYMENT_STATUS_VALUES = [
  "draft",
  "submitted",
  "approved",
  "scheduled",
  "deploying",
  "deployed",
  "executed",
  "applied",
  "completed",
  "rolled_back",
  "failed",
  "rejected",
  "cancelled",
  "canceled",
  "pending",
  "running",
  "success",
  "skipped",
] as const;

export const BFF_MEETING_STATUS_VALUES = [
  "triggered",
  "convened",
  "open",
  "in_round",
  "round_1",
  "round_2",
  "synthesizing",
  "closed",
  "completed",
  "refused",
  "cancelled",
  "canceled",
  "pending",
  "pending_operator",
  "approved",
  "rejected",
  "applied",
  "ready",
  "empty",
  "unavailable",
] as const;

export const BFF_STATUS_VALUES = [
  ...BFF_JOB_STATUS_VALUES,
  ...BFF_INCIDENT_STATUS_VALUES,
  ...BFF_DEPLOYMENT_STATUS_VALUES,
  ...BFF_MEETING_STATUS_VALUES,
  "in_progress",
  "complete",
  "concluded",
  "revoked",
  "superseded",
  "unknown",
  "sandbox",
  "probation",
  "candidate",
  "review",
  "in_review",
  "under_review",
  "paper_running",
  "canary_running",
  "live_running",
  "active",
  "restricted",
  "suspended",
  "frozen",
  "retired",
  "deprecated",
  "archived",
  "invalidated",
  "rebalancing",
  "metrics_freezing",
  "metrics_frozen",
  "ranking_calculated",
  "simulation_ready",
  "testing",
  "scored",
  "promoted",
  "discarded",
  "published",
  "waiting_for_approval",
  "proposed",
  "decided",
  "recommendation",
  "approval",
  "rejection",
  "expiry",
  "ttl_expired",
  "research_only",
  "consultable",
  "paper_owner",
  "live_owner",
  "declared",
  "unbound",
  "healthy",
  "watch",
  "degraded",
  "critical",
  "ok",
  "fresh",
  "live",
  "missing",
  "unverifiable",
  "breached",
  "observing",
  "orienting",
  "deciding",
  "acting",
  "learning",
  "not_checked",
  "mount_unavailable",
  "authorized",
  "account_session",
  "capturing",
  "processing",
  "code_submitted",
  "expired",
  "registered",
  "not_configured",
  "inactive",
  "enabled",
  "disabled",
  "traceable",
  "redacted",
  "stale",
  "needs_evidence",
  "unresolved_source",
  "incomplete",
  "partial",
  "fallback",
  "formal",
  "eligible",
  "insufficient_data",
  "disqualified",
  "not_running",
  "connecting",
  "not_submitted",
  "unverified",
  "empty_fresh",
  "available",
  "review_requested",
  "support",
  "oppose",
  "conditional",
  "approve_with_conditions",
  "hold",
  "request_more_research",
  "operator_decision",
  "adopt_eligible",
  "escalate",
  "escalated",
  "veto",
  "vetoed",
  "dead_lettered",
] as const;

export const BFF_OUTCOME_VALUES = [
  "in_progress",
  "review",
  "proposals_issued",
  "no_proposal",
  "no_action",
  "concluded",
  "refused",
  "insufficient_participants",
  "ok",
  "rejected",
  "candidate_created",
  "no_candidate",
  "evaluation_rejected",
  "pending",
  "good",
  "neutral",
  "bad",
  "improved",
  "accepted",
  "approved",
  "degraded",
  "failed",
  "passed",
  "not_evaluated",
  "inconclusive",
  "completed",
  "succeeded",
  "canceled",
  "cancelled",
  "executed",
  "approved_for_paper_execution",
  "submit_reweight_proposal",
  "propose_harness_patch",
  "recorded",
  "operator_decision",
  "adopt_eligible",
  "request_more_research",
  "escalate",
  "escalated",
  "veto",
  "vetoed",
] as const;

export const BFF_ACTION_VALUES = [
  "create",
  "edit",
  "view",
  "delete",
  "approve",
  "reject",
  "deploy",
  "rollback",
  "suspend",
  "retire",
  "cancel",
  "confirm",
  "save",
  "reset",
  "propose_change",
  "promote_live",
  "promote_paper",
  "promote_canary",
  "apply_rebalance",
  "back",
  "submit_for_review",
  "open",
  "submitting",
  "flag_for_review",
  "freeze",
  "unfreeze",
  "pause",
  "resume",
  "archive",
  "invalidate",
  "promote",
  "demote",
  "quarantine",
  "merge",
  "keep",
  "escalate",
  "request_changes",
  "retry",
  "refresh",
  "advance",
  "buy",
  "sell",
  "hold",
  "scaffold_spec",
  "run_replication",
  "submit_review",
  "mark_degraded",
  "replace_strategy",
  "retire_live",
  "rollback_to_paper",
] as const;

export const BFF_RISK_VALUES = [
  "info",
  "low",
  "medium",
  "high",
  "critical",
  "unavailable",
  "unknown",
  "none",
  "warning",
] as const;

export const BFF_REASON_CODES = [
  "source_unavailable",
  "source_stale",
  "valuation_unavailable",
  "valuation_stale",
  "valuation_binding_mismatch",
  "comparison_scope_unverified",
  "no_reason_given",
  "tool_record_unavailable:no_proposal_submitted",
  "tool_record_unavailable",
  "no_proposal_submitted",
  "no_qualification_has_run",
  "proposal_rejected",
  "risk_veto",
  "runtime_unavailable",
  "datasource_unavailable",
  "memory_writeback_failed",
  "consultation_unavailable",
  "execution_blocked",
  "stale_telemetry",
  "no_active_strategy",
  "cycle_timeout",
  "cycle_owner_unavailable",
  "insufficient_cash",
  "missing_binding",
  "degraded_source",
  "upstream_degraded",
  "no_candidate_source",
  "answer_probe_not_run",
  "codex_mount_missing_credentials",
  "claude_mount_missing_credentials",
  "claude_auth_probe_non_zero_exit",
  "codex_auth_probe_non_zero_exit",
  "refresh_token_expired",
  "not_configured",
  "provider_snapshot",
  "management_ai_bff_audit",
  "bff_observed_management_ai_only",
  "claude_reauth_login_interrupted",
  "claude_reauth_ready_probe_degraded",
  "adapter_probe",
  "insufficient_participants",
  "weekly_budget_exhausted",
  "meeting_type_disabled",
  "consultation_owner_unavailable",
  "live_write_gate_closed",
  "meeting_not_found",
  "missing_meeting_id",
  "invalid_owner_response",
  "meeting_outcome_review",
  "proposal_waiting_for_operator",
  "cooldown_active",
  "no_eligible_peers",
  "budget_cap_reached",
  "in_progress",
  "review",
  "proposals_issued",
  "no_proposal",
  "no_action",
  "concluded",
  "refused",
  "read_ok",
  "readback_ok",
  "smoke_ok",
  "datasource_smoke_ok",
  "quote_readback_ok",
  "read_unavailable",
  "public_reference_unavailable",
  "credential_unavailable",
  "read_timeout",
  "build_deadline_exceeded",
  "dependency_unavailable",
  "section_error",
  "capital_read_error",
  "read_model_building",
  "timeout_fallback",
  "shadow_not_settled_or_unknown",
  "agora_owner_unavailable",
  "insufficient_capability",
  "tenant_scope_mismatch",
  "policy_redacted",
  "permission_denied",
  "capability_missing",
  "private_memory_withheld",
  "private_interpretation_withheld",
  "raw_control_diff_withheld",
  "sd_persona_meetings_12_2_private_memory_boundary",
  "management_persona_intent_public_summary",
  "no_workshop_strategies",
  "no_trader_meetings",
  "no_current_rows",
  "workshop_store_unavailable",
  "operator_decision",
  "adopt_eligible",
  "request_more_research",
  "escalate",
  "vetoed",
  "no_panel_transcript",
  "gate_decision_not_recorded",
  "no_case_file_recorded",
  "case_file_invalid",
  "invalid_transcript_response",
  "gate_panel_reader_unavailable",
  "claim_uncited",
] as const;

export const BFF_LINEAGE_EDGE_TYPES = [
  "parent",
  "source_strategy_spec",
  "source_dataset",
  "source_run",
  "persona",
  "capital_pool",
  "derived_from",
  "promoted_to",
  "deployed_to",
  "depends_on",
  "produced_by",
  "consumes",
  "evaluates",
  "binds_to",
  "governed_by",
  "strategy",
  "artifact",
  "experiment",
  "dataset",
  "runtime",
  "rebalance",
  "binds",
  "scaffolds",
] as const;

export const BFF_LINEAGE_NODE_TYPES = [
  "strategy",
  "strategy_spec",
  "persona",
  "artifact",
  "execution_bundle",
  "capital_pool",
  "experiment",
  "run",
  "dataset",
  "feature_set",
  "model_weights",
  "evaluation_report",
  "rebalance",
  "deployment",
  "runtime",
  "unknown",
] as const;

const TONE_BADGE_CLASS: Record<EnumTone, string> = {
  success: "status-success",
  running: "status-running",
  pending: "status-pending",
  warning: "status-warning",
  danger: "status-failed",
  paused: "status-paused",
  info: "bg-info/15 text-info border-info/30",
  accent: "bg-accent/15 text-accent border-accent/30",
  neutral: "bg-muted text-muted-foreground border-border",
};

const STATUS_BADGE_OVERRIDES: Record<string, string> = {
  retired: "status-retired",
  superseded: "status-retired",
  archived: "status-retired",
  deprecated: "status-retired",
};

const STATUS_TONE_MAP: Record<string, EnumTone> = {
  // Neutral / Draft / Inactive
  draft: "neutral",
  sandbox: "neutral",
  probation: "neutral",
  candidate: "neutral",
  retired: "neutral",
  superseded: "neutral",
  archived: "neutral",
  deprecated: "neutral",
  unavailable: "neutral",
  unknown: "neutral",
  missing: "neutral",
  unverifiable: "neutral",
  empty: "neutral",
  research_only: "neutral",
  consultable: "neutral",
  paper_owner: "neutral",
  live_owner: "neutral",
  none: "neutral",
  neutral: "neutral",
  not_evaluated: "neutral",
  inconclusive: "neutral",
  recorded: "neutral",

  // Info / Review / Cycle stages / Deliberation
  review: "info",
  in_review: "info",
  under_review: "info",
  paper_running: "info",
  observing: "info",
  orienting: "info",
  deciding: "info",
  acting: "info",
  learning: "info",
  triggered: "info",
  convened: "info",
  in_round: "info",
  round_1: "info",
  round_2: "info",
  synthesizing: "info",
  info: "info",
  submit_reweight_proposal: "info",
  propose_harness_patch: "info",
  sd_persona_meetings_12_2_private_memory_boundary: "info",

  // Accent / Approved / Resolved
  approved: "accent",
  accepted: "accent",
  decided: "accent",
  approval: "accent",
  authorized: "accent",
  eligible: "accent",
  resolved: "accent",
  closed: "neutral",
  concluded: "accent",
  proposals_issued: "accent",
  candidate_created: "accent",
  approved_for_paper_execution: "accent",

  // Success / Healthy / Completed / Executed
  live_running: "success",
  active: "success",
  deployed: "success",
  executed: "success",
  applied: "success",
  completed: "success",
  complete: "success",
  succeeded: "success",
  success: "success",
  healthy: "success",
  ok: "success",
  fresh: "success",
  live: "success",
  ready: "success",
  promoted: "success",
  published: "success",
  passed: "success",
  enabled: "success",
  traceable: "success",
  formal: "success",
  account_session: "success",
  registered: "success",
  good: "success",
  improved: "success",
  available: "success",
  support: "success",
  adopt_eligible: "success",
  read_ok: "success",
  readback_ok: "success",
  smoke_ok: "success",
  datasource_smoke_ok: "success",
  quote_readback_ok: "success",

  // Running / In progress
  running: "running",
  in_progress: "running",
  deploying: "running",
  dispatched: "running",
  capturing: "running",
  processing: "running",
  code_submitted: "running",
  testing: "running",
  connecting: "running",

  // Pending / Queued
  pending: "pending",
  queued: "pending",
  submitted: "pending",
  scheduled: "pending",
  waiting_for_approval: "pending",
  proposed: "pending",
  pending_operator: "pending",
  recommendation: "pending",
  metrics_frozen: "pending",
  ranking_calculated: "pending",
  simulation_ready: "pending",
  scored: "pending",
  declared: "pending",
  not_checked: "pending",
  proposal_waiting_for_operator: "pending",
  review_requested: "pending",

  // Warning / Degraded / Mitigating
  canary_running: "warning",
  empty_fresh: "warning",
  conditional: "warning",
  approve_with_conditions: "warning",
  hold: "warning",
  request_more_research: "warning",
  operator_decision: "warning",
  escalate: "warning",
  escalated: "warning",
  warning: "warning",
  watch: "warning",
  degraded: "warning",
  restricted: "warning",
  stale: "warning",
  partial: "warning",
  fallback: "warning",
  needs_evidence: "warning",
  unresolved_source: "warning",
  incomplete: "warning",
  insufficient_data: "warning",
  mount_unavailable: "warning",
  not_configured: "warning",
  expired: "warning",
  expiry: "warning",
  ttl_expired: "warning",
  retrying: "warning",
  mitigating: "warning",
  investigating: "warning",
  acknowledged: "warning",
  rebalancing: "warning",
  metrics_freezing: "warning",
  open: "warning",
  medium: "warning",
  high: "warning",
  no_proposal: "warning",
  no_action: "warning",
  no_candidate: "warning",
  unverified: "warning",

  // Danger / Failed / Rejected / Critical
  failed: "danger",
  error: "danger",
  rejected: "danger",
  rejection: "danger",
  revoked: "danger",
  critical: "danger",
  breached: "danger",
  blocked: "danger",
  awaiting_intervention: "danger",
  refused: "danger",
  timeout: "danger",
  timed_out: "danger",
  invalidated: "danger",
  disqualified: "danger",
  bad: "danger",
  oppose: "danger",
  veto: "danger",
  vetoed: "danger",
  dead_lettered: "danger",
  evaluation_rejected: "danger",
  insufficient_participants: "danger",

  // Paused / Canceled / Stopped
  paused: "paused",
  suspended: "paused",
  stopped: "paused",
  frozen: "paused",
  canceled: "paused",
  cancelled: "paused",
  rolled_back: "paused",
  skipped: "paused",
  discarded: "paused",
  inactive: "paused",
  disabled: "paused",
  redacted: "paused",
  not_running: "paused",
  idle: "paused",
  unbound: "paused",
  private_memory_withheld: "paused",
  private_interpretation_withheld: "paused",
  raw_control_diff_withheld: "paused",
  management_persona_intent_public_summary: "paused",
  not_submitted: "paused",
};

const KNOWN_STATUS_SET = new Set<string>(BFF_STATUS_VALUES);
const KNOWN_OUTCOME_SET = new Set<string>(BFF_OUTCOME_VALUES);
const KNOWN_ACTION_SET = new Set<string>(BFF_ACTION_VALUES);
const KNOWN_RISK_SET = new Set<string>(BFF_RISK_VALUES);
const KNOWN_REASON_SET = new Set<string>(BFF_REASON_CODES);
const KNOWN_LINEAGE_EDGE_SET = new Set<string>(BFF_LINEAGE_EDGE_TYPES);
const KNOWN_LINEAGE_NODE_TYPE_SET = new Set<string>(BFF_LINEAGE_NODE_TYPES);

/**
 * Fallback English labels used only when no `t` function is supplied or when a key is not present in a custom test mock.
 */
const EN_FALLBACK_STATUS: Record<string, string> = {
  pending: "Pending",
  queued: "Queued",
  dispatched: "Dispatched",
  running: "Running",
  in_progress: "In Progress",
  completed: "Completed",
  complete: "Complete",
  concluded: "Concluded",
  succeeded: "Succeeded",
  success: "Success",
  warning: "Warning",
  failed: "Failed",
  error: "Error",
  canceled: "Canceled",
  cancelled: "Cancelled",
  timeout: "Timed Out",
  timed_out: "Timed Out",
  retrying: "Retrying",
  accepted: "Accepted",
  skipped: "Skipped",
  blocked: "Blocked",
  awaiting_intervention: "Awaiting Intervention",
  paused: "Paused",
  stopped: "Stopped",
  idle: "Idle",
  open: "Open",
  mitigating: "Mitigating",
  investigating: "Investigating",
  acknowledged: "Acknowledged",
  resolved: "Resolved",
  closed: "Closed",
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  scheduled: "Scheduled",
  deploying: "Deploying",
  deployed: "Deployed",
  executed: "Executed",
  applied: "Applied",
  rolled_back: "Rolled Back",
  rejected: "Rejected",
  revoked: "Revoked",
  superseded: "Superseded",
  triggered: "Triggered",
  convened: "Convened",
  in_round: "In Round",
  round_1: "Round 1",
  round_2: "Round 2",
  synthesizing: "Synthesizing",
  refused: "Refused",
  pending_operator: "Pending Operator",
  ready: "Ready",
  empty: "Empty",
  unavailable: "Unavailable",
  unknown: "Unknown",
  sandbox: "Sandbox",
  probation: "Probation",
  candidate: "Candidate",
  review: "In Review",
  in_review: "In Review",
  under_review: "Under Review",
  paper_running: "Paper Running",
  canary_running: "Canary Running",
  live_running: "Live Running",
  active: "Active",
  restricted: "Restricted",
  suspended: "Suspended",
  frozen: "Frozen",
  retired: "Retired",
  deprecated: "Deprecated",
  archived: "Archived",
  invalidated: "Invalidated",
  rebalancing: "Rebalancing",
  metrics_freezing: "Freezing Metrics",
  metrics_frozen: "Metrics Frozen",
  ranking_calculated: "Ranking Calculated",
  simulation_ready: "Simulation Ready",
  testing: "Testing",
  scored: "Scored",
  promoted: "Promoted",
  discarded: "Discarded",
  published: "Published",
  waiting_for_approval: "Awaiting Approval",
  proposed: "Proposed",
  decided: "Decided",
  recommendation: "Recommendation",
  approval: "Approval",
  rejection: "Rejection",
  expiry: "Expired",
  ttl_expired: "TTL Expired",
  research_only: "Research Only",
  consultable: "Consultable",
  paper_owner: "Paper Owner",
  live_owner: "Live Owner",
  declared: "Declared",
  unbound: "Unbound",
  healthy: "Healthy",
  watch: "Watch",
  degraded: "Degraded",
  critical: "Critical",
  ok: "OK",
  fresh: "Fresh",
  live: "Live",
  missing: "Missing",
  unverifiable: "Unverifiable",
  breached: "Breached",
  observing: "Observing",
  orienting: "Orienting",
  deciding: "Deciding",
  acting: "Acting",
  learning: "Learning",
  not_checked: "Not Checked",
  mount_unavailable: "Mount Unavailable",
  authorized: "Authorized",
  account_session: "Account Session",
  capturing: "Capturing",
  processing: "Processing",
  code_submitted: "Code Submitted",
  expired: "Expired",
  registered: "Registered",
  not_configured: "Not Configured",
  inactive: "Inactive",
  enabled: "Enabled",
  disabled: "Disabled",
  traceable: "Traceable",
  redacted: "Redacted",
  stale: "Stale",
  needs_evidence: "Needs Evidence",
  unresolved_source: "Unresolved Source",
  incomplete: "Incomplete",
  partial: "Partial",
  fallback: "Fallback",
  formal: "Formal",
  eligible: "Eligible",
  insufficient_data: "Insufficient Data",
  disqualified: "Disqualified",
  not_running: "Not Running",
  connecting: "Connecting",
  not_submitted: "Not Submitted",
  unverified: "Unverified",
  empty_fresh: "Fresh (0 signals)",
  available: "Available",
  review_requested: "Review Requested",
  support: "Support",
  oppose: "Oppose",
  conditional: "Conditional",
  approve_with_conditions: "Approve with Conditions",
  hold: "Hold",
  request_more_research: "Recommend More Research",
  operator_decision: "Operator Decision Required",
  adopt_eligible: "Eligible for Adoption",
  escalate: "Escalate",
  escalated: "Escalated",
  veto: "Veto",
  vetoed: "Vetoed",
  dead_lettered: "Dead Lettered",
};

const EN_FALLBACK_OUTCOMES: Record<string, string> = {
  in_progress: "In Progress",
  review: "In Review",
  proposals_issued: "Proposals Issued",
  no_proposal: "No Proposal",
  no_action: "No Action",
  concluded: "Concluded",
  refused: "Refused",
  insufficient_participants: "Insufficient Participants",
  ok: "OK",
  rejected: "Rejected",
  candidate_created: "Candidate Created",
  no_candidate: "No Candidate",
  evaluation_rejected: "Evaluation Rejected",
  pending: "Pending",
  good: "Good",
  neutral: "Neutral",
  bad: "Bad",
  improved: "Improved",
  accepted: "Accepted",
  approved: "Approved",
  degraded: "Degraded",
  failed: "Failed",
  passed: "Passed",
  not_evaluated: "Not Evaluated",
  inconclusive: "Inconclusive",
  completed: "Completed",
  succeeded: "Succeeded",
  canceled: "Canceled",
  cancelled: "Cancelled",
  executed: "Executed",
  approved_for_paper_execution: "Approved for Paper Execution",
  submit_reweight_proposal: "Submit Reweight Proposal",
  propose_harness_patch: "Propose Harness Patch",
  recorded: "Recorded",
  operator_decision: "Operator Decision Required",
  adopt_eligible: "Eligible for Adoption",
  request_more_research: "Recommend More Research",
  escalate: "Escalate",
  escalated: "Escalated",
  veto: "Veto",
  vetoed: "Vetoed",
};

const EN_FALLBACK_ACTIONS: Record<string, string> = {
  create: "Create",
  edit: "Edit",
  view: "View",
  delete: "Delete",
  approve: "Approve",
  reject: "Reject",
  deploy: "Deploy",
  rollback: "Rollback",
  suspend: "Suspend",
  retire: "Retire",
  cancel: "Cancel",
  confirm: "Confirm",
  save: "Save",
  reset: "Reset",
  propose_change: "Propose Change",
  promote_live: "Promote to Live",
  promote_paper: "Promote to Paper",
  promote_canary: "Promote to Canary",
  apply_rebalance: "Apply Rebalance",
  back: "Back",
  submit_for_review: "Submit for Review",
  open: "Open",
  submitting: "Submitting…",
  flag_for_review: "Flag for Review",
  freeze: "Freeze",
  unfreeze: "Unfreeze",
  pause: "Pause",
  resume: "Resume",
  archive: "Archive",
  invalidate: "Invalidate",
  promote: "Promote",
  demote: "Demote",
  quarantine: "Quarantine",
  merge: "Merge",
  keep: "Keep",
  escalate: "Escalate",
  request_changes: "Request Changes",
  retry: "Retry",
  refresh: "Refresh",
  advance: "Advance",
  buy: "Buy",
  sell: "Sell",
  hold: "Hold",
  scaffold_spec: "Scaffold Specification",
  run_replication: "Run Replication",
  submit_review: "Submit for Review",
  mark_degraded: "Mark as Degraded",
  replace_strategy: "Replace Strategy",
  retire_live: "Retire Live Strategy",
  rollback_to_paper: "Roll Back to Paper",
};

const EN_FALLBACK_RISK: Record<string, string> = {
  info: "Info",
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
  unavailable: "Unavailable",
  unknown: "Unknown",
  none: "None",
  warning: "Warning",
};

const EN_FALLBACK_REASONS: Record<string, string> = {
  source_unavailable: "The performance source is unavailable",
  source_stale: "The performance source is out of date",
  valuation_unavailable: "No valuation yet",
  valuation_stale: "The latest valuation is out of date",
  valuation_binding_mismatch: "The valuation does not match the current binding",
  comparison_scope_unverified: "The comparison scope has not been verified",
  no_reason_given: "The backend gave no reason",
  "tool_record_unavailable:no_proposal_submitted": "Tool record unavailable: no proposal submitted",
  tool_record_unavailable__no_proposal_submitted: "Tool record unavailable: no proposal submitted",
  tool_record_unavailable: "Tool execution record unavailable",
  no_proposal_submitted: "No proposal submitted in this cycle",
  no_qualification_has_run: "No qualification run has completed yet",
  proposal_rejected: "Proposal rejected during review",
  risk_veto: "Risk veto (proposal failed risk check)",
  runtime_unavailable: "Runtime environment unavailable",
  datasource_unavailable: "Data source unavailable",
  memory_writeback_failed: "Memory writeback failed",
  consultation_unavailable: "Consultation service unavailable",
  execution_blocked: "Execution blocked by governance gate",
  stale_telemetry: "Telemetry data is stale",
  no_active_strategy: "No active strategy bound",
  cycle_timeout: "Autonomous cycle timed out",
  cycle_owner_unavailable: "Cycle owner service unavailable",
  insufficient_cash: "Insufficient cash for order execution",
  missing_binding: "Missing active runtime binding",
  degraded_source: "Upstream data source degraded",
  upstream_degraded: "Upstream producer degraded",
  no_candidate_source: "No candidate source available",
  answer_probe_not_run: "Answer probe has not run yet",
  codex_mount_missing_credentials: "Codex CLI credential mount is missing",
  claude_mount_missing_credentials: "Claude CLI credential mount is missing",
  claude_auth_probe_non_zero_exit: "Claude authentication probe exited with an error",
  codex_auth_probe_non_zero_exit: "Codex authentication probe exited with an error",
  refresh_token_expired: "Refresh token has expired",
  not_configured: "Provider is not configured",
  provider_snapshot: "Provider status snapshot",
  management_ai_bff_audit: "Management AI BFF audit log",
  bff_observed_management_ai_only: "Observed from Management AI BFF traffic only",
  claude_reauth_login_interrupted: "Claude re-authentication login was interrupted",
  claude_reauth_ready_probe_degraded: "Claude re-authentication readiness probe is degraded",
  adapter_probe: "Adapter health probe",
  insufficient_participants: "Insufficient eligible participants to convene meeting",
  weekly_budget_exhausted: "Weekly meeting budget exhausted",
  meeting_type_disabled: "This meeting type is disabled by rule",
  consultation_owner_unavailable: "Consultation owner service is unavailable",
  live_write_gate_closed: "Live write gate is closed",
  meeting_not_found: "Meeting record not found",
  missing_meeting_id: "Missing meeting identifier",
  invalid_owner_response: "Invalid response from owner service",
  meeting_outcome_review: "Requires governance review",
  proposal_waiting_for_operator: "Waiting for operator review",
  cooldown_active: "Meeting cooldown window is active",
  no_eligible_peers: "No eligible peer personas available",
  budget_cap_reached: "Meeting budget cap reached",
  in_progress: "Meeting is currently in progress",
  review: "Routed to governance review",
  proposals_issued: "Governed proposals issued",
  no_proposal: "Concluded with no proposal required",
  no_action: "Concluded with no action required",
  concluded: "Meeting concluded",
  refused: "Meeting refused by governance rule",
  read_ok: "Read healthy",
  readback_ok: "Readback verified",
  smoke_ok: "Smoke check passed",
  datasource_smoke_ok: "Data source smoke check passed",
  quote_readback_ok: "Quote readback verified",
  read_unavailable: "Read endpoint unavailable",
  public_reference_unavailable: "Public reference data unavailable",
  credential_unavailable: "Provider credentials unavailable",
  read_timeout: "Upstream read timed out",
  build_deadline_exceeded: "The update took too long",
  dependency_unavailable: "A data source was unavailable",
  section_error: "The update hit an error",
  capital_read_error: "The capital read failed",
  read_model_building: "The cockpit is still being prepared",
  timeout_fallback: "Using timeout fallback snapshot",
  shadow_not_settled_or_unknown: "Shadow decision not yet settled or unknown",
  agora_owner_unavailable: "Agora owner service unavailable",
  insufficient_capability: "Insufficient capability permission",
  tenant_scope_mismatch: "Tenant scope mismatch",
  policy_redacted: "Redacted by governance policy",
  permission_denied: "Permission denied",
  capability_missing: "Required capability missing",
  private_memory_withheld: "Persona private memory is withheld per governance boundary (SD §12.2)",
  private_interpretation_withheld: "Persona private interpretation is withheld per governance boundary (SD §12.2)",
  raw_control_diff_withheld: "Raw trainer control diff is withheld from audit summary",
  sd_persona_meetings_12_2_private_memory_boundary: "Only session facts are shown; private memory and private interpretations are withheld (SD §12.2)",
  management_persona_intent_public_summary: "Public summary policy applied",
  no_workshop_strategies: "No Strategy Workshop strategies",
  no_trader_meetings: "No meetings convened by this trader",
  no_current_rows: "No current rows",
  workshop_store_unavailable: "Strategy Workshop store unavailable",
  operator_decision: "Operator decision required",
  adopt_eligible: "Eligible for adoption (approved)",
  request_more_research: "Recommend more research",
  escalate: "Escalate for operator decision",
  vetoed: "Vetoed by reviewer",
  no_panel_transcript: "No review panel transcript recorded",
  gate_decision_not_recorded: "Review panel conclusion not recorded",
  no_case_file_recorded: "No decision case file recorded",
  case_file_invalid: "Decision case file is invalid",
  invalid_transcript_response: "Review panel transcript response is invalid",
  gate_panel_reader_unavailable: "Review panel reader is unavailable",
  claim_uncited: "Claim did not cite any case-file item",
};

const EN_FALLBACK_LINEAGE_EDGES: Record<string, string> = {
  parent: "Parent",
  source_strategy_spec: "Source Strategy Spec",
  source_dataset: "Source Dataset",
  source_run: "Source Run",
  persona: "Persona",
  capital_pool: "Capital Pool",
  derived_from: "Derived From",
  promoted_to: "Promoted To",
  deployed_to: "Deployed To",
  depends_on: "Depends On",
  produced_by: "Produced By",
  consumes: "Consumes",
  evaluates: "Evaluates",
  binds_to: "Binds To",
  governed_by: "Governed By",
  strategy: "Strategy",
  artifact: "Artifact",
  experiment: "Experiment",
  dataset: "Dataset",
  runtime: "Runtime",
  rebalance: "Rebalance",
  binds: "Binds",
  scaffolds: "Scaffolds",
};

const EN_FALLBACK_LINEAGE_NODE_TYPES: Record<string, string> = {
  strategy: "Strategy",
  strategy_spec: "Strategy",
  persona: "Persona",
  artifact: "Artifact",
  execution_bundle: "Artifact",
  capital_pool: "Capital Pool",
  experiment: "Experiment",
  run: "Experiment",
  dataset: "Dataset",
  feature_set: "Feature Set",
  model_weights: "Model Weights",
  evaluation_report: "Evaluation Report",
  rebalance: "Rebalance",
  deployment: "Deployment",
  runtime: "Runtime",
  unknown: "Object",
};

export function isNanLike(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "number") return !Number.isFinite(value);
  const trimmed = String(value).trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  return lower === "nan" || lower === "undefined" || lower === "null";
}

export function sanitizeRawText(value: unknown): string | undefined {
  if (isNanLike(value)) return undefined;
  const trimmed = String(value).trim();
  if (trimmed === "—" || trimmed === "-") return undefined;
  return trimmed;
}

const KNOWN_TRANSLATION_KEY_PREFIXES = new Set([
  "errors",
  "app",
  "ui",
  "env",
  "topbar",
  "nav",
  "groups",
  "performanceCenter",
  "rankingsCenter",
  "meetingsCenter",
  "governanceDecisions",
  "commandPalette",
  "promotionAllocation",
  "v5",
  "risk",
  "status",
  "actions",
  "confirm",
  "common",
  "tradeJourneys",
  "detail",
  "permission",
  "inspector",
  "daily",
  "memoryReview",
  "skill",
  "tool",
  "mcp",
  "strategy",
  "runtime",
  "notifications",
  "jobs",
  "lineage",
  "commandCenter",
  "riskCenter",
  "incident",
  "governance",
  "handoff",
  "caseFile",
  "committee",
  "signal",
  "table",
  "section",
  "table_actions",
  "toast",
  "empty",
  "audit",
  "page",
  "filter",
  "approval",
  "lifecycle",
  "rebalance",
  "persona",
  "capital",
  "capitalPool",
  "confirmDialog",
  "agora",
  "artifact",
  "deployment",
  "evolution",
  "ranking",
  "rankingFormula",
  "research",
  "qa",
  "realtime",
  "strategyDetail",
  "settings",
  "lineageExplorer",
  "knowledge",
  "postmortem",
  "rankingDashboard",
  "workflows",
  "hooks",
  "discovery",
  "alphaFactory",
  "studios",
  "phase13",
  "phase21",
  "entityCreate",
  "oversight",
  "oneRing",
  "personaFleet",
  "humanInbox",
  "tradingPulse",
  "evolutionJournal",
  "evidence",
  "personaIntent",
  "readiness",
  "mgmt",
  "capabilities",
  "enumLabels",
]);

/**
 * Detects whether a rendered string matches a raw dot-separated i18n translation key pattern
 * (e.g. `capabilities.actions.disabledReason` or `status.completed`).
 */
export function isTranslationKeyLike(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes(" ") || trimmed.includes("/")) return false;
  const match = /^([a-z][a-zA-Z0-9_]*)(?:\.([a-zA-Z0-9_-]+)){1,6}$/.exec(trimmed);
  if (!match) return false;
  const prefix = match[1];
  return KNOWN_TRANSLATION_KEY_PREFIXES.has(prefix);
}

export function normalizeEnumKey(value: unknown): string {
  const clean = sanitizeRawText(value);
  if (!clean) return "";
  return clean
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function humanizeEnumToken(token: string): string {
  return token
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function statusTone(value: unknown): EnumTone {
  const key = normalizeEnumKey(value);
  if (!key) return "neutral";
  return STATUS_TONE_MAP[key] ?? "neutral";
}

export function statusBadgeClass(value: unknown): string {
  const key = normalizeEnumKey(value);
  if (!key) return "border-dashed bg-muted/40 text-muted-foreground";
  if (STATUS_BADGE_OVERRIDES[key]) return STATUS_BADGE_OVERRIDES[key];
  const tone = statusTone(key);
  return TONE_BADGE_CLASS[tone];
}

export function resolveEnumLabel(
  category: EnumCategory,
  value: unknown,
  t?: TranslateFn,
): ResolvedEnumLabel {
  const raw = sanitizeRawText(value);
  if (!raw) {
    return {
      label: "—",
      code: "",
      tone: "neutral",
      badgeClass: "border-dashed bg-muted/40 text-muted-foreground",
      isKnown: false,
    };
  }

  const key = normalizeEnumKey(raw);
  const tone = STATUS_TONE_MAP[key] ?? "neutral";
  const badgeClass = STATUS_BADGE_OVERRIDES[key] ?? TONE_BADGE_CLASS[tone];

  if (category === "status") {
    const isKnown = KNOWN_STATUS_SET.has(key);
    const fallback = EN_FALLBACK_STATUS[key] ?? humanizeEnumToken(raw);
    const label = t ? t(`status.${key}`, { defaultValue: fallback }) : fallback;
    return { label, code: raw, tone, badgeClass, isKnown };
  }

  if (category === "outcome") {
    const isKnown = KNOWN_OUTCOME_SET.has(key) || KNOWN_STATUS_SET.has(key);
    const fallback =
      EN_FALLBACK_OUTCOMES[key] ??
      EN_FALLBACK_STATUS[key] ??
      EN_FALLBACK_REASONS[key] ??
      humanizeEnumToken(raw);
    const label = t
      ? t(`enumLabels.outcomes.${key}`, {
          defaultValue: t(`status.${key}`, { defaultValue: fallback }),
        })
      : fallback;
    return { label, code: raw, tone, badgeClass, isKnown };
  }

  if (category === "action") {
    const isKnown = KNOWN_ACTION_SET.has(key);
    const fallback = EN_FALLBACK_ACTIONS[key] ?? humanizeEnumToken(raw);
    const camelKey = key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    const label = t
      ? t(`enumLabels.actions.${key}`, {
          defaultValue: t(`actions.${camelKey}`, { defaultValue: fallback }),
        })
      : fallback;
    return { label, code: raw, tone, badgeClass, isKnown };
  }

  if (category === "risk") {
    const isKnown = KNOWN_RISK_SET.has(key);
    const fallback = EN_FALLBACK_RISK[key] ?? humanizeEnumToken(raw);
    const label = t ? t(`risk.${key}`, { defaultValue: fallback }) : fallback;
    return { label, code: raw, tone, badgeClass, isKnown };
  }

  if (category === "lineageEdge") {
    const isKnown = KNOWN_LINEAGE_EDGE_SET.has(key);
    const fallback = EN_FALLBACK_LINEAGE_EDGES[key] ?? humanizeEnumToken(raw);
    const label = t ? t(`enumLabels.lineageEdges.${key}`, { defaultValue: fallback }) : fallback;
    return { label, code: raw, tone, badgeClass, isKnown };
  }

  if (category === "lineageNodeType") {
    const nodeTypeKey = raw
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    const isKnown = KNOWN_LINEAGE_NODE_TYPE_SET.has(nodeTypeKey);
    const fallback = EN_FALLBACK_LINEAGE_NODE_TYPES[nodeTypeKey] ?? humanizeEnumToken(raw);
    const label = t ? t(`enumLabels.lineageNodeTypes.${nodeTypeKey}`, { defaultValue: fallback }) : fallback;
    return { label, code: raw, tone, badgeClass, isKnown };
  }

  // category === "reason"
  const i18nReasonKey = key.replace(/:/g, "__");
  const isKnown =
    KNOWN_REASON_SET.has(key) ||
    KNOWN_REASON_SET.has(i18nReasonKey) ||
    (key.includes(":") &&
      key
        .split(":")
        .every((part) => KNOWN_REASON_SET.has(part.trim()) || KNOWN_STATUS_SET.has(part.trim())));

  let fallback = EN_FALLBACK_REASONS[key] ?? EN_FALLBACK_REASONS[i18nReasonKey];
  if (!fallback && key.includes(":")) {
    const parts = key.split(":").map((part) => {
      const p = part.trim();
      return EN_FALLBACK_REASONS[p] ?? EN_FALLBACK_STATUS[p] ?? humanizeEnumToken(p);
    });
    fallback = parts.join(": ");
  }
  if (!fallback) {
    fallback = EN_FALLBACK_OUTCOMES[key] ?? EN_FALLBACK_STATUS[key] ?? raw;
  }

  let label: string;
  if (t) {
    if (
      key.includes(":") &&
      !(key in EN_FALLBACK_REASONS) &&
      !(i18nReasonKey in EN_FALLBACK_REASONS)
    ) {
      label = key
        .split(":")
        .map((part) => {
          const p = part.trim();
          const pFallback = EN_FALLBACK_REASONS[p] ?? EN_FALLBACK_STATUS[p] ?? humanizeEnumToken(p);
          return t(`enumLabels.reasons.${p}`, { defaultValue: pFallback });
        })
        .join(" · ");
    } else {
      label = t(`enumLabels.reasons.${i18nReasonKey}`, { defaultValue: fallback });
    }
  } else {
    label = fallback;
  }

  return { label, code: raw, tone, badgeClass, isKnown };
}

export function statusLabel(value: unknown, t?: TranslateFn): string {
  return resolveEnumLabel("status", value, t).label;
}

export function outcomeLabel(value: unknown, t?: TranslateFn): string {
  return resolveEnumLabel("outcome", value, t).label;
}

export function actionLabel(value: unknown, t?: TranslateFn): string {
  return resolveEnumLabel("action", value, t).label;
}

export function riskLabel(value: unknown, t?: TranslateFn): string {
  return resolveEnumLabel("risk", value, t).label;
}

export function lineageEdgeLabel(value: unknown, t?: TranslateFn): string {
  return resolveEnumLabel("lineageEdge", value, t).label;
}

export function lineageNodeTypeLabel(value: unknown, t?: TranslateFn): string {
  return resolveEnumLabel("lineageNodeType", value, t).label;
}

export function shortLineageNodeId(value: unknown): string {
  const raw = sanitizeRawText(value);
  if (!raw) return "";
  const hexMatch = /(?:^|[-_:])([0-9a-f]{12,64})(?:[-_:](v\d+|[0-9]{1,4}))?$/i.exec(raw);
  if (hexMatch) {
    const shortHex = hexMatch[1].slice(0, 8);
    const verSuffix = hexMatch[2] ? `-${hexMatch[2]}` : "";
    const baselinePrefix = /(?:^|[-_:])baseline[-_:]/i.test(raw) ? "baseline-" : "";
    return `${baselinePrefix}${shortHex}${verSuffix}`;
  }
  if (raw.length <= 16) return raw;
  const parts = raw.split(/[-_:]/).filter(Boolean);
  if (parts.length >= 2) {
    const tail = parts.slice(-2).join("-");
    if (tail.length <= 16) return tail;
  }
  return raw.slice(-12);
}

export interface LineageNodeDisplayInput {
  id?: string | null;
  label?: string | null;
  type?: string | null;
  display_name?: string | null;
  displayName?: string | null;
  name_missing?: boolean | null;
  nameMissing?: boolean | null;
}

export function resolveLineageNodeLabel(
  input: LineageNodeDisplayInput,
  t?: TranslateFn,
): string {
  const rawId = sanitizeRawText(input.id) ?? "";
  const displayName = sanitizeRawText(input.display_name ?? input.displayName);
  const rawLabel = sanitizeRawText(input.label);
  const isMissing = input.name_missing === true || input.nameMissing === true;

  if (!isMissing && displayName && displayName !== rawId) {
    return displayName;
  }
  if (!isMissing && rawLabel && rawLabel !== rawId) {
    return rawLabel;
  }

  const kindLabel = lineageNodeTypeLabel(input.type || "unknown", t);
  const shortId = shortLineageNodeId(rawId || rawLabel);
  return shortId ? `${kindLabel} ${shortId}` : kindLabel;
}

export function reasonCodeLabel(value: unknown, t?: TranslateFn): string {
  return resolveEnumLabel("reason", value, t).label;
}

export function reasonCodeDisplay(value: unknown, t?: TranslateFn): ReasonCodeDisplay {
  const raw = sanitizeRawText(value);
  if (!raw) {
    return {
      text: "—",
      code: undefined,
      tone: "neutral",
      badgeClass: TONE_BADGE_CLASS.neutral,
      isKnown: false,
    };
  }
  const resolved = resolveEnumLabel("reason", raw, t);
  return {
    text: resolved.label,
    code: raw,
    tone: resolved.tone,
    badgeClass: resolved.badgeClass,
    isKnown: resolved.isKnown,
  };
}

export function outcomeDisplay(value: unknown, t?: TranslateFn): ReasonCodeDisplay {
  const raw = sanitizeRawText(value);
  if (!raw) {
    return {
      text: "—",
      code: undefined,
      tone: "neutral",
      badgeClass: TONE_BADGE_CLASS.neutral,
      isKnown: false,
    };
  }
  const resolved = resolveEnumLabel("outcome", raw, t);
  return {
    text: resolved.label,
    code: raw,
    tone: resolved.tone,
    badgeClass: resolved.badgeClass,
    isKnown: resolved.isKnown,
  };
}

/**
 * Meeting-specific REVIEW outcome wording (FE-MEETING-REVIEW-OUTCOME-LABEL-20261201).
 *
 * Per SD_PERSONA_MEETINGS_2026-11-15 §5 M4 a meeting REVIEW outcome means the
 * chair conclusion was empty or unreadable, no proposal was produced and the
 * meeting waits in the Human Inbox for an operator disposition (§11.3). It is
 * never a governance ticket, so the shared `enumLabels.reasons.review` /
 * `enumLabels.outcomes.review` labels ("routed to governance review") are not
 * used for meetings. Those shared labels stay unchanged for their other callers.
 */
export interface MeetingReviewOperatorReviewInput {
  status?: string | null;
  disposition?: string | null;
  reviewed_at?: string | null;
}

export interface MeetingReviewOutcomeDisplay {
  text: string;
  code: string;
  state: "awaiting_disposition" | "disposed";
  disposition: string | null;
  dispositionText: string | null;
  reviewedAt: string | null;
}

export function isMeetingReviewOutcome(value: unknown): boolean {
  return (sanitizeRawText(value) ?? "").toUpperCase() === "REVIEW";
}

export function meetingReviewOutcomeDisplay(
  outcome: unknown,
  operatorReview: MeetingReviewOperatorReviewInput | null | undefined,
  t?: TranslateFn,
): MeetingReviewOutcomeDisplay {
  const code = sanitizeRawText(outcome) || "REVIEW";
  const status = (sanitizeRawText(operatorReview?.status) ?? "").toLowerCase();
  if (operatorReview && status === "reviewed") {
    const disposition = sanitizeRawText(operatorReview.disposition) || "closed_no_proposal";
    const dispositionFallback =
      disposition === "closed_no_proposal" ? "Reviewed and closed with no proposal" : disposition;
    const dispositionText = t
      ? t(`meetingsCenter.reviewOutcome.dispositions.${disposition}`, {
          defaultValue: reasonCodeLabel(disposition, t) || dispositionFallback,
        })
      : dispositionFallback;
    const reviewedAt = sanitizeRawText(operatorReview.reviewed_at) || null;
    const text = reviewedAt
      ? t
        ? t("meetingsCenter.reviewOutcome.disposedAt", {
            disposition: dispositionText,
            time: reviewedAt,
            defaultValue: `${dispositionText} (${reviewedAt})`,
          })
        : `${dispositionText} (${reviewedAt})`
      : dispositionText;
    return { text, code, state: "disposed", disposition, dispositionText, reviewedAt };
  }
  const awaitingFallback = "Chair conclusion unreadable; awaiting operator disposition";
  const text = t
    ? t("meetingsCenter.reviewOutcome.awaitingDisposition", { defaultValue: awaitingFallback })
    : awaitingFallback;
  return {
    text,
    code,
    state: "awaiting_disposition",
    disposition: null,
    dispositionText: null,
    reviewedAt: null,
  };
}

export function notReportedLabel(t?: TranslateFn): string {
  if (!t) return "Not reported";
  return t("common.notReported", {
    defaultValue: t("governanceDecisions.capitalNotReported", { defaultValue: "未回報" }),
  });
}

// --- Folded domain maps (PostmortemLibrary, governanceDecisionState, Lists) ---

export function postmortemStatusLabel(status: string | undefined, t: TranslateFn): string {
  const key = normalizeEnumKey(status);
  if (!key) return "—";
  if (key === "draft" || key === "review" || key === "approved" || key === "published") {
    return t(`postmortem.status.${key}`, { defaultValue: statusLabel(key, t) });
  }
  return statusLabel(key, t);
}

export const GOVERNANCE_DECISION_STATES = [
  "recommendation",
  "review",
  "approval",
  "rejection",
  "expiry",
  "blocked",
  "applied",
  "superseded",
] as const;

export type GovernanceDecisionState = (typeof GOVERNANCE_DECISION_STATES)[number];

const GOVERNANCE_STATUS_ALIASES: Record<string, GovernanceDecisionState> = {
  draft: "recommendation",
  recommendation: "recommendation",
  recommended: "recommendation",
  proposed: "recommendation",
  candidate: "recommendation",
  pending: "review",
  queued: "review",
  review: "review",
  in_review: "review",
  under_review: "review",
  waiting_for_approval: "review",
  submitted: "review",
  approve: "approval",
  approved: "approval",
  approval: "approval",
  accepted: "approval",
  decided: "approval",
  reject: "rejection",
  rejected: "rejection",
  rejection: "rejection",
  denied: "rejection",
  revoked: "rejection",
  expire: "expiry",
  expired: "expiry",
  expiry: "expiry",
  ttl_expired: "expiry",
  timed_out: "expiry",
  timeout: "expiry",
  blocked: "blocked",
  applied: "applied",
  deployed: "applied",
  executed: "applied",
  completed: "applied",
  active: "applied",
  superseded: "superseded",
  replaced: "superseded",
  supersededby: "superseded",
};

export function normalizeGovernanceDecisionState(
  raw: string | undefined | null,
): GovernanceDecisionState | null {
  const key = normalizeEnumKey(raw);
  if (!key) return null;
  return GOVERNANCE_STATUS_ALIASES[key] ?? null;
}

export interface GovernanceDecisionStateInput {
  status?: string | null;
  canProceed?: boolean;
  canDecide?: boolean;
  blockingReasons?: string[] | null;
}

export function deriveGovernanceDecisionState(
  item: GovernanceDecisionStateInput,
): GovernanceDecisionState {
  if (item.canProceed === false && (item.blockingReasons?.length ?? 0) > 0) {
    return "blocked";
  }
  const normalized = normalizeGovernanceDecisionState(item.status);
  if (normalized) return normalized;
  return item.canDecide === false ? "recommendation" : "review";
}

export function governanceDecisionStateLabel(
  state: GovernanceDecisionState,
  t: TranslateFn,
): string {
  return t(`governanceDecisions.states.${state}`, {
    defaultValue: statusLabel(state, t),
  });
}

const REBALANCE_WORKFLOW_MAP: Record<string, string> = {
  draft: "recommendation",
  metrics_freezing: "recommendation",
  metrics_frozen: "recommendation",
  ranking_calculated: "recommendation",
  simulation_ready: "recommendation",
  review: "review",
  pending: "review",
  approved: "approved",
  rebalancing: "applied",
  deployed: "applied",
  completed: "applied",
  applied: "applied",
  executed: "applied",
  paused: "blocked",
  rejected: "blocked",
  failed: "blocked",
  blocked: "blocked",
  retired: "superseded",
  superseded: "superseded",
};

export function rebalanceWorkflowLabel(
  state: string | undefined,
  t: TranslateFn,
): string {
  const norm = normalizeEnumKey(state);
  const key = REBALANCE_WORKFLOW_MAP[norm] ?? "unknown";
  return t(`promotionAllocation.rebalanceWorkflow.${key}`, {
    defaultValue: statusLabel(key, t),
  });
}

export type StrategyOperationalStatus =
  | "running"
  | "idle"
  | "retired"
  | "unbound"
  | "unknown";

export function normalizeStrategyOperationalStatus(
  value: unknown,
): StrategyOperationalStatus | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (
    trimmed === "running" ||
    trimmed === "idle" ||
    trimmed === "retired" ||
    trimmed === "unbound" ||
    trimmed === "unknown"
  ) {
    return trimmed;
  }
  return "unknown";
}

export function strategyOperationalStatusClass(
  status: StrategyOperationalStatus,
): string {
  if (status === "running") return "border-status-success/40 text-status-success";
  if (status === "unknown") return "border-status-warning/40 text-status-warning";
  if (status === "idle") return "border-border text-foreground";
  return "border-muted text-muted-foreground";
}

// --- FE-REGISTRY-LISTS-CURRENT-FIRST-20261125 --------------------------------
// Runtime status (BFF-STRATEGY-METRICS-RUNTIME-20261125 `runtimeStatus`), the
// recorded metric reason (`metricsReason`), registry list scope (`listScope` /
// `list_scope`, BFF-PERSONA-ARTIFACT-LIST-SCOPE-20261125) and artifact kind /
// source words. Every helper returns `undefined` when the field is absent so
// pages stay usable against an older BFF that does not send it.

export const STRATEGY_RUNTIME_STATUSES = [
  "running",
  "paused_market_input",
  "paused_operator",
  "none",
  "unknown",
] as const;
export type StrategyRuntimeStatus = (typeof STRATEGY_RUNTIME_STATUSES)[number];

export function normalizeStrategyRuntimeStatus(value: unknown): StrategyRuntimeStatus | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return undefined;
  return (STRATEGY_RUNTIME_STATUSES as readonly string[]).includes(trimmed)
    ? (trimmed as StrategyRuntimeStatus)
    : "unknown";
}

export function strategyRuntimeStatusClass(status: StrategyRuntimeStatus): string {
  if (status === "running") return "border-status-success/40 text-status-success";
  if (status === "paused_market_input" || status === "paused_operator") {
    return "border-status-warning/40 text-status-warning";
  }
  if (status === "unknown") return "border-status-warning/40 text-status-warning";
  return "border-muted text-muted-foreground";
}

const KNOWN_RUNTIME_REASON_KEYS = new Set([
  "runtime_bindings_unavailable",
  "runtime_truth_unavailable",
  "scope_unavailable",
]);

/**
 * Plain sentence for `runtimeStatusReason`. The raw code is returned next to
 * the sentence so the cell can keep it as a tooltip; it is never the only text.
 */
export function strategyRuntimeReasonText(
  reason: unknown,
  t: TranslateFn,
): { text: string; code: string } | undefined {
  if (typeof reason !== "string" || !reason.trim()) return undefined;
  const code = reason.trim();
  const lower = code.toLowerCase();
  if (lower.startsWith("market_input_")) {
    return { text: t("strategy.runtimeReason.marketInput"), code };
  }
  if (lower.startsWith("binding_status_")) {
    return {
      text: t("strategy.runtimeReason.bindingStatus", { status: lower.slice("binding_status_".length) }),
      code,
    };
  }
  if (KNOWN_RUNTIME_REASON_KEYS.has(lower)) {
    return { text: t(`strategy.runtimeReason.${lower}`), code };
  }
  return { text: t("strategy.runtimeReason.other"), code };
}

const KNOWN_METRICS_REASONS = new Set([
  "no_fills",
  "marks_unavailable",
  "no_admitted_binding",
  "not_observed",
  "stale",
  "runtime_bindings_unavailable",
  "runtime_truth_unavailable",
  "scope_unavailable",
  "source_unavailable",
]);

/** Plain words for a recorded `metricsReason` such as `no_fills`. */
export function strategyMetricsReasonText(
  reason: unknown,
  t: TranslateFn,
): { text: string; code: string } | undefined {
  if (typeof reason !== "string" || !reason.trim()) return undefined;
  const code = reason.trim();
  const lower = code.toLowerCase();
  if (KNOWN_METRICS_REASONS.has(lower)) {
    return { text: t(`strategy.metricsReason.${lower}`), code };
  }
  return { text: code, code };
}

export const REGISTRY_LIST_SCOPES = ["current", "test", "retired", "research", "unbound", "unknown"] as const;
export type RegistryListScope = (typeof REGISTRY_LIST_SCOPES)[number];

/**
 * Reads `listScope` / `list_scope`. A missing or unrecognised value is
 * `unknown`: the list keeps such rows on the default (current) view so nothing
 * disappears when the BFF field is absent or the persona directory was down.
 */
export function normalizeRegistryListScope(row: unknown): RegistryListScope {
  if (!row || typeof row !== "object") return "unknown";
  const record = row as { listScope?: unknown; list_scope?: unknown };
  const raw = record.listScope ?? record.list_scope;
  if (typeof raw !== "string") return "unknown";
  const lower = raw.trim().toLowerCase();
  return (REGISTRY_LIST_SCOPES as readonly string[]).includes(lower)
    ? (lower as RegistryListScope)
    : "unknown";
}

const KNOWN_ARTIFACT_KINDS = new Set([
  "execution_bundle",
  "strategy_spec",
  "factor_eval_report",
  "backtest_report",
  "model",
  "dataset",
  "report",
  "container",
]);

function humanizeCode(code: string): string {
  const words = code.replace(/[_\-.]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : code;
}

/** Artifact `kind` as words; the raw code is kept for the tooltip. */
export function artifactKindText(kind: unknown, t: TranslateFn): { text: string; code: string } | undefined {
  if (typeof kind !== "string" || !kind.trim()) return undefined;
  const code = kind.trim();
  const lower = code.toLowerCase();
  if (KNOWN_ARTIFACT_KINDS.has(lower)) {
    return { text: t(`artifact.kindLabel.${lower}`), code };
  }
  return { text: humanizeCode(code), code };
}

/** Artifact `source_kind` as words; the raw code is kept for the tooltip. */
export function artifactSourceText(source: unknown, t: TranslateFn): { text: string; code: string } | undefined {
  if (typeof source !== "string" || !source.trim()) return undefined;
  const code = source.trim();
  const lower = code.toLowerCase();
  if (lower === "registry") return { text: t("artifact.sources.registry"), code };
  if (lower === "research_run_output" || lower === "research") {
    return { text: t("artifact.sources.research_run_output"), code };
  }
  return { text: humanizeCode(code), code };
}

export const KNOWN_PERSONA_ARCHETYPES = ["momentum", "generalist", "agora_servant"] as const;
export type KnownPersonaArchetype = (typeof KNOWN_PERSONA_ARCHETYPES)[number];

export interface PersonaArchetypeDisplay {
  text: string;
  tooltip: string;
  code?: string;
  isSentence: boolean;
  isKnown: boolean;
}

/**
 * FE-PERSONA-LIST-PLAIN-WORDS-20261125 — Recorded persona archetype codes
 * (`momentum`, `generalist`, `agora_servant`) are shown as localized words with
 * the raw code as tooltip; an unknown code is shown as it is; a value that is a
 * sentence and not a code is flagged `isSentence: true` so the cell renders one
 * line cut with an ellipsis and the full text as tooltip.
 */
export function personaArchetypeText(
  archetype: unknown,
  t: TranslateFn,
): PersonaArchetypeDisplay | undefined {
  if (typeof archetype !== "string" || !archetype.trim()) return undefined;
  const raw = archetype.trim();
  const lower = raw.toLowerCase();
  if ((KNOWN_PERSONA_ARCHETYPES as readonly string[]).includes(lower)) {
    return {
      text: t(`registryLists.personaType.${lower}`),
      tooltip: raw,
      code: raw,
      isSentence: false,
      isKnown: true,
    };
  }
  if (/\s/.test(raw)) {
    return {
      text: raw,
      tooltip: raw,
      isSentence: true,
      isKnown: false,
    };
  }
  return {
    text: raw,
    tooltip: raw,
    code: raw,
    isSentence: false,
    isKnown: false,
  };
}

export interface OwnerCellDisplay {
  text: string;
  full: string;
}

const SHARED_OWNER_PREFIX = /^pantheon-(?:dev|staging|prod)-(.+)$/i;

/**
 * FE-PERSONA-LIST-PLAIN-WORDS-20261125 — Shows the part of an owner ID that
 * tells owners apart (without the shared `pantheon-dev-` prefix) while keeping
 * the full ID for the tooltip.
 */
export function shortOwnerText(owner: unknown): OwnerCellDisplay | undefined {
  if (typeof owner !== "string" || !owner.trim()) return undefined;
  const full = owner.trim();
  const match = SHARED_OWNER_PREFIX.exec(full);
  const text = match && match[1].trim() ? match[1].trim() : full;
  return { text, full };
}

const KNOWN_STRATEGY_LIFECYCLE_VALUES = new Set([
  "discovered",
  "scaffolded",
  "replicated",
  "approved",
  "paper",
  "live",
  "degraded",
  "replaced",
  "retired",
  "archived",
]);

export function strategyLifecycleLabel(
  lifecycle: string | undefined | null,
  t: TranslateFn,
): string {
  const raw = typeof lifecycle === "string" ? lifecycle.trim().toLowerCase() : "";
  if (!raw) return "—";
  if (KNOWN_STRATEGY_LIFECYCLE_VALUES.has(raw)) {
    return t(`strategyDetail.tripleState.lifecycleValues.${raw}`);
  }
  return statusLabel(raw, t);
}

const KNOWN_STRATEGY_REVIEW_VALUES = new Set([
  "none",
  "pending",
  "changes_requested",
  "approved",
]);

export function strategyReviewLabel(
  review: string | undefined | null,
  t: TranslateFn,
): string {
  const raw = typeof review === "string" ? review.trim().toLowerCase() : "";
  if (!raw) return t("strategyDetail.tripleState.reviewValues.none");
  if (KNOWN_STRATEGY_REVIEW_VALUES.has(raw)) {
    return t(`strategyDetail.tripleState.reviewValues.${raw}`);
  }
  return statusLabel(raw, t);
}

export function strategyDeploymentLabel(
  deployment: string | undefined | null,
  t: TranslateFn,
  options?: { runsThroughPersonaPool?: boolean },
): string {
  const raw = typeof deployment === "string" ? deployment.trim().toLowerCase() : "";
  if (!raw || raw === "none" || raw === "not_deployed") {
    return options?.runsThroughPersonaPool
      ? t("strategyDetail.tripleState.deploymentValues.persona_pool")
      : t("strategyDetail.tripleState.deploymentValues.none");
  }
  if (raw === "paper_running" || raw === "paper_active") {
    return t("strategyDetail.tripleState.deploymentValues.paper_running");
  }
  if (raw === "live_running") {
    return t("strategyDetail.tripleState.deploymentValues.live_running");
  }
  if (raw === "stopped") {
    return t("strategyDetail.tripleState.deploymentValues.stopped");
  }
  if (raw === "rollback_required") {
    return t("strategyDetail.tripleState.deploymentValues.rollback_required");
  }
  return statusLabel(raw, t);
}

// --- BFF-owned display names & localized incident summaries (RC6 WP6.1/6.2) ---
// Per docs/bff/KW-02-research-notes.md, the frontend never resolves a display
// name from a raw id itself; it consumes only the display name and name_missing
// flag returned by the BFF.

export interface BffSubjectDisplayInput {
  id?: string | null;
  displayName?: string | null;
  nameMissing?: boolean | null;
}

export interface ResolvedBffSubjectDisplay {
  primaryText: string;
  secondaryId?: string;
  rawId?: string;
  hasDisplayName: boolean;
  nameMissing: boolean;
  nameMissingLabel?: string;
  nameMissingBadgeLabel?: string;
}

function translateOrFallback(
  t: TranslateFn | undefined,
  key: string,
  fallback: string,
  params: Record<string, unknown> = {},
): string {
  if (!t) return fallback;
  const out = t(key, { ...params, defaultValue: fallback });
  if (typeof out === "string" && out.trim() && out !== key) return out;
  return fallback;
}

export function nameMissingLabel(t?: TranslateFn): string {
  return translateOrFallback(t, "common.nameMissing", "Name missing");
}

export function resolveBffSubjectDisplay(
  input: BffSubjectDisplayInput,
  t?: TranslateFn,
): ResolvedBffSubjectDisplay {
  const rawId = sanitizeRawText(input.id) || undefined;
  const cleanDisplay = sanitizeRawText(input.displayName) || undefined;
  const isMissing = input.nameMissing === true;

  if (!rawId && !cleanDisplay) {
    return {
      primaryText: "—",
      secondaryId: undefined,
      rawId: undefined,
      hasDisplayName: false,
      nameMissing: false,
    };
  }

  if (isMissing) {
    const primaryText = rawId || cleanDisplay || "—";
    const secondaryId =
      cleanDisplay && rawId && cleanDisplay !== rawId ? rawId : undefined;
    const badge = nameMissingLabel(t);
    return {
      primaryText,
      secondaryId,
      rawId: rawId || cleanDisplay,
      hasDisplayName: false,
      nameMissing: true,
      nameMissingLabel: badge,
      nameMissingBadgeLabel: badge,
    };
  }

  const primaryText = cleanDisplay || rawId || "—";
  const secondaryId =
    cleanDisplay && rawId && cleanDisplay !== rawId ? rawId : undefined;
  return {
    primaryText,
    secondaryId,
    rawId: rawId || cleanDisplay,
    hasDisplayName: Boolean(cleanDisplay && (!rawId || cleanDisplay !== rawId)),
    nameMissing: false,
  };
}

export function isRawEvidenceSummaryText(value: unknown): boolean {
  const text = sanitizeRawText(value);
  if (!text) return false;
  return /^alerts=[A-Za-z0-9_.:-]+(?:,[A-Za-z0-9_.:-]+)*$/i.test(text);
}

const COMPARATOR_SYMBOLS: Record<string, string> = {
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  eq: "=",
  neq: "!=",
  abs_gt: "|x| >",
  abs_gte: "|x| >=",
};

function formatNumericMetricValue(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    const abs = Math.abs(value);
    if (abs > 0 && abs < 0.0001) return value.toExponential(2);
    return Number(value.toFixed(4)).toString();
  }
  const text = sanitizeRawText(value);
  if (!text) return "";
  const parsed = Number(text);
  if (Number.isFinite(parsed)) {
    return Number(parsed.toFixed(4)).toString();
  }
  return text;
}

function parseFiniteMetricNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function computeThresholdDeltaText(
  observed: unknown,
  threshold: unknown,
  t?: TranslateFn,
): string {
  const obsNum = parseFiniteMetricNumber(observed);
  const thrNum = parseFiniteMetricNumber(threshold);
  if (obsNum === null || thrNum === null) return "";
  const rawDiff = Math.abs(obsNum) - Math.abs(thrNum);
  const diff = Number.isFinite(rawDiff) && rawDiff > 0 ? rawDiff : Math.abs(obsNum - thrNum);
  if (!Number.isFinite(diff) || diff <= 0) return "";
  const formattedDelta = `+${Number(diff.toFixed(4)).toString()}`;
  return translateOrFallback(
    t,
    "incident.humanSummary.deltaFmt",
    ` (${formattedDelta} past threshold)`,
    { delta: formattedDelta },
  );
}

function buildOccurrenceClause(
  occurrenceCount: unknown,
  firstSeenAt: unknown,
  lastSeenAt: unknown,
  t?: TranslateFn,
): string {
  const countNum = parseFiniteMetricNumber(occurrenceCount);
  const count = countNum !== null && countNum >= 1 ? Math.floor(countNum) : null;
  const firstSeen = sanitizeRawText(firstSeenAt);
  const lastSeen = sanitizeRawText(lastSeenAt);

  if (count !== null && firstSeen) {
    if (count > 1 && lastSeen && lastSeen !== firstSeen) {
      return translateOrFallback(
        t,
        "incident.humanSummary.occurrencesManyWithLatestFmt",
        `Occurred ${count} times since ${firstSeen} (latest ${lastSeen}).`,
        { count, firstSeen, lastSeen },
      );
    }
    if (count > 1) {
      return translateOrFallback(
        t,
        "incident.humanSummary.occurrencesManyFmt",
        `Occurred ${count} times since ${firstSeen}.`,
        { count, firstSeen },
      );
    }
    return translateOrFallback(
      t,
      "incident.humanSummary.occurrencesSingleFmt",
      `Occurred 1 time since ${firstSeen}.`,
      { firstSeen },
    );
  }

  if (count !== null) {
    return translateOrFallback(
      t,
      "incident.humanSummary.occurrencesCountOnlyFmt",
      `Occurred ${count} time(s).`,
      { count },
    );
  }

  return "";
}

export interface IncidentSummaryInput {
  summary_key?: string | null;
  summaryKey?: string | null;
  summary_params?: Record<string, unknown> | null;
  summaryParams?: Record<string, unknown> | null;
  summary?: string | null;
  evidence_summary?: string | null;
  evidenceSummary?: string | null;
  rationale?: string | null;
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
}

export function formatLocalizedIncidentSummary(
  input: IncidentSummaryInput | null | undefined,
  t?: TranslateFn,
): string {
  if (!input) return "";
  const params =
    (input.summary_params && typeof input.summary_params === "object"
      ? input.summary_params
      : input.summaryParams && typeof input.summaryParams === "object"
        ? input.summaryParams
        : {}) as Record<string, unknown>;

  const rawKey = sanitizeRawText(input.summary_key ?? input.summaryKey) ?? "";
  const metric =
    sanitizeRawText(params.metric ?? input.metric) || "metric";
  const observedText = formatNumericMetricValue(params.observed ?? input.observed);
  const thresholdText = formatNumericMetricValue(params.threshold ?? input.threshold);
  const rawComparator =
    sanitizeRawText(
      params.comparator_symbol ?? params.comparator ?? input.comparator,
    ) ?? "";
  const comparator =
    COMPARATOR_SYMBOLS[rawComparator.toLowerCase()] || rawComparator || ">";
  const deltaClause = computeThresholdDeltaText(
    params.observed ?? input.observed,
    params.threshold ?? input.threshold,
    t,
  );
  const occurrenceClause = buildOccurrenceClause(
    params.occurrence_count ?? input.occurrence_count ?? input.occurrenceCount,
    params.first_seen_at ?? input.first_seen_at ?? input.firstSeenAt,
    params.last_seen_at ?? input.last_seen_at ?? input.lastSeenAt,
    t,
  );
  const service =
    sanitizeRawText(params.service_name ?? params.service) || "runtime";
  const rationale =
    sanitizeRawText(params.rationale ?? input.rationale) || "threshold signal";
  const stage =
    sanitizeRawText(params.deployment_stage ?? params.stage) || "paper";

  const shortKey = rawKey.startsWith("incident.summary.")
    ? rawKey.slice("incident.summary.".length)
    : rawKey;

  if (shortKey) {
    const i18nKey = `incident.humanSummary.${shortKey}`;
    if (shortKey === "drift_threshold_breach") {
      const fallback = `Paper vs live drift exceeded threshold: ${metric} observed ${observedText} ${comparator} threshold ${thresholdText}${deltaClause}.${occurrenceClause ? ` ${occurrenceClause}` : ""}`;
      return translateOrFallback(t, i18nKey, fallback, {
        metric,
        observed: observedText,
        comparator,
        threshold: thresholdText,
        deltaClause,
        occurrenceClause,
      }).trim();
    }
    if (shortKey === "drift_detected") {
      const fallback = `Paper vs live drift detected: ${metric} observed ${observedText}.${occurrenceClause ? ` ${occurrenceClause}` : ""}`;
      return translateOrFallback(t, i18nKey, fallback, {
        metric,
        observed: observedText,
        occurrenceClause,
      }).trim();
    }
    if (shortKey === "threshold_breach") {
      const fallback = `${metric} exceeded threshold: observed ${observedText} ${comparator} threshold ${thresholdText}${deltaClause}.${occurrenceClause ? ` ${occurrenceClause}` : ""}`;
      return translateOrFallback(t, i18nKey, fallback, {
        metric,
        observed: observedText,
        comparator,
        threshold: thresholdText,
        deltaClause,
        occurrenceClause,
      }).trim();
    }
    if (shortKey === "infrastructure_degradation") {
      const fallback = `${service} reported infrastructure health degradation.${occurrenceClause ? ` ${occurrenceClause}` : ""}`;
      return translateOrFallback(t, i18nKey, fallback, {
        service,
        occurrenceClause,
      }).trim();
    }
    if (shortKey === "agent_finding") {
      const fallback = `Monitor agent reported a finding: ${rationale}.${occurrenceClause ? ` ${occurrenceClause}` : ""}`;
      return translateOrFallback(t, i18nKey, fallback, {
        rationale,
        occurrenceClause,
      }).trim();
    }
    if (shortKey === "deployment") {
      const fallback = `Deployment incident (stage: ${stage}).${occurrenceClause ? ` ${occurrenceClause}` : ""}`;
      return translateOrFallback(t, i18nKey, fallback, {
        stage,
        occurrenceClause,
      }).trim();
    }
    if (shortKey === "generic") {
      const fallback = `Operational incident requiring governance review.${occurrenceClause ? ` ${occurrenceClause}` : ""}`;
      return translateOrFallback(t, i18nKey, fallback, {
        occurrenceClause,
      }).trim();
    }
  }

  // Fallback when summary_key is absent: never return evidence_summary.
  const rawEvidence = sanitizeRawText(input.evidence_summary ?? input.evidenceSummary);
  const candidateSummary = sanitizeRawText(input.summary);
  if (
    candidateSummary &&
    candidateSummary !== rawEvidence &&
    !isRawEvidenceSummaryText(candidateSummary)
  ) {
    return candidateSummary;
  }
  const candidateRationale = sanitizeRawText(input.rationale);
  if (
    candidateRationale &&
    candidateRationale !== rawEvidence &&
    !isRawEvidenceSummaryText(candidateRationale)
  ) {
    return candidateRationale;
  }
  return "";
}

export interface IncidentTimelineEntryInput {
  summary_key?: string | null;
  summaryKey?: string | null;
  summary_params?: Record<string, unknown> | null;
  summaryParams?: Record<string, unknown> | null;
  summary?: string | null;
  note?: string | null;
  entry_type?: string | null;
  entryType?: string | null;
}

export function formatLocalizedIncidentTimelineNote(
  entry: IncidentTimelineEntryInput | null | undefined,
  t?: TranslateFn,
): string {
  if (!entry) return "";
  const params =
    (entry.summary_params && typeof entry.summary_params === "object"
      ? entry.summary_params
      : entry.summaryParams && typeof entry.summaryParams === "object"
        ? entry.summaryParams
        : {}) as Record<string, unknown>;
  const rawKey = sanitizeRawText(entry.summary_key ?? entry.summaryKey) ?? "";
  const shortKey = rawKey.startsWith("incident.timeline.")
    ? rawKey.slice("incident.timeline.".length)
    : rawKey;

  const metric = sanitizeRawText(params.metric) || "metric";
  const observedText = formatNumericMetricValue(params.observed);
  const thresholdText = formatNumericMetricValue(params.threshold);
  const rawComparator =
    sanitizeRawText(params.comparator_symbol ?? params.comparator) ?? "";
  const comparator =
    COMPARATOR_SYMBOLS[rawComparator.toLowerCase()] || rawComparator || ">";
  const deltaClause = computeThresholdDeltaText(params.observed, params.threshold, t);
  const rationale = sanitizeRawText(params.rationale) || "threshold signal";
  const service = sanitizeRawText(params.service_name ?? params.service) || "runtime";
  const count = parseFiniteMetricNumber(params.occurrence_count) ?? 1;
  const reason = sanitizeRawText(params.reason) || "resolved";

  if (shortKey) {
    const i18nKey = `incident.timelineSummary.${shortKey}`;
    if (shortKey === "drift_occurrence") {
      const fallback = `${metric} drift occurrence: observed ${observedText} ${comparator} threshold ${thresholdText}${deltaClause}`;
      return translateOrFallback(t, i18nKey, fallback, {
        metric,
        observed: observedText,
        comparator,
        threshold: thresholdText,
        deltaClause,
      });
    }
    if (shortKey === "agent_finding_occurrence") {
      const fallback = `Monitor agent finding recorded: ${rationale}`;
      return translateOrFallback(t, i18nKey, fallback, { rationale });
    }
    if (shortKey === "infrastructure_occurrence") {
      const fallback = `${service} health probe recorded degraded status`;
      return translateOrFallback(t, i18nKey, fallback, { service });
    }
    if (shortKey === "occurrence") {
      const fallback = `Incident occurrence #${count} recorded`;
      return translateOrFallback(t, i18nKey, fallback, { count });
    }
    if (shortKey === "resolved") {
      const fallback = `Incident resolved: ${reason}`;
      return translateOrFallback(t, i18nKey, fallback, { reason });
    }
  }

  return sanitizeRawText(entry.summary) || sanitizeRawText(entry.note) || "";
}

// The paper results route carries owner codes, including a typed transport suffix.
export function paperInstrumentLabel(kind: string | null, t: TranslateFn) {
  if (kind === "cash_share" || kind === "stock_future") return t(`strategyDetail.paperResults.${kind}`);
  return t("strategyDetail.paperResults.unknownProduct");
}

export function paperSideLabel(side: string | null, t: TranslateFn) {
  if (side === "BUY" || side === "SELL") return t(`strategyDetail.paperResults.${side}`);
  return t("strategyDetail.paperResults.unrecorded");
}

export function paperReasonLabel(code: string | null | undefined, t: TranslateFn) {
  const key = (name: string) => t(`strategyDetail.paperResults.reasons.${name}`);
  switch (code) {
    case "no_admitted_binding":
    case "not_paper_binding": return key("noAccount");
    case "runtime_truth_unavailable":
    case "runtime_bindings_unavailable": return key("bindings");
    case "owner_read_failed:TimeoutError": return key("timeout");
    case "paper_account_history_page_limit": return key("limit");
    case "paper_account_history_unavailable": return key("history");
    case "runtime_summary_not_current": return key("stale");
    case "runtime_summary_unavailable":
    case "telemetry_summaries_refused":
    case "paper_runtime_summary_unavailable": return key("summary");
    case "paper_ledger_persist_error":
    case "ledger_replay_failed":
    case "ledger_account_facts_missing": return key("ledger");
    case "pool_risk_snapshots_missing": return key("snapshots");
    case "initial_cash_missing": return key("initial");
    case "equity_missing":
    case "no_known_owner_valuation": return key("valuation");
    default: return key("read");
  }
}
