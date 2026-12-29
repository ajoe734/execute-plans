// Meeting action follow-through views shared by the meeting detail page and the
// original Human Inbox (FE-MEETING-ACTION-FOLLOWTHROUGH-20261123).
// Mutable progress belongs to the research-ticket owner; these views only render
// what the BFF returns and never invent a zero/complete state when the source is unavailable.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  MEETING_ACTION_NOTE_BODY_MAX,
  MEETING_ACTION_NOTE_TITLE_MAX,
  buildMeetingActionTicketHref,
  getMeetingActionTicket,
  resolveMeetingActionEvidenceHref,
  submitMeetingActionResponse,
  validateMeetingActionResponse,
  type MeetingActionEvidenceRef,
  normalizeMeetingAction,
  projectMeetingActionIdentity,
  type MeetingDetail,
  type MeetingActionItem,
  type MeetingActionResponseResult,
  type MeetingActionsRead,
  type MeetingParticipantCapability,
} from "@/lib/bff-v1/meetings";
import { safeDateTime } from "@/lib/utils";
import { idempotencyKey as mintIdempotencyKey } from "@/lib/bff-v1/headers";
import type { HumanInboxMeetingAction } from "@/lib/v5/management/humanInbox";

import {
  formatMeetingActor,
  formatMeetingActionWhen,
  formatMeetingDeliverable,
  isWaitingForEvidenceMeeting,
  replaceMeetingPersonaIds,
} from "./meetingDisplay";
import {
  describeFailedChairReview,
  formatMeetingActionNextStep,
  isAnonymousTicketActor,
  projectMeetingTicketIdentity,
  resolveMeetingWorkPresentation,
} from "../researchPresentation";

const FT = "meetingsCenter.detail.followThrough";
const EMPTY_PERSONA_NAME_MAP: ReadonlyMap<string, string> = new Map();

function ActionCriterion({
  value,
  personaNameMap,
}: {
  value: string;
  personaNameMap?: ReadonlyMap<string, string>;
}) {
  const { t } = useTranslation();
  const displayValue = replaceMeetingPersonaIds(value, personaNameMap);
  // Read the source sentence by sentence, without summarizing away conditions,
  // missing-data fallbacks or prohibitions. Full original remains auditable.
  const parts = displayValue.split(/(?<=[.!?。])\s+(?=[A-Z\u3400-\u9fff])/u);
  return <div data-testid="meeting-action-criterion" className="space-y-2">
    <ul className="list-disc space-y-2 pl-4">{parts.map((part, i) =>
      <li key={i} className="whitespace-pre-wrap break-words">{part}</li>)}</ul>
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">{t(`${FT}.originalCriterion`)}</summary>
      <p className="mt-1 whitespace-pre-wrap break-words">{displayValue}</p>
    </details>
  </div>;
}

function EvidenceLink({
  href,
  label,
  kind,
}: {
  href: string;
  label?: string;
  kind?: string | null;
}) {
  const resolved = resolveMeetingActionEvidenceHref(kind, label ?? href, href) ?? href;
  const text = label || href;
  if (resolved.startsWith("/management/")) {
    return (
      <Link to={resolved} className="break-all text-primary underline-offset-4 hover:underline">
        {text}
      </Link>
    );
  }
  if (/^https?:\/\//i.test(resolved)) {
    return (
      <a
        href={resolved}
        target="_blank"
        rel="noreferrer"
        className="break-all text-primary underline-offset-4 hover:underline"
      >
        {text}
      </a>
    );
  }
  return <span className="break-all font-mono text-xs">{text}</span>;
}

type MeetingActionSource = "inRound" | "atClose" | "inRoundAndAdopted";

export function MeetingActionRow({
  action: sourceAction,
  source,
  focused = false,
  meeting,
  inbox = false,
  personaNameMap,
  fallbackEvidenceItems,
  canAccessTicketRoute = false,
}: {
  inbox?: boolean;
  meeting?: MeetingDetail;
  action: MeetingActionItem;
  source?: MeetingActionSource;
  focused?: boolean;
  personaNameMap?: ReadonlyMap<string, string>;
  fallbackEvidenceItems?: MeetingActionEvidenceRef[];
  canAccessTicketRoute?: boolean;
}) {
  const { t } = useTranslation();
  const inRound = source === "inRound" || source === "inRoundAndAdopted";
  const projected = projectMeetingActionIdentity(sourceAction, meeting);
  const action = inRound ? projectMeetingTicketIdentity(projected).ticket : projected;
  const isAnonymous =
    meeting?.anonymised_labels_revealed === false ||
    isAnonymousTicketActor(action.owner_id, action.owner_label);
  const effectiveNameMap =
    personaNameMap && isAnonymous
      ? EMPTY_PERSONA_NAME_MAP
      : personaNameMap;
  const renderText = (value: string) => replaceMeetingPersonaIds(value, effectiveNameMap);
  const due = formatMeetingActionWhen(action.due_at, meeting, t, effectiveNameMap);
  const review = formatMeetingActionWhen(action.next_review, meeting, t, effectiveNameMap);
  const hasOwner = Boolean(
    action.owner_id || action.owner_label || action.owner_role || action.owner_kind,
  );
  const owner = formatMeetingActor({ id: action.owner_id, label: action.owner_label,
    role: action.owner_role, kind: action.owner_kind }, meeting, t, effectiveNameMap);
  const live = action.live_owner_status;
  const hasRealTicket =
    action.state !== "dispatch_pending" &&
    action.ticket_id !== null &&
    Boolean(action.ticket_id ?? action.action_id);
  const liveStatus = live?.status?.trim().toLowerCase() ?? "";
  const liveState =
    hasRealTicket &&
    liveStatus === "ok" &&
    live?.state != null &&
    live.state !== "unknown" &&
    live.state !== "dispatch_pending"
      ? live.state
      : null;
  const unknownProgress = inRound && liveState === null;
  const currentState = unknownProgress ? "unknown" : liveState ?? action.state;
  const isTerminalState = currentState === "accepted" || currentState === "superseded";
  const currentRequiredActor =
    isTerminalState || unknownProgress
      ? null
      : liveState !== null
        ? (live?.required_actor ?? null)
        : action.required_actor;
  const currentMissingInput =
    isTerminalState
      ? null
      : liveState !== null &&
          liveState !== action.state &&
          liveState !== "waiting_for_input" &&
          liveState !== "waiting_human_input"
        ? null
        : action.missing_input;
  const currentReviewReason =
    liveState !== null
      ? (live?.review_reason ?? (live?.review_decision ? null : action.review_reason))
      : action.review_reason;
  const nextMatchesSnapshot =
    Boolean(currentRequiredActor) && currentRequiredActor === action.required_actor;
  const nextMatchesOwner =
    Boolean(currentRequiredActor) && currentRequiredActor === action.owner_id;
  const next = formatMeetingActor({ id: currentRequiredActor,
    label: (nextMatchesSnapshot ? action.required_actor_label : null) ||
      (nextMatchesOwner ? action.owner_label : currentRequiredActor),
    role: (nextMatchesSnapshot ? action.required_actor_role : null) ||
      (nextMatchesOwner ? action.owner_role : null),
    kind: nextMatchesOwner
      ? action.owner_kind
      : currentRequiredActor === "human" || currentRequiredActor === "operator"
        ? "human"
        : undefined }, meeting, t, effectiveNameMap);
  // submitted ≠ accepted: evidence exists, but only an authorized review accepts it.
  const stateBadge = t(`${FT}.state.${currentState}`, {
    defaultValue: t(`${FT}.state.unknown`),
  });
  const resultLabel =
    currentState === "accepted"
      ? t(`${FT}.result.accepted`)
      : currentState === "superseded"
        ? t(`${FT}.result.superseded`)
        : currentState === "returned"
          ? t(`${FT}.result.returned`)
          : currentState === "submitted"
            ? t(`${FT}.result.submittedAwaitingReview`)
            : currentState === "dispatch_pending"
              ? t(`${FT}.result.dispatchPending`)
              : action.executed
                ? t(`${FT}.result.executed`)
                : t(`${FT}.result.notExecuted`);

  const liveEvidenceItems: MeetingActionEvidenceRef[] =
    liveState !== null && live?.evidence_items && live.evidence_items.length > 0
      ? live.evidence_items
      : liveState !== null && live?.evidence_refs && live.evidence_refs.length > 0
        ? live.evidence_refs.map((ref) => ({
            id: ref,
            kind: null,
            href: resolveMeetingActionEvidenceHref(null, ref, ref),
          }))
        : [];
  const snapshotEvidenceItems: MeetingActionEvidenceRef[] =
    action.evidence_items && action.evidence_items.length > 0
      ? action.evidence_items
      : action.evidence_refs.map((ref) => ({
          id: ref,
          kind: null,
          href: resolveMeetingActionEvidenceHref(null, ref, ref),
        }));
  const evidenceItems: MeetingActionEvidenceRef[] =
    liveEvidenceItems.length > 0 ? liveEvidenceItems : snapshotEvidenceItems;

  const workPresentation = resolveMeetingWorkPresentation(sourceAction, action, t, {
    personaNameMap: effectiveNameMap,
    isAnonymous,
    effectiveState: currentState,
    effectiveEvidenceItems:
      evidenceItems.length > 0 ? evidenceItems : fallbackEvidenceItems,
  });
  const deliverableDetail =
    action.deliverable ||
    (!isAnonymous && !workPresentation.subject && action.title ? action.title : null);
  const failedReview = describeFailedChairReview({
    ...action,
    state: currentState,
    revision: liveState !== null ? live?.revision : action.revision,
    origin_meeting_id: action.origin_meeting_id ?? meeting?.meeting_id,
    // A meeting snapshot alone cannot establish the current submitted version.
    last_failed_chair_review: meeting && liveState === null ? null : action.last_failed_chair_review,
  }, t, isAnonymous);
  const historicalReview = !isAnonymous && meeting?.prior_action_review_failures?.find((ref) =>
    ref.action_id === (action.ticket_id ?? action.action_id) &&
    ref.origin_meeting_id === action.origin_meeting_id &&
    ref.reviewing_meeting_id === meeting.meeting_id &&
    String(ref.submitted_revision) === String(action.revision) && action.state === "submitted");
  const historicalReviewText = historicalReview ? t("research.tickets.failedReview.historical", {
    revision: historicalReview.submitted_revision,
  }) : null;
  const revisionText = (revision: string | number | null | undefined) =>
    revision == null ? t("research.tickets.revisionUnknown") : t("research.tickets.revisionLabel", { revision });
  const snapshotResult = ["submitted", "accepted", "returned", "superseded", "dispatch_pending", "unknown"].includes(action.state)
    ? t(`${FT}.state.${action.state}`)
    : (action.snapshot_executed ?? action.evidence_refs.length > 0) ? t(`${FT}.result.executed`) : t(`${FT}.result.notExecuted`);
  const submittedAt = liveState !== null ? live?.submitted_at : null;
  const submissionTime = submittedAt && Number.isFinite(Date.parse(submittedAt))
    ? t("research.tickets.submittedAt", { at: safeDateTime(submittedAt) }) : t("research.tickets.submittedTimeUnknown");
  const nextStepText = failedReview?.next ?? formatMeetingActionNextStep(
    {
      state: currentState,
      requiredActor: currentRequiredActor,
      nextActorDisplay: currentRequiredActor ? next : null,
      ownerDisplay: hasOwner ? owner : null,
      ownerKind: action.owner_kind,
      fallbackWhenNoRequiredActor: inRound && liveState !== null && !isTerminalState,
    },
    t,
  );

  const allowTicketRoute =
    canAccessTicketRoute === true &&
    meeting?.anonymised_labels_revealed !== false &&
    meeting?.prior_actions?.state !== "forbidden";
  const safeTicketHref =
    allowTicketRoute && hasRealTicket
      ? buildMeetingActionTicketHref(action.ticket_id ?? action.action_id)
      : null;
  const isBlockingCurrentWait = Boolean(
    meeting &&
      isWaitingForEvidenceMeeting(meeting) &&
      meeting.wait_state?.ticket_id &&
      (action.ticket_id === meeting.wait_state.ticket_id ||
        action.action_id === meeting.wait_state.ticket_id),
  );
  return (
    <li
      id={`meeting-action-${encodeURIComponent(action.action_id)}`}
      className={`min-w-0 scroll-mt-4 space-y-3 rounded-md border p-3 text-sm [overflow-wrap:anywhere] ${
        focused ? "border-primary bg-primary/5" : "border-border"
      }`}
      data-testid={`meeting-action-${action.action_id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0" data-testid="meeting-action-heading">
          {source ? (
            <Badge variant="secondary" data-testid="meeting-action-source">
              {t(`${FT}.${source}`)}
            </Badge>
          ) : null}
          {workPresentation.subject ? (
            <>
              <span className="min-w-0 font-medium break-words" data-testid="meeting-action-subject">
                {workPresentation.subject}
              </span>
              <Badge variant="outline" data-testid="meeting-action-primary-label">
                {workPresentation.primaryLabel}
              </Badge>
            </>
          ) : (
            <span className="font-medium break-words" data-testid="meeting-action-primary-label">
              {workPresentation.primaryLabel}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {isBlockingCurrentWait ? (
            <Badge variant="default" data-testid="meeting-action-blocking-wait">
              {t("meetingsCenter.waitEvidence.blockingThisMeetingBadge")}
            </Badge>
          ) : null}
          {action.overdue && !isTerminalState && !unknownProgress ? (
            <Badge variant="destructive" data-testid="meeting-action-overdue">
              {t(`${FT}.overdueBadge`)}
            </Badge>
          ) : null}
          <Badge
            variant={isTerminalState ? "secondary" : "outline"}
            data-testid="meeting-action-state"
          >
            {liveState !== null ? (
              <span data-testid="meeting-action-live-status">{stateBadge}</span>
            ) : (
              stateBadge
            )}
          </Badge>
        </div>
      </div>
      {action.decision_kind === "retain_pool" ? (
        <p className="text-xs font-medium text-foreground" data-testid="meeting-action-retain-pool">
          {t(`${FT}.retainPoolDecision`)}
        </p>
      ) : null}
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t(`${FT}.owner`)}</dt>
          <dd data-testid="meeting-action-owner">{owner}</dd>
          {action.owner_kind ? <dd className="text-muted-foreground">{t(`${FT}.ownerKind.${action.owner_kind}`, { defaultValue: action.owner_kind })}</dd> : null}
        </div>
        <div>
          <dt className="text-muted-foreground">{t(`${FT}.deliverable`)}</dt>
          <dd data-testid={inbox ? "inbox-meeting-action-deliverable" : "meeting-action-deliverable"} className="break-words">{renderText(formatMeetingDeliverable(deliverableDetail, t))}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t(`${FT}.due`)}</dt>
          <dd>
            {due ?? (review ? t(`${FT}.nextReviewAt`, { when: review }) : t(`${FT}.notRecorded`))}
          </dd>
        </div>
        {!unknownProgress ? (
          <div>
            <dt className="text-muted-foreground">{t(`${FT}.executedLabel`)}</dt>
            <dd data-testid="meeting-action-result">{resultLabel}</dd>
          </div>
        ) : null}
        {currentReviewReason ? (
          <div>
            <dt className="text-muted-foreground">{t(`${FT}.reviewReason`)}</dt>
            <dd className="break-words" data-testid="meeting-action-review-reason">
              {renderText(currentReviewReason)}
            </dd>
          </div>
        ) : null}
        {action.human_requirement ? (
          <div>
            <dt className="text-muted-foreground">{t(`${FT}.humanRequirement`)}</dt>
            <dd className="break-words">{renderText(action.human_requirement)}</dd>
          </div>
        ) : null}
        {live && liveState === null ? (
          <div>
            <dt className="text-muted-foreground">{t(`${FT}.liveOwnerStatusLabel`)}</dt>
            <dd data-testid="meeting-action-live-status">
              {liveStatus === "denied" || liveStatus === "forbidden" || liveStatus === "permission_denied"
                ? t(`${FT}.liveOwnerForbidden`)
                : liveStatus === "unavailable" || liveStatus === "error"
                  ? t(`${FT}.liveOwnerUnavailable`, { reason: live.reason ?? "unavailable" })
                  : liveStatus === "ok" && hasRealTicket && live.state
                    ? t(`${FT}.state.${live.state}`, { defaultValue: live.state })
                    : live.status}
            </dd>
          </div>
        ) : null}
      </dl>
      {meeting && hasRealTicket ? (
        <dl className="space-y-1 text-xs" data-testid="meeting-action-timeline">
          <div data-testid="meeting-action-at-meeting">
            <dt className="font-medium">{t("research.tickets.atMeeting")}</dt>
            <dd>{revisionText(action.revision)} · {snapshotResult}</dd>
            {historicalReviewText ? <dd>{historicalReviewText}</dd> : null}
          </div>
          <div data-testid="meeting-action-current">
            <dt className="font-medium">{t("research.tickets.currently")}</dt>
            <dd>{liveState !== null
              ? `${revisionText(live?.revision)} · ${resultLabel}`
              : t("research.tickets.currentUnknown")}</dd>
            {liveState === "submitted" ? <dd>{submissionTime}</dd> : null}
          </div>
        </dl>
      ) : null}
      {failedReview ? (
        <p className="text-xs text-muted-foreground" data-testid="meeting-action-failed-review">
          {failedReview.text}{" "}
          <Link className="underline" to={failedReview.href}>{failedReview.linkText}</Link>
        </p>
      ) : null}
      {nextStepText ? (
        <p className="text-xs text-muted-foreground" data-testid="meeting-action-next">
          {nextStepText}
          {currentMissingInput ? ` — ${renderText(currentMissingInput)}` : ""}
        </p>
      ) : null}
      {action.acceptance_criterion ? (
        <div data-testid={inbox ? "inbox-meeting-action-criterion" : undefined} className="space-y-1">
          <h3 className="text-xs text-muted-foreground">{t(`${FT}.criterion`)}</h3>
          <ActionCriterion value={action.acceptance_criterion} personaNameMap={effectiveNameMap} />
        </div>
      ) : null}
      {action.dispatch_error ? (
        <p
          className="text-xs text-status-warning"
          role="status"
          data-testid="meeting-action-dispatch-error"
        >
          {t(`${FT}.dispatchError`, { reason: action.dispatch_error })}
        </p>
      ) : null}
      {evidenceItems.length > 0 ? (
        <div className="space-y-1 text-xs" data-testid="meeting-action-evidence">
          <span className="text-muted-foreground">{t(`${FT}.evidence`)}</span>
          <ul className="space-y-0.5">
            {evidenceItems.map((item) => (
              <li key={item.id}>
                <EvidenceLink href={item.href ?? item.id} label={item.id} kind={item.kind} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {action.evidence_notes && action.evidence_notes.length > 0 ? (
        <div className="space-y-1 text-xs" data-testid="meeting-action-evidence-notes">
          {action.evidence_notes.map((note) => (
            <div key={note.note_id} className="rounded border border-border bg-muted/20 p-2">
              {note.title ? <div className="font-medium text-foreground">{renderText(note.title)}</div> : null}
              {note.body ? (
                <p className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">
                  {renderText(note.body)}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {action.evidence_omitted ? (
        <p className="text-xs text-status-warning" data-testid="meeting-action-evidence-omitted">
          {t(`${FT}.evidenceOmitted`)}
        </p>
      ) : action.evidence_available === false && liveEvidenceItems.length === 0 ? (
        <p className="text-xs text-status-warning" data-testid="meeting-action-evidence-unavailable">
          {t(`${FT}.evidenceUnavailable`)}
        </p>
      ) : null}
      <div className="text-[11px] text-muted-foreground">
        {safeTicketHref ? (
          <Link to={safeTicketHref} className="text-primary underline-offset-4 hover:underline">
            {t(`${FT}.openTicket`)}
          </Link>
        ) : null}
        <details className="mt-2" data-testid="meeting-action-technical">
          <summary className="cursor-pointer">{t(`${FT}.technicalDetails`)}</summary>
          <dl className="mt-1 space-y-1 break-all font-mono">
            {Object.entries({ action_id: action.action_id, source_action_id: action.source_action_id, source_state: action.source_state, ticket_id: action.ticket_id, owner_kind: action.owner_kind,
              owner_id: action.owner_id, owner_label: action.owner_label, required_actor: action.required_actor,
              state: action.state, deliverable: action.deliverable, title: action.title, due_at: action.due_at,
              next_review: action.next_review, revision: action.revision,
              ...(liveState !== null
                ? {
                    live_state: live?.state,
                    live_revision: live?.revision,
                    ...(isAnonymous ? {} : { live_required_actor: live?.required_actor }),
                  }
                : {}) }).filter(([, value]) => value != null).map(([key, value]) =>
              <div key={key}><dt className="inline">{key}: </dt><dd className="inline">{value}</dd></div>)}
          </dl>
        </details>
      </div>
    </li>
  );
}

export function PriorActionsSection({
  read,
  focusedActionId,
  meeting,
  personaNameMap,
  canAccessTicketRoute = false,
}: {
  meeting?: MeetingDetail;
  read: MeetingActionsRead | undefined;
  focusedActionId?: string;
  personaNameMap?: ReadonlyMap<string, string>;
  canAccessTicketRoute?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <section className="space-y-2" data-testid="meeting-prior-actions">
      <h2 className="text-lg font-semibold">{t(`${FT}.priorTitle`)}</h2>
      {read === undefined || read.state === "unavailable" ? (
        <p
          className="text-sm text-status-warning"
          role="status"
          data-testid="meeting-prior-actions-unavailable"
        >
          {t(`${FT}.priorUnavailable`)}
        </p>
      ) : read.state === "forbidden" ? (
        <p
          className="text-sm text-muted-foreground"
          role="status"
          data-testid="meeting-prior-actions-forbidden"
        >
          {t(`${FT}.priorForbidden`)}
        </p>
      ) : read.items.length === 0 && !read.degraded_reason && !read.has_more ? (
        <p className="text-sm text-muted-foreground" data-testid="meeting-prior-actions-empty">
          {t(`${FT}.priorEmpty`)}
        </p>
      ) : (
        <>
          {read.degraded_reason ? (
            <p
              className="text-xs text-status-warning"
              role="status"
              data-testid="meeting-prior-actions-degraded"
            >
              {t(`${FT}.priorDegraded`, { reason: read.degraded_reason })}
            </p>
          ) : null}
          <ul className="space-y-2">
            {read.items.map((a) => (
              <MeetingActionRow
                key={a.action_id}
                action={a}
                meeting={meeting}
                personaNameMap={personaNameMap}
                focused={Boolean(focusedActionId && a.action_id === focusedActionId)}
                canAccessTicketRoute={canAccessTicketRoute}
              />
            ))}
          </ul>
          {read.has_more ? (
            <p className="text-xs text-muted-foreground" data-testid="meeting-prior-actions-has-more">
              {t(`${FT}.priorHasMore`)}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

export function AdoptedActionsSection({
  actions,
  noActionReason,
  decisionKind,
  focusedActionId,
  meeting,
  personaNameMap,
  canAccessTicketRoute = false,
}: {
  meeting?: MeetingDetail;
  actions: MeetingActionItem[];
  noActionReason?: string | null;
  decisionKind?: string | null;
  focusedActionId?: string;
  personaNameMap?: ReadonlyMap<string, string>;
  canAccessTicketRoute?: boolean;
}) {
  const { t } = useTranslation();
  const isRetainPool = decisionKind === "retain_pool";
  const inRound = meeting?.in_round_actions ?? [];
  const hasInRound = inRound.length > 0;
  // Keep both facts if a dispatched ticket also appears in the chair's closing record.
  const rows = new Map<string, { action: MeetingActionItem; source?: MeetingActionSource }>();
  for (const action of inRound) {
    rows.set(action.ticket_id ?? action.action_id, { action, source: "inRound" });
  }
  for (const action of actions) {
    const id = action.ticket_id ?? action.action_id;
    const row = rows.get(id);
    if (row?.source === "inRound") row.source = "inRoundAndAdopted";
    if (!row) rows.set(id, { action, source: hasInRound ? "atClose" : undefined });
  }
  const visibleMeeting = meeting && hasInRound && !canAccessTicketRoute
    ? { ...meeting, anonymised_labels_revealed: false }
    : meeting;
  const effectiveNameMap = visibleMeeting?.anonymised_labels_revealed === false ? undefined : personaNameMap;
  const displayNoActionReason = noActionReason
    ? replaceMeetingPersonaIds(noActionReason, effectiveNameMap)
    : noActionReason;
  return (
    <section className="min-w-0 space-y-2 [overflow-wrap:anywhere]" data-testid="meeting-adopted-actions">
      <h2 className="text-lg font-semibold">
        {t(hasInRound ? `${FT}.meetingTasks` : `${FT}.adoptedTitle`)}
      </h2>
      {!hasInRound ? (
        <p className="text-xs text-muted-foreground">{t(`${FT}.adoptedHint`)}</p>
      ) : actions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t(`${FT}.noAdditionalTask`)}
          {!isRetainPool && displayNoActionReason ? ` ${displayNoActionReason}` : null}
        </p>
      ) : null}
      {isRetainPool ? (
        <p
          className="text-sm font-medium text-foreground"
          data-testid="meeting-retain-pool-decision"
        >
          {displayNoActionReason
            ? t(`${FT}.retainPoolWithReason`, { reason: displayNoActionReason })
            : t(`${FT}.retainPoolDecision`)}
        </p>
      ) : null}
      {rows.size === 0 ? (
        !isRetainPool ? (
          <p className="text-sm text-muted-foreground" data-testid="meeting-adopted-actions-empty">
            {displayNoActionReason
              ? t(`${FT}.noActionWithReason`, { reason: displayNoActionReason })
              : t(`${FT}.noActionRecorded`)}
          </p>
        ) : null
      ) : (
        <ul className="space-y-2">
          {Array.from(rows.values(), ({ action: a, source }) => (
            <MeetingActionRow
              key={a.action_id}
              action={a}
              source={source}
              meeting={visibleMeeting}
              personaNameMap={personaNameMap}
              focused={Boolean(focusedActionId && a.action_id === focusedActionId)}
              canAccessTicketRoute={canAccessTicketRoute}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

const KNOWN_CAPABILITY_STATUSES = new Set([
  "allowed",
  "advisory_only",
  "restricted_data",
  "suspended",
  "no_workflow",
  "expired_access",
  "downgraded_access",
  "owner_unavailable",
  "denied",
]);

export function ParticipantCapabilities({
  items,
  revealed,
  meeting,
  personaNameMap,
}: {
  meeting?: MeetingDetail;
  items: MeetingParticipantCapability[];
  revealed: boolean;
  personaNameMap?: ReadonlyMap<string, string>;
}) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  const effectiveNameMap = revealed && meeting?.anonymised_labels_revealed !== false ? personaNameMap : undefined;

  const describeCapability = (c: MeetingParticipantCapability): string => {
    const parts: string[] = [];
    const status = (c.status ?? "").trim().toLowerCase();
    if (status && KNOWN_CAPABILITY_STATUSES.has(status)) {
      if (status === "allowed") {
        const deliverables = (c.allowed_deliverables ?? []).map((value) => formatMeetingDeliverable(value, t)).join(", ");
        parts.push(
          deliverables
            ? t(`${FT}.capabilityStatus.allowed`, { deliverables })
            : t(`${FT}.capabilityStatus.allowedDefault`),
        );
      } else {
        const base = t(`${FT}.capabilityStatus.${status}`);
        const reason = c.reason?.trim() ? t(`${FT}.capabilityReasons.${c.reason}`, { defaultValue: c.reason }) : "";
        parts.push(reason && reason !== status ? `${base} (${reason})` : base);
      }
    } else if (c.can_receive_persona_action === false) {
      const base = t(`${FT}.capabilityStatus.cannotAssign`);
      const reason = c.reason?.trim() ? t(`${FT}.capabilityReasons.${c.reason}`, { defaultValue: c.reason }) : "";
      parts.push(reason ? `${base} (${reason})` : base);
    }
    if (status && !KNOWN_CAPABILITY_STATUSES.has(status) && c.can_receive_persona_action !== false) {
      parts.push(t(`${FT}.capabilityStatus.unknown`));
    }
    if (c.limits.length > 0) {
      parts.push(...c.limits.map((value) => t(`${FT}.capabilityReasons.${value}`, { defaultValue: value })));
    }
    return parts.length > 0 ? parts.join("；") : t(`${FT}.capabilitiesNone`);
  };

  return (
    <section className="space-y-2" data-testid="meeting-capabilities">
      <h2 className="text-sm font-semibold">{t(`${FT}.capabilitiesTitle`)}</h2>
      <ul className="space-y-1 text-xs">
        {items.map((c, i) => {
          const identityLabel = formatMeetingActor({ id: revealed ? c.persona_id : null,
            label: revealed ? c.persona_display_name || c.label : c.label,
            role: c.role, kind: "persona" }, meeting ?? { anonymised_labels_revealed: revealed } as MeetingDetail, t, effectiveNameMap);
          return (
            <li className="min-w-0 break-words [overflow-wrap:anywhere]" key={`${c.label}-${i}`} data-testid={`meeting-capability-${i}`}>
              {/* Anonymised rounds: only the round label is shown until the operator reveal. */}
              <span className="font-medium">{identityLabel}</span>
              {": "}
              <span>{describeCapability(c)}</span>
              <details className="mt-1 text-muted-foreground" data-testid={`meeting-capability-technical-${i}`}>
                <summary className="cursor-pointer">{t(`${FT}.technicalDetails`)}</summary>
                <pre className="whitespace-pre-wrap break-all">{JSON.stringify({ label: c.label, role: c.role,
                  ...(revealed ? { persona_id: c.persona_id, persona_display_name: c.persona_display_name } : {}),
                  status: c.status, reason: c.reason, allowed_deliverables: c.allowed_deliverables,
                  denial_reasons: c.denial_reasons, limits: c.limits }, null, 2)}</pre>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const ERROR_KEYS: Record<string, string> = {
  note_required: "errorNoteRequired",
  title_too_long: "errorTitleTooLong",
  body_too_long: "errorBodyTooLong",
  transition: "errorTransition",
};

export function MeetingActionResponseCard({
  work,
  meetingHref,
  initialContinuation = null,
  meeting,
  onSaved,
}: {
  work: HumanInboxMeetingAction;
  meeting?: MeetingDetail;
  meetingHref?: string;
  initialContinuation?: MeetingActionItem | null;
  /** Called after the owner confirmed the write so the caller can re-read the original ticket. */
  onSaved?: (result: MeetingActionResponseResult, canonicalTicket: MeetingActionItem | null) => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [continuedTicket, setContinuedTicket] = useState<MeetingActionItem | null>(
    initialContinuation,
  );
  const idemRef = useRef<{ key: string; signature: string } | null>(null);

  useEffect(() => {
    if (initialContinuation) {
      setContinuedTicket(initialContinuation);
    }
  }, [initialContinuation]);

  const transition = work.responseAction ?? work.nextTransition ?? "";
  const resumeActor = work.resumesWith ?? work.resumesLabel;
  const resumesLabel = resumeActor ? formatMeetingActor({ id: resumeActor, label: resumeActor }, meeting, t) : undefined;
  const displayAction = continuedTicket ?? normalizeMeetingAction({ ticket_id: work.ticketId, owner: work.assignee || work.owner,
    owner_display_name: work.ownerDisplayName, owner_role: work.ownerRole, assignee_kind: work.assigneeKind,
    title: work.title, deliverable: work.requestedMaterial ?? work.deliverable, acceptance_criterion: work.acceptanceCriterion,
    due_at: work.dueAt, next_review: work.nextReview, state: work.state, required_actor: work.requiredActor,
    required_actor_display_name: work.requiredActorDisplayName, required_actor_role: work.requiredActorRole,
    revision: work.revision, human_requirement: work.humanRequirement, review_reason: work.reviewReason });
  const primaryMissing = work.reason ?? work.missingInput ?? work.humanRequirement;
  const distinctHumanRequirement =
    work.humanRequirement && work.humanRequirement !== primaryMissing
      ? work.humanRequirement
      : undefined;
  const effectiveMeetingHref =
    meetingHref ??
    work.meetingHref ??
    (work.meetingId
      ? `/management/meetings/${encodeURIComponent(work.meetingId)}?action=${encodeURIComponent(work.ticketId)}`
      : undefined);
  const projectedContinuation = continuedTicket
    ? projectMeetingActionIdentity(continuedTicket, meeting)
    : null;
  const continuationHasOwner = Boolean(
    projectedContinuation &&
      (projectedContinuation.owner_id ||
        projectedContinuation.owner_label ||
        projectedContinuation.owner_role ||
        projectedContinuation.owner_kind),
  );
  const continuationOwner = projectedContinuation
    ? formatMeetingActor(
        {
          id: projectedContinuation.owner_id,
          label: projectedContinuation.owner_label,
          role: projectedContinuation.owner_role,
          kind: projectedContinuation.owner_kind,
        },
        meeting,
        t,
      )
    : null;
  const continuationNextActor = projectedContinuation?.required_actor
    ? formatMeetingActor(
        {
          id: projectedContinuation.required_actor,
          label:
            projectedContinuation.required_actor_label ||
            (projectedContinuation.required_actor === projectedContinuation.owner_id
              ? projectedContinuation.owner_label
              : projectedContinuation.required_actor),
          role:
            projectedContinuation.required_actor_role ||
            (projectedContinuation.required_actor === projectedContinuation.owner_id
              ? projectedContinuation.owner_role
              : null),
          kind:
            projectedContinuation.required_actor === projectedContinuation.owner_id
              ? projectedContinuation.owner_kind
              : projectedContinuation.required_actor === "human" ||
                  projectedContinuation.required_actor === "operator"
                ? "human"
                : undefined,
        },
        meeting,
        t,
      )
    : null;
  const continuationNextStep = projectedContinuation
    ? formatMeetingActionNextStep(
        {
          state: projectedContinuation.state,
          requiredActor: projectedContinuation.required_actor,
          nextActorDisplay: continuationNextActor,
          ownerDisplay: continuationHasOwner ? continuationOwner : null,
          ownerKind: projectedContinuation.owner_kind,
          fallbackWhenNoRequiredActor: false,
        },
        t,
      )
    : null;
  const workEvidenceItems: MeetingActionEvidenceRef[] | undefined =
    !continuedTicket && work.evidenceRefs && work.evidenceRefs.length > 0
      ? work.evidenceRefs.map((ref) => ({
          id: ref.artifactId,
          kind: ref.kind ?? null,
          checksum: ref.checksum ?? null,
          href: ref.href ?? null,
        }))
      : undefined;
  const responseState = continuedTicket?.state ?? work.state;
  const isTerminalResponse = responseState === "accepted" || responseState === "superseded";
  const canWrite =
    !isTerminalResponse &&
    Boolean(work.canRespond) &&
    ["submit", "provide_input"].includes(transition) &&
    !saved;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canWrite || busy) return;
    const input = {
      ticketId: work.ticketId,
      ticketPath: work.ticketHref,
      transition,
      evidenceNote: { title, body },
      revision: work.revision,
    };
    const invalid = validateMeetingActionResponse(input);
    if (invalid) {
      setError(invalid);
      return;
    }
    // Retry of the same text reuses one idempotency key so a lost reply cannot duplicate the note.
    const signature = JSON.stringify([
      transition,
      title.trim(),
      body.trim(),
      work.revision ?? null,
    ]);
    if (!idemRef.current || idemRef.current.signature !== signature) {
      idemRef.current = { key: mintIdempotencyKey(), signature };
    }
    setBusy(true);
    setError(null);
    const res = await submitMeetingActionResponse(input, idemRef.current.key);
    if (res.state === "ok") {
      // Read back the canonical ticket directly from GET /api/v1/research/tickets/{ticket_id}
      // after it leaves the human_actionable list so resolved evidence_notes body is displayed.
      let canonicalAction = res.action;
      try {
        const readback = await getMeetingActionTicket(work.ticketHref || work.ticketId);
        if (readback.state === "ok") {
          canonicalAction = readback.data;
        }
      } catch {
        // Retain the PATCH receipt if a test double only mocks PATCH.
      }
      setBusy(false);
      setSaved(true);
      setContinuedTicket(canonicalAction);
      setTitle("");
      setBody("");
      idemRef.current = null;
      onSaved?.(res, canonicalAction);
    } else {
      setBusy(false);
      // Keep what the person typed so they can retry.
      setError(res.state === "invalid" ? res.reason : `${res.state}:${res.reason}`);
    }
  };

  const errorText = error
    ? ERROR_KEYS[error]
      ? t(`${FT}.${ERROR_KEYS[error]}`)
      : error.startsWith("conflict:")
        ? t(`${FT}.errorConflict`)
        : error.startsWith("forbidden:")
          ? t(`${FT}.errorForbidden`)
          : t(`${FT}.errorFailed`, { reason: error.split(":").slice(1).join(":") || error })
    : null;

  return (
    <Card className="min-w-0 [overflow-wrap:anywhere] space-y-3 p-4" data-testid="inbox-meeting-action-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
          {t(`${FT}.${canWrite ? "inboxTitle" : "taskTitle"}`)}
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {work.overdue && !isTerminalResponse ? (
            <Badge variant="destructive" data-testid="inbox-meeting-action-overdue">
              {t(`${FT}.overdueBadge`)}
            </Badge>
          ) : null}
          {responseState ? (
            <Badge
              variant={isTerminalResponse ? "secondary" : "outline"}
              data-testid="inbox-meeting-action-state"
            >
              {t(`${FT}.state.${responseState}`, {
                defaultValue: String(responseState),
              })}
            </Badge>
          ) : null}
        </div>
      </div>
      {displayAction ? (
        <ul>
          <MeetingActionRow
            action={displayAction}
            meeting={meeting}
            inbox
            fallbackEvidenceItems={workEvidenceItems}
          />
        </ul>
      ) : null}
      <dl className="space-y-1 text-sm">
        {primaryMissing ? (
          <div data-testid="inbox-meeting-action-missing">
            <dt className="text-xs text-muted-foreground">
              {work.state === "returned" && work.reviewReason
                ? t(`${FT}.returnReason`)
                : t(`${FT}.missingInput`)}
            </dt>
            <dd className="break-words">{primaryMissing}</dd>
          </div>
        ) : null}
        {distinctHumanRequirement ? (
          <div data-testid="inbox-meeting-action-human-requirement">
            <dt className="text-xs text-muted-foreground">{t(`${FT}.humanRequirement`)}</dt>
            <dd className="break-words">{distinctHumanRequirement}</dd>
          </div>
        ) : null}
        {resumesLabel && !isTerminalResponse ? (
          <div data-testid="inbox-meeting-action-resumes">
            <dt className="text-xs text-muted-foreground">{t(`${FT}.resumes`)}</dt>
            <dd>{resumesLabel}</dd>
          </div>
        ) : null}
      </dl>
      {work.evidenceRefs && work.evidenceRefs.length > 0 ? (
        <div className="space-y-1 text-xs" data-testid="inbox-meeting-action-evidence">
          <span className="text-muted-foreground">{t(`${FT}.evidence`)}</span>
          <ul className="space-y-0.5">
            {work.evidenceRefs.map((ref) => (
              <li key={ref.artifactId}>
                <EvidenceLink
                  href={ref.href ?? ref.artifactId}
                  label={ref.artifactId}
                  kind={ref.kind}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-[11px] text-muted-foreground">
        {effectiveMeetingHref ? (
          <Link
            to={effectiveMeetingHref}
            className="text-primary underline-offset-4 hover:underline"
            data-testid="inbox-meeting-action-meeting-link"
          >
            {t(`${FT}.openMeeting`)}
          </Link>
        ) : null}
        <span className="ml-2 font-mono" data-testid="inbox-meeting-action-ticket-id">
          {work.ticketId}
        </span>
      </p>
      {saved ? (
        <p
          className="text-sm text-status-success"
          role="status"
          data-testid="inbox-meeting-action-saved"
        >
          {t(`${FT}.saved`)}
        </p>
      ) : null}
      {continuedTicket ? (
        <div
          className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs"
          data-testid="inbox-meeting-action-continuation"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">{t(`${FT}.continuationTitle`)}</span>
            <code className="font-mono text-[11px]">{continuedTicket.action_id}</code>
          </div>
          {continuationNextStep ? (
            <p className="text-muted-foreground" data-testid="inbox-meeting-action-next-actor">
              {continuationNextStep}
            </p>
          ) : null}
          {continuedTicket.evidence_notes && continuedTicket.evidence_notes.length > 0 ? (
            <div className="space-y-1" data-testid="inbox-meeting-action-notes">
              {continuedTicket.evidence_notes.map((note) => (
                <div key={note.note_id} className="rounded border border-border bg-background p-2">
                  {note.title ? <div className="font-medium text-foreground">{note.title}</div> : null}
                  {note.body ? (
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">
                      {note.body}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          {continuedTicket.evidence_items && continuedTicket.evidence_items.length > 0 ? (
            <ul className="space-y-0.5">
              {continuedTicket.evidence_items.map((ev) => (
                <li key={ev.id}>
                  <EvidenceLink href={ev.href ?? ev.id} label={ev.id} kind={ev.kind} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {!canWrite ? (
        !saved && !continuedTicket ? (
          <p
            className="text-sm text-muted-foreground"
            role="status"
            data-testid="inbox-meeting-action-view-only"
          >
            {t(`${FT}.viewOnly`)}
          </p>
        ) : null
      ) : (
        <form
          className="space-y-2"
          onSubmit={submit}
          data-testid="inbox-meeting-action-form"
          noValidate
        >
          <Label htmlFor={`meeting-action-title-${work.ticketId}`}>
            {transition === "submit" ? t(`${FT}.noteTitleSubmit`) : t(`${FT}.noteTitleInput`)}
          </Label>
          <Input
            id={`meeting-action-title-${work.ticketId}`}
            value={title}
            maxLength={MEETING_ACTION_NOTE_TITLE_MAX + 40}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Label htmlFor={`meeting-action-body-${work.ticketId}`}>{t(`${FT}.noteBody`)}</Label>
          <Textarea
            id={`meeting-action-body-${work.ticketId}`}
            value={body}
            rows={4}
            disabled={busy}
            onChange={(e) => setBody(e.target.value)}
          />
          <p className="text-[11px] text-muted-foreground">
            {t(`${FT}.noteCounter`, { count: body.trim().length, max: MEETING_ACTION_NOTE_BODY_MAX })}
          </p>
          {errorText ? (
            <p
              className="text-sm text-status-warning"
              role="alert"
              data-testid="inbox-meeting-action-error"
            >
              {errorText}
            </p>
          ) : null}
          <Button
            type="submit"
            size="sm"
            disabled={busy}
            data-testid="inbox-meeting-action-submit"
          >
            {transition === "submit" ? t(`${FT}.submitEvidence`) : t(`${FT}.provideInput`)}
          </Button>
        </form>
      )}
    </Card>
  );
}
