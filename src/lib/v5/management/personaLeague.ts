// 2026-05-22 PM12-004 — Persona League view-model.

import { buildLinkSet, type ManagementLinkSet } from "./links";

export type PersonaLeagueTier = "S" | "A" | "B" | "C" | "D" | "watch" | "suspended";
export type PersonaLeagueStatus = "active" | "watch" | "suspended" | "retired";

export type LeagueRecommendedAction =
  | "promote_to_canary_candidate"
  | "increase_research_budget"
  | "grant_tool_access"
  | "reduce_capital_access"
  | "require_retraining"
  | "freeze_persona"
  | "suspend_persona"
  | "retire_persona"
  | "no_change";

export const LEAGUE_RECOMMENDED_ACTIONS: readonly LeagueRecommendedAction[] = [
  "promote_to_canary_candidate", "increase_research_budget", "grant_tool_access",
  "reduce_capital_access", "require_retraining", "freeze_persona",
  "suspend_persona", "retire_persona", "no_change",
] as const;

export type PersonaLeaguePreset =
  | "overall" | "pnl" | "risk_adjusted" | "execution_quality"
  | "consistency" | "improvement" | "risk_penalty"
  | "human_intervention" | "evolution_effectiveness";

export const PERSONA_LEAGUE_PRESETS: readonly PersonaLeaguePreset[] = [
  "overall", "pnl", "risk_adjusted", "execution_quality", "consistency",
  "improvement", "risk_penalty", "human_intervention", "evolution_effectiveness",
] as const;

export interface PersonaLeagueScoreBreakdown {
  pnlScore: number;
  sharpeScore: number;
  drawdownControlScore: number;
  executionQualityScore: number;
  riskComplianceScore: number;
  improvementScore: number;
  interventionPenalty: number;
  hardPenalty: number;
}

export interface PersonaLeagueRow {
  personaId: string;
  personaName: string;
  owner?: string;
  currentRank: number;
  previousRank?: number;
  rankDelta?: number;
  tier: PersonaLeagueTier;
  score: number;
  scoreBreakdown: PersonaLeagueScoreBreakdown;
  pnlToday: number;
  pnl7d: number;
  pnl30d: number | null;
  pnlQuarter: number;
  pnlYtd: number;
  sharpe: number | null;
  sortino?: number;
  maxDrawdown: number | null;
  winRate: number;
  hitRate?: number;
  turnover: number;
  slippageBps: number;
  fillRatio: number;
  orderRejectRate: number;
  latencyP95Ms?: number;
  positionMismatchCount?: number;
  riskPolicyViolations: number;
  humanInterventions: number;
  sentinelFindings: number;
  mutationCount: number;
  improvedMutations: number;
  degradedMutations: number;
  status: PersonaLeagueStatus;
  recommendedAction?: LeagueRecommendedAction;
  /** Owner-reported eligibility (rankings route); absent when not supplied. */
  tenantId?: string;
  eligible?: boolean;
  exclusionReason?: string;
  /** Backend reason codes + numbers; the page maps them to Chinese text (never prints raw codes). */
  exclusionCodes?: string[];
  exclusionDetails?: RankingExclusionDetail[];
  /** ISO start of a partial ranking period, when the backend marks the row partial. */
  partialPeriodStart?: string | null;
  partialPeriod?: boolean;
  /** Rolling-rank facts exactly as the backend serves them (null = not sent). */
  returnFraction?: number | null;
  pnl?: number | null;
  fillCount?: number | null;
  currency?: string | null;
  asOf?: string | null;
  tierLabel?: string;
  links: ManagementLinkSet;
}

/** One backend exclusion reason with the numbers it carries (field names are the backend's). */
export interface RankingExclusionDetail {
  code: string;
  actual?: number | null;
  required?: number | null;
}

/** Group-level facts of GET /persona-league/rankings (null = the backend did not send it). */
export interface RollingRankingsMeta {
  period: string | null;
  snapshotId: string | null;
  formulaVersion: string | null;
  weights: Record<string, number> | null;
  /** Backend-reported coverage fraction 0..1; never derived from the row count. */
  evidenceCoverage: number | null;
  asOf: string | null;
}

export type RollingRankingRows = PersonaLeagueRow[] & { meta?: RollingRankingsMeta };

/** Inventory entry from the persona-league owner: identity only, no rank. */
export interface PersonaLeagueInventoryRow {
  personaId: string;
  personaName: string;
  tenantId?: string;
  eligible?: boolean;
  exclusionReason?: string;
  manageHref: string;
  /** Owner-reported total persona population (not the page length); absent when unknown. */
  ownerTotal?: number;
}

export function sortByPreset(
  rows: readonly PersonaLeagueRow[],
  preset: PersonaLeaguePreset,
): PersonaLeagueRow[] {
  const finiteOrNull = (v: number | null | undefined): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;
  const k = (r: PersonaLeagueRow): number | null => {
    switch (preset) {
      case "pnl": return finiteOrNull(r.pnl30d);
      case "risk_adjusted": return finiteOrNull(r.sharpe);
      case "execution_quality": return finiteOrNull(r.scoreBreakdown?.executionQualityScore);
      case "consistency": {
        const dd = finiteOrNull(r.maxDrawdown);
        return dd === null ? null : -Math.abs(dd);
      }
      case "improvement": return finiteOrNull(r.scoreBreakdown?.improvementScore);
      case "risk_penalty": {
        const hp = finiteOrNull(r.scoreBreakdown?.hardPenalty);
        return hp === null ? null : -hp;
      }
      case "human_intervention": {
        const hi = finiteOrNull(r.humanInterventions);
        return hi === null ? null : -hi;
      }
      case "evolution_effectiveness": {
        const imp = finiteOrNull(r.improvedMutations);
        const deg = finiteOrNull(r.degradedMutations);
        return imp === null || deg === null ? null : imp - deg;
      }
      case "overall":
      default: return finiteOrNull(r.score);
    }
  };
  return [...rows].sort((a, b) => {
    const ka = k(a);
    const kb = k(b);
    if (ka === null && kb === null) return (a.currentRank ?? 0) - (b.currentRank ?? 0);
    if (ka === null) return 1;
    if (kb === null) return -1;
    return kb - ka;
  });
}

export function tierDistribution(rows: readonly PersonaLeagueRow[]): Record<PersonaLeagueTier, number> {
  const out: Record<PersonaLeagueTier, number> = {
    S: 0, A: 0, B: 0, C: 0, D: 0, watch: 0, suspended: 0,
  };
  rows.forEach((r) => { out[r.tier] += 1; });
  return out;
}

export function defaultPersonaLeague(): PersonaLeagueRow[] {
  const mk = (
    rank: number, prev: number, personaId: string, name: string,
    o: Partial<PersonaLeagueRow> = {},
  ): PersonaLeagueRow => ({
    personaId, personaName: name, owner: "research-1",
    currentRank: rank, previousRank: prev, rankDelta: prev - rank,
    tier: rank <= 2 ? "S" : rank <= 4 ? "A" : rank <= 6 ? "B" : "C",
    score: 100 - rank * 6,
    scoreBreakdown: {
      pnlScore: 80 - rank * 5, sharpeScore: 75 - rank * 4,
      drawdownControlScore: 70 - rank * 3, executionQualityScore: 85 - rank * 4,
      riskComplianceScore: 90 - rank * 2, improvementScore: 50 + (4 - rank) * 5,
      interventionPenalty: rank * 2, hardPenalty: rank > 6 ? 10 : 0,
    },
    pnlToday: 12_000 - rank * 2_000, pnl7d: 90_000 - rank * 12_000,
    pnl30d: 320_000 - rank * 45_000, pnlQuarter: 820_000 - rank * 110_000,
    pnlYtd: 1_400_000 - rank * 180_000,
    sharpe: 2.4 - rank * 0.2, sortino: 3.1 - rank * 0.25,
    maxDrawdown: -(0.02 + rank * 0.012), winRate: 0.62 - rank * 0.02,
    hitRate: 0.55 - rank * 0.015,
    turnover: 1.8 + rank * 0.1, slippageBps: 2.1 + rank * 0.4,
    fillRatio: 0.98 - rank * 0.005, orderRejectRate: 0.004 + rank * 0.001,
    latencyP95Ms: 110 + rank * 8, positionMismatchCount: rank > 5 ? rank - 4 : 0,
    riskPolicyViolations: rank > 4 ? rank - 3 : 0,
    humanInterventions: rank, sentinelFindings: Math.max(0, rank - 2),
    mutationCount: 8, improvedMutations: Math.max(0, 6 - rank),
    degradedMutations: Math.min(rank, 4),
    status: rank > 7 ? "watch" : "active",
    recommendedAction:
      rank === 1 ? "promote_to_canary_candidate" :
      rank === 2 ? "increase_research_budget" :
      rank > 6 ? "require_retraining" : "no_change",
    links: buildLinkSet({ primary: { kind: "persona", id: personaId } }),
    ...o,
  });
  return [
    mk(1, 2, "alpha-trader", "Alpha Trader"),
    mk(2, 1, "risk-guard", "Risk Guard"),
    mk(3, 3, "fx-scout", "FX Scout"),
    mk(4, 6, "capital-steward", "Capital Steward"),
    mk(5, 4, "vol-hunter", "Vol Hunter"),
    mk(6, 5, "crypto-scout", "Crypto Scout"),
    mk(7, 7, "macro-watcher", "Macro Watcher", { status: "watch" }),
    mk(8, 8, "earnings-sniper", "Earnings Sniper", {
      status: "suspended", tier: "suspended",
      recommendedAction: "suspend_persona",
    }),
  ];
}

export interface PersonaLeagueTopMovers {
  topUp: PersonaLeagueRow[];
  topDown: PersonaLeagueRow[];
}

export function computeTopMovers(rows: readonly PersonaLeagueRow[], n = 3): PersonaLeagueTopMovers {
  const withDelta = rows.filter((r) => typeof r.rankDelta === "number");
  return {
    topUp: [...withDelta].sort((a, b) => (b.rankDelta ?? 0) - (a.rankDelta ?? 0)).slice(0, n),
    topDown: [...withDelta].sort((a, b) => (a.rankDelta ?? 0) - (b.rankDelta ?? 0)).slice(0, n),
  };
}
