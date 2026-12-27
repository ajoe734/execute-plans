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
    "index.html",
    "public/runtime-config.js",
    "src/main.tsx",
    "src/App.tsx",
    "src/i18n/locales/zh-TW.ts",
    "src/config/deploymentRuntime.ts",
    "src/config/publicBuildAuth.ts",
    "src/config/publicGcpIdentity.ts",
    "src/integrations/gcp/identity.ts",
    "src/lib/useMockRealtime.ts",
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

test("maps cross-route and Agora-shared imports while keeping unrelated Agora files none", async () => {
  const manifest = await getManifest();
  const cases = [
    [
      "src/lib/bff-v1/agora/learning.ts",
      ["persona-memory-review", "persona-lab", "persona-feedback"],
    ],
    [
      "src/agora/pages/learning/shared.tsx",
      ["persona-memory-review", "persona-lab", "persona-feedback"],
    ],
    ["src/lib/bff-v1/agora/operationalReadiness.ts", ["data-sources"]],
    [
      "src/agora/useAgoraWriteAccess.ts",
      [
        "meetings",
        "persona-memory-review",
        "persona-lab",
        "persona-feedback",
        "personas",
      ],
    ],
    [
      "src/lib/bff-v1/agora/identity.ts",
      [
        "meetings",
        "persona-memory-review",
        "persona-lab",
        "persona-feedback",
        "personas",
      ],
    ],
    ["src/lib/bff-v1/agora/interaction.ts", ["personas"]],
    [
      "src/management/navigation/tradeJourneyLinks.ts",
      [
        "cockpit",
        "trade-journeys",
        "human-inbox",
        "trading-pulse",
        "rankings-center",
        "governance-decisions",
        "strategies",
        "personas",
        "deployments",
        "runtimes",
        "incidents",
      ],
    ],
    ["src/management/lib/expressionReason.ts", ["performance-center"]],
    [
      "src/management/pages/oversight/_core.tsx",
      [
        "cockpit",
        "persona-fleet",
        "human-inbox",
        "trading-pulse",
        "performance-center",
        "evolution-journal",
        "evidence",
      ],
    ],
    [
      "src/management/pages/oversight/personaFleetDataSources.ts",
      ["persona-fleet", "data-sources"],
    ],
    ["src/management/pages/oversight/paperPolicyApproval.ts", ["evolution-journal"]],
    ["src/management/components/case-file/CaseFileViewPanel.tsx", ["meetings", "personas"]],
  ];

  for (const [filePath, expectedIds] of cases) {
    const result = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(result.mode, "affected", filePath);
    assert.equal(result.reason, "route-source-changed", filePath);
    assert.deepEqual(result.routeIds, expectedIds, filePath);
    assert.deepEqual(result.sharedTriggers, [], filePath);
    assert.deepEqual(result.unmappedManagementPaths, [], filePath);
  }

  const unrelatedAgora = [
    "src/lib/bff-v1/agora/tradingRoom.ts",
    "src/lib/bff-v1/agora/workshops.ts",
    "src/agora/pages/trading-room/TradingRoomPage.tsx",
    "src/agora/pages/strategy-workshop/StrategyWorkshopPage.tsx",
  ];
  for (const filePath of unrelatedAgora) {
    const result = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(result.mode, "none", filePath);
    assert.equal(result.reason, "no-management-routes-affected", filePath);
    assert.deepEqual(result.routeIds, [], filePath);
  }
});

test("preserves matched parentless non-sidebar routes and descriptors in full mode", async () => {
  const manifest = await getManifest();
  const fullIds = manifest.MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id));
  const cases = [
    [
      "src/management/pages/studios/FormulaStudio.tsx",
      "studio-formula",
      "/management/studios/formula",
      "hidden",
    ],
    [
      "src/management/pages/studios/SkillSandboxStudio.tsx",
      "studio-skill-sandbox",
      "/management/studios/skill-sandbox",
      "hidden",
    ],
    [
      "src/management/pages/phase2/KnowledgeInbox.tsx",
      "knowledge",
      "/management/knowledge",
      "dormant",
    ],
  ];

  for (const [filePath, expectedId, expectedPath, expectedLifecycle] of cases) {
    const single = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(single.mode, "affected", filePath);
    assert.deepEqual(single.routeIds, [expectedId], filePath);

    const mixed = selectAffectedManagementRoutes(
      [filePath, "src/management/ManagementLayout.tsx"],
      manifest,
    );
    assert.equal(mixed.mode, "full", filePath);
    assert.equal(mixed.reason, "shared-surface-changed", filePath);
    assert.equal(mixed.routeIds.length, fullIds.length + 1, filePath);
    assert.equal(mixed.routes.length, fullIds.length + 1, filePath);
    assert.equal(new Set(mixed.routeIds).size, mixed.routeIds.length, filePath);
    for (const id of fullIds) {
      assert.ok(mixed.routeIds.includes(id), `${filePath} missing sidebar id ${id}`);
    }
    assert.ok(mixed.routeIds.includes(expectedId), `${filePath} missing ${expectedId}`);
    const descriptor = mixed.routes.find((r) => r.id === expectedId);
    assert.ok(descriptor, `${filePath} missing descriptor for ${expectedId}`);
    assert.equal(descriptor.kind, "non-sidebar", filePath);
    assert.equal(descriptor.parentRouteId, null, filePath);
    assert.equal(descriptor.path, expectedPath, filePath);
    assert.equal(descriptor.lifecycle, expectedLifecycle, filePath);
  }

  const allThreeMixed = selectAffectedManagementRoutes(
    [
      "src/management/pages/studios/FormulaStudio.tsx",
      "src/management/pages/studios/SkillSandboxStudio.tsx",
      "src/management/pages/phase2/KnowledgeInbox.tsx",
      "src/management/ManagementLayout.tsx",
    ],
    manifest,
  );
  assert.equal(allThreeMixed.mode, "full");
  assert.equal(allThreeMixed.reason, "shared-surface-changed");
  assert.equal(allThreeMixed.routeIds.length, fullIds.length + 3);
  assert.equal(allThreeMixed.routes.length, fullIds.length + 3);

  const unmappedMixed = selectAffectedManagementRoutes(
    [
      "src/management/pages/studios/FormulaStudio.tsx",
      "src/management/lib/unregisteredSharedUtil.ts",
    ],
    manifest,
  );
  assert.equal(unmappedMixed.mode, "full");
  assert.equal(unmappedMixed.reason, "unmapped-management-source");
  assert.equal(unmappedMixed.routeIds.length, fullIds.length + 1);
  assert.equal(unmappedMixed.routes.length, fullIds.length + 1);
  const studioDescriptor = unmappedMixed.routes.find((r) => r.id === "studio-formula");
  assert.ok(studioDescriptor);
  assert.equal(studioDescriptor.kind, "non-sidebar");
  assert.equal(studioDescriptor.parentRouteId, null);
  assert.equal(studioDescriptor.path, "/management/studios/formula");
  assert.equal(studioDescriptor.lifecycle, "hidden");
});

test("selects exact owning routes for narrowed detail, governance, studio, persona, and readiness components", async () => {
  const manifest = await getManifest();
  const cases = [
    ["src/management/components/detail/StrategyCostsTab.tsx", ["strategies"]],
    ["src/management/components/detail/useStrategyPaperResults.ts", ["strategies"]],
    ["src/management/components/detail/PersonaIdentityTab.tsx", ["personas"]],
    ["src/management/components/detail/ArtifactDiffPanel.tsx", ["artifacts"]],
    ["src/management/components/detail/DeploymentStagesPanel.tsx", ["deployments"]],
    ["src/management/components/detail/EvolutionCandidatesTab.tsx", ["evolution"]],
    ["src/management/components/detail/BindingsMatrix.tsx", ["governance-decisions"]],
    ["src/management/components/detail/RebalanceWorkflowTab.tsx", ["governance-decisions"]],
    ["src/management/components/detail/McpRegistryPanel.tsx", ["mcp"]],
    ["src/management/components/detail/ToolSchemaPanel.tsx", ["tools"]],
    ["src/management/components/detail/ActivityMonitor.tsx", ["personas", "tools", "mcp"]],
    ["src/management/components/detail/MetricFreezeBadge.tsx", ["governance-decisions", "strategies"]],
    ["src/management/components/detail/RuleDescription.tsx", ["strategies", "personas"]],
    ["src/management/components/detail/strategyRuleText.ts", ["strategies", "personas"]],
    ["src/management/components/detail/VersionDiffViewer.tsx", ["strategies", "personas"]],
    ["src/management/components/CapabilityDetailEmptyState.tsx", ["tools", "mcp", "skills"]],
    ["src/management/components/governance/PermissionMatrix.tsx", ["permissions"]],
    ["src/management/components/governance/PolicyValidatorPanel.tsx", ["governance-queue"]],
    ["src/management/components/governance/PolicyVersionDiff.tsx", ["governance-policies"]],
    ["src/management/components/governance/RoutePolicyEditor.tsx", ["governance-policies"]],
    ["src/management/components/studios/FormulaEditor.tsx", ["studio-formula"]],
    ["src/management/components/studios/MetricLibrary.tsx", ["studio-formula"]],
    ["src/management/components/persona/PersonaCyclePanel.tsx", ["personas"]],
    ["src/management/lib/personaReadiness.ts", ["personas"]],
    [
      "src/management/pages/oversight/LiveReadinessPage.tsx",
      ["readiness-broker-live", "readiness-bff-ha", "readiness-strict-publish"],
    ],
    ["src/management/pages/oversight/Ep5CanaryReadiness.tsx", ["readiness-ep5"]],
    [
      "src/management/components/readiness/ReadinessHeader.tsx",
      ["readiness-ep5", "readiness-broker-live", "readiness-bff-ha", "readiness-strict-publish"],
    ],
  ];

  for (const [filePath, expectedIds] of cases) {
    const result = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(result.mode, "affected", filePath);
    assert.equal(result.reason, "route-source-changed", filePath);
    assert.deepEqual(result.routeIds, expectedIds, filePath);
    assert.deepEqual(result.sharedTriggers, [], filePath);
    assert.deepEqual(result.unmappedManagementPaths, [], filePath);
  }

  const fixturePaths = [
    "src/management/components/detail/__fixtures__/poolRules.ts",
    "src/management/components/detail/__fixtures__/strategyPaperResults.ts",
  ];
  const fixtureResult = selectAffectedManagementRoutes(fixturePaths, manifest);
  assert.equal(fixtureResult.mode, "none");
  assert.equal(fixtureResult.reason, "no-management-routes-affected");
  assert.deepEqual(fixtureResult.routeIds, []);
  assert.deepEqual(fixtureResult.unmappedManagementPaths, []);
  assert.deepEqual(fixtureResult.ignoredPaths, fixturePaths);
});

test("reports gated-write descriptor for evolution-journal via paperPolicyApproval.ts", async () => {
  const manifest = await getManifest();
  const result = selectAffectedManagementRoutes(
    ["src/management/pages/oversight/paperPolicyApproval.ts"],
    manifest,
  );
  assert.equal(result.mode, "affected");
  assert.equal(result.reason, "route-source-changed");
  assert.deepEqual(result.routeIds, ["evolution-journal"]);
  assert.equal(result.routes.length, 1);
  assert.deepEqual(result.routes[0], {
    id: "evolution-journal",
    path: "/management/evolution-journal",
    kind: "sidebar",
    parentRouteId: null,
    lifecycle: "active",
    ownerDomain: "research-and-evolution",
    emptyDataPolicy: "may-be-empty",
    writeMode: "gated-write",
    maxLatencyMs: 8000,
  });
});

test("excludes standalone /qa and /audits platform pages while keeping PlatformShell full", async () => {
  const manifest = await getManifest();
  const fullIds = manifest.MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id));

  for (const standalonePage of [
    "src/platform/pages/QAChecklist.tsx",
    "src/platform/pages/AuditViewer.tsx",
  ]) {
    const solo = selectAffectedManagementRoutes([standalonePage], manifest);
    assert.equal(solo.mode, "none", standalonePage);
    assert.equal(solo.reason, "no-management-routes-affected", standalonePage);
    assert.deepEqual(solo.routeIds, [], standalonePage);
    assert.deepEqual(solo.routes, [], standalonePage);
    assert.deepEqual(solo.sharedTriggers, [], standalonePage);
    assert.deepEqual(solo.unmappedManagementPaths, [], standalonePage);

    const mixed = selectAffectedManagementRoutes(
      [standalonePage, "src/management/pages/RiskCenter.tsx"],
      manifest,
    );
    assert.equal(mixed.mode, "affected", standalonePage);
    assert.equal(mixed.reason, "route-source-changed", standalonePage);
    assert.deepEqual(mixed.routeIds, ["risk-center"], standalonePage);
    assert.deepEqual(mixed.sharedTriggers, [], standalonePage);
    assert.deepEqual(mixed.unmappedManagementPaths, [], standalonePage);
  }

  const bothMixed = selectAffectedManagementRoutes(
    [
      "src/platform/pages/QAChecklist.tsx",
      "src/platform/pages/AuditViewer.tsx",
      "src/management/pages/RiskCenter.tsx",
    ],
    manifest,
  );
  assert.equal(bothMixed.mode, "affected");
  assert.deepEqual(bothMixed.routeIds, ["risk-center"]);
  assert.deepEqual(bothMixed.sharedTriggers, []);

  const shellResult = selectAffectedManagementRoutes(["src/platform/PlatformShell.tsx"], manifest);
  assert.equal(shellResult.mode, "full");
  assert.equal(shellResult.reason, "shared-surface-changed");
  assert.equal(shellResult.routeIds.length, 50);
  assert.deepEqual(shellResult.routeIds, fullIds);
  assert.deepEqual(shellResult.sharedTriggers, ["src/platform/PlatformShell.tsx"]);
});

test("selects exact minimal routes for ResearchReasonText, researchPresentation, and meetingDisplay", async () => {
  const manifest = await getManifest();

  const reasonText = selectAffectedManagementRoutes(
    ["src/management/pages/ResearchReasonText.tsx"],
    manifest,
  );
  assert.equal(reasonText.mode, "affected");
  assert.equal(reasonText.reason, "route-source-changed");
  assert.deepEqual(reasonText.routeIds, ["experiments"]);
  assert.deepEqual(reasonText.sharedTriggers, []);
  assert.deepEqual(reasonText.unmappedManagementPaths, []);
  assert.equal(
    runCli(["--file", "src/management/pages/ResearchReasonText.tsx", "--format", "csv"]).trim(),
    "experiments",
  );

  const expectedSharedPresentationRoutes = [
    "human-inbox",
    "meetings",
    "experiments",
    "alpha-factory",
    "personas",
  ];
  for (const filePath of [
    "src/management/pages/researchPresentation.ts",
    "src/management/pages/meetings/meetingDisplay.ts",
  ]) {
    const result = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(result.mode, "affected", filePath);
    assert.equal(result.reason, "route-source-changed", filePath);
    assert.deepEqual(result.routeIds, expectedSharedPresentationRoutes, filePath);
    assert.deepEqual(result.sharedTriggers, [], filePath);
    assert.deepEqual(result.unmappedManagementPaths, [], filePath);
  }
});

test("reports gated-write for loops-execution and incident-detail sub-routes and their selected parents", async () => {
  const manifest = await getManifest();
  const loopsExecution = manifest.MANAGEMENT_NON_SIDEBAR_ROUTES.find(
    (route) => route.id === "loops-execution",
  );
  const incidentDetail = manifest.MANAGEMENT_NON_SIDEBAR_ROUTES.find(
    (route) => route.id === "incident-detail",
  );
  assert.equal(loopsExecution?.writeMode, "gated-write");
  assert.equal(incidentDetail?.writeMode, "gated-write");

  for (const [filePath, expectedId] of [
    ["src/management/pages/v5/ExecutionLoop.tsx", "loops"],
    ["src/management/pages/v5/LoopRunDrawer.tsx", "loops"],
    ["src/management/pages/IncidentDetail.tsx", "incidents"],
  ]) {
    const result = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(result.mode, "affected", filePath);
    assert.equal(result.reason, "route-source-changed", filePath);
    assert.deepEqual(result.routeIds, [expectedId], filePath);
    assert.equal(result.routes.length, 1, filePath);
    assert.equal(result.routes[0].writeMode, "gated-write", filePath);
    assert.deepEqual(result.sharedTriggers, [], filePath);
    assert.deepEqual(result.unmappedManagementPaths, [], filePath);
  }
});

test("upgrades index.html and public/runtime-config.js solo, mixed, delete, and rename changes to full 50-route matrix", async () => {
  const manifest = await getManifest();
  const fullIds = manifest.MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id));
  assert.equal(fullIds.length, 50);

  const bootstrapEntries = [
    ["index.html", "index.renamed.html"],
    ["public/runtime-config.js", "public/runtime-config.renamed.js"],
  ];

  for (const [filePath, renamedPath] of bootstrapEntries) {
    // Solo API & CLI
    const solo = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(solo.mode, "full", filePath);
    assert.equal(solo.reason, "shared-surface-changed", filePath);
    assert.equal(solo.routeIds.length, 50, filePath);
    assert.equal(new Set(solo.routeIds).size, 50, filePath);
    assert.deepEqual(solo.routeIds, fullIds, filePath);
    assert.deepEqual(solo.sharedTriggers, [filePath], filePath);
    assert.deepEqual(solo.unmappedManagementPaths, [], filePath);

    const soloCli = JSON.parse(runCli(["--file", filePath, "--format", "json"]));
    assert.equal(soloCli.mode, "full", `${filePath} cli`);
    assert.equal(soloCli.reason, "shared-surface-changed", `${filePath} cli`);
    assert.equal(soloCli.routeIds.length, 50, `${filePath} cli`);
    assert.equal(new Set(soloCli.routeIds).size, 50, `${filePath} cli`);
    assert.deepEqual(soloCli.routeIds, fullIds, `${filePath} cli`);
    assert.deepEqual(soloCli.sharedTriggers, [filePath], `${filePath} cli`);

    // Mixed with RiskCenter.tsx (API & CLI)
    const mixed = selectAffectedManagementRoutes(
      [filePath, "src/management/pages/RiskCenter.tsx"],
      manifest,
    );
    assert.equal(mixed.mode, "full", `${filePath} mixed`);
    assert.equal(mixed.reason, "shared-surface-changed", `${filePath} mixed`);
    assert.equal(mixed.routeIds.length, 50, `${filePath} mixed`);
    assert.equal(new Set(mixed.routeIds).size, 50, `${filePath} mixed`);
    assert.deepEqual(mixed.routeIds, fullIds, `${filePath} mixed`);
    assert.deepEqual(mixed.sharedTriggers, [filePath], `${filePath} mixed`);

    const mixedCli = JSON.parse(
      runCli(["--file", filePath, "--file", "src/management/pages/RiskCenter.tsx", "--format", "json"]),
    );
    assert.equal(mixedCli.mode, "full", `${filePath} mixed cli`);
    assert.equal(mixedCli.reason, "shared-surface-changed", `${filePath} mixed cli`);
    assert.equal(mixedCli.routeIds.length, 50, `${filePath} mixed cli`);
    assert.equal(new Set(mixedCli.routeIds).size, 50, `${filePath} mixed cli`);
    assert.deepEqual(mixedCli.routeIds, fullIds, `${filePath} mixed cli`);
    assert.deepEqual(mixedCli.sharedTriggers, [filePath], `${filePath} mixed cli`);

    // Deletion
    const deleted = selectAffectedManagementRoutes(
      parseGitDiffNameStatus(`D\t${filePath}\n`),
      manifest,
    );
    assert.equal(deleted.mode, "full", `${filePath} delete`);
    assert.equal(deleted.reason, "shared-surface-changed", `${filePath} delete`);
    assert.deepEqual(deleted.routeIds, fullIds, `${filePath} delete`);
    assert.deepEqual(deleted.sharedTriggers, [filePath], `${filePath} delete`);

    // Rename from entry
    const renamedFrom = selectAffectedManagementRoutes(
      parseGitDiffNameStatus(`R100\t${filePath}\t${renamedPath}\n`),
      manifest,
    );
    assert.equal(renamedFrom.mode, "full", `${filePath} rename-from`);
    assert.equal(renamedFrom.reason, "shared-surface-changed", `${filePath} rename-from`);
    assert.deepEqual(renamedFrom.routeIds, fullIds, `${filePath} rename-from`);
    assert.deepEqual(renamedFrom.sharedTriggers, [filePath], `${filePath} rename-from`);

    // Rename to entry
    const renamedTo = selectAffectedManagementRoutes(
      parseGitDiffNameStatus(`R100\t${renamedPath}\t${filePath}\n`),
      manifest,
    );
    assert.equal(renamedTo.mode, "full", `${filePath} rename-to`);
    assert.equal(renamedTo.reason, "shared-surface-changed", `${filePath} rename-to`);
    assert.deepEqual(renamedTo.routeIds, fullIds, `${filePath} rename-to`);
    assert.deepEqual(renamedTo.sharedTriggers, [filePath], `${filePath} rename-to`);
  }

  // Combined mixed
  const combined = selectAffectedManagementRoutes(
    ["index.html", "public/runtime-config.js", "src/management/pages/RiskCenter.tsx"],
    manifest,
  );
  assert.equal(combined.mode, "full");
  assert.equal(combined.reason, "shared-surface-changed");
  assert.deepEqual(combined.routeIds, fullIds);
  assert.deepEqual(combined.sharedTriggers, ["index.html", "public/runtime-config.js"]);

  // Negative control: unrelated files under public/ do not upgrade to full
  const unrelatedPublic = selectAffectedManagementRoutes(
    ["public/robots.txt", "public/favicon.ico"],
    manifest,
  );
  assert.equal(unrelatedPublic.mode, "none");
  assert.equal(unrelatedPublic.reason, "no-management-routes-affected");
  assert.deepEqual(unrelatedPublic.routeIds, []);
  assert.deepEqual(unrelatedPublic.sharedTriggers, []);
});

test("treats unused/unmounted management and OODA sources as none solo/delete/non-mgmt-rename, selects only affected pages when mixed, and keeps unknown-source fallback", async () => {
  const manifest = await getManifest();
  const fullIds = manifest.MANAGEMENT_SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.id));
  const unusedFiles = [
    "src/management/pages/oversight/EmergencyActionsPanel.tsx",
    "src/management/pages/oversight/CapitalBindingLiveReadiness.tsx",
    "src/management/pages/oversight/personaFleetActionLabels.ts",
    "src/management/components/cockpit/PersonaLeagueSnapshot.tsx",
    "src/management/components/ooda/OodaPacketDrawer.tsx",
    "src/lib/ooda/packets.ts",
  ];

  // Exact reviewer repro via CLI
  assert.equal(
    runCli([
      "--file",
      "src/management/pages/RiskCenter.tsx",
      "--file",
      "src/management/pages/oversight/EmergencyActionsPanel.tsx",
      "--format",
      "csv",
    ]).trim(),
    "risk-center",
  );

  for (const filePath of unusedFiles) {
    // Solo API & CLI
    const solo = selectAffectedManagementRoutes([filePath], manifest);
    assert.equal(solo.mode, "none", filePath);
    assert.equal(solo.reason, "no-management-routes-affected", filePath);
    assert.deepEqual(solo.routeIds, [], filePath);
    assert.deepEqual(solo.sharedTriggers, [], filePath);
    assert.deepEqual(solo.unmappedManagementPaths, [], filePath);
    assert.deepEqual(solo.unusedPaths, [filePath], filePath);

    assert.equal(runCli(["--file", filePath, "--format", "csv"]).trim(), "", `${filePath} cli csv`);
    const soloCliJson = JSON.parse(runCli(["--file", filePath, "--format", "json"]));
    assert.equal(soloCliJson.mode, "none", `${filePath} cli json`);
    assert.deepEqual(soloCliJson.routeIds, [], `${filePath} cli json`);
    assert.deepEqual(soloCliJson.unmappedManagementPaths, [], `${filePath} cli json`);
    assert.deepEqual(soloCliJson.unusedPaths, [filePath], `${filePath} cli json`);

    // Mixed with RiskCenter.tsx (API & CLI)
    const mixed = selectAffectedManagementRoutes(
      [filePath, "src/management/pages/RiskCenter.tsx"],
      manifest,
    );
    assert.equal(mixed.mode, "affected", `${filePath} mixed`);
    assert.equal(mixed.reason, "route-source-changed", `${filePath} mixed`);
    assert.deepEqual(mixed.routeIds, ["risk-center"], `${filePath} mixed`);
    assert.deepEqual(mixed.sharedTriggers, [], `${filePath} mixed`);
    assert.deepEqual(mixed.unmappedManagementPaths, [], `${filePath} mixed`);
    assert.deepEqual(mixed.unusedPaths, [filePath], `${filePath} mixed`);

    assert.equal(
      runCli(["--file", filePath, "--file", "src/management/pages/RiskCenter.tsx", "--format", "csv"]).trim(),
      "risk-center",
      `${filePath} mixed cli csv`,
    );

    // Delete
    const deleted = selectAffectedManagementRoutes(
      parseGitDiffNameStatus(`D\t${filePath}\n`),
      manifest,
    );
    assert.equal(deleted.mode, "none", `${filePath} delete`);
    assert.equal(deleted.reason, "no-management-routes-affected", `${filePath} delete`);
    assert.deepEqual(deleted.routeIds, [], `${filePath} delete`);
    assert.deepEqual(deleted.unmappedManagementPaths, [], `${filePath} delete`);
    assert.deepEqual(deleted.unusedPaths, [filePath], `${filePath} delete`);
  }

  // All 6 unused combined with RiskCenter.tsx -> only risk-center
  const allCombined = selectAffectedManagementRoutes(
    [...unusedFiles, "src/management/pages/RiskCenter.tsx"],
    manifest,
  );
  assert.equal(allCombined.mode, "affected");
  assert.deepEqual(allCombined.routeIds, ["risk-center"]);
  assert.deepEqual(allCombined.unmappedManagementPaths, []);
  assert.deepEqual(allCombined.unusedPaths, [...unusedFiles].sort((a, b) => a.localeCompare(b)));

  // Unused cockpit component + active cockpit component -> only cockpit
  const cockpitMixed = selectAffectedManagementRoutes(
    [
      "src/management/components/cockpit/PersonaLeagueSnapshot.tsx",
      "src/management/components/cockpit/CockpitAttention.tsx",
    ],
    manifest,
  );
  assert.equal(cockpitMixed.mode, "affected");
  assert.deepEqual(cockpitMixed.routeIds, ["cockpit"]);
  assert.deepEqual(cockpitMixed.unusedPaths, [
    "src/management/components/cockpit/PersonaLeagueSnapshot.tsx",
  ]);

  // Rename: unused -> non-management path -> none
  const renameToDocs = selectAffectedManagementRoutes(
    parseGitDiffNameStatus(
      "R100\tsrc/management/pages/oversight/EmergencyActionsPanel.tsx\tdocs/archived/EmergencyActionsPanel.tsx\n",
    ),
    manifest,
  );
  assert.equal(renameToDocs.mode, "none");
  assert.deepEqual(renameToDocs.routeIds, []);
  assert.deepEqual(renameToDocs.unmappedManagementPaths, []);
  assert.deepEqual(renameToDocs.unusedPaths, [
    "src/management/pages/oversight/EmergencyActionsPanel.tsx",
  ]);

  // Rename: unused -> another unused -> none
  const renameUnusedToUnused = selectAffectedManagementRoutes(
    parseGitDiffNameStatus(
      "R100\tsrc/management/pages/oversight/EmergencyActionsPanel.tsx\tsrc/management/pages/oversight/CapitalBindingLiveReadiness.tsx\n",
    ),
    manifest,
  );
  assert.equal(renameUnusedToUnused.mode, "none");
  assert.deepEqual(renameUnusedToUnused.routeIds, []);
  assert.deepEqual(renameUnusedToUnused.unmappedManagementPaths, []);

  // Rename: unused <-> active route -> only active route
  const renameUnusedToActive = selectAffectedManagementRoutes(
    parseGitDiffNameStatus(
      "R090\tsrc/management/pages/oversight/EmergencyActionsPanel.tsx\tsrc/management/pages/RiskCenter.tsx\n",
    ),
    manifest,
  );
  assert.equal(renameUnusedToActive.mode, "affected");
  assert.deepEqual(renameUnusedToActive.routeIds, ["risk-center"]);
  assert.deepEqual(renameUnusedToActive.unmappedManagementPaths, []);

  const renameActiveToUnused = selectAffectedManagementRoutes(
    parseGitDiffNameStatus(
      "R090\tsrc/management/pages/RiskCenter.tsx\tsrc/management/pages/oversight/EmergencyActionsPanel.tsx\n",
    ),
    manifest,
  );
  assert.equal(renameActiveToUnused.mode, "affected");
  assert.deepEqual(renameActiveToUnused.routeIds, ["risk-center"]);
  assert.deepEqual(renameActiveToUnused.unmappedManagementPaths, []);

  // Rename: unused <-> unknown src/management/ path -> preserves full fallback
  const unknownRenameCases = [
    [
      "src/management/pages/oversight/EmergencyActionsPanel.tsx",
      "src/management/pages/oversight/EmergencyActionsPanelV2.tsx",
      "src/management/pages/oversight/EmergencyActionsPanelV2.tsx",
    ],
    [
      "src/management/components/cockpit/PersonaLeagueSnapshot.tsx",
      "src/management/components/cockpit/NewCockpitCard.tsx",
      "src/management/components/cockpit/NewCockpitCard.tsx",
    ],
    [
      "src/management/components/ooda/OodaPacketDrawer.tsx",
      "src/management/components/ooda/NewOodaDrawer.tsx",
      "src/management/components/ooda/NewOodaDrawer.tsx",
    ],
    [
      "src/management/pages/oversight/UnknownPanel.tsx",
      "src/management/pages/oversight/EmergencyActionsPanel.tsx",
      "src/management/pages/oversight/UnknownPanel.tsx",
    ],
  ];
  for (const [oldPath, newPath, expectedUnknown] of unknownRenameCases) {
    const result = selectAffectedManagementRoutes(
      parseGitDiffNameStatus(`R090\t${oldPath}\t${newPath}\n`),
      manifest,
    );
    assert.equal(result.mode, "full", `${oldPath} -> ${newPath}`);
    assert.equal(result.reason, "unmapped-management-source", `${oldPath} -> ${newPath}`);
    assert.deepEqual(result.routeIds, fullIds, `${oldPath} -> ${newPath}`);
    assert.deepEqual(result.unmappedManagementPaths, [expectedUnknown], `${oldPath} -> ${newPath}`);
  }

  // Solo unknown files in narrowed cockpit/ooda dirs -> preserves full fallback
  for (const unknownPath of [
    "src/management/components/cockpit/UnknownCockpitWidget.tsx",
    "src/management/components/ooda/UnknownOodaPanel.tsx",
  ]) {
    const result = selectAffectedManagementRoutes([unknownPath], manifest);
    assert.equal(result.mode, "full", unknownPath);
    assert.equal(result.reason, "unmapped-management-source", unknownPath);
    assert.deepEqual(result.routeIds, fullIds, unknownPath);
    assert.deepEqual(result.unmappedManagementPaths, [unknownPath], unknownPath);
  }
});

test("excludes governance-queue from phase2.tsx while keeping it on operations.tsx", async () => {
  const manifest = await getManifest();

  const phase2 = selectAffectedManagementRoutes(["src/routes/management/phase2.tsx"], manifest);
  assert.equal(phase2.mode, "affected");
  assert.equal(phase2.reason, "route-source-changed");
  assert.deepEqual(phase2.routeIds, [
    "alpha-factory",
    "lineage",
    "postmortems",
    "workflows",
    "hooks",
    "settings",
    "knowledge",
  ]);
  assert.equal(phase2.routeIds.includes("governance-queue"), false);

  const operations = selectAffectedManagementRoutes(["src/routes/management/operations.tsx"], manifest);
  assert.equal(operations.mode, "affected");
  assert.equal(operations.reason, "route-source-changed");
  assert.deepEqual(operations.routeIds, [
    "risk-center",
    "incidents",
    "jobs",
    "alerts",
    "governance-queue",
    "approvals",
    "governance-policies",
    "permissions",
    "memory-governance",
    "consult-rules",
    "audit",
  ]);
});
