import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { safeDateTime } from "@/lib/utils";
import { useLocation, useNavigate, useParams, Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { bffV1, idempotencyKey } from "@/lib/bff-v1";
import { canonicalCenterUrl } from "@/management/navigation/managementRouteManifest";
import { tradeJourneyHref } from "@/management/navigation/tradeJourneyLinks";
import {
  extractPaperTradingHumanGateError,
  getPersonaManagement,
  patchPersonaRisk,
  resolvePersonaPaperTradingControl,
  runPersonaAction,
  setPaperRuntimePaused,
  waitForPaperRuntimeReadback,
  type PaperRiskTier,
  type PersonaManagementEnvelope,
} from "@/lib/bff-v1/personas";
import { commandReceiptDescription } from "@/lib/bff-v1/commandReceipt";
import { useT } from "@/platform/hooks";
import { usePermissions } from "@/lib/usePermissions";
import { useMe } from "@/lib/v4/session/me";
import type { Persona, Strategy, AuditEvent } from "@/lib/bff-v1";
import { ArrowLeft, Pause, Play, Edit, Archive, Inbox, MoreHorizontal, Loader2 } from "lucide-react";
import { ObjectDetailLayout, Section, Field } from "./ObjectDetailLayout";
import { DataTable } from "@/platform/components/DataTable";
import { StatusBadge } from "@/platform/components/StatusBadge";
import { RiskBadge } from "@/platform/components/RiskBadge";
import { StatCard } from "@/platform/components/StatCard";
import { HighRiskConfirm } from "@/platform/components/HighRiskConfirm";
import { toast } from "sonner";
import { NonProductionActionButton } from "@/management/components/NonProductionActionButton";
import {
  PersonaRiskPolicyPanel,
  classifyRiskPolicyStatus,
  evaluatePaperPersonaRiskEditAccess,
  isPaperPersonaScope,
  resolveInitialEditorRiskTier,
} from "../components/detail/PersonaRiskPolicyPanel";
import { RoutePolicyPreview } from "../components/detail/RoutePolicyPreview";
import { PermissionMatrixEmbed } from "../components/detail/PermissionMatrixEmbed";
import { ActivityMonitor } from "../components/detail/ActivityMonitor";
import { MemoryGovernanceQueue } from "../components/detail/MemoryGovernanceQueue";
import { PersonaTradeJournalTab } from "../components/detail/PersonaTradeJournalTab";
import { PersonaIdentityTab } from "../components/detail/PersonaIdentityTab";
import { PersonaWorkspaceTab } from "../components/detail/PersonaWorkspaceTab";
import { PersonaCapitalBindingTab } from "../components/detail/PersonaCapitalBindingTab";
import { PersonaStrategyOwnershipTab } from "../components/detail/PersonaStrategyOwnershipTab";
import { PersonaPolicyViolationsTab } from "../components/detail/PersonaPolicyViolationsTab";
import { PersonaEvaluationsTab } from "../components/detail/PersonaEvaluationsTab";
import { PersonaVersionHistoryTab } from "../components/detail/PersonaVersionHistoryTab";
import { resolvePersonaForDetail } from "./personaDetailData";
import { PersonaStrategyPoolPanel } from "../components/persona/PersonaStrategyPoolPanel";
import { PersonaCyclePanel } from "../components/persona/PersonaCyclePanel";
import { PersonaMeetingsPanel } from "../components/persona/PersonaMeetingsPanel";
import { PersonaReadinessCard } from "../components/persona/PersonaReadinessCard";
import { useAgoraWriteAccess } from "@/agora/useAgoraWriteAccess";
import { useLiveDetail } from "@/lib/bff-v1/useLiveDetail";

export const TRADING_PULSE_RETURN_HREF = "/management/trading-pulse";

/**
 * FE-REGISTRY-LISTS-CURRENT-FIRST-20261125: the BFF sends `successRate: null`
 * when no win rate was recorded; show "no data", never 0%.
 */
export function personaWinRateDisplay(value: unknown, noData: string): string {
  return typeof value === "number" && Number.isFinite(value) ? `${(value * 100).toFixed(0)}%` : noData;
}

export function resolvePersonaTradingPulseReturnHref(state: unknown): string | null {
  if (!state || typeof state !== "object" || Array.isArray(state)) return null;
  const candidate = (state as { returnTo?: unknown }).returnTo;
  return candidate === TRADING_PULSE_RETURN_HREF ? TRADING_PULSE_RETURN_HREF : null;
}

export const personaHumanInboxUrl = (personaId: string) =>
  `/management/human-inbox?persona=${encodeURIComponent(personaId)}`;

export const PersonaDetail = () => {
  const { id } = useParams();
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: p, setData: setP, loadState } = useLiveDetail<Persona>(
    id,
    (entityId) => resolvePersonaForDetail(entityId),
    { kinds: ["personas"] },
  );
  const [routed, setRouted] = useState<Strategy[]>([]);
  const [routedState, setRoutedState] = useState<"loading" | "ready" | "error">("loading");
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [auditState, setAuditState] = useState<"loading" | "ready" | "error">("loading");
  const [management, setManagement] = useState<PersonaManagementEnvelope | null>(null);
  const [managementState, setManagementState] = useState<"loading" | "ready" | "error">("loading");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [retireOpen, setRetireOpen] = useState(false);
  // Each opened confirmation gets its own session; a dialog callback can only
  // close the session it was rendered for, so a stale completion from a
  // previous persona cannot close a newer confirmation.
  const [tradingConfirm, setTradingConfirm] = useState<{ mode: "pause" | "resume"; session: number } | null>(null);
  const tradingConfirmSessionRef = useRef(0);
  const [tradingPending, setTradingPending] = useState<"pausing" | "resuming" | null>(null);
  const tradingPendingRef = useRef<"pausing" | "resuming" | null>(null);
  const tradingWaitAbortRef = useRef<AbortController | null>(null);
  const [tradingError, setTradingError] = useState<string | null>(null);
  const [riskEditorOpen, setRiskEditorOpen] = useState(false);
  const [selectedRiskTier, setSelectedRiskTier] = useState<PaperRiskTier>("low");
  const [riskSaving, setRiskSaving] = useState(false);
  const [riskSaveError, setRiskSaveError] = useState<string | null>(null);
  const riskSavingRef = useRef(false);
  const riskIdemKeyRef = useRef<string>(idempotencyKey());
  const riskIdemTierRef = useRef<PaperRiskTier | null>(null);
  const riskOperationRef = useRef({ personaId: id, generation: 0 });
  const tradingOperationRef = useRef({ personaId: id, generation: 0 });
  const { can } = usePermissions();
  const { me, loading: meLoading, error: meError } = useMe();
  const writeAccess = useAgoraWriteAccess();
  const canRetire = can("archive");
  const canEditPermission = can("edit");

  useLayoutEffect(() => {
    // Invalidate before the new route can interact with shared save/key refs.
    riskOperationRef.current = { personaId: id, generation: riskOperationRef.current.generation + 1 };
    setRiskEditorOpen(false);
    setRiskSaving(false);
    setRiskSaveError(null);
    riskSavingRef.current = false;
    riskIdemKeyRef.current = idempotencyKey();
    riskIdemTierRef.current = null;
    tradingOperationRef.current = { personaId: id, generation: tradingOperationRef.current.generation + 1 };
    tradingWaitAbortRef.current?.abort();
    tradingWaitAbortRef.current = null;
    tradingPendingRef.current = null;
    setTradingPending(null);
    setTradingConfirm(null);
    setTradingError(null);
    return () => {
      riskOperationRef.current = { personaId: undefined, generation: riskOperationRef.current.generation + 1 };
      tradingOperationRef.current = { personaId: undefined, generation: tradingOperationRef.current.generation + 1 };
      tradingWaitAbortRef.current?.abort();
      tradingWaitAbortRef.current = null;
      tradingPendingRef.current = null;
    };
  }, [id]);

  useEffect(() => {
    if (!p || riskEditorOpen || riskSavingRef.current) return;
    setSelectedRiskTier(resolveInitialEditorRiskTier(p));
  }, [p, riskEditorOpen]);

  useEffect(() => {
    let cancelled = false;
    if (!id) {
      setRouted([]);
      setRoutedState("ready");
      setAudit([]);
      setAuditState("ready");
      setManagement(null);
      setManagementState("ready");
      return;
    }

    setRouted([]);
    setRoutedState("loading");
    setAudit([]);
    setAuditState("loading");
    setManagement(null);
    setManagementState("loading");

    Promise.resolve(typeof getPersonaManagement === "function" ? getPersonaManagement(id) : undefined)
      .then((envelope) => {
        if (cancelled) return;
        setManagement(envelope ?? null);
        setManagementState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setManagement(null);
        setManagementState("error");
      });

    bffV1.strategies
      .listForPersona(id)
      .then((personaStrategies) => {
        if (cancelled) return;
        setRouted(
          personaStrategies.filter(
            (s) =>
              s.personaIds.length === 0 ||
              s.personaIds.includes(id) ||
              (s as { persona_id?: string; personaId?: string }).persona_id === id ||
              (s as { persona_id?: string; personaId?: string }).personaId === id,
          ),
        );
        setRoutedState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setRouted([]);
        setRoutedState("error");
      });

    bffV1.audit
      .list()
      .then((allAudit) => {
        if (cancelled) return;
        setAudit(allAudit.filter((x) => x.target === id));
        setAuditState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setAudit([]);
        setAuditState("error");
      });

    return () => { cancelled = true; };
  }, [id]);

  if (loadState === "loading") {
    return <div className="p-6 text-muted-foreground">{t("common.loading")}</div>;
  }

  if (!p) {
    return (
      <div className="p-6 space-y-3">
        <div className="text-sm text-muted-foreground">
          {loadState === "error"
            ? t("errors.BACKEND_UNAVAILABLE")
            : t("agora.trainerStudio.detail.notFound", { id: id ?? "" })}
        </div>
        <Button size="sm" variant="outline" onClick={() => navigate("/management/personas")}>
          {t("nav.personas")}
        </Button>
      </div>
    );
  }

  const personaReceipt = (receipt: Record<string, unknown>, action: string) =>
    commandReceiptDescription(receipt, { fallback: `Persona ${p.id} · ${action}` });

  const headerState = p.lifecycleStatus?.trim() || p.state;
  const headerObject = p.riskPolicyChange
    ? {
        ...p,
        risk: p.riskPolicyChange.effectiveRisk ?? p.risk,
        reportedFields: {
          ...(p as Persona & { reportedFields?: { risk?: boolean } }).reportedFields,
          risk: p.riskPolicyChange.effectiveRisk !== null,
        },
      }
    : p;
  const requestedTab = new URLSearchParams(location.search).get("tab")?.trim() || undefined;
  const tradingPulseReturnHref = resolvePersonaTradingPulseReturnHref(location.state);
  const showPaperRiskPolicySurface = isPaperPersonaScope(p) || Boolean(p.riskPolicyChange);
  const riskEditAccess = evaluatePaperPersonaRiskEditAccess({
    persona: p,
    canEditPermission,
    me,
    meLoading,
    meError,
    writeAllowed: writeAccess.writeAllowed,
    writeLoading: writeAccess.loading,
  });

  const handleToggleRiskEditor = () => {
    if (!riskEditAccess.allowed || riskSavingRef.current) return;
    setRiskSaveError(null);
    setRiskEditorOpen((prev) => {
      const nextOpen = !prev;
      if (nextOpen) {
        const initialTier = resolveInitialEditorRiskTier(p);
        setSelectedRiskTier(initialTier);
        riskIdemKeyRef.current = idempotencyKey();
        riskIdemTierRef.current = initialTier;
      }
      return nextOpen;
    });
  };

  const handleSelectRiskTier = (nextTier: PaperRiskTier) => {
    if (riskSavingRef.current) return;
    setSelectedRiskTier(nextTier);
    setRiskSaveError(null);
    if (riskIdemTierRef.current !== nextTier) {
      riskIdemKeyRef.current = idempotencyKey();
      riskIdemTierRef.current = nextTier;
    }
  };

  const handleCancelRiskEditor = () => {
    if (riskSavingRef.current) return;
    setRiskEditorOpen(false);
    setRiskSaveError(null);
    setSelectedRiskTier(resolveInitialEditorRiskTier(p));
  };

  const handleSaveRiskTier = async () => {
    if (!riskEditAccess.allowed || riskSavingRef.current || p.id !== id) {
      return;
    }
    const personaId = p.id;
    const generation = ++riskOperationRef.current.generation;
    const isCurrentOperation = () =>
      riskOperationRef.current.personaId === personaId && riskOperationRef.current.generation === generation;
    riskSavingRef.current = true;
    setRiskSaving(true);
    setRiskSaveError(null);
    const activeKey = riskIdemKeyRef.current || idempotencyKey();
    riskIdemKeyRef.current = activeKey;
    riskIdemTierRef.current = selectedRiskTier;

    try {
      await patchPersonaRisk(
        personaId,
        { risk: selectedRiskTier },
        { idempotencyKey: activeKey },
      );
    } catch (err) {
      if (!isCurrentOperation()) return;
      const message = err instanceof Error ? err.message : String(err);
      setRiskSaveError(t("persona.riskPolicy.errorSaveFailed", { message }));
      try {
        const recovered = await resolvePersonaForDetail(personaId);
        if (!isCurrentOperation()) return;
        if (recovered) {
          setP(recovered);
        }
      } catch {
        // Keep current state when recovery GET also fails
      }
      if (!isCurrentOperation()) return;
      riskSavingRef.current = false;
      setRiskSaving(false);
      return;
    }
    if (!isCurrentOperation()) return;

    let authoritativePersona: Persona | undefined;
    try {
      authoritativePersona = await resolvePersonaForDetail(personaId);
    } catch (err) {
      if (!isCurrentOperation()) return;
      const message = err instanceof Error ? err.message : String(err);
      setRiskSaveError(t("persona.riskPolicy.errorRefetchFailed", { message }));
      riskIdemKeyRef.current = idempotencyKey();
      riskSavingRef.current = false;
      setRiskSaving(false);
      return;
    }
    if (!isCurrentOperation()) return;

    if (!authoritativePersona) {
      setRiskSaveError(
        t("persona.riskPolicy.errorRefetchFailed", {
          message: t("errors.RESOURCE_NOT_FOUND", { defaultValue: "Persona not found on readback" }),
        }),
      );
      riskIdemKeyRef.current = idempotencyKey();
      riskSavingRef.current = false;
      setRiskSaving(false);
      return;
    }

    setP(authoritativePersona);
    const authChange = authoritativePersona.riskPolicyChange;
    if (!authChange) {
      setRiskSaveError(t("persona.riskPolicy.errorCapabilityMissingAfterSave"));
      riskIdemKeyRef.current = idempotencyKey();
      riskSavingRef.current = false;
      setRiskSaving(false);
      return;
    }

    const classified = classifyRiskPolicyStatus(authChange);
    const tierLabel = t(`risk.${authChange.requestedRisk ?? selectedRiskTier}`, {
      defaultValue: authChange.requestedRisk ?? selectedRiskTier,
    });

    if (classified === "effective") {
      riskIdemKeyRef.current = idempotencyKey();
      setRiskEditorOpen(false);
      toast.success(t("persona.riskPolicy.toastEffective", { tier: tierLabel }));
    } else if (classified === "pending_approval") {
      riskIdemKeyRef.current = idempotencyKey();
      setRiskEditorOpen(false);
      toast.info(t("persona.riskPolicy.toastPending", { tier: tierLabel }));
    } else if (classified === "unavailable") {
      setRiskSaveError(
        authChange.reason
          ? `${t("persona.riskPolicy.unavailableHint")} (${authChange.reason})`
          : t("persona.riskPolicy.unavailableHint"),
      );
      riskIdemKeyRef.current = idempotencyKey();
    } else {
      setRiskSaveError(
        authChange.reason
          ? `${t("persona.riskPolicy.failedHint")} (${authChange.reason})`
          : t("persona.riskPolicy.failedHint"),
      );
      riskIdemKeyRef.current = idempotencyKey();
    }

    riskSavingRef.current = false;
    setRiskSaving(false);
  };

  const tradingControl = resolvePersonaPaperTradingControl(p);
  const tradingDisabledReason: string | null = !writeAccess.writeAllowed
    ? (writeAccess.writeDisabledReason ?? t("persona.ops.pauseUnavailable.readOnly"))
    : tradingControl.kind === "unavailable"
      ? t(`persona.ops.pauseUnavailable.${tradingControl.reason}`)
      : tradingControl.kind === "market_paused"
        ? t("persona.ops.marketPausedNote")
        : null;
  const tradingPausedNote =
    tradingControl.kind === "operator_paused"
      ? t("persona.ops.pausedNote", {
          who: tradingControl.pausedBy ? t("persona.ops.pausedNoteBy", { name: tradingControl.pausedBy }) : "",
          when: tradingControl.pausedAt ? t("persona.ops.pausedNoteAt", { time: safeDateTime(tradingControl.pausedAt) }) : "",
        }).trim()
      : null;

  // Send the command, then re-read the persona with bounded waits until
  // paperRuntime reaches the requested state. Only the re-read decides the
  // button state; the command response alone never flips it.
  const handleTradingCommand = async (pause: boolean, memo: string, token?: string) => {
    if (
      tradingPendingRef.current !== null ||
      tradingControl.kind === "unavailable" ||
      tradingControl.kind === "market_paused" ||
      p.id !== id
    ) {
      return;
    }
    const personaId = p.id;
    // A route change or unmount bumps the generation; a stale command or
    // re-read must not touch the page that replaced it.
    const generation = ++tradingOperationRef.current.generation;
    const isCurrentOperation = () =>
      tradingOperationRef.current.personaId === personaId && tradingOperationRef.current.generation === generation;
    const actionLabel = pause ? t("persona.ops.pauseTrading") : t("persona.ops.resumeTrading");
    const pendingMode: "pausing" | "resuming" = pause ? "pausing" : "resuming";
    tradingWaitAbortRef.current?.abort();
    tradingWaitAbortRef.current = null;
    tradingPendingRef.current = pendingMode;
    setTradingPending(pendingMode);
    setTradingError(null);
    let receipt: Record<string, unknown>;
    try {
      receipt = await setPaperRuntimePaused(tradingControl.runtimeId, pause, { memo, confirmToken: token });
    } catch (err) {
      if (!isCurrentOperation()) return;
      tradingPendingRef.current = null;
      setTradingPending(null);
      const humanGate = extractPaperTradingHumanGateError(err);
      if (humanGate) {
        if (humanGate.reason) {
          setTradingError(
            t(pause ? "persona.ops.pauseApprovalRequired" : "persona.ops.resumeApprovalRequired", {
              reason: humanGate.reason,
            }),
          );
        } else {
          setTradingError(
            t(pause ? "persona.ops.pauseApprovalRequiredNoReason" : "persona.ops.resumeApprovalRequiredNoReason"),
          );
        }
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      setTradingError(t("persona.ops.commandFailed", { action: actionLabel, message }));
      return;
    }
    if (!isCurrentOperation()) return;

    const abortController = new AbortController();
    tradingWaitAbortRef.current = abortController;
    void (async () => {
      const result = await waitForPaperRuntimeReadback({
        paused: pause,
        receipt,
        readPersona: () => resolvePersonaForDetail(personaId),
        isCurrent: isCurrentOperation,
        signal: abortController.signal,
      });
      if (!isCurrentOperation() || result.status === "cancelled") return;
      if (tradingWaitAbortRef.current === abortController) {
        tradingWaitAbortRef.current = null;
      }
      tradingPendingRef.current = null;
      setTradingPending(null);
      if (result.status === "error") {
        const message = result.error instanceof Error ? result.error.message : String(result.error);
        setTradingError(t("persona.ops.refetchFailed", { message }));
        return;
      }
      if (result.status === "not_found") {
        setTradingError(
          t("persona.ops.refetchFailed", {
            message: t("errors.RESOURCE_NOT_FOUND", { defaultValue: "Persona not found on readback" }),
          }),
        );
        return;
      }
      setP(result.persona);
      if (result.status === "applied") {
        toast.success(pause ? t("persona.ops.paused") : t("persona.ops.resumed"));
      } else {
        setTradingError(
          t("persona.ops.notApplied", {
            state:
              result.control.kind === "unavailable"
                ? t(`persona.ops.pauseUnavailable.${result.control.reason}`)
                : result.control.kind,
          }),
        );
      }
    })();
  };

  return (
    <>
      <ObjectDetailLayout
        object={headerObject}
        state={headerState}
        subtitle={`${p.archetype} · ${p.id}`}
        defaultTab={requestedTab}
        actions={
          <>
            {tradingPulseReturnHref && (
              <Button asChild size="sm" variant="outline">
                <Link to={tradingPulseReturnHref}>
                  <ArrowLeft className="h-4 w-4 mr-1" />
                  {t("mgmt.pulse.returnToTradingPulse", { defaultValue: "返回交易脈動" })}
                </Link>
              </Button>
            )}
            <Button asChild size="sm" variant="outline">
              <Link to={personaHumanInboxUrl(p.id)}>
                <Inbox className="h-4 w-4 mr-1" />{t("mgmt.inbox.openForPersona")}
              </Link>
            </Button>
            {riskEditAccess.allowed ? (
              <Button
                type="button"
                size="sm"
                variant={riskEditorOpen ? "default" : "outline"}
                data-testid="persona-risk-edit-button"
                aria-expanded={riskEditorOpen}
                disabled={riskSaving}
                onClick={handleToggleRiskEditor}
              >
                <Edit className="h-4 w-4 mr-1" />{t("persona.ops.adjustRiskTier")}
              </Button>
            ) : (
              <NonProductionActionButton
                size="sm"
                variant="outline"
                data-testid="persona-risk-edit-button"
                reason={t(riskEditAccess.reasonKey || "persona.riskPolicy.unsupportedPersonaReason")}
              >
                <Edit className="h-4 w-4 mr-1" />{t("persona.ops.adjustRiskTier")}
              </NonProductionActionButton>
            )}
            <Button
              size="sm"
              variant="outline"
              data-testid="persona-trading-toggle"
              disabled={tradingPending !== null || tradingDisabledReason !== null || tradingControl.kind === "unavailable"}
              title={
                tradingPending === "pausing"
                  ? t("persona.ops.pausingTrading")
                  : tradingPending === "resuming"
                    ? t("persona.ops.resumingTrading")
                    : (tradingDisabledReason ?? undefined)
              }
              onClick={() => {
                if (tradingPendingRef.current !== null) return;
                setTradingConfirm({
                  mode: tradingControl.kind === "active" ? "pause" : "resume",
                  session: ++tradingConfirmSessionRef.current,
                });
              }}
            >
              {tradingPending === "pausing" ? (
                <><Loader2 className="h-4 w-4 mr-1 animate-spin" />{t("persona.ops.pausingTrading")}</>
              ) : tradingPending === "resuming" ? (
                <><Loader2 className="h-4 w-4 mr-1 animate-spin" />{t("persona.ops.resumingTrading")}</>
              ) : tradingControl.kind === "operator_paused" ? (
                <><Play className="h-4 w-4 mr-1" />{t("persona.ops.resumeTrading")}</>
              ) : tradingControl.kind === "market_paused" ? (
                <><Pause className="h-4 w-4 mr-1" />{t("persona.ops.pausedMarketData")}</>
              ) : (
                <><Pause className="h-4 w-4 mr-1" />{t("persona.ops.pauseTrading")}</>
              )}
            </Button>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" data-testid="persona-more-menu">
                  <MoreHorizontal className="h-4 w-4 mr-1" />{t("persona.ops.more")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  data-testid="persona-retire-item"
                  disabled={!canRetire}
                  title={canRetire ? t("persona.ops.retireHint", { defaultValue: "封存後進入 retired 終態，保留稽核軌跡；不可物理刪除。" }) : t("permission.requireAction", { action: "archive" })}
                  onSelect={() => setRetireOpen(true)}
                >
                  <Archive className="h-4 w-4 mr-1" />{t("actions.retire")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
        tabs={[
          {
            value: "overview", label: t("section.overview"),
            content: (
              <Section>
                <PersonaReadinessCard
                  personaId={p.id}
                  persona={p}
                  management={management}
                  managementUnavailable={
                    managementState === "error" || (managementState === "ready" && !management?.data)
                  }
                  personaName={p.name}
                  className="mb-4"
                />
                {showPaperRiskPolicySurface && !riskEditorOpen && (
                  <PersonaRiskPolicyPanel
                    persona={p}
                    editAccess={riskEditAccess}
                    editorOpen={false}
                    selectedTier={selectedRiskTier}
                    saving={riskSaving}
                    saveError={riskSaveError}
                    onSelectTier={handleSelectRiskTier}
                    onSave={() => void handleSaveRiskTier()}
                    onCancel={handleCancelRiskEditor}
                    className="mb-4"
                  />
                )}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <Field label={t("table.type")} value={p.archetype} />
                  <Field label={t("nav.strategies")} value={p.routedStrategies} mono />
                  <Field label={t("table.winRate")} value={personaWinRateDisplay(p.successRate, t("common.noData"))} mono />
                  <Field label={t("table.owner")} value={p.owner} mono />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button asChild variant="outline" size="sm">
                    <Link to={canonicalCenterUrl("rankings", "quarterly", { persona: p.id })}>
                      {t("persona.ops.quarterlyRankingLink")} →
                    </Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link aria-label={`${p.id} trade journeys`} to={tradeJourneyHref(location, { personaId: p.id }, `Persona ${p.id}`)}>
                      {t("detail.tradeJourneys.viewTradeJourneys", { defaultValue: "View Trade Journeys" })} →
                    </Link>
                  </Button>
                </div>
              </Section>
            ),
          },
          {
            value: "strategyPool", label: t("persona.pool.title", { defaultValue: "策略池" }),
            content: (
              <Section>
                <PersonaStrategyPoolPanel
                  management={management}
                  managementUnavailable={
                    managementState === "error" || (managementState === "ready" && !management?.data)
                  }
                />
              </Section>
            ),
          },
          {
            value: "dailyCycle", label: t("persona.cycle.tab", { defaultValue: "每日循環" }),
            content: (
              <Section>
                <PersonaCyclePanel
                  management={management}
                  managementUnavailable={
                    managementState === "error" || (managementState === "ready" && !management?.data)
                  }
                />
              </Section>
            ),
          },
          {
            value: "meetings", label: t("persona.meetings.tab", { defaultValue: "會議" }),
            content: (
              <Section>
                <PersonaMeetingsPanel
                  personaId={p.id}
                  management={management}
                  managementUnavailable={
                    managementState === "error" || (managementState === "ready" && !management?.data)
                  }
                />
              </Section>
            ),
          },
          { value: "identity", label: t("phase13.persona.tabs.identity"), content: <PersonaIdentityTab p={p} /> },
          { value: "workspace", label: t("phase13.persona.tabs.workspace"), content: <PersonaWorkspaceTab personaId={p.id} /> },
          { value: "capitalBinding", label: t("phase13.persona.tabs.capitalBinding"), content: <PersonaCapitalBindingTab personaId={p.id} /> },
          {
            value: "strategyOwnership",
            label: t("phase13.persona.tabs.strategyOwnership"),
            content:
              routedState === "ready" ? (
                <div className="space-y-2">
                  <PersonaStrategyOwnershipTab personaId={p.id} strategies={routed} />
                  {routed.length > 0 && (
                    <div
                      className="flex flex-wrap gap-2 text-mono text-xs text-muted-foreground"
                      data-testid="persona-owned-strategy-ids"
                    >
                      {routed.map((s) => (
                        <span key={s.id}>{s.id}</span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <DataTable
                  rows={[]}
                  loading={routedState === "loading"}
                  columns={[
                    { key: "name", header: t("nav.strategies"), cell: () => null },
                    { key: "ownership", header: t("phase13.persona.ownership.type"), cell: () => null },
                    { key: "state", header: t("table.state"), cell: () => null },
                    { key: "risk", header: t("table.risk"), cell: () => null },
                  ]}
                  empty={routedState === "error" ? t("status.unavailable") : t("empty.noResults")}
                />
              ),
          },
          {
            value: "routes", label: t("section.permissions"),
            content: (
              <DataTable
                rows={routed}
                loading={routedState === "loading"}
                onRowClick={(r) => navigate(`/management/strategies/${r.id}`)}
                columns={[
                  { key: "name", header: t("nav.strategies"), cell: (r) => <div className="font-medium">{r.name}</div> },
                  { key: "alpha", header: "Alpha", cell: (r) => <span className="text-mono text-xs">{r.alpha}</span> },
                  { key: "state", header: t("table.state"), cell: (r) => <StatusBadge state={r.state} /> },
                  { key: "risk", header: t("table.risk"), cell: (r) => <RiskBadge level={r.risk} /> },
                ]}
                empty={routedState === "error" ? t("status.unavailable") : t("empty.noResults")}
              />
            ),
          },
          {
            value: "performance", label: t("section.performance"),
            content: (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-4">
                  <StatCard
                    label={t("table.winRate")}
                    value={personaWinRateDisplay(p.successRate, t("common.noData"))}
                    tone={typeof p.successRate === "number" && Number.isFinite(p.successRate) ? "success" : "default"}
                  />
                  <StatCard label={t("nav.strategies")} value={p.routedStrategies} />
                  <StatCard label={t("section.activity")} value="—" />
                </div>
                <div className="flex justify-end pt-2">
                  <Button asChild variant="outline" size="sm">
                    <Link to={canonicalCenterUrl("performance", "overview", { persona: p.id })}>
                      {t("detail.performance.openPerformanceCenter", { defaultValue: "Open Performance Center" })} →
                    </Link>
                  </Button>
                </div>
              </div>
            ),
          },
          {
            value: "routePolicy", label: t("persona.tabs.routePolicy"),
            content: <RoutePolicyPreview personaId={p.id} />,
          },
          {
            value: "permissions", label: t("persona.tabs.toolsMcpSkills"),
            content: <PermissionMatrixEmbed personaId={p.id} />,
          },
          {
            value: "activity", label: t("persona.tabs.activity"),
            content: <ActivityMonitor scope={p.id} />,
          },
          {
            value: "memory", label: t("persona.tabs.training"),
            content: <MemoryGovernanceQueue personaId={p.id} />,
          },
          {
            value: "tradeJournal", label: t("persona.tabs.tradeJournal", { defaultValue: "Trade Journal" }),
            content: <PersonaTradeJournalTab personaId={p.id} />,
          },
          { value: "violations", label: t("phase13.persona.tabs.violations"), content: <PersonaPolicyViolationsTab personaId={p.id} /> },
          { value: "evaluations", label: t("phase13.persona.tabs.evaluations"), content: <PersonaEvaluationsTab personaId={p.id} /> },
          { value: "versions", label: t("phase13.persona.tabs.versions"), content: <PersonaVersionHistoryTab personaId={p.id} /> },
          {
            value: "audit", label: t("nav.audit"),
            content: (
              <DataTable
                rows={audit}
                loading={auditState === "loading"}
                columns={[
                  { key: "ts", header: t("table.time"), cell: (r) => <span className="text-mono text-xs">{safeDateTime(r.ts)}</span> },
                  { key: "actor", header: t("table.actor"), cell: (r) => r.actor },
                  { key: "action", header: t("table.action"), cell: (r) => <span className="text-mono text-xs">{r.action}</span> },
                ]}
                empty={auditState === "error" ? t("status.unavailable") : t("empty.noResults")}
              />
            ),
          },
        ]}
      />
      <Dialog open={riskEditorOpen} onOpenChange={(open) => { if (!open) handleCancelRiskEditor(); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogTitle>{t("persona.riskPolicy.editorTitle")}</DialogTitle>
          <DialogDescription>{t("persona.riskPolicy.editorDesc")}</DialogDescription>
          <PersonaRiskPolicyPanel
            persona={p}
            editAccess={riskEditAccess}
            editorOpen={riskEditorOpen}
            selectedTier={selectedRiskTier}
            saving={riskSaving}
            saveError={riskSaveError}
            onSelectTier={handleSelectRiskTier}
            onSave={() => void handleSaveRiskTier()}
            onCancel={handleCancelRiskEditor}
          />
        </DialogContent>
      </Dialog>
      {tradingDisabledReason || tradingPausedNote ? (
        <p className="px-6 pb-2 text-xs font-semibold text-amber-700" data-testid="persona-trading-note">
          {tradingDisabledReason ?? tradingPausedNote}
        </p>
      ) : null}
      {tradingError ? (
        <div className="mx-6 mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800" data-testid="persona-trading-error" role="alert">
          {tradingError}
        </div>
      ) : null}

      {tradingControl.kind === "active" || tradingControl.kind === "operator_paused" ? (
        <HighRiskConfirm
          key={tradingConfirm ? `${tradingConfirm.mode}-${tradingConfirm.session}` : "closed"}
          open={tradingConfirm !== null}
          onOpenChange={(open) => {
            if (open) return;
            const session = tradingConfirm?.session;
            setTradingConfirm((current) => (current !== null && current.session === session ? null : current));
          }}
          title={t(tradingConfirm?.mode === "resume" ? "persona.ops.resumeTitle" : "persona.ops.pauseTitle", { name: p.name })}
          description={t(tradingConfirm?.mode === "resume" ? "persona.ops.resumeDesc" : "persona.ops.pauseDesc")}
          actionId={tradingConfirm?.mode === "resume" ? "runtime.resume_paper" : "runtime.pause_paper"}
          canonicalCommand={{
            actionId: tradingConfirm?.mode === "resume" ? "ResumePaperRuntime" : "PausePaperRuntime",
            entityType: "Runtime",
            entityId: tradingControl.runtimeId,
          }}
          confirmEntity={{ type: "Runtime", id: tradingControl.runtimeId }}
          target={{ type: "Runtime", id: tradingControl.runtimeId, name: p.name }}
          risk="high"
          onConfirm={(memo, token) => handleTradingCommand(tradingConfirm?.mode !== "resume", memo, token)}
        />
      ) : null}

      <HighRiskConfirm
        open={retireOpen}
        onOpenChange={setRetireOpen}
        title={t("persona.ops.retireTitle", { name: p.name, defaultValue: `Retire persona — ${p.name}` })}
        description={t("persona.ops.retireDesc", { defaultValue: "Persona 將進入 retired 終態，從預設列表移除，但保留審計軌跡 7 年。Persona 為審計實體，無法物理刪除；若需替換請使用 Fork from Retired。" })}
        actionId="persona.retire"
        canonicalCommand={{ actionId: "RetirePaperPersonaCase", entityType: "Persona", entityId: p.id }}
        confirmEntity={{ type: "persona", id: p.id }}
        target={{ type: "Persona", id: p.id, name: p.name }}
        risk="high"
        onConfirm={async (memo, token) => {
          const receipt = await runPersonaAction(p.id, "retire", { memo, confirmToken: token });
          toast.success(t("toast.saved"), {
            description: personaReceipt(receipt, "retire"),
          });
          navigate("/management/personas");
        }}
      />
    </>
  );
};
