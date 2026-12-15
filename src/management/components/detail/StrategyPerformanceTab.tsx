import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import type { StrategyEquityPoint } from "@/lib/bff-v1";
import { paperReasonLabel } from "@/lib/enumLabels";
import { useT } from "@/platform/hooks";
import { useStrategyPaperResults, type PaperLoader } from "./useStrategyPaperResults";

const periods = ["day", "week", "month"] as const;
type Period = typeof periods[number];

// Sessions are Taipei calendar dates. Compare Monday-based weeks in UTC date
// arithmetic so the browser's time zone cannot move a session to Sunday.
function periodKey(session: string, period: Period) {
  if (period === "month") return session.slice(0, 7);
  const date = new Date(session);
  if (!Number.isFinite(date.getTime())) return session;
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

function periodEnd(rows: StrategyEquityPoint[], period: Period) {
  if (period === "day") return rows;
  return rows.filter((row, i) => i === rows.length - 1 ||
    periodKey(row.session, period) !== periodKey(rows[i + 1].session, period));
}

const amount = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function EquityChart({ rows, currency }: { rows: StrategyEquityPoint[]; currency?: string }) {
  const t = useT();
  const points = rows.map(row => ({
    ...row, percent: row.return_on_initial_cash == null ? null : row.return_on_initial_cash * 100,
  }));
  const gaps = points.filter(p => p.percent == null);
  const flat = !gaps.length && points.length > 1 && points.every(p => p.percent === points[0].percent);
  const last = points[points.length - 1];
  const label = (key: string) => t(`strategyDetail.paperResults.${key}`);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-medium">{label("return")}</h3>
        {last.percent != null && <strong className="text-xl tabular-nums">{last.percent.toFixed(2)}%</strong>}
        <span className="text-xs text-muted-foreground">{last.session}</span>
      </div>
      {flat && <p className="text-sm text-muted-foreground">{label("flat")}</p>}
      {gaps.length > 0 && <p role="status" className="text-sm">{t("strategyDetail.paperResults.missingPoints", {
        n: gaps.length, reason: paperReasonLabel(gaps[0].null_reason, t),
      })}</p>}
      {gaps.length < points.length && (
        <div className="h-64 min-w-0 text-xs" role="img" aria-label={label("return")}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 12, right: 20, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
              <XAxis dataKey="session" tickFormatter={s => s.slice(5)} minTickGap={18}
                padding={{ left: 12, right: 12 }} tickLine={false} />
              <YAxis unit="%" width={58} domain={["dataMin - 0.5", "dataMax + 0.5"]}
                tickFormatter={v => String(+v.toFixed(2))} axisLine={false} tickLine={false} />
              <Tooltip filterNull={false} content={({ active, payload }) => {
                const point: typeof points[number] | undefined = payload?.[0]?.payload;
                if (!active || !point) return null;
                return (
                  <Card className="space-y-1 p-3 text-xs tabular-nums">
                    <strong>{point.session}</strong>
                    {point.percent == null ? <p>{paperReasonLabel(point.null_reason, t)}</p> : (
                      <>
                        <p>{label("equity")} {currency} {amount.format(point.equity)}</p>
                        <p>{label("pnl")} {currency} {amount.format(point.pnl)}</p>
                        <p>{label("return")} {point.percent.toFixed(2)}%</p>
                      </>
                    )}
                  </Card>
                );
              }} />
              <Line type="linear" dataKey="percent" stroke="hsl(var(--accent))" strokeWidth={2.5}
                dot={{ r: 3, fill: "hsl(var(--accent))" }} connectNulls={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </>
  );
}

export function StrategyPerformanceTab({ load, benchmarkName }: { load: PaperLoader; benchmarkName?: string }) {
  const t = useT();
  const [period, setPeriod] = useState<Period>("day");
  const { data, surfaces, message, unavailable } = useStrategyPaperResults(load);
  const equity = data?.equity;
  const reason = surfaces?.paper_equity_series?.reason ?? surfaces?.paper_runtime_summary?.reason ?? data?.reason;
  const notice = message || (!equity ? unavailable(reason)
    : !equity.series.length ? t("strategyDetail.paperResults.emptyEquity")
    : !equity.valued_row_count ? unavailable(reason ?? equity.series[0].null_reason) : undefined);

  return (
    <Card className="space-y-4 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{t("phase13.strategy.perf.benchmark")} · {benchmarkName || t("strategyDetail.paperResults.noBenchmark")}</span>
        {data?.account?.currency && <span className="text-xs text-muted-foreground">{data.account.currency}</span>}
      </div>
      {notice ? <p role="status">{notice}</p> : (
        <Tabs value={period} onValueChange={value => setPeriod(value as Period)}>
          <TabsList>
            {periods.map(value => <TabsTrigger key={value} value={value}>{t(`phase13.strategy.perf.${value}`)}</TabsTrigger>)}
          </TabsList>
          <TabsContent value={period} className="mt-4 space-y-2">
            <EquityChart rows={periodEnd(equity.series, period)} currency={data.account?.currency} />
            <p className="text-xs leading-5 text-muted-foreground">
              {t(equity.excluded_row_count ? "strategyDetail.paperResults.start" : "strategyDetail.paperResults.since",
                { date: equity.series_start })}
              {period !== "day" && <> {t("strategyDetail.paperResults.lastSession")}</>}
            </p>
          </TabsContent>
        </Tabs>
      )}
    </Card>
  );
}
