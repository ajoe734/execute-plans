// 2026-07-11 MGMT-PERF-IA-004 - Consolidated Rankings Center - Rolling tab (Persona League)
// FE-RANKING-CENTER-TRADING-RANKS-20261201: reads GET /persona-league/rankings (overall); ranks, order,
// period, snapshot and formula are the backend's. A row without a backend rank is listed as unranked.
import { Fragment, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ManagementTableScroll } from "@/management/components/ManagementTableScroll";
import { mgmt } from "@/lib/bff-v1";
import { useV5Live } from "@/management/pages/v5/useV5Live";
import type { PersonaLeagueRow, RollingRankingsMeta } from "@/lib/v5/management/personaLeague";
import { currentPm12QuarterId } from "@/lib/v5/management/rankingGovernance";
import {
  ProposalCell,
  useSavedProposals,
  NoData,
  ReasonList,
  fmtCount,
  fmtNum,
  fmtReturnPct,
  fmtTaipeiTime,
  fmtTwd,
  hasRank,
  reasonLines,
  tierText,
} from "./QuarterlyRanking";
import {
  ShieldAlert,
  ShieldCheck,
  Search,
  ChevronLeft,
  ChevronRight,
  Info,
} from "lucide-react";

const PAGE_SIZE = 10;

const personaManageHref = (row: PersonaLeagueRow): string =>
  row.links?.manageHref ?? `/management/personas/${encodeURIComponent(row.personaId)}`;

type RollingRow = PersonaLeagueRow & { components?: Record<string, number | null> };

export const PersonaLeaguePage = ({ embedded = false }: { embedded?: boolean }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const personaFocus = searchParams.get("persona")?.trim() ?? "";
  const paramSourceConfidence = searchParams.get("source_confidence")?.trim();

  const { data: apiData, loading: apiLoading, error: apiError = null } = useV5Live(
    (signal) => mgmt.personaLeague.rollingRankingsLiveOnly({ signal }),
    [],
    { cacheKey: "oversight.personaLeague.rankings" },
  );
  const meta = (apiData as { meta?: RollingRankingsMeta } | undefined)?.meta;

  const savedProposal = useSavedProposals(currentPm12QuarterId());

  const rows = useMemo(
    () =>
      (apiData ?? []).map((raw) => {
        const r = raw as RollingRow & { persona_id?: string; persona?: string; id?: string; persona_name?: string; name?: string; display_name?: string; current_rank?: number; rank?: number };
        const personaId = r.personaId ?? r.persona_id ?? r.persona ?? r.id ?? "";
        return {
          ...r,
          personaId,
          personaName: r.personaName ?? r.persona_name ?? r.name ?? r.display_name ?? (personaId || "—"),
          // Only a backend-sent finite rank is a rank; the position in the list never is.
          currentRank: [r.currentRank, r.current_rank, r.rank].find(hasRank) ?? Number.NaN,
        } as RollingRow;
      }),
    [apiData],
  );

  const [expanded, setExpanded] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [rankedPage, setRankedPage] = useState(1);
  const [unrankedPage, setUnrankedPage] = useState(1);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (personaFocus && row.personaId !== personaFocus && row.personaName !== personaFocus) return false;
      if (q && !row.personaName.toLowerCase().includes(q) && !row.personaId.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, personaFocus, searchQuery]);

  // Partition only: the backend order is kept inside each group.
  const ranked = useMemo(() => filteredRows.filter((r) => hasRank(r.currentRank)), [filteredRows]);
  const unranked = useMemo(() => filteredRows.filter((r) => !hasRank(r.currentRank)), [filteredRows]);
  const rankedTotal = rows.filter((r) => hasRank(r.currentRank)).length;

  const rankedPages = Math.ceil(ranked.length / PAGE_SIZE) || 1;
  const unrankedPages = Math.ceil(unranked.length / PAGE_SIZE) || 1;
  const safeRankedPage = Math.min(rankedPage, rankedPages);
  const safeUnrankedPage = Math.min(unrankedPage, unrankedPages);
  const rankedSlice = ranked.slice((safeRankedPage - 1) * PAGE_SIZE, safeRankedPage * PAGE_SIZE);
  const unrankedSlice = unranked.slice((safeUnrankedPage - 1) * PAGE_SIZE, safeUnrankedPage * PAGE_SIZE);

  const loadedEmpty = !apiLoading && !!apiData && rows.length === 0;
  const readFailed = !apiLoading && !apiData && !!apiError;
  const noneRanked = rows.length > 0 && rankedTotal === 0;
  const isTelemetryDegraded = readFailed || loadedEmpty || paramSourceConfidence === "degraded";
  const showRankedTable = ranked.length > 0 || unranked.length === 0;

  const statusTitle = apiLoading && !apiData
    ? t("mgmt.rankingCenter.loading")
    : readFailed
      ? t("mgmt.rankingCenter.readFailedTitle")
      : loadedEmpty
        ? t("mgmt.rankingCenter.emptyBackendTitle")
        : noneRanked
          ? t("mgmt.rankingCenter.noRankedTitle")
          : t("mgmt.rankingCenter.rankedLoaded");
  const statusBody = readFailed
    ? t("mgmt.rankingCenter.readFailedBody")
    : loadedEmpty
      ? t("mgmt.rankingCenter.emptyBackendBody")
      : noneRanked
        ? t("mgmt.rankingCenter.noRankedBody", { count: rows.length })
        : t("mgmt.rankingCenter.rankedLoadedBody", { count: rankedTotal });
  const degraded = isTelemetryDegraded || noneRanked;

  const periodText = meta?.period
    ? t(`mgmt.rankingCenter.periodValues.${meta.period}`, { defaultValue: meta.period })
    : null;
  const coverageText = typeof meta?.evidenceCoverage === "number" && Number.isFinite(meta.evidenceCoverage)
    ? `${Math.round(meta.evidenceCoverage * 100)}%`
    : null;
  const summaryCards: { key: string; label: string; value: string | null; mono?: boolean }[] = [
    { key: "period", label: t("mgmt.rankingCenter.period"), value: periodText },
    { key: "snapshot", label: t("mgmt.rankingCenter.snapshotId"), value: meta?.snapshotId ?? null, mono: true },
    { key: "formula", label: t("mgmt.rankingCenter.formulaVersion"), value: meta?.formulaVersion ?? null, mono: true },
    { key: "coverage", label: t("mgmt.rankingCenter.evidenceCoverage"), value: coverageText },
  ];

  const resetFilters = () => {
    setSearchQuery("");
    setRankedPage(1);
    setUnrankedPage(1);
    if (personaFocus) navigate(window.location.pathname);
  };

  const proposalCell = (personaId: string) => (
    <ProposalCell proposal={savedProposal(personaId)} emptyText={t("mgmt.rankingCenter.noProposal")} />
  );

  const personaCell = (r: RollingRow, reasons: string[]) => (
    <>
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
      </div>
      <ReasonList lines={reasons} />
    </>
  );

  const tierCell = (r: RollingRow) =>
    !r.tier || (r.tier as string) === "unknown" ? (
      <span className="text-xs text-muted-foreground">{tierText(t, "unknown")}</span>
    ) : (
      <Badge variant="outline" className="text-[10px] font-bold py-0.5">{tierText(t, r.tier)}</Badge>
    );

  const noData = (field: string) => <NoData field={field} />;
  const columns = {
    rank: t("mgmt.rankingCenter.columns.rank"),
    persona: t("mgmt.rankingCenter.columns.persona"),
    tier: t("mgmt.rankingCenter.columns.tier"),
    ret: t("mgmt.rankingCenter.columns.return"),
    pnl: t("mgmt.rankingCenter.columns.pnl"),
    fills: t("mgmt.rankingCenter.columns.fills"),
    asOf: t("mgmt.rankingCenter.columns.asOf"),
    proposal: t("mgmt.rankingCenter.columns.proposal"),
    reason: t("mgmt.rankingCenter.columns.reason"),
  };

  return (
    <section className={embedded ? "space-y-6" : "p-6 space-y-6"} aria-label={t("mgmt.league.title")}>
      <Alert className={`border-l-4 transition-all duration-300 ${degraded ? "bg-amber-500/5 border-l-amber-500 border-amber-500/10 text-amber-600" : "bg-emerald-500/5 border-l-emerald-500 border-emerald-500/10 text-emerald-700 dark:text-emerald-300"}`}>
        <div className="flex items-center gap-3">
          {degraded ? <ShieldAlert className="h-5 w-5 text-amber-500" /> : <ShieldCheck className="h-5 w-5 text-emerald-700 dark:text-emerald-300" />}
          <div className="flex-1">
            <AlertTitle className="text-sm font-semibold">{statusTitle}</AlertTitle>
            <AlertDescription className="text-xs text-muted-foreground mt-0.5">{statusBody}</AlertDescription>
          </div>
        </div>
      </Alert>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {summaryCards.map((c) => (
          <Card key={c.key} className="p-3 bg-card/60 backdrop-blur-sm border-border/80 hover:border-border transition-colors">
            <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1.5">
              <Info className="h-3 w-3 text-primary" /> {c.label}
            </div>
            <div className={`text-sm font-semibold text-foreground break-all ${c.mono ? "font-mono" : ""}`}>
              {c.value ?? noData(c.label)}
            </div>
          </Card>
        ))}
      </div>

      <Card className="p-3 bg-card/40 border-border/60" data-testid="ranking-formula-card">
        <h2 className="text-sm font-semibold text-foreground mb-2 flex items-center gap-1.5">
          <Info className="h-4 w-4 text-primary" /> {t("mgmt.rankingCenter.formula.heading")}
        </h2>
        <div className="space-y-2 text-xs">
          <div className="font-mono text-sm font-semibold text-foreground">
            {meta?.formulaVersion?.trim() ? meta.formulaVersion : t("mgmt.rankingCenter.formula.notProvided")}
          </div>
          {meta?.weights && Object.keys(meta.weights).length > 0 ? (
            <div>
              <div className="text-muted-foreground mb-1">{t("mgmt.rankingCenter.formula.weights")}</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {Object.entries(meta.weights).map(([k, v]) => (
                  <div key={k} className="flex justify-between bg-muted/25 p-1.5 rounded">
                    <span className="text-muted-foreground">
                      {t(`mgmt.quarterly.weightKeys.${k}`, { defaultValue: k })}
                    </span>
                    <span className="font-mono font-semibold">{fmtNum(v)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
            <span>{t("mgmt.rankingCenter.formula.rollingPolicyHint")}</span>
            <Link to="/management/governance-decisions?tab=policy" className="text-primary hover:underline">
              {t("mgmt.rankingCenter.formula.viewPolicy")}
            </Link>
          </div>
        </div>
      </Card>

      <header>
        <h1 className="text-2xl font-semibold text-foreground">{t("mgmt.league.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("mgmt.league.subtitle")}</p>
      </header>

      <Card className="p-4 bg-muted/20 border-border/50">
        <div className="flex flex-col sm:flex-row flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              type="text"
              aria-label={t("mgmt.rankingCenter.searchLabel")}
              placeholder={t("mgmt.rankingCenter.searchPlaceholder")}
              className="pl-8 h-9"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setRankedPage(1);
                setUnrankedPage(1);
              }}
            />
          </div>
          {(searchQuery || personaFocus) && (
            <Button size="sm" variant="ghost" onClick={resetFilters}>
              {t("mgmt.rankingCenter.resetFilters")}
            </Button>
          )}
        </div>
      </Card>

      {personaFocus && (
        <Card className="p-3 border-primary/20 bg-primary/5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-primary font-medium flex items-center gap-2">
              <Info className="h-4 w-4" />
              {filteredRows.length > 0
                ? t("mgmt.league.focusedPersonaFmt", { persona: personaFocus, count: filteredRows.length })
                : t("mgmt.league.focusMissingPersonaFmt", { persona: personaFocus })}
            </p>
            <Button asChild size="sm" variant="outline" className="border-primary/30 hover:bg-primary/10">
              <Link to="/management/rankings?tab=rolling">{t("mgmt.league.showAllPersonas")}</Link>
            </Button>
          </div>
        </Card>
      )}

      {rankedTotal === 0 && rows.length > 0 ? (
        <Card className="p-4" data-testid="rolling-none-ranked">
          <h2 className="text-sm font-semibold text-foreground">{t("mgmt.rankingCenter.noRankedTitle")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("mgmt.rankingCenter.noRankedBody", { count: rows.length })}</p>
        </Card>
      ) : null}

      {rows.length > 0 && savedProposalEmpty(savedProposal, rows) ? (
        <p className="text-xs text-muted-foreground" data-testid="rolling-proposal-empty">
          {t("mgmt.rankingCenter.proposalEmptyNote")}
        </p>
      ) : null}

      {showRankedTable && (
        <Card className="border-border/80 shadow-md">
          <ManagementTableScroll minScrollWidth={1100}>
            <table className="w-full min-w-[1100px] text-sm">
              <thead className="text-left text-xs tracking-wider text-muted-foreground border-b border-border bg-muted/40">
                <tr>
                  <th className="px-3 py-2">{columns.rank}</th>
                  <th className="px-3 py-2">{columns.persona}</th>
                  <th className="px-3 py-2">{columns.tier}</th>
                  <th className="px-3 py-2">{columns.ret}</th>
                  <th className="px-3 py-2">{columns.pnl}</th>
                  <th className="px-3 py-2">{columns.fills}</th>
                  <th className="px-3 py-2">{columns.asOf}</th>
                  <th className="px-3 py-2">{columns.proposal}</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {rankedSlice.map((r) => {
                  const pnl = fmtTwd(r.pnl, r.currency);
                  const components = r.components && typeof r.components === "object" ? Object.entries(r.components) : [];
                  const isOpen = expanded === r.personaId;
                  return (
                    <Fragment key={r.personaId}>
                      <tr className="border-b border-border/50 hover:bg-muted/10 transition-colors">
                        <td className="px-3 py-3 font-mono font-semibold">#{r.currentRank}</td>
                        <td className="px-3 py-3">{personaCell(r, reasonLines(t, r, { unranked: false }))}</td>
                        <td className="px-3 py-3">{tierCell(r)}</td>
                        <td className="px-3 py-3 font-mono">{fmtReturnPct(r.returnFraction) ?? noData(columns.ret)}</td>
                        <td className={`px-3 py-3 font-mono font-medium ${typeof r.pnl === "number" && r.pnl < 0 ? "text-rose-500" : ""}`}>{pnl ?? noData(columns.pnl)}</td>
                        <td className="px-3 py-3 font-mono">{fmtCount(r.fillCount) ?? noData(columns.fills)}</td>
                        <td className="px-3 py-3 text-xs">{fmtTaipeiTime(r.asOf) ?? noData(columns.asOf)}</td>
                        <td className="px-3 py-3">{proposalCell(r.personaId)}</td>
                        <td className="px-3 py-3">
                          {components.length > 0 && (
                            <Button size="sm" variant="ghost" onClick={() => setExpanded(isOpen ? null : r.personaId)} aria-expanded={isOpen} className="text-xs">
                              {isOpen ? t("mgmt.rankingCenter.hide") : t("mgmt.rankingCenter.breakdown")}
                            </Button>
                          )}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-muted/20 border-b border-border/40">
                          <td colSpan={9} className="px-4 py-3">
                            <div className="text-xs font-semibold text-muted-foreground border-b border-border/30 pb-1 mb-2">
                              {meta?.formulaVersion
                                ? t("mgmt.rankingCenter.breakdownHeading", { version: meta.formulaVersion })
                                : t("mgmt.rankingCenter.breakdownNoVersion")}
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                              {components.filter(([k]) => k !== "overall_score").map(([k, v]) => (
                                <div key={k} className="flex justify-between bg-muted/10 p-1.5 rounded">
                                  <span className="text-muted-foreground">{t(`mgmt.quarterly.weightKeys.${k.replace(/_score$/, "")}`, { defaultValue: k.replace(/_score$/, "") })}</span>
                                  <span className="font-mono font-semibold">{typeof v === "number" && Number.isFinite(v) ? v.toFixed(1) : noData(k)}</span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {rankedSlice.length === 0 && (
                  <tr>
                    <td className="px-3 py-8 text-center text-muted-foreground" colSpan={9}>
                      {t("mgmt.pulse.noRows")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </ManagementTableScroll>

          <div className="flex items-center justify-between border-t border-border px-4 py-3 bg-muted/20">
            <div className="text-xs text-muted-foreground">
              {t("mgmt.rankingCenter.showing", {
                from: ranked.length === 0 ? 0 : (safeRankedPage - 1) * PAGE_SIZE + 1,
                to: Math.min(safeRankedPage * PAGE_SIZE, ranked.length),
                total: ranked.length,
              })}
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-8 w-8 p-0"
                aria-label={t("ui.pagination.prevAria")}
                title={t("ui.pagination.prevAria")}
                onClick={() => setRankedPage(Math.max(1, safeRankedPage - 1))}
                disabled={safeRankedPage === 1}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="text-xs font-medium px-2">{t("mgmt.rankingCenter.pageOf", { page: safeRankedPage, pages: rankedPages })}</span>
              <Button
                variant="outline"
                size="sm"
                className="h-8 w-8 p-0"
                aria-label={t("ui.pagination.nextAria")}
                title={t("ui.pagination.nextAria")}
                onClick={() => setRankedPage(Math.min(rankedPages, safeRankedPage + 1))}
                disabled={safeRankedPage === rankedPages}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </Card>
      )}

      {unranked.length > 0 && (
        <Card className="border-border/80" data-testid="rolling-unranked">
          <div className="px-4 pt-4">
            <h2 className="text-sm font-semibold text-foreground">{t("mgmt.rankingCenter.unrankedHeading")}</h2>
            <p className="text-xs text-muted-foreground">
              {t("mgmt.rankingCenter.unrankedCount", { count: unranked.length })} · {t("mgmt.rankingCenter.unrankedHint")}
            </p>
          </div>
          <ManagementTableScroll minScrollWidth={900}>
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-left text-xs tracking-wider text-muted-foreground border-b border-border bg-muted/40">
                <tr>
                  <th className="px-3 py-2">{columns.persona}</th>
                  <th className="px-3 py-2">{columns.tier}</th>
                  <th className="px-3 py-2">{columns.reason}</th>
                  <th className="px-3 py-2">{columns.proposal}</th>
                </tr>
              </thead>
              <tbody>
                {unrankedSlice.map((r) => (
                  <tr key={r.personaId} className="border-b border-border/50 align-top">
                    <td className="px-3 py-3">{personaCell(r, [])}</td>
                    <td className="px-3 py-3">{tierCell(r)}</td>
                    <td className="px-3 py-3"><ReasonList lines={reasonLines(t, r, { unranked: true })} /></td>
                    <td className="px-3 py-3">{proposalCell(r.personaId)}</td>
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
    </section>
  );
};

/** True when no visible row has a saved recommendation, so the empty proposal column is explained. */
function savedProposalEmpty(
  savedProposal: ReturnType<typeof useSavedProposals>,
  rows: { personaId: string }[],
): boolean {
  return rows.every((r) => !savedProposal(r.personaId));
}
