/**
 * AG-DYNUI-FULL-006 - hosted live Winner Branch gate.
 *
 * This spec exercises the deployed/live BFF contract through the real Agora UI.
 * It does not intercept, replace, or synthesize any Agora BFF response. Set
 * AG_DYNUI_FULL_006_HOSTED=1 with an explicit short-lived BFF auth token to run.
 */

import { expect, test, type APIRequestContext, type Page, type Request } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  assertAgoraWinnerRequiredNetwork,
  assertHostedWriteCandidatePreflight,
  devLoginSession,
  installHostedDevLogin,
  roleTokenFromEnv,
} from "./helpers/auth";

const FE_BASE_URL = (
  process.env.PANTHEON_FE_BASE_URL ||
  process.env.FRONTEND_BASE_URL ||
  process.env.PLAYWRIGHT_BASE_URL ||
  "https://app.dev.mvl-cap.tw"
).replace(/\/+$/, "");
const BFF_BASE_URL = (
  process.env.PANTHEON_BROWSER_BFF_BASE_URL ||
  process.env.PANTHEON_BFF_BASE_URL ||
  process.env.VITE_BFF_BASE_URL ||
  "https://api.dev.mvl-cap.tw"
).replace(/\/+$/, "");
const EXPECTED_FE_SHA = String(
  process.env.EXPECTED_FE_SHA ||
    process.env.PANTHEON_FE_SHA ||
    process.env.PANTHEON_FRONTEND_SHA ||
    "",
).trim().toLowerCase();
const EXPECTED_BFF_SHA = String(
  process.env.EXPECTED_BFF_SHA ||
    process.env.PANTHEON_BFF_SHA ||
    process.env.PANTHEON_EXPECTED_BFF_SHA ||
    "",
).trim().toLowerCase();
const DEV_LOGIN_CLIENT_ID = String(
  process.env.DEV_LOGIN_CLIENT_ID ||
    process.env.DEV_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_ID ||
    "pantheon-dev-operator-a-v1",
).trim();
const DEV_LOGIN_CLIENT_SECRET = String(
  process.env.DEV_LOGIN_CLIENT_SECRET ||
    process.env.DEV_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_SECRET ||
    "",
).trim();
const AUTH_TOKEN = roleTokenFromEnv("operator", [
  "PANTHEON_BFF_OPERATOR_A_TOKEN",
  "BFF_AUTH_TOKEN",
  "PANTHEON_BFF_SMOKE_BEARER_TOKEN",
]);
const HOSTED_REQUESTED =
  process.env.AG_DYNUI_FULL_006_HOSTED === "1" ||
  process.env.PANTHEON_HOSTED_E2E === "1";
const TENANT_ID = process.env.PANTHEON_BFF_TENANT_ID || process.env.PANTHEON_TENANT_ID || "tenant-dev";
const EVIDENCE_DIR = process.env.PANTHEON_AUDIT_OUT_DIR || "/tmp";

if (HOSTED_REQUESTED && !AUTH_TOKEN) {
  throw new Error(
    "AG-DYNUI-FULL-006 hosted acceptance requires an explicit short-lived BFF_AUTH_TOKEN",
  );
}
if (HOSTED_REQUESTED) {
  devLoginSession({
    env: {
      ...process.env,
      PANTHEON_BFF_BASE_URL: BFF_BASE_URL,
      PANTHEON_FE_BASE_URL: FE_BASE_URL,
    },
    goto: false,
    pageBaseUrl: FE_BASE_URL,
    token: AUTH_TOKEN,
  });
}

const REQUIRED_CARD_TYPES = ["user_strategy_description", "completeness_update", "readiness_gate"];
const COMMON_REQUIRED_BFF_PATHS = [
  "/bff/agora/workshops",
  "/cards",
  "/readiness",
  "/bff/agora/trading-room",
  "/layout",
  "/revision-proposals",
  "/versions",
  "/rollback",
];
const FORBIDDEN_EXECUTION_PATHS = [
  /\/bff\/orders?\b/i,
  /\/bff\/broker/i,
  /\/bff\/capital(?!-pool)/i,
  /\/bff\/runtime-binding/i,
  /\/bff\/management/i,
];
const FORBIDDEN_EXECUTION_TEXT = [
  /\bdirect order\b/i,
  /\bbroker\b/i,
  /\bcapital binding\b/i,
  /\bruntimebinding\b/i,
];

type JsonRecord = Record<string, unknown>;

type WinnerWorkspaceMode = "fresh_proposal" | "saved_workspace";

type ReadyWorkshop = {
  active_strategy_spec_registry_id: string;
  strategy_id: string;
  workshop_id: string;
};

type NetworkEvent = {
  auth: "absent" | "present";
  method: string;
  path: string;
  status?: number;
  url: string;
};

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    Accept: "application/json",
    Authorization: `Bearer ${AUTH_TOKEN}`,
    "X-Tenant-Id": TENANT_ID,
    "X-Request-Id": `ag-dynui-full-006-${randomUUID()}`,
    ...extra,
  };
}

function recordFrom(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function dataFrom(value: unknown): unknown {
  const root = recordFrom(value);
  return root.data ?? value;
}

function arrayData(value: unknown): JsonRecord[] {
  const data = dataFrom(value);
  if (Array.isArray(data)) return data.filter((item): item is JsonRecord => Boolean(item) && typeof item === "object");
  const record = recordFrom(data);
  for (const key of ["items", "cards", "workshops", "results"]) {
    const candidate = record[key];
    if (Array.isArray(candidate)) return candidate.filter((item): item is JsonRecord => Boolean(item) && typeof item === "object");
  }
  return [];
}

async function getJson(request: APIRequestContext, path: string): Promise<JsonRecord> {
  const res = await request.get(`${BFF_BASE_URL}${path}`, {
    headers: authHeaders(),
  });
  expect(res.ok(), `${path} returned ${res.status()}`).toBe(true);
  return (await res.json()) as JsonRecord;
}

async function assertWinnerWriteCandidatePreflight(request: APIRequestContext): Promise<void> {
  await assertHostedWriteCandidatePreflight({
    feBaseUrl: FE_BASE_URL,
    bffBaseUrl: BFF_BASE_URL,
    expectedFeSha: EXPECTED_FE_SHA,
    expectedBffSha: EXPECTED_BFF_SHA,
    tenantId: TENANT_ID,
    taskId: "AG-DYNUI-FULL-006",
    request,
  });
}

function sanitizedAuthActor(token: string): string {
  const parts = token.split(".");
  if (parts.length === 3) {
    try {
      const claims = recordFrom(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")));
      const sub = String(claims.sub ?? "").trim();
      if (sub) return sub;
    } catch {
      // fall back to generic role label
    }
  }
  return "operator";
}

async function discoverReadyWorkshop(request: APIRequestContext): Promise<{
  cards: JsonRecord[];
  readiness: JsonRecord;
  workshop: ReadyWorkshop;
  workspaceMode: WinnerWorkspaceMode;
}> {
  const workshopsBody = await getJson(request, "/bff/agora/workshops?limit=50");
  const workshops = arrayData(workshopsBody);
  const candidates = workshops.filter((item) =>
    typeof item.workshop_id === "string" &&
    typeof item.strategy_id === "string" &&
    typeof item.active_strategy_spec_registry_id === "string",
  );

  let savedFallback: {
    cards: JsonRecord[];
    readiness: JsonRecord;
    workshop: ReadyWorkshop;
    workspaceMode: WinnerWorkspaceMode;
  } | null = null;

  for (const candidate of candidates) {
    const workshopId = String(candidate.workshop_id);
    const strategyId = String(candidate.strategy_id);
    const strategyVersion = String(candidate.active_strategy_spec_registry_id);
    const readinessBody = await getJson(request, `/bff/agora/workshops/${encodeURIComponent(workshopId)}/readiness`);
    const readiness = recordFrom(dataFrom(readinessBody));
    if (readiness.highest_ready_gate !== "trading_room") continue;

    const cardsBody = await getJson(request, `/bff/agora/workshops/${encodeURIComponent(workshopId)}/cards`);
    const cards = arrayData(cardsBody);
    const cardTypes = new Set(cards.map((card) => String(card.card_type)));
    if (!REQUIRED_CARD_TYPES.every((type) => cardTypes.has(type))) continue;

    const workspaceRes = await request.get(
      `${BFF_BASE_URL}/bff/agora/strategies/${encodeURIComponent(strategyId)}/trading-room/workspace?strategy_version=${encodeURIComponent(strategyVersion)}`,
      { headers: authHeaders() },
    );
    expect(
      [200, 404],
      `workspace probe for ${strategyId} returned unexpected HTTP ${workspaceRes.status()}`,
    ).toContain(workspaceRes.status());

    const resolvedCandidate = {
      cards,
      readiness,
      workshop: {
        active_strategy_spec_registry_id: strategyVersion,
        strategy_id: strategyId,
        workshop_id: workshopId,
      },
    };
    if (workspaceRes.status() === 404) {
      return { ...resolvedCandidate, workspaceMode: "fresh_proposal" };
    }
    if (!savedFallback) {
      savedFallback = { ...resolvedCandidate, workspaceMode: "saved_workspace" };
    }
  }

  if (savedFallback) return savedFallback;

  throw new Error("No live workshop currently has trading_room readiness plus required cards.");
}

function collectNetwork(page: Page): {
  events: NetworkEvent[];
  flushNetworkHeaders: () => Promise<void>;
} {
  const events: NetworkEvent[] = [];
  const pendingHeaderReads: Promise<void>[] = [];
  page.on("request", (req: Request) => {
    const url = req.url();
    if (!url.includes("/bff/")) return;
    const parsed = new URL(url);
    const headers = req.headers();
    const event: NetworkEvent = {
      auth: headers.authorization || headers.cookie ? "present" : "absent",
      method: req.method(),
      path: parsed.pathname,
      url,
    };
    events.push(event);
    pendingHeaderReads.push(
      req.allHeaders()
        .then((all) => {
          if (all.authorization || all.cookie) {
            event.auth = "present";
          }
        })
        .catch(() => undefined),
    );
  });
  page.on("response", (res) => {
    const url = res.url();
    if (!url.includes("/bff/")) return;
    const parsed = new URL(url);
    const prior = [...events].reverse().find((event) => event.url === url && event.status === undefined);
    if (prior) prior.status = res.status();
    else {
      events.push({
        auth: "absent",
        method: res.request().method(),
        path: parsed.pathname,
        status: res.status(),
        url,
      });
    }
  });
  return {
    events,
    flushNetworkHeaders: async () => {
      await Promise.all(pendingHeaderReads);
    },
  };
}

async function firstWidgetId(page: Page): Promise<string> {
  const firstCell = page.locator('[data-testid^="workspace-grid-cell-"]').first();
  await expect(firstCell).toBeVisible({ timeout: 20_000 });
  const testId = await firstCell.getAttribute("data-testid");
  const widgetId = testId?.replace("workspace-grid-cell-", "");
  expect(widgetId, "first workspace widget id").toBeTruthy();
  return widgetId as string;
}

async function screenshot(page: Page, testInfo: { project: { name: string } }, name: string, paths: string[]): Promise<void> {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const viewport = testInfo.project.name.startsWith("mobile") ? "mobile" : "desktop";
  const path = `${EVIDENCE_DIR}/ag-dynui-full-006-${name}-${viewport}.png`;
  await page.screenshot({ path, fullPage: true });
  paths.push(path);
}

function assertNoExecutionLeakage(events: NetworkEvent[], bodyText: string): void {
  for (const event of events) {
    for (const pattern of FORBIDDEN_EXECUTION_PATHS) {
      expect(event.path, `execution-plane BFF path must not be called: ${event.url}`).not.toMatch(pattern);
    }
  }
  for (const pattern of FORBIDDEN_EXECUTION_TEXT) {
    expect(bodyText, `execution-plane copy must not leak: ${pattern}`).not.toMatch(pattern);
  }
}

function requiredBffPathsForMode(workspaceMode: WinnerWorkspaceMode): string[] {
  return [
    ...COMMON_REQUIRED_BFF_PATHS,
    workspaceMode === "fresh_proposal" ? "/trading-room/proposals" : "/trading-room/workspace",
  ];
}

function assertRequiredNetwork(events: NetworkEvent[], workspaceMode: WinnerWorkspaceMode): void {
  assertAgoraWinnerRequiredNetwork(events, {
    feBaseUrl: FE_BASE_URL,
    requiredPaths: requiredBffPathsForMode(workspaceMode),
    allowExpectedWorkspaceMiss: workspaceMode === "fresh_proposal",
  });
}

function parseDashboardVersion(text: string): number {
  const match = /(?:儀表板|Dashboard)\s+v(\d+)/iu.exec(text);
  expect(match, `unable to parse dashboard version from "${text}"`).not.toBeNull();
  return Number(match![1]);
}

test.describe("AG-DYNUI-FULL-006 hosted live Winner Branch gate", () => {
  test.skip(
    !HOSTED_REQUESTED,
    "Set AG_DYNUI_FULL_006_HOSTED=1 and an explicit short-lived BFF_AUTH_TOKEN.",
  );
  test.setTimeout(180_000);

  test("live readiness cards to Trading Room workspace, widget revision, version history, and rollback", async ({
    page,
    request,
  }, testInfo) => {
    const evidenceScreenshots: string[] = [];
    let decisionQueueObserved = false;
    const isMobileProject = testInfo.project.name.startsWith("mobile");

    await assertWinnerWriteCandidatePreflight(request);
    expect(DEV_LOGIN_CLIENT_SECRET, "hosted dev-login operator client secret is required").not.toBe("");
    const live = await discoverReadyWorkshop(request);

    await installHostedDevLogin(page, {
      authPath: "/agora/auth",
      clientId: DEV_LOGIN_CLIENT_ID,
      clientSecret: DEV_LOGIN_CLIENT_SECRET,
      feBaseUrl: FE_BASE_URL,
      tenantId: TENANT_ID,
    });
    await assertWinnerWriteCandidatePreflight(request);
    const { events, flushNetworkHeaders } = collectNetwork(page);

    await test.step("open the live ready workshop and use its Trading Room handoff", async () => {
      await page.goto(`${FE_BASE_URL}/agora/strategy-workshop/${encodeURIComponent(live.workshop.workshop_id)}`);
      await expect(page.getByTestId("strategy-workshop-page-session")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("workshop-readiness-summary")).toHaveText("Readiness: trading_room", { timeout: 20_000 });
      if (isMobileProject) {
        await page.getByRole("button", { name: "Next question & readiness" }).click();
      }
      await expect(page.getByTestId("readiness-gate-trading_room")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("readiness-gate-trading_room")).toHaveAttribute("data-readiness-state", "ready");
      const addButton = page.getByTestId("add-to-trading-room-btn");
      await expect(addButton).toBeEnabled({ timeout: 20_000 });
      await screenshot(page, testInfo, "01-live-ready-workshop", evidenceScreenshots);
      await addButton.click();
      await expect(page).toHaveURL(new RegExp(`/agora/trading-room/${live.workshop.strategy_id}`), { timeout: 20_000 });
    });

    let initialDashboardVersion = 1;
    await test.step(
      live.workspaceMode === "fresh_proposal"
        ? "generate and accept a live workspace proposal"
        : "restore the saved live Trading Room workspace",
      async () => {
        if (live.workspaceMode === "fresh_proposal") {
          await expect(page.getByTestId("workspace-proposal-preview")).toBeVisible({ timeout: 30_000 });
          await expect(page.getByTestId("workspace-proposal-personalization")).toBeVisible();
          await screenshot(page, testInfo, "02-live-workspace-proposal", evidenceScreenshots);
          await page.getByTestId("workspace-proposal-accept").click();
          await expect(page.getByTestId("trading-room-workspace-shell")).toBeVisible({ timeout: 30_000 });
          await expect(page.getByTestId("workspace-dashboard-version")).toHaveText(/(?:儀表板|Dashboard)\s+v1\b/i, { timeout: 20_000 });
          initialDashboardVersion = 1;
          await screenshot(page, testInfo, "03-live-workspace-accepted", evidenceScreenshots);
          return;
        }
        await expect(page.getByTestId("trading-room-workspace-shell")).toBeVisible({ timeout: 30_000 });
        const versionBadge = page.getByTestId("workspace-dashboard-version");
        await expect(versionBadge).toHaveText(/(?:儀表板|Dashboard)\s+v[1-9]\d*\b/i, { timeout: 20_000 });
        initialDashboardVersion = parseDashboardVersion(await versionBadge.innerText());
        await screenshot(page, testInfo, "03-live-workspace-restored", evidenceScreenshots);
      },
    );

    await test.step("show the live decision queue (entry/add/reduce/exit) inside the generated view", async () => {
      // V11 View A carries the Decision Queue widget; its four lanes are always visible together.
      const queue = page.getByTestId("decision-queue-widget");
      if ((await queue.count()) > 0) {
        await expect(queue.first()).toBeVisible({ timeout: 20_000 });
        for (const lane of ["entry", "add", "reduce", "exit"]) {
          await expect(page.getByTestId(`decision-queue-lane-${lane}`).first()).toBeVisible();
        }
        await expect(page.getByTestId("decision-queue-stream-mode").first()).toBeVisible();
        decisionQueueObserved = true;
      }
      await screenshot(page, testInfo, "03a-live-decision-queue", evidenceScreenshots);
    });

    const widgetId = await firstWidgetId(page);

    await test.step("header 交代僕人 asks the trader to pick a widget when none is selected", async () => {
      await page.getByTestId("workspace-header-ask-servant").click();
      await expect(page.getByTestId("workspace-error")).toHaveText("請先點選要交代僕人修改的元件，再按「交代僕人」。");
      await expect(page.getByTestId("workspace-widget-revision-drawer")).toBeHidden();
    });

    await test.step("edit the grid and save a new live dashboard version", async () => {
      await page.getByTestId("workspace-edit-mode-toggle").click();
      await expect(page.getByTestId("workspace-edit-mode-toggle")).toHaveText("完成調整");
      await screenshot(page, testInfo, "03b-live-edit-mode", evidenceScreenshots);
      await page.getByTestId(`workspace-widget-menu-${widgetId}`).click();
      await page.getByRole("button", { name: "複製 Widget" }).click();
      await expect(page.getByTestId("workspace-unsaved-bar")).toContainText("未儲存", { timeout: 10_000 });
      await screenshot(page, testInfo, "04-live-grid-unsaved", evidenceScreenshots);
      await page.getByTestId("workspace-save-layout").click();
      await expect(page.getByTestId("workspace-dashboard-version")).toHaveText(
        new RegExp(`(?:儀表板|Dashboard)\\s+v${initialDashboardVersion + 1}\\b`, "i"),
        { timeout: 30_000 },
      );
      await screenshot(page, testInfo, "05-live-grid-saved-v2", evidenceScreenshots);
    });

    await test.step("create a live widget revision and keep original plus modified copy", async () => {
      await page.getByTestId(`workspace-widget-${widgetId}`).click();
      await expect(page.getByTestId("workspace-widget-revision-drawer")).toBeVisible({ timeout: 20_000 });
      if (isMobileProject) {
        const drawerBox = await page.getByTestId("workspace-widget-revision-drawer").boundingBox();
        expect(drawerBox?.width).toBeCloseTo(page.viewportSize()?.width ?? 0, 0);
        await expect(page.getByTestId("trading-desk-main")).toHaveAttribute("inert", "");
      }
      await page.getByTestId("workspace-widget-revision-input").fill("改成表格並聚焦 readiness gate、dashboard version、evidence coverage");
      await page.getByTestId("workspace-widget-revision-submit").click();
      await expect(page.getByTestId("workspace-widget-before-after-diff")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("workspace-widget-revision-proposal")).toBeVisible({ timeout: 20_000 });
      await screenshot(page, testInfo, "06-live-widget-revision-preview", evidenceScreenshots);
      await page.getByTestId("workspace-widget-revision-keep-copy").click();
      await expect(page.getByTestId("workspace-widget-revision-drawer")).toBeHidden({ timeout: 30_000 });
      await expect(page.getByTestId("workspace-dashboard-version")).toHaveText(
        new RegExp(`(?:儀表板|Dashboard)\\s+v${initialDashboardVersion + 2}\\b`, "i"),
        { timeout: 30_000 },
      );
      await screenshot(page, testInfo, "07-live-widget-revision-v3", evidenceScreenshots);
    });

    await test.step("verify version history and roll back through the live BFF", async () => {
      await expect(page.getByTestId("workspace-version-history")).toBeVisible({ timeout: 20_000 });
      const rollbackButtons = page.locator('[data-testid^="workspace-rollback-"]');
      await expect.poll(() => rollbackButtons.count(), {
        message: "version history should expose multiple rollback rows",
        timeout: 20_000,
      }).toBeGreaterThan(1);
      const rollbackButton = page.locator('[data-testid^="workspace-rollback-"]:not(:disabled)').first();
      await expect(rollbackButton).toBeVisible({ timeout: 20_000 });
      await expect(rollbackButton).toHaveText("回滾到此版本");
      await screenshot(page, testInfo, "08-live-version-history", evidenceScreenshots);
      await rollbackButton.click();
      await expect.poll(
        async () => {
          const text = await page.getByTestId("workspace-dashboard-version").innerText();
          const match = /(?:儀表板|Dashboard)\s+v(\d+)/iu.exec(text);
          return match ? Number(match[1]) : 0;
        },
        {
          message: `rollback must advance dashboard version to >= ${initialDashboardVersion + 3}`,
          timeout: 30_000,
        },
      ).toBeGreaterThanOrEqual(initialDashboardVersion + 3);
      await screenshot(page, testInfo, "09-live-rollback-applied", evidenceScreenshots);
    });

    const bodyText = await page.locator("body").innerText();
    await flushNetworkHeaders();
    assertRequiredNetwork(events, live.workspaceMode);
    assertNoExecutionLeakage(events, bodyText);

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const viewport = testInfo.project.name.startsWith("mobile") ? "mobile" : "desktop";
    writeFileSync(
      `${EVIDENCE_DIR}/ag-dynui-full-006-live-summary-${viewport}.json`,
      JSON.stringify(
        {
          auth_actor: sanitizedAuthActor(AUTH_TOKEN),
          bff_base_url: BFF_BASE_URL,
          card_types: live.cards.map((card) => card.card_type),
          decision_queue_widget_observed: decisionQueueObserved,
          evidence_screenshots: evidenceScreenshots,
          fe_base_url: FE_BASE_URL,
          readiness_highest_gate: live.readiness.highest_ready_gate,
          request_paths: events.map((event) => ({ method: event.method, path: event.path, status: event.status })),
          strategy_id: live.workshop.strategy_id,
          strategy_version: live.workshop.active_strategy_spec_registry_id,
          task_id: "AG-DYNUI-FULL-006",
          tenant_id: TENANT_ID,
          workflow: [
            "live workshop readiness/cards",
            "Strategy Workshop Add to Trading Room handoff",
            ...(live.workspaceMode === "fresh_proposal"
              ? ["workspace proposal", "proposal accept"]
              : ["saved workspace restore"]),
            "decision queue lanes",
            "grid edit save",
            "widget revision keep-copy",
            "version history",
            "rollback",
          ],
          workspace_mode: live.workspaceMode,
          workshop_id: live.workshop.workshop_id,
        },
        null,
        2,
      ),
    );
  });
});
