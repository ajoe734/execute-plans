// BFF Contract v1 — typed path builders.
// Source: .lovable/feedback/2026-05-07-final/Pantheon_BFF_OpenAPI_3_1.yaml
// Builders only — no fetching. Use with client.ts.
//
// Live-Wiring Alignment Patch (2026-05-08): aligned to final OpenAPI canonical paths
//   - /bff/me                                (was /bff/session/me)
//   - /bff/auth/refresh                      (was /bff/session/refresh)
//   - /bff/logout                            (was /bff/session/logout)
//   - /bff/approvals/{id}/decide             (was /bff/approvals/{id}/decision)
//   - /bff/mcp-servers/{id}/import-tools     (new — replaces /bff/mcp-tools/import)
//
// Entity action builders and legacy aliases were removed (no callers); command
// writes use `paths.commandsV1()` (`POST /bff/v1/commands`).

const BASE = "/bff";

const enc = (s: string | number) => encodeURIComponent(String(s));

export const paths = {
  // ---- Session (canonical) ----
  me: () => `${BASE}/me`,
  meLocale: () => `${BASE}/me/locale`,
  authReadiness: () => `${BASE}/auth/readiness`,
  authRefresh: () => `${BASE}/auth/refresh`,
  logout: () => `${BASE}/logout`,

  /** GET action catalog (surviving read route). */
  actionCatalog: () => `${BASE}/actions`,
  actions: () => `${BASE}/actions`,

  // ---- Strategies / Personas / etc. (resource paths still canonical) ----
  strategies: (
    filters: {
      state?: string;
      excludeState?: string;
      exclude_state?: string;
      personaId?: string;
      persona_id?: string;
      pageSize?: number;
      page_size?: number;
      pageToken?: string | null;
      page_token?: string | null;
    } = {},
  ) => {
    const params = new URLSearchParams();
    const state = filters.state?.trim();
    const excludeState = (filters.exclude_state ?? filters.excludeState)?.trim();
    const personaId = (filters.persona_id ?? filters.personaId)?.trim();
    const pageSize = filters.page_size ?? filters.pageSize;
    const pageToken = (filters.page_token ?? filters.pageToken)?.trim();
    if (state) params.set("state", state);
    if (excludeState) params.set("exclude_state", excludeState);
    if (personaId) params.set("persona_id", personaId);
    if (typeof pageSize === "number" && Number.isFinite(pageSize) && pageSize > 0) {
      params.set("page_size", String(pageSize));
    }
    if (pageToken) params.set("page_token", pageToken);
    const query = params.toString();
    return `${BASE}/strategies${query ? `?${query}` : ""}`;
  },
  strategyPaperResults: (id: string) => `${BASE}/strategies/${enc(id)}/paper-results`,
  strategy: (id: string) => `${BASE}/strategies/${enc(id)}`,

  personas: () => `${BASE}/personas`,
  persona: (id: string) => `${BASE}/personas/${enc(id)}`,
  routePolicies: () => `${BASE}/route-policies`,
  personaRoutePolicy: (id: string) => `${BASE}/personas/${enc(id)}/route-policy`,
  personaEvaluations: (id: string) => `${BASE}/personas/${enc(id)}/evaluations`,
  personaMemory: (id: string) => `${BASE}/personas/${enc(id)}/memory`,

  capitalPools: () => `${BASE}/capital-pools`,
  capitalPool: (id: string) => `${BASE}/capital-pools/${enc(id)}`,
  capitalBindings: (
    filters: {
      personaId?: string;
      persona_id?: string;
      capitalPoolId?: string;
      capital_pool_id?: string;
      role?: string;
      validity?: string;
    } = {},
  ) => {
    const params = new URLSearchParams();
    const personaId = (filters.persona_id ?? filters.personaId)?.trim();
    const capitalPoolId = (filters.capital_pool_id ?? filters.capitalPoolId)?.trim();
    const role = filters.role?.trim();
    const validity = filters.validity?.trim();
    if (personaId) params.set("persona_id", personaId);
    if (capitalPoolId) params.set("capital_pool_id", capitalPoolId);
    if (role) params.set("role", role);
    if (validity) params.set("validity", validity);
    const query = params.toString();
    return `/api/v1/bindings${query ? `?${query}` : ""}`;
  },
  capitalBinding: (bindingId: string) => `/api/v1/bindings/${enc(bindingId)}`,

  rebalances: () => `${BASE}/rebalances`,
  rebalance: (id: string) => `${BASE}/rebalances/${enc(id)}`,

  deployments: () => `${BASE}/deployments`,
  deployment: (id: string) => `${BASE}/deployments/${enc(id)}`,
  deploymentDiff: (planId: string) => `/api/v1/operator/deployment-diff/${enc(planId)}`,
  rollbackReview: (rollbackId: string) => `/api/v1/operator/rollback-review/${enc(rollbackId)}`,
  runtimeRollbacks: (runtimeId: string) => `/api/v1/runtimes/${enc(runtimeId)}/rollbacks`,

  // ---- Evolution ----
  evolutionPrograms: () => `${BASE}/evolution-programs`,
  evolutionProgram: (id: string) => `${BASE}/evolution-programs/${enc(id)}`,
  evolutionProgramRuns: (id: string) => `${BASE}/evolution-programs/${enc(id)}/runs`,
  evolutionProgramCandidates: (id: string) => `${BASE}/evolution-programs/${enc(id)}/candidates`,

  // ---- Jobs / Approvals / Incidents ----
  jobs: () => `${BASE}/jobs`,
  job: (id: string) => `${BASE}/jobs/${enc(id)}`,
  jobLogs: (id: string) => `${BASE}/jobs/${enc(id)}/logs`,
  jobActions: (id: string, action: string) => `${BASE}/jobs/${enc(id)}/actions/${enc(action)}`,
  approvals: () => `${BASE}/approvals`,
  approvalDecisions: () => `/api/v1/approval-decisions`,
  approval: (id: string) => `${BASE}/approvals/${enc(id)}`,
  approvalDecide: (id: string) => `${BASE}/approvals/${enc(id)}/decide`,
  approvalsBatchDecide: () => `${BASE}/approvals/batch-decide`,
  alerts: () => `${BASE}/alerts`,
  alertAcknowledge: (id: string) => `${BASE}/alerts/${enc(id)}/acknowledge`,
  incidents: () => `${BASE}/incidents`,
  incident: (id: string) => `${BASE}/incidents/${enc(id)}`,

  // ---- Audit / Artifacts ----
  audit: () => `${BASE}/audit`,
  artifacts: () => `${BASE}/artifacts`,
  artifact: (id: string) => `${BASE}/artifacts/${enc(id)}`,

  // ---- Runtime / MCP / Skill / Channel / Tool / Ranking ----
  runtimes: () => `${BASE}/runtimes`,
  mcpServers: () => `${BASE}/mcp-servers`,
  mcpServerImportTools: (id: string) => `${BASE}/mcp-servers/${enc(id)}/import-tools`,
  mcpTools: () => `${BASE}/mcp-tools`,
  skills: () => `${BASE}/skills`,
  channels: () => `${BASE}/channels`,
  tools: () => `${BASE}/tools`,
  rankingFormulas: () => `${BASE}/ranking-formulas`,
  search: () => `${BASE}/search`,

  // ---- Research ----
  researchTickets: () => `/api/v1/research/tickets`,
  researchTasks: () => `${BASE}/research-tasks`,
  researchTask: (id: string) => `${BASE}/research-tasks/${enc(id)}`,
  researchExperiments: () => `${BASE}/research-experiments`,
  researchExperiment: (id: string) => `${BASE}/research-experiments/${enc(id)}`,
  researchExperimentActions: (id: string, action: string) => `${BASE}/research-experiments/${enc(id)}/actions/${enc(action)}`,
  strategySpecs: (id: string) => `${BASE}/strategies/${enc(id)}/specs`,

  // ---- Command confirmations (v3 §6.2) — submission endpoint ----
  commandsV1: () => `${BASE}/v1/commands`,
  // /bff/command-confirmations requires confirm_token + command_id in body (submission of an already-issued token).
  commandConfirmations: () => `${BASE}/command-confirmations`,
  commandConfirmation: (token: string) => `${BASE}/command-confirmations/${enc(token)}`,

  // ---- Confirm-token lifecycle (v3 §6.2 create/read/redeem/delete) ----
  confirmTokens: () => `${BASE}/confirm-tokens`,
  confirmToken: (tokenId: string) => `${BASE}/confirm-tokens/${enc(tokenId)}`,
  confirmTokenRedeem: (tokenId: string) => `${BASE}/confirm-tokens/${enc(tokenId)}/redeem`,

  // ---- SSE ----
  sse: () => `${BASE}/events/stream`,

  // ---- Agora ----
  agoraJournal: () => `${BASE}/agora/journal`,

  // ---- v5 closed-loop ----
  v5LoopRuns: () => `${BASE}/v5/loop-runs`,
  v5LoopRun: (id: string) => `${BASE}/v5/loop-runs/${enc(id)}`,
  v5ExecutionPersonaHealth: () => `${BASE}/v5/execution/persona-health`,

  // ---- 2026-07-29 Twelve Loop Gap Truth ----
  loopInventoryList: () => `${BASE}/v5/loop-inventory`,
  loopInventoryDetail: (loopId: string) => `${BASE}/v5/loop-inventory/${enc(loopId)}`,
  loopHealthList: () => `${BASE}/v5/loop-health`,
  loopHealthDetail: (loopId: string) => `${BASE}/v5/loop-health/${enc(loopId)}`,

  // ---- 2026-05-20 PM-9 — Management aggregate read paths (§12.2). ----
  // Mock providers continue returning seeds; live providers hit these.
  mgmtCockpit: () => `${BASE}/management/cockpit`,
  /** FE-CONTROL-ROOM-SLIM-VIEWS-20261204: overview view (marker meta.view = data.view = overview). */
  mgmtCockpitOverview: () => `${BASE}/management/cockpit?view=overview`,
  // Console-gap endpoints (2026-06-15): dedicated read surfaces for pages that
  // previously had no backend. See docs/04/pantheon_bff_console_gap_2026-06-15.
  knowledgeInbox: () => `${BASE}/knowledge`,
  workflowTemplates: () => `${BASE}/workflows`,
  hookRegistry: () => `${BASE}/hooks`,
  lineage: (rootId?: string) =>
    `${BASE}/lineage${rootId ? `?root_id=${enc(rootId)}` : ""}`,
  alphaFactory: (
    filters: {
      lane?: "discovered" | "scaffolded" | "replicated" | string;
      page?: number;
      pageSize?: number;
      page_size?: number;
    } = {},
  ) => {
    const params = new URLSearchParams();
    const lane = filters.lane?.trim();
    if (lane) params.set("lane", lane);
    if (typeof filters.page === "number" && Number.isFinite(filters.page) && filters.page > 0) {
      params.set("page", String(filters.page));
    }
    const pageSize = filters.page_size ?? filters.pageSize;
    if (typeof pageSize === "number" && Number.isFinite(pageSize) && pageSize > 0) {
      params.set("page_size", String(pageSize));
    }
    const query = params.toString();
    return `${BASE}/alpha-factory${query ? `?${query}` : ""}`;
  },
  mgmtDataSources: () => `${BASE}/management/data-sources`,
  mgmtDataSourcesSummary: (pageSize = 200) => `${BASE}/management/data-sources/summary?page_size=${enc(String(pageSize))}`,
  mgmtDataSourcesCatalog: () => `${BASE}/management/data-sources/catalog`,
  mgmtDataSourceDetail: (id: string) => `${BASE}/management/data-sources/${enc(id)}`,
  mgmtDataSourceRuns: (id: string, limit?: number) =>
    `${BASE}/management/data-sources/${enc(id)}/runs${limit ? `?limit=${enc(String(limit))}` : ""}`,
  mgmtDataSourceReceipts: (id: string, limit?: number) =>
    `${BASE}/management/data-sources/${enc(id)}/receipts${limit ? `?limit=${enc(String(limit))}` : ""}`,
  mgmtDataSourceActionValidate: (id: string) =>
    `${BASE}/management/data-sources/${enc(id)}/actions/validate`,
  mgmtDataSourceActionCanary: (id: string) =>
    `${BASE}/management/data-sources/${enc(id)}/actions/canary`,
  mgmtDataSourceActionEnable: (id: string) =>
    `${BASE}/management/data-sources/${enc(id)}/actions/enable`,
  mgmtDataSourceActionDisable: (id: string) =>
    `${BASE}/management/data-sources/${enc(id)}/actions/disable`,
  mgmtDataSourceActionDegrade: (id: string) =>
    `${BASE}/management/data-sources/${enc(id)}/actions/degrade`,
  mgmtDataSourceActionResume: (id: string) =>
    `${BASE}/management/data-sources/${enc(id)}/actions/resume`,
  mgmtDataSourceSchedule: (id: string) =>
    `${BASE}/management/data-sources/${enc(id)}/schedule`,
  mgmtDataSourceActionReplace: (id: string) =>
    `${BASE}/management/data-sources/${enc(id)}/actions/replace`,
  mgmtDataSourceActionRetire: (id: string) =>
    `${BASE}/management/data-sources/${enc(id)}/actions/retire`,
  mgmtSourceCommandReceipt: (receiptId: string) =>
    `${BASE}/management/source-commands/${enc(receiptId)}`,
  mgmtPermissions: () => `${BASE}/management/permissions`,
  mgmtMemoryGovernance: () => `${BASE}/management/memory-governance`,
  mgmtConsultRules: () => `${BASE}/management/consult-rules`,
  mgmtPersonaFleet: (
    filters: {
      q?: string;
      pageSize?: number;
      pageToken?: string;
      purpose?: string;
      dataScope?: string;
      archived?: string;
    } = {},
  ) => {
    const params = new URLSearchParams();
    const q = filters.q?.trim();
    if (q) params.set("q", q);
    if (filters.purpose) params.set("purpose", filters.purpose);
    if (filters.dataScope) params.set("data_scope", filters.dataScope);
    if (filters.archived) params.set("archived", filters.archived);
    if (filters.pageSize !== undefined) params.set("page_size", String(filters.pageSize));
    if (filters.pageToken) params.set("page_token", filters.pageToken);
    const query = params.toString();
    return `${BASE}/management/persona-fleet${query ? `?${query}` : ""}`;
  },
  mgmtAllocationPolicyEvaluate: () => `${BASE}/management/allocation-policy/evaluate`,
  mgmtHumanInbox: () => `${BASE}/management/human-inbox`,
  mgmtHumanInboxItem: (id: string) => `${BASE}/management/human-inbox/${enc(id)}`,
  mgmtPromotionReviews: () => `${BASE}/management/promotion-reviews`,
  mgmtPromotionReview: (id: string) => `${BASE}/management/promotion-reviews/${enc(id)}`,
  mgmtPromotionReviewDecision: (id: string) => `${BASE}/management/promotion-reviews/${enc(id)}/decisions`,
  mgmtTradingPulse: () => `${BASE}/management/trading-pulse`,
  mgmtTradingRankings: () => `${BASE}/management/trading-pulse/rankings`,
  mgmtEvolutionJournal: (
    filters: {
      view?: "all" | "history" | "auto_proposals" | string;
      persona?: string;
      mutationReview?: string;
      decision?: string;
      pageSize?: number;
      pageToken?: string | null;
    } = {},
  ) => {
    const params = new URLSearchParams();
    if (filters.view) params.set("view", filters.view);
    if (filters.persona) params.set("persona", filters.persona);
    if (filters.mutationReview) params.set("mutation_review", filters.mutationReview);
    if (filters.decision) params.set("decision", filters.decision);
    if (typeof filters.pageSize === "number" && Number.isFinite(filters.pageSize) && filters.pageSize > 0) {
      params.set("page_size", String(filters.pageSize));
    }
    if (filters.pageToken) params.set("page_token", filters.pageToken);
    const query = params.toString();
    return `${BASE}/management/evolution-journal${query ? `?${query}` : ""}`;
  },
  mgmtEvolutionQualification: (
    filters: {
      qualified?: boolean;
      offset?: number;
      pageSize?: number;
      page_size?: number;
    } = {},
  ) => {
    const params = new URLSearchParams();
    if (typeof filters.qualified === "boolean") {
      params.set("qualified", String(filters.qualified));
    }
    if (typeof filters.offset === "number" && Number.isFinite(filters.offset) && filters.offset >= 0) {
      params.set("offset", String(filters.offset));
    }
    const pageSize = filters.pageSize ?? filters.page_size;
    if (typeof pageSize === "number" && Number.isFinite(pageSize) && pageSize > 0) {
      params.set("page_size", String(pageSize));
    }
    const query = params.toString();
    return `${BASE}/management/evolution-qualification${query ? `?${query}` : ""}`;
  },
  mgmtEvidenceExplorer: () => `${BASE}/management/evidence`,
  mgmtEvidenceRef: (id: string) => `${BASE}/management/evidence/${enc(id)}`,
  /** MGMT-LOAD-003 — cheap shell badge counts + session/transport, no full lists. */
  mgmtShellSummary: () => `${BASE}/management/shell-summary`,
  knowledgeEvidenceRefs: () => `/api/v1/knowledge/evidence`,
  knowledgeEvidenceRef: (id: string) => `/api/v1/knowledge/evidence/${enc(id)}`,
  mgmtPersonaIntent: () => `${BASE}/management/persona-intent`,
  mgmtReadinessEp5: () => `${BASE}/management/readiness/ep5`,
  mgmtReadinessBrokerLive: () => `${BASE}/management/readiness/broker-live`,
  mgmtReadinessCapitalBinding: () => `${BASE}/management/readiness/capital-binding-live`,
  mgmtReadinessBffHa: () => `${BASE}/management/readiness/bff-ha`,
  mgmtReadinessStrictPublish: () => `${BASE}/management/readiness/strict-publish`,

  // ---- 2026-06-03 — Management AI runtime (OpenClaw gateway adapter / Codex). ----
  // FE submits prompts here; never to /bff/agora/ask.
  managementNlAsk: () => `${BASE}/management/nl/ask`,
  // SSE token-streaming variant (progressive rendering).
  managementNlAskStream: () => `${BASE}/management/nl/ask/stream`,
  managementAiConversation: (sessionId: string, traceId?: string) =>
    `${BASE}/management/ai/conversations/${enc(sessionId)}${traceId ? `?trace_id=${enc(traceId)}` : ""}`,
  // List the caller's server-side conversations (history index source of truth).
  managementAiConversations: (limit?: number) =>
    `${BASE}/management/ai/conversations${limit ? `?limit=${enc(String(limit))}` : ""}`,
  assistantMode: () => `${BASE}/assistant/mode`,
  assistantProviders: (authProbe = false) =>
    `${BASE}/assistant/providers${authProbe ? "?auth_probe=true" : ""}`,
  assistantProviderRegister: () => `${BASE}/assistant/providers`,
  assistantProviderUsageSummary: (authProbe = false, windowHours = 168, limit = 500) =>
    `${BASE}/assistant/providers/usage-summary?auth_probe=${authProbe ? "true" : "false"}&window_hours=${enc(String(windowHours))}&limit=${enc(String(limit))}`,
  assistantProviderReauth: () => `${BASE}/assistant/provider/reauth`,
  assistantProviderReauthStatus: (sessionId: string, provider?: string) =>
    `${BASE}/assistant/provider/reauth/${enc(sessionId)}${provider ? `?provider=${enc(provider)}` : ""}`,
  assistantProviderReauthCode: (sessionId: string, provider?: string) =>
    `${BASE}/assistant/provider/reauth/${enc(sessionId)}/code${provider ? `?provider=${enc(provider)}` : ""}`,
  assistantControlModeActivate: () => `${BASE}/assistant/control-mode/activate`,
  assistantControlModeDeactivate: () => `${BASE}/assistant/control-mode/deactivate`,
  // ---- 2026-05-22 PM-12 — Competition-style performance management. ----
  mgmtPortfolioBook: () => `${BASE}/management/portfolio-book`,
  mgmtPortfolioHoldings: (query?: Record<string, string | undefined>) => {
    const params = Object.entries(query ?? {})
      .filter((entry): entry is [string, string] => Boolean(entry[1]))
      .map(([key, value]) => `${enc(key)}=${enc(value)}`);
    return `${BASE}/management/portfolio-book/holdings${params.length ? `?${params.join("&")}` : ""}`;
  },
  mgmtPortfolioPools: () => `${BASE}/management/portfolio-book/pools`,
  mgmtPortfolioExposure: () => `${BASE}/management/portfolio-book/exposure`,
  mgmtPersonaLeague: () => `${BASE}/management/persona-league`,
  mgmtPersonaLeagueRankings: () => `${BASE}/management/persona-league/rankings`,
  mgmtPersonaLeagueTiers: () => `${BASE}/management/persona-league/tiers`,
  mgmtQuarterlyRanking: (quarter?: string, filters?: { pageSize?: number; persona?: string }) => {
    const params: string[] = [];
    if (quarter) params.push(`quarter=${enc(quarter)}`);
    if (filters?.pageSize !== undefined) params.push(`page_size=${enc(String(filters.pageSize))}`);
    if (filters?.persona) params.push(`persona=${enc(filters.persona)}`);
    return `${BASE}/management/quarterly-ranking${params.length ? `?${params.join("&")}` : ""}`;
  },
  /** FE-CONTROL-ROOM-SLIM-VIEWS-20261204: countdown view (marker meta.view = data.view = countdown). */
  mgmtQuarterlyRankingCountdown: () => `${BASE}/management/quarterly-ranking?view=countdown`,
  mgmtQuarterlyRankingFormula: () => `${BASE}/management/quarterly-ranking/formula`,
  mgmtQuarterlyRankingRecommendations: (quarter?: string, pageToken?: string) => {
    const params = [quarter && `quarter=${enc(quarter)}`, "page_size=200", pageToken && `page_token=${enc(pageToken)}`].filter(Boolean);
    return `${BASE}/management/quarterly-ranking/recommendations${params.length ? `?${params.join("&")}` : ""}`;
  },
  mgmtPerformanceAttribution: (dimension?: string, period?: string) => {
    const qs: string[] = [];
    if (dimension) qs.push(`dimension=${enc(dimension)}`);
    if (period) qs.push(`period=${enc(period)}`);
    return `${BASE}/management/performance-attribution${qs.length ? `?${qs.join("&")}` : ""}`;
  },
  mgmtOperationsReadModel: (personaId: string, period?: string) =>
    `${BASE}/management/operations-read-model/${enc(personaId)}${period ? `?period=${enc(period)}` : ""}`,

  // ---- 2026-07-11 Persona Trade Journal ----
  tradeJournal: (personaId: string, query?: Record<string, string | number | undefined>) => {
    const params = Object.entries(query ?? {})
      .filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== "")
      .map(([key, value]) => `${enc(key)}=${enc(value)}`);
    return `${BASE}/personas/${enc(personaId)}/trade-journal${params.length ? `?${params.join("&")}` : ""}`;
  },
  tradeJournalDetail: (personaId: string, episodeId: string, environment?: string) =>
    `${BASE}/personas/${enc(personaId)}/trade-journal/${enc(episodeId)}${environment ? `?environment=${enc(environment)}` : ""}`,
  tradeReflections: (personaId: string, query?: Record<string, string | number | undefined>) => {
    const params = Object.entries(query ?? {})
      .filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== "")
      .map(([key, value]) => `${enc(key)}=${enc(value)}`);
    return `${BASE}/personas/${enc(personaId)}/trade-reflections${params.length ? `?${params.join("&")}` : ""}`;
  },
  tradePatterns: (personaId: string, environment?: string) =>
    `${BASE}/personas/${enc(personaId)}/trade-patterns${environment ? `?environment=${enc(environment)}` : ""}`,
  tradeJournalReflectionRetry: (personaId: string, episodeId: string) =>
    `${BASE}/personas/${enc(personaId)}/trade-journal/${enc(episodeId)}/reflection:retry`,
  tradeLessonSubmitReview: (personaId: string, lessonId: string) =>
    `${BASE}/personas/${enc(personaId)}/trade-lessons/${enc(lessonId)}:submit-review`,
  tradeLessonDecide: (personaId: string, lessonId: string) =>
    `${BASE}/personas/${enc(personaId)}/trade-lessons/${enc(lessonId)}:decide`,

  // ---- 2026-11-12 Agora learning surfaces (restored thin BFF routes) ----
  agoraCommitteeSessions: () => `${BASE}/agora/committee/sessions`,
  agoraCommitteeSession: (sessionId: string) => `${BASE}/agora/committee/sessions/${enc(sessionId)}`,
  agoraCommitteeMemos: (sessionId: string) => `${BASE}/agora/committee/sessions/${enc(sessionId)}/memos`,
  agoraCommitteeMemoPublish: (sessionId: string, memoId: string) =>
    `${BASE}/agora/committee/sessions/${enc(sessionId)}/memos/${enc(memoId)}/publish`,
  agoraMemoryReview: () => `${BASE}/agora/memory`,
  agoraMemoryQuarantine: (memoryId: string) => `${BASE}/agora/memory/${enc(memoryId)}/actions/quarantine`,
  agoraPersonaLab: (personaId: string, tail = "") => `${BASE}/agora/persona-lab/${enc(personaId)}${tail}`,
  agoraHumanEvidenceSubmit: (kind: "signal-feedback" | "notes" | "insights" | "training-examples") =>
    `${BASE}/agora/${kind}`,
  agoraHumanEvidence: (evidenceId: string) => `${BASE}/agora/human-evidence/${enc(evidenceId)}`,
  agoraPersonaHumanEvidence: (personaId: string) => `${BASE}/agora/personas/${enc(personaId)}/human-evidence`,

  // ---- 2026-07-12 Agora Interactions ----
  agoraInteractionsResolve: () => `${BASE}/agora/interactions/context:resolve`,
  agoraInteractionsEligible: () => `${BASE}/agora/interactions/participants:eligible`,
  agoraInteractionsSubmit: () => `${BASE}/agora/interactions`,
  agoraDailyInteractions: () => `${BASE}/agora/interactions`,
  agoraDailyInteraction: (id: string) => `${BASE}/agora/interactions/${enc(id)}`,
  agoraDailyInteractionRetry: (id: string) => `${BASE}/agora/interactions/${enc(id)}:retry`,
  agoraInteractionMeasureCandidates: (interactionId: string, measureId: string) =>
    `${BASE}/agora/interactions/${enc(interactionId)}/recommended-measures/${enc(measureId)}/candidates`,
  agoraCandidateDecisions: (proposalId: string) =>
    `${BASE}/agora/proposals/${enc(proposalId)}/candidate-decisions`,
  agoraCandidate: (proposalId: string) =>
    `${BASE}/agora/proposals/${enc(proposalId)}/candidate`,
  agoraCandidateReviewReadiness: (proposalId: string) =>
    `${BASE}/agora/proposals/${enc(proposalId)}/review-readiness`,
  agoraCandidateValidations: (proposalId: string) =>
    `${BASE}/agora/proposals/${enc(proposalId)}/validations`,
  agoraCandidateValidation: (proposalId: string, receiptId: string) =>
    `${BASE}/agora/proposals/${enc(proposalId)}/validations/${enc(receiptId)}`,

  // ---- 2026-07-12 OODA Packets & Evolution Reviews ----
  oodaPacket: (id: string) => `${BASE}/ooda/packets/${enc(id)}`,
  oodaPackets: () => `${BASE}/ooda/packets`,
  strategyOodaPackets: (id: string) => `${BASE}/strategies/${enc(id)}/ooda`,
  runtimeOodaPackets: (id: string) => `${BASE}/runtimes/${enc(id)}/ooda`,
  evolutionProgramOodaPackets: (id: string) => `${BASE}/evolution-programs/${enc(id)}/ooda`,
  evolutionMutationReview: (decisionId: string) => `/api/v1/operator/mutation-review/${enc(decisionId)}`,
  operatorCommand: (id: string) => `/api/v1/operator/commands/${enc(id)}`,

  // ---- 2026-11-15 Management & Agora Persona Meetings ----
  mgmtMeetings: (
    filters: {
      status?: string;
      type?: string;
      meetingType?: string;
      meeting_type?: string;
      personaId?: string;
      persona_id?: string;
      cursor?: string;
      limit?: number;
    } = {},
  ) => {
    const params = new URLSearchParams();
    const status = filters.status?.trim();
    const type = (filters.type ?? filters.meeting_type ?? filters.meetingType)?.trim();
    const personaId = (filters.persona_id ?? filters.personaId)?.trim();
    const cursor = filters.cursor?.trim();
    if (status) params.set("status", status);
    if (type) params.set("type", type);
    if (personaId) params.set("persona_id", personaId);
    if (cursor) params.set("cursor", cursor);
    if (typeof filters.limit === "number" && Number.isFinite(filters.limit) && filters.limit > 0) {
      params.set("limit", String(filters.limit));
    }
    const query = params.toString();
    return `${BASE}/management/meetings${query ? `?${query}` : ""}`;
  },
  mgmtMeetingDetail: (meetingId: string) => `${BASE}/management/meetings/${enc(meetingId)}`,
  mgmtMeetingProposals: (
    filters: {
      status?: string;
      personaId?: string;
      persona_id?: string;
      meetingId?: string;
      meeting_id?: string;
    } = {},
  ) => {
    const params = new URLSearchParams();
    const status = filters.status?.trim();
    const personaId = (filters.persona_id ?? filters.personaId)?.trim();
    const meetingId = (filters.meeting_id ?? filters.meetingId)?.trim();
    if (status) params.set("status", status);
    if (personaId) params.set("persona_id", personaId);
    if (meetingId) params.set("meeting_id", meetingId);
    const query = params.toString();
    return `${BASE}/management/meetings/proposals${query ? `?${query}` : ""}`;
  },
  mgmtMeetingCatalogue: (filters: { personaId?: string; persona_id?: string } = {}) => {
    const personaId = (filters.persona_id ?? filters.personaId)?.trim();
    return `${BASE}/management/meetings/catalogue${personaId ? `?persona_id=${enc(personaId)}` : ""}`;
  },
  mgmtMeetingConvene: () => `${BASE}/management/meetings`,
  meetings: () => `${BASE}/meetings`,
  meetingDetail: (meetingId: string) => `${BASE}/meetings/${enc(meetingId)}`,
  meetingProposals: () => `${BASE}/meetings/proposals`,
  meetingCatalogue: () => `${BASE}/meetings/catalogue`,
} as const;
