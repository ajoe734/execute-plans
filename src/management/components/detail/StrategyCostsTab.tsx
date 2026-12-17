import { Link, useLocation } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { paperInstrumentLabel, paperReasonLabel, paperSideLabel } from "@/lib/enumLabels";
import { tradeJourneyHref } from "@/management/navigation/tradeJourneyLinks";
import { useT } from "@/platform/hooks";
import { useStrategyPaperResults, type PaperLoader } from "./useStrategyPaperResults";

const taipei = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Taipei", dateStyle: "short", timeStyle: "medium",
});
const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function bookingTime(value: string | null, missing: string) {
  if (!value) return missing;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? taipei.format(date) : missing;
}

export function StrategyCostsTab({ load }: { load: PaperLoader }) {
  const t = useT();
  const location = useLocation();
  const { data, surfaces, message, unavailable } = useStrategyPaperResults(load);
  const label = (key: string) => t(`strategyDetail.paperResults.${key}`);
  if (message || !data) return <Card className="p-5 text-sm" role="status">{message}</Card>;

  const { fills, costs } = data;
  const missing = label("unrecorded");
  const amount = (value: number | null) => value == null ? missing : money.format(value);
  const noRecordedCosts = costs && costs.fills_without_cost_count === costs.history_fill_count;
  const columns = ["trade", "booked", "product", "side", "qty", "price", "fee", "tax", "journey"];
  const metrics: ReadonlyArray<readonly [string, number | null]> = costs ? [
    ["cost", costs.cost_total],
    ["fees", costs.fee_total],
    ["taxes", costs.securities_tax_total + costs.futures_tax_total + costs.other_tax_total],
    ["securities", costs.securities_tax_total],
    ["futures", costs.futures_tax_total],
    ...(costs.other_tax_total ? [["other", costs.other_tax_total] as const] : []),
    ["avg", costs.avg_fee_bps],
  ] : [];

  return (
    <div className="min-w-0 space-y-3 text-sm">
      {data.slippage.status === "not_modeled" && <p className="text-muted-foreground">{label("slippage")}</p>}
      {costs?.matches_ledger === false && (
        <p role="alert" className="text-status-warning">{t("strategyDetail.paperResults.mismatch", {
          history: amount(costs.cost_total), fills: costs.history_fill_count,
          ledger: amount(costs.ledger_total_costs), countLedger: costs.ledger_fill_count,
        })}</p>
      )}
      {!fills || !costs ? (
        <Card className="p-5" role="status">{unavailable(surfaces?.paper_account_history?.reason ?? data.reason)}</Card>
      ) : !fills.length ? (
        <Card className="p-5" role="status">{label("emptyCosts")}</Card>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
            {metrics.map(([key, value]) => (
              <Card key={key} className="p-3">
                <dt className="text-xs text-muted-foreground">{label(key)}</dt>
                <dd className="mt-1 break-words text-lg font-semibold tabular-nums">{noRecordedCosts ? missing : amount(value)}</dd>
              </Card>
            ))}
          </dl>
          {costs.fills_without_cost_count > 0 && (
            <p className="text-status-warning">{t("strategyDetail.paperResults.missing", { n: costs.fills_without_cost_count })}</p>
          )}
          {costs.matches_ledger === null && (
            <p role="status">{t("strategyDetail.paperResults.unverified", {
              reason: paperReasonLabel(surfaces?.paper_ledger_facts?.reason ?? surfaces?.paper_runtime_summary?.reason, t),
            })}</p>
          )}
          <Card className="min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 p-4">
              <h3 className="font-semibold">{t("strategyDetail.paperResults.fills", { n: data.fills_total })}</h3>
              <span className="text-xs text-muted-foreground">{data.account?.currency}</span>
              {data.fills_truncated && <p>{t("strategyDetail.paperResults.truncated", { n: fills.length })}</p>}
            </div>
            <p className="px-4 pb-3 text-xs text-muted-foreground lg:hidden">{label("scroll")}</p>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t("strategyDetail.costsTab")}>
              <table className="w-full whitespace-nowrap text-left tabular-nums [&_td]:px-3 [&_td]:py-3 [&_th]:p-3">
                <thead className="bg-muted text-xs text-muted-foreground">
                  <tr>{columns.map((key) => (
                    <th scope="col" key={key} className={["qty", "price", "fee", "tax"].includes(key) ? "text-right" : ""}>
                      {label(key)}
                    </th>
                  ))}</tr>
                </thead>
                <tbody>
                  {fills.map((fill, index) => (
                    <tr className="border-t hover:bg-muted/40" key={`${fill.journey_id}-${index}`}>
                      <td>{fill.trade_session ?? missing}</td>
                      <td>{bookingTime(fill.booked_at, missing)}</td>
                      <td title={fill.instrument_id ?? undefined}>
                        {fill.symbol?.split(".")[0]} {paperInstrumentLabel(fill.instrument_kind, t)}
                        {fill.contract_month && ` ${fill.contract_month.replace(/^(\d{4})(\d{2})$/, "$1-$2")}`}
                      </td>
                      <td>{paperSideLabel(fill.side, t)}</td>
                      <td className="text-right">{fill.quantity ?? missing}</td>
                      <td className="text-right">{fill.price ?? missing}</td>
                      <td className="text-right">{fill.cost_recorded ? amount(fill.fee) : missing}</td>
                      <td className="text-right">{fill.cost_recorded ? amount(fill.tax) : missing}</td>
                      <td>{fill.journey_id ? (
                        <Link className="text-primary underline underline-offset-4"
                          to={tradeJourneyHref(location, { journeyId: fill.journey_id })}>
                          {label("view")}
                        </Link>
                      ) : missing}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
