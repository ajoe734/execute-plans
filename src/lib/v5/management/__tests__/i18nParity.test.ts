// 2026-05-22 Pack PM-i18n — i18n parity for Management revamp surface.
// Ensures every mgmt.* key exists in both locales with matching shape.
import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import en from "@/i18n/locales/en-US";
import zh from "@/i18n/locales/zh-TW";
import { useManagementNlContext } from "@/management/hooks/useManagementNlContext";
import {
  SUPPORTED_ATTRIBUTION_DIMENSIONS,
  UNSUPPORTED_ATTRIBUTION_DIMENSIONS,
} from "@/lib/v5/management/performanceAttribution";

function collectStringLeaves(
  obj: Record<string, unknown>,
  prefix = "",
  out: Array<[string, string]> = [],
): Array<[string, string]> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      out.push([key, v]);
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      collectStringLeaves(v as Record<string, unknown>, key, out);
    }
  }
  return out;
}

function flatten(obj: Record<string, unknown>, prefix = "", out: Set<string> = new Set()): Set<string> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) flatten(v as Record<string, unknown>, key, out);
    else out.add(key);
  }
  return out;
}

describe("Pack PM-i18n parity", () => {
  const enKeys = flatten(en as unknown as Record<string, unknown>);
  const zhKeys = flatten(zh as unknown as Record<string, unknown>);
  const enMgmt = [...enKeys].filter((k) => k.startsWith("mgmt.")).sort();
  const zhMgmt = [...zhKeys].filter((k) => k.startsWith("mgmt.")).sort();

  it("has at least 80 mgmt.* keys in en-US", () => {
    expect(enMgmt.length).toBeGreaterThanOrEqual(80);
  });

  it("mgmt.* keys are 1:1 between en-US and zh-TW", () => {
    expect(zhMgmt).toEqual(enMgmt);
  });

  it("dictionaries are globally symmetric", () => {
    const onlyEn = [...enKeys].filter((k) => !zhKeys.has(k));
    const onlyZh = [...zhKeys].filter((k) => !enKeys.has(k));
    expect(onlyEn).toEqual([]);
    expect(onlyZh).toEqual([]);
  });

  it("19 previously-missing keys are present in both locales", () => {
    const needed = [
      "approval.quorum.label",
      "capitalPool.mandate.autoActions",
      "capitalPool.mandate.breachCadence",
      "confirm.cooldown.remaining",
      "confirm.cooldown.title",
      "confirm.memoIncidentRef",
      "confirm.memoTooLong",
      "confirm.memoTooShort",
      "confirm.twoMan.distinctFamily",
      "confirm.twoMan.distinctUser",
      "confirm.twoMan.title",
      "incident.viewRollbackSaga",
      "settings.tab.breakglass",
      "v5.loops.research.emptyDesc",
      "v5.loops.research.emptyTitle",
      "v5.loops.research.reviewPending",
      "v5.loops.research.runs",
      "v5.loops.research.runsHint",
      "v5.loops.research.subtitle",
    ];
    for (const k of needed) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
  });

  it("includes portfolio book loading, refresh, and error keys in both locales", () => {
    const portfolioStateKeys = [
      "mgmt.portfolio.loading",
      "mgmt.portfolio.loadingTitle",
      "mgmt.portfolio.loadingBody",
      "mgmt.portfolio.refresh",
      "mgmt.portfolio.refreshing",
      "mgmt.portfolio.refreshingNotice",
      "mgmt.portfolio.loadErrorBody",
      "mgmt.portfolio.retry",
      "mgmt.portfolio.avgEntry",
      "mgmt.portfolio.lastClose",
      "mgmt.portfolio.markAsOfFmt",
      "mgmt.portfolio.realizedPnlFmt",
      "mgmt.portfolio.instrumentKind",
      "mgmt.portfolio.instrumentKindCashShare",
      "mgmt.portfolio.instrumentKindStockFuture",
      "mgmt.portfolio.contractMonth",
      "mgmt.portfolio.multiplier",
      "mgmt.portfolio.marginReserved",
      "mgmt.portfolio.reasonCode",
      "mgmt.portfolio.shortPosition",
      "mgmt.portfolio.markStale",
      "mgmt.portfolio.markStaleWithDateFmt",
      "mgmt.portfolio.markUnavailable",
      "mgmt.portfolio.noAverageCost",
      "mgmt.portfolio.staleTelemetry",
      "mgmt.portfolio.noReportedSourceIssue",
    ];
    for (const k of portfolioStateKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
    expect(en.mgmt.portfolio.instrumentKind).toBe("Instrument kind");
    expect(zh.mgmt.portfolio.instrumentKind).toBe("商品種類");
    expect(en.mgmt.portfolio.instrumentKindCashShare).toBe("Cash share");
    expect(zh.mgmt.portfolio.instrumentKindCashShare).toBe("現股");
    expect(en.mgmt.portfolio.instrumentKindStockFuture).toBe("Stock future");
    expect(zh.mgmt.portfolio.instrumentKindStockFuture).toBe("股票期貨");
    expect(en.mgmt.portfolio.contractMonth).toBe("Contract month");
    expect(zh.mgmt.portfolio.contractMonth).toBe("契約月");
    expect(en.mgmt.portfolio.multiplier).toBe("Multiplier");
    expect(zh.mgmt.portfolio.multiplier).toBe("乘數");
    expect(en.mgmt.portfolio.marginReserved).toBe("Margin reserved");
    expect(zh.mgmt.portfolio.marginReserved).toBe("保留保證金");
    expect(en.mgmt.portfolio.reasonCode).toBe("Order expression");
    expect(zh.mgmt.portfolio.reasonCode).toBe("下單方式");
  });

  it("includes BFF-supported attribution dimension labels and excludes unsupported 422 dimensions in both locales", () => {
    expect(enKeys.has("mgmt.attribution.unsupportedDimensionNoticeFmt")).toBe(true);
    expect(zhKeys.has("mgmt.attribution.unsupportedDimensionNoticeFmt")).toBe(true);

    for (const d of [...SUPPORTED_ATTRIBUTION_DIMENSIONS, "pool", "asset", "instrument", "regime"]) {
      const k = `mgmt.attribution.dimensions.${d}`;
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }

    for (const unsupported of UNSUPPORTED_ATTRIBUTION_DIMENSIONS) {
      const k = `mgmt.attribution.dimensions.${unsupported}`;
      expect(enKeys.has(k), `en should not include unsupported ${k}`).toBe(false);
      expect(zhKeys.has(k), `zh should not include unsupported ${k}`).toBe(false);
    }
  });

  it("includes evolution journal history, auto_proposal_counts, evidence_class, and degraded keys in both locales", () => {
    const evolutionJournalKeys = [
      "mgmt.evolution.viewHistory",
      "mgmt.evolution.viewAutoProposals",
      "mgmt.evolution.viewAll",
      "mgmt.evolution.showAutoProposals",
      "mgmt.evolution.showHistory",
      "mgmt.evolution.autoProposalsSummaryFmt",
      "mgmt.evolution.autoProposalsTotal",
      "mgmt.evolution.incidentFollowup",
      "mgmt.evolution.incidentSeverity",
      "mgmt.evolution.postmortemDraft",
      "mgmt.evolution.filteredSummaryFmt",
      "mgmt.evolution.summaryDecisions",
      "mgmt.evolution.summaryMutationReviews",
      "mgmt.evolution.summaryPostmortems",
      "mgmt.evolution.summaryRollbacks",
      "mgmt.evolution.summaryFreezeOrders",
      "mgmt.evolution.emptyHistoryTitle",
      "mgmt.evolution.emptyHistoryWithProposalsFmt",
      "mgmt.evolution.emptyAutoProposals",
      "mgmt.evolution.evidenceClass",
      "mgmt.evolution.evidenceClasses.threshold_signal",
      "mgmt.evolution.evidenceClasses.incident_followup",
      "mgmt.evolution.evidenceClasses.incident_severity",
      "mgmt.evolution.evidenceClasses.unclassified",
      "mgmt.evolution.degradedTitle",
      "mgmt.evolution.degradedBody",
      "mgmt.evolution.retry",
      "mgmt.evolution.pager.rangeFmt",
      "mgmt.evolution.pager.pageFmt",
      "mgmt.evolution.pager.previous",
      "mgmt.evolution.pager.next",
    ];
    for (const k of evolutionJournalKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
    expect(en.mgmt.evolution.viewHistory).toBe("Evolution history");
    expect(en.mgmt.evolution.showHistory).toBe("Back to evolution history");
    expect(en.mgmt.evolution.emptyHistoryTitle).toBe("No evolution has been executed yet");
    expect(zh.mgmt.evolution.viewHistory).toBe("演化歷史");
    expect(zh.mgmt.evolution.showHistory).toBe("返回演化歷史");
    expect(zh.mgmt.evolution.emptyHistoryTitle).toBe("目前尚無已執行的演化歷史");
  });

  it("includes Alpha Factory replication card, empty-state, and unavailable keys in both locales and removes legacy replicated note", () => {
    const alphaFactoryKeys = [
      "alphaFactory.subtitle",
      "alphaFactory.col.discovered",
      "alphaFactory.col.scaffolded",
      "alphaFactory.col.replicated",
      "alphaFactory.replicatedCaption",
      "alphaFactory.source.surface",
      "alphaFactory.empty.noCandidateSource",
      "alphaFactory.unavailable.title",
      "alphaFactory.unavailable.description",
      "alphaFactory.card.strategyId",
      "alphaFactory.card.approver",
      "alphaFactory.card.approvedAt",
      "alphaFactory.card.queueStatus",
      "alphaFactory.card.attemptCount",
      "alphaFactory.card.replayCount",
      "alphaFactory.card.lastReplayedAt",
      "alphaFactory.card.lastRevalidationAt",
      "alphaFactory.card.experimentRunCount",
      "alphaFactory.card.lastError",
      "alphaFactory.card.retired",
      "alphaFactory.card.authorityTask",
      "alphaFactory.card.openStrategy",
      "alphaFactory.card.openExperiment",
      "alphaFactory.card.notReported",
    ];
    for (const k of alphaFactoryKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
    expect(enKeys.has("alphaFactory.replicated.note")).toBe(false);
    expect(zhKeys.has("alphaFactory.replicated.note")).toBe(false);
    expect(en.alphaFactory.col.replicated).toBe("Admission checks passed");
    expect(zh.alphaFactory.col.replicated).toBe("已通過准入檢查");
    expect(zh.alphaFactory.subtitle).not.toContain("Scaffolded");
    expect(en.alphaFactory.card.experimentRunCount).toBe("Check runs");
    expect(zh.alphaFactory.card.experimentRunCount).toBe("檢查執行次數");
    expect(en.alphaFactory.card.attemptCount).toBe("Failures since last replay");
    expect(zh.alphaFactory.card.attemptCount).toBe("本輪失敗次數");
    expect(en.alphaFactory.card.replayCount).toBe("Replays");
    expect(zh.alphaFactory.card.replayCount).toBe("重新排入次數");
    expect(en.alphaFactory.card.lastError).toBe("Last failure reason");
    expect(zh.alphaFactory.card.lastError).toBe("最後失敗原因");
    expect(en.alphaFactory.card.retired).toBe("Retired");
    expect(zh.alphaFactory.card.retired).toBe("已退役");
  });

  it("includes all evolution program qualification, list column, origin, human review, governance gate, and runs keys in both locales", () => {
    const evolutionProgramReviewKeys = [
      "lifecycle.evolution.stopped",
      "evolution.waitingForHumanReview",
      "evolution.columns.name",
      "evolution.columns.status",
      "evolution.columns.origin",
      "evolution.columns.sourceDecisionCount",
      "evolution.columns.runCount",
      "evolution.columns.updatedAt",
      "evolution.origin.label",
      "evolution.origin.automatic",
      "evolution.origin.manual",
      "evolution.qualification.summaryTitle",
      "evolution.qualification.detailTitle",
      "evolution.qualification.policyVersion",
      "evolution.qualification.evaluatedAt",
      "evolution.qualification.evaluated",
      "evolution.qualification.qualified",
      "evolution.qualification.drafted",
      "evolution.qualification.failingByCriterion",
      "evolution.qualification.zeroProgramsTitle",
      "evolution.qualification.zeroProgramsQualifiedZero",
      "evolution.qualification.zeroProgramsNoSweep",
      "evolution.qualification.zeroProgramsWithQualified",
      "evolution.qualification.criterion",
      "evolution.qualification.observed",
      "evolution.qualification.threshold",
      "evolution.qualification.result",
      "evolution.qualification.reason",
      "evolution.qualification.results.passed",
      "evolution.qualification.results.failed",
      "evolution.qualification.results.not_evaluated",
      "evolution.qualification.criteria.real_threshold_signal",
      "evolution.qualification.criteria.real_target",
      "evolution.qualification.criteria.persistent_breach",
      "evolution.qualification.criteria.fresh_evidence",
      "evolution.qualification.criteria.executable_action",
      "evolution.qualification.criteria.no_open_duplicate",
      "evolution.sourceDecisions.title",
      "evolution.sourceDecisions.empty",
      "evolution.sourceDecisions.openInJournal",
      "evolution.review.title",
      "evolution.review.submitForReview",
      "evolution.review.approve",
      "evolution.review.reject",
      "evolution.review.boundApproval",
      "evolution.review.approvalState",
      "evolution.review.noBoundApproval",
      "evolution.review.approveBlockedUntilGovernanceApproved",
      "evolution.review.approveBlockedNoApproval",
      "evolution.review.openApprovalsQueue",
      "evolution.review.openApprovalDetail",
      "evolution.review.rejectReasonLabel",
      "evolution.review.rejectReasonPlaceholder",
      "evolution.review.rejectReasonRequired",
      "evolution.review.rejectedBanner",
      "evolution.review.noAllowedActions",
      "evolution.runs.panelTitle",
      "evolution.runs.empty",
      "evolution.runs.manualNoSourceDecisions",
      "evolution.runs.runId",
      "evolution.runs.decisionId",
      "evolution.runs.status",
      "evolution.runs.downstreamStatus",
      "evolution.runs.detail",
      "evolution.runs.linkedAt",
      "evolution.runs.failedBadge",
    ];
    for (const k of evolutionProgramReviewKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
  });

  it("includes Trading Pulse retired runtime exclusion key in both locales", () => {
    expect(enKeys.has("mgmt.pulse.retiredExcludedFmt")).toBe(true);
    expect(zhKeys.has("mgmt.pulse.retiredExcludedFmt")).toBe(true);
    expect(enKeys.has("mgmt.pulse.notRequired")).toBe(true);
    expect(zhKeys.has("mgmt.pulse.notRequired")).toBe(true);
    expect(enKeys.has("mgmt.pulse.sharpeBuildingBadge")).toBe(true);
    expect(zhKeys.has("mgmt.pulse.sharpeBuildingBadge")).toBe(true);
    expect(enKeys.has("mgmt.pulse.sharpeBuildingHistory")).toBe(true);
    expect(zhKeys.has("mgmt.pulse.sharpeBuildingHistory")).toBe(true);
    expect(enKeys.has("mgmt.pulse.sharpeShortSampleCaption")).toBe(true);
    expect(zhKeys.has("mgmt.pulse.sharpeShortSampleCaption")).toBe(true);
  });

  it("includes alerts page empty and unavailable keys in both locales", () => {
    expect(enKeys.has("page.alertsEmpty")).toBe(true);
    expect(zhKeys.has("page.alertsEmpty")).toBe(true);
    expect(enKeys.has("page.alertsUnavailable")).toBe(true);
    expect(zhKeys.has("page.alertsUnavailable")).toBe(true);
    expect(en.page.alertsEmpty).toBe("No active alerts.");
    expect(zh.page.alertsEmpty).toBe("目前沒有警報。");
    expect(en.page.alertsUnavailable).toBe("Alerts are temporarily unavailable.");
    expect(zh.page.alertsUnavailable).toBe("暫時無法取得警報資料。");
  });

  it("includes strategy operational view, rule, and read-only parameter keys in both locales", () => {
    const strategyKeys = [
      "strategy.params.readOnlyHint",
      "strategy.params.adjustableSection",
      "strategy.params.immutableSection",
      "strategy.params.currentValue",
      "strategy.params.allowedRange",
      "strategy.params.step",
      "strategy.params.fixed",
      "strategy.operationalStatus.running",
      "strategy.operationalStatus.idle",
      "strategy.operationalStatus.retired",
      "strategy.operationalStatus.unbound",
      "strategy.operationalStatus.unknown",
      "strategy.list.column.operationalStatus",
      "strategy.list.column.symbols",
      "strategy.list.hiddenDraftsAndRetiredPersonasWithCounts",
      "strategy.list.hiddenRetiredPersonasWithCount",
      "strategyDetail.specTitleField",
      "strategyDetail.objective",
      "strategyDetail.operationalStatusLabel",
      "strategyDetail.boundPersonasLabel",
      "strategyDetail.personaStateMissing",
      "strategyDetail.rulesSectionTitle",
      "strategyDetail.rulesUnavailable",
      "strategyDetail.rulesEmpty",
      "strategyDetail.ruleRole.trading",
      "strategyDetail.ruleRole.rollback_baseline",
    ];
    for (const k of strategyKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
  });

  it("includes risk center archived capital pool exclusion keys in both locales", () => {
    const riskCenterKeys = [
      "riskCenter.draftsExcluded",
      "riskCenter.archivedPoolsExcluded",
      "riskCenter.archivedPoolsExcludedWithCount",
    ];
    for (const k of riskCenterKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
  });

  it("includes capabilities.actions.disabledReason, common.notReported, inbox summary toggle, and enumLabels keys in both locales", () => {
    const labelKeys = [
      "capabilities.actions.disabledReason",
      "common.notReported",
      "mgmt.inbox.expandSummary",
      "mgmt.inbox.collapseSummary",
      "status.resolved",
      "status.completed",
      "status.executed",
      "status.canceled",
      "status.refused",
      "status.convened",
      "enumLabels.reasons.tool_record_unavailable__no_proposal_submitted",
      "enumLabels.reasons.insufficient_participants",
      "enumLabels.reasons.codex_mount_missing_credentials",
      "enumLabels.reasons.claude_mount_missing_credentials",
      "enumLabels.reasons.answer_probe_not_run",
      "enumLabels.lineageEdges.source_strategy_spec",
      "enumLabels.lineageEdges.source_run",
      "enumLabels.lineageEdges.capital_pool",
    ];
    for (const k of labelKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
    expect(zh.status.resolved).toBe("已解決");
    expect(en.status.resolved).toBe("Resolved");
  });

  it("includes data source surface status, reason, legacy_projection, and notReported keys in both locales", () => {
    const dataSourceSurfaceKeys = [
      "mgmt.dataSources.notReported",
      "mgmt.dataSources.degradedBannerTitle",
      "mgmt.dataSources.degradedBannerDesc",
      "mgmt.dataSources.degradedLegacyBannerTitle",
      "mgmt.dataSources.degradedLegacyBannerDesc",
      "mgmt.dataSources.surfaceStateFmt",
      "mgmt.dataSources.surfaceReasonFmt",
      "mgmt.dataSources.surfaceSourceFmt",
      "mgmt.dataSources.legacyProjectionBadge",
      "mgmt.dataSources.legacyProjectionSource",
      "mgmt.dataSources.reasons.empty_v2_store_legacy_projection",
      "mgmt.dataSources.reasons.source_ingest_registry_unavailable",
      "mgmt.dataSources.reasons.source_ingest_registry_empty",
      "mgmt.dataSources.reasons.management_data_sources_unavailable",
      "enumLabels.reasons.read_timeout",
      "status.unavailable",
      "status.degraded",
    ];
    for (const k of dataSourceSurfaceKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
    expect(zh.mgmt.dataSources.notReported).toBe("未回報");
    expect(zh.mgmt.dataSources.degradedBannerTitle).toBe("資料源表面降級");
    expect(en.mgmt.dataSources.degradedBannerTitle).toBe("Data Source Surface Degraded");
    expect(zh.enumLabels.reasons.read_timeout).toBe("上游讀取逾時");
    expect(en.enumLabels.reasons.read_timeout).toBe("Upstream read timed out");
  });

  it("includes readable persona intent audit keys and withhold reason translations in both locales", () => {
    const personaIntentKeys = [
      "mgmt.personaIntent.title",
      "mgmt.personaIntent.subtitle",
      "mgmt.personaIntent.purposeTitle",
      "mgmt.personaIntent.purposeBody",
      "mgmt.personaIntent.purposeQuestionLabel",
      "mgmt.personaIntent.purposeQuestionIntent",
      "mgmt.personaIntent.purposeProtectionLabel",
      "mgmt.personaIntent.purposeQuestionProtection",
      "mgmt.personaIntent.purposeFollowupLabel",
      "mgmt.personaIntent.purposeQuestionFollowup",
      "mgmt.personaIntent.kindFilterLabel",
      "mgmt.personaIntent.kinds.trade_intent",
      "mgmt.personaIntent.kinds.consultation",
      "mgmt.personaIntent.kinds.meeting",
      "mgmt.personaIntent.kinds.trainer",
      "mgmt.personaIntent.kinds.all",
      "mgmt.personaIntent.kindBadges.trade_intent",
      "mgmt.personaIntent.kindBadges.consultation",
      "mgmt.personaIntent.kindBadges.meeting",
      "mgmt.personaIntent.kindBadges.trainer",
      "mgmt.personaIntent.topicLabel",
      "mgmt.personaIntent.proposedActionLabel",
      "mgmt.personaIntent.outcomeLabel",
      "mgmt.personaIntent.toolsUsedLabel",
      "mgmt.personaIntent.consultedPersonasLabel",
      "mgmt.personaIntent.withheldFieldsLabel",
      "mgmt.personaIntent.withheldFieldsMap.private_memory",
      "mgmt.personaIntent.withheldFieldsMap.persona_interpretation",
      "mgmt.personaIntent.withheldFieldsMap.raw_control_diff",
      "enumLabels.reasons.private_memory_withheld",
      "enumLabels.reasons.private_interpretation_withheld",
      "enumLabels.reasons.raw_control_diff_withheld",
      "enumLabels.outcomes.approved_for_paper_execution",
      "enumLabels.outcomes.submit_reweight_proposal",
      "enumLabels.outcomes.propose_harness_patch",
    ];
    for (const k of personaIntentKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
    expect(enKeys.has("mgmt.personaIntent.normalizedFieldsLabel")).toBe(false);
    expect(zhKeys.has("mgmt.personaIntent.normalizedFieldsLabel")).toBe(false);
    expect(enKeys.has("mgmt.personaIntent.backendStateLabel")).toBe(false);
    expect(zhKeys.has("mgmt.personaIntent.backendStateLabel")).toBe(false);
    expect(enKeys.has("mgmt.personaIntent.rawRecordLabel")).toBe(false);
    expect(zhKeys.has("mgmt.personaIntent.rawRecordLabel")).toBe(false);
  });

  it("includes display name missing, localized incident summary and timeline, and test-persona strategy filter keys in both locales (FE-MGMT-DISPLAY-NAMES-AND-SUMMARIES-20261120)", () => {
    const newKeys = [
      "common.nameMissing",
      "common.copyId",
      "strategy.list.hiddenTestPersonaStrategiesWithCount",
      "strategy.list.hiddenTestPersonaStrategiesNoCount",
      "strategy.list.showingTestPersonaStrategies",
      "strategy.list.showTestPersonaStrategiesWithCount",
      "strategy.list.showTestPersonaStrategiesNoCount",
      "strategy.list.hideTestPersonaStrategies",
      "incident.evidenceTimeline",
      "incident.humanSummary.drift_threshold_breach",
      "incident.humanSummary.drift_detected",
      "incident.humanSummary.threshold_breach",
      "incident.humanSummary.infrastructure_degradation",
      "incident.humanSummary.agent_finding",
      "incident.humanSummary.deployment",
      "incident.humanSummary.generic",
      "incident.humanSummary.deltaFmt",
      "incident.humanSummary.occurrencesManyWithLatestFmt",
      "incident.humanSummary.occurrencesManyFmt",
      "incident.humanSummary.occurrencesSingleFmt",
      "incident.humanSummary.occurrencesCountOnlyFmt",
      "incident.timelineSummary.drift_occurrence",
      "incident.timelineSummary.agent_finding_occurrence",
      "incident.timelineSummary.infrastructure_occurrence",
      "incident.timelineSummary.occurrence",
      "incident.timelineSummary.resolved",
      "mgmt.attribution.hiddenTestPersonaStrategiesFmt",
      "mgmt.attribution.hiddenTestPersonaStrategiesOnlyFmt",
      "mgmt.attribution.showingTestPersonasNotice",
      "mgmt.attribution.showTestPersonasFmt",
      "mgmt.attribution.showTestPersonas",
      "mgmt.attribution.hideTestPersonas",
    ];
    for (const k of newKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
    expect(en.common.nameMissing).toBe("Name missing");
    expect(zh.common.nameMissing).toBe("名稱未登記");
    expect(en.incident.evidenceTimeline).toBe("Evidence timeline");
    expect(zh.incident.evidenceTimeline).toBe("證據時間軸");
  });

  it("contains zero user-visible Pathreon typos in both locales and useManagementNlContext (FE-MGMT-BRAND-STRATEGIES-DEAD-BTNS-20261226)", () => {
    const enHits = collectStringLeaves(en as unknown as Record<string, unknown>).filter(([, value]) =>
      /pathreon/i.test(value),
    );
    const zhHits = collectStringLeaves(zh as unknown as Record<string, unknown>).filter(([, value]) =>
      /pathreon/i.test(value),
    );
    expect(enHits).toEqual([]);
    expect(zhHits).toEqual([]);

    expect(en.nav.oneRingCockpit).toBe("Pantheon Management Cockpit");
    expect(en.nav.pathreonManagement).toBe("Pantheon Management");
    expect(en.mgmt.cockpit.title).toBe("Pantheon Management Cockpit");
    expect(zh.mgmt.cockpit.title).toBe("Pantheon Management 駕駛艙");
    expect(en.mgmt.nl.drawerInputAria).toBe("Ask Pantheon Management");
    expect(zh.mgmt.nl.drawerInputAria).toBe("詢問 Pantheon Management");

    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, { initialEntries: ["/management/cockpit"] }, children);
    const { result } = renderHook(() => useManagementNlContext(), { wrapper });
    expect(result.current.pageLabel).toBe("Pantheon Management Cockpit");
    expect(result.current.pageLabel).not.toMatch(/pathreon/i);
  });

  it("includes non-retired strategy All label, EP5 export reason, governance error keys, and lineage candidate error keys in both locales", () => {
    const newKeys = [
      "strategy.list.filter.allNonRetired",
      "mgmt.readiness.exportUnavailableReason",
      "governance.policies.loadErrorTitle",
      "governance.policies.loadErrorBody",
      "governance.consult.loadErrorTitle",
      "governance.consult.loadErrorBody",
      "governance.consult.personasLoadError",
      "governance.permissions.loadErrorTitle",
      "governance.permissions.loadErrorBody",
      "lineageExplorer.candidatesLoadError",
      "lineageExplorer.candidatesSourceStrategies",
      "lineageExplorer.candidatesSourcePersonas",
    ];
    for (const k of newKeys) {
      expect(enKeys.has(k), `en missing ${k}`).toBe(true);
      expect(zhKeys.has(k), `zh missing ${k}`).toBe(true);
    }
    expect(en.strategy.list.filter.allNonRetired).toBe("All (excl. retired)");
    expect(zh.strategy.list.filter.allNonRetired).toBe("全部（不含已退役）");
  });
});
