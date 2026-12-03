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
const PERSONA_ID_GLOBAL_RE = /\bpersona-[a-z0-9-]+\b/gi;
const SYSTEM_PERSONA_IDS = new Set(["persona-risk-officer", "persona-red-team"]);
const ANONYMOUS_ACTOR_RE = /^(?:#(?:\d+|\?)|anonymous|redacted)$/i;
const ANONYMOUS_SEAT_RE = /^#\d+$/;
const CONTROLLER_ACTOR_IDS = new Set(["consultation-svc", "persona-pool-cycle"]);
const ENUM_TOKEN_RE = /^[a-z][a-z0-9_]*$/i;
const ISO_DATE_PREFIX_RE = /^\d{4}-\d\d-\d\d(?:T|$)/;
const SCHEDULED_WEEK_REVIEW_RE = /^(\d{4}-W\d{2})\s+(MT-\d+)\s+(.+?)\s+review for\s+(\S+?)\.?$/i;
const RELATIVE_REVIEW_RE = /^Next (MT-\d+) (.+?) review for (\S+?)\.?$/i;
const EMPTY_PERSONA_NAME_MAP: ReadonlyMap<string, string> = new Map();
const UNREVEALED_MEETING_CONTEXT = { anonymised_labels_revealed: false } as MeetingDetail;

function isRawPersonaId(value?: string | null): boolean {
  const clean = value?.trim() ?? "";
  return Boolean(clean && RAW_PERSONA_ID_RE.test(clean) && !CONTROLLER_ACTOR_IDS.has(clean.toLowerCase()));
}

function sanitizeAnonymousPersonaIds(value: string): string {
  return value.replace(PERSONA_ID_GLOBAL_RE, (match) =>
    CONTROLLER_ACTOR_IDS.has(match.toLowerCase()) ? match : "#?",
  );
}

function buildTicketAnonymousLabelReveal(
  ticket: Pick<
    MeetingActionItem,
    "owner_id" | "owner_label" | "required_actor" | "required_actor_label"
  >,
): Record<string, string> | undefined {
  const reveal: Record<string, string> = {};
  const ownerId = ticket.owner_id?.trim() ?? "";
  const ownerLabel = ticket.owner_label?.trim() ?? "";
  if (ownerId && ANONYMOUS_SEAT_RE.test(ownerLabel)) {
    reveal[ownerLabel] = ownerId;
  } else if (!ownerLabel && ANONYMOUS_SEAT_RE.test(ownerId)) {
    reveal[ownerId] = ownerId;
  }
  const reqId = ticket.required_actor?.trim() ?? "";
  const reqLabel = ticket.required_actor_label?.trim() ?? "";
  if (reqId && ANONYMOUS_SEAT_RE.test(reqLabel) && !(reqLabel in reveal)) {
    reveal[reqLabel] = reqId;
  } else if (!reqLabel && ANONYMOUS_SEAT_RE.test(reqId) && !(reqId in reveal)) {
    reveal[reqId] = reqId;
  }
  return Object.keys(reveal).length > 0 ? reveal : undefined;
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

  const labelReveal = buildTicketAnonymousLabelReveal(ticket);
  const rawRequired = ticket.required_actor?.trim() ?? "";
  const preserveController = Boolean(
    rawRequired && CONTROLLER_ACTOR_IDS.has(rawRequired.toLowerCase()),
  );

  if (ownerIsAnonymous) {
    const projected = projectMeetingActionIdentity(ticket, {
      anonymised_labels_revealed: false,
      label_reveal: labelReveal,
    });
    const ownerSeat = ANONYMOUS_SEAT_RE.test(ticket.owner_label?.trim() ?? "")
      ? ticket.owner_label!.trim()
      : ANONYMOUS_SEAT_RE.test(ticket.owner_id?.trim() ?? "")
        ? ticket.owner_id!.trim()
        : null;
    const ownerStillRawPersona = isRawPersonaId(projected.owner_id);
    const requiredStillRawPersona =
      !preserveController && isRawPersonaId(projected.required_actor);
    const nextReview = projected.next_review
      ? sanitizeAnonymousPersonaIds(projected.next_review)
      : projected.next_review;
    return {
      ticket: {
        ...projected,
        ...(ownerStillRawPersona
          ? { owner_id: null, owner_label: ownerSeat ?? "#?", owner_role: null }
          : {}),
        ...(preserveController
          ? {
              required_actor: rawRequired,
              required_actor_label: ticket.required_actor_label ?? null,
              required_actor_role: ticket.required_actor_role ?? null,
            }
          : requiredStillRawPersona
            ? { required_actor: "#?", required_actor_label: null, required_actor_role: null }
            : {}),
        next_review: nextReview,
      },
      isAnonymous: true,
    };
  }

  const ownerIsPersona =
    ticket.owner_kind?.trim().toLowerCase() === "persona" || isRawPersonaId(ticket.owner_id);
  const reqSeat = ANONYMOUS_SEAT_RE.test(ticket.required_actor_label?.trim() ?? "")
    ? ticket.required_actor_label!.trim()
    : ANONYMOUS_SEAT_RE.test(rawRequired)
      ? rawRequired
      : "#?";

  if (!ownerIsPersona) {
    const projected = projectMeetingActionIdentity(ticket, {
      anonymised_labels_revealed: false,
      label_reveal: labelReveal,
    });
    const requiredStillRawPersona =
      !preserveController && isRawPersonaId(projected.required_actor);
    return {
      ticket: {
        ...projected,
        ...(requiredStillRawPersona
          ? { required_actor: reqSeat, required_actor_label: null, required_actor_role: null }
          : {}),
        next_review: projected.next_review
          ? sanitizeAnonymousPersonaIds(projected.next_review)
          : projected.next_review,
      },
      isAnonymous: false,
    };
  }

  const nextReview =
    ticket.next_review && rawRequired && isRawPersonaId(rawRequired)
      ? ticket.next_review.split(rawRequired).join(reqSeat)
      : ticket.next_review;
  return {
    ticket: {
      ...ticket,
      required_actor: reqSeat,
      required_actor_label: null,
      required_actor_role: null,
      next_review: nextReview,
    },
    isAnonymous: false,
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
  }
  return false;
}

/**
 * Derive a concise, localized primary work label from actual recorded work
 * fields without guessing free-prose translations or hardcoding ticket IDs.
 */
export function meetingTicketPrimaryLabel(
  ticket: Pick<MeetingActionItem, "deliverable" | "title" | "evidence_items">,
  t: TFunction,
): string {
  const deliverable = ticket.deliverable?.trim() ?? "";
  const title = ticket.title?.trim() ?? "";

  for (const candidate of [deliverable, title]) {
    if (!candidate || !ENUM_TOKEN_RE.test(candidate)) continue;
    const token = candidate.toLowerCase();
    const localized = formatMeetingDeliverable(token, t);
    if (localized && localized !== token) return localized;
  }

  for (const candidate of [deliverable, title]) {
    if (!candidate) continue;
    if (/\bresearch[_ ]notes?\b/i.test(candidate)) {
      return formatMeetingDeliverable("research_note", t);
    }
    if (/\bresearch[_ ]artifacts?\b/i.test(candidate)) {
      return formatMeetingDeliverable("research_artifact", t);
    }
  }

  if (!deliverable && !title && ticket.evidence_items && ticket.evidence_items.length > 0) {
    const kinds = new Set(
      ticket.evidence_items
        .map((item) => item.kind?.trim().toLowerCase())
        .filter((kind): kind is string => Boolean(kind)),
    );
    if (kinds.size === 1) {
      const [onlyKind] = [...kinds];
      if (onlyKind === "research_note" || onlyKind === "research_artifact") {
        return formatMeetingDeliverable(onlyKind, t);
      }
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
    const seat = /^#\d+$/.test(cleanLabel)
      ? cleanLabel
      : /^#\d+$/.test(cleanId)
        ? cleanId
        : null;
    return {
      display: seat
        ? t("research.tickets.ownerAnonymousNumber", { label: seat })
        : t("meetingsCenter.detail.followThrough.anonymousParticipant"),
      isAnonymous: true,
    };
  }

  if (!cleanId && !cleanLabel && !cleanRole && !cleanKind) {
    return { display: null, isAnonymous: false };
  }

  const systemName = formatMeetingSystemPersonaName(cleanId || null, cleanLabel || null, false, t);
  if (
    cleanId &&
    SYSTEM_PERSONA_IDS.has(cleanId.toLowerCase()) &&
    isDistinctPersonaDisplayName(systemName, cleanId)
  ) {
    return { display: systemName.trim(), isAnonymous: false };
  }

  const isHuman =
    cleanKind === "human" ||
    cleanId.toLowerCase() === "human" ||
    cleanId.toLowerCase() === "operator";
  if (isHuman) {
    const isGenericHumanLabel =
      !cleanLabel ||
      cleanLabel.toLowerCase() === "human" ||
      cleanLabel.toLowerCase() === "operator" ||
      (cleanId !== "" && cleanLabel.toLowerCase() === cleanId.toLowerCase());
    if (!isGenericHumanLabel && isDistinctPersonaDisplayName(cleanLabel, cleanId)) {
      return {
        display:
          cleanKind === "human"
            ? t("research.tickets.ownerHumanNamed", { owner: cleanLabel })
            : cleanLabel,
        isAnonymous: false,
      };
    }
    return {
      display: t("meetingsCenter.detail.followThrough.humanOwner"),
      isAnonymous: false,
    };
  }

  if (cleanId && personaNameMap?.has(cleanId)) {
    return { display: personaNameMap.get(cleanId)!, isAnonymous: false };
  }

  if (isDistinctPersonaDisplayName(cleanLabel, cleanId)) {
    const normalized = formatMeetingSystemPersonaName(cleanId || null, cleanLabel, false, t);
    return {
      display: isDistinctPersonaDisplayName(normalized, cleanId) ? normalized.trim() : cleanLabel,
      isAnonymous: false,
    };
  }

  if (cleanRole) {
    return {
      display: formatMeetingActor(
        { id: cleanId || null, label: cleanLabel || null, role: cleanRole, kind: cleanKind || null },
        undefined,
        t,
        personaNameMap ?? EMPTY_PERSONA_NAME_MAP,
      ),
      isAnonymous: false,
    };
  }

  if (cleanKind === "persona" || (cleanId && RAW_PERSONA_ID_RE.test(cleanId))) {
    return {
      display: t("research.tickets.ownerNameUnavailable"),
      isAnonymous: false,
    };
  }

  return {
    display: formatMeetingActor(
      { id: cleanId || null, label: cleanLabel || null, role: null, kind: cleanKind || null },
      undefined,
      t,
      personaNameMap ?? EMPTY_PERSONA_NAME_MAP,
    ),
    isAnonymous: false,
  };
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

    const normalizedReview = /^next (MT-\d+\b)/i.test(reviewRaw)
      ? `Next ${reviewRaw.slice(5)}`
      : reviewRaw;
    const relative = RELATIVE_REVIEW_RE.exec(normalizedReview);
    const relativeActorIsAnonymous = Boolean(
      relative && isAnonymousTicketActor(relative[3], relative[3]),
    );
    const useUnrevealedContext = isAnonymous || relativeActorIsAnonymous;
    const effectiveMap = useUnrevealedContext
      ? EMPTY_PERSONA_NAME_MAP
      : (personaNameMap ?? EMPTY_PERSONA_NAME_MAP);
    const meetingContext = useUnrevealedContext ? UNREVEALED_MEETING_CONTEXT : undefined;
    const formatted = formatMeetingActionWhen(
      normalizedReview,
      meetingContext,
      t,
      effectiveMap,
    );
    if (formatted) {
      return t("meetingsCenter.detail.followThrough.nextReviewAt", { when: formatted });
    }
  }

  return t("research.tickets.dueUnknown");
}

function formatMeetingTicketNextStep(
  ticket: MeetingActionItem,
  t: TFunction,
  personaNameMap: ReadonlyMap<string, string>,
  owner: FormattedTicketActor,
): string {
  const requiredRaw = ticket.required_actor?.trim() || "";
  const isController = Boolean(requiredRaw && CONTROLLER_ACTOR_IDS.has(requiredRaw.toLowerCase()));
  let nextActorDisplay: string | null = null;
  if (requiredRaw && !isController) {
    if (owner.isAnonymous && requiredRaw === ticket.owner_id?.trim()) {
      nextActorDisplay = owner.display;
    } else if (
      ticket.owner_id &&
      requiredRaw === ticket.owner_id.trim() &&
      !ticket.required_actor_label &&
      !ticket.required_actor_role
    ) {
      nextActorDisplay = owner.display;
    } else {
      const effectiveMap = owner.isAnonymous ? EMPTY_PERSONA_NAME_MAP : personaNameMap;
      const actor = formatMeetingTicketActor(
        {
          id: requiredRaw,
          label: ticket.required_actor_label,
          role: ticket.required_actor_role,
          kind:
            requiredRaw === ticket.owner_id?.trim()
              ? ticket.owner_kind
              : undefined,
        },
        t,
        effectiveMap,
      );
      nextActorDisplay = actor.display;
    }
  }

  switch (ticket.state) {
    case "accepted":
      return t("research.tickets.next.accepted");
    case "submitted":
      if (!requiredRaw || isController || !nextActorDisplay) {
        return t("research.tickets.next.submittedReview");
      }
      return t("research.tickets.next.submittedByActor", { actor: nextActorDisplay });
    case "returned": {
      const target = nextActorDisplay ?? owner.display;
      return target
        ? t("research.tickets.next.returned", { actor: target })
        : t("research.tickets.next.returnedGeneric");
    }
    case "waiting_for_input": {
      const target = nextActorDisplay ?? (ticket.owner_kind === "human" ? owner.display : null);
      return target
        ? t("research.tickets.next.waitingForInput", { actor: target })
        : t("research.tickets.next.waitingForInputGeneric");
    }
    case "open":
    case "in_progress": {
      const target = nextActorDisplay ?? owner.display;
      return target
        ? t("research.tickets.next.execute", { actor: target })
        : t("research.tickets.next.executeGeneric");
    }
    case "dispatch_pending":
      return t("meetingsCenter.detail.followThrough.result.dispatchPending");
    default:
      return nextActorDisplay
        ? t("meetingsCenter.detail.followThrough.nextStep", { actor: nextActorDisplay })
        : t("research.tickets.next.unknown");
  }
}

export interface MeetingResearchTicketSummary {
  primaryLabel: string;
  stateLabel: string;
  ownerText: string;
  whenText: string;
  nextStepText: string;
  authoredTitle: string | null;
  authoredDeliverable: string | null;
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
  const primaryLabel = meetingTicketPrimaryLabel(ticket, t);
  const stateLabel = t(`meetingsCenter.detail.followThrough.state.${ticket.state}`, {
    defaultValue: t("meetingsCenter.detail.followThrough.state.unknown"),
  });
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
  const nextStepText = formatMeetingTicketNextStep(ticket, t, effectiveMap, owner);

  const rawTitle = ticket.title?.trim() || null;
  const rawDeliverable = ticket.deliverable?.trim() || null;
  const authoredTitle = rawTitle && rawTitle !== rawDeliverable ? rawTitle : null;
  const authoredDeliverable = rawDeliverable;

  const technicalEntries: Array<[string, string | number | null | undefined]> = [
    ["ticket_id", ticket.ticket_id ?? ticket.action_id],
    ["source_action_id", ticket.source_action_id && ticket.source_action_id !== ticket.action_id ? ticket.source_action_id : null],
    ["origin_meeting_id", ticket.origin_meeting_id],
    ["owner_id", ticket.owner_id],
    ["owner_label", ticket.owner_label && (owner.isAnonymous || ticket.owner_label !== ticket.owner_id) ? ticket.owner_label : null],
    ["owner_kind", ticket.owner_kind],
    ["state", ticket.state],
    ["source_state", ticket.source_state && ticket.source_state !== ticket.state ? ticket.source_state : null],
    ["required_actor", ticket.required_actor],
    ["due_at", ticket.due_at],
    ["next_review", ticket.next_review],
    ["evidence_refs", ticket.evidence_refs.length > 0 ? ticket.evidence_refs.join(", ") : null],
    ["revision", ticket.revision],
  ];
  const technicalFields = technicalEntries.flatMap(([key, value]) =>
    value != null && String(value).trim() !== ""
      ? [{ key, value: String(value) }]
      : [],
  );

  return {
    primaryLabel,
    stateLabel,
    ownerText,
    whenText,
    nextStepText,
    authoredTitle,
    authoredDeliverable,
    technicalFields,
  };
}
