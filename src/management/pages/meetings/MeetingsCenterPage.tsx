// Management Meetings Center (FE-MANAGEMENT-MEETINGS-20261115, SD_PERSONA_MEETINGS_2026-11-15 §11.3).
// Four tabs via ?tab=:
//   - upcoming (open / triggered / convened / in round)
//   - history  (closed, with outcome)
//   - proposals (every proposal with sponsor and live downstream status link)
//   - rules / budget (meeting types, M9 budget caps, per-persona schedule & weekly count, refusals)
// Reads only the BFF meetings routes. Includes write-gated operator Convene action with Idempotency-Key.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAgoraWriteAccess } from "@/agora/useAgoraWriteAccess";
import { idempotencyKey as mintIdempotencyKey } from "@/lib/bff-v1/headers";
import {
  isMeetingReviewOutcome,
  meetingReviewOutcomeDisplay,
  reasonCodeDisplay,
  resolveBffSubjectDisplay,
  statusLabel,
} from "@/lib/enumLabels";
import { CANONICAL_CENTERS } from "@/management/navigation/managementRouteManifest";
import {
  buildMeetingDetailHref,
  conveneMeeting,
  formatMeetingRosterRule,
  getMeetingCatalogue,
  getMeetingProposals,
  getMeetings,
  normalizeOperatorReview,
  type ConveneMeetingReceipt,
  type MeetingCatalogueData,
  type MeetingProposalItem,
  type MeetingProposalsData,
  type MeetingsListData,
  type MeetingsRead,
  type MeetingSummaryItem,
} from "@/lib/bff-v1/meetings";

import {
  buildMeetingSummaryPersonaNameMap,
  canAccessMeetingTicketRoute,
  collectGatePanelReviewers,
  extractGatePanelPoolVersion,
  formatDeliberativeConclusionText,
  formatGatePanelConclusionText,
  formatGatePanelDecisionLabel,
  formatGatePanelTitle,
  formatMeetingDateTimeText,
  formatMeetingOutcomeDisplay,
  formatMeetingRoleLabel,
  formatMeetingSystemPersonaName,
  formatMeetingWaitDeadline,
  formatMeetingWaitQuestion,
  getOtherMeetingParticipants,
  isFailedMeeting,
  isGatePanelHistoryItem,
  isGatePanelMeeting,
  isGatePanelOperatorDecisionRequired,
  isGatePanelTypeFilter,
  isOperatorConvenedMeeting,
  isTerminalMeetingStatus,
  isWaitingForEvidenceMeeting,
  knownMeetingRound,
  matchesMeetingTypeFilter,
  meetingCardTopicText,
  meetingEffectiveStatus,
  meetingLastError,
  resolveGatePanelSubjectPersona,
  resolveMeetingWaitAssignee,
  resolveMeetingWaitNavigation,
  summarizeHiddenFailedMeetings,
} from "./meetingDisplay";

const CENTER = CANONICAL_CENTERS.meetings;

const MEETING_TYPES = ["MT-1", "MT-2", "MT-3", "MT-4", "MT-5", "MT-6"] as const;

export const FILTERABLE_MEETING_TYPES = [
  "MT-1",
  "MT-2",
  "MT-3",
  "MT-4",
  "MT-5",
  "MT-6",
  "gate_panel",
] as const;

export function normalizeMeetingsTab(value: string | null): "upcoming" | "history" | "proposals" | "rules" {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "upcoming" || v === "open") return "upcoming";
  if (v === "history" || v === "closed") return "history";
  if (v === "proposals") return "proposals";
  if (v === "rules" || v === "budget" || v === "catalogue") return "rules";
  return "upcoming";
}

function UnavailableSurface({
  reason,
  owner,
  testId,
}: {
  reason: string;
  owner?: string;
  testId: string;
}) {
  const { t } = useTranslation();
  const reasonDisplay = reasonCodeDisplay(reason, t);
  return (
    <Card
      role="status"
      data-testid={testId}
      className="border-dashed p-4 text-sm text-muted-foreground space-y-1"
    >
      <div className="font-medium text-foreground">
        {t("meetingsCenter.unavailable", { defaultValue: "Consultation meetings surface is unavailable" })}
      </div>
      <div className="font-mono text-xs">
        {t("meetingsCenter.unavailableReason")}: <span className="font-sans text-foreground">{reasonDisplay.text}</span>
        {reasonDisplay.code && reasonDisplay.code !== reasonDisplay.text ? (
          <>
            {" "}
            <code>{reasonDisplay.code}</code>
          </>
        ) : null}
        {owner ? (
          <>
            {" · "}{t("meetingsCenter.unavailableOwner")}: <code>{owner}</code>
          </>
        ) : null}
      </div>
    </Card>
  );
}

function BffSubjectInline({
  id,
  displayName,
  nameMissing,
  showSecondaryId = true,
  testIdPrefix,
}: {
  id?: string | null;
  displayName?: string | null;
  nameMissing?: boolean | null;
  showSecondaryId?: boolean;
  testIdPrefix?: string;
}) {
  const { t } = useTranslation();
  const resolved = resolveBffSubjectDisplay({ id, displayName, nameMissing }, t);
  if (resolved.primaryText === "—") {
    return <code className="text-foreground">—</code>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span
        className={resolved.hasDisplayName ? "font-sans font-medium text-foreground" : "font-mono text-foreground"}
        data-testid={testIdPrefix ? `${testIdPrefix}-primary` : undefined}
      >
        {resolved.primaryText}
      </span>
      {showSecondaryId && resolved.secondaryId ? (
        <code
          className="font-mono text-[11px] text-muted-foreground"
          data-testid={testIdPrefix ? `${testIdPrefix}-id` : undefined}
        >
          ({resolved.secondaryId})
        </code>
      ) : null}
      {resolved.nameMissing ? (
        <Badge
          variant="outline"
          className="text-[10px] py-0 px-1"
          data-name-missing="true"
          data-testid={testIdPrefix ? `${testIdPrefix}-name-missing` : undefined}
        >
          {resolved.nameMissingBadgeLabel}
        </Badge>
      ) : null}
    </span>
  );
}

function MeetingRowCard({
  meeting,
  testId,
  canAccessTicketRoute = false,
  accessLoading = false,
}: {
  meeting: MeetingSummaryItem;
  testId: string;
  canAccessTicketRoute?: boolean;
  accessLoading?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const detailHref = buildMeetingDetailHref(meeting.meeting_id ?? meeting.id);

  if (isGatePanelMeeting(meeting)) {
    const titleText = formatGatePanelTitle(meeting, t);
    const conclusionText = formatGatePanelConclusionText(meeting, t);
    const decisionLabel = formatGatePanelDecisionLabel(meeting, t);
    const operatorRequired = isGatePanelOperatorDecisionRequired(meeting);
    const panelTimestamp = meeting.completed_at ?? meeting.closed_at ?? meeting.created_at ?? null;
    const formattedDateTime = formatMeetingDateTimeText(panelTimestamp);
    const subject = resolveGatePanelSubjectPersona(meeting, t);
    const poolVersion = extractGatePanelPoolVersion(meeting);
    const reviewers = collectGatePanelReviewers(meeting, t);

    return (
      <Card
        className="p-4 space-y-2"
        data-testid={testId}
        data-session-class="gate_panel"
      >
        <div
          className="text-sm font-semibold text-foreground"
          data-testid={`meeting-title-${meeting.meeting_id}`}
        >
          {detailHref ? (
            <Link to={detailHref} className="hover:underline">
              {titleText}
            </Link>
          ) : (
            <span>{titleText}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" data-testid={`meeting-type-badge-${meeting.meeting_id}`}>
              {t("meetingsCenter.typeName.gate_panel")}
            </Badge>
            <Badge variant="outline">{statusLabel(meeting.status, t)}</Badge>
            <Badge
              variant={operatorRequired ? "destructive" : "secondary"}
              data-testid={`meeting-gate-decision-${meeting.meeting_id}`}
            >
              {decisionLabel}
            </Badge>
            {detailHref ? (
              <Link
                to={detailHref}
                className="text-xs text-primary underline"
                data-testid={`meeting-link-${meeting.meeting_id}`}
              >
                {t("meetingsCenter.gatePanel.viewDetail")}
              </Link>
            ) : null}
          </div>
          <time
            dateTime={panelTimestamp ?? undefined}
            className="text-xs font-mono text-muted-foreground"
            data-testid={`meeting-datetime-${meeting.meeting_id}`}
          >
            {formattedDateTime}
          </time>
        </div>
        <p
          className="text-sm text-foreground"
          data-testid={`meeting-conclusion-${meeting.meeting_id}`}
        >
          {conclusionText}
        </p>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            {t("meetingsCenter.gatePanel.subjectPersonaLabel")}:{" "}
            <span
              className="font-sans font-medium text-foreground"
              data-testid={`meeting-subject-${meeting.meeting_id}-primary`}
            >
              {subject.name}
            </span>
          </span>
          {poolVersion ? (
            <span>
              {t("meetingsCenter.gatePanel.poolVersionLabel")}:{" "}
              <code className="text-foreground">
                {t("meetingsCenter.gatePanel.poolVersionFmt", { version: poolVersion })}
              </code>
            </span>
          ) : null}
          {reviewers.length > 0 ? (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              {t("meetingsCenter.gatePanel.reviewersLabel")}:{" "}
              {reviewers.map((rev, idx) => (
                <span key={`${rev.key}-${idx}`} className="inline-flex items-center gap-1">
                  {idx > 0 ? <span>、</span> : null}
                  <span className="font-medium text-foreground">{rev.displayName}</span>
                  <span>（{rev.roleLabel}）</span>
                </span>
              ))}
            </span>
          ) : null}
        </div>
      </Card>
    );
  }

  const isReview =
    String(meeting.outcome ?? "").toUpperCase() === "REVIEW" ||
    String(meeting.status ?? "").toUpperCase() === "REVIEW";
  // REVIEW = chair conclusion empty/unreadable, no proposal, awaiting operator
  // disposition (SD §5 M4). Never render the shared "routed to governance" label.
  const reviewOutcome = isMeetingReviewOutcome(meeting.outcome)
    ? meetingReviewOutcomeDisplay(
        meeting.outcome,
        normalizeOperatorReview(meeting.operator_review, null),
        t,
      )
    : null;
  // Operator decision 2026-12-02 (FE-MEETINGS-CARD-NO-RAW-CODE-OR-ID-20261202):
  // Meeting Center cards show only localized REVIEW wording without the raw REVIEW code chip.
  const outcomeDisplay = reviewOutcome
    ? { text: reviewOutcome.text, code: null }
    : formatMeetingOutcomeDisplay(meeting.outcome, t);
  const failed = isFailedMeeting(meeting);
  const waiting = isWaitingForEvidenceMeeting(meeting);
  const effectiveStatus = meetingEffectiveStatus(meeting);
  const waitState = waiting ? (meeting.wait_state ?? null) : null;
  const waitPersonaNames = waitState ? buildMeetingSummaryPersonaNameMap(meeting, t) : undefined;
  const waitAssignee = waitState
    ? resolveMeetingWaitAssignee(waitState.assignee, meeting, t, waitPersonaNames)
    : null;
  const waitQuestion = waitState
    ? formatMeetingWaitQuestion(waitState.question, meeting, t, waitPersonaNames)
    : null;
  const waitDeadline = waitState
    ? formatMeetingWaitDeadline(waitState.deadline_at, i18n.resolvedLanguage)
    : null;
  const anonymisedLabelsRevealed = (meeting as { anonymised_labels_revealed?: boolean })
    .anonymised_labels_revealed;
  const effectiveCanAccessTicket =
    canAccessTicketRoute === true && anonymisedLabelsRevealed !== false;
  const showRestrictedTicketNotice =
    !accessLoading || anonymisedLabelsRevealed === false;
  const waitNav = waitState
    ? resolveMeetingWaitNavigation(waitState, meeting, {
        canAccessTicketRoute: effectiveCanAccessTicket,
      })
    : null;
  const waitRound = knownMeetingRound(meeting.round);
  const isRefusedWithoutRounds =
    String(meeting.status ?? "").trim().toLowerCase() === "refused" && !meeting.round;
  const typeLabel = t(`meetingsCenter.typeName.${meeting.meeting_type}`, { defaultValue: meeting.meeting_type });
  const chairDisplayName = formatMeetingSystemPersonaName(
    meeting.chair_persona_id,
    meeting.chair_persona_display_name,
    meeting.chair_persona_name_missing,
    t,
  );
  const chair = resolveBffSubjectDisplay(
    {
      id: meeting.chair_persona_id,
      displayName: chairDisplayName,
      nameMissing: meeting.chair_persona_name_missing,
    },
    t,
  );
  const topicText = meetingCardTopicText(meeting, t);
  const conclusionText = formatDeliberativeConclusionText(meeting, t);
  const operatorConvened = isOperatorConvenedMeeting(meeting);
  const otherParticipants = getOtherMeetingParticipants(meeting);
  const meetingTimestamp = meeting.closed_at ?? meeting.completed_at ?? meeting.created_at ?? null;
  const formattedDateTime = formatMeetingDateTimeText(meetingTimestamp);
  const titleParts = [typeLabel, chair.primaryText !== "—" ? chair.primaryText : ""].filter(Boolean);
  const lastErrorRaw = meetingLastError(meeting);
  const lastErrorText = lastErrorRaw ? reasonCodeDisplay(lastErrorRaw, t).text : "";

  return (
    <Card className="p-4 space-y-2" data-testid={testId} data-execution-failed={failed ? "true" : undefined}>
      <div className="text-sm font-semibold text-foreground" data-testid={`meeting-title-${meeting.meeting_id}`}>
        {detailHref ? (
          <Link to={detailHref} className="hover:underline">
            {titleParts.join(" · ")}
          </Link>
        ) : (
          <span>{titleParts.join(" · ")}</span>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {failed ? (
            <Badge variant="destructive" data-testid={`meeting-execution-failed-${meeting.meeting_id}`}>
              {t("meetingsCenter.executionFailed")}
            </Badge>
          ) : (
            <Badge variant="outline">{statusLabel(effectiveStatus, t)}</Badge>
          )}
          {outcomeDisplay ? (
            <Badge
              variant={isReview && reviewOutcome?.state !== "disposed" ? "destructive" : "secondary"}
              data-testid={`meeting-outcome-${meeting.meeting_id}`}
              data-review-state={reviewOutcome?.state}
            >
              <span>{outcomeDisplay.text}</span>
              {outcomeDisplay.code && outcomeDisplay.code !== outcomeDisplay.text ? (
                <>
                  {" "}
                  <code className="ml-1 font-mono text-[10px] opacity-80">{outcomeDisplay.code}</code>
                </>
              ) : null}
            </Badge>
          ) : null}
          {operatorConvened ? (
            <Badge variant="outline" data-testid={`meeting-operator-convened-${meeting.meeting_id}`}>
              {t("meetingsCenter.card.operatorConvened")}
            </Badge>
          ) : null}
          {meeting.has_agora_participants ? (
            <Badge variant="outline">{t("meetingsCenter.card.agoraParticipants")}</Badge>
          ) : null}
          {meeting.has_private_servant ? (
            <Badge variant="outline">{t("meetingsCenter.card.privateServant")}</Badge>
          ) : null}
          {detailHref ? (
            <Link
              to={detailHref}
              className="text-xs text-primary underline"
              data-testid={`meeting-link-${meeting.meeting_id}`}
            >
              {t("meetingsCenter.card.viewDetail")}
            </Link>
          ) : null}
        </div>
        <time
          dateTime={meetingTimestamp ?? undefined}
          className="text-xs font-mono text-muted-foreground"
          data-testid={`meeting-datetime-${meeting.meeting_id}`}
        >
          {formattedDateTime}
        </time>
      </div>
      {topicText ? (
        <p className="text-sm text-foreground" data-testid={`meeting-topic-${meeting.meeting_id}`}>
          {topicText}
        </p>
      ) : null}
      {conclusionText ? (
        <p className="text-sm text-foreground" data-testid={`meeting-conclusion-${meeting.meeting_id}`}>
          {conclusionText}
        </p>
      ) : null}
      {failed && lastErrorText ? (
        <p className="text-sm text-destructive" data-testid={`meeting-last-error-${meeting.meeting_id}`}>
          {t("meetingsCenter.failureReason", { reason: lastErrorText })}
        </p>
      ) : null}
      {waiting ? (
        <div
          role="region"
          aria-label={t("meetingsCenter.waitEvidence.title")}
          data-testid={`meeting-wait-state-${meeting.meeting_id}`}
          className="rounded-md border border-border bg-muted/30 p-3 text-xs space-y-1.5 [overflow-wrap:anywhere]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              {waitRound !== null
                ? t("meetingsCenter.waitEvidence.roundPaused", { round: waitRound })
                : t("meetingsCenter.waitEvidence.pausedGeneric")}
            </span>
            {waitState && waitNav?.linkState === "available" && waitNav.ticketHref ? (
              <Link
                to={waitNav.ticketHref}
                data-testid={`meeting-wait-ticket-link-${meeting.meeting_id}`}
                className="font-medium text-primary underline underline-offset-4 hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 rounded-sm"
              >
                {t("meetingsCenter.waitEvidence.openTicket")}
              </Link>
            ) : waitState && waitNav?.linkState === "restricted" ? (
              showRestrictedTicketNotice ? (
                <span
                  className="text-muted-foreground"
                  data-testid={`meeting-wait-ticket-restricted-${meeting.meeting_id}`}
                >
                  {t("meetingsCenter.waitEvidence.ticketRestricted")}
                </span>
              ) : null
            ) : waitState ? (
              <span
                className="text-muted-foreground"
                data-testid={`meeting-wait-ticket-missing-${meeting.meeting_id}`}
              >
                {t("meetingsCenter.waitEvidence.ticketMissing")}
              </span>
            ) : null}
          </div>
          {waitState ? (
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-muted-foreground">{t("meetingsCenter.waitEvidence.assigneeLabel")}</dt>
                <dd
                  className="font-medium text-foreground break-words"
                  data-testid={`meeting-wait-assignee-${meeting.meeting_id}`}
                >
                  {waitAssignee?.text ?? t("meetingsCenter.waitEvidence.notProvided")}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground">{t("meetingsCenter.waitEvidence.deadlineLabel")}</dt>
                <dd
                  className="font-medium text-foreground break-words"
                  data-testid={`meeting-wait-deadline-${meeting.meeting_id}`}
                >
                  {waitDeadline?.state === "ok" ? (
                    <time dateTime={waitDeadline.iso}>{waitDeadline.text}</time>
                  ) : waitDeadline?.state === "invalid" ? (
                    t("meetingsCenter.waitEvidence.deadlineInvalid")
                  ) : (
                    t("meetingsCenter.waitEvidence.notProvided")
                  )}
                </dd>
              </div>
              <div className="min-w-0 sm:col-span-2">
                <dt className="text-muted-foreground">{t("meetingsCenter.waitEvidence.questionLabel")}</dt>
                <dd
                  className="text-foreground break-words line-clamp-3 [overflow-wrap:anywhere]"
                  data-testid={`meeting-wait-question-${meeting.meeting_id}`}
                >
                  {waitQuestion?.text ?? t("meetingsCenter.waitEvidence.notProvided")}
                </dd>
              </div>
            </dl>
          ) : (
            <p
              className="text-muted-foreground break-words"
              data-testid={`meeting-wait-unavailable-${meeting.meeting_id}`}
            >
              {t("meetingsCenter.waitEvidence.detailsUnavailableCard")}
            </p>
          )}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          {t("meetingsCenter.card.chairLabel")}:{" "}
          <BffSubjectInline
            id={meeting.chair_persona_id}
            displayName={chairDisplayName}
            nameMissing={meeting.chair_persona_name_missing}
            showSecondaryId={false}
            testIdPrefix={`meeting-chair-${meeting.meeting_id}`}
          />
        </span>
        {meeting.strategy_id || meeting.strategy_display_name ? (
          <span className="inline-flex items-center gap-1">
            {t("meetingsCenter.card.strategyLabel")}:{" "}
            <BffSubjectInline
              id={meeting.strategy_id}
              displayName={meeting.strategy_display_name}
              nameMissing={meeting.strategy_name_missing}
              testIdPrefix={`meeting-strategy-${meeting.meeting_id}`}
            />
          </span>
        ) : null}
        {failed || isRefusedWithoutRounds ? null : (
          <span>
            {t("meetingsCenter.card.roundLabel")}: <code className="text-foreground">{knownMeetingRound(meeting.round) ?? t("meetingsCenter.detail.roundUnknown")}</code>
          </span>
        )}
        <span>
          {t("meetingsCenter.card.participantsLabel")}:{" "}
          <code className="text-foreground">
            {meeting.participant_count ?? meeting.participants?.length ?? 0}
          </code>
        </span>
        {otherParticipants.length > 0 ? (
          <span
            className="inline-flex flex-wrap items-center gap-1.5"
            data-testid={`meeting-other-participants-${meeting.meeting_id}`}
          >
            {t("meetingsCenter.card.otherParticipantsLabel")}:{" "}
            {otherParticipants.map((p, idx) => (
              <span key={`${p.persona_id}-${idx}`} className="inline-flex items-center gap-1">
                {idx > 0 ? <span>, </span> : null}
                <BffSubjectInline
                  id={p.persona_id}
                  displayName={formatMeetingSystemPersonaName(
                    p.persona_id,
                    p.persona_display_name,
                    p.persona_name_missing,
                    t,
                  )}
                  nameMissing={p.persona_name_missing}
                  showSecondaryId={false}
                  testIdPrefix={`meeting-row-${meeting.meeting_id}-participant-${p.persona_id}`}
                />
                <span data-testid={`meeting-row-${meeting.meeting_id}-participant-${p.persona_id}-role`}>
                  {t("meetingsCenter.card.participantRoleFmt", {
                    role: formatMeetingRoleLabel(p.role, t),
                  })}
                </span>
              </span>
            ))}
          </span>
        ) : null}
      </div>
    </Card>
  );
}

function ProposalRowCard({ proposal }: { proposal: MeetingProposalItem }) {
  const { t } = useTranslation();
  const meetingHref = buildMeetingDetailHref(proposal.meeting_id);
  const ds = proposal.downstream ?? {};
  const dsStatusLabel = ds.status ? statusLabel(ds.status, t) : "";

  return (
    <Card className="p-4 space-y-2" data-testid={`meeting-proposal-row-${proposal.proposal_id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-semibold">{proposal.proposal_id}</span>
          {proposal.kind ? <Badge variant="outline">{proposal.kind}</Badge> : null}
          {ds.status ? (
            <Badge variant="secondary">
              <span>{dsStatusLabel}</span>
              {dsStatusLabel !== ds.status ? (
                <>
                  {" "}
                  <code className="ml-1 font-mono text-[10px] opacity-80">{ds.status}</code>
                </>
              ) : null}
            </Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {meetingHref && proposal.meeting_id ? (
            <Link
              to={meetingHref}
              className="font-mono underline text-primary"
              data-testid={`proposal-meeting-link-${proposal.proposal_id}`}
            >
              {t("meetingsCenter.proposals.meetingLink", { id: proposal.meeting_id })}
            </Link>
          ) : null}
          {ds.href ? (
            <Link
              to={ds.href}
              className="font-mono underline text-primary"
              data-testid={`proposal-downstream-link-${proposal.proposal_id}`}
            >
              {t("meetingsCenter.proposals.downstreamLink", {
                target: ds.target ?? t("meetingsCenter.proposals.downstreamTargetFallback"),
                idSuffix: ds.id ? ` (${ds.id})` : "",
              })}
            </Link>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          {t("meetingsCenter.detail.sponsor")}:{" "}
          <BffSubjectInline
            id={proposal.sponsor_persona_id}
            displayName={formatMeetingSystemPersonaName(
              proposal.sponsor_persona_id,
              proposal.sponsor_persona_display_name ?? proposal.persona_display_name,
              proposal.sponsor_persona_name_missing ?? proposal.persona_name_missing,
              t,
            )}
            nameMissing={proposal.sponsor_persona_name_missing ?? proposal.persona_name_missing}
            showSecondaryId={false}
            testIdPrefix={`proposal-sponsor-${proposal.proposal_id}`}
          />
        </span>
        {proposal.strategy_id || proposal.strategy_display_name ? (
          <span className="inline-flex items-center gap-1">
            {t("meetingsCenter.detail.strategy")}:{" "}
            <BffSubjectInline
              id={proposal.strategy_id}
              displayName={proposal.strategy_display_name}
              nameMissing={proposal.strategy_name_missing}
              testIdPrefix={`proposal-strategy-${proposal.proposal_id}`}
            />
          </span>
        ) : null}
        <span>
          {t("meetingsCenter.proposals.downstreamTargetLabel")}: <code className="text-foreground">{ds.target ?? "—"}</code>
        </span>
        {ds.id ? (
          <span>
            {t("meetingsCenter.proposals.downstreamIdLabel")}: <code className="text-foreground">{ds.id}</code>
          </span>
        ) : null}
      </div>
    </Card>
  );
}

export const MeetingsCenterPage = () => {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const rawTabParam = params.get("tab");
  const typeFilter = (params.get("type") ?? "").trim();
  const personaFilter = (params.get("persona_id") ?? params.get("persona") ?? "").trim();
  const includeFailed = params.get("include_failed") === "true";

  const access = useAgoraWriteAccess();
  const canAccessTicketRoute = canAccessMeetingTicketRoute({
    roles: access.roles,
    loading: access.loading,
  });
  const writeAllowed =
    !access.loading &&
    (access.interactionAllowed !== undefined ? access.interactionAllowed : access.writeAllowed);
  const writeDisabledReason = access.loading
    ? null
    : (access.interactionDisabledReason ?? access.writeDisabledReason ?? null);

  const [meetingsRead, setMeetingsRead] = useState<MeetingsRead<MeetingsListData> | null>(null);
  const [proposalsRead, setProposalsRead] = useState<MeetingsRead<MeetingProposalsData> | null>(null);
  const [catalogueRead, setCatalogueRead] = useState<MeetingsRead<MeetingCatalogueData> | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Convene form state
  const [conveneType, setConveneType] = useState<string>("MT-1");
  const [conveneTopic, setConveneTopic] = useState<string>("");
  const [conveneParticipants, setConveneParticipants] = useState<string>("");
  const [conveneAttributionId, setConveneAttributionId] = useState<string>("");
  const [conveneBusy, setConveneBusy] = useState(false);
  const [conveneReceipt, setConveneReceipt] = useState<ConveneMeetingReceipt | null>(null);
  const [conveneError, setConveneError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const filters = {
      ...(typeFilter ? { type: typeFilter } : {}),
      ...(personaFilter ? { personaId: personaFilter } : {}),
      includeFailed,
    };
    void Promise.all([
      getMeetings(filters),
      getMeetingProposals(personaFilter ? { personaId: personaFilter } : {}),
      getMeetingCatalogue(personaFilter ? { personaId: personaFilter } : {}),
    ]).then(([mRes, pRes, cRes]) => {
      if (!live) return;
      setMeetingsRead(mRes);
      setProposalsRead(pRes);
      setCatalogueRead(cRes);
    });
    return () => {
      live = false;
    };
  }, [typeFilter, personaFilter, includeFailed, refreshTick]);

  const setActiveTab = useCallback(
    (nextTab: string) => {
      const next = new URLSearchParams(params);
      next.set("tab", normalizeMeetingsTab(nextTab));
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const setTypeFilter = useCallback(
    (nextType: string) => {
      const next = new URLSearchParams(params);
      const clean = nextType.trim();
      if (clean) {
        next.set("type", clean);
      } else {
        next.delete("type");
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  // One Idempotency-Key per convene form content; a retry of the same content
  // reuses it so a lost reply cannot open the same meeting twice. Component state only.
  const conveneIdemRef = useRef<{ key: string; signature: string } | null>(null);

  const handleConvene = async (event: FormEvent) => {
    event.preventDefault();
    if (!writeAllowed) {
      setConveneError(writeDisabledReason ?? t("meetingsCenter.convene.writeDisabled"));
      return;
    }
    const topic = conveneTopic.trim();
    if (!topic) return;
    setConveneBusy(true);
    setConveneError(null);
    setConveneReceipt(null);
    try {
      const participants = conveneParticipants
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const signature = JSON.stringify([
        conveneType,
        topic,
        participants,
        conveneAttributionId.trim(),
      ]);
      if (!conveneIdemRef.current || conveneIdemRef.current.signature !== signature) {
        conveneIdemRef.current = { key: mintIdempotencyKey(), signature };
      }
      const res = await conveneMeeting(
        {
          meeting_type: conveneType,
          topic,
          ...(participants.length > 0 ? { participants } : {}),
          ...(conveneAttributionId.trim()
            ? { attribution_record_id: conveneAttributionId.trim() }
            : {}),
        },
        conveneIdemRef.current.key,
      );
      if (res.state === "ok") {
        conveneIdemRef.current = null;
        setConveneReceipt(res.data);
        setConveneTopic("");
        setRefreshTick((n) => n + 1);
      } else {
        setConveneError(
          res.reason === "owner_write_outcome_unknown"
            ? t("meetingsCenter.convene.outcomeUnknown")
            : res.reason,
        );
      }
    } finally {
      setConveneBusy(false);
    }
  };

  const visibleMeetings = useMemo(() => {
    if (meetingsRead?.state !== "ok") return [];
    const base = includeFailed
      ? meetingsRead.data.items
      : meetingsRead.data.items.filter((m) => !isFailedMeeting(m));
    return base.filter((m) => matchesMeetingTypeFilter(m, typeFilter));
  }, [meetingsRead, includeFailed, typeFilter]);

  const hiddenFailed = useMemo(
    () =>
      meetingsRead?.state === "ok"
        ? summarizeHiddenFailedMeetings(meetingsRead.data, typeFilter)
        : null,
    [meetingsRead, typeFilter],
  );

  const toggleIncludeFailed = useCallback(() => {
    const next = new URLSearchParams(params);
    if (includeFailed) next.delete("include_failed");
    else next.set("include_failed", "true");
    setParams(next, { replace: true });
  }, [params, setParams, includeFailed]);

  const upcomingItems = useMemo(
    () =>
      visibleMeetings.filter((m) => {
        if (isGatePanelMeeting(m)) {
          return !isGatePanelHistoryItem(m);
        }
        return !isTerminalMeetingStatus(m.status) || isFailedMeeting(m);
      }),
    [visibleMeetings],
  );

  const historyItems = useMemo(
    () =>
      visibleMeetings.filter((m) => {
        if (isGatePanelMeeting(m)) {
          return isGatePanelHistoryItem(m);
        }
        return isTerminalMeetingStatus(m.status) && !isFailedMeeting(m);
      }),
    [visibleMeetings],
  );

  const activeTab = useMemo(() => {
    if (
      rawTabParam === null &&
      meetingsRead?.state === "ok" &&
      upcomingItems.length === 0 &&
      historyItems.length > 0
    ) {
      return "history";
    }
    return normalizeMeetingsTab(rawTabParam);
  }, [rawTabParam, meetingsRead, upcomingItems.length, historyItems.length]);

  return (
    <section
      className="p-6 space-y-6"
      aria-label={t("meetingsCenter.title", { defaultValue: "Meetings Center" })}
      data-testid="meetings-center-page"
    >
      <header className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold text-foreground">
            {t("meetingsCenter.title", { defaultValue: "Meetings Center" })}
          </h1>
          <Badge variant="outline" data-testid="meetings-authority-badge">{t("meetingsCenter.authorityBadge")}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {t("meetingsCenter.subtitle", {
            defaultValue:
              "Deliberative persona meetings, case-file interpretation exchange, governed proposal routing, and M9 budget rules.",
          })}
        </p>
      </header>

      {/* Operator Convene Deliberative Meeting Card */}
      <Card className="p-4 space-y-3" data-testid="meetings-convene-card">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            {t("meetingsCenter.convene.title", { defaultValue: "Convene Deliberative Meeting" })}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t("meetingsCenter.convene.subtitle", {
              defaultValue:
                "Operators may convene a deliberative meeting with a topic. A meeting executes nothing; proposals route through existing gates.",
            })}
          </p>
        </div>
        <form onSubmit={handleConvene} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-3">
            <label
              htmlFor="convene-meeting-type"
              className="block text-xs text-muted-foreground mb-1"
            >
              {t("meetingsCenter.convene.typeLabel", { defaultValue: "Meeting Type" })}
            </label>
            <select
              id="convene-meeting-type"
              aria-label={t("meetingsCenter.convene.typeLabel")}
              data-testid="convene-meeting-type"
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              value={conveneType}
              onChange={(e) => setConveneType(e.target.value)}
            >
              {MEETING_TYPES.map((mt) => (
                <option key={mt} value={mt}>
                  {`${mt} ${t(`meetingsCenter.typeName.${mt}`)}`}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-4">
            <label
              htmlFor="convene-meeting-topic"
              className="block text-xs text-muted-foreground mb-1"
            >
              {t("meetingsCenter.convene.topicLabel", { defaultValue: "Topic / Agenda" })}
            </label>
            <Input
              id="convene-meeting-topic"
              data-testid="convene-meeting-topic"
              className="h-9 text-xs"
              placeholder={t("meetingsCenter.convene.topicPlaceholder", {
                defaultValue: "Describe the topic or hypothesis to deliberate…",
              })}
              value={conveneTopic}
              onChange={(e) => setConveneTopic(e.target.value)}
            />
          </div>
          <div className="md:col-span-3">
            <label
              htmlFor="convene-meeting-participants"
              className="block text-xs text-muted-foreground mb-1"
            >
              {t("meetingsCenter.convene.participantsLabel", {
                defaultValue: "Participants (optional comma-separated persona IDs)",
              })}
            </label>
            <Input
              id="convene-meeting-participants"
              data-testid="convene-meeting-participants"
              className="h-9 text-xs font-mono"
              placeholder="persona-alpha, persona-risk-officer"
              value={conveneParticipants}
              onChange={(e) => setConveneParticipants(e.target.value)}
            />
          </div>
          <div className="md:col-span-2 flex flex-col gap-1">
            {conveneType === "MT-4" ? (
              <Input
                aria-label={t("meetingsCenter.convene.attributionIdLabel")}
                data-testid="convene-meeting-attribution-id"
                className="h-8 text-xs font-mono mb-1"
                placeholder={t("meetingsCenter.convene.attributionIdPlaceholder")}
                value={conveneAttributionId}
                onChange={(e) => setConveneAttributionId(e.target.value)}
              />
            ) : null}
            <Button
              type="submit"
              size="sm"
              data-testid="convene-meeting-submit"
              disabled={!writeAllowed || conveneBusy || !conveneTopic.trim()}
              title={
                !writeAllowed
                  ? (writeDisabledReason ?? t("meetingsCenter.convene.writeDisabled"))
                  : !conveneTopic.trim()
                    ? t("meetingsCenter.convene.topicRequiredHint")
                    : undefined
              }
            >
              {conveneBusy
                ? t("meetingsCenter.convene.submitting", { defaultValue: "Convening…" })
                : t("meetingsCenter.convene.submit", { defaultValue: "Convene Meeting" })}
            </Button>
          </div>
        </form>
        {!writeAllowed && writeDisabledReason ? (
          <p className="text-xs text-muted-foreground" data-testid="meetings-write-disabled">
            {t("meetingsCenter.convene.writeDisabled", { defaultValue: "Convene disabled" })}:{" "}
            {writeDisabledReason}
          </p>
        ) : null}
        {conveneReceipt ? (
          <div
            className="rounded border border-border bg-muted/30 p-3 text-xs space-y-1"
            data-testid="convene-meeting-receipt"
          >
            <div className="font-semibold text-foreground">
              {t("meetingsCenter.convene.receiptTitle", { defaultValue: "Meeting Convened" })}:{" "}
              {(() => {
                const receiptHref = buildMeetingDetailHref(conveneReceipt.meeting_id);
                return receiptHref ? (
                  <Link
                    to={receiptHref}
                    className="font-mono underline text-primary"
                  >
                    {conveneReceipt.meeting_id}
                  </Link>
                ) : (
                  <span className="font-mono">{conveneReceipt.meeting_id}</span>
                );
              })()}{" "}
              ({conveneReceipt.status})
            </div>
          </div>
        ) : null}
        {conveneError ? (
          <div
            role="alert"
            data-testid="convene-meeting-error"
            className="rounded border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive"
          >
            {conveneError}
          </div>
        ) : null}
      </Card>

      {hiddenFailed !== null && (hiddenFailed.count > 0 || includeFailed) ? (
        <Card
          className="flex flex-wrap items-center justify-between gap-2 border-border/70 bg-muted/20 p-3 text-sm"
          data-testid="meetings-failed-banner"
        >
          <span data-testid="meetings-failed-text">
            {includeFailed
              ? t("meetingsCenter.showingFailed")
              : t(
                  hiddenFailed.isPartial
                    ? "meetingsCenter.hiddenFailedAtLeastWithCount"
                    : "meetingsCenter.hiddenFailedWithCount",
                  { count: hiddenFailed.count },
                )}
          </span>
          <Button
            type="button"
            size="sm"
            variant={includeFailed ? "default" : "outline"}
            aria-pressed={includeFailed}
            data-testid="meetings-toggle-failed"
            onClick={toggleIncludeFailed}
          >
            {includeFailed
              ? t("meetingsCenter.hideFailed")
              : t(
                  hiddenFailed.isPartial
                    ? "meetingsCenter.showFailedAtLeastWithCount"
                    : "meetingsCenter.showFailedWithCount",
                  { count: hiddenFailed.count },
                )}
          </Button>
        </Card>
      ) : null}

      {/* Meeting Type Filter (six deliberative types + persona review panels) */}
      <div
        role="group"
        aria-label={t("meetingsCenter.filter.typeLabel")}
        data-testid="meetings-type-filter"
        className="flex flex-wrap items-center gap-1.5"
      >
        <span className="text-xs font-medium text-muted-foreground mr-1">
          {t("meetingsCenter.filter.typeLabel")}:
        </span>
        <Button
          type="button"
          size="sm"
          variant={typeFilter === "" ? "default" : "outline"}
          aria-pressed={typeFilter === ""}
          data-testid="meetings-type-filter-all"
          className="h-7 px-2.5 text-xs"
          onClick={() => setTypeFilter("")}
        >
          {t("meetingsCenter.filter.allTypes")}
        </Button>
        {FILTERABLE_MEETING_TYPES.map((typeId) => {
          const isGate = typeId === "gate_panel";
          const selected = isGate
            ? isGatePanelTypeFilter(typeFilter)
            : typeFilter.toUpperCase() === typeId;
          const label = isGate
            ? t("meetingsCenter.typeName.gate_panel")
            : `${typeId} ${t(`meetingsCenter.typeName.${typeId}`)}`;
          return (
            <Button
              key={typeId}
              type="button"
              size="sm"
              variant={selected ? "default" : "outline"}
              aria-pressed={selected}
              data-testid={`meetings-type-filter-${typeId}`}
              className="h-7 px-2.5 text-xs"
              onClick={() => setTypeFilter(typeId)}
            >
              {label}
            </Button>
          );
        })}
      </div>

      {/* Four canonical tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="flex h-auto flex-wrap justify-start" data-testid="meetings-center-tabs">
          {CENTER.tabs.map((tab) => (
            <TabsTrigger
              key={tab.id}
              value={tab.id}
              data-testid={`meetings-tab-${tab.id}`}
            >
              {t(tab.labelKey)}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Tab 1: Upcoming / Open */}
        <TabsContent value="upcoming" className="m-0 space-y-3" data-testid="meetings-panel-upcoming">
          {meetingsRead === null ? (
            <p className="text-sm text-muted-foreground" data-testid="meetings-loading">
              {t("common.loading", { defaultValue: "Loading…" })}
            </p>
          ) : meetingsRead.state !== "ok" ? (
            <UnavailableSurface
              reason={meetingsRead.reason}
              owner={meetingsRead.owner}
              testId="meetings-unavailable"
            />
          ) : upcomingItems.length === 0 ? (
            <Card className="p-6 text-sm text-muted-foreground" data-testid="meetings-upcoming-empty">
              {t("meetingsCenter.empty.upcoming", {
                defaultValue: "No open or upcoming deliberative meetings.",
              })}
            </Card>
          ) : (
            <div className="space-y-2" data-testid="meetings-upcoming-list">
              {upcomingItems.map((m, idx) => (
                <MeetingRowCard
                  key={m.meeting_id || `meeting-${idx}`}
                  meeting={m}
                  testId={`meeting-row-${m.meeting_id}`}
                  canAccessTicketRoute={canAccessTicketRoute}
                  accessLoading={access.loading}
                />
              ))}
            </div>
          )}
        </TabsContent>

        {/* Tab 2: History */}
        <TabsContent value="history" className="m-0 space-y-3" data-testid="meetings-panel-history">
          {meetingsRead === null ? (
            <p className="text-sm text-muted-foreground" data-testid="meetings-history-loading">
              {t("common.loading", { defaultValue: "Loading…" })}
            </p>
          ) : meetingsRead.state !== "ok" ? (
            <UnavailableSurface
              reason={meetingsRead.reason}
              owner={meetingsRead.owner}
              testId="meetings-unavailable"
            />
          ) : historyItems.length === 0 ? (
            <Card className="p-6 text-sm text-muted-foreground" data-testid="meetings-history-empty">
              {t("meetingsCenter.empty.history", {
                defaultValue: "No closed meetings recorded yet.",
              })}
            </Card>
          ) : (
            <div className="space-y-2" data-testid="meetings-history-list">
              {historyItems.map((m, idx) => (
                <MeetingRowCard
                  key={m.meeting_id || `meeting-history-${idx}`}
                  meeting={m}
                  testId={`meeting-history-row-${m.meeting_id}`}
                  canAccessTicketRoute={canAccessTicketRoute}
                  accessLoading={access.loading}
                />
              ))}
            </div>
          )}
        </TabsContent>

        {/* Tab 3: Proposals */}
        <TabsContent value="proposals" className="m-0 space-y-3" data-testid="meetings-panel-proposals">
          {proposalsRead === null ? (
            <p className="text-sm text-muted-foreground" data-testid="meetings-proposals-loading">
              {t("common.loading", { defaultValue: "Loading…" })}
            </p>
          ) : proposalsRead.state !== "ok" ? (
            <UnavailableSurface
              reason={proposalsRead.reason}
              owner={proposalsRead.owner}
              testId="meetings-proposals-unavailable"
            />
          ) : proposalsRead.data.items.length === 0 ? (
            <Card className="p-6 text-sm text-muted-foreground" data-testid="meetings-proposals-empty">
              {t("meetingsCenter.empty.proposals", {
                defaultValue: "No meeting proposals recorded yet.",
              })}
            </Card>
          ) : (
            <div className="space-y-2" data-testid="meetings-proposals-list">
              {proposalsRead.data.items.map((p) => (
                <ProposalRowCard key={p.proposal_id} proposal={p} />
              ))}
            </div>
          )}
        </TabsContent>

        {/* Tab 4: Rules & Budget (Catalogue, Schedule, Refusals) */}
        <TabsContent value="rules" className="m-0 space-y-4" data-testid="meetings-panel-rules">
          {catalogueRead === null ? (
            <p className="text-sm text-muted-foreground" data-testid="meetings-catalogue-loading">
              {t("common.loading", { defaultValue: "Loading…" })}
            </p>
          ) : catalogueRead.state !== "ok" ? (
            <UnavailableSurface
              reason={catalogueRead.reason}
              owner={catalogueRead.owner}
              testId="meetings-catalogue-unavailable"
            />
          ) : catalogueRead.data.types.length === 0 &&
            catalogueRead.data.schedule.length === 0 &&
            catalogueRead.data.refusals.length === 0 ? (
            <Card className="p-6 text-sm text-muted-foreground" data-testid="meetings-catalogue-empty">
              {t("meetingsCenter.empty.catalogue", {
                defaultValue: "No meeting rules, schedules, or refusals recorded yet.",
              })}
            </Card>
          ) : (
            <div className="space-y-4" data-testid="meetings-catalogue-view">
              {/* Catalogue types & M9 budget caps */}
              <Card className="p-4 space-y-3" data-testid="meetings-catalogue-types">
                <h3 className="text-sm font-semibold">
                  {t("meetingsCenter.rules.typesTitle")}
                </h3>
                {catalogueRead.data.types.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("meetingsCenter.rules.typesEmpty")}</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {catalogueRead.data.types.map((mt) => (
                      <div
                        key={mt.meeting_type}
                        data-testid={`catalogue-type-${mt.meeting_type}`}
                        className="rounded border border-border p-3 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-sm">{mt.meeting_type}</span>
                          <Badge variant={mt.enabled ? "default" : "outline"}>
                            {mt.enabled ? t("meetingsCenter.rules.enabled") : t("meetingsCenter.rules.disabled")}
                          </Badge>
                        </div>
                        <div>
                          {t("meetingsCenter.rules.cadenceLabel")}: <code>{mt.cadence ?? "—"}</code> · {t("meetingsCenter.rules.rosterLabel")}:{" "}
                          <code>{formatMeetingRosterRule(mt.roster_rule)}</code>
                        </div>
                        {mt.budget ? (
                          <div className="text-muted-foreground font-mono">
                            {t("meetingsCenter.rules.budgetSummary", {
                              maxParticipants: mt.budget.max_participants ?? 5,
                              maxRounds: mt.budget.max_rounds ?? 2,
                              weeklyLimit: mt.budget.weekly_limit ?? 3,
                            })}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Schedule & weekly count */}
              <Card className="p-4 space-y-3" data-testid="meetings-catalogue-schedule">
                <h3 className="text-sm font-semibold">{t("meetingsCenter.rules.scheduleTitle")}</h3>
                {catalogueRead.data.schedule.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("meetingsCenter.rules.scheduleEmpty")}</p>
                ) : (
                  <ul className="space-y-1 text-xs font-mono">
                    {catalogueRead.data.schedule.map((s, idx) => (
                      <li
                        key={`${s.persona_id}-${s.meeting_type}-${idx}`}
                        data-testid={`catalogue-schedule-${s.persona_id}-${s.meeting_type}`}
                      >
                        <BffSubjectInline
                          id={s.persona_id}
                          displayName={formatMeetingSystemPersonaName(
                            s.persona_id,
                            s.persona_display_name,
                            s.persona_name_missing,
                            t,
                          )}
                          nameMissing={s.persona_name_missing}
                          showSecondaryId={false}
                          testIdPrefix={`catalogue-schedule-persona-${s.persona_id}-${s.meeting_type}`}
                        />{" "}
                        · {s.meeting_type} · {t("meetingsCenter.rules.lastRunLabel")}: {s.last_run_at ?? "—"} · {t("meetingsCenter.rules.nextDueLabel")}:{" "}
                        {s.next_due_at ?? "—"}
                        {s.weekly_count !== undefined
                          ? ` · ${t("meetingsCenter.rules.weeklyCountFmt", { count: s.weekly_count, limit: s.weekly_limit ?? 3 })}`
                          : ""}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              {/* Recorded Refusals */}
              <Card className="p-4 space-y-3" data-testid="meetings-catalogue-refusals">
                <h3 className="text-sm font-semibold">{t("meetingsCenter.rules.refusalsTitle")}</h3>
                {catalogueRead.data.refusals.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("meetingsCenter.rules.refusalsEmpty")}</p>
                ) : (
                  <ul className="space-y-1 text-xs font-mono">
                    {catalogueRead.data.refusals.map((r, idx) => {
                      const refusalReason = reasonCodeDisplay(r.reason, t);
                      return (
                        <li
                          key={`${r.persona_id ?? "cross"}-${r.meeting_type}-${idx}`}
                          data-testid={`catalogue-refusal-${r.meeting_type}-${idx}`}
                        >
                          {r.persona_id || r.persona_display_name ? (
                            <BffSubjectInline
                              id={r.persona_id}
                              displayName={formatMeetingSystemPersonaName(
                                r.persona_id,
                                r.persona_display_name,
                                r.persona_name_missing,
                                t,
                              )}
                              nameMissing={r.persona_name_missing}
                              showSecondaryId={false}
                              testIdPrefix={`catalogue-refusal-persona-${r.meeting_type}-${idx}`}
                            />
                          ) : (
                            t("meetingsCenter.rules.crossPersona")
                          )}{" "}
                          · {r.meeting_type} · {t("meetingsCenter.rules.reasonLabel")}:{" "}
                          <span className="text-destructive font-semibold font-sans">{refusalReason.text}</span>
                          {refusalReason.code && refusalReason.code !== refusalReason.text ? (
                            <>
                              {" "}
                              <code className="font-mono text-muted-foreground">({refusalReason.code})</code>
                            </>
                          ) : null}{" "}
                          · {t("meetingsCenter.rules.atLabel")}: {r.at ?? "—"}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
};
