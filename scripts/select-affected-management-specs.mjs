#!/usr/bin/env node
// FE-MGMT-ZERO-TOKEN-TIER1-GATE-20261226-DEV
// Selects the minimal affected management routes from git diff paths using the
// canonical frontend manifest (src/management/navigation/managementRouteManifest.ts).
// Uses the same bare-Node tsImport pattern as scripts/lib/management-routes.mjs
// so this script never maintains a second route list.

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";

const SELF_PATH = "scripts/select-affected-management-specs.mjs";

export async function loadManagementRouteManifest() {
  return tsImport(
    "../src/management/navigation/managementRouteManifest.ts",
    import.meta.url,
  );
}

export function normalizeRepoPath(rawPath) {
  return String(rawPath ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "");
}

export function isTestOnlyPath(rawPath) {
  const normalized = normalizeRepoPath(rawPath);
  if (!normalized) return false;
  return (
    /(?:^|\/)(?:__tests__|__fixtures__|__evidence__)\//.test(normalized) ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(normalized)
  );
}

function matchesPattern(filePath, pattern) {
  const normalizedFile = normalizeRepoPath(filePath);
  const normalizedPattern = normalizeRepoPath(pattern);
  if (!normalizedFile || !normalizedPattern) return false;
  if (normalizedPattern.endsWith("/")) {
    return normalizedFile.startsWith(normalizedPattern);
  }
  return normalizedFile === normalizedPattern;
}

function matchesAnyPattern(filePath, patterns) {
  return patterns.some((pattern) => matchesPattern(filePath, pattern));
}

function normalizeChangeRecord(input) {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (trimmed.includes("\t")) {
      const parts = trimmed.split("\t");
      const status = parts[0].trim();
      const code = status[0] ?? "M";
      if ((code === "R" || code === "C") && parts.length >= 3) {
        return {
          status,
          oldPath: normalizeRepoPath(parts[1]),
          path: normalizeRepoPath(parts[2]),
        };
      }
      if (parts.length >= 2) {
        return {
          status,
          oldPath: null,
          path: normalizeRepoPath(parts[1]),
        };
      }
    }
    return {
      status: "M",
      oldPath: null,
      path: normalizeRepoPath(trimmed),
    };
  }
  if (input && typeof input === "object") {
    const path = normalizeRepoPath(input.path ?? input.newPath ?? "");
    const oldPath = input.oldPath ? normalizeRepoPath(input.oldPath) : null;
    if (!path && !oldPath) return null;
    return {
      status: String(input.status ?? "M").trim() || "M",
      oldPath: oldPath || null,
      path: path || oldPath,
    };
  }
  return null;
}

export function parseGitDiffNameStatus(rawOutput, { nulDelimited = false } = {}) {
  if (!rawOutput) return [];
  const records = [];

  if (nulDelimited) {
    const tokens = rawOutput.split("\0");
    let i = 0;
    while (i < tokens.length) {
      const token = tokens[i++];
      if (!token) continue;
      const status = token.trim();
      const code = status[0];
      if (code === "R" || code === "C") {
        const oldPath = normalizeRepoPath(tokens[i++] ?? "");
        const newPath = normalizeRepoPath(tokens[i++] ?? "");
        if (oldPath || newPath) {
          records.push({ status, oldPath: oldPath || null, path: newPath || oldPath });
        }
      } else {
        const filePath = normalizeRepoPath(tokens[i++] ?? "");
        if (filePath) {
          records.push({ status, oldPath: null, path: filePath });
        }
      }
    }
    return records;
  }

  for (const line of rawOutput.split(/\r?\n/)) {
    const record = normalizeChangeRecord(line);
    if (record) records.push(record);
  }
  return records;
}

export function getChangedPathsFromGit({
  baseRef = "origin/dev",
  headRef = "HEAD",
  cwd = process.cwd(),
} = {}) {
  const args = ["diff", "--name-status", "--find-renames", "-z", `${baseRef}...${headRef}`];
  try {
    const stdout = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return parseGitDiffNameStatus(stdout, { nulDelimited: true });
  } catch (error) {
    const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr).trim() : "";
    throw new Error(
      `Failed to read git diff (${baseRef}...${headRef}): ${stderr || (error instanceof Error ? error.message : String(error))}`,
    );
  }
}

function buildRouteDescriptor(entry, kind, targetPath, parentRouteId = null) {
  return {
    id: entry.id,
    path: targetPath,
    kind,
    parentRouteId,
    lifecycle: entry.lifecycle,
    ownerDomain: entry.ownerDomain,
    emptyDataPolicy: entry.emptyDataPolicy,
    writeMode: entry.writeMode,
    maxLatencyMs: entry.maxLatencyMs,
  };
}

function sortedUnique(values) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

export function selectAffectedManagementRoutes(changedInputs, manifest) {
  const sidebarItems = manifest.MANAGEMENT_SIDEBAR_GROUPS.flatMap((group) => group.items);
  const canonicalCenters = Object.values(manifest.CANONICAL_CENTERS ?? {});
  const nonSidebarRoutes = manifest.MANAGEMENT_NON_SIDEBAR_ROUTES ?? [];
  const sharedShellPaths = [...(manifest.MANAGEMENT_SHARED_SHELL_PATHS ?? []), SELF_PATH];
  const sharedShellExcludes = manifest.MANAGEMENT_SHARED_SHELL_EXCLUDES ?? [];
  const unusedSourcePaths = manifest.MANAGEMENT_UNUSED_SOURCE_PATHS ?? [];

  const canonicalOrder = [];
  const descriptorById = new Map();
  const centerByPath = new Map(canonicalCenters.map((center) => [center.path, center]));

  for (const item of sidebarItems) {
    if (!descriptorById.has(item.id)) {
      canonicalOrder.push(item.id);
      descriptorById.set(item.id, buildRouteDescriptor(item, "sidebar", item.to));
    }
  }

  const fullMatrixIds = [...canonicalOrder];

  for (const route of nonSidebarRoutes) {
    if (!route.parentRouteId && !descriptorById.has(route.id)) {
      canonicalOrder.push(route.id);
      descriptorById.set(route.id, buildRouteDescriptor(route, "non-sidebar", route.path));
    }
  }

  const sourceEntries = [];
  for (const item of sidebarItems) {
    const center = centerByPath.get(item.to.split("?")[0]);
    const patterns = new Set([
      ...(item.sourcePaths ?? []),
      ...(center?.sourcePaths ?? []),
    ]);
    sourceEntries.push({ targetId: item.id, patterns: [...patterns] });
  }
  for (const route of nonSidebarRoutes) {
    const targetId = route.parentRouteId && descriptorById.has(route.parentRouteId)
      ? route.parentRouteId
      : route.id;
    sourceEntries.push({ targetId, patterns: [...(route.sourcePaths ?? [])] });
  }

  const matchedIds = new Set();
  const sharedTriggers = [];
  const unmappedManagementPaths = [];
  const unusedPaths = [];
  const ignoredPaths = [];
  const consideredPaths = [];

  for (const rawInput of changedInputs ?? []) {
    const record = normalizeChangeRecord(rawInput);
    if (!record) continue;

    const candidatePaths = [...new Set([record.oldPath, record.path].filter(Boolean))];
    if (candidatePaths.length === 0) continue;

    const nonTestPaths = candidatePaths.filter((p) => !isTestOnlyPath(p));
    if (nonTestPaths.length === 0) {
      ignoredPaths.push(...candidatePaths);
      continue;
    }

    consideredPaths.push(...nonTestPaths);

    let recordMatchedShared = false;
    let recordMatchedRoute = false;
    const pathMatchedUnused = new Set();

    for (const filePath of nonTestPaths) {
      const excluded = matchesAnyPattern(filePath, sharedShellExcludes);
      if (!excluded && matchesAnyPattern(filePath, sharedShellPaths)) {
        sharedTriggers.push(filePath);
        recordMatchedShared = true;
      }

      if (matchesAnyPattern(filePath, unusedSourcePaths)) {
        unusedPaths.push(filePath);
        pathMatchedUnused.add(filePath);
        continue;
      }

      for (const entry of sourceEntries) {
        if (matchesAnyPattern(filePath, entry.patterns)) {
          matchedIds.add(entry.targetId);
          recordMatchedRoute = true;
        }
      }
    }

    if (!recordMatchedShared && !recordMatchedRoute) {
      for (const filePath of nonTestPaths) {
        if (filePath.startsWith("src/management/") && !pathMatchedUnused.has(filePath)) {
          unmappedManagementPaths.push(filePath);
        }
      }
    }
  }

  const orderIndex = new Map(canonicalOrder.map((id, index) => [id, index]));
  const normalizedSharedTriggers = sortedUnique(sharedTriggers);
  const normalizedUnmapped = sortedUnique(unmappedManagementPaths);
  const normalizedUnused = sortedUnique(unusedPaths);
  const normalizedIgnored = sortedUnique(ignoredPaths);
  const normalizedConsidered = sortedUnique(consideredPaths);

  const resolveFullSelection = () => {
    const routeIds = [...new Set([...fullMatrixIds, ...matchedIds])].sort(
      (a, b) =>
        (orderIndex.get(a) ?? Number.MAX_SAFE_INTEGER) -
        (orderIndex.get(b) ?? Number.MAX_SAFE_INTEGER),
    );
    return {
      routeIds,
      routes: routeIds.map((id) => descriptorById.get(id)),
    };
  };

  if (normalizedSharedTriggers.length > 0) {
    const full = resolveFullSelection();
    return {
      mode: "full",
      reason: "shared-surface-changed",
      routeIds: full.routeIds,
      routes: full.routes,
      changedPaths: normalizedConsidered,
      sharedTriggers: normalizedSharedTriggers,
      unmappedManagementPaths: normalizedUnmapped,
      unusedPaths: normalizedUnused,
      ignoredPaths: normalizedIgnored,
    };
  }

  if (normalizedUnmapped.length > 0) {
    const full = resolveFullSelection();
    return {
      mode: "full",
      reason: "unmapped-management-source",
      routeIds: full.routeIds,
      routes: full.routes,
      changedPaths: normalizedConsidered,
      sharedTriggers: normalizedSharedTriggers,
      unmappedManagementPaths: normalizedUnmapped,
      unusedPaths: normalizedUnused,
      ignoredPaths: normalizedIgnored,
    };
  }

  if (matchedIds.size > 0) {
    const routeIds = [...matchedIds].sort(
      (a, b) => (orderIndex.get(a) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(b) ?? Number.MAX_SAFE_INTEGER),
    );
    return {
      mode: "affected",
      reason: "route-source-changed",
      routeIds,
      routes: routeIds.map((id) => descriptorById.get(id)),
      changedPaths: normalizedConsidered,
      sharedTriggers: normalizedSharedTriggers,
      unmappedManagementPaths: normalizedUnmapped,
      unusedPaths: normalizedUnused,
      ignoredPaths: normalizedIgnored,
    };
  }

  return {
    mode: "none",
    reason: "no-management-routes-affected",
    routeIds: [],
    routes: [],
    changedPaths: normalizedConsidered,
    sharedTriggers: normalizedSharedTriggers,
    unmappedManagementPaths: normalizedUnmapped,
    unusedPaths: normalizedUnused,
    ignoredPaths: normalizedIgnored,
  };
}

function parseArgs(argv) {
  const options = {
    baseRef: "origin/dev",
    headRef: "HEAD",
    cwd: process.cwd(),
    format: "json",
    files: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base") {
      options.baseRef = argv[++i];
    } else if (arg === "--head") {
      options.headRef = argv[++i];
    } else if (arg === "--cwd") {
      options.cwd = argv[++i];
    } else if (arg === "--format") {
      options.format = argv[++i];
    } else if (arg === "--files") {
      const raw = argv[++i] ?? "";
      options.files = options.files ?? [];
      for (const piece of raw.split(",")) {
        if (piece.trim()) options.files.push(piece.trim());
      }
    } else if (arg === "--file") {
      const raw = argv[++i] ?? "";
      options.files = options.files ?? [];
      if (raw.trim()) options.files.push(raw.trim());
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!["json", "csv", "lines"].includes(options.format)) {
    throw new Error(`Unsupported --format value: ${options.format} (expected json, csv, or lines)`);
  }

  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const manifest = await loadManagementRouteManifest();
  const changed = options.files !== null
    ? options.files
    : getChangedPathsFromGit({
        baseRef: options.baseRef,
        headRef: options.headRef,
        cwd: options.cwd,
      });

  const result = selectAffectedManagementRoutes(changed, manifest);
  if (options.format === "json") {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (options.format === "csv") {
    process.stdout.write(`${result.routeIds.join(",")}\n`);
  } else {
    process.stdout.write(result.routeIds.length > 0 ? `${result.routeIds.join("\n")}\n` : "");
  }
}

const isDirectExecution =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
