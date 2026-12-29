#!/usr/bin/env node
// MGMT-GAP-006: hosted management production acceptance harness.
//
// Crawls the hosted management console (authenticated, strict-live BFF
// mode) and asserts the acceptance list from
// docs/bff/execution-tasks/2026-06-30-management-console-production-gap/MGMT-GAP-006-production-acceptance-harness.md
// (Pantheon repo):
//   - visible nav routes + hidden legacy aliases;
//   - canonical final paths for known aliases (fails on direct-render);
//   - per-route BFF endpoint capture;
//   - no silent seed fallback in strict-live mode;
//   - detail-route honesty (undefined/NaN/blank) on live-id + fixture-id
//     detail routes;
//   - session/RBAC consistency (`/bff/me` vs privileged reads);
//   - write-CTA mock-success risk via a source-scan cross-check (no real
//     writes are performed by default — see --click-write-ctas);
//   - console/CORS failures;
//   - button/disabled-button counts with reasons;
//   - the MGMT-LOAD-006/007 load/release gate manifest reports
//     `result.pass === true`.
//
// Usage:
//   node scripts/accept-management-hosted-production.mjs \
//     [--load-gate-manifest <path>] [--src-scan-dir <path>] [--out-dir <path>]
//   node scripts/accept-management-hosted-production.mjs --load-gate-only
//   node scripts/accept-management-hosted-production.mjs --readability-only true  (read-only advisory probe;
//     PANTHEON_FE_BASE_URL + viewer token via BFF_AUTH_TOKEN; writes management-readability-*.json)
//     Optional --routes /management/experiments/rtask-20261125-014 (comma-separated paths;
//     replaces baseline routes in readability-only mode).
//
// Env overrides mirror the sibling hosted probes (see
// scripts/probe-hosted-browser-bff.mjs / scripts/validate-management-live-deep.mjs):
//   PANTHEON_FE_BASE_URL, PANTHEON_BFF_BASE_URL, PANTHEON_AUDIT_OUT_DIR,
//   PANTHEON_LOAD_BASELINE_OUT_DIR, PANTHEON_LOAD_GATE_MANIFEST,
//   PANTHEON_BFF_SMOKE_BEARER_TOKEN, PANTHEON_TENANT_ID.
//   PANTHEON_ACCEPT_CONCURRENCY: 1 (default), or opt in to 2–4 pages.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  bearerAuthorization,
  normalizeOptionalBearerToken,
} from "./lib/bearer-token.mjs";
import { installPinnedBffBearer, pinnedTargetProblem } from "./lib/pinned-browser-bff-bearer.mjs";
import { readabilityResult, summarizeReadability, readabilityMarkdown } from "./lib/management-readability.mjs";
import { runDataSourceDetailChecks, dataSourceDetailMarkdown } from "./lib/data-source-detail-check.mjs";
import { BASELINE_ROUTES, expectedCanonicalPath, ENTITY_LIST_ENDPOINTS } from "./lib/management-routes.mjs";

// --- argv / env --------------------------------------------------------

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = "true";
    }
  }
  return args;
}

const argv = parseArgs(process.argv.slice(2));

function trimTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

const FE_BASE = trimTrailingSlash(process.env.PANTHEON_FE_BASE_URL || "https://app.dev.mvl-cap.tw");
const BFF_BASE = trimTrailingSlash(process.env.PANTHEON_BFF_BASE_URL || "https://api.dev.mvl-cap.tw");
const OUT_DIR = argv["out-dir"] || process.env.PANTHEON_AUDIT_OUT_DIR || ".lovable/audits";
const SRC_SCAN_DIR = argv["src-scan-dir"] || "src/management";
const LOAD_GATE_MANIFEST = argv["load-gate-manifest"] || process.env.PANTHEON_LOAD_GATE_MANIFEST || "";
const LOAD_BASELINE_DIR = argv["load-baseline-dir"] || process.env.PANTHEON_LOAD_BASELINE_OUT_DIR || OUT_DIR;
const ROUTE_TIMEOUT_MS = Number(process.env.PANTHEON_ACCEPT_ROUTE_TIMEOUT_MS || 20_000);
const SETTLE_TIMEOUT_MS = Number(process.env.PANTHEON_ACCEPT_SETTLE_TIMEOUT_MS || 15_000);
const concurrency = Number(process.env.PANTHEON_ACCEPT_CONCURRENCY || 1);
const ACCEPT_CONCURRENCY = [2, 3, 4].includes(concurrency) ? concurrency : 1;
const CLICK_WRITE_CTAS = argv["click-write-ctas"] === "true" || process.env.PANTHEON_ACCEPT_CLICK_WRITE_CTAS === "1";
const STRICT_SOURCE_SCAN = process.env.PANTHEON_ACCEPT_STRICT_SOURCE_SCAN === "1";
const LOAD_GATE_ONLY = argv["load-gate-only"] === "true";
// FE-GATE-READABILITY-PROBE-20261120: read-only standalone readability probe.
const READABILITY_ONLY = argv["readability-only"] === "true";

// Let the BFF select the authenticated tenant unless the caller explicitly
// selects one. Apply that same selection to browser and Node read probes.
const TENANT_ID = (process.env.PANTHEON_TENANT_ID || "").trim();
const BEARER_TOKEN = normalizeOptionalBearerToken(
  process.env.PANTHEON_BFF_SMOKE_BEARER_TOKEN || process.env.BFF_AUTH_TOKEN || ""
);

// Release-gate credential boundary: a short-lived BFF bearer is released only to
// the maintained dev BFF origin, and only while the browser target is the
// maintained dev FE origin or the local exact-candidate preview. The token is
// attached per-request to that BFF origin; it is never written to browser
// storage (the retired bearer storage keys
// are not read by the strict FE and are not recreated here).

const RETRYABLE_HTTP_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nowStamp() {
  return new Date().toISOString().slice(0, 10);
}

function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim()))];
}

function currentSha() {
  try {
    return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

// --- Playwright ----------------------------------------------------------

async function loadChromium() {
  try {
    return (await import("@playwright/test")).chromium;
  } catch {
    console.error("Missing @playwright/test. Install with: npm install -D @playwright/test && npx playwright install chromium");
    process.exit(2);
  }
}

const CORS_PATTERN = /has been blocked by cors|cors policy|cross-origin request blocked/i;
const RENDER_CRASH_PATTERN = /ReferenceError|is not defined|Cannot read propert|is not a function|TypeError:|Uncaught /i;
const NET_FAIL_PATTERN = /net::ERR_|failed to fetch/i;

function classifyConsoleError(text) {
  if (CORS_PATTERN.test(text)) return "cors";
  if (NET_FAIL_PATTERN.test(text)) return "network";
  if (RENDER_CRASH_PATTERN.test(text)) return "render_crash";
  return "benign";
}

const MOCK_TEXT_PATTERNS = [
  { id: "seed_fallback_armed", pattern: /seed fallback armed/i, severity: "fail" },
  { id: "mock_write_success", pattern: /(mock|demo|示範)[^.]{0,20}(success|已成功|已儲存|saved)|( success|已成功|已儲存|saved)[^.]{0,20}(mock|demo|示範)/i, severity: "fail" },
  { id: "mock_mode_label", pattern: /mock mode|demo mode|模擬模式|示範模式/i, severity: "info" },
  { id: "fallback_standby", pattern: /fallback standby/i, severity: "info" },
];

const DETAIL_HONESTY_PATTERNS = [
  { id: "raw_undefined", pattern: /\bundefined\b/ },
  { id: "raw_object", pattern: /\[object Object\]/ },
  { id: "raw_nan", pattern: /\bNaN\b/ },
  { id: "invalid_date", pattern: /Invalid Date/ },
];

function textFindings(text) {
  const mock = [];
  for (const rule of MOCK_TEXT_PATTERNS) {
    const match = text.match(rule.pattern);
    if (match) mock.push({ id: rule.id, severity: rule.severity, sample: match[0].slice(0, 120) });
  }
  const honesty = [];
  for (const rule of DETAIL_HONESTY_PATTERNS) {
    if (rule.pattern.test(text)) honesty.push(rule.id);
  }
  return { mock, honesty };
}

function isBffUrl(url) {
  try {
    if (new URL(url).origin !== new URL(BFF_BASE).origin) return false;
    const pathname = new URL(url).pathname;
    return pathname.startsWith("/bff/") || ["/health", "/healthz", "/readyz", "/openapi.json"].includes(pathname);
  } catch {
    return false;
  }
}

// Supported canonical reads live under /api/v1 on the exact maintained BFF
// origin. Arbitrary same-origin static URLs and other origins are not data.
function isCanonicalApiUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === new URL(BFF_BASE).origin && parsed.pathname.startsWith("/api/v1/");
  } catch {
    return false;
  }
}

async function gotoRouteWithRetry(page, targetUrl, transport, beforeAttempt = () => {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    // The transport arms its request hold before draining, so renderer work
    // arriving after the drain cannot race this document replacement.
    beforeAttempt(attempt);
    lastError = await transport.navigate(page, targetUrl, { timeout: ROUTE_TIMEOUT_MS });
    if (!lastError) return null;
    await page.waitForTimeout(750).catch(() => {});
  }
  return lastError;
}

// An honest not-found message may legitimately be short (zh-TW "找不到策略
// stg_001。" is 14 chars); only non-not-found content is held to the minimum.
function shortContentIncomplete(content, honestNotFound) {
  return !honestNotFound && String(content).trim().length <= 15;
}

// These routes deliberately have no finite route-specific BFF read. Shell/auth
// reads and all other readiness/error rules still apply; no implicit exemption.
const NO_ROUTE_DATA_READS = Object.freeze({
  "/management/settings": "Local preferences and static forms; no route-specific BFF data is read.",
});

const SHADOW_PROMPT_NO_DATA_READ_REASON =
  'Shadow comparison prompt awaits an operator-supplied decision id ([data-testid="shadow-prompt"]); no route-specific BFF data is read until a decision id is submitted.';

const LOADING_TEXT_PATTERN =
  /(?:^|\n)\s*(?:Loading(?:\s*[.…]+)?|Verifying (?:Pantheon session|Agora access)[.…]*|正在載入(?:中)?(?:\s*[.…]+)?|(?:資料)?載入中(?:\s*[.…]+)?|載入\s*[.…]+)\s*(?:$|\n)/iu;

function resolveNoDataReadReason(routePath, snapshot) {
  const requestedPathname = String(routePath || "").split("?")[0];
  if (Object.hasOwn(NO_ROUTE_DATA_READS, requestedPathname)) {
    return NO_ROUTE_DATA_READS[requestedPathname];
  }
  if (requestedPathname === "/management/performance" && snapshot?.shadowPrompt) {
    try {
      const params = new URL(String(routePath || ""), "http://local").searchParams;
      if (params.get("tab") === "shadow" && !(params.get("decision") || "").trim()) {
        return SHADOW_PROMPT_NO_DATA_READ_REASON;
      }
    } catch {
      return null;
    }
  }
  return null;
}

// FE-CRAWL-FAILED-READ-DETAIL-20261126: explicit stream rule. The live event
// stream is a long-lived transport, never a finite route data read (isDataUrl
// excludes it). When a Last-Event-ID falls outside the BFF replay window the
// BFF answers 409 replay_unavailable, and the FE contract (liveSse fetchSse)
// drops the id and reconnects. That 409 is a handled resync, not a page data
// failure. Only the listed method/path/status is excused; every other stream
// status >= 400 (401/403/5xx) and any 409 on another path still fails.
const STREAM_RESPONSE_RULES = Object.freeze({
  "/bff/events/stream": Object.freeze({ method: "GET", excusedStatuses: Object.freeze([409]), rule: "stream_replay_resync" }),
});

function streamResponseRule(method, pathname, status) {
  if (!Object.hasOwn(STREAM_RESPONSE_RULES, pathname)) return null;
  const rule = STREAM_RESPONSE_RULES[pathname];
  return method === rule.method && rule.excusedStatuses.includes(status) ? rule.rule : null;
}

// FE-VIEWER-APPROVALS-NO-PERMISSION-STATE-20261126: honest no-permission rule.
// The BFF answers a read the role cannot perform with a typed 403:
//   { error: { code, details: { permission_state: "no_permission", surface } } }
// (or the same error under `detail.error`). Mirroring the honest-not-found
// rule, such a read is honest only when the response is that typed 403 AND
// the page visibly renders the no-permission state
// ([data-permission-state="no_permission"]) for the same surface. An untyped
// 403, a typed 403 without the rendered state, a 401 and a 5xx still fail.
function typedNoPermission(status, body) {
  if (status !== 403 || !body || typeof body !== "object") return null;
  const payload = body.error && typeof body.error === "object" ? body.error
    : body.detail && typeof body.detail === "object" && body.detail.error && typeof body.detail.error === "object" ? body.detail.error
    : null;
  if (!payload || typeof payload.code !== "string") return null;
  const details = payload.details;
  if (!details || typeof details !== "object" || details.permission_state !== "no_permission") return null;
  const surface = typeof details.surface === "string" && details.surface.trim() ? details.surface : null;
  return { surface };
}

// `renderedSurfaces` lists the surface of each visible no-permission marker
// ("" when the marker names none). A typed answer naming a surface needs a
// marker for that surface; one naming none needs any marker.
function honestNoPermission(status, noPermission, renderedSurfaces) {
  if (status !== 403 || !noPermission || !Array.isArray(renderedSurfaces) || renderedSurfaces.length === 0) return false;
  return noPermission.surface === null || renderedSurfaces.includes(noPermission.surface);
}

// Per-route failed-read detail is bounded so a bad release cannot balloon the
// crawl artifact: at most FAILED_READ_CAP_PER_ROUTE entries per route (counted
// failures first) and FAILED_READ_CAP_PER_RUN entries across the whole run.
const FAILED_READ_CAP_PER_ROUTE = 12;
const FAILED_READ_CAP_PER_RUN = 300;

// Keep the pathname and query keys only; query values, tokens, cookies and
// response bodies are never recorded in the failed-read detail.
function sanitizeReadPath(url) {
  try {
    const parsed = new URL(url);
    const keys = [...new Set(parsed.searchParams.keys())];
    const query = keys.length ? `?${keys.map((key) => `${encodeURIComponent(key)}=`).join("&")}` : "";
    return `${parsed.pathname}${query}`.slice(0, 200);
  } catch {
    return "(unparseable)";
  }
}

// Classify one attributed request of the current document at the verdict
// boundary. Returns null when the request did not fail and is not incomplete.
// `counted` mirrors the verdict: true only when the read contributed to
// api_data_failure or data_reads_incomplete.
function readProblem({ entry, isDataRead, read, honestNotFound, renderedNoPermission = [], atMs }) {
  let reason = null;
  let counted = false;
  let notFoundExcused = false;
  let noPermissionExcused = false;
  let streamRule = null;
  let pathname = "";
  try { pathname = new URL(entry.url).pathname; } catch { /* keep empty */ }
  if (typeof entry.status === "number" && entry.status >= 400) {
    reason = "http_status";
    notFoundExcused = entry.status === 404 && honestNotFound;
    noPermissionExcused = honestNoPermission(entry.status, entry.noPermission, renderedNoPermission);
    streamRule = streamResponseRule(entry.method, pathname, entry.status);
    counted = !notFoundExcused && !noPermissionExcused && !streamRule;
  } else if (entry.failedAtMs !== null && entry.failedAtMs !== undefined) {
    reason = "network_error";
    counted = isDataRead; // a failed data read leaves data_reads_incomplete
  } else if (isDataRead) {
    if (entry.status === null || entry.status === undefined) reason = "pending_response";
    else if (!read || !read.complete) reason = "pending_body";
    else if (!(entry.status >= 200 && entry.status < 300)) reason = "unexpected_status";
    else if (!read.valid) reason = "invalid_body";
    counted = reason !== null;
  }
  if (!reason) return null;
  const endAt = entry.responseAtMs ?? entry.failedAtMs;
  return {
    method: entry.method,
    path: sanitizeReadPath(entry.url),
    status: typeof entry.status === "number" ? entry.status : null,
    error: reason === "network_error" ? String(entry.failure || "request failed").replace(/\s+/g, " ").slice(0, 120) : null,
    elapsedMs: Math.max(0, Math.round((endAt ?? atMs) - entry.startedAtMs)),
    pending: endAt === null || endAt === undefined,
    reason,
    honestNotFound: notFoundExcused,
    honestNoPermission: noPermissionExcused,
    streamRule,
    counted,
  };
}

function failedReadDetail(inputs, { honestNotFound, renderedNoPermission = [], atMs, cap = FAILED_READ_CAP_PER_ROUTE }) {
  const problems = inputs.map((input) => readProblem({ ...input, honestNotFound, renderedNoPermission, atMs })).filter(Boolean);
  // Stable: counted failures first, then excused/diagnostic entries in request order.
  const ordered = [...problems.filter((p) => p.counted), ...problems.filter((p) => !p.counted)];
  return { reads: ordered.slice(0, cap), omitted: Math.max(0, ordered.length - cap) };
}

// Apply the per-run cap in crawl order; truncated routes keep an omitted count.
function capFailedReadsPerRun(routes, cap = FAILED_READ_CAP_PER_RUN) {
  let remaining = cap;
  let omitted = 0;
  for (const route of routes) {
    const reads = route.failedReads || [];
    const keep = Math.min(reads.length, remaining);
    if (keep < reads.length) {
      route.failedReadsOmitted = (route.failedReadsOmitted || 0) + (reads.length - keep);
      route.failedReads = reads.slice(0, keep);
    }
    remaining -= keep;
    omitted += route.failedReadsOmitted || 0;
  }
  return { capPerRoute: FAILED_READ_CAP_PER_ROUTE, capPerRun: cap, recorded: cap - remaining, omitted };
}

async function crawlRoute(page, route, { source, transport }) {
  const requests = [];
  const responses = [];
  const failedRequests = [];
  const consoleErrors = [];
  const routeRequests = new Set();
  const dataReads = [];
  const readByRequest = new Map();
  const startedAt = Date.now();
  const requestTimeline = new Map();
  const navigationAttempts = [];
  let attempt = 0;
  let awaitingCommit = false;
  let documentCommitted = false;
  const elapsed = () => Date.now() - startedAt;
  const clearDocumentReads = (reason) => {
    for (const entry of requestTimeline.values()) {
      if (entry.attributed) { entry.attributed = false; entry.exclusionReason = reason; }
    }
    requests.length = responses.length = failedRequests.length = dataReads.length = 0;
    routeRequests.clear();
    readByRequest.clear();
  };
  const beforeAttempt = (number) => {
    attempt = number;
    documentCommitted = false;
    awaitingCommit = false;
    clearDocumentReads("superseded_navigation_attempt");
    navigationAttempts.push({ attempt, startedAtMs: elapsed(), committedAtMs: null });
  };
  const onFrameNavigated = (frame) => {
    if (frame !== page.mainFrame() || !awaitingCommit) return;
    awaitingCommit = false;
    documentCommitted = true;
    navigationAttempts.at(-1).committedAtMs = elapsed();
  };
  const isDataUrl = (url) => {
    const pathname = new URL(url).pathname;
    return ((isBffUrl(url) && pathname.startsWith("/bff/")) || isCanonicalApiUrl(url)) &&
      !["/bff/me", "/bff/auth/readiness", "/bff/management/shell-summary"].includes(pathname) &&
      !/\/(?:stream|events)(?:\/|$)/u.test(pathname);
  };

  const onRequest = (req) => {
    // Playwright emits the main-frame commit before the new document's script
    // requests. A frame object survives document replacement: frame equality
    // alone would credit the previous document's pre-commit reads/aborts.
    let mainDocument = false;
    try { mainDocument = req.frame() === page.mainFrame(); } catch { /* service worker */ }
    if (mainDocument && req.isNavigationRequest()) {
      clearDocumentReads("replaced_document");
      awaitingCommit = true;
      documentCommitted = false;
    }
    const url = req.url();
    if (!isBffUrl(url) && !isCanonicalApiUrl(url)) return;
    const attributed = documentCommitted && mainDocument;
    const timingStart = req.timing().startTime;
    const entry = {
      attempt, method: req.method(), url,
      attributed, exclusionReason: attributed ? null : "outside_current_document",
      startedAtMs: timingStart > 0 ? timingStart - startedAt : elapsed(),
      observedAtMs: elapsed(), responseAtMs: null, finishedAtMs: null, failedAtMs: null,
      status: null, failure: null, noPermission: null,
    };
    requestTimeline.set(req, entry);
    if (!attributed) return;
    requests.push({ method: req.method(), url });
    if (isDataUrl(url) && req.method() === "GET" && req.resourceType?.() !== "eventsource") {
      routeRequests.add(req);
    }
  };
  const onResponse = (res) => {
    const req = res.request();
    const entry = requestTimeline.get(req);
    if (!entry) return; // Never credit an in-flight request from the prior route.
    entry.responseAtMs = elapsed();
    entry.status = res.status();
    if (!entry.attributed || entry.attempt !== attempt) return;
    const url = res.url();
    const status = res.status();
    responses.push({ status, method: req.method(), url, entry });
    // Fetch-based SSE can also use a custom URL. Never wait for its body,
    // but keep the status above so a stream error still fails the API check.
    if (/^text\/event-stream\b/i.test(res.headers?.()["content-type"] || "")) {
      routeRequests.delete(req);
      return;
    }
    const isRouteRead = routeRequests.has(req);
    if (!isRouteRead && status !== 403) return;
    const read = isRouteRead ? { path: new URL(url).pathname, status, complete: false, valid: false, noPermission: null } : null;
    if (read) {
      dataReads.push(read);
      readByRequest.set(req, read);
    }
    // Do not keep response bodies or credentials. A response header alone does
    // not establish that finite route data arrived; open streams are excluded.
    // A 403 body is inspected only for the typed no-permission shape.
    void res.json().then((body) => {
      const noPermission = typedNoPermission(status, body);
      entry.noPermission = noPermission;
      if (read) {
        read.noPermission = noPermission;
        read.valid = body !== null && typeof body === "object" && !body.error && body.ok !== false && body.success !== false;
      }
    }, () => {}).finally(() => { if (read) read.complete = true; });
  };
  const onRequestFailed = (req) => {
    const entry = requestTimeline.get(req);
    if (!entry) return;
    entry.failedAtMs = elapsed();
    entry.failure = req.failure()?.errorText || "";
    if (entry.attributed && entry.attempt === attempt) {
      failedRequests.push({ method: req.method(), url: req.url(), failure: entry.failure });
    }
  };
  const onRequestFinished = (req) => {
    const entry = requestTimeline.get(req);
    if (entry) entry.finishedAtMs = elapsed();
  };
  const onConsole = (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  };

  page.on("framenavigated", onFrameNavigated);
  page.on("requestfinished", onRequestFinished);
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfailed", onRequestFailed);
  page.on("console", onConsole);

  const requestedPathname = route.path.split("?")[0];
  const targetUrl = `${FE_BASE}${route.path}`;
  let status = "ok";
  let navError = "";
  let finalUrl = "";
  let bodyText = "";
  let rawObjectLink = false;
  let dataReasons = ["navigation_incomplete"];
  let noDataReadReason = NO_ROUTE_DATA_READS[requestedPathname] || null;
  let verdictReads = [];
  let verdictRequests = [];
  let verdictFailedReads = { reads: [], omitted: 0 };
  const freezeEvidence = (honestNotFound = false, renderedNoPermission = []) => {
    verdictReads = dataReads.map((read) => ({ ...read }));
    verdictRequests = [...requestTimeline.values()].map((entry) => ({ ...entry }));
    const inputs = [];
    for (const [req, entry] of requestTimeline) {
      if (!entry.attributed || entry.attempt !== attempt) continue;
      inputs.push({ entry: { ...entry }, isDataRead: routeRequests.has(req), read: readByRequest.get(req) && { ...readByRequest.get(req) } });
    }
    verdictFailedReads = failedReadDetail(inputs, { honestNotFound, renderedNoPermission, atMs: elapsed() });
  };

  try {
    const navErrorMaybe = await gotoRouteWithRetry(page, targetUrl, transport, beforeAttempt);
    if (navErrorMaybe) throw navErrorMaybe;
    // Reuse the existing settle budget for auth, lazy-route resolution,
    // redirects and finite data. A long loading message is never readiness.
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    const expectedPath = expectedCanonicalPath(requestedPathname, route.path.slice(requestedPathname.length)) || requestedPathname;
    let ready = false;
    do {
      const snapshot = await page.evaluate(() => {
        const content = document.querySelector("main") || document.body;
        const clone = content ? content.cloneNode(true) : null;
        if (clone) {
          clone.querySelectorAll('button, [role="button"], input, select, textarea').forEach((el) => el.remove());
          clone.querySelectorAll(
            "address, article, aside, blockquote, br, details, dialog, dd, div, dl, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hgroup, hr, li, main, nav, ol, p, pre, section, table, tbody, td, tfoot, th, thead, tr, ul",
          ).forEach((el) => { el.before("\n"); el.after("\n"); });
        }
        return {
          path: window.location.pathname, finalUrl: window.location.pathname + window.location.search,
          // Only retain the verdict, never link query values.
          rawObjectLink: Array.from(document.querySelectorAll("a[href]")).some((link) =>
            /(?:\[|%5[Bb])object(?: |%20|\+)Object(?:\]|%5[Dd])/.test(link.getAttribute("href"))),
          body: document.body?.innerText || "", content: content?.innerText || "",
          loadingText: clone ? (clone.innerText || clone.textContent || "") : (content?.innerText || ""),
          shadowPrompt: Boolean(content?.querySelector('[data-testid="shadow-prompt"]') || document.querySelector('[data-testid="shadow-prompt"]')),
          busy: Boolean(document.querySelector('[data-testid="route-chunk-loading"]') ||
            content?.matches('[aria-busy="true"], [data-state="loading"]') ||
            content?.querySelector('[aria-busy="true"], [data-state="loading"]')),
          login: Boolean(document.querySelector('input[type="password"]')),
          // Visible no-permission markers (FE NoPermissionState / NoPermissionBadge).
          noPermissionSurfaces: Array.from(document.querySelectorAll('[data-permission-state="no_permission"]'))
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => el.getAttribute("data-permission-surface") || ""),
        };
      });
      finalUrl = snapshot.finalUrl;
      bodyText = snapshot.body;
      rawObjectLink = snapshot.rawObjectLink;
      const loading = LOADING_TEXT_PATTERN.test(snapshot.loadingText ?? snapshot.content);
      const dataError = /(?:^|\n)\s*(?:Failed to (?:load|fetch)|Unable to load|載入失敗|無法載入|資料讀取失敗)/iu.test(snapshot.content);
      // Historical fixture ids may honestly render not-found. Live-id details
      // must return real data; a 404 there is a failure.
      const honestNotFound = route.kind === "detail-or-alias" && source === "baseline-or-live-nav" &&
        /not found|找不到|不存在/iu.test(snapshot.content);
      // A typed no-permission 403 is honest only while the page shows it.
      const renderedNoPermission = Array.isArray(snapshot.noPermissionSurfaces) ? snapshot.noPermissionSurfaces : [];
      noDataReadReason = resolveNoDataReadReason(route.path, snapshot);
      // Freeze reads and request evidence at this verdict boundary; a pending
      // res.json() or later navigation must not mutate the returned result.
      freezeEvidence(honestNotFound, renderedNoPermission);
      const validReads = verdictReads.filter((read) => read.complete &&
        ((read.status >= 200 && read.status < 300 && read.valid) || (read.status === 404 && honestNotFound) ||
          honestNoPermission(read.status, read.noPermission, renderedNoPermission)));
      const failedReads = verdictReads.filter((read) => read.complete && !validReads.includes(read));
      // The route segment and the API path may spell the same opaque id
      // differently (":" vs "%3A"). Compare exactly one decoded segment each;
      // an encoded separator (%2F) stays inside its segment and a literal
      // percent ("%25") never collapses into another id.
      const entityEndpoint = route.entity && ENTITY_LIST_ENDPOINTS[route.entity];
      const decodeSegment = (value) => { try { return decodeURIComponent(value); } catch { return value; } };
      const expectedSegment = decodeSegment(route.path.split("?")[0].split("/").pop());
      const entityDataReady = !entityEndpoint || validReads.some((read) =>
        read.path.startsWith(`${entityEndpoint}/`) && !read.path.slice(entityEndpoint.length + 1).includes("/") &&
        decodeSegment(read.path.slice(entityEndpoint.length + 1)) === expectedSegment);
      const apiFailure = responses.some((response) => response.status >= 400 &&
        !(response.status === 404 && honestNotFound) &&
        !honestNoPermission(response.status, response.entry?.noPermission, renderedNoPermission) &&
        !streamResponseRule(response.method, new URL(response.url).pathname, response.status));
      dataReasons = [
        snapshot.path !== expectedPath && "route_or_redirect_unresolved",
        snapshot.login && "auth_unresolved",
        (snapshot.busy || loading) && "loading_unresolved",
        dataError && "rendered_data_error",
        shortContentIncomplete(snapshot.content, honestNotFound) && "content_incomplete",
        validReads.length === 0 && !noDataReadReason && "no_completed_route_data",
        (failedReads.length > 0 || apiFailure) && "api_data_failure",
        !entityDataReady && "entity_detail_data_missing",
        (verdictReads.length !== routeRequests.size || verdictReads.some((read) => !read.complete)) && "data_reads_incomplete",
      ].filter(Boolean);
      ready = dataReasons.length === 0;
      if (ready || Date.now() >= deadline) break;
      await page.waitForTimeout(Math.min(50, Math.max(1, deadline - Date.now())));
    } while (true);
    if (!ready) status = "datafail";
    if (bodyText.includes("畫面渲染失敗")) status = "crash";
    else if (bodyText.trim().length < 15) status = "blank";
  } catch (err) {
    status = "navfail";
    freezeEvidence(); // keep observed reads/timeline at the failure verdict too
    navError = String(err).replace(/\s+/g, " ").slice(0, 240);
  }

  let controls = { buttons: 0, enabledButtons: 0, disabledButtons: 0, disabledReasons: [], links: 0, inputs: 0, textareas: 0, selects: 0 };
  if (status !== "navfail") {
    controls = await page
      .evaluate(() => {
        const buttons = Array.from(document.querySelectorAll("button"));
        const disabled = buttons.filter((b) => b.disabled || b.getAttribute("aria-disabled") === "true");
        return {
          buttons: buttons.length,
          enabledButtons: buttons.length - disabled.length,
          disabledButtons: disabled.length,
          disabledReasons: disabled.slice(0, 30).map((b) => ({
            text: (b.innerText || b.getAttribute("aria-label") || "").trim().slice(0, 60),
            reason: (b.getAttribute("title") || b.getAttribute("aria-label") || b.dataset?.reason || b.dataset?.disabledReason || "").trim().slice(0, 120),
          })),
          links: document.querySelectorAll("a[href]").length,
          inputs: document.querySelectorAll("input").length,
          textareas: document.querySelectorAll("textarea").length,
          selects: document.querySelectorAll("select").length,
        };
      })
      .catch(() => controls);
  }

  page.off("framenavigated", onFrameNavigated);
  page.off("requestfinished", onRequestFinished);
  page.off("request", onRequest);
  page.off("response", onResponse);
  page.off("requestfailed", onRequestFailed);
  page.off("console", onConsole);

  const findings = textFindings(bodyText);
  if (rawObjectLink) findings.honesty.push("raw_object_link");
  const classifiedConsoleErrors = consoleErrors.map((text) => ({ text: text.slice(0, 240), kind: classifyConsoleError(text) }));

  // RC6 L2075: bounded read-only drawer checks on /management/data-sources
  // after page.off(...) so frozen verdictReads / verdictRequests stay intact.
  // typeof guard mirrors readabilityResult for vm.runInNewContext test harnesses.
  let dataSourceDetailCheck = null;
  const shouldCheckDataSourceDrawers =
    status === "ok" &&
    source !== "readability-only" &&
    requestedPathname === "/management/data-sources" &&
    !route.path.includes("persona=") &&
    typeof runDataSourceDetailChecks === "function";
  if (shouldCheckDataSourceDrawers) {
    dataSourceDetailCheck = await runDataSourceDetailChecks(page, {
      settleTimeoutMs: Math.min(SETTLE_TIMEOUT_MS, 5_000),
    }).catch(() => ({
      checked: false,
      reason: "drawer_check_error",
      maxDrawers: 2,
      drawersOpened: 0,
      nonGetRequestCount: 0,
      pass: false,
      checks: [],
      violations: ["data_source_drawer_check_error"],
    }));
    for (const violation of dataSourceDetailCheck.violations || []) {
      if (!findings.honesty.includes(violation)) findings.honesty.push(violation);
    }
  }

  let alias = null;
  const expected = expectedCanonicalPath(requestedPathname, route.path.slice(requestedPathname.length));
  if (expected) {
    const finalPathname = (finalUrl || "").split("?")[0];
    const redirected = finalPathname === expected;
    alias = {
      requestedPath: requestedPathname,
      expectedCanonical: expected,
      finalUrl,
      redirected,
      directRenderFail: !redirected && finalPathname === requestedPathname,
    };
  }

  const researchRunCards = typeof readabilityResult === "function" ? await page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid="research-task-runs"] [data-run-status]')).map((card) => ({
      status: card.getAttribute("data-run-status"),
      hasReason: Boolean(card.querySelector('[data-testid="research-task-run-reason"]')),
    })),
  ).catch(() => []) : [];

  return {
    path: route.path,
    kind: route.kind || "unknown",
    source,
    status,
    navError,
    finalUrl,
    alias,
    controls,
    dataCheck: { pass: status === "ok", reasons: dataReasons, reads: verdictReads,
      noDataReadReason },
    // Which reads made a non-ok route fail (sanitized, bounded; see caps above).
    failedReads: status === "ok" ? [] : verdictFailedReads.reads,
    failedReadsOmitted: status === "ok" ? 0 : verdictFailedReads.omitted,
    timing: { startedAt: new Date(startedAt).toISOString(), elapsedMs: elapsed(), navigationAttempts },
    bffRequests: verdictRequests,
    bffRequestCount: requests.length,
    bffResponseCount: responses.length,
    bffFailedCount: failedRequests.length,
    bffFailed: failedRequests.slice(0, 10),
    bffEndpoints: [...new Set(responses.map((r) => `${r.method} ${new URL(r.url).pathname}`))],
    consoleErrors: classifiedConsoleErrors.slice(0, 15),
    consoleErrorCounts: classifiedConsoleErrors.reduce((acc, e) => {
      acc[e.kind] = (acc[e.kind] || 0) + 1;
      return acc;
    }, {}),
    mockFindings: findings.mock,
    detailHonestyViolations: findings.honesty,
    dataSourceDetailCheck,
    textSampleLen: bodyText.trim().length,
    // typeof guard: the attribution harness evaluates this file with imports stripped.
    readability: typeof readabilityResult === "function" ? readabilityResult(route.path, bodyText, researchRunCards) : null,
  };
}

function failedReadsSummary(route) {
  const counted = (route.failedReads || []).filter((read) => read.counted);
  if (!counted.length) return "";
  const parts = counted.map((read) => `${read.method} ${read.path} ${read.status ?? read.error ?? read.reason} ${read.elapsedMs}ms`);
  return ` — failed reads: ${parts.join("; ")}${route.failedReadsOmitted ? ` (+${route.failedReadsOmitted} omitted)` : ""}`;
}

function requestTimingReport(routes) {
  return routes.map((r) => [
    `### ${r.path} (${r.status})`,
    ``,
    `| Attempt | Request | Attributed | Start | Response | Finish | Failure time | Status / failure |`,
    `|---|---|---|---:|---:|---:|---:|---|`,
    ...r.bffRequests.map((q) => `| ${q.attempt} | ${q.method} ${new URL(q.url).pathname} | ${q.attributed} | ${q.startedAtMs} | ${q.responseAtMs} | ${q.finishedAtMs} | ${q.failedAtMs} | ${q.status ?? ""} ${q.failure ?? ""} |`),
    ``,
  ].join("\n"));
}

async function discoverLiveNav(page, transport) {
  await transport.navigate(page, `${FE_BASE}/management/cockpit`, { timeout: ROUTE_TIMEOUT_MS });
  await page.waitForTimeout(1500);
  const hrefs = await page
    .evaluate(() => {
      const anchors = Array.from(document.querySelectorAll("a[href]"));
      return anchors
        .map((a) => a.getAttribute("href") || "")
        .filter((href) => href.startsWith("/management/"))
        .map((href) => href.split("?")[0].replace(/\/$/, ""))
        .filter(Boolean);
    })
    .catch(() => []);
  return [...new Set(hrefs)];
}

function authHeaders(token, tenantId) {
  return {
    Accept: "application/json",
    Authorization: bearerAuthorization(token),
    ...(tenantId ? { "X-Tenant-Id": tenantId } : {}),
    "X-Request-Id": `mgmt-gap-006-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  };
}

async function fetchJson(url, headers, timeoutMs = 15_000, attempts = 4) {
  let lastErr = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      const text = await res.text();
      let body = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
      const result = { status: res.status, body, raw: text.slice(0, 500), attempts: attempt };
      if (!RETRYABLE_HTTP_STATUS.has(res.status) || attempt === attempts) {
        return result;
      }
      lastErr = `status:${res.status}`;
    } catch (err) {
      lastErr = String(err).slice(0, 200);
      if (attempt === attempts) break;
    }
    await sleep(Math.min(2_000, 250 * (2 ** (attempt - 1))));
  }
  return { status: 0, body: null, error: lastErr, attempts };
}

// Canonical list-DTO id fields per entity, mirroring the frontend normalizers
// (evolution.ts normalizeEvolutionProgram, domainReads.ts normalizeDeploymentFields).
const GENERIC_ID_KEYS = ["id", "itemId", "entityId", "refId", "ref_id", "strategyId", "personaId"];
const ENTITY_ID_KEYS = {
  evolution: ["id", "program_id", "programId", "evolution_program_id"],
  deployments: ["id", "plan_id", "planId", "deployment_id"],
  experiments: ["task_id", "taskId", "id"],
};

function firstLiveId(body, entity) {
  const items = Array.isArray(body) ? body : body?.items || body?.data?.items || body?.data || [];
  if (!Array.isArray(items) || items.length === 0) return null;
  const first = entity === "experiments"
    ? items.find((item) => item?.task_type !== "collector_query_plan")
    : items[0];
  for (const key of ENTITY_ID_KEYS[entity] || GENERIC_ID_KEYS) {
    if (first && typeof first[key] === "string" && first[key]) return first[key];
  }
  return null;
}

async function resolveLiveIdRoutes() {
  const results = [];
  const entities = new Map();
  for (const route of BASELINE_ROUTES) {
    if (route.entity && ENTITY_LIST_ENDPOINTS[route.entity] && !entities.has(route.entity)) {
      entities.set(route.entity, route.path);
    }
  }
  for (const [entity, fixturePath] of entities) {
    const endpoint = ENTITY_LIST_ENDPOINTS[entity];
    const query = entity === "experiments" ? "?view=research" : "";
    const { status, body, error } = await fetchJson(`${BFF_BASE}${endpoint}${query}`, authHeaders(BEARER_TOKEN, TENANT_ID));
    const items = Array.isArray(body) ? body : body?.items || body?.data?.items || body?.data;
    if (status !== 200 || !body || body.error || body.ok === false || body.success === false || !Array.isArray(items)) {
      results.push({ entity, endpoint, status, error: error || "non-200 or invalid list data", liveId: null });
      continue;
    }
    const liveId = firstLiveId(body, entity);
    if (!liveId) {
      results.push({ entity, endpoint, status, liveId: null,
        ...(items.length === 0 ? { note: "no live id resolvable (empty list)" } : { error: "nonempty list has no resolvable id" }) });
      continue;
    }
    const segments = fixturePath.split("/");
    segments[segments.length - 1] = liveId;
    results.push({ entity, endpoint, status, liveId, routePath: segments.join("/") });
  }
  return results;
}

async function sessionRbacCheck() {
  const checks = [];
  const valid = await fetchJson(`${BFF_BASE}/bff/me`, authHeaders(BEARER_TOKEN, TENANT_ID));
  checks.push({
    label: "Authenticated /bff/me returns operator identity.",
    status: valid.status >= 200 && valid.status < 300 ? "pass" : "fail",
    note: `status:${valid.status}; attempts:${valid.attempts ?? 1}`,
  });

  const bogusToken = "op-bogus-session:none";
  const invalidMe = await fetchJson(`${BFF_BASE}/bff/me`, authHeaders(bogusToken, TENANT_ID));
  const invalidMeFailClosed = invalidMe.status === 401 || invalidMe.status === 403;
  checks.push({
    label: "Invalid/no-role token is rejected by /bff/me (401/403).",
    status: invalidMeFailClosed ? "pass" : invalidMe.status === 0 ? "missing" : "fail",
    note: `status:${invalidMe.status}; attempts:${invalidMe.attempts ?? 1}`,
  });

  const invalidRead = await fetchJson(`${BFF_BASE}/bff/management/shell-summary`, authHeaders(bogusToken, TENANT_ID));
  const invalidReadFailClosed = invalidRead.status === 401 || invalidRead.status === 403;
  checks.push({
    label: "Privileged management read is not served under an invalid session (fails closed).",
    status: invalidReadFailClosed ? "pass" : invalidRead.status === 0 ? "missing" : "fail",
    note: `status:${invalidRead.status}; attempts:${invalidRead.attempts ?? 1}`,
  });

  const overall = checks.every((c) => c.status === "pass") ? "pass" : checks.some((c) => c.status === "fail") ? "fail" : "missing";
  return { overall, checks };
}

function latestManifestIn(dir) {
  if (!dir || !fs.existsSync(dir)) return "";
  return fs.readdirSync(dir)
    .filter((name) => /^release-load-gate.*\.json$/.test(name))
    .map((name) => path.join(dir, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || "";
}

function resolveLoadGateManifestPath() {
  const candidates = uniqueStrings([
    LOAD_GATE_MANIFEST,
    path.join(LOAD_BASELINE_DIR, "release-load-gate-current.json"),
    path.join(OUT_DIR, "release-load-gate-current.json"),
    latestManifestIn(LOAD_BASELINE_DIR),
    latestManifestIn(OUT_DIR),
  ]);
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0] || "";
}

function loadGateCheck() {
  const manifestPath = resolveLoadGateManifestPath();
  if (!manifestPath) {
    return {
      status: "missing",
      note: `no load gate manifest supplied or found in ${LOAD_BASELINE_DIR} / ${OUT_DIR}`,
      pass: null,
    };
  }
  if (!fs.existsSync(manifestPath)) {
    return { status: "missing", note: `file not found: ${manifestPath}`, pass: null };
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const pass = manifest?.result?.pass === true;
    return {
      status: pass ? "pass" : "fail",
      note: `result.pass:${manifest?.result?.pass} overall:${manifest?.result?.overall} failures:${(manifest?.result?.failures || []).length} missing:${(manifest?.result?.missing || []).length}`,
      pass,
      manifestPath,
      generatedAt: manifest?.generatedAt,
    };
  } catch (err) {
    return { status: "fail", note: `parse error: ${String(err).slice(0, 200)}`, pass: false };
  }
}

// --- write-CTA mock-success source-scan cross-check ------------------------

const GOVERNED_SIGNAL_PATTERN = /receiptId|commandId|auditRef|receipt_id|command_id|audit_ref|NonProductionActionButton|runActionSafe|bffWrites/;

function listFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      out.push(...listFiles(full));
    } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function sourceScanWriteCtas(srcDir) {
  const files = listFiles(srcDir);
  const findings = [];
  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n");
    lines.forEach((line, idx) => {
      if (!/toast\.success\s*\(/.test(line)) return;
      const windowStart = Math.max(0, idx - 25);
      const windowEnd = Math.min(lines.length, idx + 25);
      const windowText = lines.slice(windowStart, windowEnd).join("\n");
      const governed = GOVERNED_SIGNAL_PATTERN.test(windowText);
      findings.push({
        file: path.relative(process.cwd(), file),
        line: idx + 1,
        snippet: line.trim().slice(0, 160),
        governed,
      });
    });
  }
  const ungoverned = findings.filter((f) => !f.governed);
  return { scannedFiles: files.length, totalToastSuccess: findings.length, ungoverned, findings };
}

// --- main ------------------------------------------------------------------

// A page has exactly one active crawl and request timeline. Preserve input
// order for deterministic reports and per-run failure caps.
async function crawlBatch(pages, routes, transport, source) {
  const results = new Array(routes.length);
  let next = 0;
  await Promise.all(pages.map(async (page) => {
    while (next < routes.length) {
      const index = next++;
      const route = routes[index];
      results[index] = await crawlRoute(page, route, {
        source: source ?? `live-id:${route.entity}`, transport,
      });
    }
  }));
  return results;
}

async function main() {
  const startedAt = new Date().toISOString();

  if (LOAD_GATE_ONLY) {
    const loadGate = loadGateCheck();
    console.log(JSON.stringify(loadGate, null, 2));
    if (loadGate.status !== "pass") process.exitCode = 1;
    return;
  }

  if (!BEARER_TOKEN) {
    throw new Error(
      "A short-lived BFF_AUTH_TOKEN is required for hosted production acceptance",
    );
  }

  const pinProblem = pinnedTargetProblem({ feBase: FE_BASE, bffBase: BFF_BASE });
  if (pinProblem) throw new Error(`Refusing to release BFF credential: ${pinProblem}`);

  const chromium = await loadChromium();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });

  const transport = await installPinnedBffBearer(context, { token: BEARER_TOKEN, feBase: FE_BASE, bffBase: BFF_BASE, tenantId: TENANT_ID });

  const pages = await Promise.all(Array.from({ length: ACCEPT_CONCURRENCY }, async () => {
    const page = await context.newPage();
    await transport.attachPage(page);
    page.setDefaultTimeout(ROUTE_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(ROUTE_TIMEOUT_MS);
    return page;
  }));

  if (READABILITY_ONLY) {
    const routes = argv.routes
      ? argv.routes.split(",").map((route) => ({ path: route.trim(), kind: "readability-custom" }))
      : BASELINE_ROUTES;
    if (routes.some((route) => !route.path.startsWith("/management/") || route.path.includes("://"))) {
      throw new Error("--routes must contain comma-separated /management/ paths");
    }
    const crawled = (await crawlBatch(pages, routes, transport, "readability-only")).map((r) => r.readability);
    let closeFailed = false;
    try { await transport.closeBrowser(browser); } catch { closeFailed = true; }
    const summary = summarizeReadability(crawled);
    const report = { schemaVersion: 1, taskId: "FE-GATE-READABILITY-PROBE-20261120", mode: "readability-only", readOnly: true, generatedAt: new Date().toISOString(), feBase: FE_BASE, sha: currentSha(), transportCloseFailed: closeFailed, summary, pages: crawled };
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const reportPath = path.join(OUT_DIR, `management-readability-${nowStamp()}.json`);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
    console.log(readabilityMarkdown(crawled, summary));
    console.log(`\nJSON: ${reportPath}`);
    return; // advisory: never fails
  }

  console.log(`[accept-management-hosted-production] discovering live nav at ${FE_BASE}/management/cockpit ...`);
  const liveNavHrefs = await discoverLiveNav(pages[0], transport);

  const routeMap = new Map();
  for (const route of BASELINE_ROUTES) routeMap.set(route.path, { path: route.path, kind: route.kind });
  const liveNavNew = [];
  for (const href of liveNavHrefs) {
    if (!routeMap.has(href)) {
      routeMap.set(href, { path: href, kind: "live-nav" });
      liveNavNew.push(href);
    }
  }
  const baselineNavPaths = new Set(BASELINE_ROUTES.filter((r) => r.kind === "nav").map((r) => r.path));
  const liveNavSet = new Set(liveNavHrefs);
  const baselineNavMissingFromLive = [...baselineNavPaths].filter((p) => !liveNavSet.has(p));

  const routes = [...routeMap.values()];
  console.log(`[accept-management-hosted-production] crawling ${routes.length} routes (baseline ${BASELINE_ROUTES.length}, +${liveNavNew.length} newly discovered nav) ...`);

  const results = await crawlBatch(pages, routes, transport, "baseline-or-live-nav");

  console.log("[accept-management-hosted-production] resolving live entity ids for detail-honesty positive cases ...");
  const liveIdResolution = await resolveLiveIdRoutes();
  const details = liveIdResolution.filter((r) => r.routePath)
    .map(({ routePath, entity }) => ({ path: routePath, kind: "live-id-detail", entity }));
  const liveIdResults = await crawlBatch(pages, details, transport);

  // Preserve the completed crawl even when closure/health fails. The helper
  // closes in finally; retain its sanitized errors, never arbitrary raw errors.
  let transportFailed = false;
  try { await transport.closeBrowser(browser); }
  catch { transportFailed = true; }
  try { await transport.settle(); transport.assertHealthy(); }
  catch { transportFailed = true; }

  console.log("[accept-management-hosted-production] running session/RBAC check ...");
  const sessionRbac = await sessionRbacCheck();

  console.log("[accept-management-hosted-production] checking MGMT-LOAD-006/007 release-load-gate manifest ...");
  const loadGate = loadGateCheck();

  console.log(`[accept-management-hosted-production] source-scanning ${SRC_SCAN_DIR} for write-CTA mock-success risk ...`);
  const sourceScan = fs.existsSync(SRC_SCAN_DIR) ? sourceScanWriteCtas(SRC_SCAN_DIR) : { scannedFiles: 0, totalToastSuccess: 0, ungoverned: [], findings: [], note: `${SRC_SCAN_DIR} not found in cwd; run from the frontend-checkout root` };

  const allResults = [...results, ...liveIdResults];
  const failedReadDetailSummary = capFailedReadsPerRun(allResults);
  const crashRoutes = allResults.filter((r) => r.status === "crash" || r.status === "blank" || r.status === "navfail");
  const dataFailRoutes = allResults.filter((r) => !r.dataCheck.pass);
  const liveIdDataFailures = liveIdResolution.filter((r) => r.error);
  const aliasFailRoutes = allResults.filter((r) => r.alias?.directRenderFail);
  const detailHonestyFailRoutes = allResults.filter((r) => r.detailHonestyViolations.length > 0);
  const seedFallbackArmedRoutes = allResults.filter((r) => r.mockFindings.some((m) => m.id === "seed_fallback_armed"));
  const mockWriteSuccessRoutes = allResults.filter((r) => r.mockFindings.some((m) => m.id === "mock_write_success"));
  const corsRoutes = allResults.filter((r) => (r.consoleErrorCounts.cors || 0) > 0);
  const renderCrashConsoleRoutes = allResults.filter((r) => (r.consoleErrorCounts.render_crash || 0) > 0);

  const totals = allResults.reduce(
    (acc, r) => {
      acc.buttons += r.controls.buttons;
      acc.enabledButtons += r.controls.enabledButtons;
      acc.disabledButtons += r.controls.disabledButtons;
      acc.links += r.controls.links;
      acc.inputs += r.controls.inputs;
      return acc;
    },
    { buttons: 0, enabledButtons: 0, disabledButtons: 0, links: 0, inputs: 0 },
  );

  // Advisory only (AGENTS.md Remediation Plan 2026-11-17): never a gate check.
  const readabilitySummary = summarizeReadability(allResults.map((r) => r.readability));
  const dataSourceDetailCheck = allResults.find((r) => r.dataSourceDetailCheck)?.dataSourceDetailCheck ?? null;

  const gateChecks = [
    { label: "No route crashes, is blank, or fails to navigate.", status: crashRoutes.length === 0 ? "pass" : "fail", note: `count:${crashRoutes.length}` },
    { label: "Every route and detail resolves auth/loading and completes its data checks.", status: dataFailRoutes.length === 0 && liveIdDataFailures.length === 0 ? "pass" : "fail", note: `routes:${dataFailRoutes.length}; discovery:${liveIdDataFailures.length}` },
    { label: "No known alias direct-renders instead of redirecting to its canonical path.", status: aliasFailRoutes.length === 0 ? "pass" : "fail", note: `count:${aliasFailRoutes.length}` },
    { label: "No route shows raw undefined/NaN/Invalid Date/[object Object] or an object link.", status: detailHonestyFailRoutes.length === 0 ? "pass" : "fail", note: `count:${detailHonestyFailRoutes.length}` },
    { label: "No route claims seed fallback armed in strict-live mode.", status: seedFallbackArmedRoutes.length === 0 ? "pass" : "fail", note: `count:${seedFallbackArmedRoutes.length}` },
    { label: "No route shows a mock/demo success claim as production truth.", status: mockWriteSuccessRoutes.length === 0 ? "pass" : "fail", note: `count:${mockWriteSuccessRoutes.length}` },
    { label: "No CORS console errors on the hosted origin.", status: corsRoutes.length === 0 ? "pass" : "fail", note: `count:${corsRoutes.length}` },
    { label: "No render-crash console errors.", status: renderCrashConsoleRoutes.length === 0 ? "pass" : "fail", note: `count:${renderCrashConsoleRoutes.length}` },
    { label: "Session/RBAC: invalid session cannot read privileged management data.", status: sessionRbac.overall === "fail" ? "fail" : sessionRbac.overall, note: sessionRbac.checks.map((c) => `${c.label}:${c.status}`).join("; ") },
    { label: "MGMT-LOAD-006/007 release-load-gate manifest reports result.pass=true.", status: loadGate.status, note: loadGate.note },
    {
      label: "Write-CTA source scan: toast.success() calls are backed by a governed/receipt signal (soft gate).",
      status: sourceScan.ungoverned.length === 0 ? "pass" : STRICT_SOURCE_SCAN ? "fail" : "warn",
      note: `ungoverned:${sourceScan.ungoverned.length}/${sourceScan.totalToastSuccess} (strict:${STRICT_SOURCE_SCAN})`,
    },
  ];

  const hardFail = transportFailed || gateChecks.some((c) => c.status === "fail");
  const overall = hardFail ? "fail" : gateChecks.some((c) => c.status === "warn") ? "warn" : gateChecks.some((c) => c.status === "missing") ? "missing" : "pass";
  const pass = !hardFail;

  const manifest = {
    schemaVersion: 1,
    taskId: "MGMT-GAP-006",
    generatedAt: new Date().toISOString(),
    startedAt,
    feBase: FE_BASE,
    bffBase: BFF_BASE,
    sha: currentSha(),
    concurrency: ACCEPT_CONCURRENCY,
    routeCounts: {
      baseline: BASELINE_ROUTES.length,
      liveNavDiscovered: liveNavHrefs.length,
      liveNavNewlyFound: liveNavNew,
      baselineNavMissingFromLive,
      crawled: allResults.length,
      liveIdDetailRoutesCrawled: liveIdResults.length,
    },
    totals,
    failedReadDetail: failedReadDetailSummary,
    liveIdResolution,
    sessionRbac,
    loadGate,
    dataSourceDetailCheck,
    readability: { summary: readabilitySummary, pages: allResults.map((r) => r.readability) },
    sourceScan: { ...sourceScan, findings: sourceScan.findings.slice(0, 200) },
    gateChecks,
    pinnedTransport: { pass: !transportFailed, errors: transport.errors, terminatedBeforeSend: transport.terminatedBeforeSend },
    result: {
      pass,
      overall,
      failures: [...(transportFailed ? ["Pinned BFF transport failed."] : []), ...gateChecks.filter((c) => c.status === "fail").map((c) => c.label)],
      warnings: gateChecks.filter((c) => c.status === "warn").map((c) => c.label),
      missing: gateChecks.filter((c) => c.status === "missing").map((c) => c.label),
    },
    routes: allResults,
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const stamp = nowStamp();
  const jsonPath = path.join(OUT_DIR, `management-hosted-acceptance-${stamp}.json`);
  fs.writeFileSync(jsonPath, JSON.stringify(manifest, null, 2), "utf8");

  const md = [
    `# MGMT-GAP-006 Management Hosted Production Acceptance`,
    ``,
    `Generated: ${manifest.generatedAt}`,
    `FE: ${FE_BASE}`,
    `BFF: ${BFF_BASE}`,
    `Commit: ${manifest.sha}`,
    `Overall: **${overall}** (pass=${pass})`,
    ``,
    `## Route coverage`,
    ``,
    `- baseline routes (reproduces 2026-07-01 route-control-reaudit 93-route set): ${BASELINE_ROUTES.length}`,
    `- live nav links discovered on hosted cockpit: ${liveNavHrefs.length}`,
    `- live nav links not in the 2026-07-01 baseline: ${liveNavNew.length}${liveNavNew.length ? ` (${liveNavNew.join(", ")})` : ""}`,
    `- 2026-07-01 baseline nav links no longer present in live nav: ${baselineNavMissingFromLive.length}${baselineNavMissingFromLive.length ? ` (${baselineNavMissingFromLive.join(", ")})` : ""}`,
    `- total routes crawled (baseline/live-nav + live-id detail): ${allResults.length}`,
    `- total buttons/enabled/disabled: ${totals.buttons}/${totals.enabledButtons}/${totals.disabledButtons}`,
    `- total links: ${totals.links}, inputs: ${totals.inputs}`,
    ``,
    `## Gate checks`,
    ``,
    `| Status | Check | Note |`,
    `|---|---|---|`,
    ...gateChecks.map((c) => `| ${c.status} | ${c.label} | ${c.note} |`),
    ``,
    `Pinned BFF transport: **${transportFailed ? "fail" : "pass"}**`,
    ...transport.errors.map((error) => `- ${error}`),
    ``,
    `## Failing / crashed / blank routes`,
    ``,
    crashRoutes.length ? crashRoutes.map((r) => `- \`${r.path}\` -> status=${r.status} error="${r.navError}"`).join("\n") : "None",
    ``,
    `## Route and detail data failures`,
    ``,
    dataFailRoutes.length || liveIdDataFailures.length ? [
      ...dataFailRoutes.map((r) => `- \`${r.path}\`: ${r.dataCheck.reasons.join(", ")}${failedReadsSummary(r)}`),
      ...liveIdDataFailures.map((r) => `- entity discovery \`${r.entity}\`: status ${r.status}, invalid or missing list data`),
    ].join("\n") : "None",
    ``,
    `## Per-route BFF request timings`,
    ``,
    `Times are milliseconds from each route's start; null means the event was not observed. Excluded previous-document requests are diagnostic only.`,
    ...requestTimingReport(allResults),
    ``,
    `## Alias direct-render failures`,
    ``,
    aliasFailRoutes.length
      ? aliasFailRoutes.map((r) => `- \`${r.alias.requestedPath}\` did not redirect to \`${r.alias.expectedCanonical}\` (finalUrl=\`${r.alias.finalUrl}\`)`).join("\n")
      : "None",
    ``,
    `## Detail-honesty violations (undefined/NaN/Invalid Date)`,
    ``,
    detailHonestyFailRoutes.length
      ? detailHonestyFailRoutes.map((r) => `- \`${r.path}\` (${r.source}): ${r.detailHonestyViolations.join(", ")}`).join("\n")
      : "None",
    ``,
    `## Data source detail drawer checks (RC6 L2075)`,
    ``,
    typeof dataSourceDetailMarkdown === "function" ? dataSourceDetailMarkdown(dataSourceDetailCheck) : "Not run.",
    ``,
    `## Readability (advisory, non-blocking)`,
    ``,
    readabilityMarkdown(allResults.map((r) => r.readability), readabilitySummary),
    ``,
    `## Seed-fallback-armed / mock-success claims`,
    ``,
    [...seedFallbackArmedRoutes, ...mockWriteSuccessRoutes].length
      ? [...new Set([...seedFallbackArmedRoutes, ...mockWriteSuccessRoutes].map((r) => r.path))].map((p) => `- \`${p}\``).join("\n")
      : "None",
    ``,
    `## Console errors by class (routes with >=1 hit)`,
    ``,
    `| Route | CORS | Network | Render-crash | Benign |`,
    `|---|---:|---:|---:|---:|`,
    ...allResults
      .filter((r) => Object.values(r.consoleErrorCounts).some((n) => n > 0))
      .map((r) => `| \`${r.path}\` | ${r.consoleErrorCounts.cors || 0} | ${r.consoleErrorCounts.network || 0} | ${r.consoleErrorCounts.render_crash || 0} | ${r.consoleErrorCounts.benign || 0} |`),
    ``,
    `## Live entity id resolution`,
    ``,
    `| Entity | Endpoint | Status | Live id |`,
    `|---|---|---:|---|`,
    ...liveIdResolution.map((r) => `| ${r.entity} | ${r.endpoint} | ${r.status} | ${r.liveId || "(none)"} |`),
    ``,
    `## Session / RBAC`,
    ``,
    `| Status | Check | Note |`,
    `|---|---|---|`,
    ...sessionRbac.checks.map((c) => `| ${c.status} | ${c.label} | ${c.note} |`),
    ``,
    `## Write-CTA source-scan (toast.success without a nearby governed/receipt signal)`,
    ``,
    `Scanned ${sourceScan.scannedFiles} files under \`${SRC_SCAN_DIR}\`; ${sourceScan.totalToastSuccess} \`toast.success(\` call sites, ${sourceScan.ungoverned.length} without a governed/receipt signal within 25 lines.`,
    ``,
    sourceScan.ungoverned.length
      ? sourceScan.ungoverned.slice(0, 40).map((f) => `- \`${f.file}:${f.line}\` — \`${f.snippet}\``).join("\n")
      : "None",
    ``,
    `## Load / release gate (MGMT-LOAD-006/007)`,
    ``,
    `- manifest: ${loadGate.manifestPath || "(not supplied)"}`,
    `- status: ${loadGate.status}`,
    `- note: ${loadGate.note}`,
    ``,
    `## Notes`,
    ``,
    `- Real writes were not performed (\`--click-write-ctas\` not enabled: ${CLICK_WRITE_CTAS}); write-CTA mock-success risk is assessed via the source scan above plus the live \`mock_write_success\` text pattern, per the task's non-scope note.`,
    `- Fixture-id detail routes (e.g. \`stg_001\`, \`cp_alpha\`) intentionally reuse the 2026-07-01 crawl's ids; a 404/not-found state for those ids on a strict-live BFF is expected and desired (no seed-id leakage), not a failure by itself — only raw undefined/NaN/blank rendering fails this gate.`,
  ].join("\n");

  const mdPath = path.join(OUT_DIR, `management-hosted-acceptance-${stamp}.md`);
  fs.writeFileSync(mdPath, md, "utf8");
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### Management readability (advisory)\n\n${readabilityMarkdown(allResults.map((r) => r.readability), readabilitySummary)}\n`);
    } catch { /* advisory */ }
  }
  console.log(`\nJSON: ${jsonPath}\nMarkdown: ${mdPath}`);

  if (!pass) process.exitCode = 1;
}

main();
