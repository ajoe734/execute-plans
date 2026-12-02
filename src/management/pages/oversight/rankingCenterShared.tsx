// FE-RANKING-CENTER-TRADING-RANKS-20261201 — shared display helpers for both Ranking Center tabs.
// Display only: ranks, order, returns and reasons come from the backend; nothing here ranks or sorts.
import type { TFunction } from "i18next";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import { Info } from "lucide-react";
import { mgmt } from "@/lib/bff-v1";
import { useV5Live } from "@/management/pages/v5/useV5Live";
import type { RankingExclusionDetail } from "@/lib/v5/management/personaLeague";
import type { QuarterlyRankingFormula } from "@/lib/v5/management/quarterlyRanking";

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
 * Published formula (GET /quarterly-ranking/formula) shown on both tabs: version, effective date and
 * the links to the formula detail and to Governance Decisions → Policy. Shares the quarterly tab's
 * read (same cache key), so it adds no extra backend read.
 */
export function RankingFormulaCard() {
  const { t } = useTranslation();
  const { data } = useV5Live(
    (signal) => mgmt.quarterlyRanking.formulaLiveOnly({ signal }),
    [],
    { cacheKey: "oversight.quarterlyRanking.formula" },
  );
  const formula = isFormula(data) ? data : null;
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
