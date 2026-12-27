import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import "@/i18n";

import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AuthProvider } from "@/lib/auth/AuthProvider";
import { ProtectedRoute } from "@/lib/auth/ProtectedRoute";
import { lazyNamedRoute, lazyRoute } from "@/routes/lazyRoute";
import { ManagementCanonicalRedirect } from "@/routes/management/managementCanonicalRedirect";

const queryClient = new QueryClient();

function ManagementDetailAliasRedirect({ canonicalBase }: { canonicalBase: string }) {
  const { id = "" } = useParams();
  const { search } = useLocation();
  return <Navigate to={`${canonicalBase}/${encodeURIComponent(id)}${search}`} replace />;
}

const PlatformShellRoute = lazyNamedRoute(() => import("@/platform/PlatformShell"), "PlatformShell", "Platform shell");
const ManagementLayoutRoute = lazyNamedRoute(() => import("@/management/ManagementLayout"), "ManagementLayout", "Management shell");
const AuthRoute = lazyRoute(() => import("@/pages/Auth"), "Auth");
const NotFoundRoute = lazyRoute(() => import("@/pages/NotFound"), "Not found");
const AuditViewerRoute = lazyNamedRoute(() => import("@/platform/pages/AuditViewer"), "AuditViewer", "Audit viewer");
const QAChecklistRoute = import.meta.env.DEV
  ? lazyNamedRoute(() => import("@/platform/pages/QAChecklist"), "QAChecklist", "QA checklist")
  : () => null;

const ManagementAgentRedirectRoute = lazyNamedRoute(
  () => import("@/routes/management/agent"),
  "ManagementAgentRedirectRoute",
  "Management agent redirect",
);

const CockpitRoute = lazyNamedRoute(() => import("@/routes/management/oversight"), "CockpitRoute", "Management cockpit");
const PersonaFleetRoute = lazyNamedRoute(() => import("@/routes/management/oversight"), "PersonaFleetRoute", "Persona fleet");
const HumanInboxRoute = lazyNamedRoute(() => import("@/routes/management/oversight"), "HumanInboxRoute", "Human inbox");
const HumanGateDetailRoute = lazyNamedRoute(() => import("@/routes/management/oversight"), "HumanGateDetailRoute", "Human gate detail");
const TradingPulseRoute = lazyNamedRoute(() => import("@/routes/management/oversight"), "TradingPulseRoute", "Trading pulse");
const EvolutionJournalRoute = lazyNamedRoute(() => import("@/routes/management/oversight"), "EvolutionJournalRoute", "Evolution journal");
const PersonaIntentTracesRoute = lazyNamedRoute(() => import("@/routes/management/oversight"), "PersonaIntentTracesRoute", "Persona intent");
const PersonaIntentTraceDetailRoute = lazyNamedRoute(
  () => import("@/routes/management/oversight"),
  "PersonaIntentTraceDetailRoute",
  "Persona intent detail",
);

const EvidenceExplorerRoute = lazyNamedRoute(() => import("@/routes/management/evidence"), "EvidenceExplorerRoute", "Evidence explorer");
const EvidencePacketDetailRoute = lazyNamedRoute(
  () => import("@/routes/management/evidence"),
  "EvidencePacketDetailRoute",
  "Evidence packet detail",
);
const TradeJourneysRoute = lazyNamedRoute(() => import("@/routes/management/tradeJourneys"), "TradeJourneysRoute", "Trade journeys");
const TradeJourneyDetailRoute = lazyNamedRoute(() => import("@/routes/management/tradeJourneys"), "TradeJourneyDetailRoute", "Trade journey detail");
const MeetingsCenterRoute = lazyNamedRoute(() => import("@/routes/management/meetings"), "MeetingsCenterRoute", "Meetings center");
const MeetingDetailRoute = lazyNamedRoute(() => import("@/routes/management/meetings"), "MeetingDetailRoute", "Meeting detail");
const PersonaMemoryReviewRoute = lazyNamedRoute(() => import("@/routes/management/personaTools"), "PersonaMemoryReviewRoute", "Persona memory review");
const PersonaLabRoute = lazyNamedRoute(() => import("@/routes/management/personaTools"), "PersonaLabRoute", "Persona lab");
const PersonaFeedbackRoute = lazyNamedRoute(() => import("@/routes/management/personaTools"), "PersonaFeedbackRoute", "Persona feedback");

// MGMT-PERF-IA-001 — portfolio-book, promotion-allocation, persona-league,
// performance-attribution, and quarterly-ranking no longer mount their own
// direct routes; their page components are embedded as tabs inside the
// canonical centers below, and their bare URLs redirect via
// ManagementCanonicalRedirect (src/management/navigation/managementRouteManifest.ts).
const PerformanceCenterRoute = lazyNamedRoute(
  () => import("@/routes/management/performance"),
  "PerformanceCenterRoute",
  "Performance center",
);
const RankingsCenterRoute = lazyNamedRoute(
  () => import("@/routes/management/performance"),
  "RankingsCenterRoute",
  "Rankings center",
);
const GovernanceDecisionsRoute = lazyNamedRoute(
  () => import("@/routes/management/performance"),
  "GovernanceDecisionsRoute",
  "Governance decisions",
);
const Ep5CanaryReadinessRoute = lazyNamedRoute(() => import("@/routes/management/readiness"), "Ep5CanaryReadinessRoute", "EP5 readiness");
const BrokerLiveReadinessRoute = lazyNamedRoute(() => import("@/routes/management/readiness"), "BrokerLiveReadinessRoute", "Broker live readiness");
const BffHaReadinessRoute = lazyNamedRoute(() => import("@/routes/management/readiness"), "BffHaReadinessRoute", "BFF HA readiness");
const StrictPublishAuditRoute = lazyNamedRoute(() => import("@/routes/management/readiness"), "StrictPublishAuditRoute", "Strict publish audit");
const DataSourceManagementRoute = lazyNamedRoute(() => import("@/routes/management/readiness"), "DataSourceManagementRoute", "Data sources");
const OpenClawLlmAuthRoute = lazyNamedRoute(() => import("@/routes/management/readiness"), "OpenClawLlmAuthRoute", "LLM provider auth");

const LoopsRoute = lazyNamedRoute(() => import("@/routes/management/v5"), "LoopsRoute", "Loops");
const ExecutionLoopRoute = lazyNamedRoute(() => import("@/routes/management/v5"), "ExecutionLoopRoute", "Execution loop");
const OptimizationLoopRoute = lazyNamedRoute(() => import("@/routes/management/v5"), "OptimizationLoopRoute", "Optimization loop");
const ResearchLoopRoute = lazyNamedRoute(() => import("@/routes/management/v5"), "ResearchLoopRoute", "Research loop");

const StrategiesListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "StrategiesListRoute", "Strategies");
const StrategyDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "StrategyDetailRoute", "Strategy detail");
const PersonasListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "PersonasListRoute", "Personas");
const PersonaDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "PersonaDetailRoute", "Persona detail");
const PersonaOnboardingRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "PersonaOnboardingRoute", "Persona onboarding");
const CapitalPoolDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "CapitalPoolDetailRoute", "Capital pool detail");
const CapitalBindingsListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "CapitalBindingsListRoute", "Capital bindings");
const CapitalBindingDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "CapitalBindingDetailRoute", "Capital binding detail");
const RankingFormulaDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "RankingFormulaDetailRoute", "Ranking formula detail");
const RebalanceDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "RebalanceDetailRoute", "Rebalance detail");
const EvolutionListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "EvolutionListRoute", "Evolution");
const EvolutionDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "EvolutionDetailRoute", "Evolution detail");
const ResearchListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "ResearchListRoute", "Research");
const ResearchDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "ResearchDetailRoute", "Research detail");
const ArtifactsListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "ArtifactsListRoute", "Artifacts");
const ArtifactDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "ArtifactDetailRoute", "Artifact detail");
const DeploymentsListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "DeploymentsListRoute", "Deployments");
const DeploymentDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "DeploymentDetailRoute", "Deployment detail");
const RuntimesRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "RuntimesRoute", "Runtimes");
const ToolsListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "ToolsListRoute", "Tools");
const ToolDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "ToolDetailRoute", "Tool detail");
const McpServersListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "McpServersListRoute", "MCP servers");
const McpServerDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "McpServerDetailRoute", "MCP server detail");
const McpToolDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "McpToolDetailRoute", "MCP tool detail");
const SkillsListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "SkillsListRoute", "Skills");
const SkillDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "SkillDetailRoute", "Skill detail");
const ChannelsListRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "ChannelsListRoute", "Channels");
const ChannelDetailRoute = lazyNamedRoute(() => import("@/routes/management/registry"), "ChannelDetailRoute", "Channel detail");

const JobsRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "JobsRoute", "Jobs");
const AlertsRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "AlertsRoute", "Alerts");
const IncidentsRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "IncidentsRoute", "Incidents");
const IncidentDetailRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "IncidentDetailRoute", "Incident detail");
const ApprovalsRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "ApprovalsRoute", "Approvals");
const AuditRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "AuditRoute", "Audit");
const RiskRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "RiskRoute", "Risk");
const GovernanceQueueRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "GovernanceQueueRoute", "Governance queue");
const GovernanceReviewRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "GovernanceReviewRoute", "Governance review");
const RoutePoliciesRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "RoutePoliciesRoute", "Route policies");
const RoutePolicyDetailRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "RoutePolicyDetailRoute", "Route policy detail");
const PermissionMatrixRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "PermissionMatrixRoute", "Permission matrix");
const MemoryGovernanceRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "MemoryGovernanceRoute", "Memory governance");
const ConsultRulesRoute = lazyNamedRoute(() => import("@/routes/management/operations"), "ConsultRulesRoute", "Consult rules");

const KnowledgeInboxRoute = lazyNamedRoute(() => import("@/routes/management/phase2"), "KnowledgeInboxRoute", "Knowledge inbox");
const PostmortemLibraryRoute = lazyNamedRoute(() => import("@/routes/management/phase2"), "PostmortemLibraryRoute", "Postmortems");
const LineageExplorerRoute = lazyNamedRoute(() => import("@/routes/management/phase2"), "LineageExplorerRoute", "Lineage");
const SettingsRoute = lazyNamedRoute(() => import("@/routes/management/phase2"), "SettingsRoute", "Settings");
const AlphaFactoryRoute = lazyNamedRoute(() => import("@/routes/management/phase2"), "AlphaFactoryRoute", "Alpha factory");
const WorkflowTemplatesRoute = lazyNamedRoute(() => import("@/routes/management/phase2"), "WorkflowTemplatesRoute", "Workflow templates");
const HookCronManagerRoute = lazyNamedRoute(() => import("@/routes/management/phase2"), "HookCronManagerRoute", "Hooks");

const FormulaStudioRoute = lazyNamedRoute(() => import("@/routes/management/studios"), "FormulaStudioRoute", "Formula studio");
const SkillSandboxRoute = lazyNamedRoute(() => import("@/routes/management/studios"), "SkillSandboxRoute", "Skill sandbox");

const AgoraLayoutRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraLayoutRoute", "Agora shell");
const AgoraTradingRoomRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraTradingRoomRoute", "Agora trading room");
const AgoraStrategyWorkshopRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraStrategyWorkshopRoute", "Agora strategy workshop");
const AgoraCommitteeRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraCommitteeRoute", "Agora committee");
const AgoraMemoryRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraMemoryRoute", "Agora memory review redirect");
const AgoraPersonaLabRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraPersonaLabRoute", "Agora persona lab redirect");
const AgoraFeedbackRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraFeedbackRoute", "Agora human feedback redirect");
const AgoraStrategyPerformanceRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraStrategyPerformanceRoute", "Agora strategy performance");
const AgoraDailyLegacyRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraDailyLegacyRoute", "Agora daily redirect");
const AgoraWatchlistLegacyRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraWatchlistLegacyRoute", "Agora watchlist redirect");
const AgoraSignalsLegacyRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraSignalsLegacyRoute", "Agora signals redirect");
const AgoraNotebookLegacyRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraNotebookLegacyRoute", "Agora notebook redirect");
const AgoraAskLegacyRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraAskLegacyRoute", "Agora ask redirect");
const AgoraJournalLegacyRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraJournalLegacyRoute", "Agora journal redirect");
const AgoraTrainerLegacyRoute = lazyNamedRoute(() => import("@/routes/agora"), "AgoraTrainerLegacyRoute", "Agora trainer redirect");

function DeploymentAliasRedirect() {
  const { id } = useParams<{ id?: string }>();
  const { search, hash } = useLocation();
  const target = id
    ? `/management/deployments/${encodeURIComponent(id)}`
    : "/management/deployments";
  return <Navigate to={`${target}${search}${hash}`} replace />;
}

// MGMT-GAP-008 — old detail aliases used to mount the canonical detail component
// a second time under the alias path instead of redirecting, per
// `DeploymentAliasRedirect` above (the one alias that already did this
// right). `makeDetailAliasRedirect` generalizes that pattern so bookmarked
// alias links land on the single canonical render instead of duplicating it.
function makeDetailAliasRedirect(canonicalListPath: string) {
  return function DetailAliasRedirect() {
    const { id } = useParams<{ id?: string }>();
    const { search, hash } = useLocation();
    const target = id
      ? `${canonicalListPath}/${encodeURIComponent(id)}`
      : canonicalListPath;
    return <Navigate to={`${target}${search}${hash}`} replace />;
  };
}

const ResearchAliasRedirect = makeDetailAliasRedirect("/management/experiments");

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthProvider>
          <ErrorBoundary scope="App">
            <Routes>
            <Route path="/" element={<Navigate to="/management" replace />} />
            <Route path="/auth" element={<AuthRoute />} />
            <Route path="/agora/auth" element={<AuthRoute />} />
            <Route path="/management/agent" element={<ManagementAgentRedirectRoute />} />
            <Route path="/management/agent/:threadId" element={<ManagementAgentRedirectRoute />} />
            <Route path="/management/control-room-legacy" element={<Navigate to="/management/cockpit" replace />} />
            <Route path="/management/deployment" element={<DeploymentAliasRedirect />} />
            <Route path="/management/deployment/:id" element={<DeploymentAliasRedirect />} />
            <Route path="/management/research" element={<Navigate to="/management/experiments" replace />} />
            <Route path="/management/research/:id" element={<ResearchAliasRedirect />} />
            <Route path="/management/capital-live" element={<ManagementCanonicalRedirect />} />
            <Route path="/management/readiness/capital-binding-live" element={<ManagementCanonicalRedirect />} />
            <Route element={<ProtectedRoute><PlatformShellRoute /></ProtectedRoute>}>
              <Route path="/management" element={<ManagementLayoutRoute />}>
                <Route index element={<Navigate to="/management/cockpit" replace />} />
                <Route path="cockpit" element={<CockpitRoute />} />
                <Route path="control-room" element={<Navigate to="/management/cockpit" replace />} />
                <Route path="one-ring" element={<Navigate to="/management/cockpit" replace />} />

                <Route path="persona-fleet" element={<PersonaFleetRoute />} />
                <Route path="human-inbox" element={<HumanInboxRoute />} />
                <Route path="human-inbox/:id" element={<HumanGateDetailRoute />} />
                <Route path="trading-pulse" element={<TradingPulseRoute />} />
                <Route path="evolution-journal" element={<EvolutionJournalRoute />} />
                <Route path="evidence" element={<EvidenceExplorerRoute />} />
                <Route path="evidence/:id" element={<EvidencePacketDetailRoute />} />
                <Route path="trade-journeys" element={<TradeJourneysRoute />} />
                <Route path="trade-journeys/:journeyId" element={<TradeJourneyDetailRoute />} />
                <Route path="persona-intent" element={<PersonaIntentTracesRoute />} />
                <Route path="persona-intent/:id" element={<PersonaIntentTraceDetailRoute />} />

                <Route path="broker-live" element={<Navigate to="/management/readiness/broker-live" replace />} />
                <Route path="capital-live" element={<ManagementCanonicalRedirect />} />
                <Route path="readiness/ep5" element={<Ep5CanaryReadinessRoute />} />
                <Route path="readiness/broker-live" element={<BrokerLiveReadinessRoute />} />
                <Route path="readiness/capital-binding-live" element={<ManagementCanonicalRedirect />} />
                <Route path="readiness/bff-ha" element={<BffHaReadinessRoute />} />
                <Route path="readiness/strict-publish" element={<StrictPublishAuditRoute />} />
                <Route path="data-sources" element={<DataSourceManagementRoute />} />
                <Route path="llm-provider-auth" element={<OpenClawLlmAuthRoute />} />
                <Route path="openclaw-llm-auth" element={<Navigate to="/management/llm-provider-auth" replace />} />
                <Route path="system/bff-ha" element={<Navigate to="/management/readiness/bff-ha" replace />} />
                <Route path="system/strict-publish" element={<Navigate to="/management/readiness/strict-publish" replace />} />
                <Route path="ask" element={<Navigate to="/management/cockpit" replace />} />

                {/* MGMT-PERF-IA-001 canonical centers — see
                    src/management/navigation/managementRouteManifest.ts */}
                <Route path="performance" element={<PerformanceCenterRoute />} />
                <Route path="rankings" element={<RankingsCenterRoute />} />
                <Route path="governance-decisions" element={<GovernanceDecisionsRoute />} />
                <Route path="portfolio-book" element={<ManagementCanonicalRedirect />} />
                <Route path="promotion-allocation" element={<ManagementCanonicalRedirect />} />
                <Route path="persona-league" element={<ManagementCanonicalRedirect />} />
                <Route path="quarterly-ranking" element={<ManagementCanonicalRedirect />} />
                <Route path="performance-attribution" element={<ManagementCanonicalRedirect />} />

                <Route path="control-room-legacy" element={<Navigate to="/management/cockpit" replace />} />
                <Route path="loops" element={<LoopsRoute />} />
                <Route path="loops/execution" element={<ExecutionLoopRoute />} />
                <Route path="loops/optimization" element={<OptimizationLoopRoute />} />
                <Route path="loops/research" element={<ResearchLoopRoute />} />
                <Route path="loops/:kind" element={<LoopsRoute />} />
                <Route path="overview" element={<Navigate to="/management/cockpit" replace />} />
                <Route path="overview-legacy" element={<Navigate to="/management/cockpit" replace />} />
                <Route path="command-center" element={<Navigate to="/management/cockpit" replace />} />
                <Route path="risk-center" element={<Navigate to="/management/risk" replace />} />
                <Route path="risk" element={<RiskRoute />} />

                <Route path="strategies" element={<StrategiesListRoute />} />
                <Route path="strategies/:id" element={<StrategyDetailRoute />} />
                <Route path="personas" element={<PersonasListRoute />} />
                <Route path="personas/:id" element={<PersonaDetailRoute />} />
                <Route path="personas/:id/onboarding" element={<PersonaOnboardingRoute />} />
                <Route path="capital" element={<ManagementCanonicalRedirect />} />
                <Route path="capital/:id" element={<CapitalPoolDetailRoute />} />
                <Route path="bindings" element={<CapitalBindingsListRoute />} />
                <Route path="bindings/:id" element={<CapitalBindingDetailRoute />} />
                <Route path="capital-pools" element={<ManagementCanonicalRedirect />} />
                <Route path="capital-pools/:id" element={<ManagementDetailAliasRedirect canonicalBase="/management/capital" />} />
                <Route path="ranking" element={<ManagementCanonicalRedirect />} />
                <Route path="ranking/formulas" element={<ManagementCanonicalRedirect />} />
                <Route path="ranking/formulas/:id" element={<RankingFormulaDetailRoute />} />
                <Route path="ranking-formulas" element={<ManagementCanonicalRedirect />} />
                <Route path="ranking-formulas/:id" element={<ManagementDetailAliasRedirect canonicalBase="/management/ranking/formulas" />} />
                <Route path="rebalance" element={<ManagementCanonicalRedirect />} />
                <Route path="rebalance/:id" element={<RebalanceDetailRoute />} />
                <Route path="rebalances" element={<ManagementCanonicalRedirect />} />
                <Route path="rebalances/:id" element={<ManagementDetailAliasRedirect canonicalBase="/management/rebalance" />} />
                <Route path="evolution" element={<EvolutionListRoute />} />
                <Route path="evolution/:id" element={<EvolutionDetailRoute />} />
                <Route path="meetings" element={<MeetingsCenterRoute />} />
                <Route path="meetings/:id" element={<MeetingDetailRoute />} />
                <Route path="persona-tools/memory" element={<PersonaMemoryReviewRoute />} />
                <Route path="persona-tools/lab" element={<PersonaLabRoute />} />
                <Route path="persona-tools/feedback" element={<PersonaFeedbackRoute />} />
                <Route path="experiments" element={<ResearchListRoute />} />
                <Route path="experiments/:id" element={<ResearchDetailRoute />} />
                <Route path="research" element={<Navigate to="/management/experiments" replace />} />
                <Route path="research/:id" element={<ResearchAliasRedirect />} />
                <Route path="artifacts" element={<ArtifactsListRoute />} />
                <Route path="artifacts/:id" element={<ArtifactDetailRoute />} />

                <Route path="incidents/:id" element={<IncidentDetailRoute />} />
                <Route path="governance" element={<GovernanceQueueRoute />} />
                <Route path="governance/policies" element={<RoutePoliciesRoute />} />
                <Route path="governance/policies/:id" element={<RoutePolicyDetailRoute />} />
                <Route path="governance/permissions" element={<PermissionMatrixRoute />} />
                <Route path="governance/memory" element={<MemoryGovernanceRoute />} />
                <Route path="governance/consult" element={<ConsultRulesRoute />} />
                <Route path="governance/:id" element={<GovernanceReviewRoute />} />
                <Route path="knowledge" element={<KnowledgeInboxRoute />} />
                <Route path="postmortems" element={<PostmortemLibraryRoute />} />
                <Route path="lineage" element={<LineageExplorerRoute />} />
                <Route path="settings" element={<SettingsRoute />} />
                <Route path="alpha-factory" element={<AlphaFactoryRoute />} />
                <Route path="workflows" element={<WorkflowTemplatesRoute />} />
                <Route path="hooks" element={<HookCronManagerRoute />} />

                <Route path="deployments" element={<DeploymentsListRoute />} />
                <Route path="deployments/:id" element={<DeploymentDetailRoute />} />
                <Route path="deployment" element={<DeploymentAliasRedirect />} />
                <Route path="deployment/:id" element={<DeploymentAliasRedirect />} />
                <Route path="runtimes" element={<RuntimesRoute />} />
                <Route path="jobs" element={<JobsRoute />} />
                <Route path="alerts" element={<AlertsRoute />} />
                <Route path="incidents" element={<IncidentsRoute />} />
                <Route path="audit" element={<AuditRoute />} />
                <Route path="approvals" element={<ApprovalsRoute />} />
                <Route path="tools" element={<ToolsListRoute />} />
                <Route path="tools/:id" element={<ToolDetailRoute />} />
                <Route path="mcp" element={<McpServersListRoute />} />
                <Route path="mcp/:id" element={<McpServerDetailRoute />} />
                <Route path="mcp-tools/:id" element={<McpToolDetailRoute />} />
                <Route path="skills" element={<SkillsListRoute />} />
                <Route path="skills/:id" element={<SkillDetailRoute />} />
                <Route path="channels" element={<ChannelsListRoute />} />
                <Route path="channels/:id" element={<ChannelDetailRoute />} />
                <Route path="studios/formula" element={<FormulaStudioRoute />} />
                <Route path="studios/skill-sandbox" element={<SkillSandboxRoute />} />
              </Route>

              {import.meta.env.DEV && <Route path="/qa" element={<QAChecklistRoute />} />}
              <Route path="/audits" element={<AuditViewerRoute />} />
            </Route>

            {/*
              Agora is an intentional standalone workbench shell, not a
              Management PlatformShell tab. It stays inside AuthProvider /
              TooltipProvider / ErrorBoundary (wrapped above) but owns its own
              top chrome via TradingDeskLayout instead of PlatformShell's
              Management TopBar/NotificationCenter/JobProgressDrawer/
              HandoffDrawer/RollbackSagaDrawer, none of which are Agora
              concerns. AgoraLayoutRoute preserves live/auth status through
              the shared LiveStatusBanner + useLiveSseConnection substrate.
            */}
            <Route path="/agora" element={<ProtectedRoute><AgoraLayoutRoute /></ProtectedRoute>}>
              <Route index element={<Navigate to="/agora/trading-room" replace />} />
              <Route path="trading-room" element={<AgoraTradingRoomRoute />} />
              <Route path="trading-room/:strategyId" element={<AgoraTradingRoomRoute />} />
              <Route path="strategy-workshop" element={<AgoraStrategyWorkshopRoute />} />
              <Route path="strategy-workshop/:workshopId" element={<AgoraStrategyWorkshopRoute />} />
              <Route path="strategy-performance" element={<AgoraStrategyPerformanceRoute />} />
              <Route path="committee" element={<AgoraCommitteeRoute />} />
              {/* FE-MGMT-PERSONA-TOOLS-FROM-AGORA-20261127: operator tools moved to
                  Management; these legacy paths redirect by role. */}
              <Route path="memory" element={<AgoraMemoryRoute />} />
              <Route path="persona-lab" element={<AgoraPersonaLabRoute />} />
              <Route path="feedback" element={<AgoraFeedbackRoute />} />
              <Route path="daily" element={<AgoraDailyLegacyRoute />} />
              <Route path="watchlist" element={<AgoraWatchlistLegacyRoute />} />
              <Route path="signals" element={<AgoraSignalsLegacyRoute />} />
              <Route path="notebook" element={<AgoraNotebookLegacyRoute />} />
              <Route path="ask" element={<AgoraAskLegacyRoute />} />
              <Route path="journal" element={<AgoraJournalLegacyRoute />} />
              <Route path="trainer" element={<AgoraTrainerLegacyRoute />} />
              <Route path="*" element={<Navigate to="/agora/trading-room" replace />} />
            </Route>

            <Route path="*" element={<NotFoundRoute />} />
            </Routes>
          </ErrorBoundary>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
