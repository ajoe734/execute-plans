// 2026-07-11 MGMT-PERF-IA-004 - Consolidated Rankings Center - Quarterly tab (Quarterly Ranking)
import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ManagementTableScroll } from "@/management/components/ManagementTableScroll";
import { tradeJourneyHref } from "@/management/navigation/tradeJourneyLinks";
import { mgmt } from "@/lib/bff-v1";
import { useV5Live } from "@/management/pages/v5/useV5Live";
import type { RankingExclusionDetail } from "@/lib/v5/management/personaLeague";
import {
  type QuarterlyRankingFormula,
  type QuarterlyRankingRow,
} from "@/lib/v5/management/quarterlyRanking";
import {
  currentPm12QuarterId,
  isGovernedRankingRecommendationAction,
} from "@/lib/v5/management/rankingGovernance";
import {
  ShieldAlert,
  ShieldCheck,
  Search,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Info,
} from "lucide-react";

const EMPTY_FORMULA: QuarterlyRankingFormula = {
  formulaId: "nan",
  version: "—",
  activeFrom: "—",
  weights: {
    pnl: Number.NaN,
    sharpe: Number.NaN,
    drawdownControl: Number.NaN,
    executionQuality: Number.NaN,
    riskCompliance: Number.NaN,
    improvement: Number.NaN,
    humanInterventionPenalty: Number.NaN,
  },
  hardPenalties: {
    riskPolicyViolation: Number.NaN,
    unresolvedCriticalIncident: Number.NaN,
    missingEvidence: Number.NaN,
    capitalBreach: Number.NaN,
  },
  minDataRequirements: {
    minTradingDays: Number.NaN,
    minTrades: Number.NaN,
  },
};

const fmtPct = (n: number | undefined | null) =>
  n !== undefined && n !== null && Number.isFinite(n) ? `${(n * 100).toFixed(2)}%` : "—";

export const fmtNum = (n: number | undefined | null, d = 2) =>
  n !== undefined && n !== null && Number.isFinite(n) ? new Intl.NumberFormat("en-US", { maximumFractionDigits: d }).format(n) : "—";

const deltaArrow = (d?: number) =>
  d === undefined ? "·" : d > 0 ? `▲ ${d}` : d < 0 ? `▼ ${Math.abs(d)}` : "—";

function quarterCutoffDate(quarterId: string): string {
  const match = /^(\d{4})-Q([1-4])$/.exec(quarterId);
  if (!match) return "—";
  const cutoff = new Date(Date.UTC(Number(match[1]), Number(match[2]) * 3, 0));
  return cutoff.toISOString().slice(0, 10);
}

function daysUntil(dateText: string): string {
  const cutoff = new Date(`${dateText}T00:00:00Z`);
  if (Number.isNaN(cutoff.getTime())) return "—";
  return String(Math.max(0, Math.ceil((cutoff.getTime() - Date.now()) / 86_400_000)));
}

const personaManageHref = (row: QuarterlyRankingRow): string =>
  row.links?.manageHref ?? `/management/personas/${encodeURIComponent(row.personaId)}`;

type RawQuarterlyRankingRow = QuarterlyRankingRow & {
  id?: string;
  persona?: string;
  persona_id?: string;
  persona_name?: string;
  name?: string;
  display_name?: string;
  rank?: number;
  current_rank?: number;
  previous_quarter_rank?: number;
  rank_delta?: number;
  overallScore?: number;
  overall_score?: number;
  tierLabel?: string;
  tier_label?: string;
  pnl_quarter?: number;
  sharpe_quarter?: number;
  evidence_refs?: unknown;
  ranking_snapshot_id?: string;
  rankingSnapshotId?: string;
  metrics?: { pnl?: number | null; sharpe?: number | null };
};

const pickSnapshotId = (
  record?: { ranking_snapshot_id?: string; rankingSnapshotId?: string } | null,
): string | undefined => {
  const id = record?.ranking_snapshot_id?.trim() || record?.rankingSnapshotId?.trim();
  return id || undefined;
};

export type EvidenceRefLink = { id: string; label: string };

const firstText = (...values: unknown[]): string => {
  for (const value of values) {
    const text = typeof value === "string" ? value.trim() : "";
    // The row adapter stringifies object refs; that text is not an id.
    if (text && text !== "[object Object]") return text;
  }
  return "";
};

/**
 * The BFF sends evidence refs as objects (ref_id/id, display_label) or as plain id strings.
 * The adapter's `evidenceRefs` loses object refs, so the raw `evidence_refs` is read as well.
 */
export function evidenceRefLinks(
  rows: ReadonlyArray<{ evidence_refs?: unknown; evidenceRefs?: unknown }>,
): EvidenceRefLink[] {
  const labels = new Map<string, string>();
  for (const row of rows) {
    for (const source of [row.evidence_refs, row.evidenceRefs]) {
      if (!Array.isArray(source)) continue;
      for (const ref of source) {
        const record = (typeof ref === "object" && ref !== null ? ref : {}) as Record<string, unknown>;
        const id = firstText(ref, record.ref_id, record.id, record.evidence_ref_id);
        if (!id) continue;
        const label = firstText(record.display_label, record.label, id);
        // A later labelled object replaces an earlier id-only entry.
        if (!labels.has(id) || labels.get(id) === id) labels.set(id, label);
      }
    }
  }
  return [...labels].map(([id, label]) => ({ id, label }));
}

type SortField = "rank" | "prevRank" | "delta" | "score" | "pnl" | "sharpe";
type SortOrder = "asc" | "desc";

const FOCUSED_RANKING_PAGE_SIZE = 200;
const UNRANKED_PAGE_SIZE = 10;

// ---- Shared display helpers for both Ranking Center tabs (display only; ranks/order/reasons come from the backend) ----
/** A rank counts only when the backend sent a finite number; position is never a rank. */
export const hasRank = (rank: number | null | undefined): rank is number =>
  typeof rank === "number" && Number.isFinite(rank);

const isFiniteNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** Money as TWD ("NT$"); another backend currency is shown with its ISO code, never relabelled. */
export const fmtTwd = (n: number | null | undefined, currency?: string | null): string | null => {
  if (!isFiniteNumber(n)) return null;
  const code = currency || "TWD";
  const amount = new Intl.NumberFormat("zh-TW", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  return code === "TWD" ? `NT$${amount}` : `${code} ${amount}`;
};

/** Backend return is a fraction (0.0843 = 8.43%). */
export const fmtReturnPct = (fraction: number | null | undefined): string | null =>
  isFiniteNumber(fraction) ? `${(fraction * 100).toFixed(2)}%` : null;

export const fmtCount = (n: number | null | undefined): string | null =>
  isFiniteNumber(n) ? new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 0 }).format(n) : null;

const taipeiParts = (iso: string | null | undefined): Record<string, string> | null => {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
};

export const fmtTaipeiDate = (iso: string | null | undefined): string | null => {
  const p = taipeiParts(iso);
  return p ? `${p.year}-${p.month}-${p.day}` : null;
};

export const fmtTaipeiTime = (iso: string | null | undefined): string | null => {
  const p = taipeiParts(iso);
  return p ? `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}（台北）` : null;
};

/** "無資料" with the reason; never an invented value. */
export function NoData({ field }: { field: string }) {
  const { t } = useTranslation();
  return (
    <span className="text-xs text-muted-foreground" title={t("mgmt.rankingCenter.noDataReason", { field })}>
      {t("mgmt.rankingCenter.noData")}
    </span>
  );
}

export const tierText = (t: TFunction, tier: string | undefined | null): string => {
  const key = tier && tier !== "undefined" ? tier : "unknown";
  return t(`mgmt.rankingCenter.tierLabels.${key}`, { defaultValue: t("mgmt.rankingCenter.tierLabels.unknown") });
};

const REASON_NUMBER = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 });

/**
 * Plain-language reasons from backend reason codes (and their numbers). Raw codes and the backend's
 * concatenated English `exclusion_reason` sentence are never printed.
 */
export function reasonLines(
  t: TFunction,
  row: {
    exclusionCodes?: string[];
    exclusionDetails?: RankingExclusionDetail[];
    partialPeriod?: boolean;
    partialPeriodStart?: string | null;
  },
  { unranked }: { unranked: boolean },
): string[] {
  const details = new Map((row.exclusionDetails ?? []).map((d) => [d.code, d]));
  const codes = [...new Set([...(row.exclusionCodes ?? []), ...details.keys()])];
  const lines = codes.map((code) => {
    const text = t(`mgmt.rankingCenter.reasons.${code}`, { defaultValue: t("mgmt.rankingCenter.reasons.other") });
    const d = details.get(code);
    if (d && isFiniteNumber(d.actual) && isFiniteNumber(d.required)) {
      return t("mgmt.rankingCenter.reasonWithNumbers", {
        text,
        actual: REASON_NUMBER.format(d.actual),
        required: REASON_NUMBER.format(d.required),
      });
    }
    if (d && isFiniteNumber(d.actual)) {
      return t("mgmt.rankingCenter.reasonActualOnly", { text, actual: REASON_NUMBER.format(d.actual) });
    }
    return text;
  });
  if (row.partialPeriod) {
    const date = fmtTaipeiDate(row.partialPeriodStart);
    lines.push(
      date
        ? t("mgmt.rankingCenter.partialPeriod", { date })
        : t("mgmt.rankingCenter.partialPeriodNoStart"),
    );
  }
  if (lines.length === 0 && unranked) lines.push(t("mgmt.rankingCenter.noReasonCodes"));
  return lines;
}

export function ReasonList({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="space-y-0.5 text-[11px] text-muted-foreground leading-snug">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

const isFormula = (v: unknown): v is QuarterlyRankingFormula =>
  typeof v === "object" && v !== null && !Array.isArray(v) &&
  typeof (v as { version?: unknown }).version === "string" && (v as { version: string }).version.length > 0;

/**
 * Published formula (GET /quarterly-ranking/formula) shown on the quarterly tab: version, effective
 * date and the links to the formula detail and to Governance Decisions → Policy. Uses the formula
 * already read by QuarterlyRankingPage so it issues no extra backend read.
 */
export function RankingFormulaCard({ formula: rawFormula }: { formula?: QuarterlyRankingFormula | null }) {
  const { t } = useTranslation();
  const formula = isFormula(rawFormula) ? rawFormula : null;
  const effective = fmtTaipeiDate(formula?.activeFrom);
  return (
    <Card className="p-3 bg-card/40 border-border/60" data-testid="ranking-formula-card">
      <h2 className="text-sm font-semibold text-foreground mb-2 flex items-center gap-1.5">
        <Info className="h-4 w-4 text-primary" /> {t("mgmt.rankingCenter.formula.heading")}
      </h2>
      {formula ? (
        <div className="space-y-1.5 text-xs">
          <div className="font-mono text-sm font-semibold text-foreground">{formula.version}</div>
          <div className="text-muted-foreground">
            {effective ? t("mgmt.rankingCenter.formula.effectiveFrom", { date: effective }) : <NoData field={t("mgmt.rankingCenter.formula.effectiveDate")} />}
          </div>
          <div className="flex flex-wrap gap-3">
            {formula.formulaId ? (
              <Link
                to={`/management/ranking/formulas/${encodeURIComponent(formula.formulaId)}`}
                className="text-primary hover:underline"
              >
                {t("mgmt.rankingCenter.formula.viewFormula")}
              </Link>
            ) : null}
            <Link to="/management/governance-decisions?tab=policy" className="text-primary hover:underline">
              {t("mgmt.rankingCenter.formula.viewPolicy")}
            </Link>
          </div>
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">{t("mgmt.rankingCenter.formula.unavailable")}</div>
      )}
    </Card>
  );
}

export const QuarterlyRankingPage = ({ embedded = false }: { embedded?: boolean }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const personaFocus = searchParams.get("persona")?.trim() ?? "";
  const requestedSnapshotId = searchParams.get("snapshot")?.trim() || undefined;
  const paramSourceConfidence = searchParams.get("source_confidence")?.trim();
  const currentQuarter = useMemo(() => currentPm12QuarterId(), []);

  // Fetch Live Data
  const { data: rows, loading: rowsLoading, error: rowsError = null } = useV5Live(
    // Every page the backend serves (next_page_token) so no persona is missing from the ranking.
    (signal) => mgmt.quarterlyRanking.listAllLiveOnly(
      personaFocus ? undefined : currentQuarter,
      { pageSize: FOCUSED_RANKING_PAGE_SIZE },
      ...(signal ? [{ signal }] : []),
    ),
    [currentQuarter, personaFocus],
    { cacheKey: `oversight.quarterlyRanking.list.${personaFocus || currentQuarter}` },
  );
  const quarter = rows?.find((row) => row.quarter)?.quarter || currentQuarter;
  const savedProposal = useSavedProposals(quarter);
  const { data: formula } = useV5Live(
    (signal) => mgmt.quarterlyRanking.formulaLiveOnly({ signal }),
    [],
    { cacheKey: "oversight.quarterlyRanking.formula" },
  );

  // Fallback Detection & Telemetry
  const useFallback = !rows || rows.length === 0;
  const isTelemetryDegraded = useFallback || paramSourceConfidence === "degraded";

  const rawRanking = useMemo(() => {
    return rows ?? [];
  }, [rows]);

  const f = useMemo(() => {
    return formula ?? EMPTY_FORMULA;
  }, [formula]);

  // Normalize live rows
  const ranking = useMemo(() => {
    return rawRanking.map((raw) => {
      const r = raw as RawQuarterlyRankingRow;
      if (r.personaId && typeof r.eligibility === "string" && typeof r.score === "number") return r as QuarterlyRankingRow;
      const personaId = r.personaId ?? r.persona_id ?? r.persona ?? r.id ?? "";
      return {
        ...r,
        personaId,
        eligibility: r.eligibility ?? "eligible",
        // Only a backend-sent finite rank is a rank; the position in the list never is.
        currentRank: [r.currentRank, r.current_rank, r.rank].find(hasRank) ?? Number.NaN,
        previousQuarterRank: r.previousQuarterRank ?? r.previous_quarter_rank,
        rankDelta: r.rankDelta ?? r.rank_delta,
        personaName: r.personaName ?? r.persona_name ?? r.name ?? r.display_name ?? r.persona ?? personaId,
        score: r.score ?? r.overallScore ?? r.overall_score ?? NaN,
        tier: r.tier ?? r.tierLabel ?? r.tier_label ?? "—",
        pnlQuarter: r.pnlQuarter ?? r.pnl_quarter ?? r.metrics?.pnl ?? NaN,
        sharpeQuarter: r.sharpeQuarter ?? r.sharpe_quarter ?? r.metrics?.sharpe ?? NaN,
        evidenceRefs: r.evidenceRefs ?? r.evidence_refs ?? [],
      } as QuarterlyRankingRow;
    });
  }, [rawRanking]);

  // Filtering States
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEligibility, setSelectedEligibility] = useState<string>("all");
  const [selectedTier, setSelectedTier] = useState<string>("all");

  // Custom Sorting States
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");

  // Pagination States
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // 1. Filter
  const filteredRanking = useMemo(() => {
    return ranking.filter((row) => {
      // Focus filter (from URL)
      if (personaFocus && row.personaId !== personaFocus && row.personaName !== personaFocus) {
        return false;
      }
      // Search text query
      if (searchQuery && !row.personaName.toLowerCase().includes(searchQuery.toLowerCase()) && !row.personaId.toLowerCase().includes(searchQuery.toLowerCase())) {
        return false;
      }
      // Eligibility filter
      if (selectedEligibility !== "all" && row.eligibility !== selectedEligibility) {
        return false;
      }
      // Tier filter
      if (selectedTier !== "all" && row.tier !== selectedTier) {
        return false;
      }
      return true;
    });
  }, [ranking, personaFocus, searchQuery, selectedEligibility, selectedTier]);

  // 2. Sort
  const sortedRanking = useMemo(() => {
    if (sortField) {
      return [...filteredRanking].sort((a, b) => {
        let valA: number = 0;
        let valB: number = 0;

        switch (sortField) {
          case "rank":
            valA = a.currentRank;
            valB = b.currentRank;
            return sortOrder === "asc" ? valA - valB : valB - valA;
          case "prevRank":
            valA = a.previousQuarterRank ?? 999;
            valB = b.previousQuarterRank ?? 999;
            return sortOrder === "asc" ? valA - valB : valB - valA;
          case "delta":
            valA = a.rankDelta ?? 0;
            valB = b.rankDelta ?? 0;
            break;
          case "score":
            valA = Number.isFinite(a.score) ? a.score : -999;
            valB = Number.isFinite(b.score) ? b.score : -999;
            break;
          case "pnl":
            valA = Number.isFinite(a.pnlQuarter) ? a.pnlQuarter : -99999999;
            valB = Number.isFinite(b.pnlQuarter) ? b.pnlQuarter : -99999999;
            break;
          case "sharpe":
            valA = Number.isFinite(a.sharpeQuarter) ? a.sharpeQuarter : -99;
            valB = Number.isFinite(b.sharpeQuarter) ? b.sharpeQuarter : -99;
            break;
        }
        return sortOrder === "asc" ? valA - valB : valB - valA;
      });
    }
    return filteredRanking;
  }, [filteredRanking, sortField, sortOrder]);

  // 3. Partition (backend order kept) and paginate the ranked rows; rows without a backend rank are "unranked".
  const rankedRanking = useMemo(() => sortedRanking.filter((r) => hasRank(r.currentRank)), [sortedRanking]);
  const unrankedRanking = useMemo(() => sortedRanking.filter((r) => !hasRank(r.currentRank)), [sortedRanking]);
  const totalPages = Math.ceil(rankedRanking.length / pageSize) || 1;
  const paginatedRanking = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return rankedRanking.slice(start, start + pageSize);
  }, [rankedRanking, currentPage]);
  const [unrankedPage, setUnrankedPage] = useState(1);
  const unrankedPages = Math.ceil(unrankedRanking.length / UNRANKED_PAGE_SIZE) || 1;
  const safeUnrankedPage = Math.min(unrankedPage, unrankedPages);
  const unrankedSlice = unrankedRanking.slice((safeUnrankedPage - 1) * UNRANKED_PAGE_SIZE, safeUnrankedPage * UNRANKED_PAGE_SIZE);
  const rankedTotal = ranking.filter((r) => hasRank(r.currentRank)).length;
  const noneRanked = ranking.length > 0 && rankedTotal === 0;
  const showRankedTable = rankedRanking.length > 0 || unrankedRanking.length === 0;
  const readFailed = !rowsLoading && !rows && !!rowsError;
  const evidence = evidenceRefLinks(ranking as RawQuarterlyRankingRow[]);
  const cutoffDate = quarterCutoffDate(quarter);
  const servedSnapshotId = useMemo(() => {
    const activeRows = filteredRanking.length > 0 ? filteredRanking : ranking;
    for (const row of activeRows) {
      const id = pickSnapshotId(row as RawQuarterlyRankingRow);
      if (id) return id;
    }
    for (const row of ranking) {
      const id = pickSnapshotId(row as RawQuarterlyRankingRow);
      if (id) return id;
    }
    return undefined;
  }, [filteredRanking, ranking]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortOrder("desc");
    }
    setCurrentPage(1);
  };

  const tierCell = (r: QuarterlyRankingRow) =>
    !r.tier || r.tier === ("unknown" as string) ? (
      <span className="text-xs text-muted-foreground">{tierText(t, "unknown")}</span>
    ) : (
      <Badge variant="outline" className={`text-[10px] font-bold py-0.5 ${r.tier === "disqualified" ? "border-rose-500/20 text-rose-500 bg-rose-500/5" : "border-border"}`}>
        {tierText(t, r.tier)}
      </Badge>
    );

  const eligibilityCell = (r: QuarterlyRankingRow, unranked: boolean) => (
    <>
      <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium border ${r.eligibility === "eligible" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20" : r.eligibility === "insufficient_data" ? "bg-amber-500/10 text-amber-500 border-amber-500/20" : "bg-rose-500/10 text-rose-500 border-rose-500/20"}`}>
        {t(`mgmt.quarterly.eligibilityValues.${r.eligibility}`, { defaultValue: String(r.eligibility ?? "—") })}
      </span>
      <div className="mt-1">
        <ReasonList lines={reasonLines(t, r, { unranked: unranked && r.eligibility !== "eligible" })} />
      </div>
    </>
  );

  return (
    <section className={embedded ? "space-y-6" : "p-6 space-y-6"} aria-label={t("mgmt.quarterly.title")}>
      <header>
        <h1 className="text-2xl font-semibold text-foreground">{t("mgmt.quarterly.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("mgmt.quarterly.subtitle")}</p>
      </header>

      {/* Status: counts of what the backend returned; nothing here ranks */}
      <Alert className={`border-l-4 transition-all duration-300 ${isTelemetryDegraded || noneRanked ? "bg-amber-500/5 border-l-amber-500 border-amber-500/10 text-amber-600" : "bg-emerald-500/5 border-l-emerald-500 border-emerald-500/10 text-emerald-700 dark:text-emerald-300"}`}>
        <div className="flex items-center gap-3">
          {isTelemetryDegraded || noneRanked ? <ShieldAlert className="h-5 w-5 text-amber-500" /> : <ShieldCheck className="h-5 w-5 text-emerald-700 dark:text-emerald-300" />}
          <div className="flex-1">
            <AlertTitle className="text-sm font-semibold">
              {rowsLoading && !rows
                ? t("mgmt.rankingCenter.loading")
                : readFailed
                  ? t("mgmt.rankingCenter.readFailedTitle")
                  : useFallback
                    ? t("mgmt.rankingCenter.emptyBackendTitle")
                    : noneRanked
                      ? t("mgmt.rankingCenter.noRankedTitle")
                      : t("mgmt.rankingCenter.rankedLoaded")}
            </AlertTitle>
            <AlertDescription className="text-xs text-muted-foreground mt-0.5">
              {readFailed
                ? t("mgmt.rankingCenter.readFailedBody")
                : useFallback
                  ? t("mgmt.rankingCenter.emptyBackendBody")
                  : noneRanked
                    ? t("mgmt.rankingCenter.noRankedBody", { count: ranking.length })
                    : t("mgmt.rankingCenter.rankedLoadedBody", { count: rankedTotal })}
            </AlertDescription>
          </div>
        </div>
      </Alert>

      {useFallback && !rowsLoading ? (
        <Card className="p-4">
          <h2 className="text-sm font-semibold text-foreground">
            {t("mgmt.liveOnly.unavailableTitle", { defaultValue: "Live data unavailable" })}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("mgmt.liveOnly.unavailableBody", { defaultValue: "This page does not render seed, demo, or non-production fallback data." })}
          </p>
        </Card>
      ) : null}

      {/* Snapshot Board */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { k: "currentQuarter", v: quarter, icon: true },
          { k: "cutoffDate", v: cutoffDate },
          { k: "daysRemaining", v: daysUntil(cutoffDate) },
          { k: "formulaVersion", v: f.version },
        ].map((c) => (
          <Card key={c.k} className="p-3 bg-card/60 backdrop-blur-sm border-border/80 hover:border-border transition-colors">
            <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1.5">
              <Info className="h-3 w-3 text-primary" /> {t(`mgmt.quarterly.${c.k}`)}
            </div>
            <div className="text-lg font-mono font-semibold text-foreground">{c.v}</div>
          </Card>
        ))}
      </div>

      <RankingFormulaCard formula={formula} />

      {/* Criteria Snapshot & Formula Details */}
      <div className="grid gap-3 lg:grid-cols-3">
        <Card className="p-3 bg-card/40 border-border/60 lg:col-span-2">
          <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-1.5">
            <Info className="h-4 w-4 text-primary" /> {t("mgmt.quarterly.formulaWeights")}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            {Object.entries(f.weights ?? {}).map(([k, v]) => (
              <div key={k} className="flex justify-between bg-muted/25 p-1.5 rounded">
                <span className="text-muted-foreground">{t(`mgmt.quarterly.weightKeys.${k}`, { defaultValue: k })}</span>
                <span className="font-mono font-semibold">{fmtNum(v as number)}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 pt-2 border-t border-border/30 text-xs text-muted-foreground flex flex-wrap gap-4">
            <div>
              {t("mgmt.quarterly.minTradingDays")}:{" "}
              <span className="font-mono text-foreground font-semibold">
                {fmtNum(f.minDataRequirements?.minTradingDays ?? Number.NaN, 0)}
              </span>
            </div>
            <div>
              {t("mgmt.quarterly.minTrades")}:{" "}
              <span className="font-mono text-foreground font-semibold">
                {fmtNum(f.minDataRequirements?.minTrades ?? Number.NaN, 0)}
              </span>
            </div>
          </div>
        </Card>

        {/* Snapshot / Criteria ID Card */}
        <Card className="p-3 bg-card/40 border-border/60">
          <h2 className="text-sm font-semibold text-foreground mb-2 flex items-center gap-1.5">
            <Info className="h-4 w-4 text-primary" /> {t("mgmt.quarterly.evalContext")}
          </h2>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t("mgmt.quarterly.snapshotIdLabel")}</span>
              <span className="font-mono font-semibold text-foreground">{servedSnapshotId ?? t("mgmt.quarterly.snapshotUnavailable")}</span>
            </div>
            {requestedSnapshotId && requestedSnapshotId !== servedSnapshotId && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("mgmt.quarterly.requestedSnapshotLabel")}</span>
                <span className="font-mono text-muted-foreground">{requestedSnapshotId}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t("mgmt.quarterly.formulaIdLabel")}</span>
              <span className="font-mono font-semibold text-foreground">{f.formulaId}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t("mgmt.quarterly.activeFromLabel")}</span>
              <span className="font-mono text-foreground">{f.activeFrom ? (fmtTaipeiDate(f.activeFrom) ?? f.activeFrom) : "—"}</span>
            </div>
          </div>
        </Card>
      </div>

      {/* Advanced Filtering Block */}
      <Card className="p-4 bg-muted/20 border-border/50 space-y-3">
        <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("mgmt.quarterly.searchFilters")}</div>
        <div className="flex flex-col sm:flex-row flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              type="text"
              placeholder={t("mgmt.quarterly.searchPlaceholder")}
              className="pl-8 h-9"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
            />
          </div>
          <div className="w-[180px]">
            <select
              className="w-full h-9 rounded-md border border-border bg-background px-2 text-sm"
              value={selectedEligibility}
              onChange={(e) => {
                setSelectedEligibility(e.target.value);
                setCurrentPage(1);
              }}
              aria-label={t("mgmt.quarterly.filterEligibilityAria")}
            >
              <option value="all">{t("mgmt.quarterly.allEligibility")}</option>
              <option value="eligible">{t("mgmt.quarterly.eligEligible")}</option>
              <option value="insufficient_data">{t("mgmt.quarterly.eligInsufficient")}</option>
              <option value="disqualified">{t("mgmt.quarterly.eligDisqualified")}</option>
            </select>
          </div>
          <div className="w-[150px]">
            <select
              className="w-full h-9 rounded-md border border-border bg-background px-2 text-sm"
              value={selectedTier}
              onChange={(e) => {
                setSelectedTier(e.target.value);
                setCurrentPage(1);
              }}
              aria-label={t("mgmt.quarterly.filterTierAria")}
            >
              <option value="all">{t("mgmt.quarterly.allTiers")}</option>
              <option value="S">{t("mgmt.quarterly.tierOption", { tier: "S" })}</option>
              <option value="A">{t("mgmt.quarterly.tierOption", { tier: "A" })}</option>
              <option value="B">{t("mgmt.quarterly.tierOption", { tier: "B" })}</option>
              <option value="C">{t("mgmt.quarterly.tierOption", { tier: "C" })}</option>
              <option value="disqualified">{t("mgmt.quarterly.tierDisqualifiedOption")}</option>
            </select>
          </div>
          {(searchQuery || selectedEligibility !== "all" || selectedTier !== "all" || personaFocus) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSearchQuery("");
                setSelectedEligibility("all");
                setSelectedTier("all");
                setCurrentPage(1);
                if (personaFocus) {
                  navigate(window.location.pathname);
                }
              }}
            >
              {t("mgmt.quarterly.resetFilters")}
            </Button>
          )}
        </div>
      </Card>

      {personaFocus && (
        <Card className="p-3 border-primary/20 bg-primary/5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-primary font-medium flex items-center gap-2">
              <Info className="h-4 w-4" />
              {filteredRanking.length > 0
                ? t("mgmt.quarterly.focusedPersonaFmt", { persona: personaFocus, count: filteredRanking.length })
                : t("mgmt.quarterly.focusMissingPersonaFmt", { persona: personaFocus })}
            </p>
            <Button asChild size="sm" variant="outline" className="border-primary/30 hover:bg-primary/10">
              <Link to="/management/rankings?tab=quarterly">{t("mgmt.quarterly.showAllPersonas")}</Link>
            </Button>
          </div>
        </Card>
      )}

      {noneRanked ? (
        <Card className="p-4" data-testid="quarterly-none-ranked">
          <h2 className="text-sm font-semibold text-foreground">{t("mgmt.rankingCenter.noRankedTitle")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("mgmt.rankingCenter.noRankedBody", { count: ranking.length })}</p>
        </Card>
      ) : null}

      {ranking.length > 0 && ranking.every((r) => !savedProposal(r.personaId, r.quarter)) ? (
        <p className="text-xs text-muted-foreground" data-testid="quarterly-proposal-empty">
          {t("mgmt.rankingCenter.proposalEmptyNote")}
        </p>
      ) : null}

      {showRankedTable && (
      <Card className="border-border/80 shadow-md">
        <ManagementTableScroll minScrollWidth={1120}>
          <table className="w-full min-w-[1120px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-muted-foreground border-b border-border bg-muted/40">
              <tr>
                <th className="px-3 py-2 cursor-pointer hover:bg-muted transition-colors" onClick={() => handleSort("rank")}>
                  <div className="flex items-center gap-1.5">
                    {t("mgmt.league.rank")} <ArrowUpDown className="h-3 w-3" />
                  </div>
                </th>
                <th className="px-3 py-2 cursor-pointer hover:bg-muted transition-colors" onClick={() => handleSort("prevRank")}>
                  <div className="flex items-center gap-1.5">
                    {t("mgmt.quarterly.prevRank")} <ArrowUpDown className="h-3 w-3" />
                  </div>
                </th>
                <th className="px-3 py-2 cursor-pointer hover:bg-muted transition-colors" onClick={() => handleSort("delta")}>
                  <div className="flex items-center gap-1.5">
                    Δ <ArrowUpDown className="h-3 w-3" />
                  </div>
                </th>
                <th className="px-3 py-2">{t("mgmt.league.persona")}</th>
                <th className="px-3 py-2">{t("mgmt.league.tier")}</th>
                <th className="px-3 py-2 cursor-pointer hover:bg-muted transition-colors" onClick={() => handleSort("score")}>
                  <div className="flex items-center gap-1.5">
                    {t("mgmt.league.score")} <ArrowUpDown className="h-3 w-3" />
                  </div>
                </th>
                <th className="px-3 py-2 cursor-pointer hover:bg-muted transition-colors" onClick={() => handleSort("pnl")}>
                  <div className="flex items-center gap-1.5">
                    {t("mgmt.quarterly.pnlQ")} <ArrowUpDown className="h-3 w-3" />
                  </div>
                </th>
                <th className="px-3 py-2 cursor-pointer hover:bg-muted transition-colors" onClick={() => handleSort("sharpe")}>
                  <div className="flex items-center gap-1.5">
                    {t("mgmt.league.sharpe")} <ArrowUpDown className="h-3 w-3" />
                  </div>
                </th>
                <th className="px-3 py-2">{t("mgmt.quarterly.eligibility")}</th>
                <th className="px-3 py-2">{t("mgmt.league.recommendation")}</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRanking.map((r) => (
                <tr key={r.personaId} className="border-b border-border/50 hover:bg-muted/10 transition-colors">
                  <td className="px-3 py-3 font-mono font-semibold">#{r.currentRank}</td>
                  <td className="px-3 py-3 font-mono">{r.previousQuarterRank ?? "·"}</td>
                  <td className={`px-3 py-3 font-mono text-xs ${(r.rankDelta ?? 0) > 0 ? "text-emerald-700 dark:text-emerald-300" : (r.rankDelta ?? 0) < 0 ? "text-rose-500" : "text-muted-foreground"}`}>
                    {deltaArrow(r.rankDelta)}
                  </td>
                  <td className="px-3 py-3">
                    <Link to={personaManageHref(r)} className="text-primary font-semibold hover:underline">
                      {r.personaName}
                    </Link>
                    <div className="mt-1 flex flex-wrap gap-2 text-[10px]">
                      <Link to={`/management/persona-fleet?persona=${encodeURIComponent(r.personaId)}`} className="text-muted-foreground hover:text-primary transition-colors">
                        • {t("nav.personaFleet")}
                      </Link>
                      <Link to={`/management/performance?tab=attribution&persona=${encodeURIComponent(r.personaId)}`} className="text-muted-foreground hover:text-primary transition-colors">
                        • {t("nav.performanceCenter")}
                      </Link>
                      <Link aria-label={`${r.personaId} trade journeys`} to={tradeJourneyHref(location, { personaId: r.personaId }, "Rankings Center")} className="text-muted-foreground hover:text-primary transition-colors">
                        • {t("nav.tradeJourneys", { defaultValue: "Trade Journeys" })}
                      </Link>
                    </div>
                  </td>
                  <td className="px-3 py-3">{tierCell(r)}</td>
                  <td className="px-3 py-3 font-mono font-semibold text-foreground">{fmtNum(r.score, 1)}</td>
                  <td className={`px-3 py-3 font-mono font-medium ${(r.pnlQuarter ?? 0) < 0 ? "text-rose-500" : "text-emerald-700 dark:text-emerald-300"}`}>
                    {fmtTwd(r.pnlQuarter, null) ?? <NoData field={t("mgmt.quarterly.pnlQ")} />}
                  </td>
                  <td className="px-3 py-3 font-mono">{fmtNum(r.sharpeQuarter)}</td>
                  <td className="px-3 py-3 text-xs">{eligibilityCell(r, false)}</td>
                  <td className="px-3 py-3">
                    <ProposalCell proposal={savedProposal(r.personaId, r.quarter)} emptyText={t("mgmt.rankingCenter.noProposal")} />
                  </td>
                </tr>
              ))}
              {!rowsLoading && paginatedRanking.length === 0 && (
                <tr>
                  <td className="px-3 py-8 text-center text-muted-foreground" colSpan={10}>
                    {t("mgmt.pulse.noRows")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </ManagementTableScroll>

        {/* Pagination Panel */}
        <div className="flex items-center justify-between border-t border-border px-4 py-3 bg-muted/20">
          <div className="text-xs text-muted-foreground">
            {t("mgmt.rankingCenter.showing", { from: rankedRanking.length === 0 ? 0 : (currentPage - 1) * pageSize + 1, to: Math.min(currentPage * pageSize, rankedRanking.length), total: rankedRanking.length })}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-8 w-8 p-0"
              aria-label={t("ui.pagination.prevAria")}
              title={t("ui.pagination.prevAria")}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-xs font-medium px-2">
              {t("mgmt.rankingCenter.pageOf", { page: currentPage, pages: totalPages })}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="h-8 w-8 p-0"
              aria-label={t("ui.pagination.nextAria")}
              title={t("ui.pagination.nextAria")}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </Card>
      )}

      {unrankedRanking.length > 0 && (
        <Card className="border-border/80" data-testid="quarterly-unranked">
          <div className="px-4 pt-4">
            <h2 className="text-sm font-semibold text-foreground">{t("mgmt.rankingCenter.unrankedHeading")}</h2>
            <p className="text-xs text-muted-foreground">
              {t("mgmt.rankingCenter.unrankedCount", { count: unrankedRanking.length })} · {t("mgmt.rankingCenter.unrankedHint")}
            </p>
          </div>
          <ManagementTableScroll minScrollWidth={900}>
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-left text-xs tracking-wider text-muted-foreground border-b border-border bg-muted/40">
                <tr>
                  <th className="px-3 py-2">{t("mgmt.rankingCenter.columns.persona")}</th>
                  <th className="px-3 py-2">{t("mgmt.league.score")}</th>
                  <th className="px-3 py-2">{t("mgmt.quarterly.eligibility")}</th>
                  <th className="px-3 py-2">{t("mgmt.rankingCenter.columns.proposal")}</th>
                </tr>
              </thead>
              <tbody>
                {unrankedSlice.map((r) => (
                  <tr key={r.personaId} className="border-b border-border/50 align-top">
                    <td className="px-3 py-3">
                      <Link to={personaManageHref(r)} className="text-primary font-semibold hover:underline">{r.personaName}</Link>
                    </td>
                    <td className="px-3 py-3 font-mono">{Number.isFinite(r.score) ? fmtNum(r.score, 1) : <NoData field={t("mgmt.league.score")} />}</td>
                    <td className="px-3 py-3 text-xs">{eligibilityCell(r, true)}</td>
                    <td className="px-3 py-3">
                      <ProposalCell proposal={savedProposal(r.personaId, r.quarter)} emptyText={t("mgmt.rankingCenter.noProposal")} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ManagementTableScroll>
          {unrankedPages > 1 && (
            <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3 bg-muted/20">
              <Button variant="outline" size="sm" onClick={() => setUnrankedPage(Math.max(1, safeUnrankedPage - 1))} disabled={safeUnrankedPage === 1}>
                {t("mgmt.rankingCenter.unrankedPrev")}
              </Button>
              <span className="text-xs font-medium px-2">{t("mgmt.rankingCenter.unrankedPage", { page: safeUnrankedPage, pages: unrankedPages })}</span>
              <Button variant="outline" size="sm" onClick={() => setUnrankedPage(Math.min(unrankedPages, safeUnrankedPage + 1))} disabled={safeUnrankedPage === unrankedPages}>
                {t("mgmt.rankingCenter.unrankedNext")}
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* Evidence Packets links */}
      <Card className="p-4 bg-muted/10 border-border/80">
        <h2 className="text-sm font-semibold text-foreground mb-2 flex items-center gap-1.5">
          <Info className="h-4 w-4 text-primary" /> {t("mgmt.quarterly.evidencePackets")}
        </h2>
        <div className="flex flex-wrap gap-2">
          {evidence.map(({ id, label }) => (
            <Link
              key={id}
              to={`/management/evidence?query=${encodeURIComponent(id)}`}
              className="text-xs font-mono text-primary hover:underline bg-primary/10 border border-primary/20 px-2 py-0.5 rounded transition-colors"
            >
              {label}
            </Link>
          ))}
          {evidence.length === 0 && (
            <span className="text-xs text-muted-foreground">{t("mgmt.pulse.noRows")}</span>
          )}
        </div>
      </Card>
    </section>
  );
};

type OwnerReview = {
  status?: string;
  decision_status?: string;
  decision?: string | null;
  owner_decision?: { decision_id?: string; available?: boolean } | null;
};

export type SavedProposal = {
  personaId?: string;
  persona_id?: string;
  persona?: string;
  quarter?: string;
  action_id?: string;
  actionId?: string;
  recommendation?: string;
  rationale?: string;
  ranking_snapshot_id?: string;
  rankingSnapshotId?: string;
  evaluator_run_id?: string;
  evaluatorRunId?: string;
  human_review_state?: OwnerReview;
};

/** Saved Evaluator recommendations and Governance proposals live on the owner recommendation read, not on ranking/league rows. */
export function useSavedProposals(quarter: string): (personaId: string, rowQuarter?: string) => SavedProposal | undefined {
  const { data } = useV5Live(
    (signal) => mgmt.quarterlyRanking.recommendationsLiveOnly(quarter, signal ? { signal } : undefined),
    [quarter],
    { cacheKey: "oversight.quarterlyRanking.recommendations" },
  );
  return (personaId, rowQuarter) =>
    (data as SavedProposal[] | undefined)?.find((r) => {
      const id = r.personaId ?? r.persona_id ?? r.persona;
      const savedAction = r.action_id ?? r.actionId ?? r.recommendation;
      return id === personaId && (!rowQuarter || !r.quarter || r.quarter === rowQuarter) && Boolean(savedAction);
    });
}

/** Read-only view of the saved Evaluator recommendation and single Governance proposal; advisory rows have no action. */
export function ProposalCell({ proposal, emptyText }: { proposal?: SavedProposal | null; emptyText?: string }) {
  const { t } = useTranslation();
  const action = proposal?.action_id ?? proposal?.actionId ?? proposal?.recommendation;
  if (!action) return <span className="text-xs text-muted-foreground">{emptyText ?? "—"}</span>;
  const label = t(`mgmt.league.recommendations.${action}`, { defaultValue: action });
  const review = proposal?.human_review_state;
  const id = isGovernedRankingRecommendationAction(action as QuarterlyRankingRow["recommendation"])
    ? review?.owner_decision?.decision_id
    : undefined;
  const status = id
    ? review?.owner_decision?.available === false
      ? "unavailable"
      : review?.decision_status === "decided" ? review.decision || "decided" : review?.decision_status ?? "unavailable"
    : undefined;
  const text = status
    ? `${label} · ${t(`mgmt.governance.proposalStatus.${status}`, { defaultValue: status.replace(/_/g, " ") })}`
    : label;
  const sources = [proposal?.evaluator_run_id ?? proposal?.evaluatorRunId, proposal?.ranking_snapshot_id ?? proposal?.rankingSnapshotId].filter(Boolean);
  return (
    <div className="space-y-0.5">
      {status === "pending" && id ? (
        <Link to={`/management/human-inbox/${encodeURIComponent(`approval:${id}`)}`} className="text-xs text-primary hover:underline">{text}</Link>
      ) : (
        <span className="text-xs text-muted-foreground">{text}</span>
      )}
      {proposal?.rationale && <p className="text-[11px] text-muted-foreground leading-snug">{proposal.rationale}</p>}
      {sources.length > 0 && <p className="font-mono text-[10px] text-muted-foreground">{sources.join(" · ")}</p>}
    </div>
  );
}
