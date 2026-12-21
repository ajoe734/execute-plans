/**
 * AG-UIPOL-011 - hosted narrow responsive parity gate.
 *
 * This spec uses the deployed frontend and live BFF without route interception.
 * It pins every capture to deployment.json before checking the four governed
 * viewports, the three Agora tabs, and the two task drawers available without
 * mutating a workspace.
 */

import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { blockHostedBffWrites, devLoginSession, installHostedDevLogin } from "./helpers/auth";

const FE_BASE_URL = (
  process.env.AG_UIPOL_011_FE_BASE_URL ||
  process.env.PANTHEON_FE_BASE_URL ||
  process.env.FRONTEND_BASE_URL ||
  ""
).replace(/\/+$/, "");
const BFF_BASE_URL = (
  process.env.AG_UIPOL_011_BFF_BASE_URL ||
  process.env.PANTHEON_BROWSER_BFF_BASE_URL ||
  process.env.PANTHEON_BFF_BASE_URL ||
  process.env.VITE_BFF_BASE_URL ||
  ""
).replace(/\/+$/, "");
const DEV_FE_HOST = "app.dev.mvl-cap.tw";
const DEV_BFF_HOST = "api.dev.mvl-cap.tw";
const EXPECTED_FE_SHA = String(
  process.env.AG_UIPOL_011_EXPECTED_FE_SHA ||
    process.env.EXPECTED_FE_SHA ||
    process.env.PANTHEON_FRONTEND_SHA ||
    "",
).trim().toLowerCase();
const EXPECTED_BFF_SHA = String(
  process.env.AG_UIPOL_011_EXPECTED_BFF_SHA ||
    process.env.EXPECTED_BFF_SHA ||
    process.env.PANTHEON_BFF_SHA ||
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
const AUTH_TOKEN =
  process.env.BFF_AUTH_TOKEN ||
  process.env.PANTHEON_BFF_SMOKE_BEARER_TOKEN ||
  "";
const TENANT_ID = process.env.PANTHEON_BFF_TENANT_ID || process.env.PANTHEON_TENANT_ID || "tenant-dev";
const EVIDENCE_DIR = process.env.PANTHEON_AUDIT_OUT_DIR || "/tmp/ag-uipol-011";
const HOSTED_REQUESTED = Boolean(FE_BASE_URL && EXPECTED_FE_SHA);

if (HOSTED_REQUESTED && !AUTH_TOKEN) {
  throw new Error(
    "AG-UIPOL-011 hosted responsive parity requires an explicit short-lived BFF_AUTH_TOKEN",
  );
}
if (HOSTED_REQUESTED) {
  devLoginSession({
    env: {
      ...process.env,
      PANTHEON_FE_BASE_URL: FE_BASE_URL,
    },
    goto: false,
    pageBaseUrl: FE_BASE_URL,
    token: AUTH_TOKEN,
  });
}

const VIEWPORTS = [
  { height: 844, name: "phone-390", width: 390 },
  { height: 1024, name: "tablet-768", width: 768 },
  { height: 900, name: "desktop-1280", width: 1280 },
  { height: 1440, name: "wide-2560", width: 2560 },
] as const;

type JsonRecord = Record<string, unknown>;

function recordFrom(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

async function waitForStableBoundingBox(page: Page, locator: ReturnType<Page["locator"]>): Promise<void> {
  let lastBox = await locator.boundingBox();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(50);
    const box = await locator.boundingBox();
    if (box && lastBox && box.x === lastBox.x && box.y === lastBox.y && box.width === lastBox.width && box.height === lastBox.height) {
      return;
    }
    lastBox = box;
  }
}

async function deploymentGate(page: Page): Promise<JsonRecord> {
  const feUrl = new URL(FE_BASE_URL);
  expect(feUrl.protocol).toBe("https:");
  expect(feUrl.hostname).toBe(DEV_FE_HOST);
  expect(TENANT_ID).toBe("tenant-dev");
  expect(EXPECTED_FE_SHA).toMatch(/^[0-9a-f]{40}$/u);

  const response = await page.request.get(`${FE_BASE_URL}/deployment.json?ag_uipol_011=${Date.now()}`);
  expect(response.ok(), "deployment.json must be readable").toBe(true);
  const deployment = recordFrom(await response.json());
  const buildMode = recordFrom(deployment.buildMode);

  expect(deployment.app).toBe("execute-plans");
  expect(deployment.environment).toBe("pantheon-dev-fe");
  expect(String(deployment.commit ?? "").toLowerCase()).toBe(EXPECTED_FE_SHA);
  expect(deployment.sourceBranch).toBe("dev");
  expect(buildMode.VITE_BFF_MODE).toBe("live");
  expect(buildMode.VITE_BFF_FALLBACK).toBe("strict");
  expect(buildMode.VITE_BFF_REAL_WRITES).toBe("false");
  expect(buildMode.VITE_BFF_ALLOW_DEV_STUB_WRITES).toBe("false");
  expect(buildMode.VITE_BFF_EMBEDDED_BEARER_TOKEN).toBe("false");

  if (BFF_BASE_URL) {
    const bffUrl = new URL(BFF_BASE_URL);
    expect(bffUrl.protocol).toBe("https:");
    expect(bffUrl.hostname).toBe(DEV_BFF_HOST);
    const versionResponse = await page.request.get(`${BFF_BASE_URL}/bff/version`);
    expect(versionResponse.ok(), "live BFF version must be readable").toBe(true);
    const version = recordFrom(await versionResponse.json());
    expect(version.source_commit_known, "BFF /bff/version source_commit_known must be true").toBe(true);
    const liveBffCommit = String(version.source_commit_sha ?? version.commit ?? "").toLowerCase();
    if (EXPECTED_BFF_SHA) {
      expect(EXPECTED_BFF_SHA).toMatch(/^[0-9a-f]{40}$/u);
      expect(liveBffCommit).toBe(EXPECTED_BFF_SHA);
    }
    expect(String(deployment.bffCommit ?? "").toLowerCase(), "manifest BFF identity must match the live BFF").toBe(liveBffCommit);
  }

  return deployment;
}

async function expectContainedShell(page: Page): Promise<JsonRecord> {
  const dimensions = await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('[data-testid="agora-standalone-shell"]');
    const main = document.querySelector<HTMLElement>('[data-testid="trading-desk-main"]');
    if (!shell || !main) throw new Error("Agora shell containment surfaces were not rendered");
    const shellRect = shell.getBoundingClientRect();
    return {
      bodyHeight: document.body.scrollHeight,
      bodyWidth: document.body.scrollWidth,
      documentWidth: document.documentElement.scrollWidth,
      mainOverflowX: getComputedStyle(main).overflowX,
      mainOverflowY: getComputedStyle(main).overflowY,
      shellBottom: shellRect.bottom,
      shellHeight: shellRect.height,
      shellOverflow: getComputedStyle(shell).overflow,
      shellTop: shellRect.top,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
    };
  });

  expect(Number(dimensions.bodyHeight)).toBeLessThanOrEqual(Number(dimensions.viewportHeight) + 1);
  expect(Number(dimensions.bodyWidth)).toBeLessThanOrEqual(Number(dimensions.viewportWidth) + 1);
  expect(Number(dimensions.documentWidth)).toBeLessThanOrEqual(Number(dimensions.viewportWidth) + 1);
  expect(Number(dimensions.shellHeight)).toBeLessThanOrEqual(Number(dimensions.viewportHeight) + 1);
  expect(Number(dimensions.shellTop)).toBeGreaterThanOrEqual(-1);
  expect(Number(dimensions.shellBottom)).toBeLessThanOrEqual(Number(dimensions.viewportHeight) + 1);
  expect(dimensions.shellOverflow).toBe("hidden");
  expect(dimensions.mainOverflowX).toBe("hidden");
  expect(dimensions.mainOverflowY).toBe("auto");
  return dimensions;
}

async function expectBoxInsideViewport(page: Page, locator: ReturnType<Page["locator"]>): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, "action must have a rendered bounding box").not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  if (!box || !viewport) return;
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
}

async function capture(page: Page, name: string): Promise<string> {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const path = `${EVIDENCE_DIR}/ag-uipol-011-${EXPECTED_FE_SHA.slice(0, 12)}-${name}.png`;
  await page.screenshot({ fullPage: true, path });
  return path;
}

async function openAndVerifyServant(page: Page, narrow: boolean): Promise<void> {
  const trigger = page.getByRole("button", { name: /servant drawer|交易僕人抽屜/i });
  await trigger.focus();
  await trigger.click();
  const drawer = page.getByTestId("trading-desk-servant-drawer");
  await expect(drawer).toBeVisible();

  if (narrow) {
    await expect(drawer).toHaveAttribute("role", "dialog");
    await waitForStableBoundingBox(page, drawer);
    const box = await drawer.boundingBox();
    expect(box?.width).toBeCloseTo(page.viewportSize()?.width ?? 0, 0);
    await expect(page.getByTestId("trading-desk-main").locator("..")).toHaveAttribute("inert", "");
    const close = drawer.getByRole("button", { name: /close|關閉/i }).first();
    await expect(close).toBeVisible();
    await expectBoxInsideViewport(page, close);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(trigger).toBeFocused();
  } else {
    await trigger.click();
    await expect(drawer).toBeHidden();
  }
}

async function openAndVerifyCandidate(page: Page): Promise<void> {
  const navigation = page.getByTestId("trading-room-navigation");
  const navigationToggle = page
    .getByTestId("trading-room-mobile-priority")
    .getByRole("button", { name: /Strategies|策略|Hide strategies|收起策略/i });
  await expect(navigationToggle).toBeVisible();
  await expectBoxInsideViewport(page, navigationToggle);

  const ensureNavigationExpanded = async () => {
    if ((await navigation.getAttribute("data-mobile-collapsed")) === "true") {
      await navigationToggle.click();
      await expect(navigation).toHaveAttribute("data-mobile-collapsed", "false");
    }
  };

  await ensureNavigationExpanded();
  const strategyButtons = page
    .getByTestId("strategy-lens-switcher")
    .locator('button[data-testid^="strategy-lens-"]');
  await expect(strategyButtons.first()).toBeVisible({ timeout: 30_000 });
  const strategyCount = await strategyButtons.count();
  expect(strategyCount, "non-empty trading room must render at least one strategy lens").toBeGreaterThan(0);

  const review = page.getByTestId("open-candidate-review");
  for (let i = 0; i < strategyCount; i++) {
    await ensureNavigationExpanded();
    await strategyButtons.nth(i).click();
    await expect(navigation).toHaveAttribute("data-mobile-collapsed", "true");
    await expect(page.getByTestId("candidate-pool-loading")).toBeHidden({ timeout: 30_000 });
    if (await review.isEnabled()) break;
  }

  await expect(review).toBeVisible();
  await expectBoxInsideViewport(page, review);

  if (await review.isEnabled()) {
    await review.focus();
    await expect(review).toBeFocused();
    await review.click();

    const drawer = page.locator(
      '[data-testid^="candidate-review-drawer-"]:not([data-testid="candidate-review-drawer-backdrop"]):not([data-testid="candidate-review-drawer-close"]):not([data-testid="candidate-review-drawer-loading"]):not([data-testid="candidate-review-drawer-error"]):not([data-testid="candidate-review-drawer-empty"])',
    );
    const backdrop = page.getByTestId("candidate-review-drawer-backdrop");
    await expect(backdrop).toBeVisible();
    await expect(drawer).toBeVisible();
    await waitForStableBoundingBox(page, drawer);
    await expectBoxInsideViewport(page, drawer);

    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    const box = await drawer.boundingBox();
    expect(box, "candidate review drawer must have a rendered bounding box").not.toBeNull();
    if (box && viewport) {
      const expectedWidth = Math.min(720, viewport.width * 0.95);
      expect(box.width).toBeGreaterThan(0);
      expect(box.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(Math.abs(box.width - expectedWidth)).toBeLessThanOrEqual(2);
      expect(Math.abs(box.height - viewport.height)).toBeLessThanOrEqual(2);
    }

    const drawerOverflow = await page.evaluate(() => ({
      bodyWidth: document.body.scrollWidth,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(drawerOverflow.bodyWidth).toBeLessThanOrEqual(drawerOverflow.viewportWidth + 1);
    expect(drawerOverflow.documentWidth).toBeLessThanOrEqual(drawerOverflow.viewportWidth + 1);

    const close = drawer.getByTestId("candidate-review-drawer-close");
    await expect(close).toBeVisible();
    await expectBoxInsideViewport(page, close);
    await close.focus();
    await expect(close).toBeFocused();
    await close.click();
    await expect(drawer).toBeHidden();
    await expect(backdrop).toBeHidden();
    await review.focus();
    await expect(review).toBeFocused();
  } else {
    await expect(review).toBeDisabled();
    await expect(page.getByTestId("candidate-pool-unavailable")).toBeVisible();
  }
}

test.describe("AG-UIPOL-011 hosted responsive parity", () => {
  test.skip(
    !HOSTED_REQUESTED,
    "Set AG_UIPOL_011_FE_BASE_URL/PANTHEON_FE_BASE_URL and AG_UIPOL_011_EXPECTED_FE_SHA.",
  );
  test.setTimeout(180_000);

  for (const viewport of VIEWPORTS) {
    test(`contains all Agora tasks at ${viewport.name}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ height: viewport.height, width: viewport.width });
      const deployment = await deploymentGate(page);
      expect(DEV_LOGIN_CLIENT_SECRET, "hosted dev-login operator client secret is required").not.toBe("");
      // Installed before login: the post-login redirect can already open a
      // Trading Room that has no saved workspace and would POST a proposal.
      const blockedWrites = await blockHostedBffWrites(page);
      await installHostedDevLogin(page, {
        authPath: "/agora/auth",
        clientId: DEV_LOGIN_CLIENT_ID,
        clientSecret: DEV_LOGIN_CLIENT_SECRET,
        feBaseUrl: FE_BASE_URL,
        tenantId: TENANT_ID,
      });
      const narrow = viewport.width < 900;
      const captures: string[] = [];
      const budgets: Record<string, JsonRecord> = {};

      await test.step("Trading Room prioritizes the current task and contains drawers", async () => {
        await page.goto(`${FE_BASE_URL}/agora/trading-room`);
        await expect(page.getByTestId("trading-room-page")).toBeVisible({ timeout: 60_000 });
        const hasWorkshopEmpty = await page.getByTestId("trading-room-workshop-empty-entry").isVisible();
        if (hasWorkshopEmpty) {
          await expect(page.getByTestId("trading-room-open-workshop")).toBeVisible();
        } else if (narrow) {
          await expect(page.getByTestId("trading-room-mobile-priority")).toBeVisible();
          await expect(page.getByTestId("trading-room-navigation")).toHaveAttribute("data-mobile-collapsed", "true");
        }
        budgets.tradingRoom = await expectContainedShell(page);
        // Holdings are the position_action_queue workspace widget (no fixed rail):
        // when a workspace grid is shown it must stay reachable at every width.
        // Read-only: never presses paper-book-ensure.
        await expect(page.getByTestId("trading-room-position-surface")).toHaveCount(0);
        const paneSelector = page.getByTestId("trading-room-workspace-pane-selector");
        if (narrow && (await paneSelector.isVisible())) {
          // Below 900px the strategy workspace is a pane; holdings live in its grid.
          await paneSelector.getByRole("button", { name: /Workspace|工作區/ }).click();
        }
        const holdingsWidget = page.getByTestId("position-action-queue-widget");
        if ((await holdingsWidget.count()) > 0) {
          await holdingsWidget.first().scrollIntoViewIfNeeded();
          await expect(holdingsWidget.first()).toBeVisible();
          await expect(page.getByTestId("paper-book-no-order-action").first()).toBeVisible();
        }
        await openAndVerifyServant(page, narrow);
        if (narrow && !hasWorkshopEmpty) await openAndVerifyCandidate(page);
        captures.push(await capture(page, `${viewport.name}-trading-room`));
      });

      await test.step("Strategy Workshop exposes conversation, next question, and readiness without a three-column squeeze", async () => {
        await page.goto(`${FE_BASE_URL}/agora/strategy-workshop`);
        const workshopSurface = page.locator(
          '[data-testid="strategy-workshop-page-session"], [data-testid="strategy-workshop-page-list"]',
        );
        await expect(workshopSurface.first()).toBeVisible({ timeout: 60_000 });
        const isSessionView = await page.getByTestId("strategy-workshop-page-session").isVisible();
        if (isSessionView) {
          await expect(page.getByTestId("workshop-conversation-pane")).toBeVisible();
          await expect(page.getByTestId("servant-composer")).toBeVisible();
          if (narrow) {
            await expect(page.getByTestId("workshop-mobile-priority")).toBeVisible();
            await page.getByRole("button", { name: /Next question & readiness|下一題與完整度/ }).click();
            await expect(page.getByTestId("completeness-rail")).toBeVisible();
            await page.getByRole("button", { name: /Conversation|對話/ }).click();
            await expect(page.getByTestId("workshop-conversation-pane")).toBeVisible();
          } else {
            await expect(page.getByTestId("completeness-rail")).toBeVisible();
          }
        } else {
          await expect(page.getByTestId("workshop-list-header")).toBeVisible();
        }
        budgets.workshop = await expectContainedShell(page);
        captures.push(await capture(page, `${viewport.name}-strategy-workshop`));
      });

      await test.step("Performance foregrounds the decision and keeps outcome/list reachable", async () => {
        await page.goto(`${FE_BASE_URL}/agora/strategy-performance`);
        await expect(page.getByTestId("strategy-performance-page")).toBeVisible({ timeout: 60_000 });
        const hasPerfEmpty = await page.getByTestId("strategy-performance-workshop-empty").isVisible();
        if (hasPerfEmpty) {
          await expect(page.getByTestId("strategy-performance-open-workshop")).toBeVisible();
        } else if (narrow) {
          await expect(page.getByTestId("performance-mobile-priority")).toBeVisible();
          await expect(page.getByTestId("performance-decision-pane")).toBeVisible();
          await page.getByRole("button", { name: /Selected outcome|所選結果/ }).click();
          await expect(page.getByTestId("performance-outcome-pane")).toBeVisible();
          await page.getByRole("button", { name: /Strategies|策略/ }).click();
          await expect(page.getByTestId("performance-strategy-pane")).toBeVisible();
          await page.getByRole("button", { name: /Decisions|決策/ }).click();
        }
        budgets.performance = await expectContainedShell(page);
        captures.push(await capture(page, `${viewport.name}-strategy-performance`));
      });

      mkdirSync(EVIDENCE_DIR, { recursive: true });
      const readbackPath = `${EVIDENCE_DIR}/ag-uipol-011-${EXPECTED_FE_SHA.slice(0, 12)}-${viewport.name}.json`;
      writeFileSync(
        readbackPath,
        JSON.stringify({ blockedWrites, budgets, captures, deployment, expectedFeSha: EXPECTED_FE_SHA, viewport }, null, 2),
      );
      await testInfo.attach(`ag-uipol-011-${viewport.name}-readback`, {
        contentType: "application/json",
        path: readbackPath,
      });
      for (const path of captures) {
        await testInfo.attach(path.split("/").pop() ?? "responsive-capture", { contentType: "image/png", path });
      }
    });
  }
});
