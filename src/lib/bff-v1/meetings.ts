// Management & Agora deliberative persona meetings client (FE-MANAGEMENT-MEETINGS-20261115).
// Thin typed client over the BFF meetings routes (/bff/management/meetings*).
// The BFF keeps no meeting store and forwards reads and operator convening to
// the consultation service. Unavailable owner data is surfaced explicitly as
// `unavailable` with the recorded reason; unknown meeting IDs surface as `not_found`.
// Private memory is stripped everywhere as defense-in-depth.

import { QueryClient } from "@tanstack/react-query";
import { bffFetch, detectMode, getMockResolver } from "./client";
import { BffError } from "./errors";
import { idempotencyKey as mintIdempotencyKey } from "./headers";
import { paths } from "./paths";
import { getSharedQueryClient } from "./queryKeys";
import { readBffEnv } from "./runtimeEnv";
import { emitV5Event } from "./sse/bridge";
import { liveWriteGated } from "./writeGate";

const knownQueryClients = new Set<QueryClient>();
const QUERY_CLIENT_TRACKED = Symbol.for("pantheon.meetings.queryClientTracked");

export function registerMeetingQueryClient(client: QueryClient | null | undefined): void {
  if (
    client &&
    typeof client.invalidateQueries === "function" &&
    typeof client.removeQueries === "function"
  ) {
    if (knownQueryClients.has(client)) {
      knownQueryClients.delete(client);
    } else if (knownQueryClients.size >= 32) {
      const oldest = knownQueryClients.values().next().value;
      if (oldest) knownQueryClients.delete(oldest);
    }
    knownQueryClients.add(client);
  }
}

function installQueryClientTracker(): void {
  const proto = QueryClient?.prototype as
    | (QueryClient & { [QUERY_CLIENT_TRACKED]?: boolean })
    | undefined;
  if (!proto || proto[QUERY_CLIENT_TRACKED]) return;
  Object.defineProperty(proto, QUERY_CLIENT_TRACKED, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  const origMount = proto.mount;
  if (typeof origMount === "function") {
    proto.mount = function (this: QueryClient, ...args: Parameters<QueryClient["mount"]>) {
      registerMeetingQueryClient(this);
      return origMount.apply(this, args);
    };
  }

  const origDefaultQueryOptions = proto.defaultQueryOptions;
  if (typeof origDefaultQueryOptions === "function") {
    proto.defaultQueryOptions = function (
      this: QueryClient,
      options: Parameters<QueryClient["defaultQueryOptions"]>[0],
    ) {
      registerMeetingQueryClient(this);
      return (origDefaultQueryOptions as (opts: unknown) => unknown).call(
        this,
        options,
      ) as ReturnType<QueryClient["defaultQueryOptions"]>;
    } as QueryClient["defaultQueryOptions"];
  }
}

installQueryClientTracker();

export type MeetingsRead<T> =
  | { state: "ok"; data: T; owner?: string; meta?: Record<string, unknown> }
  | { state: "not_found"; reason: string; owner?: string }
  | { state: "unavailable"; reason: string; owner?: string };

export const MEETINGS_REASON_UNKNOWN = "consultation_owner_unavailable";
export const MEETING_OPERATOR_REVIEW_NOTE_MAX_CHARS = 2000;

export function countMeetingReviewNoteChars(note: string): number {
  return Array.from(note).length;
}

const PRIVATE_SCOPES = new Set([
  "persona_private",
  "private",
  "private_user",
  "user_private",
]);

const PRIVATE_FIELD_KEYS = new Set([
  "private_memory",
  "private_memories",
  "private_memory_text",
  "private_text",
  "private_content",
  "private_interpretation",
]);

const WRITEBACK_ALLOWED_KEYS = new Set([
  "persona_id",
  "persona_display_name",
  "persona_name_missing",
  "entry_id",
  "status",
  "written_at",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isPrivateMemoryItem(item: Record<string, unknown>): boolean {
  for (const key of ["relevance_scope", "memory_layer", "scope", "visibility_scope", "memory_scope"]) {
    const val = String(item[key] ?? "").trim().toLowerCase();
    if (PRIVATE_SCOPES.has(val)) return true;
  }
  if (item.is_private === true || item.private === true) return true;
  for (const key of ["kind", "memory_type", "type"]) {
    const val = String(item[key] ?? "").trim().toLowerCase();
    if (val === "private_memory" || val === "persona_private" || val === "persona_private_memory") {
      return true;
    }
  }
  return false;
}

function collectWithheldPrivateRefIds(node: unknown, out = new Set<string>()): Set<string> {
  const addRefValue = (val: unknown) => {
    if (typeof val === "string" && val.trim()) {
      out.add(val.trim());
    } else if (isRecord(val)) {
      for (const k of ["item_id", "id", "ref", "ref_id", "evidence_ref", "source_id", "record_id"]) {
        const s = typeof val[k] === "string" ? val[k].trim() : "";
        if (s) out.add(s);
      }
    }
  };
  const collectFromPrivateRecord = (rec: Record<string, unknown>) => {
    addRefValue(rec);
    if (Array.isArray(rec.citations)) {
      for (const c of rec.citations) addRefValue(c);
    }
    if (Array.isArray(rec.evidence_refs)) {
      for (const r of rec.evidence_refs) addRefValue(r);
    }
  };
  const walk = (cur: unknown) => {
    if (Array.isArray(cur)) {
      for (const elem of cur) {
        if (isRecord(elem) && isPrivateMemoryItem(elem)) {
          collectFromPrivateRecord(elem);
        } else {
          walk(elem);
        }
      }
      return;
    }
    if (isRecord(cur)) {
      if (isPrivateMemoryItem(cur)) {
        collectFromPrivateRecord(cur);
        return;
      }
      for (const v of Object.values(cur)) {
        walk(v);
      }
    }
  };
  walk(node);
  return out;
}

function stripPrivateMemoryInner<T>(obj: T, withheldIds: Set<string>): T {
  if (Array.isArray(obj)) {
    const out: unknown[] = [];
    for (const elem of obj) {
      if (isRecord(elem) && isPrivateMemoryItem(elem)) continue;
      const stripped = stripPrivateMemoryInner(elem, withheldIds);
      if (stripped !== undefined) out.push(stripped);
    }
    return out as unknown as T;
  }
  if (isRecord(obj)) {
    if (isPrivateMemoryItem(obj)) return undefined as unknown as T;
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (PRIVATE_FIELD_KEYS.has(k)) continue;
      if (k === "writebacks" && Array.isArray(v)) {
        cleaned[k] = v
          .filter(isRecord)
          .map((wb) => {
            const safeWb: Record<string, unknown> = {};
            for (const wk of WRITEBACK_ALLOWED_KEYS) {
              if (wb[wk] !== undefined) safeWb[wk] = wb[wk];
            }
            return safeWb;
          });
        continue;
      }
      const candidate =
        [
          "evidence_refs",
          "citations",
          "accepted",
          "disputed",
          "cited_item_ids",
          "unresolved_item_ids",
          "summary_cited_item_ids",
          "summary_unresolved_item_ids",
        ].includes(k) &&
        Array.isArray(v) &&
        withheldIds.size > 0
          ? v.filter((entry) => {
              if (typeof entry === "string") return !withheldIds.has(entry.trim());
              if (isRecord(entry)) {
                for (const rk of ["item_id", "id", "ref", "ref_id", "evidence_ref", "source_id", "record_id"]) {
                  const s = typeof entry[rk] === "string" ? entry[rk].trim() : "";
                  if (s && withheldIds.has(s)) return false;
                }
              }
              return true;
            })
          : v;
      const stripped = stripPrivateMemoryInner(candidate, withheldIds);
      if (stripped !== undefined || candidate === null) {
        cleaned[k] = stripped;
      }
    }
    return cleaned as unknown as T;
  }
  return obj;
}

export function stripPrivateMemory<T>(obj: T): T {
  const withheldIds = collectWithheldPrivateRefIds(obj);
  return stripPrivateMemoryInner(obj, withheldIds);
}

function extractErrorReason(err: BffError): string {
  const details = err.envelope?.error?.details;
  if (isRecord(details) && typeof details.reason === "string" && details.reason) {
    return details.reason;
  }
  const errPayload = err.envelope?.error as unknown as Record<string, unknown> | undefined;
  if (errPayload && typeof errPayload.reason === "string" && errPayload.reason) {
    return errPayload.reason;
  }
  if (err.envelope?.error?.cause) return err.envelope.error.cause;
  const msg = typeof err.message === "string" ? err.message.trim() : "";
  const colonMatch = /:\s*([a-z0-9]+(?:_[a-z0-9]+)+)$/i.exec(msg);
  if (colonMatch) return colonMatch[1];
  if (err.code === "UNKNOWN_ERROR" && msg && !/^HTTP\s+\d+$/i.test(msg)) {
    return msg;
  }
  return err.code || MEETINGS_REASON_UNKNOWN;
}

async function readMeetingsSurface<T>(
  fn: () => Promise<unknown>,
  pick: (raw: Record<string, unknown>) => T | undefined,
): Promise<MeetingsRead<T>> {
  let raw: unknown;
  try {
    raw = await fn();
  } catch (err) {
    if (err instanceof BffError) {
      if (err.status === 404 || err.code === "RESOURCE_NOT_FOUND") {
        return { state: "not_found", reason: extractErrorReason(err) || "meeting_not_found" };
      }
      return { state: "unavailable", reason: extractErrorReason(err) };
    }
    const fallbackReason =
      err instanceof Error && err.message.trim() ? err.message.trim() : MEETINGS_REASON_UNKNOWN;
    return { state: "unavailable", reason: fallbackReason };
  }

  const body = stripPrivateMemory(isRecord(raw) ? raw : {});
  const owner = typeof body.owner === "string" ? body.owner : "consultation";
  const meta = isRecord(body.meta) ? body.meta : undefined;
  const dataRec = isRecord(body.data) ? body.data : undefined;

  if (body.status === "not_found" || dataRec?.status === "not_found") {
    const reason =
      (typeof body.reason === "string" && body.reason) ||
      (typeof dataRec?.reason === "string" && dataRec.reason) ||
      "meeting_not_found";
    return { state: "not_found", reason, owner };
  }

  if (
    body.status === "unavailable" ||
    dataRec?.status === "unavailable" ||
    meta?.status === "unavailable"
  ) {
    const reason =
      (typeof body.reason === "string" && body.reason) ||
      (typeof dataRec?.reason === "string" && dataRec.reason) ||
      (typeof meta?.reason === "string" && meta.reason) ||
      MEETINGS_REASON_UNKNOWN;
    return { state: "unavailable", reason, owner };
  }

  const picked = pick(body);
  if (picked === undefined) {
    return { state: "unavailable", reason: "invalid_owner_response", owner };
  }
  return { state: "ok", data: stripPrivateMemory(picked), owner, meta };
}

// ─── DTOs ────────────────────────────────────────────────────────────────────

export interface MeetingParticipant {
  persona_id: string;
  persona_display_name?: string | null;
  persona_name_missing?: boolean;
  role?: string;
  origin?: "institutional" | "agora_advisor" | "private_servant" | string;
  servant?: boolean;
  style?: string;
  agora_user_id?: string;
  trader_id?: string;
  account_id?: string;
  broker_ids?: string[];
  [key: string]: unknown;
}

export interface MeetingConvenedBy {
  kind: "operator" | "persona" | "agora_user" | "trader" | string;
  id?: string;
  agora_user_id?: string;
  trader_id?: string;
  redacted?: boolean;
}

export interface MeetingOperatorReview {
  status: "pending" | "reviewed" | string;
  disposition?: "closed_no_proposal" | string | null;
  note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  cause?: string | null;
  unreadable_reason?: string | null;
  [key: string]: unknown;
}

export interface MeetingGatedDecision {
  type?: string | null;
  id?: string | null;
  target_version?: string | number | null;
  [key: string]: unknown;
}

export interface MeetingGatePanelReviewer {
  persona_id: string;
  persona_display_name?: string | null;
  persona_name_missing?: boolean;
  role?: string | null;
  recommendation?: string | null;
  [key: string]: unknown;
}

export type MeetingConvenedByKind = "persona" | "operator" | "agora_user" | "trader";

export interface MeetingDeliberativeConclusion {
  proposal_count: number;
  adopted_action_count: number;
  rejected_action_count: number;
  has_dissent_memo: boolean;
  convened_by_kind: MeetingConvenedByKind | null;
}

export interface MeetingGatePanelConclusion {
  gate_decision?: string | null;
  operator_decision_required?: boolean | null;
  vetoed_by?: string | string[] | null;
  reasons?: string[];
  reviewers?: MeetingGatePanelReviewer[];
  status?: string | null;
  reason?: string | null;
  [key: string]: unknown;
}

export interface MeetingGatePanelMemo {
  memo_id: string;
  request_id?: string | null;
  memo_type?: string | null;
  author_type?: string | null;
  author_ref?: string | null;
  summary?: string | null;
  recommendation?: string | null;
  status?: string | null;
  case_file_view?: unknown;
  [key: string]: unknown;
}

export interface MeetingWaitState {
  ticket_id: string | null;
  assignee: string | null;
  question: string | null;
  deadline_at: string | null;
}

export interface MeetingSummaryItem {
  id?: string;
  meeting_id: string;
  session_id?: string | null;
  request_id?: string | null;
  session_class?: "gate_panel" | "deliberative_meeting" | string | null;
  consultation_type?: "persona_panel" | string | null;
  meeting_type: string;
  title?: string | null;
  topic?: string;
  status: string;
  outcome?: string | null;
  conclusion?: MeetingGatePanelConclusion | MeetingDeliberativeConclusion | null;
  gated_decision?: MeetingGatedDecision | null;
  policy_id?: string | null;
  synthesis_unreadable_reason?: string | null;
  unreadable_reason?: string | null;
  operator_review?: MeetingOperatorReview | null;
  evidence_refs?: string[];
  chair_persona_id?: string | null;
  chair_persona_display_name?: string | null;
  chair_persona_name_missing?: boolean;
  persona_id?: string | null;
  persona_display_name?: string | null;
  persona_name_missing?: boolean;
  sponsor_persona_id?: string | null;
  sponsor_persona_display_name?: string | null;
  sponsor_persona_name_missing?: boolean;
  subject_persona_id?: string | null;
  subject_persona_display_name?: string | null;
  subject_persona_name_missing?: boolean;
  strategy_id?: string | null;
  strategy_display_name?: string | null;
  strategy_name_missing?: boolean;
  convened_by?: MeetingConvenedBy | null;
  subject_ref?: Record<string, unknown> | string | null;
  participants: MeetingParticipant[];
  participant_count?: number;
  /** BFF-STRATEGY-SYNTHETIC-STUBS-20261120: plain-language topic and execution outcome. */
  topic_summary?: MeetingTopicSummary | string | null;
  execution_state?: MeetingExecutionState | string | null;
  /** 'execution_failed' when dead-lettered at round 0. */
  effective_status?: string | null;
  /** Optional safe wait projection when effective_status is waiting_for_evidence. */
  wait_state?: MeetingWaitState | null;
  last_error?: string | null;
  has_agora_participants?: boolean;
  has_private_servant?: boolean;
  round?: number;
  created_at?: string;
  completed_at?: string | null;
  closed_at?: string | null;
  href?: string;
  [key: string]: unknown;
}

export interface MeetingTopicSummary {
  kind?: "pool_evolution_review" | "optimisation_review" | string | null;
  subject_persona_id?: string | null;
  subject_persona_display_name?: string | null;
  period?: string | null;
  lesson_count?: number | null;
  has_note?: boolean;
}

export interface MeetingExecutionState {
  status?: string | null;
  attempt_count?: number | null;
  max_attempts?: number | null;
  last_error?: string | null;
  updated_at?: string | null;
}

export interface MeetingsListData {
  items: MeetingSummaryItem[];
  next_cursor?: string | null;
  summary?: {
    total_items?: number;
    returned_items?: number;
    open_count?: number;
    closed_count?: number;
    review_count?: number;
    dead_letter_count?: number;
    gate_panel_count?: number;
  };
}

export interface MeetingProposalDownstream {
  target?: string | null;
  id?: string | null;
  status?: string | null;
  href?: string | null;
}

export interface MeetingProposalItem {
  id?: string;
  proposal_id: string;
  meeting_id?: string | null;
  meeting_href?: string | null;
  kind?: string;
  sponsor_persona_id?: string | null;
  sponsor_persona_display_name?: string | null;
  sponsor_persona_name_missing?: boolean;
  persona_id?: string | null;
  persona_display_name?: string | null;
  persona_name_missing?: boolean;
  strategy_id?: string | null;
  strategy_display_name?: string | null;
  strategy_name_missing?: boolean;
  summary?: string;
  title?: string;
  downstream: MeetingProposalDownstream;
  created_at?: string;
  [key: string]: unknown;
}

export interface MeetingProposalsData {
  items: MeetingProposalItem[];
}

export interface MeetingRosterRule {
  chair?: string;
  participants?: string[];
  min_trading_personas?: number;
  requires_risk?: boolean;
  requires_red_team?: boolean;
  red_team_assigned_case?: string;
  allow_agora_advisor?: boolean;
  allow_owning_user_servant?: boolean;
  allow_subject_trader_servant?: boolean;
  description?: string;
  [key: string]: unknown;
}

export interface MeetingTypeRule {
  meeting_type: string;
  name?: string;
  purpose?: string;
  enabled: boolean;
  cadence?: string;
  weekly_cadence_day?: string;
  roster_rule?: MeetingRosterRule;
  budget?: {
    max_participants?: number;
    max_rounds?: number;
    weekly_limit?: number;
    max_calls_per_meeting?: number;
  };
  [key: string]: unknown;
}

export interface MeetingScheduleEntry {
  persona_id: string;
  persona_display_name?: string | null;
  persona_name_missing?: boolean;
  meeting_type: string;
  last_run_at?: string | null;
  next_due_at?: string | null;
  weekly_count?: number;
  weekly_limit?: number;
  [key: string]: unknown;
}

export interface MeetingRefusalEntry {
  persona_id?: string | null;
  persona_display_name?: string | null;
  persona_name_missing?: boolean;
  meeting_type: string;
  reason: string;
  at?: string;
  [key: string]: unknown;
}

export interface MeetingCatalogueData {
  types: MeetingTypeRule[];
  schedule: MeetingScheduleEntry[];
  refusals: MeetingRefusalEntry[];
  summary?: {
    type_count?: number;
    schedule_count?: number;
    refusal_count?: number;
    insufficient_participants_count?: number;
  };
}

export interface MeetingCaseFileItem {
  item_id: string;
  kind?: string;
  relevance_scope?: string;
  source_owner?: string;
  source_id?: string;
  status?: string;
  unavailable_reason?: string;
  excerpt?: string;
  agora_user_id?: string;
  trader_id?: string;
  account_id?: string;
  broker_ids?: string[];
  raw_text?: string;
  [key: string]: unknown;
}

export interface MeetingPreReadInterpretation {
  persona_id: string;
  persona_display_name?: string | null;
  persona_name_missing?: boolean;
  relevance_scope?: string;
  text?: string;
  summary?: string;
  citations?: string[];
  [key: string]: unknown;
}

export interface MeetingRoundPosition {
  label: string;
  persona_id?: string;
  persona_display_name?: string | null;
  persona_name_missing?: boolean;
  revealed_persona_id?: string;
  role?: string;
  style?: string;
  stance?: string;
  confidence?: number;
  citations?: string[];
  changed?: boolean;
  accepted?: string[];
  disputed?: string[];
  rationale?: string;
  summary?: string;
  proposals?: unknown[];
  [key: string]: unknown;
}

export interface MeetingRound {
  round: number;
  evidence_note?: string;
  positions: MeetingRoundPosition[];
  [key: string]: unknown;
}

export interface MeetingSynthesis {
  proposals: MeetingProposalItem[];
  tally?: {
    by_stance?: Record<string, number>;
    support?: number;
    dissent?: number;
    binding?: boolean;
    [key: string]: unknown;
  } | null;
  dissent_memo_id?: string | null;
  dissent_summary?: string | null;
  actions?: unknown[];
  no_action_reason?: string | null;
  outcome?: string | null;
  summary?: string | null;
  unreadable_reason?: string | null;
  cause?: string | null;
  [key: string]: unknown;
}

export interface MeetingWritebackEntry {
  persona_id: string;
  persona_display_name?: string | null;
  persona_name_missing?: boolean;
  entry_id: string;
  status?: string;
  written_at?: string;
}

export interface MeetingAttributionRecord {
  record_id: string;
  subject_kind?: string;
  subject_id?: string;
  agora_user_id?: string;
  account_id?: string;
  broker_ids?: string[];
  direction?: "outstanding" | "underperforming" | string;
  decomposition?: {
    selection?: number;
    entry_timing?: number;
    sizing?: number;
    exit?: number;
    costs?: number;
    [key: string]: number | undefined;
  };
  sample_size?: number;
  luck_interval?: [number, number] | number[];
  [key: string]: unknown;
}

export interface MeetingUsage {
  participants?: number;
  rounds?: number;
  calls?: number;
  [key: string]: unknown;
}

export type MeetingActionState =
  | "open"
  | "in_progress"
  | "waiting_for_input"
  | "waiting_human_input"
  | "submitted"
  | "returned"
  | "accepted"
  | "superseded"
  | "dispatch_pending"
  | "unknown";

export interface MeetingActionEvidenceRef {
  id: string;
  kind?: "research_artifact" | "research_note" | string | null;
  checksum?: string | null;
  href: string | null;
}

export interface MeetingActionEvidenceNote {
  note_id: string;
  title: string;
  body: string;
  source_refs: string[];
  actor_id?: string | null;
  ticket_id?: string | null;
  checksum?: string | null;
}

/** Safe, read-only Consultation projection; never an effective Research decision. */
export interface FailedChairReviewRef {
  action_id: string;
  origin_meeting_id: string;
  reviewing_meeting_id: string;
  reviewing_meeting_href: string;
  submitted_revision: number;
  reason: "invalid_review_criterion_or_evidence";
  detail: string | null;
  reviewed_at: string | null;
}

export function normalizeFailedChairReview(raw: unknown): FailedChairReviewRef | null {
  if (!isRecord(raw)) return null;
  const action = optText(raw.action_id), origin = optText(raw.origin_meeting_id);
  const reviewing = optText(raw.reviewing_meeting_id);
  if (!action || !origin || !reviewing || [action, origin, reviewing].some((v) => v.length > 256) ||
      origin === reviewing || !Number.isInteger(raw.submitted_revision) || Number(raw.submitted_revision) < 0 ||
      raw.reason !== "invalid_review_criterion_or_evidence") return null;
  return {
    action_id: action, origin_meeting_id: origin, reviewing_meeting_id: reviewing,
    // Build the exact bound local destination rather than trusting arbitrary URLs.
    reviewing_meeting_href: `/management/meetings/${encodeURIComponent(reviewing)}?action=${encodeURIComponent(action)}`,
    submitted_revision: raw.submitted_revision as number,
    reason: "invalid_review_criterion_or_evidence",
    detail: optText(raw.detail), reviewed_at: optText(raw.reviewed_at),
  };
}

export interface MeetingActionLiveOwnerStatus {
  status: "ok" | "unavailable" | "denied" | "not_recorded" | string;
  state?: MeetingActionState | null;
  reason?: string | null;
  submitted_at?: string | null;
  revision?: number | string | null;
  required_actor?: string | null;
  evidence_refs?: string[];
  evidence_items?: MeetingActionEvidenceRef[];
  review_decision?: string | null;
  review_reason?: string | null;
}

export interface MeetingActionItem {
  /** Stable action id; equals the research ticket id for ticket-backed work. */
  action_id: string;
  source_action_id?: string | null;
  source_state?: string | null;
  /** Authoritative Research ticket id; null when dispatch is still pending and no ticket receipt exists. */
  ticket_id?: string | null;
  origin_meeting_id?: string | null;
  title?: string | null;
  owner_label?: string | null;
  owner_id?: string | null;
  owner_kind?: string | null;
  owner_role?: string | null;
  deliverable?: string | null;
  acceptance_criterion?: string | null;
  due_at?: string | null;
  next_review?: string | null;
  overdue?: boolean;
  state: MeetingActionState;
  /** Whether the assignee has actually produced a result (distinct from acceptance). */
  executed: boolean;
  /** Result signal from the frozen meeting, excluding the current owner readback. */
  snapshot_executed?: boolean;
  evidence_refs: string[];
  evidence_items?: MeetingActionEvidenceRef[];
  evidence_notes?: MeetingActionEvidenceNote[];
  evidence_omitted?: boolean;
  evidence_available?: boolean;
  review_decision?: string | null;
  review_reason?: string | null;
  review_source?: string | null;
  required_actor?: string | null;
  required_actor_label?: string | null;
  required_actor_role?: string | null;
  next_transition?: string | null;
  human_requirement?: string | null;
  missing_input?: string | null;
  ticket_href?: string | null;
  ticket_api_href?: string | null;
  downstream_ref?: string | null;
  dispatch_error?: string | null;
  live_owner_status?: MeetingActionLiveOwnerStatus | null;
  submitted_at?: string | null;
  revision?: number | string | null;
  last_failed_chair_review?: FailedChairReviewRef | null;
  /** "retain_pool" and similar chair decisions, distinct from a participant stance. */
  decision_kind?: string | null;
}

export type MeetingActionsRead =
  | { state: "ok"; items: MeetingActionItem[]; degraded_reason?: string | null; has_more?: boolean }
  | { state: "unavailable"; reason: string }
  | { state: "forbidden"; reason: string };

export interface MeetingParticipantCapability {
  label: string;
  role?: string | null;
  persona_id?: string | null;
  persona_display_name?: string | null;
  status?: string | null;
  reason?: string | null;
  can_receive_persona_action?: boolean | null;
  allowed_deliverables?: string[];
  denial_reasons?: string[];
  limits: string[];
}

export interface MeetingDetail extends MeetingSummaryItem {
  prior_action_review_failures?: FailedChairReviewRef[];
  /** Actions adopted by this meeting's chair (frozen reference). */
  adopted_actions?: MeetingActionItem[];
  /** Tickets dispatched during deliberation, independent of the closing decision. */
  in_round_actions?: MeetingActionItem[];
  /** Same-series obligations assembled for this meeting; reviewed first. */
  prior_actions?: MeetingActionsRead;
  /** Reason the chair ended without adopting an action. */
  no_action_reason?: string | null;
  /** Explicit chair decision kind (e.g. "retain_pool"), distinct from a round participant's stance. */
  decision_kind?: string | null;
  participant_capabilities?: MeetingParticipantCapability[];
  attribution_record_id?: string | null;
  attribution_record?: MeetingAttributionRecord | null;
  agenda?: string[] | string | null;
  case_file_items: MeetingCaseFileItem[];
  private_items_withheld?: number;
  pre_read?: {
    interpretations?: MeetingPreReadInterpretation[];
    items?: MeetingPreReadInterpretation[];
    [key: string]: unknown;
  } | MeetingPreReadInterpretation[] | null;
  rounds: MeetingRound[];
  positions?: MeetingRoundPosition[];
  memo?: MeetingGatePanelMemo | null;
  memos?: MeetingGatePanelMemo[];
  case_file_view?: unknown;
  label_reveal?: Record<string, string> | null;
  anonymised_labels_revealed?: boolean;
  synthesis?: MeetingSynthesis | null;
  proposals: MeetingProposalItem[];
  writebacks: MeetingWritebackEntry[];
  usage?: MeetingUsage | null;
  agora_records?: Array<Record<string, unknown>>;
  replayed?: boolean;
}

export interface ReviewMeetingInput {
  note: string;
}

export interface ConveneMeetingInput {
  meeting_type: string;
  topic: string;
  convened_by?: {
    kind: "operator" | "persona" | "agora_user";
    id?: string;
  };
  subject_ref?: unknown;
  participants?: string[];
  evidence_refs?: unknown[];
  attribution_record_id?: string;
}

export interface ConveneMeetingReceipt {
  meeting_id: string;
  status: string;
  meeting_type?: string;
  topic?: string;
  convened_by?: MeetingConvenedBy;
  [key: string]: unknown;
}

// ─── Client functions ────────────────────────────────────────────────────────

export interface ListMeetingsFilters {
  status?: string;
  type?: string;
  personaId?: string;
  cursor?: string;
  limit?: number;
  /** Include dead_letter / execution_failed meetings (hidden by default). */
  includeFailed?: boolean;
}

const SAFE_MEETING_ROUTE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;
const WAITING_TERMINAL_STATUSES = new Set([
  "closed",
  "completed",
  "refused",
  "cancelled",
  "canceled",
]);
const WAITING_NON_TERMINAL_OUTCOMES = new Set(["in_progress", "waiting_for_evidence"]);
const WAITING_FAILED_EXECUTION_STATES = new Set(["dead_letter", "execution_failed"]);

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function isSafeMeetingRouteId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 256 || /\s/.test(trimmed)) {
    return false;
  }
  if (trimmed.includes("..")) return false;
  return SAFE_MEETING_ROUTE_ID_RE.test(trimmed);
}

export function safeManagementHref(
  raw: unknown,
  fallback: string | null = null,
): string | null {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (!trimmed.startsWith("/management/") || trimmed.startsWith("//")) return fallback;
  if (trimmed.includes("\\") || hasControlChar(trimmed)) return fallback;
  const pathPart = trimmed.split(/[?#]/, 1)[0];
  if (pathPart.includes("/../") || pathPart.endsWith("/..") || pathPart.startsWith("../")) {
    return fallback;
  }
  try {
    const decodedPath = decodeURIComponent(pathPart);
    if (decodedPath.includes("\\") || hasControlChar(decodedPath)) return fallback;
    if (decodedPath.split("/").some((seg) => seg === "..")) return fallback;
  } catch {
    return fallback;
  }
  return trimmed;
}

export function buildMeetingActionTicketHref(ticketId: unknown): string | null {
  if (typeof ticketId !== "string") return null;
  const trimmed = ticketId.trim();
  if (!isSafeMeetingRouteId(trimmed)) return null;
  return `/management/human-inbox/${encodeURIComponent(`meeting_action:${trimmed}`)}`;
}

export function buildMeetingDetailHref(
  meetingId: unknown,
  actionId?: unknown,
): string | null {
  if (typeof meetingId !== "string") return null;
  const cleanMeetingId = meetingId.trim();
  if (!isSafeMeetingRouteId(cleanMeetingId)) return null;
  const base = `/management/meetings/${encodeURIComponent(cleanMeetingId)}`;
  if (typeof actionId === "string") {
    const cleanActionId = actionId.trim();
    if (isSafeMeetingRouteId(cleanActionId)) {
      return `${base}?action=${encodeURIComponent(cleanActionId)}`;
    }
  }
  return base;
}

function isGatePanelRecord(meeting: Record<string, unknown>): boolean {
  const sessionClass = String(meeting.session_class ?? "").trim().toLowerCase();
  const meetingType = String(meeting.meeting_type ?? meeting.type ?? "").trim().toLowerCase();
  const consultationType = String(meeting.consultation_type ?? "").trim().toLowerCase();
  return (
    sessionClass === "gate_panel" ||
    meetingType === "gate_panel" ||
    meetingType === "persona_panel" ||
    consultationType === "persona_panel"
  );
}

function hasMeetingEnded(meeting: Record<string, unknown>): boolean {
  const status = String(meeting.status ?? "").trim().toLowerCase();
  return WAITING_TERMINAL_STATUSES.has(status) ||
    Boolean(optText(meeting.closed_at) || optText(meeting.completed_at));
}

export function isMeetingEffectivelyWaiting(meeting: Record<string, unknown>): boolean {
  if (isGatePanelRecord(meeting) || hasMeetingEnded(meeting)) return false;
  const status = String(meeting.status ?? "").trim().toLowerCase();
  const synthesisRec = isRecord(meeting.synthesis) ? meeting.synthesis : null;
  const outcome = String(meeting.outcome ?? "").trim().toLowerCase();
  const synthesisOutcome = String(synthesisRec?.outcome ?? "").trim().toLowerCase();
  if (outcome && !WAITING_NON_TERMINAL_OUTCOMES.has(outcome)) return false;
  if (synthesisOutcome && !WAITING_NON_TERMINAL_OUTCOMES.has(synthesisOutcome)) return false;

  const effectiveStatus = String(meeting.effective_status ?? "").trim().toLowerCase();
  if (effectiveStatus) {
    return effectiveStatus === "waiting_for_evidence";
  }
  const execRaw = meeting.execution_state;
  const execStatus = String(
    isRecord(execRaw) ? execRaw.status : execRaw ?? "",
  ).trim().toLowerCase();
  if (WAITING_FAILED_EXECUTION_STATES.has(execStatus)) return false;
  return status === "waiting_for_evidence";
}

export function normalizeMeetingWaitState(
  rawWaitState: unknown,
  meeting: Record<string, unknown>,
): MeetingWaitState | null {
  if (!isMeetingEffectivelyWaiting(meeting)) return null;
  if (!isRecord(rawWaitState) || isPrivateMemoryItem(rawWaitState)) return null;
  if (rawWaitState.resumed_once === true) return null;
  if (typeof rawWaitState.status === "string") {
    const waitStatus = rawWaitState.status.trim().toLowerCase();
    if (waitStatus && waitStatus !== "waiting") return null;
  }
  const ticketId = optText(rawWaitState.ticket_id);
  const assignee = optText(rawWaitState.assignee);
  const question = optText(rawWaitState.question);
  const deadlineAt = optText(rawWaitState.deadline_at);
  if (!ticketId && !assignee && !question && !deadlineAt) return null;
  return {
    ticket_id: ticketId,
    assignee,
    question,
    deadline_at: deadlineAt,
  };
}

export function getMeetings(filters: ListMeetingsFilters = {}): Promise<MeetingsRead<MeetingsListData>> {
  const query: Record<string, string | number | undefined> = {};
  if (filters.status?.trim()) query.status = filters.status.trim();
  if (filters.type?.trim()) query.type = filters.type.trim();
  if (filters.personaId?.trim()) query.persona_id = filters.personaId.trim();
  if (filters.cursor?.trim()) query.cursor = filters.cursor.trim();
  if (filters.includeFailed) query.include_failed = "true";
  if (typeof filters.limit === "number" && Number.isFinite(filters.limit) && filters.limit > 0) {
    query.limit = filters.limit;
  }
  return readMeetingsSurface<MeetingsListData>(
    () =>
      bffFetch({
        method: "GET",
        path: paths.mgmtMeetings(),
        query: Object.keys(query).length > 0 ? query : undefined,
      }),
    (raw) => {
      const data = isRecord(raw.data) ? raw.data : raw;
      const itemsRaw = Array.isArray(data.items)
        ? data.items
        : Array.isArray(raw.items)
          ? raw.items
          : undefined;
      if (!itemsRaw) return undefined;
      return {
        items: itemsRaw.filter(isRecord).map((item) => {
          const meetingId = optText(item.meeting_id ?? item.id) ?? "";
          const waitState = normalizeMeetingWaitState(item.wait_state, item);
          const rest = { ...item };
          delete rest.wait_state;
          const safeHref = buildMeetingDetailHref(meetingId);
          if (safeHref !== null) {
            rest.href = safeHref;
          } else {
            delete rest.href;
          }
          if (waitState !== null) {
            rest.wait_state = waitState;
          }
          return rest as unknown as MeetingSummaryItem;
        }),
        next_cursor:
          typeof data.next_cursor === "string"
            ? data.next_cursor
            : typeof raw.next_cursor === "string"
              ? raw.next_cursor
              : null,
        summary: isRecord(data.summary) ? (data.summary as MeetingsListData["summary"]) : undefined,
      };
    },
  );
}

export interface ListMeetingProposalsFilters {
  status?: string;
  personaId?: string;
  meetingId?: string;
}

export function getMeetingProposals(
  filters: ListMeetingProposalsFilters = {},
): Promise<MeetingsRead<MeetingProposalsData>> {
  const query: Record<string, string | undefined> = {};
  if (filters.status?.trim()) query.status = filters.status.trim();
  if (filters.personaId?.trim()) query.persona_id = filters.personaId.trim();
  if (filters.meetingId?.trim()) query.meeting_id = filters.meetingId.trim();
  return readMeetingsSurface<MeetingProposalsData>(
    () =>
      bffFetch({
        method: "GET",
        path: paths.mgmtMeetingProposals(),
        query: Object.keys(query).length > 0 ? query : undefined,
      }),
    (raw) => {
      const data = isRecord(raw.data) ? raw.data : raw;
      const itemsRaw = Array.isArray(data.items)
        ? data.items
        : Array.isArray(raw.items)
          ? raw.items
          : undefined;
      if (!itemsRaw) return undefined;
      return {
        items: itemsRaw.filter(isRecord).map((item) => {
          const proposalId = String(item.proposal_id ?? item.id ?? "").trim();
          const meetingId = typeof item.meeting_id === "string" && item.meeting_id.trim() ? item.meeting_id.trim() : null;
          const ds = isRecord(item.downstream) ? item.downstream : {};
          return {
            ...item,
            proposal_id: proposalId,
            meeting_id: meetingId,
            meeting_href: buildMeetingDetailHref(meetingId),
            downstream: {
              target: typeof ds.target === "string" ? ds.target : null,
              id: typeof ds.id === "string" ? ds.id : null,
              status: typeof ds.status === "string" ? ds.status : "pending",
              href: typeof ds.href === "string" ? ds.href : null,
            },
          } as MeetingProposalItem;
        }),
      };
    },
  );
}

export function formatMeetingRosterRule(rule?: MeetingRosterRule | null): string {
  if (!isRecord(rule)) return "—";
  const description = typeof rule.description === "string" ? rule.description.trim() : "";
  if (description) return description;

  const parts: string[] = [];
  if (typeof rule.chair === "string" && rule.chair.trim()) {
    parts.push(`chair: ${rule.chair.trim()}`);
  }
  const participants = Array.isArray(rule.participants)
    ? rule.participants
        .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        .map((p) => p.trim())
    : [];
  if (participants.length > 0) {
    parts.push(`participants: ${participants.join(" + ")}`);
  }
  if (typeof rule.min_trading_personas === "number" && Number.isFinite(rule.min_trading_personas)) {
    parts.push(`min_trading_personas=${rule.min_trading_personas}`);
  }
  if (rule.requires_risk === true) {
    parts.push("requires_risk");
  }
  if (rule.requires_red_team === true) {
    const assignedCase =
      typeof rule.red_team_assigned_case === "string" ? rule.red_team_assigned_case.trim() : "";
    parts.push(assignedCase ? `requires_red_team (${assignedCase})` : "requires_red_team");
  }
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export function getMeetingCatalogue(
  filters: { personaId?: string } = {},
): Promise<MeetingsRead<MeetingCatalogueData>> {
  const query = filters.personaId?.trim() ? { persona_id: filters.personaId.trim() } : undefined;
  return readMeetingsSurface<MeetingCatalogueData>(
    () =>
      bffFetch({
        method: "GET",
        path: paths.mgmtMeetingCatalogue(),
        query,
      }),
    (raw) => {
      const data = isRecord(raw.data) ? raw.data : raw;
      const typesRaw = Array.isArray(data.types) ? data.types : Array.isArray(raw.types) ? raw.types : undefined;
      const scheduleRaw = Array.isArray(data.schedule)
        ? data.schedule
        : Array.isArray(raw.schedule)
          ? raw.schedule
          : [];
      const refusalsRaw = Array.isArray(data.refusals)
        ? data.refusals
        : Array.isArray(raw.refusals)
          ? raw.refusals
          : [];
      if (!typesRaw) return undefined;
      return {
        types: typesRaw.filter(isRecord) as unknown as MeetingTypeRule[],
        schedule: scheduleRaw.filter(isRecord) as unknown as MeetingScheduleEntry[],
        refusals: refusalsRaw.filter(isRecord) as unknown as MeetingRefusalEntry[],
        summary: isRecord(data.summary) ? (data.summary as MeetingCatalogueData["summary"]) : undefined,
      };
    },
  );
}

export function mgmtMeetingReviewPath(meetingId: string): string {
  return `${paths.mgmtMeetingDetail(meetingId)}/review`;
}

export function resolveMeetingReviewCause(
  cleaned: Record<string, unknown>,
  synthesis?: MeetingSynthesis | null,
): string | null {
  const opReview = isRecord(cleaned.operator_review) ? cleaned.operator_review : null;
  const candidates = [
    cleaned.synthesis_unreadable_reason,
    cleaned.unreadable_reason,
    synthesis?.unreadable_reason,
    synthesis?.cause,
    opReview?.cause,
    opReview?.unreadable_reason,
  ];
  for (const cand of candidates) {
    if (typeof cand === "string" && cand.trim()) {
      return cand.trim();
    }
  }
  const outcome = String(cleaned.outcome ?? synthesis?.outcome ?? "").trim().toUpperCase();
  const status = String(cleaned.status ?? "").trim().toUpperCase();
  if (outcome === "REVIEW" || status === "REVIEW" || opReview !== null) {
    return "unknown";
  }
  return null;
}

export function normalizeOperatorReview(
  raw: unknown,
  fallbackCause?: string | null,
): MeetingOperatorReview | null {
  if (!isRecord(raw)) return null;
  const status = String(raw.status ?? "").trim().toLowerCase();
  const noteRaw = raw.note ?? raw.rationale;
  const note = typeof noteRaw === "string" && noteRaw.trim() ? noteRaw.trim() : null;
  const reviewedByRaw = raw.reviewed_by ?? raw.reviewedBy ?? raw.actor ?? raw.decided_by;
  const reviewedBy =
    typeof reviewedByRaw === "string" && reviewedByRaw.trim() ? reviewedByRaw.trim() : null;
  const reviewedAtRaw = raw.reviewed_at ?? raw.reviewedAt ?? raw.decided_at ?? raw.timestamp;
  const reviewedAt =
    typeof reviewedAtRaw === "string" && reviewedAtRaw.trim() ? reviewedAtRaw.trim() : null;
  const causeRaw = raw.cause ?? raw.unreadable_reason;
  const cause =
    (typeof causeRaw === "string" && causeRaw.trim() ? causeRaw.trim() : null) ??
    (fallbackCause && fallbackCause.trim() ? fallbackCause.trim() : "unknown");

  if (status === "reviewed" || (note && (reviewedBy || reviewedAt))) {
    const disposition =
      typeof raw.disposition === "string" && raw.disposition.trim()
        ? raw.disposition.trim()
        : "closed_no_proposal";
    return {
      ...raw,
      status: "reviewed",
      disposition,
      note,
      reviewed_by: reviewedBy,
      reviewed_at: reviewedAt,
      cause,
      unreadable_reason: cause,
    };
  }
  if (status === "pending") {
    return {
      ...raw,
      status: "pending",
      disposition: null,
      note: null,
      reviewed_by: null,
      reviewed_at: null,
      cause,
      unreadable_reason: cause,
    };
  }
  return null;
}

export function collectMeetingEvidenceRefs(cleaned: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  const refs: string[] = [];
  const pushRef = (val: unknown) => {
    if (typeof val === "string") {
      const s = val.trim();
      if (s && !seen.has(s)) {
        seen.add(s);
        refs.push(s);
      }
      return;
    }
    if (isRecord(val)) {
      for (const k of ["ref", "evidence_ref", "ref_id", "item_id", "id", "source_id", "record_id"]) {
        const s = typeof val[k] === "string" ? val[k].trim() : "";
        if (s) {
          if (!seen.has(s)) {
            seen.add(s);
            refs.push(s);
          }
          return;
        }
      }
    }
  };

  if (Array.isArray(cleaned.evidence_refs)) {
    for (const r of cleaned.evidence_refs) pushRef(r);
  }
  if (Array.isArray(cleaned.case_file_items)) {
    for (const cf of cleaned.case_file_items) {
      if (isRecord(cf)) pushRef(cf.item_id ?? cf.source_id ?? cf.id);
    }
  }
  const preRead = cleaned.pre_read;
  const preReadItems = Array.isArray(preRead)
    ? preRead
    : isRecord(preRead)
      ? Array.isArray(preRead.interpretations)
        ? preRead.interpretations
        : Array.isArray(preRead.items)
          ? preRead.items
          : []
      : [];
  for (const interp of preReadItems) {
    if (isRecord(interp) && Array.isArray(interp.citations)) {
      for (const c of interp.citations) pushRef(c);
    }
  }
  if (Array.isArray(cleaned.rounds)) {
    for (const rnd of cleaned.rounds) {
      if (isRecord(rnd) && Array.isArray(rnd.positions)) {
        for (const pos of rnd.positions) {
          if (isRecord(pos) && Array.isArray(pos.citations)) {
            for (const c of pos.citations) pushRef(c);
          }
        }
      }
    }
  }
  if (isRecord(cleaned.synthesis) && typeof cleaned.synthesis.dissent_memo_id === "string") {
    pushRef(cleaned.synthesis.dissent_memo_id);
  }
  if (typeof cleaned.attribution_record_id === "string") {
    pushRef(cleaned.attribution_record_id);
  } else if (isRecord(cleaned.attribution_record) && typeof cleaned.attribution_record.record_id === "string") {
    pushRef(cleaned.attribution_record.record_id);
  }
  return refs;
}


const MEETING_ACTION_STATES: readonly MeetingActionState[] = [
  "open",
  "in_progress",
  "waiting_for_input",
  "waiting_human_input",
  "submitted",
  "returned",
  "accepted",
  "superseded",
  "dispatch_pending",
];

function optText(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export function resolveMeetingActionEvidenceHref(
  kind?: string | null,
  artifactId?: string | null,
  explicitHref?: string | null,
): string | null {
  const normKind = (kind ?? "").trim().toLowerCase();
  const id = optText(artifactId);
  if (normKind === "research_note" || id?.startsWith("note-") || explicitHref?.trim().startsWith("note-")) {
    return null;
  }
  if (explicitHref && (explicitHref.startsWith("/management/") || /^https?:\/\//i.test(explicitHref))) {
    return explicitHref;
  }
  if (!id) return explicitHref ?? null;
  if (id.startsWith("/management/") || /^https?:\/\//i.test(id)) {
    return id;
  }
  if (id.startsWith("evref-")) {
    return `/management/evidence?ref_id=${encodeURIComponent(id)}`;
  }
  if (normKind === "research_artifact" || id.startsWith("artifact-") || id.startsWith("rart-")) {
    return `/management/artifacts/${encodeURIComponent(id)}`;
  }
  if (normKind === "meeting" || id.startsWith("mtg-")) {
    return `/management/meetings/${encodeURIComponent(id)}`;
  }
  return `/management/evidence?ref_id=${encodeURIComponent(id)}`;
}

function normalizeActionEvidenceList(rawRefs: unknown): {
  refs: string[];
  items: MeetingActionEvidenceRef[];
} {
  if (!Array.isArray(rawRefs)) return { refs: [], items: [] };
  const refs: string[] = [];
  const items: MeetingActionEvidenceRef[] = [];
  const seen = new Set<string>();
  for (const r of rawRefs) {
    if (typeof r === "string" && r.trim()) {
      const id = r.trim();
      if (seen.has(id)) continue;
      seen.add(id);
      refs.push(id);
      items.push({
        id,
        kind: id.startsWith("note-") ? "research_note" : id.startsWith("artifact-") || id.startsWith("rart-") ? "research_artifact" : null,
        href: resolveMeetingActionEvidenceHref(null, id, id),
      });
      continue;
    }
    if (isRecord(r)) {
      const explicitHref = optText(r.href ?? r.route_href ?? r.routeHref);
      const id = optText(r.artifact_id ?? r.ref ?? r.id ?? r.item_id ?? r.evidence_ref ?? explicitHref);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const kind = optText(r.kind);
      const checksum = optText(r.checksum);
      const href = resolveMeetingActionEvidenceHref(kind, id, explicitHref);
      refs.push(explicitHref ?? id);
      items.push({ id, kind, checksum, href });
    }
  }
  return { refs, items };
}

function normalizeActionEvidenceNotes(rawNotes: unknown): MeetingActionEvidenceNote[] {
  if (!Array.isArray(rawNotes)) return [];
  return rawNotes
    .filter(isRecord)
    .map((n): MeetingActionEvidenceNote | null => {
      const noteId = optText(n.note_id ?? n.id);
      const title = optText(n.title);
      const body = optText(n.body);
      if (!noteId && !title && !body) return null;
      return {
        note_id: noteId ?? "note",
        title: title ?? "",
        body: body ?? "",
        source_refs: Array.isArray(n.source_refs)
          ? n.source_refs.filter((s): s is string => typeof s === "string" && !!s.trim())
          : [],
        actor_id: optText(n.actor_id),
        ticket_id: optText(n.ticket_id),
        checksum: optText(n.checksum),
      };
    })
    .filter((n): n is MeetingActionEvidenceNote => n !== null);
}

function normalizeActionStateToken(rawState: unknown, isDispatchPending = false): MeetingActionState {
  if (isDispatchPending) return "dispatch_pending";
  const token = String(rawState ?? "").trim().toLowerCase();
  if (token === "waiting_human_input") return "waiting_for_input";
  if ((MEETING_ACTION_STATES as readonly string[]).includes(token)) {
    return token as MeetingActionState;
  }
  return "unknown";
}

function normalizeLiveOwnerStatus(raw: unknown): MeetingActionLiveOwnerStatus | null {
  if (typeof raw === "string" && raw.trim()) {
    return {
      status: "ok",
      state: normalizeActionStateToken(raw),
      reason: null,
      revision: null,
      required_actor: null,
      review_decision: null,
      review_reason: null,
    };
  }
  if (!isRecord(raw)) return null;
  const status = optText(raw.status) ?? "ok";
  const nestedTicket = isRecord(raw.ticket) ? raw.ticket : {};
  const rawState = raw.action_state ?? raw.state ?? nestedTicket.action_state ?? nestedTicket.state;
  const state = rawState !== undefined && rawState !== null ? normalizeActionStateToken(rawState) : null;
  const { refs, items } = normalizeActionEvidenceList(raw.evidence_refs ?? nestedTicket.evidence_refs);
  const reviewObj = isRecord(raw.review_decision)
    ? raw.review_decision
    : isRecord(nestedTicket.review_decision)
      ? nestedTicket.review_decision
      : {};
  const revisionRaw = raw.revision ?? nestedTicket.revision;
  return {
    status,
    state,
    reason: optText(raw.reason),
    submitted_at: optText(raw.submitted_at ?? nestedTicket.submitted_at),
    revision: typeof revisionRaw === "number" || typeof revisionRaw === "string" ? revisionRaw : null,
    required_actor: optText(raw.required_actor ?? nestedTicket.required_actor),
    ...(refs.length > 0 ? { evidence_refs: refs, evidence_items: items } : {}),
    review_decision: optText(reviewObj.decision),
    review_reason: optText(reviewObj.reason),
  };
}

/** Apply the same response's reveal boundary to every work card, including ticket readback. */
export function projectMeetingActionIdentity(
  action: MeetingActionItem,
  projection?: { anonymised_labels_revealed?: unknown; label_reveal?: unknown },
): MeetingActionItem {
  if (projection?.anonymised_labels_revealed !== false) return action;
  const labels = isRecord(projection.label_reveal) ? projection.label_reveal : {};
  const anonymous = (id: string | null | undefined) =>
    Object.entries(labels).find(([, value]) => value === id)?.[0] ?? "#?";
  const hiddenOwner = action.owner_kind === "persona" ||
    Boolean(action.owner_id?.startsWith("persona-"));
  const hiddenNext = action.required_actor === action.owner_id && hiddenOwner ||
    Boolean(action.required_actor?.startsWith("persona-"));
  const liveActor = action.live_owner_status?.required_actor;
  const hiddenLiveNext = Boolean(liveActor) && (
    (liveActor === action.owner_id && hiddenOwner) ||
    Boolean(liveActor?.startsWith("persona-"))
  );
  let nextReview = action.next_review;
  for (const id of [action.owner_id, action.required_actor]) {
    if (id?.startsWith("persona-") && nextReview) nextReview = nextReview.split(id).join(anonymous(id));
  }
  return {
    ...action,
    ...(hiddenOwner ? { owner_id: null, owner_label: action.owner_id ? anonymous(action.owner_id) : /^#/.test(action.owner_label || "") ? action.owner_label : "#?", owner_role: null } : {}),
    ...(hiddenNext ? {
      required_actor: anonymous(action.required_actor), required_actor_label: null, required_actor_role: null,
    } : {}),
    ...(hiddenLiveNext && action.live_owner_status ? {
      live_owner_status: { ...action.live_owner_status, required_actor: anonymous(liveActor) },
    } : {}),
    next_review: nextReview,
  };
}

function boundTicketId(raw: Record<string, unknown>): string | null {
  return optText(
    raw.ticket_id ??
      (isRecord(raw.downstream) && typeof raw.downstream.id === "string" ? raw.downstream.id : null) ??
      (typeof raw.action_id === "string" && raw.action_id.startsWith("rt-") ? raw.action_id : null),
  );
}

export function normalizeMeetingAction(raw: unknown): MeetingActionItem | null {
  if (!isRecord(raw)) return null;
  const origin = isRecord(raw.meeting_action) ? raw.meeting_action : {};
  const downstream = isRecord(raw.downstream) ? raw.downstream : {};
  const dispatchError = optText(raw.dispatch_error);
  const rawStateToken = String(raw.action_state ?? raw.state ?? raw.status ?? "").trim().toLowerCase();
  const explicitTicketId = boundTicketId(raw);
  const isDispatchPending =
    rawStateToken === "dispatch_pending" || Boolean(dispatchError && !explicitTicketId);
  const ticketId = isDispatchPending ? explicitTicketId : (explicitTicketId ?? optText(raw.action_id));
  const actionId =
    ticketId ??
    optText(raw.action_id) ??
    optText(raw.source_action_id ?? origin.source_action_id) ??
    optText(raw.id) ??
    (isDispatchPending
      ? `dispatch_pending:${optText(raw.title ?? raw.deliverable ?? raw.owner_id ?? raw.assignee) ?? "pending"}`
      : null);
  if (!actionId) return null;
  const state = normalizeActionStateToken(raw.action_state ?? raw.state ?? raw.status, isDispatchPending);
  const humanInput = isRecord(raw.human_input) ? raw.human_input : {};
  const combinedRawRefs = [
    ...(Array.isArray(raw.evidence_refs) ? raw.evidence_refs : []),
    ...(Array.isArray(humanInput.evidence_refs) ? humanInput.evidence_refs : []),
  ];
  const { refs, items: evidenceItems } = normalizeActionEvidenceList(combinedRawRefs);
  const evidenceNotes = normalizeActionEvidenceNotes(raw.evidence_notes);
  const review = isRecord(raw.review) ? raw.review : {};
  const reviewDecisionObj = isRecord(raw.review_decision) ? raw.review_decision : {};
  const recordedDispObj = isRecord(raw.recorded_disposition) ? raw.recorded_disposition : {};
  const inputRequestObj = isRecord(raw.input_request) ? raw.input_request : {};
  const owner = isRecord(raw.assignee) ? raw.assignee
    : isRecord(raw.owner) ? raw.owner
    : isRecord(origin.assignee) ? origin.assignee
    : isRecord(origin.owner) ? origin.owner : {};
  const ownerKind = optText(raw.owner_kind ?? raw.assignee_kind ?? owner.kind ?? origin.owner_kind ?? origin.assignee_kind);
  const ownerId = optText(
    raw.owner_id ?? raw.assignee_id ?? owner.id ?? origin.owner_id ?? origin.assignee_id ??
      (typeof raw.assignee === "string" ? raw.assignee : null) ??
      (typeof origin.assignee === "string" ? origin.assignee : null) ??
      (typeof raw.owner === "string" ? raw.owner : null),
  );
  const ownerLabel = optText(
    raw.owner_display_name ?? raw.assignee_display_name ?? raw.assignee_label ?? raw.owner_label ?? owner.display_name ??
      owner.label ?? origin.owner_display_name ?? origin.assignee_label ?? origin.owner_label ??
      (typeof raw.assignee === "string" ? raw.assignee : null) ??
      (typeof origin.assignee === "string" ? origin.assignee : null) ?? ownerId ??
      (typeof raw.owner === "string" ? raw.owner : null),
  );
  const liveOwnerStatus = normalizeLiveOwnerStatus(raw.live_owner_status);
  const liveOwnerOk = liveOwnerStatus?.status.trim().toLowerCase() === "ok";
  const executedRaw = raw.executed;
  // Never treat a missing signal as "executed": only a submitted result or explicit flag counts.
  const executed =
    typeof executedRaw === "boolean"
      ? executedRaw
      : state === "submitted" ||
        state === "accepted" ||
        (state === "returned" && refs.length > 0) ||
        (liveOwnerOk &&
          (liveOwnerStatus?.state === "submitted" || liveOwnerStatus?.state === "accepted"));
  const downstreamHref = optText(downstream.href);
  const linksObj = isRecord(raw.links) ? raw.links : {};
  const ticketApiHref = ticketId
    ? optText(
        raw.ticket_api_href ??
          linksObj.ticket ??
          (downstreamHref && downstreamHref.startsWith("/api/") ? downstreamHref : null),
      ) ?? `/api/v1/research/tickets/${encodeURIComponent(ticketId)}`
    : null;
  const ticketHref = ticketId ? buildMeetingActionTicketHref(ticketId) : null;
  const humanRequirement = optText(
    raw.human_requirement ?? (ownerKind === "human" ? raw.description : null),
  );
  const reviewReason = optText(
    raw.review_reason ?? reviewDecisionObj.reason ?? recordedDispObj.reason ?? review.reason,
  );
  const reviewDecision = optText(
    reviewDecisionObj.decision ??
      recordedDispObj.decision ??
      review.decision ??
      (typeof raw.review_decision === "string" ? raw.review_decision : null),
  );
  const missingInput = optText(
    raw.missing_input ?? inputRequestObj.reason ?? humanRequirement ?? raw.reason,
  );
  const revisionRaw = raw.revision;
  return {
    action_id: actionId,
    source_action_id: optText(raw.source_action_id ?? origin.source_action_id ?? raw.action_id),
    source_state: optText(raw.action_state ?? raw.state ?? raw.status),
    ticket_id: ticketId,
    origin_meeting_id: optText(raw.origin_meeting_id ?? raw.meeting_id ?? origin.meeting_id),
    title: optText(raw.title),
    owner_label: ownerLabel,
    owner_id: ownerId,
    owner_kind: ownerKind,
    owner_role: optText(raw.owner_role ?? owner.role ?? origin.owner_role),
    deliverable: optText(raw.deliverable ?? raw.requested_material ?? origin.deliverable),
    acceptance_criterion: optText(raw.acceptance_criterion ?? origin.acceptance_criterion),
    due_at: optText(raw.due_at ?? origin.due_at),
    next_review: optText(raw.next_review ?? origin.next_review),
    ...(typeof raw.overdue === "boolean" ? { overdue: raw.overdue } : {}),
    state,
    executed,
    snapshot_executed: typeof executedRaw === "boolean" ? executedRaw : state === "submitted" || state === "accepted" || refs.length > 0,
    evidence_refs: refs,
    evidence_items: evidenceItems,
    ...(evidenceNotes.length > 0 ? { evidence_notes: evidenceNotes } : {}),
    ...(raw.evidence_omitted === true ? { evidence_omitted: true } : {}),
    ...(typeof raw.evidence_available === "boolean" ? { evidence_available: raw.evidence_available } : {}),
    review_decision: reviewDecision,
    review_reason: reviewReason,
    review_source: optText(
      raw.review_source ?? reviewDecisionObj.review_source ?? recordedDispObj.review_source ?? review.source,
    ),
    required_actor: optText(raw.required_actor ?? (liveOwnerOk ? liveOwnerStatus?.required_actor : null)),
    required_actor_label: optText(raw.required_actor_display_name ?? raw.required_actor_label),
    required_actor_role: optText(raw.required_actor_role),
    next_transition: optText(raw.response_action ?? raw.next_transition),
    human_requirement: humanRequirement,
    missing_input: missingInput,
    ticket_href: ticketHref,
    ticket_api_href: ticketApiHref,
    downstream_ref: optText(raw.downstream_ref ?? downstream.id ?? ticketId),
    dispatch_error: dispatchError,
    live_owner_status: liveOwnerStatus,
    revision: typeof revisionRaw === "number" || typeof revisionRaw === "string" ? revisionRaw : null,
    submitted_at: optText(raw.submitted_at),
    last_failed_chair_review: normalizeFailedChairReview(raw.last_failed_chair_review),
    decision_kind: optText(raw.decision_kind),
  };
}

function normalizeMeetingActionList(raw: unknown): MeetingActionItem[] {
  return Array.isArray(raw)
    ? raw.map(normalizeMeetingAction).filter((a): a is MeetingActionItem => a !== null)
    : [];
}

function mergePriorActionReviews(
  items: MeetingActionItem[],
  rawReviews: unknown,
): MeetingActionItem[] {
  if (!Array.isArray(rawReviews) || rawReviews.length === 0 || items.length === 0) return items;
  const byId = new Map<string, Record<string, unknown>>();
  for (const rev of rawReviews) {
    if (!isRecord(rev)) continue;
    const id = optText(rev.action_id ?? rev.ticket_id);
    if (id) byId.set(id, rev);
  }
  if (byId.size === 0) return items;
  return items.map((item) => {
    const rev = byId.get(item.action_id);
    if (!rev) return item;
    const decision = optText(rev.decision);
    const reason = optText(rev.reason);
    const receipt = isRecord(rev.owner_receipt) ? normalizeMeetingAction(rev.owner_receipt) : null;
    const nextState: MeetingActionState =
      receipt?.state ??
      (decision === "accept" || decision === "accepted"
        ? "accepted"
        : decision === "return" || decision === "returned"
          ? "returned"
          : item.state);
    return {
      ...item,
      state: nextState,
      executed: item.executed || nextState === "accepted",
      review_decision: item.review_decision ?? decision,
      review_reason: item.review_reason ?? reason,
    };
  });
}

/** Owner unavailable, empty, and permission denied stay distinct. */
export function normalizePriorActions(
  raw: unknown,
  actionRead?: unknown,
  priorActionsSource?: unknown,
  priorActionReviews?: unknown,
): MeetingActionsRead | undefined {
  if (raw === undefined || raw === null) {
    if (actionRead === undefined && priorActionsSource === undefined) return undefined;
  }

  const rawObj = isRecord(raw) ? raw : null;
  const sourceObj = isRecord(priorActionsSource) ? priorActionsSource : null;
  const readObj = isRecord(actionRead) ? actionRead : null;

  const rawItemsSource = Array.isArray(raw)
    ? raw
    : Array.isArray(rawObj?.items)
      ? rawObj.items
      : Array.isArray(sourceObj?.items)
        ? sourceObj.items
        : Array.isArray(readObj?.items)
          ? readObj.items
          : null;
  const items = mergePriorActionReviews(
    rawItemsSource ? normalizeMeetingActionList(rawItemsSource) : [],
    priorActionReviews,
  );

  // Inspect explicit status on raw object, prior_actions_source, and action_read.
  const candidates = [rawObj, sourceObj, readObj].filter(
    (c): c is Record<string, unknown> => c !== null,
  );
  let explicitStatus = "";
  let explicitReason = "";
  let hasMore = false;
  let pageDenied = false;
  let pageUnavailable = false;
  let pageReason = "";
  let incomplete = false;

  for (const c of candidates) {
    const st = String(c.status ?? c.state ?? "").trim().toLowerCase();
    const rsn = optText(c.reason) ?? "";
    // BFF shape_meeting_detail sets action_read.reason="live_action_owner_status_not_recorded"
    // when adopted actions exist and no action_read was supplied; do not mistake that for a
    // prior_actions source outage when prior_actions is an empty list.
    if (st === "unavailable" && rsn === "live_action_owner_status_not_recorded" && c === readObj && !sourceObj) {
      continue;
    }
    if (c.has_more === true || optText(c.next_page_token)) hasMore = true;
    if (st && !["ok", "not_recorded"].includes(st)) {
      incomplete = true;
      if (!pageReason && rsn) pageReason = rsn;
    }
    if (st === "unavailable" || st === "error") pageUnavailable = true;
    if (["denied", "forbidden", "permission_denied"].includes(st)) pageDenied = true;
    if (!explicitStatus && st) {
      explicitStatus = st;
      explicitReason = rsn;
    }
    const pages = isRecord(c.pages) ? c.pages : null;
    if (pages) {
      for (const p of Object.values(pages)) {
        if (!isRecord(p)) continue;
        const pst = String(p.status ?? "").trim().toLowerCase();
        const prsn = optText(p.reason) ?? "";
        if (p.has_more === true || optText(p.next_page_token)) hasMore = true;
        if (pst && !["ok", "not_recorded"].includes(pst)) {
          incomplete = true;
          if (!pageReason && prsn) pageReason = prsn;
        }
        if (pst === "denied" || pst === "forbidden" || pst === "permission_denied") {
          pageDenied = true;
          if (!pageReason && prsn) pageReason = prsn;
        } else if (pst === "unavailable" || pst === "error") {
          pageUnavailable = true;
          if (!pageReason && prsn) pageReason = prsn;
        }
      }
    }
  }

  const effectiveReason = explicitReason || pageReason || "unknown";

  if (
    explicitStatus === "forbidden" ||
    explicitStatus === "permission_denied" ||
    explicitStatus === "denied" ||
    (pageDenied && items.length === 0)
  ) {
    return { state: "forbidden", reason: effectiveReason };
  }

  if (
    (explicitStatus === "unavailable" || explicitStatus === "error" || pageUnavailable) &&
    items.length === 0
  ) {
    return { state: "unavailable", reason: effectiveReason };
  }

  if (rawItemsSource !== null || explicitStatus === "ok" || explicitStatus === "not_recorded" || explicitStatus === "degraded" || incomplete || hasMore) {
    const degraded =
      incomplete ||
      explicitStatus === "degraded" ||
      explicitStatus === "unavailable" ||
      pageUnavailable ||
      pageDenied;
    return {
      state: "ok",
      items,
      ...(degraded ? { degraded_reason: effectiveReason } : {}),
      ...(hasMore ? { has_more: true } : {}),
    };
  }

  return undefined;
}

function normalizeCapabilities(
  raw: unknown,
  labelReveal?: unknown,
  participants?: unknown,
): MeetingParticipantCapability[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const reverseReveal = new Map<string, string>();
  if (isRecord(labelReveal)) {
    for (const [anon, pid] of Object.entries(labelReveal)) {
      if (typeof pid === "string" && pid.trim() && typeof anon === "string" && anon.trim()) {
        reverseReveal.set(pid.trim(), anon.trim());
      }
    }
  }
  const displayNameById = new Map<string, string>();
  if (Array.isArray(participants)) {
    for (const p of participants) {
      if (!isRecord(p)) continue;
      const pid = optText(p.persona_id);
      const dname = optText(p.persona_display_name);
      if (pid && dname) displayNameById.set(pid, dname);
    }
  }
  return raw.filter(isRecord).map((c, i) => {
    const personaId = optText(c.persona_id);
    const personaDisplayName =
      optText(c.persona_display_name) ?? (personaId ? displayNameById.get(personaId) ?? null : null);
    // Keep label strictly anonymous when no explicit round label is present so
    // unrevealed meetings never leak persona_id or persona_display_name.
    const label =
      optText(c.label ?? c.participant_label) ??
      (personaId ? reverseReveal.get(personaId) ?? null : null) ??
      `#${i + 1}`;
    const limits = Array.isArray(c.limits ?? c.limitations)
      ? ((c.limits ?? c.limitations) as unknown[]).filter(
          (x): x is string => typeof x === "string" && !!x.trim(),
        )
      : [];
    const allowedDeliverables = Array.isArray(c.allowed_deliverables)
      ? c.allowed_deliverables.filter((x): x is string => typeof x === "string" && !!x.trim())
      : [];
    const denialReasons = Array.isArray(c.denial_reasons)
      ? c.denial_reasons.filter((x): x is string => typeof x === "string" && !!x.trim())
      : [];
    const canReceive =
      typeof c.can_receive_persona_action === "boolean"
        ? c.can_receive_persona_action
        : typeof c.can_be_assigned === "boolean"
          ? c.can_be_assigned
          : typeof c.executable === "boolean"
            ? c.executable
            : null;
    return {
      label,
      role: optText(c.role),
      persona_id: personaId,
      persona_display_name: personaDisplayName,
      status: optText(c.status),
      reason: optText(c.reason ?? c.blocked_reason),
      can_receive_persona_action: canReceive,
      ...(allowedDeliverables.length > 0 ? { allowed_deliverables: allowedDeliverables } : {}),
      ...(denialReasons.length > 0 ? { denial_reasons: denialReasons } : {}),
      limits,
    };
  });
}

export type MeetingActionEvidenceRefInput =
  | string
  | {
      kind?: string;
      artifact_id?: string;
      artifactId?: string;
    };

export interface MeetingActionResponseInput {
  ticketId: string;
  ticketPath?: string;
  /** Owner-provided next transition: `submit` (human deliverable) or `provide_input` (Persona resume). */
  transition: string;
  evidenceNote?: { title: string; body: string; sourceRefs?: string[] };
  evidenceRefs?: MeetingActionEvidenceRefInput[];
  revision?: string | number;
}

export const MEETING_ACTION_NOTE_TITLE_MAX = 120;
export const MEETING_ACTION_NOTE_BODY_MAX = 2000;
export const MEETING_ACTION_TRANSITIONS: readonly string[] = ["submit", "provide_input"];

export type MeetingActionFieldError = "transition" | "note_required" | "title_too_long" | "body_too_long";

function normalizeTypedEvidenceRefsInput(
  refs: MeetingActionEvidenceRefInput[] | undefined,
): Array<{ kind: string; artifact_id: string }> {
  if (!Array.isArray(refs)) return [];
  return refs
    .map((r) => {
      if (typeof r === "string") {
        const id = r.trim();
        if (!id) return null;
        return {
          kind: id.startsWith("note-") ? "research_note" : "research_artifact",
          artifact_id: id,
        };
      }
      if (isRecord(r)) {
        const id = optText(r.artifact_id ?? r.artifactId);
        if (!id) return null;
        const kind = optText(r.kind) ?? (id.startsWith("note-") ? "research_note" : "research_artifact");
        return { kind, artifact_id: id };
      }
      return null;
    })
    .filter((r): r is { kind: string; artifact_id: string } => r !== null);
}

export function validateMeetingActionResponse(input: MeetingActionResponseInput): MeetingActionFieldError | null {
  if (!MEETING_ACTION_TRANSITIONS.includes(input.transition)) return "transition";
  const title = input.evidenceNote?.title.trim() ?? "";
  const body = input.evidenceNote?.body.trim() ?? "";
  const typedRefs = normalizeTypedEvidenceRefsInput(input.evidenceRefs);
  const hasRefs = typedRefs.length > 0;
  if (!title && !body && !hasRefs) return "note_required";
  if ((title || body) && (!title || !body)) return "note_required";
  if (title.length > MEETING_ACTION_NOTE_TITLE_MAX) return "title_too_long";
  if (body.length > MEETING_ACTION_NOTE_BODY_MAX) return "body_too_long";
  return null;
}

export type MeetingActionResponseResult =
  | { state: "ok"; action: MeetingActionItem | null; replayed: boolean }
  | { state: "invalid"; reason: MeetingActionFieldError }
  | { state: "conflict"; reason: string }
  | { state: "forbidden"; reason: string }
  | { state: "unavailable"; reason: string };

async function invalidateHumanInboxForTicket(ticketId: string): Promise<void> {
  const inboxItemId = `meeting_action:${ticketId}`;
  const matchInboxQuery = (q: {
    queryKey: readonly unknown[];
    state?: { data?: unknown };
  }) => {
    const keyMatch = q.queryKey.some((part) => {
      if (typeof part !== "string") return false;
      const lower = part.toLowerCase();
      return (
        lower.includes("humaninbox") ||
        lower.includes("human_inbox") ||
        lower.includes("human-inbox") ||
        lower.includes("humangate") ||
        lower.includes("human_gate") ||
        lower.includes("human-gate") ||
        lower.includes("inbox") ||
        lower === "v5.live.anonymous" ||
        part === ticketId ||
        part === inboxItemId
      );
    });
    if (keyMatch) return true;
    const data = q.state?.data;
    if (Array.isArray(data)) {
      return data.some(
        (entry) =>
          isRecord(entry) &&
          (entry.id === inboxItemId ||
            entry.inbox_id === inboxItemId ||
            entry.sourceId === ticketId ||
            entry.source_id === ticketId ||
            entry.ticket_id === ticketId ||
            entry.kind === "meeting_action"),
      );
    }
    if (isRecord(data)) {
      return (
        data.id === inboxItemId ||
        data.inbox_id === inboxItemId ||
        data.sourceId === ticketId ||
        data.source_id === ticketId ||
        data.ticket_id === ticketId
      );
    }
    return false;
  };
  const clients = new Set<QueryClient>([getSharedQueryClient(), ...knownQueryClients]);
  for (const qc of clients) {
    try {
      await qc.invalidateQueries({ predicate: matchInboxQuery });
      qc.removeQueries({ predicate: matchInboxQuery, type: "inactive" });
    } catch {
      // Query client invalidation is best-effort per client.
    }
  }
  try {
    emitV5Event({
      channel: "oversight.humanInbox",
      type: "meeting_action.responded",
      payload: {
        ticket_id: ticketId,
        inbox_id: inboxItemId,
      },
    });
  } catch {
    // Realtime event emission is best-effort.
  }
}

/**
 * Read the canonical research ticket directly (`GET /api/v1/research/tickets/{ticket_id}`),
 * including resolved `evidence_notes` (`title`, `body`, `source_refs`) after the ticket
 * leaves the `human_actionable=true` inbox list.
 */
export function getMeetingActionTicket(
  ticketIdOrPath: string,
): Promise<MeetingsRead<MeetingActionItem>> {
  const clean = String(ticketIdOrPath ?? "").trim();
  if (!clean) {
    return Promise.resolve({ state: "not_found", reason: "missing_ticket_id", owner: "research" });
  }
  const path = clean.startsWith("/api/v1/research/tickets/")
    ? clean
    : `/api/v1/research/tickets/${encodeURIComponent(clean)}`;
  return readMeetingsSurface<MeetingActionItem>(
    () =>
      bffFetch({
        method: "GET",
        path,
      }),
    (raw) => {
      const data = isRecord(raw.data) ? raw.data : raw;
      const ticket = isRecord(data.ticket) ? data.ticket : data;
      return normalizeMeetingAction(ticket) ?? undefined;
    },
  );
}

/**
 * Human response on the ORIGINAL research ticket (no new page, no new backend id).
 * Sends canonical RW-01/BFF command fields (`action`, `expected_revision`,
 * `evidence_note`, `evidence_refs`) with `Idempotency-Key`.
 */
export async function submitMeetingActionResponse(
  input: MeetingActionResponseInput,
  idempotencyKey?: string,
): Promise<MeetingActionResponseResult> {
  const invalid = validateMeetingActionResponse(input);
  if (invalid) return { state: "invalid", reason: invalid };
  const ticketId = input.ticketId.trim();
  if (!ticketId) return { state: "unavailable", reason: "missing_ticket_id" };
  if (shouldCheckLiveWriteGate()) {
    const allowed = await liveWriteGated();
    if (!allowed) return { state: "unavailable", reason: "live_write_gate_closed" };
  }
  const note = input.evidenceNote;
  const typedRefs = normalizeTypedEvidenceRefsInput(input.evidenceRefs);
  const parsedRevision =
    typeof input.revision === "number"
      ? input.revision
      : typeof input.revision === "string" && input.revision.trim() !== ""
        ? Number(input.revision)
        : undefined;
  const body: Record<string, unknown> = {
    action: input.transition,
    ...(parsedRevision !== undefined && Number.isFinite(parsedRevision)
      ? { expected_revision: parsedRevision }
      : {}),
    ...(note && note.title.trim() && note.body.trim()
      ? {
          evidence_note: {
            title: note.title.trim(),
            body: note.body.trim(),
            ...(note.sourceRefs && note.sourceRefs.length > 0
              ? { source_refs: note.sourceRefs }
              : {}),
          },
        }
      : {}),
    ...(typedRefs.length > 0 ? { evidence_refs: typedRefs } : {}),
  };
  const path =
    input.ticketPath && input.ticketPath.startsWith("/api/v1/research/tickets/")
      ? input.ticketPath
      : `/api/v1/research/tickets/${encodeURIComponent(ticketId)}`;
  try {
    const raw = await bffFetch({
      method: "PATCH",
      path,
      body,
      idempotencyKey: idempotencyKey?.trim() || mintIdempotencyKey(),
    });
    const rec = isRecord(raw) ? raw : {};
    const data = isRecord(rec.data) ? rec.data : rec;
    const ticket = isRecord(data.ticket) ? data.ticket : data;
    const action = normalizeMeetingAction({
      ...ticket,
      action_id: ticket.action_id ?? ticket.ticket_id ?? ticketId,
      ticket_id: ticket.ticket_id ?? ticketId,
    });
    const replayed =
      rec.replayed === true ||
      data.replayed === true ||
      (isRecord(rec.meta) && rec.meta.replayed === true);
    await invalidateHumanInboxForTicket(ticketId);
    return { state: "ok", action, replayed };
  } catch (err) {
    if (err instanceof BffError) {
      const reason = extractErrorReason(err);
      if (err.status === 409 || err.status === 412) return { state: "conflict", reason };
      if (err.status === 401 || err.status === 403) return { state: "forbidden", reason };
      return { state: "unavailable", reason };
    }
    return {
      state: "unavailable",
      reason: err instanceof Error && err.message.trim() ? err.message.trim() : MEETINGS_REASON_UNKNOWN,
    };
  }
}

function normalizeMeetingDetailPayload(raw: Record<string, unknown>): MeetingDetail | undefined {
  const data = isRecord(raw.data) ? raw.data : raw;
  const resolvedId = String(
    data.meeting_id ?? data.id ?? data.request_id ?? raw.meeting_id ?? raw.id ?? raw.request_id ?? "",
  ).trim();
  if (!resolvedId) return undefined;
  const cleaned = stripPrivateMemory(data);
  const synthesisRaw = isRecord(cleaned.synthesis)
    ? (cleaned.synthesis as unknown as MeetingSynthesis)
    : null;
  const reviewCause = resolveMeetingReviewCause(cleaned, synthesisRaw);
  const synthesis = synthesisRaw
    ? {
        ...synthesisRaw,
        ...(reviewCause && synthesisRaw.unreadable_reason === undefined
          ? { unreadable_reason: reviewCause }
          : {}),
        ...(reviewCause && synthesisRaw.cause === undefined ? { cause: reviewCause } : {}),
      }
    : null;
  const operatorReview = normalizeOperatorReview(cleaned.operator_review, reviewCause);
  const proposalsRaw = Array.isArray(cleaned.proposals)
    ? cleaned.proposals
    : Array.isArray(synthesis?.proposals)
      ? synthesis.proposals
      : [];
  const evidenceRefs = collectMeetingEvidenceRefs(cleaned);
  const replayed =
    typeof cleaned.replayed === "boolean"
      ? cleaned.replayed
      : typeof raw.replayed === "boolean"
        ? raw.replayed
        : isRecord(raw.meta) && typeof raw.meta.replayed === "boolean"
          ? raw.meta.replayed
          : undefined;
  const synthesisRecord = isRecord(cleaned.synthesis) ? cleaned.synthesis : undefined;
  const priorActions = normalizePriorActions(
    cleaned.prior_actions ?? synthesisRecord?.prior_actions,
    cleaned.action_read ?? synthesisRecord?.action_read,
    cleaned.prior_actions_source ?? synthesisRecord?.prior_actions_source,
    cleaned.prior_action_reviews ??
      cleaned.action_review_dispatches ??
      synthesisRecord?.action_reviews ??
      synthesisRecord?.prior_action_reviews,
  );
  const displayActionOwner = (action: MeetingActionItem) => projectMeetingActionIdentity(action, cleaned);
  if (priorActions?.state === "ok") priorActions.items = priorActions.items.map(displayActionOwner);
  // A legacy local action_id can identify a draft. Only bound receipts belong here.
  const inRoundActions: MeetingActionItem[] = [];
  if (Array.isArray(cleaned.in_round_actions) && hasMeetingEnded(cleaned) && !isGatePanelRecord(cleaned)) {
    const seen = new Set(priorActions?.state === "ok" ? priorActions.items.map(a => a.ticket_id) : []);
    for (const receipt of cleaned.in_round_actions) {
      if (!isRecord(receipt)) continue;
      const ticket = boundTicketId(receipt);
      if (!isSafeMeetingRouteId(ticket) || seen.has(ticket)) continue;
      const action = normalizeMeetingAction(receipt);
      if (!action || action.state === "dispatch_pending" || action.dispatch_error ||
          (action.origin_meeting_id && action.origin_meeting_id !== resolvedId)) continue;
      seen.add(ticket);
      inRoundActions.push(displayActionOwner(action));
    }
  }
  const capabilities = normalizeCapabilities(
    cleaned.participant_capabilities ??
      cleaned.participant_action_capabilities ??
      synthesisRecord?.participant_capabilities ??
      synthesisRecord?.participant_action_capabilities,
    cleaned.label_reveal,
    cleaned.participants,
  );
  const rawOutcomeToken = String(cleaned.outcome ?? synthesis?.outcome ?? "").trim().toLowerCase();
  const decisionKind = optText(
    cleaned.decision_kind ??
      synthesisRecord?.decision_kind ??
      (rawOutcomeToken === "retain_pool" ? "retain_pool" : null),
  );
  const normalizedPositions = Array.isArray(cleaned.positions)
    ? (cleaned.positions.filter(isRecord) as unknown as MeetingRoundPosition[])
    : undefined;
  const normalizedRounds = Array.isArray(cleaned.rounds)
    ? cleaned.rounds.filter(isRecord).map((round) => ({
        ...round,
        positions: Array.isArray(round.positions) ? round.positions.filter(isRecord) : [],
      }) as unknown as MeetingRound)
    : normalizedPositions && normalizedPositions.length > 0
      ? [{ round: 1, mode: "independent", positions: normalizedPositions } as MeetingRound]
      : [];
  const normalizedMemos = Array.isArray(cleaned.memos)
    ? (cleaned.memos.filter(isRecord) as unknown as MeetingGatePanelMemo[])
    : isRecord(cleaned.memo)
      ? [cleaned.memo as unknown as MeetingGatePanelMemo]
      : undefined;
  const normalizedMemo = isRecord(cleaned.memo)
    ? (cleaned.memo as unknown as MeetingGatePanelMemo)
    : normalizedMemos && normalizedMemos.length > 0
      ? normalizedMemos[0]
      : undefined;
  const waitState = normalizeMeetingWaitState(cleaned.wait_state, cleaned);
  const safeHref = buildMeetingDetailHref(resolvedId);
  const cleanedWithoutWait = { ...cleaned };
  delete cleanedWithoutWait.wait_state;
  delete cleanedWithoutWait.href;
  return {
    ...cleanedWithoutWait,
    id: resolvedId,
    meeting_id: resolvedId,
    meeting_type: String(cleaned.meeting_type ?? cleaned.type ?? cleaned.session_class ?? ""),
    status: String(cleaned.status ?? ""),
    ...(safeHref !== null ? { href: safeHref } : {}),
    ...(waitState !== null ? { wait_state: waitState } : {}),
    ...(reviewCause !== null
      ? {
          unreadable_reason:
            typeof cleaned.unreadable_reason === "string" && cleaned.unreadable_reason.trim()
              ? cleaned.unreadable_reason.trim()
              : reviewCause,
          synthesis_unreadable_reason:
            typeof cleaned.synthesis_unreadable_reason === "string" &&
            cleaned.synthesis_unreadable_reason.trim()
              ? cleaned.synthesis_unreadable_reason.trim()
              : reviewCause,
        }
      : {}),
    operator_review: operatorReview,
    evidence_refs: evidenceRefs,
    participants: Array.isArray(cleaned.participants)
      ? (cleaned.participants.filter(isRecord) as unknown as MeetingParticipant[])
      : [],
    case_file_items: Array.isArray(cleaned.case_file_items)
      ? (cleaned.case_file_items.filter(isRecord) as unknown as MeetingCaseFileItem[])
      : [],
    rounds: normalizedRounds,
    ...(normalizedPositions !== undefined
      ? { positions: normalizedPositions }
      : normalizedRounds[0]?.positions
        ? { positions: normalizedRounds[0].positions }
        : {}),
    ...(normalizedMemo !== undefined ? { memo: normalizedMemo } : {}),
    ...(normalizedMemos !== undefined ? { memos: normalizedMemos } : {}),
    synthesis,
    prior_action_review_failures: Array.isArray(cleaned.prior_action_review_failures)
      ? cleaned.prior_action_review_failures.map(normalizeFailedChairReview).filter((r): r is FailedChairReviewRef => r !== null && r.reviewing_meeting_id === resolvedId)
      : [],
    adopted_actions: normalizeMeetingActionList(
      cleaned.adopted_actions ?? cleaned.actions ?? synthesis?.actions,
    ).map(displayActionOwner),
    in_round_actions: inRoundActions,
    ...(priorActions !== undefined ? { prior_actions: priorActions } : {}),
    no_action_reason: optText(cleaned.no_action_reason ?? synthesis?.no_action_reason),
    ...(decisionKind ? { decision_kind: decisionKind } : {}),
    ...(capabilities !== undefined ? { participant_capabilities: capabilities } : {}),
    proposals: proposalsRaw.filter(isRecord) as unknown as MeetingProposalItem[],
    writebacks: Array.isArray(cleaned.writebacks)
      ? (cleaned.writebacks.filter(isRecord) as unknown as MeetingWritebackEntry[])
      : [],
    ...(replayed !== undefined ? { replayed } : {}),
  } as MeetingDetail;
}

export function getMeetingDetail(meetingId: string): Promise<MeetingsRead<MeetingDetail>> {
  return readMeetingsSurface<MeetingDetail>(
    () =>
      bffFetch({
        method: "GET",
        path: paths.mgmtMeetingDetail(meetingId),
      }),
    normalizeMeetingDetailPayload,
  );
}

export function buildFollowUpConveneInput(
  detail: Pick<
    MeetingDetail,
    | "meeting_id"
    | "meeting_type"
    | "topic"
    | "chair_persona_id"
    | "participants"
    | "subject_ref"
    | "evidence_refs"
    | "attribution_record_id"
  >,
): ConveneMeetingInput {
  const meetingType = String(detail.meeting_type || "MT-1").trim() || "MT-1";
  const baseTopic = String(detail.topic ?? "").trim();
  const topic = baseTopic
    ? `${baseTopic} (follow-up research for ${detail.meeting_id})`
    : `Follow-up research for ${detail.meeting_id}`;
  const participantIds = Array.from(
    new Set(
      [
        ...(Array.isArray(detail.participants)
          ? detail.participants.map((p) => String(p.persona_id ?? "").trim())
          : []),
        String(detail.chair_persona_id ?? "").trim(),
      ].filter(Boolean),
    ),
  );
  const evidenceRefs =
    Array.isArray(detail.evidence_refs) && detail.evidence_refs.length > 0
      ? detail.evidence_refs
      : [detail.meeting_id];
  return {
    meeting_type: meetingType,
    topic,
    ...(participantIds.length > 0 ? { participants: participantIds } : {}),
    subject_ref: detail.subject_ref ?? { source_meeting_id: detail.meeting_id },
    evidence_refs: evidenceRefs,
    ...(detail.attribution_record_id ? { attribution_record_id: detail.attribution_record_id } : {}),
  };
}

function shouldCheckLiveWriteGate(): boolean {
  if (detectMode() === "live") return true;
  if (!getMockResolver()) return true;
  const env = readBffEnv();
  return env?.VITE_BFF_REAL_WRITES !== undefined;
}

export async function conveneMeeting(
  input: ConveneMeetingInput,
  idempotencyKey?: string,
): Promise<MeetingsRead<ConveneMeetingReceipt>> {
  if (shouldCheckLiveWriteGate()) {
    const allowed = await liveWriteGated();
    if (!allowed) {
      return { state: "unavailable", reason: "live_write_gate_closed", owner: "consultation" };
    }
  }
  const key = idempotencyKey?.trim() || mintIdempotencyKey();
  return readMeetingsSurface<ConveneMeetingReceipt>(
    () =>
      bffFetch({
        method: "POST",
        path: paths.mgmtMeetingConvene(),
        body: input,
        idempotencyKey: key,
      }),
    (raw) => {
      const data = isRecord(raw.data) ? raw.data : raw;
      const meetingId = String(data.meeting_id ?? raw.meeting_id ?? data.id ?? "").trim();
      if (!meetingId) return undefined;
      return {
        ...data,
        meeting_id: meetingId,
        status: String(data.status ?? raw.status ?? "convened"),
      } as ConveneMeetingReceipt;
    },
  );
}

export async function reviewMeeting(
  meetingId: string,
  input: ReviewMeetingInput,
  idempotencyKey?: string,
): Promise<MeetingsRead<MeetingDetail>> {
  const cleanId = String(meetingId ?? "").trim();
  if (!cleanId) {
    return { state: "not_found", reason: "missing_meeting_id", owner: "consultation" };
  }
  const cleanNote = String(input?.note ?? "").trim();
  if (!cleanNote) {
    return { state: "unavailable", reason: "review_note_required", owner: "consultation" };
  }
  if (countMeetingReviewNoteChars(cleanNote) > MEETING_OPERATOR_REVIEW_NOTE_MAX_CHARS) {
    return { state: "unavailable", reason: "review_note_too_long", owner: "consultation" };
  }
  if (shouldCheckLiveWriteGate()) {
    const allowed = await liveWriteGated();
    if (!allowed) {
      return { state: "unavailable", reason: "live_write_gate_closed", owner: "consultation" };
    }
  }
  const key = idempotencyKey?.trim() || mintIdempotencyKey();
  const res = await readMeetingsSurface<MeetingDetail>(
    () =>
      bffFetch({
        method: "POST",
        path: mgmtMeetingReviewPath(cleanId),
        body: { note: cleanNote },
        idempotencyKey: key,
      }),
    normalizeMeetingDetailPayload,
  );
  if (res.state === "ok") {
    const inboxItemId = `meeting_review:${cleanId}`;
    const matchInboxQuery = (q: {
      queryKey: readonly unknown[];
      state?: { data?: unknown };
    }) => {
      const keyMatch = q.queryKey.some((part) => {
        if (typeof part !== "string") return false;
        const lower = part.toLowerCase();
        return (
          lower.includes("humaninbox") ||
          lower.includes("human_inbox") ||
          lower.includes("human-inbox") ||
          lower.includes("humangate") ||
          lower.includes("human_gate") ||
          lower.includes("human-gate") ||
          lower.includes("governancedecisionqueue") ||
          lower.includes("inbox") ||
          lower === "v5.live.anonymous" ||
          part === cleanId ||
          part === inboxItemId
        );
      });
      if (keyMatch) return true;
      const data = q.state?.data;
      if (Array.isArray(data)) {
        return data.some(
          (entry) =>
            (typeof entry === "string" &&
              (entry === inboxItemId || entry === cleanId || entry.includes(cleanId))) ||
            (isRecord(entry) &&
              (entry.id === inboxItemId ||
                entry.inbox_id === inboxItemId ||
                entry.meetingId === cleanId ||
                entry.meeting_id === cleanId ||
                entry.kind === "meeting_review")),
        );
      }
      if (isRecord(data)) {
        return (
          data.id === inboxItemId ||
          data.inbox_id === inboxItemId ||
          data.meetingId === cleanId ||
          data.meeting_id === cleanId
        );
      }
      return false;
    };
    const clients = new Set<QueryClient>([getSharedQueryClient(), ...knownQueryClients]);
    for (const qc of clients) {
      try {
        await qc.invalidateQueries({ predicate: matchInboxQuery });
        qc.removeQueries({ predicate: matchInboxQuery, type: "inactive" });
      } catch {
        // Query client invalidation is best-effort per client.
      }
    }
    try {
      emitV5Event({
        channel: "oversight.humanInbox",
        type: "meeting_review.resolved",
        payload: {
          meeting_id: cleanId,
          inbox_id: inboxItemId,
          operator_review: res.data.operator_review ?? null,
        },
      });
    } catch {
      // Realtime event emission is best-effort.
    }
  }
  return res;
}

export const meetings = {
  list: getMeetings,
  proposals: getMeetingProposals,
  catalogue: getMeetingCatalogue,
  detail: getMeetingDetail,
  convene: conveneMeeting,
  review: reviewMeeting,
};
