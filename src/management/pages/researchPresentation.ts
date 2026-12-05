import type { TFunction } from "i18next";
import type { ResearchDemand, ResearchTask, ResearchTaskRun } from "@/lib/bff-v1";
import {
  projectMeetingActionIdentity,
  type MeetingActionItem,
  type MeetingDetail,
} from "@/lib/bff-v1/meetings";
import type { TranslateFn } from "@/lib/enumLabels";
import { safeDateTime } from "@/lib/utils";
import {
  formatMeetingActionWhen,
  formatMeetingActor,
  formatMeetingDeliverable,
  formatMeetingSystemPersonaName,
  parseRelativeMeetingReview,
  replaceMeetingPersonaIds,
} from "./meetings/meetingDisplay";

export function isCollectorQueryPlan(task: ResearchTask): boolean {
  return (task.taskType ?? task.task_type) === "collector_query_plan";
}

export function collectorCheckStatus(task: ResearchTask, t: TranslateFn): string {
  if (task.status === "no_change") return t("research.collector.noChange");
  if (task.status === "proposed") return t("research.collector.proposed");
  return t("research.detail.notReported");
}

export const KNOWN_REASON_TOKENS = [
  "mandate_universe_missing",
  "market_boundary_empty",
  "template_integrity_mismatch",
  "survivorship_unattested",
  "market_evaluation_over_memory",
  "market_evaluation_over_limit",
  "run_budget_exhausted",
  "owner_credential_unconfigured",
  "no_external_match",
  "retrain_failed",
  "template_search_unavailable",
] as const;

/**
 * Plain-language text for a recorded search failure code. Codes look like
 * `template_search_unavailable:ValueError:mandate_universe_missing`; the most specific
 * known token wins. The raw code is returned only when the text is generic or unknown,
 * so the page can show it as secondary text.
 */
export function demandReasonText(code: string | null | undefined, t: TranslateFn): { text: string; raw: string | null } | null {
  const raw = code?.trim();
  if (!raw) return null;
  // Backend diagnostic lists may contain colons, reason tokens and truncated JSON.
  // Only the header before the first semicolon is the reason protocol.
  const parts = raw.split(";", 1)[0].split(":").map((part) => part.trim());
  const token = [...parts].reverse().find((part) => (KNOWN_REASON_TOKENS as readonly string[]).includes(part));
  if (!token) return { text: t("research.demand.reasonUnknown"), raw };
  const count = parts[parts.indexOf("template_integrity_mismatch") + 1];
  const flags = parts[parts.indexOf("survivorship_unattested") + 1]?.split(",").map((flag) => flag.trim()) ?? [];
  const coverage = [
    flags.includes("includes_delisted") ? t("research.demand.reasons.coverageDelisted") : null,
    flags.includes("includes_suspended") ? t("research.demand.reasons.coverageSuspended") : null,
  ].filter(Boolean).join(t("research.demand.reasons.coverageJoin"));
  const limitIndex = parts.indexOf("market_evaluation_over_limit");
  const dimensions = limitIndex >= 0 ? /^(\d+)x(\d+)$/.exec(parts[limitIndex + 1] ?? "") : null;
  const cap = limitIndex >= 0 ? parts[limitIndex + 2] : undefined;
  const text = t(`research.demand.reasons.${token}`, {
    count: count && /^\d+$/.test(count) ? Number(count) : t("research.detail.notReported"),
    coverage: coverage || t("research.detail.notReported"),
    symbols: dimensions?.[1] ?? t("research.detail.notReported"),
    days: dimensions?.[2] ?? t("research.detail.notReported"),
    cap: cap && /^\d+$/.test(cap) ? cap : t("research.detail.notReported"),
  });
  return { text, raw: token === "template_search_unavailable" ? raw : null };
}

/** Match the BFF reason precedence; rejection.reason is only a generic wrapper. */
export function runReasonCode(run: ResearchTaskRun): string | undefined {
  const rejection = run.rejection;
  const detail = rejection && typeof rejection === "object" && "detail" in rejection ? rejection.detail : undefined;
  return (typeof detail === "string" && detail.trim()) || run.template_search?.reason?.trim() || undefined;
}

export function templateSearchCounts(search: NonNullable<ResearchTaskRun["template_search"]>) {
  const attempted = search.templates_attempted ??
    (search.attempts && Object.keys(search.attempts).length === 0 ? 0 : null);
  const excluded = search.excluded_by_reason ?? (search.excluded ?? []).reduce<Record<string, number>>((counts, row) => {
    const reason = row.reason || "reason_not_recorded";
    counts[reason] = (counts[reason] ?? 0) + 1;
    return counts;
  }, {});
  return { attempted, excluded };
}

export function demandMeasureText(measure: string | null | undefined, t: TranslateFn): string {
  const key = measure?.trim();
  if (!key) return t("research.demand.measureUnknown");
  return t(`research.demand.measures.${key}`, { defaultValue: key });
}

export function isTemplateSearchTask(task: ResearchTask): boolean {
  return Boolean(task.demand) || /^search registered templates for rd-/i.test(task.title?.trim() ?? task.name?.trim() ?? "");
}

export function demandPersonaName(
  demand: Pick<ResearchDemand, "persona_display_name" | "persona_id"> | null | undefined,
  t: TranslateFn,
): string {
  return demand?.persona_display_name?.trim() || demand?.persona_id?.trim() || t("research.demand.personaUnknown");
}

export function researchTitle(task: ResearchTask, t: TranslateFn, demands?: readonly ResearchDemand[]): string {
  if (isTemplateSearchTask(task) && !isCollectorQueryPlan(task)) {
    const demandId = task.demand?.demand_id;
    const joined = demands?.find((d) => d.demand_id === demandId);
    const hasPersona = Boolean(joined?.persona_display_name || task.demand?.persona_id);
    const measure = joined?.short_measure ?? task.demand?.short_measure;
    // Only retitle when the persona and the lacking measure are recorded.
    if (hasPersona && measure) {
      return t("research.demand.searchTitle", {
        persona: demandPersonaName({ persona_display_name: joined?.persona_display_name ?? null, persona_id: task.demand?.persona_id ?? null }, t),
        measure: demandMeasureText(measure, t),
      });
    }
  }

  if (isCollectorQueryPlan(task)) {
    return task.query_plan?.week
      ? t("research.collector.weeklyTitle", { week: task.query_plan.week })
      : t("research.collector.title");
  }

  const type = task.taskType ?? task.task_type ?? "";
  const typeLabel = t(`research.taskTypes.${type}`, { defaultValue: t("research.list.unnamed") });
  const name = task.name?.trim() ?? "";
  const generatedName = !name || task.name_is_fallback_id || name === task.id || name === task.taskId ||
    name.toLowerCase().replace(/ /g, "_") === type ||
    (type === "rapid_eval" && /^rapid evaluation for strategy candidate [a-f0-9]+$/i.test(name));
  if (!generatedName) return name;

  const summary = task.display_summary;
  const symbol = typeof summary === "object" ? summary?.symbol : undefined;
  return symbol ? t("research.list.titleWithSymbol", { type: typeLabel, symbol }) : typeLabel;
}

export function isNonRealRun(adapter?: string, dispatchMode?: string): boolean {
  return [adapter, dispatchMode].some((value) => {
    const mode = value?.trim().toLowerCase();
    return mode === "stub" || mode === "manual";
  });
}

const RAW_PERSONA_ID_RE = /^persona-[a-z0-9-]+$/i;
const PERSONA_ID_GLOBAL_RE = /(?<![A-Za-z0-9_-])persona-[a-z0-9-]+(?![A-Za-z0-9_-])/gi;
const SYSTEM_PERSONA_IDS = new Set(["persona-risk-officer", "persona-red-team"]);
const ANONYMOUS_ACTOR_RE = /^(?:#(?:\d+|\?)|anonymous|redacted)$/i;
const ANONYMOUS_SEAT_RE = /^#\d+$/;
const CONTROLLER_ACTOR_IDS = new Set(["consultation-svc", "persona-pool-cycle"]);
const STRUCTURED_WORK_KIND_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const MAX_TICKET_SUBJECT_LENGTH = 120;
const RAW_TECHNICAL_ID_ONLY_RE =
  /^(?:rt|rtask|mtg|rd|note|artifact|persona|consult|envelope-publication)-[a-z0-9_.:-]+$/i;
const SUBMITTED_OR_REVIEW_STATES = new Set<MeetingActionItem["state"]>([
  "submitted",
  "accepted",
  "returned",
]);
const ISO_DATE_PREFIX_RE = /^\d{4}-\d\d-\d\d(?:T|$)/;
const SCHEDULED_WEEK_REVIEW_RE = /^(\d{4}-W\d{2})\s+(MT-\d+)\s+(.+?)\s+review for\s+(\S+?)\.?$/i;
const EMPTY_PERSONA_NAME_MAP: ReadonlyMap<string, string> = new Map();
const UNREVEALED_MEETING_CONTEXT = { anonymised_labels_revealed: false } as MeetingDetail;

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function isRawPersonaId(value?: string | null): boolean {
  const clean = value?.trim() ?? "";
  return Boolean(clean && RAW_PERSONA_ID_RE.test(clean) && !CONTROLLER_ACTOR_IDS.has(clean.toLowerCase()));
}

function hasRawPersonaId(value: string): boolean {
  const matches: string[] = value.match(PERSONA_ID_GLOBAL_RE) ?? [];
  return matches.some((match) => !CONTROLLER_ACTOR_IDS.has(match.toLowerCase()));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceStandalonePersonaIds(
  value: string,
  replacements: ReadonlyArray<readonly [string, string]>,
): string {
  const valid = replacements
    .filter(([rawId]) => Boolean(rawId && isRawPersonaId(rawId)))
    .sort(([a], [b]) => b.length - a.length);
  if (valid.length === 0) return value;
  const lookup = new Map(valid.map(([rawId, seat]) => [rawId.toLowerCase(), seat]));
  const pattern = new RegExp(
    `(?<![A-Za-z0-9_-])(?:${valid.map(([rawId]) => escapeRegExp(rawId)).join("|")})(?![A-Za-z0-9_-])`,
    "gi",
  );
  return value.replace(pattern, (matched) => lookup.get(matched.toLowerCase()) ?? matched);
}

function sanitizeAnonymousPersonaIds(value: string): string {
  return value.replace(PERSONA_ID_GLOBAL_RE, (match) =>
    CONTROLLER_ACTOR_IDS.has(match.toLowerCase()) ? match : "#?",
  );
}

function sanitizeAnonymousText(
  value: string | null | undefined,
  replacements?: ReadonlyArray<readonly [string, string]>,
): string | null | undefined {
  if (!value) return value;
  const next = replacements ? replaceStandalonePersonaIds(value, replacements) : value;
  return sanitizeAnonymousPersonaIds(next);
}

function replaceAnonymousActorId(
  value: string | null | undefined,
  rawActorId: string,
  seat: string,
): string | null | undefined {
  if (!value || !rawActorId || !isRawPersonaId(rawActorId)) return value;
  return replaceStandalonePersonaIds(value, [[rawActorId, seat]]);
}

function anonymousSeat(id?: string | null, label?: string | null): string | null {
  const cleanLabel = label?.trim() ?? "";
  if (ANONYMOUS_SEAT_RE.test(cleanLabel)) return cleanLabel;
  const cleanId = id?.trim() ?? "";
  if (ANONYMOUS_SEAT_RE.test(cleanId)) return cleanId;
  return null;
}

export function isDistinctPersonaDisplayName(
  name: string | null | undefined,
  rawId?: string | null,
): name is string {
  const clean = name?.trim() ?? "";
  if (!clean) return false;
  if (rawId && clean.toLowerCase() === rawId.trim().toLowerCase()) return false;
  if (RAW_PERSONA_ID_RE.test(clean)) return false;
  if (ANONYMOUS_ACTOR_RE.test(clean)) return false;
  if (/^role:/i.test(clean)) return false;
  return true;
}

export function isAnonymousTicketActor(
  id?: string | null,
  label?: string | null,
): boolean {
  const cleanId = id?.trim() ?? "";
  const cleanLabel = label?.trim() ?? "";
  return Boolean(
    (cleanLabel && ANONYMOUS_ACTOR_RE.test(cleanLabel)) ||
      (cleanId && ANONYMOUS_ACTOR_RE.test(cleanId)),
  );
}

/**
 * Project a ticket through the existing unrevealed-meeting identity boundary
 * (`projectMeetingActionIdentity`) whenever its owner or required actor is
 * anonymous/redacted. Preserves revealed tickets untouched.
 */
export function projectMeetingTicketIdentity(
  ticket: MeetingActionItem,
): { ticket: MeetingActionItem; isAnonymous: boolean } {
  const ownerIsAnonymous = isAnonymousTicketActor(ticket.owner_id, ticket.owner_label);
  const requiredIsAnonymous = isAnonymousTicketActor(
    ticket.required_actor,
    ticket.required_actor_label,
  );
  if (!ownerIsAnonymous && !requiredIsAnonymous) {
    return { ticket, isAnonymous: false };
  }

  const rawRequired = ticket.required_actor?.trim() ?? "";
  const ownerSeat = anonymousSeat(ticket.owner_id, ticket.owner_label);
  const reqSeat = anonymousSeat(ticket.required_actor, ticket.required_actor_label);
  if (!ownerIsAnonymous) {
    const seat = reqSeat ?? "#?";
    return {
      ticket: {
        ...ticket,
        required_actor: seat,
        required_actor_label: null,
        required_actor_role: null,
        title: replaceAnonymousActorId(ticket.title, rawRequired, seat) ?? null,
        deliverable: replaceAnonymousActorId(ticket.deliverable, rawRequired, seat) ?? null,
        acceptance_criterion:
          replaceAnonymousActorId(ticket.acceptance_criterion, rawRequired, seat) ?? null,
        review_reason: replaceAnonymousActorId(ticket.review_reason, rawRequired, seat) ?? null,
        human_requirement:
          replaceAnonymousActorId(ticket.human_requirement, rawRequired, seat) ?? null,
        missing_input: replaceAnonymousActorId(ticket.missing_input, rawRequired, seat) ?? null,
        next_review: replaceAnonymousActorId(ticket.next_review, rawRequired, seat) ?? null,
      },
      isAnonymous: false,
    };
  }

  const labelReveal: Record<string, string> = {};
  const ownerId = ticket.owner_id?.trim() ?? "";
  if (ownerSeat && ownerId) labelReveal[ownerSeat] = ownerId;
  if (reqSeat && rawRequired && !(reqSeat in labelReveal)) labelReveal[reqSeat] = rawRequired;

  const anonymousReplacements: Array<readonly [string, string]> = [];
  if (ownerId && isRawPersonaId(ownerId)) {
    anonymousReplacements.push([ownerId, ownerSeat ?? "#?"]);
  }
  if (rawRequired && isRawPersonaId(rawRequired) && rawRequired !== ownerId) {
    anonymousReplacements.push([rawRequired, reqSeat ?? "#?"]);
  }

  const preserveController = Boolean(
    rawRequired && CONTROLLER_ACTOR_IDS.has(rawRequired.toLowerCase()),
  );
  const projected = projectMeetingActionIdentity(ticket, {
    anonymised_labels_revealed: false,
    label_reveal: Object.keys(labelReveal).length > 0 ? labelReveal : undefined,
  });
  return {
    ticket: {
      ...projected,
      ...(isRawPersonaId(projected.owner_id)
        ? { owner_id: null, owner_label: ownerSeat ?? "#?", owner_role: null }
        : {}),
      ...(preserveController
        ? {
            required_actor: rawRequired,
            required_actor_label: ticket.required_actor_label ?? null,
            required_actor_role: ticket.required_actor_role ?? null,
          }
        : isRawPersonaId(projected.required_actor)
          ? { required_actor: "#?", required_actor_label: null, required_actor_role: null }
          : {}),
      title: sanitizeAnonymousText(projected.title, anonymousReplacements) ?? null,
      deliverable: sanitizeAnonymousText(projected.deliverable, anonymousReplacements) ?? null,
      acceptance_criterion:
        sanitizeAnonymousText(projected.acceptance_criterion, anonymousReplacements) ?? null,
      review_reason: sanitizeAnonymousText(projected.review_reason, anonymousReplacements) ?? null,
      human_requirement:
        sanitizeAnonymousText(projected.human_requirement, anonymousReplacements) ?? null,
      missing_input: sanitizeAnonymousText(projected.missing_input, anonymousReplacements) ?? null,
      next_review: sanitizeAnonymousText(ticket.next_review, anonymousReplacements) ?? null,
    },
    isAnonymous: true,
  };
}

export function collectDemandPersonaNames(
  demands: readonly ResearchDemand[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const d of demands) {
    const id = d.persona_id?.trim();
    if (id && isDistinctPersonaDisplayName(d.persona_display_name, id)) {
      map.set(id, d.persona_display_name.trim());
    }
  }
  return map;
}

export function collectTicketInlinePersonaNames(
  tickets: readonly MeetingActionItem[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const tk of tickets) {
    if (isAnonymousTicketActor(tk.owner_id, tk.owner_label)) continue;
    const id = tk.owner_id?.trim();
    if (id && isRawPersonaId(id) && isDistinctPersonaDisplayName(tk.owner_label, id)) {
      map.set(id, tk.owner_label.trim());
    }
  }
  return map;
}

export function mergePersonaNameMaps(
  ...maps: Array<ReadonlyMap<string, string> | undefined>
): Map<string, string> {
  const merged = new Map<string, string>();
  for (const source of maps) {
    if (!source) continue;
    for (const [id, name] of source.entries()) {
      if (id && name && !merged.has(id)) {
        merged.set(id, name);
      }
    }
  }
  return merged;
}

export function hasUnresolvedTicketPersonaIds(
  tickets: readonly MeetingActionItem[],
  knownNames: ReadonlyMap<string, string>,
): boolean {
  const needsLookup = (id: string | null | undefined): boolean => {
    const clean = id?.trim();
    if (!clean || !isRawPersonaId(clean)) return false;
    if (SYSTEM_PERSONA_IDS.has(clean.toLowerCase())) return false;
    return !knownNames.has(clean);
  };
  for (const rawTicket of tickets) {
    const { ticket: tk, isAnonymous } = projectMeetingTicketIdentity(rawTicket);
    if (isAnonymous) continue;
    if (needsLookup(tk.owner_id)) return true;
    if (needsLookup(tk.required_actor)) return true;
    if (tk.next_review) {
      const matches = tk.next_review.match(PERSONA_ID_GLOBAL_RE) ?? [];
      if (matches.some((match) => needsLookup(match))) return true;
    }
    const rawTitle = tk.title?.trim() ?? "";
    if (
      rawTitle &&
      !/[\r\n]/.test(rawTitle) &&
      normalizeWhitespace(rawTitle).length <= MAX_TICKET_SUBJECT_LENGTH &&
      !isLegacyDeliverableTitle(rawTicket.title, rawTicket.deliverable) &&
      !isLegacyDeliverableTitle(tk.title, tk.deliverable)
    ) {
      const matches = rawTitle.match(PERSONA_ID_GLOBAL_RE) ?? [];
      if (matches.some((match) => needsLookup(match))) return true;
    }
  }
  return false;
}

/**
 * Detect whether `title` was mechanically copied or truncated from `deliverable`
 * by the legacy ticket writer (`ResearchTicket.title = action["deliverable"][:256]`)
 * rather than authored as a standalone concise subject.
 */
export function isLegacyDeliverableTitle(
  title: string | null | undefined,
  deliverable: string | null | undefined,
): boolean {
  const rawTitle = title?.trim() ?? "";
  const rawDeliverable = deliverable?.trim() ?? "";
  if (!rawTitle || !rawDeliverable) return false;

  const normTitle = normalizeWhitespace(rawTitle);
  const normDeliverable = normalizeWhitespace(rawDeliverable);
  if (!normTitle || !normDeliverable) return false;

  const lowerTitle = normTitle.toLowerCase();
  const lowerDeliverable = normDeliverable.toLowerCase();

  // Exact copy of deliverable (legacy writer when len(deliverable) <= 256).
  if (lowerTitle === lowerDeliverable) return true;

  // Exact 256-char slice of deliverable (legacy writer `deliverable[:256]`).
  const rawSlice256 = rawDeliverable.slice(0, 256).trim();
  if (rawSlice256 && rawTitle === rawSlice256) return true;
  const normSlice256 = normalizeWhitespace(rawDeliverable.slice(0, 256));
  if (normSlice256 && lowerTitle === normSlice256.toLowerCase()) return true;

  // Ellipsis truncation of deliverable (`...` or `…`).
  const ellipsisStripped = normTitle.replace(/(?:\.{3}|…)\s*$/, "").trim();
  if (
    ellipsisStripped.length > 0 &&
    ellipsisStripped.length < normTitle.length &&
    lowerDeliverable.startsWith(ellipsisStripped.toLowerCase())
  ) {
    return true;
  }

  // Prefix of deliverable cut mid-word or longer than a concise subject.
  if (lowerDeliverable.startsWith(lowerTitle)) {
    const nextChar = normDeliverable.charAt(normTitle.length);
    const cutMidWord = Boolean(nextChar && /[A-Za-z0-9_-]/.test(nextChar));
    if (cutMidWord || normTitle.length > MAX_TICKET_SUBJECT_LENGTH) {
      return true;
    }
  }

  return false;
}

function localizeStructuredWorkKind(
  value: string | null | undefined,
  t: TFunction,
): string | null {
  const raw = value?.trim() ?? "";
  if (!raw) return null;
  const token = raw.toLowerCase();
  if (!STRUCTURED_WORK_KIND_RE.test(token)) return null;
  const localized = formatMeetingDeliverable(token, t);
  return localized && localized !== token ? localized : null;
}

/**
 * Return the ticket's standalone, concise, caller-visibility-safe authored
 * subject from `ticket.title` when present, excluding:
 * - missing/multi-line/overlong prose (> MAX_TICKET_SUBJECT_LENGTH)
 * - legacy writer copies or `deliverable[:256]` truncations
 * - structured work-kind tokens (e.g. `research_note`) and raw technical IDs
 * - unresolved raw `persona-*` IDs when caller lacks permitted name resolution.
 */
export function meetingTicketAuthoredSubject(
  ticket: Pick<
    MeetingActionItem,
    "title" | "deliverable" | "ticket_id" | "action_id" | "source_action_id"
  >,
  t: TFunction,
  personaNameMap?: ReadonlyMap<string, string>,
  isAnonymous = false,
  rawLegacyCopy = false,
): string | null {
  const rawTitle = ticket.title?.trim() ?? "";
  if (!rawTitle || /[\r\n]/.test(rawTitle)) return null;

  const normTitle = normalizeWhitespace(rawTitle);
  if (!normTitle || normTitle.length > MAX_TICKET_SUBJECT_LENGTH) return null;

  if (rawLegacyCopy || isLegacyDeliverableTitle(rawTitle, ticket.deliverable)) return null;
  if (STRUCTURED_WORK_KIND_RE.test(normTitle.toLowerCase()) || localizeStructuredWorkKind(normTitle, t)) {
    return null;
  }
  if (ANONYMOUS_ACTOR_RE.test(normTitle)) return null;
  if (RAW_TECHNICAL_ID_ONLY_RE.test(normTitle)) return null;
  if (
    normTitle === ticket.ticket_id?.trim() ||
    normTitle === ticket.action_id?.trim() ||
    normTitle === ticket.source_action_id?.trim()
  ) {
    return null;
  }

  if (isAnonymous) {
    return hasRawPersonaId(normTitle) ? null : normTitle;
  }

  if (hasRawPersonaId(normTitle)) {
    const resolved = replaceMeetingPersonaIds(normTitle, personaNameMap ?? EMPTY_PERSONA_NAME_MAP);
    return hasRawPersonaId(resolved) ? null : resolved;
  }

  return normTitle;
}

/**
 * Derive a concise, localized primary work label from structured work fields:
 * 1. Explicit structured deliverable token (deliverable, or title when deliverable is absent).
 * 2. Unambiguous recorded returned evidence kind for submitted/review work.
 * 3. Localized neutral work label (complete authored prose stays in the original detail/disclosure).
 * Never infers a work type from arbitrary free prose.
 */
export function meetingTicketPrimaryLabel(
  ticket: Pick<MeetingActionItem, "deliverable" | "title" | "evidence_items"> &
    Partial<Pick<MeetingActionItem, "state">>,
  t: TFunction,
): string {
  const deliverable = ticket.deliverable?.trim() ?? "";
  const title = ticket.title?.trim() ?? "";

  const explicitDeliverable = localizeStructuredWorkKind(deliverable || title, t);
  if (explicitDeliverable) return explicitDeliverable;

  const canUseReturnedEvidenceKind =
    ticket.state === undefined || SUBMITTED_OR_REVIEW_STATES.has(ticket.state);
  if (canUseReturnedEvidenceKind && ticket.evidence_items && ticket.evidence_items.length > 0) {
    const kinds = new Set(
      ticket.evidence_items.map((item) => item.kind?.trim().toLowerCase() ?? ""),
    );
    if (kinds.size === 1) {
      const [onlyKind] = [...kinds];
      const localizedKind = localizeStructuredWorkKind(onlyKind, t);
      if (localizedKind) return localizedKind;
    }
  }

  return t("research.tickets.genericWork");
}

interface FormattedTicketActor {
  display: string | null;
  isAnonymous: boolean;
}

function formatMeetingTicketActor(
  actor: {
    id?: string | null;
    label?: string | null;
    role?: string | null;
    kind?: string | null;
  },
  t: TFunction,
  personaNameMap?: ReadonlyMap<string, string>,
): FormattedTicketActor {
  const cleanId = actor.id?.trim() || "";
  const cleanLabel = actor.label?.trim() || "";
  const cleanRole = actor.role?.trim() || "";
  const cleanKind = actor.kind?.trim().toLowerCase() || "";

  if (isAnonymousTicketActor(cleanId, cleanLabel)) {
    const seat = anonymousSeat(cleanId, cleanLabel);
    return {
      display: seat
        ? t("research.tickets.ownerAnonymousNumber", { label: seat })
        : formatMeetingActor(
            { id: null, label: null, kind: "persona" },
            UNREVEALED_MEETING_CONTEXT,
            t,
            EMPTY_PERSONA_NAME_MAP,
          ),
      isAnonymous: true,
    };
  }

  if (!cleanId && !cleanLabel && !cleanRole && !cleanKind) {
    return { display: null, isAnonymous: false };
  }

  if (cleanId && SYSTEM_PERSONA_IDS.has(cleanId.toLowerCase())) {
    const systemName = formatMeetingSystemPersonaName(cleanId, cleanLabel || null, false, t);
    if (isDistinctPersonaDisplayName(systemName, cleanId)) {
      return { display: systemName.trim(), isAnonymous: false };
    }
  }

  const isHuman =
    cleanKind === "human" ||
    cleanId.toLowerCase() === "human" ||
    cleanId.toLowerCase() === "operator";
  const base = formatMeetingActor(
    {
      id: cleanId || null,
      label: cleanLabel || null,
      role: cleanRole || null,
      kind: isHuman ? "human" : cleanKind || null,
    },
    undefined,
    t,
    personaNameMap ?? EMPTY_PERSONA_NAME_MAP,
  );

  if (isHuman) {
    const genericHuman = t("meetingsCenter.detail.followThrough.humanOwner");
    const isGenericLabel =
      !cleanLabel ||
      cleanLabel.toLowerCase() === "human" ||
      cleanLabel.toLowerCase() === "operator" ||
      (cleanId !== "" && cleanLabel.toLowerCase() === cleanId.toLowerCase());
    return {
      display:
        cleanKind === "human" && !isGenericLabel && base !== genericHuman
          ? t("research.tickets.ownerHumanNamed", { owner: base })
          : base,
      isAnonymous: false,
    };
  }

  if (
    !cleanRole &&
    base === t("meetingsCenter.detail.followThrough.personaParticipant") &&
    (cleanKind === "persona" || isRawPersonaId(cleanId))
  ) {
    return {
      display: t("research.tickets.ownerNameUnavailable"),
      isAnonymous: false,
    };
  }

  return { display: base, isAnonymous: false };
}

export function formatMeetingTicketTiming(
  ticket: Pick<MeetingActionItem, "due_at" | "next_review">,
  t: TFunction,
  personaNameMap?: ReadonlyMap<string, string>,
  isAnonymous = false,
): string {
  const dueRaw = ticket.due_at?.trim();
  if (dueRaw) {
    const formattedDue =
      ISO_DATE_PREFIX_RE.test(dueRaw) && !Number.isNaN(Date.parse(dueRaw))
        ? safeDateTime(dueRaw)
        : dueRaw;
    return t("research.tickets.due", { date: formattedDue });
  }

  const rawReview = ticket.next_review?.trim();
  const reviewRaw =
    rawReview && isAnonymous ? sanitizeAnonymousPersonaIds(rawReview) : rawReview;
  if (reviewRaw) {
    const scheduled = SCHEDULED_WEEK_REVIEW_RE.exec(reviewRaw);
    if (scheduled) {
      const [, period, meetingTypeRaw, scope, actorId] = scheduled;
      const actorIsAnonymous = isAnonymous || isAnonymousTicketActor(actorId, actorId);
      const effectiveMap = actorIsAnonymous
        ? EMPTY_PERSONA_NAME_MAP
        : (personaNameMap ?? EMPTY_PERSONA_NAME_MAP);
      const resolvedActor = actorIsAnonymous
        ? formatMeetingActor(
            { id: actorId, label: actorId, kind: "persona" },
            UNREVEALED_MEETING_CONTEXT,
            t,
            EMPTY_PERSONA_NAME_MAP,
          )
        : (effectiveMap.get(actorId) ??
            (SYSTEM_PERSONA_IDS.has(actorId.toLowerCase())
              ? formatMeetingSystemPersonaName(actorId, null, false, t) ?? undefined
              : undefined));
      if (resolvedActor) {
        const meetingTypeKey = meetingTypeRaw.toUpperCase();
        const type = t(`meetingsCenter.typeName.${meetingTypeKey}`, {
          defaultValue: meetingTypeKey,
        });
        const formatted = t("research.tickets.scheduledReview", {
          period,
          type,
          actor: resolvedActor,
          scope,
        });
        return t("meetingsCenter.detail.followThrough.nextReviewAt", { when: formatted });
      }
    }

    const normalizedReview = /^next (mt-\d+\b)/i.test(reviewRaw)
      ? `Next ${reviewRaw.slice(5).replace(/^mt-/i, "MT-")}`
      : reviewRaw;
    const relative = parseRelativeMeetingReview(normalizedReview, true);
    const useUnrevealedContext =
      isAnonymous || Boolean(relative && isAnonymousTicketActor(relative.actorId, relative.actorId));
    let effectiveMap: ReadonlyMap<string, string> = useUnrevealedContext
      ? EMPTY_PERSONA_NAME_MAP
      : (personaNameMap ?? EMPTY_PERSONA_NAME_MAP);
    if (
      !useUnrevealedContext &&
      relative &&
      !effectiveMap.has(relative.actorId) &&
      SYSTEM_PERSONA_IDS.has(relative.actorId.toLowerCase())
    ) {
      const systemName = formatMeetingSystemPersonaName(relative.actorId, null, false, t);
      if (systemName) {
        const extended = new Map(effectiveMap);
        extended.set(relative.actorId, systemName);
        effectiveMap = extended;
      }
    }
    const formatted = formatMeetingActionWhen(
      normalizedReview,
      useUnrevealedContext ? UNREVEALED_MEETING_CONTEXT : undefined,
      t,
      effectiveMap,
    );
    if (formatted) {
      return t("meetingsCenter.detail.followThrough.nextReviewAt", { when: formatted });
    }
  }

  return t("research.tickets.dueUnknown");
}

export function isControllerActor(actorId?: string | null): boolean {
  const clean = actorId?.trim().toLowerCase() ?? "";
  return Boolean(clean && CONTROLLER_ACTOR_IDS.has(clean));
}

export interface MeetingWorkPresentation {
  subject: string | null;
  primaryLabel: string;
}

/**
 * Resolve the identity-safe concise subject (when distinct from legacy copies)
 * and structured work-kind primary label shared by the Research ticket list and
 * meeting action cards.
 */
export function resolveMeetingWorkPresentation(
  rawAction: Pick<
    MeetingActionItem,
    "title" | "deliverable" | "ticket_id" | "action_id" | "source_action_id" | "evidence_items" | "state"
  >,
  projectedAction: Pick<
    MeetingActionItem,
    "title" | "deliverable" | "ticket_id" | "action_id" | "source_action_id" | "evidence_items" | "state"
  >,
  t: TFunction,
  options?: {
    personaNameMap?: ReadonlyMap<string, string>;
    isAnonymous?: boolean;
    effectiveState?: MeetingActionItem["state"];
    effectiveEvidenceItems?: MeetingActionItem["evidence_items"];
  },
): MeetingWorkPresentation {
  const isAnonymous = options?.isAnonymous ?? false;
  const effectiveMap = isAnonymous
    ? EMPTY_PERSONA_NAME_MAP
    : (options?.personaNameMap ?? EMPTY_PERSONA_NAME_MAP);
  const rawLegacyCopy = isLegacyDeliverableTitle(rawAction.title, rawAction.deliverable);
  const subject = meetingTicketAuthoredSubject(
    projectedAction,
    t,
    effectiveMap,
    isAnonymous,
    rawLegacyCopy,
  );
  const primaryLabel = meetingTicketPrimaryLabel(
    {
      deliverable: projectedAction.deliverable,
      title: projectedAction.title,
      evidence_items: options?.effectiveEvidenceItems ?? projectedAction.evidence_items,
      state: options?.effectiveState ?? projectedAction.state,
    },
    t,
  );
  return { subject, primaryLabel };
}

export interface MeetingActionNextStepInput {
  state: MeetingActionItem["state"];
  requiredActor?: string | null;
  nextActorDisplay?: string | null;
  ownerDisplay?: string | null;
  ownerKind?: string | null;
  /**
   * When false (meeting detail/inbox card), do not synthesize a next-step line
   * when `requiredActor` is absent or the work is already terminal.
   * When true (Research list), always return a localized status/next-step line.
   */
  fallbackWhenNoRequiredActor?: boolean;
}

/**
 * Shared localized next-step wording for meeting work orders across both the
 * Research ticket list and meeting/inbox action cards. A trusted submitted
 * state waiting on a consultation controller service renders waiting for the
 * next meeting review instead of exposing the raw service identifier;
 * legitimate named reviewers and persona/human assignees are preserved.
 */
export function formatMeetingActionNextStep(
  input: MeetingActionNextStepInput,
  t: TFunction,
): string | null {
  const {
    state,
    requiredActor,
    nextActorDisplay,
    ownerDisplay,
    ownerKind,
    fallbackWhenNoRequiredActor = false,
  } = input;
  const requiredRaw = requiredActor?.trim() || "";
  const isController = isControllerActor(requiredRaw);
  const resolvedNext = requiredRaw && !isController ? (nextActorDisplay?.trim() || null) : null;
  const resolvedOwner = ownerDisplay?.trim() || null;

  if (state === "accepted") {
    return fallbackWhenNoRequiredActor ? t("research.tickets.next.accepted") : null;
  }
  if (state === "superseded") {
    return fallbackWhenNoRequiredActor ? t("research.tickets.next.superseded") : null;
  }
  if (!requiredRaw && !fallbackWhenNoRequiredActor) {
    return null;
  }

  switch (state) {
    case "submitted":
      return !requiredRaw || isController || !resolvedNext
        ? t("research.tickets.next.submittedReview")
        : t("research.tickets.next.submittedByActor", { actor: resolvedNext });
    case "returned": {
      const target = resolvedNext ?? resolvedOwner;
      return target
        ? t("research.tickets.next.returned", { actor: target })
        : t("research.tickets.next.returnedGeneric");
    }
    case "waiting_for_input":
    case "waiting_human_input": {
      const target = resolvedNext ?? (ownerKind === "human" ? resolvedOwner : null);
      return target
        ? t("research.tickets.next.waitingForInput", { actor: target })
        : t("research.tickets.next.waitingForInputGeneric");
    }
    case "open":
    case "in_progress": {
      const target = resolvedNext ?? resolvedOwner;
      return target
        ? t("research.tickets.next.execute", { actor: target })
        : t("research.tickets.next.executeGeneric");
    }
    case "dispatch_pending":
      return fallbackWhenNoRequiredActor
        ? t("meetingsCenter.detail.followThrough.result.dispatchPending")
        : resolvedNext
          ? t("meetingsCenter.detail.followThrough.nextStep", { actor: resolvedNext })
          : t("meetingsCenter.detail.followThrough.result.dispatchPending");
    default:
      if (resolvedNext) {
        return t("meetingsCenter.detail.followThrough.nextStep", { actor: resolvedNext });
      }
      return fallbackWhenNoRequiredActor ? t("research.tickets.next.unknown") : null;
  }
}

function formatMeetingTicketNextStep(
  ticket: MeetingActionItem,
  t: TFunction,
  personaNameMap: ReadonlyMap<string, string>,
  owner: FormattedTicketActor,
): string {
  const requiredRaw = ticket.required_actor?.trim() || "";
  const isController = isControllerActor(requiredRaw);
  let nextActorDisplay: string | null = null;
  if (requiredRaw && !isController) {
    if (
      ticket.owner_id &&
      requiredRaw === ticket.owner_id.trim() &&
      (owner.isAnonymous || (!ticket.required_actor_label && !ticket.required_actor_role))
    ) {
      nextActorDisplay = owner.display;
    } else {
      nextActorDisplay = formatMeetingTicketActor(
        {
          id: requiredRaw,
          label: ticket.required_actor_label,
          role: ticket.required_actor_role,
          kind: requiredRaw === ticket.owner_id?.trim() ? ticket.owner_kind : undefined,
        },
        t,
        owner.isAnonymous ? EMPTY_PERSONA_NAME_MAP : personaNameMap,
      ).display;
    }
  }

  return (
    formatMeetingActionNextStep(
      {
        state: ticket.state,
        requiredActor: requiredRaw,
        nextActorDisplay,
        ownerDisplay: owner.display,
        ownerKind: ticket.owner_kind,
        fallbackWhenNoRequiredActor: true,
      },
      t,
    ) ?? t("research.tickets.next.unknown")
  );
}

/** Match only the current submitted version; missing diagnostics mean unknown history. */
export function describeFailedChairReview(ticket: MeetingActionItem, t: TFunction, isAnonymous = false) {
  const ref = ticket.last_failed_chair_review;
  if (isAnonymous || !ref || ticket.state !== "submitted" ||
      ref.action_id !== (ticket.ticket_id ?? ticket.action_id) ||
      ref.origin_meeting_id !== ticket.origin_meeting_id ||
      ticket.revision == null || String(ref.submitted_revision) !== String(ticket.revision)) return null;
  const at = ref.reviewed_at && Number.isFinite(Date.parse(ref.reviewed_at))
    ? safeDateTime(ref.reviewed_at) : t("research.tickets.reviewTimeUnknown");
  return {
    text: t(`research.tickets.failedReview.${ref.detail === "criterion_changed" ? "criterion" : ref.detail === "incomplete_evidence_set" ? "evidence" : "unknown"}`, { at, revision: ref.submitted_revision }),
    next: t("research.tickets.failedReview.next"),
    href: ref.reviewing_meeting_href,
    linkText: t("research.tickets.failedReview.meeting", { meeting: ref.reviewing_meeting_id }),
  };
}

export interface MeetingResearchTicketSummary {
  subject: string | null;
  primaryLabel: string;
  stateLabel: string;
  isTerminal: boolean;
  showOverdue: boolean;
  ownerText: string;
  whenText: string;
  nextStepText: string;
  failedReview: ReturnType<typeof describeFailedChairReview>;
  authoredTitle: string | null;
  authoredDeliverable: string | null;
  acceptanceCriterion: string | null;
  reviewReason: string | null;
  humanRequirement: string | null;
  missingInput: string | null;
  technicalFields: Array<{ key: string; value: string }>;
}

export function describeMeetingResearchTicket(
  rawTicket: MeetingActionItem,
  t: TFunction,
  personaNameMap?: ReadonlyMap<string, string>,
): MeetingResearchTicketSummary {
  const { ticket, isAnonymous } = projectMeetingTicketIdentity(rawTicket);
  const effectiveMap = isAnonymous
    ? EMPTY_PERSONA_NAME_MAP
    : (personaNameMap ?? EMPTY_PERSONA_NAME_MAP);
  const rawLegacyCopy = isLegacyDeliverableTitle(rawTicket.title, rawTicket.deliverable);
  const { subject, primaryLabel } = resolveMeetingWorkPresentation(rawTicket, ticket, t, {
    personaNameMap: effectiveMap,
    isAnonymous,
  });
  const stateLabel = t(`meetingsCenter.detail.followThrough.state.${ticket.state}`, {
    defaultValue: t("meetingsCenter.detail.followThrough.state.unknown"),
  });
  const isTerminal = ticket.state === "accepted" || ticket.state === "superseded";
  const showOverdue = Boolean(ticket.overdue && !isTerminal);
  const owner = formatMeetingTicketActor(
    {
      id: ticket.owner_id,
      label: ticket.owner_label,
      role: ticket.owner_role,
      kind: ticket.owner_kind,
    },
    t,
    effectiveMap,
  );
  const ownerText = owner.display
    ? t("research.tickets.owner", { owner: owner.display })
    : t("research.tickets.ownerUnknown");
  const whenText = formatMeetingTicketTiming(ticket, t, effectiveMap, owner.isAnonymous);
  const failedReview = describeFailedChairReview(ticket, t, isAnonymous);
  const nextStepText = failedReview?.next ?? formatMeetingTicketNextStep(ticket, t, effectiveMap, owner);

  const rawTitle = ticket.title?.trim() || null;
  const rawDeliverable = ticket.deliverable?.trim() || null;
  const authoredTitle =
    rawTitle && !rawLegacyCopy && !isLegacyDeliverableTitle(rawTitle, rawDeliverable)
      ? rawTitle
      : null;
  const authoredDeliverable = rawDeliverable;

  // Preserve non-identity technical identifiers in the list disclosure; owner/actor
  // and full schedule provenance live in the linked original meeting detail view.
  const technicalEntries: Array<[string, string | number | null | undefined]> = [
    ["ticket_id", ticket.ticket_id ?? ticket.action_id],
    ["source_action_id", ticket.source_action_id && ticket.source_action_id !== ticket.action_id ? ticket.source_action_id : null],
    ["origin_meeting_id", ticket.origin_meeting_id],
    ["evidence_refs", ticket.evidence_refs.length > 0 ? ticket.evidence_refs.join(", ") : null],
    ["revision", ticket.revision],
  ];
  const technicalFields = technicalEntries.flatMap(([key, value]) =>
    value != null && String(value).trim() !== ""
      ? [{ key, value: String(value) }]
      : [],
  );

  return {
    subject,
    primaryLabel,
    stateLabel,
    isTerminal,
    showOverdue,
    ownerText,
    whenText,
    nextStepText,
    failedReview,
    authoredTitle,
    authoredDeliverable,
    acceptanceCriterion: ticket.acceptance_criterion ?? null,
    reviewReason: ticket.review_reason ?? null,
    humanRequirement: ticket.human_requirement ?? null,
    missingInput: ticket.missing_input ?? null,
    technicalFields,
  };
}
