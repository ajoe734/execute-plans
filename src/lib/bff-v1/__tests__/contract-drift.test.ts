import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { paths } from "../paths";
import { normalizeAlphaFactoryCard, normalizeAlphaFactoryEnvelope } from "../alphaFactory";
import { normalizeEvolutionRun } from "../evolution";
import {
  adaptPerformanceAttributionResult,
  adaptPortfolioHoldingRows,
  adaptPortfolioHoldingsMonitor,
} from "../management";
import { queryKeys } from "../queryKeys";
import { ERROR_CODES } from "@/lib/v4/errorCodes";
import {
  ACTION_COMMAND_STATUSES,
  EVIDENCE_CAPABILITY_MAP,
  EVOLUTION_QUALIFICATION_CRITERIA,
} from "../dto";
import { SSE_CHANNELS } from "../sse/channels";
import {
  AGORA_CAPABILITIES,
  AGORA_CONTRACT_SNAPSHOT,
  AGORA_ROUTE_PATHS,
  AGORA_SCHEMA_FILES,
  AGORA_SCHEMA_DEFINITION_CHECKSUMS,
} from "../agora/types";
import contractSnapshot from "../agora/contract-snapshot.json";
import type {
  AgoraDataV2_FactorSeriesResultV2,
  AgoraDataV2_WidgetDataQueryRequestV2,
  AgoraLibraryV1_1_LibraryRelease,
  AgoraPluginV1_PluginArtifactManifestV1,
  AgoraPluginV1_PluginRuntimeStatusResponseV1,
  ChartSpecV2_1,
  TradingRoomWidgetSpec,
  TradingRoomWorkspaceProposal,
  WidgetRegistryV3,
  WidgetRevisionProposal,
  WidgetSpecV2_2,
} from "../agora/types";

const repoRoot = process.cwd();

function readIfExists(rel: string): string {
  const p = path.join(repoRoot, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
}

const openApi = readIfExists(".lovable/feedback/2026-05-07-final/Pantheon_BFF_OpenAPI_3_1.yaml");
const asyncApi = readIfExists(".lovable/feedback/2026-05-07-final/Pantheon_BFF_AsyncAPI_SSE.md")
  || readIfExists(".lovable/spec/bff/2026-05-07-H/Pantheon_BFF_AsyncAPI_SSE.md");

describe("BFF v1 contract drift", () => {
  it("canonical frontend path builders are reflected in OpenAPI text", () => {
    expect(openApi.length, "OpenAPI artifact must be present").toBeGreaterThan(1000);

    const canonicalPaths = [
      paths.me(),
      paths.authRefresh(),
      paths.logout(),
      paths.strategies(),
      paths.personas(),
      paths.capitalPools(),
      paths.rebalances(),
      paths.deployments(),
      paths.evolutionPrograms(),
      paths.researchExperiments(),
      paths.artifacts(),
      paths.jobs(),
      paths.approvals(),
      paths.approvalDecide("{id}").replace("%7Bid%7D", "{id}"),
      paths.alerts(),
      paths.incidents(),
      paths.audit(),
      paths.runtimes(),
      paths.mcpServers(),
      paths.mcpServerImportTools("{id}").replace("%7Bid%7D", "{id}"),
      paths.mcpTools(),
      paths.skills(),
      paths.channels(),
      paths.tools(),
      paths.rankingFormulas(),
      paths.sse(),
      paths.agoraJournal(),
      paths.v5LoopRuns(),
      paths.v5ExecutionPersonaHealth(),
    ];

    for (const p of canonicalPaths) {
      expect(openApi, `OpenAPI must include ${p}`).toContain(p);
    }

    expect(paths.strategies()).toBe("/bff/strategies");
    expect(paths.strategies({ exclude_state: "draft", page_size: 20 })).toBe(
      "/bff/strategies?exclude_state=draft&page_size=20",
    );
    expect(paths.strategies({ state: "approved", pageSize: 20, pageToken: "20" })).toBe(
      "/bff/strategies?state=approved&page_size=20&page_token=20",
    );
    expect(paths.researchTasks()).toBe("/bff/research-tasks");
    expect(paths.researchTask("rtask-20261023-008")).toBe("/bff/research-tasks/rtask-20261023-008");
    expect(paths.alphaFactory()).toBe("/bff/alpha-factory");
    expect(paths.alphaFactory({ lane: "replicated", page: 1, page_size: 20 })).toBe(
      "/bff/alpha-factory?lane=replicated&page=1&page_size=20",
    );
    expect(paths.mgmtEvolutionQualification()).toBe("/bff/management/evolution-qualification");
    expect(paths.mgmtEvolutionQualification({ qualified: false, offset: 0, pageSize: 50 })).toBe(
      "/bff/management/evolution-qualification?qualified=false&offset=0&page_size=50",
    );
    expect(paths.evolutionProgramRuns("evp-001")).toBe("/bff/evolution-programs/evp-001/runs");
    expect(EVOLUTION_QUALIFICATION_CRITERIA).toEqual([
      "real_threshold_signal",
      "real_target",
      "persistent_breach",
      "fresh_evidence",
      "executable_action",
      "no_open_duplicate",
    ]);
    expect(queryKeys.oversight.evolutionQualification({ tenantId: "default", mode: "live" })).toContain(
      "evolutionQualification",
    );
  });

  it("ActionCommandStatus is a named schema and does not contain requires_* success states", () => {
    expect(ACTION_COMMAND_STATUSES).toEqual(["accepted", "queued", "completed"]);
    expect(openApi).toMatch(/ActionCommandStatus:/);
    expect(openApi).not.toMatch(/requires_confirm_token.*enum|requires_approval.*enum|requires_two_man.*enum/s);
  });

  it("ErrorCode runtime list is represented in OpenAPI or final docs", () => {
    const finalDoc = readIfExists(".lovable/feedback/2026-05-07-final/Pantheon_BFF_Contract_Spec_2026-05-07_Final.md");
    const corpus = `${openApi}\n${finalDoc}`;
    for (const code of ERROR_CODES) {
      expect(corpus, `contract docs must include ErrorCode ${code}`).toContain(code);
    }
  });

  it("SSE channel runtime list is represented in AsyncAPI or final docs", () => {
    const finalDoc = readIfExists(".lovable/feedback/2026-05-07-final/Pantheon_BFF_Contract_Spec_2026-05-07_Final.md");
    const corpus = `${asyncApi}\n${finalDoc}`;
    for (const channel of SSE_CHANNELS) {
      expect(corpus, `SSE contract docs must include channel ${channel}`).toContain(channel);
    }
  });

  it("Evidence capability map has a capability for every accepted evidence kind", () => {
    for (const [kind, cap] of Object.entries(EVIDENCE_CAPABILITY_MAP)) {
      expect(kind.length).toBeGreaterThan(0);
      expect(cap.length).toBeGreaterThan(0);
      expect(cap).toMatch(/^([a-z0-9_]+|\*)(\.[a-z0-9_*]+)*$/);
    }
  });

  it("Agora generated types carry the canonical v1.18 (v2.3) bundle snapshot without supplemental schema lists", () => {
    expect(AGORA_CONTRACT_SNAPSHOT.bundleVersion).toBe("1.18");
    expect(AGORA_CONTRACT_SNAPSHOT.sourceBundle).toBe(
      "services/control-plane/specs/agora/bundle_index.v1_18.json",
    );
    expect(AGORA_SCHEMA_FILES).toContain("specs/agora/trading_room_workspace.schema.json");
    expect(AGORA_SCHEMA_FILES).toEqual(
      expect.arrayContaining([
        "specs/agora/v3_1/chart_spec_v2.schema.json",
        "specs/agora/v3_1/chart_spec_v2_1.schema.json",
        "specs/agora/v3_1/widget_spec_v2_1.schema.json",
        "specs/agora/v3_1/widget_spec_v2_2.schema.json",
        "specs/agora/v3_1/data_v2.schema.json",
        "specs/agora/v3_1/plugin_v1.schema.json",
        "specs/agora/v3_1/agora_library_v1.schema.json",
        "specs/agora/v3_1/agora_library_v1_1.schema.json",
        "specs/agora/v3_1/widget_registry_v2.schema.json",
        "specs/agora/v3_1/widget_registry_v3.schema.json",
        "specs/agora/v3_1/widget_registry_v4.schema.json",
        "specs/agora/v3_1/widget_registry_v5.schema.json",
      ]),
    );
    expect(AGORA_CAPABILITIES.map((capability) => capability.name)).toEqual(
      expect.arrayContaining([
        "agora.trading_room.workspace_proposal.v1",
        "agora.trading_room.workspace_editing.v1",
        "agora.trading_room.widget_revision.v1",
        "agora.trading_room.workspace_versions.v1",
      ]),
    );
    expect(AGORA_ROUTE_PATHS).toContain("/bff/agora/strategies/{strategy_id}/trading-room/proposals");
    expect(AGORA_ROUTE_PATHS).toContain(
      "/bff/agora/trading-room/workspaces/{workspace_id}/widgets/{widget_id}/revision-proposals",
    );
    expect(AGORA_ROUTE_PATHS).toContain(
      "/bff/agora/trading-room/workspaces/{workspace_id}/versions/{version_id}/rollback",
    );
    expect(AGORA_CONTRACT_SNAPSHOT.files["openapi/agora_v1_14.openapi.yaml"]).toMatch(/^[0-9a-f]{64}$/);
    expect(AGORA_CONTRACT_SNAPSHOT.files["specs/agora/trading_room_workspace.schema.json"]).toMatch(/^[0-9a-f]{64}$/);
    expect(contractSnapshot.contract_version).toBe("1.18");
    expect(contractSnapshot.source_bundle).toBe(AGORA_CONTRACT_SNAPSHOT.sourceBundle);
    expect(contractSnapshot.required_definition_checksums).toEqual(AGORA_SCHEMA_DEFINITION_CHECKSUMS);
    expect(contractSnapshot.widget_registry.releases["widget_registry.v2"].sha256).toBe(
      "sha256:b0fc1962165f85580ad9115f9177dc1c524e1e3436674ac48f3d12f9d2b06225",
    );
    expect(contractSnapshot.widget_registry.releases["widget_registry.v3"].sha256).toBe(
      "sha256:54c230d014705382632182bbec96571fa4165588c9cf82089a18941d46502e2f",
    );
    expect(contractSnapshot.widget_registry.releases["widget_registry.v4"].sha256).toBe(
      "sha256:6ade78cd9a073ab390d416fe9fe412c62ff03fbe35773417cf8314cf362861bc",
    );

    expect(contractSnapshot.widget_registry.releases["widget_registry.v5"].sha256).toBe(
      "sha256:2a97ed76f9a2346c0ddd4ebe6724379747747e4b3e9f9210bbbcc5e2fb2b697b",
    );
    expect(AGORA_CONTRACT_SNAPSHOT.files["specs/agora/widget_registry.release.json"]).toBe(
      "2773ea3fdb1767868562f9191700802b29cacc63fd3f8c625ed90e21a089a8c2",
    );

    // Mandatory retirement: hardcoded widgetV31SchemaRels supplemental list must not exist
    const driftScript = readIfExists("scripts/contract-drift-check.mjs");
    expect(driftScript).not.toContain("widgetV31SchemaRels");
  });

  it("generated v2.3 schema types (ChartSpec 2.1, WidgetSpec 2.2, Data V2, Plugin, Library, Registry v3) are usable", () => {
    const chart21: ChartSpecV2_1 = {
      spec_version: "2.1",
      chart: {
        node_type: "leaf",
        node_id: "price",
        kind: "line",
        encodings: {
          x: { field: "ts", type: "temporal" },
          y: { field: "value", type: "quantitative" },
        },
      },
      interactions: [{ kind: "cross_highlight", params: { group_id: "g1" } }],
    };
    const widget22: WidgetSpecV2_2 = {
      spec_version: "2.2",
      widget_id: "w-factor-1",
      widget_type: "factor_series",
      title: "Momentum Factor",
      data_source_id: "agora.factor.series",
      query: {
        rule_ref: "rule-mom-1",
        rule_digest: `sha256:${"a".repeat(64)}`,
        evaluator_semantics_version: "factor_rule_eval.v2",
        dataset_ref: "tw_price_daily",
        instrument: "2330.TW",
        frequency: "1d",
        window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
      },
      registry_version: "widget_registry.v3",
      registry_checksum: "sha256:54c230d014705382632182bbec96571fa4165588c9cf82089a18941d46502e2f",
      render_mode: "chart_spec",
      chart_spec: chart21,
      renderer_adapter: "vega_lite",
      dependency_pins: {
        registry: {
          version: "widget_registry.v3",
          checksum: "sha256:54c230d014705382632182bbec96571fa4165588c9cf82089a18941d46502e2f",
        },
      },
      interactions: [{ kind: "cross_highlight", params: { group_id: "g1" } }],
      sensitivity: "public_market",
      can_export: false,
      version: 1,
      created_at: "2026-12-08T00:00:00Z",
    };
    const dataReq: AgoraDataV2_WidgetDataQueryRequestV2 = {
      request_version: "2.0",
      registry_version: "widget_registry.v3",
      registry_checksum: "sha256:54c230d014705382632182bbec96571fa4165588c9cf82089a18941d46502e2f",
      widget_type: "factor_series",
      data_source_id: "agora.factor.series",
      cutoff: "2026-12-08T00:00:00Z",
      query: widget22.query,
    };
    const factorRes: AgoraDataV2_FactorSeriesResultV2 = {
      rule_ref: "rule-mom-1",
      rule_version: "1",
      rule_digest: `sha256:${"a".repeat(64)}`,
      evaluator_semantics_version: "factor_rule_eval.v2",
      dataset_ref: "tw_price_daily",
      dataset_version: "v1",
      calendar_id: "XTAI",
      calendar_version: "2026.1",
      pit_policy_version: "pit.v1",
      instrument: "2330.TW",
      frequency: "1d",
      unit: "ratio",
      adjustment: "split_dividend",
      window: { start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" },
      points: [{ timestamp: "2026-11-02T05:30:00Z", value: null, validity_reason: "insufficient_history" }],
      warmup_count: 1,
      missing_value_policy: "null",
      truncated: false,
    };
    const pluginManifest: AgoraPluginV1_PluginArtifactManifestV1 = {
      manifest_version: "1.0",
      plugin_id: "candidate_funnel_bars",
      plugin_version: "1.0.0",
      host_api_version: "1.0.0",
      source_digest: `sha256:${"c".repeat(64)}`,
      build_recipe_digest: `sha256:${"e".repeat(64)}`,
      entry: "index.js",
      files: [{ path: "index.js", kind: "js", bytes: 1024, sha256: "b".repeat(64) }],
    };
    const pluginStatus: AgoraPluginV1_PluginRuntimeStatusResponseV1 = {
      status_version: "1.0",
      mode: "full",
      context_revision: "rev-1",
      request_hash: `sha256:${"f".repeat(64)}`,
      status_revision: `sha256:${"1".repeat(64)}`,
      checked_at: "2026-12-08T00:00:00Z",
      valid_until: "2026-12-08T00:01:00Z",
      items: [
        {
          widget_id: "w-plugin-1",
          plugin_id: pluginManifest.plugin_id,
          plugin_version: pluginManifest.plugin_version,
          artifact_digest: `sha256:${"b".repeat(64)}`,
          host_api_version: pluginManifest.host_api_version,
          decision: "allow",
          reason_code: null,
        },
      ],
    };
    const libraryRelease: AgoraLibraryV1_1_LibraryRelease = {
      releaseId: "rel-1",
      assetId: "asset-1",
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "shared",
      listingTitle: "Factor Series Widget",
      contentSha256: `sha256:${"d".repeat(64)}`,
      dependencyLock: {
        registry: {
          registry_version: "widget_registry.v3",
          registry_checksum: "sha256:54c230d014705382632182bbec96571fa4165588c9cf82089a18941d46502e2f",
        },
        content: {
          canonical_schema_id: "https://pantheon/agora/widget_spec/v2_2",
        },
      },
      publisherUserId: "u1",
      publishedAt: "2026-12-08T00:00:00Z",
      updatedAt: "2026-12-08T00:00:00Z",
    };
    const registryV3Shape: Pick<WidgetRegistryV3, "registry_version" | "supersedes"> = {
      registry_version: "widget_registry.v3",
      supersedes: "widget_registry.v2",
    };

    expect(dataReq.query).toEqual(widget22.query);
    expect(factorRes.evaluator_semantics_version).toBe("factor_rule_eval.v2");
    expect(pluginStatus.items?.[0].decision).toBe("allow");
    expect(libraryRelease.dependencyLock.registry.registry_version).toBe("widget_registry.v3");
    expect(registryV3Shape.supersedes).toBe("widget_registry.v2");
  });

  it("dynamic Trading Room generated types are usable by frontend clients", () => {
    const widget: TradingRoomWidgetSpec = {
      id: "w-score",
      widgetType: "winner_branch_score",
      title: "Winner Branch Score",
      purpose: "Rank candidates by branch score.",
      whyIncluded: "Core V11 Winner Branch view widget.",
      dataSource: "winner_branch_score",
      query: { filters: {} },
      chartSpec: { spec_version: "1.0", kind: "table", encodings: {} },
      interactions: [],
      placement: { x: 0, y: 0, width: 6, height: 4, minWidth: 3, minHeight: 2 },
      minSize: { width: 3, height: 2 },
      maxSize: { width: 12, height: 8 },
      sensitivity: "public_market",
    };
    const workspaceProposal: TradingRoomWorkspaceProposal = {
      strategyId: "strategy-winner-branch",
      strategyVersion: "v4",
      proposalId: "trp-1",
      generatedAt: "2026-06-29T00:00:00Z",
      status: "preview",
      views: [
        {
          id: "strategy_overview",
          title: "Strategy Overview",
          purpose: "Summarize Winner Branch strategy readiness.",
          order: 1,
          layoutTemplate: "overview",
          widgetCount: 1,
          widgets: [widget],
        },
      ],
      rationale: "Trading servant generated the complete V11 workspace preview.",
      dataAvailability: { status: "complete", sources: [{ dataSource: "winner_branch_score", status: "complete" }] },
      warnings: [],
      personalizationApplied: { status: "not_applied", items: [] },
    };
    const revision: WidgetRevisionProposal = {
      id: "wrp-1",
      workspaceId: "trw-1",
      viewId: "strategy_overview",
      widgetId: widget.id,
      instruction: "Show score as a heatmap.",
      beforeSpec: widget,
      proposedSpec: { ...widget, title: "Winner Branch Score Heatmap" },
      rationale: "The heatmap improves comparison across branches.",
      warnings: [],
      dataAvailability: "complete",
      status: "preview",
    };

    expect(workspaceProposal.views[0].widgets[0].id).toBe(widget.id);
    expect(revision.proposedSpec.title).toBe("Winner Branch Score Heatmap");
  });
});

describe("Evolution run outcome fields (BFF_API_CONTRACT.md retrain run outcome)", () => {
  it("passes the six structured fields through and never defaults them", () => {
    const run = normalizeEvolutionRun({
      run_id: "resrun-1",
      status: "completed",
      outcome: "candidate_created",
      outcome_reason: "ok",
      candidate_artifact_id: "art-1",
      baseline_metrics: { sharpe_ratio: 0.8, sharpe_defined: true },
      candidate_metrics: { sharpe_ratio: 1.2, sharpe_defined: true },
      session_id: "ts-1",
    }, "evp-1");
    expect(run).toMatchObject({
      outcome: "candidate_created",
      outcome_reason: "ok",
      candidate_artifact_id: "art-1",
      baseline_metrics: { sharpe_ratio: 0.8 },
      candidate_metrics: { sharpe_ratio: 1.2 },
      session_id: "ts-1",
    });
    const bare = normalizeEvolutionRun({ run_id: "resrun-2", status: "queued" }, "evp-1");
    expect(bare).toMatchObject({
      outcome: null,
      outcome_reason: null,
      candidate_artifact_id: null,
      baseline_metrics: null,
      candidate_metrics: null,
      session_id: null,
    });
  });

  it("normalizes AlphaFactory card replay, revalidation, strategy_state, and surface fields (BFF-EVO-ALPHA-PAGE-TRUTH-20261107)", () => {
    const card = normalizeAlphaFactoryCard(
      {
        id: "adm-h12-01a11",
        admission_id: "adm-h12-01a11",
        lane: "replicated",
        strategy_id: "strat-hosted-all12-h12-01a11-20261023-9aeb-src-e018ff6d0eb8",
        strategy_spec_id: "reg-strategy-spec-hosted-all12-h12-01a11-20261023-9aeb-src-e018ff6d0eb8",
        status: "admitted",
        queue_status: "completed",
        attempt_count: 0,
        replay_count: 1,
        revalidation_count: 1,
        last_replayed_at: "2026-10-24T02:28:22Z",
        last_error: null,
        strategy_state: "retired",
        experiment_run_ids: ["r1", "r2", "r3", "r4"],
      },
      "replicated",
    );
    expect(card).toMatchObject({
      id: "adm-h12-01a11",
      attempt_count: 0,
      replay_count: 1,
      revalidation_count: 1,
      last_replayed_at: "2026-10-24T02:28:22Z",
      last_error: null,
      strategy_state: "retired",
    });

    const envelope = normalizeAlphaFactoryEnvelope({
      data: {
        id: "alpha-factory",
        discovered_reason: "no_candidate_source",
        discovered: [],
        scaffolded: [],
        replicated: [card],
        items: [card],
      },
      items: [card],
      page_info: { page: 1, page_size: 20, total: 1, next_page_token: null },
      meta: {
        surfaces: {
          alpha_factory: { status: "ok", source: "research_orchestrator" },
          alpha_factory_strategy_state: { status: "ok", source: "bff_strategy_registry" },
        },
      },
    });
    expect(envelope.meta.surfaces?.alpha_factory_strategy_state).toEqual({
      status: "ok",
      source: "bff_strategy_registry",
    });
  });

  it("covers optional holdings instrument fields (instrument_id, instrument_kind/kind, contract_month, multiplier, margin_reserved, reason_code) and tolerates their absence (INSTRUMENT-AWARE-TELEMETRY-BFF-DRIFT-20261107)", () => {
    const monitor = adaptPortfolioHoldingsMonitor({
      data: {
        summary: {
          holding_count: 3,
          incident_count: 0,
          source_coverage: {
            source_row_count: 3,
            runtime_count: 2,
            telemetry_runtime_count: 2,
            stale_row_count: 0,
            missing_binding_count: 0,
            degraded_source_count: 0,
          },
        },
        items: [
          {
            holding_id: "rt-fut:ssf:QFF:202611",
            runtime_id: "rt-fut",
            persona_id: "persona-fut",
            capital_pool_id: "pool-fut",
            broker_id: "shioaji_paper",
            symbol: "2330.TWSE",
            instrument_id: "ssf:QFF:202611",
            instrument_kind: "stock_future",
            contract_month: "202611",
            multiplier: 100,
            margin_reserved: 92000,
            reason_code: "short_via_future",
            side: "long",
            currency: "TWD",
            quantity: 2,
            average_price: 2300,
            mark_price: 2250,
            market_value: 450000,
            unrealized_pnl: -10000,
            realized_pnl: 0,
            mark_status: "available",
            last_mark_at: "2026-11-07T06:00:00Z",
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: {
              stage: "paper",
              scope_kind: "paper_ledger",
              scope_id: "ledger-fut",
            },
            links: {},
          },
          {
            holding_id: "rt-cash-alias:2330.TWSE",
            runtime_id: "rt-cash",
            symbol: "2330.TWSE",
            instrument_id: "eq:2330",
            kind: "cash_share",
            contract_month: null,
            multiplier: 1,
            initial_margin_reserved: null,
            reason_code: "long_cash",
            currency: "TWD",
            quantity: 5,
            average_price: 2299,
            mark_price: 2240,
            market_value: 11200,
            unrealized_pnl: -295,
            mark_status: "available",
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: {
              stage: "paper",
              scope_kind: "paper_ledger",
              scope_id: "ledger-cash",
            },
            links: {},
          },
          {
            holding_id: "rt-legacy:2317.TWSE",
            runtime_id: "rt-legacy",
            symbol: "2317.TWSE",
            currency: "TWD",
            quantity: -3,
            average_price: 240,
            mark_price: 235,
            market_value: -705,
            unrealized_pnl: 15,
            mark_status: "available",
            deployment_stage: "paper",
            source_status: "ok",
            telemetry_stale: false,
            risk_state: "paper_exposure",
            source_issues: [],
            capital_scope: {
              stage: "paper",
              scope_kind: "paper_ledger",
              scope_id: "ledger-legacy",
            },
            links: {},
          },
        ],
      },
      meta: {
        incidents: [],
        surfaces: { portfolio_book_holdings: { status: "ok" } },
      },
    });

    expect(monitor).not.toBeNull();
    expect(monitor?.items[0]).toMatchObject({
      holdingId: "rt-fut:ssf:QFF:202611",
      symbol: "2330.TWSE",
      instrumentId: "ssf:QFF:202611",
      instrumentKind: "stock_future",
      contractMonth: "202611",
      multiplier: 100,
      marginReserved: 92000,
      reasonCode: "short_via_future",
      marketValue: 450000,
      unrealizedPnl: -10000,
    });
    expect(monitor?.items[1]).toMatchObject({
      holdingId: "rt-cash-alias:2330.TWSE",
      instrumentId: "eq:2330",
      instrumentKind: "cash_share",
      multiplier: 1,
      reasonCode: "long_cash",
      marketValue: 11200,
      unrealizedPnl: -295,
    });
    expect(monitor?.items[1].contractMonth).toBeUndefined();
    expect(monitor?.items[1].marginReserved).toBeUndefined();
    expect(monitor?.items[2].instrumentId).toBeUndefined();
    expect(monitor?.items[2].instrumentKind).toBeUndefined();
    expect(monitor?.items[2].contractMonth).toBeUndefined();
    expect(monitor?.items[2].multiplier).toBeUndefined();
    expect(monitor?.items[2].marginReserved).toBeUndefined();
    expect(monitor?.items[2].reasonCode).toBeUndefined();

    const rows = adaptPortfolioHoldingRows({
      data: {
        items: [
          {
            holding_id: "rt-fut:ssf:QFF:202611",
            capital_pool_id: "pool-fut",
            symbol: "2330.TWSE",
            instrument_id: "ssf:QFF:202611",
            kind: "stock_future",
            contract_month: "202611",
            multiplier: 100,
            margin_reserved: 92000,
            reason_code: "long_lever",
            quantity: 2,
            average_price: 2300,
            mark_price: 2250,
            market_value: 450000,
            notional: 450000,
            weight_pct: 0.45,
            unrealized_pnl: -10000,
            realized_pnl: 0,
            pnl_pct: -0.0217,
            exposure_pct: 0.45,
            currency: "TWD",
          },
          {
            holding_id: "rt-legacy:2330.TWSE",
            capital_pool_id: "pool-cash",
            symbol: "2330.TWSE",
            quantity: 1,
            average_price: 2299,
            mark_price: 2240,
            market_value: 2240,
            notional: 2240,
            weight_pct: 0.1,
            unrealized_pnl: -59,
            realized_pnl: 0,
            pnl_pct: -0.0257,
            exposure_pct: 0.1,
            currency: "TWD",
          },
        ],
      },
    });
    expect(rows?.[0]).toMatchObject({
      holdingId: "rt-fut:ssf:QFF:202611",
      instrumentId: "ssf:QFF:202611",
      instrumentKind: "stock_future",
      contractMonth: "202611",
      multiplier: 100,
      marginReserved: 92000,
      reasonCode: "long_lever",
      marketValue: 450000,
      unrealizedPnl: -10000,
    });
    expect(rows?.[1]?.instrumentId).toBeUndefined();
    expect(rows?.[1]?.instrumentKind).toBeUndefined();
    expect(rows?.[1]?.contractMonth).toBeUndefined();
    expect(rows?.[1]?.multiplier).toBeUndefined();
    expect(rows?.[1]?.marginReserved).toBeUndefined();
    expect(rows?.[1]?.reasonCode).toBeUndefined();
  });

  it("covers optional performance attribution summary.instrument_learning and summary.instrument_breakdown fields and tolerates their absence (FE-ATTRIBUTION-INSTRUMENT-LEARNING-20261110)", () => {
    const withSummary = adaptPerformanceAttributionResult({
      data: {
        period: "latest",
        summary: {
          period: "latest",
          requested_period: "latest",
          period_windowed: false,
          instrument_learning: {
            direction_hit_rate: 0.75,
            direction_hit_count: 3,
            direction_graded_count: 4,
            instrument_regret: 42.5,
            instrument_regret_graded_count: 4,
            margin_use: 0.174,
            decision_count: 4,
            decisions: [
              {
                decision_id: "rt-1:dec-1",
                chosen_instrument_id: "ssf:SRF:202611",
                best_instrument_id: "ssf:SRF:202611",
                direction_hit: true,
                instrument_regret: 0,
                margin_use: 0.174,
                chosen_pnl: 1200,
              },
            ],
          },
          instrument_breakdown: [
            {
              instrument_key: "ssf:SRF:202611",
              instrument_id: "ssf:SRF:202611",
              symbol: "0050.TWSE",
              instrument_kind: "stock_future",
              contract_month: "202611",
              multiplier: 1000,
              margin_reserved: 17400,
              holding_count: 1,
              market_value: null,
              total_notional: null,
              total_pnl: 0,
              unrealized_pnl: null,
              realized_pnl: 0,
            },
          ],
        },
        items: [
          {
            dimension: "persona",
            dimension_key: "persona-1",
            label: "Persona 1",
            period: "latest",
            metrics: { total_pnl: 1200 },
          },
        ],
      },
      meta: {
        period: {
          requested: "latest",
          applied: "latest",
          windowed: false,
          basis: "latest_runtime_telemetry_snapshot",
        },
      },
    });

    expect(withSummary.rows).toHaveLength(1);
    expect(withSummary.summary?.instrument_learning).toEqual({
      direction_hit_rate: 0.75,
      direction_hit_count: 3,
      direction_graded_count: 4,
      instrument_regret: 42.5,
      instrument_regret_graded_count: 4,
      margin_use: 0.174,
      decision_count: 4,
      decisions: [
        {
          decision_id: "rt-1:dec-1",
          chosen_instrument_id: "ssf:SRF:202611",
          best_instrument_id: "ssf:SRF:202611",
          direction_hit: true,
          instrument_regret: 0,
          margin_use: 0.174,
          chosen_pnl: 1200,
        },
      ],
    });
    expect(withSummary.summary?.instrument_breakdown).toEqual([
      {
        instrument_key: "ssf:SRF:202611",
        instrument_id: "ssf:SRF:202611",
        symbol: "0050.TWSE",
        instrument_kind: "stock_future",
        contract_month: "202611",
        multiplier: 1000,
        margin_reserved: 17400,
        holding_count: 1,
        market_value: null,
        total_notional: null,
        total_pnl: 0,
        unrealized_pnl: null,
        realized_pnl: 0,
      },
    ]);

    const withoutSummary = adaptPerformanceAttributionResult({
      data: {
        period: "latest",
        summary: { period: "latest", requested_period: "latest", period_windowed: false },
        items: [
          {
            dimension: "persona",
            dimension_key: "persona-1",
            label: "Persona 1",
            period: "latest",
            metrics: { total_pnl: 1200 },
          },
        ],
      },
      meta: {
        period: {
          requested: "latest",
          applied: "latest",
          windowed: false,
          basis: "latest_runtime_telemetry_snapshot",
        },
      },
    });

    expect(withoutSummary.rows).toHaveLength(1);
    expect(withoutSummary.summary).toBeUndefined();
    expect(Object.keys(withoutSummary)).toEqual(["rows", "period"]);
  });
});
