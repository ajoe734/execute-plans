import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import i18n from "@/i18n";
import { CandidateReviewDrawer } from "@/agora/components/CandidateReviewDrawer";
import {
  DeploymentRuntimeConfigError,
  resolveDeploymentRuntimeConfig,
} from "@/config/deploymentRuntime";
import { ResearchPlanPanel } from "@/agora/pages/strategy-workshop/ResearchPlanPanel";
import {
  getCandidatePoolScore,
  listCandidatePoolMembers,
  reviewCandidateMember,
} from "@/lib/bff-v1/agora/candidatePool";
import { bffFetch } from "@/lib/bff-v1/client";
import {
  assertAgoraStrictLiveTraffic,
  assertAgoraWinnerRequiredNetwork,
  assertHostedWriteCandidatePreflight,
  isExpectedTradingRoomWorkspaceLookupMiss,
} from "../../e2e/helpers/auth";

vi.mock("@/lib/bff-v1/agora/candidatePool", () => ({
  getCandidatePoolScore: vi.fn(),
  listCandidatePoolMembers: vi.fn(),
  reviewCandidateMember: vi.fn(),
}));
vi.mock("@/agora/useAgoraWriteAccess", () => ({
  useAgoraWriteAccess: () => ({
    loading: false,
    writeAllowed: true,
    writeDisabledReason: "Writes are disabled",
  }),
}));
vi.mock("@/lib/bff-v1/client", () => ({
  bffFetch: vi.fn(),
}));

const root = process.cwd();
const tempDirs: string[] = [];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function readRepoFile(rel: string): string {
  return readFileSync(resolve(root, rel), "utf8");
}

type WorkflowDoc = {
  on?: {
    workflow_dispatch?: {
      inputs?: Record<string, unknown>;
    };
  };
  jobs?: Record<
    string,
    {
      "timeout-minutes"?: number;
      steps?: Array<{
        name?: string;
        if?: string;
        "continue-on-error"?: boolean;
        run?: string;
        uses?: string;
        with?: Record<string, unknown>;
      }>;
    }
  >;
};

const integrationRaw = readRepoFile(".github/workflows/pantheon-integration-gate.yml");
const pfgAgoraRaw = readRepoFile(".github/workflows/pfg-agora-journey-e2e-hosted-acceptance.yml");
const pfgMgmtRaw = readRepoFile(".github/workflows/pfg-mgmt-journey-e2e-hosted-acceptance.yml");
const integration = parse(integrationRaw) as WorkflowDoc;
const pfgAgora = parse(pfgAgoraRaw) as WorkflowDoc;
const pfgMgmt = parse(pfgMgmtRaw) as WorkflowDoc;

const probePath = resolve(root, "scripts/probe-persona-governed-proposal-live.mjs");
const probeRaw = readRepoFile("scripts/probe-persona-governed-proposal-live.mjs");

function stepByName(doc: WorkflowDoc, jobName: string, stepName: string) {
  const step = doc.jobs?.[jobName]?.steps?.find((entry) => entry.name === stepName);
  expect(step, `${jobName} step "${stepName}"`).toBeDefined();
  return step!;
}

function makeFakeJwt(subject: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: subject, iat: now, exp: now + 3600 })}.sig`;
}

function makeTempGitRepo(): { dir: string; head: string } {
  const dir = mkdtempSync(join(tmpdir(), "f04-git-guard-"));
  tempDirs.push(dir);
  const runGit = (...args: string[]) => {
    const res = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    expect(res.status, res.stderr).toBe(0);
    return res.stdout.trim();
  };
  runGit("init", "-b", "dev");
  runGit("config", "user.email", "f04@test.invalid");
  runGit("config", "user.name", "F04 Test");
  writeFileSync(join(dir, "README.md"), "f04\n");
  runGit("add", "README.md");
  runGit("commit", "-m", "init");
  return { dir, head: runGit("rev-parse", "HEAD") };
}

async function startPairServer(
  deploymentPayload: Record<string, unknown>,
  versionPayload: Record<string, unknown>,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url?.startsWith("/deployment.json")) {
      res.end(JSON.stringify(deploymentPayload));
      return;
    }
    if (req.url?.startsWith("/bff/version")) {
      res.end(JSON.stringify(versionPayload));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not_found" }));
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())),
  };
}

function runBashAsync(
  script: string,
  env: Record<string, string>,
  cwd = root,
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn("bash", ["-ec", script], {
      cwd,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        TMPDIR: process.env.TMPDIR ?? tmpdir(),
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += String(chunk); });
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    child.on("error", rejectRun);
    child.on("close", (status) => resolveRun({ status, stdout, stderr }));
  });
}

function runBash(script: string, env: Record<string, string>, cwd = root) {
  return spawnSync("bash", ["-ec", script], {
    cwd,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
      ...env,
    },
  });
}

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      server.close((err) => (err ? rejectPort(err) : resolvePort(address.port)));
    });
    server.on("error", rejectPort);
  });
}

describe("F04 retired workflow obligations and host boundary", () => {
  it("removes crawl_final.mjs and retired wrapper workflows without adding a second dispatch", () => {
    expect(existsSync(resolve(root, "crawl_final.mjs"))).toBe(false);
    for (const retired of [
      ".github/workflows/agora-hosted-acceptance.yml",
      ".github/workflows/srcm-p1-mgmt-ui-hosted-acceptance.yml",
      ".github/workflows/ppl-alloc-009-hosted-acceptance.yml",
    ]) {
      expect(existsSync(resolve(root, retired))).toBe(false);
    }
    expect(Object.keys(integration.on?.workflow_dispatch?.inputs ?? {})).toHaveLength(25);
  });

  it("wires all 5 retained E2E obligations (A1-A5) and 5 guards (G1-G5) into existing workflows", () => {
    // A1: winner branch in pfg-agora
    const a1 = stepByName(pfgAgora, "hosted-acceptance", "Run real Agora winner branch live hosted spec");
    expect(a1.run).toContain("e2e/agora-winner-branch-hosted.spec.ts");
    expect(a1.run).toContain("skipped !== 0");

    // A2: narrow responsive in pfg-agora (read-only opt-in)
    const a2 = stepByName(pfgAgora, "hosted-acceptance", "Run real Agora narrow responsive parity hosted spec");
    expect(a2.if).toBe("inputs.narrow_responsive_readonly");
    expect(a2.run).toContain("e2e/agora-narrow-responsive-hosted.spec.ts");
    expect(a2.run).toContain("expected !== 4");

    // A3: Persona @mobile-basic in integration gate authorized-write-proof
    const a3 = stepByName(
      integration,
      "authorized-write-proof",
      "Run governed and Persona desktop proof with proof-only credentials",
    );
    expect(a3.run).toContain("e2e/persona-interaction-cross-repo-hosted.spec.ts");
    expect(a3.run).toContain("--grep '@mobile-basic'");
    expect(a3.run).toContain("mobile.expected !== 1");
    expect(readRepoFile("e2e/persona-interaction-cross-repo-hosted.spec.ts")).toContain(
      "await page.setViewportSize({ width: 393, height: 852 });",
    );

    // A4: SRCM unmocked hosted in pfg-mgmt (bound to read-only while preserving write-proof Mgmt path)
    const mgmtJourneys = stepByName(
      pfgMgmt,
      "hosted-acceptance",
      "Run real Management + Management AI product journey hosted specs",
    );
    expect(mgmtJourneys.if).toBe("inputs.ppl_allocation_mode == 'none' && !inputs.srcm_readonly_only");
    const a4 = stepByName(
      pfgMgmt,
      "hosted-acceptance",
      "Run real Management Data Source Control Center unmocked hosted spec",
    );
    expect(a4.if).toBe(
      "inputs.ppl_allocation_mode == 'none' && (inputs.srcm_readonly_only || steps.live_binding.outputs.served_profile == 'read-only')",
    );
    expect(a4.run).toContain("e2e/30-management-data-source-control.spec.ts");
    expect(a4.run).toContain('--grep "unmocked hosted"');
    expect(a4.run).toContain("expected !== 1");

    // A5: PPL-ALLOC-009 in pfg-mgmt (mode-scoped grep preserving zero-skip validator)
    const a5 = stepByName(
      pfgMgmt,
      "hosted-acceptance",
      "Run exact-pair governed paper allocation hosted spec",
    );
    expect(a5.if).toBe("inputs.ppl_allocation_mode != 'none'");
    expect(a5.run).toContain("e2e/ppl-alloc-009-cross-repo-hosted.spec.ts");
    expect(a5.run).toContain('--grep "${ppl_grep}"');
    expect(a5.run).toContain("audits all hosted browser routes without mutations or cross-route aborts");
    expect(a5.run).toContain("correlates governed B1 and proves the same identity on desktop and 393px mobile");
    expect(a5.run).toContain("expected !== 1");
    expect(a5.run).toContain("skipped !== 0");

    // G5 retention and fail-on-missing-artifact limits + 30m cap on PFG runners
    expect(pfgAgora.jobs?.["hosted-acceptance"]?.["timeout-minutes"]).toBe(30);
    expect(pfgMgmt.jobs?.["hosted-acceptance"]?.["timeout-minutes"]).toBe(30);
    for (const [doc, job, stepName] of [
      [integration, "authorized-write-proof", "Upload authorized proof evidence"],
      [pfgAgora, "hosted-acceptance", "Upload sanitized acceptance evidence"],
      [pfgMgmt, "hosted-acceptance", "Upload sanitized acceptance evidence"],
    ] as const) {
      const upload = stepByName(doc, job, stepName);
      expect(upload.with?.["if-no-files-found"]).toBe("error");
      expect(upload.with?.["retention-days"]).toBe(90);
    }

    // Checkout SHA pin in pfg-mgmt is valid 40-hex
    const mgmtCheckout = stepByName(pfgMgmt, "hosted-acceptance", "Checkout dispatched revision");
    expect(String(mgmtCheckout.uses)).toMatch(/^actions\/checkout@[0-9a-f]{40}$/u);

    // G1 + G2 + G4 in authorized-write-proof
    const writeProofVerify = stepByName(
      integration,
      "authorized-write-proof",
      "Verify exact write-proof deployment before credentials",
    );
    expect(writeProofVerify.run).toContain("git rev-parse HEAD");
    expect(writeProofVerify.run).toContain("source_commit_known");
    expect(writeProofVerify.run).toContain("tenant-dev");
    expect(writeProofVerify.run).toContain("https://app.dev.mvl-cap.tw");
    expect(writeProofVerify.run).toContain("https://api.dev.mvl-cap.tw");
  });

  it("clears retired dev hosts and stub auth while preserving the negative host sentinel", () => {
    const migratedFiles = [
      "scripts/probe-persona-governed-proposal-live.mjs",
      "e2e/persona-interaction-cross-repo-hosted.spec.ts",
      "e2e/trade-journeys-cross-repo-hosted.spec.ts",
      "e2e/ppl-alloc-009-cross-repo-hosted.spec.ts",
      "e2e/agora-winner-branch-hosted.spec.ts",
      "e2e/agora-narrow-responsive-hosted.spec.ts",
      "e2e/30-management-data-source-control.spec.ts",
      ".github/workflows/pfg-agora-journey-e2e-hosted-acceptance.yml",
      ".github/workflows/pfg-mgmt-journey-e2e-hosted-acceptance.yml",
      "src/test/persona-hosted-proof-credentials.test.ts",
    ];
    for (const rel of migratedFiles) {
      const text = readRepoFile(rel);
      expect(text, `${rel} retired 35.201.204.12`).not.toContain("35.201.204.12");
      expect(text, `${rel} retired 34.81.75.241`).not.toContain("34.81.75.241");
      expect(text, `${rel} retired pantheon-lupin`).not.toContain("pantheon-lupin");
    }
    expect(probeRaw).not.toContain("PANTHEON_PINT_ALLOW_NONSTANDARD_DEV_HOST");
    expect(probeRaw).not.toContain('"pantheon-dev-browser:operator"');
    expect(probeRaw).not.toContain('"pantheon-dev-browser:viewer"');
    // Negative sentinel preserved via vars.DEV_RETIRED_BFF_URL with default matching branch-ci.yml
    expect(integrationRaw).toContain(
      "PANTHEON_OLD_BFF_URL: ${{ vars.DEV_RETIRED_BFF_URL || 'https://pantheon-lupin-dev-bff.34.81.75.241.sslip.io' }}",
    );
  });

  it("probe rejects wrong/retired hosts (even with legacy override), missing/stub auth, wrong tenant, and unsafe writes", () => {
    const validOp = makeFakeJwt("op-f04");
    const validViewer = makeFakeJwt("viewer-f04");
    const runProbe = (env: Record<string, string>) =>
      spawnSync(process.execPath, [probePath], {
        cwd: root,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH ?? "",
          PANTHEON_PINT_PROBE_ALLOW_WRITES: "true",
          PANTHEON_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
          PANTHEON_TENANT_ID: "tenant-dev",
          PANTHEON_EXPECTED_BFF_SHA: "a".repeat(40),
          PANTHEON_PINT_OPERATOR_TOKEN: validOp,
          PANTHEON_PINT_VIEWER_TOKEN: validViewer,
          PANTHEON_PINT_ALLOW_NONSTANDARD_DEV_HOST: "true",
          ...env,
        },
      });

    // Unsafe writes disabled
    const noWrites = runProbe({ PANTHEON_PINT_PROBE_ALLOW_WRITES: "false" });
    expect(noWrites.status).toBe(1);
    expect(noWrites.stderr).toContain("PANTHEON_PINT_PROBE_ALLOW_WRITES=true");

    // Wrong / retired / non-HTTPS hosts rejected even with legacy override set
    for (const badHost of [
      "https://pantheon-lupin-dev-bff.35.201.204.12.sslip.io",
      "https://pantheon-lupin-dev-bff.34.81.75.241.sslip.io",
      "http://api.dev.mvl-cap.tw",
      "https://evil.example.test",
    ]) {
      const res = runProbe({ PANTHEON_BFF_BASE_URL: badHost });
      expect(res.status, badHost).toBe(1);
      expect(res.stderr).toContain("Refusing task-scoped writes outside the Pantheon dev BFF");
    }

    // Wrong tenant rejected
    const badTenant = runProbe({ PANTHEON_TENANT_ID: "pantheon-dev" });
    expect(badTenant.status).toBe(1);
    expect(badTenant.stderr).toContain("outside tenant-dev");

    // Missing or stub credentials rejected without echoing
    const missingOp = runProbe({ PANTHEON_PINT_OPERATOR_TOKEN: "" });
    expect(missingOp.status).toBe(1);
    expect(missingOp.stderr).toContain("without operator bearer token");

    const stubOp = runProbe({ PANTHEON_PINT_OPERATOR_TOKEN: "pantheon-dev-browser:operator" });
    expect(stubOp.status).toBe(1);
    expect(stubOp.stderr).toContain("retired stub operator credential");
    expect(`${stubOp.stdout}${stubOp.stderr}`).not.toContain("pantheon-dev-browser:operator");

    const stubViewer = runProbe({ PANTHEON_PINT_VIEWER_TOKEN: "pantheon-dev-browser:viewer" });
    expect(stubViewer.status).toBe(1);
    expect(stubViewer.stderr).toContain("retired stub viewer credential");
    expect(`${stubViewer.stdout}${stubViewer.stderr}`).not.toContain("pantheon-dev-browser:viewer");
  });

  it("enforces workflow input guards for wrong host, missing auth, bad SHA/tenant/quarter/run_key, and mutual exclusion", () => {
    const shaA = "a".repeat(40);
    const shaB = "b".repeat(40);

    const agoraGuard = stepByName(
      pfgAgora,
      "hosted-acceptance",
      "Reject unsafe target or incomplete proof inputs",
    ).run!;
    const baseAgoraEnv = {
      PANTHEON_FE_BASE_URL: "https://app.dev.mvl-cap.tw",
      PANTHEON_BROWSER_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
      EXPECTED_FE_SHA: shaA,
      EXPECTED_BFF_SHA: shaB,
      PANTHEON_BFF_TENANT_ID: "tenant-dev",
      DEV_LOGIN_CLIENT_SECRET: "op-secret",
      DEV_LOGIN_VIEWER_CLIENT_SECRET: "viewer-secret",
      WORKSHOP_PERSISTENCE_HOSTED_E2E: "0",
      NARROW_RESPONSIVE_READONLY_E2E: "0",
    };
    expect(runBash(agoraGuard, baseAgoraEnv).status).toBe(0);
    expect(runBash(agoraGuard, { ...baseAgoraEnv, PANTHEON_FE_BASE_URL: "https://pantheon-lupin-dev-fe.35.201.204.12.sslip.io" }).status).not.toBe(0);
    expect(runBash(agoraGuard, { ...baseAgoraEnv, PANTHEON_BROWSER_BFF_BASE_URL: "https://pantheon-lupin-dev-bff.34.81.75.241.sslip.io" }).status).not.toBe(0);
    expect(runBash(agoraGuard, { ...baseAgoraEnv, EXPECTED_FE_SHA: "short" }).status).not.toBe(0);
    expect(runBash(agoraGuard, { ...baseAgoraEnv, PANTHEON_BFF_TENANT_ID: "pantheon-dev" }).status).not.toBe(0);
    expect(runBash(agoraGuard, { ...baseAgoraEnv, DEV_LOGIN_CLIENT_SECRET: "" }).status).not.toBe(0);
    expect(runBash(agoraGuard, { ...baseAgoraEnv, DEV_LOGIN_VIEWER_CLIENT_SECRET: "" }).status).not.toBe(0);
    expect(runBash(agoraGuard, {
      ...baseAgoraEnv,
      WORKSHOP_PERSISTENCE_HOSTED_E2E: "1",
      NARROW_RESPONSIVE_READONLY_E2E: "1",
    }).status).not.toBe(0);
    // narrow_responsive_readonly does not require viewer secret
    expect(runBash(agoraGuard, {
      ...baseAgoraEnv,
      NARROW_RESPONSIVE_READONLY_E2E: "1",
      DEV_LOGIN_VIEWER_CLIENT_SECRET: "",
    }).status).toBe(0);

    const mgmtGuard = stepByName(
      pfgMgmt,
      "hosted-acceptance",
      "Reject unsafe target or incomplete proof inputs",
    ).run!;
    const baseMgmtEnv = {
      PANTHEON_FE_BASE_URL: "https://app.dev.mvl-cap.tw",
      PANTHEON_BROWSER_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
      EXPECTED_FE_SHA: shaA,
      EXPECTED_BFF_SHA: shaB,
      PANTHEON_BFF_TENANT_ID: "tenant-dev",
      DEV_LOGIN_CLIENT_SECRET: "op-secret",
      SRCM_READONLY_ONLY_E2E: "0",
      PPL_ALLOCATION_MODE: "none",
      PPL_ALLOC_009_QUARTER: "2026-Q4",
      PPL_ALLOC_009_RUN_KEY: "f04-run-1",
      PPL_ALLOC_009_OPERATOR_CLIENT_ID: "pantheon-dev-operator-a-v1",
      PPL_ALLOC_009_OPERATOR_CLIENT_SECRET: "op-secret",
      PPL_ALLOC_009_APPROVER_CLIENT_ID: "pantheon-dev-approver-v1",
      PPL_ALLOC_009_APPROVER_CLIENT_SECRET: "approver-secret",
      PPL_ALLOC_009_DIAGNOSTIC_PERSONA_ID: "p-1",
      PPL_ALLOC_009_DIAGNOSTIC_POOL_ID: "pool-1",
      PPL_ALLOC_009_DIAGNOSTIC_REBALANCE_ID: "rb-1",
    };
    expect(runBash(mgmtGuard, baseMgmtEnv).status).toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PANTHEON_FE_BASE_URL: "https://evil.example.test" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, DEV_LOGIN_CLIENT_SECRET: "" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full" }).status).toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "diagnostic" }).status).toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full", PPL_ALLOC_009_RUN_KEY: "local" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full", PPL_ALLOC_009_QUARTER: "2026-Q9" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full", PPL_ALLOC_009_OPERATOR_CLIENT_SECRET: "" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full", PPL_ALLOC_009_APPROVER_CLIENT_SECRET: "" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "diagnostic", PPL_ALLOC_009_OPERATOR_CLIENT_ID: "" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "diagnostic", PPL_ALLOC_009_DIAGNOSTIC_POOL_ID: "" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, SRCM_READONLY_ONLY_E2E: "1", PPL_ALLOCATION_MODE: "diagnostic" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, SRCM_READONLY_ONLY_E2E: "1", PPL_ALLOCATION_MODE: "full" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, SRCM_READONLY_ONLY_E2E: "1", PPL_ALLOCATION_MODE: "none" }).status).toBe(0);

    // Finding 2: obsolete GCP Identity requirements removed from PPL workflow & spec
    const pplSpecRaw = readRepoFile("e2e/ppl-alloc-009-cross-repo-hosted.spec.ts");
    for (const obsolete of [
      "PPL_ALLOC_009_GCP_IDENTITY_",
      "gcp_identity_platform",
      'getByPlaceholder("Email")',
    ]) {
      expect(pfgMgmtRaw, `pfg-mgmt should not contain ${obsolete}`).not.toContain(obsolete);
      expect(pplSpecRaw, `ppl spec should not contain ${obsolete}`).not.toContain(obsolete);
    }
    const mgmtMint = stepByName(
      pfgMgmt,
      "hosted-acceptance",
      "Mint a short-lived operator bearer token via governed dev-login",
    ).run!;
    expect(mgmtMint).toContain("PANTHEON_BFF_TENANT_ID");
    expect(mgmtMint).toContain('d.roles.includes("operator")');

    const writeProofVerify = stepByName(
      integration,
      "authorized-write-proof",
      "Verify exact write-proof deployment before credentials",
    ).run!;
    expect(runBash(writeProofVerify, {
      PANTHEON_FE_BASE_URL: "https://pantheon-lupin-dev-fe.35.201.204.12.sslip.io",
      PANTHEON_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
      PANTHEON_FRONTEND_SHA: shaA,
      PANTHEON_BFF_SHA: shaB,
      PANTHEON_TENANT_ID: "tenant-dev",
      PANTHEON_PINT_TENANT_ID: "tenant-dev",
    }).status).not.toBe(0);
    expect(runBash(writeProofVerify, {
      PANTHEON_FE_BASE_URL: "https://app.dev.mvl-cap.tw",
      PANTHEON_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
      PANTHEON_FRONTEND_SHA: shaA,
      PANTHEON_BFF_SHA: shaB,
      PANTHEON_TENANT_ID: "pantheon-dev",
      PANTHEON_PINT_TENANT_ID: "tenant-dev",
    }).status).not.toBe(0);
  });

  it("rejects HEAD mismatch, wrong served pair, unknown BFF SHA, and unsafe writes profile in live-binding guards", async () => {
    const repo = makeTempGitRepo();
    const bffSha = "b".repeat(40);
    const wrongSha = "c".repeat(40);

    const agoraBind = stepByName(
      pfgAgora,
      "hosted-acceptance",
      "Bind expected identity to the live served deployment",
    ).run!;
    const mgmtBind = stepByName(
      pfgMgmt,
      "hosted-acceptance",
      "Bind expected identity to the live served deployment",
    ).run!;

    // Wrong checkout HEAD fails before any curl (G1)
    expect(runBash(agoraBind, {
      PANTHEON_FE_BASE_URL: "http://127.0.0.1:9",
      PANTHEON_BROWSER_BFF_BASE_URL: "http://127.0.0.1:9",
      EXPECTED_FE_SHA: wrongSha,
      EXPECTED_BFF_SHA: bffSha,
      NARROW_RESPONSIVE_READONLY_E2E: "1",
    }, repo.dir).status).not.toBe(0);

    const goodReadOnlyDeployment = {
      commit: repo.head,
      bffCommit: bffSha,
      deploymentProfile: "read-only",
      deploymentState: "accepted",
      buildMode: {
        VITE_BFF_REAL_WRITES: "false",
        VITE_BFF_ALLOW_DEV_STUB_WRITES: "false",
        VITE_BFF_EMBEDDED_BEARER_TOKEN: "false",
      },
    };
    const goodVersion = { source_commit_known: true, source_commit_sha: bffSha };

    const checkWithServer = async (
      script: string,
      deployment: Record<string, unknown>,
      version: Record<string, unknown>,
      extraEnv: Record<string, string>,
    ) => {
      const server = await startPairServer(deployment, version);
      try {
        return await runBashAsync(script, {
          PANTHEON_FE_BASE_URL: server.url,
          PANTHEON_BROWSER_BFF_BASE_URL: server.url,
          EXPECTED_FE_SHA: repo.head,
          EXPECTED_BFF_SHA: bffSha,
          ...extraEnv,
        }, repo.dir);
      } finally {
        await server.close();
      }
    };

    // Passing read-only exact pair
    expect((await checkWithServer(agoraBind, goodReadOnlyDeployment, goodVersion, {
      NARROW_RESPONSIVE_READONLY_E2E: "1",
    })).status).toBe(0);
    expect((await checkWithServer(mgmtBind, goodReadOnlyDeployment, goodVersion, {
      PPL_ALLOCATION_MODE: "full",
    })).status).toBe(0);

    // Unsafe writes rejected in narrow_responsive_readonly and PPL mode
    const writeEnabledDeployment = {
      ...goodReadOnlyDeployment,
      deploymentProfile: "operator-live",
      buildMode: {
        VITE_BFF_REAL_WRITES: "true",
        VITE_BFF_ALLOW_DEV_STUB_WRITES: "false",
        VITE_BFF_EMBEDDED_BEARER_TOKEN: "false",
      },
    };
    const agoraUnsafe = await checkWithServer(agoraBind, writeEnabledDeployment, goodVersion, {
      NARROW_RESPONSIVE_READONLY_E2E: "1",
    });
    expect(agoraUnsafe.status).not.toBe(0);
    expect(agoraUnsafe.stderr).toContain("read-only deployment with false write/bearer flags");

    const mgmtUnsafe = await checkWithServer(mgmtBind, writeEnabledDeployment, goodVersion, {
      PPL_ALLOCATION_MODE: "diagnostic",
    });
    expect(mgmtUnsafe.status).not.toBe(0);
    expect(mgmtUnsafe.stderr).toContain("accepted read-only deployment with false write flags");

    // Wrong served pair & unknown BFF SHA rejected
    expect((await checkWithServer(mgmtBind, { ...goodReadOnlyDeployment, bffCommit: wrongSha }, goodVersion, {
      PPL_ALLOCATION_MODE: "none",
    })).status).not.toBe(0);
    expect((await checkWithServer(mgmtBind, goodReadOnlyDeployment, { ...goodVersion, source_commit_known: false }, {
      PPL_ALLOCATION_MODE: "none",
    })).status).not.toBe(0);
    expect((await checkWithServer(mgmtBind, goodReadOnlyDeployment, { ...goodVersion, source_commit_sha: wrongSha }, {
      PPL_ALLOCATION_MODE: "none",
    })).status).not.toBe(0);

    // Round-3 Finding (3): strict boolean source_commit_known === true and string SHA in both PFG bind scripts
    const writeProofDeploymentForBind = {
      ...goodReadOnlyDeployment,
      deploymentProfile: "write-proof",
      buildMode: {
        VITE_BFF_REAL_WRITES: "true",
        VITE_BFF_ALLOW_DEV_STUB_WRITES: "false",
        VITE_BFF_EMBEDDED_BEARER_TOKEN: "false",
      },
    };
    const bindTargets = [
      { label: "agora-readonly", script: agoraBind, deployment: goodReadOnlyDeployment, env: { NARROW_RESPONSIVE_READONLY_E2E: "1" } },
      { label: "agora-writeproof", script: agoraBind, deployment: writeProofDeploymentForBind, env: { NARROW_RESPONSIVE_READONLY_E2E: "0" } },
      { label: "mgmt-readonly", script: mgmtBind, deployment: goodReadOnlyDeployment, env: { PPL_ALLOCATION_MODE: "none" } },
    ];
    const invalidVersions: Array<{ label: string; payload: Record<string, unknown> }> = [
      { label: "string-true", payload: { source_commit_known: "true", source_commit_sha: bffSha } },
      { label: "bool-false", payload: { source_commit_known: false, source_commit_sha: bffSha } },
      { label: "number-1", payload: { source_commit_known: 1, source_commit_sha: bffSha } },
      { label: "null", payload: { source_commit_known: null, source_commit_sha: bffSha } },
      { label: "array-true", payload: { source_commit_known: ["true"], source_commit_sha: bffSha } },
      { label: "object", payload: { source_commit_known: {}, source_commit_sha: bffSha } },
      { label: "omitted", payload: { source_commit_sha: bffSha } },
      { label: "non-string-sha", payload: { source_commit_known: true, source_commit_sha: 12345 } },
    ];
    for (const target of bindTargets) {
      const okRes = await checkWithServer(target.script, target.deployment, goodVersion, target.env);
      expect(okRes.status, `${target.label} valid boolean true failed: ${okRes.stderr}`).toBe(0);
      for (const bad of invalidVersions) {
        const badRes = await checkWithServer(target.script, target.deployment, bad.payload, target.env);
        expect(badRes.status, `${target.label} must reject ${bad.label}`).not.toBe(0);
      }
    }

    // Finding 4: profile-aware binding preserves write-proof Mgmt path and binds SRCM to read-only
    const writeProofDeployment = {
      ...goodReadOnlyDeployment,
      deploymentProfile: "write-proof",
      buildMode: {
        VITE_BFF_REAL_WRITES: "true",
        VITE_BFF_ALLOW_DEV_STUB_WRITES: "false",
        VITE_BFF_EMBEDDED_BEARER_TOKEN: "false",
      },
    };
    const outDir = mkdtempSync(join(tmpdir(), "f04-gh-out-"));
    tempDirs.push(outDir);

    const wpOut = join(outDir, "wp.out");
    const wpRes = await checkWithServer(mgmtBind, writeProofDeployment, goodVersion, {
      PPL_ALLOCATION_MODE: "none",
      SRCM_READONLY_ONLY_E2E: "0",
      GITHUB_OUTPUT: wpOut,
    });
    expect(wpRes.status, wpRes.stderr).toBe(0);
    expect(readFileSync(wpOut, "utf8")).toContain("served_profile=write-proof");

    const roOut = join(outDir, "ro.out");
    const roRes = await checkWithServer(mgmtBind, goodReadOnlyDeployment, goodVersion, {
      PPL_ALLOCATION_MODE: "none",
      SRCM_READONLY_ONLY_E2E: "1",
      GITHUB_OUTPUT: roOut,
    });
    expect(roRes.status, roRes.stderr).toBe(0);
    expect(readFileSync(roOut, "utf8")).toContain("served_profile=read-only");

    const srcmOnWp = await checkWithServer(mgmtBind, writeProofDeployment, goodVersion, {
      PPL_ALLOCATION_MODE: "none",
      SRCM_READONLY_ONLY_E2E: "1",
    });
    expect(srcmOnWp.status).not.toBe(0);
    expect(srcmOnWp.stderr).toContain("SRCM unmocked hosted read-only proof requires read-only deployment");

    const roWritesOn = await checkWithServer(mgmtBind, {
      ...goodReadOnlyDeployment,
      buildMode: {
        ...goodReadOnlyDeployment.buildMode,
        VITE_BFF_REAL_WRITES: "true",
      },
    }, goodVersion, {
      PPL_ALLOCATION_MODE: "none",
      SRCM_READONLY_ONLY_E2E: "0",
    });
    expect(roWritesOn.status).not.toBe(0);
    expect(roWritesOn.stderr).toContain("read-only Management journey requires false write flags");

    const srcmSpecRaw = readRepoFile("e2e/30-management-data-source-control.spec.ts");
    expect(srcmSpecRaw).toContain('.toBe("read-only")');
    expect(srcmSpecRaw).toContain('expect(String(buildMode.VITE_BFF_REAL_WRITES ?? "false")).toBe("false")');
    expect(srcmSpecRaw).toContain('expect(String(buildMode.VITE_BFF_ALLOW_DEV_STUB_WRITES ?? "false")).toBe("false")');
  }, 15_000);

  it("collects exactly one PPL test per mode and passes the workflow zero-skip JSON validator (rejecting ungrepped runs)", () => {
    const a5Run = stepByName(
      pfgMgmt,
      "hosted-acceptance",
      "Run exact-pair governed paper allocation hosted spec",
    ).run!;
    const validatorMatch = a5Run.match(/<<'NODE'\n([\s\S]*?)\nNODE/);
    expect(validatorMatch, "A5 zero-skip node validator").not.toBeNull();
    const validatorCode = validatorMatch![1];

    const diagTitle = "audits all hosted browser routes without mutations or cross-route aborts";
    const fullTitle = "correlates governed B1 and proves the same identity on desktop and 393px mobile";

    for (const [mode, title] of [
      ["diagnostic", diagTitle],
      ["full", fullTitle],
    ] as const) {
      const listRes = spawnSync(
        "npx",
        [
          "--no-install",
          "playwright",
          "test",
          "e2e/ppl-alloc-009-cross-repo-hosted.spec.ts",
          "--project=chromium",
          "--grep",
          title,
          "--list",
          "--reporter=json",
        ],
        { cwd: root, encoding: "utf8" },
      );
      expect(listRes.status, `${mode} --list failed: ${listRes.stderr}`).toBe(0);
      const parsed = JSON.parse(listRes.stdout) as {
        suites?: Array<{ specs?: Array<{ title?: string }>; suites?: unknown[] }>;
      };
      const collectSpecs = (
        suites: Array<{ specs?: Array<{ title?: string }>; suites?: unknown[] }> | undefined,
      ): string[] => {
        const titles: string[] = [];
        for (const suite of suites ?? []) {
          for (const spec of suite.specs ?? []) {
            if (spec.title) titles.push(spec.title);
          }
          titles.push(
            ...collectSpecs(
              suite.suites as Array<{ specs?: Array<{ title?: string }>; suites?: unknown[] }> | undefined,
            ),
          );
        }
        return titles;
      };
      const titles = collectSpecs(parsed.suites);
      expect(titles, `${mode} mode should list exactly 1 spec`).toEqual([title]);
    }

    // Generate real Playwright JSON reports offline with mutually exclusive test.skip
    const dir = mkdtempSync(join(tmpdir(), "f04-ppl-skip-"));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, "playwright.config.mjs"),
      `export default { testDir: ${JSON.stringify(dir)}, projects: [{ name: "chromium" }] };\n`,
    );
    writeFileSync(
      join(dir, "ppl-mode.spec.mjs"),
      `import { test, expect } from ${JSON.stringify(resolve(root, "node_modules/@playwright/test/index.mjs"))};
const BROWSER_DIAGNOSTIC_ONLY = String(process.env.PPL_ALLOC_009_BROWSER_DIAGNOSTIC_ONLY ?? "false").toLowerCase() === "true";
test.describe("PPL mode matrix", () => {
  test(${JSON.stringify(diagTitle)}, async () => {
    test.skip(!BROWSER_DIAGNOSTIC_ONLY, "read-only diagnostic mode was not requested");
    expect(BROWSER_DIAGNOSTIC_ONLY).toBe(true);
  });
  test(${JSON.stringify(fullTitle)}, async () => {
    test.skip(BROWSER_DIAGNOSTIC_ONLY, "read-only diagnostic mode does not execute B1 mutations");
    expect(BROWSER_DIAGNOSTIC_ONLY).toBe(false);
  });
});
`,
    );

    const runMatrix = (modeFlag: string, grepTitle: string | null, outName: string) => {
      const resultsFile = join(dir, outName);
      const args = [
        "--no-install",
        "playwright",
        "test",
        "--config",
        join(dir, "playwright.config.mjs"),
        "--project=chromium",
        "--retries=0",
        "--reporter=json",
        ...(grepTitle ? ["--grep", grepTitle] : []),
      ];
      const pw = spawnSync("npx", args, {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          PPL_ALLOC_009_BROWSER_DIAGNOSTIC_ONLY: modeFlag,
          PLAYWRIGHT_JSON_OUTPUT_FILE: resultsFile,
        },
      });
      expect(pw.status, `playwright matrix run failed: ${pw.stderr}`).toBe(0);
      const report = JSON.parse(readFileSync(resultsFile, "utf8")) as {
        stats?: { expected?: number; skipped?: number; unexpected?: number; flaky?: number };
      };
      const validate = spawnSync(
        process.execPath,
        ["--input-type=module", "-", resultsFile],
        { cwd: root, encoding: "utf8", input: validatorCode },
      );
      return { stats: report.stats ?? {}, validate };
    };

    const diagPass = runMatrix("true", diagTitle, "diag-grepped.json");
    expect(diagPass.stats).toMatchObject({ expected: 1, skipped: 0, unexpected: 0, flaky: 0 });
    expect(diagPass.validate.status, diagPass.validate.stderr).toBe(0);

    const fullPass = runMatrix("false", fullTitle, "full-grepped.json");
    expect(fullPass.stats).toMatchObject({ expected: 1, skipped: 0, unexpected: 0, flaky: 0 });
    expect(fullPass.validate.status, fullPass.validate.stderr).toBe(0);

    const ungreppedDiag = runMatrix("true", null, "diag-ungrepped.json");
    expect(ungreppedDiag.stats).toMatchObject({ expected: 1, skipped: 1 });
    expect(ungreppedDiag.validate.status).not.toBe(0);

    const ungreppedFull = runMatrix("false", null, "full-ungrepped.json");
    expect(ungreppedFull.stats).toMatchObject({ expected: 1, skipped: 1 });
    expect(ungreppedFull.validate.status).not.toBe(0);
  }, 60_000);

  it("aligns A2 narrow responsive spec with current TradingRoomPage and CandidateReviewDrawer contracts", async () => {
    const narrowSpec = readRepoFile("e2e/agora-narrow-responsive-hosted.spec.ts");
    for (const legacy of [
      "strategy-lens-all",
      "review-mobile-btn-",
      "drawer-close-btn",
      "agora-candidate-drawer-panel",
      'getByTestId("candidate-review-drawer")',
    ]) {
      expect(narrowSpec, `narrow spec should drop legacy ${legacy}`).not.toContain(legacy);
    }
    for (const current of [
      "trading-room-mobile-priority",
      "strategy-lens-switcher",
      "strategy-lens-",
      "open-candidate-review",
      "candidate-review-drawer-",
      "candidate-review-drawer-close",
      "candidate-review-drawer-backdrop",
      "Math.min(720",
    ]) {
      expect(narrowSpec, `narrow spec should use current ${current}`).toContain(current);
    }

    // Verify non-empty CandidateReviewDrawer sizing, backdrop, and focusable close control
    const mockGetScore = vi.mocked(getCandidatePoolScore);
    const mockListMembers = vi.mocked(listCandidatePoolMembers);
    mockGetScore.mockResolvedValueOnce([
      {
        candidate_id: "cand-f04-1",
        pool_id: "pool-f04",
        recipe_id: "winner_branch_v1",
        recipe_version: 1,
        raw_score: 70,
        penalty_score: 5,
        evidence_confidence: 0.8,
        effective_score: 65,
        rank: 1,
        band: "priority_review",
        components: [],
        blockers: [],
        data_cutoff: "2026-12-21T00:00:00Z",
        scored_at: "2026-12-21T00:00:00Z",
        override_reason: null,
      },
    ]);
    mockListMembers.mockResolvedValueOnce({
      etag: "etag-f04",
      pageInfo: null,
      meta: {
        snapshot_at: "2026-12-21T00:00:00Z",
        freshness: {
          pool_snapshot_at: null,
          data_cutoff: null,
          last_score_run_at: null,
        },
      },
      items: [
        {
          artifact_id: "cand-f04-1",
          strategy_ref: "strat-f04",
          title: "F04 Candidate",
          lifecycle_state: "candidate",
          producing_persona_id: "persona-f04",
          created_at: "2026-12-21T00:00:00Z",
          fields: {
            rationale: { availability: "unavailable", reason: "not_recorded" },
            concerns: { availability: "unavailable", reason: "not_recorded" },
            next_event: { availability: "unavailable", reason: "not_recorded" },
            evidence: { availability: "unavailable", reason: "not_recorded" },
            details: { availability: "unavailable", reason: "not_recorded" },
          },
          as_of: "2026-12-21T00:00:00Z",
          score_semantics: {
            effective_score: { kind: "recipe_weighted_score", availability: "available", is_confidence_score: false },
            sharpe_summary: { kind: "sharpe_ratio", availability: "unavailable", is_confidence_score: false, reason: "score_not_run" },
          },
        },
      ],
    });
    const onClose = vi.fn();
    render(
      React.createElement(CandidateReviewDrawer, {
        poolId: "pool-f04",
        open: true,
        onClose,
      }),
    );

    const drawer = await screen.findByTestId("candidate-review-drawer-pool-f04");
    await waitFor(() => expect(screen.getByTestId("candidate-review-table")).toBeDefined());
    expect(screen.getByTestId("candidate-review-drawer-backdrop")).toBeDefined();
    expect(drawer.style.width).toBe("720px");
    expect(drawer.style.maxWidth).toBe("95vw");
    expect(drawer.style.height).toBe("100%");

    const closeBtn = screen.getByTestId("candidate-review-drawer-close");
    closeBtn.focus();
    expect(document.activeElement).toBe(closeBtn);
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("enforces G2 expected BFF SHA and source_commit_known===true before any proposal POST (offline fetch)", () => {
    const dir = mkdtempSync(join(tmpdir(), "f04-probe-g2-"));
    tempDirs.push(dir);
    const preloadPath = join(dir, "mock-fetch.mjs");
    writeFileSync(
      preloadPath,
      `import fs from "node:fs";
const logPath = process.env.MOCK_FETCH_LOG;
const versionPayload = JSON.parse(process.env.MOCK_VERSION_JSON || "{}");
const calls = [];
fs.writeFileSync(logPath, "[]");
globalThis.fetch = async (url, init = {}) => {
  const method = String(init.method || "GET").toUpperCase();
  const target = String(url);
  calls.push({ method, url: target });
  fs.writeFileSync(logPath, JSON.stringify(calls));
  if (target === "https://api.dev.mvl-cap.tw/bff/version" && method === "GET") {
    return new Response(JSON.stringify(versionPayload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (target.endsWith("/bff/me")) {
    return new Response(JSON.stringify({ data: { roles: ["operator", "viewer"] } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response(JSON.stringify({ error: { code: "UNEXPECTED_FETCH" } }), {
    status: 500,
    headers: { "content-type": "application/json" },
  });
};
`,
    );

    const expectedSha = "a".repeat(40);
    const wrongSha = "b".repeat(40);
    const opJwt = makeFakeJwt("op-f04-g2");
    const viewerJwt = makeFakeJwt("viewer-f04-g2");

    const runWithMockFetch = (
      env: Record<string, string>,
      versionJson: Record<string, unknown>,
      logName: string,
    ) => {
      const logPath = join(dir, logName);
      const res = spawnSync(
        process.execPath,
        ["--import", pathToFileURL(preloadPath).href, probePath],
        {
          cwd: root,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH ?? "",
            MOCK_FETCH_LOG: logPath,
            MOCK_VERSION_JSON: JSON.stringify(versionJson),
            PANTHEON_PINT_PROBE_ALLOW_WRITES: "true",
            PANTHEON_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
            PANTHEON_TENANT_ID: "tenant-dev",
            PANTHEON_PINT_OPERATOR_TOKEN: opJwt,
            PANTHEON_PINT_VIEWER_TOKEN: viewerJwt,
            ...env,
          },
        },
      );
      const calls = JSON.parse(readFileSync(logPath, "utf8")) as Array<{
        method: string;
        url: string;
      }>;
      return { res, calls };
    };

    const baseVersion = {
      environment: "dev",
      source_commit_known: true,
      source_commit_sha: expectedSha,
      config_posture: { auth_mode: "strict", auth_stub: false },
    };

    // Missing expected SHA -> rejected before any fetch
    const missingSha = runWithMockFetch({ PANTHEON_EXPECTED_BFF_SHA: "" }, baseVersion, "missing.json");
    expect(missingSha.res.status).toBe(1);
    expect(missingSha.res.stderr).toContain("full 40-hex expected BFF SHA");
    expect(missingSha.calls).toEqual([]);

    // Malformed/short expected SHA -> rejected before any fetch
    const shortSha = runWithMockFetch({ PANTHEON_EXPECTED_BFF_SHA: "deadbeef" }, baseVersion, "short.json");
    expect(shortSha.res.status).toBe(1);
    expect(shortSha.res.stderr).toContain("full 40-hex expected BFF SHA");
    expect(shortSha.calls).toEqual([]);

    // Matching SHA but source_commit_known === false -> rejected before any POST
    const unknownCommit = runWithMockFetch(
      { PANTHEON_EXPECTED_BFF_SHA: expectedSha },
      { ...baseVersion, source_commit_known: false },
      "unknown.json",
    );
    expect(unknownCommit.res.status).toBe(1);
    expect(unknownCommit.res.stderr).toContain("source_commit_known must be true");
    expect(unknownCommit.calls).toEqual([
      { method: "GET", url: "https://api.dev.mvl-cap.tw/bff/version" },
    ]);

    // Known true but mismatched SHA -> rejected before any POST
    const mismatchCommit = runWithMockFetch(
      { PANTHEON_EXPECTED_BFF_SHA: expectedSha },
      { ...baseVersion, source_commit_sha: wrongSha },
      "mismatch.json",
    );
    expect(mismatchCommit.res.status).toBe(1);
    expect(mismatchCommit.res.stderr).toContain("BFF SHA mismatch");
    expect(mismatchCommit.calls).toEqual([
      { method: "GET", url: "https://api.dev.mvl-cap.tw/bff/version" },
    ]);
  });

  it("refuses credentialed requests on wrong host for Persona and SRCM specs (zero requests)", async () => {
    let requestCount = 0;
    const server = http.createServer((_req, res) => {
      requestCount += 1;
      res.statusCode = 500;
      res.end(JSON.stringify({ error: "should_not_be_called" }));
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const address = server.address() as AddressInfo;
    const wrongUrl = `http://127.0.0.1:${address.port}`;
    const sha = "a".repeat(40);
    const fakeJwt = makeFakeJwt("wrong-host-user");
    const runPw = (args: string[], env: Record<string, string>) =>
      new Promise<{ status: number | null; stdout: string; stderr: string }>((resolveRun, rejectRun) => {
        const child = spawn("npx", ["--no-install", "playwright", "test", ...args], {
          cwd: root,
          env: {
            PATH: process.env.PATH ?? "",
            HOME: process.env.HOME ?? "",
            TMPDIR: process.env.TMPDIR ?? tmpdir(),
            ...env,
          },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += String(chunk); });
        child.stderr.on("data", (chunk) => { stderr += String(chunk); });
        child.on("error", rejectRun);
        child.on("close", (status) => resolveRun({ status, stdout, stderr }));
      });

    try {
      const personaRes = await runPw(
        ["e2e/persona-interaction-cross-repo-hosted.spec.ts", "--project=chromium", "--retries=0", "--reporter=line"],
        {
          PANTHEON_FE_BASE_URL: wrongUrl,
          PANTHEON_BFF_BASE_URL: wrongUrl,
          PANTHEON_BROWSER_BFF_BASE_URL: wrongUrl,
          PANTHEON_TENANT_ID: "tenant-dev",
          PANTHEON_BFF_SHA: sha,
          PANTHEON_PERSONA_INTERACTION_WRITE_PROOF: "1",
          PANTHEON_PERSONA_INTERACTION_OPERATOR_TOKEN: fakeJwt,
          PANTHEON_PERSONA_INTERACTION_VIEWER_TOKEN: makeFakeJwt("wrong-host-viewer"),
          DEV_LOGIN_OPERATOR_CLIENT_SECRET: "fake-op-secret",
          DEV_LOGIN_VIEWER_CLIENT_SECRET: "fake-viewer-secret",
        },
      );
      expect(personaRes.status).not.toBe(0);
      expect(`${personaRes.stdout}\n${personaRes.stderr}`).toContain("https:");
      expect(requestCount, "Persona spec must send zero requests on wrong host").toBe(0);

      const srcmRes = await runPw(
        [
          "e2e/30-management-data-source-control.spec.ts",
          "--project=chromium",
          "--grep",
          "unmocked hosted",
          "--retries=0",
          "--reporter=line",
        ],
        {
          PANTHEON_HOSTED_E2E: "1",
          PANTHEON_FE_BASE_URL: wrongUrl,
          PANTHEON_BFF_BASE_URL: wrongUrl,
          PANTHEON_BROWSER_BFF_BASE_URL: wrongUrl,
          PANTHEON_TENANT_ID: "tenant-dev",
          EXPECTED_FE_SHA: sha,
          EXPECTED_BFF_SHA: sha,
          PANTHEON_BFF_OPERATOR_A_TOKEN: fakeJwt,
          DEV_LOGIN_CLIENT_SECRET: "fake-op-secret",
        },
      );
      expect(srcmRes.status).not.toBe(0);
      expect(`${srcmRes.stdout}\n${srcmRes.stderr}`).toContain("https:");
      expect(requestCount, "SRCM spec must send zero requests on wrong host").toBe(0);
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  }, 60_000);

  it("boots real Vite app with installHostedDevLogin cookie flow without tripping public runtime credential guard", async () => {
    // Public runtime config guard must still reject secret fields in legacy globals.
    const runtimeWindow = window as unknown as Record<string, unknown>;
    runtimeWindow.__PANTHEON_BFF_RUNTIME__ = {
      VITE_BFF_DEV_LOGIN_CLIENT_SECRET: "should-remain-forbidden",
    };
    try {
      expect(() =>
        resolveDeploymentRuntimeConfig({ hostname: "app.dev.mvl-cap.tw" }),
      ).toThrow(DeploymentRuntimeConfigError);
    } finally {
      delete runtimeWindow.__PANTHEON_BFF_RUNTIME__;
    }

    for (const rel of [
      "e2e/helpers/auth.ts",
      "e2e/30-management-data-source-control.spec.ts",
      "e2e/agora-product-journey.spec.ts",
      "e2e/management-product-journey.spec.ts",
      "e2e/management-ai-product-journey.spec.ts",
    ]) {
      const source = readRepoFile(rel);
      expect(source, `${rel} must not inject __PANTHEON_BFF_RUNTIME__`).not.toContain("__PANTHEON_BFF_RUNTIME__");
      expect(source, `${rel} must not inject __PANTHEON_RUNTIME_CONFIG__`).not.toContain("__PANTHEON_RUNTIME_CONFIG__");
      expect(source, `${rel} must not inject VITE_BFF_DEV_LOGIN_CLIENT_SECRET`).not.toContain("VITE_BFF_DEV_LOGIN_CLIENT_SECRET");
    }

    const devLoginPayloads: Array<Record<string, unknown>> = [];
    const cookieName = "pantheon_dev_session";
    const cookieValue = "f04-offline-cookie";
    const hasSessionCookie = (cookieHeader: string | undefined) =>
      Boolean(cookieHeader?.includes(`${cookieName}=${cookieValue}`));

    const mockBff = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/bff/auth/dev-login" && req.method === "POST") {
        let body = "";
        req.on("data", (chunk) => { body += String(chunk); });
        req.on("end", () => {
          devLoginPayloads.push(JSON.parse(body || "{}") as Record<string, unknown>);
          res.setHeader("Set-Cookie", `${cookieName}=${cookieValue}; HttpOnly; Path=/; SameSite=Lax`);
          res.statusCode = 200;
          res.end(JSON.stringify({ ok: true, data: { session: { authenticated: true, session_kind: "cookie" } } }));
        });
        return;
      }
      if (!hasSessionCookie(req.headers.cookie)) {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: { code: "AUTH_REQUIRED", message: "missing session" } }));
        return;
      }
      if (url.pathname === "/bff/me") {
        res.statusCode = 200;
        res.end(JSON.stringify({
          data: {
            operator_id: "op-f04",
            user: { id: "op-f04", display_name: "F04 Operator" },
            tenant: { id: "tenant-dev" },
            roles: ["operator"],
            capabilities: ["agora.workshop.v1"],
            environment: { name: "dev", deployment_stage: "dev", auth_mode: "strict" },
            session: { authenticated: true, session_kind: "cookie" },
          },
        }));
        return;
      }
      if (url.pathname === "/bff/auth/readiness") {
        res.statusCode = 200;
        res.end(JSON.stringify({
          data: {
            ready: true,
            authReady: true,
            providerReady: true,
            sourceCommitSha: "a".repeat(40),
            auth: {
              mode: "strict",
              strict: true,
              stub: false,
              sessionKind: "cookie",
              operatorRoleReady: true,
              interactionCapabilityReady: true,
            },
            identity: { operatorId: "op-f04", roles: ["operator"], tenantId: "tenant-dev" },
          },
        }));
        return;
      }
      if (url.pathname === "/bff/management/trade-journeys") {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: { items: [], total: 0 } }));
        return;
      }
      res.statusCode = 200;
      res.end(JSON.stringify({ data: { items: [] } }));
    });
    await new Promise<void>((resolveListen) => mockBff.listen(0, "127.0.0.1", resolveListen));
    const bffPort = (mockBff.address() as AddressInfo).port;
    const mockBffUrl = `http://127.0.0.1:${bffPort}`;

    const vitePort = await getFreePort();
    const viteChild = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { createServer } from "vite";
const server = await createServer({
  logLevel: "silent",
  define: {
    "import.meta.env.VITE_BFF_MODE": JSON.stringify("live"),
    "import.meta.env.VITE_BFF_FALLBACK": JSON.stringify("strict"),
    "import.meta.env.VITE_BFF_BASE_URL": JSON.stringify(""),
  },
  server: {
    host: "127.0.0.1",
    port: ${vitePort},
    strictPort: true,
    proxy: { "/bff": { target: ${JSON.stringify(mockBffUrl)}, changeOrigin: true } },
  },
});
await server.listen();
console.log("VITE_READY");
const stop = async () => { await server.close(); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
process.stdin.resume();
process.stdin.on("end", stop);`,
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          VITE_BFF_MODE: "live",
          VITE_BFF_FALLBACK: "strict",
          VITE_BFF_BASE_URL: "",
          VITE_GCP_IDENTITY_API_KEY: "AIza00000000000000000000000000000000000",
          VITE_GCP_IDENTITY_PROJECT_ID: "pantheon-dev-test",
          VITE_GCP_IDENTITY_AUTH_DOMAIN: "pantheon-dev-test.firebaseapp.com",
        },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    await new Promise<void>((resolveReady, rejectReady) => {
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        rejectReady(new Error(`Vite server did not become ready: ${stderr || stdout}`));
      }, 20_000);
      viteChild.stdout.on("data", (chunk) => {
        stdout += String(chunk);
        if (stdout.includes("VITE_READY")) {
          clearTimeout(timer);
          resolveReady();
        }
      });
      viteChild.stderr.on("data", (chunk) => { stderr += String(chunk); });
      viteChild.once("exit", (code) => {
        if (!stdout.includes("VITE_READY")) {
          clearTimeout(timer);
          rejectReady(new Error(`Vite server exited early (${code}): ${stderr || stdout}`));
        }
      });
    });
    const dir = mkdtempSync(join(tmpdir(), "f04-runtime-boot-"));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, "playwright.config.mjs"),
      `export default { testDir: ${JSON.stringify(dir)}, projects: [{ name: "chromium" }] };\n`,
    );
    const authHelperPath = resolve(root, "e2e/helpers/auth.ts");
    const specSource = `import { test, expect } from ${JSON.stringify(resolve(root, "node_modules/@playwright/test/index.mjs"))};
import { installHostedDevLogin } from ${JSON.stringify(authHelperPath)};

test("boots real app via installHostedDevLogin cookie flow", async ({ page }) => {
  const viteUrl = process.env.F04_VITE_URL;
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await installHostedDevLogin(page, {
    authPath: "/auth",
    clientId: "pantheon-dev-operator-a-v1",
    clientSecret: "offline-test-secret",
    feBaseUrl: viteUrl,
    from: "/management/trade-journeys",
    tenantId: "tenant-dev",
  });

  const postLoginBffResponses = [];
  page.on("response", (response) => {
    const parsed = new URL(response.url());
    if (!parsed.pathname.startsWith("/bff/")) return;
    postLoginBffResponses.push({
      method: response.request().method(),
      path: parsed.pathname,
      status: response.status(),
    });
  });

  await page.goto(viteUrl + "/management/trade-journeys", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => {
      const rootEl = document.querySelector("#root");
      return Boolean(rootEl && rootEl.childElementCount > 0 && window.location.pathname !== "/auth");
    },
    undefined,
    { timeout: 30_000 },
  );

  const runtimeCheck = await page.evaluate(async () => {
    const modPath = "/src/config/deploymentRuntime.ts";
    const mod = await import(/* @vite-ignore */ modPath);
    const resolved = mod.resolveDeploymentRuntimeConfig({ hostname: "app.dev.mvl-cap.tw" });
    const win = window as unknown as Record<string, unknown>;
    return {
      resolvedIsNull: resolved === null,
      hasLegacyBffRuntime: win.__PANTHEON_BFF_RUNTIME__ !== undefined,
      hasLegacyRuntimeConfig: win.__PANTHEON_RUNTIME_CONFIG__ !== undefined,
    };
  });
  expect(runtimeCheck).toEqual({
    resolvedIsNull: true,
    hasLegacyBffRuntime: false,
    hasLegacyRuntimeConfig: false,
  });
  expect(pageErrors).toEqual([]);
  expect(postLoginBffResponses.some((entry) => entry.path === "/bff/me" && entry.status === 200)).toBe(true);
  expect(postLoginBffResponses.filter((entry) => !["GET", "OPTIONS"].includes(entry.method))).toEqual([]);
});
`;
    writeFileSync(join(dir, "runtime-boot.spec.ts"), specSource);

    try {
      const viteUrl = `http://127.0.0.1:${vitePort}`;
      const pwRes = await new Promise<{ status: number | null; stdout: string; stderr: string }>(
        (resolveRun, rejectRun) => {
          const child = spawn(
            "npx",
            [
              "--no-install",
              "playwright",
              "test",
              "--config",
              join(dir, "playwright.config.mjs"),
              "--project=chromium",
              "--retries=0",
              "--reporter=line",
            ],
            {
              cwd: root,
              env: {
                ...process.env,
                F04_VITE_URL: viteUrl,
              },
              stdio: ["ignore", "pipe", "pipe"],
            },
          );
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (chunk) => { stdout += String(chunk); });
          child.stderr.on("data", (chunk) => { stderr += String(chunk); });
          child.on("error", rejectRun);
          child.on("close", (status) => resolveRun({ status, stdout, stderr }));
        },
      );
      expect(pwRes.status, `${pwRes.stdout}\n${pwRes.stderr}`).toBe(0);
      expect(devLoginPayloads).toHaveLength(1);
      expect(devLoginPayloads[0]).toMatchObject({
        grant_type: "client_credentials",
        client_id: "pantheon-dev-operator-a-v1",
        client_secret: "offline-test-secret",
        browser_session: true,
      });
    } finally {
      await new Promise<void>((resolveExit) => {
        if (viteChild.exitCode !== null) {
          resolveExit();
          return;
        }
        viteChild.once("exit", () => resolveExit());
        viteChild.stdin.end();
        viteChild.kill("SIGTERM");
        setTimeout(() => {
          if (viteChild.exitCode === null) viteChild.kill("SIGKILL");
          resolveExit();
        }, 5_000);
      });
      await new Promise<void>((resolveClose) => mockBff.close(() => resolveClose()));
    }
  }, 60_000);

  it("aligns Agora product journey with ResearchPlanPanel and dev-login evidence and keeps A1 winner gate reachable without weakening", async () => {
    const agoraJourneyRaw = readRepoFile("e2e/agora-product-journey.spec.ts");
    for (const removed of [
      "cmd-research-btn",
      "/research-runs",
      "PFG_AGORA_JOURNEY_E2E_GCP_",
      'getByPlaceholder("Email")',
      "gcp_email_password_login",
      "gcp_identity_platform",
      "pantheon.e2e.realWrites",
    ]) {
      expect(agoraJourneyRaw, `agora-product-journey should remove ${removed}`).not.toContain(removed);
    }
    for (const required of [
      "research-plan-panel",
      "research-plan-create",
      "research-plan-approve",
      "research-plan-dispatch",
      "/research-plans",
      "/approve",
      "/runs",
      "governed_dev_login",
      "assertHostedWriteCandidatePreflight",
    ]) {
      expect(agoraJourneyRaw, `agora-product-journey should include ${required}`).toContain(required);
    }
    for (const staleSecret of ["PFG_AGORA_JOURNEY_E2E_GCP_EMAIL", "PFG_AGORA_JOURNEY_E2E_GCP_PASSWORD"]) {
      expect(pfgAgoraRaw, `pfg-agora should not bind ${staleSecret}`).not.toContain(staleSecret);
      expect(integrationRaw, `integration gate should not bind ${staleSecret}`).not.toContain(staleSecret);
    }

    // Preserve A1 workflow gate ordering and strict condition without continue-on-error or bypasses.
    const agoraSteps = pfgAgora.jobs?.["hosted-acceptance"]?.steps ?? [];
    const productIdx = agoraSteps.findIndex((s) => s.name === "Run real Agora product journey hosted spec");
    const winnerIdx = agoraSteps.findIndex((s) => s.name === "Run real Agora winner branch live hosted spec");
    expect(productIdx).toBeGreaterThan(-1);
    expect(winnerIdx).toBe(productIdx + 1);
    expect(agoraSteps[productIdx].if).toBe("!inputs.workshop_persistence_only && !inputs.narrow_responsive_readonly");
    expect(agoraSteps[winnerIdx].if).toBe("!inputs.workshop_persistence_only && !inputs.narrow_responsive_readonly");
    expect(agoraSteps[productIdx]["continue-on-error"]).toBeUndefined();
    expect(agoraSteps[winnerIdx]["continue-on-error"]).toBeUndefined();
    expect(String(agoraSteps[winnerIdx].if)).not.toMatch(/always\(\)|failure\(\)/u);

    // Exercise real ResearchPlanPanel -> real research.ts client contract (create -> approve -> dispatch with If-Match).
    const mockBffFetch = vi.mocked(bffFetch);
    let planStatus: "absent" | "draft" | "approved" | "running" = "absent";
    let runs: Array<Record<string, unknown>> = [];
    const recordedPosts: Array<{ path: string; headers?: Record<string, string> }> = [];
    const planSnapshotEnvelope = () => {
      if (planStatus === "draft") {
        return {
          data: { plan_id: "plan-f04", status: "draft", stages: [{ stage_type: "prototype_backtest" }] },
          meta: { etag: 'W/"research-plan:plan-f04:v1"' },
          allowedActions: { approve: true, dispatch: false, cancel: true },
        };
      }
      if (planStatus === "approved") {
        return {
          data: { plan_id: "plan-f04", status: "approved", stages: [{ stage_type: "prototype_backtest" }] },
          meta: { etag: 'W/"research-plan:plan-f04:v2"' },
          allowedActions: { approve: false, dispatch: true, cancel: true },
        };
      }
      return {
        data: { plan_id: "plan-f04", status: "running", stages: [{ stage_type: "prototype_backtest" }] },
        meta: { etag: 'W/"research-plan:plan-f04:v3"' },
        allowedActions: { approve: false, dispatch: false, cancel: true },
      };
    };
    mockBffFetch.mockImplementation(async (req: unknown) => {
      const r = req as { method: string; path: string; headers?: Record<string, string> };
      if (r.method === "POST") {
        recordedPosts.push({ path: r.path, headers: r.headers });
      }
      if (r.method === "GET" && r.path === "/bff/agora/workshops/ws-f04/research-plans") {
        return { items: planStatus === "absent" ? [] : [planSnapshotEnvelope().data] };
      }
      if (r.method === "POST" && r.path === "/bff/agora/workshops/ws-f04/research-plans") {
        planStatus = "draft";
        return planSnapshotEnvelope();
      }
      if (r.method === "GET" && r.path === "/bff/agora/research-plans/plan-f04") {
        return planSnapshotEnvelope();
      }
      if (r.method === "POST" && r.path === "/bff/agora/research-plans/plan-f04/approve") {
        expect(r.headers?.["If-Match"]).toBe('W/"research-plan:plan-f04:v1"');
        planStatus = "approved";
        return { status: "completed", data: { plan_id: "plan-f04", status: "approved" }, meta: { etag: 'W/"research-plan:plan-f04:v2"' } };
      }
      if (r.method === "POST" && r.path === "/bff/agora/research-plans/plan-f04/runs") {
        expect(r.headers?.["If-Match"]).toBe('W/"research-plan:plan-f04:v2"');
        planStatus = "running";
        runs = [{ run_id: "run-f04", execution_status: "queued", outcome: "pending", progress: { phase: "queued", percent: 0, updated_at: "2026-12-21T00:00:00Z" } }];
        return { status: "queued", data: { run_id: "run-f04", plan_id: "plan-f04" }, meta: {} };
      }
      if (r.method === "GET" && r.path === "/bff/agora/research-plans/plan-f04/runs") {
        return { items: runs };
      }
      throw new Error(`Unexpected bffFetch call: ${r.method} ${r.path}`);
    });

    render(
      React.createElement(ResearchPlanPanel, {
        workshopId: "ws-f04",
        strategySpec: { strategyId: "strat-f04", registryId: "reg-f04" },
      }),
    );
    fireEvent.click(await screen.findByTestId("research-plan-create"));
    const planCard = await screen.findByTestId("research-plan-plan-f04");
    expect(planCard).toBeDefined();
    await waitFor(() => expect(screen.getByTestId("research-plan-approve")).toBeEnabled());
    fireEvent.click(screen.getByTestId("research-plan-approve"));
    await waitFor(() => expect(screen.getByTestId("research-plan-dispatch")).toBeEnabled());
    fireEvent.click(screen.getByTestId("research-plan-dispatch"));
    expect(await screen.findByTestId("research-run-run-f04")).toBeDefined();
    expect(recordedPosts.map((p) => p.path)).toEqual([
      "/bff/agora/workshops/ws-f04/research-plans",
      "/bff/agora/research-plans/plan-f04/approve",
      "/bff/agora/research-plans/plan-f04/runs",
    ]);

    // Verify A1 winner spec collects 1 test and workflow validator enforces zero-skip non-empty result.
    const listRes = spawnSync(
      "npx",
      [
        "--no-install",
        "playwright",
        "test",
        "e2e/agora-winner-branch-hosted.spec.ts",
        "--project=chromium",
        "--list",
        "--reporter=json",
      ],
      { cwd: root, encoding: "utf8" },
    );
    expect(listRes.status, listRes.stderr).toBe(0);
    const listed = JSON.parse(listRes.stdout) as { suites?: Array<{ specs?: unknown[]; suites?: unknown[] }> };
    const countSpecs = (suites: Array<{ specs?: unknown[]; suites?: unknown[] }> | undefined): number =>
      (suites ?? []).reduce(
        (sum, s) => sum + (s.specs?.length ?? 0) + countSpecs(s.suites as Array<{ specs?: unknown[]; suites?: unknown[] }> | undefined),
        0,
      );
    expect(countSpecs(listed.suites)).toBe(1);

    const a1Run = agoraSteps[winnerIdx].run ?? "";
    const validatorMatch = a1Run.match(/<<'NODE'\n([\s\S]*?)\nNODE/);
    expect(validatorMatch, "A1 zero-skip node validator").not.toBeNull();
    const valDir = mkdtempSync(join(tmpdir(), "f04-a1-val-"));
    tempDirs.push(valDir);
    const runValidator = (stats: Record<string, number>, name: string) => {
      const file = join(valDir, name);
      writeFileSync(file, JSON.stringify({ stats }));
      return spawnSync(process.execPath, ["--input-type=module", "-", file], {
        cwd: root,
        encoding: "utf8",
        input: validatorMatch![1],
      });
    };
    expect(runValidator({ expected: 1, skipped: 0, unexpected: 0, flaky: 0 }, "pass.json").status).toBe(0);
    expect(runValidator({ expected: 0, skipped: 0, unexpected: 0, flaky: 0 }, "empty.json").status).not.toBe(0);
    expect(runValidator({ expected: 1, skipped: 1, unexpected: 0, flaky: 0 }, "skip.json").status).not.toBe(0);
  }, 60_000);

  it("rejects incompatible profiles, mismatched SHAs, and invalid BFF versions in Agora write preflight with zero auth or mutation calls", async () => {
    const feSha = "a".repeat(40);
    const bffSha = "b".repeat(40);
    const wrongSha = "c".repeat(40);

    const makeClient = (
      deploymentPayload: Record<string, unknown>,
      versionPayload: Record<string, unknown>,
    ) => {
      const calls: string[] = [];
      return {
        calls,
        request: {
          get: async (url: string) => {
            calls.push(url);
            if (url.includes("/deployment.json")) {
              return { ok: () => true, status: () => 200, json: async () => deploymentPayload };
            }
            if (url.includes("/bff/version")) {
              return { ok: () => true, status: () => 200, json: async () => versionPayload };
            }
            throw new Error(`Unexpected preflight call: ${url}`);
          },
        },
      };
    };

    const baseBuildMode = {
      VITE_BFF_MODE: "live",
      VITE_BFF_FALLBACK: "strict",
      VITE_BFF_EMBEDDED_BEARER_TOKEN: "false",
      VITE_BFF_REAL_WRITES: "true",
    };
    const goodWriteProof = {
      commit: feSha,
      bffCommit: bffSha,
      deploymentProfile: "write-proof",
      profile: "write-proof",
      buildMode: baseBuildMode,
    };
    const goodOperatorLive = {
      ...goodWriteProof,
      deploymentProfile: "operator-live",
      profile: "operator-live",
    };
    const goodVersion = { source_commit_known: true, source_commit_sha: bffSha };
    const baseOpts = {
      feBaseUrl: "https://app.dev.mvl-cap.tw",
      bffBaseUrl: "https://api.dev.mvl-cap.tw",
      expectedFeSha: feSha,
      expectedBffSha: bffSha,
      tenantId: "tenant-dev",
      taskId: "PFG-AGORA-JOURNEY-E2E-20260820",
    };

    // Valid write-proof & operator-live pass with only deployment.json + /bff/version
    for (const dep of [goodWriteProof, goodOperatorLive]) {
      const client = makeClient(dep, goodVersion);
      const res = await assertHostedWriteCandidatePreflight({ ...baseOpts, request: client.request });
      expect(res.servedFeSha).toBe(feSha);
      expect(res.servedBffSha).toBe(bffSha);
      expect(res.liveBffSha).toBe(bffSha);
      expect(client.calls).toHaveLength(2);
      expect(client.calls[0]).toContain("/deployment.json");
      expect(client.calls[1]).toContain("/bff/version");
    }

    // Zero-request validation failures (bad hosts, tenant, or SHAs)
    for (const badOpts of [
      { ...baseOpts, feBaseUrl: "http://app.dev.mvl-cap.tw" },
      { ...baseOpts, feBaseUrl: "https://evil.example.test" },
      { ...baseOpts, bffBaseUrl: "https://pantheon-lupin-dev-bff.34.81.75.241.sslip.io" },
      { ...baseOpts, tenantId: "pantheon-dev" },
      { ...baseOpts, expectedFeSha: "" },
      { ...baseOpts, expectedFeSha: "deadbeef" },
      { ...baseOpts, expectedFeSha: "0".repeat(40) },
      { ...baseOpts, expectedBffSha: "" },
      { ...baseOpts, expectedBffSha: "0".repeat(40) },
    ]) {
      const client = makeClient(goodWriteProof, goodVersion);
      await expect(assertHostedWriteCandidatePreflight({ ...badOpts, request: client.request })).rejects.toThrow();
      expect(client.calls).toEqual([]);
    }

    // Incompatible deployment profiles, mismatched flags, or mismatched deployment.json SHAs fail BEFORE /bff/version
    for (const badDep of [
      { ...goodWriteProof, deploymentProfile: "read-only", profile: "read-only", buildMode: { ...baseBuildMode, VITE_BFF_REAL_WRITES: "false" } },
      { ...goodWriteProof, deploymentProfile: "read-only-restore", profile: "read-only-restore", buildMode: { ...baseBuildMode, VITE_BFF_REAL_WRITES: "false" } },
      { ...goodWriteProof, deploymentProfile: "write-proof", profile: "read-only" },
      { ...goodWriteProof, buildMode: { ...baseBuildMode, VITE_BFF_REAL_WRITES: "false" } },
      { ...goodWriteProof, commit: wrongSha },
      { ...goodWriteProof, bffCommit: wrongSha },
    ]) {
      const client = makeClient(badDep, goodVersion);
      await expect(assertHostedWriteCandidatePreflight({ ...baseOpts, request: client.request })).rejects.toThrow();
      expect(client.calls).toHaveLength(1);
      expect(client.calls[0]).toContain("/deployment.json");
    }

    // Invalid /bff/version payloads fail before any auth or mutation calls
    for (const badVer of [
      { source_commit_known: false, source_commit_sha: bffSha },
      { source_commit_known: "true", source_commit_sha: bffSha },
      { source_commit_known: 1, source_commit_sha: bffSha },
      { source_commit_known: null, source_commit_sha: bffSha },
      { source_commit_sha: bffSha },
      { source_commit_known: true, source_commit_sha: 12345 },
      { source_commit_known: true, source_commit_sha: wrongSha },
    ]) {
      const client = makeClient(goodWriteProof, badVer);
      await expect(assertHostedWriteCandidatePreflight({ ...baseOpts, request: client.request })).rejects.toThrow();
      expect(client.calls).toHaveLength(2);
      expect(client.calls[0]).toContain("/deployment.json");
      expect(client.calls[1]).toContain("/bff/version");
    }

    // Offline Playwright execution on agora-product-journey.spec.ts rejects wrong host and empty SHAs with zero requests
    let counter = 0;
    const server = http.createServer((_req, res) => {
      counter += 1;
      res.statusCode = 500;
      res.end("{}");
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const wrongUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const runJourney = (env: Record<string, string>) =>
        spawnSync(
          "npx",
          ["--no-install", "playwright", "test", "e2e/agora-product-journey.spec.ts", "--project=chromium", "--retries=0", "--reporter=line"],
          {
            cwd: root,
            encoding: "utf8",
            env: {
              PATH: process.env.PATH ?? "",
              HOME: process.env.HOME ?? "",
              TMPDIR: process.env.TMPDIR ?? tmpdir(),
              PFG_AGORA_JOURNEY_E2E: "1",
              PANTHEON_TENANT_ID: "tenant-dev",
              PANTHEON_BFF_TENANT_ID: "tenant-dev",
              ...env,
            },
          },
        );

      const wrongHostRes = runJourney({
        PANTHEON_FE_BASE_URL: wrongUrl,
        PANTHEON_BFF_BASE_URL: wrongUrl,
        PANTHEON_BROWSER_BFF_BASE_URL: wrongUrl,
        EXPECTED_FE_SHA: feSha,
        EXPECTED_BFF_SHA: bffSha,
      });
      expect(wrongHostRes.status).not.toBe(0);
      expect(counter).toBe(0);

      const missingShaRes = runJourney({
        PANTHEON_FE_BASE_URL: "https://app.dev.mvl-cap.tw",
        PANTHEON_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
        PANTHEON_BROWSER_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
        EXPECTED_FE_SHA: "",
        EXPECTED_BFF_SHA: "",
      });
      expect(missingShaRes.status).not.toBe(0);
      expect(`${missingShaRes.stdout}\n${missingShaRes.stderr}`).toContain("expected FE SHA");
      expect(counter).toBe(0);
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  }, 60_000);

  it("round-4 (1): verifies bilingual CandidateReviewDrawer readback, backdrop close before event-row click, and heading regex", async () => {
    const agoraJourneyRaw = readRepoFile("e2e/agora-product-journey.spec.ts");
    const readbackPattern = /Decision read back from the canonical candidate pool\.|已從正式候選池讀回決定。/;
    expect(agoraJourneyRaw).toContain(readbackPattern.source);
    expect(agoraJourneyRaw).toContain("照規則 vs 人工干預|Rule vs human intervention");

    const closeIdx = agoraJourneyRaw.indexOf('page.getByTestId("candidate-review-drawer-close").click()');
    const drawerHiddenIdx = agoraJourneyRaw.indexOf('page.getByTestId(`candidate-review-drawer-${poolId}`),\n      ).toBeHidden');
    const backdropHiddenIdx = agoraJourneyRaw.indexOf('page.getByTestId("candidate-review-drawer-backdrop"),\n      ).toBeHidden');
    // consultThenDecide performs the event-row click.
    const eventRowClickIdx = agoraJourneyRaw.indexOf("await consultThenDecide(page");
    expect(closeIdx).toBeGreaterThan(-1);
    expect(drawerHiddenIdx).toBeGreaterThan(closeIdx);
    expect(backdropHiddenIdx).toBeGreaterThan(drawerHiddenIdx);
    expect(eventRowClickIdx).toBeGreaterThan(backdropHiddenIdx);

    const scoreFixture = [
      {
        candidate_id: "cand-r4-1",
        pool_id: "pool-r4",
        recipe_id: "winner_branch_v1",
        recipe_version: 1,
        raw_score: 70,
        penalty_score: 5,
        evidence_confidence: 0.8,
        effective_score: 65,
        rank: 1,
        band: "priority_review" as const,
        components: [],
        blockers: [],
        data_cutoff: "2026-12-21T00:00:00Z",
        scored_at: "2026-12-21T00:00:00Z",
        override_reason: null,
      },
    ];
    const membersFixture = {
      etag: '"etag-r4"',
      pageInfo: null,
      meta: {
        snapshot_at: "2026-12-21T00:00:00Z",
        freshness: {
          pool_snapshot_at: null,
          data_cutoff: null,
          last_score_run_at: null,
        },
      },
      items: [
        {
          artifact_id: "cand-r4-1",
          strategy_ref: "strat-r4",
          title: "R4 Candidate",
          lifecycle_state: "candidate" as const,
          producing_persona_id: "persona-r4",
          created_at: "2026-12-21T00:00:00Z",
          fields: {
            rationale: { availability: "unavailable" as const, reason: "not_recorded" as const },
            concerns: { availability: "unavailable" as const, reason: "not_recorded" as const },
            next_event: { availability: "unavailable" as const, reason: "not_recorded" as const },
            evidence: { availability: "unavailable" as const, reason: "not_recorded" as const },
            details: { availability: "unavailable" as const, reason: "not_recorded" as const },
          },
          as_of: "2026-12-21T00:00:00Z",
          score_semantics: {
            effective_score: { kind: "recipe_weighted_score" as const, availability: "available" as const, is_confidence_score: false as const },
            sharpe_summary: { kind: "sharpe_ratio" as const, availability: "unavailable" as const, is_confidence_score: false as const, reason: "score_not_run" as const },
          },
        },
      ],
    };

    const previousLang = i18n.language;
    try {
      for (const locale of ["zh-TW", "en-US"] as const) {
        await i18n.changeLanguage(locale);
        expect(i18n.t("agora.tradingRoom.candidateReview.readbackLoading")).not.toMatch(readbackPattern);
        expect(i18n.t("agora.tradingRoom.candidateReview.readbackUnavailable")).not.toMatch(readbackPattern);
        expect(i18n.t("agora.performance.ruleVsHuman.title")).toMatch(/照規則 vs 人工干預|Rule vs human intervention/i);

        vi.mocked(getCandidatePoolScore).mockResolvedValueOnce(scoreFixture);
        vi.mocked(listCandidatePoolMembers)
          .mockResolvedValueOnce(membersFixture)
          .mockResolvedValueOnce(membersFixture);
        vi.mocked(reviewCandidateMember).mockResolvedValueOnce({});

        const Wrapper = () => {
          const [open, setOpen] = React.useState(true);
          return React.createElement(CandidateReviewDrawer, {
            poolId: "pool-r4",
            open,
            onClose: () => setOpen(false),
          });
        };
        render(React.createElement(Wrapper));
        fireEvent.click(await screen.findByTestId("candidate-decide-approve_for_monitoring-cand-r4-1"));
        fireEvent.click(await screen.findByTestId("candidate-confirm-cand-r4-1"));
        const readback = await screen.findByTestId("candidate-decision-readback-cand-r4-1");
        await waitFor(() => expect(readback.textContent ?? "").toMatch(readbackPattern));
        if (locale === "zh-TW") {
          expect(readback.textContent).toBe("已從正式候選池讀回決定。");
        } else {
          expect(readback.textContent).toBe("Decision read back from the canonical candidate pool.");
        }
        fireEvent.click(screen.getByTestId("candidate-review-drawer-close"));
        await waitFor(() => {
          expect(screen.queryByTestId("candidate-review-drawer-pool-r4")).toBeNull();
          expect(screen.queryByTestId("candidate-review-drawer-backdrop")).toBeNull();
        });
        cleanup();
      }
    } finally {
      await i18n.changeLanguage(previousLang || "zh-TW");
    }

    // Real headless Chromium check using real CandidateReviewDrawer + real i18n verifying backdrop interception and close
    const vitePort = await getFreePort();
    const viteChild = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { createServer } from "vite";
const virtualId = "virtual:f04-drawer-harness";
const resolvedId = "\\0" + virtualId;
const harnessCode = \`
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import i18n from "/src/i18n/index.ts";
import { CandidateReviewDrawer } from "/src/agora/components/CandidateReviewDrawer.tsx";
function App() {
  const [open, setOpen] = useState(true);
  const [clicked, setClicked] = useState(false);
  return React.createElement(
    "div",
    null,
    React.createElement("button", { "data-testid": "event-row-ev-r4", onClick: () => setClicked(true), style: { position: "fixed", top: 20, left: 20, zIndex: 1, padding: "12px 20px" } }, "Event Row"),
    clicked ? React.createElement("div", { "data-testid": "event-row-clicked" }, "clicked") : null,
    React.createElement(CandidateReviewDrawer, { poolId: "pool-r4", open, onClose: () => setOpen(false) })
  );
}
i18n.changeLanguage("zh-TW").then(() => {
  createRoot(document.getElementById("root")).render(React.createElement(App));
});
\`;
const server = await createServer({
  logLevel: "silent",
  plugins: [{
    name: "f04-drawer-harness",
    configureServer(srv) {
      srv.middlewares.use("/__f04-drawer", async (_req, res) => {
        const html = '<!doctype html><html><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:f04-drawer-harness"></script></body></html>';
        res.setHeader("Content-Type", "text/html");
        res.end(await srv.transformIndexHtml("/__f04-drawer", html));
      });
    },
    resolveId(id) { if (id === virtualId) return resolvedId; },
    load(id) { if (id === resolvedId) return harnessCode; },
  }],
  server: { host: "127.0.0.1", port: ${vitePort}, strictPort: true },
});
await server.listen();
console.log("VITE_DRAWER_READY");
const stop = async () => { await server.close(); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
process.stdin.resume();
process.stdin.on("end", stop);`,
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          VITE_BFF_MODE: "live",
          VITE_BFF_FALLBACK: "strict",
          VITE_BFF_BASE_URL: "",
        },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    await new Promise<void>((resolveReady, rejectReady) => {
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => rejectReady(new Error(`Vite drawer server timeout: ${stderr || stdout}`)), 20_000);
      viteChild.stdout.on("data", (chunk) => {
        stdout += String(chunk);
        if (stdout.includes("VITE_DRAWER_READY")) {
          clearTimeout(timer);
          resolveReady();
        }
      });
      viteChild.stderr.on("data", (chunk) => { stderr += String(chunk); });
      viteChild.once("exit", (code) => {
        if (!stdout.includes("VITE_DRAWER_READY")) {
          clearTimeout(timer);
          rejectReady(new Error(`Vite drawer server exited early (${code}): ${stderr || stdout}`));
        }
      });
    });

    const dir = mkdtempSync(join(tmpdir(), "f04-drawer-pw-"));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, "playwright.config.mjs"),
      `export default { testDir: ${JSON.stringify(dir)}, projects: [{ name: "chromium" }] };\n`,
    );
    writeFileSync(
      join(dir, "drawer.spec.mjs"),
      `import { test, expect } from ${JSON.stringify(resolve(root, "node_modules/@playwright/test/index.mjs"))};
test("zh-TW readback + backdrop interception + close unblocks event-row", async ({ page }) => {
  const score = [{
    candidate_id: "cand-r4-1",
    pool_id: "pool-r4",
    recipe_id: "winner_branch_v1",
    recipe_version: 1,
    raw_score: 70,
    penalty_score: 5,
    evidence_confidence: 0.8,
    effective_score: 65,
    rank: 1,
    band: "priority_review",
    components: [],
    blockers: [],
    data_cutoff: "2026-12-21T00:00:00Z",
    scored_at: "2026-12-21T00:00:00Z",
    override_reason: null,
  }];
  const members = {
    items: [{
      artifact_id: "cand-r4-1",
      strategy_ref: "strat-r4",
      title: "R4 Candidate",
      lifecycle_state: "candidate",
      producing_persona_id: "persona-r4",
      created_at: "2026-12-21T00:00:00Z",
      fields: {},
      as_of: "2026-12-21T00:00:00Z",
      score_semantics: {},
    }],
    meta: { snapshot_at: "2026-12-21T00:00:00Z", freshness: {} },
  };
  await page.route("**/bff/agora/candidate-pools/pool-r4/score", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: score }) }),
  );
  await page.route("**/bff/agora/candidate-pools/pool-r4/members", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", headers: { ETag: '"etag-r4"' }, body: JSON.stringify(members) }),
  );
  await page.route("**/bff/agora/candidate-pools/pool-r4/members/cand-r4-1/review", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ decision: "approve_for_monitoring" }) }),
  );
  await page.goto(process.env.F04_DRAWER_URL, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("candidate-review-drawer-pool-r4")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("candidate-decide-approve_for_monitoring-cand-r4-1").click();
  await page.getByTestId("candidate-confirm-cand-r4-1").click();
  const readback = page.getByTestId("candidate-decision-readback-cand-r4-1");
  await expect(readback).toContainText(/Decision read back from the canonical candidate pool\\.|已從正式候選池讀回決定。/, { timeout: 10_000 });
  await expect(readback).toContainText("已從正式候選池讀回決定。");

  // While open, candidate-review-drawer-backdrop intercepts the event-row click
  await expect(page.getByTestId("event-row-ev-r4").click({ timeout: 1_500 })).rejects.toThrow(/candidate-review-drawer-backdrop|intercepts pointer events/i);

  // Closing the drawer and waiting for backdrop hidden unblocks the event-row click
  await page.getByTestId("candidate-review-drawer-close").click();
  await expect(page.getByTestId("candidate-review-drawer-pool-r4")).toBeHidden({ timeout: 10_000 });
  await expect(page.getByTestId("candidate-review-drawer-backdrop")).toBeHidden({ timeout: 10_000 });
  await page.getByTestId("event-row-ev-r4").click();
  await expect(page.getByTestId("event-row-clicked")).toBeVisible();
});
`,
    );
    try {
      const pwRes = await new Promise<{ status: number | null; stdout: string; stderr: string }>(
        (resolveRun, rejectRun) => {
          const child = spawn(
            "npx",
            ["--no-install", "playwright", "test", "--config", join(dir, "playwright.config.mjs"), "--project=chromium", "--retries=0", "--reporter=line"],
            {
              cwd: root,
              env: { ...process.env, F04_DRAWER_URL: `http://127.0.0.1:${vitePort}/__f04-drawer` },
              stdio: ["ignore", "pipe", "pipe"],
            },
          );
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (chunk) => { stdout += String(chunk); });
          child.stderr.on("data", (chunk) => { stderr += String(chunk); });
          child.on("error", rejectRun);
          child.on("close", (status) => resolveRun({ status, stdout, stderr }));
        },
      );
      expect(pwRes.status, `${pwRes.stdout}\n${pwRes.stderr}`).toBe(0);
    } finally {
      await new Promise<void>((resolveExit) => {
        if (viteChild.exitCode !== null) {
          resolveExit();
          return;
        }
        viteChild.once("exit", () => resolveExit());
        viteChild.stdin.end();
        viteChild.kill("SIGTERM");
        setTimeout(() => {
          if (viteChild.exitCode === null) viteChild.kill("SIGKILL");
          resolveExit();
        }, 5_000);
      });
    }
  }, 60_000);

  it("round-4 (2): correlates workspace GET 404 only with same-strategy proposal POST in real validators and handles Winner fresh/saved modes", () => {
    const agoraJourneyRaw = readRepoFile("e2e/agora-product-journey.spec.ts");
    const winnerRaw = readRepoFile("e2e/agora-winner-branch-hosted.spec.ts");
    expect(agoraJourneyRaw).toContain("assertAgoraStrictLiveTraffic(");
    expect(winnerRaw).toContain("assertAgoraWinnerRequiredNetwork(");
    expect(winnerRaw).toContain("/trading-room/workspace?strategy_version=");
    expect(winnerRaw).toContain('"fresh_proposal"');
    expect(winnerRaw).toContain('"saved_workspace"');
    expect(winnerRaw).toContain("allowExpectedWorkspaceMiss: workspaceMode === \"fresh_proposal\"");

    const feBaseUrl = "https://app.dev.mvl-cap.tw";
    const bffBaseUrl = "https://api.dev.mvl-cap.tw";
    const freshRequired = [
      "/bff/agora/workshops",
      "/cards",
      "/readiness",
      "/bff/agora/trading-room",
      "/trading-room/proposals",
      "/layout",
      "/revision-proposals",
      "/versions",
      "/rollback",
    ];
    const savedRequired = [
      "/bff/agora/workshops",
      "/cards",
      "/readiness",
      "/bff/agora/trading-room",
      "/trading-room/workspace",
      "/layout",
      "/revision-proposals",
      "/versions",
      "/rollback",
    ];
    const baseWinner2xx = (extra: Array<{ auth: "absent" | "present"; method: string; path: string; status?: number }>) => [
      { auth: "present" as const, method: "GET", path: "/bff/agora/workshops", status: 200 },
      { auth: "present" as const, method: "GET", path: "/bff/agora/workshops/ws-1/cards", status: 200 },
      { auth: "present" as const, method: "GET", path: "/bff/agora/workshops/ws-1/readiness", status: 200 },
      ...extra,
      { auth: "present" as const, method: "PATCH", path: "/bff/agora/trading-room/workspaces/w-1/layout", status: 200 },
      { auth: "present" as const, method: "POST", path: "/bff/agora/trading-room/workspaces/w-1/widgets/x/revision-proposals", status: 200 },
      { auth: "present" as const, method: "GET", path: "/bff/agora/trading-room/workspaces/w-1/versions", status: 200 },
      { auth: "present" as const, method: "POST", path: "/bff/agora/trading-room/workspaces/w-1/versions/v1/rollback", status: 200 },
    ].map((e) => ({ ...e, url: `${bffBaseUrl}${e.path}` }));
    const toStrict = (entries: Array<{ auth: "absent" | "present"; method: string; path: string; status?: number }>) =>
      entries.map((e) => ({
        authorization: e.auth === "present",
        method: e.method,
        origin: bffBaseUrl,
        path: e.path,
        status: e.status,
      }));

    // 2xx-only control passes both
    const control = baseWinner2xx([
      { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
    ]);
    expect(() => assertAgoraStrictLiveTraffic(toStrict(control), { feBaseUrl, bffBaseUrl })).not.toThrow();
    expect(() => assertAgoraWinnerRequiredNetwork(control, { feBaseUrl, requiredPaths: freshRequired })).not.toThrow();

    // Correlated authenticated workspace GET 404 -> same-strategy proposal POST 201 passes both
    const correlated = baseWinner2xx([
      { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 404 },
      { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
    ]);
    expect(isExpectedTradingRoomWorkspaceLookupMiss(correlated, 3)).toBe(true);
    expect(() => assertAgoraStrictLiveTraffic(toStrict(correlated), { feBaseUrl, bffBaseUrl })).not.toThrow();
    expect(() => assertAgoraWinnerRequiredNetwork(correlated, { feBaseUrl, requiredPaths: freshRequired })).not.toThrow();

    // URL-encoded strategy ID correlated miss passes both
    const encoded = baseWinner2xx([
      { auth: "present", method: "GET", path: "/bff/agora/strategies/strat%2F1/trading-room/workspace", status: 404 },
      { auth: "present", method: "POST", path: "/bff/agora/strategies/strat%2F1/trading-room/proposals", status: 200 },
    ]);
    expect(() => assertAgoraStrictLiveTraffic(toStrict(encoded), { feBaseUrl, bffBaseUrl })).not.toThrow();
    expect(() => assertAgoraWinnerRequiredNetwork(encoded, { feBaseUrl, requiredPaths: freshRequired })).not.toThrow();

    // Negative controls that MUST fail both validators
    const fatalCases: Array<{ label: string; events: ReturnType<typeof baseWinner2xx> }> = [
      {
        label: "different strategy proposal",
        events: baseWinner2xx([
          { auth: "present", method: "GET", path: "/bff/agora/strategies/s1/trading-room/workspace", status: 404 },
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s2/trading-room/proposals", status: 201 },
        ]),
      },
      {
        label: "proposal POST before 404 (trailing 404)",
        events: baseWinner2xx([
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
          { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 404 },
        ]),
      },
      {
        label: "workspace 404 followed by failing proposal POST 500",
        events: baseWinner2xx([
          { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 404 },
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 500 },
        ]),
      },
      {
        label: "workspace GET 500 with proposal 201",
        events: baseWinner2xx([
          { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 500 },
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
        ]),
      },
      {
        label: "workspace GET 403 with proposal 201",
        events: baseWinner2xx([
          { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 403 },
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
        ]),
      },
      {
        label: "workspace GET 401 with proposal 201",
        events: baseWinner2xx([
          { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 401 },
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
        ]),
      },
      {
        label: "non-workspace GET 404",
        events: baseWinner2xx([
          { auth: "present", method: "GET", path: "/bff/agora/workshops/ws-missing", status: 404 },
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
        ]),
      },
      {
        label: "workspace POST 404",
        events: baseWinner2xx([
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/workspace", status: 404 },
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
        ]),
      },
      {
        label: "unauthenticated workspace GET 404 with proposal 201",
        events: baseWinner2xx([
          { auth: "absent", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 404 },
          { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
        ]),
      },
      {
        label: "uncorrelated workspace 404 without proposal POST",
        events: baseWinner2xx([
          { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 404 },
        ]),
      },
    ];
    for (const tc of fatalCases) {
      expect(
        () => assertAgoraStrictLiveTraffic(toStrict(tc.events), { feBaseUrl, bffBaseUrl }),
        `strict-live must reject: ${tc.label}`,
      ).toThrow();
      expect(
        () => assertAgoraWinnerRequiredNetwork(tc.events, { feBaseUrl, requiredPaths: freshRequired }),
        `winner must reject: ${tc.label}`,
      ).toThrow();
    }

    // Winner saved_workspace mode: GET 200 restore passes without proposal POST; 404 fails even with proposal POST
    const savedOk = baseWinner2xx([
      { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 200 },
    ]);
    expect(() =>
      assertAgoraWinnerRequiredNetwork(savedOk, {
        feBaseUrl,
        requiredPaths: savedRequired,
        allowExpectedWorkspaceMiss: false,
      }),
    ).not.toThrow();
    const savedWith404 = baseWinner2xx([
      { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 404 },
      { auth: "present", method: "POST", path: "/bff/agora/strategies/s/trading-room/proposals", status: 201 },
      { auth: "present", method: "GET", path: "/bff/agora/strategies/s/trading-room/workspace", status: 200 },
    ]);
    expect(() =>
      assertAgoraWinnerRequiredNetwork(savedWith404, {
        feBaseUrl,
        requiredPaths: savedRequired,
        allowExpectedWorkspaceMiss: false,
      }),
    ).toThrow();
  });

  it("round-4 (3): enforces write preflight on Persona desktop and Winner without forced realWrites or empty-SHA bypass", async () => {
    const personaRaw = readRepoFile("e2e/persona-interaction-cross-repo-hosted.spec.ts");
    const winnerRaw = readRepoFile("e2e/agora-winner-branch-hosted.spec.ts");
    expect(personaRaw).not.toContain("pantheon.e2e.realWrites");
    expect(winnerRaw).not.toContain("pantheon.e2e.realWrites");
    expect(winnerRaw).not.toContain("if (EXPECTED_FE_SHA || EXPECTED_BFF_SHA)");
    expect(personaRaw).toContain("assertPersonaWriteCandidatePreflight(request)");
    expect(winnerRaw).toContain("assertWinnerWriteCandidatePreflight(request)");
    expect(personaRaw.match(/await assertPersonaWriteCandidatePreflight\(request\);/g) ?? []).toHaveLength(4);
    expect(winnerRaw.match(/await assertWinnerWriteCandidatePreflight\(request\);/g) ?? []).toHaveLength(2);

    const feSha = "a".repeat(40);
    const bffSha = "b".repeat(40);
    const wrongSha = "c".repeat(40);
    const buildMode = {
      VITE_BFF_MODE: "live",
      VITE_BFF_FALLBACK: "strict",
      VITE_BFF_EMBEDDED_BEARER_TOKEN: "false",
      VITE_BFF_REAL_WRITES: "true",
    };
    const goodDep = {
      commit: feSha,
      bffCommit: bffSha,
      deploymentProfile: "write-proof",
      profile: "write-proof",
      buildMode,
    };
    const readOnlyDep = {
      commit: feSha,
      bffCommit: bffSha,
      deploymentProfile: "read-only",
      profile: "read-only",
      buildMode: { ...buildMode, VITE_BFF_REAL_WRITES: "false" },
    };
    const goodVer = { source_commit_known: true, source_commit_sha: bffSha };

    for (const taskId of ["PINT-PERSONA-INTERACTION-WRITE-PROOF", "AG-DYNUI-FULL-006"] as const) {
      const base = {
        feBaseUrl: "https://app.dev.mvl-cap.tw",
        bffBaseUrl: "https://api.dev.mvl-cap.tw",
        expectedFeSha: feSha,
        expectedBffSha: bffSha,
        tenantId: "tenant-dev",
        taskId,
      };
      // Missing FE SHA -> zero requests
      const cMissing: string[] = [];
      await expect(
        assertHostedWriteCandidatePreflight({
          ...base,
          expectedFeSha: "",
          request: { get: async (url) => { cMissing.push(url); throw new Error("unexpected"); } },
        }),
      ).rejects.toThrow(/expected FE SHA/);
      expect(cMissing).toEqual([]);

      // Mismatched FE SHA -> fails at deployment.json before /bff/version
      const cMismatch: string[] = [];
      await expect(
        assertHostedWriteCandidatePreflight({
          ...base,
          request: {
            get: async (url) => {
              cMismatch.push(url);
              return { ok: () => true, status: () => 200, json: async () => ({ ...goodDep, commit: wrongSha }) };
            },
          },
        }),
      ).rejects.toThrow(/FE commit mismatch/);
      expect(cMismatch).toHaveLength(1);
      expect(cMismatch[0]).toContain("/deployment.json");

      // Two-phase: write-proof initially passes, restored read-only fails before any mutation
      let phase: "write" | "restored" = "write";
      const cTwoPhase: string[] = [];
      const twoPhaseClient = {
        get: async (url: string) => {
          cTwoPhase.push(url);
          if (url.includes("/deployment.json")) {
            return { ok: () => true, status: () => 200, json: async () => (phase === "write" ? goodDep : readOnlyDep) };
          }
          return { ok: () => true, status: () => 200, json: async () => goodVer };
        },
      };
      await expect(assertHostedWriteCandidatePreflight({ ...base, request: twoPhaseClient })).resolves.toMatchObject({
        profile: "write-proof",
        servedFeSha: feSha,
      });
      phase = "restored";
      await expect(assertHostedWriteCandidatePreflight({ ...base, request: twoPhaseClient })).rejects.toThrow(/read-only/);
      expect(cTwoPhase).toHaveLength(3);
    }

    // Real offline Playwright invocations prove Persona desktop & Winner reject missing SHAs and wrong host with 0 requests
    let counter = 0;
    const server = http.createServer((_req, res) => {
      counter += 1;
      res.statusCode = 500;
      res.end("{}");
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const wrongUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const fakeJwt = makeFakeJwt("f04-r4-op");
    try {
      const personaMissingFe = spawnSync(
        "npx",
        ["--no-install", "playwright", "test", "e2e/persona-interaction-cross-repo-hosted.spec.ts", "--project=chromium", "--grep", "@desktop-full", "--retries=0", "--reporter=line"],
        {
          cwd: root,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH ?? "",
            HOME: process.env.HOME ?? "",
            TMPDIR: process.env.TMPDIR ?? tmpdir(),
            PANTHEON_FE_BASE_URL: "https://app.dev.mvl-cap.tw",
            PANTHEON_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
            PANTHEON_BROWSER_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
            PANTHEON_TENANT_ID: "tenant-dev",
            EXPECTED_FE_SHA: "",
            PANTHEON_BFF_SHA: bffSha,
            PANTHEON_PERSONA_INTERACTION_WRITE_PROOF: "1",
            PANTHEON_PERSONA_INTERACTION_OPERATOR_TOKEN: fakeJwt,
          },
        },
      );
      expect(personaMissingFe.status).not.toBe(0);
      expect(`${personaMissingFe.stdout}\n${personaMissingFe.stderr}`).toContain("expected FE SHA");
      expect(counter).toBe(0);

      const winnerBothMissing = spawnSync(
        "npx",
        ["--no-install", "playwright", "test", "e2e/agora-winner-branch-hosted.spec.ts", "--project=chromium", "--retries=0", "--reporter=line"],
        {
          cwd: root,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH ?? "",
            HOME: process.env.HOME ?? "",
            TMPDIR: process.env.TMPDIR ?? tmpdir(),
            AG_DYNUI_FULL_006_HOSTED: "1",
            PANTHEON_FE_BASE_URL: "https://app.dev.mvl-cap.tw",
            PANTHEON_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
            PANTHEON_BROWSER_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
            PANTHEON_TENANT_ID: "tenant-dev",
            EXPECTED_FE_SHA: "",
            EXPECTED_BFF_SHA: "",
            BFF_AUTH_TOKEN: fakeJwt,
          },
        },
      );
      expect(winnerBothMissing.status).not.toBe(0);
      expect(`${winnerBothMissing.stdout}\n${winnerBothMissing.stderr}`).toContain("expected FE SHA");
      expect(counter).toBe(0);

      const winnerWrongHost = spawnSync(
        "npx",
        ["--no-install", "playwright", "test", "e2e/agora-winner-branch-hosted.spec.ts", "--project=chromium", "--retries=0", "--reporter=line"],
        {
          cwd: root,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH ?? "",
            HOME: process.env.HOME ?? "",
            TMPDIR: process.env.TMPDIR ?? tmpdir(),
            AG_DYNUI_FULL_006_HOSTED: "1",
            PANTHEON_FE_BASE_URL: wrongUrl,
            PANTHEON_BFF_BASE_URL: wrongUrl,
            PANTHEON_BROWSER_BFF_BASE_URL: wrongUrl,
            PANTHEON_TENANT_ID: "tenant-dev",
            EXPECTED_FE_SHA: feSha,
            EXPECTED_BFF_SHA: bffSha,
            BFF_AUTH_TOKEN: fakeJwt,
          },
        },
      );
      expect(winnerWrongHost.status).not.toBe(0);
      expect(counter).toBe(0);
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  }, 60_000);

  it("round-5: runs the consult/decision and performance receipt flows on real components and blocks workspace writes", async () => {
    const narrow = readRepoFile("e2e/agora-narrow-responsive-hosted.spec.ts");
    expect(narrow.indexOf("await blockHostedBffWrites(page)")).toBeGreaterThan(-1);
    expect(narrow.indexOf("await blockHostedBffWrites(page)")).toBeLessThan(
      narrow.indexOf("await installHostedDevLogin(page"),
    );
    const journey = readRepoFile("e2e/agora-product-journey.spec.ts");
    expect(journey).toContain("await consultThenDecide(page");
    expect(journey).toContain("await completePerformanceReceiptFlow(page");

    // Stateful offline BFF. `preselected` decides whether the fresh strategy is
    // the default row; the other strategy deliberately shares its title.
    let preselected = true;
    let returned = false;
    let empty = false;
    const writes: string[] = [];
    const suggestion = () => ({
      suggestion_id: "suggestion-1",
      strategy_id: "strat-fresh",
      period: "latest",
      status: returned ? "returned_to_workshop" : "proposed",
      version: returned ? 2 : 1,
      title: "Threshold review",
      rationale: "offline",
      expected_effect: null,
      expected_risk: null,
      provenance: { source_id: "run-1", source_type: "servant_analysis", evidence_refs: [] },
      as_of: "2026-12-21T00:00:00Z",
      updated_at: null,
      no_order_route_proof: "agora_suggestion_state_only",
    });
    const receipt = () => ({
      receipt_id: "receipt-1",
      strategy_id: "strat-fresh",
      suggestion_id: "suggestion-1",
      action: "return_to_workshop",
      status: "returned_to_workshop",
      version: 2,
      audit_event_id: "audit-1",
      recorded_at: "2026-12-21T00:00:00Z",
      execution_authority: "none",
      no_order_route_proof: "agora_suggestion_state_only",
      authoritative_readback: suggestion(),
    });
    const availability = { status: "available", as_of: "2026-12-21T00:00:00Z", source_ids: [], reason: null };
    const projection = (strategyId: string) => ({
      strategy_id: strategyId,
      period: "latest",
      environment: "paper",
      availability: "available",
      freshness: { status: "available", unavailable_sources: [], source_watermarks: {} },
      compliance: { availability, metrics: [] },
      interventions: { availability, items: [] },
      execution_history: { availability, items: [] },
      warnings: { availability, items: [] },
      adjustment_suggestions: { availability, items: strategyId === "strat-fresh" ? [suggestion()] : [] },
      no_order_route_proof: "agora_performance_read_only",
    });
    const mockBff = http.createServer((req, res) => {
      const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      const send = (body: unknown, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json", ETag: '"etag-1"' });
        res.end(JSON.stringify(body));
      };
      if (path === "/bff/__control") {
        const query = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
        if (query.has("preselected")) {
          preselected = query.get("preselected") === "true";
          returned = false;
          empty = query.get("empty") === "true";
          writes.length = 0;
        }
        return send({ writes });
      }
      if (req.method !== "GET") writes.push(`${req.method} ${path}`);
      if (path === "/bff/agora/trading-room") {
        const entry = (strategy_id: string) => ({
          strategy_id,
          strategy_spec_registry_id: `reg-${strategy_id}`,
          title: "Breakout Alpha",
          readiness_state: "ready",
          monitoring_state: "monitoring",
          pending_event_counts: { add: 0, entry: 0, exit: 0, reduce: 0, review: 0 },
        });
        const strategies = empty ? [] : [entry("strat-other"), entry("strat-fresh")];
        // Delayed so the spec meets the loading state before the empty state.
        setTimeout(() => send({ data: { strategies } }), empty ? 500 : 0);
        return;
      }
      if (path.endsWith("/performance-attribution/by-strategy")) {
        const row = (strategyId: string, rank: number) => ({
          id: `row-${strategyId}`,
          dimension: "strategy",
          // The fresh strategy is linked through source_refs only.
          dimension_key: strategyId === "strat-fresh" ? "bucket-7" : strategyId,
          source_refs: { strategy_ids: [strategyId] },
          label: "Breakout Alpha",
          rank,
          metrics: {},
        });
        return send({
          data: {
            items: empty ? [] : [row("strat-fresh", preselected ? 1 : 2), row("strat-other", preselected ? 2 : 1)],
            period: "latest",
            summary: { period: "latest", returned_row_count: 2, row_count: 2 },
          },
          meta: {},
          page_info: {},
        });
      }
      const detail = path.match(/trading-room\/strategies\/([^/]+)\/performance$/);
      if (detail) return send({ data: projection(detail[1]), meta: {} });
      if (path.endsWith("/suggestions/suggestion-1/actions")) {
        returned = true;
        return send({ data: receipt(), meta: {} });
      }
      if (path === "/bff/agora/performance/action-receipts/receipt-1") {
        return send({ data: receipt(), meta: {} });
      }
      if (path.endsWith("/trading-room/workspace")) {
        return send({ error: { code: "NOT_FOUND", message: "no saved workspace" } }, 404);
      }
      if (path === "/bff/agora/interactions") return send({ data: { interaction_id: "int-1" } });
      return send({ data: { items: [] } });
    });
    await new Promise<void>((done) => mockBff.listen(0, "127.0.0.1", done));
    const bffUrl = `http://127.0.0.1:${(mockBff.address() as AddressInfo).port}`;
    const vitePort = await getFreePort();
    const viteUrl = `http://127.0.0.1:${vitePort}`;

    const harness = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { TradingDeskLayout } from "/src/agora/TradingDeskLayout.tsx";
import "/src/index.css";
import i18n from "/src/i18n/index.ts";
import { StrategyPerformancePage } from "/src/agora/pages/strategy-performance/StrategyPerformancePage.tsx";
import { TradeDecisionCard } from "/src/agora/components/TradeDecisionCard.tsx";
import { TradingRoomWorkspace } from "/src/agora/pages/trading-room/TradingRoomWorkspace.tsx";
const h = React.createElement;
const event = { spec_version: "1.0", decision_event_id: "evt-1", event_kind: "entry", origin: "strategy_signal",
  strategy_id: "strat-fresh", strategy_spec_registry_id: "reg-1", subject: { symbol: "AAPL", asset_class: "equity" },
  state: "pending_review", triggered_at: "2026-12-21T00:00:00Z", confidence: { value: 0.5, basis: "model", calibration_state: "calibrated", sample_size: 1 },
  probability: { value: 0.5, target_outcome: "up", horizon: "1d", ci_lower: 0.4, ci_upper: 0.6 },
  expected_value: { horizon: "1d", unit: "pct_return", gross: 0, cost: 0, net: 0, downside: 0 }, rationale: [], risk_notes: [], evidence_refs: [], invalidation: { current_state: "valid", conditions: [] },
  suggested_action: "enter", no_order_route_proof: "proof", etag: "etag-1" };
function Card() {
  const [open, setOpen] = useState(false);
  return h("div", null,
    h("button", { "data-testid": "event-row-evt-1", onClick: () => setOpen(true) }, "event"),
    open ? h(TradeDecisionCard, { event }) : null);
}
const strategy = { strategy_id: "strat-001", strategy_spec_registry_id: "reg-001", title: "No workspace",
  readiness_state: "ready", monitoring_state: "monitoring", pending_event_counts: {} };
function App() {
  const { pathname } = useLocation();
  if (pathname.startsWith("/agora/strategy-performance")) return h(Routes, null, h(Route, { element: h(TradingDeskLayout) },
    h(Route, { path: "/agora/strategy-performance", element: h(StrategyPerformancePage) })));
  if (pathname.startsWith("/agora/strategy-workshop"))
    return h("div", { "data-testid": "consultation-context-banner" }, sessionStorage.getItem("consulted"));
  if (pathname === "/agora/trading-room")
    return h(TradingRoomWorkspace, { strategyId: "strat-001", strategy, aggregate: { strategies: [strategy], risk_summary: { alerts: [], state: "normal" }, queue_summary: {} },
      events: [], eventsLoading: false, eventsEtag: null });
  return h(Card);
}
i18n.changeLanguage("zh-TW").then(() => createRoot(document.getElementById("root")).render(h(BrowserRouter, null, h(App))));
`;
    const stubs: Record<string, string> = {
      "virtual:f04-harness": harness,
      "virtual:f04-auth": `export const useAuth = () => ({ signOut() {}, user: { id: "op", email: "op@test.invalid", roles: ["operator"] },
        session: null, status: "authenticated", loading: false });`,
      "virtual:f04-access": `export const useAgoraWriteAccess = () => ({ actorId: "op", agoraCapabilities: [], capabilities: [],
        roles: ["operator"], loading: false, interactionAllowed: true, interactionDisabledReason: null,
        writeAllowed: true, writeDisabledReason: null });`,
      "virtual:f04-write-gate": `export const liveWriteGated = async () => true;`,
      "virtual:f04-interaction": `export const interaction = {
        resolveContext: async (body) => { sessionStorage.setItem("consulted", body.context_refs[1].id);
          return { data: { workshop_id: "ws-1", context_refs: body.context_refs } }; },
        participants: async () => ({ data: { included: [{ persona_id: "p-1", recommended: true }] } }),
        submit: async () => { await fetch("/bff/agora/interactions", { method: "POST" });
          return { data: { execution_authority: "none" } }; } };`,
    };
    const viteChild = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { createServer } from "vite";
const stubs = ${JSON.stringify(stubs)};
const server = await createServer({
  logLevel: "silent",
  define: { "import.meta.env.VITE_BFF_MODE": '"live"', "import.meta.env.VITE_BFF_BASE_URL": '""' },
  resolve: { alias: [
    { find: /^@\\/lib\\/auth\\/AuthProvider$/, replacement: "virtual:f04-auth" },
    { find: /^@\\/agora\\/useAgoraWriteAccess$/, replacement: "virtual:f04-access" },
    { find: /^(@\\/lib\\/bff-v1|\\.\\.)\\/writeGate$/, replacement: "virtual:f04-write-gate" },
    { find: /^@\\/lib\\/bff-v1\\/agora\\/interaction$/, replacement: "virtual:f04-interaction" },
  ] },
  plugins: [{
    name: "f04-flows",
    resolveId: (id) => (id in stubs ? "\\0" + id : undefined),
    load: (id) => (id.startsWith("\\0") ? stubs[id.slice(1)] : undefined),
    configureServer(srv) {
      srv.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith("/agora/")) return next();
        res.setHeader("Content-Type", "text/html");
        res.end(await srv.transformIndexHtml(req.url,
          '<!doctype html><div id="root"></div><script type="module">import "virtual:f04-harness";</script>'));
      });
    },
  }],
  server: { host: "127.0.0.1", port: ${vitePort}, strictPort: true,
    proxy: { "/bff": { target: ${JSON.stringify(bffUrl)} } } },
});
await server.listen();
console.log("VITE_READY");
process.on("SIGTERM", () => process.exit(0));`,
      ],
      { cwd: root, env: { ...process.env, VITE_BFF_MODE: "live", VITE_BFF_BASE_URL: "" }, stdio: ["ignore", "pipe", "pipe"] },
    );
    let viteOutput = "";
    viteChild.stderr.on("data", (chunk) => { viteOutput += String(chunk); });

    const dir = mkdtempSync(join(tmpdir(), "f04-flows-"));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, "playwright.config.mjs"),
      `export default { testDir: ${JSON.stringify(dir)}, timeout: 90000, workers: 1, projects: [{ name: "chromium" }] };\n`,
    );
    writeFileSync(
      join(dir, "flows.spec.ts"),
      `import { test, expect } from ${JSON.stringify(resolve(root, "node_modules/@playwright/test/index.mjs"))};
import { blockHostedBffWrites, completePerformanceReceiptFlow, consultThenDecide, verifyPerformancePanes } from ${JSON.stringify(resolve(root, "e2e/helpers/auth.ts"))};
const url = ${JSON.stringify(viteUrl)};
const writes = async (page) => (await (await page.request.get(url + "/bff/__control")).json()).writes;

for (const preselected of [true, false]) {
  test("performance receipt survives reload, preselected=" + preselected, async ({ page }) => {
    await page.request.get(url + "/bff/__control?preselected=" + preselected);
    let callerReceiptId;
    const result = await completePerformanceReceiptFlow(page, {
      feBaseUrl: url, bffBaseUrl: url, strategyId: "strat-fresh", headers: {},
      onAction: async (action) => { callerReceiptId = (await action.json()).data.receipt_id; },
    });
    expect(callerReceiptId).toBe("receipt-1");
    expect(result).toMatchObject({ receiptId: "receipt-1", suggestionId: "suggestion-1" });
    expect(await writes(page)).toEqual(["POST /bff/agora/trading-room/strategies/strat-fresh/performance/suggestions/suggestion-1/actions"]);
  });
}

test("consults then decides the same event", async ({ page }) => {
  await page.request.get(url + "/bff/__control?preselected=true");
  await page.goto(url + "/agora/trading-room/strat-fresh");
  let interactionId;
  await consultThenDecide(page, {
    feBaseUrl: url, strategyId: "strat-fresh", eventId: "evt-1", question: "q",
    onConsultation: async (consultation) => { interactionId = (await consultation.json()).data.interaction_id; },
  });
  expect(interactionId).toBe("int-1");
  expect(await writes(page)).toEqual([
    "POST /bff/agora/interactions",
    "POST /bff/agora/trading-room/decision-events/evt-1/decisions",
  ]);
});

for (const [width, height] of [[390, 844], [768, 1024], [1024, 768], [1440, 900]]) {
  for (const empty of [false, true]) {
    test("performance panes, width=" + width + " empty=" + empty, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.request.get(url + "/bff/__control?preselected=true&empty=" + empty);
      await page.goto(url + "/agora/strategy-performance");
      await page.getByTestId("trading-desk-tab-bar").waitFor();
      expect(await verifyPerformancePanes(page, { narrow: width < 900 })).toBe(empty ? "empty" : "loaded");
      expect(await writes(page)).toEqual([]);
    });
  }
}

const proposal = "POST /bff/agora/strategies/strat-001/trading-room/proposals";
for (const guarded of [false, true]) {
  test("missing saved workspace, guarded=" + guarded, async ({ page }) => {
    await page.request.get(url + "/bff/__control?preselected=true");
    const blocked = guarded ? await blockHostedBffWrites(page) : [];
    const attempted = page.waitForRequest((request) => request.method() === "POST");
    await page.goto(url + "/agora/trading-room");
    await attempted;
    if (guarded) {
      await expect.poll(() => blocked).toContain(proposal);
      expect(await writes(page)).toEqual([]);
    } else {
      await expect.poll(() => writes(page)).toContain(proposal);
    }
  });
}
`,
    );

    try {
      await new Promise<void>((ready, fail) => {
        viteChild.stdout.on("data", (chunk) => { if (String(chunk).includes("VITE_READY")) ready(); });
        viteChild.once("exit", (code) => fail(new Error(`Vite exited ${code}: ${viteOutput}`)));
      });
      const run = await new Promise<{ status: number | null; output: string }>((done, fail) => {
        const child = spawn(
          "npx",
          ["--no-install", "playwright", "test", "--config", join(dir, "playwright.config.mjs"), "--retries=0", "--reporter=line"],
          { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
        );
        let output = "";
        child.stdout.on("data", (chunk) => { output += String(chunk); });
        child.stderr.on("data", (chunk) => { output += String(chunk); });
        child.on("error", fail);
        child.on("close", (status) => done({ status, output }));
      });
      expect(run.status, `${run.output}\n${viteOutput}`).toBe(0);
      expect(run.output).toContain("13 passed");
    } finally {
      viteChild.kill("SIGKILL");
      mockBff.closeAllConnections();
      await new Promise<void>((done) => mockBff.close(() => done()));
    }
  }, 240_000);
});
