/**
 * FE-AGORA-SCROLL-OWNERS-20261201 — recorded-fixture browser proof.
 *
 * Real Chromium (real scrollbars: --hide-scrollbars is dropped) against the
 * built SPA. Every /bff/* read is answered from responses recorded on hosted
 * dev (e2e/fixtures/agora-workshop-scroll-20261201.json); nothing reaches a
 * hosted service. Design authority: Agora.dc.html sets the shell to 100vh with
 * overflow hidden, the top bar and tabs never scroll and each pane scrolls on
 * its own; V10 pins a compact composer at the bottom of the conversation.
 *
 * Checks:
 *   1. The document never scrolls on the four Agora pages (documentElement,
 *      not body: an sr-only label with no positioned ancestor once made
 *      documentElement 1302 px tall while body stayed at the viewport).
 *   2. The tab bar has no vertical overflow and computes overflow-y hidden;
 *      the active underline stays visible; below 900 px it still scrolls sideways.
 *   3. Absolutely positioned descendants are contained by the shell.
 *   4. Workshop session: main does not scroll; the conversation and the
 *      completeness rail scroll on their own; header and composer stay put.
 *   5. Composer input and submit are on screen with every scroll at 0.
 *   6. The optional composer tools are one click away on desktop.
 *   7. Below 900 px: one active pane and the narrow options toggle.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page, type Route } from "@playwright/test";
import { installOidcDevLogin } from "./helpers/auth";
import { installQuietEventSource } from "./helpers/sse";

const TASK_ID = "FE-AGORA-SCROLL-OWNERS-20261201";
const SHORT_TASK_ID = "FE-AGORA-SHORT-VIEWPORT-PAGE-SCROLL-20261209";
const EVIDENCE_DIR = `docs/deployment/evidence/${SHORT_TASK_ID}/screenshots`;
const SCREENSHOTS = process.env.AGORA_SCROLL_OWNERS_SCREENSHOTS !== "0";

type RecordedResponse = {
  method: string;
  path: string;
  query: string;
  status: number;
  body: unknown;
};
type Fixture = { workshop_id: string; responses: RecordedResponse[] };

const FIXTURE = JSON.parse(
  readFileSync(new URL("./fixtures/agora-workshop-scroll-20261201.json", import.meta.url), "utf8"),
) as Fixture;
const WORKSHOP_ID = FIXTURE.workshop_id;

const PAGES = [
  { name: "workshop-session", path: `/agora/strategy-workshop/${WORKSHOP_ID}`, ready: "servant-composer-input" },
  { name: "workshop-list", path: "/agora/strategy-workshop", ready: "trading-desk-main" },
  { name: "trading-room", path: "/agora/trading-room", ready: "trading-desk-main" },
  { name: "strategy-performance", path: "/agora/strategy-performance", ready: "trading-desk-main" },
] as const;

// Tall viewports keep the never-scroll shell (FE-AGORA-SCROLL-OWNERS-20261201).
const DESKTOP_SIZES = [
  { width: 1600, height: 960 },
  { width: 1920, height: 960 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
] as const;

// Short viewports (FE-AGORA-SHORT-VIEWPORT-PAGE-SCROLL-20261209): the document scrolls.
const SHORT_SIZES = [
  { width: 1280, height: 632 },
  { width: 1272, height: 636 },
  { width: 1366, height: 657 },
  { width: 1440, height: 700 },
] as const;

// 1272x636 stays in the session test: it is now a short viewport, so the
// document is scrolled to its end first and every other assertion is kept.
const SESSION_SIZES = [
  { width: 1272, height: 636, minConversation: 300, short: true },
  { width: 1600, height: 960, minConversation: 400, short: false },
] as const;

function recordedFor(method: string, path: string, query: string): RecordedResponse | undefined {
  const sameRoute = FIXTURE.responses.filter((item) => item.method === method && item.path === path);
  return sameRoute.find((item) => item.query === query) ?? sameRoute[0];
}

async function installRecordedBff(page: Page): Promise<{ unmatched: string[] }> {
  const state = { unmatched: [] as string[] };
  await page.route((url) => url.pathname.startsWith("/bff/"), async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith("/stream")) {
      return route.fulfill({ status: 200, contentType: "text/event-stream", headers: { "Cache-Control": "no-cache" }, body: "" });
    }
    const recorded = recordedFor(request.method(), url.pathname, url.search);
    if (!recorded) {
      state.unmatched.push(`${request.method()} ${url.pathname}`);
      return route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "RESOURCE_NOT_FOUND", message: "not in the recorded fixture" } }),
      });
    }
    return route.fulfill({ status: recorded.status, contentType: "application/json", body: JSON.stringify(recorded.body) });
  });
  // The hosted admintest session is write-enabled; match it so the composer
  // renders its normal (not read-only) shape. No write is submitted here.
  await page.addInitScript(() => {
    window.sessionStorage.setItem("pantheon.e2e.realWrites", "true");
  });
  // Registered after the fixture so the loopback session answers /bff/me.
  await installOidcDevLogin(page, { goto: false, roles: ["operator", "viewer"], tenantId: "tenant-dev" });
  await installQuietEventSource(page);
  return state;
}

async function openPage(page: Page, path: string, readyTestId: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByTestId("agora-standalone-shell")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId(readyTestId)).toBeVisible({ timeout: 30_000 });
  // Let the recorded reads settle (cards, readiness, eligibility, context).
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
}

type ShellMetrics = {
  documentScrollHeight: number;
  bodyScrollHeight: number;
  viewportHeight: number;
  tabBar: { scrollHeight: number; clientHeight: number; overflowX: string; overflowY: string };
  activeUnderline: { borderBottomWidth: string; bottom: number; tabBarBottom: number } | null;
  uncontainedAbsolute: string[];
};

async function shellMetrics(page: Page): Promise<ShellMetrics> {
  return page.evaluate(() => {
    const scroller = document.scrollingElement ?? document.documentElement;
    const shell = document.querySelector<HTMLElement>('[data-testid="agora-standalone-shell"]');
    const tabBar = document.querySelector<HTMLElement>('[data-testid="trading-desk-tab-bar"]');
    if (!shell || !tabBar) throw new Error("Agora shell or tab bar was not rendered");
    const active = tabBar.querySelector<HTMLElement>('button[aria-current="page"]');
    const tabStyle = getComputedStyle(tabBar);
    // Any absolutely positioned element inside the shell whose containing
    // block is outside the shell can grow the document.
    const uncontainedAbsolute = Array.from(shell.querySelectorAll<HTMLElement>("*"))
      .filter((el) => getComputedStyle(el).position === "absolute")
      .filter((el) => {
        const parent = el.offsetParent;
        return !parent || !(parent === shell || shell.contains(parent));
      })
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`.slice(0, 120));
    return {
      documentScrollHeight: scroller.scrollHeight,
      bodyScrollHeight: document.body.scrollHeight,
      viewportHeight: window.innerHeight,
      tabBar: {
        scrollHeight: tabBar.scrollHeight,
        clientHeight: tabBar.clientHeight,
        overflowX: tabStyle.overflowX,
        overflowY: tabStyle.overflowY,
      },
      activeUnderline: active
        ? {
            borderBottomWidth: getComputedStyle(active).borderBottomWidth,
            bottom: active.getBoundingClientRect().bottom,
            tabBarBottom: tabBar.getBoundingClientRect().top + tabBar.clientTop + tabBar.clientHeight,
          }
        : null,
      uncontainedAbsolute,
    };
  });
}

function expectShellContained(metrics: ShellMetrics, label: string): void {
  expect(metrics.documentScrollHeight, `${label}: document must not scroll`).toBeLessThanOrEqual(metrics.viewportHeight + 1);
  expect(metrics.bodyScrollHeight, `${label}: body must not scroll`).toBeLessThanOrEqual(metrics.viewportHeight + 1);
  expect(metrics.tabBar.overflowY, `${label}: tab bar overflow-y`).toBe("hidden");
  expect(metrics.tabBar.scrollHeight, `${label}: tab bar vertical overflow`).toBeLessThanOrEqual(metrics.tabBar.clientHeight);
  expect(metrics.activeUnderline, `${label}: active tab`).not.toBeNull();
  expect(metrics.activeUnderline!.borderBottomWidth, `${label}: active underline`).toBe("2px");
  // The underline sits fully inside the tab bar's visible (clipped) box.
  expect(metrics.activeUnderline!.bottom, `${label}: underline not clipped`).toBeLessThanOrEqual(metrics.activeUnderline!.tabBarBottom + 0.5);
  expect(metrics.uncontainedAbsolute, `${label}: absolute descendants escape the shell`).toEqual([]);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENSHOTS) return;
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE_DIR}/${name}.png`, fullPage: false });
}

type Box = { top: number; bottom: number; height: number };

async function boxOf(page: Page, testId: string): Promise<Box> {
  const box = await page.getByTestId(testId).evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, height: rect.height };
  });
  return box;
}

// Real scrollbars, as an operator sees them (headless Chromium hides them by default).
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] }, locale: "zh-TW" });

test.describe(`${TASK_ID} recorded-fixture scroll owners`, () => {

  for (const size of DESKTOP_SIZES) {
    test(`four Agora pages never scroll the document and the tab bar never scrolls at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      const bff = await installRecordedBff(page);
      for (const target of PAGES) {
        await openPage(page, target.path, target.ready);
        const metrics = await shellMetrics(page);
        test.info().annotations.push({ type: `shell-${target.name}`, description: JSON.stringify(metrics) });
        expectShellContained(metrics, `${target.name}@${size.width}x${size.height}`);
      }
      // Paths the recorded capture never saw are answered 404 (logged for evidence).
      test.info().annotations.push({ type: "unmatched-bff", description: [...new Set(bff.unmatched)].join(", ") || "none" });
    });
  }

  for (const size of SESSION_SIZES) {
    test(`workshop session panes own their scrolling at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await installRecordedBff(page);
      await openPage(page, `/agora/strategy-workshop/${WORKSHOP_ID}`, "servant-composer-input");
      await expect(page.getByTestId("workshop-cards-list")).toBeVisible();
      const scrollDocumentToEnd = async () => {
        await page.evaluate(() => { document.scrollingElement!.scrollTop = document.scrollingElement!.scrollHeight; });
        await page.waitForTimeout(100);
      };
      if (size.short) await scrollDocumentToEnd();

      const layout = await page.evaluate(() => {
        const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
        const main = q("trading-desk-main");
        const conversation = q("workshop-conversation");
        // Older builds have no test id on the rail scroller; use its first child.
        const railScroll = document.querySelector<HTMLElement>('[data-testid="completeness-rail-scroll"]')
          ?? document.querySelector<HTMLElement>('[data-testid="completeness-rail"] > div')!;
        const scrollers = [main, conversation, railScroll];
        return {
          main: { scrollHeight: main.scrollHeight, clientHeight: main.clientHeight, bottom: main.getBoundingClientRect().bottom },
          conversation: {
            overflowY: getComputedStyle(conversation).overflowY,
            height: conversation.getBoundingClientRect().height,
          },
          rail: {
            overflowY: getComputedStyle(railScroll).overflowY,
            bottom: q("completeness-rail").getBoundingClientRect().bottom,
          },
          allScrollTopsZero: scrollers.every((el) => el.scrollTop === 0),
          documentScrollTop: document.scrollingElement!.scrollTop,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        };
      });
      test.info().annotations.push({ type: "session-layout", description: JSON.stringify(layout) });
      expect(layout.main.scrollHeight, "trading-desk-main must not scroll the session").toBeLessThanOrEqual(layout.main.clientHeight + 1);
      expect(layout.conversation.overflowY).toBe("auto");
      expect(layout.conversation.height, "conversation height").toBeGreaterThanOrEqual(size.minConversation);
      expect(layout.rail.overflowY).toBe("auto");
      expect(layout.rail.bottom, "completeness rail stays inside main").toBeLessThanOrEqual(layout.main.bottom + 1);
      expect(layout.allScrollTopsZero).toBe(true);
      if (size.short) expect(layout.documentScrollTop, "short viewport: document is scrolled to the work area").toBeGreaterThan(0);
      else expect(layout.documentScrollTop).toBe(0);

      // Composer input and submit are fully on screen with every scroll at 0.
      for (const id of ["servant-composer-input", "servant-composer-submit"]) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box, id).not.toBeNull();
        expect(box!.y, `${id} top`).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height, `${id} bottom`).toBeLessThanOrEqual(layout.viewport.height);
        expect(box!.x + box!.width, `${id} right`).toBeLessThanOrEqual(layout.viewport.width);
      }
      // Submit is blocked on an empty draft and its reason sits right under the input row.
      await expect(page.getByTestId("servant-composer-submit")).toBeDisabled();
      const reason = page.getByTestId("servant-composer-submit-disabled-reason");
      await expect(reason).toBeVisible();
      const reasonBox = await boxOf(page, "servant-composer-submit-disabled-reason");
      const rowBox = await boxOf(page, "servant-composer-input-row");
      expect(reasonBox.top - rowBox.bottom, "reason is next to the submit row").toBeLessThanOrEqual(12);
      expect(reasonBox.bottom).toBeLessThanOrEqual(layout.viewport.height);

      await shot(page, `workshop-session-${size.width}x${size.height}`);

      // Scrolling the conversation and the rail moves neither the header nor the composer.
      const headerBefore = await boxOf(page, "strategy-workshop-runtime-header");
      const composerBefore = await boxOf(page, "servant-composer");
      const scrolled = await page.evaluate(() => {
        const conversation = document.querySelector<HTMLElement>('[data-testid="workshop-conversation"]')!;
        const rail = (document.querySelector<HTMLElement>('[data-testid="completeness-rail-scroll"]')
          ?? document.querySelector<HTMLElement>('[data-testid="completeness-rail"] > div'))!;
        const main = document.querySelector<HTMLElement>('[data-testid="trading-desk-main"]')!;
        conversation.scrollTop = conversation.scrollHeight;
        rail.scrollTop = rail.scrollHeight;
        return {
          conversationOverflows: conversation.scrollHeight > conversation.clientHeight,
          conversationScrollTop: conversation.scrollTop,
          railOverflows: rail.scrollHeight > rail.clientHeight,
          railScrollTop: rail.scrollTop,
          mainScrollTop: main.scrollTop,
          documentScrollTop: document.scrollingElement!.scrollTop,
        };
      });
      if (scrolled.conversationOverflows) expect(scrolled.conversationScrollTop).toBeGreaterThan(0);
      if (scrolled.railOverflows) expect(scrolled.railScrollTop).toBeGreaterThan(0);
      expect(scrolled.mainScrollTop).toBe(0);
      if (size.short) expect(scrolled.documentScrollTop, "pane scrolling leaves the document in place").toBe(layout.documentScrollTop);
      else expect(scrolled.documentScrollTop).toBe(0);
      expect(await boxOf(page, "strategy-workshop-runtime-header")).toEqual(headerBefore);
      expect(await boxOf(page, "servant-composer")).toEqual(composerBefore);
      // Mouse wheel over the conversation is consumed by the conversation.
      await page.getByTestId("workshop-conversation").hover();
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => document.querySelector<HTMLElement>('[data-testid="trading-desk-main"]')!.scrollTop)).toBe(0);
      if (size.short) await scrollDocumentToEnd();
      test.info().annotations.push({ type: "pane-overflow", description: JSON.stringify(scrolled) });

      // The optional tools are one click away and stay inside the conversation pane.
      const tools = page.getByTestId("workshop-composer-tools");
      await expect(tools).toBeHidden();
      await expect(page.getByTestId("workshop-composer-options-toggle")).toBeHidden();
      const toggle = page.getByTestId("workshop-composer-tools-toggle");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      for (const id of ["context-bar", "mode-selector", "participant-picker", "research-plan-panel", "workshop-deliberative-meetings", "workshop-command-buttons"]) {
        await expect(page.getByTestId(id), id).toBeAttached();
        await page.getByTestId(id).scrollIntoViewIfNeeded();
        await expect(page.getByTestId(id), id).toBeVisible();
      }
      const openMain = await page.evaluate(() => {
        const main = document.querySelector<HTMLElement>('[data-testid="trading-desk-main"]')!;
        return { scrollHeight: main.scrollHeight, clientHeight: main.clientHeight, documentScrollHeight: document.scrollingElement!.scrollHeight };
      });
      expect(openMain.scrollHeight).toBeLessThanOrEqual(openMain.clientHeight + 1);
      if (!size.short) expect(openMain.documentScrollHeight).toBeLessThanOrEqual(size.height + 1);
      if (size.short) await scrollDocumentToEnd();
      for (const id of ["servant-composer-input", "servant-composer-submit", "servant-composer-submit-disabled-reason"]) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box, `${id} with tools open`).not.toBeNull();
        expect(box!.y + box!.height, `${id} bottom with tools open`).toBeLessThanOrEqual(size.height);
      }
      await shot(page, `workshop-session-tools-open-${size.width}x${size.height}`);
      await toggle.click();
      await expect(tools).toBeHidden();
    });
  }


  // The list layout needs a selected workshop: the live tab shows the selector
  // beside the selected workshop's runtime.
  async function openListWithSelectedWorkshop(page: Page): Promise<void> {
    await openPage(page, "/agora/strategy-workshop", "trading-desk-main");
    const selected = page.getByTestId("selected-workshop-runtime");
    if (!(await selected.isVisible().catch(() => false))) {
      const first = page.locator('[data-testid="workshop-list"] [data-testid^="workshop-item-"], [data-testid="workshop-selector"] [data-testid^="workshop-item-"]').first();
      if ((await first.count()) > 0) await first.click();
    }
    await expect(page.getByTestId("selected-workshop-runtime")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("workshop-conversation")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(300);
  }

  for (const size of DESKTOP_SIZES) {
    test(`tall viewport ${size.width}x${size.height}: no document scroll and the workshop conversation is at least 400 px`, async ({ page }) => {
      await page.setViewportSize(size);
      await installRecordedBff(page);
      await openListWithSelectedWorkshop(page);
      for (const layout of ["list", "session"] as const) {
        if (layout === "session") await openPage(page, `/agora/strategy-workshop/${WORKSHOP_ID}`, "servant-composer-input");
        const metrics = await shellMetrics(page);
        expectShellContained(metrics, `${layout}@${size.width}x${size.height}`);
        const conversation = await boxOf(page, "workshop-conversation");
        expect(conversation.height, `${layout} conversation height`).toBeGreaterThanOrEqual(400);
        if (size.width === 1920) await shot(page, `workshop-${layout}-${size.width}x${size.height}`);
      }
    });
  }

  for (const size of SHORT_SIZES) {
    for (const target of PAGES) {
      test(`short viewport ${size.width}x${size.height}: ${target.name} scrolls the page and the work area fills one screen`, async ({ page }) => {
        await page.setViewportSize(size);
        await installRecordedBff(page);
        if (target.name === "workshop-list") await openListWithSelectedWorkshop(page);
        else await openPage(page, target.path, target.ready);

        const before = await shellMetrics(page);
        expect(before.documentScrollHeight, "the document is taller than the viewport").toBeGreaterThan(before.viewportHeight + 1);
        expect(before.tabBar.overflowY).toBe("hidden");
        expect(before.tabBar.scrollHeight).toBeLessThanOrEqual(before.tabBar.clientHeight);
        expect(before.uncontainedAbsolute).toEqual([]);
        const bar = await boxOf(page, "trading-desk-command-bar");
        if (size.width >= 1280) expect(bar.height, "command bar height").toBeLessThanOrEqual(131);
        await shot(page, `${target.name}-${size.width}x${size.height}-top`);

        // Wheel over the command bar scrolls the document.
        await page.getByTestId("trading-desk-command-bar").hover();
        await page.mouse.wheel(0, 2000);
        await page.waitForTimeout(250);
        const scrolled = await page.evaluate(() => {
          const scroller = document.scrollingElement!;
          const main = document.querySelector<HTMLElement>('[data-testid="trading-desk-main"]')!;
          const rect = main.getBoundingClientRect();
          return {
            top: scroller.scrollTop,
            atEnd: scroller.scrollTop + window.innerHeight >= scroller.scrollHeight - 1,
            mainHeight: rect.height,
            mainTop: rect.top,
            mainBottom: rect.bottom,
            vh: window.innerHeight,
          };
        });
        expect(scrolled.top, "wheel over the command bar moves the document").toBeGreaterThan(0);
        expect(scrolled.atEnd, "document reached its end").toBe(true);
        expect(scrolled.mainHeight, "work area height").toBeGreaterThanOrEqual(scrolled.vh - 48);
        expect(scrolled.mainTop, "work area top inside viewport").toBeGreaterThanOrEqual(-0.5);
        expect(scrolled.mainBottom, "work area bottom inside viewport").toBeLessThanOrEqual(scrolled.vh + 1);

        if (target.name === "workshop-list" || target.name === "workshop-session") {
          // Composer fully on screen; conversation at least 300 px.
          for (const id of ["servant-composer-input", "servant-composer-submit"]) {
            const box = await page.getByTestId(id).boundingBox();
            expect(box, id).not.toBeNull();
            expect(box!.y, `${id} top`).toBeGreaterThanOrEqual(0);
            expect(box!.y + box!.height, `${id} bottom`).toBeLessThanOrEqual(size.height + 0.5);
          }
          expect((await boxOf(page, "workshop-conversation")).height, "conversation height").toBeGreaterThanOrEqual(size.height === 632 ? 300 : 250);
          // Only the document and the three panes own a vertical scrollbar.
          const owners = await page.evaluate(() => {
            const allowed = new Set(["workshop-selector", "workshop-conversation", "completeness-rail-scroll"]);
            return Array.from(document.querySelectorAll<HTMLElement>("body *"))
              .filter((el) => {
                const cs = getComputedStyle(el);
                if (!/(auto|scroll)/.test(cs.overflowY) || el.scrollHeight <= el.clientHeight + 1) return false;
                if (el.closest('[role="dialog"]')) return false;
                return !allowed.has(el.getAttribute("data-testid") ?? "");
              })
              .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute("data-testid") ?? el.className}]`.slice(0, 120));
          });
          expect(owners, "unexpected vertical scroll owners").toEqual([]);
        }
        await shot(page, `${target.name}-${size.width}x${size.height}-scrolled`);

        // Scrolling back shows the whole command bar again.
        await page.getByTestId("trading-desk-command-bar").evaluate((el) => el.scrollIntoView());
        await page.evaluate(() => { document.scrollingElement!.scrollTop = 0; });
        const barBack = await boxOf(page, "trading-desk-command-bar");
        expect(barBack.top).toBeGreaterThanOrEqual(0);
        expect(barBack.bottom).toBeLessThanOrEqual(size.height);
      });
    }
  }

  test("short viewport 1280x632: first command-bar row does not wrap and wheel chains from the conversation to the page", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 632 });
    await installRecordedBff(page);
    await openListWithSelectedWorkshop(page);
    const row = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('[data-testid="trading-desk-command-bar"]')!;
      const tops = ["trading-desk-sign-out", "global-drawer-trigger-library"].map((id) => bar.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.getBoundingClientRect().top);
      const brand = bar.querySelector<HTMLElement>("span")!.getBoundingClientRect().top;
      return { tops, brand, height: bar.getBoundingClientRect().height };
    });
    for (const top of row.tops) expect(Math.abs(top - row.brand), "trigger on the brand row").toBeLessThan(12);
    expect(row.height).toBeLessThanOrEqual(131);

    // Wheel inside the conversation scrolls it first, then the document.
    const convo = page.getByTestId("workshop-conversation");
    await convo.hover();
    await page.mouse.wheel(0, 150);
    await page.waitForTimeout(250);
    const first = await page.evaluate(() => ({
      convo: document.querySelector<HTMLElement>('[data-testid="workshop-conversation"]')!.scrollTop,
      page: document.scrollingElement!.scrollTop,
    }));
    expect(first.convo, "conversation consumes the first wheel").toBeGreaterThan(0);
    expect(first.page, "document waits while the conversation can scroll").toBe(0);
    for (let i = 0; i < 12; i += 1) {
      await page.mouse.wheel(0, 400);
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(250);
    const end = await page.evaluate(() => {
      const c = document.querySelector<HTMLElement>('[data-testid="workshop-conversation"]')!;
      return { convoAtEnd: c.scrollTop + c.clientHeight >= c.scrollHeight - 1, page: document.scrollingElement!.scrollTop };
    });
    expect(end.convoAtEnd, "conversation reached its end").toBe(true);
    expect(end.page, "document scrolls once the conversation is at its end").toBeGreaterThan(0);
  });

  test("below 900 px the narrow workshop behaviour is unchanged and the tab bar scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installRecordedBff(page);
    await openPage(page, `/agora/strategy-workshop/${WORKSHOP_ID}`, "servant-composer-input");
    expectShellContained(await shellMetrics(page), "workshop-session@390x844");
    const tabBar = page.getByTestId("trading-desk-tab-bar");
    await expect(tabBar).toHaveCSS("overflow-x", "auto");

    // One active pane.
    await expect(page.getByTestId("workshop-mobile-pane-selector")).toBeVisible();
    await expect(page.getByTestId("workshop-conversation-pane")).toBeVisible();
    await expect(page.getByTestId("completeness-rail")).toBeHidden();
    // The desktop disclosure does nothing here; the narrow options toggle does.
    await expect(page.getByTestId("workshop-composer-tools-toggle")).toBeHidden();
    await expect(page.getByTestId("workshop-composer-tools")).toBeVisible();
    const options = page.getByTestId("workshop-composer-options");
    await expect(options).toHaveAttribute("data-mobile-collapsed", "true");
    await expect(options).toBeHidden();
    const optionsToggle = page.getByTestId("workshop-composer-options-toggle");
    await optionsToggle.click();
    await expect(optionsToggle).toHaveAttribute("aria-expanded", "true");
    await expect(options).toBeVisible();
    await page.getByRole("button", { name: "Next question & readiness" }).click();
    await expect(page.getByTestId("completeness-rail")).toBeVisible();
    await expect(page.getByTestId("workshop-conversation-pane")).toBeHidden();
    await shot(page, "workshop-session-390x844");
  });
});
