/**
 * TJ-E2E-012 strict hosted browser proof.
 *
 * This file deliberately has no Playwright request interception. It installs
 * a real short-lived strict BFF session in the hosted frontend, observes the
 * browser's requests to the paired BFF, and emits only sanitized evidence.
 */
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import {
  installHostedDevLogin,
  roleTokenFromEnv,
} from "./helpers/auth";

const FE_BASE = (process.env.PANTHEON_FE_BASE_URL ?? "").replace(/\/+$/, "");
const BFF_BASE = (
  process.env.PANTHEON_BROWSER_BFF_BASE_URL
    ?? process.env.PANTHEON_BFF_BASE_URL
    ?? ""
).replace(/\/+$/, "");
const EXPECTED_FE_SHA = String(
  process.env.PANTHEON_FRONTEND_SHA
    ?? process.env.EXPECTED_FE_SHA
    ?? "",
).trim().toLowerCase();
const EXPECTED_BFF_SHA = String(
  process.env.PANTHEON_BFF_SHA
    ?? process.env.EXPECTED_BFF_SHA
    ?? process.env.PANTHEON_EXPECTED_BFF_SHA
    ?? "",
).trim().toLowerCase();
// `pantheon-dev` names the hosted environment; `tenant-dev` is the canonical
// data-plane tenant used by its lifecycle projector and short-lived proof JWTs.
const TENANT_ID = String(process.env.PANTHEON_TENANT_ID ?? "tenant-dev").trim();
const OPERATOR_TOKEN = roleTokenFromEnv("operator", [
  "PANTHEON_PERSONA_INTERACTION_OPERATOR_TOKEN",
  "PANTHEON_BFF_OPERATOR_A_TOKEN",
  "DEV_BFF_OPERATOR_A_TOKEN",
  "BFF_AUTH_TOKEN",
]);
const VIEWER_TOKEN = roleTokenFromEnv("viewer", [
  "PANTHEON_PERSONA_INTERACTION_VIEWER_TOKEN",
  "PANTHEON_BFF_VIEWER_TOKEN",
  "DEV_BFF_VIEWER_TOKEN",
]);
const DEV_LOGIN_OPERATOR_CLIENT_ID = String(
  process.env.DEV_LOGIN_OPERATOR_CLIENT_ID
    ?? process.env.DEV_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_ID
    ?? "pantheon-dev-operator-a-v1",
).trim();
const DEV_LOGIN_OPERATOR_CLIENT_SECRET = String(
  process.env.DEV_LOGIN_OPERATOR_CLIENT_SECRET
    ?? process.env.DEV_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_SECRET
    ?? "",
).trim();
const DEV_LOGIN_VIEWER_CLIENT_ID = String(
  process.env.DEV_LOGIN_VIEWER_CLIENT_ID
    ?? process.env.DEV_BFF_DEV_LOGIN_VIEWER_CLIENT_ID
    ?? "pantheon-dev-viewer-v1",
).trim();
const DEV_LOGIN_VIEWER_CLIENT_SECRET = String(
  process.env.DEV_LOGIN_VIEWER_CLIENT_SECRET
    ?? process.env.DEV_BFF_DEV_LOGIN_VIEWER_CLIENT_SECRET
    ?? "",
).trim();
const EVIDENCE_DIR = process.env.PANTHEON_AUDIT_OUT_DIR || "/tmp/tj-e2e-012-hosted-browser";
const DEV_FE_HOST = "app.dev.mvl-cap.tw";
const DEV_BFF_HOST = "api.dev.mvl-cap.tw";
const HOSTED_REQUESTED = Boolean(FE_BASE && BFF_BASE && EXPECTED_FE_SHA && EXPECTED_BFF_SHA);
const PAPER_SCENARIO_IDS = [
  "tj-scenario-1",
  "tj-scenario-2",
  "tj-scenario-3",
  "tj-scenario-4",
  "tj-scenario-5",
  "tj-scenario-6",
  "tj-scenario-7",
  "tj-scenario-8",
  "tj-scenario-9",
  "tj-scenario-11",
  "tj-scenario-12",
] as const;
const LIVE_SENSITIVE_FIELDS = [
  "account_id",
  "capital_account_id",
  "order_id",
  "client_order_id",
  "broker_order_id",
  "quantity",
  "price",
] as const;

type JsonRecord = Record<string, unknown>;
type NetworkRecord = { host: string; method: string; path: string; status: number };

function record(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function data(value: unknown): unknown {
  return record(value).data ?? value;
}

function items(value: unknown): JsonRecord[] {
  const envelope = record(data(value));
  const rows = envelope.items;
  return Array.isArray(rows)
    ? rows.filter((row): row is JsonRecord => Boolean(row) && typeof row === "object" && !Array.isArray(row))
    : [];
}

function bffHeaders(token: string): Record<string, string> {
  return {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
    "X-Tenant-Id": TENANT_ID,
  };
}

function rolesFromMe(me: JsonRecord): string[] {
  const roles = me.roles;
  return Array.isArray(roles)
    ? roles.filter((role): role is string => typeof role === "string").map((role) => role.toLowerCase())
    : [];
}

function identityId(value: unknown): string {
  const identity = record(value);
  return String(identity.operator_id ?? identity.operatorId ?? identity.id ?? "").trim();
}

async function assertDeploymentPair(request: APIRequestContext): Promise<{
  bffVersion: JsonRecord;
  deployment: JsonRecord;
}> {
  const feUrl = new URL(FE_BASE);
  const bffUrl = new URL(BFF_BASE);
  expect(feUrl.protocol).toBe("https:");
  expect(feUrl.hostname).toBe(DEV_FE_HOST);
  expect(bffUrl.protocol).toBe("https:");
  expect(bffUrl.hostname).toBe(DEV_BFF_HOST);
  expect(TENANT_ID).toBe("tenant-dev");
  expect(EXPECTED_FE_SHA).toMatch(/^[0-9a-f]{40}$/);
  expect(EXPECTED_BFF_SHA).toMatch(/^[0-9a-f]{40}$/);

  const deploymentResponse = await request.get(`${FE_BASE}/deployment.json?tj_e2e_012=${Date.now()}`);
  expect(deploymentResponse.ok(), `deployment.json returned ${deploymentResponse.status()}`).toBe(true);
  const deployment = record(await deploymentResponse.json());
  const buildMode = record(deployment.buildMode);
  expect(deployment.app).toBe("execute-plans");
  expect(deployment.environment).toBe("pantheon-dev-fe");
  expect(String(deployment.commit ?? "").toLowerCase()).toBe(EXPECTED_FE_SHA);
  expect(deployment.sourceBranch).toBe("dev");
  expect(String(deployment.bffCommit ?? "").toLowerCase()).toBe(EXPECTED_BFF_SHA);
  expect(buildMode.VITE_BFF_MODE).toBe("live");
  expect(buildMode.VITE_BFF_FALLBACK).toBe("strict");
  expect(buildMode.VITE_BFF_EMBEDDED_BEARER_TOKEN).toBe("false");
  expect(deployment.deploymentState).toBe("accepted");

  const versionResponse = await request.get(`${BFF_BASE}/bff/version`);
  expect(versionResponse.ok(), `/bff/version returned ${versionResponse.status()}`).toBe(true);
  const bffVersion = record(await versionResponse.json());
  const posture = record(bffVersion.config_posture);
  expect(bffVersion.source_commit_known, "BFF /bff/version source_commit_known must be true").toBe(true);
  expect(String(bffVersion.source_commit_sha ?? "").toLowerCase()).toBe(EXPECTED_BFF_SHA);
  expect(posture.auth_mode).toBe("strict");
  expect(posture.auth_stub).toBe(false);
  return { bffVersion, deployment };
}

async function assertStrictSession(
  request: APIRequestContext,
  token: string,
  expectedRole: "operator" | "viewer",
): Promise<{ operatorId: string; roles: string[] }> {
  const meResponse = await request.get(`${BFF_BASE}/bff/me`, { headers: bffHeaders(token) });
  expect(meResponse.ok(), `/bff/me returned ${meResponse.status()} for ${expectedRole}`).toBe(true);
  const me = record(data(await meResponse.json()));
  const roles = rolesFromMe(me);
  expect(roles).toContain(expectedRole);
  if (expectedRole === "viewer") {
    expect(roles).not.toContain("operator");
    expect(roles).not.toContain("admin");
  }
  const operatorId = String(me.operator_id ?? me.operatorId ?? "").trim();
  expect(operatorId).not.toBe("");
  const boundIds = [me.user, me.current_user, me.currentUser].map(identityId).filter(Boolean);
  expect(boundIds.length).toBeGreaterThan(0);
  expect(boundIds.every((value) => value === operatorId)).toBe(true);
  const session = record(me.session);
  expect(session.authenticated).toBe(true);
  expect(String(session.session_kind ?? session.sessionKind ?? "").toLowerCase()).toBe("bearer");
  const environment = record(me.environment);
  expect(environment.auth_mode).toBe("strict");
  expect(environment.deployment_stage).toBe("dev");
  return { operatorId, roles };
}

async function installHostedSession(
  page: Page,
  role: "operator" | "viewer",
): Promise<void> {
  const clientId = role === "operator"
    ? DEV_LOGIN_OPERATOR_CLIENT_ID
    : DEV_LOGIN_VIEWER_CLIENT_ID;
  const clientSecret = role === "operator"
    ? DEV_LOGIN_OPERATOR_CLIENT_SECRET
    : DEV_LOGIN_VIEWER_CLIENT_SECRET;
  expect(clientId, `${role} hosted dev-login client id is required`).not.toBe("");
  expect(clientSecret, `${role} hosted dev-login client secret is required`).not.toBe("");
  await installHostedDevLogin(page, {
    authPath: "/auth",
    clientId,
    clientSecret,
    feBaseUrl: FE_BASE,
    from: "/management/trade-journeys",
    tenantId: TENANT_ID,
  });
}

function observeBffResponses(page: Page): NetworkRecord[] {
  const records: NetworkRecord[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/bff/")) return;
    records.push({
      host: url.hostname,
      method: response.request().method(),
      path: url.pathname,
      status: response.status(),
    });
  });
  return records;
}

function assertReadOnlyBrowserTraffic(records: NetworkRecord[], requiredPaths: string[]): void {
  expect(records.length).toBeGreaterThan(0);
  for (const row of records) {
    expect(row.host, `${row.path} did not reach the paired hosted BFF`).toBe(DEV_BFF_HOST);
    expect(
      ["GET", "OPTIONS"].includes(row.method),
      `hosted browser emitted a BFF mutation at ${row.path}`,
    ).toBe(true);
    expect(row.status, `${row.path} returned ${row.status}`).toBeGreaterThanOrEqual(200);
    expect(row.status, `${row.path} returned ${row.status}`).toBeLessThan(400);
  }
  for (const path of requiredPaths) {
    expect(
      records.some((row) => row.path === path && row.method === "GET"),
      `browser never completed a GET ${path}`,
    ).toBe(true);
  }
}

function evidencePath(testInfo: TestInfo, suffix: string): string {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const project = testInfo.project.name.replace(/[^a-z0-9_.-]+/giu, "-");
  return `${EVIDENCE_DIR}/tj-e2e-012-${project}-${suffix}.json`;
}

async function writeEvidence(testInfo: TestInfo, suffix: string, payload: JsonRecord): Promise<void> {
  const path = evidencePath(testInfo, suffix);
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  await testInfo.attach(`tj-e2e-012-${suffix}`, { contentType: "application/json", path });
}

async function openJourneyList(
  page: Page,
  input: { environment: "paper" | "live"; query: string },
): Promise<{ response: JsonRecord; rows: JsonRecord[] }> {
  const listResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/bff/management/trade-journeys"
      && url.searchParams.get("tenant_id") === TENANT_ID
      && url.searchParams.get("environment") === input.environment
      && url.searchParams.get("q") === input.query
      && response.request().method() === "GET";
  });
  const params = new URLSearchParams({
    tenant_id: TENANT_ID,
    environment: input.environment,
    q: input.query,
  });
  await page.goto(`${FE_BASE}/management/trade-journeys?${params}`, {
    waitUntil: "domcontentloaded",
  });
  const response = await listResponse;
  expect(response.ok(), `${input.environment} journey list returned ${response.status()}`).toBe(true);
  const responseJson = record(await response.json());
  return { response: responseJson, rows: items(responseJson) };
}

test.describe("TJ-E2E-012 hosted Trade Journey browser proof", () => {
  test.skip(!HOSTED_REQUESTED, "requires exact hosted FE/BFF URLs and commit SHAs");

  test("renders the source scenarios, mismatch detail, and axe proof without interception @desktop-full", async ({
    page,
    request,
  }, testInfo) => {
    test.skip(!OPERATOR_TOKEN || !DEV_LOGIN_OPERATOR_CLIENT_SECRET, "requires operator and hosted dev-login credentials");
    test.setTimeout(180_000);
    const deployment = await assertDeploymentPair(request);
    await assertStrictSession(request, OPERATOR_TOKEN, "operator");
    await installHostedSession(page, "operator");
    const network = observeBffResponses(page);
    // The shared tenant contains thousands of genuine journeys. Restrict the
    // real server-composed list to the scenario namespace instead of assuming
    // fixture rows happen to occupy the first updated_at-desc page.
    const paper = await openJourneyList(page, { environment: "paper", query: "tj-scenario-" });
    const rowsById = new Map(paper.rows.map((row) => [String(row.journey_id ?? ""), row]));
    expect([...rowsById.keys()].sort()).toEqual(expect.arrayContaining([...PAPER_SCENARIO_IDS].sort()));
    expect(rowsById.get("tj-scenario-7")?.status).toBe("completed_with_variance");
    await expect(page.getByRole("heading", { name: /Trade Journeys|交易旅程/ })).toBeVisible();
    for (const scenarioId of PAPER_SCENARIO_IDS) {
      await expect(page.getByRole("link", { name: scenarioId, exact: true })).toBeVisible();
    }

    const detailPaths = [
      "/bff/management/trade-journeys/tj-scenario-7",
      "/bff/management/trade-journeys/tj-scenario-7/timeline",
      "/bff/management/trade-journeys/tj-scenario-7/evidence",
    ];
    const detailResponses = detailPaths.map((path) => page.waitForResponse((response) => (
      new URL(response.url()).pathname === path && response.request().method() === "GET"
    )));
    await page.getByRole("link", { name: "tj-scenario-7", exact: true }).click();
    const resolvedDetailResponses = await Promise.all(detailResponses);
    expect(resolvedDetailResponses.every((response) => response.ok())).toBe(true);
    await expect(page.getByRole("heading", { name: "tj-scenario-7" })).toBeVisible();
    await expect(page.locator("body")).toContainText("completed_with_variance");
    await expect(page.locator("body")).toContainText(/mismatch|variance|不符/i);

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const seriousOrCritical = axe.violations.filter((violation) => (
      violation.impact === "critical" || violation.impact === "serious"
    ));
    expect(seriousOrCritical).toEqual([]);
    assertReadOnlyBrowserTraffic(network, ["/bff/management/trade-journeys", ...detailPaths]);
    await writeEvidence(testInfo, "desktop", {
      axe: { seriousOrCritical: seriousOrCritical.length, totalViolations: axe.violations.length },
      deployment: deployment.deployment,
      expectedBffSha: EXPECTED_BFF_SHA,
      expectedFeSha: EXPECTED_FE_SHA,
      network,
      paperScenarioIds: [...rowsById.keys()].filter((id) => id.startsWith("tj-scenario-")).sort(),
      scenario7Status: rowsById.get("tj-scenario-7")?.status,
      tenantId: TENANT_ID,
    });
  });

  test("viewer receives a non-inferential live row and cannot see capital/order values @desktop-full", async ({
    page,
    request,
  }, testInfo) => {
    test.skip(!VIEWER_TOKEN || !DEV_LOGIN_VIEWER_CLIENT_SECRET, "requires viewer and hosted dev-login credentials");
    test.setTimeout(120_000);
    const deployment = await assertDeploymentPair(request);
    await assertStrictSession(request, VIEWER_TOKEN, "viewer");
    await installHostedSession(page, "viewer");
    const network = observeBffResponses(page);
    const live = await openJourneyList(page, { environment: "live", query: "tj-scenario-10" });
    const row = live.rows.find((item) => item.journey_id === "tj-scenario-10");
    expect(row, "live scenario 10 must be visible as a masked journey").toBeTruthy();
    expect(row?.live_capital_masked).toBe(true);
    for (const field of LIVE_SENSITIVE_FIELDS) {
      expect(
        [undefined, null, "", "***"].includes(row?.[field] as undefined | null | string),
        `${field} must be absent or masked for a viewer`,
      ).toBe(true);
    }
    await expect(page.getByRole("link", { name: "tj-scenario-10", exact: true })).toBeVisible();
    await expect(page.locator("body")).toContainText("***");
    assertReadOnlyBrowserTraffic(network, ["/bff/management/trade-journeys"]);
    await writeEvidence(testInfo, "viewer-live", {
      deployment: deployment.deployment,
      expectedBffSha: EXPECTED_BFF_SHA,
      expectedFeSha: EXPECTED_FE_SHA,
      maskedFields: [...LIVE_SENSITIVE_FIELDS],
      network,
      scenarioId: "tj-scenario-10",
      tenantId: TENANT_ID,
    });
  });

  test("mobile list and mismatch detail stay usable with direct hosted reads @mobile-basic", async ({
    page,
    request,
  }, testInfo) => {
    test.skip(!OPERATOR_TOKEN || !DEV_LOGIN_OPERATOR_CLIENT_SECRET, "requires operator and hosted dev-login credentials");
    test.setTimeout(120_000);
    const deployment = await assertDeploymentPair(request);
    await assertStrictSession(request, OPERATOR_TOKEN, "operator");
    await installHostedSession(page, "operator");
    const network = observeBffResponses(page);
    const paper = await openJourneyList(page, { environment: "paper", query: "tj-scenario-7" });
    expect(paper.rows.some((row) => row.journey_id === "tj-scenario-7")).toBe(true);
    await expect(page.getByRole("heading", { name: /Trade Journeys|交易旅程/ })).toBeVisible();
    const listDimensions = await page.evaluate(() => ({
      bodyWidth: document.body.scrollWidth,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(Number(listDimensions.bodyWidth)).toBeLessThanOrEqual(Number(listDimensions.viewportWidth) + 1);
    expect(Number(listDimensions.documentWidth)).toBeLessThanOrEqual(Number(listDimensions.viewportWidth) + 1);

    const detailResponse = page.waitForResponse((response) => (
      new URL(response.url()).pathname === "/bff/management/trade-journeys/tj-scenario-7"
      && response.request().method() === "GET"
    ));
    await page.getByRole("link", { name: "tj-scenario-7", exact: true }).click();
    expect((await detailResponse).ok()).toBe(true);
    await expect(page.getByRole("heading", { name: "tj-scenario-7" })).toBeVisible();
    await expect(page.locator("body")).toContainText("completed_with_variance");
    const detailDimensions = await page.evaluate(() => ({
      bodyWidth: document.body.scrollWidth,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(Number(detailDimensions.bodyWidth)).toBeLessThanOrEqual(Number(detailDimensions.viewportWidth) + 1);
    expect(Number(detailDimensions.documentWidth)).toBeLessThanOrEqual(Number(detailDimensions.viewportWidth) + 1);
    assertReadOnlyBrowserTraffic(network, [
      "/bff/management/trade-journeys",
      "/bff/management/trade-journeys/tj-scenario-7",
    ]);
    await writeEvidence(testInfo, "mobile", {
      deployment: deployment.deployment,
      detailDimensions,
      expectedBffSha: EXPECTED_BFF_SHA,
      expectedFeSha: EXPECTED_FE_SHA,
      listDimensions,
      network,
      scenarioId: "tj-scenario-7",
      tenantId: TENANT_ID,
    });
  });
});
