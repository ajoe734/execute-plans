import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  getChangedPathsFromGit,
  loadManagementRouteManifest,
  parseGitDiffNameStatus,
  selectAffectedManagementRoutes,
} from "./select-affected-management-specs.mjs";

const selectorScript = resolve("scripts/select-affected-management-specs.mjs");

const manifestPromise = loadManagementRouteManifest();

async function getManifest() {
  return manifestPromise;
}

function runCli(args, cwd = process.cwd()) {
  const stdout = execFileSync(process.execPath, [selectorScript, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 20_000,
  });
  return stdout;
}

function runGit(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

test("loads the real TypeScript manifest via tsImport with 50 unique sidebar routes", async () => {
  const manifest = await getManifest();
  const sidebarIds = manifest.MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id));
  assert.equal(sidebarIds.length, 50);
  assert.equal(new Set(sidebarIds).size, 50);

  const result = selectAffectedManagementRoutes(["src/management/ManagementLayout.tsx"], manifest);
  assert.equal(result.mode, "full");
  assert.equal(result.reason, "shared-surface-changed");
  assert.deepEqual(result.routeIds, sidebarIds);
});

test("single-page changes select only the affected route(s)", async () => {
  const manifest = await getManifest();
  const cases = [
    ["src/management/pages/oversight/PortfolioExposure.tsx", ["performance-center"]],
    ["src/management/pages/oversight/QuarterlyRanking.tsx", ["rankings-center"]],
    ["src/management/pages/RiskCenter.tsx", ["risk-center"]],
    ["src/management/pages/trade-journeys/TradeJourneysPage.tsx", ["trade-journeys"]],
    ["src/management/pages/StrategyDetail.tsx", ["strategies"]],
    ["src/management/pages/meetings/MeetingDetailPage.tsx", ["meetings"]],
    ["src/management/pages/v5/ExecutionLoop.tsx", ["loops"]],
    [
      "src/management/pages/Operations.tsx",
      ["incidents", "jobs", "alerts", "approvals", "audit"],
    ],
  ];

  for (const [filePath, expectedIds] of cases) {
    const result = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(result.mode, "affected", filePath);
    assert.equal(result.reason, "route-source-changed", filePath);
    assert.deepEqual(result.routeIds, expectedIds, filePath);
    assert.equal(result.sharedTriggers.length, 0, filePath);
    assert.equal(result.unmappedManagementPaths.length, 0, filePath);
  }
});

test("shared shell, client, manifest, and unmapped management changes upgrade to full matrix", async () => {
  const manifest = await getManifest();
  const fullIds = manifest.MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id));
  const sharedFiles = [
    "src/management/ManagementLayout.tsx",
    "src/platform/PlatformShell.tsx",
    "src/lib/bff-v1/client.ts",
    "src/management/navigation/managementRouteManifest.ts",
    "src/App.tsx",
    "src/i18n/locales/zh-TW.ts",
    "src/management/components/detail/StrategyCostsTab.tsx",
    "src/management/pages/v5/useV5Live.ts",
    "scripts/select-affected-management-specs.mjs",
  ];

  for (const filePath of sharedFiles) {
    const result = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(result.mode, "full", filePath);
    assert.equal(result.reason, "shared-surface-changed", filePath);
    assert.deepEqual(result.routeIds, fullIds, filePath);
    assert.deepEqual(result.sharedTriggers, [filePath], filePath);
  }

  const unmapped = selectAffectedManagementRoutes(
    ["src/management/lib/unregisteredSharedUtil.ts"],
    manifest,
  );
  assert.equal(unmapped.mode, "full");
  assert.equal(unmapped.reason, "unmapped-management-source");
  assert.deepEqual(unmapped.routeIds, fullIds);
  assert.deepEqual(unmapped.unmappedManagementPaths, [
    "src/management/lib/unregisteredSharedUtil.ts",
  ]);
});

test("renames handle single-page, cross-route, and shared-shell moves accurately", async () => {
  const manifest = await getManifest();
  const fullIds = manifest.MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id));

  const singleRename = parseGitDiffNameStatus(
    "R100\tsrc/management/pages/RiskCenter.tsx\tsrc/management/pages/RiskCenterV2.tsx\n",
  );
  const singleResult = selectAffectedManagementRoutes(singleRename, manifest);
  assert.equal(singleResult.mode, "affected");
  assert.deepEqual(singleResult.routeIds, ["risk-center"]);
  assert.equal(singleResult.unmappedManagementPaths.length, 0);

  const crossRename = parseGitDiffNameStatus(
    "R090\tsrc/management/pages/RiskCenter.tsx\tsrc/management/pages/Runtimes.tsx\n",
  );
  const crossResult = selectAffectedManagementRoutes(crossRename, manifest);
  assert.equal(crossResult.mode, "affected");
  assert.deepEqual(crossResult.routeIds, ["risk-center", "runtimes"]);

  const sharedRename = parseGitDiffNameStatus(
    "R100\tsrc/management/ManagementLayout.tsx\tsrc/management/ManagementLayoutV2.tsx\n",
  );
  const sharedResult = selectAffectedManagementRoutes(sharedRename, manifest);
  assert.equal(sharedResult.mode, "full");
  assert.equal(sharedResult.reason, "shared-surface-changed");
  assert.deepEqual(sharedResult.routeIds, fullIds);
});

test("deletions handle single-page, shared-client, and unrelated removals", async () => {
  const manifest = await getManifest();

  const pageDelete = selectAffectedManagementRoutes(
    parseGitDiffNameStatus("D\tsrc/management/pages/RiskCenter.tsx\n"),
    manifest,
  );
  assert.equal(pageDelete.mode, "affected");
  assert.deepEqual(pageDelete.routeIds, ["risk-center"]);

  const sharedDelete = selectAffectedManagementRoutes(
    parseGitDiffNameStatus("D\tsrc/lib/bff-v1/client.ts\n"),
    manifest,
  );
  assert.equal(sharedDelete.mode, "full");
  assert.equal(sharedDelete.reason, "shared-surface-changed");

  const unrelatedDelete = selectAffectedManagementRoutes(
    parseGitDiffNameStatus("D\tdocs/obsolete.md\n"),
    manifest,
  );
  assert.equal(unrelatedDelete.mode, "none");
  assert.deepEqual(unrelatedDelete.routeIds, []);
});

test("unrelated and test-only changes select zero routes", async () => {
  const manifest = await getManifest();
  const unrelatedFiles = [
    "README.md",
    "docs/deployment/evidence/x/evidence.json",
    "src/agora/pages/trading-room/TradingRoomPage.tsx",
    "src/lib/bff-v1/agora/tradingRoom.ts",
    "src/lib/bff-v1/mocks/adapters.ts",
    "scripts/deploy-dev-vm.sh",
  ];
  const unrelatedResult = selectAffectedManagementRoutes(unrelatedFiles, manifest);
  assert.equal(unrelatedResult.mode, "none");
  assert.equal(unrelatedResult.reason, "no-management-routes-affected");
  assert.deepEqual(unrelatedResult.routeIds, []);

  const testOnlyFiles = [
    "src/management/pages/oversight/PortfolioExposure.test.tsx",
    "src/lib/bff-v1/__tests__/management.test.ts",
  ];
  const testOnlyResult = selectAffectedManagementRoutes(testOnlyFiles, manifest);
  assert.equal(testOnlyResult.mode, "none");
  assert.deepEqual(testOnlyResult.routeIds, []);
  assert.deepEqual(testOnlyResult.ignoredPaths, [
    "src/lib/bff-v1/__tests__/management.test.ts",
    "src/management/pages/oversight/PortfolioExposure.test.tsx",
  ]);
});

test("produces deterministic, deduplicated routeIds in canonical manifest order", async () => {
  const manifest = await getManifest();

  const first = selectAffectedManagementRoutes(
    [
      ".\\src\\management\\pages\\Runtimes.tsx",
      "src/management/pages/RiskCenter.tsx",
      "./src/management/pages/oversight/PortfolioExposure.tsx",
      "src/management/pages/RiskCenter.tsx",
      "src/management/pages/meetings/MeetingDetailPage.tsx",
    ],
    manifest,
  );
  const reversed = selectAffectedManagementRoutes(
    [
      "src/management/pages/meetings/MeetingDetailPage.tsx",
      "src/management/pages/oversight/PortfolioExposure.tsx",
      "src/management/pages/Runtimes.tsx",
      "src/management/pages/RiskCenter.tsx",
    ],
    manifest,
  );

  assert.equal(first.mode, "affected");
  assert.deepEqual(first.routeIds, [
    "performance-center",
    "risk-center",
    "meetings",
    "runtimes",
  ]);
  assert.deepEqual(reversed.routeIds, first.routeIds);
  assert.equal(new Set(first.routeIds).size, first.routeIds.length);
});

test("integrates with real git diff --name-status --find-renames -z and CLI formats", async (t) => {
  const manifest = await getManifest();
  const repoDir = mkdtempSync(join(tmpdir(), "mgmt-selector-git-"));
  t.after(() => rmSync(repoDir, { recursive: true, force: true }));

  mkdirSync(join(repoDir, "src/management/pages"), { recursive: true });
  mkdirSync(join(repoDir, "docs"), { recursive: true });
  writeFileSync(join(repoDir, "src/management/pages/RiskCenter.tsx"), "export const RiskCenter = () => null;\n");
  writeFileSync(join(repoDir, "src/management/ManagementLayout.tsx"), "export const ManagementLayout = () => null;\n");
  writeFileSync(join(repoDir, "docs/notes.md"), "initial\n");

  runGit(["init", "-b", "dev"], repoDir);
  runGit(["config", "user.email", "test@pantheon.local"], repoDir);
  runGit(["config", "user.name", "Selector Test"], repoDir);
  runGit(["add", "."], repoDir);
  runGit(["commit", "-m", "base"], repoDir);

  // Single-page edit
  runGit(["checkout", "-b", "feat/single-page"], repoDir);
  writeFileSync(join(repoDir, "src/management/pages/RiskCenter.tsx"), "export const RiskCenter = () => 1;\n");
  runGit(["add", "src/management/pages/RiskCenter.tsx"], repoDir);
  runGit(["commit", "-m", "edit risk center"], repoDir);

  const singleDiff = getChangedPathsFromGit({ baseRef: "dev", headRef: "HEAD", cwd: repoDir });
  assert.deepEqual(selectAffectedManagementRoutes(singleDiff, manifest).routeIds, ["risk-center"]);
  assert.equal(
    runCli(["--base", "dev", "--head", "HEAD", "--cwd", repoDir, "--format", "csv"]).trim(),
    "risk-center",
  );
  assert.equal(
    runCli(["--base", "dev", "--head", "HEAD", "--cwd", repoDir, "--format", "lines"]).trim(),
    "risk-center",
  );
  const singleJson = JSON.parse(
    runCli(["--base", "dev", "--head", "HEAD", "--cwd", repoDir, "--format", "json"]),
  );
  assert.equal(singleJson.mode, "affected");
  assert.deepEqual(singleJson.routeIds, ["risk-center"]);

  // Rename
  runGit(["checkout", "-b", "feat/rename", "dev"], repoDir);
  runGit(["mv", "src/management/pages/RiskCenter.tsx", "src/management/pages/RiskCenterNext.tsx"], repoDir);
  runGit(["commit", "-m", "rename risk center"], repoDir);
  const renameDiff = getChangedPathsFromGit({ baseRef: "dev", headRef: "HEAD", cwd: repoDir });
  assert.equal(renameDiff[0].status.startsWith("R"), true);
  assert.deepEqual(selectAffectedManagementRoutes(renameDiff, manifest).routeIds, ["risk-center"]);

  // Delete
  runGit(["checkout", "-b", "feat/delete", "dev"], repoDir);
  runGit(["rm", "src/management/pages/RiskCenter.tsx"], repoDir);
  runGit(["commit", "-m", "delete risk center"], repoDir);
  const deleteDiff = getChangedPathsFromGit({ baseRef: "dev", headRef: "HEAD", cwd: repoDir });
  assert.equal(deleteDiff[0].status, "D");
  assert.deepEqual(selectAffectedManagementRoutes(deleteDiff, manifest).routeIds, ["risk-center"]);

  // Unrelated doc edit
  runGit(["checkout", "-b", "feat/doc", "dev"], repoDir);
  writeFileSync(join(repoDir, "docs/notes.md"), "updated\n");
  runGit(["add", "docs/notes.md"], repoDir);
  runGit(["commit", "-m", "update docs"], repoDir);
  const docJson = JSON.parse(
    runCli(["--base", "dev", "--head", "HEAD", "--cwd", repoDir, "--format", "json"]),
  );
  assert.equal(docJson.mode, "none");
  assert.deepEqual(docJson.routeIds, []);

  // Shared shell edit
  runGit(["checkout", "-b", "feat/shared", "dev"], repoDir);
  writeFileSync(join(repoDir, "src/management/ManagementLayout.tsx"), "export const ManagementLayout = () => 1;\n");
  runGit(["add", "src/management/ManagementLayout.tsx"], repoDir);
  runGit(["commit", "-m", "update layout"], repoDir);
  const sharedJson = JSON.parse(
    runCli(["--base", "dev", "--head", "HEAD", "--cwd", repoDir, "--format", "json"]),
  );
  assert.equal(sharedJson.mode, "full");
  assert.equal(sharedJson.reason, "shared-surface-changed");
  assert.equal(sharedJson.routeIds.length, 50);
});

test("maps refreshed origin/dev page and shared-hook changes accurately with zero unmapped management files", async () => {
  const manifest = await getManifest();
  const fullIds = manifest.MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id));

  // Files changed in PR #1263 (a8a3269cf) and PR #1264 (875a7fa22)
  const routeCases = [
    [
      "src/management/pages/Lists.tsx",
      [
        "risk-center",
        "governance-decisions",
        "experiments",
        "evolution",
        "persona-memory-review",
        "persona-lab",
        "persona-feedback",
        "strategies",
        "personas",
        "artifacts",
        "deployments",
      ],
    ],
    ["src/management/pages/governance/ConsultRulesPage.tsx", ["consult-rules"]],
    ["src/management/pages/governance/PermissionMatrixPage.tsx", ["permissions"]],
    ["src/management/pages/governance/RoutePoliciesList.tsx", ["governance-policies"]],
    ["src/management/pages/oversight/Ep5CanaryReadiness.tsx", ["readiness-ep5"]],
    ["src/management/pages/phase2/LineageExplorer.tsx", ["lineage"]],
    ["src/components/management/LoopTruthView.tsx", ["loops"]],
    ["src/management/pages/oversight/dataSources/DataSourceReceiptPanel.tsx", ["data-sources"]],
    ["src/management/pages/oversight/dataSources/DataSourceRunsPanel.tsx", ["data-sources"]],
    ["src/management/pages/phase2/AlphaFactoryBoard.tsx", ["alpha-factory"]],
    ["src/management/pages/phase2/GovernanceQueue.tsx", ["governance-queue"]],
  ];

  for (const [filePath, expectedIds] of routeCases) {
    const result = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(result.mode, "affected", filePath);
    assert.equal(result.reason, "route-source-changed", filePath);
    assert.deepEqual(result.routeIds, expectedIds, filePath);
    assert.deepEqual(result.sharedTriggers, [], filePath);
    assert.deepEqual(result.unmappedManagementPaths, [], filePath);
  }

  // Shared hook changed in PR #1263 (a8a3269cf) upgrades to full matrix
  const sharedHookResult = selectAffectedManagementRoutes(
    ["src/management/hooks/useManagementNlContext.ts"],
    manifest,
  );
  assert.equal(sharedHookResult.mode, "full");
  assert.equal(sharedHookResult.reason, "shared-surface-changed");
  assert.deepEqual(sharedHookResult.routeIds, fullIds);
  assert.deepEqual(sharedHookResult.sharedTriggers, [
    "src/management/hooks/useManagementNlContext.ts",
  ]);
  assert.deepEqual(sharedHookResult.unmappedManagementPaths, []);

  // Every tracked file under src/management/ on the refreshed tree maps cleanly
  const mgmtFiles = runGit(["ls-files", "src/management/"], process.cwd())
    .split(/\r?\n/)
    .filter(Boolean);
  assert.ok(mgmtFiles.length > 0, "expected tracked files under src/management/");
  const unmapped = [];
  for (const filePath of mgmtFiles) {
    const result = selectAffectedManagementRoutes([filePath], manifest);
    if (result.unmappedManagementPaths.length > 0) {
      unmapped.push(filePath);
    }
  }
  assert.deepEqual(unmapped, []);
});
