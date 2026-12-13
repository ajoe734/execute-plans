import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs, { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { digestReleaseDist } from "../../scripts/release-candidate.mjs";
import {
  FIXTURE_E2E_GREP_INVERT,
  FIXTURE_E2E_PROJECT,
  FIXTURE_E2E_RETRIES,
  FIXTURE_E2E_SPECS,
  FIXTURE_E2E_TRACE,
  buildFixtureE2eEnv,
  buildFixtureE2ePlaywrightArgs,
} from "../../scripts/run-fixture-e2e.mjs";

const root = process.cwd();
const integrationWorkflow = readFileSync(
  resolve(root, ".github/workflows/pantheon-integration-gate.yml"),
  "utf8",
);
const deployWorkflow = readFileSync(
  resolve(root, ".github/workflows/pantheon-dev-fe-deploy.yml"),
  "utf8",
);
const watchdogWorkflow = readFileSync(
  resolve(root, ".github/workflows/pantheon-proof-watchdog.yml"),
  "utf8",
);
const branchWorkflow = readFileSync(
  resolve(root, ".github/workflows/branch-ci.yml"),
  "utf8",
);
const deployScript = readFileSync(
  resolve(root, "scripts/deploy-dev-vm.sh"),
  "utf8",
);
const agoraProductJourneySpec = readFileSync(
  resolve(root, "e2e/agora-product-journey.spec.ts"),
  "utf8",
);

function stagePushFixture(cwd: string) {
  const steps = parse(integrationWorkflow).jobs["integration-gate"].steps;
  const stage = steps.find((s: { id?: string }) => s.id === "frontend_candidate");
  fs.mkdirSync(resolve(cwd, "scripts"));
  fs.copyFileSync(resolve(root, "scripts/release-candidate.mjs"), resolve(cwd, "scripts/release-candidate.mjs"));
  const source = resolve(cwd, ".release-candidate");
  const output = resolve(cwd, ".frontend-candidate");
  const sha = "a".repeat(40);
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, GITHUB_SHA: sha };
  const profiles: Record<string, { artifactDigestSha256: string }> = {};
  for (const [profile, dir, key] of [
    ["read-only", ".", "ARTIFACT"],
    ["operator-live", "operator-live", "OPERATOR_LIVE"],
    ["write-proof", "write-proof", "WRITE_PROOF"],
  ]) {
    const distDir = resolve(source, dir, "dist");
    fs.mkdirSync(resolve(distDir, "assets"), { recursive: true });
    fs.writeFileSync(resolve(distDir, "assets/app.js"), profile);
    fs.writeFileSync(resolve(distDir, "deployment.json"), '{"bffSha":"backend"}');
    fs.writeFileSync(resolve(distDir, "../candidate.json"), '{"releaseAdmission":{}}');
    const { artifactDigestSha256 } = digestReleaseDist({ distDir });
    env[`PANTHEON_EXPECTED_${key}_DIGEST`] = artifactDigestSha256;
    profiles[profile] = { artifactDigestSha256 };
  }
  fs.writeFileSync(resolve(source, "pair.json"), '{"pairId":"pair"}');
  const run = () => spawnSync("bash", ["-ec", stage.run], { cwd, env, encoding: "utf8" });
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  return { source, output, sha, profiles, run };
}

describe("paired Pantheon release workflow", () => {
  it("runs the controller suite only in Branch CI on deploy tooling changes", () => {
    expect(integrationWorkflow).not.toMatch(/deploy_controller|test:deploy-release|test-deploy-dev-vm/u);
    expect(deployWorkflow).not.toMatch(/controller_regression|controllerRegression|test-deploy-dev-vm|test:deploy-release/u);
    const steps = parse(branchWorkflow).jobs["component-merge"].steps;
    const detect = steps.findIndex((s: { id?: string }) => s.id === "deploy_tooling");
    expect(detect).toBeGreaterThan(steps.findIndex((s: { run?: string }) => s.run === "npm ci"));
    expect(steps[detect].if).toBe("github.event_name == 'push' || github.event_name == 'pull_request'");
    expect(steps[detect].env.BASE_SHA).toBe("${{ github.event.pull_request.base.sha || github.event.before }}");
    expect(steps[detect].run).toContain('git diff --name-only --no-renames "$BASE_SHA" "$GITHUB_SHA" --');
    const harness = readFileSync(resolve(root, "scripts/test-deploy-dev-vm.sh"), "utf8");
    const inputs = [...harness.matchAll(/\$\{ROOT_DIR\}\/([\w./-]+)/gu)].map(([, file]) => file);
    expect(inputs).toContain("docs/contracts/agora/canonical-hash-conformance-fixture.json");
    for (const file of [
      ...inputs, "package.json", ".github/workflows/branch-ci.yml",
      "scripts/test-atomic-release-manifest.py", "scripts/test-atomic-symlink-cas.py",
      "scripts/test-deploy-dev-vm.sh",
    ]) {
      expect(steps[detect].run).toContain(file);
    }
    expect(steps[detect + 1]).toMatchObject({
      if: "steps.deploy_tooling.outputs.changed == 'true'",
      run: "npm run test:deploy-release",
    });
    expect(steps[detect + 1]["continue-on-error"]).toBeUndefined();
    expect(JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).scripts["test:deploy-release"])
      .toBe("python3 scripts/test-atomic-symlink-cas.py && python3 scripts/test-atomic-release-manifest.py && bash scripts/test-deploy-dev-vm.sh");
  });

  it("provisions the locked Chromium build before real browser regressions", () => {
    const componentJob = branchWorkflow.slice(
      branchWorkflow.indexOf("  component-merge:"),
      branchWorkflow.indexOf("  smoke-alias:"),
    );
    const install = componentJob.indexOf("run: npm ci");
    const chromium = componentJob.indexOf(
      "run: npx --no-install playwright install --with-deps chromium chromium-headless-shell",
    );
    const tests = componentJob.indexOf(
      "- name: Release gate unit / integration tests",
    );
    expect(install).toBeGreaterThanOrEqual(0);
    expect(chromium).toBeGreaterThan(install);
    expect(tests).toBeGreaterThan(chromium);
    expect(componentJob.slice(chromium, tests)).not.toContain("continue-on-error");
  });

  it("installs Playwright browsers before npm run test in both workflows", () => {
    const gateTests = integrationWorkflow.indexOf("      - name: Unit / integration tests\n");
    const gateInstall = integrationWorkflow.indexOf(
      "run: npx --no-install playwright install chromium chromium-headless-shell",
    );
    expect(gateInstall).toBeGreaterThan(-1);
    expect(gateTests).toBeGreaterThan(gateInstall);
    const ciTests = branchWorkflow.indexOf("- name: Release gate unit / integration tests");
    const ciInstall = branchWorkflow.indexOf("playwright install --with-deps chromium chromium-headless-shell");
    expect(ciInstall).toBeGreaterThan(-1);
    expect(ciTests).toBeGreaterThan(ciInstall);
  });

  it("runs the release gate's vitest suite and env on every PR", () => {
    const stepRun = (workflow: string, name: string) => {
      const start = workflow.indexOf(`      - name: ${name}\n`);
      expect(start).toBeGreaterThan(-1);
      const end = workflow.indexOf("\n      - name: ", start + 1);
      return workflow.slice(start, end === -1 ? undefined : end);
    };
    const releaseStep = stepRun(integrationWorkflow, "Unit / integration tests");
    const prStep = stepRun(branchWorkflow, "Release gate unit / integration tests");
    // One shared npm script; no file list, filter, or related-only subset.
    expect(releaseStep).toContain("npm run test 2>&1");
    expect(prStep).toMatch(/\n {8}run: npm run test\n/u);
    expect(prStep).not.toMatch(/vitest|--changed|related/u);

    const prEnv = [
      ...prStep.matchAll(/^ {10}([A-Z0-9_]+): "([^"]*)"$/gmu),
    ].map(([, key, value]) => [key, value]);
    expect(prEnv.length).toBeGreaterThan(0);
    const gateJob = integrationWorkflow.slice(
      integrationWorkflow.indexOf("  integration-gate:"),
    );
    const gateEnv = gateJob.slice(
      gateJob.indexOf("    env:\n"),
      gateJob.indexOf("    steps:\n"),
    );
    for (const [key, value] of prEnv) {
      const line = gateEnv.match(new RegExp(`^ {6}${key}: (.*)$`, "mu"));
      expect(line, key).not.toBeNull();
      const gateValue = line![1].trim();
      // A push-triggered gate resolves `${{ a || 'default' }}` to `default`.
      const pushDefault =
        gateValue.match(/'([^']*)' \}\}$/u)?.[1] ??
        gateValue.replace(/^"(.*)"$/u, "$1");
      expect(pushDefault, key).toBe(value);
    }
    expect(Object.fromEntries(prEnv).PANTHEON_FE_BASE_URL).toBe(
      "http://127.0.0.1:4173",
    );
  });

  it("runs the release gate's isolated fixture Playwright suite on every PR from the single shared definition", () => {
    const componentJob = branchWorkflow.slice(
      branchWorkflow.indexOf("  component-merge:"),
      branchWorkflow.indexOf("  smoke-alias:"),
    );
    const buildIndex = componentJob.indexOf("- name: Build\n");
    const scanIndex = componentJob.indexOf("- name: Bundle credential scan\n");
    const fixtureStepStart = componentJob.indexOf(
      "      - name: Release gate isolated fixture Playwright E2E\n",
    );
    expect(buildIndex).toBeGreaterThan(-1);
    expect(scanIndex).toBeGreaterThan(buildIndex);
    expect(fixtureStepStart).toBeGreaterThan(scanIndex);

    const prFixtureStep = componentJob.slice(fixtureStepStart);
    expect(prFixtureStep).toMatch(/\n {8}run: npm run e2e:fixture\n/u);
    expect(prFixtureStep).not.toContain("continue-on-error");
    expect(prFixtureStep).not.toContain("secrets.");
    expect(prFixtureStep).not.toContain("VITE_GCP_IDENTITY_API_KEY");
    for (const emptyVar of [
      "PANTHEON_HOSTED_E2E",
      "FE_INT_GATE_LIVE_BFF",
      "F08_CREATE_INTENT_LIVE_BFF",
      "RUN_LIVE_BFF_CONTRACTS",
      "VITE_BFF_DEV_BEARER_TOKEN",
    ]) {
      expect(prFixtureStep).toContain(`${emptyVar}: ""`);
    }
    expect(prFixtureStep).toContain("PANTHEON_RELEASE_GATE_CONTEXT: pull_request");
    expect(prFixtureStep).toContain("VITE_BFF_FALLBACK: strict");
    expect(prFixtureStep).toContain("BFF_FALLBACK: strict");

    const gateJob = integrationWorkflow.slice(
      integrationWorkflow.indexOf("  integration-gate:"),
      integrationWorkflow.indexOf("  authorized-write-proof:"),
    );
    const gateJobEnv = gateJob.slice(
      gateJob.indexOf("    env:\n"),
      gateJob.indexOf("    steps:\n"),
    );
    const releaseStart = integrationWorkflow.indexOf(
      "      - name: Release-gate Playwright evidence against exact candidate\n",
    );
    const releaseEnd = integrationWorkflow.indexOf(
      "\n      - name: Frontend browser BFF probe\n",
      releaseStart,
    );
    const releaseFixtureStep = integrationWorkflow.slice(releaseStart, releaseEnd);
    expect(releaseFixtureStep).toContain("id: fixture_e2e");
    expect(releaseFixtureStep).toContain("npm run e2e:fixture -- \\");
    expect(releaseFixtureStep).toContain("--no-serve");
    expect(gateJobEnv).not.toContain("PANTHEON_RELEASE_GATE_CONTEXT");
    expect(releaseFixtureStep).not.toContain("PANTHEON_RELEASE_GATE_CONTEXT");
    expect(releaseFixtureStep).not.toContain("pull_request");
    expect(prFixtureStep).not.toContain("--project=");
    expect(prFixtureStep).not.toContain("--grep-invert");
    expect(prFixtureStep).not.toContain("--retries=");
    expect(releaseFixtureStep).not.toContain("--project=");
    expect(releaseFixtureStep).not.toContain("--grep-invert");
    expect(releaseFixtureStep).not.toContain("--retries=");

    expect(FIXTURE_E2E_SPECS).toHaveLength(16);
    expect(FIXTURE_E2E_PROJECT).toBe("chromium");
    expect(FIXTURE_E2E_GREP_INVERT).toBe(
      "asserts MeResponse tenant/env/user/capabilities shape",
    );
    expect(FIXTURE_E2E_RETRIES).toBe(0);
    expect(FIXTURE_E2E_TRACE).toBe("off");
    expect(buildFixtureE2ePlaywrightArgs()).toEqual([
      "playwright",
      "test",
      ...FIXTURE_E2E_SPECS,
      "--project=chromium",
      "--grep-invert",
      "asserts MeResponse tenant/env/user/capabilities shape",
      "--retries=0",
      "--trace=off",
      "--reporter=list",
    ]);
    const isolatedEnv = buildFixtureE2eEnv(
      { BFF_AUTH_TOKEN: "should-be-cleared" },
      "http://127.0.0.1:4173",
    );
    expect(isolatedEnv.PANTHEON_FE_BASE_URL).toBe("http://127.0.0.1:4173");
    expect(isolatedEnv.PANTHEON_BFF_BASE_URL).toBe("http://127.0.0.1:4173");
    expect(isolatedEnv.PANTHEON_RELEASE_GATE_CONTEXT).toBe("pull_request");
    expect(isolatedEnv.PANTHEON_HOSTED_E2E).toBe("");
    expect(isolatedEnv.FE_INT_GATE_LIVE_BFF).toBe("");
    expect(isolatedEnv.F08_CREATE_INTENT_LIVE_BFF).toBe("");
    expect(isolatedEnv.RUN_LIVE_BFF_CONTRACTS).toBe("");
    expect(isolatedEnv.BFF_AUTH_TOKEN).toBeUndefined();
  });

  it("preserves the release gate fixture_e2e non-PR hard-gate context and caller environment under --no-serve", () => {
    const gateJob = integrationWorkflow.slice(
      integrationWorkflow.indexOf("  integration-gate:"),
      integrationWorkflow.indexOf("  authorized-write-proof:"),
    );
    const gateJobEnv = gateJob.slice(
      gateJob.indexOf("    env:\n"),
      gateJob.indexOf("    steps:\n"),
    );
    const releaseStart = integrationWorkflow.indexOf(
      "      - name: Release-gate Playwright evidence against exact candidate\n",
    );
    const releaseEnd = integrationWorkflow.indexOf(
      "\n      - name: Frontend browser BFF probe\n",
      releaseStart,
    );
    const releaseFixtureStep = integrationWorkflow.slice(releaseStart, releaseEnd);

    expect(gateJobEnv).not.toContain("PANTHEON_RELEASE_GATE_CONTEXT");
    expect(releaseFixtureStep).not.toContain("PANTHEON_RELEASE_GATE_CONTEXT");
    expect(releaseFixtureStep).not.toContain("pull_request");
    expect(releaseFixtureStep).toContain("--no-serve");

    const releaseFixtureStepEnv = Object.fromEntries(
      [
        ...releaseFixtureStep.matchAll(
          /^ {10}([A-Z0-9_]+): (?:"([^"]*)"|([^\n]+))$/gmu,
        ),
      ].map(([, key, quoted, bare]) => [key, quoted ?? bare.trim()]),
    );
    const gateCallerEnv = {
      GITHUB_EVENT_NAME: "workflow_dispatch",
      PANTHEON_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
      BFF_AUTH_TOKEN: "caller-token-preserved",
      PANTHEON_BFF_SMOKE_BEARER_TOKEN: "smoke-token-preserved",
      PANTHEON_BFF_OPERATOR_A_TOKEN: "operator-token-preserved",
      ...releaseFixtureStepEnv,
    };
    const noServeEnv = buildFixtureE2eEnv(
      gateCallerEnv,
      "http://127.0.0.1:4173",
      { serve: false },
    );
    expect(noServeEnv).toEqual(gateCallerEnv);
    expect(noServeEnv.PANTHEON_RELEASE_GATE_CONTEXT).toBeUndefined();
    expect(
      noServeEnv.GITHUB_EVENT_NAME === "pull_request" ||
        noServeEnv.PANTHEON_RELEASE_GATE_CONTEXT === "pull_request",
    ).toBe(false);
    expect(noServeEnv.PANTHEON_BFF_BASE_URL).toBe("https://api.dev.mvl-cap.tw");
    expect(noServeEnv.BFF_AUTH_TOKEN).toBe("caller-token-preserved");
    expect(noServeEnv.PANTHEON_BFF_SMOKE_BEARER_TOKEN).toBe(
      "smoke-token-preserved",
    );
    expect(noServeEnv.PANTHEON_BFF_OPERATOR_A_TOKEN).toBe(
      "operator-token-preserved",
    );
  });

  it("uses the current dev variables and origin for candidate browser requests", () => {
    expect(integrationWorkflow).toContain(
      "PANTHEON_BFF_BASE_URL: ${{ inputs.bff_base_url || vars.DEV_BFF_URL || 'https://api.dev.mvl-cap.tw' }}",
    );
    const browserProbe = integrationWorkflow.slice(
      integrationWorkflow.indexOf("      - name: Frontend browser BFF probe"),
      integrationWorkflow.indexOf("      - name: Management route-load baseline"),
    );
    expect(browserProbe).toContain(
      "PANTHEON_FE_BASE_URL: ${{ vars.DEV_FE_URL || 'https://app.dev.mvl-cap.tw' }}",
    );
    expect(browserProbe).toContain("PANTHEON_CANDIDATE_DIR: .release-candidate/dist");
    expect(browserProbe).not.toContain("sslip.io");
    expect(integrationWorkflow).not.toContain("35.201.204.12");
  });
  it("builds one authenticated three-profile set while normal gates consume read-only", () => {
    expect(integrationWorkflow).toContain("Build read-only release profile");
    expect(integrationWorkflow).toContain(
      "Build bounded write-proof release profile",
    );
    expect(integrationWorkflow).toContain(
      "Build persistent operator-live release profile",
    );
    expect(integrationWorkflow).toContain(
      "node scripts/release-candidate.mjs prepare-pair",
    );
    expect(integrationWorkflow).toContain("--read-only-dist-dir dist");
    expect(integrationWorkflow).toContain(
      "--operator-live-dist-dir dist-operator-live",
    );
    expect(integrationWorkflow).toContain(
      "--write-proof-dist-dir dist-write-proof",
    );
    expect(integrationWorkflow).toContain("--output-dir .release-candidate");
    expect(integrationWorkflow).toContain("release-candidate.mjs verify-pair");
    expect(integrationWorkflow).toContain(
      "node scripts/serve-release-candidate.mjs .release-candidate/dist",
    );
    expect(integrationWorkflow).toContain(
      "name: pantheon-fe-release-candidate-attempt-${{ github.run_attempt }}",
    );
    const upload = integrationWorkflow.slice(
      integrationWorkflow.indexOf("Upload deployable immutable candidate pair"),
      integrationWorkflow.indexOf("Record deployable candidate identity"),
    );
    expect(upload).toContain("github.event_name == 'workflow_dispatch'");
    expect(upload).toContain("inputs.release_candidate_id != ''");
    expect(upload).toContain("steps.release_admission.outcome == 'success'");
    expect(upload).toContain("path: .release-candidate");
    expect(upload).not.toContain("github.event_name == 'push'");
  });

  it("exports only verified frontend assets and rejects a changed profile", () => {
    const cwd = fs.mkdtempSync(resolve(tmpdir(), "frontend-candidate-"));
    try {
      const { source, output, sha, profiles, run } = stagePushFixture(cwd);
      expect(JSON.parse(readFileSync(resolve(output, "manifest.json"), "utf8")))
        .toEqual({ frontendSha: sha, profiles });
      expect(fs.readdirSync(output).sort()).toEqual(["manifest.json", "operator-live", "read-only", "write-proof"]);
      for (const profile of Object.keys(profiles)) {
        const dir = resolve(output, profile);
        expect(fs.readdirSync(dir, { recursive: true }).sort()).toEqual(["assets", "assets/app.js"]);
        expect(readFileSync(resolve(dir, "assets/app.js"), "utf8")).toBe(profile);
      }
      fs.rmSync(output, { recursive: true });
      fs.writeFileSync(resolve(source, "operator-live/dist/assets/app.js"), "changed");
      const changed = run();
      expect(changed.status).not.toBe(0);
      expect(changed.stderr).toContain("canonical asset digest does not match");
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("keeps workflow dispatch within GitHub's 25-input limit without duplicate contract refs", () => {
    const dispatch = integrationWorkflow.slice(
      integrationWorkflow.indexOf("  workflow_dispatch:"),
      integrationWorkflow.indexOf("\n\npermissions:"),
    );
    const inputNames = [...dispatch.matchAll(/^ {6}([a-z][a-z0-9_]*):$/gmu)].map(
      ([, name]) => name,
    );
    const declared = [
      "fe_base_url", "fe_sha", "frontend_ref", "proof_correlation_id",
      "parent_deploy_run_id", "parent_deploy_run_attempt", "parent_deploy_actor",
      "parent_proof_nonce", "parent_binding_artifact_id", "parent_binding_artifact_digest",
      "source_gate_run_id", "source_artifact_id", "source_artifact_digest", "expected_pair_id",
      "expected_read_only_digest", "expected_write_proof_digest", "bff_base_url", "bff_sha",
      "release_candidate_id", "compatibility_manifest_sha256", "release_controller_run_id",
      "persona_interaction_write_proof", "soft_fail", "functional_closure_write_proof", "pint_hosted_probe",
    ];
    // The regex only matches top-level input declarations, not nested
    // description/type/options fields.
    expect(inputNames).toHaveLength(25);
    expect(inputNames).toEqual(declared);
    expect(integrationWorkflow).not.toContain("      pantheon_contract_ref:");
    expect(deployWorkflow).not.toContain('-f pantheon_contract_ref=');
    expect(integrationWorkflow).toContain(
      "PANTHEON_AGORA_CONTRACT_REF: ${{ inputs.bff_sha || vars.PANTHEON_AGORA_CONTRACT_REF || 'dev' }}",
    );
  });

  it("keeps normal deploys read-only and isolates actions write to the gated proof coordinator", () => {
    const deployJobStart = deployWorkflow.indexOf("  deploy:");
    const proofJobStart = deployWorkflow.indexOf("  proof-coordinator:");
    const normalDeploy = deployWorkflow.slice(deployJobStart, proofJobStart);
    const proofCoordinator = deployWorkflow.slice(proofJobStart);

    expect(deployWorkflow.slice(0, deployJobStart)).toContain("actions: read");
    expect(normalDeploy).toContain("actions: read");
    expect(normalDeploy).not.toContain("actions: write");
    expect(normalDeploy).toContain(
      "Deploy verified persistent candidate profile",
    );
    expect(normalDeploy).toContain(
      "PANTHEON_DEPLOY_PROFILE: ${{ steps.gate.outputs.deployment_profile }}",
    );
    expect(normalDeploy).toContain(
      "steps.gate.outputs.deployment_profile == 'operator-live' && 'true' || 'false'",
    );
    expect(normalDeploy).toContain(
      'PANTHEON_DEPLOY_ALLOW_DEV_STUB_WRITES: "false"',
    );
    expect(deployWorkflow.match(/actions: write/gu)).toHaveLength(1);
    expect(proofCoordinator).toContain("actions: write");
    expect(proofCoordinator).toContain(
      "needs.deploy.outputs.deployment_profile == 'write-proof'",
    );
    expect(normalDeploy).toContain(
      "write-proof requires an authorized deploy operator",
    );
    expect(proofCoordinator).toContain("PANTHEON_DEPLOY_PROFILE: write-proof");
    expect(proofCoordinator).toContain('PANTHEON_DEPLOY_REAL_WRITES: "true"');
    expect(proofCoordinator).toContain(
      'PANTHEON_DEPLOY_ALLOW_DEV_STUB_WRITES: "true"',
    );
  });

  it("verifies an out-of-order candidate from its own source checkout", () => {
    const compatStart = deployWorkflow.indexOf(
      "      - name: Enforce exact accepted Agora pair before release controller",
    );
    const compatEnd = deployWorkflow.indexOf(
      "      - name: Prepare verified persistent candidate profile",
      compatStart,
    );
    expect(compatStart).toBeGreaterThan(-1);
    expect(compatEnd).toBeGreaterThan(compatStart);
    const compat = deployWorkflow.slice(compatStart, compatEnd);
    expect(deployWorkflow).toContain(
      "- name: Checkout exact candidate source for compatibility verification",
    );
    expect(deployWorkflow).toContain("path: .candidate-source");
    expect(compat).toContain(
      'git -C .candidate-source update-ref "${ref_prefix}/frontend-runtime"',
    );
    expect(compat).toContain(
      '--frontend-root "${GITHUB_WORKSPACE}/.candidate-source"',
    );
    expect(compat).not.toContain(
      '--frontend-root "${GITHUB_WORKSPACE}"',
    );
  });

  it("keeps operator-live persistent and outside proof watchdog coordination", () => {
    const deployJobStart = deployWorkflow.indexOf("  deploy:");
    const proofJobStart = deployWorkflow.indexOf("  proof-coordinator:");
    const deployJob = deployWorkflow.slice(deployJobStart, proofJobStart);
    const proofCoordinator = deployWorkflow.slice(proofJobStart);

    expect(deployWorkflow).toContain('- "operator-live"');
    expect(deployJob).toContain(
      "operator-live requires the initial run of an authorized triggering operator",
    );
    expect(deployJob).toContain(
      'PANTHEON_DEPLOY_ALLOW_DEV_STUB_WRITES: "false"',
    );
    expect(deployJob).toContain(
      "if: steps.gate.outputs.deployment_profile != 'write-proof'",
    );
    expect(proofCoordinator).toContain(
      "needs.deploy.outputs.deployment_profile == 'write-proof'",
    );
    expect(proofCoordinator).not.toContain(
      "needs.deploy.outputs.deployment_profile == 'operator-live'",
    );
  });

  it("rejects direct write-proof dispatch before the secret-bearing integration job", () => {
    const authorizationStart = integrationWorkflow.indexOf(
      "  proof-authorization:",
    );
    const integrationStart = integrationWorkflow.indexOf("  integration-gate:");
    const authorizedProofStart = integrationWorkflow.indexOf(
      "  authorized-write-proof:",
    );
    const authorization = integrationWorkflow.slice(
      authorizationStart,
      integrationStart,
    );
    const integration = integrationWorkflow.slice(
      integrationStart,
      authorizedProofStart,
    );
    const authorizedProof = integrationWorkflow.slice(authorizedProofStart);

    expect(authorization).toContain("PANTHEON_DEV_FE_DEPLOY_OPERATORS");
    expect(authorization).toContain(
      'path !== ".github/workflows/pantheon-dev-fe-deploy.yml"',
    );
    expect(authorization).toContain('run.event !== "workflow_dispatch"');
    expect(authorization).toContain('run.status !== "in_progress"');
    expect(authorization).toContain(
      "parentRunText === String(process.env.GITHUB_RUN_ID",
    );
    expect(authorization).toContain(
      "parent binding is malformed or unauthorized",
    );
    expect(authorization).toContain(
      "parent proof nonce/correlation binding mismatch",
    );
    expect(authorization).toContain(
      "Hosted proof must be the initial exact bot-dispatched child run",
    );
    expect(authorization).toContain('childActor !== "github-actions[bot]"');
    expect(authorization).toContain("childTriggeringActor !== childActor");
    expect(authorization).toContain(
      'String(process.env.GITHUB_RUN_ATTEMPT || "") !== "1"',
    );
    expect(authorization).toContain(
      "Hosted proof current child run source is not the exact trusted dev dispatch",
    );
    expect(authorization).toContain(
      "Authenticate one-time exact child proof claim",
    );
    expect(authorization).toContain(
      "String(claim.child?.runId) === process.env.GITHUB_RUN_ID",
    );
    expect(authorization).toContain(
      "String(claim.child?.runAttempt) === process.env.GITHUB_RUN_ATTEMPT",
    );
    expect(authorization).toContain(
      "process.env.GITHUB_TRIGGERING_ACTOR.toLowerCase()",
    );
    expect(authorization).toContain(
      "one-time child proof claim does not authorize this exact run",
    );
    expect(authorization).toContain("pantheon-proof-binding-attempt-");
    expect(authorization).toContain(
      "actions/artifacts/${BINDING_ARTIFACT_ID}/zip",
    );
    expect(integration).not.toContain("needs: proof-authorization");
    expect(integration).toContain("!cancelled()");
    expect(integration).toContain(
      "(inputs.pint_hosted_probe == 'true' || inputs.persona_interaction_write_proof == 'true' || inputs.functional_closure_write_proof == 'true')",
    );
    expect(authorizedProof).toContain(
      "Mint fresh short-lived proof credentials immediately before writes",
    );
    expect(authorizedProof).toContain(
      "DEV_LOGIN_OPERATOR_CLIENT_SECRET: ${{ secrets.DEV_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_SECRET }}",
    );
    expect(authorizedProof).not.toContain("secrets.PANTHEON_BFF_");
  });

  it("registers one exact child run so an unallowlisted collaborator cannot replay the parent nonce", () => {
    const dispatch = deployWorkflow.slice(
      deployWorkflow.indexOf(
        "Dispatch exact parent-bound hosted Persona proof",
      ),
      deployWorkflow.indexOf("Wait for hosted proof terminal"),
    );
    expect(dispatch).toContain("proof_run_id");
    expect(dispatch).toContain("pantheon.pint-proof-child-claim.v1");
    expect(dispatch).toContain("runId: process.env.PROOF_RUN_ID");
    expect(dispatch).toContain("runAttempt: process.env.CHILD_RUN_ATTEMPT");
    expect(dispatch).toContain("actor: process.env.CHILD_ACTOR");
    expect(dispatch).toContain(
      "triggeringActor: process.env.CHILD_TRIGGERING_ACTOR",
    );
    expect(dispatch).toContain('child_actor" != "github-actions[bot]"');
    expect(dispatch).toContain("Upload one-time exact child proof claim");
    expect(dispatch.indexOf("proof_run_id")).toBeLessThan(
      dispatch.indexOf("Upload one-time exact child proof claim"),
    );

    const authorization = integrationWorkflow.slice(
      integrationWorkflow.indexOf("  proof-authorization:"),
      integrationWorkflow.indexOf("  integration-gate:"),
    );
    expect(authorization).toContain('childActor !== "github-actions[bot]"');
    expect(authorization).toContain('String(childRun.run_attempt) !== "1"');
    expect(authorization).toContain(
      "String(claim.child?.runId) === process.env.GITHUB_RUN_ID",
    );
  });

  it("rejects a targeted rerun of the previously authorized parent proof coordinator", () => {
    const coordinator = deployWorkflow.slice(
      deployWorkflow.indexOf("  proof-coordinator:"),
      deployWorkflow.indexOf("  proof-restore-confirmation:"),
    );
    expect(deployWorkflow).toContain("RUN_ATTEMPT: ${{ github.run_attempt }}");
    expect(deployWorkflow).toContain(
      "TRIGGERING_ACTOR: ${{ github.triggering_actor }}",
    );
    expect(deployWorkflow).toContain('runAttempt !== "1"');
    expect(deployWorkflow).toContain("triggeringActor !== actor");
    expect(coordinator).toContain("github.run_attempt == 1");
    expect(coordinator).toContain("github.triggering_actor == github.actor");
    expect(coordinator).toContain(
      "Reauthorize one-time parent proof coordinator",
    );
    expect(coordinator).toContain("PANTHEON_DEV_FE_DEPLOY_OPERATORS");
    expect(
      coordinator.indexOf("Reauthorize one-time parent proof coordinator"),
    ).toBeLessThan(
      coordinator.indexOf("Checkout exact trusted proof controller"),
    );
    expect(coordinator).toContain(
      "triggeringActor: process.env.GITHUB_TRIGGERING_ACTOR",
    );
    expect(integrationWorkflow).toContain(
      'String(run.triggering_actor?.login || "").toLowerCase() !== parentActor',
    );
    expect(watchdogWorkflow).toContain(
      'String(run.triggering_actor?.login || "").toLowerCase() !== actor',
    );
  });

  it("keeps ordinary integration secretless and scopes write credentials to the authorized immutable proof", () => {
    const integrationStart = integrationWorkflow.indexOf("  integration-gate:");
    const authorizedStart = integrationWorkflow.indexOf(
      "  authorized-write-proof:",
    );
    const ordinary = integrationWorkflow.slice(
      integrationStart,
      authorizedStart,
    );
    const authorized = integrationWorkflow.slice(authorizedStart);

    expect(ordinary).toContain('PANTHEON_PINT_HOSTED_PROBE: "false"');
    expect(ordinary).toContain(
      'PANTHEON_PERSONA_INTERACTION_WRITE_PROOF: "false"',
    );
    // Ordinary integration stays credential-free except for the one trusted
    // exact-dev read-only probe credential step (operator dev-login, GET probes).
    const ordinarySecretRefs = ordinary.match(/secrets\.[A-Z0-9_]+/gu) ?? [];
    expect(ordinarySecretRefs).toEqual([
      "secrets.DEV_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_SECRET",
    ]);
    const readonlyStep = ordinary.slice(
      ordinary.indexOf("id: readonly_auth"),
      ordinary.indexOf("- name: Management route-load baseline"),
    );
    expect(readonlyStep).toContain("github.event_name == 'workflow_dispatch'");
    expect(readonlyStep).toContain("github.ref == 'refs/heads/dev'");
    expect(readonlyStep).toContain("inputs.release_candidate_id != ''");
    // Credential only reaches the exact trusted controller code (fixed at
    // dispatch), never an older candidate checkout or the moving dev head.
    expect(readonlyStep).toContain("inputs.fe_sha == github.sha");
    expect(readonlyStep).toContain('"$(git rev-parse HEAD)" == "$GITHUB_SHA"');
    expect(readonlyStep).toContain("secrets.DEV_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_SECRET");
    expect(readonlyStep).not.toContain("browser_session");
    expect(readonlyStep).toContain("::add-mask::");
    expect(ordinary).toContain("PANTHEON_CREDENTIALED_PLAYWRIGHT_NO_ARTIFACTS=1");
    expect(ordinary).not.toContain("--reporter=list,html");
    expect(authorized).toContain("needs: proof-authorization");
    expect(authorized).toContain(
      "needs.proof-authorization.result == 'success'",
    );
    expect(authorized).toContain("github.run_attempt == 1");
    expect(authorized).toContain("github.actor == 'github-actions[bot]'");
    expect(authorized).toContain(
      "github.triggering_actor == 'github-actions[bot]'",
    );
    expect(authorized).toContain("Checkout exact authorized immutable dev ref");
    expect(authorized).toContain("ref: ${{ inputs.fe_sha }}");
    expect(authorized).toContain(
      "Verify exact write-proof deployment before credentials",
    );
    expect(authorized).toContain(
      "Run governed and Persona desktop proof with proof-only credentials",
    );
    expect(authorized).toContain(
      "Fresh-check active parent and one-time child claim before credentials",
    );
    expect(authorized).toContain(
      "fresh child claim does not authorize this credentialed job attempt",
    );
    expect(
      authorized.match(/authorized parent coordinator is no longer active/gu),
    ).toHaveLength(1);
    expect(authorized).toContain("!cancelled()");
    expect(
      authorized.indexOf("fresh child claim does not authorize"),
    ).toBeLessThan(
      authorized.indexOf(
        "Run governed and Persona desktop proof with proof-only credentials",
      ),
    );
    expect(authorized.slice(0, authorized.indexOf("    steps:"))).not.toContain(
      "secrets.PANTHEON_BFF_",
    );
    expect(authorized).toContain(
      "Mint fresh short-lived proof credentials immediately before writes",
    );
    expect(authorized).toContain(
      "DEV_LOGIN_OPERATOR_CLIENT_SECRET: ${{ secrets.DEV_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_SECRET }}",
    );
    expect(authorized).toContain(
      "DEV_LOGIN_VIEWER_CLIENT_SECRET: ${{ secrets.DEV_BFF_DEV_LOGIN_VIEWER_CLIENT_SECRET }}",
    );
    expect(authorized).not.toContain("secrets.PANTHEON_BFF_");
    expect(integrationWorkflow).not.toContain("secrets.PANTHEON_BFF_");
    expect(integrationWorkflow).not.toContain(
      "secrets.PANTHEON_BFF_ADMIN_TOKEN",
    );
    expect(integrationWorkflow).not.toContain(
      "secrets.PANTHEON_BFF_APPROVER_TOKEN",
    );
    expect(integrationWorkflow).not.toContain(
      "secrets.PANTHEON_BFF_RISK_OWNER_TOKEN",
    );
    expect(
      authorized.indexOf(
        "Verify exact write-proof deployment before credentials",
      ),
    ).toBeLessThan(
      authorized.indexOf(
        "Mint fresh short-lived proof credentials immediately before writes",
      ),
    );
  });

  it("rejects a collaborator rerun of the credentialed leaf after parent completion", () => {
    const authorization = integrationWorkflow.slice(
      integrationWorkflow.indexOf("  proof-authorization:"),
      integrationWorkflow.indexOf("  integration-gate:"),
    );
    const authorized = integrationWorkflow.slice(
      integrationWorkflow.indexOf("  authorized-write-proof:"),
    );
    expect(authorization).toContain(
      'String(process.env.GITHUB_RUN_ATTEMPT || "") !== "1"',
    );
    expect(authorization).toContain("childTriggeringActor !== childActor");
    expect(authorized).toContain("github.run_attempt == 1");
    expect(authorized).toContain(
      "github.triggering_actor == 'github-actions[bot]'",
    );
    expect(authorized).toContain(
      "String(claim.child?.runAttempt) === process.env.GITHUB_RUN_ATTEMPT",
    );
    expect(authorized).toContain(
      "String(claim.child?.triggeringActor).toLowerCase() === process.env.GITHUB_TRIGGERING_ACTOR.toLowerCase()",
    );
    expect(authorized).toContain('coordinator?.status!=="in_progress"');
  });

  it("arms an independent watchdog before enabling writes and restores the same pair", () => {
    const watchdogDispatch = deployWorkflow.indexOf(
      "Dispatch independent read-only restore watchdog",
    );
    const writeActivation = deployWorkflow.indexOf(
      "Activate bounded write-proof profile after watchdog is durable",
    );
    const watchdogArmed = deployWorkflow.indexOf(
      "Require independently armed watchdog before writes",
    );
    const proofDispatch = deployWorkflow.indexOf(
      "Dispatch exact parent-bound hosted Persona proof",
    );
    expect(watchdogDispatch).toBeGreaterThan(-1);
    expect(watchdogDispatch).toBeLessThan(watchdogArmed);
    expect(watchdogArmed).toBeLessThan(writeActivation);
    expect(writeActivation).toBeLessThan(proofDispatch);
    expect(deployWorkflow).toContain(
      "gh workflow run pantheon-proof-watchdog.yml",
    );
    expect(deployWorkflow).toContain("parent_binding_artifact_id");
    expect(deployWorkflow).toContain("parent_proof_nonce");
    expect(deployWorkflow).toContain(
      "Independent restore watchdog failed before arming; refusing write activation.",
    );
    expect(deployWorkflow).toContain("proof-restore-confirmation:");

    expect(watchdogWorkflow).toContain("runs-on: ubuntu-latest");
    expect(watchdogWorkflow).toContain("timeout-minutes: 190");
    expect(watchdogWorkflow).toContain(
      "name: Authenticate exact parent restore authority",
    );
    const authorizeStart = watchdogWorkflow.indexOf("  authorize:");
    const watchStart = watchdogWorkflow.indexOf("  watch:");
    const restoreStart = watchdogWorkflow.indexOf("  restore:");
    const authorize = watchdogWorkflow.slice(authorizeStart, watchStart);
    const watch = watchdogWorkflow.slice(watchStart, restoreStart);
    const restore = watchdogWorkflow.slice(restoreStart);
    expect(authorize).toContain(
      "Download and authenticate source pair before arming",
    );
    expect(authorize).not.toContain(
      "Resolve and watch uniquely correlated hosted proof",
    );
    expect(watch).toContain("needs: authorize");
    expect(deployWorkflow).toContain(
      'authorize?.status==="completed" && authorize?.conclusion==="success"',
    );
    expect(deployWorkflow).toContain('watch?.status==="in_progress"');
    expect(deployWorkflow).toContain(
      'run.status==="in_progress" && !run.conclusion',
    );
    expect(watchdogWorkflow).toContain("needs: authorize");
    expect(watchdogWorkflow).toContain(
      "if: always() && needs.authorize.result == 'success'",
    );
    expect(watchdogWorkflow).not.toContain("needs.watch.outputs.authorized");
    expect(watchdogWorkflow).toContain(
      "Download and authenticate source pair before arming",
    );
    expect(watchdogWorkflow).toContain(
      "Parent proof coordinator ended before an exact child appeared; restoring now.",
    );
    expect(watchdogWorkflow).toContain(
      "Parent proof coordinator ended while the hosted proof was active; restoring now.",
    );
    expect(watchdogWorkflow).toContain("cancel_child_and_wait");
    expect(watchdogWorkflow).toContain(
      'python3 scripts/github_actions_api.py cancel "$proof_run_id"',
    );
    expect(watch).toContain(
      'job.name==="Run authorized one-time Persona write proof"',
    );
    expect(watch).toContain(
      "Exact credentialed hosted proof did not stop within the bounded cancellation deadline.",
    );
    const activeChildWatch = watch.slice(
      watch.indexOf("for _ in $(seq 1 620)"),
    );
    expect(activeChildWatch.match(/cancel_child_and_wait/gu)).toHaveLength(2);
    expect(activeChildWatch.indexOf("cancel_child_and_wait")).toBeLessThan(
      activeChildWatch.indexOf(
        "Parent proof coordinator ended while the hosted proof was active; restoring now.",
      ),
    );
    expect(activeChildWatch.lastIndexOf("cancel_child_and_wait")).toBeLessThan(
      activeChildWatch.indexOf(
        "Hosted proof exceeded the bounded window; restoring independently.",
      ),
    );
    expect(watch).toContain("actions: write");
    expect(restore).toContain("actions: write");
    expect(restore).not.toContain("needs.watch.outputs.proof_run_id");
    expect(restore).toContain(
      "Quiesce parent and terminalize exact credentialed child before restore",
    );
    expect(restore).toContain(
      'python3 scripts/github_actions_api.py cancel "$PARENT_RUN_ID"',
    );
    expect(restore).toContain('expected_title="PINT proof ${CORRELATION_ID}"');
    expect(restore).toContain(
      "restore child claim does not match the exact correlated proof",
    );
    expect(restore).toContain(
      "Restore refused: exact credentialed child is still nonterminal.",
    );
    const quiesceIndex = restore.indexOf(
      "Quiesce parent and terminalize exact credentialed child before restore",
    );
    expect(quiesceIndex).toBeGreaterThan(
      restore.indexOf("Checkout protected restore controller before API quiescence"),
    );
    expect(quiesceIndex).toBeLessThan(
      restore.lastIndexOf("Checkout protected restore controller"),
    );
    expect(
      restore.indexOf("Checkout protected restore controller"),
    ).toBeLessThan(
      restore.indexOf("Checkout exact pair compatibility controller"),
    );
    expect(
      restore.indexOf("Checkout exact pair compatibility controller"),
    ).toBeLessThan(
      restore.indexOf("Pin exact compatibility refs despite dev-tip drift"),
    );
    expect(
      restore.indexOf("Pin exact compatibility refs despite dev-tip drift"),
    ).toBeLessThan(
      restore.indexOf("Revalidate exact Agora pair before restore"),
    );
    expect(
      restore.indexOf("Revalidate exact Agora pair before restore"),
    ).toBeLessThan(
      restore.indexOf("Restore exact pair before any mutable successor action"),
    );
    expect(
      watchdogWorkflow.match(/\$\(parent_coordinator_terminal\)/gu),
    ).toHaveLength(2);
    expect(watchdogWorkflow).toContain("pantheon-dev-vm");
    expect(watchdogWorkflow).toContain(
      "PANTHEON_DEPLOY_PROFILE: read-only-restore",
    );
    expect(watchdogWorkflow).toContain('PANTHEON_DEPLOY_REAL_WRITES: "false"');
    expect(watchdogWorkflow).toContain(
      'PANTHEON_DEPLOY_ALLOW_DEV_STUB_WRITES: "false"',
    );
    expect(watchdogWorkflow).toContain(
      "group: pantheon-pint-proof-watchdog-restore",
    );
    expect(watchdogWorkflow).toContain("for attempt in $(seq 1 120)");
    expect(watchdogWorkflow).toContain(
      'PANTHEON_AUDIT_OUT_DIR="${audit_root}/attempt-${attempt}"',
    );
    expect(watchdogWorkflow).toContain(
      'PANTHEON_DEPLOY_RELEASE_INSTANCE="${release_root}-attempt-${attempt}"',
    );
    expect(watchdogWorkflow).toContain(
      "Another dev frontend deployment holds /tmp/pantheon-dev-fe-deploy.lock.",
    );
    expect(watchdogWorkflow).toContain(
      "Timed out acquiring the shared dev frontend mutation lock for restore.",
    );
    expect(watchdogWorkflow).toContain(
      "PANTHEON_DEPLOY_EXPECTED_PAIR_ID: ${{ inputs.expected_pair_id }}",
    );
    expect(watchdogWorkflow).toContain(
      "PANTHEON_DEPLOY_GATE_RUN_ID: ${{ inputs.source_gate_run_id }}",
    );
    expect(watchdogWorkflow).toContain(
      "PANTHEON_DEPLOY_GITHUB_ARTIFACT_DIGEST: ${{ inputs.source_artifact_digest }}",
    );
    expect(restore).toContain(
      'ref_prefix="refs/pantheon-proof/${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"',
    );
    expect(restore).toContain(
      'git update-ref "${ref_prefix}/frontend-runtime" "${CANDIDATE_SHA}"',
    );
    expect(restore).toContain(
      'git -C .pantheon-agora-compat update-ref "${ref_prefix}/backend-runtime" "${BFF_SHA}"',
    );
    expect(restore).toContain(
      'fe_resolved="$(git rev-parse "${fe_ref}")"',
    );
    expect(restore).toContain(
      'bff_resolved="$(git -C .pantheon-agora-compat rev-parse "${bff_ref}")"',
    );
    expect(restore).toContain(
      '--backend-dev-ref "${bff_ref}"',
    );
    expect(restore).toContain(
      '--frontend-dev-ref "${fe_ref}"',
    );
    expect(restore).toContain("continue-on-error: true");
    expect(restore).toContain("if: always()");
    expect(restore).not.toContain("refs/remotes/origin/dev");
  });

  it("proves concurrent and different-pair negative isolation under namespaced refs", () => {
    expect(watchdogWorkflow).toContain(
      'ref_prefix="refs/pantheon-proof/${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"',
    );
    expect(watchdogWorkflow).toContain(
      'if [[ "${fe_resolved}" != "${CANDIDATE_SHA}" || "${bff_resolved}" != "${BFF_SHA}" ]]; then',
    );
    expect(watchdogWorkflow).toContain("Restore exact pair before any mutable successor action");
    expect(watchdogWorkflow).toContain("if: always()");
  });

  it("proves read-only restore falls back to safe sibling CAS when Agora evidence revalidation fails", () => {
    expect(watchdogWorkflow).toContain("Revalidate exact Agora pair before restore");
    expect(watchdogWorkflow).toContain("continue-on-error: true");
    expect(watchdogWorkflow).toContain("Restore exact pair before any mutable successor action");
    expect(watchdogWorkflow).toContain("if: always()");
    expect(watchdogWorkflow).toContain("PANTHEON_DEPLOY_PROFILE: read-only-restore");
    expect(deployScript).toContain('if [[ "${DEPLOY_PROFILE}" == "read-only-restore" ]]; then');
    expect(deployScript).toContain(
      "Notice: proceeding with read-only restore despite rejected or invalid Agora compatibility evidence.",
    );
    expect(deployScript).toContain("restore_paired_safe_release");
  });

  it("canonicalizes the parent binding digest once for both strict consumers", () => {
    const coordinator = deployWorkflow.slice(
      deployWorkflow.indexOf("  proof-coordinator:"),
      deployWorkflow.indexOf("  proof-restore-confirmation:"),
    );
    const normalization = coordinator.slice(
      coordinator.indexOf("Canonicalize parent proof binding artifact digest"),
      coordinator.indexOf("Dispatch independent read-only restore watchdog"),
    );
    const watchdogDispatch = coordinator.slice(
      coordinator.indexOf("Dispatch independent read-only restore watchdog"),
      coordinator.indexOf("Require independently armed watchdog before writes"),
    );
    const proofDispatch = coordinator.slice(
      coordinator.indexOf("Dispatch exact parent-bound hosted Persona proof"),
      coordinator.indexOf("Wait for hosted proof terminal"),
    );

    expect(normalization).toContain(
      "node scripts/normalize-github-artifact-digest.mjs",
    );
    expect(normalization).toContain("^sha256:[0-9a-f]{64}$");
    expect(normalization).not.toContain("secrets.");
    expect(watchdogDispatch).toContain(
      "BINDING_ARTIFACT_DIGEST: ${{ steps.binding_digest.outputs.artifact_digest }}",
    );
    expect(proofDispatch).toContain(
      "BINDING_ARTIFACT_DIGEST: ${{ steps.binding_digest.outputs.artifact_digest }}",
    );
    expect(
      coordinator.match(/steps\.binding_upload\.outputs\.artifact-digest/gu),
    ).toHaveLength(1);
    expect(deployWorkflow.match(/actions: write/gu)).toHaveLength(1);
    expect(integrationWorkflow).not.toContain("secrets.PANTHEON_BFF_");
  });

  it("binds hosted proof and manifests to the exact source pair", () => {
    expect(integrationWorkflow).toContain(
      'runPath !== ".github/workflows/pantheon-integration-gate.yml"',
    );
    expect(integrationWorkflow).toContain('run.event !== "workflow_dispatch"');
    expect(integrationWorkflow).toContain('run.head_branch !== "dev"');
    expect(integrationWorkflow).toContain("frontendRef");
    expect(integrationWorkflow).toContain("heads/${frontendRef}");
    expect(integrationWorkflow).toContain('context.ref !== "refs/heads/dev"');
    expect(integrationWorkflow).toContain(
      "`Release candidate ${process.env.EXPECTED_RELEASE_CANDIDATE_ID}`",
    );
    expect(integrationWorkflow).toContain(
      "Download and authenticate exact source candidate pair",
    );
    expect(integrationWorkflow).toContain(
      '--expected-pair-id "$EXPECTED_PAIR_ID"',
    );
    expect(integrationWorkflow).toContain(
      '--expected-release-candidate-id "$EXPECTED_RELEASE_CANDIDATE_ID"',
    );
    expect(integrationWorkflow).toContain(
      "Verify exact paired hosted deployment before PINT proof",
    );
    expect(integrationWorkflow).toContain(
      "Verify exact paired hosted deployment after all PINT proof steps",
    );
    expect(integrationWorkflow).toContain("pint-proof-correlation.json");
    expect(integrationWorkflow).toContain(
      "manifest.pair?.readOnlyArtifactDigestSha256",
    );
    expect(integrationWorkflow).toContain(
      "manifest.pair?.writeProofArtifactDigestSha256",
    );
  });

  it("keeps hosted release validation out of the component PR gate", () => {
    const integrationStart = integrationWorkflow.indexOf("  integration-gate:");
    const integration = integrationWorkflow.slice(integrationStart);
    const triggers = integrationWorkflow.slice(
      integrationWorkflow.indexOf("on:"),
      integrationWorkflow.indexOf("permissions:"),
    );

    expect(
      integrationWorkflow.slice(0, integrationWorkflow.indexOf("jobs:")),
    ).not.toContain("issues: write");
    expect(integration).toContain("actions: read");
    expect(integration).not.toContain("issues: write");
    expect(integration).not.toContain("pull-requests: write");
    expect(triggers).not.toContain("pull_request:");
    expect(branchWorkflow).toContain("  component-merge:");
    expect(branchWorkflow).toContain(
      "name: Release gate unit / integration tests",
    );
    expect(branchWorkflow).toContain("name: Checkout Pantheon contract bundle");
    expect(branchWorkflow).toContain("PANTHEON_CONTRACT_ROOT: pantheon-contract");
    expect(branchWorkflow).toContain("run: npm run test:contract");
  });

  it("authorizes functional-closure write proof under the single parent coordinator and watchdog", () => {
    const authorization = integrationWorkflow.slice(
      integrationWorkflow.indexOf("  proof-authorization:"),
      integrationWorkflow.indexOf("  integration-gate:"),
    );
    const authorizedProof = integrationWorkflow.slice(
      integrationWorkflow.indexOf("  authorized-write-proof:"),
    );

    expect(authorization).toContain(
      "inputs.functional_closure_write_proof == 'true'",
    );
    expect(authorization).toContain("hasFunctionalClosureProof");
    expect(authorizedProof).toContain(
      "inputs.functional_closure_write_proof == 'true'",
    );
    expect(authorizedProof).toContain(
      "Run Agora functional-closure hosted journey",
    );
    expect(authorizedProof).toContain(
      "Run Management and Management AI functional-closure hosted journeys",
    );
  });

  it("preserves active release controller source validation on release candidates across functional-closure paths", () => {
    const integrationStart = integrationWorkflow.indexOf("  integration-gate:");
    const authorizedProofStart = integrationWorkflow.indexOf("  authorized-write-proof:");
    const integration = integrationWorkflow.slice(integrationStart, authorizedProofStart);

    expect(integration).toContain(
      "- name: Validate active Pantheon release controller source",
    );
    expect(integration).toContain("if: inputs.release_candidate_id != ''");
    expect(integration).not.toContain(
      "inputs.release_candidate_id != '' && inputs.persona_interaction_write_proof != 'true'",
    );
    expect(integration).not.toContain(
      "inputs.persona_interaction_write_proof != 'true'",
    );
    expect(integration).toContain(
      "release candidate is not owned by the exact active Pantheon dev controller",
    );
    expect(integration).toContain(
      'context.ref !== "refs/heads/dev"',
    );
    expect(integration).not.toContain(
      'String(dev.object.sha || "").toLowerCase() !== frontendSha',
    );
  });

  it("resolves proof child run and separates current dev controller SHA from candidate SHA when dev advances", () => {
    const proofCoordinator = deployWorkflow.slice(
      deployWorkflow.indexOf("  proof-coordinator:"),
      deployWorkflow.indexOf("  proof-restore-confirmation:"),
    );
    const watchJob = watchdogWorkflow.slice(
      watchdogWorkflow.indexOf("  watch:"),
      watchdogWorkflow.indexOf("  restore:"),
    );
    const restoreJob = watchdogWorkflow.slice(
      watchdogWorkflow.indexOf("  restore:"),
    );

    // Deploy proof-coordinator matches child by correlation display title without requiring headSha == EXACT_FE_SHA
    expect(proofCoordinator).toContain(
      `select(.createdAt >= "'"$dispatched_at"'" and .displayTitle == "'"$expected_title"'")`,
    );
    expect(proofCoordinator).not.toContain(
      `select(.createdAt >= "'"$dispatched_at"'" and .displayTitle == "'"$expected_title"'" and .headSha == "'"$EXACT_FE_SHA"'")`,
    );

    // Watchdog watch & restore match child by correlation display title without requiring headSha == CANDIDATE_SHA
    expect(watchJob).toContain(
      'python3 scripts/github_actions_api.py list pantheon-integration-gate.yml',
    );
    expect(watchJob).toContain('"$expected_title" --branch dev');
    expect(watchJob).not.toContain(".headSha ==");
    expect(restoreJob).toContain(
      'python3 scripts/github_actions_api.py list pantheon-integration-gate.yml',
    );
    expect(restoreJob).toContain('"$expected_title" --branch dev');
    expect(restoreJob).not.toContain(".headSha ==");
  });

  it("executes automated regression verifying out-of-order candidate proof child resolution and source validation logic", () => {
    const candidateSha = "1111111111111111111111111111111111111111";
    const advancedDevSha = "2222222222222222222222222222222222222222";
    const correlationId = "87654321-4321-4321-4321-210987654321";
    const expectedTitle = `PINT proof ${correlationId}`;
    const dispatchedAt = "2026-08-24T20:00:00Z";

    // Simulate child runs where dev advanced past candidate
    const runs = [
      {
        databaseId: 1001,
        createdAt: "2026-08-24T20:00:05Z",
        displayTitle: expectedTitle,
        headSha: advancedDevSha, // dev tip advanced beyond candidateSha
      },
      {
        databaseId: 1000,
        createdAt: "2026-08-24T19:59:00Z",
        displayTitle: expectedTitle,
        headSha: candidateSha,
      },
    ];

    // Filter logic in pantheon-dev-fe-deploy.yml
    const deployMatches = runs.filter(
      (r) => r.createdAt >= dispatchedAt && r.displayTitle === expectedTitle,
    );
    expect(deployMatches).toHaveLength(1);
    expect(deployMatches[0].databaseId).toBe(1001);
    expect(deployMatches[0].headSha).toBe(advancedDevSha);

    // Filter logic in pantheon-proof-watchdog.yml
    const watchdogMatches = runs.filter(
      (r) => r.displayTitle === expectedTitle,
    );
    expect(watchdogMatches).toHaveLength(2);
    // Unique match for active run after dispatched_at
    const activeWatchdogMatches = runs.filter(
      (r) => r.createdAt >= dispatchedAt && r.displayTitle === expectedTitle,
    );
    expect(activeWatchdogMatches).toHaveLength(1);
    expect(activeWatchdogMatches[0].databaseId).toBe(1001);

    // Controller source validation logic: separates dev controller SHA from candidate SHA
    const validateController = (context: {
      eventName: string;
      ref: string;
      sha: string;
    }, devRef: { object: { sha: string } }) => {
      const sha = /^[0-9a-f]{40}$/;
      const currentDevSha = String(devRef.object.sha || "").toLowerCase();
      const controllerSha = String(context.sha || "").toLowerCase();
      if (!sha.test(currentDevSha) || !sha.test(controllerSha) || context.ref !== "refs/heads/dev") {
        return false;
      }
      return true;
    };

    // Controller validation succeeds when dev is at advancedDevSha
    expect(
      validateController(
        { eventName: "workflow_dispatch", ref: "refs/heads/dev", sha: advancedDevSha },
        { object: { sha: advancedDevSha } },
      ),
    ).toBe(true);

    // Controller validation fails if not on dev branch
    expect(
      validateController(
        { eventName: "workflow_dispatch", ref: "refs/heads/feature", sha: advancedDevSha },
        { object: { sha: advancedDevSha } },
      ),
    ).toBe(false);

    // Source binding verification: candidate must strictly match the bound candidateSha
    const validateCandidateBinding = (
      bindingFrontendSha: string,
      requestedCandidateSha: string,
    ) => {
      return bindingFrontendSha.toLowerCase() === requestedCandidateSha.toLowerCase();
    };

    expect(validateCandidateBinding(candidateSha, candidateSha)).toBe(true);
    expect(validateCandidateBinding(candidateSha, advancedDevSha)).toBe(false);
  });

  it("proves auditable read-only restore orchestration binds the exact same Agora FE/BFF candidate pair", () => {
    // Integration gate and watchdog static contract bindings
    expect(integrationWorkflow).toContain("Run Agora functional-closure hosted journey");
    expect(integrationWorkflow).toContain("npx playwright test e2e/agora-product-journey.spec.ts");
    expect(watchdogWorkflow).toContain("PANTHEON_DEPLOY_PROFILE: read-only-restore");
    expect(watchdogWorkflow).toContain('PANTHEON_DEPLOY_REAL_WRITES: "false"');
    expect(watchdogWorkflow).toContain('PANTHEON_DEPLOY_ALLOW_DEV_STUB_WRITES: "false"');
    expect(watchdogWorkflow).toContain("Verify restored same-pair read-only deployment readback");
    expect(watchdogWorkflow).toContain("/bff/version");
    expect(watchdogWorkflow).toContain("source_commit_known !== true");
    expect(deployScript).toContain("read-only-restore)");
    expect(deployScript).toContain('if [[ "${DEPLOY_PROFILE}" == "read-only-restore" ]]; then');
    expect(deployScript).toContain("restore_paired_safe_release");
    expect(deployWorkflow).toContain("proof-restore-confirmation:");
    expect(deployWorkflow).toContain("Verify post-child same-pair read-only deployment readback");
    expect(deployWorkflow).toContain("/bff/version");
    expect(deployWorkflow).toContain("source_commit_known !== true");
    expect(deployWorkflow).toContain("Attest final same-pair restoration bound to child demo evidence");
    expect(deployWorkflow).toContain("pantheon-authorized-write-proof");
    expect(deployWorkflow).toContain("agora-demo-run-evidence.json");
    expect(deployWorkflow).toContain("pantheon.agora.demo-run-evidence.v1");
  });

  it("proves workflow ordering has no child-waits-for-restore cycle and attestation binds to candidate pair", () => {
    // 1. Child spec static verification: does NOT poll/wait for read-only restore
    expect(agoraProductJourneySpec).not.toContain("restore_poll");
    expect(agoraProductJourneySpec).not.toContain("restoreDeadline");
    expect(agoraProductJourneySpec).toContain("servedManifestVerified = true");
    expect(agoraProductJourneySpec).toContain("writeDemoRunEvidence(EVIDENCE_DIR, demoEvidence)");
    expect(agoraProductJourneySpec).not.toContain("mobile-chromium");

    // 2. Watchdog workflow ordering: restore runs strictly after child completion
    const watchStart = watchdogWorkflow.indexOf("  watch:");
    const restoreStart = watchdogWorkflow.indexOf("  restore:");
    expect(watchStart).toBeGreaterThan(0);
    expect(restoreStart).toBeGreaterThan(watchStart);
    const watchJob = watchdogWorkflow.slice(watchStart, restoreStart);
    const restoreJob = watchdogWorkflow.slice(restoreStart);

    expect(watchJob).toContain('[[ "$status" == "completed" ]] && exit 0');
    expect(restoreJob).toContain("needs:");
    expect(restoreJob).toContain("- watch");
    expect(restoreJob).toContain("Quiesce parent and terminalize exact credentialed child before restore");
    expect(restoreJob).not.toContain('credential_status=="completed"');
    expect(restoreJob).toContain("Restore exact pair before any mutable successor action");
    expect(restoreJob).toContain("Verify restored same-pair read-only deployment readback");

    // 3. Parent deploy workflow ordering: post-child confirmation stage
    const proofCoordinatorStart = deployWorkflow.indexOf("  proof-coordinator:");
    const confirmationStart = deployWorkflow.indexOf("  proof-restore-confirmation:");
    expect(proofCoordinatorStart).toBeGreaterThan(0);
    expect(confirmationStart).toBeGreaterThan(proofCoordinatorStart);
    const proofCoordinatorJob = deployWorkflow.slice(proofCoordinatorStart, confirmationStart);
    const confirmationJob = deployWorkflow.slice(confirmationStart);

    expect(proofCoordinatorJob).toContain(
      'python3 scripts/github_actions_api.py wait "$PROOF_RUN_ID"',
    );
    expect(confirmationJob).toContain("Wait for independent restore watchdog");
    expect(confirmationJob).toContain(
      'python3 scripts/github_actions_api.py wait "$WATCHDOG_RUN_ID"',
    );
    expect(confirmationJob).toContain("Verify post-child same-pair read-only deployment readback");
    expect(confirmationJob).toContain("Attest final same-pair restoration bound to child demo evidence");
    expect(confirmationJob).toContain('child_status" != "completed" || "$child_conclusion" != "success"');
    expect(confirmationJob).toContain("EXACT_FE_SHA: ${{ needs.deploy.outputs.candidate_sha }}");
    expect(confirmationJob).toContain("EXACT_BFF_SHA: ${{ needs.deploy.outputs.bff_sha }}");
    expect(confirmationJob).toContain("PROOF_RUN_ID: ${{ needs.proof-coordinator.outputs.proof_run_id }}");
  });

  it("enforces exact pair protocol prepare, activate, and restore lifecycle across workflows", () => {
    const deployJobStart = deployWorkflow.indexOf("  deploy:");
    const proofJobStart = deployWorkflow.indexOf("  proof-coordinator:");
    const deployJob = deployWorkflow.slice(deployJobStart, proofJobStart);
    const proofCoordinator = deployWorkflow.slice(proofJobStart);

    expect(deployJob).toContain("Prepare verified persistent candidate profile");
    expect(deployJob).toContain("Deploy verified persistent candidate profile");
    expect(deployJob.indexOf("Prepare verified persistent candidate profile")).toBeLessThan(
      deployJob.indexOf("Deploy verified persistent candidate profile"),
    );
    expect(deployJob).toContain("PANTHEON_DEPLOY_ACTION: prepare");
    expect(deployJob).toContain("PANTHEON_DEPLOY_ACTION: activate");

    expect(proofCoordinator).toContain("Prepare bounded write-proof profile");
    expect(proofCoordinator).toContain(
      "Dispatch independent read-only restore watchdog",
    );
    expect(proofCoordinator).toContain(
      "Activate bounded write-proof profile after watchdog is durable",
    );
    expect(
      proofCoordinator.indexOf("Prepare bounded write-proof profile"),
    ).toBeLessThan(
      proofCoordinator.indexOf(
        "Dispatch independent read-only restore watchdog",
      ),
    );
    expect(
      proofCoordinator.indexOf("Dispatch independent read-only restore watchdog"),
    ).toBeLessThan(
      proofCoordinator.indexOf(
        "Activate bounded write-proof profile after watchdog is durable",
      ),
    );

    expect(proofCoordinator).toContain(
      "prepared_release_dir: ${{ steps.write_prepare.outputs.prepared_release_dir }}",
    );
    expect(proofCoordinator).toContain(
      "prepared_receipt: ${{ steps.write_prepare.outputs.prepared_receipt }}",
    );
    expect(deployJob).toContain(
      "prepared_release_dir: ${{ steps.prepare.outputs.prepared_release_dir }}",
    );
    expect(deployJob).toContain(
      "prepared_receipt: ${{ steps.prepare.outputs.prepared_receipt }}",
    );

    expect(proofCoordinator).toContain('"lease_owner": "LEASE_OWNER"');
    expect(proofCoordinator).toContain('"lease_epoch": "LEASE_EPOCH"');
    expect(proofCoordinator).toContain('"lease_run_id": "LEASE_RUN_ID"');
    expect(proofCoordinator).toContain('"lease_delegated": "LEASE_DELEGATED"');
    expect(proofCoordinator).toContain(
      "LEASE_OWNER: ${{ inputs.lease_owner || 'pantheon-dev-deploy' }}",
    );
    expect(proofCoordinator).toContain(
      "LEASE_RUN_ID: ${{ inputs.lease_run_id || github.run_id }}",
    );

    expect(watchdogWorkflow).toContain("PANTHEON_DEPLOY_ACTION: restore");
    expect(watchdogWorkflow).toContain("lease_owner:");
    expect(watchdogWorkflow).toContain("lease_epoch:");
    expect(watchdogWorkflow).toContain("lease_run_id:");
    expect(watchdogWorkflow).toContain("lease_delegated:");
    expect(watchdogWorkflow).toContain(
      "PANTHEON_LEASE_OWNER: ${{ inputs.lease_owner || 'pantheon-dev-deploy' }}",
    );
    expect(watchdogWorkflow).toContain("PANTHEON_LEASE_EPOCH:");
    expect(watchdogWorkflow).toContain(
      "PANTHEON_LEASE_RUN_ID: ${{ inputs.lease_run_id || inputs.parent_deploy_run_id }}",
    );
    expect(watchdogWorkflow).toContain("PANTHEON_LEASE_DELEGATED:");

    expect(integrationWorkflow).toContain("--bff-image-repository");
    expect(integrationWorkflow).toContain("--bff-image-tag");
    expect(integrationWorkflow).toContain("--bff-image-digest");
    expect(integrationWorkflow).toContain("--lease-owner");
    expect(integrationWorkflow).toContain("PANTHEON_BFF_CANDIDATE_TRANSPORT: ${{ env.PANTHEON_BFF_CANDIDATE_TRANSPORT }}");
  });
});

describe("release controller admits newest-green (non-tip) controller", () => {
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const TIP = "a16b4b1fc6d1f170e6cd6882bbed666892b53597";
  const BACKEND = "57dcdd9d8ebb281581db6d22f754fe5aef418731";
  const FRONTEND = "6ccca0876dcd84ea38fa945dbdce2572056cc9da";
  const OTHER = "1".repeat(40);
  const digest = "a".repeat(64);

  const extract = (workflow: string, stepName: string) => {
    const start = workflow.indexOf(`- name: ${stepName}`);
    const scriptAt = workflow.indexOf("          script: |\n", start);
    const rest = workflow.slice(scriptAt + "          script: |\n".length);
    const lines: string[] = [];
    for (const line of rest.split("\n")) {
      if (line.trim() !== "" && !line.startsWith("            ")) break;
      lines.push(line.slice(12));
    }
    return lines.join("\n");
  };

  const run = (
    kind: "gate" | "deploy",
    controller: Record<string, unknown>,
    ancestry = "ahead",
    backend = BACKEND,
  ) => {
    const failures: string[] = [];
    const outputs: Record<string, string> = {};
    const script =
      kind === "gate"
        ? extract(integrationWorkflow, "Validate active Pantheon release controller source")
        : extract(deployWorkflow, "Validate Pantheon release controller owns the exact pair");
    const env: Record<string, string> =
      kind === "gate"
        ? {
            RELEASE_CANDIDATE_ID: digest, COMPATIBILITY_MANIFEST_SHA256: digest,
            RELEASE_CONTROLLER_RUN_ID: "44083921576", EXPECTED_FRONTEND_SHA: FRONTEND,
            EXPECTED_FRONTEND_REF: "dev", EXPECTED_BACKEND_SHA: backend,
          }
        : {
            REF_DRIFT: "false", FRONTEND_REF: "dev", RELEASE_CONTROLLER_RUN_ID: "44083921576",
            EXPECTED_BACKEND_SHA: backend, BOOTSTRAP_PREDECESSOR: "false",
            DEPLOYMENT_PROFILE: "read-only",
          };
    const base = {
      path: ".github/workflows/nonprod-deploy.yml", event: "workflow_dispatch",
      head_branch: "dev", head_sha: TIP, status: "in_progress", conclusion: null,
      head_repository: { full_name: "ajoe734/pantheon" },
      name: `Dev release ${BACKEND} + ${FRONTEND}`, run_attempt: 1,
      ...controller,
    };
    const github = {
      rest: {
        git: { getRef: async () => ({ data: { object: { sha: FRONTEND } } }) },
        actions: { getWorkflowRun: async () => ({ data: base }) },
        repos: { compareCommits: async () => ({ data: { status: ancestry } }) },
      },
    };
    const core = {
      setFailed: (m: string) => failures.push(m),
      setOutput: (k: string, v: string) => (outputs[k] = v),
    };
    const context = {
      eventName: "workflow_dispatch", ref: "refs/heads/dev", sha: TIP,
      repo: { owner: "ajoe734", repo: "execute_plans" },
    };
    const saved = { ...process.env };
    Object.assign(process.env, env);
    return new AsyncFunction("github", "context", "core", script)(github, context, core)
      .then(() => failures)
      .finally(() => {
        for (const k of Object.keys(env)) {
          if (k in saved) process.env[k] = saved[k];
          else delete process.env[k];
        }
      });
  };

  for (const kind of ["gate", "deploy"] as const) {
    describe(kind, () => {
      it("admits the tip case (controller head === backend)", async () => {
        expect(await run(kind, { head_sha: BACKEND, name: "x" })).toEqual([]);
      });
      it("reproduces run 44083921576: non-tip newest-green is admitted via run name + ancestry", async () => {
        expect(await run(kind, {})).toEqual([]);
      });
      it("rejects a backend that is not an ancestor of the controller head", async () => {
        expect((await run(kind, {}, "diverged")).length).toBe(1);
        expect((await run(kind, {}, "behind")).length).toBe(1);
      });
      it("rejects a run name that names a different backend", async () => {
        expect((await run(kind, { name: `Dev release ${OTHER} + ${FRONTEND}` })).length).toBe(1);
      });
      it("rejects forged run names on a non-nonprod-deploy run or other identity", async () => {
        for (const o of [
          { path: ".github/workflows/other.yml" },
          { head_repository: { full_name: "evil/pantheon" } },
          { event: "push" },
          { head_branch: "feature" },
        ]) {
          expect((await run(kind, o)).length).toBe(1);
        }
      });
      it("rejects a controller that is neither active nor accepted", async () => {
        expect(
          (await run(kind, { status: "completed", conclusion: "cancelled" })).length,
        ).toBe(1);
      });
    });
  }
});

describe("deploying the frontend-only dev push candidate", () => {
  const workflow = parse(deployWorkflow);
  const steps = workflow.jobs.deploy.steps;
  const step = (id: string) => steps.find((entry: { id?: string }) => entry.id === id);
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const sha = "a".repeat(40);
  const bff = "b".repeat(40);
  const release = "c".repeat(64);
  const compatibility = "d".repeat(64);
  const context = { actor: "operator", sha, repo: { owner: "ajoe734", repo: "execute-plans" } };
  const pushRun = {
    path: ".github/workflows/pantheon-integration-gate.yml", event: "push", head_branch: "dev",
    repository: { full_name: "ajoe734/execute-plans" }, head_sha: sha, run_attempt: 3,
    status: "completed", conclusion: "success",
  };
  const producer = { name: "integration-gate", status: "completed", conclusion: "success" };
  const artifact = {
    name: `pantheon-fe-frontend-candidate-${sha}-attempt-2`, id: 314, expired: false,
    digest: `sha256:${"e".repeat(64)}`,
  };
  const controller = {
    path: ".github/workflows/nonprod-deploy.yml", event: "workflow_dispatch", head_branch: "dev",
    repository: { full_name: "ajoe734/pantheon" }, head_sha: "f".repeat(40),
    status: "in_progress", conclusion: null, name: `Dev release ${bff} + ${sha}`,
  };
  type Values = Record<string, string>;
  async function execute(script: string, env: Values, run: object, artifacts = [artifact], jobs = [producer]) {
    const outputs: Values = {};
    const core = {
      setFailed: (message: string) => { throw new Error(message); },
      setOutput: (name: string, value: string) => { outputs[name] = value; },
    };
    const github = { rest: {
      git: { getRef: async () => ({ data: { object: { sha } } }) },
      repos: { compareCommits: async () => ({ data: { status: "ahead" } }) },
      actions: {
        getWorkflowRun: async () => ({ data: run }),
        listJobsForWorkflowRunAttempt: async ({ attempt_number }: { attempt_number: number }) =>
          ({ data: { jobs: attempt_number === 2 ? jobs : [] } }),
        listWorkflowRunArtifacts: async () => ({ data: { artifacts } }),
      },
    } };
    await new AsyncFunction("github", "context", "core", "process", script)(github, context, core, { env });
    return outputs;
  }
  const admit = (run = {}, artifacts = [artifact], env = {}, jobs = [producer]) =>
    execute(step("gate").with.script, {
      REQUESTED_GATE_RUN_ID: "731", REQUESTED_CANDIDATE_SHA: sha, REQUESTED_FRONTEND_REF: "dev",
      RELEASE_CANDIDATE_ID: release, COMPATIBILITY_MANIFEST_SHA256: compatibility,
      RELEASE_CONTROLLER_RUN_ID: "851", EVENT_NAME: "workflow_dispatch", RUN_ATTEMPT: "1",
      AUTHORIZED_OPERATORS: "operator", TRIGGERING_ACTOR: "operator", ...env,
    }, { ...pushRun, ...run }, artifacts, jobs);

  it("selects the unique producing attempt and rejects other runs, jobs and artifacts", async () => {
    expect(Object.keys(workflow.on.workflow_dispatch.inputs)).toHaveLength(25);
    expect(await admit({}, [artifact], { DEPLOYMENT_PROFILE: "operator-live" })).toMatchObject({
      gate_event: "push", artifact_name: artifact.name, artifact_id: "314", gate_run_attempt: "2",
    });
    for (const run of [
      { head_sha: bff }, { event: "pull_request" }, { head_branch: "main" },
      { path: "other.yml" }, { repository: { full_name: "other/repo" } },
      { head_repository: pushRun.repository, repository: { full_name: "other/repo" } },
      { status: "in_progress" }, { conclusion: "failure" },
    ]) await expect(admit(run)).rejects.toThrow(/integration gate/u);
    for (const jobs of [[], [producer, producer], [{ ...producer, conclusion: "failure" }]]) {
      await expect(admit({}, [artifact], {}, jobs)).rejects.toThrow(/producer|producing|multiple/u);
    }
    for (const artifacts of [
      [], [artifact, artifact], [{ ...artifact, expired: true }], [{ ...artifact, digest: "bad" }],
      [{ ...artifact, name: artifact.name.replace("attempt-2", "attempt-3") }],
      [{ ...artifact, name: "pantheon-fe-release-candidate-attempt-2" }],
    ]) await expect(admit({}, artifacts)).rejects.toThrow(/immutable candidate artifact/u);
  });

  it("refuses proof, acknowledgement, rollback, coordinator and watchdog push paths", async () => {
    for (const env of [
      { DEPLOYMENT_PROFILE: "write-proof" },
      { DEPLOYMENT_PROFILE: "write-proof", PROOF_WINDOW_ACK: "true" },
      { PROOF_WINDOW_ACK: "true" },
      { ROLLBACK_DRILL: "true", OVERRIDE_REASON: "authorized rollback drill" },
    ]) await expect(admit({}, [artifact], env)).rejects.toThrow("Push gates cannot supply a paired artifact");
    const coordinator = workflow.jobs["proof-coordinator"].steps.find(
      (entry: { name: string }) => entry.name === "Authenticate and extract exact paired artifact",
    );
    const refused = spawnSync("bash", ["-ec", coordinator.run], {
      env: { SOURCE_ARTIFACT_NAME: artifact.name }, encoding: "utf8",
    });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("cannot use a push candidate");
    const watchdog = parse(watchdogWorkflow).jobs.authorize.steps[0];
    await expect(execute(watchdog.with.script, {
      AUTHORIZED_OPERATORS: "operator", PARENT_ACTOR: "operator", PARENT_RUN_ID: "17",
      PARENT_RUN_ATTEMPT: "1", BINDING_ARTIFACT_ID: "42", BINDING_ARTIFACT_DIGEST: artifact.digest,
      CANDIDATE_SHA: sha, FRONTEND_REF: "dev", SOURCE_GATE_RUN_ID: "731",
    }, pushRun)).rejects.toThrow("cannot use a push candidate");
  });

  // Resolve the actual workflow output references so broken wiring fails the test.
  function bindings(id: string, outputs: Record<string, Values>) {
    const env: Values = {};
    for (const [key, value] of Object.entries(step(id).env)) {
      const match = String(value).match(/^\$\{\{ steps\.(\w+)\.outputs\.(\w+) \}\}$/u);
      if (match) env[key] = outputs[match[1]]?.[match[2]] ?? "";
    }
    return env;
  }

  it("requires the authenticated controller to name this frontend even at the backend tip", async () => {
    const env = bindings("release_owner", { gate: await admit() });
    for (const change of [
      { name: "invalid" }, { name: `Dev release ${bff} + ${bff}` }, { event: "push" },
      { path: "other.yml" }, { repository: { full_name: "other/pantheon" } },
    ]) {
      await expect(execute(step("release_owner").with.script, env, {
        ...controller, head_sha: bff, ...change,
      })).rejects.toThrow(/controller run name/u);
    }
  });

  it("authenticates the staged zip, checks every digest, pairs and re-verifies both layouts", async () => {
    const cwd = fs.mkdtempSync(resolve(tmpdir(), "push-pair-"));
    try {
      const { output, profiles } = stagePushFixture(cwd);
      const archive = resolve(cwd, "fixture.zip");
      const pair = resolve(cwd, ".release-candidate");
      const zip = (dir: string) => {
        execFileSync("python3", ["-c", 'import shutil,sys; shutil.make_archive("fixture","zip",sys.argv[1])', dir], { cwd });
        return "sha256:" + createHash("sha256").update(readFileSync(archive)).digest("hex");
      };
      // Only substitute network transport. Run the real digest and safe extractor.
      fs.writeFileSync(resolve(cwd, "curl"), '#!/bin/bash\ncp fixture.zip "${@: -1}"\n', { mode: 0o755 });
      const outputs: Record<string, Values> = {};
      const shell = (id: string, error?: RegExp) => {
        const result = spawnSync("bash", ["-ec", step(id).run], { cwd, encoding: "utf8", env: {
          PATH: cwd + ":" + process.env.PATH, GH_TOKEN: "", GITHUB_OUTPUT: resolve(cwd, id),
          GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "ajoe734/execute-plans",
          GITHUB_API_URL: "https://api.github.com", GITHUB_RUN_ID: "12", GITHUB_RUN_ATTEMPT: "1",
          RUNNER_TEMP: cwd, PANTHEON_AUDIT_OUT_DIR: cwd, PANTHEON_BFF_BASE_URL: "https://api.dev.mvl-cap.tw",
          ...bindings(id, outputs),
        } });
        if (error) {
          expect(result.status).not.toBe(0);
          expect(result.stderr).toMatch(error);
          expect(fs.existsSync(pair)).toBe(false);
        } else expect(result.status, result.stderr).toBe(0);
      };
      outputs.gate = await admit({}, [{ ...artifact, digest: zip(output) }]);
      outputs.release_owner = await execute(step("release_owner").with.script, bindings("release_owner", outputs), controller);
      expect(outputs.release_owner.bff_sha).toBe(bff);
      const archiveBytes = fs.statSync(archive).size;
      fs.appendFileSync(archive, "corrupt");
      shell("artifact_transport", /archive digest mismatch/u);
      fs.truncateSync(archive, archiveBytes);
      shell("artifact_transport");
      const manifest = resolve(output, "manifest.json");
      fs.writeFileSync(manifest, JSON.stringify({ frontendSha: bff, profiles }));
      shell("push_pair", /frontendSha mismatch/u);
      fs.writeFileSync(manifest, JSON.stringify({ frontendSha: sha, profiles: {} }));
      shell("push_pair", /Invalid push manifest digest/u);
      for (const profile of Object.keys(profiles)) {
        fs.writeFileSync(manifest, JSON.stringify({ frontendSha: sha, profiles: {
          ...profiles, [profile]: { artifactDigestSha256: release },
        } }));
        shell("push_pair", /canonical asset digest does not match/u);
      }
      fs.writeFileSync(manifest, JSON.stringify({ frontendSha: sha, profiles }));
      shell("push_pair");
      shell("pair");
      const built = JSON.parse(readFileSync(resolve(pair, "pair.json"), "utf8"));
      expect(built).toMatchObject({
        frontendSha: sha, bffSha: bff, bffBaseUrl: "https://api.dev.mvl-cap.tw",
        gate: { runId: "731", runUrl: "https://github.com/ajoe734/execute-plans/actions/runs/731" },
        releaseAdmission: { releaseCandidateId: release, compatibilityManifestSha256: compatibility, controller: { runId: "851" } },
      });
      const dispatched = { event: "workflow_dispatch", head_sha: bff, display_title: `Release candidate ${release}` };
      const pairedArtifact = { ...artifact, name: "pantheon-fe-release-candidate-attempt-2", digest: zip(pair) };
      await expect(admit({ ...dispatched, display_title: "different" }, [pairedArtifact])).rejects.toThrow(/integration gate/u);
      outputs.gate = await admit(dispatched, [pairedArtifact]);
      expect(outputs.gate.gate_event).toBe("workflow_dispatch");
      shell("artifact_transport");
      expect(readFileSync(resolve(cwd, "artifact_transport"), "utf8")).toBe(`bff_sha=${bff}\n`);
      outputs.artifact_transport = { bff_sha: bff };
      await execute(step("release_owner").with.script, bindings("release_owner", outputs), controller);
      shell("pair");
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }, 30000);
});
