import { expect, test, type Page, type Route } from "@playwright/test";
import { installOidcDevLogin, LOCAL_FIXTURE_AUTH_TOKEN } from "./helpers/auth";

const DEFAULT_FRONTEND_BASE_URL = "http://127.0.0.1:5173";

const approval = {
  id: "ia-42",
  subject: "Review IA proposal",
  kind: "Strategy",
  requester: "op-route-ia",
  riskLevel: "low",
  state: "pending",
  createdAt: "2026-12-26T00:00:00Z",
};

function frontendUrl(path = "/"): string {
  const base =
    process.env.PANTHEON_FE_BASE_URL ||
    process.env.FRONTEND_BASE_URL ||
    process.env.PLAYWRIGHT_BASE_URL ||
    DEFAULT_FRONTEND_BASE_URL;
  return `${base.replace(/\/$/, "")}${path}`;
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  const origin = route.request().headers()["origin"] ?? "*";
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: {
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "authorization,content-type,x-bff-api-version,x-correlation-id,x-locale,x-request-id,x-tenant-id",
      "Access-Control-Allow-Origin": origin,
    },
    body: JSON.stringify(body),
  });
}

async function installQuietBffRoutes(page: Page) {
  await page.route(/^https?:\/\/[^/]+\/bff\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204 });
      return;
    }
    if (path === "/bff/approvals") {
      return fulfillJson(route, { data: { items: [approval] }, items: [approval] });
    }
    if (path === `/bff/approvals/${approval.id}`) {
      return fulfillJson(route, { data: approval });
    }
    await fulfillJson(route, {
      data: {},
      items: [],
      meta: {
        status: "degraded",
        source: "mgmt-gap-001-route-ia-fixture",
      },
    });
  });
  await installOidcDevLogin(page, {
    goto: false,
    roles: ["ops", "viewer"],
    token: LOCAL_FIXTURE_AUTH_TOKEN,
  });
}

test.describe("MGMT-GAP-001 management route and IA cleanup", () => {
  test("governance keeps its detail view and links to the primary approval inbox", async ({ page }) => {
    await installQuietBffRoutes(page);
    await page.goto(frontendUrl("/management/governance"));
    const notice = page.locator("main p").filter({ hasText: "/bff/approvals" });
    const inbox = notice.getByRole("link", { name: /primary approval inbox|主要審批收件匣/i });
    await expect(inbox).toHaveAttribute("href", "/management/approvals");
    await page.getByText(approval.subject, { exact: true }).click();
    await expect(page).toHaveURL(frontendUrl(`/management/governance/${approval.id}`));
    await expect(page.getByRole("heading", { name: approval.subject })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(frontendUrl("/management/governance"));
    await inbox.click();
    await expect(page).toHaveURL(frontendUrl("/management/approvals"));
  });

  test("redirects hidden legacy management aliases to canonical routes", async ({ page }) => {
    await installQuietBffRoutes(page);

    const cases = [
      {
        from: "/management/control-room-legacy",
        pathname: "/management/cockpit",
        search: "",
      },
      {
        from: "/management/deployment",
        pathname: "/management/deployments",
        search: "",
      },
      {
        from: "/management/deployment/dep-9?tab=events",
        pathname: "/management/deployments/dep-9",
        search: "?tab=events",
      },
      // MGMT-GAP-008 — these detail aliases used to mount the canonical
      // detail component a second time instead of redirecting.
      {
        from: "/management/capital-pools/pool-9?tab=risk",
        pathname: "/management/capital/pool-9",
        search: "?tab=risk",
      },
      {
        from: "/management/ranking-formulas/rf-9",
        pathname: "/management/ranking/formulas/rf-9",
        search: "",
      },
      {
        from: "/management/rebalances/rb-9?tab=lines",
        pathname: "/management/rebalance/rb-9",
        search: "?tab=lines",
      },
      {
        from: "/management/research/exp-9",
        pathname: "/management/experiments/exp-9",
        search: "",
      },
    ];

    for (const item of cases) {
      await page.goto(frontendUrl(item.from), {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      await expect
        .poll(
          () => {
            const url = new URL(page.url());
            return { pathname: url.pathname, search: url.search };
          },
          { message: `${item.from} should redirect to ${item.pathname}`, timeout: 10_000 },
        )
        .toEqual({ pathname: item.pathname, search: item.search });
    }
  });

  test("keeps downgraded studios and loop subpages out of primary management nav", async ({ page }) => {
    await installQuietBffRoutes(page);

    await page.goto(frontendUrl("/management/cockpit"), {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    const primaryNav = page.locator("nav").first();
    await primaryNav.waitFor({ state: "attached", timeout: 15_000 });

    const navHrefs = await primaryNav.locator("a").evaluateAll((links) =>
      links.map((link) => new URL((link as HTMLAnchorElement).href).pathname),
    );

    expect(navHrefs).toContain("/management/loops");
    for (const demotedPath of [
      "/management/studios/formula",
      "/management/studios/skill-sandbox",
      "/management/loops/research",
      "/management/loops/execution",
      "/management/loops/optimization",
    ]) {
      expect(navHrefs, `${demotedPath} should not be a first-level nav item`).not.toContain(demotedPath);
    }
  });
});
