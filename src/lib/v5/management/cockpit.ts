// 2026-05-20 PM-3 — Pathreon Management Cockpit view-model.
// Pure composition; no React, no env reads. Replaces ad-hoc card data in
// src/management/pages/oversight/_core.tsx::OneRingCockpitPage.

import { reasonCodeDisplay, type TranslateFn } from "@/lib/enumLabels";
import type { ManagementAnomaly } from "./anomaly";
import { sortAnomaliesBySeverity } from "./anomaly";
import { buildLinkSet, type ManagementLinkSet } from "./links";

export type AutonomyState = "manual" | "guarded" | "supervised" | "autonomous";
export type OodaPhase = "Observe" | "Orient" | "Decide" | "Act" | "Learn";

export interface SystemStateField {
  key: string;
  label: string;
  value: string | number;
  tone?: "ok" | "warn" | "bad";
  href?: string;
}

export interface SystemStateStripModel {
  fields: SystemStateField[];
}

export interface LoopFlowNode {
  id: string;
  label: string;
  loop: "research" | "execution" | "optimization";
  severity: "ok" | "warn" | "bad";
  href?: string;
}

export interface LoopFlowEdge {
  from: string;
  to: string;
  severity: "ok" | "warn" | "bad";
}

export interface LoopFlowMapModel {
  nodes: LoopFlowNode[];
  edges: LoopFlowEdge[];
}

export interface PersonaOodaCell {
  personaId: string;
  phase: OodaPhase;
  state: "idle" | "active" | "blocked" | "alerting";
  href: string | null;
}

export interface PersonaOodaMatrixModel {
  personas: string[];
  phases: readonly OodaPhase[];
  cells: PersonaOodaCell[];
}

export const OODA_PHASES: readonly OodaPhase[] =
  ["Observe", "Orient", "Decide", "Act", "Learn"] as const;

export interface CockpitModel {
  strip: SystemStateStripModel;
  loopFlow: LoopFlowMapModel;
  matrix: PersonaOodaMatrixModel;
  anomalies: ManagementAnomaly[];
}

export interface CockpitSeed {
  autonomy: AutonomyState;
  humanPending: number;
  criticalFindings: number;
  personaOwners: number;
  personas: { id: string; phase: OodaPhase; state: PersonaOodaCell["state"] }[];
  brokerReady: boolean;
  capitalBound: boolean;
  strictPublishOk: boolean;
  bffHaOk: boolean;
  anomalies: ManagementAnomaly[];
}

/** Pure composer — UI just renders the result. */
export function composeCockpit(seed: CockpitSeed): CockpitModel {
  const strip: SystemStateStripModel = {
    fields: [
      { key: "autonomy", label: "Autonomy", value: seed.autonomy, tone: seed.autonomy === "manual" ? "warn" : "ok", href: "/management/governance-decisions?tab=policy" },
      { key: "humanPending", label: "Human pending", value: seed.humanPending, tone: seed.humanPending > 0 ? "warn" : "ok", href: "/management/human-inbox" },
      { key: "owners", label: "Persona owners", value: seed.personaOwners, href: "/management/personas" },
      { key: "personas", label: "Personas", value: seed.personas.length, href: "/management/persona-fleet" },
      { key: "broker", label: "Broker live", value: seed.brokerReady ? "ready" : "blocked", tone: seed.brokerReady ? "ok" : "bad", href: "/management/readiness/broker-live" },
      { key: "capital", label: "Capital bound", value: seed.capitalBound ? "ready" : "blocked", tone: seed.capitalBound ? "ok" : "bad", href: "/management/governance-decisions?tab=capital" },
      { key: "strict", label: "Strict publish", value: seed.strictPublishOk ? "ok" : "blocked", tone: seed.strictPublishOk ? "ok" : "bad", href: "/management/readiness/strict-publish" },
      { key: "bffHa", label: "BFF HA", value: seed.bffHaOk ? "ok" : "degraded", tone: seed.bffHaOk ? "ok" : "warn", href: "/management/readiness/bff-ha" },
    ],
  };

  const loopFlow: LoopFlowMapModel = {
    nodes: [
      { id: "r-observe", label: "Research · Observe", loop: "research", severity: "ok", href: "/management/loops/research" },
      { id: "r-orient",  label: "Research · Orient",  loop: "research", severity: "ok", href: "/management/loops/research" },
      { id: "r-decide",  label: "Research · Decide",  loop: "research", severity: seed.humanPending > 0 ? "warn" : "ok", href: "/management/loops/research" },
      { id: "e-act",     label: "Execution · Act",    loop: "execution", severity: seed.criticalFindings > 0 ? "bad" : "ok", href: "/management/loops/execution" },
      { id: "e-learn",   label: "Execution · Learn",  loop: "execution", severity: "ok", href: "/management/loops/execution" },
      { id: "o-observe", label: "Optimization · Observe", loop: "optimization", severity: "ok", href: "/management/loops/optimization" },
      { id: "o-orient",  label: "Optimization · Orient",  loop: "optimization", severity: "ok", href: "/management/loops/optimization" },
      { id: "o-decide",  label: "Optimization · Decide",  loop: "optimization", severity: "ok", href: "/management/loops/optimization" },
      { id: "o-act",     label: "Optimization · Act",     loop: "optimization", severity: "ok", href: "/management/loops/optimization" },
      { id: "o-learn",   label: "Optimization · Learn",   loop: "optimization", severity: "ok", href: "/management/loops/optimization" },
    ],
    edges: [
      { from: "r-observe", to: "r-orient", severity: "ok" },
      { from: "r-orient",  to: "r-decide", severity: "ok" },
      { from: "r-decide",  to: "e-act",    severity: seed.humanPending > 0 ? "warn" : "ok" },
      { from: "e-act",     to: "e-learn",  severity: seed.criticalFindings > 0 ? "bad" : "ok" },
      { from: "e-learn",   to: "o-observe", severity: "ok" },
      { from: "o-observe", to: "o-orient",  severity: "ok" },
      { from: "o-orient",  to: "o-decide",  severity: "ok" },
      { from: "o-decide",  to: "o-act",     severity: "ok" },
      { from: "o-act",     to: "o-learn",   severity: "ok" },
      { from: "o-learn",   to: "r-observe", severity: "ok" },
    ],
  };

  const personaIds = Array.from(new Set(seed.personas.map((p) => p.id)));
  const cells: PersonaOodaCell[] = [];
  for (const pid of personaIds) {
    for (const phase of OODA_PHASES) {
      const hit = seed.personas.find((p) => p.id === pid && p.phase === phase);
      cells.push({
        personaId: pid,
        phase,
        state: hit ? hit.state : "idle",
        href: hit ? `/management/personas/${encodeURIComponent(pid)}` : null,
      });
    }
  }

  return {
    strip,
    loopFlow,
    matrix: { personas: personaIds, phases: OODA_PHASES, cells },
    anomalies: sortAnomaliesBySeverity(seed.anomalies).slice(0, 8),
  };
}

/** Convenience: a stable seed for Phase 1 mocks. */
export function defaultCockpitSeed(): CockpitSeed {
  const link = (kind: Parameters<typeof buildLinkSet>[0]["primary"]["kind"], id?: string): ManagementLinkSet =>
    buildLinkSet({ primary: { kind, id } });
  return {
    autonomy: "guarded",
    humanPending: 3,
    criticalFindings: 1,
    personaOwners: 4,
    personas: [
      { id: "alpha-trader", phase: "Decide", state: "blocked" },
      { id: "risk-guard", phase: "Observe", state: "active" },
      { id: "fx-scout", phase: "Orient", state: "active" },
      { id: "capital-steward", phase: "Act", state: "alerting" },
    ],
    brokerReady: true,
    capitalBound: false,
    strictPublishOk: true,
    bffHaOk: true,
    anomalies: [
      {
        id: "anom-001", severity: "critical", domain: "trading",
        title: "Beta drift on momentum sleeve",
        why: "Live beta 1.42 vs sanctioned 1.10 for 18m",
        recommendedAction: "Reduce sleeve or open intervention",
        detectedAt: "2026-05-20T09:30:00Z",
        subjectId: "alpha-trader",
        links: link("persona", "alpha-trader"),
      },
      {
        id: "anom-002", severity: "high", domain: "capital_pool",
        title: "Capital pool unbound",
        why: "Pool cp-eu-mid-cap lost broker binding",
        recommendedAction: "Re-bind broker in Capital Binding Live",
        detectedAt: "2026-05-20T08:10:00Z",
        subjectId: "cp-eu-mid-cap",
        links: link("capital_pool_live"),
      },
      {
        id: "anom-003", severity: "medium", domain: "evolution",
        title: "Mutation degraded vs champion",
        why: "ev-103 underperforms champion baseline 11%",
        recommendedAction: "Roll back or extend paper window",
        detectedAt: "2026-05-19T22:00:00Z",
        subjectId: "ev-103",
        links: link("evolution"),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// FE-COCKPIT-TRADING-OVERVIEW-20261201 — view-model types bound to the
// BFF-COCKPIT-TRADING-OVERVIEW-20261201 response fields. Pure data; the page
// does no ranking math and never invents a value the backend marked unavailable.
// ---------------------------------------------------------------------------

export type CockpitCycleStatus = "completed" | "running" | "failed" | "unobserved" | "unavailable";

export interface CockpitTodayItem {
  personaId: string;
  personaName: string | null;
  runtimeStatus: string | null;
  symbol: string | null;
  cycle: { status: CockpitCycleStatus; updatedAt: string | null; failureReason: string | null };
  decision: {
    action: string | null;
    quantity: number | null;
    status: string | null;
    reason: string | null;
    occurredAt: string | null;
    symbol: string | null;
    journeyId: string | null;
  };
}

export interface CockpitAttentionItem {
  id: string;
  category: string;
  severity: string;
  personaName: string | null;
  component: string | null;
  openedAt: string | null;
  stale: boolean;
  staleReason: string | null;
  href: string | null;
}

export interface CockpitSystemHealth {
  status: string;
  running: number | null;
  total: number | null;
  paused: number | null;
  sessionState: string | null;
  activeAttention: number | null;
  staleAttention: number | null;
}

/** Overview sections that each carry their own built_at on meta.surfaces. */
export type CockpitSectionName = "trading_pulse" | "today" | "attention" | "capital_snapshot";

interface CockpitMember {
  personaId: string;
  personaName: string | null;
  reason: string;
}

export interface CockpitDegradation {
  reasons: {
    field: string;
    reason: string;
    members: CockpitMember[];
  }[];
  contributors: { surface: string; status: string; reason: string; members?: CockpitMember[] }[];
}

export interface CockpitSectionMeta {
  builtAt: string | null;
  refreshError: { at: string | null; reason: string } | null;
  /** Present only for degraded surfaces. Older responses supply neither list. */
  degradation?: CockpitDegradation;
}

export type CockpitSectionMetas = Partial<Record<CockpitSectionName, CockpitSectionMeta>>;

/** meta.read_model of the overview: the stored copy served to this tenant and role set. */
export interface CockpitReadModel {
  builtAt: string | null;
  /** current, refreshing or building; other values are kept as sent. */
  status: string;
}

export interface CockpitTradingSections {
  systemHealth: CockpitSystemHealth | null;
  today: { items: CockpitTodayItem[]; status: string } | null;
  attention: { active: CockpitAttentionItem[]; stale: CockpitAttentionItem[] } | null;
  /** Backend-ranked trading rows from the cockpit trading_pulse section; null when that section is incomplete. */
  competition: CompetitionRow[] | null;
  incompleteSections: string[];
}

export interface CompetitionRow {
  personaId: string;
  personaName: string;
  /** Backend rank; null when the backend did not rank this trader. */
  rank: number | null;
  /** Reason code for an unranked row (from performance_context); shown through reasonCodeLabel. */
  unrankedReason?: string | null;
  returnFraction: number | null;
  pnl: number | null;
  fillCount: number | null;
  currency: string | null;
  asOf: string | null;
  /** Latest fill of this trader; apart from asOf (the valuation time). */
  lastFillAt?: string | null;
  href: string;
}

export interface TradingCapitalValue {
  value: number | null;
  /** Backend reason code when the value is null; never rendered raw. */
  reason: string | null;
}

export interface TradingCapitalPersonaLine {
  personaId: string;
  personaName: string | null;
  nav: number | null;
  cash: number | null;
  holdings: number | null;
  pnl: number | null;
  pnlToday: number | null;
}

export interface TradingCapital {
  nav: TradingCapitalValue;
  cash: TradingCapitalValue;
  holdings: TradingCapitalValue;
  pnlToday: TradingCapitalValue;
  totalPnl: TradingCapitalValue;
  currency: string | null;
  asOf: string | null;
  /** Latest fill over the valued rows; apart from asOf (the valuation time). */
  lastFillAt?: string | null;
  personas: TradingCapitalPersonaLine[];
  /** Overview view only: reason the whole capital block is unavailable (never rendered raw). */
  unavailableReason?: string | null;
}

export interface CockpitDataSourceSummary {
  total: number;
  degraded: number;
  observedAt: string | null;
}

// Shared cockpit formatters.
// Money is TWD with a stated currency; times are Asia/Taipei; a missing value is
// never rendered as a bare dash that could be mistaken for zero.

const CAPITAL_FIELDS = new Map([
  ["totalNav", "nav"], ["totalCash", "cash"], ["grossExposure", "holdings"],
  ["pnlToday", "pnlToday"], ["total_pnl", "totalPnl"], ["totalPnl", "totalPnl"],
  ["unrealizedPnl", "unrealizedPnl"], ["leverage", "leverage"], ["currency", "currency"],
]);
const COCKPIT_REASONS = new Set([
  "not_a_trading_day", "session_not_open", "no_current_session_valuation", "no_valued_ledger_sample",
  "missing_prior_session_valuation", "missing_session_valuation_series", "currency_mismatch", "unavailable",
  "mixed_currency_without_fx", "missing_currency", "no_admitted_trading_runtimes", "nonpositive_total_nav",
  "telemetry_unavailable", "binding_mismatch", "missing_portfolio_value", "stale_ledger_cash", "missing_ledger_cash",
  "missing_pnl", "missing_initial_cash", "realized_pnl_unavailable", "ledger_book_unavailable",
  "ledger_book_realized_pnl_unavailable", "ambiguous_position_currency", "currency_unverified",
  "served_from_local_snapshot", "tenant_scope_unverified", "persona_directory_unavailable",
  "runtime_bindings_unavailable", "binding_identity_unverified", "telemetry_summary_missing",
  "monitoring_session_missing", "monitoring_session_ended", "drift_report_missing",
  "reason_not_reported", "cycle_owner_unconfigured", "operator_scope_unverified",
]);
const CONTRIBUTORS = new Set([
  "runtime_bindings", "telemetry_summaries", "paper_runtime_monitoring_sessions",
  "paper_live_drift_reports", "trading_pulse_row_health", "today", "attention",
]);

/** Never use a backend code as a label, even for a failed refresh on an older read model. */
export function cockpitReasonText(reason: string | null, t: TranslateFn): string {
  if (reason && COCKPIT_REASONS.has(reason)) return t(`mgmt.cockpit.capital.reason.${reason}`);
  // The shared source_unavailable label refers specifically to performance data.
  if (reason === "source_unavailable") return t("enumLabels.reasons.dependency_unavailable");
  if (reason === "marks_unavailable") return t("strategy.metricsReason.marks_unavailable");
  const shared = reasonCodeDisplay(reason, t);
  return shared.isKnown ? shared.text : t("mgmt.cockpit.capital.reason.other");
}

export function cockpitMemberText(members: CockpitMember[], t: TranslateFn, seen = new Set<string>()): string {
  const labels: string[] = [];
  for (const member of members) {
    const key = JSON.stringify([member.personaId || member.personaName, member.reason]);
    if (seen.has(key)) continue;
    seen.add(key);
    labels.push(t("mgmt.cockpit.degraded.member", {
      name: member.personaName ?? t("mgmt.cockpit.unnamedPersona"),
      reason: cockpitReasonText(member.reason, t),
    }));
  }
  return labels.join(" · ");
}

export function degradationText(degradation: CockpitDegradation, t: TranslateFn): string {
  const seen = new Set<string>();
  const fields = degradation.reasons.map((entry) => {
    const field = CAPITAL_FIELDS.get(entry.field);
    return t("mgmt.cockpit.degraded.detail", {
      name: field ? t(`mgmt.cockpit.capital.${field}`) : t("mgmt.cockpit.degraded.otherField"),
      reason: cockpitMemberText(entry.members, t, seen) || cockpitReasonText(entry.reason, t),
    });
  });
  const sources = degradation.contributors.map(({ surface, reason, members = [] }) => t("mgmt.cockpit.degraded.detail", {
    name: t(`mgmt.cockpit.degraded.source.${CONTRIBUTORS.has(surface) ? surface : "other"}`),
    reason: cockpitMemberText(members, t, seen) || cockpitReasonText(reason, t),
  }));
  const details = [...fields, ...sources].join(" · ");
  return details ? t("mgmt.cockpit.degraded.notice", { details }) : t("mgmt.cockpit.degraded.noReason");
}

const TAIPEI = "Asia/Taipei";

export function fmtMoney(value: number | null, currency: string | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  const n = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(value);
  return `${currency ?? "TWD"} ${n}`;
}

export function fmtSignedMoney(value: number | null, currency: string | null): string | null {
  const base = fmtMoney(value === null ? null : Math.abs(value), currency);
  if (base === null || value === null) return null;
  return value > 0 ? `+${base}` : value < 0 ? `-${base}` : base;
}

export function fmtPercent(fraction: number | null): string | null {
  if (fraction === null || !Number.isFinite(fraction)) return null;
  const pct = fraction * 100;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
}

export function fmtTaipei(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TAIPEI, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

/** Whole-hour / whole-day age in the active language, relative to `now`. */
export function ageText(value: string | null | undefined, lang: string, now: number = Date.now()): string | null {
  if (!value) return null;
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return null;
  const zh = lang.toLowerCase().startsWith("zh");
  const hours = Math.max(0, Math.floor((now - at) / 3_600_000));
  if (hours < 1) return zh ? "不到 1 小時" : "under 1 hour";
  if (hours < 48) return zh ? `${hours} 小時` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return zh ? `${days} 天` : `${days} days`;
}

export function toneClass(n: number | null): string {
  return n === null ? "text-foreground" : n < 0 ? "text-status-failed" : n > 0 ? "text-status-success" : "text-foreground";
}
