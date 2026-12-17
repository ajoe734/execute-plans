import { describe, expect, it } from "vitest";

import i18n from "@/i18n";
import enUS from "@/i18n/locales/en-US";
import zhTW from "@/i18n/locales/zh-TW";
import {
  BFF_ACTION_VALUES,
  BFF_DEPLOYMENT_STATUS_VALUES,
  BFF_INCIDENT_STATUS_VALUES,
  BFF_JOB_STATUS_VALUES,
  BFF_LINEAGE_EDGE_TYPES,
  BFF_LINEAGE_NODE_TYPES,
  BFF_MEETING_STATUS_VALUES,
  BFF_OUTCOME_VALUES,
  BFF_REASON_CODES,
  BFF_RISK_VALUES,
  BFF_STATUS_VALUES,
  GOVERNANCE_DECISION_STATES,
  actionLabel,
  paperInstrumentLabel,
  paperSideLabel,
  paperReasonLabel,
  deriveGovernanceDecisionState,
  governanceDecisionStateLabel,
  isNanLike,
  isTranslationKeyLike,
  lineageEdgeLabel,
  lineageNodeTypeLabel,
  normalizeStrategyOperationalStatus,
  notReportedLabel,
  outcomeLabel,
  postmortemStatusLabel,
  reasonCodeDisplay,
  isMeetingReviewOutcome,
  meetingReviewOutcomeDisplay,
  rebalanceWorkflowLabel,
  resolveEnumLabel,
  resolveLineageNodeLabel,
  riskLabel,
  shortLineageNodeId,
  statusBadgeClass,
  statusLabel,
  strategyOperationalStatusClass,
  STRATEGY_RUNTIME_STATUSES,
  REGISTRY_LIST_SCOPES,
  KNOWN_PERSONA_ARCHETYPES,
  artifactKindText,
  artifactSourceText,
  normalizeRegistryListScope,
  normalizeStrategyRuntimeStatus,
  personaArchetypeText,
  shortOwnerText,
  strategyDeploymentLabel,
  strategyLifecycleLabel,
  strategyMetricsReasonText,
  strategyReviewLabel,
  strategyRuntimeReasonText,
  strategyRuntimeStatusClass,
} from "../enumLabels";

const tZh = i18n.getFixedT("zh-TW");
const tEn = i18n.getFixedT("en-US");

describe("enumLabels shared BFF enum localization helper (FE-MGMT-LABELS-AND-RAW-VALUES-20261120)", () => {
  it("provides zh-TW and en-US labels for every Job, Incident, Deployment, and Meeting status value", () => {
    const groups = {
      job: BFF_JOB_STATUS_VALUES,
      incident: BFF_INCIDENT_STATUS_VALUES,
      deployment: BFF_DEPLOYMENT_STATUS_VALUES,
      meeting: BFF_MEETING_STATUS_VALUES,
      allStatuses: BFF_STATUS_VALUES,
    };

    for (const [groupName, values] of Object.entries(groups)) {
      for (const status of values) {
        expect(
          (zhTW.status as Record<string, string>)[status],
          `zh-TW status.${status} (${groupName})`,
        ).toBeTruthy();
        expect(
          (enUS.status as Record<string, string>)[status],
          `en-US status.${status} (${groupName})`,
        ).toBeTruthy();

        const zhResolved = resolveEnumLabel("status", status, tZh);
        const enResolved = resolveEnumLabel("status", status, tEn);

        expect(zhResolved.isKnown, `isKnown for ${status}`).toBe(true);
        expect(zhResolved.label.trim().length).toBeGreaterThan(0);
        expect(enResolved.label.trim().length).toBeGreaterThan(0);
        expect(isTranslationKeyLike(zhResolved.label), `zh-TW label for ${status} leaked key`).toBe(false);
        expect(isTranslationKeyLike(enResolved.label), `en-US label for ${status} leaked key`).toBe(false);
        expect(zhResolved.label.toLowerCase()).not.toBe("nan");
        expect(enResolved.label.toLowerCase()).not.toBe("nan");
      }
    }
  });

  it("maps resolved incidents to 已解決 / Resolved and never 成功 (coordinator sweep 2026-11-20 BFF fb8ed951d)", () => {
    expect(statusLabel("resolved", tZh)).toBe("已解決");
    expect(statusLabel("resolved", tZh)).not.toBe("成功");
    expect(statusLabel("resolved", tEn)).toBe("Resolved");
    expect(statusLabel("resolved", tEn)).not.toBe("Success");

    // Coordinator sweep reproduction states: completed, executed, canceled, refused, convened
    expect(statusLabel("completed", tZh)).toBe("已完成");
    expect(statusLabel("executed", tZh)).toBe("已執行");
    expect(statusLabel("canceled", tZh)).toBe("已取消");
    expect(statusLabel("refused", tZh)).toBe("已拒絕召開");
    expect(statusLabel("convened", tZh)).toBe("已召開");

    expect(statusLabel("completed", tEn)).toBe("Completed");
    expect(statusLabel("executed", tEn)).toBe("Executed");
    expect(statusLabel("canceled", tEn)).toBe("Canceled");
    expect(statusLabel("refused", tEn)).toBe("Refused");
    expect(statusLabel("convened", tEn)).toBe("Convened");
  });

  it("provides zh-TW and en-US labels for every BFF outcome, action, risk, reason code, and lineage edge type", () => {
    for (const outcome of BFF_OUTCOME_VALUES) {
      expect((zhTW.enumLabels.outcomes as Record<string, string>)[outcome], `zh-TW outcome ${outcome}`).toBeTruthy();
      expect((enUS.enumLabels.outcomes as Record<string, string>)[outcome], `en-US outcome ${outcome}`).toBeTruthy();
      expect(isTranslationKeyLike(outcomeLabel(outcome, tZh))).toBe(false);
      expect(isTranslationKeyLike(outcomeLabel(outcome, tEn))).toBe(false);
    }

    for (const action of BFF_ACTION_VALUES) {
      expect((zhTW.enumLabels.actions as Record<string, string>)[action], `zh-TW action ${action}`).toBeTruthy();
      expect((enUS.enumLabels.actions as Record<string, string>)[action], `en-US action ${action}`).toBeTruthy();
      expect(isTranslationKeyLike(actionLabel(action, tZh))).toBe(false);
      expect(isTranslationKeyLike(actionLabel(action, tEn))).toBe(false);
    }

    for (const risk of BFF_RISK_VALUES) {
      expect((zhTW.risk as Record<string, string>)[risk], `zh-TW risk ${risk}`).toBeTruthy();
      expect((enUS.risk as Record<string, string>)[risk], `en-US risk ${risk}`).toBeTruthy();
      expect(isTranslationKeyLike(riskLabel(risk, tZh))).toBe(false);
      expect(isTranslationKeyLike(riskLabel(risk, tEn))).toBe(false);
    }

    for (const reason of BFF_REASON_CODES) {
      const i18nKey = reason.replace(/:/g, "__");
      expect((zhTW.enumLabels.reasons as Record<string, string>)[i18nKey], `zh-TW reason ${reason}`).toBeTruthy();
      expect((enUS.enumLabels.reasons as Record<string, string>)[i18nKey], `en-US reason ${reason}`).toBeTruthy();
      const zhReason = reasonCodeDisplay(reason, tZh);
      const enReason = reasonCodeDisplay(reason, tEn);
      expect(zhReason.isKnown, `isKnown reason ${reason}`).toBe(true);
      expect(zhReason.text).not.toBe(reason);
      expect(enReason.text).not.toBe(reason);
      expect(zhReason.code).toBe(reason);
      expect(isTranslationKeyLike(zhReason.text)).toBe(false);
      expect(isTranslationKeyLike(enReason.text)).toBe(false);
    }

    for (const edgeType of BFF_LINEAGE_EDGE_TYPES) {
      expect((zhTW.enumLabels.lineageEdges as Record<string, string>)[edgeType], `zh-TW lineageEdge ${edgeType}`).toBeTruthy();
      expect((enUS.enumLabels.lineageEdges as Record<string, string>)[edgeType], `en-US lineageEdge ${edgeType}`).toBeTruthy();
      expect(isTranslationKeyLike(lineageEdgeLabel(edgeType, tZh))).toBe(false);
      expect(isTranslationKeyLike(lineageEdgeLabel(edgeType, tEn))).toBe(false);
    }

    for (const nodeType of BFF_LINEAGE_NODE_TYPES) {
      expect((zhTW.enumLabels.lineageNodeTypes as Record<string, string>)[nodeType], `zh-TW lineageNodeType ${nodeType}`).toBeTruthy();
      expect((enUS.enumLabels.lineageNodeTypes as Record<string, string>)[nodeType], `en-US lineageNodeType ${nodeType}`).toBeTruthy();
      expect(isTranslationKeyLike(lineageNodeTypeLabel(nodeType, tZh))).toBe(false);
      expect(isTranslationKeyLike(lineageNodeTypeLabel(nodeType, tEn))).toBe(false);
    }
  });

  it("resolves lineage node labels from display_name or falls back to localized plain kind plus short id when name_missing", () => {
    expect(lineageNodeTypeLabel("Strategy", tZh)).toBe("策略");
    expect(lineageNodeTypeLabel("CapitalPool", tZh)).toBe("資金池");
    expect(lineageNodeTypeLabel("CapitalPool", tEn)).toBe("Capital Pool");
    expect(lineageEdgeLabel("source_dataset", tZh)).toBe("來源資料集");
    expect(lineageEdgeLabel("source_dataset", tEn)).toBe("Source Dataset");

    expect(
      resolveLineageNodeLabel(
        {
          id: "persona-ee7112a829d38b9135ac",
          label: "persona-ee7112a829d38b9135ac",
          type: "Persona",
          display_name: "衡岳",
          name_missing: false,
        },
        tZh,
      ),
    ).toBe("衡岳");

    expect(
      resolveLineageNodeLabel(
        {
          id: "artifact-persona-pool-a81b4fd15944698341aa-v2",
          label: "artifact-persona-pool-a81b4fd15944698341aa-v2",
          type: "Artifact",
          display_name: null,
          name_missing: true,
        },
        tZh,
      ),
    ).toBe("產出物 a81b4fd1-v2");

    expect(
      resolveLineageNodeLabel(
        {
          id: "artifact-persona-pool-a81b4fd15944698341aa-v2",
          label: "artifact-persona-pool-a81b4fd15944698341aa-v2",
          type: "Artifact",
          display_name: null,
          name_missing: true,
        },
        tEn,
      ),
    ).toBe("Artifact a81b4fd1-v2");

    expect(shortLineageNodeId("reg-strategy-spec-persona-baseline-a81b4fd15944698341aa")).toBe("baseline-a81b4fd1");
    expect(tZh("lineage.empty")).toBe("尚無血緣資料。");
    expect(tEn("lineage.empty")).toBe("No lineage available.");
    expect(tZh("lineageExplorer.unavailable")).toBe("血緣服務不可用。");
    expect(tEn("lineageExplorer.unavailable")).toBe("Lineage surface unavailable.");
  });

  it("formats persona fleet, LLM provider auth, and meeting reason codes into plain-language text with secondary code", () => {
    const fleetReason = reasonCodeDisplay("tool_record_unavailable:no_proposal_submitted", tZh);
    expect(fleetReason.text).toBe("無法取得工具執行紀錄：未提交提案");
    expect(fleetReason.code).toBe("tool_record_unavailable:no_proposal_submitted");

    const codexMountReason = reasonCodeDisplay("codex_mount_missing_credentials", tZh);
    expect(codexMountReason.text).toBe("Codex CLI 憑證掛載缺失");
    expect(codexMountReason.code).toBe("codex_mount_missing_credentials");

    const meetingRefusal = reasonCodeDisplay("insufficient_participants", tZh);
    expect(meetingRefusal.text).toBe("合格參與人數不足，無法召開會議");
    expect(meetingRefusal.code).toBe("insufficient_participants");
  });

  it("never renders nan and provides 未回報 / Not reported for missing values", () => {
    expect(isNanLike("nan")).toBe(true);
    expect(isNanLike("NaN")).toBe(true);
    expect(isNanLike(Number.NaN)).toBe(true);
    expect(statusLabel("nan", tZh)).toBe("—");
    expect(notReportedLabel(tZh)).toBe("未回報");
    expect(notReportedLabel(tEn)).toBe("Not reported");
  });

  it("detects leaked translation keys and verifies capabilities.actions.disabledReason is translated in both locales", () => {
    expect(isTranslationKeyLike("capabilities.actions.disabledReason")).toBe(true);
    expect(isTranslationKeyLike("status.completed")).toBe(true);
    expect(isTranslationKeyLike("此能力目錄為唯讀")).toBe(false);
    expect(isTranslationKeyLike("This capability registry is read-only")).toBe(false);

    const zhDisabled = tZh("capabilities.actions.disabledReason");
    const enDisabled = tEn("capabilities.actions.disabledReason");
    expect(isTranslationKeyLike(zhDisabled)).toBe(false);
    expect(isTranslationKeyLike(enDisabled)).toBe(false);
    expect(zhDisabled).toContain("唯讀");
    expect(enDisabled).toContain("read-only");
  });

  it("folds PostmortemLibrary, governanceDecisionState, and Lists status maps into the shared helper", () => {
    expect(postmortemStatusLabel("draft", tZh)).toBe(tZh("postmortem.status.draft"));
    expect(postmortemStatusLabel("published", tEn)).toBe(tEn("postmortem.status.published"));

    for (const state of GOVERNANCE_DECISION_STATES) {
      expect(governanceDecisionStateLabel(state, tZh)).toBeTruthy();
      expect(governanceDecisionStateLabel(state, tEn)).toBeTruthy();
    }
    expect(deriveGovernanceDecisionState({ status: "approved", canProceed: true })).toBe("approval");
    expect(deriveGovernanceDecisionState({ status: "review", canProceed: false, blockingReasons: ["x"] })).toBe("blocked");

    expect(rebalanceWorkflowLabel("draft", tZh)).toBe("建議");
    expect(rebalanceWorkflowLabel("deployed", tEn)).toBe("Applied");
    expect(normalizeStrategyOperationalStatus("RUNNING")).toBe("running");
    expect(strategyOperationalStatusClass("running")).toContain("text-status-success");
    expect(statusBadgeClass("resolved")).toContain("text-accent");
  });
});

describe("FE-REGISTRY-LISTS-CURRENT-FIRST-20261125 runtime status, metric reason, list scope and artifact words", () => {
  it("normalizes runtimeStatus and never invents one when the field is absent", () => {
    expect(normalizeStrategyRuntimeStatus(undefined)).toBeUndefined();
    expect(normalizeStrategyRuntimeStatus(null)).toBeUndefined();
    expect(normalizeStrategyRuntimeStatus("")).toBeUndefined();
    for (const status of STRATEGY_RUNTIME_STATUSES) {
      expect(normalizeStrategyRuntimeStatus(status.toUpperCase())).toBe(status);
      expect(tEn(`strategy.runtimeStatus.${status}`)).not.toContain("strategy.runtimeStatus");
      expect(tZh(`strategy.runtimeStatus.${status}`)).not.toContain("strategy.runtimeStatus");
    }
    // An unrecognised value is "unknown", never running.
    expect(normalizeStrategyRuntimeStatus("idle")).toBe("unknown");
    expect(strategyRuntimeStatusClass("running")).toContain("text-status-success");
    expect(strategyRuntimeStatusClass("paused_market_input")).toContain("text-status-warning");
  });

  it("turns recorded reasons into plain sentences in both locales and keeps the raw code", () => {
    expect(strategyRuntimeReasonText(null, tEn)).toBeUndefined();
    const market = strategyRuntimeReasonText("market_input_stale", tEn);
    expect(market).toEqual({ text: "Market data input stopped", code: "market_input_stale" });
    expect(strategyRuntimeReasonText("market_input_stale", tZh)?.text).toContain("行情輸入中斷");
    expect(strategyRuntimeReasonText("binding_status_failed", tEn)?.text).toBe("Binding status: failed");
    expect(strategyRuntimeReasonText("something_new", tEn)).toEqual({ text: "Recorded reason", code: "something_new" });

    expect(strategyMetricsReasonText(null, tEn)).toBeUndefined();
    expect(strategyMetricsReasonText("no_fills", tEn)).toEqual({ text: "No fills yet", code: "no_fills" });
    expect(strategyMetricsReasonText("no_fills", tZh)?.text).toBe("尚無成交");
    expect(strategyMetricsReasonText("marks_unavailable", tEn)?.text).toBe("Market prices unavailable");
    expect(strategyMetricsReasonText("source_unavailable", tEn)).toEqual({
      text: "Result could not be read now",
      code: "source_unavailable",
    });
    expect(strategyMetricsReasonText("source_unavailable", tZh)).toEqual({
      text: "目前無法讀取結果",
      code: "source_unavailable",
    });
    // FE-REGISTRY-ACCEPTANCE-WORDS-20261126 AC1: unknown metricsReason shows its code instead of "Not recorded" / "未記錄".
    expect(strategyMetricsReasonText("brand_new_reason", tEn)).toEqual({ text: "brand_new_reason", code: "brand_new_reason" });
    expect(strategyMetricsReasonText("brand_new_reason", tZh)).toEqual({ text: "brand_new_reason", code: "brand_new_reason" });
  });

  it("reads listScope / list_scope and treats anything else as unknown", () => {
    expect(normalizeRegistryListScope({ listScope: "test" })).toBe("test");
    expect(normalizeRegistryListScope({ list_scope: "Retired" })).toBe("retired");
    expect(normalizeRegistryListScope({ list_scope: "unbound" })).toBe("unbound");
    expect(normalizeRegistryListScope({ list_scope: "unknown" })).toBe("unknown");
    expect(normalizeRegistryListScope({ listScope: "zzz" })).toBe("unknown");
    expect(normalizeRegistryListScope({})).toBe("unknown");
    expect(normalizeRegistryListScope(null)).toBe("unknown");
    expect(REGISTRY_LIST_SCOPES).toContain("research");
  });

  it("gives artifact kind and source as words with the code kept for the tooltip", () => {
    expect(artifactKindText("execution_bundle", tEn)).toEqual({ text: "Execution bundle", code: "execution_bundle" });
    expect(artifactKindText("execution_bundle", tZh)?.text).toBe("執行包");
    expect(artifactKindText("factor_eval_report", tEn)?.text).toBe("Factor evaluation report");
    expect(artifactKindText("some_new_kind", tEn)).toEqual({ text: "Some new kind", code: "some_new_kind" });
    expect(artifactKindText("", tEn)).toBeUndefined();
    expect(artifactKindText(null, tEn)).toBeUndefined();
    expect(artifactSourceText("registry", tEn)).toEqual({ text: "Registry bundle", code: "registry" });
    expect(artifactSourceText("research_run_output", tZh)).toEqual({ text: "研究產出", code: "research_run_output" });
    expect(artifactSourceText("other_source", tEn)).toEqual({ text: "Other source", code: "other_source" });
    expect(artifactSourceText(undefined, tEn)).toBeUndefined();
  });

  it("has zh-TW and en-US parity for every new registry-list text and no developer wording in create texts", () => {
    const keysOf = (obj: unknown, prefix = ""): string[] =>
      obj && typeof obj === "object"
        ? Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => keysOf(v, prefix ? `${prefix}.${k}` : k))
        : [prefix];
    const pick = (locale: any) => ({
      registryLists: locale.registryLists,
      runtimeStatus: locale.strategy.runtimeStatus,
      runtimeReason: locale.strategy.runtimeReason,
      metricsReason: locale.strategy.metricsReason,
      kindLabel: locale.artifact.kindLabel,
      listColumn: locale.strategy.list.column,
      listExtras: {
        asOf: locale.strategy.list.asOf,
        personaIdsTooltip: locale.strategy.list.personaIdsTooltip,
        noPersona: locale.strategy.list.noPersona,
        draftNotice: locale.strategy.list.draftNotice,
        hiddenTestBreakdown: locale.strategy.list.hiddenTestBreakdown,
      },
    });
    expect(keysOf(pick(zhTW)).sort()).toEqual(keysOf(pick(enUS)).sort());
    const developerWording = /typed durable|BFF owner|generic CRUD|OpenClaw|SOUL|archetype field|slug/i;
    for (const locale of [enUS, zhTW] as any[]) {
      const texts = [
        locale.entityCreate.footerNote,
        locale.entityCreate.hint.mandate,
        locale.entityCreate.hint.archetype,
        locale.entityCreate.hint.alpha,
        locale.entityCreate.field.alpha,
        locale.entityCreate.error.slugFormat,
        locale.registryLists.create.paperPersona,
        locale.registryLists.create.disabledNoOwner,
      ];
      for (const text of texts) expect(text).not.toMatch(developerWording);
    }
  });

  it("FE-PERSONA-LIST-PLAIN-WORDS-20261125: maps recorded persona archetype codes to zh-TW and en-US words with code tooltip, keeps unknown codes as-is, flags sentences, and strips shared pantheon-dev- owner prefix", () => {
    expect(KNOWN_PERSONA_ARCHETYPES).toEqual(["momentum", "generalist", "agora_servant"]);
    expect(personaArchetypeText("momentum", tEn)).toEqual({
      text: "Momentum",
      tooltip: "momentum",
      code: "momentum",
      isSentence: false,
      isKnown: true,
    });
    expect(personaArchetypeText("momentum", tZh)?.text).toBe("動能");
    expect(personaArchetypeText("generalist", tEn)?.text).toBe("Generalist");
    expect(personaArchetypeText("generalist", tZh)?.text).toBe("通用");
    expect(personaArchetypeText("agora_servant", tEn)).toEqual({
      text: "Agora servant",
      tooltip: "agora_servant",
      code: "agora_servant",
      isSentence: false,
      isKnown: true,
    });
    expect(personaArchetypeText("agora_servant", tZh)?.text).toBe("交易僕人");

    // Unknown code is shown as it is (never humanized).
    expect(personaArchetypeText("mean_reversion", tEn)).toEqual({
      text: "mean_reversion",
      tooltip: "mean_reversion",
      code: "mean_reversion",
      isSentence: false,
      isKnown: false,
    });
    expect(personaArchetypeText("mean_reversion", tZh)?.text).toBe("mean_reversion");

    // Recorded Risk Officer and Red Team sentences.
    const riskSentence =
      "Independent risk reviewer. Never trades. Reviews trial admission, envelope publication and every harness patch; may veto.";
    expect(personaArchetypeText(riskSentence, tEn)).toEqual({
      text: riskSentence,
      tooltip: riskSentence,
      isSentence: true,
      isKnown: false,
    });
    expect(personaArchetypeText("", tEn)).toBeUndefined();
    expect(personaArchetypeText(null, tEn)).toBeUndefined();

    // Owner prefix stripping.
    expect(shortOwnerText("pantheon-dev-admin-test")).toEqual({
      text: "admin-test",
      full: "pantheon-dev-admin-test",
    });
    expect(shortOwnerText("pantheon-dev-operator-a")).toEqual({
      text: "operator-a",
      full: "pantheon-dev-operator-a",
    });
    expect(shortOwnerText("pantheon-dev-operator-b")).toEqual({
      text: "operator-b",
      full: "pantheon-dev-operator-b",
    });
    expect(shortOwnerText("pantheon-dev-paper-provisioner")).toEqual({
      text: "paper-provisioner",
      full: "pantheon-dev-paper-provisioner",
    });
    expect(shortOwnerText("operator-bff")).toEqual({
      text: "operator-bff",
      full: "operator-bff",
    });
    expect(shortOwnerText("")).toBeUndefined();
    expect(shortOwnerText(null)).toBeUndefined();
  });
});

describe("FE-STRATEGY-DETAIL-PLAIN-WORDS-20261125 strategy triple state, transition action labels and locale parity", () => {
  it("translates lifecycle, review and deployment values and says when a strategy runs through its persona pool instead of deployment none", () => {
    expect(strategyLifecycleLabel("approved", tZh)).toBe("已核准");
    expect(strategyLifecycleLabel("approved", tEn)).toBe("Approved");
    expect(strategyLifecycleLabel("paper", tZh)).toBe("模擬交易");
    expect(strategyLifecycleLabel("paper", tEn)).toBe("Paper trading");

    expect(strategyReviewLabel("approved", tZh)).toBe("已核准");
    expect(strategyReviewLabel("approved", tEn)).toBe("Approved");
    expect(strategyReviewLabel("none", tZh)).toBe("尚未送審");
    expect(strategyReviewLabel("none", tEn)).toBe("Not in review");

    expect(strategyDeploymentLabel("none", tZh, { runsThroughPersonaPool: true })).toBe("透過 Persona 策略池執行");
    expect(strategyDeploymentLabel("none", tEn, { runsThroughPersonaPool: true })).toBe("Runs through persona pool");
    expect(strategyDeploymentLabel("none", tZh, { runsThroughPersonaPool: false })).toBe("尚未部署");
    expect(strategyDeploymentLabel("none", tEn, { runsThroughPersonaPool: false })).toBe("Not deployed");
    expect(strategyDeploymentLabel("paper_running", tZh)).toBe("模擬交易執行中");
    expect(strategyDeploymentLabel("paper_running", tEn)).toBe("Paper trading active");
  });

  it("translates every strategy transition action into plain words without arrow text", () => {
    const actions = [
      "scaffold_spec",
      "run_replication",
      "submit_review",
      "promote_paper",
      "promote_live",
      "mark_degraded",
      "replace_strategy",
      "retire_live",
      "rollback_to_paper",
      "archive",
    ] as const;

    for (const action of actions) {
      const zh = actionLabel(action, tZh);
      const en = actionLabel(action, tEn);
      expect(zh).toBeTruthy();
      expect(en).toBeTruthy();
      expect(zh).not.toBe(action);
      expect(en).not.toBe(action);
      expect(zh).not.toContain("→");
      expect(en).not.toContain("→");
    }
  });

  it("maintains 1:1 zh-TW and en-US key parity across strategyDetail", () => {
    const keysOf = (obj: unknown, prefix = ""): string[] =>
      obj && typeof obj === "object"
        ? Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => keysOf(v, prefix ? `${prefix}.${k}` : k))
        : [prefix];
    expect(keysOf(zhTW.strategyDetail).sort()).toEqual(keysOf(enUS.strategyDetail).sort());
  });

  it("FE-REGISTRY-ACCEPTANCE-WORDS-20261126: maintains 1:1 zh-TW and en-US key parity across strategy.metricsReason, mgmt.evidence.cited, and lineageExplorer", () => {
    const keysOf = (obj: unknown, prefix = ""): string[] =>
      obj && typeof obj === "object"
        ? Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => keysOf(v, prefix ? `${prefix}.${k}` : k))
        : [prefix];
    expect(keysOf(zhTW.strategy.metricsReason).sort()).toEqual(keysOf(enUS.strategy.metricsReason).sort());
    expect(keysOf(zhTW.mgmt.evidence.cited).sort()).toEqual(keysOf(enUS.mgmt.evidence.cited).sort());
    expect(keysOf(zhTW.lineageExplorer).sort()).toEqual(keysOf(enUS.lineageExplorer).sort());
  });

  it("FE-AGORA-TRADER-PAGES-20261126: provides zh-TW and en-US labels for Agora statuses and reasons and maintains 1:1 locale parity across Agora pages", () => {
    const keysOf = (obj: unknown, prefix = ""): string[] =>
      obj && typeof obj === "object"
        ? Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => keysOf(v, prefix ? `${prefix}.${k}` : k))
        : [prefix];
    expect(keysOf(zhTW.agora).sort()).toEqual(keysOf(enUS.agora).sort());
    expect(statusLabel("empty_fresh", tZh)).toBe("最新（無訊號）");
    expect(statusLabel("available", tZh)).toBe("可用");
    expect(statusLabel("review_requested", tZh)).toBe("已請求審核");
    expect(statusLabel("support", tZh)).toBe("支持");
    expect(statusLabel("oppose", tZh)).toBe("反對");
    expect(statusLabel("conditional", tZh)).toBe("條件式");
    expect(statusLabel("approve_with_conditions", tZh)).toBe("附條件核准");
    expect(statusLabel("hold", tZh)).toBe("暫緩");
    expect(reasonCodeDisplay("no_workshop_strategies", tZh).text).toBe("你還沒有工坊策略");
    expect(reasonCodeDisplay("no_trader_meetings", tZh).text).toBe("你還沒有召開過會議");
  });

  it("FE-MGMT-MEETINGS-GATE-PANELS-20261126: provides zh-TW and en-US labels for gate panel outcomes, recommendations, and reasons and maintains 1:1 locale parity across meetingsCenter", () => {
    const keysOf = (obj: unknown, prefix = ""): string[] =>
      obj && typeof obj === "object"
        ? Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => keysOf(v, prefix ? `${prefix}.${k}` : k))
        : [prefix];
    expect(keysOf(zhTW.meetingsCenter).sort()).toEqual(keysOf(enUS.meetingsCenter).sort());
    expect(statusLabel("operator_decision", tZh)).toBe("需操作者決定");
    expect(statusLabel("operator_decision", tEn)).toBe("Operator Decision Required");
    expect(statusLabel("adopt_eligible", tZh)).toBe("可採納（審查通過）");
    expect(statusLabel("request_more_research", tZh)).toBe("建議補充研究");
    expect(statusLabel("escalate", tZh)).toBe("建議升級裁決");
    expect(statusLabel("vetoed", tZh)).toBe("已否決");
    expect(outcomeLabel("operator_decision", tZh)).toBe("需操作者決定");
    expect(outcomeLabel("adopt_eligible", tZh)).toBe("可採納（審查通過）");
    expect(reasonCodeDisplay("no_panel_transcript", tZh).text).toBe("尚未記錄審查面板對話紀錄");
    expect(reasonCodeDisplay("no_case_file_recorded", tZh).text).toBe("未記錄決策卷宗");
    expect(reasonCodeDisplay("claim_uncited", tZh).text).toBe("主張未附卷宗引用");
  });
});

describe("meetingReviewOutcomeDisplay (FE-MEETING-REVIEW-OUTCOME-LABEL-20261201)", () => {
  // Hosted GET /bff/management/meetings/<id> shapes read 2026-12-01.
  const hostedMt2 = {
    meeting_id: "mtg-c7bc36c4e4522551",
    meeting_type: "MT-2",
    status: "closed",
    outcome: "REVIEW",
    synthesis_unreadable_reason: "model_output_missing",
    operator_review: null,
    proposals: [],
  };
  const hostedMt1 = {
    meeting_id: "mtg-2c016da5651a0dc4",
    meeting_type: "MT-1",
    status: "closed",
    outcome: "REVIEW",
    operator_review: null,
  };
  const recordedDisposition = {
    status: "reviewed",
    disposition: "closed_no_proposal",
    note: "Closed after reading the transcript",
    reviewed_by: "op-reviewer-1",
    reviewed_at: "2026-11-21T14:40:00Z",
    cause: "model_output_missing",
  };

  it("recognises only the REVIEW outcome token", () => {
    expect(isMeetingReviewOutcome(hostedMt2.outcome)).toBe(true);
    expect(isMeetingReviewOutcome(" review ")).toBe(true);
    expect(isMeetingReviewOutcome("PROPOSALS_ISSUED")).toBe(false);
    expect(isMeetingReviewOutcome(null)).toBe(false);
  });

  it("reads the waiting label with the REVIEW code for hosted rows without operator_review", () => {
    for (const row of [hostedMt2, hostedMt1]) {
      const zh = meetingReviewOutcomeDisplay(row.outcome, row.operator_review, tZh);
      expect(zh).toMatchObject({
        text: "結論無法讀取，待操作員處置",
        code: "REVIEW",
        state: "awaiting_disposition",
        disposition: null,
        reviewedAt: null,
      });
      const en = meetingReviewOutcomeDisplay(row.outcome, row.operator_review, tEn);
      expect(en.text).toBe("Chair conclusion unreadable; awaiting operator disposition");
      expect(en.code).toBe("REVIEW");
      for (const text of [zh.text, en.text]) {
        expect(text).not.toMatch(/治理|轉交|送交|governance|routed/i);
      }
    }
    expect(meetingReviewOutcomeDisplay("REVIEW", null).text).toBe(
      "Chair conclusion unreadable; awaiting operator disposition",
    );
  });

  it("treats a pending operator_review as still awaiting disposition", () => {
    const pending = meetingReviewOutcomeDisplay("REVIEW", { status: "pending" }, tZh);
    expect(pending.state).toBe("awaiting_disposition");
    expect(pending.text).toBe("結論無法讀取，待操作員處置");
  });

  it("shows the recorded disposition with its time instead of the waiting label", () => {
    const zh = meetingReviewOutcomeDisplay("REVIEW", recordedDisposition, tZh);
    expect(zh).toMatchObject({
      text: "審畢無提案（2026-11-21T14:40:00Z）",
      code: "REVIEW",
      state: "disposed",
      disposition: "closed_no_proposal",
      dispositionText: "審畢無提案",
      reviewedAt: "2026-11-21T14:40:00Z",
    });
    const en = meetingReviewOutcomeDisplay("REVIEW", recordedDisposition, tEn);
    expect(en.text).toBe("Reviewed and closed with no proposal (2026-11-21T14:40:00Z)");
    const noTime = meetingReviewOutcomeDisplay("REVIEW", { ...recordedDisposition, reviewed_at: null }, tZh);
    expect(noTime.text).toBe("審畢無提案");
  });

  it("leaves the shared review labels used by other pages unchanged", () => {
    expect(reasonCodeDisplay("review", tZh).text).toBe("已轉交治理審查");
    expect(reasonCodeDisplay("review", tEn).text).toBe("Routed to governance review");
    expect(outcomeLabel("review", tZh)).toBe("已送交審查");
    expect(zhTW.meetingsCenter.reviewOutcome.awaitingDisposition).toBe("結論無法讀取，待操作員處置");
    expect(enUS.meetingsCenter.reviewOutcome.awaitingDisposition).toBe(
      "Chair conclusion unreadable; awaiting operator disposition",
    );
  });
});

it("uses plain paper instrument, side and reason labels in both languages", () => {
  expect(paperInstrumentLabel("stock_future", tZh)).toBe("股票期貨");
  expect(paperInstrumentLabel("cash_share", tEn)).toBe("Stock");
  expect(paperSideLabel("BUY", tZh)).toBe("買進");
  expect(paperSideLabel("SELL", tEn)).toBe("Sell");
  expect(paperReasonLabel("owner_read_failed:TimeoutError", tZh)).toContain("逾時");
  expect(paperReasonLabel("initial_cash_missing", tEn)).toContain("Initial cash");
  expect(paperReasonLabel("unexpected_code", tZh)).toContain("請稍後再試");
});
