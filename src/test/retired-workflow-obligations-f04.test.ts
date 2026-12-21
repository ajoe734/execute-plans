import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = process.cwd();
const tempDirs: string[] = [];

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

    // A4: SRCM unmocked hosted in pfg-mgmt
    const a4 = stepByName(
      pfgMgmt,
      "hosted-acceptance",
      "Run real Management Data Source Control Center unmocked hosted spec",
    );
    expect(a4.if).toBe("inputs.ppl_allocation_mode == 'none'");
    expect(a4.run).toContain("e2e/30-management-data-source-control.spec.ts");
    expect(a4.run).toContain('--grep "unmocked hosted"');
    expect(a4.run).toContain("expected !== 1");

    // A5: PPL-ALLOC-009 in pfg-mgmt
    const a5 = stepByName(
      pfgMgmt,
      "hosted-acceptance",
      "Run exact-pair governed paper allocation hosted spec",
    );
    expect(a5.if).toBe("inputs.ppl_allocation_mode != 'none'");
    expect(a5.run).toContain("e2e/ppl-alloc-009-cross-repo-hosted.spec.ts");
    expect(a5.run).toContain("expected !== 1");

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
    const fakeApiKey = "AIza" + "0".repeat(35);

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
      PPL_ALLOCATION_MODE: "none",
      PPL_ALLOC_009_QUARTER: "2026-Q4",
      PPL_ALLOC_009_RUN_KEY: "f04-run-1",
      PPL_ALLOC_009_GCP_IDENTITY_API_KEY: fakeApiKey,
      PPL_ALLOC_009_GCP_IDENTITY_EMAIL: "op@test.invalid",
      PPL_ALLOC_009_GCP_IDENTITY_PASSWORD: "pw",
      PPL_ALLOC_009_APPROVER_CLIENT_SECRET: "approver-secret",
      PPL_ALLOC_009_DIAGNOSTIC_PERSONA_ID: "p-1",
      PPL_ALLOC_009_DIAGNOSTIC_POOL_ID: "pool-1",
      PPL_ALLOC_009_DIAGNOSTIC_REBALANCE_ID: "rb-1",
    };
    expect(runBash(mgmtGuard, baseMgmtEnv).status).toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PANTHEON_FE_BASE_URL: "https://evil.example.test" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, DEV_LOGIN_CLIENT_SECRET: "" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full" }).status).toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full", PPL_ALLOC_009_RUN_KEY: "local" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full", PPL_ALLOC_009_QUARTER: "2026-Q9" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full", PPL_ALLOC_009_APPROVER_CLIENT_SECRET: "" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "full", PPL_ALLOC_009_GCP_IDENTITY_PASSWORD: "" }).status).not.toBe(0);
    expect(runBash(mgmtGuard, { ...baseMgmtEnv, PPL_ALLOCATION_MODE: "diagnostic", PPL_ALLOC_009_DIAGNOSTIC_POOL_ID: "" }).status).not.toBe(0);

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
  }, 15_000);
});
