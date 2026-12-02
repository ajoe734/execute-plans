// Usage (repo root): node docs/deployment/evidence/FE-COCKPIT-DECISION-STATUS-LABELS-20261202/harness/capture.mjs
import { createServer } from "vite";
import { chromium } from "playwright";
const dir = "docs/deployment/evidence/FE-COCKPIT-DECISION-STATUS-LABELS-20261202";
const server = await createServer({ server: { port: 5199, host: "127.0.0.1" } });
await server.listen();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.goto(`http://127.0.0.1:5199/${dir}/harness/today-card.html`);
await page.waitForSelector('[data-testid="cockpit-today-row"]');
await page.screenshot({ path: `${dir}/screenshots/today-card-1600.png`, fullPage: true });
console.log(await page.locator('[data-testid="cockpit-today-row"]').allInnerTexts());
await browser.close(); await server.close();
