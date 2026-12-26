import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { installContainedLoopbackAuthAuthority } from "./helpers/auth";
import {
  MANAGEMENT_NON_SIDEBAR_ROUTES,
  MANAGEMENT_SIDEBAR_GROUPS,
} from "../src/management/navigation/managementRouteManifest";

const sidebar = MANAGEMENT_SIDEBAR_GROUPS.flatMap(group => group.items);
const routes = [
  ...sidebar.map(item => ({ ...item, path: item.to })),
  ...MANAGEMENT_NON_SIDEBAR_ROUTES.filter(route => !route.parentRouteId),
];
const ids = new Set(process.env.PANTHEON_MANAGEMENT_ROUTE_IDS?.split(",") ?? sidebar.map(item => item.id));
for (const id of ids) {
  if (!routes.some(route => route.id === id)) throw new Error(`Unknown management route id: ${id}`);
}

// Reuse captured read models where available. The remaining list reads
// receive an explicit empty page, while aggregate reads need typed data.
const fixtures: Record<string, unknown> = {};
for (const name of ["ep5", "broker-live", "bff-ha", "strict-publish"]) {
  const file = new URL(`../src/lib/bff-v1/__tests__/fixtures/hosted-20261020/readiness-${name}.json`, import.meta.url);
  fixtures[`/bff/management/readiness/${name}`] = JSON.parse(readFileSync(file, "utf8"));
}
const dataByPath: Record<string, unknown> = {
  "/bff/management/cockpit": { id: "management-cockpit", runtime_health: { overall_status: "ok" }, operator_home: { cards: [] } },
  "/bff/management/portfolio-book": { totalNav: 1000, totalCash: 1000, grossExposure: 0, currency: "USD" },
  "/bff/management/trade-journeys": { items: [] },
  "/bff/management/trading-pulse": { summary: { runtime_count: 0 }, cards: [], runtime_rows: [] },
  "/bff/management/quarterly-ranking/formula": { weights: {}, version: "1", formula_id: "matrix" },
  "/bff/management/meetings/catalogue": { types: [], schedule: [], refusals: [] },
};
fixtures["/bff/management/portfolio-book/holdings"] = {
  data: { items: [], summary: { holding_count: 0, incident_count: 0 } },
  meta: { surfaces: { portfolio_book_holdings: { status: "ok" } } },
};
fixtures["/bff/agora/operational-readiness"] = {
  data: {
    status: "ok", source: { freshness: "fresh", sla_seconds: 60 }, surfaces: {},
    signal_producer: { status: "ok", producer_id: "fixture", enqueued: 0 },
  },
  meta: {
    requiredForAuthentication: false, capability: "agora.operational_readiness.v1",
    snapshot_at: "2026-12-26T00:00:00Z", no_order_route_proof: "agora_operational_readiness_read_only",
  },
};

async function installFixtures(page: Page, origin: string, errors: string[]) {
  // Allow only loopback browser assets through. No browser action may reach a
  // live API, even if the production bundle specifies an absolute BFF URL.
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      errors.push(`${request.method()} ${path}`);
      return route.abort();
    }
    if (path === "/bff/events/stream") {
      return route.fulfill({ contentType: "text/event-stream", body: ": connected\n\n" });
    }
    if (/^\/(bff\/|api\/|healthz?$|readyz$)/.test(path)) {
      return route.fulfill({ json: fixtures[path] ?? {
        data: dataByPath[path] ?? [], items: [], totalCount: 0,
        meta: { status: "ok", source: "fixture" }, page_info: { total: 0, next_page_token: null },
      } });
    }
    if (url.origin === origin) return route.continue();
    return route.abort();
  });
  await installContainedLoopbackAuthAuthority(page);
}

// Check the rendered button bindings without invoking any write action.
// React delegates clicks to the root, so onclick alone can be a noop shim.
function inspectPage() {
  const main = document.querySelector("main")!;
  const dead: string[] = [];
  for (const button of document.querySelectorAll<HTMLElement>('button, [role="button"]')) {
    if (!button.checkVisibility() || !button.getClientRects().length ||
        button.closest(':disabled,[aria-disabled="true"],[inert]')) continue;
    if (button.matches("a[href]") || (button instanceof HTMLButtonElement &&
        (button.popoverTargetElement || (button.form && button.type !== "button")))) continue;
    const key = Object.keys(button).find(k => k.startsWith("__reactProps$"));
    const props = key && Reflect.get(button, key);
    if (props ? (props.onClick || props.onPointerDown || props.onMouseDown || props.onKeyDown) : button.onclick) continue;
    dead.push(button.outerHTML.slice(0, 240));
  }
  const links = Array.from(document.querySelectorAll("a[href]"), link => {
    const href = link.getAttribute("href")!;
    try { return decodeURIComponent(href.replace(/\+/g, " ")); } catch { return href; }
  });
  return {
    dead,
    links,
    text: document.body.innerText,
    overflow: Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth),
  };
}

for (const route of routes.filter(route => ids.has(route.id))) {
  test(`management ${route.id}`, async ({ page, baseURL }) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await installFixtures(page, new URL(baseURL!).origin, errors);
    await page.goto(route.path, { waitUntil: "domcontentloaded" });
    const main = page.locator("main");
    await expect(main).toBeVisible();
    await expect(page.getByTestId("route-chunk-loading")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname).toBe(route.path.split("?")[0]);
    await expect(main).toHaveText(/\S/);
    const result = await page.evaluate(inspectPage);
    expect.soft(errors).toEqual([]);
    expect.soft(result.text).not.toMatch(/畫面渲染失敗|Pathreon|Failed to (load|fetch)|載入失敗|API 讀取失敗|Live (readiness )?data unavailable/i);
    const invalid = /\[object Object\]|\b(?:NaN|undefined)\b/;
    expect.soft(result.text).not.toMatch(invalid);
    expect.soft(result.links.filter(link => invalid.test(link))).toEqual([]);
    expect.soft(result.overflow).toBeLessThanOrEqual(0);
    expect.soft(result.dead).toEqual([]);
  });
}
