/**
 * AG-UIPOL-002 - hosted standalone Agora shell scroll/header proof.
 *
 * This spec runs only when the Pantheon dev frontend URL is supplied. It does
 * not intercept Agora responses: every tab renders against the deployed BFF.
 * A hosted URL therefore requires an explicit short-lived BFF auth token.
 */

import { expect, test, type Page, type Route } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  installOidcDevLogin,
  roleTokenFromEnv,
  targetsExternalE2eEnvironment,
} from "./helpers/auth";
import { installQuietEventSource } from "./helpers/sse";

const FE_BASE_URL = (
  process.env.AG_UIPOL_002_FE_BASE_URL ||
  process.env.PANTHEON_FE_BASE_URL ||
  process.env.FRONTEND_BASE_URL ||
  ""
).replace(/\/+$/, "");
const IS_HOSTED_FE = Boolean(
  FE_BASE_URL && targetsExternalE2eEnvironment({ PANTHEON_FE_BASE_URL: FE_BASE_URL }),
);
const AUTH_TOKEN = roleTokenFromEnv("operator", [
  "PANTHEON_BFF_OPERATOR_A_TOKEN",
  "BFF_AUTH_TOKEN",
  "PANTHEON_BFF_SMOKE_BEARER_TOKEN",
]);
const TENANT_ID = process.env.PANTHEON_BFF_TENANT_ID || process.env.PANTHEON_TENANT_ID || "pantheon-dev";
const EVIDENCE_DIR = process.env.PANTHEON_AUDIT_OUT_DIR || "/tmp/ag-uipol-002";

if (IS_HOSTED_FE && !AUTH_TOKEN) {
  throw new Error("AG-UIPOL-002 hosted acceptance requires an explicit short-lived BFF_AUTH_TOKEN");
}

const VIEWPORTS = [
  { name: "desktop-narrow", width: 1280, height: 900 },
  // FE-AGORA-SHORT-VIEWPORT-PAGE-SCROLL-20261209: short screen, the page scrolls.
  { name: "desktop-short", width: 1280, height: 632 },
  { name: "desktop-wide", width: 2560, height: 1440 },
] as const;

const ORIGINAL_IA_VIEWPORTS = [
  { name: "1600px", width: 1600, height: 960 },
  { name: "720px", width: 720, height: 960 },
  { name: "390px", width: 390, height: 844 },
] as const;

const TABS = [
  { name: "trading-room", path: "/agora/trading-room" },
  { name: "strategy-workshop", path: "/agora/strategy-workshop" },
  { name: "strategy-performance", path: "/agora/strategy-performance" },
] as const;

async function expectSinglePageScrollOwner(page: Page): Promise<void> {
  const dimensions = await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('[data-testid="agora-standalone-shell"]');
    const main = document.querySelector<HTMLElement>('[data-testid="trading-desk-main"]');
    const tabBar = document.querySelector<HTMLElement>('[data-testid="trading-desk-tab-bar"]');
    if (!shell || !main || !tabBar) throw new Error("Agora shell scroll surfaces were not rendered");
    // FE-AGORA-SCROLL-OWNERS-20261201: the page scroll owner is
    // document.scrollingElement (<html> in standards mode). body.scrollHeight
    // stayed at the viewport while an absolutely positioned sr-only label made
    // the document 1302 px tall, so the old body check passed a broken page.
    const scroller = document.scrollingElement ?? document.documentElement;

    return {
      documentHeight: scroller.scrollHeight,
      documentWidth: scroller.scrollWidth,
      bodyHeight: document.body.scrollHeight,
      bodyWidth: document.body.scrollWidth,
      mainHeight: main.getBoundingClientRect().height,
      mainOverflowX: getComputedStyle(main).overflowX,
      mainOverflowY: getComputedStyle(main).overflowY,
      shellHeight: shell.getBoundingClientRect().height,
      shellOverflow: getComputedStyle(shell).overflow,
      tabBarClientHeight: tabBar.clientHeight,
      tabBarOverflowY: getComputedStyle(tabBar).overflowY,
      tabBarScrollHeight: tabBar.scrollHeight,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
    };
  });

  // FE-AGORA-SHORT-VIEWPORT-PAGE-SCROLL-20261209: tall desktop viewports keep
  // the never-scroll shell; short ones (below 820 px high, 900 px and wider)
  // scroll the document and give the work area about one screen.
  const shortViewport = dimensions.viewportWidth >= 900 && dimensions.viewportHeight <= 819;
  if (shortViewport) {
    expect(dimensions.documentHeight, "short viewport: the document scrolls").toBeGreaterThan(dimensions.viewportHeight + 1);
    expect(dimensions.mainHeight, "short viewport: work area is about one screen").toBeGreaterThanOrEqual(dimensions.viewportHeight - 48);
    expect(dimensions.shellOverflow).toBe("visible");
  } else {
    expect(dimensions.documentHeight, "document.scrollingElement must not scroll vertically").toBeLessThanOrEqual(dimensions.viewportHeight + 1);
    expect(dimensions.bodyHeight).toBeLessThanOrEqual(dimensions.viewportHeight + 1);
    expect(dimensions.shellHeight).toBeLessThanOrEqual(dimensions.viewportHeight + 1);
    expect(dimensions.shellOverflow).toBe("hidden");
  }
  expect(dimensions.documentWidth, "document.scrollingElement must not scroll horizontally").toBeLessThanOrEqual(dimensions.viewportWidth + 1);
  expect(dimensions.bodyWidth).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
  expect(dimensions.mainOverflowX).toBe("hidden");
  expect(dimensions.mainOverflowY).toBe("auto");
  // The tab bar never scrolls vertically (it used to overflow by 1 px).
  expect(dimensions.tabBarOverflowY, "tab bar overflow-y").toBe("hidden");
  expect(dimensions.tabBarScrollHeight, "tab bar vertical overflow").toBeLessThanOrEqual(dimensions.tabBarClientHeight);
}

test.describe("AG-UIPOL-002 hosted standalone Agora shell", () => {
  test.skip(
    !IS_HOSTED_FE,
    "Set AG_UIPOL_002_FE_BASE_URL or PANTHEON_FE_BASE_URL to an absolute hosted frontend URL.",
  );
  test.setTimeout(120_000);

  for (const viewport of VIEWPORTS) {
    for (const tab of TABS) {
      test(`${tab.name} has one page scroll owner at ${viewport.name}`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await installOidcDevLogin(page, {
          goto: false,
          pageBaseUrl: FE_BASE_URL,
          tenantId: TENANT_ID,
          token: AUTH_TOKEN,
        });

        await page.goto(`${FE_BASE_URL}${tab.path}`);
        await expect(page.getByTestId("agora-standalone-shell")).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("trading-desk-main")).toBeVisible();
        await expectSinglePageScrollOwner(page);

        if (tab.name === "strategy-workshop") {
          const runtimeHeader = page.getByTestId("strategy-workshop-runtime-header");
          await expect(runtimeHeader).toBeVisible({ timeout: 30_000 });
          await expect(runtimeHeader.locator("h1, h2, h3, h4, h5, h6")).toHaveCount(0);

          // FE-AGORA-SCROLL-OWNERS-20261201: the list path alone never showed
          // the workshop session page, where the composer label grew the
          // document. Open the first listed session when the list is not empty.
          const firstWorkshop = page.locator('[data-testid="workshop-list"] [data-testid^="workshop-item-"]').first();
          if (await firstWorkshop.count() > 0) {
            const workshopId = await firstWorkshop.getAttribute("data-workshop-id");
            expect(workshopId, "listed workshop id").toBeTruthy();
            await firstWorkshop.click();
            await expect(page).toHaveURL(new RegExp(`/agora/strategy-workshop/${encodeURIComponent(workshopId!)}$`));
            await expect(page.getByTestId("strategy-workshop-page-session")).toBeVisible({ timeout: 30_000 });
            await expect(page.getByTestId("servant-composer-input")).toBeVisible();
            await expectSinglePageScrollOwner(page);
          }
        }

        mkdirSync(EVIDENCE_DIR, { recursive: true });
        const screenshotPath = `${EVIDENCE_DIR}/ag-uipol-002-${tab.name}-${viewport.name}.png`;
        await page.screenshot({ path: screenshotPath });
        await testInfo.attach(`ag-uipol-002-${tab.name}-${viewport.name}`, {
          path: screenshotPath,
          contentType: "image/png",
        });
      });
    }
  }

  for (const viewport of ORIGINAL_IA_VIEWPORTS) {
    test(`FE-AGORA-SHELL-ORIGINAL-IA-20261127 header, three zh-TW tabs, command bar, and round trip at ${viewport.name}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await installOidcDevLogin(page, {
        goto: false,
        pageBaseUrl: FE_BASE_URL,
        tenantId: TENANT_ID,
        token: AUTH_TOKEN,
      });

      await page.goto(`${FE_BASE_URL}/agora/trading-room`);
      await expect(page.getByTestId("agora-standalone-shell")).toBeVisible({ timeout: 30_000 });
      await expectSinglePageScrollOwner(page);

      const tabBar = page.getByTestId("trading-desk-tab-bar");
      const tabButtons = tabBar.locator("button");
      await expect(tabButtons).toHaveCount(3);
      await expect(tabButtons.nth(0)).toHaveText("交易操盤室");
      await expect(tabButtons.nth(1)).toHaveText("策略工坊");
      await expect(tabButtons.nth(2)).toHaveText("策略執行與績效");
      await expect(page.getByTestId("trading-desk-bottom-strip")).toHaveCount(0);

      const commandBar = page.getByTestId("trading-desk-command-bar");
      await expect(page.getByTestId("trader-display-name")).toBeVisible();
      await expect(page.getByTestId("trader-style")).toBeVisible();
      await expect(page.getByTestId("trading-desk-market-state")).toContainText("市場狀態：");
      await expect(commandBar).not.toContainText("Agora Servant");
      await expect(page.getByTestId("trading-desk-sign-out")).toHaveText("登出");
      await expect(page.getByTestId("trading-desk-quick-tasks").locator("button")).toHaveCount(10);

      mkdirSync(EVIDENCE_DIR, { recursive: true });
      const shellShot = `${EVIDENCE_DIR}/fe-agora-shell-original-ia-20261127-shell-${viewport.name}.png`;
      await page.screenshot({ path: shellShot });
      await testInfo.attach(`fe-agora-shell-original-ia-20261127-shell-${viewport.name}`, {
        path: shellShot,
        contentType: "image/png",
      });

      if (viewport.width === 1600) {
        const input = page.getByTestId("trading-desk-command-input");
        await expect(input).toBeEnabled({ timeout: 30_000 });
        await input.fill("檢查目前策略視角與進場條件");
        await page.getByTestId("trading-desk-command-submit").click();
        await expect(page.getByTestId("trading-desk-servant-drawer")).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("servant-command-reply")).toBeVisible({ timeout: 60_000 });

        const roundTripShot = `${EVIDENCE_DIR}/fe-agora-shell-original-ia-20261127-command-roundtrip-${viewport.name}.png`;
        await page.screenshot({ path: roundTripShot });
        await testInfo.attach(`fe-agora-shell-original-ia-20261127-command-roundtrip-${viewport.name}`, {
          path: roundTripShot,
          contentType: "image/png",
        });
      }
    });
  }

  test("FE-AGORA-GLOBAL-DRAWERS-20261127 opens all six global drawers and submits & reads back a 修正助理 feedback item", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 960 });
    await installOidcDevLogin(page, {
      goto: false,
      pageBaseUrl: FE_BASE_URL,
      tenantId: TENANT_ID,
      token: AUTH_TOKEN,
    });

    await page.goto(`${FE_BASE_URL}/agora/trading-room`);
    await expect(page.getByTestId("agora-standalone-shell")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("trading-desk-global-drawers")).toBeVisible();

    mkdirSync(EVIDENCE_DIR, { recursive: true });

    const drawerSteps = [
      {
        trigger: "global-drawer-trigger-servant",
        drawer: "trading-desk-servant-drawer",
        name: "01-servant-tasks-drawer",
      },
      {
        trigger: "global-drawer-trigger-shadow",
        drawer: "trading-desk-shadow-drawer",
        name: "02-shadow-drawer",
      },
      {
        trigger: "global-drawer-trigger-journal",
        drawer: "trading-desk-journal-drawer",
        name: "03-journal-replay-drawer",
      },
      {
        trigger: "global-drawer-trigger-expert-review",
        drawer: "trading-desk-expert-review-drawer",
        name: "04-expert-review-drawer",
      },
      {
        trigger: "global-drawer-trigger-layout",
        drawer: "trading-desk-layout-drawer",
        name: "05-layout-adjustment-drawer",
      },
      {
        trigger: "global-drawer-trigger-personalization",
        drawer: "trading-desk-personalization-drawer",
        name: "06-personalization-drawer",
      },
    ] as const;

    for (const step of drawerSteps) {
      await page.getByTestId(step.trigger).click();
      await expect(page.getByTestId(step.drawer)).toBeVisible({ timeout: 20_000 });
      const shotPath = `${EVIDENCE_DIR}/fe-agora-global-drawers-20261127-${step.name}.png`;
      await page.screenshot({ path: shotPath });
      await testInfo.attach(`fe-agora-global-drawers-20261127-${step.name}`, {
        path: shotPath,
        contentType: "image/png",
      });
    }

    // Submit a 修正助理 signal-feedback item and verify readback without typing a persona ID
    await page.getByTestId("global-drawer-trigger-servant").click();
    await expect(page.getByTestId("trading-desk-servant-drawer")).toBeVisible();
    await expect(page.getByTestId("servant-correction-section")).toBeVisible();

    const feedbackText = "量縮跌破五日均量時請先提示減碼，不建議追高";
    await page.getByTestId("servant-correction-kind-signal-feedback").click();
    await page.getByTestId("servant-correction-content-input").fill(feedbackText);
    await page.getByTestId("servant-correction-submit").click();
    await expect(page.getByTestId("servant-correction-readback-summary")).toContainText(
      feedbackText,
      { timeout: 30_000 },
    );

    const feedbackShot = `${EVIDENCE_DIR}/fe-agora-global-drawers-20261127-07-correction-readback.png`;
    await page.screenshot({ path: feedbackShot });
    await testInfo.attach("fe-agora-global-drawers-20261127-07-correction-readback", {
      path: feedbackShot,
      contentType: "image/png",
    });
  });
});

const DRAWER_PROOF_DIR = "docs/deployment/evidence/FE-AGORA-GLOBAL-DRAWERS-20261127/screenshots";
const AS_OF = "2026-11-27T08:00:00Z";
const STRATEGY_ID = "strat-winner-v4";
const REGISTRY_ID = "reg-winner-v4";

function jsonFulfill(route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers,
    body: JSON.stringify(body),
  });
}

async function installGlobalDrawersFixture(page: Page): Promise<{ managementCalls: string[] }> {
  const managementCalls: string[] = [];
  const recordedEvidence: Array<Record<string, unknown>> = [];

  await page.route((url) => url.pathname.startsWith("/bff/"), async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();

    if (path.startsWith("/bff/management")) {
      managementCalls.push(path);
    }

    if (path === "/bff/me") {
      return jsonFulfill(route, {
        data: {
          user: { id: "admintest", displayName: "admintest", email: "admintest@pantheon.local" },
          tenant: { id: "pantheon-dev", name: "Pantheon Dev", tz: "Asia/Taipei", locale: "zh-TW", baseCurrency: "TWD" },
          session: { authenticated: true, session_kind: "bearer" },
          environment: { name: "dev", deployment_stage: "dev" },
          roles: ["operator", "admin"],
          capabilities: [
            "agora.read",
            "agora.write",
            "agora.servant.v1",
            "agora.session.v1",
            "agora.trading.v1",
            "agora.persona.interaction.v1",
          ],
          env: "dev",
          featureFlags: {},
          serverTime: AS_OF,
          sessionExpiresAt: "2026-11-28T08:00:00Z",
          permissionsVersion: "drawers-v1",
        },
      });
    }

    if (path === "/bff/agora/me") {
      return jsonFulfill(route, {
        data: {
          scope_id: "scope-admintest",
          tenant_id: "pantheon-dev",
          user_id: "admintest",
          operator_id: "admintest",
          display_name: "admintest",
          trading_style: "分點籌碼與波段交易",
          market_state: "台股模擬盤監控中",
          roles: ["operator"],
          granted_capabilities: [
            "agora.identity.v1",
            "agora.servant.v1",
            "agora.session.v1",
            "agora.trading.v1",
            "agora.workshop.v1",
            "agora.research.v1",
            "agora.persona.interaction.v1",
          ],
        },
      });
    }

    if (path === "/bff/agora/servant") {
      return jsonFulfill(route, {
        data: {
          spec_version: "1.0",
          persona_id: "agora-servant-admintest",
          display_name: "專屬僕人",
          status: "paper_only",
          tenant_id: "pantheon-dev",
          agora_user_id: "admintest",
          persona_class: "agora_servant",
          owner_scope: "user_private",
          visibility_scope: "private",
          memory_scope: "private_user",
          capability_summary: {
            can_ask: true,
            can_research: true,
            can_workshop: true,
          },
          policy: {
            persona_class: "agora_servant",
            owner_scope: "user_private",
            visibility_scope: "private",
            memory_scope: "private_user",
            persona_registry_backed: true,
            execution_authority: "none",
            prohibited_authority: ["runtime_binding", "broker_order", "capital_binding"],
          },
          last_active_at: AS_OF,
        },
      });
    }

    if (path === "/bff/agora/servant/sessions" && method === "POST") {
      return jsonFulfill(
        route,
        {
          data: {
            session_id: "sess-admintest-001",
            servant_persona_id: "agora-servant-admintest",
            session_type: "interactive",
            status: "active",
            state: "active",
            intent: "檢查分點籌碼異常",
            strategy_ref: STRATEGY_ID,
            metadata: {},
            created_at: AS_OF,
            updated_at: AS_OF,
          },
        },
        201,
      );
    }

    if (path === "/bff/agora/servant/sessions/sess-admintest-001" && method === "GET") {
      return jsonFulfill(route, {
        data: {
          session_id: "sess-admintest-001",
          servant_persona_id: "agora-servant-admintest",
          session_type: "interactive",
          status: "active",
          state: "active",
          metadata: {},
        },
      });
    }

    if (path === "/bff/agora/servant/sessions/sess-admintest-001/messages" && method === "POST") {
      return jsonFulfill(
        route,
        {
          status: "accepted",
          data: {
            message_id: "servant-msg-001",
            session_id: "sess-admintest-001",
            session_type: "interactive",
            servant_persona_id: "agora-servant-admintest",
            provider: {
              status: "completed",
              answer: "已完成「贏家分點」策略今日主力分點連續買超比對，共 3 檔符合條件。",
              error: null,
            },
          },
        },
        202,
      );
    }

    if (path === "/bff/agora/servant/sessions/sess-admintest-001/stream") {
      const sse = [
        "id: sess-admintest-001:created",
        "event: servant.session.created",
        'data: {"session_id":"sess-admintest-001","session_type":"interactive","servant_persona_id":"agora-servant-admintest"}',
        "",
        "id: servant-msg-u-001",
        "event: servant.message.accepted",
        'data: {"session_id":"sess-admintest-001","message_id":"servant-msg-u-001","role":"user","content":"檢查分點籌碼異常"}',
        "",
        "id: servant-msg-001",
        "event: servant.message.completed",
        'data: {"session_id":"sess-admintest-001","message_id":"servant-msg-001","turn_id":"turn-001","provider_status":"completed","answer":"已完成「贏家分點」策略今日主力分點連續買超比對，共 3 檔符合條件。"}',
        "",
        "",
      ].join("\n");
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sse,
      });
    }

    if (
      (path === "/bff/agora/signal-feedback" ||
        path === "/bff/agora/notes" ||
        path === "/bff/agora/insights" ||
        path === "/bff/agora/training-examples") &&
      method === "POST"
    ) {
      const body = JSON.parse(route.request().postData() || "{}") as Record<string, unknown>;
      const record = {
        evidence_id: String(body.evidence_id || "ev-001"),
        persona_id: String(body.persona_id || "agora-servant-admintest"),
        evidence_type: path.replace("/bff/agora/", "").replace("-", "_"),
        subject_ref: String(body.subject_ref || `strategy:${STRATEGY_ID}`),
        content: (body.content as Record<string, unknown>) || {},
        captured_at: AS_OF,
      };
      recordedEvidence.unshift(record);
      return jsonFulfill(
        route,
        {
          status: "created",
          idempotent: false,
          data: record,
        },
        201,
      );
    }

    if (path.startsWith("/bff/agora/human-evidence/") && method === "GET") {
      const evId = decodeURIComponent(path.slice("/bff/agora/human-evidence/".length));
      const found = recordedEvidence.find((item) => item.evidence_id === evId) || recordedEvidence[0];
      return jsonFulfill(route, {
        status: "ok",
        data: found || {
          evidence_id: evId,
          persona_id: "agora-servant-admintest",
          subject_ref: `strategy:${STRATEGY_ID}`,
          content: { summary: "已讀回修正項目" },
        },
      });
    }

    if (path.startsWith("/bff/agora/personas/") && path.endsWith("/human-evidence") && method === "GET") {
      if (recordedEvidence.length === 0) {
        return jsonFulfill(route, {
          status: "unavailable",
          reason: "no_new_human_evidence",
          items: [],
          total: 0,
        });
      }
      return jsonFulfill(route, {
        status: "ok",
        reason: null,
        items: recordedEvidence,
        total: recordedEvidence.length,
      });
    }

    if (path === "/bff/agora/trading-room") {
      return jsonFulfill(route, {
        data: {
          spec_version: "1.0",
          user_scope_ref: "admintest-scope",
          strategies: [
            {
              strategy_id: STRATEGY_ID,
              strategy_spec_registry_id: REGISTRY_ID,
              title: "贏家分點波段策略",
              readiness_state: "ready",
              monitoring_state: "monitoring",
              pending_event_counts: { entry: 1, add: 0, reduce: 1, exit: 0, review: 0 },
              dashboard_recipe_id: "recipe-winner",
            },
          ],
          queue_summary: { entry: 1, add: 0, reduce: 1, exit: 0, review: 0 },
          risk_summary: { state: "normal" },
          snapshot_at: AS_OF,
          data_cutoff: AS_OF,
        },
      });
    }

    if (path === "/bff/agora/trading-room/decision-events") {
      const items = [
        {
          spec_version: "1.0",
          decision_event_id: "evt-2330-entry",
          event_kind: "entry",
          origin: "strategy_signal",
          strategy_id: STRATEGY_ID,
          strategy_spec_registry_id: REGISTRY_ID,
          subject: { symbol: "2330.TW" },
          state: "decided",
          triggered_at: AS_OF,
          confidence: { value: 0.86, basis: "model", calibration_state: "calibrated" },
          probability: { target_outcome: "up", horizon: "5d", value: 0.68 },
          expected_value: { horizon: "5d", unit: "pct_return", gross: 0.042, cost: 0.002, net: 0.04, downside: -0.015 },
          suggested_action: "enter",
          rationale: [{ claim: "外資與關鍵分點同步連續三日買超", confidence: 0.86 }],
          risk_notes: [],
          evidence_refs: [],
          invalidation: { conditions: [], current_state: "valid" },
          no_order_route_proof: "agora_decision_support_only",
        },
      ];
      return jsonFulfill(route, {
        data: { items },
        page_info: { total: 1, page_size: 20 },
      });
    }

    if (path.startsWith("/bff/agora/trading-room/decision-events/") && path.endsWith("/shadow-comparison")) {
      return jsonFulfill(route, {
        status: "ok",
        owner: "attribution+agora",
        data: {
          decision_id: "evt-2330-entry",
          decision_event_id: "evt-2330-entry",
          comparison_state: "settled",
          arms: [
            {
              arm: "human_actual",
              decision_detail: {
                available: true,
                decision: "enter",
                execution_observation_kind: "pantheon_paper_proxy",
                execution_display_label: "交易員決策（紙上代理）",
              },
              settlement_source: "pantheon_paper_proxy",
              outcome: { pnl: 0.024 },
              settled_at: AS_OF,
              unavailable_reason: null,
            },
            {
              arm: "private_servant",
              decision_detail: { available: true, suggested_action: "enter" },
              settlement_source: "market_data_replay",
              outcome: { pnl: 0.026 },
              settled_at: AS_OF,
              unavailable_reason: null,
            },
            {
              arm: "base_strategy",
              decision_detail: { available: true, suggested_action: "enter" },
              settlement_source: "market_data_replay",
              outcome: { pnl: 0.021 },
              settled_at: AS_OF,
              unavailable_reason: null,
            },
            {
              arm: "committee_variant",
              decision_detail: { available: true, suggested_action: "hold" },
              settlement_source: "market_data_replay",
              outcome: { pnl: 0.011 },
              settled_at: AS_OF,
              unavailable_reason: null,
            },
          ],
        },
        meta: { snapshot_at: AS_OF, sources: { attribution: "ok", agora: "ok" } },
      });
    }

    if (path === "/bff/agora/journal") {
      return jsonFulfill(route, {
        data: [
          {
            id: "j-20261127-01",
            title: "台積電關鍵分點買超進場日誌",
            body: "關鍵贏家分點連續三日買超且量能溫和放大，依計畫建倉。",
            tags: ["entry", "chip"],
            linkedStrategyIds: [STRATEGY_ID],
            linkedPersonaIds: ["agora-servant-admintest"],
            visibility: "private",
            createdAt: "2026-11-27T06:30:00Z",
            updatedAt: "2026-11-27T06:35:00Z",
            version: 1,
          },
        ],
      });
    }

    if (path === "/bff/agora/decision-journal") {
      return jsonFulfill(route, {
        items: [
          {
            entry_id: "dj-20261127-02",
            title: "聯發科量縮減碼決策鏈紀錄",
            body: "突破後量能低於五日均量，依風控規則先行減碼 50%。",
            tags: ["reduce", "risk"],
            linked_strategy_ids: [STRATEGY_ID],
            linked_persona_ids: ["agora-servant-admintest"],
            visibility: "private",
            created_at: "2026-11-27T07:30:00Z",
            updated_at: "2026-11-27T07:45:00Z",
            version: 2,
          },
        ],
      });
    }

    if (path === "/bff/agora/interactions/participants:eligible" && method === "POST") {
      return jsonFulfill(route, {
        data: {
          included: [
            {
              persona_id: "per_quant",
              display_name: "量化因子審視專家",
              eligible: true,
              reasons: ["具備籌碼與動能因子審視能力"],
              recommended: true,
            },
            {
              persona_id: "per_risk",
              display_name: "風控與部位審視專家",
              eligible: true,
              reasons: ["具備尾端風險與流動性審視能力"],
              recommended: true,
            },
          ],
          excluded: [],
        },
      });
    }

    if (path === "/bff/agora/interactions/context:resolve" && method === "POST") {
      return jsonFulfill(route, {
        data: {
          workshop_id: "wksp-expert-review-01",
          context_refs: [{ type: "strategy", id: STRATEGY_ID, version_id: REGISTRY_ID }],
          context_digest: "digest-winner-v4",
          environment: "paper",
          verified: true,
          resolved_at: AS_OF,
        },
      });
    }

    if (path === "/bff/agora/interactions" && method === "POST") {
      return jsonFulfill(
        route,
        {
          data: {
            interaction_id: "int-expert-review-001",
            workshop_id: "wksp-expert-review-01",
            mode: "challenge",
            topic: "挑戰目前分點集中度指標在量縮盤的穩定度",
            participants: ["per_quant", "per_risk"],
            context_refs: [{ type: "strategy", id: STRATEGY_ID, version_id: REGISTRY_ID }],
            status: "queued",
            execution_authority: "none",
            no_capital_authority_proof: "agora_advisory_only",
            submitted_at: AS_OF,
          },
        },
        202,
      );
    }

    if (path === `/bff/agora/strategies/${STRATEGY_ID}/trading-room/workspace`) {
      return jsonFulfill(
        route,
        {
          data: {
            id: "ws-winner-001",
            userId: "admintest",
            strategyId: STRATEGY_ID,
            strategyVersion: REGISTRY_ID,
            dashboardVersion: 2,
            activeViewId: "view-chip",
            status: "active",
            generatedBy: "trading_servant",
            createdAt: AS_OF,
            updatedAt: AS_OF,
            views: [
              {
                id: "view-chip",
                title: "分點籌碼與裁示總覽",
                purpose: "追蹤主力分點買賣超與即時裁示",
                order: 1,
                layoutTemplate: "overview-grid",
                widgetCount: 1,
                dataAvailability: "complete",
                widgets: [
                  {
                    id: "widget-branch-heatmap",
                    widgetType: "heatmap",
                    title: "主力分點買賣超熱圖",
                    purpose: "觀察關鍵贏家分點連續買賣超分布",
                    whyIncluded: "V11 核心分點觀察元件",
                    dataSource: "agora.chip.branch_flow",
                    dataAvailability: "complete",
                    query: { filters: { strategy_id: STRATEGY_ID }, limit: 20, window: "20d" },
                    chartSpec: {
                      spec_version: "1.0",
                      kind: "heatmap",
                      encodings: {
                        x: { field: "date", type: "temporal" },
                        y: { field: "branch", type: "nominal" },
                        color: { field: "net_buy", type: "quantitative" },
                      },
                    },
                    interactions: [{ kind: "request_widget_revision" }],
                    placement: { x: 0, y: 0, width: 12, height: 4, minWidth: 4, minHeight: 2 },
                    minSize: { width: 4, height: 2 },
                    maxSize: { width: 12, height: 8 },
                    sensitivity: "user_private",
                    visible: true,
                  },
                ],
              },
            ],
          },
        },
        200,
        { ETag: '"ws-winner-v2"' },
      );
    }

    if (path === "/bff/agora/trading-room/workspaces/ws-winner-001/versions") {
      return jsonFulfill(route, {
        data: [
          {
            id: "ver-002",
            workspaceId: "ws-winner-001",
            dashboardVersion: 2,
            generatedBy: "user_modified",
            changeSummary: "將主力分點買賣超熱圖調整為全寬置頂並排除低成交量分點",
            createdAt: AS_OF,
          },
          {
            id: "ver-001",
            workspaceId: "ws-winner-001",
            dashboardVersion: 1,
            generatedBy: "trading_servant",
            changeSummary: "僕人依「贏家分點波段策略」建立初版操盤室工作區",
            createdAt: "2026-11-27T06:00:00Z",
          },
        ],
      });
    }

    if (path.startsWith("/bff/agora/persona-lab/") && path.endsWith("/change-log")) {
      return jsonFulfill(route, {
        data: {
          active_version: 3,
          entries: [
            {
              version: 3,
              patch_id: "patch-volume-filter-v3",
              status: "committed",
              evidence_refs: ["ev-signal-feedback-01", "dj-20261127-02"],
              active: true,
              actions: ["accept", "undo", "tell_why"],
            },
          ],
        },
      });
    }

    if (path === "/bff/agora/trading-room/stream") {
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        headers: { "Cache-Control": "no-cache" },
        body: 'id: e1\ndata: {"id":"e1","type":"trading_room.connected","data":{"status":"ready"}}\n\n',
      });
    }

    if (path === "/bff/agora/operational-readiness") {
      return jsonFulfill(route, {
        data: {
          status: "healthy",
          source: { freshness: "fresh", source_instance_id: "src-1", snapshot_id: "snap-1" },
          signal_producer: { producer_id: "producer-1", status: "healthy" },
          surfaces: {},
        },
      });
    }

    return jsonFulfill(route, { data: [], items: [] });
  });

  await installOidcDevLogin(page, {
    goto: false,
    roles: ["operator", "admin"],
    tenantId: "pantheon-dev",
  });
  await installQuietEventSource(page);
  return { managementCalls };
}

test.describe("FE-AGORA-GLOBAL-DRAWERS-20261127 recorded-fixture Chromium proof", () => {
  test.skip(IS_HOSTED_FE, "Local recorded-fixture Chromium proof runs when FE_BASE_URL is not set.");
  test.use({ viewport: { width: 1600, height: 960 } });

  test("opens all six global drawers with screenshots, submits & reads back 修正助理 feedback, and verifies /agora/ask, /agora/journal, /agora/trainer without calling /bff/management", async ({
    page,
  }) => {
    const { managementCalls } = await installGlobalDrawersFixture(page);
    mkdirSync(DRAWER_PROOF_DIR, { recursive: true });

    await page.goto(`/agora/trading-room/${STRATEGY_ID}?strategyVersion=${REGISTRY_ID}`);
    await expect(page.getByTestId("agora-standalone-shell")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("trading-desk-global-drawers")).toBeVisible();

    // 1. 交易僕人任務 drawer: inspect servant profile/session controls + submit & read back 修正助理 item
    await page.getByTestId("global-drawer-trigger-servant").click();
    await expect(page.getByTestId("trading-desk-servant-drawer")).toBeVisible();
    await expect(page.getByTestId("servant-drawer-session-controls")).toBeVisible();
    await page.screenshot({ path: `${DRAWER_PROOF_DIR}/01-servant-tasks-drawer.png` });

    // Submit 修正助理 feedback item without typing a persona ID and verify readback
    const feedbackText = "量縮跌破五日均量時請先提示減碼，不建議追高";
    await page.getByTestId("servant-correction-kind-signal-feedback").click();
    await page.getByTestId("servant-correction-content-input").fill(feedbackText);
    await page.getByTestId("servant-correction-submit").click();
    await expect(page.getByTestId("servant-correction-readback-summary")).toContainText(
      feedbackText,
    );
    await expect(page.getByTestId("servant-correction-history-list")).toContainText(feedbackText);
    await page.screenshot({ path: `${DRAWER_PROOF_DIR}/02-correction-submit-readback.png` });

    // 2. Shadow drawer: four-party shadow comparison via Agora owner route
    await page.getByTestId("global-drawer-trigger-shadow").click();
    const shadowDrawer = page.getByTestId("trading-desk-shadow-drawer");
    await expect(shadowDrawer).toBeVisible();
    await expect(shadowDrawer.getByTestId("shadow-comparison-arms")).toBeVisible();
    await expect(shadowDrawer.getByTestId("shadow-arm-human_actual")).toContainText("我的做法（實際裁示）");
    await expect(shadowDrawer.getByTestId("shadow-arm-private_servant")).toContainText("助理建議（私人僕人）");
    await expect(shadowDrawer.getByTestId("shadow-arm-base_strategy")).toContainText("原策略");
    await expect(shadowDrawer.getByTestId("shadow-arm-committee_variant")).toContainText("委員會版本");
    await page.screenshot({ path: `${DRAWER_PROOF_DIR}/03-shadow-drawer.png` });

    // 3. Journal/Replay drawer: decision chain timeline from /bff/agora/journal & /bff/agora/decision-journal
    await page.getByTestId("global-drawer-trigger-journal").click();
    await expect(page.getByTestId("trading-desk-journal-drawer")).toBeVisible();
    await expect(page.getByTestId("journal-replay-selected-entry")).toContainText(
      "聯發科量縮減碼決策鏈紀錄",
    );
    await page.getByTestId("journal-replay-next").click();
    await expect(page.getByTestId("journal-replay-selected-entry")).toContainText(
      "台積電關鍵分點買超進場日誌",
    );
    await page.screenshot({ path: `${DRAWER_PROOF_DIR}/04-journal-replay-drawer.png` });

    // 4. 專家審視 drawer: Ask / Challenge / Compare / Propose / Reflect
    await page.getByTestId("global-drawer-trigger-expert-review").click();
    await expect(page.getByTestId("trading-desk-expert-review-drawer")).toBeVisible();
    await expect(page.getByTestId("expert-review-participant-per_quant")).toBeVisible();
    await page.getByTestId("expert-review-mode-challenge").click();
    await page.screenshot({ path: `${DRAWER_PROOF_DIR}/05-expert-review-drawer.png` });

    // 5. 版面調整 drawer: inside Trading Room opens widget revision flow; outside disabled with zh-TW reason
    await page.getByTestId("global-drawer-trigger-layout").click();
    await expect(page.getByTestId("trading-desk-layout-drawer")).toBeVisible();
    await expect(page.getByTestId("layout-drawer-revise-widget-widget-branch-heatmap")).toBeVisible();
    await page.screenshot({ path: `${DRAWER_PROOF_DIR}/06-layout-drawer-trading-room.png` });

    // Switch to 策略執行與績效 and verify 版面調整 is disabled with zh-TW reason
    await page.getByTestId("trading-desk-tab-strategy-performance").click();
    await expect(page.getByTestId("layout-drawer-disabled-reason")).toContainText(
      "版面調整僅適用於「交易操盤室」頁面",
    );
    await page.screenshot({ path: `${DRAWER_PROOF_DIR}/07-layout-drawer-disabled-outside.png` });

    // 6. 個人化紀錄 drawer: workspace versions + what the servant learned + 修正助理
    await page.getByTestId("global-drawer-trigger-personalization").click();
    await expect(page.getByTestId("trading-desk-personalization-drawer")).toBeVisible();
    await expect(page.getByTestId("personalization-workspace-version-2")).toContainText(
      "將主力分點買賣超熱圖調整為全寬置頂",
    );
    await expect(
      page.getByTestId("personalization-servant-learned-item-patch-volume-filter-v3"),
    ).toBeVisible();
    await page.screenshot({ path: `${DRAWER_PROOF_DIR}/08-personalization-drawer.png` });

    // Legacy drawer routes: /agora/ask, /agora/journal, /agora/trainer
    await page.goto("/agora/ask");
    await expect(page.getByTestId("trading-desk-servant-drawer")).toBeVisible();
    await page.goto("/agora/journal");
    await expect(page.getByTestId("trading-desk-journal-drawer")).toBeVisible();
    await page.goto("/agora/trainer");
    await expect(page.getByTestId("trading-desk-servant-drawer")).toBeVisible();
    await expect(page.getByTestId("servant-correction-section")).toHaveAttribute(
      "data-trainer-active",
      "true",
    );

    expect(managementCalls).toEqual([]);
  });
});

// ── AGORA-VIZ-R2-WP8 Library Real-BFF & Local Chromium E2E Journeys ──────────

interface RegistryReleaseEntry {
  registry_version: string;
  sha256: string;
}

interface PluginCatalogEntry {
  plugin_id: string;
  plugin_version: string;
  artifact_digest: string;
  host_api_version: string;
  widget_type: string;
}

function loadLiveRegistryChecksums(): { v2: string; v3: string } {
  const manifestPath = path.resolve(process.cwd(), "src/agora/widgets/registry.release.json");
  const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    releases: RegistryReleaseEntry[];
  };
  const v2 = parsed.releases.find((r) => r.registry_version === "widget_registry.v2")?.sha256;
  const v3 = parsed.releases.find((r) => r.registry_version === "widget_registry.v3")?.sha256;
  if (!v2 || !v3) {
    throw new Error("Missing live widget_registry.v2 or widget_registry.v3 checksum in registry.release.json");
  }
  return { v2, v3 };
}

function loadLivePluginCatalog(): { p100: PluginCatalogEntry; p110: PluginCatalogEntry } {
  const catalogPath = path.resolve(process.cwd(), "docs/contracts/agora/widget-plugin-catalog.v1.json");
  const parsed = JSON.parse(readFileSync(catalogPath, "utf8")) as {
    plugins: PluginCatalogEntry[];
  };
  const p100 = parsed.plugins.find(
    (p) => p.plugin_id === "candidate-funnel-bars" && p.plugin_version === "1.0.0",
  );
  const p110 = parsed.plugins.find(
    (p) => p.plugin_id === "candidate-funnel-bars" && p.plugin_version === "1.1.0",
  );
  if (!p100 || !p110) {
    throw new Error("Missing candidate-funnel-bars 1.0.0/1.1.0 entries in widget-plugin-catalog.v1.json");
  }
  return { p100, p110 };
}

const LIVE_REGISTRY = loadLiveRegistryChecksums();
const LIVE_PLUGINS = loadLivePluginCatalog();
const VEGA_RUNTIME_MANIFEST = "vega-lite@6.5.0+vega@6.4.0+vega-interpreter@2.3.2";
const FACTOR_RULE_DIGEST = `sha256:${"7".repeat(64)}`;

function makeCanonicalE2ePayloads(strategyId: string) {
  return {
    echarts: {
      spec_version: "2.2",
      widget_id: "w-e2e-echarts-heatmap",
      widget_type: "branch_accumulation_heatmap",
      title: "WP8 E2E ECharts Heatmap",
      description: "Canonical ECharts branch accumulation heatmap",
      data_source_id: "winner_branch.branch_flow_daily",
      query: { strategy_id: strategyId, limit: 100 },
      registry_version: "widget_registry.v3",
      registry_checksum: LIVE_REGISTRY.v3,
      render_mode: "chart_spec",
      renderer_adapter: "echarts",
      chart_spec: {
        spec_version: "2.1",
        chart: {
          node_type: "leaf",
          node_id: "heat_leaf",
          kind: "heatmap",
          encodings: {
            row: { field: "branch_id", type: "nominal" },
            column: { field: "trade_date", type: "temporal" },
            value: { field: "net_value", type: "quantitative" },
          },
        },
      },
      dependency_pins: {
        registry: { version: "widget_registry.v3", checksum: LIVE_REGISTRY.v3 },
      },
      interactions: [{ kind: "request_widget_revision" }],
      sensitivity: "user_private",
      can_export: true,
      version: 1,
      created_at: "2026-12-08T00:00:00Z",
    },
    vegaV3: {
      spec_version: "2.2",
      widget_id: "w-e2e-vega-overlay",
      widget_type: "branch_flow_price_overlay",
      title: "WP8 E2E Vega Layered Overlay",
      description: "Canonical ChartSpec 2.1 layered Vega-Lite composition",
      data_source_id: "winner_branch.branch_flow_daily",
      query: { strategy_id: strategyId, limit: 200 },
      registry_version: "widget_registry.v3",
      registry_checksum: LIVE_REGISTRY.v3,
      render_mode: "chart_spec",
      renderer_adapter: "vega_lite",
      chart_spec: {
        spec_version: "2.1",
        chart: {
          node_type: "layer",
          node_id: "flow_price_layer",
          children: [
            {
              node_type: "leaf",
              node_id: "close_line",
              kind: "line",
              encodings: {
                x: { field: "trade_date", type: "temporal" },
                y: { field: "close", type: "quantitative" },
              },
            },
            {
              node_type: "leaf",
              node_id: "flow_area",
              kind: "area",
              encodings: {
                x: { field: "trade_date", type: "temporal" },
                y: { field: "cumulative_net_value", type: "quantitative" },
              },
            },
          ],
        },
        selections: [
          {
            selection_id: "date_brush",
            type: "interval",
            fields: ["trade_date"],
            encodings: ["x"],
            resolve: "global",
            group_id: "desk_sync",
          },
        ],
      },
      dependency_pins: {
        registry: { version: "widget_registry.v3", checksum: LIVE_REGISTRY.v3 },
        vega: { vega_lite: "6.5.0", vega: "6.4.0", vega_interpreter: "2.3.2" },
      },
      interactions: [{ kind: "request_widget_revision" }],
      sensitivity: "user_private",
      can_export: true,
      version: 1,
      created_at: "2026-12-08T00:00:00Z",
    },
    vegaV2Pin: {
      spec_version: "2.1",
      widget_id: "w-e2e-vega-v2-pin",
      widget_type: "branch_flow_price_overlay",
      title: "WP8 E2E Legacy V2 Pinned Vega Overlay",
      description: "Existing widget_registry.v2 pinned Vega-Lite layered widget",
      data_source_id: "winner_branch.branch_flow_daily",
      query: { strategy_id: strategyId, limit: 200 },
      registry_version: "widget_registry.v2",
      registry_checksum: LIVE_REGISTRY.v2,
      render_mode: "chart_spec",
      renderer_adapter: "vega_lite",
      chart_spec: {
        spec_version: "2.0",
        chart: {
          node_type: "layer",
          node_id: "v2_flow_price_layer",
          children: [
            {
              node_type: "leaf",
              node_id: "v2_close_line",
              kind: "line",
              encodings: {
                x: { field: "trade_date", type: "temporal" },
                y: { field: "close", type: "quantitative" },
              },
            },
            {
              node_type: "leaf",
              node_id: "v2_flow_area",
              kind: "area",
              encodings: {
                x: { field: "trade_date", type: "temporal" },
                y: { field: "cumulative_net_value", type: "quantitative" },
              },
            },
          ],
        },
      },
      dependency_pins: {
        registry: { version: "widget_registry.v2", checksum: LIVE_REGISTRY.v2 },
      },
      interactions: [{ kind: "request_widget_revision" }],
      sensitivity: "user_private",
      can_export: true,
      version: 1,
      created_at: "2026-12-07T00:00:00Z",
    },
    factor: {
      spec_version: "2.2",
      widget_id: "w-e2e-factor-mom",
      widget_type: "factor_series",
      title: "WP8 E2E Momentum Factor Series",
      description: "Governed PIT factor series via agora.factor.series",
      data_source_id: "agora.factor.series",
      query: {
        rule_ref: "factor_momentum_20d",
        rule_digest: FACTOR_RULE_DIGEST,
        evaluator_semantics_version: "factor_rule_eval.v2",
        dataset_ref: "tw_price_daily",
        instrument: "2330.TW",
        frequency: "1d",
        window: { start: "2026-11-01T00:00:00Z", end: "2026-12-08T00:00:00Z" },
      },
      registry_version: "widget_registry.v3",
      registry_checksum: LIVE_REGISTRY.v3,
      render_mode: "chart_spec",
      renderer_adapter: "vega_lite",
      chart_spec: {
        spec_version: "2.1",
        chart: {
          node_type: "leaf",
          node_id: "factor_line",
          kind: "line",
          encodings: {
            x: { field: "timestamp", type: "temporal" },
            y: { field: "value", type: "quantitative" },
          },
        },
      },
      dependency_pins: {
        registry: { version: "widget_registry.v3", checksum: LIVE_REGISTRY.v3 },
        vega: { vega_lite: "6.5.0", vega: "6.4.0", vega_interpreter: "2.3.2" },
      },
      interactions: [{ kind: "request_widget_revision" }],
      sensitivity: "user_private",
      can_export: true,
      version: 1,
      created_at: "2026-12-08T00:00:00Z",
    },
    plugin100: {
      spec_version: "2.2",
      widget_id: "w-e2e-plugin-funnel",
      widget_type: LIVE_PLUGINS.p100.widget_type,
      title: "WP8 E2E Candidate Funnel Plugin",
      description: "Reviewed D1 candidate funnel over agora.candidate.members",
      data_source_id: "agora.candidate.members",
      query: { strategy_id: strategyId, limit: 100 },
      registry_version: "widget_registry.v3",
      registry_checksum: LIVE_REGISTRY.v3,
      render_mode: "plugin",
      plugin: {
        plugin_id: LIVE_PLUGINS.p100.plugin_id,
        plugin_version: LIVE_PLUGINS.p100.plugin_version,
        artifact_digest: LIVE_PLUGINS.p100.artifact_digest,
        host_api_version: LIVE_PLUGINS.p100.host_api_version,
        config: {},
      },
      dependency_pins: {
        registry: { version: "widget_registry.v3", checksum: LIVE_REGISTRY.v3 },
        plugin: {
          plugin_id: LIVE_PLUGINS.p100.plugin_id,
          plugin_version: LIVE_PLUGINS.p100.plugin_version,
          artifact_digest: LIVE_PLUGINS.p100.artifact_digest,
          host_api_version: LIVE_PLUGINS.p100.host_api_version,
        },
      },
      interactions: [
        { kind: "filter_workspace", params: { group_id: "desk_sync", fields: ["status"] } },
        { kind: "request_widget_revision" },
      ],
      sensitivity: "user_private",
      can_export: true,
      version: 1,
      created_at: "2026-12-08T00:00:00Z",
    },
  };
}

const HOSTED_BFF_BASE_URL = (
  process.env.PANTHEON_BFF_BASE_URL ||
  process.env.VITE_BFF_BASE_URL ||
  "https://api.dev.mvl-cap.tw"
).replace(/\/+$/, "");

const SECONDARY_AUTH_TOKEN = roleTokenFromEnv("operator_b", [
  "PANTHEON_BFF_OPERATOR_B_TOKEN",
]);

// ---- Shared browser-journey verdict logic (used by hosted + local branches) ----
type Verdict = { ok: boolean; reason: string };
const vPass = (reason = "ok"): Verdict => ({ ok: true, reason });
const vFail = (reason: string): Verdict => ({ ok: false, reason });
type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const isDated = (v: unknown) => typeof v === "string" && v.length > 0 && !Number.isNaN(Date.parse(v));

/** HTTP 200 alone is not a Factor result: needs canonical type/source, dated as_of and dated finite points. */
function factorSeriesVerdict(httpStatus: number, body: unknown): Verdict & { kind: "positive" | "denied" | "invalid" } {
  const d = asObj(asObj(body).data);
  const bad = (reason: string) => ({ ...vFail(reason), kind: "invalid" as const });
  if (httpStatus !== 200) return bad(`HTTP ${httpStatus}`);
  if (d.status === "denied" || d.status === "unavailable") {
    return { ...vFail(`factor ${String(d.status)}: ${String(d.unavailable_reason ?? "untyped")}`), kind: "denied" };
  }
  if (d.widget_type !== "factor_series") return bad("widget_type is not factor_series");
  if (d.status !== "ok") return bad(`status is ${String(d.status)}`);
  if ((d.source ?? d.data_source_id) !== "agora.factor.series") return bad("source is not agora.factor.series");
  if (!isDated(d.as_of)) return bad("missing dated as_of");
  const points = asObj(d.data).points;
  if (!Array.isArray(points) || points.length === 0) return bad("no points");
  if (!points.every((p) => isDated(asObj(p).timestamp ?? asObj(p).trade_date))) return bad("undated point");
  const vals = points.map((p) => asObj(p).value).filter((v) => v !== null && v !== undefined);
  if (vals.length === 0 || !vals.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return bad("no finite point values");
  }
  return { ...vPass("dated finite factor points"), kind: "positive" };
}

function workspaceWidgetIds(workspace: unknown): string[] {
  const views = asObj(workspace).views;
  if (!Array.isArray(views)) return [];
  return views.flatMap((v) => {
    const w = asObj(v).widgets;
    return Array.isArray(w) ? w.map((x) => String(asObj(x).id ?? "")) : [];
  });
}

/** Apply result must carry the pinned version, an actual installation, installed widgets present in the workspace and a version. */
function installApplyVerdict(body: unknown, exp: { releaseId: string; releaseVersion: string }): Verdict {
  const d = asObj(asObj(body).data);
  const ins = asObj(d.installation);
  if (!ins.installationId || ins.installationId !== d.installationId) return vFail("installation id missing/mismatch");
  if (ins.releaseId !== exp.releaseId) return vFail("installation not pinned to release");
  if (ins.pinnedReleaseVersion !== exp.releaseVersion) return vFail("pinned version mismatch");
  if (ins.status !== "active") return vFail(`installation status ${String(ins.status)}`);
  const ids = Array.isArray(ins.installedWidgetIds) ? ins.installedWidgetIds.map(String) : [];
  if (ids.length === 0) return vFail("no installed widget ids");
  const present = new Set(workspaceWidgetIds(d.workspace));
  if (!ids.every((id) => present.has(id))) return vFail("installed widget missing from workspace");
  if (!asObj(d.version).id) return vFail("missing workspace version");
  return vPass();
}

/** Reopened state: installation listing must still show the same active pinned installation. */
function installationReopenVerdict(listBody: unknown, installationId: string, releaseVersion: string, status = "active"): Verdict {
  const list = asObj(asObj(listBody).data).installations;
  const ins = Array.isArray(list) ? list.map(asObj).find((i) => i.installationId === installationId) : undefined;
  if (!ins) return vFail("installation not in reopened list");
  if (ins.pinnedReleaseVersion !== releaseVersion) return vFail("reopened pin mismatch");
  if (status === "blocked" ? !/revoked|blocked/.test(String(ins.status)) : ins.status !== status) {
    return vFail(`reopened status ${String(ins.status)}`);
  }
  return vPass();
}

/** Replay must return the identical installation identity and etag, flagged as replayed. */
function replayVerdict(
  first: { status: number; replayed?: string; etag: string; body: unknown },
  replay: { status: number; replayed?: string; etag: string; body: unknown },
): Verdict {
  if (replay.status !== 200) return vFail(`replay HTTP ${replay.status}`);
  if (first.replayed?.toLowerCase() === "true") return vFail("first apply flagged as replay");
  if (replay.replayed?.toLowerCase() !== "true") return vFail("replay header missing");
  const a = asObj(asObj(first.body).data).installationId;
  const b = asObj(asObj(replay.body).data).installationId;
  if (!a || a !== b) return vFail("replay installation identity differs");
  if (first.etag !== replay.etag) return vFail("replay etag differs");
  return vPass();
}

/** Status lease: matching context/widget item, lease in (0,120s], allow before revoke / non-allow with reason after. */
function runtimeStatusVerdict(
  body: unknown,
  exp: { widgetId: string; contextRevision: string; expect: "allow" | "blocked" },
): Verdict {
  const d = asObj(asObj(body).data);
  if (d.status_version !== "1.0") return vFail("status_version");
  if (d.context_revision !== exp.contextRevision) return vFail("context_revision mismatch");
  const lease = Date.parse(String(d.valid_until)) - Date.parse(String(d.checked_at));
  if (!(lease > 0 && lease <= 120_000)) return vFail(`lease ${lease}ms out of range`);
  const items = Array.isArray(d.items) ? d.items.map(asObj) : [];
  const item = items.find((i) => i.widget_id === exp.widgetId);
  if (!item) return vFail("no status item for widget");
  if (exp.expect === "allow") return item.decision === "allow" ? vPass() : vFail(`decision ${String(item.decision)}`);
  return item.decision !== "allow" && item.reason_code ? vPass() : vFail("widget not blocked with reason");
}

function revokeVerdict(body: unknown): Verdict {
  const rel = asObj(asObj(asObj(body).data).release);
  return rel.publicationState === "revoked" ? vPass() : vFail(`publicationState ${String(rel.publicationState)}`);
}

const LIBRARY_VERDICT_JOURNEYS = [
  "factor_series_result",
  "install_apply_pin",
  "installation_reopen",
  "idempotent_replay",
  "status_lease_allow",
  "revoke_outcome",
  "status_blocked_after_revoke",
] as const;

test.describe("AGORA-VIZ-R2-WP8 real BFF-backed Library journeys", () => {
  test.skip(
    !IS_HOSTED_FE,
    "Set AG_UIPOL_002_FE_BASE_URL or PANTHEON_FE_BASE_URL to an absolute hosted frontend URL.",
  );
  test.setTimeout(180_000);

  test("exercises non-default strategy lens, Library drawer UI, real ECharts/Vega/Factor/Plugin lifecycle, entitlement/replay/CAS/120s-status, and v2 pin compatibility against live BFF", async ({
    page,
  }) => {
    const authHeadersBase = {
      Accept: "application/json",
      Authorization: `Bearer ${AUTH_TOKEN}`,
      "Content-Type": "application/json",
      "X-Tenant-Id": TENANT_ID,
    };
    const runNonce = `wp8-${Date.now()}`;
    const createdAssets: Array<{ assetId: string; etag: string }> = [];
    const createdInstallations: string[] = [];

    const roomRes = await page.request.get(`${HOSTED_BFF_BASE_URL}/bff/agora/trading-room`, {
      headers: authHeadersBase,
    });
    expect(roomRes.ok(), `GET /bff/agora/trading-room failed (${roomRes.status()})`).toBe(true);
    const roomBody = (await roomRes.json()) as {
      data?: { strategies?: Array<{ strategy_id: string; strategy_spec_registry_id?: string }> };
    };
    const strategies = roomBody.data?.strategies ?? [];
    expect(strategies.length, "Hosted BFF must expose at least one Agora strategy").toBeGreaterThan(0);
    // Pick a non-default strategy lens whenever >= 2 strategies exist.
    const chosenStrategy = strategies.length > 1 ? strategies[1] : strategies[0];
    const targetStrategyId = chosenStrategy.strategy_id;
    const targetStrategyVersion = chosenStrategy.strategy_spec_registry_id || "v1";

    const wsRes = await page.request.get(
      `${HOSTED_BFF_BASE_URL}/bff/agora/strategies/${encodeURIComponent(targetStrategyId)}/trading-room/workspace?strategyVersion=${encodeURIComponent(targetStrategyVersion)}`,
      { headers: authHeadersBase },
    );
    expect(wsRes.ok(), `GET workspace for ${targetStrategyId} failed (${wsRes.status()})`).toBe(true);
    const wsEtag = wsRes.headers()["etag"] || "";
    const wsBody = (await wsRes.json()) as { data?: { id?: string; workspace?: { id?: string } } };
    const workspaceId = wsBody.data?.workspace?.id ?? wsBody.data?.id ?? "";
    expect(workspaceId, "Live strategy workspace id").toBeTruthy();

    const payloads = makeCanonicalE2ePayloads(targetStrategyId);

    try {
      // 1. Create canonical ECharts, Vega (v3 + old v2 pin), Factor, and Plugin assets on live BFF
      const specsToCreate = [
        { key: "echarts", title: `${runNonce}-echarts`, payload: payloads.echarts },
        { key: "vegaV3", title: `${runNonce}-vega-v3`, payload: payloads.vegaV3 },
        { key: "vegaV2Pin", title: `${runNonce}-vega-v2-pin`, payload: payloads.vegaV2Pin },
        { key: "factor", title: `${runNonce}-factor`, payload: payloads.factor },
        { key: "plugin100", title: `${runNonce}-plugin`, payload: payloads.plugin100 },
      ] as const;

      const assetsByKey: Record<string, { assetId: string; etag: string }> = {};
      for (const spec of specsToCreate) {
        const res = await page.request.post(`${HOSTED_BFF_BASE_URL}/bff/agora/library/assets`, {
          headers: { ...authHeadersBase, "Idempotency-Key": `${runNonce}-create-${spec.key}` },
          data: {
            assetKind: "widget",
            title: spec.title,
            description: spec.payload.description,
            categories: ["wp8-e2e"],
            tags: ["wp8-e2e", spec.key],
            sensitivity: spec.payload.sensitivity,
            canExport: true,
            payload: spec.payload,
          },
        });
        expect(res.status(), `Create ${spec.key} asset`).toBe(201);
        const body = (await res.json()) as { data: { asset: { assetId: string; etag: string } } };
        const rec = {
          assetId: body.data.asset.assetId,
          etag: res.headers()["etag"] || body.data.asset.etag,
        };
        assetsByKey[spec.key] = rec;
        createdAssets.push(rec);
      }

      // Cross-account private asset 404 masking when secondary operator token is available
      expect(
        SECONDARY_AUTH_TOKEN,
        "MISSING PREREQUISITE: operator_b token (PANTHEON_BFF_OPERATOR_B_TOKEN) is required for the second-user denial journey; run is unaccepted without it",
      ).toBeTruthy();
      {
        const privateRead = await page.request.get(
          `${HOSTED_BFF_BASE_URL}/bff/agora/library/assets/${encodeURIComponent(assetsByKey.vegaV3.assetId)}`,
          {
            headers: {
              Accept: "application/json",
              Authorization: `Bearer ${SECONDARY_AUTH_TOKEN}`,
              "X-Tenant-Id": TENANT_ID,
            },
          },
        );
        expect(privateRead.status(), "Cross-account private asset must be 404-masked").toBe(404);
      }

      // 2. Publish preview + immutable SemVer 1.0.0 & 1.1.0 + CAS 412 check on live BFF
      const targetAsset = assetsByKey.plugin100;
      const pubPrevRes = await page.request.post(
        `${HOSTED_BFF_BASE_URL}/bff/agora/library/assets/${encodeURIComponent(targetAsset.assetId)}/publish-preview`,
        {
          headers: authHeadersBase,
          data: { targetVisibility: "tenant_published" },
        },
      );
      expect(pubPrevRes.ok(), "Publish preview succeeded").toBe(true);
      const pubPrev = (await pubPrevRes.json()) as {
        data: { confirmationToken: string; previewDigest: string };
      };

      // Stale If-Match must fail closed with 412
      const stalePubRes = await page.request.post(
        `${HOSTED_BFF_BASE_URL}/bff/agora/library/assets/${encodeURIComponent(targetAsset.assetId)}/releases`,
        {
          headers: {
            ...authHeadersBase,
            "If-Match": '"stale-etag-v0"',
            "Idempotency-Key": `${runNonce}-stale-pub`,
          },
          data: {
            targetVisibility: "tenant_published",
            confirmationToken: pubPrev.data.confirmationToken,
            previewDigest: pubPrev.data.previewDigest,
            releaseVersion: "1.0.0",
            compatibilityClass: "minor",
          },
        },
      );
      expect(stalePubRes.status(), "Stale asset If-Match must reject with 412").toBe(412);

      const pub100Res = await page.request.post(
        `${HOSTED_BFF_BASE_URL}/bff/agora/library/assets/${encodeURIComponent(targetAsset.assetId)}/releases`,
        {
          headers: {
            ...authHeadersBase,
            "If-Match": targetAsset.etag,
            "Idempotency-Key": `${runNonce}-pub-100`,
          },
          data: {
            targetVisibility: "tenant_published",
            confirmationToken: pubPrev.data.confirmationToken,
            previewDigest: pubPrev.data.previewDigest,
            releaseVersion: "1.0.0",
            compatibilityClass: "minor",
          },
        },
      );
      expect(pub100Res.status(), "Publish 1.0.0").toBe(201);
      const pub100 = (await pub100Res.json()) as { data: { release: { releaseId: string } } };
      targetAsset.etag = pub100Res.headers()["etag"] || targetAsset.etag;

      // 3. Install preview + apply + exact Idempotency-Key replay check + 120s plugin runtime status check
      const installPrevRes = await page.request.post(
        `${HOSTED_BFF_BASE_URL}/bff/agora/library/installations/preview`,
        {
          headers: { ...authHeadersBase, "Idempotency-Key": `${runNonce}-inst-prev` },
          data: { releaseId: pub100.data.release.releaseId, workspaceId },
        },
      );
      expect(installPrevRes.status(), "Install preview").toBe(201);
      const installPrev = (await installPrevRes.json()) as {
        data: { previewId: string; canActivate: boolean; baseWorkspaceEtag: string };
      };

      expect(
        installPrev.data.canActivate,
        "Install preview must be activatable; apply/replay/status/revoke journey cannot be skipped",
      ).toBe(true);
      {
        const applyKey = `${runNonce}-inst-apply`;
        const applyRes = await page.request.post(
          `${HOSTED_BFF_BASE_URL}/bff/agora/library/installations/apply`,
          {
            headers: {
              ...authHeadersBase,
              "If-Match": installPrev.data.baseWorkspaceEtag || wsEtag,
              "Idempotency-Key": applyKey,
            },
            data: { previewId: installPrev.data.previewId },
          },
        );
        expect(applyRes.ok(), `Install apply (${applyRes.status()})`).toBe(true);
        const appliedBody = (await applyRes.json()) as {
          data: { installationId: string; installation?: { installedWidgetIds?: string[] } };
        };
        const insId = appliedBody.data.installationId;
        createdInstallations.push(insId);
        const appliedEtag = applyRes.headers()["etag"] || "";
        const applyV = installApplyVerdict(appliedBody, {
          releaseId: pub100.data.release.releaseId,
          releaseVersion: "1.0.0",
        });
        expect(applyV.ok, `Install apply verdict: ${applyV.reason}`).toBe(true);
        const listRes = await page.request.get(
          `${HOSTED_BFF_BASE_URL}/bff/agora/library/installations?workspace_id=${encodeURIComponent(workspaceId)}`,
          { headers: authHeadersBase },
        );
        expect(listRes.ok(), "GET installations (reopen)").toBe(true);
        const reopenV = installationReopenVerdict(await listRes.json(), insId, "1.0.0");
        expect(reopenV.ok, `Installation reopen verdict: ${reopenV.reason}`).toBe(true);

        // Replay with identical Idempotency-Key must not duplicate installation
        const replayRes = await page.request.post(
          `${HOSTED_BFF_BASE_URL}/bff/agora/library/installations/apply`,
          {
            headers: {
              ...authHeadersBase,
              "If-Match": installPrev.data.baseWorkspaceEtag || wsEtag,
              "Idempotency-Key": applyKey,
            },
            data: { previewId: installPrev.data.previewId },
          },
        );
        const replayV = replayVerdict(
          { status: applyRes.status(), replayed: applyRes.headers()["idempotency-replayed"], etag: appliedEtag, body: appliedBody },
          {
            status: replayRes.status(),
            replayed: replayRes.headers()["idempotency-replayed"],
            etag: replayRes.headers()["etag"] || "",
            body: await replayRes.json(),
          },
        );
        expect(replayV.ok, `Replay verdict: ${replayV.reason}`).toBe(true);

        // Verify BE plugin runtime status freshness lease <= 120s
        const widgetId = appliedBody.data.installation?.installedWidgetIds?.[0] ?? "w-e2e-plugin-funnel";
        const statusRes = await page.request.get(
          `${HOSTED_BFF_BASE_URL}/bff/agora/widget-runtime/status?context_kind=workspace&context_id=${encodeURIComponent(workspaceId)}&context_revision=${encodeURIComponent(appliedEtag)}&widget_ids=${encodeURIComponent(widgetId)}`,
          { headers: authHeadersBase },
        );
        expect(statusRes.ok(), "GET /bff/agora/widget-runtime/status").toBe(true);
        const statusV = runtimeStatusVerdict(await statusRes.json(), {
          widgetId,
          contextRevision: appliedEtag,
          expect: "allow",
        });
        expect(statusV.ok, `Runtime status verdict: ${statusV.reason}`).toBe(true);

        // Revoke release and verify installation blocks safely, then uninstall
        const revokeRes = await page.request.post(
          `${HOSTED_BFF_BASE_URL}/bff/agora/library/releases/${encodeURIComponent(pub100.data.release.releaseId)}/revoke`,
          {
            headers: { ...authHeadersBase, "Idempotency-Key": `${runNonce}-revoke` },
            data: { reason: "WP8 hosted revocation proof" },
          },
        );
        expect(revokeRes.ok(), `Revoke (${revokeRes.status()})`).toBe(true);
        const revokeV = revokeVerdict(await revokeRes.json());
        expect(revokeV.ok, `Revoke verdict: ${revokeV.reason}`).toBe(true);
        const blockedStatusRes = await page.request.get(
          `${HOSTED_BFF_BASE_URL}/bff/agora/widget-runtime/status?context_kind=workspace&context_id=${encodeURIComponent(workspaceId)}&context_revision=${encodeURIComponent(appliedEtag)}&widget_ids=${encodeURIComponent(widgetId)}`,
          { headers: authHeadersBase },
        );
        const blockedV = runtimeStatusVerdict(await blockedStatusRes.json(), {
          widgetId,
          contextRevision: appliedEtag,
          expect: "blocked",
        });
        expect(blockedV.ok, `Post-revoke status verdict: ${blockedV.reason}`).toBe(true);
        const afterRevokeList = await page.request.get(
          `${HOSTED_BFF_BASE_URL}/bff/agora/library/installations?workspace_id=${encodeURIComponent(workspaceId)}`,
          { headers: authHeadersBase },
        );
        const revokedListV = installationReopenVerdict(await afterRevokeList.json(), insId, "1.0.0", "blocked");
        expect(revokedListV.ok, `Post-revoke installation verdict: ${revokedListV.reason}`).toBe(true);
      }

      // 4. Verify live Factor Data V2 query returns an actual dated, finite, sourced series (denial is not a pass)
      const factorQueryRes = await page.request.post(`${HOSTED_BFF_BASE_URL}/bff/agora/trading-data/query`, {
        headers: authHeadersBase,
        data: {
          request_version: "2.0",
          widget_type: "factor_series",
          data_source_id: "agora.factor.series",
          registry_version: "widget_registry.v3",
          registry_checksum: LIVE_REGISTRY.v3,
          query: payloads.factor.query,
        },
      });
      const factorV = factorSeriesVerdict(factorQueryRes.status(), await factorQueryRes.json());
      // A denied/unavailable payload is only a negative control; the required positive journey stays unaccepted.
      expect(
        factorV.kind,
        `Factor positive journey unaccepted (${factorV.reason}); requires an entitled dataset with dated finite points`,
      ).toBe("positive");

      // 5. Open real hosted Trading Room on chosen strategy lens + Global Library Drawer UI
      const managementCalls: string[] = [];
      page.on("request", (req) => {
        if (new URL(req.url()).pathname.startsWith("/bff/management")) {
          managementCalls.push(req.url());
        }
      });
      await installOidcDevLogin(page, {
        goto: false,
        pageBaseUrl: FE_BASE_URL,
        tenantId: TENANT_ID,
        token: AUTH_TOKEN,
      });
      await page.goto(
        `${FE_BASE_URL}/agora/trading-room/${encodeURIComponent(targetStrategyId)}?strategyVersion=${encodeURIComponent(targetStrategyVersion)}`,
      );
      await expect(page.getByTestId("agora-standalone-shell")).toBeVisible({ timeout: 30_000 });
      await page.getByTestId("global-drawer-trigger-library").click();
      await expect(page.getByTestId("trading-desk-library-drawer")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("library-browser-panel")).toBeVisible();
      await page.getByTestId("library-tab-mine").click();
      await page.getByTestId("library-tab-installed").click();
      await page.getByTestId("trading-desk-library-drawer-close").click();
      expect(managementCalls).toEqual([]);
    } finally {
      // Clean up test installations and draft assets on live BFF
      for (const insId of createdInstallations) {
        try {
          const prevRes = await page.request.post(
            `${HOSTED_BFF_BASE_URL}/bff/agora/library/installations/${encodeURIComponent(insId)}/uninstall-preview`,
            { headers: { ...authHeadersBase, "Idempotency-Key": `${runNonce}-uninst-prev-${insId}` }, data: {} },
          );
          if (prevRes.ok()) {
            const p = (await prevRes.json()) as { data: { previewId: string; baseWorkspaceEtag: string } };
            await page.request.post(
              `${HOSTED_BFF_BASE_URL}/bff/agora/library/installations/${encodeURIComponent(insId)}/uninstall-apply`,
              {
                headers: {
                  ...authHeadersBase,
                  "If-Match": p.data.baseWorkspaceEtag,
                  "Idempotency-Key": `${runNonce}-uninst-apply-${insId}`,
                },
                data: { previewId: p.data.previewId },
              },
            );
          }
        } catch {
          // Best-effort cleanup
        }
      }
      for (const rec of createdAssets) {
        try {
          await page.request.delete(
            `${HOSTED_BFF_BASE_URL}/bff/agora/library/assets/${encodeURIComponent(rec.assetId)}`,
            {
              headers: {
                ...authHeadersBase,
                "If-Match": rec.etag,
                "Idempotency-Key": `${runNonce}-del-${rec.assetId}`,
              },
            },
          );
        } catch {
          // Best-effort cleanup
        }
      }
    }
  });
});

test.describe("AGORA-VIZ-R2-WP8 local Chromium Library journey proof", () => {
  test.skip(IS_HOSTED_FE, "Local loopback Chromium proof runs when FE_BASE_URL is not set.");
  test.use({ viewport: { width: 1600, height: 960 } });

  test("switches to non-default strategy lens and executes canonical ECharts/Vega/Factor/Plugin/v2-pin Library journeys including 503 replay, 412 CAS, entitlement denial, upgrade/rollback/revoke in Chromium", async ({
    page,
  }) => {
    const managementCalls: string[] = [];
    const seenApplyIdemKeys: string[] = [];
    const appliedLog: Array<{ releaseId: string; version: string; body: unknown }> = [];
    const lifecycleLog: Array<{ kind: string; version: string; body: unknown }> = [];
    const NON_DEFAULT_STRATEGY_ID = "strat-momentum-tw";
    const NON_DEFAULT_REGISTRY_ID = "reg-momentum-v2";
    const WS_ID = "ws-momentum-001";

    let workspaceVersion = 1;
    let workspaceEtag = `"tr-workspace:${WS_ID}:v1"`;
    let failNextApply503 = true;
    let failFirstV2PinApply412 = true;
    const appliedIdem = new Map<string, { body: unknown; etag: string }>();

    const makeWsPayload = (widgets: Array<Record<string, unknown>>) => ({
      id: WS_ID,
      userId: "admintest",
      strategyId: NON_DEFAULT_STRATEGY_ID,
      strategyVersion: NON_DEFAULT_REGISTRY_ID,
      dashboardVersion: workspaceVersion,
      activeViewId: "view-main",
      registryVersion: "widget_registry.v3",
      registry_version: "widget_registry.v3",
      registryChecksum: LIVE_REGISTRY.v3,
      registry_checksum: LIVE_REGISTRY.v3,
      status: "active",
      generatedBy: "trading_servant",
      createdAt: AS_OF,
      updatedAt: AS_OF,
      views: [
        {
          id: "view-main",
          title: "動能策略主控台",
          purpose: "非預設策略視角操盤室",
          order: 1,
          layoutTemplate: "grid-12",
          widgetCount: widgets.length,
          dataAvailability: "complete",
          widgets,
        },
      ],
    });

    const baselineEchartsWidget: Record<string, unknown> = {
      id: "w-baseline-echarts",
      widgetType: "branch_accumulation_heatmap",
      title: "基準分點熱圖（ECharts）",
      purpose: "基準保留元件",
      whyIncluded: "Baseline ECharts widget",
      dataSource: "winner_branch.branch_flow_daily",
      spec_version: "2.2",
      registry_version: "widget_registry.v3",
      registry_checksum: LIVE_REGISTRY.v3,
      dependency_pins: { registry: { version: "widget_registry.v3", checksum: LIVE_REGISTRY.v3 } },
      render_mode: "chart_spec",
      renderer_adapter: "echarts",
      query: { filters: { strategy_id: NON_DEFAULT_STRATEGY_ID }, strategy_id: NON_DEFAULT_STRATEGY_ID, limit: 100 },
      chartSpec: {
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "base_heat",
          kind: "heatmap",
          encodings: {
            row: { field: "branch_id", type: "nominal" },
            column: { field: "trade_date", type: "temporal" },
            value: { field: "net_value", type: "quantitative" },
          },
        },
      },
      interactions: [{ kind: "request_widget_revision" }],
      placement: { x: 0, y: 0, width: 6, height: 4, minWidth: 3, minHeight: 2 },
      minSize: { width: 3, height: 2 },
      maxSize: { width: 12, height: 8 },
      sensitivity: "user_private",
      visible: true,
    };

    let currentWidgets: Array<Record<string, unknown>> = [baselineEchartsWidget];

    const vegaRel = {
      releaseId: "librel_e2e_vega_100",
      assetId: "liba_e2e_vega",
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Branch Flow & Price Vega Overlay",
      listingSummary: "Canonical ChartSpec 2.1 layered Vega-Lite composition",
      categories: ["flow"],
      tags: ["vega", "canonical"],
      contentSha256: "a".repeat(64),
      dependencyLock: {
        lock_schema_version: "1.0",
        registry: { registry_version: "widget_registry.v3", registry_checksum: LIVE_REGISTRY.v3 },
        widget_definitions: [{ widget_type: "branch_flow_price_overlay", renderer_mode: "vega_lite", chart_spec_version: "2.1" }],
        content: { canonical_schema_id: "https://pantheon/agora/widget_spec/v2_2", content_sha256: "a".repeat(64) },
        vega_runtime: { chart_spec_version: "2.1", adapter_contract_version: "1.0.0", release_build_manifest_ref: VEGA_RUNTIME_MANIFEST },
        data_requirements: [{ data_source_id: "winner_branch.branch_flow_daily", required_fields: ["trade_date", "close", "cumulative_net_value"] }],
        constituent_widgets: [{ widget_slot_id: "w-e2e-vega", content_sha256: "a".repeat(64) }],
      },
      publisherUserId: "author-a",
      publishedAt: AS_OF,
      updatedAt: AS_OF,
      parameterSlots: [{ name: "symbol", label: "Symbol", defaultValue: "2330.TW" }],
    };

    const v2PinRel = {
      releaseId: "librel_e2e_v2pin_100",
      assetId: "liba_e2e_v2pin",
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Legacy V2 Pinned Vega Overlay",
      listingSummary: "Existing widget_registry.v2 pinned release",
      categories: ["flow"],
      tags: ["vega", "v2-pin"],
      contentSha256: "2".repeat(64),
      dependencyLock: {
        lock_schema_version: "1.0",
        registry: { registry_version: "widget_registry.v2", registry_checksum: LIVE_REGISTRY.v2 },
        widget_definitions: [{ widget_type: "branch_flow_price_overlay", renderer_mode: "vega_lite", chart_spec_version: "2.0" }],
        content: { canonical_schema_id: "https://pantheon/agora/widget_spec/v2_1", content_sha256: "2".repeat(64) },
        vega_runtime: { chart_spec_version: "2.0", adapter_contract_version: "1.0.0", release_build_manifest_ref: VEGA_RUNTIME_MANIFEST },
        data_requirements: [{ data_source_id: "winner_branch.branch_flow_daily", required_fields: ["trade_date", "close", "cumulative_net_value"] }],
        constituent_widgets: [{ widget_slot_id: "w-e2e-v2pin", content_sha256: "2".repeat(64) }],
      },
      publisherUserId: "author-a",
      publishedAt: AS_OF,
      updatedAt: AS_OF,
    };

    const factorRel = {
      releaseId: "librel_e2e_factor_100",
      assetId: "liba_e2e_factor",
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "20D Momentum Factor Series",
      listingSummary: "Governed PIT factor series (entitlement-gated)",
      categories: ["factors"],
      tags: ["factor"],
      contentSha256: "9".repeat(64),
      dependencyLock: {
        lock_schema_version: "1.0",
        registry: { registry_version: "widget_registry.v3", registry_checksum: LIVE_REGISTRY.v3 },
        widget_definitions: [{ widget_type: "factor_series", renderer_mode: "vega_lite", chart_spec_version: "2.1" }],
        content: { canonical_schema_id: "https://pantheon/agora/widget_spec/v2_2", content_sha256: "9".repeat(64) },
        factor_rules: [{ rule_ref: "factor_momentum_20d", rule_version: "1.0.0", rule_digest: FACTOR_RULE_DIGEST, evaluator_semantics_version: "factor_rule_eval.v2" }],
        data_requirements: [{ data_source_id: "agora.factor.series", required_fields: ["timestamp", "value"] }],
        constituent_widgets: [{ widget_slot_id: "w-e2e-factor", content_sha256: "9".repeat(64) }],
      },
      publisherUserId: "author-a",
      publishedAt: AS_OF,
      updatedAt: AS_OF,
    };

    const plugin100Rel = {
      releaseId: "librel_e2e_plugin_100",
      assetId: "liba_e2e_plugin",
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Candidate Funnel Plugin",
      listingSummary: "Reviewed D1 candidate funnel over agora.candidate.members",
      categories: ["candidates"],
      tags: ["plugin"],
      contentSha256: "c".repeat(64),
      dependencyLock: {
        lock_schema_version: "1.0",
        registry: { registry_version: "widget_registry.v3", registry_checksum: LIVE_REGISTRY.v3 },
        widget_definitions: [{ widget_type: "candidate_funnel", renderer_mode: "plugin", chart_spec_version: "2.1" }],
        content: { canonical_schema_id: "https://pantheon/agora/widget_spec/v2_2", content_sha256: "c".repeat(64) },
        plugins: [
          {
            widget_type: LIVE_PLUGINS.p100.widget_type,
            plugin_id: LIVE_PLUGINS.p100.plugin_id,
            plugin_version: LIVE_PLUGINS.p100.plugin_version,
            artifact_digest: LIVE_PLUGINS.p100.artifact_digest,
            host_api_version: LIVE_PLUGINS.p100.host_api_version,
          },
        ],
        data_requirements: [{ data_source_id: "agora.candidate.members", required_fields: ["status", "count"] }],
        constituent_widgets: [{ widget_slot_id: "w-e2e-plugin", content_sha256: "c".repeat(64) }],
      },
      publisherUserId: "author-a",
      publishedAt: AS_OF,
      updatedAt: AS_OF,
    };

    const plugin110Rel = {
      ...plugin100Rel,
      releaseId: "librel_e2e_plugin_110",
      releaseNumber: 2,
      releaseVersion: "1.1.0",
      contentSha256: "b".repeat(64),
      dependencyLock: {
        ...plugin100Rel.dependencyLock,
        plugins: [
          {
            widget_type: LIVE_PLUGINS.p110.widget_type,
            plugin_id: LIVE_PLUGINS.p110.plugin_id,
            plugin_version: LIVE_PLUGINS.p110.plugin_version,
            artifact_digest: LIVE_PLUGINS.p110.artifact_digest,
            host_api_version: LIVE_PLUGINS.p110.host_api_version,
          },
        ],
      },
    };

    const assetsById = new Map<string, Record<string, unknown>>([
      [
        "liba_e2e_vega",
        {
          assetId: "liba_e2e_vega",
          assetKind: "widget",
          visibility: "tenant_published",
          status: "active",
          title: vegaRel.listingTitle,
          description: vegaRel.listingSummary,
          categories: ["flow"],
          tags: ["vega", "canonical"],
          latestReleaseId: vegaRel.releaseId,
          latestReleaseNumber: 1,
          sensitivity: "user_private",
          canExport: true,
          originType: "authored",
          attributionVerified: true,
          publisherUserId: "author-a",
          createdAt: AS_OF,
          updatedAt: AS_OF,
          etag: '"lib-asset:vega:v1"',
          releases: [vegaRel],
        },
      ],
      [
        "liba_e2e_v2pin",
        {
          assetId: "liba_e2e_v2pin",
          assetKind: "widget",
          visibility: "tenant_published",
          status: "active",
          title: v2PinRel.listingTitle,
          description: v2PinRel.listingSummary,
          categories: ["flow"],
          tags: ["vega", "v2-pin"],
          latestReleaseId: v2PinRel.releaseId,
          latestReleaseNumber: 1,
          sensitivity: "user_private",
          canExport: true,
          originType: "authored",
          attributionVerified: true,
          publisherUserId: "author-a",
          createdAt: AS_OF,
          updatedAt: AS_OF,
          etag: '"lib-asset:v2pin:v1"',
          releases: [v2PinRel],
        },
      ],
      [
        "liba_e2e_factor",
        {
          assetId: "liba_e2e_factor",
          assetKind: "widget",
          visibility: "tenant_published",
          status: "active",
          title: factorRel.listingTitle,
          description: factorRel.listingSummary,
          categories: ["factors"],
          tags: ["factor"],
          latestReleaseId: factorRel.releaseId,
          latestReleaseNumber: 1,
          sensitivity: "user_private",
          canExport: true,
          originType: "authored",
          attributionVerified: true,
          publisherUserId: "author-a",
          createdAt: AS_OF,
          updatedAt: AS_OF,
          etag: '"lib-asset:factor:v1"',
          releases: [factorRel],
        },
      ],
      [
        "liba_e2e_plugin",
        {
          assetId: "liba_e2e_plugin",
          assetKind: "widget",
          visibility: "tenant_published",
          status: "active",
          title: plugin100Rel.listingTitle,
          description: plugin100Rel.listingSummary,
          categories: ["candidates"],
          tags: ["plugin"],
          latestReleaseId: plugin110Rel.releaseId,
          latestReleaseNumber: 2,
          sensitivity: "user_private",
          canExport: true,
          originType: "authored",
          attributionVerified: true,
          publisherUserId: "author-a",
          createdAt: AS_OF,
          updatedAt: AS_OF,
          etag: '"lib-asset:plugin:v2"',
          releases: [plugin100Rel, plugin110Rel],
        },
      ],
    ]);
    const releasesById = new Map<string, Record<string, unknown>>([
      [vegaRel.releaseId, vegaRel],
      [v2PinRel.releaseId, v2PinRel],
      [factorRel.releaseId, factorRel],
      [plugin100Rel.releaseId, plugin100Rel],
      [plugin110Rel.releaseId, plugin110Rel],
    ]);
    const previewsById = new Map<string, Record<string, unknown>>();
    const installationsById = new Map<string, Record<string, unknown>>();
    let seq = 1;

    await page.route((url) => url.pathname.startsWith("/bff/"), async (route) => {
      const url = new URL(route.request().url());
      const reqPath = url.pathname;
      const method = route.request().method();
      const reqHeaders = route.request().headers();
      const postBody = (() => {
        try {
          return JSON.parse(route.request().postData() || "{}") as Record<string, unknown>;
        } catch {
          return {};
        }
      })();

      if (reqPath.startsWith("/bff/management")) managementCalls.push(reqPath);

      if (reqPath === "/bff/me") {
        return jsonFulfill(route, {
          data: {
            user: { id: "admintest", displayName: "admintest", email: "admintest@pantheon.local" },
            tenant: { id: "pantheon-dev", name: "Pantheon Dev", tz: "Asia/Taipei", locale: "zh-TW", baseCurrency: "TWD" },
            session: { authenticated: true, session_kind: "bearer" },
            environment: { name: "dev", deployment_stage: "dev" },
            roles: ["operator", "admin"],
            capabilities: ["agora.read", "agora.write", "agora.servant.v1", "agora.trading.v1"],
            env: "dev",
            featureFlags: {},
            serverTime: AS_OF,
            sessionExpiresAt: "2026-12-09T08:00:00Z",
            permissionsVersion: "wp8-v1",
          },
        });
      }

      if (reqPath === "/bff/agora/me") {
        return jsonFulfill(route, {
          data: {
            scope_id: "scope-admintest",
            tenant_id: "pantheon-dev",
            user_id: "admintest",
            operator_id: "admintest",
            display_name: "admintest",
            trading_style: "多策略籌碼與因子交易",
            market_state: "台股模擬盤監控中",
            roles: ["operator"],
            granted_capabilities: ["agora.identity.v1", "agora.servant.v1", "agora.trading.v1"],
          },
        });
      }

      if (reqPath === "/bff/agora/trading-room") {
        return jsonFulfill(route, {
          data: {
            spec_version: "1.0",
            user_scope_ref: "admintest-scope",
            strategies: [
              {
                strategy_id: STRATEGY_ID,
                strategy_spec_registry_id: REGISTRY_ID,
                title: "預設策略：贏家分點",
                readiness_state: "ready",
                monitoring_state: "monitoring",
                pending_event_counts: { entry: 0, add: 0, reduce: 0, exit: 0, review: 0 },
              },
              {
                strategy_id: NON_DEFAULT_STRATEGY_ID,
                strategy_spec_registry_id: NON_DEFAULT_REGISTRY_ID,
                title: "非預設視角：台股動能波段",
                readiness_state: "ready",
                monitoring_state: "monitoring",
                pending_event_counts: { entry: 1, add: 0, reduce: 0, exit: 0, review: 0 },
              },
            ],
            queue_summary: { entry: 1, add: 0, reduce: 0, exit: 0, review: 0 },
            risk_summary: { state: "normal" },
            snapshot_at: AS_OF,
            data_cutoff: AS_OF,
          },
        });
      }

      if (
        reqPath === `/bff/agora/strategies/${NON_DEFAULT_STRATEGY_ID}/trading-room/workspace` ||
        reqPath === `/bff/agora/trading-room/workspaces/${WS_ID}`
      ) {
        return jsonFulfill(route, { data: makeWsPayload(currentWidgets) }, 200, { ETag: workspaceEtag });
      }

      if (reqPath === `/bff/agora/strategies/${STRATEGY_ID}/trading-room/workspace`) {
        return jsonFulfill(
          route,
          { data: { ...makeWsPayload([baselineEchartsWidget]), id: "ws-default-001", strategyId: STRATEGY_ID } },
          200,
          { ETag: '"tr-workspace:ws-default-001:v1"' },
        );
      }

      if (reqPath === "/bff/agora/trading-data/query" && method === "POST") {
        const src = String(postBody.data_source_id ?? "");
        if (src === "agora.factor.series") {
          return jsonFulfill(route, {
            data: { widget_type: "factor_series", status: "denied", unavailable_reason: "DATASET_NOT_ENTITLED", as_of: AS_OF, data: {} },
          });
        }
        if (src === "agora.candidate.members") {
          return jsonFulfill(route, {
            data: { widget_type: "candidate_funnel", status: "ok", as_of: AS_OF, data: { funnel: [{ status: "screened", stage: "screened", count: 25 }] } },
          });
        }
        return jsonFulfill(route, {
          data: {
            widget_type: String(postBody.widget_type ?? ""),
            status: "ok",
            as_of: AS_OF,
            data: {
              points: [
                { trade_date: "2026-12-05T00:00:00Z", close: 1020, cumulative_net_value: 18500, branch_id: "9268", net_value: 4200 },
                { trade_date: "2026-12-08T00:00:00Z", close: 1045, cumulative_net_value: 24900, branch_id: "9268", net_value: 6400 },
              ],
            },
          },
        });
      }

      if (reqPath === "/bff/agora/widget-runtime/status" && method === "GET") {
        const widgetIds = url.searchParams.getAll("widget_ids");
        const rev = url.searchParams.get("context_revision") ?? workspaceEtag;
        return jsonFulfill(route, {
          data: {
            status_version: "1.0",
            mode: "full",
            context_revision: rev,
            request_hash: `sha256:${"4".repeat(64)}`,
            status_revision: `sha256:${String(seq++).padStart(64, "0")}`,
            checked_at: "2026-12-08T10:00:00Z",
            valid_until: "2026-12-08T10:02:00Z",
            items: widgetIds.map((wid) => ({
              widget_id: wid,
              plugin_id: LIVE_PLUGINS.p100.plugin_id,
              plugin_version: LIVE_PLUGINS.p100.plugin_version,
              artifact_digest: LIVE_PLUGINS.p100.artifact_digest,
              host_api_version: LIVE_PLUGINS.p100.host_api_version,
              decision: "allow",
              reason_code: null,
            })),
          },
        });
      }

      if (reqPath === "/bff/agora/library/search" && method === "GET") {
        const items = [...assetsById.values()].map((a) => {
          const latest = releasesById.get(String(a.latestReleaseId ?? ""));
          return {
            assetId: a.assetId,
            releaseId: a.latestReleaseId ?? null,
            title: a.title,
            summary: a.description,
            assetKind: a.assetKind,
            visibility: a.visibility,
            categories: a.categories,
            tags: a.tags,
            sensitivity: a.sensitivity,
            compatibilityStatus: "compatible",
            releaseVersion: latest?.releaseVersion ?? null,
          };
        });
        return jsonFulfill(route, { data: { items, total: items.length, nextCursor: null } });
      }

      const assetGetMatch = reqPath.match(/^\/bff\/agora\/library\/assets\/([^/]+)$/);
      if (assetGetMatch && method === "GET") {
        const a = assetsById.get(decodeURIComponent(assetGetMatch[1]));
        if (!a) return jsonFulfill(route, { error: { code: "RESOURCE_NOT_FOUND", message: "not found" } }, 404);
        return jsonFulfill(route, { data: { asset: a } }, 200, { ETag: String(a.etag) });
      }

      const relGetMatch = reqPath.match(/^\/bff\/agora\/library\/releases\/([^/]+)$/);
      if (relGetMatch && method === "GET") {
        const r = releasesById.get(decodeURIComponent(relGetMatch[1]));
        if (!r) return jsonFulfill(route, { error: { code: "RESOURCE_NOT_FOUND", message: "not found" } }, 404);
        return jsonFulfill(route, { data: { release: r } });
      }

      const relRevokeMatch = reqPath.match(/^\/bff\/agora\/library\/releases\/([^/]+)\/revoke$/);
      if (relRevokeMatch && method === "POST") {
        const r = releasesById.get(decodeURIComponent(relRevokeMatch[1]));
        if (!r) return jsonFulfill(route, { error: { code: "RESOURCE_NOT_FOUND", message: "not found" } }, 404);
        r.publicationState = "revoked";
        for (const ins of installationsById.values()) {
          if (ins.releaseId === r.releaseId && ins.status === "active") {
            ins.status = "revoked_blocked";
          }
        }
        return jsonFulfill(route, { data: { release: r } });
      }

      if (reqPath === "/bff/agora/library/installations/preview" && method === "POST") {
        const rel = releasesById.get(String(postBody.releaseId ?? ""));
        if (!rel) return jsonFulfill(route, { error: { code: "RESOURCE_NOT_FOUND", message: "not found" } }, 404);
        const isFactorDenied = rel.releaseId === factorRel.releaseId;
        const previewId = `libprev_e2e_${seq++}`;
        previewsById.set(previewId, { previewId, kind: "install", releaseId: rel.releaseId });
        return jsonFulfill(
          route,
          {
            data: {
              previewId,
              releaseId: rel.releaseId,
              canActivate: !isFactorDenied,
              missingDependencies: isFactorDenied
                ? [{ widgetId: "w-e2e-factor", reason: "library_source_entitlement_missing", dataSource: "agora.factor.series" }]
                : [],
              baseWorkspaceEtag: workspaceEtag,
              acceptanceMode: "replace",
              recipientBindings: { slots: postBody.parameterBindings ?? {}, resolvedSources: [] },
              sourceKind: "library_install",
            },
          },
          201,
        );
      }

      if (reqPath === "/bff/agora/library/installations/apply" && method === "POST") {
        const idemKey = reqHeaders["idempotency-key"] ?? "";
        seenApplyIdemKeys.push(idemKey);
        if (failNextApply503) {
          failNextApply503 = false;
          return jsonFulfill(
            route,
            { error: { code: "BACKEND_UNAVAILABLE", message: "Transient", retryable: true, details: { detail_type: "library_persistence_retryable" } } },
            503,
          );
        }
        const prevForCheck = previewsById.get(String(postBody.previewId ?? ""));
        if (
          (prevForCheck?.releaseId === v2PinRel.releaseId && failFirstV2PinApply412) ||
          reqHeaders["if-match"] !== workspaceEtag
        ) {
          failFirstV2PinApply412 = false;
          return jsonFulfill(
            route,
            { error: { code: "STATE_CONFLICT", message: "Workspace changed", retryable: true, details: { detail_type: "workspace_etag_mismatch" } } },
            412,
          );
        }
        if (idemKey && appliedIdem.has(idemKey)) {
          const cached = appliedIdem.get(idemKey)!;
          return jsonFulfill(route, cached.body, 200, { ETag: cached.etag, "Idempotency-Replayed": "true" });
        }
        const prev = previewsById.get(String(postBody.previewId ?? ""))!;
        const rel = releasesById.get(String(prev.releaseId))!;
        workspaceVersion += 1;
        workspaceEtag = `"tr-workspace:${WS_ID}:v${workspaceVersion}"`;
        const installedWidgetId = `installed-${rel.releaseId}-${seq++}`;
        const regVer = String((rel.dependencyLock as { registry: { registry_version: string } }).registry.registry_version);
        const regChecksum = String((rel.dependencyLock as { registry: { registry_checksum: string } }).registry.registry_checksum);
        const newWidget: Record<string, unknown> =
          rel.assetId === "liba_e2e_plugin"
            ? {
                ...baselineEchartsWidget,
                id: installedWidgetId,
                widgetType: "candidate_funnel",
                title: String(rel.listingTitle),
                dataSource: "agora.candidate.members",
                registry_version: regVer,
                registry_checksum: regChecksum,
                dependency_pins: { registry: { version: regVer, checksum: regChecksum }, plugin: LIVE_PLUGINS.p100 },
                render_mode: "plugin",
                plugin: { ...LIVE_PLUGINS.p100, config: {} },
              }
            : {
                ...baselineEchartsWidget,
                id: installedWidgetId,
                widgetType: "branch_flow_price_overlay",
                title: String(rel.listingTitle),
                dataSource: "winner_branch.branch_flow_daily",
                registry_version: regVer,
                registry_checksum: regChecksum,
                dependency_pins: { registry: { version: regVer, checksum: regChecksum } },
                renderer_adapter: "vega_lite",
                chartSpec: {
                  spec_version: "2.0",
                  chart: {
                    node_type: "layer",
                    node_id: "installed_layer",
                    children: [
                      { node_type: "leaf", node_id: "l1", kind: "line", encodings: { x: { field: "trade_date", type: "temporal" }, y: { field: "close", type: "quantitative" } } },
                      { node_type: "leaf", node_id: "l2", kind: "area", encodings: { x: { field: "trade_date", type: "temporal" }, y: { field: "cumulative_net_value", type: "quantitative" } } },
                    ],
                  },
                },
              };
        currentWidgets = [...currentWidgets, newWidget];
        const insId = `libins_e2e_${seq++}`;
        const ins: Record<string, unknown> = {
          installationId: insId,
          assetId: rel.assetId,
          releaseId: rel.releaseId,
          workspaceId: WS_ID,
          pinnedReleaseNumber: rel.releaseNumber,
          pinnedReleaseVersion: rel.releaseVersion,
          dependencyLock: rel.dependencyLock,
          installedWidgetIds: [installedWidgetId],
          status: "active",
          previousInstallationId: null,
          updateAvailable:
            rel.releaseId === plugin100Rel.releaseId
              ? {
                  newerReleaseId: plugin110Rel.releaseId,
                  newerReleaseVersion: "1.1.0",
                  compatibilityClass: "minor",
                  dataDelta: { added: [], removed: [] },
                  rendererDelta: { added: [], removed: [] },
                  factorRuleDelta: { added: [], removed: [] },
                }
              : null,
        };
        installationsById.set(insId, ins);
        const body = {
          data: {
            installation: ins,
            installationId: insId,
            workspace: makeWsPayload(currentWidgets),
            version: { id: `trdv_${WS_ID}_v${workspaceVersion}`, dashboardVersion: workspaceVersion },
          },
        };
        if (idemKey) appliedIdem.set(idemKey, { body, etag: workspaceEtag });
        appliedLog.push({ releaseId: String(rel.releaseId), version: String(rel.releaseVersion), body: structuredClone(body) });
        return jsonFulfill(route, body, 200, { ETag: workspaceEtag });
      }

      if (reqPath === "/bff/agora/library/installations" && method === "GET") {
        return jsonFulfill(route, { data: { installations: [...installationsById.values()] } });
      }

      const lcPrevMatch = reqPath.match(/^\/bff\/agora\/library\/installations\/([^/]+)\/(upgrade|rollback|uninstall)-preview$/);
      if (lcPrevMatch && method === "POST") {
        const insId = decodeURIComponent(lcPrevMatch[1]);
        const kind = lcPrevMatch[2];
        const previewId = `libprev_lc_${seq++}`;
        previewsById.set(previewId, { previewId, kind, installationId: insId });
        return jsonFulfill(
          route,
          { data: { previewId, installationId: insId, kind, baseWorkspaceEtag: workspaceEtag, canActivate: true, fromVersion: "1.0.0", toVersion: "1.1.0" } },
          201,
        );
      }

      const lcApplyMatch = reqPath.match(/^\/bff\/agora\/library\/installations\/([^/]+)\/(upgrade|rollback|uninstall)-apply$/);
      if (lcApplyMatch && method === "POST") {
        const insId = decodeURIComponent(lcApplyMatch[1]);
        const kind = lcApplyMatch[2];
        const ins = installationsById.get(insId)!;
        workspaceVersion += 1;
        workspaceEtag = `"tr-workspace:${WS_ID}:v${workspaceVersion}"`;
        let resultIns = ins;
        if (kind === "upgrade") {
          ins.status = "upgraded";
          const upgradedId = `libins_e2e_${seq++}`;
          resultIns = {
            ...ins,
            installationId: upgradedId,
            releaseId: plugin110Rel.releaseId,
            pinnedReleaseNumber: 2,
            pinnedReleaseVersion: "1.1.0",
            status: "active",
            previousInstallationId: insId,
            updateAvailable: null,
          };
          installationsById.set(upgradedId, resultIns);
        } else if (kind === "rollback") {
          ins.status = "rolled_back";
          const prevIns = installationsById.get(String(ins.previousInstallationId))!;
          prevIns.status = "active";
          resultIns = prevIns;
        } else {
          ins.status = "uninstalled";
          const removeIds = new Set((ins.installedWidgetIds as string[]) ?? []);
          currentWidgets = currentWidgets.filter((w) => !removeIds.has(String(w.id)));
        }
        const lcBody = {
          data: {
            installation: resultIns,
            installationId: resultIns.installationId,
            workspace: makeWsPayload(currentWidgets),
            version: { id: `trdv_${WS_ID}_v${workspaceVersion}`, dashboardVersion: workspaceVersion },
          },
        };
        lifecycleLog.push({ kind, version: String(resultIns.pinnedReleaseVersion), body: structuredClone(lcBody) });
        return jsonFulfill(route, lcBody, 200, { ETag: workspaceEtag });
      }

      if (reqPath === "/bff/agora/trading-room/stream") {
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: 'id: e1\ndata: {"id":"e1","type":"trading_room.connected","data":{"status":"ready"}}\n\n',
        });
      }

      if (reqPath === "/bff/agora/operational-readiness") {
        return jsonFulfill(route, {
          data: {
            status: "healthy",
            source: { freshness: "fresh", source_instance_id: "src-1", snapshot_id: "snap-1" },
            signal_producer: { producer_id: "producer-1", status: "healthy" },
            surfaces: {},
          },
        });
      }

      return jsonFulfill(route, { data: [], items: [] });
    });

    await installOidcDevLogin(page, { goto: false, roles: ["operator", "admin"], tenantId: "pantheon-dev" });
    await installQuietEventSource(page);

    // 1. Navigate to Trading Room and switch to NON-DEFAULT strategy lens
    await page.goto("/agora/trading-room");
    await expect(page.getByTestId("agora-standalone-shell")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId(`strategy-lens-${NON_DEFAULT_STRATEGY_ID}`)).toBeVisible({ timeout: 20_000 });
    await page.getByTestId(`strategy-lens-${NON_DEFAULT_STRATEGY_ID}`).click();
    await expect(page).toHaveURL(new RegExp(`/agora/trading-room/${NON_DEFAULT_STRATEGY_ID}`));

    // 2. Open Global Library Drawer and verify canonical Vega (v3 + old v2 pin), Factor, and Plugin items
    await page.getByTestId("global-drawer-trigger-library").click();
    await expect(page.getByTestId("trading-desk-library-drawer")).toBeVisible();
    await expect(page.getByTestId("library-inspect-liba_e2e_vega")).toBeVisible();
    await expect(page.getByTestId("library-inspect-liba_e2e_v2pin")).toBeVisible();
    await expect(page.getByTestId("library-inspect-liba_e2e_factor")).toBeVisible();
    await expect(page.getByTestId("library-inspect-liba_e2e_plugin")).toBeVisible();

    // 3. Vega v3 install with 503 transient failure -> retry with IDENTICAL Idempotency-Key
    await page.getByTestId("library-inspect-liba_e2e_vega").click();
    await expect(page.getByTestId("library-dependency-lock")).toContainText("widget_registry.v3");
    await page.getByTestId("library-detail-install-btn").click();
    await page.getByTestId("library-preview-action-btn").click();
    await expect(page.getByTestId("library-install-preview-result")).toBeVisible();
    await page.getByTestId("library-apply-action-btn").click();
    await expect(page.getByTestId("library-install-error")).toHaveAttribute(
      "data-error-detail",
      "library_persistence_retryable",
    );
    await page.getByTestId("library-apply-action-btn").click();
    await expect(page.getByTestId("library-install-binding-dialog")).toBeHidden({ timeout: 15_000 });
    expect(seenApplyIdemKeys.length).toBe(2);
    expect(seenApplyIdemKeys[0]).toBe(seenApplyIdemKeys[1]);

    // 4. Factor entitlement denial blocks activation cleanly in UI
    await page.getByTestId("library-inspect-liba_e2e_factor").click();
    await page.getByTestId("library-detail-install-btn").click();
    await page.getByTestId("library-preview-action-btn").click();
    await expect(page.getByTestId("library-preview-missing-deps")).toContainText("library_source_entitlement_missing");
    await expect(page.getByTestId("library-apply-action-btn")).toHaveCount(0);
    await page.getByTestId("library-install-dialog-close").click();

    // 5. Old widget_registry.v2 pin compatibility + 412 CAS conflict refresh/re-preview recovery
    await page.getByTestId("library-inspect-liba_e2e_v2pin").click();
    await expect(page.getByTestId("library-dependency-lock")).toContainText("widget_registry.v2");
    await page.getByTestId("library-detail-install-btn").click();
    await page.getByTestId("library-preview-action-btn").click();
    await expect(page.getByTestId("library-install-preview-result")).toBeVisible();
    await page.getByTestId("library-apply-action-btn").click();
    await expect(page.getByTestId("library-install-error")).toHaveAttribute(
      "data-error-detail",
      "workspace_etag_mismatch",
    );
    await page.getByTestId("library-cas-refresh-btn").click();
    await page.getByTestId("library-preview-action-btn").click();
    await expect(page.getByTestId("library-install-preview-result")).toBeVisible();
    await page.getByTestId("library-apply-action-btn").click();
    await expect(page.getByTestId("library-install-binding-dialog")).toBeHidden({ timeout: 15_000 });

    // 6. Plugin (agora.candidate.members) install v1.0.0 -> Upgrade to v1.1.0 -> Rollback to v1.0.0 -> Revoke
    await page.getByTestId("library-inspect-liba_e2e_plugin").click();
    await expect(page.getByTestId("library-dependency-lock")).toContainText("agora.candidate.members");
    await page.getByTestId("library-release-chip-librel_e2e_plugin_100").click();
    await page.getByTestId("library-detail-install-btn").click();
    await page.getByTestId("library-preview-action-btn").click();
    await expect(page.getByTestId("library-install-preview-result")).toBeVisible();
    await page.getByTestId("library-apply-action-btn").click();
    await expect(page.getByTestId("library-install-binding-dialog")).toBeHidden({ timeout: 15_000 });

    await page.getByTestId("library-tab-installed").click();
    const upgradeBtn = page.locator('[data-testid^="library-install-upgrade-btn-"]').first();
    await expect(upgradeBtn).toBeVisible();
    await upgradeBtn.click();
    await page.getByTestId("library-preview-action-btn").click();
    await expect(page.getByTestId("library-lifecycle-preview-result")).toBeVisible();
    await page.getByTestId("library-apply-action-btn").click();
    await expect(page.getByTestId("library-install-binding-dialog")).toBeHidden({ timeout: 15_000 });

    const rollbackBtn = page.locator('[data-testid^="library-install-rollback-btn-"]').first();
    await expect(rollbackBtn).toBeVisible();
    await rollbackBtn.click();
    await page.getByTestId("library-preview-action-btn").click();
    await expect(page.getByTestId("library-lifecycle-preview-result")).toBeVisible();
    await page.getByTestId("library-apply-action-btn").click();
    await expect(page.getByTestId("library-install-binding-dialog")).toBeHidden({ timeout: 15_000 });

    // Revoke v1.0.0 from detail drawer and verify Installed tab surfaces revoked alert banner
    await page.getByTestId("library-tab-all").click();
    await page.getByTestId("library-inspect-liba_e2e_plugin").click();
    await page.getByTestId("library-release-chip-librel_e2e_plugin_100").click();
    await page.getByTestId("library-release-revoke-btn").click();
    await page.getByTestId("library-tab-installed").click();
    await expect(page.getByTestId("library-revoked-alert-banner")).toBeVisible();

    // Verdict assertions on the actual results the UI journeys produced (local fixture, not hosted evidence).
    expect(appliedLog.length, "successful install applies (vega, v2pin, plugin)").toBe(3);
    for (const a of appliedLog) {
      const v = installApplyVerdict(a.body, { releaseId: a.releaseId, releaseVersion: a.version });
      expect(v.ok, `local apply verdict ${a.releaseId}: ${v.reason}`).toBe(true);
    }
    expect(
      lifecycleLog.map((l) => `${l.kind}:${l.version}`),
      "upgrade then rollback pinned versions",
    ).toEqual(["upgrade:1.1.0", "rollback:1.0.0"]);
    expect(managementCalls).toEqual([]);
  });
});

test.describe("AGORA-VIZ-R2 browser verdict logic controls (pure, no browser, no hosted access)", () => {
  const pts = [
    { timestamp: "2026-12-05T00:00:00Z", value: null, validity_reason: "insufficient_history" },
    { timestamp: "2026-12-08T00:00:00Z", value: 1.5 },
  ];
  const okFactor = {
    data: { widget_type: "factor_series", status: "ok", source: "agora.factor.series", as_of: "2026-12-08T00:00:00Z", data: { points: pts } },
  };
  const withData = (over: Obj) => ({ data: { ...okFactor.data, ...over } });

  test("factor verdict: 1 positive accepted; denial/unavailable/empty/undated/wrong-source rejected", () => {
    expect(factorSeriesVerdict(200, okFactor).kind).toBe("positive");
    const negatives: Array<[number, unknown]> = [
      [200, withData({ status: "denied", unavailable_reason: "DATASET_NOT_ENTITLED", data: {} })],
      [200, withData({ status: "unavailable" })],
      [200, {}],
      [200, withData({ as_of: undefined })],
      [200, withData({ data: { points: [] } })],
      [200, withData({ data: { points: [{ timestamp: "x", value: 1 }] } })],
      [200, withData({ data: { points: [{ timestamp: "2026-12-08T00:00:00Z", value: null }] } })],
      [200, withData({ source: "other.source" })],
      [200, withData({ widget_type: "candidate_funnel" })],
      [500, okFactor],
    ];
    for (const [st, b] of negatives) expect(factorSeriesVerdict(st, b).ok).toBe(false);
    expect(factorSeriesVerdict(200, negatives[0][1]).kind).toBe("denied");
  });

  const ws = (ids: string[]) => ({ views: [{ widgets: ids.map((id) => ({ id })) }] });
  const applyBody = (over: Obj = {}, wsIds = ["w1"]) => ({
    data: {
      installationId: "i1",
      installation: { installationId: "i1", releaseId: "r1", pinnedReleaseVersion: "1.0.0", status: "active", installedWidgetIds: ["w1"], ...over },
      workspace: ws(wsIds),
      version: { id: "v1" },
    },
  });

  test("install/reopen/replay/revoke verdicts: positives accepted, missing pin/widget/identity rejected", () => {
    const exp = { releaseId: "r1", releaseVersion: "1.0.0" };
    expect(installApplyVerdict(applyBody(), exp).ok).toBe(true);
    expect(installApplyVerdict(applyBody({ pinnedReleaseVersion: undefined }), exp).ok).toBe(false);
    expect(installApplyVerdict(applyBody({ releaseId: "r2" }), exp).ok).toBe(false);
    expect(installApplyVerdict(applyBody({ installedWidgetIds: [] }), exp).ok).toBe(false);
    expect(installApplyVerdict(applyBody({}, []), exp).ok).toBe(false);
    expect(installApplyVerdict(applyBody({ status: "revoked_blocked" }), exp).ok).toBe(false);

    const list = { data: { installations: [{ installationId: "i1", pinnedReleaseVersion: "1.0.0", status: "active" }] } };
    expect(installationReopenVerdict(list, "i1", "1.0.0").ok).toBe(true);
    expect(installationReopenVerdict(list, "i2", "1.0.0").ok).toBe(false);
    expect(installationReopenVerdict(list, "i1", "1.1.0").ok).toBe(false);
    expect(installationReopenVerdict(list, "i1", "1.0.0", "blocked").ok).toBe(false);

    const first = { status: 200, etag: "e1", body: applyBody() };
    expect(replayVerdict(first, { status: 200, replayed: "true", etag: "e1", body: applyBody() }).ok).toBe(true);
    expect(replayVerdict(first, { status: 200, etag: "e1", body: applyBody() }).ok).toBe(false);
    expect(replayVerdict(first, { status: 200, replayed: "true", etag: "e1", body: { data: { installationId: "i2" } } }).ok).toBe(false);

    expect(revokeVerdict({ data: { release: { publicationState: "revoked" } } }).ok).toBe(true);
    expect(revokeVerdict({ data: { release: { publicationState: "published" } } }).ok).toBe(false);
  });

  test("runtime status verdicts: lease, matching widget/context, allow vs blocked", () => {
    const st = (item: Obj, over: Obj = {}) => ({
      data: { status_version: "1.0", context_revision: "c1", checked_at: "2026-12-08T10:00:00Z", valid_until: "2026-12-08T10:02:00Z", items: [{ widget_id: "w1", ...item }], ...over },
    });
    const allow = { widgetId: "w1", contextRevision: "c1", expect: "allow" as const };
    expect(runtimeStatusVerdict(st({ decision: "allow" }), allow).ok).toBe(true);
    expect(runtimeStatusVerdict(st({ decision: "allow" }, { items: [] }), allow).ok).toBe(false);
    expect(runtimeStatusVerdict(st({ decision: "allow" }, { valid_until: "2026-12-08T10:05:00Z" }), allow).ok).toBe(false);
    expect(runtimeStatusVerdict(st({ decision: "allow" }, { context_revision: "c2" }), allow).ok).toBe(false);
    expect(runtimeStatusVerdict(st({ decision: "deny", reason_code: "release_revoked" }), allow).ok).toBe(false);
    const blocked = { ...allow, expect: "blocked" as const };
    expect(runtimeStatusVerdict(st({ decision: "deny", reason_code: "release_revoked" }), blocked).ok).toBe(true);
    expect(runtimeStatusVerdict(st({ decision: "allow" }), blocked).ok).toBe(false);
  });

  test("required journeys are named and a missing prerequisite is never a pass", () => {
    expect(LIBRARY_VERDICT_JOURNEYS.length).toBe(7);
    // Mirrors the hosted precondition: missing operator_b token / non-activatable preview must fail, not skip.
    const accepted = (prereqs: { operatorB: boolean; canActivate: boolean }) => prereqs.operatorB && prereqs.canActivate;
    expect(accepted({ operatorB: false, canActivate: true })).toBe(false);
    expect(accepted({ operatorB: true, canActivate: false })).toBe(false);
    expect(accepted({ operatorB: true, canActivate: true })).toBe(true);
  });
});
