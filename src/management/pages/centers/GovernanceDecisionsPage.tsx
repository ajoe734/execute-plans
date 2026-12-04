// MGMT-PERF-IA-001/005 — canonical Governance Decisions shell.
//
// Tabs: `capital` (default) and `policy`. `capital` shows the Human Inbox
// queue scoped to capital/access decisions above the existing pool and
// rebalance lists; `policy` mounts the ranking-formula list. Neither tab
// ever renders an apply/approve control: every decision and its receipt
// lives on the linked Human Gate detail page (HumanGateDetail.tsx), never
// here — see the shared-product constraint "no analysis or ranking page
// directly mutates live state".
//
// FE-GOV-DECISIONS-DROP-RECS-20261201 — why there is no `recommendations`
// tab any more. The 2026-07-11 IA spec (Pantheon docs/04/
// pantheon_management_performance_ranking_ia_gap_2026-07-11 and
// MGMT-PERF-IA-005) gave this page's `recommendations` tab the
// recommendation -> Human Review -> apply-receipt lifecycle that followed a
// ranking. Since 2026-10-03 (PERSONA-OWNER-READBACK-20261002) the
// persona-evaluator agent writes the recommendations itself and a
// Governance ApprovalDecision is the only approval record; the Rankings
// Center quarterly tab shows each persona's recommendation with its
// proposal status, and Human Inbox (`approval:<decision_id>`) holds the
// pending decisions. The tab filtered Human Inbox kinds
// (`ranking_recommendation`, `promotion_review`) that no BFF source emits,
// so it was always empty and duplicated those two pages. The operator
// removed it on 2026-12-01 so that one page answers each question. Old
// `?tab=recommendations` links are resolved by RETIRED_CENTER_TABS in
// managementRouteManifest.ts (Rankings Center quarterly tab, or the
// approval's Human Inbox detail when `item=` is present).
import { useLocation, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CANONICAL_CENTERS, resolveLegacyRedirect } from "@/management/navigation/managementRouteManifest";
import { CapitalPoolsList, RankingFormulasList, RebalancesList } from "@/management/pages/Lists";
import { ManagementCanonicalRedirect } from "@/routes/management/managementCanonicalRedirect";
import { GovernanceDecisionQueue } from "./GovernanceDecisionQueue";

const CENTER = CANONICAL_CENTERS["governance-decisions"];
const TAB_IDS = CENTER.tabs.map((tab) => tab.id);

function normalizeTab(value: string | null): string {
  return value && (TAB_IDS as string[]).includes(value) ? value : CENTER.defaultTab;
}

const CapitalTab = () => (
  <div className="space-y-6">
    <GovernanceDecisionQueue
      kinds={["capital_breach", "policy_violation", "rollback_request", "broker_disconnect", "sentinel"]}
      titleKey="governanceDecisions.queue.capitalTitle"
      subtitleKey="governanceDecisions.queue.capitalSubtitle"
    />
    <CapitalPoolsList />
    <RebalancesList />
  </div>
);

export const GovernanceDecisionsPage = () => {
  const { pathname, search } = useLocation();
  // A retired tab (`?tab=recommendations`) is forwarded by the manifest
  // instead of silently falling back to the default tab.
  if (resolveLegacyRedirect(pathname, search)) return <ManagementCanonicalRedirect />;
  return <GovernanceDecisionsTabs />;
};

const GovernanceDecisionsTabs = () => {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const activeTab = normalizeTab(params.get("tab"));

  const setActiveTab = (tab: string) => {
    const next = new URLSearchParams(params);
    next.set("tab", normalizeTab(tab));
    setParams(next, { replace: true });
  };

  return (
    <section className="p-6 space-y-4" aria-label={t("governanceDecisions.title")}>
      <header>
        <h1 className="text-2xl font-semibold text-foreground">{t("governanceDecisions.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("governanceDecisions.subtitle")}</p>
      </header>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="flex h-auto flex-wrap justify-start">
          {CENTER.tabs.map((tab) => (
            <TabsTrigger key={tab.id} value={tab.id}>
              {t(tab.labelKey)}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="capital" className="m-0">
          <CapitalTab />
        </TabsContent>
        <TabsContent value="policy" className="m-0">
          <RankingFormulasList />
        </TabsContent>
      </Tabs>
    </section>
  );
};
