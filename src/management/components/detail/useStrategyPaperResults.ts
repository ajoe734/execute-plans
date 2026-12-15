import { useEffect, useMemo, useState } from "react";
import { bffV1, type StrategyPaperResults } from "@/lib/bff-v1";
import { paperReasonLabel } from "@/lib/enumLabels";
import { useT } from "@/platform/hooks";

export type PaperLoader = () => Promise<StrategyPaperResults>;

// Owned by the detail page, including while Radix unmounts an inactive panel.
// Neither a module cache nor a request on the overview.
export function usePaperLoader(strategyId: string): PaperLoader {
  return useMemo(() => {
    let request: Promise<StrategyPaperResults> | undefined;
    return () => request ??= bffV1.strategyPaperResults.get(strategyId);
  }, [strategyId]);
}

export function useStrategyPaperResults(load: PaperLoader) {
  const t = useT();
  const [state, setState] = useState<{ load: PaperLoader; result: StrategyPaperResults | null }>();
  useEffect(() => {
    let current = true;
    const finish = (result: StrategyPaperResults | null) => {
      if (current) setState({ load, result });
    };
    load().then(finish, () => finish(null));
    return () => { current = false; };
  }, [load]);

  const result = state?.load === load ? state.result : undefined;
  const unavailable = (reason?: string | null) =>
    t("strategyDetail.paperResults.unavailable", { reason: paperReasonLabel(reason, t) });
  const message = result === undefined ? t("strategyDetail.paperResults.loading")
    : result === null ? unavailable()
    : result.data.status === "empty" ? paperReasonLabel(result.data.reason, t)
    : undefined;
  return { data: result?.data, surfaces: result?.meta.surfaces, message, unavailable };
}
