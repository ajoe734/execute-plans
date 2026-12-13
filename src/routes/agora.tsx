import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { TradingDeskLayout } from "@/agora/TradingDeskLayout";
import { TradingRoomPage } from "@/agora/pages/trading-room/TradingRoomPage";
import { CommitteePage } from "@/agora/pages/learning/CommitteePage";
import { StrategyPerformancePage } from "@/agora/pages/strategy-performance/StrategyPerformancePage";
import {
  StrategyWorkshopPage,
  type TradingRoomReadinessHandoff,
  type WorkshopInteractionEntry,
  type WorkshopInteractionMode,
} from "@/agora/pages/strategy-workshop/StrategyWorkshopPage";
import type { WorkshopParticipantPicker } from "@/agora/participantPicker";
import { LiveStatusBanner } from "@/components/layout/LiveStatusBanner";
import { useLiveSseConnection } from "@/platform/hooks";
import { useMe } from "@/lib/v4/session/me";

function tradingRoomHandoffQuery(handoff: TradingRoomReadinessHandoff): string {
  const params = new URLSearchParams({
    readinessAssessmentId: handoff.readinessAssessmentId,
    readinessGate: handoff.readinessGate,
    strategyVersion: handoff.strategyVersion,
    workshopId: handoff.workshopId,
  });
  if (handoff.workshopVersionId) params.set("workshopVersionId", handoff.workshopVersionId);
  if (handoff.assessedAt) params.set("assessedAt", handoff.assessedAt);
  return params.toString();
}

export function safeWorkshopReturnPath(value: string | null): string | undefined {
  const containsUnsafeCharacter = value
    ? Array.from(value).some((character) => character === "\\" || character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
    : false;
  if (!value || !value.startsWith("/") || value.startsWith("//") || containsUnsafeCharacter) return undefined;
  try {
    const parsed = new URL(value, "https://pantheon.internal");
    if (parsed.origin !== "https://pantheon.internal") return undefined;
    if (!parsed.pathname.startsWith("/management/") && !parsed.pathname.startsWith("/agora/")) return undefined;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return undefined;
  }
}

// Agora is an intentional standalone workbench shell (not a Management
// PlatformShell tab). It preserves live/auth status through the same
// LiveStatusBanner + SSE substrate PlatformShell uses, without pulling in
// Management-only chrome (TopBar, NotificationCenter, JobProgressDrawer,
// HandoffDrawer, RollbackSagaDrawer).
export function AgoraLayoutRoute() {
  useLiveSseConnection();
  // useParams() resolves against the full matched route branch in React
  // Router v6, so `workshopId` and `strategyId` are populated here even though
  // this component renders at the parent `/agora` layout route.
  const { workshopId, strategyId } = useParams<{ workshopId?: string; strategyId?: string }>();
  return (
    <div
      className="agora-shell relative flex h-screen h-dvh min-h-0 flex-col overflow-hidden bg-background"
      data-testid="agora-standalone-shell"
    >
      <LiveStatusBanner />
      <TradingDeskLayout strategyId={strategyId} workshopId={workshopId} />
    </div>
  );
}

export function AgoraTradingRoomRoute() {
  const navigate = useNavigate();
  const { strategyId } = useParams<{ strategyId?: string }>();
  const [searchParams] = useSearchParams();
  const strategyVersion = searchParams.get("strategyVersion") ?? undefined;
  const readinessGate = searchParams.get("readinessGate") ?? undefined;
  const readinessAssessmentId = searchParams.get("readinessAssessmentId") ?? undefined;
  const currentStrategySuffix = (() => {
    const params = new URLSearchParams();
    if (strategyVersion) params.set("strategyVersion", strategyVersion);
    if (readinessGate) params.set("readinessGate", readinessGate);
    if (readinessAssessmentId) params.set("readinessAssessmentId", readinessAssessmentId);
    const query = params.toString();
    return query ? `?${query}` : "";
  })();

  return (
    <TradingRoomPage
      onBackToWorkshop={() => navigate("/agora/strategy-workshop")}
      onOpenWorkshop={() => navigate("/agora/strategy-workshop")}
      onStrategySelect={(nextStrategyId) =>
        navigate(
          nextStrategyId
            ? `/agora/trading-room/${encodeURIComponent(nextStrategyId)}${
                nextStrategyId === strategyId ? currentStrategySuffix : ""
              }`
            : "/agora/trading-room",
        )
      }
      readinessAssessmentId={readinessAssessmentId}
      readinessGate={readinessGate}
      strategyId={strategyId}
      strategyVersion={strategyVersion}
    />
  );
}

export function AgoraStrategyWorkshopRoute() {
  const navigate = useNavigate();
  const { workshopId } = useParams<{ workshopId?: string }>();
  const [searchParams] = useSearchParams();
  const mode = searchParams.get("mode");
  const picker = searchParams.get("picker");
  const allowedModes = new Set<WorkshopInteractionMode>(["ask", "challenge", "compare", "propose_action", "reflect"]);
  const allowedPickers = new Set<WorkshopParticipantPicker>(["named", "recommended", "eligible-one", "eligible-two", "eligible-three"]);
  const sourceKind = searchParams.get("source_kind");
  const sourceId = searchParams.get("source_id")?.trim();
  const targetStrategyId = searchParams.get("target_strategy_id")?.trim();
  const targetStrategyVersion = searchParams.get("target_strategy_version")?.trim();
  const adviceEnvironment = searchParams.get("advice_environment")?.trim();
  const allowedEnvironments = new Set<NonNullable<WorkshopInteractionEntry["environment"]>>(["research", "shadow", "paper", "canary", "live"]);
  const allowedSourceKinds = new Set<NonNullable<WorkshopInteractionEntry["source"]>["kind"]>([
    "persona", "strategy", "decision_event", "journal_entry", "position", "human_inbox_item", "workshop",
  ]);
  const entry: WorkshopInteractionEntry = {
    mode: allowedModes.has(mode as WorkshopInteractionMode) ? mode as WorkshopInteractionMode : undefined,
    participantIds: searchParams.get("participants")?.split(",").map((item) => item.trim()).filter(Boolean),
    picker: allowedPickers.has(picker as WorkshopParticipantPicker) ? picker as WorkshopParticipantPicker : undefined,
    returnTo: safeWorkshopReturnPath(searchParams.get("return_to")),
    returnLabel: searchParams.get("return_label") ?? undefined,
    source: sourceId && allowedSourceKinds.has(sourceKind as NonNullable<WorkshopInteractionEntry["source"]>["kind"])
      ? {
          kind: sourceKind as NonNullable<WorkshopInteractionEntry["source"]>["kind"],
          id: sourceId,
          version: searchParams.get("source_version")?.trim() || undefined,
        }
      : undefined,
    targetStrategy: targetStrategyId && targetStrategyVersion
      ? { id: targetStrategyId, version: targetStrategyVersion }
      : undefined,
    environment: allowedEnvironments.has(adviceEnvironment as NonNullable<WorkshopInteractionEntry["environment"]>)
      ? adviceEnvironment as NonNullable<WorkshopInteractionEntry["environment"]>
      : undefined,
    evidenceCutoff: searchParams.get("evidence_cutoff")?.trim() || undefined,
  };
  const governedProposalId = searchParams.get("governedProposalId")?.trim() || undefined;

  return (
    // FE-AGORA-SCROLL-OWNERS-20261201: trading-desk-main is a block scroll
    // container, so flex-1 alone gives this wrapper no height. h-full lets the
    // session view split into panes that scroll on their own.
    <div className="flex h-full min-h-0 flex-1 flex-col" data-testid="agora-strategy-workshop-route">
      <div
        className="flex shrink-0 items-center justify-end border-b border-[#2a2e38] bg-[#14171d] px-4 py-1 text-xs"
        data-testid="workshop-committee-bar"
      >
        <Link
          className="text-xs font-medium text-[#e8b750] underline-offset-2 hover:underline"
          data-testid="workshop-open-committee"
          to="/agora/committee"
        >
          委員會會議與備忘錄
        </Link>
      </div>
      <StrategyWorkshopPage
        entry={entry}
        governedProposalId={governedProposalId}
        onAddToTradingRoom={(handoff) =>
          navigate(
            `/agora/trading-room/${encodeURIComponent(handoff.strategyId)}?${tradingRoomHandoffQuery(handoff)}`,
          )
        }
        workshopId={workshopId}
      />
    </div>
  );
}

export function AgoraStrategyPerformanceRoute() {
  return <StrategyPerformancePage />;
}

export function AgoraFallbackRoute() {
  return <Navigate to="/agora/trading-room" replace />;
}

// Legacy routes per IA 05 (05_execute_plans_agora_ui_ia_and_dependencies.md):
//   /agora/daily       -> /agora/trading-room
//   /agora/watchlist   -> /agora/trading-room?drawer=watchlist
//   /agora/signals     -> /agora/trading-room?view=decision-queue
//   /agora/notebook    -> /agora/strategy-workshop
//   /agora/ask         -> /agora/trading-room (opens servant drawer)
//   /agora/journal     -> /agora/trading-room (opens journal drawer once landed)
//   /agora/trainer     -> /agora/trading-room (opens servant/trainer drawer)
export function AgoraDailyLegacyRoute() {
  return <Navigate to="/agora/trading-room" replace />;
}

export function AgoraWatchlistLegacyRoute() {
  return <Navigate to="/agora/trading-room?drawer=watchlist" replace />;
}

export function AgoraSignalsLegacyRoute() {
  return <Navigate to="/agora/trading-room?view=decision-queue" replace />;
}

export function AgoraNotebookLegacyRoute() {
  return <Navigate to="/agora/strategy-workshop" replace />;
}

export function AgoraAskLegacyRoute() {
  return <Navigate to="/agora/trading-room" replace state={{ openDrawer: "servant" }} />;
}

export function AgoraJournalLegacyRoute() {
  return <Navigate to="/agora/trading-room" replace state={{ openDrawer: "journal" }} />;
}

export function AgoraTrainerLegacyRoute() {
  return <Navigate to="/agora/trading-room" replace state={{ openDrawer: "trainer" }} />;
}

export const AgoraCommitteeRoute = () => <CommitteePage />;

// FE-MGMT-PERSONA-TOOLS-FROM-AGORA-20261127: memory review, persona lab and
// per-persona feedback are operator tools (institutional memory, JSON harness
// patches, evaluation suites), not trader screens. Agora is for human traders
// only, so the old Agora paths send operator roles to the Management pages
// and everyone else back to the trading room.
export const PERSONA_TOOL_OPERATOR_ROLES: ReadonlySet<string> = new Set([
  "admin",
  "platform_admin",
  "operator",
  "ops",
  "research_lead",
  "reviewer",
  "approver",
]);

export function isPersonaToolOperator(roles: readonly string[] | null | undefined): boolean {
  return (roles ?? []).some((role) => PERSONA_TOOL_OPERATOR_ROLES.has(String(role).toLowerCase()));
}

export const PERSONA_TOOL_MANAGEMENT_PATHS = {
  memory: "/management/persona-tools/memory",
  "persona-lab": "/management/persona-tools/lab",
  feedback: "/management/persona-tools/feedback",
} as const;

function AgoraPersonaToolRedirect({ tool }: { tool: keyof typeof PERSONA_TOOL_MANAGEMENT_PATHS }) {
  const { me, loading } = useMe();
  const { search } = useLocation();
  if (loading && !me) {
    return <p className="p-4 text-sm text-muted-foreground" data-testid="agora-persona-tool-redirecting">…</p>;
  }
  if (!isPersonaToolOperator(me?.roles)) return <Navigate to="/agora/trading-room" replace />;
  // Only the persona context crosses over; other Agora query keys are dropped.
  const personaId = new URLSearchParams(search).get("personaId")?.trim();
  const query = personaId ? `?${new URLSearchParams({ personaId }).toString()}` : "";
  return <Navigate to={`${PERSONA_TOOL_MANAGEMENT_PATHS[tool]}${query}`} replace />;
}

export const AgoraMemoryRoute = () => <AgoraPersonaToolRedirect tool="memory" />;
export const AgoraPersonaLabRoute = () => <AgoraPersonaToolRedirect tool="persona-lab" />;
export const AgoraFeedbackRoute = () => <AgoraPersonaToolRedirect tool="feedback" />;
