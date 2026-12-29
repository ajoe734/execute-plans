import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
const hostedShape = JSON.parse(readFileSync(new URL("../docs/deployment/evidence/FE-MEETING-ACTION-READABILITY-20261130/w48-redacted.json", import.meta.url), "utf8"));
import { expect, test, type Page, type Route, type TestInfo } from "@playwright/test";
import { installContainedLoopbackAuth, installContainedLoopbackAuthAuthority, installHostedDevLogin, targetsExternalE2eEnvironment } from "./helpers/auth";

if (process.env.MEETING_ACTION_HOSTED === "1" || process.env.ORIGINAL_CHAIR_HOSTED === "1") test.use({ trace: "off", screenshot: "off", video: "off" });

// Contract-boundary fixtures on the original product routes. No backend writes or hosted proof.
const meetingId = "mtg-followthrough";
const ticketId = "tkt-followthrough";
const inboxId = `meeting_action:${ticketId}`;
const meetingPath = `/management/meetings/${meetingId}?action=${ticketId}`;
const detailPath = `/management/human-inbox/${encodeURIComponent(inboxId)}`;
// The supplied kind previously caused Inbox to wrap this existing path in a second URL.
const evidenceHref = "/management/artifacts/artifact-shared";
const evidenceRefs = [{ kind: "research_artifact", artifact_id: evidenceHref }];

function ticket(submitted = false) {
  return {
    ticket_id: ticketId, title: "Confirm licensed observations", status: submitted ? "submitted" : "open",
    revision: submitted ? 3 : 2, owner_kind: "human", owner_id: "operator", owner_display_name: "Operator",
    meeting_action: { meeting_id: meetingId, owner_kind: "human", owner_id: "operator", deliverable: "Licensed observations" },
    deliverable: "Licensed observations", acceptance_criterion: "Attach signed vendor terms",
    due_at: "2026-11-30T00:00:00Z", next_review: "MT-1", required_actor: submitted ? "chair-reviewer" : "operator",
    evidence_refs: evidenceRefs,
    evidence_notes: submitted ? [{ note_id: "note-signed", title: "Signed terms", body: "Vendor permits paper research." }] : [],
  };
}

function inbox(canRespond: boolean) {
  return {
    ...ticket(), id: inboxId, item_id: ticketId, inbox_id: inboxId, kind: "meeting_action", inbox_type: "meeting",
    assignee: "operator", assignee_kind: "human",
    source_type: "meeting_action", source_id: ticketId, meeting_id: meetingId,
    human_requirement: "Only the license holder can confirm scope.", reason: "Attach signed vendor terms",
    requested_material: "Licensed observations", response_action: "submit", can_respond: canRespond,
    resumes_with: "Chair review", can_decide: false, can_proceed: false, status: "open",
    summary: "Confirm licensed observations for the same ticket.",
    links: { meeting: meetingPath, ticket: `/api/v1/research/tickets/${ticketId}`, manageHref: meetingPath },
  };
}

function meeting(degraded = false) {
  return {
    meeting_id: meetingId, meeting_type: "MT-1", topic: "Weekly pool evolution review", status: "closed",
    outcome: "ACTIONS_ADOPTED", decision_kind: "adopt_actions", anonymised_labels_revealed: false,
    label_reveal: { "#1": "persona-secret" }, participants: [],
    prior_actions: degraded ? [] : [{ ...ticket(true), ticket_id: "tkt-prior", title: "Verify prior observations", owner_kind: "persona", owner_id: "persona-secret", owner_display_name: "SECRET_OWNER" }],
    action_read: { status: degraded ? "degraded" : "ok", reason: degraded ? "research_owner_timeout" : null },
    adopted_actions: [ticket()], participant_action_capabilities: [{ label: "#1", persona_id: "persona-secret", persona_display_name: "SECRET_OWNER", status: "restricted_data" }],
    rounds: [{ round: 1, positions: [{ label: "#1", stance: "Review observations", changed: false }] }],
    synthesis: { outcome: "ACTIONS_ADOPTED", proposals: [] }, proposals: [], writebacks: [],
  };
}

async function json(route: Route, body: unknown, status = 200) {
  const origin = route.request().headers().origin ?? "*";
  await route.fulfill({ status, contentType: "application/json", headers: {
    "access-control-allow-origin": origin, "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET,OPTIONS,PATCH", "access-control-allow-headers": "*",
  }, body: JSON.stringify(body) });
}

async function capture(page: Page, info: TestInfo, name: string) {
  const root = process.env.MEETING_ACTION_EVIDENCE_DIR;
  const file = `${info.title.replace(/[^a-zA-Z0-9-]/g, "-")}-${name}.png`;
  const target = root ? path.join(root, file) : info.outputPath(file);
  if (root) mkdirSync(root, { recursive: true });
  await page.screenshot({ path: target, fullPage: true });
  await info.attach(name, { path: target, contentType: "image/png" });
}

async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
}

async function assertWorkHeader(page: Page, locale: string, title: string, state: string) {
  const zh = locale === "zh-TW";
  const displayTitle = title === "research_note" ? zh ? "研究筆記" : "Research note" : title;
  const states: Record<string, string> = zh ? {
    open: "待處理", in_progress: "進行中", waiting_for_input: "等待人工補充",
    submitted: "已提交，尚未驗收", returned: "退回修正", accepted: "已驗收",
  } : {
    open: "Open", in_progress: "In progress", waiting_for_input: "Waiting for human input",
    submitted: "Submitted, not yet accepted", returned: "Returned for correction", accepted: "Accepted",
  };
  const header = page.getByTestId("inbox-detail-header");
  await expect(header.getByRole("heading", { level: 1 })).toHaveText(
    zh ? `會議工作：${displayTitle}` : `Meeting work order: ${displayTitle}`,
  );
  await expect(header.locator("p")).toHaveText(states[state] ?? (zh ? "狀態無法取得" : "Status unavailable"));
  await expect(header).not.toContainText(/research_note|persona-|需要角色|Required role|single/);
}

const OPERATOR_TICKET_ROLES = new Set([
  "operator",
  "approver",
  "admin",
  "ops",
  "platform_admin",
  "portfolio_manager",
]);
const FORBIDDEN_PRIOR_ACTION_STATES = new Set(["denied", "forbidden", "permission_denied"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

// Mirror src/management/pages/meetings/meetingDisplay.ts::canAccessMeetingTicketRoute
// and src/lib/bff-v1/meetings.ts::normalizePriorActions so local and hosted checks
// enforce the exact same ticket-route permission boundary without duplicating logic.
function hasOperatorTicketRole(roles?: readonly unknown[] | null): boolean {
  if (!Array.isArray(roles) || roles.length === 0) return false;
  return roles.some((role) => OPERATOR_TICKET_ROLES.has(String(role ?? "").trim().toLowerCase()));
}

function priorActionsAreForbidden(meetingSource?: Record<string, unknown> | null): boolean {
  if (!meetingSource) return false;
  const rawPrior = meetingSource.prior_actions;
  const rawObj = asRecord(rawPrior);
  const sourceObj = asRecord(meetingSource.prior_actions_source);
  const readObj = asRecord(meetingSource.action_read);
  const hasItems =
    (Array.isArray(rawPrior) && rawPrior.length > 0) ||
    (Array.isArray(rawObj?.items) && rawObj.items.length > 0) ||
    (Array.isArray(sourceObj?.items) && sourceObj.items.length > 0) ||
    (Array.isArray(readObj?.items) && readObj.items.length > 0);
  let explicitStatus = "";
  let pageDenied = false;
  for (const candidate of [rawObj, sourceObj, readObj]) {
    if (!candidate) continue;
    const status = String(candidate.status ?? candidate.state ?? "").trim().toLowerCase();
    const reason = typeof candidate.reason === "string" ? candidate.reason.trim() : "";
    if (
      status === "unavailable" &&
      reason === "live_action_owner_status_not_recorded" &&
      candidate === readObj &&
      !sourceObj
    ) {
      continue;
    }
    if (FORBIDDEN_PRIOR_ACTION_STATES.has(status)) pageDenied = true;
    if (!explicitStatus && status) explicitStatus = status;
    const pages = asRecord(candidate.pages);
    if (pages) {
      for (const pageEntry of Object.values(pages)) {
        const pageObj = asRecord(pageEntry);
        if (!pageObj) continue;
        const pageStatus = String(pageObj.status ?? pageObj.state ?? "").trim().toLowerCase();
        if (FORBIDDEN_PRIOR_ACTION_STATES.has(pageStatus)) pageDenied = true;
      }
    }
  }
  return FORBIDDEN_PRIOR_ACTION_STATES.has(explicitStatus) || (pageDenied && !hasItems);
}

function expectsMeetingTicketRouteAccess(opts: {
  roles?: readonly unknown[] | null;
  meetingSource?: Record<string, unknown> | null;
}): boolean {
  if (opts.meetingSource?.anonymised_labels_revealed === false) return false;
  if (priorActionsAreForbidden(opts.meetingSource)) return false;
  return hasOperatorTicketRole(opts.roles);
}

test.describe("Meeting action follow-through normal routes", () => {
  test.skip(targetsExternalE2eEnvironment(), "Contained contract fixtures require loopback");
  for (const locale of ["en-US", "zh-TW"]) {
    for (const width of [1440, 390]) {
      test(`${locale}-${width}`, async ({ page }, info) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.addInitScript((language) => localStorage.setItem("pantheon.locale", language), locale);
        await installContainedLoopbackAuth(page);
        let canRespond = true;
        let submitted = false;
        let degraded = false;
        let patches = 0;
        const reads: Record<string, number> = {};
        await page.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          const p = url.pathname;
          if (!p.startsWith("/bff/") && !p.startsWith("/api/")) return route.fallback();
          if (route.request().method() === "OPTIONS") return json(route, {});
          reads[p] = (reads[p] ?? 0) + 1;
          if (route.request().method() !== "GET") { patches++; return json(route, { error: { code: "WRITE_FORBIDDEN" } }, 403); }
          if (p === `/bff/management/meetings/${meetingId}`) return json(route, { status: "ok", owner: "consultation", data: meeting(degraded) });
          if (p === "/bff/management/human-inbox") return json(route, { data: { items: submitted ? [] : [inbox(canRespond)] } });
          if (decodeURIComponent(p) === `/bff/management/human-inbox/${inboxId}`) {
            return submitted ? json(route, { error: { code: "NOT_FOUND" } }, 404) : json(route, { data: inbox(canRespond) });
          }
          if (p === `/api/v1/research/tickets/${ticketId}`) return json(route, { status: "ok", owner: "research", data: ticket(submitted) });
          if (p === "/bff/events/stream") return route.fulfill({ status: 200, contentType: "text/event-stream", body: ": connected\n\n" });
          return json(route, { data: { items: [] }, items: [] });
        });
        await installContainedLoopbackAuthAuthority(page);

        await page.goto(meetingPath);
        const prior = page.getByTestId("meeting-prior-actions");
        await expect(prior.getByTestId("meeting-action-owner")).toHaveText("#1");
        await expect(page.getByTestId(`meeting-action-${ticketId}`).getByTestId("meeting-action-owner")).toHaveText("Operator");
        await expect(prior).not.toContainText("SECRET_OWNER");
        await expect(prior.getByRole("link", { name: evidenceHref, exact: true })).toHaveAttribute("href", evidenceHref);
        expect(await prior.evaluate((el) => Boolean(el.compareDocumentPosition(document.querySelector('[data-testid="meeting-detail-rounds"]')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
        await noHorizontalOverflow(page);
        await capture(page, info, "meeting");

        await page.getByTestId("meeting-detail-back-to-inbox").click();
        await expect(page).toHaveURL(/\/management\/human-inbox$/);
        const card = page.getByTestId("inbox-meeting-action-card");
        await expect(card.getByTestId("inbox-meeting-action-missing")).toContainText("Attach signed vendor terms");
        await expect(card.getByTestId("inbox-meeting-action-evidence").getByRole("link")).toHaveAttribute("href", evidenceHref);
        await expect(card.getByTestId("inbox-meeting-action-meeting-link")).toHaveAttribute("href", meetingPath);
        await noHorizontalOverflow(page);
        await capture(page, info, "inbox");
        // Existing form validation and read-only release gate; never enable real writes.
        await card.getByTestId("inbox-meeting-action-submit").click();
        await expect(card.getByTestId("inbox-meeting-action-error")).toBeVisible();
        await card.locator("input").fill("Signed terms");
        await card.locator("textarea").fill("Vendor permits paper research.");
        for (let retry = 0; retry < 2; retry++) {
          await card.getByTestId("inbox-meeting-action-submit").click();
          await expect(card.getByTestId("inbox-meeting-action-error")).toContainText("live_write_gate_closed");
          await expect(card.locator("textarea")).toHaveValue("Vendor permits paper research.");
        }
        expect(patches).toBe(0);

        // View-only principal as declared by the source, on the original detail URL.
        await page.goto(detailPath);
        await assertWorkHeader(page, locale, "Confirm licensed observations", "open");
        await expect(page.getByTestId("inbox-meeting-action-form")).toBeVisible();
        await expect(page.getByTestId("meeting-action-owner")).toHaveText("Operator");
        await expect(page.getByTestId("inbox-meeting-action-card")).toContainText(locale === "zh-TW" ? "人類執行" : "Human execution");
        await noHorizontalOverflow(page);
        await capture(page, info, "detail-human-actionable");
        canRespond = false;
        await page.goto(detailPath);
        await assertWorkHeader(page, locale, "Confirm licensed observations", "open");
        await expect(page.getByTestId("inbox-meeting-action-view-only")).toBeVisible();
        await expect(page.getByTestId("inbox-meeting-action-form")).toHaveCount(0);
        await expect(page.getByTestId("inbox-meeting-action-evidence").getByRole("link")).toHaveAttribute("href", evidenceHref);
        await noHorizontalOverflow(page);
        await capture(page, info, "detail-viewer");

        // Fixture owner state changes independently; reload must read the same canonical ticket
        // after it leaves the queue. This is readback coverage, not a successful browser write.
        submitted = true;
        await page.reload();
        await expect(page.getByTestId("inbox-meeting-action-ticket-id")).toHaveText(ticketId);
        await expect(page.getByTestId("inbox-meeting-action-notes")).toContainText("Vendor permits paper research.");
        await assertWorkHeader(page, locale, "Confirm licensed observations", "submitted");
        expect(reads[`/api/v1/research/tickets/${ticketId}`]).toBeGreaterThan(0);
        await capture(page, info, "detail-readback");

        degraded = true;
        await page.goto(meetingPath);
        await expect(page.getByTestId("meeting-prior-actions-degraded")).toContainText("research_owner_timeout");
        await expect(page.getByTestId("meeting-prior-actions-empty")).toHaveCount(0);
        await capture(page, info, "degraded");
        const result = { locale, width, routes: [meetingPath, "/management/human-inbox", detailPath], patches, reads, outcome: "passed", backend: "intercepted contract fixtures", real_writes: false };
        const root = process.env.MEETING_ACTION_EVIDENCE_DIR;
        const resultPath = root ? path.join(root, `${locale}-${width}.json`) : info.outputPath("outcome.json");
        writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
        await info.attach("outcome", { path: resultPath, contentType: "application/json" });
      });
    }
  }
});

// Source-derived W48 shapes, including the separate unrelated-viewer projection.
// Runs on the normal routes and production adapters; no per-row request is added.
test.describe("Meeting action readability from hosted shapes", () => {
  test.skip(targetsExternalE2eEnvironment(), "Redacted response fixtures require loopback");
  for (const locale of ["en-US", "zh-TW"]) for (const width of [1440, 390]) {
    for (const principal of ["operator", "viewer"] as const) {
      test(`${principal}-${locale}-${width}`, async ({ page }, info) => {
        const roles = [principal];
        await page.setViewportSize({ width, height: 1000 });
        await page.addInitScript((language) => localStorage.setItem("pantheon.locale", language), locale);
        await installContainedLoopbackAuth(page, { roles });
        let businessWrites = 0;
        const reads: string[] = [];
        const fixture = hostedShape[principal];
        const mid = fixture.meeting_id, tid = hostedShape.ticket.ticket_id;
        await page.route("**/*", async (route) => {
          const p = new URL(route.request().url()).pathname;
          if (!p.startsWith("/bff/") && !p.startsWith("/api/")) return route.fallback();
          if (route.request().method() === "OPTIONS") return json(route, {});
          if (route.request().method() !== "GET") { businessWrites++; return json(route, {}, 403); }
          reads.push(p);
          if (p === `/bff/management/meetings/${mid}`) return json(route, { status: "ok", data: fixture });
          if (p === `/bff/management/meetings/${hostedShape.historical.meeting_id}`) return json(route, { status: "ok", data: hostedShape.historical });
          if (p === `/api/v1/research/tickets/${tid}`) return principal === "operator"
            ? json(route, { status: "ok", data: hostedShape.ticket }) : json(route, { error: { code: "RESOURCE_NOT_FOUND" } }, 404);
          if (p.startsWith("/bff/management/human-inbox/")) return json(route, { error: { code: "RESOURCE_NOT_FOUND" } }, 404);
          if (p === "/bff/events/stream") return route.fulfill({ status: 200, contentType: "text/event-stream", body: ": connected\n\n" });
          return json(route, { data: { items: [] }, items: [] });
        });
        await installContainedLoopbackAuthAuthority(page, { roles });
        const meRead = page.waitForResponse((r) => new URL(r.url()).pathname === "/bff/me" && r.status() === 200);
        meRead.catch(() => {});
        await page.goto(`/management/meetings/${mid}`);
        const meEnvelope = await (await meRead).json();
        const me = meEnvelope.data ?? meEnvelope;
        const canAccessTicketRoute = expectsMeetingTicketRouteAccess({
          roles: me.roles,
          meetingSource: fixture,
        });
        expect(canAccessTicketRoute).toBe(principal === "operator");
        const action = page.getByTestId(`meeting-action-${tid}`);
        const owner = principal === "operator" ? locale === "zh-TW" ? "主席" : "Chair"
          : locale === "zh-TW" ? "匿名參與者" : "Anonymous participant";
        await expect(action.getByTestId("meeting-action-owner")).toHaveText(owner);
        await expect(action.getByTestId("meeting-action-next")).toContainText(owner);
        await expect(action.getByTestId("meeting-action-result")).toHaveText(locale === "zh-TW" ? "尚未執行" : "Not executed yet");
        await expect(action.getByTestId("meeting-action-criterion").locator("li")).toHaveCount(7);
        await expect(action.getByTestId("meeting-action-criterion")).toContainText("without imputation");
        const capability = page.getByTestId("meeting-capabilities");
        await expect(capability).toContainText(locale === "zh-TW" ? "只能提供建議" : "can only advise");
        await expect(capability).toContainText(locale === "zh-TW" ? "研究筆記" : "Research note");
        // Audit originals remain available, but never recover a viewer's hidden identity.
        await action.getByTestId("meeting-action-technical").locator("summary").click();
        if (principal === "viewer") {
          await expect(action).not.toContainText("persona-redacted-chair");
          await expect(capability).not.toContainText("persona-redacted-chair");
        }
        await noHorizontalOverflow(page);
        await action.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await capture(page, info, "readable-meeting");
        const href = `/management/human-inbox/${encodeURIComponent(`meeting_action:${tid}`)}`;
        const ticketApiPath = `/api/v1/research/tickets/${tid}`;
        const ticketLink = action.locator(`a[href="${href}"]`);
        expect(reads.filter((p) => p === ticketApiPath)).toEqual([]);
        const canonicalRead = page.waitForResponse((r) => new URL(r.url()).pathname === ticketApiPath);
        canonicalRead.catch(() => {});
        if (canAccessTicketRoute) {
          await expect(ticketLink).toHaveCount(1);
          await expect(action.getByRole("link")).toHaveCount(1);
          await expect(action.getByRole("link")).toHaveAttribute("href", href);
          await ticketLink.click();
        } else {
          await expect(ticketLink).toHaveCount(0);
          await expect(action.locator('a[href*="/management/human-inbox/"]')).toHaveCount(0);
          await expect(action.getByRole("link")).toHaveCount(0);
          expect(reads.filter((p) => p === ticketApiPath)).toEqual([]);
          await page.goto(href);
        }
        expect((await canonicalRead).status()).toBe(canAccessTicketRoute ? 200 : 404);
        if (canAccessTicketRoute) {
          const inbox = page.getByTestId("inbox-meeting-action-card");
          await assertWorkHeader(page, locale, hostedShape.ticket.title, hostedShape.ticket.action_state);
          await expect(page.getByTestId("inbox-meeting-action-ticket-id")).toHaveText(tid);
          await page.getByTestId("inbox-action-source-details").locator("summary").click();
          await expect(page.getByTestId("inbox-action-source-details")).toContainText(hostedShape.ticket.assignee);
          await expect(inbox.getByTestId("meeting-action-owner")).toHaveText(owner);
          await expect(inbox.getByRole("heading", { name: locale === "zh-TW" ? "會議工作" : "Meeting work order", exact: true })).toBeVisible();
          await expect(inbox.getByRole("heading", { name: locale === "zh-TW" ? "會議工作需要您回覆" : "Meeting task needs your response", exact: true })).toHaveCount(0);
          await expect(inbox.getByTestId("inbox-meeting-action-criterion")).toContainText(hostedShape.ticket.acceptance_criterion);
          await expect(inbox.getByTestId("inbox-meeting-action-form")).toHaveCount(0);
        } else {
          await expect(page.getByRole("heading", { level: 1, name: locale === "zh-TW" ? "找不到收件匣項目" : "Inbox item not found" })).toBeVisible();
          await expect(page.getByTestId("inbox-meeting-action-card")).toHaveCount(0);
          await expect(page.getByTestId("inbox-meeting-action-form")).toHaveCount(0);
          await expect(page.getByTestId("inbox-detail-header")).toHaveCount(0);
          await expect(page.getByTestId("inbox-action-source-details")).toHaveCount(0);
          await expect(page.locator("main")).not.toContainText(hostedShape.ticket.assignee);
        }
        await noHorizontalOverflow(page);
        await capture(page, info, "readable-inbox");
        await page.goto(`/management/meetings/${hostedShape.historical.meeting_id}`);
        await expect(page.getByTestId("meeting-adopted-actions-empty")).toBeVisible();
        await expect(page.getByTestId("meeting-detail-rounds")).toContainText("Existing recorded discussion");
        expect(businessWrites).toBe(0);
        // No persona lookup or participant enumeration to fabricate display names.
        expect(reads.filter((p) => p.includes("/personas/") || p.includes("/persona-fleet"))).toEqual([]);
        await noHorizontalOverflow(page);
      });
    }
  }
});

// Opt-in, same Playwright runner, read-only hosted check. No source screenshots,
// trace or video; credentials stay in runtime memory. See task evidence README.
test.describe("@approval-hosted meeting action readability", () => {
  test.skip(!targetsExternalE2eEnvironment() || process.env.MEETING_ACTION_HOSTED !== "1", "Explicit hosted credentials and exact pair required");
  for (const locale of ["zh-TW", "en-US"]) for (const width of [1440, 390]) {
    for (const principal of ["OPERATOR_A", "VIEWER"]) {
      test(`${principal}-${locale}-${width}`, async ({ page, request }, info) => {
        const bff = "https://api.dev.mvl-cap.tw";
        const fe = "https://app.dev.mvl-cap.tw";
        expect(process.env.PANTHEON_FE_BASE_URL).toBe(fe);
        const required = (key: string) => { const value = process.env[key]; if (!value) throw new Error(`Missing ${key}`); return value; };
        const expectedFe = required("MEETING_ACTION_EXPECTED_FE");
        const expectedBff = required("MEETING_ACTION_EXPECTED_BFF");
        const mid = required("MEETING_ACTION_MEETING_ID"), tid = required("MEETING_ACTION_TICKET_ID");
        const ownerId = required("MEETING_ACTION_OWNER_ID");
        const pair = async () => {
          const manifest = await (await request.get(fe + "/deployment.json")).json();
          const version = await (await request.get(bff + "/bff/version")).json();
          expect(manifest.frontendSha).toBe(expectedFe);
          expect(manifest.bffCommit).toBe(expectedBff);
          expect(version.source_commit_sha).toBe(expectedBff);
          return { fe: manifest.frontendSha, bff: version.source_commit_sha };
        };
        const before = await pair();
        let writes = 0;
        await page.context().route("**/*", async (route) => {
          const req = route.request(), u = new URL(req.url());
          if (["GET", "HEAD", "OPTIONS"].includes(req.method()) ||
            (u.origin === bff && ["/bff/auth/dev-login", "/bff/auth/refresh", "/bff/logout"].includes(u.pathname))) return route.continue();
          writes++;
          return route.abort("blockedbyclient");
        });
        await page.setViewportSize({ width, height: 1000 });
        await page.addInitScript((language) => localStorage.setItem("pantheon.locale", language), locale);
        await installHostedDevLogin(page, {
          clientId: required(`PANTHEON_BFF_DEV_LOGIN_${principal}_CLIENT_ID`),
          clientSecret: required(`PANTHEON_BFF_DEV_LOGIN_${principal}_CLIENT_SECRET`),
          tenantId: required("MEETING_ACTION_TENANT_ID"),
        });
        const ticketApiPath = `/api/v1/research/tickets/${tid}`;
        const meetingPageTicketReads: string[] = [];
        let onMeetingPage = true;
        page.on("request", (req) => {
          if (!onMeetingPage || req.method() !== "GET") return;
          try {
            if (new URL(req.url()).pathname === ticketApiPath) meetingPageTicketReads.push(ticketApiPath);
          } catch {
            // Ignore non-URL navigation targets.
          }
        });
        const meRead = page.waitForResponse((r) => new URL(r.url()).pathname === "/bff/me" && r.status() === 200);
        const meetingRead = page.waitForResponse((r) => new URL(r.url()).pathname === `/bff/management/meetings/${mid}` && r.status() === 200);
        // Immediately attach handlers so a failed navigation cannot leave a rejected promise.
        meRead.catch(() => {}); meetingRead.catch(() => {});
        await page.goto(`${fe}/management/meetings/${encodeURIComponent(mid)}`);
        const identityResponse = await meRead;
        const identityEnvelope = await identityResponse.json();
        const me = identityEnvelope.data ?? identityEnvelope;
        expect(me.tenant_id ?? me.tenant?.id ?? me.user?.tenant_id).toBe(process.env.MEETING_ACTION_TENANT_ID);
        expect(me.roles).toContain(principal === "VIEWER" ? "viewer" : "operator");
        if (principal === "VIEWER") expect(hasOperatorTicketRole(me.roles)).toBe(false);
        const meetingEnvelope = await (await meetingRead).json();
        const source = meetingEnvelope.data ?? meetingEnvelope;
        const canAccessTicketRoute = expectsMeetingTicketRouteAccess({
          roles: me.roles,
          meetingSource: source,
        });
        expect(canAccessTicketRoute).toBe(principal !== "VIEWER");
        const sourceAction = (source.adopted_actions ?? source.actions ?? source.synthesis?.actions ?? []).find((a: Record<string, unknown>) => (a.ticket_id ?? a.action_id) === tid);
        expect(Boolean(sourceAction)).toBe(true);
        const action = page.getByTestId(`meeting-action-${tid}`);
        await expect(action.getByTestId("meeting-action-owner")).not.toBeEmpty();
        await expect(action.getByTestId("meeting-action-owner")).not.toContainText("persona-");
        if (sourceAction.acceptance_criterion) await expect(action.getByTestId("meeting-action-criterion").locator("details p")).toHaveText(sourceAction.acceptance_criterion);
        await action.getByTestId("meeting-action-technical").locator("summary").click();
        if (principal === "VIEWER") {
          await expect(action).not.toContainText(ownerId);
          await expect(page.getByTestId("meeting-capabilities")).not.toContainText(ownerId);
        }
        await noHorizontalOverflow(page);
        const href = `/management/human-inbox/${encodeURIComponent(`meeting_action:${tid}`)}`;
        const ticketLink = action.locator(`a[href="${href}"]`);
        expect(meetingPageTicketReads).toEqual([]);
        const ticketRead = page.waitForResponse((r) => new URL(r.url()).pathname === ticketApiPath);
        ticketRead.catch(() => {});
        let ticketLinkCountOnMeeting: number;
        if (canAccessTicketRoute) {
          await expect(ticketLink).toHaveCount(1);
          ticketLinkCountOnMeeting = await ticketLink.count();
          onMeetingPage = false;
          await ticketLink.click();
        } else {
          await expect(ticketLink).toHaveCount(0);
          await expect(action.locator('a[href*="/management/human-inbox/"]')).toHaveCount(0);
          expect(meetingPageTicketReads).toEqual([]);
          ticketLinkCountOnMeeting = await ticketLink.count();
          onMeetingPage = false;
          await page.goto(`${fe}${href}`);
        }
        const ticketResponse = await ticketRead;
        expect(ticketResponse.status()).toBe(canAccessTicketRoute ? 200 : 404);
        if (canAccessTicketRoute) {
          const envelope = await ticketResponse.json(), ticket = envelope.data ?? envelope;
          await expect(page.getByTestId("inbox-meeting-action-ticket-id")).toHaveText(tid);
          if (ticket.acceptance_criterion) await expect(page.getByTestId("inbox-meeting-action-criterion").locator("details p")).toHaveText(ticket.acceptance_criterion);
          // This original work order belongs to the Persona. A response transition
          // alone must never turn the operator's read into a personal request.
          const ownerKind = ticket.assignee_kind ?? ticket.owner_kind ?? ticket.meeting_action?.assignee_kind;
          const state = ticket.action_state ?? ticket.state ?? ticket.status;
          await assertWorkHeader(page, locale, ticket.title || ticket.deliverable, state);
          if (ownerKind === "persona" && state !== "waiting_for_input") {
            const inbox = page.getByTestId("inbox-meeting-action-card");
            await expect(inbox.getByRole("heading", { name: locale === "zh-TW" ? "會議工作" : "Meeting work order", exact: true })).toBeVisible();
            await expect(inbox.getByRole("heading", { name: locale === "zh-TW" ? "會議工作需要您回覆" : "Meeting task needs your response", exact: true })).toHaveCount(0);
            await expect(inbox.getByTestId("inbox-meeting-action-form")).toHaveCount(0);
            await expect(inbox.getByTestId("meeting-action-next")).not.toBeEmpty();
          }
        } else {
          await expect(page.getByRole("heading", { level: 1, name: locale === "zh-TW" ? "找不到收件匣項目" : "Inbox item not found" })).toBeVisible();
          await expect(page.getByTestId("inbox-meeting-action-card")).toHaveCount(0);
          await expect(page.getByTestId("inbox-meeting-action-form")).toHaveCount(0);
          await expect(page.getByTestId("inbox-detail-header")).toHaveCount(0);
          await expect(page.getByTestId("inbox-action-source-details")).toHaveCount(0);
          await expect(page.locator("main")).not.toContainText(ownerId);
        }
        await noHorizontalOverflow(page);
        expect(writes).toBe(0);
        expect(await pair()).toEqual(before);
        await info.attach("hosted-readonly-result", { contentType: "application/json", body: JSON.stringify({
          principal, locale, width, pair: before, canAccessTicketRoute, ticketLinkCountOnMeeting,
          meetingPageTicketReads: meetingPageTicketReads.length,
          ticketEntry: canAccessTicketRoute ? "meeting_link_click" : "direct_route_goto",
          ticketHttp: ticketResponse.status(),
          sourceState: sourceAction.action_state ?? sourceAction.state, businessWrites: writes,
          criteria: sourceAction.acceptance_criterion ? "matches full owner source" : "not recorded", horizontalOverflow: false,
        }) });
        const authorization = identityResponse.request().headers().authorization;
        const logout = await request.post(bff + "/bff/logout", { headers: authorization ? { authorization } : {}, data: {} });
        expect(logout.status()).toBe(200);
      });
    }
  }
});

const originalChair = {
  tid: "rt-action-2062525f1f69efb40a3dee02571203bc",
  origin: "mtg-9857b34f04dac356", reviewing: "mtg-59471efd53feb455",
  historical: "mtg-c7bc36c4e4522551", firstTid: "rt-action-ac71eba28b4007b1941a4c4adceab910",
};

// The same normal-reading journey is reused against contract fixtures and an
// explicitly selected integrated hosted pair. It only navigates existing reads.
async function assertOriginalChairJourney(page: Page, locale: string, info: TestInfo, captureFixture = false) {
  const zh = locale === "zh-TW", { tid, origin, reviewing, historical, firstTid } = originalChair;
  const next = zh ? "下一步：由主席依原驗收條件重新審查" : "Next: the chair must re-review against the original acceptance criterion";
  const reason = zh ? "驗收依據與原條件不符" : "acceptance criterion differed from the original";
  const normal = zh ? "下一步：等待下次會議審查驗收" : "Next: awaiting review at the next meeting";
  const reviewHref = `/management/meetings/${reviewing}?action=${tid}`;
  await page.goto("/management/experiments");
  expect(await page.evaluate(() => localStorage.getItem("pantheon.locale"))).toBe(locale);
  const row = page.locator(`[data-testid="research-ticket-row"][data-ticket-id="${tid}"]`);
  await expect(row.getByTestId("research-ticket-state")).toHaveText(zh ? "已提交，尚未驗收" : "Submitted, not yet accepted");
  await expect(row.getByTestId("research-ticket-next")).toHaveText(next);
  await expect(row.getByTestId("research-ticket-failed-review")).toContainText(reason);
  await expect(row.getByRole("link", { name: new RegExp(reviewing) })).toHaveAttribute("href", reviewHref);
  const normalRows = page.getByTestId("research-ticket-row").filter({ has: page.getByTestId("research-ticket-next").filter({ hasText: normal }) });
  expect(await normalRows.count()).toBeGreaterThanOrEqual(3);
  await noHorizontalOverflow(page);
  if (captureFixture) await capture(page, info, "chair-research");
  const originalLink = row.getByRole("link", { name: zh ? "開啟會議" : "Open meeting", exact: true });
  await expect(originalLink).toHaveAttribute("href", `/management/meetings/${origin}?action=${tid}`);
  await originalLink.click();
  const action = page.getByTestId(`meeting-action-${tid}`);
  await expect(action.getByTestId("meeting-action-next")).toHaveText(next);
  await expect(action.getByTestId("meeting-action-failed-review")).toContainText(reason);
  await expect(action.getByTestId("meeting-action-current")).toContainText(zh ? "第 1 版" : "Revision 1");
  await noHorizontalOverflow(page);
  if (captureFixture) await capture(page, info, "chair-issuing");
  await action.getByRole("link", { name: new RegExp(reviewing) }).click();
  await expect(page).toHaveURL(new RegExp(`${reviewing}\\?action=${tid}$`));
  await expect(action.getByTestId("meeting-action-next")).toHaveText(next);
  await expect(action.getByTestId("meeting-action-failed-review")).toContainText(reason);
  await expect(action.getByTestId("meeting-action-at-meeting")).toContainText(zh ? "主席審查未生效" : "chair review of revision 1 did not take effect");
  await noHorizontalOverflow(page);
  if (captureFixture) await capture(page, info, "chair-reviewing");
  await page.goto("/management/meetings?tab=history");
  await expect(page.getByTestId(`meeting-conclusion-${reviewing}`)).toContainText(zh ? "1 項交辦或審查未生效" : "1 assignment or review did not take effect");
  await expect(page.getByTestId(`meeting-conclusion-${reviewing}`)).not.toContainText(zh ? "退回" : "action rejected");
  await noHorizontalOverflow(page);
  if (captureFixture) await capture(page, info, "chair-meeting-history");
  await page.goto(`/management/meetings/${historical}?action=${firstTid}`);
  const first = page.getByTestId(`meeting-action-${firstTid}`);
  await expect(first.getByTestId("meeting-action-at-meeting")).toContainText(zh ? "開會當時第 0 版 · 尚未執行" : "At the meetingRevision 0 · Not executed yet");
  await expect(first.getByTestId("meeting-action-current")).toContainText(zh ? "目前第 1 版" : "CurrentlyRevision 1");
  await expect(first.getByTestId("meeting-action-current")).toContainText(zh ? "提交時間" : "Submitted at");
  await expect(first.getByTestId("meeting-action-next")).toHaveText(normal);
  await expect(first.getByTestId("meeting-action-failed-review")).toHaveCount(0);
  await noHorizontalOverflow(page);
  if (captureFixture) await capture(page, info, "chair-first-submission-timeline");
}

test.describe("Original chair readback fixtures", () => {
  test.skip(targetsExternalE2eEnvironment(), "Contract fixtures require loopback");
  for (const locale of ["zh-TW", "en-US"]) for (const width of [390, 1440]) {
    test(`${locale}-${width}`, async ({ page }, info) => {
      const { tid, origin, reviewing, historical, firstTid } = originalChair;
      const ref = { action_id: tid, origin_meeting_id: origin, reviewing_meeting_id: reviewing,
        reviewing_meeting_href: `/management/meetings/${reviewing}?action=${tid}`, submitted_revision: 1,
        reason: "invalid_review_criterion_or_evidence", detail: "criterion_changed", reviewed_at: "2026-12-02T10:15:59Z" };
      const current = { state: "submitted", revision: 1, required_actor: "consultation-svc", submitted_at: "2026-12-02T10:08:49Z",
        evidence_refs: [{ kind: "research_note", artifact_id: "note-original-chengchuan" }] };
      const action = { ticket_id: tid, meeting_id: origin, owner_kind: "persona", owner_id: "persona-chengchuan", owner_display_name: "澄川",
        state: "open", revision: 0, executed: false, deliverable: "research_note", required_actor: "persona-chengchuan",
        live_owner_status: { status: "ok", ticket: current }, last_failed_chair_review: ref };
      const baseMeeting = { meeting_type: "MT-1", topic: "澄川 original review", status: "closed", outcome: "ACTIONS_ADOPTED",
        anonymised_labels_revealed: true, participants: [], rounds: [], proposals: [], writebacks: [],
        action_read: { status: "ok" }, conclusion: { proposal_count: 0, adopted_action_count: 1, rejected_action_count: 1, has_dissent_memo: true, convened_by_kind: "persona" } };
      const meetings: Record<string, unknown> = {
        [origin]: { ...baseMeeting, meeting_id: origin, actions: [action], prior_actions: [] },
        [reviewing]: { ...baseMeeting, meeting_id: reviewing, actions: [], prior_actions: [{ ...action, state: "submitted", revision: 1 }], prior_action_review_failures: [ref] },
        [historical]: { ...baseMeeting, meeting_id: historical, meeting_type: "MT-2", actions: [], prior_actions: [{ ...action,
          ticket_id: firstTid, meeting_id: "mtg-e585f6a827ede4d4", last_failed_chair_review: undefined }], prior_action_review_failures: [] },
      };
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((language) => localStorage.setItem("pantheon.locale", language), locale);
      await installContainedLoopbackAuth(page, { roles: ["operator"] });
      let writes = 0;
      const ticketReads: string[] = [];
      await page.route("**/*", async (route) => {
        const p = new URL(route.request().url()).pathname;
        if (!p.startsWith("/bff/") && !p.startsWith("/api/")) return route.fallback();
        if (route.request().method() === "OPTIONS") return json(route, {});
        if (route.request().method() !== "GET") { writes++; return json(route, {}, 403); }
        if (p.startsWith("/api/v1/research/tickets")) ticketReads.push(p);
        if (p === "/api/v1/research/tickets") return json(route, { data: [{ ...action, ...current }, ...[1, 2, 3].map((i) => ({ ...action, ...current, ticket_id: `ordinary-${i}`, last_failed_chair_review: undefined }))] });
        if (p === "/bff/management/meetings") return json(route, { status: "ok", data: { items: Object.values(meetings) } });
        const mid = p.split("/").at(-1)!;
        if (meetings[mid]) return json(route, { status: "ok", data: meetings[mid] });
        if (p === "/bff/events/stream") return route.fulfill({ status: 200, contentType: "text/event-stream", body: ": connected\n\n" });
        return json(route, { data: { items: [] }, items: [] });
      });
      await installContainedLoopbackAuthAuthority(page, { roles: ["operator"] });
      await assertOriginalChairJourney(page, locale, info, true);
      expect(writes).toBe(0);
      expect(ticketReads.every((p) => p === "/api/v1/research/tickets")).toBe(true);
      await info.attach("original-chair-contract-result", { contentType: "application/json", body: JSON.stringify({ locale, width, businessWrites: writes, ticketReads, source: "intercepted contract fixtures; not hosted acceptance" }) });
    });
  }
});

test.describe("@approval-hosted original chair readback", () => {
  test.skip(!targetsExternalE2eEnvironment() || process.env.ORIGINAL_CHAIR_HOSTED !== "1", "Requires explicit integrated pair and authorized hosted credentials");
  for (const locale of ["zh-TW", "en-US"]) for (const width of [390, 1440]) {
    test(`${locale}-${width}`, async ({ page, request }, info) => {
      const fe = "https://app.dev.mvl-cap.tw", bff = "https://api.dev.mvl-cap.tw";
      const required = (key: string) => { const value = process.env[key]; if (!value) throw new Error(`Missing ${key}`); return value; };
      expect(process.env.PANTHEON_FE_BASE_URL).toBe(fe);
      const expectedFe = required("MEETING_ACTION_EXPECTED_FE"), expectedBff = required("MEETING_ACTION_EXPECTED_BFF");
      const pair = async () => {
        const manifest = await (await request.get(fe + "/deployment.json")).json();
        const version = await (await request.get(bff + "/bff/version")).json();
        expect(manifest.frontendSha).toBe(expectedFe);
        expect(manifest.bffCommit).toBe(expectedBff);
        expect(version.source_commit_sha).toBe(expectedBff);
        return { fe: expectedFe, bff: expectedBff };
      };
      const before = await pair();
      let writes = 0;
      await page.context().route("**/*", async (route) => {
        const req = route.request(), u = new URL(req.url());
        if (["GET", "HEAD", "OPTIONS"].includes(req.method()) ||
          (u.origin === bff && ["/bff/auth/dev-login", "/bff/auth/refresh", "/bff/logout"].includes(u.pathname))) return route.continue();
        writes++; return route.abort("blockedbyclient");
      });
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((language) => localStorage.setItem("pantheon.locale", language), locale);
      await installHostedDevLogin(page, { clientId: required("PANTHEON_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_ID"),
        clientSecret: required("PANTHEON_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_SECRET"), tenantId: required("MEETING_ACTION_TENANT_ID") });
      const meRead = page.waitForResponse((r) => new URL(r.url()).pathname === "/bff/me" && r.status() === 200);
      meRead.catch(() => {});
      let authorization: string | undefined;
      page.on("request", (req) => {
        if (new URL(req.url()).pathname === "/bff/me") authorization = req.headers().authorization;
      });
      try {
        await assertOriginalChairJourney(page, locale, info);
        const meResponse = await meRead, envelope = await meResponse.json(), me = envelope.data ?? envelope;
        expect(me.roles).toContain("operator");
        expect(me.tenant_id ?? me.tenant?.id ?? me.user?.tenant_id).toBe(process.env.MEETING_ACTION_TENANT_ID);
        expect(writes).toBe(0);
        expect(await pair()).toEqual(before);
        await info.attach("original-chair-hosted-result", { contentType: "application/json", body: JSON.stringify({ locale, width, pair: before, businessWrites: writes, original: originalChair, outcome: "passed" }) });
      } finally {
        const logout = await request.post(bff + "/bff/logout", { headers: authorization ? { authorization } : {}, data: {} });
        expect(logout.status()).toBe(200);
      }
    });
  }
});
