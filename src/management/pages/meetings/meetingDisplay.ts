import type { TFunction } from "i18next";
import { reasonCodeDisplay, statusLabel } from "@/lib/enumLabels";
import type {
  MeetingActionsRead,
  MeetingDeliberativeConclusion,
  MeetingDetail,
  MeetingGatePanelConclusion,
  MeetingGatePanelReviewer,
  MeetingParticipant,
  MeetingRoundPosition,
  MeetingsListData,
  MeetingSummaryItem,
  MeetingWaitState,
} from "@/lib/bff-v1/meetings";
import {
  buildMeetingActionTicketHref,
  buildMeetingDetailHref,
  isMeetingEffectivelyWaiting,
  isSafeMeetingRouteId,
} from "@/lib/bff-v1/meetings";
import { readCaseFileView, type CaseFileClaim } from "@/lib/bff-v1/caseFile";

const FAILED_EXECUTION_STATES = new Set(["dead_letter", "execution_failed"]);

export const TERMINAL_MEETING_STATUSES = new Set([
  "closed",
  "completed",
  "refused",
  "cancelled",
  "canceled",
]);

export function isTerminalMeetingStatus(status: unknown): boolean {
  return TERMINAL_MEETING_STATUSES.has(String(status ?? "").trim().toLowerCase());
}

/** A missing round is not evidence that round one (or zero) occurred. */
export function knownMeetingRound(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

export const GATE_PANEL_TERMINAL_STATUSES = new Set([
  "published",
  "completed",
  "closed",
  "cancelled",
  "canceled",
  "rejected",
  "dead_lettered",
  "failed",
  "expired",
]);

const RAW_ID_PATTERN = /^(?:persona|consult|envelope-publication|mtg)-[a-z0-9-]+$/i;
const INTERNAL_ID_IN_TEXT_PATTERN = /\b(?:persona|consult|envelope-publication|mtg)-[a-z0-9-]+\b/i;
const WAIT_RAW_ASSIGNEE_ID_RE =
  /^(?:persona|user|trader|advisor|servant|agent|rt|tkt|act|mtg|consult)[-_][a-z0-9_-]+$/i;
const WAIT_PARTICIPANT_ID_IN_TEXT_RE =
  /(?<![A-Za-z0-9_-])(?:persona|advisor|trader|servant|user|agent)[-_][a-z0-9][a-z0-9_-]*(?![A-Za-z0-9_-])/gi;
const WAIT_MEETING_ID_IN_TEXT_RE =
  /(?<![A-Za-z0-9_-])(?:consult|envelope-publication|mtg)[-_][a-z0-9][a-z0-9_-]*(?![A-Za-z0-9_-])/gi;
const WAIT_TICKET_ID_IN_TEXT_RE =
  /(?<![A-Za-z0-9_-])(?:rt|tkt|act)[-_][a-z0-9][a-z0-9_-]*(?![A-Za-z0-9_-])/gi;
const OPERATOR_TICKET_ROLES = new Set([
  "operator",
  "approver",
  "admin",
  "ops",
  "platform_admin",
  "portfolio_manager",
]);

export function canAccessMeetingTicketRoute(opts: {
  roles?: readonly string[] | null;
  loading?: boolean | null;
  anonymisedLabelsRevealed?: boolean | null;
  priorActionsState?: MeetingActionsRead["state"] | null;
}): boolean {
  if (opts.loading === true) return false;
  if (opts.anonymisedLabelsRevealed === false) return false;
  if (opts.priorActionsState === "forbidden") return false;
  if (!Array.isArray(opts.roles) || opts.roles.length === 0) return false;
  const normalizedRoles = opts.roles
    .map((r) => String(r).trim().toLowerCase())
    .filter(Boolean);
  if (normalizedRoles.length === 0) return false;
  return normalizedRoles.some((r) => OPERATOR_TICKET_ROLES.has(r));
}
const WAIT_RAW_ENUM_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const WAIT_DEFAULT_QUESTION_RES = [
  /^Await submitted research return for\s+\S+\.?$/i,
  /^Wait(?:ing)? for (?:submitted )?(?:research )?(?:evidence|return) (?:for|on)\s+\S+\.?$/i,
];
const WAIT_ISO_DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isDeliberativeConclusion(
  conclusion: MeetingSummaryItem["conclusion"],
): conclusion is MeetingDeliberativeConclusion {
  return (
    isRecord(conclusion) &&
    typeof conclusion.proposal_count === "number" &&
    Number.isFinite(conclusion.proposal_count) &&
    typeof conclusion.adopted_action_count === "number" &&
    Number.isFinite(conclusion.adopted_action_count) &&
    typeof conclusion.rejected_action_count === "number" &&
    Number.isFinite(conclusion.rejected_action_count) &&
    typeof conclusion.has_dissent_memo === "boolean"
  );
}

export function asGatePanelConclusion(
  conclusion: MeetingSummaryItem["conclusion"],
): MeetingGatePanelConclusion | null {
  if (!isRecord(conclusion) || isDeliberativeConclusion(conclusion)) return null;
  return conclusion as MeetingGatePanelConclusion;
}

export function meetingExecutionStatus(meeting: Pick<MeetingSummaryItem, "execution_state">): string {
  const state = meeting.execution_state;
  const raw = state && typeof state === "object" ? state.status : state;
  return String(raw ?? "").trim().toLowerCase();
}

export function meetingLastError(
  meeting: Pick<MeetingSummaryItem, "execution_state" | "last_error">,
): string {
  const state = meeting.execution_state;
  const nested = state && typeof state === "object" ? state.last_error : null;
  return String(nested ?? meeting.last_error ?? "").trim();
}

/**
 * Mirrors Consultation `_effective_status`: only non-terminal deliberative
 * meetings are failed. When Consultation supplies `effective_status`, trust it
 * over raw `execution_state.status` (so a closed meeting with a lingering
 * `dead_letter` background job stays closed); when `effective_status` is absent
 * in legacy responses, fall back to `execution_state` only for non-terminal
 * meetings.
 */
export function isFailedMeeting(
  meeting: Pick<
    MeetingSummaryItem,
    "execution_state" | "effective_status" | "session_class" | "meeting_type" | "consultation_type"
  > & { status?: string | null },
): boolean {
  if (isGatePanelMeeting(meeting)) {
    return false;
  }
  if (isTerminalMeetingStatus(meeting.status)) {
    return false;
  }
  const effectiveStatus = String(meeting.effective_status ?? "").trim().toLowerCase();
  if (effectiveStatus) {
    return FAILED_EXECUTION_STATES.has(effectiveStatus);
  }
  return FAILED_EXECUTION_STATES.has(meetingExecutionStatus(meeting));
}

export function isGatePanelMeeting(
  meeting: Pick<
    MeetingSummaryItem,
    "session_class" | "meeting_type" | "consultation_type"
  >,
): boolean {
  const sessionClass = String(meeting.session_class ?? "").trim().toLowerCase();
  const meetingType = String(meeting.meeting_type ?? "").trim().toLowerCase();
  const consultationType = String(meeting.consultation_type ?? "").trim().toLowerCase();
  return (
    sessionClass === "gate_panel" ||
    meetingType === "gate_panel" ||
    meetingType === "persona_panel" ||
    consultationType === "persona_panel"
  );
}

export function isGatePanelTypeFilter(typeFilter: string): boolean {
  const norm = typeFilter.trim().toLowerCase();
  return norm === "gate_panel" || norm === "persona_panel";
}

export function matchesMeetingTypeFilter(
  meeting: MeetingSummaryItem,
  typeFilter: string,
): boolean {
  const clean = typeFilter.trim();
  if (!clean) return true;
  if (isGatePanelTypeFilter(clean)) {
    return isGatePanelMeeting(meeting);
  }
  if (isGatePanelMeeting(meeting)) {
    return false;
  }
  return String(meeting.meeting_type ?? "").trim().toLowerCase() === clean.toLowerCase();
}

export interface HiddenFailedMeetingsSummary {
  count: number;
  isPartial: boolean;
  ownerExcludedCount: number;
  clientFilteredCount: number;
}

/**
 * Count failed meetings hidden under the active list filters without issuing an
 * extra list request.
 *
 * `summary.dead_letter_count` reports rows omitted server-side by the owner
 * (not present in `items`), while `clientFilteredCount` counts returned failed
 * rows matching `typeFilter` that the Center hides locally until
 * `include_failed=true`. When `next_cursor` is present and client-side hiding
 * contributes to `count`, `isPartial` marks the count as a lower bound.
 */
export function summarizeHiddenFailedMeetings(
  data: Pick<MeetingsListData, "items" | "next_cursor" | "summary">,
  typeFilter = "",
): HiddenFailedMeetingsSummary {
  const rawOwnerExcluded = data.summary?.dead_letter_count;
  const ownerExcludedCount =
    !isGatePanelTypeFilter(typeFilter) &&
    typeof rawOwnerExcluded === "number" &&
    Number.isInteger(rawOwnerExcluded) &&
    rawOwnerExcluded > 0
      ? rawOwnerExcluded
      : 0;
  const clientFilteredCount = data.items.filter(
    (m) => matchesMeetingTypeFilter(m, typeFilter) && isFailedMeeting(m),
  ).length;
  const hasNextPage = typeof data.next_cursor === "string" && data.next_cursor.trim().length > 0;
  return {
    count: ownerExcludedCount + clientFilteredCount,
    isPartial: hasNextPage && clientFilteredCount > 0,
    ownerExcludedCount,
    clientFilteredCount,
  };
}

export function meetingEffectiveStatus(
  meeting: Pick<MeetingSummaryItem, "effective_status" | "status">,
): string {
  const effective = String(meeting.effective_status ?? "").trim();
  if (effective) return effective;
  return String(meeting.status ?? "").trim();
}

export function isWaitingForEvidenceMeeting(
  meeting: Pick<
    MeetingSummaryItem,
    | "status"
    | "outcome"
    | "effective_status"
    | "execution_state"
    | "session_class"
    | "meeting_type"
    | "consultation_type"
    | "closed_at"
    | "completed_at"
  > & { synthesis?: { outcome?: string | null } | null },
): boolean {
  if (isGatePanelMeeting(meeting) || isFailedMeeting(meeting)) {
    return false;
  }
  return isMeetingEffectivelyWaiting(meeting as unknown as Record<string, unknown>);
}

export type FormattedWaitDeadline =
  | { state: "missing" }
  | { state: "invalid"; raw: string }
  | { state: "ok"; text: string; iso: string };

export function formatMeetingWaitDeadline(
  iso: string | null | undefined,
  locale?: string,
): FormattedWaitDeadline {
  const raw = String(iso ?? "").trim();
  if (!raw) return { state: "missing" };
  const match = WAIT_ISO_DATE_RE.exec(raw);
  if (!match) return { state: "invalid", raw };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hasTime = match[4] !== undefined;
  const hour = hasTime ? Number(match[4]) : 0;
  const minute = hasTime ? Number(match[5]) : 0;
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  if (
    !Number.isInteger(year) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return { state: "invalid", raw };
  }
  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return { state: "invalid", raw };
  }
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return { state: "invalid", raw };
  const date = new Date(parsed);
  const text = new Intl.DateTimeFormat(locale || undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(hasTime
      ? {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          timeZoneName: "short",
        }
      : {}),
  })
    .format(date)
    .replace(/[\u00a0\u2009\u202f]+/g, " ")
    .trim();
  return { state: "ok", text, iso: raw };
}

export function buildMeetingSummaryPersonaNameMap(
  meeting: MeetingSummaryItem | MeetingDetail | undefined,
  t: TFunction,
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  if (!meeting) return map;
  const detail = meeting as MeetingDetail;
  if (detail.anonymised_labels_revealed === false) return map;

  const addEntry = (
    id: string | null | undefined,
    displayName: string | null | undefined,
    nameMissing?: boolean | null,
  ) => {
    const cleanId = String(id ?? "").trim();
    if (!cleanId || nameMissing === true) return;
    const normalized = formatMeetingSystemPersonaName(cleanId, displayName, false, t);
    if (isDistinctDisplayName(normalized, cleanId)) {
      map.set(cleanId, normalized.trim());
    }
  };

  addEntry(meeting.chair_persona_id, meeting.chair_persona_display_name, meeting.chair_persona_name_missing);
  addEntry(meeting.subject_persona_id, meeting.subject_persona_display_name, meeting.subject_persona_name_missing);
  addEntry(meeting.persona_id, meeting.persona_display_name, meeting.persona_name_missing);
  addEntry(meeting.sponsor_persona_id, meeting.sponsor_persona_display_name, meeting.sponsor_persona_name_missing);
  for (const p of meeting.participants ?? []) {
    addEntry(p.persona_id, p.persona_display_name, p.persona_name_missing);
  }
  const detailMap = buildMeetingPersonaNameMap(detail, t);
  for (const [k, v] of detailMap.entries()) {
    if (!map.has(k)) map.set(k, v);
  }
  const actions = [
    ...(detail.adopted_actions ?? []),
    ...(detail.prior_actions?.state === "ok" ? detail.prior_actions.items : []),
  ];
  for (const action of actions) {
    addEntry(action.owner_id, action.owner_label, false);
  }
  return map;
}

export interface ResolvedWaitAssignee {
  text: string | null;
  state: "missing" | "resolved" | "masked" | "unresolved";
}

export function resolveMeetingWaitAssignee(
  assignee: string | null | undefined,
  meeting: MeetingSummaryItem | MeetingDetail | undefined,
  t: TFunction,
  personaNameMap?: ReadonlyMap<string, string>,
): ResolvedWaitAssignee {
  const trimmed = String(assignee ?? "").trim();
  if (!trimmed) return { text: null, state: "missing" };
  const lower = trimmed.toLowerCase();
  if (lower === "operator") {
    return { text: t("meetingsCenter.detail.convenedByOperator"), state: "resolved" };
  }
  if (lower === "human") {
    return { text: t("meetingsCenter.detail.followThrough.humanOwner"), state: "resolved" };
  }
  const revealed = (meeting as MeetingDetail | undefined)?.anonymised_labels_revealed !== false;
  if (!revealed) {
    if (/^#\d+$/.test(trimmed)) {
      return { text: trimmed, state: "masked" };
    }
    return { text: t("meetingsCenter.detail.followThrough.anonymousParticipant"), state: "masked" };
  }
  if (lower === "unassigned") {
    return { text: t("meetingsCenter.waitEvidence.unassigned"), state: "unresolved" };
  }
  const systemName = formatMeetingSystemPersonaName(trimmed, null, false, t);
  if (isDistinctDisplayName(systemName, trimmed)) {
    return { text: systemName.trim(), state: "resolved" };
  }
  const names = personaNameMap ?? buildMeetingSummaryPersonaNameMap(meeting, t);
  const mappedName = names.get(trimmed);
  if (mappedName) {
    return { text: mappedName, state: "resolved" };
  }
  const matchedParticipant = (meeting?.participants ?? []).find(
    (p) => String(p.persona_id ?? "").trim() === trimmed,
  );
  if (matchedParticipant?.role) {
    return { text: formatMeetingRoleLabel(matchedParticipant.role, t), state: "resolved" };
  }
  if (meeting?.chair_persona_id && String(meeting.chair_persona_id).trim() === trimmed) {
    return { text: formatMeetingRoleLabel("chair", t), state: "resolved" };
  }
  if (
    RAW_ID_PATTERN.test(trimmed) ||
    WAIT_RAW_ASSIGNEE_ID_RE.test(trimmed) ||
    /^role:/i.test(trimmed) ||
    WAIT_RAW_ENUM_RE.test(trimmed)
  ) {
    return { text: t("meetingsCenter.waitEvidence.assigneeUnresolved"), state: "unresolved" };
  }
  return { text: trimmed, state: "resolved" };
}

export interface FormattedWaitQuestion {
  text: string | null;
  replaced: boolean;
}

export function formatMeetingWaitQuestion(
  question: string | null | undefined,
  meeting: MeetingSummaryItem | MeetingDetail | undefined,
  t: TFunction,
  personaNameMap?: ReadonlyMap<string, string>,
): FormattedWaitQuestion {
  const trimmed = String(question ?? "").trim();
  if (!trimmed) return { text: null, replaced: false };
  if (WAIT_DEFAULT_QUESTION_RES.some((re) => re.test(trimmed))) {
    return { text: t("meetingsCenter.waitEvidence.defaultQuestionFallback"), replaced: true };
  }
  const deliverableLabel = formatMeetingDeliverable(trimmed, t);
  if (deliverableLabel !== trimmed) {
    return { text: deliverableLabel, replaced: true };
  }
  if (
    RAW_ID_PATTERN.test(trimmed) ||
    WAIT_RAW_ASSIGNEE_ID_RE.test(trimmed) ||
    WAIT_RAW_ENUM_RE.test(trimmed)
  ) {
    return { text: t("meetingsCenter.waitEvidence.questionUnreadableFallback"), replaced: true };
  }
  const revealed = (meeting as MeetingDetail | undefined)?.anonymised_labels_revealed !== false;
  const meetingRefText = t("meetingsCenter.waitEvidence.unresolvedMeetingRef");
  const ticketRefText = t("meetingsCenter.waitEvidence.unresolvedTicketRef");
  if (!revealed) {
    const anonText = t("meetingsCenter.detail.followThrough.anonymousParticipant");
    const redacted = trimmed
      .replace(WAIT_PARTICIPANT_ID_IN_TEXT_RE, anonText)
      .replace(WAIT_MEETING_ID_IN_TEXT_RE, meetingRefText)
      .replace(WAIT_TICKET_ID_IN_TEXT_RE, ticketRefText);
    return { text: redacted, replaced: redacted !== trimmed };
  }
  const names = personaNameMap ?? buildMeetingSummaryPersonaNameMap(meeting, t);
  const participantRefText = t("meetingsCenter.waitEvidence.unresolvedParticipant");
  const rendered = replaceMeetingPersonaIds(trimmed, names)
    .replace(WAIT_PARTICIPANT_ID_IN_TEXT_RE, (matched) => {
      const systemName = formatMeetingSystemPersonaName(matched, null, false, t);
      return isDistinctDisplayName(systemName, matched)
        ? systemName.trim()
        : participantRefText;
    })
    .replace(WAIT_MEETING_ID_IN_TEXT_RE, meetingRefText)
    .replace(WAIT_TICKET_ID_IN_TEXT_RE, ticketRefText);
  return { text: rendered, replaced: rendered !== trimmed };
}

export interface ResolvedMeetingWaitNavigation {
  ticketId: string | null;
  linkState: "missing" | "invalid" | "restricted" | "available";
  ticketHref: string | null;
  relation: "prior_meeting" | "current_meeting" | "unknown_origin";
  originMeetingId: string | null;
  originMeetingHref: string | null;
  matchedActionId: string | null;
  inPageActionAnchor: string | null;
}

export function resolveMeetingWaitNavigation(
  waitState: MeetingWaitState | null | undefined,
  meeting: MeetingSummaryItem | MeetingDetail,
  opts: { canAccessTicketRoute: boolean },
): ResolvedMeetingWaitNavigation {
  const rawTicketId = String(waitState?.ticket_id ?? "").trim() || null;
  const detail = meeting as MeetingDetail;
  const currentMeetingId = String(meeting.meeting_id ?? meeting.id ?? "").trim();

  const priorItems = detail.prior_actions?.state === "ok" ? detail.prior_actions.items : [];
  const adoptedItems = Array.isArray(detail.adopted_actions) ? detail.adopted_actions : [];
  const matchedPrior = rawTicketId
    ? priorItems.find((a) => a.ticket_id === rawTicketId || a.action_id === rawTicketId)
    : undefined;
  const matchedAdopted = rawTicketId
    ? adoptedItems.find((a) => a.ticket_id === rawTicketId || a.action_id === rawTicketId)
    : undefined;
  const matchedAction = matchedPrior ?? matchedAdopted;

  let relation: ResolvedMeetingWaitNavigation["relation"] = "unknown_origin";
  let originMeetingId: string | null = null;
  if (matchedPrior) {
    const priorOrigin = String(matchedPrior.origin_meeting_id ?? "").trim();
    if (priorOrigin && priorOrigin !== currentMeetingId && isSafeMeetingRouteId(priorOrigin)) {
      relation = "prior_meeting";
      originMeetingId = priorOrigin;
    } else if (priorOrigin && priorOrigin === currentMeetingId) {
      relation = "current_meeting";
    }
  } else if (matchedAdopted) {
    relation = "current_meeting";
  }

  let linkState: ResolvedMeetingWaitNavigation["linkState"] = "missing";
  let ticketHref: string | null = null;
  if (!rawTicketId) {
    linkState = "missing";
  } else if (!isSafeMeetingRouteId(rawTicketId)) {
    linkState = "invalid";
  } else if (!opts.canAccessTicketRoute) {
    linkState = "restricted";
  } else {
    ticketHref = buildMeetingActionTicketHref(rawTicketId);
    linkState = ticketHref ? "available" : "invalid";
  }

  const originMeetingHref =
    relation === "prior_meeting" &&
    opts.canAccessTicketRoute &&
    originMeetingId &&
    originMeetingId !== currentMeetingId &&
    rawTicketId &&
    isSafeMeetingRouteId(rawTicketId)
      ? buildMeetingDetailHref(originMeetingId, rawTicketId)
      : null;

  const inPageActionAnchor = matchedAction
    ? `#meeting-action-${encodeURIComponent(matchedAction.action_id)}`
    : null;

  return {
    ticketId: rawTicketId,
    linkState,
    ticketHref,
    relation,
    originMeetingId,
    originMeetingHref,
    matchedActionId: matchedAction?.action_id ?? null,
    inPageActionAnchor,
  };
}

export function isGatePanelHistoryItem(meeting: MeetingSummaryItem): boolean {
  const status = String(meeting.status ?? "").trim().toLowerCase();
  return (
    GATE_PANEL_TERMINAL_STATUSES.has(status) ||
    Boolean(meeting.completed_at) ||
    Boolean(meeting.closed_at)
  );
}

export function formatMeetingDateTimeText(iso?: string | null): string {
  const raw = String(iso ?? "").trim();
  if (!raw) return "—";
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return raw;
  return `${new Date(parsed).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function extractGatePanelPoolVersion(meeting: MeetingSummaryItem): string | null {
  const fromGated = meeting.gated_decision?.target_version;
  if (fromGated !== undefined && fromGated !== null && String(fromGated).trim()) {
    return String(fromGated).trim().replace(/^v/i, "");
  }
  for (const text of [meeting.topic, meeting.title]) {
    if (typeof text !== "string" || !text.trim()) continue;
    const match = /\bpool\s+v?(\d+(?:\.\d+)?)\b/i.exec(text);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function extractGatePanelRetryNumber(meeting: MeetingSummaryItem): string | null {
  const id = String(meeting.meeting_id ?? meeting.request_id ?? meeting.id ?? "").trim();
  const match = /-r(\d+)$/i.exec(id);
  return match?.[1] ?? null;
}

function isDistinctDisplayName(name: unknown, rawId?: string | null): name is string {
  if (typeof name !== "string") return false;
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (rawId && trimmed.toLowerCase() === rawId.trim().toLowerCase()) return false;
  if (RAW_ID_PATTERN.test(trimmed)) return false;
  return true;
}

/** One role vocabulary and stable same-role numbering for discussion and work cards. */
export function formatMeetingSpeakerLabel(
  label: string,
  role: string | undefined,
  speakers: Map<string, string>,
  t: TFunction,
): string {
  const effectiveRole = role || "participant";
  const roleName = t(`meetingsCenter.detail.roles.${effectiveRole}`, {
    defaultValue: t("meetingsCenter.detail.roles.participant"),
  });
  const peers = [...speakers].filter(([, value]) => value === effectiveRole);
  const index = peers.findIndex(([value]) => value === label);
  return peers.length > 1 && index >= 0
    ? t("meetingsCenter.detail.speakerNumber", { role: roleName, number: index + 1 })
    : roleName;
}

export function meetingSpeakerRoles(meeting?: MeetingDetail): Map<string, string> {
  return new Map((meeting?.rounds ?? []).flatMap((round) =>
    round.positions.map((position) => [position.label, position.role || "participant"] as const)));
}

export interface MeetingPersonaSubject {
  id?: string;
  displayName?: string | null;
  nameMissing: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractMeetingPreReadEntries(
  preRead: MeetingDetail["pre_read"],
): Array<{ persona_id?: string; persona_display_name?: string | null; persona_name_missing?: boolean }> {
  if (!preRead) return [];
  if (Array.isArray(preRead)) return preRead;
  if (typeof preRead === "object") {
    if (Array.isArray(preRead.interpretations)) return preRead.interpretations;
    if (Array.isArray(preRead.items)) return preRead.items;
  }
  return [];
}

/**
 * Resolve a persona's display subject using only roster names already returned
 * on the meeting detail response. Preserves explicit `name_missing` flags and
 * normalizes known system personas (e.g. persona-risk-officer -> 風控官).
 */
export function resolveMeetingPersonaSubject(
  personaId: string | null | undefined,
  meeting: MeetingDetail | undefined,
  t: TFunction,
  explicitDisplayName?: string | null,
  explicitNameMissing?: boolean | null,
): MeetingPersonaSubject {
  const cleanId = String(personaId ?? "").trim() || undefined;
  let nameMissing = explicitNameMissing === true;
  let candidateName: string | null | undefined = explicitDisplayName;

  if (cleanId && meeting) {
    if (meeting.chair_persona_id === cleanId) {
      if (meeting.chair_persona_name_missing) nameMissing = true;
      if (!candidateName && meeting.chair_persona_display_name) {
        candidateName = meeting.chair_persona_display_name;
      }
    }
    if (meeting.subject_persona_id === cleanId) {
      if (meeting.subject_persona_name_missing) nameMissing = true;
      if (!candidateName && meeting.subject_persona_display_name) {
        candidateName = meeting.subject_persona_display_name;
      }
    }
    if (meeting.persona_id === cleanId) {
      if (meeting.persona_name_missing) nameMissing = true;
      if (!candidateName && meeting.persona_display_name) {
        candidateName = meeting.persona_display_name;
      }
    }
    if (meeting.sponsor_persona_id === cleanId) {
      if (meeting.sponsor_persona_name_missing) nameMissing = true;
      if (!candidateName && meeting.sponsor_persona_display_name) {
        candidateName = meeting.sponsor_persona_display_name;
      }
    }
    const participant = (meeting.participants ?? []).find((p) => p.persona_id === cleanId);
    if (participant) {
      if (participant.persona_name_missing) nameMissing = true;
      if (!candidateName && participant.persona_display_name) {
        candidateName = participant.persona_display_name;
      }
    }
    const gateConclusion = asGatePanelConclusion(meeting.conclusion);
    const reviewer = (gateConclusion?.reviewers ?? []).find((r) => r.persona_id === cleanId);
    if (reviewer) {
      if (reviewer.persona_name_missing) nameMissing = true;
      if (!candidateName && reviewer.persona_display_name) {
        candidateName = reviewer.persona_display_name;
      }
    }
    for (const prop of [...(meeting.proposals ?? []), ...(meeting.synthesis?.proposals ?? [])]) {
      if (prop.sponsor_persona_id === cleanId) {
        if (prop.sponsor_persona_name_missing ?? prop.persona_name_missing) nameMissing = true;
        const propName = prop.sponsor_persona_display_name ?? prop.persona_display_name;
        if (!candidateName && propName) candidateName = propName;
      }
    }
    for (const item of extractMeetingPreReadEntries(meeting.pre_read)) {
      if (item.persona_id === cleanId) {
        if (item.persona_name_missing) nameMissing = true;
        if (!candidateName && item.persona_display_name) candidateName = item.persona_display_name;
      }
    }
    for (const wb of meeting.writebacks ?? []) {
      if (wb.persona_id === cleanId) {
        if (wb.persona_name_missing) nameMissing = true;
        if (!candidateName && wb.persona_display_name) candidateName = wb.persona_display_name;
      }
    }
    if (meeting.anonymised_labels_revealed !== false) {
      const positions = [
        ...(Array.isArray(meeting.positions) ? meeting.positions : []),
        ...(Array.isArray(meeting.rounds)
          ? meeting.rounds.flatMap((r) => (Array.isArray(r.positions) ? r.positions : []))
          : []),
      ];
      for (const pos of positions) {
        if (pos.revealed_persona_id === cleanId || pos.persona_id === cleanId) {
          if (pos.persona_name_missing) nameMissing = true;
          if (!candidateName && pos.persona_display_name) candidateName = pos.persona_display_name;
        }
      }
      const cap = (meeting.participant_capabilities ?? []).find((c) => c.persona_id === cleanId);
      if (cap && !candidateName && cap.persona_display_name) {
        candidateName = cap.persona_display_name;
      }
    }
  }

  if (nameMissing) {
    return {
      id: cleanId,
      displayName: null,
      nameMissing: true,
    };
  }
  const normalized = formatMeetingSystemPersonaName(cleanId, candidateName, false, t);
  return {
    id: cleanId,
    displayName: isDistinctDisplayName(normalized, cleanId) ? normalized.trim() : undefined,
    nameMissing: false,
  };
}

/**
 * Build a render-time lookup map from persona IDs on this meeting's roster to
 * their resolved display names. Returns an empty map when anonymised labels
 * have not been revealed so hidden identities are never substituted into prose.
 */
export function buildMeetingPersonaNameMap(
  meeting: MeetingDetail | undefined,
  t: TFunction,
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  if (!meeting || meeting.anonymised_labels_revealed === false) {
    return map;
  }

  const ids = new Set<string>();
  const addId = (value?: string | null) => {
    const clean = String(value ?? "").trim();
    if (clean) ids.add(clean);
  };

  addId(meeting.chair_persona_id);
  addId(meeting.subject_persona_id);
  addId(meeting.persona_id);
  addId(meeting.sponsor_persona_id);
  for (const p of meeting.participants ?? []) addId(p.persona_id);
  const gateConclusion = asGatePanelConclusion(meeting.conclusion);
  for (const r of gateConclusion?.reviewers ?? []) addId(r.persona_id);
  for (const pos of meeting.positions ?? []) {
    addId(pos.revealed_persona_id);
    addId(pos.persona_id);
  }
  for (const round of meeting.rounds ?? []) {
    for (const pos of round.positions ?? []) {
      addId(pos.revealed_persona_id);
      addId(pos.persona_id);
    }
  }
  for (const prop of [...(meeting.proposals ?? []), ...(meeting.synthesis?.proposals ?? [])]) {
    addId(prop.sponsor_persona_id);
  }
  for (const item of extractMeetingPreReadEntries(meeting.pre_read)) addId(item.persona_id);
  for (const wb of meeting.writebacks ?? []) addId(wb.persona_id);
  for (const cap of meeting.participant_capabilities ?? []) addId(cap.persona_id);
  if (meeting.label_reveal && typeof meeting.label_reveal === "object") {
    for (const pid of Object.values(meeting.label_reveal)) addId(pid);
  }

  for (const id of ids) {
    const subject = resolveMeetingPersonaSubject(id, meeting, t);
    if (!subject.nameMissing && subject.displayName) {
      map.set(id, subject.displayName);
    }
  }
  return map;
}

/**
 * Replace roster persona IDs in rendered prose with their display names at
 * render time without mutating stored data or touching artifact-/strategy- IDs.
 */
export function replaceMeetingPersonaIds(
  text: string | null | undefined,
  personaNameMap?: ReadonlyMap<string, string>,
): string {
  if (!text) return "";
  if (!personaNameMap || personaNameMap.size === 0) return text;
  const ids = Array.from(personaNameMap.keys())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (ids.length === 0) return text;
  const pattern = new RegExp(
    `(?<![A-Za-z0-9_-])(?:${ids.map(escapeRegExp).join("|")})(?![A-Za-z0-9_-])`,
    "g",
  );
  return text.replace(pattern, (matched) => personaNameMap.get(matched) ?? matched);
}

export function formatMeetingActor(
  actor: { id?: string | null; label?: string | null; role?: string | null; kind?: string | null },
  meeting: MeetingDetail | undefined,
  t: TFunction,
  personaNameMap?: ReadonlyMap<string, string>,
): string {
  const label = actor.label?.trim() || "";
  const speakers = meetingSpeakerRoles(meeting);
  const revealed = meeting?.anonymised_labels_revealed !== false;
  // A round label is already scoped to this response. Never join a hidden id
  // against participants/label_reveal to reconstruct an unrevealed identity.
  const scopedRole = speakers.get(label);
  if (!actor.id && !label && !actor.role && !actor.kind) return t("meetingsCenter.detail.followThrough.ownerMissing");
  if (!revealed && actor.kind !== "human") {
    if (scopedRole && scopedRole !== "participant") return formatMeetingSpeakerLabel(label, scopedRole, speakers, t);
    return label && /^#[\d]+$/.test(label)
      ? label
      : t("meetingsCenter.detail.followThrough.anonymousParticipant");
  }
  const optInDetailFormatting = personaNameMap !== undefined;
  const cleanId = optInDetailFormatting ? actor.id?.trim() || undefined : actor.id || undefined;
  if (cleanId && personaNameMap?.has(cleanId)) {
    return personaNameMap.get(cleanId)!;
  }
  if (label && label !== actor.id && !RAW_ID_PATTERN.test(label) &&
      !/^(?:role:|#\?)/.test(label)) {
    if (!scopedRole) {
      if (!optInDetailFormatting) return label;
      const normalized = formatMeetingSystemPersonaName(cleanId, label, false, t);
      return isDistinctDisplayName(normalized, cleanId) ? normalized.trim() : label;
    }
  }
  if (actor.id === "human" || actor.id === "operator") return t("meetingsCenter.detail.followThrough.humanOwner");
  if (label && label === actor.id && !actor.kind && !RAW_ID_PATTERN.test(label) && !/^role:|^#\?/.test(label)) return label;
  const participant = cleanId
    ? meeting?.participants?.find((p) => p.persona_id === cleanId)
    : undefined;
  if (optInDetailFormatting) {
    const participantName = formatMeetingSystemPersonaName(
      cleanId,
      participant?.persona_display_name,
      participant?.persona_name_missing,
      t,
    );
    if (isDistinctDisplayName(participantName, cleanId)) {
      return participantName.trim();
    }
    if (cleanId && cleanId === meeting?.chair_persona_id && !meeting?.chair_persona_name_missing) {
      const chairName = formatMeetingSystemPersonaName(
        cleanId,
        meeting.chair_persona_display_name,
        meeting.chair_persona_name_missing,
        t,
      );
      if (isDistinctDisplayName(chairName, cleanId)) {
        return chairName.trim();
      }
    }
  } else if (isDistinctDisplayName(participant?.persona_display_name, actor.id)) {
    return participant.persona_display_name.trim();
  }
  const roundLabel = actor.id
    ? Object.entries(meeting?.label_reveal ?? {}).find(([, id]) => id === actor.id)?.[0] ||
      meeting?.rounds?.flatMap((round) => round.positions).find((position) =>
        position.persona_id === actor.id || position.revealed_persona_id === actor.id)?.label
    : undefined;
  const role = actor.role || participant?.role || speakers.get(roundLabel || label) ||
    (actor.id && actor.id === meeting?.chair_persona_id ? "chair" : undefined) ||
    /^role:([^|]+)/.exec(label)?.[1];
  if (role) {
    const peers = meeting?.participants?.filter((p) => p.role === role) ?? [];
    const index = peers.findIndex((p) => p.persona_id === actor.id);
    if (!roundLabel && peers.length > 1 && index >= 0) {
      return t("meetingsCenter.detail.speakerNumber", {
        role: formatMeetingSpeakerLabel("", role, new Map(), t), number: index + 1,
      });
    }
    return formatMeetingSpeakerLabel(roundLabel || label, role, speakers, t);
  }
  if (actor.kind === "human" || actor.id === "human" || actor.id === "operator") {
    return t("meetingsCenter.detail.followThrough.humanOwner");
  }
  return t("meetingsCenter.detail.followThrough.personaParticipant");
}

/** Translate enum tokens only; authored prose is never treated as an enum. */
export function formatMeetingDeliverable(value: string | null | undefined, t: TFunction): string {
  if (!value) return t("meetingsCenter.detail.followThrough.notRecorded");
  return t(`mgmt.evidence.code.${value}`, {
    defaultValue: t(`meetingsCenter.detail.followThrough.deliverables.${value}`, { defaultValue: value }),
  });
}

const KNOWN_MEETING_TYPES = new Set(["MT-1", "MT-2", "MT-3", "MT-4", "MT-5", "MT-6"]);
const CANONICAL_REVIEW_SCOPE_KEYS: Readonly<Record<string, string>> = {
  "pool evolution": "pool_evolution",
  optimisation: "optimisation",
  optimization: "optimisation",
  "strategy ideation": "strategy_ideation",
  "performance attribution": "performance_attribution",
  "regime interpretation": "regime_interpretation",
  quarterly: "quarterly",
};
const MEETING_TYPE_CANONICAL_SCOPE_KEY: Readonly<Record<string, string>> = {
  "MT-1": "pool_evolution",
  "MT-2": "optimisation",
  "MT-3": "strategy_ideation",
  "MT-4": "performance_attribution",
  "MT-5": "regime_interpretation",
  "MT-6": "quarterly",
};
const ANONYMOUS_MEETING_ACTOR_TOKEN_RE = /^#(?:\d+|\?)$/;
const RELATIVE_REVIEW_OPT_IN_RE =
  /^Next (MT-\d+) (.+?) review for (\S+?)(?:\s+after the (\d{4}-(?:W(?:0[1-9]|[1-4]\d|5[0-3])|Q[1-4])) review)?\.?$/;
const RELATIVE_REVIEW_NO_MAP_RE =
  /^Next (MT-\d+) (.+?) review for (\S+?)(?:\s+after the (\d{4}-(?:W(?:0[1-9]|[1-4]\d|5[0-3])|Q[1-4])) review)?\.$/;
const UNREVEALED_ACTION_MEETING_CONTEXT = { anonymised_labels_revealed: false } as MeetingDetail;

function normalizeReviewScope(scope: string): string {
  return scope.trim().replace(/\s+/g, " ").toLowerCase();
}

export function parseRelativeMeetingReview(
  value: string,
  allowPeriodLess: boolean,
): { meetingType: string; scope: string; actorId: string; afterPeriod?: string } | null {
  const match = (allowPeriodLess ? RELATIVE_REVIEW_OPT_IN_RE : RELATIVE_REVIEW_NO_MAP_RE).exec(
    allowPeriodLess ? value.trim() : value,
  );
  if (!match) return null;
  const [, meetingType, rawScope, actorId, afterPeriod] = match;
  if (afterPeriod) {
    const normalizedType = meetingType.toUpperCase();
    const normalizedScope = normalizeReviewScope(rawScope);
    if (!KNOWN_MEETING_TYPES.has(normalizedType) || !(normalizedScope in CANONICAL_REVIEW_SCOPE_KEYS)) {
      return null;
    }
  }
  return {
    meetingType,
    scope: rawScope,
    actorId,
    afterPeriod,
  };
}

function isRedundantCanonicalReviewScope(meetingTypeKey: string, scope: string): boolean {
  const canonicalKey = CANONICAL_REVIEW_SCOPE_KEYS[normalizeReviewScope(scope)];
  return Boolean(canonicalKey && MEETING_TYPE_CANONICAL_SCOPE_KEY[meetingTypeKey] === canonicalKey);
}

function localizeReviewScope(
  scope: string,
  t: TFunction,
  personaNameMap?: ReadonlyMap<string, string>,
  replacePersonaIds = false,
): string {
  const canonicalKey = CANONICAL_REVIEW_SCOPE_KEYS[normalizeReviewScope(scope)];
  if (canonicalKey) {
    return t(`meetingsCenter.detail.followThrough.reviewScope.${canonicalKey}`, {
      defaultValue: scope,
    });
  }
  return replacePersonaIds && personaNameMap
    ? replaceMeetingPersonaIds(scope, personaNameMap)
    : scope;
}

function formatLocalizedRelativeReview(
  params: {
    typeKey: string;
    type: string;
    actor: string;
    scope: string;
    afterPeriod?: string;
    personaNameMap?: ReadonlyMap<string, string>;
    replacePersonaIds?: boolean;
  },
  t: TFunction,
): string {
  const { typeKey, type, actor, scope, afterPeriod, personaNameMap, replacePersonaIds = false } = params;
  const omitRedundantScope = isRedundantCanonicalReviewScope(typeKey, scope);
  if (afterPeriod) {
    if (omitRedundantScope) {
      return t("meetingsCenter.detail.followThrough.relativeReviewAfterWithoutScope", {
        period: afterPeriod,
        type,
        actor,
      });
    }
    return t("meetingsCenter.detail.followThrough.relativeReviewAfter", {
      period: afterPeriod,
      type,
      actor,
      scope: localizeReviewScope(scope, t, personaNameMap, replacePersonaIds),
    });
  }
  if (omitRedundantScope) {
    return t("meetingsCenter.detail.followThrough.relativeReviewWithoutScope", {
      type,
      actor,
    });
  }
  return t("meetingsCenter.detail.followThrough.relativeReview", {
    type,
    actor,
    scope: localizeReviewScope(scope, t, personaNameMap, replacePersonaIds),
  });
}

export function formatMeetingActionWhen(
  value: string | null | undefined,
  meeting: MeetingDetail | undefined,
  t: TFunction,
  personaNameMap?: ReadonlyMap<string, string>,
): string | null {
  if (!value) return null;
  if (/^\d{4}-\d\d-\d\d(?:T|$)/.test(value) && !Number.isNaN(Date.parse(value))) {
    return formatMeetingDateTimeText(value);
  }
  // The owner supplies a relative review, not a deadline. Keep arbitrary prose
  // verbatim; localize only this structured owner format without making a date.
  // Period-less relative review strings and render-time prose substitution apply
  // only when a personaNameMap is passed (meeting-detail opt-in), preserving
  // pre-task behavior for no-map callers such as Human Gate detail reuse.
  if (personaNameMap !== undefined) {
    const revealed = meeting?.anonymised_labels_revealed !== false;
    const relative = parseRelativeMeetingReview(value, true);
    if (relative) {
      const { meetingType, scope, actorId, afterPeriod } = relative;
      const actorIsAnonymousToken = ANONYMOUS_MEETING_ACTOR_TOKEN_RE.test(actorId);
      const effectiveRevealed = revealed && !actorIsAnonymousToken;
      const resolvedName = effectiveRevealed ? personaNameMap.get(actorId) : undefined;
      if (!effectiveRevealed || resolvedName) {
        const typeKey = meetingType.toUpperCase();
        const type = t(`meetingsCenter.typeName.${typeKey}`, { defaultValue: typeKey });
        const actor =
          resolvedName ??
          formatMeetingActor(
            { id: actorId, label: actorId, kind: "persona" },
            effectiveRevealed
              ? meeting
              : meeting?.anonymised_labels_revealed === false
                ? meeting
                : UNREVEALED_ACTION_MEETING_CONTEXT,
            t,
            effectiveRevealed ? personaNameMap : new Map(),
          );
        return formatLocalizedRelativeReview(
          {
            typeKey,
            type,
            actor,
            scope,
            afterPeriod,
            personaNameMap,
            replacePersonaIds: effectiveRevealed,
          },
          t,
        );
      }
      return revealed ? replaceMeetingPersonaIds(value, personaNameMap) : value;
    }
    return revealed ? replaceMeetingPersonaIds(value, personaNameMap) : value;
  }
  const relative = parseRelativeMeetingReview(value, false);
  if (relative) {
    const { meetingType, scope, actorId, afterPeriod } = relative;
    const actorIsAnonymousToken = ANONYMOUS_MEETING_ACTOR_TOKEN_RE.test(actorId);
    const typeKey = meetingType.toUpperCase();
    const type = t(`meetingsCenter.typeName.${typeKey}`, { defaultValue: typeKey });
    const actor = formatMeetingActor(
      { id: actorId, label: actorId, kind: "persona" },
      actorIsAnonymousToken
        ? meeting?.anonymised_labels_revealed === false
          ? meeting
          : UNREVEALED_ACTION_MEETING_CONTEXT
        : meeting,
      t,
    );
    if (afterPeriod) {
      return formatLocalizedRelativeReview(
        {
          typeKey,
          type,
          actor,
          scope,
          afterPeriod,
        },
        t,
      );
    }
    return t("meetingsCenter.detail.followThrough.relativeReview", {
      type,
      actor,
      scope,
    });
  }
  return value;
}

export function resolveGatePanelSubjectPersona(
  meeting: MeetingSummaryItem,
  t: TFunction,
): { name: string; rawId?: string; hasDisplayName: boolean; nameMissing: boolean } {
  const rawId =
    String(meeting.subject_persona_id ?? meeting.persona_id ?? "").trim() || undefined;
  const candidates: Array<unknown> = [
    meeting.subject_persona_display_name,
    meeting.persona_display_name,
    meeting.chair_persona_display_name,
  ];
  if (rawId) {
    const gateConclusion = asGatePanelConclusion(meeting.conclusion);
    const fromReviewers = gateConclusion?.reviewers?.find(
      (r) => r.persona_id === rawId,
    )?.persona_display_name;
    const fromParticipants = meeting.participants?.find(
      (p) => p.persona_id === rawId,
    )?.persona_display_name;
    candidates.push(fromReviewers, fromParticipants);
  }
  if (typeof meeting.title === "string" && meeting.title.trim()) {
    const titlePrefixMatch = /^(.+?)\s+pool\s+v\d+/i.exec(meeting.title.trim());
    if (titlePrefixMatch?.[1]) {
      candidates.push(titlePrefixMatch[1].trim());
    }
  }

  for (const cand of candidates) {
    if (isDistinctDisplayName(cand, rawId)) {
      return {
        name: cand.trim(),
        rawId,
        hasDisplayName: true,
        nameMissing: Boolean(meeting.subject_persona_name_missing),
      };
    }
  }

  if (rawId) {
    return {
      name: t("meetingsCenter.gatePanel.subjectPersonaFallback", { id: rawId }),
      rawId,
      hasDisplayName: false,
      nameMissing: true,
    };
  }

  return {
    name: t("meetingsCenter.gatePanel.subjectPersonaUnknown"),
    rawId: undefined,
    hasDisplayName: false,
    nameMissing: true,
  };
}

function resolveGatePanelDecisionType(meeting: MeetingSummaryItem): string {
  const explicit = String(meeting.gated_decision?.type ?? "").trim().toLowerCase();
  if (explicit) return explicit;
  const id = String(meeting.meeting_id ?? meeting.request_id ?? "").trim().toLowerCase();
  if (id.startsWith("consult-envelope-publication")) return "envelope_publication";
  if (id.startsWith("consult-trial-admission")) return "trial_admission";
  if (id.startsWith("consult-harness-patch")) return "harness_patch";
  if (id.startsWith("consult-macro-regime-shift")) return "macro_regime_shift";
  const text = `${meeting.topic ?? ""} ${meeting.title ?? ""}`.toLowerCase();
  if (text.includes("envelope publication")) return "envelope_publication";
  if (text.includes("trial admission")) return "trial_admission";
  if (text.includes("harness patch")) return "harness_patch";
  if (text.includes("macro regime")) return "macro_regime_shift";
  return "gate_panel";
}

export function formatGatePanelTitle(meeting: MeetingSummaryItem, t: TFunction): string {
  const subject = resolveGatePanelSubjectPersona(meeting, t);
  const version = extractGatePanelPoolVersion(meeting);
  const retry = extractGatePanelRetryNumber(meeting);
  const retrySuffix = retry
    ? t("meetingsCenter.gatePanel.retrySuffixFmt", { retry })
    : "";
  const decisionType = resolveGatePanelDecisionType(meeting);

  if (decisionType === "envelope_publication") {
    return version
      ? t("meetingsCenter.gatePanel.titleEnvelopePublicationWithVersion", {
          persona: subject.name,
          version,
          retrySuffix,
        })
      : t("meetingsCenter.gatePanel.titleEnvelopePublication", {
          persona: subject.name,
          retrySuffix,
        });
  }
  if (decisionType === "trial_admission") {
    return version
      ? t("meetingsCenter.gatePanel.titleTrialAdmissionWithVersion", {
          persona: subject.name,
          version,
          retrySuffix,
        })
      : t("meetingsCenter.gatePanel.titleTrialAdmission", {
          persona: subject.name,
          retrySuffix,
        });
  }
  if (decisionType === "harness_patch") {
    return version
      ? t("meetingsCenter.gatePanel.titleHarnessPatchWithVersion", {
          persona: subject.name,
          version,
          retrySuffix,
        })
      : t("meetingsCenter.gatePanel.titleHarnessPatch", {
          persona: subject.name,
          retrySuffix,
        });
  }
  if (decisionType === "macro_regime_shift") {
    return version
      ? t("meetingsCenter.gatePanel.titleMacroRegimeWithVersion", {
          persona: subject.name,
          version,
          retrySuffix,
        })
      : t("meetingsCenter.gatePanel.titleMacroRegime", {
          persona: subject.name,
          retrySuffix,
        });
  }
  return version
    ? t("meetingsCenter.gatePanel.titleWithVersion", {
        persona: subject.name,
        version,
        retrySuffix,
      })
    : t("meetingsCenter.gatePanel.titleDefault", {
        persona: subject.name,
        retrySuffix,
      });
}

export function formatGatePanelRoleLabel(
  role: string | null | undefined,
  personaId: string | null | undefined,
  t: TFunction,
): string {
  const cleanRole = String(role ?? "").trim().toLowerCase();
  const cleanId = String(personaId ?? "").trim().toLowerCase();
  const effectiveRole =
    cleanRole ||
    (cleanId === "persona-risk-officer"
      ? "risk_reviewer"
      : cleanId === "persona-red-team"
        ? "red_team"
        : "panel_reviewer");
  return t(`meetingsCenter.detail.roles.${effectiveRole}`, {
    defaultValue: t("meetingsCenter.detail.roles.panel_reviewer"),
  });
}

export function formatGatePanelReviewerName(
  input: {
    personaId?: string | null;
    displayName?: string | null;
    role?: string | null;
  },
  t: TFunction,
): string {
  const cleanId = String(input.personaId ?? "").trim();
  const cleanDisplay = String(input.displayName ?? "").trim();
  if (
    cleanId.toLowerCase() === "persona-risk-officer" ||
    cleanDisplay.toLowerCase() === "risk officer"
  ) {
    return t("meetingsCenter.gatePanel.systemPersona.risk_officer");
  }
  if (
    cleanId.toLowerCase() === "persona-red-team" ||
    cleanDisplay.toLowerCase() === "red team"
  ) {
    return t("meetingsCenter.gatePanel.systemPersona.red_team");
  }
  if (isDistinctDisplayName(cleanDisplay, cleanId)) {
    return cleanDisplay;
  }
  return formatGatePanelRoleLabel(input.role, cleanId, t);
}

export function formatGatePanelRecommendationLabel(
  recommendation: string | null | undefined,
  t: TFunction,
): string {
  const key = String(recommendation ?? "").trim().toLowerCase();
  if (!key) {
    return t("meetingsCenter.detail.stances.pending");
  }
  return t(`meetingsCenter.detail.stances.${key}`, {
    defaultValue: statusLabel(key, t),
  });
}

export function isGatePanelOperatorDecisionRequired(
  meeting: MeetingSummaryItem,
): boolean | null {
  const conclusion = asGatePanelConclusion(meeting.conclusion);
  if (typeof conclusion?.operator_decision_required === "boolean") {
    return conclusion.operator_decision_required;
  }
  const decision = String(
    conclusion?.gate_decision ?? meeting.outcome ?? "",
  ).trim().toLowerCase();
  if (
    decision === "operator_decision" ||
    decision === "escalate" ||
    decision === "escalated"
  ) {
    return true;
  }
  if (
    decision === "adopt_eligible" ||
    decision === "approved" ||
    decision === "approve"
  ) {
    return false;
  }
  const status = String(meeting.status ?? "").trim().toLowerCase();
  if (status === "failed" || status === "dead_lettered") {
    return true;
  }
  return null;
}

export function formatGatePanelDecisionLabel(
  meeting: MeetingSummaryItem,
  t: TFunction,
): string {
  const conclusion = asGatePanelConclusion(meeting.conclusion);
  const decision = String(
    conclusion?.gate_decision ?? meeting.outcome ?? "",
  ).trim().toLowerCase();
  if (decision) {
    return t(`meetingsCenter.gatePanel.gateDecision.${decision}`, {
      defaultValue: statusLabel(decision, t),
    });
  }
  const status = String(meeting.status ?? "").trim().toLowerCase();
  if (status === "failed" || status === "dead_lettered") {
    return t("meetingsCenter.gatePanel.gateDecision.failed");
  }
  return t("meetingsCenter.gatePanel.gateDecision.pending");
}

export interface ResolvedGatePanelReviewerRow {
  key: string;
  personaId?: string;
  displayName: string;
  role?: string;
  roleLabel: string;
  recommendation?: string | null;
  recommendationLabel: string;
  rationale?: string;
  citations: string[];
  claims: CaseFileClaim[];
  nameMissing: boolean;
}

export function collectGatePanelReviewers(
  meeting: MeetingSummaryItem | MeetingDetail,
  t: TFunction,
): ResolvedGatePanelReviewerRow[] {
  const byKey = new Map<
    string,
    {
      personaId?: string;
      displayName?: string | null;
      nameMissing?: boolean;
      role?: string | null;
      recommendation?: string | null;
      rationale?: string | null;
      citations: string[];
      claims: CaseFileClaim[];
    }
  >();

  const nameById = new Map<string, string>();
  const addKnownName = (id?: string | null, name?: string | null) => {
    const cleanId = String(id ?? "").trim();
    if (cleanId && isDistinctDisplayName(name, cleanId)) {
      nameById.set(cleanId, name.trim());
    }
  };
  addKnownName(meeting.subject_persona_id, meeting.subject_persona_display_name);
  addKnownName(meeting.persona_id, meeting.persona_display_name);
  addKnownName(meeting.chair_persona_id, meeting.chair_persona_display_name);
  for (const p of (meeting.participants ?? []) as MeetingParticipant[]) {
    addKnownName(p.persona_id, p.persona_display_name);
  }
  const gateConclusion = asGatePanelConclusion(meeting.conclusion);
  for (const r of (gateConclusion?.reviewers ?? []) as MeetingGatePanelReviewer[]) {
    addKnownName(r.persona_id, r.persona_display_name);
  }

  const upsert = (entry: {
    key: string;
    personaId?: string | null;
    displayName?: string | null;
    nameMissing?: boolean;
    role?: string | null;
    recommendation?: string | null;
    rationale?: string | null;
    citations?: string[];
    claims?: CaseFileClaim[];
  }) => {
    const existing = byKey.get(entry.key) ?? {
      citations: [],
      claims: [],
    };
    const pid = String(entry.personaId ?? existing.personaId ?? "").trim() || undefined;
    const dName =
      (isDistinctDisplayName(entry.displayName, pid) ? entry.displayName : undefined) ??
      (isDistinctDisplayName(existing.displayName, pid) ? existing.displayName : undefined) ??
      (pid ? nameById.get(pid) : undefined) ??
      null;
    const citations = [...existing.citations];
    for (const c of entry.citations ?? []) {
      if (typeof c === "string" && c.trim() && !citations.includes(c.trim())) {
        citations.push(c.trim());
      }
    }
    const claims = entry.claims && entry.claims.length > 0 ? entry.claims : existing.claims;
    byKey.set(entry.key, {
      personaId: pid,
      displayName: dName,
      nameMissing: entry.nameMissing ?? existing.nameMissing,
      role: entry.role || existing.role || null,
      recommendation: entry.recommendation ?? existing.recommendation ?? null,
      rationale: entry.rationale || existing.rationale || null,
      citations,
      claims,
    });
  };

  for (const rev of gateConclusion?.reviewers ?? []) {
    if (!isRecord(rev)) continue;
    const pid = String(rev.persona_id ?? "").trim();
    const role = typeof rev.role === "string" ? rev.role.trim() : "";
    const key = pid || role || `reviewer-${byKey.size + 1}`;
    upsert({
      key,
      personaId: pid || undefined,
      displayName: typeof rev.persona_display_name === "string" ? rev.persona_display_name : null,
      nameMissing: Boolean(rev.persona_name_missing),
      role: role || null,
      recommendation:
        typeof rev.recommendation === "string" && rev.recommendation.trim()
          ? rev.recommendation.trim()
          : null,
    });
  }

  const detail = meeting as MeetingDetail;
  const rawPositions: MeetingRoundPosition[] = [
    ...(Array.isArray(detail.positions) ? detail.positions : []),
    ...(Array.isArray(detail.rounds)
      ? detail.rounds.flatMap((r) => (Array.isArray(r.positions) ? r.positions : []))
      : []),
  ];
  for (const pos of rawPositions) {
    if (!isRecord(pos)) continue;
    const pid = String(pos.persona_id ?? pos.revealed_persona_id ?? "").trim();
    const role = typeof pos.role === "string" ? pos.role.trim() : "";
    const label = typeof pos.label === "string" ? pos.label.trim() : "";
    const key = pid || label || role || `position-${byKey.size + 1}`;
    upsert({
      key,
      personaId: pid || undefined,
      displayName: typeof pos.persona_display_name === "string" ? pos.persona_display_name : null,
      nameMissing: Boolean(pos.persona_name_missing),
      role: role || null,
      recommendation:
        typeof pos.stance === "string" && pos.stance.trim() ? pos.stance.trim() : null,
      rationale:
        (typeof pos.rationale === "string" && pos.rationale.trim()) ||
        (typeof pos.summary === "string" && pos.summary.trim()) ||
        null,
      citations: Array.isArray(pos.citations)
        ? pos.citations.filter((c): c is string => typeof c === "string")
        : [],
    });
  }

  if (detail.case_file_view) {
    const cfRead = readCaseFileView(detail.case_file_view);
    if (cfRead.state === "ok" && Array.isArray(cfRead.view.contributions)) {
      for (const contrib of cfRead.view.contributions) {
        const pid = String(contrib.persona_id ?? "").trim();
        const role = String(contrib.role ?? "").trim();
        const key = pid || role || `contrib-${byKey.size + 1}`;
        upsert({
          key,
          personaId: pid || undefined,
          role: role || null,
          recommendation:
            typeof contrib.recommendation === "string" && contrib.recommendation.trim()
              ? contrib.recommendation.trim()
              : null,
          claims: Array.isArray(contrib.claims) ? contrib.claims : [],
        });
      }
    }
  }

  if (byKey.size === 0) {
    for (const part of meeting.participants ?? []) {
      if (!isRecord(part)) continue;
      const pid = String(part.persona_id ?? "").trim();
      const role = typeof part.role === "string" ? part.role.trim() : "";
      const key = pid || role || `participant-${byKey.size + 1}`;
      upsert({
        key,
        personaId: pid || undefined,
        displayName:
          typeof part.persona_display_name === "string" ? part.persona_display_name : null,
        nameMissing: Boolean(part.persona_name_missing),
        role: role || null,
      });
    }
  }

  return Array.from(byKey.entries()).map(([key, row]) => {
    const roleLabel = formatGatePanelRoleLabel(row.role, row.personaId, t);
    const displayName = formatGatePanelReviewerName(
      {
        personaId: row.personaId,
        displayName: row.displayName,
        role: row.role,
      },
      t,
    );
    const recommendationLabel = formatGatePanelRecommendationLabel(row.recommendation, t);
    return {
      key,
      personaId: row.personaId,
      displayName,
      role: row.role ?? undefined,
      roleLabel,
      recommendation: row.recommendation,
      recommendationLabel,
      rationale: row.rationale ?? undefined,
      citations: row.citations,
      claims: row.claims,
      nameMissing: Boolean(row.nameMissing && !isDistinctDisplayName(row.displayName, row.personaId)),
    };
  });
}

export function formatGatePanelConclusionText(
  meeting: MeetingSummaryItem | MeetingDetail,
  t: TFunction,
): string {
  const reviewers = collectGatePanelReviewers(meeting, t);
  const recordedReviewers = reviewers.filter(
    (r) => typeof r.recommendation === "string" && r.recommendation.trim().length > 0,
  );
  const gateConclusion = asGatePanelConclusion(meeting.conclusion);
  const decision = String(
    gateConclusion?.gate_decision ?? meeting.outcome ?? "",
  ).trim().toLowerCase();
  const status = String(meeting.status ?? "").trim().toLowerCase();
  const operatorRequired = isGatePanelOperatorDecisionRequired(meeting);
  const decisionLabel = formatGatePanelDecisionLabel(meeting, t);

  if (recordedReviewers.length === 0 && !decision) {
    if (status === "failed" || status === "dead_lettered") {
      return t("meetingsCenter.gatePanel.conclusionSummaryFailedNoTranscript");
    }
    return t("meetingsCenter.gatePanel.conclusionSummaryPendingNoTranscript");
  }

  const recommendationsText = (recordedReviewers.length > 0 ? recordedReviewers : reviewers)
    .map((r) => {
      const reviewerLabel =
        r.displayName && r.roleLabel && r.displayName !== r.roleLabel
          ? t("meetingsCenter.gatePanel.reviewerWithRoleFmt", {
              name: r.displayName,
              role: r.roleLabel,
            })
          : r.displayName || r.roleLabel;
      return t("meetingsCenter.gatePanel.reviewerRecommendationFmt", {
        reviewer: reviewerLabel,
        recommendation: r.recommendationLabel,
      });
    })
    .join("、");

  const operatorDecisionText =
    operatorRequired === true
      ? t("meetingsCenter.gatePanel.operatorDecisionRequired")
      : operatorRequired === false
        ? t("meetingsCenter.gatePanel.operatorDecisionNotRequired")
        : t("meetingsCenter.gatePanel.operatorDecisionPending");

  if (!recommendationsText) {
    return t("meetingsCenter.gatePanel.conclusionSummaryNoReviewers", {
      decision: decisionLabel,
      operatorDecision: operatorDecisionText,
    });
  }

  if (decision === "operator_decision") {
    return t("meetingsCenter.gatePanel.conclusionSummaryOperatorRequiredWithReviewers", {
      recommendations: recommendationsText,
    });
  }

  return t("meetingsCenter.gatePanel.conclusionSummaryWithReviewers", {
    recommendations: recommendationsText,
    decision: decisionLabel,
    operatorDecision: operatorDecisionText,
  });
}

export interface MeetingOutcomeDisplay {
  text: string;
  code: string | null;
  isKnown: boolean;
}

const KNOWN_MEETING_OUTCOME_KEYS = new Set([
  "completed_no_proposal",
  "proposals_issued",
  "no_testable_hypothesis",
  "actions_adopted",
  "retain_pool",
  "insufficient_participants",
  "weekly_persona_budget_exceeded",
  "subject_persona_not_found",
  "in_progress",
]);

/**
 * Shared formatter for non-REVIEW meeting outcomes across MeetingsCenterPage
 * and MeetingDetailPage. REVIEW outcomes remain owned by
 * meetingReviewOutcomeDisplay (FE-MEETING-REVIEW-OUTCOME-LABEL-20261201).
 */
export function formatMeetingOutcomeDisplay(
  outcome: string | null | undefined,
  t: TFunction,
): MeetingOutcomeDisplay | null {
  const raw = String(outcome ?? "").trim();
  if (!raw) return null;
  const key = raw.toLowerCase();
  if (KNOWN_MEETING_OUTCOME_KEYS.has(key)) {
    return {
      text: t(`meetingsCenter.detail.outcomes.${key}`),
      code: null,
      isKnown: true,
    };
  }
  const fromReason = reasonCodeDisplay(raw, t);
  if (fromReason.isKnown && fromReason.text && fromReason.text !== raw) {
    return {
      text: fromReason.text,
      code: null,
      isKnown: true,
    };
  }
  return {
    text: t("meetingsCenter.detail.outcomes.unknown"),
    code: raw,
    isKnown: false,
  };
}

export function formatDeliberativeConclusionText(
  meeting: Pick<MeetingSummaryItem, "conclusion">,
  t: TFunction,
): string | null {
  if (!isDeliberativeConclusion(meeting.conclusion)) return null;
  const { proposal_count, adopted_action_count, rejected_action_count, has_dissent_memo } =
    meeting.conclusion;
  const parts: string[] = [
    t("meetingsCenter.conclusion.proposals", { count: proposal_count }),
  ];
  if (
    adopted_action_count > 0 ||
    (proposal_count === 0 && rejected_action_count === 0 && !has_dissent_memo)
  ) {
    parts.push(t("meetingsCenter.conclusion.adoptedActions", { count: adopted_action_count }));
  }
  if (rejected_action_count > 0) {
    parts.push(t("meetingsCenter.conclusion.rejectedActions", { count: rejected_action_count }));
  }
  if (has_dissent_memo) {
    parts.push(t("meetingsCenter.conclusion.dissentRecorded"));
  }
  return t("meetingsCenter.conclusion.prefix", { summary: parts.join(" · ") });
}

export function isOperatorConvenedMeeting(
  meeting: Pick<MeetingSummaryItem, "conclusion" | "convened_by">,
): boolean {
  const fromConclusion = isDeliberativeConclusion(meeting.conclusion)
    ? meeting.conclusion.convened_by_kind
    : null;
  const kind = String(fromConclusion ?? meeting.convened_by?.kind ?? "").trim().toLowerCase();
  return kind === "operator";
}

export function getOtherMeetingParticipants(
  meeting: Pick<MeetingSummaryItem, "chair_persona_id" | "participants">,
): MeetingParticipant[] {
  const chairId = String(meeting.chair_persona_id ?? "").trim();
  return (meeting.participants ?? []).filter((p) => {
    const pid = String(p.persona_id ?? "").trim();
    const role = String(p.role ?? "").trim().toLowerCase();
    if (chairId && pid && pid === chairId) return false;
    if (role === "chair") return false;
    return true;
  });
}

export function formatMeetingRoleLabel(
  role: string | null | undefined,
  t: TFunction,
): string {
  const key = String(role ?? "").trim().toLowerCase() || "participant";
  return t(`meetingsCenter.detail.roles.${key}`, {
    defaultValue: t("meetingsCenter.detail.roles.participant"),
  });
}

export function formatMeetingSystemPersonaName(
  personaId: string | null | undefined,
  displayName: string | null | undefined,
  nameMissing: boolean | null | undefined,
  t: TFunction,
): string | null | undefined {
  if (nameMissing) return displayName;
  const cleanId = String(personaId ?? "").trim().toLowerCase();
  const cleanDisplay = String(displayName ?? "").trim().toLowerCase();
  if (cleanId === "persona-risk-officer" || cleanDisplay === "risk officer") {
    return t("meetingsCenter.gatePanel.systemPersona.risk_officer");
  }
  if (cleanId === "persona-red-team" || cleanDisplay === "red team") {
    return t("meetingsCenter.gatePanel.systemPersona.red_team");
  }
  return displayName;
}

function resolveStructuredTopicSummaryText(
  meeting: MeetingSummaryItem,
  t: TFunction,
): string | null {
  const summary = meeting.topic_summary;
  if (typeof summary === "string" && summary.trim()) {
    return t(`meetingsCenter.topicSummary.${summary.trim()}`, { defaultValue: summary.trim() });
  }

  if (summary && typeof summary === "object") {
    const chairFallback =
      summary.subject_persona_id &&
      meeting.chair_persona_id === summary.subject_persona_id
        ? meeting.chair_persona_display_name
        : undefined;
    const name = [
      summary.subject_persona_display_name,
      meeting.subject_persona_display_name,
      meeting.persona_display_name,
      chairFallback,
    ].find((value) => value && value !== summary.subject_persona_id);
    if (summary.kind === "pool_evolution_review" || summary.kind === "optimisation_review") {
      const topic = t(`meetingsCenter.topicSummary.${summary.kind}`);
      const context = [
        name,
        summary.period,
        typeof summary.lesson_count === "number"
          ? t("meetingsCenter.topicSummary.lessonCount", { count: summary.lesson_count })
          : undefined,
        summary.has_note === true ? t("meetingsCenter.topicSummary.hasNote") : undefined,
      ].filter(Boolean);
      return context.length
        ? t("meetingsCenter.topicSummary.withContext", { topic, context: context.join(" · ") })
        : topic;
    }
  }

  return null;
}

export function meetingTopicText(meeting: MeetingSummaryItem, t: TFunction): string {
  if (isGatePanelMeeting(meeting)) {
    return formatGatePanelTitle(meeting, t);
  }
  const structured = resolveStructuredTopicSummaryText(meeting, t);
  if (structured) return structured;
  return meeting.topic?.trim() || "";
}

export function meetingCardTopicText(meeting: MeetingSummaryItem, t: TFunction): string {
  if (isGatePanelMeeting(meeting)) {
    return formatGatePanelTitle(meeting, t);
  }
  const structured = resolveStructuredTopicSummaryText(meeting, t);
  if (structured) return structured;
  const raw = meeting.topic?.trim() || "";
  if (!raw || INTERNAL_ID_IN_TEXT_PATTERN.test(raw)) {
    return "";
  }
  return raw;
}
