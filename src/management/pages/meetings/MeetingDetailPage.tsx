// Management Meeting Detail Page (FE-MANAGEMENT-MEETINGS-20261115, SD_PERSONA_MEETINGS_2026-11-15 §11.3 & §12.9).
import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAgoraWriteAccess } from "@/agora/useAgoraWriteAccess";
import { detectMode, getMockResolver } from "@/lib/bff-v1/client";
import { readBffEnv } from "@/lib/bff-v1/runtimeEnv";
import {
  meetingReviewOutcomeDisplay,
  reasonCodeDisplay,
  resolveBffSubjectDisplay,
  statusLabel,
} from "@/lib/enumLabels";
import {
  MEETING_OPERATOR_REVIEW_NOTE_MAX_CHARS,
  buildFollowUpConveneInput,
  conveneMeeting,
  countMeetingReviewNoteChars,
  getMeetingDetail,
  normalizeOperatorReview,
  registerMeetingQueryClient,
  resolveMeetingReviewCause,
  reviewMeeting,
  stripPrivateMemory,
  type ConveneMeetingReceipt,
  type MeetingCaseFileItem,
  type MeetingDetail,
  type MeetingPreReadInterpretation,
  type MeetingsRead,
} from "@/lib/bff-v1/meetings";
import {
  AdoptedActionsSection,
  ParticipantCapabilities,
  PriorActionsSection,
} from "./MeetingActionCards";
import { CaseFileViewPanel } from "@/management/components/case-file/CaseFileViewPanel";
import {
  asGatePanelConclusion,
  buildMeetingPersonaNameMap,
  buildMeetingSummaryPersonaNameMap,
  canAccessMeetingTicketRoute,
  collectGatePanelReviewers,
  formatMeetingOutcomeDisplay,
  formatMeetingSpeakerLabel,
  formatMeetingWaitDeadline,
  formatMeetingWaitQuestion,
  meetingEffectiveStatus,
  meetingSpeakerRoles,
  formatGatePanelConclusionText,
  formatGatePanelDecisionLabel,
  formatGatePanelRecommendationLabel,
  formatGatePanelTitle,
  isFailedMeeting,
  isGatePanelMeeting,
  isWaitingForEvidenceMeeting,
  knownMeetingRound,
  meetingExecutionStatus,
  meetingLastError,
  meetingTopicText,
  replaceMeetingPersonaIds,
  resolveMeetingPersonaSubject,
  resolveMeetingWaitAssignee,
  resolveMeetingWaitNavigation,
} from "./meetingDisplay";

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
        className={resolved.hasDisplayName ? "font-sans font-semibold text-foreground" : "font-mono font-semibold text-foreground"}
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

function extractPreReadList(
  preRead: MeetingDetail["pre_read"],
): MeetingPreReadInterpretation[] {
  if (!preRead) return [];
  if (Array.isArray(preRead)) return preRead;
  if (typeof preRead === "object") {
    if (Array.isArray(preRead.interpretations)) return preRead.interpretations;
    if (Array.isArray(preRead.items)) return preRead.items;
  }
  return [];
}

function formatAgenda(agenda: MeetingDetail["agenda"]): string[] {
  if (!agenda) return [];
  if (Array.isArray(agenda)) {
    return agenda.map((item) => (typeof item === "string" ? item : JSON.stringify(item)));
  }
  if (typeof agenda === "string" && agenda.trim()) return [agenda.trim()];
  return [];
}

function caseItemContent(item: MeetingCaseFileItem): string | undefined {
  if (item.status === "unavailable") return undefined;
  const ref = item.source_id || item.item_id;
  return [item.excerpt, item.raw_text].find((value) => {
    const text = value?.trim();
    return text && text !== item.item_id && text !== ref &&
      !(item.kind === "evidence_ref" && text.startsWith(`Evidence ${ref} for `));
  });
}

function caseCitationIndex(items: MeetingCaseFileItem[], ref: string): number {
  const exact = items.findIndex((item) => item.item_id === ref);
  if (exact >= 0) return exact;
  const sourced = items.filter((item) => item.source_id === ref);
  return sourced.length === 1 ? items.indexOf(sourced[0]) : -1;
}

export const MeetingDetailPage = () => {
  const { id = "" } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const focusedActionId = searchParams.get("action")?.trim() || undefined;
  const { t, i18n } = useTranslation();
  const access = useAgoraWriteAccess();
  registerMeetingQueryClient(useContext(QueryClientContext));
  const [read, setRead] = useState<MeetingsRead<MeetingDetail> | null>(null);
  const [showReveal, setShowReveal] = useState(false);
  const caseFileRef = useRef<HTMLDetailsElement>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [followUpBusy, setFollowUpBusy] = useState(false);
  const [followUpReceipt, setFollowUpReceipt] = useState<ConveneMeetingReceipt | null>(null);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const reviewIdemRef = useRef<{ key: string; signature: string } | null>(null);

  useEffect(() => {
    let live = true;
    setRead(null);
    setShowReveal(false);
    setReviewNote("");
    setReviewError(null);
    setFollowUpReceipt(null);
    setFollowUpError(null);
    reviewIdemRef.current = null;
    if (!id) {
      setRead({ state: "not_found", reason: "missing_meeting_id" });
      return;
    }
    void getMeetingDetail(id).then((res) => {
      if (live) setRead(res);
    });
    return () => {
      live = false;
    };
  }, [id]);

  if (read === null) {
    return (
      <section className="p-6" data-testid="meeting-detail-loading">
        <p className="text-sm text-muted-foreground">
          {t("common.loading", { defaultValue: "Loading…" })}
        </p>
      </section>
    );
  }

  if (read.state === "not_found") {
    const notFoundReason = reasonCodeDisplay(read.reason, t);
    return (
      <section className="p-6 space-y-4" data-testid="meeting-detail-not-found">
        <Card className="p-6 space-y-3">
          <h1 className="text-lg font-semibold text-foreground">
            {t("meetingsCenter.detail.notFound", {
              id,
              defaultValue: `Meeting ${id} was not found.`,
            })}
          </h1>
          <p className="text-sm text-muted-foreground font-mono">
            reason: <span className="font-sans text-foreground">{notFoundReason.text}</span>
            {notFoundReason.code && notFoundReason.code !== notFoundReason.text ? (
              <>
                {" "}
                <code>{notFoundReason.code}</code>
              </>
            ) : null}
          </p>
          <div>
            <Button asChild size="sm" variant="outline">
              <Link to="/management/meetings">
                {t("meetingsCenter.detail.backToCenter", {
                  defaultValue: "Back to Meetings Center",
                })}
              </Link>
            </Button>
          </div>
        </Card>
      </section>
    );
  }

  if (read.state === "unavailable") {
    const unavailableReason = reasonCodeDisplay(read.reason, t);
    return (
      <section className="p-6 space-y-4" data-testid="meeting-detail-unavailable" role="status">
        <Card className="border-dashed p-6 space-y-2">
          <h1 className="text-lg font-semibold text-foreground">
            {t("meetingsCenter.unavailable", {
              defaultValue: "Consultation meetings surface is unavailable",
            })}
          </h1>
          <p className="text-sm font-mono text-muted-foreground">
            reason: <span className="font-sans text-foreground">{unavailableReason.text}</span>
            {unavailableReason.code && unavailableReason.code !== unavailableReason.text ? (
              <>
                {" "}
                <code>{unavailableReason.code}</code>
              </>
            ) : null}
            {read.owner ? (
              <>
                {" · "}owner: <code>{read.owner}</code>
              </>
            ) : null}
          </p>
          <div>
            <Button asChild size="sm" variant="outline">
              <Link to="/management/meetings">
                {t("meetingsCenter.detail.backToCenter", {
                  defaultValue: "Back to Meetings Center",
                })}
              </Link>
            </Button>
          </div>
        </Card>
      </section>
    );
  }

  const m = stripPrivateMemory(read.data);
  const personaNameMap = buildMeetingPersonaNameMap(m, t);
  const renderPersonaText = (value?: string | null) =>
    replaceMeetingPersonaIds(value, personaNameMap);
  const isGatePanel = isGatePanelMeeting(m);
  const gateReviewers = isGatePanel ? collectGatePanelReviewers(m, t) : [];
  const gateMemos =
    m.memos && m.memos.length > 0 ? m.memos : m.memo ? [m.memo] : [];
  const typeLabel = isGatePanel
    ? t("meetingsCenter.typeName.gate_panel")
    : t(`meetingsCenter.typeName.${m.meeting_type}`, { defaultValue: m.meeting_type });
  const rawTopic = isGatePanel ? formatGatePanelTitle(m, t) : meetingTopicText(m, t);
  const topic = renderPersonaText(rawTopic);
  const agendaItems = formatAgenda(m.agenda).filter(
    (item) => item !== m.topic?.trim() && item !== rawTopic && item !== topic,
  );
  const preReadItems = extractPreReadList(m.pre_read).filter(
    (item) => item.text?.trim() || item.summary?.trim() || item.citations?.length,
  );
  const rounds = [...m.rounds].sort((a, b) =>
    (knownMeetingRound(a.round) ?? Infinity) - (knownMeetingRound(b.round) ?? Infinity));
  const speakerRoles = meetingSpeakerRoles(m);
  const participantRoles = [...new Set(m.participants.map((participant) => participant.role).filter(Boolean))];
  const labelForRole = (role?: string) => t(`meetingsCenter.detail.roles.${role ?? "participant"}`, {
    defaultValue: t("meetingsCenter.detail.roles.participant"),
  });
  const speakerLabel = (label: string, role?: string) => formatMeetingSpeakerLabel(label, role, speakerRoles, t);
  const labelForStance = (stance: string) =>
    t(`meetingsCenter.detail.stances.${stance.trim().toLowerCase()}`, { defaultValue: stance });
  const openCaseFile = () => {
    if (caseFileRef.current) caseFileRef.current.open = true;
  };
  const formatDate = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? value
      : new Intl.DateTimeFormat(i18n.resolvedLanguage, {
          dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
        }).format(date) + " UTC";
  };
  const proposals =
    m.proposals && m.proposals.length > 0
      ? m.proposals
      : m.synthesis?.proposals ?? [];
  const labelReveal = m.label_reveal && typeof m.label_reveal === "object" ? m.label_reveal : null;
  const canRevealLabels = Boolean(m.anonymised_labels_revealed && labelReveal);
  const isReview =
    String(m.outcome ?? "").toUpperCase() === "REVIEW" ||
    String(m.status ?? "").toUpperCase() === "REVIEW" ||
    String(m.synthesis?.outcome ?? "").toUpperCase() === "REVIEW" ||
    Boolean(m.operator_review);
  const reviewCause =
    resolveMeetingReviewCause(m as unknown as Record<string, unknown>, m.synthesis) ?? "unknown";
  const isLegacyUnknownCause = !reviewCause || reviewCause.toLowerCase() === "unknown";
  const causeDisplay = reasonCodeDisplay(reviewCause, t);
  const blockingReasonDisplay = reasonCodeDisplay("synthesis_review_required", t);
  const operatorReview = normalizeOperatorReview(m.operator_review, reviewCause);
  const isReviewed = operatorReview?.status === "reviewed";
  const shownDate = m.completed_at ?? m.closed_at ?? m.created_at;
  const failed = isFailedMeeting(m);
  const waiting = isWaitingForEvidenceMeeting(m);
  const effectiveStatus = meetingEffectiveStatus(m);
  const historicalSources = failed || ["closed", "completed", "review"].includes(String(m.status).toLowerCase());
  const executionStatus = meetingExecutionStatus(m);
  const executionError = meetingLastError(m);
  const rawOutcome = m.synthesis?.outcome ?? m.outcome;
  const gateConclusion = isGatePanel ? asGatePanelConclusion(m.conclusion) : null;
  const tally = m.synthesis?.tally;
  const stanceCounts = Object.entries(tally?.by_stance ?? {}).filter(([, count]) => Number.isFinite(count));
  const referenceOnly = m.case_file_items.length > 0 && m.case_file_items.every((item) =>
    item.kind === "evidence_ref" && !caseItemContent(item),
  );
  // REVIEW = chair conclusion empty/unreadable, no proposal, awaiting operator
  // disposition (SD §5 M4); a recorded disposition replaces the waiting label.
  const reviewOutcome =
    !isGatePanel && isReview ? meetingReviewOutcomeDisplay(rawOutcome ?? "REVIEW", operatorReview, t) : null;
  const nonReviewOutcome =
    !isGatePanel && !reviewOutcome ? formatMeetingOutcomeDisplay(rawOutcome, t) : null;
  const outcomeText = isGatePanel
    ? formatGatePanelDecisionLabel(m, t)
    : reviewOutcome
      ? reviewOutcome.text
      : nonReviewOutcome?.text;
  const outcomeCode = reviewOutcome ? reviewOutcome.code : nonReviewOutcome?.code ?? null;
  const operatorWriteRoles = new Set([
    "operator",
    "approver",
    "admin",
    "ops",
    "platform_admin",
    "portfolio_manager",
  ]);
  const normalizedRoles = Array.isArray(access.roles)
    ? access.roles.map((r) => String(r).trim().toLowerCase()).filter(Boolean)
    : [];
  const hasExplicitOperatorRole = normalizedRoles.some((r) => operatorWriteRoles.has(r));
  const hasExplicitNonOperatorRole =
    normalizedRoles.length > 0 && !hasExplicitOperatorRole;
  const isUnmockedMockResolverSession =
    detectMode() !== "live" &&
    Boolean(getMockResolver()) &&
    Array.isArray(access.agoraCapabilities) &&
    readBffEnv()?.VITE_BFF_REAL_WRITES !== "false";
  const isReadOnlyViewer =
    m.anonymised_labels_revealed === false ||
    hasExplicitNonOperatorRole ||
    (!isUnmockedMockResolverSession &&
      !access.loading &&
      (access.writeAllowed === false ||
        (!hasExplicitOperatorRole && access.interactionAllowed === false)));
  const canWriteReview = (isUnmockedMockResolverSession || !access.loading) && !isReadOnlyViewer;
  const canAccessTicketRoute = canAccessMeetingTicketRoute({
    roles: access.roles,
    loading: access.loading,
    anonymisedLabelsRevealed: m.anonymised_labels_revealed,
    priorActionsState: m.prior_actions?.state,
  });
  const showRestrictedTicketNotice =
    !access.loading ||
    m.anonymised_labels_revealed === false ||
    m.prior_actions?.state === "forbidden";
  const waitState = waiting ? (m.wait_state ?? null) : null;
  const waitPersonaNames = waitState ? buildMeetingSummaryPersonaNameMap(m, t) : undefined;
  const waitAssignee = waitState
    ? resolveMeetingWaitAssignee(waitState.assignee, m, t, waitPersonaNames)
    : null;
  const waitQuestion = waitState
    ? formatMeetingWaitQuestion(waitState.question, m, t, waitPersonaNames)
    : null;
  const waitDeadline = waitState
    ? formatMeetingWaitDeadline(waitState.deadline_at, i18n.resolvedLanguage)
    : null;
  const waitNav = waitState
    ? resolveMeetingWaitNavigation(waitState, m, { canAccessTicketRoute })
    : null;
  const waitRound = knownMeetingRound(m.round);
  const effectiveFocusedActionId =
    focusedActionId ?? (waiting && waitState?.ticket_id ? waitState.ticket_id : undefined);
  const trimmedReviewNote = reviewNote.trim();
  const reviewNoteCharCount = countMeetingReviewNoteChars(trimmedReviewNote);
  const followUpCenterHref = `/management/meetings?tab=upcoming&type=${encodeURIComponent(
    m.meeting_type || "MT-1",
  )}${m.chair_persona_id ? `&persona_id=${encodeURIComponent(m.chair_persona_id)}` : ""}&source_meeting_id=${encodeURIComponent(m.meeting_id)}`;

  const handleReviewSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canWriteReview || isReviewed || reviewBusy) return;
    if (!trimmedReviewNote) {
      setReviewError("review_note_required");
      return;
    }
    if (reviewNoteCharCount > MEETING_OPERATOR_REVIEW_NOTE_MAX_CHARS) {
      setReviewError("review_note_too_long");
      return;
    }
    const sig = `${m.meeting_id}:${trimmedReviewNote}`;
    if (!reviewIdemRef.current || reviewIdemRef.current.signature !== sig) {
      reviewIdemRef.current = {
        signature: sig,
        key: `idem-review-${m.meeting_id}-${Date.now()}`,
      };
    }
    setReviewBusy(true);
    setReviewError(null);
    try {
      const res = await reviewMeeting(
        m.meeting_id,
        { note: trimmedReviewNote },
        reviewIdemRef.current.key,
      );
      if (res.state === "ok") {
        setRead(res);
        setReviewNote("");
      } else {
        setReviewError(res.reason);
      }
    } finally {
      setReviewBusy(false);
    }
  };

  const handleFollowUpConvene = async () => {
    if (!canWriteReview || followUpBusy) return;
    setFollowUpBusy(true);
    setFollowUpError(null);
    setFollowUpReceipt(null);
    try {
      const res = await conveneMeeting(buildFollowUpConveneInput(m));
      if (res.state === "ok") {
        setFollowUpReceipt(res.data);
      } else {
        setFollowUpError(res.reason);
      }
    } finally {
      setFollowUpBusy(false);
    }
  };

  return (
    <section
      className="p-6 space-y-6"
      aria-label={`Meeting ${m.meeting_id}`}
      data-testid="meeting-detail-page"
    >
      {/* Back navigation */}
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild size="sm" variant="outline">
          <Link to="/management/meetings">
            ← {t("meetingsCenter.detail.backToCenter", { defaultValue: "Back to Meetings Center" })}
          </Link>
        </Button>
        {isReview || focusedActionId ? (
          <Button asChild size="sm" variant="outline">
            <Link to="/management/human-inbox" data-testid="meeting-detail-back-to-inbox">
              {t("mgmt.inbox.backToInbox", { defaultValue: "Back to Human Inbox" })}
            </Link>
          </Button>
        ) : null}
      </div>

      <Card className="space-y-4 p-4 sm:p-6" data-testid="meeting-detail-header">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {topic && typeLabel ? <span className="text-muted-foreground">{typeLabel}</span> : null}
            <Badge variant={failed ? "destructive" : "outline"}>
              {failed ? t("meetingsCenter.executionFailed") : statusLabel(effectiveStatus, t)}
            </Badge>
            <span className="text-muted-foreground">{t("meetingsCenter.authorityBadge")}</span>
          </div>
          <h1 className="break-words text-xl font-semibold leading-snug sm:text-2xl">
            {topic || typeLabel || t("meetingsCenter.detail.recordTitle")}
          </h1>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>
              {t("meetingsCenter.detail.participantCount", { count: m.participants.length })}
              {participantRoles.length > 0 ? ` · ${participantRoles.map(labelForRole).join(" / ")}` : ""}
            </span>
            <span>{t("meetingsCenter.detail.recordedRounds", { count: rounds.length })}</span>
            {shownDate ? <time dateTime={shownDate}>{formatDate(shownDate)}</time> : null}
          </div>
        </div>
        <div className="space-y-2 rounded-md border-l-2 border-primary bg-muted/30 px-4 py-3" data-testid="meeting-detail-synthesis">
          <h2 className="text-sm font-semibold" data-testid="meeting-detail-outcome">
            {outcomeText || t("meetingsCenter.detail.synthesisTitle")}
            {outcomeCode ? (
              <>
                {" "}
                <code className="ml-1 font-mono text-[10px] font-normal text-muted-foreground" data-testid="meeting-detail-outcome-code">
                  {outcomeCode}
                </code>
              </>
            ) : null}
          </h2>
          {isGatePanel ? (
            <>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground" data-testid="meeting-detail-gate-conclusion">
                {formatGatePanelConclusionText(m, t)}
              </p>
              {gateConclusion?.vetoed_by ? (
                <p className="text-xs text-destructive" data-testid="meeting-detail-gate-vetoed-by">
                  {t("meetingsCenter.detail.gatePanel.vetoedByFmt", {
                    vetoedBy: Array.isArray(gateConclusion.vetoed_by)
                      ? gateConclusion.vetoed_by.map((entry) => renderPersonaText(entry)).join(", ")
                      : renderPersonaText(String(gateConclusion.vetoed_by)),
                  })}
                </p>
              ) : null}
              {Array.isArray(gateConclusion?.reasons) && gateConclusion.reasons.length > 0 ? (
                <p className="text-xs text-muted-foreground" data-testid="meeting-detail-gate-reasons">
                  {t("meetingsCenter.detail.gatePanel.reasonsLabel")}: {gateConclusion.reasons.map((entry) => renderPersonaText(entry)).join(" · ")}
                </p>
              ) : null}
            </>
          ) : (
            <>
              {failed && executionError ? (
                <p className="text-sm">{t("meetingsCenter.failureReason", { reason: reasonCodeDisplay(executionError, t).text })}</p>
              ) : null}
              {m.synthesis?.summary ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{renderPersonaText(m.synthesis.summary)}</p> : null}
              {!outcomeText && !m.synthesis?.summary && !failed ? (
                <p className="text-sm text-muted-foreground">{t("meetingsCenter.detail.noSynthesis")}</p>
              ) : null}
              {referenceOnly ? <p className="text-sm">{t("meetingsCenter.detail.referenceOnlyNote")}</p> : null}
              {stanceCounts.length > 0 || typeof tally?.support === "number" || typeof tally?.dissent === "number" ? (
                <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground" data-testid="meeting-synthesis-tally">
                  <span className="font-medium">{t("meetingsCenter.detail.stanceDistribution")}</span>
                  {stanceCounts.length > 0
                    ? stanceCounts.map(([stance, count]) => (
                        <span key={stance}>{renderPersonaText(labelForStance(stance))} {count}</span>
                      ))
                    : <>
                        {typeof tally?.support === "number" ? <span>{t("meetingsCenter.detail.legacySupport")} {tally.support}</span> : null}
                        {typeof tally?.dissent === "number" ? <span>{t("meetingsCenter.detail.legacyDissent")} {tally.dissent}</span> : null}
                      </>}
                </div>
              ) : null}
              {m.synthesis?.dissent_summary ? <p className="break-words text-sm">{renderPersonaText(m.synthesis.dissent_summary)}</p> : null}
            </>
          )}
        </div>
        <nav aria-label={t("meetingsCenter.detail.sections")} className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium text-primary">
          <a className="underline underline-offset-4" href="#meeting-discussion">
            {t(isGatePanel ? "meetingsCenter.detail.gatePanel.reviewersTitle" : "meetingsCenter.detail.roundsTitle")}
          </a>
          {waiting ? (
            <a className="underline underline-offset-4" href="#meeting-wait-state">
              {t("meetingsCenter.waitEvidence.title")}
            </a>
          ) : null}
          {isGatePanel || gateMemos.length > 0 ? (
            <a className="underline underline-offset-4" href="#meeting-memo">
              {t("meetingsCenter.detail.gatePanel.memoTitle")}
            </a>
          ) : null}
          <a className="underline underline-offset-4" href="#meeting-sources" onClick={openCaseFile}>
            {t(isGatePanel ? "meetingsCenter.detail.gatePanel.caseFileTitle" : "meetingsCenter.detail.caseFileTitle")}
          </a>
          {proposals.length > 0 ? (
            <a className="underline underline-offset-4" href="#meeting-proposals">{t("meetingsCenter.detail.proposalsTitle")}</a>
          ) : null}
        </nav>
      </Card>

      {/* 1a. Wait-for-evidence status & safe original ticket navigation */}
      {waiting ? (
        <Card
          id="meeting-wait-state"
          role="region"
          aria-label={t("meetingsCenter.waitEvidence.title")}
          data-testid="meeting-detail-wait-state"
          className="space-y-4 border-primary/40 p-4 sm:p-6 [overflow-wrap:anywhere]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">
              {t("meetingsCenter.waitEvidence.title")}
            </h2>
            {waitRound !== null ? (
              <Badge variant="outline" data-testid="meeting-detail-wait-round">
                {t("meetingsCenter.detail.roundLabel", { round: waitRound })}
              </Badge>
            ) : null}
          </div>
          <p
            className="text-sm leading-relaxed text-muted-foreground break-words"
            data-testid="meeting-detail-wait-relation"
          >
            {!waitState || !waitNav?.ticketId
              ? t("meetingsCenter.waitEvidence.relationNoTicket")
              : waitNav.relation === "prior_meeting"
                ? t("meetingsCenter.waitEvidence.relationPriorMeeting")
                : waitNav.relation === "current_meeting"
                  ? t("meetingsCenter.waitEvidence.relationCurrentMeeting")
                  : t("meetingsCenter.waitEvidence.relationUnknownOrigin")}
          </p>
          {waitState ? (
            <>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">
                    {t("meetingsCenter.waitEvidence.assigneeLabel")}
                  </dt>
                  <dd
                    className="mt-0.5 font-medium text-foreground break-words"
                    data-testid="meeting-detail-wait-assignee"
                  >
                    {waitAssignee?.text ?? t("meetingsCenter.waitEvidence.notProvided")}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">
                    {t("meetingsCenter.waitEvidence.deadlineLabel")}
                  </dt>
                  <dd
                    className="mt-0.5 font-medium text-foreground break-words"
                    data-testid="meeting-detail-wait-deadline"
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
                  <dt className="text-xs text-muted-foreground">
                    {t("meetingsCenter.waitEvidence.questionLabel")}
                  </dt>
                  <dd
                    className="mt-0.5 whitespace-pre-wrap break-words leading-relaxed text-foreground [overflow-wrap:anywhere]"
                    data-testid="meeting-detail-wait-question"
                  >
                    {waitQuestion?.text ?? t("meetingsCenter.waitEvidence.notProvided")}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {waitNav?.linkState === "available" && waitNav.ticketHref ? (
                  <Button asChild size="sm" variant="default">
                    <Link
                      to={waitNav.ticketHref}
                      data-testid="meeting-detail-wait-ticket-link"
                    >
                      {t("meetingsCenter.waitEvidence.openTicket")}
                    </Link>
                  </Button>
                ) : waitNav?.linkState === "restricted" ? (
                  showRestrictedTicketNotice ? (
                    <span
                      className="text-xs text-muted-foreground"
                      data-testid="meeting-detail-wait-ticket-restricted"
                    >
                      {t("meetingsCenter.waitEvidence.ticketRestricted")}
                    </span>
                  ) : null
                ) : (
                  <span
                    className="text-xs text-muted-foreground"
                    data-testid="meeting-detail-wait-ticket-missing"
                  >
                    {t("meetingsCenter.waitEvidence.ticketMissing")}
                  </span>
                )}
                {waitNav?.originMeetingHref ? (
                  <Button asChild size="sm" variant="outline">
                    <Link
                      to={waitNav.originMeetingHref}
                      data-testid="meeting-detail-wait-origin-meeting-link"
                    >
                      {t("meetingsCenter.waitEvidence.openOriginMeeting")}
                    </Link>
                  </Button>
                ) : null}
                {waitNav?.inPageActionAnchor ? (
                  <Button asChild size="sm" variant="outline">
                    <a
                      href={waitNav.inPageActionAnchor}
                      data-testid="meeting-detail-wait-jump-action"
                    >
                      {t("meetingsCenter.waitEvidence.jumpToAction")}
                    </a>
                  </Button>
                ) : null}
              </div>
              {m.anonymised_labels_revealed !== false ? (
                <details
                  className="rounded-md border border-border p-3 text-xs text-muted-foreground"
                  data-testid="meeting-detail-wait-technical"
                >
                  <summary className="cursor-pointer font-medium">
                    {t("meetingsCenter.waitEvidence.technicalSummary")}
                  </summary>
                  <dl className="mt-2 space-y-1 break-all font-mono">
                    <div>
                      <dt className="inline">ticket_id: </dt>
                      <dd className="inline">{waitState.ticket_id ?? "—"}</dd>
                    </div>
                    <div>
                      <dt className="inline">assignee: </dt>
                      <dd className="inline">{waitState.assignee ?? "—"}</dd>
                    </div>
                    <div>
                      <dt className="inline">deadline_at: </dt>
                      <dd className="inline">{waitState.deadline_at ?? "—"}</dd>
                    </div>
                    <div>
                      <dt className="inline">question: </dt>
                      <dd className="inline whitespace-pre-wrap">{waitState.question ?? "—"}</dd>
                    </div>
                  </dl>
                </details>
              ) : null}
            </>
          ) : (
            <p
              className="text-sm text-muted-foreground break-words"
              data-testid="meeting-detail-wait-unavailable"
            >
              {t("meetingsCenter.waitEvidence.detailsUnavailableDetail")}
            </p>
          )}
        </Card>
      ) : null}

      {/* 1b. Meeting Synthesis Review & Operator Disposition (FE-MEETING-REVIEW-DISPOSITION-20261121) */}
      {isReview ? (
        <Card
          id="meeting-review-disposition"
          data-testid="meeting-detail-review-disposition"
          className="p-5 space-y-4 border-primary/40"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-foreground">
                {t("meetingsCenter.detail.review.title", {
                  defaultValue: "Meeting Synthesis Review & Operator Disposition",
                })}
              </h2>
              <Badge
                variant={isReviewed ? "secondary" : "destructive"}
                data-testid="meeting-review-status-badge"
              >
                {isReviewed
                  ? t("meetingsCenter.detail.review.reviewedBadge", {
                      defaultValue: "Reviewed · Closed with No Proposal",
                    })
                  : t("meetingsCenter.detail.review.pendingBadge", {
                      defaultValue: "Pending Operator Review",
                    })}
              </Badge>
            </div>
          </div>

          {/* Explanation & Localized Blocking / Cause Reason */}
          <div
            className="rounded border border-border bg-muted/20 p-3.5 space-y-2 text-xs"
            data-testid="meeting-review-explanation"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div>
                <span className="font-semibold text-muted-foreground">
                  {t("meetingsCenter.detail.review.blockingReasonLabel", {
                    defaultValue: "Inbox Blocking Reason",
                  })}
                  :{" "}
                </span>
                <span className="text-foreground" data-testid="meeting-review-blocking-reason">
                  {blockingReasonDisplay.text}
                </span>{" "}
                <code className="font-mono text-[11px] text-muted-foreground">
                  (synthesis_review_required)
                </code>
              </div>
              <div>
                <span className="font-semibold text-muted-foreground">
                  {t("meetingsCenter.detail.review.causeLabel", {
                    defaultValue: "Review / Synthesis Cause",
                  })}
                  :{" "}
                </span>
                <span className="text-foreground" data-testid="meeting-review-cause">
                  {causeDisplay.text}
                </span>{" "}
                <code className="font-mono text-[11px] text-muted-foreground">
                  ({reviewCause})
                </code>
              </div>
            </div>
            <p className="text-sm text-foreground" data-testid="meeting-review-cause-explanation">
              {isLegacyUnknownCause
                ? t("meetingsCenter.detail.review.legacyUnknownCauseExplanation", {
                    defaultValue:
                      "This legacy meeting record did not store a detailed machine cause code (cause: unknown). The chair synthesis was recorded as REVIEW with zero proposals (0 proposals); inspect the actual deliberation rounds and shared case-file facts below to complete the review.",
                  })
                : t("meetingsCenter.detail.review.specificCauseExplanationFmt", {
                    cause: causeDisplay.text,
                    defaultValue: `Recorded synthesis review cause: ${causeDisplay.text}. This meeting closed in REVIEW with zero proposals (0 proposals); verify the deliberation transcript and shared case-file facts below.`,
                  })}
            </p>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-primary">
            <a className="underline underline-offset-4" href="#meeting-discussion">{t("meetingsCenter.detail.roundsTitle")}</a>
            <a className="underline underline-offset-4" href="#meeting-sources" onClick={openCaseFile}>{t("meetingsCenter.detail.caseFileTitle")}</a>
          </div>

          {/* Separate Path: Convene Follow-Up Meeting for More Research */}
          <div
            className="rounded border border-border bg-muted/10 p-3.5 space-y-2 text-xs"
            data-testid="meeting-review-followup-convene"
          >
            <h3 className="font-semibold text-foreground">
              {t("meetingsCenter.detail.review.followUpTitle", {
                defaultValue:
                  "Need More Research? Convene a Follow-Up Meeting with Source Context",
              })}
            </h3>
            <p className="text-muted-foreground">
              {t("meetingsCenter.detail.review.followUpBody", {
                defaultValue:
                  "If participants requested more research or you want a fresh deliberation, use the existing convene flow with this source meeting's context (type, chair/participants, and evidence refs). This path is separate from closing this review with no proposal and never runs automatically.",
              })}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button asChild size="sm" variant="outline">
                <Link
                  to={followUpCenterHref}
                  data-testid="meeting-review-convene-followup-link"
                >
                  {t("meetingsCenter.detail.review.followUpOpenCenter", {
                    defaultValue: "Open Convene Flow in Meetings Center",
                  })}
                </Link>
              </Button>
              {canWriteReview ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="meeting-review-convene-followup-button"
                  disabled={followUpBusy}
                  onClick={() => void handleFollowUpConvene()}
                >
                  {followUpBusy
                    ? t("meetingsCenter.detail.review.followUpConvening", {
                        defaultValue: "Convening Follow-Up Meeting…",
                      })
                    : t("meetingsCenter.detail.review.followUpConveneNow", {
                        defaultValue: "Convene Follow-Up Meeting with Source Context",
                      })}
                </Button>
              ) : null}
            </div>
            {followUpReceipt ? (
              <div
                className="rounded border border-border bg-muted/30 p-2 text-xs"
                data-testid="meeting-review-followup-receipt"
              >
                {t("meetingsCenter.detail.review.followUpReceiptFmt", {
                  id: followUpReceipt.meeting_id,
                  status: followUpReceipt.status,
                  defaultValue: `Follow-up research meeting convened: ${followUpReceipt.meeting_id} (${followUpReceipt.status})`,
                })}{" "}
                <Link
                  to={`/management/meetings/${encodeURIComponent(followUpReceipt.meeting_id)}`}
                  className="font-mono underline text-primary"
                >
                  {followUpReceipt.meeting_id}
                </Link>
              </div>
            ) : null}
            {followUpError ? (
              <div
                role="alert"
                data-testid="meeting-review-followup-error"
                className="rounded border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive"
              >
                {reasonCodeDisplay(followUpError, t).text}{" "}
                <code className="font-mono">({followUpError})</code>
              </div>
            ) : null}
          </div>

          {/* Persisted Operator Review OR Actionable Close-Review Form OR Read-Only Notice */}
          {isReviewed && operatorReview ? (
            <div
              className="rounded border border-primary/30 bg-primary/5 p-4 space-y-2 text-xs"
              data-testid="meeting-review-recorded"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-foreground">
                  {t("meetingsCenter.detail.review.recordedTitle", {
                    defaultValue: "Persisted Operator Review Disposition",
                  })}
                </h3>
                <Badge variant="secondary" data-testid="meeting-review-recorded-disposition">
                  {reviewOutcome?.dispositionText ??
                    reasonCodeDisplay(operatorReview.disposition ?? "closed_no_proposal", t).text}{" "}
                  <code className="ml-1 font-mono text-[10px]">
                    ({operatorReview.disposition ?? "closed_no_proposal"})
                  </code>
                </Badge>
              </div>
              <dl className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <div>
                  <dt className="text-muted-foreground">
                    {t("meetingsCenter.detail.review.recordedByLabel", {
                      defaultValue: "Reviewed By",
                    })}
                  </dt>
                  <dd
                    className="font-mono font-semibold text-foreground"
                    data-testid="meeting-review-recorded-by"
                  >
                    {operatorReview.reviewed_by ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t("meetingsCenter.detail.review.recordedAtLabel", {
                      defaultValue: "Reviewed At",
                    })}
                  </dt>
                  <dd
                    className="font-mono text-foreground"
                    data-testid="meeting-review-recorded-at"
                  >
                    {operatorReview.reviewed_at ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t("meetingsCenter.detail.review.causeLabel", {
                      defaultValue: "Review / Synthesis Cause",
                    })}
                  </dt>
                  <dd className="text-foreground" data-testid="meeting-review-recorded-cause">
                    {reasonCodeDisplay(operatorReview.cause ?? reviewCause, t).text}{" "}
                    <code className="font-mono text-[11px] text-muted-foreground">
                      ({operatorReview.cause ?? reviewCause})
                    </code>
                  </dd>
                </div>
              </dl>
              <div>
                <div className="text-muted-foreground">
                  {t("meetingsCenter.detail.review.recordedNoteLabel", {
                    defaultValue: "Review Note",
                  })}
                </div>
                <p
                  className="mt-1 rounded border border-border bg-background p-2.5 text-sm text-foreground whitespace-pre-wrap"
                  data-testid="meeting-review-recorded-note"
                >
                  {operatorReview.note ? renderPersonaText(operatorReview.note) : "—"}
                </p>
              </div>
              <p className="text-muted-foreground">
                {t("meetingsCenter.detail.review.recordedPreservedNote", {
                  defaultValue:
                    "This meeting has been removed from the pending Human Inbox queue; the original outcome (REVIEW), chair synthesis, transcript, and zero proposals remain intact.",
                })}
              </p>
            </div>
          ) : canWriteReview ? (
            <form
              onSubmit={(e) => void handleReviewSubmit(e)}
              className="rounded border border-border p-4 space-y-3"
              data-testid="meeting-review-form"
            >
              <div
                className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-1"
                data-testid="meeting-review-consequence"
              >
                <div className="font-semibold text-foreground">
                  {t("meetingsCenter.detail.review.consequenceTitle", {
                    defaultValue: "Consequence Before Submission",
                  })}
                </div>
                <p className="text-muted-foreground">
                  {t("meetingsCenter.detail.review.consequenceBodyFmt", {
                    id: m.meeting_id,
                    defaultValue: `Submitting records an operator review with disposition closed_no_proposal via the meeting review API and removes meeting_review:${m.meeting_id} from the pending Human Inbox queue. The original meeting outcome (REVIEW), chair synthesis, deliberation transcript, and zero proposals (0) remain intact.`,
                  })}
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="meeting-review-note-input" className="text-xs font-semibold">
                    {t("meetingsCenter.detail.review.noteLabel", {
                      defaultValue: "Operator Review Note",
                    })}
                  </Label>
                  <span className="text-[11px] font-mono text-muted-foreground">
                    {reviewNoteCharCount} / {MEETING_OPERATOR_REVIEW_NOTE_MAX_CHARS}
                  </span>
                </div>
                <Textarea
                  id="meeting-review-note-input"
                  data-testid="meeting-review-note-input"
                  rows={3}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  disabled={reviewBusy}
                  placeholder={t("meetingsCenter.detail.review.notePlaceholder", {
                    defaultValue:
                      "Record your review rationale and disposition note (e.g. two participants requested more research across two rounds; closing review with no proposal)…",
                  })}
                />
              </div>

              {reviewError ? (
                <div
                  role="alert"
                  data-testid="meeting-review-error"
                  className="rounded border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive"
                >
                  {t("meetingsCenter.detail.review.errorPrefixFmt", {
                    reason: reasonCodeDisplay(reviewError, t).text,
                    defaultValue: `Failed to save meeting review: ${reasonCodeDisplay(reviewError, t).text}`,
                  })}{" "}
                  <code className="font-mono">({reviewError})</code>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  data-testid="meeting-review-submit"
                  disabled={
                    reviewBusy ||
                    !trimmedReviewNote ||
                    reviewNoteCharCount > MEETING_OPERATOR_REVIEW_NOTE_MAX_CHARS
                  }
                >
                  {reviewBusy
                    ? t("meetingsCenter.detail.review.submittingButton", {
                        defaultValue: "Saving Review Disposition…",
                      })
                    : t("meetingsCenter.detail.review.submitButton", {
                        defaultValue: "Close Review with No Proposal",
                      })}
                </Button>
              </div>
            </form>
          ) : (
            <div
              className="rounded border border-dashed border-border p-3 text-xs text-muted-foreground"
              data-testid="meeting-review-read-only"
            >
              {t("meetingsCenter.detail.review.readOnlyNotice", {
                defaultValue:
                  "Read-only view: you may inspect the synthesis review reason, deliberation transcript, shared case-file facts, and review status without write controls.",
              })}
            </div>
          )}
        </Card>
      ) : null}

      {/* 2. MT-4 Attribution Record (above rounds when present, per design §12.9) */}
      {m.attribution_record ? (
        <Card className="p-4 space-y-2" data-testid="meeting-detail-attribution">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              {t("meetingsCenter.detail.attributionTitle", {
                defaultValue: "Outlier Performance Attribution Record (MT-4)",
              })}
            </h2>
            <Badge variant="outline" className="font-mono">
              {m.attribution_record.record_id}
            </Badge>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs font-mono">
            <div>
              Subject: {m.attribution_record.subject_kind ?? "—"}:{" "}
              {renderPersonaText(m.attribution_record.subject_id ?? m.attribution_record.agora_user_id) || "—"}
            </div>
            <div>Direction: {m.attribution_record.direction ?? "—"}</div>
            <div>Sample Size: {m.attribution_record.sample_size ?? "—"}</div>
            <div>
              Luck Interval:{" "}
              {Array.isArray(m.attribution_record.luck_interval)
                ? `[${m.attribution_record.luck_interval.join(", ")}]`
                : "—"}
            </div>
            {m.attribution_record.account_id ? (
              <div>Account: {m.attribution_record.account_id}</div>
            ) : null}
            {Array.isArray(m.attribution_record.broker_ids) &&
            m.attribution_record.broker_ids.length > 0 ? (
              <div>Brokers: {m.attribution_record.broker_ids.join(", ")}</div>
            ) : null}
          </div>
          {m.attribution_record.decomposition ? (
            <div className="text-xs font-mono text-muted-foreground pt-1">
              Decomposition:{" "}
              {Object.entries(m.attribution_record.decomposition)
                .map(([k, v]) => `${k}=${v}`)
                .join(" · ")}
            </div>
          ) : null}
        </Card>
      ) : null}

      {/* Previous decisions, then assignments and closing decisions from this meeting. */}
      {!isGatePanel ? (
        <Card className="min-w-0 space-y-4 p-4 sm:p-6" data-testid="meeting-detail-follow-through">
          <PriorActionsSection
            meeting={m}
            read={m.prior_actions}
            focusedActionId={effectiveFocusedActionId}
            personaNameMap={personaNameMap}
            canAccessTicketRoute={canAccessTicketRoute}
          />
          <AdoptedActionsSection
            meeting={m}
            actions={m.adopted_actions ?? []}
            noActionReason={m.no_action_reason}
            decisionKind={m.decision_kind}
            focusedActionId={effectiveFocusedActionId}
            personaNameMap={personaNameMap}
            canAccessTicketRoute={canAccessTicketRoute}
          />
          <ParticipantCapabilities
            meeting={m}
            items={m.participant_capabilities ?? []}
            revealed={m.anonymised_labels_revealed !== false}
            personaNameMap={personaNameMap}
          />
        </Card>
      ) : null}

      <Card id="meeting-discussion" className="space-y-4 p-4 sm:p-6" data-testid="meeting-detail-rounds">
        {isGatePanel ? (
          <div className="space-y-4" data-testid="meeting-detail-reviewers">
            <h2 className="text-lg font-semibold">
              {t("meetingsCenter.detail.gatePanel.reviewersTitle")}
            </h2>
            {gateReviewers.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="gate-panel-reviewers-empty">
                {t("meetingsCenter.detail.gatePanel.noReviewers")}
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border bg-muted/10">
                {gateReviewers.map((rev, index) => {
                  const rowId = rev.personaId || rev.key || String(index + 1);
                  return (
                    <li
                      key={`${rowId}-${index}`}
                      data-testid={`gate-panel-reviewer-${rowId}`}
                      className="min-w-0 space-y-2 p-3 sm:p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong
                            className="font-semibold text-foreground"
                            data-testid={`gate-panel-reviewer-name-${rowId}`}
                          >
                            {rev.displayName}
                          </strong>
                          {rev.nameMissing && rev.personaId && rev.displayName !== rev.personaId ? (
                            <code
                              className="font-mono text-xs text-muted-foreground"
                              data-testid={`gate-panel-reviewer-id-${rowId}`}
                            >
                              ({rev.personaId})
                            </code>
                          ) : null}
                          {rev.nameMissing ? (
                            <Badge
                              variant="outline"
                              className="text-[10px] py-0 px-1"
                              data-name-missing="true"
                              data-testid={`gate-panel-reviewer-name-missing-${rowId}`}
                            >
                              {t("common.nameMissing", { defaultValue: "Name missing" })}
                            </Badge>
                          ) : null}
                          <Badge
                            variant="outline"
                            data-testid={`gate-panel-reviewer-role-${rowId}`}
                          >
                            {rev.roleLabel}
                          </Badge>
                        </div>
                        <Badge
                          variant={
                            rev.recommendation === "approve" || rev.recommendation === "approved"
                              ? "secondary"
                              : "default"
                          }
                          data-testid={`gate-panel-reviewer-recommendation-${rowId}`}
                        >
                          {rev.recommendationLabel}
                        </Badge>
                      </div>
                      {rev.rationale ? (
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
                          {renderPersonaText(rev.rationale)}
                        </p>
                      ) : null}
                      {rev.claims.length > 0 ? (
                        <ul className="ml-4 list-disc space-y-1 text-sm text-foreground">
                          {rev.claims.map((cl, clIndex) => (
                            <li
                              key={clIndex}
                              data-testid={`gate-panel-reviewer-${rowId}-claim-${clIndex}`}
                            >
                              <span>{renderPersonaText(cl.claim)}</span>
                              {cl.cited_item_ids.length > 0 ? (
                                <span className="ml-2 font-mono text-xs text-muted-foreground">
                                  ({cl.cited_item_ids.join(", ")})
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {rev.citations.length > 0 && rev.claims.length === 0 ? (
                        <p className="text-xs font-mono text-muted-foreground">
                          {rev.citations.join(", ")}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">{t("meetingsCenter.detail.roundsTitle")}</h2>
              {canRevealLabels ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-pressed={showReveal}
                  data-testid="meeting-label-reveal-toggle"
                  onClick={() => setShowReveal((prev) => !prev)}
                >
                  {t(`meetingsCenter.detail.${showReveal ? "hideIdentities" : "showIdentities"}`)}
                </Button>
              ) : null}
            </div>
            {rounds.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("meetingsCenter.detail.noRounds")}</p>
            ) : (
              <ol className="space-y-5">
                {rounds.map((round, roundIndex) => (
                  <li key={`${round.round}-${roundIndex}`} data-testid={`meeting-round-${round.round}`} className="space-y-3 border-l-2 border-primary/30 pl-3 sm:pl-4">
                    <div>
                      <h3 className="font-semibold">
                        {knownMeetingRound(round.round) === null
                          ? t("meetingsCenter.detail.roundUnknown")
                          : t("meetingsCenter.detail.roundLabel", { round: round.round })}
                        {knownMeetingRound(round.round) !== null && round.round > 0 ? <>
                          {" · "}
                          {t(`meetingsCenter.detail.${round.round === 1 ? "independentRound" : round.round === 2 ? "responseRound" : "evidenceRound"}`)}
                        </> : null}
                      </h3>
                      {round.evidence_note ? <p className="break-words text-sm text-muted-foreground">{renderPersonaText(round.evidence_note)}</p> : null}
                    </div>
                    {round.positions.length === 0 ? <p className="text-sm text-muted-foreground">{t("meetingsCenter.detail.noPositions")}</p> : null}
                    <ul className="divide-y divide-border rounded-md border border-border bg-muted/10">
                      {round.positions.map((position, index) => {
                        const revealedId = canRevealLabels && showReveal
                          ? position.revealed_persona_id ?? labelReveal?.[position.label] ?? position.persona_id
                          : undefined;
                        const revealedSubject = revealedId
                          ? resolveMeetingPersonaSubject(
                              revealedId,
                              m,
                              t,
                              position.persona_display_name,
                              position.persona_name_missing,
                            )
                          : undefined;
                        const replies = round.round > 1
                          ? [
                              { label: "accepted", entries: position.accepted },
                              { label: "disputed", entries: position.disputed },
                            ]
                          : [];
                        return (
                          <li
                            key={`${position.label}-${index}`}
                            data-testid={`round-${round.round}-position-${position.label}`}
                            className="min-w-0 space-y-2 p-3 sm:p-4"
                          >
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                              <strong data-testid={`round-${round.round}-anon-label-${position.label}`}>
                                {speakerLabel(position.label, position.role)}
                              </strong>
                              {revealedId && revealedSubject ? (
                                <span data-testid={`round-${round.round}-revealed-${position.label}`} className="break-all text-muted-foreground">
                                  <BffSubjectInline
                                    id={revealedId}
                                    displayName={revealedSubject.displayName}
                                    nameMissing={revealedSubject.nameMissing}
                                    showSecondaryId={false}
                                  />
                                </span>
                              ) : null}
                              {round.round > 1 && typeof position.changed === "boolean" ? (
                                <Badge variant={position.changed ? "default" : "outline"}>
                                  {t(`meetingsCenter.detail.${position.changed ? "changedPosition" : "unchangedPosition"}`)}
                                </Badge>
                              ) : null}
                            </div>
                            {position.stance ? <p className="break-words text-sm font-medium">{renderPersonaText(labelForStance(position.stance))}</p> : null}
                            {position.rationale || position.summary ? (
                              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">{renderPersonaText(position.rationale || position.summary)}</p>
                            ) : null}
                            {replies.map(({ label, entries }) => {
                              const text = Array.isArray(entries)
                                ? entries.filter((entry) => typeof entry === "string" && entry.trim() && entry !== "baseline_case_facts")
                                : [];
                              return text.length > 0 ? (
                                <div key={label} className="text-sm">
                                  <span className="font-medium">{t(`meetingsCenter.detail.${label}`)}</span>
                                  <ul className="ml-4 list-disc break-words">
                                    {text.map((entry, entryIndex) => <li key={entryIndex}>{renderPersonaText(entry)}</li>)}
                                  </ul>
                                </div>
                              ) : null;
                            })}
                            {Array.isArray(position.citations) && position.citations.length > 0 ? (
                              <ul className="flex flex-wrap gap-2 text-xs">
                                {position.citations.map((citation, citationIndex) => {
                                  const itemIndex = caseCitationIndex(m.case_file_items, citation);
                                  return (
                                    <li key={citationIndex} className="min-w-0">
                                      {itemIndex >= 0 ? (
                                        <a href={`#meeting-case-item-${itemIndex}`} onClick={openCaseFile} className="text-primary underline underline-offset-4">
                                          {t("meetingsCenter.detail.citationLink", { number: itemIndex + 1 })}
                                        </a>
                                      ) : (
                                        <span className="break-all text-muted-foreground">{t("meetingsCenter.detail.unmatchedCitation", { citation })}</span>
                                      )}
                                    </li>
                                  );
                                })}
                              </ul>
                            ) : null}
                            {typeof position.confidence === "number" && Number.isFinite(position.confidence) ? (
                              <p className="text-xs text-muted-foreground">
                                {t("meetingsCenter.detail.confidence", {
                                  value: new Intl.NumberFormat(i18n.resolvedLanguage, { style: "percent" }).format(position.confidence),
                                })}
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ol>
            )}
            {canRevealLabels && showReveal && labelReveal ? (
              <details className="rounded-md border border-border p-3 text-xs">
                <summary className="cursor-pointer font-medium">{t("meetingsCenter.detail.operatorRevealTitle")}</summary>
                <ul className="mt-2 space-y-1 break-all font-mono" data-testid="meeting-label-reveal">
                  {Object.entries(labelReveal).map(([anonLabel, personaId]) => {
                    const revealSubject = resolveMeetingPersonaSubject(personaId, m, t);
                    return (
                      <li key={anonLabel} data-testid={`label-reveal-${anonLabel}`}>
                        {anonLabel} →{" "}
                        <BffSubjectInline
                          id={personaId}
                          displayName={revealSubject.displayName}
                          nameMissing={revealSubject.nameMissing}
                          showSecondaryId={false}
                          testIdPrefix={`label-reveal-persona-${anonLabel}`}
                        />
                      </li>
                    );
                  })}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </Card>

      {/* Gate Panel Memo Summary */}
      {isGatePanel || gateMemos.length > 0 ? (
        <Card id="meeting-memo" className="space-y-3 p-4 sm:p-6" data-testid="meeting-detail-memo">
          <h2 className="text-lg font-semibold">
            {t("meetingsCenter.detail.gatePanel.memoTitle")}
          </h2>
          {gateMemos.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="meeting-memo-empty">
              {t("meetingsCenter.detail.gatePanel.noMemo")}
            </p>
          ) : (
            <ul className="space-y-2">
              {gateMemos.map((memo) => (
                <li
                  key={memo.memo_id}
                  data-testid={`meeting-memo-${memo.memo_id}`}
                  className="rounded-md border border-border bg-muted/10 p-3 space-y-1.5 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <code
                      className="font-mono font-semibold text-foreground"
                      data-testid="meeting-memo-id"
                    >
                      {memo.memo_id}
                    </code>
                    {memo.status ? (
                      <Badge variant="outline">{statusLabel(memo.status, t)}</Badge>
                    ) : null}
                    {memo.recommendation ? (
                      <Badge
                        variant="secondary"
                        data-testid={`meeting-memo-recommendation-${memo.memo_id}`}
                      >
                        {formatGatePanelRecommendationLabel(memo.recommendation, t)}
                      </Badge>
                    ) : null}
                  </div>
                  {memo.summary ? (
                    <p
                      className="whitespace-pre-wrap break-words text-sm text-foreground"
                      data-testid="meeting-memo-summary"
                    >
                      {renderPersonaText(memo.summary)}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {/* 8. Proposals with Live Downstream Links */}
      {!isGatePanel || proposals.length > 0 ? (
        <Card id="meeting-proposals" className="p-4 space-y-2" data-testid="meeting-detail-proposals">
          <h2 className="text-sm font-semibold">
            {t("meetingsCenter.detail.proposalsTitle", {
              defaultValue: "Proposals & Live Downstream Status",
            })}
          </h2>
          {proposals.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("meetingsCenter.detail.noProposals")}</p>
          ) : (
            <ul className="space-y-2">
              {proposals.map((p) => (
                <li
                  key={p.proposal_id}
                  data-testid={`detail-proposal-${p.proposal_id}`}
                  className="rounded border border-border p-3 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold">{p.proposal_id}</span>
                    {p.kind ? <Badge variant="outline">{p.kind}</Badge> : null}
                    <span className="inline-flex items-center gap-1">
                      {t("meetingsCenter.detail.sponsor")}{" "}
                      {(() => {
                        const sponsorSubject = resolveMeetingPersonaSubject(
                          p.sponsor_persona_id,
                          m,
                          t,
                          p.sponsor_persona_display_name ?? p.persona_display_name,
                          p.sponsor_persona_name_missing ?? p.persona_name_missing,
                        );
                        return (
                          <BffSubjectInline
                            id={p.sponsor_persona_id}
                            displayName={sponsorSubject.displayName}
                            nameMissing={sponsorSubject.nameMissing}
                            showSecondaryId={false}
                            testIdPrefix={`detail-proposal-sponsor-${p.proposal_id}`}
                          />
                        );
                      })()}
                    </span>
                    {p.strategy_id || p.strategy_display_name ? (
                      <span className="inline-flex items-center gap-1">
                        {t("meetingsCenter.detail.strategy")}{" "}
                        <BffSubjectInline
                          id={p.strategy_id}
                          displayName={p.strategy_display_name}
                          nameMissing={p.strategy_name_missing}
                          testIdPrefix={`detail-proposal-strategy-${p.proposal_id}`}
                        />
                      </span>
                    ) : null}
                    {p.downstream?.status ? (() => {
                      const dsLabel = statusLabel(p.downstream.status, t);
                      return (
                        <Badge variant="secondary">
                          <span>{dsLabel}</span>
                          {dsLabel !== p.downstream.status ? (
                            <>
                              {" "}
                              <code className="ml-1 font-mono text-[10px] opacity-80">{p.downstream.status}</code>
                            </>
                          ) : null}
                        </Badge>
                      );
                    })() : null}
                  </div>
                  {p.downstream?.href ? (
                    <Link
                      to={p.downstream.href}
                      className="font-mono underline text-primary"
                      data-testid={`proposal-downstream-link-${p.proposal_id}`}
                    >
                      {t("meetingsCenter.detail.openProposal")} →
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      <Card className="p-4 sm:p-6">
        <details id="meeting-sources" ref={caseFileRef} open={isGatePanel || undefined}>
          <summary className="cursor-pointer text-base font-semibold">
            {t(isGatePanel ? "meetingsCenter.detail.gatePanel.caseFileTitle" : "meetingsCenter.detail.caseFileTitle")}
          </summary>
          <div className="mt-4 space-y-4">
            {isGatePanel || m.case_file_view !== undefined ? (
              <section data-testid="meeting-detail-case-file-view">
                <CaseFileViewPanel
                  view={m.case_file_view}
                  scope={m.meeting_id}
                  testId="meeting-case-file-view"
                />
              </section>
            ) : null}
            {!isGatePanel || m.case_file_items.length > 0 || (typeof m.private_items_withheld === "number" && m.private_items_withheld > 0) ? (
              <section className="space-y-2" data-testid="meeting-detail-case-file">
                {typeof m.private_items_withheld === "number" && m.private_items_withheld > 0 ? (
                  <p className="text-xs text-muted-foreground" data-testid="meeting-private-withheld-badge">
                    {t("meetingsCenter.detail.withheldPrivate", { count: m.private_items_withheld })}
                  </p>
                ) : null}
                {m.case_file_items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("meetingsCenter.detail.noCaseItems")}</p>
                ) : (
                  <ul className="space-y-2">
                    {m.case_file_items.map((item, index) => {
                      const itemContent = caseItemContent(item);
                      const displayedItemContent = itemContent
                        ? renderPersonaText(itemContent)
                        : undefined;
                      const rawSourceText =
                        item.raw_text ||
                        (item.status === "unavailable" ? item.excerpt : undefined) ||
                        (displayedItemContent !== itemContent ? itemContent : undefined);
                      return (
                        <li
                          key={item.item_id}
                          id={`meeting-case-item-${index}`}
                          tabIndex={-1}
                          data-testid={`case-file-item-${item.item_id}`}
                          className="space-y-1 rounded-md border border-border p-3 text-sm target:border-primary"
                        >
                          <h3 className="font-medium">{t("meetingsCenter.detail.citationLink", { number: index + 1 })}</h3>
                          {historicalSources && item.kind === "search_excerpt" ? (
                            <div className="space-y-1 text-xs text-muted-foreground" data-testid="meeting-historical-search-source">
                              <p className="font-medium">{t("meetingsCenter.detail.historicalSearchExcerpt")}</p>
                              <p>{t("meetingsCenter.detail.currentSourceVerificationUnrecorded")}</p>
                            </div>
                          ) : null}
                          {displayedItemContent ? (
                            <p className="whitespace-pre-wrap break-words">{displayedItemContent}</p>
                          ) : (
                            <p>{item.status === "unavailable" ? t("meetingsCenter.detail.caseUnavailable") : t("meetingsCenter.detail.referenceOnlyNote")}</p>
                          )}
                          <details
                            className="text-xs text-muted-foreground"
                            data-testid={`case-file-source-details-${item.item_id}`}
                          >
                            <summary className="cursor-pointer">{t("meetingsCenter.detail.referenceDetails")}</summary>
                            <p className="break-all font-mono">{[item.item_id, item.source_id, item.kind, item.source_owner, item.relevance_scope].filter(Boolean).join(" · ")}</p>
                            {item.unavailable_reason ? <p className="break-all font-mono">{item.unavailable_reason}</p> : null}
                            {Array.isArray(item.citations) ? (
                              <ul className="space-y-1 break-all">
                                {item.citations.filter((citation): citation is string => typeof citation === "string").map((citation, citationIndex) => (
                                  <li key={citationIndex}>
                                    {/^https?:\/\//i.test(citation)
                                      ? <a href={citation} className="text-primary underline underline-offset-4">{citation}</a>
                                      : citation}
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                            {rawSourceText && rawSourceText !== displayedItemContent ? (
                              <p className="whitespace-pre-wrap break-words">{rawSourceText}</p>
                            ) : null}
                            {item.agora_user_id || item.trader_id || item.account_id || item.broker_ids?.length ? (
                              <p className="break-all font-mono">{[item.agora_user_id ?? item.trader_id, item.account_id, ...(Array.isArray(item.broker_ids) ? item.broker_ids : [])].filter(Boolean).join(" · ")}</p>
                            ) : null}
                          </details>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ) : null}
            {agendaItems.length > 0 ? (
              <section className="space-y-2" data-testid="meeting-detail-agenda">
                <h3 className="text-sm font-semibold">{t("meetingsCenter.detail.agendaTitle")}</h3>
                <ol className="list-inside list-decimal space-y-1 text-sm">
                  {agendaItems.map((item, index) => <li key={index} className="break-words">{renderPersonaText(item)}</li>)}
                </ol>
              </section>
            ) : null}
            {preReadItems.length > 0 ? (
              <section className="space-y-2" data-testid="meeting-detail-pre-read">
                <h3 className="text-sm font-semibold">{t("meetingsCenter.detail.preReadTitle")}</h3>
                <ul className="space-y-2">
                  {preReadItems.map((item, index) => {
                    const preReadSubject = resolveMeetingPersonaSubject(
                      item.persona_id,
                      m,
                      t,
                      item.persona_display_name,
                      item.persona_name_missing,
                    );
                    return (
                      <li key={`${item.persona_id}-${index}`} data-testid={`pre-read-item-${item.persona_id}`} className="space-y-1 rounded-md border border-border p-3 text-sm">
                        <BffSubjectInline
                          id={item.persona_id}
                          displayName={preReadSubject.displayName}
                          nameMissing={preReadSubject.nameMissing}
                          showSecondaryId={false}
                          testIdPrefix={`pre-read-persona-${item.persona_id}`}
                        />
                        {item.text || item.summary ? <p className="whitespace-pre-wrap break-words">{renderPersonaText(item.text || item.summary)}</p> : null}
                        {Array.isArray(item.citations) && item.citations.length ? <p className="break-all text-xs text-muted-foreground">{item.citations.join(", ")}</p> : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </div>
        </details>
      </Card>

      <Card className="p-4 sm:p-6">
        <details>
          <summary className="cursor-pointer text-base font-semibold">{t("meetingsCenter.detail.recordDetails")}</summary>
          <div className="mt-4 space-y-4">
            <div className="space-y-1 break-all font-mono text-xs text-muted-foreground">
              <p>{[m.meeting_id, m.meeting_type, m.status, rawOutcome].filter(Boolean).join(" · ")}</p>
              {executionStatus || executionError ? (
                <p data-testid="meeting-detail-execution-state">
                  {t("meetingsCenter.detail.executionStateLabel")}:{" "}
                  {[executionStatus, executionError].filter(Boolean).join(" · ")}
                </p>
              ) : null}
              {m.topic?.trim() && m.topic.trim() !== topic ? (
                <p data-testid="meeting-detail-raw-topic">
                  {t("meetingsCenter.detail.originalTopicLabel")}: {m.topic.trim()}
                </p>
              ) : null}
              {m.synthesis?.dissent_memo_id ? (
                <p data-testid="meeting-dissent-memo">{t("meetingsCenter.detail.dissentMemo")} {m.synthesis.dissent_memo_id}</p>
              ) : null}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs text-muted-foreground">
              <div>
                {t("meetingsCenter.detail.roles.chair")}{" "}
                {(() => {
                  const chairSubject = resolveMeetingPersonaSubject(
                    m.chair_persona_id,
                    m,
                    t,
                    m.chair_persona_display_name,
                    m.chair_persona_name_missing,
                  );
                  return (
                    <BffSubjectInline
                      id={m.chair_persona_id}
                      displayName={chairSubject.displayName}
                      nameMissing={chairSubject.nameMissing}
                      showSecondaryId={false}
                      testIdPrefix="meeting-detail-chair"
                    />
                  );
                })()}
              </div>
              {m.strategy_id || m.strategy_display_name ? (
                <div>
                  {t("meetingsCenter.detail.strategy")}{" "}
                  <BffSubjectInline
                    id={m.strategy_id}
                    displayName={m.strategy_display_name}
                    nameMissing={m.strategy_name_missing}
                    testIdPrefix="meeting-detail-strategy"
                  />
                </div>
              ) : null}
              <div data-testid="meeting-detail-convened-by">
                {t("meetingsCenter.detail.convenedBy")}{" "}
                {!m.convened_by ? (
                  <code className="text-foreground">—</code>
                ) : String(m.convened_by.kind ?? "").trim().toLowerCase() === "operator" ? (
                  <span
                    className="font-sans font-semibold text-foreground"
                    data-testid="meeting-detail-convened-by-operator"
                  >
                    {t("meetingsCenter.detail.convenedByOperator")}
                  </span>
                ) : String(m.convened_by.kind ?? "").trim().toLowerCase() === "persona" ||
                  Boolean(m.convened_by.id && personaNameMap.has(m.convened_by.id.trim())) ? (
                  (() => {
                    const convenedSubject = resolveMeetingPersonaSubject(m.convened_by.id, m, t);
                    return (
                      <BffSubjectInline
                        id={convenedSubject.id}
                        displayName={convenedSubject.displayName}
                        nameMissing={convenedSubject.nameMissing}
                        showSecondaryId={false}
                        testIdPrefix="meeting-detail-convened-by"
                      />
                    );
                  })()
                ) : (
                  <code className="text-foreground">
                    {`${m.convened_by.kind}${m.convened_by.id ? `:${renderPersonaText(m.convened_by.id)}` : ""}`}
                  </code>
                )}
              </div>
            </div>

            {/* Participants / Roster */}
            <div className="pt-2 border-t border-border space-y-2" data-testid="meeting-detail-participants">
              <h2 className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
                {t("meetingsCenter.detail.participantCount", { count: m.participants.length })}
              </h2>
              <div className="flex flex-wrap gap-2">
                {m.participants.map((p) => {
                  const participantSubject = resolveMeetingPersonaSubject(
                    p.persona_id,
                    m,
                    t,
                    p.persona_display_name,
                    p.persona_name_missing,
                  );
                  return (
                    <div
                      key={`${p.persona_id}-${p.role ?? ""}`}
                      data-testid={`meeting-participant-${p.persona_id}`}
                      className="rounded border border-border bg-muted/20 px-2.5 py-1.5 text-xs space-y-0.5"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <BffSubjectInline
                          id={p.persona_id}
                          displayName={participantSubject.displayName}
                          nameMissing={participantSubject.nameMissing}
                          showSecondaryId={false}
                          testIdPrefix={`participant-${p.persona_id}`}
                        />
                        {p.role ? <Badge variant="outline">{labelForRole(p.role)}</Badge> : null}
                        {p.origin ? <Badge variant="secondary">{t(`meetingsCenter.detail.origins.${p.origin}`, { defaultValue: p.origin })}</Badge> : null}
                        {p.servant || p.origin === "private_servant" ? (
                          <Badge variant="outline" data-testid={`servant-flag-${p.persona_id}`}>
                            {t("meetingsCenter.detail.origins.private_servant")}
                          </Badge>
                        ) : null}
                      </div>
                      {p.agora_user_id || p.trader_id || p.account_id ? (
                        <div className="text-[11px] font-mono text-muted-foreground">
                          {p.agora_user_id ?? p.trader_id ? `trader:${p.agora_user_id ?? p.trader_id}` : ""}
                          {p.account_id ? ` · account:${p.account_id}` : ""}
                          {Array.isArray(p.broker_ids) && p.broker_ids.length > 0
                            ? ` · brokers:${p.broker_ids.join(",")}`
                            : ""}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
            {/* 9. Per-Participant Memory Writeback IDs (never private memory text) */}
            <section className="space-y-2" data-testid="meeting-detail-writebacks">
              <h2 className="text-sm font-semibold">
                {t("meetingsCenter.detail.writebacksTitle", {
                  defaultValue: "Per-Participant Memory Writeback IDs",
                })}
              </h2>
              <p className="text-xs text-muted-foreground">
                {t("meetingsCenter.detail.noPrivateMemoryNote", {
                  defaultValue:
                    "Private memory text never enters a round or console view; only writeback IDs are recorded.",
                })}
              </p>
              {m.writebacks.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("meetingsCenter.detail.noWritebacks")}</p>
              ) : (
                <ul className="space-y-1 text-xs font-mono">
                  {m.writebacks.map((wb) => {
                    const wbSubject = resolveMeetingPersonaSubject(
                      wb.persona_id,
                      m,
                      t,
                      wb.persona_display_name,
                      wb.persona_name_missing,
                    );
                    return (
                      <li
                        key={`${wb.persona_id}-${wb.entry_id}`}
                        data-testid={`writeback-${wb.persona_id}-${wb.entry_id}`}
                      >
                        <BffSubjectInline
                          id={wb.persona_id}
                          displayName={wbSubject.displayName}
                          nameMissing={wbSubject.nameMissing}
                          showSecondaryId={false}
                          testIdPrefix={`writeback-persona-${wb.persona_id}-${wb.entry_id}`}
                        />{" "}
                        → <code>{wb.entry_id}</code>
                        {wb.status ? ` (${wb.status})` : ""}
                        {wb.written_at ? ` · ${wb.written_at}` : ""}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* 10. Usage */}
            <section className="space-y-1" data-testid="meeting-detail-usage">
              <h2 className="text-sm font-semibold">
                {t("meetingsCenter.detail.usageTitle", { defaultValue: "Meeting Usage & Budget" })}
              </h2>
              <div className="text-xs font-mono text-muted-foreground">
                {t("meetingsCenter.detail.participantCount", { count: m.usage?.participants ?? m.participants.length })}
                {" · "}{t("meetingsCenter.detail.recordedRounds", { count: m.usage?.rounds ?? rounds.length })}
                {" · "}{m.usage?.calls === undefined ? t("meetingsCenter.detail.usageUnknown") : t("meetingsCenter.detail.usageCalls", { count: m.usage.calls })}
              </div>
            </section>
          </div>
        </details>
      </Card>
    </section>
  );
};
