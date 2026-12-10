/**
 * FE-AGORA-WIDGET-MENU-AND-1280-GRID-20261210 — real-pointer browser proof.
 *
 * Real Chromium with real scrollbars against the built SPA. Every /bff/* read is
 * answered from recorded hosted-dev responses; the desk workspace is the shape
 * the BFF serves from workspaces/lookup, with the id, placement and ETag read on
 * hosted dev on 2026-12-10. The layout PATCH is applied to that in-memory
 * workspace; nothing reaches a hosted service.
 *
 * All edits are driven with page.mouse (move / down / up), never fireEvent,
 * locator.click or dispatchEvent: both defects this covers are invisible to
 * synthetic clicks.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { installOidcDevLogin } from "./helpers/auth";
import { installQuietEventSource } from "./helpers/sse";

const TASK_ID = "FE-AGORA-WIDGET-MENU-AND-1280-GRID-20261210";
const EVIDENCE_DIR = `docs/deployment/evidence/${TASK_ID}/screenshots`;
const SCREENSHOTS = process.env.AGORA_GRID_POINTER_SCREENSHOTS === "1";

type RecordedResponse = { method: string; path: string; query: string; status: number; body: unknown };
const FIXTURE = JSON.parse(
  readFileSync(new URL("./fixtures/agora-workshop-scroll-20261201.json", import.meta.url), "utf8"),
) as { responses: RecordedResponse[] };

const WORKSPACE_ID = "trw_desk_0ef5c522a11acc98";
const WIDGET_ID = "desk_position_action_queue";
const WORKSPACE_PATH = `/bff/agora/trading-room/workspaces/${WORKSPACE_ID}`;

type Placement = { x: number; y: number; width: number; height: number; [key: string]: number };
type Widget = { id: string; visible: boolean; placement: Placement; [key: string]: unknown };
type Workspace = {
  dashboardVersion: number;
  views: Array<{ widgetCount: number; widgets: Widget[]; [key: string]: unknown }>;
  [key: string]: unknown;
};

function holdingsWidget(id: string, placement: Partial<Placement> = {}): Widget {
  return {
    id,
    widgetType: "position_action_queue",
    title: "部位動作隊列",
    purpose: "持倉待裁示與風險事件",
    whyIncluded: "將持倉動作呈現為工作區內可移動與可隱藏的元件。",
    dataSource: "agora.positions.summary",
    query: { filters: {}, sort: {}, limit: 500, window: "20d" },
    chartSpec: {
      spec_version: "1.0",
      kind: "table",
      encodings: {},
      transforms: [],
      tooltip_fields: [],
      thresholds: [],
      click_action: { kind: "request_widget_revision" },
      options: {},
    },
    interactions: [
      { kind: "open_position" },
      { kind: "send_to_shadow" },
      { kind: "create_journal_note" },
      { kind: "request_widget_revision" },
    ],
    placement: { x: 0, y: 0, width: 12, height: 6, minWidth: 3, minHeight: 2, maxWidth: 12, maxHeight: 8, ...placement },
    minSize: { width: 3, height: 2 },
    maxSize: { width: 12, height: 8 },
    sensitivity: "broker_sensitive",
    visible: true,
    dataAvailability: "partial",
    titleKey: "agora.tradingRoom.widgets.desk_position_action_queue.title",
    purposeKey: "agora.tradingRoom.widgets.desk_position_action_queue.purpose",
    whyIncludedKey: "agora.tradingRoom.widgets.desk_position_action_queue.whyIncluded",
  };
}

function deskWorkspace(widgets: Widget[]): Workspace {
  return {
    id: WORKSPACE_ID,
    userId: "operator:pantheon-dev-admin-test",
    strategyId: "__desk__",
    strategyVersion: "desk-v1",
    dashboardVersion: 5,
    activeViewId: "desk_overview",
    views: [
      {
        id: "desk_overview",
        title: "交易桌面",
        purpose: "尚無策略時檢視持倉與部位動作隊列。",
        order: 1,
        layoutTemplate: "desk_default_grid",
        rationale: "Default trader desk view surfacing current holdings and position actions.",
        dataAvailability: "partial",
        warnings: ["Position data is scoped to the current trader and remains decision-support only."],
        viewKind: "desk_overview",
        titleKey: "agora.tradingRoom.views.desk_overview.title",
        purposeKey: "agora.tradingRoom.views.desk_overview.purpose",
        rationaleKey: "agora.tradingRoom.views.desk_overview.rationale",
        warningCodes: ["desk_overview.warning.1"],
        widgetCount: widgets.length,
        widgets,
      },
    ],
    status: "active",
    generatedBy: "trading_servant",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

type Operation = { kind: string; widgetId?: string; payload: Record<string, unknown> };
type Patch = { ifMatch: string | null; operations: Operation[] };

async function installBff(page: Page, widgets: Widget[] = [holdingsWidget(WIDGET_ID)]) {
  const workspace = deskWorkspace(widgets);
  const patches: Patch[] = [];
  const writes: string[] = [];
  const etag = () => `"tr-workspace:${WORKSPACE_ID}:v${workspace.dashboardVersion}:cfb11d1d"`;
  const json = (route: Route, status: number, body: unknown, headers: Record<string, string> = {}) =>
    route.fulfill({
      status,
      contentType: "application/json",
      headers: { "Access-Control-Expose-Headers": "ETag", ...headers },
      body: JSON.stringify(body),
    });

  await page.route((url) => url.pathname.startsWith("/bff/"), async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    // The SPA calls the BFF cross-origin with credentials.
    const origin = (await request.headerValue("origin")) ?? "*";
    const cors = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Expose-Headers": "ETag",
    };
    if (method === "OPTIONS") {
      return route.fulfill({
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
          "Access-Control-Allow-Headers": (await request.headerValue("access-control-request-headers")) ?? "*",
        },
      });
    }
    if (url.pathname.endsWith("/stream")) {
      return route.fulfill({ status: 200, contentType: "text/event-stream", headers: cors, body: "" });
    }
    if (method === "GET" && url.pathname === "/bff/agora/trading-room/workspaces/lookup") {
      return json(route, 200, { data: workspace, meta: {} }, { ...cors, ETag: etag() });
    }
    if (method === "GET" && url.pathname === `${WORKSPACE_PATH}/versions`) {
      return json(route, 200, { data: [], meta: {} }, cors);
    }
    if (method === "PATCH" && url.pathname === `${WORKSPACE_PATH}/layout`) {
      const ifMatch = await request.headerValue("if-match");
      const { operations } = request.postDataJSON() as { operations: Operation[] };
      patches.push({ ifMatch, operations });
      if (ifMatch !== etag()) return json(route, 412, { error: { code: "PRECONDITION_FAILED" } }, cors);
      const all = workspace.views[0].widgets;
      for (const op of operations) {
        const widget = all.find((item) => item.id === (op.widgetId ?? op.payload.widgetId));
        if (!widget) continue;
        if (op.kind === "remove_widget") widget.visible = false;
        else if (op.kind === "add_registered_widget") widget.visible = true;
        else Object.assign(widget.placement, op.payload);
      }
      workspace.dashboardVersion += 1;
      return json(route, 200, { data: workspace, meta: {} }, { ...cors, ETag: etag() });
    }
    // Anything that is not a read in the recorded capture is logged.
    if (method !== "GET") writes.push(`${method} ${url.pathname}`);
    const sameRoute = FIXTURE.responses.filter((item) => item.method === method && item.path === url.pathname);
    const recorded = sameRoute.find((item) => item.query === url.search) ?? sameRoute[0];
    if (!recorded) return json(route, 404, { error: { code: "RESOURCE_NOT_FOUND", message: "not recorded" } }, cors);
    return json(route, recorded.status, recorded.body, cors);
  });
  await page.addInitScript(() => window.sessionStorage.setItem("pantheon.e2e.realWrites", "true"));
  await installOidcDevLogin(page, { goto: false, roles: ["operator", "viewer"], tenantId: "tenant-dev" });
  await installQuietEventSource(page);
  return { workspace, patches, writes, etag };
}

async function openRoom(page: Page, widgetId = WIDGET_ID): Promise<void> {
  await page.goto("/agora/trading-room");
  await expect(page.getByTestId(`workspace-widget-${widgetId}`)).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
}

/** Scroll the target into view (document wheel/scroll only) and return its centre. */
async function centreOf(page: Page, target: Locator): Promise<{ x: number; y: number }> {
  await expect(target).toBeVisible();
  // "center" keeps room below the point for the downward part of a drag.
  await target.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
  await page.waitForTimeout(150);
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** One real press and release at the target's centre. */
async function press(page: Page, target: Locator): Promise<void> {
  const { x, y } = await centreOf(page, target);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(200);
}

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i += 1) {
    await page.mouse.move(from.x + (dx * i) / 12, from.y + (dy * i) / 12);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  await page.waitForTimeout(500);
}

async function enterEditMode(page: Page): Promise<void> {
  await press(page, page.getByTestId("workspace-edit-mode-toggle"));
  await expect(page.getByTestId("workspace-edit-toolbar")).toBeVisible();
}

async function save(page: Page, patches: Patch[]): Promise<Patch> {
  const before = patches.length;
  await press(page, page.getByTestId("workspace-save-layout"));
  await expect.poll(() => patches.length).toBe(before + 1);
  await expect(page.getByTestId("workspace-edit-mode-toggle")).toBeVisible();
  await page.waitForTimeout(300);
  return patches[patches.length - 1];
}

/** Position of an element in document coordinates, so page scroll does not matter. */
async function documentBox(page: Page, testId: string) {
  return page.getByTestId(testId).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.x + window.scrollX),
      y: Math.round(r.y + window.scrollY),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  });
}

async function layoutMetrics(page: Page) {
  return page.evaluate(() => {
    const scroller = document.scrollingElement!;
    const name = (el: Element) => el.getAttribute("data-testid") ?? `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`;
    const all = Array.from(document.querySelectorAll<HTMLElement>("body *"));
    // Widget internals (a long table) may scroll; nothing around them may.
    const outsideWidgets = all.filter((el) => !el.parentElement?.closest('[data-testid^="workspace-widget-"]') && !el.closest('[role="dialog"]'));
    const verticalScrollers = outsideWidgets
      .filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1)
      .map(name);
    const horizontalScrollers = all
      .filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1)
      .filter((el) => el.dataset.testid !== "trading-desk-quick-tasks")
      .map(name);
    // Clipped ancestors would hide grid content with no way to reach it.
    const grid = document.querySelector<HTMLElement>('[data-testid="workspace-grid-drop-surface"]')!;
    const clippedBy: string[] = [];
    const gridRect = grid.getBoundingClientRect();
    for (let el = grid.parentElement; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (cs.overflowY === "visible" && cs.overflowX === "visible") continue;
      const r = el.getBoundingClientRect();
      if (gridRect.bottom > r.bottom + 1 || gridRect.right > r.right + 1) clippedBy.push(name(el));
    }
    return {
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: scroller.scrollWidth,
      scrollHeight: scroller.scrollHeight,
      innerHeight: window.innerHeight,
      gridBottom: gridRect.bottom + window.scrollY,
      verticalScrollers,
      horizontalScrollers,
      clippedBy,
    };
  });
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENSHOTS) return;
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE_DIR}/${name}.png` });
}

test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] }, locale: "zh-TW" });

const SIZES = [
  { width: 1280, height: 632 },
  { width: 1272, height: 636 },
  { width: 1366, height: 657 },
  { width: 1440, height: 700 },
  { width: 1920, height: 960 },
] as const;

test.describe(TASK_ID, () => {
  for (const size of SIZES) {
    test(`${size.width}x${size.height}: holdings header fits and only the document scrolls`, async ({ page }) => {
      await page.setViewportSize(size);
      await installBff(page);
      await openRoom(page);
      await enterEditMode(page);
      await page.evaluate(() => window.scrollTo(0, 0));

      const metrics = await layoutMetrics(page);
      test.info().annotations.push({ type: "layout", description: JSON.stringify(metrics) });
      expect(metrics.scrollWidth, "document does not scroll sideways").toBeLessThanOrEqual(metrics.clientWidth);
      expect(metrics.horizontalScrollers, "no inner box scrolls sideways").toEqual([]);
      expect(metrics.verticalScrollers, "no nested vertical scroller").toEqual([]);
      expect(metrics.clippedBy, "no ancestor clips the grid").toEqual([]);
      expect(metrics.scrollHeight, "document reaches the bottom of the grid").toBeGreaterThanOrEqual(metrics.gridBottom);

      for (const id of [`workspace-widget-${WIDGET_ID}`, `workspace-widget-menu-${WIDGET_ID}`]) {
        const box = await documentBox(page, id);
        expect(box.x, `${id} left`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${id} right`).toBeLessThanOrEqual(metrics.clientWidth);
      }
      await shot(page, `room-edit-${size.width}x${size.height}-top`);

      // The wheel alone reaches the bottom of the grid.
      await page.mouse.move(size.width / 2, size.height / 2);
      for (let i = 0; i < 12; i += 1) {
        await page.mouse.wheel(0, 500);
        await page.waitForTimeout(60);
      }
      await page.waitForTimeout(300);
      const atEnd = await page.evaluate(() => window.scrollY + window.innerHeight >= document.scrollingElement!.scrollHeight - 1);
      expect(atEnd, "wheel scrolls the document to its end").toBe(true);
      await shot(page, `room-edit-${size.width}x${size.height}-end`);
    });
  }

  test("1280x632: one real press opens the menu and selecting does not move the grid", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 632 });
    const bff = await installBff(page, [
      holdingsWidget(WIDGET_ID, { width: 6 }),
      holdingsWidget("desk_second_queue", { x: 6, width: 6 }),
    ]);
    await openRoom(page);
    await enterEditMode(page);
    const ids = ["workspace-grid-drop-surface", `workspace-widget-${WIDGET_ID}`, "workspace-widget-desk_second_queue"];
    const snapshot = () => Promise.all(ids.map((id) => documentBox(page, id)));
    const before = await snapshot();

    await press(page, page.getByTestId(`workspace-widget-menu-${WIDGET_ID}`));
    await expect(page.getByTestId(`workspace-widget-menu-panel-${WIDGET_ID}`)).toBeVisible();
    await expect(page.getByTestId("workspace-selected-widget")).toBeVisible();
    expect(await snapshot(), "selecting the first widget moves nothing").toEqual(before);
    await shot(page, "menu-open-first-press-1280x632");

    // Switching the selection to the other widget moves nothing either.
    await press(page, page.getByTestId("workspace-widget-menu-desk_second_queue"));
    await expect(page.getByTestId("workspace-widget-menu-panel-desk_second_queue")).toBeVisible();
    expect(await snapshot(), "changing the selection moves nothing").toEqual(before);
    expect(bff.patches, "selecting never writes").toEqual([]);
  });

  test("1280x632: remove, restore, drag and resize each save through PATCH with If-Match", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 632 });
    const bff = await installBff(page);
    await openRoom(page);
    const placement = () => bff.workspace.views[0].widgets[0].placement;
    const menu = page.getByTestId(`workspace-widget-menu-${WIDGET_ID}`);
    const card = page.getByTestId(`workspace-widget-${WIDGET_ID}`);
    expect(bff.patches, "reading never writes").toEqual([]);

    // Remove through the menu, opened with one press.
    await enterEditMode(page);
    await press(page, menu);
    await press(page, page.getByTestId(`workspace-widget-menu-panel-${WIDGET_ID}`).getByRole("button", { name: "移除 Widget" }));
    await expect(card).toHaveCount(0);
    let ifMatch = bff.etag();
    let patch = await save(page, bff.patches);
    expect(patch.ifMatch).toBe(ifMatch);
    expect(patch.operations).toEqual([{ kind: "remove_widget", widgetId: WIDGET_ID, payload: {} }]);

    // Restore from the hidden list.
    await enterEditMode(page);
    await press(page, page.getByTestId(`workspace-restore-widget-${WIDGET_ID}`));
    await expect(card).toBeVisible();
    ifMatch = bff.etag();
    patch = await save(page, bff.patches);
    expect(patch.ifMatch).toBe(ifMatch);
    expect(patch.operations).toEqual([{ kind: "add_registered_widget", payload: { widgetId: WIDGET_ID } }]);

    // Resize to half width with the corner handle.
    await enterEditMode(page);
    const item = page.locator(".react-grid-item", { has: card });
    const full = (await item.boundingBox())!;
    await drag(page, await centreOf(page, item.locator(".react-resizable-handle")), -full.width / 2, 0);
    ifMatch = bff.etag();
    patch = await save(page, bff.patches);
    expect(patch.ifMatch).toBe(ifMatch);
    expect(patch.operations).toContainEqual({ kind: "resize_widget", widgetId: WIDGET_ID, payload: { width: 6, height: 6 } });
    expect(placement()).toMatchObject({ x: 0, y: 0, width: 6, height: 6 });

    // Drag it to the right half by its header.
    await enterEditMode(page);
    const half = (await item.boundingBox())!;
    const handle = await centreOf(page, card.getByRole("heading", { name: "部位動作隊列" }));
    await drag(page, handle, half.width + 12, 0);
    ifMatch = bff.etag();
    patch = await save(page, bff.patches);
    expect(patch.ifMatch).toBe(ifMatch);
    expect(patch.operations).toContainEqual({ kind: "move_widget", widgetId: WIDGET_ID, payload: { x: 6, y: 0 } });
    expect(placement()).toMatchObject({ x: 6, y: 0, width: 6, height: 6 });

    expect(bff.patches.length, "one write per trader save").toBe(4);
    expect(bff.writes.filter((entry) => entry.includes("/workspaces/")), "no other workspace write").toEqual([]);
    await shot(page, "room-moved-1280x632");
  });

  test("saved placements keep their columns as the grid width changes, with no write", async ({ page }) => {
    const saved = [
      { id: WIDGET_ID, x: 0, y: 0, width: 8, height: 4 },
      { id: "desk_second_queue", x: 8, y: 0, width: 4, height: 4 },
      { id: "desk_third_queue", x: 3, y: 4, width: 9, height: 3 },
    ];
    await page.setViewportSize({ width: 1920, height: 960 });
    const bff = await installBff(page, saved.map(({ id, ...rest }) => holdingsWidget(id, rest)));
    await openRoom(page);
    await enterEditMode(page);
    for (const width of [1920, 1280, 900, 1440]) {
      await page.setViewportSize({ width, height: 700 });
      await page.waitForTimeout(600);
      const surface = await documentBox(page, "workspace-grid-drop-surface");
      // react-grid-layout: 12 columns, 12 px gaps and 12 px outer padding.
      const column = (surface.width - 12 * 13) / 12;
      for (const item of saved) {
        const box = await documentBox(page, `workspace-grid-cell-${item.id}`);
        expect(Math.abs(box.x - surface.x - (12 + item.x * (column + 12))), `${item.id} x at ${width}`).toBeLessThanOrEqual(2);
        expect(Math.abs(box.width - (item.width * column + (item.width - 1) * 12)), `${item.id} width at ${width}`).toBeLessThanOrEqual(2);
        expect(box.x + box.width, `${item.id} inside the page at ${width}`).toBeLessThanOrEqual(width);
      }
      await expect(page.getByTestId("workspace-unsaved-bar")).toHaveCount(0);
    }
    expect(bff.patches).toEqual([]);
  });

  test("899 px keeps the stacked layout and the shell does not scroll the document", async ({ page }) => {
    await page.setViewportSize({ width: 899, height: 900 });
    await installBff(page);
    await openRoom(page);
    await expect(page.getByTestId("workspace-grid-stacked")).toBeVisible();
    await expect(page.getByTestId("workspace-grid-drop-surface")).toHaveCount(0);
    await expect(page.getByTestId("agora-standalone-shell")).toHaveCSS("overflow-y", "hidden");
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight)).toBeLessThanOrEqual(901);
    await shot(page, "room-stacked-899x900");
  });
});
