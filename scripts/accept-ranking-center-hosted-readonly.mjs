/**
 * FE-RANKING-CENTER-TRADING-RANKS-20261201 — read-only hosted acceptance probe for the Ranking Center.
 *
 *   node scripts/accept-ranking-center-hosted-readonly.mjs --out <result.json> < input.json
 *   node --test scripts/accept-ranking-center-hosted-readonly.test.mjs
 *
 * stdin (credentials stay in RAM, never written): { "profile": {"client_id","client_secret"},
 *   "expected": { "trading_persona_ids": ["persona-..."] (REQUIRED, non-empty: every id must be ranked
 *                 on both tabs with the same rank and be listed in the rendered FE tab),
 *                 "min_ranked": 1 (optional, default 1) } }
 *
 * Login pattern of accept-trading-pulse-hosted-readonly.mjs (dev maintained pair, GUI cookie
 * login via #dev-account/#dev-password/Sign in -> POST /bff/auth/dev-login, plus auth-only
 * /bff/auth/refresh and /bff/logout; never writes bearer tokens to browser storage). Everything
 * else is GET:
 *   /bff/management/persona-league/rankings?criteria=overall   (rolling tab source + rolling formula_version)
 *   /bff/management/quarterly-ranking?page_size=200[&page_token] (quarterly tab source, every page)
 *   /bff/management/quarterly-ranking/formula                   (formula the quarterly tab shows)
 * Checks the wire both tabs render from and the rendered FE tabs: trading personas carry backend
 * ranks on both tabs with the same rank, no retired persona has a rank, ranks are unique and in
 * order, the rolling tab renders the rankings response formula_version, and the quarterly tab
 * renders the formula endpoint version (each checked against its own authoritative source). Writes
 * exactly one sanitized result file (--out); no raw bodies, tokens or credentials. No recurring
 * job, no persistent writer. Exit 0 accepted; 1 measured failure; 2 invalid input/runtime.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BFF = "https://api.dev.mvl-cap.tw";
export const FE = "https://app.dev.mvl-cap.tw";
export const MAX_PAGES = 50;
export const ALLOWED_WRITE_PATHS = Object.freeze([
  "/bff/auth/dev-login",
  "/bff/auth/refresh",
  "/bff/logout",
]);
const PRELOGIN_PROBE_PATHS = new Set(["/bff/me", "/bff/auth/readiness"]);
const TIMEOUT_MS = 30_000;

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const unwrap = (raw) => (isObject(raw) && "data" in raw ? raw.data : raw);
const tryUrl = (raw) => {
  try { return new URL(raw); } catch { return null; }
};

export function classifyRequest(method, pathname, origin = null, { feOrigin = null, bffOrigin = null } = {}) {
  const upper = String(method || "").toUpperCase();
  if (origin && feOrigin && bffOrigin && origin !== feOrigin && origin !== bffOrigin) return "block";
  if (upper === "GET" || upper === "HEAD" || upper === "OPTIONS") return "allow";
  if (upper === "POST" && ALLOWED_WRITE_PATHS.includes(pathname) && (!origin || !bffOrigin || origin === bffOrigin)) {
    return "allow";
  }
  return "block";
}

function redactText(value, secrets = []) {
  let text = String(value ?? "");
  const list = [...new Set(secrets.filter((s) => typeof s === "string" && s.length >= 4).flatMap((s) => [s, JSON.stringify(s).slice(1, -1)]))];
  for (const secret of list) text = text.split(secret).join("[REDACTED]");
  return text
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[JWT REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]");
}

export function validateInput(input) {
  const errors = [];
  if (!isObject(input)) return ["input must be a JSON object"];
  const p = input.profile;
  if (!isObject(p) || typeof p.client_id !== "string" || !p.client_id || typeof p.client_secret !== "string" || !p.client_secret) {
    errors.push("profile.client_id and profile.client_secret are required");
  }
  const e = input.expected ?? {};
  if (!isObject(e)) errors.push("expected must be an object");
  else {
    if (!Array.isArray(e.trading_persona_ids) || e.trading_persona_ids.length === 0 || e.trading_persona_ids.some((x) => typeof x !== "string" || !x)) {
      errors.push("expected.trading_persona_ids must be a non-empty array of persona ids (the trading-persona witness)");
    }
    if (e.min_ranked !== undefined && !(Number.isInteger(e.min_ranked) && e.min_ranked >= 0)) errors.push("expected.min_ranked must be a non-negative integer");
  }
  return errors;
}

/** Rolling rows of the overall group plus its group-level facts. */
export function rollingRows(raw) {
  const data = unwrap(raw);
  const items = isObject(data) && Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
  const group = items.find((g) => isObject(g) && Array.isArray(g.items) && (g.criteria === "overall" || g.ranking_id === "persona-league-overall"));
  const rows = (group ? group.items : items.every((r) => isObject(r) && !Array.isArray(r.items)) ? items : []).filter(isObject);
  return { rows, formulaVersion: group?.formula_version ?? rows.find((r) => r.formula_version)?.formula_version ?? null, snapshotId: group?.ranking_snapshot_id ?? (isObject(data) ? data.ranking_snapshot_id : null) ?? null };
}

export const quarterlyRows = (raw) => {
  const data = unwrap(raw);
  return (isObject(data) && Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : []).filter(isObject);
};

const personaId = (r) => String(r.persona_id ?? r.id ?? "");
const rankOf = (r) => (finite(r.rank) ? r.rank : finite(r.current_rank) ? r.current_rank : null);
const nameOf = (r) => String(r.name ?? r.display_name ?? r.persona_name ?? "");
const isRetired = (r) => r.state === "retired" || r.owner_lifecycle_state === "retired" || r.stage === "retired";

function rankChecks(label, rows) {
  const failures = [];
  const ranked = rows.filter((r) => rankOf(r) !== null);
  const retiredRanked = ranked.filter(isRetired).map(personaId);
  if (retiredRanked.length) failures.push(`${label}: retired persona(s) carry a rank: ${retiredRanked.join(", ")}`);
  const ranks = ranked.map(rankOf);
  if (new Set(ranks).size !== ranks.length) failures.push(`${label}: duplicate rank numbers`);
  if (ranks.some((rank, i) => i > 0 && rank < ranks[i - 1])) failures.push(`${label}: ranked rows are not in backend rank order`);
  return { failures, ranked };
}

/** Pure assessment of the three reads. */
export function assess({ rolling, quarterly, formula, expected = {} }) {
  const failures = [];
  const roll = rollingRows(rolling);
  const qrows = quarterlyRows(quarterly);
  const rollCheck = rankChecks("rolling", roll.rows);
  const quarterCheck = rankChecks("quarterly", qrows);
  failures.push(...rollCheck.failures, ...quarterCheck.failures);

  const rollRank = new Map(rollCheck.ranked.map((r) => [personaId(r), rankOf(r)]));
  const quarterRank = new Map(quarterCheck.ranked.map((r) => [personaId(r), rankOf(r)]));
  const minRanked = expected.min_ranked ?? 1;
  if (rollRank.size < minRanked) failures.push(`rolling: ${rollRank.size} ranked persona(s), expected at least ${minRanked}`);
  if (quarterRank.size < minRanked) failures.push(`quarterly: ${quarterRank.size} ranked persona(s), expected at least ${minRanked}`);
  const witness = expected.trading_persona_ids ?? [];
  if (witness.length === 0) failures.push("expected.trading_persona_ids is empty: no trading-persona witness to check");
  for (const id of witness) {
    if (!rollRank.has(id)) failures.push(`rolling: trading persona ${id} has no backend rank`);
    if (!quarterRank.has(id)) failures.push(`quarterly: trading persona ${id} has no backend rank`);
    if (rollRank.has(id) && quarterRank.has(id) && rollRank.get(id) !== quarterRank.get(id)) {
      failures.push(`rank differs between tabs for ${id}: rolling ${rollRank.get(id)}, quarterly ${quarterRank.get(id)}`);
    }
  }
  for (const [id, rank] of rollRank) {
    if (quarterRank.has(id) && quarterRank.get(id) !== rank) failures.push(`rank differs between tabs for ${id}: rolling ${rank}, quarterly ${quarterRank.get(id)}`);
  }
  const data = unwrap(formula);
  const published = isObject(data) ? (data.version ?? data.formula_version ?? null) : null;
  if (!published) failures.push("formula: the backend served no formula version");
  if (!roll.formulaVersion) failures.push("rolling: the backend served no formula_version");

  return {
    accepted: failures.length === 0,
    failures,
    summary: {
      rolling_rows: roll.rows.length,
      rolling_ranked: rollRank.size,
      quarterly_rows: qrows.length,
      quarterly_ranked: quarterRank.size,
      retired_with_rank: [...rollCheck.ranked, ...quarterCheck.ranked].filter(isRetired).length,
      formula_version: published,
      rolling_formula_version: roll.formulaVersion,
      ranking_snapshot_id: roll.snapshotId,
      witness_personas: witness.map((id) => ({ persona_id: id, name: nameOf(roll.rows.find((r) => personaId(r) === id) ?? {}) || null, rolling_rank: rollRank.get(id) ?? null, quarterly_rank: quarterRank.get(id) ?? null })),
      ranked_personas: [...rollRank].map(([id, rank]) => ({ persona_id: id, rolling_rank: rank, quarterly_rank: quarterRank.get(id) ?? null })),
    },
  };
}

async function loadChromium() {
  for (const pkg of ["playwright", "@playwright/test"]) {
    try {
      const mod = await import(pkg);
      if (mod.chromium) return mod.chromium;
    } catch {
      /* try next */
    }
  }
  throw new Error("playwright chromium is not installed");
}

/** Rolling tab checks rankings response formula_version; quarterly tab checks formula endpoint version. */
export function expectedFormulaForTab(tab, summary) {
  return tab === "rolling"
    ? (summary?.rolling_formula_version ?? null)
    : (summary?.formula_version ?? null);
}

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const RANK_TOKEN_BEFORE = `(?:^|[\\s(\\[（【|])`;
const RANK_TOKEN_AFTER = `(?=$|[\\s)\\]）】|,.;:：\\t]|[^\\dA-Za-z_./-])`;
const ANY_RANK_TOKEN_GLOBAL_RE = new RegExp(`${RANK_TOKEN_BEFORE}#(\\d+)${RANK_TOKEN_AFTER}`, "g");
const NAME_BEFORE = `(?:^|[\\s(\\[（【|·•,;:：])`;
const NAME_AFTER = `(?=$|[\\s)\\]）】|·•,.;:：])`;
// Intermediate cells that may sit between #rank and persona name on the quarterly tab (prevRank, delta).
const INTERMEDIATE_CELL = `(?:·|—|-|–|0|[1-9]\\d*|[▲▼+\\-]\\s*\\d+)`;

function extractExactRankCell(cellText) {
  const m = /^#(\d+)$/.exec(String(cellText ?? "").trim());
  return m ? Number(m[1]) : null;
}

function findRankTokens(text) {
  const tokens = [];
  for (const match of String(text ?? "").matchAll(ANY_RANK_TOKEN_GLOBAL_RE)) {
    tokens.push({ rank: Number(match[1]), index: match.index });
  }
  return tokens;
}

function hasExactPersonaName(text, name) {
  const clean = String(name ?? "").trim();
  if (!clean) return false;
  return new RegExp(`${NAME_BEFORE}${escapeRegExp(clean)}${NAME_AFTER}`).test(String(text ?? ""));
}

function lineMatchesRankAndPersona(line, rank, name) {
  const tokens = findRankTokens(line);
  if (tokens.length === 0) return false;
  if (tokens.length === 1) return tokens[0].rank === rank && hasExactPersonaName(line, name);
  return tokens.some((t, i) => {
    if (t.rank !== rank) return false;
    const segment = line.slice(t.index, tokens[i + 1]?.index ?? line.length);
    return hasExactPersonaName(segment, name);
  });
}

function lineHasAnyRankForPersona(line, name) {
  const tokens = findRankTokens(line);
  if (tokens.length === 0) return false;
  if (tokens.length === 1) return hasExactPersonaName(line, name);
  return tokens.some((t, i) => {
    const segment = line.slice(t.index, tokens[i + 1]?.index ?? line.length);
    return hasExactPersonaName(segment, name);
  });
}

function matchesMultilineRankAndPersona(text, rank, name) {
  const clean = String(name ?? "").trim();
  if (!clean) return false;
  const re = new RegExp(
    `${RANK_TOKEN_BEFORE}#${escapeRegExp(String(rank))}(?:\\s+(?:${INTERMEDIATE_CELL}\\s+){0,2}|\\s+)${escapeRegExp(clean)}${NAME_AFTER}`,
  );
  return re.test(text);
}

function matchesAnyRankMultilineForPersona(text, name) {
  const clean = String(name ?? "").trim();
  if (!clean) return false;
  const re = new RegExp(
    `${RANK_TOKEN_BEFORE}#\\d+(?:\\s+(?:${INTERMEDIATE_CELL}\\s+){0,2}|\\s+)${escapeRegExp(clean)}${NAME_AFTER}`,
  );
  return re.test(text);
}

function tableRowMatchesRankAndPersona(cells, rank, name) {
  if (!Array.isArray(cells) || cells.length === 0) return false;
  if (cells.length === 1) {
    const cell = String(cells[0] ?? "").replace(/\r\n?/g, "\n");
    return cell.split("\n").some((l) => lineMatchesRankAndPersona(l, rank, name)) || matchesMultilineRankAndPersona(cell, rank, name);
  }
  return extractExactRankCell(cells[0]) === rank && cells.slice(1, 4).some((c) => hasExactPersonaName(c, name));
}

function tableRowHasAnyRankForPersona(cells, name) {
  if (!Array.isArray(cells) || cells.length === 0) return false;
  return cells.some((c) => findRankTokens(c).length > 0) && cells.some((c) => hasExactPersonaName(c, name));
}

/**
 * Pure assertion on one rendered tab's text (and optional DOM table rows): every witness persona
 * carries its complete `#<rank>` token on its own row (preventing prefix collisions such as #1 vs
 * #10 and cross-row matches while preserving table whitespace/multiline handling), no retired
 * persona is rendered with a rank, and the page does not claim nothing was returned.
 */
export function assessRenderedTab(tab, text, witness, retiredNames = [], formulaVersion = null, { tableRows = null } = {}) {
  const failures = [];
  const normalized = String(text ?? "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const structuredRows = Array.isArray(tableRows) ? tableRows.filter((r) => Array.isArray(r) && r.length > 0) : [];
  const useTableRows = structuredRows.length > 0;

  for (const w of witness) {
    if (!w.name) { failures.push(`${tab}: witness ${w.persona_id} has no display name on the wire`); continue; }
    const rank = tab === "rolling" ? w.rolling_rank : w.quarterly_rank;
    if (!finite(rank)) { failures.push(`${tab}: witness ${w.persona_id} has no backend rank`); continue; }
    const hit = useTableRows
      ? structuredRows.some((cells) => tableRowMatchesRankAndPersona(cells, rank, w.name))
      : lines.some((l) => lineMatchesRankAndPersona(l, rank, w.name)) || matchesMultilineRankAndPersona(normalized, rank, w.name);
    if (!hit) failures.push(`${tab}: rendered tab does not list ${w.name} with #${rank}`);
  }
  for (const name of retiredNames) {
    const retiredRanked = useTableRows
      ? structuredRows.some((cells) => tableRowHasAnyRankForPersona(cells, name))
      : lines.some((l) => lineHasAnyRankForPersona(l, name)) || matchesAnyRankMultilineForPersona(normalized, name);
    if (retiredRanked) failures.push(`${tab}: retired persona ${name} is rendered with a rank`);
  }
  if (/No Live Rows Loaded/i.test(normalized)) failures.push(`${tab}: renders "No Live Rows Loaded"`);
  if (formulaVersion && !normalized.includes(formulaVersion)) {
    const label = tab === "rolling" ? "rankings formula_version" : "formula endpoint version";
    failures.push(`${tab}: rendered tab does not show the ${label} ${formulaVersion}`);
  }
  return failures;
}

/**
 * Opens both tabs in a real browser using the maintained dev GUI cookie login pattern
 * (never writes bearer tokens to browser storage; enforces a read-only route guard allowing
 * only GET/HEAD/OPTIONS on FE/BFF origins plus auth-only login/refresh/logout POSTs on BFF).
 */
export async function checkFrontend({ chromium, profile, fe = FE, bff = BFF, summary, retiredNames = [] }) {
  if (!isObject(profile) || typeof profile.client_id !== "string" || !profile.client_id || typeof profile.client_secret !== "string" || !profile.client_secret) {
    return ["frontend: profile.client_id and profile.client_secret are required for browser cookie login"];
  }
  const secrets = [profile.client_id, profile.client_secret];
  const redact = (value) => redactText(value, secrets);
  const feOrigin = new URL(fe).origin;
  const bffOrigin = new URL(bff).origin;
  const failures = [];
  const browser = await chromium.launch({ headless: true });
  let context;
  let authenticated = false;
  let closing = false;
  try {
    context = await browser.newContext({ locale: "zh-TW", viewport: { width: 1600, height: 1000 }, serviceWorkers: "block" });
    await context.addInitScript(() => { localStorage.setItem("pantheon.locale", "zh-TW"); });
    const blockedWrites = [];
    await context.route("**/*", (route) => {
      const req = route.request();
      const url = tryUrl(req.url());
      if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return route.continue();
      if (classifyRequest(req.method(), url.pathname, url.origin, { feOrigin, bffOrigin }) === "allow") {
        return route.continue();
      }
      blockedWrites.push({
        method: req.method(),
        path: url.pathname,
        foreign_origin: url.origin !== feOrigin && url.origin !== bffOrigin,
      });
      return route.abort("blockedbyclient");
    });

    const page = await context.newPage();
    page.setDefaultTimeout(TIMEOUT_MS);

    const requestStarts = new WeakMap();
    let loginAcceptedAt = Infinity;
    const httpErrors = [];
    const pageErrors = [];
    page.on("request", (req) => { requestStarts.set(req, Date.now()); });
    page.on("response", (res) => {
      if (closing) return;
      const req = res.request();
      const url = tryUrl(res.url());
      if (!url || url.origin !== bffOrigin) return;
      if (url.pathname === "/bff/auth/dev-login" && req.method() === "POST" && res.status() === 200) {
        loginAcceptedAt = Date.now();
      }
      if (res.status() < 400) return;
      const startedAt = requestStarts.get(req) ?? Date.now();
      const preloginExpected401 = res.status() === 401 && req.method() === "GET" && PRELOGIN_PROBE_PATHS.has(url.pathname) && startedAt < loginAcceptedAt;
      if (!preloginExpected401) {
        httpErrors.push(`${req.method()} ${url.pathname} HTTP ${res.status()}`);
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(redact(err instanceof Error ? err.message : String(err)));
    });

    const waitForTabContent = async (tab) => {
      for (const w of summary.witness_personas ?? []) {
        const rank = tab === "rolling" ? w.rolling_rank : w.quarterly_rank;
        if (w.name && finite(rank)) {
          await page.getByText(w.name).first().waitFor({ timeout: 15_000 }).catch(() => {});
        }
      }
      const formulaText = expectedFormulaForTab(tab, summary);
      if (formulaText) {
        await page.getByText(formulaText).first().waitFor({ timeout: 5_000 }).catch(() => {});
      }
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };

    const captureRenderedTab = () =>
      page.evaluate(() => ({
        text: document.body.innerText,
        tableRows: Array.from(document.querySelectorAll("table tbody tr")).map((tr) =>
          Array.from(tr.querySelectorAll("td")).map((td) => (td.innerText || "").trim()),
        ),
      }));

    // 1. Enter rolling tab unauthenticated -> sign in via maintained dev GUI cookie login.
    await page.goto(`${fe}/management/rankings?tab=rolling`, { waitUntil: "domcontentloaded" });
    await page.locator("#dev-account").fill(profile.client_id, { timeout: TIMEOUT_MS });
    await page.locator("#dev-password").fill(profile.client_secret, { timeout: TIMEOUT_MS });
    const loginWait = page.waitForResponse(
      (r) => {
        const u = tryUrl(r.url());
        return Boolean(u && u.origin === bffOrigin && u.pathname === "/bff/auth/dev-login" && r.request().method() === "POST");
      },
      { timeout: TIMEOUT_MS },
    );
    const rollingApiWait = page.waitForResponse(
      (r) => {
        const u = tryUrl(r.url());
        return Boolean(u && u.origin === bffOrigin && u.pathname === "/bff/management/persona-league/rankings" && r.request().method() === "GET");
      },
      { timeout: TIMEOUT_MS },
    );
    rollingApiWait.catch(() => {});
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const loginRes = await loginWait;
    if (loginRes.status() !== 200) {
      failures.push(`frontend: browser dev-login HTTP ${loginRes.status()}`);
    } else {
      authenticated = true;
      const rollingApiRes = await rollingApiWait;
      if (rollingApiRes.status() !== 200) {
        failures.push(`rolling: browser rankings read HTTP ${rollingApiRes.status()}`);
      }
      await waitForTabContent("rolling");
      const rollingCaptured = await captureRenderedTab();
      failures.push(...assessRenderedTab("rolling", rollingCaptured.text, summary.witness_personas, retiredNames, expectedFormulaForTab("rolling", summary), { tableRows: rollingCaptured.tableRows }));

      // 2. Navigate to quarterly tab in the same authenticated cookie session.
      const quarterlyApiWait = page.waitForResponse(
        (r) => {
          const u = tryUrl(r.url());
          return Boolean(u && u.origin === bffOrigin && u.pathname === "/bff/management/quarterly-ranking" && r.request().method() === "GET");
        },
        { timeout: TIMEOUT_MS },
      );
      const formulaApiWait = page.waitForResponse(
        (r) => {
          const u = tryUrl(r.url());
          return Boolean(u && u.origin === bffOrigin && u.pathname === "/bff/management/quarterly-ranking/formula" && r.request().method() === "GET");
        },
        { timeout: TIMEOUT_MS },
      );
      quarterlyApiWait.catch(() => {});
      formulaApiWait.catch(() => {});
      await page.goto(`${fe}/management/rankings?tab=quarterly`, { waitUntil: "domcontentloaded" });
      const [quarterlyApiRes, formulaApiRes] = await Promise.all([quarterlyApiWait, formulaApiWait]);
      if (quarterlyApiRes.status() !== 200) {
        failures.push(`quarterly: browser quarterly-ranking read HTTP ${quarterlyApiRes.status()}`);
      }
      if (formulaApiRes.status() !== 200) {
        failures.push(`quarterly: browser formula read HTTP ${formulaApiRes.status()}`);
      }
      await waitForTabContent("quarterly");
      const quarterlyCaptured = await captureRenderedTab();
      failures.push(...assessRenderedTab("quarterly", quarterlyCaptured.text, summary.witness_personas, retiredNames, expectedFormulaForTab("quarterly", summary), { tableRows: quarterlyCaptured.tableRows }));
    }

    if (blockedWrites.length) {
      failures.push(`frontend: blocked non-read or foreign requests: ${blockedWrites.map((w) => `${w.method} ${w.path}${w.foreign_origin ? " (foreign)" : ""}`).join(", ")}`);
    }
    if (httpErrors.length) {
      failures.push(`frontend: authenticated BFF HTTP errors: ${httpErrors.join(", ")}`);
    }
    if (pageErrors.length) {
      failures.push(`frontend: page errors: ${pageErrors.join("; ")}`);
    }
  } catch (error) {
    failures.push(`frontend: FE render check error: ${redact(error instanceof Error ? error.message : String(error))}`);
  } finally {
    closing = true;
    if (authenticated) {
      await context?.request?.post?.(`${bffOrigin}/bff/logout`, { headers: { Origin: feOrigin } }).catch(() => {});
    }
    await context?.close().catch(() => {});
    await browser.close().catch(() => {});
  }
  return failures;
}

async function getJson(fetchImpl, base, token, pathname) {
  const res = await fetchImpl(base + pathname, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`GET ${pathname.split("?")[0]} HTTP ${res.status}`);
  return res.json();
}

/** Follows page_info.next_page_token like the quarterly tab; returns the merged `{data:{items}}`. */
export async function readQuarterly(fetchImpl, base, token) {
  const items = [];
  let pageToken;
  const seen = new Set();
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const qs = `page_size=200${pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : ""}`;
    const body = await getJson(fetchImpl, base, token, `/bff/management/quarterly-ranking?${qs}`);
    items.push(...quarterlyRows(body));
    const next = isObject(body.page_info) ? body.page_info.next_page_token : null;
    if (!next || seen.has(next)) return { data: { items } };
    seen.add(next);
    pageToken = next;
  }
  throw new Error(`quarterly-ranking exceeded ${MAX_PAGES} pages`);
}

export async function run({ input, fetchImpl = fetch, base = BFF, fe = FE, outPath, now = () => new Date(), frontend }) {
  const errors = validateInput(input);
  if (errors.length) return { exitCode: 2, errors };
  const login = await fetchImpl(`${base}/bff/auth/dev-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: input.profile.client_id, client_secret: input.profile.client_secret }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!login.ok) return { exitCode: 2, errors: [`dev-login HTTP ${login.status}`] };
  const token = (await login.json()).access_token;
  if (!token) return { exitCode: 2, errors: ["dev-login returned no access token"] };
  const rolling = await getJson(fetchImpl, base, token, "/bff/management/persona-league/rankings?criteria=overall");
  const quarterly = await readQuarterly(fetchImpl, base, token);
  const formula = await getJson(fetchImpl, base, token, "/bff/management/quarterly-ranking/formula");
  const result = { task: "FE-RANKING-CENTER-TRADING-RANKS-20261201", checked_at: now().toISOString(), target: base, ...assess({ rolling, quarterly, formula, expected: input.expected ?? {} }) };
  // Rendered-tab assertions run only when a frontend checker is supplied (the CLI always supplies one).
  if (frontend) {
    const retiredNames = rollingRows(rolling).rows.filter(isRetired).map(nameOf).filter(Boolean);
    const feFailures = await frontend({ profile: input.profile, fe, bff: base, summary: result.summary, retiredNames });
    result.summary.frontend_checked = true;
    result.failures.push(...feFailures);
  } else {
    result.summary.frontend_checked = false;
    result.failures.push("frontend: rendered-tab assertions were not run");
  }
  const secrets = [input.profile.client_id, input.profile.client_secret, token];
  result.failures = result.failures.map((f) => redactText(f, secrets));
  result.accepted = result.failures.length === 0;
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  }
  return { exitCode: result.accepted ? 0 : 1, result };
}

async function main() {
  const outIdx = process.argv.indexOf("--out");
  const outPath = outIdx > -1 ? process.argv[outIdx + 1] : undefined;
  if (!outPath) {
    console.error("usage: accept-ranking-center-hosted-readonly.mjs --out <result.json> < input.json");
    process.exit(2);
  }
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    console.error("stdin is not valid JSON");
    process.exit(2);
  }
  try {
    const chromium = await loadChromium();
    const out = await run({ input, outPath, frontend: (a) => checkFrontend({ chromium, ...a }) });
    if (out.errors) console.error(out.errors.join("\n"));
    else console.log(out.result.accepted ? "accepted" : `failed:\n${out.result.failures.join("\n")}`);
    process.exit(out.exitCode);
  } catch (error) {
    console.error(`probe error: ${redactText(error instanceof Error ? error.message : String(error), [input?.profile?.client_id, input?.profile?.client_secret])}`);
    process.exit(2);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
