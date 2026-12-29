import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as manifest from "./managementRouteManifest";
import {
  CANONICAL_CENTERS,
  LEGACY_REDIRECTS,
  MANAGEMENT_SIDEBAR_GROUPS,
  RETIRED_CENTER_TABS,
  canonicalCenterUrl,
  isCanonicalCenterPath,
  resolveLegacyRedirect,
} from "./managementRouteManifest";

const ALLOWED_LIFECYCLES = new Set([
  "active",
  "canonical-center",
  "deprecated-redirect",
  "dormant",
  "hidden",
]);

const ALLOWED_OWNER_DOMAINS = new Set([
  "operational-overview",
  "performance-and-risk",
  "ranking-and-governance",
  "research-and-evolution",
  "registry-and-lineage",
  "execution-operations",
  "live-readiness-and-system",
]);

const ALLOWED_EMPTY_DATA_POLICIES = new Set([
  "must-have-data",
  "may-be-empty",
]);

const ALLOWED_WRITE_MODES = new Set([
  "read-only",
  "gated-write",
  "local-preferences",
]);

const ROUTE_CONTRACT_KEYS = [
  "lifecycle",
  "ownerDomain",
  "sourcePaths",
  "emptyDataPolicy",
  "writeMode",
  "maxLatencyMs",
] as const;

type ContractCandidate = Partial<Record<(typeof ROUTE_CONTRACT_KEYS)[number], unknown>>;

function validateRouteContractFields(entry: ContractCandidate, label: string): string[] {
  const errors: string[] = [];

  if (typeof entry.lifecycle !== "string" || !ALLOWED_LIFECYCLES.has(entry.lifecycle)) {
    errors.push(`${label}: invalid lifecycle (${String(entry.lifecycle)})`);
  }

  if (typeof entry.ownerDomain !== "string" || !ALLOWED_OWNER_DOMAINS.has(entry.ownerDomain)) {
    errors.push(`${label}: invalid ownerDomain (${String(entry.ownerDomain)})`);
  }

  if (!Array.isArray(entry.sourcePaths) || entry.sourcePaths.length === 0) {
    errors.push(`${label}: sourcePaths must be a non-empty array`);
  } else {
    const seen = new Set<string>();
    for (const rawPath of entry.sourcePaths) {
      if (typeof rawPath !== "string") {
        errors.push(`${label}: sourcePaths entry must be a string (${String(rawPath)})`);
        continue;
      }
      const trimmed = rawPath.trim();
      if (!trimmed || trimmed !== rawPath) {
        errors.push(`${label}: sourcePaths entry must be non-empty and trimmed (${JSON.stringify(rawPath)})`);
        continue;
      }
      if (trimmed.startsWith("/") || trimmed.includes("..")) {
        errors.push(`${label}: sourcePaths entry must be a safe repo-relative path (${trimmed})`);
        continue;
      }
      if (seen.has(trimmed)) {
        errors.push(`${label}: duplicate sourcePaths entry (${trimmed})`);
        continue;
      }
      seen.add(trimmed);
    }
  }

  if (typeof entry.emptyDataPolicy !== "string" || !ALLOWED_EMPTY_DATA_POLICIES.has(entry.emptyDataPolicy)) {
    errors.push(`${label}: invalid emptyDataPolicy (${String(entry.emptyDataPolicy)})`);
  }

  if (typeof entry.writeMode !== "string" || !ALLOWED_WRITE_MODES.has(entry.writeMode)) {
    errors.push(`${label}: invalid writeMode (${String(entry.writeMode)})`);
  }

  if (
    typeof entry.maxLatencyMs !== "number" ||
    !Number.isInteger(entry.maxLatencyMs) ||
    entry.maxLatencyMs < 500 ||
    entry.maxLatencyMs > 15_000
  ) {
    errors.push(`${label}: invalid maxLatencyMs (${String(entry.maxLatencyMs)})`);
  }

  return errors;
}

function stripCommentsForRouteScan(source: string): string {
  return source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

function extractMountedManagementRoutes(appSource: string): string[] {
  const cleaned = stripCommentsForRouteScan(appSource);
  const found = new Set<string>();

  const mgmtLayoutMarker = '<Route path="/management" element={<ManagementLayoutRoute />}>';
  const layoutStart = cleaned.indexOf(mgmtLayoutMarker);
  const layoutBodyStart = layoutStart >= 0 ? layoutStart + mgmtLayoutMarker.length : -1;
  const layoutEnd = layoutBodyStart >= 0 ? cleaned.indexOf("</Route>", layoutBodyStart) : -1;

  if (layoutBodyStart >= 0 && layoutEnd > layoutBodyStart) {
    const nestedBlock = cleaned.slice(layoutBodyStart, layoutEnd);
    for (const match of nestedBlock.matchAll(/<Route\s+[^>]*?path="([^"]+)"/g)) {
      const subPath = match[1].trim();
      if (!subPath || subPath === "*") continue;
      const normalized = subPath.startsWith("/") ? subPath : `/management/${subPath}`;
      found.add(normalized);
    }
  }

  const outsideSource =
    layoutStart >= 0 && layoutEnd > layoutStart
      ? `${cleaned.slice(0, layoutStart)}\n${cleaned.slice(layoutEnd + "</Route>".length)}`
      : cleaned;

  for (const match of outsideSource.matchAll(/<Route\s+[^>]*?path="(\/management\/[^"]+)"/g)) {
    found.add(match[1].trim());
  }

  return [...found].sort();
}

function findUnregisteredAppRoutes(
  appSource: string,
  manifestModule: typeof manifest,
): string[] {
  const mounted = extractMountedManagementRoutes(appSource);
  const sidebarPaths = new Set(
    manifestModule.MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.to.split("?")[0])),
  );
  const centerPaths = new Set(Object.values(manifestModule.CANONICAL_CENTERS).map((c) => c.path));
  const nonSidebar = (manifestModule as Record<string, unknown>).MANAGEMENT_NON_SIDEBAR_ROUTES as
    | readonly { path: string }[]
    | undefined;
  const nonSidebarPaths = new Set((nonSidebar ?? []).map((r) => r.path));
  const compatRedirects = (manifestModule as Record<string, unknown>).COMPATIBILITY_REDIRECT_ROUTES as
    | readonly { path: string }[]
    | undefined;
  const compatRedirectPaths = new Set((compatRedirects ?? []).map((r) => r.path));

  return mounted.filter((routePath) => {
    if (sidebarPaths.has(routePath)) return false;
    if (centerPaths.has(routePath)) return false;
    if (nonSidebarPaths.has(routePath)) return false;
    if (compatRedirectPaths.has(routePath)) return false;
    if (!routePath.includes(":") && manifestModule.LEGACY_REDIRECTS.some((r) => r.match.test(routePath))) {
      return false;
    }
    return true;
  });
}

function findPathreonTypos(
  sources: readonly { file: string; content: string }[],
): Array<{ file: string; line: number; snippet: string }> {
  const violations: Array<{ file: string; line: number; snippet: string }> = [];
  for (const { file, content } of sources) {
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (/pathreon/i.test(lines[i])) {
        violations.push({ file, line: i + 1, snippet: lines[i].trim() });
      }
    }
  }
  return violations;
}

describe("MGMT-PERF-IA-001 canonical route manifest", () => {
  it("assigns every sidebar item a unique id", () => {
    const ids = MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("assigns every sidebar item a unique label key", () => {
    const labelKeys = MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.labelKey));
    expect(new Set(labelKeys).size).toBe(labelKeys.length);
  });

  it("keeps unwired pages in the sidebar inventory as dormant routes that may be empty", () => {
    const items = MANAGEMENT_SIDEBAR_GROUPS.flatMap((group) => group.items);
    const dormant = items.filter((item) => item.lifecycle === "dormant");
    expect(dormant.map((item) => item.id).sort()).toEqual([
      "consult-rules", "hooks", "mcp", "memory-governance", "permissions", "workflows",
    ]);
    for (const item of dormant) {
      expect(item.emptyDataPolicy, item.id).toBe("may-be-empty");
    }
  });

  it("excludes Knowledge Inbox from sidebar and command palette static entries until sources are connected (FE-KNOWLEDGE-POSTMORTEM-TRUTH-20261125)", () => {
    const items = MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items);
    expect(items.some((i) => i.id === "knowledge")).toBe(false);
    expect(items.some((i) => i.to === "/management/knowledge")).toBe(false);
    expect(items.some((i) => i.labelKey === "nav.knowledge")).toBe(false);
  });

  it("never renders a canonical center twice across the sidebar", () => {
    const centerIds = Object.keys(CANONICAL_CENTERS);
    const toValues = MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.to));
    for (const centerId of centerIds) {
      const path = CANONICAL_CENTERS[centerId as keyof typeof CANONICAL_CENTERS].path;
      const occurrences = toValues.filter((to) => to.startsWith(`${path}?`) || to === path);
      expect(occurrences, `${centerId} should appear exactly once in the sidebar`).toHaveLength(1);
    }
  });

  it("does not duplicate a group label across groups", () => {
    const groupLabels = MANAGEMENT_SIDEBAR_GROUPS.map((g) => g.labelKey);
    expect(new Set(groupLabels).size).toBe(groupLabels.length);
  });

  it("gives every canonical center a tab list containing its default tab", () => {
    for (const center of Object.values(CANONICAL_CENTERS)) {
      expect(center.tabs.some((t) => t.id === center.defaultTab)).toBe(true);
    }
  });

  it("never targets a legacy redirect source as a canonical destination (no redirect loops)", () => {
    for (const rule of LEGACY_REDIRECTS) {
      const canonicalPath = CANONICAL_CENTERS[rule.center].path;
      expect(isCanonicalCenterPath(canonicalPath)).toBe(true);
      // A canonical center path must never itself match another rule's source
      // regexp, otherwise resolving once more could bounce again.
      for (const other of LEGACY_REDIRECTS) {
        expect(other.match.test(canonicalPath)).toBe(false);
      }
    }
  });

  it("assigns redirect-expiry ownership to every compatibility alias", () => {
    for (const rule of LEGACY_REDIRECTS) {
      expect(rule.owner).toBe("management-frontend");
      expect(rule.reviewAfter).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("resolving a legacy redirect twice terminates (second resolution is a no-op)", () => {
    const sampleLegacyPaths = [
      "/management/portfolio-book",
      "/management/performance-attribution",
      "/management/capital",
      "/management/persona-league",
      "/management/quarterly-ranking",
      "/management/capital-pools",
      "/management/capital-live",
      "/management/readiness/capital-binding-live",
      "/management/rebalances",
      "/management/ranking",
      "/management/ranking/formulas",
      "/management/ranking-formulas",
      "/management/promotion-allocation",
    ];
    for (const from of sampleLegacyPaths) {
      const resolved = resolveLegacyRedirect(from, "");
      expect(resolved, `${from} should resolve to a canonical destination`).not.toBeNull();
      const second = resolveLegacyRedirect(resolved!.pathname, resolved!.search);
      expect(second, `${resolved!.pathname} must not itself be a legacy redirect source`).toBeNull();
    }
  });

  it("preserves only allow-listed query context and drops unknown keys", () => {
    const resolved = resolveLegacyRedirect(
      "/management/performance-attribution",
      "?dimension=persona&persona=persona-tw&period=30d&unknown_debug=1",
    );
    expect(resolved).toEqual({
      pathname: "/management/performance",
      search: "?tab=attribution&dimension=persona&persona=persona-tw&period=30d",
    });
  });

  it("preserves Portfolio workflow snake_case context through canonical redirects", () => {
    expect(resolveLegacyRedirect(
      "/management/portfolio-book",
      "?deployment_stage=paper&runtime_id=rt-1&source_status=degraded&stale_telemetry=false&risk_state=missing_binding&persona_id=persona-a&unknown_debug=1",
    )).toEqual({
      pathname: "/management/performance",
      search: "?tab=overview&persona_id=persona-a&deployment_stage=paper&runtime_id=rt-1&source_status=degraded&stale_telemetry=false&risk_state=missing_binding",
    });

    expect(resolveLegacyRedirect(
      "/management/performance-attribution",
      "?persona_id=persona-a&runtime_id=rt-1&dimension=persona&unknown_debug=1",
    )).toEqual({
      pathname: "/management/performance",
      search: "?tab=attribution&dimension=persona&persona_id=persona-a&runtime_id=rt-1",
    });
  });

  it("routes persona-league to the rankings rolling tab with context", () => {
    const resolved = resolveLegacyRedirect("/management/persona-league", "?persona=persona-a&sort=score");
    expect(resolved).toEqual({ pathname: "/management/rankings", search: "?tab=rolling&persona=persona-a&sort=score" });
  });

  it("routes quarterly-ranking to the rankings quarterly tab with context", () => {
    const resolved = resolveLegacyRedirect("/management/quarterly-ranking", "?persona=persona-a&quarter=2026Q3");
    expect(resolved).toEqual({ pathname: "/management/rankings", search: "?tab=quarterly&persona=persona-a&quarter=2026Q3" });
  });

  it("routes bare capital to the performance exposure tab, not governance", () => {
    const resolved = resolveLegacyRedirect("/management/capital", "?pool=pool-a");
    expect(resolved).toEqual({ pathname: "/management/performance", search: "?tab=exposure&pool=pool-a" });
  });

  it("routes capital-pools and rebalances to the governance capital tab", () => {
    expect(resolveLegacyRedirect("/management/capital-pools", "?capital_id=pool-a")).toEqual({
      pathname: "/management/governance-decisions",
      search: "?tab=capital&capital_id=pool-a",
    });
    expect(resolveLegacyRedirect("/management/rebalances", "?rebalance_id=rb-1")).toEqual({
      pathname: "/management/governance-decisions",
      search: "?tab=capital&rebalance_id=rb-1",
    });
    expect(resolveLegacyRedirect("/management/rebalance", "?rebalance_id=rb-1")).toEqual({
      pathname: "/management/governance-decisions",
      search: "?tab=capital&rebalance_id=rb-1",
    });
  });

  it("routes ranking formula aliases to the governance policy tab", () => {
    for (const path of ["/management/ranking", "/management/ranking/formulas", "/management/ranking-formulas"]) {
      expect(resolveLegacyRedirect(path, "?formula_id=rf-1")).toEqual({
        pathname: "/management/governance-decisions",
        search: "?tab=policy&formula_id=rf-1",
      });
    }
  });

  it("routes each promotion-allocation tab to its matrix-defined canonical destination", () => {
    expect(resolveLegacyRedirect("/management/promotion-allocation", "?tab=real-ranking&persona=p1")).toEqual({
      pathname: "/management/rankings",
      search: "?tab=rolling&persona=p1",
    });
    expect(resolveLegacyRedirect("/management/promotion-allocation", "?tab=paper-candidates&persona=p1")).toEqual({
      pathname: "/management/rankings",
      search: "?tab=quarterly&persona=p1",
    });
    expect(resolveLegacyRedirect("/management/promotion-allocation", "?tab=quarterly-capital&capital_id=pool-a")).toEqual({
      pathname: "/management/governance-decisions",
      search: "?tab=capital&capital_id=pool-a",
    });
    expect(resolveLegacyRedirect("/management/promotion-allocation", "?tab=formula-policy&formula_id=rf-1")).toEqual({
      pathname: "/management/governance-decisions",
      search: "?tab=policy&formula_id=rf-1",
    });
    expect(resolveLegacyRedirect("/management/promotion-allocation", "?tab=emergency-actions&capital_id=pool-a")).toEqual({
      pathname: "/management/governance-decisions",
      search: "?tab=capital&capital_id=pool-a",
    });
    // default (no tab) matches the current PromotionAllocationPage default.
    expect(resolveLegacyRedirect("/management/promotion-allocation", "")).toEqual({
      pathname: "/management/rankings",
      search: "?tab=quarterly",
    });
  });

  it("gives governance-decisions exactly the capital and policy tabs with capital as default (FE-GOV-DECISIONS-DROP-RECS-20261201)", () => {
    const center = CANONICAL_CENTERS["governance-decisions"];
    expect(center.tabs.map((t) => t.id)).toEqual(["capital", "policy"]);
    expect(center.defaultTab).toBe("capital");
    expect(canonicalCenterUrl("governance-decisions")).toBe("/management/governance-decisions?tab=capital");
  });

  it("routes the retired governance recommendations tab to the rankings quarterly tab and keeps the persona filter", () => {
    expect(resolveLegacyRedirect(
      "/management/governance-decisions",
      "?tab=recommendations&persona=persona-6507750312870d03a241&unknown_debug=1",
    )).toEqual({
      pathname: "/management/rankings",
      search: "?tab=quarterly&persona=persona-6507750312870d03a241",
    });
    expect(resolveLegacyRedirect("/management/governance-decisions", "?tab=recommendations")).toEqual({
      pathname: "/management/rankings",
      search: "?tab=quarterly",
    });
  });

  it("routes a retired governance recommendations item link to that approval's Human Inbox detail", () => {
    expect(resolveLegacyRedirect(
      "/management/governance-decisions",
      "?tab=recommendations&item=dec-q4-persona-6507750312870d03a241&persona=persona-6507750312870d03a241",
    )).toEqual({
      pathname: "/management/human-inbox/approval%3Adec-q4-persona-6507750312870d03a241",
      search: "",
    });
  });

  it("leaves live governance tabs alone and never loops from a retired-tab destination", () => {
    expect(resolveLegacyRedirect("/management/governance-decisions", "")).toBeNull();
    expect(resolveLegacyRedirect("/management/governance-decisions", "?tab=capital")).toBeNull();
    expect(resolveLegacyRedirect("/management/governance-decisions", "?tab=policy")).toBeNull();
    for (const rule of RETIRED_CENTER_TABS) {
      expect(CANONICAL_CENTERS[rule.center].tabs.some((t) => t.id === rule.tab), rule.id).toBe(false);
      expect(rule.owner).toBe("management-frontend");
      expect(rule.reviewAfter).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const search of [`?tab=${rule.tab}`, `?tab=${rule.tab}&item=x`, `?tab=${rule.tab}&persona=p`]) {
        const first = resolveLegacyRedirect(CANONICAL_CENTERS[rule.center].path, search)!;
        expect(resolveLegacyRedirect(first.pathname, first.search)).toBeNull();
      }
    }
  });

  it("returns null for unrelated paths", () => {
    expect(resolveLegacyRedirect("/management/cockpit", "")).toBeNull();
    expect(resolveLegacyRedirect("/management/performance", "?tab=overview")).toBeNull();
  });

  it("canonicalCenterUrl builds a default-tab url when no tab is given", () => {
    expect(canonicalCenterUrl("performance")).toBe("/management/performance?tab=overview");
    expect(canonicalCenterUrl("rankings", "quarterly")).toBe("/management/rankings?tab=quarterly");
  });
});

describe("FE-MGMT-ZERO-TOKEN-TIER1-GATE-20261226-DEV route contract & guards", () => {
  const repoRoot = process.cwd();
  const appSource = readFileSync(resolve(repoRoot, "src/App.tsx"), "utf8");

  it("declares valid lifecycle, ownerDomain, sourcePaths, emptyDataPolicy, writeMode, and maxLatencyMs for every canonical center and sidebar item", () => {
    const errors: string[] = [];

    for (const center of Object.values(CANONICAL_CENTERS)) {
      const candidate = center as unknown as ContractCandidate;
      errors.push(...validateRouteContractFields(candidate, `center:${center.id}`));
      if (candidate.lifecycle !== "canonical-center") {
        errors.push(`center:${center.id}: lifecycle must be canonical-center`);
      }
      if (Array.isArray(candidate.sourcePaths)) {
        for (const sourcePath of candidate.sourcePaths) {
          if (typeof sourcePath === "string" && !existsSync(resolve(repoRoot, sourcePath))) {
            errors.push(`center:${center.id}: missing sourcePath on disk (${sourcePath})`);
          }
        }
      }
    }

    const sidebarItems = MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items);
    const centerByPath = new Map(Object.values(CANONICAL_CENTERS).map((c) => [c.path, c]));

    for (const item of sidebarItems) {
      const candidate = item as unknown as ContractCandidate;
      errors.push(...validateRouteContractFields(candidate, `sidebar:${item.id}`));
      if (Array.isArray(candidate.sourcePaths)) {
        for (const sourcePath of candidate.sourcePaths) {
          if (typeof sourcePath === "string" && !existsSync(resolve(repoRoot, sourcePath))) {
            errors.push(`sidebar:${item.id}: missing sourcePath on disk (${sourcePath})`);
          }
        }
      }
      const center = centerByPath.get(item.to.split("?")[0]);
      if (center) {
        const centerCandidate = center as unknown as ContractCandidate;
        if (candidate.lifecycle !== "canonical-center") {
          errors.push(`sidebar:${item.id}: canonical center sidebar entry must use lifecycle canonical-center`);
        }
        for (const key of ROUTE_CONTRACT_KEYS) {
          expect(candidate[key], `sidebar:${item.id}.${key} must match center:${center.id}.${key}`).toEqual(
            centerCandidate[key],
          );
        }
      }
    }

    expect(errors).toEqual([]);
  });

  it("declares valid contract fields and existing paths for non-sidebar routes, redirects, and shared shell paths", () => {
    const manifestRecord = manifest as unknown as Record<string, unknown>;
    const nonSidebarRoutes = manifestRecord.MANAGEMENT_NON_SIDEBAR_ROUTES as
      | readonly (ContractCandidate & { id: string; path: string; parentRouteId?: string })[]
      | undefined;
    const compatRedirects = manifestRecord.COMPATIBILITY_REDIRECT_ROUTES as
      | readonly { id: string; path: string; targetPath: string; lifecycle: string; owner: string; reviewAfter: string }[]
      | undefined;
    const sharedShellPaths = manifestRecord.MANAGEMENT_SHARED_SHELL_PATHS as readonly string[] | undefined;
    const sharedShellExcludes = manifestRecord.MANAGEMENT_SHARED_SHELL_EXCLUDES as readonly string[] | undefined;

    expect(Array.isArray(nonSidebarRoutes) && nonSidebarRoutes.length > 0, "MANAGEMENT_NON_SIDEBAR_ROUTES must be defined").toBe(true);
    expect(Array.isArray(compatRedirects) && compatRedirects.length > 0, "COMPATIBILITY_REDIRECT_ROUTES must be defined").toBe(true);
    expect(Array.isArray(sharedShellPaths) && sharedShellPaths.length > 0, "MANAGEMENT_SHARED_SHELL_PATHS must be defined").toBe(true);
    expect(Array.isArray(sharedShellExcludes), "MANAGEMENT_SHARED_SHELL_EXCLUDES must be defined").toBe(true);

    const sidebarIds = new Set(MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id)));
    const errors: string[] = [];

    const nonSidebarIds = new Set<string>();
    const nonSidebarPaths = new Set<string>();
    for (const route of nonSidebarRoutes ?? []) {
      if (nonSidebarIds.has(route.id) || sidebarIds.has(route.id)) {
        errors.push(`non-sidebar:${route.id}: duplicate route id`);
      }
      nonSidebarIds.add(route.id);
      if (nonSidebarPaths.has(route.path)) {
        errors.push(`non-sidebar:${route.id}: duplicate path (${route.path})`);
      }
      nonSidebarPaths.add(route.path);
      errors.push(...validateRouteContractFields(route, `non-sidebar:${route.id}`));
      if (route.parentRouteId && !sidebarIds.has(route.parentRouteId)) {
        errors.push(`non-sidebar:${route.id}: unknown parentRouteId (${route.parentRouteId})`);
      }
      if (Array.isArray(route.sourcePaths)) {
        for (const sourcePath of route.sourcePaths) {
          if (typeof sourcePath === "string" && !existsSync(resolve(repoRoot, sourcePath))) {
            errors.push(`non-sidebar:${route.id}: missing sourcePath on disk (${sourcePath})`);
          }
        }
      }
    }

    for (const rule of LEGACY_REDIRECTS) {
      if ((rule as unknown as ContractCandidate).lifecycle !== "deprecated-redirect") {
        errors.push(`legacy-redirect:${rule.id}: lifecycle must be deprecated-redirect`);
      }
    }

    const compatIds = new Set<string>();
    const compatPaths = new Set<string>();
    for (const redirect of compatRedirects ?? []) {
      if (compatIds.has(redirect.id)) errors.push(`compat-redirect:${redirect.id}: duplicate id`);
      compatIds.add(redirect.id);
      if (compatPaths.has(redirect.path)) errors.push(`compat-redirect:${redirect.id}: duplicate path (${redirect.path})`);
      compatPaths.add(redirect.path);
      if (redirect.lifecycle !== "deprecated-redirect") {
        errors.push(`compat-redirect:${redirect.id}: lifecycle must be deprecated-redirect`);
      }
      if (redirect.owner !== "management-frontend") {
        errors.push(`compat-redirect:${redirect.id}: owner must be management-frontend`);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(redirect.reviewAfter)) {
        errors.push(`compat-redirect:${redirect.id}: invalid reviewAfter (${redirect.reviewAfter})`);
      }
    }

    for (const sharedPath of [...(sharedShellPaths ?? []), ...(sharedShellExcludes ?? [])]) {
      if (!existsSync(resolve(repoRoot, sharedPath))) {
        errors.push(`shared-shell: missing path on disk (${sharedPath})`);
      }
    }

    const unusedSourcePaths = manifestRecord.MANAGEMENT_UNUSED_SOURCE_PATHS as readonly string[] | undefined;
    expect(
      Array.isArray(unusedSourcePaths) && unusedSourcePaths.length > 0,
      "MANAGEMENT_UNUSED_SOURCE_PATHS must be defined and non-empty",
    ).toBe(true);

    const matchesEntryPattern = (filePath: string, pattern: string) =>
      pattern.endsWith("/") ? filePath.startsWith(pattern) : filePath === pattern;

    const allRouteEntries = [
      ...Object.values(CANONICAL_CENTERS).map((c) => ({ label: `center:${c.id}`, sourcePaths: c.sourcePaths })),
      ...MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => ({ label: `sidebar:${i.id}`, sourcePaths: i.sourcePaths }))),
      ...(nonSidebarRoutes ?? []).map((r) => ({
        label: `non-sidebar:${r.id}`,
        sourcePaths: Array.isArray(r.sourcePaths) ? (r.sourcePaths as readonly string[]) : [],
      })),
    ];

    const seenUnused = new Set<string>();
    for (const rawPath of unusedSourcePaths ?? []) {
      if (typeof rawPath !== "string") {
        errors.push(`unused-source: entry must be a string (${String(rawPath)})`);
        continue;
      }
      const trimmed = rawPath.trim();
      if (!trimmed || trimmed !== rawPath) {
        errors.push(`unused-source: entry must be non-empty and trimmed (${JSON.stringify(rawPath)})`);
        continue;
      }
      if (trimmed.startsWith("/") || trimmed.includes("..")) {
        errors.push(`unused-source: entry must be a safe repo-relative path (${trimmed})`);
        continue;
      }
      if (seenUnused.has(trimmed)) {
        errors.push(`unused-source: duplicate entry (${trimmed})`);
        continue;
      }
      seenUnused.add(trimmed);
      if (!existsSync(resolve(repoRoot, trimmed))) {
        errors.push(`unused-source: missing path on disk (${trimmed})`);
      }
      for (const entry of allRouteEntries) {
        for (const sp of entry.sourcePaths) {
          if (typeof sp === "string" && matchesEntryPattern(trimmed, sp)) {
            errors.push(`unused-source: ${trimmed} overlaps ${entry.label} sourcePath (${sp})`);
          }
        }
      }
      const excludedFromShared = (sharedShellExcludes ?? []).some((ex) => matchesEntryPattern(trimmed, ex));
      if (!excludedFromShared) {
        for (const sp of sharedShellPaths ?? []) {
          if (matchesEntryPattern(trimmed, sp)) {
            errors.push(`unused-source: ${trimmed} overlaps shared-shell path (${sp})`);
          }
        }
      }
    }

    expect(errors).toEqual([]);
  });

  it("registers every /management/* route mounted in App.tsx and mounts every manifest route in App.tsx", () => {
    const unregistered = findUnregisteredAppRoutes(appSource, manifest);
    expect(unregistered).toEqual([]);

    const mountedSet = new Set(extractMountedManagementRoutes(appSource));
    const sidebarPaths = MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.to.split("?")[0]));
    const manifestRecord = manifest as unknown as Record<string, unknown>;
    const nonSidebarRoutes = (manifestRecord.MANAGEMENT_NON_SIDEBAR_ROUTES ?? []) as readonly { path: string }[];

    const unmountedSidebar = sidebarPaths.filter((p) => !mountedSet.has(p));
    const unmountedNonSidebar = nonSidebarRoutes.map((r) => r.path).filter((p) => !mountedSet.has(p));
    expect(unmountedSidebar).toEqual([]);
    expect(unmountedNonSidebar).toEqual([]);
  });

  it("contains zero Pathreon typos across the management routing surface", () => {
    const routeDir = resolve(repoRoot, "src/routes/management");
    const routeFiles = readdirSync(routeDir)
      .filter((name) => name.endsWith(".ts") || name.endsWith(".tsx"))
      .sort()
      .map((name) => `src/routes/management/${name}`);

    const filesToScan = [
      "src/management/navigation/managementRouteManifest.ts",
      "src/App.tsx",
      "src/management/ManagementLayout.tsx",
      ...routeFiles,
    ];

    const sources = filesToScan.map((file) => ({
      file,
      content: readFileSync(resolve(repoRoot, file), "utf8"),
    }));

    expect(findPathreonTypos(sources)).toEqual([]);
  });

  it("negative controls: detects missing contract fields, unregistered App.tsx routes, and Pathreon typos", () => {
    const incompleteErrors = validateRouteContractFields(
      {
        lifecycle: "bogus" as unknown,
        ownerDomain: "operational-overview",
        sourcePaths: [],
        emptyDataPolicy: "must-have-data",
        writeMode: "read-only",
        // maxLatencyMs intentionally omitted
      },
      "canary",
    );
    expect(incompleteErrors.some((e) => e.includes("invalid lifecycle"))).toBe(true);
    expect(incompleteErrors.some((e) => e.includes("sourcePaths must be a non-empty array"))).toBe(true);
    expect(incompleteErrors.some((e) => e.includes("invalid maxLatencyMs"))).toBe(true);

    const poisonedApp = appSource.replace(
      '<Route path="cockpit" element={<CockpitRoute />} />',
      '<Route path="cockpit" element={<CockpitRoute />} />\n                <Route path="unregistered-canary" element={<CockpitRoute />} />',
    );
    expect(findUnregisteredAppRoutes(poisonedApp, manifest)).toContain("/management/unregistered-canary");

    const typoHits = findPathreonTypos([
      { file: "canary.ts", content: 'const label = "Pathreon Management Cockpit";' },
    ]);
    expect(typoHits).toEqual([
      { file: "canary.ts", line: 1, snippet: 'const label = "Pathreon Management Cockpit";' },
    ]);
  });

  it("classifies evolution-journal as gated-write and excludes standalone platform pages from shared shell", () => {
    const evolutionJournal = MANAGEMENT_SIDEBAR_GROUPS
      .flatMap((g) => g.items)
      .find((item) => item.id === "evolution-journal");
    expect(evolutionJournal?.writeMode).toBe("gated-write");
    expect(evolutionJournal?.sourcePaths).toContain("src/management/pages/oversight/paperPolicyApproval.ts");
    expect(evolutionJournal?.sourcePaths).toContain("src/management/pages/oversight/_core.tsx");

    expect(manifest.MANAGEMENT_SHARED_SHELL_PATHS).toContain("src/platform/");
    expect(manifest.MANAGEMENT_SHARED_SHELL_EXCLUDES).toContain("src/platform/pages/");
  });

  it("classifies loops-execution and incident-detail sub-routes as gated-write alongside their parents", () => {
    const sidebarItems = MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items);
    const loopsParent = sidebarItems.find((item) => item.id === "loops");
    const incidentsParent = sidebarItems.find((item) => item.id === "incidents");
    const loopsExecution = manifest.MANAGEMENT_NON_SIDEBAR_ROUTES.find((r) => r.id === "loops-execution");
    const incidentDetail = manifest.MANAGEMENT_NON_SIDEBAR_ROUTES.find((r) => r.id === "incident-detail");

    expect(loopsParent?.writeMode).toBe("gated-write");
    expect(loopsExecution).toMatchObject({
      id: "loops-execution",
      path: "/management/loops/execution",
      parentRouteId: "loops",
      writeMode: "gated-write",
    });
    expect(loopsExecution?.sourcePaths).toContain("src/management/pages/v5/ExecutionLoop.tsx");
    expect(loopsExecution?.sourcePaths).toContain("src/management/pages/v5/LoopRunDrawer.tsx");

    expect(incidentsParent?.writeMode).toBe("gated-write");
    expect(incidentDetail).toMatchObject({
      id: "incident-detail",
      path: "/management/incidents/:id",
      parentRouteId: "incidents",
      writeMode: "gated-write",
    });
    expect(incidentDetail?.sourcePaths).toContain("src/management/pages/IncidentDetail.tsx");
  });

  it("maps ResearchReasonText, researchPresentation, and meetingDisplay only to their actual consuming routes", () => {
    const sidebarItems = MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items);
    const nonSidebarRoutes = manifest.MANAGEMENT_NON_SIDEBAR_ROUTES;

    const sidebarWith = (sourcePath: string) =>
      sidebarItems.filter((item) => item.sourcePaths.includes(sourcePath)).map((item) => item.id);
    const nonSidebarWith = (sourcePath: string) =>
      nonSidebarRoutes.filter((route) => route.sourcePaths.includes(sourcePath)).map((route) => route.id);

    expect(sidebarWith("src/management/pages/ResearchReasonText.tsx")).toEqual(["experiments"]);
    expect(nonSidebarWith("src/management/pages/ResearchReasonText.tsx")).toEqual(["experiment-detail"]);

    expect(sidebarWith("src/management/pages/researchPresentation.ts")).toEqual([
      "human-inbox",
      "meetings",
      "experiments",
      "alpha-factory",
      "personas",
    ]);
    expect(sidebarWith("src/management/pages/meetings/meetingDisplay.ts")).toEqual([
      "human-inbox",
      "meetings",
      "experiments",
      "alpha-factory",
      "personas",
    ]);

    for (const excludedId of ["evolution", "strategies"]) {
      const route = sidebarItems.find((item) => item.id === excludedId);
      expect(route?.sourcePaths).not.toContain("src/management/pages/ResearchReasonText.tsx");
      expect(route?.sourcePaths).not.toContain("src/management/pages/researchPresentation.ts");
      expect(route?.sourcePaths).not.toContain("src/management/pages/meetings/meetingDisplay.ts");
    }
  });

  it("includes exact bootstrap entry paths index.html, public/runtime-config.js, and src/main.tsx in shared shell", () => {
    for (const entryPath of ["index.html", "public/runtime-config.js", "src/main.tsx"]) {
      expect(manifest.MANAGEMENT_SHARED_SHELL_PATHS).toContain(entryPath);
    }
    expect(manifest.MANAGEMENT_SHARED_SHELL_EXCLUDES).not.toContain("index.html");
    expect(manifest.MANAGEMENT_SHARED_SHELL_EXCLUDES).not.toContain("public/runtime-config.js");
  });

  it("separates unused/unmounted management and OODA sources from mounted route sourcePaths", () => {
    const unused = [
      "src/management/pages/oversight/EmergencyActionsPanel.tsx",
      "src/management/pages/oversight/CapitalBindingLiveReadiness.tsx",
      "src/management/pages/oversight/personaFleetActionLabels.ts",
      "src/management/components/cockpit/PersonaLeagueSnapshot.tsx",
      "src/management/components/ooda/OodaPacketDrawer.tsx",
      "src/lib/ooda/packets.ts",
    ];
    for (const unusedPath of unused) {
      expect(manifest.MANAGEMENT_UNUSED_SOURCE_PATHS).toContain(unusedPath);
    }

    const sidebarItems = MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items);
    const govDecisions = CANONICAL_CENTERS["governance-decisions"];
    expect(govDecisions.sourcePaths).not.toContain("src/management/pages/oversight/EmergencyActionsPanel.tsx");
    expect(govDecisions.sourcePaths).not.toContain("src/management/pages/oversight/CapitalBindingLiveReadiness.tsx");

    const personaFleet = sidebarItems.find((item) => item.id === "persona-fleet");
    expect(personaFleet?.sourcePaths).not.toContain("src/management/pages/oversight/personaFleetActionLabels.ts");

    const cockpit = sidebarItems.find((item) => item.id === "cockpit");
    expect(cockpit?.sourcePaths).not.toContain("src/management/components/cockpit/");
    expect(cockpit?.sourcePaths).not.toContain("src/management/components/cockpit/PersonaLeagueSnapshot.tsx");
    for (const activeCockpitComponent of [
      "src/management/components/cockpit/CockpitAttention.tsx",
      "src/management/components/cockpit/CockpitToday.tsx",
      "src/management/components/cockpit/DataSourceHealthSnapshot.tsx",
      "src/management/components/cockpit/QuarterlyRankingCountdown.tsx",
      "src/management/components/cockpit/SystemStateStrip.tsx",
      "src/management/components/cockpit/TotalCapitalSnapshot.tsx",
      "src/management/components/cockpit/TradingCompetition.tsx",
    ]) {
      expect(cockpit?.sourcePaths).toContain(activeCockpitComponent);
    }

    const personaIntent = sidebarItems.find((item) => item.id === "persona-intent");
    const personaIntentDetail = manifest.MANAGEMENT_NON_SIDEBAR_ROUTES.find((r) => r.id === "persona-intent-detail");
    for (const entry of [personaIntent, personaIntentDetail]) {
      expect(entry?.sourcePaths).not.toContain("src/management/components/ooda/");
      expect(entry?.sourcePaths).not.toContain("src/management/components/ooda/OodaPacketDrawer.tsx");
      expect(entry?.sourcePaths).not.toContain("src/lib/ooda/packets.ts");
    }
  });

  it("maps governance-queue to operations.tsx only and excludes unused phase2.tsx barrel", () => {
    const governanceQueue = MANAGEMENT_SIDEBAR_GROUPS
      .flatMap((g) => g.items)
      .find((item) => item.id === "governance-queue");
    expect(governanceQueue?.sourcePaths).toContain("src/routes/management/operations.tsx");
    expect(governanceQueue?.sourcePaths).not.toContain("src/routes/management/phase2.tsx");
  });
});
