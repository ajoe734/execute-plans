import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import {
  bffV1,
  tradeJournal,
  interaction,
  lists,
  type TradeEpisodeProjection,
  type PersonaTradeReflection,
  type TradePattern,
} from "@/lib/bff-v1";
import {
  canonicalLessonCandidateId,
  createTradeJournalIdempotencyKey,
  type CommandResponse as TradeJournalCommandResponse,
  type TradeLessonCandidate,
  type TradeLessonDecision,
  type TradeLessonGovernanceReview,
} from "@/lib/bff-v1/tradeJournal";
import { BffError } from "@/lib/bff-v1/errors";
import { useT } from "@/platform/hooks";
import { toast } from "sonner";
import { safeDateTime } from "@/lib/utils";
import {
  Activity,
  FileText,
  Database,
  Inbox,
  AlertTriangle,
  RotateCcw,
  Search,
  AlertCircle,
  ChevronRight,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { useAgoraWriteAccess } from "@/agora/useAgoraWriteAccess";

type TranslateFn = ReturnType<typeof useT>;

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const OPERATOR_WRITE_ROLES = new Set(["operator", "approver", "admin", "reviewer"]);
const PENDING_LESSON_STATES = new Set(["proposed", "pending_review"]);
const HANDLED_LESSON_STATES = new Set(["endorsed", "rejected", "quarantined", "expired", "merged"]);
const GOVERNANCE_SUBMITTABLE_STATUSES = new Set([
  "not_requested",
  "rejected",
  "expired",
  "revoked",
  "superseded",
  "conditional",
  "unauthorized_actor",
]);
const KNOWN_LESSON_ERROR_CODES = new Set([
  "governance_approval_missing",
  "governance_approval_pending",
  "governance_approval_refused",
  "governance_approval_expired",
  "governance_approval_mismatch",
  "governance_approval_human_required",
  "governance_approval_invalid",
  "governance_authorization_denied",
  "governance_owner_unconfigured",
  "governance_owner_unavailable",
  "deployment_plan_required",
  "deployment_plan_not_found",
  "deployment_plan_invalid",
  "deployment_owner_unconfigured",
  "deployment_owner_unavailable",
  "IDEMPOTENCY_CONFLICT",
  "DEPENDENCY_UNAVAILABLE",
  "FORBIDDEN",
]);

const governanceApprovalHref = (decisionId: string) =>
  `/management/governance/${encodeURIComponent(decisionId)}`;

type CandidateOwnerStatus =
  | { kind: "pending"; state: string }
  | { kind: "handled"; state: string }
  | { kind: "unavailable"; reason: string }
  | { kind: "missing"; reason: string };

function resolveCandidateOwnerStatus(candidate: TradeLessonCandidate): CandidateOwnerStatus {
  const memoryStatus = typeof candidate.memory_review?.status === "string"
    ? candidate.memory_review.status.trim().toLowerCase()
    : "";
  if (memoryStatus === "unavailable") {
    return { kind: "unavailable", reason: candidate.memory_review?.reason?.trim() || "memory_owner_unavailable" };
  }
  if (memoryStatus === "unknown") {
    return { kind: "missing", reason: candidate.memory_review?.reason?.trim() || "candidate_not_found" };
  }
  const state = typeof candidate.review_state === "string" ? candidate.review_state.trim().toLowerCase() : "";
  if (!state || state === "unknown") {
    return { kind: "missing", reason: candidate.memory_review?.reason?.trim() || "owner_state_missing" };
  }
  if (PENDING_LESSON_STATES.has(state)) {
    return { kind: "pending", state };
  }
  if (HANDLED_LESSON_STATES.has(state)) {
    return { kind: "handled", state };
  }
  return { kind: "handled", state };
}

function canSubmitGovernanceReview(candidate: TradeLessonCandidate, ownerStatus: CandidateOwnerStatus): boolean {
  if (ownerStatus.kind !== "pending") return false;
  const gov = candidate.governance_review;
  if (!gov || gov.required !== true) return false;
  return GOVERNANCE_SUBMITTABLE_STATUSES.has(String(gov.status ?? "").trim().toLowerCase());
}

function canEndorseCandidate(candidate: TradeLessonCandidate, ownerStatus: CandidateOwnerStatus): boolean {
  if (ownerStatus.kind !== "pending") return false;
  const gov = candidate.governance_review;
  if (!gov || gov.required === false) return true;
  if (gov.required === true) {
    return (
      String(gov.status ?? "").trim().toLowerCase() === "approved"
      && gov.endorsement_ready === true
      && Boolean(gov.decision_id?.trim())
    );
  }
  return false;
}

function requiresDeploymentPlanInput(candidate: TradeLessonCandidate | null): boolean {
  const env = String(candidate?.target_env ?? "").trim().toLowerCase();
  return env === "canary" || env === "live";
}

function lessonStateLabel(state: string, t: TranslateFn): string {
  switch (state.trim().toLowerCase()) {
    case "proposed":
      return t("status.proposed");
    case "pending_review":
      return t("personaTools.enum.state.pending_review");
    case "endorsed":
      return t("persona.tradeJournal.states.endorsed");
    case "rejected":
      return t("status.rejected");
    case "quarantined":
      return t("personaTools.enum.state.quarantined");
    case "expired":
      return t("status.expired");
    case "merged":
      return t("memoryReview.statuses.merged");
    case "unknown":
      return t("status.unknown");
    default:
      return state;
  }
}

function decisionActionLabel(action: string, t: TranslateFn): string {
  switch (action.trim().toLowerCase()) {
    case "endorsed":
    case "endorse":
      return t("persona.tradeJournal.decisions.endorsed");
    case "rejected":
    case "reject":
      return t("actions.reject");
    case "quarantined":
    case "quarantine":
      return t("agora.learning.memory.quarantine");
    case "expire":
      return t("persona.tradeJournal.decisions.expire");
    default:
      return action;
  }
}

function formatCommandReceiptSummary(res: TradeJournalCommandResponse | undefined, t: TranslateFn): string {
  const parts: string[] = [];
  const receiptId = typeof res?.data?.receipt_id === "string" ? res.data.receipt_id.trim() : "";
  const commandId = typeof res?.data?.commandId === "string" ? res.data.commandId.trim() : "";
  if (receiptId) {
    parts.push(t("persona.tradeJournal.receipt.receiptId", { id: receiptId }));
  } else if (commandId) {
    parts.push(t("persona.tradeJournal.receipt.commandId", { id: commandId }));
  }
  const auditReceiptId = typeof res?.data?.receipt?.audit_receipt_id === "string"
    ? res.data.receipt.audit_receipt_id.trim()
    : "";
  if (auditReceiptId && auditReceiptId !== receiptId && auditReceiptId !== commandId) {
    parts.push(`${t("persona.tradeJournal.receipt.auditReceiptId")}: ${auditReceiptId}`);
  }
  const govId = (
    (typeof res?.data?.governance_decision_id === "string" ? res.data.governance_decision_id : "")
    || (typeof res?.data?.governance_decision?.decision_id === "string" ? res.data.governance_decision.decision_id : "")
    || (typeof res?.meta?.audit?.governance_decision_id === "string" ? res.meta.audit.governance_decision_id : "")
  ).trim();
  if (govId && govId !== auditReceiptId) {
    parts.push(t("persona.tradeJournal.receipt.governanceDecisionId", { id: govId }));
  }
  const recordRef = typeof res?.meta?.audit?.record_ref === "string" ? res.meta.audit.record_ref.trim() : "";
  if (recordRef) {
    parts.push(t("persona.tradeJournal.receipt.auditRef", { ref: recordRef }));
  }
  if (res?.meta?.idempotent_replay === true) {
    parts.push(t("persona.tradeJournal.receipt.idempotentReplay"));
  }
  return parts.length > 0 ? parts.join(" · ") : t("persona.tradeJournal.receipt.recordedFallback");
}

function formatLessonCommandError(error: unknown, fallback: string, t: TranslateFn): string {
  const rawCode = error instanceof BffError
    ? String(error.code)
    : typeof (error as { code?: unknown } | null)?.code === "string"
      ? String((error as { code: string }).code)
      : "";
  const code = rawCode.trim();
  const detail = error instanceof Error && error.message ? error.message.trim() : "";
  if (code && KNOWN_LESSON_ERROR_CODES.has(code)) {
    const translated = t(`persona.tradeJournal.errors.${code}`);
    if (detail && detail !== translated && detail !== code) {
      return `${translated} (${detail})`;
    }
    return translated;
  }
  return detail || fallback;
}

function governanceReviewNotice(gov: TradeLessonGovernanceReview, t: TranslateFn): {
  text: string;
  tone: "neutral" | "success" | "warning" | "danger";
} {
  const status = String(gov.status ?? "").trim().toLowerCase();
  const id = gov.decision_id?.trim() || "—";
  const reason = gov.reason?.trim() || status || "unknown";
  switch (status) {
    case "not_required":
      return { text: t("persona.tradeJournal.governance.notRequired"), tone: "neutral" };
    case "not_requested":
      return { text: t("persona.tradeJournal.governance.requiredNotRequested"), tone: "warning" };
    case "pending":
      return { text: t("persona.tradeJournal.governance.pending", { id }), tone: "warning" };
    case "approved":
      return { text: t("persona.tradeJournal.governance.approved", { id }), tone: "success" };
    case "rejected":
      return { text: t("persona.tradeJournal.governance.rejected", { id }), tone: "danger" };
    case "expired":
      return { text: t("persona.tradeJournal.governance.expired", { id }), tone: "warning" };
    case "revoked":
      return { text: t("persona.tradeJournal.governance.revoked", { id }), tone: "danger" };
    case "superseded":
      return { text: t("persona.tradeJournal.governance.superseded", { id }), tone: "warning" };
    case "conditional":
      return { text: t("persona.tradeJournal.governance.conditional", { id }), tone: "warning" };
    case "unauthorized_actor":
      return { text: t("persona.tradeJournal.governance.unauthorizedActor", { id }), tone: "danger" };
    case "unconfigured":
      return { text: t("persona.tradeJournal.governance.unconfigured", { reason }), tone: "danger" };
    case "unauthorized":
      return { text: t("persona.tradeJournal.governance.unauthorized", { reason }), tone: "danger" };
    case "unavailable":
      return { text: t("persona.tradeJournal.governance.unavailable", { reason }), tone: "danger" };
    default:
      return { text: t("persona.tradeJournal.governance.unknown", { reason }), tone: "warning" };
  }
}

const lessonStateBadgeStyles: Record<string, string> = {
  proposed: "bg-blue-500/10 text-blue-500 border-blue-500/20",
  pending_review: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  endorsed: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
  rejected: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  quarantined: "bg-orange-500/10 text-orange-500 border-orange-500/20",
  expired: "bg-slate-500/10 text-slate-500 border-slate-500/20",
  merged: "bg-teal-500/10 text-teal-500 border-teal-500/20",
  unknown: "bg-slate-500/10 text-slate-500 border-slate-500/20",
};

const governanceToneStyles: Record<"neutral" | "success" | "warning" | "danger", string> = {
  neutral: "bg-muted/40 border-border text-muted-foreground",
  success: "bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400",
  warning: "bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400",
  danger: "bg-rose-500/10 border-rose-500/25 text-rose-600 dark:text-rose-400",
};

function resolveInitialSubTab(searchParams: URLSearchParams): string {
  const requested = searchParams.get("journalTab")?.trim();
  if (requested === "journal" || requested === "reflections" || requested === "patterns") {
    return requested;
  }
  if (searchParams.get("lesson")?.trim()) {
    return "reflections";
  }
  return "journal";
}

// Status color mappings
const statusBadgeStyles: Record<string, string> = {
  proposed: "bg-blue-500/10 text-blue-500 border-blue-500/20",
  approved: "bg-indigo-500/10 text-indigo-500 border-indigo-500/20",
  submitted: "bg-purple-500/10 text-purple-500 border-purple-500/20",
  partially_filled: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  open: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
  reducing: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
  closed: "bg-slate-500/10 text-slate-500 border-slate-500/20",
  reflection_pending: "bg-orange-500/10 text-orange-500 border-orange-500/20",
  reflected: "bg-teal-500/10 text-teal-500 border-teal-500/20",
  force_closed: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  reflection_failed: "bg-red-500/10 text-red-500 border-red-500/20",
  aborted: "bg-gray-500/10 text-gray-500 border-gray-500/20"
};

interface PersonaSummary {
  persona_id: string;
  display_name?: string;
  name?: string;
}

export const PersonaTradeJournalTab = ({ personaId }: { personaId: string }) => {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const writeAccess = useAgoraWriteAccess();
  const focusedLessonId = searchParams.get("lesson")?.trim() || "";
  const [activeTab, setActiveTab] = useState<string>(() => resolveInitialSubTab(searchParams));
  const [episodes, setEpisodes] = useState<TradeEpisodeProjection[]>([]);
  const [reflections, setReflections] = useState<PersonaTradeReflection[]>([]);
  const [patterns, setPatterns] = useState<TradePattern[]>([]);

  // Filters
  const [envFilter, setEnvFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [cursor, setCursor] = useState<string | undefined>();
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [degradedState, setDegradedState] = useState<string>("complete");
  const [bffMode, setBffMode] = useState<string>("mock");

  // Selected details
  const [selectedEpisode, setSelectedEpisode] = useState<TradeEpisodeProjection | null>(null);

  // Commands state
  const [retryDialogOpen, setRetryDialogOpen] = useState<boolean>(false);
  const [retryReason, setRetryReason] = useState<string>("");
  const [decideDialogOpen, setDecideDialogOpen] = useState<boolean>(false);
  const [decideDecision, setDecideDecision] = useState<TradeLessonDecision>("endorsed");
  const [decideReason, setDecideReason] = useState<string>("");
  const [decideDeploymentPlanRef, setDecideDeploymentPlanRef] = useState<string>("");
  const [decideError, setDecideError] = useState<string | null>(null);
  const [decideAttemptKey, setDecideAttemptKey] = useState<string | null>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<TradeLessonCandidate | null>(null);
  const [submitReviewDialogOpen, setSubmitReviewDialogOpen] = useState<boolean>(false);
  const [submitReviewReason, setSubmitReviewReason] = useState<string>("");
  const [submitReviewError, setSubmitReviewError] = useState<string | null>(null);
  const [submitReviewAttemptKey, setSubmitReviewAttemptKey] = useState<string | null>(null);
  const [submittingCommand, setSubmittingCommand] = useState<boolean>(false);

  // PINT-008 — "Reflect with Personas" contextual workshop handoff.
  const [allPersonas, setAllPersonas] = useState<PersonaSummary[]>([]);
  const [selectedAltPersona, setSelectedAltPersona] = useState<string>("");
  const [varianceAttribution, setVarianceAttribution] = useState<string>("");

  const hasOperatorRole = useMemo(
    () => writeAccess.roles.some((role) => OPERATOR_WRITE_ROLES.has(role.trim().toLowerCase())),
    [writeAccess.roles],
  );
  const canSubmitLessonCommand = !writeAccess.loading && writeAccess.writeAllowed && hasOperatorRole;
  const lessonActionDisabledReason = writeAccess.loading
    ? t("persona.tradeJournal.ownerFeedback.checkingPermissions")
    : !hasOperatorRole
      ? t("persona.tradeJournal.ownerFeedback.readOnlyRole")
      : !writeAccess.writeAllowed
        ? t("persona.tradeJournal.ownerFeedback.writesDisabled")
        : null;

  useEffect(() => {
    const requestedSubTab = searchParams.get("journalTab")?.trim();
    const requestedLesson = searchParams.get("lesson")?.trim();
    if (requestedSubTab === "journal" || requestedSubTab === "reflections" || requestedSubTab === "patterns") {
      setActiveTab((current) => (current === requestedSubTab ? current : requestedSubTab));
    } else if (requestedLesson) {
      setActiveTab((current) => (current === "reflections" ? current : "reflections"));
    }
  }, [searchParams]);

  const focusLessonInUrl = (lessonId: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", "tradeJournal");
      next.set("journalTab", "reflections");
      next.set("lesson", lessonId);
      return next;
    }, { replace: true });
  };

  useEffect(() => {
    setBffMode(bffV1.detectMode());
    lists.personas()
      .then((res: unknown) => {
        const items = Array.isArray(res) ? res : (res as { items?: unknown[] })?.items ?? [];
        setAllPersonas(items as PersonaSummary[]);
      })
      .catch(() => undefined);
  }, []);

  const loadData = useCallback(async (options?: { throwOnError?: boolean; silentErrorToast?: boolean }) => {
    setLoading(true);
    setError(null);
    try {
      if (activeTab === "journal") {
        const res = await tradeJournal.list(personaId, {
          environment: envFilter || undefined,
          status: statusFilter || undefined,
          limit: 10,
          cursor: cursor
        });
        setEpisodes((current) => cursor
          ? [...new Map([...current, ...res.data].map((row) => [row.trade_episode_id, row] as const)).values()]
          : res.data);
        setNextCursor(res.page_info.next_cursor);
        setDegradedState(res.meta.coverage_state);
      } else if (activeTab === "reflections") {
        const res = await tradeJournal.reflections(personaId);
        setReflections(res.data);
      } else if (activeTab === "patterns") {
        const res = await tradeJournal.patterns(personaId);
        setPatterns(res.data);
      }
    } catch (err: unknown) {
      const msg = errorMessage(
        err,
        activeTab === "reflections" ? tRef.current("persona.tradeJournal.toasts.reflectionsLoadFailed") : "Failed to load data",
      );
      setError(msg);
      if (!options?.silentErrorToast) {
        toast.error(activeTab === "reflections" ? tRef.current("persona.tradeJournal.toasts.reflectionsLoadFailed") : "BFF Trade Journal Read Failed");
      }
      if (options?.throwOnError) {
        throw err;
      }
    } finally {
      setLoading(false);
    }
  }, [personaId, activeTab, envFilter, statusFilter, cursor]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openDecideDialog = (candidate: TradeLessonCandidate, decision: TradeLessonDecision) => {
    setSelectedCandidate(candidate);
    setDecideDecision(decision);
    setDecideReason("");
    setVarianceAttribution("");
    setDecideDeploymentPlanRef("");
    setDecideError(null);
    setDecideAttemptKey(null);
    setDecideDialogOpen(true);
  };

  const openSubmitReviewDialog = (candidate: TradeLessonCandidate) => {
    setSelectedCandidate(candidate);
    setSubmitReviewReason("");
    setSubmitReviewError(null);
    setSubmitReviewAttemptKey(null);
    setSubmitReviewDialogOpen(true);
  };

  const handleRetryReflection = async () => {
    if (!selectedEpisode) return;
    if (!retryReason.trim()) {
      toast.error(t("persona.tradeJournal.dialogs.reasonRequired"));
      return;
    }
    setSubmittingCommand(true);
    try {
      const res = await tradeJournal.retry(personaId, selectedEpisode.trade_episode_id, retryReason);
      toast.success(t("persona.tradeJournal.toasts.retryAccepted"), {
        description: formatCommandReceiptSummary(res, t),
      });
      setRetryDialogOpen(false);
      setRetryReason("");
      // Reload detail
      const updatedDetail = await tradeJournal.get(personaId, selectedEpisode.trade_episode_id);
      setSelectedEpisode(updatedDetail.data);
      await loadData();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Failed to submit retry command"));
    } finally {
      setSubmittingCommand(false);
    }
  };

  const handleSubmitLessonReview = async () => {
    if (!selectedCandidate) return;
    if (!canSubmitLessonCommand) {
      const denied = lessonActionDisabledReason ?? t("persona.tradeJournal.errors.FORBIDDEN");
      setSubmitReviewError(denied);
      toast.error(denied);
      return;
    }
    if (!submitReviewReason.trim()) {
      const requiredMsg = t("persona.tradeJournal.dialogs.reasonRequired");
      setSubmitReviewError(requiredMsg);
      toast.error(requiredMsg);
      return;
    }
    const candidateId = canonicalLessonCandidateId(selectedCandidate);
    const idempotencyKey = submitReviewAttemptKey ?? createTradeJournalIdempotencyKey("submit", candidateId);
    if (!submitReviewAttemptKey) {
      setSubmitReviewAttemptKey(idempotencyKey);
    }
    setSubmitReviewError(null);
    setSubmittingCommand(true);
    try {
      const res = await tradeJournal.submitLessonReview(
        personaId,
        candidateId,
        submitReviewReason,
        { idempotencyKey },
      );
      const receiptDescription = formatCommandReceiptSummary(res, t);
      const confirmedState = typeof res.data?.review_state === "string" ? res.data.review_state.trim() : "";
      if (confirmedState) {
        const reused = res.data?.governance_decision?.reused === true;
        toast.success(
          t(
            reused
              ? "persona.tradeJournal.toasts.reviewSubmittedReused"
              : "persona.tradeJournal.toasts.reviewSubmitted",
            { state: lessonStateLabel(confirmedState, t) },
          ),
          { description: receiptDescription },
        );
      } else {
        toast.success(t("persona.tradeJournal.toasts.reviewSubmittedPendingReadback"), {
          description: receiptDescription,
        });
      }
      focusLessonInUrl(candidateId);
      setSubmitReviewDialogOpen(false);
      setSubmitReviewReason("");
      setSubmitReviewError(null);
      setSubmitReviewAttemptKey(null);
      try {
        await loadData({ throwOnError: true, silentErrorToast: true });
      } catch {
        toast.warning(t("persona.tradeJournal.toasts.readbackFailed"), {
          description: receiptDescription,
        });
      }
    } catch (err: unknown) {
      const message = formatLessonCommandError(err, t("persona.tradeJournal.toasts.submitReviewFailed"), t);
      setSubmitReviewError(message);
      toast.error(message);
    } finally {
      setSubmittingCommand(false);
    }
  };

  const handleDecideLesson = async () => {
    if (!selectedCandidate) return;
    if (!canSubmitLessonCommand) {
      const denied = lessonActionDisabledReason ?? t("persona.tradeJournal.errors.FORBIDDEN");
      setDecideError(denied);
      toast.error(denied);
      return;
    }
    if (!decideReason.trim()) {
      const requiredMsg = t("persona.tradeJournal.dialogs.reasonRequired");
      setDecideError(requiredMsg);
      toast.error(requiredMsg);
      return;
    }
    const candidateId = canonicalLessonCandidateId(selectedCandidate);
    const verifiedApprovalId =
      decideDecision === "endorsed"
      && selectedCandidate.governance_review?.required === true
      && selectedCandidate.governance_review.endorsement_ready === true
      && selectedCandidate.governance_review.decision_id?.trim()
        ? selectedCandidate.governance_review.decision_id.trim()
        : undefined;
    const deploymentPlanRef =
      decideDecision === "endorsed" && requiresDeploymentPlanInput(selectedCandidate)
        ? decideDeploymentPlanRef.trim() || undefined
        : undefined;
    const idempotencyKey = decideAttemptKey ?? createTradeJournalIdempotencyKey("decide", candidateId);
    if (!decideAttemptKey) {
      setDecideAttemptKey(idempotencyKey);
    }
    setDecideError(null);
    setSubmittingCommand(true);
    try {
      const res = await tradeJournal.decideLesson(
        personaId,
        candidateId,
        decideReason,
        decideDecision,
        {
          varianceAttribution: varianceAttribution || undefined,
          approvalDecisionId: verifiedApprovalId,
          deploymentPlanRef,
          idempotencyKey,
        },
      );
      const receiptDescription = formatCommandReceiptSummary(res, t);
      const confirmedState = typeof res.data?.review_state === "string" ? res.data.review_state.trim() : "";
      if (confirmedState) {
        toast.success(
          t("persona.tradeJournal.toasts.decisionConfirmed", { state: lessonStateLabel(confirmedState, t) }),
          { description: receiptDescription },
        );
      } else {
        toast.success(t("persona.tradeJournal.toasts.decisionAcceptedPendingReadback"), {
          description: receiptDescription,
        });
      }
      focusLessonInUrl(candidateId);
      setDecideDialogOpen(false);
      setDecideReason("");
      setVarianceAttribution("");
      setDecideDeploymentPlanRef("");
      setDecideError(null);
      setDecideAttemptKey(null);
      try {
        // Reload episode if details open
        if (selectedEpisode) {
          const updatedDetail = await tradeJournal.get(personaId, selectedEpisode.trade_episode_id);
          setSelectedEpisode(updatedDetail.data);
        }
        await loadData({ throwOnError: true, silentErrorToast: true });
      } catch {
        toast.warning(t("persona.tradeJournal.toasts.readbackFailed"), {
          description: receiptDescription,
        });
      }
    } catch (err: unknown) {
      const message = formatLessonCommandError(err, t("persona.tradeJournal.toasts.decideFailed"), t);
      setDecideError(message);
      toast.error(message);
    } finally {
      setSubmittingCommand(false);
    }
  };

  const handleJournalInteraction = async (
    mode: "ask" | "challenge" | "compare" | "propose_action" | "reflect",
    participantIds: string[],
  ) => {
    if (!selectedEpisode) return;
    if (!writeAccess.interactionAllowed) {
      toast.error(writeAccess.interactionDisabledReason ?? "Persona interaction is not permitted");
      return;
    }
    if (participantIds.length === 0 || participantIds.some((id) => !id)) {
      toast.error("Select every Persona required for this interaction");
      return;
    }

    setSubmittingCommand(true);
    try {
      // The journal entry keeps the source environment in its canonical BFF
      // projection; Persona advice itself is advisory-only and capped at paper.
      const adviceEnvironment = "paper" as const;

      const requestedContextRefs = [
        { type: "journal_entry" as const, id: selectedEpisode.trade_episode_id },
        ...(selectedEpisode.strategy_id && selectedEpisode.artifact_version
          ? [{ type: "strategy" as const, id: selectedEpisode.strategy_id, version_id: selectedEpisode.artifact_version }]
          : []),
      ];

      const sourceRoute = `/management/personas/${encodeURIComponent(personaId)}?tab=tradeJournal`;
      const cutoffHint = Object.values(selectedEpisode.coverage ?? {})
        .map((item) => item.as_of)
        .filter((value) => Boolean(value) && !Number.isNaN(Date.parse(value)))
        .sort((left, right) => Date.parse(right) - Date.parse(left))[0]
        ?? selectedEpisode.closed_at
        ?? selectedEpisode.opened_at;

      const resolved = await interaction.resolveContext({
        context_refs: requestedContextRefs,
        environment: adviceEnvironment,
        source_route: sourceRoute,
        focused_object: { kind: "journal_entry", id: selectedEpisode.trade_episode_id },
        evidence_cutoff: cutoffHint,
        selected_persona_ids: participantIds,
        initial_mode: mode,
        return_route: sourceRoute,
      });
      const binding = resolved.data.context_binding;
      if (!resolved.data.verified || !binding) {
        throw new Error("The BFF did not verify the canonical paper advice context.");
      }
      if (binding.focused_object.kind !== "journal_entry"
        || binding.focused_object.id !== selectedEpisode.trade_episode_id
        || binding.journal_ref !== selectedEpisode.trade_episode_id
        || !binding.context_refs.some((ref) => ref.kind === "journal_entry" && ref.id === selectedEpisode.trade_episode_id)) {
        throw new Error("The BFF resolved a different journal entry than the selected trade.");
      }
      if (!binding.evidence_cutoff || Number.isNaN(Date.parse(binding.evidence_cutoff))) {
        throw new Error("The BFF did not return an authoritative context cutoff.");
      }
      const requestedStrategy = requestedContextRefs.find((ref) => ref.type === "strategy");
      const resolvedStrategies = binding.context_refs.filter((ref) => ref.kind === "strategy" && ref.version);
      if (requestedStrategy && (resolvedStrategies.length !== 1
        || resolvedStrategies[0].id !== requestedStrategy.id
        || resolvedStrategies[0].version !== requestedStrategy.version_id
        || binding.strategy_ref?.strategy_id !== requestedStrategy.id
        || binding.strategy_ref.version_id !== requestedStrategy.version_id)) {
        throw new Error("The resolver changed or ambiguously expanded the journal strategy id/version.");
      }
      const strategyRef = resolvedStrategies.length === 1 ? resolvedStrategies[0] : undefined;
      if (mode === "propose_action" && !strategyRef?.version) {
        throw new Error("Propose requires a resolver-verified immutable strategy id and version for this journal entry.");
      }
      if (binding.selected_persona_ids.length !== participantIds.length
        || binding.selected_persona_ids.some((id, index) => id !== participantIds[index])) {
        throw new Error("The resolver changed the selected Persona binding for this journal interaction.");
      }
      const workshopId = binding.workshop_id;
      const eligibility = await interaction.participants({
        workshop_id: workshopId,
        mode: mode === "compare" ? "consult" : mode,
        environment: binding.advice_environment,
      });
      const eligibleIds = new Set(eligibility.data.included.map((item) => item.persona_id));
      if (!participantIds.every((id) => eligibleIds.has(id))) {
        throw new Error("One or more selected Personas are not eligible for this journal context.");
      }
      const params = new URLSearchParams({
        mode,
        participants: participantIds.join(","),
        picker: "named",
        return_to: binding.return_route,
        return_label: `Trade Journal ${selectedEpisode.trade_episode_id}`,
        source_kind: "journal_entry",
        source_id: binding.focused_object.id,
        advice_environment: binding.advice_environment,
      });
      params.set("evidence_cutoff", binding.evidence_cutoff);
      if (strategyRef?.version) {
        params.set("target_strategy_id", strategyRef.id);
        params.set("target_strategy_version", strategyRef.version);
      }
      setSelectedEpisode(null); // Close the sheet
      navigate(`/agora/strategy-workshop/${encodeURIComponent(workshopId)}?${params.toString()}`);
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Failed to resolve workshop context"));
    } finally {
      setSubmittingCommand(false);
    }
  };

  const filteredEpisodes = episodes.filter(ep =>
    !searchQuery ||
    ep.instrument_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
    ep.trade_episode_id.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {/* Top Environment Banner */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3 rounded-lg border bg-card text-card-foreground">
        <div className="flex items-center gap-2">
          {bffMode === "live" ? (
            <div className="flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-destructive opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-destructive"></span>
              </span>
              <span className="text-xs font-semibold uppercase tracking-wider text-destructive">
                Live BFF Mode
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="inline-block h-2 w-2 rounded-full bg-blue-500"></span>
              <span className="text-xs font-semibold uppercase tracking-wider text-blue-500">
                Mock Mode (Sandbox)
              </span>
            </div>
          )}
          <span className="text-xs text-muted-foreground">|</span>
          <span className="text-xs text-muted-foreground">
            {degradedState === "complete" ? "All joins verified" : "Partial metadata coverage"}
          </span>
        </div>

        {/* Deep links */}
        <div className="flex flex-wrap gap-3">
          <Link
            to={
              personaId
                ? `/management/performance?tab=attribution&dimension=persona&persona=${encodeURIComponent(personaId)}`
                : "/management/performance?tab=attribution"
            }
            className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
          >
            <Activity className="h-3 w-3" /> Attribution
          </Link>
          <Link to="/management/evidence" className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300">
            <FileText className="h-3 w-3" /> Evidence
          </Link>
          <Link to="/management/lineage" className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300">
            <Database className="h-3 w-3" /> Lineage
          </Link>
          <Link to="/management/governance/memory" className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300">
            <Inbox className="h-3 w-3" /> Memory
          </Link>
          <Link to="/management/human-inbox" className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300">
            <AlertTriangle className="h-3 w-3" /> Human Gate
          </Link>
        </div>
      </div>

      {degradedState !== "complete" && (
        <div className="p-3 bg-amber-500/10 border border-amber-500/20 text-amber-500 rounded-md text-xs flex gap-2 items-start">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Some trade metadata references are missing in lineage:</div>
            <div className="mt-1 opacity-90">
              The Trade Journal is running in degraded state. Speculative logic or LLM assumptions will not be shown.
            </div>
          </div>
        </div>
      )}

      {/* Main Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(val) => {
          setActiveTab(val);
          setCursor(undefined);
          setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set("tab", "tradeJournal");
            if (val === "journal") {
              next.delete("journalTab");
              next.delete("lesson");
            } else {
              next.set("journalTab", val);
              if (val !== "reflections") next.delete("lesson");
            }
            return next;
          }, { replace: true });
        }}
        className="w-full"
      >
        <TabsList className="grid grid-cols-3 w-full max-w-[400px]">
          <TabsTrigger value="journal">Episodes</TabsTrigger>
          <TabsTrigger value="reflections">Reflections</TabsTrigger>
          <TabsTrigger value="patterns">Patterns</TabsTrigger>
        </TabsList>

        {/* Tab 1: Episodes list */}
        <TabsContent value="journal" className="space-y-4 pt-2">
          {/* Filters Bar */}
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search instrument or ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 text-sm"
              />
            </div>

            <div className="flex gap-2">
              <select
                value={envFilter}
                onChange={(e) => { setEnvFilter(e.target.value); setCursor(undefined); }}
                className="px-3 py-1.5 text-xs rounded-md border border-input bg-background"
              >
                <option value="">All Environments</option>
                <option value="paper">Paper Trading</option>
                <option value="live">Live Trading</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setCursor(undefined); }}
                className="px-3 py-1.5 text-xs rounded-md border border-input bg-background"
              >
                <option value="">All Statuses</option>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
                <option value="force_closed">Force Closed</option>
                <option value="reflected">Reflected</option>
                <option value="reflection_pending">Reflection Pending</option>
                <option value="reflection_failed">Reflection Failed</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center p-12"><Spinner className="h-6 w-6 text-muted-foreground" /></div>
          ) : error ? (
            <div className="p-8 text-center text-rose-500 border rounded-md border-rose-500/20 bg-rose-500/5 text-sm">{error}</div>
          ) : filteredEpisodes.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground text-sm border border-dashed rounded-md">No trade episodes found.</div>
          ) : (
            <div className="space-y-3">
              {/* Episodes Grid/Table */}
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border">
                      <th className="p-3 font-semibold text-muted-foreground">ID</th>
                      <th className="p-3 font-semibold text-muted-foreground">Instrument</th>
                      <th className="p-3 font-semibold text-muted-foreground">Side</th>
                      <th className="p-3 font-semibold text-muted-foreground">Status</th>
                      <th className="p-3 font-semibold text-muted-foreground">Qty</th>
                      <th className="p-3 font-semibold text-muted-foreground">VWAP</th>
                      <th className="p-3 font-semibold text-muted-foreground">Realized P&L</th>
                      <th className="p-3 font-semibold text-muted-foreground">Opened At</th>
                      <th className="p-3 font-semibold text-muted-foreground">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEpisodes.map((ep) => (
                      <tr
                        key={ep.trade_episode_id}
                        className="border-b border-border hover:bg-muted/20 cursor-pointer"
                        onClick={() => setSelectedEpisode(ep)}
                      >
                        <td className="p-3 font-mono text-[10px]">{ep.trade_episode_id}</td>
                        <td className="p-3 font-semibold">{ep.instrument_id}</td>
                        <td className="p-3">
                          <Badge variant="outline" className={ep.side === "long" ? "text-emerald-500 border-emerald-500/20" : "text-rose-500 border-rose-500/20"}>
                            {ep.side.toUpperCase()}
                          </Badge>
                        </td>
                        <td className="p-3">
                          <Badge variant="outline" className={statusBadgeStyles[ep.status]}>
                            {ep.status.replace("_", " ")}
                          </Badge>
                        </td>
                        <td className="p-3">{ep.filled_qty} / {ep.requested_qty}</td>
                        <td className="p-3 font-mono">{ep.vwap != null ? `$${ep.vwap.toFixed(1)}` : "—"}</td>
                        <td className={`p-3 font-mono font-semibold ${ep.realized_pnl > 0 ? "text-emerald-500" : ep.realized_pnl < 0 ? "text-rose-500" : "text-muted-foreground"}`}>
                          {ep.realized_pnl > 0 ? `+$${ep.realized_pnl.toLocaleString()}` : ep.realized_pnl < 0 ? `-$${Math.abs(ep.realized_pnl).toLocaleString()}` : "$0"}
                        </td>
                        <td className="p-3 text-muted-foreground">{safeDateTime(ep.opened_at)}</td>
                        <td className="p-3">
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {nextCursor && (
                <div className="flex justify-end pt-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={loading}
                    onClick={() => setCursor(nextCursor ?? undefined)}
                  >
                    Load More
                  </Button>
                </div>
              )}
            </div>
          )}
        </TabsContent>

        {/* Tab 2: Reflections List */}
        <TabsContent value="reflections" className="space-y-4 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {lessonActionDisabledReason ? (
              <div
                className="text-xs text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-md px-2.5 py-1.5 flex items-center gap-1.5"
                data-testid="lesson-write-access-notice"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{lessonActionDisabledReason}</span>
              </div>
            ) : <div />}
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={() => void loadData()}
              data-testid="reflections-refresh-button"
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
              {t("persona.tradeJournal.refresh")}
            </Button>
          </div>

          {loading ? (
            <div className="flex items-center justify-center p-12"><Spinner className="h-6 w-6 text-muted-foreground" /></div>
          ) : error ? (
            <div
              className="p-6 text-center text-rose-500 border rounded-md border-rose-500/20 bg-rose-500/5 text-sm space-y-3"
              role="alert"
              data-testid="reflections-load-error"
            >
              <div>{error}</div>
              <Button size="sm" variant="outline" onClick={() => void loadData()}>
                {t("actions.retry")}
              </Button>
            </div>
          ) : reflections.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground text-sm border border-dashed rounded-md">No reflections generated yet.</div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {reflections.map((ref) => (
                <Card key={ref.reflection_id} className="p-4 space-y-3">
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="text-xs text-muted-foreground font-mono">Reflection ID: {ref.reflection_id}</div>
                      <div className="text-sm font-semibold mt-1">Episode: {ref.trade_episode_id}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[10px]">{ref.trigger.replace("_", " ")}</Badge>
                      <Badge variant="outline" className="text-[10px] bg-indigo-500/10 text-indigo-400">{ref.model}</Badge>
                    </div>
                  </div>

                  <div className="text-xs text-muted-foreground bg-muted/40 p-2.5 rounded border">
                    <span className="font-semibold block mb-1">Attribution Analysis:</span>
                    {ref.attribution}
                  </div>

                  {ref.expected_vs_actual && (
                    <div className="text-xs space-y-1">
                      <span className="font-semibold text-muted-foreground">Expected vs Actual:</span>
                      <div className="pl-2 border-l border-border space-y-1 mt-1">
                        {ref.expected_vs_actual.thesis && <div><strong>Thesis:</strong> {ref.expected_vs_actual.thesis}</div>}
                        {ref.expected_vs_actual.sizing && <div><strong>Sizing:</strong> {ref.expected_vs_actual.sizing}</div>}
                        {ref.expected_vs_actual.risk_adherence && <div><strong>Risk:</strong> {ref.expected_vs_actual.risk_adherence}</div>}
                      </div>
                    </div>
                  )}

                  {ref.mistakes.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 items-center">
                      <span className="text-xs text-muted-foreground mr-1">Mistakes identified:</span>
                      {ref.mistakes.map((m, idx) => (
                        <Badge key={idx} variant="outline" className="text-[10px] bg-rose-500/10 text-rose-500 border-rose-500/20">{m}</Badge>
                      ))}
                    </div>
                  )}

                  {ref.lesson_candidates && ref.lesson_candidates.length > 0 && (
                    <div className="space-y-2 mt-2 pt-2 border-t border-border">
                      <span className="text-xs font-semibold text-muted-foreground block">
                        {t("persona.tradeJournal.proposedCandidates")}
                      </span>
                      {ref.lesson_candidates.map((c) => {
                        const canonicalId = canonicalLessonCandidateId(c);
                        const ownerStatus = resolveCandidateOwnerStatus(c);
                        const isFocused = Boolean(focusedLessonId && (focusedLessonId === canonicalId || focusedLessonId === c.id));
                        const showSubmitGovernance = canSubmitGovernanceReview(c, ownerStatus);
                        const endorseAllowed = canEndorseCandidate(c, ownerStatus);
                        const gov = c.governance_review;
                        const govNotice = gov ? governanceReviewNotice(gov, t) : null;
                        const govDecisionId = gov?.decision_id?.trim() || "";
                        const receipt = c.receipt;
                        const receiptAuditId = receipt?.audit_receipt_id?.trim() || "";
                        const statusBadgeText =
                          ownerStatus.kind === "unavailable"
                            ? t("persona.tradeJournal.states.ownerUnavailable")
                            : ownerStatus.kind === "missing"
                              ? t("persona.tradeJournal.states.ownerStateMissing")
                              : lessonStateLabel(ownerStatus.state, t);
                        const statusBadgeClass =
                          ownerStatus.kind === "unavailable"
                            ? "bg-rose-500/10 text-rose-500 border-rose-500/20"
                            : ownerStatus.kind === "missing"
                              ? "bg-amber-500/10 text-amber-600 border-amber-500/20"
                              : (lessonStateBadgeStyles[ownerStatus.state] ?? lessonStateBadgeStyles.unknown);

                        return (
                          <div
                            key={canonicalId}
                            data-testid={`lesson-candidate-${canonicalId}`}
                            data-review-state={ownerStatus.kind === "pending" || ownerStatus.kind === "handled" ? ownerStatus.state : ownerStatus.kind}
                            data-focused={isFocused ? "true" : "false"}
                            className={`p-3 rounded bg-muted/60 border text-xs space-y-2 ${isFocused ? "ring-2 ring-primary/60 border-primary/50" : ""}`}
                          >
                            <div className="flex flex-col sm:flex-row justify-between items-start gap-3">
                              <div className="space-y-1 min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {c.scope ? <Badge variant="outline" className="text-[9px] uppercase">{c.scope}</Badge> : null}
                                  <Badge
                                    variant="outline"
                                    className={`text-[10px] ${statusBadgeClass}`}
                                    data-testid={`lesson-state-badge-${canonicalId}`}
                                  >
                                    {statusBadgeText}
                                  </Badge>
                                  {c.reflection_version != null && String(c.reflection_version).trim() ? (
                                    <Badge variant="outline" className="text-[9px]">
                                      {t("persona.tradeJournal.reflectionVersion", { version: String(c.reflection_version) })}
                                    </Badge>
                                  ) : null}
                                  {c.target_env ? (
                                    <Badge variant="outline" className="text-[9px]">
                                      {t("persona.tradeJournal.targetEnv", { env: c.target_env })}
                                    </Badge>
                                  ) : null}
                                  {isFocused ? (
                                    <Badge variant="secondary" className="text-[9px]">
                                      {t("persona.tradeJournal.focusedCandidate")}
                                    </Badge>
                                  ) : null}
                                  <span className="font-mono text-[9px] text-muted-foreground break-all">{canonicalId}</span>
                                </div>
                                {c.proposed_change ? <div className="text-sm font-medium">{c.proposed_change}</div> : null}
                                <div className="text-[10px] text-muted-foreground">
                                  {t("persona.tradeJournal.confidenceLabel", {
                                    value: typeof c.confidence === "number" && Number.isFinite(c.confidence) && c.confidence >= 0 && c.confidence <= 1
                                      ? `${(c.confidence * 100).toFixed(0)}%`
                                      : "—",
                                  })}
                                </div>
                              </div>

                              {ownerStatus.kind === "pending" && hasOperatorRole ? (
                                <div className="flex flex-wrap gap-1.5 shrink-0" data-testid={`lesson-actions-${canonicalId}`}>
                                  {showSubmitGovernance ? (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      className="h-6 text-[10px] px-2"
                                      disabled={submittingCommand || !canSubmitLessonCommand}
                                      title={lessonActionDisabledReason ?? undefined}
                                      onClick={() => openSubmitReviewDialog(c)}
                                    >
                                      {t("persona.tradeJournal.governance.submitAction")}
                                    </Button>
                                  ) : null}
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    className="h-6 text-[10px] px-2"
                                    disabled={submittingCommand || !canSubmitLessonCommand}
                                    title={lessonActionDisabledReason ?? undefined}
                                    onClick={() => openDecideDialog(c, "rejected")}
                                  >
                                    {t("actions.reject")}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 text-[10px] px-2"
                                    disabled={submittingCommand || !canSubmitLessonCommand}
                                    title={lessonActionDisabledReason ?? undefined}
                                    onClick={() => openDecideDialog(c, "quarantined")}
                                  >
                                    {t("agora.learning.memory.quarantine")}
                                  </Button>
                                  <Button
                                    size="sm"
                                    className="h-6 text-[10px] px-2 bg-emerald-600 hover:bg-emerald-500 text-white border-none"
                                    disabled={submittingCommand || !canSubmitLessonCommand || !endorseAllowed}
                                    title={
                                      lessonActionDisabledReason
                                        ?? (!endorseAllowed ? t("persona.tradeJournal.governance.endorseBlockedHint") : undefined)
                                    }
                                    onClick={() => openDecideDialog(c, "endorsed")}
                                  >
                                    {t("persona.tradeJournal.decisions.endorsed")}
                                  </Button>
                                </div>
                              ) : null}
                            </div>

                            {ownerStatus.kind === "unavailable" ? (
                              <div
                                className="p-2 rounded border border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] flex items-start gap-1.5"
                                role="alert"
                                data-testid={`lesson-owner-unavailable-${canonicalId}`}
                              >
                                <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                                <span>{t("persona.tradeJournal.ownerFeedback.memoryUnavailable", { reason: ownerStatus.reason })}</span>
                              </div>
                            ) : null}

                            {ownerStatus.kind === "missing" ? (
                              <div
                                className="p-2 rounded border border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] flex items-start gap-1.5"
                                role="status"
                                data-testid={`lesson-owner-missing-${canonicalId}`}
                              >
                                <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                                <span>{t("persona.tradeJournal.ownerFeedback.memoryMissing", { reason: ownerStatus.reason })}</span>
                              </div>
                            ) : null}

                            {govNotice && ownerStatus.kind === "pending" ? (
                              <div
                                className={`p-2 rounded border text-[11px] flex flex-wrap items-center justify-between gap-2 ${governanceToneStyles[govNotice.tone]}`}
                                data-testid={`lesson-governance-review-${canonicalId}`}
                              >
                                <span>{govNotice.text}</span>
                                {govDecisionId ? (
                                  <Link
                                    to={governanceApprovalHref(govDecisionId)}
                                    onClick={() => focusLessonInUrl(canonicalId)}
                                    className="inline-flex items-center gap-1 font-medium underline underline-offset-2 shrink-0"
                                    data-testid={`lesson-governance-link-${canonicalId}`}
                                  >
                                    <span>{t("persona.tradeJournal.governance.openApproval")}</span>
                                    <span className="font-mono text-[10px]">({govDecisionId})</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </Link>
                                ) : null}
                              </div>
                            ) : ownerStatus.kind === "handled" && govDecisionId ? (
                              <div
                                className="p-2 rounded border border-border bg-muted/40 text-muted-foreground text-[11px] flex flex-wrap items-center justify-between gap-2"
                                data-testid={`lesson-governance-review-${canonicalId}`}
                              >
                                <span>{t("persona.tradeJournal.receipt.governanceDecisionId", { id: govDecisionId })}</span>
                                <Link
                                  to={governanceApprovalHref(govDecisionId)}
                                  onClick={() => focusLessonInUrl(canonicalId)}
                                  className="inline-flex items-center gap-1 font-medium underline underline-offset-2 shrink-0"
                                  data-testid={`lesson-governance-link-${canonicalId}`}
                                >
                                  <span>{t("persona.tradeJournal.governance.openApproval")}</span>
                                  <ExternalLink className="h-3 w-3" />
                                </Link>
                              </div>
                            ) : null}

                            {receipt ? (
                              <div
                                className="p-2.5 rounded border border-border bg-background/70 text-[11px] space-y-1"
                                data-testid={`lesson-receipt-${canonicalId}`}
                              >
                                <div className="font-semibold text-foreground">{t("persona.tradeJournal.receipt.title")}</div>
                                <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                                  {receipt.action ? (
                                    <span>
                                      <strong>{t("persona.tradeJournal.receipt.action")}:</strong> {decisionActionLabel(receipt.action, t)}
                                    </span>
                                  ) : null}
                                  {receipt.operator_id ? (
                                    <span>
                                      <strong>{t("persona.tradeJournal.receipt.operator")}:</strong> <span className="font-mono">{receipt.operator_id}</span>
                                    </span>
                                  ) : null}
                                  {receipt.decided_at ? (
                                    <span>
                                      <strong>{t("persona.tradeJournal.receipt.decidedAt")}:</strong> {safeDateTime(receipt.decided_at)}
                                    </span>
                                  ) : null}
                                  {receiptAuditId ? (
                                    <span>
                                      <strong>{t("persona.tradeJournal.receipt.auditReceiptId")}:</strong>{" "}
                                      {receiptAuditId === govDecisionId && govDecisionId ? (
                                        <Link
                                          to={governanceApprovalHref(govDecisionId)}
                                          onClick={() => focusLessonInUrl(canonicalId)}
                                          className="font-mono underline underline-offset-2"
                                        >
                                          {receiptAuditId}
                                        </Link>
                                      ) : (
                                        <span className="font-mono">{receiptAuditId}</span>
                                      )}
                                    </span>
                                  ) : null}
                                </div>
                                {receipt.reason ? (
                                  <div className="text-foreground">
                                    <strong>{t("persona.tradeJournal.receipt.reason")}:</strong> {receipt.reason}
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Tab 3: Patterns List */}
        <TabsContent value="patterns" className="space-y-4 pt-2">
          {loading ? (
            <div className="flex items-center justify-center p-12"><Spinner className="h-6 w-6 text-muted-foreground" /></div>
          ) : patterns.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground text-sm border border-dashed rounded-md">No saved multi-episode reviews yet.</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {patterns.map((pat) => (
                <Card key={pat.reflection_id} className="p-4 space-y-3">
                  <div className="text-xs text-muted-foreground font-mono">{pat.reflection_id}</div>
                  <div className="flex gap-2">
                    <Badge variant="outline">{pat.review_state}</Badge>
                    <Badge variant="outline">{pat.model}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{pat.attribution}</p>
                  {Array.isArray(pat.mistakes) && pat.mistakes.every((item) => typeof item === "string") ? (
                    <ul className="text-xs list-disc pl-4">
                      {pat.mistakes.map((mistake, index) => <li key={index}>{mistake}</li>)}
                    </ul>
                  ) : <p className="text-xs text-muted-foreground">Mistake analysis unavailable.</p>}
                  <div className="text-xs text-muted-foreground">
                    Saved {safeDateTime(pat.generated_at)} · Facts: {pat.facts_snapshot_ref}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Episode Detail Drawer (Sheet) */}
      <Sheet open={selectedEpisode !== null} onOpenChange={(open) => !open && setSelectedEpisode(null)}>
        <SheetContent className="w-full sm:max-w-[600px] overflow-y-auto bg-card text-card-foreground border-l border-border">
          {selectedEpisode && (
            <div className="space-y-6">
              <SheetHeader>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className={selectedEpisode.side === "long" ? "text-emerald-500 border-emerald-500/20" : "text-rose-500 border-rose-500/20"}>
                    {selectedEpisode.side.toUpperCase()}
                  </Badge>
                  <Badge variant="outline" className={statusBadgeStyles[selectedEpisode.status]}>
                    {selectedEpisode.status.replace("_", " ")}
                  </Badge>
                </div>
                <SheetTitle className="text-xl font-bold flex items-center justify-between mt-1">
                  <span>{selectedEpisode.instrument_id} Detail</span>
                  <span className="font-mono text-xs text-muted-foreground">{selectedEpisode.trade_episode_id}</span>
                </SheetTitle>
                <SheetDescription>
                  Persona trade episode lifecycle and reflection telemetry
                </SheetDescription>
              </SheetHeader>

              {/* Rationale Section */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b pb-1">Thesis & Rationale</h3>
                {selectedEpisode.thesis ? (
                  <div className="space-y-2 text-xs">
                    <p className="text-sm italic">{selectedEpisode.thesis}</p>
                    <div className="grid grid-cols-2 gap-2 mt-1 bg-muted/40 p-2.5 rounded">
                      <div>
                        <strong>Catalyst:</strong> {selectedEpisode.expected_catalyst || "—"}
                      </div>
                      <div>
                        <strong>Invalidation:</strong> {selectedEpisode.invalidation_conditions || "—"}
                      </div>
                      <div>
                        <strong>Horizon:</strong> {selectedEpisode.time_horizon || "—"}
                      </div>
                      <div>
                        <strong>Confidence:</strong> {selectedEpisode.confidence ? `${(selectedEpisode.confidence * 100).toFixed(0)}%` : "—"}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground italic">Thesis rationale details unavailable in lineage.</div>
                )}
              </div>

              {/* Execution Summary */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b pb-1">Execution Metrics</h3>
                <div className="grid grid-cols-3 gap-2.5 text-xs">
                  <div className="p-2.5 border rounded">
                    <span className="text-muted-foreground text-[10px] block">VWAP Price</span>
                    <span className="font-mono font-semibold">{selectedEpisode.vwap != null ? `$${selectedEpisode.vwap.toFixed(1)}` : "—"}</span>
                  </div>
                  <div className="p-2.5 border rounded">
                    <span className="text-muted-foreground text-[10px] block">Filled Qty</span>
                    <span className="font-semibold">{selectedEpisode.filled_qty}</span>
                  </div>
                  <div className="p-2.5 border rounded">
                    <span className="text-muted-foreground text-[10px] block">Rejects</span>
                    <span className={`font-semibold ${selectedEpisode.rejects > 0 ? "text-rose-500" : ""}`}>{selectedEpisode.rejects}</span>
                  </div>
                  <div className="p-2.5 border rounded">
                    <span className="text-muted-foreground text-[10px] block">Fees</span>
                    <span className="font-mono">{selectedEpisode.fees != null ? `$${selectedEpisode.fees.toFixed(1)}` : "—"}</span>
                  </div>
                  <div className="p-2.5 border rounded">
                    <span className="text-muted-foreground text-[10px] block">Slippage</span>
                    <span className="font-mono">{selectedEpisode.slippage != null ? `$${selectedEpisode.slippage.toFixed(1)}` : "—"}</span>
                  </div>
                  <div className="p-2.5 border rounded">
                    <span className="text-muted-foreground text-[10px] block">Holding Duration</span>
                    <span className="font-semibold">{selectedEpisode.holding_duration ? `${(selectedEpisode.holding_duration / 3600).toFixed(1)} hours` : "—"}</span>
                  </div>
                </div>
              </div>

              {/* Outcomes Section */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b pb-1">Valuation & P&L</h3>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-3 border rounded flex flex-col justify-center">
                    <span className="text-muted-foreground text-[10px]">Realized P&L</span>
                    <span className={`text-lg font-bold font-mono ${selectedEpisode.realized_pnl > 0 ? "text-emerald-500" : selectedEpisode.realized_pnl < 0 ? "text-rose-500" : "text-muted-foreground"}`}>
                      {selectedEpisode.realized_pnl > 0 ? `+$${selectedEpisode.realized_pnl.toLocaleString()}` : selectedEpisode.realized_pnl < 0 ? `-$${Math.abs(selectedEpisode.realized_pnl).toLocaleString()}` : "$0"}
                    </span>
                  </div>
                  <div className="p-3 border rounded flex flex-col justify-center">
                    <span className="text-muted-foreground text-[10px]">MFE / MAE</span>
                    <span className="text-lg font-bold font-mono text-muted-foreground">
                      <span className="text-emerald-500">+{selectedEpisode.mfe}%</span> / <span className="text-rose-500">{selectedEpisode.mae}%</span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Timeline Indicator */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b pb-1">Lifecycle Timeline</h3>
                {selectedEpisode.timeline && selectedEpisode.timeline.length > 0 ? (
                  <div className="space-y-3.5 pl-3 border-l border-border text-xs relative">
                    {selectedEpisode.timeline.map((evt, idx) => (
                      <div key={evt.event_id || idx} className="relative">
                        <div className="absolute -left-[16.5px] top-1 h-2 w-2 rounded-full bg-blue-500 border border-card"></div>
                        <div className="font-semibold flex items-center justify-between">
                          <span className="capitalize">{evt.event_type.replace("_", " ")}</span>
                          <span className="text-[10px] text-muted-foreground font-mono">{safeDateTime(evt.occurred_at)}</span>
                        </div>
                        {evt.actor && (
                          <div className="text-[10px] text-muted-foreground">Actor: {evt.actor}</div>
                        )}
                        {evt.details && Object.keys(evt.details).length > 0 && (
                          <div className="mt-1 text-[10px] text-muted-foreground bg-muted/40 p-1.5 rounded font-mono overflow-x-auto">
                            {JSON.stringify(evt.details, null, 2)}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground italic">Timeline log empty.</div>
                )}
              </div>

              {/* Reflection telemetry */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b pb-1">Persona Reflection Telemetry</h3>

                {selectedEpisode.status === "reflection_pending" && (
                  <div className="p-3 bg-orange-500/10 border border-orange-500/20 text-orange-500 rounded-md text-xs flex gap-2 items-center justify-between">
                    <span>Reflection pipeline pending execution. Waiting for final watermarks.</span>
                  </div>
                )}

                {selectedEpisode.status === "reflection_failed" && (
                  <div className="p-3 bg-red-500/10 border border-red-500/20 text-red-500 rounded-md text-xs flex flex-col sm:flex-row gap-2 items-start sm:items-center justify-between">
                    <span>Reflection generation failed due to timeout or missing joins.</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setRetryDialogOpen(true)}
                      className="border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-500 font-semibold"
                    >
                      <RotateCcw className="h-3 w-3 mr-1" /> Retry Reflection
                    </Button>
                  </div>
                )}

                {selectedEpisode.status === "reflected" && selectedEpisode.reflection_summary && (
                  <div className="p-3 bg-teal-500/10 border border-teal-500/20 text-teal-500 rounded-md text-xs space-y-1">
                    <span className="font-semibold block uppercase text-[10px]">Summary:</span>
                    <p>{selectedEpisode.reflection_summary}</p>
                  </div>
                )}
              </div>

              {/* Canonical contextual Persona Workshop actions (PINT-015). */}
              <div className="space-y-3 pt-3 border-t">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b pb-1">Ask Personas about this trade</h3>
                <div className="flex flex-col gap-3.5 bg-slate-50/50 p-3 rounded-lg border">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="group" aria-label="Trade journal Persona actions">
                    {([
                      ["ask", "Ask"],
                      ["challenge", "Challenge"],
                      ["compare", "Compare"],
                      ["propose_action", "Propose"],
                      ["reflect", "Reflect"],
                    ] as const).map(([mode, label]) => (
                      <Button
                        aria-label={`${label} Personas about trade ${selectedEpisode.trade_episode_id}`}
                        className="text-xs font-semibold"
                        disabled={submittingCommand || !writeAccess.interactionAllowed || (mode === "compare" && !selectedAltPersona)}
                        key={mode}
                        onClick={() => void handleJournalInteraction(
                          mode,
                          mode === "compare" ? [selectedEpisode.persona_id, selectedAltPersona] : [selectedEpisode.persona_id],
                        )}
                        size="sm"
                        title={mode === "compare" && !selectedAltPersona ? "Select a comparison Persona below." : writeAccess.interactionDisabledReason ?? undefined}
                        variant="outline"
                      >
                        {label}
                      </Button>
                    ))}
                  </div>

                  {/* Comparison Persona selection is preserved in the canonical deep link. */}
                  <div className="flex items-center gap-2 text-xs">
                    <label className="text-muted-foreground shrink-0" htmlFor="journal-comparison-persona">Comparison Persona:</label>
                    <select
                      id="journal-comparison-persona"
                      value={selectedAltPersona}
                      onChange={(e) => setSelectedAltPersona(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-input bg-background"
                      disabled={submittingCommand || !writeAccess.interactionAllowed}
                    >
                      <option value="">Select Persona...</option>
                      {allPersonas
                        .filter((p) => p.persona_id !== selectedEpisode.persona_id)
                        .map((p) => (
                          <option key={p.persona_id} value={p.persona_id}>
                            {p.display_name || p.name || p.persona_id}
                          </option>
                        ))}
                    </select>
                  </div>
                  {writeAccess.interactionDisabledReason ? (
                    <p className="text-[11px] font-semibold text-amber-700" data-testid="trade-journal-interaction-disabled-reason">
                      {writeAccess.interactionDisabledReason}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Retry Reflection Dialog */}
      <Dialog open={retryDialogOpen} onOpenChange={setRetryDialogOpen}>
        <DialogContent className="bg-card text-card-foreground border border-border">
          <DialogHeader>
            <DialogTitle>Retry Reflection Pipeline</DialogTitle>
            <DialogDescription>
              Submit a manual retry command to trigger the reflection worker using the facts snapshot.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <label className="text-xs font-medium text-muted-foreground">Reason for retry request:</label>
            <Textarea
              placeholder="Provide a justification for retrying the reflection (e.g., joins have settled, database restated)..."
              value={retryReason}
              onChange={(e) => setRetryReason(e.target.value)}
              className="text-xs"
            />
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setRetryDialogOpen(false)}>Cancel</Button>
            <Button
              size="sm"
              onClick={handleRetryReflection}
              disabled={submittingCommand}
              className="bg-indigo-600 hover:bg-indigo-500 text-white border-none"
            >
              Submit Command
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Submit Lesson for Governance Review Dialog */}
      <Dialog
        open={submitReviewDialogOpen}
        onOpenChange={(open) => {
          setSubmitReviewDialogOpen(open);
          if (!open) {
            setSubmitReviewError(null);
            setSubmitReviewAttemptKey(null);
          }
        }}
      >
        <DialogContent className="bg-card text-card-foreground border border-border">
          <DialogHeader>
            <DialogTitle>{t("persona.tradeJournal.dialogs.submitReviewTitle")}</DialogTitle>
            <DialogDescription>
              {t("persona.tradeJournal.dialogs.submitReviewDesc")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="text-xs p-2 bg-muted rounded border font-mono break-all">
              {t("persona.tradeJournal.dialogs.lessonIdLabel", {
                id: selectedCandidate ? canonicalLessonCandidateId(selectedCandidate) : "",
              })}
            </div>
            {selectedCandidate?.proposed_change ? (
              <div className="text-xs text-muted-foreground">{selectedCandidate.proposed_change}</div>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-muted-foreground" htmlFor="submit-review-reason">
                {t("persona.tradeJournal.dialogs.submitReviewReasonLabel")}
              </label>
              <Textarea
                id="submit-review-reason"
                placeholder={t("persona.tradeJournal.dialogs.submitReviewReasonPlaceholder")}
                value={submitReviewReason}
                onChange={(e) => {
                  setSubmitReviewReason(e.target.value);
                  setSubmitReviewAttemptKey(null);
                  setSubmitReviewError(null);
                }}
                className="text-xs"
              />
            </div>
            {submitReviewError ? (
              <div
                className="p-2 rounded border border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs"
                role="alert"
                data-testid="submit-review-dialog-error"
              >
                {submitReviewError}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setSubmitReviewDialogOpen(false)}>
              {t("actions.cancel")}
            </Button>
            <Button
              size="sm"
              onClick={() => void handleSubmitLessonReview()}
              disabled={submittingCommand || !canSubmitLessonCommand}
              className="bg-indigo-600 hover:bg-indigo-500 text-white border-none"
              data-testid="submit-review-confirm-button"
            >
              {t("persona.tradeJournal.dialogs.submitReviewConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Lesson Decide Dialog */}
      <Dialog
        open={decideDialogOpen}
        onOpenChange={(open) => {
          setDecideDialogOpen(open);
          if (!open) {
            setDecideError(null);
            setDecideAttemptKey(null);
          }
        }}
      >
        <DialogContent className="bg-card text-card-foreground border border-border">
          <DialogHeader>
            <DialogTitle>
              {t("persona.tradeJournal.dialogs.decideTitle", {
                decision: decisionActionLabel(decideDecision, t),
              })}
            </DialogTitle>
            <DialogDescription>
              {t("persona.tradeJournal.dialogs.decideDesc")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="text-xs p-2 bg-muted rounded border font-mono break-all">
              {t("persona.tradeJournal.dialogs.lessonIdLabel", {
                id: selectedCandidate ? canonicalLessonCandidateId(selectedCandidate) : "",
              })}
            </div>

            {decideDecision === "endorsed"
            && selectedCandidate?.governance_review?.required === true
            && selectedCandidate.governance_review.decision_id?.trim() ? (
              <div
                className="text-xs p-2 rounded border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 flex flex-wrap items-center justify-between gap-2"
                data-testid="decide-dialog-verified-governance"
              >
                <div>
                  <span className="font-semibold">{t("persona.tradeJournal.dialogs.verifiedGovernanceLabel")}</span>{" "}
                  <span className="font-mono">{selectedCandidate.governance_review.decision_id.trim()}</span>
                </div>
                <Link
                  to={governanceApprovalHref(selectedCandidate.governance_review.decision_id.trim())}
                  className="inline-flex items-center gap-1 underline underline-offset-2"
                >
                  {t("persona.tradeJournal.governance.openApproval")}
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            ) : null}

            {decideDecision === "endorsed" && requiresDeploymentPlanInput(selectedCandidate) ? (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-muted-foreground" htmlFor="decide-deployment-plan-ref">
                  {t("persona.tradeJournal.dialogs.deploymentPlanLabel", {
                    env: String(selectedCandidate?.target_env ?? ""),
                  })}
                </label>
                <Input
                  id="decide-deployment-plan-ref"
                  placeholder={t("persona.tradeJournal.dialogs.deploymentPlanPlaceholder")}
                  value={decideDeploymentPlanRef}
                  onChange={(e) => {
                    setDecideDeploymentPlanRef(e.target.value);
                    setDecideAttemptKey(null);
                    setDecideError(null);
                  }}
                  className="text-xs font-mono"
                />
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-muted-foreground" htmlFor="decide-variance-attribution">
                {t("persona.tradeJournal.dialogs.varianceLabel")}
              </label>
              <select
                id="decide-variance-attribution"
                value={varianceAttribution}
                onChange={(e) => {
                  setVarianceAttribution(e.target.value);
                  setDecideAttemptKey(null);
                }}
                className="w-full p-2 text-xs rounded border border-input bg-card text-card-foreground"
              >
                <option value="">Select Category...</option>
                <option value="market_noise">Market Noise</option>
                <option value="thesis">Thesis</option>
                <option value="signal_data">Signal/Data</option>
                <option value="timing">Timing</option>
                <option value="sizing">Sizing</option>
                <option value="execution">Execution</option>
                <option value="risk_policy">Risk Policy</option>
                <option value="persona_reasoning">Persona Reasoning</option>
                <option value="human_override">Human Override</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-muted-foreground" htmlFor="decide-lesson-reason">
                {t("persona.tradeJournal.dialogs.reasonLabel")}
              </label>
              <Textarea
                id="decide-lesson-reason"
                placeholder={t("persona.tradeJournal.dialogs.reasonPlaceholder")}
                value={decideReason}
                onChange={(e) => {
                  setDecideReason(e.target.value);
                  setDecideAttemptKey(null);
                  setDecideError(null);
                }}
                className="text-xs"
              />
            </div>

            {decideError ? (
              <div
                className="p-2 rounded border border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs"
                role="alert"
                data-testid="decide-dialog-error"
              >
                {decideError}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setDecideDialogOpen(false)}>
              {t("actions.cancel")}
            </Button>
            <Button
              size="sm"
              onClick={() => void handleDecideLesson()}
              disabled={submittingCommand || !canSubmitLessonCommand}
              data-testid="decide-confirm-button"
              className={decideDecision === "rejected" ? "bg-rose-600 hover:bg-rose-500 text-white border-none" : decideDecision === "quarantined" ? "bg-amber-600 hover:bg-amber-500 text-white border-none" : "bg-emerald-600 hover:bg-emerald-500 text-white border-none"}
            >
              {t("persona.tradeJournal.dialogs.submitCommand")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
