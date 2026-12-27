import { Outlet, useLocation } from "react-router-dom";
import { ErrorBoundary } from "@/components/ErrorBoundary";

import { SideNav, type NavGroup } from "@/platform/components/SideNav";

import { FloatingAgentPanel } from "@/management/components/agent/FloatingAgentPanel";
import i18n from "@/i18n";
import { useT } from "@/platform/hooks";
import { MANAGEMENT_SIDEBAR_GROUPS } from "@/management/navigation/managementRouteManifest";
import type { ManagementNavItem } from "@/management/navigation/managementRouteManifest";

export const ManagementLayout = () => {
  const t = useT();
  // MGMT-PERF-IA-001 — sidebar groups/items are a projection of the single
  // typed manifest (managementRouteManifest.ts), which also drives page
  // titles/breadcrumbs, the command palette, and the hosted route
  // acceptance inventory. Do not hand-edit group membership here.
  //
  // PPL-ALLOC-006 folded the standalone persona-league/quarterly-ranking nav
  // entries into Promotion & Allocation tabs; this manifest already collapses
  // those (and portfolio-book/performance-attribution/promotion-allocation)
  // into the Performance Center / Rankings Center / Governance Decisions
  // canonical-center entries below, so no separate change is needed here.
  const toNavItem = (item: ManagementNavItem) => ({
    to: item.to,
    label: t(item.labelKey),
    icon: item.icon,
    dedupeKey: item.dedupeKey,
  });
  const groups: NavGroup[] = MANAGEMENT_SIDEBAR_GROUPS.map((group) => ({
    label: t(group.labelKey),
    items: group.items.filter((item) => item.lifecycle !== "dormant").map(toNavItem),
  })).filter((group) => group.items.length > 0);
  const dormant = MANAGEMENT_SIDEBAR_GROUPS.flatMap((group) => group.items)
    .filter((item) => item.lifecycle === "dormant");
  if (dormant.length) {
    groups.push({
      label: i18n.language === "zh-TW" ? "暫未啟用" : "Dormant pages",
      items: dormant.map(toNavItem),
      collapsible: true,
    });
  }

  return (
    <>
      <SideNav groups={groups} />
      <main
        className="flex h-full min-h-0 w-full flex-1 min-w-0 max-w-full flex-col overflow-y-auto overflow-x-hidden [--page-body-bottom-clearance:5rem] [&_[data-testid=evidence-route-ready]]:pb-[calc(1.5rem+var(--page-body-bottom-clearance))]"
      >
        <ErrorBoundary key={useLocation().pathname} scope="Management page">
          <Outlet />
        </ErrorBoundary>

      </main>
      <FloatingAgentPanel />
    </>
  );
};
