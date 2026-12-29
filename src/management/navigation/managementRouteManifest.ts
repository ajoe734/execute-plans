// MGMT-PERF-IA-001 — canonical management route, menu, tab, and redirect
// manifest. Single typed source of truth for:
//   - the management sidebar (ManagementLayout.tsx)
//   - page titles / breadcrumbs (src/lib/v4/routeLabels.ts)
//   - command palette static "jump to" entries (CommandPalette.tsx)
//   - cockpit destination links (management/components/cockpit/*)
//   - the hosted route acceptance inventory (scripts/lib/management-routes.mjs)
//
// Target IA contract: docs/04/pantheon_management_performance_ranking_ia_gap_2026-07-11/
// archive/TARGET_INFORMATION_ARCHITECTURE.md and archive/ROUTE_MIGRATION_MATRIX.md
// (Pantheon repo). Do not hand-roll a second nav/redirect list; extend this file.
import {
  Boxes, Users, GitBranch,
  FlaskConical, Database, Rocket, Server, ListChecks, Bell, AlertOctagon,
  ScrollText, ClipboardCheck, Wrench, Network, Sparkles, Radio, Settings,
  Workflow, FileText, Factory, Clock, ShieldCheck, Brain, MessagesSquare,
  Compass, Target, Eye, ShieldAlert, Trophy, BarChart3,
  KeyRound, Route,
  type LucideIcon,
} from "lucide-react";

/** Shared cross-page filter/context vocabulary (TARGET_INFORMATION_ARCHITECTURE.md
 *  "Shared Filters"). Legacy redirects may only forward keys from this list;
 *  everything else is considered page-local and is dropped on migration. */
export const SHARED_CONTEXT_KEYS = [
  "persona",
  "runtime",
  "strategy",
  "capital_pool",
  "asset_class",
  "broker",
  "stage",
  "period",
  "as_of",
  "source_confidence",
] as const;

/** Extra context keys individual legacy routes are known to read today.
 *  These are preserved on redirect even though they are not (yet) part of
 *  the shared vocabulary locked by MGMT-PERF-IA-002. */
export const LEGACY_CONTEXT_KEYS = [
  "quarter",
  "eligibility",
  "sort",
  "snapshot",
  "dimension",
  "entity",
  "capital_id",
  "formula_id",
  "rebalance_id",
  "pool",
  "capital_pool_id",
] as const;

export type ManagementCenterId = "performance" | "rankings" | "governance-decisions" | "meetings";

export type ManagementRouteLifecycle =
  | "active"
  | "canonical-center"
  | "deprecated-redirect"
  | "dormant"
  | "hidden";

export type ManagementOwnerDomain =
  | "operational-overview"
  | "performance-and-risk"
  | "ranking-and-governance"
  | "research-and-evolution"
  | "registry-and-lineage"
  | "execution-operations"
  | "live-readiness-and-system";

export type ManagementEmptyDataPolicy = "must-have-data" | "may-be-empty";

export type ManagementWriteMode = "read-only" | "gated-write" | "local-preferences";

export interface ManagementRouteContractFields {
  lifecycle: ManagementRouteLifecycle;
  ownerDomain: ManagementOwnerDomain;
  sourcePaths: readonly string[];
  emptyDataPolicy: ManagementEmptyDataPolicy;
  writeMode: ManagementWriteMode;
  maxLatencyMs: number;
}

export interface ManagementCenterTab {
  id: string;
  labelKey: string;
}

export interface ManagementCenter extends ManagementRouteContractFields {
  id: ManagementCenterId;
  path: string;
  labelKey: string;
  icon: LucideIcon;
  defaultTab: string;
  tabs: readonly ManagementCenterTab[];
}

function contractFromCenter(center: ManagementCenter): ManagementRouteContractFields {
  return {
    lifecycle: center.lifecycle,
    ownerDomain: center.ownerDomain,
    sourcePaths: center.sourcePaths,
    emptyDataPolicy: center.emptyDataPolicy,
    writeMode: center.writeMode,
    maxLatencyMs: center.maxLatencyMs,
  };
}

// Canonical route manifest — TARGET_INFORMATION_ARCHITECTURE.md "Canonical
// Route Manifest" table. Wave 0 (this task) mounts each tab on the existing,
// unmodified legacy page component so the canonical URL is fully functional
// on merge; Wave 1 (MGMT-PERF-IA-003/004/005) replaces tab bodies with the
// consolidated, deduplicated implementation.
export const CANONICAL_CENTERS: Record<ManagementCenterId, ManagementCenter> = {
  performance: {
    id: "performance",
    path: "/management/performance",
    labelKey: "nav.performanceCenter",
    icon: BarChart3,
    defaultTab: "overview",
    lifecycle: "canonical-center",
    ownerDomain: "performance-and-risk",
    sourcePaths: [
      "src/management/pages/centers/PerformanceCenterPage.tsx",
      "src/management/pages/oversight/PortfolioBook.tsx",
      "src/management/pages/oversight/PerformanceAttribution.tsx",
      "src/management/pages/oversight/PortfolioExposure.tsx",
      "src/management/pages/oversight/_core.tsx",
      "src/management/pages/performance/OutliersAttributionTab.tsx",
      "src/management/pages/performance/ShadowComparisonTab.tsx",
      "src/management/lib/expressionReason.ts",
      "src/management/lib/portfolioSourceReason.ts",
      "src/routes/management/performance.tsx",
    ],
    emptyDataPolicy: "must-have-data",
    writeMode: "read-only",
    maxLatencyMs: 8000,
    tabs: [
      { id: "overview", labelKey: "performanceCenter.tabs.overview" },
      { id: "attribution", labelKey: "performanceCenter.tabs.attribution" },
      { id: "exposure", labelKey: "performanceCenter.tabs.exposure" },
      { id: "shadow", labelKey: "performanceCenter.tabs.shadow" },
    ],
  },
  rankings: {
    id: "rankings",
    path: "/management/rankings",
    labelKey: "nav.rankingsCenter",
    icon: Trophy,
    defaultTab: "rolling",
    lifecycle: "canonical-center",
    ownerDomain: "ranking-and-governance",
    sourcePaths: [
      "src/management/pages/centers/RankingsCenterPage.tsx",
      "src/management/pages/oversight/PersonaLeague.tsx",
      "src/management/pages/oversight/QuarterlyRanking.tsx",
      "src/management/navigation/tradeJourneyLinks.ts",
      "src/routes/management/performance.tsx",
    ],
    emptyDataPolicy: "must-have-data",
    writeMode: "read-only",
    maxLatencyMs: 8000,
    tabs: [
      { id: "rolling", labelKey: "rankingsCenter.tabs.rolling" },
      { id: "quarterly", labelKey: "rankingsCenter.tabs.quarterly" },
    ],
  },
  "governance-decisions": {
    id: "governance-decisions",
    path: "/management/governance-decisions",
    labelKey: "nav.governanceDecisions",
    icon: ClipboardCheck,
    // FE-GOV-DECISIONS-DROP-RECS-20261201: the `recommendations` tab is
    // retired (see GovernanceDecisionsPage.tsx header); old links resolve
    // through RETIRED_CENTER_TABS below.
    defaultTab: "capital",
    lifecycle: "canonical-center",
    ownerDomain: "ranking-and-governance",
    sourcePaths: [
      "src/management/pages/centers/GovernanceDecisionsPage.tsx",
      "src/management/pages/centers/GovernanceDecisionQueue.tsx",
      "src/management/pages/centers/governanceDecisionState.ts",
      "src/management/pages/Lists.tsx",
      "src/management/pages/capitalPoolsFleetFallback.ts",
      "src/management/navigation/tradeJourneyLinks.ts",
      "src/routes/management/performance.tsx",
    ],
    emptyDataPolicy: "must-have-data",
    writeMode: "read-only",
    maxLatencyMs: 8000,
    tabs: [
      { id: "capital", labelKey: "governanceDecisions.tabs.capital" },
      { id: "policy", labelKey: "governanceDecisions.tabs.policy" },
    ],
  },
  meetings: {
    id: "meetings",
    path: "/management/meetings",
    labelKey: "nav.meetingsCenter",
    icon: MessagesSquare,
    defaultTab: "upcoming",
    lifecycle: "canonical-center",
    ownerDomain: "research-and-evolution",
    sourcePaths: [
      "src/management/pages/meetings/MeetingsCenterPage.tsx",
      "src/management/pages/meetings/MeetingDetailPage.tsx",
      "src/management/pages/meetings/MeetingActionCards.tsx",
      "src/management/pages/meetings/meetingDisplay.ts",
      "src/management/pages/researchPresentation.ts",
      "src/management/components/case-file/",
      "src/agora/useAgoraWriteAccess.ts",
      "src/lib/bff-v1/agora/identity.ts",
      "src/routes/management/meetings.tsx",
    ],
    emptyDataPolicy: "must-have-data",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
    tabs: [
      { id: "upcoming", labelKey: "meetingsCenter.tabs.upcoming" },
      { id: "history", labelKey: "meetingsCenter.tabs.history" },
      { id: "proposals", labelKey: "meetingsCenter.tabs.proposals" },
      { id: "rules", labelKey: "meetingsCenter.tabs.rules" },
    ],
  },
};

export function canonicalCenterUrl(center: ManagementCenterId, tab?: string, extraParams?: Record<string, string | undefined>): string {
  const def = CANONICAL_CENTERS[center];
  const params = new URLSearchParams();
  params.set("tab", tab || def.defaultTab);
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      if (v !== undefined && v !== "") params.set(k, v);
    }
  }
  return `${def.path}?${params.toString()}`;
}

export interface ManagementNavItem extends ManagementRouteContractFields {
  /** Stable identity for duplicate-detection and dedupeKey highlighting. */
  id: string;
  to: string;
  labelKey: string;
  icon: LucideIcon;
  /** Only set when several nav entries should share one active-highlight. */
  dedupeKey?: string;
}

export interface ManagementNavGroup {
  id: string;
  labelKey: string;
  items: readonly ManagementNavItem[];
}

// Sidebar groups — TARGET_INFORMATION_ARCHITECTURE.md "Sidebar Groups".
// Every pre-existing sidebar item is assigned exactly once; portfolio-book,
// performance-attribution, persona-league, quarterly-ranking, and
// promotion-allocation are retired from direct sidebar visibility in favor
// of the three canonical centers below (see MGMT-PERF-IA-001 evidence for
// the full old-item -> new-group accounting).
export const MANAGEMENT_SIDEBAR_GROUPS: readonly ManagementNavGroup[] = [
  {
    id: "operational-overview",
    labelKey: "groups.operationalOverview",
    items: [
      {
        id: "cockpit",
        to: "/management/cockpit",
        labelKey: "nav.managementCockpit",
        icon: Compass,
        dedupeKey: "cockpit",
        lifecycle: "active",
        ownerDomain: "operational-overview",
        sourcePaths: [
          "src/management/pages/oversight/_core.tsx",
          "src/management/components/cockpit/CockpitAttention.tsx",
          "src/management/components/cockpit/CockpitToday.tsx",
          "src/management/components/cockpit/DataSourceHealthSnapshot.tsx",
          "src/management/components/cockpit/QuarterlyRankingCountdown.tsx",
          "src/management/components/cockpit/SystemStateStrip.tsx",
          "src/management/components/cockpit/TotalCapitalSnapshot.tsx",
          "src/management/components/cockpit/TradingCompetition.tsx",
          "src/management/navigation/tradeJourneyLinks.ts",
          "src/management/pages/agent/ManagementAgentRedirect.tsx",
          "src/routes/management/agent.tsx",
          "src/routes/management/oversight.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      {
        id: "trade-journeys",
        to: "/management/trade-journeys",
        labelKey: "nav.tradeJourneys",
        icon: Route,
        lifecycle: "active",
        ownerDomain: "operational-overview",
        sourcePaths: [
          "src/management/pages/trade-journeys/",
          "src/management/navigation/tradeJourneyLinks.ts",
          "src/routes/management/tradeJourneys.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      {
        id: "persona-fleet",
        to: "/management/persona-fleet",
        labelKey: "nav.personaFleet",
        icon: Users,
        dedupeKey: "fleet",
        lifecycle: "active",
        ownerDomain: "operational-overview",
        sourcePaths: [
          "src/management/pages/oversight/_core.tsx",
          "src/management/pages/oversight/personaFleetDataSources.ts",
          "src/management/pages/oversight/personaFleetFilters.ts",
          "src/management/pages/oversight/personaFleetLinks.ts",
          "src/routes/management/oversight.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "gated-write",
        maxLatencyMs: 10000,
      },
      {
        id: "human-inbox",
        to: "/management/human-inbox",
        labelKey: "nav.humanInbox",
        icon: Eye,
        dedupeKey: "humanQueue",
        lifecycle: "active",
        ownerDomain: "operational-overview",
        sourcePaths: [
          "src/management/pages/oversight/_core.tsx",
          "src/management/pages/oversight/HumanGateDetail.tsx",
          "src/management/pages/meetings/MeetingActionCards.tsx",
          "src/management/pages/meetings/meetingDisplay.ts",
          "src/management/pages/researchPresentation.ts",
          "src/management/navigation/tradeJourneyLinks.ts",
          "src/routes/management/oversight.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "trading-pulse",
        to: "/management/trading-pulse",
        labelKey: "nav.tradingPulse",
        icon: Target,
        lifecycle: "active",
        ownerDomain: "operational-overview",
        sourcePaths: [
          "src/management/pages/oversight/_core.tsx",
          "src/management/navigation/tradeJourneyLinks.ts",
          "src/routes/management/oversight.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      {
        id: "persona-intent",
        to: "/management/persona-intent",
        labelKey: "nav.personaIntent",
        icon: Brain,
        lifecycle: "active",
        ownerDomain: "operational-overview",
        sourcePaths: [
          "src/management/pages/oversight/PersonaIntentTraces.tsx",
          "src/routes/management/oversight.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
    ],
  },
  {
    id: "performance-and-risk",
    labelKey: "groups.performanceAndRisk",
    items: [
      {
        id: "performance-center",
        to: canonicalCenterUrl("performance"),
        labelKey: "nav.performanceCenter",
        icon: BarChart3,
        ...contractFromCenter(CANONICAL_CENTERS.performance),
      },
      {
        id: "risk-center",
        to: "/management/risk",
        labelKey: "nav.riskCenter",
        icon: AlertOctagon,
        lifecycle: "active",
        ownerDomain: "performance-and-risk",
        sourcePaths: [
          "src/management/pages/RiskCenter.tsx",
          "src/management/pages/Lists.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
    ],
  },
  {
    id: "ranking-and-governance",
    labelKey: "groups.rankingAndGovernance",
    items: [
      {
        id: "rankings-center",
        to: canonicalCenterUrl("rankings"),
        labelKey: "nav.rankingsCenter",
        icon: Trophy,
        ...contractFromCenter(CANONICAL_CENTERS.rankings),
      },
      {
        id: "governance-decisions",
        to: canonicalCenterUrl("governance-decisions"),
        labelKey: "nav.governanceDecisions",
        icon: ClipboardCheck,
        ...contractFromCenter(CANONICAL_CENTERS["governance-decisions"]),
      },
    ],
  },
  {
    id: "research-and-evolution",
    labelKey: "groups.researchAndEvolution",
    items: [
      {
        id: "meetings",
        to: "/management/meetings",
        labelKey: "nav.meetingsCenter",
        icon: MessagesSquare,
        ...contractFromCenter(CANONICAL_CENTERS.meetings),
      },
      {
        id: "experiments",
        to: "/management/experiments",
        labelKey: "nav.experiments",
        icon: FlaskConical,
        lifecycle: "active",
        ownerDomain: "research-and-evolution",
        sourcePaths: [
          "src/management/pages/Lists.tsx",
          "src/management/pages/ResearchDetail.tsx",
          "src/management/pages/ResearchReasonText.tsx",
          "src/management/pages/researchPresentation.ts",
          "src/management/pages/meetings/meetingDisplay.ts",
          "src/management/components/discovery/",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "evolution-journal",
        to: "/management/evolution-journal",
        labelKey: "nav.evolutionJournal",
        icon: GitBranch,
        lifecycle: "active",
        ownerDomain: "research-and-evolution",
        sourcePaths: [
          "src/management/pages/oversight/_core.tsx",
          "src/management/pages/oversight/evolutionJournalFocus.ts",
          "src/management/pages/oversight/paperPolicyApproval.ts",
          "src/routes/management/oversight.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "evolution",
        to: "/management/evolution",
        labelKey: "nav.evolution",
        icon: GitBranch,
        lifecycle: "active",
        ownerDomain: "research-and-evolution",
        sourcePaths: [
          "src/management/pages/Lists.tsx",
          "src/management/pages/EvolutionDetail.tsx",
          "src/management/pages/oversight/evolutionJournalFocus.ts",
          "src/management/components/discovery/",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "alpha-factory",
        to: "/management/alpha-factory",
        labelKey: "nav.alphaFactory",
        icon: Factory,
        lifecycle: "active",
        ownerDomain: "research-and-evolution",
        sourcePaths: [
          "src/management/pages/phase2/AlphaFactoryBoard.tsx",
          "src/management/pages/phase2/alphaFactoryData.ts",
          "src/management/pages/researchPresentation.ts",
          "src/management/pages/meetings/meetingDisplay.ts",
          "src/management/components/discovery/",
          "src/routes/management/phase2.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      // FE-MGMT-PERSONA-TOOLS-FROM-AGORA-20261127: persona operator tools moved from Agora.
      {
        id: "persona-memory-review",
        to: "/management/persona-tools/memory",
        labelKey: "nav.personaMemoryReview",
        icon: Brain,
        lifecycle: "active",
        ownerDomain: "research-and-evolution",
        sourcePaths: [
          "src/management/pages/persona-tools/MemoryReviewPage.tsx",
          "src/management/pages/persona-tools/shared.tsx",
          "src/management/pages/Lists.tsx",
          "src/lib/bff-v1/agora/learning.ts",
          "src/agora/pages/learning/shared.tsx",
          "src/agora/useAgoraWriteAccess.ts",
          "src/lib/bff-v1/agora/identity.ts",
          "src/routes/management/personaTools.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "persona-lab",
        to: "/management/persona-tools/lab",
        labelKey: "nav.personaLab",
        icon: FlaskConical,
        lifecycle: "active",
        ownerDomain: "research-and-evolution",
        sourcePaths: [
          "src/management/pages/persona-tools/PersonaLabPage.tsx",
          "src/management/pages/persona-tools/shared.tsx",
          "src/management/pages/Lists.tsx",
          "src/lib/bff-v1/agora/learning.ts",
          "src/agora/pages/learning/shared.tsx",
          "src/agora/useAgoraWriteAccess.ts",
          "src/lib/bff-v1/agora/identity.ts",
          "src/routes/management/personaTools.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "persona-feedback",
        to: "/management/persona-tools/feedback",
        labelKey: "nav.personaFeedback",
        icon: MessagesSquare,
        lifecycle: "active",
        ownerDomain: "research-and-evolution",
        sourcePaths: [
          "src/management/pages/persona-tools/FeedbackPage.tsx",
          "src/management/pages/persona-tools/shared.tsx",
          "src/management/pages/Lists.tsx",
          "src/lib/bff-v1/agora/learning.ts",
          "src/agora/pages/learning/shared.tsx",
          "src/agora/useAgoraWriteAccess.ts",
          "src/lib/bff-v1/agora/identity.ts",
          "src/routes/management/personaTools.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
    ],
  },
  {
    id: "registry-and-lineage",
    labelKey: "groups.registryAndLineage",
    items: [
      {
        id: "strategies",
        to: "/management/strategies",
        labelKey: "nav.strategyRegistry",
        icon: Boxes,
        lifecycle: "active",
        ownerDomain: "registry-and-lineage",
        sourcePaths: [
          "src/management/pages/Lists.tsx",
          "src/management/pages/StrategyDetail.tsx",
          "src/management/navigation/tradeJourneyLinks.ts",
          "src/management/components/discovery/",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "personas",
        to: "/management/personas",
        labelKey: "nav.personaRegistry",
        icon: Users,
        dedupeKey: "personas",
        lifecycle: "active",
        ownerDomain: "registry-and-lineage",
        sourcePaths: [
          "src/management/pages/Lists.tsx",
          "src/management/pages/PersonaDetail.tsx",
          "src/management/pages/PersonaOnboarding.tsx",
          "src/management/pages/personaDetailData.ts",
          "src/management/pages/researchPresentation.ts",
          "src/management/pages/meetings/meetingDisplay.ts",
          "src/management/navigation/tradeJourneyLinks.ts",
          "src/management/lib/personaReadiness.ts",
          "src/management/components/persona/",
          "src/management/components/case-file/",
          "src/agora/useAgoraWriteAccess.ts",
          "src/lib/bff-v1/agora/identity.ts",
          "src/lib/bff-v1/agora/interaction.ts",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "artifacts",
        to: "/management/artifacts",
        labelKey: "nav.artifacts",
        icon: Database,
        lifecycle: "active",
        ownerDomain: "registry-and-lineage",
        sourcePaths: [
          "src/management/pages/Lists.tsx",
          "src/management/pages/ArtifactDetail.tsx",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "lineage",
        to: "/management/lineage",
        labelKey: "nav.lineage",
        icon: Workflow,
        lifecycle: "active",
        ownerDomain: "registry-and-lineage",
        sourcePaths: [
          "src/management/pages/phase2/LineageExplorer.tsx",
          "src/routes/management/phase2.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      {
        id: "evidence",
        to: "/management/evidence",
        labelKey: "nav.evidenceExplorer",
        icon: FileText,
        lifecycle: "active",
        ownerDomain: "registry-and-lineage",
        sourcePaths: [
          "src/management/pages/oversight/_core.tsx",
          "src/routes/management/evidence.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      {
        id: "postmortems",
        to: "/management/postmortems",
        labelKey: "nav.postmortems",
        icon: FileText,
        lifecycle: "active",
        ownerDomain: "registry-and-lineage",
        sourcePaths: [
          "src/management/pages/phase2/PostmortemLibrary.tsx",
          "src/routes/management/phase2.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
    ],
  },
  {
    id: "execution-operations",
    labelKey: "groups.executionOperations",
    items: [
      {
        id: "deployments",
        to: "/management/deployments",
        labelKey: "nav.deployments",
        icon: Rocket,
        lifecycle: "active",
        ownerDomain: "execution-operations",
        sourcePaths: [
          "src/management/pages/Lists.tsx",
          "src/management/pages/DeploymentDetail.tsx",
          "src/management/navigation/tradeJourneyLinks.ts",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "runtimes",
        to: "/management/runtimes",
        labelKey: "nav.runtimes",
        icon: Server,
        lifecycle: "active",
        ownerDomain: "execution-operations",
        sourcePaths: [
          "src/management/pages/Runtimes.tsx",
          "src/management/pages/runtimeFleetFallback.ts",
          "src/management/navigation/tradeJourneyLinks.ts",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "loops",
        to: "/management/loops",
        labelKey: "nav.loops",
        icon: Workflow,
        dedupeKey: "loops",
        lifecycle: "active",
        ownerDomain: "execution-operations",
        sourcePaths: [
          "src/management/pages/v5/V5Pages.tsx",
          "src/management/pages/v5/ExecutionLoop.tsx",
          "src/management/pages/v5/OptimizationLoop.tsx",
          "src/management/pages/v5/ResearchLoop.tsx",
          "src/management/pages/v5/LoopRunDrawer.tsx",
          "src/management/pages/v5/PersonaHealthMatrix.tsx",
          "src/management/pages/v5/ResearchLoopFocus.ts",
          "src/components/management/LoopTruthView.tsx",
          "src/routes/management/v5.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "incidents",
        to: "/management/incidents",
        labelKey: "nav.incidents",
        icon: AlertOctagon,
        lifecycle: "active",
        ownerDomain: "execution-operations",
        sourcePaths: [
          "src/management/pages/Operations.tsx",
          "src/management/pages/IncidentDetail.tsx",
          "src/management/navigation/tradeJourneyLinks.ts",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 6000,
      },
      {
        id: "jobs",
        to: "/management/jobs",
        labelKey: "nav.jobs",
        icon: ListChecks,
        lifecycle: "active",
        ownerDomain: "execution-operations",
        sourcePaths: [
          "src/management/pages/Operations.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "alerts",
        to: "/management/alerts",
        labelKey: "nav.alerts",
        icon: Bell,
        lifecycle: "active",
        ownerDomain: "execution-operations",
        sourcePaths: [
          "src/management/pages/Operations.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 6000,
      },
      {
        id: "governance-queue",
        to: "/management/governance",
        labelKey: "nav.governance",
        icon: ClipboardCheck,
        lifecycle: "active",
        ownerDomain: "execution-operations",
        sourcePaths: [
          "src/management/pages/phase2/GovernanceQueue.tsx",
          "src/management/pages/GovernanceReview.tsx",
          "src/management/components/governance/PolicyValidatorPanel.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "approvals",
        to: "/management/approvals",
        labelKey: "nav.approvals",
        icon: ClipboardCheck,
        dedupeKey: "humanQueue",
        lifecycle: "active",
        ownerDomain: "execution-operations",
        sourcePaths: [
          "src/management/pages/Operations.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "gated-write",
        maxLatencyMs: 6000,
      },
    ],
  },
  {
    id: "live-readiness-and-system",
    labelKey: "groups.liveReadinessAndSystem",
    items: [
      {
        id: "readiness-ep5",
        to: "/management/readiness/ep5",
        labelKey: "readiness.ep5Title",
        icon: ShieldAlert,
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/oversight/Ep5CanaryReadiness.tsx",
          "src/management/components/readiness/",
          "src/routes/management/readiness.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      {
        id: "readiness-broker-live",
        to: "/management/readiness/broker-live",
        labelKey: "nav.brokerLiveReadiness",
        icon: ShieldAlert,
        dedupeKey: "brokerLive",
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/oversight/BrokerLiveReadiness.tsx",
          "src/management/pages/oversight/LiveReadinessPage.tsx",
          "src/management/components/readiness/",
          "src/routes/management/readiness.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      {
        id: "readiness-bff-ha",
        to: "/management/readiness/bff-ha",
        labelKey: "nav.bffHaReadiness",
        icon: Server,
        dedupeKey: "bffHa",
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/oversight/BffHaReadiness.tsx",
          "src/management/pages/oversight/LiveReadinessPage.tsx",
          "src/management/components/readiness/",
          "src/routes/management/readiness.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      {
        id: "readiness-strict-publish",
        to: "/management/readiness/strict-publish",
        labelKey: "nav.strictPublishAudit",
        icon: ShieldCheck,
        dedupeKey: "strict",
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/oversight/StrictPublishAudit.tsx",
          "src/management/pages/oversight/LiveReadinessPage.tsx",
          "src/management/components/readiness/",
          "src/routes/management/readiness.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 8000,
      },
      {
        id: "data-sources",
        to: "/management/data-sources",
        labelKey: "nav.dataSourcesManagement",
        icon: Database,
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/DataSourcesPage.tsx",
          "src/management/pages/oversight/DataSourceManagement.tsx",
          "src/management/pages/oversight/dataSources/",
          "src/management/pages/oversight/personaFleetDataSources.ts",
          "src/management/components/discovery/",
          "src/lib/bff-v1/agora/operationalReadiness.ts",
          "src/routes/management/readiness.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "gated-write",
        maxLatencyMs: 10000,
      },
      {
        id: "llm-provider-auth",
        to: "/management/llm-provider-auth",
        labelKey: "nav.llmProviderAuth",
        icon: KeyRound,
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/oversight/OpenClawLlmAuthPage.tsx",
          "src/management/components/openclaw/",
          "src/routes/management/readiness.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "gated-write",
        maxLatencyMs: 8000,
      },
      {
        id: "governance-policies",
        to: "/management/governance/policies",
        labelKey: "nav.routePolicies",
        icon: ClipboardCheck,
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/governance/RoutePoliciesList.tsx",
          "src/management/pages/governance/RoutePolicyDetail.tsx",
          "src/management/components/governance/PolicyVersionDiff.tsx",
          "src/management/components/governance/RoutePolicyEditor.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "permissions",
        to: "/management/governance/permissions",
        labelKey: "nav.permissions",
        icon: ShieldCheck,
        lifecycle: "dormant",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/governance/PermissionMatrixPage.tsx",
          "src/management/components/governance/PermissionMatrix.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "memory-governance",
        to: "/management/governance/memory",
        labelKey: "nav.memoryGov",
        icon: Brain,
        lifecycle: "dormant",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/governance/MemoryGovernancePage.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "consult-rules",
        to: "/management/governance/consult",
        labelKey: "nav.consultRules",
        icon: MessagesSquare,
        lifecycle: "dormant",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/governance/ConsultRulesPage.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "tools",
        to: "/management/tools",
        labelKey: "nav.tools",
        icon: Wrench,
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/CapabilitiesLists.tsx",
          "src/management/pages/ToolDetail.tsx",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "mcp",
        to: "/management/mcp",
        labelKey: "nav.mcp",
        icon: Network,
        lifecycle: "dormant",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/CapabilitiesLists.tsx",
          "src/management/pages/McpDetail.tsx",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "skills",
        to: "/management/skills",
        labelKey: "nav.skills",
        icon: Sparkles,
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/CapabilitiesLists.tsx",
          "src/management/pages/SkillDetail.tsx",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "workflows",
        to: "/management/workflows",
        labelKey: "nav.workflowTemplates",
        icon: Workflow,
        lifecycle: "dormant",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/phase2/WorkflowTemplates.tsx",
          "src/routes/management/phase2.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "hooks",
        to: "/management/hooks",
        labelKey: "nav.hooks",
        icon: Clock,
        lifecycle: "dormant",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/phase2/HookCronManager.tsx",
          "src/routes/management/phase2.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "channels",
        to: "/management/channels",
        labelKey: "nav.channels",
        icon: Radio,
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/CapabilitiesLists.tsx",
          "src/management/pages/ChannelDetail.tsx",
          "src/routes/management/registry.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "audit",
        to: "/management/audit",
        labelKey: "nav.audit",
        icon: ScrollText,
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/Operations.tsx",
          "src/routes/management/operations.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "read-only",
        maxLatencyMs: 6000,
      },
      {
        id: "settings",
        to: "/management/settings",
        labelKey: "nav.settings",
        icon: Settings,
        lifecycle: "active",
        ownerDomain: "live-readiness-and-system",
        sourcePaths: [
          "src/management/pages/phase2/Settings.tsx",
          "src/routes/management/phase2.tsx",
        ],
        emptyDataPolicy: "may-be-empty",
        writeMode: "local-preferences",
        maxLatencyMs: 2000,
      },
    ],
  },
];

export interface ManagementNonSidebarRoute extends ManagementRouteContractFields {
  /** Stable id for route contract checks and affected-route selection. */
  id: string;
  /** Route pathname pattern as mounted in App.tsx. */
  path: string;
  /** Sidebar route id that owns this detail/sub-route, when applicable. */
  parentRouteId?: string;
}

/** Mounted /management/* routes intentionally outside the primary sidebar:
 *  dormant surfaces, hidden studios, and entity detail/sub-routes. */
export const MANAGEMENT_NON_SIDEBAR_ROUTES: readonly ManagementNonSidebarRoute[] = [
  {
    id: "knowledge",
    path: "/management/knowledge",
    lifecycle: "dormant",
    ownerDomain: "registry-and-lineage",
    sourcePaths: [
      "src/management/pages/phase2/KnowledgeInbox.tsx",
      "src/routes/management/phase2.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 6000,
  },
  {
    id: "studio-formula",
    path: "/management/studios/formula",
    lifecycle: "hidden",
    ownerDomain: "research-and-evolution",
    sourcePaths: [
      "src/management/pages/studios/FormulaStudio.tsx",
      "src/management/components/studios/",
      "src/routes/management/studios.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 8000,
  },
  {
    id: "studio-skill-sandbox",
    path: "/management/studios/skill-sandbox",
    lifecycle: "hidden",
    ownerDomain: "research-and-evolution",
    sourcePaths: [
      "src/management/pages/studios/SkillSandboxStudio.tsx",
      "src/routes/management/studios.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "human-gate-detail",
    path: "/management/human-inbox/:id",
    parentRouteId: "human-inbox",
    lifecycle: "hidden",
    ownerDomain: "operational-overview",
    sourcePaths: [
      "src/management/pages/oversight/HumanGateDetail.tsx",
      "src/management/pages/meetings/MeetingActionCards.tsx",
      "src/management/pages/meetings/meetingDisplay.ts",
      "src/management/pages/researchPresentation.ts",
      "src/routes/management/oversight.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "evidence-detail",
    path: "/management/evidence/:id",
    parentRouteId: "evidence",
    lifecycle: "hidden",
    ownerDomain: "registry-and-lineage",
    sourcePaths: [
      "src/management/pages/oversight/_core.tsx",
      "src/routes/management/evidence.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 8000,
  },
  {
    id: "trade-journey-detail",
    path: "/management/trade-journeys/:journeyId",
    parentRouteId: "trade-journeys",
    lifecycle: "hidden",
    ownerDomain: "operational-overview",
    sourcePaths: [
      "src/management/pages/trade-journeys/",
      "src/management/navigation/tradeJourneyLinks.ts",
      "src/routes/management/tradeJourneys.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 8000,
  },
  {
    id: "persona-intent-detail",
    path: "/management/persona-intent/:id",
    parentRouteId: "persona-intent",
    lifecycle: "hidden",
    ownerDomain: "operational-overview",
    sourcePaths: [
      "src/management/pages/oversight/PersonaIntentTraces.tsx",
      "src/routes/management/oversight.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 8000,
  },
  {
    id: "loops-execution",
    path: "/management/loops/execution",
    parentRouteId: "loops",
    lifecycle: "hidden",
    ownerDomain: "execution-operations",
    sourcePaths: [
      "src/management/pages/v5/ExecutionLoop.tsx",
      "src/management/pages/v5/LoopRunDrawer.tsx",
      "src/components/management/LoopTruthView.tsx",
      "src/routes/management/v5.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "loops-optimization",
    path: "/management/loops/optimization",
    parentRouteId: "loops",
    lifecycle: "hidden",
    ownerDomain: "execution-operations",
    sourcePaths: [
      "src/management/pages/v5/OptimizationLoop.tsx",
      "src/management/pages/v5/LoopRunDrawer.tsx",
      "src/components/management/LoopTruthView.tsx",
      "src/routes/management/v5.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 8000,
  },
  {
    id: "loops-research",
    path: "/management/loops/research",
    parentRouteId: "loops",
    lifecycle: "hidden",
    ownerDomain: "execution-operations",
    sourcePaths: [
      "src/management/pages/v5/ResearchLoop.tsx",
      "src/management/pages/v5/ResearchLoopFocus.ts",
      "src/management/pages/v5/LoopRunDrawer.tsx",
      "src/components/management/LoopTruthView.tsx",
      "src/routes/management/v5.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "loops-kind",
    path: "/management/loops/:kind",
    parentRouteId: "loops",
    lifecycle: "hidden",
    ownerDomain: "execution-operations",
    sourcePaths: [
      "src/management/pages/v5/V5Pages.tsx",
      "src/management/pages/v5/LoopRunDrawer.tsx",
      "src/components/management/LoopTruthView.tsx",
      "src/routes/management/v5.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "strategy-detail",
    path: "/management/strategies/:id",
    parentRouteId: "strategies",
    lifecycle: "hidden",
    ownerDomain: "registry-and-lineage",
    sourcePaths: [
      "src/management/pages/StrategyDetail.tsx",
      "src/management/navigation/tradeJourneyLinks.ts",
      "src/management/components/discovery/",
      "src/management/components/detail/LinkedBlock.tsx",
      "src/management/components/detail/MetricFreezeBadge.tsx",
      "src/management/components/detail/RuleDescription.tsx",
      "src/management/components/detail/StrategyCostsTab.tsx",
      "src/management/components/detail/StrategyDataFeaturesTab.tsx",
      "src/management/components/detail/StrategyPaperLiveTab.tsx",
      "src/management/components/detail/StrategyParamsEditor.tsx",
      "src/management/components/detail/StrategyPerformanceTab.tsx",
      "src/management/components/detail/StrategySpecTab.tsx",
      "src/management/components/detail/VersionDiffViewer.tsx",
      "src/management/components/detail/strategyRuleText.ts",
      "src/management/components/detail/useStrategyPaperResults.ts",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "persona-detail",
    path: "/management/personas/:id",
    parentRouteId: "personas",
    lifecycle: "hidden",
    ownerDomain: "registry-and-lineage",
    sourcePaths: [
      "src/management/pages/PersonaDetail.tsx",
      "src/management/pages/personaDetailData.ts",
      "src/management/pages/researchPresentation.ts",
      "src/management/pages/meetings/meetingDisplay.ts",
      "src/management/navigation/tradeJourneyLinks.ts",
      "src/management/lib/personaReadiness.ts",
      "src/management/components/persona/",
      "src/management/components/case-file/",
      "src/management/components/detail/ActivityMonitor.tsx",
      "src/management/components/detail/MemoryGovernanceQueue.tsx",
      "src/management/components/detail/PermissionMatrixEmbed.tsx",
      "src/management/components/detail/PersonaCapitalBindingTab.tsx",
      "src/management/components/detail/PersonaEvaluationsTab.tsx",
      "src/management/components/detail/PersonaIdentityTab.tsx",
      "src/management/components/detail/PersonaPolicyViolationsTab.tsx",
      "src/management/components/detail/PersonaRiskPolicyPanel.tsx",
      "src/management/components/detail/PersonaStrategyOwnershipTab.tsx",
      "src/management/components/detail/PersonaTradeJournalTab.tsx",
      "src/management/components/detail/PersonaVersionHistoryTab.tsx",
      "src/management/components/detail/PersonaWorkspaceTab.tsx",
      "src/management/components/detail/RoutePolicyPreview.tsx",
      "src/management/components/detail/RuleDescription.tsx",
      "src/management/components/detail/VersionDiffViewer.tsx",
      "src/management/components/detail/strategyRuleText.ts",
      "src/agora/useAgoraWriteAccess.ts",
      "src/lib/bff-v1/agora/identity.ts",
      "src/lib/bff-v1/agora/interaction.ts",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "persona-onboarding",
    path: "/management/personas/:id/onboarding",
    parentRouteId: "personas",
    lifecycle: "hidden",
    ownerDomain: "registry-and-lineage",
    sourcePaths: [
      "src/management/pages/PersonaOnboarding.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "capital-pool-detail",
    path: "/management/capital/:id",
    parentRouteId: "governance-decisions",
    lifecycle: "hidden",
    ownerDomain: "ranking-and-governance",
    sourcePaths: [
      "src/management/pages/CapitalPoolDetail.tsx",
      "src/management/pages/capitalPoolsFleetFallback.ts",
      "src/management/navigation/tradeJourneyLinks.ts",
      "src/management/components/detail/AllocationLimitsManager.tsx",
      "src/management/components/detail/AllocationSimulationPanel.tsx",
      "src/management/components/detail/BindingsMatrix.tsx",
      "src/management/components/detail/FreezeUnfreezePanel.tsx",
      "src/management/components/detail/MandatePanel.tsx",
      "src/management/components/detail/RiskBudgetPanel.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "capital-bindings",
    path: "/management/bindings",
    parentRouteId: "governance-decisions",
    lifecycle: "hidden",
    ownerDomain: "ranking-and-governance",
    sourcePaths: [
      "src/management/components/detail/BindingsMatrix.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 8000,
  },
  {
    id: "capital-binding-detail",
    path: "/management/bindings/:id",
    parentRouteId: "governance-decisions",
    lifecycle: "hidden",
    ownerDomain: "ranking-and-governance",
    sourcePaths: [
      "src/management/components/detail/BindingsMatrix.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 8000,
  },
  {
    id: "ranking-formula-detail",
    path: "/management/ranking/formulas/:id",
    parentRouteId: "governance-decisions",
    lifecycle: "hidden",
    ownerDomain: "ranking-and-governance",
    sourcePaths: [
      "src/management/pages/RankingFormulaDetail.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 8000,
  },
  {
    id: "rebalance-detail",
    path: "/management/rebalance/:id",
    parentRouteId: "governance-decisions",
    lifecycle: "hidden",
    ownerDomain: "ranking-and-governance",
    sourcePaths: [
      "src/management/pages/RebalanceDetail.tsx",
      "src/management/components/detail/AllocationSimulationPanel.tsx",
      "src/management/components/detail/ConstraintChecker.tsx",
      "src/management/components/detail/MetricFreezeBadge.tsx",
      "src/management/components/detail/MetricFreezeManager.tsx",
      "src/management/components/detail/OverrideManager.tsx",
      "src/management/components/detail/RebalanceWorkflowTab.tsx",
      "src/management/components/detail/WorkflowStepper.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "evolution-detail",
    path: "/management/evolution/:id",
    parentRouteId: "evolution",
    lifecycle: "hidden",
    ownerDomain: "research-and-evolution",
    sourcePaths: [
      "src/management/pages/EvolutionDetail.tsx",
      "src/management/components/discovery/",
      "src/management/components/detail/EvolutionCandidatesTab.tsx",
      "src/management/components/detail/EvolutionFreezePanel.tsx",
      "src/management/components/detail/FitnessFormulaPanel.tsx",
      "src/management/components/detail/MutationRuleManager.tsx",
      "src/management/components/detail/PromotionPanel.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "meeting-detail",
    path: "/management/meetings/:id",
    parentRouteId: "meetings",
    lifecycle: "hidden",
    ownerDomain: "research-and-evolution",
    sourcePaths: [
      "src/management/pages/meetings/MeetingDetailPage.tsx",
      "src/management/pages/meetings/MeetingActionCards.tsx",
      "src/management/pages/meetings/meetingDisplay.ts",
      "src/management/pages/researchPresentation.ts",
      "src/management/components/case-file/",
      "src/agora/useAgoraWriteAccess.ts",
      "src/lib/bff-v1/agora/identity.ts",
      "src/routes/management/meetings.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "experiment-detail",
    path: "/management/experiments/:id",
    parentRouteId: "experiments",
    lifecycle: "hidden",
    ownerDomain: "research-and-evolution",
    sourcePaths: [
      "src/management/pages/ResearchDetail.tsx",
      "src/management/pages/ResearchReasonText.tsx",
      "src/management/pages/researchPresentation.ts",
      "src/management/pages/meetings/meetingDisplay.ts",
      "src/management/components/discovery/",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "artifact-detail",
    path: "/management/artifacts/:id",
    parentRouteId: "artifacts",
    lifecycle: "hidden",
    ownerDomain: "registry-and-lineage",
    sourcePaths: [
      "src/management/pages/ArtifactDetail.tsx",
      "src/management/components/detail/ArtifactDiffPanel.tsx",
      "src/management/components/detail/ArtifactRollbackPanel.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "incident-detail",
    path: "/management/incidents/:id",
    parentRouteId: "incidents",
    lifecycle: "hidden",
    ownerDomain: "execution-operations",
    sourcePaths: [
      "src/management/pages/IncidentDetail.tsx",
      "src/management/navigation/tradeJourneyLinks.ts",
      "src/routes/management/operations.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "governance-policy-detail",
    path: "/management/governance/policies/:id",
    parentRouteId: "governance-policies",
    lifecycle: "hidden",
    ownerDomain: "live-readiness-and-system",
    sourcePaths: [
      "src/management/pages/governance/RoutePolicyDetail.tsx",
      "src/management/components/governance/PolicyVersionDiff.tsx",
      "src/management/components/governance/RoutePolicyEditor.tsx",
      "src/routes/management/operations.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 6000,
  },
  {
    id: "governance-review-detail",
    path: "/management/governance/:id",
    parentRouteId: "governance-queue",
    lifecycle: "hidden",
    ownerDomain: "execution-operations",
    sourcePaths: [
      "src/management/pages/GovernanceReview.tsx",
      "src/management/components/governance/PolicyValidatorPanel.tsx",
      "src/routes/management/operations.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "deployment-detail",
    path: "/management/deployments/:id",
    parentRouteId: "deployments",
    lifecycle: "hidden",
    ownerDomain: "execution-operations",
    sourcePaths: [
      "src/management/pages/DeploymentDetail.tsx",
      "src/management/navigation/tradeJourneyLinks.ts",
      "src/management/components/detail/DeploymentStagesPanel.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  },
  {
    id: "tool-detail",
    path: "/management/tools/:id",
    parentRouteId: "tools",
    lifecycle: "hidden",
    ownerDomain: "live-readiness-and-system",
    sourcePaths: [
      "src/management/pages/ToolDetail.tsx",
      "src/management/components/CapabilityDetailEmptyState.tsx",
      "src/management/components/detail/ActivityMonitor.tsx",
      "src/management/components/detail/ToolSchemaPanel.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 6000,
  },
  {
    id: "mcp-server-detail",
    path: "/management/mcp/:id",
    parentRouteId: "mcp",
    lifecycle: "hidden",
    ownerDomain: "live-readiness-and-system",
    sourcePaths: [
      "src/management/pages/McpDetail.tsx",
      "src/management/components/CapabilityDetailEmptyState.tsx",
      "src/management/components/detail/ActivityMonitor.tsx",
      "src/management/components/detail/McpRegistryPanel.tsx",
      "src/management/components/detail/McpSecretsPanel.tsx",
      "src/management/components/detail/McpServerSchemaPanel.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 6000,
  },
  {
    id: "mcp-tool-detail",
    path: "/management/mcp-tools/:id",
    parentRouteId: "mcp",
    lifecycle: "hidden",
    ownerDomain: "live-readiness-and-system",
    sourcePaths: [
      "src/management/pages/McpDetail.tsx",
      "src/management/components/CapabilityDetailEmptyState.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 6000,
  },
  {
    id: "skill-detail",
    path: "/management/skills/:id",
    parentRouteId: "skills",
    lifecycle: "hidden",
    ownerDomain: "live-readiness-and-system",
    sourcePaths: [
      "src/management/pages/SkillDetail.tsx",
      "src/management/components/CapabilityDetailEmptyState.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 6000,
  },
  {
    id: "channel-detail",
    path: "/management/channels/:id",
    parentRouteId: "channels",
    lifecycle: "hidden",
    ownerDomain: "live-readiness-and-system",
    sourcePaths: [
      "src/management/pages/ChannelDetail.tsx",
      "src/routes/management/registry.tsx",
    ],
    emptyDataPolicy: "may-be-empty",
    writeMode: "read-only",
    maxLatencyMs: 6000,
  },
];

export interface CompatibilityRedirectRoute {
  id: string;
  path: string;
  targetPath: string;
  lifecycle: "deprecated-redirect";
  owner: "management-frontend";
  reviewAfter: string;
}

/** Mounted /management/* compatibility redirects handled directly in App.tsx
 *  outside the canonical-center LEGACY_REDIRECTS matrix. */
export const COMPATIBILITY_REDIRECT_ROUTES: readonly CompatibilityRedirectRoute[] = [
  { id: "agent-to-cockpit", path: "/management/agent", targetPath: "/management/cockpit", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2027-03-01" },
  { id: "agent-thread-to-cockpit", path: "/management/agent/:threadId", targetPath: "/management/cockpit", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2027-03-01" },
  { id: "control-room-to-cockpit", path: "/management/control-room", targetPath: "/management/cockpit", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "one-ring-to-cockpit", path: "/management/one-ring", targetPath: "/management/cockpit", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "control-room-legacy-to-cockpit", path: "/management/control-room-legacy", targetPath: "/management/cockpit", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "overview-to-cockpit", path: "/management/overview", targetPath: "/management/cockpit", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "overview-legacy-to-cockpit", path: "/management/overview-legacy", targetPath: "/management/cockpit", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "command-center-to-cockpit", path: "/management/command-center", targetPath: "/management/cockpit", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "ask-to-cockpit", path: "/management/ask", targetPath: "/management/cockpit", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "broker-live-to-readiness", path: "/management/broker-live", targetPath: "/management/readiness/broker-live", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "openclaw-llm-auth-alias", path: "/management/openclaw-llm-auth", targetPath: "/management/llm-provider-auth", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "system-bff-ha-alias", path: "/management/system/bff-ha", targetPath: "/management/readiness/bff-ha", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "system-strict-publish-alias", path: "/management/system/strict-publish", targetPath: "/management/readiness/strict-publish", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "risk-center-to-risk", path: "/management/risk-center", targetPath: "/management/risk", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "capital-pool-detail-alias", path: "/management/capital-pools/:id", targetPath: "/management/capital/:id", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "ranking-formula-detail-alias", path: "/management/ranking-formulas/:id", targetPath: "/management/ranking/formulas/:id", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "rebalance-detail-alias", path: "/management/rebalances/:id", targetPath: "/management/rebalance/:id", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "research-to-experiments", path: "/management/research", targetPath: "/management/experiments", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "research-detail-alias", path: "/management/research/:id", targetPath: "/management/experiments/:id", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "deployment-to-deployments", path: "/management/deployment", targetPath: "/management/deployments", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
  { id: "deployment-detail-alias", path: "/management/deployment/:id", targetPath: "/management/deployments/:id", lifecycle: "deprecated-redirect", owner: "management-frontend", reviewAfter: "2026-10-01" },
];

/** Shared shell, client, styling, and manifest surfaces whose edits upgrade
 *  affected-route selection to the full management route matrix. */
export const MANAGEMENT_SHARED_SHELL_PATHS: readonly string[] = [
  "src/management/navigation/managementRouteManifest.ts",
  "index.html",
  "public/runtime-config.js",
  "src/App.tsx",
  "src/main.tsx",
  "src/index.css",
  "src/routes/lazyRoute.tsx",
  "src/routes/management/managementCanonicalRedirect.tsx",
  "src/management/ManagementLayout.tsx",
  "src/management/components/ManagementTableScroll.tsx",
  "src/management/components/NonProductionActionButton.tsx",
  "src/management/components/agent/",
  "src/management/components/write/",
  "src/management/hooks/useManagementNlContext.ts",
  "src/management/pages/ObjectListPage.tsx",
  "src/management/pages/ObjectDetailLayout.tsx",
  "src/management/pages/v5/useV5Live.ts",
  "src/platform/",
  "src/components/ErrorBoundary.tsx",
  "src/components/ui/",
  "src/components/ai-elements/",
  "src/components/layout/",
  "src/components/data/",
  "src/hooks/use-toast.ts",
  "src/integrations/gcp/identity.ts",
  "src/config/",
  "src/i18n/",
  "src/lib/bff-v1/",
  "src/lib/auth/",
  "src/lib/v3/",
  "src/lib/v4/",
  "src/lib/v5/",
  "src/lib/handoff.ts",
  "src/lib/idleTask.ts",
  "src/lib/enumLabels.ts",
  "src/lib/entityLinks.ts",
  "src/lib/permissions.ts",
  "src/lib/usePermissions.ts",
  "src/lib/useMockRealtime.ts",
  "src/lib/utils.ts",
  "src/lib/stateMachines/",
  "src/lib/writeIntents/",
  "package.json",
  "vite.config.ts",
  "tailwind.config.ts",
];

/** Subtrees beneath MANAGEMENT_SHARED_SHELL_PATHS that do not affect the live
 *  management runtime matrix (Agora-only client, mock fixtures, and standalone
 *  /qa and /audits platform pages). */
export const MANAGEMENT_SHARED_SHELL_EXCLUDES: readonly string[] = [
  "src/lib/bff-v1/agora/",
  "src/lib/bff-v1/mocks/",
  "src/platform/pages/",
];

/** Tracked management/OODA source files that are not reachable from src/main.tsx
 *  (test-only or unmounted legacy modules). Kept explicit so the selector treats
 *  them as no-op instead of attributing them to live routes or falling back to
 *  the full matrix as unmapped management sources. */
export const MANAGEMENT_UNUSED_SOURCE_PATHS: readonly string[] = [
  // Test-only (EmergencyActionsPanel.test.tsx); only referenced in a comment in GovernanceDecisionQueue.tsx.
  "src/management/pages/oversight/EmergencyActionsPanel.tsx",
  // Unmounted legacy page; re-exported in readiness.tsx while App.tsx mounts ManagementCanonicalRedirect.
  "src/management/pages/oversight/CapitalBindingLiveReadiness.tsx",
  // Test-only (_core.test.ts); unreachable from src/main.tsx.
  "src/management/pages/oversight/personaFleetActionLabels.ts",
  // Test-only (LiveOnlyFallbacks.test.tsx); unreachable from src/main.tsx.
  "src/management/components/cockpit/PersonaLeagueSnapshot.tsx",
  // Test-only (OodaPacketDrawer.test.tsx); unreachable from src/main.tsx.
  "src/management/components/ooda/OodaPacketDrawer.tsx",
  // Runtime helpers only imported by unreachable OodaPacketDrawer.tsx (managementConsoleReads.ts uses type-only imports).
  "src/lib/ooda/packets.ts",
];

export interface LegacyRedirectRule {
  /** Stable id for tests/evidence; not rendered. */
  id: string;
  /** Matches the request pathname (no query string). */
  match: RegExp;
  /** Canonical center this legacy path now belongs to. */
  center: ManagementCenterId;
  /** Canonical tab this legacy path now belongs to. */
  tab: string;
  /** Query keys forwarded from the legacy URL, if present. */
  allowedParams: readonly string[];
  /** Manifest lifecycle classification for redirect rules. */
  lifecycle?: "deprecated-redirect";
  /** Team responsible for removing the alias after telemetry reaches zero. */
  owner?: "management-frontend";
  /** Review date, not an automatic client-side cutoff. */
  reviewAfter?: string;
}

// Route Migration Matrix — docs/04/.../archive/ROUTE_MIGRATION_MATRIX.md
// "Primary Pages" table plus the Promotion Allocation tab rows. Detity-page
// aliases with an :id (capital pool / rebalance / ranking formula detail)
// are intentionally left alone here — MGMT-PERF-IA-006 restores their own
// canonical detail destination instead of a broad tab redirect.
export const LEGACY_REDIRECTS: readonly LegacyRedirectRule[] = [
  {
    id: "portfolio-book-to-performance-overview",
    match: /^\/management\/portfolio-book$/,
    center: "performance",
    tab: "overview",
    allowedParams: [
      "capital_pool_id", "pool", "persona", "persona_id", "period",
      "deployment_stage", "broker_id", "runtime_id", "source_status",
      "stale_telemetry", "risk_state",
    ],
  },
  {
    id: "performance-attribution-to-performance-attribution",
    match: /^\/management\/performance-attribution$/,
    center: "performance",
    tab: "attribution",
    allowedParams: [
      "dimension", "persona", "persona_id", "runtime", "runtime_id",
      "strategy", "strategy_id", "pool", "capital_pool_id", "entity", "period",
    ],
  },
  {
    id: "capital-to-performance-exposure",
    match: /^\/management\/capital$/,
    center: "performance",
    tab: "exposure",
    allowedParams: ["pool", "persona", "runtime", "period"],
  },
  {
    id: "persona-league-to-rankings-rolling",
    match: /^\/management\/persona-league$/,
    center: "rankings",
    tab: "rolling",
    allowedParams: ["persona", "period", "eligibility", "sort"],
  },
  {
    id: "quarterly-ranking-to-rankings-quarterly",
    match: /^\/management\/quarterly-ranking$/,
    center: "rankings",
    tab: "quarterly",
    allowedParams: ["persona", "quarter", "period", "snapshot"],
  },
  {
    id: "capital-pools-to-governance-capital",
    match: /^\/management\/capital-pools$/,
    center: "governance-decisions",
    tab: "capital",
    allowedParams: ["capital_id"],
  },
  {
    id: "capital-live-to-governance-capital",
    match: /^\/management\/(readiness\/capital-binding-live|capital-live)$/,
    center: "governance-decisions",
    tab: "capital",
    allowedParams: ["pool", "capital_id", "capital_pool_id"],
  },
  {
    id: "rebalance-to-governance-capital",
    match: /^\/management\/rebalances?$/,
    center: "governance-decisions",
    tab: "capital",
    allowedParams: ["rebalance_id"],
  },
  {
    id: "ranking-to-governance-policy",
    match: /^\/management\/ranking$/,
    center: "governance-decisions",
    tab: "policy",
    allowedParams: ["formula_id"],
  },
  {
    id: "ranking-formulas-list-to-governance-policy",
    match: /^\/management\/ranking\/formulas$/,
    center: "governance-decisions",
    tab: "policy",
    allowedParams: ["formula_id"],
  },
  {
    id: "ranking-formulas-alias-to-governance-policy",
    match: /^\/management\/ranking-formulas$/,
    center: "governance-decisions",
    tab: "policy",
    allowedParams: ["formula_id"],
  },
  {
    id: "promotion-allocation-real-ranking-to-rankings-rolling",
    match: /^\/management\/promotion-allocation$/,
    center: "rankings",
    tab: "rolling",
    // handled specially in resolveLegacyRedirect: only applies when
    // ?tab=real-ranking|league|persona-league is present.
    allowedParams: ["persona", "period", "eligibility", "sort"],
  },
  {
    id: "promotion-allocation-paper-candidates-to-rankings-quarterly",
    match: /^\/management\/promotion-allocation$/,
    center: "rankings",
    tab: "quarterly",
    allowedParams: ["persona", "quarter", "period", "snapshot"],
  },
  {
    id: "promotion-allocation-quarterly-capital-to-governance-capital",
    match: /^\/management\/promotion-allocation$/,
    center: "governance-decisions",
    tab: "capital",
    allowedParams: ["capital_id", "rebalance_id"],
  },
  {
    id: "promotion-allocation-formula-policy-to-governance-policy",
    match: /^\/management\/promotion-allocation$/,
    center: "governance-decisions",
    tab: "policy",
    allowedParams: ["formula_id"],
  },
];

// Migration aliases are intentionally temporary. Keep expiry ownership beside
// the executable redirect contract so a route cannot be added without an
// accountable cleanup date. The shared values are expanded below to avoid
// repeating policy in every rule declaration.
for (const rule of LEGACY_REDIRECTS) {
  Object.assign(rule, {
    lifecycle: "deprecated-redirect" as const,
    owner: "management-frontend" as const,
    reviewAfter: "2026-10-01",
  });
}

const PROMOTION_ALLOCATION_TAB_TO_RULE: Record<string, string> = {
  "real-ranking": "promotion-allocation-real-ranking-to-rankings-rolling",
  league: "promotion-allocation-real-ranking-to-rankings-rolling",
  "persona-league": "promotion-allocation-real-ranking-to-rankings-rolling",
  "paper-candidates": "promotion-allocation-paper-candidates-to-rankings-quarterly",
  "quarterly-capital": "promotion-allocation-quarterly-capital-to-governance-capital",
  rebalance: "promotion-allocation-quarterly-capital-to-governance-capital",
  "quarterly-rebalance": "promotion-allocation-quarterly-capital-to-governance-capital",
  "formula-policy": "promotion-allocation-formula-policy-to-governance-policy",
  "ranking-formulas": "promotion-allocation-formula-policy-to-governance-policy",
  formula: "promotion-allocation-formula-policy-to-governance-policy",
  "emergency-actions": "promotion-allocation-quarterly-capital-to-governance-capital",
  emergency: "promotion-allocation-quarterly-capital-to-governance-capital",
  containment: "promotion-allocation-quarterly-capital-to-governance-capital",
};

/** A tab that used to exist on a canonical center and was removed. Unlike
 *  LEGACY_REDIRECTS (whose sources are never canonical paths), the source
 *  here IS a canonical center path, so it only matches when the retired
 *  `?tab=` value is present — any live tab on the same path resolves to
 *  `null` and the redirect cannot loop. */
export interface RetiredCenterTabRule {
  id: string;
  center: ManagementCenterId;
  tab: string;
  resolve: (incoming: URLSearchParams) => { pathname: string; search: string };
  owner: "management-frontend";
  reviewAfter: string;
}

export const RETIRED_CENTER_TABS: readonly RetiredCenterTabRule[] = [
  {
    // FE-GOV-DECISIONS-DROP-RECS-20261201: a pending recommendation's
    // decision is the Governance ApprovalDecision whose Human Inbox id is
    // `approval:<decision_id>` (same encoding as ProposalCell in
    // QuarterlyRanking.tsx); without an item the operator question "what
    // does the evaluator recommend per persona" is answered by the Rankings
    // Center quarterly tab, which keeps the persona filter.
    id: "governance-recommendations-to-rankings-quarterly-or-approval",
    center: "governance-decisions",
    tab: "recommendations",
    resolve: (incoming) => {
      const item = incoming.get("item");
      if (item) {
        return { pathname: `/management/human-inbox/${encodeURIComponent(`approval:${item}`)}`, search: "" };
      }
      const out = new URLSearchParams();
      out.set("tab", "quarterly");
      for (const key of ["persona", "quarter"]) {
        const value = incoming.get(key);
        if (value) out.set(key, value);
      }
      return { pathname: CANONICAL_CENTERS.rankings.path, search: `?${out.toString()}` };
    },
    owner: "management-frontend",
    reviewAfter: "2027-03-01",
  },
];

/** Resolve a legacy pathname+search to its canonical destination, or `null`
 *  if the path is not a known legacy alias. Only forwards allow-listed
 *  context keys — anything else present on the legacy URL is dropped. */
export function resolveLegacyRedirect(
  pathname: string,
  search: string,
): { pathname: string; search: string } | null {
  const incoming = new URLSearchParams(search);

  const retired = RETIRED_CENTER_TABS.find(
    (r) => CANONICAL_CENTERS[r.center].path === pathname && incoming.get("tab") === r.tab,
  );
  if (retired) return retired.resolve(incoming);

  let rule: LegacyRedirectRule | undefined;
  if (pathname === "/management/promotion-allocation") {
    const tab = incoming.get("tab");
    const ruleId = PROMOTION_ALLOCATION_TAB_TO_RULE[tab ?? ""]
      ?? PROMOTION_ALLOCATION_TAB_TO_RULE["paper-candidates"];
    rule = LEGACY_REDIRECTS.find((r) => r.id === ruleId);
  } else {
    rule = LEGACY_REDIRECTS.find((r) => r.match.test(pathname));
  }
  if (!rule) return null;

  const out = new URLSearchParams();
  out.set("tab", rule.tab);
  for (const key of rule.allowedParams) {
    const value = incoming.get(key);
    if (value) out.set(key, value);
  }
  const center = CANONICAL_CENTERS[rule.center];
  return { pathname: center.path, search: `?${out.toString()}` };
}

/** True if `pathname` is itself a canonical center path — used to assert the
 *  redirect table cannot loop (a canonical destination is never also a
 *  legacy source). */
export function isCanonicalCenterPath(pathname: string): boolean {
  return Object.values(CANONICAL_CENTERS).some((c) => c.path === pathname);
}
